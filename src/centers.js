// ===== الولايات: الأربع في config.js + أي مدينة يكتشفها البوت في الموقع =====
import { CENTERS } from "./config.js";

const VISIBLE_KEY = "center_visibility"; // { [centerId]: true|false }
const DISTRICTS_KEY = "district_ids"; // أرقام المدن التي اكتشفها البوت بنفسه: { [centerId]: [رقم, ...] }

async function readMap(env, key) {
  try { return JSON.parse(await env.STATE.get(key)) || {}; } catch { return {}; }
}

// مدينة ليست في config.js: معرّفها "city:" + اسمها في الموقع
const OTHER = "city:";
export const otherId = (name) => OTHER + name.slice(0, 40); // حد تيليغرام لبيانات الزر 64 بايت
export const plainName = (name) => String(name).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
const ARABIC = {
  annaba: "عنابة", tlemcen: "تلمسان", bejaia: "بجاية", blida: "البليدة", batna: "باتنة", biskra: "بسكرة", "tizi ouzou": "تيزي وزو",
  ouargla: "ورقلة", "hassi messaoud": "حاسي مسعود", mostaganem: "مستغانم", mascara: "معسكر", "sidi bel abbes": "سيدي بلعباس",
  chlef: "الشلف", boumerdes: "بومرداس", tipaza: "تيبازة", skikda: "سكيكدة", jijel: "جيجل", guelma: "قالمة", tiaret: "تيارت",
  ghardaia: "غرداية", "el oued": "الوادي", bechar: "بشار", adrar: "أدرار", msila: "المسيلة", laghouat: "الأغواط",
};

// الولاية من معرّفها
export function centerOf(id) {
  const known = CENTERS.find((c) => c.id === id);
  if (known || !String(id).startsWith(OTHER)) return known;
  const name = id.slice(OTHER.length);
  return { id, name_ar: ARABIC[plainName(name)] || name, city: plainName(name), districtId: null };
}

export async function allCenters(env) {
  const saved = await readMap(env, DISTRICTS_KEY);
  const others = Object.keys(saved).filter((id) => id.startsWith(OTHER)).map(centerOf);
  return [...CENTERS, ...others].map((c) => ({ ...c, ids: c.districtId == null ? saved[c.id] : undefined }));
}

// يحفظ أرقام مدن ظهرت في الموقع. المدينة التي تظهر أول مرة تصبح خيارا في زر «الولايات». تُرجع معرّفات الجديدة منها.
export async function saveDistricts(env, found) {
  const saved = await readMap(env, DISTRICTS_KEY);
  const next = { ...saved, ...found };
  if (JSON.stringify(next) === JSON.stringify(saved)) return [];
  await env.STATE.put(DISTRICTS_KEY, JSON.stringify(next));
  const added = Object.keys(found).filter((id) => !saved[id]);
  const map = await readMap(env, VISIBLE_KEY);
  const hidden = added.filter((id) => map[id] === false); // كانت مخفية لأنها بلا رقم
  if (hidden.length) {
    for (const id of hidden) map[id] = true;
    await env.STATE.put(VISIBLE_KEY, JSON.stringify(map));
  }
  return added;
}

export const isMonitored = (c) => c.districtId != null || Boolean(c.ids);

// دون اختيار من المالك: تظهر الولايات المراقبة فعلا فقط
export async function listCenters(env) {
  const map = await readMap(env, VISIBLE_KEY);
  return (await allCenters(env)).map((c) => ({ ...c, visible: map[c.id] ?? isMonitored(c) }));
}

export const visibleCenters = async (env) => (await listCenters(env)).filter((c) => c.visible);

// يُرجع false إن كان الطلب غير صالح
export async function saveVisibility(env, map) {
  if (!map || typeof map !== "object") return false;
  const clean = {};
  for (const c of await allCenters(env)) {
    if (typeof map[c.id] === "boolean") clean[c.id] = map[c.id];
    else if (!c.id.startsWith(OTHER)) return false; // مدينة اكتُشفت واللوحة مفتوحة: تبقى ظاهرة
  }
  await env.STATE.put(VISIBLE_KEY, JSON.stringify(clean));
  return true;
}

// اختيارات المستخدم الفعّالة: نتجاهل ولاية مخفية وغير مراقبة اختارها سابقا
export async function activeChoices(env, ids) {
  const all = await listCenters(env);
  return ids.filter((id) => all.some((c) => c.id === id && (c.visible || isMonitored(c))));
}
