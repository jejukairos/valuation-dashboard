"""🛡🚀 약세장에서 강한 종목·업종 (사용자 12/16 "하락장에 밀릴 때 덜 밀리고 오를 때 더 오르는 종목을 구분 — 산업 액션이 나오면 그 산업도 · 학술자 말고 투자자").
지수 고점(최근 1년 안 가장 높은 종가)부터 지수를 하락 구간·상승 구간으로 나눔 (6% 넘게 되돌리면 꺾임) → 종목마다 하락 구간들 동안·상승 구간들 동안 수익률
→ 같은 시장 전 종목(한국 약 750 · 미국 S&P500) 중 위에서 몇 %인지 (다른 종목들보다 덜 빠졌나·더 올랐나).
  🛡🚀 both = 둘 다 상위 40% · 🛡 def = 하락 구간만 · 🚀 att = 상승 구간만 · ⚠ weak = 둘 다 하위 40%
한국 = sector_rank.py 가 받은 일봉 (우리 종목 + 업종마다 시총 큰 30곳 + 코스피 240·코스닥 190), 지수 = 그 종목 시장 (같은 날짜 구간)
미국 = board.scan 의 S&P500 일봉 + 우리 미국 종목 캔들 파일 (site/data/ohlc) · 지수 = SPY · 업종 = SPDR 섹터 ETF → site/data/rs_bear.json"""
import sys

from common import DATA, load_yaml, now_kst, read_json, write_json

TOP = 60  # 같은 시장 전 종목 중 하락 구간·상승 구간 수익률이 위에서 40% 안 (pd·pu 60 이상) — 30% 로는 757곳 중 6곳 (약세장엔 많이 빠진 종목이 반등 때 많이 올라서, 두 순위가 −0.73 로 엇갈림)
MIN_CAP = 10000  # 우리 종목 밖은 시총 1조(억원) 이상만 — 📚 형님 원칙 '국장 1조 미만 금지'
OUT = DATA / "rs_bear.json"


def window(b):
    """지수 {날짜: 종가} → (고점 날, 저점 날): 최근 250거래일 안 가장 높은 종가 → 그 뒤 가장 낮은 종가."""
    ds = sorted(b)[-250:]
    p = max(ds, key=lambda d: b[d])
    return p, min((d for d in ds if d >= p), key=lambda d: b[d])


def legs(b, p, th=None):
    """지수 {날짜: 종가} 를 고점 p 부터 지그재그로 (th 넘게 되돌리면 꺾임 · 기본 = 고점→저점 낙폭의 35%, 3~12% 안 — 26/12 코스피 −48% → 12% 로 5구간, S&P500 −11.5% → 4% 로 3구간 · 6% 고정이면 코스피는 하루 ±10% 장이라 토막 21개, 12% 고정이면 미국은 상승 구간이 없음) → [(시작, 끝, 'dn'|'up')] · 마지막 = 지금까지 진행 중 (2% 안 되는 토막은 뺌).
    날마다가 아니라 '구간'으로 보는 까닭: 코스피는 삼성·하이닉스 비중이 커서 '지수 빠진 날' 로 재면 거의 다 '덜 빠짐' 이 됨 (12/16 첫 결과 현대로템 −72% 도 덜 빠짐)."""
    ds = [d for d in sorted(b) if d >= p]
    th = th or max(0.03, min(0.12, (1 - min(b[d] for d in ds) / b[p]) * 0.35))
    piv, ext, up = [ds[0]], ds[0], False
    for d in ds[1:]:
        if (b[d] > b[ext]) if up else (b[d] < b[ext]):
            ext = d
        elif (b[d] <= b[ext] * (1 - th)) if up else (b[d] >= b[ext] * (1 + th)):
            piv.append(ext)
            ext, up = d, not up
    piv += [ext] + ([ds[-1]] if ext != ds[-1] else [])
    return [(a, z, "up" if b[z] > b[a] else "dn") for a, z in zip(piv, piv[1:]) if abs(b[z] / b[a] - 1) >= 0.02]


def rel(s, b, p, l, L):
    """종목 s · 지수 b ({날짜: 종가}) → dn·up = 지수 하락 구간들·상승 구간들 동안 이 종목 수익률 (구간마다 곱함, %) · fall·reb·since = 고점 → 저점 → 지금 %.
    L = legs() · 고점 날 종가가 없으면(그 뒤 상장) None."""
    if p not in s:
        return None
    at = lambda d: s.get(d) or s[max(x for x in s if x <= d)]  # noqa: E731 — 그날 거래가 없으면 앞 종가
    g = {"dn": 1.0, "up": 1.0}
    for a, z, k in L:
        g[k] *= at(z) / at(a)
    pc = lambda a, z: round((a / z - 1) * 100, 1)  # noqa: E731
    last = max(b)
    return {"dn": round((g["dn"] - 1) * 100, 1), "up": round((g["up"] - 1) * 100, 1), "fall": pc(at(l), s[p]), "reb": pc(at(last), at(l)), "since": pc(at(last), s[p])}


