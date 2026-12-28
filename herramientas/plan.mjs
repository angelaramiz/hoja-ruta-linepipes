#!/usr/bin/env node
// Cambia el plan (hitos, fases y criterios) sin editar JSON a mano.
// Cada cambio exige --quien y --motivo y queda en datos/cambios.json.
import fs from "node:fs";
import path from "node:path";
import { leerJson, escribirJson, argumentos, raizPorDefecto, ahoraEnZona, todasLasFases, criteriosActivos } from "./comun.mjs";

const AYUDA = `Uso: node herramientas/plan.mjs <acción> [opciones] --quien "Quién lo pidió" --motivo "Por qué"

Acciones:
  hito-agregar      --nombre "..." [--objetivo "..."] [--depende H1,H2] [--posicion N]
  hito-editar       --id H1 [--nombre "..."] [--objetivo "..."] [--depende H2,H3] [--fecha "Por definir"]
  fase-agregar      --hito H1 --nombre "..." --logro "..." --responsable "..." [--criterio "..." ...] [--depende H1-F1] [--posicion N] [--origen "..."]
  fase-editar       --id H1-F1 [--nombre "..."] [--logro "..."] [--responsable "..."] [--depende ...] [--origen "..."] [--fecha "..."] [--mover-a H2]
  criterio-agregar  --fase H1-F1 --texto "..." [--posicion N]
  criterio-editar   --id H1-F1-C1 --texto "..."
  mover             --id H2 | H2-F1 | H2-F1-C1 --posicion N     (solo cambia el orden visible)
  cancelar          --id H2 | H2-F1 | H2-F1-C1
  reabrir           --id H2 | H2-F1 | H2-F1-C1
  listar            muestra el plan con ids, orden y cancelados

Los ids nunca se reutilizan ni se renumeran. Nada se borra: se cancela con motivo.
Opciones comunes: --raiz <carpeta del proyecto>, --fecha-cambio <fecha ISO con zona>.
`;

const args = argumentos(process.argv.slice(2));
const accion = args._[0];
if (!accion || args.ayuda || accion === "ayuda") { console.log(AYUDA); process.exit(accion ? 0 : 1); }
const RAIZ = path.resolve(typeof args.raiz === "string" ? args.raiz : raizPorDefecto(import.meta.url));
const R = (n) => path.join(RAIZ, "datos", n);

function fallar(msg) { console.error("No se hizo el cambio: " + msg); process.exit(1); }

let proyecto, plan, avance, cambios;
try {
  proyecto = leerJson(R("proyecto.json"));
  plan = leerJson(R("ruta.json"));
  avance = fs.existsSync(R("avance.json")) ? leerJson(R("avance.json")) : { fases: {}, bitacora: [] };
  cambios = fs.existsSync(R("cambios.json")) ? leerJson(R("cambios.json")) : { cambios: [] };
} catch (x) { fallar(x.message); }
plan.hitos ||= [];
plan.siguientes ||= { hito: 1, fases: {}, criterios: {} };
avance.fases ||= {};
cambios.cambios ||= [];

const fecha = typeof args["fecha-cambio"] === "string" ? args["fecha-cambio"] : ahoraEnZona(proyecto.zona_horaria || "UTC");
const quien = typeof args.quien === "string" ? args.quien.trim() : "";
const motivo = typeof args.motivo === "string" ? args.motivo.trim() : "";

const buscarHito = (id) => plan.hitos.find(h => h.id === id);
const buscarFase = (id) => { for (const h of plan.hitos) for (const f of h.fases || []) if (f.id === id) return { h, f }; return null; };
const buscarCrit = (id) => { for (const h of plan.hitos) for (const f of h.fases || []) for (const c of f.criterios || []) if (c.id === id) return { h, f, c }; return null; };
const tipoDe = (id) => /-C\d+$/.test(id) ? "criterio" : /-F\d+$/.test(id) ? "fase" : /^H\d+$/.test(id) ? "hito" : null;
const lista = (s) => typeof s === "string" ? s.split(",").map(x => x.trim()).filter(Boolean) : [];
const criterios = () => { const c = args.criterio; return c === undefined ? [] : Array.isArray(c) ? c : [c]; };

// Recoge --criterio repetido (argumentos solo guarda el último)
function criteriosRepetidos() {
  const out = [];
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) if (argv[i] === "--criterio" && argv[i + 1] !== undefined) out.push(argv[i + 1]);
  return out;
}

