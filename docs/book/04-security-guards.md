# الفصل الرابع: حرّاس الأمان

ثلاثة أجيال من التقنية في فصل واحد: مطابقة نصية، ثم نص مع فهم للسياق، ثم تتبع تدفق البيانات بمحلل حقيقي.

## أولاً: حارس الأسرار `SecretGuard`

### السؤال يبدو سهلاً

«هل في الملف كلمة سر؟» جرّب أن تكتبها بتعبير نمطي واحد، وستبلّغ عن `"password": "Password"` في ملف الترجمة، وعن `your-api-key-here` في المثال. بعد أسبوع سيطفئ المستخدم أداتك.

### مصدر واحد للحقيقة

من رأس ملف `secret-detector.ts`:

```ts
/**
 * Unified secret detection.
 *
 * One module answers every "is this a secret?" question in Muraqib:
 * - free-text scanning for known token formats and credential assignments, used by SecretGuard and the git pre-commit hook;
 * - whole-value classification of `.env` and `package.json` values, used by `ConfigGuard`.
 *
 * Both views share one table of token formats ... Everything here is pure: no I/O, no globals.
 */
```

كان في المشروع كاشفان للأسرار (أثر من الدمج)، فدُمجا في 1.1.0. السبب: لو أضفت صيغة مفتاح جديدة في واحد ونسيت الآخر، صار خطاف git يمرّر ما يمسكه الفحص الكامل.

وعبارة **pure** (نقي: دون قراءة ملفات ولا متغيرات عامة) تعني أن اختبار الكاشف سطر واحد: أعطه نصاً وانظر الناتج.

### طبقات الحكم

```mermaid
flowchart TB
    T["نص من ملف"] --> F{"صيغة مفتاح معروفة؟<br/>مثل AKIA أو مفتاح خاص"}
    F -- نعم --> C["مشكلة حرجة مانعة"]
    F -- لا --> A{"إسناد لاسم حساس؟<br/>password أو secret أو token"}
    A -- لا --> S["صامت"]
    A -- نعم --> P{"قيمة وهمية أو نموذجية<br/>أو عنوان في ترجمة؟"}
    P -- نعم --> S
    P -- لا --> W["تحذير غير مانع<br/>أو مانع إذا بدت القيمة حقيقية"]
```

هذه أمثلة من أدوات «التصفية»:

```ts
/** Passwords that appear in documentation and local setups rather than in production. */
const SAMPLE_CREDENTIALS = new Set([
  "password", "pass", "secret", "changeme", "123456", "postgres", "root", "admin", "test" /* ... */
]);

/** A value that says it is a stand-in: `MOCK_STRIPE_WEBHOOK_SECRET`, `FAKE_PASSWORD`. */
const DECLARED_STAND_IN = /^(?:MOCK|FAKE|DUMMY)_[A-Z0-9_]+$/;

/** Most of the letters are not Latin, so the value is a sentence of a translation and not a typed credential. */
function isTranslatedText(value: string): boolean {
  const other = value.match(NON_LATIN_LETTERS)?.length ?? 0;
  return other * 2 > (value.match(LETTERS)?.length ?? 0);
}
```

لاحظ الأخيرة: إذا كان تحت مفتاح `password` جملة عربية، فهي نص واجهة لا كلمة سر. **استنتاج:** قاعدة كهذه لا تأتي من كتاب، بل من **إنذار كاذب ظهر في التجربة**، وقد سُجّل إصلاحه في 1.9.0.

ومن الأدوات أيضاً **العشوائية** (entropy): المفتاح المولَّد آلياً يبدو عشوائياً، والكلمة العادية لا. الدالة `shannonEntropy` تقيس ذلك.

### قاعدة: لا تطبع السر أبداً

من صفحة كشف الأسرار: القيمة المسندة تظهر `********` **دون طولها**. فقط المفاتيح ذات الصيغة المعروفة تُبقي أول حرفين وآخر ثلاثة، لأنها تدل على نوع المفتاح.

