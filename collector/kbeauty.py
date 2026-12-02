"""🏭 산업 탭: 아마존 K-뷰티 Top100 — 텔레그램 공개 채널 3곳 글을 읽어 날마다 쌓고 서로 맞춰 본다(크로스체크).
- 다올 박종현 (alexppark) 'Amazon K-Beauty 데일리': 나라별 순위 변동(⚡⚠️❌🆕) + 가끔 '📌 브랜드별 품목 수' 글
- 교보 (kyobofnbcosmetic) '아마존 K-뷰티 데일리': 나라별 K-뷰티 품목 수(= Top100 내 비중 %) + 6개국 브랜드별 합계
- 한투 김명주 (kmj_retailcosmetics) '브랜드별 제품 수': 에이피알·달바 등 나라별 품목 수 + 제품별 순위
- 대신 김다혜 (cosmeticsS2DS, 12/2~) 'Daily Amazon K-Beauty Ranking': 교보와 같은 모양 (나라별 % + 6개국 합계 + 브랜드 10곳) → 같은 날 비교에만 씀
- 브릴러 (BRILLER_Research): 가끔 한 브랜드의 6개국 개수 (이탈리아 포함)
나라×브랜드 표 = 다올 글의 품목 수가 있으면 그 값, 없으면 전날 표 − 탈락 + 신규 (config/amazon_kbeauty.yaml 에 손으로 옮긴 날이 우선)."""
import re
from datetime import timedelta

import pandas as pd

from common import CACHE, HTTP, REPORT, load_yaml, now_kst, read_json, write_json
from street import _text

C6 = ["미국", "영국", "독일", "프랑스", "스페인", "이탈리아"]
FLAG = {"🇺🇸": "미국", "🇬🇧": "영국", "🇩🇪": "독일", "🇫🇷": "프랑스", "🇪🇸": "스페인", "🇮🇹": "이탈리아"}
SRC = {"daol": ("alexppark", "Amazon K-Beauty 데일리"), "kyobo": ("kyobofnbcosmetic", "아마존 K-뷰티 데일리"),
       "kmj": ("kmj_retailcosmetics", "브랜드별 제품 수"), "briller": ("BRILLER_Research", "Top 100"),
       "daishin": ("cosmeticsS2DS", "Daily Amazon K-Beauty Ranking")}  # 대신 김다혜 (사용자 12/2) — 교보와 같은 모양: 나라별 % + 6개국 합계 + 브랜드 10곳 합계 (14곳 나라별 표는 그림이라 안 읽음)
BR_BRAND = {"메디큐브": "메디큐브", "medicube": "메디큐브", "달바": "달바", "d'alba": "달바"}  # 브릴러 글 첫 줄에 나온 브랜드 → 우리 이름


def _posts(channel, q, days=30):
    """공개 미리보기 검색 결과를 최근 days 일치까지 (한 쪽 20개씩 뒤로 넘김)."""
    out, before, cut = [], None, (now_kst() - timedelta(days=days)).strftime("%Y-%m-%d")
    for _ in range(6):
        html = HTTP.get(f"https://t.me/s/{channel}", params={"q": q, **({"before": before} if before else {})}).text
        blocks = html.split('data-post="')[1:]
        if not blocks:
            break
        for b in blocks:
            dt = re.search(r'datetime="([^"]+)"', b)
            if dt:
                out.append((b.split('"', 1)[0], pd.Timestamp(dt.group(1)).tz_convert("Asia/Seoul"), _text(b)))
        before = min(int(b.split('"', 1)[0].split("/")[1]) for b in blocks)
        if min(x[1] for x in out).strftime("%Y-%m-%d") < cut:
            break
    return out


