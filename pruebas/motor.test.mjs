import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { spawnSync } from "node:child_process";

const MOTOR = path.resolve(new URL("..", import.meta.url).pathname);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "hoja-ruta-"));

function correr(dir, script, args = [], env = {}) {
  const r = spawnSync(process.execPath, [path.join(dir, "herramientas", script), ...args], { cwd: dir, encoding: "utf8", env: { ...process.env, ...env } });
  return { code: r.status, out: (r.stdout || "") + (r.stderr || "") };
}
const leer = (dir, n) => JSON.parse(fs.readFileSync(path.join(dir, "datos", n), "utf8"));
const guardar = (dir, n, o) => fs.writeFileSync(path.join(dir, "datos", n), JSON.stringify(o, null, 2));

// Proyecto de ejemplo distinto y vacío, creado desde cero con iniciar.mjs
function proyectoNuevo() {
  const base = tmp();
  const dir = path.join(base, "proyecto");
  fs.cpSync(MOTOR, dir, { recursive: true, filter: (s) => !/(^|\/)(\.git|public|node_modules)$/.test(s) && !/(^|\/)datos\/capturas$/.test(s) });
  const clave = path.join(base, "claves", "validador.pem");
  const r = correr(dir, "iniciar.mjs", ["--nombre", "Portal de proveedores", "--validador", "Revisora", "--reporta", "Equipo", "--clave-privada", clave, "--forzar"]);
  assert.equal(r.code, 0, r.out);
  return { dir, clave, base };
}

function conFaseLista() {
  const p = proyectoNuevo();
  let r = correr(p.dir, "plan.mjs", ["hito-agregar", "--nombre", "Alta de proveedores", "--quien", "Dueña", "--motivo", "Inicio"]);
  assert.equal(r.code, 0, r.out);
  r = correr(p.dir, "plan.mjs", ["fase-agregar", "--hito", "H1", "--nombre", "Formulario de alta", "--logro", "Un proveedor se registra solo.", "--responsable", "Equipo", "--criterio", "El formulario guarda los datos.", "--criterio", "Se avisa si falta un dato.", "--quien", "Dueña", "--motivo", "Inicio"]);
  assert.equal(r.code, 0, r.out);
  r = correr(p.dir, "avance.mjs", ["--fase", "H1-F1", "--estado", "por_verificar", "--cumplido", "H1-F1-C1,H1-F1-C2", "--pruebas", "Pruebas del formulario en verde", "--nota", "Listo"]);
  assert.equal(r.code, 0, r.out);
  return p;
}


