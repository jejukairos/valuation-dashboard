"""미국 종목: 야후(yfinance) 가격·추정 EPS, SEC EDGAR 10년 EPS(연락처가 있을 때), Finviz 교차확인."""
import os
import re
from datetime import date
from functools import lru_cache

import pandas as pd

from common import CACHE, HTTP, REPORT, load_yaml, now_kst, num, read_json, write_json


def _label(end):
    """회계연도 끝 날짜 → 화면용 연도. 1~3월 결산(엔비디아 등)은 사실상 전년도 실적이라 한 해 앞당긴다."""
    end = pd.Timestamp(end)
    return end.year if end.month >= 4 else end.year - 1


def _ticker(t):
    import yfinance as yf
    return yf.Ticker(t)


@lru_cache(None)
def rate(a, b):
    """a 나라 돈 1 = b 나라 돈 얼마. shortcut: 지난 분기·지난해도 지금 환율 하나로 (증가율은 그 나라 돈 기준과 같음) — 옛 금액까지 정확해야 하면 분기 평균 환율로."""
    return 1.0 if not a or not b or a == b else float(_ticker(f"{a}{b}=X").fast_info["last_price"])


_info = lru_cache(None)(lambda t: _ticker(t).info)


def fin_usd(t):
    """재무제표·매출 예상 돈 → 달러 (ASML·스포티파이 = 유로, 도쿄일렉트론 = 엔). 한국은 원화 그대로 (화면이 원화로 씀)."""
    return 1.0 if t.endswith((".KS", ".KQ")) else rate(_info(t).get("financialCurrency"), "USD")


def fin_px(t):
    """주당 이익(재무제표 돈) → 주가 돈."""
    return rate(_info(t).get("financialCurrency"), _info(t).get("currency"))


@lru_cache(None)
def earn_dates(t):
    """[(발표일, 발표 EPS, 예상 EPS)] 옛날 → 최근, 주가 돈 (야후 실적발표 표, 2000년대 초부터)."""
    ed = _ticker(t).get_earnings_dates(limit=70)
    f = lambda v: None if v != v else float(v) * fin_px(t)  # noqa: E731 (NaN → None)
    return [] if ed is None or ed.empty else [(d.strftime("%Y-%m-%d"), f(r["Reported EPS"]), f(r["EPS Estimate"])) for d, r in ed.sort_index().iterrows()]


def fy_eps(rep, last_end, y_min):
    """{회계연도 끝: 네 분기 발표 EPS 합}. 회계연도가 끝난 뒤 첫 발표 = 4분기, 그 앞 세 번 = 1~3분기. 넉 번이 60~130일 간격으로 이어질 때만 (빠지거나 겹친 분기가 있는 해는 뺌)."""
    R, out, end = [(pd.Timestamp(d), a) for d, a, _ in rep if a is not None], {}, pd.Timestamp(last_end)
    while end.year >= y_min:
        i = next((k for k, (d, _) in enumerate(R) if d > end), None)
        q = R[max(0, i - 3):i + 1] if i is not None else []
        if len(q) == 4 and (q[3][0] - end).days <= 100 and all(60 <= (b[0] - a[0]).days <= 130 for a, b in zip(q, q[1:])):
            out[end] = sum(a for _, a in q)
        end -= pd.DateOffset(years=1)
    return out


def price_history(t, div=False):
    # div: 배당 방식 종목(리츠 등)은 배당만큼 깎지 않은 주가 (배당으로 깎은 주가로 재면 과거 배당수익률이 부풀어요). 액면분할은 둘 다 반영
    h = _ticker(t).history(period="max", auto_adjust=not div)["Close"]
    if h.empty:  # 막 상장한 종목은 야후가 period=max 를 거부 (앤트로픽 11/20: '1d, 5d' 만) → 시작 날짜로 다시
        h = _ticker(t).history(start="2000-01-01", auto_adjust=not div)["Close"]
    if h.empty:
        raise RuntimeError("야후 가격 데이터 없음")
    h.index = h.index.tz_localize(None)
    return h.dropna()  # 도쿄는 장이 열리기 전 오늘 칸이 빈 채로 옴


