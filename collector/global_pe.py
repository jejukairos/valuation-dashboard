"""🌍 업종별 글로벌 대표 기업 12MF PER (config/global_peers.yaml → site/data/global_pe.json, .github/workflows/gpe.yml).
12MF EPS = 그 주가 속한 회계연도와 다음 회계연도 EPS 를 남은 기간 비율로 섞음 (우리 '12MF PER 밴드'와 같은 방식).
과거 칸은 실제 이익 — 야후 '정상화 이익'(일회성 뺀 순이익) ÷ 희석 주식 수, 없으면 희석 EPS. 앞 두 해는 야후 컨센서스(0y·+1y).
적자거나 100배 넘는 칸은 그 회사만 빼고 평균 (2곳 이상일 때만 평균)."""
import sys

import pandas as pd

from common import CACHE, DATA, load_yaml, now_kst, read_json, write_json

PE_MAX, START = 100, "2022-01-01"


def anchored(ni, y0):
    """지난 해들 EPS = 정상화 이익 흐름 × (지난해 실제 EPS ÷ 지난해 정상화 이익). ni = {회계연도 끝: 이익}, y0 = 마지막 해 실제 EPS (컨센서스 기준)."""
    if not ni or y0 is None or y0 != y0 or not y0:
        return {}
    base = ni[max(ni)]
    return {e: v / base * y0 for e, v in ni.items()} if base and (base > 0) == (y0 > 0) else {}


def annual_eps(tk, info):
    """{회계연도 끝: EPS(주가 화폐)}, 실제 실적 연도들. 이번·다음 회계연도 = 야후 컨센서스(0y·+1y).
    지난 해들 = 정상화 이익(일회성 뺀 순이익) 흐름을 지난해 실제 EPS(yearAgoEps)에 맞춤 — 야후가 12/2 부터 손익계산서에서
    희석 EPS·주식 수 줄을 빼서 모든 묶음이 비었던 것 고침 (ADR 도 주당이 맞음). 안 되면 예전처럼 희석 EPS·주식 수.
    화폐가 다르면 지금 환율로 주가 화폐에 맞춤 (펜스 ×100)."""
    inc, est, last = tk.income_stmt, tk.earnings_estimate, info.get("lastFiscalYearEnd")
    cur = info.get("currency")
    fin = info.get("financialCurrency") or cur
    ecur = est["currency"].dropna().iloc[0] if est is not None and "currency" in est.columns and est["currency"].notna().any() else fin

    def rate(c):  # c 화폐 1 = 주가 화폐 얼마
        if not c or not cur or c == cur:
            return 1.0
        base = "GBP" if cur == "GBp" else cur.upper()
        r = 1.0 if c.upper() == base else float(__import__("yfinance").Ticker(f"{c.upper()}{base}=X").history(period="5d")["Close"].iloc[-1])
        return r * (100 if cur == "GBp" else 1)

    ni = {pd.Timestamp(c): float(v) for c, v in (inc.loc["Normalized Income"].items() if "Normalized Income" in inc.index else []) if v == v}
    y0 = est.loc["0y", "yearAgoEps"] if est is not None and "0y" in est.index and "yearAgoEps" in est.columns else None
    near = ni and last and abs((max(ni) - pd.Timestamp(last, unit="s").normalize()).days) <= 40  # yearAgoEps 가 그 마지막 해 실적일 때만
    out = {e: v * rate(ecur) for e, v in anchored(ni, y0).items()} if near else {}
    if not out:
        sh = inc.loc["Diluted Average Shares"] if "Diluted Average Shares" in inc.index else None
        for c in inc.columns:
            v = None
            if sh is not None and "Normalized Income" in inc.index and inc.loc["Normalized Income", c] == inc.loc["Normalized Income", c] and sh[c] == sh[c] and sh[c]:
                v = float(inc.loc["Normalized Income", c]) / float(sh[c])
            elif "Diluted EPS" in inc.index and inc.loc["Diluted EPS", c] == inc.loc["Diluted EPS", c]:
                v = float(inc.loc["Diluted EPS", c])
            if v is not None:
                out[pd.Timestamp(c)] = v * rate(fin)
    if not out and ni and info.get("sharesOutstanding"):  # 회계연도가 막 끝나 손익계산서에 마지막 해가 아직 없거나(브로드컴) 적자가 끼어 못 맞춘 회사(인텔): 정상화 이익 ÷ 지금 주식 수
        out = {e: v / info["sharesOutstanding"] * rate(fin) for e, v in ni.items()}
        e0 = pd.Timestamp(last, unit="s").normalize() if last else None
        if e0 is not None and y0 is not None and y0 == y0 and all(abs((e - e0).days) > 40 for e in out):
            out[e0] = float(y0) * rate(ecur)  # 마지막 해 = 컨센서스 기준 실제 EPS
    actual = set(out)
    if est is not None and last:
        e0 = pd.Timestamp(last, unit="s").normalize()
        for k, add in (("0y", 1), ("+1y", 2)):
            if k in est.index and est.loc[k, "avg"] == est.loc[k, "avg"]:
                out.setdefault(e0 + pd.DateOffset(years=add), float(est.loc[k, "avg"]) * rate(ecur))
    return dict(sorted(out.items())), actual


