// Utilidades compartidas del motor de hoja de ruta. Sin dependencias externas.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

// Estados que puede registrar quien reporta. «terminada» ya no existe: una fase solo queda
// «hecha» cuando quien verifica la marca con una validación firmada.
export const ESTADOS = ["pendiente", "en_curso", "en_auditoria", "por_verificar", "bloqueada"];
export const ESTADO_RETIRADO = "terminada";
export const RESULTADOS = ["validada", "rechazada"];

export function leerJson(ruta) {
  let txt;
  try { txt = fs.readFileSync(ruta, "utf8"); }
  catch { throw new Error(`No se pudo leer ${ruta}. Revisa que el archivo exista.`); }
  try { return JSON.parse(txt); }
  catch (e) { throw new Error(`${path.basename(ruta)} no es JSON válido: ${e.message}. Revisa comas, comillas y llaves.`); }
}

export function escribirJson(ruta, obj) {
  const tmp = ruta + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + "\n");
  fs.renameSync(tmp, ruta);
}

// JSON canónico: llaves ordenadas, sin espacios. Base de hashes y firmas.
export function canonico(v) {
  if (v === null || typeof v !== "object") return JSON.stringify(v === undefined ? null : v);
  if (Array.isArray(v)) return "[" + v.map(canonico).join(",") + "]";
  const ks = Object.keys(v).filter(k => v[k] !== undefined).sort();
  return "{" + ks.map(k => JSON.stringify(k) + ":" + canonico(v[k])).join(",") + "}";
}

export function sha256(texto) {
  return crypto.createHash("sha256").update(texto, "utf8").digest("hex");
}

export function escaparHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// Fecha ISO con zona horaria explícita (Z o ±HH:MM).
export function fechaConZona(s) {
  if (typeof s !== "string") return false;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:\d{2})$/.test(s)) return false;
  return !Number.isNaN(Date.parse(s));
}

