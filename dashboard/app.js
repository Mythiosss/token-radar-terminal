/* Token Radar 2.0 — a static page over one deterministic build. No fetch, no framework, no timers. */
(() => {
  'use strict';

  const DATA = window.RADAR;
  const MODEL = window.RADAR_MODEL;
  const main = document.getElementById('main');
  const asof = document.getElementById('asof');

  if (!DATA || !Array.isArray(DATA.rows) || DATA.rows.length === 0) {
    main.innerHTML = '<div class="empty"><b>No data.js found.</b><br>Run <code>main.ts</code> to write the dashboard data beside the page, then open the output copy.</div>';
    return;
  }

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const commas = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const usd = (n) => {
    if (!Number.isFinite(n)) return '—';
    if (n >= 1e12) return '$' + (n / 1e12).toFixed(2) + 'T';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n);
  };
  const money2 = (n) => {
    if (!Number.isFinite(n)) return '—';
    const sign = n < 0 ? '-' : '';
    const [whole, frac] = Math.abs(n).toFixed(2).split('.');
    return sign + '$' + whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + frac;
  };
  const signedMoney = (n) => (n >= 0 ? '+' : '') + money2(n);
  const pct = (n) => (Number.isFinite(n) ? n.toFixed(2) + '%' : '—');
  const mult = (n) => {
    if (!Number.isFinite(n)) return '—';
    if (n >= 1000) return (n / 1000).toFixed(1) + 'Kx';
    if (n >= 100) return n.toFixed(0) + 'x';
    if (n >= 10) return n.toFixed(1) + 'x';
    if (n >= 1) return n.toFixed(2) + 'x';
    if (n >= 0.01) return n.toFixed(3) + 'x';
    return n.toExponential(1) + 'x';
  };
  const chainText = (chains) => {
    if (!Array.isArray(chains) || chains.length === 0) return 'chain unknown';
    const shown = chains.slice(0, 2).join(' · ');
    return chains.length > 2 ? shown + ' +' + (chains.length - 2) : shown;
  };
  const delta = (n) => {
    if (n === null || n === undefined || !Number.isFinite(n)) return '<span class="delta flat">—</span>';
    const cls = n > 0.05 ? 'pos' : n < -0.05 ? 'neg' : 'flat';
    return '<span class="delta ' + cls + '">' + (n > 0 ? '+' : '') + n.toFixed(2) + '%</span>';
  };
  const chip = (verdict) => '<span class="chip ' + verdict.toLowerCase() + '">' + esc(verdict) + '</span>';
  const conf = (c) => '<span class="conf ' + esc(c) + '" title="Confidence ' + esc(c) + '">' + esc(c) + '</span>';

  const state = { view: 'board', slug: null, q: '', category: 'all', verdict: 'all', watch: false, conf: 'all', sort: 'rank', dir: 'asc' };
  let lastBoardHash = '#/board';

  const categorySet = new Set(DATA.rows.map((r) => r.category || 'Uncategorised'));

  function sanitize() {
    if (state.category !== 'all' && !categorySet.has(state.category)) state.category = 'all';
    if (!['all', 'A', 'B', 'C'].includes(state.conf)) state.conf = 'all';
    if (!['all', 'Farm', 'Marginal', 'Skip'].includes(state.verdict)) state.verdict = 'all';
    if (!['rank', 'name', 'tvl', 'implied', 'multiple', 'break_even', 'confidence', 'age', 'delta'].includes(state.sort)) state.sort = 'rank';
  }

  function parseHash() {
    const raw = location.hash.replace(/^#\/?/, '');
    const [pathPart, queryPart] = raw.split('?');
    const parts = pathPart.split('/').filter(Boolean);
    const params = new URLSearchParams(queryPart || '');
    if (parts[0] === 'p' && parts[1]) {
      state.view = 'detail';
      state.slug = decodeURIComponent(parts[1]);
    } else if (parts[0] === 'universe') {
      state.view = 'universe';
      state.slug = null;
    } else if (parts[0] === 'method') {
      state.view = 'method';
      state.slug = null;
    } else {
      state.view = 'board';
      state.slug = null;
    }
    state.q = params.get('q') || '';
    state.category = params.get('category') || 'all';
    state.verdict = params.get('verdict') || 'all';
    state.watch = params.get('watch') === '1';
    state.conf = params.get('conf') || 'all';
    state.sort = params.get('sort') || 'rank';
    state.dir = params.get('dir') === 'desc' ? 'desc' : 'asc';
  }

  function boardHash() {
    const p = new URLSearchParams();
    if (state.q) p.set('q', state.q);
    if (state.category !== 'all') p.set('category', state.category);
    if (state.verdict !== 'all') p.set('verdict', state.verdict);
    if (state.watch) p.set('watch', '1');
    if (state.conf !== 'all') p.set('conf', state.conf);
    if (state.sort !== 'rank') p.set('sort', state.sort);
    if (state.dir !== 'asc') p.set('dir', state.dir);
    const query = p.toString();
    return '#/board' + (query ? '?' + query : '');
  }

  function syncHash(replace) {
    const hash = boardHash();
    if (location.hash === hash) return;
    try {
      if (replace) history.replaceState(null, '', hash);
      else location.hash = hash;
    } catch {
      location.hash = hash;
    }
  }

  function countVerdicts() {
    const counts = { Farm: 0, Marginal: 0, Skip: 0 };
    for (const row of DATA.rows) counts[row.farm.verdict]++;
    return counts;
  }

  function filteredRows() {
    let rows = DATA.rows;
    const q = state.q.trim().toLowerCase();
    if (q) {
      rows = rows.filter((r) => (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + r.chains.join(' ')).toLowerCase().includes(q));
    }
    if (state.category !== 'all') rows = rows.filter((r) => (r.category || 'Uncategorised') === state.category);
    if (state.verdict !== 'all') rows = rows.filter((r) => r.farm.verdict === state.verdict);
    if (state.watch) rows = rows.filter((r) => r.watchlist);
    if (state.conf !== 'all') rows = rows.filter((r) => r.confidence === state.conf);
    const dir = state.dir === 'desc' ? -1 : 1;
    const key = state.sort;
    const value = (r) => {
      switch (key) {
        case 'name': return r.name.toLowerCase();
        case 'tvl': return r.tvl_usd;
        case 'implied': return r.implied_value_usd;
        case 'multiple': return r.implied_multiple;
        case 'break_even': return r.farm.break_even_pct;
        case 'confidence': return r.confidence;
        case 'age': return r.age_days === null ? 99999 : r.age_days;
        case 'delta': return r.change_7d === null ? 0 : r.change_7d;
        default: return r.rank;
      }
    };
    return rows.slice().sort((a, b) => {
      const va = value(a);
      const vb = value(b);
      if (va < vb) return -1 * dir;
      if (va > vb) return 1 * dir;
      return a.rank - b.rank;
    });
  }

  function toggleSort(key) {
    if (state.sort === key) state.dir = state.dir === 'asc' ? 'desc' : 'asc';
    else {
      state.sort = key;
      state.dir = key === 'name' ? 'asc' : 'desc';
    }
    syncHash(true);
    renderBoardRows();
  }

  function updateSort() {
    document.querySelectorAll('.board th[data-key]').forEach((th) => {
      const key = th.dataset.key;
      const active = state.sort === key;
      th.setAttribute('aria-sort', active ? (state.dir === 'asc' ? 'ascending' : 'descending') : 'none');
      const arrow = th.querySelector('.arrow');
      if (arrow) arrow.textContent = active ? (state.dir === 'asc' ? '▲' : '▼') : '';
    });
  }

  function categoryOptions() {
    const cats = [...categorySet].sort((a, b) => (a < b ? -1 : 1));
    return '<option value="all">All categories</option>' + cats.map((c) => '<option value="' + esc(c) + '"' + (state.category === c ? ' selected' : '') + '>' + esc(c) + '</option>').join('');
  }

  function confOptions() {
    return ['all', 'A', 'B', 'C'].map((c) => '<option value="' + c + '"' + (state.conf === c ? ' selected' : '') + '>' + (c === 'all' ? 'All confidence' : 'Confidence ' + c) + '</option>').join('');
  }

  function segButton(value, label) {
    return '<button type="button" data-verdict="' + value + '" aria-pressed="' + (state.verdict === value) + '">' + label + '</button>';
  }

  function headerHtml() {
    const cols = [
      ['rank', 'Rank', 'c-rank', true],
      ['name', 'Protocol', '', true],
      ['tvl', 'TVL', 'c-tvl', true],
      ['implied', 'Implied value', 'c-imp', true],
      ['multiple', 'Multiple', 'c-mult', true],
      ['range', '80% band', 'c-range', false],
      ['break_even', 'Farm case', 'c-farm', true],
      ['confidence', 'Conf', 'c-conf', true],
      ['age', 'Age', 'c-band', true],
    ];
    return cols.map(([key, label, cls, sortable]) => sortable
      ? '<th class="' + cls + '" data-key="' + key + '" aria-sort="none"><button type="button" data-sort="' + key + '">' + label + '<span class="arrow"></span></button></th>'
      : '<th class="' + cls + '">' + label + '</th>').join('');
  }

  function kpiHtml(counts) {
    const u = DATA.universe;
    return [
      '<div class="kpi"><div class="label">Protocols read</div><div class="value">' + u.total + '</div><div class="sub">' + u.live + ' live-token · ' + u.pre + ' record no token</div></div>',
      '<div class="kpi"><div class="label">Record no token</div><div class="value">' + u.pre + '</div><div class="sub">' + u.eligible + ' rankable · ' + u.excluded + ' set aside</div></div>',
      '<div class="kpi"><div class="label">Ranked</div><div class="value"><em>' + u.eligible + '</em></div><div class="sub">' + u.watchlist + ' watchlist · ' + u.off_list_above_floor + ' off-list · ' + u.early_below_floor + ' early</div></div>',
      '<div class="kpi"><div class="label">Live comparables</div><div class="value">' + u.comparable + '</div><div class="sub">' + u.live_null_mcap + ' null mcap · ' + u.live_zero_mcap + ' zero · ' + u.live_negative_mcap + ' negative</div></div>',
      '<div class="kpi"><div class="label">Farm cases</div><div class="value"><em>' + counts.Farm + '</em></div><div class="sub">' + counts.Marginal + ' marginal · ' + counts.Skip + ' skip at $1,000</div></div>',
    ].join('');
  }

  function rowHtml(r) {
    const top = r.rank <= 3 ? ' top' : '';
    const watch = r.watchlist ? '<span class="w">W</span>' : '<span class="off">OFF</span>';
    const meta = esc(r.category || 'Uncategorised') + ' · ' + esc(chainText(r.chains)) + ' · ' + watch;
    return '<tr class="' + top.trim() + '" data-slug="' + esc(r.slug) + '" tabindex="0" role="link" aria-label="Open ' + esc(r.name) + '">' +
      '<td><span class="rank' + (r.rank <= 3 ? ' top' : '') + '">' + r.rank + '</span></td>' +
      '<td><div class="proto"><span class="name">' + esc(r.name) + '</span><span class="meta">' + meta + '</span></div></td>' +
      '<td class="num">' + usd(r.tvl_usd) + '<span class="sub">' + delta(r.change_7d) + '</span></td>' +
      '<td><span class="imp">' + usd(r.implied_value_usd) + '</span></td>' +
      '<td class="num">' + mult(r.implied_multiple) + '</td>' +
      '<td><span class="range">' + usd(r.implied_low_usd) + '<span class="sep">–</span>' + usd(r.implied_high_usd) + '</span></td>' +
      '<td><div class="farm-cell">' + chip(r.farm.verdict) + '<span class="be">break-even ' + pct(r.farm.break_even_pct) + '</span></div></td>' +
      '<td>' + conf(r.confidence) + '</td>' +
      '<td><span class="band">' + (r.age_days === null ? '—' : commas(r.age_days) + 'd') + '</span></td>' +
      '</tr>';
  }

  function noteHtml(rows) {
    const parts = [];
    const q = state.q.trim();
    if (q) parts.push(rows.length + ' match' + (rows.length === 1 ? '' : 'es') + ' for “' + esc(q) + '”');
    const farmAll = DATA.rows.filter((r) => r.farm.verdict === 'Farm').length;
    if (state.verdict === 'Farm') {
      parts.push('<span class="farm">' + rows.length + ' Farm case' + (rows.length === 1 ? '' : 's') + '</span> at $1,000: break-even ≤ 5% and the 8% scenario nets ≥ $25. The full set is ' + farmAll + ', all below the $50M floor; the watchlist’s largest implied values are not the best farms at this size.');
    } else if (state.verdict === 'Marginal') {
      parts.push('<span class="marginal">' + rows.length + ' Marginal case' + (rows.length === 1 ? '' : 's') + '</span>: break-even ≤ 12%, but the 8% scenario does not clear the $25 net bar.');
    } else if (state.verdict === 'Skip') {
      parts.push(rows.length + ' Skip case' + (rows.length === 1 ? '' : 's') + ': the $1,000 position does not clear the 12% break-even test.');
    } else if (state.watch) {
      parts.push(rows.length + ' watchlist row' + (rows.length === 1 ? '' : 's') + ': every one of the ' + DATA.watchlist_size + ' is ranked.');
    } else {
      parts.push(rows.length + ' row' + (rows.length === 1 ? '' : 's') + ' · ' + DATA.watchlist_size + ' watchlist · ' + DATA.universe.off_list_above_floor + ' off-list above the $50M floor · ' + DATA.universe.early_below_floor + ' early below it.');
    }
    if (state.category !== 'all') parts.push('Category: ' + esc(state.category) + '.');
    if (state.conf !== 'all') parts.push('Confidence: ' + esc(state.conf) + '.');
    return parts.join(' ');
  }

  function renderBoardRows() {
    const rows = filteredRows();
    const tbody = document.getElementById('rows');
    if (!tbody) return;
    if (rows.length === 0) {
      tbody.innerHTML = '<tr><td colspan="9"><div class="empty"><b>No rows match.</b><br>Clear a filter or search for another protocol.</div></td></tr>';
    } else {
      tbody.innerHTML = rows.map(rowHtml).join('');
    }
    const count = document.getElementById('count');
    if (count) count.innerHTML = '<strong>' + rows.length + '</strong> of ' + DATA.rows.length + ' rows';
    const note = document.getElementById('filter-note');
    if (note) note.innerHTML = noteHtml(rows);
    updateSort();
  }

  function openRow(slug) {
    lastBoardHash = boardHash();
    location.hash = '#/p/' + encodeURIComponent(slug);
  }

  function renderBoard() {
    const counts = countVerdicts();
    main.innerHTML = [
      '<section class="board-head"><div><h1>The launch board</h1><p><strong>' + DATA.board_size + ' pre-token protocols</strong> ranked by the multiple the market pays for comparable live protocols. Implied value is a relative-value claim, not a launch forecast; the band is the 80% leave-one-out range.</p></div><div class="head-right"><div class="big">' + DATA.board_size + ' ranked / ' + DATA.watchlist_size + ' watchlist</div><div class="small">' + DATA.universe.total + ' protocols read · ' + DATA.universe.live + ' live-token</div></div></section>',
      '<section class="kpis">' + kpiHtml(counts) + '</section>',
      '<section class="filters" aria-label="Board filters">',
      '<label class="sr-only" for="q">Search protocols</label><div class="search"><input id="q" type="search" placeholder="Search protocol, category, chain" value="' + esc(state.q) + '" autocomplete="off"></div>',
      '<label class="sr-only" for="cat">Category</label><select id="cat">' + categoryOptions() + '</select>',
      '<div class="seg" role="group" aria-label="Farm verdict">' + segButton('all', 'All') + segButton('Farm', 'Farm') + segButton('Marginal', 'Marginal') + segButton('Skip', 'Skip') + '</div>',
      '<button class="toggle" id="watch" aria-pressed="' + state.watch + '">Watchlist</button>',
      '<label class="sr-only" for="conf">Confidence</label><select id="conf">' + confOptions() + '</select>',
      '<span class="count" id="count" aria-live="polite"></span>',
      '</section>',
      '<div class="filter-note" id="filter-note"></div>',
      '<div class="table-wrap"><table class="board"><thead><tr>' + headerHtml() + '</tr></thead><tbody id="rows"></tbody></table></div>',
    ].join('');
    lastBoardHash = boardHash();
    renderBoardRows();

    const q = document.getElementById('q');
    q.addEventListener('input', () => {
      state.q = q.value;
      syncHash(true);
      renderBoardRows();
    });
    document.getElementById('cat').addEventListener('change', (e) => {
      state.category = e.target.value;
      syncHash(true);
      renderBoardRows();
    });
    document.getElementById('conf').addEventListener('change', (e) => {
      state.conf = e.target.value;
      syncHash(true);
      renderBoardRows();
    });
    document.getElementById('watch').addEventListener('click', (e) => {
      state.watch = !state.watch;
      e.currentTarget.setAttribute('aria-pressed', String(state.watch));
      syncHash(true);
      renderBoardRows();
    });
    document.querySelectorAll('.seg button').forEach((b) => b.addEventListener('click', () => {
      state.verdict = b.dataset.verdict;
      document.querySelectorAll('.seg button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      syncHash(true);
      renderBoardRows();
    }));
    document.querySelectorAll('.board th [data-sort]').forEach((b) => b.addEventListener('click', () => toggleSort(b.dataset.sort)));
    const tbody = document.getElementById('rows');
    tbody.addEventListener('click', (e) => {
      const tr = e.target.closest('tr[data-slug]');
      if (tr) openRow(tr.dataset.slug);
    });
    tbody.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const tr = e.target.closest('tr[data-slug]');
      if (!tr) return;
      e.preventDefault();
      openRow(tr.dataset.slug);
    });
  }

  // ---------------------------------------------------------------- detail

  function findRow(slug) {
    return DATA.rows.find((r) => r.slug === slug) || null;
  }

  function detailHead(r) {
    const meta = [
      esc(r.category || 'Uncategorised'),
      esc(r.chains.join(' · ')),
      r.watchlist ? '<span class="chip w">Watchlist</span>' : '<span class="chip off">Off-list</span>',
      conf(r.confidence),
      'rank ' + r.rank,
    ];
    return '<section class="detail-head"><div class="detail-title"><div class="crumbs"><a href="' + esc(lastBoardHash) + '">Board</a> / ' + esc(r.slug) + '</div><h1>' + esc(r.name) + '</h1><div class="meta">' + meta.join(' <span aria-hidden="true">·</span> ') + '</div></div>' +
      '<div class="detail-value"><div class="label">Implied value</div><div class="big">' + usd(r.implied_value_usd) + '</div><div class="sub">' + mult(r.implied_multiple) + ' TVL · 80% band ' + usd(r.implied_low_usd) + '–' + usd(r.implied_high_usd) + '</div></div></section>';
  }

  function decomposePanel(r) {
    const m = r.model;
    const parts = [
      ['Intercept', m.intercept, ''],
      ['Size', m.size_component, 'size'],
      ['Age', m.age_component, 'age'],
      ['7d growth', m.growth_component, 'growth'],
      ['Category', m.category_effect, 'category'],
    ];
    const max = Math.max(0.01, Math.abs(m.log10_value), ...parts.map((p) => Math.abs(p[1])));
    const rows = parts.map(([label, value, cls]) => {
      const width = Math.abs(value) / max * 50;
      const left = value >= 0 ? 50 : 50 - width;
      return '<div class="build-row"><span class="lbl">' + label + '</span><span class="track"><span class="bar ' + cls + '" style="left:' + left.toFixed(2) + '%;width:' + width.toFixed(2) + '%"></span></span><span class="val">' + (value >= 0 ? '+' : '') + value.toFixed(3) + '</span></div>';
    }).join('');
    const totalWidth = Math.abs(m.log10_value) / max * 50;
    return '<section class="panel"><h2>How the number is built <span>' + esc(m.version) + ' · log10(implied value)</span></h2>' + rows +
      '<div class="build-row total"><span class="lbl">Total</span><span class="track"><span class="bar" style="left:' + (m.log10_value >= 0 ? 50 : 50 - totalWidth) + '%;width:' + totalWidth + '%"></span></span><span class="val">' + (m.log10_value >= 0 ? '+' : '') + m.log10_value.toFixed(3) + '</span></div>' +
      '<div class="build-row"><span class="lbl">10^total</span><span></span><span class="val">' + usd(r.implied_value_usd) + '</span></div>' +
      '<p class="note" style="margin-top:10px">The 80% band applies the leave-one-out residual range to this row; it is wide because launch multiples are wide.</p></section>';
  }

  function farmPanel(r) {
    const f = r.farm;
    const cls = f.verdict === 'Farm' ? 'farm' : f.verdict === 'Marginal' ? 'marginal' : 'skip';
    const scale = Math.min(100, f.break_even_pct / 12 * 100);
    const cost = (k, v) => '<div class="cost"><div class="k">' + k + '</div><div class="v">' + v + '</div></div>';
    return '<section class="panel"><h2>Farm case <span>$1,000 position</span></h2>' +
      '<div class="verdict-line">' + chip(f.verdict) + '<span class="big">' + pct(f.break_even_pct) + '</span><span class="net ' + (f.net_ev_usd >= 0 ? 'pos' : 'neg') + '">' + signedMoney(f.net_ev_usd) + ' net</span></div>' +
      '<p class="note" style="margin:0 0 10px">' + esc(f.verdict_reason) + '</p>' +
      '<div class="costs">' + cost('Gas', money2(f.gas_usd)) + cost('Opportunity', money2(f.opportunity_usd)) + cost('Slippage / IL', money2(f.slippage_usd)) + '</div>' +
      '<div class="compare">' +
      '<div class="compare-row"><span>Break-even</span><span class="compare-track"><span class="compare-fill ' + (f.verdict === 'Skip' ? 'cost' : '') + '" style="width:' + scale.toFixed(1) + '%"></span></span><span class="v">' + pct(f.break_even_pct) + '</span></div>' +
      '<div class="compare-row"><span>8% scenario</span><span class="compare-track"><span class="compare-fill" style="width:' + Math.min(100, f.scenario_airdrop_usd / Math.max(1, f.costs_usd * 4) * 100).toFixed(1) + '%"></span></span><span class="v">' + money2(f.scenario_airdrop_usd) + '</span></div>' +
      '<div class="compare-row"><span>Total cost</span><span class="compare-track"><span class="compare-fill cost" style="width:' + Math.min(100, f.costs_usd / Math.max(1, f.costs_usd * 4) * 100).toFixed(1) + '%"></span></span><span class="v">' + money2(f.costs_usd) + '</span></div>' +
      '</div>' +
      '<div class="model-mini" style="margin-top:12px"><div class="mini"><div class="k">Farmer share of TVL</div><div class="v">' + f.share_pct.toFixed(4) + '%</div></div><div class="mini"><div class="k">Hold / scenario</div><div class="v">' + f.hold_days + 'd · 8%</div></div></div>' +
      '</section>';
  }

  function stepsPanel(r) {
    return '<section class="panel"><h2>The plan <span>costed, repeatable</span></h2><ol class="steps">' + r.farm_steps.map((s) => '<li>' + esc(s) + '</li>').join('') + '</ol></section>';
  }

  function compsPanel(r) {
    const rows = r.comps.map((c) => '<tr><td>' + esc(c.name) + '</td><td class="r">' + usd(c.tvl_usd) + '</td><td class="r">' + usd(c.mcap_usd) + '</td><td class="r">' + mult(c.multiple) + '</td></tr>').join('');
    return '<section class="panel"><h2>Live comparables <span>' + r.category_comps + ' in ' + esc(r.category || 'Uncategorised') + '</span></h2>' +
      '<table class="comp-table"><thead><tr><th>Protocol</th><th style="text-align:right">TVL</th><th style="text-align:right">Mcap</th><th style="text-align:right">Multiple</th></tr></thead><tbody>' + rows + '</tbody></table>' +
      '<p class="note" style="margin-top:10px">The five nearest by TVL in the same category. Their multiples are what the curve is fitted to; the radar does not assume this protocol will price like any one of them.</p></section>';
  }

  function flagsPanel(r) {
    const flags = r.risk_flags.length > 0 ? r.risk_flags.map((f) => '<li>' + esc(f) + '</li>').join('') : '<li>No flag at this size: category depth, range and age all clear.</li>';
    return '<section class="panel"><h2>Risk flags <span>read before sizing</span></h2><ul class="flags">' + flags + '</ul>' +
      '<div class="note" style="margin-top:10px"><strong>This is a relative-value claim.</strong> It says what comparable live protocols imply, not that a token will launch or that the protocol will reach this value.</div></section>';
  }

  function recordPanel(r) {
    const mini = (k, v) => '<div class="mini"><div class="k">' + k + '</div><div class="v">' + v + '</div></div>';
    return '<section class="panel"><h2>Snapshot record <span>' + esc(DATA.as_of) + '</span></h2><div class="model-mini">' +
      mini('TVL', usd(r.tvl_usd)) + mini('7d change', r.change_7d === null ? '—' : (r.change_7d > 0 ? '+' : '') + r.change_7d.toFixed(2) + '%') +
      mini('Listed', esc(r.listed_at || 'unknown')) + mini('Age', r.age_days === null ? '—' : commas(r.age_days) + 'd') +
      mini('Market cap', r.mcap_usd === null ? 'no token' : usd(r.mcap_usd)) + mini('Rank band', r.rank_low + '–' + r.rank_high) +
      mini('Category comps', String(r.category_comps)) + mini('Watchlist', r.watchlist ? 'yes' : 'off-list') +
      '</div><div class="note" style="margin-top:10px">The band is the 80% leave-one-out interval; it is wide because launch multiples are wide. Chains: ' + esc(r.chains.join(', ')) + '.</div></section>';
  }

  function renderDetail(slug) {
    const r = findRow(slug);
    if (!r) {
      main.innerHTML = '<div class="empty"><b>No protocol named “' + esc(slug) + '”.</b><br><a class="back" href="' + esc(lastBoardHash) + '">← Back to the board</a></div>';
      return;
    }
    main.innerHTML = detailHead(r) + '<div class="detail-grid">' + decomposePanel(r) + farmPanel(r) + stepsPanel(r) + compsPanel(r) + flagsPanel(r) + recordPanel(r) + '</div>' +
      '<div style="padding:12px 22px"><a class="back" href="' + esc(lastBoardHash) + '">← Back to the board</a></div>';
  }

  // ---------------------------------------------------------------- universe

  function accountRow(label, value, note, total) {
    return '<div class="account-row' + (total ? ' total' : '') + '"><span class="lbl">' + label + '</span><span class="num">' + commas(value) + '</span><span class="acc-note">' + note + '</span></div>';
  }

  function renderUniverse() {
    const u = DATA.universe;
    const excl = u.excluded_groups.slice().sort((a, b) => b.count - a.count || (a.reason < b.reason ? -1 : 1));
    const exclRows = excl.map((g) => '<tr><td>' + esc(g.reason) + '</td><td class="n">' + g.count + '</td><td>' + esc(g.examples.slice(0, 3).join(', ')) + '</td></tr>').join('');
    const liveRows = DATA.live.map((l) => '<tr><td>' + esc(l.name) + '<br><span style="color:var(--dim)">' + esc(l.category || 'Uncategorised') + '</span></td><td class="r">' + usd(l.tvl_usd) + '</td><td class="r">' + usd(l.mcap_usd) + '</td><td class="r">' + mult(l.multiple) + '</td><td class="r">' + (l.change_7d === null ? '—' : (l.change_7d > 0 ? '+' : '') + l.change_7d.toFixed(2) + '%') + '</td><td class="r">' + (l.age_days === null ? '—' : commas(l.age_days) + 'd') + '</td></tr>').join('');
    main.innerHTML = '<section class="view-head"><h1>The universe</h1><p>Every protocol in the snapshot is accounted for. The model learns only from live-token records with a positive market cap and TVL; the board ranks the pre-token records that clear the house floor and are not a bridge, CEX, liquid-staking wrapper or versioned duplicate.</p></section>' +
      '<section class="hero3">' +
      '<div class="cell"><div class="k">Protocols read</div><div class="v">' + u.total + '</div><div class="s">DefiLlama protocols API · ' + esc(DATA.as_of) + '</div></div>' +
      '<div class="cell"><div class="k">Live-token records</div><div class="v">' + u.live + '</div><div class="s">' + u.comparable + ' usable comparables · ' + (u.live - u.comparable) + ' without a positive mcap</div></div>' +
      '<div class="cell"><div class="k">Records with no token</div><div class="v"><em>' + u.pre + '</em></div><div class="s">' + u.eligible + ' ranked · ' + u.excluded + ' set aside</div></div>' +
      '</section>' +
      '<div class="flow">' +
      '<section class="panel"><h2>How 758 becomes 198</h2>' +
      accountRow('Snapshot protocols', u.total, 'one record per protocol') +
      accountRow('Live-token records', u.live, 'mcap present, positive or not') +
      accountRow('Null market cap', u.live_null_mcap, 'not a usable multiple') +
      accountRow('Zero market cap', u.live_zero_mcap, 'not a usable multiple') +
      accountRow('Negative market cap', u.live_negative_mcap, 'one bad record') +
      accountRow('Live comparables', u.comparable, 'mcap > 0 and TVL > 0', true) +
      accountRow('Pre-token records', u.pre, 'no token in the snapshot') +
      accountRow('Watchlist', u.watchlist, 'the 40 house slugs') +
      accountRow('Off-list above floor', u.off_list_above_floor, 'ranked, confidence-penalised') +
      accountRow('Early below floor', u.early_below_floor, 'ranked, wide premium') +
      accountRow('Ranked board', u.eligible, 'watchlist + off-list + early', true) +
      accountRow('Set aside', u.excluded, 'bridges, CEX, wrappers, versions') +
      '<p class="note" style="margin-top:10px">The snapshot has no <code>parentProtocol</code> field, so off-list protocols above the $50M floor cannot be matched to a watchlist parent. They are ranked and flagged rather than silently dropped or silently mixed.</p></section>' +
      '<section class="panel"><h2>Why ' + u.excluded + ' are set aside</h2><table class="excl-table"><thead><tr><th>Rule</th><th style="text-align:right">Count</th><th>Examples</th></tr></thead><tbody>' + exclRows +
      '<tr><td><strong>Total</strong></td><td class="n"><strong>' + u.excluded + '</strong></td><td>sum of the rules above</td></tr></tbody></table>' +
      '<p class="note" style="margin-top:10px">Bridges and CEX records are infrastructure or custodial balance sheets, not pre-launch protocols. Wrapped, staked, restaked and versioned names duplicate a parent. Each exclusion is a category or name rule, applied before scoring.</p></section></div>' +
      '<section class="view-head" style="border-top:1px solid var(--line)"><h1>Live comparables</h1><p>' + u.comparable + ' records with a positive market cap and TVL. Sorted by market cap. These are the only rows the regression sees.</p></section>' +
      '<div class="table-wrap"><table class="comps-table"><thead><tr><th>Protocol</th><th style="text-align:right">TVL</th><th style="text-align:right">Mcap</th><th style="text-align:right">Mcap / TVL</th><th style="text-align:right">7d</th><th style="text-align:right">Age</th></tr></thead><tbody>' + liveRows + '</tbody></table></div>';
  }

  // ---------------------------------------------------------------- method

  function ciBar(c, min, span) {
    const left = (c.low - min) / span * 100;
    const width = Math.max(1, (c.high - c.low) / span * 100);
    const dot = (c.value - min) / span * 100;
    return '<span class="ci" aria-hidden="true"><span class="line" style="left:' + left.toFixed(1) + '%;width:' + width.toFixed(1) + '%"></span><span class="dot" style="left:' + dot.toFixed(1) + '%"></span></span>';
  }

  function metric(k, v, s) {
    return '<div class="metric"><div class="k">' + k + '</div><div class="v">' + v + '</div><div class="s">' + s + '</div></div>';
  }

  function renderMethod() {
    if (!MODEL) {
      main.innerHTML = '<div class="empty"><b>The model card is missing.</b><br>Run <code>main.ts</code> so <code>dashboard/model.js</code> is written beside the page.</div>';
      return;
    }
    const v = MODEL.validation;
    const coef = MODEL.coefficients;
    const lows = coef.map((c) => c.low);
    const highs = coef.map((c) => c.high);
    const min = Math.min(...lows);
    const span = Math.max(0.0001, Math.max(...highs) - min);
    const coefRows = coef.map((c) => '<tr><td>' + esc(c.name) + '</td><td class="r">' + c.value.toFixed(4) + '</td><td class="r">' + c.low.toFixed(3) + ' – ' + c.high.toFixed(3) + '</td><td>' + ciBar(c, min, span) + '</td></tr>').join('');
    const effects = MODEL.category_effects.map((e) => '<tr><td>' + esc(e.category) + '</td><td class="r">' + (e.effect >= 0 ? '+' : '') + e.effect.toFixed(3) + '</td><td class="r">' + e.count + '</td></tr>').join('');
    const hold = MODEL.farm.hold_days;
    main.innerHTML = '<section class="view-head"><h1>The method</h1><p>A Huber regression of live-token market cap on size, age, recent growth and a shrunk category effect. Every number below comes from the same build that wrote the board.</p></section>' +
      '<section class="panel"><h2>The equation <span>' + esc(MODEL.version) + ' · fit on ' + v.comparable_count + ' comparables</span></h2><div class="equation">' + esc(MODEL.equation) + '</div>' +
      '<div class="note" style="margin-top:10px"><strong>Response:</strong> ' + esc(MODEL.response) + ' <strong>Snapshot:</strong> ' + esc(MODEL.as_of) + '.</div></section>' +
      '<section class="metrics">' +
      metric('In-sample R²', v.in_sample.r2.toFixed(3), 'on ' + v.comparable_count + ' comparables') +
      metric('10-fold CV MAE', v.cv.mae.toFixed(3), '×' + v.cv.factor.toFixed(2) + ' typical error · rank ' + v.cv.rank_correlation.toFixed(2)) +
      metric('Leave-one-out MAE', v.loo.mae.toFixed(3), '×' + v.loo.factor.toFixed(2) + ' typical error · no row sees itself') +
      metric('80% band coverage', (v.loo.coverage_80 * 100).toFixed(1) + '%', 'leave-one-out residuals, q10 ' + v.loo.q10.toFixed(2) + ' to q90 ' + v.loo.q90.toFixed(2)) +
      metric('Walk-forward MAE', v.walk_forward.mae.toFixed(3), 'train ' + v.walk_forward.train + ' before ' + v.walk_forward.cutoff + ' · test ' + v.walk_forward.test) +
      metric('Median baseline MAE', v.baseline.mae.toFixed(3), 'no features: the median market cap') +
      metric('Placebo MAE', v.placebo.mae.toFixed(3), 'response shuffled, refit · chance level') +
      metric('Winsor bounds', v.winsor.low.toFixed(2) + ' / ' + v.winsor.high.toFixed(2), 'log10 implied value, 2.5 / 97.5 percentile') +
      metric('Interval band', v.interval.low_q.toFixed(2) + ' / ' + v.interval.high_q.toFixed(2), 'log10 implied value, applied to every row') +
      '</section>' +
      '<div class="flow"><section class="panel"><h2>Coefficients <span>90% bootstrap interval</span></h2><table class="coef-table"><thead><tr><th>Coefficient</th><th style="text-align:right">Value</th><th style="text-align:right">5–95%</th><th>Interval</th></tr></thead><tbody>' + coefRows + '</tbody></table>' +
      '<p class="note" style="margin-top:10px">The size coefficient is positive but below one: implied value rises with TVL, less than proportionally, so the multiple falls as TVL grows. Age and growth are small corrections in practice because most 7-day moves sit inside ±15%.</p></section>' +
      '<section class="panel"><h2>Category effects <span>shrunk toward zero</span></h2><table class="cat-table"><thead><tr><th>Category</th><th style="text-align:right">Effect</th><th style="text-align:right">Comps</th></tr></thead><tbody>' + effects + '</tbody></table>' +
      '<p class="note" style="margin-top:10px">Effects are empirical-Bayes shrunk with a prior of ' + MODEL.farm.category_shrink + ' comparables at zero. A category with no live comparable gets a zero effect, not a free premium.</p></section></div>' +
      '<div class="flow"><section class="panel"><h2>Farm assumptions <span>a break-even test, not a probability</span></h2><ul class="limits">' +
      '<li><strong>$' + commas(MODEL.farm.capital_usd) + '</strong> of USDC per position; the farmer’s share is capital divided by TVL.</li>' +
      '<li>The scenario airdrop is <strong>' + (MODEL.farm.airdrop_scenario * 100).toFixed(0) + '%</strong> of implied value, paid pro rata to the farmer’s share.</li>' +
      '<li>Costs are gas, a <strong>' + (MODEL.farm.opportunity_rate * 100).toFixed(0) + '%</strong> annual opportunity cost and a category slippage allowance.</li>' +
      '<li>Hold is ' + hold.young + ' days under 180 days old, ' + hold.mid + ' days under a year, ' + hold.mature + ' days after; ' + hold.unknown + ' when the age is unknown.</li>' +
      '<li><strong>Farm:</strong> ' + esc(MODEL.farm.verdict_rules.farm) + '.</li><li><strong>Marginal:</strong> ' + esc(MODEL.farm.verdict_rules.marginal) + '.</li><li><strong>Skip:</strong> ' + esc(MODEL.farm.verdict_rules.skip) + '.</li></ul></section>' +
      '<section class="panel"><h2>Limits <span>what this cannot say</span></h2><ul class="limits">' + MODEL.limitations.map((l) => '<li>' + esc(l) + '</li>').join('') + '</ul>' +
      '<p class="note" style="margin-top:10px"><strong>Integrity:</strong> the page makes no network request. The build reads one snapshot, writes the board and the data once, and two runs produce the same bytes.</p></section></div>';
  }

  // ---------------------------------------------------------------- router

  function setNav() {
    document.querySelectorAll('.nav a').forEach((a) => {
      const view = state.view === 'detail' ? 'board' : state.view;
      a.setAttribute('aria-current', a.dataset.view === view ? 'page' : 'false');
    });
  }

  function route() {
    parseHash();
    sanitize();
    setNav();
    if (state.view === 'detail') renderDetail(state.slug);
    else if (state.view === 'universe') renderUniverse();
    else if (state.view === 'method') renderMethod();
    else renderBoard();
    main.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }

  window.addEventListener('hashchange', route);
  asof.textContent = DATA.as_of;
  document.getElementById('foot-left').textContent = DATA.model_version + ' · ' + DATA.board_size + ' ranked · ' + DATA.live_size + ' live comparables · no network';
  route();
})();
