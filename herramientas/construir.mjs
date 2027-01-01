#!/usr/bin/env node
// Valida los datos de la hoja de ruta y genera public/. Si algo falla, sale con código distinto de 0
// y explica en español qué corregir, para que el alojamiento conserve la versión anterior.
import fs from "node:fs";
import path from "node:path";
import {
  ESTADOS, ESTADO_RETIRADO, RESULTADOS, leerJson, canonico, escaparHtml as e, fechaConZona, formatearFecha,
  todosLosHitos, todasLasFases, hitoDeFase, faseCancelada, fasesActivas, criteriosActivos, porOrden,
  hashAvance, hashDefinicion, estadoValidacion, cargarClavePublica, argumentos, raizPorDefecto
} from "./comun.mjs";
import { CARPETA_CAPTURAS, carpetaCapturas, revisarImagenGuardada, rutaCapturaSegura, sha256Bytes, detectarTipo } from "./imagen.mjs";

const args = argumentos(process.argv.slice(2));
const RAIZ = path.resolve(typeof args.raiz === "string" ? args.raiz : raizPorDefecto(import.meta.url));
const SALIDA = path.resolve(typeof args.salida === "string" ? args.salida : path.join(RAIZ, "public"));
const capturasRevisadas = new Map();
const capturasPublicar = new Map();
const errores = [];
const avisos = [];
const err = (archivo, msg) => errores.push(`[${archivo}] ${msg}`);

function leer(nombre, obligatorio = true) {
  const r = path.join(RAIZ, "datos", nombre);
  if (!fs.existsSync(r)) { if (obligatorio) err("datos/" + nombre, "falta el archivo."); return null; return null; }
  try { return leerJson(r); } catch (x) { err("datos/" + nombre, x.message); return null; }
}

const proyecto = leer("proyecto.json");
const plan = leer("ruta.json");
const avance = leer("avance.json");
const validaciones = leer("validaciones.json");
const cambios = leer("cambios.json", false) ?? { cambios: [] };

const esTexto = (s) => typeof s === "string" && s.trim() !== "";
const lista = (x) => Array.isArray(x) ? x : [];

// ---------- proyecto ----------
if (proyecto) {
  for (const k of ["nombre", "validador", "zona_horaria"]) if (!esTexto(proyecto[k])) err("proyecto.json", `falta "${k}" (texto).`);
  if (proyecto.zona_horaria) { try { new Intl.DateTimeFormat("es-MX", { timeZone: proyecto.zona_horaria }); } catch { err("proyecto.json", `"zona_horaria" no es válida: ${proyecto.zona_horaria}. Usa por ejemplo America/Monterrey.`); } }
  if (proyecto.horas_aviso_desactualizado !== undefined && !(typeof proyecto.horas_aviso_desactualizado === "number" && proyecto.horas_aviso_desactualizado > 0)) err("proyecto.json", '"horas_aviso_desactualizado" debe ser un número mayor que 0.');
  if (proyecto.terminos_prohibidos !== undefined && !Array.isArray(proyecto.terminos_prohibidos)) err("proyecto.json", '"terminos_prohibidos" debe ser una lista.');
  if (proyecto.patrones_prohibidos !== undefined && !Array.isArray(proyecto.patrones_prohibidos)) err("proyecto.json", '"patrones_prohibidos" debe ser una lista.');
  for (const p of lista(proyecto.patrones_prohibidos)) { try { new RegExp(p.patron ?? p, p.banderas ?? "i"); } catch { err("proyecto.json", `el patrón prohibido ${JSON.stringify(p)} no es una expresión válida.`); } }
}

// ---------- plan ----------
const idsHito = new Set(), idsFase = new Map(), idsCrit = new Set();
if (plan) {
  if (!Array.isArray(plan.hitos)) err("ruta.json", '"hitos" debe ser una lista.');
  for (const h of todosLosHitos(plan)) {
    if (!/^H\d+$/.test(h.id ?? "")) err("ruta.json", `id de hito inválido: ${JSON.stringify(h.id)}. Debe ser H1, H2…`);
    if (idsHito.has(h.id)) err("ruta.json", `id de hito repetido: ${h.id}. Los ids nunca se reutilizan.`);
    idsHito.add(h.id);
    if (!esTexto(h.nombre)) err("ruta.json", `el hito ${h.id} no tiene nombre.`);
    if (h.cancelado && !esTexto(h.motivo_cancelacion)) err("ruta.json", `el hito ${h.id} está cancelado sin motivo.`);
    if (!Array.isArray(h.fases)) err("ruta.json", `el hito ${h.id} no tiene lista "fases".`);
    for (const f of lista(h.fases)) {
      if (!/^H\d+-F\d+$/.test(f.id ?? "")) err("ruta.json", `id de fase inválido: ${JSON.stringify(f.id)}. Debe ser H1-F1, H1-F2…`);
      if (idsFase.has(f.id)) err("ruta.json", `id de fase repetido: ${f.id}. Los ids nunca se reutilizan.`);
      idsFase.set(f.id, f);
      if (!String(f.id).startsWith(h.id + "-")) err("ruta.json", `la fase ${f.id} está dentro de ${h.id}; su id debe empezar por ${h.id}-.`);
      if (!esTexto(f.nombre)) err("ruta.json", `la fase ${f.id} no tiene nombre.`);
      if (!esTexto(f.logro)) err("ruta.json", `la fase ${f.id} no dice qué se logra ("logro").`);
      if (!esTexto(f.responsable)) err("ruta.json", `la fase ${f.id} no tiene responsable.`);
      if (f.cancelada && !esTexto(f.motivo_cancelacion)) err("ruta.json", `la fase ${f.id} está cancelada sin motivo.`);
      const cs = lista(f.criterios);
      if (!cs.length) err("ruta.json", `la fase ${f.id} no tiene criterios de terminado.`);
      for (const c of cs) {
        if (!new RegExp(`^${f.id}-C\\d+$`).test(c.id ?? "")) err("ruta.json", `id de criterio inválido: ${JSON.stringify(c.id)} en ${f.id}. Debe ser ${f.id}-C1, ${f.id}-C2…`);
        if (idsCrit.has(c.id)) err("ruta.json", `id de criterio repetido: ${c.id}.`);
        idsCrit.add(c.id);
        if (!esTexto(c.texto)) err("ruta.json", `el criterio ${c.id} no tiene texto.`);
        if (c.cancelado && !esTexto(c.motivo_cancelacion)) err("ruta.json", `el criterio ${c.id} está cancelado sin motivo.`);
      }
      if (cs.length && !criteriosActivos(f).length && !f.cancelada) err("ruta.json", `la fase ${f.id} tiene todos sus criterios cancelados. Cancela la fase o agrega un criterio.`);
    }
  }
  // dependencias
  const dep = new Map();
  for (const h of todosLosHitos(plan)) {
    for (const d of lista(h.depende_de)) if (!idsHito.has(d)) err("ruta.json", `el hito ${h.id} depende de ${d}, que no existe.`);
    if (lista(h.depende_de).includes(h.id)) err("ruta.json", `el hito ${h.id} depende de sí mismo.`);
    for (const f of lista(h.fases)) {
      for (const d of lista(f.depende_de)) {
        if (!idsFase.has(d)) err("ruta.json", `la fase ${f.id} depende de ${d}, que no existe.`);
        if (d === f.id) err("ruta.json", `la fase ${f.id} depende de sí misma.`);
      }
      dep.set(f.id, lista(f.depende_de).filter(d => idsFase.has(d)));
    }
  }
  const estado = new Map(); const pila = [];
  const visitar = (id) => {
    if (estado.get(id) === 2) return;
    if (estado.get(id) === 1) { const i = pila.indexOf(id); err("ruta.json", `dependencia circular entre fases: ${[...pila.slice(i), id].join(" → ")}.`); return; }
    estado.set(id, 1); pila.push(id);
    for (const d of dep.get(id) || []) visitar(d);
    pila.pop(); estado.set(id, 2);
  };
  for (const id of dep.keys()) visitar(id);
  const dh = new Map(todosLosHitos(plan).map(h => [h.id, lista(h.depende_de).filter(d => idsHito.has(d))]));
  const eh = new Map(); const ph = [];
  const vh = (id) => {
    if (eh.get(id) === 2) return;
    if (eh.get(id) === 1) { const i = ph.indexOf(id); err("ruta.json", `dependencia circular entre hitos: ${[...ph.slice(i), id].join(" → ")}.`); return; }
    eh.set(id, 1); ph.push(id);
    for (const d of dh.get(id) || []) vh(d);
    ph.pop(); eh.set(id, 2);
  };
  for (const id of dh.keys()) vh(id);
  if (plan.siguientes !== undefined && typeof plan.siguientes !== "object") err("ruta.json", '"siguientes" debe ser un objeto con los próximos números de id.');
}

