# حالة العمل — نقطة التوقف

> آخر تحديث: 2026-12-04 · الخطة الكاملة في [`../PLAN.md`](../PLAN.md) · دليل التشغيل في [`HANDOFF.md`](HANDOFF.md)

---

## ✅ ما اكتمل

### المرحلة 0 — سدّ الكسور (مكتملة 100%)

| البند | الحالة |
|---|---|
| `npm install` | ✅ 355 حزمة + `package-lock.json` |
| `test/vault.test.js` | ✅ 22/22 |
| `build-win.js` | ✅ مكتوب (packager + `mt5_bridge` خارج asar + `icon.ico`) |
| `scripts/bump-version.js` | ✅ **مُختبَر فعلياً** — يحدّث `package.json` + `installer.nsi` + اسم المثبت في README |
| `docs/HANDOFF.md` | ✅ |
| إصلاح `devmock` في `src/main/main.js` | ✅ تحميل كسول وآمن |
| فحص الأسرار | ✅ نظيف — لا مفاتيح مضمّنة |

### المرحلة 1 — الهيكلة (مكتملة 100%)

| البند | الحالة |
|---|---|
| **تحميل كسول لـ `strategies-data.js`** (940 KB) | ✅ جديد `js/stratstore.js` — لا يُحمَّل إلا عند الحاجة |
| **esbuild** | ✅ `esbuild 0.28.2` — `npm run build:core` (16ms) و`npm run watch:core` |
| **`src/core/`** | ✅ مع `package.json` مُتداخل `type:module` — قابل للاختبار في Node مباشرة بدون كسر Electron (اللي CJS) |
| اختبارات متعددة | ✅ جديد `test/run.js` — `npm test` يشغّل كل `*.test.js` تلقائياً |
| `start` script | ✅ يبني الحزمة قبل الإقلاع |

### المرحلة 2 — طبقة البيانات (مكتملة على مستوى `src/core/` — بانتظار ربط الواجهة)

| الوحدة | الاختبارات |
|---|---|
| `src/core/data/normalizer.js` — الشكل الموحّد للشمعة + `tfSeconds` + `final`/`stale` | ✅ 15 |
| `src/core/data/rateLimit.js` — Token Bucket + Fixed Window | ✅ 12 |
| `src/core/data/registry.js` — عقد المزوّدين + صحة + فشل تدريجي + `historyWithFailover` | ✅ 16 |
| `src/core/data/candleStore.js` — حدّ ذهبي للذاكرة + دمج + persistence | ✅ 16 |
| `src/core/data/providers/binance.js` — Spot + Futures (REST paging + WS + تراجع REST) | ✅ 15 |
| `src/core/data/providers/okx.js` · `yahoo.js` · `stooq.js` · `ipcProvider.js` (MT5/OANDA/TD/CCXT) | ✅ 6 |

### المرحلة 3 — جودة البيانات (النواة مكتملة ومُختبَرة)

| الوحدة | الاختبارات |
|---|---|
| `src/core/data/quality.js` — فجوات زمنية + شموع مسطّحة `O=H=L=C` + تكرار/ترتيب + قفزات ATR + تقييم صحة (`green`/`yellow`/`red`) | ✅ 6 |

### المرحلة 4 — التدقيق الأمني (مُراجَع على مستوى `src/main/` و`index.html`)

- ✅ `src/main/vault.js`: تصفير `this.key.fill(0)` مطبّق في `lock()` و`changePassword()` مع مسح البايتات في `wipe()`.
- ✅ `src/main/main.js` · `telegram.js` · `aichat.js` · `mt5.js`: لا يوجد تسريب مفاتيح أو توكنات في اللوجات (`telegram.js` يتجنب طباعة URL التوكن، و`mt5.js` يمرّر كلمة المرور عبر `stdin`).
- ✅ `src/renderer/index.html:5`: سياسة CSP مقيّدة (`script-src 'self'`, `object-src 'none'`, `frame-src 'none'`).

### المرحلة 6 — محرك المخاطر والتنفيذ (النواة مكتملة ومُختبَرة)

| الوحدة | الاختبارات |
|---|---|
| `src/core/risk/riskEngine.js` — حد الحجم + حد الخسارة اليومي + حد الصفقات + رفض `stale`/السبريد العالي/الشمعة غير المغلقة + Kill Switch + Audit Log | ✅ 4 |

**حزمة المتصفح:** `src/renderer/js/core.js` — 57.3 KB، تكشف `TDS.core.{candles,rateLimit,registry,candleStore,quality,riskEngine,providers}`

