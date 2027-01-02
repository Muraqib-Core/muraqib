import type { FixClass } from "../types.js";
import type { ExplainLang } from "./config.js";

/** Deterministic explanations used when no LLM is available. Same plan, no key needed. */
const TEMPLATES: Record<ExplainLang, Record<FixClass, string>> = {
  en: {
    "deprecated-buffer":
      "The Buffer() constructor is deprecated because what it does depends on the type of its argument. Use Buffer.from() for data and Buffer.alloc() for a size.",
    "async-effect":
      "An effect callback must return nothing or a cleanup, but an async one returns a Promise. Move the async work into a function inside the effect and handle its errors.",
    "floating-promise":
      "A promise is started but never awaited, so failures are silently lost. Add `await` (or `.catch()`) so errors are handled. In a callback that is not async, such as an effect or an event handler, `await` is a syntax error: write `void call()` there instead.",
    "hardcoded-secret":
      "A secret is written in source code and ends up in version control. Move it to an environment variable and rotate the exposed value.",
    "env-documentation":
      "The code reads an environment variable that .env.example does not mention. Add it there with a placeholder value.",
    "env-gitignore":
      "A local .env file with real values is not in .gitignore, so the next commit could publish it. Add it to .gitignore (it must not already be tracked by git).",
    "config-engines":
      "package.json does not say which Node.js versions the project supports, so it can be installed and run on one it was never tested with. Add an engines.node range.",
    "tsconfig-flag":
      "A TypeScript safety flag is turned off in tsconfig.json. Muraqib turns it on only when tsc --noEmit shows it adds no errors; otherwise fix the errors first.",
    manual: "Muraqib has no automatic fix for this one. Follow the recommendation in the audit report.",
  },
  ar: {
    "deprecated-buffer":
      "مُنشئ Buffer() مهمل لأن سلوكه يتغير حسب نوع القيمة. استخدم Buffer.from() للبيانات و Buffer.alloc() للحجم.",
    "async-effect":
      "دالة الـ effect يجب ألا ترجّع شيئاً أو ترجّع دالة تنظيف، والدالة async ترجّع Promise. انقل العمل غير المتزامن إلى دالة داخلها وعالج أخطاءها.",
    "floating-promise":
      "تم بدء promise بدون await، فأي فشل فيها يضيع بصمت. أضف `await` أو `.catch()` حتى تُعالَج الأخطاء. داخل callback غير async، مثل effect أو معالج حدث، يكون `await` خطأً في الصياغة: اكتب `void call()` بدلاً منه.",
    "hardcoded-secret":
      "سرّ مكتوب داخل الكود ويصل إلى نظام التحكم بالإصدارات. انقله إلى متغير بيئة وجدّد القيمة المكشوفة.",
    "env-documentation":
      "الكود يقرأ متغير بيئة غير مذكور في ملف .env.example. أضفه هناك بقيمة افتراضية بديلة.",
    "env-gitignore":
      "ملف .env محلي فيه قيم حقيقية وغير مذكور في .gitignore، فقد يُنشر مع أول commit. أضفه إلى .gitignore (بشرط ألا يكون متتبَّعاً في git).",
    "config-engines":
      "ملف package.json لا يحدد إصدارات Node.js المدعومة، فقد يُثبَّت المشروع ويُشغَّل على إصدار لم يُختبر عليه. أضف نطاق engines.node.",
    "tsconfig-flag":
      "خيار أمان في TypeScript معطَّل داخل tsconfig.json. يفعّله Muraqib فقط إذا أظهر tsc --noEmit أنه لا يضيف أخطاء؛ وإلا أصلح الأخطاء أولاً.",
    manual: "لا يوجد إصلاح تلقائي لهذه المشكلة. اتبع التوصية الواردة في تقرير الفحص.",
  },
};

/** Static explanation for a fix class in the requested language. */
export function templateExplanation(fixClass: FixClass, lang: ExplainLang): string {
  return TEMPLATES[lang][fixClass];
}

/** What a manual step says when the audit gave advice: the advice itself, never the generic "follow the recommendation" line. */
export function manualExplanation(recommendation: string, lang: ExplainLang): string {
  return lang === "ar" ? `لا يوجد إصلاح تلقائي. التوصية: ${recommendation}` : `No automatic fix. Recommended: ${recommendation}`;
}
