/**
 * El vocabulario del problema.
 *
 * Un planificador de visitas reparte trabajos entre personas y días. Suena a
 * calendario, pero no lo es: lo difícil no es la fecha, son las reglas que la
 * fecha tiene que respetar, que vienen de la operación y se contradicen entre sí.
 *
 * Las reglas viven en `src/reglas` y las invariantes que el resultado tiene que
 * cumplir, en `src/validar`. Acá sólo están los sustantivos.
 */

/** Qué clase de trabajo hay que hacer. Distinta clase, distinta persona y distinta duración. */
export type TipoDeTrabajo = "mantenimiento" | "renovacion";

/** En qué franja del día se trabaja. */
export type Turno = "mañana" | "tarde" | "completo";

/** Un punto en el mapa. La base es el depósito: de ahí sale y ahí vuelve el equipo. */
export interface Punto {
  lat: number;
  lon: number;
}

/**
 * Lo que la red dice de un sitio antes de ir.
 *
 * Sirve para estimar el trabajo: un sitio con dos equipos caídos se resuelve en
 * una visita corta, uno con la mitad caída no. Ver `reglas/carga.ts`, que
 * explica por qué un sitio **enteramente** caído no cuenta como el peor caso.
 */
export interface Diagnostico {
  /** Equipos que el sitio debería tener en línea. */
  total: number;
  /** Cuántos respondían en la última medición. */
  enLinea: number;
  /** Cuándo se midió. Una medición vieja vale menos que uno fresca. */
  medidoEl?: string; // yyyy-mm-dd
}

/** Un lugar al que hay que ir. */
export interface Sitio {
  id: string;
  nombre: string;
  /**
   * El agrupador administrativo: departamento, partido, comuna. No es lo mismo
   * que la cercanía real — dos sitios de la misma zona pueden estar a 90 km —
   * pero la operación piensa en zonas, se reparte por zona y una persona se
   * queda en una zona por temporadas.
   */
  zona: string;
  /** Equipos instalados. Es la señal principal del tamaño del trabajo. */
  equipos: number;
  /** Ambientes a recorrer. Dos sitios de diez equipos no son iguales si uno tiene el triple de aulas. */
  aulas?: number;
  /**
   * En qué turnos se puede entrar. Un sitio que sólo abre a la mañana no admite
   * una visita de tarde, y dos sitios así **no pueden compartir el día** aunque
   * los dos sean chicos y estén pegados.
   */
  abre: readonly ("mañana" | "tarde")[];
  lat: number;
  lon: number;
  tipo: TipoDeTrabajo;
  diagnostico?: Diagnostico;
}

/** Quién puede ir. */
export interface Tecnico {
  id: string;
  nombre: string;
  /** Qué tipos de trabajo hace. Una persona que no hace renovaciones no recibe ninguna. */
  hace: readonly TipoDeTrabajo[];
  /**
   * Las zonas que le tocan, y **no se mueven**. El reparto territorial se decide
   * antes y afuera de acá: por acuerdos con contratistas, por dónde vive cada
   * uno, por historia. El planificador lo toma como dato, no lo optimiza.
   */
  zonas: readonly string[];
  /** De dónde sale. Si no se dice, del depósito. */
  base?: Punto;
}

/** Un trabajo ya puesto en el calendario. */
export interface Visita {
  sitioId: string;
  tecnicoId: string;
  /** Primer día de permanencia. */
  desde: string; // yyyy-mm-dd
  /** ÚLTIMO día de permanencia, no el día siguiente. Del 04 al 08 son cinco días. */
  hasta: string; // yyyy-mm-dd
  /** Cuántos días hábiles ocupa. */
  dias: number;
  turno: Turno;
  /** Por qué dura lo que dura. Va al plan para que la estimación se pueda discutir. */
  porQue?: string;
}

/** Cuánto tiempo seguido estuvo una persona en una zona. */
export interface Estadia {
  tecnicoId: string;
  zona: string;
  desde: string;
  hasta: string;
  /** Días de calendario entre la primera y la última visita, extremos incluidos. */
  diasCorridos: number;
  visitas: number;
  /**
   * Distancia de la zona a la base de esa persona (la suya si la declaró, el
   * depósito si no), para saber si el viaje se justificaba.
   */
  kmDesdeLaBase: number;
}

export interface Plan {
  visitas: readonly Visita[];
  /** Los sitios que no entraron, con el motivo. Un plan incompleto se dice, no se esconde. */
  sinUbicar: readonly { sitioId: string; motivo: string }[];
  /** Cuánto duró cada paso por cada zona. Es lo que se mira para saber si el plan hace viajar de más. */
  estadias: readonly Estadia[];
  /** Observaciones que no invalidan el plan pero conviene leer antes de mandarlo. */
  avisos: readonly string[];
}

/**
 * Qué duración le corresponde a una carga de trabajo.
 *
 * Es un escalón por tramo, no una fórmula continua: la operación razona con
 * tramos ("hasta diez es chico"), y una fórmula da duraciones que nadie puede
 * defender frente a un cliente. `hasta: null` es el último tramo, sin techo.
 */
export interface Tramo {
  hasta: number | null;
  dias: number;
  /** Si los trabajos de este tramo pueden compartir el día con otro. */
  comparteDia: boolean;
}

export interface Escala {
  /** Ordenados de menor a mayor. `validarEscala` se encarga de que no haya huecos. */
  tramos: readonly Tramo[];
  /** Cuánto suma cada señal a la carga. Ver `reglas/carga.ts`. */
  pesos?: Partial<Pesos>;
}

export interface Pesos {
  porEquipo: number;
  porAula: number;
  /** Un equipo caído es trabajo extra: hay que llegar, diagnosticar y reponer. */
  porEquipoCaido: number;
  /**
   * Qué fracción se supone caída cuando el diagnóstico dice que NO responde
   * nada. Ver `reglas/carga.ts`: un sitio entero fuera de línea casi nunca son
   * todos los equipos rotos.
   */
  fraccionSupuestaSiNadaResponde: number;
  /** Después de estos días, una medición ya no se usa para estimar. */
  diasDeVigenciaDelDiagnostico: number;
}

export interface Ventana {
  desde: string; // yyyy-mm-dd
  hasta: string; // yyyy-mm-dd
  /** Días no laborables dentro de la ventana, además de sábados y domingos. */
  feriados: readonly string[];
}

/** Lo que el plan quiere lograr además de entrar en el calendario. */
export interface Preferencias {
  /**
   * Días corridos que conviene quedarse en una zona antes de moverse.
   *
   * No es una restricción dura: si no hay caudal, no hay con qué llenar el mes.
   * Es el objetivo contra el que se mide el plan, y de ahí salen los avisos.
   */
  estadiaMinimaEnDias: number;
  /**
   * A partir de esta distancia al depósito, ir y volver en el día deja de tener
   * sentido y la estadía corta se reporta como problema, no como detalle.
   */
  kmQueJustificanQuedarse: number;
}

export interface Pedido {
  sitios: readonly Sitio[];
  tecnicos: readonly Tecnico[];
  ventana: Ventana;
  /** Una escala por tipo de trabajo: una renovación no dura lo mismo que un mantenimiento. */
  escalas: Readonly<Record<TipoDeTrabajo, Escala>>;
  /** El depósito: desde acá se miden las distancias. */
  deposito: Punto;
  preferencias?: Partial<Preferencias>;
}
