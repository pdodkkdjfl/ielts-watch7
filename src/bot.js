// ===== منطق البوت: الأوامر والأزرار ونظام الموافقة =====
import { TEST_TYPES, INTERVALS } from "./config.js";
import { getUser, putUser, newUser, isOwner, getLastStatus, removeStopped } from "./store.js";
import { sendMessage, answerCallback, editMarkup } from "./telegram.js";
import { fmtStatus, fmtLastCheck, fmtStarted } from "./format.js";
import { WELCOME_TEXT, sendWelcome } from "./welcome.js";
import { visibleCenters, activeChoices } from "./centers.js";

// بناء لوحة الأزرار حسب إعدادات المستخدم
async function buildMenu(user, owner, env) {
  const centers = await visibleCenters(env);
  const mark = (on) => (on ? "✅" : "☐");

  const centreRows = [];
  for (let i = 0; i < centers.length; i += 2) {
    const row = centers.slice(i, i + 2).map((c) => ({
      text: `${mark(user.centres.includes(c.id))} ${c.name_ar.split("—")[0].trim()}`,
      callback_data: `c:${c.id}`,
    }));
    centreRows.push(row);
  }

  const typeRow = TEST_TYPES.map((t) => ({
    text: `${mark(user.types.includes(t.id))} ${t.name_ar}`,
    callback_data: `t:${t.id}`,
  }));

  const intervalRow = [{ text: `⏱ كل ${user.interval} دقائق`, callback_data: "iv" }];
  const goRow = [{
    text: user.active ? "✅ المراقبة تعمل" : "▶️ ابدأ المراقبة",
    callback_data: "go",
  }];

  const statusRow = [{ text: "📊 حالة الفحص (Status)", callback_data: "status" }];

  const rows = [...centreRows, typeRow, intervalRow, goRow, statusRow];

  // زر لوحة الإدارة — للمالك وحده، يفتح الـ Mini App
  if (owner && env.PUBLIC_BASE_URL) {
    rows.push([{ text: "🔐 لوحة الإدارة", web_app: { url: `${env.PUBLIC_BASE_URL}/admin.html` } }]);
  }

  return { inline_keyboard: rows };
}

const MENU_TEXT =
  "⚙️ <b>الإعدادات</b>\nاختر المراكز ونوع الاختبار، ثم اضغط «ابدأ المراقبة».\n✅ = مُفعّل";

async function showMenu(env, chatId, user, owner) {
  await sendMessage(env.BOT_TOKEN, chatId, MENU_TEXT, { reply_markup: await buildMenu(user, owner, env) });
}

export async function handleUpdate(update, env) {
  if (update.message) return handleMessage(update.message, env);
  if (update.callback_query) return handleCallback(update.callback_query, env);
  // يصل من تيليغرام عندما يوقف المستخدم البوت (kicked) في محادثته الخاصة
  const member = update.my_chat_member;
  if (member?.chat.type === "private" && member.new_chat_member.status === "kicked") {
    await removeStopped(env, member.chat.id);
  }
}

async function handleMessage(msg, env) {
  const from = msg.from;
  if (!from || from.is_bot) return;
  const text = (msg.text || "").trim();
  const owner = isOwner(env, from.id, from.username);

  let user = await getUser(env, from.id);
  const isNewUser = !user;
  if (isNewUser) {
    user = newUser(from.id, from.username, [from.first_name, from.last_name].filter(Boolean).join(" "), owner);
    await putUser(env, user);
    if (!owner) {
      // أبلغ المالك بطلب جديد
      if (env.OWNER_ID) {
        await sendMessage(env.BOT_TOKEN, env.OWNER_ID,
          `👤 طلب جديد للانضمام\nالاسم: <b>${user.name || "—"}</b>\nالمعرّف: @${user.username || "—"} · ID <code>${user.id}</code>\nافتح «لوحة الإدارة» للقبول أو الرفض.`);
      }
      return sendWelcome(env, from.id);
    }
    await sendMessage(env.BOT_TOKEN, from.id, WELCOME_TEXT);
  }

  // بوابة الحالة
  if (user.status === "pending" && !owner) {
    return sendMessage(env.BOT_TOKEN, from.id, "⏳ طلبك قيد المراجعة. سيصلك إشعار عند الموافقة.");
  }
  if (user.status === "rejected" && !owner) {
    return sendMessage(env.BOT_TOKEN, from.id, "عذرا، لا يمكنك استخدام هذا البوت حاليا.");
  }

  // أوامر
  if (text === "/start" || text === "/settings") {
    return showMenu(env, from.id, user, owner);
  }
  if (text === "/status") {
    const last = await getLastStatus(env);
    return sendMessage(env.BOT_TOKEN, from.id, fmtStatus({ ...user, centres: await activeChoices(env, user.centres) }, last));
  }

  // أي رسالة أخرى → اعرض القائمة
  return showMenu(env, from.id, user, owner);
}

async function handleCallback(cq, env) {
  const from = cq.from;
  const owner = isOwner(env, from.id, from.username);
  const user = await getUser(env, from.id);
  if (!user || (user.status !== "approved")) {
    return answerCallback(env.BOT_TOKEN, cq.id, "طلبك قيد المراجعة");
  }

  const data = cq.data || "";
  if (data === "status") {
    // يعرض آخر حالة محفوظة أُرسلت للمالك دون إجراء أي طلب جديد للموقع
    const last = await getLastStatus(env);
    await sendMessage(env.BOT_TOKEN, from.id, fmtLastCheck(last));
    return answerCallback(env.BOT_TOKEN, cq.id, "تم عرض آخر حالة");
  }

  let note = "";
  let started = false;

  if (data.startsWith("c:")) {
    const id = data.slice(2);
    // زر قديم لولاية أُخفيت: نحدّث الأزرار دون تغيير الاختيار
    if ((await visibleCenters(env)).some((c) => c.id === id)) {
      toggle(user.centres, id);
      note = "تم";
    } else {
      note = "هذه الولاية غير متوفرة حاليا";
    }
  } else if (data.startsWith("t:")) {
    const id = data.slice(2);
    toggle(user.types, id);
    note = "تم";
  } else if (data === "iv") {
    const i = INTERVALS.indexOf(user.interval);
    user.interval = INTERVALS[(i + 1) % INTERVALS.length];
    note = `كل ${user.interval} دقائق`;
  } else if (data === "go") {
    if ((await activeChoices(env, user.centres)).length === 0) {
      return answerCallback(env.BOT_TOKEN, cq.id, "اختر مركزا واحدا على الأقل");
    }
    if (user.types.length === 0) {
      return answerCallback(env.BOT_TOKEN, cq.id, "اختر نوع اختبار واحدا على الأقل");
    }
    started = !user.active; // لا نكرر الرسالة إن كانت المراقبة تعمل أصلا
    user.active = true;
    note = "بدأت المراقبة ✅";
  }

  await putUser(env, user);
  await editMarkup(env.BOT_TOKEN, from.id, cq.message.message_id, await buildMenu(user, owner, env));
  await answerCallback(env.BOT_TOKEN, cq.id, note);
  if (started) {
    await sendMessage(env.BOT_TOKEN, from.id, fmtStarted({ ...user, centres: await activeChoices(env, user.centres) }));
  }
}

function toggle(arr, id) {
  const i = arr.indexOf(id);
  if (i >= 0) arr.splice(i, 1);
  else arr.push(id);
}
