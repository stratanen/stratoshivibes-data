// Fetches US spot crypto ETF daily flows from SoSoValue and writes etf.json.
// Runs inside GitHub Actions; the API key comes from the SOSO_API_KEY secret.
import { readFile, writeFile } from 'node:fs/promises';

const KEY = process.env.SOSO_API_KEY;
const BASE = 'https://openapi.sosovalue.com/openapi/v1';
const SYMBOLS = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'LINK', 'AVAX', 'DOT', 'LTC', 'HBAR'];
const OUT = 'etf.json';
const sleep = ms => new Promise(r => setTimeout(r, ms));

if (!KEY) { console.error('Missing SOSO_API_KEY secret'); process.exit(1); }

// The response may be a plain array or wrapped (e.g. {code, data:[...]}) — find the first array of rows.
function rowsOf(j) {
  if (Array.isArray(j)) return j;
  if (j && typeof j === 'object') {
    for (const k of ['data', 'list', 'result', 'records']) {
      const r = rowsOf(j[k]); if (r && r.length) return r;
    }
  }
  return null;
}

let old = { data: {} };
try { old = JSON.parse(await readFile(OUT, 'utf8')); } catch {}

const out = { updated: new Date().toISOString(), source: 'SoSoValue (US spot ETFs)', data: {} };
let ok = 0;
for (const s of SYMBOLS) {
  try {
    const url = `${BASE}/etfs/summary-history?symbol=${s}&country_code=US&limit=60`;
    const r = await fetch(url, { headers: { 'x-soso-api-key': KEY, accept: 'application/json' } });
    const j = await r.json();
    const rows = rowsOf(j);
    if (!r.ok || !rows) throw new Error(`HTTP ${r.status} ${JSON.stringify(j).slice(0, 200)}`);
    out.data[s] = rows.map(x => ({
      date: String(x.date),
      flow: Number(x.total_net_inflow) || 0,
      aum: Number(x.total_net_assets) || 0,
      cum: Number(x.cum_net_inflow) || 0,
      vol: Number(x.total_value_traded) || 0,
    })).filter(x => x.date);
    ok++;
    console.log(s, out.data[s].length, 'days, latest', out.data[s][0]?.date);
  } catch (e) {
    console.warn(s, 'failed:', e.message);
    if (old.data && old.data[s]) out.data[s] = old.data[s]; // keep yesterday's data
  }
  await sleep(3500); // stay under 20 requests/minute
}

if (!ok) { console.error('No symbol fetched — keeping old file'); process.exit(1); }
await writeFile(OUT, JSON.stringify(out));
console.log('wrote', OUT, ok, 'symbols');
