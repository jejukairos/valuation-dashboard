"""📶 차트 신호 — 이동평균선 신호를 중요한 순서로 (사용자 2026-12-02 "보유 종목이 가장 우선 → 관심·공동 → 나머지는 업종 시총판 종목 중 큰 신호만").
정배열(5>20>50>100>200일선)이 막 갖춰짐·역배열 · 200일선 돌파·이탈 (미국은 더 중요) · 50/200·20/50·5/20 골든·데드크로스 · 100일선(≈20주선) 회복·이탈 ·
내려가던 50일선·20일선이 고개를 듦 · 곧 정배열 — 점수 = 중요도 − 지난 날 수 (최근일수록 큼). 지지·저항은 사용자가 직접 봄 (계산 안 함).
한국 = 네이버 일봉 (sector_rank.closes) · 미국 = 야후 (board.us_ohlcv) → site/data/ma_signals.json · scan.yml 의 board.py 가 업종 시총 순위 다음에 부름.
  python collector/ma_signal.py [--test]"""
import sys
from concurrent.futures import ThreadPoolExecutor

import pandas as pd
import requests

from common import DATA, load_yaml, now_kst, read_json, write_json
from compute import weekly_close
from bigtech import rsi_s
from patterns import _cup, _dtl, _ihs, _rsidiv

MAS = (5, 20, 50, 100, 200)
OTHER_MIN = 92  # 우리 종목이 아닌 업종 시총판 종목은 이 점수 이상만 (정배열·역배열 막 완성 · 200일선 돌파·이탈 1일 안 · 50/200 교차) — 84 로는 하루 54곳이라 너무 많았음
# (열쇠, 기본 점수, 날마다 빼는 점수, 며칠 안까지) — 사용자 말 + 큰손들이 보는 순서: 추세가 확정되는 신호 → 장기선 → 중기 교차 → 짧은 교차
RULE = {"align": (100, 4, 5), "rev": (100, 4, 5), "p200": (96, 4, 5), "x50_200": (92, 2, 10), "x20_50": (84, 3, 5), "p100": (78, 3, 5),
        "turn50": (72, 3, 5), "turn20": (64, 3, 5), "near": (60, 0, 0), "x5_20": (50, 5, 3),
        # 차트 모양 (사용자 12/3 "역헤드앤숄더·헤드앤숄더도 신호로 · 컵앤핸들은 주봉으로"): 목선 돌파·이탈 = 큰 신호, 만드는 중 = 참고 · 업종 종목도 돌파·이탈(SHAPE)은 점수와 상관없이 보여 줌 (12/3 에 320곳 중 7곳)
        "ihs": (90, 3, 5), "hs": (90, 3, 5), "cup": (88, 1, 14), "ihsf": (58, 0, 0), "hsf": (58, 0, 0), "cupf": (56, 0, 0),
        # 사용자 12/4 코스피 그림: 하락 추세선(쐐기 윗선) 돌파 = 큰 신호 · 닿음 = 참고 · RSI 다이버전스 = 중간 (저점·고점이 확정된 날부터 10일, 좌우 3일을 봐야 해서 빨라도 3일 뒤) — 업종 종목엔 안 띄움 (우리 종목만)
        "dtl": (90, 3, 5), "dtlf": (58, 0, 0), "rdiv": (76, 2, 10), "rdivb": (76, 2, 10)}
SHAPE = ("ihs", "hs", "cup")


def _when(d):
    return "오늘" if d == 0 else f"{d}일 전"


def _last_cross(diff, w):
    """diff 가 최근 w 거래일 안에 0 을 지나간 마지막 자리 → (지난 날 수, 위로?) · 지금 방향과 같은 것만 (지났다가 바로 되돌아간 건 버림)."""
    v = diff.dropna().values
    n = len(v)
    for k in range(min(w, n - 1)):
        i = n - 1 - k
        if (v[i - 1] <= 0 < v[i]) or (v[i - 1] > 0 >= v[i]):
            up = v[i] > 0
            return (k, up) if (v[-1] > 0) == up else None
    return None


