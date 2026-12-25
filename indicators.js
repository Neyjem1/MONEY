// Test siqnalı üçün indikator səsverməsi: hər indikator +1 (yuxarı), -1 (aşağı) və ya 0 verir.
// Yalnız bağlanmış şamlar verilməlidir.
import { ema, rsi, atr, bollinger, stochastic, cci, mfi, obvTrend, structure, ichimoku, parabolicSar, pivotPoints, fibLevels, vwap, macdFull, sgn } from './engine.js';

const hi = s => Math.max(...s.map(x => x.h));
const lo = s => Math.min(...s.map(x => x.l));

function supertrend(c, p = 10, m = 3) {
  const s = c.slice(-120);
  const tr = s.map((x, i) => i ? Math.max(x.h - x.l, Math.abs(x.h - s[i - 1].c), Math.abs(x.l - s[i - 1].c)) : x.h - x.l);
  let a = tr.slice(0, p).reduce((z, x) => z + x, 0) / p, up = null, dn = null, dir = 1;
  for (let i = p; i < s.length; i++) {
    a = (a * (p - 1) + tr[i]) / p;
    const mid = (s[i].h + s[i].l) / 2, u = mid + m * a, d = mid - m * a, prev = s[i - 1].c;
    up = up == null || u < up || prev > up ? u : up;
    dn = dn == null || d > dn || prev < dn ? d : dn;
    if (s[i].c > up) dir = 1; else if (s[i].c < dn) dir = -1;
  }
  return dir;
}

function dmi(c, p = 14) {
  let plus = 0, minus = 0;
  for (let i = Math.max(1, c.length - p); i < c.length; i++) {
    const up = c[i].h - c[i - 1].h, down = c[i - 1].l - c[i].l;
    if (up > down && up > 0) plus += up;
    if (down > up && down > 0) minus += down;
  }
  return sgn(plus - minus);
}

function aroon(c, p = 25) {
  const s = c.slice(-p);
  return sgn(s.map(x => x.h).lastIndexOf(hi(s)) - s.map(x => x.l).lastIndexOf(lo(s)));
}

function stochRsi(close, p = 14) {
  const r = [];
  for (let i = close.length - p + 1; i <= close.length; i++) r.push(rsi(close.slice(0, i)));
  const max = Math.max(...r), min = Math.min(...r);
  return max === min ? 0 : sgn((r.at(-1) - min) / (max - min) - 0.5);
}

function cmf(c, p = 20) {
  let mv = 0, v = 0;
  for (const x of c.slice(-p)) {
    if (x.h > x.l) mv += ((x.c - x.l) - (x.h - x.c)) / (x.h - x.l) * x.v;
    v += x.v;
  }
  return v ? sgn(mv / v, 0.02) : 0;
}

export function indicatorVotes(c, min = 80) {
  if (!c || c.length < min || atr(c) == null) return null;
  const close = c.map(x => x.c), price = close.at(-1);
  const vs = (a, b) => (a == null || b == null ? 0 : sgn(a - b));
  const e9 = ema(close, 9), e21 = ema(close, 21), e50 = ema(close, 50);
  const psar = parabolicSar(c.slice(-150)), macd = macdFull(close), vw = vwap(c);
  const dc = c.slice(-20);
  return {
    trend: {
      'EMA 9/21': vs(e9, e21), 'EMA 21/50': vs(e21, e50), 'EMA 200': vs(price, ema(close, 200)),
      Ichimoku: ichimoku(c)?.score ?? 0, 'Parabolic SAR': psar ? (psar.uptrend ? 1 : -1) : 0,
      Supertrend: supertrend(c), 'DMI (ADX)': dmi(c), Aroon: aroon(c), Donchian: vs(price, (hi(dc) + lo(dc)) / 2)
    },
    momentum: {
      MACD: macd ? sgn(macd.hist) : 0, RSI: vs(rsi(close), 50), Stochastic: vs(stochastic(c), 50),
      'Stoch RSI': stochRsi(close), CCI: vs(cci(c), 0), ROC: vs(price, close.at(-11)), Struktur: structure(c)
    },
    volume: { VWAP: vs(price, vw), OBV: sgn(obvTrend(c, 14)), MFI: vs(mfi(c), 50), CMF: cmf(c) },
    levels: { Bollinger: vs(price, bollinger(close)?.mid), Pivot: vs(price, pivotPoints(c)?.pp), Fibonacci: vs(price, fibLevels(c).r500) }
  };
}

// Razılıq: trend, momentum və həcm qruplarının hər biri həmin tərəfdə olmalı, ümumi səsin ən azı 65%-i uyğun gəlməlidir
export function voteCheck(votes, side, min = 0.65) {
  const d = side === 'LONG' ? 1 : -1;
  let yes = 0, all = 0, groups = true;
  for (const [name, group] of Object.entries(votes)) {
    const v = Object.values(group);
    yes += v.filter(x => x === d).length;
    all += v.filter(x => x !== 0).length;
    // həcmi olmayan şamda bütün həcm səsləri 0 olur və qrup keçmir
    if (name !== 'levels' && v.reduce((a, b) => a + b, 0) * d <= 0) groups = false;
  }
  const share = all ? yes / all : 0;
  return { ok: groups && share >= min, share, yes, all };
}
