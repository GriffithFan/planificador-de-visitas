/**
 * El motor.
 *
 * El problema, en una línea: meter N trabajos de duración variable en M días
 * hábiles, con una sola persona por tipo de trabajo, sin que nada cruce un fin
 * de semana y agrupando por cercanía lo que vaya junto.
 *
 * La forma del algoritmo
 * ----------------------
 * No es una búsqueda ni un solver. Es un reparto en cuatro pasos, y cada paso
 * decide algo que el siguiente ya da por hecho:
 *
 *   1. Cuánto dura cada trabajo        → la escala (`reglas/escala.ts`)
 *   2. Cuántos días tienen que llevar  → aritmética: los días no alcanzan, así
 *      dos trabajos                       que la diferencia se cubre doblando
 *   3. Qué dos trabajos van juntos     → el par más cercano dentro de la zona
 *   4. En qué día cae cada bloque      → recorrido sobre los días hábiles
 *
 * Por qué no un solver
 * --------------------
 * Un solver de restricciones daría el óptimo, pero el óptimo de qué: acá no hay
 * una función de costo que la operación pueda escribir. Lo que hay es una lista
 * de cosas que no pueden pasar, y un orden de lectura que el plan tiene que
 * respetar para que alguien lo pueda seguir en una planilla. Un reparto en pasos
 * se explica frente a quien lo va a ejecutar; un óptimo de 0,3 km menos, no.
 *
 * Lo que el motor NO hace es prometer que el plan está bien. De eso se ocupa
 * `src/validar`, que revisa el resultado sin saber cómo se construyó.
 */

import type {
  Escala,
  Pedido,
  Plan,
  Sitio,
  Tecnico,
  Turno,
  Visita,
} from "../dominio/tipos.js";
import { diasDePermanencia, diasHabiles } from "../reglas/calendario.js";
import { comparteDia, duracionEnDias, validarEscala } from "../reglas/escala.js";
import { emparejarPorCercania } from "../reglas/cercania.js";

/** Un bloque es lo que ocupa un tramo del calendario: uno o dos sitios, uno o más días. */
interface Bloque {
  sitios: Sitio[];
  dias: number;
  zona: string;
}

export function planificar(pedido: Pedido): Plan {
  const { sitios, tecnicos, ventana, escalas } = pedido;
  for (const e of Object.values(escalas)) validarEscala(e as Escala);

  const habiles = diasHabiles(ventana.desde, ventana.hasta, ventana.feriados);
  const visitas: Visita[] = [];
  const sinUbicar: { sitioId: string; motivo: string }[] = [];

  const duplicados = sitios.map((s) => s.id).filter((id, i, a) => a.indexOf(id) !== i);
  if (duplicados.length) {
    throw new Error(`hay sitios con el mismo id: ${[...new Set(duplicados)].join(", ")}`);
  }

  // Cada tipo de trabajo se planifica por separado porque lo hace otra persona.
  // Esto es lo que permite que dos tipos ocupen el MISMO día sin pisarse: son
  // dos agendas, no una.
  const tipos = [...new Set(sitios.map((s) => s.tipo))];
  for (const tipo of tipos) {
    const delTipo = sitios.filter((s) => s.tipo === tipo);
    const tecnico = tecnicos.find((t) => t.hace.includes(tipo));
    if (!tecnico) {
      for (const s of delTipo) {
        sinUbicar.push({ sitioId: s.id, motivo: `nadie hace trabajos de tipo "${tipo}"` });
      }
      continue;
    }
    const r = planificarTipo(delTipo, tecnico, habiles, escalas[tipo]);
    visitas.push(...r.visitas);
    sinUbicar.push(...r.sinUbicar);
  }

  visitas.sort((a, b) => a.desde.localeCompare(b.desde) || a.turno.localeCompare(b.turno));
  return { visitas, sinUbicar };
}

