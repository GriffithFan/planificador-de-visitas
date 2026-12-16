/**
 * Un validador que siempre devuelve "todo bien" pasa cualquier test que sólo le
 * dé planes correctos. Así que acá se le dan planes ROTOS, uno por invariante, y
 * se comprueba que cada uno lo agarra. Si alguien vacía una invariante por
 * error, este archivo se pone rojo.
 */

import { describe, expect, it } from "vitest";
import type { Pedido, Plan, Sitio, Visita } from "../src/dominio/tipos.js";
import { INVARIANTES, reporte, validar } from "../src/validar/invariantes.js";
import { DEPOSITO, ESCALA_MANTENIMIENTO, ESCALA_RENOVACION } from "../src/datos/ejemplo.js";
import { planificar } from "../src/planificar/motor.js";
import { PREFERENCIAS, costoDe, estadiasDe, saltosDe } from "../src/reglas/territorio.js";

const sitio = (id: string, equipos: number, p: Partial<Sitio> = {}): Sitio => ({
  id,
  nombre: id,
  zona: "Z",
  equipos,
  abre: ["mañana", "tarde"],
  lat: -31,
  lon: -59,
  tipo: "mantenimiento",
  ...p,
});

const PEDIDO: Pedido = {
  sitios: [
    sitio("A", 2),
    sitio("B", 3),
    sitio("G", 25), // 2 días, no comparte
    sitio("TEMPRANO", 2, { abre: ["mañana"] }),
    sitio("OTRA", 2, { zona: "W", lat: -38, lon: -62 }),
    sitio("VENCE", 2, { venceEl: "2027-03-05" }),
  ],
  tecnicos: [
    {
      id: "T01",
      nombre: "Mantenimiento",
      hace: ["mantenimiento"],
      zonas: ["Z", "W"],
      noDisponible: ["2027-03-11"],
    },
    { id: "T02", nombre: "Renovaciones", hace: ["renovacion"], zonas: ["Z", "W"] },
    { id: "T03", nombre: "Otra provincia", hace: ["mantenimiento"], zonas: ["AJENA"] },
    {
      id: "T04",
      nombre: "Sólo de tarde",
      hace: ["mantenimiento"],
      zonas: ["AJENA"],
      turnoPorTipo: { mantenimiento: "tarde" },
    },
  ],
  ventana: { desde: "2027-03-01", hasta: "2027-03-19", feriados: ["2027-03-10"] },
  escalas: { mantenimiento: ESCALA_MANTENIMIENTO, renovacion: ESCALA_RENOVACION },
  deposito: DEPOSITO,
};

const visita = (p: Partial<Visita> & Pick<Visita, "sitioId">): Visita => ({
  tecnicoId: "T01",
  desde: "2027-03-01",
  hasta: "2027-03-01",
  dias: 1,
  turno: "completo",
  ...p,
});

/**
 * Un plan donde todo lo no mencionado queda sin ubicar y las estadías se
 * recalculan, para que cada test dispare sólo la invariante que viene a probar.
 */
function plan(visitas: Visita[], sinUbicar?: Plan["sinUbicar"]): Plan {
  const puestos = new Set(visitas.map((v) => v.sitioId));
  const estadias = estadiasDe({ visitas }, PEDIDO.sitios, () => DEPOSITO);
  return {
    visitas,
    sinUbicar:
      sinUbicar ??
      PEDIDO.sitios
        .filter((s) => !puestos.has(s.id))
        .map((s) => ({ sitioId: s.id, motivo: "a propósito, para este test" })),
    estadias,
    saltos: saltosDe({ visitas }, PEDIDO.sitios),
    costo: costoDe(
      { visitas, estadias },
      PEDIDO.sitios,
      () => DEPOSITO,
      PREFERENCIAS.kmQueJustificanQuedarse,
    ),
    avisos: [],
  };
}

const rompe = (p: Plan, invariante: string) =>
  validar(PEDIDO, p).some((v) => v.invariante === invariante);

