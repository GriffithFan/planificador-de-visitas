import { describe, expect, it } from "vitest";
import {
  aFecha,
  diasDePermanencia,
  diasHabiles,
  esFinDeSemana,
  sumarDias,
} from "../src/reglas/calendario.js";

describe("fechas", () => {
  it("rechaza lo que no es una fecha", () => {
    expect(() => aFecha("2027-3-1")).toThrow(/formato inválido/);
    expect(() => aFecha("ayer")).toThrow(/formato inválido/);
  });

  it("rechaza una fecha que no existe, aunque Date la acepte", () => {
    // new Date("2027-02-31") no falla: la corre al 3 de marzo. Eso convierte un
    // error de carga en un plan silenciosamente desplazado.
    expect(() => aFecha("2027-02-31")).toThrow(/inexistente/);
  });

  it("suma días sin que la zona horaria mueva el resultado", () => {
    expect(sumarDias("2027-03-01", 1)).toBe("2027-03-02");
    expect(sumarDias("2027-02-28", 1)).toBe("2027-03-01");
    expect(sumarDias("2028-02-28", 1)).toBe("2028-02-29"); // bisiesto
    expect(sumarDias("2027-01-01", -1)).toBe("2026-12-31");
  });

  it("reconoce el fin de semana", () => {
    expect(esFinDeSemana("2027-03-06")).toBe(true); // sábado
    expect(esFinDeSemana("2027-03-07")).toBe(true); // domingo
    expect(esFinDeSemana("2027-03-08")).toBe(false);
  });
});

describe("días hábiles", () => {
  it("saltea fines de semana y feriados", () => {
    const d = diasHabiles("2027-03-01", "2027-03-14", ["2027-03-03"]);
    expect(d).toEqual([
      "2027-03-01",
      "2027-03-02",
      "2027-03-04",
      "2027-03-05",
      "2027-03-08",
      "2027-03-09",
      "2027-03-10",
      "2027-03-11",
      "2027-03-12",
    ]);
  });

  it("incluye los dos extremos", () => {
    expect(diasHabiles("2027-03-01", "2027-03-01")).toEqual(["2027-03-01"]);
  });

  it("devuelve vacío si la ventana es toda fin de semana", () => {
    expect(diasHabiles("2027-03-06", "2027-03-07")).toEqual([]);
  });

  it("no acepta una ventana al revés", () => {
    expect(() => diasHabiles("2027-03-10", "2027-03-01")).toThrow(/termina antes de empezar/);
  });
});

describe("permanencia", () => {
  it("cuenta los dos extremos: del 1 al 5 son cinco días", () => {
    expect(diasDePermanencia("2027-03-01", "2027-03-05")).toHaveLength(5);
  });

  it("incluye el fin de semana del medio, que es justamente lo que hay que ver", () => {
    // Viernes a lunes: dos días hábiles, cuatro de permanencia.
    const d = diasDePermanencia("2027-03-05", "2027-03-08");
    expect(d).toHaveLength(4);
    expect(diasHabiles("2027-03-05", "2027-03-08")).toHaveLength(2);
  });
});
