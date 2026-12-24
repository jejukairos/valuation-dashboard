"""점수 체크리스트 (내 엑셀 '점수 체크리스트' 자동화) + 미국 '소몽 적정주가 템플릿'.
숫자로 매길 수 있는 항목은 자동, 나머지(비즈니스 모델 등)는 config/checklist.yaml 에 직접 적은 점수를 쓴다.
항목마다 10점 만점, 총점 = 받은 점수 ÷ (점수가 있는 항목 수 × 10) × 100."""
import re
import statistics

import pandas as pd
import yfinance as yf

from common import load_yaml, now_kst, rnd
from us_stock import fin_usd

MANUAL = load_yaml("checklist.yaml") or {}


def yf_ticker(code, mkt):
    """야후 티커: 미국은 그대로, 한국은 코스피(.KS) → 코스닥(.KQ) 순으로 자료가 있는 쪽."""
    if mkt == "US":
        return code
    for suf in (".KS", ".KQ"):
        try:
            if not yf.Ticker(code + suf).quarterly_balance_sheet.empty:
                return code + suf
        except Exception:  # noqa: BLE001
            pass
    return None


def money(df, tkr):
    """야후 재무제표 → 달러 (한국은 원화 그대로) + 빈 매출 줄 채움. 세율·주식 수·주당 줄은 안 바꿈.
    야후가 12/2 무렵부터 '매출(Total Revenue)' 줄을 안 줌 → 매출원가 + 매출총이익, 없으면 총비용 + 영업이익 (120종목 예전 값과 같음 — 영업수익 줄은 메타·리얼티인컴·서클이 달랐음)."""
    if df is None or df.empty:
        return df
    if "Operating Income" in df.index and ("Total Revenue" not in df.index or df.loc["Total Revenue"].isna().all()):
        g = lambda k: pd.to_numeric(df.loc[k]) if k in df.index else pd.Series(float("nan"), index=df.columns)  # noqa: E731
        rev = (g("Cost Of Revenue") + g("Gross Profit")).fillna(g("Total Expenses") + g("Operating Income")).fillna(g("Operating Revenue"))
        df = pd.concat([df.drop(index="Total Revenue", errors="ignore"), rev.rename("Total Revenue").to_frame().T])
    m = fin_usd(tkr)
    return df if m == 1 else df.apply(lambda r: r if re.search(r"Tax Rate|Share|EPS", r.name) else pd.to_numeric(r) * m, axis=1)


def fin(tkr):
    """연간 재무제표 주요 줄 {키: [최근, 1년 전, 2년 전, …]} + 연도 목록."""
    tk = yf.Ticker(tkr)
    inc, bs, cf = (money(x, tkr) for x in (tk.income_stmt, tk.balance_sheet, tk.cashflow))
    pick = {"rev": (inc, "Total Revenue"), "gp": (inc, "Gross Profit"), "op": (inc, "Operating Income"),
            "ni": (inc, "Net Income"), "sga": (inc, "Selling General And Administration"),
            "rnd": (inc, "Research And Development"), "tax": (inc, "Tax Rate For Calcs"),
            "ca": (bs, "Current Assets"), "cl": (bs, "Current Liabilities"), "inv": (bs, "Inventory"),
            "ar": (bs, "Accounts Receivable"), "debt": (bs, "Total Debt"), "eq": (bs, "Stockholders Equity"),
            "liab": (bs, "Total Liabilities Net Minority Interest"), "cash": (bs, "Cash Cash Equivalents And Short Term Investments"),
            "cfo": (cf, "Operating Cash Flow"), "cfi": (cf, "Investing Cash Flow"), "cff": (cf, "Financing Cash Flow"),
            "fcf": (cf, "Free Cash Flow")}
    out = {"years": [c.year for c in inc.columns], "fy_month": inc.columns[0].month if len(inc.columns) else 12}
    for k, (df, row) in pick.items():
        out[k] = [float(v) if v == v else None for v in df.loc[row].values] if row in df.index else []
    # 최근 연간 손익 (돈의 흐름 연간판): 분기 실적(quarters)과 같은 키
    pl = {}
    for k, row in (("rev", "Total Revenue"), ("cogs", "Cost Of Revenue"), ("gp", "Gross Profit"), ("rnd", "Research And Development"),
                   ("sm", "Selling And Marketing Expense"), ("ga", "General And Administrative Expense"),
                   ("sga", "Selling General And Administration"), ("opex", "Operating Expense"), ("op", "Operating Income")):
        v = inc.loc[row].iloc[0] if row in inc.index and len(inc.columns) else None
        if v is not None and v == v:
            pl[k] = float(v)
    if pl.get("rev") and pl.get("op") is not None:
        out["pl"] = {**pl, "end": str(inc.columns[0].date())}
    out["annual"] = dict(sorted(_by_period(inc, cf).items()))  # 실적 요약 그림 '연간' 보기 (최근 4년)
    return out


