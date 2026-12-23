"""📚 리포트 서재 (사용자 12/22 "산업 공부할 때 리포트를 종목별·산업별로 모아 놓고 · 쪽수로 심층 구분 · 증권사·애널리스트·날짜 · 같은 사람 것은 모아서") → site/data/rep_lib.json.
지우지 않고 계속 쌓음 — rep_day.json (텔레그램 채널 7일, PC 매시간 · 쪽수 있음) + reports.json (한경: 내 종목 1년 · 산업 6개월, 쪽수는 산업만)
  + tg_reports.json · tg_api.json (채널 글 가운데 증권사 이름이 있는 내 종목 리포트 — 한경에 없는 삼성·KB·NH·키움·하나 등, 12/22) 를 갱신 때마다 합침.
줄 = [날짜, 종목코드, 회사, 업종, 제목, 증권사, 애널리스트, 쪽수, 링크, 표시] · 표시: i 산업 리포트 · n 이닛 · u 대학 · p PDF 링크 · s 요약 글만 (제목이 없어 목표가로 적음)
링크만 (PDF 파일은 안 올림 — 저작권 · 공개 저장소)."""
import re
from datetime import date
from difflib import SequenceMatcher

from common import DATA, load_yaml, now_kst, read_json, write_json

D, CODE, CO, IND, T, FIRM, WHO, PG, U, F = range(10)
FN = {"하이투자증권": "iM증권", "IM증권": "iM증권", "하나금융투자": "하나증권", "신한금융투자": "신한투자증권", "이베스트투자증권": "LS증권", "DS증권": "DS투자증권", "한국": "한국투자증권",
      "한투증권": "한국투자증권", "DAISHINSECURITIES": "대신증권", "EUGENEFN.COM": "유진투자증권", "SAMSUNGSECURITIES": "삼성증권", "한국IR협의회기업리서치센터": "한국IR협의회", "DAOL투자증권": "다올투자증권"}  # 같은 곳 다른 이름
CH = {"ked_epic_ai", "HanaResearch", "aethersemiconductor", "aethersemiresearch", "bumgore", "bornlupin", "aicorporateanalysisdeepdive", "report_figure_by_offset", "DOC_POOL", "YoungTiger_stock"}  # 리포트 글이 있는 채널만 (실적·콜 요약 채널은 뺌)
FOREIGN = {"aethersemiconductor", "aethersemiresearch", "bumgore", "bornlupin"}  # 해외 증권사 리포트 요약 채널
LISTY = re.compile(r"Weekly Hot|유망종목|실시간|컨콜|어닝콜|컨퍼런스|Conference|모닝|Morning|데일리|Daily|시황|보고서$|설문")


def firm(f):
    return FN.get(re.sub(r"\s", "", f or "").upper(), (f or "").strip())


def _nt(t):
    """맞춰 볼 제목: '삼양식품(003230) '·'반도체 (Overweight) - '·'[…]' 앞머리와 기호를 뺌."""
    s = re.sub(r"^(?:\[[^\]]*\]\s*)*(?:[^()]{1,20}\([^)]*\)\s*[-–:]?\s*)?", "", t or "")
    s = re.sub(r"[\W_]+", "", s)
    return s if len(s) >= 4 else re.sub(r"[\W_]+", "", t or "")


def same(a, b):
    """같은 리포트인가 (날짜는 부르는 쪽이 앞뒤 3일로 거름)."""
    if (a[FIRM] and b[FIRM] and a[FIRM] != b[FIRM]) or (a[CODE] or a[CO]) != (b[CODE] or b[CO]) or (a[PG] and b[PG] and abs(a[PG] - b[PG]) > 1):
        return False
    if a[CODE] and a[FIRM] and a[FIRM] == b[FIRM] and (a[D] == b[D] or "s" in a[F] + b[F]):
        return True  # 같은 날(요약 글은 며칠 뒤 올라옴) 같은 증권사가 같은 종목 = 한 리포트 (제목이 채널마다 달라서)
    x, y = _nt(a[T]), _nt(b[T])
    return (min(len(x), len(y)) >= 6 and (x in y or y in x)) or SequenceMatcher(None, x, y, autojunk=False).find_longest_match(0, len(x), 0, len(y)).size >= 12


