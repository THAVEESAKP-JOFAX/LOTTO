// Webhook ของ LINE OA: ตอบคำสั่งในกลุ่ม และบอก Group ID เมื่อ bot ถูกเชิญเข้ากลุ่ม
// ตั้ง Webhook URL ใน LINE Developers เป็น https://<เว็บ>/api/line/webhook
import { verifySignature, reply, markAsRead } from '../lib/line.mjs';
import { loadDraws } from '../lib/data.mjs';
import { picksMessage, resultMessage, checkText, twoDigitMessage, threeDigitMessage, topBottomMessage, drawDayMessage, floatMessage, ticketCheckMessage, drawQuickReply, luckyDayMessage, birthMonthMessage, birthYearMessage, newsMessage, dreamMessage, probabilityMessage, PROB_COMMAND_KIND, helpMessage, BIRTH_HELP, TICKET_HELP, HELP_TEXT } from '../../src/lib/line-messages.js';
import { getSettings, recordActivity, getActivity } from '../lib/settings.mjs';
import { loadNews } from '../lib/news.mjs';
import { parseNumbers } from '../../src/lib/ticket-check.js';
import { parseDay, dayOf, bareDay } from '../../src/lib/lucky-day.js';
import { parseBirthMonth, parseBirthYear } from '../../src/lib/lucky-birth.js';
import { upcomingDraw, todayInThailand } from '../../src/lib/schedule.js';
import { parseDrawDate, drawQuery, monthQuery } from '../../src/lib/date-query.js';

export const config = { path: '/api/line/webhook' };

// คำสั่งที่ใช้เลขของงวดถัดไป (เทียบหลังตัดช่องว่าง เช่น "เลข 2 ตัว" = "เลข2ตัว")
const NEXT_DRAW_COMMANDS = [
  [/^(เลขเด็ด|bot|เลขbot)$/, (date, draws, s, url) => [picksMessage(date, draws, url, s)]],
  [/^(เลข2ตัว|2ตัว|เลขสองตัว|สองตัว)$/, (date, draws, s) => [twoDigitMessage(date, draws, s)]],
  [/^(เลข3ตัว|3ตัว|เลขสามตัว|สามตัว)$/, (date, draws, s) => [threeDigitMessage(date, draws, s)]],
  [/^(เลขลอยบน|ลอยบน|เลขวิ่งบน|วิ่งบน)$/, (date, draws, s) => [floatMessage('top', date, draws, s)]],
  [/^(เลขลอยล่าง|ลอยล่าง|เลขวิ่งล่าง|วิ่งล่าง)$/, (date, draws, s) => [floatMessage('bottom', date, draws, s)]],
  // เลขบน = 3 ตัวบน 3 เลข · เลขล่าง = เลขท้าย 2 ตัว 3 เลข
  [/^(เลขบน|บน|ตัวบน|หวยบน|เลขตัวบน)$/, (date, draws, s) => [topBottomMessage('top', date, draws, s)]],
  [/^(เลขล่าง|ล่าง|ตัวล่าง|หวยล่าง|เลขตัวล่าง)$/, (date, draws, s) => [topBottomMessage('bottom', date, draws, s)]],
  [/^(เลขลอย|ลอย|เลขวิ่ง|วิ่ง)$/, (date, draws, s) => [floatMessage('top', date, draws, s), floatMessage('bottom', date, draws, s)]],
];

// ทำข้อความให้เป็นคำสั่งล้วน: ตัด @mention ถึง bot, อักขระล่องหน, คำลงท้ายสุภาพ และเครื่องหมายท้ายประโยค
// เช่น "@LOTTO-THAI 3ตัวบนครับ" → "3ตัวบน"
export function cleanCommand(message) {
  let t = String(message.text ?? '');
  // ตัดช่วงที่เป็น mention ตามตำแหน่งที่ LINE ส่งมา (ไล่จากท้ายเพื่อไม่ให้ index เลื่อน)
  const mentions = [...(message.mention?.mentionees ?? [])].sort((a, b) => b.index - a.index);
  for (const m of mentions) t = t.slice(0, m.index) + t.slice(m.index + m.length);
  return t
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/^\s*@\S+\s+/, '')
    .trim()
    .replace(/^ขอ(?:ดู)?\s*(?=งวด|เลข|ผล|ตรวจ|ทำนาย|หวย|ฝัน|ข่าว|[0-9])/, '')
    .replace(/[\s!?.。~…]+$/, '')
    .replace(/\s*(?:ครับผม|ครับ|คับ|ค่ะ|คะ|ค่า|จ้า|จ้ะ|จ๊ะ|นะคะ|นะครับ|หน่อย|ด้วย|นะ)+$/, '')
    .trim()
    .toLowerCase();
}

