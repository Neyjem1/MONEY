// Treyder rejimi — YALNIZ VİRTUAL PUL. Birjaya heç bir order göndərmir.
// Qaydalar: 1% risk · stop + 2R hədəf · ən çox maxOpen mövqe (gündəlik limit yoxdur)
export function createTrader({ send, start = 294.12, margin = 10, maxOpen = 3, fee = 0.0005, slip = 0.0003, expireH = 24, onChange = () => {} }) {
  let equity = start;
  let open = [];
  let history = []; // ən yenisi birinci
  let stats = { count: 0, wins: 0, losses: 0 };
  const usd = x => (x >= 0 ? '+' : '−') + '$' + Math.abs(x).toFixed(2);
  const day = t => new Date(t + 4 * 3600000).toISOString().slice(0, 10); // Bakı günü
  let today = { date: '', pnl: 0, stops: 0 };
  const roll = now => {
    if (today.date !== day(now)) today = { date: day(now), pnl: 0, stops: 0 };
  };

  function tryOpen(symbol, r, now = Date.now()) {
    roll(now);
    const side = r?.signal, entry = r?.price, sl = r?.sl, tp = r?.tp2;
    if (!['LONG', 'SHORT'].includes(side) || !(entry > 0) || !(sl > 0) || !(tp > 0) || entry === sl) return false;
    if (open.length >= maxOpen || open.some(p => p.symbol === symbol)) return false;
    const cost = 2 * (fee + slip);
    // hər açılış sabit $10 (1x); boş balans yetmirsə açılmır
    if (equity - open.reduce((s, p) => s + p.qty * p.entry, 0) < margin - 1e-6) return false;
    const qty = margin / entry;
    if (!(qty > 0)) return false;
    open.push({ symbol, side, entry, sl, tp, qty, t: now });
    onChange();
    send(`🎓 <b>TREYDER · AÇILDI</b>\n${side}  ${symbol}\nGiriş: <code>${entry}</code>\nStop: <code>${+sl.toPrecision(6)}</code>\nHədəf: <code>${+tp.toPrecision(6)}</code>\nMaks. itki ≈ $${(qty * (Math.abs(entry - sl) + entry * cost)).toFixed(2)}`);
    return true;
  }

  function finish(p, exit, reason, now) {
    roll(now);
    const d = p.side === 'LONG' ? 1 : -1;
    const pnl = +(p.qty * ((exit - p.entry) * d - p.entry * 2 * (fee + slip))).toFixed(2);
    open = open.filter(x => x !== p);
    equity += pnl;
    today.pnl += pnl;
    if (reason === 'STOP') today.stops++;
    stats.count++;
    if (pnl > 0) stats.wins++; else stats.losses++;
    history.unshift({ symbol: p.symbol, side: p.side, entry: p.entry, exit, reason, pnl, t: now });
    history = history.slice(0, 500);
    onChange();
    send(`🎓 <b>TREYDER · ${reason}</b>\n${p.symbol} ${p.side}\n${p.entry} → ${+exit.toPrecision(8)}\nNəticə: <b>${usd(pnl)}</b>\n\n${summary()}`);
  }

  // 5 dəqiqəlik şamlarla stop/hədəf yoxlanışı (eyni şamda ikisi də dəyibsə: stop sayılır)
  function resolve(getCandles, now = Date.now()) {
    for (const p of [...open]) {
      const long = p.side === 'LONG';
      let done = null;
      const candles = getCandles(p.symbol, '5m');
      for (const k of candles) {
        if (k.t + 300000 <= p.t) continue;
        const partial = k.t < p.t;
        const hi = partial ? k.c : k.h, lo = partial ? k.c : k.l;
        if (long ? lo <= p.sl : hi >= p.sl) { done = [p.sl, 'STOP']; break; }
        if (long ? hi >= p.tp : lo <= p.tp) { done = [p.tp, 'HƏDƏF']; break; }
      }
      if (!done && now - p.t > expireH * 3600000 && candles.length) done = [candles.at(-1).c, 'VAXT BİTDİ'];
      if (done) finish(p, done[0], done[1], now);
    }
  }

  function closeNow(symbol, price, now = Date.now()) {
    const p = open.find(x => x.symbol === symbol);
    if (!p || !(price > 0)) return false;
    finish(p, price, 'ƏL İLƏ', now);
    return true;
  }

  // açıq mövqenin indiki nəticəsi: indi bağlansa, komissiya daxil (leveragesiz %)
  function live(p, price) {
    if (!(price > 0)) return p;
    const d = p.side === 'LONG' ? 1 : -1;
    const net = (price - p.entry) * d - p.entry * 2 * (fee + slip);
    return { ...p, price, pct: +(net / p.entry * 100).toFixed(2), pnl: +(p.qty * net).toFixed(2) };
  }

  function summary() {
    roll(Date.now());
    return `🎓 <b>Treyder hesabı</b>: $${equity.toFixed(2)} (${usd(equity - start)})\n${stats.count} əməliyyat · ✅ ${stats.wins} ❌ ${stats.losses} · açıq ${open.length}\nBu gün: ${usd(today.pnl)} · stop ${today.stops}`;
  }

  function reset() {
    equity = start; open = []; history = [];
    stats = { count: 0, wins: 0, losses: 0 };
    today = { date: '', pnl: 0, stops: 0 };
    onChange();
  }

  const dump = () => ({ start, equity, open, history, stats, today });
  function restore(d) {
    if (!d || !(d.equity >= 0)) return;
    equity = +(start + d.equity - (d.start ?? 1000)).toFixed(2);
    open = d.open || [];
    history = d.history || [];
    stats = d.stats || stats;
    today = d.today || today;
  }
  const data = () => { roll(Date.now()); return { start, equity: +equity.toFixed(2), gain: +history.reduce((s, t) => s + Math.max(0, t.pnl), 0).toFixed(2), loss: +history.reduce((s, t) => s + Math.min(0, t.pnl), 0).toFixed(2), open, history, stats, today }; };

  return { live, tryOpen, closeNow, resolve, reset, summary, dump, restore, data };
}
