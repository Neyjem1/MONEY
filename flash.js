// Böyük siqnal (1H · 4H · 1D · 1W şamları, bütün indikatorlar) və 5 saniyəlik virtual ikili opsion.
// YALNIZ VİRTUAL PUL: heç bir brokerə və birjaya order göndərilmir.
import { indicatorVotes } from './indicators.js';
import { binaryPnl } from './quicktest.js';

export const BIG_TF = { '1H': 36e5, '4H': 144e5, '1D': 864e5, '1W': 6048e5 };
const BIG_LABEL = { '1H': '1s', '4H': '4s', '1D': '1g', '1W': '1hf' };

// Bir zaman diliminin istiqaməti: indikatorların 60%-i yuxarı → LONG, 60%-i aşağı → SHORT
export function direction(votes) {
  const v = Object.values(votes).flatMap(g => Object.values(g)).filter(x => x !== 0);
  if (!v.length) return 'WAIT';
  const up = v.filter(x => x > 0).length / v.length;
  return up >= 0.6 ? 'LONG' : up <= 0.4 ? 'SHORT' : 'WAIT';
}

// Ən azı 3 zaman dilimi eyni tərəfdə, heç biri əks tərəfdə olmamalıdır.
// Həftəlik tarixçəsi qısa olan coin (30 şamdan az) 1H/4H/1D üçlüyü ilə qiymətləndirilir.
export function bigSignal(getCandles, symbol, now = Date.now()) {
  const frames = {};
  for (const [tf, ms] of Object.entries(BIG_TF)) {
    const votes = indicatorVotes(getCandles(symbol, tf).filter(c => c.t + ms <= now && c.confirm !== 0), 30);
    if (votes) frames[tf] = direction(votes);
  }
  const d = Object.values(frames);
  const long = d.filter(x => x === 'LONG').length, short = d.filter(x => x === 'SHORT').length;
  const side = long >= 3 && !short ? 'LONG' : short >= 3 && !long ? 'SHORT' : 'WAIT';
  return { side, frames, agree: Math.max(long, short) };
}

const usd = x => (x >= 0 ? '+' : '−') + '$' + Math.abs(x).toFixed(2);
const name = s => s.replace('-USDT-SWAP', '');
const sleep = ms => new Promise(r => setTimeout(r, ms));

export function createFlash({ getPrice, send, signalOf, stake = 10, holdMs = 5000, payout = 0.8, account = 1000, everyMin = 5, delayMs = 30000, staggerMs = 200, onChange = () => {} }) {
  const empty = () => ({ count: 0, wins: 0, losses: 0, ties: 0, total: 0 });
  let stats = empty(), history = [], signals = {}, last = null, busy = false, generation = 0;

  async function trade(symbol, side) {
    const entry = await getPrice(symbol);
    if (!(entry > 0)) return null;
    await sleep(holdMs);
    const exit = await getPrice(symbol);
    if (!(exit > 0)) return null;
    const move = (side === 'LONG' ? 1 : -1) * (exit / entry - 1);
    return { symbol, side, entry, exit, pnl: +binaryPnl(move, stake, payout).toFixed(2), t: Date.now() };
  }

  // Siqnal dəyişəndə coin üçün bildiriş
  function changes(symbols, now) {
    const lines = [];
    for (const s of symbols) {
      const x = signalOf(s, now);
      if (!Object.keys(x.frames).length) continue;
      if (x.side !== (signals[s]?.side || 'WAIT') && x.side !== 'WAIT')
        lines.push(`${x.side === 'LONG' ? '🟢' : '🔴'} <b>${name(s)}</b> ${x.side} · ` + Object.entries(x.frames).map(([tf, d]) => `${BIG_LABEL[tf]} ${d === 'LONG' ? '↑' : d === 'SHORT' ? '↓' : '–'}`).join(' '));
      signals[s] = x;
    }
    return lines;
  }

  async function run(symbols, now = Date.now()) {
    if (busy) return;
    const bucket = Math.floor((now - delayMs) / (everyMin * 60000));
    if (bucket === last) return;
    busy = true;
    const gen = generation;
    try {
      const changed = changes(symbols, now);
      if (!Object.keys(signals).length) return; // şamlar hələ yüklənməyib
      last = bucket;
      if (changed.length) await send('📶 <b>BÖYÜK SİQNAL</b> (1 saat · 4 saat · 1 gün · 1 həftə)\n' + changed.join('\n'));
      const jobs = [];
      for (const s of symbols) {
        const side = signals[s]?.side;
        if (!side || side === 'WAIT') continue;
        jobs.push(trade(s, side).catch(() => null));
        await sleep(staggerMs); // OKX sürət limiti
      }
      const done = (await Promise.all(jobs)).filter(Boolean);
      if (!done.length || gen !== generation) return;
      for (const t of done) {
        stats.count++;
        if (t.pnl > 0) stats.wins++; else if (t.pnl < 0) stats.losses++; else stats.ties++;
        stats.total += t.pnl;
        history.unshift(t);
      }
      history = history.slice(0, 300);
      onChange();
      const sum = done.reduce((a, t) => a + t.pnl, 0);
      await send(`⚡ <b>İKİLİ 5 saniyə · $${stake}</b> (virtual)\n` +
        done.map(t => `${t.pnl > 0 ? '✅' : t.pnl < 0 ? '❌' : '➖'} ${name(t.symbol)} ${t.side === 'LONG' ? 'CALL' : 'PUT'} ${usd(t.pnl)}`).join('\n') +
        `\nBu dövr: <b>${usd(sum)}</b> · Balans: <b>$${(account + stats.total).toFixed(2)}</b>`);
    } finally { busy = false; }
  }

  const summary = () => `⚡ <b>İKİLİ 5 saniyə</b>: ${stats.count} · ✅ ${stats.wins} ❌ ${stats.losses} ➖ ${stats.ties} · ${usd(stats.total)}`;
  const data = () => ({ stake, holdSec: holdMs / 1000, payout, account, everyMin, balance: account + stats.total, stats, history: history.slice(0, 30), signals });
  const dump = () => ({ stats, history, signals });
  const restore = d => { if (!d?.stats) return; stats = { ...empty(), ...d.stats }; history = d.history || []; signals = d.signals || {}; };
  const reset = () => { generation++; stats = empty(); history = []; signals = {}; last = null; onChange(); };
  return { run, summary, data, dump, restore, reset };
}
