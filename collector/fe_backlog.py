"""🔧 전공정 장비 8곳 분기 말 수주잔고 (사용자 11/20 YM리서치 그림 '수주잔고 공개하는 전공정 장비사') → site/data/fe_backlog.json
DART 정기보고서 'II. 사업의 내용 – 수주상황' 표를 읽음. 회사마다 표 모양이 셋:
  ① 보통 표: 수주총액 · 기납품액 · 수주잔고 → '합 계' 줄 맨 끝 숫자 (원익IPS·주성·에스티아이 …)
  ② 계약잔액 표: 기초 · 신규계약 · 수익인식 · 기말 → 첫 줄(당분기) 기말 (유진테크)
  ③ '기말공사계약잔액' 줄 → 첫 숫자(당분기) (케이씨텍)
쌓은 분기는 cache/fe_backlog.json (git 에 저장) · 새 분기보고서는 갱신 때마다 확인해서 한 칸씩 (DART 키는 서버에만).
  python collector/fe_backlog.py --test   (규칙 점검)"""
import re

from common import CACHE, DATA, REPORT, now_kst, read_json, write_json

FE = {"240810": "원익IPS", "036930": "주성엔지니어링", "084370": "유진테크", "095610": "테스",
      "281820": "케이씨텍", "083450": "GST", "036200": "유니셈", "039440": "에스티아이"}
HIST = CACHE / "fe_backlog.json"
SINCE = "1Q23"  # 사용자 그림처럼 23년 1분기부터
# 📶 한국 방산·조선 (사용자 12/10 "BB 표에 우리나라 기업들은?") — 이름, 업종 묶음, 읽는 법 (txt = 사업 개요의 '수주잔고는 ○억원' 문장: 현대로템은 표에 방산이 빠짐)
KR = {"012450": ("한화에어로스페이스", "방산", None), "079550": ("LIG넥스원", "방산", None), "064350": ("현대로템", "방산", "txt"), "047810": ("한국항공우주", "방산", None),
      "010140": ("삼성중공업", "조선", None), "042660": ("한화오션", "조선", None), "329180": ("HD현대중공업", "조선", None)}
WHO = {"012450": "연결 (한화오션·한화시스템 포함)", "047810": "잔고 = 별도", "064350": "사업 개요의 수주잔고", "329180": "외화 계약 환율 변동 포함"}
UNIT = {"원": 1e-8, "천원": 1e-5, "백만원": 1e-2, "억원": 1, "십억원": 10}  # → 억원
N = r"([\d,]+)"
SEP = r"\s*\|\s*"


def _n(s):
    if re.fullmatch(r"\d{1,3}(\.\d{3})+", s):  # '323.129' = 쉼표 대신 점을 찍은 오타 (삼성중공업 1Q25)
        s = s.replace(".", "")
    return float(s.replace(",", ""))


