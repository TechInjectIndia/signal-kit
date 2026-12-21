# SignalKit product requirements

Status: Build baseline. Scope recorded from founder decisions and explicit end-to-end build authorization on 2026-10-05. Detailed implementation defaults are documented engineering decisions, not separately approved product requirements.
Owner: SignalKit maintainer team / Sumeet Singh.

## Goal and users

Reduce repeated ecommerce instrumentation and debugging effort for developers. Priorities: internal delivery savings, agency credibility/leads, direct revenue, then OSS recognition.

## Agreed scope

- Open-source, platform-independent design; first integrations are Next.js and Bun servers.
- Automatic initial page/navigation tracking and supported browser/server API instrumentation.
- Explicit typed product_view, add_to_cart, begin_checkout, and purchase events.
- GA4 and Meta Pixel/CAPI; optional Clarity and OTel/OTLP correlation.
- Consent integration, safe payloads, consistent event IDs, failure isolation, and useful diagnostics.
- Razorpay payment/webhook example; the SDK does not become a payment processor.

## Core journeys

1. Developer selects providers, configures public/server settings separately, and supplies consent state.
2. Developer initializes once per runtime; supported technical activity is captured without per-route calls.
3. Application emits business events using a consistent contract.
4. Host verifies purchase and controls persistent idempotency; browser/server copies share one event ID.
5. Developer inspects validation, routing, consent, and dispatch, then verifies provider behavior separately.

## Product rules

- Route page/business analytics to marketing providers; route request/error telemetry to observability.
- Do not infer purchase from a page URL or HTTP 200.
- Never use trace IDs as purchase deduplication keys. Webhooks may begin new traces.
- Default exclusion of request/response bodies, credentials, query strings, and raw PII.
- Normalize dynamic request routes. Exclude telemetry endpoints to avoid capture loops.
- Propagate trace context only to allowlisted application origins.
- Respect consent changes and document pending-event behavior before implementation.
- Tracking failures must not break checkout; bounded resources and visible outcomes are required.
- Avoid duplicate page views, duplicate instrumentation, and conflicts with existing OTel.

## Non-goals for first release

Hosted dashboards, hosted collection service, SDK-owned identity or group APIs (an optional opaque host user key forwarded under consent is in scope; see the 19 November 2026 amendment), extra ad networks, native Python/PHP SDKs, and unverified edge support.

## Acceptance evidence required before release

- Next.js initial and client-navigation page views each emit once when configured and consented.
- Bun incoming requests record safe normalized route, method, status, and duration.
- Failed browser/server requests are observable without unsafe payloads.
- Allowed browser-to-server trace propagation works; denied origins receive no added context.
- Verified purchase mapping preserves event IDs through browser/server copies and retries.
- Host idempotency example prevents repeated business emissions across webhook replays.
- Consent denial/withdrawal, invalid data, provider rejection, and blocked scripts have explicit outcomes.
- Another developer can install from documentation with recorded time and assistance.
- Tests state whether they are contract, runtime, sandbox, or live-provider evidence.

## Implementation defaults and remaining evidence

Implemented defaults: three denied-by-default consent categories, dropped preconsent events with no replay, bounded best-effort dispatch, explicit typed business events, automatic page/fetch/XHR tracking, and separate browser/server adapters. Packages use the owner-selected `@techinject` scope and are published as npm alphas. See architecture, FRD, compatibility and integration guide for exact behavior. Live provider delivery/attribution, real SigNoz collector ingestion, independent developer setup-time remain release evidence requirements. Browser SDK bundle now has a measured 30kB gzip budget; see compatibility.

## Implemented review extension — pending product acceptance

The review extension kept the original predefined events `page_view`, `product_view`, `add_to_cart`, `begin_checkout`, `purchase`, `generate_lead`, `search`, `sign_up` and `login`; the 19 November 2026 amendment below brings the total to 17. Consumer-defined events are registered once at the app root through `defineEvent` and `createSignals({ events: [...] })`; `phone_click`, `whatsapp_click` and generic `custom_event` are app-owned examples. Contact events may carry a non-identifying `channel` (`phone` or `whatsapp`); event contracts exclude raw phone numbers, destinations, and user IDs. Purchases still originate from verified server state, not a browser button. The B5 LLD was approved for implementation before this registry change.

The consumer-defined `custom_event` example maps a validated, non-identifying `action` name across GA4, Meta Pixel/CAPI and Clarity. The local Next lab shows each configured provider's SDK outcome using fake public IDs; those outcomes are not provider delivery or attribution proof.

