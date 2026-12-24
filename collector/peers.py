"""동종업계 비교: 시가총액(원화), EPS TTM·12MF, PER TTM·12MF, 영업이익률, PBR, ROE, 배당수익률.
+ 🏷 업종별 주요 지표 (사용자 12/9 DS증권 '국내외 방산 기업 주요 지표' 표): 수익률 1D·1M·YTD (ret) · 연도별 PER (per_y) · 매출·영업이익 증가율 (sg·og)."""
from datetime import datetime, timedelta

import pandas as pd

from common import DATA, REPORT, load_yaml, now_kst, read_json, rnd
from kr_stock import naver_now, wise_annual


def rets(close):
    """종가 → 1D·1M(30일 전)·YTD(작년 마지막 종가 대비) 수익률 %."""
    c = close.dropna()
    if len(c) < 2:
        return None
    last, d = float(c.iloc[-1]), c.index[-1]
    m1, y0 = c[c.index <= d - pd.Timedelta(days=30)], c[c.index.year < d.year]
    f = lambda b: rnd((last / float(b) - 1) * 100, 1) if b else None  # noqa: E731
    return {"d1": f(c.iloc[-2]), "m1": f(m1.iloc[-1]) if len(m1) else None, "ytd": f(y0.iloc[-1]) if len(y0) else None}


def returns(codes):
    """{코드: 수익률} — 한국 = 네이버 일봉 하나씩, 해외 = 야후 한 번에. 못 받은 종목은 빠짐."""
    from board import kr_ohlcv
    out = {}
    for c in [c for c, m in codes.items() if m == "KR"]:
        try:
            out[c] = rets(kr_ohlcv(c, years=1)["Close"])
        except Exception:  # noqa: BLE001
            pass
    us = [c for c, m in codes.items() if m != "KR"]
    if us:
        import yfinance as yf
        px = yf.download(us, period="13mo", auto_adjust=True, progress=False, threads=True)["Close"]
        px = px.to_frame(us[0]) if isinstance(px, pd.Series) else px
        out.update({c: rets(px[c]) for c in us if c in px})
    return {c: r for c, r in out.items() if r}


def growth(ann, key):
    """연도별 값 → 전년 대비 % (앞 해가 0 이하면 비움)."""
    ys = sorted(ann)
    return {y: rnd((ann[y][key] / ann[p][key] - 1) * 100, 1) for p, y in zip(ys, ys[1:])
            if ann[y].get(key) is not None and (ann[p].get(key) or 0) > 0}


def years_kr(w, price, y0):
    """와이즈리포트 연도별 → PER (작년 확정 + 3년 추정) · 매출·영업이익 증가율."""
    ann = {str(y): r for y, r in w.items() if y >= y0 - 2}
    per = {str(y): rnd(price / r["eps"], 1) for y, r in w.items() if y0 - 1 <= y <= y0 + 2 and price and (r.get("eps") or 0) > 0}
    a = max((y for y, r in w.items() if not r.get("estimate") and r.get("eps") is not None), default=None)
    return {"per_y": per, "sg": growth(ann, "sales"), "og": growth(ann, "op"), "loss": [str(y) for y, r in w.items() if y0 - 1 <= y <= y0 + 2 and r.get("eps") is not None and r["eps"] <= 0],
            "act": act(f"{a}-{w[a].get('fy_month') or 12:02d}", w[a]["eps"], price) if a else None}


def act(fy, eps, price):
    """마지막 확정 회계연도 PER — 적자면 per 없이 loss (사용자 12/23 "25 PER 이 왜 없지?" → 화면에서 '적자'와 '자료 없음'을 나눔)."""
    return {"fy": fy, "loss": True} if eps <= 0 else {"fy": fy, "per": rnd(price / eps, 1)} if price else None


