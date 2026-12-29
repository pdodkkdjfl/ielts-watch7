// ===== طلبات الانضمام: القبول والرفض من لوحة الإدارة أو من رسالة الطلب نفسها =====
import { getUser, putUser } from "./store.js";
import { tg, sendMessage, answerCallback, editMarkup } from "./telegram.js";
import { sendWithKeyboard } from "./keyboard.js";
import { premiumText, premiumMarkup } from "./premium.js";
import { esc } from "./format.js";

const requestText = (user) =>
  `👤 طلب جديد للانضمام\nالاسم: <b>${esc(user.name || "—")}</b>\nالمعرّف: ${user.username ? `@${user.username}` : "—"} · ID <code>${user.id}</code>`;

const choose = (id) => ({ inline_keyboard: [[
  { text: "✅ قبول", callback_data: `rq:yes:${id}`, style: "success" },
  { text: "❌ رفض", callback_data: `rq:no:${id}`, style: "danger" },
]] });
// الرفض يحتاج تأكيدا: الشخص يُبلَّغ فورا ولا يظهر بعدها في اللوحة
const confirmReject = (id) => ({ inline_keyboard: [[
  { text: "❌ تأكيد الرفض", callback_data: `rq:sure:${id}`, style: "danger" },
  { text: "رجوع", callback_data: `rq:back:${id}` },
]] });

export const notifyRequest = (env, user) =>
  sendMessage(env.BOT_TOKEN, env.OWNER_ID, requestText(user), { reply_markup: choose(user.id) });

// يحفظ القرار ويبلّغ المستخدم
export async function decide(env, user, approve) {
  user.status = approve ? "approved" : "rejected";
  if (!approve) user.active = false; // الرفض يوقف تنبيهاته
  await putUser(env, user);
  if (approve) {
    await sendWithKeyboard(env, user, "✅ <b>تمت الموافقة على طلبك!</b>\nاختر الولاية ونوع الاختبار من الأزرار أسفل الشاشة، ثم اضغط «ابدأ المراقبة».");
  } else {
    await sendMessage(env.BOT_TOKEN, user.id, "عذرا، لم تتم الموافقة على طلبك.");
  }
}

// أزرار رسالة الطلب (للمالك فقط)
export async function requestButton(env, cq) {
  const [, action, id] = cq.data.split(":");
  const { chat, message_id } = cq.message;
  const toast = (text) => answerCallback(env.BOT_TOKEN, cq.id, text);
  const buttons = (markup) => editMarkup(env.BOT_TOKEN, chat.id, message_id, premiumMarkup(markup));

  if (action === "no") { await buttons(confirmReject(id)); return toast(); }
  if (action === "back") { await buttons(choose(id)); return toast(); }

  const user = await getUser(env, id);
  if (!user) return toast("لم أجد هذا الطلب. قد يكون الشخص أُزيل، أو حاول بعد دقيقة.");

  const approve = action === "yes";
  const already = user.status === "approved" || (!approve && user.status === "rejected"); // حُسم من اللوحة
  if (!already) await decide(env, user, approve);
  const done = user.status === "approved" ? "✅ <b>تم القبول</b>" : "❌ <b>تم الرفض</b>";

  // نثبّت النتيجة داخل الرسالة ونزيل الأزرار
  const edit = (text) => tg(env.BOT_TOKEN, "editMessageText", { chat_id: chat.id, message_id, text, parse_mode: "HTML" });
  const text = `${requestText(user)}\n\n${done}`;
  const res = await edit(premiumText(text));
  if (res.status === 400) await edit(text);
  return toast(already ? "حُسم هذا الطلب من قبل" : approve ? "تم القبول" : "تم الرفض");
}