// ---------- avance ----------
if (avance && plan) {
  if (typeof avance.fases !== "object" || avance.fases === null) err("avance.json", '"fases" debe ser un objeto por id de fase.');
  if (avance.actualizado !== undefined && avance.actualizado !== null && !fechaConZona(avance.actualizado)) err("avance.json", `"actualizado" debe ser fecha con zona horaria, por ejemplo 2026-12-25T02:50:00-06:00 (valor: ${JSON.stringify(avance.actualizado)}).`);
  for (const [id, a] of Object.entries(avance.fases || {})) {
    if (!idsFase.has(id)) { err("avance.json", `la fase ${id} no existe en ruta.json.`); continue; }
    const f = idsFase.get(id);
    if (a.estado === ESTADO_RETIRADO) err("avance.json", `${id} tiene el estado "terminada", que ya no se usa. Quien reporta solo registra pendiente, en_curso, en_auditoria, por_verificar o bloqueada; una fase queda hecha únicamente cuando quien verifica la firma.`);
    else if (!ESTADOS.includes(a.estado)) err("avance.json", `estado inválido en ${id}: ${JSON.stringify(a.estado)}. Usa ${ESTADOS.join(", ")}.`);
    if (a.fecha !== undefined && a.fecha !== null && !fechaConZona(a.fecha)) err("avance.json", `la fecha de ${id} debe llevar zona horaria (valor: ${JSON.stringify(a.fecha)}).`);
    const propios = new Set(lista(f.criterios).map(c => c.id));
    for (const c of lista(a.criterios_cumplidos)) if (!propios.has(c)) err("avance.json", `${id} marca cumplido el criterio ${c}, que no pertenece a esa fase.`);
    if (a.estado === "bloqueada" && !esTexto(a.bloqueo)) err("avance.json", `${id} está bloqueada sin decir qué la bloquea ("bloqueo").`);
    if (a.capturas !== undefined) err("avance.json", `${id} trae "capturas". Las capturas de evidencia van con las validaciones, no en el avance.`);
  }
  for (const [i, b] of lista(avance.bitacora).entries()) {
    if (!fechaConZona(b.fecha)) err("avance.json", `la entrada ${i + 1} de la bitácora no tiene fecha con zona horaria.`);
    if (!esTexto(b.texto)) err("avance.json", `la entrada ${i + 1} de la bitácora no tiene texto.`);
    if (b.fase && !idsFase.has(b.fase)) err("avance.json", `la entrada ${i + 1} de la bitácora menciona la fase ${b.fase}, que no existe.`);
  }
}

// ---------- cambios al plan ----------
for (const [i, c] of lista(cambios.cambios).entries()) {
  if (!fechaConZona(c.fecha)) err("cambios.json", `el cambio ${i + 1} no tiene fecha con zona horaria.`);
  if (!esTexto(c.quien)) err("cambios.json", `el cambio ${i + 1} no dice quién lo pidió.`);
  if (!esTexto(c.motivo)) err("cambios.json", `el cambio ${i + 1} no tiene motivo.`);
}

