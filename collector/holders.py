"""주요 주주(5% 이상) 지분 변화: OpenDART '주식등의 대량보유상황보고' (국민연금 등).
5% 이상 주주는 지분이 1%p 이상 바뀌면 공시해야 해서 큰손의 매수·매도를 추적할 수 있다.
+ 내부자 거래: '임원ㆍ주요주주 특정증권등 소유상황보고' 중 장내매수·장내매도만 (스톡옵션·상여·무상증자 제외)."""
import io
import re
import zipfile

from common import CACHE, HTTP, REPORT, load_yaml, now_kst, num, read_json, write_json
from kr_stock import corp_code, dart_key

import pandas as pd

DOCS = read_json(CACHE / "insider_docs.json") or {}  # {접수번호: [거래 행]} 한 번 읽은 공시는 다시 받지 않음


def _doc_rows(rcept_no):
    """공시 원문(OpenDART document.xml)에서 장내매수·장내매도 행: 변동일·증감 주식수·단가.
    표 칸 순서(변동 전 → 증감 → 변동 후 → 단가)는 '변동 전 + 증감 = 변동 후'로 확인해서 맞는 것만 쓴다."""
    key = "v2:" + rcept_no  # 읽는 방식을 고치면 숫자를 올려 다시 읽게 (v2 = 변동 후 주식 수 after 추가)
    if key in DOCS:
        return DOCS[key]
    z = HTTP.get("https://opendart.fss.or.kr/api/document.xml", params={"crtfc_key": dart_key(), "rcept_no": rcept_no})
    rows = []
    with zipfile.ZipFile(io.BytesIO(z.content)) as zf:
        for nm in zf.namelist():
            t = zf.read(nm).decode("utf-8", "ignore")
            for tr in re.findall(r"<TR[^>]*>(.*?)</TR>", t, re.S | re.I):
                cells = [re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", c)).strip()
                         for c in re.findall(r"<T[DEHU][^>]*>(.*?)</T[DEHU]>", tr, re.S | re.I)]
                kind = "매수" if any("장내매수" in c for c in cells) else "매도" if any("장내매도" in c for c in cells) else None
                if not kind:
                    continue
                dm = next((re.search(r"(\d{4})\D{1,3}(\d{1,2})\D{1,3}(\d{1,2})", c) for c in cells
                           if re.search(r"\d{4}\D{1,3}\d{1,2}\D{1,3}\d{1,2}", c)), None)
                nums = [num(c.replace("(", "-").replace(")", "")) for c in cells]
                nums = [v for v in nums if v is not None]
                for i in range(len(nums) - 3):  # 변동 전, 증감, 변동 후, 단가
                    b, d, a, p = nums[i:i + 4]
                    if (abs(b + d - a) <= 1 or abs(b - d - a) <= 1) and d != 0 and p > 0:  # 매도를 부호 없이 적은 보고서도 있음
                        rows.append({"date": f"{dm.group(1)}-{int(dm.group(2)):02d}-{int(dm.group(3)):02d}" if dm else None,
                                     "kind": kind, "chg": abs(d) if kind == "매수" else -abs(d), "price": p, "after": a})
                        break
    DOCS[key] = rows
    return rows


def _trade_day(d):
    """공시의 변동일은 장내매매면 결제일(거래일 + 2영업일) → 실제 거래일로.
    12/14 현대백화점: '12/16' 매수(83,014원)가 12/14 가격대, '12/10' 매수(85,761원)는 12/10 고가(83,100원) 위 · 12/8 가격대."""
    # shortcut: 주말만 건너뜀 — 공휴일이 끼면 하루 이르게 나옴, 틀리면 KRX 휴장일 표 쓰기
    return (pd.Timestamp(d) - pd.offsets.BDay(2)).strftime("%Y-%m-%d") if d else d


