"""🧭 주도주 단계 (사용자 12/25 '쟁곳간 시장맥 — 주도주 탐색' 그림: 잠복 → 부상 → 주도 → 집중 → 과열 → 이탈, "우리도 신호 탭에 · 네가 다 찾아 주고 조건도 네가 정해서 설명") → site/data/leader.json
힘 순위 = 최근 20거래일 수익률을 같은 시장 전 종목(한국 약 750 · 미국 S&P500)과 줄 세운 자리 (100 = 가장 강함)
  h 🔴 과열 = 20일선보다 20% 넘게 위 + RSI(14) 70 이상
  f 🟠 집중 = 5일 힘 순위 90 이상 + RSI 70 이상 + 힘 순위 60 이상 (며칠 새 한꺼번에 몰림)
  l 🟡 주도 = 힘 순위 70 이상이 최근 15일 중 10일 넘게 + 20일선 위
  r 🟢 부상 = 힘 순위 70 이상 + 10거래일 전보다 25계단 넘게 뛰어오름 + 20일선 위
  o 🔵 이탈 = 40일 안에 위 h·f·l 이었는데 지금 힘 순위 40 아래 + 20일선 아래   ·   q ⚪ 잠복 = 나머지
조건 정한 근거 (12/25, 내 한국 종목 87곳 25/2~26/12 로 재 봄): 단계만으로는 20일 뒤가 평균과 거의 같음(부상 +0.3) →
  부상·주도·집중 + '내년 이익 예상이 한 달 새 2%+ 오름' 이면 평균보다 +5.0 (51% 이김), 내리면 −1.3 (40%) → 그래서 ⭐ = 둘 다. 성적표(bt)는 갱신마다 전 종목으로 다시 셈.
일봉은 새로 안 받음: 한국 = sector_rank.py, 미국 = board.scan 이 rs_bear 에 넘기는 것 그대로."""
import sys

import pandas as pd

from common import DATA, now_kst, read_json, write_json

OUT, MIN_CAP = DATA / "leader.json", 10000  # 우리 종목 밖은 시총 1조(억원) 이상만 (📚 형님 원칙)
RULE = {"p": 70, "up": 25, "p5": 90, "hot": 20, "rsi": 70, "low": 40, "est": 2}
OTH = {"r": 12, "l": 8, "f": 8, "h": 8}  # 우리 종목 밖은 단계마다 이만큼만


def calc(C):
    """C = 날짜 × 종목 종가 → {단계 글자: 참·거짓 표}, 숫자 표들."""
    R = RULE
    rk = lambda n: (C / C.shift(n) - 1).rank(axis=1, pct=True) * 100  # noqa: E731
    p5, p20, m20, d = rk(5), rk(20), C.rolling(20).mean(), C.diff()
    g20 = (C / m20 - 1) * 100
    rsi = 100 - 100 / (1 + d.clip(lower=0).rolling(14).mean() / (-d.clip(upper=0)).rolling(14).mean())
    hot = (g20 >= R["hot"]) & (rsi >= R["rsi"])
    foc = ~hot & (p5 >= R["p5"]) & (rsi >= R["rsi"]) & (p20 >= 60)
    lead = ~hot & ~foc & (p20 >= R["p"]) & ((p20 >= R["p"]).astype(float).rolling(15).sum() >= 10) & (C > m20)
    rise = ~hot & ~foc & ~lead & (p20 >= R["p"]) & (p20 - p20.shift(10) >= R["up"]) & (C > m20)
    was = (hot | foc | lead).astype(float).rolling(40, min_periods=1).max() > 0
    out = ~(hot | foc | lead | rise) & was & (p20 < R["low"]) & (C < m20)
    Z = {"h": hot, "f": foc, "l": lead, "r": rise, "o": out}
    Z["q"] = ~(hot | foc | lead | rise | out)
    ok = p20.shift(10).notna()  # 상장 30일 안 된 종목은 단계 없음
    return {k: v & ok for k, v in Z.items()}, {"p20": p20, "g20": g20, "rsi": rsi}


