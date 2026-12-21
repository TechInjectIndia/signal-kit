import { expect, it, vi } from 'vitest';
import {
  classifyCrawler,
  combineSinks,
  createCrawlerRecorder,
  createMemorySink,
  createOTLPLogSink,
  createSiteCollector,
  describeUserAgent,
  searchRowsToRecords,
} from '../src/site.js';

const CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const NOW = Date.parse('2026-12-21T10:00:00Z');
const SECRET = 'test-secret-0123456789';

function post(body: unknown, headers: Record<string, string> = {}) {
  return new Request('https://example.com/api/sk', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: {
      origin: 'https://example.com',
      'user-agent': CHROME,
      'x-forwarded-for': '203.0.113.7, 10.0.0.1',
      'x-vercel-ip-country': 'in',
      ...headers,
    },
  });
}
const batch = (hits: unknown[], extra = {}) => ({
  v: 1,
  site: 'omni',
  mode: 'cookieless',
  hits,
  ...extra,
});
function collector(sink = createMemorySink(), now = () => NOW) {
  return {
    sink,
    collector: createSiteCollector({
      sites: { omni: { origins: ['https://example.com'] } },
      sink,
      secret: SECRET,
      now,
    }),
  };
}

it('enriches a landing pageview with channel, device and country, and never stores the IP', async () => {
  const { sink, collector: c } = collector();
  const response = await c.handle(
    post(
      batch([
        {
          t: 'pageview',
          ts: NOW,
          path: '/pricing/123',
          referrer: 'https://www.google.com/',
          campaign: { utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'erp', gclid: 'abc' },
          screen: 1440,
          lang: 'en-IN',
        },
      ]),
    ),
  );
  expect(response.status).toBe(202);
  expect(response.headers.get('access-control-allow-origin')).toBe('https://example.com');
  const [record] = sink.records;
  expect(record).toMatchObject({
    type: 'pageview',
    site: 'omni',
    timestamp: NOW,
    attributes: {
      path: '/pricing/:id',
      channel: 'paid_search',
      campaign: 'erp',
      click_ids: 'gclid',
      referrer_host: 'www.google.com',
      device: 'desktop',
      browser: 'chrome',
      os: 'windows',
      country: 'IN',
      mode: 'cookieless',
    },
  });
  expect(String(record!.attributes.visitor)).toMatch(/^d_[0-9a-f]{32}$/);
  expect(JSON.stringify(sink.records)).not.toContain('203.0.113.7');
});

it('gives the same visitor id within a day and a different one the next day', async () => {
  let now = NOW;
  const { sink, collector: c } = collector(createMemorySink(), () => now);
  const hit = [{ t: 'pageview', ts: NOW, path: '/' }];
  await c.handle(post(batch(hit)));
  await c.handle(post(batch(hit)));
  now += 86_400_000;
  await c.handle(post(batch(hit)));
  const [a, b, d] = sink.records.map((entry) => entry.attributes.visitor);
  expect(a).toBe(b);
  expect(d).not.toBe(a);
});

it('uses a keyed hash of the persistent id, not the id itself', async () => {
  const { sink, collector: c } = collector();
  await c.handle(
    post(
      batch([{ t: 'pageview', ts: NOW, path: '/' }], {
        mode: 'persistent',
        vid: 'abcdef0123456789',
      }),
    ),
  );
  expect(String(sink.records[0]!.attributes.visitor)).toMatch(/^p_[0-9a-f]{32}$/);
  expect(JSON.stringify(sink.records)).not.toContain('abcdef0123456789');
});

