# Lazarus Fund

Static site for Lazarus Fund at lazarusvp.com, served by GitHub Pages from `main`. No build step: merging to `main` deploys.

## Pages

- `/` — logo on moving marble.
- `/investments/` — plain list of portfolio companies. Not linked from the front page.
- `/comeforth/` — John 11 (KJV), revealed verse by verse as you scroll. Hidden: not linked anywhere, `noindex`.
- `/booktime/` — book a 30 minute coffee with Prat. Hidden: not linked anywhere, `noindex`.
- `/booktime/zoom/` — book a 30 minute Zoom with Prat. A Coffee / Zoom switch links it with `/booktime/`.
- `/booktime/nyc/` — meet Prat in person while he is in New York. `/booktime/irl-nyc/` redirects here.
- `/admin/` — Prat signs in and edits the Lazarus booking pages. Hidden: not linked anywhere, `noindex`.
- `/privacy/` — privacy notice for the booking pages. Google's sign-in screen for the Lazarus Fund app links here.

To add a company, add an `<li>` in `investments/index.html` and its name to the two `description` meta tags.

## Files

- `assets/site.css`, `assets/site.js` — shared by both pages: marble background, WebGL shader, grain, footer, clock.
- `assets/marble.webp` — background texture (has 65% alpha baked in; it sits on `#0b1033`).
- `assets/logo.png`, `assets/wordmark.png` — white logo and wordmark (the wordmark is not used on a page right now).
- `assets/og.jpg` — 1200×630 link preview.
- `CNAME` — lazarusvp.com.

Contact mail to contact@lazarusvp.com is forwarded by Forward Email (MX/TXT records at GoDaddy).

## /booktime

Each page is the same React card (`booktime/app.js`) on the marble, set up by data attributes on its `#booktime` div: `data-api` (its event on the Lazarus booking API), `data-title`, `data-contact`, `data-center` (map center for the place search) and `data-switch` (sister pages shown as a switch, like `Coffee=/booktime/,Zoom=/booktime/zoom/`).

The API is its own project, `lazarus-booktime.vercel.app` (repo mallick-prat/lazarus-booktime), with its own database and Google sign-in. Nothing is shared with Xfund. It reads the Google Calendar Prat connects in /admin for busy times and sends the invites from it. Hours, buffers, notice and default places are edited in /admin.

Where coffee happens follows Prat's calendar. An event titled `📍 SoHo` (all day or timed) sets the area for that time; put one place per line in its description or location. Without a pin, the default places show. Guests can always suggest somewhere else.

The card's source is `tools/booktime/src/Scheduler.tsx`, a restyled copy of the xfund.com/booktime component. To change it:

```
cd tools/booktime
npm install
npm run check
npm run build    # writes booktime/app.js
```

Commit the rebuilt `booktime/app.js`; Pages serves it as is.

## /admin

Prat signs in with his username and password and edits every Lazarus booking page: on or off, title, lengths, hours per weekday, date range, notice, buffers, start times, default places and the place options. It also connects Google (the account the invites come from, plus any calendars whose busy times should also block the pages), holds the Zoom personal meeting link every Zoom invite carries, and lists upcoming meetings with a Cancel button (Google emails everyone).

The page (`admin/app.js`) talks to `lazarus-booktime.vercel.app/api/admin` (repo mallick-prat/lazarus-booktime). Only a scrypt hash of the password lives there, in the Vercel env var `ADMIN_PASSWORD_HASH`; until it is set the admin answers that it is off. Sign-in returns a 12-hour token kept in sessionStorage, so closing the tab signs out. Failed sign-ins are throttled.

To set or change the password, from `~/lazarus-booktime`:

```
h="$(node scripts/hash-password.mjs)" && printf %s "$h" | vercel env add ADMIN_PASSWORD_HASH --environment production --sensitive --force
```

then redeploy. A new password signs out every open session.

A new booking page still needs a folder here (like `booktime/nyc/`) and an event in the API, so it takes a small PR in each. The admin's source is `tools/booktime/src/admin.tsx`:

```
cd tools/booktime
npm run check
npm run build:admin    # writes admin/app.js
```
