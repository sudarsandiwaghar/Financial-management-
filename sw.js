/*
 * ============================================================================
 * KTPL Financial Management Portal — Progressive Web App Service Worker
 * ============================================================================
 *
 * Security & Offline Guarantees:
 * - Caches ONLY non-sensitive static app-shell assets.
 * - NEVER caches /__api responses, financial/supplier/PO/bill records,
 *   uploaded Drive/workbook files, public PO QR verification responses (?verify=),
 *   OAuth callbacks, or any response carrying Set-Cookie / private / no-store.
 * - Fails closed when offline for any API/server request without fabricating
 *   success or queueing unverified financial mutations.
 * - Supports safe user-confirmed release updates via SKIP_WAITING.
 */

'use strict';

var KTPL_SW_CACHE_PREFIX = 'ktpl-shell-';
var KTPL_SW_CACHE_VERSION = 'v1';
var KTPL_SW_CACHE_NAME = KTPL_SW_CACHE_PREFIX + KTPL_SW_CACHE_VERSION;

var STATIC_SHELL_ALLOWLIST = [
  '/',
  '/preview.css',
  '/preview.js',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
  '/favicon.png',
  '/favicon.ico'
];

var BLOCKED_SENSITIVE_QUERY_KEYS = [
  'verify',
  'gsn',
  'vt',
  'rev',
  'token',
  'code',
  'state',
  'poverify',
  'download',
  'sheet'
];

function isSupportedSecureSwOrigin_(originStr) {
  try {
    var u = new URL(originStr);
    if (u.protocol === 'https:') return true;
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]');
  } catch (e) {
    return false;
  }
}

function hasBlockedQueryParams_(urlObj) {
  if (!urlObj || !urlObj.search) return false;
  var ok = false;
  urlObj.searchParams.forEach(function(_val, key) {
    if (BLOCKED_SENSITIVE_QUERY_KEYS.indexOf(String(key || '').toLowerCase()) !== -1) {
      ok = true;
    }
  });
  return ok;
}

function isSensitiveOrDynamicRoute_(urlObj) {
  if (!urlObj) return true;
  var p = urlObj.pathname || '/';
  if (p.indexOf('/__api') === 0 ||
      p.indexOf('/__drive/') === 0 ||
      p.indexOf('/__workbook/') === 0 ||
      p.indexOf('/usercallback') === 0) {
    return true;
  }
  if (hasBlockedQueryParams_(urlObj)) {
    return true;
  }
  return false;
}

function isStaticShellPath_(urlObj) {
  if (!urlObj) return false;
  if (urlObj.origin !== self.location.origin) return false;
  if (isSensitiveOrDynamicRoute_(urlObj)) return false;
  return STATIC_SHELL_ALLOWLIST.indexOf(urlObj.pathname) !== -1;
}

function isCacheableStaticResponse_(res, reqUrlObj) {
  if (!res || !res.ok || res.status !== 200) return false;
  if (res.type && res.type !== 'basic') return false;
  if (!isStaticShellPath_(reqUrlObj)) return false;
  var cc = String(res.headers.get('Cache-Control') || '').toLowerCase();
  if (cc.indexOf('no-store') !== -1 || cc.indexOf('private') !== -1) return false;
  if (res.headers.get('Set-Cookie')) return false;
  return true;
}

function buildOfflineApiResponse_() {
  return new Response(
    JSON.stringify({
      ok: false,
      offline: true,
      error: {
        code: 'OFFLINE',
        message: 'You are currently offline. Live portal data, approvals, uploads, and saves require an active server connection.'
      }
    }),
    {
      status: 503,
      statusText: 'Service Unavailable (Offline)',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store'
      }
    }
  );
}

