# IELTS Watch — بوت مراقبة مواعيد IELTS (British Council الجزائر)

بوت تيليغرام يراقب **المواعيد العامة** في بوابة الحجز الرسمية (دون تسجيل دخول
ودون تجاوز أي حماية)، وينبّهك عند ظهور موعد جديد. التحكّم كله داخل تيليغرام،
والإدارة عبر **Mini App خاصة بك وحدك** لقبول/رفض المستخدمين.

> مبدأ أساسي: المراقبة من الصفحة العامة فقط، بوتيرة هادئة. إن ردّت البوابة
> بـ 403/429 (رفض الوصول الآلي) يتوقف البوت بهدوء ولا يحاول الالتفاف.

---

## 1) ما تحتاجه مسبقا
- حساب Cloudflare مجاني.
- Node.js و npm على جهازك.
- بوت تيليغرام: افتح **@BotFather** → `/newbot` → احصل على **التوكن**.
- رقم حسابك في تيليغرام: افتح **@userinfobot** → خذ الـ **ID** الرقمي.

## 2) تثبيت الأدوات
```bash
npm install
npx wrangler login
```

## 3) إنشاء مخزن KV
```bash
wrangler kv namespace create STATE
```
انسخ المعرّف الظاهر (`id = "..."`) وضعه في `wrangler.toml` مكان `ضع_هنا_معرّف_الـKV`.

## 4) ضبط القيم والأسرار
في `wrangler.toml` اضبط:
- `OWNER_ID` = رقم حسابك (من @userinfobot).

ثم الأسرار (لا تُكتب في الملفات):
```bash
wrangler secret put BOT_TOKEN        # الصق توكن البوت
wrangler secret put WEBHOOK_SECRET   # اكتب أي نص سري طويل من اختيارك
```

## 5) أول نشر
```bash
npx wrangler deploy
```
سيظهر رابط مثل: `https://ielts-watch.<اسمك>.workers.dev`
- ضعه في `wrangler.toml` عند `PUBLIC_BASE_URL`.
- أعد النشر: `wrangler deploy` (ليظهر زر «لوحة الإدارة» داخل البوت).

## 6) ربط الـ webhook
استبدل `<TOKEN>` و`<SECRET>` و`<URL>`:
```bash
curl "https://api.telegram.org/bot<TOKEN>/setWebhook?url=<URL>/webhook&secret_token=<SECRET>"
```
`<SECRET>` هو نفس `WEBHOOK_SECRET`.

## 7) الفحص عبر Playwright وCloudflare Browser Run
يستخدم Worker الحزمة الرسمية `@cloudflare/playwright` لفتح صفحة الحجز العامة ثم
قراءة نقطة المواعيد العامة. يتطلب ذلك تفعيل Browser Run في حساب Cloudflare؛ إعداد
الـbinding موجود في `wrangler.toml`. لا تُستخدم بيانات دخول أو كوكيز، ولا تُخفى
الأتمتة ولا تُتجاوز الحماية. إذا أعادت البوابة 403 أو 429 يتوقف الفحص ويُبلّغ
المالك؛ لا يمكن ضمان إتاحة المواعيد إذا رفض الموقع جلسات Browser Run.

الجدولة الافتراضية في هذا المستودع كل 15 دقيقة. صفحة Cloudflare الرسمية تذكر أن
Browser Run قد يُعرَف كطلب آلي، وأن تغيير User-Agent لا يتجاوز حماية المواقع:
https://developers.cloudflare.com/browser-run/playwright/

## 8) التجربة
- أرسل `/start` للبوت كمالك → سترى الإعدادات + زر «لوحة الإدارة».
- من حساب آخر، أرسل `/start` → يصبح «قيد الانتظار»، ويصلك إشعار.
- اقبل أو ارفض من الأزرار داخل الإشعار نفسه، أو من «لوحة الإدارة».
- لنشر التنبيهات في قناة: أضف البوت مشرفا فيها مع صلاحية النشر، ثم اضغط زر الربط الذي يصلك، أو أرسل `/channel`.

---

## بنية المشروع
```
wrangler.toml        إعدادات Cloudflare (KV, Cron, المتغيرات)
src/config.js        المراكز، الأنواع، ساعات المراقبة، رابط المواعيد العام
src/telegram.js      اتصال Telegram API + تحقق initData للـ Mini App
src/premium.js       رموز Premium داخل الرسائل
src/store.js         التخزين على KV (مستخدمون + مواعيد مرصودة)
src/bot.js           الأوامر والأزرار ونظام القبول/الرفض
src/watch.js         المراقبة الدورية + صياغة التنبيه
src/index.js         التوجيه: webhook + API + Mini App + Cron
public/admin.html    واجهة الإدارة (Mini App)
```

## ملاحظات
- الفحص كل دقيقتين من 20:48 إلى 23:58 بتوقيت الجزائر (96 فحصا يوميا). يُضبط في `wrangler.toml` و`WATCH_HOURS` في `src/config.js`.
- إذا رفضت البوابة الوصول، ينتظر البوت ساعة قبل المحاولة التالية.
- تشغيل Browser Run يخضع لتوفره وحدوده في حساب Cloudflare.
- الطبقة المجانية تكفي هذا الحجم بسهولة (Workers + KV + Cron).
- لا تضع التوكن أو الأسرار في git أبدا.
