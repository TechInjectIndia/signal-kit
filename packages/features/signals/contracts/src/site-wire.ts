/**
 * Site analytics wire protocol types and limits, free of schema code so the browser bundle
 * stays small. The validating parser lives in site.ts.
 */
export const SITE_PROTOCOL_VERSION = 1;
export const SITE_MAX_HITS = 50;
export const SITE_MAX_BODY_BYTES = 65536;

export type SiteMode = 'cookieless' | 'persistent';
export type SiteInteraction =
  | 'cta'
  | 'outbound'
  | 'download'
  | 'form_start'
  | 'form_submit'
  | 'copy'
  | 'phone'
  | 'email_link';
export type WebVitalName = 'LCP' | 'CLS' | 'INP' | 'FCP' | 'TTFB';

type HitBase = {
  /** Client time in milliseconds since the epoch. */
  ts: number;
  /** Page path with no query or fragment. */
  path: string;
};
export type SitePageviewHit = HitBase & {
  t: 'pageview';
  /** Origin of the referrer only. */
  referrer?: string;
  /** Allowlisted campaign and click-id parameters of the landing URL. */
  campaign?: Record<string, string>;
  screen?: number;
  lang?: string;
  /** The page declared itself a not-found page. */
  notFound?: boolean;
};
export type SiteEngagementHit = HitBase & {
  t: 'engagement';
  /** Time the page was visible, in milliseconds. */
  activeMs: number;
  /** Deepest scroll reached, in steps of 25. */
  scroll: number;
};
export type SiteInteractionHit = HitBase & {
  t: 'interaction';
  kind: SiteInteraction;
  /** A host-declared id (data attribute), a form id, or host+path of a link. */
  target: string;
};
export type SiteVitalHit = HitBase & { t: 'web_vital'; metric: WebVitalName; value: number };
export type SiteErrorHit = HitBase & {
  t: 'error';
  message: string;
  /** host+path of the script, with line and column. */
  source?: string;
  /** A translator or browser extension had changed the page first. */
  pageChanged?: boolean;
};
export type SiteEventHit = HitBase & {
  t: 'event';
  name: string;
  properties?: Record<string, string | number | boolean | null>;
};
export type SiteHit =
  | SitePageviewHit
  | SiteEngagementHit
  | SiteInteractionHit
  | SiteVitalHit
  | SiteErrorHit
  | SiteEventHit;
export type SiteBatch = {
  v: typeof SITE_PROTOCOL_VERSION;
  site: string;
  mode: SiteMode;
  /** Random visitor id; present only in persistent mode, after the host granted consent. */
  vid?: string;
  hits: SiteHit[];
};