def years_yf(tk, i, price, cur, fx):
    """야후 애널리스트 평균 → 그 회사 회계연도 (끝나는 해 이름) 기준 PER · 매출·EPS 증가율. 28E 는 야후에 없음.
    shortcut: 해외는 영업이익 증가율 대신 EPS 증가율 (og_eps) — 무료로 영업이익 예상치를 주는 곳이 없어서."""
    ee, rv = tk.earnings_estimate, tk.revenue_estimate
    end = datetime.fromtimestamp(i["lastFiscalYearEnd"]) - timedelta(days=7)  # 52주 결산이 1월 2일에 끝나는 회사(L3해리스)도 앞 해로
    fy = end.year + 1  # 0y = 지금 진행 중인 회계연도
    g = lambda df, k: rnd(float(df.loc[k, "growth"]) * 100, 1) if df is not None and k in df.index and pd.notna(df.loc[k, "growth"]) else None  # noqa: E731
    eps = {fy - 1: ee.loc["0y", "yearAgoEps"], fy: ee.loc["0y", "avg"], fy + 1: ee.loc["+1y", "avg"]} if ee is not None and "0y" in ee.index else {}
    c = ee.loc["0y", "currency"] if eps else cur
    k = 1 if c == cur else fx.get(c, 0) / fx[cur]  # EPS 예상이 다른 돈으로 온 회사 (BYD = 위안, 주가 = 홍콩달러) → 주가 돈으로
    eps = {y: float(e) * k for y, e in eps.items() if k and pd.notna(e)}
    per = {str(y): rnd(price / e, 1) for y, e in eps.items() if price and e > 0}
    a = act(f"{end:%Y-%m}", eps[fy - 1], price) if fy - 1 in eps else None
    if not a:  # 애널리스트 표에 작년 값이 없는 새 상장사 (CXMT·CSG) = 시가총액 ÷ 작년 순이익
        q = tk.income_stmt
        ni = q.loc["Net Income"].dropna() if q is not None and "Net Income" in q.index else []
        a = act(f"{ni.index[0]:%Y-%m}", float(ni.iloc[0]) * fx[i.get("financialCurrency") or cur], i["marketCap"] * fx[cur]) if len(ni) and i.get("marketCap") else None
    w = min(1.0, max(0.0, ((end + timedelta(days=372)) - datetime.now()).days / 365))  # 진행 중인 회계연도가 앞으로 12개월에서 차지하는 몫
    f12 = w * eps[fy] + (1 - w) * eps[fy + 1] if fy in eps and fy + 1 in eps else None
    return {"per_y": per, "f12": f12, "act": a, "loss": [str(y) for y, e in eps.items() if e <= 0], "sg": {str(y): v for y, v in ((fy, g(rv, "0y")), (fy + 1, g(rv, "+1y"))) if v is not None},
            "og": {str(y): v for y, v in ((fy, g(ee, "0y")), (fy + 1, g(ee, "+1y"))) if v is not None}, "og_eps": True}

FX_TICKERS = {"USD": "KRW=X", "EUR": "EURKRW=X", "GBP": "GBPKRW=X", "JPY": "JPYKRW=X",
              "CHF": "CHFKRW=X", "TWD": "TWDKRW=X", "SEK": "SEKKRW=X", "NOK": "NOKKRW=X", "CNY": "CNYKRW=X", "ILS": "ILSKRW=X", "HKD": "HKDKRW=X", "AUD": "AUDKRW=X"}


def fx_rates():
    import yfinance as yf
    out = {"KRW": 1.0}
    for cur, t in FX_TICKERS.items():
        try:
            h = yf.Ticker(t).history(period="5d")["Close"].dropna()
            if not h.empty:
                out[cur] = float(h.iloc[-1])
        except Exception:  # noqa: BLE001
            pass
    for cur in FX_TICKERS:  # 원화 직접 환율이 없는 통화(NOK·ILS)는 달러를 거쳐: 원/달러 ÷ (그 통화/달러)
        if cur not in out and "USD" in out:
            try:
                h = yf.Ticker(f"{cur}=X").history(period="5d")["Close"].dropna()
                if not h.empty:
                    out[cur] = out["USD"] / float(h.iloc[-1])
            except Exception:  # noqa: BLE001
                pass
    return out


def kr_row(p):
    now = naver_now(p["code"])
    w = wise_annual(p["code"])
    actual = [y for y, r in w.items() if not r.get("estimate") and r.get("roe") is not None]
    roe = w[max(actual)]["roe"] if actual else None
    # 보유종목 카드와 같은 '12개월 선행 PER'(올해·내년 추정 EPS 를 남은 기간 비율로 섞음)으로 맞춘다
    t = now_kst()
    a, b = w.get(t.year, {}).get("eps"), w.get(t.year + 1, {}).get("eps")
    w0 = max(0.0, (12 - (t.month - 1) - t.day / 31) / 12)
    f12 = (w0 * a + (1 - w0) * b) if (a is not None and b is not None) else None
    fwd_per = now["price"] / f12 if (f12 and f12 > 0 and now.get("price")) else now.get("fwd_per")
    opm_y = max((y for y, r in w.items() if not r.get("estimate") and r.get("opm") is not None), default=None)
    return {"cap_krw": now.get("market_cap"), "fwd_per": fwd_per, "pbr": now.get("pbr"),
            "roe": roe, "div": now.get("div_yield"), "currency": "KRW",
            # 사진의 글로벌 피어 표처럼: EPS TTM·12MF, PER TTM·12MF, 영업이익률
            "eps_ttm": now.get("eps"), "eps_12mf": f12, "per_ttm": now.get("per"),
            "opm": w[opm_y]["opm"] if opm_y else None, "price": now.get("price"),
            # 🧱 기판 3사 비교표 (사용자 11/9 메리츠 표 모양): 작년 실적 + 올해~2년 뒤 컨센서스 (억원·원·%)
            "ann": {str(y): {k: r.get(k) for k in ("sales", "op", "eps", "bps", "roe")} for y, r in w.items() if y >= t.year - 1},
            **years_kr(w, now.get("price"), t.year),
            "src": f"네이버 증권 · ROE {max(actual)}년 와이즈리포트" if actual else "네이버 증권"}


