// ===== إعدادات المراكز وأنواع الاختبار =====
// عدّل هذه القوائم كما تشاء. كل مركز له معرّف ثابت (id) واسم عربي.
//
// availabilityUrl: هنا نضع "الطلب العام" الذي يحمّله المتصفح لعرض المواعيد
// المتاحة لهذا المركز (الذي يظهر لأي زائر دون تسجيل دخول). نلتقطه معا من
// DevTools > Network عند تصفّح البوابة. يُترك فارغا ريثما نحدّده.
// لا يُستخدم أي طلب خلف تسجيل دخول أو خلف حماية.

export const CENTERS = [
  { id: "algiers_jardy",   name_ar: "الجزائر — Jardy Hotel CB", city: "Algiers",     availabilityUrl: "" },
  { id: "oran_imtiyaz",    name_ar: "وهران — Imtiyaz el Djazair", city: "Oran",        availabilityUrl: "" },
  { id: "constantine_insim",name_ar: "قسنطينة — INSIM",           city: "Constantine", availabilityUrl: "" },
  { id: "setif_mbi",       name_ar: "سطيف — MBI Algeria Campus",  city: "Setif",       availabilityUrl: "" },
];

export const TEST_TYPES = [
  { id: "academic", name_ar: "Academic" },
  { id: "general",  name_ar: "General"  },
  { id: "ukvi",     name_ar: "UKVI"     },
];

// خيارات وتيرة الفحص المعروضة للمستخدم (بالدقائق). الفحص الفعلي يجري على
// جدول الـ Cron؛ هذه القيمة تحدد كل كم دورة يُفحص لهذا المستخدم.
export const INTERVALS = [5, 10, 15, 30, 60];

// رابط صفحة الحجز الرسمية التي يفتحها زر "احجز الآن"
export const OFFICIAL_BOOKING_URL = "https://takeielts.britishcouncil.org/book-ielts-test/test-dates-fees-locations";