def parse_daol(t):
    m = re.search(r"Amazon K-Beauty 데일리 \((\d{4}-\d{2}-\d{2})\)", t)
    if not m:
        return None
    c, block, counts, moves = None, False, {}, []
    for line in t.splitlines():
        s = line.strip()
        f = next((v for k, v in FLAG.items() if s.startswith(k)), None)
        if f:
            c, block = f, False
        elif s.startswith("📌"):
            block = True
        elif not s:
            block = False
        elif block and c:
            x = re.match(r"(.+?)\s+(\d+)$", s)
            if x:
                counts.setdefault(c, {})[x.group(1).strip()] = int(x.group(2))
        elif c:
            x = re.match(r"(⚡|⚠️?|❌|🆕)\s*(.+?)\s{2,}(.+?)\s+#(\d+)\s*(.*)$", s)
            if x:
                tail = x.group(5)
                chg = re.search(r"([▲▼])(\d+)", tail)
                moves.append({"c": c, "b": x.group(2).strip(), "t": x.group(3).strip(), "rank": int(x.group(4)),
                              **({"out": True} if "탈락" in tail else {}), **({"new": True} if "신규" in tail else {}),
                              **({"chg": int(chg.group(2)) * (1 if chg.group(1) == "▲" else -1)} if chg else {})})
    return m.group(1), {"counts": counts, "moves": moves}


def parse_kyobo(t):
    m = re.search(r"아마존 K-뷰티 데일리 \((\d{2})\.(\d{2})\.(\d{2})\)", t)
    if not m:
        return None
    share = {FLAG[f]: int(v) for f, v in re.findall(r"(🇺🇸|🇬🇧|🇩🇪|🇫🇷|🇪🇸|🇮🇹) \S+ (?:잠정 )?(\d+)%", t)}
    tot = re.search(r"6개국 합계 (?:잠정 )?[\d.]+% \((\d+)개\)", t)
    brands = {b.strip(): int(n) for b, n in re.findall(r"^\d+위 (.+?) (\d+)개", t, re.M)}
    return f"20{m.group(1)}-{m.group(2)}-{m.group(3)}", {"countries": share, "total": int(tot.group(1)) if tot else None, "brands": brands}


def parse_daishin(t):
    """대신 김다혜 '(26/12/02) Daily Amazon K-Beauty Ranking' → 교보와 같은 모양 {countries 나라별 개수(= Top100 안 %), total, brands 6개국 합계}."""
    m = re.search(r"\((\d{2})/(\d{2})/(\d{2})\)\s*Daily Amazon K-Beauty Ranking", t)
    if not m:
        return None
    share = {c: int(v) for c, v in re.findall(r"^(미국|영국|독일|프랑스|스페인|이탈리아) (\d+)%", t, re.M)}
    tot = re.search(r"6개국 합계 [\d.]+% · (\d+)개", t)
    brands = {b.strip(): int(n) for b, n in re.findall(r"^([^\d\n][^\n]*?) (\d+)개 \((?:▲|▼|–|-)", t, re.M)}
    return f"20{m.group(1)}-{m.group(2)}-{m.group(3)}", {"countries": share, "total": int(tot.group(1)) if tot else None, "brands": brands}


def parse_kmj(t, year):
    m = re.search(r"브랜드별 제품 수\((\d{1,2})/(\d{1,2})\)", t)
    if not m:
        return None
    brands, ranks, cur = {}, {}, None
    for line in t.splitlines():
        x = re.match(r"\d+\. (.+?) Top 100 내 제품 수: (.+)$", line.strip())
        if x:
            cur = x.group(1).strip()
            brands[cur] = {c: int(n) for c, n in re.findall(r"(\S+) (\d+)개", x.group(2))}
            continue
        x = re.match(r"- (.+?): (.+)$", line.strip())
        if x and cur:
            ranks.setdefault(cur, {})[x.group(1).strip()] = {c: int(n) for c, n in re.findall(r"(\S+) (\d+)위", x.group(2))}
    return f"{year}-{int(m.group(1)):02d}-{int(m.group(2)):02d}", {"brands": brands, "ranks": ranks}