// Imagen PNG sencilla generada en la prueba (sin dependencias).
function pngMinimo(ancho = 64, alto = 48, texto = null) {
  const crcTabla = [];
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTabla[n] = c >>> 0; }
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTabla[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const trozo = (tipo, datos) => { const t = Buffer.from(tipo, "latin1"); const l = Buffer.alloc(4); l.writeUInt32BE(datos.length); const cc = Buffer.alloc(4); cc.writeUInt32BE(crc(Buffer.concat([t, datos]))); return Buffer.concat([l, t, datos, cc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(ancho, 0); ihdr.writeUInt32BE(alto, 4); ihdr[8] = 8; ihdr[9] = 2;
  const filas = [];
  for (let y = 0; y < alto; y++) { filas.push(Buffer.from([0])); const fila = Buffer.alloc(ancho * 3); for (let x = 0; x < ancho * 3; x++) fila[x] = (x * 7 + y * 3) % 256; filas.push(fila); }
  const partes = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), trozo("IHDR", ihdr)];
  if (texto) partes.push(trozo("tEXt", Buffer.from("Comment" + String.fromCharCode(0) + texto, "latin1")));
  partes.push(trozo("IDAT", zlib.deflateSync(Buffer.concat(filas))), trozo("IEND", Buffer.alloc(0)));
  return Buffer.concat(partes);
}
const IMG = path.join(tmp(), "evidencia.png");
fs.writeFileSync(IMG, pngMinimo(80, 60, "metadato de prueba"));
const E2E = ["--probado", "Se llenó el formulario de principio a fin y se envió.", "--resultado-prueba", "El proveedor quedó registrado y el aviso apareció al faltar un dato.", "--commit-probado", "abc1234"];
function marcarHecha(p, fase = "H1-F1", extra = []) {
  return correr(p.dir, "validar-fase.mjs", ["--fase", fase, "--resultado", "validada", "--captura", IMG, "--captura-descripcion", "Formulario enviado con el proveedor registrado", ...E2E, "--clave", p.clave, ...extra]);
}

test("proyecto de ejemplo distinto y vacío arranca desde cero", () => {
  const { dir } = proyectoNuevo();
  const plan = leer(dir, "ruta.json");
  assert.deepEqual(plan.hitos, []);
  assert.equal(leer(dir, "proyecto.json").nombre, "Portal de proveedores");
  const r = correr(dir, "construir.mjs");
  assert.equal(r.code, 0, r.out);
  const html = fs.readFileSync(path.join(dir, "public", "index.html"), "utf8");
  assert.match(html, /Portal de proveedores/);
  assert.match(html, /Todavía no hay hitos/);
  assert.doesNotMatch(html, /CFDI|dev_auditor|Aqua/);
  assert.ok(fs.existsSync(path.join(dir, "public", "robots.txt")));
});

test("caso válido: fase terminada y validada cuenta en el avance", () => {
  const p = conFaseLista();
  let r = correr(p.dir, "construir.mjs");
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /0 de 1 fases hechas/);
  r = marcarHecha(p);
  assert.equal(r.code, 0, r.out);
  r = correr(p.dir, "construir.mjs");
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /1 de 1 fases hechas \(100%\)/);
  assert.match(fs.readFileSync(path.join(p.dir, "public", "index.html"), "utf8"), /Hecha: Revisora la verificó de principio a fin/);
});

test("la clave privada queda fuera del proyecto y con permisos 600", () => {
  const p = proyectoNuevo();
  assert.ok(!path.resolve(p.clave).startsWith(path.resolve(p.dir)));
  assert.equal(fs.statSync(p.clave).mode & 0o777, 0o600);
  const dentro = correr(p.dir, "validar-fase.mjs", ["--fase", "H1-F1", "--resultado", "rechazada", "--motivo", "x", "--clave", path.join(p.dir, "datos", "k.pem")]);
  assert.notEqual(dentro.code, 0);
});

test("quien reporta no puede poner terminada, y si aparece en avance.json la construcción falla", () => {
  const p = conFaseLista();
  const r0 = correr(p.dir, "avance.mjs", ["--fase", "H1-F1", "--estado", "terminada"]);
  assert.notEqual(r0.code, 0);
  assert.match(r0.out, /ya no puede poner una fase como «terminada»/);
  assert.match(r0.out, /por_verificar/);
  assert.equal(leer(p.dir, "avance.json").fases["H1-F1"].estado, "por_verificar");
  const rc = correr(p.dir, "avance.mjs", ["--fase", "H1-F1", "--captura", IMG, "--captura-descripcion", "x"]);
  assert.notEqual(rc.code, 0);
  assert.match(rc.out, /capturas de evidencia no se registran aquí/);
  const a = leer(p.dir, "avance.json");
  a.fases["H1-F1"].estado = "terminada";
  guardar(p.dir, "avance.json", a);
  const r = correr(p.dir, "construir.mjs");
  assert.notEqual(r.code, 0);
  assert.match(r.out, /estado "terminada", que ya no se usa/);
});

test("los criterios que reporta quien reporta no marcan la fase como hecha", () => {
  const p = conFaseLista();
  const r = correr(p.dir, "construir.mjs");
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /0 de 1 fases hechas/);
  const html = fs.readFileSync(path.join(p.dir, "public", "index.html"), "utf8");
  assert.match(html, /Equipo reporta 2 de 2 criterios; está lista para que Revisora la verifique\./);
  assert.match(html, /No hecha · Lista para verificar/);
});