وكان التقرير سابقاً يكشف آخر حرفين من كلمة المرور وطولها. لاحظ الاختبار الميداني ذلك، وفي 1.10.0 أُخفيت كاملة.

> ⚠️ **فخ جميل للدراسة:** القناع جزء من نص الرسالة، ونص الرسالة جزء من **بصمة** خط الأساس. فتغيير القناع كان سيجعل كل الأسرار المقبولة سابقاً تظهر من جديد. لذلك تقبل الأداة البصمات القديمة أيضاً. الدرس: أي شيء يدخل في هوية البيانات لا يُعدَّل بخفة.

### تفصيل أداء وأمان

تعليق فوق تعبير نمطي:

```ts
 * No two adjacent parts can match the same text, so it stays linear.
```

التعبير النمطي المكتوب بإهمال قد يستغرق دقائق على نص خبيث (هجوم اسمه ReDoS). والأداة تقرأ ملفات قد يكتبها مهاجم.

## ثانياً: حارس الأنماط الخطرة `SecurityPatternsGuard`

يبحث عن أنماط محددة: تعطيل التحقق من TLS، ومفاتيح توقيع ضعيفة، و `eval` على مدخلات المستخدم، وحقن SQL و NoSQL، وطلبات الخادم المزورة (SSRF)، وإعادة التوجيه المفتوحة، و XSS، وتجزئة كلمات المرور بخوارزميات ضعيفة.

بنيته مثال نظيف على **فتح النظام للإضافة**: كل قاعدة دالة في ملف، وقائمة واحدة تجمعها.

```ts
/** The rules, in the order they were added. */
const RULES: readonly SecurityRule[] = [tlsRule, weakSecretRule, evalExecRule, sqlRule, nosqlRule,
  urlRule, xssRule, weakHashRule, passwordRule, sessionCookieRule];

/** Cheap check before any parsing: a file with none of these words cannot hold a finding. */
const WORTH_PARSING = /rejectUnauthorized|NODE_TLS_REJECT|secret|jwt|eval|exec|spawn|.../i;

export function findSecurityPatterns(content: string, file: string, rules = RULES) {
  if (rules.length === 0 || !(WORTH_PARSING.test(content) || COMPILES_CODE.test(content))) return [];
  const view = createSourceView(content, file);
  // ...
}
```

حيلتان تتكرران في المشروع كله:

1. **فحص رخيص قبل الغالي:** إذا لم تظهر أي كلمة مشبوهة، لا نحلل الملف أصلاً.
2. **التقنيع (masking):** قبل البحث، تُمحى محتويات التعليقات والنصوص وتبقى أماكنها، حتى لا يُبلَّغ عن كلمة `eval` داخل تعليق. الأسطر تبقى في مكانها فتبقى أرقامها صحيحة.

ولإسكات حالة مقصودة يكتب المطوّر `muraqib-ignore-security` على السطر أو الذي قبله.

## ثالثاً: تتبع حقن SQL، جوهرة المشروع

### المشكلة مع المطابقة النصية

```js
const sql = `SELECT * FROM users WHERE name = '${req.query.name}'`;
// ... عشرون سطراً ...
await db.query(sql);
```

القاعدة النصية تنظر إلى الاستدعاء `db.query(sql)` فترى متغيراً بريئاً. نحتاج أن **نتتبع** من أين جاء.

### المفاهيم الثلاثة

```mermaid
flowchart LR
    SRC["المنبع<br/>req.query و req.body"] --> PROP["الانتشار<br/>متغيرات ودمج ودوال"]
    PROP --> SINK["المصب<br/>query و execute"]
    PROP -. "فحص صحيح يقطع الطريق" .-> SAFE["آمن"]
```

هذا اسمه **تحليل التلوث** (Taint Analysis): البيانات من المستخدم «ملوثة» حتى يثبت العكس.

### كيف ينفَّذ؟

من رأس `analyzer.ts`:

```ts
/**
 * The file is parsed with the TypeScript compiler (syntax only, no type checker) and its statements are walked in
 * order with an abstract state: branches are analysed apart and joined, loops run twice, a checked value is safe
 * only where the check holds.
 * ...
 */
```

