// Vaxtlı testlərin analizi: bağlanmış 30 dəqiqəlik şam + indikator səsləri.
import { analyze } from './engine.js';
import { indicatorVotes } from './indicators.js';
import { BIG_TF } from './bigsignal.js';

// Bağlanmış 30 dəqiqəlik şamın analizi + indikator səsləri
export function frame30(getCandles, symbol, now = Date.now()) {
  const c = getCandles(symbol, '30m').filter(x => x.t + BIG_TF['30m'] <= now && x.confirm !== 0), a = analyze(c);
  return a && { ...a, votes: indicatorVotes(c) };
}