test("firma alterada falla", () => {
  const p = conFaseLista();
  assert.equal(marcarHecha(p).code, 0);
  const v = leer(p.dir, "validaciones.json");
  v.validaciones[0].motivo = "Otro motivo";
  guardar(p.dir, "validaciones.json", v);
  const r = correr(p.dir, "construir.mjs");
  assert.notEqual(r.code, 0);
  assert.match(r.out, /firma .* no es válida/);
});

test("avance cambiado tras validar: deja de contar y avisa", () => {
  const p = conFaseLista();
  marcarHecha(p);
  const r0 = correr(p.dir, "avance.mjs", ["--fase", "H1-F1", "--nota", "Nota corregida después"]);
  assert.equal(r0.code, 0, r0.out);
  const r = correr(p.dir, "construir.mjs");
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /0 de 1 fases hechas/);
  assert.match(fs.readFileSync(path.join(p.dir, "public", "index.html"), "utf8"), /Cambió después de verificarse/);
});

test("especificación cambiada tras validar: deja de contar; cambiar solo el orden no", () => {
  const p = conFaseLista();
  correr(p.dir, "plan.mjs", ["fase-agregar", "--hito", "H1", "--nombre", "Otra", "--logro", "Otra cosa.", "--responsable", "Equipo", "--criterio", "Algo.", "--quien", "Dueña", "--motivo", "Inicio"]);
  marcarHecha(p);
  let r = correr(p.dir, "plan.mjs", ["mover", "--id", "H1-F1", "--posicion", "2", "--quien", "Dueña", "--motivo", "Orden"]);
  assert.equal(r.code, 0, r.out);
  r = correr(p.dir, "construir.mjs");
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /1 de 2 fases hechas/);
  r = correr(p.dir, "plan.mjs", ["criterio-editar", "--id", "H1-F1-C1", "--texto", "El formulario guarda y confirma los datos.", "--quien", "Dueña", "--motivo", "Nueva especificación"]);
  assert.equal(r.code, 0, r.out);
  r = correr(p.dir, "construir.mjs");
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /0 de 2 fases hechas/);
  assert.match(fs.readFileSync(path.join(p.dir, "public", "index.html"), "utf8"), /Cambió después de verificarse/);
});

test("añadir un criterio a una fase hecha la deja sin contar hasta verificarla otra vez", () => {
  const p = conFaseLista();
  assert.equal(marcarHecha(p).code, 0);
  assert.match(correr(p.dir, "construir.mjs").out, /1 de 1 fases hechas/);
  const r = correr(p.dir, "plan.mjs", ["criterio-agregar", "--fase", "H1-F1", "--texto", "Funciona en el celular.", "--quien", "Dueña", "--motivo", "Faltaba"]);
  assert.equal(r.code, 0, r.out);
  const plan = leer(p.dir, "ruta.json");
  assert.equal(plan.hitos[0].fases[0].criterios[2].id, "H1-F1-C3");
  const c = correr(p.dir, "construir.mjs");
  assert.equal(c.code, 0, c.out);
  assert.match(c.out, /0 de 1 fases hechas/);
  assert.match(fs.readFileSync(path.join(p.dir, "public", "index.html"), "utf8"), /Cambió después de verificarse/);
});

test("id inexistente falla", () => {
  const p = conFaseLista();
  const a = leer(p.dir, "avance.json");
  a.fases["H9-F9"] = { estado: "pendiente" };
  guardar(p.dir, "avance.json", a);
  let r = correr(p.dir, "construir.mjs");
  assert.notEqual(r.code, 0);
  assert.match(r.out, /H9-F9 no existe/);
  r = correr(p.dir, "plan.mjs", ["fase-editar", "--id", "H1-F1", "--depende", "H4-F4", "--quien", "x", "--motivo", "y"]);
  assert.notEqual(r.code, 0);
  r = correr(p.dir, "avance.mjs", ["--fase", "H7-F1", "--estado", "en_curso"]);
  assert.notEqual(r.code, 0);
});

