/**
 * Datos sintéticos.
 *
 * Los sitios se generan con un azar sembrado, así que el ejemplo da siempre el
 * mismo plan y sirve de caso de prueba. No hay ningún dato real acá: las
 * coordenadas se sortean dentro de un rectángulo y los nombres son del tipo
 * "Sitio 12".
 */

import type { Escala, Pedido, Sitio, Tecnico, TipoDeTrabajo } from "../dominio/tipos.js";

/** Generador congruencial lineal: alcanza de sobra y hace el ejemplo reproducible. */
function azar(semilla: number): () => number {
  let s = semilla >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

/**
 * Escala típica de un trabajo de mantenimiento.
 *
 * Los dos escalones están donde la operación los siente: hasta diez el trabajo
 * se hace en media jornada y se puede juntar con otro; de ahí a quince llena el
 * día; de dieciséis para arriba no se termina en uno.
 */
export const ESCALA_MANTENIMIENTO: Escala = {
  tramos: [
    { hasta: 10, dias: 1, comparteDia: true },
    { hasta: 15, dias: 1, comparteDia: false },
    { hasta: null, dias: 2, comparteDia: false },
  ],
};

/** Una renovación es trabajo pesado: nunca comparte el día y arranca en tres. */
export const ESCALA_RENOVACION: Escala = {
  tramos: [
    { hasta: 10, dias: 3, comparteDia: false },
    { hasta: 15, dias: 4, comparteDia: false },
    { hasta: null, dias: 5, comparteDia: false },
  ],
};

const ZONAS = ["Norte", "Centro", "Litoral", "Sur"] as const;

export function sitiosDeEjemplo(cantidad = 30, semilla = 7): Sitio[] {
  const r = azar(semilla);
  const sitios: Sitio[] = [];
  for (let i = 0; i < cantidad; i++) {
    const zona = ZONAS[i % ZONAS.length]!;
    // Cada zona vive en su propio rectángulo, para que la cercanía dentro de una
    // zona signifique algo y el emparejamiento tenga de dónde elegir.
    const base = ZONAS.indexOf(zona);
    const tipo: TipoDeTrabajo = r() < 0.18 ? "renovacion" : "mantenimiento";
    sitios.push({
      id: `S${String(i + 1).padStart(3, "0")}`,
      nombre: `Sitio ${i + 1}`,
      zona,
      // Cola larga: muchos chicos y unos pocos grandes, como en la realidad.
      equipos: Math.max(0, Math.floor(r() ** 3 * 26)),
      lat: -31 - base * 1.2 - r() * 0.9,
      lon: -59 - base * 0.8 - r() * 0.7,
      tipo,
    });
  }
  return sitios;
}

export const TECNICOS: Tecnico[] = [
  { id: "T01", nombre: "Equipo de mantenimiento", hace: ["mantenimiento"] },
  { id: "T02", nombre: "Equipo de renovaciones", hace: ["renovacion"] },
];

export function pedidoDeEjemplo(cantidad = 30, semilla = 7): Pedido {
  return {
    sitios: sitiosDeEjemplo(cantidad, semilla),
    tecnicos: TECNICOS,
    ventana: { desde: "2027-03-01", hasta: "2027-04-02", feriados: ["2027-03-24"] },
    escalas: { mantenimiento: ESCALA_MANTENIMIENTO, renovacion: ESCALA_RENOVACION },
  };
}
