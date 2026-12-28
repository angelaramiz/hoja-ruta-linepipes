// Capturas de evidencia: lectura, revisión y limpieza de imágenes PNG, JPEG y WebP sin dependencias.
// Se usa al firmar una validación (validar-fase.mjs) y al construir la página (construir.mjs).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const CARPETA_CAPTURAS = "capturas"; // dentro de datos/
export const LIMITE_BYTES = 3 * 1024 * 1024;      // 3 MB por captura
export const LIMITE_LADO = 8000;                  // píxeles por lado
export const LIMITE_PIXELES = 40 * 1000 * 1000;   // 40 megapíxeles
export const MIN_LADO = 16;

export function sha256Bytes(buf) { return crypto.createHash("sha256").update(buf).digest("hex"); }

const crcTabla = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = crcTabla[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

class ImagenInvalida extends Error {}
const malo = (m) => { throw new ImagenInvalida(m); };

function revisarMedidas(ancho, alto) {
  if (!ancho || !alto) malo("la imagen no tiene medidas válidas.");
  if (ancho < MIN_LADO || alto < MIN_LADO) malo(`la imagen es demasiado pequeña (${ancho}x${alto}); mínimo ${MIN_LADO} píxeles por lado.`);
  if (ancho > LIMITE_LADO || alto > LIMITE_LADO) malo(`la imagen mide ${ancho}x${alto}; el máximo es ${LIMITE_LADO} píxeles por lado.`);
  if (ancho * alto > LIMITE_PIXELES) malo(`la imagen tiene demasiados píxeles (${ancho}x${alto}).`);
}

// ---------- PNG ----------
const PNG_FIRMA = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_CONSERVAR = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "cHRM", "gAMA", "iCCP", "sBIT", "sRGB", "bKGD", "hIST", "sPLT", "pHYs"]);
function png(buf, limpiar) {
  let pos = 8, ancho = 0, alto = 0, vistos = 0, idat = false, fin = false;
  const partes = [PNG_FIRMA];
  const quitados = [];
  while (pos < buf.length) {
    if (pos + 12 > buf.length) malo("el PNG está cortado.");
    const largo = buf.readUInt32BE(pos);
    const tipo = buf.toString("latin1", pos + 4, pos + 8);
    if (!/^[A-Za-z]{4}$/.test(tipo)) malo("el PNG tiene un bloque con nombre inválido.");
    if (pos + 12 + largo > buf.length) malo("el PNG está cortado.");
    const crc = buf.readUInt32BE(pos + 8 + largo);
    if (crc32(buf.subarray(pos + 4, pos + 8 + largo)) !== crc) malo(`el PNG está dañado (revisión de integridad del bloque ${tipo}).`);
    if (vistos === 0) {
      if (tipo !== "IHDR" || largo !== 13) malo("el PNG no empieza con su cabecera.");
      ancho = buf.readUInt32BE(pos + 8); alto = buf.readUInt32BE(pos + 12);
    } else if (tipo === "IHDR") malo("el PNG tiene dos cabeceras.");
    if (tipo === "IDAT") idat = true;
    if (tipo === "acTL") malo("no se aceptan PNG animados; usa una captura fija.");
    const conservar = PNG_CONSERVAR.has(tipo);
    if (!conservar) {
      const critico = tipo[0] === tipo[0].toUpperCase();
      if (critico) malo(`el PNG tiene un bloque desconocido (${tipo}).`);
      quitados.push(tipo);
    }
    if (conservar || !limpiar) partes.push(buf.subarray(pos, pos + 12 + largo));
    vistos++;
    pos += 12 + largo;
    if (tipo === "IEND") { fin = true; break; }
  }
  if (!fin) malo("el PNG no termina bien.");
  if (pos !== buf.length) malo("el PNG trae datos después del final.");
  if (!idat) malo("el PNG no tiene imagen.");
  revisarMedidas(ancho, alto);
  return { tipo: "png", extension: "png", ancho, alto, limpio: Buffer.concat(partes), quitados };
}

