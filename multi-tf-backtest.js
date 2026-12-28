import 'dotenv/config';
const OKX_BASE='https://www.okx.com';

function ema(a,p){if(a.length<p)return null;const k=2/(p+1);let e=a.slice(0,p).reduce((x,y)=>x+y,0)/p;for(let i=p;i<a.length;i++)e=a[i]*k+e*(1-k);return e;}
function rsi(a,p=14){if(a.length<p+1)return null;let g=0,l=0;for(let i=a.length-p;i<a.length;i++){const d=a[i]-a[i-1];if(d>0)g+=d;else l-=d;}if(l===0)return 100;return 100-100/(1+g/l);}
function atr(c,p=14){if(c.length<p+1)return null;const tr=[];for(let i=1;i<c.length;i++)tr.push(Math.max(c[i].h-c[i].l,Math.abs(c[i].h-c[i-1].c),Math.abs(c[i].l-c[i-1].c)));return ema(tr,p);}
function bollinger(a,p=20,m=2){if(a.length<p)return null;const x=a.slice(-p),mid=x.reduce((u,v)=>u+v,0)/p,sd=Math.sqrt(x.reduce((u,v)=>u+(v-mid)**2,0)/p);return{mid,upper:mid+m*sd,lower:mid-m*sd};}
function stochastic(c,p=14){if(c.length<p)return null;const x=c.slice(-p),hh=Math.max(...x.map(z=>z.h)),ll=Math.min(...x.map(z=>z.l));return hh===ll?50:((x.at(-1).c-ll)/(hh-ll))*100;}
function cci(c,p=20){if(c.length<p)return null;const t=c.slice(-p).map(x=>(x.h+x.l+x.c)/3),m=t.reduce((a,b)=>a+b,0)/p,d=t.reduce((a,b)=>a+Math.abs(b-m),0)/p;return d===0?0:(t.at(-1)-m)/(0.015*d);}
function mfi(c,p=14){if(c.length<p+1)return null;let pos=0,neg=0;for(let i=c.length-p;i<c.length;i++){const a=(c[i-1].h+c[i-1].l+c[i-1].c)/3,b=(c[i].h+c[i].l+c[i].c)/3,m=b*c[i].v;if(b>a)pos+=m;else if(b<a)neg+=m;}if(neg===0)return 100;return 100-100/(1+pos/neg);}
function obvTrend(c,n=10){if(c.length<n+1)return 0;let s=0;for(let i=c.length-n;i<c.length;i++){if(c[i].c>c[i-1].c)s+=c[i].v;else if(c[i].c<c[i-1].c)s-=c[i].v;}return s;}
function structure(c){if(c.length<20)return 0;const n=10,a=c.slice(-n),b=c.slice(-2*n,-n),ah=Math.max(...a.map(x=>x.h)),al=Math.min(...a.map(x=>x.l)),bh=Math.max(...b.map(x=>x.h)),bl=Math.min(...b.map(x=>x.l));return ah>bh&&al>bl?1:ah<bh&&al<bl?-1:0;}
function adx(c,p=14){if(c.length<p*2+1)return null;const pd=[],md=[],tr=[];for(let i=1;i<c.length;i++){const up=c[i].h-c[i-1].h,down=c[i-1].l-c[i].l;pd.push(up>down&&up>0?up:0);md.push(down>up&&down>0?down:0);tr.push(Math.max(c[i].h-c[i].l,Math.abs(c[i].h-c[i-1].c),Math.abs(c[i].l-c[i-1].c)));}const a=ema(tr,p);if(!a)return null;const pdi=100*(ema(pd,p)||0)/a,mdi=100*(ema(md,p)||0)/a,sum=pdi+mdi;return sum?100*Math.abs(pdi-mdi)/sum:0;}
function vwap(c,n=50){if(c.length<n)return null;const x=c.slice(-n);let pv=0,v=0;for(const z of x){pv+=((z.h+z.l+z.c)/3)*z.v;v+=z.v;}return v?pv/v:null;}
function ichimoku(c){if(c.length<52)return null;const mid=n=>{const s=c.slice(-n);return(Math.max(...s.map(x=>x.h))+Math.min(...s.map(x=>x.l)))/2;};const ten=mid(9),kij=mid(26),a=(ten+kij)/2,b=mid(52),p=c.at(-1).c;return{score:p>Math.max(a,b)?1:p<Math.min(a,b)?-1:0};}
function parabolicSar(c){if(c.length<10)return null;let af=.02,maxAf=.2,sar=c[0].l,ep=c[0].h,up=true;for(let i=1;i<c.length;i++){sar=sar+af*(ep-sar);if(up){if(c[i].l<sar){up=false;sar=ep;af=.02;ep=c[i].l;}else if(c[i].h>ep){ep=c[i].h;af=Math.min(af+.02,maxAf);}}else{if(c[i].h>sar){up=true;sar=ep;af=.02;ep=c[i].h;}else if(c[i].l<ep){ep=c[i].l;af=Math.min(af+.02,maxAf);}}}return{uptrend:up};}
function pivotPoints(c){if(c.length<2)return null;const p=c.at(-2);return{pp:(p.h+p.l+p.c)/3};}
function fibLevels(c){const n=Math.min(c.length,50),s=c.slice(-n),hi=Math.max(...s.map(x=>x.h)),lo=Math.min(...s.map(x=>x.l));return{r500:hi-(hi-lo)*.5};}

