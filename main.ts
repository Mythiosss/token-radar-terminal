// Launch Radar, token-radar-01 entry (Node 22, standard library only).
//
// Reads the sealed snapshot (/input/snapshot.json, or --input <file|dir>), runs dashboard/model.js (the
// same file the page runs) to value and rank every pre-token protocol, and writes to /output (or
// MAKEFUN_OUTPUT_DIR): board.json, data.js (the snapshot the page re-scores), dashboard/, screenshots/
// and last dossier.json via the vendored make.fun library.
//
//   MAKEFUN_OUTPUT_DIR=out node main.ts --input /input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const { default: Radar } = await import('./dashboard/model.js');

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 && at + 1 < process.argv.length ? process.argv[at + 1]! : fallback;
}

function fail(msg: string): never {
  process.stderr.write(`launch radar: ${msg}\n`);
  process.exit(1);
}

function minifyJavaScript(source: string): string {
  let out = '', i = 0, pending = false, prev = '', prevType = '';
  const merge = new Set(['++', '--', '=>', '===', '!==', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '**', '<<', '>>', '>>>', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '//', '/*', '...']);
  const regexAfter = new Set(['(', '[', '{', ':', ',', '=', '!', '?', ';', 'return', 'case', 'throw', '=>', '&&', '||', '+', '-', '*', '%', '~', '&', '|', '^', '<', '>']);

  function add(text: string, type: string): void {
    const need = (['word', 'number'].includes(prevType) && ['word', 'number'].includes(type)) ||
      (prevType === 'number' && text[0] === '.') || (prev === '.' && type === 'number') ||
      (prevType === 'punct' && type === 'punct' && merge.has(prev + text));
    if (pending && out && need) out += ' ';
    out += text;
    prev = text;
    prevType = type;
    pending = false;
  }

  while (i < source.length) {
    const c = source[i]!;
    if (/\s/.test(c)) { pending = true; i++; continue; }
    if (c === '/' && source[i + 1] === '/') { i += 2; while (i < source.length && source[i] !== '\n') i++; pending = true; continue; }
    if (c === '/' && source[i + 1] === '*') { const end = source.indexOf('*/', i + 2); i = end < 0 ? source.length : end + 2; pending = true; continue; }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < source.length) { if (source[j] === '\\') { j += 2; continue; } if (source[j++] === c) break; }
      add(source.slice(i, j), 'string'); i = j; continue;
    }
    if (c === '`') {
      let j = i + 1;
      while (j < source.length) { if (source[j] === '\\') { j += 2; continue; } if (source[j++] === '`') break; }
      add(source.slice(i, j), 'string'); i = j; continue;
    }
    if (c === '/' && regexAfter.has(prev)) {
      let j = i + 1, inClass = false;
      while (j < source.length) {
        if (source[j] === '\\') { j += 2; continue; }
        if (source[j] === '[') inClass = true;
        else if (source[j] === ']') inClass = false;
        else if (source[j] === '/' && !inClass) { j++; while (/[A-Za-z]/.test(source[j] || '')) j++; break; }
        else if (source[j] === '\n') break;
        j++;
      }
      if (j > i + 1) { add(source.slice(i, j), 'regex'); i = j; continue; }
    }
    if (/[A-Za-z_$]/.test(c)) {
      let j = i + 1; while (/[A-Za-z0-9_$]/.test(source[j] || '')) j++;
      add(source.slice(i, j), 'word'); i = j; continue;
    }
    if (/[0-9]/.test(c)) {
      let j = i + 1; while (/[A-Za-z0-9_.]/.test(source[j] || '')) j++;
      add(source.slice(i, j), 'number'); i = j; continue;
    }
    const text = ['===', '!==', '>>>', '**=', '<<=', '>>=', '...', '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '**', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>'].find((token) => source.startsWith(token, i)) ?? c;
    add(text, 'punct'); i += text.length;
  }
  return out;
}

function minifyHtml(source: string): string {
  return source.replace(/<!--[\s\S]*?-->/g, '').replace(/>\s+</g, '><').trim();
}

