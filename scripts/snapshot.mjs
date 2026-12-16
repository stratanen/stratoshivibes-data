// Daily snapshot of all signals → signals-history.json + signals-latest.json
// Runs in GitHub Actions after etf.mjs. Sources reachable from US servers:
// CoinGecko (prices, treasuries), Binance public data mirror (spot volume),
// Hyperliquid (open interest, funding), GitHub (commits), DefiLlama (fees), etf.json.
import { readFile, writeFile } from 'node:fs/promises';

const COINS = [
  { s: 'BTC', cg: 'bitcoin', gh: 'bitcoin/bitcoin', tr: 'bitcoin' },
  { s: 'ETH', cg: 'ethereum', ll: 'ethereum', gh: 'ethereum/go-ethereum', tr: 'ethereum' },
  { s: 'SOL', cg: 'solana', ll: 'solana', gh: 'anza-xyz/agave' },
  { s: 'BNB', cg: 'binancecoin', ll: 'bsc', gh: 'bnb-chain/bsc' },
  { s: 'XRP', cg: 'ripple', gh: 'XRPLF/rippled' },
  { s: 'ADA', cg: 'cardano', gh: 'IntersectMBO/cardano-node' },
  { s: 'DOGE', cg: 'dogecoin', gh: 'dogecoin/dogecoin' },
  { s: 'TRX', cg: 'tron', ll: 'tron', gh: 'tronprotocol/java-tron' },
  { s: 'LINK', cg: 'chainlink', gh: 'smartcontractkit/chainlink' },
  { s: 'AVAX', cg: 'avalanche-2', ll: 'avalanche', gh: 'ava-labs/avalanchego' },
  { s: 'SUI', cg: 'sui', ll: 'sui', gh: 'MystenLabs/sui' },
  { s: 'TON', cg: 'the-open-network', ll: 'ton', gh: 'ton-blockchain/ton' },
  { s: 'DOT', cg: 'polkadot', gh: 'paritytech/polkadot-sdk' },
  { s: 'NEAR', cg: 'near', ll: 'near', gh: 'near/nearcore' },
  { s: 'APT', cg: 'aptos', ll: 'aptos', gh: 'aptos-labs/aptos-core' },
  { s: 'ARB', cg: 'arbitrum', ll: 'arbitrum', gh: 'OffchainLabs/nitro' },
  { s: 'OP', cg: 'optimism', ll: 'optimism', gh: 'ethereum-optimism/optimism' },
  { s: 'UNI', cg: 'uniswap', ll: 'uniswap', gh: 'Uniswap/interface' },
  { s: 'AAVE', cg: 'aave', ll: 'aave', gh: 'aave-dao/aave-v3-origin' },
  { s: 'HYPE', cg: 'hyperliquid', ll: 'hyperliquid', spot: false },
  { s: 'PENDLE', cg: 'pendle', ll: 'pendle', gh: 'pendle-finance/pendle-core-v2-public' },
  { s: 'ENA', cg: 'ethena', ll: 'ethena' },
  { s: 'JUP', cg: 'jupiter-exchange-solana', ll: 'jupiter' },
  { s: 'INJ', cg: 'injective-protocol' },
  { s: 'LTC', cg: 'litecoin', gh: 'litecoin-project/litecoin' },
  { s: 'HBAR', cg: 'hedera-hashgraph' },
  { s: 'ONDO', cg: 'ondo-finance' },
  { s: 'LDO', cg: 'lido-dao', ll: 'lido', gh: 'lidofinance/core' },
  { s: 'CRV', cg: 'curve-dao-token', ll: 'curve-dex' },
  { s: 'MORPHO', cg: 'morpho', ll: 'morpho', spot: false },
  { s: 'EIGEN', cg: 'eigenlayer', gh: 'Layr-Labs/eigenlayer-contracts' },
  { s: 'TAO', cg: 'bittensor', gh: 'opentensor/subtensor' },
  { s: 'RENDER', cg: 'render-token' },
  { s: 'FET', cg: 'fetch-ai' },
  { s: 'ICP', cg: 'internet-computer', gh: 'dfinity/ic' },
  { s: 'VET', cg: 'vechain', gh: 'vechain/thor' },
  { s: 'POL', cg: 'polygon-ecosystem-token', ll: 'polygon', gh: '0xPolygon/bor' },
  { s: 'ZEC', cg: 'zcash', gh: 'zcash/zcash' },
  { s: 'PENGU', cg: 'pudgy-penguins' },
  { s: 'CRO', cg: 'crypto-com-chain', spot: false },
  { s: 'SKR', cg: 'seeker', spot: false, seeker: true },
  { s: 'SKY', cg: 'maker' },
  { s: 'RPL', cg: 'rocket-pool', ll: 'rocket-pool', gh: 'rocket-pool/smartnode' },
  { s: 'AKT', cg: 'akash-network', gh: 'akash-network/node' },
  { s: 'HNT', cg: 'helium' },
  { s: 'IO', cg: 'io' },
  { s: 'XMR', cg: 'monero', gh: 'monero-project/monero' },
  { s: 'MON', cg: 'monad' },
  { s: 'LIT', cg: 'lighter' },
  { s: 'PUMP', cg: 'pump-fun' },
  { s: 'PONS', cg: 'pons' },
  { s: 'NIGHT', cg: 'midnight-3' },
  { s: 'VVV', cg: 'venice-token' },
];

