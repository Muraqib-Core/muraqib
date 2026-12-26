/**
 * The Muraqib mark (an eye drawn with code brackets) as a favicon for the HTML reports.
 * It is inlined as a data URI so a report stays a single file with no network access.
 * Keep in step with `docs/assets/logo.svg`.
 */
export const LOGO_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" rx="26" fill="#0e0e10"/>' +
  '<g fill="none" stroke="#f4f4f5" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"><path d="M40 29 9 60l31 31"/><path d="M80 29l31 31-31 31"/></g>' +
  '<circle cx="60" cy="60" r="20" fill="#E7A141"/><circle cx="67" cy="53" r="6" fill="#0e0e10"/></svg>';

/** `<link rel="icon">` element for the `<head>` of a generated HTML report. */
export const FAVICON_LINK = `<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,${encodeURIComponent(LOGO_SVG)}">`;
