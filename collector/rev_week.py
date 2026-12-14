"""📊 주간 이익 추정치 — 우리가 직접 셈 (사용자 12/14 "일주일마다 최신화" · maddingStock 월요일 글이 12/7 부터 빈 글이라)
시총 3,000억+ 한국 회사마다 와이즈리포트 컨센서스 추이 (cF5002 한 번에: chart2 = 올해 영업이익 억원, chart1 = 올해 EPS 원) → 받은 날짜는 cache/revw_hist.json 에 쌓음
→ 가장 최근 날짜 vs 그보다 6일 넘게 앞선 가장 가까운 날짜 (처음엔 지난달 말) → site/data/rev_week.json {weeks: tg_reports.rev_week 모양 + src: wise}
tg_reports.py 가 revw 에 합침 · gpe.yml 평일 두 번 돌지만 6일에 한 번만 새로 셈 (--force · --test)."""
import json
import sys
from datetime import date, timedelta

import requests

from common import CACHE, DATA, HTTP, REPORT, load_yaml, now_kst, read_json, write_json
from cons_trend import W
from sector_rank import MKT, industries
from tg_reports import REV_OP

HIST, OUT = CACHE / "revw_hist.json", DATA / "rev_week.json"
MIN_CAP = 3000  # 억원
EPS_TH = 3  # 시장 분위기 = 채널 글과 같은 기준 (올해 EPS ±3%)
OP_MIN = 10  # 억원 — 지난번 영업이익 예상이 이보다 작으면 % 가 너무 커져서 📈📉 에 안 넣음


def fetch(code, fy):
    """cF5002 → {날짜: [올해 영업이익 억원, 올해 EPS 원]}."""
    r = HTTP.get(f"{W}/ajax/cF5002.aspx?cmp_cd={code}&dt={now_kst():%Y%m%d}&yymm={fy}12&frq=Y&acc_cd=121500&fingubun=MAIN&chartType=svg",
                 headers={"Referer": f"{W}/c1050001.aspx?cmp_cd={code}"}, timeout=20, tries=2).json()
    op, ep = json.loads(r["chart2"]), json.loads(r["chart1"])
    if not op.get("item_unit"):  # 예상을 낸 증권사가 없는 회사
        return {}
    if op.get("item_unit") != "억원":
        raise RuntimeError(f"단위가 {op.get('item_unit')}")
    E = dict(zip(ep.get("categories") or [], ep.get("avg") or []))
    out = {}
    for d, v in zip(op.get("categories") or [], op.get("avg") or []):
        e = E.get(d)
        if v is not None or e is not None:
            out[d.replace("/", "-")] = [None if v is None else round(v, 1), None if e is None else round(e)]
    return out


def week(H, names, sec, mine, today):
    """쌓인 기록 → 한 주 {wk, d, n, up_n, dn_n, th, up_sec, dn_sec, rows, src}. rows = 우리 기준에 걸린 회사(k) + 내 종목."""
    last = max(d for v in H.values() for d in v)
    have = [v for v in H.values() if last in v]
    lim = (date.fromisoformat(last) - timedelta(days=6)).isoformat()
    d0 = next((d for d in sorted({d for v in have for d in v if d <= lim}, reverse=True) if sum(d in v for v in have) >= len(have) / 2), None)
    if not d0:
        return None
    rows, n, up, dn, sc = [], 0, 0, 0, {}
    for c, v in H.items():
        a, b = v.get(d0), v.get(last)
        if not a or not b:
            continue
        n += 1
        r, (o0, e0), (o1, e1) = {"n": names.get(c, c), "c": c}, a, b
        if o0 and o1 is not None and o0 > 0:
            r["op"] = round((o1 / o0 - 1) * 100, 1)
        if e0 and e1 and e0 > 0 and e1 > 0:
            r["y1"] = round((e1 / e0 - 1) * 100, 1)
        if e0 and e1 and (e0 > 0) != (e1 > 0):
            r.update(turn="적자전환" if e1 < 0 else "흑자전환", e0=e0, e1=e1, k="R" if e1 < 0 else "B")
        elif r.get("op") is not None and abs(r["op"]) >= REV_OP and o0 >= OP_MIN:
            r["k"] = "U" if r["op"] > 0 else "D"
        u, dd = r.get("k") == "B" or (r.get("y1") or 0) >= EPS_TH, r.get("k") == "R" or (r.get("y1") or 0) <= -EPS_TH
        up, dn = up + u, dn + dd
        if sec.get(c):
            s = sc.setdefault(sec[c], [0, 0])
            s[0], s[1] = s[0] + u, s[1] + dd
        if r.get("k") or (c in mine and max(abs(r.get("op") or 0), abs(r.get("y1") or 0)) >= 1):  # 내 종목은 1% 넘게 바뀐 것만 (0% 줄 60개는 읽기 방해)
            rows.append(r)
    big = [(g, u, d) for g, (u, d) in sc.items() if u + d >= 3]
    tops = lambda f: [g for g, u, d in sorted(big, key=f, reverse=True) if f((g, u, d)) > 0][:3]  # noqa: E731
    md = lambda s: f"{int(s[5:7])}/{int(s[8:])}"  # noqa: E731
    return {"wk": f"{md(d0)}→{md(last)}", "d": today, "n": n, "up_n": up, "dn_n": dn, "th": REV_OP, "up_sec": tops(lambda x: x[1] - x[2]),
            "dn_sec": tops(lambda x: x[2] - x[1]), "rows": rows, "src": "wise", "base": d0, "last": last}


