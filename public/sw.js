const SHARE_CACHE_NAME = 'hv-share-target-v1';
const SHELL_CACHE_NAME = 'hv-app-shell-v1';
const SHELL_PRECACHE = ['/', '/index.html', '/icon.svg', '/manifest.webmanifest'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_PRECACHE).catch(() => undefined))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== SHARE_CACHE_NAME && k !== SHELL_CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  if (
    event.request.method === 'POST' &&
    url.origin === self.location.origin &&
    url.searchParams.get('share-target') === '1'
  ) {
    event.respondWith(handleShareTargetPost(event.request));
    return;
  }

  if (event.request.method !== 'GET' || url.origin !== self.location.origin) {
    return;
  }

  // Navigation requests: network-first with offline app shell fallback
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          if (res.ok && res.type === 'basic') {
            const copy = res.clone();
            void caches.open(SHELL_CACHE_NAME).then((c) => c.put('/index.html', copy));
          }
          return res;
        })
        .catch(async () => {
          const cache = await caches.open(SHELL_CACHE_NAME);
          return (await cache.match('/index.html')) || (await cache.match('/')) || Response.error();
        })
    );
    return;
  }

  // Static build assets & icons: stale-while-revalidate for instant offline open
  if (
    url.pathname.startsWith('/assets/') ||
    url.pathname === '/icon.svg' ||
    url.pathname === '/manifest.webmanifest'
  ) {
    event.respondWith(
      caches.open(SHELL_CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(event.request);
        const networkPromise = fetch(event.request)
          .then((res) => {
            if (res.ok && res.type === 'basic') {
              void cache.put(event.request, res.clone());
            }
            return res;
          })
          .catch(() => null);
        event.waitUntil(networkPromise);
        return cached || (await networkPromise) || Response.error();
      })
    );
  }
});

async function handleShareTargetPost(request) {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  try {
    const formData = await request.formData();
    const file = formData.get('html');
    const title = String(formData.get('title') || '');
    const text = String(formData.get('text') || '');
    const sharedUrl = String(formData.get('url') || '');

    const cache = await caches.open(SHARE_CACHE_NAME);
    const meta = {
      id,
      receivedAt: Date.now(),
      title,
      text,
      url: sharedUrl,
      hasFile: false,
      fileName: '',
      mimeType: '',
    };

    if (file && typeof file !== 'string') {
      meta.hasFile = true;
      meta.fileName = file.name || 'shared.html';
      meta.mimeType = file.type || 'text/html';
      const bytes = await file.arrayBuffer();
      await cache.put(
        `/__hv_share_pending__/${id}/file`,
        new Response(bytes, {
          headers: { 'Content-Type': meta.mimeType },
        })
      );
    }

    await cache.put(
      `/__hv_share_pending__/${id}/meta`,
      new Response(JSON.stringify(meta), {
        headers: { 'Content-Type': 'application/json;charset=utf-8' },
      })
    );

    return Response.redirect(`/?share-received=${encodeURIComponent(id)}`, 303);
  } catch {
    return Response.redirect('/?share-error=1', 303);
  }
}
