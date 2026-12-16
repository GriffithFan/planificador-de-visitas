export type {
  Escala,
  Pedido,
  Plan,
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
export { comparteDia, duracionEnDias, validarEscala } from "./reglas/escala.js";
export { distanciaKm, emparejarPorCercania } from "./reglas/cercania.js";
export {
  aFecha,
  aIso,
  diasDePermanencia,
  diasHabiles,
  esFinDeSemana,
  sumarDias,
} from "./reglas/calendario.js";
