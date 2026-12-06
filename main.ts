// Launch Radar entry point (Node 22, standard library only).
//
// Reads the sealed snapshot, builds the ranked board with lib/model.ts,
// writes board.json and the dashboard data file into the output directory,
// copies dashboard/ and screenshots/ across, and finishes with the dossier
// the judge reads, built by the vendored make.fun library.
//
// Run locally:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <kit>/input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBoard, dataScript, parseSnap } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const root = fileURLToPath(new URL('.', import.meta.url));

function flagValue(name: string, fallback: string): string {
  const at = process.argv.indexOf('--' + name);
  if (at >= 0 && process.argv[at + 1]) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith('--' + name + '='));
  return eq ? eq.slice(name.length + 3) : fallback;
}

const inputArg = flagValue('input', '/input');
const inputPath = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputPath)) {
  process.stderr.write('launch radar: snapshot not found at ' + inputPath + '\n');
  process.exit(2);
}
const outDir = flagValue('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snap = parseSnap(readFileSync(inputPath, 'utf8'));
const board = buildBoard(snap);

// Gate self-checks before anything is written: coverage, monotonic ranks,
// farm step lengths. Failing here is cheaper than failing on the server.
const slugs = new Set(board.rows.map((r) => r.slug));
for (const s of snap.watchlist) {
  if (!slugs.has(s)) { process.stderr.write('launch radar: watchlist slug missing from board: ' + s + '\n'); process.exit(1); }
}
for (let i = 1; i < board.rows.length; i++) {
  if (board.rows[i]!.implied_value_usd > board.rows[i - 1]!.implied_value_usd) {
    process.stderr.write('launch radar: implied values not monotonic at rank ' + (i + 1) + '\n'); process.exit(1);
  }
}
for (const r of board.rows) {
  if (r.farm_steps.length < 3 || r.farm_steps.length > 12) {
    process.stderr.write('launch radar: bad farm step count for ' + r.slug + '\n'); process.exit(1);
  }
  for (const step of r.farm_steps) {
    const len = step.trim().length;
    if (len < 20 || len > 600) {
      process.stderr.write('launch radar: farm step length ' + len + ' for ' + r.slug + '\n'); process.exit(1);
    }
  }
}

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'board.json'), JSON.stringify({ rows: board.rows, meta: board.meta }) + '\n');
writeFileSync(join(outDir, 'data.js'), dataScript(board));

function copyTree(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const done: string[] = [];
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (!statSync(src).isFile()) continue;
    copyFileSync(src, join(to, name));
    done.push(name);
  }
  return done;
}

copyTree(join(root, 'dashboard'), join(outDir, 'dashboard'));
const shots = copyTree(join(root, 'screenshots'), join(outDir, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write('launch radar: need 3 screenshots, found ' + shots.length + '\n');
  process.exit(1);
}

writeFileSync(join(outDir, 'dossier.json'), buildDossier(outDir, {
  text_max_bytes: 65_536,
  screenshots: { max: 4, max_bytes: 524_288 },
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
}));

process.stdout.write(
  'launch radar: ' + snap.protocols.length + ' protocols, ' + board.meta.pre_token + ' pre-token, ' +
  board.rows.length + ' rows ranked, dossier written to ' + outDir + '\n',
);
