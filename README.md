# Lazarus Fund

Static site for Lazarus Fund at lazarusvp.com, served by GitHub Pages from `main`. No build step: merging to `main` deploys.

## Pages

- `/` — logo on moving marble.
- `/investments/` — plain list of portfolio companies. Not linked from the front page.
- `/comeforth/` — John 11 (KJV), revealed verse by verse as you scroll. Hidden: not linked anywhere, `noindex`.
- `/booktime/` — book a 30 minute coffee with Prat. Hidden: not linked anywhere, `noindex`.

To add a company, add an `<li>` in `investments/index.html` and its name to the two `description` meta tags.

## Files

- `assets/site.css`, `assets/site.js` — shared by both pages: marble background, WebGL shader, grain, footer, clock.
- `assets/marble.webp` — background texture (has 65% alpha baked in; it sits on `#0b1033`).
- `assets/logo.png`, `assets/wordmark.png` — white logo and wordmark (the wordmark is not used on a page right now).
- `assets/og.jpg` — 1200×630 link preview.
- `CNAME` — lazarusvp.com.

Contact mail to contact@lazarusvp.com is forwarded by Forward Email (MX/TXT records at GoDaddy).

## /booktime

The page is a React card (`booktime/app.js`) on the marble. It talks to the Xfund scheduler API at `xfund-pipeline.vercel.app/api/schedule/prat-coffee` (repo mallick-prat/Xfund-Dealroom), which reads Prat's personal Google Calendar for busy times and sends the invites. Hours, buffers, notice and default places are edited at deals.xfund.com/scheduling.

Where coffee happens follows Prat's calendar. An event titled `📍 SoHo` (all day or timed) sets the area for that time; put one place per line in its description or location. Without a pin, the default places show. Guests can always suggest somewhere else.

The card's source is `tools/booktime/src/Scheduler.tsx`, a restyled copy of the xfund.com/booktime component. To change it:

```
cd tools/booktime
npm install
npm run check
npm run build    # writes booktime/app.js
```

Commit the rebuilt `booktime/app.js`; Pages serves it as is.