def index_pe(items, total):
    """지수 12MF PER = 전체 시총 ÷ 전체 12MF 이익 (FactSet 지수 값과 같은 방식 — 12/11 확인: 이렇게 하면 SOX 11.1배 ≈ 삼성증권 그림 약 11배).
    items = [(그 주 시총, 그 주 PER)] · 적자 회사는 빼고, 지금 시총 기준 70% 넘게 있을 때만 (total = 지금 시총 합 × 0.7 비교는 부르는 쪽)."""
    items = [(c, v) for c, v in items if c and v]
    return round(sum(c for c, _ in items) / sum(c / v for c, v in items), 2) if items and sum(c for c, _ in items) >= total else None


def fwd12_at(t, fys):
    """t 시점 12MF EPS: t 가 속한 회계연도(끝 e0)와 다음 회계연도를 남은 기간 비율로."""
    i = next((k for k, (e, _) in enumerate(fys) if e >= t), None)
    if i is None or i + 1 >= len(fys):
        return None
    (e0, a), (_, b) = fys[i], fys[i + 1]
    w0 = min(1.0, max(0.0, (e0 - t).days / 365.25))
    return w0 * a + (1 - w0) * b


def pe_series(close, eps, actual=None, recent=91, pe_max=PE_MAX):
    """주마다 12MF PER. actual = 실제 실적이 나온 회계연도 끝들 (없으면 전부 실적으로 봄).
    뒤에 이익이 무너진 회사(에스티로더·시세이도)는 '나중 실적'으로 섞으면 그때 PER 이 부풀려져서, 섞은 값이 그때 알던 마지막 실적의
    60% 아래면 그 마지막 실적을 쓰고, 크게 큰 회사는 1.6배까지만 (그때 증권사 예상 대신 어림). 그때 알던 실적이 하나도 없는 주(자료 시작 전)는 뺌.
    최근 recent 일은 지금 컨센서스 그대로 (묶지 않음)."""
    fys, act = sorted(eps.items()), sorted(actual if actual is not None else eps)
    free = (pd.Timestamp(close.index.max()).tz_localize(None) if pd.Timestamp(close.index.max()).tzinfo else pd.Timestamp(close.index.max())) - pd.Timedelta(days=recent)
    out = {}
    for t, p in close.items():
        t = pd.Timestamp(t).tz_localize(None) if pd.Timestamp(t).tzinfo else pd.Timestamp(t)
        known = [eps[a] for a in act if a < t]
        if not known:
            continue
        e = fwd12_at(t, fys)
        if e is not None and known[-1] > 0 and t < free:  # 그때 알던 마지막 실적의 0.6~1.6배 안으로 (무너진 회사는 그때 알던 실적, 크게 큰 회사는 1.6배까지만)
            e = known[-1] if e < 0.6 * known[-1] else min(e, 1.6 * known[-1])
        if e and e > 0 and p == p and 0 < p / e <= pe_max:
            out[(t - pd.Timedelta(days=t.weekday())).strftime("%Y-%m-%d")] = round(p / e, 2)  # 거래소마다 주 날짜가 달라 그 주 월요일로 맞춤
    return out


