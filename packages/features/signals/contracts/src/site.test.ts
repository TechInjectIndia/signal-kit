import { expect, it } from 'vitest';
import { parseSiteBatch, SITE_MAX_HITS } from './index.js';

const base = { v: 1, site: 'omnisuite', mode: 'cookieless' };
const pageview = { t: 'pageview', ts: 1, path: '/pricing' };

it('accepts a valid batch of every hit type', () => {
  const result = parseSiteBatch(
    JSON.stringify({
      ...base,
      hits: [
        {
          ...pageview,
          referrer: 'https://www.google.com/',
          campaign: { utm_source: 'x' },
          screen: 1440,
          lang: 'en-IN',
        },
        { t: 'engagement', ts: 2, path: '/pricing', activeMs: 5000, scroll: 75 },
        { t: 'interaction', ts: 3, path: '/', kind: 'cta', target: 'book-demo' },
        { t: 'web_vital', ts: 4, path: '/', metric: 'LCP', value: 1200 },
        { t: 'error', ts: 5, path: '/', message: 'x is undefined', pageChanged: false },
        {
          t: 'event',
          ts: 6,
          path: '/',
          name: 'generate_lead',
          properties: { lead_type: 'demo', value: 1 },
        },
      ],
    }),
  );
  expect(result.ok && result.batch.hits).toHaveLength(6);
  expect(result.ok && result.dropped).toBe(0);
});

it('drops single hits carrying contact details or bad paths and keeps the rest', () => {
  const result = parseSiteBatch(
    JSON.stringify({
      ...base,
      hits: [
        pageview,
        { t: 'error', ts: 1, path: '/', message: 'failed for asha@example.com' },
        { t: 'interaction', ts: 1, path: '/', kind: 'cta', target: '+91 98765 43210' },
        { ...pageview, path: '//evil.example/x' },
        { ...pageview, referrer: 'https://www.google.com/search?q=secret' },
      ],
    }),
  );
  expect(result).toMatchObject({ ok: true, dropped: 4 });
});

it('rejects malformed, oversized and over-long batches', () => {
  expect(parseSiteBatch('{')).toEqual({ ok: false, reason: 'not_json' });
  expect(parseSiteBatch('x'.repeat(70000))).toEqual({ ok: false, reason: 'too_large' });
  expect(parseSiteBatch(JSON.stringify({ ...base, hits: [] })).ok).toBe(false);
  expect(parseSiteBatch(JSON.stringify({ ...base, v: 2, hits: [pageview] })).ok).toBe(false);
  expect(
    parseSiteBatch(JSON.stringify({ ...base, hits: Array(SITE_MAX_HITS + 1).fill(pageview) })).ok,
  ).toBe(false);
  expect(parseSiteBatch(JSON.stringify({ ...base, site: 'a b', hits: [pageview] })).ok).toBe(false);
});
