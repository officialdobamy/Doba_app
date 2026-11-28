# Doba backend (barber launch)

Zero dependencies. Needs Node 22.5 or newer (uses the built-in `node:sqlite`).

```
ADMIN_KEY=pick-a-long-secret node server.js   # PORT=3000, DB_PATH=doba.db by default
node --test                                   # runs test.js
```

One server runs everything:
- **Barber app:** `/`. Barbers open it on their phone and tap Share > Add to Home Screen (iPhone) or Install app (Android).
- **Staff page:** `/admin`. Enter the ADMIN_KEY, then add barbers, enter Telegram bookings, mark cuts done, and run payouts.
- **API:** everything under `/api/` (tables below).

Logins last 30 days. After 10 wrong passwords for one email, that email is locked for 15 minutes.

## Going live
1. Put this folder in a GitHub repo.
2. Create a service on Railway or Render from that repo. The start command is `node server.js`.
3. Set `ADMIN_KEY` (a long random secret) and `DB_PATH` pointing at a persistent disk or volume (for example `/data/doba.db`). Without a persistent disk, the data is wiped on every deploy.
4. Turn on the host's daily volume backups.
5. The host gives you an https:// link. Send it to your barbers.

## API: barber (send `Authorization: Bearer <token>`)
| Route | Body | What it does |
|---|---|---|
| POST /login | email, password | Returns token and name |
| POST /logout | | Ends the session |
| GET /portal?date=YYYY-MM-DD | | Payout balance, tier and haircut rate, orders this month, RM25 allowance status, orders per day (last 7 days), campus spots, 16 hourly slots (open / off / booked) |
| POST /payout/claim | | "Claim now": pays the balance instantly and forfeits this month's RM25 allowance |
| POST /spots/claim | spot (c5 or a1), date | Claims a campus spot. First barber wins; one spot per barber per day |
| POST /spots/release | date | Gives the spot back (blocked if bookings exist) |
| PUT /availability | date, hour (8-23), open | Turns an hour on or off. Booked hours are locked |

## API: Doba staff (send `x-admin-key: <ADMIN_KEY>`)
Bookings still come in through Telegram, so staff enter them here.
| Route | Body |
|---|---|
| GET /admin/barbers | Lists barbers |
| GET /admin/bookings?date= | Lists a day's bookings |
| POST /admin/barbers | email, name, password (8+) |
| POST /admin/bookings | barberId, date, hour, service (haircut, beard, wash) |
| POST /admin/bookings/status | id, status (done or cancelled) |
| POST /admin/payouts/run | Every two weeks: pays balances plus last month's RM25 allowance (20+ orders, not forfeited) |

## Money rules in code
Haircut commission by order number in the month: 1-20 RM13.50, 21-30 RM13.75, 31-40 RM14.00, 41-49 RM14.25, 50+ RM14.50 (cap). Beard RM4, wash RM3. Every completed order counts toward the tier. Change them at the top of server.js (`TIERS`, `RATES`).