def rev_next(t):
    """시가총액·다음 회계연도 예상 매출·애널리스트 수 (야후) — 적자 회사 PSR 적정주가용 (앤트로픽 11/20)."""
    k = _ticker(t)
    r = k.revenue_estimate
    return k.info.get("marketCap"), float(r.loc["+1y", "avg"]), int(r.loc["+1y", "numberOfAnalysts"] or 0)


def now_info(t):
    i = _ticker(t).info
    price = i.get("currentPrice") or i.get("regularMarketPrice")
    if not price:
        raise RuntimeError("야후 현재가 없음")
    return {"name": i.get("shortName"), "price": float(price), "market_cap": i.get("marketCap") and round(i["marketCap"] * rate(i.get("currency"), "USD")),  # 늘 달러 (도쿄 상장은 엔으로 옴)
            "currency": i.get("currency", "USD"), "fwd_eps": i.get("forwardEps"), "eps": i.get("trailingEps"),
            "last_fy_end": i.get("lastFiscalYearEnd"), "div_yield": i.get("dividendYield"), "div_rate": i.get("dividendRate")}


def _splits(t):
    s = _ticker(t).splits
    return [(d.tz_localize(None), float(r)) for d, r in s.items() if r and r != 1] if s is not None else []


def sec_eps(t):
    """SEC EDGAR 10-K 의 희석 EPS. SEC 는 요청자 연락처(SEC_CONTACT)를 요구한다."""
    contact = os.environ.get("SEC_CONTACT")
    if not contact:
        raise RuntimeError("SEC 연락처(SEC_CONTACT)가 없어 SEC 생략")
    import time

    import requests
    ua = {"User-Agent": f"personal-valuation-dashboard {contact}", "Accept-Encoding": "gzip, deflate"}

    def get(url):  # SEC 는 브라우저 흉내 없이 연락처만 담은 요청을 원한다 (초당 10회 이하)
        time.sleep(0.3)
        r = requests.get(url, headers=ua, timeout=40)
        if r.status_code != 200:
            raise RuntimeError(f"SEC 접속 실패 (HTTP {r.status_code})")
        return r.json()

    m = get("https://www.sec.gov/files/company_tickers.json")
    cik = next((v["cik_str"] for v in m.values() if v["ticker"].upper() == t.upper()), None)
    if not cik:
        raise RuntimeError("SEC CIK 없음")
    facts = get(f"https://data.sec.gov/api/xbrl/companyfacts/CIK{int(cik):010d}.json")
    gaap = facts.get("facts", {}).get("us-gaap", {})
    rows = (gaap.get("EarningsPerShareDiluted") or gaap.get("EarningsPerShareBasic") or {}).get("units", {}).get("USD/shares", [])
    best = {}
    for r in rows:
        if r.get("form") not in ("10-K", "10-K/A") or not r.get("start") or not r.get("end"):
            continue
        days = (pd.Timestamp(r["end"]) - pd.Timestamp(r["start"])).days
        if not 350 <= days <= 380:
            continue
        e = r["end"]
        if e not in best or r["filed"] > best[e]["filed"]:
            best[e] = r
    splits = _splits(t)
    out = {}
    for e, r in best.items():
        v = float(r["val"])
        filed = pd.Timestamp(r["filed"])
        for sd, ratio in splits:  # 분할 전에 제출된 값은 분할 비율만큼 나눈다
            if filed < sd and pd.Timestamp(e) < sd:
                v /= ratio
        out[e] = v
    return out