def collect(force=False):
    old = read_json(OUT, {}) or {}
    W0, today = old.get("weeks") or [], now_kst().date()
    if W0 and not force and (today - date.fromisoformat(W0[0]["d"])).days < 6:
        print(f"  {W0[0]['d']} 에 셈 — 6일이 안 지나 건너뜀")
        return None
    ses, sy = requests.Session(), load_yaml("stocks.yaml")
    mine = {str(h["code"]) for k in ("holdings", "watchlist", "joint") for h in (sy.get(k) or [])}
    names, sec, caps = {}, {}, {}
    for g, L in industries(ses).items():
        for c, nm, cap in L:
            names[c], caps[c] = nm, cap
            sec.setdefault(c, g)
    codes = [c for c in names if c in MKT and (caps[c] >= MIN_CAP or c in mine)]  # MKT = 회사만 (ETF·ETN 빼고, industries 가 채움)
    H, fy, bad = read_json(HIST, {}) or {}, today.year, 0
    for c in codes:
        try:
            H.setdefault(c, {}).update(fetch(c, fy))
        except Exception:  # noqa: BLE001 — 컨센서스가 없는 회사(분석가 없음)·잠깐 오류
            bad += 1
    cut = (today - timedelta(days=90)).isoformat()
    H = {c: {d: x for d, x in sorted(v.items()) if d >= cut} for c, v in H.items() if v}
    write_json(HIST, H)
    w = week({c: v for c, v in H.items() if c in set(codes)}, names, sec, mine, today.isoformat())
    if not w or w["n"] < 100:
        REPORT.fail("주간 이익 추정치", f"비교한 회사 {w and w['n']}곳 (받기 실패 {bad}곳)")
        return None
    print(f"  {w['wk']} · {w['n']}곳 비교 · 올림 {w['up_n']} · 내림 {w['dn_n']} · 우리 기준 {sum(1 for r in w['rows'] if r.get('k'))}곳 · 받기 실패 {bad}곳")
    REPORT.success("주간 이익 추정치")
    return {"updated_at": now_kst().strftime("%Y-%m-%d %H:%M"), "src": "와이즈리포트 컨센서스 추이 (올해 영업이익·EPS 평균 추정치)",
            "weeks": [w] + [x for x in W0 if x["wk"] != w["wk"]][:4]}


def _test():
    H = {"a": {"2026-11-30": [100, 1000], "2026-12-11": [140, 1100]}, "b": {"2026-11-30": [50, 500], "2026-12-11": [40, -20]},
         "c": {"2026-11-30": [5, 10], "2026-12-11": [9, 10]}, "d": {"2026-12-11": [1, 1]}, "e": {"2026-11-30": [200, 900], "2026-12-11": [201, 905]}, "g": {"2026-11-30": [200, 900], "2026-12-11": [205, 900]}}
    w = week(H, {"a": "가", "b": "나"}, {"a": "반도체", "b": "반도체", "c": "반도체", "e": "음식료"}, {"e", "g"}, "2026-12-14")
    R = {r["c"]: r for r in w["rows"]}
    assert w["wk"] == "11/30→12/11" and w["n"] == 5 and (w["up_n"], w["dn_n"]) == (1, 1), w
    assert R["a"]["k"] == "U" and R["a"]["op"] == 40 and R["a"]["y1"] == 10 and R["b"]["k"] == "R" and R["b"]["e1"] == -20, R
    assert "c" not in R and "e" not in R and "k" not in R["g"] and R["g"]["op"] == 2.5, R  # c = 영업이익이 너무 작음 · e = 내 종목이어도 1% 안 · g = 내 종목 1% 넘음
    assert w["up_sec"] == [] and w["dn_sec"] == [], w  # 반도체 = 올림 1 · 내림 1 (같음)
    H["f"] = {"2026-12-04": [1, 1], "2026-12-11": [1, 1]}  # 반도 안 되는 회사만 가진 날짜는 기준으로 안 씀
    assert week(H, {}, {}, set(), "2026-12-14")["base"] == "2026-11-30"
    print("ok")


if __name__ == "__main__":
    if "--test" in sys.argv:
        _test()
    elif (res := collect("--force" in sys.argv)):
        write_json(OUT, res)
