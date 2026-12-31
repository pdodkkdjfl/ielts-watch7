// ===== دالة المراقبة التي تعمل على جدول الـ Cron =====
import { launch } from "@cloudflare/playwright";
import { TEST_TYPES, EXAM_API, FLEXIBLE_API, EXAM_FORMAT, WRITING_FORMAT, OFFICIAL_BOOKING_URL, cityListUrl, flexibleListUrl } from "./config.js";
import { listUsers, getSeen, putSeen, getLastStatus, putLastStatus, isOwner, alertsOff } from "./store.js";
import { sendMessage, sendSticker } from "./telegram.js";
import { fmtAlert, fmtLine, groupDates, cityOf, esc } from "./format.js";
import { cardHtml, drawCards, bookButton } from "./card.js";
import { logFound } from "./found.js";
import { getChannel } from "./channel.js";
import { allCenters, centerOf, otherId, plainName, saveDistricts } from "./centers.js";

const typeById = (id) => TEST_TYPES.find((t) => t.id === id);

// ---------------------------------------------------------------------------
// قراءة المواعيد عبر جلسة Playwright عامة إلى صفحة الحجز الرسمية، ثم استدعاء
// نقطة المواعيد العامة من سياق الصفحة باستخدام كوكيز الجلسة العامة فقط (دون تسجيل دخول).
// إن ظهر 403/429 نتوقف ولا نحاول تجاوز الرفض.
// ---------------------------------------------------------------------------
// يرسل الطلبات معا من داخل الصفحة. طلب بلا body = GET.
const ask = (page, requests) => page.evaluate((list) => Promise.all(list.map(async ({ url, body }) => {
  try {
    const response = await fetch(url, {
      method: body ? "POST" : "GET",
      headers: {
        ...(body && { "content-type": "application/json" }),
        "accept": "application/json, text/plain, */*",
        "accept-language": "ar,ar-DZ;q=0.9,en-US;q=0.8,en;q=0.7",
        "cache-control": "no-cache",
        "pragma": "no-cache",
      },
      credentials: "include",
      mode: "cors",
      referrerPolicy: "strict-origin-when-cross-origin",
      cache: "no-store",
      signal: AbortSignal.timeout(10000), // طلب معلّق لا يستهلك حصة المتصفح
      ...(body && { body: JSON.stringify(body) }),
    });
    if (!response.ok) return { status: response.status, data: null };
    return { status: response.status, data: await response.json() };
  } catch (error) {
    return { status: 0, error: String(error), data: null };
  }
})), requests);

const refusedBy = (results) => results.some((r) => r.status === 403 || r.status === 429);
const glitched = (r) => r.status === 0 || r.status >= 500; // شبكة أو عطل مؤقت في الموقع

// عطل مؤقت: نعيد السؤال مرة واحدة في الجلسة نفسها بدل انتظار الفحص التالي. الرفض (403/429) لا نعيده أبدا.
async function askTwice(page, requests) {
  const results = await ask(page, requests);
  const again = refusedBy(results) ? [] : requests.map((_, i) => i).filter((i) => glitched(results[i]));
  if (again.length) {
    const second = await ask(page, again.map((i) => requests[i]));
    again.forEach((i, n) => { results[i] = second[n]; });
  }
  return results;
}
const listOf = (r) => (r.status === 200 && Array.isArray(r.data) ? r.data : null);
// رقم المدينة من config.js، أو الرقم الذي اكتشفه البوت بنفسه عند ظهورها (ids)، أو null إن لم تظهر بعد
const savedIds = (center) => center.ids || (center.districtId == null ? null : [center.districtId]);
// بالاسم، أو بالرقم المحفوظ إن كتب الموقع الاسم بشكل آخر
const cityIn = (list, center) => (list || []).find((c) => plainName(c?.name).includes(center.city) || savedIds(center)?.some((id) => c?.districtIds?.includes(id)));