function planificarTipo(
  sitios: readonly Sitio[],
  tecnico: Tecnico,
  habiles: readonly string[],
  escala: Escala,
): { visitas: Visita[]; sinUbicar: { sitioId: string; motivo: string }[] } {
  const sinUbicar: { sitioId: string; motivo: string }[] = [];

  // Paso 1. Cada sitio sabe cuánto dura y si tolera compañía.
  const solos = sitios.filter((s) => !comparteDia(s, escala));
  const compartibles = sitios.filter((s) => comparteDia(s, escala));
  const diasDeLosSolos = solos.reduce((n, s) => n + duracionEnDias(s, escala), 0);

  // Paso 2. Los que no comparten se llevan sus días enteros; lo que sobra es
  // para los demás. Si quedan menos días que sitios, la diferencia se cubre
  // poniendo dos por día — uno a la mañana y otro a la tarde.
  // Puede dar negativo: los trabajos de jornada entera solos piden más días de
  // los que hay. No es motivo para descartar nada todavía — significa que no va
  // a sobrar lugar para los demás, y de quién queda afuera se encarga el paso 5,
  // que mira el calendario. Antes esto devolvía el tipo entero sin ubicar y
  // dejaba la agenda de esa persona vacía de punta a punta.
  const diasLibres = Math.max(0, habiles.length - diasDeLosSolos);

  // Cuántos días tienen que llevar dos trabajos, capado por lo que físicamente
  // se puede emparejar. Si ni doblando todos alcanza, acá NO se descarta nada:
  // esta cuenta no sabe dónde caen los fines de semana, así que decidir con ella
  // quién queda afuera es decidir con información incompleta. Los que sobren
  // salen recién en el paso 5, después de mirar el calendario de verdad.
  const aUbicar = compartibles;
  const aCompartir = Math.min(
    Math.max(0, aUbicar.length - diasLibres),
    Math.floor(aUbicar.length / 2),
  );

  // Paso 3. Los pares se reparten entre zonas en proporción a lo que cada una
  // aporta, sin que ninguna pase de la mitad de los suyos. Repartir a ojo
  // funciona hasta que cambian los tamaños y entonces falla en silencio.
  const zonas = [...new Set(sitios.map((s) => s.zona))].sort();
  const paresPorZona = repartirPares(
    new Map(zonas.map((z) => [z, aUbicar.filter((s) => s.zona === z).length])),
    aCompartir,
  );

  const bloques: Bloque[] = [];
  for (const zona of zonas) {
    const propios = {
      solos: solos.filter((s) => s.zona === zona),
      compartibles: aUbicar.filter((s) => s.zona === zona),
    };
    const deZona: Bloque[] = propios.solos.map((s) => ({
      sitios: [s],
      dias: duracionEnDias(s, escala),
      zona,
    }));
    const { pares, solos: sueltos } = emparejarPorCercania(
      propios.compartibles,
      paresPorZona.get(zona) ?? 0,
    );
    for (const par of pares) deZona.push({ sitios: [...par], dias: 1, zona });
    for (const s of sueltos) deZona.push({ sitios: [s], dias: 1, zona });

    // Dentro de la zona el orden es por id, para que la planilla se lea de
    // corrido y dos corridas con los mismos datos den el mismo plan.
    deZona.sort((a, b) => menorId(a).localeCompare(menorId(b)));
    bloques.push(...deZona);
  }

  // Paso 4. Los bloques caen sobre los días hábiles.
  const { colocados, sobrantes } = colocarEnElCalendario(bloques, habiles);

  // Paso 5. Lo que no entró se intenta de nuevo contra los huecos que quedaron.
  //
  // Hace falta porque el paso 2 calcula la capacidad con una división, y la
  // división no sabe de fines de semana: si un bloque de dos días no entró antes
  // de un viernes, ese viernes quedó libre y la cuenta se corrió. Antes de
  // declarar que algo no entra, se mira el calendario de verdad.
  const quedanAfuera = rellenarHuecos(colocados, sobrantes, habiles, escala);

  const visitas: Visita[] = [];
  for (const { bloque, desde, hasta } of colocados) {
    bloque.sitios.forEach((s, n) => {
      const turno: Turno = bloque.sitios.length === 1 ? "completo" : n === 0 ? "mañana" : "tarde";
      visitas.push({
        sitioId: s.id,
        tecnicoId: tecnico.id,
        desde,
        hasta,
        dias: bloque.dias,
        turno,
      });
    });
  }
  for (const b of quedanAfuera) {
    for (const s of b.sitios) {
      sinUbicar.push({ sitioId: s.id, motivo: "no entra: no quedan días hábiles con lugar" });
    }
  }

  return { visitas, sinUbicar };
}

