// SEYMUR13 — RADAR real-data backtest.  İşlət (öz kompüterində / serverdə, OKX-ə çıxış lazımdır):
//   node backtest-radar.js BTC-USDT-SWAP,ETH-USDT-SWAP,SOL-USDT-SWAP 60      (60 = neçə gün)
//   node backtest-radar.js BTC-USDT-SWAP 90 --ablate htf,btc                 (qapıları söndürüb müqayisə)
// Məntiq canlı botla eynidir (engine.js). Nəticə: uğur %, gözlənti (R), dərəcələr üzrə, drawdown.
// Dürüst qaydalar: yalnız bağlanmış şamlar, SL/TP eyni şamda toxunarsa SL əvvəl sayılır, TP2=+2R, SL=−1R, 24 saat ərzində heç biri → 0R.
import 'dotenv/config';
import fs from 'fs';
import { analyze, radarFromFrames, macroTrend } from './engine.js';
import { councilVote } from './council.js';
import { prevLevels } from './quicktest.js';

const [,, symArg='BTC-USDT-SWAP', daysArg='60', ...rest] = process.argv;
const SYMS = symArg.split(',').map(s=>s.trim()).filter(Boolean);
const DAYS = Math.max(10, Number(daysArg)||60);
const ablate = (rest.includes('--ablate') ? (rest[rest.indexOf('--ablate')+1]||'') : '').split(',').filter(Boolean);
const MIN_RADAR = Number(process.env.MIN_SIGNAL_RADAR||50), COOLDOWN=Number(process.env.SIGNAL_COOLDOWN_MIN||45)*60000, LOCK=Number(process.env.LOSS_LOCKOUT_MIN||120)*60000, EXPIRE=Number(process.env.TRACK_EXPIRE_H||24)*3600000;
const COUNCIL_MIN=Number(process.env.COUNCIL_MIN||7);
const COST=2*(Number(process.env.PAPER_FEE||0.0005)+Number(process.env.PAPER_SLIP||0.0003));
const BTC_COOLDOWN=Number(process.env.BTC_COOLDOWN_MIN||Math.max(5,Math.round(COOLDOWN/120000)))*60000;
const TFS=['5m','15m','30m','1H','4H','1D','1W'], STEP={'5m':300000,'15m':900000,'30m':1800000,'1H':3600000,'4H':14400000,'1D':86400000,'1W':604800000};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

async function okx(path,params){
  const u=`https://www.okx.com${path}?`+new URLSearchParams(params);
  for(let i=0;i<4;i++){ try{ const r=await fetch(u); const j=await r.json(); if(j.code==='0') return j.data; if(j.code==='50011'){ await sleep(1200); continue; } throw new Error(j.msg||j.code); }catch(e){ if(i===3) throw e; await sleep(800); } }
}
async function history(sym,tf){
  const f=`.cache-${sym}-${tf}-${DAYS}d.json`;
  if(fs.existsSync(f)&&Date.now()-fs.statSync(f).mtimeMs<6*3600000) return JSON.parse(fs.readFileSync(f,'utf8'));
  const need=Math.ceil((DAYS+8)*86400000/STEP[tf])+1000, from=Date.now()-(DAYS+8)*86400000-1000*STEP[tf];
  let all=[],after=''; 
  for(let p=0;p<400&&all.length<need;p++){
    const params={instId:sym,bar:tf,limit:'100'}; if(after) params.after=after;
    const d=await okx('/api/v5/market/history-candles',params); if(!d?.length) break;
    all=all.concat(d); after=d.at(-1)[0]; if(+after<from) break; await sleep(110);
  }
  const m=new Map(); for(const k of all) m.set(+k[0],{t:+k[0],o:+k[1],h:+k[2],l:+k[3],c:+k[4],v:+k[5],confirm:+k[8]});
  const arr=[...m.values()].filter(c=>c.confirm===1).sort((a,b)=>a.t-b.t);
  fs.writeFileSync(f,JSON.stringify(arr)); return arr;
}
const upTo=(arr,t,len,stepMs)=>{ // t anında BAĞLANMIŞ şamlar (açılış+addım <= t)
  let lo=0,hi=arr.length; while(lo<hi){ const mid=(lo+hi)>>1; if(arr[mid].t+stepMs<=t) lo=mid+1; else hi=mid; }
  return arr.slice(Math.max(0,lo-len),lo);
};
function lowerBound(arr,t){ let lo=0,hi=arr.length; while(lo<hi){ const m=(lo+hi)>>1; if(arr[m].t<t) lo=m+1; else hi=m; } return lo; }

