// Doba barber-first backend. Zero dependencies: Node 22+ (node:http, node:sqlite, node:crypto).
// Run: ADMIN_KEY=change-me node server.js   (PORT, DB_PATH optional)
const http = require('node:http');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

const RATES = { beard: 4, wash: 3 };          // fixed commission per service (RM)
const TIERS = [[20, 13.5], [30, 13.75], [40, 14], [49, 14.25], [Infinity, 14.5]]; // [max order #, haircut rate]; capped from the 50th order
const ALLOWANCE = 25, ALLOWANCE_MIN = 20;     // RM25 at 20+ orders in the month
const FIRST_HOUR = 8, LAST_HOUR = 23;         // 1-hour slots, 8 AM to 12 AM
const SESSION_DAYS = 30;

const today = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10); // Malaysia time
const addDays = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
const money = (n) => Math.round(n * 100) / 100;

function openDb(path) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS barbers (id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL, phone TEXT, bank TEXT);
    CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, barber_id INTEGER NOT NULL REFERENCES barbers(id), created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS spots (id TEXT PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS claims (spot_id TEXT NOT NULL REFERENCES spots(id), date TEXT NOT NULL, barber_id INTEGER NOT NULL REFERENCES barbers(id),
      UNIQUE (spot_id, date), UNIQUE (barber_id, date));
    CREATE TABLE IF NOT EXISTS off_hours (barber_id INTEGER NOT NULL, date TEXT NOT NULL, hour INTEGER NOT NULL, PRIMARY KEY (barber_id, date, hour));
    CREATE TABLE IF NOT EXISTS bookings (id INTEGER PRIMARY KEY, barber_id INTEGER NOT NULL REFERENCES barbers(id), spot_id TEXT NOT NULL REFERENCES spots(id),
      date TEXT NOT NULL, hour INTEGER NOT NULL, service TEXT NOT NULL CHECK (service IN ('haircut','beard','wash')),
      status TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked','done','cancelled')), payout_id INTEGER);
    CREATE UNIQUE INDEX IF NOT EXISTS one_live_booking ON bookings (spot_id, date, hour, service) WHERE status != 'cancelled';
    CREATE TABLE IF NOT EXISTS payouts (id INTEGER PRIMARY KEY, barber_id INTEGER NOT NULL, amount REAL NOT NULL, instant INTEGER NOT NULL, created TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS forfeits (barber_id INTEGER NOT NULL, month TEXT NOT NULL, PRIMARY KEY (barber_id, month));
    CREATE TABLE IF NOT EXISTS allowances_paid (barber_id INTEGER NOT NULL, month TEXT NOT NULL, PRIMARY KEY (barber_id, month));
    INSERT OR IGNORE INTO spots VALUES ('c5','C5 Dobi'), ('a1','A1 Dobi');
  `);
  return db;
}

const hashPw = (pw, salt) => crypto.scryptSync(pw, salt, 32).toString('hex');

// Commission for one done booking: haircut rate depends on its order number in that month (every order counts).
function commission(db, b) {
  if (b.service !== 'haircut') return RATES[b.service];
  const n = db.prepare(`SELECT COUNT(*) c FROM bookings WHERE barber_id=? AND status='done' AND substr(date,1,7)=substr(?,1,7)
    AND (date < ? OR (date = ? AND (hour < ? OR (hour = ? AND id <= ?))))`).get(b.barber_id, b.date, b.date, b.date, b.hour, b.hour, b.id).c;
  return TIERS.find(([max]) => n <= max)[1];
}

const unpaid = (db, id) => db.prepare(`SELECT * FROM bookings WHERE barber_id=? AND status='done' AND payout_id IS NULL`).all(id);
const balance = (db, id) => money(unpaid(db, id).reduce((s, b) => s + commission(db, b), 0));
const ordersIn = (db, id, month) => db.prepare(`SELECT COUNT(*) c FROM bookings WHERE barber_id=? AND status='done' AND substr(date,1,7)=?`).get(id, month).c;

function payOut(db, id, instant) {
  const rows = unpaid(db, id);
  const amount = money(rows.reduce((s, b) => s + commission(db, b), 0));
  if (!amount) return 0;
  db.exec('BEGIN');
  try {
    const pid = db.prepare(`INSERT INTO payouts (barber_id, amount, instant, created) VALUES (?,?,?,?)`).run(id, amount, instant ? 1 : 0, new Date().toISOString()).lastInsertRowid;
    const mark = db.prepare(`UPDATE bookings SET payout_id=? WHERE id=?`);
    for (const b of rows) mark.run(pid, b.id);
    if (instant) db.prepare(`INSERT OR IGNORE INTO forfeits VALUES (?,?)`).run(id, today().slice(0, 7));
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return amount;
}

function portal(db, id, date) {
  const month = date.slice(0, 7);
  const orders = ordersIn(db, id, month);
  const tierIdx = TIERS.findIndex(([max]) => orders + 1 <= max);
  const claim = db.prepare(`SELECT spot_id FROM claims WHERE barber_id=? AND date=?`).get(id, date);
  const booked = new Set(db.prepare(`SELECT hour FROM bookings WHERE barber_id=? AND date=? AND status!='cancelled'`).all(id, date).map((r) => r.hour));
  const off = new Set(db.prepare(`SELECT hour FROM off_hours WHERE barber_id=? AND date=?`).all(id, date).map((r) => r.hour));
  const perDay = [];
  for (let i = 6; i >= 0; i--) {
    const d = addDays(date, -i);
    perDay.push({ date: d, orders: db.prepare(`SELECT COUNT(*) c FROM bookings WHERE barber_id=? AND date=? AND status!='cancelled'`).get(id, d).c });
  }
  const forfeited = !!db.prepare(`SELECT 1 FROM forfeits WHERE barber_id=? AND month=?`).get(id, month);
  return {
    payout: balance(db, id),
    tier: { number: tierIdx + 1, haircutRate: TIERS[tierIdx][1] },
    tiers: TIERS.map(([max, rate], i) => ({ number: i + 1, from: i ? TIERS[i - 1][0] + 1 : 1, to: max === Infinity ? null : max, rate })),
    ordersThisMonth: orders,
    allowance: { amount: ALLOWANCE, needed: Math.max(0, ALLOWANCE_MIN - orders), forfeited },
    ordersPerDay: perDay,
    spots: db.prepare(`SELECT s.id, s.name, c.barber_id = ? AS mine, c.barber_id IS NOT NULL AS taken FROM spots s
      LEFT JOIN claims c ON c.spot_id=s.id AND c.date=?`).all(id, date).map((s) => ({ id: s.id, name: s.name, mine: !!s.mine, taken: !!s.taken })),
    claimedSpot: claim ? claim.spot_id : null,
    hours: Array.from({ length: LAST_HOUR - FIRST_HOUR + 1 }, (_, i) => {
      const h = FIRST_HOUR + i;
      return { hour: h, status: booked.has(h) ? 'booked' : off.has(h) ? 'off' : 'open' };
    }),
  };
}

// Regular bi-weekly run: pays every balance, plus last month's RM25 allowance where earned and not forfeited.
function payoutRun(db) {
  const lastMonth = addDays(today().slice(0, 7) + '-01', -1).slice(0, 7);
  return db.prepare(`SELECT id FROM barbers`).all().map(({ id }) => {
    let amount = payOut(db, id, false);
    const earned = ordersIn(db, id, lastMonth) >= ALLOWANCE_MIN;
    const blocked = db.prepare(`SELECT 1 FROM forfeits WHERE barber_id=? AND month=? UNION SELECT 1 FROM allowances_paid WHERE barber_id=? AND month=?`).get(id, lastMonth, id, lastMonth);
    if (earned && !blocked) {
      db.prepare(`INSERT INTO allowances_paid VALUES (?,?)`).run(id, lastMonth);
      db.prepare(`INSERT INTO payouts (barber_id, amount, instant, created) VALUES (?,?,0,?)`).run(id, ALLOWANCE, new Date().toISOString());
      amount = money(amount + ALLOWANCE);
    }
    return { barberId: id, amount };
  });
}

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const need = (cond, status, msg) => { if (!cond) throw new HttpError(status, msg); };
const validDate = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(d));
const validHour = (h) => Number.isInteger(h) && h >= FIRST_HOUR && h <= LAST_HOUR;

// The app's static files, read once at startup (no path joins at request time, so no traversal).
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const PUBLIC = path.join(__dirname, 'public');
const files = Object.fromEntries((fs.existsSync(PUBLIC) ? fs.readdirSync(PUBLIC) : [])
  .map((f) => ['/' + f, { body: fs.readFileSync(path.join(PUBLIC, f)), type: TYPES[path.extname(f)] || 'application/octet-stream' }]));
files['/'] = files['/index.html'];
files['/admin'] = files['/admin.html'];

function createApp(db, adminKey) {
  const fails = new Map(); // shortcut: in-memory login limit, resets on restart; fine for one server
  const routes = {
    'POST /login': ({ body, ip }) => {
      const email = String(body.email || '').toLowerCase();
      const key = ip + ' ' + email, now = Date.now();
      const f = fails.get(key);
      need(!f || f.n < 10 || now - f.t > 15 * 60e3, 429, 'Too many tries. Wait 15 minutes and try again');
      const b = db.prepare(`SELECT * FROM barbers WHERE email=?`).get(email);
      const ok = b && crypto.timingSafeEqual(Buffer.from(hashPw(String(body.password || ''), b.salt), 'hex'), Buffer.from(b.hash, 'hex'));
      if (!ok) fails.set(key, { n: f && now - f.t <= 15 * 60e3 ? f.n + 1 : 1, t: now });
      need(ok, 401, 'Wrong email or password');
      fails.delete(key);
      const token = crypto.randomBytes(24).toString('hex');
      db.prepare(`INSERT INTO sessions VALUES (?,?,?)`).run(token, b.id, now);
      return { token, name: b.name };
    },
    'POST /logout': ({ token }) => { db.prepare(`DELETE FROM sessions WHERE token=?`).run(token); return { ok: true }; },
    'GET /portal': ({ me, query }) => portal(db, me, query.date || today()),
    'POST /payout/claim': ({ me }) => {
      const amount = payOut(db, me, true);
      need(amount > 0, 409, 'Nothing to claim');
      return { amount, allowanceForfeited: today().slice(0, 7) };
    },
    'POST /spots/claim': ({ me, body }) => {
      const date = body.date || today();
      need(validDate(date) && date >= today(), 400, 'Pick today or a later date');
      need(db.prepare(`SELECT 1 FROM spots WHERE id=?`).get(body.spot), 404, 'No such spot');
      const mine = db.prepare(`SELECT spot_id FROM claims WHERE barber_id=? AND date=?`).get(me, date);
      if (mine && mine.spot_id === body.spot) return { spot: body.spot, date };
      if (mine) need(!db.prepare(`SELECT 1 FROM bookings WHERE barber_id=? AND date=? AND spot_id=? AND status='booked'`).get(me, date, mine.spot_id),
        409, 'You have bookings at your current spot that day');
      db.exec('BEGIN');
      try {
        db.prepare(`DELETE FROM claims WHERE barber_id=? AND date=?`).run(me, date);
        db.prepare(`INSERT INTO claims VALUES (?,?,?)`).run(body.spot, date, me); // UNIQUE(spot,date) = first barber wins
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw /UNIQUE/.test(e.message) ? new HttpError(409, 'Another barber already claimed this spot') : e; }
      return { spot: body.spot, date };
    },
    'POST /spots/release': ({ me, body }) => {
      const date = body.date || today();
      need(!db.prepare(`SELECT 1 FROM bookings WHERE barber_id=? AND date=? AND status='booked'`).get(me, date), 409, 'You have bookings that day');
      db.prepare(`DELETE FROM claims WHERE barber_id=? AND date=?`).run(me, date);
      return { ok: true };
    },
    'PUT /availability': ({ me, body }) => {
      const date = body.date || today();
      need(validDate(date) && validHour(body.hour) && typeof body.open === 'boolean', 400, 'Send date, hour (8-23) and open (true/false)');
      need(!db.prepare(`SELECT 1 FROM bookings WHERE barber_id=? AND date=? AND hour=? AND status='booked'`).get(me, date, body.hour), 409, 'That hour is booked');
      db.prepare(body.open ? `DELETE FROM off_hours WHERE barber_id=? AND date=? AND hour=?` : `INSERT OR IGNORE INTO off_hours VALUES (?,?,?)`).run(me, date, body.hour);
      return { hour: body.hour, open: body.open };
    },

    // Admin: bookings still come in through the Telegram group, so Doba staff enter them.
    'POST /admin/barbers': ({ body }) => {
      need(/^\S+@\S+$/.test(body.email || '') && String(body.password || '').length >= 8 && body.name, 400, 'Send email, name and a password of 8+ characters');
      const salt = crypto.randomBytes(16).toString('hex');
      try {
        return { id: db.prepare(`INSERT INTO barbers (email,name,salt,hash,phone,bank) VALUES (?,?,?,?,?,?)`)
          .run(body.email.toLowerCase(), String(body.name), salt, hashPw(body.password, salt), String(body.phone || ''), String(body.bank || '')).lastInsertRowid };
      } catch (e) { throw /UNIQUE/.test(e.message) ? new HttpError(409, 'Email already registered') : e; }
    },
    'GET /admin/barbers': () => db.prepare(`SELECT id, name, email, phone, bank FROM barbers ORDER BY name`).all(),
    'GET /admin/bookings': ({ query }) => db.prepare(`SELECT b.id, b.barber_id barberId, r.name barber, s.name spot, b.date, b.hour, b.service, b.status
      FROM bookings b JOIN barbers r ON r.id=b.barber_id JOIN spots s ON s.id=b.spot_id WHERE b.date=? ORDER BY b.hour, r.name`).all(query.date || today()),
    'POST /admin/bookings': ({ body }) => {
      const { barberId, date, hour, service } = body;
      need(validDate(date) && validHour(hour) && ['haircut', 'beard', 'wash'].includes(service), 400, 'Send barberId, date, hour (8-23), service');
      const claim = db.prepare(`SELECT spot_id FROM claims WHERE barber_id=? AND date=?`).get(barberId, date);
      need(claim, 409, 'Barber has not claimed a spot that day');
      need(!db.prepare(`SELECT 1 FROM off_hours WHERE barber_id=? AND date=? AND hour=?`).get(barberId, date, hour), 409, 'Barber is off that hour');
      try {
        return { id: db.prepare(`INSERT INTO bookings (barber_id,spot_id,date,hour,service) VALUES (?,?,?,?,?)`).run(barberId, claim.spot_id, date, hour, service).lastInsertRowid };
      } catch (e) { throw /UNIQUE/.test(e.message) ? new HttpError(409, 'That service is already booked at that hour') : e; }
    },
    'POST /admin/bookings/status': ({ body }) => {
      need(['done', 'cancelled'].includes(body.status), 400, 'status must be done or cancelled');
      const r = db.prepare(`UPDATE bookings SET status=? WHERE id=? AND status='booked'`).run(body.status, body.id);
      need(r.changes === 1, 409, 'Booking not found or already closed');
      return { id: body.id, status: body.status };
    },
    'POST /admin/payouts/run': () => ({ paid: payoutRun(db) }),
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
        const s = db.prepare(`SELECT barber_id FROM sessions WHERE token=? AND created > ?`).get(token, Date.now() - SESSION_DAYS * 864e5);
        need(s, 401, 'Log in first');
        me = s.barber_id;
      }
      send(200, await handler({ body, me, token, ip: req.socket.remoteAddress, query: Object.fromEntries(url.searchParams) }));
    } catch (e) {
      if (!(e instanceof HttpError)) console.error(e);
      send(e.status || 500, { error: e instanceof HttpError ? e.message : 'Server error' });
    }
  });
}

module.exports = { openDb, createApp, payoutRun, today };

if (require.main === module) {
  if (!process.env.ADMIN_KEY) console.warn('ADMIN_KEY not set: admin routes are disabled');
  const port = Number(process.env.PORT) || 3000;
  createApp(openDb(process.env.DB_PATH || 'doba.db'), process.env.ADMIN_KEY).listen(port, () => console.log(`Doba API on :${port}`));
}
