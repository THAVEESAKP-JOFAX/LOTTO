import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { nextDrawDate, isDrawDay, upcomingDraw, todayInThailand } from '../src/lib/schedule.js';
import { picksMessage, resultMessage, botPicksFor, scorePicks } from '../src/lib/line-messages.js';
import { setSettingsStore } from '../netlify/lib/settings.mjs';
setSettingsStore({ get: async () => null, setJSON: async () => {} });
import { verifySignature } from '../netlify/lib/line.mjs';
import webhook from '../netlify/functions/line-webhook.mjs';
import send from '../netlify/functions/line-send.mjs';

const drawsJson = readFileSync(new URL('../public/data/draws.json', import.meta.url), 'utf8');
const draws = JSON.parse(drawsJson).draws;

test('ปฏิทินออกรางวัล รวมวันเลื่อน', () => {
  assert.equal(nextDrawDate('2026-10-16'), '2026-11-01');
  assert.equal(nextDrawDate('2026-12-16'), '2027-01-02');
  assert.equal(nextDrawDate('2027-01-02'), '2027-01-17');
  assert.equal(nextDrawDate('2027-04-16'), '2027-05-02');
  assert.ok(isDrawDay('2026-11-01'));
  assert.ok(!isDrawDay('2027-01-01'));
  assert.equal(upcomingDraw('2026-10-16', '2026-11-01'), '2026-11-01'); // วันออก ผลยังไม่ออก
  assert.equal(upcomingDraw('2026-11-01', '2026-11-01'), '2026-11-16'); // ผลออกแล้ว
  assert.equal(todayInThailand(new Date('2026-10-31T18:00:00Z')), '2026-11-01');
});

test('เลขของ bot สำหรับ LINE คำนวณซ้ำได้ และไม่ใช้ผลงวดนั้นเอง', () => {
  const last = draws.at(-1);
  const a = botPicksFor(last.date, draws);
  const b = botPicksFor(last.date, draws.slice(0, -1));
  assert.deepEqual(a, b);
  assert.equal(a.picks.last2.length, 5);
  assert.equal(a.picks.first.length, 2);
});

test('scorePicks ตรวจรางวัลถูกต้อง', () => {
  const d = draws.at(-1);
  const { hit, money } = scorePicks(d, { last2: [d.last2, '00'], last3: [d.last3[0]], front3: ['zzz'], first: [d.first] });
  assert.deepEqual(hit.last2, [d.last2]);
  assert.ok(money >= 6_000_000 + 2_000 + 4_000);
});

test('Flex message มีโครงสร้างที่ LINE ต้องการ', () => {
  for (const m of [picksMessage('2026-11-01', draws, 'https://example.netlify.app'), resultMessage(draws.at(-1), draws)]) {
    assert.equal(m.type, 'flex');
    assert.ok(m.altText.length > 0 && m.altText.length <= 400);
    assert.equal(m.contents.type, 'bubble');
    assert.ok(JSON.stringify(m).length < 30_000);
  }
});

test('verifySignature', () => {
  const body = '{"events":[]}';
  const sig = createHmac('sha256', 's3cret').update(body).digest('base64');
  assert.ok(verifySignature(body, sig, 's3cret'));
  assert.ok(!verifySignature(body, sig, 'wrong'));
  assert.ok(!verifySignature(body, undefined, 's3cret'));
});

// --- functions กับ LINE API จำลอง ---
let calls;
const realFetch = globalThis.fetch;
beforeEach(() => {
  calls = [];
  Object.assign(process.env, {
    URL: 'https://site.test', LINE_CHANNEL_ACCESS_TOKEN: 'tok', LINE_CHANNEL_SECRET: 'sec',
    LINE_GROUP_IDS: 'Cgroup1,Cgroup2', ALERT_ADMIN_KEY: 'admin-key',
  });
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url: String(url), body: opts.body && JSON.parse(opts.body), auth: opts.headers?.Authorization });
    if (String(url) === 'https://site.test/data/draws.json') return new Response(drawsJson);
    if (String(url).startsWith('https://api.line.me/')) return new Response('{}');
    return new Response('not found', { status: 404 });
  };
});
afterEach(() => { globalThis.fetch = realFetch; });