/**
 * Segunda pasada: mete los bloques sobrantes en los huecos que dejó la primera.
 *
 * Dos clases de hueco, en este orden:
 *
 *   1. Días enteramente libres, donde entra un bloque corrido de esa duración.
 *   2. Días con un solo ocupante que todavía admite compañía, si el sobrante
 *      también la admite y es de la misma zona.
 *
 * Modifica `colocados` agregando lo que ubica. Devuelve lo que de verdad no entró.
 */
function rellenarHuecos(
  colocados: { bloque: Bloque; desde: string; hasta: string }[],
  sobrantes: readonly Bloque[],
  habiles: readonly string[],
  escala: Escala,
): Bloque[] {
  const ocupacion = new Map<string, Bloque[]>();
  const anotar = (b: Bloque, desde: string, hasta: string) => {
    for (const d of diasDePermanencia(desde, hasta)) {
      ocupacion.set(d, [...(ocupacion.get(d) ?? []), b]);
    }
  };
  for (const c of colocados) anotar(c.bloque, c.desde, c.hasta);

  const afuera: Bloque[] = [];
  for (const b of sobrantes) {
    let ubicado = false;

    for (let i = 0; i + b.dias <= habiles.length && !ubicado; i++) {
      const desde = habiles[i]!;
      const hasta = habiles[i + b.dias - 1]!;
      if (diasDePermanencia(desde, hasta).length !== b.dias) continue; // cruzaría el finde
      const tramo = diasDePermanencia(desde, hasta);

      if (tramo.every((d) => (ocupacion.get(d) ?? []).length === 0)) {
        colocados.push({ bloque: b, desde, hasta });
        anotar(b, desde, hasta);
        ubicado = true;
        break;
      }

      // Compartir el día sólo tiene sentido para un bloque de un día con un
      // único sitio: dos pares no entran en una jornada.
      if (b.dias !== 1 || b.sitios.length !== 1) continue;
      const suyo = b.sitios[0]!;
      if (!comparteDia(suyo, escala)) continue;
      const presentes = ocupacion.get(desde) ?? [];
      const solo = presentes.length === 1 ? presentes[0]! : null;
      if (
        solo &&
        solo.dias === 1 &&
        solo.sitios.length === 1 &&
        solo.zona === b.zona &&
        comparteDia(solo.sitios[0]!, escala)
      ) {
        // Se funden en un bloque de dos: el que ya estaba va a la mañana.
        solo.sitios.push(suyo);
        ubicado = true;
      }
    }

    if (!ubicado) afuera.push(b);
  }
  return afuera;
}

const menorId = (b: Bloque) => b.sitios.map((s) => s.id).sort()[0]!;

/**
 * Reparte `total` pares entre zonas, proporcional a lo que cada una aporta.
 *
 * Mayores residuos (Hare): se da la parte entera y los que sobran van a las
 * zonas con la fracción más alta. El tope de la mitad es duro — una zona con
 * tres sitios no puede tener dos pares, le faltaría un sitio.
 */
