/**
 * Cuánto trabajo hay en un sitio, y por lo tanto cuántos días lleva.
 *
 * La duración no sale de un solo número. Sale de juntar lo que se sabe antes de
 * ir, en orden de confianza:
 *
 *   1. **Cuántos equipos tiene.** Es el dato más firme y el que más pesa.
 *   2. **Cuántas aulas.** Dos sitios de diez equipos no son iguales si uno tiene
 *      el triple de ambientes que recorrer.
 *   3. **Qué dice la red.** Si la mitad de los equipos no responde, el trabajo
 *      es otro: hay que diagnosticar y reponer, no sólo revisar.
 *
 * ── Por qué un sitio ENTERO fuera de línea no es el peor caso ──────────────
 *
 * Es contraintuitivo y es la regla más importante de este archivo. Si un sitio
 * de quince equipos tiene trece en línea y dos caídos, son dos equipos para
 * mirar: una visita corta. Si tiene ocho y siete, ya es otra cosa: dos días.
 *
 * Pero si tiene **cero en línea**, lo que casi nunca pasó es que se rompieran
 * los quince a la vez. Lo que pasa es que el sitio está sin electricidad, o se
 * cayó el enlace, o alguien apagó el rack. Tratarlo como "quince equipos rotos"
 * manda a la persona con dos días reservados para un trabajo que puede ser
 * levantar una térmica.
 *
 * ── Tamaño y horario son dos cosas distintas ──────────────────────────────
 *
 * Un sitio chico "podría" compartir el día; con quién lo puede compartir es otro
 * asunto, y es el que más volumen decide. Dos sitios chicos a diez cuadras que
 * sólo abren a la mañana son dos jornadas completas, y una zona entera así rinde
 * la mitad sin que se note en el conteo de sitios. Por eso el tamaño vive en
 * `comparteDia` y el horario en `repartoDeTurnos`, separados: juntarlos hacía
 * que un sitio de turno mañana no pudiera emparejarse ni con uno de tarde, que
 * es la única pareja que sí funciona.
 *
 * Por eso, cuando no responde nada, el diagnóstico se marca **no concluyente** y
 * en vez del peor caso se supone una fracción (la mitad, por defecto). Eso deja
 * margen sin inventar una catástrofe. Si el sitio resulta ser grave, se reagenda
 * con información de verdad; si resulta ser la térmica, se gana medio día.
 */

import type { Escala, Pesos, Sitio, Tramo } from "../dominio/tipos.js";
import { aFecha } from "./calendario.js";

export const PESOS: Pesos = {
  porEquipo: 1,
  porAula: 0.25,
  porEquipoCaido: 1,
  fraccionSupuestaSiNadaResponde: 0.5,
  diasDeVigenciaDelDiagnostico: 14,
};

export interface Carga {
  /** La carga en puntos, que es lo que la escala convierte en días. */
  puntos: number;
  dias: number;
  /**
   * Si el trabajo es chico y **podría** compartir el día.
   *
   * No dice que vaya a compartirlo: eso depende de con quién, y lo resuelve
   * `repartoDeTurnos`. Dos sitios chicos y pegados que abren los dos a la mañana
   * tienen `comparteDia: true` y aun así son dos jornadas.
   */
  comparteDia: boolean;
  /** Si el diagnóstico de red se pudo usar tal cual. */
  diagnosticoConcluyente: boolean;
  /** En castellano, para que la estimación se pueda discutir sin leer el código. */
  porQue: string;
}

export function validarEscala(escala: Escala): void {
  const { tramos } = escala;
  if (tramos.length === 0) throw new Error("la escala no tiene tramos");

  let piso = -Infinity;
  tramos.forEach((t, i) => {
    const ultimo = i === tramos.length - 1;
    if (t.dias < 1) {
      throw new Error(`el tramo ${i} dura ${t.dias} días: tiene que ser al menos 1`);
    }
    if (t.hasta === null) {
      if (!ultimo) throw new Error(`el tramo abierto tiene que ser el último, y es el ${i}`);
      return;
    }
    if (ultimo) throw new Error("el último tramo tiene que ser abierto (hasta: null)");
    if (t.hasta <= piso) {
      throw new Error(
        `los tramos tienen que ir de menor a mayor: el ${i} termina en ${t.hasta} ` +
          `y el anterior ya llegaba a ${piso}`,
      );
    }
    piso = t.hasta;
  });
}

function tramoDe(escala: Escala, puntos: number): Tramo {
  if (!Number.isFinite(puntos) || puntos < 0) throw new Error(`carga inválida: ${puntos}`);
  const t = escala.tramos.find((x) => x.hasta === null || puntos <= x.hasta);
  if (!t) throw new Error(`ningún tramo cubre una carga de ${puntos}`);
  return t;
}

