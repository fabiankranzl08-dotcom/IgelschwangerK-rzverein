/* ============================================================
   IGELSCHWANG KÜRZVEREIN — sw.js  (Service Worker v2.0)
   ============================================================ */

'use strict';

const CACHE_NAME = 'kuerz-v2.0';
const ASSETS = [
  '/',
  '/index.html',
  '/style.css',
  '/app.js',
  '/manifest.json',
  '/icons/icon-192.png',
  '/icons/favicon-32.png'
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE_NAME)
      .then(c => c.addAll(ASSETS))
      .then(() => self.skipWaiting())
      .catch(err => console.warn('SW install error:', err))
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys =>
        Promise.all(
          keys
            .filter(k => k !== CACHE_NAME)
            .map(k => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  // Nur GET-Requests cachen
  if (e.request.method !== 'GET') return;

  e.respondWith(
    caches.match(e.request).then(cached => {
      if (cached) return cached;
      return fetch(e.request)
        .then(res => {
          if (res && res.status === 200 && res.type === 'basic') {
            const clone = res.clone();
            caches.open(CACHE_NAME)
              .then(c => c.put(e.request, clone))
              .catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match('/index.html'));
    })
  );
});

// Push Notifications
self.addEventListener('push', e => {
  const data = e.data?.json() || {
    title: 'Igelschwang Kürzverein',
    body: '🦔 Zeit fürs Kürzen!'
  };
  e.waitUntil(
    self.registration.showNotification(data.title, {
      body:    data.body,
      icon:    '/icons/icon-192.png',
      badge:   '/icons/favicon-32.png',
      vibrate: [200, 100, 200],
      tag:     'kuerz-notification',
      actions: [
        { action: 'train',   title: '🏋️ Training starten' },
        { action: 'dismiss', title: 'Später' }
      ]
    })
  );
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  if (e.action === 'train') {
    e.waitUntil(clients.openWindow('/?page=training'));
  }
});