def parse_briller(t, year, month):
    """브릴러 (BRILLER_Research, 사용자 12/1) '…M월 D일 기준 아마존 Beauty Top 100 국가별 진입 현황' — 한 브랜드의 6개국 개수 (이탈리아 포함, 제이퀀트 집계).
    해는 글 날짜로 (1월에 올라온 12월 글 = 작년)."""
    m = re.search(r"(\d{1,2})월 (\d{1,2})일 기준 아마존 Beauty Top 100 국가별 진입 현황", t)
    head = t.strip().split("\n")[0].lower()
    b = next((v for k, v in BR_BRAND.items() if k.lower() in head), None)
    if not m or not b:
        return None
    cnt = {FLAG[f]: int(n) for f, n in re.findall(r"(🇺🇸|🇬🇧|🇩🇪|🇫🇷|🇪🇸|🇮🇹) \S+ (\d+)개", t)}
    if not cnt:
        return None
    oth = re.search(r"기타 K뷰티 브랜드 전체 (\d+)개", t)
    y = year - (1 if int(m.group(1)) > month else 0)
    return f"{y}-{int(m.group(1)):02d}-{int(m.group(2)):02d}", {"brands": {b: cnt}, **({"other": {b: int(oth.group(1))}} if oth else {})}


def build(cache, cfg):
    """날짜별 나라×브랜드 표: 손으로 옮긴 날 > 다올 글의 품목 수 > 전날 − 탈락 + 신규."""
    alias = cfg.get("aliases") or {}
    nm = lambda b: alias.get(b, b)  # noqa: E731
    img = read_json(CACHE / "kbeauty_img.json") or {}  # 다올 그림 표를 내 컴퓨터의 Claude 가 옮긴 것 (tools/amazon_img.py)
    manual = cfg.get("days") or {}
    days, prev = {}, None
    br = cache.get("briller") or {}
    for d in sorted(set(cache["daol"]) | set(manual) | set(img) | set(br)):
        dl, man = cache["daol"].get(d) or {}, manual.get(d) or img.get(d) or {}
        if man.get("counts"):
            counts = {nm(b): list(v) for b, v in man["counts"].items()}
            how = "표 그림 (손으로 옮김)" if d in manual else "다올 표 그림 (Claude 가 옮기고 합계 점검)"
        elif prev is not None or dl.get("counts"):
            counts = {b: list(v) for b, v in (prev or {}).items()}
            how = "다올 글 품목 수" if len(dl.get("counts") or {}) == 6 else "추정: 전날 표 − 탈락 + 신규 (빠진 날이 있으면 틀릴 수 있어요)"
            for i, c in enumerate(C6):
                if c in (dl.get("counts") or {}):  # 그 나라 품목 수가 글에 있으면 그 값
                    for b in counts:
                        counts[b][i] = 0
                    for b, n in dl["counts"][c].items():
                        counts.setdefault(nm(b), [0] * 6)[i] = n
                    continue
                for mv in dl.get("moves") or []:
                    if mv["c"] == c and (mv.get("out") or mv.get("new")):
                        row = counts.setdefault(nm(mv["b"]), [0] * 6)
                        row[i] = max(0, row[i] + (1 if mv.get("new") else -1))
        else:
            continue
        ky, km, fix, dsn = cache["kyobo"].get(d), cache["kmj"].get(d), [], (cache.get("daishin") or {}).get(d)
        if d not in manual and ky and km:  # 다올 표가 교보·한투 둘과 다르고 교보·한투끼리 같으면 둘을 따름 (11/13 달바 다올 7 vs 교보·한투 9) · 한투엔 이탈리아 칸이 없어 그 칸은 그대로
            kb = {nm(b): n for b, n in ky["brands"].items()}
            for b, m in km["brands"].items():
                row = counts.get(nm(b), [0] * 6)
                new = [row[i] if c == "이탈리아" else m.get(c, 0) for i, c in enumerate(C6)]
                if kb.get(nm(b)) == sum(new) != sum(row):
                    fix.append(f"{nm(b)} {sum(row)}→{sum(new)}")
                    counts[nm(b)] = new
        if how.startswith("추정") and km:  # 추정한 날은 한투가 직접 센 5개국 숫자를 먼저 (11/23 메디큐브 프랑스 추정 9 vs 한투 12) · 이탈리아는 한투에 없어 그대로
            for b, m in km["brands"].items():
                row = counts.get(nm(b), [0] * 6)
                counts[nm(b)] = [row[i] if c == "이탈리아" else m.get(c, 0) for i, c in enumerate(C6)]
            how += " · 한투 글에 있는 브랜드는 한투 5개국 숫자"
        if d not in manual and br.get(d):  # 브릴러가 이탈리아까지 직접 센 날은 그 브랜드 6개국 전부 그 값 (11/30 메디큐브 이탈리아 추정 12 vs 브릴러 20)
            for b, m in br[d]["brands"].items():
                counts[b] = [m.get(c, 0) for c in C6]
            how += f" · {'·'.join(br[d]['brands'])} = 브릴러 6개국 숫자"
        counts = {b: v for b, v in counts.items() if any(v)}
        moves = man.get("moves") or [{**m, "b": nm(m["b"])} for m in dl.get("moves") or []]
        days[d] = {"counts": counts, "how": how, "moves": moves, "derived": man.get("derived"), **({"fix": fix} if fix else {}),
                   "kyobo": ky and {**ky, "brands": {nm(b): n for b, n in ky["brands"].items()}},
                   "daishin": dsn and {**dsn, "brands": {nm(b): n for b, n in dsn["brands"].items()}},
                   "kmj": km and {**km, "brands": {nm(b): v for b, v in km["brands"].items()},
                                  "ranks": {nm(b): v for b, v in km["ranks"].items()}}}
        prev = counts
    return days


