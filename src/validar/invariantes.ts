/**
 * Lo que un plan tiene que cumplir, se haya armado como se haya armado.
 *
 * Este módulo no sabe nada del motor: recibe el pedido y el plan y los compara.
 * Esa ignorancia es el punto. Un chequeo escrito dentro del algoritmo comprueba
 * que el algoritmo hizo lo que el algoritmo cree que hace, que es casi siempre
 * cierto y casi nunca útil. Acá las reglas están escritas otra vez, desde el
 * enunciado, para que un error de razonamiento en el motor no se copie al
 * control.
 *
 * Es también la lista que un humano revisa a mano cuando el plan sale: "ninguno
 * repetido, ninguno en sábado, nadie con tres en un día". Tenerla como código
 * es lo que convierte esa revisión en algo que se corre, no en algo que uno se
 * acuerda de hacer.
 */

import type { Pedido, Plan, Sitio, Visita } from "../dominio/tipos.js";
import { diasDePermanencia, diasHabiles, esFinDeSemana } from "../reglas/calendario.js";
import { comparteDia, duracionEnDias } from "../reglas/escala.js";

export interface Violacion {
  invariante: string;
  detalle: string;
}

export interface Invariante {
  nombre: string;
  /** Qué problema real evita. Va en el reporte, para que un fallo se entienda sin leer el código. */
  porque: string;
  revisar(pedido: Pedido, plan: Plan): string[];
}

const porId = (sitios: readonly Sitio[]) => new Map(sitios.map((s) => [s.id, s]));

/** Las visitas agrupadas por técnico y por día del calendario. */
function agenda(plan: Plan): Map<string, Map<string, Visita[]>> {
  const out = new Map<string, Map<string, Visita[]>>();
  for (const v of plan.visitas) {
    const delTecnico = out.get(v.tecnicoId) ?? new Map<string, Visita[]>();
    for (const dia of diasDePermanencia(v.desde, v.hasta)) {
      delTecnico.set(dia, [...(delTecnico.get(dia) ?? []), v]);
    }
    out.set(v.tecnicoId, delTecnico);
  }
  return out;
}

