// ===== سجل المواعيد التي رصدها البوت فعلا (لا توجد إضافة يدوية) =====
import { TEST_TYPES } from "./config.js";
import { allCenters, centerOf, isMonitored } from "./centers.js";
import { getSeen, getUser, removeStopped } from "./store.js";
import { sendWithKeyboard } from "./keyboard.js";
import { fmtFound, fmtDate, fmtTime, cityOf } from "./format.js";

const KEY = "found_log";
const MAX_LOG = 200;
export const MAX_PICK = 30; // تبقى الرسالة ضمن حدود تيليغرام: 4096 حرفا و100 تنسيق
export const MAX_BATCH = 20; // دفعات صغيرة لتبقى ضمن حد الطلبات لكل استدعاء في Cloudflare

const idOf = (c, t, key) => `${c}|${t}|${key}`;

async function readLog(env) {
  try {
    const log = JSON.parse(await env.STATE.get(KEY));
    return Array.isArray(log) ? log : [];
  } catch { return []; }
}

// items: [{ center, type, slot }] — يُستدعى بعد الرصد، وأي خطأ هنا لا يؤثر في المراقبة
export async function logFound(env, items, at = Date.now()) {
  if (items.length === 0) return;
  const added = items.map(({ center, type, slot }) => ({
    c: center.id, t: type.id, key: slot.key, date: slot.date, time: slot.time, at,
  }));
  const ids = new Set(added.map((x) => idOf(x.c, x.t, x.key)));
  const old = (await readLog(env)).filter((x) => !ids.has(idOf(x.c, x.t, x.key)));
  await env.STATE.put(KEY, JSON.stringify([...added, ...old].slice(0, MAX_LOG)));
}

// المفتاح المحفوظ سابقا: `${date}T${time}`
function splitKey(key) {
  const i = key.lastIndexOf("T");
  return { date: key.slice(0, i), time: key.slice(i + 1) };
}

// السجل + ما رُصد قبل وجوده (بلا وقت رصد)
export async function listFound(env) {
  const log = await readLog(env);
  const known = new Set(log.map((x) => idOf(x.c, x.t, x.key)));
  const pairs = (await allCenters(env)).filter(isMonitored).flatMap((c) => TEST_TYPES.map((t) => [c.id, t.id]));
  const older = (await Promise.all(pairs.map(async ([c, t]) =>
    [...await getSeen(env, c, t)].filter((key) => !known.has(idOf(c, t, key)))
      .map((key) => ({ c, t, key, ...splitKey(key), at: null }))))).flat();
  older.sort((a, b) => (a.date < b.date ? 1 : -1));
  return [...log, ...older].flatMap((x) => {
    const center = centerOf(x.c);
    const type = TEST_TYPES.find((t) => t.id === x.t);
    return center && type ? [{ ...x, id: idOf(x.c, x.t, x.key), center, type }] : [];
  });
}

export const publicFound = (x) => ({
  id: x.id, date: fmtDate(x.date), time: fmtTime(x.time), city: cityOf(x.center), type: x.type.name_ar, at: x.at,
});

// يبني النص من السجل نفسه. يُرجع null إن كان الاختيار غير صالح.
export async function foundMessage(env, ids) {
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_PICK) return null;
  const items = (await listFound(env)).filter((x) => ids.includes(x.id));
  return items.length === new Set(ids).size ? fmtFound(items) : null;
}

// يرسل لدفعة من المقبولين فقط، ويزيل من أوقف البوت (تيليغرام يرد 403)
export async function sendToApproved(env, text, userIds, photo) {
  let sent = 0, failed = 0;
  const removed = [];
  for (const id of userIds) {
    const user = await getUser(env, id);
    if (user?.status !== "approved") continue;
    const status = await sendWithKeyboard(env, user, text, photo).then((r) => r.status, () => 0);
    if (status === 200) sent++;
    else if (status === 403 && await removeStopped(env, user.id)) removed.push(user.id);
    else failed++;
    await new Promise((r) => setTimeout(r, 50));
  }
  return { sent, failed, removed };
}