def history(t):
    """{화면 연도: {eps, estimate, src, avail, fy_end}}"""
    tk = _ticker(t)
    hist = {}
    eps = {}
    # 1) 지난 실적: SEC 10-K (서버에서는 SEC 가 막아서, 한 번 받아 둔 파일을 쓴다)
    try:
        eps = {e: (v, "SEC EDGAR (10-K)") for e, v in sec_eps(t).items()}
    except Exception:  # noqa: BLE001
        saved = (read_json(CACHE / "us_eps_sec.json", {}) or {}).get(t.upper(), {})
        splits = _splits(t)
        for e, r in saved.items():
            v = float(r["val"])
            for sd, ratio in splits:  # 분할 전에 제출된 값은 분할 비율만큼 나눈다
                if pd.Timestamp(r["filed"]) < sd and pd.Timestamp(e) < sd:
                    v /= ratio
            eps[e] = (v, "SEC EDGAR (10-K, 저장본)")
    info = tk.info
    fx = fin_px(t)  # 스포티파이·ASML 처럼 실적은 유로·주가는 달러면 야후 EPS 를 주가 돈으로 (사용자 12/8 관심 추가)
    last_end = pd.Timestamp(info.get("lastFiscalYearEnd"), unit="s") if info.get("lastFiscalYearEnd") else None

    def from_annual():
        from global_pe import annual_eps
        a, act = annual_eps(tk, info)
        return {e: a[e] for e in act}

    # 2) 지난 실적: 야후가 12/2 무렵 손익계산서에서 희석 EPS 줄을 빼서 미국 종목 PER 밴드·적정주가가 비었음 (12/24 고침)
    #    → 분기마다 발표한 EPS(예상치와 같은 조정 기준) 넉 번 합, 12년 치 · 빈 해는 정상화 이익으로 만든 연간 EPS
    for src, get in (("야후 발표 EPS (네 분기 합)", lambda: fy_eps(earn_dates(t), last_end, now_kst().year - 12)), ("야후 정상화 이익 EPS", from_annual)):
        try:
            got = get()
        except Exception as e:  # noqa: BLE001 - 한쪽이 막히면 다른 쪽으로
            REPORT.block(src, f"{t}: {str(e)[:60]}")
            continue
        have = {_label(e) for e in eps}
        eps.update({str(e.date()): (v, src + (f" ({info.get('financialCurrency')}→{info.get('currency')} 환산)" if fx != 1 else "")) for e, v in got.items() if _label(e) not in have})
    for e, (v, src) in eps.items():
        y = _label(e)
        hist[y] = {"eps": round(v, 4), "src": src, "estimate": False, "fy_end": e,
                   "avail": (pd.Timestamp(e) + pd.Timedelta(days=75)).strftime("%Y-%m-%d")}
    # 추정치: 0y = 진행 중인 회계연도, +1y = 그다음 해
    est = tk.earnings_estimate
    if est is not None and fx != 1:
        est = est.copy()
        est[["avg", "low", "high"]] *= fx
    if est is not None and last_end is not None:
        for k, add in (("0y", 1), ("+1y", 2)):
            if k in est.index and est.loc[k, "avg"] == est.loc[k, "avg"]:
                e = last_end + pd.DateOffset(years=add)
                y = _label(e)
                if y in hist and not hist[y].get("estimate"):
                    continue
                hist[y] = {"eps": float(est.loc[k, "avg"]), "estimate": True, "fy_end": e.strftime("%Y-%m-%d"),
                           "src": f"야후 컨센서스 ({int(est.loc[k, 'numberOfAnalysts'])}명)",
                           "low": float(est.loc[k, "low"]), "high": float(est.loc[k, "high"]),
                           "srcs": {"야후": float(est.loc[k, "avg"])}}
                if k == "+1y":
                    nxt_y = y
    # 3) 나스닥 컨센서스 (4개 회계연도): 야후에 없는 먼 해(28E~)를 채우고, 겹치는 해는 출처 목록에 더함
    try:
        for e, v, cnt in nasdaq_eps(t):
            y = _label(e)
            if y not in hist:
                hist[y] = {"eps": v, "estimate": True, "fy_end": e.strftime("%Y-%m-%d"), "src": f"나스닥 컨센서스 ({cnt}명)", "srcs": {}}
            if hist[y].get("estimate"):
                hist[y].setdefault("srcs", {})["나스닥"] = v
                hist[y]["nasdaq"] = v  # 교차확인용
    except Exception as e:  # noqa: BLE001
        REPORT.block("나스닥 컨센서스", str(e)[:80])
    # 4) Finviz 'EPS next Y' (내년 추정) 도 출처 목록에
    try:
        fv = finviz_next_eps(t)
        if fv and "nxt_y" in locals() and hist.get(nxt_y, {}).get("estimate"):
            hist[nxt_y].setdefault("srcs", {})["Finviz"] = fv
    except Exception:  # noqa: BLE001
        pass
    # 5) 시킹알파 'Annual EPS Estimate' (무료 화면 — 사용자가 올린 그림·PC 크롬으로 받은 값, somong.yaml my.sa_eps)
    for y, v in sa_eps(t).items():
        if hist.get(y, {}).get("estimate"):
            hist[y].setdefault("srcs", {})["시킹알파"] = v
    # 추정치는 받을 수 있는 출처들의 평균으로 (출처가 하나면 그 값).
    # 단 출처끼리 15% 넘게 다르면 (예: 알파벳 26E 야후 11.9 vs 나스닥 20.6 — 일회성 투자이익 포함 여부 차이) 야후 값
    for y, r in hist.items():
        s = {k: v for k, v in (r.get("srcs") or {}).items() if v is not None}
        if r.get("estimate") and s:
            vals = [v for v in s.values() if v > 0]
            if "야후" in s and len(vals) >= 2 and max(vals) / min(vals) - 1 > 0.15:
                r["eps"], r["src"], r["srcs_note"] = s["야후"], "야후 (출처 간 차이가 커서 야후 값)", "출처 간 15% 넘게 다름"
            else:
                r["eps"] = sum(s.values()) / len(s)
                r["src"] = "추정치 평균: " + " · ".join(s)
    return hist


