// Tests du push/fold : node test/nash.test.js
const assert = require("assert");
const { pfSolve, pfPct } = require("../src/nash.js");
const near = (a, b, tol, msg) => assert(Math.abs(a - b) <= tol, `${msg}: obtenu ${a.toFixed(1)}, attendu ${b}`);
// Référence connue : heads-up à 10 bb sans ante, la SB pousse environ 58 % et la BB paie environ 37 %.
const s = pfSolve(10, 0, 400);
near(pfPct(s.push[4]), 58.3, 2, "SB pousse à 10 bb");
near(pfPct(s.call[4][5]), 37, 2, "BB paie à 10 bb");
// Cohérence : on pousse plus large en fin de parole et avec moins de jetons, et AA pousse toujours.
const a = pfSolve(10, 1, 400), b = pfSolve(6, 1, 400);
for (let p = 0; p < 4; p++) assert(pfPct(a.push[p]) < pfPct(a.push[p + 1]), "plus large en fin de parole");
for (let p = 0; p < 5; p++) { assert(pfPct(b.push[p]) > pfPct(a.push[p]), "plus large à 6 bb qu'à 10 bb"); assert(a.push[p][0] > 0.99, "AA pousse"); }
assert(pfPct(a.push[4]) > pfPct(s.push[4]), "l'ante élargit la range de tapis");
// 3-bet à tapis : face à une range d'ouverture large, on pousse plus large que face à une range serrée ; AA pousse et paie toujours.
const { pfResteal } = require("../src/nash.js");
const wide = new Float64Array(169).fill(0), tight = new Float64Array(169).fill(0);
for (let k = 0; k < 169; k++) { const i = Math.floor(k / 13), j = k % 13; if (Math.min(i, j) <= 5) wide[k] = 1; if (Math.max(i, j) <= 3 || (i === j && i <= 6)) tight[k] = 1; }
const rw = pfResteal(20, 1, 3, 4, wide, 2, 300), rt = pfResteal(20, 1, 3, 4, tight, 2, 300);
assert(pfPct(rw.jam) > pfPct(rt.jam), "plus large face à une ouverture large");
assert(rw.jam[0] > 0.99 && rw.call[0] > 0.99 && rt.call[0] > 0.99, "AA pousse et paie");
assert(rt.jam[168] < 0.01 || pfPct(rt.jam) < 20, "range de tapis serrée face à une ouverture serrée");
console.log("Push/fold conforme.");
