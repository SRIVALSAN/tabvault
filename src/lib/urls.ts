/**
 * URL rules: which tabs are eligible to be saved, and how URLs are compared
 * for duplicate detection.
 */

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:', 'file:', 'ftp:']);

/** Returns true for regular web pages that can be saved and reopened later. */
export function isSavableUrl(url: string | undefined | null): url is string {
  if (!url) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  // Excludes chrome://, chrome-extension://, devtools://, edge://, about:,
  // view-source:, data:, blob:, javascript:, chrome-untrusted:// and friends.
  return ALLOWED_PROTOCOLS.has(parsed.protocol);
}

/** Normalises a URL for "is this already open?" comparisons. */
export function normalizeUrl(url: string): string {
  try {
    const u = new URL(url);
    u.hash = '';
    const host = u.host.replace(/^www\./, '');
    let path = u.pathname;
    if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
    // Treat http and https as the same page.
    const proto = u.protocol === 'http:' || u.protocol === 'https:' ? 'web:' : u.protocol;
    return `${proto}//${host}${path}${u.search}`;
  } catch {
    return url;
  }
}

/** Local, network-free favicon via Chrome's `_favicon` endpoint (needs the "favicon" permission). */
export function faviconSrc(pageUrl: string, size = 32): string {
  const u = new URL(chrome.runtime.getURL('/_favicon/'));
  u.searchParams.set('pageUrl', pageUrl);
  u.searchParams.set('size', String(size));
  return u.toString();
}
