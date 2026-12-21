"""📚 오늘 리포트 한눈에 — 리포트 채널 + 텔레그램 '리폿 현모' 폴더 채널의 최근 글을 모아 같은 리포트는 하나로 (사용자 12/15).
"DOC_POOL·리포트 갤러리·영타이거·에테르·한경 에픽 + 리폿 현모 폴더를 크로스체크해서 중복은 빼고, 내 종목 + 그 외 꼭 읽을 것, 인뎁스·이닛 산업 리포트는 강조"
~/.tg-secrets 연결은 그 자리에서 읽기만 (tools/tg_api_reports.py 와 같은 허락 — 값을 찍거나 옮기지 않음).
'리폿 현모'·'인뎁스 리폿' (사용자 개인 채널) 은 방 이름이 정확히 같은 것만 열고, 다른 방 이름은 찍지 않음. PDF 는 쪽수만 세고 버림 (사용자 12/21 허락 — 저장·공개 안 함).
결과: transcripts/rep_day_raw.json (글 본문 · git 에 안 올라감) → site/data/rep_day.json (제목·증권사·링크·분류만)
사용: .venv\\Scripts\\python.exe tools\\tg_day_reports.py [--hours 40] [--push]   ·   --test"""
import asyncio
import json
import os
import re
import subprocess
import unicodedata
import sys
from datetime import datetime, timedelta, timezone
from difflib import SequenceMatcher
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "collector"))
sys.path.insert(0, str(ROOT / "tools"))
from common import DATA, load_yaml, now_kst, write_json  # noqa: E402
from tg_api_reports import SECRETS, head, hit  # noqa: E402

UNI = {"yigreport": "YIG (연세대)", "ku_kuvic": "KUVIC (고려대)"}  # 사용자 12/21 '대학교 리포트 보내 주는 텔레그램' — 증권사 대신 동아리 이름, 🎓 꼬리표
CHANNELS = ["DOC_POOL", "report_figure_by_offset", "YoungTiger_stock", "aethersemiconductor", "ked_epic_ai", *UNI]  # 사용자 12/15 가 적어 준 5곳 + 대학 2곳 (12/21)
DEEP_PG, READ_PG, MAX_NEW_PG = 10, 15, 150  # 사용자 12/21 "기업·산업 모두 10쪽 넘으면 심층 · 15~20쪽 넘으면 IR협의회·대학생 리포트일 수 있으니 꼭 읽어 보라고"
# 사용자 12/20 "리포트갤러리·소중한추억·리폿 현모·영리한타이거의 리포트·언젠간 현인 = 리포트 받는 곳 — 크로스체크해서 빠지지 않게"
#   → 방 이름(띄어쓰기·점·이모지 뺀 것)이 이 중 하나와 같은 방만 엶 · 이미 위 주소로 읽는 방은 건너뜀 · 다른 방 이름은 찍지 않음
NAMED = {"리폿현모": "리폿", "인뎁스리폿": "인뎁스", "언젠간현인": "현인", "리포트갤러리": "갤러리", "소중한추억": "소중한추억", "영리한타이거의리포트": "영타이거"}
rn = lambda s: re.sub(r"[^0-9A-Za-z가-힣]", "", s or "")  # noqa: E731 - 방 이름 맞추기용
RAW = ROOT / "transcripts" / "rep_day_raw.json"
HK_PDF = "https://consensus.hankyung.com/analysis/downpdf?report_idx="
KEEP_DAYS = 8  # 받아 둔 글은 8일 치를 쌓아 둠 (📚 리포트 탭 = 최근 7일) — 매시간 30시간 치만 새로 받아 합침
UNI_DAYS = 60  # 🎓 대학 동아리는 한 달에 몇 번만 올려서 (12/21 YIG 마지막 12/11 · KUVIC 11/15) 60일 치를 따로 모음
KST = timezone(timedelta(hours=9))


def pdf_pages(data):
    """PDF 쪽수 (못 읽으면 0) — 파일은 메모리에서만 세고 버림 (사용자 12/21 허락: 저장·공개 안 함)."""
    import io
    import logging
    import pypdf
    logging.getLogger("pypdf").setLevel(logging.CRITICAL)  # 깨진 PDF 경고는 안 찍음
    try:
        R = pypdf.PdfReader(io.BytesIO(data), strict=False)
        if R.is_encrypted:
            R.decrypt("")
        return len(R.pages)
    except Exception:  # noqa: BLE001
        return 0