export function repartirPares(
  sitiosPorZona: ReadonlyMap<string, number>,
  total: number,
): Map<string, number> {
  const zonas = [...sitiosPorZona.keys()].sort();
  const suma = [...sitiosPorZona.values()].reduce((a, b) => a + b, 0);
  const asignado = new Map(zonas.map((z) => [z, 0]));
  if (total <= 0 || suma === 0) return asignado;

  const cuota = new Map(zonas.map((z) => [z, ((sitiosPorZona.get(z) ?? 0) * total) / suma]));
  const tope = (z: string) => Math.floor((sitiosPorZona.get(z) ?? 0) / 2);

  for (const z of zonas) {
    asignado.set(z, Math.min(Math.floor(cuota.get(z)!), tope(z)));
  }

  let faltan = total - [...asignado.values()].reduce((a, b) => a + b, 0);
  while (faltan > 0) {
    const candidatas = zonas.filter((z) => asignado.get(z)! < tope(z));
    if (candidatas.length === 0) break; // no entran: el que llama ya lo contempló
    // El desempate por nombre deja el reparto determinista.
    const elegida = candidatas.reduce((mejor, z) => {
      const resto = (x: string) => cuota.get(x)! - asignado.get(x)!;
      return resto(z) > resto(mejor) || (resto(z) === resto(mejor) && z < mejor) ? z : mejor;
    });
    asignado.set(elegida, asignado.get(elegida)! + 1);
    faltan--;
  }
  return asignado;
}

/**
 * Pone cada bloque en un tramo de días hábiles seguidos del calendario.
 *
 * El problema es que un bloque de varios días no entra en cualquier lado: tres
 * días sólo arrancan lunes, martes o miércoles, porque empezando un jueves la
 * permanencia se come el fin de semana. En el papel serían tres días hábiles; en
 * la realidad, cinco de hotel y de viáticos.
 *
 * La salida es un *first fit* con una preferencia: en cada día se intenta el
 * primer bloque pendiente, para no romper el orden de lectura por zona. Si ese
 * no entra —porque es largo y el fin de semana está cerca— se busca un bloque
 * posterior que sí quepa, prefiriendo uno de la misma zona. Así el hueco previo
 * al fin de semana se llena con trabajos cortos y el largo arranca el lunes.
 *
 * Si no hay nada que entre, el día queda libre. Eso puede pasar de verdad: un
 * viernes suelto con sólo trabajos de dos días pendientes no tiene relleno
 * posible. El plan lo refleja en vez de forzar algo que no se puede hacer.
 */
function colocarEnElCalendario(
  bloques: readonly Bloque[],
  habiles: readonly string[],
): { colocados: { bloque: Bloque; desde: string; hasta: string }[]; sobrantes: Bloque[] } {
  const entra = (pos: number, dias: number): boolean => {
    const desde = habiles[pos];
    const hasta = habiles[pos + dias - 1];
    if (desde === undefined || hasta === undefined) return false;
    return diasDePermanencia(desde, hasta).length === dias;
  };

  const pendientes = [...bloques];
  const colocados: { bloque: Bloque; desde: string; hasta: string }[] = [];
  let pos = 0;

  while (pos < habiles.length && pendientes.length > 0) {
    let elegido = entra(pos, pendientes[0]!.dias) ? 0 : -1;
    if (elegido === -1) {
      const zona = pendientes[0]!.zona;
      elegido = pendientes.findIndex((b) => b.zona === zona && entra(pos, b.dias));
      if (elegido === -1) elegido = pendientes.findIndex((b) => entra(pos, b.dias));
    }
    if (elegido === -1) {
      pos++; // nada entra hoy: el día queda libre
      continue;
    }
    const bloque = pendientes.splice(elegido, 1)[0]!;
    colocados.push({ bloque, desde: habiles[pos]!, hasta: habiles[pos + bloque.dias - 1]! });
    pos += bloque.dias;
  }

  return { colocados, sobrantes: pendientes };
}
