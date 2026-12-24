"""🌏 중국·아시아 소식 — 하나증권 김경환(중국/신흥국 전략) 텔레그램 → site/data/cn_news.json (📡 신호 탭 '🌏 중국·아시아' 단추)
사용자 12/24: "하나하나 읽기엔 시간이 부족한데 정보가 좋다 — 보유·관심·공동 종목, 그다음 그 종목이 든 산업, 그 외 정말 중요한 뉴스·일정을 골라 한국어로".
1) 공개 미리보기(t.me/s) 글 하나 = 소식 하나. 글에 한글 요약 + 중국어 원문 제목 + 원문 주소가 같이 있음 → 글을 재료로 쓰고 원문은 링크만 (중국·대만 언론은 자동 읽기를 막음)
2) 저녁에 PC Claude 가 한 번에 읽고 중요도·쉬운 제목·일정을 매김: bundle() → tools/news_digest_task.md 'cn_' → tg_news.merge → cache/news_digest.json
3) tg_news.py 가 부름 (수집·묶음·합치기 모두) · 일정(sched)과 ★★★ 소식은 feed.py 가 ⏰ 일정·🔔 새 소식에도 넣음"""
import re
from datetime import datetime, timedelta

from common import CACHE, DATA, HTTP, KST, ROOT, load_yaml, now_kst, read_json, write_json
from sect import labels, rank

CH, WHO, KEEP = "HANAchina", "하나증권 김경환 (중국·신흥국 전략)", 7
OUT = DATA / "cn_news.json"


def item(txt):
    """글 → {t 제목, x 핵심 2줄, u 원문 주소} · 제목 한 줄뿐이거나 시세만 적은 글은 None."""
    L = [s.strip() for s in txt.splitlines() if s.strip()]
    i = next((i for i, s in enumerate(L) if s.startswith(">>")), None)
    if i is None:
        return None
    t, *more = re.split(r"\s+(?=•)", L[i].lstrip("> "))  # 앞부분만 보이는 긴 글은 한 줄로 붙어 옴
    x = [s.lstrip("• ").strip() for s in more + [s for s in L[i + 1:] if s.startswith("•")]]
    x = [s for s in x if len(s) > 15]
    u = re.search(r"https?://(?!t\.me/)\S+", txt)
    return {"t": t.strip()[:120], "x": [s if len(s) <= 160 else s[:159] + "…" for s in x[:2]], "u": re.sub(r"#from=\w+$", "", u[0]) if u else ""} if x else None


def posts(pages=3):
    """{글 번호: (시각, 글자)} 최신 쪽부터 — 미리보기 한 쪽 = 글 20개쯤."""
    from tg_news import msg_text
    out, before = {}, ""
    for _ in range(pages):
        h = HTTP.get(f"https://t.me/s/{CH}{before}", tries=2, timeout=20).text
        for b in h.split('data-post="')[1:]:
            i, dt, m = int(b.split('"', 1)[0].split("/")[1]), re.search(r'datetime="([^"]+)"', b), re.search(r'tgme_widget_message_text[^>]*>(.*?)</div>', b, re.S)
            if dt and m:
                out[i] = (datetime.fromisoformat(dt[1]).astimezone(KST), msg_text(m[1]))
        if not out:
            break
        before = f"?before={min(out)}"
    return out


