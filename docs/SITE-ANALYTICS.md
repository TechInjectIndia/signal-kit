# Site analytics, AI crawlers and search (unreleased)

For content and lead sites that sell through enquiries, demos and calls rather than a cart: visits, where they came from, what people read and clicked, the forms they started and sent, page speed and errors, plus which AI and search crawlers read each page and the searches that bring people. Everything goes to a collector and a store the host runs, such as a self-hosted SigNoz. No third party receives it.

```
browser (@techinject/browser/site)  ──POST batch──▶  host route (@techinject/server/site collector)
                                                        │  validate, hash visitor, add channel/device/country
edge middleware (crawler recorder) ───────────────────▶ │
search console rows (searchRowsToRecords) ────────────▶ ▼
                                                     sink: OTLP logs → SigNoz (or memory / your own)
```

## 1. Browser

Bundled apps:

```ts
import { createSiteAnalytics, createSiteProvider } from '@techinject/browser/site';

const site = createSiteAnalytics({
  endpoint: '/api/sk',
  site: 'omnisuite',
  consent: { analytics: hasAnalyticsConsent },
});
site.start();
// From the consent banner:
site.setConsent({ analytics: true });
// A lead, with flat properties only:
site.track('generate_lead', { lead_type: 'demo' });
```

Plain HTML, PHP or a site builder:

```html
<script
  defer
  src="/signalkit-site.global.js"
  data-endpoint="/api/sk"
  data-site="omnisuite"
  data-consent="granted"
></script>
```

`signalkit-site.global.js` is built into `@techinject/browser/dist/cdn/` (about 8 KB minified, 4 KB gzip). Serve it from your own domain. `data-consent="granted"` grants analytics consent at load. Use it only where your law and policy allow cookieless measurement without a banner; otherwise leave it out and call `window.signalkitSite.setConsent({ analytics: true })` from the banner.

Captured automatically (each can be turned off under `capture`):

| Hit           | What                                                                                                                              |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `pageview`    | Path (no query), first page: referrer origin, allowlisted UTM and click-id values, screen width, language. `<meta name="sk:404">` |
| `engagement`  | Visible time and deepest scroll (25% steps) for each page, sent when it is left or hidden                                         |
| `interaction` | `cta` (any element with `data-sk="name"`), `outbound`, `download`, `phone`, `email_link`, `form_start`, `form_submit`, `copy`     |
| `web_vital`   | LCP, CLS, INP, FCP, TTFB, once per page load                                                                                      |
| `error`       | Up to 5 per page: message (queries cut, contact details dropped), script host+path:line:column, whether a translator changed page |
| `event`       | `site.track(name, props)`, or any `signals.track()` through `createSiteProvider`                                                  |

Privacy rules, enforced in the browser and again by the collector: nothing is sent before analytics consent; Do Not Track and Global Privacy Control stop everything (`respectDoNotTrack: false` to change); automated browsers are skipped; link targets are host and path only; free text that looks like an email address or phone number is dropped. Cookieless mode stores nothing in the browser. `mode: 'persistent'` keeps a random id in `localStorage` while consent lasts and deletes it on withdrawal.

## 2. Collector

A web-standard handler; mount it on your own route.

```ts
import { createSiteCollector, createOTLPLogSink } from '@techinject/server/site';

const collector = createSiteCollector({
  sites: { omnisuite: { origins: ['https://omnisuite.techinject.in'] } },
  secret: process.env.SITE_ANALYTICS_SECRET!, // 16+ characters, host-owned
  sink: createOTLPLogSink({
    endpoint: process.env.SIGNOZ_OTLP_LOGS_URL!, // e.g. http://signoz-otel-collector:4318/v1/logs
    serviceName: 'omnisuite-site',
    headers: {}, // SigNoz Cloud: { 'signoz-ingestion-key': ... }
  }),
});

// Next.js app/api/sk/route.ts
export const POST = collector.handle;
export const OPTIONS = collector.handle;
// Bun.serve({ routes: { '/api/sk': collector.handle } })
// Vercel function api/sk.ts: export default { fetch: collector.handle }
```

What it does per batch: rejects unknown site keys and foreign origins (403), bodies over 64 KB (413) and invalid batches (400); drops single hits that fail validation and keeps the rest; ignores crawler user agents. It derives the visitor id:

