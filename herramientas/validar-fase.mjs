#!/usr/bin/env node
// Firma la verificación de una fase. Solo lo usa quien verifica.
// «validada» marca la fase como hecha y exige al menos una captura de evidencia con descripción
// y el resumen de la prueba de principio a fin. «rechazada» exige motivo; la captura es opcional.
// La clave privada se lee de la ruta indicada y nunca se imprime ni se copia.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { RESULTADOS, leerJson, escribirJson, raizPorDefecto, ahoraEnZona, todasLasFases, faseCancelada, hashAvance, hashDefinicion, contenidoFirmado, fechaConZona } from "./comun.mjs";
import { CARPETA_CAPTURAS, carpetaCapturas, revisarImagen, sha256Bytes } from "./imagen.mjs";

const AYUDA = `Uso:
  node herramientas/validar-fase.mjs --fase H1-F1 --resultado validada \\
    --captura ruta/captura.png --captura-descripcion "Qué muestra la captura" \\
    --probado 'Qué se probó de principio a fin' --resultado-prueba 'Qué resultado dio' \\
    --commit-probado 'id del commit probado' [--fecha-prueba 2026-12-25T10:00:00-06:00] \\
    [--motivo "..."] --clave <ruta de la clave privada>

  node herramientas/validar-fase.mjs --fase H1-F1 --resultado rechazada --motivo "Qué falta" \\
    [--captura ruta.png --captura-descripcion "..."] --clave <ruta>

Para varias capturas repite --captura y --captura-descripcion, en el mismo orden.
Las capturas se revisan (PNG, JPEG o WebP; tamaño y medidas), se les quitan los metadatos y se
guardan en datos/capturas/ con un nombre seguro por fase. La firma cubre el sha256 de cada captura.

La clave también puede venir en la variable HOJA_RUTA_CLAVE_PRIVADA.
Opciones: --raiz <carpeta>, --fecha <ISO con zona>, --firmante "nombre".
`;

// Argumentos con opciones repetibles.
const argv = process.argv.slice(2);
const args = { _: [] };
const capturasPedidas = [];
const descripciones = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a.startsWith("--")) {
    const k = a.slice(2);
    const sig = argv[i + 1];
    const val = (sig === undefined || sig.startsWith("--")) ? true : sig;
    if (val !== true) i++;
    if (k === "captura") capturasPedidas.push(val);
    else if (k === "captura-descripcion") descripciones.push(val);
    else args[k] = val;
  } else args._.push(a);
}
if (args.ayuda) { console.log(AYUDA); process.exit(0); }
const fallar = (m) => { console.error("No se firmó: " + m); process.exit(1); };
const RAIZ = path.resolve(typeof args.raiz === "string" ? args.raiz : raizPorDefecto(import.meta.url));
const R = (n) => path.join(RAIZ, "datos", n);
const texto = (x) => typeof x === "string" && x.trim() !== "";

const rutaClave = typeof args.clave === "string" ? args.clave : (typeof args._[0] === "string" ? args._[0] : process.env.HOJA_RUTA_CLAVE_PRIVADA);
if (!rutaClave) fallar("indica la clave privada con --clave <ruta> o con la variable HOJA_RUTA_CLAVE_PRIVADA.");
if (path.resolve(rutaClave).startsWith(RAIZ + path.sep)) fallar("la clave privada no debe estar dentro de la carpeta del sitio.");
let privada;
try {
  const st = fs.statSync(rutaClave);
  if ((st.mode & 0o077) !== 0) fallar("la clave privada tiene permisos abiertos. Usa chmod 600 sobre ella.");
  privada = crypto.createPrivateKey(fs.readFileSync(rutaClave, "utf8"));
} catch (x) { if (x?.code) fallar("no se pudo leer la clave privada indicada."); throw x; }
if (privada.asymmetricKeyType !== "ed25519") fallar("la clave privada no es Ed25519.");

let proyecto, plan, avance, validaciones;
try { proyecto = leerJson(R("proyecto.json")); plan = leerJson(R("ruta.json")); avance = leerJson(R("avance.json")); validaciones = fs.existsSync(R("validaciones.json")) ? leerJson(R("validaciones.json")) : { validaciones: [] }; } catch (x) { fallar(x.message); }
validaciones.validaciones ||= [];

const id = String(args.fase ?? "");
const f = todasLasFases(plan).find(x => x.id === id);
if (!f) fallar(`la fase ${id || "(sin --fase)"} no existe.`);
if (faseCancelada(plan, f)) fallar(`la fase ${id} está cancelada.`);
const resultado = args.resultado;
if (!RESULTADOS.includes(resultado)) fallar("--resultado debe ser validada o rechazada.");
if (resultado === "rechazada" && !texto(args.motivo)) fallar("para rechazar falta --motivo con lo que falta o lo que no funcionó.");
if (avance.fases?.[id]?.estado === "terminada") fallar(`${id} tiene el estado retirado 'terminada» en datos/avance.json. Cámbialo a por_verificar antes de firmar.`);

