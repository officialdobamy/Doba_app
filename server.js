// Doba backend. Zero dependencies: Node 22+ (node:http, node:crypto) and the Supabase REST API.
// Run: ADMIN_KEY=change-me SUPABASE_URL=https://xxxx.supabase.co SUPABASE_SERVICE_KEY=... node server.js
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const SB_URL = process.env.SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_SERVICE_KEY;
const SESSION_DAYS = 30;
// 30-minute slots from 8:00 AM to 11:30 PM, the same as the availability posts in the group
const SLOTS = Array.from({ length: 32 }, (_, i) => `${String(8 + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
const ALLOWANCE_RM = 25, ALLOWANCE_CUTS = 20;       // RM25 on the 30th when 20+ cuts that month
const TIERS = [                                     // rate applies to every cut in the month
  { number: 1, from: 1, to: 20, rate: 13.5 },
  { number: 2, from: 21, to: 30, rate: 13.75 },
  { number: 3, from: 31, to: 40, rate: 14 },
  { number: 4, from: 41, to: 50, rate: 14.25 },
  { number: 5, from: 51, to: null, rate: 14.5 },
];

const today = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10); // Malaysia time
const addDays = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
const slotEnd = (t) => { const [h, m] = t.split(':').map(Number); const e = h * 60 + m + 30; return `${String(Math.floor(e / 60)).padStart(2, '0')}:${String(e % 60).padStart(2, '0')}`; };
const timeOf = (db) => String(db).slice(0, 5);             // "21:30:00" -> "21:30"
const rm = (sen) => Math.round(Number(sen)) / 100;  // database keeps sen, the UI gets RM
const validDate = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(d));
const validSlot = (t) => SLOTS.includes(t);
const hashPw = (pw, salt) => crypto.scryptSync(pw, salt, 32).toString('hex');

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const need = (cond, status, msg) => { if (!cond) throw new HttpError(status, msg); };

// Talks to Supabase. Rules raised inside the database (code P0001) reach the user as their message.
async function sb(method, route, { body, query = {}, prefer } = {}) {
  need(SB_URL && SB_KEY, 500, 'Database not configured');
  const url = new URL(`${SB_URL}/rest/v1/${route}`);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  // New secret keys (sb_secret_...) go in apikey only; legacy JWT keys also go in the bearer header.
  const headers = { apikey: SB_KEY, 'content-type': 'application/json' };
  if (!SB_KEY.startsWith('sb_')) headers.authorization = `Bearer ${SB_KEY}`;
  if (prefer) headers.prefer = prefer;
  const res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (res.ok) return data;
  if (data?.code === 'P0001') throw new HttpError(400, data.message);
  if (data?.code === '23505') throw new HttpError(409, 'Already taken');
  if (data?.code === '23514' || data?.code === '23503') throw new HttpError(400, 'Invalid value');
  console.error('Supabase error', res.status, data);
  throw new HttpError(500, 'Server error');
}
const rpc = (name, args) => sb('POST', `rpc/${name}`, { body: args });

async function portal(id, date) {
  const [p] = await rpc('barber_portal', { p_barber: id });
  const [claim] = await sb('GET', 'spot_claims', { query: { barber_id: `eq.${id}`, date: `eq.${date}`, select: 'spot_id' } });
  const spots = await sb('GET', 'spots', { query: { select: 'id,name', order: 'id' } });
  const taken = await sb('GET', 'spot_claims', { query: { date: `eq.${date}`, select: 'spot_id' } });
  const avail = await sb('GET', 'availability', { query: { barber_id: `eq.${id}`, date: `eq.${date}`, select: 'slot_start,is_free' } });
  const booked = new Set((await sb('GET', 'orders', { query: { barber_id: `eq.${id}`, date: `eq.${date}`, status: 'neq.cancelled', select: 'slot_start' } }))
    .map((o) => timeOf(o.slot_start)));
  const open = new Set(avail.filter((a) => a.is_free).map((a) => timeOf(a.slot_start)));
  const week = await sb('GET', 'orders', { query: { barber_id: `eq.${id}`, and: `(date.gte.${addDays(date, -6)},date.lte.${date})`, status: 'neq.cancelled', select: 'date' } });
  const ordersPerDay = Array.from({ length: 7 }, (_, i) => {
    const d = addDays(date, i - 6);
    return { date: d, orders: week.filter((o) => o.date === d).length };
  });
  const tier = TIERS[p.tier - 1];
  return {
    payout: rm(p.balance_sen),
    tier: { number: tier.number, haircutRate: tier.rate },
    tiers: TIERS,
    ordersThisMonth: p.month_cuts,
    allowance: { amount: ALLOWANCE_RM, needed: Math.max(0, ALLOWANCE_CUTS - p.month_cuts), onTrack: p.allowance_on_track, forfeited: p.allowance_forfeited },
    nextPayout: p.next_payout,
    ordersPerDay,
    spots: spots.map((s) => ({ id: s.id, name: s.name, mine: claim?.spot_id === s.id, taken: taken.some((t) => t.spot_id === s.id) })),
    claimedSpot: claim ? claim.spot_id : null,
    hours: SLOTS.map((t) => ({ time: t, status: booked.has(t) ? 'booked' : open.has(t) ? 'open' : 'off' })),
  };
}

// The UI's static files, read once at startup (no path joins at request time, so no traversal).
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const PUBLIC = path.join(__dirname, 'public');
const files = Object.fromEntries((fs.existsSync(PUBLIC) ? fs.readdirSync(PUBLIC) : [])
  .map((f) => ['/' + f, { body: fs.readFileSync(path.join(PUBLIC, f)), type: TYPES[path.extname(f)] || 'application/octet-stream' }]));
files['/'] = files['/index.html'];
files['/admin'] = files['/admin.html'];

function createApp(adminKey) {
  const fails = new Map(); // in-memory login limit, resets on restart
  const routes = {
    'POST /login': async ({ body, ip }) => {
      const email = String(body.email || '').toLowerCase();
      const key = ip + ' ' + email, now = Date.now();
      const f = fails.get(key);
      need(!f || f.n < 10 || now - f.t > 15 * 60e3, 429, 'Too many tries. Wait 15 minutes and try again');
      const [b] = await sb('GET', 'barbers', { query: { email: `eq.${email}`, select: 'id,name,salt,password_hash' } });
      const ok = !!b?.password_hash && crypto.timingSafeEqual(
        Buffer.from(hashPw(String(body.password || ''), b.salt), 'hex'), Buffer.from(b.password_hash, 'hex'));
      if (!ok) {
        fails.set(key, { n: f && now - f.t <= 15 * 60e3 ? f.n + 1 : 1, t: now });
        throw new HttpError(401, 'Wrong email or password');
      }
      fails.delete(key);
      const token = crypto.randomBytes(24).toString('hex');
      await sb('POST', 'sessions', { body: { token, barber_id: b.id } });
      return { token, name: b.name };
    },
    'POST /logout': async ({ token }) => {
      await sb('DELETE', 'sessions', { query: { token: `eq.${token}` } });
      return { ok: true };
    },
    'GET /portal': ({ me, query }) => portal(me, query.date || today()),
    // Claim any time: pays the whole balance now, but this month's RM25 allowance is forfeited.
    'POST /claim': async ({ me }) => ({ amount: rm(await rpc('claim_now', { p_barber: me })) }),

    // Copies this day's open/off pattern to the next 30 days. Each day uses its claimed spot,
    // or the barber's usual spot if none is claimed. Days with no spot at all are skipped.
    'POST /availability/everyday': async ({ me, body }) => {
      const source = body.date || today();
      need(validDate(source), 400, 'Send a valid date');
      const rows = await sb('GET', 'availability', { query: { barber_id: `eq.${me}`, date: `eq.${source}`, select: 'slot_start,is_free' } });
      need(rows.length, 409, 'Set this day\'s slots first');
      const [barber] = await sb('GET', 'barbers', { query: { id: `eq.${me}`, select: 'spot_id' } });
      const claims = await sb('GET', 'spot_claims', { query: { barber_id: `eq.${me}`,
        and: `(date.gte.${addDays(source, 1)},date.lte.${addDays(source, 30)})`, select: 'date,spot_id' } });
      const claimed = new Map(claims.map((c) => [c.date, c.spot_id]));
      const out = [];
      let days = 0, skipped = 0;
      for (let i = 1; i <= 30; i++) {
        const d = addDays(source, i);
        const spot = claimed.get(d) ?? barber?.spot_id;
        if (!spot) { skipped++; continue; }
        days++;
        for (const r of rows) out.push({ barber_id: me, spot_id: spot, date: d, slot_start: r.slot_start, is_free: r.is_free });
      }
      if (out.length) await sb('POST', 'availability', { query: { on_conflict: 'barber_id,date,slot_start' }, prefer: 'resolution=merge-duplicates', body: out });
      return { days, skipped };
    },

    'POST /spots/claim': async ({ me, body }) => {
      const date = body.date || today();
      need(validDate(date) && date >= today(), 400, 'Pick today or a later date');
      const spot = Number(body.spot);
      const [s] = await sb('GET', 'spots', { query: { id: `eq.${spot}`, select: 'id' } });
      need(s, 404, 'No such spot');
      const [mine] = await sb('GET', 'spot_claims', { query: { barber_id: `eq.${me}`, date: `eq.${date}`, select: 'spot_id' } });
      if (mine && mine.spot_id !== spot) {
        const [live] = await sb('GET', 'orders', { query: { barber_id: `eq.${me}`, date: `eq.${date}`, status: 'eq.confirmed', select: 'id' } });
        need(!live, 409, 'You have bookings at your current spot that day');
      }
      await sb('POST', 'spot_claims', { query: { on_conflict: 'barber_id,date' }, prefer: 'resolution=merge-duplicates',
        body: { barber_id: me, date, spot_id: spot } });
      return { spot, date };
    },
    'POST /spots/release': async ({ me, body }) => {
      const date = body.date || today();
      const [live] = await sb('GET', 'orders', { query: { barber_id: `eq.${me}`, date: `eq.${date}`, status: 'eq.confirmed', select: 'id' } });
      need(!live, 409, 'You have bookings that day');
      await sb('DELETE', 'spot_claims', { query: { barber_id: `eq.${me}`, date: `eq.${date}` } });
      return { ok: true };
    },
    'PUT /availability': async ({ me, body }) => {
      const date = body.date || today();
      need(validDate(date) && validSlot(body.time) && typeof body.open === 'boolean', 400, 'Send date, time (08:00-23:30) and open (true/false)');
      const [claim] = await sb('GET', 'spot_claims', { query: { barber_id: `eq.${me}`, date: `eq.${date}`, select: 'spot_id' } });
      need(claim, 409, 'Claim a spot first');
      const [taken] = await sb('GET', 'orders', { query: { barber_id: `eq.${me}`, date: `eq.${date}`, slot_start: `eq.${body.time}`, status: 'neq.cancelled', select: 'id' } });
      need(!taken, 409, 'That slot is booked');
      await sb('POST', 'availability', { query: { on_conflict: 'barber_id,date,slot_start' }, prefer: 'resolution=merge-duplicates',
        body: { barber_id: me, spot_id: claim.spot_id, date, slot_start: body.time, is_free: body.open } });
      return { time: body.time, open: body.open };
    },

    // Admin: bookings come from the Telegram group, so staff can also enter them here.
    'POST /admin/barbers': async ({ body }) => {
      need(/^\S+@\S+$/.test(body.email || '') && String(body.password || '').length >= 8 && body.name, 400, 'Send email, name and a password of 8+ characters');
      const salt = crypto.randomBytes(16).toString('hex');
      const [b] = await sb('POST', 'barbers', { prefer: 'return=representation', body: {
        email: body.email.toLowerCase(), name: String(body.name), salt, password_hash: hashPw(body.password, salt),
        phone: String(body.phone || ''), bank: String(body.bank || '') } });
      return { id: b.id };
    },
    'GET /admin/barbers': () => sb('GET', 'barbers', { query: { select: 'id,name,email,phone,bank', order: 'name' } }),
    // Set or reset a barber's login email and password (staff only).
    'POST /admin/barbers/login': async ({ body }) => {
      const id = Number(body.barberId);
      need(id > 0 && /^\S+@\S+$/.test(body.email || '') && String(body.password || '').length >= 8, 400, 'Send barberId, email and a password of 8+ characters');
      const salt = crypto.randomBytes(16).toString('hex');
      const [b] = await sb('PATCH', 'barbers', { query: { id: `eq.${id}` }, prefer: 'return=representation',
        body: { email: body.email.toLowerCase(), salt, password_hash: hashPw(body.password, salt) } });
      need(b, 404, 'No such barber');
      return { id: b.id, email: b.email };
    },
    'GET /admin/bookings': async ({ query }) => {
      const rows = await sb('GET', 'orders', { query: { date: `eq.${query.date || today()}`, order: 'slot_start',
        select: 'id,barber_id,date,slot_start,status,customer_name,barbers(name),spots(name)' } });
      return rows.map((o) => ({ id: o.id, barberId: o.barber_id, barber: o.barbers?.name, spot: o.spots?.name,
        date: o.date, time: timeOf(o.slot_start), status: o.status, customerName: o.customer_name, telegramName: o.telegram_name }));
    },
    // Order history for the Google Sheet (staff only). from/to are YYYY-MM-DD, both inclusive.
    'GET /admin/orders': async ({ query }) => {
      const from = query.from || today(), to = query.to || from;
      need(validDate(from) && validDate(to), 400, 'Send from and to as YYYY-MM-DD');
      const rows = await sb('GET', 'orders', { query: { and: `(date.gte.${from},date.lte.${to})`, order: 'date,slot_start',
        select: 'id,date,slot_start,status,customer_name,telegram_name,barbers(name),spots(name)' } });
      return rows.map((o) => ({ id: o.id, date: o.date, time: timeOf(o.slot_start), barber: o.barbers?.name, spot: o.spots?.name,
        customerName: o.customer_name, status: o.status, source: o.telegram_name === 'staff entry' ? 'staff' : 'telegram' }));
    },
    // Sales for the Google Sheet (staff only): one row per completed cut, amounts in sen.
    'GET /admin/sales': async ({ query }) => {
      const from = query.from || today(), to = query.to || from;
      need(validDate(from) && validDate(to), 400, 'Send from and to as YYYY-MM-DD');
      const rows = await sb('GET', 'ledger', { query: { order: 'id',
        select: 'id,month,barber_amount_sen,doba_amount_sen,orders(id,date,slot_start,customer_name,spots(name)),barbers(name)' } });
      return rows.filter((l) => l.orders && l.orders.date >= from && l.orders.date <= to).map((l) => ({
        orderId: l.orders.id, date: l.orders.date, time: timeOf(l.orders.slot_start), barber: l.barbers?.name,
        spot: l.orders.spots?.name, customerName: l.orders.customer_name, month: l.month,
        barberAmountSen: l.barber_amount_sen, dobaAmountSen: l.doba_amount_sen }));
    },
    'GET /admin/spots': () => sb('GET', 'spots', { query: { select: 'id,name', order: 'id' } }),
    'POST /admin/bookings': async ({ body }) => {
      const { barberId, date, time, customerName, customerPhone } = body;
      need(validDate(date) && validSlot(time) && customerName, 400, 'Send barberId, date, time (08:00-23:30), customerName');
      // Past or manual entry: record the booking with the status you choose (complete, no_show, cancelled).
      if (body.status) {
        need(['complete', 'no_show', 'cancelled'].includes(body.status), 400, 'status must be complete, no_show or cancelled');
        const spotId = Number(body.spotId) || (await sb('GET', 'barbers', { query: { id: `eq.${barberId}`, select: 'spot_id' } }))[0]?.spot_id;
        need(spotId, 400, 'Choose a spot');
        const [o] = await sb('POST', 'orders', { prefer: 'return=representation', body: {
          spot_id: spotId, barber_id: Number(barberId), date, slot_start: time, slot_end: slotEnd(time),
          customer_name: String(customerName), customer_phone: customerPhone ? String(customerPhone) : null,
          status: 'confirmed', telegram_name: 'staff entry' } });
        await rpc('set_order_status', { p_order_id: o.id, p_status: body.status });
        return { id: o.id, status: body.status };
      }
      const [claim] = await sb('GET', 'spot_claims', { query: { barber_id: `eq.${barberId}`, date: `eq.${date}`, select: 'spot_id' } });
      need(claim, 409, 'Barber has not claimed a spot that day');
      const result = await rpc('book_order', { p_barber: barberId, p_spot: claim.spot_id, p_date: date,
        p_start: time, p_end: slotEnd(time), p_name: String(customerName), p_phone: customerPhone ? String(customerPhone) : null, p_msg_id: null });
      need(result === 'confirmed', 409, 'That hour is taken or the barber has not marked it free');
      return { result };
    },
    'POST /admin/bookings/status': async ({ body }) => {
      need(['complete', 'no_show', 'cancelled'].includes(body.status), 400, 'status must be complete, no_show or cancelled');
      const result = await rpc('set_order_status', { p_order_id: body.id, p_status: body.status });
      return { id: body.id, status: result };
    },
    'GET /admin/payouts': async ({ query }) => {
      const rows = await sb('GET', 'payouts', { query: { status: `eq.${query.status || 'pending_approval'}`, order: 'id',
        select: 'id,barber_id,amount_sen,allowance_paid_sen,cycle_date,status,barbers(name)' } });
      return rows.map((p) => ({ id: p.id, barberId: p.barber_id, barber: p.barbers?.name, amount: rm(p.amount_sen),
        allowance: rm(p.allowance_paid_sen), cycleDate: p.cycle_date, status: p.status }));
    },
    'POST /admin/payouts/run': async ({ body }) => ({ created: await rpc('run_payout_cycle', { p_run_date: body.date || null }) }),
    'POST /admin/payouts/approve': async ({ body }) => {
      need(['approved', 'paid'].includes(body.status), 400, 'status must be approved or paid');
      const [p] = await sb('PATCH', 'payouts', { query: { id: `eq.${body.id}` }, prefer: 'return=representation', body: { status: body.status } });
      need(p, 404, 'No such payout');
      return { id: p.id, status: p.status };
    },
  };

  return http.createServer(async (req, res) => {
    const headers = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY' };
    const send = (status, data) => { res.writeHead(status, { ...headers, 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(data)); };
    try {
      const url = new URL(req.url, 'http://x');
      if (!url.pathname.startsWith('/api/')) {
        const f = req.method === 'GET' && files[url.pathname];
        if (!f) { res.writeHead(404, headers); return res.end('Not found'); }
        res.writeHead(200, { ...headers, 'content-type': f.type, 'cache-control': 'no-cache' });
        return res.end(f.body);
      }
      url.pathname = url.pathname.slice(4);
      const handler = routes[`${req.method} ${url.pathname}`];
      need(handler, 404, 'Not found');
      let raw = '';
      for await (const chunk of req) { raw += chunk; need(raw.length < 1e5, 413, 'Body too large'); }
      let body = {};
      try { body = raw ? JSON.parse(raw) : {}; } catch { throw new HttpError(400, 'Body must be JSON'); }
      const token = (req.headers.authorization || '').replace(/^Bearer /, '');
      let me = null;
      if (url.pathname.startsWith('/admin/')) {
        const key = String(req.headers['x-admin-key'] || '');
        need(adminKey && key.length === adminKey.length && crypto.timingSafeEqual(Buffer.from(key), Buffer.from(adminKey)), 403, 'Admin only');
      } else if (url.pathname !== '/login') {
        const [s] = await sb('GET', 'sessions', { query: { token: `eq.${token}`, select: 'barber_id,created_at' } });
        need(s && Date.parse(s.created_at) > Date.now() - SESSION_DAYS * 864e5, 401, 'Log in first');
        me = s.barber_id;
      }
      send(200, await handler({ body, me, token, ip: req.socket.remoteAddress, query: Object.fromEntries(url.searchParams) }));
    } catch (e) {
      if (!(e instanceof HttpError)) console.error(e);
      send(e.status || 500, { error: e instanceof HttpError ? e.message : 'Server error' });
    }
  });
}

module.exports = { createApp, TIERS, SLOTS, hashPw, validDate, validSlot, slotEnd };

if (require.main === module) {
  if (!process.env.ADMIN_KEY) console.warn('ADMIN_KEY not set: admin routes are disabled');
  if (!SB_URL || !SB_KEY) console.warn('SUPABASE_URL or SUPABASE_SERVICE_KEY not set: the API cannot reach the database');
  const port = Number(process.env.PORT) || 3000;
  createApp(process.env.ADMIN_KEY).listen(port, () => console.log(`Doba API on :${port}`));
}
