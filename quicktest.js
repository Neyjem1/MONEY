// Vaxtlı test rejimi (5 dəq / 15 dəq / 1 saat / 4 saat) — YALNIZ VİRTUAL PUL. Birjaya heç bir order göndərmir.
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

export function createQuickTest({ getPrice, send, margin = 100, levs = [3, 5], holds = HOLDS, fee = 0.0005, slip = 0.0003, payout = 0.8, stake = 100, gapMs = 1100, lateMs = 60000, onChange = () => {} }) {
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
  let queue = Promise.resolve();
  const say = text => {
    queue = queue.then(() => send(text)).catch(() => {}).then(() => new Promise(r => setTimeout(r, gapMs)));
  };

  function schedule(key, delay) {
    setTimeout(() => close(key), Math.max(0, delay));
  }

  // Hər müddət üçün ayrıca test açır; həmin müddətdə artıq açıq olan coin ötürülür
  async function start(symbol, side, analysis = null) {
    const free = holds.filter(m => !open.has(`${symbol}|${m}`));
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
      const filtered = passesFilter(analysis, side, m, 2 * (fee + slip));
      open.set(key, { symbol, side, min: m, entry, t: now, closeAt: now + m * 60000, filtered });
      schedule(key, m * 60000);
      say(`🧪 <b>AÇILDI · ${holdLabel(m)}</b>${filtered ? ' ⭐ Filtrli' : ''}\nVİRTUAL ${side}  ${symbol}\nGiriş: <code>${entry}</code>\n$${margin} marja · ${levs.map(l => l + 'x').join(' və ')}`);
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
      if (attempt < 5) return void setTimeout(() => close(key, attempt + 1), 10000);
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
    if (p.filtered) bump(`filtr|${p.min}`, sum, pnls);
    const bin = +binaryPnl(move, stake, payout).toFixed(2);
    bumpBin(`ikili|${p.min}`, bin);
    if (p.filtered) bumpBin(`ikiliF|${p.min}`, bin);
    history.unshift({ bin, filtered: !!p.filtered, symbol: p.symbol, side: p.side, min: p.min, entry: p.entry, exit, move: +(move * 100).toFixed(3), pnl: pnls, t: Date.now() });
    history = history.slice(0, 2000);
    onChange();
    say(`🏁 <b>BAĞLANDI · ${holdLabel(p.min)}</b>${p.filtered ? ' ⭐' : ''}\n${p.symbol} ${p.side}\n${p.entry} → ${exit}  (${(move * 100).toFixed(2)}%)\n${lines.join('\n')}\n🎯 İkili ${p.side === 'LONG' ? 'CALL' : 'PUT'}:  <b>${usd(bin)}</b>\n\n${line(p.min)}`);
  }

  function line(m) {
    const s = stats[m];
    return `📒 <b>${holdLabel(m)}</b>: ${s.count} test · ✅ ${s.wins} ❌ ${s.losses}\n` + levs.map(l => `${l}x ${usd(s.total[l])}`).join('  ·  ');
  }

  const short = (name, s) => s ? `${name}: ${s.count} test · ✅ ${s.wins} ❌ ${s.losses} · ` + levs.map(l => `${l}x ${usd(s.total[l])}`).join(' · ') : `${name}: hələ yoxdur`;
  const binLine = (name, s) => s ? `${name}: ${s.count} test · ✅ ${s.wins} ❌ ${s.losses} · ${usd(s.total)}` : `${name}: hələ yoxdur`;
  const summary = () => holds.map(m => [line(m), short('⭐ Filtrli', extra[`filtr|${m}`]), short('LONG', extra[`LONG|${m}`]), short('SHORT', extra[`SHORT|${m}`]), binLine('🎯 İkili', extra[`ikili|${m}`]), binLine('🎯 İkili ⭐', extra[`ikiliF|${m}`])].join('\n')).join('\n\n');

  const dump = () => ({ stats, extra, history, open: [...open.values()].filter(p => p.entry) });

  function restore(d) {
    if (!d || !Array.isArray(d.history)) return;
    history = d.history.map(h => ({ ...h, min: h.min || 5 }));
    Object.assign(extra, d.extra || {});
    for (const m of holds) {
      const s = d.stats?.[m];
      if (s) stats[m] = { ...empty(), ...s };
    }
    if (!d.stats && d.total) { // köhnə format: yalnız 5 dəqiqəlik hesab
      const sum = h => levs.reduce((a, l) => a + (h.pnl[l] || 0), 0);
      const wins = history.filter(h => sum(h) > 0).length;
      stats[5] = { count: d.count || history.length, wins, losses: history.length - wins, total: { ...empty().total, ...d.total } };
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
    margin, levs, payout, stake,
    holds: holds.map(m => ({ min: m, label: holdLabel(m), ...stats[m] })),
    open: [...open.values()],
    extra,
    history
  });

  return { start, summary, dump, restore, data };
}
