/**
 * El motor.
 *
 * El problema, en una línea: meter N trabajos de duración variable en M días
 * hábiles, con las personas que ya tienen asignado cada territorio, sin que nada
 * cruce un fin de semana, agrupando por cercanía lo que vaya junto y haciendo
 * que cada persona se quede en una zona el mayor tiempo seguido posible.
 *
 * La forma del algoritmo
 * ----------------------
 * No es una búsqueda ni un solver. Es un reparto en pasos, y cada paso decide
 * algo que el siguiente ya da por hecho:
 *
 *   1. Cuánto trabajo tiene cada sitio       → `reglas/carga.ts`
 *   2. Quién atiende cada zona               → `reglas/territorio.ts`: es un dato
 *   3. Cuántos días hay que doblar           → aritmética: los días no alcanzan,
 *                                               así que la diferencia se cubre
 *                                               poniendo dos sitios en un día
 *   4. Qué dos sitios van juntos             → el par más cercano de la zona,
 *                                               entre los de turnos compatibles
 *   5. En qué orden se recorre la zona       → lo que vence primero, y el resto
 *                                               por cercanía al punto anterior
 *   6. En qué día cae cada bloque            → recorrido sobre los días hábiles,
 *                                               **zona por zona**, sin volver
 *   7. Lo que no entró, otra vez             → segunda pasada sobre los días que
 *                                               todavía admiten compañía
 *
 * Por qué zona por zona
 * ---------------------
 * Es la decisión que define el plan. Si los bloques se ordenan sólo por fecha,
 * el calendario sale impecable y la persona termina yendo tres veces a la misma
 * zona en el mes. Recorriendo zona por zona, de la más lejana a la más cercana,
 * cada paso por una zona es uno solo y lo más largo posible: eso es lo que
 * convierte un hotel por noche en un alquiler por mes.
 *
 * Y dentro de la zona el orden tampoco es libre: se encadena por cercanía, para
 * que moverse de un día al siguiente sean veinte kilómetros y no ciento
 * ochenta. Lo único que le gana a esa cadena es una fecha límite.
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
  Preferencias,
  Punto,
  Sitio,
  Tecnico,
  TipoDeTrabajo,
  Turno,
  Visita,
} from "../dominio/tipos.js";
import { diasDePermanencia, diasHabiles } from "../reglas/calendario.js";
import type { Carga, TurnosDe } from "../reglas/carga.js";
import { estimarCarga, repartoDeTurnos, validarEscala } from "../reglas/carga.js";
import { emparejarPorCercania } from "../reglas/cercania.js";
import {
  PREFERENCIAS,
  avisosDeSaltos,
  avisosDeViaje,
  centroDe,
  costoDe,
  distanciaKm,
  duenoDeCadaZona,
  estadiasDe,
  kmPorZona,
  ordenDeRecorrido,
  saltosDe,
} from "../reglas/territorio.js";

/** Dos distancias que difieren en menos de esto se consideran iguales (ver `reglas/cercania.ts`). */
const EMPATE_KM = 0.001;

/** Un bloque es lo que ocupa un tramo del calendario: uno o dos sitios, uno o más días. */
interface Bloque {
  /** Si son dos, en orden de turno: el primero va a la mañana. */
  sitios: Sitio[];
  dias: number;
  zona: string;
}

interface Colocado {
  bloque: Bloque;
  desde: string;
  hasta: string;
}

interface SinUbicar {
  sitioId: string;
  motivo: string;
}

