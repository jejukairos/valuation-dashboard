"""🇹🇼 대만 기업 월매출 판 (📦 수출입 탭) → site/data/tw_rev.json.
사용자 12/6 (대만 20종목 월매출 표 그림): "해외 기업 팔로우할 때 이렇게 따라 하자 · 월매출 말고도 26E 매출(원화 환산)·영업이익, 주가 추이 12·24개월 · 일단 대만 기업부터".
  월매출 = FinMind 공개 자료 (대만 거래소 공시 월매출, 매달 10일까지 공시) · 올해·내년 예상 매출·순이익(= 예상 EPS × 주식 수)·영업이익률·주가 = 야후
  shortcut: 영업이익 예상치는 무료 자료에 없어 순이익 예상 + 최근 12개월 영업이익률로 대신 — 영업이익 컨센서스 출처가 생기면 op 칸 추가
  python collector/tw_rev.py [--test]"""
import sys
from collections import Counter
from datetime import datetime, timezone

from common import DATA, HTTP, REPORT, now_kst, read_json, write_json

# (코드, 이름, 묶음) — 사용자 그림 그대로. 종목을 더하려면 여기 한 줄
TW = [("2408", "Nanya (난야)", "디램"), ("6672", "Ventec", "CCL"), ("2344", "Winbond (윈본드)", "디램"), ("8271", "Apacer", "메모리 모듈"),
      ("5274", "Aspeed", "서버수요"), ("6213", "ITEQ", "CCL"), ("2451", "Transcend", "반도체 유통"), ("8046", "Nanya PCB", "CSP 기판 수요"),
      ("3189", "Kinsus", "Substrate"), ("2317", "Hon Hai (폭스콘)", "아이폰 외주"), ("6548", "CWTC", "Lead Frame"), ("4919", "Nuvoton", "서버"),
      ("4958", "Zhen Ding", "FPCB"), ("2313", "Compeq", "애플향 HDI 기판 + 저궤도 위성향 PCB"), ("2303", "UMC", "8인치 파운드리"),
      ("1477", "Makalot", "대만 의류 ODM"), ("3008", "Largan", "아이폰 카메라 렌즈"), ("2354", "Foxconn Technology (鴻準)", "아이폰 외주"),
      ("3211", "Dynapack", "EV 패키징"), ("6121", "Simplo", "EV 패키징"),
      ("2330", "TSMC", "파운드리 (AI 칩)")]  # 사용자 12/11 TSMC 11월 매출 그림 "실적이야"
r_ = lambda v, d=1: None if v is None or v != v else round(float(v), d)  # noqa: E731


def stats(m):
    """{(해, 달): 매출} → 최신 달 숫자 (그림의 칸: YoY · MoM · 3개월 YoY · 연초누계 YoY · 역대 최고 · 24개월 선)."""
    y, mo = max(m)
    back = lambda k: divmod(y * 12 + mo - 1 - k, 12)  # noqa: E731 - k 달 전 (해, 달-1)
    at = lambda k: m.get((back(k)[0], back(k)[1] + 1))  # noqa: E731
    g = lambda a, b: r_((a / b - 1) * 100) if a and b else None  # noqa: E731
    s3 = lambda k: sum(at(k + i) for i in range(3)) if all(at(k + i) for i in range(3)) else None  # noqa: E731
    ytd = lambda yy: sum(m[(yy, i)] for i in range(1, mo + 1)) if all((yy, i) in m for i in range(1, mo + 1)) else None  # noqa: E731
    return {"ym": f"{y}-{mo:02d}", "rev": m[(y, mo)], "yoy": g(at(0), at(12)), "mom": g(at(0), at(1)), "y3": g(s3(0), s3(12)), "ytd": g(ytd(y), ytd(y - 1)),
            "hi": len(m) >= 24 and m[(y, mo)] >= max(m.values()), "s": [at(k) for k in range(23, -1, -1)]}


def month_rev(code):
    j = HTTP.get("https://api.finmindtrade.com/api/v4/data", params={"dataset": "TaiwanStockMonthRevenue", "data_id": code, "start_date": "2015-01-01"}, timeout=30).json()
    m = {(x["revenue_year"], x["revenue_month"]): x["revenue"] for x in j.get("data") or [] if x.get("revenue")}
    if not m:
        raise RuntimeError(j.get("msg") or "월매출 없음")
    return m


