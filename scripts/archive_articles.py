#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
微信公众号文章抓取器
====================

输入一篇公众号文章链接，抓取正文文字和配图，输出到指定目录：

    <输出目录>/
        <文章标题>/
            <文章标题>.md      # 纯文字 markdown，图片用相对路径引用
            images/
                img_001.jpg
                img_002.png
                ...

特点：只用 Python 标准库，无需 pip 安装任何依赖。

用法：
    python a.py https://mp.weixin.qq.com/s/xxxxxxxx
    python a.py https://mp.weixin.qq.com/s/xxx -o D:\\durumu
    python a.py URL1 URL2 URL3 -o D:\\durumu                     # 批量

参数：
    url                 一个或多个公众号文章链接
    -o, --out           输出根目录，默认脚本所在的目录
    --no-images         只保存文字，不下载图片
    --timeout           单次请求超时秒数，默认 30
"""

import argparse
import html as htmllib
import os
import re
import sys
import time
import urllib.error
import urllib.request
from html.parser import HTMLParser
from urllib.parse import urlparse, parse_qs

# ---------------------------------------------------------------- 基础配置

UA = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 15_6 like Mac OS X) "
    "AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 "
    "MicroMessenger/8.0.30(0x18001e2f) NetType/WIFI Language/zh_CN"
)

HEADERS = {
    "User-Agent": UA,
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
    "Accept-Encoding": "identity",
}

IMG_HEADERS = dict(HEADERS)
IMG_HEADERS["Referer"] = "https://mp.weixin.qq.com/"
# 不要声明支持 webp：微信 CDN 会给支持 webp 的客户端返回 webp，保存成 .jpg 会名不副实
IMG_HEADERS["Accept"] = "image/jpeg,image/png,image/gif,*/*;q=0.8"

VOID_TAGS = {"br", "img", "hr", "meta", "link", "input", "source", "area", "base", "col", "embed", "param", "track", "wbr"}
BLOCK_TAGS = {
    "p", "section", "div", "article", "header", "footer", "main", "aside",
    "figure", "figcaption", "table", "thead", "tbody", "tfoot", "tr", "td", "th",
    "dl", "dt", "dd", "ul", "ol", "pre", "form", "fieldset", "hgroup",
}
# 这些标签整体丢弃（含内容）
DROP_TAGS = {"script", "style", "noscript", "svg", "iframe", "video", "audio", "canvas", "button", "input"}

MAX_TITLE_LEN = 80


# ---------------------------------------------------------------- 网络请求

def http_get(url, headers=None, timeout=30, binary=False, retries=3):
    """带重试的 GET，返回 str 或 bytes。"""
    headers = headers or HEADERS
    last_err = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                raw = resp.read()
                if binary:
                    return raw
                # 编码判断
                charset = resp.headers.get_content_charset()
                if not charset:
                    m = re.search(rb'charset=["\']?([\w-]+)', raw[:2048], re.I)
                    charset = m.group(1).decode() if m else "utf-8"
                try:
                    return raw.decode(charset, errors="replace")
                except LookupError:
                    return raw.decode("utf-8", errors="replace")
        except Exception as e:  # noqa: BLE001
            last_err = e
            if attempt < retries - 1:
                time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f"请求失败: {url}\n  {last_err}")


# ---------------------------------------------------------------- HTML 树

class Node:
    __slots__ = ("tag", "attrs", "children")

    def __init__(self, tag, attrs=None):
        self.tag = tag
        self.attrs = attrs or {}
        self.children = []

    def get(self, key, default=""):
        return self.attrs.get(key, default)

    def find_all(self, tag=None, id=None, cls=None):
        """深度优先查找符合条件的节点。"""
        out = []
        stack = [self]
        while stack:
            cur = stack.pop(0)
            for ch in cur.children:
                if isinstance(ch, Node):
                    if (tag is None or ch.tag == tag) \
                            and (id is None or ch.get("id") == id) \
                            and (cls is None or cls in ch.get("class", "").split()):
                        out.append(ch)
                    stack.append(ch)
        return out


class TreeBuilder(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = Node("root")
        self.stack = [self.root]

    def handle_starttag(self, tag, attrs):
        node = Node(tag, {k: (v or "") for k, v in attrs})
        self.stack[-1].children.append(node)
        if tag not in VOID_TAGS:
            self.stack.append(node)

    def handle_startendtag(self, tag, attrs):
        node = Node(tag, {k: (v or "") for k, v in attrs})
        self.stack[-1].children.append(node)

    def handle_endtag(self, tag):
        for i in range(len(self.stack) - 1, 0, -1):
            if self.stack[i].tag == tag:
                del self.stack[i:]
                return

    def handle_data(self, data):
        self.stack[-1].children.append(data)


# ---------------------------------------------------------------- Markdown 渲染

def _clean_text(s):
    s = s.replace("\xa0", " ").replace("\u3000", " ")
    s = re.sub(r"[ \t\r\f\v]+", " ", s)
    return s


class MdRenderer:
    """把正文 DOM 渲染成纯文字 Markdown，图片就地转成本地引用。"""

    def __init__(self, image_saver=None):
        self.image_saver = image_saver      # callable(url) -> 相对路径 or None
        self.images = []                    # 已保存的图片信息
        self.dropped = 0

    # -- 对外
    def render(self, node):
        text = self._render_children(node)
        text = _clean_text(text)
        text = self._tidy(text)
        return text

    def _tidy(self, text):
        lines = [ln.strip() for ln in text.split("\n")]
        out, blank = [], 0
        for ln in lines:
            if ln == "":
                blank += 1
                if blank > 1:
                    continue
            else:
                blank = 0
            out.append(ln)
        return "\n".join(out).strip()

    # -- 内部
    def _render_children(self, node):
        return "".join(self._render(c) for c in node.children)

    def _inline(self, node):
        return self._render_children(node).strip()

    def _render(self, node):
        if isinstance(node, str):
            return node

        tag = node.tag
        if tag in DROP_TAGS:
            self.dropped += 1
            return ""

        if tag == "br":
            return "\n"

        if tag == "img":
            return self._render_img(node)

        if tag == "hr":
            return "\n\n---\n\n"

        if tag in ("h1", "h2", "h3", "h4", "h5", "h6"):
            inner = self._inline(node)
            return f"\n\n{'#' * int(tag[1])} {inner}\n\n" if inner else ""

        if tag == "li":
            inner = self._inline(node)
            return f"\n- {inner}" if inner else ""

        if tag == "blockquote":
            inner = self._render_children(node).strip()
            if not inner:
                return ""
            quoted = "\n".join("> " + ln if ln else ">" for ln in inner.split("\n"))
            return f"\n\n{quoted}\n\n"

        if tag == "pre":
            inner = self._render_children(node).strip("\n")
            return f"\n\n```\n{inner}\n```\n\n" if inner else ""

        if tag in ("strong", "b"):
            inner = self._inline(node)
            return f"**{inner}**" if inner else ""

        if tag in ("em", "i"):
            inner = self._inline(node)
            return f"*{inner}*" if inner else ""

        if tag in BLOCK_TAGS:
            inner = self._render_children(node)
            inner = inner.strip("\n")
            return f"\n\n{inner}\n\n" if inner.strip() else "\n"

        # span / a / font / section 之外的其它内联标签：只留文字
        return self._render_children(node)

    def _render_img(self, node):
        src = (node.get("data-src") or node.get("src") or "").strip()
        if not src or src.startswith("data:"):
            return ""
        # 微信公众号表情、图标一类的小图，跳过
        cls = node.get("class", "")
        if "emoji" in cls or "icon" in cls:
            return ""
        if not self.image_saver:
            return ""
        rel = self.image_saver(src)
        if not rel:
            return ""
        return f"\n\n![]({rel})\n\n"


# ---------------------------------------------------------------- 元数据提取

def meta_of(page):
    data = {}

    def search(pattern, default=""):
        m = re.search(pattern, page, re.S)
        return htmllib.unescape(m.group(1)).strip() if m else default

    data["title"] = search(r'<meta\s+property="og:title"\s+content="([^"]*)"') \
        or search(r'var\s+msg_title\s*=\s*["\']([^"\']*)["\']') \
        or search(r'<h1[^>]*class="[^"]*rich_media_title[^"]*"[^>]*>(.*?)</h1>') \
        or search(r"<title>(.*?)</title>") \
        or "未命名文章"
    data["title"] = re.sub(r"<[^>]+>", "", data["title"]).strip()

    data["account"] = search(r'var\s+nickname\s*=\s*["\']([^"\']*)["\']') \
        or search(r'id="js_name"[^>]*>(.*?)<') \
        or search(r'<meta\s+property="og:article:author"\s+content="([^"]*)"')

    data["author"] = search(r'var\s+author\s*=\s*["\']([^"\']*)["\']')

    # 发布时间：优先 var ct（时间戳），其次页面里的日期文本
    ts = search(r'var\s+ct\s*=\s*"(\d{9,12})"')
    if ts.isdigit():
        try:
            data["date"] = time.strftime("%Y-%m-%d %H:%M", time.localtime(int(ts)))
        except (ValueError, OSError):
            data["date"] = ""
    else:
        data["date"] = search(r'id="publish_time"[^>]*>([^<]*)<')

    data["url"] = search(r'var\s+msg_link\s*=\s*["\']([^"\']+)["\']') or ""
    return data


def find_content(root):
    for node in root.find_all(id="js_content"):
        return node
    for node in root.find_all("div", cls="rich_media_content"):
        return node
    return None


# ---------------------------------------------------------------- 合集（album）支持

ALBUM_ITEM_RE = re.compile(r'<li[^>]*js_album_item[^>]*>', re.S)


def is_album_url(url):
    return "appmsgalbum" in url and "album_id=" in url


def _parse_album_items(page):
    """从合集页 / 分页响应里解析文章条目。"""
    items = []
    for m in ALBUM_ITEM_RE.finditer(page):
        tag = m.group(0)

        def attr(name):
            mm = re.search(name + r'="([^"]*)"', tag)
            return htmllib.unescape(mm.group(1)).strip() if mm else ""

        link = attr("data-link")
        if not link:
            continue
        link = link.replace("http://", "https://", 1).split("#")[0]
        items.append({
            "msgid": attr("data-msgid"),
            "itemidx": attr("data-itemidx") or "1",
            "title": attr("data-title"),
            "link": link,
        })
    return items


def fetch_album(url, timeout=30, log=print):
    """翻页取全合集文章列表，返回 (合集名, 总篇数, 条目列表)。"""
    base = url.split("#")[0]
    page = http_get(base, timeout=timeout)

    m = re.search(r'(\d+)\s*篇内容', page)
    total = int(m.group(1)) if m else 0

    m = re.search(r'id="js_tag_name"[^>]*>(.*?)</div>', page, re.S)
    name = re.sub(r"<[^>]+>", "", m.group(1)).strip() if m else "未命名合集"

    items = _parse_album_items(page)
    seen = {it["msgid"] for it in items}
    log(f"      合集《{name}》，共 {total or '?'} 篇，首屏 {len(items)} 篇")

    sep = "&" if "?" in base else "?"
    guard = 0
    while items and (total == 0 or len(items) < total) and guard < 100:
        guard += 1
        last = items[-1]
        nxt = (f"{base}{sep}action=getalbum&count=10"
               f"&begin_msgid={last['msgid']}&begin_itemidx={last['itemidx']}"
               f"&is_reverse=0&asc=0")
        nxt_page = http_get(nxt, timeout=timeout)
        fresh = [it for it in _parse_album_items(nxt_page) if it["msgid"] not in seen]
        if not fresh:
            break
        for it in fresh:
            seen.add(it["msgid"])
        items.extend(fresh)
        log(f"      已取 {len(items)} 篇...")

    if total and len(items) > total:
        items = items[:total]
    return name, total, items


# ---------------------------------------------------------------- 文件工具

def safe_filename(name, maxlen=MAX_TITLE_LEN):
    """清掉 Windows / POSIX 非法字符，压掉多余空白。"""
    name = re.sub(r'[\\/:*?"<>|\r\n\t]', " ", name)
    name = re.sub(r"\s+", " ", name).strip()
    name = name.strip(". ")
    if len(name) > maxlen:
        name = name[:maxlen].rstrip(". ")
    return name or "未命名文章"


def guess_ext(url, content_type, raw=b""):
    """判断图片真实格式：先看文件头，再看 Content-Type，最后看 URL 参数。"""
    if raw[:3] == b"\xff\xd8\xff":
        return ".jpg"
    if raw[:8] == b"\x89PNG\r\n\x1a\n":
        return ".png"
    if raw[:6] in (b"GIF87a", b"GIF89a"):
        return ".gif"
    if raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        return ".webp"
    if raw[:2] == b"BM":
        return ".bmp"

    ct = (content_type or "").lower()
    for key, ext in (("jpeg", ".jpg"), ("jpg", ".jpg"), ("png", ".png"),
                     ("gif", ".gif"), ("webp", ".webp"), ("bmp", ".bmp"),
                     ("svg", ".svg")):
        if key in ct:
            return ext

    fmt = parse_qs(urlparse(url).query).get("wx_fmt", [""])[0].lower()
    if fmt in ("jpeg", "jpg"):
        return ".jpg"
    if fmt in ("png", "gif", "webp", "bmp", "svg"):
        return "." + fmt
    return ".jpg"


# ---------------------------------------------------------------- 主流程

def crawl(url, out_root, save_images=True, timeout=30, verbose=True):
    def log(msg):
        if verbose:
            print(msg, flush=True)

    log(f"[1/4] 抓取页面: {url}")
    page = http_get(url, timeout=timeout)
    return save_article(page, url, out_root, save_images, timeout, log)


def save_article(page, url, out_root, save_images=True, timeout=30, log=print):
    """把已经拿到手的 HTML 解析成 <标题>/<标题>.md + images/。"""
    if "环境异常" in page or "请在微信客户端打开链接" in page:
        raise RuntimeError("页面被拦截：需要在微信客户端打开，或链接已失效。")
    if "该内容已被发布者删除" in page or "此内容因违规无法查看" in page:
        raise RuntimeError("文章已被删除或无法查看。")

    meta = meta_of(page)
    title = meta["title"]
    log(f"      标题: {title}")

    builder = TreeBuilder()
    builder.feed(page)
    content = find_content(builder.root)
    if content is None:
        raise RuntimeError("没找到正文节点（js_content），页面结构可能改版了。")

    folder_name = safe_filename(title)
    article_dir = os.path.join(out_root, folder_name)
    image_dir = os.path.join(article_dir, "images")
    os.makedirs(article_dir, exist_ok=True)
    if save_images:
        os.makedirs(image_dir, exist_ok=True)

    # --- 图片下载器
    saved = {}

    def save_image(img_url):
        if img_url in saved:
            return saved[img_url]
        try:
            raw = http_get(img_url, headers=IMG_HEADERS, timeout=timeout, binary=True)
        except Exception as e:  # noqa: BLE001
            log(f"      ! 图片下载失败: {e}")
            return None
        ext = guess_ext(img_url, "", raw)
        fname = f"img_{len(saved) + 1:03d}{ext}"
        with open(os.path.join(image_dir, fname), "wb") as f:
            f.write(raw)
        rel = f"images/{fname}"
        saved[img_url] = rel
        return rel

    log("[2/4] 解析正文并下载图片...")
    renderer = MdRenderer(image_saver=save_image if save_images else None)
    body = renderer.render(content)
    if not body.strip():
        raise RuntimeError("正文内容为空，可能是特殊排版（如图文卡片），无法提取文字。")

    # --- 组装 md（YAML 元数据 + 标题 + 正文；不写公众号名和发布时间）
    head = [
        "---",
        f"url: {url}",
        "---",
        "",
        f"# {title}",
        "",
    ]

    md = "\n".join(head) + "\n" + body + "\n"

    md_path = os.path.join(article_dir, f"{folder_name}.md")
    with open(md_path, "w", encoding="utf-8", newline="\n") as f:
        f.write(md)

    log(f"[3/4] Markdown 已保存: {md_path}")
    log(f"[4/4] 图片 {len(saved)} 张 -> {image_dir if save_images else '(已跳过)'}"
        f" ｜ 正文字数约 {len(body)}")
    return {
        "title": title,
        "dir": article_dir,
        "md": md_path,
        "images": len(saved),
    }


def main():
    # Windows 控制台偶发 GBK 编码问题，统一成 utf-8 输出
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:  # noqa: BLE001
        pass

    parser = argparse.ArgumentParser(
        description="抓取微信公众号文章（单篇或合集）文字与图片，保存为 Markdown。")
    parser.add_argument("urls", nargs="*", help="文章链接或合集(appmsgalbum)链接（可多个）")
    parser.add_argument("-o", "--out", default=None,
                        help="输出根目录，默认脚本所在的目录")
    parser.add_argument("--no-images", action="store_true", help="只保存文字，不下载图片")
    parser.add_argument("--timeout", type=int, default=30, help="请求超时秒数，默认 30")
    parser.add_argument("--limit", type=int, default=0,
                        help="合集最多抓前 N 篇，0 表示全部")
    parser.add_argument("--html", default="",
                        help="改为解析本地已保存的网页 HTML（页面过大导致在线抓取超时时用）")
    parser.add_argument("--url", default="",
                        help="配合 --html，写入 md 里的原文链接")
    args = parser.parse_args()

    # 不指定 -o 时，保存在脚本所在目录
    script_dir = os.path.dirname(os.path.abspath(__file__))
    out_root = os.path.abspath(args.out or script_dir)
    os.makedirs(out_root, exist_ok=True)

    # 本地 HTML 模式：页面太大（几 MB）时在线抓会超时，先另存再解析
    if args.html:
        with open(args.html, encoding="utf-8", errors="replace") as f:
            page = f.read()
        link = args.url or meta_of(page)["url"]
        try:
            res = save_article(page, link, out_root,
                               save_images=not args.no_images,
                               timeout=args.timeout)
            print(f"[完成] {res['dir']}")
            return 0
        except Exception as e:  # noqa: BLE001
            print(f"[失败] {args.html}\n  {e}", file=sys.stderr)
            return 1

    # 先把"合集链接"展开成一堆文章链接
    tasks = []          # [(url, 备注)]
    for raw in args.urls:
        url = raw.strip()
        if not url:
            continue
        if is_album_url(url):
            print(f"[合集] 解析合集链接: {url}")
            try:
                name, total, items = fetch_album(url, timeout=args.timeout)
            except Exception as e:  # noqa: BLE001
                print(f"[失败] 合集解析失败: {url}\n  {e}", file=sys.stderr)
                continue
            if not items:
                print(f"[警告] 合集《{name}》没解析到任何文章", file=sys.stderr)
                continue
            if args.limit:
                items = items[:args.limit]
            for it in items:
                tasks.append((it["link"], it["title"]))
            print(f"      合计 {len(items)} 篇待抓取\n")
        else:
            tasks.append((url, ""))

    ok, fail = 0, 0
    for i, (url, hint) in enumerate(tasks, 1):
        if len(tasks) > 1:
            print(f"===== 第 {i}/{len(tasks)} 篇{f'：{hint}' if hint else ''} =====")
        try:
            res = crawl(url, out_root,
                        save_images=not args.no_images,
                        timeout=args.timeout)
            print(f"[完成] {res['dir']}")
            ok += 1
        except Exception as e:  # noqa: BLE001
            print(f"[失败] {url}\n  {e}", file=sys.stderr)
            fail += 1
        if len(tasks) > 1 and i < len(tasks):
            time.sleep(1.0)          # 稍微放慢，别把接口打急了

    print(f"\n共处理 {ok + fail} 篇，成功 {ok} 篇，失败 {fail} 篇。输出目录：{out_root}")
    return 0 if fail == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