export function planificar(pedido: Pedido): Plan {
  const { sitios, tecnicos, ventana, escalas, deposito } = pedido;
  for (const e of Object.values(escalas)) validarEscala(e as Escala);

  const duplicados = sitios.map((s) => s.id).filter((id, i, a) => a.indexOf(id) !== i);
  if (duplicados.length > 0) {
    throw new Error(`hay sitios con el mismo id: ${[...new Set(duplicados)].join(", ")}`);
  }

  const habiles = diasHabiles(ventana.desde, ventana.hasta, ventana.feriados);
  const pref: Preferencias = { ...PREFERENCIAS, ...pedido.preferencias };
  const baseDe = (tecnicoId: string): Punto =>
    tecnicos.find((t) => t.id === tecnicoId)?.base ?? deposito;

  const visitas: Visita[] = [];
  const sinUbicar: SinUbicar[] = [];

  // Paso 1. La carga de cada sitio, estimada contra el inicio de la ventana: una
  // medición de red sirve para planificar marzo si se hizo en marzo.
  const carga = new Map<string, Carga>();
  const planificables: Sitio[] = [];
  for (const s of sitios) {
    if (s.abre.length === 0) {
      sinUbicar.push({ sitioId: s.id, motivo: "no abre en ningún turno" });
      continue;
    }
    carga.set(s.id, estimarCarga(s, escalas[s.tipo], ventana.desde));
    planificables.push(s);
  }

  // Paso 2. El territorio es un dato, no una decisión del plan.
  const { dueno, huerfanas } = duenoDeCadaZona(planificables, tecnicos);
  for (const zona of huerfanas) {
    for (const s of planificables.filter((x) => x.zona === zona)) {
      sinUbicar.push({ sitioId: s.id, motivo: `ningún técnico tiene la zona "${zona}"` });
    }
  }

  // Un solo dueño por (zona, tipo de trabajo). Partir una zona entre dos personas
  // sería repartir mejor la carga y pagar dos viajes para cubrirla.
  const suyos = new Map<string, Sitio[]>(tecnicos.map((t) => [t.id, []]));
  const diasAsignados = new Map<string, number>(tecnicos.map((t) => [t.id, 0]));
  for (const { zona, tipo, sitios: grupo } of gruposDeTrabajo(planificables, huerfanas)) {
    const candidatos = (dueno.get(zona) ?? []).filter((t) => t.hace.includes(tipo));
    if (candidatos.length === 0) {
      for (const s of grupo) {
        sinUbicar.push({
          sitioId: s.id,
          motivo: `nadie de la zona "${zona}" hace trabajos de tipo "${tipo}"`,
        });
      }
      continue;
    }
    // Entre los que pueden, el que menos días lleva encima. Es un reparto por
    // carga, no por cantidad: diez mantenimientos chicos no pesan como dos
    // renovaciones. El desempate por id deja el plan determinista.
    const elegido = candidatos.reduce((mejor, t) =>
      diasAsignados.get(t.id)! < diasAsignados.get(mejor.id)! ? t : mejor,
    );
    suyos.get(elegido.id)!.push(...grupo);
    diasAsignados.set(
      elegido.id,
      diasAsignados.get(elegido.id)! + grupo.reduce((n, s) => n + carga.get(s.id)!.dias, 0),
    );
  }

  const diasLibresPorTecnico = new Map<string, number>();
  for (const tecnico of [...tecnicos].sort((a, b) => a.id.localeCompare(b.id))) {
    const mios = suyos.get(tecnico.id) ?? [];
    if (mios.length === 0) continue;
    // Cada persona tiene su propio calendario: las vacaciones de uno no son días
    // hábiles para él aunque lo sean para el resto.
    const noDisponible = new Set(tecnico.noDisponible ?? []);
    const susHabiles = habiles.filter((d) => !noDisponible.has(d));
    const r = planificarTecnico(mios, tecnico, susHabiles, carga, baseDe(tecnico.id));
    visitas.push(...r.visitas);
    sinUbicar.push(...r.sinUbicar);
    diasLibresPorTecnico.set(tecnico.id, susHabiles.length);
  }

  visitas.sort(
    (a, b) =>
      a.desde.localeCompare(b.desde) ||
      a.tecnicoId.localeCompare(b.tecnicoId) ||
      ordenDeTurno(a.turno) - ordenDeTurno(b.turno) ||
      a.sitioId.localeCompare(b.sitioId),
  );
  sinUbicar.sort((a, b) => a.sitioId.localeCompare(b.sitioId));

  const estadias = estadiasDe({ visitas }, planificables, baseDe);
  const saltos = saltosDe({ visitas }, planificables);
  const costo = costoDe(
    { visitas, estadias },
    planificables,
    baseDe,
    pref.kmQueJustificanQuedarse,
  );
  const minimoDe = (tecnicoId: string): number =>
    tecnicos.find((t) => t.id === tecnicoId)?.estadiaMinimaEnDias ?? pref.estadiaMinimaEnDias;

  const avisos = [
    ...avisosDeViaje(estadias, minimoDe, pref.kmQueJustificanQuedarse),
    ...avisosDeSaltos(saltos, pref.kmEntreDiasSeguidos),
    ...avisosDeCaudal(visitas, tecnicos, diasLibresPorTecnico),
    ...avisosDeDiagnostico(planificables, carga),
  ];

  return { visitas, sinUbicar, estadias, saltos, costo, avisos };
}

