// ===== رسالة الافتتاح: النص الأصلي + نسخة المالك المحفوظة من لوحة الإدارة =====
import { sendMessage } from "./telegram.js";

const KEY = "welcome_message";
const MAX = 4096; // حد تيليغرام لطول الرسالة

export const WELCOME_TEXT = [
  "👋 <b>مرحباً بك في بوت مراقبة مواعيد IELTS (الجزائر)</b>",
  "",
  "يقوم هذا البوت بمراقبة المواعيد العامة في بوابة <b>British Council</b> الرسمية بشكل دوري، وإرسال تنبيه فوري لك عند ظهور موعد جديد.",
  "<i>ملاحظة: البوت للتنبيه فقط، والحجز يتم بيدك مباشرة من الموقع الرسمي.</i>",
].join("\n");

export function defaultWelcome(env) {
  const contact = env.OWNER_USERNAME ? `@${env.OWNER_USERNAME}` : "@devvbox";
  return `${WELCOME_TEXT}\n\n⏳ تم استلام طلب انضمامك وهو الآن معلق\nتواصل معنا لتأكيد حقوق الاشتراك\n➡️ 0.5$ USDT (BEP 20)\n<code>0x85f1436b442027c1097245ad70150cf7272b7bbc</code>\n${contact}`;
}

export const getCustomWelcome = (env) => env.STATE.get(KEY);
export const saveWelcome = (env, text) => env.STATE.put(KEY, text);
export const resetWelcome = (env) => env.STATE.delete(KEY);

// يُرجع رسالة خطأ، أو null إن كان النص صالحا للإرسال
export function welcomeError(text) {
  if (typeof text !== "string") return "نص غير صالح.";
  const stack = [];
  const plain = text.replace(/<(\/?)(b|i|code|blockquote)>/g, (_, close, tag) => {
    if (!close) stack.push(tag);
    else if (stack.pop() !== tag) stack.push("!");
    return "";
  });
  if (stack.length || /[<>]/.test(plain) || /&(?!(amp|lt|gt|quot);)/.test(plain)) return "في تنسيق النص خطأ.";
  if (!plain.trim()) return "الرسالة فارغة.";
  if (plain.replace(/&\w+;/g, " ").length > MAX) return `الرسالة طويلة (الحد ${MAX} حرف).`;
  return null;
}

// إن رفض تيليغرام النص المعدّل نرسل الأصلي حتى لا يبقى المستخدم الجديد دون رد
export async function sendWelcome(env, chatId) {
  const custom = await getCustomWelcome(env).catch(() => null);
  if (custom) {
    const res = await sendMessage(env.BOT_TOKEN, chatId, custom);
    if (res.status !== 400) return res;
  }
  return sendMessage(env.BOT_TOKEN, chatId, defaultWelcome(env));
}
