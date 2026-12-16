/**
 * Zonas, distancias y estadías.
 *
 * ── Las zonas no se optimizan ──────────────────────────────────────────────
 *
 * Quién atiende cada zona se decide afuera de acá: por acuerdos con los
 * contratistas, por dónde vive cada uno, por historia. El planificador lo toma
 * como dato. Uno que reasigna territorios por su cuenta produce planes que nadie
 * ejecuta, porque rompen acuerdos que no están en los datos.
 *
 * ── Por qué conviene quedarse ──────────────────────────────────────────────
 *
 * Mandar a alguien 300 km el lunes, traerlo, y volver a mandarlo el jueves
 * cuesta dos viajes para dos días de trabajo. El mismo trabajo hecho en días
 * seguidos cuesta un viaje; y si el paso se estira a semanas, deja de ser hotel
 * y pasa a ser un alquiler, que por mes sale una fracción.
 *
 * Por eso el plan agrupa por zona y **no vuelve** a una zona que ya dejó. La
 * estadía mínima no es una restricción dura: si en la zona hay tres días de
 * trabajo, no hay con qué llenar un mes. Es el objetivo contra el que se mide
 * el plan, y de ahí salen los avisos.
 *
 * ── Desde dónde se mide ────────────────────────────────────────────────────
 *
 * Del depósito, que es de donde salen los equipos. Salvo que la persona tenga
 * su propia base declarada: un contratista que vive en la zona no está haciendo
 * ningún viaje largo, y medirlo contra el depósito lo haría aparecer como el
 * peor caso del plan siendo el mejor.
 */

import type { Estadia, Plan, Punto, Sitio, Tecnico } from "../dominio/tipos.js";
import { diasDePermanencia } from "./calendario.js";

const RADIO_TIERRA_KM = 6371;

/** Distancia en kilómetros sobre la esfera. Alcanza de sobra para decidir rutas y estadías. */
export function distanciaKm(a: Punto, b: Punto): number {
  const rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return RADIO_TIERRA_KM * 2 * Math.asin(Math.sqrt(h));
}

/** El centro de una zona: el promedio de sus sitios. Sirve para medirla contra una base. */
export function centroDe(sitios: readonly Sitio[]): Punto {
  if (sitios.length === 0) throw new Error("no se puede centrar una zona sin sitios");
  return {
    lat: sitios.reduce((n, s) => n + s.lat, 0) / sitios.length,
    lon: sitios.reduce((n, s) => n + s.lon, 0) / sitios.length,
  };
}

/** Qué tan lejos está cada zona de una base. Las lejanas son las que más ganan con quedarse. */
export function kmPorZona(sitios: readonly Sitio[], base: Punto): Map<string, number> {
  const out = new Map<string, number>();
  for (const zona of new Set(sitios.map((s) => s.zona))) {
    out.set(zona, distanciaKm(base, centroDe(sitios.filter((s) => s.zona === zona))));
  }
  return out;
}

/**
 * Quién atiende cada zona, según el reparto territorial que ya existe.
 *
 * Devuelve también las zonas sin dueño: un sitio en una zona que nadie cubre no
 * se puede planificar, y eso se dice en vez de asignárselo a cualquiera.
 */
export function duenoDeCadaZona(
  sitios: readonly Sitio[],
  tecnicos: readonly Tecnico[],
): { dueno: Map<string, Tecnico[]>; huerfanas: string[] } {
  const dueno = new Map<string, Tecnico[]>();
  const huerfanas: string[] = [];
  for (const zona of [...new Set(sitios.map((s) => s.zona))].sort()) {
    const suyos = [...tecnicos]
      .filter((t) => t.zonas.includes(zona))
      .sort((a, b) => a.id.localeCompare(b.id));
    if (suyos.length === 0) huerfanas.push(zona);
    else dueno.set(zona, suyos);
  }
  return { dueno, huerfanas };
}

/**
 * El orden en que conviene recorrer las zonas de una persona.
 *
 * De más lejos a más cerca. La idea es salir con el viaje largo y volver
 * acercándose: si algo se corre al final de la ventana, lo que queda sin hacer
 * es lo que está a una hora de la base, no lo que está a seis.
 */
export function ordenDeRecorrido(
  zonas: readonly string[],
  km: ReadonlyMap<string, number>,
): string[] {
  return [...zonas].sort((a, b) => (km.get(b) ?? 0) - (km.get(a) ?? 0) || a.localeCompare(b));
}

