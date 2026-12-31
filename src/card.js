// ===== التذكرة: ملصق شفاف يصل صامتا بعد نص الموعد مباشرة =====
// تُرسم في متصفح الفحص نفسه بعد إرسال النص، فلا تؤخره. أي خطأ هنا يعني تفاصيل نصية بدل الملصق.
import { launch } from "@cloudflare/playwright";
import { CENTERS, TEST_TYPES, WRITING_FORMAT, OFFICIAL_BOOKING_URL } from "./config.js";
import { sendMessage, sendSticker } from "./telegram.js";
import { cityOf, dayParts, esc, fmtLine, groupDates } from "./format.js";
import { CARD_FONTS } from "./card-font.js";

const WIDTH = 256, HEIGHT = 160, SCALE = 2; // تيليغرام يشترط أن يكون أحد أضلاع الملصق 512 بكسل
const hole = (y) => `radial-gradient(circle 9px at 87px ${y},#0000 95%,#000) ${y === "0" ? "top" : "bottom"}/100% 51% no-repeat`;
const CSS = `${CARD_FONTS}
*{box-sizing:border-box;margin:0}
body{width:${WIDTH}px;height:${HEIGHT}px;color:#fff;font-family:CardLatin,CardArabic,sans-serif;font-weight:700}
.tk{display:flex;height:100%;border-radius:16px;overflow:hidden;background:#dd4a0c;-webkit-mask:${hole("0")},${hole("100%")}}
.main{flex:1;min-width:0;padding:14px 16px;display:flex;flex-direction:column;justify-content:space-between}
.pill{align-self:flex-start;background:#fff;color:#b83a05;border-radius:99px;font-size:12px;line-height:1.4;padding:3px 10px}
.fit{white-space:nowrap;overflow:hidden}
.city{font-size:34px;line-height:1.3}
.info{font-size:13.8px;line-height:1.45}
.stub{width:88px;flex:none;display:flex;flex-direction:column;align-items:center;justify-content:center;line-height:1;background:#c43d05;border-right:2px dashed rgba(255,255,255,.55);font-size:16px}
.dd{font:54px/1 CardDigits;letter-spacing:-1px;margin:5px 0 8px} .yy{font-size:14px}`;

// تذكرة لتاريخ واحد. null إن جاء التاريخ بشكل لا نعرفه.
export function cardHtml(center, items) {
  const [{ slot, types }] = groupDates(items);
  const day = dayParts(slot.date);
  return day && `<div class="tk"><div class="main"><span class="pill">موعد جديد</span><div class="city fit">${esc(cityOf(center))}</div>
<div><div class="info fit">${day.name}${WRITING_FORMAT === 1 ? " · حاسوب" : ""}</div><div class="info fit">\u200F${types.map(esc).join(" و ")}</div></div></div>
<div class="stub"><span>${day.month}</span><span class="dd">${day.d}</span><span class="yy">${day.y}</span></div></div>`;
}

const limit = (promise, ms) => Promise.race([promise, new Promise((_, no) => setTimeout(() => no(new Error("card timeout")), ms))]);

// htmls: Map(مفتاح ← HTML). تُرجع Map(مفتاح ← ملصق WebP) بما نجح منها فقط
export async function drawCards(browser, htmls, onError = (e) => console.log("card failed", String(e))) {
  const cards = new Map();
  if (!htmls.size) return cards;
  try {
    await limit((async () => {
      const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: SCALE });
      // الخطوط والتنسيق مرة واحدة، ثم يتغير محتوى الصفحة فقط
      await page.setContent(`<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><style>${CSS}</style><body></body></html>`);
      await page.evaluate(() => Promise.all([...document.fonts].map((f) => f.load())).then(() => {}));
      for (const [key, html] of htmls) {
        await page.evaluate((body) => {
          document.body.innerHTML = body;
          // الاسم الطويل يصغر حتى يتسع
          for (const el of document.querySelectorAll(".fit")) {
            for (let size = parseFloat(getComputedStyle(el).fontSize); el.scrollWidth > el.clientWidth && size > 9; size--) el.style.fontSize = `${size - 1}px`;
          }
        }, html);
        const png = await page.screenshot({ type: "png", omitBackground: true });
        // الملصق يجب أن يكون WebP، والمتصفح يصوّر PNG فقط: نحوّله داخل الصفحة
        const webp = await page.evaluate(async (data) => {
          const img = new Image();
          img.src = `data:image/png;base64,${data}`;
          await img.decode();
          const canvas = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height });
          canvas.getContext("2d").drawImage(img, 0, 0);
          return canvas.toDataURL("image/webp", 0.92).split(",")[1];
        }, Buffer.from(png).toString("base64"));
        cards.set(key, new Blob([Buffer.from(webp, "base64")], { type: "image/webp" }));
      }
    })(), 5000);
  } catch (e) { onError(e); }
  return cards;
}

export const bookButton = { inline_keyboard: [[{ text: "🔗 احجز الآن", url: OFFICIAL_BOOKING_URL }]] };

// الأمر /card (للمالك فقط): تجربة للتأكد من الشكل، دون أي موعد حقيقي
export async function sendSampleCard(env, ownerId) {
  const date = new Date(Date.now() + 21 * 86400000).toISOString().slice(0, 10);
  const items = TEST_TYPES.slice(0, 2).map((type) => ({ type, fresh: [{ key: date, date, time: "" }] }));
  await sendMessage(env.BOT_TOKEN, ownerId, `🧪 تجربة وليست موعدًا\n${fmtLine(CENTERS[0], items)}`, { reply_markup: bookButton });
  let browser, card, error;
  try {
    browser = await launch(env.BROWSER);
    card = (await drawCards(browser, new Map([["x", cardHtml(CENTERS[0], items)]]), (e) => { error = e; })).get("x");
  } catch (e) { error = e; }
  try { await browser?.close(); } catch {}
  if (card) {
    const res = await sendSticker(env.BOT_TOKEN, ownerId, card);
    if (res.ok) return res;
    error = `Telegram ${res.status}`;
  }
  return sendMessage(env.BOT_TOKEN, ownerId, `⚠️ تعذّر إرسال الملصق، وستصل التفاصيل نصًا بدله.\n<code>${esc(String(error).slice(0, 300))}</code>`);
}
