"""🧭 레벨 시트 — 내 종목마다 매물대·지지·저항·추세·거래량 한 줄 (사용자 12/15 "차트 보는 이유 = 과거 심리를 읽고 이 구간이 유리한지,
매물대가 많네 저항이 많네를 알려고 · 여의도·헤지펀드가 보는 것처럼") → site/data/levels.json (📰 오늘 › 📈 차트 탭 맨 위).
자료 = site/data/ohlc/{코드}.json 일봉 (ohlc.py 가 방금 쓴 파일) 최근 1년(250봉). ohlc.collect() 끝에서 부름.
  매물대 = 1년 거래량을 가격 24칸에 나눠 담음 (그날 저가~고가에 걸친 칸에 똑같이 — fv.js 화면 매물대와 같은 식)
  위 매물 % = 지금 가격보다 위 칸에 쌓인 거래량 비중 (본전 오면 팔 수 있는 물량) · 두꺼운 매물대 = 평균의 1.3배 넘는 칸이 이어진 구간
  저항 = 지금 가격 위의 [두꺼운 매물대 아랫단 · 50일선 · 200일선 · 1년 고점] · 지지 = 아래의 [매물대 윗단 · 50일선 · 200일선 · 1년 저점], 가까운 순
  python collector/levels.py [--test]"""
import sys

from common import DATA, now_kst, read_json, write_json

BINS, WIN, THICK = 24, 250, 1.3


def profile(h, lo_, v, bins=BINS):
    """(가장 낮은 값, 칸 높이, 칸마다 거래량). 그날 저가~고가에 걸친 칸에 똑같이 나눔."""
    lo, hi = min(lo_), max(h)
    step = (hi - lo) / bins
    if step <= 0:
        return None
    vp = [0.0] * bins
    for H, L, V in zip(h, lo_, v):
        a, b = min(bins - 1, int((L - lo) / step)), min(bins - 1, int((H - lo) / step))
        for k in range(a, b + 1):
            vp[k] += V / (b - a + 1)
    return lo, step, vp


def level(d):
    """일봉 {o,h,l,c,v} → 한 종목 레벨 (봉 60개 미만이면 None)."""
    c, h, lw, v = (d[k][-WIN:] for k in "chlv")
    if len(c) < 60 or sum(v) <= 0:
        return None
    px, call = c[-1], d["c"]
    dg = 0 if all(float(x).is_integer() for x in c[-20:]) else 2
    r = lambda x: None if x is None else (int(round(x)) if not dg else round(x, dg))  # noqa: E731
    pf = profile(h, lw, v)
    if not pf:
        return None
    lo, step, vp = pf
    tot, top = sum(vp), max(vp)
    edge = lambda k: lo + k * step  # noqa: E731 - k번째 칸 아랫단
    over = sum(w * max(0.0, min(1.0, (edge(k + 1) - px) / step)) for k, w in enumerate(vp)) / tot * 100
    zs, k = [], 0  # 두꺼운 매물대 = 평균 × THICK 넘는 칸이 이어진 구간 [아랫단, 윗단, 거래량 비중 %]
    while k < BINS:
        if vp[k] >= tot / BINS * THICK:
            j = k
            while j + 1 < BINS and vp[j + 1] >= tot / BINS * THICK:
                j += 1
            zs.append([edge(k), edge(j + 1), sum(vp[k:j + 1]) / tot * 100])
            k = j + 1
        else:
            k += 1
    sma = lambda n, back=0: (sum(call[len(call) - n - back:len(call) - back]) / n) if len(call) >= n + back else None  # noqa: E731
    m50, m200, m200p = sma(50), sma(200), sma(200, 20)
    cand = [(z[0], "두꺼운 매물대 아랫단") for z in zs] + [(z[1], "두꺼운 매물대 윗단") for z in zs] + [(m50, "50일선"), (m200, "200일선"), (max(h), "1년 고점"), (min(lw), "1년 저점")]
    cand = [(p, t) for p, t in cand if p]
    res = sorted([(p, t) for p, t in cand if p > px * 1.005 and t != "1년 저점"])[:3]
    sup = sorted([(p, t) for p, t in cand if p < px * 0.995 and t != "1년 고점"], reverse=True)[:3]
    inz = next((z for z in zs if z[0] <= px <= z[1]), None)
    ch = [c[i] - c[i - 1] for i in range(1, len(c))][-50:]
    vv = v[-50:]
    upv, dnv = sum(w for x, w in zip(ch, vv) if x > 0), sum(w for x, w in zip(ch, vv) if x < 0)
    tr = [max(h[i] - lw[i], abs(h[i] - c[i - 1]), abs(lw[i] - c[i - 1])) for i in range(len(c) - 14, len(c))]
    return {"px": r(px), "over": round(over, 1), "poc": r(edge(vp.index(top)) + step / 2), "lo": r(lo), "hi": r(max(h)), "vp": [round(w / top * 100) for w in vp],
            "z": [[r(a), r(b), round(s, 1)] for a, b, s in zs], "inz": bool(inz), "res": [[r(p), t] for p, t in res], "sup": [[r(p), t] for p, t in sup],
            "m50": r(m50), "m200": r(m200), "up200": None if not (m200 and m200p) else (1 if m200 > m200p * 1.002 else -1 if m200 < m200p * 0.998 else 0),
            "vr": round(sum(v[-20:]) / 20 / (sum(v[-60:]) / 60), 2) if sum(v[-60:]) else None, "ud": round(upv / dnv, 2) if dnv else None,
            "atr": round(sum(tr) / 14 / px * 100, 1), "n": len(c)}


