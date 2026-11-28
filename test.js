// Run: node --test
const test = require('node:test');
const assert = require('node:assert');
const { openDb, createApp, today } = require('./server');

test('barber launch flow', async () => {
  const db = openDb(':memory:');
  const app = createApp(db, 'admin-key').listen(0);
  const base = `http://127.0.0.1:${app.address().port}/api`;
  const call = async (method, path, body, headers = {}) => {
    const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
    return { status: r.status, data: await r.json() };
  };
  const admin = (path, body) => call('POST', path, body, { 'x-admin-key': 'admin-key' });
  const d = today();
  try {
    assert.equal((await call('POST', '/admin/barbers', { email: 'a@x.my', name: 'A', password: 'password1' })).status, 403);
    const a = (await admin('/admin/barbers', { email: 'a@x.my', name: 'Aiman', password: 'password1' })).data.id;
    const b = (await admin('/admin/barbers', { email: 'b@x.my', name: 'Badrul', password: 'password2' })).data.id;
    assert.equal((await admin('/admin/barbers', { email: 'A@x.my', name: 'Dup', password: 'password1' })).status, 409);

    assert.equal((await call('POST', '/login', { email: 'a@x.my', password: 'nope' })).status, 401);
    assert.equal((await call('GET', '/portal')).status, 401);
    const ta = { authorization: 'Bearer ' + (await call('POST', '/login', { email: 'A@x.my', password: 'password1' })).data.token };
    const tb = { authorization: 'Bearer ' + (await call('POST', '/login', { email: 'b@x.my', password: 'password2' })).data.token };

    // One barber per spot per day, first claim wins
    assert.equal((await call('POST', '/spots/claim', { spot: 'c5' }, ta)).status, 200);
    assert.equal((await call('POST', '/spots/claim', { spot: 'c5' }, tb)).status, 409);
    assert.equal((await call('POST', '/spots/claim', { spot: 'a1' }, tb)).status, 200);
    assert.equal((await call('POST', '/spots/claim', { spot: 'zz' }, ta)).status, 404);

    // Availability: off hours block bookings, booked hours can't be toggled
    assert.equal((await call('PUT', '/availability', { hour: 8, open: false }, ta)).status, 200);
    assert.equal((await admin('/admin/bookings', { barberId: a, date: d, hour: 8, service: 'haircut' })).status, 409);
    assert.equal((await call('PUT', '/availability', { hour: 24, open: false }, ta)).status, 400);
    const ids = [];
    for (const hour of [9, 10, 11]) ids.push((await admin('/admin/bookings', { barberId: a, date: d, hour, service: 'haircut' })).data.id);
    ids.push((await admin('/admin/bookings', { barberId: a, date: d, hour: 9, service: 'beard' })).data.id);
    assert.equal((await admin('/admin/bookings', { barberId: a, date: d, hour: 9, service: 'haircut' })).status, 409);
    assert.equal((await call('PUT', '/availability', { hour: 9, open: false }, ta)).status, 409);
    // Can't move spot while holding bookings
    assert.equal((await call('POST', '/spots/claim', { spot: 'a1' }, ta)).status, 409);

    // Cancelled slot can be rebooked
    assert.equal((await admin('/admin/bookings/status', { id: ids[2], status: 'cancelled' })).status, 200);
    assert.equal((await admin('/admin/bookings', { barberId: a, date: d, hour: 11, service: 'haircut' })).status, 200);
    for (const id of ids.slice(0, 2).concat(ids[3])) await admin('/admin/bookings/status', { id, status: 'done' });

    let p = (await call('GET', '/portal', null, ta)).data;
    assert.equal(p.payout, 31); // 2 haircuts at T1 RM13.50 + beard RM4
    assert.equal(p.ordersThisMonth, 3);
    assert.deepEqual(p.tier, { number: 1, haircutRate: 13.5 });
    assert.equal(p.claimedSpot, 'c5');
    assert.equal(p.hours.length, 16);
    assert.equal(p.hours.find((h) => h.hour === 8).status, 'off');
    assert.equal(p.hours.find((h) => h.hour === 9).status, 'booked');
    assert.equal(p.ordersPerDay.at(-1).orders, 4);

    // Instant claim pays now and forfeits this month's allowance
    const c = await call('POST', '/payout/claim', null, ta);
    assert.deepEqual([c.status, c.data.amount], [200, 31]);
    assert.equal((await call('POST', '/payout/claim', null, ta)).status, 409);
    p = (await call('GET', '/portal', null, ta)).data;
    assert.equal(p.payout, 0);
    assert.equal(p.allowance.forfeited, true);

    // Bi-weekly run: nothing left for A
    const run = (await admin('/admin/payouts/run')).data.paid;
    assert.equal(run.find((r) => r.barberId === a).amount, 0);
    await call('POST', '/logout', null, ta);
    assert.equal((await call('GET', '/portal', null, ta)).status, 401);
  } finally { app.close(); }
});

test('tier rate rises after 20 orders and allowance pays once', () => {
  const { payoutRun } = require('./server');
  const db = openDb(':memory:');
  db.prepare(`INSERT INTO barbers (id,email,name,salt,hash) VALUES (1,'t@x','T','s','h')`).run();
  const month = (() => { const d = new Date(Date.parse(today().slice(0, 8) + '01') - 864e5); return d.toISOString().slice(0, 7); })();
  const ins = db.prepare(`INSERT INTO bookings (barber_id,spot_id,date,hour,service,status) VALUES (1,'c5',?,?,'haircut','done')`);
  for (let i = 0; i < 21; i++) ins.run(`${month}-0${1 + Math.floor(i / 16)}`, 8 + (i % 16));
  // 20 x RM13.50 + 1 x RM13.75 + RM25 allowance
  assert.deepEqual(payoutRun(db), [{ barberId: 1, amount: 308.75 }]);
  assert.deepEqual(payoutRun(db), [{ barberId: 1, amount: 0 }]);
});
