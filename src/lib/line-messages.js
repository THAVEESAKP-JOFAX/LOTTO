// สร้างข้อความ LINE (Flex Message พื้นฟ้า + ข้อความสำรอง) จากผลสลากและเลขของ bot
import { GAMES } from './analysis.js';
import { pick } from './bots.js';
import { mulberry32, hashSeed } from './rng.js';
import { checkTicket, payout, PRIZES } from './prizes.js';
import { analyzeNumber } from './checker.js';
import { floatingDigits } from './floating.js';
import { checkTickets } from './ticket-check.js';
import { DAYS, luckyNumbers } from './lucky-day.js';
import { MONTHS, monthLucky, yearLucky } from './lucky-birth.js';
import { newsNumbers } from './news-numbers.js';
import { interpretDream, POPULAR_DREAMS } from './dream.js';
import { probabilityStats, PROB_KINDS } from './probability.js';
import { DEFAULT_SETTINGS } from './settings.js';
import { LOCKED_PICKS } from './locked-picks.js';
import { upcomingDraw, nextDrawDate } from './schedule.js';

const C = {
  top: '#2196f3', bottom: '#1565c0', text: '#ffffff', muted: '#d3e8ff', hi: '#ffe082', good: '#b9f6ca', line: '#64b5f6',
};
// จำนวนเลขที่ bot ส่งเข้ากลุ่มต่อประเภท (ค่าเริ่มต้น — แก้ได้จากหน้า Admin)
export const ALERT_PICKS = (({ last2, last3, front3, first }) => ({ last2, last3, front3, first }))(DEFAULT_SETTINGS.picks);

