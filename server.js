import 'dotenv/config';
import express from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { binaryScan, binaryWatch, binaryMessage, resolveSymbol, normTf } from './binary.js';
import { clamp, rsi, atr, macroTrend, expectedRange, adx, analyze, directionalLevels, radarFromFrames } from './engine.js';
import WebSocket, { WebSocketServer } from 'ws';
import { createQuickTest, createPlanner, prevLevels } from './quicktest.js';
import { frame30 } from './coinradar.js';
import { councilVote } from './council.js';
import { createTrader } from './trader.js';
import { createManual } from './manual.js';
import { createBigNotifier, bigSignal } from './bigsignal.js';
import { createDerivDemo } from './derivdemo.js';
import { createBinaryRadar } from './binradar.js';

const PORT = Number(process.env.PORT || 8787);
const OKX_BASE = 'https://www.okx.com';
const OKX_WS = 'wss://ws.okx.com:8443/ws/v5/business';
const DEMO = String(process.env.OKX_DEMO).toLowerCase() === 'true';
const API_KEY = process.env.OKX_API_KEY || '';
const API_SECRET = process.env.OKX_API_SECRET || '';
const PASSPHRASE = process.env.OKX_PASSPHRASE || '';
const TRADING_ENABLED = String(process.env.TRADING_ENABLED).toLowerCase() === 'true';
const AUTO_TRADE = String(process.env.AUTO_TRADE).toLowerCase() === 'true';
const DEFAULT_LEVERAGE = Number(process.env.DEFAULT_LEVERAGE || 5); // heç bir tier/override uyğun gəlməyəndə son fallback
// === Dinamik leverage: (1) etibar faizi + volatiliyə görə, (2) simvola görə ===
// Etibar+ATR tier-ləri (yüksək etibar/aşağı volatilite -> daha yüksək leverage icazəsi).
// Hər tier-i .env-də ayrıca override edə bilərsən, məsələn: LEVERAGE_TIER1=8
const LEVERAGE_TIERS = [
  { minConf: Number(process.env.LEVERAGE_TIER1_CONF || 85), maxAtrPct: Number(process.env.LEVERAGE_TIER1_ATR || 1.5), lev: Number(process.env.LEVERAGE_TIER1 || 10) },
  { minConf: Number(process.env.LEVERAGE_TIER2_CONF || 72), maxAtrPct: Number(process.env.LEVERAGE_TIER2_ATR || 2.5), lev: Number(process.env.LEVERAGE_TIER2 || 5) },
  { minConf: Number(process.env.LEVERAGE_TIER3_CONF || 50), maxAtrPct: Infinity, lev: Number(process.env.LEVERAGE_TIER3 || 3) },
];
function confidenceLeverage(confidence, atrPct){
  if(atrPct==null) return DEFAULT_LEVERAGE;
  for(const t of LEVERAGE_TIERS){ if(confidence>=t.minConf && atrPct<t.maxAtrPct) return t.lev; }
  return Number(process.env.LEVERAGE_LOW_CONF || 1); // 50%-dən aşağı etibar -> minimal leverage
}
// Simvola görə leverage TAVANI (istifadəçi tier-in verdiyi dəyəri keçə bilməz, yalnız aşağı sala bilər).
// Format: "BTC-USDT-SWAP:10,ETH-USDT-SWAP:8,DOGE-USDT-SWAP:3"
const SYMBOL_LEVERAGE_CAP = new Map(
  (process.env.SYMBOL_LEVERAGE || '').split(',').map(s => s.trim()).filter(Boolean)
    .map(pair => { const [sym, lev] = pair.split(':'); return [String(sym||'').trim().toUpperCase(), Number(lev)]; })
    .filter(([sym, lev]) => sym && !isNaN(lev) && lev > 0)
);
function resolveLeverage(symbol, confidence, atrPct){
  let lev = confidenceLeverage(confidence, atrPct);
  const cap = SYMBOL_LEVERAGE_CAP.get(symbol);
  if(cap != null) lev = Math.min(lev, cap); // simvol tavanı həmişə üstünlük təşkil edir (risk aşağı salına bilər, artırıla bilməz)
  return Math.max(1, Math.round(Math.min(lev, Number(process.env.MAX_LEVERAGE || 3))));
}
const RISK_PER_TRADE = Number(process.env.RISK_PER_TRADE || 0.01);
const MAX_OPEN_POSITIONS = Number(process.env.MAX_OPEN_POSITIONS || 3);
const MIN_CONFIDENCE = Number(process.env.MIN_CONFIDENCE || 80); // auto-trade üçün minimum radar skoru
const MIN_SIGNAL_RADAR = Number(process.env.MIN_SIGNAL_RADAR || 50); // siqnal göndərmək üçün minimum radar skoru
const LOSS_LOCKOUT_MIN = Number(process.env.LOSS_LOCKOUT_MIN || 120); // stopdan sonra eyni coində fasilə
const TRACK_EXPIRE_H = Number(process.env.TRACK_EXPIRE_H || 24);
// Paper trading (virtual hesab) — real pul riski olmadan strategiyanın komissiya+slippage ilə real nəticəsi
const PAPER_ENABLED = !/^(0|false|off)$/i.test(process.env.PAPER_TRADING || 'true');
const PAPER_START = Number(process.env.PAPER_START || 294.12);
const PAPER_RISK = Number(process.env.PAPER_RISK || 0.01);
const PAPER_FEE = Number(process.env.PAPER_FEE || 0.0005);   // bir tərəf üçün taker komissiyası
const PAPER_SLIP = Number(process.env.PAPER_SLIP || 0.0003); // bir tərəf üçün slippage
// Yüksək təsirli ABŞ xəbərləri (FOMC, CPI, NFP...) ətrafında yeni siqnal dayandırılır
const NEWS_FILTER = !/^(0|false|off)$/i.test(process.env.NEWS_FILTER || 'true');
const NEWS_WINDOW_MIN = Number(process.env.NEWS_WINDOW_MIN || 30);
const MUTE_HOURS = Number(process.env.MUTE_HOURS || 4);
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/+$/,''); // məs. https://seymur13-production.up.railway.app
const SIGNAL_COOLDOWN_MIN = Number(process.env.SIGNAL_COOLDOWN_MIN || 45);
const WATCH_NOTIFY = String(process.env.WATCH_NOTIFY).toLowerCase() === 'true';
const CONFIDENCE_STEP = Number(process.env.CONFIDENCE_STEP || 15);
const MAX_SLIPPAGE_PCT = Number(process.env.MAX_SLIPPAGE_PCT || 0.4); // siqnal qiyməti ilə icra anındakı bazar qiyməti arasında icazə verilən max fərq (%)
const TELEGRAM_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID || '';
// === Təhlükəsizlik / risk parametrləri ===
const ADMIN_API_KEY = process.env.ADMIN_API_KEY || ''; // boşdursa trade/close/scanner endpoint-ləri qıfıllı qalır (heç kim çağıra bilməz)
const MAX_DAILY_LOSS_PCT = Number(process.env.MAX_DAILY_LOSS_PCT || 5); // gündəlik equity-nin bu faizindən çox itki -> auto-trade avtomatik dayanır
const STATE_FILE = process.env.STATE_FILE || '/tmp/siqnal-pro-state.json'; // restart-dan sonra bərpa üçün
// SCAN_SYMBOLS nümunəsi (Railway Variables-da təyin edilir), YA DA boş saxla/`AUTO_TOP30` yaz —
// bu halda bot OKX-dan REAL 24saatlıq həcmə görə ən likvid 30 SWAP coini özü tapır.
// === BTC-USDT-SWAP həmişə skan siyahısında olmalıdır (əsas fokus) ===
const BTC_SYMBOL = 'BTC-USDT-SWAP';
// İstifadəçinin prioritet sırası — bunlar siyahıda həmişə ƏN ÖNDƏ göstərilir (varsa)
const PRIORITY_SYMBOLS = ['BTC-USDT-SWAP','ETH-USDT-SWAP','SOL-USDT-SWAP','AVAX-USDT-SWAP','BNB-USDT-SWAP','BCH-USDT-SWAP','XRP-USDT-SWAP','DOGE-USDT-SWAP'];
// Fallback (AUTO_TOP30 uğursuz olsa və ya SCAN_SYMBOLS yazılmasa istifadə olunan) — ancaq təsdiqlənmiş 30 coin,
// başqa heç bir simvol bu siyahıya daxil edilməməlidir.
const DEFAULT_SYMBOLS = [
  ...PRIORITY_SYMBOLS,
  'ADA-USDT-SWAP','SUI-USDT-SWAP','PEPE-USDT-SWAP','HYPE-USDT-SWAP','PUMP-USDT-SWAP',
  'LTC-USDT-SWAP','LINK-USDT-SWAP','TAO-USDT-SWAP','TRX-USDT-SWAP','ZEC-USDT-SWAP',
  'AAVE-USDT-SWAP','APT-USDT-SWAP','ARB-USDT-SWAP','DOT-USDT-SWAP','ENA-USDT-SWAP',
  'FIL-USDT-SWAP','HBAR-USDT-SWAP','ICP-USDT-SWAP','NEAR-USDT-SWAP','ONDO-USDT-SWAP',
  'SHIB-USDT-SWAP','TON-USDT-SWAP','XLM-USDT-SWAP','WLD-USDT-SWAP'
];
// İcazə verilən TAM universum — AUTO_TOP30 belə bu 30 coindən kənara çıxa bilməz.
const ALLOWED_SYMBOLS = new Set(DEFAULT_SYMBOLS);
function reorderPriority(list){
  const set=new Set(list);
  const head=PRIORITY_SYMBOLS.filter(p=>set.has(p));
  const tail=list.filter(s=>!PRIORITY_SYMBOLS.includes(s));
  return [...new Set([...head,...tail])];
}
const rawScanEnv=(process.env.SCAN_SYMBOLS||'').trim().toUpperCase();
const AUTO_TOP30 = !rawScanEnv || rawScanEnv==='AUTO_TOP30';
let symbols = AUTO_TOP30
  ? DEFAULT_SYMBOLS.slice()
  : rawScanEnv.split(',').map(x=>x.trim()).filter(Boolean).filter(s=>{
      const ok = ALLOWED_SYMBOLS.has(s);
      if(!ok) console.warn(`SCAN_SYMBOLS: "${s}" icazə verilən 30 coin siyahısında deyil, ötürüldü.`);
      return ok;
    });
