// Interface : saisie du spot, déroulé street par street, matrice 13x13
(function () {
  const $ = id => document.getElementById(id);
  const SYM = { c: "♣", d: "♦", h: "♥", s: "♠" };
  const cardTxt = c => '<span class="cd s-' + SUITS[c & 3] + '">' + RANKS[c >> 2] + SYM[SUITS[c & 3]] + '</span>';
  const cardTile = c => '<span class="card s-' + SUITS[c & 3] + '"><b>' + RANKS[c >> 2] + '</b><i>' + SYM[SUITS[c & 3]] + '</i></span>';
  const fmt = x => (Math.round(x * 100) / 100).toString();
  let names = ["OOP", "IP"];
  const who = p => names[p];
  const cname = k => { const i = Math.floor(k / 13), j = k % 13; return i === j ? RANKS[12 - i] + RANKS[12 - i] : i < j ? RANKS[12 - i] + RANKS[12 - j] + "s" : RANKS[12 - j] + RANKS[12 - i] + "o"; };
  const FIELDS = ["board", "pot", "stack", "r0", "r1", "bf", "bt", "br", "rx", "maxr", "iters", "target", "scen", "line", "depth"];
  const STREET = ["flop", "turn", "river"];
  let solver = null, path = [], rootBoard = [], running = false, stopFlag = false, selKey = null, stats = null, maxIt = 600, cur = null, wasm = null;

  try {
    const sv = JSON.parse(localStorage.getItem("river-solver-spot") || "null");
    if (sv) { FIELDS.forEach(f => { if (typeof sv[f] === "string") $(f).value = sv[f]; }); for (const c of ["allin", "ante"]) if (typeof sv[c] === "boolean") $(c).checked = sv[c]; }
  } catch (e) {}
  function save() {
    try { const o = { allin: $("allin").checked, ante: $("ante").checked }; FIELDS.forEach(f => o[f] = $(f).value); localStorage.setItem("river-solver-spot", JSON.stringify(o)); } catch (e) {}
  }
  function parseBoardN(txt) {
    const m = txt.replace(/[\s,]/g, "");
    if (m.length % 2 || m.length < 6 || m.length > 10) throw new Error("Choisis 3 cartes (flop), 4 (turn) ou 5 (river) pour le board.");
    const cs = []; for (let i = 0; i < m.length; i += 2) cs.push(parseCard(m.substr(i, 2)));
    if (new Set(cs).size !== cs.length) throw new Error("Le board contient deux fois la même carte.");
    return cs;
  }
  const boardNow = () => rootBoard.concat(path.filter(x => x.card).map(x => x.v));
  const showBoard = cards => { $("cards").innerHTML = cards.map(cardTile).join(""); };

  // ----- moteur WebAssembly (flop, turn, river) : même interface que le moteur JS de secours -----
  class WasmSolver {
    constructor(ex, cfg) {
      this.ex = ex; this.P = cfg.pot;
      const used = new Set(cfg.board), a = new Array(40).fill(0);
      a[0] = cfg.board.length; cfg.board.forEach((c, i) => a[1 + i] = c);
      a[6] = cfg.pot; a[7] = cfg.stack; a[8] = cfg.allin ? 1 : 0; a[9] = cfg.maxRaises; a[10] = 1500;
      STREET.forEach((st, i) => {
        const c = cfg.streets[st], o = 11 + i * 9, b = c.bet.slice(0, 4), r = c.raise.slice(0, 3);
        a[o] = b.length; b.forEach((v, k) => a[o + 1 + k] = v); a[o + 5] = r.length; r.forEach((v, k) => a[o + 6 + k] = v);
      });
      this.hands = [0, 1].map(p => {
        const hs = [];
        for (const [key, w] of cfg.ranges[p]) { const x = Math.floor(key / 52), y = key % 52; if (w > 0 && !used.has(x) && !used.has(y)) hs.push({ a: x, b: y, w }); }
        return hs;
      });
      a[38] = this.hands[0].length; a[39] = this.hands[1].length;
      for (const p of [0, 1]) for (const h of this.hands[p]) a.push(h.a, h.b, h.w);
      new Float32Array(ex.memory.buffer, ex.in_buf(), a.length).set(a);
      const rc = ex.setup();
      if (rc === -1) throw new Error("Arbre trop gros pour le navigateur (plus de 1,5 Go). Choisis les tailles « Rapide », des ranges plus serrées, ou pars du turn.");
      if (rc === -2) throw new Error("Une des ranges est vide une fois les cartes du board retirées.");
      if (rc !== 1) throw new Error("Mémoire insuffisante pour ce calcul. Choisis un arbre plus petit.");
      this.n = [ex.hand_count(0), ex.hand_count(1)];
      this.nodes = ex.node_count(); this.mb = ex.need_mb();
    }
    get iter() { return this.ex.iterations(); }
    iterate(k) { this.ex.iterate(k); }
    exploitability() { return this.ex.exploitability(); }
    totalValue(p) { return this.ex.total_value(p, 0); }
    view(p) {
      const ex = this.ex;
      new Int32Array(ex.memory.buffer, ex.path_buf(), 64).set(p);
      const t = ex.view(p.length);
      if (t < 0) throw new Error("Chemin invalide dans l'arbre.");
      const o = new Float32Array(ex.memory.buffer, ex.view_buf(), 32);
      const f32 = (ptr, len) => Array.from(new Float32Array(ex.memory.buffer, ptr, len));
      const nd = { c: [o[4], o[5]], player: o[1], base: o[8], street: o[7] }, pot = o[3];
      const res = { node: nd, pot, reach: [f32(ex.reach_ptr(0), this.n[0]), f32(ex.reach_ptr(1), this.n[1])] };
      if (t === 2) { nd.terminal = 'fold'; nd.winner = o[6]; return res; }
      if (t === 3) { nd.terminal = 'showdown'; return res; }
      if (t === 1) { nd.chance = true; nd.allin = o[9] === 1; return res; }
      const pl = nd.player, np = this.n[pl], nA = o[2], facing = nd.c[1 - pl] > nd.c[pl] + 1e-4;
      nd.actions = [];
      for (let a = 0; a < nA; a++) {
        const k = o[12 + a], amt = o[18 + a], put = amt - nd.base;
        if (k === 0) nd.actions.push({ label: "Fold", kind: 'fold' });
        else if (k === 1) nd.actions.push({ label: "Check", kind: 'check' });
        else if (k === 2) nd.actions.push({ label: "Call", kind: 'call' });
        else if (k === 3) nd.actions.push({ label: "Mise " + fmt(put), kind: 'bet', pctPot: (amt - nd.c[pl]) / pot });
        else if (k === 4) nd.actions.push({ label: "Relance à " + fmt(put), kind: 'raise' });
        else nd.actions.push({ label: "All-in " + fmt(put), kind: facing ? 'raise' : 'bet', allin: true, pctPot: (amt - nd.c[pl]) / pot });
      }
      const nn = x => Number.isNaN(x) ? null : x;
      res.strat = f32(ex.strat_ptr(), nA * np);
      res.ev = f32(ex.ev_ptr(), np).map(nn);
      const ea = f32(ex.evact_ptr(), nA * np);
      res.evAct = nd.actions.map((_, a) => ea.slice(a * np, (a + 1) * np).map(nn));
      res.weight = f32(ex.weight_ptr(), np);
      return res;
    }
  }

  const nums = t => t.split(/[,;\s]+/).filter(Boolean).map(x => { const v = parseFloat(x); if (!(v > 0)) throw new Error("Taille de mise invalide : « " + x + " »."); return v; });
  function readCfg() {
    const pot = parseFloat($("pot").value), stack = parseFloat($("stack").value);
    if (!(pot > 0)) throw new Error("Le pot doit être supérieur à 0.");
    if (!(stack >= 0)) throw new Error("Le tapis restant doit être un nombre positif ou nul.");
    const rx = nums($("rx").value);
    return { board: parseBoardN($("board").value), pot, stack, ranges: [parseRange($("r0").value), parseRange($("r1").value)],
      streets: { flop: { bet: nums($("bf").value), raise: rx }, turn: { bet: nums($("bt").value), raise: rx }, river: { bet: nums($("br").value), raise: rx } },
      allin: $("allin").checked, maxRaises: Math.max(0, parseInt($("maxr").value) || 0) };
  }
  function makeSolver(cfg) {
    if (wasm) return new WasmSolver(wasm, cfg);
    if (cfg.board.length !== 5) throw new Error("Ce navigateur ne permet pas de lancer le moteur complet. Seuls les spots river (5 cartes) sont disponibles ici.");
    const s = new Solver({ board: cfg.board, pot: cfg.pot, stack: cfg.stack, ranges: cfg.ranges, bet: [cfg.streets.river.bet, cfg.streets.river.bet], raise: [cfg.streets.river.raise, cfg.streets.river.raise], allin: cfg.allin, maxRaises: cfg.maxRaises });
    s.nodes = s.nodeCount; s.mb = 0;
    return s;
  }
  const human = ms => ms < 90000 ? Math.round(ms / 1000) + " s" : Math.round(ms / 60000) + " min";
  function measure() { stats = { expl: solver.exploitability(), ev0: solver.totalValue(0, false), ev1: solver.totalValue(1, false) }; }
  function showStats(tStart) {
    let t = String(solver.iter);
    if (running && tStart != null && solver.iter > 0) { const left = (performance.now() - tStart) / solver.iter * (maxIt - solver.iter); t += " / " + maxIt + (left > 5000 ? " · reste au plus " + human(left) : ""); }
    $("st-iter").textContent = t;
    $("st-expl").textContent = stats ? Math.max(0, stats.expl).toFixed(3) + " % du pot" : "…";
    $("st-ev0").textContent = stats ? stats.ev0.toFixed(2) + " bb" : "…";
    $("st-ev1").textContent = stats ? stats.ev1.toFixed(2) + " bb" : "…";
    $("st-n").textContent = solver.n[0] + " / " + solver.n[1];
    $("st-tree").textContent = Math.round(solver.nodes).toLocaleString("fr-FR") + " nœuds" + (solver.mb >= 1 ? " · " + Math.round(solver.mb) + " Mo" : "");
  }
  function solve() {
    if (running) { stopFlag = true; return; }
    let cfg;
    try { cfg = readCfg(); solver = makeSolver(cfg); } catch (e) { $("err").textContent = e.message; return; }
    $("err").textContent = ""; save();
    rootBoard = cfg.board.slice(); path = []; selKey = null; stats = null; cur = null;
    maxIt = Math.max(1, parseInt($("iters").value) || 600);
    const target = parseFloat($("target").value) || 0;
    running = true; stopFlag = false; $("go").textContent = "Arrêter le calcul"; $("prog").style.width = "0%";
    showBoard(rootBoard); $("crumbs").innerHTML = ""; $("acts").innerHTML = ""; $("mix").hidden = true; $("work").hidden = true; $("pick").hidden = true;
    $("info").textContent = "Calcul en cours " + ["à partir du flop", "à partir du turn", "sur la river"][rootBoard.length - 3] + "…";
    const tStart = performance.now(); let nextCheck = 20;
    showStats(tStart);
    setTimeout(function step() {
      const t0 = performance.now(); let checked = false;
      do {
        solver.iterate(1);
        if (solver.iter >= nextCheck) { measure(); nextCheck = solver.iter + ((performance.now() - tStart) / solver.iter > 300 ? 25 : 40); checked = true; if (stats.expl <= target) stopFlag = true; }
      } while (performance.now() - t0 < 40 && solver.iter < maxIt && !checked);
      if (stopFlag || solver.iter >= maxIt) {
        if (!checked) measure();
        running = false; $("go").textContent = "Résoudre"; $("prog").style.width = "100%"; render();
      } else {
        $("prog").style.width = (100 * solver.iter / maxIt) + "%";
        if (checked) render(tStart); else showStats(tStart);
        setTimeout(step, 0);
      }
    }, 30);
  }
  function color(nd, ai) {
    const a = nd.actions[ai];
    if (a.kind === 'fold') return "var(--a-fold)";
    if (a.kind === 'check' || a.kind === 'call') return "var(--a-pass)";
    if (a.allin) return "var(--a-b4)";
    const ag = nd.actions.filter(x => (x.kind === 'bet' || x.kind === 'raise') && !x.allin), k = ag.indexOf(a);
    return "var(--a-b" + (ag.length === 1 ? 2 : 1 + Math.round(k / (ag.length - 1) * 2)) + ")";
  }
  function render(tStart) {
    if (!solver) return;
    const v = solver.view(path.map(x => x.v)), nd = v.node, bnow = boardNow();
    showBoard(bnow); showStats(tStart);
    $("crumbs").innerHTML = '<button type="button" class="crumb' + (path.length ? '' : ' cur') + '" data-i="0">Début</button>' +
      path.map((x, i) => '<span class="sep">›</span><button type="button" class="crumb' + (i === path.length - 1 ? ' cur' : '') + '" data-i="' + (i + 1) + '">' + x.label + '</button>').join("");
    $("pick").hidden = true;
    if (nd.terminal || nd.chance) {
      cur = null; $("acts").innerHTML = ""; $("mix").hidden = true; $("work").hidden = true;
      if (nd.terminal === 'fold') $("info").innerHTML = '<span class="who">' + who(nd.winner) + '</span>remporte le pot, son adversaire a foldé. Reviens en arrière avec le fil ci-dessus.';
      else if (nd.terminal) $("info").innerHTML = 'Showdown pour un pot de <b>' + fmt(v.pot) + ' bb</b>. Reviens en arrière avec le fil ci-dessus.';
      else if (nd.allin) $("info").innerHTML = 'Les deux joueurs sont à tapis pour un pot de <b>' + fmt(v.pot) + ' bb</b> : plus de décision, les cartes restantes sont distribuées.';
      else {
        $("info").innerHTML = 'Fin du ' + (bnow.length === 3 ? 'flop' : 'turn') + ', pot <b>' + fmt(v.pot) + ' bb</b>. Choisis la carte ' + (bnow.length === 3 ? 'du turn' : 'de la river') + ' pour continuer.';
        let h = "";
        for (const su of [3, 2, 1, 0]) for (let r = 12; r >= 0; r--) { const c = r * 4 + su; h += '<button type="button" class="s-' + SUITS[su] + '" data-c="' + c + '"' + (bnow.includes(c) ? ' disabled' : '') + ' aria-label="' + cardStr(c) + '">' + RANKS[r] + '</button>'; }
        $("pickdeck").innerHTML = h; $("pick").hidden = false;
      }
      return;
    }
    $("work").hidden = false; $("mix").hidden = false;
    const p = nd.player, np = solver.n[p], nA = nd.actions.length, toCall = nd.c[1 - p] - nd.c[p];
    $("info").innerHTML = '<span class="who">' + who(p) + '</span>doit parler ' + ["au flop", "au turn", "à la river"][bnow.length - 3] + ' · pot <b>' + fmt(v.pot) + ' bb</b>' + (toCall > 1e-4 ? ' · <b>' + fmt(toCall) + ' bb</b> à payer' : '');
    let wsum = 0; const tot = new Array(nA).fill(0);
    for (let x = 0; x < np; x++) { wsum += v.weight[x]; for (let a = 0; a < nA; a++) tot[a] += v.weight[x] * v.strat[a * np + x]; }
    const pct = tot.map(t => wsum > 0 ? 100 * t / wsum : 0);
    $("mix").innerHTML = pct.map((q, ai) => '<i style="width:' + q.toFixed(2) + '%;background:' + color(nd, ai) + '"></i>').join("");
    $("acts").innerHTML = nd.actions.map((a, ai) => {
      const extra = a.pctPot != null && a.kind === 'bet' ? Math.round(a.pctPot * 100) + " % du pot" : a.kind === 'raise' ? "relance" : "&nbsp;";
      return '<button type="button" class="act" data-a="' + ai + '" style="--c:' + color(nd, ai) + '"><span>' + a.label + '</span><b>' + pct[ai].toFixed(1) + ' %</b><small>' + extra + '</small></button>';
    }).join("");
    const cells = Array.from({ length: 169 }, () => ({ cnt: 0, reach: 0, fr: new Array(nA).fill(0), hands: [] }));
    const dead = new Set(bnow);
    solver.hands[p].forEach((hd, x) => {
      if (dead.has(hd.a) || dead.has(hd.b)) return;
      const ra = hd.a >> 2, rb = hd.b >> 2, i = 12 - ra, j = 12 - rb, suited = (hd.a & 3) === (hd.b & 3);
      const c = cells[ra === rb ? i * 13 + i : suited ? i * 13 + j : j * 13 + i], r = v.reach[p][x];
      c.cnt++; c.reach += r; c.hands.push(x);
      for (let a = 0; a < nA; a++) c.fr[a] += r * v.strat[a * np + x];
    });
    if (selKey == null || !cells[selKey].cnt) { let best = -1; cells.forEach((c, k) => { if (c.reach > best && c.cnt) { best = c.reach; selKey = k; } }); }
    $("grid").innerHTML = cells.map((c, k) => {
      if (!c.cnt) return '<div class="cell out"><span class="lbl">' + cname(k) + '</span></div>';
      let g = "", acc = 0;
      if (c.reach > 1e-9) {
        const st = [];
        for (let a = 0; a < nA; a++) { const w = 100 * c.fr[a] / c.reach; if (w > 0.05) { st.push(color(nd, a) + " " + acc.toFixed(1) + "% " + (acc + w).toFixed(1) + "%"); acc += w; } }
        g = '<span class="fill" style="height:' + Math.min(100, 100 * c.reach / c.cnt).toFixed(1) + '%;background:linear-gradient(90deg,' + st.join(",") + ')"></span>';
      }
      return '<button type="button" class="cell' + (k === selKey ? ' sel' : '') + '" data-k="' + k + '" aria-label="' + cname(k) + '">' + g + '<span class="lbl">' + cname(k) + '</span></button>';
    }).join("");
    cur = { v, nd, cells, p, np, nA };
    detail(selKey);
  }
  function detail(k) {
    if (!cur || k == null || !cur.cells[k] || !cur.cells[k].cnt) return;
    const { v, nd, cells, p, np } = cur, c = cells[k];
    let ws = 0, es = 0;
    c.hands.forEach(x => { if (v.ev[x] != null) { ws += v.weight[x]; es += v.weight[x] * v.ev[x]; } });
    $("dt-name").textContent = cname(k);
    $("dt-sub").innerHTML = who(p) + " · " + c.cnt + " combo" + (c.cnt > 1 ? "s" : "") + " · présence " + (100 * c.reach / c.cnt).toFixed(0) + " %<br>EV moyenne " + (ws > 0 ? (es / ws).toFixed(2) + " bb" : "–");
    $("detail").innerHTML = c.hands.slice().sort((x, y) => v.reach[p][y] - v.reach[p][x]).map(x => {
      const hd = solver.hands[p][x], ev = v.ev[x];
      const segs = nd.actions.map((a, ai) => {
        const f = v.strat[ai * np + x]; if (f < 0.005) return "";
        const e = v.evAct[ai][x];
        return '<i style="flex:' + f.toFixed(4) + ';background:' + color(nd, ai) + '" title="' + a.label + ' : ' + (100 * f).toFixed(1) + ' %, EV ' + (e == null ? "–" : e.toFixed(2) + " bb") + '">' + (f >= 0.14 ? Math.round(100 * f) + "%" : "") + '</i>';
      }).join("");
      return '<div class="crow"' + (v.reach[p][x] < 0.005 ? ' style="opacity:.4"' : '') + '><span>' + cardTxt(hd.a) + cardTxt(hd.b) + '</span><span class="sbar">' + segs + '</span><span class="ev">' + (ev == null ? "–" : ev.toFixed(2)) + '</span></div>';
    }).join("");
  }

  // ----- Saisie rapide du spot : scénarios, board cliquable, éditeur de ranges -----
  const R = {
    btnOpen: "22+,A2s+,K2s+,Q4s+,J6s+,T6s+,96s+,85s+,75s+,64s+,54s,A4o+,K8o+,Q9o+,J9o+,T8o+,98o",
    coOpen: "22+,A2s+,K5s+,Q8s+,J8s+,T7s+,97s+,86s+,75s+,65s,54s,ATo+,KTo+,QTo+,JTo",
    utgOpen: "55+,A2s+,K8s+,Q9s+,J9s+,T9s,98s,87s,76s,65s,AJo+,KQo",
    sbOpen: "22+,A2s+,K4s+,Q6s+,J7s+,T7s+,96s+,86s+,75s+,65s,54s,A7o+,K9o+,Q9o+,J9o+,T9o",
    bbVsBtn: "99-22,TT:0.5,AJs-A2s,KQs-K2s,QJs-Q2s,JTs-J4s,T9s-T6s,98s-95s,87s-84s,76s-74s,65s-63s,54s-53s,43s,AJo-A4o,KQo-K8o,QJo-Q9o,JTo-J9o,T9o-T8o,98o,87o",
    bbVsCo: "TT-22,AJs-A2s,KQs-K3s,QJs-Q6s,JTs-J7s,T9s-T7s,98s-96s,87s-85s,76s-75s,65s-64s,54s,AJo-A8o,KQo-KTo,QJo-QTo,JTo",
    bbVsUtg: "TT-22,AQs-A2s,KQs-K7s,QJs-Q9s,JTs-J8s,T9s-T8s,98s-97s,87s-86s,76s-75s,65s,54s,AQo-AJo,KQo",
    bbVsSb: "TT-22,AJs-A2s,KQs-K2s,QJs-Q4s,JTs-J6s,T9s-T6s,98s-96s,87s-85s,76s-74s,65s-64s,54s,43s,AJo-A2o,KQo-K7o,QJo-Q8o,JTo-J8o,T9o-T8o,98o,87o",
    bb3b: "QQ+,JJ:0.7,TT:0.5,AKs,AQs,AJs:0.5,ATs:0.5,A5s-A2s:0.5,KQs:0.6,KJs:0.5,KTs:0.4,QJs:0.4,JTs:0.4,T9s:0.4,98s:0.3,87s:0.3,76s:0.3,65s:0.3,AKo,AQo:0.6,AJo:0.3,KQo:0.3",
    btnCallBb: "JJ-33,QQ:0.4,AQs-A8s,A5s-A3s,KQs-K9s,QJs-Q9s,JTs-J9s,T9s-T8s,98s,87s,76s,65s,AQo,AJo:0.5,KQo,KJo:0.3,AKo:0.3",
    sb3b: "88+,ATs+,A5s-A4s,KTs+,QTs+,JTs,T9s:0.5,AQo+,AJo:0.5,KQo:0.5",
    btnCallSb: "JJ-55,QQ:0.5,AQs-ATs,A5s-A4s:0.5,KQs-KTs,QJs-QTs,JTs,T9s,98s,87s:0.5,76s:0.5,AQo,KQo:0.5,AKo:0.3",
    btn3b: "QQ+,JJ:0.6,TT:0.4,AKs,AQs:0.6,AJs:0.5,A5s-A4s:0.7,KQs:0.5,KJs:0.4,QJs:0.3,JTs:0.3,T9s:0.3,AKo,AQo:0.5,KQo:0.2",
    coCall: "JJ-66,QQ:0.5,AQs-ATs,A5s:0.5,KQs-KJs,KTs:0.5,QJs,JTs,T9s,98s:0.5,AQo:0.6,AKo:0.3"
  };
  // pot et mise investie préflop par joueur (en bb), hors ante
  const SCEN = {
    "btn-bb": { n: ["BB", "BTN"], pot: 5.5, inv: 2.5, r: [R.bbVsBtn, R.btnOpen] },
    "co-bb": { n: ["BB", "CO"], pot: 5.5, inv: 2.5, r: [R.bbVsCo, R.coOpen] },
    "utg-bb": { n: ["BB", "UTG"], pot: 5.5, inv: 2.5, r: [R.bbVsUtg, R.utgOpen] },
    "sb-bb": { n: ["SB", "BB"], pot: 6, inv: 3, r: [R.sbOpen, R.bbVsSb] },
    "3b-bb-btn": { n: ["BB", "BTN"], pot: 22.5, inv: 11, r: [R.bb3b, R.btnCallBb] },
    "3b-sb-btn": { n: ["SB", "BTN"], pot: 23, inv: 11, r: [R.sb3b, R.btnCallSb] },
    "3b-btn-co": { n: ["CO", "BTN"], pot: 16.5, inv: 7.5, r: [R.coCall, R.btn3b] }
  };
  const LINES = { xx: [0, 0], bx: [.33, 0], xb: [0, .75], bb: [.33, .75], hh: [.75, .75] };
  const SIZ = { simple: ["33", "66", "66", "50", "1"], std: ["33, 75", "50, 100", "33, 75, 150", "60", "2"], full: ["33, 66, 125", "33, 66, 125", "25, 66, 125, 200", "50, 100", "3"] };
  const DEF = { 3: ["150", "0.5"], 4: ["300", "0.3"], 5: ["600", "0.05"] };
  const cellOf = (a, b) => { const i = 12 - (a >> 2), j = 12 - (b >> 2); return i === j ? i * 13 + i : (a & 3) === (b & 3) ? i * 13 + j : j * 13 + i; };
  const ccount = k => { const i = Math.floor(k / 13), j = k % 13; return i === j ? 6 : i < j ? 4 : 12; };
  function classWeights(txt) {
    const w = new Float64Array(169);
    for (const [key, x] of parseRange(txt)) { const k = cellOf(Math.floor(key / 52), key % 52); w[k] += x / ccount(k); }
    return w;
  }
  const toText = w => Array.from(w, (x, k) => x < 0.005 ? null : cname(k) + (x > 0.995 ? "" : ":" + parseFloat(x.toFixed(2)))).filter(Boolean).join(",");
  const combos = w => w.reduce((s, x, k) => s + x * ccount(k), 0);
  let bd = [];
  function setNames() {
    const s = SCEN[$("scen").value];
    names = s ? s.n.slice() : ["OOP", "IP"];
    $("st-l0").textContent = "EV " + names[0]; $("st-l1").textContent = "EV " + names[1];
  }
  function applyLine() {
    const s = SCEN[$("scen").value]; if (!s) return;
    const depth = parseFloat($("depth").value) || 100, fr = LINES[$("line").value] || [0, 0];
    let pot = s.pot + ($("ante").checked ? 1 : 0), stack = Math.max(0, depth - s.inv);
    const past = [bd.length >= 4 ? fr[0] : 0, bd.length >= 5 ? fr[1] : 0];
    for (const f of past) { const bet = Math.min(stack, pot * f); pot += 2 * bet; stack -= bet; }
    $("pot").value = Math.round(pot * 10) / 10; $("stack").value = Math.round(stack * 10) / 10;
  }
  function applyScen() {
    setNames();
    const s = SCEN[$("scen").value]; if (!s) { updateRanges(); return; }
    $("r0").value = s.r[0]; $("r1").value = s.r[1];
    applyLine(); updateRanges();
  }
  function updateRanges() {
    for (const p of [0, 1]) {
      $("rn" + p).textContent = names[p] + (p ? " · dernier de parole" : " · premier de parole");
      try {
        const w = classWeights($("r" + p).value), c = combos(w);
        $("mini" + p).innerHTML = Array.from(w, x => '<i' + (x > 0.005 ? ' style="background:rgba(233,237,241,' + (0.25 + 0.75 * x).toFixed(2) + ')"' : '') + '></i>').join("");
        $("rs" + p).textContent = Math.round(c) + " combos · " + (100 * c / 1326).toFixed(1) + " %";
      } catch (e) { $("rs" + p).textContent = "Range illisible : " + e.message; }
    }
  }
  function drawBoard() {
    let h = "";
    for (let i = 0; i < 5; i++) h += i < bd.length ? '<span class="slot on s-' + SUITS[bd[i] & 3] + '">' + RANKS[bd[i] >> 2] + SYM[SUITS[bd[i] & 3]] + '</span>' : '<span class="slot' + (i >= 3 ? ' opt' : '') + '"></span>';
    $("slots").innerHTML = h;
    h = "";
    for (const su of [3, 2, 1, 0]) for (let r = 12; r >= 0; r--) { const c = r * 4 + su; h += '<button type="button" class="s-' + SUITS[su] + (bd.includes(c) ? ' on' : '') + '" data-c="' + c + '" aria-label="' + cardStr(c) + '">' + RANKS[r] + '</button>'; }
    $("deck").innerHTML = h;
    $("board").value = bd.map(cardStr).join(" ");
    $("bd-what").textContent = bd.length < 3 ? "encore " + (3 - bd.length) + " carte" + (bd.length < 2 ? "s" : "") + " au moins" : ["départ au flop", "départ au turn", "départ à la river"][bd.length - 3];
  }
  function boardChanged() {
    drawBoard(); applyLine();
    const d = DEF[bd.length]; if (d) { $("iters").value = d[0]; $("target").value = d[1]; }
  }
  $("deck").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    const c = +b.dataset.c, i = bd.indexOf(c);
    if (i >= 0) bd.splice(i, 1); else if (bd.length < 5) bd.push(c); else return;
    boardChanged();
  });
  $("bd-clear").addEventListener("click", () => { bd = []; boardChanged(); });
  document.querySelectorAll("[data-rand]").forEach(b => b.addEventListener("click", () => {
    const d = Array.from({ length: 52 }, (_, i) => i);
    for (let i = 51; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1));[d[i], d[j]] = [d[j], d[i]]; }
    bd = d.slice(0, +b.dataset.rand); boardChanged();
  }));
  // éditeur de range
  let edP = 0, edW = new Float64Array(169), paint = null;
  function drawEd() {
    $("egrid").innerHTML = Array.from(edW, (x, k) => '<div data-k="' + k + '" style="background:' + (x > 0.005 ? 'rgba(233,237,241,' + (0.2 + 0.75 * x).toFixed(2) + ')' : 'var(--cell)') + ';color:' + (x > 0.5 ? 'var(--bg)' : x > 0.005 ? 'var(--ink)' : 'var(--muted)') + '">' + cname(k) + '</div>').join("");
    const c = combos(edW); $("ed-count").textContent = Math.round(c) + " combos · " + (100 * c / 1326).toFixed(1) + " %";
  }
  function openEd(p) {
    edP = p; $("ed-title").textContent = "Range " + names[p] + (p ? " (dernier de parole)" : " (premier de parole)");
    try { edW = classWeights($("r" + p).value); } catch (e) { edW = new Float64Array(169); }
    $("ed-txt").value = ""; drawEd(); $("ov").hidden = false;
  }
  const brush = () => +$("ed-w").value / 100;
  const cellAt = e => { const el = document.elementFromPoint(e.clientX, e.clientY); return el && el.closest ? el.closest("#egrid div") : null; };
  $("egrid").addEventListener("pointerdown", e => {
    const c = cellAt(e); if (!c) return; e.preventDefault();
    const k = +c.dataset.k; paint = Math.abs(edW[k] - brush()) < 0.01 ? 0 : brush(); edW[k] = paint; drawEd();
  });
  $("egrid").addEventListener("pointermove", e => {
    if (paint == null) return; const c = cellAt(e); if (!c) return;
    const k = +c.dataset.k; if (edW[k] !== paint) { edW[k] = paint; drawEd(); }
  });
  window.addEventListener("pointerup", () => { paint = null; });
  $("ed-w").addEventListener("input", () => { $("ed-wv").textContent = $("ed-w").value + " %"; });
  $("ed-clear").addEventListener("click", () => { edW = new Float64Array(169); drawEd(); });
  $("ed-read").addEventListener("click", () => { try { edW = classWeights($("ed-txt").value); drawEd(); } catch (e) { $("ed-count").textContent = e.message; } });
  $("ed-cancel").addEventListener("click", () => { $("ov").hidden = true; });
  $("ov").addEventListener("click", e => { if (e.target === $("ov")) $("ov").hidden = true; });
  $("ed-ok").addEventListener("click", () => { $("r" + edP).value = toText(edW); updateRanges(); $("ov").hidden = true; });
  document.querySelectorAll(".rng").forEach(b => b.addEventListener("click", () => openEd(+b.dataset.p)));
  $("r0").addEventListener("change", updateRanges); $("r1").addEventListener("change", updateRanges);
  $("scen").addEventListener("change", applyScen);
  for (const id of ["line", "depth", "ante"]) $(id).addEventListener("change", applyLine);
  function markSizing() { document.querySelectorAll("#sizing .btn").forEach(b => { const s = SIZ[b.dataset.s]; b.classList.toggle("on", s[0] === $("bf").value && s[1] === $("bt").value && s[2] === $("br").value); }); }
  $("sizing").addEventListener("click", e => {
    const b = e.target.closest(".btn"); if (!b) return; const s = SIZ[b.dataset.s];
    $("bf").value = s[0]; $("bt").value = s[1]; $("br").value = s[2]; $("rx").value = s[3]; $("maxr").value = s[4]; markSizing();
  });
  for (const id of ["bf", "bt", "br"]) $(id).addEventListener("change", markSizing);

  // ----- navigation dans l'arbre -----
  $("spot").addEventListener("submit", e => { e.preventDefault(); solve(); });
  $("crumbs").addEventListener("click", e => { const b = e.target.closest(".crumb"); if (b && solver) { path = path.slice(0, +b.dataset.i); render(); } });
  $("acts").addEventListener("click", e => {
    const b = e.target.closest(".act"); if (!b || !cur) return;
    const ai = +b.dataset.a; path.push({ v: ai, label: who(cur.p) + " " + cur.nd.actions[ai].label }); render();
  });
  function deal(c) { const n = boardNow().length; path.push({ v: c, card: true, label: (n === 3 ? "Turn " : "River ") + RANKS[c >> 2] + SYM[SUITS[c & 3]] }); render(); }
  $("pickdeck").addEventListener("click", e => { const b = e.target.closest("button"); if (b && !b.disabled) deal(+b.dataset.c); });
  $("pick-rand").addEventListener("click", () => { const used = boardNow(), free = []; for (let c = 0; c < 52; c++) if (!used.includes(c)) free.push(c); deal(free[Math.floor(Math.random() * free.length)]); });
  $("grid").addEventListener("click", e => {
    const b = e.target.closest("button.cell"); if (!b) return;
    const old = $("grid").querySelector(".sel"); if (old) old.classList.remove("sel");
    selKey = +b.dataset.k; b.classList.add("sel"); detail(selKey);
  });
  $("grid").addEventListener("mouseover", e => { const b = e.target.closest("button.cell"); if (b) detail(+b.dataset.k); });
  $("grid").addEventListener("mouseleave", () => { if (selKey != null) detail(selKey); });

  function start() {
    setNames();
    try { bd = parseBoardN($("board").value); } catch (e) { bd = []; }
    drawBoard();
    if (!$("r0").value.trim() || !$("r1").value.trim()) applyScen(); else updateRanges();
    markSizing(); solve();
  }
  let bytes = null;
  try { const bin = atob(ENGINE_B64); bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i); } catch (e) {}
  (bytes ? WebAssembly.instantiate(bytes, {}).then(r => { wasm = r.instance.exports; }) : Promise.reject()).catch(() => { wasm = null; }).then(start);
})();