**الاختبارات: 9 حزم / 112 اختباراً — كلها ناجحة (10.0 ثانية)**

---

## ⚠️ ما يعرقلنا

**ثنائي Electron غير مُنزَّل** — `node_modules/electron/dist/` غير موجود.

- المحاولة الأولى: `ReadError: The server aborted pending request`
- المحاولة الثانية: `AggregateError [ETIMEDOUT]` إلى GitHub Releases

⇒ **`npm start` لا يعمل**، فلم أستطع التحقق من إقلاع الواجهة فعلياً.

### لإصلاحه (أول ما تتوفر شبكة جيدة)
```powershell
node node_modules/electron/install.js
# عند الفشل، جرّب مرآة بديلة:
$env:ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
node node_modules/electron/install.js
npm start
```

---

## 🔜 المتبقي بالترتيب

### فور توفر Electron — تحقق إلزامي
- [ ] `npm start` — الإقلاع، تبديل الرموز/الفريمات، إغلاق شارت
- [ ] **تأكيد أن مؤشر الاستراتيجيات المحفوظ يظهر** (التحميل الكسول الجديد)
- [ ] فتح تبويب الاستراتيجيات → يعرض `…` ثم يحمّل 416 استراتيجية
- [ ] `npm run build:win` → `out/TradooS-win32-x64`

### المرحلة 2 و3 — ربط الواجهة (تتطلب التطبيق شغّالاً)
- [x] مزوّدات النواة: `okx.js` · `yahoo.js` · `stooq.js` · `ipcProvider.js` (`MT5` / `OANDA` / `TD` / `CCXT`)
- [ ] **ربط `src/renderer/js/data.js` بالـ Registry** (خطوة عالية الخطورة — تتطلب التطبيق شغّالاً)
- [ ] `candleStore` بخزنة IndexedDB في المتصفح
- [ ] إظهار مصدر السعر في شريط الشارت + مؤشر صحة المصدر (`quality.js`)

### المرحلة 4 — المتبقي
- [ ] بنية OAuth لـ cTrader (عند التجهيز للمرحلة 5)

### المرحلة 5 و6 و7 و8 — المتبقي
- [ ] cTrader (بموافقة Spotware)
- [ ] ربط `riskEngine.js` بـ `tradebar.js` و`brokers.js` + زر Kill Switch وواجهة Paper Trading
- [ ] المؤشرات + `src/core/strategies/backtest.js` + اختبارات مرجعية
- [ ] المرحلة 8: `analysis.js` / `zone.js` + `news.js` + نافذة التراخيص + `electron-updater`

### مستثنى كما اتفقنا
**Git / CI** — تُنفَّذ منك بشكل منفصل.

---

## 🐛 أخطاء حقيقية وجدتها باختباراتي في الكود الذي كتبته

1. **`rateLimit`**: استخدمت `0` كعلامة "لم يُهيَّأ" بينما `0` قيمة وقت شرعية → تضيع أول فترة تعبئة.
2. **`candleStore.update()` يتخطّى حدّ الذاكرة** — أي مسار البث الحيّ كان يسمح بنمو لا نهائي.
3. **`candleStore({max:0})`** → `0 || 5000` يبتلع القيمة فتصبح 5000 بدل 100.
4. **`slice(x, null)`** يرجع فارغاً — سلسلة البحث الثنائية تبدأ من `start` بدل بداية المصفوفة.
5. **أول `setTimeframe`** كان يمسح البيانات لأنه يقارن بـ `null`.
6. **`load()`** كان يعلّم المتجر "متغيّر" رغم أنه للتو قرأ من المخزن.
7. **binance: انقطاع WS بعد نجاحه** لم يعد للاستطلاع — العلامة `gotMessage` كانت تعني "تلقيت قط" بدل "أتلقى الآن".
8. **binance**: `history()` كانت ترجع صفحات غير مرتّبة إن أعادت Exchange صفحة تنازلية.

> كلها اكتشفتها باختبارات كتبتها، لا بالإصلاح اليدوي.

---

## ⚡ ملاحظات
- `npm test` **محلي بالكامل** ولا يحتاج شبكة — أداة التحقق السريعة.
- لا تعدّل `package.json` عبر `JSON.parse/stringify` — أتلف بايتات غير مرتبطة (صار الاستبدال موجَّهاً).
- `src/core/**` موديولات ESM pure — لا DOM ولا Electron ولا شبكة، وتُستورد مباشرة من الاختبارات.