def collect():
    import yfinance as yf
    cfg = load_yaml("global_peers.yaml") or {}
    tick = sorted({p["t"] for g in cfg.values() for p in g.get("peers") or []})
    px = yf.download(tick, start=START, interval="1wk", auto_adjust=False, progress=False, group_by="ticker")
    groups, fails = {}, []
    for name, g in cfg.items():
        peers = []
        for p in g.get("peers") or []:
            try:
                tk = yf.Ticker(p["t"])
                info = tk.info
                close = px[p["t"]]["Close"].dropna()
                eps, act = annual_eps(tk, info)
                pe = pe_series(close, eps, act, pe_max=1000 if g.get("index") else PE_MAX)  # 지수 = 이익 작은 회사도 넣어야 '전체 시총 ÷ 전체 이익'에 가까움
                e12 = fwd12_at(pd.Timestamp.now().normalize(), sorted(eps.items()))  # 표용 지금 값: 100배 넘어도 그대로 (테슬라)
                wkc = {(t.tz_localize(None) if t.tzinfo else t).to_period("W-SUN").start_time.strftime("%Y-%m-%d"): float(v) for t, v in close.items()}  # 주 월요일 → 종가 (지수 시총 어림용)
                peers.append({**p, "pe": pe, "_px": wkc, "now": list(pe.values())[-1] if pe else None, "fwd_yahoo": info.get("forwardPE"),
                              "pe_now": round(float(close.iloc[-1]) / e12, 1) if e12 and e12 > 0 else None,
                              "cap": info.get("marketCap"), "wk": round((float(close.iloc[-1]) / float(close.iloc[-2]) - 1) * 100, 2) if len(close) > 1 else None})
            except Exception as e:  # noqa: BLE001 - 한 회사가 막혀도 나머지로 평균
                fails.append(f"{p['t']}: {str(e)[:60]}")
        ds = sorted({d for x in peers for d in x["pe"]})
        avg, skip = {}, set(g.get("skip") or [])
        capt = sum(x["cap"] for x in peers if x.get("cap"))
        for x in peers:
            px_now = x["_px"][max(x["_px"])] if x["_px"] else None
            x["w"] = round(x["cap"] / capt * 100, 1) if g.get("index") and x.get("cap") else None
            x["_cap"] = {k: x["cap"] * v / px_now for k, v in x["_px"].items()} if x.get("cap") and px_now else {}  # 그 주 시총 ≈ 지금 시총 × 그 주 주가 ÷ 지금 주가 (주식 수는 그대로로 봄)
        for i, d in enumerate(ds):  # 그 주 값이 아직 없는 회사는 바로 전 주 값 (마지막 주가 일부 거래소만 있어 평균이 튀지 않게)
            if g.get("index"):
                pick = lambda m: m.get(d, m.get(ds[i - 1]) if i else None)  # noqa: E731
                v = index_pe([(pick(x["_cap"]), pick(x["pe"])) for x in peers], 0.7 * capt)
                if v:
                    avg[d] = v
                continue
            vs = [x["pe"].get(d, x["pe"].get(ds[i - 1]) if i else None) for x in peers if x["t"] not in skip]
            vs = sorted(v for v in vs if v is not None)
            if len(vs) >= 2 and g.get("mean"):  # M7 처럼 '평균'으로 보는 묶음 (전달 표와 같은 방식)
                avg[d] = round(sum(vs) / len(vs), 2)
            elif len(vs) >= 2:  # 3곳 이상이면 중앙값 (이익이 크게 흔들린 한 곳이 평균을 끌고 가지 않게), 2곳이면 평균
                k = len(vs) // 2
                avg[d] = round(vs[k] if len(vs) % 2 else (vs[k - 1] + vs[k]) / 2, 2)
        for x in peers:
            x.pop("_px", None), x.pop("_cap", None)
        groups[name] = {"title": g.get("title") or name, "codes": g.get("codes") or [], "notes": g.get("notes") or {},
                        "peers": peers, "avg": avg, "avg_name": g.get("avg_name"), "table": bool(g.get("table")), "skip": sorted(skip), "since": g.get("since"),
                        "sd": bool(g.get("sd")), "ref": g.get("ref"), "index": bool(g.get("index")), "hist": g.get("hist"), "hstat": g.get("hstat")}
        if g.get("track") and avg:  # 📌 매일 쌓기: 그날 컨센서스로 계산한 지금 값 (과거 칸 어림과 달리 그때 값 그대로 남음)
            tr = read_json(CACHE / "gpe_track.json", {}) or {}
            tr.setdefault(name, {})[now_kst().strftime("%Y-%m-%d")] = avg[max(avg)]
            write_json(CACHE / "gpe_track.json", tr)
            groups[name]["track"] = tr[name]
        print(f"  {name}: {len(peers)}곳 · 평균 {len(avg)}주 · 지금 {list(avg.values())[-1] if avg else '-'}배")
    return {"updated_at": now_kst().strftime("%Y-%m-%d %H:%M"), "groups": groups, "fails": fails,
            "how": "12MF EPS = 이번·다음 회계연도 EPS 를 남은 기간 비율로 섞음 · 과거는 실제 이익(일회성 뺀 정상화 이익), 뒤에 이익이 무너진 해는 그때 알던 마지막 실적 · 적자·100배 넘는 칸은 빼고 가운데 값(중앙값) · 야후"}