const ordenDeTurno = (t: Turno) => (t === "tarde" ? 1 : 0);

/**
 * En qué turnos puede entrar esta persona a este sitio.
 *
 * Los que el sitio abre, recortados por el turno fijo que la persona le da a ese
 * tipo de trabajo. Si la intersección queda vacía, el trabajo no es para ella.
 */
const turnosDe =
  (tecnico: Tecnico): TurnosDe =>
  (s) => {
    const fijo = tecnico.turnoPorTipo?.[s.tipo];
    return fijo === undefined ? s.abre : s.abre.filter((t) => t === fijo);
  };

/** La fecha límite de un bloque: la más temprana de las de sus sitios. */
function vence(b: Bloque): string | undefined {
  const fechas = b.sitios.map((s) => s.venceEl).filter((f): f is string => f !== undefined);
  return fechas.length === 0 ? undefined : fechas.sort()[0];
}

/** Los sitios agrupados por (zona, tipo), en orden estable. */
function gruposDeTrabajo(
  sitios: readonly Sitio[],
  huerfanas: readonly string[],
): { zona: string; tipo: TipoDeTrabajo; sitios: Sitio[] }[] {
  const sinDueno = new Set(huerfanas);
  const grupos = new Map<string, { zona: string; tipo: TipoDeTrabajo; sitios: Sitio[] }>();
  for (const s of sitios) {
    if (sinDueno.has(s.zona)) continue;
    const clave = `${s.zona}|${s.tipo}`;
    const g = grupos.get(clave) ?? { zona: s.zona, tipo: s.tipo, sitios: [] };
    g.sitios.push(s);
    grupos.set(clave, g);
  }
  return [...grupos.values()].sort(
    (a, b) => a.zona.localeCompare(b.zona) || a.tipo.localeCompare(b.tipo),
  );
}