def merge(old, new):
    """같은 리포트 → 한 줄: 쪽수 큰 쪽 · PDF 링크가 있는 쪽 · 빈 칸은 채움 · 표시는 합침."""
    out = list(old)
    for i in (CODE, CO, IND, FIRM, WHO):
        out[i] = out[i] or new[i]
    out[PG] = new[PG] if new[PG] and new[U] == old[U] else max(old[PG] or 0, new[PG] or 0)  # 같은 글이면 다시 센 쪽수가 맞음 (모닝 묶음 16쪽 → 그 회사 3쪽)
    if "p" in new[F] and "p" not in old[F] or not out[U]:
        out[U] = new[U]
    os, ns = "s" in old[F], "s" in new[F]
    ko = [bool(re.search("[가-힣]", x[T])) for x in (old, new)]
    if ko[0] != ko[1] and "p" in old[F] and "p" in new[F]:  # 영문판 + 한글판 → 한글판 제목·링크·쪽수 (사용자 12/23)
        k = old if ko[0] else new
        return [*out[:D], min(old[D], new[D]), *out[D + 1:T], k[T], *out[T + 1:PG], k[PG] or out[PG], k[U], "".join(sorted(set(old[F]) | set(new[F])))]
    if (os and not ns) or (os == ns and len(new[T]) > len(out[T])):  # 진짜 제목이 '목표가 …' 요약보다 먼저
        out[T] = new[T]
    out[D] = min(old[D], new[D])
    out[F] = "".join(sorted((set(old[F]) | set(new[F])) - (set() if os and ns else {"s"})))
    return out


def from_day(J):
    """→ (줄들, {같은 리포트의 다른 글 주소: 대표 주소})."""
    rows, al = [], {}
    for b in (J or {}).get("days") or []:
        for g in b.get("groups") or []:
            for x in g.get("items") or []:
                tg = x.get("tags") or []
                rows.append([x.get("pub") or x["d"][:10], x.get("code") or "", x.get("co") or "", x.get("ind") or "", x.get("t") or "", x.get("firm") or "", x.get("who") or "",
                             x.get("pg") or 0, x.get("u") or "", ("i" if not x.get("co") else "") + ("n" if "이닛" in tg else "") + ("p" if x.get("pdf") else "")])
                al.update({a: x["u"] for a in x.get("al") or []})
    for x in (J or {}).get("uni") or []:
        rows.append([x["d"][:10], "", x.get("co") or "", "", x.get("t") or "", {"yigreport": "YIG (연세대)", "ku_kuvic": "KUVIC (고려대)", "kirs": "한국IR협의회"}.get(x.get("ch"), x.get("ch") or ""), x.get("who") or "",
                     x.get("pg") or 0, x.get("u") or "", ("" if x.get("ch") == "kirs" else "u") + ("p" if x.get("pdf") else "")])
    return rows, al


def from_hk(R):
    rows = []
    for s in (R or {}).get("stocks") or []:
        if s.get("market") != "KR":
            continue
        for x in s.get("list") or []:
            u = x.get("u") or ""
            rows.append([x["d"][:10], s["code"], s["name"], "", x.get("t") or "", x.get("firm") or "", x.get("who") or "", 0, u, "p" if "downpdf" in u else ""])
    for x in (R or {}).get("industry") or []:
        u = x.get("u") or ""
        rows.append([x["d"][:10], "", "", "|".join(x.get("inds") or []), x.get("t") or "", x.get("firm") or "", x.get("who") or "", x.get("p") or 0, u, "i" + ("p" if "downpdf" in u else "")])
    return rows


def tg_ok(x, code, name):
    """채널 글이 '그 종목을 쓴 리포트'인가 — 증권사 이름이 있고, 제목 앞쪽(25자)에 종목이 나옴 ('Citi) 키옥시아; 마이크론 시사점'은 키옥시아 글) · JP모건·골드만처럼 증권사 자신인 종목은 뺌."""
    t, f = re.sub(r"\s+", " ", re.sub(r"^제목:\s*", "", x.get("t") or "")).strip(), x.get("firm") or ""
    if x.get("ch") not in CH or not f or LISTY.search(t) or t.startswith("[✨ 리서치]") or len(re.sub(r"\W", "", t)) < 6 or name[:2] == f[:2] or (code, f) == ("BAC", "BofA"):
        return None
    at = min((t.find(n) for n in [name, *(["구글", "GOOGL"] if code == "GOOG" else [])] if n in t), default=-1)
    return t if code.isdigit() and x["ch"] not in FOREIGN or 0 <= at <= 25 and ";" not in t[:at] else None


