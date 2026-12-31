// ===== طبقة التخزين على Cloudflare KV =====

const uk = (id) => `user:${id}`;
const sk = (centerId, typeId) => `seen:${centerId}:${typeId}`;

export async function getUser(env, id) {
  const raw = await env.STATE.get(uk(id));
  return raw ? JSON.parse(raw) : null;
}

export async function putUser(env, user) {
  await env.STATE.put(uk(user.id), JSON.stringify(user));
}

export async function deleteUser(env, id) {
  await env.STATE.delete(uk(id));
}

// أوقف المستخدم البوت: نزيله إن كان مقبولا. المرفوض يبقى مرفوضا، والمالك لا يُزال.
export async function removeStopped(env, id) {
  const user = await getUser(env, id);
  if (user?.status !== "approved" || isOwner(env, user.id, user.username)) return false;
  await deleteUser(env, user.id);
  return true;
}

export async function listUsers(env) {
  const out = [];
  let cursor;
  do {
    const page = await env.STATE.list({ prefix: "user:", cursor });
    for (const k of page.keys) {
      const raw = await env.STATE.get(k.name);
      if (raw) out.push(JSON.parse(raw));
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return out;
}

export function isOwner(env, id, username) {
  if (env.OWNER_ID && String(id) === String(env.OWNER_ID)) return true;
  if (env.OWNER_USERNAME && username &&
      username.toLowerCase() === String(env.OWNER_USERNAME).toLowerCase()) return true;
  return false;
}

// إنشاء مستخدم جديد بإعدادات افتراضية
export function newUser(id, username, name, owner) {
  return {
    id,
    username: username || "",
    name: name || "",
    status: owner ? "approved" : "pending", // المالك مقبول تلقائيا
    centres: [],
    types: ["academic", "general"],
    active: false,
    created: Date.now(),
  };
}

// المواعيد التي سبق التنبيه بها لمركز+نوع
export async function getSeen(env, centerId, typeId) {
  const raw = await env.STATE.get(sk(centerId, typeId));
  return raw ? new Set(JSON.parse(raw)) : new Set();
}

export async function putSeen(env, centerId, typeId, set) {
  // نحتفظ بآخر 400 قيمة فقط حتى لا ينمو المفتاح بلا حد
  const arr = [...set].slice(-400);
  await env.STATE.put(sk(centerId, typeId), JSON.stringify(arr));
}

// مفتاح «مواعيد جديدة للمشتركين» في لوحة الإدارة. عند إيقافه تصل المواعيد للمالك والقناة فقط.
const ALERTS_OFF_KEY = "alerts_off";
export const alertsOff = async (env) => (await env.STATE.get(ALERTS_OFF_KEY)) === "1";
export const setAlerts = (env, on) => (on ? env.STATE.delete(ALERTS_OFF_KEY) : env.STATE.put(ALERTS_OFF_KEY, "1"));

// آخر تحديث لحالة الفحص الدوري (للعرض السريع عبر زر Status دون طلب جديد)
const LAST_STATUS_KEY = "last_status";

export async function getLastStatus(env) {
  const raw = await env.STATE.get(LAST_STATUS_KEY);
  return raw ? JSON.parse(raw) : null;
}

export async function putLastStatus(env, status) {
  await env.STATE.put(LAST_STATUS_KEY, JSON.stringify(status));
}