def yahoo(tk):
    """야후 → 올해·내년 예상 매출·순이익 (대만달러) · 영업이익률 · 올해가 몇 년인지 (지난 결산 해 + 1)."""
    i = tk.info or {}
    fy = datetime.fromtimestamp(i["lastFiscalYearEnd"], timezone.utc).year + 1 if i.get("lastFiscalYearEnd") else None
    rv, ee, sh = tk.revenue_estimate, tk.earnings_estimate, i.get("sharesOutstanding")
    pick = lambda df, k: float(df.loc[k, "avg"]) if df is not None and k in df.index and df.loc[k, "avg"] == df.loc[k, "avg"] and df.loc[k, "avg"] else None  # noqa: E731 - 0 = 예상치 없음
    ni = [pick(ee, k) * sh if sh and pick(ee, k) is not None else None for k in ("0y", "+1y")]
    return {"fy": fy, "re": [pick(rv, "0y"), pick(rv, "+1y")], "ni": ni, "opm": r_((i.get("operatingMargins") or float("nan")) * 100), "cap": i.get("marketCap")}


def collect():
    import yfinance as yf
    from board import us_ohlcv
    old = {r["c"]: r for r in (read_json(DATA / "tw_rev.json") or {}).get("rows") or []}
    px = us_ohlcv([c + ".TW" for c, _, _ in TW] + ["TWDKRW=X"], period="2y", adj=False, least=2)
    px.update(us_ohlcv([c + ".TWO" for c, _, _ in TW if c + ".TW" not in px], period="2y", adj=False, least=2))  # 장외(TPEx) 종목
    fx = r_(px["TWDKRW=X"]["Close"].iloc[-1], 2) if "TWDKRW=X" in px else (read_json(DATA / "tw_rev.json") or {}).get("fx")
    rows = []
    for code, name, grp in TW:
        r = {**(old.get(code) or {}), "c": code, "n": name, "g": grp}
        try:
            r.update(stats(month_rev(code)))
        except Exception as e:  # noqa: BLE001 - 못 받으면 지난번 그대로
            REPORT.block("🇹🇼 대만 월매출", f"{name}: {str(e)[:50]}")
        t = next((code + s for s in (".TW", ".TWO") if code + s in px), None)
        if t:
            c = px[t]["Close"]
            r.update({"p": r_(c.iloc[-1], 2), "pd": f"{c.index[-1]:%Y-%m-%d}", "r12": r_((c.iloc[-1] / c.iloc[-min(len(c), 253)] - 1) * 100) if len(c) > 200 else None,
                      "r24": r_((c.iloc[-1] / c.iloc[0] - 1) * 100) if len(c) > 400 else None, "px": [r_(v, 2) for v in c.iloc[::-5].iloc[::-1]]})  # 5거래일마다 한 점 (끝 = 최신)
            try:
                r.update(yahoo(yf.Ticker(t)))
            except Exception as e:  # noqa: BLE001
                REPORT.block("🇹🇼 대만 예상 실적", f"{name}: {str(e)[:50]}")
        if r.get("rev"):
            rows.append(r)
    if not rows:
        raise RuntimeError("대만 월매출을 하나도 못 받음")
    fy = Counter(r["fy"] for r in rows if r.get("fy")).most_common(1)
    write_json(DATA / "tw_rev.json", {"updated_at": now_kst().strftime("%Y-%m-%d %H:%M"), "ym": max(r["ym"] for r in rows), "fx": fx, "fy": fy[0][0] if fy else None, "rows": rows})
    print(f"🇹🇼 대만 월매출 {len(rows)}/{len(TW)}개 · 최신 {max(r['ym'] for r in rows)} · 1대만달러 = {fx}원")


if __name__ == "__main__":
    if sys.argv[1:] == ["--test"]:
        m = {(2024 + i // 12, i % 12 + 1): 100.0 + i for i in range(35)}  # 24년 1월 100 → 26년 11월 134, 한 달에 1씩
        s = stats(m)
        assert (s["ym"], s["rev"], s["hi"], len(s["s"]), s["s"][-1], s["s"][0]) == ("2026-11", 134.0, True, 24, 134.0, 111.0), s
        assert (s["yoy"], s["mom"]) == (round((134 / 122 - 1) * 100, 1), round((134 / 133 - 1) * 100, 1)), s
        assert s["y3"] == round(((134 + 133 + 132) / (122 + 121 + 120) - 1) * 100, 1) and s["ytd"] == round((sum(range(124, 135)) / sum(range(112, 123)) - 1) * 100, 1), s
        m[(2026, 12)] = 50.0
        assert stats(m)["hi"] is False and stats({(2026, 1): 5.0})["yoy"] is None
        assert len({c for c, _, _ in TW}) == len(TW) == 21
        print("ok")
    else:
        collect()