const thDate = (iso) => new Intl.DateTimeFormat('th-TH', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
  .format(new Date(iso + 'T00:00:00Z'));

// เลขของ bot สำหรับงวด drawDate — ใช้ประวัติก่อนงวดนั้นเท่านั้น และ seed จากวันที่
// จึงคำนวณซ้ำได้เหมือนเดิมเสมอ (ใช้ตรวจผลหลังออกรางวัลได้)
const SAMPLED_FROM = '2026-11-16';
const sameCounts = (a, b) => Object.keys(ALERT_PICKS).every((k) => a[k] === b[k]);

// สุ่มเลขทุกประเภทของงวด drawDate จากประวัติ history (ใช้ทั้งตอนคำนวณสดและตอนล็อกเลขล่วงหน้า)
export function samplePicks(drawDate, history, botId, counts, mode = 'random') {
  const picks = {};
  for (const key of Object.keys(ALERT_PICKS)) {
    picks[key] = pick(botId, history, GAMES[key], counts[key], mode, mulberry32(hashSeed('line', drawDate, key)));
  }
  return picks;
}

// งวดที่กองสลากเลื่อนวัน (เช่น 30 ธ.ค. แทน 2 ม.ค.) ใช้เลขที่ล็อกของงวดตามกำหนดที่ห่างไม่เกิน 3 วัน
function lockedFor(drawDate) {
  if (LOCKED_PICKS.draws[drawDate]) return LOCKED_PICKS.draws[drawDate];
  const t = Date.parse(drawDate + 'T00:00:00Z');
  const near = Object.keys(LOCKED_PICKS.draws).find((d) => Math.abs(Date.parse(d + 'T00:00:00Z') - t) <= 3 * 864e5);
  return near ? LOCKED_PICKS.draws[near] : null;
}

export function botPicksFor(drawDate, draws, settings = DEFAULT_SETTINGS) {
  const history = draws.filter((d) => d.date < drawDate);
  const botId = settings.botId ?? DEFAULT_SETTINGS.botId;
  const counts = { ...ALERT_PICKS, ...(settings.picks ?? {}) };
  // เลขที่ล็อกไว้ล่วงหน้า (scripts/lock-picks.mjs · สุ่มล้วน) ใช้เสมอเมื่อจำนวนเลขตรงกับตอนล็อก
  // กลยุทธ์ในหน้าตั้งค่ามีผลเฉพาะงวดที่ไม่ได้ล็อก
  const locked = lockedFor(drawDate);
  if (locked && sameCounts(counts, LOCKED_PICKS.counts)) {
    return { drawDate, picks: structuredClone(locked), botId: LOCKED_PICKS.botId, history, locked: true };
  }
  // สุ่มถ่วงน้ำหนักตามคะแนนของ bot (seed ตามวันที่งวด): แต่ละงวดได้ชุดใหม่ แต่ถามซ้ำในงวดเดียวกันได้เลขเดิม
  // (โหมด analyze เลือกคะแนนสูงสุดเสมอ คะแนนจากประวัติ 10 ปีแทบไม่เปลี่ยน → เลขซ้ำกันทุกงวด)
  // งวดก่อนหน้านั้นยังใช้โหมดเดิม เพื่อให้ตรวจผลตรงกับเลขที่ส่งไปจริง
  const picks = samplePicks(drawDate, history, botId, counts, drawDate >= SAMPLED_FROM ? 'random' : 'analyze');
  return { drawDate, picks, botId, history };
}

const text = (t, o = {}) => ({ type: 'text', text: t, color: C.text, size: 'sm', wrap: true, ...o });
const row = (label, value, o = {}) => ({
  type: 'box', layout: 'horizontal', margin: 'md',
  contents: [text(label, { color: C.muted, flex: 3 }), text(value, { flex: 5, align: 'end', weight: 'bold', ...o })],
});
const blue = { type: 'linearGradient', angle: '180deg', startColor: C.top, endColor: C.bottom };
// การ์ดพื้นฟ้า: หัวเล็ก "LOTTO-THAI" + บรรทัดรอง + เนื้อหา (ไม่มีปุ่ม/ข้อความท้าย)
const bubble = (subtitle, body, title) => ({
  type: 'bubble',
  body: {
    type: 'box', layout: 'vertical', background: blue, paddingAll: '18px',
    contents: [
      text('LOTTO-THAI', { color: C.hi, size: 'xs', weight: 'bold' }),
      ...(title ? [text(title, { size: 'lg', weight: 'bold', margin: 'sm' })] : []),
      text(subtitle, { color: C.muted, size: 'xs', margin: title ? 'none' : 'sm' }),
      { type: 'separator', margin: 'md', color: C.line },
      ...body,
    ],
  },
});
const flex = (altText, contents) => ({ type: 'flex', altText: altText.slice(0, 400), contents });
// แบนเนอร์สีทองเมื่อถูกรางวัล (ไอคอนถ้วยรางวัลโหลดจากเว็บ จึงต้องมี siteUrl)
const GOLD = { top: '#fff4cc', bottom: '#ffc43d', ink: '#4d3400', sub: '#7a5600' };
const winBanner = (kicker, title, sub, siteUrl) => ({
  type: 'box', layout: 'horizontal', margin: 'lg', paddingAll: '12px', cornerRadius: '14px', spacing: 'md',
  background: { type: 'linearGradient', angle: '135deg', startColor: GOLD.top, endColor: GOLD.bottom },
  contents: [
    ...(siteUrl ? [{ type: 'image', url: `${siteUrl.replace(/\/$/, '')}/line/trophy.png`, size: '60px', aspectRatio: '1:1', flex: 0 }] : []),
    {
      type: 'box', layout: 'vertical', justifyContent: 'center',
      contents: [
        text(kicker, { color: GOLD.sub, size: 'xxs', weight: 'bold' }),
        text(title, { color: GOLD.ink, weight: 'bold', size: 'lg' }),
        text(sub, { color: GOLD.sub, size: 'xxs' }),
      ],
    },
  ],
});

// ข้อความเลขเด็ดก่อนออกรางวัล
export function picksMessage(drawDate, draws, siteUrl, settings = DEFAULT_SETTINGS) {
  const { picks } = botPicksFor(drawDate, draws, settings);
  const body = [
    row('เลขท้าย 2 ตัว', picks.last2.join('  '), { color: C.hi, size: 'md' }),
    row('เลขท้าย 3 ตัว', picks.last3.join('  ')),
    row('เลขหน้า 3 ตัว', picks.front3.join('  ')),
    row('สลาก 6 หลัก', picks.first.join('  ')),
  ];
  const alt = `เลขแนะนำจาก LOTTO-THAI งวด ${thDate(drawDate)}\n2 ตัว: ${picks.last2.join(' ')}\n3 ตัวท้าย: ${picks.last3.join(' ')}\n` +
    `3 ตัวหน้า: ${picks.front3.join(' ')}\n6 หลัก: ${picks.first.join(' ')}`;
  return flex(alt, bubble(`งวด ${thDate(drawDate)}`, body));
}

// คำสั่ง "เลข2ตัว"
export function twoDigitMessage(drawDate, draws, settings = DEFAULT_SETTINGS) {
  const { picks } = botPicksFor(drawDate, draws, settings);
  const body = [row('เลขท้าย 2 ตัว', picks.last2.join('  '), { color: C.hi, size: 'lg' })];
  return flex(`เลขท้าย 2 ตัว งวด ${thDate(drawDate)}: ${picks.last2.join(' ')}`, bubble(`เลขท้าย 2 ตัว · งวด ${thDate(drawDate)}`, body));
}

// คำสั่ง "เลขบน" / "เลขล่าง" — 3 เลขต่องวด
// เลขล่าง = 3 เลขแรกของเลขท้าย 2 ตัวชุดเดียวกับ "เลขเด็ด" · เลขบน = 3 ตัวบน สุ่มเท่ากันทุกเลข (seed ตามวันที่งวด ถามซ้ำได้เลขเดิม)
export function topBottomPicks(kind, drawDate, draws, settings = DEFAULT_SETTINGS) {
  if (kind === 'bottom') return botPicksFor(drawDate, draws, settings).picks.last2.slice(0, 3);
  const rand = mulberry32(hashSeed('line', drawDate, 'top3'));
  const out = new Set();
  while (out.size < 3) out.add(String(Math.floor(rand() * 1000)).padStart(3, '0'));
  return [...out];
}
export function topBottomMessage(kind, drawDate, draws, settings = DEFAULT_SETTINGS) {
  const nums = topBottomPicks(kind, drawDate, draws, settings);
  const label = kind === 'top' ? 'เลขบน · 3 ตัวบน' : 'เลขล่าง · 2 ตัวล่าง';
  const body = [
    text(nums.join('   '), { color: C.hi, size: '3xl', weight: 'bold', align: 'center', margin: 'lg' }),
    text(kind === 'top' ? '3 หลักท้ายของรางวัลที่ 1 · โอกาสถูก 1 ใน 1,000 ต่อเลข' : 'เลขท้าย 2 ตัว · โอกาสถูก 1 ใน 100 ต่อเลข',
      { color: C.muted, size: 'xxs', align: 'center', margin: 'md' }),
  ];
  return flex(`${label} งวด ${thDate(drawDate)}: ${nums.join(' ')}`, bubble(`งวด ${thDate(drawDate)}`, body, label));
}

// คำสั่ง "เลข3ตัว"
export function threeDigitMessage(drawDate, draws, settings = DEFAULT_SETTINGS) {
  const { picks } = botPicksFor(drawDate, draws, settings);
  const body = [
    row('เลขท้าย 3 ตัว', picks.last3.join('  '), { color: C.hi, size: 'md' }),
    row('เลขหน้า 3 ตัว', picks.front3.join('  '), { size: 'md' }),
  ];
  return flex(`เลข 3 ตัว งวด ${thDate(drawDate)}\nท้าย: ${picks.last3.join(' ')}\nหน้า: ${picks.front3.join(' ')}`,
    bubble(`เลข 3 ตัว · งวด ${thDate(drawDate)}`, body));
}

// คำสั่ง "เลขลอยบน" / "เลขลอยล่าง"
export function floatMessage(kind, drawDate, draws, settings = DEFAULT_SETTINGS) {
  const history = draws.filter((d) => d.date < drawDate);
  const f = floatingDigits(history, kind, settings.picks?.float ?? DEFAULT_SETTINGS.picks.float);
  const body = [
    text(f.picks.map((p) => p.digit).join('   '), { color: C.hi, size: '3xl', weight: 'bold', align: 'center', margin: 'md' }),
    text(f.where, { color: C.muted, size: 'xs', align: 'center' }),
    ...f.picks.map((p) => row(`เลข ${p.digit}`, `ออก ${Math.round(p.rate * 100)}% ใน ${f.window} งวดล่าสุด`, { size: 'xs', weight: 'regular' })),
  ];
  return flex(`${f.label} งวด ${thDate(drawDate)}: ${f.picks.map((p) => p.digit).join(' ')}`,
    bubble(`${f.label} · งวด ${thDate(drawDate)}`, body));
}

// วันที่แบบสั้นที่ parseDrawDate อ่านกลับได้ เช่น 2026-10-16 → 16/10/69
const shortDate = (iso) => { const [y, m, d] = iso.split('-'); return `${d}/${m}/${String(Number(y) + 543).slice(2)}`; };
const shortLabel = (iso) => new Intl.DateTimeFormat('th-TH', { day: 'numeric', month: 'short', year: '2-digit', timeZone: 'UTC' })
  .format(new Date(iso + 'T00:00:00Z'));

// ปุ่มเลือกงวดอื่น (Quick Reply) — กดแล้วส่งคำสั่งตรวจรางวัลของงวดนั้นเข้าแชตให้อัตโนมัติ
export function drawQuickReply(draws, tickets, exclude, n = 6) {
  const recent = draws.slice(-(n + 1)).reverse().filter((d) => d.date !== exclude).slice(0, n);
  return {
    items: recent.map((d) => ({
      type: 'action',
      action: { type: 'message', label: `งวด ${shortLabel(d.date)}`.slice(0, 20), text: `ตรวจรางวัล ${tickets.join(' ')} งวด ${shortDate(d.date)}` },
    })),
  };
}

// คำสั่ง "ตรวจรางวัล 011781 [งวด 16/10/69]"
export function ticketCheckMessage(draws, tickets, date = null, siteUrl = '') {
  const r = checkTickets(draws, tickets, date);
  if (r.error) return { type: 'text', text: r.error };
  const lines = r.results.map((x) => ({
    type: 'box', layout: 'vertical', margin: 'md',
    contents: [
      text(x.number, { size: 'xl', weight: 'bold', color: x.amount ? C.hi : C.text }),
      text(x.amount ? `ถูกรางวัล · ${x.prizes.join(' + ')} · ฿${x.amount.toLocaleString('th-TH')}` : 'ไม่ถูกรางวัล',
        { size: 'xs', color: x.amount ? C.good : C.muted }),
    ],
  }));
  const wins = r.results.filter((x) => x.amount).length;
  const body = [
    ...(r.total ? [winBanner('ขอแสดงความยินดี · ถูกรางวัล', `฿${r.total.toLocaleString('th-TH')}`, `ถูกรางวัล ${wins} จาก ${r.results.length} ใบ`, siteUrl)] : []),
    ...lines,
    { type: 'separator', margin: 'lg', color: C.line },
    text(r.total ? `รวมเงินรางวัล ฿${r.total.toLocaleString('th-TH')}` : `ตรวจ ${r.results.length} ใบ ไม่ถูกรางวัล`,
      { margin: 'md', weight: 'bold', color: r.total ? C.good : C.muted }),
    ...(r.partial ? [text('งวดนี้ข้อมูลรางวัลที่ 4–5 ไม่ครบ ตรวจได้เฉพาะรางวัลหลัก', { size: 'xxs', color: C.muted })] : []),
    ...(r.results.some((x) => x.number.length < 6) ? [text('เลข 2 ตัว ตรวจกับเลขท้าย 2 ตัว · เลข 3 ตัว ตรวจกับเลขหน้า/ท้าย 3 ตัว', { size: 'xxs', color: C.muted, margin: 'sm' })] : []),
    text('เลือกงวดอื่นได้จากปุ่มด้านล่าง', { size: 'xxs', color: C.muted, margin: 'sm' }),
  ];
  const alt = `ตรวจรางวัลงวด ${thDate(r.draw.date)}\n` + r.results.map((x) => `${x.number}: ${x.amount ? x.prizes.join('+') : 'ไม่ถูก'}`).join('\n');
  return { ...flex(alt, bubble(`งวด ${thDate(r.draw.date)}`, body, 'ตรวจรางวัล')), quickReply: drawQuickReply(draws, tickets, r.draw.date) };
}

// คำสั่ง "เลขประจำวัน [วันเกิด]" — เลขมงคลตามหลักทักษา + ปุ่มเลือกวันเกิดอื่น
// คำสั่ง "วันที่หวยออก" / "หวยออกวันไหน" — วันออกรางวัลงวดถัดไป + นับถอยหลัง + งวดต่อ ๆ ไป
export function drawDayMessage(draws, today) {
  const next = upcomingDraw(draws.at(-1).date, today);
  const after = [];
  for (let d = next; after.length < 3;) { d = nextDrawDate(d); after.push(d); }
  const days = Math.round((Date.parse(next + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 864e5);
  const countdown = days <= 0 ? 'วันนี้หวยออก' : days === 1 ? 'พรุ่งนี้หวยออก' : `อีก ${days} วัน`;
  const longDate = (iso) => new Intl.DateTimeFormat('th-TH', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(iso + 'T00:00:00Z'));
  const body = [
    text(longDate(next), { color: C.hi, size: 'xl', weight: 'bold', align: 'center', margin: 'lg' }),
    text(countdown, { size: 'md', weight: 'bold', align: 'center', margin: 'sm' }),
    { type: 'separator', margin: 'lg', color: C.line },
    text('งวดต่อ ๆ ไป', { color: C.muted, size: 'xs', margin: 'md' }),
    ...after.map((d) => row(new Intl.DateTimeFormat('th-TH', { day: 'numeric', month: 'short', year: '2-digit', timeZone: 'UTC' }).format(new Date(d + 'T00:00:00Z')),
      new Intl.DateTimeFormat('th-TH', { weekday: 'long', timeZone: 'UTC' }).format(new Date(d + 'T00:00:00Z')), { size: 'sm', weight: 'regular' })),
    text('ตามกำหนดปกติ (วันที่ 1 และ 16 ของเดือน) · กองสลากอาจเลื่อนวันตามประกาศ', { size: 'xxs', color: C.muted, margin: 'md' }),
  ];
  return {
    ...flex(`หวยออกงวดถัดไป ${longDate(next)} (${countdown})`, bubble('งวดถัดไป', body, 'วันหวยออก')),
    quickReply: { items: ['เลขวันหวยออก', 'เลขเด็ด', 'เลขบน', 'เลขล่าง', 'ผลหวย']
      .map((t) => ({ type: 'action', action: { type: 'message', label: t, text: t } })) },
  };
}

// opts.title / opts.subtitle ใช้กับคำสั่ง "เลขวันหวยออก" (เลขมงคลของวันที่ออกรางวัลงวดถัดไป)
export function luckyDayMessage(day, isToday = false, opts = {}) {
  const l = luckyNumbers(day);
  const body = [
    row('เลขประจำวัน', String(l.main), { color: C.hi, size: 'xl' }),
    row('เลขศรี (โชคลาภ)', String(l.sri), { size: 'lg' }),
    row('เลขเดช (อำนาจ)', String(l.dech), { size: 'lg' }),
    { type: 'separator', margin: 'md', color: C.line },
    row('เลข 2 ตัว', l.two.join('  '), { color: C.hi }),
    row('เลข 3 ตัว', l.three.slice(0, 3).join('  ')),
    text(l.three.slice(3).join('  '), { align: 'end', weight: 'bold', margin: 'sm' }), // LINE ไม่รับข้อความว่าง จึงไม่ใช้ row ที่ไม่มีหัวข้อ
    row('ควรเลี่ยง (กาลกิณี)', String(l.kalakini), { color: C.muted, weight: 'regular' }),
    text('ตามหลักทักษา · กดปุ่มด้านล่างเพื่อดูวันเกิดอื่น', { size: 'xxs', color: C.muted, margin: 'md' }),
  ];
  const alt = `${opts.title ? `${opts.title} · ${opts.subtitle}` : `เลขมงคลคนเกิดวัน${day.name}`}\nเลขประจำวัน ${l.main} · ศรี ${l.sri} · เดช ${l.dech}\n2 ตัว: ${l.two.join(' ')}\n3 ตัว: ${l.three.join(' ')}\nกาลกิณี: ${l.kalakini}`;
  return {
    ...flex(alt, bubble(opts.subtitle ?? `${isToday ? 'วันนี้ · ' : ''}คนเกิดวัน${day.name}`, body, opts.title ?? 'เลขมงคลประจำวันเกิด')),
    quickReply: {
      items: DAYS.map((d) => ({ // แสดงครบทุกวันเสมอ (รวมวันที่กำลังแสดงอยู่ เช่น อาทิตย์)
        type: 'action', action: { type: 'message', label: (d.key === 'rahu' ? 'พุธกลางคืน' : d.name.replace(/ \(.*\)/, '')).slice(0, 20), text: `เลขประจำวัน ${d.aliases[0]}` },
      })),
    },
  };
}

// คำสั่ง "เลขเดือนเกิด ต.ค." / "เลขเดือนเกิด 25/10"
export function birthMonthMessage(parsed) {
  const m = monthLucky(parsed);
  const signRows = m.signs.map((sg, i) => row(
    m.splitDay ? (i === 0 ? `เกิดก่อน ${m.splitDay} ${m.monthName}` : `ตั้งแต่ ${m.splitDay} ${m.monthName}`) : 'ราศี',
    `ราศี${sg.name} · ดาว${sg.planet} (${sg.lord})`, { size: 'xs' }));
  const body = [
    row('เลขเด่น', m.main.join('  '), { color: C.hi, size: 'xl' }),
    ...signRows,
    { type: 'separator', margin: 'md', color: C.line },
    row('เลข 2 ตัว', m.two.join('  '), { color: C.hi }),
    text('เลขเดือนเกิด + เลขดาวเจ้าราศี (โหราศาสตร์ไทย)', { size: 'xxs', color: C.muted, margin: 'md' }),
  ];
  const label = m.day ? `${m.day} ${m.monthName}` : m.monthName;
  const alt = `เลขมงคลคนเกิด${m.day ? 'วันที่ ' : 'เดือน'}${label}\nเลขเด่น ${m.main.join(' ')}\n2 ตัว: ${m.two.join(' ')}`;
  return {
    ...flex(alt, bubble(`คนเกิด${m.day ? 'วันที่ ' : 'เดือน'}${label}`, body, 'เลขมงคลตามเดือนเกิด')),
    quickReply: { items: MONTHS.filter((_, i) => i + 1 !== m.month).map((name) => ({ type: 'action', action: { type: 'message', label: name, text: `เลขเดือนเกิด ${name}` } })) },
  };
}

// คำสั่ง "เลขปีเกิด 2530"
export function birthYearMessage(be) {
  const y = yearLucky(be);
  const body = [
    row('ปีนักษัตร', `ปี${y.animal}`, { size: 'md' }),
    row('เลขเด่น', y.main.join('  '), { color: C.hi, size: 'xl' }),
    { type: 'separator', margin: 'md', color: C.line },
    row('เลข 2 ตัว', y.two.join('  '), { color: C.hi }),
    row('เลข 3 ตัว', y.three.join('  ')),
    text(`เลขลำดับนักษัตร (${y.order}) + เลขจากปี พ.ศ. ${y.be} · เกิด ม.ค.–เม.ย. บางตำรานับเป็นปีนักษัตรก่อนหน้า`, { size: 'xxs', color: C.muted, margin: 'md' }),
  ];
  const alt = `เลขมงคลคนเกิดปี พ.ศ. ${y.be} (ปี${y.animal})\nเลขเด่น ${y.main.join(' ')}\n2 ตัว: ${y.two.join(' ')}\n3 ตัว: ${y.three.join(' ')}`;
  return flex(alt, bubble(`พ.ศ. ${y.be} (ค.ศ. ${y.ad})`, body, 'เลขมงคลตามปีเกิด'));
}

// คำสั่ง "ข่าวดัง": ตีเลขจากตัวเลขในหัวข้อข่าวเด่น
export function newsMessage(items, when = '') {
  const r = newsNumbers(items);
  if (!r.news.length) return { type: 'text', text: 'ตอนนี้ข่าวเด่นยังไม่มีตัวเลขให้ตีเลข ลองใหม่อีกสักพักครับ' };
  const cut = (t, n) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
  const body = [
    ...r.news.map((x, i) => ({
      type: 'box', layout: 'vertical', margin: 'md',
      contents: [
        text(`${i + 1}. ${cut(x.title, 70)}`, { size: 'xs' }),
        text(`${x.source ? `${x.source} · ` : ''}เลขในข่าว ${x.numbers.join(', ')}`, { size: 'xxs', color: C.hi, margin: 'xs' }),
      ],
    })),
    { type: 'separator', margin: 'lg', color: C.line },
    row('เลขเด่น', r.main.join('  '), { color: C.hi, size: 'xl' }),
    ...(r.two.length ? [row('เลข 2 ตัว', r.two.join('  '), { color: C.hi })] : []),
    ...(r.three.length ? [row('เลข 3 ตัว', r.three.join('  '))] : []),
    text(`ตีจากตัวเลขในหัวข้อข่าวเด่น ${r.scanned} ข่าว (Google News) · ไม่นับเลขปี`, { size: 'xxs', color: C.muted, margin: 'md' }),
  ];
  const alt = `เลขจากข่าวดัง\nเลขเด่น ${r.main.join(' ')}\n2 ตัว: ${r.two.join(' ')}${r.three.length ? `\n3 ตัว: ${r.three.join(' ')}` : ''}`;
  return flex(alt, bubble(when ? `ข่าวเด่นล่าสุด · ${when}` : 'ข่าวเด่นล่าสุด', body, 'เลขเด็ดจากข่าวดัง'));
}

// คำสั่ง "ทำนายฝัน งู" / "ฝันเห็นงู" — คำทำนาย + เลขที่ bot คำนวณจากตัวอักษรของความฝัน
const dreamQuickReply = (exclude = '') => ({
  items: POPULAR_DREAMS.filter((d) => d !== exclude).slice(0, 12)
    .map((d) => ({ type: 'action', action: { type: 'message', label: d, text: `ทำนายฝัน ${d}` } })),
});
export const DREAM_HELP = {
  type: 'text',
  text: 'พิมพ์ "ทำนายฝัน" ตามด้วยสิ่งที่ฝัน เช่น ทำนายฝัน งู · ฝันเห็นช้าง · ฝันว่าฟันหลุด\nbot จะบอกคำทำนายและคำนวณเลขจากความฝันให้ หรือกดเลือกจากปุ่มด้านล่าง',
  quickReply: dreamQuickReply(),
};

export function dreamMessage(input) {
  const r = interpretDream(input);
  if (!r) return DREAM_HELP;
  const meanings = r.found.length
    ? r.found.map((d) => ({
      type: 'box', layout: 'vertical', margin: 'md',
      contents: [
        text(`ฝันเห็น${d.title}`, { weight: 'bold', color: C.hi }),
        text(d.meaning, { size: 'sm', margin: 'xs' }),
      ],
    }))
    : [text(`ฝันเห็น${r.subject}`, { weight: 'bold', color: C.hi, margin: 'md' }), text('bot ตีเลขจากความฝันนี้ให้แล้ว ดูชุดตัวเลขด้านล่าง', { size: 'sm', margin: 'xs' })];
  const body = [
    ...meanings,
    { type: 'separator', margin: 'lg', color: C.line },
    row('เลขเด่น', r.main.join('  '), { color: C.hi, size: 'xl' }),
    row('เลข 2 ตัว', r.two.join('  '), { color: C.hi }),
    row('เลข 3 ตัว', r.three.join('  ')),
    text(`คำนวณจากค่าตัวอักษร (เลขศาสตร์) ของ "${r.subject}" ผลรวม ${r.total}`, { size: 'xxs', color: C.muted, margin: 'md' }),
  ];
  const alt = `ทำนายฝัน: ${r.subject}\n${r.found.map((d) => `${d.title}: ${d.meaning}`).join('\n') || 'คำนวณเลขจากความฝัน'}\nเลขเด่น ${r.main.join(' ')}\n2 ตัว: ${r.two.join(' ')}\n3 ตัว: ${r.three.join(' ')}`;
  return { ...flex(alt, bubble(`ฝัน: ${r.subject}`, body, 'ทำนายฝัน')), quickReply: dreamQuickReply(r.found[0]?.title) };
}

// คำสั่ง "3ตัวบน", "2ตัวล่าง", "5ตัวบน" ฯลฯ — ความน่าจะเป็น + สถิติจริงย้อนหลัง
const PROB_COMMANDS = { front3: '3ตัวหน้า', last3: '3ตัวท้าย', top3: '3ตัวบน', top2: '2ตัวบน', bottom2: '2ตัวล่าง', top4: '4ตัวบน', top5: '5ตัวบน' };
export function probabilityMessage(kind, draws) {
  const r = probabilityStats(draws, kind);
  const pctText = (x) => `${(x * 100).toLocaleString('th-TH', { maximumFractionDigits: 3 })}%`;
  const body = [
    row('โอกาสถูกต่อตัวเลข', `1 ใน ${r.oneIn.toLocaleString('th-TH')}`, { color: C.hi, size: 'lg' }),
    row('คิดเป็น', pctText(r.chance)),
    row('ตัวเลขที่เป็นไปได้', `${r.space.toLocaleString('th-TH')} ตัวเลข`),
    row(`เคยออกใน ${r.draws} งวด`, `${r.seen.toLocaleString('th-TH')} ตัวเลข`),
    row('ออกล่าสุด', r.latest.join('  ')),
    { type: 'separator', margin: 'lg', color: C.line },
    row('เลขเด่นแต่ละหลัก', r.composite.split('').join(' '), { color: C.hi, size: 'xl' }),
    text(r.places.map((x) => `${x.place} ${x.digit} (${Math.round(x.rate * 100)}%)`).join(' · '), { size: 'xxs', color: C.muted, align: 'end' }),
    r.frequent.length
      ? row('ออกบ่อยที่สุด', r.frequent.map(([n, c]) => `${n}(${c})`).join(' '), { size: 'xs' })
      : row('ออกบ่อยที่สุด', 'ไม่มีตัวเลขที่ออกซ้ำ', { size: 'xs' }),
    text(`ค่าคาดหมายต่อตัวเลข ${r.expected < 0.01 ? 'น้อยกว่า 0.01' : r.expected.toLocaleString('th-TH', { maximumFractionDigits: 2 })} ครั้งใน ${r.draws} งวด · ทุกตัวเลขมีโอกาสเท่ากันทุกงวด สถิติใช้ประกอบการพิจารณาเท่านั้น`, { size: 'xxs', color: C.muted, margin: 'md' }),
  ];
  const alt = `ความน่าจะเป็น ${r.label}\nโอกาสถูก 1 ใน ${r.oneIn.toLocaleString('th-TH')} (${pctText(r.chance)})\nเลขเด่นแต่ละหลัก ${r.composite}\nออกล่าสุด ${r.latest.join(' ')}`;
  return {
    ...flex(alt, bubble(`${r.label} · ${r.note}`, body, 'ความน่าจะเป็น')),
    quickReply: { items: [...Object.entries(PROB_COMMANDS).filter(([k]) => k !== kind).map(([, t]) => t), 'ลอยบน']
      .map((t) => ({ type: 'action', action: { type: 'message', label: t, text: t } })) },
  };
}
export const PROB_COMMAND_KIND = Object.fromEntries(Object.entries(PROB_COMMANDS).map(([k, t]) => [t, k]));

export const BIRTH_HELP = {
  month: { type: 'text', text: 'พิมพ์ "เลขเดือนเกิด" ตามด้วยเดือน เช่น เลขเดือนเกิด ต.ค. หรือ เลขเดือนเกิด 25/10 (ใส่วันที่จะได้ราศีที่แม่นขึ้น)',
    quickReply: { items: MONTHS.map((name) => ({ type: 'action', action: { type: 'message', label: name, text: `เลขเดือนเกิด ${name}` } })).slice(0, 13) } },
  year: { type: 'text', text: 'พิมพ์ "เลขปีเกิด" ตามด้วยปี เช่น เลขปีเกิด 2530 หรือ เลขปีเกิด 1987 หรือ เลขปีเกิด 30' },
};

export const TICKET_HELP = 'พิมพ์ "ตรวจรางวัล" ตามด้วยเลขสลาก 6 หลัก หรือเลข 2–3 ตัว (ครั้งละไม่เกิน 10 เลข)\nเช่น ตรวจรางวัล 011781 123456\nเลข 2–3 ตัว: ตรวจรางวัล 48 171\nเลือกงวด: ตรวจรางวัล 011781 งวด 16/10/69\nหรือพิมพ์เลข 6 หลักอย่างเดียว เช่น 011781';

// สรุปว่าเลขของ bot งวดนั้นถูกอะไรบ้าง
export function scorePicks(d, picks) {
  const hit = {
    last2: picks.last2.filter((n) => n === d.last2),
    last3: picks.last3.filter((n) => d.last3.includes(n)),
    front3: picks.front3.filter((n) => d.front3.includes(n)),
    first: picks.first.map((t) => ({ t, won: checkTicket(t, d) })).filter((x) => x.won.length),
  };
  const money = hit.last2.length * PRIZES.last2.amount + hit.last3.length * PRIZES.last3.amount +
    hit.front3.length * PRIZES.front3.amount + hit.first.reduce((s, x) => s + payout(x.won), 0);
  return { hit, money };
}

// ข้อความผลรางวัลหลังออก พร้อมตรวจเลขของ bot
export function resultMessage(d, draws, siteUrl, settings = DEFAULT_SETTINGS) {
  const { picks } = botPicksFor(d.date, draws, settings);
  const { hit, money } = scorePicks(d, picks);
  const any = money > 0;
  const body = [
    text('รางวัลที่ 1', { color: C.muted, size: 'xs', margin: 'md' }),
    text(d.first, { color: C.hi, size: '3xl', weight: 'bold', align: 'center' }),
    row('เลขหน้า 3 ตัว', d.front3.join('  ')),
    row('เลขท้าย 3 ตัว', d.last3.join('  ')),
    row('เลขท้าย 2 ตัว', d.last2, { color: C.hi, size: 'lg' }),
    { type: 'separator', margin: 'lg', color: C.line },
    any
      ? winBanner('เลขจาก LOTTO-THAI', 'ถูกรางวัล', `รวมเงินรางวัล ฿${money.toLocaleString('th-TH')}`, siteUrl)
      : text('❌ เลขจาก LOTTO-THAI ไม่ถูกรางวัล', { margin: 'lg', weight: 'bold', color: C.muted }),
    text(`เลขที่แนะนำจาก LOTTO-THAI คือเลข ${picks.last2.join(' ')}${hit.last2.length ? ` (ถูก ${hit.last2.join(', ')})` : ''}`, { size: 'xs', color: C.muted }),
  ];
  const alt = `🏆 ผลสลาก ${thDate(d.date)}\nรางวัลที่ 1: ${d.first}\n3 ตัวหน้า: ${d.front3.join(' ')}\n` +
    `3 ตัวท้าย: ${d.last3.join(' ')}\n2 ตัว: ${d.last2}\n${any ? `เลขจาก LOTTO-THAI ถูก ฿${money}` : 'เลขจาก LOTTO-THAI ไม่ถูกรางวัล'}`;
  return flex(alt, bubble(`งวด ${thDate(d.date)}`, body, 'ผลสลากกินแบ่งรัฐบาล'));
}

// ผลทดสอบเลขแบบข้อความสั้น (คำสั่ง "เช็ค 48" ในกลุ่ม)
export function checkText(draws, raw) {
  const r = analyzeNumber(draws, raw);
  if (r.error) return `❓ ${r.error} เช่น "เช็ค 48"`;
  const lines = [`🔎 ทดสอบเลข ${r.number}`];
  for (const g of r.games) {
    const avg = Math.round(g.avgBotPercentile * 100);
    lines.push('', `▸ ${g.label}`);
    lines.push(g.key === 'first'
      ? `โอกาสถูกรางวัลใดก็ได้ 1 ใน ${g.oneIn.toLocaleString('th-TH')} (รางวัลที่ 1 คือ 1 ใน 1,000,000)`
      : `โอกาสออกงวดหน้า ${(g.probability * 100).toFixed(1)}% (1 ใน ${g.oneIn.toLocaleString('th-TH')})`);
    if (g.history) {
      const h = g.history;
      lines.push(`10 ปีออก ${h.count} ครั้ง (คาดหวัง ${h.expected.toFixed(1)})${h.lastSeen ? ` · ล่าสุด ${thDate(h.lastSeen)}` : ''}`);
    }
    lines.push(`คะแนนจาก bot เฉลี่ย ${avg}/100 · สูงสุด ${g.bots[0].name} ${Math.round(g.bots[0].percentile * 100)}`);
    lines.push(`ถ้าซื้อทุกงวด: ${g.buy.profit >= 0 ? '+' : '−'}฿${Math.abs(g.buy.profit).toLocaleString('th-TH')} (ถูก ${g.buy.wins} ครั้ง)`);
  }
  return lines.join('\n');
}

// ปุ่มคำสั่งใต้ข้อความ "คำสั่ง" — ในกลุ่มไม่มี Rich Menu จึงใช้ปุ่มนี้แทน กดแล้วส่งคำสั่งได้ทันที
const HELP_BUTTONS = ['เลขเด็ด', 'เลขบน', 'เลขล่าง', 'ผลหวย', 'ตรวจรางวัล', 'เลข2ตัว', 'เลข3ตัว', 'เลขลอย', 'ทำนายฝัน', 'เลขประจำวัน', 'ข่าวดัง', 'เลขปีเกิด'];
export const helpMessage = () => ({
  type: 'text', text: HELP_TEXT,
  quickReply: { items: HELP_BUTTONS.map((t) => ({ type: 'action', action: { type: 'message', label: t, text: t } })) },
});
export const HELP_TEXT =
  'คำสั่ง LOTTO-THAI\n• "เลขเด็ด" — เลขแนะนำจาก LOTTO-THAI สำหรับงวดถัดไป\n• "เลข2ตัว" — เลขท้าย 2 ตัว\n• "เลข3ตัว" — เลขท้าย 3 ตัว + เลขหน้า 3 ตัว\n' +
  '• "เลขบน" — 3 ตัวบน 3 เลข · "เลขล่าง" — 2 ตัวล่าง 3 เลข\n• "เลขลอย" (หรือ "เลขลอยบน" / "เลขลอยล่าง") — เลขวิ่งหลักเดียว\n• "3ตัวบน" "3ตัวหน้า" "3ตัวท้าย" "2ตัวบน" "2ตัวล่าง" "4ตัวบน" "5ตัวบน" — ความน่าจะเป็นและสถิติ\n• "เลขประจำวัน" หรือ "เลขประจำวัน จันทร์" — เลขมงคลตามวันเกิด · "เลขวันหวยออก" — เลขมงคลของวันออกรางวัล\n• "วันหวยออก" หรือ "หวยออกวันไหน" — วันออกรางวัลงวดถัดไป\n• "เลขเดือนเกิด ต.ค." / "เลขปีเกิด 2530" — เลขมงคลตามเดือน/ปีเกิด\n• "ทำนายฝัน งู" หรือ "ฝันเห็นงู" — คำทำนาย + เลขจากความฝัน\n• "ข่าวดัง" หรือ "เลขดัง" — ตีเลขจากข่าวเด่นล่าสุด\n• "ผลหวย" — ผลงวดล่าสุด\n• "ตรวจรางวัล 011781" หรือ "ตรวจรางวัล 48" — ตรวจว่าถูกรางวัลอะไร (เลือกงวดได้)\n• "เลข 48" หรือ "เช็ค 48" — ตรวจว่าเลขนี้ถูกรางวัลงวดล่าสุดไหม + สถิติของเลข\n• "งวด 01/11/26" หรือ "งวดเดือนธันวา" — เลขหรือผลของงวดนั้น / ทุกงวดในเดือน';
