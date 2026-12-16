/**
 * Datos sintéticos.
 *
 * Los sitios se generan con un azar sembrado, así que el ejemplo da siempre el
 * mismo plan y sirve de caso de prueba. No hay ningún dato real acá: las
 * coordenadas se sortean dentro de un rectángulo por zona, los nombres son del
 * tipo "Sitio 12" y el depósito es un punto redondeado del conurbano, no una
 * dirección.
 *
 * Las cuatro zonas están a distancias muy distintas de ese depósito a propósito:
 * es lo que hace que el plan tenga algo que decidir. Con todas las zonas a la
 * misma distancia, el orden de recorrido y las estadías no significan nada.
 */

import type { Escala, Pedido, Punto, Sitio, Tecnico, TipoDeTrabajo } from "../dominio/tipos.js";

/** Generador congruencial lineal: alcanza de sobra y hace el ejemplo reproducible. */
function azar(semilla: number): () => number {
  let s = semilla >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

/**
 * El depósito: de acá salen los equipos y contra acá se miden las distancias.
 *
 * Es un parámetro del pedido, no una constante del dominio, justamente para que
 * el domicilio real de cada operación quede fuera del código.
 */
export const DEPOSITO: Punto = { lat: -34.7, lon: -58.4 };

/**
 * Escala típica de un trabajo de mantenimiento, en PUNTOS de carga.
 *
 * Los puntos no son equipos: un equipo suma 1, un aula 0,25 y un equipo caído
 * otro 1 (ver `reglas/carga.ts`). Los dos escalones están donde la operación los
 * siente, y estos tres casos son los que los fijaron:
 *
 *   · 15 equipos, 16 aulas, 2 caídos → 21 pts → 2 días
 *   · 15 equipos, 16 aulas, 0 caídos → 19 pts → 1 día entero
 *   · 15 equipos, nada en línea      → 15 + 7,5 = 22,5 pts → 2 días de margen
 *
 * El tercero es el importante: no es que se den por rotos los quince, es que con
 * el sitio entero mudo no se sabe qué hay y se reserva margen.
 */
export const ESCALA_MANTENIMIENTO: Escala = {
  tramos: [
    { hasta: 12, dias: 1, comparteDia: true },
    { hasta: 20, dias: 1, comparteDia: false },
    { hasta: null, dias: 2, comparteDia: false },
  ],
};

/** Una renovación es trabajo pesado: nunca comparte el día y arranca en tres. */
export const ESCALA_RENOVACION: Escala = {
  tramos: [
    { hasta: 12, dias: 3, comparteDia: false },
    { hasta: 20, dias: 4, comparteDia: false },
    { hasta: null, dias: 5, comparteDia: false },
  ],
};

/** Cada zona con su rectángulo. El orden de la lista no significa nada; la distancia sí. */
const ZONAS = [
  { nombre: "Conurbano", lat: -34.75, lon: -58.45 },
  { nombre: "Pampa", lat: -36.6, lon: -59.6 },
  { nombre: "Centro", lat: -32.4, lon: -60.6 },
  { nombre: "Litoral Norte", lat: -30.5, lon: -58.1 },
] as const;

export function sitiosDeEjemplo(cantidad = 30, semilla = 7): Sitio[] {
  const r = azar(semilla);
  const sitios: Sitio[] = [];
  for (let i = 0; i < cantidad; i++) {
    const zona = ZONAS[i % ZONAS.length]!;
    const tipo: TipoDeTrabajo = r() < 0.18 ? "renovacion" : "mantenimiento";
    // Cola larga: muchos chicos y unos pocos grandes, como en la realidad.
    const equipos = Math.max(1, Math.floor(r() ** 3 * 26));
    // Uno de cada tres abre en un solo turno. Es la proporción que hace caer el
    // volumen de una zona sin que se note en el conteo de sitios.
    const dado = r();
    const abre: readonly ("mañana" | "tarde")[] =
      dado < 0.25 ? ["mañana"] : dado < 0.33 ? ["tarde"] : ["mañana", "tarde"];

    const comun = {
      id: `S${String(i + 1).padStart(3, "0")}`,
      nombre: `Sitio ${i + 1}`,
      zona: zona.nombre,
      equipos,
      aulas: Math.max(1, Math.round(equipos * (0.8 + r() * 1.2))),
      abre,
      lat: zona.lat - r() * 0.9,
      lon: zona.lon - r() * 0.7,
      tipo,
    } satisfies Sitio;

    // Uno de cada ocho tiene fecha límite: una garantía por vencer.
    const apuro = r();
    const conFecha: Sitio =
      apuro < 0.12
        ? { ...comun, venceEl: ["2027-03-12", "2027-03-19", "2027-03-26"][i % 3]! }
        : comun;

    // Dos de cada tres tienen medición de red. De esos, uno de cada seis está
    // enteramente mudo: el caso que la escala NO trata como catástrofe.
    const medido = r();
    if (medido < 0.65) {
      const mudo = r() < 0.16;
      sitios.push({
        ...conFecha,
        diagnostico: {
          total: equipos,
          enLinea: mudo ? 0 : Math.round(equipos * (0.5 + r() * 0.5)),
          medidoEl: "2027-02-24",
        },
      });
    } else {
      sitios.push(conFecha);
    }
  }
  return sitios;
}

/**
 * El equipo, con el territorio ya repartido.
 *
 * `Litoral Norte` la pueden hacer dos: la cuadrilla que llega desde el depósito
 * y un contratista que vive ahí. El planificador le da el trabajo al que menos
 * carga tiene, y como el contratista declara su propia base, sus estadías en esa
 * zona no figuran como viajes largos — porque no lo son.
 */
export const TECNICOS: Tecnico[] = [
  {
    id: "T01",
    nombre: "Cuadrilla sur",
    hace: ["mantenimiento"],
    zonas: ["Conurbano", "Pampa"],
    // Una semana de licencia pedida con un mes de anticipación.
    noDisponible: ["2027-03-15", "2027-03-16", "2027-03-17", "2027-03-18", "2027-03-19"],
  },
  {
    id: "T02",
    nombre: "Cuadrilla centro",
    hace: ["mantenimiento"],
    zonas: ["Centro", "Litoral Norte"],
    // Las mañanas las tiene tomadas con obra, así que mantiene de tarde. El
    // precio es que nunca junta dos en un día, y las escuelas que sólo abren a
    // la mañana no son para ella: el plan lo dice en vez de agendarlas igual.
    turnoPorTipo: { mantenimiento: "tarde" },
  },
  {
    id: "T03",
    nombre: "Cuadrilla de renovaciones",
    hace: ["renovacion"],
    zonas: ["Conurbano", "Pampa", "Centro", "Litoral Norte"],
  },
  {
    id: "T04",
    nombre: "Contratista del litoral",
    hace: ["mantenimiento"],
    zonas: ["Litoral Norte"],
    base: { lat: -30.8, lon: -58.3 },
    // Vive en la zona: para él una tanda de cinco días es normal, no un viaje
    // tirado a la basura. Con el mínimo general de treinta, cada tanda suya
    // saldría como problema y taparía los avisos de los que sí viajan.
    estadiaMinimaEnDias: 5,
  },
];

export function pedidoDeEjemplo(cantidad = 30, semilla = 7): Pedido {
  return {
    sitios: sitiosDeEjemplo(cantidad, semilla),
    tecnicos: TECNICOS,
    ventana: { desde: "2027-03-01", hasta: "2027-04-02", feriados: ["2027-03-24"] },
    escalas: { mantenimiento: ESCALA_MANTENIMIENTO, renovacion: ESCALA_RENOVACION },
    deposito: DEPOSITO,
  };
}