def collect():
    cfg = load_yaml("amazon_kbeauty.yaml") or {}
    cache = read_json(CACHE / "kbeauty.json") or {}
    for k in SRC:
        cache.setdefault(k, {})
    fails = []
    for k, (ch, q) in SRC.items():
        try:
            for pid, dt, t in _posts(ch, q, days=30 if not cache[k] else 4):
                r = parse_daol(t) if k == "daol" else parse_kyobo(t) if k == "kyobo" else parse_kmj(t, dt.year) if k == "kmj" else parse_daishin(t) if k == "daishin" else parse_briller(t, dt.year, dt.month)
                if r and k == "briller":  # 같은 날 브랜드별로 글이 따로 올 수 있어 합침
                    e = cache[k].setdefault(r[0], {"brands": {}, "other": {}, "url": {}})
                    for b in r[1]["brands"]:
                        e["brands"][b], e["url"][b] = r[1]["brands"][b], f"https://t.me/{pid}"
                    e["other"].update(r[1].get("other") or {})
                elif r:
                    cache[k][r[0]] = {**r[1], "url": f"https://t.me/{pid}"}
        except Exception as e:  # noqa: BLE001 - 한 채널이 막혀도 쌓아 둔 값으로 보여준다
            fails.append(f"{ch}: {str(e)[:60]}")
    write_json(CACHE / "kbeauty.json", cache)
    if fails:
        REPORT.fail("아마존 K-뷰티 (텔레그램)", "; ".join(fails))
    else:
        REPORT.success("아마존 K-뷰티 (텔레그램)")
    return {**{k: v for k, v in cfg.items() if k not in ("days", "aliases")}, "countries": C6, "days": build(cache, cfg),
            "channels": {k: f"https://t.me/{ch}" for k, (ch, _) in SRC.items()}, "kmj": kmj_series(cache["kmj"], cfg.get("aliases") or {}), "briller": cache["briller"]}


def kmj_series(km, alias, rank_days=2):
    """🧴 종목 상세 '아마존 뷰티 Top100 우리 브랜드' 칸 (사용자 11/23 한투 김명주 그림 '에이피알 제품 수'): 한투 글 날짜마다 브랜드별 5개국 개수
    + 마지막 rank_days 날의 제품별 순위 (어제보다 ▲▼). 이름은 aliases 로 (에이피알 → 메디큐브)."""
    nm = lambda b: alias.get(b, b)  # noqa: E731
    ds = sorted(km)
    return {d: {"b": {nm(b): v for b, v in km[d]["brands"].items()}, "u": km[d].get("url"),
                **({"r": {nm(b): v for b, v in km[d]["ranks"].items()}} if d in ds[-rank_days:] else {})} for d in ds}