it('maps every hit type to flat attributes', async () => {
  const { sink, collector: c } = collector();
  await c.handle(
    post(
      batch([
        { t: 'engagement', ts: NOW, path: '/', activeMs: 4200, scroll: 50 },
        { t: 'interaction', ts: NOW, path: '/', kind: 'form_submit', target: 'enquiry' },
        { t: 'web_vital', ts: NOW, path: '/', metric: 'CLS', value: 0.05 },
        {
          t: 'error',
          ts: NOW,
          path: '/',
          message: 'boom',
          source: 'example.com/app.js:1:2',
          pageChanged: true,
        },
        {
          t: 'event',
          ts: NOW,
          path: '/',
          name: 'generate_lead',
          properties: { lead_type: 'demo', n: null },
        },
      ]),
    ),
  );
  expect(sink.records.map((entry) => entry.type)).toEqual([
    'engagement',
    'interaction',
    'web_vital',
    'error',
    'event',
  ]);
  expect(sink.records[0]!.attributes).toMatchObject({ active_ms: 4200, scroll: 50 });
  expect(sink.records[1]!.attributes).toMatchObject({ kind: 'form_submit', target: 'enquiry' });
  expect(sink.records[3]!.attributes).toMatchObject({ message: 'boom', page_changed: true });
  expect(sink.records[4]!.attributes).toMatchObject({
    name: 'generate_lead',
    'prop.lead_type': 'demo',
  });
  expect(sink.records[4]!.attributes).not.toHaveProperty('prop.n');
});

it('rejects unknown sites, foreign origins, bad bodies and other methods', async () => {
  const { sink, collector: c } = collector();
  const hit = [{ t: 'pageview', ts: NOW, path: '/' }];
  expect((await c.handle(post(batch(hit, { site: 'other' })))).status).toBe(403);
  expect((await c.handle(post(batch(hit), { origin: 'https://evil.example' }))).status).toBe(403);
  expect((await c.handle(post('{'))).status).toBe(400);
  expect((await c.handle(new Request('https://example.com/api/sk'))).status).toBe(405);
  expect(sink.records).toHaveLength(0);
});

it('answers CORS preflight only for allowed origins and ignores crawlers', async () => {
  const { sink, collector: c } = collector();
  const preflight = (origin: string) =>
    c.handle(new Request('https://example.com/api/sk', { method: 'OPTIONS', headers: { origin } }));
  expect((await preflight('https://example.com')).headers.get('access-control-allow-origin')).toBe(
    'https://example.com',
  );
  expect(
    (await preflight('https://evil.example')).headers.get('access-control-allow-origin'),
  ).toBeNull();
  const bot = await c.handle(
    post(batch([{ t: 'pageview', ts: NOW, path: '/' }]), { 'user-agent': 'GPTBot/1.2' }),
  );
  expect(bot.status).toBe(204);
  expect(sink.records).toHaveLength(0);
});

it('answers 502 when the sink fails and requires a real secret', async () => {
  const failing = { write: () => Promise.reject(new Error('down')) };
  const { collector: c } = collector(failing as never);
  expect((await c.handle(post(batch([{ t: 'pageview', ts: NOW, path: '/' }])))).status).toBe(502);
  expect(() =>
    createSiteCollector({ sites: {}, sink: failing as never, secret: 'short' }),
  ).toThrow();
});

it('classifies AI and search crawlers by purpose', () => {
  expect(classifyCrawler('Mozilla/5.0 (compatible; OAI-SearchBot/1.0)')).toMatchObject({
    purpose: 'ai_search',
    operator: 'OpenAI',
  });
  expect(classifyCrawler('ClaudeBot/1.0')).toMatchObject({ purpose: 'ai_training' });
  expect(classifyCrawler('Claude-User/1.0')).toMatchObject({ purpose: 'ai_user' });
  expect(classifyCrawler('Mozilla/5.0 (compatible; Googlebot/2.1)')).toMatchObject({
    purpose: 'search',
  });
  expect(classifyCrawler(CHROME)).toBeUndefined();
  expect(describeUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Instagram 300')).toEqual({
    device: 'mobile',
    browser: 'in-app',
    os: 'ios',
  });
});

