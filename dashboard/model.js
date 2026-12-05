// Every number recomputed from the sealed snapshot. Value: log(mcap/TVL)
// Huber-ridge (size spline, category, growth), each term drop-one tested
// LOO + walk-forward, age/chains add-one rejected. Odds: logistic peer
// record, drop-one Brier tested. Implied = value x odds.
const SET_ASIDE_CATS = new Set(['Bridge','Canonical Bridge','Liquid Staking',
  'Liquid Restaking','Restaked BTC','CEX']);
const EXCHANGES = ['Binance','Coinbase','Bybit','Kraken','Bitget','OKX','Bitfinex','Gemini'];
const hasToken = p => Boolean(p.gecko_id || p.symbol);
function setAsideReason(p) {
  if (SET_ASIDE_CATS.has(p.category)) return p.category + ' of a traded token';
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return 'wrapped/staked form';
  if (/\s(v\d+(\.\d+)?|\d+\.\d+)$/i.test(p.name)) return 'version of a traded protocol';
  if (EXCHANGES.some(e => p.name.startsWith(e))) return 'exchange product';
  return null;
}
const clip = (x, a, b) => Math.max(a, Math.min(b, x));
const median = a => { const s = [...a].sort((x, y) => x - y);
  return s.length ? s[Math.floor(s.length / 2)] : 0; };
const quantile = (a, q) => { const s = [...a].sort((x, y) => x - y);
  return s.length ? s[clip(Math.floor(q * s.length), 0, s.length - 1)] : 0; };
function ageYears(p, asOf) {
  if (!p.listed_at) return null;
  const d = (Date.parse(asOf) - Date.parse(p.listed_at)) / 31557600000;
  return clip(d, 0, 15);
}
function solve(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    [M[c], M[piv]] = [M[piv], M[c]];
    const d = M[c][c] || 1e-9;
    for (let r = 0; r < n; r++) { if (r === c) continue;
      const f = M[r][c] / d;
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => r[n] / (M[i][i] || 1e-9));
}
function ridgeFit(X, y, lambda = 0.3, weights = null) {
  const n = X[0].length, A = Array.from({length: n}, () => Array(n).fill(0)), b = Array(n).fill(0);
  X.forEach((row, i) => { const wt = weights ? weights[i] : 1;
    row.forEach((v, j) => { b[j] += wt * v * y[i];
      row.forEach((w, k) => { A[j][k] += wt * v * w; }); }); });
  for (let j = 1; j < n; j++) A[j][j] += lambda;
  return solve(A, b);
}
const dot = (w, x) => w.reduce((s, v, i) => s + v * x[i], 0);
// category = shrunk train-only mean
function catEffects(train) {
  const by = new Map(); let all = [];
  for (const p of train) { const r = Math.log(p.mcap_usd / p.tvl_usd); all.push(r);
    if (!by.has(p.category)) by.set(p.category, []);
    by.get(p.category).push(r); }
  const mu = median(all), eff = new Map();
  for (const [c, rs] of by) eff.set(c, (rs.reduce((s, r) => s + r, 0) + 16 * mu) / (rs.length + 16) - mu);
  return { mu, eff };
}
const TERMS = {
  // size spline, knots $10M/$100M/$1B (quadratic tested, loses both)
  size:     (p) => { const z = Math.log10(p.tvl_usd) - 8;
    return [z, Math.max(0, z + 1), Math.max(0, z), Math.max(0, z - 1)]; },
  category: (p, asOf, ctx) => [ctx.eff.get(p.category) || 0],
  age:      (p, asOf) => [Math.log1p(ageYears(p, asOf) ?? 1)],
  growth:   (p) => [clip(p.change_7d ?? 0, -60, 60) / 100],
  chains:   (p) => [Math.min((p.chains || []).length, 10) / 5],
  noise:    (p, asOf, ctx) => [ctx.noise.get(p.slug) || 0],
};
function design(rows, terms, asOf, ctx) {
  return rows.map(p => [1, ...terms.flatMap(t => TERMS[t](p, asOf, ctx))]);
}
function fitValue(train, terms, asOf, noise) {
  const ctx = { ...catEffects(train), noise };
  const X = design(train, terms, asOf, ctx);
  const y = train.map(p => Math.log(p.mcap_usd / p.tvl_usd));
  let w = ridgeFit(X, y);
  // two Huber reweightings vs traded outliers
  for (let it = 0; it < 2; it++) {
    const res = y.map((v, i) => v - dot(w, X[i]));
    const med = median(res);
    const s = 1.4826 * median(res.map(r => Math.abs(r - med))) || 1;
    w = ridgeFit(X, y, 0.3, res.map(r => 1 / Math.max(1, Math.abs(r) / (1.5 * s))));
  }
  return { w, ctx, terms,
    predict(p) { return Math.exp(dot(w, [1, ...terms.flatMap(t => TERMS[t](p, asOf, ctx))])) * p.tvl_usd; },
    parts(p) { let i = 1; const out = {};
      for (const t of terms) { const xs = TERMS[t](p, asOf, ctx);
        out[t] = xs.reduce((s, x, k) => s + w[i + k] * x, 0); i += xs.length; }
      return out; } };
}
function missOf(preds) { // median multiplicative miss, x2.41 means typically off by 2.41x
  return Math.exp(median(preds.map(([a, b]) => Math.abs(Math.log(a / b)))));
}
function looMiss(traded, terms, asOf, noise) {
  const preds = traded.map((p, i) => {
    const train = traded.filter((_, j) => j !== i);
    return [fitValue(train, terms, asOf, noise).predict(p), p.mcap_usd]; });
  return { miss: missOf(preds), preds };
}
function walkMiss(traded, terms, asOf, noise) {
  const dated = traded.filter(p => p.listed_at)
    .sort((a, b) => a.listed_at < b.listed_at ? -1 : 1);
  const cut = Math.floor(dated.length * 0.6);
  const model = fitValue(dated.slice(0, cut), terms, asOf, noise);
  return missOf(dated.slice(cut).map(p => [model.predict(p), p.mcap_usd]));
}
// odds: logistic peer record, 5-fold Brier, drop-one by group
const ODDS_GROUPS = { size: [1, 2, 8], age: [3, 4, 8], growth: [5, 6],
                      category: [7] };