function planificarTecnico(
  todos: readonly Sitio[],
  tecnico: Tecnico,
  habiles: readonly string[],
  carga: ReadonlyMap<string, Carga>,
  base: Punto,
): { visitas: Visita[]; sinUbicar: SinUbicar[] } {
  const c = (s: Sitio): Carga => carga.get(s.id)!;
  const comparte = (s: Sitio): boolean => c(s).comparteDia && c(s).dias === 1;
  const turnos = turnosDe(tecnico);
  const sinUbicar: SinUbicar[] = [];

  // Un turno fijo por tipo de trabajo puede chocar con el horario del sitio: la
  // cuadrilla hace obras a la mañana y esta escuela sólo abre a la tarde.
  const mios: Sitio[] = [];
  for (const s of todos) {
    if (turnos(s).length === 0) {
      sinUbicar.push({
        sitioId: s.id,
        motivo:
          `${tecnico.id} hace los trabajos de tipo "${s.tipo}" a la ` +
          `${tecnico.turnoPorTipo?.[s.tipo] ?? "—"} y el sitio abre ${s.abre.join(" y ")}`,
      });
      continue;
    }
    mios.push(s);
  }
  if (mios.length === 0) return { visitas: [], sinUbicar };

  // Paso 3. Cuántos días piden los trabajos si nadie compartiera, contra los que
  // hay. Cada par que se arma ahorra exactamente un día, así que el déficit dice
  // cuántos pares hacen falta — ni uno más, porque juntar dos sitios que podían
  // ir solos es apurar un trabajo sin motivo.
  const km = kmPorZona(mios, base);
  const venceLaZona = (zona: string): string | undefined =>
    mios
      .filter((s) => s.zona === zona && s.venceEl !== undefined)
      .map((s) => s.venceEl!)
      .sort()[0];
  const zonas = ordenDeRecorrido([...new Set(mios.map((s) => s.zona))], km, venceLaZona);
  const demanda = mios.reduce((n, s) => n + c(s).dias, 0);
  const compartiblesPorZona = new Map(
    zonas.map((z) => [z, mios.filter((s) => s.zona === z && comparte(s)).length]),
  );
  const paresPorZona = repartirPares(
    compartiblesPorZona,
    Math.max(0, demanda - habiles.length),
  );

  // Pasos 4 a 6. Zona por zona, de la más lejana a la más cercana, avanzando
  // sobre el calendario sin volver atrás: así cada zona ocupa un tramo corrido y
  // no se puede colar un segundo viaje.
  const colocados: Colocado[] = [];
  const sobrantes: Bloque[] = [];
  let pos = 0;
  let punto = base;
  for (const zona of zonas) {
    const bloques = armarBloques(
      mios.filter((s) => s.zona === zona),
      c,
      comparte,
      turnos,
      paresPorZona.get(zona) ?? 0,
      punto,
    );
    const r = colocarZona(bloques, habiles, pos);
    colocados.push(...r.colocados);
    sobrantes.push(...r.sobrantes);
    pos = r.pos;
    const ultimo = r.colocados[r.colocados.length - 1];
    if (ultimo !== undefined) punto = centroDe(ultimo.bloque.sitios);
  }

  // Paso 7. Lo que no entró se intenta una vez más contra los días que todavía
  // admiten compañía. Hace falta porque el paso 3 reparte los pares con una
  // división, y la división no sabe qué parejas tienen turnos compatibles: una
  // zona puede recibir tres pares y poder armar dos.
  const afuera = rellenarHuecos(colocados, sobrantes, habiles, c, comparte, turnos);

  const visitas: Visita[] = [];
  for (const { bloque, desde, hasta } of colocados) {
    bloque.sitios.forEach((s, n) => {
      visitas.push({
        sitioId: s.id,
        tecnicoId: tecnico.id,
        desde,
        hasta,
        dias: bloque.dias,
        turno: turnoDe(bloque, n, turnos),
        porQue: c(s).porQue,
      });
    });
  }

  for (const b of afuera) {
    const limite = vence(b);
    for (const s of b.sitios) {
      sinUbicar.push({
        sitioId: s.id,
        motivo:
          limite !== undefined
            ? `no entra antes de su fecha límite (${limite})`
            : `no entra: la ventana se llenó antes de cubrir la zona "${b.zona}"`,
      });
    }
  }
  return { visitas, sinUbicar };
}

/**
 * El turno de un sitio dentro de su bloque.
 *
 * Si van dos, uno a la mañana y otro a la tarde — el orden lo fijó
 * `repartoDeTurnos` al armar el par. Si va uno solo ocupa el día entero, salvo
 * que le quede un único turno posible: entonces el turno es ese y decir
 * "completo" sería mentir sobre lo que pasa esa tarde.
 */
function turnoDe(bloque: Bloque, n: number, turnos: TurnosDe): Turno {
  if (bloque.sitios.length === 2) return n === 0 ? "mañana" : "tarde";
  const s = bloque.sitios[0]!;
  const posibles = turnos(s);
  return posibles.length >= 2 ? "completo" : posibles[0]!;
}

