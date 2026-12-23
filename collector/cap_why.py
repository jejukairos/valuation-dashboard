"""💬 시총이 크게 오르거나 빠진 회사마다 '왜' 한 줄 (사용자 2026-12-22 "오르거나 내린 이유를 가장 확률 높은 근거 1개를 짧은 문장으로 · 조잡해 보이지 않게").
구글 뉴스 제목 '○○, △△에 급등'에서 △△ 만 떼어, 가장 많은 언론사가 댄 이유 하나 → feed.json 줄의 why {t, s 언론사, u, d, n 몇 곳}.
기사가 없으면 업종이 같이 움직였는지 봄. 그것도 아니면 비워 둠 (지어내지 않음). feed.py 가 부름.   python collector/cap_why.py --test"""
import re
import sys
import time
import xml.etree.ElementTree as ET
from datetime import timedelta
from email.utils import parsedate_to_datetime

from common import HTTP, KST, now_kst

SPAN = {"1주": 9, "1개월": 35, "3개월": 95, "6개월": 95}  # 그 기간 거래일 → 달력 날
UP, DN = r"급등|급반등|강세|상승|상한가|신고가|껑충|들썩|오름세|훈풍|쑥|뛴|뛰|↑|上", r"급락|약세|하락|하한가|신저가|내림세|빠졌|빠져|털썩|추락|↓|下"
CAUSE = re.compile(r"기대|우려|계약|협력|소식|수혜|복귀|수주|실적|목표가|임상|승인|특허|기술이전|기술수출|수출|지분|경쟁|테마|발표|전망|추격|증자|발행|규제|사고|해킹|공급|인수|합병|매각|투자|흑자|적자|부진|호조|금리|유가|환율|관세|정책|개편|개선|환원|배당|공매도|블록딜|오버행|차익")
EMPTY = re.compile(r"특별한|뚜렷한|이유|왜\b|장중|장 ?초반|개장|마감|거래일|연속|순매수|만에|신고가|하루|또 |시장서|\d원|주가")
JOSA = r"(?:에도|에|으로|로|속|…|⋯|\.{2,})"


EV = {True: r"공급 ?계약|수주|기술이전|기술수출|품목허가|승인|자사주|무상증자|흑자 ?전환|목표(?:주)?가 상향", False: r"블록딜|유상증자|[CE]B 발행|교환사채|전환사채|오버행|보호예수|과징금|소송|적자|어닝 ?쇼크|목표(?:주)?가 하향|거래정지"}  # '급락' 말 없이 나온 큰일 → '(추정)'
STOCK = re.compile(r"특징주|주가|급등|급락|급반등|강세|약세|상한가|하한가|신고가|신저가|\d ?%|테마")  # 주가 이야기를 하는 제목
COMMON = set("기대 기대감 우려 소식 계약 협력 확대 전망 수혜 추진 발표 사업 성장 투자 테마 강세 약세 규모 관련 증권사 따른 기업 시장 상승 하락 가능성 수요 효과 호재 악재".split())


def clean(t):
    t = re.sub(r"\[[^\]]*\]|\([^)]*\)|[‘’'\"“”`]", " ", t)
    for a, b in (("中", "중국 "), ("美", "미국 "), ("日", "일본 "), ("株", "주")):
        t = t.replace(a, b)
    return re.sub(r"\s+", " ", t).strip()


def name_re(name):
    return rf"(?<![가-힣A-Za-z0-9]){re.escape(name)}(?![가-힣A-Za-z0-9])"


def reason(title, name, up):
    """기사 제목 하나 → 이유 글 (없으면 None). 회사 이름이 딱 그 이름일 때만 ('우리기술투자'는 '우리기술'이 아님), 방향이 반대인 제목은 버림."""
    t, nm = clean(title), name_re(name)
    mv, op = (UP, DN) if up else (DN, UP)
    if not re.search(nm, t, re.I) or not re.search(mv, t) or re.search(op, t):
        return None
    if m := re.search(rf"{re.escape(name)}\s*-\s*(.+?)\s*테마 (?:상승|하락)세", t, re.I):
        return f"{m[1].strip()} 테마 {'강세' if up else '약세'}"
    for p in (rf"^{nm}[^,…⋯]{{0,14}}?(?:,|…|⋯|\.{{2,}}|\s)\s*(.{{4,40}}){JOSA}(?=[\s,.…⋯]).{{0,22}}?(?:{mv})", rf"^([^,|]{{4,34}}){JOSA}(?=[\s,.…⋯]).*?{nm}.*?(?:{mv})"):  # 앞 = '회사, 이유에 급등' · 뒤 = '이유에 … 회사 급등' (쉼표가 있으면 주어가 다른 회사)
        if (m := re.search(p, t, re.I)) and CAUSE.search(m[1]) and not EMPTY.search(m[1]) and not re.search(nm, m[1], re.I):
            w = re.sub(r"에\s+\S*주\s+(?:강세|급등|상승|급락|약세).*$", "", m[1])  # 'AI 해킹 우려에 보안주 강세 지(속)' → 'AI 해킹 우려'
            return re.sub(r"(?<=[가-힣])으$", "", w.strip(" ,·-.…⋯"))
    return None


