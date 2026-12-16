// ===== Lecture d'un historique de main Winamax (texte copié depuis le logiciel ou le fichier d'historique) =====
// Renvoie { bb, players:[{name, seat, stack}], order:[noms dans l'ordre de parole préflop], hero, heroCards:[c1,c2],
//           antes, posted:{nom: mise}, preflop:[actions], flop:{cards, actions}, turn:{...}, river:{...} }
// Une action : { name, type: fold|check|call|bet|raise, amount, to, allin }. Les montants sont en jetons.
function parseWinamax(text) {
  const num = x => parseFloat(String(x).replace(/[€\s]/g, "").replace(",", "."));
  const card = t => { const r = "23456789TJQKA".indexOf(t[0].toUpperCase()), s = "cdhs".indexOf(t[1].toLowerCase()); if (r < 0 || s < 0) throw new Error("Carte illisible : " + t); return r * 4 + s; };
  const cards = t => (t.match(/[2-9TJQKA][cdhs]/gi) || []).map(card);
  const lines = text.replace(/\r/g, "").split("\n").map(l => l.trim()).filter(Boolean);
  const start = lines.findIndex(l => /^Winamax Poker/i.test(l));
  if (start < 0) throw new Error("Je ne reconnais pas un historique Winamax : la première ligne doit commencer par « Winamax Poker ».");
  const head = lines[start];
  if (!/hold'?em no limit/i.test(head)) throw new Error("Seul le Texas Hold'em no limit est géré.");
  const bl = /\(([^()]*\/[^()]*)\)\s*-\s*\d{4}\//.exec(head) || /no limit\s*\(([^()]*)\)/i.exec(head);
  if (!bl) throw new Error("Blindes introuvables dans la première ligne de l'historique.");
  const parts = bl[1].split("/").map(num), bb = parts[parts.length - 1];
  if (!(bb > 0)) throw new Error("Montant de la grosse blinde illisible.");
  const h = { bb, players: [], posted: {}, antes: 0, preflop: [], flop: null, turn: null, river: null, hero: null, heroCards: null };
  let section = "seats", button = null, sbName = null, bbName = null;
  const byName = () => h.players.map(p => p.name).sort((a, b) => b.length - a.length);
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i];
    if (/^Winamax Poker/i.test(l)) break;   // main suivante collée à la suite
    let m;
    if ((m = /^Table: .*Seat #(\d+) is the button/i.exec(l))) { button = +m[1]; continue; }
    if (/^\*\*\* ANTE\/BLINDS \*\*\*/i.test(l)) { section = "blinds"; continue; }
    if (/^\*\*\* PRE-?FLOP \*\*\*/i.test(l)) { section = "preflop"; continue; }
    if ((m = /^\*\*\* FLOP \*\*\*\s*\[([^\]]+)\]/i.exec(l))) { section = "flop"; h.flop = { cards: cards(m[1]), actions: [] }; continue; }
    if ((m = /^\*\*\* TURN \*\*\*.*\[([^\]]+)\]\s*$/i.exec(l))) { section = "turn"; h.turn = { cards: cards(m[1]), actions: [] }; continue; }
    if ((m = /^\*\*\* RIVER \*\*\*.*\[([^\]]+)\]\s*$/i.exec(l))) { section = "river"; h.river = { cards: cards(m[1]), actions: [] }; continue; }
    if (/^\*\*\* (SHOW ?DOWN|SUMMARY)/i.test(l)) break;
    if (section === "seats") {
      if ((m = /^Seat (\d+): (.*) \(([\d.,]+)/.exec(l))) h.players.push({ seat: +m[1], name: m[2], stack: num(m[3]) });
      continue;
    }
    if ((m = /^Dealt to (.+) \[([^\]]+)\]/i.exec(l))) { h.hero = m[1]; h.heroCards = cards(m[2]); continue; }
    const name = byName().find(n => l.startsWith(n + " "));
    if (!name) continue;
    const rest = l.slice(name.length + 1);
    if ((m = /^posts (ante|small blind|big blind) ([\d.,]+)/i.exec(rest))) {
      const v = num(m[2]), k = m[1].toLowerCase();
      if (k === "ante") h.antes += v; else { h.posted[name] = (h.posted[name] || 0) + v; if (k === "small blind") sbName = name; else bbName = name; }
      continue;
    }
    if (section === "blinds") continue;
    const allin = /is all-?in/i.test(rest); let a = null;
    if (/^folds/i.test(rest)) a = { type: "fold" };
    else if (/^checks/i.test(rest)) a = { type: "check" };
    else if ((m = /^calls ([\d.,]+)/i.exec(rest))) a = { type: "call", amount: num(m[1]) };
    else if ((m = /^bets ([\d.,]+)/i.exec(rest))) a = { type: "bet", amount: num(m[1]), to: num(m[1]) };
    else if ((m = /^raises ([\d.,]+) to ([\d.,]+)/i.exec(rest))) a = { type: "raise", amount: num(m[1]), to: num(m[2]) };
    if (!a) continue;
    a.name = name; a.allin = allin;
    (section === "preflop" ? h.preflop : h[section].actions).push(a);
  }
  if (h.players.length < 2) throw new Error("Je ne trouve pas les lignes « Seat N: joueur (tapis) » de l'historique.");
  if (h.players.length > 6) throw new Error("Cette main se joue à plus de 6 joueurs : l'outil ne gère que le 6-max.");
  if (!h.hero || !h.heroCards || h.heroCards.length !== 2) throw new Error("Je ne trouve pas la ligne « Dealt to ... [cartes] » avec tes deux cartes.");
  // ordre de parole préflop : le premier après la grosse blinde, puis dans le sens des sièges, jusqu'à la grosse blinde
  const seats = h.players.slice().sort((a, b) => a.seat - b.seat);
  let iBB = seats.findIndex(p => p.name === bbName);
  if (iBB < 0) {
    const iBtn = seats.findIndex(p => p.seat === button);
    if (iBtn < 0) throw new Error("Impossible de situer les blindes dans cet historique.");
    iBB = (iBtn + (seats.length === 2 ? 1 : 2)) % seats.length;
  }
  h.order = seats.map((_, k) => seats[(iBB + 1 + k) % seats.length].name);
  h.sb = sbName; h.bbName = seats[iBB].name;
  return h;
}
if (typeof module !== "undefined") module.exports = { parseWinamax };
