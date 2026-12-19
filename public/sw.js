const SHARE_CACHE_NAME = 'hv-share-target-v1';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (
    event.request.method === 'POST' &&
    url.origin === self.location.origin &&
    url.searchParams.get('share-target') === '1'
  ) {
    event.respondWith(handleShareTargetPost(event.request));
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
