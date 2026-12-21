# SignalKit

A consent-aware ecommerce telemetry SDK for Next.js, Bun and SvelteKit. Shared typed events, automatic page/request instrumentation and provider adapters, with a platform-independent core.

**Status: published alpha `0.1.0-alpha.6`** (npm `alpha` and `latest` tags; `latest` follows the newest alpha until the first stable release). Tested runtime evidence and limits are listed in [compatibility](docs/COMPATIBILITY.md). No hosted dashboard or collector required by the SDK.

[![SignalKit demo: consent, navigation, cart and API outcomes](docs/assets/demo.gif)](https://techinjectindia.github.io/signal-kit/demo.mp4)

The clip uses local recorders: grant consent, navigate, add to cart, call an API, then withdraw consent. No advertising provider receives these demo events.

[Website](https://techinjectindia.github.io/signal-kit/) · [Technical guides](https://techinjectindia.github.io/signal-kit/guides/) · [First contributions](https://github.com/TechInjectIndia/signal-kit/labels/good%20first%20issue)

## Try the local labs

```sh
# Contributors: Bun 1.4.4 or newer. Client apps can use any package manager.
git clone --branch main https://github.com/TechInjectIndia/signal-kit.git
cd signal-kit
bun install --frozen-lockfile
bun run build
bun run dev
# http://localhost:3100 — consent controls and local inspector
bun run dev:bun
# http://localhost:3200 — API and signed payment fixture
```

Use `bun run dev:sveltekit` or `bun run dev:site` for those hosts; `bun run dev:all` runs every example and the site through Turbo. The examples use local recorders and synthetic data. The Next lab starts with all consent denied and configures GA4, Meta Pixel and Clarity with fake public IDs to show adapter outcomes after consent; those outcomes do not verify a real account. The Bun fixture uses synthetic host consent and SQLite order/outbox persistence; real hosts supply their own order state and consent.

## Connections dashboard

Open `/connections` in the Next.js lab to see configured event providers, consent blocks, send outcomes and counters. Embed the same portable view inside your app with `@techinject/browser/dashboard`. It reads the existing SDK instance and updates without polling. No credentials, payloads or extra provider requests are used. See [dashboard setup](docs/CONNECTIONS-DASHBOARD.md).

## What is included

- 17 predefined ecommerce (including cart, checkout, refund, list and wishlist events), lead, search and account events with runtime schemas and provider mappings. Providers with no mapping for an event report `skipped`, not an error.
- Consumer-defined events registered once through `defineEvent` and the root `events` option, sharing consent, privacy and delivery handling.
- Browser initial/navigation pages and fetch/XHR failures, status and duration.
- Bun incoming handler and server outbound fetch instrumentation with trace correlation.
- Next React root provider and separate Node OpenTelemetry registration for automatic framework requests.
- GA4, Meta Pixel/CAPI stable event IDs, optional Clarity and OTLP HTTP JSON.
- Denied consent defaults, withdrawal hooks, safe fields/routes, bounded dispatch and per-provider diagnostics.
- Added in 0.1.0-alpha.6, fixture-tested only: server-side GA4 Measurement Protocol purchases, per-call server consent and context, an opt-in consent-time page view, an opaque host user key (`setUser`) and browser `getProviderIds()`. See [integration](packages/features/signals/INTEGRATION.md#commerce-lifecycle-events-and-outcomes).
- GA4 channel attribution (UTMs, gclid/wbraid, msclkid, fbclid, referrer host), opt-in first/last-touch visit source, and Search Console/Bing Webmaster query clients; see the [attribution guide](docs/growth/articles/ads-utm-search-attribution.md).
- Site analytics for content and lead sites: visits, engagement, CTAs and forms, page speed, errors, AI and search crawler reads and search queries, to a collector and SigNoz you host ([guide](docs/SITE-ANALYTICS.md), unreleased).
- Signed Razorpay reference webhook, trusted order checks and durable replay-tested outbox.

Marketing providers receive page/business events; technical requests go to configured observability. Purchases must come from verified host state. Runtime tracking is best effort; the host owns consent, durable retry and business correctness. Third-party scripts require their own privacy/masking settings. No credentials belong browser configuration.

```ts
await signals.track({
  name: 'purchase',
  eventId: persistedOrder.eventId,
  properties: {
    transaction_id: persistedOrder.id,
    currency: 'INR',
    value: 450,
    items: [{ item_id: 'notebook', price: 450, quantity: 1 }],
  },
});
```

Contact/custom event examples require explicit root registration; see [consumer event setup](packages/features/signals/INTEGRATION.md#register-consumer-defined-events-once).

The owner-selected package scope is `@techinject`; all nine packages are published as `0.1.0-alpha.6` on the `alpha` tag. Pin this exact version or use the workspace. See the [integration guide](packages/features/signals/INTEGRATION.md) for provider settings and limitations.

## Platform availability

The SDK is designed around platform-independent contracts. Next.js, Bun and SvelteKit are the current alpha integrations; the dedicated integrations below are **coming soon**, pending development. No release dates are committed. Planned platforms do not yet have verified installation recipes or native SDKs.

| Platform                          | Status             | Integration scope                                                     |
| --------------------------------- | ------------------ | --------------------------------------------------------------------- |
| Next.js App Router (Node runtime) | Available in alpha | Browser provider and separate Node instrumentation; examples below    |
| Bun                               | Available in alpha | Wrapped incoming handlers and explicit outbound fetch; examples below |
| SvelteKit 3 / Svelte 5 (Node)     | Available in alpha | Browser lifecycle and isolated Node request hooks                     |
| Hono                              | Coming soon        | Framework adapter and integration examples                            |
| Astro                             | Coming soon        | Framework adapter and integration examples                            |
| Node.js (standalone)              | Coming soon        | Dedicated generic server integration and examples                     |
| HTML / vanilla JavaScript         | Coming soon        | Standalone browser setup and integration examples                     |
| Django (Python)                   | Coming soon        | Native Python SDK and framework adapter                               |
| Laravel (PHP)                     | Coming soon        | Native PHP SDK and framework adapter                                  |
| FastAPI                           | Coming soon        | Dedicated integration and examples pending development                |
| Spring Boot                       | Coming soon        | Dedicated integration and examples pending development                |
| Express                           | Coming soon        | Dedicated integration and examples pending development                |
| NestJS                            | Coming soon        | Dedicated integration and examples pending development                |
| CodeIgniter                       | Coming soon        | Dedicated integration and examples pending development                |
| Vue                               | Coming soon        | Dedicated integration and examples pending development                |
| Angular                           | Coming soon        | Dedicated integration and examples pending development                |
| Fastify                           | Coming soon        | Dedicated integration and examples pending development                |

The portable browser/server building blocks already exist, but that does not establish support for the coming-soon hosts. Next Edge remains deferred and unsupported.

[Web integrations and platform roadmap](https://techinjectindia.github.io/signal-kit/integrations/) · [Full integration documentation](packages/features/signals/INTEGRATION.md)

## Integration examples

[Choose your platform](https://techinjectindia.github.io/signal-kit/docs/) · [Next.js guide](https://techinjectindia.github.io/signal-kit/docs/nextjs/) · [Bun guide](https://techinjectindia.github.io/signal-kit/docs/bun/) · [Complete integration guide](packages/features/signals/INTEGRATION.md) · [Next.js lab](examples/nextjs) · [Bun lab](examples/bun)

Build the workspace first using the commands above. For a fresh external test project, run `bun run release:prepare`, then `node artifacts/<version>/install-local.mjs /path/to/fresh-consumer`, where `<version>` is the workspace package version. That installer refuses to overwrite an existing package.json; existing applications need the nine local tarballs and matching local package overrides described in the [alpha install plan](docs/releases/0.1.0-alpha.1.md). To install from the registry instead, pin the exact published version.

### Configure the Next.js client provider

Replace the public GA4 measurement ID with your own. Consent begins denied; enable it through your host consent manager. Never put server credentials here.

**app/providers.tsx**

```tsx
'use client';
import { SignalKitProvider, createGA4Provider } from '@techinject/nextjs';

const config = {
  providers: [createGA4Provider({ measurementId: 'G-YOURID' })],
  consent: { analytics: false, marketing: false, observability: false },
};

export function Providers({ children }: { children: React.ReactNode }) {
  return <SignalKitProvider config={config}>{children}</SignalKitProvider>;
}
```

### Wire the Next.js root layout

Use the Providers client component shown above. Mount it once around the application; keep this root layout a server component.

**app/layout.tsx**

```tsx
import type { ReactNode } from 'react';
import { Providers } from './providers';

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
```

### Apply consent and track an add-to-cart event

Synthetic interaction example: consent stays denied until the visitor clicks Allow. In production, replace the demo buttons with your consent manager and persist its choices. Call track after the host cart update succeeds. This uses the GA4 provider configured above; no server secret is needed.

**app/cart-demo.tsx**

```tsx
'use client';
import { useSignals } from '@techinject/nextjs';

export function CartDemo() {
  const signals = useSignals();
  return (
    <>
      <button
        onClick={() =>
          signals.setConsent({
            analytics: true,
            marketing: false,
            observability: false,
          })
        }
      >
        Allow analytics
      </button>
      <button
        onClick={() =>
          signals.setConsent({
            analytics: false,
            marketing: false,
            observability: false,
          })
        }
      >
        Withdraw analytics
      </button>
      <button
        onClick={async () => {
          const outcomes = await signals.track({
            name: 'add_to_cart',
            properties: {
              currency: 'INR',
              value: 450,
              items: [{ item_id: 'notebook', price: 450, quantity: 1 }],
            },
          });
          console.log(outcomes); // Safe SDK outcomes; not proof of attribution.
        }}
      >
        Record demo add to cart
      </button>
    </>
  );
}
```

### Enable Next.js Node request telemetry

Set SIGNALKIT_OTEL_ENABLED=true and OTEL_EXPORTER_OTLP_ENDPOINT in server-only host configuration to enable this. Use your own OTLP collector and its credentials. This global framework tracing is host-owned and independent of browser consent; retain an existing tracing setup instead of registering twice. Next Edge is unsupported.

**instrumentation.ts (project root, or src/ when using src/app)**

```ts
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.SIGNALKIT_OTEL_ENABLED === 'true') {
    const { registerNextInstrumentation } = await import('@techinject/nextjs-server');
    registerNextInstrumentation({ serviceName: 'shop-nextjs' });
  }
}
```

### Run Bun API tracking without a collector

Save this file inside the built workspace and run bun trace-demo.ts from examples/bun. Visit http://localhost:3300/orders/demo to see a local request record with /orders/:id. Observability is enabled for this synthetic fixture; production hosts supply their own policy. Wrap each routes-table handler too, because those bypass fallback fetch.

**examples/bun/trace-demo.ts**

```ts
import { createServerSignals } from '@techinject/server';
import { instrumentBunFetch } from '@techinject/bun';

const signals = createServerSignals({
  consent: { analytics: false, marketing: false, observability: true },
  observer: {
    record(record) {
      console.log(record);
    },
  },
  excludeUrls: ['/health'],
});
const server = Bun.serve({
  port: 3300,
  fetch: instrumentBunFetch(
    signals,
    (request) => {
      const path = new URL(request.url).pathname;
      if (path === '/health') return Response.json({ ok: true });
      if (path.startsWith('/orders/')) return Response.json({ ok: true });
      return new Response('Not found', { status: 404 });
    },
    (request) => (new URL(request.url).pathname.startsWith('/orders/') ? '/orders/:id' : undefined),
  ),
});
process.on('SIGINT', async () => {
  server.stop();
  await signals.flush();
  signals.dispose();
  process.exit(0);
});
```

For GA4, disable Enhanced Measurement automatic history page changes when SignalKit emits pages. Denied pages are dropped without replay. For a current-page event after consent, set `pageOnConsent: true` in the browser config (one new page view for the newly granted category, unreleased) or explicitly call `signals.page()` after updating consent, not both. Browser fetch/XHR observations also need observability consent and a configured observer.

For verified purchases and server-only Meta CAPI, follow the [purchase guide](https://techinjectindia.github.io/signal-kit/guides/nextjs-purchase-tracking/) and [shared Meta event ID guide](https://techinjectindia.github.io/signal-kit/guides/meta-pixel-capi-event-ids/).

## Verify and contribute

```sh
bun run check
bun run format:check
bun run build
bun run typecheck
bun run test
bun run test:boundaries
bun run test:packages
bun run test:bundle
bunx playwright install chromium
bun run test:e2e
bun run test:next-otel
```

Local socket tests require permission to listen on localhost. Each leaf owns build, types and tests. Root Turbo delegates and caches builds; runtime tests are uncached. Prettier enforces consistent source and documentation formatting; the text-format script remains available for basic text hygiene. Read [contributing](CONTRIBUTING.md), [maintenance](docs/MAINTAINING.md) and [governance](GOVERNANCE.md).

[PRD](docs/PRD.md) · [architecture](docs/ARCHITECTURE.md) · [FRD](docs/frd/signals.md) · [design](packages/features/signals/DESIGN.md) · [roadmap](docs/ROADMAP.md)

Report bugs through issue templates. For vulnerabilities use [private vulnerability reporting](https://github.com/TechInjectIndia/signal-kit/security/advisories/new); never post credentials or customer payloads. [Security policy](SECURITY.md) · [support](SUPPORT.md) · [code of conduct](CODE_OF_CONDUCT.md)

MIT licensed. GA4/Meta/Clarity and collector accounts remain governed by their providers' terms. No live attribution, provider dedup or universal framework support claim.

## Public website

[SignalKit website](https://techinjectindia.github.io/signal-kit/) explains the SDK, quickstart, integrations and FAQs. Static HTML/CSS source lives in apps/site, separate from the local noindex lab. Build/preview with bun run --filter @signalkit/site build/dev. See [site operations](docs/PUBLIC-SITE.md) for canonical URL, deployment and discovery details.

## Alpha and pilot participation

[Alpha review and install plan](docs/releases/0.1.0-alpha.1.md) · [Pilot developer handoff](docs/growth/PILOT-GUIDE.md) · [Maintenance routine](docs/growth/MAINTAINER-SOP.md). Report a concrete installation problem; stars are welcome, but real usage and useful feedback matter more.

[SvelteKit guide](https://techinjectindia.github.io/signal-kit/docs/sveltekit/) · [SvelteKit local lab](examples/sveltekit/README.md)

## Versioned releases and upgrades

All nine @techinject packages share a Changesets version and changelog process. npm trusted publishing and the versioned browser CDN bundle are prepared; npm account access is verified; initial publication is verified; trusted publisher activation remains pending. Existing deployments never silently pull SDK updates. See [upgrade instructions for every platform](docs/UPGRADING.md) and [maintainer release setup](docs/RELEASING.md).

## Observability backends (unreleased)

Use the existing OTLP exporter with configurable endpoints and authentication for local or cloud SigNoz and Grafana-compatible backends. A host-owned Sentry SDK bridge adds sanitized error reports, and observer composition lets errors and traces use different destinations. See [setup](docs/CLOUD-OBSERVABILITY.md). Sentry/composition additions are not yet published; live ingestion and deployed serverless behavior remain unverified.
