// ===== إعدادات المراكز وأنواع الاختبار =====
//
// المصدر: الطلبان العامان اللذان يرسلهما الموقع معا لعرض تقويم المواعيد لأي زائر
// (دون تسجيل دخول)، كما ظهرا في متصفح المالك يوم 31 ديسمبر 2026:
//   1) المواعيد العادية:
//      POST .../modernisation/api/districts/exams/PF~IELTS/exam-dates
//      body: { daysToNearestCdExam:0, daysToNearestPbExam:0, districtIds:[<id>], examFormat:2, ieltsModule:<n> }
//   2) الصيغة المرنة (كانت فارغة حتى في إسطنبول، فلا تكفي وحدها):
//      POST .../modernisation/api/districts/flexible/exams/PF~IELTS/exam-dates
//      body: { daysToNearestCdExam:0, districtIds:[<id>], onComputerWritingFormat:1, examModule:<n> }
// الرد في الحالتين قائمة تواريخ: ["2027-04-18T00:00:00", ...]
// لا يُستخدم أي طلب خلف تسجيل دخول أو خلف حماية، ولا يُزوّر أي كوكي.

// ساعات المراقبة ووتيرتها كما تظهر للمستخدمين، بتوقيت الجزائر (الجدول الفعلي في wrangler.toml)
export const WATCH_HOURS = { from: "12:00", to: "14:58" };
export const WATCH_EVERY = "كل دقيقتين";

export const EXAM_API =
  "https://ieltsregistration.britishcouncil.org/modernisation/api/districts/exams/PF~IELTS/exam-dates?lang=ar";
export const FLEXIBLE_API =
  "https://ieltsregistration.britishcouncil.org/modernisation/api/districts/flexible/exams/PF~IELTS/exam-dates?lang=ar";

// city: اسم المدينة كما يظهر في قائمة الموقع بالإنجليزية.
// districtId لكل مركز: الجزائر = 3298، قسنطينة = 12128 (ملتقطان فعلا من DevTools).
// الباقي يبقى null (غير ظاهر حاليا في خيارات البوابة) ويتخطاه البوت تلقائيا حتى يُلتقط.
export const CENTERS = [
  { id: "algiers_jardy",    name_ar: "الجزائر — Jardy Hotel CB",  city: "algiers",     districtId: 3298 },
  { id: "oran_imtiyaz",     name_ar: "وهران — Imtiyaz el Djazair", city: "oran",        districtId: null },
  { id: "constantine_insim",name_ar: "قسنطينة — INSIM",            city: "constantine", districtId: 12128 },
  { id: "setif_mbi",        name_ar: "سطيف — MBI Algeria Campus",   city: "setif",       districtId: null },
];

// examModule لكل نوع. Academic = 1 و General = 2 (ملتقطان فعلا من DevTools).
// UKVI = 3 قيمة مبدئية تُحقَّق بنفس طريقة الالتقاط.
export const TEST_TYPES = [
  { id: "academic", name_ar: "Academic", examModule: 1 },
  { id: "general",  name_ar: "General",  examModule: 2 },
  { id: "ukvi",     name_ar: "UKVI",     examModule: 3 },
];

// قائمة مدن الجزائر (countryId = 17) في الموقع. تضم فقط المدن التي فيها شيء مفتوح، وترد [] عند إغلاق كل المدن.
// كل مدينة: { name, districtIds, hasCdExamsAvailable, hasPbExamsAvailable, hasCdOnPaperExamsAvailable, ... }
const DISTRICTS = "https://ieltsregistration.britishcouncil.org/modernisation/api/districts";
export const cityListUrl = (examModule) => `${DISTRICTS}/exams/PF~IELTS?countryId=17&ieltsModule=${examModule}&lang=en-GB`;
export const flexibleListUrl = (examModule) => `${DISTRICTS}/flexible/exams/PF~IELTS?countryId=17&examModule=${examModule}&lang=en-GB`;

// صيغة الاختبار التي نراقبها: على الحاسوب. examFormat = 2 في الطلب العادي، وonComputerWritingFormat = 1 في المرن.
export const EXAM_FORMAT = 2;
export const WRITING_FORMAT = 1;

export const OFFICIAL_BOOKING_URL =
  "https://ieltsregistration.britishcouncil.org/ors/find-test";