def sa_eps(t, today=None):
    """시킹알파 'Annual EPS Estimate' (사용자 12/5 "시킹알파도 모든 종목 무료로 27·28년 예상치까지 제공") —
    config/somong.yaml {종목: {my: {sa_eps: {date: '2026-12-05', 'Jan 2027': 9.66, 'Jan 2028': 16.61}}}} → {화면 연도: EPS}.
    45일 지난 값은 안 씀 (오래된 추정치가 평균·크로스체크를 흐리지 않게)."""
    d = ((((load_yaml("somong.yaml") or {}).get(t) or {}).get("my") or {}).get("sa_eps")) or {}
    day = str(d.get("date") or "")
    if not day or (pd.Timestamp(today or now_kst().date()) - pd.Timestamp(day)).days > 45:
        return {}
    return {_label(pd.Timestamp(k) + pd.offsets.MonthEnd(0)): float(v) for k, v in d.items() if k != "date" and v is not None}


def nasdaq_eps(t):
    """나스닥 '연간 EPS 컨센서스' [(회계연도 끝, EPS, 애널리스트 수)] — 무료, 보통 4개 연도."""
    if "." in t:  # 도쿄(8035.T) 등 미국 밖 상장은 나스닥·Finviz·Zacks·TipRanks 에 없음
        return []
    import requests
    r = requests.get(f"https://api.nasdaq.com/api/analyst/{t}/earnings-forecast", timeout=30,
                     headers={"User-Agent": HTTP.s.headers["User-Agent"], "Accept": "application/json",
                              "Origin": "https://www.nasdaq.com", "Referer": "https://www.nasdaq.com/"})
    rows = ((r.json().get("data") or {}).get("yearlyForecast") or {}).get("rows") or []
    out = []
    for x in rows:
        v = num(x.get("consensusEPSForecast"))
        if v is None:
            continue
        end = pd.Timestamp(x["fiscalEnd"]) + pd.offsets.MonthEnd(0)  # 'Jan 2027' → 2027-01-31
        out.append((end, v, x.get("noOfEstimates")))
    return out