// หลายบรรทัดในข้อความเดียว เช่น "3ตัวหน้า⏎3ตัวท้าย⏎3ตัวบน" → ตอบทุกบรรทัด
// LINE ตอบได้ครั้งละไม่เกิน 5 ข้อความ จึงรวมการ์ดเป็น carousel (ไม่เกิน 12 การ์ดต่อข้อความ)
const MAX_LINES = 12;
// คำสั่งที่ใช้แนะนำเมื่อพิมพ์ผิด
const KNOWN_COMMANDS = ['เลขเด็ด', 'เลข2ตัว', 'เลข3ตัว', 'เลขบน', 'เลขล่าง', 'เลขลอย', 'เลขลอยบน', 'เลขลอยล่าง', '3ตัวหน้า', '3ตัวท้าย', '3ตัวบน',
  '2ตัวบน', '2ตัวล่าง', '4ตัวบน', '5ตัวบน', 'ผลหวย', 'ตรวจรางวัล', 'เลขประจำวัน', 'เลขวันหวยออก', 'วันหวยออก', 'เลขเดือนเกิด', 'เลขปีเกิด', 'ทำนายฝัน', 'ข่าวดัง', 'คำสั่ง'];
const POPULAR = ['เลขเด็ด', 'เลขบน', 'เลขล่าง', 'ผลหวย', 'ตรวจรางวัล', 'เลขลอย', 'ทำนายฝัน', 'คำสั่ง'];
const editDistance = (a, b) => {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return d[a.length][b.length];
};
export function suggestCommand(compact) {
  const best = KNOWN_COMMANDS.map((c) => [c, editDistance(compact, c)]).sort((x, y) => x[1] - y[1])[0];
  return best && best[1] <= Math.max(1, Math.floor(best[0].length / 3)) ? best[0] : null;
}
// ข้อความที่ "ดูเหมือนตั้งใจสั่ง bot" แต่ไม่รู้จัก: แท็กถึง bot หรือขึ้นต้นด้วยคำที่ใช้กับคำสั่ง หรือใกล้เคียงคำสั่งจริง
// (แชตทั่วไปในกลุ่มจะไม่ถูกตอบ)
export function looksLikeCommand(ev, compact) {
  if (ev.message?.mention?.mentionees?.some((m) => m.isSelf)) return true;
  return /^(?:เลข|ตรวจ|ทำนาย|หวย|ผลหวย|งวด|ลอย|เช็ค|ข่าว|[2-6]ตัว)/.test(compact) || Boolean(suggestCommand(compact));
}
function unknownReply(compact) {
  const guess = suggestCommand(compact);
  const shown = compact.length > 20 ? `${compact.slice(0, 20)}…` : compact;
  return [{
    type: 'text',
    text: `ขออภัย ไม่พบคำสั่ง "${shown}"${guess ? `\nหมายถึง "${guess}" ใช่ไหม? กดปุ่มด้านล่างได้เลย` : ''}\nพิมพ์ "คำสั่ง" เพื่อดูคำสั่งทั้งหมด`,
    quickReply: { items: [...new Set([guess, ...POPULAR].filter(Boolean))].slice(0, 13)
      .map((t) => ({ type: 'action', action: { type: 'message', label: t, text: t } })) },
  }];
}