async def fetch(cut, known=None):
    """known = {(크기, 파일 이름): 쪽수} — 한 번 센 PDF 는 다시 안 받음 (여러 채널에 같은 파일)."""
    from telethon import TelegramClient
    cfg = json.loads((SECRETS / "telegram.json").read_text(encoding="utf-8"))
    out, known, npg = [], dict(known or {}), 0
    async with TelegramClient(str(SECRETS / "session"), cfg["api_id"], cfg["api_hash"]) as client:
        srcs, seen, low = [(c, c, c) for c in CHANNELS], set(), {c.lower() for c in CHANNELS}
        async for d in client.iter_dialogs():  # 사용자가 적어 준 이름의 방만 (다른 방 이름은 찍지 않음)
            k = next((K for K in NAMED if rn(d.name).startswith(K[:6])), None)  # 앞 여섯 글자 ('영리한 타이거의 리포트📚' 등 끝이 달라도)
            if not k:
                continue
            seen.add(k)
            u = getattr(d.entity, "username", None) or ""
            if u.lower() in low:
                print(f"  '{k}' = {u} (이미 읽는 곳)")
                continue
            srcs.append((d.entity, u or f"c/{d.entity.id}", u or f"내 채널 ({NAMED[k]})"))
        for k in NAMED.keys() - seen:
            print(f"  '{k}': 이 이름의 방을 못 찾음 — 정확한 방 이름이나 주소 필요")
        for ent, key, lab in srcs:
            n, cc = 0, min(cut, datetime.now(timezone.utc) - timedelta(days=UNI_DAYS)) if key in UNI else cut
            try:
                title = getattr(await client.get_entity(ent), "title", key) if isinstance(ent, str) else getattr(ent, "title", key)
                async for m in client.iter_messages(ent, limit=max(3000, int((datetime.now(timezone.utc) - cc).total_seconds() / 90))):
                    if m.date < cc:
                        break
                    if not (m.message or m.file):
                        continue
                    pdf = bool(m.file and (m.file.mime_type or "").endswith("pdf"))
                    x = {"ch": key, "lab": UNI.get(key, lab), "chn": title, "id": m.id, "dt": m.date.astimezone(KST).strftime("%Y-%m-%d %H:%M"), "text": m.message or "",
                         **({"pdf": 1, "size": m.file.size, "fn": m.file.name or ""} if pdf else {})}
                    if pdf:
                        k = (x["size"], x["fn"])
                        if k not in known and x["size"] <= 80e6 and npg < MAX_NEW_PG:  # 쪽수 세기 = 받아서 메모리에서만 세고 버림 · 한 번에 150개까지 (남은 건 다음 시간)
                            npg += 1
                            try:
                                known[k] = pdf_pages(await asyncio.wait_for(client.download_media(m, file=bytes), 90))
                            except (Exception, asyncio.CancelledError):  # noqa: BLE001 - 12/21 받다가 끊김(CancelledError)으로 전체가 멈춤 → 그 파일만 건너뜀
                                pass
                        if known.get(k):
                            x["pg"] = known[k]
                    out.append(x)
                    n += 1
            except Exception as e:  # noqa: BLE001 - 한 채널이 안 돼도 나머지는
                print(f"  {key}: 실패 {type(e).__name__}")
            print(f"  {key}: 글 {n}개")
    print(f"  PDF 쪽수 새로 셈 {npg}개")
    return out


fk = lambda f: re.sub(r"\s", "", (f or "").replace("한투", "한국"))[:2].upper()  # noqa: E731 - 증권사 앞 두 글자 (rep_digest.fk · app.js fKey 와 같음)
nk = lambda t: re.sub(r"[^0-9A-Za-z가-힣]", "", t or "")[:24]  # noqa: E731 - 같은 리포트 찾기용 제목 열쇠
INIT = re.compile(r"\[신규\]|\(신규\)|신규\s*(?:커버리지|편입|분석|Coverage)|(?:커버리지|분석)\s*(?:개시|시작)|이닛|Initiat", re.I)  # '신규 연체'·'신규 원전'은 아님
DEEP = re.compile(r"인뎁스|심층|Deep\s*Dive|In-?depth|Outlook|백서|대해부|총정리|톺아보기|밸류체인|(?:20)?\d{2}년\s*[가-힣A-Za-z·]{0,12}\s*(?:섹터|업종|산업)?\s*(?:전망|투자전략)", re.I)
NOT_REP = re.compile(r"이번 주|금주|Weekly|위클리|Daily|데일리|모닝|Morning|주간|월간|Monthly|시황|ETF Issue|Brief|Theme Rotation|일간|Monitor|코멘트|at a glance|Letter|레터|Overnight|오버나잇|AI가 묻고 답하다|AI 기업|사업보고서|IR 리포트|IR 릴리즈|인베스터 리포트|IR Material|IR Book|IR 자료", re.I)
MACRO = re.compile(r"채권|환율|원/달러|달러/원|FX|크레딧|금리|시황|글로벌 주식|포트폴리오|자산배분|매크로|경제|KOSPI|코스피|퀀트|퀀틴전시|화수분|산타|증시|주식전략|국내 주식|외국인|순매도|순매수|수급|마켓 브리핑|ETF|시장 동향|시장 분석|시장 전망|펀드|Fund Flow")  # 시장 전체 = 심리매크로 세션 몫
IND_W = re.compile(r"/|업종|산업|전기전자|반도체|화장품|음식료|유통|건설|은행|증권|보험|자동차|조선|철강|화학|정유|통신|인터넷|게임|미디어|엔터|제약|바이오|헬스케어|운송|해운|항공|유틸리티|전력|기계|방산|2차전지|배터리|디스플레이|IT|소프트웨어|섬유|의류|레저|교육|금융|글로벌|해외|전략|플랫폼|에너지|소재|원자재")
FIRMS = r"IBK|KB|NH|DB|LS|iM|SK|BNK|DS|유안타|교보|키움|대신|신한|하나|삼성|미래에셋|한화|다올|유진|상상인|한양|부국|케이프|흥국|메리츠|현대차|신영|토스|한국|하이|이베스트|카카오페이|우리|리딩|코리아에셋"
FIRM = re.compile(rf"(?:{FIRMS})(?:투자)?(?:증권|금융투자|투자|대우|자산운용|리서치센터?)?|[가-힣A-Za-z]+(?:증권|금융투자)", re.I)  # fullmatch 로만 씀
CURATED = lambda ch: ch not in ("DOC_POOL", "aethersemiconductor", "ked_epic_ai")  # noqa: E731 - 사람이 골라 올리는 리포트 방 (갤러리·현인·리폿·영타이거) — 내 종목과 못 맞춰도 '채널에 올라온 그 외'로 남김


