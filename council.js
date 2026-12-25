// "10 treyder şurası": radar siqnalı yalnız 10 müstəqil yoxlamadan ən azı 7-si razı olanda göndərilir.
// Yalnız süzgəcdir: yeni siqnal yaratmır. Data çatmırsa, həmin treyder "hə" demir.
import { ema, rsi } from './engine.js';

const last = a => a[a.length - 1];
export function councilVote(getCandles, symbol, side, price, levels, now = Date.now()) {
  const d = side === 'LONG' ? 1 : -1;
  const closed = (tf, ms) => getCandles(symbol, tf).filter(c => c.t + ms <= now && c.confirm !== 0);
  const w = closed('1W', 6048e5), day = closed('1D', 864e5), h4 = closed('4H', 144e5), h1 = closed('1H', 36e5), m30 = closed('30m', 18e5);
  const above = (c, n) => c.length >= n && (last(c).c - ema(c.map(x => x.c), n)) * d > 0;
  const cross = c => { if (c.length < 50) return false; const v = c.map(x => x.c); return (ema(v, 20) - ema(v, 50)) * d > 0; };
  const beyond = ref => Number.isFinite(ref) && (price - ref) * d > 0;
  const r = h1.length > 20 ? rsi(h1.map(x => x.c), 14) : NaN;
  const vol = m30.length > 20 ? last(m30).v / (m30.slice(-21, -1).reduce((s, x) => s + x.v, 0) / 20) : 0;
  const votes = [
    ['Həftəlik trend', above(w, 20)],
    ['Günlük trend', above(day, 50)],
    ['4 saatlıq trend', cross(h4)],
    ['1 saatlıq trend', cross(h1)],
    ['30 dəq hərəkət', m30.length > 6 && (last(m30).c - m30[m30.length - 7].c) * d > 0],
    ['Dünənə görə', beyond(levels?.dayClose)],
    ['1 həftə əvvələ görə', beyond(day[day.length - 7]?.c)],
    ['1 ay əvvələ görə', beyond(levels?.monthClose)],
    ['RSI həddi aşmayıb', Number.isFinite(r) && (d === 1 ? r < 70 : r > 30)],
    ['Həcm zəif deyil', vol >= 1]
  ];
  return { yes: votes.filter(v => v[1]).length, total: votes.length, no: votes.filter(v => !v[1]).map(v => v[0]) };
}