def _by_period(inc, cf):
    """손익·현금흐름표 → {기간 끝 날짜: {rev, cogs, gp, rnd, sm, ga, sga, opex, op, tax, ni, fcf, capex}} (분기·연간 같은 모양)."""
    rows = {"rev": (inc, "Total Revenue"), "cogs": (inc, "Cost Of Revenue"), "gp": (inc, "Gross Profit"),
            "rnd": (inc, "Research And Development"), "sm": (inc, "Selling And Marketing Expense"),
            "ga": (inc, "General And Administrative Expense"), "sga": (inc, "Selling General And Administration"),
            "opex": (inc, "Operating Expense"), "op": (inc, "Operating Income"), "tax": (inc, "Tax Provision"), "ni": (inc, "Net Income"),
            "intx": (inc, "Interest Expense"),  # 💸 영업이익 vs 이자비용 그림 (사용자 11/11 코어위브)
            "fcf": (cf, "Free Cash Flow"), "capex": (cf, "Capital Expenditure"),
            "ltdi": (cf, "Long Term Debt Issuance"),  # 🏦 회사채·장기 대출로 새로 빌린 돈
            "dil": (inc, "Diluted Average Shares")}  # 📉 희석 주식 수 (미국만 씀 — 한국은 우선주가 섞여 DART 주식 총수를 씀)
    out = {}
    for col in inc.columns:
        d = {}
        for k, (df, row) in rows.items():
            v = df.loc[row].get(col) if row in df.index and col in df.columns else None
            d[k] = float(v) if v is not None and v == v else None
        if d["rev"] is not None and d["op"] is not None:
            out[str(col.date())] = {k: v for k, v in d.items() if v is not None}
    return out


def eps_rev90(tkr):
    """🌡 기대감 신호: 내년 EPS 예상치(야후 eps_trend '+1y')가 90일 새 몇 % 바뀌었나."""
    r = yf.Ticker(tkr).eps_trend.loc["+1y"]
    return round((float(r["current"]) / float(r["90daysAgo"]) - 1) * 100, 1) if r["90daysAgo"] and r["90daysAgo"] == r["90daysAgo"] else None


def quarters(tkr, saved=None):
    """분기 실적 {분기 끝 날짜: {…}} (원 또는 달러).
    야후는 최근 5~6분기만 주므로 예전에 받아 둔 분기(saved)와 합쳐 1년 전 같은 분기 대비 성장률을 계산할 수 있게 쌓는다."""
    tk = yf.Ticker(tkr)
    out = dict(saved or {})
    for e, d in _by_period(money(tk.quarterly_income_stmt, tkr), money(tk.quarterly_cashflow, tkr)).items():
        out[e] = {**(out.get(e) or {}), **d}
    try:  # 📊 상세 맨 위 '재무상태' 칸 (사용자 11/14 이오테크닉스 그림): 손익이 있는 분기에만 붙임 (분기 목록 = 손익 기준 그대로)
        bs = money(tk.quarterly_balance_sheet, tkr)
        for col in bs.columns:
            e = str(col.date())
            if e in out:
                out[e].update({k: float(v) for k, row in BSQ.items() if row in bs.index and (v := bs.loc[row].get(col)) is not None and v == v})
    except Exception:  # noqa: BLE001 - 재무상태가 없어도 손익은 그대로
        pass
    return dict(sorted(out.items())[-12:])


BSQ = {"cash": "Cash Cash Equivalents And Short Term Investments", "inv": "Inventory", "ar": "Accounts Receivable",
       "ap": "Accounts Payable", "debt": "Total Debt", "lease": "Capital Lease Obligations"}


def _at(f, k, i=0):
    s = f.get(k) or []
    return s[i] if len(s) > i else None


