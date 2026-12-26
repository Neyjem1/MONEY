// Əl ilə əməliyyat — YALNIZ VİRTUAL PUL. Birjaya heç bir order göndərmir.
// İstifadəçi coin, LONG/SHORT, məbləğ, leverage və stop seçir; hədəf = 2 × stop.
export function createManual({ send, start = 294.12, fixedMargin = 10, maxOpen = 10, maxLev = 5, fee = 0.0005, slip = 0.0003, onChange = () => {} }) {
  let equity = start, open = [], history = [], seq = 0;
  const cost = 2 * (fee + slip);
  const usd = x => (x >= 0 ? '+' : '−') + '$' + Math.abs(x).toFixed(2);
  const free = () => +(equity - open.reduce((s, p) => s + p.margin, 0)).toFixed(2);

  function add({ symbol, side, margin, lev, stopPct, price }, now = Date.now()) {
    margin = fixedMargin; lev = +lev; stopPct = +stopPct;
    if (!['LONG', 'SHORT'].includes(side)) throw new Error('LONG və ya SHORT seç');
    if (!(price > 0)) throw new Error('Qiymət alınmadı');
    if (!(margin >= 1)) throw new Error('Məbləğ ən azı $1 olmalıdır');
    if (!(lev >= 1 && lev <= maxLev)) throw new Error(`Leverage 1x–${maxLev}x olmalıdır`);
    if (!(stopPct >= 0.3 && stopPct <= 10)) throw new Error('Stop 0.3%–10% arasında olmalıdır');
    if (open.length >= maxOpen) throw new Error(`Ən çox ${maxOpen} açıq mövqe olar`);
    if (margin > free()) throw new Error(`Boş balans yetmir: $${free().toFixed(2)}`);
    const d = side === 'LONG' ? 1 : -1, dist = price * stopPct / 100;
    const p = { id: `${now}-${++seq}`, symbol, side, entry: price, sl: price - d * dist, tp: price + d * 2 * dist,
      margin, lev, qty: margin * lev / price, t: now };
    open.unshift(p);
    onChange();
    send(`✋ <b>ƏL İLƏ (virtual) · AÇILDI</b>\n${side}  ${symbol}\nGiriş: <code>${price}</code>\nStop: <code>${+p.sl.toPrecision(6)}</code>\nHədəf: <code>${+p.tp.toPrecision(6)}</code>\n$${margin} · ${lev}x`);
    return p;
  }

  // indi bağlansa: komissiya daxil; itki ayrılan məbləğdən çox ola bilməz
  const result = (p, price) => Math.max(-p.margin, p.qty * ((price - p.entry) * (p.side === 'LONG' ? 1 : -1) - p.entry * cost));
  function live(p, price) {
    if (!(price > 0)) return p;
    const pnl = result(p, price);
    return { ...p, price, pnl: +pnl.toFixed(2), pct: +(pnl / p.margin * 100).toFixed(2) };
  }

  function finish(p, exit, reason, now) {
    const pnl = +result(p, exit).toFixed(2);
    open = open.filter(x => x !== p);
    equity += pnl;
    history.unshift({ symbol: p.symbol, side: p.side, entry: p.entry, exit, margin: p.margin, lev: p.lev, reason, pnl, t: now });
    history = history.slice(0, 500);
    onChange();
    send(`✋ <b>ƏL İLƏ (virtual) · ${reason}</b>\n${p.symbol} ${p.side}\n${p.entry} → ${+exit.toPrecision(8)}\nNəticə: <b>${usd(pnl)}</b>`);
  }

  // 5 dəqiqəlik şamlarla stop/hədəf yoxlanışı (eyni şamda ikisi də dəyibsə: stop sayılır)
  function resolve(getCandles, now = Date.now()) {
    for (const p of [...open]) {
      const long = p.side === 'LONG';
      for (const k of getCandles(p.symbol, '5m')) {
        if (k.t + 300000 <= p.t) continue;
        const partial = k.t < p.t, hi = partial ? k.c : k.h, lo = partial ? k.c : k.l;
        if (long ? lo <= p.sl : hi >= p.sl) { finish(p, p.sl, 'STOP', now); break; }
        if (long ? hi >= p.tp : lo <= p.tp) { finish(p, p.tp, 'HƏDƏF', now); break; }
      }
    }
  }

  const find = id => open.find(p => p.id === id);
  function close(id, price, now = Date.now()) {
    const p = find(id);
    if (!p || !(price > 0)) return false;
    finish(p, price, 'ƏL İLƏ', now);
    return true;
  }

  function reset() { equity = start; open = []; history = []; onChange(); }
  const dump = () => ({ start, equity, open, history });
  function restore(d) {
    if (!d || !(d.equity >= 0)) return;
    equity = +(start + d.equity - (d.start ?? 1000)).toFixed(2); open = d.open || []; history = d.history || [];
  }
  const data = () => ({ start, equity: +equity.toFixed(2), free: free(), maxLev, cost, open, history: history.slice(0, 30), gain: +history.reduce((s, t) => s + Math.max(0, t.pnl), 0).toFixed(2), loss: +history.reduce((s, t) => s + Math.min(0, t.pnl), 0).toFixed(2),
    wins: history.filter(t => t.pnl > 0).length, losses: history.filter(t => t.pnl <= 0).length });

  return { add, live, close, find, resolve, reset, dump, restore, data };
}
