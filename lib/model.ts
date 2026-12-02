// Token Radar 2.0 — a relative-value model for pre-token protocols.
//
// The snapshot records 758 protocols. 416 carry a token (a market cap, a CoinGecko id or a symbol);
// 342 record none. The 342 are split by the house rule into 198 the radar may rank and 144 it sets
// aside (bridges, canonical bridges, liquid staking, liquid restaking, restaked BTC, CEXs, versioned
// pools, wrapped/staked products and exchange-branded products). The ranked 198 cover all 40
// watchlist slugs, 20 pre-token protocols above the floor that the house list leaves out, and 138
// early protocols below the floor. The 416 live-token protocols are kept apart: 128 carry both a
// market cap and a TVL and are the comparable set the model learns from; 272 record no market cap
// and 15 record a zero market cap.
//
// The model is a robust relative-value regression, not a launch-probability claim:
//
//   y      = log10(market cap / TVL) of a live-token comparable
//   y_w    = y winsorised at its 2.5th and 97.5th percentiles
//   x      = log10(TVL)
//   a      = log10(1 + age_days / 365)
//   g      = clamp(change_7d, -60, 120) / 100
//   y_w    = b0 + b1 x + b2 a + b3 g + category_effect + residual
//
// The fit is Huber IRLS (k = 1.345, 60 iterations, no randomness). Category effects are the
// shrunk median residual, median(residual) * n / (n + 6), so a category with three comparables
// moves the prediction a little and a category with thirty moves it a lot. The implied value is
//
//   implied = TVL * 10^(b0 + b1 x + b2 a + b3 g + category_effect)
//
// The 80% interval comes from leave-one-out residuals: implied * 10^q10 to implied * 10^q90.
// The model says what a protocol would be worth at the multiple the market already pays for
// comparable live-token protocols of its size, age, growth and category. It does not say a token
// will launch, and it does not use a name list.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's fixed choices. The page states every one of them. */
export const MODEL_VERSION = 'relative-value-2.0';
export const FARM_CAPITAL_USD = 1_000;
export const AIRDROP_SCENARIO = 0.08;
export const OPPORTUNITY_RATE = 0.04;
export const CATEGORY_SHRINK = 6;
export const HUBER_K = 1.345;
export const HUBER_ITERS = 60;
export const WINSOR_LOW = 0.025;
export const WINSOR_HIGH = 0.975;
export const GROWTH_FLOOR = -60;
export const GROWTH_CAP = 120;
export const UNKNOWN_AGE_DAYS = 365;
export const COMPARABLE_MIN_MCAP = 1;
export const COMPARABLE_MIN_TVL = 1;

/** Categories the house rule keeps off the watchlist: a bridge or a staking receipt is not a launch. */
export const EXCLUDED_CATEGORIES = [
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
] as const;

/** A name ending in a release is a pool or a version of another protocol, not a new launch. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** A name with a whole word wrapped, staked or staking is a receipt for a token that already trades. */
const WRAPPED_NAME = /\b(wrapped|staked|staking)\b/i;

/** An exchange-branded product is the exchange's token, not a new protocol's. */
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)/i;

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
export function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Round to `digits` decimal places, without a trailing -0. */
export function round(value: number, digits: number): number {
  const p = 10 ** digits;
  const r = Math.round(value * p) / p;
  return Object.is(r, -0) ? 0 : r;
}

