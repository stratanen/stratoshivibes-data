// Posts NEW signals to the StratoshiVibes Telegram channel.
// Runs after snapshot.mjs. Reads signals-latest.json, compares with alerts-state.json,
// sends one message with every signal that appeared since the last run.
// Secrets: TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID (e.g. @yourchannel). The bot must be an admin of the channel.
import { readFile, writeFile } from 'node:fs/promises';

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const CHAT = process.env.TELEGRAM_CHAT_ID;
const SITE = 'stratoshivibes.com/signals.html';
const COOLDOWN_H = 24;            // the same signal for the same coin is not re-sent within 24h
const MAX_LEN = 3800;             // Telegram limit is 4096 characters per message

// Signals worth a notification (no "interest fading" — it would flood the channel)
const NAMES = {
  lev: 'Άνοδος με μόχλευση ⚠️',
  hot: 'Υπερθέρμανση funding ⚠️',
  sq: 'Πιθανό short squeeze',
  sell: 'Όγκος από πωλήσεις',
  org: 'Οργανική ζήτηση',
  spot: 'Οδηγεί το spot',
  quiet: 'Ήσυχη ανάπτυξη',
  use: 'Ανεβαίνει η χρήση',
  rev: 'Ανεβαίνουν τα έσοδα',
  burn: 'Αυξάνονται τα burns',
  etfIn: 'Αγοράζουν θεσμικοί (ETF)',
  etfOut: 'Πουλάνε θεσμικοί (ETF)',
  corp: 'Αγοράζουν εταιρείες',
};

const x = v => v == null ? '—' : (v >= 10 ? v.toFixed(0) : v.toFixed(1)) + '×';
const pc = (v, d = 1) => v == null ? '—' : (v > 0 ? '+' : '') + v.toFixed(d) + '%';
const num = v => v == null ? '—' : Math.round(v).toLocaleString('el-GR');
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function detail(tag, r) {
  switch (tag) {
    case 'lev': case 'hot': case 'sq':
      return `OI 7η ${pc(r.oi7, 0)} · funding ${r.fr == null ? '—' : (r.fr * 100).toFixed(3) + '%'}/8ω${r.bs != null ? ' · basis ' + pc(r.bs, 2) : ''}`;
    case 'sell': case 'org': case 'spot':
      return `όγκος ${x(r.vr)} κανονικού · τιμή 7η ${pc(r.c7)}${r.tb != null ? ' · επιθετικές αγορές ' + Math.round(r.tb * 100) + '%' : ''}`;
    case 'quiet': return `developers ${x(r.dr)} κανονικού · τιμή 7η ${pc(r.c7)}`;
    case 'use': return `χρήση ${x(r.ur)} κανονικού`;
    case 'rev': return `έσοδα πρωτοκόλλου ${x(r.rr)} κανονικού`;
    case 'burn': return `burn ${num(r.bb7)}/ημέρα (${x(r.bbr)} κανονικού)`;
    case 'etfIn': case 'etfOut': return `ροές ETF 5 ημερών ${pc(r.e5, 2)} των κεφαλαίων`;
    case 'corp': return `εταιρείες: κατοχή ${pc(r.tr30, 2)} σε 30 ημέρες`;
    default: return '';
  }
}

async function send(text) {
  const r = await fetch(`https://api.telegram.org/bot${TOKEN}/sendMessage`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: CHAT, text, parse_mode: 'HTML', disable_web_page_preview: true }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.ok) throw new Error('Telegram: ' + (j.description || r.status));
}

if (!TOKEN || !CHAT) { console.log('No Telegram secrets — skipping'); process.exit(0); }

const latest = JSON.parse(await readFile('signals-latest.json', 'utf8'));
let state = null;
try { state = JSON.parse(await readFile('alerts-state.json', 'utf8')); } catch {}
const first = !state;
state = state || { active: {}, sent: {} };
const now = Date.now();

const fresh = [];
for (const [sym, r] of Object.entries(latest.rows || {})) {
  const tags = (r.t || []).filter(t => NAMES[t]);
  const prev = state.active[sym] || [];
  for (const t of tags) {
    const key = sym + ':' + t, last = state.sent[key] || 0;
    if (!prev.includes(t) && now - last > COOLDOWN_H * 3600e3) fresh.push({ sym, t, r });
  }
  state.active[sym] = tags;
}

if (first) {
  console.log('First run: remembering current signals without posting (' + fresh.length + ' active).');
  for (const f of fresh) state.sent[f.sym + ':' + f.t] = now;
} else if (fresh.length) {
  // Warnings first, then the rest; group by coin
  const order = ['lev', 'hot', 'sell', 'sq', 'etfOut', 'spot', 'org', 'etfIn', 'corp', 'rev', 'use', 'burn', 'quiet'];
  fresh.sort((a, b) => order.indexOf(a.t) - order.indexOf(b.t));
  const when = new Date().toLocaleString('el-GR', { timeZone: 'Europe/Athens', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
  const head = `📡 <b>Νέα σήματα</b> · ${esc(when)}\n`;
  const foot = `\nΣήματα, όχι επενδυτικές συμβουλές.\n${SITE}`;
  const bySym = new Map();
  for (const f of fresh) { if (!bySym.has(f.sym)) bySym.set(f.sym, []); bySym.get(f.sym).push(f); }
  const blocks = [...bySym.values()].map(list => {
    const names = list.map(f => esc(NAMES[f.t])).join(' · ');
    const lines = [...new Set(list.map(f => detail(f.t, f.r)).filter(Boolean))].map(esc).join('\n');
    return `\n<b>#${esc(list[0].sym)}</b> — ${names}\n${lines}\n`;
  });
  let msg = head;
  for (const b of blocks) {
    if ((msg + b + foot).length > MAX_LEN) { await send(msg + foot); msg = head; }
    msg += b;
  }
  await send(msg + foot);
  for (const f of fresh) state.sent[f.sym + ':' + f.t] = now;
  console.log('Posted', fresh.length, 'new signals');
} else console.log('No new signals');

// forget old cooldowns
for (const k of Object.keys(state.sent)) if (now - state.sent[k] > 7 * 864e5) delete state.sent[k];
await writeFile('alerts-state.json', JSON.stringify(state));
