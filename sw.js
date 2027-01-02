// Akatsuki service worker. Cache name = AKATSUKI_BUILD from js/config.js — bump that, nothing here.
self.window = self; // config.js writes to window.*; a worker has no window — without this the SW never installs
try { importScripts('./js/config.js'); } catch (e) { console.warn('[akatsuki sw] config.js failed', e); }
const CACHE = 'akatsuki-' + (self.AKATSUKI_BUILD || 'dev');
const DS = '_ds/scriptura-design-system-72b4840c-4eb9-43ac-b161-8ce4436f9707';
const SHELL = [
  './', './index.html', './holidays.html', './company-calendar.html', './js/akatsuki-company-calendar.mjs', './js/akatsuki-company-calendar-data.mjs', './js/akatsuki-holidays.mjs', './js/akatsuki-holiday-data.mjs', './support.js', './manifest.json', './js/config.js', './js/akatsuki-client.js', './js/akatsuki-location.js', './js/akatsuki-place-visit.js', './js/akatsuki-broadcast.js', './js/akatsuki-broadcast-panel.js', './js/akatsuki-today.js', './js/akatsuki-reminders.js', './js/akatsuki-contract-registry.js', './js/akatsuki-contracts-view.js', './js/akatsuki-app-tree.js', './js/akatsuki-shop-prompt.js', './js/akatsuki-habits.js', './js/akatsuki-story.js', './js/akatsuki-speech.js',
  DS + '/styles.css', DS + '/_ds_bundle.js', DS + '/tokens/fonts.css', DS + '/tokens/colors.css', DS + '/tokens/typography.css', DS + '/tokens/spacing.css', DS + '/tokens/effects.css',
  './assets/favicon.png', './assets/apple-touch-icon.png', './assets/logo-moon-3a.png', './assets/icon-192.png', './assets/icon-512.png'
];
const CACHED_ORIGINS = [self.location.origin, 'https://cdn.jsdelivr.net', 'https://fonts.googleapis.com', 'https://fonts.gstatic.com'];
// B6D-F4: a cold launch is an online application, not a cached authenticated
// session. A controlled navigation must always have an honest, self-contained
// recovery page even if Safari evicted an individual asset or the CDN is down.
const scope = new URL(self.registration.scope);
const index = new URL('index.html', scope);
function offlineLaunch() {
  return new Response(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="theme-color" content="#0a0a0f"><title>Akatsuki — Connection unavailable</title>
<style>html{color-scheme:dark}body{margin:0;background:#0a0a0f;color:#f0f0f5;font:16px/1.6 system-ui,sans-serif;min-height:100vh;min-height:100dvh;display:grid;place-items:center;box-sizing:border-box;padding:24px;padding-top:max(24px,env(safe-area-inset-top));padding-bottom:max(24px,env(safe-area-inset-bottom))}main{max-width:420px;width:100%}h1{font-size:1.6rem;line-height:1.2}p{color:#c2c2ce}button{font:inherit;font-weight:600;min-height:48px;padding:10px 24px;border:1px solid #fb923c;border-radius:12px;background:#9a3412;color:white;cursor:pointer}</style></head>
<body><main><p>AKATSUKI</p><h1>Connection unavailable</h1><p>Akatsuki needs an internet connection to load your live reminders and connected apps.</p><p>No cloud records are available on this screen. Reconnect to Wi-Fi or mobile data, then try again.</p><button id="retry" type="button">Try again</button><noscript><p>Reload this page after reconnecting.</p></noscript></main>
<script>document.getElementById('retry').addEventListener('click',function(){location.reload()});window.addEventListener('online',function(){location.reload()},{once:true});</script></body></html>`, {
    headers: {'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}
  });
}
async function fetchEntry(request) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    return await fetch(request, {signal:controller.signal,cache:'no-store'});
  } catch (_) {
    return offlineLaunch();
  } finally {
    clearTimeout(timeout);
  }
}
self.addEventListener('install', e => {
  // Asset caching is best effort; neither an unavailable CDN nor one missing
  // local asset should prevent installing the independent recovery screen.
  e.waitUntil((async () => {
    try {
      const cache = await caches.open(CACHE);
      await Promise.all(SHELL.map(async u => {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 10000);
        try { await cache.add(new Request(new URL(u, scope), {signal:controller.signal,cache:'reload'})); }
        catch (_) {} finally { clearTimeout(timeout); }
      }));
    } catch (_) {}
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.filter(k => k.startsWith('akatsuki-') && k !== CACHE).map(k => caches.delete(k)));
    } catch (_) {}
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const u = new URL(e.request.url);
  if (e.request.mode === 'navigate') {
    // Cache only static holiday shells; private company data is gated by the current owner in the page.
    const holidayShell = ['holidays.html','company-calendar.html'].find(name=>u.pathname===new URL(name,scope).pathname);
    if (u.origin === scope.origin && holidayShell && !u.search) {
      e.respondWith((async () => {
        try {
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 10000);
          try {
            const response = await fetch(e.request, {signal:controller.signal});
            if (!response.ok) throw new Error('unavailable');
            try { const cache = await caches.open(CACHE); await cache.put(new URL(holidayShell, scope).href, response.clone()); } catch (_) {}
            return response;
          } finally { clearTimeout(timeout); }
        } catch (_) {
          const cache = await caches.open(CACHE);
          return await cache.match(new URL(holidayShell, scope).href) || offlineLaunch();
        }
      })());
      return;
    }
    // Never cache an OAuth callback URL or serve authenticated-looking cached
    // markup at cold startup. Retry the same URL without stripping its state.
    if (u.origin === scope.origin && (u.pathname === scope.pathname || u.pathname === index.pathname)) {
      e.respondWith(fetchEntry(e.request));
    }
    return;
  }
  if (!CACHED_ORIGINS.includes(u.origin) || u.hostname.endsWith('.supabase.co')) return;
  if (u.origin === scope.origin && !u.pathname.startsWith(scope.pathname)) return;
  // Keep existing network-first static asset behavior. Restrict cache reads to
  // this build, and return a real network error when a resource is absent.
  e.respondWith((async () => {
    try {
      const response = await fetch(e.request);
      if (response.ok || response.type === 'opaque') {
        try { const cache = await caches.open(CACHE); await cache.put(e.request, response.clone()); } catch (_) {}
      }
      return response;
    } catch (_) {
      try {
        const cache = await caches.open(CACHE);
        const hit = await cache.match(e.request, {ignoreSearch:u.origin === scope.origin});
        if (hit) return hit;
      } catch (_) {}
      return Response.error();
    }
  })());
});

// R054 · broadcast push.  The payload is {title, body, url, tag}.  Tapping focuses an open hub tab or opens one;
// the overlay there (and in every other app) is what gets answered.
self.addEventListener('push', e => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'Akatsuki', body: e.data ? e.data.text() : '' }; }
  if (d.expires_at && new Date(d.expires_at).getTime() <= Date.now()) return;
  e.waitUntil(self.registration.showNotification(d.title || 'Akatsuki', {
    body: d.body || '', tag: d.tag || 'akatsuki', renotify: true, requireInteraction: true,
    icon: './assets/icon-192.png', badge: './assets/icon-192.png', data: { url: d.url || './#broadcast' }
  }));
});
// R077 · a url outside the hub (a shop prompt's Cost link) opens that url; normal broadcasts keep the hub behaviour.
function notificationTarget(raw, scope) {
  let url;
  try { url = new URL(raw || './#broadcast', scope); } catch (_) { url = new URL('./#broadcast', scope); }
  if (url.protocol !== 'https:' && url.origin !== new URL(scope).origin) url = new URL('./#broadcast', scope);
  return { href: url.href, outside: !url.href.startsWith(scope) };
}
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const target = notificationTarget(e.notification.data && e.notification.data.url, self.registration.scope);
  if (target.outside) { e.waitUntil(self.clients.openWindow(target.href)); return; }
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const hub = list.find(c => c.url.startsWith(self.registration.scope));
    return hub ? hub.focus() : self.clients.openWindow(target.href);
  }));
});

