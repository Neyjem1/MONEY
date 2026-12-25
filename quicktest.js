// Vaxtlı test rejimi (5 dəq / 15 dəq / 1 saat / 4 saat) — YALNIZ VİRTUAL PUL. Birjaya heç bir order göndərmir.
import { voteCheck } from './indicators.js';

export const HOLDS = [5, 15, 60, 240];
export const holdLabel = m => (m < 60 ? `${m} dəq` : `${m / 60} saat`);

// Ötən (bağlanmış) günlük şam və ötən təqvim ayının bağlanışı. OKX-un günlük şamı UTC+8 ilə açılır.
export function prevLevels(daily, now = Date.now()) {
  const month = t => new Date(t + 8 * 3600000).toISOString().slice(0, 7);
  const closed = (daily || []).filter(c => c.t + 86400000 <= now);
  const day = closed.at(-1);
  const prevMonth = [...closed].reverse().find(c => month(c.t) < month(now));
  if (!day || !prevMonth) return null;
  return { dayClose: day.c, dayHigh: day.h, dayLow: day.l, monthClose: prevMonth.c };
}

// İkili opsion (virtual): istiqamət düz çıxsa stavka × ödəniş, səhv çıxsa bütün stavka itir
export const binaryPnl = (move, stake, payout) => (move > 0 ? stake * payout : move < 0 ? -stake : 0);

// Filtr: hər müddət üçün iki zaman dilimi eyni istiqaməti göstərməli və gözlənilən hərəkət komissiyadan 3 dəfə böyük olmalıdır
const FRAMES = { 5: ['5m', '15m'], 15: ['15m', '1H'], 60: ['1H', '4H'], 240: ['4H', '1D'] };
export function passesFilter(r, side, min, cost = 0.0016) {
  if (!r?.timeframes || !FRAMES[min]) return false;
  const d = side === 'LONG' ? 1 : -1;
  const agrees = tf => {
    if (tf === '1D') return r.macroTrend === d;
    const x = r.timeframes[tf];
    if (!x) return false;
    return x.signal === side || (x.signal === 'WAIT' && x.trend * d > 0.15);
  };
  // ötən gün və ötən ay: LONG hər ikisinin bağlanışından yuxarı, SHORT aşağı; dünənki zirvə/dibə 0.3%-dən yaxın olmamalı
  const k = r.levels;
  if (!k || !(r.price > 0)) return false;
  if ((r.price - k.dayClose) * d <= 0 || (r.price - k.monthClose) * d <= 0) return false;
  if ([k.dayHigh, k.dayLow].some(x => Math.abs(r.price - x) / r.price < 0.003)) return false;
  // 15 dəqiqəlik ATR (%) əsasında həmin müddətdə gözlənilən hərəkət
  const expected = (r.atrPct / 100) * Math.sqrt(min / 15);
  return FRAMES[min].every(agrees) && expected >= 3 * cost;
}

// Hər müddətin AYRI analizi: [öz şamı, təsdiq edən böyük şam]
export const PLAN = { 5: ['5m', '15m'], 15: ['15m', '1H'], 60: ['1H', '4H'], 240: ['4H', '1D'] };