def from_fn(fn):
    """PDF 파일 이름 → {firm, who, t, ind, segs} — 사용자 12/20 '모멘텀 갈증 해소의 뉴스들'(12/17)이 리포트 갤러리·언젠간 현인에 파일로만 올라와 빠졌던 것.
    갤러리 '증권사_이름_업종_제목' · '[증권사 이름]_업종_제목' · 소중한추억 '제목_증권사_날짜' · 현인 '2026년_12월_17일_회사' · '[시리즈] 제목'."""
    s, r = re.sub(r"\.pdf$", "", fn or "", flags=re.I).strip(), {}
    m = re.match(r"\[([^\]]+)\]\s*_?\s*(.*)", s)
    if m and FIRM.fullmatch(m.group(1).split()[0]):
        r.update(firm=m.group(1).split()[0], who=" ".join(m.group(1).split()[1:]))
        s = m.group(2)
    s = re.sub(r"^20\d{2}년[\s_]*\d{1,2}월[\s_]*\d{1,2}일[\s_]*|^20\d{6}_", "", s)  # 현인 날짜 머리
    p = [y.strip() for y in s.split("_") if y.strip(" ,")]
    if p and re.fullmatch(r"\d{6,8}", p[-1]):
        p.pop()  # 끝 날짜
    if not r.get("firm") and len(p) >= 3 and FIRM.fullmatch(p[0]):
        r["firm"], w = p.pop(0), []
        while p and re.fullmatch(r"[가-힣]{2,4},?", p[0]) and (not w or w[-1].endswith(",")):  # '박형우,_정영환'
            w.append(p.pop(0))
        r["who"] = " ".join(y.strip(",") for y in w)
    elif not r.get("firm") and len(p) >= 2 and FIRM.fullmatch(p[-1]):
        r["firm"] = p.pop()
    p = [y.strip(" ,") for y in p if y.strip(" ,")]
    if p and len(p) > 1 and re.fullmatch(r"산업[가-힣A-Za-z·]{2,10}", p[0]):  # 현인 '산업자동차_테슬라_…'
        r["ind"] = p.pop(0)[2:]
    r.update(t=" ".join(p).strip(), segs=p)
    return r if r["t"] else {}