if(!symbols.length) symbols = DEFAULT_SYMBOLS.slice();
symbols = reorderPriority(symbols);
if(!symbols.includes(BTC_SYMBOL)) symbols.unshift(BTC_SYMBOL);
let activeSymbols = symbols;
// OKX simvolunu ("AVAX-USDT-SWAP") istifadəçiyə göstərilən təmiz formaya çevirir ("AVAX/USDT")
function prettySymbol(instId){ return String(instId).replace('-USDT-SWAP','/USDT').replace(/-SWAP$/,''); }
// Real 24s həcmə görə OKX-dakı ən likvid SWAP coinlərini tapır (AUTO_TOP30 aktiv olanda çağırılır)
async function discoverTop30(){
  try{
    const d = await okxPublic('/api/v5/market/tickers',{instType:'SWAP'});
    // Yalnız təsdiqlənmiş 30 coin universumundan (ALLOWED_SYMBOLS) seçilir — başqa heç bir simvol daxil edilmir
    const usdt = d.filter(t=>t.instId && ALLOWED_SYMBOLS.has(t.instId));
    usdt.sort((a,b)=>Number(b.volCcy24h||0)-Number(a.volCcy24h||0));
    const top = usdt.map(t=>t.instId);
    if(!top.length) throw new Error('boş nəticə');
    return reorderPriority(top);
  }catch(e){
    console.error('AUTO_TOP30 uğursuz oldu, default siyahı istifadə olunur:', e.message);
    return DEFAULT_SYMBOLS.slice();
  }
}
const TIMEFRAMES = ['5m','15m','30m','1H','4H'];
// Konfluensiya hesablamasına DAXIL EDILMIR — yalnız əlavə kontekst (makro trend + gözlənilən aralıq) üçün
const MACRO_TF = '1D';
const WEEK_TF = '1W'; // böyük siqnal üçün həftəlik şam
const HISTORY_LIMIT = 300;
// BTC üçün siqnal cooldown-u qalan simvollardan qısa saxlanılır ki, dəyişiklik daha tez bildirilsin
const BTC_COOLDOWN_MIN = Number(process.env.BTC_COOLDOWN_MIN || Math.max(5, Math.round(SIGNAL_COOLDOWN_MIN/2)));

const state = {
  startedAt: Date.now(), online: true, scannerEnabled: true,
  lastMarketUpdate: 0, lastSignalAt: new Map(), signals: [], positions: [],
  candles: new Map(), instruments: new Map(), clients: new Set(),
  telegramOffset: 0, telegramRunning: false, lastError: null,
  lastAnalysis: new Map(), tracked: [], muted: new Map(), news: [], wsConnected:false, lastReportedConfidence: new Map(),
  fundingRate: new Map(), openInterest: new Map(), oiHistory: new Map(),
  // Risk / kill-switch
  dayStartEquity: null, dayStartAt: 0, tradingHalted: false, haltReason: null
};

// === State persistence: signals + risk vəziyyəti restart-dan sonra bərpa olunur ===
// DATABASE_URL env dəyişəni verilibsə Postgres istifadə olunur (Railway-də Postgres add-on asan qoşulur).
// Verilməyibsə /tmp faylına yazılır — bu, konteyner restart/redeploy-da silinə bilər, ona görə
// real production üçün DATABASE_URL təyin etmək tövsiyə olunur. package.json-a "pg" asılılığı əlavə et:
//   npm install pg
let pgPool=null;
async function initDb(){
  if(!process.env.DATABASE_URL) return;
  try{
    const { Pool } = await import('pg');
    pgPool = new Pool({ connectionString: process.env.DATABASE_URL, ssl:{rejectUnauthorized:false} });
    await pgPool.query(`CREATE TABLE IF NOT EXISTS siqnal_state (id INT PRIMARY KEY DEFAULT 1, data JSONB, updated_at TIMESTAMPTZ DEFAULT now())`);
    console.log('Postgres bağlantısı quruldu — state DB-də saxlanılacaq.');
  }catch(e){
    console.warn('Postgres qoşula bilmədi ("pg" paketi quraşdırılıbmı?), fayl-based persistence-ə keçilir:', e.message);
    pgPool=null;
  }
}
function saveState(){
  const dump = {
    signals: state.signals, tracked: state.tracked, muted: [...state.muted.entries()], dayStartEquity: state.dayStartEquity,
    dayStartAt: state.dayStartAt, tradingHalted: state.tradingHalted,
    haltReason: state.haltReason, lastSignalAt: [...state.lastSignalAt.entries()],
    lastReportedConfidence: [...state.lastReportedConfidence.entries()],
    quick: quick.dump(),
    planner: planner.dump(),
    trader: trader.dump(),
    manual: manual.dump(),
    big: big.dump(),
    deriv: derivDemo.dump()
  };
  if(pgPool){
    pgPool.query(`INSERT INTO siqnal_state(id,data,updated_at) VALUES(1,$1,now()) ON CONFLICT(id) DO UPDATE SET data=$1, updated_at=now()`,[dump]).catch(e=>console.error('[state] Postgres yazı xətası, state saxlanmadı:',e.message));
    return;
  }
  try{ fs.writeFileSync(STATE_FILE, JSON.stringify(dump)); }catch(e){ console.error('[state] Fayla yazı xətası, state saxlanmadı:',e.message); }
}
async function loadState(){
  let d=null;
  if(pgPool){
    try{ const res=await pgPool.query('SELECT data FROM siqnal_state WHERE id=1'); d=res.rows?.[0]?.data||null; }catch(e){}
  }
  if(!d){
    try{ if(fs.existsSync(STATE_FILE)) d=JSON.parse(fs.readFileSync(STATE_FILE,'utf8')); }catch(e){}
  }
  if(!d) return;
  quick.restore(d.quick);
  if(d.quick?.v===2) planner.restore(d.planner);
  trader.restore(d.trader);
  manual.restore(d.manual);
  big.restore(d.big||d.flash);
  derivDemo.restore(d.deriv);
  if(Array.isArray(d.signals)) state.signals = d.signals.filter(x=>x&&x.id);
  if(Array.isArray(d.tracked)) state.tracked = d.tracked;
  if(Array.isArray(d.muted)) state.muted = new Map(d.muted);
  if(d.dayStartEquity!=null) state.dayStartEquity = d.dayStartEquity;
  if(d.dayStartAt) state.dayStartAt = d.dayStartAt;
  if(d.tradingHalted) { state.tradingHalted = true; state.haltReason = d.haltReason; }
  if(Array.isArray(d.lastSignalAt)) state.lastSignalAt = new Map(d.lastSignalAt);
  if(Array.isArray(d.lastReportedConfidence)) state.lastReportedConfidence = new Map(d.lastReportedConfidence);
}

function key(symbol, tf){ return `${symbol}|${tf}`; }
function b64(buf){ return Buffer.from(buf).toString('base64'); }
function sign(ts, method, path, body=''){
  return b64(crypto.createHmac('sha256', API_SECRET).update(ts + method + path + body).digest());
}
function authHeaders(method, path, body=''){
  const ts = new Date().toISOString();
  return {
    'OK-ACCESS-KEY': API_KEY,
    'OK-ACCESS-SIGN': sign(ts, method, path, body),
    'OK-ACCESS-TIMESTAMP': ts,
    'OK-ACCESS-PASSPHRASE': PASSPHRASE,
    'Content-Type':'application/json',
    ...(DEMO ? {'x-simulated-trading':'1'} : {})
  };
}

async function okxPublic(path, params={}){
  const u = new URL(OKX_BASE + path);
  for(const [k,v] of Object.entries(params)) u.searchParams.set(k,String(v));
  const r = await fetch(u);
  const j = await r.json();
  if(!r.ok || j.code !== '0') throw new Error(j.msg || `OKX ${r.status}`);
  return j.data;
}
async function okxPrivate(method, path, body=null, params={}){
  if(!API_KEY || !API_SECRET || !PASSPHRASE) throw new Error('OKX private API credentials are not configured');
  let url = OKX_BASE + path;
  if(method === 'GET'){
    const u = new URL(url);
    for(const [k,v] of Object.entries(params)) u.searchParams.set(k,String(v));
    url=u.toString(); path=u.pathname+u.search;
  }
  const bodyStr = body ? JSON.stringify(body) : '';
  const r = await fetch(url,{method,headers:authHeaders(method,path,bodyStr),body:method==='GET'?undefined:bodyStr});
  const j = await r.json();
  if(!r.ok || j.code !== '0') throw new Error(j.msg || `OKX ${r.status}`);
  return j.data;
}

async function fetchCandleHistory(symbol,tf){
  let all=[],after='';
  for(let page=0;page<4;page++){
    const params={instId:symbol,bar:tf,limit:'300'};
    if(after)params.after=after;
    // OKX-un sürət limitini aşmamaq üçün səhifələr arası kiçik fasilə (əvvəllər yox idi — 30 coin × 6 TF
    // ilə birləşəndə sürət limitini aşırdı, nəticədə şam datası yüklənmirdi və heç bir Telegram bildirişi getmirdi)
    if(page>0)await new Promise(r=>setTimeout(r,120));
    let d;
    try{ d=await okxPublic('/api/v5/market/candles',params); }
    catch(e){
      // 429/rate-limit görsə bir dəfə 800ms gözləyib təkrar sına, sonra tam bu simvolu ötür
      await new Promise(r=>setTimeout(r,800));
      try{ d=await okxPublic('/api/v5/market/candles',params); }catch(e2){ console.error(`fetchCandleHistory retry failed ${symbol} ${tf}:`,e2.message); break; }
    }
    if(!d.length)break;
    all=all.concat(d);after=d.at(-1)?.[0];if(d.length<300)break;
  }
  const map=new Map();
  for(const k of all){map.set(+k[0],{t:+k[0],o:+k[1],h:+k[2],l:+k[3],c:+k[4],v:+k[5],confirm:+k[8]});}
  state.candles.set(key(symbol,tf),[...map.values()].sort((a,b)=>a.t-b.t).slice(-1000));
}
function getCandles(symbol,tf){return state.candles.get(key(symbol,tf))||[];}
// ===================================================================================
// RADAR (canlı): saf məntiq engine.js-dədir; burada yalnız state-dən data yığılır
// ===================================================================================
async function fullAnalysis(symbol){
  const a={}; for(const tf of TIMEFRAMES) a[tf]=analyze(getCandles(symbol,tf));
  if(!a['15m']||!a['1H']||!a['4H']) return null;
  const btc=symbol!==BTC_SYMBOL?state.lastAnalysis.get(BTC_SYMBOL):null;
  const btcScore=btc?.timeframes?.['1H']?.score??null;
  const core=radarFromFrames({a,raw15:getCandles(symbol,'15m'),macro:macroTrend(getCandles(symbol,MACRO_TF)),
    fundingRate:state.fundingRate.get(symbol)??null,oiDir:oiTrend(symbol),minRadar:MIN_SIGNAL_RADAR,btcScore});
  if(!core) return null;
  return {symbol,time:Date.now(),...core,levels:prevLevels(getCandles(symbol,MACRO_TF)),openInterest:state.openInterest.get(symbol)??null,
    range4h:expectedRange(getCandles(symbol,'1H'),core.price,4),range24h:expectedRange(getCandles(symbol,'1H'),core.price,24)};
}

