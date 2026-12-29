// ===== دالة المراقبة التي تعمل على جدول الـ Cron =====
import { launch } from "@cloudflare/playwright";
import { CENTERS, TEST_TYPES, EXAM_API, WRITING_FORMAT, OFFICIAL_BOOKING_URL } from "./config.js";
import { listUsers, getSeen, putSeen, getLastStatus, putLastStatus } from "./store.js";
import { sendMessage } from "./telegram.js";
import { fmtAlert } from "./format.js";
import { logFound } from "./found.js";
import { getChannel } from "./channel.js";

const centerById = (id) => CENTERS.find((c) => c.id === id);
const typeById = (id) => TEST_TYPES.find((t) => t.id === id);

// ---------------------------------------------------------------------------
// قراءة المواعيد عبر جلسة Playwright عامة إلى صفحة الحجز الرسمية، ثم استدعاء
// نقطة المواعيد العامة من سياق الصفحة باستخدام كوكيز الجلسة العامة فقط (دون تسجيل دخول).
// إن ظهر 403/429 نتوقف ولا نحاول تجاوز الرفض.
// ---------------------------------------------------------------------------
async function fetchAvailability(page, center, type) {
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

  let result;
  try {
    result = await page.evaluate(async ({ endpoint, payload }) => {
      try {
        const response = await fetch(endpoint, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "accept": "application/json, text/plain, */*",
            "accept-language": "ar,ar-DZ;q=0.9,en-US;q=0.8,en;q=0.7",
            "cache-control": "no-cache",
            "pragma": "no-cache",
          },
          credentials: "include",
          mode: "cors",
          referrerPolicy: "strict-origin-when-cross-origin",
          cache: "no-store",
          body: JSON.stringify(payload),
        });
        if (!response.ok) return { status: response.status, data: null };
        return { status: response.status, data: await response.json() };
      } catch (error) {
        return { status: 0, error: String(error), data: null };
      }
    }, { endpoint: EXAM_API, payload: body });
  } catch (e) {
    console.log("Playwright page evaluation failed", center.id, type.id, String(e));
    return { ok: false, slots: [] };
  }

  if (result.status === 403 || result.status === 429) {
    console.log("blocked (stop, no bypass)", center.id, result.status);
    return { ok: false, blocked: true, slots: [] };
  }
  if (result.status !== 200 || !result.data) {
    console.log("availability request failed", center.id, result.status, result.error || "");
    return { ok: false, slots: [] };
  }
  return { ok: true, slots: parseSlots(result.data) };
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

/*
 * التشغيل: جلسة واحدة لكل دورة Cron، ثم تُغلق دائما بعد انتهاء الفحص.
 * ---------------------------------------------------------------------------
 * تُرجع: { ok, blocked?, slots: [{ key, date, time, venue, fee }] }
 */
async function runPortalChecks(env, pairs) {
  let browser;
  let blocked = false;
  const found = [];
  try {
    browser = await launch(env.BROWSER);
    const page = await browser.newPage();
    await page.setExtraHTTPHeaders({
      "accept-language": "ar,ar-DZ;q=0.9,en-US;q=0.8,en;q=0.7",
    });
    const response = await page.goto(OFFICIAL_BOOKING_URL, {
      waitUntil: "domcontentloaded",
      timeout: 20000,
    });
    if (!response) throw new Error("portal navigation returned no response");
    if (response.status() === 403 || response.status() === 429) {
      console.log("portal blocked (stop, no bypass)", response.status());
      return { blocked: true, found };
    }
    if (!response.ok()) {
      console.log("portal navigation failed", response.status());
      return { blocked: false, found };
    }

    // انتظار بسيط بعد فتح الصفحة لإتمام تهيئة السكربتات وكوكيز الجلسة العامة
    await page.waitForTimeout(1000);

    const pairList = [...pairs.values()];
    for (let i = 0; i < pairList.length; i++) {
      const { center, type } = pairList[i];
      const result = await fetchAvailability(page, center, type);
      if (result.blocked) {
        blocked = true;
        break; // لا نرسل طلبات أخرى بعد رفض البوابة
      }
      if (result.ok) found.push({ center, type, slots: result.slots });
      if (i < pairList.length - 1) await sleep(200);
    }
    return { blocked, found };
  } catch (e) {
    console.log("Playwright Browser Run failed", String(e));
    return { blocked: false, found };
  } finally {
    if (browser) {
      try { await browser.close(); }
      catch (e) { console.log("browser close failed", String(e)); }
    }
  }
}

