/**
 * Site analytics collector, AI crawler records and sinks.
 *
 * `createSiteCollector` is a web-standard `(Request) => Promise<Response>` handler for a host's
 * own route (Next.js route handler, Bun.serve, a Vercel or Cloudflare function). It validates a
 * batch from `@techinject/browser/site`, derives a cookieless daily visitor id from a host-owned
 * secret (the IP address is hashed and never stored), adds the visit source, device and country,
 * and writes flat records to a sink: OTLP logs (SigNoz, Grafana, any OpenTelemetry collector),
 * or the host's own store.
 */
import {
  containsContactPii,
  parseSiteBatch,
  SITE_MAX_BODY_BYTES,
  type SiteHit,
  type SiteMode,
} from '@techinject/contracts';
import { parseAttribution, safeRoute } from '@techinject/core';
import type { SearchQueryRow } from './search-console.js';

export type SiteRecordValue = string | number | boolean;
/** One flat, privacy-reviewed row. `type` is the hit type, or `crawler` / `search_query`. */
export type SiteRecord = {
  type: SiteHit['t'] | 'crawler' | 'search_query';
  site: string;
  timestamp: number;
  attributes: Record<string, SiteRecordValue>;
};
export interface SiteSink {
  write(records: SiteRecord[]): Promise<void> | void;
  flush?(): Promise<void>;
}

export type SiteCollectorOptions = {
  /** Site keys this collector accepts, with the origins allowed to send for each. */
  sites: Record<string, { origins?: string[] }>;
  sink: SiteSink;
  /** Host-owned secret for the daily visitor id. Rotate freely; ids are per day anyway. */
  secret: string;
  /** Headers that carry the visitor's country code, first match wins. */
  countryHeaders?: string[];
  /** Headers that carry the client IP, first match wins. Default x-forwarded-for, x-real-ip. */
  ipHeaders?: string[];
  /** Skip requests whose user agent is a known crawler. Default true. */
  dropCrawlers?: boolean;
  onDiagnostic?: (reason: 'rejected' | 'dropped_hits' | 'sink_error', detail?: string) => void;
  /** Injected clock for tests. */
  now?: () => number;
};

const encoder = new TextEncoder();
async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
}

/** Coarse device, browser and OS families from a user agent; the user agent itself is not kept. */
export function describeUserAgent(ua: string): { device: string; browser: string; os: string } {
  const s = ua.toLowerCase();
  const device = /ipad|tablet|kindle|silk|(android(?!.*mobile))/.test(s)
    ? 'tablet'
    : /mobi|iphone|ipod|android|blackberry|opera mini|iemobile/.test(s)
      ? 'mobile'
      : 'desktop';
  const inApp = /fban|fbav|instagram|line\/|linkedinapp|snapchat|twitter|tiktok|musical_ly/.test(s);
  const browser = inApp
    ? 'in-app'
    : /edg\//.test(s)
      ? 'edge'
      : /opr\/|opera/.test(s)
        ? 'opera'
        : /samsungbrowser/.test(s)
          ? 'samsung'
          : /firefox|fxios/.test(s)
            ? 'firefox'
            : /chrome|crios|chromium/.test(s)
              ? 'chrome'
              : /safari/.test(s)
                ? 'safari'
                : 'other';
  const os = /windows/.test(s)
    ? 'windows'
    : /iphone|ipad|ipod|ios/.test(s)
      ? 'ios'
      : /android/.test(s)
        ? 'android'
        : /mac os|macintosh/.test(s)
          ? 'macos'
          : /linux|x11|cros/.test(s)
            ? 'linux'
            : 'other';
  return { device, browser, os };
}

function header(request: Request, names: string[]): string | undefined {
  for (const name of names) {
    const value = request.headers.get(name)?.split(',')[0]?.trim();
    if (value) return value;
  }
  return undefined;
}
function cors(origin: string | null, allowed: boolean): Record<string, string> {
  return allowed && origin
    ? {
        'access-control-allow-origin': origin,
        'access-control-allow-methods': 'POST, OPTIONS',
        'access-control-allow-headers': 'content-type',
        'access-control-max-age': '86400',
        vary: 'origin',
      }
    : {};
}