export function ahoraEnZona(zona) {
  const d = new Date();
  const partes = new Intl.DateTimeFormat("en-CA", { timeZone: zona, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZoneName: "longOffset" }).formatToParts(d);
  const p = Object.fromEntries(partes.map(x => [x.type, x.value]));
  let off = (p.timeZoneName || "GMT").replace("GMT", "") || "+00:00";
  if (/^[+-]\d{2}$/.test(off)) off += ":00";
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}${off}`;
}

export function formatearFecha(iso, zona, etiqueta) {
  if (!iso || Number.isNaN(Date.parse(iso))) return "Sin fecha";
  const f = new Intl.DateTimeFormat("es-MX", { timeZone: zona, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
  return etiqueta ? `${f} (${etiqueta})` : f;
}

// ---------- Plan ----------
export function todosLosHitos(plan) { return Array.isArray(plan?.hitos) ? plan.hitos : []; }
export function todasLasFases(plan) { return todosLosHitos(plan).flatMap(h => Array.isArray(h.fases) ? h.fases : []); }

export function hitoDeFase(plan, faseId) {
  return todosLosHitos(plan).find(h => (h.fases || []).some(f => f.id === faseId)) || null;
}

export function faseCancelada(plan, fase) {
  const h = hitoDeFase(plan, fase.id);
  return Boolean(fase.cancelada) || Boolean(h && h.cancelado);
}

export function fasesActivas(plan) {
  return todasLasFases(plan).filter(f => !faseCancelada(plan, f));
}

export function criteriosActivos(fase) {
  return (fase.criterios || []).filter(c => !c.cancelado);
}

export function porOrden(a, b) {
  return (a.orden ?? 0) - (b.orden ?? 0) || String(a.id).localeCompare(String(b.id), "es", { numeric: true });
}

// Definición de la fase que cubre la firma: nombre, objetivo (logro), responsable y criterios.
// No incluye el orden, así que mover una fase no invalida su validación.
export function definicionFase(fase) {
  return {
    id: fase.id,
    nombre: fase.nombre ?? "",
    logro: fase.logro ?? "",
    responsable: fase.responsable ?? "",
    depende_de: [...(fase.depende_de || [])].sort(),
    criterios: (fase.criterios || []).map(c => ({ id: c.id, texto: c.texto ?? "", cancelado: Boolean(c.cancelado) })).sort((a, b) => a.id.localeCompare(b.id, "es", { numeric: true })),
    cancelada: Boolean(fase.cancelada)
  };
}

export function hashDefinicion(fase) { return sha256(canonico(definicionFase(fase))); }

export function avanceVacio(faseId) {
  return { estado: "pendiente", criterios_cumplidos: [], nota: "", evidencia: {}, fecha: null, bloqueo: null, _vacio: true, fase: faseId };
}

export function avanceDeFase(avance, faseId) {
  const a = avance?.fases?.[faseId];
  if (!a) return { estado: "pendiente", criterios_cumplidos: [], nota: "", evidencia: {}, fecha: null, bloqueo: null };
  return a;
}

export function hashAvance(avance, faseId) {
  const a = avance?.fases?.[faseId] ?? null;
  return sha256(canonico(a));
}

// Contenido que se firma. La versión 2 (validaciones nuevas) incluye además las capturas de
// evidencia (archivo, descripción, fecha, commit y sha256 de la imagen) y el resumen de la
// prueba de principio a fin. La versión 1 se conserva solo para comprobar firmas antiguas.
export function contenidoFirmado(v) {
  const base = {
    version_firma: v.version_firma ?? 1,
    fase: v.fase,
    resultado: v.resultado,
    motivo: v.motivo ?? "",
    fecha: v.fecha,
    firmante: v.firmante ?? "",
    avance_sha256: v.avance_sha256,
    definicion_sha256: v.definicion_sha256
  };
  if ((v.version_firma ?? 1) >= 2) {
    base.capturas = (Array.isArray(v.capturas) ? v.capturas : []).map(c => ({
      archivo: c?.archivo ?? "", descripcion: c?.descripcion ?? "", fecha: c?.fecha ?? "", commit: c?.commit ?? "", sha256: c?.sha256 ?? ""
    }));
    const p = v.prueba_e2e;
    base.prueba_e2e = p && typeof p === "object" ? { que_se_probo: p.que_se_probo ?? "", resultado: p.resultado ?? "", commit: p.commit ?? "", fecha: p.fecha ?? "" } : null;
  }
  return canonico(base);
}

export function cargarClavePublica(ruta) {
  const pem = fs.readFileSync(ruta, "utf8");
  const k = crypto.createPublicKey(pem);
  if (k.asymmetricKeyType !== "ed25519") throw new Error("La clave pública no es Ed25519.");
  return k;
}

export function verificarFirma(clavePublica, v) {
  try {
    if (typeof v.firma !== "string" || !v.firma) return false;
    return crypto.verify(null, Buffer.from(contenidoFirmado(v), "utf8"), clavePublica, Buffer.from(v.firma, "base64"));
  } catch { return false; }
}

export function tieneEvidencia(ev) {
  if (!ev || typeof ev !== "object") return false;
  return ["rama", "commit", "dictamen", "pruebas"].some(k => typeof ev[k] === "string" && ev[k].trim() !== "");
}

// Estado de la validación de una fase: sin_validar | validada | rechazada | cambio_despues | firma_invalida
export function estadoValidacion(plan, avance, validaciones, clavePublica, fase) {
  const lista = (validaciones?.validaciones || []).filter(v => v.fase === fase.id);
  if (!lista.length) return { estado: "sin_validar", registro: null };
  const ultima = lista[lista.length - 1];
  if (!clavePublica || !verificarFirma(clavePublica, ultima)) return { estado: "firma_invalida", registro: ultima };
  const cambioAvance = ultima.avance_sha256 !== hashAvance(avance, fase.id);
  const cambioDef = ultima.definicion_sha256 !== hashDefinicion(fase);
  if (cambioAvance || cambioDef) return { estado: "cambio_despues", registro: ultima, cambioAvance, cambioDef };
  return { estado: ultima.resultado, registro: ultima };
}

export function argumentos(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const k = a.slice(2);
      const sig = argv[i + 1];
      if (sig === undefined || sig.startsWith("--")) out[k] = true;
      else { out[k] = sig; i++; }
    } else out._.push(a);
  }
  return out;
}

export function raizPorDefecto(metaUrl) {
  return path.resolve(path.dirname(new URL(metaUrl).pathname), "..");
}
