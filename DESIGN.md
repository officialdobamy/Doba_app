# Doba UI design

The single reference for how Doba looks and behaves. Values come from the live app (`public/index.html`, `public/admin.html`) and the owner's design rules. When a screen is added or changed, follow this file; when the design changes, update this file in the same pull request.

## 1. Brand

- **Name:** Doba (Doba Enterprise). Home-service barbers, Grab-style flow, original branding (Grab is inspiration only).
- **Logo:** DOBA wordmark, used **white on the brown gradient**. Files: `public/logo.png` (app), `public/icon-192.png`, `public/icon-512.png`, `public/apple-touch-icon.png`.
- **Feel:** compact, Apple-app-like, calm. Brown is the only accent colour.
- **Currency:** RM. Prices shown like `RM 13.50`.

## 2. Colour

| Token | Value | Use |
|---|---|---|
| `--brown` | `#2a1a12` | Primary accent: buttons, active nav, bars, FAB, theme colour |
| Gradient (header) | `linear-gradient(180deg, #4e3024 0%, #2a1a12 100%)` | Home header, portal header, dark promo card (160deg), staff header |
| Gradient (login) | `linear-gradient(180deg, #57372a 0%, #3a2219 55%, #1e130d 100%)` | Full-screen login |
| Gradient (scan button) | `linear-gradient(180deg, #5a382a 0%, #24160f 100%)` | Raised centre nav button |
| Text | `#1c1c1c` | Body text, dark pill and toast background |
| `--muted` | `#6b5d55` | Labels, secondary text |
| `--soft` | `#faf6f3` | Soft boxes, secondary buttons, selected menu row |
| `--line` | `#e6e1dd` | 1px borders |
| Page backdrop | `#ece7e3` (app), `#f4f1ee` (staff) | Behind the 480px app column |
| Surface | `#ffffff` | Cards, nav, sheets, fields |
| Tabs track | `#f3eeea` | Segmented control background |
| On-brown text | `#ead9ce`, `#e3cfc2`, `#d6b8a4`, `#f5ebe4` | Labels and small text on gradients |
| Bars (inactive) | `#c9b3a5`, track `#ebe3dd`, dots `#ddd5cf` | Charts, carousel dots |
| Slot off | bg `#f4f2f0`, text `#6f6863` + strikethrough | Unavailable hour |
| Focus ring | `3px solid #c9a48f`, offset 2px | All focusable controls |
| Error (on dark) | `#ffd9c7` | Login error text |
| Status (staff) | done `#e8f1e6`/`#2f5a2a`, bad `#a3321c` | Tags and messages |

Rules: one accent colour, no gradient text, no glows, no emoji in UI, no rainbow CTAs.

## 3. Typography

- **Font:** Montserrat (Google Fonts, weights 400–900), fallback `system-ui, sans-serif`.
- **Scale** (compact, golden-ratio based 13 → 21):

| Role | Size / weight |
|---|---|
| Hero number (payout) | 30px / 800, letter-spacing -0.01em |
| Promo headline | 20px / 900, line-height 1.1, uppercase style ("FRESH CUT. AT YOUR DOOR.") |
| Section / sheet title | 17px / 800 |
| Button (primary) | 14–15px / 700–800 |
| Body | 13px, line-height 1.5 |
| Labels, search, pills, toast | 12px / 600 |
| Tile labels, small text | 11px / 500–600 |
| Chart labels | 8–10px / 600 |
| Inputs | 16px (stops iOS zoom) |

Minimal copy: no section subtitles or explanatory lines. Buttons start with a verb.

## 4. Spacing, size and radius

- 4-pt grid. Spacing steps **8 / 12 / 16 / 20 / 32**. Screen side gutter 16px.
- App column: `max-width: 480px`, full height (`100dvh`), respects safe areas (`env(safe-area-inset-*)`).
- Touch targets ≥ 44px.

| Element | Size | Radius |
|---|---|---|
| Login field | h 48 | 16 |
| Primary button (login) | h 52 | 16 |
| Sheet button | h 44–46 | 12 |
| Claim button | 240 × 46 | 23 (pill) |
| Search bar | h 34 | 10 |
| Avatar | 34 × 34, 2px white border | round |
| Segmented tabs | h 30 inside 2px track | 8 / 10 |
| Doba Pay card | w 168 | 14 |
| Service tile | 72 × 60, icon + label, no circle/outline | – |
| Promo card | 280 × 173 | 18 |
| Portal stat box | h 116 | 18 |
| Hour slot | 44 × 56 | 12 |
| Bottom nav | h 60 + safe area | – |
| Scan button | 52 × 52, raised 22px | round |
| Floating portal button | h 44 | 22 (pill) |
| Bottom sheet | – | 20 top corners |
| Dropdown menu | w 240 | 14 (rows 10) |