def parse_post(x):
    """채널 글 → {co, ind, t, firm, who, tp, rating} (모르면 빈 칸). DOC_POOL '[회사 / 업종]\n제목:\n작성자: 이름 (증권사)' · 리폿 현모 '[증권사 이름]\n[회사/의견/목표가]\n★ 제목' · 에픽 '[✨ 리서치 요약]'."""
    s, r = unicodedata.normalize("NFC", x["text"]), {}  # 맥에서 만든 파일 이름은 한글이 풀어져 있음 (ᄒ+ᅡ+ᆫ)
    m = re.match(r"\[([^\]/]+?)(?:\s*/\s*([^\]]+))?\]", s)  # '[회사 / 업종]' · '[회사]' (12/20 미스토홀딩스)
    if m and re.search(r"^제목:", s, re.M):
        r.update(head(s))
        a, b = m.group(1).strip(), (m.group(2) or "").strip()
        r.update({"ind": a} if b.endswith("산업분석") else {"ind": b} if a == "산업분석" else {"co": a, "ind": b} if b else {"co": a})
    elif x["ch"] == "ked_epic_ai" and "리서치 요약" in s[:30]:
        m = re.search(r"\|\s*([^|\n]+?)\s*\|\s*\"\s*([^\"\n]+?)\s*\"", s)
        f = re.search(r"투자의견\s*([^|\n]+)\|\s*([^\n|]+?)\s*$", s, re.M)
        if m:
            r.update({"co": m.group(1).strip(), "t": m.group(2).strip()})
        if f:
            r.update({"rating": f.group(1).strip(), "firm": f.group(2).strip()})
        p = re.search(r"목표주가\s*([\d,]+)원?\s*>>\s*([\d,]+)", s)
        if p:
            r.update({"tp_prev": int(p.group(1).replace(",", "")), "tp": int(p.group(2).replace(",", ""))})
    elif x["ch"].startswith("c/") and (m := re.match(r"\[([^\]\(]+)\((?:(\d{6})/)?([^)]+)\)\s*[-–]\s*([^\]]+)\]", s.strip())):  # 리폿 '[현대모비스(012330/BUY) - 제목]' · '[자동차(NEUTRAL) - 제목]'
        r.update({"co" if m.group(2) else "ind": m.group(1).strip(), "rating": m.group(3).strip(), "t": m.group(4).strip()})
    elif x["ch"].startswith("c/") and not re.match(r"\W*오늘의 리포트", s):  # 리폿 현모: 첫 줄 [증권사 업종 이름] — 증권사·회사·제목만 ('📌오늘의 리포트들' 목록 글은 뺌)
        L = [y.strip() for y in s.split("\n") if y.strip() and not re.match(r"안녕하세요|\*|https?://|.{0,6}링크|(?:Global|Company|Industry|Sector) Research$|\(.*공표|.*(?:텔레그램|☎|\d{2,3}-\d{3,4}-\d{4})", y.strip())]
        f = re.search(r"([가-힣A-Za-z]+(?:증권|투자증권|금융투자))", L[0] if L else "")
        f = f or re.search(r"\|\s*([가-힣A-Za-z]+)", L[0] if L else "")  # '[유통(Overweight) | 다올 유통/엔터 임도영]'
        if f:
            r["firm"] = f.group(1)
        c = next((y for y in L[1:3] if re.fullmatch(r"\[[^\]]+/[^\]]+\]", y)), None)
        if c:
            p = c.strip("[]").split("/")
            r.update({"co": p[0].strip(), **({"rating": p[1].strip()} if len(p) > 1 else {})})
        i = re.match(r"\[([가-힣A-Za-z·]+)\(([^)]+)\)", L[0] if L else "")
        if i:
            r.update({"ind": i.group(1), "rating": i.group(2)})
        b = next((re.match(r"\[([^\]]+)\]\s*(\S.+)", y) for y in L[1:4] if re.match(r"\[[^\]/]+\]\s*\S", y)), None)  # '[유통] 백화점 주가 급락 – …'
        t = b.group(2) if b else next((y.lstrip("★ ").strip() for y in L[1:6] if not y.startswith(("[", "-link", "▶", "■", "-", "·"))), "")
        cc = next((re.fullmatch(r"([가-힣A-Za-z0-9&]+)\((\d{6})\)", y) for y in L[1:4] if re.fullmatch(r"[가-힣A-Za-z0-9&]+\(\d{6}\)", y)), None)  # '실리콘투(257720)' 줄 = 회사
        if cc:
            r["co"] = cc.group(1)
            t = next((y.lstrip("★ ").strip() for y in L[L.index(cc.group(0)) + 1:] if not y.startswith(("[", "-", "▶", "■", "·"))), "") if t == cc.group(0) else t
        if b and not r.get("co"):
            r["ind"] = b.group(1)
        if t:
            r["t"] = t
    tp = re.search(r"목표주가:\s*([\d,]+)", s)
    if tp and not r.get("tp"):
        r["tp"] = int(tp.group(1).replace(",", ""))
    if x.get("fn") and not r.get("t"):  # 글 없이 PDF 만 올라온 리포트 → 파일 이름으로
        for k, v in from_fn(unicodedata.normalize("NFC", x["fn"])).items():
            r.setdefault(k, v)
        r["_fn"] = 1 if r.get("t") else 0
    return r


def signals(my, today):
    """📡 신호 뜬 종목 (사용자 12/20 '모멘텀 강해지거나 변곡점 있거나 새 공시나 차트 신호 뜨는 종목') → {이름: [까닭]}
    📶 이평·차트 모양 신호 5일 안 (ma_signals — 내 종목 + 업종 시총판 종목) · 🧲 눌림 7일 안 · 📈📉 주간 이익 추정 ±30%·흑자/적자 전환 (rev_week) · 📢 중요 공시 3일 안 (내 종목)."""
    S, J = {}, lambda f: json.loads((DATA / f).read_text(encoding="utf-8"))
    short = lambda t: re.split(r" — | \(|\s·\s", t or "")[0][:38]  # noqa: E731

    def add(n, t):
        if n and t[2:] not in [y[2:] for y in S.setdefault(n, [])]:  # 📶·🧲 같은 말은 한 번
            S[n].append(t)
    d7, d3 = (today - timedelta(days=7)).strftime("%Y-%m-%d"), (today - timedelta(days=3)).strftime("%Y-%m-%d")
    try:
        M = J("ma_signals.json")
        for r in M.get("rows") or []:
            e = next((e for e in r.get("ev") or [] if (e.get("d") or 0) <= 5), None) if r.get("mkt") == "KR" and r.get("g") not in ("지수", "차트") else None
            if e:
                add(r["name"], "📶 " + short(e.get("t")))
        for p in M.get("pbl") or []:
            if (p.get("d") or "") >= d7 and re.fullmatch(r"\d{6}", str(p.get("code"))):  # 한국 종목만
                add(p.get("name"), "🧲 " + short(p.get("t")))
    except (OSError, ValueError):
        pass
    try:
        W = max(J("rev_week.json").get("weeks") or [{}], key=lambda w: w.get("d", ""))
        for r in W.get("rows") or []:
            if r.get("k"):
                add(r["n"], f"📈 이익 추정 {r['turn']}" if r.get("turn") == "흑자전환" else f"📉 이익 추정 {r['turn']}" if r.get("turn") else f"{'📈' if r['op'] > 0 else '📉'} 이익 추정 1주 {r['op']:+.0f}%")
    except (OSError, ValueError, KeyError):
        pass
    try:
        nm = {v[0]: k for k, v in my.items()}
        for c, L in (J("filings.json").get("companies") or {}).items():
            for f in L if c in nm else []:
                if (f.get("d") or "") >= d3:
                    add(nm[c], "📢 " + f.get("k", "공시"))
    except (OSError, ValueError, AttributeError):
        pass
    return S