const signed = (obj) => {
  const body = JSON.stringify(obj);
  return new Request('https://site.test/api/line/webhook', {
    method: 'POST', body, headers: { 'x-line-signature': createHmac('sha256', 'sec').update(body).digest('base64') },
  });
};

test('webhook: ปฏิเสธลายเซ็นผิด', async () => {
  const res = await webhook(new Request('https://site.test/api/line/webhook', { method: 'POST', body: '{}', headers: { 'x-line-signature': 'bad' } }));
  assert.equal(res.status, 401);
  assert.equal(calls.length, 0);
});

test('webhook: เข้ากลุ่มแล้วตอบ Group ID, คำสั่ง "เลขเด็ด" ตอบ Flex', async () => {
  await webhook(signed({ events: [{ type: 'join', replyToken: 'r1', source: { type: 'group', groupId: 'Cabc' } }] }));
  const r1 = calls.find((c) => c.url.endsWith('/reply'));
  assert.equal(r1.auth, 'Bearer tok');
  assert.match(r1.body.messages[0].text, /Cabc/);
  calls = [];
  await webhook(signed({ events: [{ type: 'message', replyToken: 'r2', source: { type: 'group', groupId: 'Cabc' }, message: { type: 'text', text: 'เลขเด็ด' } }] }));
  const r2 = calls.find((c) => c.url.endsWith('/reply'));
  assert.equal(r2.body.messages[0].type, 'flex');
  calls = [];
  await webhook(signed({ events: [{ type: 'message', replyToken: 'r3', source: { type: 'group', groupId: 'Cabc' }, message: { type: 'text', text: 'คุยเล่นทั่วไป' } }] }));
  assert.ok(!calls.some((c) => c.url.startsWith('https://api.line.me/')));
});

test('line-send: ต้องมีรหัสผู้ดูแล แล้ว push เข้าทุกกลุ่ม', async () => {
  const req = (key, type) => new Request('https://site.test/api/line/send', {
    method: 'POST', body: JSON.stringify({ type }), headers: { 'x-admin-key': key },
  });
  assert.equal((await send(req('wrong', 'test'))).status, 401);
  assert.ok(!calls.some((c) => c.url.startsWith('https://api.line.me/')));
  const res = await send(req('admin-key', 'result'));
  assert.equal(res.status, 200);
  const pushes = calls.filter((c) => c.url.endsWith('/push'));
  assert.deepEqual(pushes.map((p) => p.body.to), ['Cgroup1', 'Cgroup2']);
  assert.equal(pushes[0].body.messages[0].type, 'flex');
});

test('webhook: คำสั่ง "เช็ค 48" ตอบผลทดสอบเลข', async () => {
  await webhook(signed({ events: [{ type: 'message', replyToken: 'r4', source: { type: 'group', groupId: 'Cabc' }, message: { type: 'text', text: 'เช็ค 48' } }] }));
  const r = calls.find((c) => c.url.endsWith('/reply'));
  assert.match(r.body.messages[0].text, /ทดสอบเลข 48/);
});

test('webhook: ถามตามวันที่ "งวด 01/11/26" และพิมพ์วันที่อย่างเดียว', async () => {
  for (const text of ['งวด 01/11/26', '1 พ.ย. 69', `งวด ${draws.at(-1).date.split('-').reverse().join('/')}`]) {
    calls = [];
    await webhook(signed({ events: [{ type: 'message', replyToken: 'r5', source: { type: 'group', groupId: 'Cabc' }, message: { type: 'text', text } }] }));
    const r = calls.find((c) => c.url.endsWith('/reply'));
    assert.ok(r, text);
    assert.ok(r.body.messages.some((m) => m.type === 'flex'), text);
  }
  calls = [];
  await webhook(signed({ events: [{ type: 'message', replyToken: 'r6', source: { type: 'group', groupId: 'Cabc' }, message: { type: 'text', text: 'งวด อะไรก็ไม่รู้' } }] }));
  assert.match(calls.find((c) => c.url.endsWith('/reply')).body.messages[0].text, /อ่านวันที่ไม่ออก/);
});

