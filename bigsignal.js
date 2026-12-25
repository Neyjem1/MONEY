// Böyük siqnal (30m · 1H · 4H · 1W şamları, bütün indikatorlar). Coin testləri bunun əksinə açılmır.
import { indicatorVotes } from './indicators.js';

export const BIG_TF = { '30m': 18e5, '1H': 36e5, '4H': 144e5, '1W': 6048e5 };
const BIG_LABEL = { '30m': '30d', '1H': '1s', '4H': '4s', '1W': '7g' };

// Bir zaman diliminin istiqaməti: indikatorların 60%-i yuxarı → LONG, 60%-i aşağı → SHORT
export function direction(votes) {
  const v = Object.values(votes).flatMap(g => Object.values(g)).filter(x => x !== 0);
  if (!v.length) return 'WAIT';
  const up = v.filter(x => x > 0).length / v.length;
  return up >= 0.6 ? 'LONG' : up <= 0.4 ? 'SHORT' : 'WAIT';
}

// Ən azı 3 zaman dilimi eyni tərəfdə, heç biri əks tərəfdə olmamalıdır.
// Həftəlik tarixçəsi qısa olan coin (30 şamdan az) 30m/1H/4H üçlüyü ilə qiymətləndirilir.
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

// Coinin böyük siqnalı dəyişəndə Telegram-a bildiriş (hər everyMin dəqiqədən bir yoxlanır)
export function createBigNotifier({ send, signalOf, everyMin = 5, delayMs = 30000, onChange = () => {} }) {
  let signals = {}, last = null;
  async function run(symbols, now = Date.now()) {
    const bucket = Math.floor((now - delayMs) / (everyMin * 60000));
    if (bucket === last) return;
    const lines = [];
    let ready = false;
    for (const s of symbols) {
      const x = signalOf(s, now);
      if (!Object.keys(x.frames).length) continue;
      ready = true;
      if (x.side !== 'WAIT' && x.side !== (signals[s]?.side || 'WAIT'))
        lines.push(`${x.side === 'LONG' ? '🟢' : '🔴'} <b>${s.replace('-USDT-SWAP', '')}</b> ${x.side} · ` + Object.entries(x.frames).map(([tf, d]) => `${BIG_LABEL[tf]} ${d === 'LONG' ? '↑' : d === 'SHORT' ? '↓' : '–'}`).join(' '));
      signals[s] = x;
    }
    if (!ready) return; // şamlar hələ yüklənməyib
    last = bucket;
    onChange();
    if (lines.length) await send('📶 <b>BÖYÜK SİQNAL</b> (30 dəq · 1 saat · 4 saat · 7 gün)\n' + lines.join('\n'));
  }
  const dump = () => ({ signals });
  const restore = d => { if (d?.signals) signals = d.signals; };
  const reset = () => { signals = {}; last = null; };
  return { run, dump, restore, reset };
}