def from_tg(J, names):
    """채널 글 (종목별 7개월) 가운데 증권사 이름이 있는 것 → 줄. 한경 에픽 '[✨ 리서치 요약]'은 제목이 없어 '목표가 앞 → 뒤' 로 적고 s 표시."""
    rows = []
    for c, L in ((J or {}).get("stocks") or {}).items():
        for x in L if c in names else []:
            t, f = tg_ok(x, c, names[c]), ("p" if x.get("pdf") else "")
            if not t:
                continue
            if x["ch"] == "ked_epic_ai":
                if not x.get("tp"):
                    continue
                p, q = x.get("tp_prev"), x["tp"]
                t, f = f"목표가 {f'{p:,.0f} → ' if p and p != q else ''}{q:,.0f}원" + (f" {x['dir']}" if x.get("dir") else "") + " (한경 에픽 요약 글)", f + "s"
            rows.append([x["d"], c, names[c], "", t, x["firm"], x.get("who") or "", 0, x["u"], f])
    for x in (J or {}).get("hana") or []:  # 📮 하나증권 베스트 애널리스트의 업종 리포트
        rows.append([x["d"], "", "", x.get("s") or "", x.get("t") or "", "하나증권", x.get("who") or "", 0, x["u"], "i"])
    return rows


def build(prev, new_rows, al=None):
    """지난 서재 + 새 줄 → 같은 리포트는 합치고 날짜 최신순 (지난 줄은 절대 안 지움 — 같은 리포트로 합쳐질 뿐)."""
    al, by, url = al or {}, {}, {}
    for r in (prev or []) + new_rows:
        if not r[T] or not r[D]:
            continue
        r = [*r[:FIRM], firm(r[FIRM]), *r[WHO:]]
        k, n = (al.get(r[U], r[U]), r[CODE]), date.fromisoformat(r[D]).toordinal()
        o = url.get(k) or next((o for i in range(-3, 4) for o in by.get(n + i, ()) if same(o, r)), None)
        if o:
            if r[PG] and al.get(o[U]) == r[U]:  # 오늘 묶음이 대표로 고른 글의 링크·쪽수가 맞음 (모닝미팅 묶음 16쪽 → 그 리포트 4쪽)
                o[U], o[PG] = r[U], r[PG]
            o[:] = merge(o, r)
        else:
            by.setdefault(n, []).append(o := r)
        if r[U]:
            url[k] = o
    return sorted((o for L in by.values() for o in L), key=lambda r: (r[D], r[FIRM], r[T]), reverse=True)


def collect():
    prev = (read_json(DATA / "rep_lib.json", {}) or {}).get("rows") or []
    names = {str(h["code"]): h["name"] for g in ("holdings", "watchlist", "joint") for h in (load_yaml("stocks.yaml") or {}).get(g) or []}
    day, al = from_day(read_json(DATA / "rep_day.json", {}))
    rows = build(prev, day + from_hk(read_json(DATA / "reports.json", {})) + from_tg(read_json(DATA / "tg_reports.json", {}), names) + from_tg(read_json(DATA / "tg_api.json", {}), names), al)
    # shortcut: 한 파일에 계속 쌓음 (1년 약 1MB 예상) — 3MB 넘으면 해마다 나눠 담기
    write_json(DATA / "rep_lib.json", {"updated_at": now_kst().strftime("%Y-%m-%d %H:%M"), "cols": ["d", "code", "co", "ind", "t", "firm", "who", "pg", "u", "f"], "rows": rows})
    print(f"📚 리포트 서재 {len(prev)} → {len(rows)}줄 · 심층 10쪽+ {sum(r[PG] >= 10 for r in rows)}")


