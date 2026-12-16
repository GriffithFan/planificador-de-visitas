/**
 * Qué sitios conviene juntar en un mismo día.
 *
 * La tentación es agrupar por zona y listo, pero la zona es una división
 * administrativa: dos sitios del mismo departamento pueden estar a 90 km y dos
 * de departamentos distintos, a 3 km. Para decidir qué se junta hay que mirar
 * la distancia real.
 *
 * Aun así el emparejamiento no cruza zonas, y es a propósito: el plan se entrega
 * ordenado por zona porque así lo lee la operación, y un par que las cruza
 * obliga a leer dos secciones para entender un día.
 */

import type { Sitio } from "../dominio/tipos.js";

const RADIO_TIERRA_KM = 6371;

/** Distancia en kilómetros sobre la esfera. Alcanza de sobra para decidir qué se junta. */
export function distanciaKm(a: Sitio, b: Sitio): number {
  const rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return RADIO_TIERRA_KM * 2 * Math.asin(Math.sqrt(h));
}

/**
 * Dos distancias que diferten en menos de esto se consideran iguales.
 *
 * Hace falta porque los grados vienen de restas en punto flotante: dos pares que
 * en el papel están exactamente a la misma distancia salen a 11.119492664455873
 * y 11.119492664456201. Sin tolerancia, cuál gana depende del último bit, y el
 * plan cambia de forma impredecible al reordenar la entrada. Un metro es mucho
 * menos de lo que cualquier decisión de ruteo puede notar.
 */
const EMPATE_KM = 0.001;

/**
 * Arma `cuantos` pares tomando cada vez los dos sitios más cercanos que quedan.
 *
 * Es voraz, no óptimo: toma los pares más cortos primero, sin mirar en qué deja
 * al resto. Lo óptimo acá sería un emparejamiento de peso mínimo (Blossom), y no
 * vale la pena — con los tamaños reales (decenas de sitios por zona) la
 * diferencia son unos pocos kilómetros, y el voraz se explica en una frase
 * frente a quien tiene que manejar hasta ahí.
 *
 * `compatibles` filtra qué parejas son admisibles antes de mirar la distancia.
 * Dos sitios pegados que sólo abren a la mañana están cerca y aun así no pueden
 * compartir el día, y ese filtro no es asunto de la geografía: lo decide quien
 * llama. Si no se pasa, cualquier pareja vale.
 *
 * Devuelve los pares y los sitios que quedaron solos. Puede devolver menos pares
 * que los pedidos si el filtro no deja armarlos; eso no es un error, es el caso
 * de la zona entera de turno mañana.
 */
export function emparejarPorCercania(
  sitios: readonly Sitio[],
  cuantos: number,
  compatibles: (a: Sitio, b: Sitio) => boolean = () => true,
): { pares: [Sitio, Sitio][]; solos: Sitio[] } {
  if (cuantos < 0) throw new Error(`cantidad de pares negativa: ${cuantos}`);
  const maximo = Math.floor(sitios.length / 2);
  if (cuantos > maximo) {
    throw new Error(
      `se piden ${cuantos} pares con ${sitios.length} sitios: como máximo entran ${maximo}`,
    );
  }

  // Todos los pares posibles, ordenados por distancia. Ordenar una vez y después
  // ir tomando es más claro que buscar el mínimo en cada vuelta, y deja el
  // desempate en un solo lugar: a igual distancia, mandan los ids.
  const candidatos: { a: Sitio; b: Sitio; km: number }[] = [];
  for (let i = 0; i < sitios.length; i++) {
    for (let j = i + 1; j < sitios.length; j++) {
      const [a, b] = [sitios[i]!, sitios[j]!].sort((x, y) => x.id.localeCompare(y.id)) as [Sitio, Sitio];
      if (!compatibles(a, b)) continue;
      candidatos.push({ a, b, km: distanciaKm(a, b) });
    }
  }
  candidatos.sort(
    (p, q) =>
      (Math.abs(p.km - q.km) < EMPATE_KM ? 0 : p.km - q.km) ||
      p.a.id.localeCompare(q.a.id) ||
      p.b.id.localeCompare(q.b.id),
  );

  const usados = new Set<string>();
  const pares: [Sitio, Sitio][] = [];
  for (const c of candidatos) {
    if (pares.length === cuantos) break;
    if (usados.has(c.a.id) || usados.has(c.b.id)) continue;
    pares.push([c.a, c.b]);
    usados.add(c.a.id);
    usados.add(c.b.id);
  }

  return { pares, solos: sitios.filter((s) => !usados.has(s.id)) };
}
