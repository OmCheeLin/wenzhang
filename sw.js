/* 法汇网 service worker：外壳与文本走「网络优先」，断网时回落缓存；图片交给浏览器 HTTP 缓存 */
const VERSION = "fahui-v4";

/* 版本号的作用：每次改动前端（尤其是 app.js / css）都要 +1。
   activate 时会删除所有非当前版本的缓存，避免旧的 app.js 一直卡在本地。 */
const SHELL = [
  "./",
  "./index.html",
  "./assets/tailwind.css",
  "./assets/app.js",
  "./assets/thumb.jpg",
  "./assets/vendor/marked.min.js",
  "./assets/icon-192.png",
  "./manifest.json",
];

/* 列表缩略图：全站共用一张，缓存优先，命中后再后台刷新。
   文章内的大图不缓存（一共 200MB 上下），交给浏览器 HTTP 缓存。 */
const THUMB = "/assets/thumb.jpg";

function isThumb(url) {
  return url.pathname.endsWith(THUMB);
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(VERSION)
      // 逐项写入：某一项取不到（比如新加的图标还没部署）也不会让整批失效
      .then((cache) => Promise.all(
        SHELL.map((u) => cache.add(u).catch(() => undefined))
      ))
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

  // 列表缩略图：缓存优先，命中即返回，同时后台悄悄更新一份新版本
  if (isThumb(url)) {
    event.respondWith(
      caches.open(VERSION).then((cache) =>
        cache.match(req).then((hit) => {
          const fresh = fetch(req)
            .then((res) => {
              if (res && res.ok) cache.put(req, res.clone());
              return res;
            })
            .catch(() => undefined);
          return hit || fresh.then((r) => r || Response.error());
        })
      )
    );
    return;
  }

  // 其他图片/字体等大文件：直接走网络，靠浏览器缓存，不塞进 sw 缓存
  if (/\.(jpe?g|png|gif|webp|svg|ico|woff2?)$/i.test(url.pathname)) return;

  // 其余请求（页面、css、js、索引、文章）：网络优先，失败回落缓存。
  // 这样每次前端更新都能立刻生效，不用等缓存过期；断网时仍然有旧版本可用。
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(req, copy)).catch(() => undefined);
        }
        return res;
      })
      .catch(() =>
        caches.match(req).then((hit) => {
          if (hit) return hit;
          // 导航请求（直接输网址、从主屏幕图标进入）回落到首页
          if (req.mode === "navigate") return caches.match("./index.html");
          return isText(url) ? caches.match("./index.html") : Response.error();
        })
      )
  );
});