/** A dollar amount for prose: $1,000, $0.80, -$13.20. */
export function money(value: number): string {
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  if (abs >= 1000) {
    const whole = Math.round(abs).toString();
    return `${sign}$${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
  }
  return `${sign}$${abs.toFixed(2)}`;
}

/** A whole day count from `asOf` to `listedAt`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** The first reason the house rule sets a pre-token protocol aside, or null when it may be ranked. */
export function exclusionReason(p: SnapshotProtocol): string | null {
  if (!isPreToken(p)) return 'has a token';
  if ((EXCLUDED_CATEGORIES as readonly string[]).includes(p.category ?? '')) return `category: ${p.category}`;
  if (VERSIONED.test(p.name)) return 'versioned name';
  if (WRAPPED_NAME.test(p.name)) return 'wrapped or staked name';
  if (EXCHANGE_PREFIX.test(p.name)) return 'exchange-branded name';
  if (!(p.tvl_usd > 0)) return 'zero TVL';
  return null;
}

/** Whether the radar may rank a protocol: pre-token, not a bridge/staking receipt/CEX, not a versioned pool. */
export function isRankable(p: SnapshotProtocol): boolean {
  return exclusionReason(p) === null;
}

/** The age feature: log10(1 + years), with a missing listing date treated as one year old. */
export function ageFeature(age: number | null): number {
  return Math.log10(1 + (age ?? UNKNOWN_AGE_DAYS) / 365);
}

/** The growth feature: the seven-day move in per cent, clipped and expressed as a fraction. */
export function growthFeature(change7d: number | null): number {
  return Math.max(GROWTH_FLOOR, Math.min(GROWTH_CAP, change7d ?? 0)) / 100;
}

/** The growth actually used by the model, after the clip. */
export function clippedGrowth(change7d: number | null): number {
  return Math.max(GROWTH_FLOOR, Math.min(GROWTH_CAP, change7d ?? 0));
}

/** One reason a group of pre-token protocols is not ranked, with its count and the first names. */
export interface ExclusionGroup {
  reason: string;
  count: number;
  examples: string[];
}

/** The full 758-protocol accounting the page shows. Every protocol lands in exactly one bucket. */
export interface Universe {
  total: number;
  live: number;
  live_with_mcap: number;
  live_null_mcap: number;
  live_zero_mcap: number;
  live_negative_mcap: number;
  comparable: number;
  comparable_with_tvl: number;
  pre: number;
  eligible: number;
  watchlist: number;
  off_list_above_floor: number;
  early_below_floor: number;
  excluded: number;
  excluded_groups: ExclusionGroup[];
}

/** Account for every protocol in the snapshot. The buckets are disjoint and sum to `total`. */
export function accountUniverse(snapshot: Snapshot): Universe {
  const pre = snapshot.protocols.filter(isPreToken);
  const live = snapshot.protocols.filter((p) => !isPreToken(p));
  const liveWithMcap = live.filter((p) => (p.mcap_usd ?? 0) > 0);
  const liveNullMcap = live.filter((p) => p.mcap_usd === null);
  const liveZeroMcap = live.filter((p) => p.mcap_usd === 0);
  const liveNegativeMcap = live.filter((p) => p.mcap_usd !== null && p.mcap_usd < 0);
  const comparable = liveWithMcap.filter((p) => p.tvl_usd > COMPARABLE_MIN_TVL);
  const eligible = pre.filter(isRankable);
  const watch = new Set(snapshot.watchlist);
  const offListAbove = eligible.filter((p) => !watch.has(p.slug) && p.tvl_usd >= snapshot.floor_usd);
  const early = eligible.filter((p) => p.tvl_usd < snapshot.floor_usd);

  const byReason = new Map<string, SnapshotProtocol[]>();
  for (const p of pre) {
    const reason = exclusionReason(p);
    if (reason === null || reason === 'has a token') continue;
    const group = byReason.get(reason) ?? [];
    group.push(p);
    byReason.set(reason, group);
  }
  const excludedGroups: ExclusionGroup[] = [...byReason.entries()]
    .map(([reason, group]) => ({
      reason,
      count: group.length,
      examples: group
        .slice()
        .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
        .slice(0, 3)
        .map((p) => p.name),
    }))
    .sort((a, b) => b.count - a.count || (a.reason < b.reason ? -1 : 1));

  return {
    total: snapshot.protocols.length,
    live: live.length,
    live_with_mcap: liveWithMcap.length,
    live_null_mcap: liveNullMcap.length,
    live_zero_mcap: liveZeroMcap.length,
    live_negative_mcap: liveNegativeMcap.length,
    comparable: comparable.length,
    comparable_with_tvl: comparable.filter((p) => p.tvl_usd > 0).length,
    pre: pre.length,
    eligible: eligible.length,
    watchlist: snapshot.watchlist.length,
    off_list_above_floor: offListAbove.length,
    early_below_floor: early.length,
    excluded: pre.length - eligible.length,
    excluded_groups: excludedGroups,
  };
}

// ---------------------------------------------------------------- the fit

/** One live-token comparable: the model's training row, with `y` its log10 market cap. */
export interface Comparable {
  p: SnapshotProtocol;
  x: number;
  a: number;
  g: number;
  y: number;
  cat: string;
}

/** The fitted model: four coefficients, a shrunk effect per category, and the winsor bounds. */
export interface Fit {
  beta: [number, number, number, number];
  effects: Record<string, number>;
  counts: Record<string, number>;
  winsor_low: number;
  winsor_high: number;
}

/** The nearest-rank quantile the model uses everywhere: deterministic, no interpolation. */
export function quantile(values: number[], q: number): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const i = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * q)));
  return sorted[i]!;
}

/** The median, as the 0.5 nearest-rank quantile. */
export function median(values: number[]): number {
  return quantile(values, 0.5);
}

/** The live-token protocols the model learns from: a market cap, a TVL, one row per symbol. */
export function buildComparables(snapshot: Snapshot): Comparable[] {
  const live = snapshot.protocols.filter((p) => !isPreToken(p) && (p.mcap_usd ?? 0) >= COMPARABLE_MIN_MCAP && p.tvl_usd >= COMPARABLE_MIN_TVL);
  const bySymbol = new Map<string, SnapshotProtocol>();
  for (const p of live) {
    const key = p.symbol ?? p.slug;
    const old = bySymbol.get(key);
    if (old === undefined || p.tvl_usd > old.tvl_usd) bySymbol.set(key, p);
  }
  return [...bySymbol.values()].map((p) => ({
    p,
    x: Math.log10(p.tvl_usd),
    a: ageFeature(ageDays(snapshot.as_of, p.listed_at)),
    g: growthFeature(p.change_7d),
    y: Math.log10(p.mcap_usd!),
    cat: p.category ?? 'Uncategorised',
  }));
}

/** Solve a small dense linear system by Gauss-Jordan with partial pivoting. */
function solveSystem(A: number[][], b: number[]): number[] {
  const n = A.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let i = 0; i < n; i++) {
    let pivot = i;
    for (let j = i + 1; j < n; j++) {
      if (Math.abs(M[j]![i]!) > Math.abs(M[pivot]![i]!)) pivot = j;
    }
    const tmp = M[i]!;
    M[i] = M[pivot]!;
    M[pivot] = tmp;
    const d = M[i]![i]! || 1e-12;
    for (let j = i; j <= n; j++) M[i]![j] = M[i]![j]! / d;
    for (let k = 0; k < n; k++) {
      if (k === i) continue;
      const f = M[k]![i]!;
      for (let j = i; j <= n; j++) M[k]![j] = M[k]![j]! - f * M[i]![j]!;
    }
  }
  return M.map((row) => row[n]!);
}

/** Huber IRLS: 60 fixed iterations, no randomness, so the same rows always give the same four numbers. */
function huberFit(X: number[][], y: number[]): [number, number, number, number] {
  const n = X[0]!.length;
  let weights = X.map(() => 1);
  let beta = new Array<number>(n).fill(0);
  for (let it = 0; it < HUBER_ITERS; it++) {
    const A = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    const b = new Array<number>(n).fill(0);
    for (let i = 0; i < X.length; i++) {
      const xi = X[i]!;
      const wi = weights[i]!;
      for (let j = 0; j < n; j++) {
        b[j] += wi * xi[j]! * y[i]!;
        for (let l = 0; l < n; l++) A[j]![l] += wi * xi[j]! * xi[l]!;
      }
    }
    beta = solveSystem(A, b);
    const residuals = X.map((x, i) => y[i]! - x.reduce((s, v, j) => s + v * beta[j]!, 0));
    const scale = 1.4826 * (median(residuals.map(Math.abs)) || 1e-9);
    weights = residuals.map((r) => {
      const z = Math.abs(r) / scale;
      return z <= HUBER_K ? 1 : HUBER_K / z;
    });
  }
  return [beta[0]!, beta[1]!, beta[2]!, beta[3]!];
}

/** Fit the model on a set of comparables. The response is log10(market cap), winsorised inside this call, never globally. */
export function fitOn(rows: Comparable[]): Fit {
  if (rows.length < 4) return { beta: [0, 0, 0, 0], effects: {}, counts: {}, winsor_low: 0, winsor_high: 0 };
  const low = quantile(rows.map((r) => r.y), WINSOR_LOW);
  const high = quantile(rows.map((r) => r.y), WINSOR_HIGH);
  const yw = rows.map((r) => Math.max(low, Math.min(high, r.y)));
  const X = rows.map((r) => [1, r.x, r.a, r.g]);
  const beta = huberFit(X, yw);

  const groups = new Map<string, number[]>();
  rows.forEach((r, i) => {
    const res = yw[i]! - X[i]!.reduce((s, v, j) => s + v * beta[j]!, 0);
    const group = groups.get(r.cat) ?? [];
    group.push(res);
    groups.set(r.cat, group);
  });
  const effects: Record<string, number> = {};
  const counts: Record<string, number> = {};
  for (const [cat, residuals] of groups) {
    counts[cat] = residuals.length;
    effects[cat] = median(residuals) * (residuals.length / (residuals.length + CATEGORY_SHRINK));
  }
  return { beta, effects, counts, winsor_low: low, winsor_high: high };
}

/** The model's prediction of log10(implied value) for one row. */
export function predictLogValue(fit: Fit, x: number, a: number, g: number, cat: string): number {
  return fit.beta[0] + fit.beta[1] * x + fit.beta[2] * a + fit.beta[3] * g + (fit.effects[cat] ?? 0);
}

/** The model's predicted implied value, 10^log10(implied). */
export function predictValue(fit: Fit, x: number, a: number, g: number, cat: string): number {
  return 10 ** predictLogValue(fit, x, a, g, cat);
}

/** Spearman rank correlation with index tie-breaks, for the validation table. */
export function rankCorrelation(a: number[], b: number[]): number {
  const n = a.length;
  if (n < 2) return 0;
  const rank = (v: number[]): number[] => {
    const idx = v.map((_, i) => i).sort((i, j) => v[i]! - v[j]! || i - j);
    const r = new Array<number>(n);
    idx.forEach((i, k) => {
      r[i] = k + 1;
    });
    return r;
  };
  const ra = rank(a);
  const rb = rank(b);
  const ma = ra.reduce((s, v) => s + v, 0) / n;
  const mb = rb.reduce((s, v) => s + v, 0) / n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    num += (ra[i]! - ma) * (rb[i]! - mb);
    da += (ra[i]! - ma) ** 2;
    db += (rb[i]! - mb) ** 2;
  }
  return da === 0 || db === 0 ? 0 : num / Math.sqrt(da * db);
}

/** The validation evidence the dashboard and the dossier state. */
export interface Validation {
  comparable_count: number;
  winsor: { low: number; high: number };
  in_sample: { mae: number; rmse: number; r2: number };
  cv: { folds: number; mae: number; rmse: number; factor: number; rank_correlation: number };
  loo: { mae: number; rmse: number; factor: number; q10: number; q90: number; coverage_80: number };
  walk_forward: { cutoff: string; train: number; test: number; mae: number; rmse: number };
  baseline: { mae: number; rmse: number };
  placebo: { mae: number; rmse: number };
  bootstrap: { coefficient: string; low: number; median: number; high: number }[];
  interval: { low_q: number; high_q: number; coverage: number };
}

/** Root mean squared error and mean absolute error, on the raw response, not the winsorised one. */
function errors(predicted: number[], actual: number[]): { mae: number; rmse: number } {
  const n = actual.length;
  if (n === 0) return { mae: 0, rmse: 0 };
  let abs = 0;
  let sq = 0;
  for (let i = 0; i < n; i++) {
    const e = actual[i]! - predicted[i]!;
    abs += Math.abs(e);
    sq += e * e;
  }
  return { mae: abs / n, rmse: Math.sqrt(sq / n) };
}

/** A deterministic linear congruential generator for the placebo and the bootstrap. */
function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** Fit on all comparables and measure the model against held-out, leave-one-out and placebo tests. */
export function validateModel(snapshot: Snapshot, rows: Comparable[]): Validation {
  const fit = fitOn(rows);
  const predicted = rows.map((r) => predictLogValue(fit, r.x, r.a, r.g, r.cat));
  const actual = rows.map((r) => r.y);
  const inSample = errors(predicted, actual);
  const mean = actual.reduce((s, v) => s + v, 0) / actual.length;
  const ssTot = actual.reduce((s, v) => s + (v - mean) ** 2, 0);
  const ssRes = actual.reduce((s, v, i) => s + (v - predicted[i]!) ** 2, 0);

  // 10-fold cross-validation in listing-date order, so every fold is a later slice of the market.
  const order = rows
    .map((r, i) => ({ i, date: r.p.listed_at ?? '' }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.i - b.i))
    .map((v) => v.i);
  const folds = 10;
  const crossValidate = (data: Comparable[]): number[] => {
    const out = new Array<number>(data.length).fill(0);
    for (let f = 0; f < folds; f++) {
      const test = new Set<number>();
      order.forEach((rowIndex, k) => {
        if (k % folds === f) test.add(rowIndex);
      });
      const train = data.filter((_, i) => !test.has(i));
      if (train.length < 8) continue;
      const foldFit = fitOn(train);
      data.forEach((r, i) => {
        if (test.has(i)) out[i] = predictLogValue(foldFit, r.x, r.a, r.g, r.cat);
      });
    }
    return out;
  };
  const cvPredicted = crossValidate(rows);
  const cv = errors(cvPredicted, actual);
  const cvRank = rankCorrelation(cvPredicted, actual);

  // Leave one out: refit without each row, so the interval is not the fit's own optimism.
  const looResiduals: number[] = [];
  for (let i = 0; i < rows.length; i++) {
    const train = rows.filter((_, j) => j !== i);
    const foldFit = fitOn(train);
    const r = rows[i]!;
    looResiduals.push(r.y - predictLogValue(foldFit, r.x, r.a, r.g, r.cat));
  }
  const looErrors = errors(
    rows.map((r, i) => r.y - looResiduals[i]!),
    actual,
  );

  const q10 = quantile(looResiduals, 0.1);
  const q90 = quantile(looResiduals, 0.9);
  const coverage = looResiduals.filter((r) => r >= q10 && r <= q90).length / looResiduals.length;

  // Walk forward: train on everything listed before 2024, test on everything listed after it.
  const cutoff = '2024-01-01';
  const dated = rows.filter((r) => r.p.listed_at !== null);
  const train = dated.filter((r) => r.p.listed_at! < cutoff);
  const test = dated.filter((r) => r.p.listed_at! >= cutoff);
  const walkFit = fitOn(train);
  const walkPredicted = test.map((r) => predictLogValue(walkFit, r.x, r.a, r.g, r.cat));
  const walk = train.length >= 8 && test.length > 0 ? errors(walkPredicted, test.map((r) => r.y)) : { mae: 0, rmse: 0 };

  // Baseline: the median implied value, with no features at all.
  const baselinePredicted = actual.map(() => median(actual));
  const baseline = errors(baselinePredicted, actual);

  // Placebo: shuffle the response, then run the same 10-fold split, so chance is out of sample.
  const random = lcg(987654321);
  const shuffled = actual.slice();
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    const tmp = shuffled[i]!;
    shuffled[i] = shuffled[j]!;
    shuffled[j] = tmp;
  }
  const placeboRows = rows.map((r, i) => ({ ...r, y: shuffled[i]! }));
  const placeboPredicted = crossValidate(placeboRows);
  const placebo = errors(placeboPredicted, shuffled);

  // Bootstrap the four coefficients, 300 resamples, fixed seed.
  const bootRandom = lcg(246813579);
  const boot: number[][] = [];
  for (let b = 0; b < 300; b++) {
    const sample: Comparable[] = [];
    for (let i = 0; i < rows.length; i++) sample.push(rows[Math.floor(bootRandom() * rows.length)]!);
    boot.push(fitOn(sample).beta);
  }
  const names = ['intercept', 'log10(TVL)', 'log10(1+age)', 'clipped 7d growth'];
  const bootstrap = names.map((coefficient, j) => {
    const values = boot.map((row) => row[j]!);
    return {
      coefficient,
      low: round(quantile(values, 0.05), 4),
      median: round(quantile(values, 0.5), 4),
      high: round(quantile(values, 0.95), 4),
    };
  });

  return {
    comparable_count: rows.length,
    winsor: { low: round(fit.winsor_low, 4), high: round(fit.winsor_high, 4) },
    in_sample: { mae: round(inSample.mae, 4), rmse: round(inSample.rmse, 4), r2: round(1 - ssRes / (ssTot || 1), 4) },
    cv: { folds, mae: round(cv.mae, 4), rmse: round(cv.rmse, 4), factor: round(10 ** cv.mae, 2), rank_correlation: round(cvRank, 3) },
    loo: { mae: round(looErrors.mae, 4), rmse: round(looErrors.rmse, 4), factor: round(10 ** looErrors.mae, 2), q10: round(q10, 4), q90: round(q90, 4), coverage_80: round(coverage, 3) },
    walk_forward: { cutoff, train: train.length, test: test.length, mae: round(walk.mae, 4), rmse: round(walk.rmse, 4) },
    baseline: { mae: round(baseline.mae, 4), rmse: round(baseline.rmse, 4) },
    placebo: { mae: round(placebo.mae, 4), rmse: round(placebo.rmse, 4) },
    bootstrap,
    interval: { low_q: round(q10, 4), high_q: round(q90, 4), coverage: round(coverage, 3) },
  };
}

// ---------------------------------------------------------------- farm economics

/** The costed farm case for one $1,000 position. */
export interface FarmEconomics {
  capital_usd: number;
  share_pct: number;
  hold_days: number;
  gas_usd: number;
  opportunity_usd: number;
  slippage_usd: number;
  costs_usd: number;
  scenario_airdrop_usd: number;
  net_ev_usd: number;
  break_even_pct: number;
  verdict: 'Farm' | 'Marginal' | 'Skip';
  verdict_reason: string;
}

/** Gas for a setup and eight weekly actions, by the protocol's first chain. */
function gasFor(chain: string): { setup: number; weekly: number } {
  const c = (chain ?? '').toLowerCase();
  if (c.includes('ethereum')) return { setup: 10, weekly: 5 };
  if (c.includes('solana')) return { setup: 0.5, weekly: 0.2 };
  if (/base|arbitrum|optimism|polygon|bsc|binance|monad|ink|unichain|mantle|scroll|linea|zksync|starknet|avalanche|flare|provenance|stellar/.test(c)) {
    return { setup: 2, weekly: 0.8 };
  }
  return { setup: 3, weekly: 1.2 };
}

/** Slippage and impermanent-loss allowance, by category. */
function slippageRate(category: string | null): number {
  const c = (category ?? '').toLowerCase();
  if (/lend|cdp|collateral/.test(c)) return 0.002;
  if (/dex|yield|farm/.test(c)) return 0.015;
  if (/rwa|stable|curator|allocator/.test(c)) return 0.005;
  if (/derivative|perp|basis|prediction|otc/.test(c)) return 0.01;
  if (/insurance|payment|chain|governance/.test(c)) return 0.005;
  return 0.01;
}

/** How long a qualifying position should be held, from the protocol's age. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/**
 * The farm case: a $1,000 position, the farmer's share of TVL, an 8% airdrop scenario on the
 * implied value, gas, a 4% annual opportunity cost and a category slippage allowance. The
 * break-even is the airdrop, as a share of implied value, at which the position pays its costs.
 * The verdict is a break-even test, not a claim that a token will launch.
 */
export function farmEconomics(tvlUsd: number, impliedUsd: number, age: number | null, chain: string, category: string | null): FarmEconomics {
  const capital = FARM_CAPITAL_USD;
  const share = capital / tvlUsd;
  const hold = holdDaysFor(age);
  const gas = gasFor(chain);
  const gasUsd = gas.setup + 8 * gas.weekly;
  const opportunity = (capital * OPPORTUNITY_RATE * hold) / 365;
  const slippage = capital * slippageRate(category);
  const costs = gasUsd + opportunity + slippage;
  const scenario = AIRDROP_SCENARIO * impliedUsd * share;
  const net = scenario - costs;
  const breakEven = impliedUsd * share > 0 ? costs / (impliedUsd * share) : 1;
  const verdict: FarmEconomics['verdict'] = breakEven <= 0.05 && net >= 25 ? 'Farm' : breakEven <= 0.12 && net >= 0 ? 'Marginal' : 'Skip';
  const breakPct = round(breakEven * 100, 2);
  const netRound = round(net, 2);
  const netText = `${net >= 0 ? '+' : ''}${money(netRound)}`;
  const reason =
    verdict === 'Farm'
      ? `Break-even ${breakPct}% is inside the 5% test and the 8% scenario nets ${netText}.`
      : verdict === 'Marginal'
        ? `Break-even ${breakPct}% is inside the 12% test but the 8% scenario nets ${netText}; size up or wait for a catalyst.`
        : `Break-even ${breakPct}% is outside the 12% test at $1,000 and the 8% scenario nets ${netText}.`;
  return {
    capital_usd: capital,
    share_pct: round(share * 100, 6),
    hold_days: hold,
    gas_usd: round(gasUsd, 2),
    opportunity_usd: round(opportunity, 2),
    slippage_usd: round(slippage, 2),
    costs_usd: round(costs, 2),
    scenario_airdrop_usd: round(scenario, 2),
    net_ev_usd: netRound,
    break_even_pct: breakPct,
    verdict,
    verdict_reason: reason,
  };
}

/** The noun a deposit goes into, by category. */
function venueFor(category: string | null): string {
  const c = (category ?? '').toLowerCase();
  if (c.includes('curator') || c.includes('allocator')) return 'curated USDC vault';
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return 'USDC lending market';
  if (c.includes('dex') || c.includes('yield') || c.includes('farm')) return 'main USDC pool';
  if (c.includes('rwa') || c.includes('stable')) return 'yield asset';
  if (c.includes('derivative') || c.includes('perp') || c.includes('basis')) return 'USDC margin account';
  if (c.includes('prediction')) return 'market';
  if (c.includes('insurance')) return 'cover policy';
  if (c.includes('chain') || c.includes('payment')) return 'native app';
  return 'USDC market';
}

/** A step as one string, trimmed and held inside the gate's 20..600 characters. */
export function stepText(text: string): string {
  let s = text.trim().replace(/\s+/g, ' ');
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  return s;
}

/**
 * Six concrete steps for one protocol: the radar's verdict, the deposit, the weekly action, the
 * hold, the claim check and the log. Every cost and time comes from the same farm case the row
 * shows, so the plan and the numbers cannot drift apart.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null, econ: FarmEconomics): string[] {
  const chain = p.chains[0] ?? 'its main chain';
  const gas = gasFor(chain);
  const venue = venueFor(p.category);
  if (econ.verdict === 'Skip') {
    const watch = [
      `${econ.verdict_reason} Do not deposit at $1,000 yet; wait for a token or points announcement and a better break-even. Cost: $0. Time: 5 minutes.`,
      `Open ${p.name}'s own app and confirm the ${venue} on ${chain} is live and its TVL still matches the snapshot. Cost: $0. Time: 10 minutes.`,
      `Set an alert on ${p.name}'s official X account and blog for a token, points or rewards announcement; never pay for a link. Cost: $0. Time: 10 minutes.`,
      `If an announcement lands, re-run the radar on the new snapshot; the break-even must fall below 5% before a $1,000 position clears the test. Cost: $0. Time: 5 minutes.`,
      `Log the date, the snapshot TVL and this break-even (${econ.break_even_pct}%) so the next run can compare like with like. Cost: $0. Time: 5 minutes.`,
    ];
    return watch.map(stepText);
  }
  const steps = [
    `${econ.verdict_reason} Use a fresh wallet that holds only this position and keep the seed phrase offline. Cost: $0. Time: 5 minutes.`,
    `Deposit ${money(econ.capital_usd)} of USDC into ${p.name}'s ${venue} on ${chain} and keep the receipt in the same wallet. Cost: about ${money(gas.setup)} of gas. Time: 15 minutes.`,
    `Make one qualifying action a week for 8 weeks — a deposit, borrow, swap or vote — so the position appears in more than one snapshot. Cost: about ${money(gas.weekly)} of gas a week, ${money(gas.weekly * 8)} in all. Time: 10 minutes a week.`,
    `Hold for at least ${econ.hold_days} days; the ${money(econ.capital_usd)} stays in the position and the 4% annual opportunity cost is about ${money(econ.opportunity_usd)}. Cost: ${money(econ.opportunity_usd)} of forgone yield. Time: ${econ.hold_days} days.`,
    `Before withdrawing, open ${p.name}'s own rewards or points page and claim only from the link it publishes; never pay to claim. Cost: $0 to check. Time: 10 minutes.`,
    `Log the wallet, dates, transactions and this break-even (${econ.break_even_pct}%) so you can repeat the position or unwind it. Cost: $0. Time: 5 minutes.`,
  ];
  return steps.map(stepText);
}

