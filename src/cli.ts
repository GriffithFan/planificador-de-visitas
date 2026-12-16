/**
 * La demostración: arma un plan con datos sintéticos, lo imprime y lo valida.
 *
 * Que el CLI valide su propia salida no es ceremonia. Es la forma de que el
 * ejemplo sirva de prueba: si alguien toca el motor y rompe una regla, correr
 * `npm run demo` lo dice con nombre y apellido, sin tener que leer el plan.
 *
 *   npm run demo              30 sitios, la semilla por defecto
 *   npm run demo -- 60 3      60 sitios, semilla 3
 */

import { pedidoDeEjemplo } from "./datos/ejemplo.js";
import { planificar } from "./planificar/motor.js";
import { reporte, validar } from "./validar/invariantes.js";
import { diasHabiles } from "./reglas/calendario.js";

const cantidad = Number(process.argv[2] ?? 30);
const semilla = Number(process.argv[3] ?? 7);
if (!Number.isInteger(cantidad) || cantidad < 1) {
  console.error(`cantidad inválida: ${process.argv[2]}`);
  process.exit(2);
}

const pedido = pedidoDeEjemplo(cantidad, semilla);
const plan = planificar(pedido);
const habiles = diasHabiles(pedido.ventana.desde, pedido.ventana.hasta, pedido.ventana.feriados);
const sitio = new Map(pedido.sitios.map((s) => [s.id, s]));
const tecnico = new Map(pedido.tecnicos.map((t) => [t.id, t]));

console.log(
  `\nVentana ${pedido.ventana.desde} → ${pedido.ventana.hasta} · ${habiles.length} días hábiles` +
    ` · ${pedido.sitios.length} sitios · ${pedido.tecnicos.length} responsables\n`,
);

const ancho = { dia: 23, sitio: 6, zona: 14, turno: 9 };
console.log(
  [
    "Días".padEnd(ancho.dia),
    "Sitio".padEnd(ancho.sitio),
    "Zona".padEnd(ancho.zona),
    "Eq.".padStart(4),
    "Aul.".padStart(4),
    "Turno".padEnd(ancho.turno),
    "Vence".padEnd(10),
    "Responsable",
  ].join("  "),
);
console.log("─".repeat(112));

let anterior = "";
for (const v of plan.visitas) {
  const s = sitio.get(v.sitioId)!;
  const rango = v.desde === v.hasta ? v.desde : `${v.desde} → ${v.hasta}`;
  const etiqueta = `${rango}${v.dias > 1 ? ` (${v.dias}d)` : ""}`;
  console.log(
    [
      (etiqueta === anterior ? "" : etiqueta).padEnd(ancho.dia),
      s.id.padEnd(ancho.sitio),
      s.zona.padEnd(ancho.zona),
      String(s.equipos).padStart(4),
      String(s.aulas ?? "—").padStart(4),
      v.turno.padEnd(ancho.turno),
      (s.venceEl ?? "").padEnd(10),
      tecnico.get(v.tecnicoId)?.nombre ?? v.tecnicoId,
    ].join("  "),
  );
  anterior = etiqueta;
}

console.log(
  `\nCosto del plan: ${plan.costo.kmDeViaje} km de viaje · ${plan.costo.nochesFuera} noches ` +
    `fuera · ${plan.costo.jornadas} jornadas`,
);

const largos = plan.saltos.filter((s) => s.km > 100);
if (largos.length > 0) {
  console.log(`\nSaltos de más de 100 km (${largos.length}):`);
  for (const s of largos) {
    console.log(
      `  · ${s.tecnicoId}  ${s.desde} → ${s.hasta}  ${s.de} → ${s.a}  ` +
        `${String(s.km).padStart(4)} km  ${s.cambiaDeZona ? "cambia de zona" : "MISMA zona"}` +
        `${s.mismoDia ? " · el mismo día" : ""}`,
    );
  }
}

console.log("\nEstadías (un renglón = un viaje):");
for (const e of plan.estadias) {
  console.log(
    `  · ${e.tecnicoId}  ${e.zona.padEnd(14)}  ${e.desde} → ${e.hasta}  ` +
      `${String(e.diasCorridos).padStart(2)} días corridos · ${String(e.visitas).padStart(2)} jornadas · ` +
      `${String(e.kmDesdeLaBase).padStart(4)} km`,
  );
}

if (plan.sinUbicar.length > 0) {
  console.log(`\nNo entraron ${plan.sinUbicar.length}:`);
  for (const s of plan.sinUbicar) console.log(`  · ${s.sitioId}: ${s.motivo}`);
}

if (plan.avisos.length > 0) {
  console.log(`\nAvisos (${plan.avisos.length}) — no invalidan el plan, pero conviene leerlos:`);
  for (const a of plan.avisos) console.log(`  · ${a}`);
}

const violaciones = validar(pedido, plan);
console.log(`\n${reporte(violaciones)}`);
process.exit(violaciones.length === 0 ? 0 : 1);