// المدن بلا رقم في config.js (وهران، سطيف، وأي مدينة جزائرية أخرى): نأخذ رقمها من قائمة الموقع عند ظهورها.
// يضيف المدن الجديدة إلى centers، ويُرجع الأرقام { [centerId]: [رقم, ...] }
function discover(centers, lists) {
  const numbers = {};
  for (const { regular, flexible } of lists.values()) {
    for (const c of [...regular || [], ...flexible || []]) {
      if (!plainName(c?.name || "") || !c.districtIds?.length) continue;
      let center = [...centers.values()].find((k) => cityIn([c], k));
      if (!center) {
        center = { ...centerOf(otherId(c.name)), ids: c.districtIds };
        centers.set(center.id, center);
      }
      if (isFoundByBot(center)) numbers[center.id] ??= c.districtIds;
    }
  }
  return numbers;
}
const isFoundByBot = (center) => center.districtId == null;

// قائمة المدن المفتوحة لكل نوع اختبار
async function readCities(page, types) {
  const results = await askTwice(page, types.flatMap((t) => [{ url: cityListUrl(t.examModule) }, { url: flexibleListUrl(t.examModule) }]));
  if (refusedBy(results)) return { blocked: true };
  const lists = new Map(types.map((t, i) => [t.id, { regular: listOf(results[2 * i]), flexible: listOf(results[2 * i + 1]) }]));
  // قائمة لم تصل (شبكة أو عطل في الموقع): لا نستنتج أن المدن اختفت. أما 4xx فمعناه أن النوع بلا قائمة.
  return { lists, complete: results.every((r) => listOf(r) || (r.status >= 400 && r.status < 500)) };
}

// مواعيد كل اختيار (ولاية + نوع)
async function readDates(page, pairs, lists) {
  const jobs = pairs.flatMap(({ center, type }) => {
    const { regular, flexible } = lists.get(type.id);
    const city = cityIn(regular, center);
    const flex = cityIn(flexible, center);
    // رقم المدينة من القائمة إن ظهرت فيها، وإلا الرقم المحفوظ. مدينة بلا رقم ولم تظهر: لا شيء نسأل عنه
    const ids = (c) => (c?.districtIds?.length ? c.districtIds : savedIds(center));
    const main = ids(city) || ids(flex);
    if (!main) return [];
    const requests = [{ url: EXAM_API, body: { daysToNearestCdExam: 0, daysToNearestPbExam: 0, districtIds: main, examFormat: EXAM_FORMAT, ieltsModule: type.examModule } }];
    if (flex) requests.push({ url: FLEXIBLE_API, body: { daysToNearestCdExam: 0, districtIds: ids(flex), onComputerWritingFormat: WRITING_FORMAT, examModule: type.examModule } });
    // قد لا تكون المدينة في قائمة الموقع لحظة ظهور التاريخ (31 ديسمبر 2026)، فلا ننتظرها: ننبّه فورا
    return { center, type, requests };
  });
  const results = await askTwice(page, jobs.flatMap((j) => j.requests));
  const blocked = refusedBy(results);
  if (blocked) console.log("dates blocked (stop, no bypass)");
  const found = [];
  const failed = new Set(); // مدن لم يُجب الموقع عنها
  let unknown;
  for (const { center, type, requests } of jobs) {
    const [main, flexible] = results.splice(0, requests.length);
    if (main.status !== 200 || !main.data) {
      console.log("availability request failed", center.id, type.id, main.status, main.error || "");
      if (glitched(main)) failed.add(cityOf(center));
      continue;
    }
    const slots = new Map();
    for (const r of [main, flexible]) {
      if (!r || r.status !== 200 || !r.data) continue;
      const read = parseSlots(r.data);
      unknown ??= read.unknown;
      for (const slot of read.slots) slots.set(slot.key, slot);
    }
    found.push({ center, type, slots: [...slots.values()] });
  }
  return { blocked, found, unknown, failed: [...failed], asked: jobs.length };
}

// شكل الرد الفعلي (من الموقع في 31 ديسمبر 2026): قائمة تواريخ نصية
//   ["2027-04-18T00:00:00", "2027-04-20T00:00:00", ...]   وعند عدم وجود مواعيد: []
// قراءة الكائنات باقية احتياطا إن غيّر الموقع الشكل لاحقا.
function toSlot(e) {
  if (typeof e === "string") {
    const m = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}))?/.exec(e);
    return m && { date: m[1], time: m[2] && m[2] !== "00:00" ? m[2] : "", venue: "", fee: "" };
  }
  const date = e?.examDate || e?.date || e?.testDate || e?.startDate || e?.examDateTime;
  return date && {
    date: String(date),
    time: String(e.startTime || e.time || e.examTime || e.lrwTime || ""),
    venue: String(e.venueName || e.venue || e.districtName || e.locationName || e.centreName || ""),
    fee: String(e.fee || e.price || e.amount || ""),
  };
}

