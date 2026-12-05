"""🚗 산업 탭: 현대차·기아 월별 글로벌 도매판매 — DART '영업(잠정)실적(공정공시)' 월 판매 공시 (매달 1~2일 오후) → site/data/autosales.json
공시 한 건에 이번 달·지난달·작년 같은 달·올해 누적이 다 있어서, 처음 한 번 최근 3년 치 공시를 읽으면 약 4년 치가 채워진다.
그 뒤에는 최근 40일 공시만 본다. 숫자는 cache/autosales.json 에 쌓는다 (그달 공시 값 > 다음 달 공시의 '전기실적' 값)."""
import io
import re
import sys
import zipfile
from datetime import date, timedelta

from common import CACHE, HTTP, REPORT, now_kst, read_json, write_json

CARS = {"005380": "현대차", "000270": "기아"}
ROWS = {"dom": r"판매대수\(내수\)|국내|내수", "ovs": r"판매대수\(해외\)|해외", "spc": r"판매대수\(특수\)|특수", "tot": r"계|합계"}


def _rows(x):
    """공시 문서(DART XML 의 TD·TE·TU 든 화면 HTML 의 td 든) → 표 줄마다 [칸 글자, …]"""
    return [[re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", c)).strip() for _, c in re.findall(r"<(T[DHEU])\b[^>]*>(.*?)</\1\s*>", tr, re.S | re.I)]
            for tr in re.findall(r"<TR\b[^>]*>(.*?)</TR\s*>", x, re.S | re.I)]


def parse_sales(rows):
    """표 줄들 → {ym, cur{dom,ovs,spc,tot}, prev{…} 지난달, ly{…} 작년 같은 달, ytd, ytd_ly} — 월 판매 공시가 아니면 None.
    칸 순서가 해마다 다름 (2023 현대차 = 5칸, 2026 기아 = '흑자전환' 칸 포함) → 머리 줄에서 '당기실적·전기실적·전년동기실적' 칸 위치를 찾아 그 칸만 읽음."""
    num = lambda s: int(s.replace(",", "")) if re.fullmatch(r"[\d,]+", s or "") else None  # noqa: E731
    at = lambda r, i: num(r[i]) if i is not None and i < len(r) else None  # noqa: E731
    ym, mode, col = None, None, {}
    cur, prev, ly, ytd, ytd_ly = {}, {}, {}, {}, {}
    for r in rows:
        sq = [c.replace(" ", "") for c in r]
        j = " ".join(r)
        if sq and re.search(r"단위:대", sq[0]):  # 판매 표 머리 줄 (매출액 표는 '백만원')
            pos = lambda p: next((i for i, c in enumerate(sq) if p in c), None)  # noqa: E731
            if "당기실적" in j:
                m = re.search(r"당기실적\s*\(\s*'?(\d{2}|\d{4})\s*[.년]\s*(\d{1,2})\s*월", j)
                if m:
                    y = int(m.group(1))
                    ym = f"{2000 + y if y < 100 else y}-{int(m.group(2)):02d}"
                mode, col = "m", {"cur": pos("당기실적"), "prev": pos("전기실적"), "ly": pos("전년동기실적")}
            elif "당기누적" in j:
                mode, col = "c", {"cur": pos("당기누적"), "ly": pos("전년동기누적")}
            continue
        k = next((k for k, p in ROWS.items() if sq and re.fullmatch(p, sq[0])), None)
        if not k or not mode:
            continue
        if mode == "m" and k not in cur and at(r, col["cur"]) is not None:
            cur[k], prev[k], ly[k] = at(r, col["cur"]), at(r, col["prev"]), at(r, col["ly"])
        elif mode == "c" and k not in ytd:
            ytd[k], ytd_ly[k] = at(r, col["cur"]), at(r, col["ly"])
    prev, ly = ({k: v for k, v in x.items() if v is not None} for x in (prev, ly))
    if not ym or any(cur.get(k) is None for k in ("tot", "dom", "ovs")):
        return None
    if abs(cur["dom"] + cur["ovs"] + cur.get("spc", 0) - cur["tot"]) > 2:  # 칸을 잘못 읽었으면 버림
        return None
    return {"ym": ym, "cur": cur, "prev": prev, "ly": ly, "ytd": ytd.get("tot"), "ytd_ly": ytd_ly.get("tot")}


def _ym_add(ym, k):
    y, m = int(ym[:4]), int(ym[5:])
    m += k
    return f"{y + (m - 1) // 12}-{(m - 1) % 12 + 1:02d}"


def _filings(code, days):
    import kr_stock
    end, out, page = now_kst(), [], 1
    while True:
        j = HTTP.get("https://opendart.fss.or.kr/api/list.json",
                     params={"crtfc_key": kr_stock.dart_key(), "corp_code": kr_stock.corp_code(code), "pblntf_ty": "I", "page_count": 100, "page_no": page,
                             "bgn_de": (end - timedelta(days=days)).strftime("%Y%m%d"), "end_de": end.strftime("%Y%m%d")}).json()
        out += [r for r in j.get("list") or [] if "영업" in r.get("report_nm", "") and "잠정" in r.get("report_nm", "") and "연결" not in r.get("report_nm", "")]
        if page >= int(j.get("total_page") or 1):
            return out
        page += 1


ALT = []  # 이번 갱신에서 OpenDART 원문 대신 공시 화면으로 읽은 까닭들
VIEW = re.compile(r'viewDoc\("(\d+)",\s*"(\d+)",\s*"(\d*)",\s*"(\d*)",\s*"(\d*)",\s*"([^"]*)"')


def _dart_msg(b):
    """OpenDART 오류 글(XML·JSON) → 'OpenDART 020 요청 제한을 초과하였습니다.' 처럼 짧게 (키는 이 글에 없음)."""
    t = b[:400].decode("utf-8", "ignore")
    s, m = re.search(r"status\W+(\d{3})", t), re.search(r'message\W+([^<"]+)', t)
    return f"OpenDART {s.group(1) if s else '?'} {m.group(1).strip() if m else t[:40].strip()}"


def _viewer(rcept_no):
    """DART 공시 화면(dart.fss.or.kr, 키 없이 누구나 보는 화면) 본문 HTML — 같은 공시의 같은 표."""
    m = VIEW.search(HTTP.get(f"https://dart.fss.or.kr/dsaf001/main.do?rcpNo={rcept_no}").text)
    if not m:
        raise RuntimeError("DART 공시 화면에서 문서 번호를 못 찾음")
    return HTTP.get("https://dart.fss.or.kr/report/viewer.do", params=dict(zip(("rcpNo", "dcmNo", "eleId", "offset", "length", "dtd"), m.groups()))).text


def _doc(rcept_no):
    """공시 표 줄들: OpenDART 원문 zip → 안 되면 DART 공시 화면에서 (둘 다 안 되면 오류)."""
    import kr_stock
    try:
        r = HTTP.get("https://opendart.fss.or.kr/api/document.xml", params={"crtfc_key": kr_stock.dart_key(), "rcept_no": rcept_no})
        if r.content[:2] != b"PK":  # 020 요청 제한·014 파일 없음 등은 zip 대신 짧은 오류 글이 옴 (12/5 'File is not a zip file')
            raise ValueError(_dart_msg(r.content))
        z = zipfile.ZipFile(io.BytesIO(r.content))
        return _rows(z.read(z.namelist()[0]).decode("utf-8", "ignore"))
    except Exception as e:  # noqa: BLE001
        ALT.append(re.sub(r"crtfc_key=[^&\s]+", "crtfc_key=***", str(e))[:60])  # 오류 글에 주소(키)가 붙어 와도 공개 기록엔 안 남게
        return _rows(_viewer(rcept_no))


def collect():
    db = read_json(CACHE / "autosales.json") or {}
    fresh = db.get("v") != 2  # v2 (11/3): 늦게 나온 공시가 고친 숫자(전기·전년동기)를 쓰도록 → 한 번 처음부터 다시 읽음
    db["v"] = 2
    bad = []
    try:
        for code, nm in CARS.items():
            d = db.setdefault(code, {"months": {}, "seen": []})
            if not d["months"] or fresh:
                d["seen"], d["months"] = [], {}  # 처음부터 다시 (11/3 첫 실행은 칸 나누기를 잘못해 38건 모두 놓침)
            # 처음 한 번은 3년 치 · 2021년 1월이 없으면 22년 1월 공시부터 한 번 더 (그 공시의 '전년동기' = 21년 같은 달 — 사용자 12/2 증권사 그림처럼 21년부터)
            back = bool(d["months"]) and min(d["months"]) > "2021-01"
            days = (now_kst().date() - date(2021, 12, 20)).days if back else 40 if len(d["months"]) > 24 else 365 * 3 + 40
            miss = 0
            for f in sorted(_filings(code, days), key=lambda r: r["rcept_dt"]):
                if f["rcept_no"] in d["seen"]:
                    continue
                try:
                    p = parse_sales(_doc(f["rcept_no"]))
                except Exception as e:  # noqa: BLE001 - 두 길 다 안 된 공시만 건너뜀 (다음 갱신 때 다시) → 읽은 것은 저장
                    bad.append(f"{f['rcept_dt']} {type(e).__name__}: {re.sub(r'crtfc_key=[^&\s]+', 'crtfc_key=***', str(e))[:50]}")
                    continue
                if not p:
                    miss += 1
                    continue  # 분기 잠정실적 등 다른 공시 — seen 에 안 넣어 읽는 법을 고치면 다시 읽음
                d["seen"].append(f["rcept_no"])
                M = d["months"]  # 공시는 날짜 순으로 읽으니 나중 공시(회사가 고친 값)가 덮어씀 — 예: 현대차 25년 10월 351,753 → 1년 뒤 공시 352,083
                old = back and p["ym"] < (d.get("last") or {}).get("ym", "")  # 옛 공시를 채우는 중: 이미 있는 달(나중 공시가 고친 값)은 덮지 않음
                for ym, v, src in ((p["ym"], p["cur"], "공시"), (_ym_add(p["ym"], -1), p["prev"], "다음 공시(고친 값)"), (_ym_add(p["ym"], -12), p["ly"], "다음 공시(고친 값)")):
                    if v.get("tot") and not (old and ym in M):
                        M[ym] = {**v, "src": src}
                if not old:
                    d["last"] = {"ym": p["ym"], "date": f"{f['rcept_dt'][:4]}-{f['rcept_dt'][4:6]}-{f['rcept_dt'][6:]}", "ytd": p["ytd"], "ytd_ly": p["ytd_ly"],
                                 "url": f"https://dart.fss.or.kr/dsaf001/main.do?rcpNo={f['rcept_no']}"}
            print(f"  월 판매 {nm}: {len(d['months'])}개월 · 못 읽은 공시 {miss}건")
        if not any(db[c]["months"] for c in CARS):
            raise ValueError("판매 공시를 하나도 못 읽음 — 표 모양이 바뀌었는지 확인")
        write_json(CACHE / "autosales.json", db)
        REPORT.success("현대차·기아 월 판매 (DART)")
        if ALT:
            REPORT.block("OpenDART 공시 원문", f"월 판매 공시 {len(ALT)}건 원문 대신 DART 공시 화면으로 읽음 ({ALT[0]})")
        if bad:
            REPORT.block("현대차·기아 월 판매 (DART)", f"공시 {len(bad)}건 못 읽음 — 다음 갱신 때 다시 ({bad[0]})")
    except RuntimeError as e:  # 내 컴퓨터엔 DART 키가 없음 → 쌓아 둔 값으로
        print("  월 판매: 건너뜀 —", str(e)[:60])
    except Exception as e:  # noqa: BLE001
        REPORT.fail("현대차·기아 월 판매 (DART)", str(e)[:80])
    return {"updated_at": now_kst().strftime("%Y-%m-%d %H:%M"), "src": "DART 영업(잠정)실적(공정공시) 월 판매 — 도매(공장 출고) 기준",
            "cars": [{"code": c, "name": CARS[c], "last": db.get(c, {}).get("last"),
                      "months": [[ym, v.get("dom"), v.get("ovs"), v.get("spc"), v.get("tot")] for ym, v in sorted((db.get(c, {}).get("months") or {}).items())]}
                     for c in CARS]}


if __name__ == "__main__":
    if sys.argv[1:2] == ["--test"]:  # 자체 점검: 기아 2026년 10월(흑자전환 칸 있음)·현대차 2023년 9월(5칸) 표 모양 그대로
        T = lambda rows: "".join("<TR>" + "".join(f"<TD><P>{c}</P></TD>" for c in r.split("|")) + "</TR>" for r in rows)  # noqa: E731
        kia = T(["구분 (단위:대,%)|당기실적<BR/>('26.10 월)|전기실적 ('26.9월)|전기대비 증감율 (%)|흑자적자전환여부|전년동기 실적 ('25.10 월)|전년동기대비증감율 (%)|흑자적자전환여부",
                 "판매대수(내수)|51,007|45,705|+11.6|-|40,001|+27.5|-", "판매대수(해외)|239,308|236,125|+1.3|-|223,215|+7.2|-",
                 "판매대수(특수)|904|745|+21.3|-|801|+12.9|-", "계|291,219|282,575|+3.1|-|264,017|+10.3|-",
                 "구분 (단위:대,%)|당기누적 ('26.10 월)|-|-|-|전년동기누적 ('25.10 월)|전년동기누적대비 증감율(%)|-",
                 "판매대수(내수)|487,308|-|-|-|453,943|+7.4|-", "판매대수(해외)|2,276,335|-|-|-|2,178,349|+4.5|-",
                 "판매대수(특수)|6,311|-|-|-|4,398|+43.5|-", "계|2,769,954|-|-|-|2,636,690|+5.1|-"])
        p = parse_sales(_rows(kia))
        assert p["ym"] == "2026-10" and p["cur"] == {"dom": 51007, "ovs": 239308, "spc": 904, "tot": 291219}, p
        assert p["prev"]["tot"] == 282575 and p["ly"]["tot"] == 264017 and p["ytd"] == 2769954 and p["ytd_ly"] == 2636690, p
        hmc = T(["구분|당기실적|전기실적|전기대비증감율(%)|전년동기실적|전년동기대비증감율(%)", "매출액|당해실적|-|-|-|-",  # 위쪽 매출액 표는 건너뜀
                 "구분(단위:대,%)|당기실적 (2023년9월)|전기실적 (2023년8월)|전기대비 증감율(%)|전년동기실적 (2022년9월)|전년동기 대비 증감율(%)",
                 "국내|53,911|55,555|-3.0|56,910|-5.3", "해외|303,240|296,115|2.4|300,645|0.9", "계|357,151|351,670|1.6|357,555|-0.1",
                 "구분(단위:대,%)|당기누적 (2023년1월~9월)|-|-|전년동기누적 (2022년1월~9월)|전년동기 누적대비 증감율(%)",
                 "국내|563,519|-|-|496,835|13.4", "해외|2,563,482|-|-|2,407,216|6.5", "계|3,127,001|-|-|2,904,051|7.7"])
        p = parse_sales(_rows(hmc))
        assert p["ym"] == "2023-09" and p["cur"] == {"dom": 53911, "ovs": 303240, "tot": 357151} and p["prev"]["tot"] == 351670 and p["ly"]["dom"] == 56910, p
        assert p["ytd"] == 3127001 and p["ytd_ly"] == 2904051, p
        assert parse_sales(_rows(T(["매출액|당해실적|1,000"]))) is None and _ym_add("2026-01", -1) == "2025-12" and _ym_add("2026-10", -12) == "2025-10"
        # zip 대신 오는 OpenDART 오류 글 (XML·JSON) · 공시 화면의 문서 번호 (12/5 기아 11월 공시 화면 그대로)
        xml = '<?xml version="1.0" encoding="UTF-8"?><result><status>020</status><message>요청 제한을 초과하였습니다.</message></result>'.encode()
        assert _dart_msg(xml) == "OpenDART 020 요청 제한을 초과하였습니다.", _dart_msg(xml)
        assert _dart_msg('{"status":"014","message":"파일이 존재하지 않습니다."}'.encode()) == "OpenDART 014 파일이 존재하지 않습니다."
        assert VIEW.search('viewDoc(rcpNo, dcmNo);\n viewDoc("20261201800588", "11685461", "0", "0", "0", "HTML", "");').groups() == (
            "20261201800588", "11685461", "0", "0", "0", "HTML")
        for f in sys.argv[2:]:  # 실제 공시 화면 HTML 로도 확인: python autosales.py --test a.html b.html
            print(f[-14:], parse_sales(_rows(open(f, encoding="utf-8").read())))
        print("ok")
    else:
        from common import DATA
        write_json(DATA / "autosales.json", collect())
        print(REPORT.failures or "ok")