def _div(a, b):
    return a / b if (a is not None and b) else None


def _bucket(v, steps, default):
    """steps = [(기준, 점수), …] 위에서부터 v >= 기준이면 그 점수."""
    if v is None:
        return None
    for th, pt in steps:
        if v >= th:
            return pt
    return default


def _lower_better(v, steps, default):
    if v is None:
        return None
    for th, pt in steps:
        if v <= th:
            return pt
    return default


def checklist(code, c, tbl, f, per5_avg, pbr10_avg, psr):
    """c = 카드(가격·배수), tbl = 비교표 한 줄, f = 연간 재무제표. 반환: 섹션별 항목 목록과 총점."""
    m = MANUAL.get(code) or MANUAL.get(str(code)) or {}
    t = tbl or {}
    f = f or {}
    pct = lambda a, b: _div(a, b) * 100 if _div(a, b) is not None else None  # noqa: E731
    # 비율 지표들
    per_ratio = _div(t.get("per12"), per5_avg)
    pbr_now = (t.get("pbr") or [None, None])[1] or (t.get("pbr") or [None])[0]
    pbr_ratio = _div(pbr_now, pbr10_avg)
    dy = (t.get("dy") or [None])[0]
    net_margin = pct(_at(f, "ni"), _at(f, "rev"))
    sga_now, sga_old = pct(_at(f, "sga"), _at(f, "rev")), pct(_at(f, "sga", 2), _at(f, "rev", 2))
    rnd_r = pct(_at(f, "rnd"), _at(f, "rev"))
    debt_r = pct(_at(f, "liab"), _at(f, "eq"))
    cur_r = pct(_at(f, "ca"), _at(f, "cl"))
    quick_r = pct((_at(f, "ca") or 0) - (_at(f, "inv") or 0), _at(f, "cl")) if _at(f, "ca") is not None else None
    ar_g = _div(_at(f, "ar"), _at(f, "ar", 1))
    rev_g = _div(_at(f, "rev"), _at(f, "rev", 1))
    ar_gap = (ar_g - rev_g) * 100 if (ar_g and rev_g) else None
    cfo_ni = _div(_at(f, "cfo"), _at(f, "ni")) if (_at(f, "ni") or 0) > 0 else None
    fcfs = [v for v in (f.get("fcf") or [])[:3] if v is not None]
    cfo, cfi, cff = _at(f, "cfo"), _at(f, "cfi"), _at(f, "cff")

    def fcf_trend():
        if len(fcfs) < 2:
            return None
        if all(v > 0 for v in fcfs):
            return 10 if fcfs[0] >= fcfs[-1] else 8
        return 5 if fcfs[0] > 0 else 2

    def cf_pattern():
        if None in (cfo, cfi, cff):
            return None, ""
        s = lambda v: "+" if v >= 0 else "−"  # noqa: E731
        pat = f"영업{s(cfo)} 투자{s(cfi)} 재무{s(cff)}"
        if cfo < 0:
            return 2, pat + " (본업에서 현금이 빠져나감)"
        if cfi < 0 and cff < 0:
            return 10, pat + " (번 돈으로 투자하고 빚 갚음·주주환원)"
        if cfi < 0:
            return 7, pat + " (번 돈 + 차입·증자로 투자)"
        return 6, pat + " (투자 회수로 빚 갚음)"

    pat_pt, pat_txt = cf_pattern()
    f1 = lambda v, d=1, u="": "-" if v is None else f"{v:,.{d}f}{u}"  # noqa: E731
    sec = [
        ("비즈니스 모델 (직접 입력)", [
            ("산업에서 1위(또는 1위가 될) 기업인가", m.get("rank"), "직접 입력"),
            ("독점적인 제품·서비스가 있는가", m.get("moat"), "직접 입력"),
            ("향후 몇 년간 매출이 늘 잠재력", m.get("growth"), "직접 입력"),
            ("산업 시장 규모가 커지는가", m.get("market"), "직접 입력"),
            ("경쟁 강도 (치열할수록 낮게)", m.get("competition"), "직접 입력"),
        ]),
        ("가치평가", [
            ("PER: 12MF PER ÷ 5년 평균", _lower_better(per_ratio, [(0.7, 10), (0.85, 8), (1.0, 7), (1.15, 5), (1.3, 3)], 1),
             f"{f1(t.get('per12'))}배 ÷ {f1(per5_avg)}배 = {f1(per_ratio, 2)}"),
            ("PSR: 시가총액 ÷ 올해 예상 매출", _lower_better(psr, [(1, 10), (2, 8), (4, 7), (8, 5), (15, 3)], 1), f"{f1(psr)}배"),
            ("PBR: 올해 PBR ÷ 10년 평균", _lower_better(pbr_ratio, [(0.7, 10), (0.85, 8), (1.0, 7), (1.15, 5), (1.3, 3)], 1),
             f"{f1(pbr_now, 2)}배 ÷ {f1(pbr10_avg, 2)}배 = {f1(pbr_ratio, 2)}"),
            ("PEG (12MF PER ÷ EPS 성장률)", None if c.get("cyclical") else _lower_better(t.get("peg"), [(0.5, 10), (1, 8), (1.5, 6), (2, 4), (3, 2)], 1),
             "이익이 출렁이는 업종이라 제외" if c.get("cyclical") else f1(t.get("peg"), 2)),
            ("배당 수익률 (올해 예상)", _bucket(dy, [(5, 10), (3, 8), (2, 6), (1, 4), (0.01, 2)], 0), f1(dy, 2, "%")),
        ]),
        ("손익계산서", [
            ("매출 성장 (3년 연평균)", _bucket(t.get("sales_cagr"), [(30, 10), (20, 9), (15, 8), (10, 7), (5, 6), (0, 4)], 2), f1(t.get("sales_cagr"), 1, "%")),
            ("순이익 성장 (EPS 3년 연평균)", _bucket(t.get("eps_cagr"), [(30, 10), (20, 9), (15, 8), (10, 7), (5, 6), (0, 4)], 2), f1(t.get("eps_cagr"), 1, "%")),
            ("매출 규모가 동종 업계 대비 좋은가", m.get("sales_scale"), "직접 입력"),
            ("순이익률 (최근 연간)", _bucket(net_margin, [(30, 10), (20, 9), (15, 8), (10, 7), (5, 5), (0.01, 3)], 1), f1(net_margin, 1, "%")),
            ("판관비율 (3년 전보다)", None if sga_now is None or sga_old is None else
             _lower_better(sga_now - sga_old, [(-1, 10), (1, 8), (3, 6)], 4), f"{f1(sga_old)}% → {f1(sga_now)}%"),
            ("R&D 비율 (매출 대비)", _bucket(rnd_r, [(10, 10), (5, 8), (2, 6), (0.01, 5)], None) if rnd_r is not None else m.get("rnd"),
             f1(rnd_r, 1, "%") if rnd_r is not None else "자료 없음 · 직접 입력"),
        ]),
        ("재무상태표", [
            ("부채비율 (부채 ÷ 자본)", _lower_better(debt_r, [(50, 10), (100, 8), (200, 6), (400, 4)], 1), f1(debt_r, 0, "%")),
            ("유동비율 (100% 이상 좋음)", _bucket(cur_r, [(200, 10), (150, 9), (100, 7), (80, 4)], 2), f1(cur_r, 0, "%")),
            ("당좌비율 (재고 뺀 유동비율)", _bucket(quick_r, [(150, 10), (100, 8), (80, 5)], 2), f1(quick_r, 0, "%")),
            ("매출채권 증가율 − 매출 증가율", _lower_better(ar_gap, [(10, 10), (20, 7), (40, 4)], 2),
             f"{f1(ar_gap, 0)}%p (매출보다 채권이 너무 빨리 늘면 주의)"),
        ]),
        ("현금흐름표", [
            ("영업현금흐름 ÷ 순이익", _bucket(cfo_ni, [(1.0, 10), (0.8, 8), (0.5, 5)], 2), f1(cfo_ni, 2, "배")),
            ("잉여현금흐름(FCF) 추이 (3년)", fcf_trend(), " → ".join(f"{v / 1e12:,.1f}조" if abs(v) >= 1e11 else f"{v / 1e8:,.0f}억" for v in reversed(fcfs)) if c.get("currency") != "USD" else
             " → ".join(f"${v / 1e9:,.1f}B" for v in reversed(fcfs))),
            ("현금흐름 구조", pat_pt, pat_txt),
        ]),
    ]
    out, got, mx = [], 0, 0
    for name, items in sec:
        rows = [{"item": a, "pt": p, "why": w} for a, p, w in items]
        s = [r["pt"] for r in rows if r["pt"] is not None]
        got += sum(s)
        mx += 10 * len(s)
        out.append({"name": name, "rows": rows, "got": sum(s), "max": 10 * len(s)})
    return {"sections": out, "total": rnd(got / mx * 100, 1) if mx else None, "got": got, "max": mx,
            "manual": bool(m), "memo": m.get("memo")}


