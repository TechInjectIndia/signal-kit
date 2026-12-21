/**
 * Site analytics for content and lead sites: visits, engagement, interactions, page speed and
 * errors, batched to a host-owned collector (`@techinject/server/site`).
 *
 * Consent stays with the host: nothing is sent until `analytics` consent is granted. The default
 * mode is cookieless (nothing is stored in the browser; the collector derives a daily visitor id
 * that cannot be joined across days). Persistent mode stores a random id in first-party storage
 * and is used only while consent is granted.
 */
import type { Consent, Provider } from '@techinject/contracts';
import type { SiteBatch, SiteHit, SiteInteraction, SiteMode } from '@techinject/contracts/wire';
import {
  SITE_PROTOCOL_VERSION,
  SITE_MAX_HITS,
  containsContactPii,
} from '@techinject/contracts/wire';
import { safeRoute, TRACKING_PARAMETERS } from '@techinject/core';

export type SiteCapture = {
  pageviews?: boolean;
  engagement?: boolean;
  clicks?: boolean;
  forms?: boolean;
  copy?: boolean;
  webVitals?: boolean;
  errors?: boolean;
};
export type SiteAnalyticsOptions = {
  /** Collector URL, e.g. https://example.com/api/sk or a same-origin path. */
  endpoint: string;
  /** Public site key the collector accepts. */
  site: string;
  mode?: SiteMode;
  consent?: Partial<Consent>;
  /** Attribute that marks a call to action; its value names it. Default data-sk. */
  ctaAttribute?: string;
  capture?: SiteCapture;
  /** Drop everything when the browser sends Do Not Track or Global Privacy Control. Default true. */
  respectDoNotTrack?: boolean;
  /** Track pageviews for history.pushState navigation. Default true. */
  spa?: boolean;
  batchSize?: number;
  flushMs?: number;
  /** Test seam. Defaults to navigator.sendBeacon, then fetch with keepalive. */
  transport?: (url: string, body: string) => void;
};

const STORAGE_KEY = 'sk_vid';
const DOWNLOAD =
  /\.(pdf|zip|dmg|exe|msi|pkg|deb|rpm|csv|xlsx?|docx?|pptx?|txt|mp3|mp4|mov|gz|tgz|rar|7z|apk|iso|epub)$/i;
const CHANGED_PAGE =
  '[_msttexthash],[data-gr-ext-installed],grammarly-desktop-integration,[cz-shortcut-listen]';

