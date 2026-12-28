#!/usr/bin/env node
// Registra lo que reporta quien hace el trabajo: estado, criterios que reporta, nota y detalles
// (rama, commit, dictamen, pruebas). No marca fases como hechas ni sube capturas: una fase solo
// queda «hecha» cuando quien verifica la comprueba de principio a fin y la firma.
import fs from "node:fs";
import path from "node:path";
import { ESTADOS, ESTADO_RETIRADO, leerJson, escribirJson, argumentos, raizPorDefecto, ahoraEnZona, todasLasFases, faseCancelada, fechaConZona } from "./comun.mjs";

const AYUDA = `Uso: node herramientas/avance.mjs --fase H1-F1 [opciones]

Opciones:
  --estado pendiente|en_curso|en_auditoria|por_verificar|bloqueada
                                  por_verificar = lista para que se verifique de principio a fin
  --cumplido H1-F1-C1,H1-F1-C2     marca criterios que reportas cumplidos (se suman a los ya marcados)
  --no-cumplido H1-F1-C2          quita la marca de cumplido
  --nota "Texto en lenguaje llano"
  --rama "..."  --commit "..."  --dictamen "..."  --pruebas "..."
  --bloqueo "Qué la detiene"      obligatorio con --estado bloqueada
  --autor "Nombre"                quién registra (por omisión, quien reporta según proyecto.json)
  --bitacora "Texto"              texto para la bitácora (por omisión se arma solo)
  --fecha 2026-12-25T10:00:00-06:00   por omisión, ahora
  --raiz <carpeta del proyecto>
  --ver                           muestra el avance actual de la fase

No existe el estado «terminada»: cuando la fase esté lista usa --estado por_verificar.
`;

const args = argumentos(process.argv.slice(2));
if (args.ayuda || !args.fase) { console.log(AYUDA); process.exit(args.ayuda ? 0 : 1); }
const RAIZ = path.resolve(typeof args.raiz === "string" ? args.raiz : raizPorDefecto(import.meta.url));
const R = (n) => path.join(RAIZ, "datos", n);
const fallar = (m) => { console.error("No se actualizó: " + m); process.exit(1); };

let proyecto, plan, avance;
try { proyecto = leerJson(R("proyecto.json")); plan = leerJson(R("ruta.json")); avance = leerJson(R("avance.json")); } catch (x) { fallar(x.message); }
avance.fases ||= {}; avance.bitacora ||= [];
const verifica = proyecto.validador || "quien verifica";
const id = String(args.fase);
const f = todasLasFases(plan).find(x => x.id === id);
if (!f) fallar(`la fase ${id} no existe en datos/ruta.json.`);

if (args.ver) { console.log(JSON.stringify(avance.fases[id] ?? { estado: "pendiente" }, null, 2)); process.exit(0); }
if (faseCancelada(plan, f)) fallar(`la fase ${id} está cancelada en el plan.`);
if (args.estado === ESTADO_RETIRADO) fallar(`quien reporta ya no puede poner una fase como «terminada». Cuando esté lista, usa --estado por_verificar; solo ${verifica} la marca como hecha después de verificarla de principio a fin.`);
for (const k of Object.keys(args)) if (k.startsWith("captura")) fallar(`las capturas de evidencia no se registran aquí: las agrega ${verifica} al verificar la fase, con herramientas/validar-fase.mjs.`);

const a = avance.fases[id] ?? { estado: "pendiente", criterios_cumplidos: [], nota: "", evidencia: {}, fecha: null };
a.criterios_cumplidos ||= []; a.evidencia ||= {};
const antes = a.estado;
const propios = new Set((f.criterios || []).map(c => c.id));
const lista = (s) => typeof s === "string" ? s.split(",").map(x => x.trim()).filter(Boolean) : [];
const cambios = [];

for (const c of lista(args.cumplido)) { if (!propios.has(c)) fallar(`el criterio ${c} no pertenece a ${id}.`); if (!a.criterios_cumplidos.includes(c)) { a.criterios_cumplidos.push(c); cambios.push(`criterio cumplido ${c}`); } }
for (const c of lista(args["no-cumplido"])) { if (!propios.has(c)) fallar(`el criterio ${c} no pertenece a ${id}.`); if (a.criterios_cumplidos.includes(c)) { a.criterios_cumplidos = a.criterios_cumplidos.filter(x => x !== c); cambios.push(`criterio ya no cumplido ${c}`); } }
if (typeof args.nota === "string") { a.nota = args.nota; cambios.push("nota"); }
for (const k of ["rama", "commit", "dictamen", "pruebas"]) if (typeof args[k] === "string") { a.evidencia[k] = args[k]; cambios.push("evidencia: " + k); }
if (typeof args.estado === "string") {
  if (!ESTADOS.includes(args.estado)) fallar(`estado inválido: ${args.estado}. Usa ${ESTADOS.join(", ")}.`);
  if (args.estado !== a.estado) cambios.push(`estado ${a.estado} → ${args.estado}`);
  a.estado = args.estado;
}
if (typeof args.bloqueo === "string") a.bloqueo = args.bloqueo;
if (a.estado === "bloqueada" && !(typeof a.bloqueo === "string" && a.bloqueo.trim())) fallar('con --estado bloqueada indica --bloqueo "Qué la detiene".');
if (a.estado !== "bloqueada") a.bloqueo = null;

const fecha = typeof args.fecha === "string" ? args.fecha : ahoraEnZona(proyecto.zona_horaria || "UTC");
if (!fechaConZona(fecha)) fallar("la fecha debe llevar zona horaria, por ejemplo 2026-12-25T10:00:00-06:00.");

if (!cambios.length && typeof args.bitacora !== "string") fallar("no indicaste ningún cambio. Usa --ayuda.");
a.fecha = fecha;
a.actualizado_por = typeof args.autor === "string" ? args.autor : (proyecto.reporta || "equipo");
avance.fases[id] = a;
avance.actualizado = fecha;
avance.bitacora.push({ fecha, autor: a.actualizado_por, fase: id, texto: typeof args.bitacora === "string" ? args.bitacora : `${id}: ${cambios.join("; ")}.` });
escribirJson(R("avance.json"), avance);
console.log(`${id} actualizada (${antes} → ${a.estado}).`);
for (const c of cambios) console.log("  " + c);
console.log(`Si la fase estaba marcada como hecha por ${verifica}, esa marca dejará de contar hasta que se verifique de nuevo. Ejecuta node herramientas/construir.mjs para comprobar.`);
