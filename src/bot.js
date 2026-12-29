// ===== منطق البوت: الأوامر والأزرار ونظام الموافقة =====
import { TEST_TYPES, INTERVALS } from "./config.js";
import { getUser, putUser, newUser, isOwner, getLastStatus, removeStopped } from "./store.js";
import { sendMessage, answerCallback, editMarkup } from "./telegram.js";
import { fmtStatus, fmtLastCheck, fmtStarted, fmtHome, everyLabel } from "./format.js";
import { WELCOME_TEXT, sendWelcome } from "./welcome.js";
import { visibleCenters, activeChoices } from "./centers.js";
import { channelCommand, channelButton, onChannelMember } from "./channel.js";
import {
  sendWithKeyboard, buildKeyboard, buttonAction, centresMenu, typesMenu, everyMenu,
  ICON_SLOTS, ICON_PRESETS, iconsFrom, saveIcons, resetIcons,
} from "./keyboard.js";

// الأزرار القديمة داخل الرسائل: تبقى لتعمل الرسائل المرسلة سابقا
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

const withActive = async (env, user) => ({ ...user, centres: await activeChoices(env, user.centres) });

const showHome = async (env, user) => sendWithKeyboard(env, user, fmtHome(await withActive(env, user)));

export async function handleUpdate(update, env) {
  if (update.message) return handleMessage(update.message, env);
  if (update.callback_query) return handleCallback(update.callback_query, env);
  // يصل من تيليغرام عندما يوقف المستخدم البوت (kicked) في محادثته الخاصة
  const member = update.my_chat_member;
  if (member?.chat.type === "private" && member.new_chat_member.status === "kicked") {
    await removeStopped(env, member.chat.id);
  }
  if (member?.chat.type === "channel") return onChannelMember(env, member);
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

  if (owner && /^\/icons\b/.test(text)) return setIcons(msg, text, user, env);
  if (owner && /^\/channel\b/.test(text)) return channelCommand(env, from.id, text);
  if (text === "/status") {
    const last = await getLastStatus(env);
    return sendWithKeyboard(env, user, fmtStatus(await withActive(env, user), last));
  }

  const send = (t, reply_markup) => sendMessage(env.BOT_TOKEN, from.id, t, { reply_markup });
  switch (buttonAction(text)) {
    case "centres":
      return send("📍 <b>اختر الولايات</b>\nيمكنك اختيار أكثر من ولاية. ✓ = مُختار", await centresMenu(env, user));
    case "types":
      return send("📝 <b>اختر نوع الاختبار</b>\nيمكنك اختيار أكثر من نوع. ✓ = مُختار", typesMenu(user));
    case "every":
      return send("⏱ <b>اختر الوتيرة</b>", everyMenu(user));
    case "last":
      return sendWithKeyboard(env, user, fmtLastCheck(await getLastStatus(env)));
    case "go":
      return startWatching(user, env, send);
    case "contact": {
      const name = env.OWNER_USERNAME || "devvbox";
      return send(`💬 للاستفسار أو الاشتراك: @${name}`, { inline_keyboard: [[{ text: "راسلنا", url: `https://t.me/${name}`, style: "primary" }]] });
    }
    case "admin":
      if (owner && env.PUBLIC_BASE_URL) {
        // زر داخل الرسالة لأن تيليغرام لا يمرّر هوية المستخدم من الأزرار السفلية
        return send("🔐 <b>لوحة الإدارة</b>", { inline_keyboard: [[{ text: "فتح اللوحة", web_app: { url: `${env.PUBLIC_BASE_URL}/admin.html` }, style: "primary" }]] });
      }
  }

  // /start و/settings وأي رسالة أخرى
  return showHome(env, user);
}

// زر «ابدأ المراقبة» السفلي
async function startWatching(user, env, send) {
  if ((await activeChoices(env, user.centres)).length === 0) {
    return send("📍 <b>اختر ولاية واحدة على الأقل</b>\nثم اضغط «ابدأ المراقبة».", await centresMenu(env, user));
  }
  if (user.types.length === 0) {
    return send("📝 <b>اختر نوع اختبار واحدا على الأقل</b>\nثم اضغط «ابدأ المراقبة».", typesMenu(user));
  }
  if (user.active) {
    return sendWithKeyboard(env, user, fmtStatus(await withActive(env, user), await getLastStatus(env)));
  }
  user.active = true;
  await putUser(env, user);
  return sendWithKeyboard(env, user, fmtStarted(await withActive(env, user)));
}

