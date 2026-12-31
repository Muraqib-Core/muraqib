# الفصل الثالث: المعمارية الأساسية

هذا أهم فصل. إذا فهمته فهمت المشروع كله.

## الصورة الكبيرة

```mermaid
flowchart TB
    subgraph IN["المدخلات"]
        CLI["سطر الأوامر"]
        LIB["المكتبة"]
        EXT["إضافة المحرر"]
    end
    CLI --> CTX["AuditContext<br/>معلومات المشروع"]
    LIB --> CTX
    EXT --> CTX
    CTX --> ORC["AuditOrchestrator<br/>المنسّق"]
    ORC --> FAC["GuardFactory<br/>المصنع"]
    FAC --> G1["SecretGuard"]
    FAC --> G2["AsyncGuard"]
    FAC --> G3["DockerGuard"]
    FAC --> G4["..."]
    G1 --> R["AuditResult لكل حارس"]
    G2 --> R
    G3 --> R
    G4 --> R
    R --> AGG["تجميع وترتيب"]
    AGG --> IG["تطبيق التجاهل وخط الأساس"]
    IG --> OUT["تقرير ورمز خروج"]
```

خمس كلمات يجب أن تحفظها: **حارس، مصنع، منسّق، نتيجة، مشكلة**.

## أولاً: شكل البيانات

قبل أي منطق، اسأل: ما شكل الشيء الذي يتنقّل في النظام؟

```ts
export interface AuditIssue {
  code: string;                                        // رمز ثابت مثل SEC_SQL_CONCAT
  severity: "critical" | "error" | "warning" | "info";
  title: string;
  message: string;
  location?: { file?: string; line?: number; column?: number } | undefined;
  recommendation?: string | undefined;
  tags: string[];
  module?: string;                                     // أي حارس أنتجها
  // ... حقول اختيارية تأتي من طبقة المسح
}

export interface AuditResult {
  status: "ok" | "issues" | "warning" | "error";
  module: string;
  issues: AuditIssue[];
  message: string;
  timestamp: number;
  duration: number;
  scan?: ScanAuditMetadata;
}
```

**لماذا هذا الشكل؟** سجل القرار في المشروع يقول: شكل واحد يعني أن صيغ التقارير وخط الأساس وملف SARIF وتقرير الوكيل لا تحتاج أي معاملة خاصة لأي حارس. عشرون حارساً وخمس صيغ تقرير تصير 20 زائد 5، لا 20 ضرب 5.

**لماذا `code` منفصل عن `message`؟** الرسالة للإنسان وقد نعدّل صياغتها. الرمز للآلة ولا يتغير.

## ثانياً: الحارس الأصلي `BaseGuard`

```ts
export abstract class BaseGuard {
  protected readonly module: string;

  /** Execute the audit logic. Must be implemented by subclasses. */
  abstract execute(): Promise<AuditResult>;

  async run(): Promise<AuditResult> {
    // Local start: safe when several run() calls overlap on one instance.
    const start = Date.now();
    this.startTime = start;
    let result: AuditResult;
    try {
      result = await this.execute();
    } catch (error) {
      result = this.createErrorResult(error);
    }
    return { ...result, duration: Math.max(0, Date.now() - start) };
  }
  // ...
}
```

هذا اسمه **نمط القالب** (Template Method): الأصل يكتب الهيكل (قِس الوقت، جرّب، التقط الخطأ)، والابن يملأ خطوة واحدة هي `execute()`.

ثلاث تفاصيل صغيرة تستحق التوقف:

1. **`start` متغير محلي**، لأن استدعاءين متداخلين على نفس الكائن لا يجوز أن يدوسا على وقت بعضهما.
2. **الخطأ يتحول إلى نتيجة** بالرمز `GUARD_ERROR`، فلا يقتل حارسٌ معطوب بقية الحرّاس.
3. **الحارس المعطوب لا يعني «سليم»**: خطورته `error`، فيفشل التشغيل. الصمت أخطر من الفشل.

وحالة اللون تُشتق من أخطر مشكلة، ولا يكتبها الحارس بيده:

```ts
const STATUS_BY_SEVERITY = [
  ["critical", "error"],
  ["error", "issues"],
  ["warning", "warning"],
];
```

### دالة `skipped()`: الأمانة في الكود

```ts
/**
 * Return the result of a check that could not run (nothing to measure). The status stays `ok`, but the
 * info issue keeps the gap visible, so callers can tell a skipped check from a verified pass.
 */
protected skipped(reason: string): AuditResult
```

إذا طلبت فحص رابط ولم تعطِ رابطاً، لا يقول مُراقِب «نجح»، بل «تم التخطي». الفرق بين «فحصتُ ولم أجد» و«لم أفحص» هو الفرق بين الأمان ووهم الأمان.

## ثالثاً: المصنع `GuardFactory`

مكان **واحد** يعرف كل الحرّاس:

```ts
createAllGuards(config: GuardConfig): BaseGuard[] {
  return [
    this.createMemoryGuard(config.memoryOptions),
    this.createCompatibilityGuard(config.projectRoot),
    ...(config.asyncTargetPath ? [this.createAsyncGuard(config.asyncTargetPath)] : []),
    ...(config.dockerProjectRoot ? [this.createDockerGuard(config.dockerProjectRoot)] : []),
    ...(config.securityTargetUrl ? [this.createSecurityGuard(config.securityTargetUrl)] : []),
    // ...
    ...this.customGuards.map((provider) => (typeof provider === "function" ? provider(this.context) : provider)),
  ];
}
```