function siguienteOrden(items) { return Math.max(0, ...items.map(x => x.orden ?? 0)) + 1; }
function colocar(items, item, posicion) {
  const ord = [...items].filter(x => x !== item).sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0));
  const p = posicion === undefined ? ord.length + 1 : Math.max(1, Math.min(Number(posicion), ord.length + 1));
  if (Number.isNaN(p)) fallar("--posicion debe ser un número.");
  ord.splice(p - 1, 0, item);
  ord.forEach((x, i) => { x.orden = i + 1; });
}

const registro = { fecha, quien, motivo, accion: "", id: null, resumen: "", detalle: [], afecta: [] };
const efectos = [];

function devolverAEnCurso(f, razon) {
  const a = avance.fases[f.id];
  if (a && a.estado === "terminada") {
    a.estado = "en_curso";
    efectos.push(`${f.id} vuelve a «en curso» porque ${razon}.`);
    avance.bitacora ||= [];
    avance.bitacora.push({ fecha, autor: "plan", fase: f.id, texto: `La fase vuelve a «en curso»: ${razon}.` });
  }
}

function nuevoIdHito() {
  let n = plan.siguientes.hito || 1;
  const usados = new Set(plan.hitos.map(h => h.id));
  while (usados.has("H" + n)) n++;
  plan.siguientes.hito = n + 1;
  return "H" + n;
}
function nuevoIdFase(h) {
  plan.siguientes.fases[h.id] ||= 1;
  const usados = new Set(todasLasFases(plan).map(f => f.id));
  let n = plan.siguientes.fases[h.id];
  while (usados.has(`${h.id}-F${n}`)) n++;
  plan.siguientes.fases[h.id] = n + 1;
  return `${h.id}-F${n}`;
}
function nuevoIdCrit(f) {
  plan.siguientes.criterios[f.id] ||= 1;
  const usados = new Set((f.criterios || []).map(c => c.id));
  let n = plan.siguientes.criterios[f.id];
  while (usados.has(`${f.id}-C${n}`)) n++;
  plan.siguientes.criterios[f.id] = n + 1;
  return `${f.id}-C${n}`;
}

function comprobarDepsHitos(deps, propio) {
  for (const d of deps) { if (!buscarHito(d)) fallar(`el hito ${d} no existe.`); if (d === propio) fallar("un hito no puede depender de sí mismo."); }
}
function comprobarDepsFases(deps, propio) {
  for (const d of deps) { if (!buscarFase(d)) fallar(`la fase ${d} no existe.`); if (d === propio) fallar("una fase no puede depender de sí misma."); }
}

if (accion === "listar") {
  for (const h of [...plan.hitos].sort((a, b) => a.orden - b.orden)) {
    console.log(`${h.orden}. ${h.id} ${h.nombre}${h.cancelado ? " [CANCELADO]" : ""}`);
    for (const f of [...(h.fases || [])].sort((a, b) => a.orden - b.orden)) {
      console.log(`   ${f.orden}. ${f.id} ${f.nombre}${f.cancelada ? " [CANCELADA]" : ""} — ${avance.fases[f.id]?.estado || "pendiente"}`);
      for (const c of [...(f.criterios || [])].sort((a, b) => a.orden - b.orden)) console.log(`      ${c.id} ${c.texto}${c.cancelado ? " [CANCELADO]" : ""}`);
    }
  }
  process.exit(0);
}

if (!quien) fallar('falta --quien "Quién lo pidió".');
if (!motivo) fallar('falta --motivo "Por qué se cambia".');

