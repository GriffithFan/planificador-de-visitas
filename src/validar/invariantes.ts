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
 * repetido, ninguno en sábado, nadie con tres en un día, nadie volviendo dos
 * veces a Entre Ríos". Tenerla como código es lo que convierte esa revisión en
 * algo que se corre, no en algo que uno se acuerda de hacer.
 */

import type { Pedido, Plan, Punto, Sitio, Visita } from "../dominio/tipos.js";
import { diasDePermanencia, diasHabiles, esFinDeSemana } from "../reglas/calendario.js";
import type { Carga } from "../reglas/carga.js";
import { estimarCarga, repartoDeTurnos } from "../reglas/carga.js";
import { PREFERENCIAS, costoDe, estadiasDe, saltosDe } from "../reglas/territorio.js";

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

/** La carga de un sitio, recalculada desde el pedido. El plan no es fuente de verdad acá. */
const cargaDe = (pedido: Pedido, s: Sitio): Carga =>
  estimarCarga(s, pedido.escalas[s.tipo], pedido.ventana.desde);

/** Si el sitio tolera compañía en el día. */
const tolera = (pedido: Pedido, s: Sitio): boolean => {
  const c = cargaDe(pedido, s);
  return c.comparteDia && c.dias === 1;
};

const baseDe = (pedido: Pedido) => (tecnicoId: string): Punto =>
  pedido.tecnicos.find((t) => t.id === tecnicoId)?.base ?? pedido.deposito;