def insider(code, days=90, max_docs=25):
    """최근 3개월 임원·주요주주 장내매수/매도: 금액·사람 수, 대주주/임원/대표이사 구분 (깡토 백테스트 구분 그대로)."""
    j = HTTP.get("https://opendart.fss.or.kr/api/elestock.json", params={"crtfc_key": dart_key(), "corp_code": corp_code(code)}).json()
    if j.get("status") not in ("000", "013"):
        raise RuntimeError(j.get("message"))
    since = (now_kst() - pd.Timedelta(days=days)).strftime("%Y%m%d")
    # rcept_dt 는 '2026-10-30' (줄표 있음) — 줄표를 빼고 비교 (전엔 글자 비교로 모든 보고서가 빠져 내부자 거래가 늘 0 이었음)
    reps = sorted((r for r in j.get("list", []) if r.get("rcept_dt", "").replace("-", "") >= since and num(r.get("sp_stock_lmp_irds_cnt"))),
                  key=lambda r: r["rcept_no"], reverse=True)[:max_docs]
    rows = []
    for r in reps:
        ofc, major = (r.get("isu_exctv_ofcps") or "-").strip(), (r.get("isu_main_shrholdr") or "-").strip()
        role = "대주주" if ("주주" in major or "최대주주" in ofc) else "대표이사" if "대표" in ofc else "임원"
        try:
            trades = _doc_rows(r["rcept_no"])
        except Exception:  # noqa: BLE001
            continue
        cnt, rate = num(r.get("sp_stock_lmp_cnt")), num(r.get("sp_stock_lmp_rate"))
        total = cnt * 100 / rate if cnt and rate else None  # 보고서의 보유 주식 수 ÷ 지분율 = 전체 주식 수
        for t in trades:
            rows.append({**t, "date": _trade_day(t.get("date")), "name": (r.get("repror") or "").strip(), "pos": ofc if ofc != "-" else major, "role": role,
                         "amt": round(abs(t["chg"]) * t["price"]),
                         # 그 거래 뒤 지분율 (원문의 변동 후 주식 수 ÷ 전체 주식 수), 없으면 보고서 기준 지분율
                         "ratio": round(t["after"] / total * 100, 2) if t.get("after") and total else rate, "ratio_rep": not (t.get("after") and total),
                         "url": f"https://dart.fss.or.kr/dsaf001/main.do?rcpNo={r['rcept_no']}"})
    rows.sort(key=lambda x: x.get("date") or "", reverse=True)
    sumamt = lambda k, f=lambda x: True: sum(x["amt"] for x in rows if x["kind"] == k and f(x))  # noqa: E731
    who = lambda k, f=lambda x: True: len({x["name"] for x in rows if x["kind"] == k and f(x)})  # noqa: E731
    return {"days": days, "buy": sumamt("매수"), "sell": sumamt("매도"), "buyers": who("매수"), "sellers": who("매도"),
            "major_sell": sumamt("매도", lambda x: x["role"] == "대주주"), "major_buy": sumamt("매수", lambda x: x["role"] == "대주주"),
            "exec_buyers": who("매수", lambda x: x["role"] != "대주주"), "ceo_buy": who("매수", lambda x: x["role"] == "대표이사"),
            # 국내는 임원·대표 장내매도가 뒤 주가에 더 잘 맞는 신호 (사용자 원칙) — 금액·사람 수·대표이사 수
            "exec_sell": sumamt("매도", lambda x: x["role"] != "대주주"), "exec_sellers": who("매도", lambda x: x["role"] != "대주주"),
            "ceo_sell": who("매도", lambda x: x["role"] == "대표이사"),
            "rows": rows[:40], "reports": len(reps),
            # shortcut: 원인 확인용 (DART 키가 GitHub 에만 있어 내 컴퓨터에서 못 돌려 봄) — 장내 거래가 잘 잡히면 지우기
            "debug": {"status": j.get("status"), "n": len(j.get("list", [])), "last": max((r.get("rcept_dt", "") for r in j.get("list", [])), default=None),
                      "keys": sorted((j.get("list") or [{}])[0].keys()), "sample": {k: (j.get("list") or [{}])[-1].get(k) for k in
                      ("rcept_dt", "repror", "isu_exctv_ofcps", "isu_main_shrholdr", "sp_stock_lmp_irds_cnt")}}}


def company(code):
    j = HTTP.get("https://opendart.fss.or.kr/api/majorstock.json",
                 params={"crtfc_key": dart_key(), "corp_code": corp_code(code)}).json()
    if j.get("status") not in ("000", "013"):
        raise RuntimeError(j.get("message"))
    series = {}
    for r in sorted(j.get("list", []), key=lambda x: x["rcept_no"]):
        name = (r.get("repror") or "").strip()
        series.setdefault(name, []).append({
            "date": r["rcept_dt"], "ratio": num(r.get("stkrt")), "shares": num(r.get("stkqy")),
            "chg_ratio": num(r.get("stkrt_irds")), "chg_shares": num(r.get("stkqy_irds")),
            "reason": (r.get("report_resn") or "").replace("\n", " ").strip()[:80],
            "url": f"https://dart.fss.or.kr/dsaf001/main.do?rcpNo={r['rcept_no']}"})
    today = pd.Timestamp(now_kst().date())
    recent = []
    for name, rows in series.items():
        for x in rows:
            if x["chg_ratio"] and abs(x["chg_ratio"]) >= 0.5 and (today - pd.Timestamp(x["date"])).days <= 30:
                recent.append({"name": name, **x})
    # 지분 변화가 실제로 있었던 보고(담보계약 변경만 있는 보고는 제외)를 최근순으로
    changes = sorted([{"name": n, **x} for n, rows in series.items() for x in rows if x["chg_ratio"]],
                     key=lambda x: x["date"], reverse=True)
    return {"series": series, "changes": changes[:30], "recent": recent}


