// ===== قراءة وقت الفحص من schedule.js. هذا الملف ثابت، والوقت يُغيَّر هناك =====
import { TIME, EVERY } from "../schedule.js";

const DAY = 86400000, MINUTE = 60000;
const ZONE = 60 * MINUTE; // الجزائر = UTC+1 طوال السنة

// "13:00-14:29" ← [780, 869] بالدقائق من بداية اليوم. الفترة التي تعبر منتصف الليل تنتهي بعد 1440.
function parse(text) {
  const m = /^\s*(\d{1,2}):(\d{2})\s*[-–]\s*(\d{1,2}):(\d{2})\s*$/.exec(text || "");
  if (!m) return null;
  const [h1, m1, h2, m2] = m.slice(1).map(Number);
  if (h1 > 23 || h2 > 23 || m1 > 59 || m2 > 59) return null;
  const from = h1 * 60 + m1, to = h2 * 60 + m2;
  return [from, to < from ? to + 1440 : to];
}

const [FROM, TO] = parse(TIME) || [780, 869]; // وقت مكتوب خطأ: 13:00-14:29

// فترة اليوم الذي يبدأ في dayStart (منتصف الليل بتوقيت الجزائر، محسوبا كأنه UTC)
const windowOf = (dayStart) => ({ from: dayStart + FROM * MINUTE, to: dayStart + TO * MINUTE });

const local = (now) => Math.floor((now + ZONE) / MINUTE) * MINUTE;
const clock = (t) => new Date(t).toISOString().slice(11, 16);

// الفترة الجارية، وإلا القادمة. فترة الأمس قد تمتد إلى ما بعد منتصف الليل.
function nearest(now) {
  const t = local(now), today = Math.floor(t / DAY) * DAY;
  return [today - DAY, today, today + DAY].map(windowOf).find((w) => t <= w.to);
}

export const isWatchTime = (now) => local(now) >= nearest(now).from;
export const isCheckTime = (now) => isWatchTime(now) && ((local(now) - nearest(now).from) / MINUTE) % EVERY === 0;

// للعرض في رسائل البوت
export function watchHours(now) {
  const w = nearest(now);
  return { from: clock(w.from), to: clock(w.to) };
}
export const everyText = EVERY === 1 ? "كل دقيقة" : EVERY === 2 ? "كل دقيقتين" : `كل ${EVERY} ${EVERY <= 10 ? "دقائق" : "دقيقة"}`;
