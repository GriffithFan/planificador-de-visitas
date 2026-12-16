/**
 * El territorio es la parte del problema que NO se optimiza: las zonas vienen
 * dadas. Lo que sí se decide es el orden en que se recorren y cuánto se dura en
 * cada una, y eso es lo que se prueba acá.
 */

import { describe, expect, it } from "vitest";
import type { Punto, Sitio, Tecnico, Visita } from "../src/dominio/tipos.js";
import {
  avisosDeSaltos,
  avisosDeViaje,
  centroDe,
  distanciaKm,
  duenoDeCadaZona,
  costoDe,
  estadiasDe,
  kmPorZona,
  saltosDe,
  ordenDeRecorrido,
} from "../src/reglas/territorio.js";

const DEPOSITO: Punto = { lat: -34.7, lon: -58.4 };

const sitio = (id: string, zona: string, lat: number, lon: number): Sitio => ({
  id,
  nombre: id,
  zona,
  equipos: 5,
  abre: ["mañana", "tarde"],
  lat,
  lon,
  tipo: "mantenimiento",
});

const visita = (sitioId: string, desde: string, hasta = desde, tecnicoId = "T01"): Visita => ({
  sitioId,
  tecnicoId,
  desde,
  hasta,
  dias: 1,
  turno: "completo",
});

describe("distancias", () => {
  it("un grado de latitud son unos 111 km", () => {
    expect(distanciaKm({ lat: -31, lon: -59 }, { lat: -32, lon: -59 })).toBeCloseTo(111.19, 1);
  });

  it("el centro de una zona es el promedio de sus sitios", () => {
    const c = centroDe([sitio("A", "Z", -31, -59), sitio("B", "Z", -33, -61)]);
    expect(c).toEqual({ lat: -32, lon: -60 });
  });

  it("no inventa un centro para una zona vacía", () => {
    expect(() => centroDe([])).toThrow(/sin sitios/);
  });

  it("mide cada zona contra la base que se le pase", () => {
    const sitios = [sitio("A", "Cerca", -34.8, -58.5), sitio("B", "Lejos", -30.5, -58.1)];
    const km = kmPorZona(sitios, DEPOSITO);
    expect(km.get("Cerca")!).toBeLessThan(30);
    expect(km.get("Lejos")!).toBeGreaterThan(400);
  });
});

describe("las zonas vienen dadas", () => {
  const sitios = [sitio("A", "Norte", -31, -59), sitio("B", "Sur", -38, -62)];
  const tecnicos: Tecnico[] = [
    { id: "T02", nombre: "dos", hace: ["mantenimiento"], zonas: ["Norte"] },
    { id: "T01", nombre: "uno", hace: ["mantenimiento"], zonas: ["Norte"] },
  ];

  it("dice quién cubre cada zona, en orden estable", () => {
    const { dueno } = duenoDeCadaZona(sitios, tecnicos);
    expect(dueno.get("Norte")!.map((t) => t.id)).toEqual(["T01", "T02"]);
  });

  it("una zona que nadie cubre se reporta en vez de asignarse a cualquiera", () => {
    const { dueno, huerfanas } = duenoDeCadaZona(sitios, tecnicos);
    expect(huerfanas).toEqual(["Sur"]);
    expect(dueno.has("Sur")).toBe(false);
  });
});

describe("orden de recorrido", () => {
  it("arranca por la más lejana y vuelve acercándose", () => {
    const km = new Map([["Cerca", 20], ["Media", 200], ["Lejos", 480]]);
    expect(ordenDeRecorrido(["Cerca", "Lejos", "Media"], km)).toEqual(["Lejos", "Media", "Cerca"]);
  });

  it("a igual distancia, desempata por nombre para no depender del orden de entrada", () => {
    const km = new Map([["B", 100], ["A", 100]]);
    expect(ordenDeRecorrido(["B", "A"], km)).toEqual(["A", "B"]);
  });

  it("una fecha límite da vuelta el orden aunque la zona esté al lado", () => {
    const km = new Map([["Cerca", 20], ["Lejos", 480]]);
    const vence = (z: string) => (z === "Cerca" ? "2027-03-04" : undefined);
    expect(ordenDeRecorrido(["Cerca", "Lejos"], km, vence)).toEqual(["Cerca", "Lejos"]);
  });

  it("entre dos zonas que vencen, primero la que vence antes", () => {
    const km = new Map([["A", 20], ["B", 480]]);
    const vence = (z: string) => (z === "A" ? "2027-03-04" : "2027-03-02");
    expect(ordenDeRecorrido(["A", "B"], km, vence)).toEqual(["B", "A"]);
  });
});