def yf_row(p, fx):
    import yfinance as yf
    tk = yf.Ticker(p["code"])
    i = tk.info
    cur = i.get("currency") or "USD"
    cap_cur = "GBP" if cur == "GBp" else cur  # 런던 주가는 펜스(GBp)지만 시가총액은 파운드
    cap = i.get("marketCap")
    rate = fx.get(cap_cur)
    warn = None
    pbr = i.get("priceToBook")
    if i.get("financialCurrency") and i.get("financialCurrency") != cap_cur:
        # 주가(예: 달러)와 장부가(예: 대만달러) 통화가 다르면 야후 PBR 이 틀릴 때가 있음 (TSMC 66배) → 시가총액 ÷ 자본(원화)으로 확인, 30% 넘게 다르면 우리 셈
        try:
            own = cap * rate / (float(tk.quarterly_balance_sheet.loc["Common Stock Equity"].dropna().iloc[0]) * fx[i["financialCurrency"]])
            pbr = pbr if pbr and 0.7 < pbr / own < 1.3 else own if own > 0 else None
        except Exception:  # noqa: BLE001 - 자본을 못 받으면 비움
            warn = f"PBR N/A: 재무제표 통화({i['financialCurrency']})와 주가 통화({cap_cur})가 달라 계산 불가"
            pbr = None
    roe = i.get("returnOnEquity")
    opm = i.get("operatingMargins")
    price = i.get("currentPrice") or i.get("regularMarketPrice")
    eps_f = i.get("forwardEps")
    if cur == "GBp" and price and eps_f and price / eps_f > 200:  # 런던: 주가는 펜스, EPS 는 파운드 (BAE 선행 PER 이 2,165배로 나오던 것)
        price /= 100
    # 선행 PER 은 지금 가격 ÷ 야후 선행 EPS 로 다시 계산 (야후 forwardPE 는 갱신이 늦을 때가 있음), 적자면 비움
    fwd = price / eps_f if (price and eps_f and eps_f > 0) else (None if (eps_f is not None and eps_f <= 0) else i.get("forwardPE"))
    try:
        yrs = years_yf(tk, i, price, cap_cur, fx)
    except Exception:  # noqa: BLE001 - 추정치가 없는 회사도 나머지 칸은 그대로
        yrs = {}
    f12 = yrs.pop("f12", None)  # 일본 등은 야후 forwardEps 가 액면분할 전 값이거나 엉뚱함 (12/24 도쿄일렉트론 6배·어드반테스트 114배) → 애널리스트 올해·내년 평균으로 만든 12MF 와 30% 넘게 다르면 우리 셈
    if f12 and f12 > 0 and price and not (fwd and 0.7 < fwd / (price / f12) < 1.3):
        eps_f, fwd = f12, price / f12
    return {**yrs, "cap_krw": cap * rate if (cap and rate) else None, "fwd_per": fwd,
            "pbr": pbr, "roe": roe * 100 if roe is not None else None,
            "div": i.get("dividendYield"), "currency": cap_cur, "src": "야후 파이낸스", "warn": warn,
            "eps_ttm": i.get("trailingEps"), "eps_12mf": eps_f, "per_ttm": i.get("trailingPE") if (i.get("trailingEps") or 0) > 0 else None,
            "opm": opm * 100 if opm is not None else None}


