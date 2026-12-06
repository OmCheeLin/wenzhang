/* 法汇网 service worker：只缓存站点外壳与文本内容，图片交给浏览器 HTTP 缓存 */
const VERSION = "fahui-v1";
const SHELL = [
  "./",
  "./index.html",
  "./assets/tailwind.css",
  "./assets/app.js",
  "./assets/vendor/marked.min.js",
  "./assets/缩略图.jpg",
  "./assets/icon-192.png",
  "./manifest.json",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(VERSION)
      .then((cache) => cache.addAll(SHELL).catch(() => undefined))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function isText(url) {
  return url.pathname.endsWith("/articles.json") || url.pathname.endsWith(".md");
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // 图片/字体等大文件：直接走网络，靠浏览器缓存，不塞进 sw 缓存
  if (/\.(jpe?g|png|gif|webp|svg|ico|woff2?)$/i.test(url.pathname)) return;

  // 索引和文章：网络优先，断网时回落到缓存
  if (isText(url)) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(VERSION).then((cache) => cache.put(req, copy)).catch(() => undefined);
          return res;
        })
        .catch(() => caches.match(req).then((hit) => hit || caches.match("./index.html")))
    );
    return;
  }

  // 站点外壳：缓存优先，后台更新
  event.respondWith(
    caches.match(req).then((hit) => {
      if (hit) {
        fetch(req).then((res) => {
          if (res && res.ok) caches.open(VERSION).then((c) => c.put(req, res)).catch(() => undefined);
        }).catch(() => undefined);
        return hit;
      }
      return fetch(req).then((res) => {
        if (res && res.ok && url.origin === self.location.origin) {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(req, copy)).catch(() => undefined);
        }
        return res;
      });
    })
  );
});
