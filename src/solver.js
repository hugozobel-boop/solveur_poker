// ===== Moteur : solveur river heads-up (DCFR vectoriel) =====
const RANKS = "23456789TJQKA", SUITS = "cdhs";
const cardStr = c => RANKS[c >> 2] + SUITS[c & 3];
function parseCard(s) {
  const r = RANKS.indexOf(s[0].toUpperCase()), u = SUITS.indexOf(s[1].toLowerCase());
  if (r < 0 || u < 0) throw new Error("Carte inconnue : " + s);
  return r * 4 + u;
}
function parseBoard(txt) {
  const m = txt.replace(/[\s,]/g, "");
  if (m.length !== 10) throw new Error("Le board doit contenir 5 cartes, par exemple Ks 8h 4d 2c Js.");
  const cs = [];
  for (let i = 0; i < 10; i += 2) cs.push(parseCard(m.substr(i, 2)));
  if (new Set(cs).size !== 5) throw new Error("Le board contient deux fois la même carte.");
  return cs;
}

// --- Evaluateur 7 cartes : plus grand = meilleur ---
const B5 = 371293;
function straightHigh(mask) {
  for (let h = 12; h >= 4; h--) if (((mask >> (h - 4)) & 31) === 31) return h;
  return (mask & 0x100F) === 0x100F ? 3 : -1;
}
function topR(mask, n, skipA = -1, skipB = -1) {
  let v = 0, k = 0;
  for (let r = 12; r >= 0 && k < n; r--) if ((mask >> r) & 1 && r !== skipA && r !== skipB) { v = v * 13 + r; k++; }
  return v;
}
function eval7(cs) {
  const rc = new Array(13).fill(0), sc = [0, 0, 0, 0], sm = [0, 0, 0, 0];
  let mask = 0;
  for (const c of cs) { const r = c >> 2, s = c & 3; rc[r]++; sc[s]++; sm[s] |= 1 << r; mask |= 1 << r; }
  let fs = -1;
  for (let s = 0; s < 4; s++) if (sc[s] >= 5) fs = s;
  if (fs >= 0) { const sh = straightHigh(sm[fs]); if (sh >= 0) return 8 * B5 + sh; }
  let quad = -1; const trips = [], pairs = [];
  for (let r = 12; r >= 0; r--) { if (rc[r] === 4) quad = r; else if (rc[r] === 3) trips.push(r); else if (rc[r] === 2) pairs.push(r); }
  if (quad >= 0) return 7 * B5 + quad * 13 + topR(mask, 1, quad);
  if (trips.length && (trips.length > 1 || pairs.length)) {
    const p = Math.max(trips.length > 1 ? trips[1] : -1, pairs.length ? pairs[0] : -1);
    return 6 * B5 + trips[0] * 13 + p;
  }
  if (fs >= 0) return 5 * B5 + topR(sm[fs], 5);
  const sh = straightHigh(mask);
  if (sh >= 0) return 4 * B5 + sh;
  if (trips.length) return 3 * B5 + trips[0] * 169 + topR(mask, 2, trips[0]);
  if (pairs.length >= 2) return 2 * B5 + pairs[0] * 169 + pairs[1] * 13 + topR(mask, 1, pairs[0], pairs[1]);
  if (pairs.length) return B5 + pairs[0] * 2197 + topR(mask, 3, pairs[0]);
  return topR(mask, 5);
}

