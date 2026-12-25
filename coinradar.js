// Coin analizi (Radar, siqnallar, Treyder, vaxtlı testlər üçün EYNİ): 30m · 1H · 4H · 1W + bütün indikatorlar.
import { analyze, buildLevels, clamp } from './engine.js';
import { indicatorVotes, voteCheck } from './indicators.js';
import { BIG_TF, direction, bigSignal } from './bigsignal.js';
import { decide } from './quicktest.js';

const LABEL = { '30m': '30m', '1H': '1H', '4H': '4H', '1W': '7g' };
const NAME = { '30m': '30 dəqiqəlik şam', '1H': '1 saatlıq şam', '4H': '4 saatlıq şam', '1W': '7 günlük (həftəlik) şam' };

// Bağlanmış 30 dəqiqəlik şamın analizi + indikator səsləri
export function frame30(getCandles, symbol, now = Date.now()) {
  const c = getCandles(symbol, '30m').filter(x => x.t + BIG_TF['30m'] <= now && x.confirm !== 0), a = analyze(c);
  return a && { ...a, votes: indicatorVotes(c) };
}

export function coinAnalysis(getCandles, symbol, { levels = null, now = Date.now() } = {}) {
  const main = frame30(getCandles, symbol, now);
  if (!main) return null;
  const big = bigSignal(getCandles, symbol, now);
  const ups = {}, timeframes = {};
  for (const [tf, ms] of Object.entries(BIG_TF)) {
    const c = getCandles(symbol, tf).filter(x => x.t + ms <= now && x.confirm !== 0);
    const votes = indicatorVotes(c, 30);
    if (!votes) continue;
    const all = Object.values(votes).flatMap(g => Object.values(g)).filter(x => x !== 0);
    ups[tf] = all.length ? all.filter(x => x > 0).length / all.length : 0.5;
    const a = analyze(c);
    timeframes[tf] = a
      ? { signal: a.signal, score: a.score, trend: a.trend, momentum: a.momentum, flow: a.flow, adx: +a.adx.toFixed(1), rsi: +a.rsi.toFixed(1), stretched: a.stretched }
      : { signal: direction(votes), score: Math.round((ups[tf] - 0.5) * 200), trend: 0, momentum: 0, flow: 0, adx: 0, rsi: 0, stretched: false };
  }
  const list = Object.values(ups), up = list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0.5;
  const side = big.side !== 'WAIT' ? big.side : up > 0.55 ? 'LONG' : up < 0.45 ? 'SHORT' : null;
  const d = side === 'LONG' ? 1 : side === 'SHORT' ? -1 : 0;
  const share = v => (d === 1 ? v : 1 - v);
  let score = Math.round(clamp(100 * (d ? share(up) : 0.45), 0, 100));
  const layers = Object.keys(BIG_TF).map(tf => {
    const dir = big.frames[tf];
    const v = !d || !dir || dir === 'WAIT' ? 0 : dir === side ? 1 : -1;
    return { k: tf, l: NAME[tf], s: LABEL[tf], w: 25, v };
  });
  const vote = d && main.votes ? voteCheck(main.votes, side) : null;
  const gates = [
    { k: 'big', l: 'Ən azı 3 zaman eyni tərəfdə, əks tərəfdə yoxdur', ok: big.side !== 'WAIT' },
    { k: 'votes', l: '30 dəq indikatorları təsdiqləyir (65%+)', ok: !!vote?.ok },
    { k: 'regime', l: 'Bazar yan deyil (30 dəq ADX)', ok: main.regime !== 'range' },
    { k: 'stretch', l: 'Qiymət həddindən artıq uzanmayıb', ok: !!d && main.ext !== d },
    { k: 'spike', l: 'Qeyri-adi sıçrayış yoxdur', ok: !main.spike }
  ];
  const fire = !!decide(main, big.side, levels);
  const failed = gates.filter(g => !g.ok).map(g => g.l);
  const watch = !!d && !fire && score >= 55 && failed.length <= 2;
  const out = {
    price: main.price, signal: fire ? big.side : 'WAIT', confidence: score,
    grade: fire ? (score >= 85 ? 'A+' : score >= 75 ? 'A' : 'B') : watch ? 'RADAR' : '—', watch, dir: side,
    atr: main.atr, atrPct: main.atrPct, rsi: main.rsi, adx: main.adx, regime: main.regime,
    radar: { score, layers, gates, aligned: layers.filter(x => x.v === 1).length, total: layers.length, failed },
    timeframes
  };
  const lv = d && (fire || watch) ? buildLevels(getCandles(symbol, '30m'), side) : null;
  if (lv) Object.assign(out, { sl: lv.sl, tp1: lv.tp1, tp2: lv.tp2, tp3: lv.tp3, rr: lv.rr, slPct: lv.slPct });
  return out;
}
