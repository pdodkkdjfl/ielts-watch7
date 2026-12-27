// ===== إظهار/إخفاء الولايات في أزرار الإعدادات (عرض فقط، لا يمس المراقبة) =====
import { CENTERS } from "./config.js";

const KEY = "center_visibility"; // { [centerId]: true|false }

export const isMonitored = (c) => c.districtId != null;

async function readMap(env) {
  try { return JSON.parse(await env.STATE.get(KEY)) || {}; } catch { return {}; }
}

// دون اختيار من المالك: تظهر الولايات المراقبة فعلا فقط
export async function listCenters(env) {
  const map = await readMap(env);
  return CENTERS.map((c) => ({ ...c, visible: map[c.id] ?? isMonitored(c) }));
}

export const visibleCenters = async (env) => (await listCenters(env)).filter((c) => c.visible);

// يُرجع false إن كان الطلب غير صالح
export async function saveVisibility(env, map) {
  if (!map || typeof map !== "object") return false;
  const clean = {};
  for (const c of CENTERS) {
    if (typeof map[c.id] !== "boolean") return false;
    clean[c.id] = map[c.id];
  }
  await env.STATE.put(KEY, JSON.stringify(clean));
  return true;
}

// اختيارات المستخدم الفعّالة: نتجاهل ولاية مخفية وغير مراقبة اختارها سابقا
export async function activeChoices(env, ids) {
  const all = await listCenters(env);
  return ids.filter((id) => all.some((c) => c.id === id && (c.visible || isMonitored(c))));
}
