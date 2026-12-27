// ===== أدوات الاتصال بـ Telegram Bot API =====

export function api(token, method) {
  return `https://api.telegram.org/bot${token}/${method}`;
}

export async function tg(token, method, payload) {
  const res = await fetch(api(token, method), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  // لا نرمي خطأ قاتلا حتى لا تتوقف الدورة كلها بسبب مستخدم واحد
  if (!res.ok) {
    console.log("telegram error", method, res.status, await res.text());
  }
  return res;
}

export const sendMessage = (token, chat_id, text, extra = {}) =>
  tg(token, "sendMessage", { chat_id, text, parse_mode: "HTML", disable_web_page_preview: true, ...extra });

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
