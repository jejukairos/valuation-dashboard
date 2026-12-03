"""💧 유동성 한눈에 (사용자 2026-12-03, 텔레그램 '유동성·신용 모니터' 그림: "한눈에 보고 싶다 — 국고채 3년·10년 따로, 연준 자산·TGA·역레포 하나씩 + 순유동성,
미국 10년·2년 따로, VIX·MOVE·VKOSPI · 기준은 쉽게") → site/data/liq.json → 📡 신호 탭 '📐 지표' 맨 위 (app.js liqHTML).

FRED 는 PC·GitHub 서버 모두 접속이 끊겨서 (rates.py 도 야후로 대체 중) FRED 가 베껴 오는 원래 출처에서 직접 받음 — 같은 숫자:
  연준 자산 = 연준 H.4.1 (FRED WALCL) · 미국 10년·2년 = 연준 H.15 (DGS10·DGS2) · TGA = 재무부 일일 명세서 (WDTGAL 의 매일판) · 역레포 = 뉴욕 연준 (RRPONTSYD)
  국고채 = cache/ecos_*.json (rates.py 가 매일 채움) · VIX·MOVE = 야후 · VKOSPI = KRX 가 로그인을 요구해 아직 없음.
한 줄이 실패하면 그 줄만 지난번 값 그대로 (stale 에 이름). 돈 단위 = 십억 달러."""
import csv
import io
import sys
import time
from datetime import datetime, timedelta, timezone

from common import CACHE, DATA, HTTP, now_kst, read_json, write_json

DAYS = 400  # 1년 그림 + 한 달 전 비교
FED = "https://www.federalreserve.gov/datadownload/Output.aspx?rel={rel}&series={pk}&from={a:%m/%d/%Y}&to={b:%m/%d/%Y}&filetype=csv&label=include&layout=seriescolumn"
H41, H15 = "95f48646a08920cfaebeeb8eae925dea", "bf17364827e38702b42a58cf8eaa3f78"  # 연준 내려받기 묶음 번호 (Choose.aspx?rel=H41·H15 에 있는 것)


def since():
    return now_kst() - timedelta(days=DAYS)


def fed_csv(text, ids):
    """연준 CSV (맨 위 여러 줄 = 설명, 'Unique Identifier' 줄 = 줄 이름) → {이름: [[날짜, 값]]}. 빈 칸·ND 는 건너뜀."""
    rows = list(csv.reader(io.StringIO(text)))
    hd = next((i for i, r in enumerate(rows) if r and r[0].startswith("Unique Identifier")), None)
    if hd is None:
        raise RuntimeError(f"연준 CSV 모양이 다름: {text[:80]!r}")
    col = {k: next(i for i, c in enumerate(rows[hd]) if c.endswith("/" + k)) for k in ids}
    out = {k: [] for k in ids}
    for r in rows[hd + 1:]:
        if len(r) > 1 and r[0][:2] == "20":
            for k, i in col.items():
                try:
                    out[k].append([r[0], float(r[i])])
                except (ValueError, IndexError):
                    pass
    return out


def fed(rel, pk, ids):
    for i in range(2):  # 12/3 첫 시도에 설명 줄 없는 응답이 한 번 옴 → 한 번 더
        try:
            return fed_csv(HTTP.get(FED.format(rel=rel, pk=pk, a=since(), b=now_kst()), timeout=60).text, ids)
        except RuntimeError:
            if i:
                raise
            time.sleep(5)


def tga():
    """재무부 일일 명세서 TGA 마감 잔액 (백만 달러 → 십억 달러). 마감 잔액도 open_today_bal 칸에 들어 있음."""
    u = ("https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v1/accounting/dts/operating_cash_balance"
         f"?filter=record_date:gte:{since():%Y-%m-%d},account_type:eq:Treasury General Account (TGA) Closing Balance&fields=record_date,open_today_bal&sort=record_date&page[size]=1000")
    return [[r["record_date"], round(float(r["open_today_bal"]) / 1000, 1)] for r in HTTP.get(u, timeout=40).json()["data"] if r["open_today_bal"] not in (None, "null")]


def rrp():
    """뉴욕 연준 하루짜리 역레포 받은 금액 (달러 → 십억 달러). 같은 날 여러 번이면 더함."""
    ops = HTTP.get(f"https://markets.newyorkfed.org/api/rp/reverserepo/propositions/search.json?startDate={since():%Y-%m-%d}", timeout=40).json()["repo"]["operations"]
    by = {}
    for o in ops:
        if o.get("operationType") == "Reverse Repo":
            by[o["operationDate"]] = by.get(o["operationDate"], 0) + float(o.get("totalAmtAccepted") or 0) / 1e9
    return [[d, round(v, 2)] for d, v in sorted(by.items())]