## 5. Elevation

Borders first, then soft brown-tinted shadows (`rgba(42,26,18,…)`):

- Low: `0 1px 3px rgba(42,26,18,.12)` (selected tab)
- Card: `0 13px 32px rgba(42,26,18,.14), 0 2px 6px rgba(42,26,18,.06)`
- Header: `0 13px 32px rgba(42,26,18,.18)`
- Button: `0 10px 24px rgba(42,26,18,.25–.3)`
- Nav: `0 -8px 24px rgba(42,26,18,.06)`
- Toast: `0 8px 24px rgba(0,0,0,.18)`
- Scrim: `rgba(20,12,8,.5)`

## 6. Motion

- **One easing everywhere:** `--ease: cubic-bezier(0.19, 1, 0.22, 1)` (Lenis-like curve).
- Durations: 420ms (colour, press, dots, fade), 680ms (sheet, menu, toast), 1100–1300ms (entrance rise, chart grow/fill).
- Press: `scale(0.97)`.
- Entrance: `rise` (from 21px below, scale .98, fade in), staggered on cards.
- Charts: bars `grow` from bottom, progress `fill` from left.
- Floating portal button bobs 4px (3.4s loop).
- `prefers-reduced-motion: reduce` turns all animation and transitions off.

## 7. Components

- **Header:** brown gradient, search bar (white, 34px) + avatar on Home; centred title, back icon button and payout slider on Portal.
- **Segmented tabs:** Home Visit / Campus.
- **Doba Pay card:** compact white card on the left, grey "Doba Pay" label, bold balance, filled brown wallet icon, no Top-up button.
- **Service tiles:** 4-column grid, icon + label only.
- **Promo slider:** floating cards (shadow, no border), horizontal scroll-snap, dots below (active dot stretches to 18px, brown). One dark gradient card.
- **Pill button:** dark `#1c1c1c`, h 32, inside promo cards.
- **Floating "Barber portal" button:** brown pill, bottom-right above the nav.
- **Bottom nav:** icon-only, 5 items (Home, Discover, Scan, Activity, Inbox), centre Scan raised with gradient. Active icon brown, others `#7a7a7a`.
- **Bottom sheet:** white, rounded top, title 17/800, main action brown, secondary soft.
- **Toast:** dark pill above the nav, 12px/600. Used for "Upcoming feature".
- **Dropdown menu:** white floating list (spot picker), selected row soft + bold.
- **Hour slots:** horizontal scroll; states: open (white, `#c9b3a5` border), off (grey, struck through), booked (solid brown, white text). Legend below.
- **Stat boxes (Portal):** soft background, 2×2 grid: tier progress bars, cuts this month, orders per day bars (today in brown).

## 8. Screens and flow (launch: barbers only)

```
Login ──▶ Home ──(floating "Barber portal")──▶ Barber portal
                                          ◀── back arrow
Everything else ──▶ "Upcoming feature" toast
```

1. **Login:** full-screen login gradient, white logo, white rounded fields, white primary button with brown text, underlined text links.
2. **Home:** brown header (search + avatar), Home Visit / Campus tabs, Doba Pay card, service tiles (no Perm; Beard Trim instead), promo slider, floating Barber portal button, bottom nav.
3. **Barber portal:** brown header with avatar, swipeable "Your payout RM …" / per-cut rate, "Claim now" link, stat grid, "Claim spot" button with spot dropdown (e.g. C5 Dobi, A1 Dobi), today's 1-hour slots 8 AM to 12 AM.
4. **Staff page (`/admin`):** desktop-friendly, same tokens; brown header with logo + "Staff", white sections (radius 16), 44px inputs and buttons (radius 12), tables with muted headers and status tags.

Not yet built (designed in the prototype): Account (from avatar), customer booking, e-wallet, other universities ("Doba isn't at X yet" + Notify me).

## 9. Installable web app

- `manifest.webmanifest`: name/short name "Doba", `display: standalone`, background and theme `#2a1a12`.
- iOS: `apple-mobile-web-app-capable`, status bar `black-translucent`, title "Doba".

## 10. Checklist for new screens

- [ ] Uses only the tokens above (brown accent, Montserrat, brown-tinted shadows).
- [ ] 16px gutter, spacing from 8/12/16/20/32, targets ≥ 44px.
- [ ] Motion uses `--ease` and is off under reduced motion.
- [ ] Visible focus ring.
- [ ] Minimal, verb-first copy; RM prices.
- [ ] Unbuilt actions show the "Upcoming feature" toast.
