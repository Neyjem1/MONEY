// İkili radar: Deriv-in açıq (tokensiz) qiymət bağlantısı ilə 30m · 1H · 4H · 1W analizi.
import { fetchCandles } from './binary.js';
import { derivAnalysis, weekly, DERIV_SYMBOLS } from './derivdemo.js';

const NAMES = {
  '1HZ10V': 'V10', '1HZ25V': 'V25', '1HZ50V': 'V50', '1HZ75V': 'V75', '1HZ100V': 'V100',
  frxEURUSD: 'EUR/USD', frxGBPUSD: 'GBP/USD', frxUSDJPY: 'USD/JPY', frxUSDCAD: 'USD/CAD', frxAUDUSD: 'AUD/USD',
  frxXAUUSD: 'Qızıl', cryBTCUSD: 'BTC', cryETHUSD: 'ETH'
};

export function createBinaryRadar({ load = fetchCandles, ttlMs = 60000 } = {}) {
  let cache = null, pending = null;
  async function scan() {
    const list = [];
    for (const [symbol, name] of Object.entries(NAMES)) {
      try {
        const [m30, h1, h4, d1] = [await load(symbol, '30m'), await load(symbol, '1h'), await load(symbol, '4h'), await load(symbol, '1d')];
        const x = derivAnalysis({ '30m': m30, '1H': h1, '4H': h4, '1W': weekly(d1) });
        if (!Object.keys(x.frames).length) continue;
        const stale = !h1.length || Date.now() - h1.at(-1).t > 3 * 36e5; // bazar bağlıdır
        list.push({ symbol, name, traded: DERIV_SYMBOLS.includes(symbol), stale, ...x, side: stale ? 'WAIT' : x.side });
      } catch { /* bu simvol alınmadı */ }
    }
    list.sort((a, b) => (b.side !== 'WAIT') - (a.side !== 'WAIT') || b.score - a.score);
    return { time: Date.now(), list };
  }
  return async function get() {
    if (cache && Date.now() - cache.time < ttlMs) return cache;
    pending ||= scan().then(r => { if (r.list.length) cache = r; return r; }).finally(() => { pending = null; });
    return pending;
  };
}
