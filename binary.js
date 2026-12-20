// SEYMUR13 — İKİLİ OPSİON BÖLMƏSİ (Deriv). Cüt + zaman dilimi yaz → CALL (LONG) / PUT (SHORT) skan.
// Eyni analiz mühərriki (engine.js) istifadə olunur; forex/Deriv-də həcm olmadığı üçün "axın" qrupu çıxarılır.
// Köhnə orionbot-deriv (-kili-option) botundakı Deriv bağlantı məntiqi (iki endpoint, active_symbols, ticks_history) burada saxlanılıb.
import WebSocket from 'ws';
import { analyze, tfState, dirOf, wavg, sgn, clamp } from './engine.js';

const DERIV_APP_ID = process.env.DERIV_APP_ID || '1089';
const DERIV_URLS = process.env.DERIV_WS_URL
  ? [process.env.DERIV_WS_URL]
  : ['wss://api.derivws.com/trading/v1/options/ws/public', `wss://ws.derivws.com/websockets/v3?app_id=${DERIV_APP_ID}`];
const BIN_MIN = Number(process.env.BINARY_MIN_CONFIDENCE || 68);

export const TF_SEC = { '1m':60,'3m':180,'5m':300,'15m':900,'30m':1800,'1h':3600,'4h':14400,'1d':86400 };
const HTF = { '1m':'5m','3m':'15m','5m':'15m','15m':'1h','30m':'4h','1h':'4h','4h':'1d' };
const TRG = { '1m':null,'3m':'1m','5m':'1m','15m':'5m','30m':'5m','1h':'15m','4h':'1h' };
export const BINARY_TFS = ['1m','3m','5m','15m','30m','1h','4h'];
export const normTf = (x) => { const s=String(x||'').trim().toLowerCase().replace('dəq','m').replace('saat','h'); if(/^\d+$/.test(s)) return s+'m'; return TF_SEC[s]?s:null; };

// ---------- Deriv klienti (tək davamlı bağlantı, avtomatik təkrar qoşulma + endpoint növbələnməsi) ----------
class Deriv {
  constructor(){ this.ws=null; this.pending=new Map(); this.seq=1; this.urlIdx=0; this.connecting=null; this.ping=null; }
  connect(){
    if(this.ws && this.ws.readyState===WebSocket.OPEN) return Promise.resolve();
    if(this.connecting) return this.connecting;
    this.connecting=new Promise((resolve,reject)=>{
      const url=DERIV_URLS[this.urlIdx%DERIV_URLS.length]; let done=false;
      const ws=new WebSocket(url);
      const fail=(e)=>{ if(done) return; done=true; this.urlIdx++; try{ws.terminate();}catch{} reject(e instanceof Error?e:new Error(String(e))); };
      const to=setTimeout(()=>fail(new Error('Deriv bağlantısı vaxtında qurulmadı')),8000);
      ws.on('open',()=>{ if(done) return; done=true; clearTimeout(to); this.ws=ws; clearInterval(this.ping);
        this.ping=setInterval(()=>{ if(ws.readyState===WebSocket.OPEN) ws.send(JSON.stringify({ping:1})); },30000); resolve(); });
      ws.on('message',raw=>this.onMsg(raw));
      ws.on('close',()=>{ clearInterval(this.ping); if(this.ws===ws) this.ws=null;
        for(const [,p] of this.pending){ clearTimeout(p.timer); p.reject(new Error('Deriv bağlantısı kəsildi')); } this.pending.clear(); });
      ws.on('error',e=>{ clearTimeout(to); fail(e); });
    }).finally(()=>{ this.connecting=null; });
    return this.connecting;
  }
  onMsg(raw){
    let m; try{ m=JSON.parse(raw); }catch{ return; }
    if(m.msg_type==='ping') return;
    const p=this.pending.get(m.req_id); if(!p) return;
    this.pending.delete(m.req_id); clearTimeout(p.timer);
    if(m.error) p.reject(new Error(m.error.message||'Deriv xətası')); else p.resolve(m);
  }
  async request(payload,timeout=10000){
    for(let attempt=0;attempt<2;attempt++){
      try{ await this.connect(); break; }
      catch(e){ if(attempt===1) throw new Error('Deriv-ə qoşulmaq mümkün olmadı: '+e.message); }
    }
    const id=this.seq++;
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{ this.pending.delete(id); reject(new Error('Deriv cavab vermədi')); },timeout);
      this.pending.set(id,{resolve,reject,timer});
      this.ws.send(JSON.stringify({...payload,req_id:id}));
    });
  }
}
export const deriv = new Deriv();