// تُرجع المواعيد، ومعها عيّنة من الرد إن كان فيه شيء لم نفهمه (حتى لا نقول «لا يوجد» خطأ)
export function parseSlots(data) {
  const list = Array.isArray(data) ? data : data?.exams || data?.results || data?.data || data?.availableExams;
  if (!Array.isArray(list)) return { slots: [], unknown: JSON.stringify(data).slice(0, 300) };
  const slots = new Map();
  let unknown;
  for (const e of list) {
    const slot = toSlot(e);
    if (!slot) { unknown ??= JSON.stringify(e).slice(0, 300); continue; }
    const key = `${slot.date}T${slot.time}`;
    slots.set(key, { key, ...slot });
  }
  return { slots: [...slots.values()], unknown };
}

/*
 * التشغيل: جلسة واحدة لكل دورة Cron، ثم تُغلق دائما بعد انتهاء الفحص.
 * ---------------------------------------------------------------------------
 * تُرجع: { ok, blocked?, slots: [{ key, date, time, venue, fee }] }
 */
// prepare(browser, found): عمل يحتاج المتصفح قبل إغلاقه (رسم الملصقات). نتيجته تعود في prepared.
async function runPortalChecks(env, pairs, centers, prepare) {
  let browser;
  try {
    browser = await launch(env.BROWSER);
    const page = await browser.newPage();
    await page.setExtraHTTPHeaders({
      "accept-language": "ar,ar-DZ;q=0.9,en-US;q=0.8,en;q=0.7",
    });
    const response = await page.goto(OFFICIAL_BOOKING_URL, {
      waitUntil: "domcontentloaded",
      timeout: 20000,
    });
    if (!response) throw new Error("portal navigation returned no response");
    if (response.status() === 403 || response.status() === 429) {
      console.log("portal blocked (stop, no bypass)", response.status());
      return { blocked: true, found: [] };
    }
    if (!response.ok()) {
      console.log("portal navigation failed", response.status());
      return { blocked: false, found: [] };
    }

    // انتظار بسيط بعد فتح الصفحة لإتمام تهيئة السكربتات وكوكيز الجلسة العامة
    await page.waitForTimeout(1000);

    const pairList = [...pairs.values()];
    const types = [...new Set(pairList.map((p) => p.type))];
    const { blocked, lists, complete } = await readCities(page, types);
    if (blocked) {
      console.log("city list blocked (stop, no bypass)");
      return { blocked: true, found: [] };
    }
    let numbers = {};
    if (centers) {
      numbers = discover(centers, lists);
      // تُفحص لكل الأنواع حتى لو لم يخترها أحد: المالك والقناة يستلمان دون تفعيل
      for (const center of centers.values()) {
        if (!isFoundByBot(center)) continue;
        for (const type of types) if (!pairs.has(`${center.id}|${type.id}`)) pairList.push({ center, type });
      }
    }
    const dates = await readDates(page, pairList, lists);
    return { ...dates, cities: complete ? lists : null, numbers, prepared: await prepare?.(browser, dates.found) };
  } catch (e) {
    console.log("Playwright Browser Run failed", String(e));
    return { blocked: false, found: [] };
  } finally {
    if (browser) {
      try { await browser.close(); }
      catch (e) { console.log("browser close failed", String(e)); }
    }
  }
}

export async function checkAvailabilityForDebug(env, center, type) {
  const key = `${center.id}|${type.id}`;
  const { blocked, found } = await runPortalChecks(env, new Map([[key, { center, type }]]));
  const match = found[0];
  return { ok: Boolean(match), blocked, slots: match?.slots || [] };
}

const BLOCK_PAUSE_MS = 60 * 60 * 1000;

