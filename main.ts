// Launch Ledger entry program. Reads the sealed snapshot, recomputes the
// whole board with dashboard/model.js (the same code the page ships), and
// writes board.json, the dashboard with its data, screenshots and dossier.
import { readFileSync, writeFileSync, mkdirSync, cpSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import './dashboard/model.js';
const { buildBoard } = globalThis.LaunchModel;

const root = dirname(fileURLToPath(import.meta.url));
const argInput = process.argv.indexOf('--input');
const input = (argInput >= 0 && process.argv[argInput + 1]) ||
  process.env.RADAR_INPUT || '/input/snapshot.json';
const output = process.env.RADAR_OUTPUT || process.env.MAKEFUN_OUTPUT_DIR || '/output';
const snapshot = JSON.parse(readFileSync(input, 'utf8'));
const { rows, metrics, asOf, floor } = buildBoard(snapshot);

mkdirSync(join(output, 'dashboard'), { recursive: true });
mkdirSync(join(output, 'screenshots'), { recursive: true });

const board = { as_of: asOf, floor_usd: floor, metrics: {
    loo_miss: +metrics.looMiss.toFixed(3), walk_forward_miss: +metrics.walkMiss.toFixed(3),
    odds_brier: +metrics.oddsBrier.toFixed(3), watchlist_covered: metrics.watchCovered,
    watchlist_total: metrics.watchTotal, checksum: metrics.checksum },
  rows: rows.map(r => ({ slug: r.slug, name: r.name, rank: r.rank,
    implied_value_usd: r.implied, farm_steps: r.farm_steps,
    category: r.category, tvl_usd: r.tvl, launch_value_usd: r.value,
    token_odds: +r.odds.toFixed(4), verdict: r.verdict,
    net_per_hour_usd: +r.netHour.toFixed(2), watchlist: r.watch })) };
writeFileSync(join(output, 'board.json'), JSON.stringify(board, null, 1) + '\n');

// Compact data for the page: dictionaries for category/chain/peer, money
// in $k, odds per mille, model parts in centi-log. Keeps the dashboard
// source + data under the 65,536-byte dossier text budget, untruncated.
const cats = [...new Set(rows.map(r => r.category))];
const chains = [...new Set(rows.flatMap(r => r.chains))];
const peerNames = [...new Set(rows.flatMap(r => r.peers.map(p => p[0])))];
const k = n => Math.round(n / 1000);
const data = { asOf, floor, cats, chains, peerNames, metrics: {
    total: metrics.total, tradedFit: metrics.tradedFit,
    watchTotal: metrics.watchTotal, watchCovered: metrics.watchCovered,
    looMiss: +metrics.looMiss.toFixed(3), walkMiss: +metrics.walkMiss.toFixed(3),
    starterMiss: +metrics.starterMiss.toFixed(3),
    rangeCover: +metrics.rangeCover.toFixed(3),
    oddsBrier: +metrics.oddsBrier.toFixed(3), baseBrier: +metrics.baseBrier.toFixed(3),
    lanes: metrics.lanes, giants: metrics.giants,
    checksum: metrics.checksum, farmCount: metrics.farmCount,
    termTests: metrics.termTests.map(t => [t.term, +t.loo.toFixed(3),
      +t.walk.toFixed(3), t.kept ? 1 : 0]),
    noiseTest: [metrics.noiseTest.term, +metrics.noiseTest.loo.toFixed(3),
      +metrics.noiseTest.walk.toFixed(3), 0],
    oddsTests: metrics.oddsTests.map(t => [t.term, +t.brier.toFixed(3)]),
    curve: metrics.curve, scatter: metrics.scatter,
    loF: +metrics.loF.toFixed(3), hiF: +metrics.hiF.toFixed(3) },
  // slug,name,cat,chains,tvl$k,growth,age,odds‰,implied$k,watch,peers,parts;
  // value, range and verdict are derived in app.js from these fields.
  rows: rows.map(r => [r.slug, r.name, cats.indexOf(r.category),
    r.chains.map(c => chains.indexOf(c)), k(r.tvl),
    r.growth == null ? null : +r.growth.toFixed(1),
    r.age == null ? null : +r.age.toFixed(1),
    Math.round(r.odds * 1000), k(r.implied), r.watch ? 1 : 0,
    r.peers.map(p => [peerNames.indexOf(p[0]), Math.round(p[1] * 100)]),
    ['size', 'category', 'growth']
      .map(t => Math.round((r.parts[t] || 0) * 100))]) };
cpSync(join(root, 'dashboard'), join(output, 'dashboard'), { recursive: true });
writeFileSync(join(output, 'dashboard', 'data.js'),
  'window.RADAR=' + JSON.stringify(data) + ';\n');
if (existsSync(join(root, 'screenshots')))
  cpSync(join(root, 'screenshots'), join(output, 'screenshots'), { recursive: true });

// Dossier via the kit vendor library when present in the repository.
try {
  const vendor = await import('./vendor/makefun-board.ts');
  const dossier = vendor.buildDossier(output, { text_max_bytes: 65536 });
  if (dossier instanceof Uint8Array)
    writeFileSync(join(output, 'dossier.json'), dossier);
  else if (typeof dossier === 'string')
    writeFileSync(join(output, 'dossier.json'), dossier);
  else if (dossier && typeof dossier === 'object')
    writeFileSync(join(output, 'dossier.json'), JSON.stringify(dossier));
} catch (err) {
  console.error('vendor/makefun-board.ts unavailable, dossier not written:', err.message);
  throw err;
}
console.log(`board: ${rows.length} rows, watchlist ${metrics.watchCovered}/${metrics.watchTotal}, ` +
  `LOO miss x${metrics.looMiss.toFixed(2)}, walk-forward x${metrics.walkMiss.toFixed(2)}, ` +
  `odds Brier ${metrics.oddsBrier.toFixed(3)}, checksum ${metrics.checksum}`);
