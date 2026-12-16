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
  /**
   * Hasta cuándo hay tiempo. Una garantía, un compromiso contractual, un equipo
   * que se cae de cobertura.
   *
   * Es la única cosa que le gana a la ruta: un trabajo que vence manda sobre el
   * orden por cercanía, porque una multa cuesta más que ochenta kilómetros.
   */
  venceEl?: string; // yyyy-mm-dd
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
  /**
   * Días en los que esta persona no trabaja: vacaciones, licencia, el día de
   * taller del vehículo.
   *
   * El plan supone que los veintidós hábiles están disponibles, y eso es falso
   * por lo menos una vez por mes. Un bloque de dos días tampoco puede saltar por
   * encima de uno de estos días: son dos jornadas seguidas, no dos jornadas.
   */
  noDisponible?: readonly string[]; // yyyy-mm-dd
  /**
   * Cuántos días corridos conviene que dure SU paso por una zona.
   *
   * La preferencia general no alcanza: uno vive en la zona y otro viaja seis
   * horas. Para el primero una tanda de dos días es normal; para el segundo es
   * un viaje tirado a la basura, y con un solo número los avisos de uno tapan
   * los del otro.
   */
  estadiaMinimaEnDias?: number;
  /**
   * El turno fijo que esta persona le da a cada tipo de trabajo.
   *
   * Es un patrón real: la misma cuadrilla hace las obras a la mañana y los
   * mantenimientos a la tarde, porque la obra necesita el día entero del
   * edificio y el mantenimiento no. Declararlo permite meter un trabajo de cada
   * tipo en el mismo día; no declararlo deja que cada sitio use el turno que
   * tenga libre.
   */
  turnoPorTipo?: Readonly<Partial<Record<TipoDeTrabajo, "mañana" | "tarde">>>;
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

/**
 * Un traslado entre dos trabajos consecutivos de la misma persona.
 *
 * Es donde se va el combustible y las horas que no se facturan. Un salto largo
 * **dentro de una zona** casi siempre es un error de ruta: había un sitio más
 * cerca para hacer ese día. Un salto largo **al cambiar de zona** es otra cosa,
 * y es legítimo: en la zona anterior ya no quedaba nada, así que hubo que
 * manejar doscientos cincuenta kilómetros un miércoles. Eso no se evita, se
 * hace una sola vez.
 */
export interface Salto {
  tecnicoId: string;
  de: string; // sitioId
  a: string; // sitioId
  /** La zona de la que se sale. Si `cambiaDeZona`, la de llegada es otra. */
  zona: string;
  /** El día del trabajo de origen y el del de destino. Iguales si es un salto del mismo día. */
  desde: string;
  hasta: string;
  km: number;
  mismoDia: boolean;
  cambiaDeZona: boolean;
}

/**
 * Lo que el plan cuesta, en las unidades en las que se paga.
 *
 * No hay precios acá a propósito: los precios cambian todos los meses y no son
 * del dominio. Lo que el planificador puede decir sin equivocarse es cuántos
 * kilómetros se manejan, cuántas noches se duerme afuera y cuántas jornadas se
 * trabajan. Multiplicarlo por la tarifa del mes es de quien lo paga.
 */
export interface Costo {
  /** Ida desde la base, todos los saltos, y la vuelta. */
  kmDeViaje: number;
  /** Noches fuera de la base, contando sólo las zonas lo bastante lejanas. */
  nochesFuera: number;
  /** Días con al menos un trabajo. No es lo mismo que la cantidad de visitas. */
  jornadas: number;
}

export interface Plan {
  visitas: readonly Visita[];
  /** Los sitios que no entraron, con el motivo. Un plan incompleto se dice, no se esconde. */
  sinUbicar: readonly { sitioId: string; motivo: string }[];
  /** Cuánto duró cada paso por cada zona. Es lo que se mira para saber si el plan hace viajar de más. */
  estadias: readonly Estadia[];
  /** Cada traslado entre dos trabajos seguidos, con su distancia. */
  saltos: readonly Salto[];
  /** El plan en kilómetros, noches y jornadas. */
  costo: Costo;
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
  /**
   * Cuántos kilómetros son demasiados para moverse de un día al siguiente.
   *
   * Arriba de esto, el día empieza con dos horas de ruta. Se tolera **sólo**
   * cuando se cambia de zona, porque en la anterior ya no quedaba nada que
   * hacer; dentro de una misma zona, un salto así quiere decir que el orden de
   * los días está mal armado.
   */
  kmEntreDiasSeguidos: number;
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
