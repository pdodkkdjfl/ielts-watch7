// ===== نقطة الدخول: Worker يخدم الـ webhook والـ API والـ Mini App + المراقبة =====
import { handleUpdate } from "./bot.js";
import { runWatch } from "./watch.js";
import { listUsers, getUser, putUser, isOwner } from "./store.js";
import { verifyInitData } from "./telegram.js";
import { sendMessage } from "./telegram.js";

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

    // 2) واجهة الإدارة (API) — محمية بالتحقق من initData وبأن المستخدم هو المالك
    if (url.pathname.startsWith("/api/")) {
      return handleApi(url, request, env);
    }

    // 3) باقي المسارات → ملفات الـ Mini App الثابتة (public/)
    return env.ASSETS.fetch(request);
  },

  // المراقبة الدورية على جدول الـ Cron
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runWatch(env).catch((e) => console.log("watch error", String(e))));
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
    await sendMessage(env.BOT_TOKEN, user.id,
      approve
        ? "✅ تمت الموافقة على طلبك! أرسل /settings لضبط المراكز وبدء المراقبة."
        : "عذرا، لم تتم الموافقة على طلبك.");

    return json({ ok: true, status: user.status });
  }

  return json({ error: "bad request" }, 400);
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}