def _turn_up(ma, look, need):
    """내려가던 선이 고개를 듦: 지금 2~5일째 오름 + 그 전 look 일 가운데 need 일 이상 내림 → 오른 날 수."""
    s = ma.diff().dropna().values
    if len(s) < look + 6:
        return None
    up = 0
    while up < len(s) and s[-1 - up] > 0:
        up += 1
    if not 2 <= up <= 5:
        return None
    before = s[-1 - up - look:-1 - up]
    return up if (before < 0).sum() >= need else None


def signals(close, us=False):
    """종가 Series (날짜 순) → {st 지금 상태, ev 신호 목록 (점수 큰 순)}."""
    c = close.dropna().astype(float)
    m = {n: c.rolling(n).mean() for n in MAS if len(c) >= n + 2}
    ev, st = [], {"px": round(float(c.iloc[-1]), 2)}

    def add(k, d, up, t, bonus=0, **draw):
        b, per, _ = RULE[k]
        ev.append({"k": k, "d": d, "up": up, "s": b - per * d + bonus, "t": t, **draw})

    def streak(mask):
        n = 0
        for x in reversed(mask.values):
            if not x:
                break
            n += 1
        return n

    if len(m) == len(MAS):
        a = m[5]
        ok = pd.Series(True, index=c.index)
        rv = pd.Series(True, index=c.index)
        for x, y in zip(MAS, MAS[1:]):
            ok &= m[x] > m[y]
            rv &= m[x] < m[y]
        ok &= a.notna() & m[200].notna()
        rv &= a.notna() & m[200].notna()
        na, nr = streak(ok), streak(rv)
        st["align"] = "정배열" if na else "역배열" if nr else "섞임"
        st["ad"] = na or nr or 0
        if 1 <= na <= RULE["align"][2] + 1:
            add("align", na - 1, True, f"정배열 시작 {na}일째 — 5·20·50·100·200일선이 위에서부터 차례로 (상승 추세가 갖춰짐)")
        if 1 <= nr <= RULE["rev"][2] + 1:
            add("rev", nr - 1, False, f"역배열 시작 {nr}일째 — 이동평균선이 아래에서부터 차례로 (하락 추세)")
        if not na and not nr:  # 곧 정배열: 네 쌍 중 세 쌍이 차례대로 + 남은 한 쌍이 2% 안으로 붙음
            L = {n: float(m[n].iloc[-1]) for n in MAS}
            bad = [(x, y) for x, y in zip(MAS, MAS[1:]) if not L[x] > L[y]]
            if len(bad) == 1:
                x, y = bad[0]
                gap = (L[y] - L[x]) / L[y] * 100
                if gap < 2:
                    st["near"] = f"{x}일선이 {y}일선 바로 아래 ({gap:.1f}%)"
                    add("near", 0, True, f"곧 정배열 — 남은 것: {x}일선이 {y}일선 위로 (차이 {gap:.1f}%)")
    for n, key in ((200, "p200"), (100, "p100")):
        if n not in m:
            continue
        diff = c - m[n]
        side = streak(diff > 0) or streak(diff <= 0)
        st[f"a{n}"], st[f"d{n}"] = bool(diff.iloc[-1] > 0), side
        x = _last_cross(diff, RULE[key][2] + 1)
        if x:
            d, up = x
            nm = "200일선" if n == 200 else "100일선(≈20주선)"
            t = (f"{nm} 위로 올라섬 ({_when(d)}) — " + ("큰 지지선 회복" if n == 200 else "두 분기 동안 산 사람들 평균값 위로")) if up \
                else (f"{nm} 아래로 내려감 ({_when(d)}) — " + ("큰 지지선이 깨짐, 급락 조심" if n == 200 else "두 분기 평균값 아래"))
            add(key, d, up, t, bonus=4 if (us and n == 200) else 0)
    for a_, b_, key in ((50, 200, "x50_200"), (20, 50, "x20_50"), (5, 20, "x5_20")):
        if a_ not in m or b_ not in m:
            continue
        x = _last_cross(m[a_] - m[b_], RULE[key][2] + 1)
        if x:
            d, up = x
            low = up and 200 in m and c.iloc[-1] < m[200].iloc[-1]  # 차트가 다 깨진 자리에서 나온 골든크로스 (사용자: 이때가 먹을 게 많음)
            add(key, d, up, f"{a_}일선이 {b_}일선 {'위로 — 골든크로스' if up else '아래로 — 데드크로스'} ({_when(d)})" + (" · 200일선 아래 (바닥에서 돌아섬)" if low else ""), bonus=3 if low else 0)
    for n, key, look, need in ((50, "turn50", 20, 15), (20, "turn20", 15, 10)):
        if n in m:
            u = _turn_up(m[n], look, need)
            if u:
                add(key, u - 1, True, f"{n}일선이 내려가다 고개를 듦 — {look}일 중 {need}일 넘게 내리다 {u}일째 오름")
    # 차트 모양: 역헤드앤숄더·헤드앤숄더 (일봉) · 컵앤핸들 (주봉) — pts = 큰 차트에 이어 그릴 점 [며칠 전, 값] · ln = 목선·손잡이 고점 (점선)
    v, T = c.values, len(c) - 1
    f = lambda x: f"{x:,.2f}" if us else f"{x:,.0f}"  # noqa: E731
    pt = lambda i, y: [int(T - i), float(f"{y:.5g}")]  # noqa: E731
    for inv in ((True, False) if T >= 60 else ()):
        g = _ihs(v if inv else 1 / v, T, RULE["ihs"][2])
        if not g:
            continue
        nk = g["nk"] if inv else 1 / g["nk"]
        nm, e = ("역헤드앤숄더" if inv else "헤드앤숄더"), (g["t"] if g["out"] else T)
        sh = f"왼쪽 어깨 {f(v[g['L']])} · 머리 {f(v[g['H']])} · 오른쪽 어깨 {f(v[g['R']])}"
        t = (f"{nm} 목선 {'돌파' if inv else '이탈'} ({_when(g['ago'])}) — {sh} → 목선 {f(nk[e])} {'위로 종가가 올라섬' if inv else '아래로 종가가 내려감 (급락 조심)'}") if g["out"] \
            else f"{nm} 만드는 중 — {sh} · 목선 {f(nk[T])} 까지 {abs(v[T] / nk[T] - 1) * 100:.1f}% ({'넘는지' if inv else '깨지는지'} 볼 자리)"
        add(("ihs" if inv else "hs") + ("" if g["out"] else "f"), g["ago"] if g["out"] else 0, inv, t,
            pts=[pt(i, v[i]) for i in (g["L"], g["P1"], g["H"], g["P2"], g["R"], e)], ln=[pt(g["P1"], nk[g["P1"]]), pt(e, nk[e])])
    # 하락 추세선·하락 쐐기 + RSI 다이버전스 (사용자 12/4 코스피 그림: 고점을 이은 선에 닿은 자리 · 저점선과 모이는 쐐기 · 주가 저점은 낮아지는데 RSI 저점은 높아짐)
    md = lambda i: f"{c.index[i]:%m/%d}"  # noqa: E731
    g = _dtl(v, T, RULE["dtl"][2]) if T >= 60 else None
    if g:
        A, B, up = g["A"], g["B"], g["up"]
        nm = "하락 쐐기 윗선" if g["wedge"] else "하락 추세선"
        base = f"{md(A)} 고점 {f(v[A])} · {md(B)} 고점 {f(v[B])} 을 이은 선"
        tail = f" · 저점선({md(g['lo'][0])}·{md(g['lo'][1])} 저점)과 모이는 쐐기 모양" if g["wedge"] else ""
        t = f"{nm} 돌파 ({_when(g['ago'])}) — {base} {f(up[T - g['ago']])} 위로 종가가 올라섬{tail}" if g["out"] \
            else f"{nm}에 닿음 — {base} {f(up[T])} 까지 {(up[T] / v[T] - 1) * 100:.1f}% (넘는지 볼 자리){tail}"
        add("dtl" if g["out"] else "dtlf", g["ago"], True, t, pts=[pt(A, v[A]), pt(T, up[T])], ln=[pt(g["lo"][0], g["lo"][2][g["lo"][0]]), pt(T, g["lo"][2][T])] if g["lo"] else [])
    if T >= 60:
        r = pd.Series(rsi_s(c), dtype=float).values
        for bull in (True, False):
            x = _rsidiv(v if bull else 1 / v, r if bull else 100 - r, T, RULE["rdiv"][2])
            if x:
                a, b_ = x
                t = (f"RSI 상승 다이버전스 ({md(b_)} 저점) — 주가 저점은 {f(v[a])} → {f(v[b_])} 로 더 낮아졌는데 RSI 는 {r[a]:.0f} → {r[b_]:.0f} 로 높아짐 (내리는 힘이 약해짐)" if bull
                     else f"RSI 하락 다이버전스 ({md(b_)} 고점) — 주가 고점은 {f(v[a])} → {f(v[b_])} 로 더 높아졌는데 RSI 는 {r[a]:.0f} → {r[b_]:.0f} 로 낮아짐 (오르는 힘이 약해짐)")
                add("rdiv" if bull else "rdivb", T - b_, bull, t, pts=[pt(a, v[a]), pt(b_, v[b_])], ln=[])
    wk = weekly_close(c)
    w, Tw = wk.values.astype(float), len(wk) - 1
    cup = _cup(w, Tw) if Tw >= 45 else None
    if cup:
        day = lambda i: int(c.index.searchsorted(wk.index[i], side="right")) - 1  # noqa: E731 — 그 주 마지막 일봉 자리
        a, b_, cc, R = cup["a"], cup["b"], cup["c"], cup["R"]
        e = day(Tw - cup["ago"])
        sh = f"{wk.index[a]:%y년 %m월} 고점 {f(w[a])} → {(1 - w[b_] / w[a]) * 100:.0f}% 눌린 컵 {cc - a}주 → 손잡이 고점 {f(R)}"
        t = (f"컵앤핸들 돌파 (주봉{f' · {cup['ago']}주 전' if cup['ago'] else ''}) — {sh} 위로 주봉 종가가 올라섬") if cup["out"] \
            else f"컵앤핸들 만드는 중 (주봉) — {sh} 까지 {(1 - w[Tw] / R) * 100:.1f}%"
        add("cup" if cup["out"] else "cupf", T - e if cup["out"] else 0, True, t,
            pts=[pt(day(i), w[i]) for i in (a, b_, cc)] + [pt(T, v[T])], ln=[pt(day(cc), R), pt(T, R)])
    ev.sort(key=lambda e: -e["s"])
    return {"st": st, "ev": ev}


