"""📊 GPM(매출총이익률) 증권사 추정 (사용자 2026-11-29 "GPM 도 25 확정 + 26E·27E·28E, 나온 데까지"):
평균 컨센서스(와이즈리포트·에프앤가이드)에는 매출총이익 항목이 없어서, 한경 컨센서스 최근 리포트 PDF 의 추정 손익계산서에서
'매출액'·'매출총이익' 줄을 읽어 증권사별 GPM → 가운데값 → site/data/gpm_est.json (비교표 수익성 묶음).
PDF 는 메모리에서만 읽고 저장하지 않음 · 한 번 읽은 리포트는 cache/gpm_pdf.json 에 숫자만 남겨 다시 안 받음 · tg.yml 에서 reports.py 다음.
맞춰 보기: 그 표의 작년(확정) GPM 이 우리 확정 실적(dashboard tbl.gpm)과 2%p 넘게 다르면 줄을 잘못 읽은 것 → 그 리포트는 버림."""
import io
import re
import statistics
import sys
import time
from datetime import timedelta

from common import CACHE, DATA, HTTP, now_kst, read_json, write_json

DAYS, FIRMS, TRY, BUDGET = 150, 5, 8, 220  # 최근 150일 · 종목마다 증권사 5곳까지 · PDF 8개까지 시도 · 한 번에 새 PDF 220개
YR = re.compile(r"(20[2-3]\d)\s*[AEFP]?(?![\d.,])")
NUMS = re.compile(r"-?\d[\d,]*(?:\.\d+)?")


def table(lines):
    """한 쪽의 글 줄 → {연도: GPM %}. 연간 표 머리글(연도 3개 이상, 분기 표는 뺌) 아래 '매출액' 줄과 '매출총이익' 줄의 앞 칸끼리 나눔.
    표 두 개가 옆으로 붙은 쪽(손익 | 재무상태)은 연도가 되풀이되기 전까지만 = 왼쪽 표."""
    ys, sales = None, None
    for raw in lines:
        s = re.sub(r"(?<=[가-힣])\s+(?=[가-힣])", "", raw.strip())  # '매출 총이익' · '매 출액' 처럼 벌어진 글자 붙이기
        y = [int(v) for v in YR.findall(s)]
        if len(y) >= 3 and not re.search(r"\dQ|Q\d|분기", s):
            cut = next((i for i in range(1, len(y)) if y[i] <= y[i - 1]), len(y))
            ys, sales = (y[:cut], None) if cut >= 3 else (ys, sales)
            continue
        if not ys:
            continue
        num = lambda: [float(v.replace(",", "")) for v in NUMS.findall(s.split(None, 1)[1] if " " in s else "")][:len(ys)]  # noqa: E731
        if re.match(r"(매출액|영업수익|매출)\s*[-\d(]", s):
            sales = num()
        elif re.match(r"매출총이익\s*[-\d(]", s) and sales:
            gp = num()
            if len(gp) == len(sales) == len(ys):
                out = {y: round(g / v * 100, 1) for y, g, v in zip(ys, gp, sales) if v > 0 and -30 <= g / v * 100 <= 100}
                if len(out) >= 3:
                    return out
    return {}


def pdf_gpm(url):
    import pypdf
    r = HTTP.get(url, headers={"User-Agent": "Mozilla/5.0"}, timeout=40)
    for p in reversed(pypdf.PdfReader(io.BytesIO(r.content)).pages):  # 추정 재무제표는 맨 뒤쪽
        if (t := table((p.extract_text() or "").split("\n"))):
            return t
    return {}


def collect():
    reps, dash = read_json(DATA / "reports.json", {}) or {}, read_json(DATA / "dashboard.json", {}) or {}
    C = read_json(CACHE / "gpm_pdf.json", {}) or {}
    act = {str(s["code"]): (s.get("tbl") or {}) for s in dash.get("stocks") or []}
    y0, cut, budget = now_kst().year, (now_kst() - timedelta(days=DAYS)).strftime("%Y-%m-%d"), BUDGET
    out = {}
    for st in reps.get("stocks") or []:
        if st.get("market") != "KR":
            continue
        code, t = str(st["code"]), act.get(str(st["code"])) or {}
        a = (t.get("gpm") or [None])[0] if (t.get("fy") or [""])[0] == str(y0 - 1)[2:] else None  # 작년 확정 GPM (맞춰 보기용)
        got, tried = {}, 0
        for x in st.get("list") or []:
            if x.get("d", "") < cut or len(got) >= FIRMS or tried >= TRY or not x.get("u") or x.get("firm") in got:
                continue
            k = x["u"].rsplit("=", 1)[-1]
            if k not in C:
                if budget <= 0:
                    continue
                budget -= 1
                try:
                    C[k] = {str(y): v for y, v in pdf_gpm(x["u"]).items()}
                except Exception:  # noqa: BLE001 — 못 읽은 PDF 는 빈칸으로 적어 다시 안 받음
                    C[k] = {}
                time.sleep(0.4)
            tried += 1
            g = C[k]
            if g and (a is None or str(y0 - 1) not in g or abs(g[str(y0 - 1)] - a) <= 2.0):
                got[x["firm"]] = (x["d"], g)
        ys = {}
        for y in (y0, y0 + 1, y0 + 2):
            v = [g[str(y)] for _, g in got.values() if str(y) in g]
            if v:
                ys[f"{str(y)[2:]}E"] = [round(statistics.median(v), 1), len(v)]
        if ys:
            out[code] = {"y": ys, "firms": sorted(got), "d": max(d for d, _ in got.values())}
    write_json(CACHE / "gpm_pdf.json", C)
    return {"updated_at": now_kst().strftime("%Y-%m-%d %H:%M"), "src": "한경 컨센서스 최근 리포트의 추정 손익계산서 (증권사별 값의 가운데값)", "stocks": out}


if __name__ == "__main__":
    if sys.argv[1:] == ["--test"]:
        t = table(["12월 결산 2024 2025 2026E 2027E 2028E  12월 결산 2024 2025 2026E 2027E 2028E ", "매출액 1,728  2,352  3,080  3,955  4,754   유동자산 682  878  1,512  2,116  2,839  ",
                   "매출총이익 723  1,053  1,426  1,798  2,180   현금성자산 350  350  921  1,322  1,896  "])
        assert t == {2024: 41.8, 2025: 44.8, 2026: 46.3, 2027: 45.5, 2028: 45.9}, t
        t = table([" 2023A 2024A 2025F 2026F 2027F   2023A 2024A 2025F 2026F 2027F ", "매 출액 258,935  300,871  333,606  727,233  950,000  유동자산 1 2 3 4 5", "매출 원가 180,389  186,562  202,236  216,439  230,949",
                   "매출 총이익 78,547  114,309  131,370  504,131  740,482       매 출 채권 43,281  53,246"])
        assert t[2023] == 30.3 and t[2026] == 69.3 and len(t) == 5, t
        assert table(["(십억원) 1Q26 2Q26 3Q26 4Q26E 2025 2026E 2027E", "매출액 1 2 3 4 5 6 7", "매출총이익 1 1 1 1 1 1 1"]) == {}  # 분기 표는 안 읽음
        assert table(["(십억원) 2024 2025 2026E", "매출액 증가율 10 20 30", "매출총이익률 40 41 42"]) == {}
        print("ok")
    else:
        d = collect()
        write_json(DATA / "gpm_est.json", d)
        print(f"■ 📊 GPM 증권사 추정: {len(d['stocks'])}종목")
        for c, v in d["stocks"].items():
            print(f"  {c}: {v['y']} · {', '.join(v['firms'])}")