// مدينة ظهرت في قائمة الموقع ولم تكن فيها: نبلّغ المالك (قد تكون جديدة، أو لصيغة لا نراقبها)
const FORMATS = [["hasCdExamsAvailable", "على الحاسوب"], ["hasPbExamsAvailable", "ورقي"], ["hasCdOnPaperExamsAvailable", "حاسوب مع كتابة على الورق"]];
async function reportNewCities(env, lists, addedIds) {
  const cities = new Map(); // الاسم → { id, أسطر الأنواع }
  for (const [typeId, { regular, flexible }] of lists) {
    for (const c of [...regular || [], ...flexible || []]) {
      if (!c?.name) continue;
      const city = cities.get(c.name) || { id: (c.districtIds || []).join(", "), open: new Set() };
      for (const [flag, label] of FORMATS) if (c[flag]) city.open.add(`${typeById(typeId).name_ar} · ${label}`);
      cities.set(c.name, city);
    }
  }
  const before = JSON.parse(await env.STATE.get("cities") || "[]");
  const now = [...cities.keys()].sort();
  if (JSON.stringify(now) === JSON.stringify(before)) return;
  await env.STATE.put("cities", JSON.stringify(now));
  const added = now.filter((name) => !before.includes(name));
  if (!added.length || !env.OWNER_ID) return;
  const quotes = added.map((name) => {
    const { id, open } = cities.get(name);
    return `<blockquote>📍 <b>${esc(name)}</b> · رقم <code>${esc(id)}</code>${[...open].map((o) => `\n📝 ${esc(o)}`).join("")}</blockquote>`;
  });
  const names = addedIds.map((id) => cityOf(centerOf(id))).join("، ");
  const options = names && `\n✅ أُضيفت إلى خيارات «الولايات»: ${esc(names)}`;
  await sendMessage(env.BOT_TOKEN, env.OWNER_ID, `🆕 <b>مدينة ظهرت في موقع الحجز</b>\n${quotes.join("\n")}${options}\nقد يكون فيها موعد مفتوح الآن. هذه الرسالة لك وحدك.`, {
    reply_markup: { inline_keyboard: [[{ text: "🔗 افتح الموقع", url: OFFICIAL_BOOKING_URL }]] },
  });
}

// حد Cloudflare المجاني 50 طلبا خارجيا في التشغيل الواحد. ما زاد ينتظر التشغيل التالي.
const MAX_SENDS = 40;
const OUTBOX = "outbox"; // [{ id, text }]

async function saveOutbox(env, items) {
  const write = () => (items.length ? env.STATE.put(OUTBOX, JSON.stringify(items)) : env.STATE.delete(OUTBOX));
  // KV يقبل كتابة واحدة في الثانية للمفتاح نفسه. وإن فشلت الثانية نكمل الإرسال: رسالة مكررة أهون من موعد ضائع
  await write().catch(() => sleep(1100).then(write)).catch((e) => console.log("outbox save failed", String(e)));
}

// النص أولا للجميع. ما زاد عن الحد يبقى للتشغيل التالي.
async function sendTexts(env, queue) {
  for (const x of queue.slice(0, MAX_SENDS)) {
    const res = await sendMessage(env.BOT_TOKEN, x.id, x.card ? x.line : x.text, { reply_markup: bookButton }).catch((e) => console.log("alert failed", x.id, String(e)));
    x.stopped = res?.status === 403; // أوقف البوت: لا نرسل له الملصق
    await sleep(120);
  }
}
const saveRest = (env, queue) => saveOutbox(env, queue.slice(MAX_SENDS).map(({ id, text }) => ({ id, text })));

// ثم الملصق بلا صوت ولا زر (الزر تحت النص). أول إرسال يرفعه، والبقية تستعمل file_id نفسه. إن تعذّر: التفاصيل نصا بدله.
async function sendStickers(env, queue, cards) {
  for (const { id, text, card, stopped } of queue) {
    if (!card || stopped) continue;
    const sticker = cards.get(card);
    const res = sticker && await sendSticker(env.BOT_TOKEN, id, sticker).catch((e) => console.log("sticker failed", id, String(e)));
    if (res?.ok) {
      const fileId = typeof sticker !== "string" && (await res.json().catch(() => null))?.result?.sticker?.file_id;
      if (fileId) cards.set(card, fileId);
    } else {
      cards.clear(); // رُفض: لا نستهلك حد الطلبات في محاولات أخرى
      await sendMessage(env.BOT_TOKEN, id, text, { disable_notification: true }).catch((e) => console.log("details failed", id, String(e)));
    }
    await sleep(120);
  }
}

