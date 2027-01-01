import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const MOTOR = path.resolve(new URL("..", import.meta.url).pathname);
const leer = (dir, n) => JSON.parse(fs.readFileSync(path.join(dir, "datos", n), "utf8"));
const construir = dir => spawnSync(process.execPath, [path.join(dir, "herramientas", "construir.mjs")], { cwd: dir, encoding: "utf8" });

test("H9 y H10 quedan planeados después de v1.2.9 y la idea de Create va aparte", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "hoja-ideas-"));
  const dir = path.join(base, "proyecto");
  try {
    fs.cpSync(MOTOR, dir, { recursive: true, filter: s => !/(^|\/)(\.git|public|node_modules)$/.test(path.relative(MOTOR, s)) });
    const plan = leer(dir, "ruta.json");
    const h9 = plan.hitos.find(h => h.id === "H9"), h10 = plan.hitos.find(h => h.id === "H10");
    assert.equal(h9.planeado, true);
    assert.deepEqual(h9.depende_parches, ["v1.2.9"]);
    assert.equal(h9.fases.length, 6);
    assert.equal(h10.planeado, true);
    assert.deepEqual(h10.depende_de, ["H9"]);
    assert.equal(h10.fases.length, 3);

    let r = construir(dir);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const html = fs.readFileSync(path.join(dir, "public", "index.html"), "utf8");
    const seccion = id => {
      const a = html.indexOf('<section class="hito" id="' + id + '"');
      assert.ok(a >= 0, id);
      const b = html.indexOf("</section>", a);
      return html.slice(a, b);
    };
    assert.match(seccion("H9"), /Planeado/);
    assert.match(seccion("H9"), /v1\.2\.9/);
    assert.match(seccion("H10"), /Planeado/);
    assert.match(seccion("H10"), /Banca automática/);
    const ideas = html.slice(html.indexOf('<section class="ideas" id="ideas"'));
    assert.ok(html.includes('id="ideas"'));
    assert.match(ideas, /Automatización estilo Create — dato extra, se diseñará después/);
    assert.match(ideas, /Idea \/ por diseñar/);
    assert.ok(!plan.hitos.some(h => h.nombre.includes("Create")));

    const cuenta = h => h.match(/\d+ de \d+ fases hechas, marcadas/)[0];
    const d = leer(dir, "ideas.json");
    d.ideas[0].titulo = "<script>x</script>";
    fs.writeFileSync(path.join(dir, "datos", "ideas.json"), JSON.stringify(d));
    r = construir(dir);
    assert.equal(r.status, 0, r.stderr);
    const escapado = fs.readFileSync(path.join(dir, "public", "index.html"), "utf8");
    assert.ok(escapado.includes("&lt;script&gt;x&lt;/script&gt;"));
    assert.ok(!escapado.includes("<script>x</script>"));
    assert.equal(cuenta(escapado), cuenta(html));

    d.ideas.push(d.ideas[0]);
    fs.writeFileSync(path.join(dir, "datos", "ideas.json"), JSON.stringify(d));
    r = construir(dir);
    assert.notEqual(r.status, 0);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
