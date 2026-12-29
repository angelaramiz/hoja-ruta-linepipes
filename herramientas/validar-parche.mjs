#!/usr/bin/env node
// Firma los parches menores de datos/parches.json con la misma clave Ed25519 del validador.
// La firma cubre todo el contenido del parche: versión, descripción, commits, pruebas y capturas.
//
// Uso:
//   node herramientas/validar-parche.mjs --datos borrador.json --clave /ruta/fuera/del/proyecto/validador_ed25519.pem
//
// El borrador es un objeto JSON:
// { "version": "v1.2.5", "titulo": "...", "tipo": "Corrección", "descripcion": "...",
//   "commit": "commit probado", "commits": [{ "id": "...", "descripcion": "..." }],
//   "que_se_probo": "...", "resultado": "...",
//   "capturas": [{ "ruta": "/ruta/captura.png", "descripcion": "..." }],
//   "hito": "H7"   (opcional: hito ya validado cuyas capturas respaldan el parche) }
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { leerJson, escribirJson, raizPorDefecto, ahoraEnZona, argumentos, canonico, sha256, cargarClavePublica, todosLosHitos } from "./comun.mjs";
import { CARPETA_CAPTURAS, carpetaCapturas, revisarImagen, rutaCapturaSegura, sha256Bytes } from "./imagen.mjs";

const texto = (s) => typeof s === "string" && s.trim() !== "";
export const idParche = (version) => "P" + String(version).replace(/^v/, "").replace(/\./g, "-");

export function contenidoParche(p) {
  const { firma, ...resto } = p;
  return canonico({ tipo_registro: "parche", ...resto });
}

export function verificarParche(clavePublica, p) {
  try {
    return crypto.verify(null, Buffer.from(contenidoParche(p), "utf8"), clavePublica, Buffer.from(p.firma, "base64"));
  } catch { return false; }
}

