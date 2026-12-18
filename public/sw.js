// Service worker sederhana: syarat agar aplikasi bisa dipasang (Install). Tidak menyimpan data; semua tetap online.
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', function () { /* langsung ke jaringan */ });
