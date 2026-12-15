"""📦 수출입 탭 (사용자 2026-11-11): 텔레그램 공개 채널의 관세청 1~10일·1~20일·한 달 잠정 글 → site/data/exp_ten.json (tg.yml, 하루 여러 번).
- 교보 음식료·화장품(kyobofnbcosmetic) '⚡️YYYY년 M/1~D 라면|화장품 수출' · '⚡️YYYY년 M월 …' → 나라별 표 (전년비·전월비 = 작년·지난달 같은 기간, how same)
- 다올 박종현(alexppark) '★ YYYY.M월 1-D일 의료기기|화장품 수출데이터' → 품목별 표 (금액 = 1~D일을 한 달로 늘린 값, 작년·지난달 한 달 전체와 비교, how run)
- 한투 김명주·한화 한유정 채널은 같은 때 나온 수출 글의 제목·숫자 줄만 (교차 확인용, 원문은 링크)."""
import calendar
import re
import sys

import pandas as pd

import tg_reports
from common import DATA, now_kst, write_json

KYOBO, DAOL = "kyobofnbcosmetic", "alexppark"
# 한투 김명주 · 한화 한유정 (원화 기준) · HJS_YSK '[전력기기/음식료 수출입 통계 Update]' (표는 그림이라 코멘트 줄만, 사용자 11/11 "라면 트래킹 · 변압기·GIS 관심, 담배는 관심 없음")
CROSS = ["kmj_retailcosmetics", "hanwha_yujunghan", "HJS_YSK"]
ITEM = {"라면": "ramen", "화장품": "cosmetics", "음식료/담배": "ramen", "의료기기": "medx"}
SKIP = ("임플란트", "치과영상장비", "지혈제", "콘택트렌즈", "톡신", "필러")  # 사용자 11/11 "치과·임플란트 이런 건 관심 없어" · 12/11 "미용의료기기만 관심있어" (필러 줄은 기타 화장품과 같은 숫자였음)
KW = {"ramen": "라면", "cosmetics": "화장품|기초|색조|마스크팩", "medx": "톡신|필러|미용의료기기|의료기기", "power": "변압기|GIS|배전반|케이블"}  # 글이 어느 칸 얘기인지
TITLE = re.compile(r"(\d{4})년\s*(\d{1,2})(?:/1\s*~\s*(\d{1,2})|월)\s*(라면|화장품|음식료/담배)\s*수출")
ROW = re.compile(r"^>?\s*([^$>]+?)\s*\$([\d,.]+)m\s*\(yy\s*([+-]?[\d.]+)%,\s*mm\s*([+-]?[\d.]+)%\)")
WD = re.compile(r"\d+월 영업일수\s*:\s*(\d+)일\s*/\s*\d+월 영업일수\s*:\s*(\d+)일\s*/\s*작년\s*(?:\d+월\s*)?영업일수\s*:\s*(\d+)일")  # 한 달 글은 '작년 영업일수' (달 이름 없음, 사용자 12/1 글)
DTITLE = re.compile(r"★\s*(\d{4})\.(\d{1,2})월\s*(?:1-(\d{1,2})일|전월전체)\s*(의료기기|화장품)\s*수출데이터")
# '1. 톡신 38.0 (+21.5% / -11.5%)' · '- 미국 0.4 (…)' (11월~) 또는 '1. 톡신 42.7백만달러 (YoY +3.4%, MoM -18.0%)' · '> 미국 …' (10월까지)
DROW = re.compile(r"^(?:(\d+)\.|[->])\s*(.+?)\s+([\d,.]+)(?:백만달러)?\s*\((?:YoY\s*)?([+-]?[\d.]+%|-)\s*[,/]\s*(?:MoM\s*)?([+-]?[\d.]+%|-)\)")