describe("saltos entre trabajos", () => {
  const sitios = [
    sitio("A", "Lejos", -30.5, -58.1),
    sitio("B", "Lejos", -30.6, -58.1),
    sitio("C", "Cerca", -34.8, -58.5),
  ];

  it("mide el traslado de un día al siguiente", () => {
    const plan = { visitas: [visita("A", "2027-03-01"), visita("B", "2027-03-02")] };
    const [salto] = saltosDe(plan, sitios);
    expect(salto!.de).toBe("A");
    expect(salto!.a).toBe("B");
    expect(salto!.km).toBe(11);
    expect(salto!.cambiaDeZona).toBe(false);
    expect(salto!.mismoDia).toBe(false);
  });

  it("una permanencia de varios días no genera salto: no se viaja en el medio", () => {
    const plan = { visitas: [{ ...visita("A", "2027-03-01", "2027-03-03"), dias: 3 }] };
    expect(saltosDe(plan, sitios)).toEqual([]);
  });

  it("el traslado del mediodía sí cuenta, y se marca como tal", () => {
    const plan = {
      visitas: [
        { ...visita("A", "2027-03-01"), turno: "mañana" as const },
        { ...visita("C", "2027-03-01"), turno: "tarde" as const },
      ],
    };
    const [salto] = saltosDe(plan, sitios);
    expect(salto!.mismoDia).toBe(true);
    expect(salto!.cambiaDeZona).toBe(true);
  });
});

describe("avisos de salto", () => {
  const salto = (p: Partial<Parameters<typeof avisosDeSaltos>[0][number]> = {}) => ({
    tecnicoId: "T01",
    de: "A",
    a: "B",
    zona: "Lejos",
    desde: "2027-03-01",
    hasta: "2027-03-02",
    km: 250,
    mismoDia: false,
    cambiaDeZona: false,
    ...p,
  });

  it("un salto largo dentro de la misma zona es un orden mal armado", () => {
    const avisos = avisosDeSaltos([salto()], 100);
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatch(/250 km dentro de Lejos/);
  });

  it("un salto largo al cambiar de zona NO se avisa: es el precio de ir", () => {
    expect(avisosDeSaltos([salto({ cambiaDeZona: true })], 100)).toEqual([]);
  });

  it("un salto corto no se avisa aunque no cambie de zona", () => {
    expect(avisosDeSaltos([salto({ km: 40 })], 100)).toEqual([]);
  });

  it("el peor es el del mediodía, y se avisa aunque cambie de zona", () => {
    const avisos = avisosDeSaltos([salto({ mismoDia: true, cambiaDeZona: true })], 100);
    expect(avisos[0]).toMatch(/el mismo día/);
  });
});

describe("costo", () => {
  const sitios = [
    sitio("A", "Lejos", -30.5, -58.1),
    sitio("B", "Lejos", -30.6, -58.1),
  ];
  const base = () => DEPOSITO;

  it("suma la ida y la vuelta aunque no haya traslados en el medio", () => {
    const visitas = [visita("A", "2027-03-01")];
    const costo = costoDe({ visitas, estadias: [] }, sitios, base, 100);
    expect(saltosDe({ visitas }, sitios)).toEqual([]);
    expect(costo.kmDeViaje).toBeGreaterThan(800);
    expect(costo.jornadas).toBe(1);
  });

  it("una permanencia de tres días son tres jornadas", () => {
    const visitas = [{ ...visita("A", "2027-03-01", "2027-03-03"), dias: 3 }];
    expect(costoDe({ visitas, estadias: [] }, sitios, base, 100).jornadas).toBe(3);
  });

  it("cuatro días de permanencia lejos son tres noches", () => {
    const visitas = [visita("A", "2027-03-01"), visita("B", "2027-03-04")];
    const estadias = estadiasDe({ visitas }, sitios, base);
    expect(costoDe({ visitas, estadias }, sitios, base, 100).nochesFuera).toBe(3);
  });

  it("una zona cercana no genera noches: se vuelve a dormir a casa", () => {
    const visitas = [visita("A", "2027-03-01"), visita("B", "2027-03-04")];
    const estadias = estadiasDe({ visitas }, sitios, base);
    expect(costoDe({ visitas, estadias }, sitios, base, 10_000).nochesFuera).toBe(0);
  });
});