/** Los bloques de una zona: los que ocupan el día solos, los pares, y los sueltos. */
function armarBloques(
  deLaZona: readonly Sitio[],
  c: (s: Sitio) => Carga,
  comparte: (s: Sitio) => boolean,
  turnos: TurnosDe,
  pares: number,
  entrada: Punto,
): Bloque[] {
  const zona = deLaZona[0]?.zona ?? "";
  const compartibles = deLaZona.filter(comparte);
  const bloques: Bloque[] = deLaZona
    .filter((s) => !comparte(s))
    .map((s) => ({ sitios: [s], dias: c(s).dias, zona }));

  const { pares: juntos, solos } = emparejarPorCercania(
    compartibles,
    Math.min(pares, Math.floor(compartibles.length / 2)),
    (a, b) => repartoDeTurnos(a, b, turnos) !== null,
  );
  for (const [a, b] of juntos) {
    const reparto = repartoDeTurnos(a, b, turnos)!;
    bloques.push({ sitios: [reparto.mañana, reparto.tarde], dias: 1, zona });
  }
  for (const s of solos) bloques.push({ sitios: [s], dias: 1, zona });

  return ordenarRuta(bloques, entrada);
}

/**
 * El orden en que se recorre una zona.
 *
 * Primero lo que vence, por fecha: una garantía que se pasa cuesta más que
 * ochenta kilómetros de más, así que la fecha le gana a la ruta.
 *
 * El resto se encadena por cercanía al punto anterior — el vecino más próximo,
 * arrancando por donde se entra a la zona. No es la ruta óptima (eso es el
 * viajante de comercio), pero resuelve lo que importa: que moverse de un día al
 * siguiente sean veinte kilómetros y no ciento ochenta. Antes el orden era por
 * id, que se lee cómodo en una planilla y hace rebotar a la persona de una punta
 * a la otra de la zona.
 */
function ordenarRuta(bloques: readonly Bloque[], entrada: Punto): Bloque[] {
  const conFecha = bloques
    .filter((b) => vence(b) !== undefined)
    .sort((a, b) => vence(a)!.localeCompare(vence(b)!) || menorId(a).localeCompare(menorId(b)));
  const quedan = bloques.filter((b) => vence(b) === undefined);

  const ruta: Bloque[] = [...conFecha];
  const ultimo = ruta[ruta.length - 1];
  let punto = ultimo === undefined ? entrada : centroDe(ultimo.sitios);

  while (quedan.length > 0) {
    let mejor = 0;
    let mejorKm = Infinity;
    quedan.forEach((b, i) => {
      const km = distanciaKm(punto, centroDe(b.sitios));
      const empata = Math.abs(km - mejorKm) < EMPATE_KM;
      // El desempate por id deja la ruta determinista aunque los flotantes bailen.
      if (km < mejorKm - EMPATE_KM || (empata && menorId(b) < menorId(quedan[mejor]!))) {
        mejor = i;
        mejorKm = km;
      }
    });
    const elegido = quedan.splice(mejor, 1)[0]!;
    ruta.push(elegido);
    punto = centroDe(elegido.sitios);
  }
  return ruta;
}

const menorId = (b: Bloque) => b.sitios.map((s) => s.id).sort()[0]!;

/**
 * Pone los bloques de UNA zona en días hábiles seguidos, arrancando en `desdePos`.
 *
 * El problema es que un bloque de varios días no entra en cualquier lado: tres
 * días sólo arrancan lunes, martes o miércoles, porque empezando un jueves la
 * permanencia se come el fin de semana. En el papel serían tres días hábiles; en
 * la realidad, cinco de hotel y de viáticos. Lo mismo vale para un día que la
 * persona no tiene disponible: no está en su lista de hábiles, así que un bloque
 * de dos días no puede saltarlo.
 *
 * La salida es un *first fit* que respeta la ruta: en cada día se intenta el
 * primer bloque pendiente y, si no entra, se busca otro de la zona que sí quepa.
 * Así el hueco previo al fin de semana se llena con trabajos cortos y el largo
 * arranca el lunes. Si no hay nada que entre, el día queda libre: un viernes
 * suelto con sólo trabajos de dos días pendientes no tiene relleno posible, y el
 * plan lo refleja en vez de forzarlo.
 *
 * Devuelve dónde quedó el calendario, para que la zona siguiente siga de ahí.
 */
