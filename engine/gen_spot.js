// Fabrique le tableau d'entrée du moteur à partir d'une description de spot (partagé entre tests natifs et WebAssembly).
const { parseRange, parseCard } = require("../src/solver.js");
function spotArray(s) {
  const board = s.board.trim().split(/\s+/).map(parseCard);
  const a = new Array(44).fill(0);
  a[0] = board.length; board.forEach((c, i) => a[1 + i] = c);
  a[6] = s.pot; a[7] = s.stack; a[8] = s.allin === true ? 1000 : (s.allin || 0); a[9] = s.maxRaises; a[10] = s.limitMb || 1500;
  ["flop", "turn", "river"].forEach((st, i) => {
    const c = s[st] || { bet: [], raise: [] }, o = 11 + i * 9;
    a[o] = c.bet.length; c.bet.forEach((v, k) => a[o + 1 + k] = v);
    a[o + 5] = c.raise.length; c.raise.forEach((v, k) => a[o + 6 + k] = v);
  });
  const used = new Set(board), hands = [];
  for (const p of [0, 1]) {
    const hs = [];
    for (const [key, w] of parseRange(s.ranges[p])) { const x = Math.floor(key / 52), y = key % 52; if (w > 0 && !used.has(x) && !used.has(y)) hs.push(x, y, w); }
    hands.push(hs);
  }
  a[38] = s.subTurn || 0; a[39] = s.subRiver || 0;
  a[40] = hands[0].length / 3; a[41] = hands[1].length / 3;
  return a.concat(hands[0], hands[1]);
}
const OOP = "QQ-22,AJs-A2s,KQs-K5s,QJs-Q8s,JTs-J8s,T9s-T7s,98s-96s,87s-85s,76s-75s,65s-64s,54s,AQo-A8o,KQo-KTo,QJo-QTo,JTo,T9o";
const IP = "AA-22,AKs-A2s,KQs-K6s,QJs-Q8s,JTs-J8s,T9s-T8s,98s-97s,87s,76s,65s,54s,AKo-A9o,KQo-KTo,QJo-QTo,JTo";
const SPOTS = {
  // jeu polarisé : théorie EV 35,71 / 64,29
  toy: { board: "As Kd 8h 5c 2s", pot: 100, stack: 100, ranges: ["QQ", "AA,JTs"], allin: false, maxRaises: 3, river: { bet: [100], raise: [] } },
  // même spot que le test du moteur JS : EV 7,78 / 12,22
  river: { board: "Ks 8h 4d 2c Js", pot: 20, stack: 87, ranges: [OOP, IP], allin: true, maxRaises: 3, river: { bet: [33, 75, 150], raise: [60] } },
  turn: { board: "Ks 8h 4d 2c", pot: 9, stack: 93, ranges: [OOP, IP], allin: true, maxRaises: 2, turn: { bet: [33, 75], raise: [60] }, river: { bet: [33, 75, 150], raise: [60] } },
  // tournoi : BTN ouvre à 30 bb, BB paie, ante BB
  flop30: { board: "Ks 8h 4d", pot: 5.9, stack: 27.8, ranges: [OOP, IP], allin: true, maxRaises: 1, flop: { bet: [33], raise: [50] }, turn: { bet: [66], raise: [50] }, river: { bet: [66], raise: [] } },
  // cash 100 bb, arbre minimal
  // tournoi 40 bb : CO ouvre 2.2, BB paie, ante ; all-in proposé seulement quand le tapis restant <= 1,5 pot
  flop40: { board: "Ks 8h 4d", pot: 5.9, stack: 37.8, ranges: [OOP, IP], allin: 1.5, maxRaises: 1, flop: { bet: [33], raise: [50] }, turn: { bet: [66], raise: [50] }, river: { bet: [66], raise: [] } },
  flop40b: { board: "Ks 8h 4d", pot: 5.9, stack: 37.8, ranges: [OOP, IP], allin: 1.5, maxRaises: 1, flop: { bet: [33], raise: [50] }, turn: { bet: [66], raise: [] }, river: { bet: [66], raise: [] } },
  flop100: { board: "Ks 8h 4d", pot: 5.5, stack: 97.5, ranges: [OOP, IP], allin: true, maxRaises: 1, flop: { bet: [33], raise: [50] }, turn: { bet: [66], raise: [50] }, river: { bet: [66], raise: [] } }
};
module.exports = { spotArray, SPOTS };
if (require.main === module) {
  const fs = require("fs");
  for (const k in SPOTS) fs.writeFileSync(__dirname + "/spot_" + k + ".txt", spotArray(SPOTS[k]).join(" "));
  console.log("spots écrits :", Object.keys(SPOTS).join(", "));
}