function minifyCss(source: string): string {
  let out = '', i = 0, pending = false;
  while (i < source.length) {
    const c = source[i]!;
    if (/\s/.test(c)) { pending = true; i++; continue; }
    if (c === '/' && source[i + 1] === '*') { const end = source.indexOf('*/', i + 2); i = end < 0 ? source.length : end + 2; pending = true; continue; }
    if (c === '"' || c === "'") {
      if (pending && out && !/[{}:;,]$/.test(out)) out += ' ';
      let j = i + 1;
      while (j < source.length) { if (source[j] === '\\') { j += 2; continue; } if (source[j++] === c) break; }
      out += source.slice(i, j); i = j; pending = false; continue;
    }
    if (pending && out && !/[{}:;,]$/.test(out) && !/[{}:;,]/.test(c)) out += ' ';
    out += c;
    pending = false;
    i++;
  }
  return out.trim();
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) fail(`no snapshot at ${inputFile}`);
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snap = JSON.parse(readFileSync(inputFile, 'utf8'));
if (!Array.isArray(snap.protocols) || !Array.isArray(snap.watchlist)) fail('snapshot has no protocols or watchlist');
const radar = Radar.build(snap);

type Row = { rank: number; slug: string; name: string; implied_value_usd: number; plan: { steps: { text: string; cost: string; time: string }[] } } & Record<string, unknown>;
const board = (radar.rows as Row[]).map((r) => ({
  rank: r.rank,
  slug: r.slug,
  name: r.name,
  implied_value_usd: r.implied_value_usd,
  value_if_launched_usd: r.value_usd,
  token_odds: r.odds,
  implied_low_usd: r.low_usd,
  implied_high_usd: r.high_usd,
  p10_usd: r.p10_usd,
  p90_usd: r.p90_usd,
  farm_verdict: r.verdict,
  farm_net_usd: r.net_usd,
  farm_net_per_hour_usd: r.net_per_hour,
  farm_fees_usd: r.fees_usd,
  token_status: 'pre-token (records no token)',
  scope: r.scope,
  category: r.category,
  chains: r.chains,
  tvl_usd: r.tvl_usd,
  change_7d: r.change_7d,
  age_days: r.age_days,
  factors: r.factors,
  farm_steps: r.plan.steps.map(Radar.stepText),
}));

// The gate's own rules, checked before anything is written.
const slugs = new Set(board.map((r) => r.slug));
const missing = (snap.watchlist as string[]).filter((s) => !slugs.has(s));
if (missing.length) fail(`watchlist not covered: ${missing.join(', ')}`);
if (board.length < 100 || board.length > 4000) fail(`${board.length} rows`);
board.forEach((r, i) => {
  if (r.rank !== i + 1) fail(`rank ${r.rank} at ${i}`);
  if (i && r.implied_value_usd > board[i - 1]!.implied_value_usd) fail(`${r.slug} out of order`);
  if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) fail(`${r.slug} implied ${r.implied_value_usd}`);
  if (r.farm_steps.length < 3 || r.farm_steps.length > 12) fail(`${r.slug} has ${r.farm_steps.length} steps`);
  for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) fail(`${r.slug} step of ${s.length} chars`);
});

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ as_of: snap.as_of, model: 'comps-fit-1', fit: { a: radar.fit.a, b: radar.fit.b, n: radar.fit.n, loo_miss: radar.fit.miss }, rows: board })}\n`);
writeFileSync(join(out, 'data.js'), `window.SNAPSHOT=${JSON.stringify({ as_of: snap.as_of, source: snap.source, floor_usd: snap.floor_usd, watchlist: snap.watchlist, protocols: snap.protocols })};\n`);

function copyFiles(from: string, to: string): string[] {
  mkdirSync(to, { recursive: true });
  const names = existsSync(from) ? readdirSync(from).filter((n) => !n.startsWith('.') && statSync(join(from, n)).isFile()).sort() : [];
  for (const n of names) {
    if (!/\.(js|html|css)$/.test(n)) { copyFileSync(join(from, n), join(to, n)); continue; }
    const source = readFileSync(join(from, n), 'utf8');
    const output = n.endsWith('.js') ? minifyJavaScript(source) : n.endsWith('.html') ? minifyHtml(source) : n.endsWith('.css') ? minifyCss(source) : source;
    writeFileSync(join(to, n), output);
  }
  return names;
}
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) fail(`screenshots/ holds ${shots.length} images, 3 needed`);
const dashboardBytes = readdirSync(join(out, 'dashboard')).reduce((n, file) => n + statSync(join(out, 'dashboard', file)).size, 0);
if (dashboardBytes > 65_536) fail(`dashboard source is ${dashboardBytes} bytes, over 65,536`);

writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: 65_536, screenshots: { max: 4, max_bytes: 524_288 }, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));
process.stdout.write(`launch radar: ${board.length} pre-token rows (${missing.length} watchlist missing), ${radar.live.length} live comps, ${radar.set_aside.length} set aside; fit b=${radar.fit.b.toFixed(3)} loo miss x${radar.fit.miss.toFixed(2)}\n`);