def _split_div(d):
    """야후 배당 내역 → (정기 Series, 특별 [(배당락일, 금액)]). 특별 = 앞뒤 4번 가운데 값의 2.5배 넘는 한 번
    (코스트코 $7·$5·$7·$10·$15 — 정기 1달러 안팎). 앞뒤를 같이 봐서 크게 올린 정기배당(계속 이어짐)은 특별로 안 봐요."""
    import pandas as pd
    t = d.index.tz_localize(None) if getattr(d.index, "tz", None) is not None else pd.DatetimeIndex(d.index)
    vals = [float(v) for v in d.values]
    reg, spc = [], []
    for i, (dt, v) in enumerate(zip(t.normalize(), vals)):
        nb = vals[max(0, i - 4):i] + vals[i + 1:i + 5]
        twin = any(abs(x / v - 1) < 0.2 for x in vals[max(0, i - 1):i] + vals[i + 1:i + 2])  # 바로 앞·뒤가 비슷한 금액 = 올린 정기배당 (엔비디아 0.01 → 0.25 두 번)
        # shortcut: 크게 올린 첫 정기배당이 맨 끝(다음 배당 전)이면 특별로 보임, 다음 배당이 들어오면 저절로 고쳐짐
        (spc if nb and not twin and v > statistics.median(nb) * 2.5 else reg).append((dt, v))
    return pd.Series([v for _, v in reg], index=pd.DatetimeIndex([x for x, _ in reg]), dtype=float), spc


