# خطة تطوير وتحسين TradooS — النسخة المراجَعة (بناءً على الكود الفعلي)

- **الإصدار الحالي:** 1.7.5
- **تاريخ المراجعة:** 2026-12-03
- **منهجية المراجعة:** فحص فعلي لشجرة الملفات (55 ملفاً، ~2.5 MB) وليس مجرد إعادة صياغة الخطة السابقة.
- **نطاق مستثنى:** كل ما يخص تهيئة Git / GitHub / CI (سيُنفَّذ لاحقاً بشكل منفصل).

---

## 1. الحقيقة الواردة في الكود (Baseline مُتحقَّق منه)

### 1.1 ما هو منجَز بالفعل — لا يُعاد بناؤه

| البند | الدليل في الكود | ما يبقى عليه فقط |
|---|---|---|
| تشفير المفاتيح | `src/main/vault.js` (265 سطراً): Argon2id ‏64MiB/3مرورات + AES-256-GCM مع AAD + لف `safeStorage` (DPAPI) + magic `TRDSVLT1` + تباطؤ أُسّي للمحاولات الخاطئة | تصفير الـ Buffers عند `lock()`/`wipe()`، واختبارات مفقودة |
| مفاتيح AI/Telegram لا تصل للواجهة | `aichat.js` و`telegram.js` يقرآن المفتاح داخل main فقط | تدقيق اللوجات |
| تحصين Electron | `main.js` (فحص `trusted(e)` على كل IPC، منع `will-navigate`) + `preload.js` (contextBridge مُقيَّد) مع `contextIsolation` و`sandbox` | تدقيق CSP |
| Fallback للبيانات | `data.js:373-401` نمط BINANCEF: WS أولاً + استطلاع REST كل 1.5s عند حجب الستريم، مع timeout ‏6s وbackoff | تعميم النمط على بقية المزودين |
| إلغاء الاشتراكات | `chartview.js:620-629` `destroy()` يوقف `unsub` و`_cmpUnsub` والمؤقتات و`ResizeObserver` | الاشتراكات العالمية في `data.js` (`startTickers`) والحدود الذهنية للشموع |
| إشعار ترخيص Lightweight Charts | `NOTICE.txt` موجود | عرضه داخل نافذة «حول» |
| بناء الحزمة (جزئياً) | كتلة `build` في `package.json` كاملة وصحيحة (NSIS، أيقونات، لغات 1025/`ar_SA`) | الملفات الناقصة أدناه |

### 1.2 عناصر مكسورة تُفشل الأوامر الآن (مؤكَّد)

| الأمر | يفشل لأن | ملاحظة إضافية |
|---|---|---|
| `npm test` | `test/vault.test.js` غير موجود، والمجلد `test/` غير موجود أصلاً | — |
| `npm run build:win` | `build-win.js` غير موجود في الجذر | يُستدعى أيضاً من `installer/build-installer.sh:5` |
| `npm install` | **`node_modules/` موجود لكنه فارغ تماماً**، ولا يوجد `package-lock.json` | التثبيت سينشئ القفل تلقائياً |
| `TDS_MOCK=1 npm start` | `main.js:153` يستدعي `require('./devmock')` والملف غير موجود | يُطلق فقط في وضع التطوير غير المُحزَّم |

**تصحيح للخطة السابقة:** `scripts/bump-version.js` غير موجود، لكنه أيضاً **غير مذكور في أي مكان** في الكود — المشكلة الحقيقية هي أن `installer/installer.nsi:8,18` يحتويان رقم الإصدار `1.7.5` يدوياً (`!define VERSION` و`VIProductVersion`)، فيجب توحيد مصدره.

### 1.3 التركيز الحقيقي للأحجام (تصحيح أولوية الخطة السابقة)

| الملف | الحجم | التقييم |
|---|---|---|
| `strategies-data.js` | **940.5 KB / 3 أسطر / 416 استراتيجية** | التضخم الحقيقي — يُحمَّل **متزامناً عند الإقلاع** (السكربت 12 من 31 في `index.html:24`) |
| `tools.js` + `drawings.js` | 52.5 + 52.1 KB | مقبول (منطق هندسي/Canvas) |
| `chartview.js` / `i18n.js` / `strategies.js` / `zone.js` / `data.js` | 46 / 45 / 44 / 42 / 37 KB | مقبول |
| `ui.js` | 26.7 KB / 334 سطراً | **صغير فعلاً** — الخطة السابقة كادت تخطئه |

