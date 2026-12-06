#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
生成站点用的文章索引
====================

扫描 articles 目录下的各个分类（含文章子目录的目录），把每篇文章的
标题、分类、抓取日期、摘要汇总成 assets/articles.json，供静态站点读取。

用法：
    python scripts/build_site_index.py
    python scripts/build_site_index.py --out assets/articles.json
"""

import argparse
import json
import os
import re
import sys
from datetime import datetime, timedelta, timezone

CN_TZ = timezone(timedelta(hours=8))

# 分类展示顺序；不在列表里的目录按名称排在后面
CATEGORY_ORDER = ["上供下施", "不二法门", "修身改命", "养生之道", "戒色案例"]

# 文章都放在这个目录下，与站点代码分开
ARTICLES_DIR = "articles"

# 不是文章目录的顶层目录
SKIP_DIRS = {".git", ".github", "scripts", "assets", "node_modules", "docs", "articles"}

SUMMARY_LEN = 100

FM_DATE = re.compile(r"^updated_at:[ \t]*([0-9]{4}-[0-9]{2}-[0-9]{2})", re.M)
H1 = re.compile(r"^#\s+(.+?)\s*$", re.M)
IMG = re.compile(r"!\[[^\]]*\]\([^)]*\)")
LINK = re.compile(r"\[([^\]]*)\]\([^)]*\)")
INLINE = re.compile(r"[*_`>#|]+")


def split_front_matter(text):
    """返回 (元数据文本, 正文)。没有 front matter 时元数据为空。"""
    m = re.match(r"\A---\r?\n(.*?)\r?\n---\r?\n", text, re.S)
    if not m:
        return "", text
    return m.group(1), text[m.end():]


def make_summary(body):
    text = IMG.sub(" ", body)
    text = LINK.sub(r"\1", text)
    text = INLINE.sub(" ", text)
    text = re.sub(r"^\s*[-+]\s+", " ", text, flags=re.M)   # 列表符号
    text = re.sub(r"\s+", " ", text).strip()
    # 开头的正文可能又是一行标题，去掉
    text = text.lstrip("# ").strip()
    if len(text) > SUMMARY_LEN:
        text = text[:SUMMARY_LEN].rstrip() + "…"
    return text


def read_article(path, category, rel_path=None):
    raw = open(path, encoding="utf-8-sig", errors="replace").read()
    meta, body = split_front_matter(raw)

    m = FM_DATE.search(meta)
    date = m.group(1) if m else ""

    m = H1.search(body)
    if m:
        title = INLINE.sub("", m.group(1)).strip()
        body = body[m.end():]
    else:
        title = os.path.splitext(os.path.basename(path))[0]

    return {
        "title": title,
        "cat": category,
        "path": (rel_path or path).replace(os.sep, "/"),
        "date": date,
        "summary": make_summary(body),
    }


def find_articles(root):
    # 文章统一放在 articles/ 下；早期版本直接放在仓库根目录，兼容之。
    base = os.path.join(root, ARTICLES_DIR)
    prefix = ARTICLES_DIR + "/"
    if not os.path.isdir(base):
        base, prefix = root, ""

    categories = []
    for name in os.listdir(base):
        if name in SKIP_DIRS or name.startswith("."):
            continue
        cdir = os.path.join(base, name)
        if not os.path.isdir(cdir):
            continue
        subs = [
            d for d in os.listdir(cdir)
            if os.path.isdir(os.path.join(cdir, d))
        ]
        if not any(
            any(f.endswith(".md") for f in os.listdir(os.path.join(cdir, s)))
            for s in subs
        ):
            continue
        categories.append(name)

    categories.sort(key=lambda c: (
        CATEGORY_ORDER.index(c) if c in CATEGORY_ORDER else len(CATEGORY_ORDER), c
    ))

    articles = []
    for cat in categories:
        cdir = os.path.join(base, cat)
        for sub in sorted(os.listdir(cdir)):
            sdir = os.path.join(cdir, sub)
            if not os.path.isdir(sdir):
                continue
            mds = [f for f in sorted(os.listdir(sdir)) if f.endswith(".md")]
            if not mds:
                continue
            rel = f"{prefix}{cat}/{sub}/{mds[0]}"
            articles.append(read_article(os.path.join(root, rel), cat, rel))

    return categories, articles


def build(root):
    categories, articles = find_articles(root)

    # 新的在前；同一天按标题排，保证每次生成顺序稳定
    articles.sort(key=lambda a: (a["date"] or "0000-00-00", a["title"]), reverse=True)

    stats = []
    for cat in categories:
        items = [a for a in articles if a["cat"] == cat]
        dates = [a["date"] for a in items if a["date"]]
        stats.append({
            "name": cat,
            "count": len(items),
            "latest": max(dates) if dates else "",
        })

    return {
        "generated_at": datetime.now(CN_TZ).isoformat(timespec="seconds"),
        "total": len(articles),
        "categories": stats,
        "articles": articles,
    }


def main():
    parser = argparse.ArgumentParser(description="生成法汇网的文章索引")
    parser.add_argument("--out", default=os.path.join("assets", "articles.json"),
                        help="输出文件路径，默认 assets/articles.json")
    args = parser.parse_args()

    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:  # noqa: BLE001
        pass

    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    data = build(root)

    out_path = os.path.join(root, args.out) if not os.path.isabs(args.out) else args.out
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "w", encoding="utf-8", newline="\n") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))

    size_kb = os.path.getsize(out_path) / 1024
    detail = "，".join(f"{c['name']} {c['count']}" for c in data["categories"])
    print(f"索引已生成：{out_path}")
    print(f"  共 {data['total']} 篇（{detail}），{size_kb:.1f} KB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