test('webhook: ตอบ 200 ทันทีและทำงานต่อใน waitUntil (LINE รอได้ราว 2 วินาที)', async () => {
  let pending;
  const res = await webhook(
    signed({ events: [{ type: 'message', replyToken: 'r7', source: { type: 'group', groupId: 'Cabc' }, message: { type: 'text', text: 'เลขเด็ด' } }] }),
    { waitUntil: (p) => { pending = p; } },
  );
  assert.equal(res.status, 200);
  assert.ok(pending, 'ต้องส่งงานต่อให้ waitUntil');
  await pending;
  assert.ok(calls.some((c) => c.url.endsWith('/reply')));
});

test('loadDraws: ยังไม่ถึงงวดถัดไปไม่ดาวน์โหลดจาก GitHub', async () => {
  const { loadDraws } = await import('../netlify/lib/data.mjs');
  const base = draws.filter((d) => d.date <= '2026-10-01'); // งวดล่าสุดคือ 1 ต.ค. 2569
  await loadDraws('https://site.test', new Date('2026-10-05T03:00:00Z'), base);
  assert.ok(!calls.some((c) => c.url.includes('githubusercontent')));
  await loadDraws('https://site.test', new Date('2026-10-16T10:00:00Z'), base);
  assert.ok(calls.some((c) => c.url.includes('githubusercontent')));
});

test('webhook: ทำเครื่องหมาย "อ่านแล้ว" เมื่อ LINE ส่ง markAsReadToken มา', async () => {
  await webhook(signed({ events: [{ type: 'message', replyToken: 'r8', source: { type: 'user', userId: 'U1' }, message: { type: 'text', text: 'สวัสดี', markAsReadToken: 'tok-read' } }] }));
  const read = calls.find((c) => c.url === 'https://api.line.me/v2/bot/chat/markAsRead');
  assert.ok(read);
  assert.deepEqual(read.body, { markAsReadToken: 'tok-read' });
  assert.equal(read.auth, 'Bearer tok');
});

test('การ์ด LINE: พื้นฟ้า ไม่มีปุ่ม/ข้อความท้าย และไม่มีบรรทัดกลยุทธ์', () => {
  const m = picksMessage('2026-11-01', draws, 'https://example.netlify.app');
  const json = JSON.stringify(m);
  assert.equal(m.contents.footer, undefined);
  assert.ok(!json.includes('กลยุทธ์ที่ AI'));
  assert.ok(!json.includes('เลข Bot งวดนี้'));
  assert.ok(!json.includes('ดูบทวิเคราะห์เต็ม'));
  assert.equal(m.contents.body.background.type, 'linearGradient');
});

test('webhook: เลข2ตัว / เลข3ตัว / เลขลอยบน / เลขลอยล่าง / ตรวจรางวัล', async () => {
  const ask = async (text) => {
    calls = [];
    await webhook(signed({ events: [{ type: 'message', replyToken: 'rx', source: { type: 'group', groupId: 'Cabc' }, message: { type: 'text', text } }] }));
    return calls.find((c) => c.url.endsWith('/reply'))?.body.messages;
  };
  assert.match((await ask('เลข 2 ตัว'))[0].altText, /เลขท้าย 2 ตัว/);
  assert.match((await ask('เลข3ตัว'))[0].altText, /เลข 3 ตัว/);
  assert.match((await ask('เลขลอยบน'))[0].altText, /เลขลอยบน/);
  const both = await ask('เลขลอย');
  assert.equal(both.length, 2);
  assert.match(both[0].altText, /เลขลอยบน/);
  assert.match(both[1].altText, /เลขลอยล่าง/);
  assert.match((await ask('ลอยล่าง'))[0].altText, /เลขลอยล่าง/);
  const top = await ask('เลขบน');
  assert.equal(top.length, 1);
  assert.match(top[0].altText, /^เลขบน · 3 ตัวบน .*: \d{3} \d{3} \d{3}$/);
  assert.deepEqual(await ask('เลขบน'), top); // ถามซ้ำได้เลขเดิม
  for (const q of ['วันที่หวยออก', 'วันหวยออก', 'หวยออกวันไหน', 'หวยออกวันที่เท่าไหร่', 'งวดหน้าออกวันไหน', 'หวยงวดหน้าออกเมื่อไหร่']) {
    const r = await ask(q);
    assert.match(r[0].altText, /^หวยออกงวดถัดไป วัน.+ \((?:อีก \d+ วัน|วันนี้หวยออก|พรุ่งนี้หวยออก)\)$/, q);
  }
  for (const q of ['เลขวันที่หวยออก', 'เลขวันหวยออก', 'เลขวันออกหวย']) {
    const r = await ask(q);
    assert.match(r[0].altText, /^เลขมงคลวันหวยออก · งวด .* · วัน/, q);
  }
  const bottom = await ask('เลขล่างครับ');
  assert.equal(bottom.length, 1);
  assert.match(bottom[0].altText, /^เลขล่าง · 2 ตัวล่าง .*: \d{2} \d{2} \d{2}$/);
  const last = draws.at(-1);
  const prev = draws.at(-2);
  const t = await ask(`ตรวจรางวัล ${last.first}`);
  assert.match(t[0].altText, /รางวัลที่ 1/);
  assert.ok(t[0].quickReply.items.length > 0);
  const [y, mo, d] = prev.date.split('-');
  const t2 = await ask(`ตรวจรางวัล ${prev.first} งวด ${d}/${mo}/${Number(y) + 543 - 2500}`);
  assert.match(t2[0].altText, /รางวัลที่ 1/);
  assert.match((await ask('ตรวจรางวัล'))[0].text, /ตามด้วยเลขสลาก 6 หลัก/);
});

