"""🧱 경쟁사 TOP3 PER·PBR 바닥 (사용자 12/14 "피어 업종 PER 바닥 · 역사적 PER·PBR · 경쟁사 TOP3 · 12Fwd PER·PBR 바닥도"):
peers.json 그룹(holdings 가 있는 것)의 내 종목 + 앞 4곳(관련 부문 매출·시총 순) → 최근 5년 주간
  · 확정 PER·PBR = 주가 ÷ 지난 결산 EPS·BPS (결산일부터 다음 결산까지 그대로)
  · 12MF PER·PBR = 주가 ÷ (그 결산 연도와 다음 연도를 남은 기간만큼 섞은 EPS·BPS) — 사이트 12MF 밴드(app.js per12mfSeries)와 같은 규칙,
    지난 구간은 나중에 나온 실제 실적으로 계산 (그때 증권사 예상 아님)
의 지금 · 바닥(최저와 날짜) · 하위 10% → site/data/peer_floor.json.
자료: 한국 우리 종목 = site/data/stocks/{코드}.json (10년 주가·실적·추정) · 나머지 = 야후 (연간 재무 약 4년 + 애널리스트 추정 성장률).
바닥은 천천히 바뀌어서 6일에 한 번만 새로 셈 (gpe.yml 이 하루 두 번 부름, --force 면 바로)."""
import sys
from datetime import timedelta

import pandas as pd

from common import DATA, REPORT, now_kst, read_json, write_json

YEARS = 5
OUT = DATA / "peer_floor.json"


