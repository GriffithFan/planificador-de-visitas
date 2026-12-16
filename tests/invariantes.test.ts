/**
 * Un validador que siempre devuelve "todo bien" pasa cualquier test que sólo le
 * dé planes correctos. Así que acá se le dan planes ROTOS, uno por invariante, y
 * se comprueba que cada uno lo agarra. Si alguien vacía una invariante por
 * error, este archivo se pone rojo.
 */

import { describe, expect, it } from "vitest";
import type { Pedido, Plan, Sitio, Visita } from "../src/dominio/tipos.js";
import { INVARIANTES, reporte, validar } from "../src/validar/invariantes.js";
import { ESCALA_MANTENIMIENTO, ESCALA_RENOVACION } from "../src/datos/ejemplo.js";
import { planificar } from "../src/planificar/motor.js";

const sitio = (id: string, equipos: number, zona = "Z"): Sitio => ({
  id,
  nombre: id,
  zona,
  equipos,
  lat: -31,
  lon: -59,
  tipo: "mantenimiento",
});

const PEDIDO: Pedido = {
  sitios: [sitio("A", 2), sitio("B", 3), sitio("G", 20), sitio("OTRA", 2, "W")],
  tecnicos: [
    { id: "T01", nombre: "Mantenimiento", hace: ["mantenimiento"] },
    { id: "T02", nombre: "Renovaciones", hace: ["renovacion"] },
  ],
  ventana: { desde: "2027-03-01", hasta: "2027-03-19", feriados: ["2027-03-10"] },
  escalas: { mantenimiento: ESCALA_MANTENIMIENTO, renovacion: ESCALA_RENOVACION },
};

const visita = (p: Partial<Visita> & Pick<Visita, "sitioId">): Visita => ({
  tecnicoId: "T01",
  desde: "2027-03-01",
  hasta: "2027-03-01",
  dias: 1,
  turno: "completo",
  ...p,
});

/** Un plan donde todo lo no mencionado queda sin ubicar, para no disparar otras invariantes. */
function plan(visitas: Visita[]): Plan {
  const puestos = new Set(visitas.map((v) => v.sitioId));
  return {
    visitas,
    sinUbicar: PEDIDO.sitios
      .filter((s) => !puestos.has(s.id))
      .map((s) => ({ sitioId: s.id, motivo: "a propósito, para este test" })),
  };
}

const rompe = (p: Plan, invariante: string) =>
  validar(PEDIDO, p).some((v) => v.invariante === invariante);

