"""🔔 새 소식 탭 (사용자 2026-11-11): 오늘·어제·이번 주(7일)에 바뀐 것만 한곳에 → site/data/feed.json.
최신 날짜가 위, 같은 날은 💼 보유 → ⭐ 관심 → 🤝 공동 → 🌐 공통. 사이트에 이미 모인 데이터에서 날짜만 보고 골라 담음:
실적(잠정실적 숫자) · IR 요약·컨콜 정리 · 리포트 목표가(한경) · 해외 증권사 한 장 요약 · 중요 공시 · 수출 잠정·확정 · 큰 사건 · 이익 추정치 1주 변화
+ 사이트에 반영·자동 정리한 커밋 (git log — 봇의 정기 갱신 커밋은 뺌). tg.yml·update.yml 끝에서."""
import json
import re
import subprocess
import sys
from datetime import date, datetime, timedelta, timezone

from common import DATA, ROOT, load_yaml, now_kst, write_json

DAYS = 7
PRI = {"보유": 0, "관심": 1, "공동": 2, "공통": 3}
# 📦 수출 묶음 → 이어진 종목 (app.js EXPW 와 같은 짝) — shortcut: 손으로 맞춤, 묶음·종목을 늘리면 두 곳 다
EXP_CODES = {"ramen": ["003230"], "cosmetics": ["278470", "483650", "241710", "251970", "092730"], "medx": ["214450", "214150"],
             "tech": ["005930", "000660"], "power": ["034020"]}
EXP_NAME = {"ramen": "라면", "cosmetics": "화장품", "medx": "미용 의료기기", "tech": "반도체", "power": "변압기"}
BOT = re.compile(r"^(데이터 갱신|리포트·뉴스|📰 뉴스 \(|관세청 수출|텔레그램 API 채널|📚 오늘 리포트|시장 그룹판|글로벌 동종|실적발표 요약 \(매일 점검\)|Merge)")
AUTO = re.compile(r"실적발표 요약|녹취록 요약|리포트 한 장 요약|어닝콜")  # PC 예약 작업(claude -p)이 스스로 정리한 커밋


