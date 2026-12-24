"""🌏 중국·아시아 소식 — 하나증권 김경환(중국/신흥국 전략) + 한국투자증권 정정영(미국/중국 전략, 사용자 12/24) 텔레그램 → site/data/cn_news.json (📡 신호 탭 '🌏 중국·아시아' 단추)
사용자 12/24: "하나하나 읽기엔 시간이 부족한데 정보가 좋다 — 보유·관심·공동 종목, 그다음 그 종목이 든 산업, 그 외 정말 중요한 뉴스·일정을 골라 한국어로".
1) 공개 미리보기(t.me/s) 글 하나 = 소식 하나. 글에 한글 요약 + 중국어 원문 제목 + 원문 주소가 같이 있음 → 글을 재료로 쓰고 원문은 링크만 (중국·대만 언론은 자동 읽기를 막음)
2) 저녁에 PC Claude 가 한 번에 읽고 중요도·쉬운 제목·일정을 매김: bundle() → tools/news_digest_task.md 'cn_' → tg_news.merge → cache/news_digest.json
3) tg_news.py 가 부름 (수집·묶음·합치기 모두) · 일정(sched)과 ★★★ 소식은 feed.py 가 ⏰ 일정·🔔 새 소식에도 넣음
4) 같은 소식은 더 알찬 글 하나만 (사용자 12/24 "중복된 내용은 삭제하고 더 퀄리티 있는 거를"): 주소·제목이 같으면 자동(dedup), 말만 다르면 PC Claude 가 dup 로 표시"""
import re
from datetime import datetime, timedelta

from common import CACHE, DATA, HTTP, KST, ROOT, load_yaml, now_kst, read_json, write_json
from sect import labels, rank

CHS = {"HANAchina": ("cn", "하나증권 김경환"), "G2strategy": ("g2-", "한국투자증권 정정영")}  # 채널: (글 id 앞머리, 이름)
KEEP = 7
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


def item2(txt):
    """G2strategy 글 → item() 과 같은 모양: 첫 줄 제목(없으면 첫 '~' 인용) + •·~·>>·▶ 줄 · 제목·주소뿐이면 None."""
    u = re.search(r"https?://(?!t\.me/)\S+", txt)
    L = [s.strip(" •~>▶").strip() for s in re.split(r"\n|\s{2,}|={5,}|\s(?=https?://|•)", txt)]  # 앞부분만 보이는 긴 글은 빈칸 두 개로 붙어 옴
    L = [s for s in L if s and not s.startswith(("http", "[한투증권")) and (re.search("[가-힣]", s) or not re.search("[一-鿿]", s))]  # 중국어 원문 줄은 뺌
    if not L or len(L) < 2 and len(L[0]) < 40:  # 제목 한 줄뿐이면 40자 넘는 것만 ('트렌드포스: 서버 수요 하향 & 2027년 D램 공급 과잉 전환')
        return None
    x = [s for s in (L[1:] if len(L[0]) <= 120 else L) if len(s) > 15]
    return {"t": L[0] if len(L[0]) <= 120 else L[0][:119] + "…", "x": [s if len(s) <= 160 else s[:159] + "…" for s in x[:2]], "u": re.sub(r"#from=\w+$|[?&]utm_.*$", "", u[0]) if u else ""} if x or len(L) < 2 else None


def parse(ch, txt):
    return (item if ch == "HANAchina" else item2)(txt)


def posts(ch, pages=3):
    """{글 번호: (시각, 글자)} 최신 쪽부터 — 미리보기 한 쪽 = 글 20개쯤."""
    from tg_news import msg_text
    out, before = {}, ""
    for _ in range(pages):
        h = HTTP.get(f"https://t.me/s/{ch}{before}", tries=2, timeout=20).text
        for b in h.split('data-post="')[1:]:
            i, dt, m = int(b.split('"', 1)[0].split("/")[1]), re.search(r'datetime="([^"]+)"', b), re.search(r'tgme_widget_message_text[^>]*>(.*?)</div>', b, re.S)
            if dt and m:
                out[i] = (datetime.fromisoformat(dt[1]).astimezone(KST), msg_text(m[1]))
        if not out:
            break
        before = f"?before={min(out)}"
    return out


