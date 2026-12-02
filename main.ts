// Token Radar 2.0 — the program the grader runs.
//
//   node main.ts --input /input/snapshot.json
//   MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
//
// It reads the sealed snapshot, fits the relative-value model in lib/model.ts, writes the ranked
// board to board.json, writes the dashboard's data.js and the model card to dashboard/model.js,
// copies dashboard/ and screenshots/ to the output, and writes dossier.json with the vendored
// make.fun library. Every number in the page comes from this run; nothing is fetched, timed or
// randomised.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, modelScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's caps: the text cap shapes the dossier, the rest only refuse. */
const TEXT_MAX_BYTES = 65_536;
const DOSSIER_MAX_BYTES = 1_572_864;
const BOARD_MAX_BYTES = 8 * 1024 * 1024;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const DASHBOARD_CAPS = { max_files: 400, max_bytes: 4_194_304 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** --name <value> out of the arguments, or the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

/** The width and height of a PNG or JPEG, or null when the bytes are neither. */
function imageSize(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let at = 2;
    while (at + 9 < bytes.length) {
      if (bytes[at] !== 0xff) {
        at++;
        continue;
      }
      const marker = bytes[at + 1]!;
      const length = bytes.readUInt16BE(at + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) };
      }
      at += 2 + length;
    }
  }
  return null;
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar, card } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true, mode: 0o755 });
const boardBytes = Buffer.from(`${JSON.stringify({ rows: board })}\n`, 'utf8');
if (boardBytes.length > BOARD_MAX_BYTES) {
  process.stderr.write(`token radar: board.json is ${boardBytes.length} bytes, over the gate's 8 MiB\n`);
  process.exit(1);
}
writeFileSync(join(out, 'board.json'), boardBytes, { mode: 0o644 });
writeFileSync(join(out, 'data.js'), dataScript(radar), { mode: 0o644 });

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true, mode: 0o755 });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

const dash = copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
if (!dash.includes('index.html')) {
  process.stderr.write('token radar: dashboard/ has no index.html\n');
  process.exit(1);
}
if (!dash.some((n) => n.endsWith('.css'))) {
  process.stderr.write('token radar: dashboard/ has no .css file\n');
  process.exit(1);
}
if (!dash.some((n) => n.endsWith('.js'))) {
  process.stderr.write('token radar: dashboard/ has no .js file\n');
  process.exit(1);
}
writeFileSync(join(out, 'dashboard', 'model.js'), modelScript(card), { mode: 0o644 });

const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length !== 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in exactly 3, the board, a detail view and a filtered view\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
  const bytes = readFileSync(join(out, 'screenshots', name));
  if (bytes.length > SCREENSHOT_CAPS.max_bytes) {
    process.stderr.write(`token radar: screenshots/${name} is ${bytes.length} bytes, over the 512 KiB cap\n`);
    process.exit(1);
  }
  const size = imageSize(bytes);
  if (size === null) {
    process.stderr.write(`token radar: screenshots/${name} is neither a PNG nor a JPEG\n`);
    process.exit(1);
  }
  if (size.width > 1440 || size.height > 1440 || Math.min(size.width, size.height) < 800) {
    process.stderr.write(`token radar: screenshots/${name} is ${size.width}x${size.height}; the gate wants a long side at most 1440 and a short side at least 800\n`);
    process.exit(1);
  }
}

// The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
const dossier = buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: DASHBOARD_CAPS });
if (dossier.length > DOSSIER_MAX_BYTES) {
  process.stderr.write(`token radar: dossier.json is ${dossier.length} bytes, over the gate's 1.5 MiB\n`);
  process.exit(1);
}
writeFileSync(join(out, 'dossier.json'), dossier, { mode: 0o644 });

process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} ranked (${radar.universe.off_list_above_floor} off-list above the floor, ${radar.universe.early_below_floor} early), ${radar.live_size} live comparables\n` +
    `token radar: ${radar.universe.excluded} pre-token protocols set aside; dossier ${dossier.length} bytes; wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')} (${dash.length + 1} files) and ${join(out, 'screenshots')} (${shots.length} images)\n`,
);