TRASS = "ked_epic_ai"  # (TRASS-BF) 잠정 수출 — 반도체·전자부품·변압기·화장품·라면 성장률 + '반도체 수출' 글은 금액·D램 단가 (사용자 11/11 "엄청 빨리 올라옴")
TTITLE = re.compile(r"\(TRASS-BF\)\s*(잠정|반도체)\s*수출\s*\|\s*(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일")
# '- 디램: +631% Y/Y, +45% M/M (*ATH*)' (잠정 수출) · '- 디램(모듈포함): 수출액 $10,186mn, Y/Y +631%, M/M +45%' (반도체 수출)
TROW = re.compile(r"^-\s*(.+?):\s*(?:수출액\s*\$([\d,.]+)mn,\s*)?(?:Y/Y\s*([+-]?[\d.]+)%|([+-]?[\d.]+)%\s*Y/Y),\s*(?:M/M\s*([+-]?[\d.]+)%|([+-]?[\d.]+)%\s*M/M)(.*)$")
TUP = re.compile(r"^-\s*(.+?)\s*수출단가는\s*\$([\d,.]+)/kg로\s*전년 대비\s*([+-]?[\d.]+)%,\s*전월 대비\s*([+-]?[\d.]+)%")
TNAME = {"디램(모듈포함)": "디램", "디램(모듈제외)": "디램 (모듈 제외)", "플래시메모리(낸드)": "낸드", "대형변압기(10,000KVA이상)": "대형변압기 (10,000kVA 이상)"}  # 키 = 빈칸 뺀 이름
SK = "skitteam"  # SK증권 반도체 한동희 '[M월 (1~D일)] 반도체 수출액 잠정치' — 품목별 금액 + 지난달·3달 전 같은 기간 대비 (사용자 12/1 "월별·분기별로 이렇게 비교, 반도체는 이렇게도 팔로우")
SKTITLE = re.compile(r"(\d{1,2})월\s*(?:1~(\d{1,2})일\s*)?반도체 수출액 잠정치")
SKROW = re.compile(r"^(DRAM 모듈|DRAM|NAND|MCP|SSD)\s+([\d,.]+)억달러\s*\(([+-]?[\d.]+)%\s*MoM,\s*([+-]?[\d.]+)%\s*QoQ\)")


def parse_sk(text, d):
    """SK증권 글 → {ym, upto, p, rows {DRAM·DRAM 모듈·NAND·MCP·SSD: [억$, 지난달 같은 기간보다 %, 3달 전 같은 기간보다 %]}} · 제목에 해가 없어 글 날짜(d)로 (1월에 올라온 12월 글 = 작년)."""
    m = SKTITLE.search(" ".join(text.strip().split("\n")[:4]))
    if not m:
        return None
    mo, upto = int(m.group(1)), m.group(2)
    y = int(d[:4]) - (1 if mo > int(d[5:7]) else 0)
    rows = {}
    for line in text.split("\n"):
        r = SKROW.match(line.strip())
        if r:
            rows[r.group(1)] = [float(r.group(2).replace(",", "")), float(r.group(3)), float(r.group(4))]
    if not rows:
        return None
    ym, up, p = _ym(y, mo, upto)
    return {"ym": ym, "upto": up, "p": p, "rows": rows}


TITEM = {"디램": "tech", "디램 (모듈 제외)": "tech", "낸드": "tech", "SSD": "tech", "MCP(HBM)": "tech", "반도체장비": "tech", "MLCC": "tech", "PCB": "tech",
         "대형변압기 (10,000kVA 이상)": "power", "화장품": "cosmetics", "라면": "ramen",
         "가정용 미용기기": "cosmetics"}  # 가정용 미용기기 = 에이피알(메디큐브 기기) 쪽이라 화장품 칸에 제 이름 줄로 (사용자 12/1 글) · 동·휘발유·경유·가전 같은 줄은 우리 종목과 멀어서 뺌