القاعدة: الحارس الذي يحتاج هدفاً (مساراً أو رابطاً) **لا يُنشأ** إلا إذا وُجد الهدف.

لماذا مصنع وليس سجلاً عاماً (global registry)؟ سجل القرار واضح: التسجيل يخص نسخة واحدة من المصنع، فمنسّقان في نفس العملية لا يرى أحدهما حرّاس الآخر. السجل العام يصنع حالة مشتركة خفية تخرّب الاختبارات.

ومتى أضيف `customGuards`؟ في الإصدار 1.7.0، لأن المنسّق كان يصنع مصنعه بنفسه، فلم يكن أمام مطوّر خارجي طريق ليضيف حارسه **داخل** الأداة.

## رابعاً: المنسّق `AuditOrchestrator`

قائد الأوركسترا: يطلب الحرّاس من المصنع، ويصفّيهم، ويشغّلهم معاً، ويجمع ويرتّب.

```ts
private async executeGuardsInParallel(guards: BaseGuard[]): Promise<AuditResult[]> {
  const promises = guards.map(async (guard) => guard.run());
  const results = await Promise.allSettled(promises);

  return results.map((result, index) =>
    result.status === "fulfilled" ? result.value : this.rejectedResult(guards[index], index, result.reason)
  );
}
```

**لماذا `allSettled` وليس `all`؟** لأن `Promise.all` يسقط كله عند أول رفض، ونحن نريد تقرير الحرّاس الباقين. وهذا حزام أمان ثانٍ فوق `try` الموجود داخل `run()`.

> **ملاحظة صادقة:** «متوازي» هنا لا تعني عدة أنوية. Node ينفّذ JavaScript على خيط واحد. المكسب الحقيقي في تداخل انتظار الملفات والشبكة والعمليات الخارجية، أما الحسابات الثقيلة فتنتظر دورها.

## خامساً: السياق `AuditContext`

معلومات يحتاجها كل الحرّاس تُجمع مرة واحدة: جذر المشروع، والبيئة، وإصدار Node و npm، وفرع git.

انظر إلى تعليق صغير في هذا الملف يكشف طريقة تفكير المشروع:

```ts
/**
 * npm --version is cwd-independent, so it is probed once per process. It runs from the folder of the Node binary, never
 * from the audited project: `npm.cmd` looks for `node` in the current folder first.
 */
```

حتى سؤال «ما إصدار npm؟» لا يُنفّذ من داخل المشروع المفحوص، لأن المشروع قد يزرع برنامجاً باسم مزيف.

## سادساً: رمز الخروج، وهو لغة CI

| الرمز | المعنى |
|---|---|
| `0` | لا توجد مشاكل تمنع |
| `1` | مشاكل مانعة عند العتبة أو أعلى |
| `2` | خطأ في كتابة الأمر |
| `3` | ماسح فشل، فالنتيجة غير موثوقة |

العتبة الافتراضية `error`، وتغيّرها بالخيار `--fail-on`. ولاحظ هذا التفصيل:

```ts
/**
 * Combine `--fail-on` with the legacy `--fail-on-warning` switch. When both are given the stricter one
 * (the lower severity) wins, so adding `--fail-on-warning` never relaxes a gate.
 */
```

المبدأ: عند التعارض يفوز **الأشد**، فلا يمكن لخيار إضافي أن يرخي البوابة بالخطأ.

## البدائل التي لم نخترها

| البديل | لماذا ليس هو (**استنتاج** إلا ما ذُكر) |
|---|---|
| دوال منفردة لكل فحص | كانت البداية، وكل دالة تعالج الخطأ والوقت بطريقتها. تُركت |
| خلطات (mixins) بدل الوراثة | وثيقة المعمارية: الوراثة المفردة أبسط، وتتبّع الأخطاء أسهل |
| معمارية إضافات بتحميل ديناميكي من المشروع المفحوص | يعني تشغيل كود المشروع أثناء فحصه، وهذا ممنوع أمنياً |
| خدمات مصغّرة أو خادم | أداة تعمل محلياً وفي CI لا تحتاج خادماً، والخادم يعني إرسال الكود خارج الجهاز |
| محلل بشجرة صياغة كاملة لكل القواعد | أدق، لكنه أثقل. اختير الفحص النصي الخفيف لأغلب القواعد، والمحلل لما يحتاجه فعلاً. التفاصيل في الفصل الرابع |

## فسّر لنفسك

1. لماذا يلتقط `run()` الأخطاء **و** يستعمل المنسّق `allSettled`؟ أليس أحدهما كافياً؟
2. لماذا `skipped()` حالتها `ok` لكنها تضيف مشكلة بمستوى `info`؟

## استرجع

1. ما الفرق بين دور المصنع ودور المنسّق؟
2. ماذا يعني رمز الخروج `3`؟
3. ما اسم النمط الذي يمثله `run()` مع `execute()`؟

[السابق](02-beginnings.md) | [التالي: حرّاس الأمان](04-security-guards.md)
