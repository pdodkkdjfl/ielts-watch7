// ===== دالة المراقبة التي تعمل على جدول الـ Cron =====
import { CENTERS, TEST_TYPES, EXAM_API, WRITING_FORMAT, OFFICIAL_BOOKING_URL } from "./config.js";
import { listUsers, getSeen, putSeen } from "./store.js";
import { sendMessage } from "./telegram.js";

const centerById = (id) => CENTERS.find((c) => c.id === id);
const typeById = (id) => TEST_TYPES.find((t) => t.id === id);

// ---------------------------------------------------------------------------
// قراءة المواعيد المتاحة لمركز+نوع عبر الطلب العام (POST) للبوابة.
// لا تسجيل دخول، لا كوكي مزوّر، وبوتيرة هادئة. إن ردّت البوابة 403/429 (رفض
// الوصول الآلي) نتوقف بهدوء ولا نلتف على الحماية — هذا هو الخط المتفق عليه.
//
// تُرجع: { ok, blocked?, slots: [{ key, date, time, venue, fee }] }
// ---------------------------------------------------------------------------
export async function fetchAvailability(center, type) {
  if (center.districtId == null) {
    // لم نحدّد districtId لهذا المركز بعد → نتخطّاه
    return { ok: true, slots: [] };
  }

  const body = {
    daysToNearestCdExam: 0,
    districtIds: [center.districtId],
    onComputerWritingFormat: WRITING_FORMAT,
    examModule: type.examModule,
  };

  let res;
  try {
    res = await fetch(EXAM_API, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "accept": "application/json, text/plain, */*",
        "accept-language": "en-GB,en;q=0.8,ar;q=0.6",
        "user-agent": "Mozilla/5.0 (IELTS-Watch; public availability check)",
      },
      body: JSON.stringify(body),
      cf: { cacheTtl: 0 },
    });
  } catch (e) {
    console.log("fetch failed", center.id, type.id, String(e));
    return { ok: false, slots: [] };
  }

  if (res.status === 403 || res.status === 429) {
    console.log("blocked (stop, no bypass)", center.id, res.status);
    return { ok: false, blocked: true, slots: [] };
  }
  if (!res.ok) {
    console.log("bad status", center.id, res.status);
    return { ok: false, slots: [] };
  }

  let data;
  try {
    data = await res.json();
  } catch {
    return { ok: false, slots: [] };
  }
  return { ok: true, slots: parseSlots(data) };
}

// محلّل الفتحات. الرد مصفوفة من كائنات المواعيد. الحقول الفعلية تُثبَّت عند
// ظهور أول موعد متاح؛ نحاول تغطية الأسماء الشائعة ونسجّل الشكل عند الغموض.
function parseSlots(data) {
  const slots = [];
  const arr = Array.isArray(data) ? data : (data.exams || data.results || data.data || data.availableExams || []);
  if (!Array.isArray(arr) || arr.length === 0) return slots;

  for (const e of arr) {
    const date = e.examDate || e.date || e.testDate || e.startDate || e.examDateTime;
    const time = e.startTime || e.time || e.examTime || e.lrwTime || "";
    const venue = e.venueName || e.venue || e.districtName || e.locationName || e.centreName || "";
    const fee = e.fee || e.price || e.amount || "";
    if (!date) {
      // شكل غير متوقع: سجّله مرة لنضبط المحلّل لاحقا
      console.log("unknown exam shape:", JSON.stringify(e).slice(0, 300));
      continue;
    }
    slots.push({ key: `${date}T${time}`, date: String(date), time: String(time), venue: String(venue), fee: String(fee) });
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

  const pairs = new Map();
  for (const u of users) {
    for (const cid of u.centres) {
      const center = centerById(cid);
      if (!center || center.districtId == null) continue;
      for (const tid of u.types) {
        const type = typeById(tid);
        if (!type) continue;
        pairs.set(`${cid}|${tid}`, { center, type });
      }
    }
  }

  let blockedCount = 0;
  for (const { center, type } of pairs.values()) {
    const { ok, blocked, slots } = await fetchAvailability(center, type);
    if (blocked) blockedCount++;
    if (!ok) continue;

    const seen = await getSeen(env, center.id, type.id);
    const fresh = slots.filter((s) => !seen.has(s.key));
    if (fresh.length === 0) continue;

    const recipients = users.filter((u) => u.centres.includes(center.id) && u.types.includes(type.id));
    for (const slot of fresh) {
      const text = fmtAlert(center, type, slot);
      const markup = { inline_keyboard: [[{ text: "↗ احجز الآن في الموقع الرسمي", url: OFFICIAL_BOOKING_URL }]] };
      for (const u of recipients) {
        await sendMessage(token, u.id, text, { reply_markup: markup });
        await sleep(120);
      }
      seen.add(slot.key);
    }
    await putSeen(env, center.id, type.id, seen);
    await sleep(400); // بوتيرة هادئة بين الطلبات
  }

  // إن حُجبت كل الطلبات، نبلّغ المالك مرة (لا نلتف على الحماية)
  if (blockedCount > 0 && blockedCount === pairs.size && env.OWNER_ID) {
    const flag = await env.STATE.get("blocked_notified");
    if (!flag) {
      await sendMessage(token, env.OWNER_ID,
        "⚠️ البوابة ترفض الوصول الآلي حاليا (حماية ضد الآليات). أوقفت المحاولة ولم ألتفّ على الحماية. سنحتاج طريقة مسموحة أخرى.");
      await env.STATE.put("blocked_notified", "1", { expirationTtl: 86400 });
    }
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