test("dependencia circular falla", () => {
  const p = conFaseLista();
  correr(p.dir, "plan.mjs", ["fase-agregar", "--hito", "H1", "--nombre", "Segunda", "--logro", "Algo.", "--responsable", "Equipo", "--criterio", "Algo.", "--depende", "H1-F1", "--quien", "x", "--motivo", "y"]);
  const plan = leer(p.dir, "ruta.json");
  plan.hitos[0].fases[0].depende_de = ["H1-F2"];
  guardar(p.dir, "ruta.json", plan);
  const r = correr(p.dir, "construir.mjs");
  assert.notEqual(r.code, 0);
  assert.match(r.out, /dependencia circular/);
});

test("HTML en notas se escapa", () => {
  const p = conFaseLista();
  const carga = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
  const r0 = correr(p.dir, "avance.mjs", ["--fase", "H1-F1", "--nota", carga, "--bitacora", carga]);
  assert.equal(r0.code, 0, r0.out);
  correr(p.dir, "plan.mjs", ["hito-editar", "--id", "H1", "--nombre", carga, "--quien", "x", "--motivo", carga]);
  assert.equal(correr(p.dir, "construir.mjs").code, 0);
  const html = fs.readFileSync(path.join(p.dir, "public", "index.html"), "utf8");
  assert.ok(!html.includes("<script>alert(2)</script>"));
  assert.ok(!html.includes("<img src=x"));
  assert.ok(html.includes("&lt;script&gt;alert(2)&lt;/script&gt;"));
});

test("cancelar no borra, sale del total, y los ids no se reutilizan", () => {
  const p = conFaseLista();
  correr(p.dir, "plan.mjs", ["fase-agregar", "--hito", "H1", "--nombre", "Segunda", "--logro", "Algo.", "--responsable", "Equipo", "--criterio", "Algo.", "--quien", "x", "--motivo", "y"]);
  let r = correr(p.dir, "plan.mjs", ["cancelar", "--id", "H1-F2", "--quien", "Dueña", "--motivo", "Ya no hace falta"]);
  assert.equal(r.code, 0, r.out);
  r = correr(p.dir, "plan.mjs", ["fase-agregar", "--hito", "H1", "--nombre", "Tercera", "--logro", "Algo.", "--responsable", "Equipo", "--criterio", "Algo.", "--quien", "x", "--motivo", "y"]);
  assert.equal(r.code, 0, r.out);
  const ids = leer(p.dir, "ruta.json").hitos[0].fases.map(f => f.id);
  assert.deepEqual(ids, ["H1-F1", "H1-F2", "H1-F3"]);
  assert.equal(leer(p.dir, "ruta.json").hitos[0].fases[1].cancelada, true);
  r = correr(p.dir, "construir.mjs");
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /de 2 fases hechas/);
  const html = fs.readFileSync(path.join(p.dir, "public", "index.html"), "utf8");
  assert.match(html, /Cancelados \(1\)/);
  const cambios = leer(p.dir, "cambios.json").cambios;
  const c = cambios.find(x => x.accion === "cancelar");
  assert.equal(c.quien, "Dueña");
  assert.equal(c.motivo, "Ya no hace falta");
  r = correr(p.dir, "plan.mjs", ["reabrir", "--id", "H1-F2", "--quien", "Dueña", "--motivo", "Sí hace falta"]);
  assert.equal(r.code, 0, r.out);
  assert.match(correr(p.dir, "construir.mjs").out, /de 3 fases hechas/);
  r = correr(p.dir, "plan.mjs", ["cancelar", "--id", "H1-F3"]);
  assert.notEqual(r.code, 0, "cancelar sin quién ni motivo debe fallar");
});

test("términos prohibidos del proyecto impiden generar", () => {
  const p = conFaseLista();
  const pr = leer(p.dir, "proyecto.json");
  pr.terminos_prohibidos = [{ texto: "palabra prohibida", motivo: "prueba" }];
  guardar(p.dir, "proyecto.json", pr);
  correr(p.dir, "avance.mjs", ["--fase", "H1-F1", "--nota", "Esto trae una Palabra Prohibida"]);
  const r = correr(p.dir, "construir.mjs");
  assert.notEqual(r.code, 0);
  assert.match(r.out, /no se puede publicar/);
});

