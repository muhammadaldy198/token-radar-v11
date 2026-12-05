// Renders window.RADAR; sliders re-run farmVerdict from model.js.
const verdictOf = window.LaunchModel.farmVerdict;
const stepsOf = window.LaunchModel.farmSteps;
const D = window.RADAR, M = D.metrics;
const $ = id => document.getElementById(id);
const money = k => k >= 1e6 ? '$' + (k / 1e6).toFixed(2) + 'B'
  : k >= 1e3 ? '$' + (k / 1e3).toFixed(1) + 'M' : '$' + Math.round(k) + 'k';
const rows = D.rows.map((r, i) => ({ rank: i + 1, slug: r[0], name: r[1],
  category: D.cats[r[2]], chains: r[3].map(c => D.chains[c]), tvlK: r[4],
  tvl: r[4] * 1000, growth: r[5], age: r[6], odds: r[7] / 1000,
  impliedK: r[8], implied: r[8] * 1000, valueK: r[8] / (r[7] / 1000),
  loK: r[8] * M.loF, hiK: r[8] * M.hiF,
  watch: Boolean(r[9]),
  peers: r[10].map(p => [D.peerNames[p[0]], p[1] / 100]),
  parts: r[11].map(x => x / 100) }));
let sortKey = 'rank', sortDir = 1, selected = rows[0];
const opts = () => ({ deposit: +$('deposit').value,
  allocPct: +$('alloc').value, months: +$('months').value });