if __name__ == "__main__":
    if sys.argv[1:] == ["--test"]:  # 자체 점검: 12MF EPS 섞기와 걸러내기
        fys = [(pd.Timestamp("2025-12-31"), 10.0), (pd.Timestamp("2026-12-31"), 20.0), (pd.Timestamp("2027-12-31"), 30.0)]
        assert abs(fwd12_at(pd.Timestamp("2026-07-02"), fys) - 25.0) < 0.1 and fwd12_at(pd.Timestamp("2028-01-05"), fys) is None
        s = pe_series(pd.Series([250.0, 2600.0], index=pd.to_datetime(["2026-07-02", "2026-07-09"])), dict(fys))
        assert list(s) == ["2026-06-29"] and abs(s["2026-06-29"] - 10) < 0.05, s  # 그 주 월요일 · 100배 넘는 칸은 뺌
        crash = {pd.Timestamp("2023-12-31"): 10.0, pd.Timestamp("2024-12-31"): 2.0, pd.Timestamp("2025-12-31"): 1.0}
        s = pe_series(pd.Series([300.0, 300.0, 300.0], index=pd.to_datetime(["2023-06-01", "2024-03-01", "2024-12-01"])), crash, {pd.Timestamp("2023-12-31"), pd.Timestamp("2024-12-31")})
        assert list(s) == ["2024-02-26"] and s["2024-02-26"] == 30.0, s  # 그때 알던 실적 없는 주는 빼고, 뒤에 무너진 이익 대신 그때 알던 10 (마지막 주는 묶지 않아 300/1.1 → 100배 넘어 빠짐)
        boom = {pd.Timestamp("2023-12-31"): 10.0, pd.Timestamp("2024-12-31"): 40.0, pd.Timestamp("2025-12-31"): 50.0}
        s = pe_series(pd.Series([320.0, 320.0], index=pd.to_datetime(["2024-03-01", "2025-11-01"])), boom, {pd.Timestamp("2023-12-31"), pd.Timestamp("2024-12-31")})
        assert s == {"2024-02-26": 20.0}, s  # 크게 큰 회사: 그때 알던 10 × 1.6 = 16 → 20배 (마지막 주는 다음 회계연도 추정이 없어 빠짐)
        a = anchored({pd.Timestamp("2024-12-31"): 50.0, pd.Timestamp("2025-12-31"): 100.0}, 4.0)
        assert a == {pd.Timestamp("2024-12-31"): 2.0, pd.Timestamp("2025-12-31"): 4.0}, a  # 이익 흐름을 지난해 EPS 에 맞춤
        assert anchored({pd.Timestamp("2025-12-31"): -5.0}, 4.0) == {}  # 부호가 다르면 안 맞춤
        assert index_pe([(300, 10.0), (100, 20.0), (50, None)], 0.7 * 450) == round(400 / 35, 2)  # 시총 400 ÷ 이익 30+5 · 적자(None) 빠짐
        assert index_pe([(100, 20.0)], 0.7 * 450) is None  # 시총 70% 안 되면 안 셈
        print("ok")
    else:
        write_json(DATA / "global_pe.json", collect())
