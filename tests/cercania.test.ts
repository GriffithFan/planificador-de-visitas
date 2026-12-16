import { describe, expect, it } from "vitest";
import type { Sitio } from "../src/dominio/tipos.js";
import { distanciaKm, emparejarPorCercania } from "../src/reglas/cercania.js";

const en = (
  id: string,
  lat: number,
  lon: number,
  abre: readonly ("mañana" | "tarde")[] = ["mañana", "tarde"],
): Sitio => ({
  id,
  nombre: id,
  zona: "Z",
  equipos: 1,
  abre,
  lat,
  lon,
  tipo: "mantenimiento",
});

describe("distancia", () => {
  it("un grado de latitud son unos 111 km", () => {
    expect(distanciaKm(en("a", -31, -59), en("b", -32, -59))).toBeCloseTo(111.19, 1);
  });

  it("un sitio consigo mismo da cero", () => {
    expect(distanciaKm(en("a", -31, -59), en("a", -31, -59))).toBe(0);
  });

  it("es simétrica", () => {
    const a = en("a", -31.5, -59.2);
    const b = en("b", -33.1, -60.8);
    expect(distanciaKm(a, b)).toBeCloseTo(distanciaKm(b, a), 10);
  });
});

describe("emparejar por cercanía", () => {
  it("junta los dos más cercanos", () => {
    const sitios = [
      en("A", -31.0, -59.0),
      en("B", -31.01, -59.0), // a ~1 km de A
      en("C", -34.0, -62.0),
    ];
    const { pares, solos } = emparejarPorCercania(sitios, 1);
    expect(pares[0]!.map((s) => s.id).sort()).toEqual(["A", "B"]);
    expect(solos.map((s) => s.id)).toEqual(["C"]);
  });

  it("sin pares pedidos, quedan todos solos", () => {
    const sitios = [en("A", -31, -59), en("B", -32, -60)];
    const { pares, solos } = emparejarPorCercania(sitios, 0);
    expect(pares).toEqual([]);
    expect(solos).toHaveLength(2);
  });

  it("no inventa pares que no entran", () => {
    expect(() => emparejarPorCercania([en("A", -31, -59)], 1)).toThrow(/como máximo entran 0/);
    expect(() => emparejarPorCercania([en("A", -31, -59)], -1)).toThrow(/negativa/);
  });

  it("es determinista: el orden de entrada no cambia el resultado", () => {
    const sitios = [
      en("A", -31.0, -59.0),
      en("B", -31.2, -59.0),
      en("C", -31.4, -59.0),
      en("D", -31.6, -59.0),
    ];
    const directo = emparejarPorCercania(sitios, 2);
    const alReves = emparejarPorCercania([...sitios].reverse(), 2);
    const clave = (r: ReturnType<typeof emparejarPorCercania>) =>
      r.pares.map((p) => p.map((s) => s.id).sort().join("-")).sort().join("|");
    expect(clave(alReves)).toBe(clave(directo));
  });

  it("el voraz puede no ser óptimo, y está bien que así sea", () => {
    // A-B es el par más corto (0,1°), así que el voraz lo toma primero y deja
    // C y D juntos aunque estén lejos. El óptimo global partiría distinto. Esto
    // documenta la decisión: si alguien cambia a un emparejamiento de peso
    // mínimo, este test falla y hay que venir a leer por qué estaba así.
    // Distancias bien separadas a proposito: con A-B y B-C a la MISMA distancia
    // el resultado depende del ultimo bit del flotante, que es justo lo que la
    // tolerancia de empate existe para evitar.
    const sitios = [
      en("A", -31.0, -59.0),
      en("B", -31.1, -59.0),
      en("C", -31.5, -59.0),
      en("D", -35.0, -59.0),
    ];
    const { pares } = emparejarPorCercania(sitios, 2);
    const claves = pares.map((p) => p.map((s) => s.id).sort().join("-")).sort();
    expect(claves).toEqual(["A-B", "C-D"]);
  });
});

describe("el filtro de compatibilidad", () => {
  it("descarta parejas imposibles aunque sean las más cercanas", () => {
    // A y B están pegados pero los dos abren sólo a la mañana: no hay forma de
    // meterlos en un mismo día. El par tiene que salir con C, que es el lejano.
    const sitios = [
      en("A", -31.0, -59.0, ["mañana"]),
      en("B", -31.01, -59.0, ["mañana"]),
      en("C", -34.0, -62.0, ["tarde"]),
    ];
    const { pares } = emparejarPorCercania(sitios, 1, (a, b) =>
      a.abre.some((t) => !b.abre.includes(t)),
    );
    expect(pares[0]!.map((s) => s.id).sort()).not.toEqual(["A", "B"]);
  });

  it("devuelve menos pares que los pedidos si el filtro no deja armarlos", () => {
    // Una zona entera de turno mañana: están los cuatro cerca y no hay un solo par.
    const sitios = [
      en("A", -31.0, -59.0, ["mañana"]),
      en("B", -31.1, -59.0, ["mañana"]),
      en("C", -31.2, -59.0, ["mañana"]),
      en("D", -31.3, -59.0, ["mañana"]),
    ];
    const { pares, solos } = emparejarPorCercania(sitios, 2, () => false);
    expect(pares).toEqual([]);
    expect(solos).toHaveLength(4);
  });
});
