"""📊 섹터별 대표 ETF (📡 신호 탭 맨 위 '📊 ETF' 단추) → site/data/sector_etf.json.
현재가·등락률·시가총액(억원)·거래대금 = 네이버 ETF 목록 한 번 · 일봉 = 네이버 차트 데이터 (board.kr_ohlcv) · 안에 든 종목 비중·운용 정보 = 네이버 ETF 분석.
업종마다 고르는 ETF (사용자 12/5 "업종에서 시가총액이 가장 큰 ETF 우선, 거래대금도 높으면 좋음 — 일주일마다 스크리닝"):
  국내 업종/테마 ETF(네이버 etfTabCode 2) 중 업종 말이 든 것의 시가총액 1등 · 7일마다 다시 고름 · 거래대금 1등이 다르면 a2 로 같이 적음.
  python collector/sector_etf.py [--test]"""
import re
import sys
from datetime import date

from common import DATA, REPORT, now_kst, read_json, write_json

FIX = [("시장 지수", "069500", "KODEX 200"), ("시장 지수", "229200", "KODEX 코스닥150")]  # 지수 두 개는 늘 맨 앞
# (업종 이름, 이름에 든 말, 빼는 말) — 위에서부터 고르고, 이미 뽑힌 ETF 는 다음 업종에서 건너뜀 (태양광·신재생처럼 겹칠 때)
SEC = [("반도체", r"반도체", r"소부장|장비|소재"), ("반도체 소부장", r"소부장|반도체장비|반도체소재", ""),
       ("바이오·헬스케어", r"바이오|헬스케어|제약", ""), ("2차전지", r"2차전지|이차전지|배터리", ""), ("자동차", r"자동차|모빌리티", ""),
       ("전력설비", r"전력|그리드", ""), ("원자력", r"원자력|원전", ""), ("로봇", r"로봇|휴머노이드", ""), ("화장품", r"화장품|뷰티", ""),
       ("조선", r"조선", ""), ("방산", r"방산|방위", ""), ("우주항공", r"우주|항공", r"방산"), ("태양광·ESS", r"태양광|ESS", r"배터리|2차전지|전고체"),
       ("신재생", r"신재생|친환경|수소", ""), ("여행·레저", r"여행|레저|면세", ""), ("K팝·엔터", r"KPOP|K-POP|엔터|미디어|콘텐츠|컨텐츠", ""),
       ("소프트웨어", r"소프트웨어", ""), ("광통신·위성", r"광통신|위성|통신", ""), ("건설", r"건설", ""), ("은행", r"은행", ""), ("증권", r"증권", "")]
BAD = re.compile(r"레버리지|인버스|2X|3X|선물|커버드|위클리|타겟|프리미엄|채권|혼합|미국|글로벌|차이나|중국|일본|인도|베트남|유럽|대만|합성|월배당")
# 고르기가 안 될 때 쓰는 목록 (11/13 블로그 23개 · 12/3 손으로 확인한 업종 1등)
FALL = FIX + [("반도체", "396500", "TIGER 반도체TOP10"), ("반도체 소부장", "455850", "SOL AI반도체소부장"), ("바이오·헬스케어", "462900", "KoAct 바이오헬스케어액티브"),
              ("2차전지", "305720", "KODEX 2차전지산업"), ("자동차", "091180", "KODEX 자동차"), ("전력설비", "487240", "KODEX AI전력핵심설비"),
              ("원자력", "0091P0", "TIGER 코리아원자력"), ("로봇", "0148J0", "TIGER 코리아휴머노이드로봇산업"), ("화장품", "228790", "TIGER 화장품"),
              ("조선", "466920", "SOL 조선TOP3플러스"), ("방산", "449450", "PLUS K방산"), ("우주항공", "421320", "PLUS 우주항공"),
              ("태양광·ESS", "457990", "PLUS 태양광&ESS"), ("신재생", "385510", "KODEX 신재생에너지액티브"), ("여행·레저", "228800", "TIGER 여행레저"),
              ("K팝·엔터", "475050", "ACE KPOP포커스"), ("소프트웨어", "157490", "TIGER 소프트웨어"), ("광통신·위성", "0219B0", "KoAct 광통신&위성네트워크액티브"),
              ("건설", "117700", "KODEX 건설"), ("은행", "466940", "TIGER 은행고배당플러스TOP10"), ("증권", "102970", "KODEX 증권")]