describe("el validador agarra los planes rotos", () => {
  it("un sitio duplicado", () => {
    const p: Plan = { visitas: [visita({ sitioId: "A" }), visita({ sitioId: "A" })], sinUbicar: [] };
    expect(rompe(p, "cada sitio aparece una sola vez")).toBe(true);
  });

  it("un sitio que desapareció del plan", () => {
    expect(rompe({ visitas: [visita({ sitioId: "A" })], sinUbicar: [] }, "cada sitio aparece una sola vez")).toBe(true);
  });

  it("un sitio que no estaba en el pedido", () => {
    expect(rompe(plan([visita({ sitioId: "FANTASMA" })]), "cada sitio aparece una sola vez")).toBe(true);
  });

  it("una visita en sábado", () => {
    const p = plan([visita({ sitioId: "A", desde: "2027-03-06", hasta: "2027-03-06" })]);
    expect(rompe(p, "nada empieza ni termina en día no laborable")).toBe(true);
  });

  it("una visita en feriado", () => {
    const p = plan([visita({ sitioId: "A", desde: "2027-03-10", hasta: "2027-03-10" })]);
    expect(rompe(p, "nada empieza ni termina en día no laborable")).toBe(true);
  });

  it("una permanencia que cruza el fin de semana", () => {
    // Viernes 5 a lunes 8: dos días hábiles, cuatro de permanencia.
    const p = plan([visita({ sitioId: "G", desde: "2027-03-05", hasta: "2027-03-08", dias: 2 })]);
    expect(rompe(p, "ninguna permanencia cruza un día no laborable")).toBe(true);
  });

  it("una permanencia que miente sobre cuántos días ocupa", () => {
    const p = plan([visita({ sitioId: "G", desde: "2027-03-01", hasta: "2027-03-02", dias: 5 })]);
    expect(rompe(p, "la permanencia dice los días que realmente ocupa")).toBe(true);
  });

  it("algo fuera de la ventana", () => {
    const p = plan([visita({ sitioId: "A", desde: "2027-04-01", hasta: "2027-04-01" })]);
    expect(rompe(p, "todo cae dentro de la ventana pedida")).toBe(true);
  });

  it("tres trabajos en un mismo día", () => {
    const d = { desde: "2027-03-01", hasta: "2027-03-01" };
    const p: Plan = {
      visitas: [
        visita({ sitioId: "A", ...d, turno: "mañana" }),
        visita({ sitioId: "B", ...d, turno: "tarde" }),
        visita({ sitioId: "OTRA", ...d, turno: "mañana" }),
      ],
      sinUbicar: [{ sitioId: "G", motivo: "a propósito" }],
    };
    expect(rompe(p, "nadie tiene más de dos trabajos en un día")).toBe(true);
  });

  it("un trabajo de jornada entera compartiendo el día", () => {
    const d = { desde: "2027-03-01", hasta: "2027-03-02", dias: 2 };
    const p = plan([
      visita({ sitioId: "G", ...d, turno: "mañana" }),
      visita({ sitioId: "A", ...d, turno: "tarde" }),
    ]);
    expect(rompe(p, "el que ocupa la jornada entera no comparte el día")).toBe(true);
  });

  it("alguien que va solo pero figura a la mañana: la tarde queda muerta", () => {
    const p = plan([visita({ sitioId: "A", turno: "mañana" })]);
    expect(rompe(p, "los turnos del día se corresponden con lo que pasa ese día")).toBe(true);
  });

  it("dos en el mismo día y los dos a la mañana", () => {
    const d = { desde: "2027-03-01", hasta: "2027-03-01" };
    const p = plan([
      visita({ sitioId: "A", ...d, turno: "mañana" }),
      visita({ sitioId: "B", ...d, turno: "mañana" }),
    ]);
    expect(rompe(p, "los turnos del día se corresponden con lo que pasa ese día")).toBe(true);
  });

  it("una duración que no respeta la escala", () => {
    // G tiene 20 equipos: la escala dice 2 días, acá va 1.
    const p = plan([visita({ sitioId: "G", dias: 1 })]);
    expect(rompe(p, "la duración respeta la escala")).toBe(true);
  });

  it("un par que cruza zonas", () => {
    const d = { desde: "2027-03-01", hasta: "2027-03-01" };
    const p = plan([
      visita({ sitioId: "A", ...d, turno: "mañana" }),
      visita({ sitioId: "OTRA", ...d, turno: "tarde" }),
    ]);
    expect(rompe(p, "los que comparten el día son de la misma zona")).toBe(true);
  });

  it("un trabajo asignado a quien no lo hace", () => {
    const p = plan([visita({ sitioId: "A", tecnicoId: "T02" })]);
    expect(rompe(p, "cada trabajo lo hace alguien que lo hace")).toBe(true);
  });

  it("descartar un sitio que todavía entraba", () => {
    const p: Plan = {
      visitas: [visita({ sitioId: "A" })],
      sinUbicar: [
        { sitioId: "B", motivo: "supuestamente no entraba" },
        { sitioId: "G", motivo: "supuestamente no entraba" },
        { sitioId: "OTRA", motivo: "supuestamente no entraba" },
      ],
    };
    expect(rompe(p, "no se descarta nada que todavía entraba")).toBe(true);
  });
});

describe("el validador no se queja de lo que está bien", () => {
  it("un plan de verdad pasa limpio", () => {
    expect(validar(PEDIDO, planificar(PEDIDO))).toEqual([]);
  });

  it("todas las invariantes tienen nombre y motivo, y ninguna se repite", () => {
    const nombres = INVARIANTES.map((i) => i.nombre);
    expect(new Set(nombres).size).toBe(nombres.length);
    for (const i of INVARIANTES) {
      expect(i.nombre.length, i.nombre).toBeGreaterThan(5);
      expect(i.porque.length, i.nombre).toBeGreaterThan(20);
    }
  });
});

describe("el reporte", () => {
  it("dice que está todo bien cuando no hay nada", () => {
    expect(reporte([])).toMatch(/cumple/);
  });

  it("explica el porqué de cada regla rota, no sólo su nombre", () => {
    const texto = reporte(validar(PEDIDO, plan([visita({ sitioId: "G", dias: 1 })])));
    expect(texto).toMatch(/la duración respeta la escala/);
    expect(texto).toMatch(/acuerdo con el cliente/);
  });
});