def dedup(out, dg):
    """같은 소식은 더 알찬 글 하나만 남기고, 나머지는 남은 글의 also(다른 채널 링크)로. 같은 소식 = 원문 주소가 같음 · 제목이 거의 같음 · PC Claude 가 dup 로 표시.
    더 알찬 쪽 = 중요도를 매긴 글 → 중요도 높은 글 → 내용이 긴 글."""
    from tg_news import same
    best = sorted(out, key=lambda a: (bool((dg.get(a["id"]) or {}).get("dup")), -a.get("imp", 0), -sum(map(len, a["o"]["x"])), a["id"]))
    keep, to = [], {}
    for a in best:
        d = (dg.get(a["id"]) or {}).get("dup")
        k = next((b for b in keep if b["id"] == to.get(d, d) or b["u"] == a["u"] or same(b["o"]["t"], a["o"]["t"])), None)
        to[a["id"]] = k["id"] if k else a["id"]
        if not k:
            keep.append(a)
            continue
        if a["src"][0] not in k["src"]:  # 같은 채널이 다시 올린 글은 링크도 필요 없음
            k["src"] = k["src"] + a["src"][:1]
            k.setdefault("also", []).append({"p": a["p"], "who": a["src"][0]})
    return keep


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
        who = next(w for p, w in CHS.values() if a["id"].startswith(p))
        also = [z for z in a.get("also") or [] if z["who"] != who]
        out.append({**{k: a[k] for k in ("id", "d", "hm", "u", "p", "o")}, **({"also": also} if also else {}), "t": e.get("tk") or o["t"], "x": e.get("pts") or o["x"], "sec": sec, "codes": cs[:4], "nm": [T[c][0] for c in cs[:4]], "r": rank(cs, sec, S), "src": [who, *(z["who"] for z in also)],
                    **({"imp": e["imp"]} if e.get("imp") else {}), **({"sch": e["sched"]} if e.get("sched") else {})})
    out = sorted(dedup(out, dg), key=lambda a: (a["d"], a["hm"]), reverse=True)
    if out != (read_json(OUT) or {}).get("items"):
        write_json(OUT, {"updated_at": now_kst().strftime("%Y-%m-%d %H:%M"), "who": " · ".join(w for _, w in CHS.values()), "items": out})
    return out


def collect(pages=3):
    """→ (저장한 소식, {글 id: 원문 글자}) · 한 채널이 안 되면 나머지는 저장하고 마지막에 알림."""
    items, raw, bad = {a["id"]: a for a in (read_json(OUT) or {}).get("items") or []}, {}, []
    for ch, (pre, _) in CHS.items():
        try:
            P = posts(ch, pages)
        except Exception as e:  # noqa: BLE001
            bad.append(f"{ch} {type(e).__name__}")
            continue
        for i, (ts, txt) in P.items():
            if o := parse(ch, txt):
                p, k = f"https://t.me/{ch}/{i}", f"{pre}{i}"
                raw[k] = txt
                items[k] = {**({"also": items[k]["also"]} if (items.get(k) or {}).get("also") else {}), "id": k, "d": ts.strftime("%Y-%m-%d"), "hm": ts.strftime("%H:%M"), "u": o.pop("u") or p, "p": p, "o": o}
    out = export(items.values())
    if bad and not raw:
        raise RuntimeError(" · ".join(bad))
    if bad:
        print("못 받은 채널:", bad)
    return out, raw


def bundle():
    """아직 중요도를 안 매긴 글 전부 → transcripts/news/cn_날짜.txt 하나 (git 에 안 올라감) → 파일 이름. 맨 끝에 이미 고른 글 제목 (같은 소식이면 dup 로 가리키게)."""
    dg, S = read_json(CACHE / "news_digest.json") or {}, load_yaml("stocks.yaml")
    out, raw = collect(4)
    new = [a for a in out[::-1] if a["id"] not in dg and a["id"] in raw and a["d"] >= (now_kst().date() - timedelta(days=2)).isoformat()]
    if not new:
        return None
    done = "\n".join(f"{a['id']} | {a['d'][5:]} | {a['t']}" for a in out if a.get("imp", 0) >= 2)
    mine = "\n".join(f"# {g}: " + ", ".join(f"{h['name']}={h['code']}" for h in S.get(k) or []) for g, k in (("보유", "holdings"), ("관심", "watchlist"), ("공동", "joint")))
    f = ROOT / "transcripts" / "news" / f"cn_{now_kst():%Y%m%d}.txt"
    f.write_text(f"# 🌏 중국·아시아 채널 글 {len(new)}개 — 지침의 'cn_ 파일' 칸대로 모두 매기기\n{mine}\n\n" + "\n\n".join(f"=== id: {a['id']} ({a['d'][5:]} {a['hm']} · {a['src'][0]})\n{raw[a['id']][:1800]}" for a in new)
                 + f"\n\n### 이미 고른 글 (같은 소식이면 dup 에 이 id)\n{done}\n", encoding="utf-8")
    return f.name


