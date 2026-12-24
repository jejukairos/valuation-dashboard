"""🧴 코스맥스 분기별 원재료 매입액 (사용자 12/24 "공시에 나오지 않을까 싶어 — 트래킹") → site/data/raw_mat.json
DART 정기보고서 'II. 사업의 내용 – 주요 원재료 현황' 표가 법인마다 하나씩 (한국·상하이·광저우·미국 …, 천원, 그해 1월부터 누적) → 앞 분기를 빼서 분기 값.
쌓은 누적 값은 cache/raw_mat.json (git 에 저장) · 새 분기보고서가 나오면 main.py 가 한 칸씩 붙임 (DART 키는 서버에만).
  python collector/raw_mat.py --test   (규칙 점검)   ·   --load <보고서 zip 폴더>   (지난 보고서로 처음 채우기)"""
import re
import sys

from common import CACHE, DATA, REPORT, now_kst, read_json, write_json

CO = {"192820": "코스맥스"}
HIST = CACHE / "raw_mat.json"  # {코드: {법인: {"2026.09": 누적 억원}}}
NAME = {"코스맥스 주식회사": "한국", "코스맥스(주)": "한국", "COSMAX CHINA": "중국 상하이", "COSMAX GUANGZHOU": "중국 광저우", "COSMAX USA": "미국", "COSMAX INDONESIA": "인도네시아", "COSMAX THAILAND": "태국", "COSMAX (THAILAND)": "태국"}
UNIT = {"원": 1e-8, "천원": 1e-5, "백만원": 1e-2, "억원": 1}


def parse(t):
    """보고서 글자(칸은 '|') → {법인: 그해 누적 매입액 (억원)}."""
    out = {}
    for m in re.finditer(r"주요\s*원재료\s*현황[\s|]*\(((?:[^()]|\([^()]*\))+)\)[\s|]*\(\s*단위\s*:?\s*(원|천원|백만원|억원)[^)]*\)(.{0,1500}?)합\s*계[\s|-]*([\d,]+)", t, re.S):
        n = next((v for k, v in NAME.items() if k.replace(" ", "") in m[1].upper().replace(" ", "").replace("㈜", "(주)")), None)
        if n and n not in out and "가격추이" not in m[3]:
            out[n] = round(float(m[4].replace(",", "")) * UNIT[m[2]], 1)
    return out


def quarters(H):
    """{'2026.06': 누적, …} → [['1Q26', 분기 값], …] — 앞 분기 누적이 없으면 그 분기는 비움(None)."""
    out = []
    for p in sorted(H):
        y, q = int(p[:4]), int(p[5:]) // 3
        prev = 0 if q == 1 else H.get(f"{y}.{q * 3 - 3:02d}")
        out.append([f"{q}Q{y % 100:02d}", round(H[p] - prev, 1) if prev is not None else None])
    return out


def export(H):
    write_json(DATA / "raw_mat.json", {"updated_at": now_kst().strftime("%Y-%m-%d %H:%M"), "cos": {c: {"name": CO[c], "co": {n: quarters(v) for n, v in L.items()}} for c, L in H.items()}})


def collect():
    """새 분기 + 최근 3년 가운데 빠진 분기(24년 3분기)를 한 번에 2개까지."""
    from fe_backlog import _reps
    from orders import doc_text
    H = read_json(HIST, {})
    for code, name in CO.items():
        try:
            have, todo = {p for v in H.get(code, {}).values() for p in v}, {}
            for rep in _reps(code, 1000):  # 최신 먼저 → 정정 보고서가 있으면 마지막 정정본
                p = re.search(r"\((\d{4}\.\d{2})\)", rep["report_nm"])
                if p and p[1] not in have:
                    todo.setdefault(p[1], rep["rcept_no"])
            for p, rc in list(todo.items())[:2]:
                got = parse(doc_text(rc))
                if "한국" not in got:
                    raise RuntimeError(f"{p} 보고서에서 원재료 매입액 표를 못 읽음")
                for n, v in got.items():
                    H.setdefault(code, {}).setdefault(n, {})[p] = v
                write_json(HIST, H)
            REPORT.success(f"원재료 매입액 {name}")
        except Exception as e:  # noqa: BLE001
            REPORT.fail(f"원재료 매입액 {name}", f"{type(e).__name__}: {e}")
    export(H)


def load(folder):
    """tools/dart_docs.py 가 받은 '2026.09_접수번호.zip' 들로 처음 채움 (코스맥스만)."""
    import zipfile
    from pathlib import Path

    from orders import _clean
    H = read_json(HIST, {})
    for f in sorted(Path(folder).glob("*.zip")):
        p, rc = f.stem.split("_")
        with zipfile.ZipFile(f) as z:
            b = z.read(next((n for n in z.namelist() if n == f"{rc}.xml"), z.namelist()[0]))
        try:
            t = b.decode("utf-8")
        except UnicodeDecodeError:
            t = b.decode("cp949", "ignore")
        got = parse(_clean(t))
        print(p, got)
        for n, v in got.items():
            H.setdefault("192820", {}).setdefault(n, {})[p] = v
    write_json(HIST, H)
    export(H)


def _test():
    t = ("3. 원재료 및 생산설비 가. 주요 원재료 현황 (코스맥스 주식회사) (단위 : 천원, %) | 사업부문 | 매입유형 | 품 목 | 구체적용도 | 매입액 | 비율 | 화장품 | 원재료 | 1,2-Hexanediol | 방부제 | 3,668,761 | 1.1 | 기타 | - | 317,808,694 | 94.2 | 합계 | - | - | 337,694,295 | 100.0 | ※ "
         "나. 주요 원재료 가격추이 (코스맥스 주식회사) (단위 : 원) | 품 목 | 다. 주요 원재료 현황 (COSMAX USA, CORPORATION) (단위 : 천원, %) | 기타 | - | 66,508,268 | 90.8 | 합계 | - | - | 73,236,561 | 100.0 |")
    assert parse(t) == {"한국": 3376.9, "미국": 732.4}, parse(t)
    assert quarters({"2026.03": 955.0, "2026.06": 2110.4, "2026.09": 3376.9}) == [["1Q26", 955.0], ["2Q26", 1155.4], ["3Q26", 1266.5]]
    assert quarters({"2024.12": 100.0}) == [["4Q24", None]]
    print("ok")


if __name__ == "__main__":
    _test() if "--test" in sys.argv else load(sys.argv[2]) if sys.argv[1:2] == ["--load"] else collect()