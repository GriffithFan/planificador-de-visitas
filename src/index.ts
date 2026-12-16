export type {
  Costo,
  Diagnostico,
  Escala,
  Estadia,
  Pedido,
  Pesos,
  Plan,
  Preferencias,
  Punto,
  Salto,
  Sitio,
  Tecnico,
  TipoDeTrabajo,
  Tramo,
  Turno,
  Ventana,
  Visita,
} from "./dominio/tipos.js";

export { planificar, repartirPares } from "./planificar/motor.js";
export { INVARIANTES, reporte, validar } from "./validar/invariantes.js";
export type { Invariante, Violacion } from "./validar/invariantes.js";
export {
  estimarCarga,
  puedenCompartirDia,
  repartoDeTurnos,
  validarEscala,
  PESOS,
} from "./reglas/carga.js";
export type { Carga } from "./reglas/carga.js";
export { distanciaKm as distanciaEntreSitios, emparejarPorCercania } from "./reglas/cercania.js";
export {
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
} from "./reglas/territorio.js";
export {
  aFecha,
  aIso,
  diasDePermanencia,
  diasHabiles,
  esFinDeSemana,
  sumarDias,
} from "./reglas/calendario.js";
