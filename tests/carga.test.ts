/**
 * La estimación de carga es donde el plan se juega la credibilidad: si dice un
 * día y hacen falta dos, se cae todo lo que viene después. Estos tests fijan los
 * tres casos que el usuario del plan usa para discutirla.
 */

import { describe, expect, it } from "vitest";
import type { Escala, Sitio } from "../src/dominio/tipos.js";
import {
  estimarCarga,
  puedenCompartirDia,
  repartoDeTurnos,
  validarEscala,
} from "../src/reglas/carga.js";

const sitio = (p: Partial<Sitio> = {}): Sitio => ({
  id: "X",
  nombre: "X",
  zona: "Z",
  equipos: 1,
  abre: ["mañana", "tarde"],
  lat: -31,
  lon: -59,
  tipo: "mantenimiento",
  ...p,
});

const escala: Escala = {
  tramos: [
    { hasta: 12, dias: 1, comparteDia: true },
    { hasta: 20, dias: 1, comparteDia: false },
    { hasta: null, dias: 2, comparteDia: false },
  ],
};

describe("la carga sale de varias señales, no sólo de los equipos", () => {
  it("los equipos pesan uno y las aulas un cuarto", () => {
    expect(estimarCarga(sitio({ equipos: 8 }), escala).puntos).toBe(8);
    expect(estimarCarga(sitio({ equipos: 8, aulas: 8 }), escala).puntos).toBe(10);
  });

  it("un sitio sin aulas cargadas se estima igual, sin inventar un número", () => {
    const c = estimarCarga(sitio({ equipos: 8 }), escala);
    expect(c.dias).toBe(1);
    expect(c.porQue).not.toMatch(/aulas/);
  });

  it("usa el tramo donde cae la carga, no donde caen los equipos", () => {
    // 11 equipos entran en el primer tramo; con 16 aulas, los 15 puntos ya no.
    expect(estimarCarga(sitio({ equipos: 11 }), escala).comparteDia).toBe(true);
    expect(estimarCarga(sitio({ equipos: 11, aulas: 16 }), escala).comparteDia).toBe(false);
  });

  it("los bordes del tramo son inclusivos", () => {
    // El off-by-one acá no rompe nada: produce un plan plausible y mal.
    expect(estimarCarga(sitio({ equipos: 12 }), escala).comparteDia).toBe(true);
    expect(estimarCarga(sitio({ equipos: 13 }), escala).comparteDia).toBe(false);
  });

  it("explica en castellano de dónde salió el número", () => {
    const c = estimarCarga(sitio({ equipos: 10, aulas: 12 }), escala);
    expect(c.porQue).toMatch(/10 equipos/);
    expect(c.porQue).toMatch(/12 aulas/);
    expect(c.porQue).toMatch(/1 día/);
  });

  it("rechaza una carga imposible", () => {
    expect(() => estimarCarga(sitio({ equipos: -1 }), escala)).toThrow(/inválida/);
  });
});

describe("qué dice la red, y qué no", () => {
  it("unos pocos caídos suman trabajo pero no cambian el día", () => {
    const c = estimarCarga(
      sitio({ equipos: 15, diagnostico: { total: 15, enLinea: 13 } }),
      escala,
    );
    expect(c.puntos).toBe(17);
    expect(c.dias).toBe(1);
    expect(c.diagnosticoConcluyente).toBe(true);
  });

  it("la mitad caída ya es otro trabajo", () => {
    const c = estimarCarga(sitio({ equipos: 15, diagnostico: { total: 15, enLinea: 8 } }), escala);
    expect(c.puntos).toBe(22);
    expect(c.dias).toBe(2);
  });

  it("un sitio enteramente mudo NO se trata como el peor caso", () => {
    // Es la regla central del módulo: quince equipos sin responder casi nunca son
    // quince equipos rotos; es la térmica o el enlace. Se supone la mitad.
    const mudo = estimarCarga(
      sitio({ equipos: 15, diagnostico: { total: 15, enLinea: 0 } }),
      escala,
    );
    const roto = estimarCarga(
      sitio({ equipos: 15, diagnostico: { total: 15, enLinea: 1 } }),
      escala,
    );
    expect(mudo.puntos).toBe(22.5);
    expect(roto.puntos).toBe(29);
    expect(mudo.puntos).toBeLessThan(roto.puntos);
    expect(mudo.diagnosticoConcluyente).toBe(false);
    expect(mudo.porQue).toMatch(/energía|enlace/);
  });

  it("una medición vieja no se usa, y se dice", () => {
    const viejo = estimarCarga(
      sitio({ equipos: 10, diagnostico: { total: 10, enLinea: 2, medidoEl: "2026-11-01" } }),
      escala,
      "2027-03-01",
    );
    expect(viejo.puntos).toBe(10);
    expect(viejo.diagnosticoConcluyente).toBe(false);
    expect(viejo.porQue).toMatch(/vencida/);
  });

  it("una medición fresca sí, aunque la ventana empiece después", () => {
    const fresco = estimarCarga(
      sitio({ equipos: 10, diagnostico: { total: 10, enLinea: 8, medidoEl: "2027-02-24" } }),
      escala,
      "2027-03-01",
    );
    expect(fresco.puntos).toBe(12);
    expect(fresco.diagnosticoConcluyente).toBe(true);
  });
});

