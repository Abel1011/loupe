// Static files: which file a GET request may read. Server-only (not exported
// from lib/index.js). The decision is pure; the server does the reading.

import path from 'node:path';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
};

const PAGES = { '/': '/index.html', '/screen': '/screen.html', '/lens': '/lens.html', '/simulator': '/simulator.html' };

export function contentTypeFor(ext) {
  return TYPES[ext.toLowerCase()] ?? 'application/octet-stream';
}

/**
 * Decides how to answer a GET for `urlPath` (path and optional query) under rootDir.
 * Returns { status: 200, filePath, contentType } | { status: 404 } | { status: 403 }.
 * 403 when the resolved path is outside rootDir; 404 when the path is inside
 * but is hidden (a segment starting with "."), or the caller finds no file.
 */
export function resolveStaticPath(urlPath, rootDir) {
  let pathname = String(urlPath).split('?')[0].split('#')[0];
  try {
    pathname = decodeURIComponent(pathname);
  } catch {
    return { status: 403 };
  }
  if (pathname.includes('\0')) return { status: 403 };
  if (PAGES[pathname]) pathname = PAGES[pathname];
  const root = path.resolve(rootDir);
  // Absolute paths (for example "C:\..." or "//server") resolve outside the root.
  const relative = pathname.replace(/^\/+/, '');
  if (path.isAbsolute(relative) || /^[a-zA-Z]:/.test(relative)) return { status: 403 };
  const filePath = path.resolve(root, relative);
  const fromRoot = path.relative(root, filePath);
  if (fromRoot.startsWith('..') || path.isAbsolute(fromRoot)) return { status: 403 };
  if (fromRoot === '') return { status: 404 };
  // Hidden files and folders (.git, .kiro, .env) are never served.
  if (fromRoot.split(path.sep).some((segment) => segment.startsWith('.'))) return { status: 404 };
  return { status: 200, filePath, contentType: contentTypeFor(path.extname(filePath)) };
}
