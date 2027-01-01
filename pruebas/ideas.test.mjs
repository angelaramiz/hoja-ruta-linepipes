import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const MOTOR = path.resolve(new URL("..", import.meta.url).pathname);
const leer = (dir, n) => JSON.parse(fs.readFileSync(path.join(dir, "datos", n), "utf8"));
const construir = dir => spawnSync(process.execPath, [path.join(dir, "herramientas", "construir.mjs")], { cwd: dir, encoding: "utf8" });

test("H9 es la Banca automática sola y H10 las compuertas v1.3; IDEA-1 e IDEA-2 van aparte", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "hoja-ideas-"));
  const dir = path.join(base, "proyecto");
  try {
    fs.cpSync(MOTOR, dir, { recursive: true, filter: s => !/(^|\/)(\.git|public|node_modules)$/.test(path.relative(MOTOR, s)) });
    const plan = leer(dir, "ruta.json");
    const h9 = plan.hitos.find(h => h.id === "H9"), h10 = plan.hitos.find(h => h.id === "H10");
    assert.ok(h9 && h10);
    assert.match(h9.nombre, /Banca automática/);
    assert.equal(h9.planeado, true);
    assert.deepEqual(h9.depende_de, []);
    assert.deepEqual(h9.depende_parches, ["v1.2.9"]);
    assert.equal(h9.fases.length, 3);
    assert.ok(h9.orden < h10.orden);

    assert.match(h10.nombre, /Compuertas lógicas/);
    assert.match(h10.nombre, /v1\.3/);
    assert.equal(h10.planeado, true);
    assert.deepEqual(h10.depende_de, ["H9"]);
    assert.equal(h10.fases.length, 6);

    // La banca funciona sola: ninguna fase ni criterio depende de compuertas ni del puerto solicitante.
    for (const f of h9.fases) {
      for (const d of f.depende_de || []) assert.ok(!d.startsWith("H10-"), `${f.id} no debe depender de compuertas (${d})`);
      const texto = [f.nombre, f.logro, f.origen, ...(f.criterios || []).map(c => c.texto)].join(" ");
      assert.ok(!/compuerta/i.test(texto), `${f.id} no debe usar compuertas`);
      assert.ok(!/puerto solicitante/i.test(texto), `${f.id} no debe usar puerto solicitante`);
    }
    // Las compuertas quedan después de la banca y solo dependen de fases de su hito.
    for (const f of h10.fases) {
      for (const d of f.depende_de || []) assert.ok(d.startsWith("H10-"), `${f.id} depende de ${d}`);
    }

    const d = leer(dir, "ideas.json");
    assert.deepEqual(d.ideas.map(i => i.id), ["IDEA-1", "IDEA-2"]);
    const idea2 = d.ideas.find(i => i.id === "IDEA-2");
    assert.match(idea2.descripcion, /se evaluará después de probar las bancas/i);
    assert.equal(idea2.fases, undefined);
    assert.ok(!plan.hitos.some(h => /Create/.test(h.nombre)));

    let r = construir(dir);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const html = fs.readFileSync(path.join(dir, "public", "index.html"), "utf8");
    const seccion = id => {
      const a = html.indexOf('<section class="hito" id="' + id + '"');
      assert.ok(a >= 0, id);
      const b = html.indexOf("</section>", a);
      return html.slice(a, b);
    };
    assert.ok(html.indexOf('id="H9"') < html.indexOf('id="H10"'));
    assert.match(seccion("H9"), /Planeado/);
    assert.match(seccion("H9"), /Banca automática/);
    assert.match(seccion("H9"), /v1\.2\.9/);
    assert.doesNotMatch(seccion("H9"), /compuerta/i);
    assert.match(seccion("H10"), /Planeado/);
    assert.match(seccion("H10"), /Compuertas lógicas/);
    assert.match(seccion("H10"), /v1\.3/);

    const ideas = html.slice(html.indexOf('<section class="ideas" id="ideas"'));
    assert.ok(html.includes('id="ideas"'));
    assert.match(ideas, /Automatización estilo Create — dato extra, se diseñará después/);
    assert.match(ideas, /se evaluará después de probar las bancas/i);
    assert.match(ideas, /Idea \/ por diseñar/);

    const cuenta = h => h.match(/\d+ de \d+ fases hechas, marcadas/)[0];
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