def ctx():
    """내 종목·업종 낱말·신호 종목·회사 이름 사전·한경 목록 (하루치를 묶을 때마다 같이 씀)."""
    sy, my, kw = load_yaml("stocks.yaml"), {}, {}
    for g, k in (("보유", "holdings"), ("관심", "watchlist"), ("공동", "joint")):
        for h in sy.get(k) or []:
            if (h.get("market") or "KR").upper() != "KR" or h["name"] in my:
                continue
            my[h["name"]] = (str(h["code"]), g)
            for w in re.split(r"[·\s]+", h.get("industry") or ""):  # 업종 낱말 → 산업 리포트 짝짓기 ('반도체' · '화장품' · '조선')
                if len(w) >= 2 and w not in ("부품", "용기", "장비", "소재"):
                    kw.setdefault(w, []).append(h["name"])
    J = lambda f, d: (json.loads((DATA / f).read_text(encoding="utf-8")) if (DATA / f).exists() else d)  # noqa: E731
    ra = J("rep_all.json", {}).get("rows") or []
    sig = signals(my, now_kst())
    return {"my": my, "kw": kw, "sig": sig, "names": set(my) | set(sig) | {r[2] for r in ra}, "hk": J("reports.json", {}).get("stocks") or [], "ra": ra}


def build_day(posts, day, C):
    """하루치 글 → 같은 리포트 하나로 (증권사 + 제목 겹침) → 보유·보유 산업·관심·관심 산업·공동·공동 산업·📡 신호 종목·신호 종목 업종·그 외(인뎁스·이닛)·채널에 올라온 그 외."""
    my, kw, sig, names = C["my"], C["kw"], C["sig"], C["names"]
    reps, chs = [], {}

    def same(r):  # 같은 리포트 찾기: 증권사가 같거나 한쪽이 모름 + (같은 회사 · 같은 증권사) 또는 제목이 12글자 넘게 겹침 ('글로벌 해외주식 Watch …' = '해외주식 Global Watch List …')
        f, t = fk(r.get("firm")), rn(r["t"])
        for y in reps:
            yf, yt = fk(y.get("firm")), y["nt"]
            if (f and yf and f != yf) or (r.get("co") and y.get("co") and r["co"] != y["co"]):
                continue
            bare = r.get("co") and r["co"] == y.get("co") and (not f or not yf) and (rn(r["t"]) == rn(r["co"]) or yt == rn(y["co"]))  # 현인 '2026년_12월_18일_회사.pdf' = 그날 그 회사 리포트
            if bare or (f and f == yf and r.get("co") and r["co"] == y.get("co")) or (min(len(t), len(yt)) >= 6 and (t in yt or yt in t)) \
                    or SequenceMatcher(None, t, yt, autojunk=False).find_longest_match(0, len(t), 0, len(yt)).size >= 12:
                return y
        return None
    for x in posts:
        r = parse_post(x)
        if not r.get("t") or not (r.get("firm") or r.get("co") or CURATED(x["ch"])) or re.match(r"#|bbs\b", r["t"]) or re.search(r"\d{10}", r["t"]):  # 해시태그·게시판 번호뿐인 글
            continue
        sg = r.pop("segs", [])
        if not r.get("co") and sg:  # 파일 이름 조각이 회사 이름 ('2026년_12월_18일_삼성전기')
            co = next((s for s in sg if s in names), None) or (sg[0] if x["ch"].startswith("c/") and len(sg) == 1 and re.fullmatch(r"[가-힣A-Za-z0-9&]{2,15}", sg[0]) else None)
            if co:
                r["co"], r["t"] = co, " ".join(s for s in sg if s != co) or co
        if r.get("co") and r["co"] not in names and (IND_W.match(r["co"]) or re.search(r"및|/", r["co"]) or re.match(r"(한국|중국|미국|일본|유럽|국내|해외|글로벌)\s", r["co"])):  # '지엔원에너지' = 회사 (업종 말로 시작하거나 여러 말일 때만 업종)  # 소중한추억 '[전기전자 / …]' = 업종 리포트
            r["ind"], r["co"] = r["co"], None
        y = same(r)
        if not y:
            y = {**r, "nt": rn(r["t"]), "d": x["dt"], "u": f"https://t.me/{x['ch']}/{x['id']}", "srcs": [], "mb": 0, "pg": 0, "fn": "", "body": "", "cur": False}
            reps.append(y)
        elif (y.get("_fn") and not r.get("_fn")) or (y["nt"] == rn(y.get("co")) and rn(r["t"]) != y["nt"]):  # 파일 이름·회사 이름뿐인 제목보다 글에 적힌 제목이 나음
            y.update(t=r["t"], nt=rn(r["t"]), _fn=0)
        for k, v in r.items():
            if v and not y.get(k):
                y[k] = v
        lab = x.get("lab") or ("내 채널 (리폿)" if x["ch"].startswith("c/") else x["ch"])  # 공개 채널은 주소 이름 (DOC_POOL 방 이름 = '소중한추억.')
        if lab not in y["srcs"]:
            y["srcs"].append(lab)
        y["cur"] = y["cur"] or CURATED(x["ch"])
        if x["ch"] in UNI:  # 🎓 대학 동아리 리포트 — 증권사 칸에 동아리 이름
            y["uni"], y["firm"] = 1, y.get("firm") or UNI[x["ch"]]
        y["pg"] = max(y["pg"], x.get("pg") or 0)
        if x.get("size"):
            y["mb"] = max(y["mb"], round(x["size"] / 1e6, 1))
        if x.get("pdf") and (not y.get("pdf") or ("t.me/c/" in y["u"] and not x["ch"].startswith("c/"))):  # 링크 = PDF 가 붙은 글 (사용자 12/15 "보거나 내려받게") · 공개 채널 먼저
            y["u"], y["pdf"] = f"https://t.me/{x['ch']}/{x['id']}", 1
        y["fn"] = y["fn"] or x.get("fn", "")
        y["body"] = y["body"] or x["text"]
        chs[lab] = chs.get(lab, 0) + 1
    # 한경 컨센서스 목록도 크로스체크 — 우리 종목 (reports.json) + 신호 뜬 종목 (rep_all.json) · 이미 있는 리포트는 출처만 붙임
    hk = [(st.get("name"), r.get("firm", ""), r.get("t", ""), r.get("tp"), r.get("tp_prev"), r.get("rating", ""), r.get("u", "")) for st in C["hk"] for r in st.get("list") or [] if r.get("d") == day and r.get("t")]
    hk += [(r[2], r[6], r[3], r[4], None, r[5], HK_PDF + str(r[7])) for r in C["ra"] if r[0] == day and r[2] in sig and r[2] not in my]
    for co, firm, t, tp, tpp, rating, u in hk:
        y = next((v for v in reps if v.get("co") == co and fk(v.get("firm")) == fk(firm)), None)
        if y:
            y["srcs"].append("한경") if "한경" not in y["srcs"] else None
            y.setdefault("tp", tp)
        else:
            t = re.sub(r"^[^(]*\(\w{6}\)\s*", "", t)
            reps.append({"co": co, "t": t, "nt": rn(t), "firm": firm, "tp": int(tp) if tp else None, "tp_prev": int(tpp) if tpp else None, "rating": rating or "", "d": day, "u": u,
                         "pdf": 1 if "downpdf" in (u or "") else 0, "srcs": ["한경"], "mb": 0, "pg": 0, "fn": "", "body": "", "cur": False})
        chs["한경"] = chs.get("한경", 0) + 1
    G = {g: [] for g in ("보유", "보유 산업", "관심", "관심 산업", "공동", "공동 산업", "신호", "신호 산업", "그 외", "채널")}
    gi = ["보유", "관심", "공동"].index
    hit = lambda n, s: re.search(rf"{re.escape(n)}(?:그룹|[의가는은와과를을도에])?(?![가-힣A-Za-z])", s)  # noqa: E731
    dp = "DOC_POOL" in chs
    for y in reps:
        t, co, fn = y.get("t", ""), y.get("co"), y.get("fn", "")
        # 🔬 심층 = 기업·산업 모두 10쪽+ · 📖 꼭 읽기 = 15쪽+ (IR협의회·대학생 리포트일 수도) — 사용자 12/21 · 쪽수를 못 셌으면 산업 리포트만 제목 말·3MB+ 로
        tags = (["이닛"] if INIT.search(" ".join([t, y.get("rating", ""), fn])) else []) + (["인뎁스"] if (y["pg"] >= DEEP_PG if y["pg"] else not co and (DEEP.search(t + " " + fn) or y["mb"] >= 3)) else []) \
            + (["꼭 읽기"] if y["pg"] >= READ_PG else []) + (["대학"] if y.get("uni") else [])
        if NOT_REP.search(t) and "인뎁스" not in fn:
            continue  # 주간·일간 모음은 리포트로 안 셈
        if (co and fk(co) == fk(y.get("firm"))) or (MACRO.search(" ".join([co or "", y.get("ind") or "", t])) and co not in my and co not in sig):
            continue  # 쓴 곳 = 그 회사 자신 (키움증권 자기 리서치) · 시장 전체 글
        mine, sg, txt = my.get(co) if co else None, sig.get(co, []) if co else [], y["body"][:1500] + " " + t
        rel = [] if co else [n for n in my if fk(n) != fk(y.get("firm")) and hit(n, txt)]
        kwm = [] if co or rel else list(dict.fromkeys(n for w in kw if re.search(rf"(?<![가-힣]){re.escape(w)}", " ".join([y.get("ind") or "", t])) for n in kw[w]))
        rels = [] if co or rel or kwm else [n for n in sig if n not in my and hit(n, txt)]
        if mine:
            g = mine[1]
        elif sg:
            g = "신호"
        elif rel or kwm:
            rel = rel or kwm
            g = min((my[n][1] for n in rel), key=gi) + " 산업"
        elif rels:
            g, rel = "신호 산업", rels
        elif tags:
            g = "그 외"
        elif y["cur"]:
            g = "채널"
        else:
            continue
        G[g].append({k: y[k] for k in ("d", "co", "ind", "t", "firm", "who", "tp", "tp_prev", "rating", "u", "pdf", "srcs", "mb", "pg") if y.get(k)}
                    | ({"code": mine[0]} if mine else {}) | ({"tags": tags} if tags else {}) | ({"my": rel[:6]} if rel else {}) | ({"sig": sg[:3]} if sg else {})
                    | ({"miss": 1} if dp and y["cur"] and "DOC_POOL" not in y["srcs"] else {}) | {"nt": y["nt"]})
    for L in G.values():
        L.sort(key=lambda z: (-len(z.get("sig", [])), -len(z.get("tags", [])), z["d"]))
    return {"_dp": [(y["nt"], fk(y.get("firm"))) for y in reps if "DOC_POOL" in y["srcs"]], "day": day, "chs": chs, "n": len(reps), "miss": sum(z.get("miss", 0) for L in G.values() for z in L), "groups": [{"g": g, "items": L} for g, L in G.items() if L]}