describe("estadías", () => {
  const sitios = [
    sitio("A", "Lejos", -30.5, -58.1),
    sitio("B", "Lejos", -30.6, -58.2),
    sitio("C", "Cerca", -34.8, -58.5),
  ];
  const base = () => DEPOSITO;

  it("junta en una sola estadía los días seguidos de la misma zona", () => {
    const plan = { visitas: [visita("A", "2027-03-01"), visita("B", "2027-03-02")] };
    const [e] = estadiasDe(plan, sitios, base);
    expect(e!.zona).toBe("Lejos");
    expect(e!.desde).toBe("2027-03-01");
    expect(e!.hasta).toBe("2027-03-02");
    expect(e!.visitas).toBe(2);
    expect(e!.diasCorridos).toBe(2);
  });

  it("dos sitios en el mismo día son una jornada, no dos", () => {
    const plan = {
      visitas: [
        { ...visita("A", "2027-03-01"), turno: "mañana" as const },
        { ...visita("B", "2027-03-01"), turno: "tarde" as const },
      ],
    };
    expect(estadiasDe(plan, sitios, base)[0]!.visitas).toBe(1);
  });

  it("los días corridos incluyen el fin de semana del medio", () => {
    // Viernes 5 a lunes 8: dos jornadas, cuatro días de alojamiento.
    const plan = { visitas: [visita("A", "2027-03-05"), visita("B", "2027-03-08")] };
    expect(estadiasDe(plan, sitios, base)[0]!.diasCorridos).toBe(4);
  });

  it("volver a una zona produce DOS estadías, que es justo lo que hay que ver", () => {
    const plan = {
      visitas: [visita("A", "2027-03-01"), visita("C", "2027-03-02"), visita("B", "2027-03-03")],
    };
    const e = estadiasDe(plan, sitios, base);
    expect(e.map((x) => x.zona)).toEqual(["Lejos", "Cerca", "Lejos"]);
  });

  it("mide desde la base propia de cada persona cuando la tiene", () => {
    const plan = { visitas: [visita("A", "2027-03-01", "2027-03-01", "T09")] };
    const cerca = estadiasDe(plan, sitios, () => ({ lat: -30.8, lon: -58.3 }));
    const lejos = estadiasDe(plan, sitios, base);
    expect(cerca[0]!.kmDesdeLaBase).toBeLessThan(60);
    expect(lejos[0]!.kmDesdeLaBase).toBeGreaterThan(400);
  });
});

describe("avisos de viaje", () => {
  const estadia = (p: Partial<Parameters<typeof avisosDeViaje>[0][number]> = {}) => ({
    tecnicoId: "T01",
    zona: "Lejos",
    desde: "2027-03-01",
    hasta: "2027-03-02",
    diasCorridos: 2,
    visitas: 2,
    kmDesdeLaBase: 480,
    ...p,
  });

  it("avisa de una estadía corta en una zona lejana", () => {
    const avisos = avisosDeViaje([estadia()], () => 30, 120);
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatch(/2 día/);
    expect(avisos[0]).toMatch(/480 km/);
  });

  it("no se queja de una estadía corta en una zona cercana", () => {
    expect(avisosDeViaje([estadia({ kmDesdeLaBase: 15 })], () => 30, 120)).toEqual([]);
  });

  it("no se queja de una estadía larga", () => {
    expect(
      avisosDeViaje([estadia({ hasta: "2027-03-31", diasCorridos: 31 })], () => 30, 120),
    ).toEqual([]);
  });

  it("volver dos veces a la misma zona lejana es el aviso más fuerte", () => {
    const avisos = avisosDeViaje(
      [estadia(), estadia({ desde: "2027-03-20", hasta: "2027-03-22" })],
      () => 30,
      120,
    );
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatch(/2 veces/);
  });

  it("sin estadías no dice nada", () => {
    expect(avisosDeViaje([], () => 30, 120)).toEqual([]);
  });
});
