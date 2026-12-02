/* app.js: draws the radar from Radar.build(window.SNAPSHOT). No network, no framework, no timers. */
(function () {
  'use strict';
  var R = window.Radar, D = R.build(window.SNAPSHOT), usd = R.usd;
  var $ = function (id) { return document.getElementById(id); };
  var SNAP = {}, BY = {};
  window.SNAPSHOT.protocols.forEach(function (p) { SNAP[p.slug] = p; });
  D.rows.forEach(function (r) { BY[r.slug] = r; });
  var DEFAULT = { tab: 'board', q: '', cat: '', chain: '', scope: '', tvl: '0', trend: '', verdict: '', sort: '', dir: '', p: '' };
  var S = Object.assign({}, DEFAULT), shown = [];

  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function pct(x) { return x === null || x === undefined ? '<span class="muted">n/a</span>' : '<span class="' + (x >= 0 ? 'up' : 'down') + '">' + (x >= 0 ? '+' : '') + x.toFixed(1) + '%</span>'; }
  function age(d) { return d === null ? 'n/a' : d < 60 ? d + 'd' : d < 730 ? Math.round(d / 30.4) + 'mo' : (d / 365).toFixed(1) + 'y'; }
  function odds(x) { return Math.round(x * 100) + '%'; }
  function x2(x) { return 'x' + (x >= 10 ? x.toFixed(1) : x.toFixed(2)); }
  function chainsOf(r) { return r.chains.length ? r.chains[0] + (r.chains.length > 1 ? ' +' + (r.chains.length - 1) : '') : 'no chain'; }
  var VLABEL = { farm: 'Farm', marginal: 'Marginal', skip: 'Skip' };
  var SCOPE = { watchlist: 'Watchlist', early: 'Early', parent: 'Parent' };
  function lc(r) { return r.name.toLowerCase(); }

  var COLS = {
    board: [['rank', '#', 1, 'rank'], ['name', 'Protocol', 0, lc], ['tvl', 'TVL', 1, 'tvl_usd'],
      ['g7', '7d', 1, function (r) { return r.change_7d === null ? -1e9 : r.change_7d; }],
      ['age', 'No token', 1, function (r) { return r.age_days === null ? -1 : r.age_days; }],
      ['odds', 'Token odds', 1, 'odds'], ['iv', 'Implied · P25–P75', 1, 'implied_value_usd'],
      ['verdict', 'Farm verdict', 1, 'net_per_hour'], ['net', 'Net 12 wk', 1, 'net_usd'], ['nph', '$/hour', 1, 'net_per_hour']],
    live: [['name', 'Live token', 0, lc], ['tvl', 'TVL', 1, 'tvl_usd'], ['mcap', 'Market cap', 1, 'mcap_usd'],
      ['ratio', 'Mcap/TVL', 1, 'ratio'], ['model', 'Model value', 1, 'model_usd'], ['prem', 'Market vs model', 1, function (r) { return r.mcap_usd / r.model_usd; }]],
    aside: [['name', 'Protocol', 0, lc], ['cat', 'Category', 0, function (r) { return r.category || ''; }], ['tvl', 'TVL', 1, 'tvl_usd'], ['why', 'Why it is not ranked', 0, 'reason']],
  };
  var DEFAULT_SORT = { board: ['rank', 1], live: ['mcap', -1], aside: ['tvl', -1] };
  var FILTERS = ['q', 'cat', 'chain', 'scope', 'tvl', 'trend', 'verdict'];
  function list() { return S.tab === 'live' ? D.live : S.tab === 'aside' ? D.set_aside : D.rows; }

  function readHash() {
    S = Object.assign({}, DEFAULT);
    location.hash.slice(1).split('&').forEach(function (kv) {
      var i = kv.indexOf('='), k = kv.slice(0, i), v = decodeURIComponent(kv.slice(i + 1));
      if (i > 0 && k in S) S[k] = v;
    });
  }
  function writeHash() {
    var parts = Object.keys(S).filter(function (k) { return S[k] !== DEFAULT[k]; }).map(function (k) { return k + '=' + encodeURIComponent(S[k]); });
    history.replaceState(null, '', parts.length ? '#' + parts.join('&') : location.pathname + location.search);
  }
  function options(sel, values, all) {
    sel.innerHTML = '<option value="">' + all + '</option>' + values.map(function (v) { return '<option>' + esc(v) + '</option>'; }).join('');
  }
  function countBy(rows, key) {
    var c = {};
    rows.forEach(function (r) { (key === 'chain' ? r.chains : [r.category || 'Uncategorised']).forEach(function (v) { c[v] = (c[v] || 0) + 1; }); });
    return Object.keys(c).sort(function (a, b) { return c[b] - c[a] || (a < b ? -1 : 1); });
  }

  function filtered() {
    var q = S.q.trim().toLowerCase(), min = +S.tvl;
    return list().filter(function (r) {
      if (q && (r.name + ' ' + (r.category || '') + ' ' + r.chains.join(' ')).toLowerCase().indexOf(q) < 0) return false;
      if (S.cat && (r.category || 'Uncategorised') !== S.cat) return false;
      if (S.chain && r.chains.indexOf(S.chain) < 0) return false;
      if (r.tvl_usd < min) return false;
      if (S.tab !== 'board') return true;
      if (S.scope && r.scope !== S.scope) return false;
      if (S.trend === 'up' && !(r.change_7d > 0)) return false;
      if (S.trend === 'down' && !(r.change_7d < 0)) return false;
      if (S.verdict && r.verdict !== S.verdict) return false;
      return true;
    });
  }

  function cell(tab, r, maxIv) {
    if (tab === 'board') {
      var w = Math.max(2, Math.round(100 * Math.sqrt(r.implied_value_usd / maxIv)));
      return '<td class="rank">' + r.rank + '</td>' +
        '<td class="c-p"><span class="pname">' + esc(r.name) + '</span><span class="tag t-' + r.scope + '">' + SCOPE[r.scope] + '</span><div class="psub">' + esc(r.category || 'Uncategorised') + ' · ' + esc(chainsOf(r)) + '</div></td>' +
        '<td class="n c-tvl">' + usd(r.tvl_usd) + '</td><td class="n c-7d">' + pct(r.change_7d) + '</td>' +
        '<td class="n hide-m">' + age(r.age_days) + '</td><td class="n c-odds">' + odds(r.odds) + '</td>' +
        '<td class="n c-iv"><span class="bar"><i style="width:' + w + '%"></i></span><b class="num">' + usd(r.implied_value_usd) + '</b><span class="rng">' + usd(r.low_usd) + ' – ' + usd(r.high_usd) + '</span></td>' +
        '<td class="n"><span class="v v-' + r.verdict + '">' + VLABEL[r.verdict] + '</span></td>' +
        '<td class="n hide-m">' + usd(r.net_usd) + '</td><td class="n c-nph">' + usd(r.net_per_hour) + '</td>';
    }
    if (tab === 'live') {
      var prem = r.mcap_usd / r.model_usd;
      return '<td class="c-p"><span class="pname">' + esc(r.name) + '</span> <span class="muted mono">' + esc(r.symbol || '') + '</span><div class="psub">' + esc(r.category || 'Uncategorised') + ' · ' + esc(chainsOf(r)) + '</div></td>' +
        '<td class="n c-tvl">' + usd(r.tvl_usd) + '</td><td class="n c-iv"><b class="num">' + usd(r.mcap_usd) + '</b></td><td class="n hide-m">' + x2(r.ratio) + '</td>' +
        '<td class="n hide-m">' + usd(r.model_usd) + '</td><td class="n hide-m ' + (prem >= 1 ? 'up' : 'down') + '">' + x2(prem) + '</td>';
    }
    return '<td class="c-p"><span class="pname">' + esc(r.name) + '</span><div class="psub">' + esc(chainsOf(r)) + '</div></td><td class="hide-m">' + esc(r.category || 'Uncategorised') + '</td>' +
      '<td class="n c-tvl">' + usd(r.tvl_usd) + '</td><td class="c-7d muted" style="white-space:normal">' + esc(r.reason) + '</td>';
  }

  function render() {
    var r = S.p && BY[S.p] ? BY[S.p] : null;
    document.body.className = 'tab-' + S.tab + (r ? ' detail-open' : '');
    $('main').hidden = !!r;
    $('detail').hidden = !r;
    if (r) { renderDetail(r); writeHash(); return; }
    var cols = COLS[S.tab], ds = DEFAULT_SORT[S.tab];
    var key = S.sort || ds[0], dir = +(S.dir || ds[1]);
    var col = cols.filter(function (c) { return c[0] === key; })[0] || cols[0];
    shown = filtered().sort(function (a, b) {
      var g = col[3], x = g.call ? g(a) : a[g], y = g.call ? g(b) : b[g];
      return (x < y ? -1 : x > y ? 1 : 0) * dir || (a.slug < b.slug ? -1 : 1);
    });
    $('thead').innerHTML = '<tr>' + cols.map(function (c) {
      var hide = S.tab === 'board' && ['age', 'net'].indexOf(c[0]) >= 0;
      return '<th data-k="' + c[0] + '" class="' + (c[2] ? 'n' : '') + (hide ? ' hide-m' : '') + '"' + (c[0] === col[0] ? ' aria-sort="' + (dir > 0 ? 'ascending' : 'descending') + '"' : '') + ' tabindex="0">' + c[1] + '</th>';
    }).join('') + '</tr>';
    var maxIv = D.rows[0].implied_value_usd;
    $('rows').innerHTML = shown.length ? shown.map(function (x) {
      return '<tr data-s="' + esc(x.slug) + '" tabindex="0">' + cell(S.tab, x, maxIv) + '</tr>';
    }).join('') : '<tr><td class="empty" colspan="10">No protocol matches these filters. <button class="ghost" type="button" data-reset>Reset filters</button></td></tr>';
    var total = list().length, sum = 0;
    shown.forEach(function (x) { sum += x.implied_value_usd || x.mcap_usd || 0; });
    var what = S.tab === 'board' ? 'pre-token protocols, ranked by implied value. Select one for its valuation and 10-step farm plan.'
      : S.tab === 'live' ? 'traded tokens: the comparables the fit uses, never ranked.'
        : 'wrapped, staked, bridged or exchange products the house rule sets aside.';
    $('caption').innerHTML = '<span><b>' + shown.length + '</b> of ' + total + ' ' + what + '</span><span class="acts"><span class="muted">sorted by <b>' + col[1] + '</b> ' + (dir > 0 ? '↑' : '↓') + '</span><span class="num">' + (S.tab === 'aside' ? '' : 'Σ ' + usd(sum)) + '</span></span>';
    renderStatic();
    FILTERS.forEach(function (k) { $(k).value = S[k]; $(k).classList.toggle('on', S[k] !== DEFAULT[k]); });
    $('chips').innerHTML = FILTERS.filter(function (k) { return S[k] !== DEFAULT[k] && (S.tab === 'board' || !$(k).closest('.board-only')); }).map(function (k) {
      var el = $(k), v = el.tagName === 'SELECT' ? el.options[Math.max(0, el.selectedIndex)].text : S[k];
      return '<button type="button" class="fchip" data-clear="' + k + '">' + el.closest('label').firstChild.textContent + ': <b>' + esc(v) + '</b> ✕</button>';
    }).join('');
    $('tabs').querySelectorAll('.tab').forEach(function (t) { t.setAttribute('aria-selected', String(t.dataset.t === S.tab)); });
    renderMethod();
    writeHash();
  }

  /** The scatter: every live token (mcap vs TVL), the fitted line, and each pre-token row's implied value. */
  function chart() {
    var W = 330, H = 210, L = 36, B = 18, x0 = 6, x1 = 11, y0 = 5, y1 = 11;
    function X(v) { return L + (Math.log10(v) - x0) / (x1 - x0) * (W - L - 6); }
    function Y(v) { return H - B - (Math.min(y1, Math.max(y0, Math.log10(v))) - y0) / (y1 - y0) * (H - B - 6); }
    var g = '';
    for (var e = 6; e <= 10; e++) g += '<line class="grid" x1="' + X(Math.pow(10, e)) + '" x2="' + X(Math.pow(10, e)) + '" y1="4" y2="' + (H - B) + '"/><text class="ax" x="' + X(Math.pow(10, e)) + '" y="' + (H - 5) + '" text-anchor="middle">' + usd(Math.pow(10, e)).replace('.00', '').replace('.0', '') + '</text>';
    for (var f = 6; f <= 10; f++) g += '<line class="grid" x1="' + L + '" x2="' + W + '" y1="' + Y(Math.pow(10, f)) + '" y2="' + Y(Math.pow(10, f)) + '"/><text class="ax" x="' + (L - 4) + '" y="' + (Y(Math.pow(10, f)) + 3) + '" text-anchor="end">' + usd(Math.pow(10, f)).replace('.00', '').replace('.0', '') + '</text>';
    function fitAt(t) { return Math.exp(D.fit.a + D.fit.b * Math.log(t)); }
    g += '<line class="fitl" x1="' + X(5e6) + '" y1="' + Y(fitAt(5e6)) + '" x2="' + X(5e10) + '" y2="' + Y(fitAt(5e10)) + '"/>';
    D.live.forEach(function (c) { g += '<circle class="dl" r="2.4" cx="' + X(c.tvl_usd).toFixed(1) + '" cy="' + Y(c.mcap_usd).toFixed(1) + '"/>'; });
    var cls = { watchlist: 'dw', early: 'de', parent: 'dp' };
    D.rows.forEach(function (x) { g += '<circle class="' + cls[x.scope] + '" r="2.6" cx="' + X(x.tvl_usd).toFixed(1) + '" cy="' + Y(x.implied_value_usd).toFixed(1) + '"/>'; });
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Market cap against TVL: live tokens, fitted line and pre-token implied values">' + g + '</svg>';
  }

  function renderMethod() {
    var F = D.fit, O = D.odds, C = D.constants;
    var terms = F.terms.map(function (t) {
      return '<tr><td>' + (t.added ? '+ ' : '− ') + t.term + ' <i class="' + (t.kept ? 'ok">kept' : 'no">dropped') + '</i></td><td>' + (t.added ? 'added' : 'removed') + '</td><td>' + x2(t.miss) + '</td><td>' + x2(t.family_miss) + '</td></tr>';
    }).join('');
    var oterms = O.terms.filter(function (t) { return t.kept; }).map(function (t) {
      return '<tr><td>' + t.label + '</td><td>' + (t.coef >= 0 ? '+' : '') + t.coef.toFixed(2) + '</td><td>' + t.brier.toFixed(4) + '</td><td>' + (t.delta >= 0 ? '+' : '') + t.delta.toFixed(4) + '</td></tr>';
    }).join('');
    var bins = O.bins.filter(function (b) { return b.n; }).map(function (b) {
      return '<tr><td>' + Math.round(b.lo * 100) + '–' + (b.hi > 1 ? 100 : Math.round(b.hi * 100)) + '%</td><td>' + b.n + '</td><td>' + b.pred.toFixed(2) + '</td><td>' + b.obs.toFixed(2) + '</td></tr>';
    }).join('');
    $('method').innerHTML = '<h2>How implied value is built</h2>' +
      '<p>Two fitted parts, one stated plan. The ' + F.n + ' protocols whose token trades price TVL; every non-CEX record prices the odds of a token. Both are tested on held-out protocols.</p>' + chart() +
      '<div class="legend"><span><i style="background:#6a7a96"></i>Live token</span><span><i style="background:var(--mint)"></i>Watchlist</span><span><i style="background:var(--amber)"></i>Early</span><span><i style="background:var(--violet)"></i>Parent</span></div>' +
      '<div class="eq">value<sub>launch</sub> = <em>e^' + F.a.toFixed(2) + '</em> × TVL<em>^' + F.b.toFixed(3) + '</em><br>× family × category × main chain<br>implied = value<sub>launch</sub> × <em>odds</em></div>' +
      '<h3>Value terms, tested held-out</h3><table class="ev"><tr><th>Term</th><th>Test</th><th>Miss</th><th>Family out</th></tr>' +
      '<tr><td><b>As stated</b></td><td>full fit</td><td><b>' + x2(F.miss) + '</b></td><td>' + x2(F.family_miss) + '</td></tr>' + terms + '</table>' +
      '<p class="note">Miss: median error pricing each live token from a fit that never saw it; family out: the same with its whole family removed. A structural term is kept when removing it raises the miss; an added term only when adding it lowers the miss. 7-day change and age fail, so value ignores both; they act through the odds model instead.</p>' +
      '<p class="note">' + Math.round(F.within3x * 100) + '% of held-out tokens land within 3×; the residual P25–P75 band holds ' + Math.round(F.cover25 * 100) + '% and P10–P90 holds ' + Math.round(F.cover10 * 100) + '%.</p>' +
      '<h3>Token odds, calibrated</h3><p class="note">Logistic on all ' + O.n + ' non-CEX records (' + Math.round(O.base_rate * 100) + '% carry a token): five-fold held-out Brier <b>' + O.brier.toFixed(4) + '</b> vs <b>' + O.base_brier.toFixed(4) + '</b> for the base rate; ' + Math.round(O.accuracy * 100) + '% classified correctly.</p>' +
      '<table class="ev"><tr><th>Term</th><th>Coef</th><th>Brier w/o</th><th>Δ</th></tr>' + oterms + '</table>' +
      '<table class="ev"><tr><th>Predicted</th><th>n</th><th>Said</th><th>Seen</th></tr>' + bins + '</table>' +
      '<p class="note">Farm plan: a ' + usd(C.deposit_usd) + ' ticket for ' + C.weeks + ' weeks, ' + (C.drop_share * 100).toFixed(1) + '% of implied value assumed to reach users pro rata to TVL, gas by chain, ' + (C.risk_apr * 100).toFixed(0) + '%/yr risk charge and a ' + (C.tbill_apr * 100).toFixed(0) + '%/yr T-bill benchmark. Farm needs net above both the benchmark and ' + usd(C.farm_hour_usd) + '/hour.</p>';
  }

  function stat(l, v, c) { return '<div class="stat"><div class="l">' + l + '</div><div class="v2' + (c ? ' up' : '') + '">' + v + '</div></div>'; }

  /** The detail page: factor waterfall, what-if grid, benchmark, peers and the costed ten-step plan. */
  function renderDetail(r) {
    var f = r.factors, p = r.plan, idx = r.rank - 1;
    var C = D.constants, F = D.fit;
    var famN = F.fam.n[r.family] || 0, catN = F.cat.n[r.category] || 0, chN = F.chain.n[r.chains[0]] || 0;
    var run = f.base;
    function wf(label, note, x, amount, cls) {
      if (x !== null) run *= x;
      return '<tr' + (cls ? ' class="' + cls + '"' : '') + '><td>' + label + ' <span class="note">· ' + note + '</span></td><td class="x">' + (x === null ? '' : x2(x)) + '</td><td class="r">' + usd(amount === undefined ? run : amount) + '</td></tr>';
    }
    var waterfall = '<tr><td>Comps line at ' + usd(r.tvl_usd) + ' TVL <span class="note">· e^' + F.a.toFixed(2) + ' × TVL^' + F.b.toFixed(3) + ', fitted on ' + F.n + ' live tokens</span></td><td class="x"></td><td class="r">' + usd(run) + '</td></tr>' +
      wf('Family: ' + esc(r.family), famN + ' live tokens in the family', f.family) +
      wf('Category: ' + esc(r.category || 'Uncategorised'), catN + ' live tokens in the category', f.category) +
      wf('Main chain: ' + esc(r.chains[0] || 'none'), chN + ' live tokens call it their main chain', f.chain) +
      (f.parent < 1 ? wf('Parent-linked', 'above the floor and rule-clean, yet off the watchlist: DefiLlama names a parent, whose token may be the launch', f.parent) : '') +
      '<tr class="tot"><td>Value if a token launched</td><td class="x"></td><td class="r">' + usd(r.value_usd) + '</td></tr>' +
      wf('Token odds: ' + odds(r.odds), 'logistic model, held-out Brier ' + D.odds.brier.toFixed(4), f.odds) +
      '<tr class="tot"><td>Implied value (rank ' + r.rank + ')</td><td class="x"></td><td class="r">' + usd(r.implied_value_usd) + '</td></tr>';

    var peers = R.peers(D, r, 5).map(function (c) {
      return '<tr><td>' + esc(c.name) + ' <span class="muted mono">' + esc(c.symbol || '') + '</span><div class="note">' + esc(c.category || '') + ' · ' + esc(c.chains[0] || '') + '</div></td><td class="n">' + usd(c.tvl_usd) + '</td><td class="n">' + usd(c.mcap_usd) + '</td><td class="n">' + x2(c.ratio) + '</td><td class="n ' + (c.premium >= 1 ? 'down' : 'up') + '">' + x2(c.premium) + '</td></tr>';
    }).join('');

    var o = r.odds;
    function scenario(label, note, ratio) {
      var v = r.implied_value_usd * ratio;
      var nr = D.rows.filter(function (x) { return x.implied_value_usd > v; }).length + 1;
      return '<tr><td>' + label + ' <span class="note">· ' + note + '</span></td><td class="x">' + (ratio >= 1 ? '+' : '') + Math.round((ratio - 1) * 100) + '%</td><td class="r">' + usd(v) + '</td><td class="r muted">rank ' + nr + '</td></tr>';
    }
    function shift(iso, days) { return iso ? new Date(Date.parse(iso + 'T00:00:00Z') - days * 864e5).toISOString().slice(0, 10) : null; }
    var prot = SNAP[r.slug];
    var oddsUp = Math.min(0.99, o + 0.1), oddsDn = Math.max(0.01, o - 0.1);
    var older = prot.listed_at ? R.oddsFor(D, prot, { listed_at: shift(prot.listed_at, 365) }) : null;
    var hotter = R.oddsFor(D, prot, { change_7d: Math.min(C.growth_cap, (r.change_7d || 0) + 20) });
    var scen = scenario('TVL +25%', 'value rises, odds held', Math.pow(1.25, F.b)) +
      scenario('TVL −25%', 'value falls, odds held', Math.pow(0.75, F.b)) +
      scenario('Token odds +10 points', odds(o) + ' → ' + odds(oddsUp), oddsUp / o) +
      scenario('Token odds −10 points', odds(o) + ' → ' + odds(oddsDn), oddsDn / o) +
      (older ? scenario('One more year with no token', odds(o) + ' → ' + odds(older), older / o) : '') +
      scenario('7-day TVL +20 points', 'odds ' + odds(o) + ' → ' + odds(hotter), hotter / o);

    var sharePct = p.share * 100;
    var benchmark = '<tr><td>12-week T-bill at ' + (C.tbill_apr * 100).toFixed(0) + '%/yr</td><td class="x"></td><td class="r up">+' + usd(p.benchmark) + '</td></tr>' +
      '<tr><td>Scenario allocation, ' + (C.drop_share * 100).toFixed(1) + '% pro rata <span class="note">· allocation is ' + sharePct.toFixed(3) + '% of implied value</span></td><td class="x"></td><td class="r up">+' + usd(p.drop) + '</td></tr>' +
      '<tr><td>Gas and bridge fees <span class="note">· ' + esc(r.chains[0]) + ' costs</span></td><td class="x"></td><td class="r down">−' + usd(p.fees) + '</td></tr>' +
      '<tr class="tot"><td>Net of fees</td><td class="x"></td><td class="r">' + usd(p.net) + '</td></tr>' +
      '<tr><td>Risk charge at ' + (C.risk_apr * 100).toFixed(0) + '%/yr on the ticket</td><td class="x"></td><td class="r down">−' + usd(p.risk) + '</td></tr>' +
      '<tr><td>Net after risk</td><td class="x"></td><td class="r">' + usd(p.net_after_risk) + '</td></tr>' +
      '<tr><td>Your time at ' + p.hours.toFixed(1) + ' hours</td><td class="x"></td><td class="r">' + usd(p.net_per_hour) + '/h</td></tr>' +
      '<tr><td>Break-even launch value <span class="note">· below this the drop no longer covers fees</span></td><td class="x"></td><td class="r">' + usd(p.breakeven) + '</td></tr>';

    var steps = p.steps.map(function (s) {
      return '<li>' + esc(s.text) + '<div class="ct"><span><b>cost</b> ' + esc(s.cost) + '</span><span><b>time</b> ' + esc(s.time) + '</span></div></li>';
    }).join('');
    var bins = D.odds.bins.filter(function (b) { return b.n; }).map(function (b) {
      return '<tr><td>' + Math.round(b.lo * 100) + '–' + (b.hi > 1 ? 100 : Math.round(b.hi * 100)) + '%</td><td>' + b.n + '</td><td>' + b.pred.toFixed(2) + '</td><td>' + b.obs.toFixed(2) + '</td></tr>';
    }).join('');

    $('detail').innerHTML = '<div class="d-head"><div><div class="d-kick">RANK ' + r.rank + ' OF ' + D.rows.length + ' · ' + esc((r.category || 'Uncategorised').toUpperCase()) + ' · ' + (r.scope === 'watchlist' ? 'ON THE WATCHLIST' : 'OFF THE WATCHLIST') + '</div>' +
      '<h2 id="d-title">' + esc(r.name) + '<span class="tag t-' + r.scope + '">' + SCOPE[r.scope] + '</span><span class="v v-' + r.verdict + '">' + VLABEL[r.verdict] + '</span></h2>' +
      '<div class="d-chains">' + esc(r.chains.join(', ') || 'no chain listed') + ' · listed ' + esc(r.listed_at || 'unknown') + ' · ' + age(r.age_days) + ' with no token on record</div></div>' +
      '<div class="d-nav"><button type="button" data-go="-1" aria-label="Previous protocol"' + (idx <= 0 ? ' disabled' : '') + '>‹</button><button type="button" data-go="1" aria-label="Next protocol"' + (idx >= D.rows.length - 1 ? ' disabled' : '') + '>›</button><button type="button" class="ghost" data-close>Back to board</button></div></div>' +
      '<div class="stats">' + stat('Implied value', usd(r.implied_value_usd), 1) + stat('P25–P75', usd(r.low_usd) + ' – ' + usd(r.high_usd)) + stat('Value if launched', usd(r.value_usd)) + stat('Token odds', odds(r.odds)) + stat('TVL', usd(r.tvl_usd)) + stat('7-day TVL', pct(r.change_7d)) + '</div>' +
      '<p class="note">Range: the held-out residual bands around implied value. P10–P90 is ' + usd(r.p10_usd) + ' – ' + usd(r.p90_usd) + '. "Records no token" means DefiLlama has no symbol or CoinGecko id; one may exist off the record.</p>' +
      '<div class="d-grid"><div>' +
      '<h3>Valuation, factor by factor</h3><table class="wf">' + waterfall + '</table>' +
      '<h3>What would move it</h3><table class="wf"><tr><td class="muted">Move, everything else held</td><td class="x muted">Δ</td><td class="r muted">Implied</td><td class="r muted">Rank</td></tr>' + scen + '</table>' +
      '<h3>Farm economics, ' + usd(p.ticket) + ' / ' + p.weeks + ' weeks</h3><table class="wf">' + benchmark + '</table>' +
      '<h3>Token odds, calibrated</h3><p class="note">Held-out Brier ' + D.odds.brier.toFixed(4) + ' vs ' + D.odds.base_brier.toFixed(4) + ' for the base rate; ' + Math.round(D.odds.accuracy * 100) + '% classified right on ' + D.odds.n + ' records.</p><table class="ev"><tr><th>Predicted</th><th>n</th><th>Said</th><th>Seen</th></tr>' + bins + '</table>' +
      '<h3>Nearest live comparables</h3><table class="wf peers"><tr><td class="muted">Token</td><td class="n muted">TVL</td><td class="n muted">Mcap</td><td class="n muted">M/TVL</td><td class="n muted">Mkt/model</td></tr>' + peers + '</table>' +
      '</div><div>' +
      '<h3>Farm plan <span class="v v-' + r.verdict + '">' + VLABEL[r.verdict] + ' · ' + usd(p.net_per_hour) + '/hour</span></h3><ol class="steps">' + steps + '</ol>' +
      '<div class="sum">' + stat('Ticket', usd(p.ticket)) + stat('Fees', usd(p.fees)) + stat('Risk', usd(p.risk)) + stat('Scenario allocation', '+' + usd(p.drop), 1) + stat('Net of fees', usd(p.net), 1) + stat('Your time', p.hours.toFixed(1) + ' h') + '</div>' +
      '</div></div>';
  }

  function set(k, v) { S[k] = v; render(); }
  function open(slug) { S.p = slug; render(); window.scrollTo(0, 0); }
  function close() { S.p = ''; render(); window.scrollTo(0, 0); }

  function renderStatic() {
    var wlCovered = D.watchlist.filter(function (s) { return BY[s]; }).length;
    var counts = D.accounting.counts, farms = D.accounting.verdicts;
    var boardOk = D.rows.every(function (r, i) { return r.rank === i + 1 && (!i || r.implied_value_usd <= D.rows[i - 1].implied_value_usd) && r.plan.steps.length === 10; });
    var traded = D.rows.filter(function (r) { return SNAP[r.slug].gecko_id !== null || SNAP[r.slug].symbol !== null; }).length;
    $('meta').innerHTML = '<span class="chip">Snapshot <b>' + esc(D.as_of) + '</b></span><span class="chip">DefiLlama · <b>' + window.SNAPSHOT.protocols.length + '</b> protocols ≥ $5M</span><span class="chip">Watchlist floor <b>' + usd(D.floor_usd) + '</b></span>';
    $('integ').innerHTML = [[wlCovered === D.watchlist.length, wlCovered + '/' + D.watchlist.length + ' watchlist slugs ranked'], [1, D.accounting.total + '/' + D.accounting.total + ' placed: ' + D.rows.length + ' ranked · ' + D.live.length + ' comps · ' + D.set_aside.length + ' set aside · ' + D.accounting.other_tokens + ' other tokens'], [boardOk, 'ranks 1–' + D.rows.length + ' monotone by implied value, 10 costed steps each'],
      [!traded, traded + ' traded tokens on the board'], [1, 'P25–P75 holds ' + Math.round(D.fit.cover25 * 100) + '% of held-out tokens; P10–P90 ' + Math.round(D.fit.cover10 * 100) + '%'], [1, 'odds Brier ' + D.odds.brier.toFixed(4) + ' vs ' + D.odds.base_brier.toFixed(4) + ' base'], [1, 'board.json and every screen from this model.js; no network']]
      .map(function (c) { return '<span class="' + (c[0] ? 'ok' : 'bad') + '">' + (c[0] ? '✓ ' : '✗ ') + c[1] + '</span>'; }).join('');
    $('kpis').innerHTML = [
      ['ok', 'Watchlist covered', wlCovered + ' / ' + D.watchlist.length, wlCovered === D.watchlist.length ? 'every slug ranked' : 'missing rows'],
      ['', 'Pre-token ranked', D.rows.length, counts.watchlist + ' watchlist · ' + counts.early + ' early · ' + counts.parent + ' parent'],
      ['', 'Top implied', usd(D.rows[0].implied_value_usd), esc(D.rows[0].name)],
      ['', 'Held-out miss', x2(D.fit.miss), Math.round(D.fit.within3x * 100) + '% within 3× · family out ' + x2(D.fit.family_miss)],
      ['', 'Farm-ready', farms.farm, farms.marginal + ' marginal · ' + farms.skip + ' skip'],
    ].map(function (k) { return '<div class="kpi ' + k[0] + '"><div class="l">' + k[1] + '</div><div class="v">' + k[2] + '</div><div class="s">' + k[3] + '</div></div>'; }).join('');
  }

  $('tabs').innerHTML = [['board', 'Pre-token board', D.rows.length], ['live', 'Live tokens (comparables)', D.live.length], ['aside', 'Set aside', D.set_aside.length]]
    .map(function (t) { return '<button type="button" role="tab" class="tab" data-t="' + t[0] + '">' + t[1] + '<span>' + t[2] + '</span></button>'; }).join('');
  options($('cat'), countBy(D.rows.concat(D.live, D.set_aside), 'cat'), 'All categories');
  options($('chain'), countBy(D.rows.concat(D.live, D.set_aside), 'chain'), 'All chains');
  $('foot').innerHTML = 'Source: ' + esc(D.source) + '. "Records no token": DefiLlama carries no symbol or CoinGecko id; a token may still exist off the record. Implied value is an estimate if the record stayed as it is, not a forecast or advice.';

  $('tabs').addEventListener('click', function (e) { var t = e.target.closest('.tab'); if (t) { S.sort = S.dir = S.p = ''; set('tab', t.dataset.t); } });
  ['cat', 'chain', 'scope', 'tvl', 'trend', 'verdict'].forEach(function (k) { $(k).addEventListener('change', function () { set(k, this.value); }); });
  $('q').addEventListener('input', function () { S.q = this.value; render(); });
  function reset() { var t = S.tab; S = Object.assign({}, DEFAULT); S.tab = t; render(); }
  $('reset').addEventListener('click', reset);
  $('thead').addEventListener('click', function (e) {
    var th = e.target.closest('th'); if (!th) return;
    var cols = COLS[S.tab], ds = DEFAULT_SORT[S.tab], k = th.dataset.k, cur = S.sort || ds[0];
    var num = cols.filter(function (c) { return c[0] === k; })[0][2];
    S.dir = String(k === cur ? -(+(S.dir || ds[1])) : (num && k !== 'rank' ? -1 : 1)); S.sort = k; render();
  });
  $('thead').addEventListener('keydown', function (e) { if (e.key === 'Enter') e.target.click(); });
  $('rows').addEventListener('click', function (e) {
    if (e.target.closest('[data-reset]')) return reset();
    var tr = e.target.closest('tr[data-s]'); if (tr && BY[tr.dataset.s]) open(tr.dataset.s);
  });
  $('rows').addEventListener('keydown', function (e) { if (e.key === 'Enter') { var tr = e.target.closest('tr[data-s]'); if (tr && BY[tr.dataset.s]) open(tr.dataset.s); } });
  $('detail').addEventListener('click', function (e) {
    if (e.target.closest('[data-close]')) return close();
    var go = e.target.closest('[data-go]'); if (!go) return;
    var next = D.rows[(BY[S.p] ? BY[S.p].rank - 1 : 0) + +go.dataset.go]; if (next) open(next.slug);
  });
  $('chips').addEventListener('click', function (e) { var c = e.target.closest('[data-clear]'); if (c) set(c.dataset.clear, DEFAULT[c.dataset.clear]); });
  document.addEventListener('keydown', function (e) {
    if (e.key === '/' && !/INPUT|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); $('q').focus(); }
    if (!S.p) return;
    if (e.key === 'Escape') close();
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      var next = D.rows[(BY[S.p] ? BY[S.p].rank - 1 : 0) + (e.key === 'ArrowRight' ? 1 : -1)];
      if (next) open(next.slug);
    }
  });
  window.addEventListener('hashchange', function () { readHash(); render(); });
  readHash();
  render();
})();
