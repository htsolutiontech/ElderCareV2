/* BMElder Care — service worker: chạy ngoại tuyến cho phần giao diện. Đổi CACHE khi phát hành bản mới. */
const CACHE = 'bmelder-care-2.5.0';
const ASSETS = ['./', './index.html', './styles.css', './theme.js', './risk.js', './app.js', './vendor/qrcode.js', './manifest.webmanifest', './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('bmelder-care-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.includes('/api/')) return; // không bao giờ lưu đệm dữ liệu API
  // Ưu tiên mạng cho mọi tài nguyên cùng nguồn (tránh lẫn phiên bản cũ/mới), dùng bộ nhớ đệm khi mất mạng.
  const net = req.mode === 'navigate' ? fetch(req) : fetch(new Request(req, {cache:'no-cache'}));
  e.respondWith(net.then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req, {ignoreSearch:true}).then(r => r || (req.mode === 'navigate' ? caches.match('./index.html') : Response.error()))));
});
/* Thông báo đẩy nhắc thuốc từ máy chủ (khi app đã đóng). Nội dung trung tính, không có tên thuốc. */
self.addEventListener('push', e => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch (x) { d = {b:e.data && e.data.text()}; }
  e.waitUntil(self.registration.showNotification(d.t || '💊 Đến giờ uống thuốc', {
    body:d.b || 'Mở ứng dụng để nghe nhắc và xác nhận.', tag:d.tag || 'bmelder-reminder', renotify:true, requireInteraction:true,
    icon:'icons/icon-192.png', badge:'icons/icon-192.png', vibrate:[600, 300, 600, 300, 600], timestamp:d.at || Date.now(), data:{url:d.url || './?nhac=1'}}));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({type:'window', includeUncontrolled:true}).then(list => {
    const fam = url.includes('nguoinha');
    for (const c of list) if ('focus' in c) { if (fam && 'navigate' in c) return c.navigate(url).then(x => (x || c).focus()); c.postMessage({type:'nhac'}); return c.focus(); }
    return self.clients.openWindow(url);
  }));
});
