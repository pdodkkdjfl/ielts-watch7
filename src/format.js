// ===== تنسيق نصوص الرسائل (عرض فقط، بلا أي منطق مراقبة) =====
import { TEST_TYPES, WRITING_FORMAT, WATCH_HOURS, WATCH_EVERY } from "./config.js";
import { centerOf } from "./centers.js";

const TZ = "Africa/Algiers";
const DAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const MONTHS = ["جانفي", "فيفري", "مارس", "أفريل", "ماي", "جوان", "جويلية", "أوت", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];

// علامة RTL: تُبقي الأسطر التي تبدأ بنص لاتيني (مثل Academic) محاذية لليمين
const R = "\u200F";

export const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));

const splitName = (center) => center.name_ar.split("—").map((s) => s.trim());

// 2027-01-16 → السبت 16 جانفي 2027. أي شكل غير متوقع يُعرض كما جاء من البوابة.
export function fmtDate(raw) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T00:00(?::00(?:\.0+)?)?Z?)?$/.exec(raw);
  if (!m) return raw;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return raw;
  return `${DAYS[dt.getUTCDay()]} ${d} ${MONTHS[mo - 1]} ${y}`;
}

export const cityOf = (center) => splitName(center)[0];

export const fmtTime = (raw) => raw.replace(/^(\d{1,2}:\d{2}):00$/, "$1");

// تنبيه واحد لولاية واحدة، فيه كل التواريخ والأنواع.
// items: [{ type, listed, fresh: [slot] }] — listed: هل المدينة ظاهرة الآن في قائمة الموقع؟
const MAX_DATES = 20;
export function fmtAlert(center, items) {
  const city = esc(cityOf(center));
  const names = (types) => types.map((t) => esc(t)).join(" و ");
  const dates = new Map(); // التاريخ → { slot, types }
  for (const { type, fresh } of items) {
    for (const slot of fresh) {
      const x = dates.get(slot.key) || { slot, types: [] };
      x.types.push(type.name_ar);
      dates.set(slot.key, x);
    }
  }
  const list = [...dates.values()].sort((a, b) => (a.slot.key < b.slot.key ? -1 : 1));
  const lines = list.slice(0, MAX_DATES).map(({ slot, types }) =>
    `${R}📅 <b>${esc(fmtDate(slot.date))}</b>`
    + (slot.time ? ` · ${esc(fmtTime(slot.time))}` : "")
    + (types.length < items.length ? ` · ${names(types)}` : "")); // التاريخ ليس لكل الأنواع
  if (list.length > MAX_DATES) lines.push(`${R}… و${list.length - MAX_DATES} تاريخًا آخر في الموقع`);
  lines.push(`${R}📝 ${names(items.map((x) => x.type.name_ar))}${WRITING_FORMAT === 1 ? " · على الحاسوب" : ""}`);
  const only = list.length === 1 ? list[0].slot : {}; // المركز والسعر إن أرسلهما الموقع يوما
  lines.push(`${R}📍 ${only.venue ? esc(only.venue) : city}`);
  if (only.fee) lines.push(`${R}💳 ${esc(only.fee)}`);
  const title = list.length === 1 ? `موعد IELTS جديد في ${city}</b>` : `مواعيد IELTS جديدة في ${city}</b> (${list.length})`;
  const hint = items.every((x) => x.listed) ? "" : `\n⏳ إن لم تجد ${city} في قائمة المدن، حدّث الصفحة بعد ثوانٍ.`;
  return `🔔 <b>${title}\n<blockquote>${lines.join("\n")}</blockquote>${hint}\n<i>الحجز بيدك من الموقع الرسمي.</i>`;
}

function fmtWhen(at, now) {
  const parts = (ms) => Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  const a = parts(at);
  const same = (b) => a.year === b.year && a.month === b.month && a.day === b.day;
  const day = same(parts(now)) ? "اليوم"
    : same(parts(now - 86400000)) ? "أمس"
      : `${Number(a.day)} ${MONTHS[Number(a.month) - 1]}`;
  return `${day} ${a.hour}:${a.minute}`;
}

