import { describe, expect, it } from "vitest";
import type { Pedido, Sitio } from "../src/dominio/tipos.js";
import { planificar, repartirPares } from "../src/planificar/motor.js";
import { validar } from "../src/validar/invariantes.js";
import { ESCALA_MANTENIMIENTO, ESCALA_RENOVACION, pedidoDeEjemplo } from "../src/datos/ejemplo.js";
import { diasDePermanencia } from "../src/reglas/calendario.js";

const sitio = (id: string, equipos: number, zona = "Z", lat = -31, lon = -59): Sitio => ({
  id,
  nombre: id,
  zona,
  equipos,
  lat,
  lon,
  tipo: "mantenimiento",
});

const pedido = (sitios: Sitio[], desde = "2027-03-01", hasta = "2027-03-05"): Pedido => ({
  sitios,
  tecnicos: [{ id: "T01", nombre: "Equipo", hace: ["mantenimiento", "renovacion"] }],
  ventana: { desde, hasta, feriados: [] },
  escalas: { mantenimiento: ESCALA_MANTENIMIENTO, renovacion: ESCALA_RENOVACION },
});

describe("reparto de pares entre zonas", () => {
  it("reparte proporcional a lo que aporta cada zona", () => {
    const r = repartirPares(new Map([["A", 6], ["B", 6]]), 2);
    expect(r.get("A")).toBe(1);
    expect(r.get("B")).toBe(1);
  });

  it("nunca pasa de la mitad de los sitios de una zona", () => {
    // B tiene 3 sitios: como mucho un par. El que sobra tiene que ir a A.
    const r = repartirPares(new Map([["A", 20], ["B", 3]]), 4);
    expect(r.get("B")!).toBeLessThanOrEqual(1);
    expect(r.get("A")! + r.get("B")!).toBe(4);
  });

  it("no reparte más de lo que entra", () => {
    const r = repartirPares(new Map([["A", 2], ["B", 2]]), 10);
    expect(r.get("A")! + r.get("B")!).toBe(2);
  });

  it("con cero pares no asigna nada", () => {
    const r = repartirPares(new Map([["A", 5]]), 0);
    expect(r.get("A")).toBe(0);
  });
});

describe("el plan respeta las reglas", () => {
  it("un sitio chico que va solo se queda la jornada entera", () => {
    const plan = planificar(pedido([sitio("A", 3)]));
    expect(plan.visitas).toHaveLength(1);
    expect(plan.visitas[0]!.turno).toBe("completo");
    expect(plan.visitas[0]!.dias).toBe(1);
  });

  it("dos chicos en un día se parten en mañana y tarde", () => {
    // Dos sitios y un solo día hábil: no hay más remedio que compartirlo.
    const plan = planificar(pedido([sitio("A", 3), sitio("B", 4)], "2027-03-01", "2027-03-01"));
    expect(plan.sinUbicar).toEqual([]);
    expect(plan.visitas.map((v) => v.turno).sort()).toEqual(["mañana", "tarde"]);
    expect(new Set(plan.visitas.map((v) => v.desde)).size).toBe(1);
  });

  it("el que llena la jornada no comparte el día ni cuando aprieta", () => {
    const p = pedido([sitio("GRANDE", 12), sitio("B", 2)], "2027-03-01", "2027-03-01");
    const plan = planificar(p);
    // Un día, dos sitios, uno de los cuales no comparte: uno queda afuera, y se dice.
    expect(plan.visitas).toHaveLength(1);
    expect(plan.sinUbicar).toHaveLength(1);
    expect(validar(p, plan)).toEqual([]);
  });

  it("una permanencia de dos días no cruza el fin de semana", () => {
    // El 2027-03-05 es viernes. Un trabajo de 2 días que caiga ahí terminaría
    // el lunes. El motor tiene que correrlo.
    const sitios = [
      sitio("A", 2),
      sitio("B", 2),
      sitio("C", 2),
      sitio("D", 2),
      sitio("LARGO", 20), // 2 días
    ];
    const p = pedido(sitios, "2027-03-01", "2027-03-12");
    const plan = planificar(p);
    const largo = plan.visitas.find((v) => v.sitioId === "LARGO")!;
    expect(diasDePermanencia(largo.desde, largo.hasta)).toHaveLength(2);
    expect(validar(p, plan)).toEqual([]);
  });

  it("cada tipo de trabajo va por su cuenta y pueden solaparse en el día", () => {
    const sitios: Sitio[] = [
      { ...sitio("M", 2), tipo: "mantenimiento" },
      { ...sitio("R", 2), tipo: "renovacion" },
    ];
    const p: Pedido = {
      ...pedido(sitios, "2027-03-01", "2027-03-05"),
      tecnicos: [
        { id: "T01", nombre: "Mantenimiento", hace: ["mantenimiento"] },
        { id: "T02", nombre: "Renovaciones", hace: ["renovacion"] },
      ],
    };
    const plan = planificar(p);
    expect(plan.sinUbicar).toEqual([]);
    // Las dos arrancan el mismo día: son dos personas distintas.
    expect(plan.visitas.every((v) => v.desde === "2027-03-01")).toBe(true);
    expect(validar(p, plan)).toEqual([]);
  });

  it("si nadie hace ese tipo de trabajo, lo dice en vez de inventarlo", () => {
    const p: Pedido = {
      ...pedido([{ ...sitio("R", 2), tipo: "renovacion" }]),
      tecnicos: [{ id: "T01", nombre: "Sólo mantenimiento", hace: ["mantenimiento"] }],
    };
    const plan = planificar(p);
    expect(plan.visitas).toEqual([]);
    expect(plan.sinUbicar[0]!.motivo).toMatch(/nadie hace/);
  });

  it("no acepta dos sitios con el mismo id", () => {
    expect(() => planificar(pedido([sitio("A", 1), sitio("A", 2)]))).toThrow(/mismo id/);
  });

  it("es determinista", () => {
    const p = pedidoDeEjemplo(40, 11);
    expect(JSON.stringify(planificar(p))).toBe(JSON.stringify(planificar(p)));
  });
});

describe("lo que no entra se declara", () => {
  it("con la ventana llena, el sobrante sale listado y no se pierde", () => {
    // Cinco días hábiles y doce sitios chicos: como mucho entran diez.
    const sitios = Array.from({ length: 12 }, (_, i) => sitio(`S${i}`, 2));
    const p = pedido(sitios, "2027-03-01", "2027-03-05");
    const plan = planificar(p);
    expect(plan.visitas.length + plan.sinUbicar.length).toBe(12);
    expect(plan.sinUbicar.length).toBeGreaterThan(0);
    expect(validar(p, plan)).toEqual([]);
  });

  it("si ni el primero entra, no se agenda nada a medias", () => {
    const p = pedido([sitio("A", 20)], "2027-03-01", "2027-03-01"); // 2 días en 1 hábil
    const plan = planificar(p);
    expect(plan.visitas).toEqual([]);
    expect(plan.sinUbicar).toHaveLength(1);
  });
});

describe("el ejemplo sintético", () => {
  it("cumple las invariantes en varios tamaños y semillas", () => {
    for (const [cantidad, semilla] of [[12, 1], [30, 7], [45, 3], [80, 99]] as const) {
      const p = pedidoDeEjemplo(cantidad, semilla);
      const plan = planificar(p);
      const violaciones = validar(p, plan);
      expect(
        violaciones,
        `${cantidad} sitios con semilla ${semilla}: ${JSON.stringify(violaciones, null, 1)}`,
      ).toEqual([]);
      expect(plan.visitas.length + plan.sinUbicar.length).toBe(cantidad);
    }
  });
});
