/**
 * Script-tag build of site analytics for plain HTML, PHP, WordPress or any builder:
 *
 *   <script defer src="/signalkit-site.global.js" data-endpoint="/api/sk" data-site="omnisuite"
 *     data-consent="granted"></script>
 *
 * data-consent="granted" grants analytics consent at load (for sites whose law and policy allow
 * cookieless measurement without a banner); otherwise call `window.signalkitSite.setConsent(...)`
 * from the consent banner. data-mode="persistent" keeps a first-party id while consent lasts.
 */
import { createSiteAnalytics, type SiteAnalytics } from './site.js';

declare global {
  interface Window {
    signalkitSite?: SiteAnalytics;
  }
}

function init() {
  if (typeof window === 'undefined' || window.signalkitSite) return;
  const script =
    (document.currentScript as HTMLScriptElement | null) ||
    document.querySelector<HTMLScriptElement>('script[data-site][data-endpoint]');
  const endpoint = script?.getAttribute('data-endpoint');
  const site = script?.getAttribute('data-site');
  if (!script || !endpoint || !site) return;
  const analytics = createSiteAnalytics({
    endpoint: new URL(endpoint, location.href).href,
    site,
    mode: script.getAttribute('data-mode') === 'persistent' ? 'persistent' : 'cookieless',
    consent: { analytics: script.getAttribute('data-consent') === 'granted' },
    ...(script.getAttribute('data-cta-attribute')
      ? { ctaAttribute: script.getAttribute('data-cta-attribute')! }
      : {}),
  });
  window.signalkitSite = analytics;
  analytics.start();
}

init();