export const INVARIANTES: readonly Invariante[] = [
  {
    nombre: "cada sitio aparece una sola vez",
    porque:
      "un sitio duplicado se visita dos veces y se cobra dos veces; uno que falta no se " +
      "visita nunca y nadie lo nota hasta que reclama el cliente",
    revisar({ sitios }, plan) {
      const malos: string[] = [];
      const cuenta = new Map<string, number>();
      for (const v of plan.visitas) cuenta.set(v.sitioId, (cuenta.get(v.sitioId) ?? 0) + 1);
      for (const s of plan.sinUbicar) cuenta.set(s.sitioId, (cuenta.get(s.sitioId) ?? 0) + 1);

      for (const s of sitios) {
        const n = cuenta.get(s.id) ?? 0;
        if (n === 0) malos.push(`${s.id} no está ni en el plan ni entre los que no entraron`);
        if (n > 1) malos.push(`${s.id} aparece ${n} veces`);
      }
      const conocidos = new Set(sitios.map((s) => s.id));
      for (const id of cuenta.keys()) {
        if (!conocidos.has(id)) malos.push(`${id} está en el plan pero no estaba en el pedido`);
      }
      return malos;
    },
  },
  {
    nombre: "nada empieza ni termina en día no laborable",
    porque: "una visita agendada un sábado no la hace nadie",
    revisar({ ventana }, plan) {
      const feriados = new Set(ventana.feriados);
      const malo = (d: string) => esFinDeSemana(d) || feriados.has(d);
      return plan.visitas
        .filter((v) => malo(v.desde) || malo(v.hasta))
        .map((v) => `${v.sitioId}: ${v.desde} → ${v.hasta}`);
    },
  },
  {
    nombre: "ninguna permanencia cruza un día no laborable",
    porque:
      "un trabajo de dos días que arranca un viernes termina el lunes: en el papel son dos " +
      "días, en la realidad son cuatro de hotel y de viático",
    revisar({ ventana }, plan) {
      const feriados = new Set(ventana.feriados);
      return plan.visitas
        .filter((v) =>
          diasDePermanencia(v.desde, v.hasta).some((d) => esFinDeSemana(d) || feriados.has(d)),
        )
        .map((v) => `${v.sitioId}: ${v.desde} → ${v.hasta} (${v.dias} días hábiles)`);
    },
  },
  {
    nombre: "la permanencia dice los días que realmente ocupa",
    porque:
      "`dias` es lo que se factura y lo que se le promete al cliente; si no coincide con las " +
      "fechas, una de las dos cosas está mal y no se sabe cuál",
    revisar({ ventana }, plan) {
      const feriados = ventana.feriados;
      return plan.visitas
        .filter((v) => diasHabiles(v.desde, v.hasta, feriados).length !== v.dias)
        .map(
          (v) =>
            `${v.sitioId}: dice ${v.dias} días pero de ${v.desde} a ${v.hasta} hay ` +
            `${diasHabiles(v.desde, v.hasta, feriados).length} hábiles`,
        );
    },
  },
  {
    nombre: "todo cae dentro de la ventana pedida",
    porque: "un trabajo fuera de la ventana no tiene cronograma aprobado",
    revisar({ ventana }, plan) {
      return plan.visitas
        .filter((v) => v.desde < ventana.desde || v.hasta > ventana.hasta)
        .map((v) => `${v.sitioId}: ${v.desde} → ${v.hasta}, fuera de ${ventana.desde}…${ventana.hasta}`);
    },
  },
  {
    nombre: "nadie tiene más de dos trabajos en un día",
    porque: "la jornada se parte en dos turnos como mucho; un tercero no tiene dónde entrar",
    revisar(_pedido, plan) {
      const malos: string[] = [];
      for (const [tecnico, dias] of agenda(plan)) {
        for (const [dia, vs] of dias) {
          if (vs.length > 2) {
            malos.push(`${tecnico} el ${dia}: ${vs.map((v) => v.sitioId).join(", ")}`);
          }
        }
      }
      return malos;
    },
  },
  {
    nombre: "el que ocupa la jornada entera no comparte el día",
    porque:
      "es el sentido de que ocupe la jornada entera: si igual entra otro, la escala no está " +
      "diciendo nada",
    revisar({ sitios, escalas }, plan) {
      const mapa = porId(sitios);
      const malos: string[] = [];
      for (const [tecnico, dias] of agenda(plan)) {
        for (const [dia, vs] of dias) {
          if (vs.length < 2) continue;
          for (const v of vs) {
            const s = mapa.get(v.sitioId);
            if (s && !comparteDia(s, escalas[s.tipo])) {
              malos.push(
                `${v.sitioId} (${s.equipos} equipos) comparte el ${dia} con ` +
                  `${vs.filter((o) => o !== v).map((o) => o.sitioId).join(", ")} — técnico ${tecnico}`,
              );
            }
          }
        }
      }
      return malos;
    },
  },
  {
    nombre: "los turnos del día se corresponden con lo que pasa ese día",
    porque:
      "si el que va solo figura a la mañana, la tarde queda libre sin que nadie lo decida; si " +
      "los dos de un día figuran a la mañana, uno de los dos no se hace",
    revisar(_pedido, plan) {
      const malos: string[] = [];
      for (const [tecnico, dias] of agenda(plan)) {
        for (const [dia, vs] of dias) {
          if (vs.length === 1 && vs[0]!.turno !== "completo") {
            malos.push(`${vs[0]!.sitioId} va solo el ${dia} pero figura en turno ${vs[0]!.turno}`);
          }
          if (vs.length === 2) {
            const turnos = vs.map((v) => v.turno).sort();
            if (turnos.join("+") !== "mañana+tarde") {
              malos.push(`${tecnico} el ${dia}: turnos ${turnos.join(" y ")}`);
            }
          }
        }
      }
      return malos;
    },
  },
  {
    nombre: "la duración respeta la escala",
    porque: "la escala es el acuerdo con el cliente sobre cuánto lleva cada tamaño de trabajo",
    revisar({ sitios, escalas }, plan) {
      const mapa = porId(sitios);
      return plan.visitas
        .filter((v) => {
          const s = mapa.get(v.sitioId);
          return s && duracionEnDias(s, escalas[s.tipo]) !== v.dias;
        })
        .map((v) => {
          const s = mapa.get(v.sitioId)!;
          return `${v.sitioId} (${s.equipos} equipos): ${v.dias} días, la escala dice ${duracionEnDias(s, escalas[s.tipo])}`;
        });
    },
  },
  {
    nombre: "los que comparten el día son de la misma zona",
    porque: "juntar dos zonas en un día obliga a cruzar la provincia en el horario del almuerzo",
    revisar({ sitios }, plan) {
      const mapa = porId(sitios);
      const malos: string[] = [];
      for (const [, dias] of agenda(plan)) {
        for (const [dia, vs] of dias) {
          if (vs.length !== 2) continue;
          const [a, b] = vs.map((v) => mapa.get(v.sitioId));
          if (a && b && a.zona !== b.zona) {
            malos.push(`${dia}: ${a.id} (${a.zona}) con ${b.id} (${b.zona})`);
          }
        }
      }
      return malos;
    },
  },
  {
    nombre: "cada trabajo lo hace alguien que lo hace",
    porque: "asignarle una renovación a quien sólo hace mantenimiento es un plan que no se ejecuta",
    revisar({ sitios, tecnicos }, plan) {
      const mapa = porId(sitios);
      const equipo = new Map(tecnicos.map((t) => [t.id, t]));
      return plan.visitas
        .filter((v) => {
          const s = mapa.get(v.sitioId);
          const t = equipo.get(v.tecnicoId);
          return s && (!t || !t.hace.includes(s.tipo));
        })
        .map((v) => `${v.sitioId} (${mapa.get(v.sitioId)!.tipo}) → ${v.tecnicoId}`);
    },
  },
  {
    nombre: "no se descarta nada que todavía entraba",
    porque:
      "decir «no entra» con lugar disponible es el error más caro de todos, porque nadie " +
      "revisa un plan que se declara lleno. Que queden días sueltos sí es legítimo: un " +
      "viernes solo no sirve para un trabajo de dos días",
    revisar(pedido, plan) {
      if (plan.sinUbicar.length === 0) return [];
      const mapa = porId(pedido.sitios);
      const habiles = diasHabiles(pedido.ventana.desde, pedido.ventana.hasta, pedido.ventana.feriados);
      const ocupacion = agenda(plan);
      const malos: string[] = [];

      for (const { sitioId } of plan.sinUbicar) {
        const s = mapa.get(sitioId);
        if (!s) continue;
        const tecnico = pedido.tecnicos.find((t) => t.hace.includes(s.tipo));
        if (!tecnico) continue; // sin nadie que lo haga, no entraba en ningún lado
        const dias = ocupacion.get(tecnico.id) ?? new Map<string, Visita[]>();
        const necesita = duracionEnDias(s, pedido.escalas[s.tipo]);

        const entraba = habiles.some((_, i) => {
          const tramo = habiles.slice(i, i + necesita);
          if (tramo.length < necesita) return false;
          // El tramo tiene que ser corrido: si hay un fin de semana en el medio, no sirve.
          if (diasDePermanencia(tramo[0]!, tramo[tramo.length - 1]!).length !== necesita) return false;
          return tramo.every((d) => {
            const ese = dias.get(d) ?? [];
            if (ese.length === 0) return true;
            // Un día con un ocupante sólo recibe a otro si los dos comparten y son vecinos.
            if (ese.length > 1 || necesita > 1 || !comparteDia(s, pedido.escalas[s.tipo])) return false;
            const otro = mapa.get(ese[0]!.sitioId);
            return !!otro && otro.zona === s.zona && comparteDia(otro, pedido.escalas[otro.tipo]);
          });
        });

        if (entraba) {
          malos.push(`${sitioId} quedó afuera, pero necesitaba ${necesita} día(s) y había lugar`);
        }
      }
      return malos;
    },
  },
];

/** Corre todas las invariantes. Un plan correcto devuelve el arreglo vacío. */
export function validar(pedido: Pedido, plan: Plan): Violacion[] {
  const out: Violacion[] = [];
  for (const inv of INVARIANTES) {
    for (const detalle of inv.revisar(pedido, plan)) {
      out.push({ invariante: inv.nombre, detalle });
    }
  }
  return out;
}

/** El reporte en texto, para la salida del CLI. */
export function reporte(violaciones: readonly Violacion[]): string {
  if (violaciones.length === 0) return "El plan cumple las 12 invariantes.";
  const porInvariante = new Map<string, string[]>();
  for (const v of violaciones) {
    porInvariante.set(v.invariante, [...(porInvariante.get(v.invariante) ?? []), v.detalle]);
  }
  const lineas = [`${violaciones.length} problema(s):`, ""];
  for (const [nombre, detalles] of porInvariante) {
    const inv = INVARIANTES.find((i) => i.nombre === nombre);
    lineas.push(`  ✗ ${nombre}`);
    if (inv) lineas.push(`      ${inv.porque}`);
    for (const d of detalles) lineas.push(`      · ${d}`);
    lineas.push("");
  }
  return lineas.join("\n");
}