def build(raw, days=7):
    """받아 둔 글 → 최근 7일 (글이 있는 날) 하루씩 묶음 — 📚 리포트 탭 (사용자 12/20)."""
    C = ctx()
    B = [build_day([x for x in raw if x["dt"][:10] == d], d, C) for d in sorted({x["dt"][:10] for x in raw if x["ch"] not in UNI})]  # 옛날 → 최근 (대학 글만 있는 옛날은 아래 uni 칸에)
    # 대학 동아리 글 = PDF 또는 '보고서 원문' 링크 (YIG·KUVIC 는 보통 자기 누리집 링크만 올림 → 쪽수는 못 셈) · 제목 = 링크 뺀 앞 두 줄
    uni = [{"d": x["dt"], "ch": x["ch"], "t": " · ".join([l.strip() for l in x["text"].split("\n") if l.strip() and not re.search(r"http|원문", l)][:2]) or re.sub(r"\.pdf$", "", x.get("fn") or "", flags=re.I),
            "u": f"https://t.me/{x['ch']}/{x['id']}", "pg": x.get("pg") or 0, "pdf": x.get("pdf") or 0} for x in reversed(raw) if x["ch"] in UNI and (x.get("pdf") or "원문" in x["text"])]
    near = lambda a, b: abs((datetime.fromisoformat(a) - datetime.fromisoformat(b)).days) <= 3  # noqa: E731
    like = lambda a, b: (min(len(a), len(b)) >= 6 and (a in b or b in a)) or SequenceMatcher(None, a, b, autojunk=False).find_longest_match(0, len(a), 0, len(b)).size >= 12  # noqa: E731
    seen = []  # 12/20 갤러리가 소중한추억보다 하루 늦게 올린 리포트 = 같은 것 → 앞날 줄에 출처만 붙이고 뒷날 줄은 뺌
    for b in B:
        for g in b["groups"]:
            keep = []
            for z in g["items"]:
                nt, f = z.pop("nt"), fk(z.get("firm"))
                o = next((o for d, ont, of, o in seen if near(d, b["day"]) and (not f or not of or f == of) and (z.get("co") or "") == (o.get("co") or "") and like(nt, ont)), None)
                if o:
                    o["srcs"] += [s for s in z["srcs"] if s not in o["srcs"]]
                    continue
                seen.append((b["day"], nt, f, z))
                keep.append(z)
            g["items"] = keep
        b["groups"] = [g for g in b["groups"] if g["items"]]
    for b in B:  # 🔁 '소중한추억엔 없음' = 앞뒤 3일 소중한추억 글에도 없을 때만
        dp = [(nt, f) for c in B if near(c["day"], b["day"]) for nt, f in c["_dp"]]
        for z in (z for g in b["groups"] for z in g["items"] if z.get("miss")):
            if "DOC_POOL" in z["srcs"] or any((not f or not fk(z.get("firm")) or f == fk(z.get("firm"))) and like(rn(z["t"]), nt) for nt, f in dp):
                del z["miss"]
        b["miss"] = sum(z.get("miss", 0) for g in b["groups"] for z in g["items"])
    out = [{k: v for k, v in b.items() if k != "_dp"} for b in reversed(B) if b["groups"]][:days]
    return {"updated_at": now_kst().strftime("%Y-%m-%d %H:%M"), "days": out, "nsig": len(C["sig"]), "uni": uni}