def _test():
    cfg = {"aliases": {"에이피알": "메디큐브"}}
    cache = {"daol": {"2026-11-22": {"counts": {c: {"메디큐브": 5} for c in C6}}, "2026-11-23": {"moves": []}}, "kyobo": {},
             "kmj": {"2026-11-23": {"brands": {"에이피알": {"미국": 14, "프랑스": 12}}, "ranks": {"에이피알": {"제로모공패드": {"미국": 1}}}, "url": "u"}}}
    d = build(cache, cfg)["2026-11-23"]
    assert d["counts"]["메디큐브"] == [14, 0, 0, 12, 0, 5] and "한투" in d["how"], d  # 추정한 날 → 한투 5개국, 이탈리아는 전날 그대로
    t = ("에이피알 메디큐브, 아마존 뷰티 시장에서 압도적인 존재감🔥\n\n11월 30일 기준 아마존 Beauty Top 100 국가별 진입 현황입니다.\n\n🇺🇸 미국 15개\n🇬🇧 영국 14개\n"
         "🇫🇷 프랑스 12개\n🇩🇪 독일 7개\n🇪🇸 스페인 16개\n🇮🇹 이탈리아 20개\n\n총 6개국에서 84개 제품이 Top 100에 진입해 있습니다.\n\n특히 비교 대상인 기타 K뷰티 브랜드 전체 49개를 크게 웃도는 수치입니다.")
    r = parse_briller(t, 2026, 12)
    assert r == ("2026-11-30", {"brands": {"메디큐브": {"미국": 15, "영국": 14, "프랑스": 12, "독일": 7, "스페인": 16, "이탈리아": 20}}, "other": {"메디큐브": 49}}), r
    assert parse_briller(t.replace("11월 30일", "12월 31일"), 2027, 1)[0] == "2026-12-31" and parse_briller("메디큐브 아마존 랭킹 추이 👍", 2026, 12) is None
    cache["briller"] = {"2026-11-23": r[1]}
    d = build(cache, cfg)["2026-11-23"]
    assert d["counts"]["메디큐브"] == [15, 14, 7, 12, 16, 20] and "브릴러" in d["how"], d  # 브릴러 날은 6개국 전부 (한투 5개국보다 먼저)
    ds = ("(26/12/02)\nDaily Amazon K-Beauty Ranking\n\n국가별 Top 100 내 K-뷰티\n\n미국 29% (▼5%p)\n영국 26% (–)\n독일 26% (–)\n프랑스 19% (▼1%p)\n스페인 29% (▲1%p)\n이탈리아 27% (▲2%p)\n\n"
          "6개국 합계 25.5% · 156개\n전일 대비 ▼3개\n\n브랜드별 6개국 합산\n\n메디큐브 87개 (▲1개)\n바이오던스 12개 (–)\n달바 8개 (▼1개)\n센텔리안24 3개 (–)\n\n전체 14개 브랜드의 국가별 현황은 첨부 표 참조.")
    r = parse_daishin(ds)
    assert r == ("2026-12-02", {"countries": {"미국": 29, "영국": 26, "독일": 26, "프랑스": 19, "스페인": 29, "이탈리아": 27}, "total": 156,
                                "brands": {"메디큐브": 87, "바이오던스": 12, "달바": 8, "센텔리안24": 3}}), r
    assert sum(r[1]["countries"].values()) == r[1]["total"] and parse_daishin("Daily Amazon K-Beauty Ranking") is None
    s = kmj_series(cache["kmj"], cfg["aliases"])
    assert s["2026-11-23"]["b"]["메디큐브"]["미국"] == 14 and s["2026-11-23"]["r"]["메디큐브"]["제로모공패드"]["미국"] == 1, s
    print("ok")


if __name__ == "__main__":  # 혼자 돌려 보기: python collector/kbeauty.py [--test]
    import sys
    if "--test" in sys.argv:
        _test()
    else:
        from common import DATA
        write_json(DATA / "amazon_kbeauty.json", collect())
        print(REPORT.failures or "ok")