def parse(t, how=None):
    """보고서 글자(칸은 ' | ') → 분기 말 수주잔고 (억원). 못 찾으면 None."""
    c = re.sub(r"(\|\s*)+", "| ", t)
    if how == "txt":
        x = re.search(r"수주\s*잔고는\s*(?:약\s*)?([\d,]+)\s*억\s*원", c)
        return round(_n(x.group(1))) if x else None
    for m in re.finditer(r"수\s*주\s*(?:상\s*황|계약\s*잔액)", c):
        seg = c[m.start():m.start() + 5000]
        seg = seg[:seg.find("위험관리")] if "위험관리" in seg else seg
        x = re.search(r"기말공사계약잔액[^|]*(?:\|\s*\(\*\)\s*)?" + SEP + N, seg)  # ③
        v, at = x and x.group(1), x and x.start()
        if not v:  # ② 기초 | 신규계약 | 수익인식 | 기말 | 이름 | a | b | c | 기말
            x = re.search(r"기초" + SEP + r"신규\s*계약" + SEP + r"수익\s*인식" + SEP + r"기말" + SEP + r"[^|\d][^|]*" + (SEP + N) * 4, seg)
            v, at = x and x.group(4), x and x.start()
        if not v:  # ④ '수주잔액 | 제25기(2026년 2분기) | 245,781' (LIG넥스원 — 보안상 기말 잔액만)
            x = re.search(r"수주\s*잔액" + SEP + r"제\s*\d+\s*기[^|]*" + SEP + N, seg)
            v, at = x and x.group(1), x and x.start()
        if not v and "수주잔고" in seg:  # ① '합 계' 줄의 숫자·'-'·'(괄호)' 칸 중 맨 끝 숫자 (칸 = 앞뒤가 '|' — 바로 뒤 '5. 위험관리' 의 5 는 빼고)
            h = seg.find("수주잔고")
            x = re.search(r"합\s*계((?:" + SEP + r"(?:-|\(?\d[\d,.]*\)?)(?=\s*\|))+)", seg[h:])
            nums = re.findall(r"\d[\d,.]*\d|\d", x.group(1)) if x else []
            if x and not nums:  # 합계 줄이 '- | - | -' 뿐이면 바로 위 품목 줄 (테스 3Q24 — 품목 하나)
                nums = re.findall(r"\|\s*([\d,]*\d)(?=\s*\|)", seg[h:h + x.start() + 1])
            v, at = nums and nums[-1], h + (x.start() if x else 0)  # 단위 = 합계 줄 바로 위 표의 단위 (KAI 는 '수주잔고' 낱말이 단위보다 앞 문장에 먼저 나옴)
        u = v and re.findall(r"단위\s*:?\s*(십억원|억원|백만원|천원|원)", seg[:at])  # 그 표 바로 위 단위 (위쪽 매출 표 단위와 다를 수 있음 — 원익IPS)
        if u:
            return round(_n(v) * UNIT[u[-1]])
    return None


def qlabel(period):
    """'2026.09' → '3Q26'"""
    y, m = period.split(".")
    return f"{(int(m) - 1) // 3 + 1}Q{y[2:]}"


def qkey(q):
    return (q[-2:], q[0])


def qrange(a, b):
    """'3Q25' ~ '2Q26' → ['3Q25', '4Q25', '1Q26', '2Q26']"""
    k = lambda q: int(q[2:]) * 4 + int(q[0]) - 1  # noqa: E731
    return [f"{i % 4 + 1}Q{i // 4:02d}" for i in range(k(a), k(b) + 1)]


def bb(q, sales):
    """📶 BB(수주÷매출) — 이번 분기 새 주문 = 이번 분기 말 잔고 − 지난 분기 말 잔고 + 이번 분기 매출 (사용자 12/10 'BB 레이시오 트래킹').
    q = [[분기, 잔고(억원)]] 이어진 분기 · sales = {분기: 매출(억원)} → [[분기, BB]] (두 번째 분기부터 · 계산이 안 되거나 새 주문이 0 아래면 None)
    shortcut: 잔고는 회사 표 기준(별도일 수 있음)·매출은 연결 — 기준이 다르면 BB 가 조금 틀어짐, 회사가 연결 잔고를 내면 그대로."""
    out = []
    for (_, pv), (cq, cv) in zip(q, q[1:]):
        s = sales.get(cq)
        out.append([cq, round((cv - pv + s) / s, 2) if None not in (pv, cv) and s and s > 0 and cv - pv + s >= 0 else None])
    return out