describe("horarios de apertura", () => {
  it("el tamaño y el horario son dos cosas distintas", () => {
    // Un sitio chico de un solo turno SIGUE siendo chico: `comparteDia` habla del
    // tamaño. Mezclar las dos cosas era un bug — dejaba a un sitio de turno
    // mañana sin poder emparejarse ni con uno de tarde, que es la única pareja
    // que sí funciona.
    const c = estimarCarga(sitio({ equipos: 3, abre: ["mañana"] }), escala);
    expect(c.dias).toBe(1);
    expect(c.comparteDia).toBe(true);
    expect(c.porQue).toMatch(/abre sólo a la mañana/);
  });

  it("dos sitios chicos de turno mañana no comparten el día", () => {
    const a = sitio({ id: "A", equipos: 3, abre: ["mañana"] });
    const b = sitio({ id: "B", equipos: 3, abre: ["mañana"] });
    expect(puedenCompartirDia(a, b, escala)).toBe(false);
  });

  it("uno de mañana y uno de tarde sí, y cada uno en su turno", () => {
    const a = sitio({ id: "A", equipos: 3, abre: ["mañana"] });
    const b = sitio({ id: "B", equipos: 3, abre: ["tarde"] });
    expect(puedenCompartirDia(a, b, escala)).toBe(true);
    expect(repartoDeTurnos(a, b)).toEqual({ mañana: a, tarde: b });
  });

  it("dos sitios de doble turno comparten y el reparto es estable", () => {
    const a = sitio({ id: "A", equipos: 3 });
    const b = sitio({ id: "B", equipos: 4 });
    expect(puedenCompartirDia(a, b, escala)).toBe(true);
    expect(repartoDeTurnos(a, b)!.mañana.id).toBe("A");
  });

  it("un grande no comparte ni con turnos compatibles", () => {
    const grande = sitio({ id: "G", equipos: 18 });
    expect(puedenCompartirDia(grande, sitio({ id: "B", equipos: 2 }), escala)).toBe(false);
  });
});

describe("una escala mal formada se detecta al cargarla", () => {
  it("no admite tramos desordenados", () => {
    expect(() =>
      validarEscala({
        tramos: [
          { hasta: 15, dias: 1, comparteDia: false },
          { hasta: 10, dias: 1, comparteDia: true },
          { hasta: null, dias: 2, comparteDia: false },
        ],
      }),
    ).toThrow(/de menor a mayor/);
  });

  it("exige que el último tramo no tenga techo", () => {
    expect(() => validarEscala({ tramos: [{ hasta: 10, dias: 1, comparteDia: true }] })).toThrow(
      /tiene que ser abierto/,
    );
  });

  it("no admite un tramo abierto en el medio", () => {
    expect(() =>
      validarEscala({
        tramos: [
          { hasta: null, dias: 1, comparteDia: true },
          { hasta: 20, dias: 2, comparteDia: false },
        ],
      }),
    ).toThrow(/tiene que ser el último/);
  });

  it("no admite una duración menor a un día", () => {
    expect(() =>
      validarEscala({ tramos: [{ hasta: null, dias: 0, comparteDia: false }] }),
    ).toThrow(/al menos 1/);
  });

  it("no admite una escala vacía", () => {
    expect(() => validarEscala({ tramos: [] })).toThrow(/no tiene tramos/);
  });
});
