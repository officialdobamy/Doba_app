// Run: node --test
// Pure rules only. Booking, payout and portal rules live in Supabase and are tested there.
const test = require('node:test');
const assert = require('node:assert');
const { TIERS, hashPw, validDate, validHour } = require('./server');

const tierFor = (cuts) => TIERS.find((t) => cuts >= t.from && (t.to === null || cuts <= t.to));

test('tier boundaries: 20/21, 30/31, 40/41, 50/51', () => {
  assert.equal(tierFor(20).number, 1);
  assert.equal(tierFor(21).number, 2);
  assert.equal(tierFor(30).number, 2);
  assert.equal(tierFor(31).number, 3);
  assert.equal(tierFor(40).number, 3);
  assert.equal(tierFor(41).number, 4);
  assert.equal(tierFor(50).number, 4);
  assert.equal(tierFor(51).number, 5);
});

test('tier rates match the brief', () => {
  assert.deepEqual(TIERS.map((t) => t.rate), [13.5, 13.75, 14, 14.25, 14.5]);
});

test('hour and date checks', () => {
  assert.ok(validHour(8) && validHour(23));
  assert.ok(!validHour(7) && !validHour(24) && !validHour(8.5));
  assert.ok(validDate('2026-12-03'));
  assert.ok(!validDate('03/12/2026'));
});

test('password hash is stable for the same salt and differs otherwise', () => {
  assert.equal(hashPw('password1', 'abc'), hashPw('password1', 'abc'));
  assert.notEqual(hashPw('password1', 'abc'), hashPw('password2', 'abc'));
});