export function createSiteCollector(options: SiteCollectorOptions) {
  if (!options.secret || options.secret.length < 16)
    throw new Error('Site collector secret must be at least 16 characters');
  const now = options.now ?? Date.now;
  const diagnostic = (reason: 'rejected' | 'dropped_hits' | 'sink_error', detail?: string) => {
    try {
      options.onDiagnostic?.(reason, detail);
    } catch {
      /* isolated */
    }
  };
  const originAllowed = (site: string, origin: string | null) => {
    const config = options.sites[site];
    if (!config) return false;
    if (!config.origins?.length) return true;
    return origin !== null && config.origins.includes(origin);
  };
  const anyOriginAllowed = (origin: string | null) =>
    Object.keys(options.sites).some((site) => originAllowed(site, origin));

  async function handle(request: Request): Promise<Response> {
    const origin = request.headers.get('origin');
    if (request.method === 'OPTIONS')
      return new Response(null, { status: 204, headers: cors(origin, anyOriginAllowed(origin)) });
    if (request.method !== 'POST') return new Response(null, { status: 405 });
    const ua = request.headers.get('user-agent') ?? '';
    if (options.dropCrawlers !== false && classifyCrawler(ua))
      return new Response(null, { status: 204 });
    const length = Number(request.headers.get('content-length') ?? 0);
    if (length > SITE_MAX_BODY_BYTES) {
      diagnostic('rejected', 'too_large');
      return new Response(null, { status: 413 });
    }
    let body: string;
    try {
      body = await request.text();
    } catch {
      return new Response(null, { status: 400 });
    }
    const parsed = parseSiteBatch(body);
    if (!parsed.ok) {
      diagnostic('rejected', parsed.reason);
      return new Response(null, { status: parsed.reason === 'too_large' ? 413 : 400 });
    }
    const { batch } = parsed;
    if (!originAllowed(batch.site, origin)) {
      diagnostic('rejected', 'site_or_origin');
      return new Response(null, { status: 403 });
    }
    if (parsed.dropped) diagnostic('dropped_hits', String(parsed.dropped));
    const received = now();
    const day = new Date(received).toISOString().slice(0, 10);
    const ip = header(request, options.ipHeaders ?? ['x-forwarded-for', 'x-real-ip']) ?? '';
    const visitor =
      batch.mode === 'persistent' && batch.vid
        ? `p_${(await hmacHex(options.secret, `${batch.site}|vid|${batch.vid}`)).slice(0, 32)}`
        : `d_${(await hmacHex(options.secret, `${day}|${batch.site}|${ip}|${ua}`)).slice(0, 32)}`;
    const country = header(
      request,
      options.countryHeaders ?? [
        'x-vercel-ip-country',
        'cf-ipcountry',
        'cloudfront-viewer-country',
      ],
    );
    const agent = describeUserAgent(ua);
    const records = batch.hits.map((hit) =>
      toRecord(batch.site, batch.mode, visitor, hit, received, {
        ...agent,
        ...(country && /^[A-Z]{2}$/i.test(country) ? { country: country.toUpperCase() } : {}),
      }),
    );
    try {
      await options.sink.write(records);
    } catch {
      diagnostic('sink_error');
      return new Response(null, { status: 502, headers: cors(origin, true) });
    }
    return new Response(null, { status: 202, headers: cors(origin, true) });
  }
  return { handle };
}

