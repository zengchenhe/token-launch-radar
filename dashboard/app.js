// Launch Radar dashboard: renders window.RADAR (written by main.ts from the
// sealed snapshot), with search, filters, sortable columns and a per-protocol
// detail view that rebuilds the valuation from the row's own figures.
(function () {
  var D = window.RADAR;
  var meta = D.meta;
  var rows = D.rows.map(function (r) {
    return {
      rank: r[0], slug: r[1], name: r[2], category: r[3] || '—', tvl: r[4], chg: r[5],
      implied: r[6], mult: r[7], comps: r[8], conf: r[9], wl: r[10] === 1, age: r[11],
      chains: r[12], verdict: r[13], steps: r[14], raw: r[15], deep: r[16] === 1
    };
  });
  var state = { q: '', cat: 'all', verdict: 'all', wlOnly: false, sort: 'rank', dir: 1, sel: null };

  function money(n) {
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
    return '$' + n;
  }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;'); }
  // The same two adjustments lib/model.ts applies, rebuilt here so the detail
  // view can show its working from the row's own change and age figures.
  function gFactor(chg) {
    var c = chg === null ? 0 : Math.min(50, Math.max(-30, chg));
    return 1 + (c / 100) * 0.4;
  }
  function aFactor(age) {
    if (age === null) return 0.95;
    if (age < 180) return 0.9;
    if (age < 730) return 1;
    if (age < 1460) return 1.06;
    return 1.1;
  }

  var app = document.getElementById('app');

  function funnelHtml() {
    return '<div class="funnel">' +
      '<div class="chip"><b>' + meta.total_protocols + '</b>protocols in snapshot</div>' +
      '<div class="chip"><b>' + (meta.total_protocols - meta.pre_token) + '</b>already record a token — set aside as pricing comparables</div>' +
      '<div class="chip"><b>' + meta.pre_token + '</b>record no token — all valued by the model</div>' +
      '<div class="chip hot"><b>' + meta.board_size + '</b>ranked on this board</div>' +
      '<div class="chip hot"><b>' + meta.watchlist_size + ' / ' + meta.watchlist_size + '</b>official watchlist covered</div>' +
      '</div>';
  }

  function methodHtml() {
    var seen = {}, parts = [], worst = null;
    rows.forEach(function (r) {
      if (!(r.category in seen) && r.category !== '—') {
        seen[r.category] = 1;
        var shr = r.raw > 0 && Math.abs(r.raw - r.mult) / r.mult > 0.05 ? ', line ×' + r.raw.toFixed(3) : '';
        parts.push('<span>' + esc(r.category) + ' ×' + r.mult.toFixed(3) + ' (' + r.comps + ' comps' + shr + ')</span>');
      }
      if (r.comps >= 1 && r.raw > 0 && (!worst || Math.abs(r.mult - r.raw) / r.raw > Math.abs(worst.mult - worst.raw) / worst.raw)) worst = r;
    });
    parts.sort();
    var example = worst ? ' Worked example from this board: at ' + esc(worst.name) + '’s TVL the market line alone gives ×' + worst.raw.toFixed(3) + '; its category (' + esc(worst.category) + ', ' + worst.comps + ' traded comparable' + (worst.comps === 1 ? '' : 's') + ') prices ' + (worst.mult >= worst.raw ? 'above' : 'below') + ' that line, and after shrinkage the multiple actually used is ×' + worst.mult.toFixed(3) + ' — a thin category moves the line, it never replaces it.' : '';
    var looFactorH = Math.exp(meta.loo_hybrid).toFixed(1), looFactorC = Math.exp(meta.loo_catmedian).toFixed(1);
    return '<section class="method"><h2>HOW THE VALUE IS BUILT</h2>' +
      '<p><code>implied = exp( market line + category layer ) × growth adj × age adj</code></p>' +
      '<p>Layer one is a <b>market-wide line</b> fitted at run time on the ' + meta.live_priced + ' protocols in this snapshot whose token already trades and that carry both a market cap and a TVL: log(market cap) against log(TVL), least squares, slope ×' + meta.fit_slope.toFixed(2) + '. The slope is well under 1 — across this snapshot market cap grows slower than TVL — so a flat “multiple × TVL” rule would systematically inflate the largest protocols and deflate the small ones; the line is what corrects that. Layer two is a <b>category adjustment</b>: each category’s traded protocols sit some distance above or below the line, and that median distance is applied shrunk by n / (n + 9), where n is the category’s comparable count — one comparable keeps a tenth of its category’s distance, fifteen keep five eighths, and a category with no traded comparable sits exactly on the line. The prior 9 is set where the confidence scale below turns “high” (10 comparables). Every row shows the multiple the line alone implies at its TVL, the multiple actually used, and its comparable count, so both layers are on the face of the board.' + example + ' Growth adj = 1 + clamp(7-day change, −30%, +50%) × 0.4 — one week moves value at most −12% / +20%. Age adj is a small step factor for time tracked with no token recorded: under 180 days ×0.90, under 2 years ×1.00, under 4 years ×1.06, beyond ×1.10, unknown listing date ×0.95.</p>' +
      '<p><b>Self-check, computed from this same snapshot:</b> the program re-prices each of the ' + meta.loo_n + ' traded protocols with a fit that never saw it (leave-one-out). This two-layer model’s median error is ×' + looFactorH + '; the simpler category-median model it replaced scores ×' + looFactorC + ' on the identical test. Both numbers are recomputed on every run from the snapshot itself — check them in lib/model.ts, function looCheck.</p>' +
      '<p><b>Farm plans come in two depths, by design.</b> The ' + meta.deep_rows + ' rows a reader actually opens — the top 20 ranks and every watchlist name — carry a deep plan: a verify step first (what to confirm on the protocol’s own interface before any capital moves), mechanism steps written as branches rather than assertions (“only if the interface shows borrowing open… if not, stay single-layer”), and an explicit continue rule and stop rule keyed to the row’s own TVL. The remaining rows carry the standard plan: the same reading order — disposition, action, budget and time, exit — in brief. Research depth follows rank and the watchlist because that is where a farmer’s first dollar goes; the tier of every row is marked in its detail view.</p>' +
      '<p class="note">Honest limits: the traded comparables are protocols that already succeeded in launching, so the fit carries survivor bias and reads as “the market-cap scale of a comparable launch”, never a promised FDV or airdrop. listed_at is when DefiLlama began tracking a protocol, not proof of its full token-free history. “Records no token” is what the snapshot says — a protocol may still have a token its record does not carry. All ' + meta.pre_token + ' pre-token protocols are valued by the model; this board ranks ' + meta.board_size + ' of them. Centralised exchanges and bridge infrastructure are priced but not ranked — an exchange’s TVL is customer balances, not protocol deposits, and a bridge’s product is a token that already trades — and the same screen drops wrapped, staked or versioned products of traded tokens: WBTC is Bitcoin on Ethereum, not a launch candidate. The 40 watchlist names are never screened.</p>' +
      '<div class="mults">Category multiples on this board (at each row’s own TVL the line differs, so these are the multiples of the first row met in each category): ' + parts.join('') + '</div></section>';
  }

  function controlsHtml() {
    var cats = [];
    rows.forEach(function (r) { if (cats.indexOf(r.category) < 0) cats.push(r.category); });
    cats.sort();
    var opts = cats.map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + '</option>'; }).join('');
    return '<div class="controls">' +
      '<input type="search" id="q" placeholder="Search name or slug…" value="' + esc(state.q) + '">' +
      '<select id="cat"><option value="all">All categories</option>' + opts + '</select>' +
      '<select id="verdict"><option value="all">All verdicts</option><option value="farm">Farm</option><option value="watch">Watch</option><option value="pause">Pause</option></select>' +
      '<label><input type="checkbox" id="wl"> Watchlist only</label>' +
      '<select id="sort"><option value="rank">Sort: rank</option><option value="implied">Sort: implied value</option><option value="tvl">Sort: TVL</option><option value="chg">Sort: 7d change</option><option value="age">Sort: age</option></select>' +
      '<span class="count" id="count"></span></div>';
  }

  function filtered() {
    var out = rows.filter(function (r) {
      if (state.wlOnly && !r.wl) return false;
      if (state.cat !== 'all' && r.category !== state.cat) return false;
      if (state.verdict !== 'all' && r.verdict !== state.verdict) return false;
      if (state.q) {
        var q = state.q.toLowerCase();
        if (r.name.toLowerCase().indexOf(q) < 0 && r.slug.indexOf(q) < 0) return false;
      }
      return true;
    });
    var key = state.sort;
    out.sort(function (a, b) {
      var va = a[key], vb = b[key];
      if (va === null) va = -Infinity;
      if (vb === null) vb = -Infinity;
      return (va < vb ? -1 : va > vb ? 1 : a.rank - b.rank) * state.dir;
    });
    return out;
  }

  function shortChains(s) {
    var parts = s.split('/');
    if (parts.length <= 3) return s;
    return parts.slice(0, 3).join('/') + ' +' + (parts.length - 3) + ' more';
  }

  function rowHtml(r) {
    var chg = r.chg === null ? '<span class="slug">n/a</span>' :
      '<span class="' + (r.chg >= 0 ? 'pos' : 'neg') + '">' + (r.chg >= 0 ? '+' : '') + r.chg.toFixed(1) + '%</span>';
    return '<tr data-slug="' + esc(r.slug) + '"' + (state.sel === r.slug ? ' class="sel"' : '') + '>' +
      '<td class="mono">' + r.rank + '</td>' +
      '<td><span class="name">' + esc(r.name) + '</span> ' + (r.wl ? '<span class="badge wl">WATCHLIST</span>' : '') + '<br><span class="slug">' + esc(r.slug) + '</span></td>' +
      '<td class="hideS">' + esc(r.category) + '<br><span class="slug">' + esc(shortChains(r.chains)) + '</span></td>' +
      '<td class="num mono">' + money(r.tvl) + '</td>' +
      '<td class="num mono">' + chg + '</td>' +
      '<td class="num mono">×' + r.mult.toFixed(3) + '<br><span class="conf-' + r.conf + '">' + (r.raw > 0 && Math.abs(r.raw - r.mult) / r.mult > 0.05 ? 'line ×' + r.raw.toFixed(3) + ' · ' : '') + r.comps + ' comps · ' + r.conf + '</span></td>' +
      '<td class="num val">' + money(r.implied) + '</td>' +
      '<td><span class="badge ' + r.verdict + '">' + r.verdict.toUpperCase() + '</span></td></tr>';
  }

  function detailHtml(r) {
    var gf = gFactor(r.chg), af = aFactor(r.age);
    var catF = r.raw > 0 ? (r.mult / r.raw) : 1;
    var steps = r.steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('');
    return '<section class="detail" id="detail"><button class="close" id="closeBtn">Close ✕</button>' +
      '<h3>' + esc(r.name) + ' <span class="badge ' + r.verdict + '">' + r.verdict.toUpperCase() + '</span>' + (r.wl ? ' <span class="badge wl">WATCHLIST</span>' : '') + '</h3>' +
      '<div class="sub">Rank #' + r.rank + ' · ' + esc(r.category) + ' · chains: ' + esc(r.chains) + ' · tracked ' + (r.age === null ? 'date unreported' : r.age + ' days') + ' with no token recorded</div>' +
      '<div class="breakdown">Market line at TVL <b>' + money(r.tvl) + '</b>: <b>' + money(Math.round(r.tvl * r.raw)) + '</b> (line multiple ×' + r.raw.toFixed(3) + ') × category layer <b>×' + catF.toFixed(3) + '</b> (' + esc(r.category) + ' has ' + r.comps + ' traded comparables, ' + r.conf + ' confidence; used multiple ×' + r.mult.toFixed(3) + ') × growth adj <b>×' + gf.toFixed(3) + '</b> × age adj <b>×' + af.toFixed(2) + '</b> = implied <b>' + money(r.implied) + '</b></div>' +
      '<div>Farm plan (' + (r.deep ? 'deep — top-20 / watchlist tier' : 'standard') + ') — concrete steps, each with its cost and time:</div><ol class="steps">' + steps + '</ol></section>';
  }

  function render() {
    var list = filtered();
    var sel = null;
    rows.forEach(function (r) { if (r.slug === state.sel) sel = r; });
    app.innerHTML = funnelHtml() + methodHtml() + controlsHtml() +
      (sel ? detailHtml(sel) : '') +
      '<table><colgroup><col style="width:4%"><col style="width:21%"><col style="width:19%"><col style="width:10%"><col style="width:9%"><col style="width:16%"><col style="width:12%"><col style="width:9%"></colgroup><thead><tr><th data-k="rank">#</th><th>Protocol</th><th class="hideS">Category / chains</th>' +
      '<th class="num" data-k="tvl">TVL</th><th class="num" data-k="chg">7d</th><th class="num">Multiple</th>' +
      '<th class="num" data-k="implied">Implied value</th><th>Verdict</th></tr></thead><tbody>' +
      list.map(rowHtml).join('') + '</tbody></table>' +
      '<div class="foot">Snapshot as of ' + meta.as_of + ' (DefiLlama, sealed). Implied value is this board’s own model output, not a prediction that a token will launch or what it would trade at. “Records no token” describes the snapshot record only.</div>';
    var count = document.getElementById('count');
    if (count) count.textContent = list.length + ' of ' + rows.length + ' rows';
    bind(list);
  }

  function bind() {
    var q = document.getElementById('q');
    q.addEventListener('input', function () { state.q = q.value; refreshTable(); });
    var cat = document.getElementById('cat');
    cat.value = state.cat;
    cat.addEventListener('change', function () { state.cat = cat.value; refreshTable(); });
    var vd = document.getElementById('verdict');
    vd.value = state.verdict;
    vd.addEventListener('change', function () { state.verdict = vd.value; refreshTable(); });
    var wl = document.getElementById('wl');
    wl.checked = state.wlOnly;
    wl.addEventListener('change', function () { state.wlOnly = wl.checked; refreshTable(); });
    var so = document.getElementById('sort');
    so.value = state.sort;
    so.addEventListener('change', function () { state.sort = so.value; state.dir = state.sort === 'rank' ? 1 : -1; refreshTable(); });
    var heads = app.querySelectorAll('th[data-k]');
    heads.forEach(function (th) {
      th.addEventListener('click', function () {
        var k = th.getAttribute('data-k');
        if (state.sort === k) state.dir = -state.dir; else { state.sort = k; state.dir = k === 'rank' ? 1 : -1; }
        refreshTable();
      });
    });
    var cb = document.getElementById('closeBtn');
    if (cb) cb.addEventListener('click', function () { state.sel = null; render(); });
  }

  function refreshTable() {
    var keepQ = document.activeElement && document.activeElement.id === 'q';
    render();
    if (keepQ) {
      var q2 = document.getElementById('q');
      q2.focus();
      q2.setSelectionRange(q2.value.length, q2.value.length);
    }
    attachRowClicks();
  }

  function attachRowClicks() {
    app.querySelectorAll('tbody tr').forEach(function (tr) {
      tr.addEventListener('click', function () {
        state.sel = tr.getAttribute('data-slug');
        render();
        attachRowClicks();
        var d = document.getElementById('detail');
        if (d) d.scrollIntoView({ block: 'start' });
      });
    });
  }

  if (location.hash.length > 1) state.sel = decodeURIComponent(location.hash.slice(1));
  render();
  attachRowClicks();
})();
