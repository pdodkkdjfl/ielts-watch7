// ===== إعدادات المراكز وأنواع الاختبار =====
//
// المصدر: الطلب العام الذي يحمّله المتصفح لعرض المواعيد المتاحة لأي زائر
// (دون تسجيل دخول). وهو:
//   POST .../modernisation/api/districts/flexible/exams/PF~IELTS/exam-dates
//   body: { daysToNearestCdExam:0, districtIds:[<id>], onComputerWritingFormat:1, examModule:<n> }
// لا يُستخدم أي طلب خلف تسجيل دخول أو خلف حماية، ولا يُزوّر أي كوكي.

// ساعات المراقبة ووتيرتها كما تظهر للمستخدمين، بتوقيت الجزائر (الجدول الفعلي في wrangler.toml)
export const WATCH_HOURS = { from: "15:00", to: "17:58" };
export const WATCH_EVERY = "كل دقيقتين";

export const EXAM_API =
  "https://ieltsregistration.britishcouncil.org/modernisation/api/districts/flexible/exams/PF~IELTS/exam-dates?lang=ar";

// districtId لكل مركز: الجزائر = 3298، قسنطينة = 12128 (ملتقطان فعلا من DevTools).
// الباقي يبقى null (غير ظاهر حاليا في خيارات البوابة) ويتخطاه البوت تلقائيا حتى يُلتقط.
export const CENTERS = [
  { id: "algiers_jardy",    name_ar: "الجزائر — Jardy Hotel CB",  districtId: 3298 },
  { id: "oran_imtiyaz",     name_ar: "وهران — Imtiyaz el Djazair", districtId: null },
  { id: "constantine_insim",name_ar: "قسنطينة — INSIM",            districtId: 12128 },
  { id: "setif_mbi",        name_ar: "سطيف — MBI Algeria Campus",   districtId: null },
];

// examModule لكل نوع. Academic = 1 و General = 2 (ملتقطان فعلا من DevTools).
// UKVI = 3 قيمة مبدئية تُحقَّق بنفس طريقة الالتقاط.
export const TEST_TYPES = [
  { id: "academic", name_ar: "Academic", examModule: 1 },
  { id: "general",  name_ar: "General",  examModule: 2 },
  { id: "ukvi",     name_ar: "UKVI",     examModule: 3 },
];

// صيغة الكتابة: 1 = على الحاسوب (computer-delivered). نراقبها افتراضيا.
export const WRITING_FORMAT = 1;

export const OFFICIAL_BOOKING_URL =
  "https://ieltsregistration.britishcouncil.org/ors/find-test";
