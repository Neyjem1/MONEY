// Sadə versiyanın 15 göstəricili səsverməsi (radar üçün əlavə təsdiq qatı)
function ema(a,p){ if(a.length<p) return null; const k=2/(p+1); let e=a.slice(0,p).reduce((x,y)=>x+y,0)/p; for(let i=p;i<a.length;i++) e=a[i]*k+e*(1-k); return e; }
function sma(a,p){ if(a.length<p) return null; return a.slice(-p).reduce((x,y)=>x+y,0)/p; }
function rsi(a,p=14){ if(a.length<p+1)return null; let g=0,l=0; for(let i=1;i<=p;i++){const d=a[i]-a[i-1];if(d>0)g+=d;else l-=d;}let ag=g/p,al=l/p;for(let i=p+1;i<a.length;i++){const d=a[i]-a[i-1];ag=(ag*(p-1)+(d>0?d:0))/p;al=(al*(p-1)+(d<0?-d:0))/p;}return al===0?100:100-100/(1+ag/al); }
function atr(c,p=14){ if(c.length<p+1)return null; const tr=[];for(let i=1;i<c.length;i++)tr.push(Math.max(c[i].h-c[i].l,Math.abs(c[i].h-c[i-1].c),Math.abs(c[i].l-c[i-1].c)));return ema(tr,p); }
function bollinger(a,p=20,m=2){if(a.length<p)return null;const mid=sma(a,p),s=a.slice(-p).reduce((z,x)=>z+(x-mid)**2,0)/p,sd=Math.sqrt(s);return{mid,upper:mid+m*sd,lower:mid-m*sd};}
function macd(a){if(a.length<35)return null;const fast=ema(a.slice(-80),12),slow=ema(a.slice(-80),26);return fast==null||slow==null?null:fast-slow;}
function stochastic(c,p=14){if(c.length<p)return null;const x=c.slice(-p),hh=Math.max(...x.map(z=>z.h)),ll=Math.min(...x.map(z=>z.l));return hh===ll?50:((x.at(-1).c-ll)/(hh-ll))*100;}
function cci(c,p=20){if(c.length<p)return null;const t=c.slice(-p).map(x=>(x.h+x.l+x.c)/3),m=t.reduce((a,b)=>a+b,0)/p,d=t.reduce((a,b)=>a+Math.abs(b-m),0)/p;return d===0?0:(t.at(-1)-m)/(0.015*d);}
function mfi(c,p=14){if(c.length<p+1)return null;let pos=0,neg=0;for(let i=c.length-p;i<c.length;i++){const a=(c[i-1].h+c[i-1].l+c[i-1].c)/3,b=(c[i].h+c[i].l+c[i].c)/3,m=b*c[i].v;if(b>a)pos+=m;else if(b<a)neg+=m;}if(neg===0)return 100;const r=pos/neg;return 100-100/(1+r);}
function obvTrend(c,n=10){if(c.length<n+1)return 0;let s=0;for(let i=c.length-n;i<c.length;i++){if(c[i].c>c[i-1].c)s+=c[i].v;else if(c[i].c<c[i-1].c)s-=c[i].v;}return s;}
function structure(c){if(c.length<20)return 0;const n=10,a=c.slice(-n),b=c.slice(-2*n,-n),ah=Math.max(...a.map(x=>x.h)),al=Math.min(...a.map(x=>x.l)),bh=Math.max(...b.map(x=>x.h)),bl=Math.min(...b.map(x=>x.l));return ah>bh&&al>bl?1:ah<bh&&al<bl?-1:0;}
// === Makro trend (1D) + gözlənilən aralıq ===
// DİQQƏT: bunlar PROQNOZ deyil — heç bir sistem (peşəkar treyder daxil) qiymətin harada olacağını
// dəqiq bilmir. Bunlar SADƏCƏ statistik kontekstdir: (1) gündəlik EMA50/EMA200 münasibətinə görə
// bazarın hansı tərəfə "əyildiyi", (2) son real volatilitəyə (ATR) əsaslanan, qiymətin adətən
// hansı aralıqda hərəkət etdiyi. Bazar istənilən an bu aralığın kənarına çıxa bilər.
function macroTrend(c){
  if(!c||c.length<210)return null;
  const close=c.map(x=>x.c),e50=ema(close,50),e200=ema(close,200);
  if(e50==null||e200==null)return null;
  return e50>e200?1:(e50<e200?-1:0);
}
// ATR √t miqyaslanması — maliyyədə tanınan, təxmini volatilite proyeksiyası (Brownian motion approksimasiyası)
function expectedRange(candles1H,price,hours){
  const av=atr(candles1H);
  if(!av||!price)return null;
  const move=av*Math.sqrt(hours);
  return{low:price-move,high:price+move};
}
// ADX (trend gücü) — istiqamət vermir, ancaq trendin nə qədər real olduğunu ölçür
function adx(c,p=14){
  if(c.length<p*2+1)return null;
  const plusDM=[],minusDM=[],tr=[];
  for(let i=1;i<c.length;i++){
    const up=c[i].h-c[i-1].h, down=c[i-1].l-c[i].l;
    plusDM.push(up>down&&up>0?up:0);
    minusDM.push(down>up&&down>0?down:0);
    tr.push(Math.max(c[i].h-c[i].l,Math.abs(c[i].h-c[i-1].c),Math.abs(c[i].l-c[i-1].c)));
  }
  const atrS=ema(tr,p);if(!atrS)return null;
  const plusDI=100*(ema(plusDM,p)||0)/atrS, minusDI=100*(ema(minusDM,p)||0)/atrS;
  const sum=plusDI+minusDI;
  return sum===0?0:100*Math.abs(plusDI-minusDI)/sum;
}
// VWAP (son N şamda həcm-çəkili orta qiymət) — qiymət VWAP-dan yuxarı/aşağı olması alıcı/satıcı üstünlüyünü göstərir
function vwap(c,n=50){
  if(c.length<n)return null;
  const s=c.slice(-n);let pv=0,vv=0;
  for(const x of s){pv+=((x.h+x.l+x.c)/3)*x.v;vv+=x.v;}
  return vv===0?null:pv/vv;
}
// === Peşəkar treyderlərin əlavə istifadə etdiyi 4 indikator ===
// Ichimoku Cloud — Tenkan/Kijun-a əsaslanan bulud; qiymət buludun üstündə=bullish, altında=bearish
function ichimoku(c){
  if(c.length<52)return null;
  const mid=n=>{const s=c.slice(-n);return(Math.max(...s.map(x=>x.h))+Math.min(...s.map(x=>x.l)))/2;};
  const tenkan=mid(9),kijun=mid(26),spanA=(tenkan+kijun)/2,spanB=mid(52),price=c.at(-1).c;
  const top=Math.max(spanA,spanB),bot=Math.min(spanA,spanB);
  const score=price>top?1:(price<bot?-1:0);
  return{tenkan,kijun,spanA,spanB,score};
}
// Parabolic SAR — trend istiqaməti + dönüş nöqtəsi (sadələşdirilmiş iterativ versiya)
function parabolicSar(c){
  if(c.length<10)return null;
  let af=0.02,maxAf=0.2,sar=c[0].l,ep=c[0].h,uptrend=true;
  for(let i=1;i<c.length;i++){
    sar=sar+af*(ep-sar);
    if(uptrend){
      if(c[i].l<sar){uptrend=false;sar=ep;af=0.02;ep=c[i].l;}
      else if(c[i].h>ep){ep=c[i].h;af=Math.min(af+0.02,maxAf);}
    }else{
      if(c[i].h>sar){uptrend=true;sar=ep;af=0.02;ep=c[i].h;}
      else if(c[i].l<ep){ep=c[i].l;af=Math.min(af+0.02,maxAf);}
    }
  }
  return{sar,uptrend};
}
// Pivot Points (klassik) — əvvəlki tam şamın H/L/C-ə əsaslanan dəstək/müqavimət
function pivotPoints(c){
  if(c.length<2)return null;
  const p=c[c.length-2],pp=(p.h+p.l+p.c)/3;
  return{pp,r1:2*pp-p.l,s1:2*pp-p.h,r2:pp+(p.h-p.l),s2:pp-(p.h-p.l)};
}
// Fibonacci Retracement — son 50 şamın diapazonuna görə 38.2/50/61.8% səviyyələri
function fibLevels(c){
  const n=Math.min(c.length,50),s=c.slice(-n),hi=Math.max(...s.map(x=>x.h)),lo=Math.min(...s.map(x=>x.l)),diff=hi-lo;
  return{hi,lo,r382:hi-diff*0.382,r500:hi-diff*0.5,r618:hi-diff*0.618};
}