def yahoo(sym):
    j = HTTP.get(f"https://query1.finance.yahoo.com/v8/finance/chart/{sym}?range=2y&interval=1d", timeout=30, headers={"User-Agent": "Mozilla/5.0"}).json()["chart"]["result"][0]
    cut = f"{since():%Y-%m-%d}"
    rows = [[f"{datetime.fromtimestamp(t, timezone.utc):%Y-%m-%d}", round(c, 2)] for t, c in zip(j["timestamp"], j["indicators"]["quote"][0]["close"]) if c is not None]
    return [r for r in rows if r[0] >= cut]


def ecos(code):
    old, cut = read_json(CACHE / f"ecos_{code}.json", {}), f"{since():%Y-%m-%d}"
    return [[d, v] for d, v in sorted(old.items()) if d >= cut]


def net(assets, tga_, rrp_):
    """순유동성 = 연준 자산 − TGA − 역레포. 날짜 = TGA·역레포가 있는 날 (자산 첫 주 뒤), 빈 날은 직전 값."""
    days = sorted({d for d, _ in tga_} | {d for d, _ in rrp_})
    out, cur = [], {}
    it = {k: iter(v) for k, v in (("a", assets), ("t", tga_), ("r", rrp_))}
    nxt = {k: next(i, None) for k, i in it.items()}
    for d in days:
        for k in it:
            while nxt[k] and nxt[k][0] <= d:
                cur[k], nxt[k] = nxt[k][1], next(it[k], None)
        if len(cur) == 3:
            out.append([d, round(cur["a"] - cur["t"] - cur["r"], 1)])
    return out


def collect():
    prev, s, stale = (read_json(DATA / "liq.json", {}) or {}).get("s") or {}, {}, []

    def put(names, fn):
        try:
            got = fn()
            got = got if isinstance(got, dict) else {names[0]: got}
            for k in names:
                if len(got[k]) < 5:
                    raise RuntimeError(f"{k} {len(got[k])}줄")
                s[k] = got[k]
        except Exception as e:  # noqa: BLE001 — 한 출처가 막혀도 나머지는 그대로
            print(f"  ⚠ {'·'.join(names)}: {type(e).__name__}: {str(e)[-90:]}")
            for k in names:
                if prev.get(k):
                    s[k] = prev[k]
                stale.append(k)

    put(["kr3y"], lambda: ecos("010200000"))
    put(["kr10y"], lambda: ecos("010210000"))
    put(["us10y", "us2y"], lambda: (lambda g: {"us10y": g["RIFLGFCY10_N.B"], "us2y": g["RIFLGFCY02_N.B"]})(fed("H15", H15, ["RIFLGFCY10_N.B", "RIFLGFCY02_N.B"])))
    put(["fed"], lambda: [[d, round(v / 1000, 1)] for d, v in fed("H41", H41, ["RESPPA_N.WW"])["RESPPA_N.WW"]])
    put(["tga"], tga)
    put(["rrp"], rrp)
    if all(k in s for k in ("fed", "tga", "rrp")):
        s["net"] = net(s["fed"], s["tga"], s["rrp"])
    put(["vix"], lambda: yahoo("%5EVIX"))
    put(["move"], lambda: yahoo("%5EMOVE"))
    write_json(DATA / "liq.json", {"updated_at": now_kst().strftime("%Y-%m-%d %H:%M"), "s": s, "stale": stale})
    print("  💧 유동성: " + " · ".join(f"{k} {v[-1][1]} ({v[-1][0][5:]})" for k, v in s.items()) + (f" · 못 받음 {stale}" if stale else ""))
    if len(stale) > 3:
        raise RuntimeError(f"못 받은 줄 {len(stale)}개: {stale}")


def _test():
    t = 'Series Description,"A","B"\nUnit:,x,y\nUnique Identifier: ,H41/H41/RESPPA_N.WW,H15/H15/RIFLGFCY02_N.B\n2026-11-25,6732044,4.74\n2026-11-26,ND,\n2026-12-01,6700000,4.84\n'
    g = fed_csv(t, ["RESPPA_N.WW", "RIFLGFCY02_N.B"])
    assert g["RESPPA_N.WW"] == [["2026-11-25", 6732044.0], ["2026-12-01", 6700000.0]] and len(g["RIFLGFCY02_N.B"]) == 2, g
    # 자산 6,700 (11/25 주) → 6,800 (12/02 주) · TGA·역레포는 매일, 역레포는 12/01 이 빔 → 직전 값
    n = net([["2026-11-25", 6700.0], ["2026-12-02", 6800.0]], [["2026-11-24", 900.0], ["2026-11-30", 950.0], ["2026-12-01", 940.0], ["2026-12-02", 930.0]], [["2026-11-30", 1.0], ["2026-12-02", 2.0]])
    assert n == [["2026-11-30", 5749.0], ["2026-12-01", 5759.0], ["2026-12-02", 5868.0]], n
    print("ok")


if __name__ == "__main__":
    _test() if "--test" in sys.argv else collect()