function refreshVerdicts() {
  for (const r of rows) Object.assign(r, verdictOf(r, opts()));
  $('depVal').textContent = (+$('deposit').value).toLocaleString('en-US');
  $('allocVal').textContent = $('alloc').value + '%';
  $('monthsVal').textContent = $('months').value + ' mo';
  const fc = rows.filter(r => r.verdict === 'FARM').length;
  if ($('farmN')) $('farmN').textContent = fc;
  if ($('farmI')) $('farmI').textContent = fc;
}
function header() {
  $('title').textContent = `Launch Ledger: ${rows.length} pre-token protocols, ` +
    `${M.total} accounted for`;
  $('asof').innerHTML = `snapshot as of<b>${D.asOf}</b>watchlist floor ${money(D.floor / 1000)}`;
  $('kpis').innerHTML = [
    [`×${M.looMiss.toFixed(3)}`, `value miss, leave-one-out on ${M.tradedFit} traded protocols`],
    [`×${M.walkMiss.toFixed(3)}`, `value miss, walk-forward (later listings held out)`],
    [`×${M.starterMiss.toFixed(3)}`, 'starter miss: TVL × median multiple, same test'],
    [`${M.oddsBrier.toFixed(3)}`, `token-odds Brier held out (base rate ${M.baseBrier.toFixed(3)})`],
    [`${Math.round(M.rangeCover * 100)}%`, 'of later listings inside P25–P75 set on earlier ones'],
    [`${M.watchCovered}/${M.watchTotal}`, `watchlist covered; <span id="farmN">${rows.filter(r=>r.verdict==='FARM').length}</span> FARM verdicts of ${rows.length} ranked`],
  ].map(([b, s]) => `<div class="kpi"><b>${b}</b><span>${s}</span></div>`).join('');
  const L = M.lanes, pct = n => (100 * n / M.total).toFixed(1) + '%';
  $('ledger').innerHTML = [['l-watch', 'watchlist', L.watchlist],
    ['l-ranked', 'ranked pre-token', L.ranked], ['l-traded', 'token trades', L.traded],
    ['l-aside', 'set aside', L.setAside]]
    .map(([c, n, v]) => `<div class="${c}"><b>${v}</b> ${n} · ${pct(v)}</div>`).join('');
  const term = t => `<span class="term">${t[0]}: LOO ×${t[1].toFixed(3)} · walk ×${t[2].toFixed(3)}` +
    (t[3] ? ' · <b>shipped</b>' : '') + '</span>';
  $('terms').innerHTML = M.termTests.map(term).join('') + term(M.noiseTest) +
    `<span class="term">odds Brier ${M.oddsBrier.toFixed(3)}; ` +
    M.oddsTests.map(t => `${t[0]} ${t[1].toFixed(3)}`).join(' · ') + '</span>';
  const giants = M.giants.map(g => `${g.name} (${money(g.tvl / 1000)}, ${g.reason})`).join('; ');
  $('integrity').innerHTML =
    `Integrity: watchlist covered ${M.watchCovered}/${M.watchTotal} · ranks 1–${rows.length} ` +
    `contiguous · implied value never rises with rank · lanes sum to ${M.total} · ` +
    `board checksum ${M.checksum} · <span id="farmI">${rows.filter(r=>r.verdict==='FARM').length}</span> FARM verdicts sized to tier clearing 2x break-even (cap $100k), yield-aware net carry, 10 tx / 10% / 12 mo. ` +
    `Never ranked, however large: ${giants}.`;
  $('foot').textContent =
    'Model: value = TVL × fitted multiple (size spline + category + 7-day growth, ' +
    'Huber-ridge, every term drop-one tested leave-one-out and walk-forward; age and ' +
    'chains add-one tested and rejected); odds from peer size, age, growth and category ' +
    'token rate, drop-one Brier tested; implied = value × odds. Farm verdicts net gas, ' +
    '10 transactions of gas at 12 mo, net carry 4% opportunity cost minus category deposit yield, time at $15/hr, sized to tier clearing 2x break-even up to $100k; FARM needs $20/hr, 1.4x cost cover, 35% odds, $15M TVL. ' +
    'Implied is this board’s claim, not a launch prediction.';
  for (const c of D.cats) $('cat').insertAdjacentHTML('beforeend',
    `<option>${c}</option>`);
}
function visible() {
  const q = $('q').value.toLowerCase(), cat = $('cat').value,
    verdict = $('verdict').value, watchOnly = $('watchOnly').checked;
  return rows.filter(r => (!q || (r.name + ' ' + r.slug).toLowerCase().includes(q)) &&
    (!cat || r.category === cat) && (!verdict || r.verdict === verdict) &&
    (!watchOnly || r.watch))
    .sort((a, b) => { const x = a[sortKey], y = b[sortKey];
      return sortDir * (typeof x === 'string' ? x.localeCompare(y) : (x ?? -1e18) - (y ?? -1e18)); });
}
function render() {
  const list = visible();
  if (list.length && !list.includes(selected)) selected = list[0];
  $('count').textContent = `${list.length} of ${rows.length} shown`;
  $('rows').innerHTML = list.map(r => `<tr class="row${r === selected ? ' sel' : ''}" data-slug="${r.slug}">
    <td>${r.rank}</td>
    <td><span class="name">${r.name}</span>${r.watch ? ' <span class="watch">watchlist</span>' : ''}
      <div class="slug">${r.slug} · ${r.chains.slice(0, 3).join(', ')}${r.chains.length > 3 ? ' +' + (r.chains.length - 3) : ''}</div></td>
    <td>${r.category}</td><td class="num">${money(r.tvlK)}</td>
    <td class="num ${r.growth >= 0 ? 'pos' : 'neg'}">${r.growth == null ? '—' : r.growth.toFixed(1) + '%'}</td>
    <td class="num">${r.age == null ? '—' : r.age.toFixed(1) + 'y'}</td>
    <td class="num">${money(r.valueK)}</td><td class="num">${Math.round(r.odds * 100)}%</td>
    <td class="num"><b>${money(r.impliedK)}</b></td>
    <td class="num">${money(r.loK)}–${money(r.hiK)}</td>
    <td class="num">$${r.netHour.toFixed(1)}</td>
    <td><span class="badge ${r.verdict}">${r.verdict}</span></td></tr>`).join('');
  for (const tr of document.querySelectorAll('tr.row'))
    tr.onclick = () => { selected = rows.find(r => r.slug === tr.dataset.slug); render(); };
  detail();
}
function detail() {
  const r = selected, v = verdictOf(r, opts());
  const steps = stepsOf({ name: r.name, category: r.category, chains: r.chains },
    r, D.asOf);
  const partNames = ['size spline', 'category', 'growth'];
  const parts = r.parts.map((x, i) => [partNames[i], x]).filter(([, x]) => x !== 0);
  const rankLo = rows.filter(q => q.impliedK > r.hiK).length + 1;
  const rankHi = rows.filter(q => q.impliedK > r.loK).length + 1;
  // size-curve plot: fit-set scatter, fitted spline, this protocol ringed
  const X = l => 8 + (l - 6.6) / 3 * 284, Y = m =>
    108 - (Math.log10(Math.max(m, 0.02)) + 1.7) / 3 * 100;
  const dots = M.scatter.map(([l, m]) =>
    `<circle cx="${X(l).toFixed(0)}" cy="${Y(m).toFixed(0)}" r="2"/>`).join('');
  const line = M.curve.map(([l, m]) =>
    `${X(l).toFixed(0)},${Y(m).toFixed(0)}`).join(' ');
  const myMult = r.valueK / r.tvlK;
  const plot = `<svg class="curve" viewBox="0 0 300 118" role="img" ` +
    `aria-label="Size curve: traded multiple against TVL">${dots}` +
    `<polyline points="${line}"/><circle class="me" ` +
    `cx="${X(Math.log10(r.tvl)).toFixed(0)}" cy="${Y(myMult).toFixed(0)}" r="4"/></svg>` +
    `<p class="cap">Traded multiple vs TVL: ${M.tradedFit} fit-set protocols, ` +
    `fitted size spline, this protocol ringed at ${myMult.toFixed(2)}× TVL.</p>`;
  $('detail').innerHTML = `<h2>#${r.rank} ${r.name}</h2>
    <p>${r.category} · ${r.chains.join(', ')} · TVL ${money(r.tvlK)} ·
    7d ${r.growth == null ? 'unreported' : r.growth.toFixed(1) + '%'} ·
    tracked ${r.age == null ? '—' : r.age.toFixed(1) + ' years'}${r.watch ? ' · watchlist' : ''}</p>
    <p><b>Implied ${money(r.impliedK)}</b> = launch value ${money(r.valueK)} ×
    token odds ${Math.round(r.odds * 100)}%. P25–P75 ${money(r.loK)}–${money(r.hiK)},
    rank range #${rankLo}–#${rankHi}.</p>
    <div class="bar"><i style="left:25%;width:50%"></i></div>
    ${plot}
    <h3>What moves the value</h3>
    ${parts.map(([n, x]) => `<div class="part"><span>${n}</span><b>×${Math.exp(x).toFixed(2)}</b></div>`).join('')}
    <h3>Nearest priced peers</h3>
    ${r.peers.map(p => `<div class="peer"><span>${p[0]}</span><b>${p[1]}× TVL</b></div>`).join('')}
    <h3>Farm verdict: ${v.verdict}</h3>
    <p>Gross $${Math.round(v.gross)} − gas $${Math.round(v.gas)} − carry $${Math.round(v.carry)}
    − time ${v.hours.toFixed(1)}h = <b>net $${Math.round(v.net)} ($${v.netHour.toFixed(1)}/hr)</b>
    at sized $${v.deposit.toLocaleString('en-US')} (break-even ${isFinite(v.breakeven) ? '$' + Math.round(v.breakeven).toLocaleString('en-US') : 'never'}), ${v.tx} tx, ${opts().allocPct}% drop share, ${opts().months} months.</p>
    <h3>Farm plan</h3><ol>${steps.map(s => `<li>${s}</li>`).join('')}</ol>`;
}
for (const id of ['q', 'cat', 'verdict', 'watchOnly'])
  $(id).addEventListener('input', render);
for (const id of ['deposit', 'alloc', 'months'])
  $(id).addEventListener('input', () => { refreshVerdicts(); render(); });
for (const th of document.querySelectorAll('th[data-sort]'))
  th.onclick = () => { const k = th.dataset.sort;
    sortDir = sortKey === k ? -sortDir : 1; sortKey = k; render(); };
// Deep links for screenshots: #detail=<slug>, #verdict=FARM, #watch=1
const hash = new URLSearchParams(location.hash.slice(1));
refreshVerdicts(); header();
if (hash.get('verdict')) $('verdict').value = hash.get('verdict');
if (hash.get('watch')) $('watchOnly').checked = true;
if (hash.get('detail')) {
  selected = rows.find(r => r.slug === hash.get('detail')) || rows[0];
  document.body.classList.add('detail-mode');
}
render();
