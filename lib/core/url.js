// Join URL: the address the join QR code encodes.
//
// Phones need HTTPS for the camera, so on a phone the lens page is opened
// through a user-run tunnel (for example `cloudflared tunnel --url
// http://localhost:3000`). The screen page receives the tunnel's public URL
// as `?public=https://...` and builds the join URL on it.

export function isValidHttpsUrl(s) {
  if (typeof s !== 'string' || s.length === 0) return false;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' && u.hostname.length > 0;
  } catch {
    return false;
  }
}

/**
 * Builds the join URL for a room.
 * publicParam: the screen page's `public` parameter, or null/undefined when absent.
 * lensPath: the lens page's path (default /lens), for apps whose lens is a page of their own.
 * appPath: added as the `app` parameter when given.
 * Returns { url } or, when publicParam is present but not an HTTPS URL,
 * { url (on the own origin), error }.
 */
export function buildJoinUrl({ ownOrigin, publicParam, roomId, appPath = null, lensPath = '/lens' }) {
  let base = new URL(ownOrigin).origin;
  let error;
  if (publicParam !== null && publicParam !== undefined) {
    if (isValidHttpsUrl(publicParam)) base = new URL(publicParam).origin;
    else error = `Invalid "public" parameter: ${JSON.stringify(String(publicParam))} is not an HTTPS URL. The join link uses ${base} instead.`;
  }
  const url = new URL(lensPath, base);
  url.searchParams.set('room', roomId);
  if (appPath) url.searchParams.set('app', appPath);
  return error ? { url: url.href, error } : { url: url.href };
}
