export const EMAIL_LIKE = /[^\s@]+@[^\s@]+/;
export const PHONE_LIKE = /\+?\p{Nd}(?:[\s().-]*\p{Nd}){9,}/u;
/** Reject contact details in free-text event fields, including common URL-encoded forms. */
export function containsContactPii(value: string): boolean {
  let candidate = value;
  for (let pass = 0; pass < 3; pass++) {
    if (EMAIL_LIKE.test(candidate) || PHONE_LIKE.test(candidate)) return true;
    try {
      const decoded = decodeURIComponent(candidate);
      if (decoded === candidate) break;
      candidate = decoded;
    } catch {
      break;
    }
  }
  return false;
}
/** Whole-value separator-formatted phone numbers such as 202-555-0100 or 91.98765.43210. */
export const FORMATTED_PHONE = /^\p{Nd}{1,4}(?:[.-]\p{Nd}{1,5}){2,4}$/u;
/**
 * Identifier fields (SKUs, order and checkout references) may legitimately hold long digit runs,
 * so they skip the free-text phone heuristic. They still reject email-like values, `+` prefixes,
 * whitespace, parentheses and whole-value separator-formatted phone numbers, including common
 * URL-encoded forms.
 */
export function containsIdentifierPii(value: string): boolean {
  let candidate = value;
  for (let pass = 0; pass < 3; pass++) {
    if (
      EMAIL_LIKE.test(candidate) ||
      candidate.startsWith('+') ||
      /[\s()]/u.test(candidate) ||
      (FORMATTED_PHONE.test(candidate) && candidate.replace(/\D/g, '').length >= 10)
    )
      return true;
    try {
      const decoded = decodeURIComponent(candidate);
      if (decoded === candidate) break;
      candidate = decoded;
    } catch {
      break;
    }
  }
  return false;
}
/** Property keys whose string values (or string array entries) follow the identifier rule. */
export const IDENTIFIER_KEYS = new Set([
  'item_id',
  'transaction_id',
  'checkout_id',
  'payment_attempt_id',
  'item_list_id',
  // Predefined Meta projections.
  'order_id',
  'content_ids',
]);
