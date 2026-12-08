# lazarusvp

Static site for lazarusvp.com, served by GitHub Pages from `main`. No build step: merging to `main` deploys.

## Pages

- `/` — logo on moving marble. Scrolling down fades the logo out and reveals John 11 (KJV), verse by verse.
- `/investments/` — the portfolio. Not linked from the front page.

To add a company, copy one `<li>` in `investments/index.html`, bump its `animation-delay` by .35s, and add the name to the two `description` meta tags.

## Files

- `assets/site.css`, `assets/site.js` — shared by both pages: marble background, WebGL shader, grain, footer, clock.
- `assets/marble.webp` — background texture (has 65% alpha baked in; it sits on `#0b1033`).
- `assets/logo.png`, `assets/wordmark.png` — white logo and wordmark.
- `assets/og.jpg` — 1200×630 link preview.
- `CNAME` — lazarusvp.com.

Contact mail to contact@lazarusvp.com is forwarded by Forward Email (MX/TXT records at GoDaddy).
