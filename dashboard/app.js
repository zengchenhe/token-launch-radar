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
      chains: r[12], verdict: r[13], steps: r[14], raw: r[15]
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
        var shr = Math.abs(r.raw - r.mult) > 0.02 ? ', raw ×' + r.raw.toFixed(3) : '';
        parts.push('<span>' + esc(r.category) + ' ×' + r.mult.toFixed(3) + ' (' + r.comps + ' comps' + shr + ')</span>');
      }
      if (r.comps >= 1 && r.raw > 0 && (!worst || (r.raw - r.mult) / r.raw > (worst.raw - worst.mult) / worst.raw)) worst = r;
    });
    parts.sort();
    var example = worst ? ' Worked example from this board: ' + esc(worst.category) + ' has ' + worst.comps + ' live comparable' + (worst.comps === 1 ? '' : 's') + ', so its raw median ×' + worst.raw.toFixed(3) + ' is shrunk to the ×' + worst.mult.toFixed(3) + ' actually used — a single comparable never gets to crown the top of the board on its own.' : '';
    return '<section class="method"><h2>HOW THE VALUE IS BUILT</h2>' +
      '<p><code>implied = TVL × category multiple × growth adj × age adj</code></p>' +
      '<p>The multiple starts as the <b>median market-cap / TVL</b> of protocols in the same category whose token already trades, computed from this snapshot at run time (' + meta.live_priced + ' live comparables; all-market median ×' + meta.global_median_multiple.toFixed(3) + '). Each live ratio is winsorised at ×5 first — past the 95th percentile a ratio mostly reflects a tiny TVL denominator, not launch pricing. Then <b>every</b> category multiple is shrunk toward the all-market median as if the market contributed 9 extra comparables: used = (n × raw + 9 × global) / (n + 9). The prior is set where the confidence scale below turns “high” (10 comparables): under that bar, a category’s own median never outweighs the market prior. A deep category barely moves; a thin one is pulled hard toward the market, and every row shows its raw multiple, its used multiple and its comparable count, so the shrinkage is on the face of the board.' + example + ' Growth adj = 1 + clamp(7-day change, −30%, +50%) × 0.4 — one week moves value at most −12% / +20%. Age adj is a small step factor for time tracked with no token recorded: under 180 days ×0.90, under 2 years ×1.00, under 4 years ×1.06, beyond ×1.10, unknown listing date ×0.95.</p>' +
      '<p class="note">Honest limits: the live comparables are protocols that already succeeded in launching, so multiples carry survivor bias and read as “the market-cap scale of a comparable launch”, never a promised FDV or airdrop. listed_at is when DefiLlama began tracking a protocol, not proof of its full token-free history. “Records no token” is what the snapshot says — a protocol may still have a token its record does not carry. All ' + meta.pre_token + ' pre-token protocols are valued; the 40 watchlist names are guaranteed a seat, and the rest of the board is filled by implied value after screening out wrapped, staked or bridged products of tokens that already trade, version pools of other protocols, and exchange fronts — WBTC is Bitcoin on Ethereum, not a launch candidate.</p>' +
      '<div class="mults">Category multiples on this board: ' + parts.join('') + '</div></section>';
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
      '<td class="num mono">×' + r.mult.toFixed(3) + '<br><span class="conf-' + r.conf + '">' + (Math.abs(r.raw - r.mult) > 0.02 ? 'raw ×' + r.raw.toFixed(3) + ' · ' : '') + r.comps + ' comps · ' + r.conf + '</span></td>' +
      '<td class="num val">' + money(r.implied) + '</td>' +
      '<td><span class="badge ' + r.verdict + '">' + r.verdict.toUpperCase() + '</span></td></tr>';
  }

  function detailHtml(r) {
    var gf = gFactor(r.chg), af = aFactor(r.age);
    var steps = r.steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('');
    return '<section class="detail" id="detail"><button class="close" id="closeBtn">Close ✕</button>' +
      '<h3>' + esc(r.name) + ' <span class="badge ' + r.verdict + '">' + r.verdict.toUpperCase() + '</span>' + (r.wl ? ' <span class="badge wl">WATCHLIST</span>' : '') + '</h3>' +
      '<div class="sub">Rank #' + r.rank + ' · ' + esc(r.category) + ' · chains: ' + esc(r.chains) + ' · tracked ' + (r.age === null ? 'date unreported' : r.age + ' days') + ' with no token recorded</div>' +
      '<div class="breakdown">TVL <b>' + money(r.tvl) + '</b> × multiple <b>×' + r.mult.toFixed(3) + '</b> (raw category median ×' + r.raw.toFixed(3) + ', shrunk toward the all-market median because the category has ' + r.comps + ' live comparables, ' + r.conf + ' confidence) × growth adj <b>×' + gf.toFixed(3) + '</b> × age adj <b>×' + af.toFixed(2) + '</b> = implied <b>' + money(r.implied) + '</b></div>' +
      '<div>Farm plan — concrete steps, each with its cost and time:</div><ol class="steps">' + steps + '</ol></section>';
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