// ---------- simvol kataloqu + "usd can" tipli sərbəst yazını tanıma ----------
const STATIC = [
  ['frxEURUSD','EUR/USD','forex'],['frxGBPUSD','GBP/USD','forex'],['frxUSDJPY','USD/JPY','forex'],['frxUSDCAD','USD/CAD','forex'],
  ['frxAUDUSD','AUD/USD','forex'],['frxUSDCHF','USD/CHF','forex'],['frxNZDUSD','NZD/USD','forex'],['frxEURGBP','EUR/GBP','forex'],
  ['frxEURJPY','EUR/JPY','forex'],['frxGBPJPY','GBP/JPY','forex'],['frxAUDJPY','AUD/JPY','forex'],['frxEURCAD','EUR/CAD','forex'],
  ['frxEURAUD','EUR/AUD','forex'],['frxEURCHF','EUR/CHF','forex'],['frxGBPAUD','GBP/AUD','forex'],['frxGBPCAD','GBP/CAD','forex'],
  ['frxAUDCAD','AUD/CAD','forex'],['frxCADJPY','CAD/JPY','forex'],['frxCHFJPY','CHF/JPY','forex'],['frxNZDJPY','NZD/JPY','forex'],
  ['frxXAUUSD','Gold/USD','commodities'],['frxXAGUSD','Silver/USD','commodities'],
  ['cryBTCUSD','BTC/USD','cryptocurrency'],['cryETHUSD','ETH/USD','cryptocurrency'],['cryLTCUSD','LTC/USD','cryptocurrency'],
  ['R_10','Volatility 10 Index','synthetic_index'],['R_25','Volatility 25 Index','synthetic_index'],['R_50','Volatility 50 Index','synthetic_index'],
  ['R_75','Volatility 75 Index','synthetic_index'],['R_100','Volatility 100 Index','synthetic_index'],
  ['1HZ10V','Volatility 10 (1s) Index','synthetic_index'],['1HZ25V','Volatility 25 (1s) Index','synthetic_index'],['1HZ50V','Volatility 50 (1s) Index','synthetic_index'],
  ['1HZ75V','Volatility 75 (1s) Index','synthetic_index'],['1HZ100V','Volatility 100 (1s) Index','synthetic_index']
].map(([symbol,name,market])=>({symbol,name,market}));
export const WATCHLIST = ['frxEURUSD','frxUSDCAD','frxGBPUSD','frxUSDJPY','frxAUDUSD','frxXAUUSD','cryBTCUSD','R_100','R_75'];

let catalog=STATIC.slice(), catalogAt=0;
async function loadCatalog(){
  if(Date.now()-catalogAt<3600000) return catalog;
  catalogAt=Date.now();                                  // uğursuz olsa belə saatda 1 dəfədən çox cəhd etmir
  try{
    const m=await deriv.request({active_symbols:'brief'},8000);
    const list=(m.active_symbols||[]).map(s=>({symbol:s.symbol||s.underlying_symbol,name:s.display_name||s.underlying_symbol_name||s.symbol,market:s.market,open:s.exchange_is_open!==0&&s.is_trading_suspended!==1})).filter(x=>x.symbol);
    if(list.length){ const dyn=new Map(list.map(x=>[x.symbol,x])); catalog=[...STATIC.map(x=>({...x,...(dyn.get(x.symbol)||{})})).filter(x=>dyn.has(x.symbol)||!list.length),...list.filter(x=>!STATIC.some(y=>y.symbol===x.symbol))]; }
  }catch{ /* statik siyahı ilə davam */ }
  return catalog;
}
const ALIAS = { can:'cad',canada:'cad',canadian:'cad',kanada:'cad',euro:'eur',avro:'eur',dollar:'usd',dolar:'usd',jap:'jpy',yen:'jpy',yapon:'jpy',pound:'gbp',funt:'gbp',sterlin:'gbp',
  aus:'aud',avstraliya:'aud',swiss:'chf',isvecre:'chf',gold:'xau',qizil:'xau',silver:'xag',gumus:'xag',bitcoin:'btc',ethereum:'eth',litecoin:'ltc',vol:'volatility',volatilite:'volatility' };