// main/higher — engine.js analyze() nəticəsi (yalnız bağlanmış şamlardan)
export function decide(main, higher, min, levels = null, price = 0, cost = 0.0016, big = 'WAIT') {
  if (!main || !higher || !['LONG', 'SHORT'].includes(main.signal)) return null;
  const side = main.signal, d = side === 'LONG' ? 1 : -1;
  if (big !== 'WAIT' && big !== side) return null; // böyük siqnalın (1H·4H·1D·1W) əksinə açılmır
  // uzanmış qiymət (zirvədə LONG / dibdə SHORT), yan bazar və kəskin sıçrayışda açılmır
  if (main.stretched || main.spike || main.regime === 'range') return null;
  const vote = main.votes ? voteCheck(main.votes, side) : null;
  if (vote && !vote.ok) return null;
  if (!(higher.signal === side || (higher.signal === 'WAIT' && higher.trend * d > 0.15))) return null;
  // güclü (⭐): gözlənilən hərəkət komissiyadan 3 dəfə böyük + ötən gün/ay səviyyələri uyğun
  const k = levels, p = price || main.price;
  const strong = !!k && main.atrPct / 100 >= 3 * cost &&
    (p - k.dayClose) * d > 0 && (p - k.monthClose) * d > 0 &&
    [k.dayHigh, k.dayLow].every(x => Math.abs(p - x) / p >= 0.003);
  return { side, score: Math.abs(main.score) + (vote ? vote.share * 100 : 0), strong, frames: PLAN[min] };
}

// Hər yeni şamda bir dəfə: bütün coinləri analiz edib uyğun olanların hamısını açır (güclülər birinci)
export function createPlanner({ analyzeFrame, levelsOf, start, holds = HOLDS, top = Infinity, delayMs = 20000, cost = 0.0016, bigOf = () => 'WAIT', onError = () => {} }) {
  let last = {}; // dəqiqə -> analiz edilmiş son şam
  let busy = false;
  async function run(symbols, now = Date.now()) {
    if (busy) return;
    busy = true;
    try {
      for (const min of holds) {
        const bucket = Math.floor((now - delayMs) / (min * 60000));
        if (last[min] === bucket) continue;
        const found = [];
        let ready = 0;
        for (const symbol of symbols) {
          try {
            const [a, b] = PLAN[min];
            const main = analyzeFrame(symbol, a, now), higher = analyzeFrame(symbol, b, now);
            if (main && higher) ready++;
            const x = decide(main, higher, min, levelsOf(symbol), main?.price, cost, bigOf(symbol, now));
            if (x) found.push({ symbol, ...x });
          } catch (e) { onError(e); }
        }
        if (!ready) continue; // şamlar hələ yüklənməyib
        last[min] = bucket;
        found.sort((x, y) => y.strong - x.strong || y.score - x.score);
        let opened = 0;
        for (const x of found) {
          if (opened >= top) break;
          if (await start(x.symbol, x.side, min, x.strong)) opened++;
        }
      }
    } finally { busy = false; }
  }
  const dump = () => last;
  const restore = d => { if (d) last = { ...d }; };
  const reset = () => { last = {}; };
  return { run, dump, restore, reset };
}