export async function handleEvent(ev, siteUrl, settings = null) {
  const single = await handleSingle(ev, siteUrl, settings);
  if (single || ev.type !== 'message' || ev.message?.type !== 'text') return single;
  settings ??= await getSettings();
  if (!settings.commands) return null;
  const lines = cleanCommand(ev.message).split(/\n+/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) {
    const compact = (lines[0] ?? '').replace(/\s+/g, '');
    if (!compact || !looksLikeCommand(ev, compact)) return null;
    await recordUnknown(compact);
    return unknownReply(compact);
  }
  settings ??= await getSettings();
  const out = [];
  for (const line of lines.slice(0, MAX_LINES)) {
    const r = await handleSingle({ ...ev, message: { type: 'text', text: line } }, siteUrl, settings);
    if (r) out.push(...r);
  }
  return out.length ? packMessages(out) : null;
}

// เก็บข้อความที่ bot ไม่เข้าใจล่าสุด 10 รายการ ให้ผู้ดูแลเห็นในหน้า Admin
async function recordUnknown(text) {
  const { unknown } = await getActivity();
  const list = [{ text: text.slice(0, 40), at: new Date().toISOString() }, ...(unknown?.list ?? [])].slice(0, 10);
  await recordActivity('unknown', { list });
}

function packMessages(msgs) {
  const strip = ({ quickReply, ...m }) => m;
  if (msgs.length <= 5) return msgs.map((m, i) => (i === msgs.length - 1 ? m : strip(m)));
  const bubbles = msgs.filter((m) => m.type === 'flex' && m.contents?.type === 'bubble');
  const others = msgs.filter((m) => !bubbles.includes(m)).map(strip);
  const carousels = [];
  for (let i = 0; i < bubbles.length; i += 12) {
    const part = bubbles.slice(i, i + 12);
    carousels.push({
      type: 'flex',
      altText: part.map((b) => b.altText.split('\n')[0]).join(' · ').slice(0, 400),
      contents: { type: 'carousel', contents: part.map((b) => b.contents) },
    });
  }
  return [...carousels, ...others].slice(0, 5);
}

