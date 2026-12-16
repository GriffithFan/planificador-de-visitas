/**
 * Días hábiles.
 *
 * Toda la aritmética de fechas pasa por acá y usa UTC a propósito. Con fechas
 * locales, `new Date("2027-01-04")` y `new Date(2027, 0, 4)` caen en días
 * distintos según la zona horaria, y un plan generado en Buenos Aires a las 22h
 * arranca un día antes que el mismo plan generado en Madrid. Las fechas de este
 * dominio son días del calendario, no instantes: no tienen hora ni zona.
 */

const UN_DIA = 86_400_000;

/** `yyyy-mm-dd` → fecha UTC. Lanza si el texto no es una fecha real. */
export function aFecha(iso: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    throw new Error(`fecha con formato inválido: ${iso} (se espera yyyy-mm-dd)`);
  }
  const d = new Date(`${iso}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || aIso(d) !== iso) {
    // Atrapa el 31 de febrero, que Date acepta corriéndolo al 3 de marzo.
    throw new Error(`fecha inexistente: ${iso}`);
  }
  return d;
}

export function aIso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function sumarDias(iso: string, dias: number): string {
  return aIso(new Date(aFecha(iso).getTime() + dias * UN_DIA));
}

export function esFinDeSemana(iso: string): boolean {
  const dow = aFecha(iso).getUTCDay();
  return dow === 0 || dow === 6;
}

/**
 * Los días laborables de la ventana, en orden.
 *
 * Es la lista contra la que se planifica todo: el motor no suma fechas, avanza
 * sobre este arreglo. Así nunca produce un sábado "por error de aritmética",
 * porque un sábado no está en la lista.
 */
export function diasHabiles(
  desde: string,
  hasta: string,
  feriados: readonly string[] = [],
): string[] {
  const fin = aFecha(hasta).getTime();
  if (aFecha(desde).getTime() > fin) {
    throw new Error(`la ventana termina antes de empezar: ${desde} → ${hasta}`);
  }
  const noLaborables = new Set(feriados);
  const dias: string[] = [];
  for (let t = aFecha(desde).getTime(); t <= fin; t += UN_DIA) {
    const iso = aIso(new Date(t));
    if (!esFinDeSemana(iso) && !noLaborables.has(iso)) dias.push(iso);
  }
  return dias;
}

/**
 * Los días del calendario que una permanencia ocupa, de punta a punta.
 *
 * Incluye los no laborables del medio: si un trabajo de dos días arranca un
 * viernes, la permanencia se come el fin de semana. Eso no es un detalle de
 * presentación — es la razón por la que el motor no deja que eso pase.
 */
export function diasDePermanencia(desde: string, hasta: string): string[] {
  const fin = aFecha(hasta).getTime();
  const dias: string[] = [];
  for (let t = aFecha(desde).getTime(); t <= fin; t += UN_DIA) {
    dias.push(aIso(new Date(t)));
  }
  return dias;
}