# 🏦 시장 전체 운용사 5% 보고 (사용자 12/14 "매일 서칭해서 최신화" — maddingStock 월요일 글이 12/7 부터 빈 글이라 DART 에서 직접)
REF5 = re.compile(r"연금|공제회|증권|Securities|Morgan\s*Stanley|Goldman|UBS|Citi|Merrill|Nomura|BofA", re.I)  # 참고 = 연기금·증권사
MGR5 = re.compile(r"자산운용|투자신탁|투자자문|투자일임|운용|Asset|Management|Capital|Invest|Advis|Fund|FIL\b|FIL ?LIMITED|Fidelity|BlackRock|Vanguard|Templeton|Wellington|Norges|Schroder|Lazard|Baillie|GIC|Temasek"
                  r"|매니지먼트|캐피탈|인베스트|어드바이저|피델리티|블랙록|뱅가드|템플턴|슈로더", re.I)  # 12/15 DART 가 '피델리티매니지먼트앤리서치컴퍼니엘엘씨' 처럼 한글로 낸 외국 운용사를 빼먹던 것 (채널 크로스체크로 4줄 발견)
FOR5 = re.compile(r"제이피모간|JP모간|JP모건|피델리티|블랙록|골드만|모건스탠리|맥쿼리|씨티|노무라|UBS|뱅가드|슈로더|블랙스톤|템플턴|엘엘씨|엘엘피|엘피$|리미티드|피엘씨|인크$")  # 한글로 낸 외국 운용사


def side5(nm):
    """보고자 이름 → '참고' (연기금·증권사) · '국내' · '해외' 운용사 · None (회사·개인 등 — 안 셈)."""
    if REF5.search(nm):
        return "참고"
    if not MGR5.search(nm):
        return None
    return "국내" if re.search(r"[가-힣]", nm) and not FOR5.search(nm) else "해외"


def market5(weeks=3, today=None):
    """최근 weeks 주 (월~일, 이번 주는 오늘까지) 대량보유 보고 전부 → tg_reports.big5 와 같은 모양 [{wk, d, all_n, n, rows, src: dart, part?}].
    목록 = list.json (D001), 보고 전·후 % = 회사별 majorstock.json 에서 같은 접수번호 (보유비율 − 증감 = 보고 전, 증감 = 보유비율이면 🆕)."""
    t = pd.Timestamp(today or now_kst().date())
    mon0 = t - pd.Timedelta(days=t.weekday())
    lst, p = [], 1
    while True:
        j = HTTP.get("https://opendart.fss.or.kr/api/list.json", params={"crtfc_key": dart_key(), "bgn_de": (mon0 - pd.Timedelta(weeks=weeks - 1)).strftime("%Y%m%d"),
                     "end_de": t.strftime("%Y%m%d"), "pblntf_detail_ty": "D001", "page_no": p, "page_count": 100}).json()
        if j.get("status") not in ("000", "013"):
            raise RuntimeError(j.get("message"))
        lst += j.get("list") or []
        if p >= int(j.get("total_page") or 1):
            break
        p += 1
    ms = {}
    for r in lst:
        if side5(r.get("flr_nm") or "") and r["corp_code"] not in ms:
            jj = HTTP.get("https://opendart.fss.or.kr/api/majorstock.json", params={"crtfc_key": dart_key(), "corp_code": r["corp_code"]}).json()
            ms[r["corp_code"]] = {x["rcept_no"]: x for x in jj.get("list") or []}
    out = []
    for k in range(weeks):
        a = mon0 - pd.Timedelta(weeks=k)
        b, L = a + pd.Timedelta(days=6), []
        W = [r for r in lst if a.strftime("%Y%m%d") <= r["rcept_dt"] <= b.strftime("%Y%m%d")]
        for r in W:
            s, x = side5(r.get("flr_nm") or ""), ms.get(r["corp_code"], {}).get(r["rcept_no"])
            if not s or not x or num(x.get("stkrt")) is None:
                continue
            aft, ch = num(x["stkrt"]), num(x.get("stkrt_irds")) or 0
            L.append({k2: v for k2, v in {"s": s, "m": r["flr_nm"].strip(), "n": r["corp_name"], "a": None if abs(aft - ch) < 0.01 else round(aft - ch, 2), "b": aft,
                                          "d": f"{int(r['rcept_dt'][4:6])}/{int(r['rcept_dt'][6:])}", "x": re.sub(r"\s+", " ", x.get("report_resn") or "").strip(" -")[:30],
                                          "u": f"https://dart.fss.or.kr/dsaf001/main.do?rcpNo={r['rcept_no']}"}.items() if v not in (None, "")})
        part = b > t
        if part and not L:  # 월요일 아침처럼 이번 주 보고가 아직 없으면 지난주가 맨 위
            continue
        out.append({"wk": f"{a.month}/{a.day}~{b.month}/{b.day}", "d": (t if part else b + pd.Timedelta(days=1)).strftime("%Y-%m-%d"), "all_n": len(W),
                    "n": sum(1 for x in L if x["s"] != "참고"), "rows": L, "src": "dart", "upd": now_kst().strftime("%m/%d %H:%M"),
                    "u": "https://dart.fss.or.kr/dsab007/main.do", **({"part": 1} if part else {})})
    return out


