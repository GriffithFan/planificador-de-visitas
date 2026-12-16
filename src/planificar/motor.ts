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
 *   5. En qué día cae cada bloque            → recorrido sobre los días hábiles,
 *                                               **zona por zona**, sin volver
 *   6. Lo que no entró, otra vez             → segunda pasada sobre los días que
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
import type { Carga } from "../reglas/carga.js";
import { estimarCarga, repartoDeTurnos, validarEscala } from "../reglas/carga.js";
import { emparejarPorCercania } from "../reglas/cercania.js";
import {
  avisosDeViaje,
  duenoDeCadaZona,
  estadiasDe,
  kmPorZona,
  ordenDeRecorrido,
} from "../reglas/territorio.js";

/**
 * Lo que se busca cuando el calendario deja margen.
 *
 * Un mes corrido es el objetivo porque es la unidad en la que se alquila; por
 * debajo de eso se paga por noche. Los 120 km son el punto donde ir y volver en
 * el día deja de tener sentido: son unas tres horas de manejo por jornada, que
 * se le restan al trabajo.
 */
export const PREFERENCIAS: Preferencias = {
  estadiaMinimaEnDias: 30,
  kmQueJustificanQuedarse: 120,
};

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

  for (const tecnico of [...tecnicos].sort((a, b) => a.id.localeCompare(b.id))) {
    const mios = suyos.get(tecnico.id) ?? [];
    if (mios.length === 0) continue;
    const r = planificarTecnico(mios, tecnico, habiles, carga, baseDe(tecnico.id));
    visitas.push(...r.visitas);
    sinUbicar.push(...r.sinUbicar);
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
  const avisos = [
    ...avisosDeViaje(estadias, pref.estadiaMinimaEnDias, pref.kmQueJustificanQuedarse),
    ...avisosDeCaudal(visitas, tecnicos, habiles),
    ...avisosDeDiagnostico(planificables, carga),
  ];

  return { visitas, sinUbicar, estadias, avisos };
}

