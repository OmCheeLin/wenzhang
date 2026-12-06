/* 法汇网前端逻辑：hash 路由 + 静态 md 渲染 + 自写搜索 + 繁简切换 + 懒加载 */
(function () {
  "use strict";

  var THUMB = "./assets/thumb.jpg";
  var DATA_URL = "./assets/articles.json";
  var OPENCC_URL = "./assets/vendor/opencc-cn2t.min.js";

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  var view = $("#view");

  var I18N = {
    "zh-CN": {
      brand: "法汇网",
      navHome: "首页", navCat: "分类", navAbout: "关于",
      searchPlaceholder: "搜索标题、分类或摘要",
      slogan: "护持弘扬一切善法，度一切如母有情众",
      footerNote: "本站内容整理自公开的善法文章，仅供学习交流。",
      footerContact: "发现纰漏、投稿或推荐好文，请联系",
      today: "今日发布", todayEmpty: "今日暂无新文，不妨看看下面的随机推荐。",
      random: "随机推荐", refresh: "换一批",
      all: "全部", unit: "篇", updatedAt: "归档于", reading: "阅读全文",
      searchResult: "搜索结果", searchFor: "关于", searchEmpty: "没有找到相关文章，换个词试试。",
      searchTip: "输入关键词开始搜索",
      backCat: "返回分类", prev: "上一篇", next: "下一篇", home: "首页",
      copyAll: "复制全文", copied: "已复制", copyFail: "复制失败",
      loading: "正在加载…", loadFail: "文章加载失败，请稍后重试。",
      langs: "繁体中文",
      aboutTitle: "关于本站",
      aboutLead: "护持弘扬一切善法，度一切如母有情众。",
      aboutPwa: "建议保存到主屏幕：打开更快，像小程序一样一点即入。",
      aboutPwaBtn: "保存到主屏幕",
      aboutPwaHint: "iPhone：Safari 底部「分享」→「添加到主屏幕」。安卓：浏览器菜单 →「添加到主屏幕」或「安装应用」。",
      aboutPwaDone: "已可从主屏幕打开。",
      aboutContact: "发现网站有问题、文章有纰漏，或投稿、推荐法布施文章，请联系：",
    },
    "zh-TW": {
      brand: "法匯網",
      navHome: "首頁", navCat: "分類", navAbout: "關於",
      searchPlaceholder: "搜尋標題、分類或摘要",
      slogan: "護持弘揚一切善法，度一切如母有情眾",
      footerNote: "本站內容整理自公開的善法文章，僅供學習交流。",
      footerContact: "發現紕漏、投稿或推薦好文，請聯絡",
      today: "今日發布", todayEmpty: "今日暫無新文，不妨看看下面的隨機推薦。",
      random: "隨機推薦", refresh: "換一批",
      all: "全部", unit: "篇", updatedAt: "歸檔於", reading: "閱讀全文",
      searchResult: "搜尋結果", searchFor: "關於", searchEmpty: "沒有找到相關文章，換個詞試試。",
      searchTip: "輸入關鍵詞開始搜尋",
      backCat: "返回分類", prev: "上一篇", next: "下一篇", home: "首頁",
      copyAll: "複製全文", copied: "已複製", copyFail: "複製失敗",
      loading: "正在載入…", loadFail: "文章載入失敗，請稍後重試。",
      langs: "简体中文",
      aboutTitle: "關於本站",
      aboutLead: "護持弘揚一切善法，度一切如母有情眾。",
      aboutPwa: "建議保存到主螢幕：開啟更快，像小程式一樣一點即入。",
      aboutPwaBtn: "保存到主螢幕",
      aboutPwaHint: "iPhone：Safari 底部「分享」→「加入主螢幕」。安卓：瀏覽器選單 →「加入主螢幕」或「安裝應用」。",
      aboutPwaDone: "已可從主螢幕開啟。",
      aboutContact: "發現網站有問題、文章有紕漏，或投稿、推薦法布施文章，請聯絡：",
    },
  };

  var state = {
    data: null,
    lang: localStorage.getItem("fahui-lang") || "zh-TW",
    q: "",
    conv: null,
    convPromise: null,
    posts: {},
    installPrompt: null,
  };

  function T(key) {
    var d = I18N[state.lang] || I18N["zh-CN"];
    return d[key] || I18N["zh-CN"][key] || key;
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function encodePath(p) {
    return String(p).split("/").map(encodeURIComponent).join("/");
  }

  /* 写剪贴板：优先异步 API（需 https），不可用时退回 execCommand。返回是否成功。 */
  function writeClipboard(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text)
        .then(function () { return true; })
        .catch(function () { return legacyCopy(text); });
    }
    return Promise.resolve(legacyCopy(text));
  }

  function legacyCopy(text) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-9999px";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, ta.value.length);
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  /* 取「标题 + 正文」的纯文本，跟着站点语言走 */
  function postPlainText(fallbackTitle) {
    var h1 = $("h1", view);
    var bodyEl = $(".article-body", view);
    var head = ((h1 && h1.textContent) || fallbackTitle || "").trim();
    var text = (head + "\n\n" + (bodyEl ? bodyEl.innerText : ""))
      .replace(/\r\n?/g, "\n")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    // 繁体模式下补一次转换：DOM 通常已经转过，转过的文本再转结果不变；
    // 万一转换包当时还没加载好，这里能兜住，保证复制出来的和语言设置一致。
    if (state.lang === "zh-TW" && state.conv) {
      var conv = state.conv(text);
      if (conv && conv !== text) text = conv;
    }
    return text;
  }

  function postHref(p) {
    return "#/post/" + encodePath(p);
  }

  function todayStr() {
    try {
      return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date());
    } catch (e) {
      return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
    }
  }

  function fmtDate(d) {
    if (!d || d.length < 10) return d || "";
    return state.lang === "zh-TW"
      ? d.slice(0, 4) + " 年 " + d.slice(5, 7) + " 月 " + d.slice(8, 10) + " 日"
      : d.slice(0, 4) + "-" + d.slice(5, 7) + "-" + d.slice(8, 10);
  }

  function byDateDesc(a, b) {
    return (b.date || "").localeCompare(a.date || "") || (a.title || "").localeCompare(b.title || "");
  }

  /* ---------------------------------------------------------------- 语言 */

  function applyChrome() {
    $$("[data-i18n]").forEach(function (el) {
      var k = el.getAttribute("data-i18n");
      el.textContent = T(k);
    });
    $$("[data-i18n-ph]").forEach(function (el) {
      el.setAttribute("placeholder", T(el.getAttribute("data-i18n-ph")));
    });
    var btn = $("#langBtn");
    if (btn) btn.textContent = T("langs");
    document.documentElement.lang = state.lang;
  }

  function ensureConverter() {
    if (state.conv) return Promise.resolve(state.conv);
    if (state.convPromise) return state.convPromise;
    state.convPromise = new Promise(function (resolve) {
      var s = document.createElement("script");
      s.src = OPENCC_URL;
      s.onload = function () {
        try {
          state.conv = window.OpenCC.Converter({ from: "cn", to: "tw" });
        } catch (e) {
          state.conv = null;
        }
        resolve(state.conv);
      };
      s.onerror = function () { resolve(null); };
      document.head.appendChild(s);
    });
    return state.convPromise;
  }

  // 只转文本节点，避免把中文路径（href/src）也转掉
  function convertContent(root) {
    if (state.lang !== "zh-TW" || !state.conv || !root) return;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    var nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(function (n) {
      var p = n.parentElement;
      if (!p) return;
      if (/^(SCRIPT|STYLE|CODE|PRE|TEXTAREA)$/.test(p.tagName)) return;
      if (!n.nodeValue || !/[\u4e00-\u9fa5]/.test(n.nodeValue)) return;
      var v = state.conv(n.nodeValue);
      if (v && v !== n.nodeValue) n.nodeValue = v;
    });
  }

  function setLang(lang) {
    state.lang = lang === "zh-TW" ? "zh-TW" : "zh-CN";
    localStorage.setItem("fahui-lang", state.lang);
    applyChrome();
    var run = function () { render(); };
    if (state.lang === "zh-TW") ensureConverter().then(run);
    else run();
  }

  /* ---------------------------------------------------------------- 渲染工具 */

  function bindLazyImages(root) {
    $$("img.lazy-img", root || document).forEach(function (img) {
      if (img.complete && img.naturalWidth) {
        img.classList.add("is-loaded");
      } else {
        img.addEventListener("load", function () { img.classList.add("is-loaded"); }, { once: true });
        img.addEventListener("error", function () { img.classList.add("is-loaded"); }, { once: true });
      }
    });
  }

  function thumb() {
    return '<img src="' + THUMB + '" alt="" loading="lazy" decoding="async" fetchpriority="low" width="96" height="72" ' +
      'class="lazy-img h-[72px] w-[96px] shrink-0 rounded-lg object-cover">';
  }

  function listItem(a) {
    return '<a href="' + postHref(a.path) + '" class="group flex items-start gap-3 rounded-xl border border-transparent bg-card/70 px-3 py-3 transition-colors hover:border-line hover:bg-card sm:gap-4 sm:px-4">' +
      '<div class="min-w-0 flex-1">' +
        '<h3 class="clamp-2 font-serif text-[15px] font-medium leading-snug text-ink group-hover:text-accent sm:text-base">' + esc(a.title) + "</h3>" +
        (a.summary ? '<p class="clamp-2 mt-1 text-xs leading-relaxed text-muted sm:text-[13px]">' + esc(a.summary) + "</p>" : "") +
        '<p class="mt-1.5 flex items-center gap-2 text-[11px] text-muted/80">' +
          '<span class="rounded bg-accent-soft/70 px-1.5 py-0.5 text-accent/90">' + esc(a.cat) + "</span>" +
          (a.date ? "<span>" + esc(fmtDate(a.date)) + "</span>" : "") +
        "</p>" +
      "</div>" +
      thumb() +
    "</a>";
  }

  function listBlock(items) {
    return '<div class="space-y-1.5">' + items.map(listItem).join("") + "</div>";
  }

  function sectionTitle(text, extra) {
    return '<div class="mb-3 flex items-center justify-between">' +
      '<h2 class="font-serif text-lg text-ink">' + esc(text) + "</h2>" +
      (extra || "") +
    "</div>";
  }

  /* ---------------------------------------------------------------- 首页 */

  function pickRandom(n, exclude) {
    var pool = state.data.articles.slice();
    var skip = {};
    (exclude || []).forEach(function (p) { skip[p] = true; });
    var filtered = pool.filter(function (a) { return !skip[a.path]; });
    if (filtered.length < n) filtered = pool;
    for (var i = filtered.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = filtered[i]; filtered[i] = filtered[j]; filtered[j] = t;
    }
    return filtered.slice(0, n);
  }

  function renderHome() {
    var today = todayStr();
    var todays = state.data.articles.filter(function (a) { return a.date === today; });
    state.randoms = pickRandom(10, []);

    var html = '<section class="pt-2 pb-6 text-center sm:pt-6">' +
      '<h1 class="font-serif text-2xl tracking-wide text-ink sm:text-3xl">' + esc(T("brand")) + "</h1>" +
      '<p class="mt-2 text-[13px] tracking-wide text-muted">' + esc(T("slogan")) + "</p>" +
    "</section>";

    html += '<section class="mb-8">' + sectionTitle(T("today"));
    html += todays.length
      ? listBlock(todays)
      : '<p class="rounded-xl border border-dashed border-line bg-card/40 px-4 py-6 text-center text-sm text-muted">' + esc(T("todayEmpty")) + "</p>";
    html += "</section>";

    html += '<section class="mb-6">' +
      sectionTitle(T("random"),
        '<button id="refreshRandom" type="button" class="rounded-full border border-line px-3 py-1 text-xs text-muted transition-colors hover:border-accent/40 hover:text-accent">' + esc(T("refresh")) + "</button>") +
      '<div id="randomList">' + listBlock(state.randoms) + "</div>" +
    "</section>";

    view.innerHTML = html;
    convertContent(view);
    bindLazyImages(view);

    var btn = $("#refreshRandom");
    if (btn) {
      btn.addEventListener("click", function () {
        var prev = state.randoms.map(function (a) { return a.path; });
        state.randoms = pickRandom(10, prev);
        $("#randomList").innerHTML = listBlock(state.randoms);
        convertContent($("#randomList"));
        bindLazyImages($("#randomList"));
      });
    }
  }

  /* ---------------------------------------------------------------- 分类 */

  function renderCat(active) {
    var cats = state.data.categories;
    var current = active || "";
    var items = state.data.articles.filter(function (a) { return !current || a.cat === current; });

    var chips = '<div data-chips class="-mx-1 mb-4 flex gap-2 overflow-x-auto px-1 pb-1">' +
      '<a href="#/cat" class="tab' + (current ? "" : " is-active") + '">' + esc(T("all")) + "</a>" +
      cats.map(function (c) {
        return '<a href="#/cat/' + encodeURIComponent(c.name) + '" class="tab' + (c.name === current ? " is-active" : "") + '">' +
          esc(c.name) + '<span class="ml-1 text-[11px] text-muted/70">' + c.count + "</span></a>";
      }).join("") +
    "</div>";

    var head = '<div class="mb-4 flex items-baseline justify-between">' +
      '<h1 class="font-serif text-xl text-ink">' + esc(current || T("navCat")) + "</h1>" +
      '<span class="text-xs text-muted">' + items.length + " " + esc(T("unit")) + "</span>" +
    "</div>";

    view.innerHTML = head + chips + (items.length ? listBlock(items)
      : '<p class="py-10 text-center text-sm text-muted">' + esc(T("searchEmpty")) + "</p>");
    convertContent(view);
    bindLazyImages(view);
    document.title = (current || T("navCat")) + " · " + T("brand");

    // 重建 DOM 会让横向标签栏回到最左。把当前选中的标签滚回视野内，
    // 否则选了右边的分类，高亮却滑到屏幕外，看着像是没选中。
    var chipsEl = view.querySelector("[data-chips]");
    var activeEl = chipsEl && chipsEl.querySelector(".is-active");
    if (chipsEl && activeEl) {
      var box = chipsEl.getBoundingClientRect();
      var chip = activeEl.getBoundingClientRect();
      var offset = (chip.left - box.left) - (box.width - chip.width) / 2;
      chipsEl.scrollLeft = Math.max(0, chipsEl.scrollLeft + offset);
    }
  }

  /* ---------------------------------------------------------------- 搜索 */

  function searchArticles(q) {
    var needle = (q || "").trim().toLowerCase();
    if (!needle) return [];
    var tokens = needle.split(/\s+/).filter(Boolean);
    var out = [];
    state.data.articles.forEach(function (a) {
      var title = a.title || "";
      var hay = (title + " " + a.cat + " " + a.summary).toLowerCase();
      var thay = title.toLowerCase();
      if (state.lang === "zh-TW" && state.conv) {
        try { hay = state.conv(hay).toLowerCase(); thay = state.conv(title).toLowerCase(); } catch (e) {}
      }
      var score = 0;
      for (var i = 0; i < tokens.length; i++) {
        if (hay.indexOf(tokens[i]) === -1) { score = 0; break; }
        score += thay.indexOf(tokens[i]) !== -1 ? 3 : 1;
      }
      if (score > 0) out.push({ a: a, s: score });
    });
    out.sort(function (x, y) { return y.s - x.s || byDateDesc(x.a, y.a); });
    return out.map(function (o) { return o.a; });
  }

  function renderSearch() {
    var q = state.q.trim();
    var results = q ? searchArticles(q) : [];
    var head = '<div class="mb-4">' +
      '<h1 class="font-serif text-xl text-ink">' + esc(T("searchResult")) + "</h1>" +
      (q ? '<p class="mt-1 text-xs text-muted">' + esc(T("searchFor")) + "「" + esc(q) + "」 · " + results.length + " " + esc(T("unit")) + "</p>" : "") +
    "</div>";

    var body;
    if (!q) body = '<p class="py-10 text-center text-sm text-muted">' + esc(T("searchTip")) + "</p>";
    else if (!results.length) body = '<p class="py-10 text-center text-sm text-muted">' + esc(T("searchEmpty")) + "</p>";
    else body = listBlock(results);

    view.innerHTML = head + body;
    convertContent(view);
    bindLazyImages(view);
    document.title = (q ? q + " · " : "") + T("searchResult") + " · " + T("brand");
  }

  /* ---------------------------------------------------------------- 文章 */

  function splitFrontMatter(text) {
    var m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text);
    if (!m) return { meta: "", body: text };
    return { meta: m[1], body: text.slice(m[0].length) };
  }

  function bindCopyButton(fallbackTitle) {
    var btn = $("[data-copy]", view);
    if (!btn) return;
    var label = $("[data-copy-label]", btn);

    btn.addEventListener("click", function () {
      writeClipboard(postPlainText(fallbackTitle)).then(function (ok) {
        var msg = ok ? T("copied") : T("copyFail");
        btn.classList.toggle("is-done", ok);
        btn.setAttribute("aria-label", msg);
        if (label) label.textContent = msg;
        clearTimeout(btn._timer);
        btn._timer = setTimeout(function () {
          btn.classList.remove("is-done");
          btn.setAttribute("aria-label", T("copyAll"));
          if (label) label.textContent = T("copyAll");
        }, 1800);
      });
    });
  }

  function renderPost(path) {
    var a = null;
    for (var i = 0; i < state.data.articles.length; i++) {
      if (state.data.articles[i].path === path) { a = state.data.articles[i]; break; }
    }
    var crumbs = '<a href="#/" class="text-xs text-muted hover:text-accent">' + esc(T("home")) + "</a>" +
      '<span class="text-xs text-muted/50">/</span>' +
      '<a href="#/cat/' + encodeURIComponent(a ? a.cat : "") + '" class="text-xs text-muted hover:text-accent">' +
      esc(a ? a.cat : T("navCat")) + "</a>";

    view.innerHTML = '<div class="mb-4 flex items-center gap-2">' + crumbs + "</div>" +
      '<div class="animate-pulse space-y-3"><div class="h-7 w-3/4 rounded bg-accent-soft/50"></div>' +
      '<div class="h-4 w-1/3 rounded bg-accent-soft/30"></div>' +
      '<div class="h-64 rounded-xl bg-accent-soft/20"></div>' +
      '<p class="pt-2 text-center text-xs text-muted">' + esc(T("loading")) + "</p></div>";

    fetchPost(path).then(function (raw) {
      var parts = splitFrontMatter(raw);
      var body = parts.body.replace(/^\s*#\s+.*(\r?\n)+/, ""); // 去掉与页面标题重复的 H1
      var html = window.marked ? window.marked.parse(body, { gfm: true, breaks: true }) : "<pre>" + esc(body) + "</pre>";

      var box = document.createElement("div");
      box.className = "article-body";
      box.innerHTML = html;

      var dir = path.slice(0, path.lastIndexOf("/"));
      $$("img", box).forEach(function (img) {
        var src = img.getAttribute("src") || "";
        if (!src || /^(https?:|data:|blob:)/i.test(src)) return;
        img.setAttribute("src", "./" + encodePath(dir + "/" + src.replace(/^\.\//, "")));
        img.setAttribute("loading", "lazy");
        img.setAttribute("decoding", "async");
        img.classList.add("lazy-img");
      });

      var title = a ? a.title : (parts.meta.match(/^title:[ \t]*(.+)$/m) || [])[1] || path;
      var date = a ? a.date : (parts.meta.match(/^updated_at:[ \t]*(\d{4}-\d{2}-\d{2})/m) || [])[1] || "";
      var sameCat = state.data.articles.filter(function (x) { return a && x.cat === a.cat; });
      var idx = sameCat.findIndex(function (x) { return x.path === path; });
      var prev = idx > 0 ? sameCat[idx - 1] : null;
      var next = idx >= 0 && idx < sameCat.length - 1 ? sameCat[idx + 1] : null;

      var pager = "";
      if (prev || next) {
        pager = '<nav class="mt-10 grid gap-2 border-t border-line pt-5 sm:grid-cols-2">';
        pager += prev ? '<a href="' + postHref(prev.path) + '" class="rounded-xl border border-line bg-card/60 px-4 py-3 hover:border-accent/40">' +
          '<span class="block text-[11px] text-muted">' + esc(T("prev")) + "</span>" +
          '<span class="clamp-2 mt-0.5 text-sm text-ink">' + esc(prev.title) + "</span></a>" : "<span></span>";
        pager += next ? '<a href="' + postHref(next.path) + '" class="rounded-xl border border-line bg-card/60 px-4 py-3 text-right hover:border-accent/40">' +
          '<span class="block text-[11px] text-muted">' + esc(T("next")) + "</span>" +
          '<span class="clamp-2 mt-0.5 text-sm text-ink">' + esc(next.title) + "</span></a>" : "<span></span>";
        pager += "</nav>";
      }

      var copyBtn =
        '<button type="button" data-copy class="copy-btn" aria-label="' + esc(T("copyAll")) + '">' +
          '<svg viewBox="0 0 24 24" class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="2" ' +
            'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
            '<rect x="9" y="9" width="11" height="11" rx="2"></rect>' +
            '<path d="M5 15V5a2 2 0 0 1 2-2h10"></path>' +
          "</svg>" +
          '<span data-copy-label>' + esc(T("copyAll")) + "</span>" +
        "</button>";

      view.innerHTML = '<div class="mb-4 flex items-center gap-2">' + crumbs + copyBtn + "</div>" +
        '<article class="rounded-2xl border border-line bg-card px-4 py-6 sm:px-8 sm:py-8">' +
          '<h1 class="font-serif text-[22px] leading-snug text-ink sm:text-2xl">' + esc(title) + "</h1>" +
          '<p class="mt-2 flex items-center gap-2 text-xs text-muted">' +
            '<span class="rounded bg-accent-soft/70 px-1.5 py-0.5 text-accent/90">' + esc(a ? a.cat : "") + "</span>" +
            (date ? "<span>" + esc(T("updatedAt")) + " " + esc(fmtDate(date)) + "</span>" : "") +
          "</p>" +
          '<div class="mt-6">' + box.outerHTML + "</div>" +
        "</article>" + pager;

      convertContent(view);
      bindLazyImages(view);
      bindCopyButton(title);
      document.title = title + " · " + T("brand");
    }).catch(function () {
      view.innerHTML = '<div class="mb-4 flex items-center gap-2">' + crumbs + "</div>" +
        '<p class="py-14 text-center text-sm text-muted">' + esc(T("loadFail")) + "</p>";
      convertContent(view);
    });
  }

  function fetchPost(path) {
    if (state.posts[path]) return Promise.resolve(state.posts[path]);
    return fetch("./" + encodePath(path), { cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error(r.status);
      return r.text();
    }).then(function (t) {
      state.posts[path] = t;
      return t;
    });
  }

  /* ---------------------------------------------------------------- 关于 */

  function renderAbout() {
    view.innerHTML =
      '<section class="rounded-2xl border border-line bg-card px-5 py-8 sm:px-8">' +
        '<h1 class="font-serif text-xl text-ink">' + esc(T("aboutTitle")) + "</h1>" +
        '<p class="mt-4 font-serif text-lg leading-relaxed text-accent">' + esc(T("aboutLead")) + "</p>" +

        '<div class="mt-7 rounded-xl border border-dashed border-accent/30 bg-accent-soft/40 px-4 py-5">' +
          '<p class="text-sm text-ink/85">' + esc(T("aboutPwa")) + "</p>" +
          '<button id="installBtn" type="button" class="mt-3 rounded-full bg-accent px-5 py-2 text-sm text-white transition-opacity hover:opacity-90">' +
            esc(T("aboutPwaBtn")) + "</button>" +
          '<p class="mt-3 text-xs leading-relaxed text-muted">' + esc(T("aboutPwaHint")) + "</p>" +
        "</div>" +

        '<div class="mt-7 border-t border-line pt-5">' +
          '<p class="text-sm leading-relaxed text-ink/85">' + esc(T("aboutContact")) + "</p>" +
          '<a href="mailto:wangyi2030@2925.com" class="mt-2 inline-block font-serif text-lg text-accent underline underline-offset-4">wangyi2030@2925.com</a>' +
        "</div>" +
      "</section>";

    convertContent(view);
    document.title = T("aboutTitle") + " · " + T("brand");

    var btn = $("#installBtn");
    if (btn) {
      btn.addEventListener("click", function () {
        if (state.installPrompt) {
          state.installPrompt.prompt();
          state.installPrompt.userChoice.then(function () { state.installPrompt = null; });
        } else if (window.matchMedia("(display-mode: standalone)").matches) {
          btn.textContent = T("aboutPwaDone");
        } else {
          alert(T("aboutPwaHint"));
        }
      });
      if (window.matchMedia("(display-mode: standalone)").matches) btn.textContent = T("aboutPwaDone");
    }
  }

  /* ---------------------------------------------------------------- 路由 */

  function parseHash() {
    var raw = location.hash.replace(/^#/, "") || "/";
    var qs = "";
    var qi = raw.indexOf("?");
    if (qi >= 0) { qs = raw.slice(qi + 1); raw = raw.slice(0, qi); }
    var segs = raw.split("/").filter(Boolean).map(function (s) {
      try { return decodeURIComponent(s); } catch (e) { return s; }
    });
    var params = {};
    qs.split("&").forEach(function (kv) {
      if (!kv) return;
      var i = kv.indexOf("=");
      var k = i < 0 ? kv : kv.slice(0, i);
      var v = i < 0 ? "" : kv.slice(i + 1);
      try { params[decodeURIComponent(k)] = decodeURIComponent(v); } catch (e) {}
    });
    return { segs: segs, params: params };
  }

  function setActiveTab(name) {
    $$("[data-nav]").forEach(function (el) {
      el.classList.toggle("is-active", el.getAttribute("data-nav") === name);
    });
  }

  function render() {
    if (!state.data) return;
    var r = parseHash();
    var head = r.segs[0] || "home";

    setActiveTab(head === "post" ? "cat" : head === "search" ? "" : head);
    window.scrollTo({ top: 0, behavior: "auto" });

    if (head === "cat") { renderCat(r.segs[1] ? decodeURIComponentSafe(r.segs[1]) : ""); return; }
    if (head === "about") { renderAbout(); return; }
    if (head === "search") { state.q = r.params.q || ""; renderSearch(); return; }
    if (head === "post") { renderPost(r.segs.slice(1).join("/")); return; }
    document.title = T("brand") + " · " + T("slogan");
    renderHome();
  }

  function decodeURIComponentSafe(s) { try { return decodeURIComponent(s); } catch (e) { return s; } }

  /* ---------------------------------------------------------------- 启动 */

  function onSearchInput(v) {
    state.q = v;
    var target = "#/search";
    var q = v.trim();
    if (q) target += "?q=" + encodeURIComponent(q);
    if (location.hash.indexOf("#/search") === 0 || q) {
      history.replaceState(null, "", target);
      if (state.data) renderSearch();
    }
  }

  function debounce(fn, wait) {
    var t;
    return function (v) {
      clearTimeout(t);
      t = setTimeout(function () { fn(v); }, wait);
    };
  }

  function init() {
    applyChrome();
    $("#year").textContent = new Date().getFullYear();

    var debounced = debounce(onSearchInput, 180);
    ["#q", "#qMob"].forEach(function (sel) {
      var el = $(sel);
      if (!el) return;
      el.addEventListener("input", function () { debounced(el.value); });
      el.addEventListener("keydown", function (e) {
        if (e.key === "Enter") { e.preventDefault(); onSearchInput(el.value); el.blur(); }
      });
    });

    $("#langBtn").addEventListener("click", function () {
      setLang(state.lang === "zh-TW" ? "zh-CN" : "zh-TW");
    });

    window.addEventListener("hashchange", render);

    window.addEventListener("beforeinstallprompt", function (e) {
      e.preventDefault();
      state.installPrompt = e;
    });

    if ("serviceWorker" in navigator && location.protocol.indexOf("http") === 0) {
      // 只有「本来就有旧版 worker 在管这个页面」时才自动刷新一次，
      // 避免首次安装时 controllerchange 引起的多余跳转。
      var hadController = !!navigator.serviceWorker.controller;
      var reloaded = false;
      navigator.serviceWorker.addEventListener("controllerchange", function () {
        if (!hadController || reloaded) return;
        reloaded = true;
        location.reload();
      });
      navigator.serviceWorker.register("./sw.js").catch(function () {});
    }

    fetch(DATA_URL, { cache: "no-cache" })
      .then(function (r) {
        if (!r.ok) throw new Error(r.status);
        return r.json();
      })
      .then(function (d) {
        state.data = d;
        // 先渲染，不等繁体转换包；转换包到位后再就地转换。
        render();
        if (state.lang === "zh-TW") {
          ensureConverter().then(function (conv) {
            if (!conv) return;
            applyChrome();
            convertContent(document.body);
            document.title = T("brand") + " · " + T("slogan");
          });
        }
      })
      .catch(function () {
        view.innerHTML = '<p class="py-16 text-center text-sm text-muted">' + esc(T("loadFail")) + "</p>";
      });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
