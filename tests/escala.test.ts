import { describe, expect, it } from "vitest";
import type { Escala, Sitio } from "../src/dominio/tipos.js";
import { comparteDia, duracionEnDias, validarEscala } from "../src/reglas/escala.js";

const sitio = (equipos: number): Sitio => ({
  id: "X",
  nombre: "X",
  zona: "Z",
  equipos,
  lat: -31,
  lon: -59,
  tipo: "mantenimiento",
});

const escala: Escala = {
  tramos: [
    { hasta: 10, dias: 1, comparteDia: true },
    { hasta: 15, dias: 1, comparteDia: false },
    { hasta: null, dias: 2, comparteDia: false },
  ],
};

describe("duración por tamaño", () => {
  it("usa el tramo donde cae el tamaño", () => {
    expect(duracionEnDias(sitio(0), escala)).toBe(1);
    expect(duracionEnDias(sitio(10), escala)).toBe(1);
    expect(duracionEnDias(sitio(11), escala)).toBe(1);
    expect(duracionEnDias(sitio(16), escala)).toBe(2);
    expect(duracionEnDias(sitio(41), escala)).toBe(2);
  });

  it("los bordes del tramo son inclusivos", () => {
    // El 10 entra en el primer tramo y el 11 en el segundo. Este test está
    // porque el off-by-one acá no rompe nada: produce un plan plausible y mal.
    expect(comparteDia(sitio(10), escala)).toBe(true);
    expect(comparteDia(sitio(11), escala)).toBe(false);
  });

  it("rechaza un tamaño imposible", () => {
    expect(() => duracionEnDias(sitio(-1), escala)).toThrow(/inválido/);
    expect(() => duracionEnDias(sitio(2.5), escala)).toThrow(/inválido/);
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
    expect(() =>
      validarEscala({ tramos: [{ hasta: 10, dias: 1, comparteDia: true }] }),
    ).toThrow(/tiene que ser abierto/);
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