def spark(close, n=80):
    """줄 오른쪽 작은 차트 (사용자 12/3 "차트 모양을 작게 · 직관적으로"): 최근 n 거래일 종가 · 50일선 · 200일선 (유효 숫자 4자리 — 그림용)."""
    c = close.dropna().astype(float)
    cut = lambda s: [None if pd.isna(x) else float(f"{x:.4g}") for x in s.iloc[-n:]]  # noqa: E731
    return {"c": cut(c), "m50": cut(c.rolling(50).mean()), "m200": cut(c.rolling(200).mean())}


def universe():
    """우리 종목 (보유·관심·공동, 우선주 뺌) + 업종 시총판 종목 (sector_rank.json 업종마다 15곳)."""
    sy = load_yaml("stocks.yaml") or {}
    out = {c: {"code": c, "name": n, "g": "지수", "mkt": "KR"} for c, n in (("KOSPI", "코스피"), ("KOSDAQ", "코스닥"))}  # 📈 시장 지수 (사용자 12/4 코스피 쐐기·RSI 그림 "우리 차트 신호에서 참고") — 네이버 일봉이 같은 주소로 줌
    for k, g in (("holdings", "보유"), ("watchlist", "관심"), ("joint", "공동")):
        for h in sy.get(k) or []:
            c = str(h["code"])
            if h.get("data_code") or c in out:  # 우선주(보통주 코드로 실적을 받는 종목)는 보통주와 같은 그림
                continue
            out[c] = {"code": c, "name": h["name"], "g": g, "mkt": str(h.get("market", "KR")).upper()}
    for s in (read_json(DATA / "sector_rank.json", {}) or {}).get("sec") or []:
        for r in s["rows"][:15]:
            out.setdefault(r["code"], {"code": r["code"], "name": r["name"], "g": "업종", "mkt": "KR", "sec": s["n"]})
    return list(out.values())


