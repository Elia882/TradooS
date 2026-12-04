# HANDOFF — TradooS v1.7.5

دليل تشغيل وبناء المشروع لمن يستلم العمل. خطة التطوير الكاملة في [`../PLAN.md`](../PLAN.md).

---

## 1. المتطلبات

| الأداة | الإصدار | ملاحظة |
|---|---|---|
| Node.js | 18+ (يفضَّل 20 LTS) | يُشترَط لـ `npm` وسكربتات البناء |
| npm | يُركَّب مع Node | لا يوجد `yarn.lock`/`pnpm-lock.yaml` — استخدم npm |
| Windows | 10/11 x64 | بناء المثبّت عبر NSIS |
| Python (اختياري) | 3.8+ مع حزمة `MetaTrader5` | لجسر MT5 فقط (`mt5_bridge/bridge.py`) |
| Git Bash أو WSL (اختياري) | — | لتشغيل `installer/build-installer.sh` |

---

## 2. أول تشغيل

```powershell
npm install
```

يملأ `node_modules/` (الذي قد يُسلَّم فارغاً) وينشئ `package-lock.json`.

> احتفظ بـ `package-lock.json` بعد توليده — هو ما يضمن إعادة بناء مطابقة للإصدارات.

---

## 3. الأوامر اليومية

```powershell
npm start              # تشغيل التطوير: electron .
npm test               # اختبارات الخزنة: node test/vault.test.js
```

### وضع المحاكاة (اختياري)
```powershell
$env:TDS_MOCK="1"; npm start
```
يعمل فقط في وضع التطوير (غير المُحزَّم). إن وُجد `src/main/devmock.js` يُستخدم، وإلا يمر الطلب على المسار الحقيقي تلقائياً.

---

## 4. البناء والتوزيع

### المسار أ — electron-builder (المسار الأساسي)
```powershell
npm run dist              # → dist/TradooS-Setup-<version>.exe   (NSIS)
npm run dist:portable     # → نسخة محمولة بدون تثبيت
```

### المسار ب — packager ثم NSIS مخصص
```powershell
npm run build:win
# ينفّذ:  node build-win.js
#         electron-builder --win --x64 --prepackaged out/TradooS-win32-x64
```

### المسار ج — NSIS يدوي (يتطلب Git Bash)
```bash
node build-win.js
cd installer && makensis installer.nsi
# الناتج: dist/TradooS-Setup-<version>.exe
```
`build-installer.sh` يبحث عن `makensis` داخل `~/.cache/electron-builder/nsis-*/`.

### ما ينتجه `build-win.js`
```
out/TradooS-win32-x64/
  TradooS.exe
  resources/
    app.asar            src/** + package.json + الاعتماديات الإنتاجية
    mt5_bridge/         خارج الـ asar عمداً — بايثون يقرأه مباشرة
    icon.ico            يستخدمه installer.nsi لاختصارات القائمة/سطح المكتب
```

---

## 5. تغيير رقم الإصدار

```powershell
node scripts/bump-version.js            # عرض الإصدار الحالي
node scripts/bump-version.js 1.8.0      # تحديثه في كل الأماكن
```

يُحدِّث: `package.json` ← `installer/installer.nsi` (‏`VERSION` و`VIProductVersion`) ← اسم المثبت في `README-AR.md`.
لا يلمس عناوين سجل التغييرات (مثل «الجديد في 1.1»).

---

## 6. التحقق قبل أي إصدار

1. `npm test` — كل الاختبارات خضراء.
2. `npm start` — الإقلاع، تبديل الرموز والفريمات، تعدد الشاشات، إغلاق شارت دون تسرب اشتراكات.
3. `npm run dist` — ينتج `dist/TradooS-Setup-<version>.exe`.
4. تجربة المثبّت على بيئة Windows نظيفة.

---

## 7. أرشيف البيانات الحساسة

- المفاتيح والتوكنات: `%APPDATA%\TradooS\vault.dat` (مشفَّرة بـ Argon2id + AES-256-GCM + DPAPI).
- حذف المجلد = فقدان المفاتيح نهائياً. المثبّت **لا يحذفه** عمداً (انظر `installer/installer.nsi` قسم Uninstall).
- لا تُرفَق أي ملف `.dat` أو `.env` في المستودع.

---

## 8. بنية المصدر

```
src/main/       العملية الرئيسية: النوافذ، IPC، الخزنة، الوسطاء، جسر Python
                main.js · preload.js · vault.js · brokers.js · mt5.js · telegram.js · aichat.js
src/renderer/   الواجهة: 31 ملف <script> كلاسيكي مرتّباً على كائن window.TDS
                index.html · css/app.css · js/* · vendor/lightweight-charts
mt5_bridge/     bridge.py — جسر MetaTrader5 (يُنشَر كـ extraResources)
installer/      installer.nsi · build-installer.sh · strat-parse.py
assets/         الأيقونات وصور المثبّت
```

- **لا يوجد bundler** حالياً: `index.html` يحمّل الملفات بالترتيب، وكل ملف IIFE يسجّل نفسه على `window.TDS`.
- الجسر مع العملية الرئيسية هو `window.tds` المُقدَّم من `preload.js` (‏contextBridge، مع `contextIsolation` و`sandbox`).
- `sandbox: true` يعني **لا `require()` داخل الواجهة**.