/**
 * Si la medición es lo bastante reciente como para usarla.
 *
 * Una medición posterior a `hoy` cuenta como fresca, no como inválida: `hoy` es
 * normalmente el primer día de la ventana, que está en el futuro, así que una
 * medición de ayer tiene "edad negativa" respecto de él.
 */
function vigente(medidoEl: string | undefined, hoy: string | undefined, dias: number): boolean {
  if (!medidoEl || !hoy) return true; // sin fecha, se toma como buena
  const edad = (aFecha(hoy).getTime() - aFecha(medidoEl).getTime()) / 86_400_000;
  return edad <= dias;
}

/**
 * La carga de un sitio.
 *
 * `hoy` sirve para descartar mediciones viejas; si no se pasa, no se descarta
 * ninguna.
 */
export function estimarCarga(sitio: Sitio, escala: Escala, hoy?: string): Carga {
  validarEscala(escala);
  const p: Pesos = { ...PESOS, ...escala.pesos };

  const razones: string[] = [];
  let puntos = sitio.equipos * p.porEquipo;
  razones.push(`${sitio.equipos} equipos`);

  if (sitio.aulas && sitio.aulas > 0) {
    puntos += sitio.aulas * p.porAula;
    razones.push(`${sitio.aulas} aulas`);
  }

  let concluyente = true;
  const d = sitio.diagnostico;
  if (d && d.total > 0) {
    if (!vigente(d.medidoEl, hoy, p.diasDeVigenciaDelDiagnostico)) {
      concluyente = false;
      razones.push(`medición del ${d.medidoEl} vencida, no se usa`);
    } else if (d.enLinea === 0) {
      // La regla del archivo: nada responde ≠ todo roto.
      const supuestos = d.total * p.fraccionSupuestaSiNadaResponde;
      puntos += supuestos * p.porEquipoCaido;
      concluyente = false;
      razones.push(
        `no responde ninguno de los ${d.total}: puede ser falta de energía o el enlace, ` +
          `así que se presupone la mitad caída en vez del peor caso`,
      );
    } else {
      const caidos = Math.max(0, d.total - d.enLinea);
      puntos += caidos * p.porEquipoCaido;
      razones.push(
        caidos === 0
          ? `los ${d.total} responden`
          : `${caidos} de ${d.total} sin responder`,
      );
    }
  }

  const tramo = tramoDe(escala, puntos);
  // Ojo con lo que `comparteDia` significa: que el trabajo es chico, no que vaya
  // a tener compañía. Con quién puede compartir lo decide `repartoDeTurnos`, y
  // un sitio de un solo turno tiene la mitad de los candidatos.
  if (sitio.abre.length === 1) {
    razones.push(`abre sólo a la ${sitio.abre[0]!}, así que sólo acompaña a uno del otro turno`);
  }

  return {
    puntos: Math.round(puntos * 100) / 100,
    dias: tramo.dias,
    comparteDia: tramo.comparteDia,
    diagnosticoConcluyente: concluyente,
    porQue: `${Math.round(puntos * 10) / 10} pts (${razones.join("; ")}) → ${tramo.dias} día(s)`,
  };
}

/**
 * Si dos sitios pueden ocupar el mismo día.
 *
 * No alcanza con que los dos sean chicos: uno tiene que poder a la mañana y el
 * otro a la tarde. Dos sitios que sólo abren a la mañana son dos días, por más
 * que estén en la misma cuadra — y ese es justamente el caso que hace caer el
 * volumen de una zona entera.
 */
export function puedenCompartirDia(
  a: Sitio,
  b: Sitio,
  escala: Escala,
  hoy?: string,
  turnos: TurnosDe = (s) => s.abre,
): boolean {
  const ca = estimarCarga(a, escala, hoy);
  const cb = estimarCarga(b, escala, hoy);
  if (!ca.comparteDia || !cb.comparteDia || ca.dias !== 1 || cb.dias !== 1) return false;
  return repartoDeTurnos(a, b, turnos) !== null;
}

/**
 * En qué turnos se puede entrar a un sitio.
 *
 * Por defecto, los que el sitio abre. Quien planifica puede recortarlos más: una
 * cuadrilla que hace las obras a la mañana y los mantenimientos a la tarde deja
 * un solo turno posible por trabajo, aunque el edificio esté abierto todo el día
 * (ver `Tecnico.turnoPorTipo`).
 */
export type TurnosDe = (sitio: Sitio) => readonly ("mañana" | "tarde")[];

/** Quién va a la mañana y quién a la tarde, o `null` si no hay forma. */
export function repartoDeTurnos(
  a: Sitio,
  b: Sitio,
  turnos: TurnosDe = (s) => s.abre,
): { mañana: Sitio; tarde: Sitio } | null {
  const ta = turnos(a);
  const tb = turnos(b);
  if (ta.includes("mañana") && tb.includes("tarde")) return { mañana: a, tarde: b };
  if (tb.includes("mañana") && ta.includes("tarde")) return { mañana: b, tarde: a };
  return null;
}