// ---------- validaciones ----------
let clavePublica = null;
const rutaPub = proyecto?.clave_publica ? path.join(RAIZ, proyecto.clave_publica) : path.join(RAIZ, "datos", "validador_ed25519.pub");
if (fs.existsSync(rutaPub)) { try { clavePublica = cargarClavePublica(rutaPub); } catch (x) { err(path.relative(RAIZ, rutaPub), x.message); } }
if (validaciones && plan && avance) {
  const vs = lista(validaciones.validaciones);
  if (vs.length && !clavePublica) err("validaciones.json", `hay validaciones pero falta la clave pública del validador (${path.relative(RAIZ, rutaPub)}).`);
  vs.forEach((v, i) => {
    const n = i + 1;
    if (!idsFase.has(v.fase)) { err("validaciones.json", `la validación ${n} es de la fase ${v.fase}, que no existe.`); return; }
    if (!RESULTADOS.includes(v.resultado)) err("validaciones.json", `la validación ${n} (${v.fase}) tiene resultado inválido: ${JSON.stringify(v.resultado)}.`);
    if (!fechaConZona(v.fecha)) err("validaciones.json", `la validación ${n} (${v.fase}) no tiene fecha con zona horaria.`);
    if (!esTexto(v.motivo)) err("validaciones.json", `la validación ${n} (${v.fase}) no tiene motivo.`);
    if (clavePublica && !verificarSeguro(v)) err("validaciones.json", `la firma de la validación ${n} (${v.fase}) no es válida: fue alterada o se firmó con otra clave. Vuelve a firmarla con herramientas/validar-fase.mjs.`);
    if (v.resultado === "validada" && (v.version_firma ?? 1) < 2) err("validaciones.json", `la validación ${n} (${v.fase}) es de un formato anterior que no cubre las capturas de evidencia. Vuelve a firmarla con herramientas/validar-fase.mjs.`);
    if ((v.version_firma ?? 1) >= 2) revisarCapturas(v, n);
  });
}

// Capturas que pasaron la revisión, por registro de validación, y archivos que hay que publicar.
function revisarCapturas(v, n) {
  const quien = proyecto?.validador || "quien verifica";
  const caps = v.capturas;
  if (caps !== undefined && !Array.isArray(caps)) { err("validaciones.json", `la validación ${n} (${v.fase}) tiene "capturas" que no es una lista.`); return; }
  const listaC = Array.isArray(caps) ? caps : [];
  if (v.resultado === "validada") {
    if (!listaC.length) err("validaciones.json", `la validación ${n} marca ${v.fase} como hecha sin captura de evidencia. ${quien} debe firmarla con al menos una captura y su descripción.`);
    const p = v.prueba_e2e;
    if (!p || typeof p !== "object" || !esTexto(p.que_se_probo) || !esTexto(p.resultado) || !esTexto(p.commit) || !fechaConZona(p.fecha)) err("validaciones.json", `la validación ${n} marca ${v.fase} como hecha sin el resumen completo de la prueba de principio a fin (qué se probó, resultado, commit probado y fecha con zona).`);
  }
  const carpeta = carpetaCapturas(RAIZ);
  const revisadas = [];
  listaC.forEach((c, j) => {
    const k = j + 1;
    const donde = `la captura ${k} de la validación ${n} (${v.fase})`;
    if (!c || typeof c !== "object") { err("validaciones.json", `${donde} no es un objeto.`); return; }
    if (!esTexto(c.descripcion)) err("validaciones.json", `${donde} no tiene descripción.`);
    if (!fechaConZona(c.fecha)) err("validaciones.json", `${donde} no tiene fecha con zona horaria.`);
    if (!/^[0-9a-f]{64}$/.test(c.sha256 ?? "")) err("validaciones.json", `${donde} no tiene su sha256.`);
    if (!rutaCapturaSegura(c.archivo, v.fase)) { err("validaciones.json", `${donde} apunta a ${JSON.stringify(c.archivo)}, fuera de datos/${CARPETA_CAPTURAS}/ o con un nombre no permitido. Debe ser ${CARPETA_CAPTURAS}/${v.fase}-<número>.png|jpg|webp.`); return; }
    const ruta = path.join(RAIZ, "datos", c.archivo);
    let real;
    try { real = fs.realpathSync(ruta); } catch { err("validaciones.json", `${donde}: falta el archivo datos/${c.archivo}.`); return; }
    let realCarpeta;
    try { realCarpeta = fs.realpathSync(carpeta); } catch { realCarpeta = carpeta; }
    if (!real.startsWith(realCarpeta + path.sep)) { err("validaciones.json", `${donde}: datos/${c.archivo} sale de datos/${CARPETA_CAPTURAS}/.`); return; }
    const buf = fs.readFileSync(real);
    const hash = sha256Bytes(buf);
    if (hash !== c.sha256) { err("validaciones.json", `${donde}: datos/${c.archivo} cambió después de firmarse (el sha256 no coincide). ${quien} debe revisarla y firmar otra vez.`); return; }
    const img = revisarImagenGuardada(buf);
    if (!img.ok) { err("validaciones.json", `${donde}: datos/${c.archivo} ${img.error}`); return; }
    const ext = path.extname(c.archivo).slice(1);
    if (ext !== img.extension) { err("validaciones.json", `${donde}: la extensión .${ext} no corresponde a una imagen ${img.tipo}.`); return; }
    const publico = `${CARPETA_CAPTURAS}/${path.basename(c.archivo)}`;
    capturasPublicar.set(real, path.basename(c.archivo));
    revisadas.push({ ...c, publico, ancho: img.ancho, alto: img.alto });
  });
  capturasRevisadas.set(v, revisadas);
}
void detectarTipo;
function verificarSeguro(v) {
  return estadoValidacionFirma(v);
}
import { verificarFirma } from "./comun.mjs";
import { idParche, verificarParche, validacionesDeHito } from "./validar-parche.mjs";
function estadoValidacionFirma(v) { return verificarFirma(clavePublica, v); }