def export(items):
    """중요도·쉬운 제목(news_digest)을 붙여 저장 — 바뀐 게 없으면 파일을 안 건드림 (PC 작업이 빈 커밋을 안 만들게)."""
    from tg_news import codes_of, terms
    S, T, dg = load_yaml("stocks.yaml"), terms(), read_json(CACHE / "news_digest.json") or {}
    cut, out = (now_kst().date() - timedelta(days=KEEP)).isoformat(), []
    for a in items:
        if a["d"] < cut:
            continue
        e, o = dg.get(a["id"]) or {}, a["o"]
        cs = [c for c in e.get("codes") or codes_of(re.sub(r"\([^()]*\)$", "", o["t"]), " ".join(o["x"]), T) if c in T]  # 끝 괄호 = 출처 (골드만삭스)
        sec = labels(f"{o['t']} {e.get('tk', '')}", " ".join(o["x"]))
        out.append({**{k: a[k] for k in ("id", "d", "hm", "u", "p", "o")}, "t": e.get("tk") or o["t"], "x": e.get("pts") or o["x"], "sec": sec, "codes": cs[:4], "nm": [T[c][0] for c in cs[:4]], "r": rank(cs, sec, S), "src": [WHO],
                    **({"imp": e["imp"]} if e.get("imp") else {}), **({"sch": e["sched"]} if e.get("sched") else {})})
    out.sort(key=lambda a: (a["d"], a["hm"]), reverse=True)
    if out != (read_json(OUT) or {}).get("items"):
        write_json(OUT, {"updated_at": now_kst().strftime("%Y-%m-%d %H:%M"), "who": WHO, "ch": CH, "items": out})
    return out


def collect():
    items = {a["id"]: a for a in (read_json(OUT) or {}).get("items") or []}
    for i, (ts, txt) in posts().items():
        o = item(txt)
        if o:
            p = f"https://t.me/{CH}/{i}"
            items[f"cn{i}"] = {"id": f"cn{i}", "d": ts.strftime("%Y-%m-%d"), "hm": ts.strftime("%H:%M"), "u": o.pop("u") or p, "p": p, "o": o}
    return export(items.values())


def bundle():
    """아직 중요도를 안 매긴 글 전부 → transcripts/news/cn_날짜.txt 하나 (git 에 안 올라감) → 파일 이름."""
    dg, S = read_json(CACHE / "news_digest.json") or {}, load_yaml("stocks.yaml")
    new = [(i, ts, x) for i, (ts, x) in sorted(posts(4).items()) if f"cn{i}" not in dg and item(x) and ts.date() >= now_kst().date() - timedelta(days=2)]
    if not new:
        return None
    mine = "\n".join(f"# {g}: " + ", ".join(f"{h['name']}={h['code']}" for h in S.get(k) or []) for g, k in (("보유", "holdings"), ("관심", "watchlist"), ("공동", "joint")))
    f = ROOT / "transcripts" / "news" / f"cn_{now_kst():%Y%m%d}.txt"
    f.write_text(f"# 🌏 {WHO} 채널 글 {len(new)}개 — 지침의 'cn_ 파일' 칸대로 모두 매기기\n{mine}\n\n" + "\n\n".join(f"=== id: cn{i} ({ts:%m/%d %H:%M})\n{x[:1800]}" for i, ts, x in new), encoding="utf-8")
    return f.name


def _test():
    a = item(">>중국, 희토류 수출 전면 금지 검토 (로이터)\n\n•중국이 미국의 대중 반도체 수출 규제 강화에 대응해 희토류 수출 통제를 확대\n\n•현재 17종 중 7종만 통제하고 있음을 밝혔음\n\n>稀土 https://wallstreetcn.com/articles/1#from=ios")
    assert a == {"t": "중국, 희토류 수출 전면 금지 검토 (로이터)", "x": ["중국이 미국의 대중 반도체 수출 규제 강화에 대응해 희토류 수출 통제를 확대", "현재 17종 중 7종만 통제하고 있음을 밝혔음"], "u": "https://wallstreetcn.com/articles/1"}, a
    assert item("•중국 개장 로봇 테마 최상위\n•유니트리 +3.7%") is None and item("https://t.me/x/1") is None
    b = item(">>모건스탠리 2027년 로봇 연감 (2)  •AI 컴퓨팅 파워의 다음 성장 단계가 우주로 확장되고 있음  •동시에 저비용 드론이 전장을 재편하고 있으며")
    assert b["t"] == "모건스탠리 2027년 로봇 연감 (2)" and len(b["x"]) == 2 and b["u"] == "", b
