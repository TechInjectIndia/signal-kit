/**
 * Site analytics wire protocol: what the browser sends to a host-owned collector.
 *
 * Content and lead sites need visits, engagement and interactions rather than commerce events.
 * The browser batches hits; the collector validates them here, enriches them server-side
 * (visitor id, channel, device, country) and writes them to a host-owned sink such as SigNoz.
 * Nothing in a hit identifies a person: no cookies in cookieless mode, no IP, no free text that
 * looks like an email address or phone number.
 */
import {
  string,
  number,
  boolean,
  object,
  array,
  optional,
  literal,
  union,
  int,
  minLength,
  maxLength,
  nonnegative,
  maximum,
  regex,
  refine,
  record,
  nullable,
  safeParse,
} from 'zod/mini';
import { containsContactPii } from './pii.js';

import {
  SITE_PROTOCOL_VERSION,
  SITE_MAX_HITS,
  SITE_MAX_BODY_BYTES,
  type SiteBatch,
} from './site-wire.js';
export * from './site-wire.js';

const noPii = refine<string>((value) => !containsContactPii(value));
const ts = number().check(nonnegative());
const path = string().check(minLength(1), maxLength(2048), regex(/^\/(?!\/)/), noPii);
const short = (max: number) => string().check(minLength(1), maxLength(max), noPii);
const campaignValue = string().check(minLength(1), maxLength(256), noPii);
const base = { ts, path };
const pageview = object({
  t: literal('pageview'),
  ...base,
  referrer: optional(string().check(maxLength(512), regex(/^https?:\/\/[^/?#\s]+\/?$/))),
  campaign: optional(record(string().check(regex(/^[a-z_]{2,32}$/)), campaignValue)),
  screen: optional(int().check(nonnegative(), maximum(20000))),
  lang: optional(string().check(maxLength(35), regex(/^[A-Za-z0-9-]+$/))),
  notFound: optional(boolean()),
});
const engagement = object({
  t: literal('engagement'),
  ...base,
  activeMs: int().check(nonnegative(), maximum(86_400_000)),
  scroll: int().check(nonnegative(), maximum(100)),
});
const interaction = object({
  t: literal('interaction'),
  ...base,
  kind: union([
    literal('cta'),
    literal('outbound'),
    literal('download'),
    literal('form_start'),
    literal('form_submit'),
    literal('copy'),
    literal('phone'),
    literal('email_link'),
  ]),
  target: short(512),
});
const vital = object({
  t: literal('web_vital'),
  ...base,
  metric: union([literal('LCP'), literal('CLS'), literal('INP'), literal('FCP'), literal('TTFB')]),
  value: number().check(nonnegative(), maximum(600_000)),
});
const error = object({
  t: literal('error'),
  ...base,
  message: short(300),
  source: optional(short(600)),
  pageChanged: optional(boolean()),
});
const propertyValue = nullable(union([short(256), number(), boolean()]));
const event = object({
  t: literal('event'),
  ...base,
  name: string().check(regex(/^[a-z][a-z0-9_]{0,39}$/)),
  properties: optional(
    record(string().check(minLength(1), maxLength(64), regex(/^[A-Za-z0-9_]+$/)), propertyValue),
  ),
});
const hit = union([pageview, engagement, interaction, vital, error, event]);
const batch = object({
  v: literal(SITE_PROTOCOL_VERSION),
  site: string().check(regex(/^[A-Za-z0-9_-]{3,64}$/)),
  mode: union([literal('cookieless'), literal('persistent')]),
  vid: optional(string().check(regex(/^[A-Za-z0-9_-]{8,64}$/))),
  hits: array(hit).check(minLength(1), maxLength(SITE_MAX_HITS)),
});

export type SiteBatchResult =
  | { ok: true; batch: SiteBatch; dropped: number }
  | { ok: false; reason: 'too_large' | 'not_json' | 'schema' };

/**
 * Validate a raw request body. Hits that fail on their own are dropped and counted, so one bad
 * hit (an error message containing an email address, say) does not lose the rest of the batch.
 */
export function parseSiteBatch(body: string): SiteBatchResult {
  if (typeof body !== 'string' || body.length > SITE_MAX_BODY_BYTES)
    return { ok: false, reason: 'too_large' };
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return { ok: false, reason: 'not_json' };
  }
  const input = raw as { hits?: unknown };
  if (!input || typeof input !== 'object' || !Array.isArray(input.hits))
    return { ok: false, reason: 'schema' };
  const hits = input.hits.slice(0, SITE_MAX_HITS).filter((entry) => safeParse(hit, entry).success);
  const dropped = Math.max(0, Math.min(input.hits.length, SITE_MAX_HITS) - hits.length);
  if (input.hits.length > SITE_MAX_HITS) return { ok: false, reason: 'schema' };
  const parsed = safeParse(batch, { ...input, hits });
  if (!parsed.success) return { ok: false, reason: 'schema' };
  return { ok: true, batch: parsed.data as SiteBatch, dropped };
}