// --- Parseur de ranges : "QQ+,AKs,A5s-A2s,KQo:0.5,AhKh" ---
function classCombos(hi, lo, kind) { // kind: 'p','s','o'
  const out = [];
  for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) {
    if (kind === 'p') { if (a < b) out.push([hi * 4 + b, hi * 4 + a]); }
    else if (kind === 's') { if (a === b) out.push([hi * 4 + a, lo * 4 + b]); }
    else if (a !== b) out.push([hi * 4 + a, lo * 4 + b]);
  }
  return out;
}
function parseRange(txt) {
  const map = new Map();
  const add = (cmb, w) => { for (const [a, b] of cmb) { const x = Math.max(a, b), y = Math.min(a, b); map.set(x * 52 + y, w); } };
  const one = (t) => { // -> {hi, lo, kinds}
    const m = /^([2-9TJQKA])([2-9TJQKA])([so]?)$/i.exec(t);
    if (!m) throw new Error("Élément de range illisible : « " + t + " »");
    let a = RANKS.indexOf(m[1].toUpperCase()), b = RANKS.indexOf(m[2].toUpperCase());
    if (a < b) [a, b] = [b, a];
    const k = m[3].toLowerCase();
    return { hi: a, lo: b, kinds: a === b ? ['p'] : k ? [k] : ['s', 'o'] };
  };
  for (let tok of txt.split(/[,;\n]+/)) {
    tok = tok.trim(); if (!tok) continue;
    let w = 1; const ci = tok.indexOf(":");
    if (ci >= 0) { w = parseFloat(tok.slice(ci + 1)); tok = tok.slice(0, ci).trim(); if (!(w >= 0 && w <= 1)) throw new Error("Poids invalide dans « " + tok + " » (attendu entre 0 et 1)."); }
    if (/^[2-9TJQKA][cdhs][2-9TJQKA][cdhs]$/i.test(tok)) {
      const a = parseCard(tok.slice(0, 2)), b = parseCard(tok.slice(2));
      if (a === b) throw new Error("Combo invalide : " + tok);
      add([[a, b]], w); continue;
    }
    const emit = (hi, lo, kinds) => { for (const k of kinds) add(classCombos(hi, lo, k), w); };
    if (tok.endsWith("+")) {
      const h = one(tok.slice(0, -1));
      if (h.kinds[0] === 'p') for (let r = h.hi; r <= 12; r++) emit(r, r, ['p']);
      else for (let l = h.lo; l < h.hi; l++) emit(h.hi, l, h.kinds);
    } else if (tok.includes("-")) {
      const [x, y] = tok.split("-").map(s => one(s.trim()));
      if (x.kinds[0] === 'p' && y.kinds[0] === 'p') {
        for (let r = Math.min(x.hi, y.hi); r <= Math.max(x.hi, y.hi); r++) emit(r, r, ['p']);
      } else if (x.hi === y.hi) {
        for (let l = Math.min(x.lo, y.lo); l <= Math.max(x.lo, y.lo); l++) emit(x.hi, l, x.kinds);
      } else if (x.hi - x.lo === y.hi - y.lo) {
        const g = x.hi - x.lo;
        for (let h = Math.min(x.hi, y.hi); h <= Math.max(x.hi, y.hi); h++) emit(h, h - g, x.kinds);
      } else throw new Error("Intervalle illisible : « " + tok + " »");
    } else { const h = one(tok); emit(h.hi, h.lo, h.kinds); }
  }
  return map; // clé = hi*52+lo, valeur = poids
}