The review-extension free-text fields reject email- and phone-like values before provider dispatch. Hosts must use non-identifying labels and avoid sending other personal data in event fields.

The PR also adds a Bun declarative-routes wrapper and an experimental standalone browser bundle. The Bun host must pass its routes table through the wrapper to capture those handlers. The browser bundle starts with all consent categories denied; the host consent banner applies the visitor's choices through `window.signals.setConsent(...)`. No script attribute grants consent. Automatic hash-route tracking is opt-in and only recognizes `#/` and `#!/` routes. Ordinary anchors do not create page views. Provider URL metadata drops query strings and fragments by default; forwarding attribution parameters requires a separate product decision. These behaviors do not extend verified platform support beyond the compatibility matrix.

## Public website amendment — 2026-10-06

User authorized a static site for organic discovery. Developer visitors should understand what SignalKit is, supported use cases, how to try it, provider/consent boundaries and current evidence. Public overview, quickstart, integrations and FAQ are crawlable complete HTML with metadata and semantic structured data. Search rankings, indexing and generated-answer citations are not promised. Public canonical URL remains owner-configurable. Local labs remain noindex. No lead form, account, tracking scripts or new backend is needed.

## SvelteKit adapter extension

Owner-authorized addition, 12 October 2026: separate SSR-safe browser lifecycle and Node server-hook packages, plus a SvelteKit 3/Svelte 5 consumer lab. Browser mount/dispose retains consent/page/request semantics. Server handle/handleFetch uses route templates, isolated per-request config and framework fetch transport. Preserve responses, errors and browser/server import boundaries; no new hosted application or provider support. Node only; Kit 2/Edge remain unverified. Acceptance: leaf tests, independent package exports, browser boundary, real production SSR/navigation/consent/API trace checks.

## Host connections dashboard — 12 October 2026

Owner requested a simple dashboard inside each consuming app. Reuse the existing SDK instance: core exposes copied connection snapshots and isolated subscriptions; an optional browser/dashboard subpath renders them without polling or provider probes. Show event-provider configuration, current consent, bounded aggregate counters, latest SDK outcome and time. Never retain payloads, event IDs, raw errors, endpoints or credentials. Configuration is not connectivity; completed sends do not prove delivery or attribution. Counts are per instance, in memory; technical Observer status and cross-request/server aggregation are outside this first version. The host owns authentication and any server-to-browser snapshot endpoint. Next lab includes a noindex /connections consumer page. Verify failure/timeout/denial, duplicate names, mutation isolation, cleanup, safe rendering and real mobile navigation.

## Observability backend extension — 13 October 2026

Owner requested Sentry and Grafana support, clarifying that cloud and self-hosted deployments should share one implementation. Use the existing generic OTLP trace exporter for SigNoz and Grafana-compatible backends with host-configured endpoints and authentication headers. Add a separate Sentry error bridge and observer composition; do not introduce cloud-specific SDK factories.

Maintain consent controls, bounded exports, isolated failures and server-only credentials. Preserve the exclusion of raw exception messages, stacks, request bodies and user data. Host-owned Sentry instrumentation remains separate from SignalKit-controlled events. Test local/cloud endpoint and header mapping, safe event construction, lifecycle and export deadlines. Account provisioning, live ingestion, deployment and npm publication are outside this change.

## Local connections observability catalog — 13 October 2026

Owner requested visibility of the new integrations on the local /connections page. The portable dashboard accepts optional host-declared observability metadata and renders Sentry, Grafana and SigNoz separately from event-provider outcomes. Next.js and SvelteKit labs list these as not configured because their observers are synthetic. Backend labels and setup guidance are fixed, while configuration/policy flags are supplied by the host. No credentials, endpoints, provider objects, health probes or invented delivery counters are exposed. Existing two-argument dashboard calls remain supported. Configuration is unverified host information, not evidence of a connection.

## Attribution and search-source extension — 4 November 2026

Owner requested correct UTM, Google/Microsoft/Meta ad click and web-search source tracking for consumer apps. Scope: the GA4 adapter keeps allowlisted campaign and click parameters on page_location and the referrer host on page_referrer so provider-side channel grouping works; an opt-in first-party first/last-touch visit source (channel, source, medium, campaign, paid-search keyword, click IDs, landing path) captured on landing, stored only under the host's chosen consent category and exposed to the host for its own order records; server-only Google Search Console and Bing Webmaster Tools query clients with host-supplied credentials; a public tutorial covering routing, rendering and no-code platform settings. Out of scope: Google Ads/Microsoft UET conversion tags, server-side click-ID conversion upload, any SDK-owned OAuth flow or credential storage, keyword inference for organic search (engines do not expose it) and live attribution proof.