async function run(sym,btcData){
  const D={}; for(const tf of TFS){ D[tf]=await history(sym,tf); }
  const c5=D['5m']; if(c5.length<500) return {sym,trades:[],note:'data azdır'};
  const startT=Date.now()-DAYS*86400000, trades=[]; let lastFire=0, lockUntil=0; const openUntil={LONG:0,SHORT:0};
  const cooldown=sym==='BTC-USDT-SWAP'?BTC_COOLDOWN:COOLDOWN;
  for(let t=Math.ceil(startT/STEP['15m'])*STEP['15m']; t<Date.now()-EXPIRE; t+=STEP['15m']){
    if(t<lastFire+cooldown||t<lockUntil) continue;
    const a={}; for(const tf of ['5m','15m','30m','1H','4H']) a[tf]=analyze(upTo(D[tf],t,1000,STEP[tf]));
    const macro=macroTrend(upTo(D['1D'],t,1000,STEP['1D']));
    let btcScore=null; if(btcData&&sym!=='BTC-USDT-SWAP'){ const b=analyze(upTo(btcData['1H'],t,1000,STEP['1H'])); btcScore=b?.score??null; }
    const r=radarFromFrames({a,raw15:upTo(D['15m'],t,1000,STEP['15m']),macro,fundingRate:null,oiDir:0,minRadar:MIN_RADAR,btcScore,disableGates:ablate});
    if(!r||r.signal==='WAIT'||!r.sl||t<openUntil[r.signal]) continue;
    if(COUNCIL_MIN>0){
      const get=(_,tf)=>upTo(D[tf],t,1000,STEP[tf]);
      if(councilVote(get,sym,r.signal,r.price,prevLevels(get(sym,'1D'),t),t).yes<COUNCIL_MIN) continue;
    }
    // nəticə: 5m şamlarla irəli
    const d=r.signal==='LONG'?1:-1; let res='EXP', end=t+EXPIRE, exit=r.price;
    for(let i=lowerBound(c5,t);i<c5.length&&c5[i].t<t+EXPIRE;i++){ const k=c5[i];
      exit=k.c;
      const hitSL=d===1?k.l<=r.sl:k.h>=r.sl, hitTP=d===1?k.h>=r.tp2:k.l<=r.tp2;
      if(hitSL){ res='SL'; end=k.t+300000; break; } if(hitTP){ res='TP2'; end=k.t+300000; break; } }
    const slDist=Math.abs(r.price-r.sl)/r.price;
    const gross=res==='TP2'?2:(res==='SL'?-1:d*(exit-r.price)/r.price/slDist);
    trades.push({t,sym,dir:r.signal,grade:r.grade,conf:r.confidence,res,r:gross-COST/slDist});   // komissiyadan sonra
    lastFire=t; openUntil[r.signal]=end; if(res==='SL') lockUntil=end+LOCK;
  }
  return {sym,trades};
}
function report(all,title){
  const T=all.sort((a,b)=>a.t-b.t), dec=T.filter(x=>x.res!=='EXP'), w=dec.filter(x=>x.res==='TP2').length, l=dec.length-w;
  let eq=0,peak=0,dd=0; for(const x of T){ eq+=x.r; peak=Math.max(peak,eq); dd=Math.max(dd,peak-eq); }
  console.log(`\n=== ${title} ===`);
  console.log(`siqnal: ${T.length} | qərarlı: ${dec.length} (qazanc ${w} / itki ${l}) | vaxtı bitən: ${T.length-dec.length}`);
  if(dec.length){ console.log(`uğur faizi: ${(w/dec.length*100).toFixed(1)}%  | gözlənti (komissiyadan sonra): ${(eq/T.length).toFixed(3)}R / siqnal | cəmi: ${eq.toFixed(1)}R | maks. drawdown: ${dd.toFixed(1)}R`); }
  if(dec.length<30) console.log('⚠ nümunə 30-dan azdır — nəticə etibarlı deyil');
  for(const g of ['A+','A','B']){ const x=dec.filter(y=>y.grade===g); if(x.length){ const ww=x.filter(y=>y.res==='TP2').length; console.log(`  ${g}: ${x.length} əməliyyat, uğur ${(ww/x.length*100).toFixed(0)}%, gözlənti ${(x.reduce((s,y)=>s+y.r,0)/x.length).toFixed(2)}R`); } }
  const half=Math.floor(T.length/2); if(T.length>=20){ const f=(arr)=>{ const d2=arr.filter(x=>x.res!=='EXP'); const ww=d2.filter(x=>x.res==='TP2').length; return d2.length?(ww/d2.length*100).toFixed(0)+'% ('+d2.length+')':'–'; }; console.log(`  1-ci yarı: ${f(T.slice(0,half))} | 2-ci yarı: ${f(T.slice(half))}  (sabitlik yoxlaması)`); }
}
(async()=>{
  console.log(`Backtest: ${SYMS.join(', ')} · ${DAYS} gün · MIN_RADAR=${MIN_RADAR}`+(ablate.length?` · SÖNDÜRÜLƏN QAPILAR: ${ablate.join(',')}`:''));
  let btcData=null; if(!SYMS.includes('BTC-USDT-SWAP')||SYMS.length>1){ btcData={'1H':await history('BTC-USDT-SWAP','1H')}; }
  const all=[]; for(const s of SYMS){ try{ const r=await run(s,btcData); console.log(`${s}: ${r.trades.length} siqnal${r.note?' ('+r.note+')':''}`); all.push(...r.trades); }catch(e){ console.error(s,'xəta:',e.message); } }
  report(all,'ÜMUMİ NƏTİCƏ');
  console.log('\nQeyd: funding/OI tarixi backtestdə yoxdur (neytral sayılır); komissiya/sürüşmə daxildir. Keçmiş nəticə gələcəyi təmin etmir.');
})();