function analyze(c){
  if(c.length<60)return null;
  const close=c.map(x=>x.c),price=close.at(-1),e9=ema(close,9),e21=ema(close,21),e50=ema(close,50),e200=ema(close,200),rv=rsi(close),av=atr(c),bb=bollinger(close),st=stochastic(c),cv=cci(c),mf=mfi(c),ob=obvTrend(c),str=structure(c),ax=adx(c),vw=vwap(c),ich=ichimoku(c),psar=parabolicSar(c),piv=pivotPoints(c),fib=fibLevels(c);
  let score=0,weight=0; const add=(v,w)=>{if(v==null||!Number.isFinite(v))return;score+=v*w;weight+=w;};
  if(e9>e21&&e21>e50)add(1,1.5);else if(e9<e21&&e21<e50)add(-1,1.5);
  if(e200!=null)add(price>e200?1:-1,1.5);
  if(vw!=null)add(price>vw?1:-1,1);
  if(ich?.score)add(ich.score,.75);
  if(psar)add(psar.uptrend?1:-1,.75);
  const trendDir=price>(e200??price)&&e9>e21?1:price<(e200??price)&&e9<e21?-1:0;
  if(rv!=null){if(trendDir>=0){if(rv>=50&&rv<=70)add(1,.8);else if(rv<40)add(.35,.35);}if(trendDir<=0){if(rv>=30&&rv<=50)add(-1,.8);else if(rv>60)add(-.35,.35);}}
  if(close.length>=35){const f=ema(close.slice(-80),12),s=ema(close.slice(-80),26),pf=ema(close.slice(0,-1).slice(-80),12),ps=ema(close.slice(0,-1).slice(-80),26);if(f!=null&&s!=null){const ml=f-s,prev=pf!=null&&ps!=null?pf-ps:ml;add((ml>0?1:-1)*.65+(ml-prev>0?1:ml-prev<0?-1:0)*.35,1);}}
  if(st!=null){if(st>=50&&st<=80)add(1,.55);else if(st<=50&&st>=20)add(-1,.55);}
  if(cv!=null){if(cv>0)add(1,.45);else if(cv<0)add(-1,.45);}
  if(bb){if(price>bb.mid)add(.5,.35);else if(price<bb.mid)add(-.5,.35);}
  if(mf!=null){if(mf>=50)add(1,.6);else add(-1,.6);}
  if(ob!==0)add(ob>0?1:-1,.75);
  if(str!==0)add(str,1.25);
  if(piv)add(price>piv.pp ? .5 : -.5,.25);
  if(fib)add(price>fib.r500 ? .5 : -.5,.25);
  const normalized=weight?score/weight:0;let confidence=Math.round(Math.min(100,Math.abs(normalized)*100));if(ax!=null){if(ax<15)confidence=Math.min(confidence,54);else if(ax>=25)confidence=Math.min(100,confidence+4);}
  const noTrade=ax!=null&&ax<15;const signal=noTrade?'WAIT':normalized>=.34?'LONG':normalized<=-.34?'SHORT':'WAIT';
  let sl=null,tp2=null;if(av&&signal!=='WAIT'){const lo=Math.min(...c.slice(-20).map(x=>x.l)),hi=Math.max(...c.slice(-20).map(x=>x.h));if(signal==='LONG'){sl=Math.min(lo,price-av*1.25);tp2=price+2*(price-sl);}else{sl=Math.max(hi,price+av*1.25);tp2=price-2*(sl-price);}}
  return{signal,confidence,price,sl,tp2,atr:av,adx:ax};
}