// ===== Real nəticə izləmə: hər siqnal sonradan SL və ya TP2-yə dəyibmi — dürüst statistika =====
// İstifadəçi "Stop→Giriş" düyməsini basıbsa (t.be): TP1-dən sonra qiymət girişə qayıdanda nəticə "BE" (0R) sayılır.
function paperEquity(){ return PAPER_START+state.tracked.filter(t=>t.paper&&t.pnl!=null).reduce((s,t)=>s+t.pnl,0); }
function paperOpen(entry,sl){
  if(!PAPER_ENABLED) return null;
  if(state.tracked.filter(t=>t.status==='open'&&t.paper).length>=MAX_OPEN_POSITIONS) return null;
  const eq=paperEquity(), dist=Math.abs(entry-sl); if(!dist||eq<=0) return null;
  const notional=10, qty=notional/entry, risk=qty*dist; // hər açılış $10
  return {risk:+risk.toFixed(4),qty,notional:+notional.toFixed(2),fees:+(notional*(PAPER_FEE+PAPER_SLIP)*2).toFixed(4)};
}
// Erkən mənfəət: hədəfi gözləmədən, komissiyadan sonra qazanc varsa bağla (stop və hədəf qüvvədə qalır)
const COUNCIL_MIN = Number(process.env.COUNCIL_MIN || 7); // 10 treyderdən neçəsi razı olmalıdır (0 = söndürülür)
const EARLY_CLOSE = String(process.env.EARLY_CLOSE || 'false').toLowerCase() === 'true';
const EARLY_AFTER_MIN = Number(process.env.EARLY_AFTER_MIN || 5);
const EARLY_MIN_NET = Number(process.env.EARLY_MIN_NET_PCT || 0.2) / 100;   // komissiyadan sonra, mövqe həcminə görə
const COST = 2*(PAPER_FEE+PAPER_SLIP);
function resolveTracked(){
  const early=[];
  const now=Date.now();
  for(const t of state.tracked){
    if(t.status!=='open') continue;
    const long=t.signal==='LONG';
    let res=null, tp1Seen=false;
    for(const k of getCandles(t.symbol,'5m')){
      if(k.t+300000<=t.t) continue;                 // siqnaldan əvvəlki şamlar
      if(k.t>=t.t+TRACK_EXPIRE_H*3600000) break;    // izləmə müddətindən sonrakı şamlar sayılmır
      const partial=k.t<t.t;                        // siqnalın yarandığı şam: yalnız bağlanış qiymətinə baxılır
      const hi=partial?k.c:k.h, lo=partial?k.c:k.l;
      const hitSL=long?lo<=t.sl:hi>=t.sl, hitTP1=long?hi>=t.tp1:lo<=t.tp1, hitTP2=long?hi>=t.tp2:lo<=t.tp2;
      const beActive=!!t.be&&tp1Seen&&k.t+300000>=(t.beAt||0);
      const hitBE=beActive&&(long?lo<=t.entry:hi>=t.entry);
      if(beActive){ if(hitBE){res='BE';break;} } else if(hitSL){res='SL';break;}   // eyni şamda ikisi də: mühafizəkar
      if(hitTP2){res='TP2';break;}
      if(hitTP1){ tp1Seen=true; t.tp1Hit=true; }
    }
    const d=long?1:-1, slDist=Math.abs(t.entry-t.sl)/t.entry;
    if(!res&&EARLY_CLOSE&&now-t.t>=EARLY_AFTER_MIN*60000){
      const last=getCandles(t.symbol,'5m').at(-1);
      if(last&&last.t+300000>t.t&&d*(last.c-t.entry)/t.entry-COST>=EARLY_MIN_NET){ res='KAR'; t.exit=last.c; early.push(t); }
    }
    if(res){ t.status='closed'; t.result=res; t.closedAt=now;
      t.r=res==='TP2'?2:res==='SL'?-1:res==='KAR'?+(d*(t.exit-t.entry)/t.entry/slDist).toFixed(3):0;
      t.net=+(((res==='BE'?0:t.r*slDist)-COST)*100).toFixed(3); }   // komissiyadan sonra, %
    else if(now-t.t>TRACK_EXPIRE_H*3600000){
      // vaxtı bitdi: həmin andakı real qiymətlə bağlanır (0 yazılmır)
      const end=t.t+TRACK_EXPIRE_H*3600000;
      const c=getCandles(t.symbol,'5m').filter(k=>k.t<end&&k.t+300000>t.t), last=c.at(-1);
      t.closedAt=now; t.result='EXP';
      if(last&&last.t+600000>=end){ t.status='closed'; t.exit=last.c; t.r=+(d*(last.c-t.entry)/t.entry/slDist).toFixed(3); t.net=+((t.r*slDist-COST)*100).toFixed(3); }
      else { t.status='expired'; t.r=0; }           // qiymət datası yoxdur: statistikaya daxil edilmir
    }
    if(t.status==='closed'&&t.paper&&t.pnl==null) t.pnl=+(t.r*t.paper.risk-t.paper.fees).toFixed(4);
  }
  return early;
}
function computePaper(){
  const P=state.tracked.filter(t=>t.paper&&t.pnl!=null).sort((a,b)=>a.closedAt-b.closedAt);
  let eq=PAPER_START,peak=PAPER_START,dd=0; const curve=[];
  for(const t of P){ eq+=t.pnl; peak=Math.max(peak,eq); dd=Math.max(dd,(peak-eq)/peak*100); curve.push({t:t.closedAt,e:+eq.toFixed(2)}); }
  return {enabled:PAPER_ENABLED,start:PAPER_START,equity:+eq.toFixed(2),pnl:+(eq-PAPER_START).toFixed(2),pnlPct:+((eq-PAPER_START)/PAPER_START*100).toFixed(2),
    trades:P.length,open:state.tracked.filter(t=>t.status==='open'&&t.paper).length,fees:+P.reduce((s,t)=>s+(t.paper.fees||0),0).toFixed(2),
    maxDrawdownPct:+dd.toFixed(2),riskPct:PAPER_RISK*100,curve:curve.slice(-200)};
}
// Bütün nəticələri 0-dan başlat (siqnal statistikası, paper hesab, virtual testlər, Treyder, ikili demo skoru)
function resetResults(){
  state.signals=[]; state.tracked=[]; state.lastSignalAt.clear();
  quick.reset(); planner.reset(); trader.reset(); manual.reset(); big.reset(); derivDemo.reset();
  saveState();
}
function computeStats(){
  const T=state.tracked, closed=T.filter(t=>t.status==='closed');
  const agg=(arr)=>{ const w=arr.filter(t=>t.result==='TP2'||t.result==='KAR').length,l=arr.filter(t=>t.result==='SL').length,n=arr.length,dec=w+l;
    return {n,wins:w,losses:l,be:n-dec,winRate:dec?+(w/dec*100).toFixed(1):null,expR:n?+(arr.reduce((s,t)=>s+(t.r||0),0)/n).toFixed(2):null}; };
  const all=agg(closed);
  const byGrade={},bySymbol={};
  for(const t of closed){ (byGrade[t.grade]=byGrade[t.grade]||[]).push(t); (bySymbol[t.symbol]=bySymbol[t.symbol]||[]).push(t); }
  const costR=closed.length?closed.reduce((s,t)=>s+COST/(Math.abs(t.entry-t.sl)/t.entry),0)/closed.length:0;
  let eq=0; const curve=closed.slice().sort((a,b)=>a.closedAt-b.closedAt).map(t=>{eq+=t.r;return {t:t.closedAt,r:+eq.toFixed(2)};});
  return {
    total:T.length,open:T.filter(t=>t.status==='open').length,expired:T.filter(t=>t.result==='EXP').length,
    closed:closed.length,netPct:+closed.reduce((s,t)=>s+(t.net||0),0).toFixed(2),early:closed.filter(t=>t.result==='KAR').length,wins:all.wins,losses:all.losses,be:all.be,winRate:all.winRate,expectancyR:all.expR,totalR:+eq.toFixed(2),
    breakEvenWinRate:+((1+costR)/3*100).toFixed(1),sampleOk:closed.length>=30,
    last20:agg(closed.slice(-20)),
    byGrade:Object.fromEntries(Object.entries(byGrade).map(([k,v])=>[k,agg(v)])),
    bySymbol:Object.fromEntries(Object.entries(bySymbol).map(([k,v])=>[k,agg(v)])),
    curve:curve.slice(-200),paper:computePaper()
  };
}
function radarList(){
  return [...state.lastAnalysis.values()].map(r=>({
    symbol:r.symbol,price:r.price,signal:r.signal,confidence:r.confidence,grade:r.grade,watch:r.watch,dir:r.dir,
    radar:r.radar,timeframes:r.timeframes,adx:r.adx,rsi:r.rsi,atrPct:r.atrPct,regime:r.regime,
    sl:r.sl,tp1:r.tp1,tp2:r.tp2,tp3:r.tp3,rr:r.rr,slPct:r.slPct,macroTrend:r.macroTrend,
    fundingRate:r.fundingRate,oiTrend:r.oiTrend,range4h:r.range4h,range24h:r.range24h,time:r.time
  })).sort((a,b)=>b.confidence-a.confidence);
}
async function refreshNews(){
  if(!NEWS_FILTER) return;
  try{
    const r=await fetch('https://nfs.faireconomy.media/ff_calendar_thisweek.json',{headers:{'user-agent':'Mozilla/5.0'}});
    const j=await r.json();
    state.news=(Array.isArray(j)?j:[]).filter(e=>e.country==='USD'&&/high/i.test(e.impact||'')).map(e=>({t:Date.parse(e.date),title:String(e.title||'')})).filter(e=>!Number.isNaN(e.t));
  }catch(e){ /* xəbər təqvimi alınmasa filtr sadəcə passiv qalır */ }
}
function newsBlock(now=Date.now()){ const w=NEWS_WINDOW_MIN*60000; return state.news.find(e=>now>=e.t-w&&now<=e.t+w)||null; }
function nextNews(now=Date.now()){ return state.news.filter(e=>e.t>now).sort((a,b)=>a.t-b.t)[0]||null; }
const isMuted=sym=>{ const u=state.muted.get(sym); if(!u) return false; if(Date.now()>u){ state.muted.delete(sym); return false; } return true; };
async function refreshAllFunding(){
  for(const s of activeSymbols){ await fetchFundingAndOI(s); await new Promise(r=>setTimeout(r,150)); }
}

async function loadInstruments(){const d=await okxPublic('/api/v5/public/instruments',{instType:'SWAP'});for(const x of d)if(symbols.includes(x.instId))state.instruments.set(x.instId,x);}

