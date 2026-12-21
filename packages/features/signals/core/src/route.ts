/** Route template with identifiers, emails and long segments redacted; no query or fragment. */
export function safeRoute(url: string | URL, routeTemplate?: string): string {
  try {
    const raw = String(routeTemplate ?? url);
    // Strip layout route groups like /(marketing) or /(app)
    const cleaned = raw.replace(/\/\([^)]+\)/g, '');
    const path = new URL(cleaned || '/', 'http://signalkit.invalid').pathname;
    return (
      path
        .split('/')
        .filter((segment) => !/^\([^)]+\)$/.test(segment))
        .map((segment) => {
          let decoded: string;
          try {
            decoded = decodeURIComponent(segment);
          } catch {
            return ':redacted';
          }
          if (decoded.includes('@') || decoded.length > 64) return ':redacted';
          // MongoDB ObjectID (24 hex characters)
          if (/^[0-9a-f]{24}$/i.test(decoded)) return ':id';
          // Stripe ID (cs_..., pi_..., ch_..., cus_..., etc.)
          if (/^(cs|pi|ch|cus|sub|in|evt|tok)_[a-zA-Z0-9_]{8,}$/i.test(decoded)) return ':id';
          // CUID (starts with c, 24 alphanumeric characters)
          if (/^c[0-9a-z]{24}$/i.test(decoded)) return ':id';
          return segment;
        })
        .join('/')
        .replace(/\/[0-9]+(?=\/|$)/g, '/:id')
        .replace(/\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?=\/|$)/gi, '/:id')
        .slice(0, 2048) || '/'
    );
  } catch {
    return '/';
  }
}