### 1.4 بنية الواجهة الحالية

31 ملف `<script>` كلاسيكي (غير module) بترتيب ثابت، جميعها تُسجَّل على كائن عام `window.TDS` (~721 مرجعاً)، والجسر مع main هو `window.tds` من `preload.js`. **لا يوجد أي bundler** (لا esbuild/vite/webpack)، ولا `src/core/` في أي مكان. `sandbox: true` يمنع `require()` داخل الواجهة.

---

## 2. القرارات المعمارية (مُوصى بها — بانتظار الأمر)

| # | القرار | التوصية | المبرر من الكود |
|---|---|---|---|
| D1 | نظام الوحدات | **ES Modules + esbuild** في `src/core/` و`src/renderer/`، مع إبقاء `preload.js` و`main.js` كما هما (CJS) | 31 سكربتاً و721 مرجعاً عالمياً = صعوبة اختبار؛ esbuild يتيح اختبارات Node مباشرة على نفس الكود |
| D2 | التحويل التدريجي | **لا كسر للتطبيق**: نُبقي `window.TDS` كطبقة توافق، والملفات الجديدة تُصدَّر إليه في نهاية كل وحدة | يمنع إعادة كتابة 34 ملفاً دفعة واحدة |
| D3 | `strategies-data.js` | تُنقَل إلى `strategies-data.json` وتُحمَّل كسولاً عند فتح نافذة الاستراتيجيات فقط | 940 KB تُستهلك دائماً رغم استخدامها فقط في `strategies.js` و`ui.js:108` |
| D4 | المرحلتا 0 و1 قبل أي ميزة | نعم — لا Risk Engine ولا cTrader قبل سدّ المكسور | `npm test` و`npm run build:win` مكسوران الآن |

---

## 3. خطة التنفيذ — مع خريطة التغييرات على المشروع

> كل مرحلة تُحدِّد بدقة: **ملفات جديدة [+]** و**ملفات معدَّلة [~]** و**بدون حذف أي ملف قائم**.

### المرحلة 0 — سدّ الكسور الفورية (الأسبوع 1)

| الحذف/الإضافة | الملف | الوصف |
|---|---|---|
| `[+]` | `test/vault.test.js` | اختبار الخزنة: إنشاء، تشفير/فك، كشف تلاعب (`TAMPERED`)، تباطؤ المحاولات الخاطئة، تغيير كلمة المرور، تصفير المفاتيح |
| `[+]` | `build-win.js` | تعبئة `out/TradooS-win32-x64` عبر `@electron/packager` ليعمل `npm run build:win` (وينفذه أيضاً `installer/build-installer.sh`) |
| `[+]` | `scripts/bump-version.js` | تحديث رقم واحد في: `package.json` + `installer/installer.nsi` (`VERSION` و`VIProductVersion`) + `README-AR.md` |
| `[+]` | `docs/HANDOFF.md` | أوامر التشغيل والبناء المحلية |
| `[~]` | `package.json` | إضافة سكربت `start` موثَّق، وربما `test:all` لاحقاً — دون تغيير `main` أو كتلة `build` |
| `[~]` | `src/main/main.js` | إصلاح سطر 153: `require('./devmock')` → تحميل آمن (`try/catch` أو وجود ملف فارغ `devmock.js`) |
| `[~]` | `.gitignore` | **اختياري مؤجَّل** — يُستبعد حسب طلبك (Git لاحقاً) لكنه مطلوب قبل أي عملية `git init` |

**التحقق:** `npm install` → `npm start` → `npm test` → `npm run build:win`.

### المرحلة 1 — الهيكلة والتحميل (الأسبوع 1-2)

| الحذف/الإضافة | الملف | الوصف |
|---|---|---|
| `[+]` | `esbuild.config.js` (أو سكربتات في `package.json`) | بناء watch للتطوير + بناء إنتاج، مع الحفاظ على `sandbox: true` و`preload.js` خارج التجميع |
| `[+]` | `src/core/` | `data/`, `indicators/`, `strategies/`, `risk/` — منطق نقي قابل للاختبار في Node |
| `[+]` | `src/renderer/js/strategies-data.json` | نقل 416 استراتيجية إلى JSON يُحمَّل كسولاً |
| `[~]` | `index.html` | تقليل 31 سكربتاً إلى مخرجات التجميع + بقاء سكربتات الواجهة الحرجة |
| `[~]` | `strategies.js` / `ui.js` | قراءة البيانات من مصدر كسول بدلاً من `TDS.STRATS` المباشر |