def collect():
    out = {}
    sy = load_yaml("stocks.yaml")
    for h in [x for k in ("holdings", "watchlist", "joint") for x in (sy.get(k) or [])]:
        if h.get("market", "KR") != "KR" or h.get("data_code"):
            continue
        code = str(h["code"])
        try:
            out[code] = company(code)
        except Exception as e:  # noqa: BLE001
            REPORT.fail(f"주요 주주 {h['name']}", f"{type(e).__name__}: {e}")
            continue
        try:
            out[code]["insider"] = insider(code)
        except Exception as e:  # noqa: BLE001
            REPORT.block("내부자 거래", f"{h['name']}: {str(e)[:60]}")
    write_json(CACHE / "insider_docs.json", dict(sorted(DOCS.items())[-3000:]))
    REPORT.success("주요 주주 지분 변화")
    return {"updated_at": now_kst().strftime("%Y-%m-%d %H:%M"), "companies": out,
            "source": "OpenDART 주식등의 대량보유상황보고 (5% 이상 주주, 1%p 이상 변동 시 공시)"}


def _test():
    """python holders.py --test — DART 없이 가짜 응답으로 market5 · side5 확인."""
    assert [side5(x) for x in ("미래에셋자산운용", "FIL LIMITED", "국민연금공단", "J.P.Morgan Securities plc", "제이피모간자산운용코리아", "홍길동", "삼성전자", "피델리티매니지먼트앤리서치컴퍼니엘엘씨", "미리캐피탈매니지먼트엘엘씨")] == [
        "국내", "해외", "참고", "참고", "해외", None, None, "해외", "해외"]
    import os
    os.environ.setdefault("DART_KEY", "test")

    class R:
        def __init__(s, j):
            s.j = j

        def json(s):
            return s.j
    L = [{"corp_code": "1", "corp_name": "가회사", "flr_nm": "미래에셋자산운용", "rcept_no": "a1", "rcept_dt": "20261208"},
         {"corp_code": "2", "corp_name": "나회사", "flr_nm": "FIL LIMITED", "rcept_no": "b1", "rcept_dt": "20261214"},
         {"corp_code": "3", "corp_name": "다회사", "flr_nm": "홍길동", "rcept_no": "c1", "rcept_dt": "20261209"}]
    M = {"1": [{"rcept_no": "a1", "stkrt": "5.10", "stkrt_irds": "0.28", "report_resn": "단순투자"}], "2": [{"rcept_no": "b1", "stkrt": "5.08", "stkrt_irds": "5.08"}]}
    old, calls = HTTP.get, []
    HTTP.get = lambda u, params=None, **k: (calls.append(u), R({"status": "000", "total_page": 1, "list": L}) if "list.json" in u else R({"status": "000", "list": M[params["corp_code"]]}))[1]
    try:
        w = market5(2, "2026-12-14")
    finally:
        HTTP.get = old
    assert [x["wk"] for x in w] == ["12/14~12/20", "12/7~12/13"] and w[0].get("part") and not w[1].get("part") and w[1]["d"] == "2026-12-14", w
    assert w[0]["rows"][0]["s"] == "해외" and "a" not in w[0]["rows"][0] and w[0]["rows"][0]["b"] == 5.08, w[0]  # 🆕 새로 5%
    assert w[1]["all_n"] == 2 and w[1]["n"] == 1 and w[1]["rows"][0]["a"] == 4.82 and w[1]["rows"][0]["d"] == "12/8", w[1]  # 홍길동 = 안 셈
    assert sum("majorstock" in c for c in calls) == 2  # 회사·개인 보고는 회사별 조회도 안 함
    print("ok")


if __name__ == "__main__":
    import sys
    if "--test" in sys.argv:
        _test()