// ---------- parches menores ----------
const rutaParches = path.join(RAIZ, "datos", "parches.json");
let parches = [];
if (fs.existsSync(rutaParches)) {
  try {
    const d = leerJson(rutaParches);
    if (!d || !Array.isArray(d.parches)) err("parches.json", '"parches" debe ser una lista.');
    else parches = d.parches;
  } catch (x) { err("parches.json", x.message); }
}
{
  const vistos = new Set();
  const buenos = [];
  parches.forEach((p, i) => {
    const donde = "el parche " + (p && p.version ? p.version : "#" + (i + 1));
    const fallo = (m) => err("parches.json", donde + ": " + m);
    if (!p || typeof p !== "object") { fallo("no es un objeto."); return; }
    if (!/^v\d+\.\d+\.\d+$/.test(p.version ?? "")) { fallo("versión inválida."); return; }
    if (vistos.has(p.version)) fallo("versión repetida.");
    vistos.add(p.version);
    for (const k of ["titulo", "tipo", "descripcion", "commit", "firmante"]) if (!esTexto(p[k])) fallo('falta "' + k + '".');
    if (!fechaConZona(p.fecha)) fallo("fecha inválida.");
    if (!Array.isArray(p.commits) || !p.commits.length || p.commits.some(c => !c || !esTexto(c.id) || !esTexto(c.descripcion))) fallo("faltan los commits con su descripción.");
    if (!clavePublica || !verificarParche(clavePublica, p)) fallo("la firma no es válida: fue alterado o se firmó con otra clave. Vuelve a firmarlo con herramientas/validar-parche.mjs.");
    if (p.hito !== undefined) {
      const actual = plan ? validacionesDeHito(plan, validaciones, p.hito) : null;
      const esperado = (actual || []).map(({ fase, validacion_sha256 }) => ({ fase, validacion_sha256 }));
      if (!actual || !Array.isArray(p.fases) || !p.fases.length || JSON.stringify(esperado) !== JSON.stringify(p.fases)) {
        fallo("las validaciones del hito " + p.hito + " cambiaron o ya no existen. Vuelve a revisar y firmar el parche.");
      }
    }
    const registro = { fase: idParche(p.version), resultado: "validada", capturas: p.capturas, prueba_e2e: p.prueba_e2e };
    if (p.hito !== undefined && Array.isArray(p.capturas) && !p.capturas.length) {
      // La evidencia viene de las validaciones firmadas de las fases del hito.
      const pr = p.prueba_e2e;
      if (!pr || !esTexto(pr.que_se_probo) || !esTexto(pr.resultado) || !esTexto(pr.commit) || !fechaConZona(pr.fecha)) fallo("falta el resumen de la prueba de principio a fin.");
      capturasRevisadas.set(p, []);
    } else {
      revisarCapturas(registro, "del parche " + p.version);
      capturasRevisadas.set(p, lista(capturasRevisadas.get(registro)));
    }
    buenos.push(p);
  });
  parches = buenos;
}

// ---------- dependencias de parches e ideas ----------
if (plan) {
  for (const h of todosLosHitos(plan)) {
    if (h.depende_parches !== undefined && (!Array.isArray(h.depende_parches) || h.depende_parches.some(v => typeof v !== "string" || !/^v\d+\.\d+\.\d+$/.test(v))))
      err("ruta.json", "el hito " + h.id + ' tiene "depende_parches" inválido; usa versiones como v1.2.9.');
  }
}
const datosIdeas = leer("ideas.json", false);
const ideas = [];
if (datosIdeas) {
  if (!Array.isArray(datosIdeas.ideas)) err("ideas.json", '"ideas" debe ser una lista.');
  else {
    const ids = new Set();
    for (const i of datosIdeas.ideas) {
      if (!i || typeof i !== "object" || !/^IDEA-\d+$/.test(i.id ?? "")) { err("ideas.json", "id de idea inválido; usa IDEA-1, IDEA-2…"); continue; }
      if (ids.has(i.id)) err("ideas.json", "id de idea repetido: " + i.id + ".");
      ids.add(i.id);
      for (const k of ["titulo", "estado", "descripcion"]) if (!esTexto(i[k])) err("ideas.json", "a " + i.id + ' le falta "' + k + '" (texto).');
      ideas.push(i);
    }
  }
}

// ---------- términos prohibidos ----------
function revisarProhibidos() {
  if (!proyecto) return;
  const objetivos = [];
  const recorrer = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const n of fs.readdirSync(dir)) {
      const p = path.join(dir, n);
      if (fs.statSync(p).isDirectory()) recorrer(p);
      else if (/\.(json|md|html|txt)$/i.test(n) && n !== "proyecto.json") objetivos.push(p);
    }
  };
  recorrer(path.join(RAIZ, "datos"));
  for (const n of fs.readdirSync(RAIZ)) if (/\.md$/i.test(n)) objetivos.push(path.join(RAIZ, n));
  const terminos = lista(proyecto.terminos_prohibidos).map(t => typeof t === "string" ? { texto: t } : (Array.isArray(t.partes) ? { ...t, texto: t.partes.join("") } : t));
  const patrones = lista(proyecto.patrones_prohibidos).map(p => typeof p === "string" ? { patron: p } : p);
  for (const p of objetivos) {
    const txt = fs.readFileSync(p, "utf8");
    const rel = path.relative(RAIZ, p);
    for (const t of terminos) if (t.texto && txt.toLowerCase().includes(String(t.texto).toLowerCase())) err(rel, `contiene un término que no se puede publicar (${t.motivo || "término prohibido"}). Quítalo o sustitúyelo.`);
    for (const pt of patrones) {
      let re; try { re = new RegExp(pt.patron, pt.banderas ?? "i"); } catch { continue; }
      if (re.test(txt)) err(rel, `contiene algo que no se puede publicar (${pt.motivo || "patrón prohibido"}). Quítalo.`);
    }
  }
}
revisarProhibidos();

if (errores.length) {
  console.error("La hoja de ruta NO se generó. Corrige lo siguiente:\n");
  for (const x of errores) console.error(" - " + x);
  console.error(`\n${errores.length} problema(s).`);
  process.exit(1);
}

// ---------- cálculo ----------
const zona = proyecto.zona_horaria;
const etq = proyecto.etiqueta_zona || "";
const validador = proyecto.validador;
const reporta = proyecto.reporta || "el equipo";
const NOMBRE_ESTADO = { pendiente: "Pendiente", en_curso: "En curso", en_auditoria: "En revisión", por_verificar: "Lista para verificar", bloqueada: "Bloqueada" };
const ESTADOS_ACTIVOS = new Set(["en_curso", "en_auditoria", "por_verificar", "bloqueada"]);

const activas = fasesActivas(plan);
const info = new Map();
for (const f of todasLasFases(plan)) {
  const a = avance.fases?.[f.id] ?? { estado: "pendiente", criterios_cumplidos: [], nota: "", evidencia: {}, fecha: null };
  const v = estadoValidacion(plan, avance, validaciones, clavePublica, f);
  // Hecha solo si la última verificación firmada dice «validada», es de la versión que cubre las
  // capturas y la prueba, y ni el avance ni la definición cambiaron después.
  const hecha = v.estado === "validada" && (v.registro?.version_firma ?? 1) >= 2;
  const rechazadaVigente = v.estado === "rechazada";
  const estadoMostrado = hecha ? "hecha" : rechazadaVigente ? "en_curso" : a.estado;
  const crit = criteriosActivos(f);
  const cumplidos = crit.filter(c => lista(a.criterios_cumplidos).includes(c.id)).length;
  info.set(f.id, { a, v, hecha, rechazadaVigente, estadoMostrado, cancelada: faseCancelada(plan, f), criterios: crit.length, cumplidos });
}
const total = activas.length;
const hechas = activas.filter(f => info.get(f.id).hecha).length;
// Único porcentaje: fases marcadas como hechas por quien verifica / total de fases. Se redondea
// hacia abajo y solo llega a 100 si todas están hechas, para no inflar lo hecho.
const porcentaje = (n, t) => !t ? 0 : n >= t ? 100 : Math.min(99, Math.floor((n / t) * 100));
const pct = porcentaje(hechas, total);
const porVerificar = activas.filter(f => !info.get(f.id).hecha && info.get(f.id).estadoMostrado === "por_verificar").length;