def parse_trass(text):
    """TRASS-BF 글 → {ym, upto, p, items {칸: {줄: [금액(백만$)|단가(천$/kg)|None, 전년비, 전월비]}}, ath {칸: [사상 최고 줄]}} · 화장품·라면 줄 이름은 '전체'."""
    m = TTITLE.search(" ".join(text.strip().split("\n")[:2]))
    if not m:
        return None
    _, y, mo, d = m.groups()
    items, ath = {}, {}
    for line in text.split("\n"):
        s = line.strip()
        r, u = TROW.match(s), TUP.match(s)
        if r:
            nm = TNAME.get(r.group(1).replace(" ", ""), r.group(1).strip())
            k = TITEM.get(nm)
            if not k:
                continue
            key = "전체" if nm in ("라면", "화장품") else nm
            items.setdefault(k, {})[key] = [float(r.group(2).replace(",", "")) if r.group(2) else None, float(r.group(3) or r.group(4)), float(r.group(5) or r.group(6))]
            if "ATH" in r.group(7):
                ath.setdefault(k, []).append(key)
        elif u:  # 'DRAM(모듈 제외) 수출단가는 $93,578/kg' → 'D램 단가 (모듈 제외, 천$/kg)'
            g = re.match(r"(\S+?)\s*\((.+)\)$", u.group(1).strip())
            base, note = (g.group(1), g.group(2) + ", ") if g else (u.group(1).strip(), "")
            items.setdefault("tech", {})[f"{base.replace('DRAM', 'D램')} 단가 ({note}천$/kg)"] = \
                [round(float(u.group(2).replace(",", "")) / 1000, 1), float(u.group(3)), float(u.group(4))]
    if not items:
        return None
    last = calendar.monthrange(int(y), int(mo))[1]
    ym, upto, p = _ym(y, mo, None if int(d) >= last else d)
    return {"ym": ym, "upto": upto, "p": p, "items": items, "ath": ath}


def _ym(y, mo, d):
    """(ym, upto, 이름) — d 없음 = 한 달 전체 (upto = 그달 마지막 날)."""
    y, mo = int(y), int(mo)
    last = calendar.monthrange(y, mo)[1]
    return f"{y}-{mo:02d}", int(d) if d else last, f"{mo}월 1~{d}일" if d else f"{mo}월 한 달"


def parse(text):
    """교보 글 → {ym, upto, p, item, rows {나라: [금액(백만$), 전년비, 전월비]}, days} · 다른 글이면 None.
    일평균 칸은 영업일수로 다시 계산되니 안 읽음 · '음식료/담배' 글은 맨 앞 라면 칸만."""
    m = TITLE.search(" ".join(text.strip().split("\n")[:2]))
    if not m:
        return None
    y, mo, d, k = m.groups()
    want, cur, rows = "화장품" if k == "화장품" else "라면", None, {}
    for line in text.split("※", 1)[0].split("\n")[1:]:  # ※ 아래 = 영업일수 감안 일평균
        s = line.strip()
        r = ROW.match(s)
        if r and cur == want:
            rows[r.group(1).strip()] = [float(r.group(2).replace(",", "")), float(r.group(3)), float(r.group(4))]
        elif s and not r and not s.startswith(("*", ">")):
            cur = s  # 칸 이름 줄 (라면 · 소스 · 담배 …)
    w = WD.search(text)
    if "전체" not in rows:
        return None
    ym, upto, p = _ym(y, mo, d)
    return {"ym": ym, "upto": upto, "p": p, "item": ITEM[k], "rows": rows,
            **({"days": {"this": int(w.group(1)), "prev": int(w.group(2)), "ly": int(w.group(3))}} if w else {})}


def parse_daol(text):
    """다올 글 → {ym, upto, p, item, rows {품목 · 나라: [한 달로 늘린 금액(백만$), 전년비, 전월비]}} · 관심 없는 치과·임플란트 등은 뺌."""
    m = DTITLE.search(" ".join(text.strip().split("\n")[:3]))
    if not m:
        return None
    y, mo, d, k = m.groups()
    top, rows = None, {}
    for line in text.split("\n"):
        r = DROW.match(line.strip())
        if not r:
            continue
        nm = r.group(2).strip()
        if r.group(1):
            top = nm
        if top in SKIP:
            continue
        pct = lambda g: None if g == "-" else float(g.rstrip("%"))  # noqa: E731 - 작년에 없던 나라는 '-' (12/1 톡신 독일)
        rows[nm if r.group(1) else f"{top} · {nm}"] = [float(r.group(3).replace(",", "")), pct(r.group(4)), pct(r.group(5))]
    if not rows:
        return None
    ym, upto, p = _ym(y, mo, d)
    return {"ym": ym, "upto": upto, "p": p, "item": ITEM[k], "rows": rows}


