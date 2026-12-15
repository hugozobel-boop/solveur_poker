// Interface : saisie rapide du spot, matrice 13x13, navigation dans l arbre
(function () {
  const $ = id => document.getElementById(id);
  const SYM = { c: "♣", d: "♦", h: "♥", s: "♠" };
  const cardTxt = c => '<span class="cd s-' + SUITS[c & 3] + '">' + RANKS[c >> 2] + SYM[SUITS[c & 3]] + '</span>';
  const cardTile = c => '<span class="card s-' + SUITS[c & 3] + '"><b>' + RANKS[c >> 2] + '</b><i>' + SYM[SUITS[c & 3]] + '</i></span>';
  const fmt = x => (Math.round(x * 100) / 100).toString();
  let names = ["OOP", "IP"];
  const who = p => names[p];
  const cname = k => { const i = Math.floor(k / 13), j = k % 13; return i === j ? RANKS[12 - i] + RANKS[12 - i] : i < j ? RANKS[12 - i] + RANKS[12 - j] + "s" : RANKS[12 - j] + RANKS[12 - i] + "o"; };
  const FIELDS = ["board", "pot", "stack", "r0", "r1", "b0", "b1", "x0", "x1", "maxr", "iters", "target", "scen", "line"];
  let solver = null, path = [], running = false, stopFlag = false, selKey = null, lastExpl = null, maxIt = 600, cur = null;

  try {
    const sv = JSON.parse(localStorage.getItem("river-solver-spot") || "null");
    if (sv) { FIELDS.forEach(f => { if (typeof sv[f] === "string") $(f).value = sv[f]; }); if (typeof sv.allin === "boolean") $("allin").checked = sv.allin; }
  } catch (e) {}
  function save() {
    try { const o = { allin: $("allin").checked }; FIELDS.forEach(f => o[f] = $(f).value); localStorage.setItem("river-solver-spot", JSON.stringify(o)); } catch (e) {}
  }
  function showBoard() {
    try { $("cards").innerHTML = parseBoard($("board").value).map(cardTile).join(""); } catch (e) { $("cards").innerHTML = ""; }
  }
  const nums = t => t.split(/[,;\s]+/).filter(Boolean).map(x => { const v = parseFloat(x); if (!(v > 0)) throw new Error("Taille de mise invalide : « " + x + " »."); return v; });
  function readCfg() {
    const pot = parseFloat($("pot").value), stack = parseFloat($("stack").value);
    if (!(pot > 0)) throw new Error("Le pot doit être supérieur à 0.");
    if (!(stack >= 0)) throw new Error("Le tapis restant doit être un nombre positif ou nul.");
    return { board: parseBoard($("board").value), pot, stack, ranges: [parseRange($("r0").value), parseRange($("r1").value)],
      bet: [nums($("b0").value), nums($("b1").value)], raise: [nums($("x0").value), nums($("x1").value)],
      allin: $("allin").checked, maxRaises: Math.max(0, parseInt($("maxr").value) || 0) };
  }
  function solve() {
    if (running) { stopFlag = true; return; }
    try { solver = new Solver(readCfg()); } catch (e) { $("err").textContent = e.message; return; }
    $("err").textContent = ""; save(); showBoard();
    path = []; selKey = null; lastExpl = null;
    maxIt = Math.max(1, parseInt($("iters").value) || 600);
    const target = parseFloat($("target").value) || 0;
    running = true; stopFlag = false; $("go").textContent = "Arrêter le calcul";
    let nextCheck = 20;
    (function step() {
      const t0 = performance.now(); let checked = false;
      while (performance.now() - t0 < 40 && solver.iter < maxIt && !checked) {
        solver.iterate(1);
        if (solver.iter >= nextCheck) { lastExpl = solver.exploitability(); nextCheck = solver.iter + 40; checked = true; if (lastExpl <= target) stopFlag = true; }
      }
      if (stopFlag || solver.iter >= maxIt) {
        lastExpl = solver.exploitability(); running = false; $("go").textContent = "Résoudre"; $("prog").style.width = "100%"; render();
      } else {
        $("st-iter").textContent = solver.iter; $("prog").style.width = (100 * solver.iter / maxIt) + "%";
        if (checked) render();
        setTimeout(step, 0);
      }
    })();
  }
  function color(nd, ai) {
    const a = nd.actions[ai];
    if (a.kind === 'fold') return "var(--a-fold)";
    if (a.kind === 'check' || a.kind === 'call') return "var(--a-pass)";
    if (a.allin) return "var(--a-b4)";
    const ag = nd.actions.filter(x => (x.kind === 'bet' || x.kind === 'raise') && !x.allin), k = ag.indexOf(a);
    return "var(--a-b" + (ag.length === 1 ? 2 : 1 + Math.round(k / (ag.length - 1) * 2)) + ")";
  }
  function render() {
    if (!solver) return;
    const v = solver.view(path), nd = v.node;
    $("st-iter").textContent = solver.iter;
    $("st-expl").textContent = lastExpl == null ? "…" : Math.max(0, lastExpl).toFixed(3) + " % du pot";
    $("st-ev0").textContent = solver.totalValue(0, false).toFixed(2) + " bb";
    $("st-ev1").textContent = solver.totalValue(1, false).toFixed(2) + " bb";
    $("st-n").textContent = solver.n[0] + " / " + solver.n[1];
    let h = '<button type="button" class="crumb' + (path.length ? '' : ' cur') + '" data-i="0">Début</button>', n = solver.root;
    path.forEach((ai, i) => {
      h += '<span class="sep">›</span><button type="button" class="crumb' + (i === path.length - 1 ? ' cur' : '') + '" data-i="' + (i + 1) + '">' + who(n.player) + ' ' + n.actions[ai].label + '</button>';
      n = n.actions[ai].child;
    });
    $("crumbs").innerHTML = h;
    if (nd.terminal) {
      cur = null;
      $("info").innerHTML = nd.terminal === 'fold'
        ? '<span class="who">' + who(nd.winner) + '</span>remporte le pot, son adversaire a foldé. Reviens en arrière avec le fil ci-dessus.'
        : 'Showdown pour un pot de <b>' + fmt(v.pot) + ' bb</b>. Reviens en arrière avec le fil ci-dessus.';
      $("acts").innerHTML = ""; $("mix").hidden = true; $("work").hidden = true; return;
    }
    $("work").hidden = false; $("mix").hidden = false;
    const p = nd.player, np = solver.n[p], nA = nd.actions.length, toCall = nd.c[1 - p] - nd.c[p];
    $("info").innerHTML = '<span class="who">' + who(p) + '</span>doit parler · pot <b>' + fmt(v.pot) + ' bb</b>' + (toCall > 0 ? ' · <b>' + fmt(toCall) + ' bb</b> à payer' : '');
    let wsum = 0; const tot = new Array(nA).fill(0);
    for (let x = 0; x < np; x++) { wsum += v.weight[x]; for (let a = 0; a < nA; a++) tot[a] += v.weight[x] * v.strat[a * np + x]; }
    const pct = tot.map(t => wsum > 0 ? 100 * t / wsum : 0);
    $("mix").innerHTML = pct.map((q, ai) => '<i style="width:' + q.toFixed(2) + '%;background:' + color(nd, ai) + '"></i>').join("");
    $("acts").innerHTML = nd.actions.map((a, ai) => {
      const extra = a.kind === 'bet' ? Math.round(a.pctPot * 100) + " % du pot" : a.kind === 'raise' ? "relance" : "&nbsp;";
      return '<button type="button" class="act" data-a="' + ai + '" style="--c:' + color(nd, ai) + '"><span>' + a.label + '</span><b>' + pct[ai].toFixed(1) + ' %</b><small>' + extra + '</small></button>';
    }).join("");
    const cells = Array.from({ length: 169 }, () => ({ cnt: 0, reach: 0, fr: new Array(nA).fill(0), hands: [] }));
    solver.hands[p].forEach((hd, x) => {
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
    if (!cur || !cur.cells[k] || !cur.cells[k].cnt) return;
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
  const SCEN = {
    "btn-bb": { n: ["BB", "BTN"], pot: 5.5, stack: 97.5, r: [R.bbVsBtn, R.btnOpen] },
    "co-bb": { n: ["BB", "CO"], pot: 5.5, stack: 97.5, r: [R.bbVsCo, R.coOpen] },
    "utg-bb": { n: ["BB", "UTG"], pot: 5.5, stack: 97.5, r: [R.bbVsUtg, R.utgOpen] },
    "sb-bb": { n: ["SB", "BB"], pot: 6, stack: 97, r: [R.sbOpen, R.bbVsSb] },
    "3b-bb-btn": { n: ["BB", "BTN"], pot: 22.5, stack: 89, r: [R.bb3b, R.btnCallBb] },
    "3b-sb-btn": { n: ["SB", "BTN"], pot: 23, stack: 89, r: [R.sb3b, R.btnCallSb] },
    "3b-btn-co": { n: ["CO", "BTN"], pot: 16.5, stack: 92.5, r: [R.coCall, R.btn3b] }
  };
  const LINES = { xx: [0, 0], bx: [.33, 0], xb: [0, .75], bb: [.33, .75], hh: [.75, .75] };
  const SIZ = { simple: ["75", "60"], std: ["33, 75, 150", "60"], full: ["25, 50, 75, 125, 200", "50, 100"] };
  const cellOf = (a, b) => { const i = 12 - (a >> 2), j = 12 - (b >> 2); return i === j ? i * 13 + i : (a & 3) === (b & 3) ? i * 13 + j : j * 13 + i; };
  const ccount = k => { const i = Math.floor(k / 13), j = k % 13; return i === j ? 6 : i < j ? 4 : 12; };
  function classWeights(txt) {
    const w = new Float64Array(169);
    for (const [key, x] of parseRange(txt)) { const k = cellOf(Math.floor(key / 52), key % 52); w[k] += x / ccount(k); }
    return w;
  }
  const toText = w => Array.from(w, (x, k) => x < 0.005 ? null : cname(k) + (x > 0.995 ? "" : ":" + parseFloat(x.toFixed(2)))).filter(Boolean).join(",");
  const combos = w => w.reduce((s, x, k) => s + x * ccount(k), 0);
  function setNames() {
    const s = SCEN[$("scen").value];
    names = s ? s.n.slice() : ["OOP", "IP"];
    $("st-l0").textContent = "EV " + names[0]; $("st-l1").textContent = "EV " + names[1];
  }
  function applyLine() {
    const s = SCEN[$("scen").value]; if (!s) return;
    let pot = s.pot, stack = s.stack;
    for (const f of LINES[$("line").value] || [0, 0]) { const bet = Math.min(stack, pot * f); pot += 2 * bet; stack -= bet; }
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
  // board cliquable
  let bd = [];
  function drawBoard() {
    let h = "";
    for (let i = 0; i < 5; i++) h += i < bd.length ? '<span class="slot on s-' + SUITS[bd[i] & 3] + '">' + RANKS[bd[i] >> 2] + SYM[SUITS[bd[i] & 3]] + '</span>' : '<span class="slot"></span>';
    $("slots").innerHTML = h;
    h = "";
    for (const su of [3, 2, 1, 0]) for (let r = 12; r >= 0; r--) { const c = r * 4 + su; h += '<button type="button" class="s-' + SUITS[su] + (bd.includes(c) ? ' on' : '') + '" data-c="' + c + '" aria-label="' + cardStr(c) + '">' + RANKS[r] + '</button>'; }
    $("deck").innerHTML = h;
    $("board").value = bd.map(cardStr).join(" ");
    showBoard();
  }
  $("deck").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    const c = +b.dataset.c, i = bd.indexOf(c);
    if (i >= 0) bd.splice(i, 1); else if (bd.length < 5) bd.push(c); else return;
    drawBoard();
  });
  $("bd-clear").addEventListener("click", () => { bd = []; drawBoard(); });
  $("bd-rand").addEventListener("click", () => {
    const d = Array.from({ length: 52 }, (_, i) => i);
    for (let i = 51; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1));[d[i], d[j]] = [d[j], d[i]]; }
    bd = d.slice(0, 5); drawBoard();
  });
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
  $("line").addEventListener("change", applyLine);
  function markSizing() { document.querySelectorAll("#sizing .btn").forEach(b => b.classList.toggle("on", SIZ[b.dataset.s][0] === $("b0").value && $("b1").value === $("b0").value)); }
  $("sizing").addEventListener("click", e => {
    const b = e.target.closest(".btn"); if (!b) return; const s = SIZ[b.dataset.s];
    $("b0").value = $("b1").value = s[0]; $("x0").value = $("x1").value = s[1]; markSizing();
  });
  $("b0").addEventListener("change", markSizing); $("b1").addEventListener("change", markSizing);
  function initSetup() {
    setNames();
    if (!$("r0").value.trim() || !$("r1").value.trim()) applyScen(); else updateRanges();
    try { bd = parseBoard($("board").value); } catch (e) { bd = []; }
    drawBoard(); markSizing();
  }

  $("spot").addEventListener("submit", e => { e.preventDefault(); solve(); });
    $("crumbs").addEventListener("click", e => { const b = e.target.closest(".crumb"); if (b) { path = path.slice(0, +b.dataset.i); render(); } });
  $("acts").addEventListener("click", e => { const b = e.target.closest(".act"); if (b) { path.push(+b.dataset.a); render(); } });
  $("grid").addEventListener("click", e => {
    const b = e.target.closest("button.cell"); if (!b) return;
    const old = $("grid").querySelector(".sel"); if (old) old.classList.remove("sel");
    selKey = +b.dataset.k; b.classList.add("sel"); detail(selKey);
  });
  $("grid").addEventListener("mouseover", e => { const b = e.target.closest("button.cell"); if (b) detail(+b.dataset.k); });
  $("grid").addEventListener("mouseleave", () => { if (selKey != null) detail(selKey); });
  initSetup(); solve();
})();
