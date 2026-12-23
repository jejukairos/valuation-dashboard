"""🎲 차트 확률 (사용자 12/22 현대로템 "기술적인 지표만으로 상승·하락 확률 — 월스트리트나 여의도에서 쓰는 기술로") → site/data/prob.json (fv.js fvProb 가 씀)
  월가 방식 그대로: ① 사건 연구 — 비슷한 자리·신호 뒤 20·60거래일에 오른 비율을 평소와 견줌 (Lo·Mamaysky·Wang 2000) ② 변동성 콘 — 최근 출렁임으로 본 폭 ③ 닿을 확률 = 2·N(−거리 ÷ σ√t) (옵션 시장 셈법)
  살아남은 종목만 세면 확률이 부풀어서 (200일선 −40% 아래에서 20일 뒤 오름: 지금 우리가 보는 종목만 세면 62% → 전체 상장사 52%) 자리 표는 한국 전체 상장사를 그때 시총 5,000억 넘던 날만 셈. 미국은 지금 목록뿐이라 부풀었을 수 있음 (화면에 적음)
  범위(95%)는 달을 통째로 다시 뽑아 셈 — 같은 달 종목은 같이 움직여서 하나하나 세면 범위가 거짓으로 좁아짐
사용: python tools/prob_study.py <받아 둘 폴더>   (처음 1시간쯤 · 받아 둔 것이 있으면 몇 분 · 몇 달에 한 번이면 충분) · --test = 셈만 확인"""
import json
import pickle
import re
import sys
import warnings
from concurrent.futures import ThreadPoolExecutor
from math import sqrt
from multiprocessing import Pool
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "collector"))
warnings.filterwarnings("ignore")
BIN, HS, CAP = [-9, -.5, -.4, -.2, -.1, 0, .1, .2, .4, .8, 99], (20, 60), 5000


def cache(p, f):
    if not p.exists():
        pickle.dump(f(), open(p, "wb"))
    return pickle.load(open(p, "rb"))


def tries(f, *a, **k):
    for _ in range(2):
        try:
            return f(*a, **k)
        except Exception:  # noqa: BLE001
            pass


def watch():  # 우리가 보는 종목 (신호 되돌려 보기용) {코드: (묶음, 시장, 이름, 일봉)}
    from board import kr_ohlcv, us_ohlcv
    from ma_signal import universe
    U = {u["code"]: u for u in universe()}
    K = [c for c, u in U.items() if u["mkt"] == "KR"]
    with ThreadPoolExecutor(3) as ex:
        D = dict(zip(K, ex.map(lambda c: tries(kr_ohlcv, c, years=15), K)))
    D |= us_ohlcv([c for c, u in U.items() if u["mkt"] == "US"], period="15y")
    return {c: (U[c]["g"], U[c]["mkt"], U[c]["name"], d) for c, d in D.items() if d is not None}


def listed():  # 한국 전체 상장사 {코드: (이름, 지금 시총 억, 시장, 일봉)}
    from board import kr_ohlcv
    from common import HTTP
    L = []
    for m in ("KOSPI", "KOSDAQ"):
        for pg in range(1, 40):
            r = HTTP.get(f"https://m.stock.naver.com/api/stocks/marketValue/{m}?page={pg}&pageSize=60").json().get("stocks") or []
            L += [(s["itemCode"], s["stockName"], float(str(s.get("marketValue") or 0).replace(",", "")), m) for s in r if s.get("stockEndType") == "stock"]
            if len(r) < 60:
                break
    L = [x for x in L if x[2] > 0 and x[0].endswith("0") and not re.search("스팩", x[1])]
    with ThreadPoolExecutor(3) as ex:
        return {x[0]: (*x[1:], d) for x, d in zip(L, ex.map(lambda x: tries(kr_ohlcv, x[0], years=15), L)) if d is not None and len(d) > 400}


def replay(a):  # 우리 신호를 과거로 돌아가 5거래일마다 다시 켬 (그날까지 자료만) → [코드, 시장, 날짜, 신호, 며칠 전]
    from ma_signal import signals
    k, (_g, mkt, _n, d) = a
    o, out = pd.DataFrame({"c": d["Close"].astype(float), "o": d["Open"], "v": d["Volume"]}), []
    for i in range(260, len(d), 5):
        w = o.iloc[max(0, i - 1249):i + 1]
        out += [(k, mkt, d.index[i], e["k"] + ("" if e["up"] else "-"), e["d"]) for e in (tries(signals, w.c, us=mkt == "US", ohlcv=w) or {"ev": []})["ev"]]
    return out


def feat(d, cap=None, step=5):  # 5거래일마다: 200일선 거리 · 20·60일 뒤 · 그때 시총 · 예상 폭 안에 들었는지. 거래가 멈춘 날(거래량 0)은 살 수도 팔 수도 없어 뺌
    c = d["Close"].astype(float)
    r = np.log(c).diff()
    f = pd.DataFrame({"g": c / c.rolling(200).mean() - 1, "sd": np.sqrt(sum(r.rolling(n).std() ** 2 for n in (20, 60, 250)) / 3)})
    for h in HS:
        f[f"y{h}"] = c.shift(-h) / c - 1
    if cap:
        f["cap"] = cap * c / c.iloc[-1]
    f["m"] = f.index.to_period("M")
    return f[(d["Volume"] > 0) & (d["Volume"].rolling(20).min() > 0)].iloc[::step].dropna(subset=["g"])


