import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { verificarParche, idParche } from "../herramientas/validar-parche.mjs";
import { cargarClavePublica, estadoValidacion, todasLasFases } from "../herramientas/comun.mjs";

const MOTOR = path.resolve(new URL("..", import.meta.url).pathname);
const leer = (dir, n) => JSON.parse(fs.readFileSync(path.join(dir, "datos", n), "utf8"));
function copia() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "hoja-parches-"));
  const dir = path.join(base, "proyecto");
  fs.cpSync(MOTOR, dir, { recursive: true, filter: s => !/(^|\/)(\.git|public|node_modules)$/.test(path.relative(MOTOR, s)) });
  return { base, dir };
}
function correr(dir, script, args = []) {
  const r = spawnSync(process.execPath, [path.join(dir, "herramientas", script), ...args], { cwd: dir, encoding: "utf8" });
  return { code: r.status, out: (r.stdout || "") + (r.stderr || "") };
}
const limpiar = c => fs.rmSync(c.base, { recursive: true, force: true });

test("parches menores y Hito 7 publicados con firmas y capturas válidas", () => {
  const c = copia();
  try {
    const { dir } = c;
    const clave = cargarClavePublica(path.join(dir, "datos", "validador_ed25519.pub"));
    const parches = leer(dir, "parches.json").parches;
    for (const v of ["v1.2.1", "v1.2.2", "v1.2.3", "v1.2.4", "v1.2.5", "v1.2.6", "v1.2.7", "v1.2.8", "v1.2.9"]) {
      const p = parches.find(x => x.version === v);
      assert.ok(p, v);
      assert.ok(verificarParche(clave, p), v);
    }
    const plan = leer(dir, "ruta.json"), avance = leer(dir, "avance.json"), vals = leer(dir, "validaciones.json");
    const h7 = plan.hitos.find(h => h.id === "H7");
    assert.equal(h7.fases.length, 5);
    for (const f of todasLasFases(plan).filter(f => f.id.startsWith("H7-"))) {
      assert.equal(estadoValidacion(plan, avance, vals, clave, f).estado, "validada", f.id);
    }
    const r = correr(dir, "construir.mjs");
    assert.equal(r.code, 0, r.out);
    const html = fs.readFileSync(path.join(dir, "public", "index.html"), "utf8");
    assert.match(html, /31 de 40 fases hechas/);
    assert.match(html, /id="parches"/);
    for (const p of parches) assert.ok(html.includes('id="' + idParche(p.version) + '"'), p.version);
    assert.ok(html.indexOf('id="P1-2-4"') < html.indexOf('id="P1-2-1"'), "los parches más recientes van primero");
    for (const m of html.matchAll(/<img src="([^"]+)"/g)) assert.ok(fs.existsSync(path.join(dir, "public", m[1])), m[1]);
  } finally { limpiar(c); }
});

test("alterar un parche, su captura o las fases ligadas impide construir", () => {
  const cambios = [
    [dir => {
      const d = leer(dir, "parches.json");
      d.parches[0].descripcion = "Texto alterado";
      fs.writeFileSync(path.join(dir, "datos", "parches.json"), JSON.stringify(d));
    }, /firma/],
    [dir => {
      const cap = leer(dir, "parches.json").parches[0].capturas[0];
      fs.writeFileSync(path.join(dir, "datos", cap.archivo), Buffer.from("alterado"));
    }, /sha256/],
    [dir => {
      const cap = leer(dir, "parches.json").parches[0].capturas[0];
      fs.rmSync(path.join(dir, "datos", cap.archivo));
    }, /falta el archivo/],
    [dir => {
      const d = leer(dir, "avance.json");
      d.fases["H7-F1"].nota = "Cambio posterior";
      fs.writeFileSync(path.join(dir, "datos", "avance.json"), JSON.stringify(d));
    }, /H7-F1/]
  ];
  for (const [cambiar, error] of cambios) {
    const c = copia();
    try {
      cambiar(c.dir);
      const r = correr(c.dir, "construir.mjs");
      assert.notEqual(r.code, 0);
      assert.match(r.out, error);
    } finally { limpiar(c); }
  }
});