def _annual(reg):
    """정기배당 → {연도: 연간 합}. 매달 주는 종목(리얼티 인컴 등)은 배당락일이 1월 2일·12월 31일로 오가서 한 해에 11번·13번이 잡히므로 (평균 × 12)."""
    g = reg.groupby(reg.index.year)
    s = g.mean() * 12 if g.count().median() >= 10 else g.sum()
    return {int(y): float(v) for y, v in s.items()}


def us_dps(code):
    """미국: 야후 배당 지급 내역 → {연도: 연간 정기 주당배당금} (올해는 아직 다 안 줬으니 뺌 · 특별배당은 빼야 '삭감'으로 안 잡힘)."""
    d = yf.Ticker(code).dividends
    if d is None or d.empty:
        return {}
    reg, _ = _split_div(d)
    return {y: v for y, v in _annual(reg).items() if y < now_kst().year} if len(reg) else {}


def us_div(code, new=None, ann_dates=None):
    """💰 배당 추적 (사용자 11/12 코스트코 그림 4장): 정기·특별 나눈 연간 배당 · 정기 인상률 · 연속 지급/인상 · 5년 평균 인상률
    · 올해 배당률 · 특별배당 때 배당률 · 올해 주가(200일선·52주 고점 대비 -10%).
    new = stocks.yaml div_new (발표됐지만 야후에 아직 없는 특별배당 [{date, amt, pay, src}]) — 야후에 같은 금액이 들어오면 자동으로 빠짐."""
    import pandas as pd
    tk = yf.Ticker(code)
    d = tk.dividends
    if d is None or d.empty:
        return None
    reg, spc = _split_div(d)
    px = tk.history(period="max", auto_adjust=False)["Close"].dropna()  # 배당으로 깎지 않은 주가 (깎은 주가면 옛 배당률이 부풀어요)
    px.index = px.index.tz_localize(None).normalize()
    y0 = now_kst().year
    cnt = reg.groupby(reg.index.year).count()
    freq = int(cnt.iloc[1:-1].median()) if len(cnt) > 2 else int(cnt.max())  # 한 해 몇 번 (첫해·올해는 덜 줄 수 있어 뺌)
    ann = _annual(reg)
    if cnt.get(y0, 0) < freq:
        ann.pop(y0, None)  # 올해 정기배당을 아직 다 안 줬으면 뺌
    pend = [x for x in (new or []) if not any(pd.Timestamp(x["date"]) <= t <= pd.Timestamp(x["date"]) + pd.Timedelta(days=60)
                                              and abs(v - float(x["amt"])) < 0.01 for t, v in spc)]
    sy = {}
    for t, v in spc:
        sy[t.year] = sy.get(t.year, 0) + v
    for x in pend:
        yy = int(str(x.get("pay") or x["date"])[:4])
        sy[yy] = sy.get(yy, 0) + float(x["amt"])
    ys = sorted(ann)
    gr = {y: (ann[y] / ann[y - 1] - 1) * 100 for y in ys if ann.get(y - 1)}
    last = ys[-1]
    n_pay = 1
    while last - n_pay in ann:
        n_pay += 1
    n_inc = 0
    while last - n_inc - 1 in ann and ann[last - n_inc] > ann[last - n_inc - 1] * 1.001:
        n_inc += 1
    g5 = [gr[y] for y in ys[-5:] if y in gr]
    price, rate = float(px.iloc[-1]), float(reg.iloc[-1]) * freq
    recent = sum(v for t, v in spc if t >= px.index[-1] - pd.Timedelta(days=365)) + sum(float(x["amt"]) for x in pend)

    def at(t, before=True):  # 그날(배당락일이면 하루 전) 종가 · 그때 정기배당 1년치
        p = px[px.index < t] if before else px[px.index <= t]
        r = reg[reg.index <= t]
        return (float(p.iloc[-1]) if len(p) else None), (float(r.iloc[-1]) * freq if len(r) else None)
    sp = []
    for t, v in spc:  # ann_dates = 발표일 목록 (stocks.yaml div_ann) → 배당락일 45일 안의 발표일 종가로 (사람들이 보는 '발표 때 배당률')
        a = next((pd.Timestamp(x) for x in (ann_dates or []) if t - pd.Timedelta(days=45) <= pd.Timestamp(x) <= t), None)
        p, r = at(a, before=False) if a is not None else at(t)
        if p:
            sp.append({"d": (a or t).strftime("%Y-%m-%d"), "amt": rnd(v, 2), "p": rnd(p, 2), "ry": rnd(r / p * 100, 2) if r else None,
                       "sy": rnd(v / p * 100, 2), "ex": t.strftime("%Y-%m-%d"), **({"ann": True} if a is not None else {})})
    for x in pend:
        p, r = at(pd.Timestamp(x["date"]), before=False)
        sp.append({"d": str(x["date"]), "amt": float(x["amt"]), "p": rnd(p, 2), "ry": rnd(r / p * 100, 2) if r else None,
                   "sy": rnd(float(x["amt"]) / p * 100, 2), "ann": True, "pay": x.get("pay"), "src": x.get("src")})
    ma = px.rolling(200).mean()
    lr = reg.reindex(px.index.union(reg.index)).ffill().reindex(px.index) * freq  # 그날까지 마지막 정기배당 × 한 해 횟수
    m = px.index.year == y0
    s, prev = px[m], px[px.index.year < y0]
    hi = s.cummax()  # 올해 고점 (그림처럼 '고점 대비 -10%' 아래면 빨강)
    yrs = sorted(set(ann) | set(sy))[-15:]
    nn = lambda v, k=2: None if v != v else round(float(v), k)  # noqa: E731 — 200일 전·첫 배당 전은 빈 칸 (NaN 은 JSON 에 못 씀)
    return {"freq": freq, "price": rnd(price, 2), "rate": rnd(rate, 2), "yld": rnd(rate / price * 100, 2),
            "yld_all": rnd((rate + recent) / price * 100, 2) if recent else None,
            "years": [[y, rnd(ann.get(y), 2), rnd(sy.get(y, 0), 2)] for y in yrs], "growth": [[y, rnd(gr.get(y), 1)] for y in yrs],
            "pay": [n_pay, last - n_pay + 1], "inc": [n_inc, last - n_inc + 1], "avg5": rnd(sum(g5) / len(g5), 1) if len(g5) == 5 else None,
            "spc": sp[-8:], "ytd_pct": rnd((s.iloc[-1] / prev.iloc[-1] - 1) * 100, 1) if len(s) and len(prev) else None,
            "ytd": {"d": [t.strftime("%m-%d") for t in s.index], "p": [rnd(v, 2) for v in s], "ma": [nn(v) for v in ma[m]],
                    "dd": [rnd(v, 2) if v <= h * 0.9 else None for v, h in zip(s, hi)], "y": [nn(v, 3) for v in (lr[m] / s * 100)]},
            "date": px.index[-1].strftime("%Y-%m-%d")}