/**
 * Cuánto duró cada paso por cada zona, leído del plan ya armado.
 *
 * Una zona visitada en dos tandas separadas produce DOS estadías. Eso es
 * justamente lo que se quiere ver: dos estadías cortas en una zona lejana son
 * dos viajes que podrían haber sido uno.
 *
 * `base` dice desde dónde se mide la distancia de cada persona: su propia base
 * si la declaró, el depósito si no.
 */
export function estadiasDe(
  plan: Pick<Plan, "visitas">,
  sitios: readonly Sitio[],
  base: (tecnicoId: string) => Punto,
): Estadia[] {
  const zonaDe = new Map(sitios.map((s) => [s.id, s.zona]));
  const estadias: Estadia[] = [];

  for (const tecnicoId of [...new Set(plan.visitas.map((v) => v.tecnicoId))].sort()) {
    const km = kmPorZona(sitios, base(tecnicoId));
    const suyas = plan.visitas
      .filter((v) => v.tecnicoId === tecnicoId)
      .sort((a, b) => a.desde.localeCompare(b.desde) || a.sitioId.localeCompare(b.sitioId));

    let actual: (Estadia & { _ultimo: string }) | null = null;
    for (const v of suyas) {
      const zona = zonaDe.get(v.sitioId);
      if (zona === undefined) continue;
      if (actual !== null && actual.zona === zona) {
        if (v.hasta > actual.hasta) actual.hasta = v.hasta;
        // Dos visitas del mismo día son un día de trabajo, no dos.
        if (v.desde !== actual._ultimo) actual.visitas += 1;
        actual._ultimo = v.desde;
        continue;
      }
      if (actual !== null) estadias.push(cerrar(actual));
      actual = {
        tecnicoId,
        zona,
        desde: v.desde,
        hasta: v.hasta,
        diasCorridos: 0,
        visitas: 1,
        kmDesdeLaBase: Math.round(km.get(zona) ?? 0),
        _ultimo: v.desde,
      };
    }
    if (actual !== null) estadias.push(cerrar(actual));
  }
  return estadias;
}

/** Cierra la estadía en curso: calcula los días corridos y deja afuera el apunte interno. */
function cerrar(e: Estadia & { _ultimo: string }): Estadia {
  return {
    tecnicoId: e.tecnicoId,
    zona: e.zona,
    desde: e.desde,
    hasta: e.hasta,
    diasCorridos: diasDePermanencia(e.desde, e.hasta).length,
    visitas: e.visitas,
    kmDesdeLaBase: e.kmDesdeLaBase,
  };
}

/**
 * Las estadías que no se justifican: cortas, lejos, y a veces repetidas.
 *
 * Una estadía corta no es mala por sí sola — si en la zona hay dos días de
 * trabajo, dos días es lo correcto. Es mala cuando la zona está lejos, y peor
 * cuando además se vuelve después, porque entonces el viaje se pagó dos veces.
 */
export function avisosDeViaje(
  estadias: readonly Estadia[],
  estadiaMinimaEnDias: number,
  kmQueJustificanQuedarse: number,
): string[] {
  const avisos: string[] = [];
  const veces = new Map<string, Estadia[]>();
  for (const e of estadias) {
    const k = `${e.tecnicoId}|${e.zona}`;
    veces.set(k, [...(veces.get(k) ?? []), e]);
  }

  for (const [, suyas] of veces) {
    const primera = suyas[0];
    if (primera === undefined) continue;
    if (primera.kmDesdeLaBase < kmQueJustificanQuedarse) continue;

    if (suyas.length > 1) {
      avisos.push(
        `${primera.tecnicoId} va ${suyas.length} veces a ${primera.zona} ` +
          `(${primera.kmDesdeLaBase} km) en lugar de una sola tanda: ` +
          `${suyas.map((e) => `${e.desde}→${e.hasta}`).join(", ")}`,
      );
      continue;
    }
    if (primera.diasCorridos < estadiaMinimaEnDias) {
      avisos.push(
        `${primera.tecnicoId} está ${primera.diasCorridos} día(s) en ${primera.zona}, ` +
          `a ${primera.kmDesdeLaBase} km (lo deseable son ${estadiaMinimaEnDias}). ` +
          `No hay más trabajo cargado ahí: si se va a viajar, conviene sumarle lo que esté ` +
          `pendiente de esa zona antes de salir`,
      );
    }
  }
  return avisos.sort();
}
