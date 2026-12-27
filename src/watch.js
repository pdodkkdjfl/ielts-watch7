// ===== دالة المراقبة التي تعمل على جدول الـ Cron =====
import { CENTERS, TEST_TYPES, OFFICIAL_BOOKING_URL } from "./config.js";
import { listUsers, getSeen, putSeen } from "./store.js";
import { sendMessage } from "./telegram.js";

const centerById = (id) => CENTERS.find((c) => c.id === id);
const typeById = (id) => TEST_TYPES.find((t) => t.id === id);

// ---------------------------------------------------------------------------
// قراءة المواعيد المتاحة لمركز+نوع من "الطلب العام" للبوابة.
//
// نقطة الربط الوحيدة التي نحتاج ملأها: center.availabilityUrl في config.js
// وهو نفس الطلب الذي يحمّله المتصفح لعرض المواعيد المتاحة لأي زائر، دون
// تسجيل دخول ودون تجاوز أي حماية. إن عاد الرد 403/429 (أي أن البوابة ترفض
// الوصول الآلي)، نتوقف بهدوء ولا نحاول الالتفاف — هذا هو الخط المتفق عليه.
//
// الدالة تُرجع مصفوفة فتحات: [{ key, date, time, fee }]
//   key: نص فريد للفتحة نستعمله لكشف الجديد (مثلا "2026-02-14T09:00")
// ---------------------------------------------------------------------------
export async function fetchAvailability(center, type) {
  if (!center.availabilityUrl) {
    // لم نحدّد الطلب العام بعد → لا شيء نقرؤه
    return { ok: true, slots: [] };
  }

  let res;
  try {
    res = await fetch(center.availabilityUrl, {
      headers: {
        "accept": "application/json, text/html;q=0.9,*/*;q=0.8",
        "accept-language": "en,ar;q=0.9,fr;q=0.8",
        "user-agent": "Mozilla/5.0 (IELTS-Watch; +public availability check)",
      },
      cf: { cacheTtl: 0 },
    });
  } catch (e) {
    console.log("fetch failed", center.id, type.id, String(e));
    return { ok: false, slots: [] };
  }

  // البوابة ترفض الوصول الآلي → نتوقف بهدوء (لا التفاف على الحماية)
  if (res.status === 403 || res.status === 429) {
    console.log("blocked (stop, no bypass)", center.id, res.status);
    return { ok: false, blocked: true, slots: [] };
  }
  if (!res.ok) {
    console.log("bad status", center.id, res.status);
    return { ok: false, slots: [] };
  }

  const ctype = res.headers.get("content-type") || "";
  const body = ctype.includes("json") ? await res.json() : await res.text();
  return { ok: true, slots: parseSlots(body, type) };
}

// محلّل الفتحات. اضبطه حسب شكل الرد الفعلي بعد التقاط الطلب العام.
// الشكل الافتراضي يفترض JSON فيه مصفوفة sessions؛ عدّله عند الحاجة.
function parseSlots(body, type) {
  const slots = [];
  try {
    const sessions = Array.isArray(body) ? body : (body.sessions || body.results || body.data || []);
    for (const s of sessions) {
      const module = String(s.module || s.testType || s.type || "").toLowerCase();
      if (type.id !== "ukvi" && module && !module.includes(type.id) && !module.includes("academic") && !module.includes("general")) continue;
      const date = s.date || s.testDate || s.examDate;
      const time = s.time || s.startTime || s.slot || "";
      const fee = s.fee || s.price || "";
      if (!date) continue;
      slots.push({ key: `${date}T${time}`, date, time, fee });
    }
  } catch (e) {
    console.log("parse error", String(e));
  }
  return slots;
}

function fmtAlert(center, type, slot) {
  const lines = [
    "🔔 <b>موعد جديد متاح</b>",
    `📍 المركز: <b>${center.name_ar}</b>`,
    `📅 التاريخ: <b>${slot.date}</b>`,
  ];
  if (slot.time) lines.push(`🕘 التوقيت: <b>${slot.time}</b>`);
  lines.push(`📝 النوع: <b>${type.name_ar}</b>`);
  if (slot.fee) lines.push(`💳 الرسوم: <b>${slot.fee}</b>`);
  lines.push("", "الحجز يتم بيدك في الموقع الرسمي 👇");
  return lines.join("\n");
}

export async function runWatch(env) {
  const token = env.BOT_TOKEN;
  const users = (await listUsers(env)).filter((u) => u.status === "approved" && u.active);
  if (users.length === 0) return;

  // كل الأزواج (مركز، نوع) التي يراقبها مستخدم واحد على الأقل
  const pairs = new Map(); // "centerId|typeId" -> {center, type}
  for (const u of users) {
    for (const cid of u.centres) {
      const center = centerById(cid);
      if (!center) continue;
      for (const tid of u.types) {
        const type = typeById(tid);
        if (!type) continue;
        pairs.set(`${cid}|${tid}`, { center, type });
      }
    }
  }

  for (const { center, type } of pairs.values()) {
    const { ok, slots } = await fetchAvailability(center, type);
    if (!ok) continue;

    const seen = await getSeen(env, center.id, type.id);
    const fresh = slots.filter((s) => !seen.has(s.key));
    if (fresh.length === 0) continue;

    // أبلغ كل مستخدم مشترك في هذا المركز+النوع
    const recipients = users.filter((u) => u.centres.includes(center.id) && u.types.includes(type.id));
    for (const slot of fresh) {
      const text = fmtAlert(center, type, slot);
      const markup = { inline_keyboard: [[{ text: "↗ احجز الآن في الموقع الرسمي", url: OFFICIAL_BOOKING_URL }]] };
      for (const u of recipients) {
        await sendMessage(token, u.id, text, { reply_markup: markup });
        await sleep(120); // لطف تجاه واجهة تيليغرام
      }
      seen.add(slot.key);
    }
    await putSeen(env, center.id, type.id, seen);
    await sleep(400); // بوتيرة هادئة بين المراكز حتى لا نُثقل البوابة
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