def build():
    from board import us_ohlcv
    from sector_rank import closes
    U = universe()
    kr = [u for u in U if u["mkt"] == "KR"]
    ses = requests.Session()

    def kr_close(code):
        try:
            cl = closes(ses, code, days=800)  # 약 545 거래일 = 200일선 + 주봉 컵앤핸들 볼 여유 (110주)
            return pd.Series([x[1] for x in cl], index=pd.to_datetime([x[0] for x in cl]))
        except Exception:  # noqa: BLE001 — 한 종목 실패는 빠짐
            return None
    with ThreadPoolExecutor(8) as ex:
        px = dict(zip([u["code"] for u in kr], ex.map(kr_close, [u["code"] for u in kr])))
    usd = us_ohlcv([u["code"] for u in U if u["mkt"] == "US"], period="3y")
    px.update({t: d["Close"] for t, d in usd.items()})
    rows, last = [], {}
    for u in U:
        s = px.get(u["code"])
        if s is None or len(s.dropna()) < 60:
            continue
        r = signals(s, us=u["mkt"] == "US")
        top = r["ev"][0]["s"] if r["ev"] else 0
        if u["g"] == "업종" and top < OTHER_MIN and not any(e["k"] in SHAPE for e in r["ev"]):
            continue
        d = s.dropna().index[-1].strftime("%Y-%m-%d")
        last[u["mkt"]] = max(last.get(u["mkt"], ""), d)
        rows.append({**u, "d": d, "score": top, **r, "sp": spark(s)})
    return {"updated_at": now_kst().strftime("%Y-%m-%d %H:%M"), "date": last, "n": len(U), "rows": rows}