// ---------- JPEG ----------
const JPEG_CONSERVAR_APP = new Set([0xe0, 0xe2, 0xee]); // JFIF, perfil de color ICC, Adobe
function jpeg(buf, limpiar) {
  let pos = 2, ancho = 0, alto = 0, vistoSof = false;
  const partes = [buf.subarray(0, 2)];
  const quitados = [];
  while (pos < buf.length) {
    if (buf[pos] !== 0xff) malo("el JPEG está dañado.");
    while (pos < buf.length && buf[pos] === 0xff) pos++;
    if (pos >= buf.length) malo("el JPEG está cortado.");
    const m = buf[pos];
    const inicioMarcador = pos - 1;
    pos++;
    if (m === 0xd9) malo("el JPEG termina antes de tener imagen.");
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { partes.push(buf.subarray(inicioMarcador, pos)); continue; }
    if (pos + 2 > buf.length) malo("el JPEG está cortado.");
    const largo = buf.readUInt16BE(pos);
    if (largo < 2 || pos + largo > buf.length) malo("el JPEG está cortado.");
    const finSeg = pos + largo;
    const esSof = m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;
    if (esSof) {
      if (largo < 8) malo("el JPEG tiene una cabecera corta.");
      alto = buf.readUInt16BE(pos + 3); ancho = buf.readUInt16BE(pos + 5);
      vistoSof = true;
    }
    if (m === 0xda) { // inicio de los datos comprimidos: copiar hasta el final
      if (!vistoSof) malo("el JPEG no tiene cabecera de imagen.");
      partes.push(buf.subarray(inicioMarcador, finSeg));
      // recorrer datos hasta EOI, saltando marcadores de reinicio y 0xFF00
      let p = finSeg;
      while (p < buf.length) {
        if (buf[p] === 0xff) {
          const n = buf[p + 1];
          if (n === 0xd9) break;
        }
        p++;
      }
      // buscar EOI real
      let eoi = -1;
      for (let q = finSeg; q + 1 < buf.length; q++) {
        if (buf[q] !== 0xff) continue;
        let r = q + 1;
        while (r < buf.length && buf[r] === 0xff) r++;
        const mm = buf[r];
        if (mm === 0x00 || (mm >= 0xd0 && mm <= 0xd7)) { q = r; continue; }
        if (mm === 0xd9) { eoi = r + 1; break; }
        // otro marcador dentro (JPEG progresivo con varios scans)
        if (r + 2 > buf.length) break;
        const l2 = buf.readUInt16BE(r + 1);
        q = r + l2 - 1;
      }
      if (eoi < 0) malo("el JPEG no termina bien.");
      partes.push(buf.subarray(finSeg, eoi));
      if (eoi !== buf.length) malo("el JPEG trae datos después del final.");
      revisarMedidas(ancho, alto);
      return { tipo: "jpeg", extension: "jpg", ancho, alto, limpio: Buffer.concat(partes), quitados };
    }
    let conservar = true;
    if (m >= 0xe0 && m <= 0xef) {
      conservar = JPEG_CONSERVAR_APP.has(m);
      if (m === 0xe2 && buf.toString("latin1", pos + 2, pos + 14) !== "ICC_PROFILE" + String.fromCharCode(0)) conservar = false;
      if (!conservar) quitados.push("APP" + (m - 0xe0));
    } else if (m === 0xfe) { conservar = false; quitados.push("COM"); }
    if (conservar || !limpiar) partes.push(buf.subarray(inicioMarcador, finSeg));
    pos = finSeg;
  }
  malo("el JPEG no tiene imagen completa.");
}

