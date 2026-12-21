# Roadmap

Status: Local v1 built. Foundation/core/browser/Next/Bun/providers implemented; production release gates remain in compatibility and maintenance docs. Future integrations below remain proposals.

## Foundation

- OSS license, contributor policies, documentation, CI, and maintainer workflow.
- Connect public repository and enable its operational settings.

## First vertical slice

- Review event contracts, consent behavior, and destination outcomes.
- Implement verified purchase tracking with Meta Pixel/CAPI and a host-idempotency example.
- Add contract/runtime checks and explicit provider-verification steps.

## Automatic instrumentation and ecommerce

- Next.js page lifecycle, browser API telemetry, and server instrumentation.
- Bun request instrumentation with runtime-specific tests.
- GA4 mappings and product/cart/checkout events.
- Consent, duplicate instrumentation, failure, sampling, and diagnostic checks.

## Optional integrations

- Clarity and OTel/OTLP correlation based on measured use.
- Publish reproducible Next.js and Bun examples and compatibility evidence.

## Site analytics, SEO and AI visibility (in progress)

- Lead-site capture, host-mounted collector and OTLP log sink for self-hosted SigNoz (unreleased; see SITE-ANALYTICS.md).
- AI and search crawler records; Search Console and Bing rows in the same store.
- Next: verified crawler IP ranges, saved SigNoz dashboards, funnel and goal definitions, live ingestion evidence.

## Later

SvelteKit, Hono, Astro, Python/Django, and PHP/Laravel after demand and maintenance capacity are demonstrated. Native Python/PHP runtime instrumentation requires separate SDKs.
