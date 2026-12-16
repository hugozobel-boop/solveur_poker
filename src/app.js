// Interface : ma main, préflop siège par siège, déroulé postflop, bilan
(function () {
  const $ = id => document.getElementById(id);
  const SYM = { c: "♣", d: "♦", h: "♥", s: "♠" };
  const cardTxt = c => '<span class="cd s-' + SUITS[c & 3] + '">' + RANKS[c >> 2] + SYM[SUITS[c & 3]] + '</span>';
  const cardTile = c => '<span class="card s-' + SUITS[c & 3] + '"><b>' + RANKS[c >> 2] + '</b><i>' + SYM[SUITS[c & 3]] + '</i></span>';
  const fmt = x => (Math.round(x * 100) / 100).toString();
  let names = ["OOP", "IP"];
  const who = p => names[p];
  const cname = k => { const i = Math.floor(k / 13), j = k % 13; return i === j ? RANKS[12 - i] + RANKS[12 - i] : i < j ? RANKS[12 - i] + RANKS[12 - j] + "s" : RANKS[12 - j] + RANKS[12 - i] + "o"; };
  const FIELDS = ["board", "hero", "pre", "hpos", "depth", "vdepth", "pot", "stack", "r0", "r1", "bf", "bt", "br", "rx", "maxr", "samp"];
  const STREET = ["flop", "turn", "river"];
  let solver = null, path = [], rootBoard = [], running = false, stopFlag = false, selKey = null, stats = null, maxIt = 600, cur = null, wasm = null;
  let hero = [], heroSide = null, heroIdx = -1, decisions = [], pres = null;
  // une étape de calcul par street : les étapes précédentes sont gardées pour pouvoir revenir en arrière
  let stages = [], curCfg = null, curCard = null, replay = null, replayNote = "", wasmBytes = null, importHead = "";

  try {
    const sv = JSON.parse(localStorage.getItem("solveur-main-v4") || "null");
    if (sv) { FIELDS.forEach(f => { if (typeof sv[f] === "string") $(f).value = sv[f]; }); if (typeof sv.allin === "boolean") $("allin").checked = sv.allin; }
  } catch (e) {}
  function save() {
    try { const o = { allin: $("allin").checked, ante: $("ante").checked }; FIELDS.forEach(f => o[f] = $(f).value); localStorage.setItem("solveur-main-v4", JSON.stringify(o)); } catch (e) {}
  }
  function parseBoardN(txt) {
    const m = txt.replace(/[\s,]/g, "");
    if (m.length % 2 || m.length < 6 || m.length > 10) throw new Error("Choisis 3 cartes (flop), 4 (turn) ou 5 (river) pour le board.");
    const cs = []; for (let i = 0; i < m.length; i += 2) cs.push(parseCard(m.substr(i, 2)));
    if (new Set(cs).size !== cs.length) throw new Error("Le board contient deux fois la même carte.");
    return cs;
  }
  const boardNow = () => rootBoard.slice();
  const heroTxt = () => hero.map(cardTxt).join("");
  const showBoard = cards => { $("cards").innerHTML = cards.map(cardTile).join(""); };

  // ----- moteur WebAssembly (flop, turn, river) : même interface que le moteur JS de secours -----
  class WasmSolver {
    constructor(ex, cfg) {
      this.ex = ex; this.P = cfg.pot;
      const used = new Set(cfg.board), a = new Array(44).fill(0);
      a[0] = cfg.board.length; cfg.board.forEach((c, i) => a[1 + i] = c);
      a[6] = cfg.pot; a[7] = cfg.stack; a[8] = cfg.allin; a[9] = cfg.maxRaises; a[10] = 1500; a[38] = cfg.subTurn || 0; a[39] = cfg.subRiver || 0;
      STREET.forEach((st, i) => {
        const c = cfg.streets[st], o = 11 + i * 9, b = c.bet.slice(0, 4), r = c.raise.slice(0, 3);
        a[o] = b.length; b.forEach((v, k) => a[o + 1 + k] = v); a[o + 5] = r.length; r.forEach((v, k) => a[o + 6 + k] = v);
      });
      this.hands = [0, 1].map(p => {
        const hs = [];
        for (const [key, w] of cfg.ranges[p]) { const x = Math.floor(key / 52), y = key % 52; if (w > 0 && !used.has(x) && !used.has(y)) hs.push({ a: x, b: y, w }); }
        return hs;
      });
      a[40] = this.hands[0].length; a[41] = this.hands[1].length;
      for (const p of [0, 1]) for (const h of this.hands[p]) a.push(h.a, h.b, h.w);
      new Float32Array(ex.memory.buffer, ex.in_buf(), a.length).set(a);
      const rc = ex.setup();
      if (rc === -1) throw new Error("Arbre trop gros pour le navigateur (plus de 1,5 Go). Choisis moins de tailles de mise ou un échantillon de cartes plus petit dans les réglages.");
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
        else if (k === 3) nd.actions.push({ label: "Mise " + fmt(put), kind: 'bet', put, pctPot: (amt - nd.c[pl]) / pot });
        else if (k === 4) nd.actions.push({ label: "Relance à " + fmt(put), kind: 'raise', put });
        else nd.actions.push({ label: "All-in " + fmt(put), kind: facing ? 'raise' : 'bet', put, allin: true, pctPot: (amt - nd.c[pl]) / pot });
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
  // tailles de mise : détaillées pour la street en cours, une seule taille pour les streets suivantes
  function stageCfg(board, pot, stack, ranges) {
    const nb = board.length, rx = nums($("rx").value), now = nums($(nb === 3 ? "bf" : nb === 4 ? "bt" : "br").value), later = [66];
    const st = i => ({ bet: i === nb - 3 ? now : later, raise: i === nb - 3 ? rx : [] });
    const sp = nb === 3 ? $("samp").value.split("x").map(Number) : [0, 0];
    return { board, pot, stack, ranges, streets: { flop: st(0), turn: st(1), river: st(2) }, allin: $("allin").checked ? 1.5 : 0,
      maxRaises: Math.max(1, parseInt($("maxr").value) || 2), subTurn: sp[0] || 0, subRiver: sp[1] || 0 };
  }
  const heroKey = () => Math.max(hero[0], hero[1]) * 52 + Math.min(hero[0], hero[1]);
  function readCfg() {
    const pot = parseFloat($("pot").value), stack = parseFloat($("stack").value);
    if (!(pot > 0)) throw new Error("Le pot doit être supérieur à 0.");
    if (!(stack >= 0)) throw new Error("Le tapis restant doit être un nombre positif ou nul.");
    if (!pres || !pres.done) throw new Error("Termine d'abord l'action préflop (étape 2) : il faut arriver à deux joueurs au flop.");
    const board = parseBoardN($("board").value), ranges = [parseRange($("r0").value), parseRange($("r1").value)];
    if (hero.length === 2 && hero.some(c => board.includes(c))) throw new Error("Une de tes cartes est aussi sur le board.");
    if (hero.length === 2 && pres.heroSide != null && !(ranges[pres.heroSide].get(heroKey()) > 0)) ranges[pres.heroSide].set(heroKey(), 1);
    return stageCfg(board, pot, stack, ranges);
  }
  const newEngine = () => wasmBytes ? WebAssembly.instantiate(wasmBytes, {}).then(r => r.instance.exports) : Promise.resolve(null);
  function makeSolver(cfg, ex) {
    if (ex) return new WasmSolver(ex, cfg);
    if (cfg.board.length !== 5) throw new Error("Ce navigateur ne permet pas de lancer le moteur complet. Seuls les spots river (5 cartes) sont disponibles ici.");
    const s = new Solver({ board: cfg.board, pot: cfg.pot, stack: cfg.stack, ranges: cfg.ranges, bet: [cfg.streets.river.bet, cfg.streets.river.bet], raise: [cfg.streets.river.raise, cfg.streets.river.raise], allin: cfg.allin > 0, maxRaises: cfg.maxRaises });
    s.nodes = s.nodeCount; s.mb = 0;
    return s;
  }
  const human = ms => ms < 90000 ? Math.round(ms / 1000) + " s" : Math.round(ms / 60000) + " min";
  function measure() { stats = { expl: solver.exploitability(), ev0: solver.totalValue(0, false), ev1: solver.totalValue(1, false) }; }
  function showStats(tStart) {
    let t = String(solver.iter);
    if (running && tStart != null && solver.iter > 0) { const left = (performance.now() - tStart) / solver.iter * (maxIt - solver.iter); t += " / " + maxIt + (left > 5000 ? " · reste au plus " + human(left) : ""); }
    $("st-iter").textContent = t;
    $("st-expl").textContent = stats ? Math.max(0, stats.expl).toFixed(2) + " % du pot" : "…";
    $("st-ev0").textContent = stats ? stats.ev0.toFixed(2) + " bb" : "…";
    $("st-ev1").textContent = stats ? stats.ev1.toFixed(2) + " bb" : "…";
    $("st-n").textContent = solver.n[0] + " / " + solver.n[1];
    $("st-tree").textContent = Math.round(solver.nodes).toLocaleString("fr-FR") + " nœuds" + (solver.mb >= 1 ? " · " + Math.round(solver.mb) + " Mo" : "");
  }
  const DEF = { 3: [100, 1], 4: [150, 0.5], 5: [400, 0.1] };   // itérations max et précision visée (% du pot) par street
  // lance le calcul d'une étape (street) ; cardLabel : carte qui ouvre l'étape, pour le fil d'actions
  function runStage(cfg, cardLabel) {
    running = true; stopFlag = false; $("go").textContent = "Arrêter le calcul"; $("prog").style.width = "0%";
    showBoard(cfg.board); $("acts").innerHTML = ""; $("mix").hidden = true; $("work").hidden = true; $("pick").hidden = true; $("advice").hidden = true;
    $("info").textContent = "Calcul " + ["du flop", "du turn", "de la river"][cfg.board.length - 3] + " en cours…";
    newEngine().then(ex => {
      try { solver = makeSolver(cfg, ex); } catch (e) { running = false; $("go").textContent = "Calculer"; $("info").textContent = e.message; $("err").textContent = e.message; replay = null; return; }
      curCfg = cfg; curCard = cardLabel || null; rootBoard = cfg.board.slice(); path = []; selKey = null; stats = null; cur = null;
      heroIdx = heroSide != null ? solver.hands[heroSide].findIndex(h => (h.a === hero[0] && h.b === hero[1]) || (h.a === hero[1] && h.b === hero[0])) : -1;
      maxIt = DEF[cfg.board.length][0]; const target = DEF[cfg.board.length][1];
      const tStart = performance.now(); let nextCheck = 20;
      drawCrumbs(); showStats(tStart); drawTable(cfg.pot, [0, 0], 0, -1);
      setTimeout(function step() {
        const t0 = performance.now(); let checked = false;
        do {
          solver.iterate(1);
          if (solver.iter >= nextCheck) { measure(); nextCheck = solver.iter + ((performance.now() - tStart) / solver.iter > 300 ? 20 : 40); checked = true; if (stats.expl <= target) stopFlag = true; }
        } while (performance.now() - t0 < 40 && solver.iter < maxIt && !checked);
        if (stopFlag || solver.iter >= maxIt) {
          if (!checked) measure();
          running = false; $("go").textContent = "Calculer"; $("prog").style.width = "100%";
          if (replay) replayStep(); else render();
        } else {
          $("prog").style.width = (100 * solver.iter / maxIt) + "%";
          showStats(tStart); setTimeout(step, 0);
        }
      }, 30);
    });
  }
  function solve() {
    if (running) { stopFlag = true; replay = null; return; }
    let cfg;
    try { cfg = readCfg(); } catch (e) { $("err").textContent = e.message; replay = null; return; }
    $("err").textContent = ""; save();
    stages = []; decisions = []; heroSide = hero.length === 2 ? pres.heroSide : null;
    solvedKey = spotKey(); staleNow = false; $("stale").hidden = true; $("nodepanel").hidden = false;
    drawBilan(); runStage(cfg, null);
  }
  // carte suivante : nouvelle étape, calculée à partir des ranges qui arrivent à ce point
  function deal(c) {
    if (running || !solver) return;
    const v = solver.view(path.map(x => x.v)), nb = rootBoard.length;
    if (!v.node.chance || v.node.allin) return;
    const ranges = [0, 1].map(p => { const m = new Map(); solver.hands[p].forEach((h, x) => { const w = v.reach[p][x]; if (w > 1e-4 && h.a !== c && h.b !== c) m.set(Math.max(h.a, h.b) * 52 + Math.min(h.a, h.b), Math.min(1, w)); }); return m; });
    if (heroSide != null && !(ranges[heroSide].get(heroKey()) >= 0.02)) ranges[heroSide].set(heroKey(), 0.02);
    if (!ranges[0].size || !ranges[1].size) { $("info").textContent = "Une des ranges est vide à ce point de l'arbre : impossible de continuer sur cette ligne."; return; }
    let cfg;
    try { cfg = stageCfg(rootBoard.concat([c]), v.pot, Math.max(0, curCfg.stack - v.node.c[0]), ranges); } catch (e) { $("err").textContent = e.message; return; }
    stages.push({ solver, path, rootBoard, heroIdx, stats, cfg: curCfg, card: curCard });
    runStage(cfg, (nb === 3 ? "Turn " : "River ") + RANKS[c >> 2] + SYM[SUITS[c & 3]]);
  }
  // pot au centre, tapis restants et mises de la street de chaque côté
  function drawTable(pot, c, base, actor) {
    const rem = [0, 1].map(p => Math.max(0, curCfg.stack - c[p]));
    for (const p of [0, 1]) {
      const bet = c[p] - base, el = $("pb" + p);
      el.className = "seat" + (actor === p ? " turn" : "");
      el.innerHTML = '<span class="sn">' + who(p) + (heroSide === p ? " · toi" : "") + '</span><b>' + fmt(rem[p]) + ' bb</b>' + (bet > 0.001 ? '<span class="bet">mise ' + fmt(bet) + '</span>' : '<small>tapis restant</small>');
    }
    $("potv").textContent = fmt(pot) + " bb";
    $("potbar").style.width = Math.min(100, 100 * pot / (pot + rem[0] + rem[1])).toFixed(1) + "%";
    $("pots").textContent = "tapis restant = " + (Math.min(rem[0], rem[1]) / pot).toFixed(1) + " fois le pot";
  }
  function drawCrumbs() {
    const all = stages.map(s => ({ path: s.path, card: s.card })).concat([{ path, card: curCard }]);
    let h = "", first = true;
    all.forEach((st, si) => {
      const last = si === all.length - 1;
      if (st.card || first) h += (first ? "" : '<span class="sep">›</span>') + '<button type="button" class="crumb' + (last && !st.path.length ? ' cur' : '') + '" data-s="' + si + '" data-i="0">' + (st.card || "Début") + '</button>';
      first = false;
      st.path.forEach((x, i) => { h += '<span class="sep">›</span><button type="button" class="crumb' + (last && i === st.path.length - 1 ? ' cur' : '') + '" data-s="' + si + '" data-i="' + (i + 1) + '">' + x.label + '</button>'; });
    });
    $("crumbs").innerHTML = h;
  }
  function goTo(si, i) {
    if (running || !solver) return;
    if (si < stages.length) { const st = stages[si]; stages.length = si; solver = st.solver; path = st.path; rootBoard = st.rootBoard; heroIdx = st.heroIdx; stats = st.stats; curCfg = st.cfg; curCard = st.card; }
    path = path.slice(0, i); decisions = decisions.filter(d => d.stage < si || (d.stage === si && d.len < i)); replay = null; replayNote = "";
    render();
  }
  // joue une action au noeud affiché ; note la décision si c'est celle du héros
  function playAction(ai) {
    const a = cur.nd.actions[ai];
    if (cur.me) {
      const evs = cur.nd.actions.map((_, i) => cur.v.evAct[i][heroIdx]); let bi = 0;
      evs.forEach((e, i) => { if (e != null && (evs[bi] == null || e > evs[bi])) bi = i; });
      decisions.push({ stage: stages.length, len: path.length, street: cur.street, played: a.label, f: cur.v.strat[ai * cur.np + heroIdx], evPlayed: evs[ai], evBest: evs[bi], best: cur.nd.actions[bi].label, pot: cur.pot });
    }
    path.push({ v: ai, label: who(cur.p) + " " + a.label });
  }
  // rejoue automatiquement les actions d'une main importée, tant qu'elles existent dans l'arbre
  function replayStep() {
    while (replay && replay.length) {
      render();
      const nx = replay[0];
      if (!cur) {   // fin de street, tapis ou fin de main
        const v = solver.view(path.map(x => x.v));
        if (v.node.chance && !v.node.allin && nx.type === "card") { replay.shift(); deal(nx.card); return; }
        if (!v.node.terminal && !(v.node.chance && v.node.allin)) replayNote = "La suite de la main importée ne correspond pas à l'arbre : continue à la main.";
        replay = null; break;
      }
      if (nx.type === "card" || nx.side !== cur.p) { replayNote = "La suite de la main importée ne correspond pas à l'arbre : continue à la main."; replay = null; break; }
      const acts = cur.nd.actions; let ai = -1;
      if (nx.type === "fold" || nx.type === "check" || nx.type === "call") ai = acts.findIndex(a => a.kind === nx.type);
      else {
        const kind = nx.type === "bet" ? "bet" : "raise"; let best = Infinity;
        acts.forEach((a, i) => { if (a.kind !== kind) return; const d = nx.allin && a.allin ? -1 : Math.abs(a.put - nx.put); if (d < best) { best = d; ai = i; } });
      }
      if (ai < 0) { replayNote = "L'action suivante de la main (" + nx.text + ") n'existe pas dans l'arbre calculé : continue à la main."; replay = null; break; }
      replay.shift(); playAction(ai);
    }
    if (replay && !replay.length) { replay = null; replayNote = "Main importée rejouée jusqu'au bout. Les mises réelles sont rapprochées de la taille la plus proche dans l'arbre."; }
    if (!replay && importHead) { $("hh-msg").textContent = importHead + "Analyse terminée : le bilan est à droite."; importHead = ""; }
    render();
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
    drawCrumbs(); $("replay-note").textContent = replayNote; $("replay-note").hidden = !replayNote;
    $("pick").hidden = true; $("advice").hidden = true; drawBilan();
    drawTable(v.pot, nd.c, nd.base || 0, nd.terminal || nd.chance ? -1 : nd.player);
    const mine = heroSide != null && heroIdx >= 0;
    if (nd.terminal || nd.chance) {
      cur = null; $("acts").innerHTML = ""; $("mix").hidden = true; $("work").hidden = true;
      if (nd.terminal === 'fold') $("info").innerHTML = '<span class="who">' + who(nd.winner) + '</span>remporte le pot, son adversaire a foldé. Reviens en arrière avec le fil ci-dessus.';
      else if (nd.terminal) $("info").innerHTML = 'Showdown pour un pot de <b>' + fmt(v.pot) + ' bb</b>. Reviens en arrière avec le fil ci-dessus.';
      else if (nd.allin) $("info").innerHTML = 'Les deux joueurs sont à tapis pour un pot de <b>' + fmt(v.pot) + ' bb</b> : plus de décision, les cartes restantes sont distribuées.';
      else {
        $("info").innerHTML = 'Fin du ' + (bnow.length === 3 ? 'flop' : 'turn') + ', pot <b>' + fmt(v.pot) + ' bb</b>. Choisis la carte ' + (bnow.length === 3 ? 'du turn' : 'de la river') + ' pour continuer.';
        let h = "";
        for (const su of [3, 2, 1, 0]) for (let r = 12; r >= 0; r--) { const c = r * 4 + su; h += '<button type="button" class="s-' + SUITS[su] + '" data-c="' + c + '"' + (bnow.includes(c) || hero.includes(c) ? ' disabled' : '') + ' aria-label="' + cardStr(c) + '">' + RANKS[r] + '</button>'; }
        $("pickdeck").innerHTML = h; $("pick").hidden = false;
      }
      return;
    }
    $("work").hidden = false; $("mix").hidden = false;
    const p = nd.player, np = solver.n[p], nA = nd.actions.length, toCall = nd.c[1 - p] - nd.c[p];
    const me = mine && p === heroSide;
    $("info").innerHTML = '<span class="who">' + who(p) + (me ? ' · toi' : '') + '</span>' + (me ? 'À toi de parler ' : mine ? 'Ton adversaire parle ' : 'doit parler ') + ["au flop", "au turn", "à la river"][bnow.length - 3] + (toCall > 1e-4 ? ' · <b>' + fmt(toCall) + ' bb</b> à payer pour un pot de ' + fmt(v.pot) + ' bb (il faut gagner ' + Math.round(100 * toCall / (v.pot + toCall)) + ' % du temps)' : '');
    let wsum = 0; const tot = new Array(nA).fill(0);
    for (let x = 0; x < np; x++) { wsum += v.weight[x]; for (let a = 0; a < nA; a++) tot[a] += v.weight[x] * v.strat[a * np + x]; }
    const pct = tot.map(t => wsum > 0 ? 100 * t / wsum : 0);
    $("mix").innerHTML = pct.map((q, ai) => '<i style="width:' + q.toFixed(2) + '%;background:' + color(nd, ai) + '"></i>').join("");
    $("acts").innerHTML = nd.actions.map((a, ai) => {
      const extra = a.pctPot != null && a.kind === 'bet' ? Math.round(a.pctPot * 100) + " % du pot" : a.kind === 'raise' ? "relance" : "&nbsp;";
      return '<button type="button" class="act" data-a="' + ai + '" style="--c:' + color(nd, ai) + '"><span>' + a.label + '</span><b>' + pct[ai].toFixed(1) + ' %</b><small>' + extra + '</small></button>';
    }).join("");
    if (me) {
      const x = heroIdx, rows = nd.actions.map((a, ai) => ({ ai, f: v.strat[ai * np + x], e: v.evAct[ai][x], label: a.label })).sort((u, w) => w.f - u.f);
      $("advice").innerHTML = '<h3>Ta main ' + heroTxt() + ' : ' + (rows[0].f >= 0.85 ? 'joue ' + rows[0].label : 'stratégie mixte, surtout ' + rows[0].label) + '</h3>' +
        rows.map((r, i) => '<div class="arow' + (i === 0 ? ' top' : '') + '"><i style="background:' + color(nd, r.ai) + '"></i><span>' + r.label + '</span><span>' + (100 * r.f).toFixed(0) + ' %</span><span>' + (r.e == null ? '–' : 'EV ' + r.e.toFixed(2)) + '</span></div>').join("") +
        '<p>' + (v.reach[p][x] < 0.01 ? "Le solveur n'arrive presque jamais ici avec cette main : le conseil est moins fiable. " : "") + 'Clique ci-dessous l\'action que tu as jouée.</p>';
      $("advice").hidden = false;
    } else if (mine) {
      $("advice").innerHTML = '<h3>À ' + who(p) + ' de parler</h3><p>Clique ci-dessous l\'action que ton adversaire a jouée. Les pourcentages montrent ce que ferait sa range entière.</p>';
      $("advice").hidden = false;
    }
    const cells = Array.from({ length: 169 }, () => ({ cnt: 0, reach: 0, fr: new Array(nA).fill(0), hands: [] }));
    const dead = new Set(bnow);
    solver.hands[p].forEach((hd, x) => {
      if (dead.has(hd.a) || dead.has(hd.b)) return;
      const ra = hd.a >> 2, rb = hd.b >> 2, i = 12 - ra, j = 12 - rb, suited = (hd.a & 3) === (hd.b & 3);
      const c = cells[ra === rb ? i * 13 + i : suited ? i * 13 + j : j * 13 + i], r = v.reach[p][x];
      c.cnt++; c.reach += r; c.hands.push(x);
      for (let a = 0; a < nA; a++) c.fr[a] += r * v.strat[a * np + x];
    });
    const myKey = mine ? cellOf(Math.max(hero[0], hero[1]), Math.min(hero[0], hero[1])) : -1;
    if (me) selKey = myKey;
    if (selKey == null || !cells[selKey].cnt) { let best = -1; cells.forEach((c, k) => { if (c.reach > best && c.cnt) { best = c.reach; selKey = k; } }); }
    let top = 0; cells.forEach(c => { if (c.cnt && c.reach / c.cnt > top) top = c.reach / c.cnt; });
    $("grid").innerHTML = cells.map((c, k) => {
      if (!c.cnt) return '<div class="cell out"><span class="lbl">' + cname(k) + '</span></div>';
      let g = "", acc = 0;
      if (c.reach > 1e-9) {
        const st = [];
        for (let a = 0; a < nA; a++) { const w = 100 * c.fr[a] / c.reach; if (w > 0.05) { st.push(color(nd, a) + " " + acc.toFixed(1) + "% " + (acc + w).toFixed(1) + "%"); acc += w; } }
        g = '<span class="fill" style="height:' + Math.max(4, Math.min(100, 100 * c.reach / c.cnt / top)).toFixed(1) + '%;background:linear-gradient(90deg,' + st.join(",") + ')"></span>';
      }
      return '<button type="button" class="cell' + (k === selKey ? ' sel' : '') + (me && k === myKey ? ' me' : '') + '" data-k="' + k + '" aria-label="' + cname(k) + '">' + g + '<span class="lbl">' + cname(k) + '</span></button>';
    }).join("");
    cur = { v, nd, cells, p, np, nA, me, pot: v.pot, street: bnow.length - 3 };
    detail(selKey);
  }
  const dot = r => r < 0.005 ? "var(--a-pass)" : r < 0.03 ? "var(--a-b1)" : "var(--a-b3)";
  function drawBilan() {
    const rows = preDecisions().concat(staleNow ? [] : decisions);
    $("bilan").hidden = !rows.length; if (!rows.length) return;
    let lost = 0;
    $("bilan-rows").innerHTML = rows.map(d => {
      if (d.pre) return '<div class="brow"><i style="background:' + dot(d.f >= 0.5 ? 0 : d.f >= 0.1 ? 0.01 : 1) + '"></i><span>Préflop</span><span>' + d.played + '</span><span>' + (d.nash ? "L'équilibre push/fold le joue " : 'Les charts le jouent ') + (100 * d.f).toFixed(0) + ' % du temps</span><span>–</span></div>';
      const loss = d.evBest != null && d.evPlayed != null ? Math.max(0, d.evBest - d.evPlayed) : null; if (loss) lost += loss;
      return '<div class="brow"><i style="background:' + dot(loss == null ? 0 : loss / d.pot) + '"></i><span>' + ["Flop", "Turn", "River"][d.street] + '</span><span>' + d.played + '</span><span>Le solveur le joue ' + (100 * d.f).toFixed(0) + ' % du temps' + (loss > 0.005 && d.best !== d.played ? ' · meilleure EV : ' + d.best : '') + '</span><span>' + (loss == null ? '–' : loss < 0.005 ? '0 bb' : '−' + loss.toFixed(2) + ' bb') + '</span></div>';
    }).join("");
    $("bilan-sum").textContent = decisions.length && !staleNow ? "EV perdue après le flop sur cette main : " + lost.toFixed(2) + " bb. Vert : conforme au solveur. Orange : écart léger. Rouge : erreur nette (plus de 3 % du pot)." : (pres && pres.end ? "La main s'arrête au préflop." : "Tes décisions après le flop s'ajouteront ici au fur et à mesure.");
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
      return '<div class="crow' + (cur.me && x === heroIdx ? ' me' : '') + '"' + (v.reach[p][x] < 0.005 && !(cur.me && x === heroIdx) ? ' style="opacity:.4"' : '') + '><span>' + cardTxt(hd.a) + cardTxt(hd.b) + '</span><span class="sbar">' + segs + '</span><span class="ev">' + (ev == null ? "–" : ev.toFixed(2)) + '</span></div>';
    }).join("");
  }

  // ----- Préflop siège par siège : ranges approximatives par rôle -----
  const R = {
    rfi: ["55+,A2s+,K8s+,Q9s+,J9s+,T9s,98s,87s,76s,65s,AJo+,KQo",
      "44+,A2s+,K6s+,Q9s+,J9s+,T8s+,98s,87s,76s,65s,ATo+,KJo+,QJo",
      "22+,A2s+,K5s+,Q8s+,J8s+,T7s+,97s+,86s+,75s+,65s,54s,ATo+,KTo+,QTo+,JTo",
      "22+,A2s+,K2s+,Q4s+,J6s+,T6s+,96s+,85s+,75s+,64s+,54s,A4o+,K8o+,Q9o+,J9o+,T8o+,98o",
      "22+,A2s+,K4s+,Q6s+,J7s+,T7s+,96s+,86s+,75s+,65s,54s,A7o+,K9o+,Q9o+,J9o+,T9o"],
    bbCall: ["TT-22,AQs-A2s,KQs-K7s,QJs-Q9s,JTs-J8s,T9s-T8s,98s-97s,87s-86s,76s-75s,65s,54s,AQo-AJo,KQo",
      "TT-22,AJs-A2s,KQs-K5s,QJs-Q8s,JTs-J8s,T9s-T7s,98s-96s,87s-86s,76s-75s,65s,54s,AJo-ATo,KQo-KJo,QJo",
      "TT-22,AJs-A2s,KQs-K3s,QJs-Q6s,JTs-J7s,T9s-T7s,98s-96s,87s-85s,76s-75s,65s-64s,54s,AJo-A8o,KQo-KTo,QJo-QTo,JTo",
      "99-22,TT:0.5,AJs-A2s,KQs-K2s,QJs-Q2s,JTs-J4s,T9s-T6s,98s-95s,87s-84s,76s-74s,65s-63s,54s-53s,43s,AJo-A4o,KQo-K8o,QJo-Q9o,JTo-J9o,T9o-T8o,98o,87o",
      "TT-22,AJs-A2s,KQs-K2s,QJs-Q4s,JTs-J6s,T9s-T6s,98s-96s,87s-85s,76s-74s,65s-64s,54s,43s,AJo-A2o,KQo-K7o,QJo-Q8o,JTo-J8o,T9o-T8o,98o,87o"],
    sbCall: "TT-66,AJs-ATs,KQs-KJs,QJs,JTs:0.5",
    flatEarly: "JJ-55,AQs-ATs,KQs-KTs,QJs-QTs,JTs,T9s,98s,AQo:0.5",
    flatLate: "TT-44,AJs-A8s,A5s-A4s,KQs-K9s,QJs-Q9s,JTs-J9s,T9s,98s,87s,76s,AQo:0.5,AJo:0.5,KQo:0.5",
    tbEarly: "QQ+,JJ:0.5,AKs,AQs:0.5,A5s:0.5,KQs:0.3,AKo",
    tbLate: "QQ+,JJ:0.6,TT:0.4,AKs,AQs:0.6,AJs:0.5,A5s-A4s:0.7,KQs:0.5,KJs:0.4,QJs:0.3,JTs:0.3,T9s:0.3,AKo,AQo:0.5,KQo:0.2",
    bb3bBtn: "QQ+,JJ:0.7,TT:0.5,AKs,AQs,AJs:0.5,ATs:0.5,A5s-A2s:0.5,KQs:0.6,KJs:0.5,KTs:0.4,QJs:0.4,JTs:0.4,T9s:0.4,98s:0.3,87s:0.3,76s:0.3,65s:0.3,AKo,AQo:0.6,AJo:0.3,KQo:0.3",
    bb3bSb: "TT+,AJs+,A5s-A2s:0.5,KJs+,QJs:0.5,JTs:0.5,T9s:0.5,AQo+,AJo:0.5,KQo:0.5",
    sb3b: "88+,ATs+,A5s-A4s,KTs+,QTs+,JTs,T9s:0.5,AQo+,AJo:0.5,KQo:0.5",
    callEarly: "QQ:0.5,JJ-88,AQs-AJs,KQs,QJs:0.5,JTs:0.5,AKo:0.3,AQo:0.3",
    callCo: "JJ-66,QQ:0.5,AQs-ATs,A5s:0.5,KQs-KJs,KTs:0.5,QJs,JTs,T9s,98s:0.5,AQo:0.6,AKo:0.3",
    callBtnBb: "JJ-33,QQ:0.4,AQs-A8s,A5s-A3s,KQs-K9s,QJs-Q9s,JTs-J9s,T9s-T8s,98s,87s,76s,65s,AQo,AJo:0.5,KQo,KJo:0.3,AKo:0.3",
    callBtnSb: "JJ-55,QQ:0.5,AQs-ATs,A5s-A4s:0.5,KQs-KTs,QJs-QTs,JTs,T9s,98s,87s:0.5,76s:0.5,AQo,KQo:0.5,AKo:0.3",
    callSb: "JJ-66,AQs-A9s,KQs-KTs,QJs-QTs,JTs,T9s,AQo,AJo:0.5,KQo:0.5"
  };
  const SEATS = ["UTG", "HJ", "CO", "BTN", "SB", "BB"], POST = [2, 3, 4, 5, 0, 1];
  // Largeurs des ranges par profondeur. Sans ante : solutions 6-max de SolvePoker (solvepoker.app, CC BY 4.0), de 12 à 200 bb.
  // Avec ante : largeurs d'ouverture chipEV de tournoi à 20 et 40 bb (GTO Ranges+, publiées par ThinkGTO) ; le reste est estimé.
  const DEPTHS = [12, 20, 30, 50, 100, 200];
  const W_RFI = [[15.5, 18.0, 22.8, 31.3, 54.6], [19.2, 22.0, 26.1, 32.7, 51.0], [19.5, 23.1, 29.0, 37.3, 47.1], [17.2, 22.4, 28.4, 41.6, 45.0], [16.8, 20.9, 27.7, 43.4, 38.1], [16.1, 20.4, 27.7, 46.0, 36.2]];
  const ANTE_RFI = { 20: [22.4, 26.0, 31.9, 41.6], 40: [23.6, 28.5, 36.9, 52.0] };
  const W_DEF = {   // [3-bet %, call %] à chaque profondeur
    BBvBTN: [[22.3, 20.8], [18.7, 31.6], [16.4, 28.4], [14.4, 25.9], [14.3, 25.7], [13.1, 28.7]],
    SBvBTN: [[17.5, 0.1], [17.3, 0.1], [15.4, 0.7], [13.7, 2.6], [15.0, 0.9], [14.7, 1.2]],
    BTNvCO: [[11.4, 0.1], [11.4, 0.3], [10.6, 2.3], [10.2, 5.0], [14.3, 0.8], [17.4, 0.4]],
    BBvCO: [[16.1, 22.8], [13.7, 30.2], [12.0, 24.8], [10.4, 20.8], [9.7, 20.5], [7.6, 22.1]],
    BBvUTG: [[10.7, 22.4], [9.1, 27.3], [7.7, 21.9], [7.0, 16.1], [5.5, 17.6], [4.1, 18.0]],
    COvUTG: [[8.6, 0.0], [8.0, 0.6], [7.4, 1.6], [7.8, 1.4], [8.2, 1.7], [9.6, 0.5]],
    BTNvUTG: [[9.2, 0.0], [8.6, 0.9], [7.5, 3.0], [8.0, 2.9], [7.7, 4.9], [9.4, 2.0]]
  };
  function interp(rows, d, col) {
    const D = DEPTHS; if (d <= D[0]) return rows[0][col]; if (d >= D[5]) return rows[5][col];
    let i = 0; while (d > D[i + 1]) i++;
    return rows[i][col] + (rows[i + 1][col] - rows[i][col]) * (d - D[i]) / (D[i + 1] - D[i]);
  }
  const anteOn = () => $("ante").checked;
  // % d'ouverture de la position o (0 UTG .. 4 SB)
  function rfiPct(o) {
    const d = depthNow(), base = interp(W_RFI, d, o);
    if (!anteOn()) return base;
    if (o === 4) return Math.min(70, base * 1.1);
    const f20 = ANTE_RFI[20][o] / interp(W_RFI, 20, o), f40 = ANTE_RFI[40][o] / interp(W_RFI, 40, o), t = Math.max(0, Math.min(1, (d - 20) / 20));
    return base * (f20 + (f40 - f20) * t);
  }
  // [3-bet %, call %] du siège s face à l'ouverture du siège o
  function defPct(s, o) {
    const d = depthNow(), g = (k, c) => interp(W_DEF[k], d, c), mix = (a, b, c) => (g(a, c) + g(b, c)) / 2;
    let tb, cl;
    if (s === 5) {
      if (o === 3 || o === 4) { tb = g("BBvBTN", 0); cl = g("BBvBTN", 1); } else if (o === 2) { tb = g("BBvCO", 0); cl = g("BBvCO", 1); }
      else if (o === 1) { tb = mix("BBvUTG", "BBvCO", 0); cl = mix("BBvUTG", "BBvCO", 1); } else { tb = g("BBvUTG", 0); cl = g("BBvUTG", 1); }
      if (anteOn()) { tb *= 1.1; cl *= 1.45; }
      if (tb + cl > 65) cl = 65 - tb;
    } else if (s === 4) {
      const k = o === 3 ? 1 : o === 2 ? g("BBvCO", 0) / g("BBvBTN", 0) : g("BBvUTG", 0) / g("BBvBTN", 0);
      tb = g("SBvBTN", 0) * k; cl = Math.max(g("SBvBTN", 1), anteOn() ? 3 : 0);
    } else {
      if (o === 2) { tb = g("BTNvCO", 0); cl = g("BTNvCO", 1); } else if (s === 3 && o === 1) { tb = mix("BTNvUTG", "BTNvCO", 0); cl = mix("BTNvUTG", "BTNvCO", 1); }
      else if (s === 3) { tb = g("BTNvUTG", 0); cl = g("BTNvUTG", 1); } else { tb = g("COvUTG", 0) * (s === 2 && o === 1 ? 1.1 : s === 1 ? 0.9 : 1); cl = g("COvUTG", 1); }
      if (anteOn()) cl = Math.max(cl, s === 3 ? 7 : 4);
    }
    return [tb, cl];
  }
  // classement des 169 mains : d'abord les paliers de nos ranges de référence, puis l'équité (avec un bonus de jouabilité)
  let SCORE = null;
  function score() {
    if (SCORE) return SCORE;
    pfInit(); SCORE = new Float64Array(169);
    for (let k = 0; k < 169; k++) {
      let tot = 0, e = 0; for (let g = 0; g < 169; g++) { const w = PF_W[k * 169 + g]; tot += w; e += w * PF_EQ[k * 169 + g]; }
      const i = Math.floor(k / 13), j = k % 13, gap = Math.abs(i - j);
      SCORE[k] = e / tot + (i < j ? 0.035 : 0) + (i !== j && gap === 1 ? 0.02 : i !== j && gap === 2 ? 0.01 : 0);
    }
    return SCORE;
  }
  const ORD = {};
  function order(name, tiers) {
    if (ORD[name]) return ORD[name];
    const sc = score(), tw = tiers.map(classWeights), tier = k => { for (let t = 0; t < tw.length; t++) if (tw[t][k] > 0.5) return t; return tw.length; };
    return (ORD[name] = Array.from({ length: 169 }, (_, k) => k).sort((a, b) => tier(a) - tier(b) || sc[b] - sc[a]));
  }
  function top(ord, pct) {
    const w = new Float64Array(169); let left = pct * 13.26;
    for (const k of ord) { if (left <= 0) break; const c = ccount(k); w[k] = Math.min(1, left / c); left -= c; }
    return w;
  }
  const RC = {};
  const memo = (key, f) => { const k = key + "|" + depthNow() + "|" + anteOn(); return RC[k] || (RC[k] = f()); };
  const rfiW = o => memo("rfi" + o, () => top(order("rfi", R.rfi.slice(0, 4)), rfiPct(o)));
  const tbRange = (t, o) => memo("tb" + t + o, () => top(order("tb", [R.tbEarly, R.tbLate, R.bb3bBtn, R.sb3b]), defPct(t, o)[0]));
  const callRange = (c, o) => memo("cl" + c + o, () => {
    const [tb, cl] = defPct(c, o), t3 = tbRange(c, o);
    // on remplit la range de call dans l'ordre de défense, avec la part de chaque main qui n'est pas déjà 3-betée
    const ord = c === 5 ? order("bb", [R.bbCall[0], R.bbCall[2], R.bbCall[3], R.bbCall[4]]) : order(c === 4 ? "sbf" : "flat", c === 4 ? [R.sbCall] : [R.flatEarly, R.flatLate]);
    const w = new Float64Array(169); let left = cl * 13.26;
    for (const k of ord) { if (left <= 0) break; const free = (1 - t3[k]) * ccount(k); if (free <= 0) continue; const take = Math.min(free, left); w[k] = take / ccount(k); left -= take; }
    return w;
  });
  const call3bRange = (o, t) => memo("c3" + o + t, () => { const ch = classWeights(o <= 1 ? R.callEarly : o === 2 ? R.callCo : o === 3 ? (t === 4 ? R.callBtnSb : R.callBtnBb) : R.callSb), op = rfiW(o); return ch.map((x, k) => Math.min(x, op[k])); });
  const PF_MAX = 15;   // en dessous de cette profondeur, le préflop se joue en tapis ou fold
  const JAM_MAX = 25;  // jusqu'à cette profondeur, le 3-bet à tapis est proposé face à une relance
  // tapis effectif : le plus petit des deux, seul compte ce que les deux joueurs peuvent perdre
  const depthNow = () => { const a = parseFloat($("depth").value) || 40, b = parseFloat($("vdepth").value) || a; return Math.min(a, b); };
  const openSize = o => o === 4 ? 3 : depthNow() <= 25 ? 2 : 2.2;
  const tbSize = (t, o) => Math.round(openSize(o) * (t >= 4 ? (o === 4 ? 3 : 4) : 3) * 10) / 10;
  const nashCache = {};
  function resteal(o, j) {
    const S = depthNow(), A = $("ante").checked ? 1 : 0, key = S + "|" + A + "|" + o + "|" + j;
    return nashCache[key] || (nashCache[key] = pfResteal(S, A, o, j, rfiW(o), openSize(o), 300));
  }
  function nash() { const S = depthNow(), A = $("ante").checked ? 1 : 0, key = S + "|" + A; return nashCache[key] || (nashCache[key] = pfSolve(S, A, 400)); }
  // rejoue la suite d'actions ("f" fold, "r" relance, "c" call, "3" 3-bet) et dit où on en est
  function preState(acts) {
    let i = 0, opener = -1, caller = -1, tb = -1, shover = -1; const log = [], short = depthNow() <= PF_MAX;
    for (let s = 0; s < 5; s++) { const a = acts[i]; if (!a) return { seat: s, opts: short ? ["f", "a", "r"] : ["f", "r"], short, log }; i++; log.push({ s, a }); if (a === "r") { opener = s; break; } if (a === "a") { shover = s; break; } }
    if (shover >= 0) {
      for (let s = shover + 1; s < 6; s++) {
        const a = acts[i]; if (!a) return { seat: s, opts: ["f", "k"], shover, log };
        i++; log.push({ s, a, shover });
        if (a === "k") return { end: SEATS[s] + " paie le tapis de " + SEATS[shover] + " : les cartes sont distribuées jusqu'à la river, il n'y a plus de décision à prendre.", log };
      }
      return { end: "Tout le monde folde face au tapis de " + SEATS[shover] + ".", log };
    }
    if (opener < 0) return { end: "Tout le monde a foldé : la BB gagne les blindes, il n'y a pas de flop.", log };
    let jammer = -1; const jamOk = depthNow() <= JAM_MAX;
    for (let s = opener + 1; s < 6; s++) { const a = acts[i]; if (!a) return { seat: s, opts: jamOk ? ["f", "c", "j", "3"] : ["f", "c", "3"], opener, jamOk, log }; i++; log.push({ s, a, opener }); if (a === "c") { caller = s; break; } if (a === "3") { tb = s; break; } if (a === "j") { jammer = s; break; } }
    if (jammer >= 0) {
      const a = acts[i]; if (!a) return { seat: opener, opts: ["f", "k"], opener, jammer, log };
      log.push({ s: opener, a, opener, jammer });
      return { end: a === "k" ? SEATS[opener] + " paie le tapis de " + SEATS[jammer] + " : les cartes sont distribuées jusqu'à la river, il n'y a plus de décision à prendre." : SEATS[opener] + " folde face au tapis de " + SEATS[jammer] + ".", log };
    }
    if (caller < 0 && tb < 0) return { end: "Personne ne suit la relance : pas de flop.", log };
    if (tb >= 0) {
      const a = acts[i]; if (!a) return { seat: opener, opts: ["f", "c"], opener, tb, log };
      log.push({ s: opener, a, opener, tb });
      if (a !== "c") return { end: SEATS[opener] + " folde face au 3-bet : pas de flop.", log };
    }
    const other = tb >= 0 ? tb : caller, inv = tb >= 0 ? tbSize(tb, opener) : openSize(opener);
    const depth = depthNow();
    const dead = (opener !== 4 && other !== 4 ? 0.5 : 0) + (opener !== 5 && other !== 5 ? 1 : 0) + ($("ante").checked ? 1 : 0);
    const seats = POST[opener] < POST[other] ? [opener, other] : [other, opener];
    const rOf = s => toText(tb >= 0 ? (s === tb ? tbRange(tb, opener) : call3bRange(opener, tb)) : (s === opener ? rfiW(opener) : callRange(caller, opener)));
    const hp = +$("hpos").value;
    return { done: true, log, tb: tb >= 0, seats, names: seats.map(s => SEATS[s]), r: seats.map(rOf), pot: Math.round((2 * Math.min(inv, depth) + dead) * 10) / 10, stack: Math.round(Math.max(0, depth - inv) * 10) / 10, heroSide: seats[0] === hp ? 0 : seats[1] === hp ? 1 : null };
  }
  const cellOf = (a, b) => { const i = 12 - (a >> 2), j = 12 - (b >> 2); return i === j ? i * 13 + i : (a & 3) === (b & 3) ? i * 13 + j : j * 13 + i; };
  const ccount = k => { const i = Math.floor(k / 13), j = k % 13; return i === j ? 6 : i < j ? 4 : 12; };
  function classWeights(txt) {
    const w = new Float64Array(169);
    for (const [key, x] of parseRange(txt)) { const k = cellOf(Math.floor(key / 52), key % 52); w[k] += x / ccount(k); }
    return w;
  }
  const toText = w => Array.from(w, (x, k) => x < 0.005 ? null : cname(k) + (x > 0.995 ? "" : ":" + parseFloat(x.toFixed(2)))).filter(Boolean).join(",");
  const combos = w => w.reduce((s, x, k) => s + x * ccount(k), 0);
  // fréquence de chaque option pour la main du héros, d'après les charts
  function preFreq(st) {
    if (hero.length !== 2) return null;
    const k = cellOf(Math.max(hero[0], hero[1]), Math.min(hero[0], hero[1])), W = w => w[k];
    if (st.shover != null) { const c = nash().call[st.shover][st.seat][k]; return { k: c, f: 1 - c, nash: true }; }
    if (st.jammer != null) { const c = resteal(st.opener, st.jammer).call[k]; return { k: c, f: 1 - c, nash: true }; }
    if (st.jamOk) {
      const x = resteal(st.opener, st.seat).jam[k], wc = W(callRange(st.seat, st.opener));
      // la BB paie souvent pour un petit prix : on montre les deux informations sans les fusionner
      if (st.seat === 5) return { j: x, c: wc, "3": 0, f: Math.max(0, 1 - Math.max(x, wc)), nash: true, both: true };
      const c = wc * (1 - x); return { j: x, c, "3": 0, f: Math.max(0, 1 - x - c), nash: true };
    }
    if (st.opener == null && st.short) { const a = nash().push[st.seat][k]; return { a, f: 1 - a, r: 0, nash: true }; }
    if (st.tb != null && st.tb !== false && st.opener != null && st.seat === st.opener) { const o = W(rfiW(st.opener)), c = o > 0 ? Math.min(1, W(call3bRange(st.opener, st.tb)) / o) : 0; return { c, f: 1 - c }; }
    if (st.opener != null) { let c = W(callRange(st.seat, st.opener)), t = W(tbRange(st.seat, st.opener)); const sum = c + t; if (sum > 1) { c /= sum; t /= sum; } return { c, "3": t, f: Math.max(0, 1 - c - t) }; }
    const r = W(rfiW(st.seat)); return { r, f: 1 - r };
  }
  const actName = (a, s, st) => a === "f" ? "Fold" : a === "c" ? "Call" : a === "a" ? "Tapis" : a === "k" ? "Call du tapis" : a === "j" ? "3-bet à tapis" : a === "r" ? "Relance " + openSize(s) + " bb" : "3-bet " + tbSize(s, st.opener) + " bb";
  function preDecisions() {
    const hp = +$("hpos").value, acts = $("pre").value, out = [];
    if (hero.length !== 2) return out;
    for (let n = 0; n < acts.length; n++) {
      const st = preState(acts.slice(0, n)); if (st.seat !== hp) continue;
      const fr = preFreq(st); if (fr) out.push({ pre: true, nash: !!fr.nash, played: actName(acts[n], hp, st) + " en " + SEATS[hp], f: fr[acts[n]] || 0 });
    }
    return out;
  }
  let bd = [];
  const optColor = o => o === "f" ? "var(--a-fold)" : o === "c" || o === "k" ? "var(--a-pass)" : o === "a" || o === "j" ? "var(--a-b4)" : "var(--a-b2)";
  function drawPre() {
    const acts = $("pre").value, hp = +$("hpos").value, st = preState(acts); pres = st;
    $("eff-note").textContent = "Tapis effectif " + depthNow() + " bb (le plus petit des deux). Ante de 1 bb toujours comptée.";
    // une colonne par décision, dans l'ordre : toutes les options restent visibles, cliquer sur une autre reprend la main à cet endroit
    let h = "";
    for (let n = 0; n <= acts.length; n++) {
      const sx = n < acts.length ? preState(acts.slice(0, n)) : st;
      if (sx.seat == null) break;
      const me = sx.seat === hp, fr = me ? preFreq(sx) : null;
      h += '<div class="pstep' + (n === acts.length ? ' cur' : '') + '"><h3>' + SEATS[sx.seat] + (me ? '<small>toi</small>' : '') + '</h3>' +
        sx.opts.map(o => '<button type="button" class="popt' + (acts[n] === o ? ' on' : '') + '" data-n="' + n + '" data-a="' + o + '" style="--c:' + optColor(o) + '"><span>' + actName(o, sx.seat, sx) + '</span>' + (fr && !fr.both && fr[o] != null ? '<small>' + Math.round(100 * fr[o]) + ' %</small>' : '') + '</button>').join("") + '</div>';
    }
    if (st.done) h += '<div class="pstep pend"><h3>Flop</h3><span class="note">' + st.names.join(" contre ") + '<br>pot ' + st.pot + ' bb</span></div>';
    else if (st.end) h += '<div class="pstep pend"><h3>Fin de la main</h3><span class="note">pas de flop</span></div>';
    $("pline").innerHTML = h; $("pline").scrollLeft = 1e6;
    if (st.done) {
      names = st.names.slice();
      $("r0").value = st.r[0]; $("r1").value = st.r[1]; $("pot").value = st.pot; $("stack").value = st.stack;
      const vs = st.names.map((n, i) => n + (st.heroSide === i ? " (toi)" : "")).join(" contre ");
      $("ptxt").innerHTML = (st.tb ? "Pot 3-bet : " : "Pot relancé : ") + vs + "<small>Pot au flop " + st.pot + " bb · tapis restant " + st.stack + " bb · les autres joueurs ont foldé" + (st.heroSide == null ? " · tu n'es pas dans le coup : le solveur montre quand même la main entre ces deux joueurs" : "") + "</small>";
    } else if (st.end) {
      $("ptxt").innerHTML = st.end + "<small>Pour une autre main, clique sur Recommencer.</small>";
    } else {
      const me = st.seat === hp, fr = me ? preFreq(st) : null;
      let adv = "";
      if (fr && fr.both) adv = "<small>Ta main " + heroTxt() + " : " + (fr.c > 0.005 ? "call " + Math.round(100 * fr.c) + " % d'après les charts · " : "") + (fr.j > 0.5 ? "3-bet à tapis rentable d'après le modèle tapis ou fold" : "3-bet à tapis non rentable" + (fr.c > 0.005 ? "" : " : fold")) + "</small>";
      else if (fr) adv = "<small>Ta main " + heroTxt() + (fr.nash ? (st.jamOk ? " (tapis d'après un équilibre tapis ou fold, call d'après les charts) : " : " d'après l'équilibre push/fold : ") : " d'après les charts : ") + st.opts.filter(o => fr[o] > 0.005).sort((x, y) => fr[y] - fr[x]).map(o => actName(o, st.seat, st).toLowerCase() + " " + Math.round(100 * fr[o]) + " %").join(" · ") + (st.tb != null ? " (le 4-bet n'est pas géré)" : "") + (fr.nash && st.shover == null && st.opener == null ? " · à " + PF_MAX + " bb ou moins, le conseil est tapis ou fold" : "") + "</small>";
      else if (me) adv = "<small>Clique d'abord tes deux cartes pour avoir le conseil.</small>";
      $("ptxt").innerHTML = (me ? "À toi de parler en " + SEATS[st.seat] + "." : "Qu'a fait " + SEATS[st.seat] + " ?") + adv;
    }
    $("st-l0").textContent = "EV " + names[0]; $("st-l1").textContent = "EV " + names[1];
    updateRanges(); drawBilan();
    drawPf(st.shover != null ? st.shover + "-" + st.seat : st.seat != null && st.opener == null && st.short ? String(st.seat) : null);
    checkStale();
  }
  // ----- tableau push/fold (tapis courts) -----
  // le spot affiché à droite n'est valable que pour la saisie qui a servi au calcul
  const spotKey = () => [$("pre").value, $("depth").value, $("vdepth").value, $("hpos").value, $("hero").value, $("board").value].join("|");
  let solvedKey = null, staleNow = false;
  function checkStale() {
    const st = !!solver && !running && solvedKey !== spotKey();
    if (st === staleNow) return;
    staleNow = st; $("stale").hidden = !st; $("nodepanel").hidden = st;
    if (st) $("work").hidden = true; else render();
    drawBilan();
  }
  function drawPf(view) {
    const S = depthNow(), show = S <= PF_MAX;
    $("pfpanel").hidden = !show; if (!show) return;
    const n = nash(), hp = +$("hpos").value, sel = $("pf-view");
    const want = view || (sel.dataset.key === S + "|" + $("ante").checked ? sel.value : "") || (hp < 5 ? String(hp) : "4-5");
    let h = "";
    for (let p = 0; p < 5; p++) h += '<option value="' + p + '">Tapis de ' + SEATS[p] + ' · ' + pfPct(n.push[p]).toFixed(0) + ' % des mains</option>';
    for (let p = 0; p < 5; p++) for (let j = p + 1; j < 6; j++) h += '<option value="' + p + '-' + j + '">' + SEATS[j] + ' paie le tapis de ' + SEATS[p] + ' · ' + pfPct(n.call[p][j]).toFixed(0) + ' %</option>';
    sel.innerHTML = h; sel.value = want; if (!sel.value) sel.value = "0"; sel.dataset.key = S + "|" + $("ante").checked;
    const parts = sel.value.split("-").map(Number), r = parts.length === 1 ? n.push[parts[0]] : n.call[parts[0]][parts[1]], col = parts.length === 1 ? "var(--a-b3)" : "var(--a-pass)";
    const myKey = hero.length === 2 ? cellOf(Math.max(hero[0], hero[1]), Math.min(hero[0], hero[1])) : -1;
    $("pf-grid").innerHTML = Array.from(r, (f, k) => f < 0.03 ? '<div class="cell out' + (k === myKey ? ' me' : '') + '"><span class="lbl">' + cname(k) + '</span></div>'
      : '<div class="cell' + (k === myKey ? ' me' : '') + '" style="cursor:default" title="' + cname(k) + ' : ' + Math.round(100 * f) + ' %"><span class="fill" style="height:' + Math.min(100, 100 * f).toFixed(0) + '%;background:' + col + '"></span><span class="lbl">' + cname(k) + '</span></div>').join("");
    $("pf-title").textContent = "Push/fold à " + S + " bb" + ($("ante").checked ? ", avec ante" : ", sans ante");
  }
  $("pf-view").addEventListener("change", () => drawPf($("pf-view").value));
  // on réagit dès l'appui : si un champ de tapis vient d'être modifié, sa validation redessine la ligne et le clic serait perdu
  let plineT = 0;
  const pickPre = e => {
    const b = e.target.closest(".popt"); if (!b) return;
    if (e.type === "click" && performance.now() - plineT < 600) return;
    if (e.type === "pointerdown") plineT = performance.now();
    $("pre").value = $("pre").value.slice(0, +b.dataset.n) + b.dataset.a; drawPre();
  };
  $("pline").addEventListener("pointerdown", pickPre); $("pline").addEventListener("click", pickPre);
  $("p-undo").addEventListener("click", () => { $("pre").value = $("pre").value.slice(0, -1); drawPre(); });
  $("p-reset").addEventListener("click", () => { $("pre").value = ""; drawPre(); });
  for (const id of ["hpos", "depth", "vdepth"]) $(id).addEventListener("change", drawPre);
  function drawHero() {
    let h = "";
    for (let i = 0; i < 2; i++) h += i < hero.length ? '<span class="slot on s-' + SUITS[hero[i] & 3] + '">' + RANKS[hero[i] >> 2] + SYM[SUITS[hero[i] & 3]] + '</span>' : '<span class="slot"></span>';
    $("hslots").innerHTML = h; h = "";
    for (const su of [3, 2, 1, 0]) for (let r = 12; r >= 0; r--) { const c = r * 4 + su; h += '<button type="button" class="s-' + SUITS[su] + (hero.includes(c) ? ' on' : '') + '" data-c="' + c + '"' + (bd.includes(c) ? ' disabled' : '') + ' aria-label="' + cardStr(c) + '">' + RANKS[r] + '</button>'; }
    $("hdeck").innerHTML = h; $("hero").value = hero.map(cardStr).join(" ");
  }
  $("hdeck").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b || b.disabled) return;
    const c = +b.dataset.c, i = hero.indexOf(c);
    if (i >= 0) hero.splice(i, 1); else if (hero.length < 2) hero.push(c); else return;
    drawHero(); drawBoard(); drawPre();
  });
  $("h-clear").addEventListener("click", () => { hero = []; drawHero(); drawBoard(); drawPre(); });
  const SIZ = { simple: ["33", "66", "66", "50", "2"], std: ["33, 75", "50, 100", "33, 75, 150", "50", "2"], full: ["33, 66, 125", "33, 66, 125", "25, 66, 125, 200", "50, 100", "3"] };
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
    for (const su of [3, 2, 1, 0]) for (let r = 12; r >= 0; r--) { const c = r * 4 + su; h += '<button type="button" class="s-' + SUITS[su] + (bd.includes(c) ? ' on' : '') + '" data-c="' + c + '"' + (hero.includes(c) ? ' disabled' : '') + ' aria-label="' + cardStr(c) + '">' + RANKS[r] + '</button>'; }
    $("deck").innerHTML = h;
    $("board").value = bd.map(cardStr).join(" ");
    $("bd-what").textContent = bd.length < 3 ? "encore " + (3 - bd.length) + " carte" + (bd.length < 2 ? "s" : "") + " au moins" : ["départ au flop", "départ au turn", "départ à la river"][bd.length - 3];
  }
  function boardChanged() {
    drawBoard(); drawHero(); checkStale();
  }
  $("deck").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b || b.disabled) return;
    const c = +b.dataset.c, i = bd.indexOf(c);
    if (i >= 0) bd.splice(i, 1); else if (bd.length < 5) bd.push(c); else return;
    boardChanged();
  });
  $("bd-clear").addEventListener("click", () => { bd = []; boardChanged(); });
  document.querySelectorAll("[data-rand]").forEach(b => b.addEventListener("click", () => {
    const d = Array.from({ length: 52 }, (_, i) => i).filter(c => !hero.includes(c));
    for (let i = d.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1));[d[i], d[j]] = [d[j], d[i]]; }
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
  function markSizing() { document.querySelectorAll("#sizing .btn").forEach(b => { const s = SIZ[b.dataset.s]; b.classList.toggle("on", s[0] === $("bf").value && s[1] === $("bt").value && s[2] === $("br").value); }); }
  $("sizing").addEventListener("click", e => {
    const b = e.target.closest(".btn"); if (!b) return; const s = SIZ[b.dataset.s];
    $("bf").value = s[0]; $("bt").value = s[1]; $("br").value = s[2]; $("rx").value = s[3]; $("maxr").value = s[4]; markSizing();
  });
  for (const id of ["bf", "bt", "br"]) $(id).addEventListener("change", markSizing);

  // ----- navigation dans l'arbre -----
  $("spot").addEventListener("submit", e => { e.preventDefault(); solve(); });
  $("crumbs").addEventListener("click", e => { const b = e.target.closest(".crumb"); if (b) goTo(+b.dataset.s, +b.dataset.i); });
  $("acts").addEventListener("click", e => {
    const b = e.target.closest(".act"); if (!b || !cur || running) return;
    replayNote = ""; playAction(+b.dataset.a); render();
  });
  $("pickdeck").addEventListener("click", e => { const b = e.target.closest("button"); if (b && !b.disabled) deal(+b.dataset.c); });
  $("pick-rand").addEventListener("click", () => { const used = boardNow().concat(hero), free = []; for (let c = 0; c < 52; c++) if (!used.includes(c)) free.push(c); deal(free[Math.floor(Math.random() * free.length)]); });
  $("grid").addEventListener("click", e => {
    const b = e.target.closest("button.cell"); if (!b) return;
    const old = $("grid").querySelector(".sel"); if (old) old.classList.remove("sel");
    selKey = +b.dataset.k; b.classList.add("sel"); detail(selKey);
  });
  $("grid").addEventListener("mouseover", e => { const b = e.target.closest("button.cell"); if (b) detail(+b.dataset.k); });
  $("grid").addEventListener("mouseleave", () => { if (selKey != null) detail(selKey); });

  // ----- import d'une main Winamax -----
  function importHand() {
    const msg = t => { $("hh-msg").textContent = t; };
    if (running) { msg("Attends la fin du calcul en cours, ou arrête-le, avant d'importer une main."); return; }
    let h; try { h = parseWinamax($("hh").value); } catch (e) { msg(e.message); return; }
    const N = h.order.length, seatOf = n => 6 - N + h.order.indexOf(n), stackOf = n => h.players.find(p => p.name === n).stack;
    if (h.order.indexOf(h.hero) < 0) { msg("Ton pseudo (" + h.hero + ") n'est pas assis à cette table dans l'historique."); return; }
    const r1 = x => Math.round(x * 10) / 10;
    // joueurs qui ont mis des jetons volontairement avant le flop
    const inv = [...new Set(h.preflop.filter(a => a.type === "call" || a.type === "raise").map(a => a.name))];
    const two = inv.length === 2 ? inv : inv.length === 1 && inv[0] !== h.hero ? [inv[0], h.hero] : null;
    const eff = two ? Math.min(stackOf(two[0]), stackOf(two[1])) : Math.min(stackOf(h.hero), Math.max(...h.order.filter(n => n !== h.hero).map(stackOf)));
    hero = h.heroCards.slice(); $("hpos").value = String(seatOf(h.hero)); const vill = two ? two.find(n => n !== h.hero) || two[1] : null;
    $("depth").value = r1((two && two.includes(h.hero) ? stackOf(h.hero) : eff) / h.bb); $("vdepth").value = r1((two && two.includes(h.hero) ? stackOf(vill) : eff) / h.bb);
    // préflop : rejoué avec les actions que l'outil sait représenter
    const todo = {}; h.preflop.forEach(a => (todo[a.name] = todo[a.name] || []).push(a));
    let pre = "f".repeat(6 - N), bad = "";
    for (let g = 0; g < 14; g++) {
      const s = preState(pre); if (s.done || s.end) break;
      const a = (todo[h.order[s.seat - (6 - N)]] || []).shift(); let ch = null;
      if (!a || a.type === "fold") ch = "f";
      else if (a.type === "call") ch = s.opts.includes("k") ? "k" : "c";
      else if (a.type === "raise") ch = s.opener == null && s.shover == null ? (a.allin && s.opts.includes("a") ? "a" : "r") : (a.allin && s.opts.includes("j") ? "j" : "3");
      if (!ch || !s.opts.includes(ch)) { bad = "Le préflop de cette main sort de ce que l'outil sait rejouer (limp, 4-bet ou tapis non prévu). J'ai rempli tes cartes et ta position : termine le préflop à la main."; break; }
      pre += ch;
    }
    const alive = h.order.filter(n => !h.preflop.some(a => a.name === n && a.type === "fold") && (n === h.bbName || h.preflop.some(a => a.name === n)));
    if (!bad && h.flop && alive.length > 2) bad = "Cette main se joue à " + alive.length + " joueurs au flop : l'outil ne calcule que les pots à deux joueurs.";
    $("pre").value = bad ? pre.slice(0, 6 - N) : pre;
    bd = !bad && h.flop && h.flop.cards.length === 3 ? h.flop.cards.slice() : [];
    replay = null; replayNote = "";
    drawHero(); drawBoard(); drawPre();
    const head = "Main importée : " + h.hero + " en " + SEATS[seatOf(h.hero)] + ", " + r1(eff / h.bb) + " bb effectifs. ";
    if (bad) { msg(head + bad); return; }
    if (!pres.done) { msg(head + "La main s'arrête avant le flop : le conseil préflop est dans l'étape 2 et dans le bilan."); return; }
    if (bd.length !== 3) { msg(head + "Pas de flop dans cet historique."); return; }
    // pot et tapis exacts à l'arrivée au flop
    const put = {}; h.order.forEach(n => put[n] = h.posted[n] || 0);
    h.preflop.forEach(a => { if (a.type === "call") put[a.name] += a.amount; else if (a.type === "raise") put[a.name] = a.to; });
    const anteEach = h.antes / N, pl = pres.seats.map(sx => h.order[sx - (6 - N)]);
    $("pot").value = Math.round((h.antes + h.order.reduce((t, n) => t + put[n], 0)) / h.bb * 100) / 100;
    $("stack").value = Math.round(Math.max(0, Math.min(...pl.map(n => stackOf(n) - anteEach - put[n]))) / h.bb * 100) / 100;
    // actions après le flop, à rejouer une fois chaque street calculée
    const list = [];
    for (const st of ["flop", "turn", "river"]) {
      if (!h[st]) break;
      if (st !== "flop") list.push({ type: "card", card: h[st].cards[0] });
      for (const a of h[st].actions) { const side = pl.indexOf(a.name); if (side < 0) continue; list.push({ type: a.type, side, put: (a.to || 0) / h.bb, allin: a.allin, text: (a.type === "bet" ? "mise de " : a.type === "raise" ? "relance à " : a.type) + (a.to ? r1(a.to / h.bb) + " bb" : "") }); }
    }
    replay = list.length ? list : null; importHead = head;
    msg(head + "Calcul en cours, les actions de la main seront rejouées automatiquement.");
    solve();
  }
  $("hh-go").addEventListener("click", importHand);
  function start() {
    try { const m = $("hero").value.replace(/\s/g, ""); hero = m.length === 4 ? [parseCard(m.substr(0, 2)), parseCard(m.substr(2, 2))] : []; } catch (e) { hero = []; }
    try { bd = parseBoardN($("board").value); } catch (e) { bd = []; }
    drawHero(); drawBoard(); drawPre(); markSizing(); solve();
  }
  try { const bin = atob(ENGINE_B64); wasmBytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) wasmBytes[i] = bin.charCodeAt(i); } catch (e) { wasmBytes = null; }
  newEngine().then(ex => { if (!ex) wasmBytes = null; }, () => { wasmBytes = null; }).then(start);
})();
