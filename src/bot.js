// ===== منطق البوت: الأوامر والأزرار ونظام الموافقة =====
import { CENTERS, TEST_TYPES, INTERVALS } from "./config.js";
import { getUser, putUser, newUser, isOwner, getLastStatus } from "./store.js";
import { sendMessage, answerCallback, editMarkup } from "./telegram.js";

// بناء لوحة الأزرار حسب إعدادات المستخدم
function buildMenu(user, owner, env) {
  const mark = (on) => (on ? "✅" : "☐");

  const centreRows = [];
  for (let i = 0; i < CENTERS.length; i += 2) {
    const row = CENTERS.slice(i, i + 2).map((c) => ({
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

function formatLastStatus(last) {
  if (!last) {
    return "📊 <b>آخر تحديث لحالة الفحص</b>\nلم يتم إجراء أي فحص بعد.";
  }
  const timeStr = new Intl.DateTimeFormat("ar-DZ-u-nu-latn", {
    timeZone: "Africa/Algiers",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(last.at));
  return `📊 <b>آخر تحديث لحالة الفحص</b>\n${last.text}\n🕒 آخر فحص: <code>${timeStr}</code>`;
}

const MENU_TEXT =
  "⚙️ <b>الإعدادات</b>\nاختر المراكز ونوع الاختبار، ثم اضغط «ابدأ المراقبة».\n✅ = مُفعّل";

const WELCOME_TEXT = [
  "👋 <b>مرحباً بك في بوت مراقبة مواعيد IELTS (الجزائر)</b>",
  "",
  "يقوم هذا البوت بمراقبة المواعيد العامة في بوابة <b>British Council</b> الرسمية بشكل دوري، وإرسال تنبيه فوري لك عند ظهور موعد جديد.",
  "<i>ملاحظة: البوت للتنبيه فقط، والحجز يتم بيدك مباشرة من الموقع الرسمي.</i>",
].join("\n");

async function showMenu(env, chatId, user, owner) {
  await sendMessage(env.BOT_TOKEN, chatId, MENU_TEXT, { reply_markup: buildMenu(user, owner, env) });
}

export async function handleUpdate(update, env) {
  if (update.message) return handleMessage(update.message, env);
  if (update.callback_query) return handleCallback(update.callback_query, env);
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
      const contact = env.OWNER_USERNAME ? `@${env.OWNER_USERNAME}` : "@devvbox";
      return sendMessage(env.BOT_TOKEN, from.id,
        `${WELCOME_TEXT}\n\n⏳ تم استلام طلب انضمامك وهو الآن معلق\nتواصل معنا لتأكيد حقوق الاشتراك\n➡️ 0.5$ USDT (BEP 20)\n<code>0x85f1436b442027c1097245ad70150cf7272b7bbc</code>\n${contact}`);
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
    const centres = user.centres.length ? user.centres.join("، ") : "لا شيء";
    const last = await getLastStatus(env);
    return sendMessage(env.BOT_TOKEN, from.id,
      `الحالة: <b>${user.active ? "يراقب الآن ✅" : "متوقف"}</b>\nالمراكز: ${centres}\nالأنواع: ${user.types.join("، ")}\nالوتيرة: كل ${user.interval} دقائق\n\n${formatLastStatus(last)}`);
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
    await sendMessage(env.BOT_TOKEN, from.id, formatLastStatus(last));
    return answerCallback(env.BOT_TOKEN, cq.id, "تم عرض آخر حالة");
  }

  let note = "";

  if (data.startsWith("c:")) {
    const id = data.slice(2);
    toggle(user.centres, id);
    note = "تم";
  } else if (data.startsWith("t:")) {
    const id = data.slice(2);
    toggle(user.types, id);
    note = "تم";
  } else if (data === "iv") {
    const i = INTERVALS.indexOf(user.interval);
    user.interval = INTERVALS[(i + 1) % INTERVALS.length];
    note = `كل ${user.interval} دقائق`;
  } else if (data === "go") {
    if (user.centres.length === 0) {
      return answerCallback(env.BOT_TOKEN, cq.id, "اختر مركزا واحدا على الأقل");
    }
    user.active = true;
    note = "بدأت المراقبة ✅";
  }

  await putUser(env, user);
  await editMarkup(env.BOT_TOKEN, from.id, cq.message.message_id, buildMenu(user, owner, env));
  return answerCallback(env.BOT_TOKEN, cq.id, note);
}

function toggle(arr, id) {
  const i = arr.indexOf(id);
  if (i >= 0) arr.splice(i, 1);
  else arr.push(id);
}
