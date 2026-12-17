/* Push handler loaded into the app's service worker.
   Payloads are data-only and never contain message text. */
self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch (e) {
    payload = {};
  }
  const data = payload.data || payload;
  const title = data.title || 'Hub CO';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
      // Skip the alert if the conversation is already open and visible.
      const visible = wins.some((w) => w.visibilityState === 'visible' && data.url && new URL(w.url).pathname === data.url);
      if (visible) return;
      return self.registration.showNotification(title, {
        body: data.body || 'New message',
        icon: '/icons/icon-192.png',
        badge: '/icons/icon-192.png',
        tag: data.tag,
        renotify: true,
        data: { url: data.url || '/app' },
      });
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/app';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
      for (const w of wins) {
        if ('focus' in w) {
          w.navigate(url);
          return w.focus();
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
