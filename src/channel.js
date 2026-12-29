// ===== تحويل تنبيهات المواعيد إلى قناة تيليغرام يختارها المالك =====
import { tg, sendMessage } from "./telegram.js";
import { isOwner } from "./store.js";
import { esc } from "./format.js";

const KEY = "alert_channel"; // { id, title, username }

export async function getChannel(env) {
  try { return JSON.parse(await env.STATE.get(KEY)) || null; } catch { return null; }
}

const nameOf = (c) => `<b>${esc(c.title || "القناة")}</b>${c.username ? ` (@${c.username})` : ""}`;
const manageButtons = { inline_keyboard: [
  [{ text: "📤 أرسل تجربة", callback_data: "ch:test", style: "primary" }],
  [{ text: "⏹ أوقف التحويل", callback_data: "ch:off", style: "danger" }],
] };

const HELP = `📣 <b>تحويل التنبيهات إلى قناة</b>

1. افتح قناتك ← المشرفون ← إضافة مشرف، وأضف هذا البوت.
2. فعّل له صلاحية <b>نشر الرسائل</b>.
3. تصلك هنا رسالة فيها زر للربط.

إذا كان البوت مشرفًا من قبل، فأرسل: <code>/channel @اسم_القناة</code>`;

// نتأكد من تيليغرام نفسه أن البوت مشرف ويستطيع النشر
async function checkChannel(env, ref) {
  const get = async (method, payload) => {
    const res = await tg(env.BOT_TOKEN, method, payload);
    return res.ok ? (await res.json()).result : null;
  };
  const chat = await get("getChat", { chat_id: ref });
  if (chat?.type !== "channel") return { error: "⚠️ لم أجد هذه القناة. تأكد من الاسم، وأن البوت مشرف فيها." };
  const me = await get("getChatMember", { chat_id: chat.id, user_id: Number(env.BOT_TOKEN.split(":")[0]) });
  if (me?.status !== "administrator" || !me.can_post_messages) {
    return { error: "⚠️ البوت لا يملك صلاحية نشر الرسائل في هذه القناة. فعّلها من إعدادات المشرفين." };
  }
  return { channel: { id: chat.id, title: chat.title, username: chat.username || "" } };
}

async function linkChannel(env, ownerId, ref) {
  const { channel, error } = await checkChannel(env, ref);
  if (error) return sendMessage(env.BOT_TOKEN, ownerId, error);
  await env.STATE.put(KEY, JSON.stringify(channel));
  const open = channel.username ? "\n\n⚠️ القناة عامة: كل من يدخلها يرى التنبيهات، حتى من لم يشترك في البوت." : "";
  return sendMessage(env.BOT_TOKEN, ownerId,
    `✅ تم الربط بقناة ${nameOf(channel)}\nكل موعد جديد يرصده البوت سيُنشر فيها أيضًا.${open}`,
    { reply_markup: manageButtons });
}

// الأمر /channel (للمالك فقط)
export async function channelCommand(env, ownerId, text) {
  const arg = text.replace(/^\/channel(@\w+)?/, "").trim();
  if (arg) {
    const name = /^(?:https?:\/\/)?t\.me\/(\w+)\/?$/.exec(arg)?.[1] || /^@?([A-Za-z]\w+)$/.exec(arg)?.[1];
    const ref = name ? `@${name}` : /^-100\d+$/.test(arg) ? Number(arg) : null;
    return ref ? linkChannel(env, ownerId, ref) : sendMessage(env.BOT_TOKEN, ownerId, HELP);
  }
  const channel = await getChannel(env);
  return channel
    ? sendMessage(env.BOT_TOKEN, ownerId, `📣 التنبيهات تُنشر في قناة ${nameOf(channel)}`, { reply_markup: manageButtons })
    : sendMessage(env.BOT_TOKEN, ownerId, HELP);
}

// أزرار الربط والتجربة والإيقاف (للمالك فقط)
export async function channelButton(env, ownerId, data) {
  const say = (t) => sendMessage(env.BOT_TOKEN, ownerId, t);
  if (data.startsWith("ch:on:")) return linkChannel(env, ownerId, Number(data.slice(6)));
  const channel = await getChannel(env);
  if (!channel) return say("لا توجد قناة مربوطة. أرسل /channel لربط واحدة.");
  if (data === "ch:off") {
    await env.STATE.delete(KEY);
    return say(`⏹ توقف تحويل التنبيهات إلى قناة ${nameOf(channel)}. تنبيهات المشتركين لم تتغير.`);
  }
  if (data === "ch:test") {
    const res = await sendMessage(env.BOT_TOKEN, channel.id, "🧪 رسالة تجربة: هنا ستُنشر تنبيهات مواعيد IELTS الجديدة.");
    return say(res.ok ? "✅ وصلت التجربة إلى القناة." : "⚠️ لم تصل التجربة. تأكد أن البوت مشرف في القناة ويستطيع النشر.");
  }
}

// يصل من تيليغرام عند إضافة البوت إلى قناة أو إزالته منها
export async function onChannelMember(env, member) {
  const { chat, from, new_chat_member: now } = member;
  const canPost = now.status === "administrator" && now.can_post_messages;
  const current = await getChannel(env);
  if (canPost) {
    // نتجاهل من يضيف البوت إلى قناة لا تخص المالك
    if (!isOwner(env, from.id, from.username) || current?.id === chat.id) return;
    return sendMessage(env.BOT_TOKEN, from.id, `📣 أضفتني إلى قناة ${nameOf(chat)}\nهل أنشر فيها كل موعد جديد أرصده؟`, {
      reply_markup: { inline_keyboard: [[{ text: "✅ نعم، حوّل التنبيهات إليها", callback_data: `ch:on:${chat.id}`, style: "success" }]] },
    });
  }
  if (current?.id === chat.id) {
    await env.STATE.delete(KEY);
    if (env.OWNER_ID) {
      await sendMessage(env.BOT_TOKEN, env.OWNER_ID, `⚠️ لم أعد أستطيع النشر في قناة ${nameOf(current)}، فأوقفت التحويل إليها. لربطها من جديد أرسل /channel`);
    }
  }
}