def dividend_check(dps):
    """배당주 점검 (강의 '배당주점검'): ① 위기에도 안 줄였나 ② 꾸준히 늘렸나(연속 인상 횟수) ③ 5년 이상 지급했나.
    dps = {연도: 주당배당금} 실제 지급분만."""
    ys = sorted(y for y, v in dps.items() if v is not None)
    if not ys:
        return None
    paid = [y for y in ys if dps[y] > 0]
    if not paid:
        return {"verdict": "배당 없음", "rows": [], "years": []}
    # 연속 지급 연수 (최근 해부터 거꾸로)
    streak = 0
    for y in reversed(ys):
        if dps[y] > 0:
            streak += 1
        else:
            break
    # 삭감: 전년보다 5% 넘게 줄인 해 (특별배당 들쭉날쭉은 5% 이내로 봐줌)
    cuts = [y for y in ys[1:] if dps.get(y - 1) and dps[y - 1] > 0 and dps[y] < dps[y - 1] * 0.95]
    crisis = [y for y in cuts if y in (2009, 2020, 2022)]
    inc = 0
    for y in reversed(ys[1:]):
        if dps.get(y - 1) is not None and dps[y] > dps[y - 1] * 1.001:
            inc += 1
        else:
            break
    rows = [
        {"item": "배당을 위기에도 줄이지 않았는가", "ok": "X" if crisis else ("△" if cuts else "O"),
         "why": (f"위기 때 삭감: {', '.join(map(str, crisis))}년" if crisis else f"삭감한 해: {', '.join(map(str, cuts))}년" if cuts else "확인한 기간에 삭감 없음")
         + f" (자료 {ys[0]}~{ys[-1]}년)"},
        {"item": "배당을 꾸준히 늘렸는가", "ok": "O" if inc >= 5 else ("△" if inc >= 1 else "X"), "why": f"최근 연속 인상 {inc}년"},
        {"item": "배당을 최소 5년 이상 지급했는가", "ok": "O" if streak >= 5 else "X", "why": f"연속 지급 {streak}년"},
    ]
    return {"rows": rows, "years": [[y, rnd(dps[y], 4)] for y in ys[-10:]]}


