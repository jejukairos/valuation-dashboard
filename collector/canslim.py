"""🧮 캔슬림(CAN SLIM) 점수표 (사용자 12/9 '반장의투자공부' 글) — 윌리엄 오닐이 '크게 오르기 직전 공통으로 보이던 특징' 7가지를 우리 자료로 점검.
C 최근 분기 EPS 가 1년 전 같은 분기보다 +25% 이상 (흑자 전환 포함)       ← stocks/{코드}.json kq.quarters
A 최근 3년 연간 EPS 가 해마다 늘고 3년 연평균 +25% 이상                   ← stocks/{코드}.json history (확정 연도만)
N 52주 최고가의 -15% 안 (신제품·새 경영진은 사람이 판단)                   ← ohlc/{코드}.json 일봉
S 최근 50거래일 '오른 날 거래량 ÷ 내린 날 거래량' > 1 (사려는 힘이 더 큼)
L 최근 6개월 수익률이 시장 지수(한국 코스피 · 미국 S&P500)보다 높음        ← board.json 지수 주봉
I (한국만) 최근 20거래일 기관+외국인 순매수 > 0                          ← stocks/{코드}.json flow
M 시장 지수가 10주선·40주선(≈50일·200일선) 위 = 상승장
점수 = 7개 중 갖춘 개수 (추천 아님) → site/data/canslim.json"""
from common import DATA, REPORT, now_kst, read_json, rnd, write_json


def c_eps(kq):
    """최근 분기 EPS 1년 전 같은 분기 대비 % (그때 적자 → 지금 흑자면 흑자 전환)."""
    q = [x for x in (kq or {}).get("quarters") or [] if x.get("eps") is not None]
    if len(q) < 5:
        return None
    a, b = q[-1]["eps"], q[-5]["eps"]
    if b > 0:
        g = (a / b - 1) * 100
        return [int(g >= 25), rnd(g, 1), q[-1]["q"]]
    return [int(a > 0), None, q[-1]["q"]]  # 흑자 전환 (v 없음) / 계속 적자


def a_eps(hist):
    """확정 연도 4개 → 3년 연속 증가 + 연평균 증가율 %."""
    ys = sorted((h for h in hist or [] if not h.get("estimate") and h.get("eps") is not None), key=lambda h: h["year"])[-4:]
    if len(ys) < 4:
        return None
    e = [h["eps"] for h in ys]
    cagr = ((e[-1] / e[0]) ** (1 / 3) - 1) * 100 if e[0] > 0 and e[-1] > 0 else None
    return [int(all(b > a for a, b in zip(e, e[1:])) and cagr is not None and cagr >= 25), rnd(cagr, 1), ys[-1]["year"]]


def px_checks(d, idx6):
    """일봉 → N 52주 고가 대비 % · S 오른 날/내린 날 거래량 비 · L 6개월 수익률 − 지수 (%p)."""
    c, h, v = d["c"], d["h"], d.get("v") or []
    if len(c) < 60:
        return None, None, None
    n = (c[-1] / max(h[-250:]) - 1) * 100
    up = dn = 0
    for i in range(len(c) - 50, len(c)):
        if i < len(v) and v[i]:
            up += v[i] if c[i] > c[i - 1] else 0
            dn += v[i] if c[i] < c[i - 1] else 0
    s = up / dn if dn else None
    rs = (c[-1] / c[-127] - 1) * 100 - idx6 if len(c) > 127 and idx6 is not None else None
    return ([int(n >= -15), rnd(n, 1)], [int(s > 1), rnd(s, 2)] if s else None, [int(rs > 0), rnd(rs, 1)] if rs is not None else None)


def i_flow(flow):
    """기관합계 + 외국인 최근 20거래일 순매수 (억원)."""
    day = (flow or {}).get("day") or {}
    cols, rows = day.get("cols") or [], day.get("rows") or []
    if "기관합계" not in cols or "외국인" not in cols or len(rows) < 20:
        return None
    a, b = cols.index("기관합계") + 1, cols.index("외국인") + 1  # 줄 = [날짜, 열...] · 최신이 위 · 백만원
    s = sum((r[a] or 0) + (r[b] or 0) for r in rows[:20]) / 100
    return [int(s > 0), rnd(s, 0)]