// Funding rate + open interest — BTC (və digər perpetual SWAP) siqnalını gücləndirmək üçün əlavə kontekst.
// Mənfi funding rate = short-lar long-lara ödəyir (bazar həddindən artıq satılmış/oversold ola bilər -> LONG üçün dəstək)
// Müsbət funding rate = long-lar short-lara ödəyir (bazar həddindən artıq alınmış -> SHORT üçün dəstək)
async function fetchFundingAndOI(symbol){
  try{
    const fr=await okxPublic('/api/v5/public/funding-rate',{instId:symbol});
    if(fr?.[0]) state.fundingRate.set(symbol,Number(fr[0].fundingRate));
  }catch(e){}
  try{
    const oi=await okxPublic('/api/v5/public/open-interest',{instId:symbol,instType:'SWAP'});
    if(oi?.[0]){
      const val=Number(oi[0].oi);
      const hist=state.oiHistory.get(symbol)||[];
      hist.push({t:Date.now(),v:val});
      state.oiHistory.set(symbol,hist.slice(-50));
      state.openInterest.set(symbol,val);
    }
  }catch(e){}
}
function oiTrend(symbol){
  const hist=state.oiHistory.get(symbol)||[];
  if(hist.length<5) return 0;
  const first=hist[0].v, last=hist.at(-1).v;
  if(first===0) return 0;
  const pct=(last-first)/first;
  return pct>0.005?1:pct<-0.005?-1:0;
}

async function telegram(method,body){
  if(!TELEGRAM_TOKEN){console.error(`[telegram] ${method} çağırıla bilmədi: TELEGRAM_BOT_TOKEN boşdur`);return null;}
  let r,j;
  try{
    r=await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/${method}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
    j=await r.json();
  }catch(e){console.error(`[telegram] ${method} şəbəkə xətası:`,e.message);return null;}
  if(j && j.ok===false){
    // Telegram API özü xəta qaytarıb (səhv token, səhv chat_id, webhook conflict və s.) — bunu HƏMİŞƏ görünən et.
    console.error(`[telegram] ${method} rədd edildi — code:${j.error_code} desc:${j.description}`);
  }
  return j;
}
async function sendTelegram(text,extra={}){
  if(!TELEGRAM_TOKEN){console.error('[telegram] Mesaj göndərilmədi: TELEGRAM_BOT_TOKEN boşdur (Railway Variables-a bax)');return;}
  if(!TELEGRAM_CHAT_ID){console.error('[telegram] Mesaj göndərilmədi: TELEGRAM_CHAT_ID boşdur (Railway Variables-a bax)');return;}
  const j=await telegram('sendMessage',{chat_id:TELEGRAM_CHAT_ID,text,parse_mode:'HTML',...extra});
  if(j && j.ok===false && j.error_code===400 && /chat not found/i.test(j.description||'')){
    console.error('[telegram] TELEGRAM_CHAT_ID YANLIŞDIR — bu chat_id ilə söhbət tapılmadı. Bota /start yazıb getUpdates ilə düzgün chat.id-ni tap.');
  }
}
function fmt(x){return x==null?'--':Number(x).toLocaleString('en-US',{maximumFractionDigits:8});}
function confBar(pct){
  const filled=Math.round((pct||0)/10);
  return '█'.repeat(filled)+'░'.repeat(10-filled);
}
// Etibar faizi + volatiliyə (ATR%) görə TÖVSİYƏ EDİLƏN leverage aralığı — bu maliyyə məsləhəti deyil,
// sadəcə riyazi heuristikdir: yüksək etibar + aşağı volatilite -> daha geniş leverage aralığına icazə,
// aşağı etibar/yüksək volatilite -> ehtiyatlı, aşağı leverage. Son qərar həmişə istifadəçinindir.
function suggestLeverage(confidence,atrPct){
  if(atrPct==null)return '1x–2x (ehtiyatlı)';
  const max=Number(process.env.MAX_LEVERAGE||3);
  if(confidence>=85&&atrPct<1.5)return max>=3?`2x–${Math.min(5,max)}x`:`1x–${max}x`;
  if(confidence>=72&&atrPct<2.5)return `1x–${Math.min(3,max)}x`;
  return `1x–${Math.min(2,max)}x (yüksək risk)`;
}
const LN='━━━━━━━━━━━━━━━━━━━━';
const SN='┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈';
function bakuTime(ts=Date.now()){ return new Date(ts).toLocaleTimeString('az-AZ',{timeZone:'Asia/Baku',hour:'2-digit',minute:'2-digit'}); }
function pctBar(p,n=10){ const f=Math.round(clamp((p||0)/100,0,1)*n); return '▰'.repeat(f)+'▱'.repeat(n-f); }
function layerIcon(v){ return v>=1?'✅':(v>=0.5?'🟢':(v===0?'➖':'❌')); }
// Telegram siqnalı üçün sərt filtr: radar balı aşağı və ya gündəlik (1D) trendin əksinə olan siqnal göndərilmir
const SIGNAL_MIN_RADAR = Number(process.env.SIGNAL_MIN_RADAR || 80);
const SIGNAL_MACRO_FILTER = String(process.env.SIGNAL_MACRO_FILTER || 'true').toLowerCase() !== 'false';
function passesStrictFilter(r){
  if(r.signal!=='LONG'&&r.signal!=='SHORT') return false;
  if(!(r.confidence>=SIGNAL_MIN_RADAR)) return false;
  return !(SIGNAL_MACRO_FILTER && r.macroTrend===(r.signal==='LONG'?-1:1));
}
// Test bölməsində əl ilə açmaq üçün hazır göstəriş (stop = oradakı siyahıdan ən yaxın seçim, hədəf = 2 × stop)
function testHint(r){
  const slPct=r.slPct??(r.sl&&r.price?Math.abs(r.price-r.sl)/r.price*100:null);
  if(!passesStrictFilter(r)||slPct==null) return [];
  const stop=[0.8,1.5,3,5].reduce((a,b)=>Math.abs(b-slPct)<Math.abs(a-slPct)?b:a);
  const d=r.signal==='LONG'?1:-1, px=v=>fmt(+v.toPrecision(6));
  return [SN,
    `👉 <b>Test bölməsinə gir</b>: ${prettySymbol(r.symbol)} · <b>${r.signal} AÇ</b>`,
    `💵 $10  ·  Leverage <b>3x</b>  ·  Stop <b>${stop}%</b>`,
    `Stop ≈ <code>${px(r.price*(1-d*stop/100))}</code>  ·  Hədəf ≈ <code>${px(r.price*(1+d*2*stop/100))}</code>`];
}
function signalMessage(r){
  const sym=prettySymbol(r.symbol), coin=sym.split('/')[0];
  const atrPct=r.atrPct??((r.atr!=null&&r.price)?(r.atr/r.price*100):null);
  const rd=r.radar||{layers:(r.layers||[]).map(x=>({...x,l:x.s})),aligned:r.aligned||0,total:r.total||9,failed:[]};
  const layerLine=rd.layers.map(x=>`${layerIcon(x.v)}${x.s}`).join(' ');
  const mt=r.macroTrend, macro=mt==null?null:(mt===1?'🟢 yuxarı':mt===-1?'🔴 aşağı':'⚪ neytral');
  if(r.signal==='WAIT'){
    const L=[`${LN}`,`⚪ <b>${sym}</b>  ·  GÖZLƏ`,`${LN}`,`📡 Radar  <b>${r.confidence}</b>/100  ${pctBar(r.confidence)}`,`🧩 ${rd.aligned}/${rd.total} qat`,layerLine];
    if(r.watch&&rd.failed?.length)L.push(SN,`🎯 <i>Siqnal zonasına yaxınlaşır.</i>`,`⏳ Çatmayan: ${rd.failed.join('; ')}`);
    return L.join('\n');
  }
  const long=r.signal==='LONG', dir=long?'🟢 <b>LONG</b>  ▲  AL':'🔴 <b>SHORT</b>  ▼  SAT';
  const slPct=r.slPct??(r.sl&&r.price?Math.abs(r.price-r.sl)/r.price*100:null);
  const gradeIcon=r.grade==='A+'?'💎':(r.grade==='A'?'🥇':'🥈');
  const L=[
    LN,
    `${gradeIcon} <b>${sym}</b>   ${dir}`,
    LN,
    `📡 Radar   <b>${r.confidence}</b>/100   ${pctBar(r.confidence)}`,
    `🏅 Dərəcə  <b>${r.grade}</b>   ·   🧩 <b>${rd.aligned}/${rd.total}</b> qat üst-üstə düşdü`,
    layerLine,
    SN,
    `📍 Giriş    <code>${fmt(r.price)}</code>`,
    `🛑 Stop     <code>${fmt(r.sl)}</code>   <i>−1R${slPct!=null?' · '+slPct.toFixed(2)+'%':''}</i>`,
    `🎯 TP1      <code>${fmt(r.tp1)}</code>   <i>+1R</i>`,
    `🏆 <b>TP2</b>      <code>${fmt(r.tp2)}</code>   <i>+2R ⭐ əsas hədəf</i>`,
    `🚀 TP3      <code>${fmt(r.tp3)}</code>   <i>+3R</i>`,
    SN,
    `⚙️ Leverage ${suggestLeverage(r.confidence,atrPct)}   ·   R:R 1:${(r.rr||2).toFixed(1)}`,
    `📊 ADX ${r.adx!=null?Number(r.adx).toFixed(0):'–'}  ·  ATR ${atrPct!=null?atrPct.toFixed(2)+'%':'–'}${macro?'  ·  1D '+macro:''}`,
    ...(r.council?[`👥 Şura: <b>${r.council.yes}/${r.council.total}</b>`]:[]),
    ...testHint(r)
  ];
  if(r.paperInfo) L.push(`📒 Paper: risk <b>${r.paperInfo.risk.toFixed(2)}</b> USDT  ·  ölçü ≈ ${fmt(+r.paperInfo.qty.toPrecision(4))} ${coin}`);
  L.push(SN,`💡 <i>TP1-ə çatanda stopu girişə çək. Heç bir siqnal 100% deyil — yalnız itirə biləcəyin qədər risk et.</i>`,`<i>#${coin} #${r.signal} #${String(r.grade).replace('+','plus')} · ${bakuTime(r.time||Date.now())}</i>`,LN);
  return L.join('\n');
}
function signalKeyboard(r,id){
  const rows=[[{text:'🔕 '+MUTE_HOURS+' saat sus',callback_data:`m|${r.symbol}`},{text:'📊 Radar',callback_data:`r|${r.symbol}`}],[{text:'🛡 Stop → Giriş (izləmə)',callback_data:`b|${id}`}]];
  if(PUBLIC_URL) rows.push([{text:'📱 Dashboard-da aç',url:`${PUBLIC_URL}/?open=${encodeURIComponent(r.symbol)}`}]);
  return {inline_keyboard:rows};
}

async function getBalance(){const d=await okxPrivate('GET','/api/v5/account/balance');return d?.[0]||null;}
async function getTickerPrice(symbol){const d=await okxPublic('/api/v5/market/ticker',{instId:symbol});return d?.[0]?Number(d[0].last):null;}
async function getOpenPositions(){const d=await okxPrivate('GET','/api/v5/account/positions',{instType:'SWAP'});state.positions=d||[];return state.positions.filter(p=>Number(p.pos||0)!==0);}
async function setLeverage(instId,lever=DEFAULT_LEVERAGE){return okxPrivate('POST','/api/v5/account/set-leverage',{instId,mgnMode:'cross',lever:String(lever)});}
async function closePosition(symbol){
  if(!TRADING_ENABLED)throw new Error('TRADING_ENABLED=false');
  const positions=await getOpenPositions();
  const p=positions.find(x=>x.instId===symbol && Number(x.pos)!==0);
  if(!p)throw new Error(`Açıq mövqe yoxdur: ${symbol}`);
  const size=Math.abs(Number(p.pos));
  const side=Number(p.pos)>0?'sell':'buy';
  const body={instId:symbol,tdMode:'cross',side,ordType:'market',sz:String(size),posSide:'net',reduceOnly:true};
  const res=await okxPrivate('POST','/api/v5/trade/order',body);
  await sendTelegram(`<b>🛑 POSITION CLOSE</b>\n${symbol}\nSize: ${size}\nOrder ID: <code>${res?.[0]?.ordId||'--'}</code>`);
  return res;
}