def _test():
    a = item(">>중국, 희토류 수출 전면 금지 검토 (로이터)\n\n•중국이 미국의 대중 반도체 수출 규제 강화에 대응해 희토류 수출 통제를 확대\n\n•현재 17종 중 7종만 통제하고 있음을 밝혔음\n\n>稀土 https://wallstreetcn.com/articles/1#from=ios")
    assert a == {"t": "중국, 희토류 수출 전면 금지 검토 (로이터)", "x": ["중국이 미국의 대중 반도체 수출 규제 강화에 대응해 희토류 수출 통제를 확대", "현재 17종 중 7종만 통제하고 있음을 밝혔음"], "u": "https://wallstreetcn.com/articles/1"}, a
    assert item("•중국 개장 로봇 테마 최상위\n•유니트리 +3.7%") is None and item("https://t.me/x/1") is None
    b = item(">>모건스탠리 2027년 로봇 연감 (2)  •AI 컴퓨팅 파워의 다음 성장 단계가 우주로 확장되고 있음  •동시에 저비용 드론이 전장을 재편하고 있으며")
    assert b["t"] == "모건스탠리 2027년 로봇 연감 (2)" and len(b["x"]) == 2 and b["u"] == "", b
    c = item2("citi, AI 투자 둔화 초기 신호 포착\n\n• 미국 11월 컴퓨터/전자기기 주문은 전월대비 0.1% 증가에 불과\n\n花旗看到AI投资放缓早期信号\n https://wallstreetcn.com/articles/3788815#from=android")
    assert c == {"t": "citi, AI 투자 둔화 초기 신호 포착", "x": ["미국 11월 컴퓨터/전자기기 주문은 전월대비 0.1% 증가에 불과"], "u": "https://wallstreetcn.com/articles/3788815"}, c
    d = item2("[한투증권 미국/중국 전략 정정영]   • 미국 전략 Note: 낯설다고 위험한 것이 아니다   >> 최근 미국 금융시장 변동성에 대한 해석입니다   ========================   ▶ 미국이 낯선 투자자")
    assert d["t"] == "미국 전략 Note: 낯설다고 위험한 것이 아니다" and d["x"][0].startswith("최근 미국"), d
    assert item2("유가 +3%대 급등\n\nhttps://n.news.naver.com/x") is None and item2("https://news.einfomax.co.kr/x") is None
    e = item2("트렌드포스: 서버 수요 전망 하향 조정 & 2027년 D램 시장이 완만한 공급 과잉 전환 예상  https://www.trendforce.com/research/download/RP261218KL")
    assert e["x"] == [] and e["t"].endswith("전환 예상") and e["u"].endswith("RP261218KL"), e
    z = lambda i, u, t, n, **k: {"id": i, "u": u, "p": "p" + i, "o": {"t": t, "x": ["가" * n]}, "src": ["하나" if i[0] == "c" else "한투"], **k}  # noqa: E731
    L = dedup([z("c1", "a", "씨티 투자 둔화 신호", 50, imp=2), z("g1", "a", "citi 초기 신호 포착", 90), z("g2", "b", "사이버캡 첫 외부 고객 인도", 90, imp=3), z("c2", "c", "테슬라 로보택시 개인 판매", 20, imp=2), z("g3", "d", "사이버캡 첫 외부 고객 인도", 90)], {"c2": {"dup": "g2"}})
    assert [(a["id"], [y["p"] for y in a.get("also", [])]) for a in L] == [("g2", ["pc2"]), ("c1", ["pg1"])], L