export async function checkAvailabilityForDebug(env, center, type) {
  const key = `${center.id}|${type.id}`;
  const { blocked, found } = await runPortalChecks(env, new Map([[key, { center, type }]]));
  const match = found[0];
  return { ok: Boolean(match), blocked, slots: match?.slots || [] };
}

const BLOCK_PAUSE_MS = 60 * 60 * 1000;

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

  if (pairs.size === 0) return;

  // رفضتنا البوابة قبل قليل: لا نطرق الباب من جديد قبل مرور ساعة
  const last = await getLastStatus(env);
  if (last?.blocked && Date.now() - last.at < BLOCK_PAUSE_MS) return;

  const { blocked, found } = await runPortalChecks(env, pairs);
  let newSlotsCount = 0;
  const logged = [];
  const channel = await getChannel(env);
  for (const { center, type, slots } of found) {
    const seen = await getSeen(env, center.id, type.id);
    const fresh = slots.filter((s) => !seen.has(s.key));
    if (fresh.length === 0) continue;

    newSlotsCount += fresh.length;
    const recipients = users.filter((u) => u.centres.includes(center.id) && u.types.includes(type.id));
    for (const slot of fresh) {
      const text = fmtAlert(center, type, slot);
      const markup = { inline_keyboard: [[{ text: "🔗 احجز الآن", url: OFFICIAL_BOOKING_URL }]] };
      for (const u of recipients) {
        await sendMessage(token, u.id, text, { reply_markup: markup });
        await sleep(120);
      }
      // المشتركون أولا، ثم القناة إن ربطها المالك
      if (channel) {
        await sendMessage(token, channel.id, text, { reply_markup: markup }).catch((e) => console.log("channel failed", String(e)));
      }
      seen.add(slot.key);
      logged.push({ center, type, slot });
    }
    await putSeen(env, center.id, type.id, seen);
  }
  // سجل للعرض في لوحة الإدارة فقط
  await logFound(env, logged).catch((e) => console.log("found log failed", String(e)));

  // عند أي رفض، نبلّغ المالك مرة خلال 24 ساعة ونتوقف دون التفاف على الحماية.
  if (blocked) {
    await putLastStatus(env, {
      text: "⚠️ البوابة ترفض الوصول الآلي حاليا. المراقبة متوقفة مؤقتا.",
      at: Date.now(),
      ok: false,
      blocked: true,
      newSlots: 0,
    });
    if (env.OWNER_ID) {
      const flag = await env.STATE.get("blocked_notified");
      if (!flag) {
        await sendMessage(token, env.OWNER_ID,
          "⚠️ البوابة ترفض الوصول الآلي حاليا (حماية ضد الآليات). أوقفت المحاولة ولم ألتفّ على الحماية. سنحتاج طريقة مسموحة أخرى.");
        await env.STATE.put("blocked_notified", "1", { expirationTtl: 86400 });
      }
    }
  } else if (newSlotsCount > 0) {
    await putLastStatus(env, {
      text: `🔔 تم رصد ${newSlotsCount} موعد جديد في آخر فحص.`,
      at: Date.now(),
      ok: true,
      blocked: false,
      newSlots: newSlotsCount,
    });
  } else {
    // إشعار للمالك فقط بنتيجة الفحص الدوري عند عدم وجود مواعيد جديدة.
    const ok = found.length > 0;
    const adminText = ok
      ? "لا يوجد مواعيد جديدة"
      : "⚠️ تعذّر إتمام فحص المواعيد هذه المرة (خطأ تقني في الفحص).";
    await putLastStatus(env, {
      text: adminText,
      at: Date.now(),
      ok,
      blocked: false,
      newSlots: 0,
    });
    if (env.OWNER_ID) {
      await sendMessage(token, env.OWNER_ID, adminText);
    }
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