def screen(items):
    """네이버 ETF 목록 → [{sec, c, n, a2}] (업종마다 시가총액 1등, 거래대금 1등이 다르면 a2 = [코드, 이름, 억원])."""
    dom = [x for x in items if str(x.get("etfTabCode")) == "2" and not BAD.search(x.get("itemname", "")) and x.get("marketSum")]
    out, used = [{"sec": s, "c": c, "n": nm, "a2": None} for s, c, nm in FIX], {c for _, c, _ in FIX}
    for sec, inc, exc in SEC:
        cand = [x for x in dom if x["itemcode"] not in used and re.search(inc, x["itemname"]) and not (exc and re.search(exc, x["itemname"]))]
        if not cand:
            continue
        top = max(cand, key=lambda x: x["marketSum"])
        liq = max(cand, key=lambda x: x.get("amonut") or 0)
        used.add(top["itemcode"])
        out.append({"sec": sec, "c": top["itemcode"], "n": top["itemname"],
                    "a2": [liq["itemcode"], liq["itemname"], round((liq.get("amonut") or 0) / 100)] if liq["itemcode"] != top["itemcode"] else None})
    return out


def row(code, name, df, cap=None, amt=None):
    """일봉 → 화면 한 줄 (등락률 = 전일 종가 대비). 흐름: m20 = 20일선 · w20 = 20주선 (금요일 종가, 이번 주 포함) · m200 = 200일선 (12/5 100일선 → 200일선) — 봉이 모자라면 None.
    amt = 거래대금(억원)."""
    t, y, c = df.iloc[-1], df.iloc[-2], df["Close"]
    w = c.resample("W-FRI").last().dropna()
    ma = lambda s, k: round(float(s.iloc[-k:].mean()), 2) if len(s) >= k else None  # noqa: E731
    return {"c": code, "n": name, "d": f"{df.index[-1]:%Y-%m-%d}", "p": float(t["Close"]), "o": float(t["Open"]), "h": float(t["High"]),
            "l": float(t["Low"]), "pc": float(y["Close"]), "r": round((t["Close"] / y["Close"] - 1) * 100, 2), "cap": cap, "amt": amt,
            "m20": ma(c, 20), "w20": ma(w, 20), "m200": ma(c, 200)}


def _pct(s):
    try:
        return float(str(s).replace("%", "").replace(",", ""))
    except ValueError:
        return None