test('การ์ด LINE ใช้หัว LOTTO-THAI และข้อความผลใช้ชื่อ LOTTO-THAI', async () => {
  const { resultMessage } = await import('../src/lib/line-messages.js');
  const m = resultMessage(draws.at(-1), draws, 'https://x');
  const texts = JSON.stringify(m.contents);
  assert.match(texts, /"LOTTO-THAI"/);
  assert.match(texts, /เลขจาก LOTTO-THAI (ไม่)?ถูกรางวัล/);
  assert.match(texts, /เลขที่แนะนำจาก LOTTO-THAI คือเลข/);
  assert.doesNotMatch(texts, /LOTTO ANALYTICS|เลขของ Bot/);
});

test('/api/draws: งวดใหม่ที่ออกหลัง deploy ขึ้นหน้าเว็บเองโดยไม่ต้อง deploy', async () => {
  const { default: drawsApi } = await import('../netlify/functions/draws.mjs');
  const base = draws.filter((d) => d.date < '2026-10-16');
  const csv = 'date,first,second,third,fourth,fifth,last2,last3f,last3b,near1\n' +
    '2026-10-16,011781,"040201,487283",,,,48,"392,402","171,255","011780,011782"\n';
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => new Response(String(url).endsWith('/data/draws.json') ? JSON.stringify({ draws: base }) : String(url).endsWith('.csv') ? csv : '', { status: String(url).includes('archive') ? 404 : 200 });
  const realUrl = process.env.URL; process.env.URL = 'https://draws-api.test'; // URL เฉพาะ ไม่ใช้แคชประวัติร่วมกับ test อื่น
  try {
    const res = await drawsApi(new Request('https://draws-api.test/api/draws'));
    const body = await res.json();
    const last = body.draws.at(-1);
    assert.equal(body.draws.length, base.length + 1);
    assert.equal(last.date, '2026-10-16');
    assert.equal(last.first, '011781');
    assert.equal(last.partial, true); // รางวัลที่ 2–5 ยังไม่ครบ
    assert.match(res.headers.get('netlify-cdn-cache-control'), /max-age=600/);
  } finally { globalThis.fetch = realFetch; process.env.URL = realUrl; }
});