function oddsFeatures(p, asOf, catRate) {
  const z = Math.log10(p.tvl_usd) - 8, a = ageYears(p, asOf);
  const ageF = Math.log1p(a ?? 1);
  // chains tested in odds, dropped (Brier improved without)
  return [1, z, z * z, ageF, a == null ? 1 : 0,
          clip(p.change_7d ?? 0, -60, 60) / 100, p.change_7d == null ? 1 : 0,
          catRate.get(p.category) ?? 0, z * ageF];
}
function fitOdds(rows, asOf, drop = null) {
  const base = rows.filter(hasToken).length / rows.length, by = new Map();
  for (const p of rows) { if (!by.has(p.category)) by.set(p.category, [0, 0]);
    const e = by.get(p.category); e[1]++; if (hasToken(p)) e[0]++; }
  const catRate = new Map([...by].map(([c, [t, n]]) =>
    [c, (t + 2 * base) / (n + 2) - base]));
  const dropIdx = new Set(drop ? ODDS_GROUPS[drop] : []);
  const pick = x => x.filter((_, i) => !dropIdx.has(i));
  const X = rows.map(p => pick(oddsFeatures(p, asOf, catRate)));
  const y = rows.map(p => hasToken(p) ? 1 : 0), w = Array(X[0].length).fill(0);
  for (let it = 0; it < 800; it++) {
    const g = Array(w.length).fill(0);
    X.forEach((x, i) => { const pr = 1 / (1 + Math.exp(-dot(w, x)));
      x.forEach((v, j) => { g[j] += (pr - y[i]) * v; }); });
    w.forEach((_, j) => { w[j] -= 0.05 * (g[j] / X.length + (j ? 0.0003 * w[j] : 0)); });
  }
  return p => 1 / (1 + Math.exp(-dot(w, pick(oddsFeatures(p, asOf, catRate)))));
}
function brier(rows, asOf, drop = null) {
  let se = 0;
  for (let fold = 0; fold < 5; fold++) {
    const predict = fitOdds(rows.filter((_, j) => j % 5 !== fold), asOf, drop);
    rows.forEach((p, i) => { if (i % 5 === fold)
      se += (predict(p) - (hasToken(p) ? 1 : 0)) ** 2; });
  }
  return se / rows.length;
}
const L2 = new Set(['Arbitrum','Base','Optimism','Polygon','zkSync Era','Linea',
  'Scroll','Blast','Mantle','Solana','BSC','Avalanche','Sui','Aptos','Near']);
