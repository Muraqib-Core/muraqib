# اختبار ميداني: Muraqib على documenso

**التاريخ:** 2026-12-23
**الأداة:** `@muraqib/core@1.8.0` من npm
**المشروع:** documenso، commit `1af80278`، على نسخ محلية فقط
**البيئة:** Linux، وNode 22 للفحص، وNode 24.24 للوكيل والبناء والاختبارات

أعدتُ أيضاً تشغيل أهم الأمثلة على كود الفرع `claude/compassionate-feynman-rwxp2h` (commit `3576be0`، تقدّم الفرع أثناء الاختبار). رقم إصداره ما زال 1.8.0، لكن فيه إصلاحات غير منشورة على npm.

## الخلاصة

| # | المشكلة | الخطورة | npm 1.8.0 | الفرع |
|---|---|---|---|---|
| 1 | الوكيل يقبل إصلاحاً يكسر type-check في monorepo | حرجة | موجودة | موجودة |
| 2 | نقل hash كلمة المرور إلى متغير بيئة | حرجة | موجودة | مُصلَحة |
| 3 | OSV يتجاهل ملف القفل: إنذارات كاذبة وثغرات فائتة | عالية | موجودة | مُصلَحة |
| 4 | حقن SQL لا يُفشل CI (خروج 0) | عالية | موجودة | مُصلَحة |
| 5 | الدورات عبر `import()` الديناميكي تُحسب أخطاء | متوسطة | موجودة | موجودة |
| 6 | إنذارات كاذبة أخرى، وتكرار مع `--osv` | متوسطة | موجودة | أُصلح تكرار `--osv` وإنذار tsconfig |
| 7 | `await` مفقود لم يُكتشف | متوسطة | موجودة | العدد لم يتغير |
| 8 | ملاحظات خصوصية ونص التقرير | منخفضة | موجودة | لم تُفحص كلها |

**هل كسر الوكيل documenso؟ لا.** الإصلاحات السبعة سليمة (التفصيل في آخر التقرير). الكسر ظهر في أمثلة مصغرة لحالات لم تحدث في documenso.

## 1. حرجة: إصلاح يكسر الترجمة ويُقبل

الوكيل يبحث عن `tsconfig.json` في الجذر فقط. في monorepo يتخطى `tsc`، ومع غياب سكربت `test` في الجذر لا يبقى إلا إعادة الفحص (وlint إن وُجد). على documenso: `tsc skipped` و`tests skipped` لكل الإصلاحات السبعة.

```bash
mkdir -p r1/packages/a r1/node_modules/.bin && cd r1
echo '{"name":"r","private":true,"workspaces":["packages/*"]}' > package.json
echo node_modules > .gitignore
echo '{"name":"a","version":"1.0.0"}' > packages/a/package.json
echo '{"compilerOptions":{"strict":true,"noEmit":true,"types":[]},"include":["*.ts"]}' > packages/a/tsconfig.json
# مفتاح وهمي
printf "declare const process: { env: Record<string, string | undefined> };\nexport const awsKey: string = 'AKIA%s';\n" Q7CANARY4MURQ8ZT > packages/a/auth.ts
git init -q && git add -A && git commit -qm init
npx -p @muraqib/core@1.8.0 muraqib-agent run --project . --yes
npx -p typescript tsc -p packages/a
```

النتيجة: `Accepted fixes: 1`، ثم `error TS2322: Type 'string | undefined' is not assignable to type 'string'`.

الفرع يضيف تنبيه `only checked by re-audit: not type-checked`، لكنه يطبّق الإصلاح نفسه.

**اقتراح:** تشغيل `tsc -p` على أقرب `tsconfig.json` لكل ملف معدّل. وإذا تعذّر التحقق، لا يُطبّق إصلاح يغيّر الكود مع `--yes`.

## 2. حرجة (مُصلَحة في الفرع): نقل الـ hash إلى متغير بيئة

المشكلة المعروفة ما زالت في النسخة المنشورة:

```ts
// قبل
export const DUMMY_PASSWORD_HASH: string = '$2b$10$<53 حرفاً>';
// بعد run --yes
export const DUMMY_PASSWORD_HASH: string = process.env.DUMMY_PASSWORD_HASH;
```

هذا hash وهمي للدفاع ضد هجمات التوقيت. بعد النقل يصبح `undefined` ما لم يُضبط المتغير، وتُضاف إلى `.env.example` سطر فارغ لا يحمل القيمة. تكرر ذلك مع `passwordHash` و`password`.