def analysis(j):
    """네이버 ETF 분석 → 화면 칸 (안에 든 종목 10개 비중이 가장 중요 · 사용자 12/5 '도넛 모양으로')."""
    pf = lambda L: {x["periodTypeCode"]: x.get("value") for x in L or []}  # noqa: E731
    fl = j.get("cumulativeNetInflowList") or {}
    return {"top": [[x.get("itemName"), x.get("itemCode"), _pct(x.get("etfWeight"))] for x in j.get("etfTop10MajorConstituentAssets") or []],
            "idx": j.get("etfBaseIndex"), "iss": j.get("issuerName"), "lst": j.get("listedDate"), "fee": j.get("totalFee"),
            "dev": None if j.get("deviationRate") is None else (-1 if j.get("deviationSign") == "-" else 1) * j["deviationRate"],
            "te": j.get("chaseErrorRate"), "nav": j.get("nav"), "aum": j.get("totalNav"), "ret": pf(j.get("returnPerformanceList")),
            "rd": j.get("returnPerformanceReferenceDate"), "div": (j.get("dividend") or {}).get("dividendYieldTtm"),
            "flow": {k.replace("cumulativeNetInflow", ""): v for k, v in fl.items() if k != "referenceDate"}, "fd": fl.get("referenceDate"),
            "secw": [[x["detailTypeCode"], x["weight"]] for x in j.get("sectorPortfolioList") or [] if x.get("weight")],
            "sum": re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", j.get("etfSummary") or "")).strip()[:500]}


def collect():
    from board import HTTP, kr_ohlcv
    prev = read_json(DATA / "sector_etf.json") or {}
    caps, amts, items = {}, {}, []
    try:  # 시가총액(억원)·거래대금은 네이버 ETF 목록에만 있음 — 못 받아도 가격·일봉은 그대로
        items = HTTP.get("https://finance.naver.com/api/sise/etfItemList.nhn", params={"etfType": 0}, timeout=20,
                         headers={"Referer": "https://finance.naver.com/sise/etf.naver"}).json()["result"]["etfItemList"]
        caps = {x["itemcode"]: x.get("marketSum") for x in items}
        amts = {x["itemcode"]: round(x["amonut"] / 100) for x in items if x.get("amonut") is not None}  # 네이버 칸 이름이 'amonut' (백만원) → 억원
    except Exception as e:  # noqa: BLE001
        REPORT.block("📊 섹터별 대표 ETF 시가총액", str(e)[:60])
    pick, pick_d = prev.get("pick"), prev.get("pick_d") or ""
    old = not pick or not pick_d or (now_kst().date() - date.fromisoformat(pick_d)).days >= 7
    if old and items:  # 일주일마다 업종 1등 다시 고르기
        new = screen(items)
        if len(new) >= len(FIX) + 15:
            pick, pick_d = new, now_kst().strftime("%Y-%m-%d")
        else:
            REPORT.block("📊 섹터별 대표 ETF 고르기", f"업종 {len(new) - len(FIX)}개만 찾음 — 지난 목록 그대로")
    pick = pick or [{"sec": s, "c": c, "n": nm, "a2": None} for s, c, nm in FALL]
    hold0 = {r["c"]: r.get("hold") for r in prev.get("rows") or [] if r.get("hold")}
    rows = []
    for p in pick:
        try:
            df = kr_ohlcv(p["c"], years=1.25)  # 약 300거래일 — 200일선·20주선까지
            if len(df) < 2:
                raise RuntimeError("일봉 2개 미만")
            r = row(p["c"], p["n"], df, caps.get(p["c"]), amts.get(p["c"]))
        except Exception as e:  # noqa: BLE001 - 한 ETF 가 안 돼도 나머지는
            REPORT.block("📊 섹터별 대표 ETF", f"{p['n']}: {str(e)[:50]}")
            continue
        try:
            r["hold"] = analysis(HTTP.get(f"https://m.stock.naver.com/api/stock/{p['c']}/etfAnalysis", timeout=20).json())
        except Exception as e:  # noqa: BLE001 - 못 받으면 지난번 비중 그대로
            r["hold"] = hold0.get(p["c"])
            REPORT.block("📊 ETF 안에 든 종목", f"{p['n']}: {str(e)[:50]}")
        rows.append({**r, "sec": p["sec"], "a2": p.get("a2")})
    if not rows:
        raise RuntimeError("ETF 가격을 하나도 못 받음")
    write_json(DATA / "sector_etf.json", {"updated_at": now_kst().strftime("%Y-%m-%d %H:%M"), "pick_d": pick_d, "pick": pick, "rows": rows})
    print(f"📊 섹터별 대표 ETF {len(rows)}/{len(pick)}개 · {rows[0]['d']} · 고른 날 {pick_d}")


if __name__ == "__main__":
    if sys.argv[1:] == ["--test"]:
        import pandas as pd
        df = pd.DataFrame({"Open": [100, 101], "High": [102, 106], "Low": [99, 100], "Close": [100, 104.5]}, index=pd.to_datetime(["2026-11-12", "2026-11-13"]))
        r = row("069500", "KODEX 200", df, 217159)
        assert (r["r"], r["pc"], r["o"], r["d"], r["cap"]) == (4.5, 100.0, 101.0, "2026-11-13", 217159), r
        assert (r["m20"], r["w20"], r["m200"], r["amt"]) == (None, None, None, None), r  # 봉이 모자라면 비움
        ix = pd.bdate_range("2025-06-02", periods=220)  # 100 → 319 로 하루 1씩 오름: 20일선 = 마지막 20일 평균 · 20주선 = 금요일 종가 20개 평균
        r = row("x", "x", pd.DataFrame({"Open": 1.0, "High": 1.0, "Low": 1.0, "Close": [100.0 + i for i in range(220)]}, index=ix), 1, 5)
        wk = pd.Series([100.0 + i for i in range(220)], index=ix).resample("W-FRI").last()
        assert (r["m20"], r["m200"], r["w20"], r["amt"]) == (309.5, 219.5, round(float(wk.iloc[-20:].mean()), 2), 5) and r["p"] > r["m20"] > r["w20"], r
        it = [{"itemcode": "069500", "itemname": "KODEX 200", "etfTabCode": 1, "marketSum": 9e5},
              {"itemcode": "a", "itemname": "TIGER 반도체TOP10", "etfTabCode": 2, "marketSum": 500, "amonut": 1000},
              {"itemcode": "b", "itemname": "KODEX 반도체", "etfTabCode": 2, "marketSum": 300, "amonut": 90000},
              {"itemcode": "c", "itemname": "KODEX 반도체레버리지", "etfTabCode": 2, "marketSum": 9000, "amonut": 9e6},
              {"itemcode": "d", "itemname": "SOL 반도체소부장", "etfTabCode": 2, "marketSum": 100}]
        s = {x["sec"]: x for x in screen(it)}
        assert s["반도체"]["c"] == "a" and s["반도체"]["a2"] == ["b", "KODEX 반도체", 900] and s["반도체 소부장"]["c"] == "d", s  # 레버리지 빼고 · 거래대금 1등 따로
        h = analysis({"etfTop10MajorConstituentAssets": [{"itemName": "SK하이닉스", "itemCode": "000660", "etfWeight": "26.86%"}],
                      "deviationSign": "-", "deviationRate": 0.09, "cumulativeNetInflowList": {"referenceDate": "2026.12.03", "cumulativeNetInflow1w": "-197억"}})
        assert h["top"] == [["SK하이닉스", "000660", 26.86]] and h["dev"] == -0.09 and h["flow"] == {"1w": "-197억"}, h
        assert len({c for _, c, _ in FALL}) == len(FALL) == 23
        print("ok")
    else:
        collect()
