/**
 * El vocabulario del problema.
 *
 * Un planificador de visitas reparte trabajos entre personas y días. Suena a
 * calendario, pero no lo es: lo que hace difícil el problema no es poner fechas,
 * es que las fechas tienen que respetar reglas que vienen de la operación y que
 * se contradicen entre sí.
 *
 * Las reglas viven en `src/reglas` y las invariantes que el resultado tiene que
 * cumplir, en `src/validar`. Acá sólo están los sustantivos.
 */

/** Qué clase de trabajo hay que hacer. Distinta clase, distinta persona y distinta duración. */
export type TipoDeTrabajo = "mantenimiento" | "renovacion";

/** Un lugar al que hay que ir. */
export interface Sitio {
  id: string;
  nombre: string;
  /**
   * El agrupador administrativo: departamento, partido, comuna. No es lo mismo
   * que la cercanía real — dos sitios de la misma zona pueden estar a 90 km —
   * pero la operación piensa en zonas, así que el plan se ordena por zona y la
   * distancia se usa sólo para decidir qué se junta dentro de una.
   */
  zona: string;
  /**
   * El tamaño del trabajo. Acá es cantidad de equipos instalados; en otra
   * operación sería metros, bocas o camas. Lo único que importa es que es el
   * número del que sale la duración.
   */
  equipos: number;
  lat: number;
  lon: number;
  tipo: TipoDeTrabajo;
}

/** Quién puede ir. */
export interface Tecnico {
  id: string;
  nombre: string;
  /** Qué tipos de trabajo hace. Una persona que no hace renovaciones no recibe ninguna. */
  hace: readonly TipoDeTrabajo[];
}

/** En qué franja del día se trabaja. */
export type Turno = "mañana" | "tarde" | "completo";

/** Un trabajo ya puesto en el calendario. */
export interface Visita {
  sitioId: string;
  tecnicoId: string;
  /** Primer día de permanencia. */
  desde: string; // yyyy-mm-dd
  /** ÚLTIMO día de permanencia, no el día siguiente. Del 04 al 08 son cinco días. */
  hasta: string; // yyyy-mm-dd
  /** Cuántos días hábiles ocupa. Coincide con la cantidad de días entre `desde` y `hasta`. */
  dias: number;
  turno: Turno;
}

export interface Plan {
  visitas: readonly Visita[];
  /** Los sitios que no entraron, con el motivo. Un plan incompleto se dice, no se esconde. */
  sinUbicar: readonly { sitioId: string; motivo: string }[];
}

/**
 * Qué duración le corresponde a un trabajo según su tamaño.
 *
 * Es un escalón por tramo, no una fórmula: la operación razona con tramos
 * ("hasta diez es chico"), y una fórmula continua da duraciones que nadie puede
 * defender frente a un cliente. `hasta: null` es el último tramo, sin techo.
 */
export interface Tramo {
  hasta: number | null;
  dias: number;
  /** Si los sitios de este tramo pueden compartir el día con otro. */
  comparteDia: boolean;
}

export interface Escala {
  /** Ordenados de menor a mayor. `validarEscala` se encarga de que no haya huecos. */
  tramos: readonly Tramo[];
}

export interface Ventana {
  desde: string; // yyyy-mm-dd
  hasta: string; // yyyy-mm-dd
  /** Días no laborables dentro de la ventana, además de sábados y domingos. */
  feriados: readonly string[];
}

export interface Pedido {
  sitios: readonly Sitio[];
  tecnicos: readonly Tecnico[];
  ventana: Ventana;
  /** Una escala por tipo de trabajo: una renovación no dura lo mismo que un mantenimiento. */
  escalas: Readonly<Record<TipoDeTrabajo, Escala>>;
}