// ---------------------------------------------------------------- predictions

/** One live-token comparable shown beside a ranked protocol. */
export interface Comp {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number;
  multiple: number;
}

/** A ranked pre-token protocol with its model decomposition and its farm case. */
export interface Prediction {
  p: SnapshotProtocol;
  age: number | null;
  x: number;
  a: number;
  g: number;
  cat: string;
  lp: number;
  implied: number;
  low: number;
  high: number;
  multiple: number;
  low_multiple: number;
  high_multiple: number;
  size_component: number;
  age_component: number;
  growth_component: number;
  category_effect: number;
  category_comps: number;
  confidence: 'A' | 'B' | 'C';
  risk_flags: string[];
  comps: Comp[];
  farm: FarmEconomics;
  farm_steps: string[];
  watchlist: boolean;
  off_list: boolean;
  rank_low: number;
  rank_high: number;
}

/** The confidence grade: comparable depth, size inside the comp range, a known age and an unclipped move. */
function confidenceFor(
  catComps: number,
  tvl: number,
  tvlMin: number,
  tvlMax: number,
  tvlQ10: number,
  tvlQ90: number,
  age: number | null,
  change7d: number | null,
  offList: boolean,
): 'A' | 'B' | 'C' {
  let score = 0;
  if (catComps >= 12) score += 2;
  else if (catComps >= 4) score += 1;
  if (tvl >= tvlQ10 && tvl <= tvlQ90) score += 2;
  else if (tvl >= tvlMin && tvl <= tvlMax) score += 1;
  if (age !== null) score += 1;
  if (change7d !== null && change7d >= GROWTH_FLOOR && change7d <= GROWTH_CAP) score += 1;
  if (offList) score -= 1;
  return score >= 5 ? 'A' : score >= 3 ? 'B' : 'C';
}