**الأثر:** زمن الإقلاع ينخفض بمقدار ~940 KB غير مُستهلكة، و`src/core/` يصبح قابلاً للاختبار بدون Electron.

### المرحلة 2 — طبقة البيانات الموحّدة (الأسبوع 2-3)

| الحذف/الإضافة | الملف | الوصف |
|---|---|---|
| `[+]` | `src/core/data/registry.js` + `binance.js`, `binancef.js`, `okx.js`, `oanda.js`, `mt5.js`, `twelvedata.js`, `yahoo.js`, `stooq.js`, `ccxt.js` | عقد موحّد: `{id, capabilities, limits, history(), subscribe(), health()}` |
| `[+]` | `src/core/data/normalizer.js` | شكل شمعة موحّد `{time,open,high,low,close,volume,source,final}` |
| `[+]` | `src/core/data/candleStore.js` | حد ذهبي للذاكرة + IndexedDB للشموع التاريخية |
| `[+]` | `src/core/data/rateLimit.js` | Token Bucket لكل مزوّد (حرج لحدود Twelve Data وcTrader) |
| `[~]` | `data.js` (584 سطراً) | استبدال `fetchBase`/`subscribe`/`NATIVE` بنداء الـ Registry تدريجياً، مع إبقاء نمط fallback الحالي |

**الأثر:** كل مزوّد يُختبر على حدة، وإظهار مصدر السعر في شريط الشارت مع تنبيه فرق السعر للذهب.

### المرحلة 3 — جودة البيانات (الأسبوع 3)

| `[+]` | `src/core/data/quality.js` | فجوات زمنية، شموع مسطّحة `O=H=L=C`، طوابع مكررة/غير مرتبة، قفزات شاذة عبر ATR |
| `[+]` | مؤشر صحة المصدر | أخضر/أصفر/أحمر في واجهة الشارت |
| `[+]` | `tests/fixtures/` | بيانات مسجّلة لكل مزوّد (بدون شبكة في الاختبار) |

### المرحلة 4 — التدقيق الأمني (الأسبوع 3-4)

| `[~]` | `src/main/vault.js` | `Buffer.fill(0)` عند `lock()`/`wipe()` |
| `[~]` | `src/main/main.js` + `telegram.js` + `aichat.js` | تدقيق اللوجات ورسائل IPC ضد تسريب توكن/كلمة مرور |
| `[~]` | `index.html:5` | تدقيق CSP: تقييد `style-src 'unsafe-inline'` وتوسيع `connect-src` عند إضافة مزودين |
| `[+]` | بنية OAuth لـ cTrader | `state` عشوائي ضد CSRF، توكنات في الخزنة، تجديد تلقائي، بدون Client Secret في الكود |

### المرحلة 5 — تكامل cTrader (الأسبوع 4-5 — بموافقة Spotware)

| `[+]` | callback محلي `http://127.0.0.1:57315/callback` | تبديل code بالتوكن |
| `[+]` | `src/core/data/ctrader.js` | WS ‏5036: `ApplicationAuth ← GetAccountListByAccessToken ← AccountAuth ← SymbolsList ← GetTrendbars ← SubscribeSpots/SubscribeLiveTrendbar` |
| `[~]` | `candleStore` + Rate Limiter | 5 طلبات تاريخية/ثانية، 50 لحظية |

### المرحلة 6 — محرك المخاطر والتنفيذ (الأسبوع 5-7)

| `[+]` | `src/core/risk/riskEngine.js` | طبقة إجبارية أمام `brokers.js` و`tradebar.js`: حد حجم، حد خسارة يومي، حد صفقات، رفض بيانات `stale` أو spread مرتفع، رفض شمعة `final !== true` |
| `[+]` | Kill Switch | ظاهر دائماً في الشريط العلوي/الجانبي |
| `[+]` | Paper Trading | يمر عبر نفس محرك التنفيذ |
| `[+]` | Audit Log | كل إشارة وقرار مع السبب والسعر والنتيجة |
| `[~]` | `tradebar.js:223-233` | ربط `lotFromRisk()` بمحرك المخاطر بدل الحساب المباشر |

### المرحلة 7 — المؤشرات والـ Backtesting (الأسبوع 6-8)

