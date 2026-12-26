// SEYMUR13 — ANALİZ MÜHƏRRİKİ (saf funksiyalar). server.js, backtest-radar.js və binary.js bunu paylaşır.
// Heç bir şəbəkə/state asılılığı yoxdur — eyni kod həm canlı, həm tarixi data üzərində işləyir.

export function ema(a,p){ if(a.length<p) return null; const k=2/(p+1); let e=a.slice(0,p).reduce((x,y)=>x+y,0)/p; for(let i=p;i<a.length;i++) e=a[i]*k+e*(1-k); return e; }
export function sma(a,p){ if(a.length<p) return null; return a.slice(-p).reduce((x,y)=>x+y,0)/p; }
export function rsi(a,p=14){ if(a.length<p+1)return null; let g=0,l=0; for(let i=1;i<=p;i++){const d=a[i]-a[i-1];if(d>0)g+=d;else l-=d;}let ag=g/p,al=l/p;for(let i=p+1;i<a.length;i++){const d=a[i]-a[i-1];ag=(ag*(p-1)+(d>0?d:0))/p;al=(al*(p-1)+(d<0?-d:0))/p;}return al===0?100:100-100/(1+ag/al); }
export function atr(c,p=14){ if(c.length<p+1)return null; const tr=[];for(let i=1;i<c.length;i++)tr.push(Math.max(c[i].h-c[i].l,Math.abs(c[i].h-c[i-1].c),Math.abs(c[i].l-c[i-1].c)));return ema(tr,p); }
export function bollinger(a,p=20,m=2){if(a.length<p)return null;const mid=sma(a,p),s=a.slice(-p).reduce((z,x)=>z+(x-mid)**2,0)/p,sd=Math.sqrt(s);return{mid,upper:mid+m*sd,lower:mid-m*sd};}
export function macd(a){if(a.length<35)return null;const fast=ema(a.slice(-80),12),slow=ema(a.slice(-80),26);return fast==null||slow==null?null:fast-slow;}
export function stochastic(c,p=14){if(c.length<p)return null;const x=c.slice(-p),hh=Math.max(...x.map(z=>z.h)),ll=Math.min(...x.map(z=>z.l));return hh===ll?50:((x.at(-1).c-ll)/(hh-ll))*100;}
export function cci(c,p=20){if(c.length<p)return null;const t=c.slice(-p).map(x=>(x.h+x.l+x.c)/3),m=t.reduce((a,b)=>a+b,0)/p,d=t.reduce((a,b)=>a+Math.abs(b-m),0)/p;return d===0?0:(t.at(-1)-m)/(0.015*d);}
export function mfi(c,p=14){if(c.length<p+1)return null;let pos=0,neg=0;for(let i=c.length-p;i<c.length;i++){const a=(c[i-1].h+c[i-1].l+c[i-1].c)/3,b=(c[i].h+c[i].l+c[i].c)/3,m=b*c[i].v;if(b>a)pos+=m;else if(b<a)neg+=m;}if(neg===0)return 100;const r=pos/neg;return 100-100/(1+r);}
export function obvTrend(c,n=10){if(c.length<n+1)return 0;let s=0;for(let i=c.length-n;i<c.length;i++){if(c[i].c>c[i-1].c)s+=c[i].v;else if(c[i].c<c[i-1].c)s-=c[i].v;}return s;}
export function structure(c){if(c.length<20)return 0;const n=10,a=c.slice(-n),b=c.slice(-2*n,-n),ah=Math.max(...a.map(x=>x.h)),al=Math.min(...a.map(x=>x.l)),bh=Math.max(...b.map(x=>x.h)),bl=Math.min(...b.map(x=>x.l));return ah>bh&&al>bl?1:ah<bh&&al<bl?-1:0;}
// === Makro trend (1D) + gözlənilən aralıq ===
// DİQQƏT: bunlar PROQNOZ deyil — heç bir sistem (peşəkar treyder daxil) qiymətin harada olacağını
// dəqiq bilmir. Bunlar SADƏCƏ statistik kontekstdir: (1) gündəlik EMA50/EMA200 münasibətinə görə
// bazarın hansı tərəfə "əyildiyi", (2) son real volatilitəyə (ATR) əsaslanan, qiymətin adətən
// hansı aralıqda hərəkət etdiyi. Bazar istənilən an bu aralığın kənarına çıxa bilər.
export function macroTrend(c){
  if(!c||c.length<210)return null;
  const close=c.map(x=>x.c),e50=ema(close,50),e200=ema(close,200);
  if(e50==null||e200==null)return null;
  return e50>e200?1:(e50<e200?-1:0);
}
// ATR √t miqyaslanması — maliyyədə tanınan, təxmini volatilite proyeksiyası (Brownian motion approksimasiyası)
export function expectedRange(candles1H,price,hours){
  const av=atr(candles1H);
  if(!av||!price)return null;
  const move=av*Math.sqrt(hours);
  return{low:price-move,high:price+move};
}
// ADX (trend gücü) — istiqamət vermir, ancaq trendin nə qədər real olduğunu ölçür
export function adx(c,p=14){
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
export function vwap(c,n=50){
  if(c.length<n)return null;
  const s=c.slice(-n);let pv=0,vv=0;
  for(const x of s){pv+=((x.h+x.l+x.c)/3)*x.v;vv+=x.v;}
  return vv===0?null:pv/vv;
}
// === Peşəkar treyderlərin əlavə istifadə etdiyi 4 indikator ===
// Ichimoku Cloud — Tenkan/Kijun-a əsaslanan bulud; qiymət buludun üstündə=bullish, altında=bearish
export function ichimoku(c){
  if(c.length<52)return null;
  const mid=n=>{const s=c.slice(-n);return(Math.max(...s.map(x=>x.h))+Math.min(...s.map(x=>x.l)))/2;};
  const tenkan=mid(9),kijun=mid(26),spanA=(tenkan+kijun)/2,spanB=mid(52),price=c.at(-1).c;
  const top=Math.max(spanA,spanB),bot=Math.min(spanA,spanB);
  const score=price>top?1:(price<bot?-1:0);
  return{tenkan,kijun,spanA,spanB,score};
}
// Parabolic SAR — trend istiqaməti + dönüş nöqtəsi (sadələşdirilmiş iterativ versiya)
export function parabolicSar(c){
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
export function pivotPoints(c){
  if(c.length<2)return null;
  const p=c[c.length-2],pp=(p.h+p.l+p.c)/3;
  return{pp,r1:2*pp-p.l,s1:2*pp-p.h,r2:pp+(p.h-p.l),s2:pp-(p.h-p.l)};
}
// Fibonacci Retracement — son 50 şamın diapazonuna görə 38.2/50/61.8% səviyyələri
export function fibLevels(c){
  const n=Math.min(c.length,50),s=c.slice(-n),hi=Math.max(...s.map(x=>x.h)),lo=Math.min(...s.map(x=>x.l)),diff=hi-lo;
  return{hi,lo,r382:hi-diff*0.382,r500:hi-diff*0.5,r618:hi-diff*0.618};
}

// ===================================================================================
// ANALİZ MÜHƏRRİKİ v2 — xətanı azaltmaq üçün:
//  1) YALNIZ BAĞLANMIŞ şamlar üzərində hesablanır (yarımçıq şam siqnalı "yanıb-söndürmür")
//  2) İndikatorlar 3 qrupa bölünür: TREND / MOMENTUM / AXIN (həcm). Əvvəl 15 indikator eyni səs idi və
//     trend ilə osilator bir-birini ləğv edirdi. İndi qruplar çəkili birləşir və trend+momentum uyğun olmalıdır.
//  3) "Həddindən artıq alınmış/satılmış" artıq əks səs yox, ALIŞ/SATIŞA GİRMƏ FİLTRİDİR (zirvədə AL yoxdur)
// ===================================================================================
export function emaSeries(a,p){
  const out=new Array(a.length).fill(null);
  if(a.length<p) return out;
  const k=2/(p+1);
  let e=a.slice(0,p).reduce((x,y)=>x+y,0)/p; out[p-1]=e;
  for(let i=p;i<a.length;i++){ e=a[i]*k+e*(1-k); out[i]=e; }
  return out;
}
export function macdFull(close){
  const f=emaSeries(close,12), s=emaSeries(close,26);
  const line=[]; for(let i=0;i<close.length;i++) if(f[i]!=null&&s[i]!=null) line.push(f[i]-s[i]);
  if(line.length<12) return null;
  const sig=emaSeries(line,9), h=line.map((v,i)=>sig[i]!=null?v-sig[i]:null).filter(x=>x!=null);
  if(h.length<2) return null;
  return {hist:h.at(-1), histPrev:h.at(-2)};
}
export function sgn(x,th=0){ return x>th?1:(x<-th?-1:0); }
export function clamp(x,a,b){ return Math.max(a,Math.min(b,x)); }
export function wavg(parts){ // [[value, weight], ...] — null dəyərlər ötürülür
  let s=0,w=0; for(const [v,wt] of parts){ if(v==null||Number.isNaN(v)) continue; s+=v*wt; w+=wt; }
  return w?s/w:0;
}

export function analyze(raw,opts={}){
  if(!raw||raw.length<80) return null;
  const c=raw.filter(x=>x.confirm!==0);          // yalnız bağlanmış şamlar
  if(c.length<80) return null;
  const price=raw.at(-1).c;                       // canlı qiymət yalnız giriş qiyməti üçündür
  const close=c.map(x=>x.c);
  const e9=ema(close,9),e21=ema(close,21),e50=ema(close,50),e200=ema(close,200);
  const rv=rsi(close), rvPrev=rsi(close.slice(0,-3));
  const mc=macdFull(close), bb=bollinger(close), st=stochastic(c), av=atr(c), cv=cci(c), mf=mfi(c);
  const ob=obvTrend(c,14), str=structure(c), ax=adx(c), vw=vwap(c), ich=ichimoku(c), psar=parabolicSar(c.slice(-150));
  if(av==null||rv==null||e50==null||ax==null) return null;

  // ---- TREND (çəki 0.45) ----
  const stack=((e9>e21)?1:-1)+((e21>e50)?1:-1)+((price>e50)?1:-1);
  const trend=wavg([
    [stack/3,2],
    [e200!=null?(price>e200?1:-1):null,1.5],
    [ich?ich.score:null,1],
    [psar?(psar.uptrend?1:-1):null,0.75]
  ]);
  // ---- MOMENTUM (çəki 0.30) ----
  const macdScore = mc ? sgn(mc.hist)*((sgn(mc.hist-mc.histPrev)===sgn(mc.hist))?1:0.5) : null;
  const rsiScore = clamp((rv-50)/20,-1,1)*(rvPrev!=null&&sgn(rv-rvPrev)===sgn(rv-50)?1:0.6);
  const momentum=wavg([[macdScore,1.5],[rsiScore,1.25],[str,1]]);
  // ---- AXIN / HƏCM (çəki 0.25) ----
  const flow=wavg([
    [vw!=null?(price>vw?1:-1):null,1],
    [sgn(ob),1],
    [mf!=null?clamp((mf-50)/30,-1,1):null,0.75]
  ]);

  const nv=!!opts.noVolume;   // həcmi olmayan bazarlar (forex/Deriv): axın qrupu çıxarılır
  const score=nv?100*(0.60*trend+0.40*momentum):100*(0.45*trend+0.30*momentum+0.25*flow);
  // Həddindən artıq uzanma: +1 = həddindən artıq alınmış, -1 = həddindən artıq satılmış
  const ext=(rv>=75||(st!=null&&st>=92)||(cv!=null&&cv>=200)||(bb&&price>bb.upper&&rv>68))?1
           :((rv<=25||(st!=null&&st<=8)||(cv!=null&&cv<=-200)||(bb&&price<bb.lower&&rv<32))?-1:0);
  const regime=ax<18?'range':(ax>=25?'trend':'weak');

  let signal='WAIT';
  if(score>=30&&trend>0.15&&momentum>0) signal='LONG';
  else if(score<=-30&&trend<-0.15&&momentum<0) signal='SHORT';
  const dir=signal==='LONG'?1:(signal==='SHORT'?-1:0);
  const stretched=dir!==0&&ext===dir;
  let confidence=Math.round(clamp(Math.abs(score)*1.25,0,100));
  if(stretched) confidence=Math.max(0,confidence-10);
  if(regime==='range') confidence=Math.max(0,confidence-10);

  const reasons=[];
  reasons.push(trend>0.15?'Trend ↑':(trend<-0.15?'Trend ↓':'Trend neytral'));
  reasons.push(momentum>0?'Momentum ↑':(momentum<0?'Momentum ↓':'Momentum neytral'));
  reasons.push(flow>0?'Axın alıcı':(flow<0?'Axın satıcı':'Axın neytral'));
  if(stretched) reasons.push('Həddindən artıq uzanıb');
  reasons.push(`ADX ${ax.toFixed(0)} (${regime==='trend'?'güclü':regime==='weak'?'orta':'yan bazar'})`);
  const lastC=c.at(-1);
  const spike=(lastC.h-lastC.l)>3.5*av;
  return {signal,score:Math.round(score),confidence,price,atr:av,atrPct:av/price*100,rsi:rv,adx:ax,regime,
          trend:+trend.toFixed(3),momentum:+momentum.toFixed(3),flow:+flow.toFixed(3),ext,stretched,spike,
          vwap:vw,ema50:e50,ema200:e200,reasons};
}

// SL/TP: SL son 12 şamın swing-indən (ATR ilə), amma həmişə 1.2×ATR – 3×ATR aralığında (nə çox dar, nə çox geniş)
export function buildLevels(raw,side){
  if(!raw||raw.length<40) return null;
  const c=raw.filter(x=>x.confirm!==0); if(c.length<30) return null;
  const price=raw.at(-1).c, av=atr(c); if(!av) return null;
  const recent=c.slice(-12);
  let sl;
  if(side==='LONG'){ const sw=Math.min(...recent.map(x=>x.l))-0.15*av; sl=clamp(sw,price-3*av,price-1.2*av); }
  else{ const sw=Math.max(...recent.map(x=>x.h))+0.15*av; sl=clamp(sw,price+1.2*av,price+3*av); }
  const d=side==='LONG'?1:-1;
  // çox dar stop-da komissiya riskin böyük hissəsini yeyir: ən azı MIN_STOP_PCT
  const minStop=price*Number(globalThis.process?.env?.MIN_STOP_PCT||0.8)/100;
  if(Math.abs(price-sl)<minStop) sl=price-d*minStop;
  const risk=Math.abs(price-sl);
  return {price,sl,tp1:price+d*risk,tp2:price+d*2*risk,tp3:price+d*3*risk,rr:2,atr:av,slPct:risk/price*100};
}
// Manual giriş (/open və s.) üçün — köhnə ad saxlanılıb
export function directionalLevels(c,side){ return buildLevels(c,side)||{price:c.at(-1)?.c}; }


// ===================================================================================
// RADAR SİSTEMİ — qatların ÜST-ÜSTƏ GƏLMƏSİ. Siqnal yalnız hamısı razılaşanda çıxır.
//  Qatlar (çəki): Makro 1D(8) · 4H(16) · 1H(16) · 30m(12) · 15m(14) · 5m giriş(10) · Axın(8) · Törəmə(6) · Rejim(10)
//  Sərt qapılar: böyük trend əksinə olmamalı, 15m eyni istiqamətdə, 5m əksinə olmamalı, bazar yan deyil,
//                qiymət uzanmayıb, sıçrayış yoxdur, stop məsafəsi məntiqlidir, (alt-coinlər üçün) BTC əksinə deyil.
// ===================================================================================
export const RADAR_LAYERS=[
  {k:'macro',l:'Makro 1D',s:'1D',w:8},{k:'h4',l:'4 saatlıq trend',s:'4H',w:16},{k:'h1',l:'1 saatlıq trend',s:'1H',w:16},
  {k:'m30',l:'30 dəq qurulum',s:'30m',w:12},{k:'m15',l:'15 dəq qurulum',s:'15m',w:14},{k:'m5',l:'5 dəq giriş tetikləyicisi',s:'5m',w:10},
  {k:'flow',l:'Həcm / axın',s:'Axın',w:8},{k:'deriv',l:'Funding / törəmə',s:'Funding',w:6},{k:'regime',l:'Bazar rejimi (ADX)',s:'Rejim',w:10}
];
export const dirOf=x=>!x?0:(x.signal==='LONG'?1:(x.signal==='SHORT'?-1:0));
export const leanOf=x=>!x?0:sgn(x.trend,0.15);
// qat vəziyyəti: 1 tam uyğun · 0.5 meyil uyğun · 0 neytral · -1 əks
export function tfState(x,d){
  if(!x||!d) return 0;
  const s=dirOf(x),l=leanOf(x);
  if(s===d) return 1; if(s===-d) return -1;
  if(l===d) return 0.5; return 0;
}
export const stateCredit=v=>v>0?v:(v===0?0.35:0);

// a: {tf: analyze(...)}  — saf funksiya (state-dən asılı deyil): serverdə, backtest-də və ikili bölməsində eyni məntiq
export function radarFromFrames({a,raw15,macro=null,fundingRate=null,oiDir=0,minRadar=72,btcScore=null,disableGates=[]}){
  const a15=a['15m'],a1h=a['1H'],a4h=a['4H'];
  if(!a15||!a1h||!a4h) return null;
  const parts=[[a4h.score,3],[a1h.score,3],[a['30m']?.score,2],[a15.score,2],[a['5m']?.score,1]];
  const avgScore=wavg(parts);
  const d=Math.abs(avgScore)>=25?sgn(avgScore):0;
  const st={};
  st.macro = macro==null?0:(d&&macro===d?1:(d&&macro===-d?-1:0));
  const hard=(x)=>x&&d&&(dirOf(x)===-d||x.trend*d<-0.4);
  st.h4=tfState(a4h,d); if(hard(a4h)) st.h4=-1;
  st.h1=tfState(a1h,d); if(hard(a1h)) st.h1=-1;
  st.m30=tfState(a['30m'],d); st.m15=tfState(a15,d); st.m5=tfState(a['5m'],d);
  const fl=((a15.flow||0)+(a1h.flow||0))/2*d;
  st.flow=!d?0:(fl>0.25?1:(fl>0?0.5:(fl>=-0.25?0:-1)));
  if(!d||fundingRate==null) st.deriv=0;
  else{ const f=fundingRate*d; st.deriv=f>0.0006?-1:(f>0.0003?0:(f<-0.0001||oiDir*d>0?1:0.5)); }
  st.regime=(a15.adx>=22&&a1h.adx>=20)?1:(a15.adx>=18?0.5:(a15.adx<15?-1:0));

  let radar=0;
  const layers=RADAR_LAYERS.map(L=>{ radar+=L.w*stateCredit(st[L.k]); return {k:L.k,l:L.l,s:L.s,w:L.w,v:st[L.k]}; });
  if(d&&macro===-d) radar-=8;
  if(d&&a15.stretched) radar-=10;
  if(d&&a['5m']?.stretched) radar-=6;
  radar=Math.round(clamp(radar,0,100));
  if(!d) radar=Math.min(radar,45);

  const side=d===1?'LONG':(d===-1?'SHORT':null);
  const lv=side?buildLevels(raw15,side):null;
  const btcBlock=!!d&&btcScore!=null&&d*btcScore<-35;
  const gates=[
    {k:'htf',l:'Böyük trend əksinə deyil (4H+1H)',ok:!!d&&st.h4>=0&&st.h1>=0},
    {k:'setup',l:'15 dəq siqnalı eyni istiqamətdə',ok:!!d&&st.m15===1},
    {k:'trigger',l:'5 dəq giriş əksinə deyil',ok:!!d&&st.m5>=0},
    {k:'regime',l:'Bazar trenddədir (ADX ≥ 18)',ok:!!d&&a15.adx>=18},
    {k:'stretch',l:'Qiymət həddindən artıq uzanmayıb',ok:!!d&&!a15.stretched},
    {k:'spike',l:'Qeyri-adi sıçrayış yoxdur',ok:!!d&&!a15.spike},
    {k:'risk',l:'Stop məsafəsi məntiqlidir (0.15–4%)',ok:!!(lv&&lv.slPct>=0.15&&lv.slPct<=4)},
    {k:'btc',l:'BTC əksinə güclü hərəkət etmir',ok:!!d&&!btcBlock}
  ].map(g=>disableGates.includes(g.k)?{...g,ok:true}:g);
  const failed=gates.filter(g=>!g.ok);
  const fire=!!d&&failed.length===0&&radar>=minRadar;
  const watch=!!d&&!fire&&radar>=60&&failed.length<=2;
  const grade=fire?(radar>=88?'A+':(radar>=80?'A':'B')):(watch?'RADAR':'—');
  const aligned=layers.filter(x=>x.v>=0.5).length;
  const tfMini={}; for(const tf of Object.keys(a)){ const x=a[tf]; tfMini[tf]=x?{signal:x.signal,score:x.score,trend:x.trend,momentum:x.momentum,flow:x.flow,adx:+x.adx.toFixed(1),rsi:+x.rsi.toFixed(1),stretched:x.stretched}:null; }
  const out={
    price:a15.price,signal:fire?side:'WAIT',confidence:radar,grade,watch,dir:side,
    atr:a15.atr,atrPct:a15.atrPct,rsi:a15.rsi,adx:a15.adx,regime:a15.regime,
    radar:{score:radar,layers,gates,aligned,total:layers.length,failed:failed.map(g=>g.l)},
    timeframes:tfMini,macroTrend:macro,fundingRate,oiTrend:oiDir
  };
  if(lv&&(fire||watch)){ out.sl=lv.sl;out.tp1=lv.tp1;out.tp2=lv.tp2;out.tp3=lv.tp3;out.rr=lv.rr;out.slPct=lv.slPct; }
  return out;
}
