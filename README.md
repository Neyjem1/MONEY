# SEYMUR13 v2

OKX SWAP üçün **RADAR** siqnal botu + premium dashboard + **İkili opsion (Deriv) skaneri**.

## Nə var
- **Radar sistemi** — 9 qat (1D makro, 4H, 1H, 30m, 15m, 5m, axın, funding/OI, rejim) + 8 sərt qapı. Siqnal yalnız hamısı uyğun gələndə və radar ≥ `MIN_SIGNAL_RADAR` olanda gəlir.
- **Real nəticə izləmə** — hər siqnal sonradan yoxlanılır (TP2 = +2R, Stop = −1R, BE = 0, 24 saat = 0).
- **Paper hesab** — virtual 1000 USDT, 1% risk, komissiya + sürüşmə daxil, maks. drawdown.
- **Filtrlər** — BTC filtri, xəbər filtri (±30 dəq), coin susdurma, stopdan sonra 120 dəq fasilə.
- **Premium Telegram** — düymələr: 🔕 4 saat sus · 📊 Radar · 🛡 Stop→Giriş. Əmrlər: `/radar` `/stats` `/mute` `/ikili usd cad 5m`.
- **Dashboard** — Radar · Bazar · Siqnal · **İkili** · Nəticə · Mövqe · Ayar. CSV export, səs+bildiriş, risk kalkulyatoru.
- **İkili opsion** — cüt yaz (`usd can`, `eur usd`, `btc`, `xau`, `vol 100`), vaxt seç (1m…4h), SKAN → **CALL (LONG) / PUT (SHORT) / GİRMƏ**.

## İşə salmaq
```
npm install
cp .env.example .env     # sonra .env-i doldur
npm start
```
Railway/Render-də `.env` yükləmə — dəyərləri **Variables** bölməsinə yaz.

## Backtest (öz kompüterində, OKX-ə çıxış lazımdır)
```
npm run backtest:radar -- BTC-USDT-SWAP,ETH-USDT-SWAP,SOL-USDT-SWAP 60
npm run backtest:radar -- BTC-USDT-SWAP 90 --ablate htf,btc
```

## ⚠️ Təhlükəsizlik
- `.env.example`-a **heç vaxt real açar yazma** (repo public-dirsə hamı görür).
- Köhnə versiyanın tarixçəsində əvvəl açıq qalmış açarlar ola bilər — **OKX API açarı, Telegram token və ADMIN_API_KEY dəyişdirilməlidir** (BotFather → `/revoke`).
- `TRADING_ENABLED=false`, `AUTO_TRADE=false` saxla; əvvəl paper nəticələrə bax (≥30 bağlanmış siqnal).

## Köhnə versiyaya qayıtmaq
Köhnə kod `backup-kohne-versiya` branch-ındadır:
```
git checkout main
git reset --hard backup-kohne-versiya
git push --force origin main
```
(Və ya Railway/Render-də deploy branch-ını `backup-kohne-versiya` et.)

## Dürüstlük qeydi
Heç bir skan 100% deyil. Radarın üstünlüyü real datada hələ sübut olunmayıb — əvvəl backtest və paper nəticələri izlə. İkili opsionda ödəniş ~90% olanda başa-baş üçün ~53% düzgün təxmin lazımdır.
