// ===== أدوات الاتصال بـ Telegram Bot API =====
import { premiumText, premiumMarkup } from "./premium.js";

export function api(token, method) {
  return `https://api.telegram.org/bot${token}/${method}`;
}

// رفع ملف يحتاج نموذج multipart بدل JSON
function toForm(payload) {
  const form = new FormData();
  for (const [key, value] of Object.entries(payload)) {
    if (value === undefined) continue;
    if (value instanceof Blob) form.append(key, value, value.type === "image/webp" ? "sticker.webp" : "photo.jpg");
    else form.append(key, typeof value === "object" ? JSON.stringify(value) : String(value));
  }
  return form;
}

export async function tg(token, method, payload) {
  const res = await fetch(api(token, method), (payload.photo || payload.sticker) instanceof Blob
    ? { method: "POST", body: toForm(payload) }
    : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
  // لا نرمي خطأ قاتلا حتى لا تتوقف الدورة كلها بسبب مستخدم واحد
  if (!res.ok) {
    console.log("telegram error", method, res.status, await res.text());
  }
  return res;
}

let premiumRefused = false; // حتى لا نرسل كل رسالة مرتين إن انتهى Premium

// field: الحقل الذي يحمل النص (text أو caption)
async function sendRich(token, method, chat_id, field, text, extra) {
  const send = (body, more) => tg(token, method, { chat_id, [field]: body, parse_mode: "HTML", ...more });
  // معرّفات القنوات سالبة، والقنوات لا تدعم الرموز المميزة
  if (premiumRefused || !(Number(chat_id) > 0)) return send(text, extra);

  const rich = premiumText(text);
  const markup = premiumMarkup(extra.reply_markup);
  const changed = rich !== text || JSON.stringify(markup) !== JSON.stringify(extra.reply_markup);
  if (!changed) return send(text, extra);

  const res = await send(rich, { ...extra, reply_markup: markup });
  if (res.status !== 400) return res;
  // رُفضت: نرسل الرموز العادية حتى لا يضيع أي تنبيه
  const retry = await send(text, extra);
  if (retry.ok) premiumRefused = true;
  return retry;
}

export const sendMessage = (token, chat_id, text, extra = {}) =>
  sendRich(token, "sendMessage", chat_id, "text", text, { disable_web_page_preview: true, ...extra });

// photo: ملف (Blob) أو file_id لصورة سبق رفعها
export const sendPhoto = (token, chat_id, photo, caption, extra = {}) =>
  sendRich(token, "sendPhoto", chat_id, "caption", caption, { photo, ...extra });

// sticker: ملف WebP أو file_id لملصق سبق رفعه. يصل بلا صوت، لأنه يتبع نصا وصل قبله.
export const sendSticker = (token, chat_id, sticker) =>
  tg(token, "sendSticker", { chat_id, sticker, disable_notification: true });

// حد تيليغرام للنص تحت الصورة. الأطول منه يُرسل في رسالة تالية.
const MAX_CAPTION = 1024;
export const fitsCaption = (text) => text.replace(/<[^>]*>/g, "").replace(/&\w+;/g, " ").length <= MAX_CAPTION;

export const answerCallback = (token, id, text = "") =>
  tg(token, "answerCallbackQuery", { callback_query_id: id, text });

export const editMarkup = (token, chat_id, message_id, reply_markup) =>
  tg(token, "editMessageReplyMarkup", { chat_id, message_id, reply_markup });

// ===== التحقق من initData الخاص بالـ Mini App =====
// مرجع تيليغرام الرسمي: المفتاح = HMAC-SHA256("WebAppData", bot_token)
// ثم hash = HMAC-SHA256(key, data_check_string). نقارنه بالقيمة المرسلة.
export async function verifyInitData(initData, botToken) {
  const url = new URLSearchParams(initData);
  const hash = url.get("hash");
  if (!hash) return null;
  url.delete("hash");

  const pairs = [...url.entries()].map(([k, v]) => `${k}=${v}`).sort();
  const dataCheckString = pairs.join("\n");

  const enc = new TextEncoder();
  const secretKey = await hmacRaw(enc.encode("WebAppData"), enc.encode(botToken));
  const computed = await hmacHex(secretKey, enc.encode(dataCheckString));

  if (computed !== hash) return null;

  // صلاحية زمنية: نرفض البيانات الأقدم من ساعة
  const authDate = Number(url.get("auth_date") || 0);
  if (!authDate || Date.now() / 1000 - authDate > 3600) return null;

  try {
    return JSON.parse(url.get("user"));
  } catch {
    return null;
  }
}

async function hmacRaw(keyBytes, msgBytes) {
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, msgBytes));
}
async function hmacHex(keyBytes, msgBytes) {
  const sig = await hmacRaw(keyBytes, msgBytes);
  return [...sig].map((b) => b.toString(16).padStart(2, "0")).join("");
}