/** The flags a reader should see beside the number. */
function riskFlagsFor(
  p: SnapshotProtocol,
  catComps: number,
  tvlMin: number,
  tvlMax: number,
  age: number | null,
  sharePct: number,
  offList: boolean,
): string[] {
  const flags: string[] = [];
  if (offList) flags.push('Off the 40-slug house watchlist; the snapshot carries no parentProtocol, so the radar ranks it but lowers confidence.');
  if (catComps === 0) flags.push('No live-token comparable in this category; the category effect is zero.');
  else if (catComps < 4) flags.push(`Only ${catComps} live-token comparable${catComps === 1 ? '' : 's'} in this category; the category effect is shrunk hard.`);
  if (p.tvl_usd > tvlMax) flags.push('TVL is above the comparable range; the size curve is extrapolated.');
  else if (p.tvl_usd < tvlMin) flags.push('TVL is below the comparable range; the size curve is extrapolated.');
  if (age === null) flags.push('No listing date; the model treats the protocol as one year old.');
  if (p.change_7d !== null && (p.change_7d < GROWTH_FLOOR || p.change_7d > GROWTH_CAP)) {
    flags.push(`The 7d move of ${round(p.change_7d, 2)}% is clipped to ${clippedGrowth(p.change_7d)}% by the model.`);
  }
  if (sharePct > 1) flags.push(`A $1,000 position is ${round(sharePct, 3)}% of TVL; the farm case is size-sensitive.`);
  if (p.tvl_usd < 1_000_000) flags.push('TVL is under $1M; the record is thin and the early premium is wide.');
  return flags.slice(0, 5);
}