const fechas = [];
if (avance.actualizado) fechas.push(avance.actualizado);
for (const a of Object.values(avance.fases || {})) if (a.fecha) fechas.push(a.fecha);
for (const b of lista(avance.bitacora)) if (b.fecha) fechas.push(b.fecha);
for (const v of lista(validaciones.validaciones)) if (v.fecha) fechas.push(v.fecha);
for (const c of lista(cambios.cambios)) if (c.fecha) fechas.push(c.fecha);
for (const p of parches) if (p.fecha) fechas.push(p.fecha);
const ultima = fechas.sort((x, y) => Date.parse(x) - Date.parse(y)).pop() || null;

const recienteDias = proyecto.dias_marca_reciente ?? 7;
const limiteReciente = Date.now() - recienteDias * 86400000;
const marcas = new Map(); // id -> {tipo, fecha}
for (const c of lista(cambios.cambios)) {
  if (c.inicial) continue;
  if (Date.parse(c.fecha) < limiteReciente) continue;
  for (const id of lista(c.afecta)) {
    const prev = marcas.get(id);
    if (!prev || Date.parse(c.fecha) >= Date.parse(prev.fecha)) marcas.set(id, { tipo: c.accion === "agregar" ? "Añadido" : c.accion === "cancelar" ? "Cancelado" : c.accion === "reabrir" ? "Reabierto" : "Modificado", fecha: c.fecha });
  }
}

const hitosOrden = [...todosLosHitos(plan)].sort(porOrden);
const fasesOrden = (h) => [...lista(h.fases)].sort(porOrden);

function estadoVisible(f) {
  const i = info.get(f.id);
  if (i.cancelada) return { clave: "cancelada", texto: "Cancelada" };
  if (i.hecha) return { clave: "hecha", texto: "Hecha" };
  if (i.rechazadaVigente) return { clave: "rechazada", texto: "No hecha · devuelta a en curso" };
  return { clave: i.a.estado, texto: `No hecha · ${NOMBRE_ESTADO[i.a.estado] ?? i.a.estado}` };
}

function lineaReporte(f) {
  const i = info.get(f.id);
  if (i.cancelada) return "";
  const criterios = i.criterios ? `${reporta} reporta ${i.cumplidos} de ${i.criterios} criterios` : `${reporta} no reporta criterios`;
  if (i.hecha) return `Hecha: ${validador} la verificó de principio a fin.`;
  if (i.rechazadaVigente) return `${criterios}. ${validador} la revisó y la devolvió a en curso.`;
  if (i.a.estado === "por_verificar") return `${criterios}; está lista para que ${validador} la verifique.`;
  return `${criterios}; falta que ${validador} la verifique.`;
}

function renderCriterio(f, c) {
  const cumplido = lista(info.get(f.id).a.criterios_cumplidos).includes(c.id);
  const m = marcas.get(c.id);
  return `<li class="${c.cancelado ? "cancelado" : ""}"><span class="check ${cumplido ? "si" : "no"}" aria-hidden="true">${cumplido ? "✓" : "○"}</span><span class="sr">${cumplido ? "Reportado cumplido: " : "Pendiente: "}</span><span class="ctexto">${e(c.texto)}${c.cancelado ? ` <em>(cancelado: ${e(c.motivo_cancelacion)})</em>` : ""}${m ? ` <span class="marca">${e(m.tipo)}</span>` : ""}</span></li>`;
}

function renderCapturas(f) {
  const i = info.get(f.id);
  const caps = lista(capturasRevisadas.get(i.v.registro));
  if (!caps.length) return "";
  return `<div class="capturas">${caps.map(c => `<figure class="captura"><a href="${e(c.publico)}" target="_blank" rel="noopener"><img src="${e(c.publico)}" alt="${e(c.descripcion)}" loading="lazy" decoding="async"${c.ancho && c.alto ? ` width="${e(c.ancho)}" height="${e(c.alto)}"` : ""}></a><figcaption>${e(c.descripcion)}<span class="fecha"> · ${e(formatearFecha(c.fecha, zona, etq))}${c.commit ? ` · commit ${e(c.commit)}` : ""} · toca la imagen para ampliarla</span></figcaption></figure>`).join("")}</div>`;
}