function buildOfflineDocumentResponse_() {
  return new Response(
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>KTPL Portal — Offline</title><style>body{font-family:system-ui,-apple-system,sans-serif;background:#f4faf5;color:#122116;margin:0;min-height:100vh;display:grid;place-items:center;padding:20px;}main{max-width:420px;background:#fff;border:1px solid #d1dfd1;border-radius:14px;padding:24px;text-align:center;box-shadow:0 4px 16px rgba(16,31,19,0.08);}h1{font-size:19px;margin:0 0 8px;color:#0c6122;}p{font-size:14px;line-height:1.5;color:#475569;margin:0;}</style></head><body><main><h1>KTPL Portal Offline</h1><p>No active server connection is available. Reconnect to the network to load live records, QR verification details, or sign in.</p></main></body></html>',
    {
      status: 503,
      statusText: 'Service Unavailable (Offline)',
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store'
      }
    }
  );
}

self.addEventListener('install', function(event) {
  if (!isSupportedSecureSwOrigin_(self.location.origin)) {
    return;
  }
  event.waitUntil(
    caches.open(KTPL_SW_CACHE_NAME).then(function(cache) {
      return Promise.all(
        STATIC_SHELL_ALLOWLIST.map(function(assetPath) {
          var req = new Request(assetPath, { cache: 'reload', credentials: 'same-origin' });
          return fetch(req).then(function(res) {
            var parsed = new URL(assetPath, self.location.origin);
            if (isCacheableStaticResponse_(res, parsed)) {
              return cache.put(req, res.clone());
            }
          }).catch(function() {
            return null;
          });
        })
      );
    })
  );
});

self.addEventListener('activate', function(event) {
  event.waitUntil(
    caches.keys().then(function(keys) {
      return Promise.all(
        keys.map(function(k) {
          if (k.indexOf(KTPL_SW_CACHE_PREFIX) === 0 && k !== KTPL_SW_CACHE_NAME) {
            return caches.delete(k);
          }
          return null;
        })
      );
    }).then(function() {
      return self.clients.claim();
    })
  );
});

self.addEventListener('message', function(event) {
  if (event && event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', function(event) {
  var req = event.request;
  if (!req || req.method !== 'GET') {
    if (req && req.url) {
      try {
        var mutUrl = new URL(req.url);
        if (mutUrl.origin === self.location.origin && mutUrl.pathname.indexOf('/__api') === 0) {
          event.respondWith(
            fetch(req).catch(function() {
              return buildOfflineApiResponse_();
            })
          );
        }
      } catch (eMut) {}
    }
    return;
  }

  var urlObj;
  try {
    urlObj = new URL(req.url);
  } catch (eUrl) {
    return;
  }

  if (urlObj.origin !== self.location.origin) {
    return;
  }

  if (isSensitiveOrDynamicRoute_(urlObj)) {
    event.respondWith(
      fetch(req).catch(function() {
        if (urlObj.pathname.indexOf('/__api') === 0) {
          return buildOfflineApiResponse_();
        }
        return buildOfflineDocumentResponse_();
      })
    );
    return;
  }

  if (req.mode === 'navigate' && (urlObj.pathname === '/' || urlObj.pathname === '/index.html') && urlObj.search === '') {
    event.respondWith(
      fetch(req).then(function(netRes) {
        if (isCacheableStaticResponse_(netRes, new URL('/', self.location.origin))) {
          var cloneForCache = netRes.clone();
          caches.open(KTPL_SW_CACHE_NAME).then(function(cache) {
            cache.put('/', cloneForCache);
          }).catch(function() {});
        }
        return netRes;
      }).catch(function() {
        return caches.open(KTPL_SW_CACHE_NAME).then(function(cache) {
          return cache.match('/');
        }).then(function(cached) {
          return cached || buildOfflineDocumentResponse_();
        });
      })
    );
    return;
  }

  if (isStaticShellPath_(urlObj) && urlObj.search === '') {
    event.respondWith(
      caches.open(KTPL_SW_CACHE_NAME).then(function(cache) {
        return cache.match(urlObj.pathname).then(function(cached) {
          var netFetch = fetch(req).then(function(netRes) {
            if (isCacheableStaticResponse_(netRes, urlObj)) {
              cache.put(urlObj.pathname, netRes.clone());
            }
            return netRes;
          }).catch(function() {
            return cached || new Response('', { status: 503, statusText: 'Offline' });
          });
          return cached || netFetch;
        });
      })
    );
  }
});