function analyze(c){
  if(c.length<60)return null;
  const close=c.map(x=>x.c),price=close.at(-1),e9=ema(close,9),e21=ema(close,21),e50=ema(close,50),e200=ema(close,200),rv=rsi(close),mv=macd(close),bb=bollinger(close),st=stochastic(c),av=atr(c),cv=cci(c),mf=mfi(c),ob=obvTrend(c),str=structure(c),ax=adx(c),vw=vwap(c),ich=ichimoku(c),psar=parabolicSar(c),piv=pivotPoints(c),fib=fibLevels(c);
  let score=0,reasons=[];
  if(e9>e21&&e21>e50){score+=1;reasons.push('EMA trend +');}else if(e9<e21&&e21<e50){score-=1;reasons.push('EMA trend -');}
  if(e200!=null){if(price>e200){score+=1;reasons.push('above EMA200');}else{score-=1;reasons.push('below EMA200');}}
  if(rv<35){score+=1;reasons.push('RSI oversold');}else if(rv>65){score-=1;reasons.push('RSI overbought');}
  if(mv>0){score+=1;reasons.push('MACD +');}else if(mv<0){score-=1;reasons.push('MACD -');}
  if(bb){if(price<=bb.lower){score+=1;reasons.push('BB lower');}else if(price>=bb.upper){score-=1;reasons.push('BB upper');}}
  if(st<20){score+=1;reasons.push('Stoch oversold');}else if(st>80){score-=1;reasons.push('Stoch overbought');}
  if(cv<-100){score+=1;reasons.push('CCI oversold');}else if(cv>100){score-=1;reasons.push('CCI overbought');}
  if(mf<25){score+=1;reasons.push('MFI low');}else if(mf>75){score-=1;reasons.push('MFI high');}
  if(ob>0){score+=1;reasons.push('OBV rising');}else if(ob<0){score-=1;reasons.push('OBV falling');}
  if(str>0){score+=1;reasons.push('higher highs/lows');}else if(str<0){score-=1;reasons.push('lower highs/lows');}
  if(vw!=null){if(price>vw){score+=1;reasons.push('above VWAP');}else{score-=1;reasons.push('below VWAP');}}
  if(ich&&ich.score!==0){if(ich.score>0){score+=1;reasons.push('Ichimoku bulud üzərində');}else{score-=1;reasons.push('Ichimoku bulud altında');}}
  if(psar){if(psar.uptrend){score+=1;reasons.push('Parabolic SAR yüksəliş');}else{score-=1;reasons.push('Parabolic SAR düşüş');}}
  if(piv){if(price>piv.pp){score+=1;reasons.push('Pivot üzərində');}else if(price<piv.pp){score-=1;reasons.push('Pivot altında');}}
  if(fib){if(price>fib.r500){score+=1;reasons.push('Fib 50% üzərində');}else{score-=1;reasons.push('Fib 50% altında');}}
  let confidence=Math.round(Math.min(100,Math.abs(score)/15*100));
  // ADX trendin real/saxta olduğunu göstərir: güclü trenddə confidence yüksəlir, "chop" bazarda aşağı düşür
  if(ax!=null){
    if(ax>=25){confidence=Math.min(100,confidence+8);reasons.push(`ADX güclü trend (${ax.toFixed(0)})`);}
    else if(ax<15){confidence=Math.max(0,confidence-12);reasons.push(`ADX zəif/yan bazar (${ax.toFixed(0)})`);}
  }
  const signal=score>=4?'LONG':score<=-4?'SHORT':'WAIT';
  if(!av)return{signal,confidence,score,price,adx:ax,vwap:vw,reasons};
  const swingLow=Math.min(...c.slice(-20).map(x=>x.l)),swingHigh=Math.max(...c.slice(-20).map(x=>x.h));
  let sl=null,tp1=null,tp2=null,tp3=null,rr=0;
  if(signal==='LONG'){sl=Math.min(swingLow,price-av*1.25);const risk=price-sl;tp1=price+risk;tp2=price+2*risk;tp3=price+3*risk;rr=Math.abs(tp2-price)/Math.abs(price-sl);}
  else if(signal==='SHORT'){sl=Math.max(swingHigh,price+av*1.25);const risk=sl-price;tp1=price-risk;tp2=price-2*risk;tp3=price-3*risk;rr=Math.abs(tp2-price)/Math.abs(price-sl);}
  return{signal,confidence,score,price,sl,tp1,tp2,tp3,rr,atr:av,rsi:rv,adx:ax,vwap:vw,ema9:e9,ema21:e21,ema50:e50,ema200:e200,ichimoku:ich,psar,pivot:piv,fib,reasons};
}

