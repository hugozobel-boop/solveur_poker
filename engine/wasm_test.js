// Vérifie que le moteur WebAssembly donne les mêmes résultats que le natif, et mesure sa vitesse.
const fs = require("fs"), assert = require("assert");
const { spotArray, SPOTS } = require("./gen_spot.js");
(async () => {
  const { instance } = await WebAssembly.instantiate(fs.readFileSync(__dirname + "/engine.wasm"), {});
  const ex = instance.exports;
  const load = name => {
    const a = spotArray(SPOTS[name]);
    new Float32Array(ex.memory.buffer, ex.in_buf(), a.length).set(a);
    return ex.setup();
  };
  const near = (a, b, tol, msg) => assert(Math.abs(a - b) <= tol, `${msg}: obtenu ${a}, attendu ${b}`);
  assert.strictEqual(load("toy"), 1); ex.iterate(2000);
  near(ex.total_value(0, 0), 35.714, 0.05, "toy EV OOP"); near(ex.total_value(1, 0), 64.286, 0.05, "toy EV IP");
  assert.strictEqual(load("river"), 1); let t = Date.now(); ex.iterate(500); const dr = Date.now() - t;
  near(ex.total_value(0, 0), 7.779, 0.02, "river EV OOP"); near(ex.total_value(1, 0), 12.221, 0.02, "river EV IP");
  assert(ex.exploitability() < 0.1, "river exploitabilité");
  console.log(`river : 500 itérations en ${dr} ms, exploitabilité ${ex.exploitability().toFixed(3)} % du pot`);
  assert.strictEqual(load("turn"), 1); t = Date.now(); ex.iterate(100); const dt = Date.now() - t;
  console.log(`turn  : 100 itérations en ${(dt / 1000).toFixed(1)} s (${(dt / 100).toFixed(0)} ms/iter), exploitabilité ${ex.exploitability().toFixed(2)} % du pot, mémoire ${ex.need_mb().toFixed(0)} Mo`);
  const rc = load("flop30"); t = Date.now(); if (rc === 1) { ex.iterate(3); console.log(`flop  : ${((Date.now() - t) / 3000).toFixed(2)} s/iter, mémoire ${ex.need_mb().toFixed(0)} Mo, ${ex.node_count()} noeuds`); } else console.log("flop : setup =", rc, "besoin", ex.need_mb().toFixed(0), "Mo");
  console.log("Moteur WebAssembly conforme.");
})().catch(e => { console.error(e); process.exit(1); });
