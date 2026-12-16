// Tests du lecteur Winamax : node test/winamax.test.js
const assert = require("assert"), fs = require("fs"), path = require("path");
const { parseWinamax } = require("../src/winamax.js");
const read = f => fs.readFileSync(path.join(__dirname, "..", "samples", f), "utf8");
const a = parseWinamax(read("winamax_srp.txt"));
assert.strictEqual(a.bb, 200); assert.strictEqual(a.antes, 150); assert.strictEqual(a.hero, "MonPseudo");
assert.deepStrictEqual(a.heroCards, [50, 42]);   // Ah Qh
assert.deepStrictEqual(a.order, ["nit.du.75", "Le Requin 59", "MonPseudo", "xX_Fish_Xx", "Tata Yoyo", "BigStack"]);   // UTG .. BB
assert.deepStrictEqual(a.preflop.map(x => x.type), ["fold", "fold", "raise", "fold", "fold", "call"]);
assert.strictEqual(a.preflop[2].to, 440);
assert.deepStrictEqual(a.flop.cards, [47, 26, 9]); assert.deepStrictEqual(a.turn.cards, [21]); assert.deepStrictEqual(a.river.cards, [0]);
assert.deepStrictEqual(a.flop.actions.map(x => x.name + ":" + x.type), ["BigStack:check", "MonPseudo:bet", "BigStack:call"]);
assert.strictEqual(a.river.actions[0].to, 1100);
// table à 5 joueurs, primes de bounty dans les lignes de siège, 3-bet à tapis
const b = parseWinamax(read("winamax_jam.txt"));
assert.strictEqual(b.players.length, 5); assert.strictEqual(b.players[0].stack, 36400);
assert.deepStrictEqual(b.order, ["Alpha", "Bravo", "Charlie", "Delta", "MonPseudo"]);
assert(b.preflop[4].allin && b.preflop[4].to === 36100, "tapis reconnu");
assert.throws(() => parseWinamax("PokerStars Hand #1"), /Winamax/);
console.log("Lecteur Winamax conforme.");