test('loadDraws: งวดใหม่เก็บในแคช ไม่ดาวน์โหลดซ้ำทุกครั้ง และอัปเดตงวดที่ข้อมูลยังไม่ครบ', async () => {
  const { loadDraws } = await import('../netlify/lib/data.mjs');
  const mem = new Map();
  setSettingsStore({ get: async (k) => mem.get(k) ?? null, setJSON: async (k, v) => { mem.set(k, JSON.parse(JSON.stringify(v))); } });
  const base = draws.filter((d) => d.date <= '2026-10-16');
  const header = 'date,first,second,third,fourth,fifth,last2,last3f,last3b,near1\n';
  let csv = header + '2026-11-01,123456,"111111",,,,99,"111,222","333,444","123455,123457"\n'; // รางวัลย่อยยังไม่ครบ
  let downloads = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => { if (String(url).endsWith('.csv')) { downloads++; return new Response(csv); } return new Response('', { status: 404 }); };
  try {
    const at = (iso) => new Date(iso);
    let r = await loadDraws('https://cache.test', at('2026-11-01T10:00:00Z'), base);
    assert.equal(r.at(-1).date, '2026-11-01');
    assert.equal(r.at(-1).partial, true);
    assert.equal(downloads, 1);
    r = await loadDraws('https://cache.test', at('2026-11-01T10:05:00Z'), base); // ภายใน 15 นาที → ใช้แคช
    assert.equal(downloads, 1);
    assert.equal(r.at(-1).first, '123456');
    // ข้อมูลครบแล้ว → เมื่อเช็กรอบถัดไปจะแทนที่ของเดิม
    const full = draws.at(-1);
    csv = header + `2026-11-01,123456,"${full.second.join(',')}","${full.third.join(',')}","${full.fourth.join(',')}","${full.fifth.join(',')}",99,"111,222","333,444","123455,123457"\n`;
    r = await loadDraws('https://cache.test', at('2026-11-01T10:30:00Z'), base);
    assert.equal(downloads, 2);
    assert.equal(r.at(-1).partial, undefined);
    // ระหว่างงวด (ยังไม่ใกล้ 16 พ.ย.) → ไม่ดาวน์โหลดเลย แต่ยังมีงวด 1 พ.ย.
    r = await loadDraws('https://cache.test', at('2026-11-06T10:00:00Z'), base);
    assert.equal(downloads, 2);
    assert.equal(r.at(-1).date, '2026-11-01');
  } finally {
    globalThis.fetch = realFetch;
    setSettingsStore({ get: async () => null, setJSON: async () => {} });
  }
});

// รูปแบบข้อมูลจาก API ของกองสลาก (glo.or.th)
const gloResponse = (d, keys = ['first', 'near1', 'second', 'third', 'fourth', 'fifth', 'last3f', 'last3b', 'last2']) => {
  const field = { first: [d.first], near1: d.near, second: d.second, third: d.third, fourth: d.fourth, fifth: d.fifth, last3f: d.front3, last3b: d.last3, last2: [d.last2] };
  const data = Object.fromEntries(keys.map((k) => [k, { price: '0', number: field[k].map((value, i) => ({ round: i + 1, value })) }]));
  return { statusCode: 200, status: true, response: { date: d.date, data } };
};

test('fromGloResult: แปลงผลจาก API ของกองสลากเป็นรูปแบบเดียวกับแหล่งอื่น', async () => {
  const { fromGloResult, checkDraw } = await import('../src/lib/parse.js');
  const full = draws.at(-1);
  const d = fromGloResult(gloResponse(full).response);
  assert.deepEqual(checkDraw(d), []);
  for (const k of ['date', 'first', 'near', 'second', 'third', 'fourth', 'fifth', 'front3', 'last3', 'last2']) assert.deepEqual(d[k], full[k], k);
  assert.equal(fromGloResult({ date: '2026-11-01', data: {} }).first, '');
});