test("el paquete de este proyecto se genera y no trae términos prohibidos", () => {
  const salida = path.join(tmp(), "public");
  const r = correr(MOTOR, "construir.mjs", ["--salida", salida]);
  assert.equal(r.code, 0, r.out);
  const prohibidos = [["correo", "de", "prueba", "@"].join("-"), ["BEGIN", "PRIVATE", "KEY"].join(" ")];
  const archivos = [];
  const rec = (d) => { for (const n of fs.readdirSync(d)) { const f = path.join(d, n); if (fs.statSync(f).isDirectory()) { if (n !== ".git" && n !== "public") rec(f); } else archivos.push(f); } };
  rec(MOTOR);
  for (const f of [...archivos, ...fs.readdirSync(salida).map(n => path.join(salida, n))]) {
    if (f.endsWith(".pub") || fs.statSync(f).isDirectory() || /\.(png|jpe?g|webp)$/i.test(f)) continue;
    const txt = fs.readFileSync(f, "utf8").toLowerCase();
    for (const t of prohibidos) assert.ok(!txt.includes(t.toLowerCase()), `${path.relative(MOTOR, f)} contiene un término prohibido`);
    assert.ok(!/BEGIN [A-Z ]*PRIVATE KEY/.test(fs.readFileSync(f, "utf8")), `${f} contiene una clave privada`);
  }
  const html = fs.readFileSync(path.join(salida, "index.html"), "utf8");
  assert.match(html, /noindex/);
});