def collect():
    cfg = load_yaml("peers.yaml") or {}
    prev = {}
    for g in (read_json(DATA / "peers.json", {}) or {}).get("groups", []):
        for r in g.get("rows", []):
            prev[r["code"]] = r
    fx = fx_rates()
    try:
        R = returns({str(p["code"]): p.get("market", "KR") for g in cfg.get("groups", []) for p in g.get("peers", [])})
    except Exception as e:  # noqa: BLE001 - 수익률만 빠지고 나머지 칸은 그대로
        REPORT.fail("피어 수익률 1D·1M·YTD", f"{type(e).__name__}: {e}")
        R = {}
    cache, groups = {}, []
    for g in cfg.get("groups", []):
        rows = []
        for p in g.get("peers", []):
            code = str(p["code"])
            if code not in cache:
                try:
                    r = kr_row({**p, "code": code}) if p.get("market", "KR") == "KR" else yf_row({**p, "code": code}, fx)
                    cache[code] = r
                except Exception as e:  # noqa: BLE001
                    REPORT.fail(f"피어 {p['name']}", f"{type(e).__name__}: {e}")
                    cache[code] = dict(prev[code], stale=True) if code in prev else None
            r = cache[code]
            if r is None:
                continue
            s = p.get("seg")  # 관련 부문 연 매출 (원문 숫자) → 원화
            seg_krw = s["rev"] * {"억": 1e8, "M": 1e6, "B": 1e9}.get(s.get("unit"), 1) * fx.get(s.get("cur", "KRW"), 0) if s and s.get("rev") else None
            rows.append({"name": p["name"], "code": code, "market": p.get("market", "KR"),
                         **{k: (rnd(v, 2) if isinstance(v, float) and k != "cap_krw" else v) for k, v in r.items()
                            if k not in ("name", "code", "market")},
                         **({"seg": s, "seg_krw": seg_krw} if s else {}), **({"ret": R[code]} if code in R else {})})
        # 사용자 규칙 2026-11-03: 관련 부문 매출 큰 순(sort: seg) — 그 부문이 없는 회사는 뒤에 시가총액 순
        rows.sort(key=lambda x: (-(x.get("seg_krw") or 0), -(x.get("cap_krw") or 0)) if g.get("sort") == "seg" else -(x.get("cap_krw") or 0))
        groups.append({"name": g["name"], "holdings": [str(h) for h in g.get("holdings", [])], "rows": rows,
                       **{k: g[k] for k in ("main", "sort", "why") if k in g}})
        REPORT.success(f"피어 그룹 {g['name']}")
    return {"updated_at": now_kst().strftime("%Y-%m-%d %H:%M"), "fx": {k: round(v, 4) for k, v in fx.items()},
            "groups": groups}


def _test():
    idx = pd.to_datetime(["2025-12-30", "2026-11-01", "2026-11-30", "2026-12-08", "2026-12-09"])
    r = rets(pd.Series([100, 110, 120, 125, 150], index=idx))
    assert r == {"d1": 20.0, "m1": 36.4, "ytd": 50.0}, r  # 1M = 11/1 (12/9 − 30일 = 11/9 이전 마지막) · YTD = 25년 마지막 종가
    w = {2024: {"eps": 50, "sales": 80, "op": 8}, 2025: {"eps": 100, "sales": 100, "op": 10}, 2026: {"eps": -5, "sales": 120, "op": 9, "estimate": True}, 2027: {"eps": 200, "sales": 150, "op": 0, "estimate": True}}
    y = years_kr(w, 1000, 2026)
    assert y == {"per_y": {"2025": 10.0, "2027": 5.0}, "sg": {"2025": 25.0, "2026": 20.0, "2027": 25.0}, "og": {"2025": 25.0, "2026": -10.0, "2027": -100.0},
                 "loss": ["2026"], "act": {"fy": "2025-12", "per": 10.0}}, y
    assert act("2025-12", -8325, 435000) == {"fy": "2025-12", "loss": True}  # 삼성SDI 25년
    import types
    E = pd.DataFrame({"avg": [4.0, 5.0], "yearAgoEps": [2.0, 4.0], "growth": [1.0, 0.25], "currency": ["CNY", "CNY"]}, index=["0y", "+1y"])
    b = years_yf(types.SimpleNamespace(earnings_estimate=E, revenue_estimate=None), {"lastFiscalYearEnd": datetime(2026, 1, 2).timestamp()}, 48, "HKD", {"CNY": 200, "HKD": 100})
    assert b["per_y"] == {"2025": 12.0, "2026": 6.0, "2027": 4.8} and b["act"] == {"fy": "2025-12", "per": 12.0}, b  # 위안 EPS → 홍콩달러 · 1월 2일 결산 = 앞 해
    print("ok")


if __name__ == "__main__":  # python collector/peers.py --test
    _test()
