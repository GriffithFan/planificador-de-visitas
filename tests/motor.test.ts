import { describe, expect, it } from "vitest";
import type { Pedido, Sitio, Tecnico } from "../src/dominio/tipos.js";
import { planificar, repartirPares } from "../src/planificar/motor.js";
import { validar } from "../src/validar/invariantes.js";
import {
  DEPOSITO,
  ESCALA_MANTENIMIENTO,
  ESCALA_RENOVACION,
  pedidoDeEjemplo,
} from "../src/datos/ejemplo.js";
import { diasDePermanencia } from "../src/reglas/calendario.js";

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

const TODOTERRENO: Tecnico = {
  id: "T01",
  nombre: "Equipo",
  hace: ["mantenimiento", "renovacion"],
  zonas: ["Z", "W"],
};

const pedido = (sitios: Sitio[], desde = "2027-03-01", hasta = "2027-03-05"): Pedido => ({
  sitios,
  tecnicos: [TODOTERRENO],
  ventana: { desde, hasta, feriados: [] },
  escalas: { mantenimiento: ESCALA_MANTENIMIENTO, renovacion: ESCALA_RENOVACION },
  deposito: DEPOSITO,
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
    expect(repartirPares(new Map([["A", 5]]), 0).get("A")).toBe(0);
  });
});

describe("el plan respeta las reglas del día", () => {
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
    const p = pedido([sitio("GRANDE", 18), sitio("B", 2)], "2027-03-01", "2027-03-01");
    const plan = planificar(p);
    // Un día, dos sitios, uno de los cuales no comparte: uno queda afuera, y se dice.
    expect(plan.visitas).toHaveLength(1);
    expect(plan.sinUbicar).toHaveLength(1);
    expect(validar(p, plan)).toEqual([]);
  });

  it("dos sitios de turno mañana no entran en un día aunque estén pegados", () => {
    // Éste es el caso que baja el volumen de una zona entera: dos trabajos de dos
    // horas que no se pueden juntar porque la escuela cierra al mediodía.
    const p = pedido(
      [sitio("A", 3, { abre: ["mañana"] }), sitio("B", 3, { abre: ["mañana"] })],
      "2027-03-01",
      "2027-03-01",
    );
    const plan = planificar(p);
    expect(plan.visitas).toHaveLength(1);
    expect(plan.visitas[0]!.turno).toBe("mañana");
    expect(plan.sinUbicar).toHaveLength(1);
    expect(validar(p, plan)).toEqual([]);
  });

  it("uno de mañana y uno de tarde sí comparten, cada uno en el suyo", () => {
    const p = pedido(
      [sitio("A", 3, { abre: ["tarde"] }), sitio("B", 3, { abre: ["mañana"] })],
      "2027-03-01",
      "2027-03-01",
    );
    const plan = planificar(p);
    expect(plan.sinUbicar).toEqual([]);
    expect(plan.visitas.find((v) => v.sitioId === "A")!.turno).toBe("tarde");
    expect(plan.visitas.find((v) => v.sitioId === "B")!.turno).toBe("mañana");
    expect(validar(p, plan)).toEqual([]);
  });

  it("un sitio que no abre nunca se declara en vez de agendarse", () => {
    const plan = planificar(pedido([sitio("A", 3, { abre: [] })]));
    expect(plan.visitas).toEqual([]);
    expect(plan.sinUbicar[0]!.motivo).toMatch(/no abre/);
  });

  it("una permanencia de dos días no cruza el fin de semana", () => {
    // El 2027-03-05 es viernes. Un trabajo de 2 días que caiga ahí terminaría el
    // lunes. El motor tiene que correrlo.
    const sitios = [
      sitio("A", 2),
      sitio("B", 2),
      sitio("C", 2),
      sitio("D", 2),
      sitio("LARGO", 25), // 2 días
    ];
    const p = pedido(sitios, "2027-03-01", "2027-03-12");
    const plan = planificar(p);
    const largo = plan.visitas.find((v) => v.sitioId === "LARGO")!;
    expect(diasDePermanencia(largo.desde, largo.hasta)).toHaveLength(2);
    expect(validar(p, plan)).toEqual([]);
  });
});