// ---------- reparto de roles, tarjetas y capturas de evidencia ----------
const htmlDe = (dir) => fs.readFileSync(path.join(dir, "public", "index.html"), "utf8");
const estadoHitos = (html) => Object.fromEntries([...html.matchAll(/<section class="hito[^"]*" id="(H\d+)"[^>]*>\s*<details class="hito-det"( open)?>/g)].map(m => [m[1], Boolean(m[2])]));

test("no se puede marcar hecha sin captura ni sin resumen de la prueba de principio a fin", () => {
  const p = conFaseLista();
  let r = correr(p.dir, "validar-fase.mjs", ["--fase", "H1-F1", "--resultado", "validada", ...E2E, "--clave", p.clave]);
  assert.notEqual(r.code, 0);
  assert.match(r.out, /al menos una captura de evidencia/);
  r = correr(p.dir, "validar-fase.mjs", ["--fase", "H1-F1", "--resultado", "validada", "--captura", IMG, "--captura-descripcion", "Formulario", "--clave", p.clave]);
  assert.notEqual(r.code, 0);
  assert.match(r.out, /falta --probado/);
  r = correr(p.dir, "validar-fase.mjs", ["--fase", "H1-F1", "--resultado", "validada", "--captura", IMG, ...E2E, "--clave", p.clave]);
  assert.notEqual(r.code, 0);
  assert.match(r.out, /captura-descripcion/);
  assert.equal(leer(p.dir, "validaciones.json").validaciones.length, 0);
  assert.ok(!fs.existsSync(path.join(p.dir, "datos", "capturas")));
});

test("la captura se guarda sin metadatos, con nombre por fase, y se publica con la página", () => {
  const p = conFaseLista();
  const r = marcarHecha(p);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /se quitaron metadatos/);
  const guardada = fs.readFileSync(path.join(p.dir, "datos", "capturas", "H1-F1-1.png"));
  assert.ok(!guardada.includes(Buffer.from("metadato de prueba")));
  const v = leer(p.dir, "validaciones.json").validaciones[0];
  assert.equal(v.version_firma, 2);
  assert.equal(v.capturas[0].archivo, "capturas/H1-F1-1.png");
  assert.equal(v.capturas[0].sha256, crypto.createHash("sha256").update(guardada).digest("hex"));
  assert.equal(v.capturas[0].commit, "abc1234");
  assert.ok(!("capturas" in leer(p.dir, "avance.json").fases["H1-F1"]));
  const c = correr(p.dir, "construir.mjs");
  assert.equal(c.code, 0, c.out);
  assert.ok(fs.existsSync(path.join(p.dir, "public", "capturas", "H1-F1-1.png")));
  const html = htmlDe(p.dir);
  assert.match(html, /<img src="capturas\/H1-F1-1\.png" alt="Formulario enviado con el proveedor registrado" loading="lazy"/);
  assert.match(html, /Qué se probó/);
  assert.match(html, /abc1234/);
});

test("cambiar, quitar o sacar de la carpeta una captura hace fallar la construcción", () => {
  const p = conFaseLista();
  assert.equal(marcarHecha(p).code, 0);
  const ruta = path.join(p.dir, "datos", "capturas", "H1-F1-1.png");
  const original = fs.readFileSync(ruta);
  fs.writeFileSync(ruta, pngMinimo(90, 60));
  let r = correr(p.dir, "construir.mjs");
  assert.notEqual(r.code, 0);
  assert.match(r.out, /cambió después de firmarse/);
  fs.writeFileSync(ruta, original);
  assert.equal(correr(p.dir, "construir.mjs").code, 0);
  fs.rmSync(ruta);
  r = correr(p.dir, "construir.mjs");
  assert.notEqual(r.code, 0);
  assert.match(r.out, /falta el archivo/);
  fs.writeFileSync(ruta, original);
  const v = leer(p.dir, "validaciones.json");
  v.validaciones[0].capturas[0].archivo = "capturas/../proyecto.json";
  guardar(p.dir, "validaciones.json", v);
  r = correr(p.dir, "construir.mjs");
  assert.notEqual(r.code, 0);
  assert.match(r.out, /fuera de datos\/capturas|firma .* no es válida/);
});

test("cambiar la descripción o el resumen firmados invalida la firma", () => {
  const p = conFaseLista();
  assert.equal(marcarHecha(p).code, 0);
  const v = leer(p.dir, "validaciones.json");
  v.validaciones[0].capturas[0].descripcion = "Otra descripción";
  guardar(p.dir, "validaciones.json", v);
  const r = correr(p.dir, "construir.mjs");
  assert.notEqual(r.code, 0);
  assert.match(r.out, /firma .* no es válida/);
});

test("una validación hecha a mano sin captura o sin resumen no pasa la construcción", () => {
  const p = conFaseLista();
  assert.equal(marcarHecha(p).code, 0);
  const v = leer(p.dir, "validaciones.json");
  v.validaciones[0].capturas = [];
  guardar(p.dir, "validaciones.json", v);
  let r = correr(p.dir, "construir.mjs");
  assert.notEqual(r.code, 0);
  assert.match(r.out, /sin captura de evidencia/);
});

test("solo se aceptan PNG, JPEG o WebP de verdad y dentro de los límites", () => {
  const p = conFaseLista();
  const falso = path.join(tmp(), "falso.png");
  fs.writeFileSync(falso, "esto no es una imagen");
  let r = correr(p.dir, "validar-fase.mjs", ["--fase", "H1-F1", "--resultado", "validada", "--captura", falso, "--captura-descripcion", "x", ...E2E, "--clave", p.clave]);
  assert.notEqual(r.code, 0);
  assert.match(r.out, /no es una imagen PNG, JPEG ni WebP/);
  const chica = path.join(tmp(), "chica.png");
  fs.writeFileSync(chica, pngMinimo(8, 8));
  r = correr(p.dir, "validar-fase.mjs", ["--fase", "H1-F1", "--resultado", "validada", "--captura", chica, "--captura-descripcion", "x", ...E2E, "--clave", p.clave]);
  assert.notEqual(r.code, 0);
  assert.match(r.out, /demasiado pequeña/);
  const grande = path.join(tmp(), "grande.png");
  fs.writeFileSync(grande, pngMinimo(9000, 20));
  r = correr(p.dir, "validar-fase.mjs", ["--fase", "H1-F1", "--resultado", "validada", "--captura", grande, "--captura-descripcion", "x", ...E2E, "--clave", p.clave]);
  assert.notEqual(r.code, 0);
  assert.match(r.out, /el máximo es/);
  assert.equal(leer(p.dir, "validaciones.json").validaciones.length, 0);
});

test("rechazar exige motivo, devuelve la fase a en curso en la página y la captura es opcional", () => {
  const p = conFaseLista();
  let r = correr(p.dir, "validar-fase.mjs", ["--fase", "H1-F1", "--resultado", "rechazada", "--clave", p.clave]);
  assert.notEqual(r.code, 0);
  assert.match(r.out, /falta --motivo/);
  r = correr(p.dir, "validar-fase.mjs", ["--fase", "H1-F1", "--resultado", "rechazada", "--motivo", "El aviso no aparece cuando falta un dato.", "--clave", p.clave]);
  assert.equal(r.code, 0, r.out);
  r = correr(p.dir, "construir.mjs");
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /0 de 1 fases hechas/);
  const html = htmlDe(p.dir);
  assert.match(html, /No hecha · devuelta a en curso/);
  assert.match(html, /El aviso no aparece cuando falta un dato\./);
  assert.equal(estadoHitos(html).H1, true);
});