describe("el validador agarra los planes rotos", () => {
  it("un sitio duplicado", () => {
    expect(
      rompe(plan([visita({ sitioId: "A" }), visita({ sitioId: "A" })], []), "cada sitio aparece una sola vez"),
    ).toBe(true);
  });

  it("un sitio que desapareció del plan", () => {
    expect(rompe(plan([visita({ sitioId: "A" })], []), "cada sitio aparece una sola vez")).toBe(true);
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
    const p = plan([
      visita({ sitioId: "A", ...d, turno: "mañana" }),
      visita({ sitioId: "B", ...d, turno: "tarde" }),
      visita({ sitioId: "TEMPRANO", ...d, turno: "mañana" }),
    ]);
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
    expect(
      rompe(plan([visita({ sitioId: "A", turno: "mañana" })]), "los turnos del día se corresponden con lo que pasa ese día"),
    ).toBe(true);
  });

  it("alguien que abre sólo a la mañana y figura el día completo", () => {
    // Mentira al revés: decir "completo" cuando a la tarde está cerrado hace
    // parecer que ese día se aprovechó entero.
    expect(
      rompe(
        plan([visita({ sitioId: "TEMPRANO", turno: "completo" })]),
        "los turnos del día se corresponden con lo que pasa ese día",
      ),
    ).toBe(true);
  });

  it("dos en el mismo día y los dos a la mañana", () => {
    const d = { desde: "2027-03-01", hasta: "2027-03-01" };
    const p = plan([
      visita({ sitioId: "A", ...d, turno: "mañana" }),
      visita({ sitioId: "B", ...d, turno: "mañana" }),
    ]);
    expect(rompe(p, "los turnos del día se corresponden con lo que pasa ese día")).toBe(true);
  });

  it("alguien agendado en un turno en el que el sitio está cerrado", () => {
    const d = { desde: "2027-03-01", hasta: "2027-03-01" };
    const p = plan([
      visita({ sitioId: "TEMPRANO", ...d, turno: "tarde" }),
      visita({ sitioId: "A", ...d, turno: "mañana" }),
    ]);
    expect(rompe(p, "nadie entra en un turno en el que el sitio está cerrado")).toBe(true);
  });

  it("una duración que no respeta la carga estimada", () => {
    // G tiene 25 equipos: la carga dice 2 días, acá va 1.
    expect(rompe(plan([visita({ sitioId: "G", dias: 1 })]), "la duración respeta la carga estimada")).toBe(true);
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
    expect(
      rompe(plan([visita({ sitioId: "A", tecnicoId: "T02" })]), "cada trabajo lo hace alguien que lo hace y que tiene esa zona"),
    ).toBe(true);
  });

  it("un trabajo mandado a una zona que no es de esa persona", () => {
    expect(
      rompe(plan([visita({ sitioId: "A", tecnicoId: "T03" })]), "cada trabajo lo hace alguien que lo hace y que tiene esa zona"),
    ).toBe(true);
  });

  it("volver a una zona que ya se había dejado", () => {
    // Z el lunes, W el martes, Z otra vez el miércoles: dos viajes a Z.
    const p = plan([
      visita({ sitioId: "A", desde: "2027-03-01", hasta: "2027-03-01" }),
      visita({ sitioId: "OTRA", desde: "2027-03-02", hasta: "2027-03-02" }),
      visita({ sitioId: "B", desde: "2027-03-03", hasta: "2027-03-03" }),
    ]);
    expect(rompe(p, "nadie vuelve a una zona que ya dejó")).toBe(true);
  });

  it("un resumen de estadías que no sale de las visitas del plan", () => {
    const base = plan([visita({ sitioId: "A" })]);
    const mentiroso: Plan = {
      ...base,
      estadias: [
        {
          tecnicoId: "T01",
          zona: "Z",
          desde: "2027-03-01",
          hasta: "2027-03-28",
          diasCorridos: 28,
          visitas: 20,
          kmDesdeLaBase: 400,
        },
      ],
    };
    expect(rompe(mentiroso, "el resumen del plan sale de las mismas visitas")).toBe(true);
  });

  it("descartar un sitio que todavía entraba", () => {
    // A y B son chicos, de la misma zona y de doble turno: B entraba a la tarde
    // del mismo día en que A ocupa la mañana.
    const p = plan(
      [visita({ sitioId: "A", turno: "mañana" })],
      [
        { sitioId: "B", motivo: "supuestamente no entraba" },
        { sitioId: "G", motivo: "supuestamente no entraba" },
        { sitioId: "TEMPRANO", motivo: "supuestamente no entraba" },
        { sitioId: "OTRA", motivo: "supuestamente no entraba" },
        { sitioId: "VENCE", motivo: "supuestamente no entraba" },
      ],
    );
    expect(rompe(p, "no se descarta nada que todavía entraba")).toBe(true);
  });

  it("un trabajo agendado un día que la persona no tiene", () => {
    const p = plan([visita({ sitioId: "A", desde: "2027-03-11", hasta: "2027-03-11" })]);
    expect(rompe(p, "nadie trabaja un día que no tiene disponible")).toBe(true);
  });

  it("una permanencia que salta por encima de un día de licencia", () => {
    // Del 10 al 12 son tres días de permanencia y el 11 la persona no está.
    const p = plan([visita({ sitioId: "G", desde: "2027-03-09", hasta: "2027-03-12", dias: 2 })]);
    expect(rompe(p, "nadie trabaja un día que no tiene disponible")).toBe(true);
  });

  it("un trabajo en un turno distinto del que esa persona usa para ese tipo", () => {
    const p = plan([visita({ sitioId: "A", tecnicoId: "T04", turno: "completo" })]);
    expect(rompe(p, "cada visita respeta el turno fijo de esa persona para ese tipo")).toBe(true);
  });

  it("un trabajo agendado después de su fecha límite", () => {
    const p = plan([visita({ sitioId: "VENCE", desde: "2027-03-09", hasta: "2027-03-09" })]);
    expect(rompe(p, "nada con fecha límite se agenda después de su fecha")).toBe(true);
  });

  it("un costo que no sale de las visitas del plan", () => {
    const base = plan([visita({ sitioId: "A" })]);
    const inflado: Plan = { ...base, costo: { ...base.costo, kmDeViaje: 99_999 } };
    expect(rompe(inflado, "el resumen del plan sale de las mismas visitas")).toBe(true);
  });

  it("una lista de saltos que no sale de las visitas del plan", () => {
    const base = plan([visita({ sitioId: "A" })]);
    const inventado: Plan = {
      ...base,
      saltos: [
        {
          tecnicoId: "T01",
          de: "A",
          a: "B",
          zona: "Z",
          desde: "2027-03-01",
          hasta: "2027-03-02",
          km: 12,
          mismoDia: false,
          cambiaDeZona: false,
        },
      ],
    };
    expect(rompe(inventado, "el resumen del plan sale de las mismas visitas")).toBe(true);
  });

  it("no se queja de un descarte en una zona a la que la persona nunca fue", () => {
    // OTRA está sola en W y el plan nunca pasa por W: meterla sería un viaje
    // aparte por un solo día, que es justo lo que el plan trata de evitar.
    const p = plan(
      [visita({ sitioId: "A", turno: "mañana" }), visita({ sitioId: "B", turno: "tarde" })],
      [
        { sitioId: "G", motivo: "no entraba" },
        { sitioId: "TEMPRANO", motivo: "no entraba" },
        { sitioId: "OTRA", motivo: "no entraba" },
        { sitioId: "VENCE", motivo: "no entraba" },
      ],
    );
    const malos = validar(PEDIDO, p).filter(
      (v) => v.invariante === "no se descarta nada que todavía entraba",
    );
    expect(malos.map((m) => m.detalle).join(" ")).not.toMatch(/OTRA/);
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
  it("dice cuántas invariantes cumplió cuando no hay nada", () => {
    expect(reporte([])).toMatch(new RegExp(`cumple las ${INVARIANTES.length} invariantes`));
  });

  it("explica el porqué de cada regla rota, no sólo su nombre", () => {
    const texto = reporte(validar(PEDIDO, plan([visita({ sitioId: "G", dias: 1 })])));
    expect(texto).toMatch(/la duración respeta la carga estimada/);
    expect(texto).toMatch(/acuerdo sobre cuánto lleva/);
  });
});