// التواريخ التي لم تُرسل من قبل: Map(المركز ← [{ type, fresh, seen }])
async function findNews(env, found) {
  const news = new Map();
  for (const { center, type, slots } of found) {
    const seen = await getSeen(env, center.id, type.id);
    const fresh = slots.filter((s) => !seen.has(s.key));
    if (fresh.length) news.set(center, [...news.get(center) || [], { type, fresh, seen }]);
  }
  return news;
}

// تنبيه لكل تاريخ (سطر ثم ملصق)، فيه الأنواع التي اختارها المشترك. المشتركون أولا ثم القناة إن ربطها المالك.
// إن ظهرت تواريخ كثيرة معا: رسالة نصية واحدة بكل التواريخ، حتى لا تصل للمشترك عشرات الرسائل.
const MAX_CARDS = 5;
async function buildQueue(env, users, news) {
  const queue = [];
  const htmls = new Map(); // ملصق واحد لكل ولاية وتاريخ ومجموعة أنواع
  if (!news.size) return { queue, htmls };
  const channel = await getChannel(env);
  const receivers = await alertsOff(env) ? users.filter((u) => isOwner(env, u.id, u.username)) : users;
  for (const [center, all] of news) {
    const toOwner = isFoundByBot(center) && env.OWNER_ID; // مدينة اكتشفها البوت: تصل للمالك دون تفعيل
    const dates = groupDates(all);
    const batches = dates.length > MAX_CARDS ? [all] : dates.map(({ slot }) =>
      all.flatMap((x) => (x.fresh.some((s) => s.key === slot.key) ? [{ type: x.type, fresh: [slot] }] : [])));
    for (const items of batches) {
      const add = (id, mine) => {
        const message = { id, text: fmtAlert(center, mine) };
        if (batches.length === dates.length) {
          const card = [center.id, mine[0].fresh[0].key, ...mine.map((x) => x.type.id)].join("|");
          const html = cardHtml(center, mine);
          if (html) {
            htmls.set(card, html);
            Object.assign(message, { card, line: fmtLine(center, mine) });
          }
        }
        queue.push(message);
      };
      for (const u of receivers) {
        if (!u.centres.includes(center.id) || (toOwner && String(u.id) === String(env.OWNER_ID))) continue;
        const mine = items.filter((x) => u.types.includes(x.type.id));
        if (mine.length) add(u.id, mine);
      }
      if (toOwner) add(env.OWNER_ID, items);
      if (channel) add(channel.id, items);
    }
  }
  // رسالتان لكل مستلم: من لا يتسع له الحد يصله نص واحد بكل التفاصيل
  const room = Math.max(0, MAX_SENDS - queue.length);
  queue.filter((x) => x.card).slice(room).forEach((x) => { delete x.card; });
  for (const card of [...htmls.keys()]) if (!queue.some((x) => x.card === card)) htmls.delete(card);
  return { queue, htmls };
}

// تنبيهات بقيت من التشغيل السابق. تُرجع true إن أرسلت شيئا
export async function sendWaiting(env) {
  const waiting = JSON.parse(await env.STATE.get(OUTBOX) || "[]");
  if (!waiting.length) return false;
  await sendTexts(env, waiting);
  await saveRest(env, waiting);
  return true;
}