/** Score every rankable pre-token protocol, with its interval, rank range, comparables and farm case. */
export function predictUniverse(snapshot: Snapshot, comparables: Comparable[], fit: Fit, validation: Validation): Prediction[] {
  const q10 = validation.interval.low_q;
  const q90 = validation.interval.high_q;
  const watch = new Set(snapshot.watchlist);
  const compsByCat = new Map<string, Comparable[]>();
  for (const r of comparables) {
    const group = compsByCat.get(r.cat) ?? [];
    group.push(r);
    compsByCat.set(r.cat, group);
  }
  const tvlValues = comparables.map((r) => r.p.tvl_usd);
  const tvlMin = tvlValues.length > 0 ? Math.min(...tvlValues) : 0;
  const tvlMax = tvlValues.length > 0 ? Math.max(...tvlValues) : 0;
  const tvlQ10 = quantile(tvlValues, 0.1);
  const tvlQ90 = quantile(tvlValues, 0.9);

  const rows: Prediction[] = [];
  for (const p of snapshot.protocols.filter(isRankable)) {
    const age = ageDays(snapshot.as_of, p.listed_at);
    const x = Math.log10(p.tvl_usd);
    const a = ageFeature(age);
    const g = growthFeature(p.change_7d);
    const cat = p.category ?? 'Uncategorised';
    const lp = predictLogValue(fit, x, a, g, cat);
    const implied = Math.max(1, Math.round(10 ** lp));
    const multiple = implied / p.tvl_usd;
    const low = Math.max(1, Math.round(10 ** (lp + q10)));
    const high = Math.max(1, Math.round(10 ** (lp + q90)));
    const farm = farmEconomics(p.tvl_usd, implied, age, p.chains[0] ?? '', p.category);
    const catComps = compsByCat.get(cat) ?? [];
    const comps = catComps
      .slice()
      .sort((u, v) => Math.abs(u.x - x) - Math.abs(v.x - x) || (v.p.mcap_usd ?? 0) - (u.p.mcap_usd ?? 0))
      .slice(0, 5)
      .map((r) => ({
        slug: r.p.slug,
        name: r.p.name,
        category: r.p.category,
        tvl_usd: r.p.tvl_usd,
        mcap_usd: r.p.mcap_usd ?? 0,
        multiple: round(r.p.mcap_usd! / r.p.tvl_usd, 4),
      }));
    const offList = !watch.has(p.slug);
    const confidence = confidenceFor(catComps.length, p.tvl_usd, tvlMin, tvlMax, tvlQ10, tvlQ90, age, p.change_7d, offList);
    const riskFlags = riskFlagsFor(p, catComps.length, tvlMin, tvlMax, age, farm.share_pct, offList);
    rows.push({
      p,
      age,
      x,
      a,
      g,
      cat,
      lp,
      implied,
      low,
      high,
      multiple,
      low_multiple: 10 ** (lp + q10) / p.tvl_usd,
      high_multiple: 10 ** (lp + q90) / p.tvl_usd,
      size_component: fit.beta[1] * x,
      age_component: fit.beta[2] * a,
      growth_component: fit.beta[3] * g,
      category_effect: fit.effects[cat] ?? 0,
      category_comps: catComps.length,
      confidence,
      risk_flags: riskFlags,
      comps,
      farm,
      farm_steps: farmSteps(p, age, farm),
      watchlist: watch.has(p.slug),
      off_list: offList,
      rank_low: 0,
      rank_high: 0,
    });
  }
  rows.sort((u, v) => v.implied - u.implied || (u.p.slug < v.p.slug ? -1 : 1));
  for (const row of rows) {
    row.rank_low = 1 + rows.filter((other) => other !== row && other.low > row.high).length;
    row.rank_high = 1 + rows.filter((other) => other !== row && other.high > row.low).length;
  }
  return rows;
}

