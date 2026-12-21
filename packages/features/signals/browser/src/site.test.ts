// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSignals } from '@techinject/core';
import { createSiteAnalytics, createSiteProvider, type SiteAnalytics } from './site.js';

let sent: { url: string; body: any }[] = [];
let analytics: SiteAnalytics | undefined;
const transport = (url: string, body: string) => sent.push({ url, body: JSON.parse(body) });
const hits = () => sent.flatMap((entry) => entry.body.hits);
function make(options: Partial<Parameters<typeof createSiteAnalytics>[0]> = {}) {
  analytics = createSiteAnalytics({
    endpoint: '/api/sk',
    site: 'omni',
    consent: { analytics: true },
    transport,
    flushMs: 0,
    capture: { webVitals: false },
    ...options,
  });
  analytics.start();
  analytics.flush();
  return analytics;
}

beforeEach(() => {
  sent = [];
  history.replaceState(null, '', '/?utm_source=newsletter&utm_medium=email&secret=1');
  Object.defineProperty(document, 'referrer', {
    value: 'https://www.google.com/search?q=x',
    configurable: true,
  });
});
afterEach(() => {
  analytics?.stop();
  analytics = undefined;
  document.body.innerHTML = '';
  localStorage.clear();
  vi.restoreAllMocks();
});

it('sends nothing without analytics consent, then sends once granted', () => {
  const a = make({ consent: {} });
  a.flush();
  expect(sent).toHaveLength(0);
  a.setConsent({ analytics: true });
  a.track('generate_lead');
  a.flush();
  expect(hits()).toEqual([expect.objectContaining({ t: 'event', name: 'generate_lead' })]);
});

it('sends a cookieless landing pageview with only allowlisted campaign values and the referrer origin', () => {
  make();
  expect(sent[0]!.body).toMatchObject({ v: 1, site: 'omni', mode: 'cookieless' });
  expect(sent[0]!.body.vid).toBeUndefined();
  expect(hits()[0]).toMatchObject({
    t: 'pageview',
    path: '/',
    referrer: 'https://www.google.com/',
    campaign: { utm_source: 'newsletter', utm_medium: 'email' },
  });
  expect(JSON.stringify(hits())).not.toContain('secret');
  expect(localStorage.length).toBe(0);
});

it('tracks SPA navigation with an engagement record for the page left', () => {
  make();
  history.pushState(null, '', '/pricing');
  analytics!.flush();
  expect(hits().map((hit: any) => hit.t)).toEqual(['pageview', 'engagement', 'pageview']);
  expect(hits()[2]).toMatchObject({ path: '/pricing' });
  expect(hits()[2].referrer).toBeUndefined();
});

it('captures calls to action, outbound links, downloads, phone links and forms', () => {
  document.body.innerHTML = `
    <button data-sk="book-demo">Book</button>
    <a href="https://partner.example/page?x=1">out</a>
    <a href="/files/brochure.pdf">pdf</a>
    <a href="tel:+919876543210">call</a>
    <form id="enquiry"><input name="company"></form>`;
  make();
  sent = [];
  document.addEventListener('click', (event) => event.preventDefault());
  for (const selector of ['button', 'a[href^="https"]', 'a[href$=".pdf"]', 'a[href^="tel"]'])
    document.querySelector<HTMLElement>(selector)!.click();
  document.querySelector('input')!.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
  document
    .querySelector('form')!
    .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  analytics!.flush();
  expect(
    hits()
      .filter((hit: any) => hit.t === 'interaction')
      .map((hit: any) => [hit.kind, hit.target]),
  ).toEqual([
    ['cta', 'book-demo'],
    ['outbound', 'partner.example/page'],
    ['download', expect.stringContaining('/files/brochure.pdf')],
    ['phone', 'tel'],
    ['form_start', 'enquiry'],
    ['form_submit', 'enquiry'],
  ]);
  expect(JSON.stringify(hits())).not.toContain('9876543210');
});

it('reports scrubbed errors, at most five, and drops ones carrying contact details', () => {
  make();
  sent = [];
  window.dispatchEvent(
    new ErrorEvent('error', {
      message: 'x is undefined',
      filename: 'https://cdn.example/app.js?v=2',
      lineno: 3,
      colno: 9,
    }),
  );
  window.dispatchEvent(new ErrorEvent('error', { message: 'bad user asha@example.com' }));
  for (let i = 0; i < 8; i++) window.dispatchEvent(new ErrorEvent('error', { message: `e${i}` }));
  analytics!.flush();
  const errors = hits().filter((hit: any) => hit.t === 'error');
  expect(errors).toHaveLength(5);
  expect(errors[0]).toMatchObject({ message: 'x is undefined', source: 'cdn.example/app.js:3:9' });
  expect(JSON.stringify(errors)).not.toContain('asha@');
});

it('keeps a first-party id only in persistent mode with consent, and forgets it on withdrawal', () => {
  const a = make({ mode: 'persistent' });
  expect(sent[0]!.body).toMatchObject({
    mode: 'persistent',
    vid: expect.stringMatching(/^[0-9a-f]{32}$/),
  });
  expect(localStorage.getItem('sk_vid')).toBe(sent[0]!.body.vid);
  a.setConsent({ analytics: false });
  expect(localStorage.getItem('sk_vid')).toBeNull();
});

it('honours Do Not Track and Global Privacy Control by default', () => {
  Object.defineProperty(navigator, 'globalPrivacyControl', { value: true, configurable: true });
  try {
    make();
    expect(sent).toHaveLength(0);
  } finally {
    delete (navigator as { globalPrivacyControl?: boolean }).globalPrivacyControl;
  }
});

it('batches and stops listening after stop()', () => {
  const a = make({ batchSize: 3, flushMs: 10_000 });
  sent = [];
  a.track('a_one');
  a.track('a_two');
  expect(sent).toHaveLength(0);
  a.track('a_three');
  expect(sent).toHaveLength(1);
  a.stop();
  sent = [];
  document.body.innerHTML = '<button data-sk="x">x</button>';
  document.querySelector('button')!.click();
  a.flush();
  expect(sent).toHaveLength(0);
});

it('forwards SignalKit events through the provider, behind analytics consent', async () => {
  const a = make();
  sent = [];
  const signals = createSignals({
    providers: [createSiteProvider(a)],
    consent: { analytics: true, marketing: false, observability: false },
  });
  await signals.track({
    name: 'generate_lead',
    properties: { lead_type: 'demo', value: 10, currency: 'INR' },
  });
  await signals.track({ name: 'page_view', properties: { page_path: '/x' } });
  a.flush();
  expect(hits()).toEqual([
    expect.objectContaining({
      t: 'event',
      name: 'generate_lead',
      properties: { lead_type: 'demo', value: 10, currency: 'INR' },
    }),
  ]);
});