if __name__ == "__main__":
    a = ["2026-12-21", "003230", "삼양식품", "", "삼양식품(003230) 역대 최대 CAPA", "한화투자증권", "한유정", 0, "https://consensus.hankyung.com/analysis/downpdf?report_idx=1", "p"]
    b = ["2026-12-21", "003230", "삼양식품", "음식료", "역대 최대 수준의 CAPA", "한화투자증권", "", 23, "https://t.me/x/1", "n"]
    c = ["2026-12-21", "", "", "반도체", "반도체 장비 톺아보기", "", "", 17, "https://t.me/c/1/2", "ip"]
    old = ["2026-06-01", "", "", "조선", "조선 전망", "KB증권", "김", 30, "https://a", "ip"]
    L = build([old], [a, b, c, list(c)])
    assert len(L) == 3 and L[-1] == old, L  # 지난 줄 그대로 · 같은 리포트 두 번 → 하나
    m = [r for r in L if r[CODE] == "003230"][0]
    assert m[PG] == 23 and m[U].startswith("https://consensus") and m[IND] == "음식료" and m[WHO] == "한유정" and m[F] == "np", m  # 한경 PDF 링크·쪽수·이닛 합침
    # 12/22: 아침엔 '반도체 장비'(증권사 모름)였다가 낮에 유안타 글과 같은 PDF 로 밝혀짐 → 옛 줄이 따로 남지 않게 (al)
    y = ["2026-12-21", "", "", "반도체", "Micron FQ1: 실적은 상회했으나", "유안타증권", "백길현", 17, "https://t.me/DOC_POOL/9", "ip"]
    L = build([c], [y], {c[U]: y[U]})
    assert len(L) == 1 and L[0][FIRM] == "유안타증권", L
    i = ["2026-12-21", "", "", "반도체", "반도체 (Overweight) - 호황을 길게 가져가는 법", "IM증권", "", 4, "https://t.me/a/1", "i"]
    assert len(build([], [i, [*i[:4], "반도체 (Overweight) - 재고가 쌓이는 이유", "iM증권", "", 0, "https://t.me/a/2", "i"]])) == 2  # 앞머리만 같은 다른 리포트
    assert len(build([], [i, ["2026-12-19", *i[1:4], "호황을 길게 가져가는 법", "하이투자증권", "", 4, "https://t.me/b/1", "i"]])) == 1  # 이름만 다른 같은 증권사 · 이틀 차이
    ok = lambda t, c, n, f="씨티": tg_ok({"ch": "aethersemiconductor", "t": t, "firm": f}, c, n)  # noqa: E731
    assert ok("Citi) 오라클 (ORCL.K); OCI 성장 가속", "ORCL", "오라클") and not ok("Citi) 키옥시아 홀딩스(285A.T); 마이크론 실적의 시사점", "MU", "마이크론") and not ok("JP모건) 대만 PCB: 전망은 견조", "JPM", "JP모건", "JP모건")
    s = from_tg({"stocks": {"278470": [{"d": "2026-12-22", "ch": "ked_epic_ai", "u": "https://t.me/k/1", "t": "[✨ 리서치 요약] 에이피알 목표주가 상향 리포트 요약", "firm": "삼성증권", "tp": 450000.0, "tp_prev": 400000.0, "dir": "상향"}]}}, {"278470": "에이피알"})
    assert s[0][T].startswith("목표가 400,000 → 450,000원 상향"), s
    L = build(s, [["2026-12-21", "278470", "에이피알", "", "K-뷰티의 트렌드", "삼성증권", "", 8, "https://t.me/D/1", "p"]])
    assert len(L) == 1 and L[0][T] == "K-뷰티의 트렌드" and L[0][F] == "p", L
    e = ["2026-12-22", "012330", "현대모비스", "", "Lamp divestment to boost shareholder returns", "삼성증권", "Esther Yim", 14, "https://t.me/D/2", "p"]
    h = ["2026-12-21", "012330", "현대모비스", "", "램프 사업 매각", "삼성증권", "임은영", 12, "https://t.me/D/1", "p"]
    L = build([e], [h], {e[U]: h[U]})
    assert len(L) == 1 and (L[0][D], L[0][T], L[0][PG], L[0][U]) == (h[D], h[T], 12, h[U]), L
    L = build([[*h[:PG], 16, "https://t.me/D/9", "p"]], [[*h[:PG], 4, h[U], "p"]], {"https://t.me/D/9": h[U]})
    assert len(L) == 1 and (L[0][PG], L[0][U]) == (4, h[U]), L
    assert build([[*h[:PG], 16, h[U], "p"]], [[*h[:PG], 3, h[U], "p"]])[0][PG] == 3
    print("ok")