# 🏙 다올 '★ YYYY.M월 수출데이터 확정치' 시군구 표 (사용자 11/16 "클래시스·파마리서치·실리콘투만 트래킹") — (품목, 시군구) → 종목 (다올 표 '주요기업' 칸)
STITLE = re.compile(r"★\s*(\d{4})\.(\d{1,2})월\s*수출\s*데이터\s*확정치")
SGG_CO = {("미용 의료기기", "강남구"): "클래시스", ("필러", "강릉시"): "파마리서치", ("화장품", "성남시+강남구+중구"): "실리콘투",
          # 사용자 12/15 "여기서 트래킹하고 싶은 건 화장품이랑 의료기기" → 미용 의료기기 세 지역 다 (클래시스와 견줄 경쟁사 · 업종 흐름)
          ("미용 의료기기", "고양시"): "루트로닉", ("미용 의료기기", "유성구"): "원텍"}


def parse_sgg(text):
    """다올 확정치 글 → {ym, rows {종목: [백만$, 전년비, 전월비]}} · 우리 종목 줄이 없으면 None."""
    m = STITLE.search(" ".join(text.strip().split("\n")[:3]))
    if not m:
        return None
    top, rows = None, {}
    for line in text.split("\n"):
        s = line.strip()
        h = re.match(r"^\d+\.\s*([^>]+?)\s*(?:>|$)", s)  # '2. 미용 의료기기' · '7. 화장품 > 성남시+강남구+중구 …'
        if h:
            top = h.group(1).strip()
        r = re.search(r">\s*(\S+)\s+([\d,.]+)\s*백만달러\s*\(YoY\s*([+-]?[\d.]+)%\s*,\s*MoM\s*([+-]?[\d.]+)%\)", s)
        co = r and SGG_CO.get((top, r.group(1).replace(" ", "")))
        if co:
            rows[co] = [float(r.group(2).replace(",", "")), float(r.group(3)), float(r.group(4))]
    return {"ym": f"{m[1]}-{int(m[2]):02d}", "rows": rows} if rows else None


# 🍜 한화 한유정 '💎삼양식품 10월 수출 확정치' — '삼양식품 10월 수출은 1억 3,530만달러로 전년 대비 58.4% 증가' · '추정 비중은 78.2%' (사용자 11/17 키팩터)
HANWHA = "hanwha_yujunghan"
SY = re.compile(r"삼양식품\s*(\d{1,2})월\s*수출은\s*(?:(\d+)억\s*)?([\d,]+)만\s*달러로\s*전년\s*대비\s*([\d.]+)%\s*(증가|감소)")


def parse_sy(text, d):
    """→ {ym, v: [백만$, 전년비 %, 비중 %|None]} · 그 문장이 없으면 None (글 모양이 바뀌면 화면은 yaml 값 그대로)."""
    t = " ".join(text.split())
    m = SY.search(t)
    if not m:
        return None
    s, mo = re.search(r"추정\s*비중은\s*([\d.]+)%", t), int(m[1])
    y = int(d[:4]) - (mo > int(d[5:7]))  # 1월에 올라온 12월 글
    usd = int(m[2] or 0) * 100 + int(m[3].replace(",", "")) / 100
    return {"ym": f"{y}-{mo:02d}", "v": [round(usd, 2), float(m[4]) * (1 if m[5] == "증가" else -1), float(s[1]) if s else None]}


def cross(x):
    """다른 증권사 채널의 수출 데이터 글 → 제목 + 숫자 줄 (없으면 None)."""
    t = x["text"].strip()
    head = " ".join([s for s in t.split("\n") if s.strip()][:3])
    if "수출" not in head or not re.search(r"잠정|데이터|확정|Update|\d+\s*[~-]\s*\d+일", head):
        return None
    # 숫자 줄 + '(초고압변압기) …' 같은 코멘트 줄 · 담배 문장은 뺌 (사용자 관심 없음 — '(라면 및 담배)' 줄은 라면 문장만)
    no_tob = lambda ln: " ".join(p for p in re.split(r"(?<=\.)\s+", ln.replace("라면 및 담배", "라면")) if "담배" not in p).strip()  # noqa: E731
    lines = [no_tob(ln)[:220] for ln in t.split("\n")[1:] if re.search(r"\d", ln) and re.search(r"%|억|\$|달러", ln) or ln.strip().startswith("(")]
    lines = [ln for ln in lines if ln][:14]
    return {"d": x["d"], "hm": x["hm"], "u": f"https://t.me/{x['id']}", "t": " · ".join([s.strip() for s in t.split("\n") if s.strip()][:2])[:160],
            "items": [k for k, kw in KW.items() if re.search(kw, t)], "lines": lines}


