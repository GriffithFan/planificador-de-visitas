/**
 * Cuánto dura un trabajo, según su tamaño.
 *
 * La escala es un dato, no código: cada operación tiene la suya y cambia con el
 * tiempo. Lo que sí es código es la garantía de que la escala está bien formada,
 * porque una escala con un hueco produce planes que parecen correctos hasta que
 * aparece el sitio que cae justo en el hueco.
 */

import type { Escala, Sitio, Tramo } from "../dominio/tipos.js";

/**
 * Revisa que la escala cubra todos los tamaños posibles, sin huecos ni solapes.
 *
 * Se llama sola desde `duracionEnDias`, pero conviene llamarla al cargar la
 * configuración: así el error aparece al arrancar y no en el sitio número 400.
 */
export function validarEscala(escala: Escala): void {
  const { tramos } = escala;
  if (tramos.length === 0) throw new Error("la escala no tiene tramos");

  let piso = -1;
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
    if (!Number.isInteger(t.hasta)) {
      throw new Error(`el tramo ${i} termina en ${t.hasta}, que no es entero`);
    }
    if (t.hasta <= piso) {
      throw new Error(
        `los tramos tienen que ir de menor a mayor: el ${i} termina en ${t.hasta} ` +
          `y el anterior ya llegaba a ${piso}`,
      );
    }
    piso = t.hasta;
  });
}

function tramoDe(escala: Escala, tamaño: number): Tramo {
  if (!Number.isInteger(tamaño) || tamaño < 0) {
    throw new Error(`tamaño inválido: ${tamaño}`);
  }
  const t = escala.tramos.find((x) => x.hasta === null || tamaño <= x.hasta);
  // validarEscala garantiza que el último tramo es abierto, así que esto no pasa.
  if (!t) throw new Error(`ningún tramo cubre el tamaño ${tamaño}`);
  return t;
}

export function duracionEnDias(sitio: Sitio, escala: Escala): number {
  validarEscala(escala);
  return tramoDe(escala, sitio.equipos).dias;
}

/**
 * Si el sitio puede compartir el día con otro.
 *
 * El criterio no es el tamaño en sí: es que un trabajo que llena la jornada no
 * deja lugar para nada más. Por eso vive en el tramo y no en una constante
 * suelta — cuando cambia la escala, cambia solo.
 */
export function comparteDia(sitio: Sitio, escala: Escala): boolean {
  validarEscala(escala);
  return tramoDe(escala, sitio.equipos).comparteDia;
}
