// ===== الأزرار السفلية الثابتة + قوائم الاختيار + أيقونات Premium =====
import { TEST_TYPES, INTERVALS } from "./config.js";
import { isOwner } from "./store.js";
import { sendMessage } from "./telegram.js";
import { visibleCenters } from "./centers.js";
import { everyLabel } from "./format.js";

const ICONS_KEY = "button_icons";

// ترتيب الأيقونات في الأمر /icons هو نفس ترتيب هذه القائمة
export const ICON_SLOTS = [
  { id: "centres", emoji: "📍", name: "الولايات" },
  { id: "types", emoji: "📝", name: "نوع الاختبار" },
  { id: "last", emoji: "📊", name: "آخر فحص" },
  { id: "every", emoji: "⏱", name: "الوتيرة" },
  { id: "go", emoji: "🔔", name: "المراقبة" },
  { id: "contact", emoji: "💬", name: "تواصل معنا" },
];

// مجموعات جاهزة (معرّفات منشورة من مجموعتي RestrictedEmoji وtgiosicons)، بترتيب ICON_SLOTS
const set = (name, ...pairs) => ({ name, items: pairs.map(([emoji, id]) => ({ emoji, id })) });
export const ICON_PRESETS = [
  set("ملونة كلاسيكية",
    ["🗺", "5415803062738504079"], ["📝", "5334882760735598374"], ["📊", "5431577498364158238"],
    ["⏰", "5413704112220949842"], ["🔔", "5242628160297641831"], ["💬", "5465300082628763143"]),
  set("ملونة حيوية",
    ["🌍", "5399898266265475100"], ["🎓", "5375163339154399459"], ["🔍", "5188217332748527444"],
    ["⚡️", "5431449001532594346"], ["👀", "5424885441100782420"], ["🗣", "5370765563226236970"]),
  set("خطوط بسيطة",
    ["📍", "6042011682497106307"], ["✏️", "6039779802741739617"], ["📊", "5936143551854285132"],
    ["⏰", "5983150113483134607"], ["🔔", "6039486778597970865"], ["💬", "6030784887093464891"]),
];
export const iconsFrom = (ids) => Object.fromEntries(ICON_SLOTS.map((s, i) => [s.id, ids[i]]));

export async function getIcons(env) {
  try { return JSON.parse(await env.STATE.get(ICONS_KEY)) || null; } catch { return null; }
}
export const saveIcons = (env, icons) => env.STATE.put(ICONS_KEY, JSON.stringify(icons));
export const resetIcons = (env) => env.STATE.delete(ICONS_KEY);

export function buildKeyboard(user, owner, icons) {
  const btn = (slot, text, style) => {
    const icon = icons?.[slot];
    return {
      text: icon ? text : `${ICON_SLOTS.find((s) => s.id === slot).emoji} ${text}`,
      ...(icon && { icon_custom_emoji_id: icon }),
      ...(style && { style }),
    };
  };
  const keyboard = [
    [btn("centres", "الولايات", "primary"), btn("types", "نوع الاختبار", "primary")],
    [btn("last", "آخر فحص"), btn("every", everyLabel(user.interval))],
    [btn("go", user.active ? "المراقبة تعمل" : "ابدأ المراقبة", "success")],
    [btn("contact", "تواصل معنا")],
  ];
  if (owner) keyboard.push([{ text: "🔐 لوحة الإدارة" }]);
  return { keyboard, resize_keyboard: true, is_persistent: true, input_field_placeholder: "اختر من الأزرار…" };
}

// يرسل رسالة ومعها الأزرار السفلية. إن رُفضت الأيقونات نعيد الإرسال بالرموز العادية.
export async function sendWithKeyboard(env, user, text) {
  const owner = isOwner(env, user.id, user.username);
  const send = (icons) => sendMessage(env.BOT_TOKEN, user.id, text, { reply_markup: buildKeyboard(user, owner, icons) });
  const icons = await getIcons(env);
  const res = await send(icons);
  return icons && res.status === 400 ? send(null) : res;
}

// نص الزر المضغوط → الإجراء (مع الرمز أو بدونه)
export function buttonAction(text) {
  const label = text.replace(/^[^\p{L}]+/u, "").trim();
  if (/^كل \d+ (دقائق|دقيقة)$/.test(label)) return "every";
  return {
    "الولايات": "centres", "نوع الاختبار": "types", "آخر فحص": "last",
    "ابدأ المراقبة": "go", "المراقبة تعمل": "go", "تواصل معنا": "contact", "لوحة الإدارة": "admin",
  }[label] || null;
}

// قوائم الاختيار داخل المحادثة: الأخضر مع ✓ = مُختار
const option = (label, data, on) => ({ text: on ? `${label} ✓` : label, callback_data: data, ...(on && { style: "success" }) });

export async function centresMenu(env, user) {
  const centers = await visibleCenters(env);
  const buttons = centers.map((c) => option(c.name_ar.split("—")[0].trim(), `mc:${c.id}`, user.centres.includes(c.id)));
  const rows = [];
  for (let i = 0; i < buttons.length; i += 2) rows.push(buttons.slice(i, i + 2));
  return { inline_keyboard: rows };
}
export const typesMenu = (user) => ({
  inline_keyboard: [TEST_TYPES.map((t) => option(t.name_ar, `mt:${t.id}`, user.types.includes(t.id)))],
});
export const everyMenu = (user) => {
  const b = INTERVALS.map((n) => option(everyLabel(n), `mi:${n}`, user.interval === n));
  return { inline_keyboard: [b.slice(0, 2), b.slice(2, 4), b.slice(4)] };
};