async function fetch1m(symbol,days){let all=[],after='';const needed=Math.ceil(days*1440)+500;while(all.length<needed){const u=new URL(OKX_BASE+'/api/v5/market/history-candles');u.searchParams.set('instId',symbol);u.searchParams.set('bar','1m');u.searchParams.set('limit','300');if(after)u.searchParams.set('after',after);const j=await (await fetch(u)).json();if(j.code!=='0'||!j.data?.length)break;all=all.concat(j.data);after=j.data.at(-1)?.[0];if(j.data.length<300)break;await new Promise(r=>setTimeout(r,150));}const m=new Map();for(const k of all)m.set(+k[0],{t:+k[0],o:+k[1],h:+k[2],l:+k[3],c:+k[4],v:+k[5]});return[...m.values()].sort((a,b)=>a.t-b.t);}
function resample(c,minutes){const ms=minutes*60000,out=[];let cur=null;for(const x of c){const t=Math.floor(x.t/ms)*ms;if(!cur||cur.t!==t){if(cur)out.push(cur);cur={t,o:x.o,h:x.h,l:x.l,c:x.c,v:x.v};}else{cur.h=Math.max(cur.h,x.h);cur.l=Math.min(cur.l,x.l);cur.c=x.c;cur.v+=x.v;}}if(cur)out.push(cur);return out;}
function ptrAt(arr,t){let lo=0,hi=arr.length;while(lo<hi){const m=(lo+hi)>>1;if(arr[m].t<=t)lo=m+1;else hi=m;}return lo;}
function simulate(c1m,minConfidence){const series={'15m':resample(c1m,15),'30m':resample(c1m,30),'1H':resample(c1m,60),'4H':resample(c1m,240)};const weights={'15m':.15,'30m':.20,'1H':.30,'4H':.35},step=series['15m'],results=[];for(let i=260;i<step.length;i++){const t=step[i].t,a={};let ok=true;for(const tf of Object.keys(weights)){const arr=series[tf],p=ptrAt(arr,t);if(p<60){ok=false;break;}a[tf]=analyze(arr.slice(Math.max(0,p-400),p));}if(!ok)continue;let L=0,S=0;for(const tf of Object.keys(weights)){const r=a[tf],w=weights[tf];if(r.signal==='LONG')L+=w*(r.confidence/100);if(r.signal==='SHORT')S+=w*(r.confidence/100);}let final='WAIT';if(L>=.55&&a['4H'].signal!=='SHORT'&&a['1H'].signal!=='SHORT')final='LONG';else if(S>=.55&&a['4H'].signal!=='LONG'&&a['1H'].signal!=='LONG')final='SHORT';if(final==='WAIT')continue;const conf=Math.round(Math.max(L,S)*100);if(conf<minConfidence)continue;const base=a['15m'];if(!base.sl||!base.tp2)continue;const start=ptrAt(c1m,t);let outcome=null,exitT=null;for(let k=start;k<c1m.length&&c1m[k].t<=t+24*3600e3;k++){const b=c1m[k];if(final==='LONG'){const hitSL=b.l<=base.sl,hitTP=b.h>=base.tp2;if(hitSL&&hitTP){outcome='LOSS';exitT=b.t;break;}if(hitSL){outcome='LOSS';exitT=b.t;break;}if(hitTP){outcome='WIN';exitT=b.t;break;}}else{const hitSL=b.h>=base.sl,hitTP=b.l<=base.tp2;if(hitSL&&hitTP){outcome='LOSS';exitT=b.t;break;}if(hitSL){outcome='LOSS';exitT=b.t;break;}if(hitTP){outcome='WIN';exitT=b.t;break;}}}if(outcome)results.push({t,signal:final,confidence,outcome,exitT});}return results;}
function report(results,symbol){if(!results.length){console.log('Heç bir trade tapılmadı.');return;}const buckets=[[50,59],[60,69],[70,79],[80,89],[90,100]],calibration={symbol,buckets:{}};console.log(`\n=== MULTI-TF TP/SL FIRST-TOUCH BACKTEST: ${symbol} ===`);for(const [lo,hi] of buckets){const b=results.filter(r=>r.confidence>=lo&&r.confidence<=hi),w=b.filter(r=>r.outcome==='WIN').length;if(!b.length){console.log(`${lo}-${hi}% | 0`);continue;}const wr=w/b.length*100;calibration.buckets[`${lo}-${hi}`]={trades:b.length,winRate:Number(wr.toFixed(2))};console.log(`${lo}-${hi}% | trades=${b.length} | real win=${wr.toFixed(1)}%`);}const wins=results.filter(r=>r.outcome==='WIN').length;console.log(`\nÜMUMİ: ${results.length} trade | Win rate ${(wins/results.length*100).toFixed(1)}%`);console.log('\nBu nəticələr confidence faizinin real statistik kalibrasiyası üçün istifadə olunmalıdır.');console.log(JSON.stringify(calibration,null,2));}
async function main(){const symbol=process.argv[2]||'BTC-USDT-SWAP',days=Number(process.argv[3]||30),minConfidence=Number(process.argv[4]||72);console.log(`Simvol=${symbol} | gün=${days} | minimum confidence=${minConfidence}%`);const c=await fetch1m(symbol,days);if(c.length<5000){console.log('Kifayət qədər 1m data yoxdur.');return;}const r=simulate(c,minConfidence);report(r,symbol);}
main().catch(e=>{console.error('Xəta:',e.message);process.exit(1);});