export async function runWatch(env) {
  const token = env.BOT_TOKEN;
  if (await sendWaiting(env)) return; // نؤجل الفحص إلى التشغيل التالي، لنبقى ضمن حد الطلبات

  const users = (await listUsers(env)).filter((u) => u.status === "approved" && u.active);
  if (users.length === 0) return;

  const centers = new Map((await allCenters(env)).map((c) => [c.id, c]));
  const pairs = new Map();
  for (const u of users) {
    for (const cid of u.centres) {
      const center = centers.get(cid);
      if (!center) continue;
      for (const tid of u.types) {
        const type = typeById(tid);
        if (!type) continue;
        pairs.set(`${cid}|${tid}`, { center, type });
      }
    }
  }

  if (pairs.size === 0) return;

  // رفضتنا البوابة قبل قليل: لا نطرق الباب من جديد قبل مرور ساعة
  const last = await getLastStatus(env);
  if (last?.blocked && Date.now() - last.at < BLOCK_PAUSE_MS) return;

  let newSlotsCount = 0;
  const logged = [];
  const { blocked, found, unknown, failed = [], asked, cities, numbers, prepared } = await runPortalChecks(env, pairs, centers, async (browser, list) => {
    const news = await findNews(env, list);
    const { queue, htmls } = await buildQueue(env, users, news);
    if (!news.size) return null;
    // نحفظ التنبيهات قبل الإرسال: إن انقطع التشغيل، يرسلها التشغيل التالي ولا تضيع
    await saveOutbox(env, queue.map(({ id, text }) => ({ id, text })));
    for (const [center, items] of news) {
      for (const { type, fresh, seen } of items) {
        newSlotsCount += fresh.length;
        for (const slot of fresh) {
          seen.add(slot.key);
          logged.push({ center, type, slot });
        }
        await putSeen(env, center.id, type.id, seen);
      }
    }
    await sendTexts(env, queue);
    const [cards] = await Promise.all([drawCards(browser, htmls), saveRest(env, queue)]);
    return { queue, cards };
  });
  if (prepared) await sendStickers(env, prepared.queue, prepared.cards);
  // سجل للعرض في لوحة الإدارة فقط
  await logFound(env, logged).catch((e) => console.log("found log failed", String(e)));

  const added = await saveDistricts(env, numbers || {}).catch((e) => { console.log("districts save failed", String(e)); return []; });
  if (cities) await reportNewCities(env, cities, added).catch((e) => console.log("cities report failed", String(e)));

  // رد لم نفهمه: نبلّغ المالك مرة في اليوم بدل أن نقول «لا يوجد مواعيد»
  if (unknown && env.OWNER_ID && !(await env.STATE.get("unknown_notified"))) {
    await env.STATE.put("unknown_notified", "1", { expirationTtl: 86400 });
    await sendMessage(token, env.OWNER_ID, `⚠️ <b>رد الموقع بشكل لا أفهمه</b>\nقد تكون فيه مواعيد لم أتعرف عليها. افتح الموقع وتأكد بنفسك.\n\n<code>${esc(unknown)}</code>`);
  }

  // عند أي رفض، نبلّغ المالك مرة خلال 24 ساعة ونتوقف دون التفاف على الحماية.
  if (blocked) {
    await putLastStatus(env, {
      text: "⚠️ البوابة ترفض الوصول الآلي حاليا. المراقبة متوقفة مؤقتا.",
      at: Date.now(),
      ok: false,
      blocked: true,
      newSlots: 0,
    });
    if (env.OWNER_ID) {
      const flag = await env.STATE.get("blocked_notified");
      if (!flag) {
        await sendMessage(token, env.OWNER_ID,
          "⚠️ البوابة ترفض الوصول الآلي حاليا (حماية ضد الآليات). أوقفت المحاولة ولم ألتفّ على الحماية. سنحتاج طريقة مسموحة أخرى.");
        await env.STATE.put("blocked_notified", "1", { expirationTtl: 86400 });
      }
    }
  } else if (newSlotsCount > 0) {
    await putLastStatus(env, {
      text: `🔔 تم رصد ${newSlotsCount} موعد جديد في آخر فحص.`,
      at: Date.now(),
      ok: true,
      blocked: false,
      newSlots: newSlotsCount,
    });
  } else {
    // إشعار للمالك فقط بنتيجة الفحص الدوري عند عدم وجود مواعيد جديدة.
    // القوائم وصلت ولا مدينة نسأل عنها: فحص ناجح بلا مواعيد
    const ok = (found.length > 0 || Boolean(cities && !asked)) && !unknown && !failed.length;
    const adminText = ok
      ? "لا يوجد مواعيد جديدة"
      : unknown ? "⚠️ رد الموقع بشكل لا أفهمه، قد تكون هناك مواعيد."
      : found.length ? `⚠️ لم يُجب الموقع عن: ${failed.join("، ")}. لا مواعيد جديدة في البقية، وسأعيد المحاولة في الفحص القادم.` : "⚠️ تعذّر إتمام فحص المواعيد هذه المرة (خطأ تقني في الفحص).";
    await putLastStatus(env, {
      text: adminText,
      at: Date.now(),
      ok,
      blocked: false,
      newSlots: 0,
    });
    if (env.OWNER_ID) {
      await sendMessage(token, env.OWNER_ID, adminText);
    }
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