def stats(dates, price, base):
    """주간 [날짜]·[주가]·base(날짜)→EPS/BPS → 최근 5년 배수의 지금·최저(날짜)·하위 10%. 이익이 0 이하인 주는 뺌."""
    since = (pd.Timestamp(dates[-1]) - pd.DateOffset(years=YEARS)).strftime("%Y-%m-%d")
    pts = [(d, p / b) for d, p in zip(dates, price) if d >= since and p and (b := base(d)) and b > 0]
    if len(pts) < 26:
        return None
    v = sorted(m for _, m in pts)
    lo = min(pts, key=lambda x: x[1])
    return {"now": round(pts[-1][1], 2), "lo": round(lo[1], 2), "lo_d": lo[0], "p10": round(v[len(v) // 10], 2), "from": pts[0][0], "n": len(pts)}


def bases(fy, key):
    """fy = [(결산일 'YYYY-MM-DD', {eps, bps}, 추정?)] 오름차순 → (확정, 12MF) 함수."""
    A = [(e, r[key]) for e, r, est in fy if not est and r.get(key) is not None]
    F = [(pd.Timestamp(e), r[key]) for e, r, _ in fy if r.get(key) is not None]

    def trail(d):  # 지난 결산 값
        return next((v for e, v in reversed(A) if e <= d), None)

    def f12(d):  # 그 결산 연도 값 × 남은 기간 + 다음 연도 값 × 지난 기간
        t = pd.Timestamp(d)
        i = next((k for k, (e, _) in enumerate(F) if e >= t), None)
        if i is None or i + 1 >= len(F) or t <= F[i][0] - timedelta(days=366):
            return None
        w = min(1.0, max(0.0, (F[i][0] - t).days / 365.25))
        return w * F[i][1] + (1 - w) * F[i + 1][1]
    return trail, f12


def floors(dates, price, fy):
    out = {}
    for key, k in (("eps", "per"), ("bps", "pbr")):
        tr, fw = bases(fy, key)
        out[f"{k}_fy"], out[f"{k}_12"] = stats(dates, price, tr), stats(dates, price, fw)
    return out


def from_site(code):
    """우리 한국 종목: 밴드의 주간 주가 + 실적표 (결산일이 없으면 12월 31일)."""
    s = read_json(DATA / "stocks" / f"{code}.json") or {}
    b = (s.get("bands") or {}).get("PER") or (s.get("bands") or {}).get("PBR")
    if s.get("market") != "KR" or not b or not b.get("dates"):
        return None
    fy = sorted(((r.get("fy_end") or f"{r['year']}-12-31"), {"eps": r.get("eps"), "bps": r.get("bps")}, bool(r.get("estimate")))
                for r in s.get("history") or [] if r.get("year"))
    return {**floors(b["dates"], b["price"], fy), "src": "site"}


def from_yahoo(code, market, fx):
    """야후: 주간 주가 6년 + 연간 순이익·자본·주식 수 (약 4년) + 추정 성장률 (올해·내년).
    주가 단위(ADR·런던 펜스)와 재무 통화가 달라도 맞게: 1주가 단위 = 시가총액 ÷ 주가 로 '주식 수'를 다시 셈."""
    import yfinance as yf
    tks = [f"{code}.KS", f"{code}.KQ"] if market == "KR" else [code]
    for t in tks:  # 코스닥 코드도 .KS 주가가 나와서 시총까지 있는 쪽으로
        tk = yf.Ticker(t)
        h = tk.history(period="6y", interval="1wk", auto_adjust=False)["Close"].dropna()
        i = tk.info if len(h) > 30 else {}
        if i.get("marketCap"):
            break
    else:
        raise RuntimeError("주가·시총 없음")
    cur = i.get("currency") or "USD"
    rate = lambda c: (fx.get("GBP", 0) / 100) if c == "GBp" else fx.get(c)  # noqa: E731 - 원화 환산 (펜스 = 파운드 ÷ 100)
    fin, cap_cur = i.get("financialCurrency") or cur, ("GBP" if cur == "GBp" else cur)
    if not (rate(cur) and rate(fin) and rate(cap_cur) and i.get("marketCap")):
        raise RuntimeError(f"환율·시총 없음 ({cur}/{fin})")
    px = float(h.iloc[-1])
    eq_sh = i["marketCap"] * rate(cap_cur) / rate(cur) / px  # 주가 1단위에 해당하는 주식 수 (ADR 이면 ADR 수)
    inc, bs = tk.income_stmt, tk.balance_sheet
    row = lambda df, names: next((df.loc[n] for n in names if df is not None and n in df.index), None)  # noqa: E731
    ni, eq = row(inc, ["Net Income Common Stockholders", "Net Income"]), row(bs, ["Stockholders Equity", "Common Stock Equity"])
    sh = row(inc, ["Diluted Average Shares", "Basic Average Shares"])
    sh = sh if sh is not None and sh.notna().any() else row(bs, ["Ordinary Shares Number", "Share Issued"])  # 손익표에 주식 수가 없으면 결산일 발행 주식 수
    if ni is None or sh is None:
        raise RuntimeError("연간 순이익·주식 수 없음")
    sh_last = float(sh.dropna().sort_index().iloc[-1])
    fxr = rate(fin) / rate(cur)
    fy = []
    for e in sorted(ni.dropna().index):
        s_fy = float(sh.get(e)) if pd.notna(sh.get(e)) else sh_last
        s_fy = s_fy if 0.6 < s_fy / sh_last < 1.6 else sh_last  # shortcut: 주식 수가 40% 넘게 다르면 액면분할로 보고 지금 주식 수 — 큰 증자가 있던 회사는 틀릴 수 있음
        per_unit = fxr * sh_last / eq_sh / s_fy  # 재무 1원어치 → 주가 1단위 기준
        fy.append((e.strftime("%Y-%m-%d"), {"eps": float(ni[e]) * per_unit, "bps": float(eq[e]) * per_unit if eq is not None and pd.notna(eq.get(e)) else None}, False))
    if not fy:
        raise RuntimeError("연간 실적 없음")
    warn = []
    eps0, bps0 = fy[-1][1]["eps"], fy[-1][1]["bps"]
    if i.get("trailingPE") and eps0 > 0 and not (1 / 3 < (px / eps0) / i["trailingPE"] < 3):  # 단위가 틀렸으면 PER 이 몇 배씩 어긋남
        warn.append(f"PER 단위 확인 안 됨 (계산 {px / eps0:.1f}배 vs 야후 {i['trailingPE']:.1f}배)")
    if fin == cap_cur and cur != "GBp" and i.get("priceToBook") and bps0 and not (0.5 < (px / bps0) / i["priceToBook"] < 2):
        warn.append(f"PBR 단위 확인 안 됨 (계산 {px / bps0:.2f}배 vs 야후 {i['priceToBook']:.2f}배)")
    try:  # 올해·내년 = 지난 결산 × (1 + 추정 성장률) — 단위가 다를 수 있는 추정 EPS 대신 성장률만 씀
        ee = tk.earnings_estimate
        g = [float(ee.loc[k, "growth"]) for k in ("0y", "+1y") if k in ee.index and pd.notna(ee.loc[k, "growth"])]
    except Exception:  # noqa: BLE001
        g = []
    pay = min(1.0, max(0.0, i.get("payoutRatio") or 0))
    e, b, end = eps0, bps0, pd.Timestamp(fy[-1][0])
    for gi in g if eps0 > 0 else []:
        e, end = e * (1 + gi), end + pd.DateOffset(years=1)
        b = b + e * (1 - pay) if b is not None else None  # 순자산 = 지난 순자산 + 남긴 이익 (배당 성향만큼 빼고)
        fy.append((end.strftime("%Y-%m-%d"), {"eps": e, "bps": b}, True))
    out = floors([d.strftime("%Y-%m-%d") for d in h.index], [float(v) for v in h.values], fy)
    if any(w.startswith("PER") for w in warn):
        out["per_fy"] = out["per_12"] = None
    if any(w.startswith("PBR") for w in warn):
        out["pbr_fy"] = out["pbr_12"] = None
    return {**out, "src": "yahoo", "fy_n": sum(1 for x in fy if not x[2]), **({"warn": " · ".join(warn)} if warn else {})}


def targets(peers, mine=()):
    """그룹마다 내 종목(holdings · 표에 있는 우리 종목 mine) + 앞 4곳 (내가 앞에 있어도 경쟁사 3곳이 남게)."""
    out = {}
    for g in peers.get("groups", []):
        if not g.get("holdings"):
            continue
        for r in g["rows"]:
            if r["code"] in g["holdings"] or r["code"] in mine or r in g["rows"][:4]:
                out.setdefault(r["code"], (r["name"], r.get("market", "KR")))
    return out


def collect(force=False):
    from peers import fx_rates
    peers = read_json(DATA / "peers.json", {}) or {}
    todo, prev = targets(peers, {p.stem for p in (DATA / "stocks").glob("*.json")}), read_json(OUT, {}) or {}
    age = (now_kst().replace(tzinfo=None) - pd.Timestamp(prev.get("updated_at", "2000-01-01"))).days
    if not force and age < 6 and set(todo) <= set(prev.get("rows", {})):
        print(f"  경쟁사 바닥: {age}일 전에 셈 — 건너뜀")
        return None
    fx, rows = fx_rates(), {}
    for code, (name, mkt) in todo.items():
        try:
            r = (mkt == "KR" and from_site(code)) or from_yahoo(code, mkt, fx)
            rows[code] = {"name": name, **r}
        except Exception as e:  # noqa: BLE001 - 한 회사가 안 돼도 나머지는 그대로 (지난 값 유지)
            REPORT.fail(f"경쟁사 바닥 {name}", f"{type(e).__name__}: {str(e)[:80]}")
            if code in prev.get("rows", {}):
                rows[code] = {**prev["rows"][code], "stale": True}
    REPORT.success("경쟁사 PER·PBR 바닥")
    print(f"  경쟁사 바닥: {len(rows)}/{len(todo)}곳")
    return {"updated_at": now_kst().strftime("%Y-%m-%d %H:%M"), "years": YEARS, "rows": rows,
            "rule": "최근 5년 주간 · 확정 = 주가 ÷ 지난 결산 EPS·BPS · 12MF = 그해·다음 해 EPS·BPS 를 남은 기간만큼 섞음 (지난 구간은 실제 실적) · 바닥 = 최저 · 하위 10%",
            "src": "한국 우리 종목 = 사이트 10년 자료 · 나머지 = 야후 파이낸스 연간 재무(약 4년)·추정 성장률"}


def _test():
    fy = [("2022-12-31", {"eps": 10, "bps": 100}, False), ("2023-12-31", {"eps": 20, "bps": 120}, False), ("2024-12-31", {"eps": 40, "bps": 150}, True)]
    tr, fw = bases(fy, "eps")
    assert tr("2023-06-30") == 10 and tr("2024-01-05") == 20 and tr("2022-06-01") is None
    assert abs(fw("2023-07-02") - 30) < 0.2 and fw("2024-12-31") is None  # 7/2 = 23년 반(20) + 24년 반(40) · 다음 해가 없으면 비움
    ds = pd.date_range("2022-01-07", "2024-12-27", freq="7D").strftime("%Y-%m-%d").tolist()
    s = stats(ds, [200.0] * len(ds), tr)  # 23년 = 200 ÷ 10 = 20배 · 24년 = 200 ÷ 20 = 10배 (24년 값은 추정이라 확정에 안 씀)
    assert s["lo"] == 10.0 and "2024-01-01" <= s["lo_d"] <= "2024-01-07" and s["now"] == 10.0 and s["p10"] == 10.0 and s["from"] >= "2023-01-01", s
    assert targets({"groups": [{"holdings": ["B"], "rows": [{"code": c, "name": c} for c in "ABCDEF"]}, {"holdings": [], "rows": [{"code": "Z", "name": "Z"}]}]}, {"F", "Z"}) == {c: (c, "KR") for c in "ABCDF"}
    print("ok")


if __name__ == "__main__":
    if "--test" in sys.argv:
        _test()
    else:
        d = collect(force="--force" in sys.argv)
        if d:
            write_json(OUT, d)
