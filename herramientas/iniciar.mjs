#!/usr/bin/env node
// Prepara un proyecto nuevo desde cero: escribe datos/proyecto.json y deja vacíos el plan, el avance,
// las validaciones y los cambios. Crea el par de llaves del validador; la privada se guarda FUERA del proyecto.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { argumentos, raizPorDefecto, escribirJson, ahoraEnZona } from "./comun.mjs";

const AYUDA = `Uso: node herramientas/iniciar.mjs --nombre "Nombre del proyecto" --validador "Quién valida" --clave-privada <ruta fuera del proyecto> [opciones]

Opciones:
  --reporta "Quién registra el avance"     por omisión "el equipo"
  --zona America/Monterrey                 zona horaria
  --etiqueta "hora de Monterrey"
  --responsable "Nombre"                   título de «Qué espera de …»
  --descripcion "..."
  --forzar                                 reemplaza datos existentes (borra plan, avance, validaciones y cambios)
`;
const args = argumentos(process.argv.slice(2));
if (args.ayuda) { console.log(AYUDA); process.exit(0); }
const fallar = (m) => { console.error("No se inició: " + m); process.exit(1); };
const RAIZ = path.resolve(typeof args.raiz === "string" ? args.raiz : raizPorDefecto(import.meta.url));
if (typeof args.nombre !== "string") fallar("falta --nombre.");
if (typeof args.validador !== "string") fallar("falta --validador.");
if (typeof args["clave-privada"] !== "string") fallar("falta --clave-privada <ruta fuera del proyecto>.");
const clave = path.resolve(args["clave-privada"]);
if (clave.startsWith(RAIZ + path.sep)) fallar("la clave privada debe guardarse fuera de la carpeta del proyecto.");
const datos = path.join(RAIZ, "datos");
fs.mkdirSync(datos, { recursive: true });
if (fs.existsSync(path.join(datos, "ruta.json")) && !args.forzar) {
  const plan = JSON.parse(fs.readFileSync(path.join(datos, "ruta.json"), "utf8"));
  if ((plan.hitos || []).length) fallar("ya hay un plan en datos/ruta.json. Usa --forzar solo si quieres empezar de cero y perderlo.");
}
if (fs.existsSync(clave) && !args.forzar) fallar("ya existe un archivo en la ruta de la clave privada; no se sobrescribe.");

const zona = typeof args.zona === "string" ? args.zona : "America/Monterrey";
const proyecto = {
  nombre: args.nombre,
  descripcion: typeof args.descripcion === "string" ? args.descripcion : "Avance del proyecto dividido en hitos y fases.",
  validador: args.validador,
  reporta: typeof args.reporta === "string" ? args.reporta : "el equipo",
  zona_horaria: zona,
  etiqueta_zona: typeof args.etiqueta === "string" ? args.etiqueta : "",
  horas_aviso_desactualizado: 48,
  dias_marca_reciente: 7,
  clave_publica: "datos/validador_ed25519.pub",
  titulo_espera: typeof args.responsable === "string" ? `Qué espera de ${args.responsable}` : "Qué se espera de la persona responsable",
  espera_de: [],
  roles: [],
  terminos_prohibidos: [],
  patrones_prohibidos: [
    { patron: "[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}", motivo: "correo electrónico" },
    { patron: "BEGIN [A-Z ]*PRIVATE", motivo: "llave privada" }
  ],
  pie: ""
};
proyecto.pie = `Avance registrado por ${proyecto.reporta}; validación de ${proyecto.validador}. Una fase solo cuenta como hecha cuando ${proyecto.validador} la verifica de principio a fin.`;

const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
fs.mkdirSync(path.dirname(clave), { recursive: true, mode: 0o700 });
fs.writeFileSync(clave, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
fs.chmodSync(clave, 0o600);
fs.writeFileSync(path.join(datos, "validador_ed25519.pub"), publicKey.export({ type: "spki", format: "pem" }));
escribirJson(path.join(datos, "proyecto.json"), proyecto);
escribirJson(path.join(datos, "ruta.json"), { version: 1, siguientes: { hito: 1, fases: {}, criterios: {} }, hitos: [] });
escribirJson(path.join(datos, "avance.json"), { actualizado: ahoraEnZona(zona), fases: {}, bitacora: [] });
escribirJson(path.join(datos, "validaciones.json"), { validaciones: [] });
escribirJson(path.join(datos, "cambios.json"), { cambios: [] });
fs.rmSync(path.join(datos, "parches.json"), { force: true });
fs.rmSync(path.join(datos, "ideas.json"), { force: true });
console.log(`Proyecto «${args.nombre}» iniciado. Clave pública en datos/validador_ed25519.pub; la privada quedó fuera del proyecto con permisos 600.`);
console.log('Agrega hitos con: node herramientas/plan.mjs hito-agregar --nombre "..." --quien "..." --motivo "..."');