Consumer-defined events share schema validation, unknown-field stripping, privacy checks, consent, bounded dispatch, event IDs and provider fan-out with predefined events. Definitions cannot override predefined events or impersonate their provider names. A configured consented provider without a consumer mapping reports an explicit `skipped` outcome with reason `event_mapping_missing` (changed from `invalid` on 19 November 2026). No denied event is replayed.

## Commerce lifecycle, identity hook and server GA4 — 19 November 2026

Owner-approved change set from the analytics audit, released in 0.1.0-alpha.6. Detailed engineering choices are documented decisions; the owner decisions are listed here.

Decisions:

- D1. The SDK predefines 17 events. The original nine are joined by `remove_from_cart`, `view_cart`, `add_shipping_info`, `add_payment_info`, `refund`, `view_item_list`, `select_item` and `add_to_wishlist`. Consumer events may not reuse these names or their provider names.
- D2. Checkout and payment correlation is host supplied: optional `checkout_id`, `payment_attempt_id` and `customer_type` (`guest` or `registered`). The SDK never creates them.
- D3. Sessions belong to the vendors. The SDK keeps no session of its own.
- D4. The non-goal "universal identity/group APIs" is narrowed to "no SDK-owned identity". An optional opaque host user key (`setUser`, `resetUser`) is forwarded to providers only while their consent category is granted, never as an event property and never as an email, phone number or name.
- D5. GA4 purchases can be sent from the server through the Measurement Protocol. When that provider is enabled, GA4 `purchase` is server only and the browser copy is dispatched to every browser provider except GA4, by provider name.
- D6. A fresh `page_view` on consent (`pageOnConsent`) is opt-in. It is a new event for the current route, not a replay; denied events are still never queued.
- D7. Basic Google consent mode is kept. Advanced consent mode (cookieless pings before consent) is a host and legal decision the SDK does not make.
- O1. Identifier fields skip the bare-digit phone heuristic so numeric SKUs and order numbers are not dropped, while email-like, `+`-prefixed, whitespace and formatted phone values are still rejected.
- O2. Meta has no equivalent for `remove_from_cart`, `view_cart`, `add_shipping_info`, `refund` and list events; they report `skipped`.
- O3. `product_view` with an empty item list stays accepted. The deprecated single-item shape is accepted and normalised.
- O4. Provider script preload on consent (`preloadProviders`) is opt-in and off by default. It is a recorded exception to "scripts load only for allowed provider dispatch".
- O5. Pixel advanced matching and `external_id` are deferred and unsupported in this release.
- O8. Attaching landing campaign parameters to the consent-time GA4 hit (`landingParams`) stays off by default.
- O9. The `categories` track option is public API.

New behavior in scope: a `skipped` outcome; per-call server `consent`, `context`, `categories` and `providers`; browser `getProviderIds`; `getAttribution()` returning nothing while the attribution category is denied; a `debug` duplicate-event warning; Meta CAPI per-call matching data and source URL; GA4 `page_location` following the tracked route.

Not in scope: SDK-owned sessions, Pixel advanced matching, hosted storage, payment verification, consent management, and any claim of live delivery or attribution.

Evidence still required before any live claim: GA4 DebugView for the corrected `gtag` command shape, `user_id`, consent-time attribution and Measurement Protocol acceptance; Meta Test Events for deduplication, `AddPaymentInfo` and `AddToWishlist`. Current evidence is fixture, jsdom, injected-transport and local Playwright only. See [compatibility](COMPATIBILITY.md) and [upgrade notes](UPGRADING.md).

## Site analytics, AI crawlers and search — 21 December 2026 (owner request)

Owner requested SignalKit cover content and lead sites (no cart) with first-party measurement the host owns, as the start of the planned SEO and AI visibility phases. Scope: automatic visit, engagement, interaction, page speed and error capture in the browser; a host-mounted collector handler (not a hosted service) that derives a cookieless daily visitor id and adds source, device and country; AI and search crawler records from edge or server code; Search Console and Bing rows in the same store; OTLP logs as the default sink so a self-hosted SigNoz holds the data. Consent stays host-owned and denied by default; no contact details, IPs or stored user agents. See [site analytics](SITE-ANALYTICS.md).