test('loadDraws: ดึงงวดใหม่จาก API ของกองสลากก่อน แม้คลังบน GitHub ยังไม่อัปเดต', async () => {
  const { loadDraws, GLO_LATEST } = await import('../netlify/lib/data.mjs');
  const mem = new Map();
  setSettingsStore({ get: async (k) => mem.get(k) ?? null, setJSON: async (k, v) => { mem.set(k, JSON.parse(JSON.stringify(v))); } });
  const base = draws.filter((d) => d.date <= '2026-10-16');
  const nov1 = { ...draws.at(-1), date: '2026-11-01', first: '423224', near: ['423223', '423225'], front3: ['300', '950'], last3: ['393', '804'], last2: '85' };
  let glo = gloResponse(nov1, ['first', 'near1', 'last3f', 'last3b', 'last2']); // ระหว่างถ่ายทอดสด: รางวัลย่อยยังไม่ครบ
  const seen = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    seen.push({ url: String(url), method: opts.method ?? 'GET' });
    if (String(url) === GLO_LATEST) return new Response(JSON.stringify(glo));
    return new Response('not found', { status: 404 });
  };
  try {
    let r = await loadDraws('https://glo.test', new Date('2026-11-01T08:30:00Z'), base);
    assert.equal(r.at(-1).date, '2026-11-01');
    assert.equal(r.at(-1).first, '423224');
    assert.equal(r.at(-1).last2, '85');
    assert.equal(r.at(-1).source, 'glo-api');
    assert.equal(r.at(-1).partial, true);
    assert.ok(seen.some((c) => c.url === GLO_LATEST && c.method === 'POST'));
    glo = gloResponse(nov1); // ประกาศครบทุกรางวัลแล้ว → รอบถัดไปแทนที่ข้อมูลเดิม
    r = await loadDraws('https://glo.test', new Date('2026-11-01T09:00:00Z'), base);
    assert.equal(r.length, base.length + 1);
    assert.equal(r.at(-1).partial, undefined);
    // API ของกองสลากยังเป็นงวดเก่า → ไม่เพิ่มงวดซ้ำ
    glo = gloResponse(draws.find((d) => d.date === '2026-10-16'));
    r = await loadDraws('https://glo-old.test', new Date('2026-11-01T08:00:00Z'), base);
    assert.equal(r.at(-1).date, '2026-10-16');
  } finally {
    globalThis.fetch = realFetch;
    setSettingsStore({ get: async () => null, setJSON: async () => {} });
  }
});

test('loadDraws: API ของกองสลากล่ม → ใช้คลังบน GitHub แทน', async () => {
  const { loadDraws, GLO_LATEST } = await import('../netlify/lib/data.mjs');
  const base = draws.filter((d) => d.date < '2026-10-16');
  const csv = 'date,first,second,third,fourth,fifth,last2,last3f,last3b,near1\n2026-10-16,011781,,,,,48,"392,402","171,255","011780,011782"\n';
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url) === GLO_LATEST) throw new TypeError('fetch failed');
    return String(url).endsWith('.csv') ? new Response(csv) : new Response('', { status: 404 });
  };
  try {
    const r = await loadDraws('https://glo-down.test', new Date('2026-10-16T10:00:00Z'), base);
    assert.equal(r.at(-1).date, '2026-10-16');
    assert.equal(r.at(-1).source, 'glo');
  } finally { globalThis.fetch = realFetch; }
});

test('เลขของ bot สำหรับ LINE เปลี่ยนไปในแต่ละงวด (ไม่ซ้ำชุดเดิมทุกงวด)', () => {
  const a = botPicksFor('2026-11-01', draws).picks;
  const b = botPicksFor('2026-11-16', draws).picks;
  for (const k of ['last2', 'last3', 'front3', 'first']) assert.notDeepEqual(a[k], b[k], k);
  const overlap = a.last2.filter((n) => b.last2.includes(n)).length;
  assert.ok(overlap < a.last2.length, 'เลขท้าย 2 ตัวไม่ควรซ้ำทั้งชุด');
});