def somong(hist, price, lt_growth, finviz_5y=None):
    """내 엑셀 '소몽의 적정주가 템플릿': 성장률 × 100~200(보통) / 150~250(강세장) = 적정 PER, × 올해 EPS."""
    y = now_kst().year
    years = list(range(y - 5, y + 3))
    eps = {yy: (hist.get(yy) or {}).get("eps") for yy in years}
    gr = {yy: (eps[yy] / eps[yy - 1] - 1) if (eps.get(yy) and eps.get(yy - 1) and eps[yy - 1] > 0) else None for yy in years[1:]}
    med = [gr[yy] for yy in range(y - 3, y + 2) if gr.get(yy) is not None]  # 엑셀: MEDIAN(23~27년 성장률)
    g = statistics.median(med) if med else None
    e0 = eps.get(y)

    def case(gg):
        if not gg or gg <= 0 or not e0 or e0 <= 0:
            return None
        m = {"base_lo": gg * 100, "base_hi": gg * 200, "bull_lo": gg * 150, "bull_hi": gg * 250}
        p = {k: v * e0 for k, v in m.items()}
        return {"growth": rnd(gg * 100, 1), "mult": {k: rnd(v, 1) for k, v in m.items()}, "price": {k: rnd(v, 2) for k, v in p.items()},
                "up_cons": rnd((p["base_hi"] / price - 1) * 100, 1), "up_bull": rnd((p["bull_hi"] / price - 1) * 100, 1)}
    return {"years": [f"{str(v)[2:]}{'E' if (hist.get(v) or {}).get('estimate') else ''}" for v in years],
            "eps": [eps[v] for v in years], "growth": [None] + [rnd(gr[v] * 100, 1) if gr.get(v) is not None else None for v in years[1:]],
            "cur_mult": rnd(price / e0, 1) if e0 and e0 > 0 else None, "eps_now": e0,
            "default": case(g), "adjusted": case(lt_growth / 100 if lt_growth else None), "lt_growth": lt_growth,
            "finviz": case(finviz_5y / 100 if finviz_5y else None)}