function gasUsd(p) {
  const c = (p.chains || [])[0] || '';
  return L2.has(c) ? 0.6 : c === 'Ethereum' ? 14 : 3;
}
const CATEGORY_ACTION = {
  'Lending': 'supply a stablecoin to its main market and borrow a small amount against it',
  'Dexs': 'provide liquidity to its deepest pool and route a weekly swap through it',
  'Yield': 'deposit into its flagship vault and let the position compound',
  'Yield Aggregator': 'deposit into its largest strategy vault and keep the receipt token',
  'Derivatives': 'open a small hedged perpetual position and close it after a week',
  'CDP': 'mint its stablecoin against collateral and hold the debt position',
  'RWA': 'buy its tokenised treasury product and hold it in the same wallet',
  'Risk Curators': 'deposit into a vault it curates and keep the vault shares',
  'Onchain Capital Allocator': 'deposit into its allocator vault and keep the receipt token',
  'Liquidity Manager': 'place liquidity through its manager into a major pair',
  'Staking Pool': 'stake through its pool and keep the liquid receipt',
  'Restaking': 'restake a small amount and delegate to an active operator',
  'Chain': 'bridge a small amount in and make weekly transactions on the chain',
  'Payments': 'route a small payment through it each week from the same wallet',
  'Basis Trading': 'deposit into its basis vault and keep the position through a funding cycle',
  'Prediction Market': 'trade small positions in several liquid markets and settle them',
  'Stablecoin Wrapper': 'wrap a stablecoin through it and hold the wrapped balance',
  'CeDeFi': 'deposit into its earn product and keep the balance for a full term',
  'Farm': 'stake in its main farm and compound the rewards weekly',
  'Anchor BTC': 'mint its BTC wrapper with a small amount and hold it',
  'Leveraged Farming': 'open a low-leverage farm position and monitor liquidation distance weekly',
  'Dual-Token Stablecoin': 'mint its stablecoin against collateral and hold both sides',
  'Decentralized BTC': 'mint or buy its BTC token and use it in one lending market',
  'Collateral Markets': 'post collateral and borrow a small amount against it',
  'CDP Manager': 'open a managed CDP position and keep the debt ratio conservative',
  'OTC Marketplace': 'complete one small OTC trade through its escrow',
  'Cross Chain Bridge': 'bridge a small amount both ways once a month',
  'Insurance': 'buy a small cover policy on a position you actually hold',
  'Governance Incentives': 'vote or delegate in its incentive market each epoch',
  'Crypto Card Issuer': 'fund its card and make small weekly purchases',
  'Uncollateralized Lending': 'lend a small amount to its main pool and track repayments',
  'Indexes': 'buy its index token and hold it through a rebalance',
  'Interest Rate Derivatives': 'take a small fixed-rate position and hold to maturity',
};
// Deposit yield %/yr by category (conservative): vault deposits earn most
// of the 4% opportunity cost back, idle funds nothing. Net carry =
// max(0.2%, 4% - yield): yield-bearing giants can clear costs sized up.
const YIELD = { 'Risk Curators': 3.6, 'Lending': 3.6, 'Yield': 3.6,
  'Yield Aggregator': 3.4, 'RWA': 3.8, 'CeDeFi': 3.4, 'Basis Trading': 3.4,
  'Onchain Capital Allocator': 3.4, 'Stablecoin Wrapper': 3.2, 'Farm': 3,
  'Staking Pool': 3.2, 'Uncollateralized Lending': 3.2, 'Dexs': 3,
  'Liquidity Manager': 3, 'Leveraged Farming': 3, 'Restaking': 2.8,
  'Collateral Markets': 2.8, 'CDP Manager': 2.4, 'CDP': 2,
  'Dual-Token Stablecoin': 2, 'Anchor BTC': 1.5, 'Decentralized BTC': 1,
  'Indexes': 1, 'Governance Incentives': 1, 'Insurance': 0.5 };