def market(w, name):
    """지수 주봉 → 10주선·40주선 위면 상승장 (1), 40주선 아래면 0, 그 사이는 0 (반쯤 · h)."""
    if len(w) < 40:
        return None
    m10, m40, x = sum(w[-10:]) / 10, sum(w[-40:]) / 40, w[-1]
    return {"name": name, "ok": int(x > m10 and x > m40), "half": int(m40 < x <= m10), "px": rnd(x, 2), "m10": rnd(m10, 2), "m40": rnd(m40, 2),
            "r6": rnd((w[-1] / w[-27] - 1) * 100, 1) if len(w) > 27 else None}


def collect():
    dash, board = read_json(DATA / "dashboard.json", {}) or {}, read_json(DATA / "board.json", {}) or {}
    ix = {x["sym"]: x for x in (board.get("kr") or []) + (board.get("us") or [])}
    M = {k: market(ix[s]["w"], nm) for k, s, nm in (("KR", "KOSPI", "코스피"), ("KQ", "KOSDAQ", "코스닥"), ("US", "SPY", "S&P500"), ("NQ", "QQQ", "나스닥100")) if s in ix}
    rows = {}
    for st in dash.get("stocks") or []:
        code, mk = st["code"], "US" if st.get("market") == "US" else "KR"
        det, oh = read_json(DATA / "stocks" / f"{code}.json", {}) or {}, read_json(DATA / "ohlc" / f"{code}.json", {}) or {}
        m = M.get(mk) or {}
        n, s, l_ = px_checks(oh["d"], m.get("r6")) if oh.get("d") else (None, None, None)
        k = {"C": c_eps(det.get("kq")), "A": a_eps(det.get("history")), "N": n, "S": s, "L": l_,
             "I": i_flow(det.get("flow")) if mk == "KR" else None, "M": [m["ok"], None] if m else None}
        rows[code] = {"k": k, "sc": sum(x[0] for x in k.values() if x), "brk": int(bool(n and n[1] >= -3 and s and s[0]))}  # 신고가 3% 안 + 거래량 = 오닐이 말한 '출발' 자리
    REPORT.success("🧮 캔슬림 점수표")
    write_json(DATA / "canslim.json", {"updated_at": now_kst().strftime("%Y-%m-%d %H:%M"), "m": M, "rows": rows})


def _test():
    assert c_eps({"quarters": [{"q": f"q{i}", "eps": e} for i, e in enumerate([10, 5, 5, 5, 13])]}) == [1, 30.0, "q4"]
    assert c_eps({"quarters": [{"q": "a", "eps": -1}, *[{"q": "x", "eps": 1}] * 3, {"q": "b", "eps": 2}]}) == [1, None, "b"]  # 흑자 전환
    assert a_eps([{"year": 2022, "eps": 100}, {"year": 2023, "eps": 130}, {"year": 2024, "eps": 170}, {"year": 2025, "eps": 220}, {"year": 2026, "eps": 999, "estimate": True}]) == [1, 30.1, 2025]  # 2.2배의 세제곱근
    c, v = [100.0] * 110, [10] * 110
    for i in range(40):  # 오른 날 +2 (거래량 10) · 내린 날 -1 (거래량 5) 번갈아
        c.append(c[-1] + (2 if i % 2 == 0 else -1))
        v.append(10 if i % 2 == 0 else 5)
    n, s, l_ = px_checks({"c": c, "h": c, "v": v}, 5.0)
    assert n[0] == 1 and -1 < n[1] < 0 and s == [1, 2.0] and l_ == [1, 15.0], (n, s, l_)  # 끝 120 · 고가 121 · 6개월 +20% − 지수 5%
    assert i_flow({"day": {"cols": ["개인", "외국인", "기관합계"], "rows": [["d", 0, 100, 50]] * 20}}) == [1, 30]
    mk = market([100] * 39 + [120], "x")
    assert mk["ok"] == 1 and mk["half"] == 0, mk
    print("ok")


if __name__ == "__main__":  # python collector/canslim.py [--test]
    import sys
    _test() if "--test" in sys.argv else collect()
