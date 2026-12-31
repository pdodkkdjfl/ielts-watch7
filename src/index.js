// ===== نقطة الدخول: Worker يخدم الـ webhook والـ API والـ Mini App + المراقبة =====
import { handleUpdate } from "./bot.js";
import { runWatch, sendWaiting, checkAvailabilityForDebug } from "./watch.js";
import { isCheckTime, isWatchTime } from "./hours.js";
import { CENTERS, TEST_TYPES } from "./config.js";
import { listUsers, getUser, putUser, deleteUser, isOwner, alertsOff, setAlerts } from "./store.js";
import { verifyInitData } from "./telegram.js";
import { sendMessage } from "./telegram.js";
import { sendWithKeyboard } from "./keyboard.js";
import { defaultWelcome, getCustomWelcome, saveWelcome, resetWelcome, welcomeError } from "./welcome.js";
import { listCenters, saveVisibility, isMonitored } from "./centers.js";
import { listFound, publicFound, foundMessage, sendToApproved, MAX_BATCH } from "./found.js";
import { sendPhoto, fitsCaption } from "./telegram.js";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // 1) webhook تيليغرام
    if (url.pathname === "/webhook" && request.method === "POST") {
      const secret = request.headers.get("x-telegram-bot-api-secret-token");
      if (secret !== env.WEBHOOK_SECRET) return new Response("forbidden", { status: 403 });
      const update = await request.json();
      ctx.waitUntil(handleUpdate(update, env).catch((e) => console.log("update error", String(e))));
      return new Response("ok");
    }

    // 2) رابط فحص للمالك فقط — يتحقق أن الـ Worker يصل لبوابة المواعيد
    //    الاستعمال: /debug?key=<WEBHOOK_SECRET>
    if (url.pathname === "/debug") {
      if (url.searchParams.get("key") !== env.WEBHOOK_SECRET) {
        return new Response("forbidden", { status: 403 });
      }
      return handleDebug(env);
    }

    // 3) واجهة الإدارة (API) — محمية بالتحقق من initData وبأن المستخدم هو المالك
    if (url.pathname.startsWith("/api/")) {
      return handleApi(url, request, env);
    }

    // 3) باقي المسارات → ملفات الـ Mini App الثابتة (public/)
    return env.ASSETS.fetch(request);
  },

  // Cloudflare ينادي كل دقيقة، وschedule.js يحدد متى نفحص. خارج الوقت لا نفتح المتصفح، فلا تُستهلك الحصة.
  async scheduled(event, env, ctx) {
    const now = event.scheduledTime;
    const work = isCheckTime(now) ? runWatch(env)
      : isWatchTime(now - 5 * 60000) ? sendWaiting(env) // بقايا آخر فحص في الفترة
        : null;
    if (work) ctx.waitUntil(work.catch((e) => console.log("watch error", String(e))));
  },
};