function renderFase(f) {
  const i = info.get(f.id);
  const ev = estadoVisible(f);
  const m = marcas.get(f.id);
  const a = i.a;
  const evid = a.evidencia || {};
  const evidItems = [["Rama", evid.rama], ["Commit", evid.commit], ["Dictamen", evid.dictamen], ["Pruebas", evid.pruebas]].filter(x => esTexto(x[1]));
  const deps = lista(f.depende_de);
  const reg = i.v.registro;
  const linea = lineaReporte(f);
  const quePasa = i.hecha ? "" : i.rechazadaVigente && reg ? `${validador}: ${reg.motivo}` : (a.estado === "bloqueada" && a.bloqueo ? `Bloqueada: ${a.bloqueo}` : (a.nota || f.logro || ""));
  let verificacion = "";
  if (i.hecha && reg) {
    const p = reg.prueba_e2e || {};
    verificacion = `<div class="sello val-ok"><h4>Verificación de ${e(validador)}</h4><p><strong>Hecha</strong> · ${e(formatearFecha(reg.fecha, zona, etq))}</p>
<dl class="datos"><dt>Qué se probó</dt><dd>${e(p.que_se_probo)}</dd><dt>Resultado</dt><dd>${e(p.resultado)}</dd><dt>Commit probado</dt><dd>${e(p.commit)}</dd><dt>Fecha de la prueba</dt><dd>${e(formatearFecha(p.fecha, zona, etq))}</dd></dl>
${reg.motivo && reg.motivo !== p.resultado ? `<p class="nota">${e(reg.motivo)}</p>` : ""}</div>`;
  } else if (i.rechazadaVigente && reg) {
    verificacion = `<div class="sello val-no"><h4>Verificación de ${e(validador)}</h4><p><strong>Rechazada: vuelve a en curso</strong> · ${e(formatearFecha(reg.fecha, zona, etq))}</p><p class="nota">${e(reg.motivo)}</p>${renderCapturas(f)}</div>`;
  } else if (i.v.estado === "cambio_despues" || i.v.estado === "firma_invalida" || (i.v.estado === "validada" && !i.hecha)) {
    const txt = i.v.estado === "firma_invalida" ? "La firma de la verificación no es válida" : `Cambió después de verificarse: ${validador} tiene que verificarla otra vez`;
    verificacion = `<div class="sello val-cambio"><h4>Verificación de ${e(validador)}</h4><p><strong>${e(txt)}</strong></p></div>`;
  } else {
    verificacion = `<div class="sello val-pend"><h4>Verificación de ${e(validador)}</h4><p><strong>Todavía no está hecha</strong></p><p class="nota discreta">La captura de evidencia se agrega cuando ${e(validador)} la verifica.</p></div>`;
  }
  const miniaturas = i.hecha ? renderCapturas(f) : "";
  return `<div class="fase-bloque${i.cancelada ? " cancelado" : ""}" id="${e(f.id)}"><details class="fase" data-estado="${e(ev.clave)}">
<summary><span class="fila-fase"><span class="fid">${e(f.id)}</span> <span class="fnombre">${e(f.nombre)}</span>${m ? ` <span class="marca">${e(m.tipo)}</span>` : ""}</span><span class="insignia e-${e(ev.clave)}">${e(ev.texto)}</span>${linea ? `<span class="linea-reporte">${e(linea)}</span>` : ""}${quePasa ? `<span class="que-pasa">${e(quePasa)}</span>` : ""}</summary>
<div class="fase-cuerpo">
<p class="logro">${e(f.logro)}</p>
<dl class="datos">
<dt>Responsable</dt><dd>${e(f.responsable)}</dd>
<dt>Depende de</dt><dd>${deps.length ? deps.map(d => `<a href="#${e(d)}">${e(d)}</a>`).join(", ") : "Nada"}</dd>
<dt>Fecha estimada</dt><dd>${e(f.fecha_estimada || "Por definir")}</dd>
${f.origen ? `<dt>Origen</dt><dd>${e(f.origen)}</dd>` : ""}
${i.cancelada ? `<dt>Cancelada</dt><dd>${e(f.motivo_cancelacion || "El hito fue cancelado")}</dd>` : ""}
${a.estado === "bloqueada" && a.bloqueo ? `<dt>Bloqueo</dt><dd>${e(a.bloqueo)}</dd>` : ""}
</dl>
<h4>Criterios de terminado</h4>
<ul class="criterios">${[...lista(f.criterios)].sort(porOrden).map(c => renderCriterio(f, c)).join("")}</ul>
<div class="reporte"><h4>Lo que reporta ${e(reporta)}</h4>
<p><span class="insignia e-${e(i.cancelada ? "cancelada" : a.estado)}">${e(i.cancelada ? "Cancelada" : NOMBRE_ESTADO[a.estado] ?? a.estado)}</span>${a.fecha ? ` <span class="fecha">${e(formatearFecha(a.fecha, zona, etq))}</span>` : ""}</p>
${a.nota ? `<p class="nota">${e(a.nota)}</p>` : `<p class="vacio">Sin nota.</p>`}
${evidItems.length ? `<dl class="datos evidencia">${evidItems.map(([k, v]) => `<dt>${e(k)}</dt><dd>${e(v)}</dd>`).join("")}</dl>` : `<p class="vacio">Sin detalles registrados.</p>`}
</div>
${verificacion}
</div></details>${miniaturas}</div>`;
}

function estadoHito(h, act) {
  if (h.cancelado) return { clave: "cancelada", texto: "Cancelado", activo: false };
  const est = act.map(f => info.get(f.id)).filter(i => !i.cancelada);
  if (est.length && est.every(i => i.hecha)) return { clave: "hecha", texto: "Hecho", activo: false };
  if (est.some(i => i.estadoMostrado === "bloqueada")) return { clave: "bloqueada", texto: "Bloqueado", activo: true };
  if (est.some(i => ESTADOS_ACTIVOS.has(i.estadoMostrado))) return { clave: "en_curso", texto: "En curso", activo: true };
  if (est.some(i => i.hecha)) return { clave: "pendiente", texto: "Pendiente", activo: false };
  return { clave: "pendiente", texto: "Pendiente", activo: false };
}

function barra(p, etiqueta) {
  return `<div class="barra" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${p}" aria-label="${e(etiqueta)}"><span style="width:${p}%"></span></div>`;
}

function textoDependencias(h) {
  const partes = lista(h.depende_de).map(d => '<a href="#' + e(d) + '">' + e(d) + '</a>');
  for (const v of lista(h.depende_parches)) {
    partes.push(parches.some(p => p.version === v)
      ? '<a href="#' + e(idParche(v)) + '">parche ' + e(v) + '</a>'
      : 'parche ' + e(v) + ' (todavía no registrado como terminado)');
  }
  return partes.length ? partes.join(", ") : "nada";
}

function renderHito(h, n) {
  const fs = fasesOrden(h);
  const act = fs.filter(f => !faseCancelada(plan, f));
  const hechasH = act.filter(f => info.get(f.id).hecha).length;
  const p = porcentaje(hechasH, act.length);
  const st = estadoHito(h, act);
  const m = marcas.get(h.id);
  return `<section class="hito${h.cancelado ? " cancelado" : ""}" id="${e(h.id)}" data-activo="${st.activo ? "si" : "no"}">
<details class="hito-det"${st.activo ? " open" : ""}>
<summary><span class="hito-titulo"><span class="hid">Hito ${e(n)}</span> <span class="hnombre">${e(h.nombre)}</span>${m ? ` <span class="marca">${e(m.tipo)}</span>` : ""}</span><span class="insignia e-${e(st.clave)}">${e(h.planeado && st.clave === "pendiente" && hechasH === 0 ? "Planeado" : st.texto)}</span><span class="hito-avance"><span class="hpct">${p}%</span> <span class="hcuenta">hecho · ${hechasH} de ${act.length} ${act.length === 1 ? "fase hecha" : "fases hechas"}</span></span>${barra(p, `Hecho del hito ${n}: ${p}%`)}</summary>
<div class="hito-cuerpo">
${h.objetivo ? `<p class="objetivo">${e(h.objetivo)}</p>` : ""}
<p class="meta">Depende de: ${textoDependencias(h)} · Fecha estimada: ${e(h.fecha_estimada || "Por definir")}${h.cancelado ? ` · Cancelado: ${e(h.motivo_cancelacion)}` : ""}</p>
<div class="fases">${fs.map(renderFase).join("")}</div>
</div>
</details></section>`;
}