// --- Arbre de mises river ---
// cfg: {pot, stack, bet:[[%...],[%...]], raise:[[%...],[%...]], allin:bool, maxRaises}
function buildTree(cfg) {
  let count = 0;
  const P = cfg.pot, S = cfg.stack;
  const fmt = x => (Math.round(x * 10) / 10).toString();
  function mk(player, c, raises, checked) {
    const p = player, o = 1 - p, node = { id: count++, player: p, actions: [], c: c.slice() };
    const facing = c[o] > c[p];
    const sizes = new Map();
    if (!facing) {
      const next = (p === 0)
        ? () => mk(1, c, raises, true)
        : () => ({ id: count++, terminal: 'showdown', c: c.slice() });
      node.actions.push({ label: "Check", kind: 'check', child: next() });
      if (S > 0) {
        for (const pct of cfg.bet[p]) { const a = Math.min(S, P * pct / 100); if (a > 0) sizes.set(Math.round(a * 100), [a, pct]); }
        if (cfg.allin) sizes.set(Math.round(S * 100), [S, null]);
      }
      for (const [a, pct] of [...sizes.values()].sort((x, y) => x[0] - y[0])) {
        const nc = c.slice(); nc[p] = a;
        const allin = a >= S - 1e-9;
        node.actions.push({ label: allin ? "All-in " + fmt(a) : "Mise " + fmt(a), kind: 'bet', amount: a, pctPot: a / P, allin, child: mk(o, nc, raises + 1, false) });
      }
    } else {
      node.actions.push({ label: "Fold", kind: 'fold', child: { id: count++, terminal: 'fold', winner: o, c: c.slice() } });
      const cc = c.slice(); cc[p] = c[o];
      node.actions.push({ label: "Call", kind: 'call', child: { id: count++, terminal: 'showdown', c: cc } });
      if (c[o] < S - 1e-9) {
        const minTo = Math.min(S, c[o] + (c[o] - c[p]));
        if (raises < cfg.maxRaises) for (const pct of cfg.raise[p]) {
          const a = Math.min(S, Math.max(minTo, c[o] + (P + 2 * c[o]) * pct / 100));
          sizes.set(Math.round(a * 100), [a, pct]);
        }
        if (cfg.allin) sizes.set(Math.round(S * 100), [S, null]);
        for (const [a] of [...sizes.values()].sort((x, y) => x[0] - y[0])) {
          const nc = c.slice(); nc[p] = a;
          const allin = a >= S - 1e-9;
          node.actions.push({ label: allin ? "All-in " + fmt(a) : "Relance à " + fmt(a), kind: 'raise', amount: a, allin, child: mk(o, nc, raises + 1, false) });
        }
      }
    }
    return node;
  }
  const root = mk(0, [0, 0], 0, false);
  return { root, count };
}