// Gündəlik equity-i izləyir; itki həddi aşılarsa auto-trade-i dayandırır (kill-switch).
// Hər gün (UTC) ilk çağırışda "günün başlanğıc equity"-si qeyd olunur, sonra hər yoxlamada faiz düşüş hesablanır.
async function checkDailyLossLimit(){
  if(MAX_DAILY_LOSS_PCT<=0) return; // limit deaktiv edilib
  try{
    const bal=await getBalance();
    const eq=Number(bal?.totalEq||0);
    if(!eq) return;
    const now=Date.now(), dayMs=24*60*60*1000;
    if(!state.dayStartEquity || now-state.dayStartAt>dayMs){
      state.dayStartEquity=eq; state.dayStartAt=now; state.tradingHalted=false; state.haltReason=null;
      saveState();
      return;
    }
    const dropPct=((state.dayStartEquity-eq)/state.dayStartEquity)*100;
    if(dropPct>=MAX_DAILY_LOSS_PCT && !state.tradingHalted){
      state.tradingHalted=true;
      state.haltReason=`Gündəlik zərər limiti aşıldı: -${dropPct.toFixed(2)}% (limit ${MAX_DAILY_LOSS_PCT}%)`;
      saveState();
      await sendTelegram(`<b>🛑 KILL-SWITCH AKTİVLƏŞDİ</b>\n${state.haltReason}\nAuto-trade dayandırıldı. Manual olaraq /resume ilə skaneri işə sala bilərsən, amma auto-trade yalnız növbəti gün equity sıfırlanandan sonra bərpa olunur.`);
    }
  }catch(e){ state.lastError='dailyLossCheck: '+e.message; }
}

async function executeTrade(symbol,r){
  if(!TRADING_ENABLED)throw new Error('TRADING_ENABLED=false');
  if(state.tradingHalted)throw new Error(`Trading halted: ${state.haltReason||'kill-switch active'}`);
  await checkDailyLossLimit();
  if(state.tradingHalted)throw new Error(`Trading halted: ${state.haltReason||'kill-switch active'}`);
  // Eyni simvolda artıq açıq mövqe varsa, üstünə əlavə order göndərmə (double-up qarşısı)
  const openPositions=await getOpenPositions();
  if(openPositions.some(p=>p.instId===symbol && Number(p.pos||0)!==0)){
    throw new Error(`${symbol} üçün artıq açıq mövqe var — yeni order göndərilmədi`);
  }
  // Slippage qoruması: siqnal analiz olunandan icra anına qədər qiymət çox dəyişibsə, order göndərmə
  // (bazar sürətlə hərəkət edəndə köhnə SL/TP hesablamalarına əsasən market order açmaq riskli olur)
  try{
    const live=await getTickerPrice(symbol);
    if(live){
      const movePct=Math.abs(live-r.price)/r.price*100;
      if(movePct>MAX_SLIPPAGE_PCT){
        throw new Error(`Slippage limiti aşıldı: siqnal ${fmt(r.price)}, cari ${fmt(live)} (${movePct.toFixed(2)}% > ${MAX_SLIPPAGE_PCT}%)`);
      }
    }
  }catch(e){ if(String(e.message).includes('Slippage')) throw e; console.warn(`[trade] ${symbol}: ticker alınmadı (${e.message}), slippage qoruması işləmədi`); }
  const bal=await getBalance();const avail=Number(bal?.details?.find(x=>x.ccy==='USDT')?.availEq||0);if(avail<=0)throw new Error('No available USDT');
  const inst=state.instruments.get(symbol);if(!inst)throw new Error(`Instrument metadata missing: ${symbol}`);
  const riskUSDT=avail*RISK_PER_TRADE,stopDist=Math.abs(r.price-r.sl);if(!stopDist)throw new Error('Invalid stop distance');
  const ctVal=Number(inst.ctVal||0);if(!ctVal)throw new Error(`Missing ctVal for ${symbol}`);
  const lot=Number(inst.lotSz||1),min=Number(inst.minSz||lot);let contracts=riskUSDT/(stopDist*ctVal);contracts=Math.floor(contracts/lot+1e-9)*lot;contracts=+contracts.toFixed(8);if(contracts<min)throw new Error(`${symbol}: minimum order (${min}) risk limitini aşır, order göndərilmədi`);
  const atrPct=(r.atr!=null&&r.price)?(r.atr/r.price*100):null;
  const leverage=resolveLeverage(symbol,r.confidence,atrPct);
  await setLeverage(symbol,leverage);
  const side=r.signal==='LONG'?'buy':'sell';
  const body={instId:symbol,tdMode:'cross',side,ordType:'market',sz:String(contracts),posSide:'net',attachAlgoOrds:[{tpTriggerPx:String(r.tp2),tpOrdPx:'-1',tpTriggerPxType:'mark',slTriggerPx:String(r.sl),slOrdPx:'-1',slTriggerPxType:'mark'}]};
  const res=await okxPrivate('POST','/api/v5/trade/order',body);
  const ordId=res?.[0]?.ordId;
  if(res?.[0]?.sCode && res[0].sCode!=='0'){
    // OKX order-i qəbul etmədi (rədd etdi) — bunu sükutla keçmə, aydın xəbərdarlıq göndər
    await sendTelegram(`<b>⚠️ ORDER REJECTED</b>\n${symbol} ${r.signal}\nCode: ${res[0].sCode}\nMsg: ${res[0].sMsg||'--'}`);
    throw new Error(`OKX rejected order: ${res[0].sMsg||res[0].sCode}`);
  }
  await sendTelegram(`<b>🚀 ORDER SENT</b>\n${symbol}\n${r.signal}\nSize: ${contracts}\nLeverage: ${leverage}x\nEntry ref: ${fmt(r.price)}\nSL: ${fmt(r.sl)}\nTP2: ${fmt(r.tp2)}\nOrder ID: <code>${ordId||'--'}</code>`);
  return res;
}

// Əl ilə / 15 dəq / 1 saat / 4 saat virtual test (real order YOXDUR). Söndürmək üçün QUICK_TEST=false
const QUICK_TEST=!/^(0|false|off)$/i.test(process.env.QUICK_TEST||'true');
const quick=createQuickTest({getPrice:getTickerPrice,send:sendTelegram,fee:PAPER_FEE,slip:PAPER_SLIP,onChange:()=>saveState()});

// Treyder rejimi (virtual): yalnız güclü siqnal, stop + 2R hədəf, 1% risk
const trader=createTrader({send:sendTelegram,maxOpen:Number(process.env.TRADER_MAX_OPEN||10),fee:PAPER_FEE,slip:PAPER_SLIP,expireH:TRACK_EXPIRE_H,onChange:()=>saveState()});

// Böyük siqnal (30m·1H·4H·1W): coin testlərini süzür və dəyişəndə Telegram-a yazır
const bigOf=(symbol,now)=>bigSignal(getCandles,symbol,now);
const big=createBigNotifier({send:sendTelegram,signalOf:bigOf,onChange:()=>saveState()});

// Deriv DEMO hesabında CALL/PUT. Açar yalnız Railway Variables-da saxlanılır, loga yazılmır.
const derivDemo=createDerivDemo({token:process.env.DERIV_TOKEN||'',appId:process.env.DERIV_TRADE_APP_ID||'',send:sendTelegram,onChange:()=>saveState()});

// Test sistemi: hər müddətin öz analizi, öz açılışı, öz bağlanışı
const planner=createPlanner({
  analyzeFrame:(symbol,tf,now)=>frame30(getCandles,symbol,now),   // vaxtlı testlər: 30m·1H·4H·7g analizi
  levelsOf:symbol=>prevLevels(getCandles(symbol,MACRO_TF)),
  bigOf:(symbol,now)=>bigOf(symbol,now).side,
  start:(...a)=>quick.start(...a),cost:2*(PAPER_FEE+PAPER_SLIP),onError:e=>{state.lastError='planner: '+e.message;}
});

const manual=createManual({send:sendTelegram,fee:PAPER_FEE,slip:PAPER_SLIP,onChange:()=>saveState()});

