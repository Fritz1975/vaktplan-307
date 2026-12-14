// Service worker: viser push-varsler (også når appen er lukket) og åpner appen ved trykk.
self.addEventListener('push', e => {
  const d = e.data ? e.data.json() : {};
  e.waitUntil(self.registration.showNotification(d.title || 'Peppes 307', { body: d.body || '', icon: new URL('icon-192.png', self.registration.scope).href, data: { url: d.url } }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = e.notification.data?.url || self.registration.scope;
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(ws => {
    const w = ws.find(x => x.url.startsWith(url)); return w ? w.focus() : clients.openWindow(url);
  }));
});