// /icons للمالك: مجموعات جاهزة، أو 6 رموز Premium في الرسالة نفسها بترتيب الأزرار
async function setIcons(msg, text, user, env) {
  if (/^\/icons\s+off$/.test(text)) return clearIcons(user, env);
  const ids = (msg.entities || []).filter((e) => e.type === "custom_emoji")
    .sort((a, b) => a.offset - b.offset).map((e) => e.custom_emoji_id);
  if (ids.length === ICON_SLOTS.length) return applyIcons(user, env, iconsFrom(ids));

  const guide = (premium) => {
    const show = ({ emoji, id }) => (premium ? `<tg-emoji emoji-id="${id}">${emoji}</tg-emoji>` : emoji);
    const sets = ICON_PRESETS.map((p, i) => `<b>${i + 1}. ${p.name}</b>\n${p.items.map(show).join("  ")}`).join("\n\n");
    return `✨ <b>أيقونات الأزرار</b>\nاختر مجموعة جاهزة:\n\n${sets}\n\n<b>أو اختر رموزك:</b> اكتب /icons ثم ${ICON_SLOTS.length} رموز Premium في نفس الرسالة، بهذا الترتيب: ${ICON_SLOTS.map((s) => s.name).join("، ")}.${ids.length ? `\n\n⚠️ وجدت ${ids.length} في رسالتك.` : ""}`;
  };
  const reply_markup = { inline_keyboard: [
    ICON_PRESETS.map((_, i) => ({ text: `المجموعة ${i + 1}`, callback_data: `ic:${i}`, style: "primary" })),
    [{ text: "الرموز العادية", callback_data: "ic:off" }],
  ] };
  const res = await sendMessage(env.BOT_TOKEN, user.id, guide(true), { reply_markup });
  return res.status === 400 ? sendMessage(env.BOT_TOKEN, user.id, guide(false), { reply_markup }) : res;
}

async function applyIcons(user, env, icons) {
  const res = await sendMessage(env.BOT_TOKEN, user.id,
    "✨ هذه أزرارك بالأيقونات الجديدة. لتغييرها أرسل /icons",
    { reply_markup: buildKeyboard(user, true, icons) });
  if (!res.ok) {
    return sendMessage(env.BOT_TOKEN, user.id, "⚠️ رفض تيليغرام هذه الأيقونات. تأكد أن حسابك الذي أنشأ البوت في BotFather فيه Premium.");
  }
  await saveIcons(env, icons);
}

async function clearIcons(user, env) {
  await resetIcons(env);
  return sendMessage(env.BOT_TOKEN, user.id, "↺ عادت الرموز العادية.", { reply_markup: buildKeyboard(user, true, null) });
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

  if (owner && data.startsWith("ic:")) {
    await answerCallback(env.BOT_TOKEN, cq.id);
    const preset = ICON_PRESETS[Number(data.slice(3))];
    return preset ? applyIcons(user, env, iconsFrom(preset.items.map((x) => x.id))) : clearIcons(user, env);
  }

  if (owner && data.startsWith("ch:")) {
    await answerCallback(env.BOT_TOKEN, cq.id);
    return channelButton(env, from.id, data);
  }

  // قوائم الأزرار السفلية
  if (/^m[cti]:/.test(data)) return handleChoice(cq, data, user, env);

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
    await sendWithKeyboard(env, user, fmtStarted(await withActive(env, user)));
  }
}

async function handleChoice(cq, data, user, env) {
  const id = data.slice(3);
  let note = "تم";
  let menu;
  if (data.startsWith("mc:")) {
    if ((await visibleCenters(env)).some((c) => c.id === id)) toggle(user.centres, id);
    else note = "هذه الولاية غير متوفرة حاليا";
    menu = await centresMenu(env, user);
  } else if (data.startsWith("mt:")) {
    if (TEST_TYPES.some((t) => t.id === id)) toggle(user.types, id);
    menu = typesMenu(user);
  } else {
    const n = Number(id);
    if (!INTERVALS.includes(n) || n === user.interval) return answerCallback(env.BOT_TOKEN, cq.id, note);
    user.interval = n;
    menu = everyMenu(user);
  }
  await putUser(env, user);
  await editMarkup(env.BOT_TOKEN, user.id, cq.message.message_id, menu);
  await answerCallback(env.BOT_TOKEN, cq.id, note);
  // الوتيرة مكتوبة على زر سفلي، ولا يتغير إلا برسالة جديدة
  if (data.startsWith("mi:")) await sendWithKeyboard(env, user, `⏱ الوتيرة: <b>${everyLabel(user.interval)}</b>`);
}

function toggle(arr, id) {
  const i = arr.indexOf(id);
  if (i >= 0) arr.splice(i, 1);
  else arr.push(id);
}