async function scan(){
  if(TRADING_ENABLED) await checkDailyLossLimit();
  try{
    for(const t of resolveTracked()) await sendTelegram(`💰 <b>BAĞLA: ${prettySymbol(t.symbol)} ${t.signal}</b>\nGiriş <code>${fmt(t.entry)}</code> → indi <code>${fmt(t.exit)}</code>\nKomissiyadan sonra: <b>+${t.net.toFixed(2)}%</b> (leveragesiz)\nƏllə açmısınızsa, bağlayın.`);
  }catch(e){ state.lastError='resolveTracked: '+e.message; }
  try{ trader.resolve(getCandles); }catch(e){ state.lastError='trader: '+e.message; }
  try{ manual.resolve(getCandles); }catch(e){ state.lastError='manual: '+e.message; }
  if(!state.scannerEnabled)return;                       // /stop: açıq siqnalların izlənməsi yuxarıda davam edir
  if(QUICK_TEST)planner.run(activeSymbols).then(()=>saveState()).catch(e=>{state.lastError='planner: '+e.message;});
  derivDemo.run().catch(e=>{state.lastError='deriv: '+e.message;});
  big.run(activeSymbols).catch(e=>{state.lastError='big: '+e.message;});
  for(const symbol of activeSymbols){
    try{
      const r=await fullAnalysis(symbol); if(!r)continue;
      state.lastAnalysis.set(symbol,r);
      if(r.signal==='WAIT'){                                // WAIT Telegram-ı doldurmur; radar-da görünür
        // istəyə görə (WATCH_NOTIFY=true): siqnala yaxınlaşan coin barədə erkən xəbər
        const k='watch|'+symbol, t=Date.now();
        if(WATCH_NOTIFY&&r.watch&&!isMuted(symbol)&&!newsBlock(t)&&t-(state.lastSignalAt.get(k)||0)>=SIGNAL_COOLDOWN_MIN*60000){
          state.lastSignalAt.set(k,t); await sendTelegram(signalMessage(r));
        }
        continue;
      }
      if(!passesStrictFilter(r))continue;                 // radar < 80 və ya 1D trendin əksinə
      const now=Date.now();
      if(isMuted(symbol))continue;                         // istifadəçi 🔕 ilə susdurub
      if(newsBlock(now))continue;                          // yüksək təsirli xəbər pəncərəsi
      const open=state.tracked.find(t=>t.symbol===symbol&&t.status==='open');
      if(open&&open.signal===r.signal)continue;           // eyni istiqamətdə artıq açıq siqnal var
      const lastAt=state.lastSignalAt.get(symbol)||0;
      const cooldownMin=symbol===BTC_SYMBOL?BTC_COOLDOWN_MIN:SIGNAL_COOLDOWN_MIN;
      if(now-lastAt<cooldownMin*60000)continue;
      // Stop-dan sonra bu simvolda bir müddət yeni siqnal yoxdur (yan bazarda ardıcıl itkinin qarşısı)
      const lastClosed=[...state.tracked].reverse().find(t=>t.symbol===symbol&&t.status==='closed');
      if(lastClosed&&lastClosed.result==='SL'&&now-lastClosed.closedAt<LOSS_LOCKOUT_MIN*60000)continue;
      const council=councilVote(getCandles,symbol,r.signal,r.price,r.levels,now);
      r.council=council;
      if(council.yes<COUNCIL_MIN)continue;               // şura razı deyil
      const id=`${symbol}-${now}`;
      const item={id,symbol,signal:r.signal,confidence:r.confidence,grade:r.grade,price:r.price,sl:r.sl,tp1:r.tp1,tp2:r.tp2,tp3:r.tp3,rr:r.rr,atr:r.atr,
        time:now,aligned:r.radar.aligned,total:r.radar.total,layers:r.radar.layers.map(x=>({s:x.s,v:x.v}))};
      state.signals.unshift(item);state.signals=state.signals.slice(0,200);
      const paper=paperOpen(r.price,r.sl); r.paperInfo=paper; r.time=now;
      state.tracked.push({id,symbol,signal:r.signal,entry:r.price,sl:r.sl,tp1:r.tp1,tp2:r.tp2,tp3:r.tp3,t:now,grade:r.grade,confidence:r.confidence,status:'open',tp1Hit:false,...(paper?{paper}:{})});
      state.tracked=state.tracked.slice(-500);
      state.lastSignalAt.set(symbol,now);
      await sendTelegram(signalMessage(r),{reply_markup:signalKeyboard(r,id)});
      saveState();
      trader.tryOpen(symbol,r);   // Treyder göndərilən hər siqnalı götürür (ən çox TRADER_MAX_OPEN mövqe, default 10)
      if(r.confidence>=MIN_CONFIDENCE&&AUTO_TRADE&&TRADING_ENABLED){
        try{const openPos=await getOpenPositions();if(openPos.length<MAX_OPEN_POSITIONS)await executeTrade(symbol,r);}
        catch(e){state.lastError='auto-trade: '+e.message;await sendTelegram(`⚠️ Auto-trade icra olunmadı (${prettySymbol(symbol)}): ${e.message}`);}
      }
    }catch(e){state.lastError=e.message;}
  }
  broadcast({type:'scanner',signals:state.signals.slice(0,30),radar:radarList(),stats:computeStats(),server:publicState()});
}

function publicState(){return{online:state.online,scannerEnabled:state.scannerEnabled,uptime:Date.now()-state.startedAt,lastMarketUpdate:state.lastMarketUpdate,lastError:state.lastError,signals:state.signals.slice(0,30),symbols:activeSymbols,liveTrading:TRADING_ENABLED,autoTrade:AUTO_TRADE,demo:DEMO,wsConnected:state.wsConnected,tradingHalted:state.tradingHalted,haltReason:state.haltReason,minRadar:MIN_SIGNAL_RADAR,minConfidence:MIN_CONFIDENCE,timeframes:TIMEFRAMES,paper:PAPER_ENABLED,newsFilter:NEWS_FILTER,newsBlock:(()=>{const e=newsBlock();return e?{title:e.title,t:e.t,until:e.t+NEWS_WINDOW_MIN*60000}:null;})(),nextNews:nextNews(),muted:[...state.muted.entries()].filter(([,u])=>u>Date.now())};}
function broadcast(data){const s=JSON.stringify(data);for(const ws of state.clients){if(ws.readyState===WebSocket.OPEN)ws.send(s);}}

let wsEverConnected=false;
function connectMarketWS(){
  const ws=new WebSocket(OKX_WS);
  ws.on('open',async()=>{
    const wasReconnect=wsEverConnected;
    state.wsConnected=true;wsEverConnected=true;
    ws.send(JSON.stringify({op:'subscribe',args:activeSymbols.flatMap(instId=>[...TIMEFRAMES,MACRO_TF,WEEK_TF].map(channel=>({channel:`candle${channel}`,instId})))}));
    broadcast({type:'state',...publicState()});
    if(wasReconnect){
      // Qırılma müddətində yaranan şam boşluğunu doldur (əks halda analiz köhnə/natamam data üzərində qalır)
      for(const s of activeSymbols)for(const tf of [...TIMEFRAMES,MACRO_TF,WEEK_TF]){
        try{await fetchCandleHistory(s,tf);}catch(e){}
        await new Promise(r=>setTimeout(r,150));
      }
    }
  });
  ws.on('message',raw=>{try{const j=JSON.parse(raw);if(!j.data||!j.arg?.instId)return;const symbol=j.arg.instId;const channel=j.arg.channel.replace('candle','');for(const k of j.data){const x={t:+k[0],o:+k[1],h:+k[2],l:+k[3],c:+k[4],v:+k[5],confirm:+k[8]};let a=state.candles.get(key(symbol,channel))||[];const i=a.findIndex(z=>z.t===x.t);if(i>=0)a[i]=x;else a.push(x);state.candles.set(key(symbol,channel),a.sort((p,q)=>p.t-q.t).slice(-1000));state.lastMarketUpdate=Date.now();} }catch(e){state.lastError=e.message;}});
  ws.on('close',()=>{state.wsConnected=false;broadcast({type:'state',...publicState()});setTimeout(connectMarketWS,3000);});
  ws.on('error',()=>ws.close());
}

async function handleCallback(cq){
  const answer=(text)=>telegram('answerCallbackQuery',{callback_query_id:cq.id,text,show_alert:false});
  if(!TELEGRAM_CHAT_ID||String(cq.message?.chat?.id)!==String(TELEGRAM_CHAT_ID)) return answer('İcazə yoxdur');
  const [k,arg]=String(cq.data||'').split('|');
  if(k==='m'){ state.muted.set(arg,Date.now()+MUTE_HOURS*3600000); saveState(); return answer(`${prettySymbol(arg)} ${MUTE_HOURS} saat susdurulub`); }
  if(k==='b'){
    const t=state.tracked.find(x=>x.id===arg);
    if(!t||t.status!=='open') return answer('Bu siqnal artıq bağlanıb');
    t.be=true; t.beAt=Date.now(); saveState();
    return answer('İzləmə: TP1-dən sonra giriş qiymətinə qayıdarsa "BE" sayılacaq. Real mövqedə stopu özün dəyiş.');
  }
  if(k==='r'){ await answer('Radar göndərilir'); const r=state.lastAnalysis.get(arg); return sendTelegram(r?signalMessage(r):'Bu coin üçün data yoxdur.'); }
  return answer('');
}
async function telegramLoop(){
  if(!TELEGRAM_TOKEN){console.error('[telegram] Polling başlamadı: TELEGRAM_BOT_TOKEN boşdur');return;}
  if(state.telegramRunning)return;
  state.telegramRunning=true;
  console.log('[telegram] Uzun-polling (getUpdates) başladı — mesajlar gözlənilir...');
  while(state.telegramRunning){
    try{
      const j=await telegram('getUpdates',{offset:state.telegramOffset+1,timeout:30,allowed_updates:['message','callback_query']});
      if(!j || j.ok===false){
        // telegram() artıq xətanı loglayıb — burda sadəcə həddindən artıq sürətli təkrarlanmasının qarşısını alırıq
        await new Promise(r=>setTimeout(r,3000));
        continue;
      }
      for(const u of j.result||[]){
        state.telegramOffset=u.update_id;
        if(u.callback_query){ try{await handleCallback(u.callback_query);}catch(e){state.lastError='callback: '+e.message;} continue; }
        const msg=u.message;
        if(!msg?.text)continue;
        console.log(`[telegram] Mesaj alındı: chat.id=${msg.chat.id} text="${msg.text}"`);
        if(!TELEGRAM_CHAT_ID || String(msg.chat.id)!==String(TELEGRAM_CHAT_ID)){
          console.warn(`[telegram] Mesaj İGNOR edildi — gələn chat.id (${msg.chat.id}) TELEGRAM_CHAT_ID (${TELEGRAM_CHAT_ID}) ilə uyğun gəlmir`);
          continue;
        }
        await handleTelegram(msg.text.trim());
      }
    }catch(e){
      console.error('[telegram] Polling istisna:',e.message);
      state.lastError=e.message;
      await new Promise(r=>setTimeout(r,3000));
    }
  }
}