function toRecord(
  site: string,
  mode: SiteMode,
  visitor: string,
  hit: SiteHit,
  received: number,
  context: Record<string, string>,
): SiteRecord {
  // Clock skew: keep the client time only when it is within a day of the server's.
  const timestamp = Math.abs(hit.ts - received) < 86_400_000 ? hit.ts : received;
  const attributes: Record<string, SiteRecordValue> = {
    ...context,
    mode,
    visitor,
    path: safeRoute(hit.path),
  };
  switch (hit.t) {
    case 'pageview': {
      const params = new URLSearchParams(hit.campaign ?? {});
      const touch = parseAttribution({
        url: `https://site.invalid${hit.path}${params.size ? `?${params}` : ''}`,
        referrer: hit.referrer ?? null,
        timestamp,
      });
      attributes.channel = touch?.channel ?? 'direct';
      attributes.source = touch?.source ?? '(direct)';
      attributes.medium = touch?.medium ?? '(none)';
      if (touch?.campaign) attributes.campaign = touch.campaign;
      if (touch?.term) attributes.term = touch.term;
      if (touch?.content) attributes.content = touch.content;
      if (touch?.clickIds) attributes.click_ids = Object.keys(touch.clickIds).join(',');
      if (hit.referrer) attributes.referrer_host = new URL(hit.referrer).host;
      if (hit.screen !== undefined) attributes.screen = hit.screen;
      if (hit.lang) attributes.lang = hit.lang;
      if (hit.notFound) attributes.not_found = true;
      break;
    }
    case 'engagement':
      attributes.active_ms = hit.activeMs;
      attributes.scroll = hit.scroll;
      break;
    case 'interaction':
      attributes.kind = hit.kind;
      attributes.target = hit.target;
      break;
    case 'web_vital':
      attributes.metric = hit.metric;
      attributes.value = hit.value;
      break;
    case 'error':
      attributes.message = hit.message;
      if (hit.source) attributes.source_file = hit.source;
      if (hit.pageChanged) attributes.page_changed = true;
      break;
    case 'event':
      attributes.name = hit.name;
      for (const [key, value] of Object.entries(hit.properties ?? {}))
        if (value !== null) attributes[`prop.${key}`] = value;
      break;
  }
  return { type: hit.t, site, timestamp, attributes };
}

// ---------------------------------------------------------------------------------------------
// AI crawlers and search engines

export type CrawlerPurpose = 'ai_search' | 'ai_user' | 'ai_training' | 'search' | 'other';
export type CrawlerInfo = { name: string; operator: string; purpose: CrawlerPurpose };
/** Lower-case user-agent tokens, most specific first. Purposes follow each operator's docs. */
export const CRAWLERS: ReadonlyArray<readonly [string, CrawlerInfo]> = Object.freeze([
  ['oai-searchbot', { name: 'OAI-SearchBot', operator: 'OpenAI', purpose: 'ai_search' }],
  ['chatgpt-user', { name: 'ChatGPT-User', operator: 'OpenAI', purpose: 'ai_user' }],
  ['gptbot', { name: 'GPTBot', operator: 'OpenAI', purpose: 'ai_training' }],
  ['perplexity-user', { name: 'Perplexity-User', operator: 'Perplexity', purpose: 'ai_user' }],
  ['perplexitybot', { name: 'PerplexityBot', operator: 'Perplexity', purpose: 'ai_search' }],
  ['claude-user', { name: 'Claude-User', operator: 'Anthropic', purpose: 'ai_user' }],
  ['claude-searchbot', { name: 'Claude-SearchBot', operator: 'Anthropic', purpose: 'ai_search' }],
  ['claudebot', { name: 'ClaudeBot', operator: 'Anthropic', purpose: 'ai_training' }],
  ['duckassistbot', { name: 'DuckAssistBot', operator: 'DuckDuckGo', purpose: 'ai_search' }],
  ['mistralai-user', { name: 'MistralAI-User', operator: 'Mistral', purpose: 'ai_user' }],
  [
    'google-cloudvertexbot',
    { name: 'Google-CloudVertexBot', operator: 'Google', purpose: 'ai_training' },
  ],
  ['meta-externalfetcher', { name: 'Meta-ExternalFetcher', operator: 'Meta', purpose: 'ai_user' }],
  ['meta-externalagent', { name: 'Meta-ExternalAgent', operator: 'Meta', purpose: 'ai_training' }],
  ['applebot-extended', { name: 'Applebot-Extended', operator: 'Apple', purpose: 'ai_training' }],
  ['bytespider', { name: 'Bytespider', operator: 'ByteDance', purpose: 'ai_training' }],
  ['ccbot', { name: 'CCBot', operator: 'Common Crawl', purpose: 'ai_training' }],
  ['amazonbot', { name: 'Amazonbot', operator: 'Amazon', purpose: 'ai_search' }],
  [
    'google-inspectiontool',
    { name: 'Google-InspectionTool', operator: 'Google', purpose: 'search' },
  ],
  ['googlebot', { name: 'Googlebot', operator: 'Google', purpose: 'search' }],
  ['bingbot', { name: 'Bingbot', operator: 'Microsoft', purpose: 'search' }],
  ['applebot', { name: 'Applebot', operator: 'Apple', purpose: 'search' }],
  ['yandexbot', { name: 'YandexBot', operator: 'Yandex', purpose: 'search' }],
  ['duckduckbot', { name: 'DuckDuckBot', operator: 'DuckDuckGo', purpose: 'search' }],
] as const);