// Manual (etibar faizindən asılı olmayan) giriş üçün SL/TP hesablayır — istifadəçi 72%-i gözləmədən
// özü LONG/SHORT seçəndə belə, stop-loss/take-profit yenə ATR + son 20 şamın structure-una görə,
// TƏSADÜFİ deyil, məntiqli yerə qoyulur.
export function classicVote(candlesByTf){
  const v = ['15m','30m','1H','4H'].map(tf=>analyze(candlesByTf(tf)));
  if(v.some(x=>!x)) return null;
  const longs = v.filter(x=>x.signal==='LONG').length, shorts = v.filter(x=>x.signal==='SHORT').length;
  return {longs, shorts, confidence: Math.round(v.reduce((s,x)=>s+x.confidence,0)/4), signal: longs>=3?'LONG':shorts>=3?'SHORT':'WAIT'};
}
// Ziddiyyət olanda radar siqnalı dayandırılır; radar balı süni artırılmır
export function mergeClassic(core, classic){
  if(!classic) return core;
  core.classic = classic;
  if((core.signal==='LONG' && classic.signal==='SHORT') || (core.signal==='SHORT' && classic.signal==='LONG')){
    core.signal = 'WAIT'; core.conflict = true;
    core.radar?.failed?.push('15 göstəricili səsvermə əks tərəfdədir');
  }
  return core;
}