- cookieless: `HMAC(secret, day | site | ip | user agent)`, so one visitor is one id for a day and cannot be joined across days. The IP and user agent are not stored.
- persistent: `HMAC(secret, site | browser id)`, so the stored id never reaches the sink.

It adds `channel`, `source`, `medium`, `campaign` (SignalKit's attribution rules), `device`, `browser`, `os` (coarse families, with `in-app` for Instagram, Facebook, TikTok and similar) and `country` from `x-vercel-ip-country`, `cf-ipcountry` or `cloudfront-viewer-country`. It answers 202 once the sink accepted the records, and 502 when it failed.

## 3. AI and search crawlers

Crawlers do not run JavaScript, so they are recorded where the request arrives. On Vercel (any framework, including static HTML), `middleware.ts` at the project root:

```ts
import { createCrawlerRecorder, createOTLPLogSink } from '@techinject/server/site';

const crawlers = createCrawlerRecorder({
  site: 'omnisuite',
  sink: createOTLPLogSink({
    endpoint: process.env.SIGNOZ_OTLP_LOGS_URL!,
    serviceName: 'omnisuite-site',
  }),
});
export default function middleware(
  request: Request,
  context: { waitUntil(p: Promise<unknown>): void },
) {
  const pending = crawlers.record(request);
  if (pending) context.waitUntil(pending);
}
```

In Bun or Node, call `crawlers.record(request, { status, durationMs })` after the response. Each record has `crawler`, `operator` and `purpose`: `ai_search` (OAI-SearchBot, PerplexityBot, Claude-SearchBot), `ai_user` (ChatGPT-User, Claude-User, Perplexity-User: a person asked an assistant about the page), `ai_training` (GPTBot, ClaudeBot, CCBot), `search` (Googlebot, Bingbot) or `other`. User agents can be spoofed, so `verified` is false unless you checked the operator's published IP ranges and pass `verified: true`.

## 4. Search queries

The existing Search Console and Bing clients feed the same store:

```ts
import { createGoogleSearchConsoleClient } from '@techinject/server/search-console';
import { searchRowsToRecords } from '@techinject/server/site';

const rows = await gsc.queries({ startDate, endDate, dimensions: ['query', 'page', 'date'] });
await sink.write(searchRowsToRecords('omnisuite', rows));
```

Run it daily from a scheduled job. Queries that look like contact details are dropped.

## 5. Reading it in SigNoz

Every record is a log line: body `site.<type>`, attributes `site.*`, resource attributes `service.name` and `site.key`. In the Logs explorer, filter `site.type = pageview` and group by `site.channel`, or build dashboard panels with ClickHouse queries over `signoz_logs.logs_v2`:

| Question                 | Filter and aggregation                                                                          |
| ------------------------ | ----------------------------------------------------------------------------------------------- |
| Visitors a day           | `site.type = pageview`, count distinct `site.visitor` by day                                    |
| Where they come from     | `site.type = pageview`, count by `site.channel`, `site.source`                                  |
| Enquiries                | `site.type = interaction AND site.kind = form_submit`, count by `site.target`                   |
| Landing page to enquiry  | join `pageview` and `form_submit` on `site.visitor` within a day                                |
| Pages AI assistants read | `site.type = crawler AND site.purpose IN (ai_search, ai_user)`, count by `site.path`            |
| Visits AI answers send   | `site.type = pageview AND site.channel = ai_search`, count by `site.source`                     |
| Searches that almost win | `site.type = search_query AND site.position BETWEEN 4 AND 20`, sort by `site.impressions` desc  |
| Slow pages               | `site.type = web_vital AND site.metric = LCP`, p75 of `site.value` by `site.path`               |
| Errors real visitors hit | `site.type = error AND site.page_changed != true AND site.browser != in-app`, by `site.message` |

## Evidence

Unit tests (contracts parser, jsdom browser capture, collector, crawler classification, OTLP log envelope and rejection handling with an injected transport), plus one local Chromium smoke run of the script tag against a Bun collector with a memory sink. No live SigNoz ingestion, Safari or Firefox run, or Vercel middleware run has been recorded yet; see [compatibility](COMPATIBILITY.md).