def build():
    rows = {}
    for f in sorted((DATA / "ohlc").glob("*.json")):
        o = read_json(f, {}) or {}
        d = o.get("d") or {}
        if not d.get("c"):
            continue
        x = level(d)
        if x:
            rows[o.get("code") or f.stem] = {**x, "d": "20" + d["t"][-1]}
    write_json(DATA / "levels.json", {"updated_at": now_kst().strftime("%Y-%m-%d %H:%M"), "rows": rows})
    print(f"🧭 레벨 시트 {len(rows)}종목")


if __name__ == "__main__":
    if sys.argv[1:] == ["--test"]:
        # 100~120 에서 200일 옆으로 (거래 많음) → 150 까지 오름 (거래 적음): 매물이 아래에 깔림 = 위 매물 거의 없음 · 지지 = 두꺼운 매물대 윗단
        hh = [121.0] * 200 + [121.0 + i * 0.6 for i in range(1, 51)]
        ll = [100.0] * 200 + [x - 2 for x in hh[200:]]
        cc = [110.0 + (i % 2) for i in range(200)] + [x - 1 for x in hh[200:]]
        vv = [1000] * 200 + [100] * 50
        lo, step, vp = profile(hh, ll, vv)
        assert abs(sum(vp) - sum(vv)) < 1e-6, "매물대 합 = 거래량 합"
        x = level({"c": cc, "h": hh, "l": ll, "v": vv})
        assert x["over"] < 5 and [121.25, "두꺼운 매물대 윗단"] in x["sup"] and x["sup"][0][1] == "50일선" and x["res"] == [[151.0, "1년 고점"]] and not x["inz"], x
        assert x["m200"] and x["up200"] == 1 and x["vr"] < 1, x
        # 거꾸로: 위에서 오래 거래 → 급락 = 위 매물 대부분 · 저항 = 두꺼운 매물대 아랫단
        y = level({"c": [200.0 - a for a in cc], "h": [201.0 - a for a in ll], "l": [199.0 - a for a in hh], "v": vv})
        assert y["over"] > 90 and [76.71, "두꺼운 매물대 아랫단"] in y["res"] and y["sup"] == [[48.0, "1년 저점"]] and y["up200"] == -1, y
        assert level({"c": [1.0] * 30, "h": [1.0] * 30, "l": [1.0] * 30, "v": [1] * 30}) is None
        print("ok", x["over"], x["sup"][0], y["over"], y["res"][0])
    else:
        build()