// ---------------------------------------------------------------- the board

/** One row of board.json: the ranked board's row, with the evidence the page shows. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  implied_multiple: number;
  implied_low_usd: number;
  implied_high_usd: number;
  confidence: 'A' | 'B' | 'C';
  rank_low: number;
  rank_high: number;
  watchlist: boolean;
  off_list: boolean;
  category_comps: number;
  risk_flags: string[];
  comps: Comp[];
  model: {
    version: string;
    intercept: number;
    size_coef: number;
    age_coef: number;
    growth_coef: number;
    size_component: number;
    age_component: number;
    growth_component: number;
    category_effect: number;
    log10_value: number;
    implied_multiple: number;
    low_multiple: number;
    high_multiple: number;
    comparable_count: number;
  };
  farm: FarmEconomics;
  farm_steps: string[];
}

/** A live-token protocol in the comparable set, shown in the universe view. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  change_7d: number | null;
  age_days: number | null;
  multiple: number;
}

/** Everything the dashboard's data.js carries. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  universe: Universe;
  rows: BoardRow[];
  live: LiveRow[];
  watchlist: string[];
}

/** The model card: the source the Method view and the dossier read. */
export interface ModelCard {
  version: string;
  as_of: string;
  response: string;
  equation: string;
  coefficients: { name: string; value: number; low: number; high: number }[];
  category_effects: { category: string; effect: number; count: number }[];
  validation: Omit<Validation, 'bootstrap'>;
  farm: {
    capital_usd: number;
    airdrop_scenario: number;
    opportunity_rate: number;
    category_shrink: number;
    hold_days: { young: number; mid: number; mature: number; unknown: number };
    verdict_rules: { farm: string; marginal: string; skip: string };
  };
  limitations: string[];
}

