// Vaxtlı test rejimi (5 dəq / 15 dəq / 1 saat / 4 saat) — YALNIZ VİRTUAL PUL. Birjaya heç bir order göndərmir.
export const HOLDS = [5, 15, 60, 240];
export const holdLabel = m => (m < 60 ? `${m} dəq` : `${m / 60} saat`);

export function createQuickTest({ getPrice, send, margin = 100, levs = [3, 5], holds = HOLDS, fee = 0.0005, slip = 0.0003, gapMs = 1100, lateMs = 60000, onChange = () => {} }) {
  const open = new Map(); // "simvol|dəqiqə" -> açıq test
  const empty = () => ({ count: 0, wins: 0, losses: 0, total: Object.fromEntries(levs.map(l => [l, 0])) });
  const stats = Object.fromEntries(holds.map(m => [m, empty()])); // hər müddətin ayrıca skoru
  let history = []; // bağlanmış testlər, ən yenisi birinci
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
  async function start(symbol, side) {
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
      open.set(key, { symbol, side, min: m, entry, t: now, closeAt: now + m * 60000 });
      schedule(key, m * 60000);
      say(`🧪 <b>AÇILDI · ${holdLabel(m)}</b>\nVİRTUAL ${side}  ${symbol}\nGiriş: <code>${entry}</code>\n$${margin} marja · ${levs.map(l => l + 'x').join(' və ')}`);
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
    history.unshift({ symbol: p.symbol, side: p.side, min: p.min, entry: p.entry, exit, move: +(move * 100).toFixed(3), pnl: pnls, t: Date.now() });
    history = history.slice(0, 2000);
    onChange();
    say(`🏁 <b>BAĞLANDI · ${holdLabel(p.min)}</b>\n${p.symbol} ${p.side}\n${p.entry} → ${exit}  (${(move * 100).toFixed(2)}%)\n${lines.join('\n')}\n\n${line(p.min)}`);
  }

  function line(m) {
    const s = stats[m];
    return `📒 <b>${holdLabel(m)}</b>: ${s.count} test · ✅ ${s.wins} ❌ ${s.losses}\n` + levs.map(l => `${l}x ${usd(s.total[l])}`).join('  ·  ');
  }

  const summary = () => holds.map(line).join('\n\n');

  const dump = () => ({ stats, history, open: [...open.values()].filter(p => p.entry) });

  function restore(d) {
    if (!d || !Array.isArray(d.history)) return;
    history = d.history.map(h => ({ ...h, min: h.min || 5 }));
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
    margin, levs,
    holds: holds.map(m => ({ min: m, label: holdLabel(m), ...stats[m] })),
    open: [...open.values()],
    history
  });

  return { start, summary, dump, restore, data };
}
