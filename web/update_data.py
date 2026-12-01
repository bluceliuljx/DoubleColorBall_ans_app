#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
update_data.py — 抓取最新开奖数据 → app/data/latest.json

由 GitHub Actions 每天自动跑(见 .github/workflows/update-ssq-data.yml)。
网页端不能直接抓 500.com(浏览器 CORS 限制),所以走这条路:
    GitHub Action(服务器,无 CORS 限制)→ 写 JSON → 网页从 raw.githubusercontent.com 取
"""
import io
import json
import os
import re
import sys
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "data", "latest.json")
SRC = os.path.join(HERE, "data", "ssq_history.json")
URL = ("https://datachart.500.com/ssq/history/newinc/history.php"
       "?start=03001&end=99999")


def fetch():
    req = urllib.request.Request(URL, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read().decode("gbk", errors="replace")


def parse(html):
    rows = re.findall(r'<tr[^>]*class="t_tr1"[^>]*>(.*?)</tr>', html, re.S)
    out = []
    for r in rows:
        tds = re.findall(r"<td[^>]*>(.*?)</td>", r, re.S)
        tds = [re.sub(r"<[^>]+>", "", x).replace("&nbsp;", "").strip() for x in tds]
        if len(tds) != 17:
            continue
        out.append({
            "i": "20" + tds[1][:2] + tds[1][2:], "d": tds[16],
            "r": [int(tds[i]) for i in range(2, 8)], "b": int(tds[8]),
        })
    return out


def main():
    print(f"抓取 {URL}")
    html = fetch()
    new = parse(html)
    if not new:
        print("解析失败"); return 1
    old = []
    if os.path.exists(SRC):
        with io.open(SRC, encoding="utf-8") as f:
            old = json.load(f).get("draws", [])
    by = {d["i"]: d for d in old}
    before = len(by)
    for d in new:
        by[d["i"]] = d
    draws = [by[k] for k in sorted(by)]
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with io.open(OUT, "w", encoding="utf-8") as f:
        json.dump({"updated": draws[-1]["d"], "count": len(draws), "draws": draws},
                  f, ensure_ascii=False, separators=(",", ":"))
    print(f"共 {len(draws)} 期(新增 {len(draws)-before}) → {OUT}")
    # 同步更新内置快照
    with io.open(SRC, "w", encoding="utf-8") as f:
        json.dump({"updated": draws[-1]["d"], "count": len(draws), "draws": draws},
                  f, ensure_ascii=False, separators=(",", ":"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