switch (accion) {
  case "hito-agregar": {
    if (typeof args.nombre !== "string") fallar("falta --nombre.");
    const h = { id: nuevoIdHito(), orden: 0, nombre: args.nombre, objetivo: typeof args.objetivo === "string" ? args.objetivo : "", depende_de: lista(args.depende), cancelado: false, fases: [] };
    comprobarDepsHitos(h.depende_de);
    plan.hitos.push(h);
    colocar(plan.hitos, h, args.posicion);
    Object.assign(registro, { accion: "agregar", id: h.id, resumen: `Se añadió el hito ${h.id}: ${h.nombre}`, afecta: [h.id] });
    break;
  }
  case "hito-editar": {
    const h = buscarHito(args.id); if (!h) fallar(`el hito ${args.id} no existe.`);
    for (const [op, campo] of [["nombre", "nombre"], ["objetivo", "objetivo"], ["fecha", "fecha_estimada"]]) {
      if (typeof args[op] === "string" && args[op] !== h[campo]) { registro.detalle.push({ campo, antes: h[campo] ?? null, despues: args[op] }); h[campo] = args[op]; }
    }
    if (typeof args.depende === "string") { const d = lista(args.depende); comprobarDepsHitos(d, h.id); registro.detalle.push({ campo: "depende_de", antes: h.depende_de || [], despues: d }); h.depende_de = d; }
    if (!registro.detalle.length) fallar("no indicaste ningún cambio.");
    Object.assign(registro, { accion: "editar", id: h.id, resumen: `Se modificó el hito ${h.id}`, afecta: [h.id] });
    break;
  }
  case "fase-agregar": {
    const h = buscarHito(args.hito); if (!h) fallar(`el hito ${args.hito} no existe.`);
    if (h.cancelado) fallar(`el hito ${h.id} está cancelado; reábrelo antes.`);
    for (const k of ["nombre", "logro", "responsable"]) if (typeof args[k] !== "string") fallar(`falta --${k}.`);
    const cs = criteriosRepetidos();
    if (!cs.length) fallar('agrega al menos un criterio con --criterio "...".');
    h.fases ||= [];
    const f = { id: nuevoIdFase(h), orden: 0, nombre: args.nombre, logro: args.logro, responsable: args.responsable, depende_de: lista(args.depende), criterios: [] };
    if (typeof args.origen === "string") f.origen = args.origen;
    comprobarDepsFases(f.depende_de);
    for (const t of cs) f.criterios.push({ id: nuevoIdCrit(f), orden: f.criterios.length + 1, texto: t });
    h.fases.push(f);
    colocar(h.fases, f, args.posicion);
    Object.assign(registro, { accion: "agregar", id: f.id, resumen: `Se añadió la fase ${f.id}: ${f.nombre}`, afecta: [f.id] });
    break;
  }
  case "fase-editar": {
    const x = buscarFase(args.id); if (!x) fallar(`la fase ${args.id} no existe.`);
    const f = x.f;
    let cambiaDef = false;
    for (const [op, campo] of [["nombre", "nombre"], ["logro", "logro"], ["responsable", "responsable"], ["origen", "origen"], ["fecha", "fecha_estimada"]]) {
      if (typeof args[op] === "string" && args[op] !== f[campo]) { registro.detalle.push({ campo, antes: f[campo] ?? null, despues: args[op] }); f[campo] = args[op]; if (["nombre", "logro", "responsable"].includes(campo)) cambiaDef = true; }
    }
    if (typeof args.depende === "string") { const d = lista(args.depende); comprobarDepsFases(d, f.id); registro.detalle.push({ campo: "depende_de", antes: f.depende_de || [], despues: d }); f.depende_de = d; cambiaDef = true; }
    if (typeof args["mover-a"] === "string") {
      const destino = buscarHito(args["mover-a"]); if (!destino) fallar(`el hito ${args["mover-a"]} no existe.`);
      if (destino !== x.h) fallar("mover una fase a otro hito cambiaría su id, y los ids no se renombran. Cancela la fase y crea una nueva en el otro hito.");
    }
    if (!registro.detalle.length) fallar("no indicaste ningún cambio.");
    if (cambiaDef) registro.afecta.push(f.id);
    Object.assign(registro, { accion: "editar", id: f.id, resumen: `Se modificó la fase ${f.id}${cambiaDef ? " (si estaba validada, pide nueva validación)" : ""}` });
    registro.afecta = [f.id];
    break;
  }
  case "criterio-agregar": {
    const x = buscarFase(args.fase); if (!x) fallar(`la fase ${args.fase} no existe.`);
    if (typeof args.texto !== "string") fallar("falta --texto.");
    const f = x.f; f.criterios ||= [];
    const c = { id: nuevoIdCrit(f), orden: 0, texto: args.texto };
    f.criterios.push(c);
    colocar(f.criterios, c, args.posicion);
    devolverAEnCurso(f, `se añadió el criterio ${c.id}`);
    Object.assign(registro, { accion: "agregar", id: c.id, resumen: `Se añadió el criterio ${c.id} a ${f.id}`, afecta: [c.id, f.id] });
    break;
  }
  case "criterio-editar": {
    const x = buscarCrit(args.id); if (!x) fallar(`el criterio ${args.id} no existe.`);
    if (typeof args.texto !== "string") fallar("falta --texto.");
    if (args.texto === x.c.texto) fallar("el texto es el mismo.");
    registro.detalle.push({ campo: "texto", antes: x.c.texto, despues: args.texto });
    x.c.texto = args.texto;
    Object.assign(registro, { accion: "editar", id: x.c.id, resumen: `Se modificó el criterio ${x.c.id} (si ${x.f.id} estaba validada, pide nueva validación)`, afecta: [x.c.id, x.f.id] });
    break;
  }
  case "mover": {
    const id = args.id; const t = tipoDe(id ?? "");
    if (args.posicion === undefined) fallar("falta --posicion N.");
    let items, item;
    if (t === "hito") { item = buscarHito(id); items = plan.hitos; }
    else if (t === "fase") { const x = buscarFase(id); if (x) { item = x.f; items = x.h.fases; } }
    else if (t === "criterio") { const x = buscarCrit(id); if (x) { item = x.c; items = x.f.criterios; } }
    if (!item) fallar(`${id} no existe.`);
    const antes = item.orden;
    colocar(items, item, args.posicion);
    registro.detalle.push({ campo: "orden", antes, despues: item.orden });
    Object.assign(registro, { accion: "mover", id, resumen: `Se cambió el orden de ${id} (no afecta validaciones)`, afecta: [] });
    break;
  }
  case "cancelar":
  case "reabrir": {
    const id = args.id; const t = tipoDe(id ?? "");
    const cancelar = accion === "cancelar";
    if (t === "hito") {
      const h = buscarHito(id); if (!h) fallar(`el hito ${id} no existe.`);
      if (Boolean(h.cancelado) === cancelar) fallar(`el hito ${id} ya está ${cancelar ? "cancelado" : "activo"}.`);
      h.cancelado = cancelar;
      if (cancelar) { h.motivo_cancelacion = motivo; h.cancelado_en = fecha; } else { registro.detalle.push({ campo: "motivo_cancelacion", antes: h.motivo_cancelacion, despues: null }); delete h.motivo_cancelacion; delete h.cancelado_en; }
    } else if (t === "fase") {
      const x = buscarFase(id); if (!x) fallar(`la fase ${id} no existe.`);
      if (Boolean(x.f.cancelada) === cancelar) fallar(`la fase ${id} ya está ${cancelar ? "cancelada" : "activa"}.`);
      if (!cancelar && x.h.cancelado) fallar(`el hito ${x.h.id} está cancelado; reábrelo primero.`);
      x.f.cancelada = cancelar;
      if (cancelar) { x.f.motivo_cancelacion = motivo; x.f.cancelada_en = fecha; } else { delete x.f.motivo_cancelacion; delete x.f.cancelada_en; }
    } else if (t === "criterio") {
      const x = buscarCrit(id); if (!x) fallar(`el criterio ${id} no existe.`);
      if (Boolean(x.c.cancelado) === cancelar) fallar(`el criterio ${id} ya está ${cancelar ? "cancelado" : "activo"}.`);
      x.c.cancelado = cancelar;
      if (cancelar) {
        x.c.motivo_cancelacion = motivo;
        if (!criteriosActivos(x.f).length) fallar(`${id} es el único criterio activo de ${x.f.id}. Cancela la fase o agrega otro criterio antes.`);
      } else { delete x.c.motivo_cancelacion; devolverAEnCurso(x.f, `se reabrió el criterio ${id}`); }
    } else fallar(`id inválido: ${id}.`);
    Object.assign(registro, { accion, id, resumen: `Se ${cancelar ? "canceló" : "reabrió"} ${t === "hito" ? "el hito" : t === "fase" ? "la fase" : "el criterio"} ${id}`, afecta: [id] });
    break;
  }
  default:
    fallar(`acción desconocida: ${accion}. Usa --ayuda para ver las acciones.`);
}

cambios.cambios.push(registro);
escribirJson(R("ruta.json"), plan);
escribirJson(R("cambios.json"), cambios);
escribirJson(R("avance.json"), avance);
console.log(registro.resumen + ".");
for (const d of registro.detalle) console.log(`  ${d.campo}: ${JSON.stringify(d.antes)} → ${JSON.stringify(d.despues)}`);
for (const x of efectos) console.log("  " + x);
console.log("Quedó registrado en datos/cambios.json. Ejecuta node herramientas/construir.mjs para comprobar.");