async function handleSingle(ev, siteUrl, settings = null) {
  const groupId = ev.source?.groupId;
  if (ev.type === 'join' && groupId) {
    return [{ type: 'text', text: `สวัสดีครับ LOTTO-THAI เข้ากลุ่มแล้ว\nGroup ID: ${groupId}\nนำค่านี้ไปใส่ใน LINE_GROUP_IDS บน Netlify เพื่อรับแจ้งเตือนอัตโนมัติ\n\n${HELP_TEXT}` }];
  }
  if (ev.type !== 'message' || ev.message?.type !== 'text') return null;
  const cmd = cleanCommand(ev.message);
  if (/^(groupid|group id|ไอดีกลุ่ม)$/.test(cmd)) {
    return [{ type: 'text', text: groupId ? `Group ID: ${groupId}` : 'คำสั่งนี้ใช้ได้ในกลุ่มเท่านั้น' }];
  }
  settings ??= await getSettings();
  if (!settings.commands) return null; // ปิดการตอบคำสั่งไว้ในหน้า Admin
  const compact = cmd.replace(/\s+/g, '');
  const nextCmd = NEXT_DRAW_COMMANDS.find(([re]) => re.test(compact));
  if (nextCmd) {
    const draws = await loadDraws(siteUrl);
    return nextCmd[1](upcomingDraw(draws.at(-1).date, todayInThailand()), draws, settings, siteUrl);
  }
  // ความน่าจะเป็น: "3ตัวบน", "เลข 2 ตัวล่าง", "5ตัวบน" ฯลฯ
  const probKind = PROB_COMMAND_KIND[compact.replace(/^เลข/, '')];
  if (probKind) return [probabilityMessage(probKind, await loadDraws(siteUrl))];
  // ทำนายฝัน: "ทำนายฝัน งู", "ฝันเห็นช้าง", "ฝันว่าฟันหลุด" (ไม่จับ "ฝันดี" ที่ใช้บอกราตรีสวัสดิ์)
  if (/^(?:เลข)?(?:ทำนายฝัน|ทำนานฝัน|ทํานายฝัน|ตีเลขฝัน|เลขฝัน|ฝันเห็น|ฝันว่า|ฝันถึง)/.test(compact)) return [dreamMessage(compact)];
  // ตีเลขจากข่าวดัง
  if (/^(ข่าวดัง|เลขดัง|เลขข่าว|เลขข่าวดัง|หวยข่าว|ข่าวเด่น|เลขเด็ดข่าว)$/.test(compact)) {
    const items = await loadNews().catch((err) => { console.error('line-webhook news', err.message); return null; });
    if (!items?.length) return [{ type: 'text', text: 'ดึงข่าวไม่สำเร็จ ลองใหม่อีกครั้งในอีกสักครู่ครับ' }];
    const when = new Intl.DateTimeFormat('th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' }).format(new Date());
    return [newsMessage(items, `${when} น.`)];
  }
  // เลขมงคลตามเดือนเกิด / ปีเกิด
  const monthCmd = compact.match(/^(?:เลขเดือนเกิด|เลขตามเดือนเกิด|เลขประจำเดือนเกิด|เลขประจำเดือน|เลขเดือน|เดือนเกิด)(.*)$/);
  if (monthCmd) {
    const parsed = parseBirthMonth(monthCmd[1]);
    return [parsed ? birthMonthMessage(parsed) : BIRTH_HELP.month];
  }
  const yearCmd = compact.match(/^(?:เลขปีเกิด|เลขตามปีเกิด|เลขประจำปีเกิด|เลขประจำปี|เลขนักษัตร|เลขปี|ปีเกิด)(.*)$/);
  if (yearCmd) {
    const be = parseBirthYear(yearCmd[1], Number(todayInThailand().slice(0, 4)) + 543);
    return [be ? birthYearMessage(be) : BIRTH_HELP.year];
  }
  // เลขมงคลของวันที่ออกรางวัลงวดถัดไป: "เลขวันที่หวยออก", "เลขวันหวยออก", "วันหวยออก"
  // วันออกรางวัลงวดถัดไป: "วันที่หวยออก", "หวยออกวันไหน", "งวดหน้าออกวันไหน"
  if (/^(?:วัน(?:ที่)?(?:หวย|สลาก)ออก|วันออก(?:หวย|รางวัล|สลาก)|(?:หวย|สลาก)(?:งวดหน้า)?ออกวัน(?:ไหน|อะไร|ที่)(?:เท่าไร|เท่าไหร่)?|(?:หวย|สลาก)(?:งวดหน้า)?ออกเมื่อ(?:ไร|ไหร่)|(?:หวย)?งวด(?:หน้า|ถัดไป)(?:ออก)?(?:วันไหน|วันที่|เมื่อไร|เมื่อไหร่)?)$/.test(compact)) {
    return [drawDayMessage(await loadDraws(siteUrl), todayInThailand())];
  }
  if (/^เลข(?:มงคล)?(?:ประจำ)?วัน(?:ที่)?(?:หวย|สลาก|ลอตเตอรี่|ล็อตเตอรี่)?ออก(?:หวย|รางวัล)?$/.test(compact) && /หวย|สลาก|ตเตอรี่|รางวัล/.test(compact)) {
    const draws = await loadDraws(siteUrl);
    const date = upcomingDraw(draws.at(-1).date, todayInThailand());
    const day = dayOf(date);
    const when = new Intl.DateTimeFormat('th-TH', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
    return [luckyDayMessage(day, false, { title: 'เลขมงคลวันหวยออก', subtitle: `งวด ${when} · วัน${day.name}` })];
  }
  // เลขมงคลตามวันเกิด: "เลขประจำวัน" (วันนี้) หรือ "เลขประจำวัน จันทร์"
  const luckyCmd = compact.match(/^(?:เลขประจำวันเกิด|เลขประจำวัน|เลขมงคล|เลขวันเกิด|เลขวัน|วันเกิด)(.*)$/);
  if (luckyCmd) {
    const day = parseDay(luckyCmd[1]);
    if (luckyCmd[1] && !day) return [{ type: 'text', text: 'ไม่รู้จักวันนี้ ลองพิมพ์ เช่น "เลขประจำวัน จันทร์" หรือ "เลขประจำวัน พุธกลางคืน"' }];
    return [luckyDayMessage(day ?? dayOf(todayInThailand()), !day)];
  }
  // พิมพ์ชื่อวันอย่างเดียว เช่น "พุธกลางวัน" หรือ "วันเกิดวันเสาร์"
  const onlyDay = bareDay(compact);
  if (onlyDay) return [luckyDayMessage(onlyDay)];
  // ตรวจรางวัล: "ตรวจรางวัล 011781 123456 [งวด 16/10/69]"
  const ticketCmd = cmd.match(/^(?:ตรวจรางวัล|ตรวจหวย|ตรวจสลาก|ตรวจลอตเตอรี่|ตรวจล็อตเตอรี่)\s*(.*)$/s);
  if (ticketCmd) {
    const rest = ticketCmd[1];
    // วันที่ต้องไม่ติดกับตัวเลขข้างหน้า (กันไปกินหลักท้ายของเลขสลาก) · ลองแบบตัวเลขก่อน แล้วค่อยแบบชื่อเดือน
    const dateMatch = rest.match(/(?:งวด\s*)?(?<!\d)(\d{1,2}\s*[/\-.]\s*\d{1,2}\s*[/\-.]\s*\d{2,4})(?!\d)/)
      ?? rest.match(/(?:งวด\s*)?(?<!\d)(\d{1,2}\s*(?!งวด)[ก-๙.]+\s*\d{2,4})(?!\d)/);
    const tickets = parseNumbers(dateMatch ? rest.replace(dateMatch[0], ' ') : rest);
    const draws = await loadDraws(siteUrl);
    if (!tickets.length) return [{ type: 'text', text: TICKET_HELP }];
    let date = null;
    if (dateMatch) {
      date = parseDrawDate(dateMatch[1], todayInThailand());
      if (!date || !draws.some((d) => d.date === date)) {
        return [{ type: 'text', text: 'ไม่พบผลของงวดที่ระบุ เลือกงวดจากปุ่มด้านล่างได้เลย', quickReply: drawQuickReply(draws, tickets, null) }];
      }
    }
    return [ticketCheckMessage(draws, tickets, date, siteUrl)];
  }
  // พิมพ์เลขสลาก 6 หลักอย่างเดียว (1 ใบหรือหลายใบ) → ตรวจกับงวดล่าสุด
  if (/^[0-9๐-๙]{6}(?:[\s,]+[0-9๐-๙]{6})*$/.test(cmd)) {
    const draws = await loadDraws(siteUrl);
    return [ticketCheckMessage(draws, parseNumbers(cmd), null, siteUrl)];
  }
  if (/^(ผลหวย|ผล|หวยออก|result)$/.test(cmd)) {
    const draws = await loadDraws(siteUrl);
    return [resultMessage(draws.at(-1), draws, siteUrl, settings)];
  }
  const check = cmd.match(/^(?:เช็ค|เช็ก|ตรวจ|ทดสอบ|check)\s*(\d{1,6})$/);
  if (check) {
    const draws = await loadDraws(siteUrl);
    return [{ type: 'text', text: checkText(draws, check[1]) }];
  }
  // พิมพ์เลขตรง ๆ: "เลข 06" / "เลข 123 ไหม" → ตรวจกับงวดล่าสุด + ทดสอบเลข (6 หลัก = ตรวจสลาก)
  const askNum = compact.match(/^เลข([0-9๐-๙]+)(?:ออกไหม|ถูกไหม|ถูกมั้ย|ออกมั้ย|ไหม|มั้ย)?$/);
  if (askNum) {
    const n = parseNumbers(askNum[1])[0];
    if (!n) return [{ type: 'text', text: 'พิมพ์เลข 2, 3 หรือ 6 หลัก เช่น "เลข 48" "เลข 123" หรือ "เลข 011781"' }];
    const draws = await loadDraws(siteUrl);
    const ticket = ticketCheckMessage(draws, [n], null, siteUrl);
    return n.length === 6 ? [ticket] : [ticket, { type: 'text', text: checkText(draws, n) }];
  }
  // ทั้งเดือน: "งวดเดือนธันวา", "งวด ธ.ค. 69", "ผลงวดเดือนตุลาคม 2569"
  const monthAsk = compact.match(/^(?:ผล|เลข|หวย)?(?:งวด(?:ประจำ)?(?:เดือน)?|เดือน)([ก-๙.]+?)(\d{2,4})?$/);
  const askedMonth = monthAsk && parseBirthMonth(monthAsk[1]);
  if (askedMonth && askedMonth.day === null) {
    const y = monthAsk[2] ? Number(monthAsk[2]) : null;
    const be = y === null ? null : y < 100 ? 2500 + y : y < 2400 ? y + 543 : y;
    const draws = await loadDraws(siteUrl);
    return monthQuery(draws, askedMonth.month, be, { today: todayInThailand(), siteUrl, settings });
  }
  // ถามตามวันที่: "งวด 01/11/26", "ผลงวด 16 ต.ค. 69" หรือพิมพ์วันที่อย่างเดียว
  const dateCmd = cmd.match(/^(?:งวด|ผลงวด|เลขงวด|หวยงวด|งวดวันที่)\s*(.+)$/);
  const bareDate = /^\d{1,2}\s*[/\-.]\s*\d{1,2}(?:\s*[/\-.]\s*\d{2,4})?$|^\d{1,2}\s*[ก-๙.]+\s*\d{0,4}$/.test(cmd);
  if (dateCmd || bareDate) {
    const today = todayInThailand();
    const date = parseDrawDate(dateCmd ? dateCmd[1] : cmd, today);
    if (!date) return dateCmd ? [{ type: 'text', text: 'อ่านวันที่ไม่ออก ลองพิมพ์แบบ "งวด 01/11/26" หรือ "งวด 1 พ.ย. 69"' }] : null;
    const draws = await loadDraws(siteUrl);
    return drawQuery(draws, date, { today, siteUrl, settings });
  }
  if (/^(help|ช่วยเหลือ|คำสั่ง|เมนู|คำสั่งทั้งหมด)$/.test(cmd)) return [helpMessage()];
  return null; // ข้อความอื่นในกลุ่มไม่ต้องตอบ
}