def words(w):
    """이유 글의 알맹이 낱말 (조사·흔한 말 뺌) — 같은 이유를 댄 기사끼리 묶는 데 씀."""
    T = (re.sub(r"(?:에서|으로|에|의|와|과|로|을|를|이|가|은|는|도)$", "", x) if len(x) > 2 else x for x in re.findall(r"[가-힣A-Za-z0-9]{2,}", w))
    return {x.lower() for x in T if len(x) > 1 and x not in COMMON}


def pick(rows, name, up):
    """[{t 제목, s, u, d}] → 같은 낱말이 든 이유를 가장 많은 언론사가 댄 것 하나 (같은 수면 더 최근). '○○ 테마 강세'는 다른 이유가 없을 때만.
    이유 기사가 없으면 큰일(블록딜·수주 …) 기사 제목 앞 토막 + g=1 (화면에 '추정')."""
    L = [{**r, "w": w, "k": words(w)} for r in rows if (w := reason(r["t"], name, up))]
    L = [r for r in L if not r["w"].endswith(("테마 강세", "테마 약세"))] or L
    L = [r for r in L if STOCK.search(r["t"]) or any(x is not r and x["s"] != r["s"] and x["k"] & r["k"] for x in L)]  # 주가 기사가 아닌데 한 곳만 쓴 이유는 뺌 ('… 육성↑')
    if L:
        N = lambda r: len({x["s"] for x in L if x is r or x["k"] & r["k"]})  # noqa: E731
        top = max(map(N, L))
        b = max((r for r in L if N(r) == top), key=lambda r: (8 <= len(r["w"]) <= 26, sum(len(x["k"] & r["k"]) for x in L), r["d"]))
        return {"t": b["w"], "s": b["s"], "u": b["u"], "d": b["d"], "n": top}
    for r in sorted(rows, key=lambda r: r["d"], reverse=True):
        w = re.split(r"…|⋯|\.{2,}|\?|\|", clean(r["t"]))[0].strip(" ,·-")
        if re.search(name_re(name), w, re.I) and re.search(EV[up], w) and len(w) <= 36 and not re.search(DN if up else UP, clean(r["t"])):
            return {"t": w, "s": r["s"], "u": r["u"], "d": r["d"], "n": 1, "g": 1}
    return None

def fetch(name, up, days):
    q = f'"{name}" ({"특징주 OR 급등 OR 강세 OR 상승 OR 수주 OR 계약" if up else "특징주 OR 급락 OR 약세 OR 하락 OR 블록딜 OR 유상증자 OR 발행 OR 적자"}) when:{days}d'
    r, out = HTTP.get("https://news.google.com/rss/search", params={"q": q, "hl": "ko", "gl": "KR", "ceid": "KR:ko"}, timeout=15), []
    for it in ET.fromstring(r.content).findall("./channel/item"):
        s, t = it.findtext("source") or "", it.findtext("title") or ""
        while s and t.endswith(" - " + s):
            t = t[: -len(s) - 3]
        out.append({"t": t, "s": s, "u": it.findtext("link"), "d": parsedate_to_datetime(it.findtext("pubDate")).astimezone(KST).strftime("%Y-%m-%d")})
    return out