// رسالة «مواعيد قديمة» التي يرسلها المالك للمشتركين
export function fmtFound(items) {
  const quotes = items.map((x) => {
    const lines = [
      `${R}📅 <b>${esc(fmtDate(x.date))}</b>${x.time ? ` · ${esc(fmtTime(x.time))}` : ""}`,
      `${R}📍 ${esc(cityOf(x.center))} · 📝 ${esc(x.type.name_ar)}`,
    ];
    if (x.at) lines.push(`${R}🕒 رُصد ${fmtWhen(x.at, 0)}`);
    return `<blockquote>${lines.join("\n")}</blockquote>`;
  });
  return `📊 <b>مواعيد قديمة رصدها البوت</b>\n${quotes.join("\n")}\n<i>قد تكون هذه المواعيد حُجزت. تصلك المواعيد الجديدة تلقائيًا حسب اختياراتك.</i>`;
}

const hoursLine = `🕘 ساعات المراقبة: من ${WATCH_HOURS.from} إلى ${WATCH_HOURS.to} يوميًا`;

// هل نحن الآن داخل ساعات المراقبة؟
function watchingNow(now) {
  const t = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(now));
  const { from, to } = WATCH_HOURS;
  return from <= to ? t >= from && t <= to : t >= from || t <= to; // الشكل الثاني لفترة تعبر منتصف الليل
}

function lastCheckQuote(last, now) {
  if (!last) return `<blockquote>لم يتم إجراء أي فحص بعد.</blockquote>\n${hoursLine}`;
  const nothingNew = last.ok && !last.blocked && !last.newSlots;
  const text = nothingNew ? "📭 لا توجد مواعيد جديدة" : esc(last.text);
  return `<blockquote>🕒 ${fmtWhen(last.at, now)}\n${text}</blockquote>\n${hoursLine}`;
}

// زر «حالة الفحص»
export const fmtLastCheck = (last, now = Date.now()) =>
  `📊 <b>آخر فحص</b>\n${lastCheckQuote(last, now)}`;

// اختيارات المستخدم كسطرين: الولايات ثم أنواع الاختبار
function choiceLines(user) {
  const names = (ids, find, label) => ids.map((id) => {
    const item = find(id);
    return item ? label(item) : id;
  }).join("، ");
  const centres = names(user.centres, centerOf, cityOf) || "لم تختر أي مركز";
  const types = names(user.types, (id) => TEST_TYPES.find((t) => t.id === id), (t) => t.name_ar) || "لم تختر أي نوع";
  return `${R}📍 ${esc(centres)}\n${R}📝 ${esc(types)}`;
}

// المالك أوقف التنبيهات عن المشتركين من اللوحة: لا نقول لهم إن المراقبة تعمل
const PAUSED = "⏸ التنبيهات متوقفة مؤقتًا من الإدارة";

// ترافق الأزرار السفلية عند /start و/settings
export const fmtHome = (user) =>
  `⚙️ <b>إعداداتك</b>\n<blockquote>${choiceLines(user)}\n${!user.active ? "🔴 المراقبة متوقفة" : user.paused ? PAUSED : "🟢 المراقبة تعمل"}</blockquote>\nاستعمل الأزرار أسفل الشاشة 👇`;

// تُرسل عند بدء المراقبة
export const fmtStarted = (user) =>
  `✅ <b>بدأت المراقبة</b>\n<blockquote>${choiceLines(user)}</blockquote>\n${user.paused ? `${PAUSED}. ستصلك المواعيد الجديدة عند عودتها.` : "سيصلك تنبيه تلقائيًا عند ظهور موعد جديد يطابق اختياراتك."}\n${hoursLine}\n\n🔔 لا تكتم إشعارات البوت، فالمواعيد قد تُحجز بسرعة.\n⚙️ لتغيير اختياراتك استعمل الأزرار أسفل الشاشة.`;

// الأمر /status
export function fmtStatus(user, last, now = Date.now()) {
  const state = !user.active ? "🔴 <b>متوقفة</b>"
    : user.paused ? PAUSED
    : watchingNow(now) ? `🟢 <b>تعمل الآن</b> · ${WATCH_EVERY}`
      : `🌙 <b>متوقفة الآن</b> · تبدأ عند ${WATCH_HOURS.from}`;
  return `📊 <b>حالة المراقبة</b>\n<blockquote>${state}\n${choiceLines(user)}</blockquote>\n<b>آخر فحص</b>\n${lastCheckQuote(last, now)}`;
}