def collect():
    now, fails = now_kst(), []
    cut, ccut = (now - pd.Timedelta(days=400)).strftime("%Y-%m-%d"), (now - pd.Timedelta(days=60)).strftime("%Y-%m-%d")
    tg_reports.PAGES = 8  # 1년 치 10일 글까지 (쪽당 약 20글)
    ten = {}
    for ch, qs, f, how, who in ((KYOBO, ("영업일수", "라면 수출", "화장품 수출"), parse, "same", "교보 음식료·화장품"),
                                (DAOL, ("수출데이터",), parse_daol, "run", "다올 의료기기·화장품"),
                                (TRASS, ("TRASS",), parse_trass, "same", "TRASS-BF (ked_epic_ai)")):
        for q in qs:
            try:
                for x in sorted(tg_reports.search(ch, q, cut), key=lambda x: x["id"]):  # 같은 날 두 글(성장률·반도체 금액)은 차례로 합침
                    r = f(x["text"])
                    if not r:
                        continue
                    hw = "same" if how == "run" and "1~" not in r["p"] else how  # 다올 '전월전체' 글은 한 달 실제 값 (늘린 값 아님)
                    e = ten.setdefault((who, r["ym"], r["upto"]), {"p": r["p"], "ym": r["ym"], "upto": r["upto"], "how": hw, "who": who,
                                                                   "src": f"{who} 텔레그램 {x['d']} (자동)", "u": f"https://t.me/{x['id']}"})
                    for k, rows in (r["items"] if "items" in r else {r["item"]: r["rows"]}).items():
                        old = e.setdefault(k, {})
                        for nm, v in rows.items():  # 금액 있는 줄이 % 만 있는 줄보다 우선
                            if nm not in old or v[0] is not None:
                                old[nm] = v
                    for k, names in r.get("ath", {}).items():
                        e.setdefault("ath", {}).setdefault(k, [])
                        e["ath"][k] = sorted(set(e["ath"][k]) | set(names))
                    if r.get("days"):
                        e["days"] = r["days"]
            except Exception as e:  # noqa: BLE001 - 한 채널이 막혀도 나머지는 모은다
                fails.append(f"{ch} {q}: {str(e)[:60]}")
    sgg = {}
    try:
        for x in sorted(tg_reports.search(DAOL, "확정치", cut), key=lambda x: x["id"]):  # 같은 달 글이 또 오면 나중 글로
            r = parse_sgg(x["text"])
            if r:
                sgg[r["ym"]] = {**r, "src": f"다올 박종현 텔레그램 {x['d']} (자동)", "u": f"https://t.me/{x['id']}", "d": x["d"]}
    except Exception as e:  # noqa: BLE001
        fails.append(f"{DAOL} 확정치: {str(e)[:60]}")
    sy = {}
    try:
        for x in sorted(tg_reports.search(HANWHA, "삼양식품", cut), key=lambda x: x["id"]):  # 같은 달 글이 또 오면 나중 글로
            r = parse_sy(x["text"], x["d"])
            if r:
                sy[r["ym"]] = {**r, "d": x["d"], "u": f"https://t.me/{x['id']}"}
    except Exception as e:  # noqa: BLE001
        fails.append(f"{HANWHA} 삼양: {str(e)[:60]}")
    sk = {}
    try:
        for x in sorted(tg_reports.search(SK, "수출액 잠정치", cut), key=lambda x: x["id"]):  # 같은 기간 글이 또 오면 나중 글로
            r = parse_sk(x["text"], x["d"])
            if r:
                sk[(r["ym"], r["upto"])] = {**r, "d": x["d"], "u": f"https://t.me/{x['id']}"}
    except Exception as e:  # noqa: BLE001
        fails.append(f"{SK}: {str(e)[:60]}")
    posts = {}
    for ch in CROSS:
        try:
            for x in tg_reports.search(ch, "수출", ccut):
                c = cross(x)
                if c:
                    posts[x["id"]] = {"ch": ch, **c}
        except Exception as e:  # noqa: BLE001
            fails.append(f"{ch}: {str(e)[:60]}")
    return {"updated_at": now.strftime("%Y-%m-%d %H:%M"), "ten": sorted(ten.values(), key=lambda e: (e["ym"], e["upto"], e["how"]), reverse=True),
            "sgg": [sgg[k] for k in sorted(sgg)], "sy": [sy[k] for k in sorted(sy)], "sk": [sk[k] for k in sorted(sk)], "posts": sorted(posts.values(), key=lambda p: p["d"] + p["hm"], reverse=True)[:40], "fails": fails}