/** En qué turnos puede entrar esa persona a ese sitio: los que abre, menos su turno fijo. */
function turnosPosibles(
  pedido: Pedido,
  sitio: Sitio,
  tecnicoId: string,
): readonly ("mañana" | "tarde")[] {
  const fijo = pedido.tecnicos.find((t) => t.id === tecnicoId)?.turnoPorTipo?.[sitio.tipo];
  return fijo === undefined ? sitio.abre : sitio.abre.filter((t) => t === fijo);
}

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
        .map(
          (v) => `${v.sitioId}: ${v.desde} → ${v.hasta}, fuera de ${ventana.desde}…${ventana.hasta}`,
        );
    },
  },
  {
    nombre: "nadie trabaja un día que no tiene disponible",
    porque:
      "las vacaciones y las licencias se piden con un mes de anticipación y el cronograma se " +
      "arma después; agendarle un trabajo igual significa que alguien se entera el lunes a la " +
      "mañana. Y una permanencia de dos días tampoco puede saltar por encima de uno de esos " +
      "días: son dos jornadas seguidas, no dos jornadas",
    revisar({ tecnicos }, plan) {
      const malos: string[] = [];
      for (const t of tecnicos) {
        const fuera = new Set(t.noDisponible ?? []);
        if (fuera.size === 0) continue;
        for (const v of plan.visitas.filter((x) => x.tecnicoId === t.id)) {
          const choques = diasDePermanencia(v.desde, v.hasta).filter((d) => fuera.has(d));
          if (choques.length > 0) {
            malos.push(`${t.id} en ${v.sitioId} (${v.desde} → ${v.hasta}) toca ${choques.join(", ")}`);
          }
        }
      }
      return malos;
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
    revisar(pedido, plan) {
      const mapa = porId(pedido.sitios);
      const malos: string[] = [];
      for (const [tecnico, dias] of agenda(plan)) {
        for (const [dia, vs] of dias) {
          if (vs.length < 2) continue;
          for (const v of vs) {
            const s = mapa.get(v.sitioId);
            if (s && !tolera(pedido, s)) {
              malos.push(
                `${v.sitioId} (${cargaDe(pedido, s).porQue}) comparte el ${dia} con ` +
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
      "si el que va solo figura a la mañana teniendo la tarde abierta, esa tarde queda muerta " +
      "sin que nadie lo decida; si los dos de un día figuran a la mañana, uno de los dos no se hace",
    revisar(pedido, plan) {
      const mapa = porId(pedido.sitios);
      const malos: string[] = [];
      for (const [tecnico, dias] of agenda(plan)) {
        for (const [dia, vs] of dias) {
          const sola = vs.length === 1 ? vs[0] : undefined;
          if (sola) {
            const s = mapa.get(sola.sitioId);
            // El que va solo ocupa el día entero; si le queda un único turno
            // posible, el turno es ese y no "completo": la otra mitad está cerrada.
            const posibles = s === undefined ? [] : turnosPosibles(pedido, s, tecnico);
            const esperado = posibles.length === 1 ? posibles[0] : "completo";
            if (sola.turno !== esperado) {
              malos.push(
                `${sola.sitioId} va solo el ${dia} y figura "${sola.turno}" cuando corresponde "${esperado}"`,
              );
            }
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
    nombre: "nadie entra en un turno en el que el sitio está cerrado",
    porque:
      "es la restricción que más volumen cambia y la más fácil de perder de vista: una zona " +
      "entera de turno mañana rinde la mitad, porque no se pueden juntar dos en un día",
    revisar({ sitios }, plan) {
      const mapa = porId(sitios);
      return plan.visitas
        .filter((v) => {
          const s = mapa.get(v.sitioId);
          if (!s) return false;
          return v.turno === "completo" ? s.abre.length < 2 : !s.abre.includes(v.turno);
        })
        .map((v) => {
          const s = mapa.get(v.sitioId)!;
          return `${v.sitioId} va en turno "${v.turno}" y abre ${s.abre.join(" y ") || "nunca"}`;
        });
    },
  },
  {
    nombre: "cada visita respeta el turno fijo de esa persona para ese tipo",
    porque:
      "una cuadrilla que hace las obras a la mañana y los mantenimientos a la tarde lo hace " +
      "porque la obra necesita el edificio entero; mezclarlo deja a los dos trabajos a medias",
    revisar(pedido, plan) {
      const mapa = porId(pedido.sitios);
      const malos: string[] = [];
      for (const v of plan.visitas) {
        const s = mapa.get(v.sitioId);
        if (!s) continue;
        const fijo = pedido.tecnicos.find((t) => t.id === v.tecnicoId)?.turnoPorTipo?.[s.tipo];
        if (fijo === undefined) continue;
        if (v.turno !== fijo) {
          malos.push(`${v.sitioId} (${s.tipo}) va en "${v.turno}" y ${v.tecnicoId} lo hace a la ${fijo}`);
        }
      }
      return malos;
    },
  },
  {
    nombre: "la duración respeta la carga estimada",
    porque:
      "la escala es el acuerdo sobre cuánto lleva cada tamaño de trabajo; si el plan le pone " +
      "otra duración, la estimación no sirve para presupuestar nada",
    revisar(pedido, plan) {
      const mapa = porId(pedido.sitios);
      return plan.visitas
        .filter((v) => {
          const s = mapa.get(v.sitioId);
          return s !== undefined && cargaDe(pedido, s).dias !== v.dias;
        })
        .map((v) => {
          const s = mapa.get(v.sitioId)!;
          const c = cargaDe(pedido, s);
          return `${v.sitioId}: ${v.dias} día(s) en el plan, ${c.dias} según la carga — ${c.porQue}`;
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
    nombre: "cada trabajo lo hace alguien que lo hace y que tiene esa zona",
    porque:
      "el reparto territorial se acordó afuera del planificador: mandar a alguien a una zona " +
      "que no es suya rompe un acuerdo que no está escrito en estos datos, y el plan no se ejecuta",
    revisar({ sitios, tecnicos }, plan) {
      const mapa = porId(sitios);
      const equipo = new Map(tecnicos.map((t) => [t.id, t]));
      const malos: string[] = [];
      for (const v of plan.visitas) {
        const s = mapa.get(v.sitioId);
        if (!s) continue;
        const t = equipo.get(v.tecnicoId);
        if (!t) {
          malos.push(`${v.sitioId} → ${v.tecnicoId}, que no está en el pedido`);
          continue;
        }
        if (!t.hace.includes(s.tipo)) malos.push(`${v.sitioId} (${s.tipo}) → ${t.id}, que no lo hace`);
        if (!t.zonas.includes(s.zona)) {
          malos.push(`${v.sitioId} (zona ${s.zona}) → ${t.id}, cuyas zonas son ${t.zonas.join(", ")}`);
        }
      }
      return malos;
    },
  },
  {
    nombre: "nadie vuelve a una zona que ya dejó",
    porque:
      "es la razón de ser del plan: dos pasos cortos por una zona lejana son dos viajes y dos " +
      "hoteles para el trabajo de uno. Si la zona se visita de una sola vez, el alojamiento se " +
      "negocia por mes y el combustible se paga una vez",
    revisar({ sitios }, plan) {
      const zonaDe = new Map(sitios.map((s) => [s.id, s.zona]));
      const malos: string[] = [];
      for (const tecnicoId of [...new Set(plan.visitas.map((v) => v.tecnicoId))].sort()) {
        const recorrido: string[] = [];
        const ordenadas = plan.visitas
          .filter((v) => v.tecnicoId === tecnicoId)
          .sort((a, b) => a.desde.localeCompare(b.desde));
        for (const v of ordenadas) {
          const z = zonaDe.get(v.sitioId);
          if (z !== undefined && recorrido[recorrido.length - 1] !== z) recorrido.push(z);
        }
        const repetidas = recorrido.filter((z, i) => recorrido.indexOf(z) !== i);
        for (const z of new Set(repetidas)) {
          malos.push(`${tecnicoId} pasa por ${z} más de una vez: ${recorrido.join(" → ")}`);
        }
      }
      return malos;
    },
  },
  {
    nombre: "nada con fecha límite se agenda después de su fecha",
    porque:
      "una garantía vencida no es un trabajo tarde, es un trabajo que ya no se cobra; si no " +
      "llegaba, hay que decirlo a tiempo para negociarlo, no agendarlo igual y descubrirlo después",
    revisar({ sitios }, plan) {
      const mapa = porId(sitios);
      return plan.visitas
        .filter((v) => {
          const limite = mapa.get(v.sitioId)?.venceEl;
          return limite !== undefined && v.hasta > limite;
        })
        .map((v) => `${v.sitioId} termina el ${v.hasta} y vencía el ${mapa.get(v.sitioId)!.venceEl!}`);
    },
  },
  {
    nombre: "el resumen del plan sale de las mismas visitas",
    porque:
      "las estadías, los saltos y el costo son con lo que se discute alojamiento, combustible " +
      "y viáticos. Si no salen del mismo cronograma que se va a ejecutar, se termina pagando " +
      "por un plan que no existe — y es el error más difícil de ver, porque las dos mitades " +
      "del documento se leen bien por separado",
    revisar(pedido, plan) {
      const malos: string[] = [];
      const base = baseDe(pedido);

      const claveEstadia = (e: Plan["estadias"][number]) =>
        `${e.tecnicoId}|${e.zona}|${e.desde}|${e.hasta}|${e.diasCorridos}|${e.visitas}|${e.kmDesdeLaBase}`;
      const dichas = [...plan.estadias].map(claveEstadia).sort();
      const reales = estadiasDe(plan, pedido.sitios, base).map(claveEstadia).sort();
      if (dichas.join("\n") !== reales.join("\n")) {
        malos.push(
          `el plan declara ${dichas.length} estadía(s) y de las visitas salen ${reales.length}: ` +
            `sobran [${dichas.filter((k) => !reales.includes(k)).join(" / ")}] y ` +
            `faltan [${reales.filter((k) => !dichas.includes(k)).join(" / ")}]`,
        );
      }

      const claveSalto = (x: Plan["saltos"][number]) =>
        `${x.tecnicoId}|${x.de}→${x.a}|${x.desde}|${x.hasta}|${x.km}|${x.mismoDia}|${x.cambiaDeZona}`;
      const saltosDichos = [...plan.saltos].map(claveSalto).sort();
      const saltosReales = saltosDe(plan, pedido.sitios).map(claveSalto).sort();
      if (saltosDichos.join("\n") !== saltosReales.join("\n")) {
        malos.push(
          `el plan declara ${saltosDichos.length} salto(s) y de las visitas salen ` +
            `${saltosReales.length}`,
        );
      }

      const pref = { ...PREFERENCIAS, ...pedido.preferencias };
      const real = costoDe(plan, pedido.sitios, base, pref.kmQueJustificanQuedarse);
      if (
        real.kmDeViaje !== plan.costo.kmDeViaje ||
        real.nochesFuera !== plan.costo.nochesFuera ||
        real.jornadas !== plan.costo.jornadas
      ) {
        malos.push(
          `el costo declarado es ${plan.costo.kmDeViaje} km / ${plan.costo.nochesFuera} noches / ` +
            `${plan.costo.jornadas} jornadas, y de las visitas salen ${real.kmDeViaje} km / ` +
            `${real.nochesFuera} noches / ${real.jornadas} jornadas`,
        );
      }
      return malos;
    },
  },
  {
    nombre: "no se descarta nada que todavía entraba",
    porque:
      "decir «no entra» con lugar disponible es el error más caro de todos, porque nadie " +
      "revisa un plan que se declara lleno. Se mira sólo dentro del tramo que la persona ya " +
      "pasa en esa zona: meterlo fuera de ahí sería un viaje aparte, que es justo lo que el " +
      "plan evita. Que queden días sueltos sí es legítimo: un viernes solo no sirve para un " +
      "trabajo de dos días",
    revisar(pedido, plan) {
      if (plan.sinUbicar.length === 0) return [];
      const mapa = porId(pedido.sitios);
      const habiles = diasHabiles(
        pedido.ventana.desde,
        pedido.ventana.hasta,
        pedido.ventana.feriados,
      );
      const ocupacion = agenda(plan);
      const malos: string[] = [];

      for (const { sitioId } of plan.sinUbicar) {
        const s = mapa.get(sitioId);
        if (!s || s.abre.length === 0) continue;
        const necesita = cargaDe(pedido, s).dias;

        for (const t of pedido.tecnicos) {
          if (!t.hace.includes(s.tipo) || !t.zonas.includes(s.zona)) continue;
          if (turnosPosibles(pedido, s, t.id).length === 0) continue;
          const noDisponible = new Set(t.noDisponible ?? []);
          const dias = ocupacion.get(t.id) ?? new Map<string, Visita[]>();

          // El tramo que esta persona ya pasa en esta zona. Si no pasa ninguno,
          // no hay dónde meterlo sin armar un viaje nuevo.
          const enLaZona = plan.visitas.filter(
            (v) => v.tecnicoId === t.id && mapa.get(v.sitioId)?.zona === s.zona,
          );
          if (enLaZona.length === 0) continue;
          const desde = enLaZona.reduce((m, v) => (v.desde < m ? v.desde : m), enLaZona[0]!.desde);
          const hasta = enLaZona.reduce((m, v) => (v.hasta > m ? v.hasta : m), enLaZona[0]!.hasta);

          const libre = (d: string): boolean => {
            if (d < desde || d > hasta) return false;
            if (noDisponible.has(d)) return false;
            if (s.venceEl !== undefined && d > s.venceEl) return false;
            const ese = dias.get(d) ?? [];
            if (ese.length === 0) return true;
            // Un día con un ocupante sólo recibe a otro si los dos toleran
            // compañía, son de la misma zona y los turnos cierran.
            if (ese.length > 1 || necesita > 1 || !tolera(pedido, s)) return false;
            const otro = mapa.get(ese[0]!.sitioId);
            return (
              otro !== undefined &&
              otro.zona === s.zona &&
              tolera(pedido, otro) &&
              repartoDeTurnos(otro, s, (x) => turnosPosibles(pedido, x, t.id)) !== null
            );
          };

          const entraba = habiles.some((_, i) => {
            const tramo = habiles.slice(i, i + necesita);
            if (tramo.length < necesita) return false;
            // El tramo tiene que ser corrido: si hay un fin de semana en el medio, no sirve.
            if (diasDePermanencia(tramo[0]!, tramo[tramo.length - 1]!).length !== necesita) {
              return false;
            }
            return tramo.every(libre);
          });

          if (entraba) {
            malos.push(
              `${sitioId} quedó afuera, pero necesitaba ${necesita} día(s) y ${t.id} tenía ` +
                `lugar en su paso por ${s.zona} (${desde} → ${hasta})`,
            );
            break;
          }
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
  if (violaciones.length === 0) return `El plan cumple las ${INVARIANTES.length} invariantes.`;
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