def rank(rows, pool):
    """pool (같은 시장 전 종목) 안에서 하락 구간·상승 구간 수익률이 위에서 몇 %인지 → pd·pu (100 = 가장 좋음) · k 구분 (상위 40% = 60 이상)."""
    D, U = sorted(x["dn"] for x in pool), sorted(x["up"] for x in pool)
    pr = lambda v, A: round(sum(1 for x in A if x <= v) / len(A) * 100) if A[0] != A[-1] else 50  # noqa: E731 — 그 쪽 구간이 없으면(다 0) 가운데
    for r in rows:
        r["pd"], r["pu"] = pr(r["dn"], D), pr(r["up"], U)
        hi_d, hi_u = r["pd"] >= TOP, r["pu"] >= TOP
        r["k"] = "both" if hi_d and hi_u else "def" if hi_d else "att" if hi_u else "weak" if r["pd"] <= 100 - TOP and r["pu"] <= 100 - TOP else ""
    return rows


def idx_info(b, p, l, L):
    """지수 고점·저점·지금 + 구간들 [[시작, 끝, dn|up, 지수 %]] + 하락·상승 구간 합 (구간마다 곱함)."""
    last, g = max(b), {"dn": 1.0, "up": 1.0}
    for a, z, k in L:
        g[k] *= b[z] / b[a]
    return {"p": p, "pv": round(b[p], 2), "l": l, "lv": round(b[l], 2), "d": last, "v": round(b[last], 2),
            "fall": round((b[l] / b[p] - 1) * 100, 1), "reb": round((b[last] / b[l] - 1) * 100, 1),
            "dn": round((g["dn"] - 1) * 100, 1), "up": round((g["up"] - 1) * 100, 1), "legs": [[a, z, k, round((b[z] / b[a] - 1) * 100, 1)] for a, z, k in L]}


def keep(rows, mine):
    """우리 종목은 전부 (my = 1) · 그 밖은 🛡🚀 + 시총 1조 이상만 (두 구간 순위 합이 큰 순 20곳)."""
    oth = sorted((r for r in rows if r["code"] not in mine and r["k"] == "both" and (r.get("cap") or MIN_CAP) >= MIN_CAP), key=lambda r: -(r["pd"] + r["pu"]))
    return [{**r, "my": 1} for r in rows if r["code"] in mine] + oth[:20]


def sec_rows(secs, rows):
    """업종 지수도 전 종목 사이 몇 % 자리인지 + 업종 안 🛡🚀 종목 수 (여러 곳이 함께 강하면 = 업종째 움직임) → 두 구간 순위 합 큰 순."""
    rank(secs, rows)
    by = {r["code"]: r for r in rows}
    for s in secs:
        mb = [by[c] for c in s.pop("mem") if c in by]
        both = sorted((x for x in mb if x["k"] == "both"), key=lambda x: (-(x.get("cap") or 0), -(x["pd"] + x["pu"])))  # 미국은 시총이 없어 순위 합 순
        s.update({"nb": len(both), "nm": len(mb), "top": [[x["name"], x["code"]] for x in both[:5]]})
    return sorted(secs, key=lambda s: -(s["pd"] + s["pu"]))


def kr(px, bench, mkt, every, plan, mine, sec_of):
    """px = {코드: [(날짜, 종가, …)]} · bench = {'코스피'|'코스닥': 같은 모양} · every = {코드: (이름, 시총 억)} · plan = [(묶음, [(코드, (이름, 시총))])].
    구간은 코스피로 나누고, 코스피·코스닥 종목을 한 줄로 세움 (같은 날짜 구간)."""
    B = {m: {d: c for d, c, *_ in v} for m, v in bench.items() if v}
    b = B["코스피"]
    p, l = window(b)
    L = legs(b, p)
    rows = []
    for c, cl in px.items():
        if c in every and cl and (r := rel({d: x for d, x, *_ in cl}, b, p, l, L)):
            rows.append({"code": c, "name": every[c][0], "cap": round(every[c][1]), "sec": sec_of.get(c, ""), "m": mkt.get(c, "코스피"), **r})
    rank(rows, rows)
    secs = []
    for s, mem in plan:
        top = [c for c, _ in mem[:30] if c in px]
        days = [d for d in sorted({d for c in top for d, *_ in px[c]}) if d >= p]
        idx, used = {d: 0.0 for d in days}, 0
        for c in top:  # 시총 가중 (sector_rank.sec_index 와 같은 셈): Σ 지금 시총 × 그날 종가 ÷ 지금 종가 · 고점 날 상장 전이면 뺌
            by_d, last, cap = {d: x for d, x, *_ in px[c]}, None, every.get(c, ("", 0))[1]
            if not days or days[0] not in by_d:
                continue
            for d in days:
                last = by_d.get(d, last)
                idx[d] += cap * last / px[c][-1][1]
            used += 1
        if used >= 3 and (r := rel(idx, b, p, l, L)):
            secs.append({"n": s["n"], **r, "mem": top})
    return {"idx": {m: idx_info(x, p, l, L) for m, x in B.items()}, "sec": sec_rows(secs, rows), "rows": keep(rows, mine), "n": len(rows)}