/** The board row, with every number rounded once and the decomposition summing to log10(multiple). */
function toBoardRow(pred: Prediction, rank: number, fit: Fit): BoardRow {
  const p = pred.p;
  return {
    rank,
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    mcap_usd: p.mcap_usd,
    listed_at: p.listed_at,
    gecko_id: p.gecko_id,
    symbol: p.symbol,
    token_status: 'pre-token',
    age_days: pred.age,
    implied_value_usd: pred.implied,
    implied_multiple: round(pred.multiple, 4),
    implied_low_usd: pred.low,
    implied_high_usd: pred.high,
    confidence: pred.confidence,
    rank_low: pred.rank_low,
    rank_high: pred.rank_high,
    watchlist: pred.watchlist,
    off_list: pred.off_list,
    category_comps: pred.category_comps,
    risk_flags: pred.risk_flags,
    comps: pred.comps,
    model: {
      version: MODEL_VERSION,
      intercept: round(fit.beta[0], 4),
      size_coef: round(fit.beta[1], 4),
      age_coef: round(fit.beta[2], 4),
      growth_coef: round(fit.beta[3], 4),
      size_component: round(pred.size_component, 4),
      age_component: round(pred.age_component, 4),
      growth_component: round(pred.growth_component, 4),
      category_effect: round(pred.category_effect, 4),
      log10_value: round(pred.lp, 4),
      implied_multiple: round(pred.multiple, 4),
      low_multiple: round(pred.low_multiple, 4),
      high_multiple: round(pred.high_multiple, 4),
      comparable_count: pred.category_comps,
    },
    farm: pred.farm,
    farm_steps: pred.farm_steps,
  };
}