function farmVerdict(row, opts = {}) {
  const base = opts.deposit ?? 2500, alloc = (opts.allocPct ?? 10) / 100;
  const months = opts.months ?? 12;
  // 10 tx at 12mo (approve, 3 staged, quarterly top-ups, claim, exit;
  // monthly checks off-chain), 1.5h. Break-even = fixed/(gross-net carry
  // rate); tier clearing 2x break-even, cap $100k. Gross under carry: SKIP.
  const tx = Math.round(6 + months / 3), gas = gasUsd(row) * tx;
  const hours = 0.5 + months / 12, timeCost = hours * 15;
  const carryRate = Math.max(0.002, 0.04 - (YIELD[row.category] || 0) / 100)
    * months / 12;
  const grossRate = row.implied * alloc / row.tvl;
  const breakeven = grossRate > carryRate
    ? (gas + timeCost) / (grossRate - carryRate) : Infinity;
  const tiers = [2500, 5000, 10000, 25000, 50000, 100000];
  const deposit = breakeven <= 100000
    ? Math.max(base, tiers.find(t => t >= breakeven * 2) ?? 100000) : base;
  const gross = row.implied * alloc * deposit / (row.tvl + deposit);
  const carry = deposit * carryRate;
  const net = gross - gas - carry - timeCost;
  const netHour = net / hours;
  // FARM bar: $20/hr, gross >=1.4x all costs, odds >=35%, TVL >=$15M;
  // positive rows below it are speculative THIN only.
  const verdict = net <= 0 ? 'SKIP' : (row.growth ?? 0) < -15 ? 'WAIT'
    : netHour >= 20 && gross >= 1.4 * (gas + carry + timeCost) &&
      row.odds >= 0.35 && row.tvl >= 15000000 ? 'FARM' : 'THIN';
  return { gross, gas, carry, hours, net, netHour, verdict, deposit, breakeven, tx };
}
function farmSteps(p, row, asOf) {
  const chain = (p.chains || ['its main chain'])[0];
  const action = CATEGORY_ACTION[p.category] ||
    'use its core product with a real, repeatable position';
  const gas = gasUsd(p).toFixed(2);
  const v = farmVerdict(row);
  const review = new Date(Date.parse(asOf) + 365 * 86400000).toISOString().slice(0, 10);
  const amt = '$' + v.deposit.toLocaleString('en-US');
  const sizing = v.verdict === 'SKIP'
    ? `Do not deposit for the drop alone: at any size up to $100,000 the expected share does not cover gas, net carry and time. If you use ${p.name} anyway, keep it in one wallet on ${chain} and budget about $${gas} gas per transaction.`
    : v.verdict === 'WAIT'
    ? `Wait for the 7-day TVL change to recover above -15% before bridging ${amt} to ${chain} (break-even size $${Math.round(v.breakeven).toLocaleString('en-US')}); then keep it in one wallet for ${p.name}, about $${gas} gas per transaction.`
    : v.verdict === 'THIN'
    ? `Speculative only: bridge at most ${amt} to ${chain} and keep it in one wallet for ${p.name}; expected share is positive but below the FARM bar (net/hr, cost cover, odds or TVL), about $${gas} gas per transaction.`
    : `Bridge ${amt} to ${chain} and keep it in one wallet for ${p.name}; that tier clears 2x the $${Math.round(v.breakeven).toLocaleString('en-US')} break-even size, about $${gas} gas per transaction.`;
  return [
    sizing,
    `Use one fresh wallet for ${p.name} only, funded on ${chain}; keep the seed offline and never reuse a wallet that farmed a rival protocol.`,
    `On ${p.name}, ${action}; first position ~20 minutes with approvals, about $${gas} gas per transaction.`,
    `Split the ${amt} into three deposits a week apart so the position history reads as sustained use, not a one-day snapshot chase.`,
    `Hold 12 months, top up quarterly; net carry after deposit yield ≈ $${Math.round(v.carry)} on ${amt}, against $${Math.round(v.gross)} expected gross share.`,
    `Check monthly off-chain (~5 min); ${v.tx} transactions and ~1.5 hours over the year, so use looks sustained, not one-day.`,
    `Watch TVL weekly: pause deposits if 7-day change < -15% twice running (verdict WAIT); resume only after two flat or rising weeks.`,
    `Keep a dated log of deposits, interactions and gas spent; if eligibility is ever disputed, the log plus the wallet history is the evidence.`,
    `Review by ${review}; if a token is announced, check eligibility from this wallet first and claim before any deadline. Expected $${Math.round(v.net)} net of gas, carry and time ($${v.netHour.toFixed(1)}/hr).`,
  ];
}
function buildBoard(snapshot) {
  const asOf = snapshot.as_of, protocols = snapshot.protocols;
  const watch = new Set(snapshot.watchlist);
  const traded = protocols.filter(p => hasToken(p) && p.mcap_usd >= 1000000 &&
    p.mcap_usd / p.tvl_usd >= 0.02 && p.mcap_usd / p.tvl_usd <= 20);
  // noise control: median of 9 deterministic growth shuffles
  const noiseMaps = [];
  for (let s = 0; s < 9; s++) {
    let seed = 123456789 + s * 7919;
    const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const shuffled = traded.map(p => clip(p.change_7d ?? 0, -60, 60) / 100);
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    const map = new Map();
    traded.forEach((p, i) => map.set(p.slug, shuffled[i]));
    noiseMaps.push(map);
  }
  const noise = noiseMaps[0];
  // shipped terms drop-one tested on both; age/chains add-one rejected
  const kept = ['size', 'category', 'growth'];
  const fullLoo = looMiss(traded, kept, asOf, noise).miss;
  const fullWalk = walkMiss(traded, kept, asOf, noise);
  const testOf = (label, terms, noiseMap = noise) => ({
    term: label,
    loo: looMiss(traded, terms, asOf, noiseMap).miss,
    walk: walkMiss(traded, terms, asOf, noiseMap) });
  const termTests = [
    { ...testOf('full model: size spline + category + growth', kept), kept: true },
    { ...testOf('drop category', ['size', 'growth']), kept: false },
    { ...testOf('drop growth', ['size', 'category']), kept: false },
    { ...testOf('add age (tested, not kept)', [...kept, 'age']), kept: false },
    { ...testOf('add chains (tested, not kept)', [...kept, 'chains']), kept: false },
  ];
  const noiseTest = { term: 'growth shuffled, median of 9 (control)',
    loo: median(noiseMaps.map(m =>
      looMiss(traded, ['size', 'category', 'noise'], asOf, m).miss)),
    walk: median(noiseMaps.map(m =>
      walkMiss(traded, ['size', 'category', 'noise'], asOf, m))),
    kept: false };
  const baseLoo = fullLoo, baseWalk = fullWalk;
  const value = fitValue(traded, kept, asOf, noise);
  const loo = looMiss(traded, kept, asOf, noise);
  const walk = walkMiss(traded, kept, asOf, noise);
  const starterMiss = missOf(traded.map(p => {
    const others = traded.filter(q => q !== p);
    return [p.tvl_usd * median(others.map(q => q.mcap_usd / q.tvl_usd)), p.mcap_usd]; }));
  const residuals = loo.preds.map(([a, b]) => Math.log(b / a));
  const r25 = quantile(residuals, 0.25), r75 = quantile(residuals, 0.75);
  // range: P25-P75 set on earliest 60%, coverage on later 40%
  const datedRes = traded.map((p, i) => [p.listed_at, residuals[i]])
    .filter(([d]) => d).sort((a, b) => a[0] < b[0] ? -1 : 1);
  const cutRes = Math.floor(datedRes.length * 0.6);
  const early = datedRes.slice(0, cutRes).map(([, r]) => r);
  const e25 = quantile(early, 0.25), e75 = quantile(early, 0.75);
  const late = datedRes.slice(cutRes).map(([, r]) => r);
  const rangeCover = late.filter(r => r >= e25 && r <= e75).length / late.length;
  const odds = fitOdds(protocols, asOf);
  const oddsBrier = brier(protocols, asOf);
  const oddsTests = Object.keys(ODDS_GROUPS).map(g =>
    ({ term: 'drop ' + g, brier: brier(protocols, asOf, g) }));
  const baseRate = protocols.filter(hasToken).length / protocols.length;
  const baseBrier = protocols.reduce((s, p) =>
    s + (baseRate - (hasToken(p) ? 1 : 0)) ** 2, 0) / protocols.length;
  const lanes = { watchlist: 0, ranked: 0, traded: 0, setAside: 0 };
  const giants = [];
  const rows = [];
  for (const p of protocols) {
    if (hasToken(p)) { lanes.traded++; continue; }
    const reason = setAsideReason(p);
    if (reason && !watch.has(p.slug)) {
      lanes.setAside++;
      if (p.tvl_usd >= 500000000) giants.push({ name: p.name, tvl: p.tvl_usd, reason });
      continue;
    }
    if (watch.has(p.slug)) lanes.watchlist++; else lanes.ranked++;
    const fitted = value.predict(p), pr = odds(p);
    const implied = Math.max(1, Math.round(fitted * pr));
    // nearest priced peers from the fit set (real traded multiples)
    const peers = traded.filter(q => q.mcap_usd / q.tvl_usd >= 0.2)
      .map(q => ({ q, d: Math.abs(Math.log10(q.tvl_usd / p.tvl_usd))
        + (q.category === p.category ? 0 : 0.5) }))
      .sort((a, b) => a.d - b.d).slice(0, 3)
      .map(({ q }) => [q.name, +(q.mcap_usd / q.tvl_usd).toFixed(2)]);
    const row = { slug: p.slug, name: p.name, category: p.category || 'Uncategorised',
      chains: p.chains || [], tvl: p.tvl_usd, growth: p.change_7d,
      age: ageYears(p, asOf), watch: watch.has(p.slug),
      value: Math.round(fitted), odds: pr, implied,
      lo: Math.round(implied * Math.exp(r25)), hi: Math.round(implied * Math.exp(r75)),
      parts: value.parts(p), peers };
    Object.assign(row, farmVerdict(row));
    row.farm_steps = farmSteps(p, row, asOf);
    rows.push(row);
  }
  rows.sort((a, b) => b.implied - a.implied || (a.slug < b.slug ? -1 : 1));
  rows.forEach((r, i) => { r.rank = i + 1; });
  giants.sort((a, b) => b.tvl - a.tvl);
  let hash = 2166136261;
  for (const r of rows) for (const ch of r.slug + r.implied)
    hash = ((hash ^ ch.charCodeAt(0)) * 16777619) >>> 0;
  const metrics = { total: protocols.length, tradedFit: traded.length,
    watchTotal: snapshot.watchlist.length,
    watchCovered: rows.filter(r => r.watch).length,
    looMiss: loo.miss, walkMiss: walk, starterMiss, rangeCover,
    oddsBrier, baseBrier, kept, termTests, noiseTest, oddsTests,
    // size curve + fit-set scatter for detail plot
    curve: [6.7, 7, 7.5, 8, 8.5, 9, 9.5].map(l =>
      [l, +(value.predict({ tvl_usd: 10 ** l, category: null,
        change_7d: 0, chains: [] }) / 10 ** l).toFixed(3)]),
    scatter: traded.map(q => [+Math.log10(q.tvl_usd).toFixed(2),
      +(q.mcap_usd / q.tvl_usd).toFixed(2)]),
    loF: Math.exp(r25), hiF: Math.exp(r75),
    baseLoo, baseWalk, lanes, giants: giants.slice(0, 4),
    checksum: hash.toString(16).padStart(8, '0'),
    farmCount: rows.filter(r => r.verdict === 'FARM').length };
  return { rows, metrics, asOf, floor: snapshot.floor_usd };
}
globalThis.LaunchModel = { buildBoard, farmVerdict, farmSteps, hasToken, setAsideReason };