test('เลขที่ล็อกล่วงหน้า: ไม่เปลี่ยนตามผลงวดใหม่ และใช้ชุดเดียวกันทั้งส่ง LINE และตรวจผล', async () => {
  const { LOCKED_PICKS } = await import('../src/lib/locked-picks.js');
  const dates = Object.keys(LOCKED_PICKS.draws);
  assert.ok(dates.length >= 230, 'ควรล็อกไว้ล่วงหน้า 10 ปี'); assert.ok(dates.at(-1) >= '2036-12-01');
  const [first, second] = dates;
  const a = botPicksFor(second, draws);
  assert.equal(a.locked, true);
  assert.deepEqual(a.picks, LOCKED_PICKS.draws[second]);
  // มีผลงวดใหม่เพิ่ม (งวด first ออกแล้ว) → เลขของงวด second ยังเหมือนเดิม
  const withNew = [...draws, { ...draws.at(-1), date: first, first: '999999', last2: '99' }];
  assert.deepEqual(botPicksFor(second, withNew).picks, a.picks);
  // แต่ละงวดได้เลขต่างกัน
  assert.notDeepEqual(LOCKED_PICKS.draws[first].first, LOCKED_PICKS.draws[second].first);
  // งวดที่เลื่อนวัน (ไม่เกิน 3 วัน) ใช้เลขที่ล็อกของงวดตามกำหนด
  const shifted = new Date(Date.parse(second + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10);
  assert.deepEqual(botPicksFor(shifted, draws).picks, a.picks);
  // สุ่มล้วน: ใช้ชุดที่ล็อกแม้เลือกกลยุทธ์อื่นไว้ · เปลี่ยนจำนวนเลข → คำนวณใหม่
  assert.equal(LOCKED_PICKS.botId, 'random');
  assert.equal(botPicksFor(second, draws, { botId: 'hot' }).locked, true);
  assert.equal(botPicksFor(second, draws, { botId: 'hot', picks: { last2: 7 } }).locked, undefined);
});

test('ข้อความคำสั่งไม่แสดง groupid (คำสั่งสำหรับผู้ดูแล ยังใช้ได้)', async () => {
  const { HELP_TEXT } = await import('../src/lib/line-messages.js');
  assert.doesNotMatch(HELP_TEXT, /groupid/);
  assert.match(HELP_TEXT, /งวดเดือนธันวา/);
});

test('เลขประจำวัน: ปุ่มเลือกวันครบ 8 วันเสมอ รวมวันอาทิตย์', async () => {
  const { handleEvent } = await import('../netlify/functions/line-webhook.mjs');
  const ev = (text) => ({ type: 'message', replyToken: 'r', source: { type: 'user', userId: 'U1' }, message: { type: 'text', text } });
  for (const t of ['เลขประจำวัน อาทิตย์', 'อาทิตย์', 'เลขประจำวัน จันทร์']) {
    const [m] = await handleEvent(ev(t), 'https://site.test');
    const labels = m.quickReply.items.map((i) => i.action.label);
    assert.equal(labels.length, 8, t);
    assert.ok(labels.includes('อาทิตย์'), t);
  }
  const [sun] = await handleEvent(ev('เลขประจำวันอาทิตย์'), 'https://site.test');
  assert.match(sun.altText, /คนเกิดวันอาทิตย์\nเลขประจำวัน 1 · ศรี 4 · เดช 3/);
});

test('พิมพ์ "เลข 06" → ตรวจกับงวดล่าสุด + ทดสอบเลข (ไม่ตอบว่าไม่พบคำสั่ง)', async () => {
  const { handleEvent } = await import('../netlify/functions/line-webhook.mjs');
  const ev = (text) => ({ type: 'message', replyToken: 'r', source: { type: 'group', groupId: 'Cabc' }, message: { type: 'text', text } });
  const last = draws.at(-1);
  for (const t of [`เลข ${last.last2}`, `เลข${last.last2}`, `เลข ${last.last2} ออกไหม`, `เลข ${last.last2} ไหม`]) {
    const r = await handleEvent(ev(t), 'https://site.test');
    assert.equal(r.length, 2, t);
    assert.match(r[0].altText, /ตรวจรางวัล|ถูก/, t);
    assert.match(r[1].text, new RegExp(`ทดสอบเลข ${last.last2}`), t);
  }
  const six = await handleEvent(ev(`เลข ${last.first}`), 'https://site.test');
  assert.equal(six.length, 1); assert.match(six[0].altText, /ถูก|ตรวจรางวัล/);
  const bad = await handleEvent(ev('เลข 5'), 'https://site.test');
  assert.match(bad[0].text, /2, 3 หรือ 6 หลัก/);
  // คำสั่งเดิมที่ขึ้นต้นด้วย "เลข" ต้องไม่เปลี่ยน
  assert.match((await handleEvent(ev('เลข2ตัว'), 'https://site.test'))[0].altText, /เลขท้าย 2 ตัว/);
  assert.match((await handleEvent(ev('เลขประจำวัน จันทร์'), 'https://site.test'))[0].altText, /จันทร์/);
});
