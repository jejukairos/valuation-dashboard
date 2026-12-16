"""🏗 ROIC − WACC 스프레드 · 부채 성격 · FCF (사용자 12/16 윤지호 '하이퍼스케일러 ROIC-WACC 스프레드 13% → 0%')
AI 생태계 10곳 (하이퍼스케일러 5 · 엔비디아·TSMC · 메모리 3) — 야후 재무제표, 주 1번 → site/data/roic.json
  ROIC = 세후 영업이익(최근 4분기) ÷ 투자 자본(빚 + 자기자본 − 현금, 지금과 1년 전 평균)
  WACC = 주식 비중 × (무위험 금리 + 베타 × 5%) + 빚 비중 × 빚 이자율 × (1 − 세율)
  부채 성격 = 이자부채(대출·회사채) · 리스부채 · 영업부채(매입채무·선수금)
shortcut: 베타·이자율은 야후 값 그대로 (방송 그림의 WACC 15~20% 와 다를 수 있음), 종목을 늘리려면 CO 에 추가."""
import sys

import pandas as pd

from common import CACHE, DATA, REPORT, load_yaml, now_kst, read_json, write_json

CO = [("MSFT", "마이크로소프트", "하이퍼"), ("GOOGL", "알파벳", "하이퍼"), ("META", "메타", "하이퍼"), ("AMZN", "아마존", "하이퍼"), ("ORCL", "오라클", "하이퍼"),
      ("NVDA", "엔비디아", "칩"), ("TSM", "TSMC", "칩"), ("MU", "마이크론", "메모리"), ("005930.KS", "삼성전자", "메모리"), ("000660.KS", "SK하이닉스", "메모리")]
OUT, HIST = DATA / "roic.json", CACHE / "roic_hist.json"


def row(df, *names):
    """재무제표 표에서 첫 번째로 있는 줄 (없으면 빈 Series)"""
    for n in names:
        if df is not None and n in df.index:
            return df.loc[n].dropna()
    return pd.Series(dtype=float)


def calc(oi, tax, pre, intx, debt, eq, cash, lease, mcap, beta, rf, erp, t_def=0.21):
    """숫자만으로 ROIC·WACC (같은 통화) — 테스트하기 쉽게 따로"""
    t = tax / pre if pre and pre > 0 and tax is not None else t_def
    t = t if 0 <= t <= 0.35 else t_def
    nopat, ic = oi * (1 - t), debt + eq - cash
    roic = nopat / ic * 100 if ic > 0 else None
    re = rf + (beta if beta and beta > 0 else 1.0) * erp
    rd = abs(intx) / debt * 100 if intx and debt > 0 else rf + 1
    rd = min(max(rd, 1.0), 15.0)
    wacc = (mcap * re + debt * rd * (1 - t)) / (mcap + debt) if mcap + debt > 0 else None
    return {"roic": roic, "wacc": wacc, "re": re, "rd": rd, "t": t * 100, "beta": beta, "nopat": nopat, "ic": ic,
            "spread": roic - wacc if roic is not None and wacc is not None else None, "debt_int": debt - lease, "lease": lease}


def fx_usd(cur):
    if cur in (None, "USD"):
        return 1.0
    import yfinance as yf
    h = yf.Ticker(f"{cur}=X").history(period="5d")["Close"].dropna()
    return 1 / float(h.iloc[-1])