// ---------- WebP ----------
function webp(buf, limpiar) {
  if (buf.length < 20) malo("el WebP está cortado.");
  const tam = buf.readUInt32LE(4);
  if (tam + 8 !== buf.length) malo("el WebP tiene un tamaño declarado que no coincide.");
  let pos = 12, ancho = 0, alto = 0, imagen = false, vp8x = null;
  const trozos = [];
  const quitados = [];
  while (pos + 8 <= buf.length) {
    const tipo = buf.toString("latin1", pos, pos + 4);
    const largo = buf.readUInt32LE(pos + 4);
    const datos = pos + 8;
    if (datos + largo > buf.length) malo("el WebP está cortado.");
    const relleno = largo & 1;
    const bruto = buf.subarray(pos, Math.min(buf.length, datos + largo + relleno));
    if (tipo === "VP8X") {
      if (largo < 10) malo("el WebP extendido tiene cabecera corta.");
      if (buf[datos] & 0x02) malo("no se aceptan WebP animados; usa una captura fija.");
      ancho = 1 + buf.readUIntLE(datos + 4, 3); alto = 1 + buf.readUIntLE(datos + 7, 3);
      vp8x = trozos.length;
      trozos.push({ tipo, bruto: Buffer.from(bruto), conservar: true });
    } else if (tipo === "VP8 ") {
      if (largo < 10) malo("el WebP tiene cabecera corta.");
      if (!vp8x && vp8x !== 0) { ancho = buf.readUInt16LE(datos + 6) & 0x3fff; alto = buf.readUInt16LE(datos + 8) & 0x3fff; }
      imagen = true; trozos.push({ tipo, bruto, conservar: true });
    } else if (tipo === "VP8L") {
      if (largo < 5 || buf[datos] !== 0x2f) malo("el WebP sin pérdida tiene cabecera inválida.");
      const b = buf.readUInt32LE(datos + 1);
      if (vp8x === null) { ancho = (b & 0x3fff) + 1; alto = ((b >> 14) & 0x3fff) + 1; }
      imagen = true; trozos.push({ tipo, bruto, conservar: true });
    } else if (tipo === "EXIF" || tipo === "XMP ") {
      quitados.push(tipo.trim()); trozos.push({ tipo, bruto, conservar: false });
    } else if (["ALPH", "ICCP"].includes(tipo)) {
      trozos.push({ tipo, bruto, conservar: true });
    } else if (tipo === "ANIM" || tipo === "ANMF") {
      malo("no se aceptan WebP animados; usa una captura fija.");
    } else {
      quitados.push(tipo.trim() || "?"); trozos.push({ tipo, bruto, conservar: false });
    }
    pos = datos + largo + relleno;
  }
  if (pos !== buf.length) malo("el WebP está cortado.");
  if (!imagen) malo("el WebP no tiene imagen.");
  revisarMedidas(ancho, alto);
  const cuerpo = [];
  for (const t of trozos) {
    if (!t.conservar && limpiar) continue;
    let b = t.bruto;
    if (t.tipo === "VP8X" && limpiar) { b = Buffer.from(b); b[8] = b[8] & ~0x08 & ~0x04; } // quitar banderas EXIF y XMP
    cuerpo.push(b);
  }
  const datos = Buffer.concat([Buffer.from("WEBP", "latin1"), ...cuerpo]);
  const cab = Buffer.alloc(8);
  cab.write("RIFF", 0, "latin1"); cab.writeUInt32LE(datos.length, 4);
  return { tipo: "webp", extension: "webp", ancho, alto, limpio: Buffer.concat([cab, datos]), quitados };
}

export function detectarTipo(buf) {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(PNG_FIRMA)) return "png";
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpeg";
  if (buf.length >= 12 && buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP") return "webp";
  return null;
}

// Revisa una imagen. Con limpiar=true devuelve la versión sin metadatos.
// Devuelve { ok, error?, tipo, extension, ancho, alto, limpio, quitados, teniaMetadatos }.
export function revisarImagen(buf, { limpiar = true } = {}) {
  try {
    if (!Buffer.isBuffer(buf)) buf = Buffer.from(buf);
    if (buf.length > LIMITE_BYTES) malo(`pesa ${(buf.length / 1048576).toFixed(1)} MB; el máximo es ${LIMITE_BYTES / 1048576} MB.`);
    const tipo = detectarTipo(buf);
    if (!tipo) malo("no es una imagen PNG, JPEG ni WebP.");
    const r = tipo === "png" ? png(buf, limpiar) : tipo === "jpeg" ? jpeg(buf, limpiar) : webp(buf, limpiar);
    if (r.limpio.length > LIMITE_BYTES) malo("pesa demasiado.");
    return { ok: true, ...r, teniaMetadatos: r.quitados.length > 0 };
  } catch (x) {
    if (x instanceof ImagenInvalida) return { ok: false, error: x.message };
    return { ok: false, error: "no se pudo leer la imagen (" + (x?.message || "error") + ")." };
  }
}

// Revisa una imagen ya guardada: debe ser válida y no tener metadatos.
export function revisarImagenGuardada(buf) {
  const r = revisarImagen(buf, { limpiar: false });
  if (!r.ok) return r;
  if (r.teniaMetadatos) return { ok: false, error: `todavía tiene metadatos (${[...new Set(r.quitados)].join(", ")}). Vuelve a agregarla con validar-fase.mjs, que los quita.` };
  return r;
}

// Nombre de archivo permitido: capturas/<fase>-<n>.<png|jpg|webp>, sin rutas.
export function rutaCapturaSegura(archivo, faseId) {
  if (typeof archivo !== "string") return false;
  const re = new RegExp(`^${CARPETA_CAPTURAS}/${faseId.replace(/[^A-Za-z0-9-]/g, "")}-(?:[1-9]\\d{0,2})\\.(?:png|jpg|webp)$`);
  return re.test(archivo);
}

export function carpetaCapturas(raiz) { return path.join(raiz, "datos", CARPETA_CAPTURAS); }