const cancelados = todosLosHitos(plan).flatMap(h => lista(h.fases).filter(f => faseCancelada(plan, f)).map(f => ({ h, f })));
const hitosCancelados = todosLosHitos(plan).filter(h => h.cancelado);

const bitacora = [...lista(avance.bitacora)].sort((a, b) => Date.parse(b.fecha) - Date.parse(a.fecha));
const cambiosOrd = [...lista(cambios.cambios)].sort((a, b) => Date.parse(b.fecha) - Date.parse(a.fecha));

function textoCambio(v) {
  if (v === null || v === undefined) return "—";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

const espera = lista(proyecto.espera_de);
const horas = proyecto.horas_aviso_desactualizado ?? 48;
const bloqueadas = activas.filter(f => !info.get(f.id).hecha && info.get(f.id).estadoMostrado === "bloqueada");

let num = 0;
const htmlHitos = hitosOrden.map(h => renderHito(h, h.cancelado ? "–" : ++num)).join("\n");
const esperaItems = espera.map(x => `<li>${e(typeof x === "string" ? x : x.texto)}${x && x.hito ? ` <a href="#${e(x.hito)}">(${e(x.hito)})</a>` : ""}</li>`).join("");
const tituloEspera = proyecto.titulo_espera || "Qué espera de la persona responsable";

const compararVersiones = (a, b) => {
  const x = a.version.slice(1).split(".").map(Number), y = b.version.slice(1).split(".").map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return y[i] - x[i];
  return 0;
};
const parchesOrd = [...parches].sort(compararVersiones);

function renderParche(p, i) {
  const caps = [...lista(capturasRevisadas.get(p))];
  let fasesHtml = "";
  if (p.hito) {
    const h = todosLosHitos(plan).find(x => x.id === p.hito);
    const ligados = validacionesDeHito(plan, validaciones, p.hito) || [];
    for (const l of ligados) {
      const f = h.fases.find(x => x.id === l.fase);
      const inf = info.get(f.id);
      if (!inf || !inf.hecha) {
        console.error("La hoja de ruta NO se generó. El parche " + p.version + " depende de " + f.id + ", que no está validada.");
        process.exit(1);
      }
      caps.push(...lista(capturasRevisadas.get(l.registro)));
    }
    fasesHtml = '<p><a href="#' + e(p.hito) + '">Ver el Hito ' + e(p.hito.slice(1)) + '</a>: ' + ligados.map(l => '<a href="#' + e(l.fase) + '">' + e(l.fase) + '</a>').join(", ") + '. Cada fase tiene su propia validación firmada.</p>';
  }
  const pr = p.prueba_e2e;
  const galeria = '<div class="capturas">' + caps.map(c => '<figure class="captura"><a href="' + e(c.publico) + '" target="_blank" rel="noopener"><img src="' + e(c.publico) + '" alt="' + e(c.descripcion) + '" loading="lazy" decoding="async"' + (c.ancho && c.alto ? ' width="' + e(c.ancho) + '" height="' + e(c.alto) + '"' : '') + '></a><figcaption>' + e(c.descripcion) + '<span class="fecha"> · ' + e(formatearFecha(c.fecha, zona, etq)) + ' · commit ' + e(String(c.commit || "").slice(0, 7)) + ' · toca la imagen para ampliarla</span></figcaption></figure>').join("") + '</div>';
  return '<section class="hito parche" id="' + e(idParche(p.version)) + '"><details class="hito-det"' + (i === 0 ? " open" : "") + '>' +
    '<summary><span class="hito-titulo"><span class="hid">' + e(p.version) + '</span> <span class="hnombre">' + e(p.titulo) + '</span></span><span class="insignia e-hecha">Firmado</span><span class="hito-avance">' + e(p.tipo) + ' · ' + e(formatearFecha(p.fecha, zona, etq)) + '</span></summary>' +
    '<div class="hito-cuerpo"><p class="objetivo">' + e(p.descripcion) + '</p>' + fasesHtml +
    '<h4>Commits</h4><ol class="commits-parche">' + p.commits.map(c => {
      const repositorio = proyecto.repositorio;
      const etiqueta = esTexto(repositorio) && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/.test(repositorio) && /^[0-9a-f]{7,64}$/.test(c.id)
        ? '<a href="' + e(repositorio.replace(/\/$/, "") + "/commit/" + c.id) + '" target="_blank" rel="noopener"><code title="' + e(c.id) + '">' + e(c.id.slice(0, 7)) + '</code></a>'
        : '<code>' + e(c.id) + '</code>';
      return '<li>' + etiqueta + ' — ' + e(c.descripcion) + '</li>';
    }).join("") + '</ol>' +
    '<div class="sello val-ok"><h4>Verificación de ' + e(p.firmante) + '</h4><p><strong>Validado</strong> · ' + e(formatearFecha(p.fecha, zona, etq)) + '</p>' +
    '<dl class="datos"><dt>Qué se probó</dt><dd>' + e(pr.que_se_probo) + '</dd><dt>Resultado</dt><dd>' + e(pr.resultado) + '</dd><dt>Commit probado</dt><dd>' + e(pr.commit) + '</dd>' +
    '<dt>Firma Ed25519</dt><dd><code>' + e(p.firma) + '</code></dd></dl></div>' +
    '<h4>Capturas</h4>' + galeria +
    '</div></details></section>';
}
const htmlParches = parchesOrd.length
  ? '<section class="parches" id="parches" aria-labelledby="t-parches"><h2 id="t-parches">Parches menores</h2><p class="leyenda">Correcciones, errores y ajustes, del más reciente al más antiguo. Cada parche está firmado con Ed25519; el conteo de avance solo incluye las fases de los hitos.</p>' + parchesOrd.map(renderParche).join("\n") + '</section>'
  : "";

const htmlIdeas = ideas.length
  ? '<section class="ideas" id="ideas" aria-labelledby="t-ideas"><h2 id="t-ideas">Ideas por diseñar</h2><p class="leyenda">Notas de referencia sin alcance definido. No son hitos y no cuentan en el avance.</p>' +
    ideas.map(i => '<section class="hito idea" id="' + e(i.id) + '"><div class="idea-cuerpo"><div class="idea-cabeza"><strong>' + e(i.titulo) + '</strong><span class="insignia e-pendiente">' + e(i.estado) + '</span></div><p class="objetivo">' + e(i.descripcion) + '</p></div></section>').join("") +
    '</section>'
  : "";

const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="color-scheme" content="light dark">
<title>${e(proyecto.nombre)}</title>
<link rel="icon" href="data:,">
<link rel="stylesheet" href="estilos.css">
</head>
<body>
<a class="saltar" href="#contenido">Saltar al contenido</a>
<header class="cabecera">
<h1>${e(proyecto.nombre)}</h1>
<p class="actualizado">Última actualización: <time id="ultima" datetime="${e(ultima || "")}">${e(ultima ? formatearFecha(ultima, zona, etq) : "Sin actualizaciones")}</time></p>
<p id="aviso-viejo" class="aviso" role="status" hidden>Esta hoja lleva más de ${e(horas)} horas sin actualizarse.</p>
</header>
<main id="contenido">
<section class="resumen" aria-label="Avance global">
<div class="avance">
<div class="avance-fila"><h2>Avance global</h2><p class="cifra">${pct}% <span>hecho</span></p></div>
${barra(pct, `Avance global: ${pct}% hecho`)}
<p class="secundario">${hechas} de ${total} fases hechas, marcadas por ${e(validador)} después de verificarlas.${porVerificar ? ` ${porVerificar === 1 ? "1 fase lista" : `${porVerificar} fases listas`} para verificar.` : ""}</p>
</div>
${bloqueadas.length ? `<div class="bloqueado"><h2>Bloqueado</h2><ul class="lista-corta">${bloqueadas.map(f => `<li><a href="#${e(f.id)}">${e(f.id)} · ${e(f.nombre)}</a>: ${e(info.get(f.id).a.bloqueo)}</li>`).join("")}</ul></div>` : ""}
${espera.length ? `<details class="espera"><summary>${e(tituloEspera)} <span class="cuenta">(${espera.length})</span></summary><ul class="lista-corta">${esperaItems}</ul></details>` : ""}
</section>

${htmlParches}

<section class="hitos" aria-labelledby="t-hitos">
<h2 id="t-hitos" class="sr">Hitos</h2>
<p class="leyenda">Hecho = fases marcadas por ${e(validador)} entre el total. Toca un hito para abrir o cerrar sus fases.</p>
${htmlHitos || '<p class="vacio">Todavía no hay hitos.</p>'}
</section>

${htmlIdeas}

${cancelados.length || hitosCancelados.length ? `<details class="bloque"><summary>Cancelados (${cancelados.length + hitosCancelados.length})</summary>
<ul class="lista-corta">${hitosCancelados.map(h => `<li>Hito ${e(h.id)} · ${e(h.nombre)}: ${e(h.motivo_cancelacion)}</li>`).join("")}${cancelados.map(({ f }) => `<li><a href="#${e(f.id)}">${e(f.id)} · ${e(f.nombre)}</a>: ${e(f.motivo_cancelacion || "El hito fue cancelado")}</li>`).join("")}</ul></details>` : ""}

<details class="bloque" aria-labelledby="t-cambios">
<summary id="t-cambios">Cambios al plan (${cambiosOrd.length})</summary>
${cambiosOrd.length ? `<ol class="bitacora">${cambiosOrd.map(c => `<li><p class="fecha">${e(formatearFecha(c.fecha, zona, etq))} · pidió: ${e(c.quien)}</p><p><strong>${e(c.resumen || c.accion)}</strong></p>${lista(c.detalle).length ? `<ul>${lista(c.detalle).map(d => `<li>${e(d.campo)}: <span class="antes">${e(textoCambio(d.antes))}</span> → <span class="despues">${e(textoCambio(d.despues))}</span></li>`).join("")}</ul>` : ""}<p class="nota">Motivo: ${e(c.motivo)}</p></li>`).join("")}</ol>` : '<p class="vacio">Sin cambios al plan.</p>'}
</details>

<details class="bloque" aria-labelledby="t-bitacora">
<summary id="t-bitacora">Bitácora de avance (${bitacora.length})</summary>
${bitacora.length ? `<ol class="bitacora">${bitacora.map(b => `<li><p class="fecha">${e(formatearFecha(b.fecha, zona, etq))}${b.autor ? ` · ${e(b.autor)}` : ""}${b.fase ? ` · <a href="#${e(b.fase)}">${e(b.fase)}</a>` : ""}</p><p>${e(b.texto)}</p></li>`).join("")}</ol>` : '<p class="vacio">Sin movimientos de avance todavía.</p>'}
</details>
</main>
<footer><p>${e(proyecto.pie || `Avance registrado por ${reporta}; verificación de ${validador}. Una fase solo cuenta como hecha cuando ${validador} la verifica.`)}</p></footer>
<script src="app.js" data-horas="${e(horas)}"></script>
</body>
</html>
`;

fs.rmSync(SALIDA, { recursive: true, force: true });
fs.mkdirSync(SALIDA, { recursive: true });
fs.writeFileSync(path.join(SALIDA, "index.html"), html);
for (const n of ["estilos.css", "app.js"]) fs.copyFileSync(path.join(RAIZ, "sitio", n), path.join(SALIDA, n));
if (capturasPublicar.size) {
  fs.mkdirSync(path.join(SALIDA, "capturas"), { recursive: true });
  for (const [origen, destino] of capturasPublicar) fs.copyFileSync(origen, path.join(SALIDA, "capturas", destino));
}
fs.writeFileSync(path.join(SALIDA, "robots.txt"), "User-agent: *\nDisallow: /\n");
fs.writeFileSync(path.join(SALIDA, "_headers"), "/*\n  X-Robots-Tag: noindex, nofollow\n");
console.log(`Hoja de ruta generada en ${path.relative(process.cwd(), SALIDA) || SALIDA}: ${hechas} de ${total} fases hechas (${pct}%), ${porVerificar} lista(s) para verificar.`);
for (const a of avisos) console.log("Aviso: " + a);