US_SEC = {"XLK": "정보기술", "SMH": "반도체", "XLC": "커뮤니케이션", "XLY": "경기소비재", "XLP": "필수소비재", "XLE": "에너지", "XLF": "금융",
          "XLV": "헬스케어", "XLI": "산업재", "XLB": "소재", "XLRE": "부동산", "XLU": "유틸리티"}


def sd(x):
    return {d.strftime("%Y%m%d"): float(c) for d, c in x.dropna().items()}


def us_closes(P):
    """S&P500 일봉 + 우리 미국 종목 캔들 파일 → ({티커: {날짜: 종가}}, {우리 티커: 이름}) — 🧭 주도주 단계(leader.py)도 같이 씀."""
    sy = load_yaml("stocks.yaml") or {}
    mine = {str(h["code"]): h["name"] for k in ("holdings", "watchlist", "joint") for h in sy.get(k) or [] if str(h.get("market", "")).upper() == "US"}
    S = {t: sd(d["Close"]) for t, d in P.items()}
    for t in mine:
        o = (read_json(DATA / "ohlc" / f"{t}.json", {}) or {}).get("d") or {}
        if t not in S and ("GOOGL" if t == "GOOG" else t) not in S and o.get("t"):
            S[t] = {"20" + x.replace("-", ""): float(c) for x, c in zip(o["t"], o["c"])}
    if "GOOG" in mine and "GOOGL" in S:
        S["GOOG"] = S["GOOGL"]
    return S, mine


def us(P, spy, meta):
    """P = {티커: 일봉 DataFrame} (S&P500) · spy = SPY 종가 Series · meta = {티커: (이름, 섹터, 세부)} → 우리 미국 종목 + 🛡🚀 큰 회사 + 섹터 ETF.
    줄 세우기 = S&P500 종목끼리 (우리 종목 중 S&P500 밖은 그 사이 자리만 셈)."""
    from board import us_ohlcv
    b = sd(spy)
    p, l = window(b)
    L = legs(b, p)
    S, mine = us_closes(P)
    rows = []
    for t, s in S.items():
        if (t in mine or t in meta) and (r := rel(s, b, p, l, L)):
            nm, sec, _ = meta.get(t, (t, "", ""))
            rows.append({"code": t, "name": mine.get(t) or nm, "sec": sec, **r})
    pool = [r for r in rows if r["code"] in meta]
    rank(rows, pool)
    E = us_ohlcv(list(US_SEC), period="2y", least=60)
    secs = [{"n": f"{nm} ({t})", **r, "mem": [x["code"] for x in pool if x["sec"] == nm]} for t, nm in US_SEC.items() if t in E and (r := rel(sd(E[t]["Close"]), b, p, l, L))]
    return {"idx": {"S&P 500 (SPY)": idx_info(b, p, l, L)}, "sec": sec_rows(secs, pool), "rows": keep(rows, set(mine)), "n": len(pool)}


def save(key, part):
    """kr·us 를 따로 써서 합침 (한국은 sector_rank, 미국은 board.scan 에서 부름)."""
    out = read_json(OUT, {}) or {}
    out[key] = {**part, "at": now_kst().strftime("%Y-%m-%d %H:%M")}
    out["rule"] = {"top": TOP, "min_cap": MIN_CAP}
    write_json(OUT, out)


if __name__ == "__main__" and sys.argv[1:] == ["--test"]:
    ds = [f"2026{m:02d}{d:02d}" for m in range(1, 13) for d in (1, 8, 15, 22)]
    path = [100 - 2 * i for i in range(10)] + [82 + 2 * i for i in range(8)] + [96 - 3 * i for i in range(12)] + [63 + i for i in range(18)]  # 내림 → 오름 → 내림 → 오름
    b = dict(zip(ds, path))
    p, l = window(b)
    L = legs(b, p)
    assert p == ds[0] and [k for *_, k in L] == ["dn", "up", "dn", "up"], L
    def walk(fd, fu):  # 지수가 빠질 땐 fd 배, 오를 땐 fu 배 (날마다)
        v = [100.0]
        for i in range(1, len(path)):
            x = path[i] / path[i - 1] - 1
            v.append(v[-1] * (1 + x * (fd if x < 0 else fu)))
        return dict(zip(ds, v))
    R = [{"code": c, **rel(walk(fd, fu), b, p, l, L)} for c, fd, fu in (("good", 0.5, 1.5), ("same", 1, 1), ("bad", 1.6, 0.4), ("hi", 1.5, 1.5), ("lo", 0.5, 0.5))]
    rank(R, R)
    K = {r["code"]: r["k"] for r in R}
    assert K["good"] == "both" and K["bad"] == "weak" and K["hi"] == "att" and K["lo"] == "def", K
    assert R[0]["dn"] > R[1]["dn"] > R[2]["dn"] and R[0]["up"] > R[1]["up"], R
    print("ok", K, idx_info(b, p, l, L)["legs"])

