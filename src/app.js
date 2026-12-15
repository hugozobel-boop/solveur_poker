// Interface : saisie du spot, matrice 13x13, navigation dans l arbre
(function () {
  const $ = id => document.getElementById(id);
  const SYM = { c: "♣", d: "♦", h: "♥", s: "♠" };
  const cardHtml = c => { const s = SUITS[c & 3]; return '<span class="cd' + (s === 'h' || s === 'd' ? ' red' : '') + '">' + RANKS[c >> 2] + SYM[s] + '</span>'; };
  const fmt = x => (Math.round(x * 100) / 100).toString();
  const FIELDS = ["board", "pot", "stack", "r0", "r1", "b0", "b1", "x0", "x1", "maxr", "iters", "target"];
  let solver = null, path = [], running = false, stopFlag = false, selKey = null, lastExpl = null, maxIt = 600;

  try {
    const sv = JSON.parse(localStorage.getItem("river-solver-spot") || "null");
    if (sv) { FIELDS.forEach(f => { if (typeof sv[f] === "string") $(f).value = sv[f]; }); if (typeof sv.allin === "boolean") $("allin").checked = sv.allin; }
  } catch (e) {}
  function save() {
    try { const o = { allin: $("allin").checked }; FIELDS.forEach(f => o[f] = $(f).value); localStorage.setItem("river-solver-spot", JSON.stringify(o)); } catch (e) {}
  }
  function showBoard() {
    try { $("cards").innerHTML = parseBoard($("board").value).map(cardHtml).join(""); } catch (e) { $("cards").innerHTML = ""; }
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
    const v = solver.view(path), nd = v.node, who = p => p ? "IP" : "OOP";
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
      $("info").innerHTML = nd.terminal === 'fold'
        ? "Fin de la main : <b>" + who(nd.winner) + "</b> remporte le pot, son adversaire a foldé. Reviens en arrière avec le fil ci-dessus."
        : "Fin de la main : showdown pour un pot de <b>" + fmt(v.pot) + " bb</b>. Reviens en arrière avec le fil ci-dessus.";
      $("acts").innerHTML = ""; $("work").hidden = true; return;
    }
    $("work").hidden = false;
    const p = nd.player, np = solver.n[p], nA = nd.actions.length, toCall = nd.c[1 - p] - nd.c[p];
    $("info").innerHTML = "<b>" + who(p) + "</b> doit parler. Pot : <b>" + fmt(v.pot) + " bb</b>" + (toCall > 0 ? ", " + fmt(toCall) + " bb à payer." : ".");
    let wsum = 0; const tot = new Array(nA).fill(0);
    for (let x = 0; x < np; x++) { wsum += v.weight[x]; for (let a = 0; a < nA; a++) tot[a] += v.weight[x] * v.strat[a * np + x]; }
    $("acts").innerHTML = nd.actions.map((a, ai) => {
      const extra = a.kind === 'bet' ? " · " + Math.round(a.pctPot * 100) + " % pot" : "";
      return '<button type="button" class="act" data-a="' + ai + '"><i style="background:' + color(nd, ai) + '"></i><b>' + a.label + '</b><span>' + (wsum > 0 ? (100 * tot[ai] / wsum).toFixed(1) : "0.0") + ' %' + extra + '</span></button>';
    }).join("");
    // matrice
    const cells = Array.from({ length: 169 }, () => ({ cnt: 0, reach: 0, fr: new Array(nA).fill(0), hands: [] }));
    solver.hands[p].forEach((hd, x) => {
      const ra = hd.a >> 2, rb = hd.b >> 2, i = 12 - ra, j = 12 - rb, suited = (hd.a & 3) === (hd.b & 3);
      const c = cells[ra === rb ? i * 13 + i : suited ? i * 13 + j : j * 13 + i], r = v.reach[p][x];
      c.cnt++; c.reach += r; c.hands.push(x);
      for (let a = 0; a < nA; a++) c.fr[a] += r * v.strat[a * np + x];
    });
    if (selKey == null || !cells[selKey].cnt) { let best = -1; cells.forEach((c, k) => { if (c.reach > best && c.cnt) { best = c.reach; selKey = k; } }); }
    const name = k => { const i = Math.floor(k / 13), j = k % 13; return i === j ? RANKS[12 - i] + RANKS[12 - i] : i < j ? RANKS[12 - i] + RANKS[12 - j] + "s" : RANKS[12 - j] + RANKS[12 - i] + "o"; };
    $("grid").innerHTML = cells.map((c, k) => {
      if (!c.cnt) return '<div class="cell out"><span class="lbl">' + name(k) + '</span></div>';
      let g = "", acc = 0;
      if (c.reach > 1e-9) {
        const st = [];
        for (let a = 0; a < nA; a++) { const w = 100 * c.fr[a] / c.reach; if (w > 0.05) { st.push(color(nd, a) + " " + acc.toFixed(1) + "% " + (acc + w).toFixed(1) + "%"); acc += w; } }
        g = '<span class="fill" style="height:' + Math.min(100, 100 * c.reach / c.cnt).toFixed(1) + '%;background:linear-gradient(90deg,' + st.join(",") + ')"></span>';
      }
      return '<button type="button" class="cell' + (k === selKey ? ' sel' : '') + '" data-k="' + k + '" aria-label="' + name(k) + '">' + g + '<span class="lbl">' + name(k) + '</span></button>';
    }).join("");
    // détail
    $("dt-title").textContent = "Détail de " + name(selKey) + " (" + who(p) + ")";
    let t = "<tr><th>Combo</th><th>Présence</th><th>EV</th>" + nd.actions.map((a, ai) => '<th><span class="sw" style="background:' + color(nd, ai) + '"></span>' + a.label + '</th>').join("") + "</tr>";
    cells[selKey].hands.sort((x, y) => v.reach[p][y] - v.reach[p][x]).forEach(x => {
      const hd = solver.hands[p][x], ev = v.ev[x];
      t += "<tr><td>" + cardHtml(hd.a) + cardHtml(hd.b) + "</td><td>" + (100 * v.reach[p][x]).toFixed(0) + " %</td><td>" + (ev == null ? "–" : ev.toFixed(2)) + "</td>" +
        nd.actions.map((a, ai) => "<td>" + (100 * v.strat[ai * np + x]).toFixed(0) + " %<br><small>" + (v.evAct[ai][x] == null ? "–" : v.evAct[ai][x].toFixed(2)) + "</small></td>").join("") + "</tr>";
    });
    $("detail").innerHTML = t;
  }
  $("spot").addEventListener("submit", e => { e.preventDefault(); solve(); });
  $("board").addEventListener("input", showBoard);
  $("crumbs").addEventListener("click", e => { const b = e.target.closest(".crumb"); if (b) { path = path.slice(0, +b.dataset.i); render(); } });
  $("acts").addEventListener("click", e => { const b = e.target.closest(".act"); if (b) { path.push(+b.dataset.a); render(); } });
  $("grid").addEventListener("click", e => { const b = e.target.closest("button.cell"); if (b) { selKey = +b.dataset.k; render(); } });
  showBoard(); solve();
})();