export function validacionesDeHito(plan, validaciones, hitoId) {
  const h = todosLosHitos(plan).find(x => x.id === hitoId);
  if (!h) return null;
  return (h.fases || []).filter(f => !f.cancelada).map(f => {
    const lista = (validaciones?.validaciones || []).filter(v => v.fase === f.id);
    const v = lista[lista.length - 1];
    return { fase: f.id, validacion_sha256: v ? sha256(canonico(v)) : "", registro: v || null };
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const args = argumentos(process.argv.slice(2));
  const fallar = (m) => { console.error("No se firmó: " + m); process.exit(1); };
  if (args.ayuda || !texto(args.datos)) {
    console.log("Uso: node herramientas/validar-parche.mjs --datos borrador.json --clave /ruta/fuera/del/proyecto/validador_ed25519.pem [--raiz carpeta]. El formato del borrador está al inicio de este archivo.");
    process.exit(args.ayuda ? 0 : 1);
  }
  const RAIZ = path.resolve(typeof args.raiz === "string" ? args.raiz : raizPorDefecto(import.meta.url));
  const R = (n) => path.join(RAIZ, "datos", n);
  const rutaClave = typeof args.clave === "string" ? args.clave : process.env.HOJA_RUTA_CLAVE_PRIVADA;
  if (!rutaClave) fallar("falta la clave privada (--clave o HOJA_RUTA_CLAVE_PRIVADA).");
  if (path.resolve(rutaClave).startsWith(RAIZ + path.sep)) fallar("la clave privada no debe estar dentro de la carpeta del sitio.");
  let privada;
  try {
    if ((fs.statSync(rutaClave).mode & 0o077) !== 0) fallar("la clave privada tiene permisos abiertos. Usa chmod 600 sobre ella.");
    privada = crypto.createPrivateKey(fs.readFileSync(rutaClave, "utf8"));
  } catch (x) { if (x?.code) fallar("no se pudo leer la clave privada indicada."); throw x; }
  if (privada.asymmetricKeyType !== "ed25519") fallar("la clave privada no es Ed25519.");
  const proyecto = leerJson(R("proyecto.json"));
  const rutaPub = path.join(RAIZ, proyecto.clave_publica || "datos/validador_ed25519.pub");
  const der = (k) => (k.type === "private" ? crypto.createPublicKey(k) : k).export({ type: "spki", format: "der" });
  if (!fs.existsSync(rutaPub) || !der(cargarClavePublica(rutaPub)).equals(der(privada))) fallar("la clave privada no corresponde a la clave pública del repositorio.");

  const b = leerJson(path.resolve(args.datos));
  const datos = fs.existsSync(R("parches.json")) ? leerJson(R("parches.json")) : { parches: [] };
  if (!/^v\d+\.\d+\.\d+$/.test(b.version ?? "")) fallar("la versión debe ser como v1.2.1.");
  if (datos.parches.some(p => p.version === b.version)) fallar("el parche " + b.version + " ya existe.");
  for (const k of ["titulo", "tipo", "descripcion", "commit", "que_se_probo", "resultado"]) if (!texto(b[k])) fallar('falta "' + k + '".');
  if (!Array.isArray(b.commits) || !b.commits.length || b.commits.some(c => !texto(c.id) || !texto(c.descripcion))) fallar("faltan los commits con su descripción.");

  const fecha = ahoraEnZona(proyecto.zona_horaria || "UTC");
  const plan = leerJson(R("ruta.json"));
  const validaciones = leerJson(R("validaciones.json"));
  const carpeta = carpetaCapturas(RAIZ);
  const existentes = fs.existsSync(carpeta) ? fs.readdirSync(carpeta) : [];
  const id = idParche(b.version);
  let n = 1 + Math.max(0, ...existentes.map(x => { const m = x.match(new RegExp("^" + id + "-(\\d+)\\.")); return m ? Number(m[1]) : 0; }));
  const preparadas = (b.capturas || []).map(c => {
    if (!texto(c.ruta) || !texto(c.descripcion)) fallar("cada captura necesita ruta y descripción.");
    let buf;
    try { buf = fs.readFileSync(path.resolve(c.ruta)); } catch { fallar("no se pudo leer la captura " + c.ruta + "."); }
    const r = revisarImagen(buf, { limpiar: true });
    if (!r.ok) fallar("la captura " + path.basename(c.ruta) + " no sirve: " + r.error);
    const nombre = id + "-" + (n++) + "." + r.extension;
    const archivo = CARPETA_CAPTURAS + "/" + nombre;
    if (!rutaCapturaSegura(archivo, id)) fallar("nombre de captura no permitido.");
    return { nombre, datos: r.limpio, registro: { archivo, descripcion: c.descripcion.trim(), fecha, commit: b.commit.trim(), sha256: sha256Bytes(r.limpio), ancho: r.ancho, alto: r.alto } };
  });
  let fases = [];
  if (b.hito !== undefined) {
    const lista = validacionesDeHito(plan, validaciones, b.hito);
    if (!lista || !lista.length || lista.some(x => !x.registro || x.registro.resultado !== "validada")) fallar("el hito " + b.hito + " no existe o tiene fases sin validar.");
    fases = lista.map(({ fase, validacion_sha256 }) => ({ fase, validacion_sha256 }));
  }
  if (!preparadas.length && !fases.length) fallar("hace falta al menos una captura de evidencia.");

  const p = {
    version: b.version, titulo: b.titulo.trim(), tipo: b.tipo.trim(), descripcion: b.descripcion.trim(),
    commit: b.commit.trim(),
    commits: b.commits.map(c => ({ id: c.id.trim(), descripcion: c.descripcion.trim() })),
    fecha, firmante: proyecto.validador,
    prueba_e2e: { que_se_probo: b.que_se_probo.trim(), resultado: b.resultado.trim(), commit: b.commit.trim(), fecha },
    capturas: preparadas.map(x => x.registro)
  };
  if (b.hito !== undefined) { p.hito = b.hito; p.fases = fases; }
  p.firma = crypto.sign(null, Buffer.from(contenidoParche(p), "utf8"), privada).toString("base64");
  if (preparadas.length) fs.mkdirSync(carpeta, { recursive: true });
  for (const x of preparadas) fs.writeFileSync(path.join(carpeta, x.nombre), x.datos, { flag: "wx" });
  datos.parches.push(p);
  escribirJson(R("parches.json"), datos);
  console.log(p.version + ": parche validado (" + p.firmante + "), firmado con " + preparadas.length + " captura(s)" + (p.hito ? " y las fases de " + p.hito : "") + ".");
}
