# SEYMUR13 V2 — Dəyişikliklər

Bu versiyada yalnız siqnal dəqiqliyini və riskin idarəsini yaxşılaşdırmaq üçün seçilmiş hissələr dəyişdirilib.

## Dəyişənlər
- İndikator səsverməsi kateqoriyalara və çəkilərə bölündü; eyni tip indikatorların təsiri azaldıldı.
- RSI/Stochastic/CCI oversold/overbought vəziyyətini avtomatik LONG/SHORT kimi qəbul etmir; trend kontekstində işləyir.
- MACD yalnız sıfır xəttinə görə deyil, momentum istiqamətinə görə qiymətləndirilir.
- ADX < 15 olduqda `NO TRADE` / `WAIT` filtri tətbiq olunur; ADX >= 25 yalnız məhdud bonus verir.
- 4H=35%, 1H=30%, 30m=20%, 15m=15% timeframe çəkiləri tətbiq edildi.
- 4H və 1H əks istiqamətdədirsə yeni əsas siqnal bloklanır.
- Funding/OI artıq yalnız BTC üçün yox, aktiv scan siyahısındakı SWAP-lar üçün yenilənir.
- Auto-trade leverage default olaraq daha konservativ edildi: yüksək confidence + aşağı ATR üçün maksimum 3x; 80+ üçün 2x; 72+ üçün 1x.
- Açıq mövqelər maksimum 2-yə endirildi və yüksək korrelyasiyalı eyni-istiqamətli mövqelər bloklanır.
- Multi-timeframe backtest artıq 24 saat sonrakı qiyməti sadəcə müqayisə etmir; 1m data ilə TP/SL first-touch nəticəsini ölçür.
- Multi-TF backtest confidence qruplarının real win-rate-ini ayrıca göstərir.

## Qəsdən dəyişdirilməyənlər
- Dashboard/UI dizaynı
- Telegram komandalarının strukturu
- OKX API interfeysi
- Manual `/open` mexanizmi
- Mövcud kill-switch və slippage qoruması
- Mövcud symbol siyahısı və server infrastrukturu