def us_extra(f, cap):
    """엑셀 '간단 벨류'에서 기존 화면에 없던 것: GPM 3년, ROIC, FCF 3년 (야후 연간 실적, 한국·미국 공통)."""
    if not f:
        return {}
    ys = f.get("years") or []
    gpm = [rnd(_div(_at(f, "gp", i), _at(f, "rev", i)) * 100, 1) if _div(_at(f, "gp", i), _at(f, "rev", i)) is not None else None for i in range(3)]
    op, tax, debt, eq, cash = _at(f, "op"), _at(f, "tax") or 0.21, _at(f, "debt") or 0, _at(f, "eq"), _at(f, "cash") or 0
    ic = (debt + eq - cash) if eq else None
    roic = rnd(op * (1 - tax) / ic * 100, 1) if (op and ic and ic > 0) else None
    return {"fy": [str(v)[2:] for v in ys[:3]], "gpm": gpm, "roic": roic,
            "fcf3": [rnd(v, 0) if v is not None else None for v in (f.get("fcf") or [])[:3]]}  # 원 또는 달러 그대로


def roic_more(f, qtrs, fwd):
    """ROIC 세 가지: 확정 연간(us_extra 의 roic) 외에 최근 4분기, 앞으로 예상(26E·27E).
    ROIC = 세후 영업이익(NOPAT) ÷ 투하자본(차입금 + 자기자본 − 현금). fwd = [(라벨, 예상 영업이익 또는 None, 예상 순이익 또는 None)].
    예상 ROIC 의 분모는 해마다 '재투자(최근 4분기 NOPAT − FCF)'만큼 투하자본이 늘어난다고 보고 계산 (설비투자가 많으면 분모가 커짐).
    shortcut: 미국은 예상 영업이익이 무료로 없어 예상 순이익(이자수익 포함)으로 대신 — 현금이 많은 회사는 조금 높게 나옴."""
    if not f:
        return {}
    tax, debt, eq, cash = _at(f, "tax") or 0.21, _at(f, "debt") or 0, _at(f, "eq"), _at(f, "cash") or 0
    ic = (debt + eq - cash) if eq else None
    if not ic or ic <= 0:
        return {}
    fy = int((f.get("years") or [0])[0] or 0)
    if fy and (f.get("fy_month") or 12) < 4:  # 1~3월 결산(엔비디아 1월)은 화면 연도와 맞게 한 해 앞당김
        fy -= 1
    out = {"roic_fy": str(fy)[2:]}
    qs = [q for _, q in sorted((qtrs or {}).items())[-4:]]
    reinvest = 0.0
    if len(qs) == 4 and all(q.get("op") is not None for q in qs):
        nopat = sum(q["op"] for q in qs) * (1 - tax)
        out["roic_ttm"] = rnd(nopat / ic * 100, 1)
        if all(q.get("fcf") is not None for q in qs):
            reinvest = max(0.0, nopat - sum(q["fcf"] for q in qs))
    out["roic_e"] = []
    for lab, op, ni in fwd:
        v = op * (1 - tax) if op is not None else ni
        k = max(0, 2000 + int(lab[:2]) - fy) if fy else 0  # 마지막 확정 연도부터 몇 년 뒤인지
        out["roic_e"].append([lab, rnd(v / (ic + reinvest * k) * 100, 1) if v is not None else None])
    return out

if __name__ == "__main__":  # 특별배당 가르기 자체 점검 (python score.py)
    import pandas as pd
    ix = pd.date_range("2012-01-01", periods=12, freq="91D", tz="America/New_York")
    _, sp = _split_div(pd.Series([0.27] * 4 + [7.0] + [0.31] * 7, index=ix))  # 코스트코 모양: 가운데 한 번 $7
    assert [v for _, v in sp] == [7.0], sp
    _, sp = _split_div(pd.Series([0.01] * 9 + [0.25] * 3, index=ix))  # 엔비디아 모양: 0.01 → 0.25 로 올림 (특별 아님)
    assert sp == [], sp
    print("ok")
