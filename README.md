# Lazarus Fund

Static site for Lazarus Fund at lazarusvp.com, served by GitHub Pages from `main`. No build step: merging to `main` deploys.

## Pages

- `/` — logo on moving marble.
- `/investments/` — plain list of portfolio companies. Not linked from the front page.
- `/comeforth/` — John 11 (KJV), revealed verse by verse as you scroll. Hidden: not linked anywhere, `noindex`.
- `/booktime/` — book a 30 minute coffee with Prat. Hidden: not linked anywhere, `noindex`.
- `/booktime/zoom/` — book a 30 minute Zoom with Prat. A Coffee / Zoom switch links it with `/booktime/`.
- `/booktime/nyc/` — meet Prat in person while he is in New York. `/booktime/irl-nyc/` redirects here.
- `/admin/` — forwards to deals.lazarusvp.com/booking, where the booking pages are edited now.
- `/privacy/` — privacy notice for the booking pages. Google's sign-in screen for the Lazarus Fund app links here.

To add a company, add an `<li>` in `investments/index.html` and its name to the two `description` meta tags.

## Files

- `assets/site.css`, `assets/site.js` — shared by both pages: marble background, WebGL shader, grain, footer, clock.
- `assets/marble.webp` — background texture (has 65% alpha baked in; it sits on `#0b1033`).
- `assets/logo.png`, `assets/wordmark.png` — white logo and wordmark (the wordmark is not used on a page right now).
- `assets/og.jpg` — 1200×630 link preview.
- `CNAME` — lazarusvp.com.

Contact mail to contact@lazarusvp.com (and admin@, prat@) is forwarded to Prat's Gmail by ImprovMX (free plan; MX records at GoDaddy point to mx1/mx2.improvmx.com).

## /booktime

Each page is the same React card (`booktime/app.js`) on the marble, set up by data attributes on its `#booktime` div: `data-api` (its event on the Lazarus booking API), `data-title`, `data-contact`, `data-center` (map center for the place search) and `data-switch` (sister pages shown as a switch, like `Coffee=/booktime/,Zoom=/booktime/zoom/`).

The API is its own project (repo mallick-prat/lazarus-booktime, Vercel project lazarus-booktime) with its own database and Google sign-in. Nothing is shared with Xfund. The pages reach it at `deals.lazarusvp.com/api/booktime/...`, which the deal room passes through to `lazarus-booktime.vercel.app/api/...`. It reads the Google calendars Prat picks at deals.lazarusvp.com/booking for busy times and sends the invites from the one he chooses there. Hours, buffers, notice and default places are edited there too.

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

The booking admin lives in the deal room at deals.lazarusvp.com/booking (repo mallick-prat/lazarus-deals), behind the deal room's sign-in. `/admin/` here only forwards there.

A new booking page still needs a folder here (like `booktime/nyc/`) and an event in the API, so it takes a small PR in each.
