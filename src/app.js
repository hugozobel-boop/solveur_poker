// Interface : saisie du spot, matrice 13x13, navigation dans l arbre
(function () {
  const $ = id => document.getElementById(id);
  const SYM = { c: "♣", d: "♦", h: "♥", s: "♠" };
  const cardTxt = c => '<span class="cd s-' + SUITS[c & 3] + '">' + RANKS[c >> 2] + SYM[SUITS[c & 3]] + '</span>';
  const cardTile = c => '<span class="card s-' + SUITS[c & 3] + '"><b>' + RANKS[c >> 2] + '</b><i>' + SYM[SUITS[c & 3]] + '</i></span>';
  const fmt = x => (Math.round(x * 100) / 100).toString();
  const who = p => p ? "IP" : "OOP";
  const cname = k => { const i = Math.floor(k / 13), j = k % 13; return i === j ? RANKS[12 - i] + RANKS[12 - i] : i < j ? RANKS[12 - i] + RANKS[12 - j] + "s" : RANKS[12 - j] + RANKS[12 - i] + "o"; };
  const FIELDS = ["board", "pot", "stack", "r0", "r1", "b0", "b1", "x0", "x1", "maxr", "iters", "target"];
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
  $("spot").addEventListener("submit", e => { e.preventDefault(); solve(); });
  $("board").addEventListener("input", showBoard);
  $("crumbs").addEventListener("click", e => { const b = e.target.closest(".crumb"); if (b) { path = path.slice(0, +b.dataset.i); render(); } });
  $("acts").addEventListener("click", e => { const b = e.target.closest(".act"); if (b) { path.push(+b.dataset.a); render(); } });
  $("grid").addEventListener("click", e => {
    const b = e.target.closest("button.cell"); if (!b) return;
    const old = $("grid").querySelector(".sel"); if (old) old.classList.remove("sel");
    selKey = +b.dataset.k; b.classList.add("sel"); detail(selKey);
  });
  $("grid").addEventListener("mouseover", e => { const b = e.target.closest("button.cell"); if (b) detail(+b.dataset.k); });
  $("grid").addEventListener("mouseleave", () => { if (selKey != null) detail(selKey); });
  showBoard(); solve();
})();