const GH_TOKEN = process.env.GITHUB_TOKEN;
const KEEP_DAYS = 400;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const WAIT = process.env.FAST ? 0 : 1;
const median = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null; };
const round = (v, d = 4) => (v == null || !isFinite(v)) ? null : +Number(v).toPrecision(d);
const dayStr = t => new Date(t).toISOString().slice(0, 10);
const TODAY = process.env.TODAY || dayStr(Date.now());
const daysAgo = n => dayStr(new Date(TODAY + 'T00:00:00Z').getTime() - n * 864e5);

async function getJ(url, opt = {}, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, opt);
      if (r.status === 429) { await sleep(20000 * WAIT); continue; }
      if (r.status === 202) return { __202: true };
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } catch (e) { if (i === tries - 1) throw e; await sleep(3000 * WAIT); }
  }
  throw new Error('rate limited: ' + url);
}
const safe = async (label, fn) => { try { return await fn(); } catch (e) { console.warn(label, '→', e.message); return null; } };
async function pool(items, n, fn) { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) await fn(items[i++]); })); }

// ---------- previous history ----------
let hist = { v: 1, updated: null, coins: {} };
try { hist = JSON.parse(await readFile('signals-history.json', 'utf8')); } catch { console.log('starting new history'); }
const past = (s, n, k) => { const r = hist.coins[s] && hist.coins[s][daysAgo(n)]; return r ? r[k] : null; };
const series = (s, k, n) => { const o = []; for (let i = n; i >= 1; i--) { const v = past(s, i, k); if (v != null) o.push(v); } return o; };

// ---------- fetch ----------
const mk = await safe('coingecko markets', async () => {
  const j = await getJ('https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=' + COINS.map(c => c.cg).join(',') + '&price_change_percentage=7d');
  const o = {}; for (const x of j) o[x.id] = { p: x.current_price, mc: x.market_cap, c7: x.price_change_percentage_7d_in_currency, cv: x.total_volume }; return o;
}) || {};

const hl = await safe('hyperliquid', async () => {
  const [meta, ctx] = await getJ('https://api.hyperliquid.xyz/info', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'metaAndAssetCtxs' }) });
  const o = {}; meta.universe.forEach((u, i) => { const c = ctx[i]; if (c) o[u.name] = { oi: (+c.openInterest) * (+c.markPx), fr: (+c.funding) * 8, bs: (+c.oraclePx) ? ((+c.markPx) / (+c.oraclePx) - 1) * 100 : null }; }); return o;
}) || {};

let etf = {};
try { etf = JSON.parse(await readFile('etf.json', 'utf8')).data || {}; } catch { console.warn('no etf.json'); }

const tre = {};
for (const id of ['bitcoin', 'ethereum']) {
  tre[id] = await safe('treasury ' + id, async () => { const j = await getJ('https://api.coingecko.com/api/v3/companies/public_treasury/' + id); return { h: +j.total_holdings, n: (j.companies || []).length }; });
  await sleep(2500 * WAIT);
}