def main():
    out = build()
    write_json(DATA / "ma_signals.json", out)
    mine = [r for r in out["rows"] if r["g"] not in ("업종", "지수")]
    print(f"■ 📶 차트 신호 {out['date']}: 우리 {len(mine)} · 업종 큰 신호 {len(out['rows']) - len(mine)} (전체 {out['n']})")
    for r in sorted(mine, key=lambda r: -r["score"])[:8]:
        if r["ev"]:
            print(f"    {r['g']} {r['name']}: {r['ev'][0]['t']}")


def _test():
    import numpy as np
    idx = pd.bdate_range("2025-01-01", periods=320)
    down = np.linspace(200, 100, 260)
    up = np.linspace(100, 190, 60)  # 260일 내리다 60일 크게 오름
    r = signals(pd.Series(np.r_[down, up], index=idx))
    ks = {e["k"]: e for e in r["ev"]}
    assert "near" in ks and r["st"]["a100"] and r["st"]["a200"] and r["st"]["align"] == "섞임", r  # 60일째: 교차는 5일보다 옛날, 100일선만 200일선 아래 1.7%
    turn = signals(pd.Series(np.r_[down, up[:6]], index=idx[:266]))  # 길게 내리다 6일째 오름 → 아직 100·200일선 아래, 정배열 아님
    assert turn["st"]["align"] != "정배열" and not turn["st"]["a200"] and not turn["st"]["a100"], turn["st"]
    flat = pd.Series(np.r_[np.linspace(100, 200, 300), [200] * 2], index=pd.bdate_range("2025-01-01", periods=302))
    f = signals(flat)
    assert f["st"]["align"] == "정배열" and f["st"]["ad"] > 50 and not any(e["k"] == "align" for e in f["ev"]), f  # 오래된 정배열은 신호 아님
    v = pd.Series([1, -1, -2, 1, 2], dtype=float)
    assert _last_cross(v, 5) == (1, True) and _last_cross(pd.Series([1, 2, -1, 3], dtype=float), 5) == (0, True)
    assert _last_cross(pd.Series([-1, 1, -1], dtype=float), 5) == (0, False)
    fresh = pd.Series(np.r_[np.linspace(150, 100, 250), np.linspace(100, 160, 70)], index=pd.bdate_range("2025-01-01", periods=320))
    fr = signals(fresh)
    sp = spark(fresh)
    assert len(sp["c"]) == len(sp["m50"]) == len(sp["m200"]) == 80 and sp["c"][-1] == 160.0 and None not in sp["m200"], sp["m200"][:2]
    assert spark(fresh.iloc[:230])["m200"][48:50] == [None, round(float(fresh.iloc[:200].mean()), 1)]  # 230봉: 200일선은 200번째 봉부터 (그 앞은 빈칸)
    seg = lambda a, b, k: list(np.linspace(a, b, k, endpoint=False))  # noqa: E731 — 역헤드앤숄더: 200 에서 내려와 90·80·89 바닥 → 목선 위로
    ih = pd.Series(seg(200, 120, 250) + seg(120, 90, 15) + seg(90, 100, 8) + seg(100, 80, 10) + seg(80, 99, 10) + seg(99, 89, 8) + seg(89, 97, 5) + [98.0, 103.0], index=pd.bdate_range("2025-01-01", periods=308))
    e = next(x for x in signals(ih)["ev"] if x["k"] == "ihs")
    assert e["up"] and e["d"] == 0 and e["s"] == 90 and [p[1] for p in e["pts"]][:5:2] == [90.0, 80.0, 89.0] and e["pts"][0][0] == 42 and "목선 돌파 (오늘)" in e["t"], e
    cupw = seg(55, 60, 40) + seg(60, 100, 20) + list(100 - 25 * np.sin(np.linspace(0, np.pi, 30))[1:]) + [97, 98, 96, 94, 92, 93, 101]  # 주봉 컵앤핸들 돌파 (patterns 점검과 같은 모양)
    e = next(x for x in signals(pd.Series(cupw, index=pd.date_range("2025-01-03", periods=len(cupw), freq="W-FRI")))["ev"] if x["k"] == "cup")
    assert e["up"] and e["d"] == 0 and e["ln"] == [[7, 100.0], [0, 100.0]] and "컵앤핸들 돌파 (주봉)" in e["t"], e
    wd = seg(120, 200, 30) + seg(200, 140, 20) + seg(140, 170, 12) + seg(170, 128, 16) + seg(128, 150, 10) + seg(150, 120, 14) + seg(120, 134, 8) + seg(134, 114, 10) + seg(114, 119, 8)  # 하락 쐐기 (patterns 점검과 같은 모양)
    ks = {x["k"]: x for x in signals(pd.Series(wd, index=pd.bdate_range("2025-01-01", periods=len(wd))))["ev"]}
    assert "하락 쐐기 윗선에 닿음" in ks["dtlf"]["t"] and ks["dtlf"]["pts"][0] == [97, 200.0] and len(ks["dtlf"]["ln"]) == 2, ks
    e = next(x for x in signals(pd.Series(wd + [124.0, 126.0], index=pd.bdate_range("2025-01-01", periods=len(wd) + 2)))["ev"] if x["k"] == "dtl")
    assert e["up"] and e["d"] == 1 and e["s"] == 87 and "돌파 (1일 전)" in e["t"], e
    print("ok", fr["st"], [e["t"] for e in fr["ev"]][:4])


if __name__ == "__main__":
    _test() if "--test" in sys.argv else main()