function colocarZona(
  bloques: readonly Bloque[],
  habiles: readonly string[],
  desdePos: number,
): { colocados: Colocado[]; sobrantes: Bloque[]; pos: number } {
  const entra = (pos: number, b: Bloque): boolean => {
    const desde = habiles[pos];
    const hasta = habiles[pos + b.dias - 1];
    if (desde === undefined || hasta === undefined) return false;
    if (diasDePermanencia(desde, hasta).length !== b.dias) return false;
    const limite = vence(b);
    return limite === undefined || hasta <= limite;
  };

  const pendientes = [...bloques];
  const colocados: Colocado[] = [];
  let pos = desdePos;

  while (pos < habiles.length && pendientes.length > 0) {
    let elegido = entra(pos, pendientes[0]!) ? 0 : -1;
    if (elegido === -1) elegido = pendientes.findIndex((b) => entra(pos, b));
    if (elegido === -1) {
      pos++; // nada de esta zona entra hoy: el día queda libre
      continue;
    }
    const bloque = pendientes.splice(elegido, 1)[0]!;
    colocados.push({ bloque, desde: habiles[pos]!, hasta: habiles[pos + bloque.dias - 1]! });
    pos += bloque.dias;
  }

  return { colocados, sobrantes: pendientes, pos };
}

/**
 * Segunda pasada: vuelve a intentar lo que no entró.
 *
 * Primero **deshace los pares**. Un par es una conveniencia del paso 3, no un
 * compromiso: si no entró, no hay razón para que los dos sitios se hundan
 * juntos. El caso que lo hizo necesario es feo y silencioso — un par donde uno
 * de los dos tenía fecha límite y el otro no; cuando la fecha se pasaba, el
 * bloque entero quedaba afuera y el compañero, que tenía todo el mes por
 * delante, salía listado como "no entra antes de su fecha límite" teniendo
 * un viernes libre esperándolo.
 *
 * Después, para cada sitio suelto, dos intentos en este orden:
 *
 *   1. Un día **libre dentro del tramo que la persona ya pasa en esa zona**. No
 *      fuera de él: eso sería un viaje aparte por un solo trabajo, que es justo
 *      lo que el plan evita.
 *   2. Fundirse con un día ocupado por un único sitio de la misma zona que
 *      tolere compañía y con el que los turnos cierren.
 *
 * Una fecha límite se respeta en los dos casos: meterlo tarde no es meterlo.
 *
 * Modifica `colocados`. Devuelve lo que de verdad no entró.
 */