export function classifyCrawler(ua: string | null | undefined): CrawlerInfo | undefined {
  const s = (ua ?? '').toLowerCase();
  if (!s) return undefined;
  for (const [token, info] of CRAWLERS) if (s.includes(token)) return info;
  return undefined;
}

export type CrawlerRecorderOptions = {
  site: string;
  sink: SiteSink;
  /** Paths to skip (assets are skipped by default). */
  exclude?: (path: string) => boolean;
  onError?: () => void;
};
const ASSET = /\.(?:js|mjs|css|png|jpe?g|gif|svg|ico|webp|avif|woff2?|ttf|map)$/i;

/**
 * Record a crawler's request from edge middleware or a server. Call without awaiting, or pass
 * the returned promise to `waitUntil`; it never throws. User agents can be spoofed, so records
 * carry `verified: false` unless the host checked the crawler's published IP ranges.
 */
export function createCrawlerRecorder(options: CrawlerRecorderOptions) {
  return {
    record(
      request: Request,
      result: { status?: number; durationMs?: number; verified?: boolean } = {},
    ): Promise<void> | undefined {
      try {
        const crawler = classifyCrawler(request.headers.get('user-agent'));
        if (!crawler) return undefined;
        const path = new URL(request.url).pathname;
        if (ASSET.test(path) || options.exclude?.(path)) return undefined;
        const attributes: Record<string, SiteRecordValue> = {
          crawler: crawler.name,
          operator: crawler.operator,
          purpose: crawler.purpose,
          path: safeRoute(path),
          verified: result.verified === true,
        };
        if (Number.isInteger(result.status)) attributes.status = result.status!;
        if (Number.isFinite(result.durationMs))
          attributes.duration_ms = Math.round(result.durationMs!);
        return Promise.resolve()
          .then(() =>
            options.sink.write([
              { type: 'crawler', site: options.site, timestamp: Date.now(), attributes },
            ]),
          )
          .catch(() => {
            try {
              options.onError?.();
            } catch {
              /* isolated */
            }
          });
      } catch {
        return undefined;
      }
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Search (SEO): Search Console and Bing rows as records, next to visits and crawler reads

/**
 * Turn rows from `@techinject/server/search-console` into records, so searches, the AI and
 * search crawlers that read a page, and the visits it gets can be read side by side. Queries
 * that look like contact details are dropped.
 */
export function searchRowsToRecords(site: string, rows: readonly SearchQueryRow[]): SiteRecord[] {
  const records: SiteRecord[] = [];
  for (const row of rows) {
    if (row.query && containsContactPii(row.query)) continue;
    const day =
      row.date && /^\d{4}-\d{2}-\d{2}$/.test(row.date) ? Date.parse(`${row.date}T00:00:00Z`) : NaN;
    const attributes: Record<string, SiteRecordValue> = {
      engine: row.engine,
      clicks: row.clicks,
      impressions: row.impressions,
      ctr: row.ctr,
      position: row.position,
    };
    if (row.query) attributes.query = row.query.slice(0, 256);
    if (row.page) {
      try {
        attributes.path = safeRoute(new URL(row.page).pathname);
      } catch {
        attributes.path = safeRoute(row.page);
      }
    }
    if (row.country) attributes.country = row.country.toUpperCase().slice(0, 3);
    if (row.device) attributes.device = row.device.toLowerCase().slice(0, 16);
    if (row.date) attributes.date = row.date;
    records.push({
      type: 'search_query',
      site,
      timestamp: Number.isFinite(day) ? day : Date.now(),
      attributes,
    });
  }
  return records;
}

// ---------------------------------------------------------------------------------------------
// Sinks

export type OTLPLogSinkOptions = {
  /** Complete OTLP/HTTP logs URL, e.g. http://signoz-otel-collector:4318/v1/logs. */
  endpoint: string;
  serviceName: string;
  headers?: Record<string, string>;
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
};
const SEVERITY: Record<SiteRecord['type'], { text: string; number: number }> = {
  pageview: { text: 'INFO', number: 9 },
  engagement: { text: 'INFO', number: 9 },
  interaction: { text: 'INFO', number: 9 },
  web_vital: { text: 'INFO', number: 9 },
  event: { text: 'INFO', number: 9 },
  crawler: { text: 'INFO', number: 9 },
  search_query: { text: 'INFO', number: 9 },
  error: { text: 'ERROR', number: 17 },
};
function otlpValue(value: SiteRecordValue) {
  if (typeof value === 'boolean') return { boolValue: value };
  if (typeof value === 'number')
    return Number.isInteger(value) ? { intValue: String(value) } : { doubleValue: value };
  return { stringValue: value };
}

/**
 * Write records as OpenTelemetry logs (OTLP/HTTP JSON). In SigNoz each record is a log line
 * whose body is `site.<type>` and whose attributes are `site.<name>`, queryable in the logs
 * explorer and in dashboards. Delivery fails loudly so the collector can answer 502.
 */
export function createOTLPLogSink(options: OTLPLogSinkOptions): SiteSink {
  const transport = options.fetch ?? globalThis.fetch;
  const timeout = Number.isFinite(options.timeoutMs)
    ? Math.max(10, Math.min(30_000, options.timeoutMs!))
    : 3000;
  return {
    async write(records) {
      if (!records.length) return;
      const bySite = new Map<string, SiteRecord[]>();
      for (const entry of records)
        bySite.set(entry.site, [...(bySite.get(entry.site) ?? []), entry]);
      const body = JSON.stringify({
        resourceLogs: [...bySite].map(([site, entries]) => ({
          resource: {
            attributes: [
              { key: 'service.name', value: { stringValue: options.serviceName } },
              { key: 'site.key', value: { stringValue: site } },
            ],
          },
          scopeLogs: [
            {
              scope: { name: '@techinject/server/site' },
              logRecords: entries.map((entry) => ({
                timeUnixNano: String(BigInt(Math.floor(entry.timestamp)) * 1_000_000n),
                observedTimeUnixNano: String(BigInt(Date.now()) * 1_000_000n),
                severityText: SEVERITY[entry.type].text,
                severityNumber: SEVERITY[entry.type].number,
                body: { stringValue: `site.${entry.type}` },
                attributes: [
                  { key: 'site.type', value: { stringValue: entry.type } },
                  ...Object.entries(entry.attributes).map(([key, value]) => ({
                    key: `site.${key}`,
                    value: otlpValue(value),
                  })),
                ],
              })),
            },
          ],
        })),
      });
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeout);
      try {
        const response = await transport(options.endpoint, {
          method: 'POST',
          headers: { ...options.headers, 'content-type': 'application/json' },
          body,
          signal: controller.signal,
        });
        if (!response.ok) throw new Error('OTLP rejected logs');
        const text = await response.text();
        if (text) {
          let rejected = 0;
          try {
            rejected = Number(
              (JSON.parse(text) as { partialSuccess?: { rejectedLogRecords?: string | number } })
                .partialSuccess?.rejectedLogRecords ?? 0,
            );
          } catch {
            /* a non-JSON 200 is a delivery */
          }
          if (rejected > 0) throw new Error('OTLP rejected log records');
        }
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/** Keep records in memory: tests, local inspection, or a host that drains them itself. */
export function createMemorySink(limit = 10_000): SiteSink & { records: SiteRecord[] } {
  const records: SiteRecord[] = [];
  return {
    records,
    write(entries) {
      records.push(...entries);
      if (records.length > limit) records.splice(0, records.length - limit);
    },
  };
}

/** Write to every sink; fails only when all of them fail. */
export function combineSinks(sinks: readonly SiteSink[]): SiteSink {
  return {
    async write(records) {
      const results = await Promise.allSettled(sinks.map((sink) => sink.write(records)));
      if (results.length && results.every((result) => result.status === 'rejected'))
        throw new Error('All sinks failed');
    },
  };
}