def attach(items, prev, get=fetch):
    """새 소식 시총 줄에 why 를 붙임. 이미 찾은 건 다시 안 물음 · 못 찾은 줄은 이틀 동안만 다시 물음 (기사가 늦게 나옴)."""
    old = {(x["d"], x["t"]): x["why"] for x in prev or [] if x.get("why")}
    seen = set()  # 한 회사가 업종 두 곳에 나오면 이유는 첫 줄에만
    new, got, bad = (now_kst() - timedelta(days=2)).strftime("%Y-%m-%d"), {}, 0
    for x in items:
        m, nm = re.search(r"\((1주|1개월|3개월|6개월)[^)]*?시총 ([+-]\d+)%", x["t"]), x.get("nm") or x.get("name")
        if "시총" not in x["k"] or not m or not nm or int(m[2]) == 0 or (x["d"], nm) in seen:
            continue
        seen.add((x["d"], nm))
        p, k = int(m[2]), (nm, int(m[2]) > 0, SPAN[m[1]])
        w = old.get((x["d"], x["t"]))
        if (not w or not w.get("u")) and x["d"] >= new and bad < 3:  # 세 번 막히면 그만 물음
            if k not in got:
                try:
                    got[k] = pick(get(*k), *k[:2])
                    time.sleep(0.4)
                except Exception as e:  # noqa: BLE001 - 뉴스를 못 받아도 새 소식은 그대로
                    got[k], bad = None, bad + 1
                    print(f"  💬 {nm}: {str(e)[:60]}")
            w = got[k] or w
        if not w and (md := re.search(r"업종 가운데 ([+-]\d+)%", x["t"])) and int(md[1]) * p > 0 and abs(int(md[1])) >= max(3, abs(p) / 2):
            w = {"t": f"업종이 같이 {'오름' if p > 0 else '내림'} (업종 가운데 {md[1]}%)"}
        if w:
            x["why"] = w
    return items


def _test():
    R = lambda t, n, u=True: reason(t, n, u)  # noqa: E731
    assert R("[특징주] 안랩, 해킹 사고에 보안 투자 기대.. 17%대 '급등'", "안랩") == "해킹 사고에 보안 투자 기대"
    assert R("[특징주] 지투지바이오, 中 제약사와 플랫폼 평가 계약에 급등", "지투지바이오") == "중국 제약사와 플랫폼 평가 계약"
    assert R("조원태 회장 지분 추격에 한진칼 주가 급락…하루만에 16% 빠졌다", "한진칼", False) == "조원태 회장 지분 추격"
    assert R("특징주, 엑스게이트-양자암호/양자컴퓨팅 테마 상승세에 7.19% ↑", "엑스게이트") == "양자암호/양자컴퓨팅 테마 강세"
    assert R("[ET특징주] 양자컴퓨팅 위협에 비트코인 가격 급락…우리기술투자 등 관련주 급락", "우리기술", False) is None  # 다른 회사
    assert R("[특징주] 로보티즈, 특별한 공시 없이 장중 6%대 약세", "로보티즈", False) is None and R("조원태 회장 지분 추격에 한진칼 주가 급락", "한진칼") is None  # 이유 없음 · 방향 반대
    assert R("[특징주] 엔키화이트햇, AI 해킹 우려에 보안주 강세 지속에 급등", "엔키화이트햇") == "AI 해킹 우려"
    N = now_kst().strftime("%Y-%m-%d")
    assert pick([{"t": "롯데지주, 바이오 사업 8830억원 투자 성과에 육성↑", "s": "A", "u": "a", "d": N}], "롯데지주", True) is None
    rows = [{"t": t, "s": s, "u": s, "d": N} for t, s in (("[특징주] 안랩, 해킹 사고에 보안 투자 기대.. 급등", "A"), ("[특징주] 안랩, 해킹 사고에 보안 수요 확대 기대…17% 급등", "B"), ("안랩, 새 계약 소식에 강세", "C"))]
    assert pick(rows, "안랩", True)["n"] == 2
    assert reason("[특징주] 메타바이오메드, 지투지바이오 경영권 인수 추진에 상한가", "지투지바이오", True) is None  # 주어가 다른 회사
    assert pick([{"t": "알리페이, 또 카카오페이 EB 발행…골드만삭스의 블록딜 우회로", "s": "A", "u": "a", "d": N}], "카카오페이", False)["g"] == 1
    it = lambda t: {"d": N, "k": "🏁 시총", "t": t, "nm": "안랩"}  # noqa: E731
    a = attach([it("가: 안랩 7위 → 6위 (1주 · 시총 +23% (업종 가운데 -0%))"), {**it("가: HDC 7위 → 6위 (1개월 · 시총 +16% (업종 가운데 +12%))"), "nm": "HDC"}], [], lambda n, u, d: rows if d == 9 else [])
    assert a[0]["why"]["u"] and a[1]["why"] == {"t": "업종이 같이 오름 (업종 가운데 +12%)"}
    assert "why" not in attach([it("가: 안랩 (1주 · 시총 -12% (업종 가운데 +5%))")], [], lambda *k: [])[0]
    print("ok")


if __name__ == "__main__":
    _test()
