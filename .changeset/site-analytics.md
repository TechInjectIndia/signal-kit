---
'@techinject/contracts': minor
'@techinject/core': minor
'@techinject/browser': minor
'@techinject/server': minor
---

Site analytics for content and lead sites: `@techinject/browser/site` (and the `signalkit-site.global.js` script tag) captures visits, engagement, calls to action, forms, outbound links, downloads, page speed and errors behind host consent, cookieless by default. `@techinject/server/site` adds a host-mounted collector with a daily keyed visitor id, AI and search crawler records, search console rows as records, and an OTLP log sink for self-hosted SigNoz. New `@techinject/contracts/wire` entry is schema-free for small browser bundles.