describe("el territorio manda", () => {
  it("un sitio en una zona que nadie cubre se declara, no se reparte a dedo", () => {
    const p: Pedido = {
      ...pedido([sitio("A", 3, { zona: "AJENA" })]),
      tecnicos: [{ ...TODOTERRENO, zonas: ["Z"] }],
    };
    const plan = planificar(p);
    expect(plan.visitas).toEqual([]);
    expect(plan.sinUbicar[0]!.motivo).toMatch(/ningún técnico tiene la zona/);
    expect(validar(p, plan)).toEqual([]);
  });

  it("si nadie hace ese tipo de trabajo en la zona, lo dice en vez de inventarlo", () => {
    const p: Pedido = {
      ...pedido([sitio("R", 2, { tipo: "renovacion" })]),
      tecnicos: [{ id: "T01", nombre: "Sólo mantenimiento", hace: ["mantenimiento"], zonas: ["Z"] }],
    };
    const plan = planificar(p);
    expect(plan.visitas).toEqual([]);
    expect(plan.sinUbicar[0]!.motivo).toMatch(/nadie de la zona/);
  });

  it("cada tipo de trabajo va por su cuenta y pueden solaparse en el día", () => {
    const p: Pedido = {
      ...pedido([sitio("M", 2), sitio("R", 2, { tipo: "renovacion" })], "2027-03-01", "2027-03-05"),
      tecnicos: [
        { id: "T01", nombre: "Mantenimiento", hace: ["mantenimiento"], zonas: ["Z"] },
        { id: "T02", nombre: "Renovaciones", hace: ["renovacion"], zonas: ["Z"] },
      ],
    };
    const plan = planificar(p);
    expect(plan.sinUbicar).toEqual([]);
    // Las dos arrancan el mismo día: son dos personas distintas.
    expect(plan.visitas.every((v) => v.desde === "2027-03-01")).toBe(true);
    expect(validar(p, plan)).toEqual([]);
  });

  it("entre dos que cubren la zona, el trabajo va al que menos carga lleva", () => {
    // Las zonas se recorren en orden alfabético al repartirlas, así que "Z" se
    // decide antes que "ZZ": cuando llega el turno de "ZZ", T01 ya tiene un día
    // encima y T02 ninguno.
    const p: Pedido = {
      ...pedido([sitio("A", 3), sitio("W1", 3, { zona: "ZZ" })], "2027-03-01", "2027-03-05"),
      tecnicos: [
        { id: "T01", nombre: "uno", hace: ["mantenimiento"], zonas: ["Z", "ZZ"] },
        { id: "T02", nombre: "dos", hace: ["mantenimiento"], zonas: ["ZZ"] },
      ],
    };
    const plan = planificar(p);
    expect(plan.visitas.find((v) => v.sitioId === "A")!.tecnicoId).toBe("T01");
    expect(plan.visitas.find((v) => v.sitioId === "W1")!.tecnicoId).toBe("T02");
    expect(validar(p, plan)).toEqual([]);
  });

  it("no acepta dos sitios con el mismo id", () => {
    expect(() => planificar(pedido([sitio("A", 1), sitio("A", 2)]))).toThrow(/mismo id/);
  });

  it("es determinista", () => {
    const p = pedidoDeEjemplo(40, 11);
    expect(JSON.stringify(planificar(p))).toBe(JSON.stringify(planificar(p)));
  });
});

describe("quedarse en la zona", () => {
  /** Dos zonas, una lejos del depósito y otra al lado, con sitios de a dos días. */
  const dosZonas = (): Pedido => ({
    sitios: [
      ...Array.from({ length: 4 }, (_, i) =>
        sitio(`L${i}`, 5, { zona: "Lejos", lat: -30.5 - i * 0.05, lon: -58.1 }),
      ),
      ...Array.from({ length: 4 }, (_, i) =>
        sitio(`C${i}`, 5, { zona: "Cerca", lat: -34.75 - i * 0.05, lon: -58.45 }),
      ),
    ],
    tecnicos: [{ id: "T01", nombre: "Equipo", hace: ["mantenimiento"], zonas: ["Lejos", "Cerca"] }],
    ventana: { desde: "2027-03-01", hasta: "2027-03-31", feriados: [] },
    escalas: { mantenimiento: ESCALA_MANTENIMIENTO, renovacion: ESCALA_RENOVACION },
    deposito: DEPOSITO,
  });

  it("arranca por la zona lejana y no vuelve", () => {
    const p = dosZonas();
    const plan = planificar(p);
    expect(plan.estadias.map((e) => e.zona)).toEqual(["Lejos", "Cerca"]);
    expect(validar(p, plan)).toEqual([]);
  });

  it("cada zona se visita de una sola vez, en días corridos", () => {
    const plan = planificar(dosZonas());
    const lejos = plan.estadias.filter((e) => e.zona === "Lejos");
    expect(lejos).toHaveLength(1);
    expect(lejos[0]!.visitas).toBe(4);
    expect(lejos[0]!.diasCorridos).toBe(4);
  });

  it("avisa cuando una estadía lejana queda corta por falta de caudal", () => {
    const plan = planificar(dosZonas());
    expect(plan.avisos.some((a) => /Lejos/.test(a) && /día/.test(a))).toBe(true);
  });

  it("avisa cuando la persona termina con días hábiles sin trabajo", () => {
    const plan = planificar(dosZonas());
    expect(plan.avisos.some((a) => /sin trabajo/.test(a))).toBe(true);
  });

  it("no avisa de viaje largo si la persona tiene su base en la zona", () => {
    const p = dosZonas();
    const conBase: Pedido = {
      ...p,
      sitios: p.sitios.filter((s) => s.zona === "Lejos"),
      tecnicos: [{ ...p.tecnicos[0]!, base: { lat: -30.6, lon: -58.2 } }],
    };
    const plan = planificar(conBase);
    expect(plan.estadias[0]!.kmDesdeLaBase).toBeLessThan(60);
    expect(plan.avisos.some((a) => /conviene sumarle/.test(a))).toBe(false);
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
    const p = pedido([sitio("A", 25)], "2027-03-01", "2027-03-01"); // 2 días en 1 hábil
    const plan = planificar(p);
    expect(plan.visitas).toEqual([]);
    expect(plan.sinUbicar).toHaveLength(1);
  });
});

describe("el ejemplo sintético", () => {
  it("cumple las invariantes en varios tamaños y semillas", () => {
    for (const [cantidad, semilla] of [[12, 1], [30, 7], [45, 3], [80, 99], [120, 42]] as const) {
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