function rellenarHuecos(
  colocados: Colocado[],
  sobrantes: readonly Bloque[],
  habiles: readonly string[],
  c: (s: Sitio) => Carga,
  comparte: (s: Sitio) => boolean,
  turnos: TurnosDe,
): Bloque[] {
  // Los pares se deshacen: cada sitio vuelve a jugar por su cuenta.
  const sueltos: Bloque[] = sobrantes.flatMap((b) =>
    b.sitios.length <= 1
      ? [b]
      : b.sitios.map((s) => ({ sitios: [s], dias: c(s).dias, zona: b.zona })),
  );

  const ocupados = new Set<string>();
  for (const cl of colocados) {
    for (const d of diasDePermanencia(cl.desde, cl.hasta)) ocupados.add(d);
  }
  const spanDe = (zona: string): { desde: string; hasta: string } | null => {
    const suyos = colocados.filter((cl) => cl.bloque.zona === zona);
    const primero = suyos[0];
    if (primero === undefined) return null;
    return {
      desde: suyos.reduce((m, cl) => (cl.desde < m ? cl.desde : m), primero.desde),
      hasta: suyos.reduce((m, cl) => (cl.hasta > m ? cl.hasta : m), primero.hasta),
    };
  };

  const afuera: Bloque[] = [];
  for (const b of sueltos) {
    const suyo = b.sitios[0];
    if (suyo === undefined) continue;
    const limite = vence(b);
    const span = spanDe(b.zona);

    // 1. Un día libre dentro del tramo de su zona.
    let ubicado = false;
    if (span !== null) {
      for (let i = 0; i + b.dias <= habiles.length && !ubicado; i++) {
        const desde = habiles[i]!;
        const hasta = habiles[i + b.dias - 1]!;
        const tramo = diasDePermanencia(desde, hasta);
        if (tramo.length !== b.dias) continue; // cruzaría el finde
        if (desde < span.desde || hasta > span.hasta) continue;
        if (limite !== undefined && hasta > limite) continue;
        if (tramo.some((d) => ocupados.has(d))) continue;
        colocados.push({ bloque: b, desde, hasta });
        for (const d of tramo) ocupados.add(d);
        ubicado = true;
      }
    }
    if (ubicado) continue;

    // 2. Compartir el día con alguien que todavía tenga lugar.
    if (!comparte(suyo)) {
      afuera.push(b);
      continue;
    }
    const hueco = colocados.find(
      (cl) =>
        cl.bloque.sitios.length === 1 &&
        cl.bloque.zona === b.zona &&
        cl.bloque.sitios[0] !== suyo &&
        comparte(cl.bloque.sitios[0]!) &&
        (limite === undefined || cl.hasta <= limite) &&
        repartoDeTurnos(cl.bloque.sitios[0]!, suyo, turnos) !== null,
    );
    if (hueco === undefined) {
      afuera.push(b);
      continue;
    }
    const reparto = repartoDeTurnos(hueco.bloque.sitios[0]!, suyo, turnos)!;
    hueco.bloque.sitios = [reparto.mañana, reparto.tarde];
  }
  return afuera;
}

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
 * Los días hábiles que cada persona termina sin trabajo.
 *
 * Es la otra mitad del problema del volumen. Si la zona da poco, la persona no
 * completa la semana y el viaje se paga igual: el aviso existe para que quien
 * arma el pedido sepa que hay ritmo disponible y pueda sumarle lo que tenga
 * pendiente, en vez de descubrirlo cuando la persona llama preguntando qué hace.
 *
 * Se cuenta contra el calendario de cada uno, no contra el general: si se tomó
 * una semana de vacaciones, esos días no son tiempo ocioso.
 */
function avisosDeCaudal(
  visitas: readonly Visita[],
  tecnicos: readonly Tecnico[],
  habilesPorTecnico: ReadonlyMap<string, number>,
): string[] {
  const avisos: string[] = [];
  for (const t of [...tecnicos].sort((a, b) => a.id.localeCompare(b.id))) {
    const suyas = visitas.filter((v) => v.tecnicoId === t.id);
    const total = habilesPorTecnico.get(t.id);
    if (suyas.length === 0 || total === undefined) continue;
    const ocupados = new Set(suyas.flatMap((v) => diasDePermanencia(v.desde, v.hasta)));
    const libres = total - ocupados.size;
    if (libres <= 0) continue;
    avisos.push(
      `${t.id} termina con ${libres} de ${total} días hábiles sin trabajo: ` +
        `hay ritmo para más caudal en ${t.zonas.join(", ")}`,
    );
  }
  return avisos;
}

/** Los sitios cuya duración se estimó sin un diagnóstico de red que se pudiera usar. */
function avisosDeDiagnostico(
  sitios: readonly Sitio[],
  carga: ReadonlyMap<string, Carga>,
): string[] {
  const flojos = sitios.filter((s) => carga.get(s.id)?.diagnosticoConcluyente === false);
  if (flojos.length === 0) return [];
  return [
    `${flojos.length} sitio(s) estimados sin un diagnóstico utilizable ` +
      `(${flojos.map((s) => s.id).join(", ")}): la duración es un margen, no una medición`,
  ];
}