def rate(w, h, seed=0):  # w = 날마다 u(올랐나) · b(같은 달 다른 종목이 오른 비율) · m → [오른 %, 아래, 위, 또래보다, 아래, 위] (95%, 달 묶음 부트스트랩)
    g = w.groupby("m").agg(u=("u", "sum"), b=("b", "sum"), n=("u", "size")).values
    s = g[np.random.default_rng(seed).integers(0, len(g), (1000, len(g)))].sum(1)
    q = lambda x: [round(float(v), 1) for v in np.percentile(x, [2.5, 97.5])]  # noqa: E731
    return [round(w.u.mean() * 100, 1), *q(s[:, 0] / s[:, 2] * 100), round((w.u - w.b).mean() * 100, 1), *q((s[:, 0] - s[:, 1]) / s[:, 2] * 100)]


def peers(F, h):
    z = F.dropna(subset=[f"y{h}"]).copy()
    z["u"] = (z[f"y{h}"] > 0).astype(float)
    z["b"] = z.groupby("m")["u"].transform("mean")
    return z


def zones(F):
    out = {"base": {}, "cone": {}, "z": [{"a": a, "b": b} for a, b in zip(BIN, BIN[1:])]}
    for h in HS:
        z = peers(F, h)
        out["base"][h] = round(z.u.mean() * 100, 1)
        s = z[z.sd > .004]
        out["cone"][h] = round((np.log1p(s[f"y{h}"]).abs() < s.sd * sqrt(h)).mean() * 100, 1)  # 1σ 폭 안에 실제로 든 비율 (교과서 68%)
        for o in out["z"]:
            w = z[(z.g > o["a"]) & (z.g <= o["b"])]
            if w.m.nunique() >= 24:
                o |= {"n": len(w), "c": int(w.code.nunique()), h: rate(w, h) + [round(float(v) * 100) for v in w[f"y{h}"].quantile([.1, .5, .9])]}
    return out


def sigs(E, F, D):  # D = 날마다 (신호 날짜와 맞춤) · 신호가 켜진 지 5거래일 안인 날만 (종목·달마다 한 번) → 또래보다
    out = {}
    for h in HS:
        b, y = peers(F, h).groupby("m")["b"].first(), D.dropna(subset=[f"y{h}"])
        e = E[E.d <= 5].merge(pd.DataFrame({"code": y.code, "t": y.index, "u": (y[f"y{h}"] > 0).astype(float)}), on=["code", "t"])
        e["m"] = pd.DatetimeIndex(e.t).to_period("M")
        e["b"] = e.m.map(b)
        for k, w in e.groupby("k"):
            w = w.sort_values("t").drop_duplicates(["code", "m"])
            if len(w) >= 200 and w.m.nunique() >= 48:
                out.setdefault(k, {"n": len(w)})[h] = rate(w, h)
    return out


def test():
    i = pd.date_range("2020-01-01", periods=600, freq="B")
    d = pd.DataFrame({"Close": 100 * 1.001 ** np.arange(600), "Volume": 1.0}, index=i)
    f = feat(d, 1000)
    assert abs(f.y20.dropna().iloc[0] - (1.001 ** 20 - 1)) < 1e-9 and f.y20.isna().sum() == 4 and abs(f.cap.iloc[-1] / 1000 - f.index.size ** 0) < .01
    d.iloc[300:330, 1] = 0
    assert not feat(d).index.isin(i[300:349]).any()  # 거래가 멈춘 날 + 그 뒤 20일은 뺌
    w = pd.DataFrame({"u": [1., 0.] * 60, "b": .4, "m": np.repeat(np.arange(12), 10)})
    assert rate(w, 20) == [50.0, 50.0, 50.0, 10.0, 10.0, 10.0]  # 달마다 똑같으면 범위 0
    print("prob_study ok")


def main(D):
    P = cache(D / "px.pkl", watch)
    A = cache(D / "all.pkl", listed)
    ep = D / "E.pkl"
    if not ep.exists():
        with Pool(5) as p:
            E = pd.DataFrame([x for r in p.imap_unordered(replay, [(k, v) for k, v in P.items() if v[0] != "지수" and len(v[3]) > 400]) for x in r], columns=["code", "mkt", "t", "k", "d"])
        E.to_pickle(ep)
    E = pd.read_pickle(ep)
    if "up" in E:  # 12/22 에 만든 옛 모양
        E["k"] = E.k + np.where(E.up, "", "-")
    K = pd.concat([feat(d, cap).assign(code=c) for c, (_n, cap, _m, d) in A.items()])
    W, V = ({m: pd.concat([feat(d, step=n).assign(code=c) for c, (g, mk, _n, d) in P.items() if mk == m and g != "지수" and len(d) > 400]) for m in ("KR", "US")} for n in (5, 1))
    K = K[K.cap >= CAP]
    o = {"at": str(max(K.index.max(), W["US"].index.max()).date()), "from": str(K.index.min().date())[:7], "cap": CAP,
         "KR": {**zones(K), "s": sigs(E[E.mkt == "KR"], W["KR"], V["KR"]), "co": int(K.code.nunique())}, "US": {**zones(W["US"]), "s": sigs(E[E.mkt == "US"], W["US"], V["US"]), "co": int(W["US"].code.nunique())}}
    (ROOT / "site/data/prob.json").write_text(json.dumps(o, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    for m in ("KR", "US"):
        print(m, o[m]["base"], o[m]["cone"], o[m]["co"])
        for z in o[m]["z"]:
            print("  ", z)
        print("  ", {k: (v[20][3:], v[60][3:]) for k, v in o[m]["s"].items() if 20 in v and 60 in v and v[20][4] * v[20][5] > 0})


if __name__ == "__main__":
    test() if "--test" in sys.argv else main(Path(sys.argv[1]))