def track(C, Z, E):
    """단계마다 '처음 든 날' 20거래일 뒤 수익률이 그날 전 종목 평균보다 몇 % 좋았나 [횟수, 평균, 이긴 %] · E = 내 종목 이익 예상 한 달 변화 표."""
    f = (C.shift(-20) / C - 1) * 100
    f = f.sub(f.mean(axis=1), axis=0)

    def st(m):
        v = f.where(m & ~m.shift(1, fill_value=False).astype(bool)).stack()
        return [len(v), round(float(v.mean()), 1), round(float((v > 0).mean()) * 100)] if len(v) >= 30 else None
    act = Z["r"] | Z["l"] | Z["f"]
    e = E.reindex(index=C.index, columns=C.columns)
    return {**{k: st(m) for k, m in Z.items()}, "up": st(act & (e >= RULE["est"])), "flat": st(act & (e.abs() < RULE["est"])), "dn": st(act & (e <= -RULE["est"]))}


def est(codes, ix):
    """내년 이익 예상(한국 영업이익 · 미국 EPS)이 한 달(21거래일) 전보다 몇 % 바뀌었나, 날짜 × 종목 ← site/data/cons/{코드}.json (consensus.py)."""
    E = {}
    for c in codes:
        j = read_json(DATA / "cons" / f"{c}.json") or {}
        ys = [k for k, r in ((j.get("tb") or {}).get("y") or {}).items() if r.get("est")]
        t = ((j.get("tr") or {}).get("y") or {}).get(ys[1] if len(ys) > 1 else "") or {}
        L = t.get("op") or t.get("eps")
        if L:
            s = pd.Series([v for _, v in L], pd.to_datetime([d for d, _ in L]))
            s = s[~s.index.duplicated(keep="last")]
            s = s.reindex(ix.union(s.index)).ffill().reindex(ix)
            E[c] = (s / s.shift(21) - 1).where(s.shift(21) > 0) * 100
    return pd.DataFrame(E, index=ix)


def part(S, bench, meta, mine):
    """S = {코드: {YYYYMMDD: 종가}} · bench = {코드: 지수 {YYYYMMDD: 종가}} (지수 대비용) · meta = {코드: (이름, 업종, 시총 억|None)} → 화면용 표."""
    C = pd.DataFrame({c: pd.Series(v, dtype=float) for c, v in S.items() if c in meta}).sort_index()
    C.index = pd.to_datetime(C.index)
    C = C[C.notna().mean(axis=1) > 0.5].ffill(limit=5)  # 몇 종목만 있는 날(휴장일 찌꺼기)은 뺌
    Z, N = calc(C)
    E = est([c for c in C.columns if c in mine], C.index)
    K = pd.DataFrame("", index=C.index, columns=C.columns)
    for k, m in Z.items():
        K = K.mask(m, k)
    rows, cnt = [], K.iloc[-1].value_counts().to_dict()
    for c in C.columns:
        k = K[c].iloc[-1]
        nm, sec, cap = meta[c]
        if not k or c not in mine and (k not in OTH or (cap or MIN_CAP) < MIN_CAP):
            continue
        h = "".join(x or "q" for x in K[c].iloc[-15:])
        same = next((i for i, x in enumerate(reversed(K[c].tolist())) if x != k), len(K))
        b = pd.Series(bench[c], dtype=float)
        b.index = pd.to_datetime(b.index)
        b = b.sort_index().reindex(C.index).ffill()
        ex = lambda n: round(float((C[c].iloc[-1] / C[c].iloc[-1 - n] - b.iloc[-1] / b.iloc[-1 - n]) * 100), 1)  # noqa: E731,B023
        e = E[c].iloc[-1] if c in E else None
        rows.append({"code": c, "name": nm, "sec": sec, **({"cap": round(cap)} if cap else {}), "k": k, "d": same, "h": h, "x5": ex(5), "x20": ex(20), "p": round(float(N["p20"][c].iloc[-1])),
                     "g": round(float(N["g20"][c].iloc[-1]), 1), "rsi": round(float(N["rsi"][c].iloc[-1])), **({"e": round(float(e), 1)} if e is not None and e == e else {}), **({"my": 1} if c in mine else {})})
    rows.sort(key=lambda r: ("rlfhoq".index(r["k"]), -r["p"]))
    left, keep = dict(OTH), []
    for r in rows:
        if not r.get("my"):
            left[r["k"]] -= 1
            if left[r["k"]] < 0:
                continue
        keep.append(r)
    return {"date": f"{C.index[-1]:%Y-%m-%d}", "n": C.shape[1], "days": len(C), "cnt": {k: int(v) for k, v in cnt.items() if k}, "rows": keep, "bt": track(C, Z, E)}