def summary(J):
    return " / ".join(f"{b['day'][5:]} {b['n']}개 (소중한추억에 없던 것 {b['miss']}) · " + " · ".join(f"{x['g']} {len(x['items'])}" for x in b["groups"]) for b in J["days"])


def main():
    a = sys.argv[1:]
    if "--build" in a:  # 받아 둔 글로 다시 묶기만
        J = build(json.loads(RAW.read_text(encoding="utf-8")))
        write_json(DATA / "rep_day.json", J)
        print("■ " + summary(J))
        return
    hours = int(a[a.index("--hours") + 1]) if "--hours" in a else 40
    old = json.loads(RAW.read_text(encoding="utf-8")) if RAW.exists() else []
    known = {(x["size"], x["fn"]): x["pg"] for x in old if x.get("pg")}  # 이미 센 PDF
    for i in range(3):  # 같은 연결을 다른 프로그램이 쓰는 중이면 잠깐 뒤 다시
        try:
            raw = asyncio.run(fetch(datetime.now(timezone.utc) - timedelta(hours=hours), known))
            break
        except Exception as e:  # noqa: BLE001
            if "locked" not in str(e) or i == 2:
                raise
            import time
            time.sleep(60)
    RAW.parent.mkdir(parents=True, exist_ok=True)
    cut, ucut = ((now_kst() - timedelta(days=k)).strftime("%Y-%m-%d") for k in (KEEP_DAYS, UNI_DAYS))
    raw = sorted({(x["ch"], x["id"]): x for x in old + raw if x["dt"][:10] >= (ucut if x["ch"] in UNI else cut)}.values(), key=lambda x: x["dt"])  # 지난번 받은 글 + 새 글 (같은 글은 새것)
    RAW.write_text(json.dumps(raw, ensure_ascii=False), encoding="utf-8")
    print(f"■ 글 {len(raw)}개 → {RAW.name}")
    J = build(raw)
    write_json(DATA / "rep_day.json", J)
    print("■ " + summary(J))
    if "--push" in a:  # 이 파일만 올림
        git = lambda *b: subprocess.run(["git", *b], cwd=ROOT, capture_output=True, text=True)  # noqa: E731
        git("add", "site/data/rep_day.json")
        if git("diff", "--cached", "--quiet").returncode:
            git("commit", "-m", f"📚 오늘 리포트 {now_kst():%Y-%m-%d %H:%M}")
            for _ in range(3):
                git("pull", "--rebase", "--autostash", "-q", "origin", "main")
                if git("push", "-q", "origin", "main").returncode == 0:
                    break