it('records crawler page reads, skipping assets and people', async () => {
  const sink = createMemorySink();
  const recorder = createCrawlerRecorder({ site: 'omni', sink });
  const request = (path: string, ua: string) =>
    new Request(`https://example.com${path}`, { headers: { 'user-agent': ua } });
  await recorder.record(request('/pricing', 'PerplexityBot/1.0'), { status: 200 });
  expect(recorder.record(request('/logo.svg', 'PerplexityBot/1.0'))).toBeUndefined();
  expect(recorder.record(request('/pricing', CHROME))).toBeUndefined();
  expect(sink.records).toEqual([
    expect.objectContaining({
      type: 'crawler',
      attributes: {
        crawler: 'PerplexityBot',
        operator: 'Perplexity',
        purpose: 'ai_search',
        path: '/pricing',
        verified: false,
        status: 200,
      },
    }),
  ]);
  const failing = createCrawlerRecorder({
    site: 'omni',
    sink: {
      write: () => {
        throw new Error('x');
      },
    },
    onError: vi.fn(),
  });
  await expect(failing.record(request('/', 'GPTBot'))).resolves.toBeUndefined();
});

it('turns search console rows into records and drops contact-like queries', () => {
  const records = searchRowsToRecords('omni', [
    {
      engine: 'google',
      query: 'erp for manufacturers',
      page: 'https://example.com/features/42',
      date: '2026-12-20',
      clicks: 3,
      impressions: 90,
      ctr: 0.033,
      position: 7.2,
    },
    {
      engine: 'bing',
      query: 'call +91 98765 43210',
      clicks: 0,
      impressions: 1,
      ctr: 0,
      position: 40,
    },
  ]);
  expect(records).toHaveLength(1);
  expect(records[0]).toMatchObject({
    type: 'search_query',
    timestamp: Date.parse('2026-12-20T00:00:00Z'),
    attributes: {
      engine: 'google',
      query: 'erp for manufacturers',
      path: '/features/:id',
      position: 7.2,
    },
  });
});

it('exports OTLP JSON logs and treats partial rejection as failure', async () => {
  const fetch = vi.fn(async () => new Response('{}', { status: 200 }));
  const sink = createOTLPLogSink({
    endpoint: 'http://signoz:4318/v1/logs',
    serviceName: 'site',
    headers: { 'signoz-ingestion-key': 'k' },
    fetch,
  });
  await sink.write([
    {
      type: 'error',
      site: 'omni',
      timestamp: NOW,
      attributes: { path: '/', message: 'boom', value: 1.5, n: 2, ok: true },
    },
  ]);
  const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe('http://signoz:4318/v1/logs');
  expect((init.headers as Record<string, string>)['signoz-ingestion-key']).toBe('k');
  const body = JSON.parse(String(init.body));
  const log = body.resourceLogs[0].scopeLogs[0].logRecords[0];
  expect(body.resourceLogs[0].resource.attributes).toContainEqual({
    key: 'site.key',
    value: { stringValue: 'omni' },
  });
  expect(log).toMatchObject({
    severityText: 'ERROR',
    body: { stringValue: 'site.error' },
    timeUnixNano: `${NOW}000000`,
  });
  expect(log.attributes).toEqual(
    expect.arrayContaining([
      { key: 'site.message', value: { stringValue: 'boom' } },
      { key: 'site.value', value: { doubleValue: 1.5 } },
      { key: 'site.n', value: { intValue: '2' } },
      { key: 'site.ok', value: { boolValue: true } },
    ]),
  );
  fetch.mockResolvedValueOnce(new Response('{"partialSuccess":{"rejectedLogRecords":"1"}}'));
  await expect(
    sink.write([{ type: 'pageview', site: 'omni', timestamp: NOW, attributes: {} }]),
  ).rejects.toThrow();
  fetch.mockResolvedValueOnce(new Response('', { status: 500 }));
  await expect(
    sink.write([{ type: 'pageview', site: 'omni', timestamp: NOW, attributes: {} }]),
  ).rejects.toThrow();
});

it('combined sinks fail only when every sink fails', async () => {
  const memory = createMemorySink();
  const bad = { write: () => Promise.reject(new Error('x')) };
  await combineSinks([bad, memory]).write([
    { type: 'pageview', site: 'omni', timestamp: 1, attributes: {} },
  ]);
  expect(memory.records).toHaveLength(1);
  await expect(combineSinks([bad, bad]).write([])).rejects.toThrow();
});