// Server başlayanda bir dəfə çağrılır: token/chat_id-nin doğru olduğunu TƏSDİQLƏYİR və
// köhnə/unudulmuş webhook varsa avtomatik silir (webhook aktiv olsa getUpdates işləməz).
async function verifyTelegramSetup(){
  if(!TELEGRAM_TOKEN){console.error('[telegram] ❌ TELEGRAM_BOT_TOKEN təyin edilməyib — bot komandaları tamamilə işləməyəcək.');return false;}
  const me=await telegram('getMe',{});
  if(!me || me.ok===false){console.error('[telegram] ❌ TELEGRAM_BOT_TOKEN yanlışdır — Telegram bu tokeni tanımadı.');return false;}
  console.log(`[telegram] ✅ Bot tapıldı: @${me.result.username}`);

  const wh=await telegram('getWebhookInfo',{});
  if(wh?.ok && wh.result?.url){
    console.warn(`[telegram] ⚠️ Aktiv webhook tapıldı (${wh.result.url}) — getUpdates ilə eyni vaxtda işləmir, avtomatik silinir...`);
    await telegram('deleteWebhook',{});
  }

  if(!TELEGRAM_CHAT_ID){console.error('[telegram] ❌ TELEGRAM_CHAT_ID təyin edilməyib — bot heç kimə mesaj göndərə bilməyəcək.');return false;}
  const test=await telegram('sendMessage',{chat_id:TELEGRAM_CHAT_ID,text:'🔧 Telegram bağlantısı yoxlanılır...'});
  if(!test || test.ok===false){
    console.error(`[telegram] ❌ TELEGRAM_CHAT_ID (${TELEGRAM_CHAT_ID}) ilə test mesajı göndərilmədi — code:${test?.error_code} desc:${test?.description}`);
    console.error('[telegram] Düzəliş: bota Telegram-da bir mesaj yaz, sonra https://api.telegram.org/bot<TOKEN>/getUpdates linkindən doğru chat.id-ni tap və Railway Variables-a yaz.');
    return false;
  }
  console.log('[telegram] ✅ Test mesajı uğurla göndərildi — token və chat_id doğrudur.');
  return true;
}
async function handleTelegram(cmd){
  const [c,...args]=cmd.split(/\s+/),name=c.toLowerCase();
  if(name==='/start'||name==='/status')return sendTelegram(`<b>SEYMUR13 ONLINE</b>\nScanner: ${state.scannerEnabled?'🟢':'🔴'}\nTrading: ${TRADING_ENABLED?'🟢':'🔴'}\nAuto trade: ${AUTO_TRADE?'🟢':'🔴'} (min. etibar: ${MIN_CONFIDENCE}%)\nKill-switch: ${state.tradingHalted?`🛑 ${state.haltReason}`:'🟢 aktiv deyil'}\nWS: ${state.wsConnected?'🟢':'🔴'}\nUptime: ${Math.floor((Date.now()-state.startedAt)/3600000)}h\n\nManual giriş üçün: /open SYMBOL LONG|SHORT CONFIRM`);
  if(name==='/ikili'||name==='/binary'){
    const tfArg=args.length?normTf(args.at(-1)):null, tf=tfArg||'5m', q=(tfArg?args.slice(0,-1):args).join(' ');
    if(!q) return sendTelegram('İstifadə: <code>/ikili usd cad 5m</code>\nZaman dilimi: 1m 3m 5m 15m 30m 1h 4h');
    try{ return sendTelegram(binaryMessage(await binaryScan(q,tf))); }catch(e){ return sendTelegram('⚠️ '+e.message); }
  }
  if(name==='/test'){
    let s=(args[0]||'BTC').toUpperCase(); if(!s.includes('-'))s+='-USDT-SWAP';
    const side=(args[1]||'LONG').toUpperCase();
    if(!activeSymbols.includes(s)||!['LONG','SHORT'].includes(side))return sendTelegram('İstifadə: /test BTC LONG  (və ya SHORT)');
    if(!await quick.start(s,side,Number(args[2])||null))return sendTelegram(`${s} üzrə test açılmadı (bəlkə artıq açıqdır).`);
    return;
  }
  if(name==='/netice')return sendTelegram(quick.summary()+'\n\n'+derivDemo.summary());
  if(name==='/treyder')return sendTelegram(trader.summary());
  if(name==='/sifirla'){
    if((args[0]||'').toUpperCase()!=='TAM')return sendTelegram('Bütün nəticələr (siqnallar, testlər, Treyder) silinəcək. Təsdiq üçün: /sifirla TAM');
    resetResults();
    return sendTelegram('✅ Bütün nəticələr 0-dan başladı.');
  }
  if(name==='/radar'){
    const L=radarList().slice(0,6); if(!L.length) return sendTelegram('Radar hələ boşdur.');
    return sendTelegram([LN,'📡 <b>RADAR — ən güclü 6</b>',LN,...L.map(x=>`${x.signal!=='WAIT'?(x.dir==='LONG'?'🟢':'🔴'):(x.watch?'🎯':'⚪')} <b>${prettySymbol(x.symbol)}</b>  ${x.confidence}  ${pctBar(x.confidence,8)}  ${x.radar.aligned}/${x.radar.total}${x.dir?'  '+x.dir:''}`),LN].join('\n'));
  }
  if(name==='/stats'){
    const st=computeStats(), p=st.paper;
    return sendTelegram([LN,'📊 <b>REAL NƏTİCƏLƏR</b>',LN,`Bağlanıb: <b>${st.closed}</b>  ·  ✅ ${st.wins}  ❌ ${st.losses}  ➖ ${st.be}`,`Uğur faizi: <b>${st.winRate==null?'–':st.winRate+'%'}</b>  ·  💰 erkən: ${st.early}`,`Komissiyadan sonra cəmi: <b>${st.netPct>=0?'+':''}${st.netPct}%</b>`,`Gözlənti: <b>${st.expectancyR==null?'–':st.expectancyR+'R'}</b>  ·  Cəmi: <b>${st.totalR}R</b>`,
      p.enabled?`${SN}\n📒 Paper hesab: <b>${p.equity}</b> USDT (${p.pnl>=0?'+':''}${p.pnlPct}%)  ·  maks. çəkilmə ${p.maxDrawdownPct}%`:'',st.sampleOk?'':'⚠️ <i>Nümunə 30-dan azdır — hələ etibarlı deyil.</i>',LN].filter(Boolean).join('\n'));
  }
  if(name==='/mute'){ const s=(args[0]||'').toUpperCase(); if(!s) return sendTelegram('İstifadə: /mute BTC-USDT-SWAP'); state.muted.set(s,Date.now()+MUTE_HOURS*3600000); saveState(); return sendTelegram(`🔕 ${prettySymbol(s)} ${MUTE_HOURS} saat susdurulub.`); }
  if(name==='/stop'){state.scannerEnabled=false;return sendTelegram('🛑 Scanner dayandırıldı.');}
  if(name==='/resume'||name==='/startscan'){state.scannerEnabled=true;return sendTelegram('🟢 Scanner aktivdir.');}
  if(name==='/signals')return sendTelegram(state.signals.slice(0,5).map(x=>signalMessage(x)).join('\n\n')||'Siqnal yoxdur.');
  if(name==='/positions'){try{const p=await getOpenPositions();return sendTelegram(p.map(x=>`${x.instId} ${x.posSide||'net'} size=${x.pos} avg=${x.avgPx} upl=${x.upl}`).join('\n')||'Açıq mövqe yoxdur.');}catch(e){return sendTelegram('OKX: '+e.message);}}
  if(name==='/balance'){try{const b=await getBalance();return sendTelegram(`USDT equity: ${b?.totalEq||'--'}\nAvailable: ${b?.details?.find(x=>x.ccy==='USDT')?.availEq||'--'}`);}catch(e){return sendTelegram('OKX: '+e.message);}}
  if(name==='/analyse'||name==='/analyze'){const s=args[0]||activeSymbols[0];const r=await fullAnalysis(s);return sendTelegram(r?signalMessage(r):'Analiz üçün kifayət qədər data yoxdur.');}
  if(name==='/close'){const s=args[0];if(!s)return sendTelegram('İstifadə: /close BTC-USDT-SWAP');try{await closePosition(s);return;}catch(e){return sendTelegram('Close xətası: '+e.message);}}
  // === Manual giriş: 72% (MIN_CONFIDENCE) həddini gözləmədən İSTƏNİLƏN VAXT özün AL/SAT aça bilərsən ===
  // Botun avtomatik ticarəti (AUTO_TRADE) hələ də yalnız MIN_CONFIDENCE-dən yuxarı siqnallarda işə düşür —
  // bu komanda YALNIZ sənin əl ilə, şüurlu şəkildə açdığın mövqelər üçündür. Səhvən basmamaq üçün
  // sonuna mütləq "CONFIRM" yazmalısan.
  if(name==='/open'){
    const s=(args[0]||'').toUpperCase(), side=(args[1]||'').toUpperCase(), confirm=(args[2]||'').toUpperCase();
    if(!s||!['LONG','SHORT'].includes(side))return sendTelegram('İstifadə: /open BTC-USDT-SWAP LONG CONFIRM  (və ya SHORT)\nBu, etibar faizindən (72%) asılı olmadan DƏRHAL manual sifariş göndərir.');
    if(!activeSymbols.includes(s))return sendTelegram(`Naməlum simvol: ${s}\nAktiv simvollar: ${activeSymbols.join(', ')}`);
    if(!TRADING_ENABLED)return sendTelegram('TRADING_ENABLED=false — real ticarət server tərəfdə deaktivdir, açıla bilməz.');
    if(confirm!=='CONFIRM')return sendTelegram(`⚠️ Bu, real pulla ${side} mövqeyi açacaq (${s}).\nƏmin olduğunu təsdiqləmək üçün sonuna "CONFIRM" əlavə edib yenidən göndər:\n/open ${s} ${side} CONFIRM`);
    try{
      const r=await fullAnalysis(s);
      if(!r)return sendTelegram('Kifayət qədər data yoxdur, bir az sonra yenidən yoxla.');
      const lv=directionalLevels(getCandles(s,'15m'),side);
      if(!lv||lv.sl==null)return sendTelegram('SL/TP hesablamaq üçün kifayət qədər şam datası yoxdur (15m).');
      const manual={...r,signal:side,price:lv.price,sl:lv.sl,tp1:lv.tp1,tp2:lv.tp2,tp3:lv.tp3,rr:lv.rr};
      if(r.confidence<MIN_CONFIDENCE){
        await sendTelegram(`⚠️ DİQQƏT: Hazırkı etibar faizi ${r.confidence}% — tövsiyə olunan minimumdan (${MIN_CONFIDENCE}%) aşağıdır.\nBu, botun özünün seçdiyi güclü siqnal deyil, sənin manual qərarındır. Risk sənin üzərindədir — davam edilir...`);
      }
      await executeTrade(s,manual);
    }catch(e){return sendTelegram('Manual open xətası: '+e.message);}
    return;
  }
  return sendTelegram('Komandalar: /radar /stats /signals /status /ikili usd cad 5m /mute BTC-USDT-SWAP /analyse BTC-USDT-SWAP /positions /balance /open BTC-USDT-SWAP LONG CONFIRM /close BTC-USDT-SWAP /stop /resume');
}

const app=express();app.use(express.json());app.use((req,res,next)=>{res.setHeader('Access-Control-Allow-Origin',process.env.CORS_ORIGIN||'*');res.setHeader('Access-Control-Allow-Headers','Content-Type, X-API-Key');res.setHeader('Access-Control-Allow-Methods','GET,POST,OPTIONS');if(req.method==='OPTIONS')return res.sendStatus(204);next();});

// === Auth: pul/mövqe ilə bağlı (state-dəyişdirən) endpoint-lər ADMIN_API_KEY tələb edir ===
// CORS_ORIGIN "*"-a açıq olsa belə, açar olmadan heç kim trade/close/scanner sorğusu göndərə bilməz.
// ADMIN_API_KEY təyin edilməyibsə, bu endpoint-lər tamamilə bağlıdır (fail-safe: default qapalı).
function requireAdmin(req,res,next){
  if(!ADMIN_API_KEY) return res.status(503).json({error:'ADMIN_API_KEY server-də təyin edilməyib — bu endpoint deaktivdir'});
  const key=req.get('X-API-Key')||'';
  const a=Buffer.from(key), b=Buffer.from(ADMIN_API_KEY);
  if(a.length!==b.length || !crypto.timingSafeEqual(a,b)) return res.status(401).json({error:'unauthorized'});
  next();
}