بلغة الطلاب:

1. **نحوّل الملف إلى شجرة صياغة** بمترجم TypeScript، دون فحص الأنواع (أسرع، ولا يحتاج تثبيت المشروع).
2. **نمشي على الأوامر بالترتيب** ونحمل «حالة مجردة»: أي المتغيرات ملوثة الآن؟
3. **عند `if`** نحلل الفرعين منفصلين ثم ندمج: إذا تلوث في أحدهما فهو ملوث.
4. **الحلقات تُمشى مرتين** ليصل تلوث آخر الدورة إلى أولها.
5. **الدوال** لها «ملخص» يُحسب مرة: أي معامل يصل إلى المصب؟ ماذا ترجع؟

مثال على التتبع عبر دالة:

```js
function find(name) {
  return db.query(`SELECT * FROM users WHERE name = '${name}'`);
}
app.get("/users", (req, res) => find(req.query.name));
```

ومثال على ما **لا** يُبلَّغ عنه:

```js
const column = COLUMNS.includes(req.query.sort) ? req.query.sort : "id";
await db.query(`SELECT * FROM users WHERE name = $1 ORDER BY ${column}`, [req.query.name]);
```

لأن `$1` قيمة مربوطة، و `column` لا يمكن أن يكون إلا من القائمة المسموحة.

### ما لا يقبله المحلل عمداً

- قائمة **منع** مثل `if (x.includes(";"))`، لأن المهاجم يجد طريقاً آخر.
- فحص الطول.
- `isNaN(parseInt(x))`، لأن `parseInt` تقرأ الرقم في أول النص وتتجاهل ما بعده.

### الحدود لها ثمن

للملخص ميزانية خطوات، وعمق الاستدعاء محدود، والدوال العودية تُعاد بعدد دورات محدود. وإذا تجاوز ملف الحدود **يُعدّ ويُذكر** في رسالة الحارس. هذا مبدأ الأمانة نفسه: لا تقل «سليم» وأنت لم تُكمل.

### لماذا هو اختياري؟

هو لا يعمل إلا إذا سمّيته:

```bash
muraqib audit --modules sql-injection-guard
```

**استنتاج:** هو أثقل وأحدث من القاعدة النصية، وتشغيله باختيار المستخدم يحمي المشاريع الحالية من نتائج مانعة مفاجئة.

### لماذا لا نستعمل المحلل لكل شيء؟

| المعيار | مطابقة نصية مع تقنيع | شجرة صياغة وتدفق |
|---|---|---|
| السرعة | عالية | أبطأ، ويحمّل المترجم في الذاكرة |
| الدقة في التدفق | ضعيفة | جيدة داخل الملف الواحد |
| ملف مكسور الصياغة | يعمل غالباً | أصعب |
| تكلفة كتابة القاعدة | قليلة | عالية: ملف التحليل وحده حوالي 1300 سطر |

القرار: **الأداة المناسبة لكل سؤال**، والمترجم لا يُحمَّل إلا إذا احتوى الملف كلمات تجعل المشكلة ممكنة.

## رابعاً: حارس الأمان على الرابط `SecurityGuard`

مختلف عن السابقين: لا يقرأ الكود، بل يفحص ترويسات الأمان في **رابط يعمل**، ولا يُنشأ إلا إذا أعطيته رابطاً.

```bash
muraqib audit --security-url http://localhost:3000
```

## فسّر لنفسك

1. لماذا يعتبر الإنذار الكاذب `critical` أخطر على الأداة من تفويت مشكلة `info`؟
2. لماذا يجب أن يكون فحص «آمن» في المحلل مبنياً على السماح لا على المنع؟
3. ما الذي سيحدث لو طبع التقرير السر كاملاً في سجل CI عام؟

## استرجع

1. ما المنبع والمصب في تحليل التلوث؟
2. ما فائدة تقنيع التعليقات مع الحفاظ على عدد الأسطر؟
3. لماذا دُمج كاشفا الأسرار في كاشف واحد؟

[السابق](03-architecture.md) | [التالي: بقية الحرّاس](05-other-guards.md)