// --- Solveur ---
class Solver {
  constructor(cfg) {
    this.cfg = cfg; this.P = cfg.pot;
    const board = cfg.board, used = new Set(board);
    this.hands = [0, 1].map(p => {
      const hs = [];
      for (const [key, w] of cfg.ranges[p]) {
        const a = Math.floor(key / 52), b = key % 52;
        if (w <= 0 || used.has(a) || used.has(b)) continue;
        hs.push({ a, b, key, w, str: eval7([a, b, ...board]) });
      }
      return hs;
    });
    if (!this.hands[0].length || !this.hands[1].length) throw new Error("Une des ranges est vide une fois les cartes du board retirées.");
    this.n = this.hands.map(h => h.length);
    this.sorted = this.hands.map(hs => hs.map((_, i) => i).sort((x, y) => hs[x].str - hs[y].str));
    this.same = [0, 1].map(p => { // index du même combo chez l'adversaire
      const idx = new Map(this.hands[1 - p].map((h, i) => [h.key, i]));
      return this.hands[p].map(h => idx.has(h.key) ? idx.get(h.key) : -1);
    });
    this.init = this.hands.map(hs => Float64Array.from(hs, h => h.w));
    const t = buildTree(cfg); this.root = t.root; this.nodeCount = t.count;
    const alloc = (nd) => {
      if (nd.terminal) return;
      const sz = nd.actions.length * this.n[nd.player];
      nd.regret = new Float64Array(sz); nd.ssum = new Float64Array(sz);
      nd.actions.forEach(a => alloc(a.child));
    };
    alloc(this.root);
    this.iter = 0;
    this.Z = 0;
    const v = this.validOpp(0, this.init[1]);
    for (let h = 0; h < this.n[0]; h++) this.Z += this.init[0][h] * v[h];
    if (this.Z <= 0) throw new Error("Les deux ranges se bloquent entièrement : aucun affrontement possible.");
  }
  // somme de la portée adverse compatible avec chaque main de p
  validOpp(p, reachO) {
    const hp = this.hands[p], ho = this.hands[1 - p], card = new Float64Array(52);
    let tot = 0;
    for (let j = 0; j < ho.length; j++) { const r = reachO[j]; tot += r; card[ho[j].a] += r; card[ho[j].b] += r; }
    const out = new Float64Array(hp.length);
    for (let h = 0; h < hp.length; h++) { const s = this.same[p][h]; out[h] = tot - card[hp[h].a] - card[hp[h].b] + (s >= 0 ? reachO[s] : 0); }
    return out;
  }
  terminalValue(nd, p, reachO) {
    const o = 1 - p, c = nd.c, hp = this.hands[p], ho = this.hands[o], n = hp.length;
    const valid = this.validOpp(p, reachO), out = new Float64Array(n);
    if (nd.terminal === 'fold') {
      const pay = nd.winner === p ? this.P + c[o] : -c[p];
      for (let h = 0; h < n; h++) out[h] = pay * valid[h];
      return out;
    }
    const win = this.P + c[o], lose = -c[p], tie = this.P / 2;
    const sp = this.sorted[p], so = this.sorted[o], W = new Float64Array(n), L = new Float64Array(n);
    let card = new Float64Array(52), cum = 0, j = 0;
    for (let i = 0; i < n; i++) {
      const h = sp[i], s = hp[h].str;
      while (j < so.length && ho[so[j]].str < s) { const k = so[j], r = reachO[k]; cum += r; card[ho[k].a] += r; card[ho[k].b] += r; j++; }
      W[h] = cum - card[hp[h].a] - card[hp[h].b];
    }
    card = new Float64Array(52); cum = 0; j = so.length - 1;
    for (let i = n - 1; i >= 0; i--) {
      const h = sp[i], s = hp[h].str;
      while (j >= 0 && ho[so[j]].str > s) { const k = so[j], r = reachO[k]; cum += r; card[ho[k].a] += r; card[ho[k].b] += r; j--; }
      L[h] = cum - card[hp[h].a] - card[hp[h].b];
    }
    for (let h = 0; h < n; h++) out[h] = win * W[h] + lose * L[h] + tie * (valid[h] - W[h] - L[h]);
    return out;
  }
  // stratégie courante (regret matching) ou moyenne
  strategy(nd, avg) {
    const nA = nd.actions.length, n = this.n[nd.player], src = avg ? nd.ssum : nd.regret, out = new Float64Array(nA * n);
    for (let h = 0; h < n; h++) {
      let s = 0;
      for (let a = 0; a < nA; a++) { const v = src[a * n + h]; if (v > 0) s += v; }
      for (let a = 0; a < nA; a++) { const v = src[a * n + h]; out[a * n + h] = s > 0 ? (v > 0 ? v / s : 0) : 1 / nA; }
    }
    return out;
  }
  cfr(nd, p, reachP, reachO) {
    if (nd.terminal) return this.terminalValue(nd, p, reachO);
    const nA = nd.actions.length, sig = this.strategy(nd, false);
    if (nd.player === p) {
      const n = this.n[p], val = new Float64Array(n), av = [];
      for (let a = 0; a < nA; a++) {
        const rp = new Float64Array(n);
        for (let h = 0; h < n; h++) rp[h] = reachP[h] * sig[a * n + h];
        const v = this.cfr(nd.actions[a].child, p, rp, reachO); av.push(v);
        for (let h = 0; h < n; h++) val[h] += sig[a * n + h] * v[h];
      }
      const t = this.iter, ta = Math.pow(t, 1.5), dp = ta / (ta + 1), ds = Math.pow(t / (t + 1), 2);
      for (let a = 0; a < nA; a++) for (let h = 0; h < n; h++) {
        const i = a * n + h; let r = nd.regret[i];
        r = r > 0 ? r * dp : r * 0.5;
        nd.regret[i] = r + av[a][h] - val[h];
        nd.ssum[i] = nd.ssum[i] * ds + reachP[h] * sig[i];
      }
      return val;
    }
    const no = this.n[1 - p], val = new Float64Array(this.n[p]);
    for (let a = 0; a < nA; a++) {
      const ro = new Float64Array(no);
      for (let h = 0; h < no; h++) ro[h] = reachO[h] * sig[a * no + h];
      const v = this.cfr(nd.actions[a].child, p, reachP, ro);
      for (let h = 0; h < val.length; h++) val[h] += v[h];
    }
    return val;
  }
  iterate(k = 1) {
    for (let i = 0; i < k; i++) { this.iter++; this.cfr(this.root, 0, this.init[0], this.init[1]); this.cfr(this.root, 1, this.init[1], this.init[0]); }
  }
  // valeur de p contre la stratégie moyenne adverse ; best=true : meilleure réponse, sinon stratégie moyenne
  value(nd, p, reachO, best) {
    if (nd.terminal) return this.terminalValue(nd, p, reachO);
    const nA = nd.actions.length, sig = this.strategy(nd, true);
    if (nd.player === p) {
      const n = this.n[p], val = new Float64Array(n);
      if (best) val.fill(-Infinity);
      for (let a = 0; a < nA; a++) {
        const v = this.value(nd.actions[a].child, p, reachO, best);
        for (let h = 0; h < n; h++) { if (best) { if (v[h] > val[h]) val[h] = v[h]; } else val[h] += sig[a * n + h] * v[h]; }
      }
      return val;
    }
    const no = this.n[1 - p], val = new Float64Array(this.n[p]);
    for (let a = 0; a < nA; a++) {
      const ro = new Float64Array(no);
      for (let h = 0; h < no; h++) ro[h] = reachO[h] * sig[a * no + h];
      const v = this.value(nd.actions[a].child, p, ro, best);
      for (let h = 0; h < val.length; h++) val[h] += v[h];
    }
    return val;
  }
  totalValue(p, best) {
    const v = this.value(this.root, p, this.init[1 - p], best); let s = 0;
    for (let h = 0; h < this.n[p]; h++) s += this.init[p][h] * v[h];
    return s / this.Z;
  }
  // exploitabilité en % du pot (moyenne des deux joueurs)
  exploitability() { return (this.totalValue(0, true) + this.totalValue(1, true) - this.P) / 2 / this.P * 100; }
  // état en un noeud atteint par une suite d'indices d'actions
  view(path) {
    let nd = this.root; const reach = [Float64Array.from(this.init[0]), Float64Array.from(this.init[1])];
    for (const ai of path) {
      const p = nd.player, n = this.n[p], sig = this.strategy(nd, true);
      for (let h = 0; h < n; h++) reach[p][h] *= sig[ai * n + h];
      nd = nd.actions[ai].child;
    }
    const res = { node: nd, reach, pot: this.P + nd.c[0] + nd.c[1] };
    if (!nd.terminal) {
      const p = nd.player, n = this.n[p];
      res.strat = this.strategy(nd, true);
      const cfv = this.value(nd, p, reach[1 - p], false), valid = this.validOpp(p, reach[1 - p]);
      res.ev = Array.from(cfv, (v, h) => valid[h] > 1e-12 ? v / valid[h] : null);
      res.evAct = nd.actions.map((a, ai) => {
        const v = this.value(a.child, p, reach[1 - p], false);
        return Array.from(v, (x, h) => valid[h] > 1e-12 ? x / valid[h] : null);
      });
      res.weight = Array.from(valid, (v, h) => v * reach[p][h]);
    }
    return res;
  }
}
if (typeof module !== "undefined") module.exports = { Solver, parseRange, parseBoard, eval7, parseCard, cardStr, buildTree, RANKS, SUITS };