app.get('/api/health',(req,res)=>res.json(publicState()));
app.post('/api/notify',requireAdmin,async(req,res)=>{try{const text=String(req.body?.text||'').slice(0,3900);if(!text)return res.status(400).json({error:'text is required'});await sendTelegram(text);res.json({ok:true});}catch(e){res.status(400).json({error:e.message});}});
app.get('/api/state',(req,res)=>res.json(publicState()));
app.get('/api/analyze/:symbol',async(req,res)=>{try{const r=await fullAnalysis(req.params.symbol.toUpperCase());res.json(r||{error:'not enough data'});}catch(e){res.status(500).json({error:e.message});}});
// Dərin BTC paneli: multi-timeframe siqnal + funding rate + open interest bir sorğuda
app.get('/api/btc',async(req,res)=>{
  try{
    if(!state.fundingRate.has(BTC_SYMBOL)) await fetchFundingAndOI(BTC_SYMBOL);
    const r=await fullAnalysis(BTC_SYMBOL);
    res.json(r||{error:'not enough data'});
  }catch(e){res.status(500).json({error:e.message});}
});
// Qrafik üçün OKX-dan gəlmiş, serverdə saxlanılan şam datası (client birbaşa OKX-a getməsin)
app.get('/api/candles/:symbol/:tf',(req,res)=>{
  const symbol=req.params.symbol.toUpperCase(), tf=req.params.tf;
  res.json(getCandles(symbol,tf));
});
app.post('/api/reset',requireAdmin,(req,res)=>{resetResults();res.json({ok:true});});
app.post('/api/scanner',requireAdmin,(req,res)=>{state.scannerEnabled=!!req.body.enabled;res.json(publicState());});
app.post('/api/trade',requireAdmin,async(req,res)=>{try{const{symbol,side}=req.body;if(!symbol||!['LONG','SHORT'].includes(side))return res.status(400).json({error:'symbol and side (LONG|SHORT) required'});if(!activeSymbols.includes(symbol))return res.status(400).json({error:'unknown symbol'});const r=await fullAnalysis(symbol);if(!r||r.signal!==side)return res.status(400).json({error:'Signal does not confirm requested side'});if(!TRADING_ENABLED)return res.status(403).json({error:'TRADING_ENABLED=false'});const out=await executeTrade(symbol,r);res.json({ok:true,out});}catch(e){res.status(400).json({error:e.message});}});
app.get('/api/balance',requireAdmin,async(req,res)=>{try{res.json(await getBalance());}catch(e){res.status(400).json({error:e.message});}});
app.get('/api/positions',requireAdmin,async(req,res)=>{try{res.json(await getOpenPositions());}catch(e){res.status(400).json({error:e.message});}});
app.post('/api/close',requireAdmin,async(req,res)=>{try{if(!TRADING_ENABLED)return res.status(403).json({error:'TRADING_ENABLED=false'});const out=await closePosition(String(req.body.symbol||'').toUpperCase());res.json({ok:true,out});}catch(e){res.status(400).json({error:e.message});}});

// === Dashboard-u eyni serverdən təqdim et (yalnız konkret fayllar — .env və server.js heç vaxt açılmır) ===
const __dir=path.dirname(fileURLToPath(import.meta.url));
for(const [route,file] of [['/','index.html'],['/index.html','index.html'],['/manifest.json','manifest.json'],['/sw.js','sw.js'],['/icon-192.png','icon-192.png'],['/icon-512.png','icon-512.png']]){
  app.get(route,(req,res)=>{ const p=path.join(__dir,file); if(!fs.existsSync(p))return res.status(404).end(); res.sendFile(p); });
}
app.get('/api/export.csv',(req,res)=>{
  const q=v=>`"${String(v??'').replace(/"/g,'""')}"`;
  const head=['vaxt_utc','simvol','istiqamet','derece','radar','giris','stop','tp1','tp2','tp3','status','netice','R','paper_pnl_usdt'];
  const rows=state.tracked.slice().sort((a,b)=>b.t-a.t).map(t=>[new Date(t.t).toISOString(),t.symbol,t.signal,t.grade,t.confidence,t.entry,t.sl,t.tp1,t.tp2,t.tp3,t.status,t.result||'',t.r??'',t.pnl??''].map(q).join(','));
  res.setHeader('Content-Type','text/csv; charset=utf-8'); res.setHeader('Content-Disposition','attachment; filename="seymur13-siqnallar.csv"');
  res.send('\ufeff'+[head.join(','),...rows].join('\n'));
});
// ===== İkili opsion (Deriv) =====
let binHits=[];
const binOk=()=>{ const n=Date.now(); binHits=binHits.filter(t=>n-t<60000); if(binHits.length>=40) return false; binHits.push(n); return true; };
app.get('/api/binary/scan',async(req,res)=>{
  if(!binOk()) return res.status(429).json({error:'Çox sorğu — bir az gözlə'});
  try{ res.json(await binaryScan(String(req.query.q||'').slice(0,40),String(req.query.tf||'5m'))); }catch(e){ res.status(400).json({error:e.message}); }
});
const binRadar=createBinaryRadar();
app.get('/api/binary/radar',async(req,res)=>{ try{ res.json(await binRadar()); }catch(e){ res.status(502).json({error:e.message}); } });
app.get('/api/binary/watch',async(req,res)=>{
  if(!binOk()) return res.status(429).json({error:'Çox sorğu — bir az gözlə'});
  try{ res.json(await binaryWatch(String(req.query.tf||'5m'))); }catch(e){ res.status(400).json({error:e.message}); }
});
app.get('/api/binary/symbols',async(req,res)=>{ try{ const r=await resolveSymbol(String(req.query.q||'').slice(0,40)); res.json({best:r.best,alternatives:r.alternatives}); }catch(e){ res.status(400).json({error:e.message}); } });
app.get('/api/radar',(req,res)=>res.json({time:Date.now(),min:MIN_SIGNAL_RADAR,list:radarList()}));
app.get('/api/quick',async(req,res)=>{
  const d=quick.data();
  d.open=await Promise.all(d.open.map(async o=>{ if(o.min) return o; let price=null; try{ price=await getTickerPrice(o.symbol); }catch{} return {...o,price}; }));
  res.json(d);
});
app.post('/api/quick/close',requireAdmin,async(req,res)=>{
  const ok=await quick.closeNow(String(req.body.symbol||'').toUpperCase(),Number(req.body.min));
  ok?res.json({ok:true}):res.status(400).json({error:'Bağlanmadı: əməliyyat tapılmadı və ya qiymət alınmadı'});
});
app.post('/api/trader/close',requireAdmin,async(req,res)=>{
  const symbol=String(req.body.symbol||'').toUpperCase();
  let price=null; try{ price=await getTickerPrice(symbol); }catch{}
  trader.closeNow(symbol,price)?res.json({ok:true}):res.status(400).json({error:'Bağlanmadı: mövqe tapılmadı və ya qiymət alınmadı'});
});
// Əl ilə virtual əməliyyat (birjaya order getmir)
const tickerOrNull=async s=>{ try{ return await getTickerPrice(s); }catch{ return null; } };
app.get('/api/manual',async(req,res)=>{
  const d=manual.data();
  d.open=await Promise.all(d.open.map(async p=>manual.live(p,await tickerOrNull(p.symbol))));
  res.json(d);
});
app.post('/api/manual/open',requireAdmin,async(req,res)=>{
  const symbol=String(req.body.symbol||'').toUpperCase();
  if(!activeSymbols.includes(symbol))return res.status(400).json({error:'Coin siyahıda yoxdur'});
  try{ const {side,margin,lev,stopPct}=req.body; res.json({ok:true,pos:manual.add({symbol,side,margin,lev,stopPct,price:await tickerOrNull(symbol)})}); }
  catch(e){ res.status(400).json({error:e.message}); }
});
app.post('/api/manual/close',requireAdmin,async(req,res)=>{
  const p=manual.find(String(req.body.id||''));
  if(!p)return res.status(400).json({error:'Mövqe tapılmadı'});
  manual.close(p.id,await tickerOrNull(p.symbol))?res.json({ok:true}):res.status(400).json({error:'Bağlanmadı: qiymət alınmadı'});
});
app.get('/api/deriv',(req,res)=>res.json(derivDemo.data()));
app.get('/api/trader',async(req,res)=>{
  const d=trader.data();
  d.open=await Promise.all(d.open.map(async p=>{ let price=null; try{ price=await getTickerPrice(p.symbol); }catch{} return trader.live(p,price); }));
  res.json(d);
});
app.get('/api/stats',(req,res)=>res.json(computeStats()));
app.get('/api/signals',(req,res)=>{
  const byId=new Map(state.tracked.map(t=>[t.id,t]));
  res.json(state.signals.slice(0,100).map(s=>{const t=byId.get(s.id);return {...s,status:t?.status||'unknown',result:t?.result||null,tp1Hit:!!t?.tp1Hit,r:t?.r??null,pnl:t?.pnl??null,be:!!t?.be,closedAt:t?.closedAt||null};}));
});

const server=app.listen(PORT,async()=>{console.log(`SEYMUR13 server on :${PORT}`);await initDb();await loadState();if(!ADMIN_API_KEY)console.warn('XƏBƏRDARLIQ: ADMIN_API_KEY təyin edilməyib — /api/trade, /api/close, /api/scanner, /api/balance, /api/positions, /api/notify deaktiv olacaq.');try{if(AUTO_TOP30){symbols=await discoverTop30();if(!symbols.includes(BTC_SYMBOL))symbols.unshift(BTC_SYMBOL);console.log('AUTO_TOP30: OKX-da real həcmə görə seçilən simvollar:',symbols.join(', '));}await loadInstruments();activeSymbols=symbols.filter(s=>state.instruments.has(s));const skipped=symbols.filter(s=>!state.instruments.has(s));if(skipped.length)console.warn('OKX SWAP-da tapılmadı, ötürüldü:',skipped.join(', '));for(const s of activeSymbols)for(const tf of [...TIMEFRAMES,MACRO_TF,WEEK_TF]){try{await fetchCandleHistory(s,tf);}catch(e){console.error(`Candle load failed ${s} ${tf}:`,e.message);}await new Promise(r=>setTimeout(r,250));}
    // Başlanğıc təsdiqi — server sükutla "işə düşüb amma heç nə göstərmir" vəziyyətinə düşəndə bunu görmək üçün
    const loadedOk=activeSymbols.filter(s=>getCandles(s,'15m').length>=60);
    const telegramOk=await verifyTelegramSetup();
    if(telegramOk)await sendTelegram(`✅ <b>SEYMUR13 başladı</b>\nİzlənilən: ${activeSymbols.length} simvol\nData yükləndi: ${loadedOk.length}/${activeSymbols.length}\n${loadedOk.length<activeSymbols.length?'⚠️ Bəziləri yüklənmədi — Railway loglarına bax.':''}`);
    connectMarketWS();setInterval(scan,15000);setInterval(async()=>{try{await getOpenPositions();}catch(e){state.lastError=e.message;}},10000);telegramLoop();refreshAllFunding();setInterval(refreshAllFunding,90000);refreshNews();setInterval(refreshNews,6*3600000);setInterval(saveState,20000);}catch(e){state.lastError=e.message;console.error(e);}});
const wss=new WebSocketServer({server,path:'/ws'});wss.on('connection',ws=>{state.clients.add(ws);ws.send(JSON.stringify({type:'state',...publicState()}));ws.on('close',()=>state.clients.delete(ws));});
process.on('SIGTERM',()=>{state.telegramRunning=false;saveState();server.close();});