_FV = {}  # 같은 종목 Finviz 화면은 한 번만 받음 (EPS next 5Y · EPS next Y · PEG)


def _finviz(t):
    if "." in t:
        return ""
    if t not in _FV:
        _FV[t] = HTTP.get(f"https://finviz.com/quote.ashx?t={t}").text
    return _FV[t]


def finviz_eps_5y(t):
    """Finviz 'EPS next 5Y' (향후 5년 연평균 EPS 성장률 %, 애널리스트 추정)."""
    m = re.search(r"EPS next 5Y.{0,300}?>(-?[\d.]+)%<", _finviz(t), re.S)
    return num(m.group(1)) if m else None


def finviz_peg(t):
    """Finviz 'PEG' (지난 12개월 PER ÷ EPS next 5Y — 사람들이 많이 보는 값, 사용자 11/11)."""
    m = re.search(r">PEG<.{0,300}?>(-?[\d.]+)<", _finviz(t), re.S)
    return num(m.group(1)) if m else None


ZK = read_json(CACHE / "zacks_ltg.json") or {}  # 종목 → [값, 받은 날] — Zacks 가 막힌 날은 30일 안의 이 값 (사용자 12/5 '될 때까지')


def zacks_ltg(t):
    """Zacks 'Growth Estimates' 표의 Next 5 Years (향후 5년 연평균 EPS 성장률 %, 첫 칸 = 종목) → (값, 이름표).
    봇 차단 화면·접속 실패면 30일 안에 받아 둔 값을 'Zacks(12-03 값)' 이름표로 (비교표는 '(' 앞만 봄)."""
    if "." in t:
        return None, "Zacks"
    try:
        txt = HTTP.get(f"https://www.zacks.com/stock/quote/{t}/detailed-earning-estimates").text
        if "_Incapsula_Resource" in txt:  # 200 이지만 봇 차단 화면 (12/5 내 PC·깃허브) — 뚫지 않고 받아 둔 값으로
            raise RuntimeError("Zacks 봇 차단 화면")
        m = re.search(r">\s*Next 5 Years\s*</td>\s*<td[^>]*>\s*(-?[\d.]+)\s*<", txt)
        v = num(m.group(1)) if m else None
        if v is not None:
            ZK[t] = [v, now_kst().strftime("%Y-%m-%d")]
            write_json(CACHE / "zacks_ltg.json", ZK)
        return v, "Zacks"
    except Exception as e:  # noqa: BLE001
        v, d = ZK.get(t) or (None, "")
        if v is None or (now_kst().date() - date.fromisoformat(d)).days > 30:
            raise
        REPORT.block("Zacks", f"Next 5 Years 못 받음 → 받아 둔 값으로 ({str(e)[:50]})")
        return v, f"Zacks({d[5:]} 값)"


def tipranks(t):
    """애널리스트 목표주가: 최저·평균·최고 + 매수·보유·매도 의견 수 + src (어느 곳 숫자인지).
    TipRanks(최근 3개월) 먼저 → 막히면 (12/5 403 차단 화면) 야후 파이낸스 목표주가·이번 달 의견 수."""
    if "." in t:
        return yahoo_targets(t)
    try:
        j = HTTP.get(f"https://www.tipranks.com/api/stocks/getData/?name={t}", headers={"Accept": "application/json"}).json()
        pts = j.get("ptConsensus") or []
        pt = next((p for p in pts if p.get("period") == 3 and p.get("bench") == 0), pts[0] if pts else None)
        cs = j.get("consensuses") or []
        c = next((x for x in cs if x.get("isLatest") and x.get("period") == 3 and x.get("bench") == 0), cs[0] if cs else {})
        if not pt or not pt.get("priceTarget"):
            raise RuntimeError("TipRanks 목표주가 없음")
        return {"low": pt.get("low"), "avg": pt.get("priceTarget"), "high": pt.get("high"),
                "buy": c.get("nB"), "hold": c.get("nH"), "sell": c.get("nS"), "src": "TipRanks · 최근 3개월",
                "n": sum(c.get(k) or 0 for k in ("nB", "nH", "nS")) or None}  # numOfAnalysts 는 사이트 전체 수라 쓰지 않음
    except Exception as e:  # noqa: BLE001
        REPORT.block("TipRanks", f"목표주가 막힘 → 야후 파이낸스 목표주가로 대체 (…{str(e)[-45:]})")
        return yahoo_targets(t)