const ordenDeTurno = (t: Turno) => (t === "mañana" || t === "completo" ? 0 : 1);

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
  mios: readonly Sitio[],
  tecnico: Tecnico,
  habiles: readonly string[],
  carga: ReadonlyMap<string, Carga>,
  base: Punto,
): { visitas: Visita[]; sinUbicar: SinUbicar[] } {
  const c = (s: Sitio): Carga => carga.get(s.id)!;
  const comparte = (s: Sitio): boolean => c(s).comparteDia && c(s).dias === 1;

  // Paso 3. Cuántos días piden los trabajos si nadie compartiera, contra los que
  // hay. Cada par que se arma ahorra exactamente un día, así que el déficit dice
  // cuántos pares hacen falta — ni uno más, porque juntar dos sitios que podían
  // ir solos es apurar un trabajo sin motivo.
  const km = kmPorZona(mios, base);
  const zonas = ordenDeRecorrido([...new Set(mios.map((s) => s.zona))], km);
  const demanda = mios.reduce((n, s) => n + c(s).dias, 0);
  const compartiblesPorZona = new Map(
    zonas.map((z) => [z, mios.filter((s) => s.zona === z && comparte(s)).length]),
  );
  const paresPorZona = repartirPares(
    compartiblesPorZona,
    Math.max(0, demanda - habiles.length),
  );

  // Pasos 4 y 5. Zona por zona, de la más lejana a la más cercana, avanzando
  // sobre el calendario sin volver atrás: así cada zona ocupa un tramo corrido y
  // no se puede colar un segundo viaje.
  const colocados: Colocado[] = [];
  const sobrantes: Bloque[] = [];
  let pos = 0;
  for (const zona of zonas) {
    const bloques = armarBloques(
      mios.filter((s) => s.zona === zona),
      c,
      comparte,
      paresPorZona.get(zona) ?? 0,
    );
    const r = colocarZona(bloques, habiles, pos);
    colocados.push(...r.colocados);
    sobrantes.push(...r.sobrantes);
    pos = r.pos;
  }

  // Paso 6. Lo que no entró se intenta una vez más contra los días que todavía
  // admiten compañía. Hace falta porque el paso 3 reparte los pares con una
  // división, y la división no sabe qué parejas tienen turnos compatibles: una
  // zona puede recibir tres pares y poder armar dos.
  const afuera = rellenarHuecos(colocados, sobrantes, comparte);

  const visitas: Visita[] = [];
  for (const { bloque, desde, hasta } of colocados) {
    bloque.sitios.forEach((s, n) => {
      visitas.push({
        sitioId: s.id,
        tecnicoId: tecnico.id,
        desde,
        hasta,
        dias: bloque.dias,
        turno: turnoDe(bloque, n),
        porQue: c(s).porQue,
      });
    });
  }

  const sinUbicar: SinUbicar[] = [];
  for (const b of afuera) {
    for (const s of b.sitios) {
      sinUbicar.push({
        sitioId: s.id,
        motivo: `no entra: la ventana se llenó antes de cubrir la zona "${b.zona}"`,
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
 * que el sitio abra en un solo turno: entonces la otra mitad del día está
 * cerrada y decirlo "completo" sería mentir sobre lo que pasa esa tarde.
 */
function turnoDe(bloque: Bloque, n: number): Turno {
  if (bloque.sitios.length === 2) return n === 0 ? "mañana" : "tarde";
  const s = bloque.sitios[0]!;
  return s.abre.length >= 2 ? "completo" : s.abre[0]!;
}

/** Los bloques de una zona: los que ocupan el día solos, los pares, y los sueltos. */
function armarBloques(
  deLaZona: readonly Sitio[],
  c: (s: Sitio) => Carga,
  comparte: (s: Sitio) => boolean,
  pares: number,
): Bloque[] {
  const zona = deLaZona[0]?.zona ?? "";
  const compartibles = deLaZona.filter(comparte);
  const bloques: Bloque[] = deLaZona
    .filter((s) => !comparte(s))
    .map((s) => ({ sitios: [s], dias: c(s).dias, zona }));

  const { pares: juntos, solos } = emparejarPorCercania(
    compartibles,
    Math.min(pares, Math.floor(compartibles.length / 2)),
    (a, b) => repartoDeTurnos(a, b) !== null,
  );
  for (const [a, b] of juntos) {
    const turnos = repartoDeTurnos(a, b)!;
    bloques.push({ sitios: [turnos.mañana, turnos.tarde], dias: 1, zona });
  }
  for (const s of solos) bloques.push({ sitios: [s], dias: 1, zona });

  // Dentro de la zona el orden es por id, para que la planilla se lea de corrido
  // y dos corridas con los mismos datos den el mismo plan.
  bloques.sort((a, b) => menorId(a).localeCompare(menorId(b)));
  return bloques;
}

const menorId = (b: Bloque) => b.sitios.map((s) => s.id).sort()[0]!;

/**
 * Pone los bloques de UNA zona en días hábiles seguidos, arrancando en `desdePos`.
 *
 * El problema es que un bloque de varios días no entra en cualquier lado: tres
 * días sólo arrancan lunes, martes o miércoles, porque empezando un jueves la
 * permanencia se come el fin de semana. En el papel serían tres días hábiles; en
 * la realidad, cinco de hotel y de viáticos.
 *
 * La salida es un *first fit*: en cada día se intenta el primer bloque pendiente
 * y, si no entra porque es largo y el fin de semana está cerca, se busca otro de
 * la zona que sí quepa. Así el hueco previo al fin de semana se llena con
 * trabajos cortos y el largo arranca el lunes. Si no hay nada que entre, el día
 * queda libre: un viernes suelto con sólo trabajos de dos días pendientes no
 * tiene relleno posible, y el plan lo refleja en vez de forzarlo.
 *
 * Devuelve dónde quedó el calendario, para que la zona siguiente siga de ahí.
 */
function colocarZona(
  bloques: readonly Bloque[],
  habiles: readonly string[],
  desdePos: number,
): { colocados: Colocado[]; sobrantes: Bloque[]; pos: number } {
  const entra = (pos: number, dias: number): boolean => {
    const desde = habiles[pos];
    const hasta = habiles[pos + dias - 1];
    if (desde === undefined || hasta === undefined) return false;
    return diasDePermanencia(desde, hasta).length === dias;
  };

  const pendientes = [...bloques];
  const colocados: Colocado[] = [];
  let pos = desdePos;

  while (pos < habiles.length && pendientes.length > 0) {
    let elegido = entra(pos, pendientes[0]!.dias) ? 0 : -1;
    if (elegido === -1) elegido = pendientes.findIndex((b) => entra(pos, b.dias));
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
 * Segunda pasada: funde los sobrantes con días que todavía admiten compañía.
 *
 * Sólo sirve para un sobrante que tolere compañía, y sólo contra un día ocupado
 * por un único sitio de la MISMA zona que también la tolere y con el que los
 * turnos cierren. Dos pares no entran en una jornada; el que llena la jornada no
 * deja lugar aunque el día figure con un solo nombre; y juntar dos zonas en un
 * día obliga a cruzar la provincia a la hora del almuerzo.
 *
 * Modifica `colocados` fundiendo lo que ubica. Devuelve lo que de verdad no entró.
 */
function rellenarHuecos(
  colocados: Colocado[],
  sobrantes: readonly Bloque[],
  comparte: (s: Sitio) => boolean,
): Bloque[] {
  const afuera: Bloque[] = [];
  for (const b of sobrantes) {
    const suyo = b.sitios[0];
    if (b.sitios.length !== 1 || suyo === undefined || !comparte(suyo)) {
      afuera.push(b);
      continue;
    }
    const hueco = colocados.find(
      (cl) =>
        cl.bloque.sitios.length === 1 &&
        cl.bloque.zona === b.zona &&
        comparte(cl.bloque.sitios[0]!) &&
        repartoDeTurnos(cl.bloque.sitios[0]!, suyo) !== null,
    );
    if (hueco === undefined) {
      afuera.push(b);
      continue;
    }
    const turnos = repartoDeTurnos(hueco.bloque.sitios[0]!, suyo)!;
    hueco.bloque.sitios = [turnos.mañana, turnos.tarde];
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
 */
function avisosDeCaudal(
  visitas: readonly Visita[],
  tecnicos: readonly Tecnico[],
  habiles: readonly string[],
): string[] {
  const avisos: string[] = [];
  for (const t of [...tecnicos].sort((a, b) => a.id.localeCompare(b.id))) {
    const suyas = visitas.filter((v) => v.tecnicoId === t.id);
    if (suyas.length === 0) continue;
    const ocupados = new Set(suyas.flatMap((v) => diasDePermanencia(v.desde, v.hasta)));
    const libres = habiles.filter((d) => !ocupados.has(d)).length;
    if (libres === 0) continue;
    avisos.push(
      `${t.id} termina con ${libres} de ${habiles.length} días hábiles sin trabajo: ` +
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