const fold=(s)=>String(s).toLowerCase().replace(/ə/g,'e').replace(/ı/g,'i').replace(/ö/g,'o').replace(/ü/g,'u').replace(/ş/g,'s').replace(/ç/g,'c').replace(/ğ/g,'g');
function tokensOf(text){
  let t=fold(text).replace(/\(1s\)/g,' 1s ').split(/[^a-z0-9_]+/).filter(Boolean);
  const out=[];
  for(const w of t){
    let m;
    if((m=/^(?:r_?|vol(?:atility)?_?)(\d+)$/.exec(w))){ out.push('volatility',m[1]); continue; }
    if((m=/^1hz(\d+)v$/.exec(w))){ out.push('volatility',m[1],'1s'); continue; }
    if(/^[a-z]{6}$/.test(w)&&!ALIAS[w]&&!/^(volatility|bitcoin|silver|dollar|ethereum)$/.test(w)){ out.push(ALIAS[w.slice(0,3)]||w.slice(0,3),ALIAS[w.slice(3)]||w.slice(3)); continue; }
    if(/^frx|^cry/.test(w)&&w.length>=9){ const p=w.slice(3); out.push(p.slice(0,3),p.slice(3)); continue; }
    out.push(ALIAS[w]||w);
  }
  return out.filter(w=>w!=='index'&&w!=='_');
}
const keyOf=(text)=>tokensOf(text).join('');
export async function resolveSymbol(query){
  const cat=await loadCatalog();
  const qTokens=tokensOf(query), q=qTokens.join('');
  if(!q) return {best:null,alternatives:[]};
  const rev=qTokens.length===2?qTokens[1]+qTokens[0]:null;
  const scored=cat.map((c,i)=>{
    const keys=[keyOf(c.name),keyOf(c.symbol)]; let sc=0,reversed=false;
    for(const k of keys){
      if(k===q) sc=Math.max(sc,3);
      else if(rev&&k===rev){ sc=Math.max(sc,2); reversed=true; }
      else if(k.startsWith(q)) sc=Math.max(sc,1.6);
      else if(k.includes(q)) sc=Math.max(sc,1);
    }
    if(!sc&&qTokens.length>1&&qTokens.every(t=>keys[0].includes(t))) sc=1.2;
    return {...c,score:sc,reversed,idx:i};
  }).filter(x=>x.score>0).sort((a,b)=>b.score-a.score||a.idx-b.idx);
  return {best:scored[0]||null,alternatives:scored.slice(1,6),approx:scored[0]?scored[0].score<3:false};
}

// ---------- şam datası ----------
const cCache=new Map();
export async function fetchCandles(symbol,tf){
  const gran=TF_SEC[tf], k=symbol+'|'+tf, hit=cCache.get(k);
  if(hit&&Date.now()-hit.at<6000) return hit.v;
  const m=await deriv.request({ticks_history:symbol,style:'candles',granularity:gran,count:300,end:'latest'});
  const raw=(m.candles||[]).map(c=>({t:c.epoch*1000,o:+c.open,h:+c.high,l:+c.low,c:+c.close,v:1,confirm:1}));
  if(raw.length){ const last=raw.at(-1); last.confirm=Date.now()>=last.t+gran*1000?1:0; }
  cCache.set(k,{at:Date.now(),v:raw}); return raw;
}