def yahoo_targets(t):
    """야후 파이낸스 애널리스트 목표주가 (최저·평균·최고) + 이번 달 의견 수 — TipRanks 와 같은 칸 모양."""
    k = _ticker(t)
    pt = k.analyst_price_targets or {}
    if not pt.get("mean"):
        raise RuntimeError("TipRanks·야후 목표주가 둘 다 없음")
    rc = k.recommendations
    c = rc[rc["period"] == "0m"].iloc[0] if rc is not None and len(rc) and (rc["period"] == "0m").any() else {}
    g = lambda *ks: sum(int(c.get(x) or 0) for x in ks)  # noqa: E731
    return {"low": pt.get("low"), "avg": pt.get("mean"), "high": pt.get("high"), "src": "야후 파이낸스 · 이번 달",
            "buy": g("strongBuy", "buy"), "hold": g("hold"), "sell": g("sell", "strongSell"),
            "n": g("strongBuy", "buy", "hold", "sell", "strongSell") or None}


def finviz_next_eps(t):
    """Finviz 의 'EPS next Y'(내년 EPS 추정, 달러)."""
    txt = _finviz(t)
    m = re.search(r"EPS next Y(?:</div>)?</td>\s*<td[^>]*>(?:<[^>]+>)*\s*(-?[\d.]+)\s*<", txt)
    if not m:
        m = re.search(r"EPS next Y.{0,300}?>(-?\d+\.\d+)<", txt, re.S)
    return num(m.group(1)) if m else None


if __name__ == "__main__":  # python us_stock.py --test : Zacks 봇 차단 화면이면 30일 안의 받아 둔 값 (네트워크 없이)
    HTTP.get = lambda *a, **k: type("R", (), {"text": '<script src="/_Incapsula_Resource?x=1"></script>'})
    ZK.clear()
    ZK.update({"AAA": [12.5, now_kst().strftime("%Y-%m-%d")], "OLD": [9.0, "2020-01-01"]})
    assert zacks_ltg("AAA") == (12.5, f"Zacks({now_kst():%m-%d} 값)")
    for bad in ("OLD", "NONE"):  # 30일 넘었거나 받아 둔 값이 없으면 오류 그대로
        try:
            zacks_ltg(bad)
            raise AssertionError(bad)
        except RuntimeError:
            pass
    # 네 분기 합: 9월 결산(어플라이드형 11월 발표) · 분기가 빠진 해(24년)는 뺌
    rep = [(d, v, None) for d, v in (("2023-11-16", 9.0), ("2024-02-15", 1.0), ("2024-05-16", 1.0), ("2024-11-14", 1.0), ("2025-02-13", 2.0), ("2025-05-15", 2.0), ("2025-08-14", 2.5), ("2025-11-13", 2.5))] + [("2026-02-12", None, 3.0)]
    assert {str(k.date()): v for k, v in fy_eps(rep, "2025-10-26", 2023).items()} == {"2025-10-26": 9.0}
    # 시킹알파 연간 EPS (12/5 엔비디아 화면: Jan 2027 = 9.66 → 화면 연도 2026) · 45일 지나면 안 씀
    assert sa_eps("NVDA", "2026-12-06") == {2026: 9.66, 2027: 16.61} and sa_eps("NVDA", "2027-03-01") == {}, sa_eps("NVDA", "2026-12-06")
    print("ok")
