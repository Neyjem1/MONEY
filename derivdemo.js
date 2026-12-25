// Deriv DEMO hesabında avtomatik CALL/PUT (Synthetic indekslər, $10, 5 tik).
// YALNIZ DEMO: hesab növü "demo" deyilsə və ya WebSocket ünvanı /ws/demo deyilsə heç nə açılmır.
// Qeyd: Synthetic indekslərin qiyməti təsadüfi generatorla yaranır, analiz onları proqnozlaşdıra bilmir.
import WebSocket from 'ws';
import { indicatorVotes } from './indicators.js';
import { direction } from './bigsignal.js';

const REST = 'https://api.derivws.com/trading/v1/options';
export const DERIV_SYMBOLS = ['1HZ10V', '1HZ25V', '1HZ50V', '1HZ75V', '1HZ100V'];
const label = s => 'Volatility ' + s.replace('1HZ', '').replace('V', '') + ' (1s)';
const usd = x => (x >= 0 ? '+' : '−') + '$' + Math.abs(x).toFixed(2);
const sleep = ms => new Promise(r => setTimeout(r, ms));

export const toCandles = list => (list || []).map(k => ({ t: k.epoch * 1000, o: +k.open, h: +k.high, l: +k.low, c: +k.close, v: 0 }));

// Deriv-də həftəlik şam olmadığı üçün gündəlik şamlardan yığılır (bazar ertəsi başlayır)
export function weekly(daily) {
  const out = [];
  for (const d of daily) {
    const t = Math.floor((d.t + 3 * 864e5) / 6048e5) * 6048e5 - 3 * 864e5;
    const w = out.at(-1);
    if (w && w.t === t) { w.h = Math.max(w.h, d.h); w.l = Math.min(w.l, d.l); w.c = d.c; }
    else out.push({ ...d, t });
  }
  return out;
}

// frames: { '30m': şamlar, '1H': ..., '4H': ..., '1W': ... }. Deriv-də həcm yoxdur, həcm qrupu çıxarılır.
// score 0..100: indikatorların bir tərəfə nə qədər güclü meyl etdiyi (ehtimal deyil)
export function derivAnalysis(frames, now = Date.now()) {
  const ms = { '30m': 18e5, '1H': 36e5, '4H': 144e5, '1W': 6048e5 }, dirs = {}, shares = [];
  for (const [tf, len] of Object.entries(ms)) {
    const votes = indicatorVotes((frames[tf] || []).filter(c => c.t + len <= now), 30);
    if (!votes) continue;
    delete votes.volume;
    dirs[tf] = direction(votes);
    const v = Object.values(votes).flatMap(g => Object.values(g)).filter(x => x !== 0);
    if (v.length) shares.push(v.filter(x => x > 0).length / v.length);
  }
  const d = Object.values(dirs);
  const long = d.filter(x => x === 'LONG').length, short = d.filter(x => x === 'SHORT').length;
  const side = long >= 3 && !short ? 'LONG' : short >= 3 && !long ? 'SHORT' : 'WAIT';
  const up = shares.length ? shares.reduce((a, b) => a + b, 0) / shares.length : 0.5;
  return { side, dir: up > 0.5 ? 'LONG' : up < 0.5 ? 'SHORT' : null, score: Math.round(Math.abs(up - 0.5) * 200), frames: dirs };
}
export const derivSignal = (frames, now) => derivAnalysis(frames, now).side;