def _j(name):
    try:
        return json.loads((DATA / f"{name}.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def co_rep(x, nm, code):
    """그 회사 기업분석 리포트인가 — app.js coRep 과 같은 규칙 (사용자 12/10 "키워드가 들어간 리포트 말고 삼성전자면 삼성전자 기업분석 리포트")."""
    nm, t = re.sub(r"\s", "", nm or ""), str(x.get("t") or "")
    if not nm:
        return True
    sub = re.match(r"\s*\[([^\]/]+)/", t)
    if sub:  # 첫 줄 '[회사 (코드) / 업종]' — 앞 칸이 이 회사일 때만
        return re.sub(r"\s", "", re.sub(r"\(.*$", "", sub.group(1))) == nm
    if re.search(r"Weekly|Daily|Hot\s*Stocks|Top\s*Picks|FICC|Macro|주간|모닝|데일리|시황|투자전략", t, re.I):
        return False
    if any(w and nm in re.sub(r"\s", "", w) for w in (x.get("who"), x.get("firm"))):  # 증권사 자기 리서치·회사 IR 자료
        return False
    has = lambda s: nm in re.sub(r"\s", "", s) or bool(re.search(rf"(^|[^A-Z0-9]){re.escape(code)}([^A-Z0-9]|$)", s.upper()))  # noqa: E731
    if x.get("ch") == "ked_epic_ai":
        return bool(x.get("tp")) and has(t)
    if x.get("ib"):
        return has(re.split(r"[;:—]", t)[0])
    return bool(x.get("who") or x.get("firm")) if x.get("ch") == "DOC_POOL" else bool(x.get("tp") and x.get("firm") and has(t))


def same_rep(y, z):
    """같은 증권사 리포트 둘이 같은 것인가 — 같은 날이거나, 하루 차이면 목표가나 제목이 같을 때 (app.js repMerge 와 같은 규칙)."""
    gap = abs((date.fromisoformat(y["d"][:10]) - date.fromisoformat(z["d"][:10])).days)
    return not gap or gap == 1 and bool(z.get("tp") and y.get("tp") == z["tp"] or y.get("t") and y["t"] == z.get("t"))


def _eok(v):
    """억원 숫자 → '1,962억' · 1조 넘으면 '1.2조'."""
    return "-" if v is None else f"{v / 1e4:,.1f}조" if abs(v) >= 1e4 else f"{v:,.0f}억"


def _usd(v):
    """달러 그대로인 숫자 (야후 kq_brief cur USD) → '646억$' · 100억$ 아래는 소수 한 자리 '8.6억$' (화면에서 wonize 가 원화 괄호를 붙임)."""
    return "-" if v is None else f"{v / 1e8:,.0f}억$" if abs(v) >= 1e10 else f"{v / 1e8:,.1f}억$"


def _won(v, us=False):
    return f"${v:,.0f}" if us else f"{v / 1e4:,.0f}만원" if v >= 1e5 else f"{v:,.0f}원"


def stocks():
    """code → (이름, 묶음, 시장) — 보유가 관심·공동보다 먼저 (stocks.yaml 순서)."""
    sy, out = load_yaml("stocks.yaml"), {}
    for k, g in (("holdings", "보유"), ("watchlist", "관심"), ("joint", "공동")):
        for h in sy.get(k) or []:
            out.setdefault(str(h["code"]), (h["name"], g, str(h.get("market", "KR")).upper()))
    return out


WHO5 = {"FIL": "피델리티(FIL)", "FIDELITY": "피델리티", "M&GINVEST": "M&G", "MIRICAPITAL": "미리캐피탈", "JPMORGAN": "JP모건", "BLACKROCK": "블랙록", "VANGUARD": "뱅가드",
        "CAPITALGROUP": "캐피탈그룹", "CAPITALRESEARCH": "캐피탈그룹", "NORGES": "노르웨이 국부펀드", "GOVERNMENTOFSINGAPORE": "싱가포르 GIC", "GIC": "싱가포르 GIC",
        "GOLDMANSACHS": "골드만삭스", "MORGANSTANLEY": "모건스탠리", "TEMPLETON": "템플턴", "SCHRODER": "슈로더", "UBS": "UBS", "THEBANKOFNEWYORK": "BNY멜론"}


def who5(nm):
    """DART 대량보유 보고자 이름 → 읽기 쉬운 이름 ('FILLIMITED' → '피델리티(FIL)', 'MiriCapitalManagementLLC' → '미리캐피탈'). 모르는 영어 이름은 대문자 앞에 띄어쓰기."""
    key = re.sub(r"[\s.,]", "", nm or "").upper()
    hit = next((v for k, v in WHO5.items() if key.startswith(k)), None)
    return hit or (re.sub(r"(?<=[a-z])(?=[A-Z])", " ", nm) if re.search(r"[a-z][A-Z]", nm or "") else nm)


ALARM_MO = 6


def base_day(d, dl=""):
    """⏰ 기준일 (사용자 11/30): 날짜가 넓으면 그 기간 첫날 — '28년' → 28-01-01 · '27년 하반기' → 27-07-01 · '27년 4월' → 27-04-01 · '27년 말' → 27-12-01. 정확한 날짜(dl 없음)면 그날."""
    m = re.search(r"(\d\d)년", dl or "")
    if not m:
        return d
    s = re.split(r"[~(→]", dl[m.end():])[0]  # '27년 하반기~28년 초' · '27년 1분기 착공 → 28년 5월 준공' 은 앞쪽 · 괄호 안 설명('(FY27 하반기)')은 안 봄
    mo, q = re.search(r"(\d{1,2})월", s), re.search(r"([1-4])\s*분기|([1-4])Q", s)
    mm = int(mo[1]) if mo else 3 * int(q[1] or q[2]) - 2 if q else 7 if "하반기" in s else 1 if "상반기" in s else 6 if "중반" in s else 12 if "말" in s else 1
    return f"20{m[1]}-{mm:02d}-01"


REBAL = "🇰🇷 코스피200·코스닥150 정기변경"


def second_thu(y, m):
    """그 달 두 번째 목요일 = 선물옵션 만기일 (6·12월 이날 장 마감 동시호가에 지수 정기변경 · 다음 날부터 새 구성)."""
    d = date(y, m, 1)
    return d + timedelta(days=(3 - d.weekday()) % 7 + 7)


def rebal_rows(today=None, n=2):
    """해마다 6월·12월 지수 정기변경 일정 자동 (사용자 12/10 "코스닥150 편입은 6개월마다 거의 공식 — 일정에 꼭, 까먹지 말고 언급"): 앞으로 n번 × 3줄
    (후보 미리 보기 = 심사 기준일 달 첫날 · 결과 발표 ≈ 3주 전 (예상) · 만기일 동시호가). shortcut: 발표일은 '약 3주 전' 어림 — 거래소가 날짜를 알리면 timeline.yaml 에 손으로."""
    today = today or now_kst().date()
    out = []
    for y, m in sorted((y, m) for y in (today.year, today.year + 1, today.year + 2) for m in (6, 12)):
        ex = second_thu(y, m)
        if ex < today or len(out) >= 3 * n:
            continue
        yy, pm, src = f"{y % 100:02d}", m - 2, "한국거래소 정기변경 규칙 (6·12월 선물옵션 만기일 다음 거래일부터 새 구성) · 사용자 12/10 전달 글"
        out += [{"d": f"{y}-{pm:02d}-01", "dl": f"{yy}년 {pm}월 (심사 기준일 {pm}월 말 · 후보 미리 보기)", "k": "⭐ 재료", "imp": 2, "src": src,
                 "t": f"{m}월 코스피200·코스닥150 정기변경 후보 미리 보기 — 심사 기준일({pm}월 마지막 거래일) 전후로 증권사 '편입 예상' 글이 나옴 · 사용자 원칙: 편입 기대가 아직 주가에 안 들어갔고 실적이 받쳐 주는 종목을 봄 (12/10 코스닥150 편입 16곳은 마감 동시호가에 대부분 +3~17%)"},
                {"d": (ex - timedelta(days=21)).isoformat(), "dl": f"{yy}년 {m - 1 if m == 6 else 11}월 말 (예상 · 거래소 발표)", "k": "🗓 일정", "imp": 2, "src": src,
                 "t": f"{m}월 정기변경 결과 발표 (예상) — 편입·편출 종목 확정 → 발표 뒤 만기일까지 지수 펀드 매수 기대가 미리 반영되기 쉬움"},
                {"d": ex.isoformat(), "k": "🗓 일정", "imp": 3, "src": src,
                 "t": f"{m}월 선물옵션 만기일 — 장 마감 동시호가에 코스피200·코스닥150 정기변경 (지수 펀드가 편입 종목을 사고 편출 종목을 팖) · 다음 날({(ex + timedelta(days=1)).month}/{(ex + timedelta(days=1)).day})부터 새 구성"}]
    return out


def tl_yaml(today=None):
    """config/timeline.yaml + 해마다 반복되는 일정 (지수 정기변경) — 알림·타임라인이 같이 씀."""
    T = load_yaml("timeline.yaml") or {}
    T.setdefault(REBAL, []).extend(rebal_rows(today))
    return T


def months_before(d, k=ALARM_MO):
    y, m, dd = int(d[:4]), int(d[5:7]) - k, int(d[8:10])
    if m <= 0:
        y, m = y - 1, m + 12
    return f"{y}-{m:02d}-{min(dd, 28):02d}"


def alarms(today=None):
    """⏰ 6개월 앞 일정 알림 (사용자 11/30 "주가는 6개월 전부터 반영 → 6개월 전에 알려 주고 신호 탭에 일주일 강조").
    config/timeline.yaml 의 앞으로 줄마다 기준일(base_day) − 6개월 = 알림일(al). 보이기 시작하는 날 s = al, 줄에 add(넣은 날)가 있고 al 이 이미 지났으면 s = add (늦은 알림).
    s 가 6일 전 이후인 줄만 (지금 떠 있는 것 + 앞으로 뜰 것). 종목 코드가 우리 목록에 없으면 열쇠 글자를 이름으로 (예: "LG전자")."""
    today = today or now_kst().date()
    td, cut, S, out = today.isoformat(), (today - timedelta(days=DAYS - 1)).isoformat(), stocks(), []
    for code, rows in tl_yaml(today).items():
        code = str(code)
        for r in rows or []:
            d, dl = str(r["d"]), r.get("dl") or ""
            if d < td or "날짜 없음" in dl:
                continue
            d0 = str(r.get("d0") or base_day(d, dl))
            al, ad = months_before(d0), str(r.get("add") or "")
            s = max(al, ad)
            if s >= cut:
                out.append({k: v for k, v in {"code": code if code in S else "", "name": S[code][0] if code in S else code, "g": S[code][1] if code in S else "공통",
                                              "d": d, "dl": dl, "k": r.get("k", "🗓 일정"), "t": r["t"], "u": r.get("u"), "src": r.get("src"), "imp": r.get("imp"), "grp": r.get("grp"),
                                              "d0": d0, "al": al, "s": s, "late": int(ad > al)}.items() if v})
    return sorted(out, key=lambda a: (a["s"], PRI.get(a["g"], 3), a["d"]))


def kr_all_line(ka):
    """전체 수출 한 줄: 최신 달 금액·전년비 + 시장 예상 대비 (예상치를 모르는 달은 그 부분 없이)."""
    ym = max(ka["rows"])
    r = ka["rows"][ym]
    c = r.get("c")
    vs = "" if c is None else f" · 시장 예상 {c:+.1f}% 보다 {'높음' if r['y'] > c else '낮음' if r['y'] < c else '같음'}"
    return f"{int(ym[5:])}월 전체 수출 {r['x']:,.1f}억 달러 — 1년 전보다 {r['y']:+.1f}%{vs}"


def build(today=None, days=DAYS, git=True):
    today = today or now_kst().date()
    cut = (today - timedelta(days=days - 1)).isoformat()
    S, items = stocks(), []
    add = lambda d, code, k, t, u="", go="", g=None, hm="", x=None, cs=None: items.append({  # noqa: E731  x = 그 일의 내용 줄 (화면에 펼쳐 보임, 사용자 11/13) · cs = 수출 묶음에 이어진 종목
        "d": d, "hm": hm, "code": code, "name": S.get(code, ("", ""))[0], "g": g or S.get(code, ("", "공통"))[1], "k": k, "t": t,
        **({"u": u} if u else {}), **({"x": x} if x else {}), **({"cs": cs} if cs else {}), "go": go or (f"#stock/{code}" if code in S else "")})
    xcs = lambda ks: list(dict.fromkeys(c for k in ks for c in EXP_CODES.get(k, []) if c in S))  # noqa: E731

    # 🧾 실적: 잠정실적 숫자(kq) + IR 요약 + 컨콜 깊이 정리를 종목·분기 한 줄로
    D, IRB, ER = _j("dashboard"), _j("ir_brief"), _j("earnings")
    for s in D.get("stocks") or []:
        code, kb = str(s.get("code")), s.get("kq_brief") or {}
        if code not in S:
            continue
        ir = next((e for e in IRB.get(code) or [] if (e.get("date") or "") >= cut), None)
        er = next((e for e in ER.get(code) or [] if (e.get("date") or "") >= cut), None)
        kd = s.get("kq_date") if (s.get("kq_date") or "") >= cut else None
        if not (kd or ir or er):
            continue
        rows = {r["item"]: r for r in kb.get("rows") or []} if kd else {}
        fm = _usd if kb.get("cur") == "USD" else _eok  # 미국은 달러 그대로 들어옴 (12/3 '매출 6,460,100조' 로 보이던 것)
        num = " · ".join(f"{nm} {fm(r['act'])}" + (f" (예상 대비 {r['vs_est']:+.0f}%)" if r.get("vs_est") is not None else "")
                         for nm, key in (("매출", "매출액"), ("영업이익", "영업이익")) if (r := rows.get(key)) and r.get("act") is not None)
        q = (ir or er or {}).get("quarter") or kb.get("latest") or ""
        done = [x for x, ok in (("IR 요약·분석", ir), (f"질의응답 {len(ir.get('qa') or [])}개" if ir and ir.get("qa") else "", ir and ir.get("qa")),
                                ("컨콜 깊이 정리", er)) if ok and x]
        t = f"{q} 실적{' (잠정)' if kd and kb.get('prelim') else ''}" + (f" — {num}" if num else "") + (f" · ✅ {' · '.join(done)}" if done else "")
        add(max(x for x in (kd, ir and ir.get("date"), er and er.get("date")) if x), code, "🧾 실적", t)
    # 📑 한경 리포트: 종목·날짜마다 한 줄 (몇 개 · 목표가 상향/하향/유지)
    #   + 텔레그램 리포트 채널 (사용자 11/28 "리포트는 DOC_POOL 이 대부분 올림 · report_figure_by_offset · YoungTiger_stock 도 꼭 참고"): 한경에 없는 증권사 리포트도 그 날 줄에
    fk = lambda f: re.sub(r"\s", "", (f or "").replace("한투", "한국"))[:2].upper()  # noqa: E731 - 증권사 앞 두 글자 (app.js fKey 와 같음)
    BY = {str(st.get("code")): {} for st in _j("reports").get("stocks") or []}
    for st in _j("reports").get("stocks") or []:
        for r in st.get("list") or []:
            if (r.get("d") or "") >= cut:
                BY[str(st.get("code"))].setdefault(r["d"], []).append(r)
    for nm in ("tg_api", "tg_reports"):
        for code, L in (_j(nm).get("stocks") or {}).items():
            for x in L:  # 증권사 이름이 있는 리포트 글만 (PDF 가 붙었거나 목표가가 있는 것) · 같은 날 같은 증권사는 하나
                if x.get("firm") and (x.get("pdf") or x.get("tp")) and (x.get("d") or "") >= cut and co_rep(x, S.get(code, ("",))[0], code):
                    rs = BY.setdefault(code, {}).setdefault(x["d"], [])
                    if not any(fk(r.get("firm")) == fk(x["firm"]) for r in rs):
                        rs.append({"d": x["d"], "firm": x["firm"], "tp": x.get("tp"), "tp_prev": x.get("tp_prev"), "t": x.get("t"), "u": x.get("u")})
    for code, v in (_j("rep_digest").get("stocks") or {}).items():  # 한경·텔레그램에 없고 요약에만 있는 리포트 (스탁이지 화면 등, 사용자 12/15) 목표가도
        for x in v.get("reps") or []:
            if x.get("tp") and (x.get("d") or "") >= cut:
                rs = BY.setdefault(code, {}).setdefault(x["d"], [])
                if not any(fk(r.get("firm")) == fk(x.get("firm")) for r in rs):
                    rs.append({"d": x["d"], "firm": x.get("firm", ""), "tp": x["tp"], "tp_prev": x.get("tp_prev"), "t": x.get("t"), "u": x.get("u")})
    have = {c: [r for rs in by.values() for r in rs] for c, by in BY.items()}
    for z in (z for b in _j("rep_day").get("days") or [] for g in b["groups"] for z in g["items"]):  # 📚 리포트 탭에 있는 내 종목 리포트도 새 소식에 (사용자 12/24 "삼성전자도 1개뿐이라는 게 의문")
        code, d = str(z.get("code") or ""), z["d"][:10]
        if code and z.get("firm") and d >= cut and not any(r.get("u") in (z["u"], *(z.get("al") or [])) or fk(r.get("firm")) == fk(z["firm"]) and same_rep(r, z) for r in have.get(code) or []):  # 주소가 같으면 증권사 이름이 달라도 같은 것 ('eugenefn.com' = 유진투자증권)
            BY.setdefault(code, {}).setdefault(d, []).append({"d": d, "firm": z["firm"], "tp": z.get("tp"), "tp_prev": z.get("tp_prev")})
    for code, by in BY.items():
        if code not in S:
            continue
        for d, rs in by.items():
            up = sum(1 for r in rs if r.get("tp") and r.get("tp_prev") and r["tp"] > r["tp_prev"])
            dn = sum(1 for r in rs if r.get("tp") and r.get("tp_prev") and r["tp"] < r["tp_prev"])
            us = S[code][2] == "US"
            who = "; ".join(f"{r.get('firm', '')} {_won(r['tp'], us)}" + (f" (← {_won(r['tp_prev'], us)})" if r.get("tp_prev") and r["tp_prev"] != r["tp"] else "")
                            for r in rs if r.get("tp"))[:160]
            add(d, code, "📑 리포트", f"리포트 {len(rs)}개" + (f" · 목표가 상향 {up}" if up else "") + (f" · 하향 {dn}" if dn else "") + (f" — {who}" if who else ""),
                go=f"#reports/{code}")
    # 🌏 증권사 리포트 한 장 요약 (리포트 탭) — 종목·날짜마다 한 줄 (몇 곳 · 이익 추정 상향/하향 몇 곳)
    for code, v in (_j("rep_digest").get("stocks") or {}).items():
        by = {}
        for r in v.get("reps") or []:
            if (r.get("d") or "") >= cut and code in S:
                by.setdefault(r["d"], []).append(r)
        for d, rs in by.items():
            dirs = [r.get("est_dir") for r in rs]
            tag = " · ".join(f"이익 추정 {x} {dirs.count(x)}" for x in ("상향", "하향") if dirs.count(x))
            add(d, code, "🌏 증권사 요약", (f"{len(rs)}곳" + (f" · {tag}" if tag else "") + " — " if len(rs) > 1 else (f"{tag} — " if tag else ""))
                + "; ".join(f"{r.get('firm', '')}: {r.get('t', '')}" for r in rs[:2])[:170], u=rs[0].get("u", "") if len(rs) == 1 else "", go=f"#reports/{code}")
    # 📢 중요 공시 (자사주·대주주·임원 매매·공급계약 …) — lv bad 는 화면에서 빨갛게
    for code, fs in (_j("filings").get("companies") or {}).items():
        for f in fs or []:
            if (f.get("d") or "") >= cut and code in S:
                x = f.get("x") if f.get("x") not in (None, "", "0억") else ""
                items.append({**{"d": f["d"], "hm": "", "code": code, "name": S[code][0], "g": S[code][1], "k": f"📢 {f.get('k', '공시')}", "go": f"#stock/{code}"},
                              "t": f"{f.get('t', '')}" + (f" · {x}" if x else ""), **({"u": f["u"]} if f.get("u") else {}), **({"bad": 1} if f.get("lv") == "bad" else {})})
    # 📦 수출: 채널 1~10일·1~20일 잠정 (exp_ten) + 관세청 확정치 처음 받은 날 (exports seen)
    best = lambda ks: min((S[c][1] for k in ks for c in EXP_CODES.get(k, []) if c in S), key=PRI.get, default="공통")  # noqa: E731
    names = lambda ks: "·".join(dict.fromkeys(S[c][0] for k in ks for c in EXP_CODES.get(k, []) if c in S))  # noqa: E731
    for e in _j("exp_ten").get("ten") or []:
        d = re.search(r"\d{4}-\d{2}-\d{2}", e.get("src", ""))
        ks = [k for k in EXP_NAME if e.get(k)]
        if not d or d.group(0) < cut or not ks:
            continue
        main = lambda k: e[k].get("전체") or next(iter(e[k].values()))  # noqa: E731
        ath = "·".join(n for k in ks for n in (e.get("ath") or {}).get(k, []))  # 글에 (ATH) 가 붙은 줄 = 수출액 역대 최대
        t = f"{e['p']} 수출 ({e.get('who', '')}): " + " · ".join(f"{EXP_NAME[k]} {main(k)[1]:+.0f}%" for k in ks) + " (1년 전보다)" + (f" · 🏆 역대 최대: {ath}" if ath else "")
        add(d.group(0), "", "📦 수출", t + (f" — {names(ks)}" if names(ks) else ""), u=e.get("u", ""), go="#exports", g=best(ks), cs=xcs(ks))
    for e in (_j("exp_ten").get("sk") or [])[-3:]:  # 💾 SK증권 반도체 수출액 잠정치 (사용자 12/1) — 지난달 같은 기간보다
        if e.get("d", "") < cut:
            continue
        t = f"{e['p']} 반도체 수출액 (SK증권): " + " · ".join(f"{k} {v[0]:,.1f}억 달러 ({v[1]:+.0f}%)" for k, v in e["rows"].items() if k in ("DRAM", "MCP", "SSD")) + " (지난달보다)"
        add(e["d"], "", "📦 수출", t + (f" — {names(['tech'])}" if names(["tech"]) else ""), u=e.get("u", ""), go="#exports", g=best(["tech"]), cs=xcs(["tech"]))
    seen, SN = _j("exports").get("seen") or {}, {**EXP_NAME, "power": "전력기기", "food": "소스·아이스크림", "car": "자동차"}
    for d in sorted({v for s in seen.values() for v in s.values() if v >= cut}):
        ks = [k for k, s in seen.items() if d in s.values() and k in SN]  # 기초·색조는 화장품 안이라 뺌
        ym = max(m for k in ks for m, v in seen[k].items() if v == d)
        add(d, "", "📦 수출", f"관세청 {int(ym[5:])}월 확정치 들어옴 — " + "·".join(SN[k] for k in ks), go="#exports", g=best(ks), cs=xcs(ks))
    # 🇰🇷 전체 수출입 (산업부 매달 1일 · exports.yaml kr_all — 사용자 12/1 "시장 예상치도 앞으로")
    KA = _j("exports").get("kr_all") or {}
    if KA.get("rows") and str(KA.get("d", "")) >= cut:
        add(str(KA["d"]), "", "📦 수출", kr_all_line(KA), u=KA.get("u", ""), go="#exports", g="공통", x=KA.get("notes"), cs=xcs(["tech"]))
    # 🏁 업종 시총 순위 변화 (sector_rank.py log = 처음 본 날만 · 첫날 한꺼번에 잡힌 seed 는 뺌) — 사용자 11/27 "밑에 있던 게 위로 올라오면 무조건 말해줘 · 빠지는 건 위험으로"
    CAP = {r["code"]: r.get("cap") for s in _j("sector_rank").get("sec") or [] for r in s.get("rows") or []}  # 지금 시총 (억원) — 사용자 11/28 "시총이 얼마인지도"
    for e in _j("sector_rank").get("log") or []:
        if (e.get("d") or "") >= cut and not e.get("seed"):
            code = e.get("code", "")
            items.append({"d": e["d"], "hm": "", "code": code if code in S else "", "name": S.get(code, ("", ""))[0], "g": S[code][1] if code in S else "공통",
                          "k": {"up": "🏁 시총 순위 ↑", "down": "🏁 시총 빠짐", "king": "🏁 업종 1등 바뀜", "wz": "⛰ 업종 비중 구간", "mkup": "📈 시총 순위 계속 ↑", "mkdn": "📉 시총 순위 계속 ↓", "jan": "🗓 1월 효과"}.get(e.get("typ"), "🏁 시총 순위"), "t": e.get("t", ""),
                          "go": "#signal", **({"bad": 1} if e.get("typ") == "down" or e.get("bad") else {}), "nm": e.get("name", ""), **({"cap": CAP[code]} if CAP.get(code) else {})})
    # 🧲 일봉 눌림 (ma_signal.py pbl = 우리 종목에 눌림 신호가 처음 보인 날 · 첫날 한꺼번에 잡힌 seed 는 뺌) — 사용자 12/13 "일봉 기준 눌림 나오면 꼭 언급 · 강조 음영" → hl = 노란 칸
    for e in _j("ma_signals").get("pbl") or []:
        if (e.get("d") or "") >= cut and not e.get("seed") and e.get("code") in S:
            items.append({"d": e["d"], "hm": "", "code": e["code"], "name": S[e["code"]][0], "g": S[e["code"]][1], "k": {"r200f": "🔁 200일선 넘기 전", "r200": "🔁 200일선 돌파", "r200pb": "🔁 200일선 돌파 뒤 눌림", "apb": "🌱 정배열 첫 눌림",
                          "ihs": "📐 역헤드앤숄더 목선 돌파", "wihs": "📐 주봉 역헤드앤숄더 목선 돌파", "dtl": "📐 하락 추세선 돌파", "wdtl": "📐 주봉 하락 추세선 돌파", "mdtl": "📐 월봉 하락 추세선 돌파"}.get(e.get("k"), "🧲 일봉 눌림"),  # 🔁 = 사용자 12/16 한국피아이엠 · 📐 = 12/18 나스닥100·브로드컴
                          "t": e.get("t", ""), "go": "#masig", "hl": 1})
    # 🏦 증시 거래대금 반등 (turnover.py sig.on = 20일 평균이 60일 평균 아래 20거래일 넘게 있다가 위로) — 사용자 12/14 "거래대금이 늘고 반등 신호 보이면 언급" → 키움증권(증권) 줄, 노란 칸
    tv, kw = _j("turnover").get("sig") or {}, "039490"
    if (tv.get("on") or "") >= cut:
        items.append({"d": tv["on"], "hm": "", "code": kw if kw in S else "", "name": S.get(kw, ("", ""))[0], "g": S.get(kw, ("", "공통"))[1], "k": "🏦 거래대금 반등", "go": "#industry", "hl": 1,
                      "t": f"국내 증시 하루 거래대금 20일 평균 {tv['m20']:.1f}조가 60일 평균 {tv['m60']:.1f}조 위로 — 줄던 거래가 다시 늘기 시작 (증권사 수수료 업황)"})
    # 🧭 섹터 단계 바뀜 (sector_rank.py phase: sec[].ph.h = 최근 15거래일 단계 · phd = 그 날짜) — 사용자 12/4 "계속 트래킹 · 바뀌면 바뀌는 대로" → 하루 한 줄, 주도주·턴어라운드·하락 중으로 간 업종만
    PD, PHN = _j("sector_rank").get("phd") or [], {"lead": "🚀 주도주로", "turn": "🌱 턴어라운드로", "down": "📉 하락 중으로"}
    for j in range(-1, -len(PD), -1):
        if PD[j] >= cut:
            mv = {}
            for s in _j("sector_rank").get("sec") or []:
                h = (s.get("ph") or {}).get("h") or []
                if len(h) > -j and h[j] != h[j - 1] and h[j] in PHN:
                    mv.setdefault(h[j], []).append(s["n"])
            if mv:
                add(PD[j], "", "🧭 섹터 단계", " · ".join(f"{PHN[k]} {', '.join(mv[k])}" for k in PHN if k in mv), go="#masig", g="공통")
    # 📊 주간 이익 추정치 (maddingStock 월요일 아침 글 → tg_reports.rev_week 가 우리 기준으로 고름: 올해 영업이익 예상 ±30% · 적자·흑자 전환) — 사용자 11/28
    NG = {v[0]: v[1] for v in S.values()}
    for w in _j("tg_reports").get("revw") or []:
        if (w.get("d") or "") < cut:
            continue
        R = w.get("rows") or []
        seg = lambda k, lab, f: (lambda L: f"{lab} {len(L)}곳 ({', '.join(f(r) for r in L)})" if L else "")([r for r in R if r.get("k") == k])  # noqa: E731
        opx = lambda r: f"{r['n']} 영업이익 {r['op']:+.0f}%" + (f"·EPS {r['y1']:+.0f}%" if r.get("y1") is not None else "")  # noqa: E731 사용자 12/5 "영업이익인지 EPS인지 구분"
        parts = [seg("U", "📈 영업이익 크게 올림", opx), seg("D", "📉 영업이익 크게 내림", opx),
                 seg("R", "🔴 EPS 적자 전환", lambda r: f"{r['n']} EPS {r['e0']:,}→{r['e1']:,}원"), seg("B", "🟢 EPS 흑자 전환", lambda r: f"{r['n']} EPS {r['e0']:,}→{r['e1']:,}원")]
        mine = [f"{NG[r['n']]} {r['n']}: " + (f"{r['turn']} (EPS {r['e0']:,}→{r['e1']:,}원)" if r.get("turn") else " · ".join(
            f"{lab} {r[k]:+.1f}%" for k, lab in (("y1", "올해 EPS 예상"), ("op", "올해 영업이익 예상"), ("px", "주가")) if r.get(k) is not None)) for r in R if r["n"] in NG]
        mine = ([f"업종: 예상을 올린 곳이 많은 업종 {'·'.join(w['up_sec'])}" + (f" / 내린 곳이 많은 업종 {'·'.join(w['dn_sec'])}" if w.get("dn_sec") else "")] if w.get("up_sec") else []) + mine
        add(w["d"], "", "📊 주간 추정치", f"{w.get('wk', '')} 올해 이익 예상이 1주 새 크게 바뀐 회사 (영업이익 {w.get('th', 30)}% 넘게 · EPS 적자·흑자 전환) — " + (" · ".join(p for p in parts if p) or "없음"),
            u=w.get("u", ""), go="#signal", g="공통", x=mine)
    # 🏦 5% 큰손 (사용자 11/30 "국내·해외 운용사가 국내 종목 담는 걸 추적") — ① 내 종목: DART 대량보유 보고 전부 (holders.py → holders.json, 운용사 아닌 곳·채널 글에 없는 것도)
    for code, h in (_j("holders").get("companies") or {}).items():
        for c in (h or {}).get("changes") or []:
            if code in S and (c.get("date") or "") >= cut and c.get("ratio") is not None:
                r, ch = c["ratio"], c.get("chg_ratio") or 0
                new = r >= 5 and r - ch < 5  # 보고 전이 5% 아래였으면 = 새로 5% 넘김 (4.73 → 5.66 도)
                items.append({"d": c["date"], "hm": "", "code": code, "name": S[code][0], "g": S[code][1], "k": "🏦 5% 큰손", "go": f"#stock/{code}",
                              "t": f"{who5(c.get('name'))} 지분 {r:.2f}% (" + ("🆕 새로 5% 넘김" if new else f"{ch:+.2f}%p") + (" · 5% 아래로" if r < 5 else "") + ")"
                              + (f" — {re.sub(r'^[-\s]+', '', c['reason'])[:40]}" if c.get("reason") else ""), **({"u": c["url"]} if c.get("url") else {}), **({"bad": 1} if ch < 0 else {})})
    # ② 시장 전체: maddingStock 월요일 '5% 대량보유 · 자산운용사 동향' (tg_reports.big5) → 한 줄 요약, 자세한 건 신호 탭
    short = lambda m: re.sub(r"(자산운용투자일임|자산운용|투자자문|인터내셔널)$", "", m or "")  # noqa: E731
    for w in _j("tg_reports").get("b5w") or []:
        if (w.get("d") or "") < cut:
            continue
        R = [r for r in w.get("rows") or [] if r.get("s") != "참고"]
        new, up = [r for r in R if r.get("a") is None], [r for r in R if r.get("a") is not None and r["b"] > r["a"]]
        dn = [r for r in R if r.get("a") is not None and r["b"] < r["a"]]
        add(w["d"], "", "🏦 운용사 5%", f"{w.get('wk', '')} 접수 — 운용사 보고 {w.get('n')}건 (전체 {w.get('all_n')}건)"
            + (f" · 🆕 새로 5% 넘김 {len(new)}곳 ({', '.join(f'{r['n']}·{short(r['m'])}' for r in new)})" if new else "")
            + f" · ▲ 늘림 {len(up)} · ▼ 줄임 {len(dn)}" + (f" (5% 아래로 {sum(r['b'] < 5 for r in dn)})" if any(r["b"] < 5 for r in dn) else ""),
            u=w.get("u", ""), go="#signal", g="공통")
    # ⏰ 6개월 앞 일정 (alarms) — 보이기 시작한 날부터 7일
    for a in alarms(today):
        if cut <= a["s"] <= today.isoformat():
            add(a["s"], a.get("code", ""), "⏰ 6개월 앞 일정", ("" if a.get("code") else a["name"] + " ") + f"{a.get('dl') or '%s년 %d/%d' % (a['d'][2:4], int(a['d'][5:7]), int(a['d'][8:10]))} — {a['t']}"
                + (f" (늦게 넣은 일정 · 원래 알림일 {a['al']})" if a.get("late") else ""), u=a.get("u", ""), go="#signal", g=a["g"])
    # ✅ 일정 끝남 (사용자 12/10 "일정이 끝나면 끝났다고 음영 처리 + 알림·언급") — 지난 timeline.json 의 done (어제까지 '앞으로 1년' 이던 줄)
    #   결과(res)는 PC 매일 점검(tools/catalyst_task.md)이 timeline.yaml 그 줄에 한 줄로 적음
    for a in _j("timeline").get("done") or []:
        if cut <= a["d"] <= today.isoformat():
            add(a["d"], a.get("code", ""), "✅ 일정 끝남", ("" if a.get("code") else a["name"] + " ") + f"{a.get('dl') or a['d'][2:].replace('-', '/')} — {a['t']}"
                + (f" → 결과: {a['res']}" if a.get("res") else " · 결과는 확인 중"), u=a.get("u", ""), go="#signal", g=a["g"])
    # 📌 꼭 알 소식 (사용자 12/10 "내가 꼭 알아야 되는 뉴스 · 채널끼리 중복되는 내용도 있어서") — 텔레그램 채널 기사 가운데 PC Claude 가
    #   원문을 읽고 ★★★(imp 3: 실적·수주·증설·규제·소송·대주주·가격 인상)로 매긴 내 종목 것만 · 여러 채널이 같은 기사면 tg_news 가 이미 한 줄로 합침
    for a in (_j("tg_news").get("items") or []) + (_j("cn_news").get("items") or []):  # + 🌏 중국·아시아 소식 (12/24)
        if a.get("imp") == 3 and cut <= (a.get("d") or "")[:10] <= today.isoformat():
            for c in [c for c in a.get("codes") or [] if c in S][:2]:
                add(a["d"][:10], c, "📌 꼭 알 소식", a["t"] + (f" (채널 {len(a['src'])}곳)" if len(a.get("src") or []) > 1 else ""), u=a.get("u", ""), x=(a.get("x") or [])[:2], hm=a.get("hm", ""))
    # 📖 IR협의회·대학 동아리 심층 리포트 (사용자 12/23 "올라오면 나한테 언급하고 저장받을 수 있게") — 내 종목이면 그 종목 줄, 아니면 날짜·곳마다 한 줄 · 받는 링크는 📚 리포트 탭
    U, nm = {}, {v[0]: c for c, v in S.items()}
    for x in _j("rep_day").get("uni") or []:
        if cut <= x["d"][:10] <= today.isoformat():
            c = nm.get(x.get("co")) or next((c for n, c in nm.items() if len(n) > 2 and x["ch"] != "kirs" and n in x["t"]), "")
            U.setdefault((x["d"][:10], c, x["ch"]), []).append(x)
    for (d, c, ch), L in U.items():
        one = lambda x: " ".join(p for p in (x.get("co"), f"“{x['t'][:70]}”", f"({x['pg']}쪽)" if x.get("pg") else "") if p)  # noqa: E731
        add(d, c, "📖 심층 리포트", f"{ {'kirs': '한국IR협의회', 'yigreport': 'YIG(연세대)', 'ku_kuvic': 'KUVIC(고려대)'}.get(ch, ch)} — " + " · ".join(map(one, L)), u=L[0]["u"] if len(L) == 1 else "", go="#repday", g=None if c else "공통")
    # 📌 큰 사건 (events.json) · 📈 이익 추정치 1주 변화 (3% 넘게)
    for ev in _j("events") if isinstance(_j("events"), list) else []:
        if (ev.get("date") or "") >= cut and str(ev.get("code")) in S:
            add(ev["date"], str(ev["code"]), "📌 사건", ev.get("title", ""), x=ev.get("easy"))
    dd = (D.get("updated_at") or "")[:10]
    for s in D.get("stocks") or []:
        e, code = s.get("est") or {}, str(s.get("code"))
        if dd >= cut and code in S and isinstance(e.get("1주"), (int, float)) and abs(e["1주"]) >= 3:
            add(dd, code, "📈 추정치", f"{e.get('y', '')}년 {e.get('what', '이익')} 추정치 1주 {e['1주']:+.1f}%" + (f" · 1개월 {e['1개월']:+.1f}%" if isinstance(e.get("1개월"), (int, float)) else ""))
            items[-1].update({k: e[k] for k in ("v", "un", "cd", "yrs", "reps") if e.get(k)})  # 얼마에서 얼마로 · 바뀐 날 · 그 무렵 리포트 (사용자 12/3, 화면 feedEst)
    # 📰 뉴스는 새 소식에 안 띄움 (사용자 12/8 "뉴스는 다 빼 줘 — 뉴스는 내가 빠뜨린 일정을 찾는 데만, 그게 촉매·트리거") → 기사 속 일정만 timeline() 의 ncal
    # 🛠 사이트에 반영 · 🤖 자동 정리 (커밋 제목, 봇 정기 갱신은 뺌) — 제목에 종목 이름이 있으면 그 종목 묶음
    for d, hm, an, subj, body in commits(cut) if git else []:
        if BOT.match(subj) or an in ("valuation-bot", "github-actions[bot]"):
            continue
        code = next((c for c, (nm, *_) in S.items() if nm in subj or (re.fullmatch(r"[A-Z]{2,5}", c) and re.search(rf"\b{c}\b", subj))), "")
        add(d, code, "🤖 자동 정리" if AUTO.search(subj) else "🛠 사이트 반영", subj.lstrip("﻿")[:150], hm=hm, g=None if code else "공통", x=body)
    items = merge_dups(items)
    items.sort(key=lambda x: (x["d"], -PRI.get(x["g"], 3), x["hm"]), reverse=True)
    return {"updated_at": now_kst().strftime("%Y-%m-%d %H:%M"), "days": DAYS, "items": items}


DUP_K = ("⏰ 6개월 앞 일정", "✅ 일정 끝남", "📌 꼭 알 소식")  # 남길 줄 순서 (다가올 일정이 먼저) · 📌 사건은 타임라인에도 들어가서 뺌
NUM_TOK = re.compile(r"(\d[\d,]*(?:\.\d+)?)\s*(억|조|만|원|달러|%|곳|나노)")


def merge_dups(items):
    """같은 종목·같은 내용 줄은 하나만 (사용자 12/17 "중복 내용은 없애고 출처가 다르면 링크만 옆에" — 삼성 텍사스 투자 📌 2줄 + ⏰ 1줄, 결산배당 ⏰ 2줄).
    같은 내용 = 금액·개수 숫자 ('1,330억'·'4,500원'·'3곳')가 2개 넘게 겹침 → ⏰ 다가올 일정 > ✅ 끝난 일정 > 📌 소식, 같으면 글이 가장 긴 줄만 남김
    (현대모비스 ✅ 12/14 매수청구 결과 + ⏰ 12/18 이사회 → 이사회 줄) · 날짜는 가장 새것, 다른 줄의 원문 링크는 also 로.
    shortcut: 숫자 없는 같은 소식은 못 잡음 — 그런 중복이 보이면 제목 글자 겹침도 보기."""
    tok = lambda x: {m[1].replace(",", "") + m[2] for m in NUM_TOK.finditer(" ".join([x["t"], *(x.get("x") if isinstance(x.get("x"), list) else [])]))}  # noqa: E731
    G = []
    for x in items:
        if x.get("code") and x["k"] in DUP_K:
            T = tok(x)
            g = next((g for g in G if g[0][0]["code"] == x["code"] and any(len(T & t) >= 2 for _, t in g)), None)
            (g.append((x, T)) if g else G.append([(x, T)]))
    drop = set()
    for g in (g for g in G if len(g) > 1):
        L = [x for x, _ in g]
        keep = min(L, key=lambda x: (DUP_K.index(x["k"]), -len(x["t"]) - sum(map(len, x.get("x") or []))))
        keep["d"], us = max(x["d"] for x in L), {keep.get("u")}
        for x in L:
            if x is not keep:
                drop.add(id(x))
                if x.get("u") and x["u"] not in us:
                    us.add(x["u"])
                    keep.setdefault("also", []).append({"u": x["u"], "k": x["k"], "hm": x.get("hm", ""), "t": x["t"][:80]})
    return [x for x in items if id(x) not in drop]


TL_DAYS = 90


def big_moves(t, c, cut, k=2.5, floor=4.0):
    """하루 등락이 지난 1년 하루 변동폭(표준편차)의 k배 넘고 floor% 넘는 날 [(YYYY-MM-DD, %)] — t = 'YY-MM-DD' 일봉 날짜, c = 종가."""
    r = [("20" + t[i], (c[i] / c[i - 1] - 1) * 100) for i in range(1, len(c)) if c[i - 1]]
    y = [v for _, v in r[-250:]]
    if len(y) < 60:
        return []
    m = sum(y) / len(y)
    lim = max(k * (sum((v - m) ** 2 for v in y) / len(y)) ** 0.5, floor)
    return [(d, v) for d, v in r if d >= cut and abs(v) >= lim]


def timeline(today=None):
    """🗓 종목별 주요 타임라인 (사용자 11/15 엔비디아 그림 오른쪽 '주요 타임라인') → timeline.json.
    지난 90일: 실적·중요 공시·목표가 상향/하향·큰 사건·📰 이슈·수출·하루 큰 주가 변동(그날 기사 제목) + 다가올 실적 일정."""
    today = today or now_kst().date()
    cut, td = (today - timedelta(days=TL_DAYS - 1)).isoformat(), today.isoformat()
    S, tl = stocks(), {}
    prev = _j("timeline").get("stocks") or {}
    put = lambda code, row: tl.setdefault(code, []).append({k: v for k, v in row.items() if v})  # noqa: E731
    for it in build(today, TL_DAYS, git=False)["items"]:
        k, t = it["k"], it["t"]
        if k in ("🌏 증권사 요약", "📈 추정치", "📦 수출", "⏰ 6개월 앞 일정", "✅ 일정 끝남", "📌 꼭 알 소식") or k.startswith("📢") or (k == "📑 리포트" and not re.search("상향|하향", t)):
            continue  # 공시·수출은 아래에서 따로 묶음 · 목표가 그대로인 리포트는 뺌
        head, _, who = t.partition(" — ")
        if k == "📑 리포트":  # '리포트 3개 · 목표가 상향 2 · 하향 1' → '목표가 상향 2 · 하향 1 (리포트 3개)'
            head = "목표가 " + " · ".join(re.findall(r"(?:상향|하향) \d+", head)) + f" ({re.search(r'리포트 \d+개', head)[0]})"
        row = {"d": it["d"], "k": k, "t": head if k == "📑 리포트" else t.split(" · ✅")[0], "u": it.get("u"), "x": who.split("; ") if k == "📑 리포트" and who else it.get("x"),
               "bad": int(k == "📑 리포트" and "하향" in t and "상향" not in t), "good": int(k == "📑 리포트" and "상향" in t and "하향" not in t)}
        if it["code"]:
            put(it["code"], row)
    # 📦 수출: 같은 기간을 여러 채널이 올리면 처음 것 하나 · 그 종목 품목만 · 1~10일·1~20일 잠정은 최근 30일 것만 (한 달 치는 90일 다)
    seen, d30 = set(), (today - timedelta(days=30)).isoformat()
    for e in _j("exp_ten").get("ten") or []:
        m = re.search(r"\d{4}-\d{2}-\d{2}", e.get("src", ""))
        if not m or m[0] < cut or (e.get("upto", 31) < 28 and m[0] < d30):
            continue
        for k, nm in EXP_NAME.items():
            if not e.get(k) or (e["p"], k) in seen:
                continue
            seen.add((e["p"], k))
            it, v = ("", e[k]["전체"]) if "전체" in e[k] else next(iter(e[k].items()))
            if v[1] is not None:
                for code in EXP_CODES[k]:
                    if code in S:
                        put(code, {"d": m[0], "k": "📦 수출", "t": f"{e['p']} {nm}{' ' + it if it else ''} 수출 {v[1]:+.0f}% (1년 전보다 · {e.get('who', '')})", "u": e.get("u")})
    # ✍️ 손으로 넣은 줄 (사용자 전달 그림·글의 타임라인) — config/timeline.yaml
    for code, rows in tl_yaml(today).items():
        for r in rows or []:
            put(str(code), {"d": str(r["d"]), "k": r.get("k", "🗞 주요 일"), "t": r["t"], "u": r.get("u"), "dl": r.get("dl"), "src": r.get("src"),
                            "bad": int(bool(r.get("bad"))), "good": int(bool(r.get("good"))), "up": int(str(r["d"]) >= td), "add": r.get("add"), "chk": r.get("chk"), "imp": r.get("imp"), "grp": r.get("grp")})  # chk = 뉴스 확인 (정정·거짓뉴스) → 일정 칸 맨 위 · imp = 손으로 정한 별 (12/15 전엔 여기서 빠져 화면 규칙 별만 보였음)
    for code, fs in (_j("filings").get("companies") or {}).items():
        by = {}
        for f in fs or []:  # 국민연금 같은 기관 대주주의 매일 사고팖은 뺌 (임원·최대주주 매매가 아님)
            if (f.get("d") or "") >= cut and code in S and "국민연금" not in f.get("t", ""):
                by.setdefault((f["d"], f.get("k", "공시")), []).append(f)
        for (d, k), fl in by.items():
            x = [f.get("t", "") + (f" · {f['x']}" if f.get("x") not in (None, "", "0억") else "") for f in fl]
            lv = {f.get("lv") for f in fl}
            put(code, {"d": d, "k": f"📢 {k}", "t": x[0] + (f" 외 {len(x) - 1}건" if len(x) > 1 else ""), "x": x if len(x) > 1 else None,
                       "u": fl[0].get("u"), "bad": int("bad" in lv), "good": int("good" in lv and "bad" not in lv)})
    news = {str(s["code"]): s for s in _j("news").get("stocks") or []}
    for code, st in news.items():  # 🏢 회사 뉴스룸 ⭐ 글 (사용자 12/16 "뉴스룸에 중요한 게 있으면 꼭 언급")
        for x in st.get("room") or []:
            if x.get("imp") and x["d"][:10] >= cut and code in S:
                put(code, {"d": x["d"][:10], "k": "🏢 뉴스룸", "t": x["t"], "u": x["u"]})
    for code, st in news.items():
        for i in st.get("issues") or []:  # 📰 핵심 이슈 (사용자 전달·손으로 고정한 줄) — 날짜가 '10/3' 꼴
            m = re.fullmatch(r"(\d{1,2})/(\d{1,2})", i.get("d", ""))
            if m and code in S:
                d = date(today.year, int(m[1]), int(m[2]))
                d = (d.replace(year=d.year - 1) if d > today else d).isoformat()
                if d >= cut:
                    put(code, {"d": d, "k": "📰 이슈", "t": i.get("t", ""), "u": i.get("u")})
    for code, (_, _, mk) in S.items():
        o = _j(f"ohlc/{code}").get("dd") or {}
        own = (news.get(code) or {}).get("own") or []
        for d, v in big_moves(o.get("t") or [], o.get("c") or [], cut):
            # 그날 기사 = 그날(미국은 한국 시간 다음 날 아침까지) 가장 많은 곳이 쓴 제목 — 원인이라고 확정한 건 아님 · 뉴스는 3주치만 있어서 지난 줄의 제목은 이어받음
            ds = {d, (date.fromisoformat(d) + timedelta(days=1)).isoformat()} if mk == "US" else {d}
            h = max((x for x in own if (x.get("d") or "")[:10] in ds), key=lambda x: x.get("n") or 1, default=None)
            old = next((r for r in prev.get(code, []) if r.get("d") == d and r.get("mv") is not None and r.get("h")), {})
            put(code, {"d": d, "k": "📈 주가 급등" if v > 0 else "📉 주가 급락", "t": f"하루 {v:+.1f}%", "mv": round(v, 1),
                       "h": h and h.get("t") or old.get("h"), "u": h and h.get("u") or old.get("u"), "bad": int(v < 0), "good": int(v > 0)})
    for e in _j("ir_calendar").get("items") or []:
        code = str(e.get("code"))
        if (e.get("when") or "")[:10] >= td and code in S:
            put(code, {"d": e["when"][:10], "k": "🗓 예정", "t": e.get("title") or "실적 발표", "u": e.get("url"), "up": 1})
    out = {}
    for code in S:
        rows, keys = [r for r in tl.get(code, []) if r["d"] >= cut], set()
        new = {(r["d"], r["k"]) for r in rows}  # 실적 줄은 다음 분기가 나오면 원본에서 사라져서 지난 파일에서 이어받음
        rows += [r for r in prev.get(code, []) if r.get("k") == "🧾 실적" and r.get("d", "") >= cut and (r["d"], r["k"]) not in new]
        uniq = []
        for r in sorted(rows, key=lambda r: (r["d"], r["k"])):
            if (r["d"], r["k"], r["t"]) not in keys:
                keys.add((r["d"], r["k"], r["t"]))
                uniq.append(r)
        past, up = [r for r in uniq if not r.get("up")], [r for r in uniq if r.get("up")]
        if past or up:
            out[code] = past[-30:] + up
    # 📅 앞으로 1년 일정 모음 (사용자 12/3 "1년 뒤까지 일정을 수합해서 정리") — 손으로·주간 점검·캘린더·텔레그램 줄 + 실적 예정, 우리 종목이 아닌 열쇠(회사·업종)도
    yr, seen = (today + timedelta(days=365)).isoformat(), set()
    cal = [{k: v for k, v in {"code": c if c in S else "", "name": S[c][0] if c in S else c, "g": S[c][1] if c in S else "공통", "d": r["d"], "dl": r.get("dl"), "k": r["k"],
                              "t": r["t"], "u": r.get("u"), "src": r.get("src"), "add": r.get("add"), "imp": r.get("imp"), "grp": r.get("grp")}.items() if v}  # grp = 같은 일 묶음 (화면이 한 줄로) · imp = 손으로 정한 중요도 1~3 (없으면 화면이 규칙으로)
           for c, rows in tl.items() for r in rows if r.get("up") and td <= r["d"] <= yr and "날짜 없음" not in (r.get("dl") or "") and not (seen & {(c, r["d"], r["t"])} or seen.add((c, r["d"], r["t"])))]
    cal.sort(key=lambda a: (a["d"], PRI.get(a["g"], 3)))
    # 🔎 뉴스에서 찾은 일정 (사용자 12/8) — 내 종목 기사 속 앞으로의 일정 (tg_news sch, PC Claude 가 원문에서 뽑음) 가운데 손으로 적은 일정에 없는 것
    #   '이미 있다' = 같은 종목 · 날짜 ±45일 안에 낱말 2개 넘게 겹치는 일정 (손으로 적은 것 · 먼저 뽑은 뉴스 일정)
    wd = lambda t: set(re.findall(r"[가-힣A-Za-z]{2,}", t)) - {"예정", "발표", "계획", "목표", "예상", "전망", "내년", "올해", "연내", "상반기", "하반기"}  # noqa: E731
    near = lambda c, d, t, L: any(x["code"] == c and abs((date.fromisoformat(x["d"]) - date.fromisoformat(d)).days) <= 45 and len(wd(t) & wd(x["t"])) >= 2 for x in L)  # noqa: E731
    mine, ncal = [{"code": c, "d": r["d"], "t": r["t"]} for c, rows in tl.items() for r in rows if r.get("up")], []
    for a in (_j("tg_news").get("items") or []) + (_j("cn_news").get("items") or []):
        for s in a.get("sch") or []:
            d, w = when_date(s.get("when", ""), a.get("d") or td), s.get("when", "")
            if not d or not td <= d <= yr or (s.get("kind") == "예상" and "월" not in w):  # 날짜 없는 '예상'(업계 전망)은 뺌
                continue
            for c in [c for c in a.get("codes") or [] if c in S and not near(c, d, s["what"], mine + ncal)]:
                ncal.append({"code": c, "name": S[c][0], "g": S[c][1], "d": d, "dl": f"{w} ({'회사·정부 발표' if s.get('kind') == '확정' else '기사 속 예상'})", "k": "⭐ 뉴스", "imp": a.get("imp"),  # imp = PC Claude 가 원문을 읽고 매긴 중요도 1~3 (없으면 화면 규칙)
                             "t": s["what"], "u": a.get("u"), "src": f"{a.get('d', '')[5:].replace('-', '/')} 기사 '{a['t'][:50]}' — {' · '.join((a.get('src') or [])[:2])}"})
    ncal.sort(key=lambda a: (a["d"], PRI.get(a["g"], 3)))
    return {"updated_at": now_kst().strftime("%Y-%m-%d %H:%M"), "days": TL_DAYS, "stocks": out, "alarm": alarms(today), "cal": cal, "ncal": ncal, "done": done_rows(today, S, cal)}


def done_rows(today, S, cal, prev=None):
    """✅ 막 끝난 일정 14일 (사용자 12/10) — 지난 timeline.json 의 '앞으로 1년'(cal)·done 에 있던 줄이 날짜를 지나면 + 미리 넣어 둔(add < 날짜) 손 일정.
    결과 res = timeline.yaml 그 줄의 res · 같은 글이 아직 앞으로 목록에 있으면(날짜만 미뤄짐) 뺌."""
    td, d14, P = today.isoformat(), (today - timedelta(days=14)).isoformat(), _j("timeline") if prev is None else prev
    kk = lambda a: (a.get("code") or a["name"], a["t"])  # noqa: E731
    Y = [(str(c), r) for c, rows in tl_yaml(today).items() for r in rows or []]
    res = {(c, r["t"]): r["res"] for c, r in Y if r.get("res")}
    boot = [{k: v for k, v in {"code": c if c in S else "", "name": S[c][0] if c in S else c, "g": S[c][1] if c in S else "공통", "d": str(r["d"]), "dl": r.get("dl"),
                               "k": r.get("k", "🗞 주요 일"), "t": r["t"], "u": r.get("u"), "src": r.get("src"), "imp": r.get("imp")}.items() if v}
            for c, r in Y if r.get("add") and str(r["add"]) < str(r["d"]) and d14 <= str(r["d"]) < td]
    later, out, seen = {kk(a) for a in cal}, [], set()
    for a in (P.get("done") or []) + (P.get("cal") or []) + boot:
        if d14 <= a["d"] < td and kk(a) not in later and (kk(a), a["d"]) not in seen:
            seen.add((kk(a), a["d"]))
            out.append({**a, **({"res": res[kk(a)]} if kk(a) in res else {})})
    return sorted(out, key=lambda a: a["d"], reverse=True)

def when_date(w, base):
    """기사 속 '언제' 말 → 그 기간 마지막 날 'YYYY-MM-DD' ('2027년 1월 말' → 1/31 · '내년 2월 18일' · '2027년 상반기' → 6/30 · '연내' → 12/31). 못 읽으면 None.
    해가 안 적힌 'M월'이 기사 날짜보다 앞이면 내년."""
    import calendar
    by, y = int(base[:4]), re.search(r"(20\d\d)\s*년", w)
    yy = int(y[1]) if y else by + 1 if "내년" in w else by if re.search(r"연내|올해|올\s|이달|\d+\s*월", w) else None
    if yy is None:
        return None
    end = lambda m: f"{yy}-{m:02d}-{calendar.monthrange(yy, m)[1]:02d}"  # noqa: E731
    if (m := re.search(r"(\d{1,2})\s*월\s*(\d{1,2})\s*일", w)) and 1 <= int(m[1]) <= 12:
        d = f"{yy}-{int(m[1]):02d}-{min(int(m[2]), calendar.monthrange(yy, int(m[1]))[1]):02d}"
    elif (m := re.search(r"(\d{1,2})\s*(?:~\s*(\d{1,2})\s*)?월", w)) and 1 <= int(m[2] or m[1]) <= 12:
        d = end(int(m[2] or m[1]))
    elif (m := re.search(r"([1-4])\s*분기", w)):
        d = end(int(m[1]) * 3)
    else:
        d = end(6) if "상반기" in w else end(12)
    return d if y or d >= base else f"{yy + 1}{d[4:]}"


TRAILER = re.compile(r"^(Co-Authored-By|Claude-Session|Signed-off-by):", re.I)


def body_lines(b):
    """커밋 본문 → 내용 줄 (앞 '- ' 와 서명 줄은 뺌, 최대 15줄)."""
    return [ln.strip().lstrip("-•· ").strip() for ln in (b or "").splitlines() if ln.strip() and not TRAILER.match(ln.strip())][:15]


def commits(cut):
    """(날짜, 시:분, 작성자, 제목, 본문 줄) — 한국 시간."""
    try:  # %cI = 커밋한 곳의 시간대가 붙은 시각 → 한국 시간으로 (윈도·리눅스 TZ 설정과 상관없이) · %x1e = 커밋 사이 구분 (본문에 줄바꿈이 있어서)
        out = subprocess.run(["git", "log", f"--since={cut}T00:00:00+09:00", "--format=%cI%x09%an%x09%s%x09%b%x1e"],
                             cwd=ROOT, capture_output=True, text=True, encoding="utf-8", timeout=30).stdout
    except (OSError, subprocess.SubprocessError):
        return []
    rows, kst = [], timezone(timedelta(hours=9))
    for rec in out.split("\x1e"):
        p = rec.strip("\n").split("\t", 3)
        if len(p) == 4:
            t = datetime.fromisoformat(p[0]).astimezone(kst)
            if t.date().isoformat() >= cut:
                rows.append((t.strftime("%Y-%m-%d"), t.strftime("%H:%M"), p[1], p[2], body_lines(p[3])))
    return rows


ARCH_DAYS, ARCH_FIRST = 400, 200


def archive(items):
    """🔎 지난 소식 쌓기 (사용자 11/27 "7일 지나면 날아가는 게 아쉽다 — 종목을 검색하면 옛날 것까지 타임라인으로") → site/data/feed_all.json.
    7일 치 새 소식을 올 때마다 합침 (같은 날·종목·종류·글은 한 번, 추정치는 종목마다 하루 한 줄). 🛠·🤖 커밋 줄은 뺌 (git 에 있음).
    처음엔 지금 자료에 날짜가 남아 있는 만큼(리포트 6개월·공시 1년)을 한 번에 채움."""
    path = DATA / "feed_all.json"
    try:
        old = json.loads(path.read_text(encoding="utf-8")).get("items") or []
    except (OSError, ValueError):
        old = []
    if not old:
        items = build(days=ARCH_FIRST, git=False)["items"]
    key = lambda x: (x["d"], x.get("code", ""), x["k"]) + (() if x["k"] == "📈 추정치" else (x["t"].rsplit(" — ", 1)[0].removeprefix("‼️ ") if x["k"] == "📰 뉴스" else x["t"],))  # noqa: E731 - 뉴스는 쓴 곳이 늘어도 한 줄
    cut, seen, out = (now_kst().date() - timedelta(days=ARCH_DAYS)).isoformat(), set(), []
    for x in [*items, *old]:
        if x["k"].startswith(("🛠", "🤖", "📰 업종", "📰 뉴스")) or x["d"] < cut or key(x) in seen:  # 뉴스는 12/8 부터 안 쌓음 (예전에 쌓인 것도 지움)
            continue
        seen.add(key(x))
        out.append({k: x[k] for k in ("d", "code", "name", "g", "k", "t", "u", "go", "bad", "also") if x.get(k)})
    out.sort(key=lambda x: x["d"], reverse=True)
    return {"updated_at": now_kst().strftime("%Y-%m-%d %H:%M"), "items": out}


if __name__ == "__main__":
    if sys.argv[1:] == ["--test"]:
        assert _usd(64601000000.0) == "646억$" and _usd(864888000.0) == "8.6억$" and _eok(1962) == "1,962억" and _eok(12345) == "1.2조" and _won(1800000) == "180만원" and _won(52000) == "52,000원"
        assert kr_all_line({"rows": {"2026-10": {"x": 1, "y": 1}, "2026-11": {"x": 1216.4, "y": 100.2, "c": 96.8}}}) == "11월 전체 수출 1,216.4억 달러 — 1년 전보다 +100.2% · 시장 예상 +96.8% 보다 높음"
        assert kr_all_line({"rows": {"2026-12": {"x": 900, "y": -3.25}}}) == "12월 전체 수출 900.0억 달러 — 1년 전보다 -3.2%"
        assert BOT.match("데이터 갱신 2026-11-11 13:29") and not BOT.match("📦 수출입 탭: …") and AUTO.search("삼성전기 3Q26 실적발표 요약 (발표 자막)")
        b = "2026-12-08"
        assert [when_date(w, b) for w in ("2027년 1월 말", "내년 2월 18일", "2027년 상반기", "연내", "2027년 2~3월", "2027년 1분기", "12월 15일", "3월", "미정", "2026년 안", "내년")] == \
            ["2027-01-31", "2027-02-18", "2027-06-30", "2026-12-31", "2027-03-31", "2027-03-31", "2026-12-15", "2027-03-31", None, "2026-12-31", "2027-12-31"]
        assert [same_rep({"d": "2026-12-22", "t": "가", "tp": 10}, z) for z in ({"d": "2026-12-22 08:00", "t": "나"}, {"d": "2026-12-23", "t": "나"}, {"d": "2026-12-23", "t": "나", "tp": 10}, {"d": "2026-12-23", "t": "가"}, {"d": "2026-12-24", "t": "가"})] == [True, False, True, True, False]
        assert body_lines("- 가 줄\n\n- 나 줄\nCo-Authored-By: x\nClaude-Session: y") == ["가 줄", "나 줄"]
        assert [co_rep(x, n, c) for x, n, c in [({"ch": "DOC_POOL", "t": "[삼성생명 / 생명보험]", "pdf": True}, "삼성전자", "005930"), ({"ch": "DOC_POOL", "t": "[삼양식품 (003230) / 음식료]"}, "삼양식품", "003230"),
                ({"ch": "ked_epic_ai", "t": "[✨ 리서치 요약] 에스피지 목표주가 상향", "tp": 1}, "삼성전자", "005930"), ({"ch": "DOC_POOL", "t": "KIWOOM WEEKLY", "firm": "키움증권"}, "키움증권", "039490"),
                ({"ch": "DOC_POOL", "t": "탄탄해진 이익 구조", "who": "삼성증권", "tp": 360000}, "삼성전자", "005930")]] == [False, True, False, False, True], "기업 리포트만"
        bd = lambda dl: months_before(base_day("2099-12-31", dl))  # noqa: E731 - 사용자 11/30 예: 28년 → 27-07-01 · 27년 하반기 → 27-01-01 · 27년 4월 → 26-10-01
        assert [bd(x) for x in ("28년 (회사 계획)", "27년 하반기", "27년 4월", "27년 1분기", "27년 말 (목표)", "2027년 3Q", "27년 상반기 (FY27 하반기)")] == [
            "2027-07-01", "2027-01-01", "2026-10-01", "2026-07-01", "2027-06-01", "2027-01-01", "2026-07-01"], "기준일 − 6개월"
        assert base_day("2027-01-06") == "2027-01-06" and months_before("2027-08-31") == "2027-02-28" and base_day("2027-01-31", "1월 말") == "2027-01-31"
        assert base_day("2027-03-31", "27년 1분기 착공 → 28년 5월 준공") == "2027-01-01"  # 12/21 '→' 뒤 5월을 읽어 기준일이 날짜보다 늦어져 🔔 새 소식이 멈췄음
        assert all(a["s"] >= a["al"] and a["d0"] <= a["d"] for a in alarms()), "알림 줄"
        assert [who5(x) for x in ("FILLIMITED", "MiriCapitalManagementLLC", "M&GINVESTMENTMANAGEMENTLIMITED", "국민연금공단", "SomeNewFundLLC")] == [
            "피델리티(FIL)", "미리캐피탈", "M&G", "국민연금공단", "Some New Fund LLC"], "5% 보고자 이름"
        K, A = "📌 꼭 알 소식", "⏰ 6개월 앞 일정"
        md = merge_dups([{"code": "1", "k": K, "d": "2026-12-17", "t": "미국 상무부 발표", "x": ["370억 달러 → 1,330억 달러, 공장 5곳"], "u": "a"},
                         {"code": "1", "k": K, "d": "2026-12-17", "t": "텍사스 1330억 달러로", "x": ["370억 달러에서 최대 1,330억 달러, 팹 3곳"], "u": "b"},
                         {"code": "1", "k": A, "d": "2026-12-16", "t": "27년 테일러 — 370억$ → 1,330억$ (약 181조 원) · 3곳에 750억$ · 길게 쓴 일정 줄", "u": "c"},
                         {"code": "1", "k": A, "d": "2026-12-17", "t": "배당 1주 4,500원 · 6,270원", "u": ""}, {"code": "2", "k": K, "d": "2026-12-17", "t": "370억 1330억", "u": "d"},
                         {"code": "3", "k": "✅ 일정 끝남", "d": "2026-12-14", "t": "매수청구 마감 → 결과 1조 6,000억 · 기준 2,300억 · 긴 글 긴 글", "u": "e"}, {"code": "3", "k": A, "d": "2026-12-17", "t": "12/18 이사회 1조 6,000억", "u": "f"}])
        assert [(x["code"], x["d"], x["u"], [a["u"] for a in x.get("also", [])]) for x in md] == [("1", "2026-12-17", "c", ["a", "b"]), ("1", "2026-12-17", "", []), ("2", "2026-12-17", "d", []),
                                                                                                    ("3", "2026-12-17", "f", ["e"])], md
        f = build()
        assert all(x["d"] >= f["items"][-1]["d"] for x in f["items"]) and all(x["g"] in PRI for x in f["items"]), "정렬·묶음"
        t = ["26-01-%02d" % (i % 28 + 1) for i in range(300)]
        c = [100 + (i % 2) for i in range(299)] + [120]
        assert big_moves(t, c, "2026-01-01") == [("2026-01-%02d" % (299 % 28 + 1), (120 / 100 - 1) * 100)], "큰 등락 = 마지막 +20% 하루만"
        a = archive(f["items"])["items"]
        assert not any(x["k"].startswith(("🛠", "🤖")) for x in a) and all(x["d"] >= y["d"] for x, y in zip(a, a[1:])), "지난 소식 = 커밋 줄 없이 최신 먼저"
        assert second_thu(2026, 12) == date(2026, 12, 10) and second_thu(2027, 6) == date(2027, 6, 10) and second_thu(2027, 12) == date(2027, 12, 9), "만기일 = 둘째 목요일"
        rr = rebal_rows(date(2026, 12, 11))  # 12/10 (만기일 당일)엔 이번 회차도 보임
        assert [r["d"] for r in rr] == ["2027-04-01", "2027-05-20", "2027-06-10", "2027-10-01", "2027-11-18", "2027-12-09"] and base_day(rr[0]["d"], rr[0]["dl"]) == "2027-04-01", rr
        assert rebal_rows(date(2026, 12, 11))[2]["d"] == "2027-06-10" and rebal_rows(date(2026, 12, 9))[2]["d"] == "2026-12-10", "만기일 지나면 다음 번으로"
        tl = timeline()
        assert all(r["d"] <= s[i + 1]["d"] or r.get("up") or s[i + 1].get("up") for s in tl["stocks"].values() for i, r in enumerate(s[:-1])), "타임라인 날짜순"
        assert tl["cal"] and all(a["d"] <= b["d"] for a, b in zip(tl["cal"], tl["cal"][1:])) and all(a["name"] and a["g"] in PRI or a["g"] == "공통" for a in tl["cal"]), "1년 일정 모음"
        S0, cal0 = stocks(), tl["cal"]
        P0 = {"cal": [{"code": "", "name": "가짜 업종", "g": "공통", "d": "2026-12-09", "t": "끝난 일"}, {"code": "", "name": "가짜 업종", "g": "공통", "d": "2026-12-09", "t": cal0[0]["t"]},
                      {"code": "", "name": "가짜 업종", "g": "공통", "d": "2026-11-01", "t": "너무 옛날"}],
              "done": [{"code": "", "name": "가짜 업종", "g": "공통", "d": "2026-12-09", "t": "끝난 일"}]}
        dn = done_rows(date(2026, 12, 11), S0, [{**cal0[0], "name": "가짜 업종", "code": ""}], P0)
        assert [a["t"] for a in dn if a["name"] == "가짜 업종"] == ["끝난 일"], ("끝난 일정 = 14일 안 · 한 번만 · 미뤄진 건 뺌", dn)
        sc = load_yaml("scenario.yaml") or {}
        assert all(c["kind"] in ("dd", "ev", "yr") for x in sc.get("items") or [] for c in x.get("charts") or []) and all(x.get("t") and x.get("d") for x in sc.get("items") or []), "시나리오 카드"
        print("ok", len(f["items"]), "· 타임라인", len(tl["stocks"]), "종목")
    else:
        write_json(DATA / "scenario.json", load_yaml("scenario.yaml") or {})  # 🎬 시나리오 탭 (손으로 쓰는 config/scenario.yaml 을 그대로 옮김)
        write_json(DATA / "track.json", load_yaml("track.yaml") or {})  # 🎯 트래킹 탭 '✍️ 지켜보는 선' (config/track.yaml 그대로)
        write_json(DATA / "best_an.json", load_yaml("best_analyst.yaml") or {})  # 🏆 매경 베스트 애널리스트 → 리포트 줄 꼬리표 (config/best_analyst.yaml 그대로)
        f = build()
        try:  # 💬 시총이 크게 오르고 빠진 이유 한 줄 (사용자 12/22) — 뉴스가 막혀도 새 소식은 그대로
            import cap_why
            cap_why.attach(f["items"], _j("feed").get("items"))
        except Exception as e:  # noqa: BLE001
            print(f"  💬 이유 줄 건너뜀: {str(e)[:80]}")
        write_json(DATA / "feed.json", f)
        print(f"■ 새 소식 {len(f['items'])}개 (7일)")
        a = archive(f["items"])
        write_json(DATA / "feed_all.json", a)
        print(f"■ 지난 소식 쌓기 {len(a['items'])}개 ({a['items'][-1]['d'] if a['items'] else '-'} ~)")
        tl = timeline()
        write_json(DATA / "timeline.json", tl)
        print(f"■ 종목별 타임라인 {len(tl['stocks'])}종목 ({TL_DAYS}일 + 다가올 일정)")