// ---------- skan ----------
export async function binaryScan(query,tfIn='5m',opts={}){
  const tf=normTf(tfIn)||'5m'; if(!HTF[tf]) throw new Error('Bu zaman dilimi dəstəklənmir: '+tfIn);
  const res=opts.symbol?{best:(await loadCatalog()).find(c=>c.symbol===opts.symbol)||{symbol:opts.symbol,name:opts.symbol},alternatives:[]}:await resolveSymbol(query);
  if(!res.best) throw new Error(`"${query}" tapılmadı. Nümunələr: usd cad, eur usd, btc, xau, vol 100`);
  const {symbol,name,market}=res.best, htfTf=HTF[tf], trgTf=TRG[tf];
  const need=[tf,htfTf,trgTf].filter(Boolean);
  const data=Object.fromEntries(await Promise.all(need.map(async x=>[x,await fetchCandles(symbol,x)])));
  const A={}; for(const x of need) A[x]=analyze(data[x],{noVolume:true});
  const main=A[tf], htf=A[htfTf], trg=trgTf?A[trgTf]:null;
  if(!main) throw new Error('Kifayət qədər şam datası yoxdur ('+name+')');
  const rawMain=data[tf], lastC=rawMain.at(-1), gran=TF_SEC[tf]*1000, now=Date.now();
  const ageMs=now-(lastC.t+gran);
  const stale=ageMs>Math.max(3*gran,15*60000);                     // son şam çox köhnədir → bazar bağlı ola bilər
  const closeIn=Math.max(0,Math.round((lastC.t+gran-now)/1000));
  // namizəd istiqamət
  const parts=[[main.score,3],[htf?.score,2],[trg?.score,1]];
  const avg=wavg(parts), d=Math.abs(avg)>=25?sgn(avg):0;
  const hardAgainst=(x)=>x&&d&&(dirOf(x)===-d||x.trend*d<-0.4);
  const stH=htf?tfState(htf,d):0, stM=tfState(main,d), stT=trg?tfState(trg,d):0;
  const stR=main.adx>=22?1:(main.adx>=18?0.5:(main.adx<15?-1:0));
  const L=[
    {k:'htf',l:`Böyük trend (${htfTf})`,s:htfTf,w:30,v:hardAgainst(htf)?-1:stH},
    {k:'main',l:`Əsas siqnal (${tf})`,s:tf,w:40,v:stM},
    ...(trgTf?[{k:'trg',l:`Giriş tetikləyicisi (${trgTf})`,s:trgTf,w:20,v:stT}]:[]),
    {k:'regime',l:'Bazar rejimi (ADX)',s:'Rejim',w:10,v:stR}
  ];
  const credit=v=>v>0?v:(v===0?0.35:0);
  const W=L.reduce((s,x)=>s+x.w,0);
  let conf=L.reduce((s,x)=>s+x.w*credit(x.v),0)/W*100;
  if(d&&main.stretched) conf-=12;
  conf=Math.round(clamp(conf,0,100)); if(!d) conf=Math.min(conf,45);
  const gates=[
    {k:'htf',l:`Böyük trend əksinə deyil (${htfTf})`,ok:!!d&&L[0].v>=0},
    {k:'main',l:`${tf} siqnalı eyni istiqamətdə`,ok:!!d&&stM===1},
    ...(trgTf?[{k:'trg',l:`${trgTf} giriş əksinə deyil`,ok:!!d&&stT>=0}]:[]),
    {k:'adx',l:'Bazar yan deyil (ADX ≥ 17)',ok:!!d&&main.adx>=17},
    {k:'stretch',l:'Qiymət həddindən artıq uzanmayıb',ok:!!d&&!main.stretched},
    {k:'spike',l:'Qeyri-adi sıçrayış yoxdur',ok:!!d&&!main.spike},
    {k:'fresh',l:'Data təzədir (bazar açıqdır)',ok:!stale}
  ];
  const failed=gates.filter(g=>!g.ok).map(g=>g.l);
  const fire=!!d&&failed.length===0&&conf>=BIN_MIN;
  const dir=d===1?'LONG':(d===-1?'SHORT':null);
  const verdict=fire?dir:'WAIT';
  const mini={}; for(const x of need){ const a=A[x]; mini[x]=a?{signal:a.signal,score:a.score,adx:+a.adx.toFixed(1),rsi:+a.rsi.toFixed(1),trend:a.trend,momentum:a.momentum}:null; }
  return {
    symbol,name,market,tf,htf:htfTf,trigger:trgTf,price:lastC.c,verdict,option:verdict==='LONG'?'CALL':(verdict==='SHORT'?'PUT':null),dir,
    confidence:conf,grade:fire?(conf>=85?'A+':(conf>=76?'A':'B')):'—',minConfidence:BIN_MIN,
    layers:L,gates,failed,frames:mini,atrPct:main.atrPct,rsi:main.rsi,adx:main.adx,
    expirySec:TF_SEC[tf],candleCloseIn:closeIn,entryWindow:closeIn>=TF_SEC[tf]*0.35?'ok':'late',
    stale,staleMinutes:stale?Math.round(ageMs/60000):0,approx:!!res.approx,reversed:!!res.best.reversed,
    alternatives:res.alternatives.map(x=>({symbol:x.symbol,name:x.name})),time:now
  };
}