// Resumen de la prueba de principio a fin.
const fecha = typeof args.fecha === "string" ? args.fecha : ahoraEnZona(proyecto.zona_horaria || "UTC");
if (!fechaConZona(fecha)) fallar("la fecha debe llevar zona horaria.");
let prueba = null;
const hayPrueba = ["probado", "resultado-prueba", "commit-probado", "fecha-prueba"].some(k => args[k] !== undefined);
if (resultado === "validada" || hayPrueba) {
  if (!texto(args.probado)) fallar("falta --probado 'Qué se probó de principio a fin'.");
  if (!texto(args["resultado-prueba"])) fallar("falta --resultado-prueba 'Qué resultado dio la prueba'.");
  if (!texto(args["commit-probado"])) fallar("falta --commit-probado 'id del commit probado'.");
  const fp = typeof args["fecha-prueba"] === "string" ? args["fecha-prueba"] : fecha;
  if (!fechaConZona(fp)) fallar("--fecha-prueba debe llevar zona horaria.");
  prueba = { que_se_probo: args.probado.trim(), resultado: args["resultado-prueba"].trim(), commit: args["commit-probado"].trim(), fecha: fp };
}
if (resultado === "validada" && !capturasPedidas.length) fallar("para marcar una fase como hecha hace falta al menos una captura de evidencia: --captura <imagen> --captura-descripcion «Qué muestra».");
if (capturasPedidas.length !== descripciones.length) fallar("cada --captura necesita su --captura-descripcion, en el mismo orden.");
if (capturasPedidas.some(c => c === true)) fallar("--captura necesita la ruta de la imagen.");
if (descripciones.some(d => !texto(d))) fallar("cada captura necesita una descripción que diga qué muestra.");

// Revisar y limpiar las imágenes antes de escribir nada.
const carpeta = carpetaCapturas(RAIZ);
const existentes = fs.existsSync(carpeta) ? fs.readdirSync(carpeta) : [];
let siguiente = 1 + Math.max(0, ...existentes.map(n => { const m = n.match(new RegExp(`^${id}-(\\d+)\\.`)); return m ? Number(m[1]) : 0; }));
for (const v of validaciones.validaciones) for (const c of (Array.isArray(v.capturas) ? v.capturas : [])) {
  const m = typeof c?.archivo === "string" && c.archivo.match(new RegExp(`^${CARPETA_CAPTURAS}/${id}-(\\d+)\\.`));
  if (m) siguiente = Math.max(siguiente, Number(m[1]) + 1);
}
const preparadas = [];
for (let i = 0; i < capturasPedidas.length; i++) {
  const origen = path.resolve(String(capturasPedidas[i]));
  let buf;
  try { buf = fs.readFileSync(origen); } catch { fallar(`no se pudo leer la captura ${capturasPedidas[i]}.`); }
  const r = revisarImagen(buf, { limpiar: true });
  if (!r.ok) fallar(`la captura ${path.basename(origen)} no sirve: ${r.error}`);
  const nombre = `${id}-${siguiente++}.${r.extension}`;
  preparadas.push({
    nombre, datos: r.limpio, quitados: r.quitados,
    registro: { archivo: `${CARPETA_CAPTURAS}/${nombre}`, descripcion: String(descripciones[i]).trim(), fecha, commit: prueba ? prueba.commit : (texto(args["commit-probado"]) ? args["commit-probado"].trim() : ""), sha256: sha256Bytes(r.limpio), ancho: r.ancho, alto: r.alto }
  });
}

// La clave privada debe corresponder a la clave pública del repositorio.
const rutaPub = proyecto.clave_publica ? path.join(RAIZ, proyecto.clave_publica) : path.join(RAIZ, "datos", "validador_ed25519.pub");
if (fs.existsSync(rutaPub)) {
  const pubRepo = crypto.createPublicKey(fs.readFileSync(rutaPub, "utf8")).export({ type: "spki", format: "der" });
  const pubClave = crypto.createPublicKey(privada).export({ type: "spki", format: "der" });
  if (!pubRepo.equals(pubClave)) fallar("la clave privada no corresponde a la clave pública del repositorio.");
} else {
  fs.writeFileSync(rutaPub, crypto.createPublicKey(privada).export({ type: "spki", format: "pem" }));
  console.log(`Se creó la clave pública ${path.relative(RAIZ, rutaPub)}.`);
}

if (preparadas.length) fs.mkdirSync(carpeta, { recursive: true });
for (const p of preparadas) fs.writeFileSync(path.join(carpeta, p.nombre), p.datos, { flag: "wx" });

const motivo = texto(args.motivo) ? args.motivo.trim() : (prueba ? prueba.resultado : "");
const v = {
  version_firma: 2,
  fase: id, resultado, motivo, fecha,
  firmante: typeof args.firmante === "string" ? args.firmante : (proyecto.validador || "validador"),
  avance_sha256: hashAvance(avance, id),
  definicion_sha256: hashDefinicion(f),
  capturas: preparadas.map(p => p.registro),
  prueba_e2e: prueba
};
v.firma = crypto.sign(null, Buffer.from(contenidoFirmado(v), "utf8"), privada).toString("base64");
validaciones.validaciones.push(v);
escribirJson(R("validaciones.json"), validaciones);
console.log(`${id}: ${resultado === "validada" ? "hecha" : "rechazada; vuelve a en curso"} (${v.firmante}), firmado.`);
for (const p of preparadas) console.log(`  captura datos/${CARPETA_CAPTURAS}/${p.nombre}${p.quitados.length ? " (se quitaron metadatos)" : ""}`);
console.log("Guarda en git datos/validaciones.json y datos/capturas/. Ejecuta node herramientas/construir.mjs para comprobar.");