const per = {};
COINS.forEach(c => per[c.s] = {});
await pool(COINS, 4, async c => {
  const r = per[c.s];
  if (c.spot !== false) r.v = await safe('klines ' + c.s, async () => {
    const k = await getJ('https://data-api.binance.vision/api/v3/klines?symbol=' + c.s + 'USDT&interval=1d&limit=32');
    const kc = k.slice(0, -1), closed = kc.map(x => +x[7]); if (closed.length < 10) return null;
    const last = closed[closed.length - 1], base = median(closed.slice(0, -1));
    const lk = kc[kc.length - 1]; r.tb = +lk[7] ? (+lk[10]) / (+lk[7]) : null;
    return base ? last / base : null;
  });
  if (c.gh) r.d = await safe('github ' + c.s, async () => {
    const h = { accept: 'application/vnd.github+json', ...(GH_TOKEN ? { authorization: 'Bearer ' + GH_TOKEN } : {}) };
    let j;
    for (let i = 0; i < 4; i++) { j = await getJ('https://api.github.com/repos/' + c.gh + '/stats/commit_activity', { headers: h }); if (!j.__202) break; await sleep(6000 * WAIT); }
    if (!Array.isArray(j) || j.length < 16) return null;
    const w = j.map(x => x.total), rec = w.slice(-4).reduce((a, b) => a + b, 0), prev = w.slice(-16, -4), base = prev.reduce((a, b) => a + b, 0) / prev.length * 4;
    return base > 0 ? rec / base : (rec > 0 ? 2 : null);
  });
  if (c.ll) r.u = await safe('llama ' + c.s, async () => {
    const j = await getJ('https://api.llama.fi/summary/fees/' + c.ll + '?dataType=dailyFees&excludeTotalDataChartBreakdown=true');
    const v = (j.totalDataChart || []).map(x => +x[1]); if (v.length < 40) return null;
    const f7 = v.slice(-7).reduce((a, b) => a + b, 0) / 7, f30 = v.slice(-37, -7).reduce((a, b) => a + b, 0) / 30; return f30 > 0 ? f7 / f30 : null;
  });
  if (c.ll) r.rv = await safe('llama revenue ' + c.s, async () => {
    const j = await getJ('https://api.llama.fi/summary/fees/' + c.ll + '?dataType=dailyRevenue&excludeTotalDataChartBreakdown=true');
    const v = (j.totalDataChart || []).map(x => +x[1]); if (v.length < 40) return null;
    const f7 = v.slice(-7).reduce((a, b) => a + b, 0) / 7, f30 = v.slice(-37, -7).reduce((a, b) => a + b, 0) / 30; return f30 > 0 ? f7 / f30 : null;
  });
});

// ---------- Seeker ecosystem (seekertracker.com public API) ----------
const sk = {};
sk.use = await safe('seeker activations', async () => {
  const j = await getJ('https://seekertracker.com/api/activations?view=day');
  const v = (j.data || []).slice(0, -1).map(x => +x.count || 0); if (v.length < 14) return null;
  const a = v.slice(-7), b = v.slice(0, -7), f7 = a.reduce((x, y) => x + y, 0) / a.length, f30 = b.reduce((x, y) => x + y, 0) / b.length;
  return f30 > 0 ? f7 / f30 : null;
});
sk.dev = await safe('seeker dappstore', async () => {
  const j = await getJ('https://seekertracker.com/api/dappstore');
  const seen = new Map(), cutoff = new Date(TODAY + 'T00:00:00Z').getTime() - 28 * 864e5;
  const walk = o => { if (!o || typeof o !== 'object') return; if (Array.isArray(o)) { o.forEach(walk); return; }
    if (o.lastRelease && o.lastRelease.updatedOn) { const k = (o.lastRelease.displayName || '') + '|' + (o.lastRelease.androidDetails && o.lastRelease.androidDetails.versionCode); if (!seen.has(k)) seen.set(k, o); return; }
    for (const v of Object.values(o)) walk(v); };
  walk(j);
  const apps = [...seen.values()].filter(a => !a.status || a.status === 'active');
  if (!apps.length) return null;
  const dsa = apps.filter(a => new Date(a.lastRelease.updatedOn).getTime() >= cutoff).length;
  return { dsa, dn: apps.length };
});

sk.burn = await safe('seeker burns', async () => {
  const j = await getJ('https://seekertracker.com/api/skr/burns');
  const v = (j.daily || []).map(x => ({ day: String(x.day), a: +x.amount || 0 })).sort((x, y) => x.day < y.day ? -1 : 1).map(x => x.a);
  const a7 = v.slice(-7), b = v.slice(-37, -7), f7 = a7.reduce((x, y) => x + y, 0) / (a7.length || 1), fb = b.length ? b.reduce((x, y) => x + y, 0) / b.length : null;
  return { b7: f7, br: fb ? f7 / fb : null, bt: +j.totalBurned || null, sup: +j.currentSupply || null };
});