const wCache=new Map();
export async function binaryWatch(tfIn='5m',list=WATCHLIST){
  const tf=normTf(tfIn)||'5m', hit=wCache.get(tf);
  if(hit&&Date.now()-hit.at<20000) return hit.v;
  const out=[]; let i=0;
  const worker=async()=>{ while(i<list.length){ const sym=list[i++]; try{ out.push(await binaryScan('',tf,{symbol:sym})); }catch(e){ out.push({symbol:sym,name:sym,error:e.message,confidence:-1,verdict:'ERR'}); } } };
  await Promise.all([worker(),worker()]);
  const v=out.sort((a,b)=>(b.verdict!=='WAIT'&&b.verdict!=='ERR')-(a.verdict!=='WAIT'&&a.verdict!=='ERR')||b.confidence-a.confidence);
  wCache.set(tf,{at:Date.now(),v}); return v;
}

// ---------- Telegram mesajı (premium) ----------
const LN='━━━━━━━━━━━━━━━━━━━━', SN='┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈┈';
const pctBar=(p,n=10)=>{ const f=Math.round(clamp((p||0)/100,0,1)*n); return '▰'.repeat(f)+'▱'.repeat(n-f); };
const mmss=(s)=>`${Math.floor(s/60)}:${String(s%60).padStart(2,'0')}`;
const fmtp=(x)=>x==null?'–':Number(x).toLocaleString('en-US',{maximumFractionDigits:x<10?5:2});
export function binaryMessage(r){
  const ic=v=>v>=1?'✅':(v>=0.5?'🟢':(v===0?'➖':'❌'));
  const lay=r.layers.map(x=>`${ic(x.v)}${x.s}`).join(' ');
  const head=[LN,`🎯 <b>${r.name}</b>   ⏱ <b>${r.tf}</b>`,LN];
  const body=[];
  if(r.verdict==='LONG'||r.verdict==='SHORT'){
    body.push(r.verdict==='LONG'?'🟢 <b>CALL</b>  ▲  LONG':'🔴 <b>PUT</b>  ▼  SHORT');
    body.push(`📡 Radar  <b>${r.confidence}</b>/100  ${pctBar(r.confidence)}  ·  <b>${r.grade}</b>`);
  }else{
    body.push('⚪ <b>GİRMƏ</b>  —  şərtlər tam üst-üstə düşmür');
    body.push(`📡 Radar  <b>${r.confidence}</b>/100  ${pctBar(r.confidence)}`);
    if(r.dir) body.push(`↗️ Zəif meyil: <b>${r.dir==='LONG'?'CALL (LONG)':'PUT (SHORT)'}</b> — təsdiqlənməyib`);
  }
  body.push(`🧩 ${lay}`,SN,`💰 Qiymət  <code>${fmtp(r.price)}</code>`);
  if(!r.stale){
    body.push(`⏳ Şam bağlanmasına  <b>${mmss(r.candleCloseIn)}</b>  ${r.entryWindow==='ok'?'🟢 giriş üçün münasib':'🟠 gec — yeni şamı gözlə'}`);
    body.push(`🕒 Müddət tövsiyəsi: <b>${r.tf}</b> (1 şam)`);
  }else body.push(`🛑 Data ${r.staleMinutes} dəq köhnədir — bazar bağlı ola bilər`);
  body.push(`📊 ADX ${r.adx.toFixed(0)}  ·  RSI ${r.rsi.toFixed(0)}  ·  ATR ${r.atrPct.toFixed(3)}%`);
  if(r.verdict==='WAIT'&&r.failed.length) body.push(SN,`⏳ Çatmayan: ${r.failed.slice(0,3).join('; ')}`);
  if(r.approx) body.push(`ℹ️ <i>"${r.name}" kimi başa düşüldü.</i>`);
  body.push(SN,'💡 <i>İkili opsionda başa-baş ~53% (ödəniş ~90% olanda). Heç bir skan 100% deyil — yalnız itirə biləcəyin məbləği qoy.</i>',`<i>#${r.symbol} #${r.verdict} · ${new Date(r.time).toLocaleTimeString('az-AZ',{timeZone:'Asia/Baku',hour:'2-digit',minute:'2-digit',second:'2-digit'})}</i>`,LN);
  return [...head,...body].join('\n');
}