على كود الفرع لم يُنقل أي من الـ hash في المثالين. أما `password` العادية فما زالت تُنقل، وهذا هو السلوك المقصود للإصلاح.

## 3. عالية (مُصلَحة في الفرع): OSV يفحص أدنى إصدار في `package.json`

| الحزمة | ما فحصته الأداة | المثبت فعلاً | ثغرات المثبت (من api.osv.dev) | الحكم |
|---|---|---|---|---|
| nodemailer | 10.0.0 (12 ثغرة) | 10.6.3 | 0 | كاذب |
| cron-parser | 5.5.0 (1) | 5.10.6 | 0 | كاذب (المصابة 4.9.0 تحت bullmq) |
| nanoid | 5.1.6 (2) | 5.1.16 | 0 | كاذب |
| vite | 7.2.4 (11) | 7.3.7 | 1 | صحيح جزئياً |
| zod | 3.25.76 (1) | 3.25.76 | 1 | صحيح |

وفاتته الثغرات غير المباشرة: `npm audit` وجد 21 حزمة مصابة.

```bash
mkdir r2 && cd r2
echo '{"name":"r2","version":"1.0.0","dependencies":{"nodemailer":"^10.0.0"}}' > package.json
npm install --package-lock-only --ignore-scripts
npx -p @muraqib/core@1.8.0 muraqib audit --osv --no-interactive
```

القفل يثبّت 10.6.11، والأداة تبلغ عن `nodemailer (10.0.0)`. على كود الفرع لا يظهر هذا الإنذار، ويبلغ على documenso عن الإصدارات المثبتة، ومنها غير المباشرة.

## 4. عالية (مُصلَحة في الفرع): حقن SQL يخرج بالرمز 0

النتيجة على documenso صفر، وهذا صحيح: الاستعلامات الخام فيه بصيغة tagged template.

على ملف مصطنع فيه 6 حالات مصابة وحالة آمنة:
- اكتشف 5 من 6، ولم يُبلّغ عن الآمنة.
- فاتته `sql.lit(req.query.id)` (Kysely).
- الدرجة `warning`، فرمز الخروج **0** وتمر في CI. على كود الفرع رمز الخروج 1.

```ts
// npx -p @muraqib/core@1.8.0 muraqib audit --modules sql-injection-guard; echo $?
export async function t1(req: any, prisma: any) {
  return prisma.$queryRawUnsafe(`SELECT * FROM u WHERE id = ${req.query.id}`);
}
```

## 5. متوسطة: دورات اعتماد ليست دورات وقت التحميل

10 أخطاء `DEPENDENCY_CIRCULAR`، منها 9 تمر عبر `await import('./x.handler')`، وهذا هو الأسلوب المتعمد لكسر الدورة. العاشرة (`seed/organisations` و`seed/users`) حقيقية لكنها غير ضارة. وهي تشكل 10 من 21 خطأ في الفحص العادي.

```bash
mkdir r3 && cd r3
echo '{"name":"r3","version":"1.0.0"}' > package.json
echo "export const jobs = [() => import('./handler')];" > client.ts
echo "import { jobs } from './client'; export const run = () => jobs.length;" > handler.ts
npx -p @muraqib/core@1.8.0 muraqib audit --modules dependency-guard
```

## 6. متوسطة: دقة بقية النتائج

أعداد الفحص العادي: 540 (21 error، 41 warning، 478 info). مع `--osv`: 556.

| النوع | العدد | العينة | الحكم |
|---|---|---|---|
| `SECRET_PASSWORD` | 4 | 4 | **0 صحيحة**: رموز enum مثل `INCORRECT_PASSWORD: 'INCORRECT_PASSWORD'` |
| `DEPRECATED_API` | 3 | 3 | **0 صحيحة**: `require` و`__dirname` في ملفات أدوات يعملان فيها |
| `CONFIG_MISSING_CONFIG` tsconfig | 1 | 1 | كاذب: monorepo ولكل حزمة tsconfig |
| `CONFIG_MISSING_CONFIG` وصف ورخصة | 2 | 2 | صحيحة شكلياً، والحزمة `private` |
| `ASYNC_FLOATING_PROMISE` | 1 | 1 | كاذب: `mailchannels.ts:72` بعده `.then().catch()` |
| `ASYNC_THEN_WITHOUT_CATCH` | 2 | 2 | ضعيفتان: `copy()` تلتقط أخطاءها، والأخرى وعد داخل `ClipboardItem` |
| `ASYNC_MISSING_AWAIT` | 7 | 7 | **6 صحيحة**، و`main()` في `entry.client.tsx` متعمد |
| `IM-03` | 1 | 1 | كاذب: الصورة الأساسية تضبط `USER nodejs` |
| `SE-01` | 8 | 8 | مطابقة للقاعدة: مفاتيح تشفير (قيم افتراضية) ومفتاح telemetry |
| `ENV_UNDOCUMENTED` | 12 | 12 | صحيحة كلها، وقيمتها منخفضة |
| `IMAGE_SIZE_EXCEEDED` | 12 | 3 | الأحجام صحيحة، وبعضها لقطات اختبار لا تُنشر |
| `UNUSED_EXPORT` | 323 | آلياً | من 693 اسماً، اسمان فقط مستخدمان خارج ملفهما (`types.d.ts` عبر `import()`)، و290 مستخدمة داخل الملف نفسه |
| `DUPLICATE_PACKAGE` | 153 | 4 | صحيحة |
| عدم توافق Node | 1 | 1 | صحيح بالنسبة لـ Node المحلي 22 |