def one(t, rates, erp):
    import yfinance as yf
    tk = yf.Ticker(t)
    info = tk.info or {}
    qi, qb, qc = tk.quarterly_income_stmt, tk.quarterly_balance_sheet, tk.quarterly_cashflow
    ai, ab, ac = tk.income_stmt, tk.balance_sheet, tk.cashflow
    kr = t.endswith(".KS")
    rf, f_fin, f_px = rates["kr3y" if kr else "us10y"], fx_usd(info.get("financialCurrency")), fx_usd(info.get("currency"))
    s4 = lambda s: float(s.iloc[:4].sum()) if len(s) >= 4 else None  # noqa: E731 - 최근 4분기 합
    oi, tax, pre = s4(row(qi, "Operating Income", "Total Operating Income As Reported")), s4(row(qi, "Tax Provision")), s4(row(qi, "Pretax Income"))
    intx = s4(row(qi, "Interest Expense", "Interest Expense Non Operating"))
    debt_s, eq_s = row(qb, "Total Debt"), row(qb, "Stockholders Equity", "Common Stock Equity")
    cash_s = row(qb, "Cash Cash Equivalents And Short Term Investments", "Cash And Cash Equivalents")
    if oi is None or debt_s.empty or eq_s.empty:
        raise ValueError("재무제표 빔")
    avg = lambda s: float((s.iloc[0] + s.iloc[min(4, len(s) - 1)]) / 2) if len(s) else 0.0  # noqa: E731 - 지금과 1년 전 평균
    lease = float(row(qb, "Capital Lease Obligations").iloc[0]) if not row(qb, "Capital Lease Obligations").empty else 0.0
    mcap = (info.get("marketCap") or 0) * f_px / f_fin  # 재무제표 통화로 맞춤 (TSMC = 미국 주식 · 대만 달러 장부)
    r = calc(oi, tax, pre, intx, avg(debt_s), avg(eq_s), avg(cash_s), lease, mcap, info.get("beta"), rf, erp, 0.24 if kr else 0.21)
    debt_now = float(debt_s.iloc[0])
    op_liab = sum(float(row(qb, n).iloc[0]) for n in ("Payables", "Current Deferred Revenue", "Non Current Deferred Revenue") if not row(qb, n).empty)
    if row(qb, "Payables").empty and not row(qb, "Accounts Payable").empty:
        op_liab += float(row(qb, "Accounts Payable").iloc[0])
    B = lambda v: round(v * f_fin / 1e9, 1)  # noqa: E731 - 10억 달러
    # 해마다 ROIC (연간 재무제표, 연말 투자 자본)
    yr = {}
    for col in (ai.columns if ai is not None else []):
        try:
            o, tx, pr = ai.at["Operating Income", col], ai.get(col).get("Tax Provision"), ai.get(col).get("Pretax Income")
            d, e, c = ab.at["Total Debt", col], ab.at["Stockholders Equity", col], ab.get(col).get("Cash Cash Equivalents And Short Term Investments", 0)
            x = calc(float(o), tx, pr, None, float(d), float(e), float(c or 0), 0, 0, None, rf, erp)
            if x["roic"] is not None and pd.notna(x["roic"]):
                yr[str(col.year)] = round(x["roic"], 1)
        except Exception:  # noqa: BLE001 - 그해 칸이 비면 건너뜀
            continue
    fcf_q, fcf_y = row(qc, "Free Cash Flow"), row(ac, "Free Cash Flow")
    return {"t": t.replace(".KS", ""), **{k: (round(v, 1) if isinstance(v, float) else v) for k, v in r.items() if k not in ("nopat", "ic", "debt_int", "lease")},
            "debt": {"int": B(debt_now - lease), "lease": B(lease), "op": B(op_liab)},
            "roic_y": dict(sorted(yr.items())), "fcf_ttm": B(s4(fcf_q)) if s4(fcf_q) is not None else None,
            "fcf_y": {str(c.year): B(float(v)) for c, v in sorted(fcf_y.items())}, "cur": info.get("financialCurrency")}


def collect(force=False):
    prev = read_json(OUT, {}) or {}
    age = (now_kst().replace(tzinfo=None) - pd.Timestamp(prev.get("updated_at", "2000-01-01"))).days
    if age < 6 and not force:
        print(f"  ROIC·WACC: {age}일 전 값 그대로 (주 1번)")
        return prev
    d = read_json(DATA / "dashboard.json", {}) or {}
    rates = {k: (d.get("rates", {}).get(k) or {}).get("latest") for k in ("us10y", "kr3y")}
    if None in rates.values():
        raise ValueError("금리 없음")
    erp = float((load_yaml("settings.yaml") or {}).get("pbr", {}).get("risk_premium", 5.0))
    rows, H, today = [], read_json(HIST, {}) or {}, now_kst().strftime("%Y-%m-%d")
    old = {r["t"]: r for r in prev.get("rows", [])}
    for t, nm, grp in CO:
        try:
            r = one(t, rates, erp)
        except Exception as e:  # noqa: BLE001 - 한 곳이 빠져도 나머지는 그대로
            REPORT.block(f"ROIC·WACC {t}", str(e)[:80])
            r = old.get(t.replace(".KS", ""))
            if not r:
                continue
        rows.append({**r, "n": nm, "g": grp})
        if r.get("spread") is not None:
            H.setdefault(r["t"], {})[today] = [r["roic"], r["wacc"]]
    write_json(HIST, H)
    out = {"updated_at": now_kst().strftime("%Y-%m-%d %H:%M"), "rows": rows, "hist": H, "erp": erp, "rates": rates,
           "src": "야후 파이낸스 분기·연간 재무제표 · 베타·시가총액 (주 1번) · 무위험 금리 = 미 10년물 / 국고채 3년 (사이트 요구수익률과 같음)"}
    write_json(OUT, out)
    return out


def _test():
    r = calc(oi=100, tax=20, pre=100, intx=5, debt=100, eq=300, cash=0, lease=20, mcap=900, beta=1.2, rf=4.0, erp=5.0)
    assert abs(r["roic"] - 20.0) < 1e-9, r          # 세후 80 ÷ 투자 자본 400
    assert abs(r["re"] - 10.0) < 1e-9 and abs(r["rd"] - 5.0) < 1e-9, r
    assert abs(r["wacc"] - (900 * 10 + 100 * 5 * 0.8) / 1000) < 1e-9 and abs(r["spread"] - (20 - 9.4)) < 1e-9, r
    assert calc(1, None, None, None, 0, -5, 0, 0, 10, None, 4, 5)["roic"] is None  # 투자 자본이 0 이하면 계산 안 함
    print("ok")


if __name__ == "__main__":
    _test() if "--test" in sys.argv else print(collect(force="--force" in sys.argv)["updated_at"])