def bb_year(q, sales):
    """📶 연간 BB (사용자 12/10 "25년·26년 이렇게 연간으로도") = (그해 마지막 분기 말 잔고 − 전년 말 잔고 + 그해 매출 합) ÷ 그해 매출 합.
    올해는 나온 분기까지 누적 → [['2025', BB], ['2026 1~3Q', BB]] (전년 4분기 잔고가 없거나 매출이 빠지면 그해는 뺌)."""
    v, out = dict(q), []
    for y in sorted({k[2:] for k, _ in q}, key=int):
        p, qs = v.get(f"4Q{int(y) - 1:02d}"), [i for i in range(1, 5) if v.get(f"{i}Q{y}") is not None]
        if p is None or not qs:
            continue
        n = qs[-1]
        s = [sales.get(f"{i}Q{y}") for i in range(1, n + 1)]
        if None in s or sum(s) <= 0 or v[f"{n}Q{y}"] - p + sum(s) < 0:
            continue
        ends = [p] + [v.get(f"{i}Q{y}") for i in range(1, n + 1)]  # 그해 안에 잔고가 매출보다 더 줄어든 분기 = 표 기준·환율 바뀜 (삼성중공업·한화오션 2Q25) → 그해는 뺌
        if any(a is not None and b is not None and b - a + s[i] < 0 for i, (a, b) in enumerate(zip(ends, ends[1:]))):
            continue
        out.append([f"20{y}" + ("" if n == 4 else f" 1~{n}Q"), round((v[f"{n}Q{y}"] - p + sum(s)) / sum(s), 2)])
    return out


KR_SINCE = "4Q24"  # 한국 방산·조선은 24년 말 잔고부터 (25년 연간 BB 를 셈)


def _reps(code, days=800):
    """정기보고서 목록 (최신 먼저) — 한국 방산·조선의 빠진 분기를 채울 때."""
    from datetime import timedelta

    from common import HTTP
    from kr_stock import corp_code, dart_key
    j = HTTP.get("https://opendart.fss.or.kr/api/list.json", params={"crtfc_key": dart_key(), "corp_code": corp_code(code), "pblntf_ty": "A", "page_count": 100,
                 "bgn_de": (now_kst() - timedelta(days=days)).strftime("%Y%m%d"), "end_de": now_kst().strftime("%Y%m%d")}, timeout=60).json()
    return [x for x in j.get("list", []) if re.search("분기보고서|반기보고서|사업보고서", x["report_nm"])]


def collect():
    """새 분기보고서가 나온 회사만 원문을 받아 한 칸 붙임 → site/data/fe_backlog.json
    전공정 8곳 = 가장 새 보고서 하나 · 한국 방산·조선 = 24년 4분기부터 빠진 분기를 한 번에 3개까지 (정정 보고서면 마지막 정정본)."""
    from orders import _last_periodic, doc_text
    H = read_json(HIST, {})
    for code, (name, how) in [(c, (nm, None)) for c, nm in FE.items()] + [(c, (v[0], v[2])) for c, v in KR.items()]:
        try:
            todo, seen = [], set()
            for rep in (_reps(code) if code in KR else [_last_periodic(code)]):
                p = re.search(r"\((\d{4}\.\d{2})\)", rep["report_nm"])
                q = qlabel(p.group(1)) if p else None
                if q and q not in seen and q not in H.get(code, {}) and (code in FE or qkey(q) >= qkey(KR_SINCE)):
                    todo.append((q, rep))
                seen.add(q)
            for q, rep in todo[:3]:
                v = parse(doc_text(rep["rcept_no"]), how)
                if v is None:
                    raise RuntimeError(f"{q} 보고서에서 수주잔고 표를 못 읽음")
                H.setdefault(code, {})[q] = {"v": v, "rcept": rep["rcept_no"]}
                write_json(HIST, H)
        except Exception as e:  # noqa: BLE001 - 한 곳이 안 돼도 나머지는 그대로
            REPORT.block("🔧 수주잔고 (전공정·방산·조선)", f"{name}: {str(e)[:60]}")
    out = {"updated_at": now_kst().strftime("%Y-%m-%d %H:%M"), "src": "DART 분기·반기·사업보고서 '수주상황' (억원)", "stocks": {}}
    for code, name in [*FE.items(), *((c, v[0]) for c, v in KR.items())]:
        since = KR_SINCE if code in KR else SINCE
        h = {q: r for q, r in H.get(code, {}).items() if qkey(q) >= qkey(since)}
        if h:
            last = max(h, key=qkey)
            out["stocks"][code] = {"name": name, "q": [[q, h[q]["v"] if q in h else None] for q in qrange(since, last)],  # 빠진 분기는 빈칸 (막대가 붙어 보이지 않게)
                                   "url": f"https://dart.fss.or.kr/dsaf001/main.do?rcpNo={h[last]['rcept']}",
                                   **({"g": KR[code][1], "who": "국내 · DART 잔고·매출로 계산" + (f" · {WHO[code]}" if code in WHO else "")} if code in KR else {})}
            try:  # 📶 BB = 분기 매출(DART 재무제표, 캐시) 로 새 주문을 거꾸로 계산
                from kr_stock import dart_quarters
                sales = {qlabel(f"{k[:4]}.{k[4:6]}"): v["sales"] / 1e8 for k, v in dart_quarters(code).items() if v.get("sales")}
                out["stocks"][code]["bb"] = bb(out["stocks"][code]["q"], sales)
                out["stocks"][code]["yr"] = bb_year(out["stocks"][code]["q"], sales)
            except Exception as e:  # noqa: BLE001 - BB 가 안 돼도 잔고 그림은 그대로
                REPORT.block("📶 BB", f"{name}: {str(e)[:60]}")
    write_json(DATA / "fe_backlog.json", out)
    return out