export function createQuickTest({ getPrice, send, margin = 100, levs = [3, 5], holds = HOLDS, fee = 0.0005, slip = 0.0003, payout = 0.8, stake = 100, account = 1000, gapMs = 1100, lateMs = 60000, onChange = () => {} }) {
  const open = new Map(); // "simvol|dəqiqə" -> açıq test
  const empty = () => ({ count: 0, wins: 0, losses: 0, total: Object.fromEntries(levs.map(l => [l, 0])) });
  const stats = Object.fromEntries(holds.map(m => [m, empty()])); // hər müddətin ayrıca skoru
  let history = []; // bağlanmış testlər, ən yenisi birinci
  const extra = {}; // "filtr|5", "LONG|15" kimi əlavə skorlar
  const bump = (key, sum, pnls) => {
    const s = (extra[key] ||= empty());
    s.count++;
    if (sum > 0) s.wins++; else s.losses++;
    for (const l of levs) s.total[l] += pnls[l];
  };
  const bumpBin = (key, pnl) => {
    const s = (extra[key] ||= { count: 0, wins: 0, losses: 0, total: 0 });
    s.count++;
    if (pnl > 0) s.wins++; else if (pnl < 0) s.losses++;
    s.total += pnl;
  };
  const usd = x => (x >= 0 ? '+' : '−') + '$' + Math.abs(x).toFixed(2);

  // Telegram limitinə düşməmək üçün mesajlar növbə ilə gedir
  let queue = Promise.resolve(), buffer = [], waiting = false;
  // yaxın vaxtda gələn mesajlar birləşdirilir (Telegram limiti 4096 simvoldur)
  const flush = async () => {
    await new Promise(r => setTimeout(r, gapMs));
    let text = buffer.shift();
    while (buffer.length && text.length + buffer[0].length + 2 <= 3800) text += '\n\n' + buffer.shift();
    await Promise.resolve(send(text)).catch(() => {});
    if (buffer.length) return flush();
    waiting = false;
  };
  const say = text => {
    buffer.push(text);
    if (!waiting) { waiting = true; queue = queue.then(flush); }
  };

  const timers = new Map();
  function schedule(key, delay) {
    clearTimeout(timers.get(key));
    timers.set(key, setTimeout(() => close(key), Math.max(0, delay)));
  }

  // bütün skorları və açıq testləri silib 0-dan başlayır
  function reset() {
    for (const t of timers.values()) clearTimeout(t);
    timers.clear();
    open.clear();
    history = [];
    for (const m of holds) stats[m] = empty();
    for (const k of Object.keys(extra)) delete extra[k];
    onChange();
  }

  // Hər müddət üçün ayrıca test açır; həmin müddətdə artıq açıq olan coin ötürülür
  const balance = (m, l) => account + (extra[`acc|${m}`]?.total[l] || 0);
  const hasMargin = m => {
    const used = [...open.values()].filter(p => p.min === m && p.acc).length;
    return used < Math.floor(Math.max(0, Math.min(...levs.map(l => balance(m, l)))) / margin);
  };

  async function start(symbol, side, min = null, strong = false) {
    const free = holds.filter(m => (min == null || m === min) && !open.has(`${symbol}|${m}`));
    if (!free.length) return false;
    for (const m of free) open.set(`${symbol}|${m}`, { symbol, side, min: m }); // yeri tut
    let entry = null, err = 'qiymət alınmadı';
    try { entry = await getPrice(symbol); } catch (e) { err = e.message; }
    if (!(entry > 0)) {
      for (const m of free) open.delete(`${symbol}|${m}`);
      say(`⚠️ Test açılmadı (${symbol}): ${err}`);
      return false;
    }
    const now = Date.now();
    for (const m of free) {
      const key = `${symbol}|${m}`;
      const filtered = strong;
      const acc = hasMargin(m);
      open.set(key, { symbol, side, min: m, entry, t: now, closeAt: now + m * 60000, filtered, acc });
      schedule(key, m * 60000);
      say(`🧪 <b>AÇILDI · ${holdLabel(m)}</b>${filtered ? ' ⭐' : ''}\n${side} ${symbol} · <code>${entry}</code> · $${margin} · ${levs.map(l => l + 'x').join('/')}`);
    }
    onChange();
    return true;
  }

  async function close(key, attempt = 1) {
    const p = open.get(key);
    if (!p) return;
    let exit = null;
    try { exit = await getPrice(p.symbol); } catch (e) { /* təkrar yoxlanacaq */ }
    if (!(exit > 0)) {
      if (attempt < 5) return void timers.set(key, setTimeout(() => close(key, attempt + 1), 10000));
      open.delete(key);
      onChange();
      return say(`⚠️ ${p.symbol} (${holdLabel(p.min)}): bağlanış qiyməti alınmadı, hesaba daxil edilmədi.`);
    }
    open.delete(key);
    const move = (p.side === 'LONG' ? 1 : -1) * (exit / p.entry - 1);
    const s = stats[p.min];
    const pnls = {};
    let sum = 0;
    s.count++;
    const lines = levs.map(l => {
      const pnl = Math.max(-margin, margin * l * (move - 2 * (fee + slip)));
      s.total[l] += pnl;
      sum += pnl;
      pnls[l] = +pnl.toFixed(2);
      return `${l}x:  <b>${usd(pnl)}</b>`;
    });
    if (sum > 0) s.wins++; else s.losses++;
    bump(`${p.side}|${p.min}`, sum, pnls);
    if (p.acc) bump(`acc|${p.min}`, sum, pnls);
    if (p.filtered) bump(`filtr|${p.min}`, sum, pnls);
    const bin = +binaryPnl(move, stake, payout).toFixed(2);
    bumpBin(`ikili|${p.min}`, bin);
    if (p.filtered) bumpBin(`ikiliF|${p.min}`, bin);
    history.unshift({ bin, filtered: !!p.filtered, symbol: p.symbol, side: p.side, min: p.min, entry: p.entry, exit, move: +(move * 100).toFixed(3), pnl: pnls, t: Date.now() });
    history = history.slice(0, 2000);
    onChange();
    say(`🏁 <b>BAĞLANDI · ${holdLabel(p.min)}</b>${p.filtered ? ' ⭐' : ''}\n${p.side} ${p.symbol}  (${(move * 100).toFixed(2)}%)\n${lines.join(' · ')} · 🎯 ${p.side === 'LONG' ? 'CALL' : 'PUT'} <b>${usd(bin)}</b>`);
  }

  function line(m) {
    const s = stats[m];
    return `📒 <b>${holdLabel(m)}</b>: ${s.count} test · ✅ ${s.wins} ❌ ${s.losses}\n` + levs.map(l => `${l}x ${usd(s.total[l])}`).join('  ·  ');
  }

  const short = (name, s) => s ? `${name}: ${s.count} test · ✅ ${s.wins} ❌ ${s.losses} · ` + levs.map(l => `${l}x ${usd(s.total[l])}`).join(' · ') : `${name}: hələ yoxdur`;
  const binLine = (name, s) => s ? `${name}: ${s.count} test · ✅ ${s.wins} ❌ ${s.losses} · ${usd(s.total)}` : `${name}: hələ yoxdur`;
  const accLine = m => `💼 <b>$${account} balans</b>: ` + levs.map(l => `${l}x $${balance(m, l).toFixed(2)}`).join(' · ') + ` (${extra[`acc|${m}`]?.count || 0} əməliyyat)`;
  const summary = () => holds.map(m => [line(m), accLine(m), short('⭐ Filtrli', extra[`filtr|${m}`]), short('LONG', extra[`LONG|${m}`]), short('SHORT', extra[`SHORT|${m}`]), binLine('🎯 İkili', extra[`ikili|${m}`]), binLine('🎯 İkili ⭐', extra[`ikiliF|${m}`])].join('\n')).join('\n\n');

  const dump = () => ({ v: 2, stats, extra, history, open: [...open.values()].filter(p => p.entry) });

  function restore(d) {
    if (!d || d.v !== 2 || !Array.isArray(d.history)) return; // köhnə sistemin skorları götürülmür: 0-dan
    history = d.history.map(h => ({ ...h, min: h.min || 5 }));
    Object.assign(extra, d.extra || {});
    for (const m of holds) {
      const s = d.stats?.[m];
      if (s) stats[m] = { ...empty(), ...s };
    }
    for (const p of d.open || []) {
      const key = `${p.symbol}|${p.min}`;
      if (!holds.includes(p.min) || open.has(key)) continue;
      if (Date.now() - p.closeAt > lateMs) { // vaxtında bağlana bilməyib: yanlış qiymətlə hesablamırıq
        say(`⚠️ ${p.symbol} (${holdLabel(p.min)}): server sönülü olduğu üçün hesaba daxil edilmədi.`);
        continue;
      }
      open.set(key, p);
      schedule(key, p.closeAt - Date.now());
    }
  }

  const data = () => ({
    margin, levs, payout, stake, account,
    holds: holds.map(m => ({ min: m, label: holdLabel(m), ...stats[m] })),
    open: [...open.values()],
    extra,
    history
  });

  return { start, reset, summary, dump, restore, data };
}