function clip(value: unknown, max: number): string {
  return String(value ?? '').slice(0, max);
}
function randomId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}
function attempt<T>(operation: () => T): T | undefined {
  try {
    return operation();
  } catch {
    return undefined;
  }
}
/** host + redacted path of a URL; the query and fragment never leave the page. */
function linkTarget(url: URL): string {
  return clip(url.host + safeRoute(url.pathname), 512);
}
/** Scrub free text for the wire: no URLs' queries, no contact details. */
function scrub(value: string, max: number): string | undefined {
  const text = clip(value.replace(/\?[^\s'"]*/g, '?…'), max).trim();
  return text && !containsContactPii(text) ? text : undefined;
}

export function createSiteAnalytics(options: SiteAnalyticsOptions) {
  const capture: Required<SiteCapture> = {
    pageviews: true,
    engagement: true,
    clicks: true,
    forms: true,
    copy: true,
    webVitals: true,
    errors: true,
    ...options.capture,
  };
  const ctaAttribute = options.ctaAttribute ?? 'data-sk';
  const batchSize = Math.max(1, Math.min(SITE_MAX_HITS, Math.floor(options.batchSize ?? 10)));
  const flushMs = Math.max(0, Math.min(30_000, options.flushMs ?? 1000));
  const requestedMode: SiteMode = options.mode === 'persistent' ? 'persistent' : 'cookieless';
  let allowed = options.consent?.analytics === true;
  let running = false;
  let queue: SiteHit[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let visitorId: string | undefined;
  const restores: (() => void)[] = [];

  const optedOut = () =>
    options.respectDoNotTrack !== false &&
    typeof navigator !== 'undefined' &&
    (navigator.doNotTrack === '1' ||
      (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true);
  const automated = () => typeof navigator !== 'undefined' && navigator.webdriver === true;
  const currentPath = () => (typeof location === 'undefined' ? '/' : safeRoute(location.pathname));

  function persistentId(): string | undefined {
    if (requestedMode !== 'persistent' || !allowed) return undefined;
    if (visitorId) return visitorId;
    visitorId = attempt(() => {
      const stored = localStorage.getItem(STORAGE_KEY);
      const id = stored && /^[A-Za-z0-9_-]{8,64}$/.test(stored) ? stored : randomId();
      localStorage.setItem(STORAGE_KEY, id);
      return id;
    });
    return visitorId;
  }
  function forgetId() {
    visitorId = undefined;
    attempt(() => localStorage.removeItem(STORAGE_KEY));
  }

  function send(body: string) {
    if (options.transport) return attempt(() => options.transport!(options.endpoint, body));
    const blob = attempt(() => new Blob([body], { type: 'text/plain;charset=UTF-8' }));
    if (blob && attempt(() => navigator.sendBeacon(options.endpoint, blob))) return;
    void attempt(() =>
      fetch(options.endpoint, {
        method: 'POST',
        body,
        keepalive: true,
        credentials: 'omit',
        headers: { 'content-type': 'text/plain;charset=UTF-8' },
      }).catch(() => undefined),
    );
  }
  function flush() {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    while (queue.length) {
      const hits = queue.splice(0, SITE_MAX_HITS);
      if (!allowed) continue;
      const vid = persistentId();
      const batch: SiteBatch = {
        v: SITE_PROTOCOL_VERSION,
        site: options.site,
        mode: vid ? 'persistent' : 'cookieless',
        ...(vid ? { vid } : {}),
        hits,
      };
      send(JSON.stringify(batch));
    }
  }
  function push(hit: SiteHit) {
    if (!running || !allowed || optedOut() || automated()) return;
    queue.push(hit);
    if (queue.length >= batchSize) flush();
    else if (timer === undefined) timer = setTimeout(flush, flushMs);
  }
  const now = () => Date.now();

  // Engagement: visible time and deepest scroll, reported when the page is left or hidden.
  let activeMs = 0;
  let visibleSince = 0;
  let scroll = 0;
  let reportedScroll = 0;
  let pagePath = '/';
  const measureScroll = () => {
    const height = document.documentElement.scrollHeight;
    const reached =
      height <= innerHeight ? 100 : ((scrollY + innerHeight) / Math.max(1, height)) * 100;
    const step = reached >= 98 ? 100 : Math.floor(reached / 25) * 25;
    if (step > scroll) scroll = step;
  };
  const settleTime = () => {
    if (visibleSince) activeMs += now() - visibleSince;
    visibleSince = document.hidden ? 0 : now();
  };
  const reportEngagement = () => {
    if (!capture.engagement) return;
    settleTime();
    if (activeMs > 0 || scroll !== reportedScroll)
      push({
        t: 'engagement',
        ts: now(),
        path: pagePath,
        activeMs: Math.min(86_400_000, Math.round(activeMs)),
        scroll,
      });
    activeMs = 0;
    reportedScroll = scroll;
  };

  let firstPage = true;
  function pageview() {
    pagePath = currentPath();
    scroll = reportedScroll = 0;
    activeMs = 0;
    visibleSince = document.hidden ? 0 : now();
    if (!capture.pageviews) return;
    const hit: SiteHit = { t: 'pageview', ts: now(), path: pagePath };
    if (firstPage) {
      const referrer = attempt(() => new URL(document.referrer));
      if (referrer && /^https?:$/.test(referrer.protocol) && referrer.host !== location.host)
        hit.referrer = `${referrer.origin}/`;
      const params = new URLSearchParams(location.search);
      const campaign: Record<string, string> = {};
      for (const name of TRACKING_PARAMETERS) {
        const value = params.get(name);
        const safe = value ? scrub(value, 256) : undefined;
        if (safe) campaign[name] = safe;
      }
      if (Object.keys(campaign).length) hit.campaign = campaign;
      hit.screen = Math.min(20000, Math.max(0, Math.round(screen.width)));
      const lang = clip(navigator.language, 35);
      if (/^[A-Za-z0-9-]+$/.test(lang)) hit.lang = lang;
    }
    if (document.querySelector('meta[name="sk:404"],meta[name="signalkit:404"]'))
      hit.notFound = true;
    firstPage = false;
    push(hit);
    if (capture.engagement) measureScroll();
  }
  const navigated = () => {
    if (currentPath() === pagePath) return;
    reportEngagement();
    pageview();
  };

  function interaction(kind: SiteInteraction, target: string) {
    const safe = scrub(target, 512);
    if (safe) push({ t: 'interaction', ts: now(), path: pagePath, kind, target: safe });
  }
  const formName = (form: HTMLFormElement) =>
    form.id ||
    form.getAttribute('name') ||
    (form.getAttribute('action') || '').split('?')[0] ||
    'form';

  // Page speed: LCP, CLS (session windows), INP (worst interaction), FCP and TTFB.
  const vitals: Partial<Record<'LCP' | 'CLS' | 'INP' | 'FCP' | 'TTFB', number>> = {};
  let vitalsSent = false;
  let vitalsPath = '/';
  const observe = (
    type: string,
    onEntry: (entry: PerformanceEntry & Record<string, any>) => void,
    extra = {},
  ) =>
    attempt(() => {
      const observer = new PerformanceObserver((list) => list.getEntries().forEach(onEntry as any));
      observer.observe({ type, buffered: true, ...extra } as PerformanceObserverInit);
      restores.push(() => observer.disconnect());
    });
  const reportVitals = () => {
    if (!capture.webVitals || vitalsSent) return;
    vitalsSent = true;
    for (const [metric, value] of Object.entries(vitals))
      push({
        t: 'web_vital',
        ts: now(),
        path: vitalsPath,
        metric: metric as keyof typeof vitals,
        value: metric === 'CLS' ? Math.round(value! * 1000) / 1000 : Math.round(value!),
      });
  };

  let errorCount = 0;
  const initialLang = typeof document === 'undefined' ? '' : document.documentElement.lang;
  function reportError(
    error: unknown,
    fallback?: string,
    file?: string,
    line?: number,
    col?: number,
  ) {
    if (!capture.errors || errorCount >= 5) return;
    const message = scrub(
      String((error as Error | undefined)?.message ?? fallback ?? error ?? 'Error'),
      300,
    );
    if (!message) return;
    errorCount++;
    const root = document.documentElement;
    const where = attempt(() => (file ? new URL(file, location.href) : undefined));
    push({
      t: 'error',
      ts: now(),
      path: pagePath,
      message,
      ...(where ? { source: clip(`${linkTarget(where)}:${line ?? 0}:${col ?? 0}`, 600) } : {}),
      pageChanged:
        /translated-/.test(root.className) ||
        root.lang !== initialLang ||
        !!document.querySelector(CHANGED_PAGE),
    });
  }

  function listen<K extends keyof WindowEventMap | keyof DocumentEventMap>(
    target: Window | Document,
    type: K,
    handler: (event: any) => void,
    opts: AddEventListenerOptions = {},
  ) {
    target.addEventListener(type, handler, opts);
    restores.push(() => target.removeEventListener(type, handler, opts));
  }

  function start() {
    if (running || typeof window === 'undefined') return;
    running = true;
    vitalsPath = currentPath();
    pageview();
    if (options.spa !== false) {
      for (const name of ['pushState', 'replaceState'] as const) {
        const original = history[name];
        const wrapped: typeof original = function (this: History, ...args) {
          const result = original.apply(this, args);
          navigated();
          return result;
        };
        history[name] = wrapped;
        restores.push(() => {
          if (history[name] === wrapped) history[name] = original;
        });
      }
      listen(window, 'popstate', navigated);
    }
    if (capture.engagement) listen(window, 'scroll', measureScroll, { passive: true });
    const leave = () => {
      reportEngagement();
      reportVitals();
      flush();
    };
    listen(document, 'visibilitychange', () => (document.hidden ? leave() : settleTime()));
    listen(window, 'pagehide', leave);
    if (capture.clicks)
      listen(
        document,
        'click',
        (event: MouseEvent) => {
          const element = event.target as Element | null;
          if (!element?.closest) return;
          const cta = element.closest(`[${ctaAttribute}]`);
          if (cta) interaction('cta', cta.getAttribute(ctaAttribute) || 'cta');
          const anchor = element.closest('a[href]') as HTMLAnchorElement | null;
          if (!anchor) return;
          const href = anchor.getAttribute('href') || '';
          if (/^tel:/i.test(href)) return interaction('phone', 'tel');
          if (/^mailto:/i.test(href)) return interaction('email_link', 'mailto');
          const url = attempt(() => new URL(anchor.href));
          if (!url) return;
          if (anchor.hasAttribute('download') || DOWNLOAD.test(url.pathname))
            interaction('download', linkTarget(url));
          else if (/^https?:$/.test(url.protocol) && url.host !== location.host) {
            interaction('outbound', linkTarget(url));
            flush();
          }
        },
        { capture: true },
      );
    if (capture.forms) {
      const started = new WeakSet<HTMLFormElement>();
      listen(
        document,
        'focusin',
        (event: FocusEvent) => {
          const form = (event.target as HTMLInputElement | null)?.form;
          if (form && !started.has(form)) {
            started.add(form);
            interaction('form_start', formName(form));
          }
        },
        { capture: true },
      );
      listen(
        document,
        'submit',
        (event: SubmitEvent) => {
          const form = event.target as HTMLFormElement | null;
          if (form?.tagName === 'FORM') {
            interaction('form_submit', formName(form));
            flush();
          }
        },
        { capture: true },
      );
    }
    if (capture.copy)
      listen(document, 'copy', () => {
        const node = attempt(() => getSelection()?.anchorNode);
        const element = node && (node.nodeType === 1 ? (node as Element) : node.parentElement);
        const block = element?.closest?.('pre,code,[data-sk-pricing],#pricing,.pricing');
        if (block) interaction('copy', block.matches('pre,code,pre *') ? 'code' : 'pricing');
      });
    if (capture.webVitals) {
      let windowValue = 0;
      let windowStart = 0;
      let lastShift = 0;
      observe('largest-contentful-paint', (entry) => (vitals.LCP = entry.startTime));
      observe('paint', (entry) => {
        if (entry.name === 'first-contentful-paint') vitals.FCP = entry.startTime;
      });
      observe('navigation', (entry) => {
        if (entry.responseStart > 0) vitals.TTFB = entry.responseStart;
      });
      observe('layout-shift', (entry) => {
        if (entry.hadRecentInput) return;
        if (entry.startTime - lastShift > 1000 || entry.startTime - windowStart > 5000) {
          windowStart = entry.startTime;
          windowValue = 0;
        }
        windowValue += entry.value;
        lastShift = entry.startTime;
        if (windowValue > (vitals.CLS ?? 0)) vitals.CLS = windowValue;
      });
      observe(
        'event',
        (entry) => {
          if (entry.interactionId && entry.duration > (vitals.INP ?? 0))
            vitals.INP = entry.duration;
        },
        { durationThreshold: 40 },
      );
    }
    if (capture.errors) {
      listen(window, 'error', (event: ErrorEvent) =>
        reportError(event.error, event.message, event.filename, event.lineno, event.colno),
      );
      listen(window, 'unhandledrejection', (event: PromiseRejectionEvent) =>
        reportError(event.reason),
      );
    }
  }
  function stop() {
    if (!running) return;
    reportEngagement();
    flush();
    running = false;
    restores
      .splice(0)
      .reverse()
      .forEach((restore) => attempt(restore));
  }
  function setConsent(consent: Partial<Consent>) {
    allowed = consent.analytics === true;
    if (!allowed) {
      queue = [];
      forgetId();
    }
  }
  /** A named event (a lead, a signup) with flat, non-identifying properties. */
  function track(name: string, properties?: Record<string, string | number | boolean | null>) {
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(name)) return;
    const safe: Record<string, string | number | boolean | null> = {};
    let count = 0;
    for (const [key, value] of Object.entries(properties ?? {})) {
      if (count >= 30 || !/^[A-Za-z0-9_]{1,64}$/.test(key)) continue;
      if (typeof value === 'string') {
        const text = scrub(value, 256);
        if (text === undefined) continue;
        safe[key] = text;
      } else if (
        value === null ||
        typeof value === 'boolean' ||
        (typeof value === 'number' && Number.isFinite(value))
      )
        safe[key] = value;
      else continue;
      count++;
    }
    push({ t: 'event', ts: now(), path: pagePath, name, ...(count ? { properties: safe } : {}) });
  }
  return {
    start,
    stop,
    flush,
    setConsent,
    track,
    getMode: () => (persistentId() ? 'persistent' : 'cookieless') as SiteMode,
  };
}
export type SiteAnalytics = ReturnType<typeof createSiteAnalytics>;

/**
 * A SignalKit provider that forwards tracked events (generate_lead, sign_up, page_view excluded)
 * to the same collector, so `signals.track()` calls land next to the automatic site data.
 */
export function createSiteProvider(analytics: SiteAnalytics, name = 'site'): Provider {
  return {
    name,
    category: 'analytics',
    send(event) {
      if (event.name === 'page_view') return;
      const flat: Record<string, string | number | boolean | null> = {};
      for (const [key, value] of Object.entries(event.properties))
        if (value === null || ['string', 'number', 'boolean'].includes(typeof value))
          flat[key] = value as string | number | boolean | null;
      analytics.track(event.name, flat);
    },
  };
}