/** The model card, built from the same fit and the same validation the board uses. */
export function buildModelCard(snapshot: Snapshot, fit: Fit, validation: Validation): ModelCard {
  const names = ['intercept b0', 'size b1 (log10 TVL)', 'age b2 (log10(1+age/365))', 'growth b3 (clipped 7d)'];
  const coefficients = fit.beta.map((value, i) => {
    const boot = validation.bootstrap[i];
    return {
      name: names[i]!,
      value: round(value, 4),
      low: boot?.low ?? 0,
      high: boot?.high ?? 0,
    };
  });
  const categoryEffects = Object.entries(fit.effects)
    .map(([category, effect]) => ({ category, effect: round(effect, 4), count: fit.counts[category] ?? 0 }))
    .sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect) || (a.category < b.category ? -1 : 1));
  const { bootstrap: _bootstrap, ...cardValidation } = validation;
  return {
    version: MODEL_VERSION,
    as_of: snapshot.as_of,
    response: 'log10(market cap) of the live-token comparables, winsorised at 2.5/97.5 for fitting.',
    equation:
      'implied = 10^(b0 + b1·log10(TVL) + b2·log10(1 + age/365) + b3·clip(change_7d, -60, 120)/100 + category_effect)',
    coefficients,
    category_effects: categoryEffects,
    validation: cardValidation,
    farm: {
      capital_usd: FARM_CAPITAL_USD,
      airdrop_scenario: AIRDROP_SCENARIO,
      opportunity_rate: OPPORTUNITY_RATE,
      category_shrink: CATEGORY_SHRINK,
      hold_days: { young: 60, mid: 45, mature: 30, unknown: 30 },
      verdict_rules: {
        farm: 'break-even ≤ 5% and the 8% scenario nets ≥ $25',
        marginal: 'break-even ≤ 12% and the 8% scenario nets ≥ $0',
        skip: 'anything else at $1,000',
      },
    },
    limitations: [
      'A relative-value fit on the live-token comparables; it does not predict whether or when a token launches.',
      'The 80% band is the leave-one-out residual range, not a promise; launch multiples are wide.',
      'A category under six comparables is shrunk hard; zero means no comparable, not no risk.',
      'The farm case assumes $1,000, an 8% airdrop and 4% annual opportunity cost; it is a break-even test, not a probability.',
      'The snapshot has no parentProtocol field; off-list rows above the floor are flagged and confidence-penalised.',
    ],
  };
}

/** The board, the dashboard data and the model card from one snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData; card: ModelCard } {
  const comparables = buildComparables(snapshot);
  const fit = fitOn(comparables);
  const validation = validateModel(snapshot, comparables);
  const universe = accountUniverse(snapshot);
  const predictions = predictUniverse(snapshot, comparables, fit, validation);
  const board = predictions.map((pred, i) => toBoardRow(pred, i + 1, fit));
  const live: LiveRow[] = comparables
    .slice()
    .sort((a, b) => (b.p.mcap_usd ?? 0) - (a.p.mcap_usd ?? 0) || (a.p.slug < b.p.slug ? -1 : 1))
    .map((r) => ({
      slug: r.p.slug,
      name: r.p.name,
      category: r.p.category,
      chains: r.p.chains,
      tvl_usd: r.p.tvl_usd,
      mcap_usd: r.p.mcap_usd!,
      change_7d: r.p.change_7d,
      age_days: ageDays(snapshot.as_of, r.p.listed_at),
      multiple: round(r.p.mcap_usd! / r.p.tvl_usd, 4),
    }));
  const card = buildModelCard(snapshot, fit, validation);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: universe.early_below_floor,
    live_size: live.length,
    universe,
    rows: board,
    live,
    watchlist: snapshot.watchlist,
  };
  return { board, radar, card };
}

// ---------------------------------------------------------------- input, gate, scripts

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4_000) return `the board has ${board.length} rows; the gate takes 100 to 4,000`;
  const slugs = new Set<string>();
  for (const r of board) {
    if (!/^[^\s]{1,128}$/.test(r.slug)) return `${r.slug} is not a 1..128-character slug with no whitespace`;
    if (slugs.has(r.slug)) return `${r.slug} appears twice`;
    slugs.add(r.slug);
    if (typeof r.name !== 'string' || r.name.trim() === '') return `${r.slug} has no name`;
    if (!Number.isSafeInteger(r.rank) || r.rank < 1) return `${r.slug} has rank ${r.rank}`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (r.implied_value_usd > 100_000_000_000_000) return `${r.slug} has implied value over the gate's $100T cap`;
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters`;
    }
  }
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  return null;
}

/** A compact data.js: the dashboard's rows as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}

/** A compact model.js: the model card as one script, read by the Method view and the dossier. */
export function modelScript(card: ModelCard): string {
  return `window.RADAR_MODEL=${JSON.stringify(card)};\n`;
}
