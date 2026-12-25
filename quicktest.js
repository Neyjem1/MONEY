// 5 dəqiqəlik test rejimi — YALNIZ VİRTUAL PUL. Bu fayl birjaya heç bir order göndərmir.
export function createQuickTest({ getPrice, send, margin = 100, levs = [3, 5], holdMs = 5 * 60000, fee = 0.0005, slip = 0.0003, onChange = () => {} }) {
  const open = new Map(); // simvol -> açıq test
  const total = Object.fromEntries(levs.map(l => [l, 0]));
  let count = 0;
  let history = []; // bağlanmış testlər, ən yenisi birinci
  const usd = x => (x >= 0 ? '+' : '−') + '$' + Math.abs(x).toFixed(2);

  async function start(symbol, side) {
    if (open.has(symbol)) return false;
    open.set(symbol, side); // eyni coində ikinci test açılmasın
    try {
      const entry = await getPrice(symbol);
      if (!(entry > 0)) throw new Error('qiymət alınmadı');
      await send(`🧪 <b>VİRTUAL ${side}</b>  ${symbol}\nGiriş: <code>${entry}</code>\n$${margin} marja · ${levs.map(l => l + 'x').join(' və ')}\n⏱ ${holdMs / 60000} dəqiqə sonra bağlanacaq`);
      setTimeout(() => close(symbol, side, entry), holdMs);
      return true;
    } catch (e) {
      open.delete(symbol);
      await send(`⚠️ Test açılmadı (${symbol}): ${e.message}`);
      return false;
    }
  }

  async function close(symbol, side, entry, attempt = 1) {
    let exit = null;
    try { exit = await getPrice(symbol); } catch (e) { /* təkrar yoxlanacaq */ }
    if (!(exit > 0)) {
      if (attempt < 5) return void setTimeout(() => close(symbol, side, entry, attempt + 1), 10000);
      open.delete(symbol);
      return send(`⚠️ ${symbol}: bağlanış qiyməti alınmadı, test hesaba daxil edilmədi.`);
    }
    open.delete(symbol);
    count++;
    const pnls = {};
    const move = (side === 'LONG' ? 1 : -1) * (exit / entry - 1);
    const lines = levs.map(l => {
      const pnl = Math.max(-margin, margin * l * (move - 2 * (fee + slip)));
      total[l] += pnl;
      pnls[l] = +pnl.toFixed(2);
      return `${l}x:  <b>${usd(pnl)}</b>`;
    });
    history.unshift({ symbol, side, entry, exit, move: +(move * 100).toFixed(3), pnl: pnls, t: Date.now() });
    history = history.slice(0, 500);
    onChange();
    await send(`🏁 <b>BAĞLANDI</b>  ${symbol} ${side}\n${entry} → ${exit}  (${(move * 100).toFixed(2)}%)\n${lines.join('\n')}\n\n${summary()}`);
  }

  function summary() {
    return `📒 Cəmi ${count} test:  ` + levs.map(l => `${l}x ${usd(total[l])}`).join('  ·  ');
  }

  const dump = () => ({ count, total, history });
  function restore(d) {
    if (!d || !Array.isArray(d.history)) return;
    history = d.history;
    count = d.count || history.length;
    for (const l of levs) total[l] = d.total?.[l] || 0;
  }
  const data = () => ({ margin, levs, holdMin: holdMs / 60000, open: [...open].map(([symbol, side]) => ({ symbol, side })), ...dump() });

  return { start, summary, dump, restore, data };
}