ومع `--osv` على 1.8.0 تتكرر نتائج: 8 `SE-01` و`IM-03` وتوافق Node تظهر مرتين (من الوحدة ومن `scan`).

على الفرع (`3576be0`) أُصلح التكرار وإنذار tsconfig. أما `SECRET_PASSWORD` (4) و`DEPRECATED_API` (3) و`DEPENDENCY_CIRCULAR` (10) فأعدادها لم تتغير.

## 7. متوسطة: استدعاء بلا `await` لم يُكتشف

وجدتُ بـ grep استدعاءً سابعاً للدالة نفسها بلا `await` لم تبلغ عنه الأداة.

الموضع محجوب في هذه النسخة العامة لأنه يمس مشروعاً خارجياً.

## 8. منخفضة: الخصوصية ونص التقرير

الاختبار: أسرار **وهمية** مزروعة في الكود و`.env`، ثم كل صيغ التقارير و`agent` و`plan` و`fix` و`run`.

- **لم يظهر أي سر كاملاً** في التقارير (json، text، html، csv، md، sarif، agent، plan، run) ولا في `fix.patch`: الأداة تستبعد منه الأسطر التي فيها سر.
- القناع يكشف آخر 2 إلى 3 أحرف، ومنها نهاية كلمة المرور في رابط قاعدة البيانات.
- `fix` و`run` ينسخان المشروع مع `.env` إلى مجلد مؤقت. حُذفت النسخة بعد انتهاء التشغيل، ولم أختبر المقاطعة بـ Ctrl-C.
- بعد `run`، يحتوي `git diff` على الأسرار القديمة في الأسطر المحذوفة، وهذا طبيعي، والأداة تنبّه إلى تدويرها.
- في `run.md` استُبدلت **مسارات الملفات** بـ `[REDACTED]` لإصلاحي السطرين 1 و4.
- وصف الـ PR المولّد يقول "540 before" بينما ملخص التشغيل يقول 539.
- لم أستخدم `--ai-fix` ولا `--explain`، ولم يُضبط مفتاح Gemini.

## تطبيق الإصلاحات على documenso: مراجعة الـ diff

`plan`: 539 خطوة، منها 20 قابلة للإصلاح. `run --dry-run` لم يكتب شيئاً. `run --yes` طبّق 7 إصلاحات على فرع جديد بلا commit.

| الملف | التغيير | هل غيّر السلوك؟ |
|---|---|---|
| 6 ملفات في `packages/lib/server-only/` | إضافة `await` لاستدعاء دالة تحقق | **نعم، وهو تصحيح**: صار خطأ التحقق يصل إلى المستدعي |
| `.env.example` | 12 متغيراً فارغاً | لا: كلها تُقرأ بفحص truthiness. لكنها أُلحقت تحت قسم لا يخصها وبلا عنوان |

اختبار سلوكي لأحد الإصلاحات أكد أن الفحص كان لا يوقف الدالة قبله، وصار يوقفها بعده.

| التحقق | قبل | بعد |
|---|---|---|
| `react-router typegen && tsc` (apps/remix) | ناجح | ناجح |
| build (apps/remix) | ناجح | ناجح |
| Vitest (packages/lib) | 599 ناجح، 4 متخطاة | مثله |
| Playwright `e2e/api` على Postgres حقيقي | 591 ناجح، 4 فاشلة، 40 متخطاة | مثله |

لم يتحول أي اختبار من ناجح إلى فاشل، والأربعة الفاشلة هي نفسها في النسختين.

لم أشغّل: اختبارات E2E للواجهة والترخيص، ولا بناء `docs` و`openpage-api`. ومجلد `packages/signing` لا يحتوي ملفات اختبار.