// ---------- build today's rows ----------
const lg = r => r > 1 ? Math.min(Math.log2(r), 2) : 0;
const today = {};
for (const c of COINS) {
  const m = mk[c.cg] || {}, h = hl[c.s] || {}, r = per[c.s];
  let vr = r.v ?? null;
  if (vr == null && m.cv) { const s = series(c.s, 'cv', 30); if (s.length >= 10) { const b = median(s); vr = b ? m.cv / b : null; } }
  const oi = h.oi ?? null, oi7prev = past(c.s, 7, 'oi'), oi7 = oi && oi7prev ? (oi / oi7prev - 1) * 100 : null;
  const fr = h.fr ?? null, bs = h.bs ?? null, tb = r.tb ?? null;
  let dr = r.d ?? null, ur = r.u ?? null, rr = r.rv ?? null, dsa = null, dn = null, bb7 = null, bbr = null, bbt = null, bsup = null;
  if (c.seeker) {
    ur = sk.use ?? null;
    if (sk.burn) { bb7 = sk.burn.b7; bbr = sk.burn.br; bbt = sk.burn.bt; bsup = sk.burn.sup; }
    if (sk.dev) { dsa = sk.dev.dsa; dn = sk.dev.dn; const prev = series(c.s, 'dsa', 30); if (prev.length >= 10) { const b = median(prev); dr = b ? dsa / b : null; } }
  }
  let e5 = null, ef = null, es = null;
  const ea = etf[c.s];
  if (Array.isArray(ea) && ea.length) {
    const d = [...ea].sort((x, y) => x.date < y.date ? 1 : -1), f5 = d.slice(0, 5).reduce((t, x) => t + (+x.flow || 0), 0), aum = +d[0].aum || 0;
    let st = 0; const sg = Math.sign(+d[0].flow || 0); if (sg) for (const x of d) { if (Math.sign(+x.flow || 0) === sg) st++; else break; }
    ef = f5; e5 = aum ? f5 / aum * 100 : null; es = st * sg;
  }
  let trh = null, tr30 = null, trn = null;
  if (c.tr && tre[c.tr]) { trh = tre[c.tr].h; trn = tre[c.tr].n; const p30 = past(c.s, 30, 'trh') ?? past(c.s, 14, 'trh') ?? past(c.s, 7, 'trh'); tr30 = trh && p30 ? (trh / p30 - 1) * 100 : null; }

  const tags = [];
  if (e5 != null) { if (e5 >= 0.5 || (es >= 3 && ef > 0)) tags.push('etfIn'); else if (e5 <= -0.5 || (es <= -3 && ef < 0)) tags.push('etfOut'); }
  if (tr30 != null && tr30 >= 1) tags.push('corp');
  if (vr >= 1.5 && oi7 >= 15 && fr > 0.0002) tags.push('lev');
  else if (vr >= 1.5 && (m.c7 < 0 || (tb != null && tb < 0.48))) tags.push('sell');
  else if (vr >= 1.5 && (oi7 == null || oi7 < 10) && (tb == null || tb >= 0.5)) tags.push('org');
  if (fr > 0.0003 || bs > 0.15) tags.push('hot');
  if (fr < -0.0001 && oi7 >= 10) tags.push('sq');
  if (dr >= 1.3 && m.c7 != null && Math.abs(m.c7) < 5) tags.push('quiet');
  if (ur >= 1.25) tags.push('use');
  if (rr >= 1.25) tags.push('rev');
  if (bbr >= 1.25) tags.push('burn');
  if (vr != null && vr < 0.6 && (dr == null || dr < 0.8)) tags.push('cold');
  const er = e5 != null ? Math.pow(2, e5) : null;
  const sc = lg(vr) + lg(dr) + lg(ur) + lg(er);

  today[c.s] = {
    p: round(m.p, 6), mc: round(m.mc), c7: round(m.c7, 3), cv: round(m.cv),
    vr: round(vr, 3), tb: round(tb, 3), bs: round(bs, 3), oi: round(oi), oi7: round(oi7, 3), fr: round(fr, 3), dr: round(dr, 3), ur: round(ur, 3), rr: round(rr, 3),
    e5: round(e5, 3), ef: round(ef), es, dsa, dn, bb7: round(bb7), bbr: round(bbr, 3), bbt: round(bbt), bsup: round(bsup, 6), trh: round(trh, 6), tr30: round(tr30, 3), trn,
    sc: round(sc, 3), t: tags,
  };
}

// ---------- save ----------
const got = Object.values(today).filter(r => r.p != null).length;
if (got < COINS.length / 2) { console.error('Too little data today (' + got + ' coins with price) — not saving'); process.exit(1); }
// History is written once a day (first run of the UTC day); hourly runs only refresh signals-latest.json,
// so the repository doesn't grow by a full history file every hour.
const hasToday = hist.coins.BTC && hist.coins.BTC[TODAY];
const writeHist = !hasToday || process.env.FORCE_HISTORY;
const cutoff = daysAgo(KEEP_DAYS);
if (writeHist) for (const s of Object.keys(today)) {
  hist.coins[s] = hist.coins[s] || {};
  hist.coins[s][TODAY] = Object.fromEntries(Object.entries(today[s]).filter(([, v]) => v != null && !(Array.isArray(v) && !v.length)));
  for (const d of Object.keys(hist.coins[s])) if (d < cutoff) delete hist.coins[s][d];
}
hist.updated = new Date().toISOString();
hist.v = 1;
if (writeHist) await writeFile('signals-history.json', JSON.stringify(hist));
await writeFile('signals-latest.json', JSON.stringify({ date: TODAY, updated: hist.updated, rows: today }));
console.log('saved', TODAY, got, 'coins', writeHist ? '(history updated)' : '(latest only)');