async function handleApi(url, request, env) {
  const initData = request.headers.get("x-init-data") || "";
  const authUser = await verifyInitData(initData, env.BOT_TOKEN);
  if (!authUser || !isOwner(env, authUser.id, authUser.username)) {
    return json({ error: "unauthorized" }, 401);
  }

  // قائمة المستخدمين
  if (url.pathname === "/api/users" && request.method === "GET") {
    const users = await listUsers(env);
    const slim = users
      .filter((u) => !isOwner(env, u.id, u.username))
      .map((u) => ({ id: u.id, username: u.username, name: u.name, status: u.status, created: u.created }));
    return json({
      pending: slim.filter((u) => u.status === "pending"),
      approved: slim.filter((u) => u.status === "approved"),
      rejected: slim.filter((u) => u.status === "rejected"),
      counts: {
        pending: slim.filter((u) => u.status === "pending").length,
        approved: slim.filter((u) => u.status === "approved").length,
        total: slim.length,
      },
    });
  }

  // قبول / رفض
  if ((url.pathname === "/api/approve" || url.pathname === "/api/reject") && request.method === "POST") {
    const { id } = await request.json();
    const user = await getUser(env, id);
    if (!user) return json({ error: "not found" }, 404);

    const approve = url.pathname === "/api/approve";
    user.status = approve ? "approved" : "rejected";
    if (!approve) user.active = false; // الرفض يوقف تنبيهاته
    await putUser(env, user);

    // أبلغ المستخدم بالقرار
    if (approve) {
      await sendWithKeyboard(env, user, "✅ <b>تمت الموافقة على طلبك!</b>\nاختر الولاية ونوع الاختبار من الأزرار أسفل الشاشة، ثم اضغط «ابدأ المراقبة».");
    } else {
      await sendMessage(env.BOT_TOKEN, user.id, "عذرا، لم تتم الموافقة على طلبك.");
    }

    return json({ ok: true, status: user.status });
  }

  // إزالة مستخدم مقبول: يُحذف سجله، ويمكنه طلب الانضمام من جديد عبر /start
  if (url.pathname === "/api/remove" && request.method === "POST") {
    const { id } = await request.json();
    const user = await getUser(env, id);
    if (!user) return json({ error: "not found" }, 404);
    if (user.status !== "approved" || isOwner(env, user.id, user.username)) return json({ error: "not allowed" }, 400);
    await deleteUser(env, user.id);
    await sendMessage(env.BOT_TOKEN, user.id, "⛔ تم إيقاف اشتراكك في البوت. لطلب الانضمام من جديد أرسل /start.", { reply_markup: { remove_keyboard: true } });
    return json({ ok: true });
  }

  // إظهار/إخفاء الولايات
  if (url.pathname === "/api/centers" && request.method === "GET") {
    const centers = await listCenters(env);
    return json({ centers: centers.map((c) => ({ id: c.id, name: c.name_ar, visible: c.visible, monitored: isMonitored(c) })) });
  }
  if (url.pathname === "/api/centers" && request.method === "POST") {
    const { visible } = await request.json();
    return (await saveVisibility(env, visible)) ? json({ ok: true }) : json({ error: "bad request" }, 400);
  }

  // المواعيد المرصودة: عرض / معاينة / تجربة / إرسال للمقبولين
  if (url.pathname === "/api/found" && request.method === "GET") {
    return json({ items: (await listFound(env)).map(publicFound), alerts: !(await alertsOff(env)) });
  }
  // تشغيل/إيقاف المواعيد الجديدة للمشتركين (المالك والقناة لا يتأثران)
  if (url.pathname === "/api/alerts" && request.method === "POST") {
    const { on } = await request.json();
    if (typeof on !== "boolean") return json({ error: "bad request" }, 400);
    await setAlerts(env, on);
    return json({ ok: true });
  }
  if (url.pathname.startsWith("/api/found/") && request.method === "POST") {
    const { ids, to } = await request.json();
    const text = await foundMessage(env, ids);
    if (!text) return json({ error: "اختيار المواعيد غير صالح. حدّث القائمة." }, 422);
    if (url.pathname === "/api/found/preview") return json({ text });
    if (url.pathname === "/api/found/test") {
      const res = await sendMessage(env.BOT_TOKEN, authUser.id, text);
      return res.ok ? json({ ok: true }) : json({ error: "رفض تيليغرام إرسال الرسالة." }, 502);
    }
    if (url.pathname === "/api/found/send" && Array.isArray(to) && to.length > 0 && to.length <= MAX_BATCH) {
      return json(await sendToApproved(env, text, to));
    }
  }

  // نشر رسالة حرة مع صورة اختيارية: تجربة للمالك / إرسال لدفعة من المقبولين
  if ((url.pathname === "/api/publish/test" || url.pathname === "/api/publish/send") && request.method === "POST") {
    // الصورة تصل كملف في التجربة وحدها، ثم نعيد استعمال file_id الذي يعطيه تيليغرام
    const form = (request.headers.get("content-type") || "").startsWith("multipart/form-data");
    const { text, to, photo } = form ? Object.fromEntries(await request.formData()) : await request.json();
    const error = photo && text === "" ? null : welcomeError(text);
    if (error) return json({ error }, 422);
    if (url.pathname === "/api/publish/test") return publishTest(env, authUser.id, text, photo);
    const validPhoto = !photo || (typeof photo === "string" && /^[\w-]{20,250}$/.test(photo));
    if (validPhoto && Array.isArray(to) && to.length > 0 && to.length <= MAX_BATCH) return json(await sendToApproved(env, text, to, photo));
  }

  // رسالة الافتتاح: قراءة / حفظ / تجربة / استرجاع
  if (url.pathname === "/api/welcome" && request.method === "GET") {
    const custom = await getCustomWelcome(env);
    return json({ text: custom || defaultWelcome(env), custom: Boolean(custom) });
  }
  if (url.pathname === "/api/welcome/reset" && request.method === "POST") {
    await resetWelcome(env);
    return json({ ok: true, text: defaultWelcome(env) });
  }
  if ((url.pathname === "/api/welcome" || url.pathname === "/api/welcome/test") && request.method === "POST") {
    const { text } = await request.json();
    const error = welcomeError(text);
    if (error) return json({ error }, 422);
    if (url.pathname === "/api/welcome") {
      await saveWelcome(env, text);
      return json({ ok: true });
    }
    const res = await sendMessage(env.BOT_TOKEN, authUser.id, text);
    return res.ok ? json({ ok: true }) : json({ error: "رفض تيليغرام إرسال الرسالة." }, 502);
  }

  return json({ error: "bad request" }, 400);
}

// يرسل الرسالة للمالك، ويُرجع file_id للصورة لإرسالها للمشتركين دون رفعها من جديد
async function publishTest(env, ownerId, text, photo) {
  const refused = (what) => json({ error: `رفض تيليغرام إرسال ${what}.` }, 502);
  let id;
  if (photo) {
    const res = await sendPhoto(env.BOT_TOKEN, ownerId, photo, fitsCaption(text) ? text : "");
    if (!res.ok) return refused("الصورة أو النص");
    id = (await res.json()).result.photo.at(-1).file_id;
    if (fitsCaption(text)) return json({ ok: true, photo: id });
  }
  const res = await sendMessage(env.BOT_TOKEN, ownerId, text);
  return res.ok ? json({ ok: true, photo: id }) : refused("الرسالة");
}

async function handleDebug(env) {
  const center = CENTERS.find((c) => c.districtId != null);
  const type = TEST_TYPES.find((t) => t.id === "academic");
  const r = await checkAvailabilityForDebug(env, center, type);
  return json({
    center: center.name_ar,
    districtId: center.districtId,
    type: type.name_ar,
    reachable: r.ok,
    blocked: !!r.blocked,
    slotsFound: r.slots.length,
    sample: r.slots.slice(0, 3),
    note: r.blocked
      ? "البوابة ترفض الوصول الآلي — لن نلتف على الحماية"
      : r.ok
        ? "الوصول ناجح؛ عدد المواعيد المتاحة حاليا كما هو مبيّن"
        : "تعذّر الوصول (خطأ غير الحجب)",
  });
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}
