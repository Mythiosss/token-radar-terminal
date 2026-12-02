/* Launch Radar model. main.ts runs this file to write board.json; the page runs the same file for
 * every screen. Protocol measurements come from the sealed snapshot; scenario assumptions are stated below.
 *
 * The model has two fitted parts and one stated plan:
 *   1. value if a token launches: ln(mcap) = a + b ln(TVL) + family + category + main chain, fitted on
 *      the live tokens, with each level shrunk by n/(n+k). Every term is tested by leaving it out.
 *   2. token odds: a logistic fit on every non-CEX protocol's record (has a token or not), using
 *      log TVL, log age, log chain count and the 7-day TVL change. The subset is chosen by held-out
 *      Brier over all 15 non-empty subsets; the bands are the held-out residual quantiles.
 *   3. farm plan: a $10,000 ticket, 12 weeks, 3.5% of the implied value assumed to go to users pro
 *      rata to TVL, gas by chain, a 3%/yr risk charge and a 4%/yr T-bill benchmark. Net of fees is
 *      what the table shows; the verdict compares it with the benchmark and $10/hour.
 */
(function (root) {
  'use strict';

  var SET_ASIDE_CATS = ['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX'];
  var VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
  var DERIVATIVE = /\b(wrapped|staked|staking)\b/i;
  var EXCHANGE = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)/;

  // A thin category borrows strength from its family, a family from the whole market.
  var FAMILY = {
    Trading: ['Dexs', 'Derivatives', 'Options', 'Prediction Market', 'Interest Rate Derivatives', 'Synthetics', 'OTC Marketplace', 'NFT Marketplace', 'Launchpad'],
    Credit: ['Lending', 'CDP', 'CDP Manager', 'Uncollateralized Lending', 'Collateral Markets', 'Collateral Management'],
    Vaults: ['Risk Curators', 'Onchain Capital Allocator', 'Yield', 'Yield Aggregator', 'Basis Trading', 'Liquidity Manager', 'Leveraged Farming', 'Farm', 'Indexes', 'Options Vault', 'Governance Incentives'],
    Stables: ['RWA', 'Dual-Token Stablecoin', 'Stablecoin Wrapper', 'Stablecoin Issuer', 'Algo-Stables', 'Reserve Currency', 'CeDeFi'],
    Staking: ['Liquid Staking', 'Liquid Restaking', 'Restaking', 'Staking Pool', 'Restaked BTC', 'Anchor BTC', 'Decentralized BTC'],
    Infra: ['Chain', 'Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Payments', 'Privacy', 'Crypto Card Issuer', 'Insurance', 'AI Agents', 'Decentralized AI', 'Token Locker', 'DOR'],
  };
  var FAMILY_OF = {};
  Object.keys(FAMILY).forEach(function (f) { FAMILY[f].forEach(function (c) { FAMILY_OF[c] = f; }); });

  // Every constant the page states. The plan's defaults are the table's defaults.
  var M = {
    k_family: 6, k_category: 4, k_chain: 10,
    growth_floor: -40, growth_cap: 60,
    unknown_age_days: 365, parent_haircut: 0.5,
    odds_folds: 5, odds_iters: 1600, odds_lr: 0.5,
    deposit_usd: 10000, drop_share: 0.035, weeks: 12,
    risk_apr: 0.03, tbill_apr: 0.04, farm_hour_usd: 10,
  };

  // One transaction's cost per chain, USD (late-2026 typical); anything else 0.1.
  var GAS = {
    Ethereum: 2.5, Bitcoin: 1.5, Tron: 1.2, Binance: 0.08, Base: 0.03, Arbitrum: 0.05,
    Optimism: 0.03, Polygon: 0.02, Solana: 0.01, Sui: 0.01, Aptos: 0.01, Sei: 0.01,
    Plasma: 0.05, Unichain: 0.02, Ink: 0.02, Monad: 0.02, 'Hyperliquid L1': 0.01,
    Berachain: 0.03, Sonic: 0.02, Scroll: 0.05, Linea: 0.05, 'zkSync Era': 0.05,
    Mantle: 0.02, Blast: 0.03, Ronin: 0.02, Katana: 0.02, Corn: 0.02, BOB: 0.05,
    BSquared: 0.05, 'Plume Mainnet': 0.02, 'Reya Network': 0.02, Bittensor: 0.02,
    Tempo: 0.02, Stable: 0.02, Morph: 0.02, Arc: 0.02, 'Robinhood Chain': 0.02,
  };

  function family(cat) { return FAMILY_OF[cat] || 'Other'; }
  function hasToken(p) { return p.gecko_id !== null || p.symbol !== null; }
  function primaryChain(p) { return p.chains.length ? p.chains[0] : 'Unknown'; }
  function ageDays(asOf, listed) {
    if (!listed) return null;
    return Math.max(0, Math.floor((Date.parse(asOf + 'T00:00:00Z') - Date.parse(listed + 'T00:00:00Z')) / 864e5));
  }
  function clamp(x, lo, hi) { return Math.min(hi, Math.max(lo, x)); }
  function median(xs) {
    var s = xs.slice().sort(function (a, b) { return a - b; }), n = s.length;
    return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0;
  }
  function quantile(xs, q) {
    var s = xs.slice().sort(function (a, b) { return a - b; });
    if (!s.length) return 0;
    var i = (s.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
    return s[lo] + (s[hi] - s[lo]) * (i - lo);
  }
  function bySlug(a, b) { return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0; }
  function nice(x) { return x >= 1000 ? Math.round(x / 250) * 250 : Math.round(x / 50) * 50; }

  function usd(x) {
    var a = Math.abs(x);
    var s = a >= 1e9 ? (a / 1e9).toFixed(2) + 'B' : a >= 1e6 ? (a / 1e6).toFixed(1) + 'M' : a >= 1e4 ? (a / 1e3).toFixed(1) + 'K' : a >= 999.5 ? Math.floor(Math.round(a) / 1000) + ',' + String(Math.round(a) % 1000).padStart(3, '0') : a >= 100 ? a.toFixed(0) : a.toFixed(2);
    return (x < 0 ? '-$' : '$') + s;
  }
  function pct(x) { return x === null || x === undefined ? 'n/a' : (x >= 0 ? '+' : '') + x.toFixed(1) + '%'; }
  function x2(x) { return 'x' + (x >= 10 ? x.toFixed(1) : x.toFixed(2)); }

  /** Why a pre-token protocol is left off the board (the watchlist rule), or null when it is ranked. */
  function setAsideReason(p) {
    if (p.category === 'CEX') return 'CEX: an exchange\'s custody, not a protocol to farm';
    if (SET_ASIDE_CATS.indexOf(p.category) >= 0) return p.category + ': a wrapped, staked or bridged product';
    if (VERSIONED.test(p.name)) return 'Name ends in a version marker';
    if (DERIVATIVE.test(p.name)) return 'Name says wrapped, staked or staking';
    if (EXCHANGE.test(p.name)) return 'Name begins with an exchange';
    return null;
  }

  var AS_OF;
  var EXTRA = {
    growth: function (c) { return Math.log(1 + clamp(c.change_7d || 0, M.growth_floor, M.growth_cap) / 100); },
    age: function (c) { var d = ageDays(AS_OF, c.listed_at); return Math.log(1 + (d === null ? M.unknown_age_days : d) / 365); },
    chains: function (c) { return Math.log(c.chains.length); },
  };

  /** Fit ln(mcap) = a + b ln(TVL) + family + category + chain on the live tokens. */
  function fit(comps, off, add) {
    var n = comps.length, mx = 0, my = 0, sxy = 0, sxx = 0;
    comps.forEach(function (c) { mx += Math.log(c.tvl_usd) / n; my += Math.log(c.mcap_usd) / n; });
    comps.forEach(function (c) {
      var dx = Math.log(c.tvl_usd) - mx;
      sxy += dx * (Math.log(c.mcap_usd) - my); sxx += dx * dx;
    });
    var b = sxx > 0 && off !== 'size' ? sxy / sxx : 1, a = my - b * mx;
    var res = comps.map(function (c) { return Math.log(c.mcap_usd) - a - b * Math.log(c.tvl_usd); });
    // One backfitting pass: each level keeps n/(n+k) of the residual mean left by the level above.
    function shrink(keyOf, k) {
      var sum = {}, cnt = {}, eff = {};
      comps.forEach(function (c, i) { var key = keyOf(c); sum[key] = (sum[key] || 0) + res[i]; cnt[key] = (cnt[key] || 0) + 1; });
      Object.keys(sum).forEach(function (key) { eff[key] = sum[key] / (cnt[key] + k); });
      comps.forEach(function (c, i) { res[i] -= eff[keyOf(c)]; });
      return { eff: eff, n: cnt };
    }
    var none = { eff: {}, n: {} };
    var fam = off === 'fam' ? none : shrink(function (c) { return family(c.category); }, M.k_family);
    var cat = off === 'cat' ? none : shrink(function (c) { return c.category; }, M.k_category);
    var chain = off === 'chain' ? none : shrink(primaryChain, M.k_chain);
    var F = { a: a, b: b, n: n, fam: fam, cat: cat, chain: chain };
    if (add) {
      var z = comps.map(EXTRA[add]), mz = z.reduce(function (t, v) { return t + v / n; }, 0), szr = 0, szz = 0;
      z.forEach(function (v, i) { szr += (v - mz) * res[i]; szz += (v - mz) * (v - mz); });
      F.x = [EXTRA[add], szz ? szr / szz : 0, mz];
    }
    return F;
  }

  /** The comps value of a TVL in one category and chain, with each factor kept for the waterfall. */
  function compsValue(F, p) {
    var base = Math.exp(F.a + F.b * Math.log(p.tvl_usd));
    var fam = Math.exp(F.fam.eff[family(p.category)] || 0);
    var cat = Math.exp(F.cat.eff[p.category] || 0);
    var chain = Math.exp(F.chain.eff[primaryChain(p)] || 0);
    var x = F.x ? Math.exp(F.x[1] * (F.x[0](p) - F.x[2])) : 1;
    return { base: base, fam: fam, cat: cat, chain: chain, value: base * fam * cat * chain * x };
  }

  /** Leave one live token out; its signed miss sets the range. Leave a whole family out as the second test. */
  function backtest(comps, off, add) {
    function signed(F, c) { return Math.log(compsValue(F, c).value / c.mcap_usd); }
    var res = comps.map(function (c, i) { return signed(fit(comps.slice(0, i).concat(comps.slice(i + 1)), off, add), c); }), fam = [];
    Object.keys(FAMILY).forEach(function (f) {
      function inF(c) { return family(c.category) === f; }
      var F = fit(comps.filter(function (c) { return !inF(c); }), off, add);
      comps.filter(inF).forEach(function (c) { fam.push(Math.abs(signed(F, c))); });
    });
    var errs = res.map(Math.abs);
    return {
      miss: Math.exp(median(errs)), family_miss: Math.exp(median(fam)),
      within3x: errs.filter(function (e) { return e <= Math.log(3); }).length / errs.length,
      q10: quantile(res, 0.10), q25: quantile(res, 0.25), q50: quantile(res, 0.50), q75: quantile(res, 0.75), q90: quantile(res, 0.90),
      cover25: res.filter(function (e) { return e >= quantile(res, 0.25) && e <= quantile(res, 0.75); }).length / res.length,
      cover10: res.filter(function (e) { return e >= quantile(res, 0.10) && e <= quantile(res, 0.90); }).length / res.length,
    };
  }

  /** Every structural term and every candidate, tested by the held-out miss. */
  function valueTerms(comps, base) {
    var list = [
      ['Size curve TVL^b', 'size', false], ['Family', 'fam', false], ['Category', 'cat', false],
      ['Main chain', 'chain', false], ['7-day TVL change', 'growth', true], ['Time with no token', 'age', true],
      ['Chain count', 'chains', true],
    ];
    return list.map(function (t) {
      var r = t[2] ? backtest(comps, null, t[1]) : backtest(comps, t[1]);
      var slope = t[2] ? fit(comps, null, t[1]).x[1] : null;
      return { term: t[0], key: t[1], added: t[2], miss: r.miss, family_miss: r.family_miss, slope: slope, kept: t[2] ? r.miss < base.miss : r.miss > base.miss };
    });
  }

  // ---------------------------------------------------------------- the odds model

  function sigmoid(z) { return 1 / (1 + Math.exp(-z)); }

  /** Fit a logistic model by gradient descent; data is [{y, x}]. Deterministic: fixed order, fixed steps. */
  function logistic(data, iters, lr) {
    var n = data.length, d = data[0].x.length, w = new Array(d).fill(0), b = 0;
    for (var it = 0; it < iters; it++) {
      var gw = new Array(d).fill(0), gb = 0;
      for (var i = 0; i < n; i++) {
        var r = data[i], z = b;
        for (var j = 0; j < d; j++) z += w[j] * r.x[j];
        var e = sigmoid(z) - r.y;
        for (var k = 0; k < d; k++) gw[k] += e * r.x[k];
        gb += e;
      }
      for (var q = 0; q < d; q++) w[q] -= lr * gw[q] / n;
      b -= lr * gb / n;
    }
    return { w: w, b: b };
  }

  var ODDS_FEATURES = ['tvl', 'age', 'chains', 'growth'];
  var ODDS_LABEL = { tvl: 'Log TVL', age: 'Log time listed', chains: 'Log chain count', growth: '7-day TVL change' };

  function oddsRaw(p) {
    return {
      tvl: Math.log(p.tvl_usd),
      age: Math.log(1 + (ageDays(AS_OF, p.listed_at) === null ? M.unknown_age_days : ageDays(AS_OF, p.listed_at)) / 365),
      chains: Math.log(p.chains.length),
      growth: clamp(p.change_7d || 0, M.growth_floor, M.growth_cap),
    };
  }

  function standardize(rows, feats) {
    var raw = rows.map(function (r) { return feats.map(function (f) { return r[f]; }); });
    var d = feats.length, mean = new Array(d).fill(0), sd = new Array(d).fill(0);
    raw.forEach(function (x) { x.forEach(function (v, j) { mean[j] += v / raw.length; }); });
    raw.forEach(function (x) { x.forEach(function (v, j) { sd[j] += (v - mean[j]) * (v - mean[j]) / raw.length; }); });
    for (var j = 0; j < d; j++) sd[j] = Math.sqrt(sd[j]) || 1;
    return { X: raw.map(function (x) { return x.map(function (v, j) { return (v - mean[j]) / sd[j]; }); }), mean: mean, sd: sd };
  }

  /** Five-fold held-out predictions, folds assigned by snapshot order (the snapshot is slug-sorted). */
  function cvOdds(rows, feats) {
    var out = [];
    for (var f = 0; f < M.odds_folds; f++) {
      var train = rows.filter(function (r, i) { return i % M.odds_folds !== f; });
      var test = rows.filter(function (r, i) { return i % M.odds_folds === f; });
      var st = standardize(train, feats);
      var data = train.map(function (r, i) { return { y: r.y, x: st.X[i] }; });
      var m = logistic(data, M.odds_iters, M.odds_lr);
      test.forEach(function (r) {
        var x = feats.map(function (key, j) { return (r[key] - st.mean[j]) / st.sd[j]; });
        var z = m.b;
        for (var j = 0; j < x.length; j++) z += m.w[j] * x[j];
        out.push({ y: r.y, p: sigmoid(z), slug: r.slug });
      });
    }
    return out;
  }

  function brierOf(preds) {
    return preds.reduce(function (s, o) { return s + (o.p - o.y) * (o.p - o.y); }, 0) / preds.length;
  }

  /** The odds model: every non-CEX protocol's record, the subset chosen by held-out Brier. */
  function oddsModel(snap) {
    var rows = snap.protocols.filter(function (p) { return p.category !== 'CEX'; }).map(function (p) {
      var r = oddsRaw(p);
      r.y = hasToken(p) ? 1 : 0; r.slug = p.slug;
      return r;
    });
    var baseRate = rows.reduce(function (s, r) { return s + r.y; }, 0) / rows.length;
    var baseBrier = rows.reduce(function (s, r) { return s + (baseRate - r.y) * (baseRate - r.y); }, 0) / rows.length;
    var subsets = [];
    for (var mask = 1; mask < 16; mask++) {
      var feats = ODDS_FEATURES.filter(function (_, i) { return mask & (1 << i); });
      var preds = cvOdds(rows, feats);
      subsets.push({ feats: feats, brier: brierOf(preds), preds: preds });
    }
    subsets.sort(function (a, b) { return a.brier - b.brier || a.feats.length - b.feats.length; });
    var best = subsets[0];
    var st = standardize(rows, best.feats);
    var model = logistic(rows.map(function (r, i) { return { y: r.y, x: st.X[i] }; }), M.odds_iters * 2, M.odds_lr);
    // Marginal tests: drop a kept term, add a dropped one; both by the same five-fold Brier.
    var terms = ODDS_FEATURES.map(function (key) {
      var kept = best.feats.indexOf(key) >= 0;
      var test = kept ? best.feats.filter(function (f) { return f !== key; }) : best.feats.concat(key);
      var b = brierOf(cvOdds(rows, test));
      return { key: key, label: ODDS_LABEL[key], kept: kept, coef: kept ? model.w[best.feats.indexOf(key)] : null, brier: b, delta: b - best.brier };
    });
    var bins = [[0, 0.2], [0.2, 0.4], [0.4, 0.6], [0.6, 0.8], [0.8, 1.01]].map(function (b) {
      var g = best.preds.filter(function (o) { return o.p >= b[0] && o.p < b[1]; });
      return { lo: b[0], hi: b[1], n: g.length, pred: g.length ? g.reduce(function (s, o) { return s + o.p; }, 0) / g.length : 0, obs: g.length ? g.reduce(function (s, o) { return s + o.y; }, 0) / g.length : 0 };
    });
    var acc = best.preds.filter(function (o) { return (o.p >= 0.5) === (o.y === 1); }).length / best.preds.length;
    return {
      feats: best.feats, w: model.w, b: model.b, mean: st.mean, sd: st.sd,
      n: rows.length, base_rate: baseRate, base_brier: baseBrier, brier: best.brier,
      brier_in: rows.reduce(function (s, r, i) { var z = model.b; best.feats.forEach(function (f, j) { z += model.w[j] * st.X[i][j]; }); var p = sigmoid(z); return s + (p - r.y) * (p - r.y); }, 0) / rows.length,
      accuracy: acc, terms: terms, bins: bins, subsets: subsets.length,
    };
  }

  function oddsOf(OM, p) {
    var raw = oddsRaw(p), z = OM.b;
    OM.feats.forEach(function (f, j) { z += OM.w[j] * (raw[f] - OM.mean[j]) / OM.sd[j]; });
    return sigmoid(z);
  }

  /** Odds for a protocol with a few fields moved, for the detail view's what-if table. */
  function oddsFor(radar, p, over) {
    var q = {};
    Object.keys(p).forEach(function (k) { q[k] = p[k]; });
    if (over) Object.keys(over).forEach(function (k) { q[k] = over[k]; });
    return oddsOf(radar.odds, q);
  }

  // ---------------------------------------------------------------- the farm plan

  var CORE = {
    'Risk Curators': ['Deposit {T} USDC into {N}\'s largest curated USDC vault on {C}; curator vaults allocate into Morpho/Euler-style lending markets, so keep the vault shares in the wallet, unmoved.', 'Add {Q} to a second {N} vault (WETH or another stable) so the wallet shows more than one strategy.'],
    'Onchain Capital Allocator': ['Deposit {T} into {N}\'s flagship vault on {C} and hold the receipt token in the same wallet.', 'Put {Q} into a second {N} strategy with a different asset to diversify exposure.'],
    Lending: ['Supply {T} USDC to {N} on {C}. Borrow {Q} of another asset at 25% LTV only if the official docs and your use case justify it; otherwise do not borrow.', 'Re-supply the borrowed {Q} only if documented terms make the loop worthwhile, keeping the health factor above 2.'],
    CDP: ['Deposit {T} of collateral in {N} on {C} and mint its stablecoin at no more than 40% LTV, only if docs verify the product.', 'Use {Q} of the minted stablecoin in a documented savings or stability product, if one exists.'],
    Dexs: ['Add {T} of liquidity to a documented stable or major pair on {N} ({C}); if it offers ranges, set one +/-5% around the price.', 'Route {Q} of swaps a week through {N} only if public terms make the activity worthwhile.'],
    Derivatives: ['Deposit {T} USDC as margin on a documented {N} market ({C}) and trade at 1-2x leverage, hedging elsewhere so you limit directional risk.', 'Put {Q} in a documented {N} liquidity product only if its fees and risks suit you.'],
    'Interest Rate Derivatives': ['Deposit {T} USDC as margin on a documented {N} rate market ({C}) and take a small hedged position.', 'Add {Q} to a documented {N} LP or vault product only if its terms suit you.'],
    'Basis Trading': ['Mint or deposit {T} into a documented {N} basis-yield product on {C} and hold the receipt token.', 'Pair {Q} of that token in a documented stable pool if one exists and its risks suit you.'],
    Yield: ['Deposit {T} into {N}\'s main yield vault on {C} and leave it to compound.', 'Split {Q} into a second {N} vault on another asset or chain.'],
    'Yield Aggregator': ['Deposit {T} into {N}\'s highest-TVL stable vault on {C} and leave it to auto-compound.', 'Add {Q} to a volatile-asset vault of {N} to broaden the footprint.'],
    RWA: ['Pass {N}\'s KYC or onboarding (1-3 days), then subscribe {T} to its tokenized product on {C}; check the minimum first.', 'Hold the RWA token in the wallet and use {Q} of it in any listed DeFi integration, a pool or collateral.'],
    Restaking: ['Restake {T} of ETH or BTC through {N} on {C} and delegate it to an active operator.', 'Spread {Q} to a second operator or network so the stake is not tied to one.'],
    'Collateral Markets': ['Deposit {T} of collateral into one of {N}\'s vaults on {C} that backs an active network.', 'Add {Q} to a second collateral vault with a different asset.'],
    'Staking Pool': ['Stake {T} of {C}\'s native asset through a documented {N} pool and keep the receipt token.', 'Use {Q} of the pool token in a documented {C} app only if it is useful and liquid.'],
    Chain: ['Bridge {T} to {N} and use its largest documented apps, such as a DEX or lending market, only if available.', 'Make {Q} of swaps a week on a documented {N} DEX only if public terms and costs justify the activity.'],
    Payments: ['Open a documented {N} channel or account on {C} with {T} and make real payments only if you have a genuine use.', 'Route {Q} of payments through it monthly only if the service and fees suit you.'],
    'Prediction Market': ['Fund {N} with {T} USDC on {C} and hold 3-5 positions in liquid markets, sized so no single loss passes 20%.', 'Provide {Q} of liquidity to a market if {N} pays makers.'],
    Insurance: ['Deposit {T} into {N}\'s underwriting or cover pool on {C}, accepting the slashing terms it states.', 'Buy a small cover ({Q}) on another position so the wallet uses both sides.'],
    CeDeFi: ['Deposit {T} into {N}\'s earn product on {C} and keep the receipt on-chain, in your own wallet.', 'Use {Q} of the receipt in any on-chain pool {N} lists.'],
    'Stablecoin Wrapper': ['Mint {T} of {N}\'s stablecoin on {C} and stake it into a documented yield-bearing form, if available.', 'Pair {Q} of it in a documented stable pool only if its risks and terms suit you.'],
    'Governance Incentives': ['Lock {T} in {N} on {C} and vote only under published governance rules.', 'Claim and re-lock rewards only if a public reward is live and you qualify.'],
  };
  var WEEKLY = {
    Trading: 'swap or trade at least {Q} of volume and re-centre any LP range that has drifted out',
    Credit: 'repay part of the borrow and re-borrow it, or add {Q} more collateral, keeping the health factor above 2',
    Vaults: 'claim and redeposit rewards only if they are publicly available and you qualify; check the listed markets',
    Stables: 'redeem or mint a small amount ({Q} max) only if both actions are documented and useful',
    Staking: 'claim and restake rewards only if publicly available; confirm the operator is active',
    Infra: 'make two real transactions through it, a payment, a swap or a bridge hop',
    Other: 'make one documented deposit or rebalance only if it has a genuine use',
  };
  var RISK = {
    Trading: 'impermanent loss: a 10% move costs a +/-5% range about 2.5%, so widen or exit when it drifts out twice',
    Credit: 'liquidation: alert at health factor 1.5 and repay at once below it',
    Vaults: 'curator risk: exit if one market holds over 30% of the vault or a listed market is paused',
    Stables: 'depeg: exit if the token trades under $0.99 for a day or redemptions queue',
    Staking: 'slashing: move if the operator misses duties or the unbonding queue passes 14 days',
    Infra: 'bridge risk: keep only what you use there and bridge the rest back',
    Other: 'contract risk: stay within the ticket and read every protocol notice',
  };
  var CORE_BY_FAMILY = { Trading: CORE.Dexs, Credit: CORE.Lending, Vaults: CORE.Yield, Stables: CORE['Stablecoin Wrapper'], Staking: CORE.Restaking, Infra: CORE.Chain, Other: CORE.Yield };

  /**
   * A protocol's farm plan: ten steps, each with what it costs and how long it takes, sized from the
   * stated $10,000 ticket and 12-week horizon, and priced against its implied value.
   */
  function farmPlan(row) {
    var chain = row.chains.length ? row.chains[0] : 'its main chain';
    var gas = GAS[chain] !== undefined ? GAS[chain] : 0.1;
    var ticket = M.deposit_usd, quarter = ticket / 4, weeks = M.weeks;
    var tpl = CORE[row.category] || CORE_BY_FAMILY[row.family];
    function fill(s) { return s.replace(/\{T\}/g, usd(ticket)).replace(/\{Q\}/g, usd(quarter)).replace(/\{N\}/g, row.name).replace(/\{C\}/g, chain); }
    var bridge = chain === 'Ethereum' ? 0 : chain === 'Bitcoin' ? 4 : 1.5;
    var g7 = row.change_7d;
    var trend = g7 === null ? 'no 7-day TVL change is reported' : 'TVL moved ' + (g7 >= 0 ? '+' : '') + g7.toFixed(1) + '% in 7 days';
    var entry = g7 !== null && g7 < -5 ? 'Enter in two halves a week apart, since ' + trend + '.' : 'Enter in one go: ' + trend + '.';
    var multi = row.chains.length > 1 ? ' DefiLlama counts it on ' + row.chains.length + ' chains; ' + row.chains[1] + ' is the next one to try.' : '';
    var tx = 7 + weeks;
    var fees = bridge + gas * tx;
    var drop = row.implied_value_usd * M.drop_share * ticket / row.tvl_usd;
    var risk = ticket * M.risk_apr * weeks / 52;
    var benchmark = ticket * M.tbill_apr * weeks / 52;
    var net = drop - fees;
    var hours = 2.3 + weeks * 0.15;
    var netHour = net / hours;
    var verdict = net > benchmark && netHour >= M.farm_hour_usd ? 'farm' : net > 0 ? 'marginal' : 'skip';
    var floorTvl = row.tvl_usd * 0.75;
    var breakeven = fees / (M.drop_share * ticket / row.tvl_usd);
    var share = M.drop_share * ticket / row.tvl_usd;
    var steps = [
      { text: 'Set up a fresh wallet used only for ' + row.name + ', with a hardware-backed account if you have one, and keep ' + usd(ticket) + ' USDC plus gas on ' + chain + '. ' + entry,
        cost: '$0 + gas', time: '10 min' },
      { text: 'Find any official site, docs or social account for ' + row.name + '; if contract addresses are published, cross-check two official sources. Never sign a DM or search ad.',
        cost: 'free', time: '10 min' },
      { text: 'Bridge or withdraw ' + usd(ticket) + ' USDC to ' + chain + (bridge ? ' (bridge from Ethereum or a CEX withdrawal)' : '') + ', then wait for finality before depositing. Keep enough native token for gas.',
        cost: (bridge ? usd(bridge) + ' bridge + ' : '') + usd(gas * 2) + ' gas', time: '10-25 min' },
      { text: 'Read any published risk and security docs for ' + row.name + ' and set two alerts: ' + fill(RISK[row.family]) + '. Size the ticket so a total loss is survivable.',
        cost: 'free', time: '10 min' },
      { text: 'Verify this product and its current terms in official docs; otherwise stop. ' + fill(tpl[0]), cost: usd(ticket) + ' capital + ' + usd(gas * 2) + ' gas', time: '15 min' },
      { text: 'Use a second product only if docs verify it and terms suit you: ' + fill(tpl[1]) + multi + ' Else skip; no reward is assumed.',
        cost: usd(quarter) + ' of the ticket + ' + usd(gas * 2) + ' gas', time: '10 min' },
      { text: 'Check ' + row.name + '\'s official terms weekly. Only if a public activity program exists and permits it: ' + fill(WEEKLY[row.family]) + '. Otherwise skip; no eligibility is assumed.',
        cost: usd(gas * weeks) + ' gas in total', time: weeks + ' x 10 min' },
      { text: 'Exit if ' + row.name + '\'s TVL falls below ' + usd(floorTvl) + ' (25% under today\'s ' + usd(row.tvl_usd) + '), a listed market pauses, or official terms announce a snapshot. Do not assume a token launch.',
        cost: 'free', time: '5 min a week' },
      { text: 'Keep a ledger from the first transaction: date, tx hash, asset, amount and the USD value at the time. A claim may ask you to prove history; a spreadsheet is enough.',
        cost: 'free', time: '10 min' },
      { text: 'If a token and public claim program launch, use ' + row.name + '\'s official site. Scenario only: ' + (M.drop_share * 100).toFixed(1) + '% of ' + usd(row.implied_value_usd) + ' pro rata models ' + usd(drop) + ' for this ticket, net ' + usd(net) + ' after ' + usd(fees) + ' fees. No airdrop is claimed.',
        cost: usd(fees) + ' fees + ' + usd(gas) + ' exit gas', time: '20 min' },
    ];
    return {
      steps: steps, ticket: ticket, weeks: weeks, fees: fees, risk: risk, benchmark: benchmark,
      drop: drop, net: net, net_after_risk: net - risk, hours: hours, net_per_hour: netHour,
      breakeven: breakeven, share: share, verdict: verdict, edge: drop / fees,
    };
  }

  function stepText(s) { return s.text + ' Cost: ' + s.cost + '. Time: ' + s.time + '.'; }

  /** The whole radar: two fits, their tests, every pre-token protocol, the rank and the plan. */
  function build(snap) {
    var wl = {};
    snap.watchlist.forEach(function (s) { wl[s] = true; });
    AS_OF = snap.as_of;
    var comps = snap.protocols.filter(function (p) { return hasToken(p) && p.mcap_usd > 0 && p.tvl_usd > 0 && p.category !== 'CEX'; });
    var F = fit(comps), bt = backtest(comps), terms = valueTerms(comps, bt);
    var OM = oddsModel(snap);
    var live = comps.map(function (p) {
      var v = compsValue(F, p).value;
      return { slug: p.slug, name: p.name, symbol: p.symbol, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, change_7d: p.change_7d, mcap_usd: p.mcap_usd, ratio: p.mcap_usd / p.tvl_usd, model_usd: Math.round(v), premium: p.mcap_usd / v };
    }).sort(function (a, b) { return b.mcap_usd - a.mcap_usd || bySlug(a, b); });

    var setAside = [], rows = [];
    snap.protocols.forEach(function (p) {
      if (hasToken(p)) return;
      var why = setAsideReason(p);
      if (why && !wl[p.slug]) { setAside.push({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, reason: why }); return; }
      var age = ageDays(snap.as_of, p.listed_at);
      var cv = compsValue(F, p);
      var parent = !wl[p.slug] && p.tvl_usd >= snap.floor_usd;
      var value = cv.value * (parent ? M.parent_haircut : 1);
      var odds = oddsOf(OM, p);
      var implied = Math.max(1, Math.round(value * odds));
      var row = {
        slug: p.slug, name: p.name, category: p.category, family: family(p.category), chains: p.chains,
        tvl_usd: p.tvl_usd, change_7d: p.change_7d, listed_at: p.listed_at, age_days: age,
        scope: wl[p.slug] ? 'watchlist' : parent ? 'parent' : 'early',
        value_usd: Math.round(value), odds: odds, implied_value_usd: implied,
        low_usd: Math.max(1, Math.round(implied * Math.exp(bt.q25))), high_usd: Math.round(implied * Math.exp(bt.q75)),
        p10_usd: Math.max(1, Math.round(implied * Math.exp(bt.q10))), p90_usd: Math.round(implied * Math.exp(bt.q90)),
        multiple: implied / p.tvl_usd, launch_multiple: value / p.tvl_usd,
        drop_per_1k: 1000 / p.tvl_usd * M.drop_share * implied,
        factors: { base: cv.base, family: cv.fam, category: cv.cat, chain: cv.chain, parent: parent ? M.parent_haircut : 1, odds: odds, value: value },
      };
      rows.push(row);
    });
    rows.sort(function (a, b) { return b.implied_value_usd - a.implied_value_usd || bySlug(a, b); });
    rows.forEach(function (r, i) {
      r.rank = i + 1;
      r.plan = farmPlan(r);
      r.verdict = r.plan.verdict;
      r.net_usd = r.plan.net;
      r.net_per_hour = r.plan.net_per_hour;
      r.fees_usd = r.plan.fees;
      r.risk_usd = r.plan.risk;
      r.drop_usd = r.plan.drop;
    });
    var counts = { watchlist: 0, early: 0, parent: 0 };
    rows.forEach(function (r) { counts[r.scope]++; });
    var verdicts = { farm: 0, marginal: 0, skip: 0 };
    rows.forEach(function (r) { verdicts[r.verdict]++; });
    var otherTokens = snap.protocols.length - rows.length - live.length - setAside.length;
    return {
      as_of: snap.as_of, source: snap.source, floor_usd: snap.floor_usd, constants: M,
      fit: { a: F.a, b: F.b, n: F.n, miss: bt.miss, within3x: bt.within3x, family_miss: bt.family_miss, q10: bt.q10, q25: bt.q25, q50: bt.q50, q75: bt.q75, q90: bt.q90, cover25: bt.cover25, cover10: bt.cover10, terms: terms, fam: F.fam, cat: F.cat, chain: F.chain },
      odds: OM, watchlist: snap.watchlist, rows: rows, live: live,
      set_aside: setAside.sort(function (a, b) { return b.tvl_usd - a.tvl_usd || bySlug(a, b); }),
      accounting: { total: snap.protocols.length, ranked: rows.length, comps: live.length, set_aside: setAside.length, other_tokens: otherTokens, watchlist: snap.watchlist.length, watchlist_covered: snap.watchlist.filter(function (s) { return rows.some(function (r) { return r.slug === s; }); }).length, verdicts: verdicts, counts: counts },
    };
  }

  /** The live tokens closest to a row: same category first, then same family, nearest TVL. */
  function peers(radar, row, k) {
    function score(c) {
      var tier = c.category === row.category ? 0 : family(c.category) === row.family ? 1 : 2;
      return tier * 100 + Math.abs(Math.log(c.tvl_usd / row.tvl_usd));
    }
    return radar.live.slice().sort(function (a, b) { return score(a) - score(b) || bySlug(a, b); }).slice(0, k || 5);
  }

  var api = { build: build, peers: peers, farmPlan: farmPlan, stepText: stepText, oddsFor: oddsFor, usd: usd, pct: pct, x2: x2, family: family, constants: M, gas: GAS };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Radar = api;
})(typeof window !== 'undefined' ? window : globalThis);