test("tarjetas: el hito activo abre con sus fases; pendiente o hecho queda retraído; sin índices", () => {
  const p = conFaseLista();
  for (const [nombre, estado] of [["Segundo", null], ["Tercero", null]]) {
    correr(p.dir, "plan.mjs", ["hito-agregar", "--nombre", nombre, "--quien", "Dueña", "--motivo", "Inicio"]);
  }
  correr(p.dir, "plan.mjs", ["fase-agregar", "--hito", "H2", "--nombre", "Pendiente", "--logro", "Algo.", "--responsable", "Equipo", "--criterio", "Algo.", "--quien", "x", "--motivo", "y"]);
  correr(p.dir, "plan.mjs", ["fase-agregar", "--hito", "H3", "--nombre", "Hecha", "--logro", "Algo.", "--responsable", "Equipo", "--criterio", "Algo.", "--quien", "x", "--motivo", "y"]);
  assert.equal(marcarHecha(p, "H3-F1").code, 0);
  let r = correr(p.dir, "construir.mjs");
  assert.equal(r.code, 0, r.out);
  let html = htmlDe(p.dir);
  assert.deepEqual(estadoHitos(html), { H1: true, H2: false, H3: false });
  assert.doesNotMatch(html, /En qué vamos|Qué sigue|<select/);
  assert.doesNotMatch(html, /Bloqueado/);
  assert.match(html, /<details class="bloque"[^>]*>\s*<summary id="t-bitacora">/);
  assert.match(html, /100%<\/span> <span class="hcuenta">hecho · 1 de 1 fase hecha/);
  assert.match(r.out, /1 de 3 fases hechas \(33%\)/);
  correr(p.dir, "avance.mjs", ["--fase", "H2-F1", "--estado", "bloqueada", "--bloqueo", "Falta una decisión."]);
  r = correr(p.dir, "construir.mjs");
  html = htmlDe(p.dir);
  assert.equal(estadoHitos(html).H2, true);
  assert.match(html, /<h2>Bloqueado<\/h2>/);
});

test("el porcentaje se redondea hacia abajo y nunca llega a 100 si falta una fase", () => {
  const p = conFaseLista();
  for (let i = 0; i < 2; i++) correr(p.dir, "plan.mjs", ["fase-agregar", "--hito", "H1", "--nombre", "Otra", "--logro", "Algo.", "--responsable", "Equipo", "--criterio", "Algo.", "--quien", "x", "--motivo", "y"]);
  assert.equal(marcarHecha(p, "H1-F1").code, 0);
  assert.equal(marcarHecha(p, "H1-F2").code, 0);
  const r = correr(p.dir, "construir.mjs");
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /2 de 3 fases hechas \(66%\)/);
});

test("los datos de avance actuales del proyecto se construyen sin capturas", () => {
  const salida = path.join(tmp(), "public");
  const r = correr(MOTOR, "construir.mjs", ["--salida", salida]);
  assert.equal(r.code, 0, r.out);
});