export function createDerivDemo({ token, appId, send, stake = 10, ticks = 5, everyMin = 5, fetchFn = fetch, Socket = WebSocket, timeoutMs = 20000, onChange = () => {} }) {
  const empty = () => ({ count: 0, wins: 0, losses: 0, total: 0, gain: 0, loss: 0 });
  let stats = empty(), history = [], balance = null, status = 'gözləyir', last = null, busy = false, told = null;

  const rest = async (path, method = 'GET') => {
    const r = await fetchFn(REST + path, { method, headers: { Authorization: `Bearer ${token}`, 'Deriv-App-ID': appId }, signal: AbortSignal.timeout(timeoutMs) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Deriv ${r.status}: ${j.errors?.[0]?.message || j.error?.message || 'sorğu rədd edildi'}`);
    return j.data;
  };

  async function connect() {
    const accounts = await rest('/accounts');
    const demo = (accounts || []).find(a => a.account_type === 'demo');
    if (!demo) throw new Error('Demo hesab tapılmadı (Deriv-də options demo hesabı açın)');
    const { url } = await rest(`/accounts/${encodeURIComponent(demo.account_id)}/otp`, 'POST');
    const u = new URL(url);
    if (u.protocol !== 'wss:' || !/(^|\.)derivws\.com$/.test(u.hostname) || !u.pathname.endsWith('/ws/demo'))
      throw new Error('Demo olmayan ünvan qaytarıldı, qoşulma dayandırıldı');
    const ws = new Socket(url), waiting = new Map();
    let id = 0;
    await new Promise((res, rej) => { ws.on('open', res); ws.on('error', () => rej(new Error('Deriv WebSocket açılmadı'))); });
    ws.on('message', raw => {
      let j; try { j = JSON.parse(raw); } catch { return; }
      const w = waiting.get(j.req_id);
      if (!w) return;
      if (j.error) w.fail(new Error(j.error.message || j.error.code));
      else if (w.until(j)) w.done(j);
    });
    const ask = (msg, until = () => true) => new Promise((res, rej) => {
      const req_id = ++id;
      const end = () => { clearTimeout(timer); waiting.delete(req_id); };
      const timer = setTimeout(() => { end(); rej(new Error('Deriv cavab vermədi')); }, timeoutMs);
      waiting.set(req_id, { until, done: j => { end(); res(j); }, fail: e => { end(); rej(e); } });
      ws.send(JSON.stringify({ ...msg, req_id }));
    });
    return { ask, close: () => ws.close(), currency: demo.currency || 'USD' };
  }

  async function signalFor(api, symbol) {
    const get = async granularity => toCandles((await api.ask({ ticks_history: symbol, style: 'candles', granularity, count: 500, end: 'latest' })).candles);
    const m30 = await get(1800), h1 = await get(3600), h4 = await get(14400), d1 = await get(86400);
    return derivSignal({ '30m': m30, '1H': h1, '4H': h4, '1W': weekly(d1) });
  }

  async function trade(api, symbol, side) {
    const contract_type = side === 'LONG' ? 'CALL' : 'PUT';
    const { proposal } = await api.ask({ proposal: 1, amount: stake, basis: 'stake', contract_type, currency: api.currency, duration: ticks, duration_unit: 't', underlying_symbol: symbol });
    const { buy } = await api.ask({ buy: proposal.id, price: Number(proposal.ask_price) || stake });
    const done = await api.ask({ proposal_open_contract: 1, contract_id: buy.contract_id, subscribe: 1 }, j => !!j.proposal_open_contract?.is_sold);
    const pnl = Number(done.proposal_open_contract.profit);
    return { symbol, type: contract_type, pnl: Number.isFinite(pnl) ? pnl : 0, t: Date.now() };
  }

  async function run(now = Date.now()) {
    if (!token || !appId) { status = 'DERIV_TOKEN və ya DERIV_TRADE_APP_ID yazılmayıb'; return; }
    const bucket = Math.floor(now / (everyMin * 60000));
    if (busy || bucket === last) return;
    busy = true; last = bucket;
    let api = null;
    try {
      api = await connect();
      const done = [];
      let signals = 0;
      for (const symbol of DERIV_SYMBOLS) {
        try {
          const side = await signalFor(api, symbol);
          if (side === 'WAIT') continue;
          signals++;
          const t = await trade(api, symbol, side);
          done.push(t);
          stats.count++; if (t.pnl > 0) stats.wins++; else stats.losses++;
          stats.total += t.pnl;
          if (t.pnl > 0) stats.gain += t.pnl; else stats.loss += t.pnl;
          history = [t, ...history].slice(0, 500);
          onChange();
          await sleep(200);
        } catch (e) { status = `${label(symbol)}: ${e.message}`; if (told !== status) await send(`⚠️ Deriv demo: ${status}`); told = status; }
      }
      try { balance = (await api.ask({ balance: 1 })).balance?.balance ?? balance; } catch { /* balans vacib deyil */ }
      if (done.length) {
        status = 'işləyir'; told = null;
        await send(`🎯 <b>DERIV DEMO · $${stake} · ${ticks} tik</b>\n` + done.map(t => `${t.pnl > 0 ? '✅' : '❌'} ${label(t.symbol)} ${t.type} ${usd(t.pnl)}`).join('\n') +
          `\nCəmi: <b>${usd(stats.total)}</b>` + (balance != null ? ` · Demo balans: <b>$${Number(balance).toFixed(2)}</b>` : ''));
      } else if (!signals) status = 'qoşulub, uyğun siqnal yoxdur';
    } catch (e) {
      status = e.message;
      if (told !== status) await send(`⚠️ Deriv demo: ${status}`);
      told = status;
    } finally { api?.close(); busy = false; }
  }

  const summary = () => `🎯 <b>DERIV DEMO</b>: ${stats.count} · ✅ ${stats.wins} ❌ ${stats.losses} · ${usd(stats.total)} · ${status}`;
  const data = () => ({ stake, ticks, everyMin, status, balance, stats, history: history.slice(0, 50) });
  const dump = () => ({ stats, history });
  const restore = d => { if (d?.stats) { stats = { ...empty(), ...d.stats }; history = d.history || []; } };
  const reset = () => { stats = empty(); history = []; last = null; onChange(); };
  return { run, summary, data, dump, restore, reset };
}