| `[+]` | schema موحّد للمؤشرات | المعاملات، الافتراضيات، الحدود، المخرجات |
| `[+]` | `src/core/strategies/backtest.js` | Win Rate، Profit Factor، Max Drawdown، Expectancy، عمولة، انزلاق، منع Look-ahead، تجاهل الشمعة غير المغلقة |
| `[+]` | اختبارات مرجعية | `ta.js`/`ta2.js`/`ta3.js` مقابل قيم معروفة |
| `[~]` | واجهة الـ 416 استراتيجية | تصفية وترتيب حسب جاهزية الاختبار |

### المرحلة 8 — الذكاء والأخبار والأداء (الأسبوع 8+)

| `[~]` | `analysis.js` / `zone.js` | توثيق المنهجية + درجة ثقة + إخلاء مسؤولية |
| `[~]` | `news.js` | تخزين مؤقت، إزالة تكرار، ربط بالرموز |
| `[+]` | نافذة «حول والتراخيص» | عرض `NOTICE.txt` وإخلاء المسؤولية |
| `[+]` | `electron-updater` | تحديثات موقّعة (بعد إعداد Git لاحقاً) |

---

## 4. خطوات التشغيل السليم للمشروع

### 4.1 أول تشغيل (مرة واحدة)

```powershell
# من جذر المشروع: C:\Users\MAzzam\Desktop\TradooS-source-1.7.5\TradooS-source-1.7.5
npm install        # يملأ node_modules الفارغ وينشئ package-lock.json
                   # (electron 38.8.6 + electron-builder 26.18.0 + ccxt + hash-wasm)
```

### 4.2 التشغيل اليومي (تطوير)

```powershell
npm start          # electron .  → يقرأ package.json main = src/main/main.js
```

**عند تفعيل وضع المحاكاة (اختياري):** بعد إصلاح المرحلة 0:
```powershell
$env:TDS_MOCK="1"; npm start
```
> بدون الإصلاح، هذا الأمر يرمي خطأ لأن `src/main/devmock.js` مفقود (`main.js:153`).

### 4.3 الاختبارات

```powershell
npm test           # node test/vault.test.js  ← مكسور الآن، يعمل بعد المرحلة 0
```

### 4.4 بناء نسخة Windows

```powershell
# الخيار أ — حزمة إنتاج عبر electron-builder (يعمل الآن بعد npm install):
npm run dist                       # → dist/TradooS-Setup-1.7.5.exe
npm run dist:portable              # → نسخة محمولة

# الخيار ب — مسار packager + NSIS المخصص (مكسور الآن، يعمل بعد المرحلة 0):
npm run build:win                  # node build-win.js ثم electron-builder --prepackaged
```

**بديل مسار NSIS اليدوي** (يتطلب Git Bash أو WSL لأن الملف `installer/build-installer.sh`):
```bash
node build-win.js
# يبحث makensis داخل ~/.cache/electron-builder/nsis-*/ ثم:
cd installer && makensis installer.nsi
# الناتج: dist/TradooS-Setup-1.7.5.exe
```

### 4.5 ملاحظات تشغيل مهمة

- **`node_modules` فارغ حالياً** — لا يعمل `npm start` قبل `npm install`.
- لا يوجد `package-lock.json` — أول `npm install` سينشئه؛ يُستحسن الاحتفاظ به.
- المفاتيح والتوكنات مخزَّنة في `%APPDATA%\TradooS` عبر الخزنة المشفَّرة؛ حذف المجلد = فقدان المفاتيح (المثبّت لا يحذفه عمداً).
- جسر MT5 يحتاج Python مع حزمة `MetaTrader5` (`mt5_bridge/bridge.py`).

---

## 5. خطة التحقق

### آلية
- `npm test`: الخزنة + جودة البيانات + محرك المخاطر + المؤشرات الأساسية.
- بيانات مسجّلة في `tests/fixtures/` (بدون شبكة).
- التحقق من `npm run dist` / `npm run build:win`.

### يدوية
1. `npm start`: الإقلاع، تبديل الرموز/الفريمات، تعدد الشاشات، إغلاق شارت دون تسرب اشتراكات.
2. Paper Trading: رفض الأوامر عند تجاوز حدود المخاطر أو ضغط Kill Switch.
3. تجربة `TradooS-Setup-<version>.exe` على بيئة Windows نظيفة.

---

## 6. الالتزامات

- [ ] تأكيد القرارات D1–D4 (خاصة esbuild).
- [ ] تنفيذ المرحلة 0 والتحقق من `npm test` و`npm run build:win`.
- [ ] تفويض تنفيذ المراحل 1+ بالترتيب.
- [ ] Git/CI: **مستثناً** — يُنفَّذ لاحقاً بشكل منفصل.
