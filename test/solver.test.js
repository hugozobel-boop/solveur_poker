// Tests du moteur : node test/solver.test.js
const assert = require("assert");
const { Solver, parseRange, parseBoard, eval7, parseCard } = require("../src/solver.js");
const ev = s => eval7(s.split(" ").map(parseCard));
const near = (a, b, tol, msg) => assert(Math.abs(a - b) <= tol, `${msg}: obtenu ${a}, attendu ${b}`);

// 1. Evaluateur : ordre des catégories, de la quinte flush à la carte haute
const order = ["As Ks Qs Js Ts 2d 3c", "9h 9d 9s 9c Ad 2c 3d", "Kh Kd Ks 2c 2d 7h 8s", "As 9s 7s 4s 2s Kd Kh", "5c 4d 3h 2s Ad Kh Kd",
  "7h 7d 7s Ac Kd 2c 3d", "Ah Ad Ks Kc 2d 7h 8s", "Ah Ad Qs 9c 2d 7h 8s", "Ah Qd Js 9c 2d 7h 8s"].map(ev);
for (let i = 1; i < order.length; i++) assert(order[i - 1] > order[i], "ordre des catégories " + i);
assert(ev("6c 5d 4h 3s 2d Kh Kd") > ev("5c 4d 3h 2s Ad Kh Kd"), "la quinte au 6 bat la quinte au 5");
assert.strictEqual(ev("Ah Kd 7s 7c 2d 2h Qs"), ev("Ac Kh 7s 7c 2d 2h Qs"), "égalité");

// 2. Parseur de ranges
assert.strictEqual(parseRange("AKs,QQ+,A5s-A2s,T9s-87s").size, 50);
assert.strictEqual(parseRange("AKo,22").size, 18);

// 3. Jeu polarisé : IP = AA (nuts) + JTs (air), OOP = QQ ; pot 100, mise pot.
// Théorie : IP mise 100 % de ses nuts et 37,5 % de son air, OOP paie 50 %, EV 35,71 / 64,29.
const s = new Solver({ board: parseBoard("As Kd 8h 5c 2s"), pot: 100, stack: 100,
  ranges: [parseRange("QQ"), parseRange("AA,JTs")], bet: [[], [100]], raise: [[], []], allin: false, maxRaises: 3 });
s.iterate(2000);
const v1 = s.view([0]), n1 = s.n[1]; let bluff = 0, nb = 0, value = 0, nv = 0;
s.hands[1].forEach((h, i) => { const f = v1.strat[n1 + i]; if ((h.a >> 2) === 12) { value += f; nv++; } else { bluff += f; nb++; } });
const v2 = s.view([0, 1]), n0 = s.n[0]; let call = 0;
for (let i = 0; i < n0; i++) call += v2.strat[n0 + i] / n0;
near(value / nv, 1, 0.01, "mise des nuts");
near(bluff / nb, 0.375, 0.01, "fréquence de bluff");
near(call, 0.5, 0.01, "fréquence de call");
near(s.totalValue(0, false), 35.71, 0.1, "EV OOP");
near(s.totalValue(1, false), 64.29, 0.1, "EV IP");
assert(s.exploitability() < 0.05, "exploitabilité du jeu polarisé");

// 4. Spot réaliste : convergence et jeu à somme constante
const r = new Solver({ board: parseBoard("Ks 8h 4d 2c Js"), pot: 20, stack: 87,
  ranges: [parseRange("QQ-22,AJs-A2s,KQs-K5s,QJs-Q8s,JTs-J8s,T9s-T7s,AQo-A8o,KQo-KTo"), parseRange("AA-22,AKs-A2s,KQs-K6s,QJs-Q8s,JTs-J8s,AKo-A9o,KQo-KTo")],
  bet: [[33, 75, 150], [33, 75, 150]], raise: [[60], [60]], allin: true, maxRaises: 3 });
r.iterate(300);
assert(r.exploitability() < 0.3, "convergence du spot réaliste");
near(r.totalValue(0, false) + r.totalValue(1, false), 20, 0.001, "somme des EV = pot");
console.log("Tous les tests passent.");