if __name__ == "__main__":
    if sys.argv[1:] == ["--test"]:
        p = parse_post({"ch": "DOC_POOL", "text": "[LG전자 / 가전]\n제목: 가격표\n작성자: 고의영 (iM증권)\n투자의견: Buy\n목표주가: 250,000원\n"})
        assert p == {"t": "가격표", "who": "고의영", "firm": "iM증권", "rating": "Buy", "co": "LG전자", "ind": "가전", "tp": 250000}, p
        p = parse_post({"ch": "c/1", "text": "[iM증권 고의영(반도체/전기전자)]\n[LG전자/Buy/250,000원]\n\n★ 경쟁사가 제시한 가격표\n"})
        assert p["firm"] == "iM증권" and p["co"] == "LG전자" and p["t"] == "경쟁사가 제시한 가격표", p
        assert parse_post({"ch": "DOC_POOL", "text": "[건설 / 산업분석]\n제목: 2027 전망\n작성자: 김 (삼성증권)\n"})["ind"] == "건설"
        assert fk("iM증권") == fk("IM증권") and nk("2027년, 웨이모가 뜨고") == nk("2027년 웨이모가 뜨고")
        # 12/20 파일 이름만 올라온 리포트 (갤러리·현인·소중한추억)
        assert from_fn("[Tech Talk 시즌2] 모멘텀 갈증 해소의 뉴스들.pdf")["t"] == "[Tech Talk 시즌2] 모멘텀 갈증 해소의 뉴스들"
        f = from_fn("SK증권_박형우,_정영환_CES_2027_PREVIEW_AI,_이제_행동한다.pdf")
        assert (f["firm"], f["who"], f["t"]) == ("SK증권", "박형우 정영환", "CES 2027 PREVIEW AI 이제 행동한다"), f
        f = from_fn("[다올투자증권 임도영]_유통_같고도 다른 길.pdf")
        assert (f["firm"], f["who"], f["t"]) == ("다올투자증권", "임도영", "유통 같고도 다른 길"), f
        f = from_fn("글로벌_해외주식_Watch_여러_악재에_가려진_AI_수익화의_시작_iM증권_20261218.pdf")
        assert f["firm"] == "iM증권" and f["t"].endswith("수익화의 시작"), f
        assert from_fn("현대모비스_1_6조원을_감수한_구조_재편의_의지_하나금융투자_261218.pdf")["firm"] == "하나금융투자"
        f = from_fn("2026년 12월 18일_SAMG엔터.pdf")
        assert f["segs"] == ["SAMG엔터"] and "firm" not in f, f
        f = from_fn("2026년_12월_17일_산업자동차_테슬라_유럽_FSD_승인.pdf")
        assert (f["ind"], f["t"]) == ("자동차", "테슬라 유럽 FSD 승인"), f
        p = parse_post({"ch": "c/1", "text": "[현대모비스(012330/BUY) - 램프 사업 매각, 주주 환원]\n\n- 본문"})
        assert (p["co"], p["rating"], p["t"]) == ("현대모비스", "BUY", "램프 사업 매각, 주주 환원"), p
        assert not parse_post({"ch": "c/1", "text": "📌오늘의 리포트들\n\n20261218\n\n[SK] 주주환원 강화 기대"}).get("t")
        assert rn("소중한추억.") == "소중한추억" and rn("언젠간 현인") == "언젠간현인"
        import io
        import pypdf
        w, b = pypdf.PdfWriter(), io.BytesIO()
        for _ in range(12):
            w.add_blank_page(100, 100)
        w.write(b)
        assert pdf_pages(b.getvalue()) == 12 and pdf_pages(b"not a pdf") == 0
        print("ok")
    else:
        main()