def _test():
    t1 = "다. 수주상황 | (단위 : 백만원) | 품목 | 수주일자 | 납기 | 수주총액 | 기납품액 | 수주잔고 | 수량 | 금액 | 수량 | 금액 | 수량 | 금액 | 반도체/Display 장비 | 2026년 3분기 | - | - | 1,513,762 | - | 883,697 | - | 630,065 | 합 계 | - | 1,513,762 | - | 883,697 | - | 630,065 | ※ 수주상황은 | 5. 위험관리"
    t2 = "4-2. 수주상황 | (1) 당분기말 장비수주 등 계약잔액 | (단위 : 천원) | 구 분 | 기초 | 신규계약 | 수익인식 | 기말 | 반도체 전공정장비 | 95,645,534 | 376,134,813 | 266,860,284 | 204,920,063 | (2) 전기말 | 기초 | 신규계약 | 수익인식 | 기말 | 반도체 전공정장비 | 84,406,992 | 309,317,594 | 298,079,051 | 95,645,534 | 5. 위험관리"
    t3 = "다. 수주계약잔액 | (기준일 : | 2024년 12월 31일 | ) | (단위 : 천원) | 구분 | 당기 | 전기 | 기초공사계약잔액 | 40,755,952 | 40,751,987 | 수 익 | (219,283,493) | (135,482,935) | 기말공사계약잔액 | (*) | 18,268,106 | 40,755,952 | 5. 위험관리"
    t4 = "4. 매출 및 수주상황 | 가. 매출실적 | (단위 : 천원) | 합 계 | 719,159,935 | 909,795,691 | " + t1  # 위 매출 표는 천원, 수주 표는 백만원
    t5 = "3. 수주상황 | (단위 : 천원, 대 ) | 품목 | 수주총액 | 기납품액 | 수주잔고 | 수량 | 금액 | 수량 | 금액 | 수량 | 금액 | 합 계 | 4,512 | 273,771,190 | 2,781 | 171,055,139 | 1,731 | 102,716,051 | 5. "  # 유니셈 (위험관리에서 잘림)
    t6 = "다. 수주상황(별도기준) | (단위 : 억원 ) | 품목 | 수주총액 | 기납품액 | 수주잔고 | SCRUBBER | - | - | - | 3,394 | - | 2,303 | - | 1,091 | 합 계 | - | 4,203 | - | 2,897 | - | 1,306 | - 상기"  # GST
    t7 = "다. 수주상황 | (단위 : 백만원) | 품목 | 수주잔고 | 반도체 장비 등 | - | - | - | 202,310 | - | 153,475 | - | 48,835 | 합 계 | - | - | - | * 세부내역"  # 테스 3Q24
    got = [parse(t) for t in (t1, t2, t3, t4, t5, t6, t7)]
    assert got == [6301, 2049, 183, 6301, 1027, 1306, 488], got
    assert qlabel("2026.09") == "3Q26" and qlabel("2024.12") == "4Q24" and qkey("4Q24") < qkey("1Q25")
    assert qrange("3Q25", "2Q26") == ["3Q25", "4Q25", "1Q26", "2Q26"] and len(qrange("1Q23", "3Q26")) == 15
    # BB: 잔고 100 → 150 (매출 50 → 새 주문 100 → 2.0) → 120 (매출 60 → 새 주문 30 → 0.5) · 빈 분기·매출 없음 = None
    assert bb([["1Q26", 100], ["2Q26", 150], ["3Q26", 120], ["4Q26", None]], {"2Q26": 50, "3Q26": 60, "4Q26": 40}) == [["2Q26", 2.0], ["3Q26", 0.5], ["4Q26", None]]
    assert bb([["1Q26", 500], ["2Q26", 100]], {"2Q26": 50}) == [["2Q26", None]]  # 잔고가 매출보다 더 줄면 (표 기준 바뀜) 계산 안 함
    # 한국 방산·조선 표 모양 (12/10): ④ 수주잔액 한 줄 · 괄호 기납품 · 단위가 '수주잔고' 낱말 뒤 · 십억원 · 쉼표 대신 점 · 개요 문장
    k1 = "라. 수주상황 | 보안관계상 기말잔액을 표시 | (단위 : 억원) | 구 분 | 수주잔액 | 제25기(2026년 2분기) | 245,781 | ※ 특정계약 | 5. 위험관리"
    k2 = "다. 수주상황 | (단위 : 백만원) | 품목 | 수주일자 | 납기 | 기초수주잔액 | 신규증감 | 기납품액 | 기말수주잔고 | 합 계 | - | 46,931,768 | - | 7,382,120 | - | (7,969,641) | - | 46,344,247 | ※ 기말 | 5. 위험관리"
    k3 = "4. 매출 및 수주상황 | 가. 매출 (단위 : 백만원) | 합 계 | 1 | 나. 수주에 관한 사항 | 기초 수주잔고에서 순증감 후 기말잔고를 표시 | (단위 : 십억원) | 구 분 | 기 초 | 기 말 | 합 계 | - | 2,734 | - | 2,575 | - | ※ 상기 | 5. 위험관리"
    k4 = "다. 수주상황 | (단위 : 억원 ) | 품목 | 수주총액 | 기납품액 | 수주잔고 | 합 계 | 498,771 | 175,642 | 323.129 | ※ 기납품액 | 5. 위험관리"
    k5 = "1. 사업의 개요 | 매출액은 30,635억원이며 … 수주잔고는 304,046억원을 확보하고 있습니다. | 4. 매출 및 수주상황 | 수주잔고 | 합 계 | - | 1 | 5. 위험관리"
    got = [parse(k1), parse(k2), parse(k3), parse(k4), parse(k5, "txt")]
    assert got == [245781, 463442, 25750, 323129, 304046], got
    # 연간 BB: 24년 말 100 → 25년 말 130, 25년 매출 40 → 새 주문 70 → 1.75 · 26년은 2분기까지 누적 (130 → 120, 매출 30 → 20 → 0.67)
    q = [["4Q24", 100], ["1Q25", 110], ["2Q25", 120], ["3Q25", 125], ["4Q25", 130], ["1Q26", 125], ["2Q26", 120]]
    assert bb_year(q, {"1Q25": 10, "2Q25": 10, "3Q25": 10, "4Q25": 10, "1Q26": 15, "2Q26": 15}) == [["2025", 1.75], ["2026 1~2Q", 0.67]]
    assert bb_year(q, {"1Q25": 10, "3Q25": 10, "4Q25": 10}) == []  # 매출이 한 분기라도 빠지면 그해는 뺌
    q2 = [["4Q24", 100], ["1Q25", 160], ["2Q25", 90], ["3Q25", 100], ["4Q25", 130]]  # 2Q25 잔고 −70 (매출 10) = 기준 바뀜 → 25년 뺌
    assert bb_year(q2, {"1Q25": 10, "2Q25": 10, "3Q25": 10, "4Q25": 10}) == []
    print("ok")


if __name__ == "__main__":
    import sys
    _test() if "--test" in sys.argv else print(collect())