def kr(px, bench, mkt, every, mine, sec_of):
    """sector_rank.build 의 px {코드: [(날짜, 종가, …)]} · bench {'코스피'|'코스닥': 같은 모양}."""
    B = {m: {d: c for d, c, *_ in v} for m, v in bench.items()}
    S = {c: {d: x for d, x, *_ in cl} for c, cl in px.items() if cl and c in every}
    return part(S, {c: B[mkt.get(c, "코스피")] for c in S}, {c: (every[c][0], sec_of.get(c, ""), every[c][1]) for c in S}, set(mine))


def us(P, spy, meta):
    """board.scan 의 S&P500 일봉 + 우리 미국 종목 · 지수 = SPY."""
    from rs_bear import sd, us_closes
    S, mine = us_closes(P)
    b = sd(spy)
    M = {t: (mine.get(t) or meta[t][0], meta.get(t, ("", "", ""))[1], None) for t in S if t in mine or t in meta}
    return part(S, {t: b for t in S}, M, set(mine))


def save(key, p):
    out = read_json(OUT, {}) or {}
    out[key] = {**p, "at": now_kst().strftime("%Y-%m-%d %H:%M")}
    out["rule"] = {**RULE, "min_cap": MIN_CAP}
    write_json(OUT, out)
    print(f"  🧭 주도주 단계 {key}: {p['n']}곳 {p['cnt']} · 성적 {p['bt']}")


def test():
    import math
    ix = pd.bdate_range("2026-01-01", periods=120)
    flat = {f"n{i}": [100 + 3 * math.sin(t / 3 + i) for t in range(120)] for i in range(18)}  # 늘 그저 그런 종목 18곳
    v = {**flat, "lead": [100 * 1.004 ** t for t in range(120)],                       # 내내 꾸준히 오름
         "rise": [100.0] * 112 + [100 * 1.012 ** (i + 1) * (0.985 if i == 5 else 1) * (0.99 if i == 2 else 1) for i in range(8)],  # 며칠 전부터 고개 듦
         "hot": [100.0] * 110 + [100 * 1.06 ** (i + 1) for i in range(10)],            # 열흘 새 +79%
         "out": [100 * 1.01 ** t for t in range(100)] + [100 * 1.01 ** 99 * 0.97 ** (i + 1) for i in range(20)]}  # 앞서다 꺾임
    C = pd.DataFrame(v, index=ix)
    Z, _ = calc(C)
    k = {c: next(z for z, m in Z.items() if m[c].iloc[-1]) for c in C.columns}
    assert (k["lead"], k["hot"], k["out"]) == ("l", "h", "o") and k["rise"] in "rf" and k["n0"] == "q", k
    assert all(sum(bool(m[c].iloc[-1]) for m in Z.values()) == 1 for c in C.columns)  # 한 종목은 한 단계만
    S = {c: {f"{d:%Y%m%d}": x for d, x in C[c].items()} for c in C.columns}
    p = part(S, {c: S["n0"] for c in S}, {c: (c, "", 20000 if c != "hot" else 500) for c in S}, {"lead", "n1"})
    assert [r["code"] for r in p["rows"] if r.get("my")] == ["lead", "n1"] and "hot" not in [r["code"] for r in p["rows"]] and p["rows"][-1]["k"] == "q", p["rows"]
    print("ok", k["rise"], p["cnt"])


if __name__ == "__main__" and sys.argv[1:] == ["--test"]:
    test()