export default async (req, context) => {
  if (req.method !== 'POST') return new Response('LINE webhook OK');
  const raw = await req.text();
  if (!verifySignature(raw, req.headers.get('x-line-signature'), process.env.LINE_CHANNEL_SECRET)) {
    return new Response('invalid signature', { status: 401 });
  }
  const { events = [] } = JSON.parse(raw);
  if (!events.length) console.log('line-webhook verify/empty request');
  const work = (async () => {
    for (const ev of events) {
      const readToken = ev.message?.markAsReadToken;
      if (readToken) await markAsRead(readToken).catch((err) => console.error('line-webhook markAsRead', err.message));
      try {
        const messages = await handleEvent(ev, process.env.URL);
        // log เฉพาะชนิดเหตุการณ์และผลลัพธ์ ไว้ไล่ปัญหาใน Netlify → Logs → Functions
        // ข้อความที่ไม่ใช่คำสั่ง: log 20 ตัวอักษรแรก ไว้ดูว่าผู้ใช้พิมพ์แบบไหนที่ bot ยังไม่รู้จัก
        const preview = !messages && ev.message?.type === 'text' ? ` "${cleanCommand(ev.message).slice(0, 20)}"` : '';
        console.log(`line-webhook ${ev.type}/${ev.message?.type ?? '-'} from ${ev.source?.type ?? '-'} → ${messages ? `reply ${messages.length} msg` : `no reply (ไม่ใช่คำสั่ง)${preview}`}`);
        if (messages && ev.replyToken) {
          await reply(ev.replyToken, messages);
          console.log('line-webhook reply sent');
          await recordActivity('reply', { ok: true });
        }
      } catch (err) {
        console.error('line-webhook', err);
        await recordActivity('reply', { ok: false, error: String(err.message).slice(0, 200) });
      }
    }
  })();
  // LINE รอคำตอบ webhook ได้ราว 2 วินาที: ตอบ 200 ทันทีแล้วค่อยคำนวณ/ตอบกลับต่อในพื้นหลัง
  // (reply token ใช้ได้ประมาณ 1 นาที)
  if (context?.waitUntil) context.waitUntil(work);
  else await work;
  return new Response('ok');
};