if __name__ == "__main__":
    if sys.argv[1:] == ["--test"]:  # 자체 점검: 사용자가 11/11 보낸 교보 글 그대로
        t = ("⚡️2026년 11/1~10 라면 수출\n\n라면 \n전체 $50.2m (yy 31%, mm 14%)\n> 중국 $12.9m (yy -1%, mm 3%)\n> 미국 $11.3m (yy 73%, mm 85%)\n\n"
             "※영업일수 감안한 일 평균 수출 \n라면 \n전체 $7.2m (yy 12%, mm -19%)\n\n* 11월 영업일수: 7일 / 10월 영업일수: 5일 / 작년 11월 영업일수: 6일")
        r = parse(t)
        assert r == {"ym": "2026-11", "upto": 10, "p": "11월 1~10일", "item": "ramen", "days": {"this": 7, "prev": 5, "ly": 6},
                     "rows": {"전체": [50.2, 31, 14], "중국": [12.9, -1, 3], "미국": [11.3, 73, 85]}}, r
        r = parse("⚡️2026년 10/1~20 화장품 수출\n\n화장품\n> 전체 $660.7m (yy 80%, mm -23%)\n> 동남아 5국 $1,020.5m (yy -5%, mm 0%)")
        assert r["item"] == "cosmetics" and r["rows"]["동남아 5국"] == [1020.5, -5, 0] and "days" not in r, r
        r = parse("⚡️2026년 10월 음식료/담배 수출\n\n라면\n> 전체 $173.0m (yy 33%, mm 2%)\n> 미국 $31.8m (yy 64%, mm 20%)\n\n소스\n> 전체 $40.0m (yy 43%, mm 4%)")
        assert (r["p"], r["upto"], r["item"], r["rows"]) == ("10월 한 달", 31, "ramen", {"전체": [173.0, 33, 2], "미국": [31.8, 64, 20]}), r
        r = parse("⚡️2026년 11월 화장품 수출\n\n화장품\n> 전체 $1,169.5m (yy 53%, mm -1%)\n> 미국 $252.6m (yy 104%, mm 5%)\n\n기초\n> 전체 $627.9m (yy 61%, mm 7%)\n\n"
                  "*색조=메이크업+립+아이 기준\n** 11월 영업일수: 21일 / 10월 영업일수: 20일 / 작년 영업일수: 20일\n\n※영업일수 감안한 일 평균 수출 \n화장품\n> 전체 $55.7m (yy 46%, mm -6%)")
        assert (r["p"], r["rows"], r["days"]) == ("11월 한 달", {"전체": [1169.5, 53, -1], "미국": [252.6, 104, 5]}, {"this": 21, "prev": 20, "ly": 20}), r
        assert parse("음식료/화장품 데일리 뉴스\nK라면 수출 4.2배") is None
        r = parse_sy("💎삼양식품 10월 수출 확정치역대 최대(추정)\n\n- 무역통계 지역별 데이터로 추정한 삼양식품 10월 수출은 1억 3,530만달러로 전년 대비 58.4% 증가\n\n"
                     "- 삼양식품 추정 비중은 78.2%로 역시 최대치", "2026-11-16")
        assert r == {"ym": "2026-10", "v": [135.3, 58.4, 78.2]}, r
        assert parse_sy("삼양식품 12월 수출은 9,850만달러로 전년 대비 3.1% 감소", "2027-01-15") == {"ym": "2026-12", "v": [98.5, -3.1, None]}
        assert parse_sy("삼양식품(003230/Buy): 모든 변수를 이겨내는 실적", "2026-11-09") is None
        r = parse_daol("[다올 의료기기/화장품 박종현]\n★ 2026.11월 1-10일 의료기기 수출데이터\n(백만달러, YoY / MoM)\n\n1. 톡신 38.0 (+21.5% / -11.5%)\n- 미국 0.4 (-33.0% / -52.7%)\n\n"
                       "2. 미용의료기기 103.9 (-23.1% / -1.7%)\n- 미국 17.0 (+5.1% / -1.1%)\n\n3. 임플란트 59.3 (-7.0% / -15.8%)\n- 중국 16.6 (-17.4% / -25.0%)\n\n5. 필러 351.8 (+40.1% / -17.6%)")
        assert (r["p"], r["item"], r["rows"]) == ("11월 1~10일", "medx", {"미용의료기기": [103.9, -23.1, -1.7], "미용의료기기 · 미국": [17.0, 5.1, -1.1]}), r  # 톡신·임플란트·필러는 뺌
        r = parse_daol("[다올 의료기기/화장품 박종현]\n★ 2026.11월 전월전체 의료기기 수출데이터\n(백만달러, YoY / MoM)\n\n2. 미용의료기기 105.6 (+16.5% / -15.2%)\n- 미국 0.5 (-11.1% / -37.4%)\n- 독일 3.0 (- / +10533.1%)\n- 네덜란드 0.2 (- / -)")
        assert (r["p"], r["rows"]) == ("11월 한 달", {"미용의료기기": [105.6, 16.5, -15.2], "미용의료기기 · 미국": [0.5, -11.1, -37.4], "미용의료기기 · 독일": [3.0, None, 10533.1], "미용의료기기 · 네덜란드": [0.2, None, None]}), r
        r = parse_sk("[SK증권 반도체 한동희, 손 건]\n\n11월 반도체 수출액 잠정치\n\nDRAM 218.0억달러 (+21% MoM, +39% QoQ)\nDRAM 모듈 166.5억달러 (+5% MoM, +113% QoQ)\nSSD 68.5억달러 (+22% MoM, +15% QoQ)\n\n* 위 내용은", "2026-12-01")
        assert r == {"ym": "2026-11", "upto": 30, "p": "11월 한 달", "rows": {"DRAM": [218.0, 21, 39], "DRAM 모듈": [166.5, 5, 113], "SSD": [68.5, 22, 15]}}, r
        r = parse_sk("[SK증권 반도체 한동희, 손 건]\n\n12월 1~10일 반도체 수출액 잠정치\n\nNAND 9.0억달러 (+11% MoM, +15% QoQ)\n\n[12월 1~10일/11월]전월 대비 비중\n\nDRAM 37%", "2027-01-02")
        assert (r["ym"], r["upto"], r["p"], r["rows"]) == ("2026-12", 10, "12월 1~10일", {"NAND": [9.0, 11, 15]}), r
        assert parse_sk("[SK증권] 삼성전자 실적 리뷰", "2026-12-01") is None
        r = parse_daol("[다올]\n★ 2026.9월 전월전체 화장품 수출데이터\n\n1. 기초 화장품 575.9백만달러 (YoY +24.4%, MoM +8.7%)\n > 중국 1,033.2백만달러 (YoY -1.0%, MoM +2.0%)")
        assert (r["p"], r["item"], r["rows"]) == ("9월 한 달", "cosmetics", {"기초 화장품": [575.9, 24.4, 8.7], "기초 화장품 · 중국": [1033.2, -1.0, 2.0]}), r
        r = parse_trass("(TRASS-BF) 잠정 수출 | 2026년 11월 10일\n※ 매월 1-10일까지의 수치 기준\n- 디램: +631% Y/Y, +45% M/M (*ATH*)\n- 동: +113% Y/Y, +59% M/M\n"
                        "- 대형변압기(10,000KVA 이상): +193% Y/Y, +28% M/M\n- 화장품: +68% Y/Y, +24% M/M")
        assert (r["p"], r["items"], r["ath"]) == ("11월 1~10일", {"tech": {"디램": [None, 631, 45]}, "power": {"대형변압기 (10,000kVA 이상)": [None, 193, 28]},
                                                                 "cosmetics": {"전체": [None, 68, 24]}}, {"tech": ["디램"]}), r
        r = parse_trass("(TRASS-BF) 잠정 수출 | 2026년 11월 30일\n디램 및 SSD 최대 수출액 기록\n- 화장품: +53% Y/Y, -1% M/M\n- 가정용 미용기기: +272% Y/Y, +35% M/M (ATH)\n- 라면: +32% Y/Y, -4% M/M")
        assert (r["p"], r["items"], r["ath"]) == ("11월 한 달", {"cosmetics": {"전체": [None, 53, -1], "가정용 미용기기": [None, 272, 35]}, "ramen": {"전체": [None, 32, -4]}}, {"cosmetics": ["가정용 미용기기"]}), r
        r = parse_trass("(TRASS-BF) 반도체 수출 | 2026년 8월 31일\n[수출금액]\n- 디램(모듈포함): 수출액 $23,569mn, Y/Y +412%, M/M +11%\n"
                        "- 디램(모듈제외): 수출액 $15,733mn, Y/Y +501%, M/M +16%\n- DRAM(모듈 제외)수출단가는 $88,523/kg로 전년 대비 +401%, 전월 대비 -4%")
        assert (r["p"], r["items"]["tech"]) == ("8월 한 달", {"디램": [23569, 412, 11], "디램 (모듈 제외)": [15733, 501, 16], "D램 단가 (모듈 제외, 천$/kg)": [88.5, 401, -4]}), r
        c = cross({"d": "2026-10-12", "hm": "10:28", "id": "hanwha_yujunghan/5848",
                   "text": "[한화투자증권 한유정] 음식료/화장품 10월 1~10일 수출 잠정치 발표\n\n라면: 603억(74.7% yoy, -32.3% mom)\n뉴스 링크"})
        assert c["items"] == ["ramen", "cosmetics"] and c["lines"] == ["라면: 603억(74.7% yoy, -32.3% mom)"], c
        assert cross({"d": "2026-10-14", "hm": "08:51", "id": "a/1", "text": "[다올] 10/14 화장품 뉴스\n수출 늘어"}) is None
        c = cross({"d": "2026-10-12", "hm": "09:00", "id": "HJS_YSK/866", "text": "[전력기기/음식료 수출입 통계 Update]\n\n※ 10/1~10/10 잠정치\n\n*Comment\n"
                   "(초고압변압기) 미국향 수출 호조세 · GIS YoY 상승률에 주목\n(라면 및 담배) 라면 YoY 수출 지속. 담배는 미국향 MoM 상승\n(담배) 인도네시아 MoM (+) 전환"})
        assert c["items"] == ["ramen", "power"] and c["lines"] == ["(초고압변압기) 미국향 수출 호조세 · GIS YoY 상승률에 주목", "(라면) 라면 YoY 수출 지속."], c
        r = parse_sgg("[의료기기(Overweight) 다올 의료기기/화장품 박종현]\n\n★ 2026.10월 수출데이터 확정치\n\n1. 톡신\n > 춘천시 21.4백만달러 (YoY +126.1%, MoM +73.3%)\n\n"
                      "2. 미용 의료기기\n > 강남구 21.8백만달러 (YoY +103.0%, MoM +26.0%)\n > 고양시 24.6백만달러 (YoY +93.1%, MoM +19.1%)\n\n4. 필러\n > 강릉시 14.8백만달러 (YoY +88.9%, MoM +10.1%)\n\n"
                      "7. 화장품 > 성남시+강남구+중구 248.4백만달러 (YoY -0.7%, MoM -10.8%)\n\n9. 체성분 분석기 > 강남구 7.6백만달러 (YoY +68.3%, MoM +55.6%)")
        assert r == {"ym": "2026-10", "rows": {"클래시스": [21.8, 103.0, 26.0], "루트로닉": [24.6, 93.1, 19.1], "파마리서치": [14.8, 88.9, 10.1], "실리콘투": [248.4, -0.7, -10.8]}}, r
        assert parse_sgg("★ 2026.11월 1-10일 의료기기 수출데이터\n2. 미용 의료기기\n > 강남구 1.0백만달러 (YoY +1%, MoM +1%)") is None
        print("ok")
    else:
        d = collect()
        write_json(DATA / "exp_ten.json", d)
        print(f"■ 수출 10일 잠정: {len(d['ten'])}개 · 교차 확인 글 {len(d['posts'])}개 · 실패 {len(d['fails'])}", *d["fails"], sep="\n")
