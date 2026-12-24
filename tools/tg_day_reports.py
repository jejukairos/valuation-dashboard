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
from html import unescape
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "collector"))
sys.path.insert(0, str(ROOT / "tools"))
from common import DATA, HTTP, load_yaml, now_kst, write_json  # noqa: E402
import sect  # noqa: E402
from rep_lib import firm as fnm  # noqa: E402
from tg_api_reports import SECRETS, head, hit  # noqa: E402

UNI = {"yigreport": "YIG (연세대)", "ku_kuvic": "KUVIC (고려대)", "kirs": "한국IR협의회"}  # 사용자 12/21 '대학교 리포트 보내 주는 텔레그램' — 증권사 대신 동아리 이름, 🎓 꼬리표
HANA = "HanaResearch"  # 하나증권 리서치 — 12/22 말한 채널 24곳을 맞춰 보니 여기만 우리 모음에 없던 리포트가 있었음 (지씨지놈 등, 애널리스트 뉴스 채널 17곳은 기사·공시뿐)
# 요약해서 올리는 채널 (사용자 12/23 "에테르·루팡은 해외 증권사 리포트를 다 올려 주니 내 종목·산업이면 다 · 에픽·AI 기업분석은 요약이니 원문을 찾아") — 증권사 글만 리포트로 셈 (parse_sum)
PK = "pikachu_aje"  # ⚡ 피카츄 아저씨 (사용자 12/24 "전력기기·원자재·광통신·연료전지·에너지 전문가 — 해외·국내 증권사 리포트 요약 퀄리티가 좋아서 리포트 쪽에 붙여 줘") — 제목·한 줄 요약·링크만 (글쓴이가 통째로 퍼 가는 걸 싫어함)
SUM = ["bornlupin", "bumgore", "aicorporateanalysisdeepdive", PK]
CHANNELS = ["DOC_POOL", "report_figure_by_offset", "YoungTiger_stock", "aethersemiconductor", "ked_epic_ai", HANA, *SUM, *(c for c in UNI if c != "kirs")]  # 사용자 12/15 가 적어 준 5곳 + 하나증권 + 대학 2곳 (12/21)
DEEP_PG, READ_PG, MAX_NEW_PG, BIG, OLD_D = 10, 15, 150, 3, 7  # 사용자 12/21 "기업·산업 모두 10쪽 넘으면 심층 · 15~20쪽 넘으면 IR협의회·대학생 리포트일 수 있으니 꼭 읽어 보라고"
# 사용자 12/20 "리포트갤러리·소중한추억·리폿 현모·영리한타이거의 리포트·언젠간 현인 = 리포트 받는 곳 — 크로스체크해서 빠지지 않게"
#   → 방 이름(띄어쓰기·점·이모지 뺀 것)이 이 중 하나와 같은 방만 엶 · 이미 위 주소로 읽는 방은 건너뜀 · 다른 방 이름은 찍지 않음
NAMED = {"리폿현모": "리폿", "인뎁스리폿": "인뎁스", "언젠간현인": "현인", "리포트갤러리": "갤러리", "소중한추억": "소중한추억", "영리한타이거의리포트": "영타이거"}
rn = lambda s: re.sub(r"[^0-9A-Za-z가-힣]", "", s or "")  # noqa: E731 - 방 이름 맞추기용
KO = ROOT / "transcripts" / "rep_ko.json"  # 영어 리포트 → 한글 제목·요약 {주소: {t, x[]}} (ir_live.ps1 의 PC Claude 가 씀, 사용자 12/23 "영어는 한글로")
RAW = ROOT / "transcripts" / "rep_day_raw.json"
HK_PDF = "https://consensus.hankyung.com/analysis/downpdf?report_idx="
KEEP_DAYS = 8  # 받아 둔 글은 8일 치를 쌓아 둠 (📚 리포트 탭 = 최근 7일) — 매시간 30시간 치만 새로 받아 합침
PICK = ("내 채널 (리폿)", "내 채널 (인뎁스)")  # 사용자가 직접 고른 것 → 거르지 않고 다 보임
UNI_DAYS = 60  # 🎓 대학 동아리는 한 달에 몇 번만 올려서 (12/21 YIG 마지막 12/11 · KUVIC 11/15) 60일 치를 따로 모음
KST = timezone(timedelta(hours=9))


MON = {m: i for i, m in enumerate("jan feb mar apr may jun jul aug sep oct nov dec".split(), 1)}
_M = "(" + "|".join(MON) + r")[a-z]*\.?"


def pub_date(t, upto):
    """표지 글 → 발행일 (YYYY-MM-DD, 없으면 "") = 표지에 찍힌 날짜 가운데 가장 새 날 (올린 날 + 4일까지 — 금요일 밤에 월요일 날짜로 올라옴).
    (사용자 12/23 코스맥스 대신증권 88쪽: 11/30 발행인데 채널이 12/22 에 다시 올려 '오늘 심층'으로 보임)"""
    dd, t = r"(\d{2}(?!\d)|\d(?!\s?\d))", t.lower()  # '2026. 12. 2 2' 처럼 벌어진 글자는 날짜로 안 봄
    ds = [(int(y), int(m), int(d)) for y, m, d in re.findall(r"(?<!\d)(20\d\d|2\d)\s?[./년-]\s*(\d{1,2})\s?[./월-]\s*" + dd, t)]
    ds += [(int(y), MON[m], int(d)) for d, m, y in re.findall(r"(?<!\d)(\d{1,2})(?:st|nd|rd|th)?\s+" + _M + r",?\s+(20\d\d)", t)]
    ds += [(int(y), MON[m], int(d)) for m, d, y in re.findall(_M + r"\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d\d)", t)]
    lo, upto = ((datetime.fromisoformat(upto[:10]) + timedelta(days=k)).strftime("%Y-%m-%d") for k in (-180, 4))  # 반년보다 옛날 = 표지의 다른 날짜 (12/21 HD현대중공업 '2025-06-11')
    return max((s for y, m, d in ds if 1 <= m <= 12 and 1 <= d <= 31 and lo < (s := f"{y if y > 99 else 2000 + y}-{m:02d}-{d:02d}") <= upto), default="")


def old_pub(y):
    """발행한 지 1주 넘어 채널에 다시 올라온 리포트면 발행일."""
    p = y.get("pub")
    return p if p and (datetime.fromisoformat(y["d"][:10]) - datetime.fromisoformat(p)).days >= OLD_D else ""


def own_pages(nums):
    """모닝미팅 묶음이면 맨 앞 리포트의 쪽수, 아니면 0 — 쪽마다 찍힌 번호가 다시 1로 돌아가고 그 뒤로 4쪽+ 더 있으면 묶음.
    (사용자 12/23 LG생활건강 현대차증권: 16쪽인데 3쪽뿐, 나머지는 채권 주간 → '꼭 읽기'가 잘못 붙음)"""
    at = [i for i, v in enumerate(nums) if v == 1 and nums[i + 1:i + 2] == [2]]
    return at[1] - at[0] if len(at) > 1 and at[0] < 3 and len(nums) - at[1] >= 4 else 0


def page_no(t):
    """그 쪽에 찍힌 쪽번호 (맨 윗줄이나 맨 아랫줄이 숫자로 시작할 때만)."""
    L = [s.strip() for s in t.split("\n") if s.strip()]
    m = L and (re.fullmatch(r"\d{1,3}", L[0]) or re.fullmatch(r"\d{1,3}", L[-1]) or re.match(r"\d{1,3}(?=\s)", L[0]))
    return int(m[0]) if m else None


MAIL = {"meritz": "메리츠증권", "imfnsec": "iM증권", "hanwha": "한화투자증권", "ds-sec": "DS투자증권", "yuantakorea": "유안타증권", "sks.co": "SK증권", "shinhan": "신한투자증권", "daishin": "대신증권", "samsung": "삼성증권", "nhsec": "NH투자증권",
        "kbfg": "KB증권", "miraeasset": "미래에셋증권", "koreainvestment": "한국투자증권", "kiwoom": "키움증권", "hanafn": "하나증권", "ls-sec": "LS증권", "sangsangin": "상상인증권", "eugenefn": "유진투자증권", "iprovest": "교보증권",
        "shinyoung": "신영증권", "daolfn": "다올투자증권", "bnkfn": "BNK투자증권", "heungkuk": "흥국증권", "hmsec": "현대차증권", "ibks": "IBK투자증권"}
SMIC = "SMIC (서울대)"  # 서울대 투자연구회 — '언젠간 현인'에 파일로 올라옴 (12/23 에이피알 29쪽·셀트리온 33쪽·프로텍 28쪽)


def firm_of(t):
    """PDF 글자 → 가장 많이 나온 증권사 이름, 없으면 표지의 이메일 주소·리서치 이름으로 (압축파일 속 PDF 는 이름에 증권사가 없음)."""
    if re.search(r"SMIC\s?\d\s?팀", t):
        return SMIC
    L = [f for f in re.findall(KFIRM, t) if not re.match(r"유가|상장|주식|자본|해당|타사|당사|동사|국내|외국|본", f) and 4 <= len(f) <= 9]
    s = " ".join(re.findall(r"@([\w.-]+)", t.lower())) + (" ibks" if "IBKS RESEARCH" in t else "")
    return max(sorted(set(L)), key=L.count) if L else next((v for k, v in MAIL.items() if k in s), "")


def pdf_pages(data, upto="2099-12-31"):
    """PDF 쪽수 {pg, pub = 발행일, en = 본문이 영어 (txt = 앞 12쪽 글자), own = 묶음일 때 맨 앞 리포트 쪽수 (10쪽+ 만 봄)} (못 읽으면 {}) — 파일은 메모리에서만 세고 버림 (사용자 12/21 허락: 저장·공개 안 함)."""
    import io
    import logging
    import pypdf
    logging.getLogger("pypdf").setLevel(logging.CRITICAL)  # 깨진 PDF 경고는 안 찍음
    try:
        R = pypdf.PdfReader(io.BytesIO(data), strict=False)
        if R.is_encrypted:
            R.decrypt("")
        n = len(R.pages)
    except Exception:  # noqa: BLE001
        return {}
    try:  # 글자를 못 뽑는 PDF 도 쪽수는 남김
        T = [p.extract_text() or "" for p in R.pages[:30 if n >= DEEP_PG else 1]]  # 30쪽이면 묶음인지 알 수 있음 (355쪽을 다 읽으면 몇 분 걸림)
        c = " ".join(T[:2])
        ko, la, fm = len(re.findall("[가-힣]", c)), len(re.findall("[A-Za-z]", c)), firm_of(c + " " + (R.pages[-1].extract_text() or ""))
        return {"pg": n, **({"fm": fm} if fm else {}), "pub": pub_date(T[0], upto) or pub_date(" ".join(T[1:2]), upto), **({"en": 1, "txt": "\n".join(f"[{i}쪽]\n{t}" for i, t in enumerate([p.extract_text() or "" for p in R.pages[:12]], 1))[:40000]} if la > 300 and ko < la * .1 else {"en": 0}), **({"own": own_pages([page_no(t) for t in T])} if n >= DEEP_PG else {})}
    except Exception:  # noqa: BLE001
        return {"pg": n, "pub": "", "en": 0}


KIRS = "https://www.kirs.or.kr/research/research22_1.html"  # 한국IR협의회 기업리서치센터 (사용자 12/23 "정말 심층 기업 리포트가 많고 객관적 — 올라오면 언급하고 저장받을 수 있게") · robots.txt 에 막는 규칙 없음


def curl(u):
    """윈도우 curl 로 받음 — 이 누리집은 중간 인증서를 안 보내 줘서 파이썬(requests)은 인증서 확인에 실패함 (확인을 끄지 않으려고)."""
    return subprocess.run([os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "curl.exe"), "-sSfg", "--proto", "=https", "-m", "90", "--url", u], capture_output=True, check=True).stdout


def kirs_rows(h):
    """목록 HTML → 글 모양 [{ch: kirs, id, dt, text, url, fn, pdf}] (시각은 없어서 00:00 → 화면엔 안 적음)."""
    out = []
    for tr in re.findall(r"<tr>(.*?)</tr>", h, re.S):
        td = [unescape(re.sub(r"<[^>]+>", "", c)).strip() for c in re.findall(r"<td[^>]*>(.*?)</td>", tr, re.S)]
        a, no = re.search(r"href='(https://\w+\.kirs\.or\.kr/[^']+?\.pdf)'", tr, re.I), re.search(r"add_hit\((\d+)\)", tr)
        if a and no and len(td) >= 4 and re.fullmatch(r"20\d\d-\d\d-\d\d", td[3]):
            out.append({"ch": "kirs", "lab": "kirs", "id": int(no[1]), "dt": td[3] + " 00:00", "text": f"[{re.sub(r' *[(][0-9A-Z]{6}[)]$', '', td[0])}]\n제목: {td[1]}\n작성자: {td[2]} (한국IR협의회)",
                        "url": quote(unescape(a[1]), safe=":/"), "fn": unescape(a[1]).rsplit("/", 1)[-1], "pdf": 1})
    return out


def kirs(old):
    """새로 올라온 IR협의회 리포트 (처음엔 60일 치, 그다음부터는 첫 쪽만) + 쪽수."""
    have = {x["id"]: x for x in old if x["ch"] == "kirs"}
    cut, out = (now_kst() - timedelta(days=UNI_DAYS)).strftime("%Y-%m-%d"), []
    for p in range(1, 2 if have else 15):
        L = kirs_rows(curl(f"{KIRS}?dbname=research&page={p}&mode=search").decode("utf-8", "replace"))
        out += [x for x in L if x["dt"] >= cut]
        if not L or L[-1]["dt"] < cut:
            break
    for x in out:
        o = have.get(x["id"]) or {}
        if o.get("pg") and o["fn"] == x["fn"]:
            x.update(pg=o["pg"], size=o["size"])
            continue
        try:
            b = curl(x["url"])
            x.update(size=len(b), pg=pdf_pages(b).get("pg", 0))
        except subprocess.SubprocessError:  # 파일 하나가 안 돼도 줄은 남김 — 다음 시간에 다시 셈
            pass
    print(f"  IR협의회: 리포트 {len(out)}개")
    return out


def zip_pdfs(b):
    """압축파일 → [(파일 이름, PDF)] — 메모리에서만 풂 · 80개·400MB 까지만."""
    import io
    import zipfile
    with zipfile.ZipFile(io.BytesIO(b)) as z:
        L = [i for i in z.infolist() if i.filename.lower().endswith(".pdf")][:80]
        if sum(i.file_size for i in L) > 400e6:
            return []
        out = []
        for i in L:
            nm = i.filename
            if not i.flag_bits & 0x800:  # 한글 윈도우에서 만든 압축은 이름이 깨져 보임
                raw = nm.encode("cp437", "replace")
                nm = next((s for e in ("utf-8", "cp949") if (s := raw.decode(e, "ignore")) and s.encode(e) == raw), nm)
            out.append((unicodedata.normalize("NFC", nm).split("/")[-1], z.read(i)))
        return out


def link_pdf(u, upto):
    """증권사 짧은 링크(buly.kr·vo.la …) → 따라가서 PDF 면 {url, pdf, size, fn, pg…}, 화면(HTML)이면 {en: 0} (사용자 12/23 '리폿 현모'에 직접 모은 링크만)."""
    r = HTTP.get(u, tries=1, timeout=40)
    if not r.content.startswith(b"%PDF") or not r.url.startswith("https://"):
        return {"en": 0}
    return {"url": r.url, "pdf": 1, "size": len(r.content), "fn": "", **pdf_pages(r.content, upto)}


def seen_pdf(old):
    """이미 센 것 {(크기, 이름) | (링크, "") | ("zip", 방, 글번호): …} → 다시 안 받음."""
    K, D = ("pg", "own", "pub", "en", "fm", "url", "pdf", "size", "fn"), {}
    for x in old:
        if x.get("mid"):
            D.setdefault(("zip", x["ch"], x["mid"]), []).append(x)
        elif x.get("lu") and "en" in x:
            D[x["lu"], ""] = {k: x[k] for k in K if k in x}
        elif x.get("pg") and "en" in x:
            D[x["size"], x["fn"]] = {k: x[k] for k in K[:5] if k in x}
    return D


def lists(raw):
    """'📌오늘의 리포트들' 목록 글 (리폿 현모, 압축파일이 같이 붙음) → '[회사] 제목' 한 줄이 리포트 하나 + 압축 속 같은 제목 PDF 의 쪽수·발행일·증권사.
    (사용자 12/23 "내가 증권사 채널 하나하나 보면서 올려놓은 것 — 링크나 압축파일도 참고" · 12/22 치 18개 중 6개가 우리 탭에 안 보였음)"""
    kids, used, out = {}, set(), []
    for x in raw:
        if x.get("mid"):
            kids.setdefault((x["ch"], x["mid"]), []).append(x)
    zu = lambda ch, i: f"https://t.me/{ch}/{i}"  # noqa: E731
    for x in raw:
        if x.get("mid"):
            continue
        if not (x["ch"].startswith("c/") and re.match(r"\W*오늘의 리포트", x["text"])):
            out.append(x)
            continue
        ind = False
        for i, s in enumerate(x["text"].split("\n")):
            ind = ind or "산업리포트" in s.replace(" ", "")
            if m := re.match(r"\s*\[([^\]\n]{1,30})\]\s*(\S.+)", s):
                k = next((k for k in kids.get((x["ch"], x["id"]), []) if k["id"] not in used and rn(m[1] + m[2])[:18] == rn(re.sub(r"\.pdf$", "", k["fn"], flags=re.I))[:18]), {})
                used.add(k.get("id"))
                out.append({**k, "ch": x["ch"], "lab": x.get("lab"), "dt": x["dt"], "id": x["id"] * 1000 + 500 + i, "zu": zu(x["ch"], x["id"]), "ln": 1, "fn": "",
                            "text": f"[{m[1]}{' / 산업분석' if ind else ''}]\n제목: {m[2].strip()}" + (f"\n작성자: ({k['fm']})" if k.get("fm") else "")})
    return out + [{**k, "zu": zu(k["ch"], k["mid"])} for K in kids.values() for k in K if k["id"] not in used]


def en_file(u):
    """영어 리포트 글자를 두는 곳 (git 에 안 올라감)."""
    return ROOT / "transcripts" / "reports" / ("en_" + re.sub(r"\W+", "_", u.split("t.me/")[-1])[-90:] + ".txt")


def ko_merge():
    """PC Claude 가 새로 쓴 한글 요약(new_ko.json)을 확인하고 합침 → 전체."""
    K, new = json.loads(KO.read_text(encoding="utf-8")) if KO.exists() else {}, KO.parent / "reports" / "new_ko.json"
    if new.exists():
        try:
            A = {u: {"t": str(v["t"])[:120], "x": [str(s)[:220] for s in v["x"]][:5]} for u, v in json.loads(new.read_text(encoding="utf-8-sig")).items() if u.startswith("https://") and re.search("[가-힣]", v["t"]) and v["x"]}
            KO.write_text(json.dumps(K := {**K, **A}, ensure_ascii=False, indent=1), encoding="utf-8")
        except (ValueError, KeyError, TypeError, AttributeError) as e:  # 형식이 깨졌으면 버리고 다음 시간에 다시
            print(f"  한글 요약 형식 오류 {type(e).__name__}")
        new.unlink()
    return K


link = lambda x: x.get("url") or x.get("zu") or f"https://t.me/{x['ch']}/{x['id']}"  # noqa: E731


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
                                known[k] = pdf_pages(await asyncio.wait_for(client.download_media(m, file=bytes), 90), x["dt"])
                            except (Exception, asyncio.CancelledError):  # noqa: BLE001 - 12/21 받다가 끊김(CancelledError)으로 전체가 멈춤 → 그 파일만 건너뜀
                                pass
                        if txt := known.get(k, {}).pop("txt", ""):
                            en_file(link(x)).write_text(f"# {link(x)}\n{x['text'][:1500]}\n\n{txt}", encoding="utf-8")
                        if known.get(k):
                            x.update(known[k])
                    if lab in PICK:  # 사용자가 직접 모은 방: 압축파일·링크까지
                        zk, u = ("zip", key, m.id), next((v for v in re.findall(r"https?://[^\s<>()\"']+", x["text"]) if "t.me/" not in v), "")
                        try:
                            if m.file and (m.file.name or "").lower().endswith(".zip") and m.file.size <= 300e6:
                                if zk not in known:
                                    b = await asyncio.wait_for(client.download_media(m, file=bytes), 300)
                                    known[zk] = [{"ch": key, "lab": lab, "id": m.id * 1000 + i, "mid": m.id, "dt": x["dt"], "text": "", "pdf": 1, "size": len(d), "fn": nm, **{a: v for a, v in pdf_pages(d, x["dt"]).items() if a != "txt"}} for i, (nm, d) in enumerate(zip_pdfs(b))]
                                    print(f"  압축파일 {m.file.name}: PDF {len(known[zk])}개")
                                out += known[zk]
                            elif u and not pdf:
                                if (u, "") not in known:
                                    known[u, ""] = link_pdf(u, x["dt"])
                                if txt := known[u, ""].pop("txt", ""):
                                    en_file(known[u, ""]["url"]).write_text(f"# {known[u, '']['url']}\n{x['text'][:1500]}\n\n{txt}", encoding="utf-8")
                                x.update(known[u, ""], lu=u)
                        except (Exception, asyncio.CancelledError) as e:  # noqa: BLE001 - 하나가 안 돼도 나머지는 (다음 시간에 다시)
                            print(f"  {key}/{m.id}: 압축·링크 실패 {type(e).__name__}")
                    out.append(x)
                    n += 1
            except Exception as e:  # noqa: BLE001 - 한 채널이 안 돼도 나머지는
                print(f"  {key}: 실패 {type(e).__name__}")
            print(f"  {key}: 글 {n}개")
    print(f"  PDF 쪽수 새로 셈 {npg}개")
    return out


fk = lambda f: re.sub(r"\s", "", (f or "").replace("한투", "한국").replace("한국IR", "IR"))[:2].upper()  # noqa: E731 - 증권사 앞 두 글자 (rep_digest.fk · app.js fKey 와 같음)
nk = lambda t: re.sub(r"[^0-9A-Za-z가-힣]", "", t or "")[:24]  # noqa: E731 - 같은 리포트 찾기용 제목 열쇠
INIT = re.compile(r"\[신규\]|\(신규\)|신규\s*(?:커버리지|편입|분석|Coverage)|(?:커버리지|분석)\s*(?:개시|시작)|이닛|Initiat", re.I)  # '신규 연체'·'신규 원전'은 아님
DEEP = re.compile(r"인뎁스|심층|Deep\s*Dive|In-?depth|Outlook|백서|대해부|총정리|톺아보기|밸류체인|(?:20)?\d{2}년\s*[가-힣A-Za-z·]{0,12}\s*(?:섹터|업종|산업)?\s*(?:전망|투자전략)", re.I)
NOT_REP = re.compile(r"보도자료|이번 주|금주|Weekly|위클리|Daily|데일리|모닝|Morning|주간|월간|Monthly|시황|ETF Issue|Brief|Theme Rotation|일간|Monitor|코멘트|at a glance|Letter|레터|Overnight|오버나잇|AI가 묻고 답하다|AI 기업|사업보고서|IR 리포트|IR 릴리즈|인베스터 리포트|Investor Relations|IR Material|IR Book|IR 자료", re.I)
NOT_CO = re.compile(r"보도자료|Hot Stocks|AI가 묻고|AI 기업|사업보고서|\bIR\b|인베스터|Investor|간담회|Morning|모닝|데일리|Daily|Earnings Revision", re.I)  # 회사 이름이 있어도 그 회사 리포트가 아닌 것
MACRO = re.compile(r"채권|환율|원/달러|달러/원|FX|크레딧|금리|시황|글로벌 주식|포트폴리오|자산배분|매크로|경제|KOSPI|코스피|퀀트|퀀틴전시|화수분|산타|증시|주식전략|국내 주식|외국인|순매도|순매수|수급|금융시장|마켓 브리핑|ETF|시장 동향|시장 분석|시장 전망|펀드|Fund Flow")  # 시장 전체 = 심리매크로 세션 몫
IND_W = re.compile(r"/|업종|산업|전기전자|반도체|화장품|음식료|유통|건설|은행|증권|보험|자동차|조선|철강|화학|정유|통신|인터넷|게임|미디어|엔터|제약|바이오|헬스케어|운송|해운|항공|유틸리티|전력|기계|방산|2차전지|배터리|디스플레이|IT|소프트웨어|섬유|의류|레저|교육|금융|글로벌|해외|전략|플랫폼|에너지|소재|원자재")
FIRMS = r"IBK|KB|NH|DB|LS|iM|SK|BNK|DS|유안타|교보|키움|대신|신한|하나|삼성|미래에셋|한화|다올|유진|상상인|한양|부국|케이프|흥국|메리츠|현대차|신영|토스|한국|하이|이베스트|카카오페이|우리|리딩|코리아에셋"
FIRM = re.compile(rf"(?:{FIRMS})(?:투자)?(?:증권|금융투자|투자|대우|자산운용|리서치센터?)?|[가-힣A-Za-z]+(?:증권|금융투자)", re.I)  # fullmatch 로만 씀
CURATED = lambda ch: ch not in ("DOC_POOL", "aethersemiconductor", "ked_epic_ai")  # noqa: E731 - 사람이 골라 올리는 리포트 방 (갤러리·현인·리폿·영타이거) — 내 종목과 못 맞춰도 '채널에 올라온 그 외'로 남김


LET = dict(zip("ABCDEFGHIJKLMNOPQRSTUVWXYZ&", "에이 비 씨 디 이 에프 지 에이치 아이 제이 케이 엘 엠 엔 오 피 큐 알 에스 티 유 브이 더블유 엑스 와이 제트 앤".split()))
kn = lambda s: "".join(LET.get(c, c) for c in re.sub(r"\(.*?\)|[^0-9A-Za-z가-힣&]", "", s or "").upper())  # noqa: E731 - 회사 이름 맞추기: '알에프에이치아이씨' = RFHIC · '현대모비스 (012330)' = 현대모비스 (12/22 이래서 빠졌음)
ALT = {"삼전": "삼성전자", "하이닉스": "SK하이닉스", "네이버": "NAVER", "현대자동차": "현대차", "현대차그룹": "현대차", "기아자동차": "기아", "LIG넥스원": "LIG디펜스앤에어로스페이스"}
EN = {"MU": "Micron", "GOOG": "구글|Google|Alphabet", "META": "Meta", "MSFT": "Microsoft", "NVDA": "NVIDIA", "TSLA": "Tesla", "AAPL": "Apple", "AMZN": "Amazon", "ORCL": "Oracle", "INTC": "Intel", "PLTR": "Palantir", "CRWV": "CoreWeave",
      "NBIS": "Nebius", "AMAT": "Applied Materials", "ANT": "Anthropic", "COST": "Costco", "DIS": "Disney", "SPOT": "Spotify", "LYV": "Live Nation", "QCOM": "Qualcomm", "WRBY": "Warby Parker"}  # 새 미국 종목은 한글 이름·티커로도 찾음


def us_rx(code, name):
    """미국 종목 이름 → (회사 칸에서 찾는 식, 제목에서 찾는 식). '메타바이오메드'·'인텔리안테크'는 아님."""
    n = "|".join([re.escape(name), *([EN[code]] if code in EN else [])])
    return re.compile(rf"^(?:{n})(?![가-힣A-Za-z])|\b{code}[. ]US\b" + (rf"|\({code}\)" if len(code) > 1 else ""), re.I), re.compile(rf"(?<![가-힣A-Za-z])(?:{n})(?![A-Za-z]|[가-힣]{{3}})", re.I)


IB = {"JP모건": r"JP ?모건|제이피모건|J\.?P\.? ?Morgan|JPM", "씨티": r"씨티|Citi(?:group)?", "골드만삭스": r"골드만(?:삭스)?|Goldman(?: Sachs)?", "모건스탠리": r"모건 ?스탠리|Morgan Stanley", "BofA": r"뱅크오브아메리카|BofA|BOA|메릴린치", "UBS": "UBS",
      "도이치": r"도이치(?:방크|뱅크)?|Deutsche(?: Bank)?", "번스타인": "번스타인|Bernstein", "제프리스": "제프리스|Jefferies", "맥쿼리": "맥쿼리|Macquarie", "노무라": "노무라|Nomura", "CLSA": "CLSA", "HSBC": "HSBC", "바클레이즈": "바클레이즈|Barclays",
      "미즈호": "미즈호|Mizuho", "다이와": "다이와|Daiwa", "RBC": r"RBC(?: Capital Markets)?", "레이먼드 제임스": "레이먼드 ?제임스|Raymond James", "캔터": r"캔터(?: ?피츠제럴드)?|Cantor(?: Fitzgerald)?", "웨드부시": "웨드부시|Wedbush", "BTIG": "BTIG",
      "에버코어": r"에버코어(?: ?ISI)?|Evercore(?: ISI)?", "TD코웬": "TD ?코웬|TD ?Cowen", "파이퍼샌들러": "파이퍼 ?샌들러|Piper Sandler", "니덤": "니덤|Needham", "BNP": r"BNP(?: ?파리바)?", "키뱅크": "키뱅크|KeyBanc", "스티펠": "스티펠|Stifel", "웰스파고": "웰스 ?파고|Wells Fargo"}
IBS = "|".join(IB.values())
ibn = lambda s: next(k for k, v in IB.items() if re.fullmatch(v, s.strip(), re.I))  # noqa: E731
KFIRM = r"[가-힣A-Za-z]+(?:투자증권|증권|금융투자)"


def parse_sum(s):
    """요약 채널(에테르·루팡·범고래·AI 기업분석) 글 → {firm, t, who, sm: 1, ib: 해외 증권사면 1} · 증권사 글이 아니면 {} (뉴스·잡담이 대부분)."""
    L = [y.strip().strip("*『』") for y in s.split("\n") if y.strip()] + ["", ""]
    if re.search(r"어닝콜|컨콜|모닝 시황|마감 시황|실시간", L[0]):
        return {}
    if m := re.match(rf"20\d\d\.\d\d\.\d\d\s*\|\s*(?:({KFIRM})\s*([가-힣]{{2,4}}(?:[·,/ ]+[가-힣]{{2,4}})*)?|({IBS}))\s*(?:\(.*)?$", L[1]):  # AI 기업분석: '제목\n2026.12.22 | KB증권 김동원·이창민'
        return {"firm": m[1] or ibn(m[3]), "t": L[0], "sm": 1, **({"who": m[2]} if m[2] else {}), **({"ib": 1} if m[3] else {})}
    if m := re.match(rf"\[({KFIRM})\s+(?:([^\]]*?)\s+)?([가-힣]{{3}}(?:[,/ ]+[가-힣]{{3}})*)\]", L[0]):  # '[메리츠증권 반도체/디스플레이 김선우]\n제목'
        t = next((y for y in L[1:5] if len(y) > 8 and not re.match(r"https?:|[*■▶-]", y)), "")
        return {"firm": m[1], "ind": m[2] or "", "who": m[3], "t": t, "sm": 1} if t else {}
    if m := re.match(r"(KB|NH|한투|신한|하나|키움|대신|삼성|메리츠|미래에셋)證\s*(.+)", L[0]):  # 'KB證 “메모리 품귀 …”'
        return {"firm": {"NH": "NH투자", "한투": "한국투자", "신한": "신한투자"}.get(m[1], m[1]) + "증권", "t": m[2], "sm": 1}
    if m := re.match(rf"({IBS})(?:\s*\([A-Za-z .&]+\))?(?:\s*[),|:—–-]+\s*|\s+|$)(.*)", L[0], re.I):  # 'JP모건) …' · '씨티(Citi) – …' · '골드만삭스, …' · 첫 줄이 이름뿐이면 둘째 줄
        f, t = m[1], m[2].strip() or L[1]
    elif m := re.match(rf"(.+?)\s{{3,}}({IBS})$", L[0], re.I):  # 범고래 '펄어비스            골드만\n도깨비 …'
        f, t = m[2], m[1] + (" — " + L[1] if L[1] else "")
    elif m := re.match(rf"({IBS})(?:\s*\(.*\))?$", L[1], re.I):  # 범고래 '제목\n골드만삭스'
        f, t = m[1], L[0]
    else:
        return {}
    return {"firm": ibn(f), "t": re.sub(r"\s+", " ", t)[:160], "sm": 1, "ib": 1} if len(t) > 5 else {}


def parse_pk(s):
    """⚡ 피카츄 아저씨 '[⚡️증권사] 제목 (2026.12.23)\n작성: 피카츄 아저씨 …\n📌 한 줄 요약\n• …' → {firm, t, pub 발행일, one 한 줄 요약, sec 업종, o 증권사 원문 글} · 잡담·광고·영상은 {}."""
    m = re.match(r"\[\W*([^\]]+)\]\s*(.+?)\s*\((20\d\d)\.(\d\d)\.(\d\d)\)", s)
    if not m or "피카츄" not in s[:400]:
        return {}
    f, one = m[1].strip(), re.search(r"한 줄 요약\W*(.+?)(?:\n|\s{2,}|\s*1️⃣|$)", s)
    o = next((u for u in re.findall(r"https?://[^\s)]+", s) if not re.search(rf"t\.me/(?:c/|{PK})", u)), None)
    sec = sect.labels(m[2], one[1] if one else "")
    return {"firm": ibn(f) if re.fullmatch(IBS, f, re.I) else f, "t": m[2], "pub": "-".join(m.groups()[2:]), "sm": 1, "pk": 1, "sec": sec, "ind": "·".join(x.split(" ", 1)[1] for x in sec) or "산업",
            **({"ib": 1} if not re.fullmatch(KFIRM, f) else {}), **({"one": one[1][:120]} if one else {}), **({"o": o} if o else {})}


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
    if not r.get("firm") and len(p) >= 3 and FIRM.fullmatch(p[0]) and not p[0].startswith("산업"):  # 현인 '산업증권_관심_있게_볼_…' = 증권 업종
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
    elif x["ch"] == PK:
        r.update(parse_pk(s))
    elif x["ch"] in SUM or x["ch"] == "aethersemiconductor":
        r.update(parse_sum(s))
    elif x["ch"] == "report_figure_by_offset" and not x.get("fn") and len(s.split("\n")[0].strip()) > 9:  # 갤러리가 글로 올리는 표·그림 (리포트에서 뽑은 것)
        f = re.match(r"\[([^\]]*증권)\]", s)
        r.update({"t": re.sub(r"^\[[^\]]*\]\s*", "", s.split("\n")[0].strip()), "ind": "표·그림", **({"firm": f[1]} if f else {})})
    elif x["ch"] == HANA:  # '[하나증권 자동차 송선재]\n제목' · '제목\n[하나증권 자동차 Analyst 송선재]' · '★ 지씨지놈 (340450.KQ): 제목 ★'
        h = re.search(r"\[[^\]\n]*하나증권\s*(?:Analyst\s*)?([가-힣0-9A-Z/]*)[^\]\n]*?([가-힣]{3}(?:[/, ]+[가-힣]{3})*)\]", s[:400]) or re.search(r"()Analyst ([가-힣]{3}(?:[/, ]+[가-힣]{3})*)\)", s[:200])
        t = next((y.strip(" ★") for y in s.split("\n")[:8] if y.strip(" ★") and not re.match(r"\s*(?:\[[^\]]*하나증권[^\]]*\]|[*▶■□•-]|.{0,8}(?:링크|자료|보고서|리포트)\s*:|https?:|(?:Industry|Company) Research)", y)), "")
        c, i = re.match(r"(.{2,20}?)\s*\(\d{6}[^)]*\)\s*[:：]\s*(.+)", t), re.match(r"([가-힣0-9A-Z/]{2,14})\([A-Za-z가-힣]+\)\s*[:：]\s*(.+)", t)
        r.update({"firm": "하나증권", "t": (c or i).group(2) if c or i else t, **({"who": h.group(2)} if h else {}), **({"co": c.group(1)} if c else {"ind": i.group(1) if i else h.group(1) if h else ""})})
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
    sy, my, kw, us = load_yaml("stocks.yaml"), {}, {}, {}
    for g, k in (("보유", "holdings"), ("관심", "watchlist"), ("공동", "joint")):
        for h in sy.get(k) or []:
            if (h.get("market") or "KR").upper() != "KR":  # 해외 종목 리포트도 매일 (사용자 12/23)
                us.setdefault(h["name"], (str(h["code"]), g, *us_rx(str(h["code"]), h["name"])))
                continue
            if h["name"] in my:
                continue
            my[h["name"]] = (str(h["code"]), g)
            for w in re.split(r"[·\s]+", h.get("industry") or ""):  # 업종 낱말 → 산업 리포트 짝짓기 ('반도체' · '화장품' · '조선')
                if len(w) >= 2 and w not in ("부품", "용기", "장비", "소재"):
                    kw.setdefault(w, []).append(h["name"])
    J = lambda f, d: (json.loads((DATA / f).read_text(encoding="utf-8")) if (DATA / f).exists() else d)  # noqa: E731
    ra = J("rep_all.json", {}).get("rows") or []
    sig = signals(my, now_kst())
    return {"sy": sy, "us": us, "kn": {**{kn(k): v for k, v in ALT.items() if v in my}, **{kn(n): n for n in my}}, "my": my, "kw": kw, "sig": sig, "names": set(my) | set(sig) | {r[2] for r in ra}, "hk": J("reports.json", {}).get("stocks") or [], "ra": ra, "cd": {r[1]: r[2] for r in ra}}


def build_day(posts, day, C):
    """하루치 글 → 같은 리포트 하나로 (증권사 + 제목 겹침) → 보유·보유 산업·관심·관심 산업·공동·공동 산업·📡 신호 종목·신호 종목 업종·그 외(인뎁스·이닛)·채널에 올라온 그 외."""
    my, kw, sig, names, us = C["my"], C["kw"], C["sig"], C["names"], C.get("us") or {}
    reps, chs = [], {}

    def same(r, sz=0):  # 같은 리포트 찾기: PDF 크기(바이트)가 똑같음 = 같은 파일 (12/22 유안타 17쪽이 제목 셋으로 세 줄) 또는 증권사가 같거나 한쪽이 모름 + (같은 회사 · 같은 증권사) 또는 제목이 12글자 넘게 겹침 ('글로벌 해외주식 Watch …' = '해외주식 Global Watch List …')
        f, t = fk(r.get("firm")), rn(r["t"])
        if sz > 5e4 and (y := next((y for y in reps if sz in y["sz"]), None)):
            return y
        for y in reps:
            yf, yt = fk(y.get("firm")), y["nt"]
            if (f and yf and f != yf) or (r.get("co") and y.get("co") and r["co"] != y["co"]):
                continue
            a, b = ({w[:2] for w in re.findall(r"[0-9A-Za-z가-힣]{2,}", z["t"])} for z in (r, y))
            if f and f == yf and (not r.get("who") or not y.get("who") or r["who"] == y["who"]) and min(len(a), len(b)) >= 4 and len(a & b) >= .8 * min(len(a), len(b)):  # 'AI의 비교우위, 세트의 선택적 기회' = 'AI의 비교우위 지속과 세트 밸류체인의 선택적 기회' (메리츠 양승수 12/22, 세 줄이었음)
                return y
            bare = r.get("co") and r["co"] == y.get("co") and (not f or not yf) and (rn(r["t"]) == rn(r["co"]) or yt == rn(y["co"]))  # 현인 '2026년_12월_18일_회사.pdf' = 그날 그 회사 리포트
            if bare or (f and f == yf and r.get("co") and r["co"] == y.get("co")) or (min(len(t), len(yt)) >= 6 and (t in yt or yt in t)) \
                    or SequenceMatcher(None, t, yt, autojunk=False).find_longest_match(0, len(t), 0, len(yt)).size >= 12:
                return y
        return None
    for x in sorted(posts, key=lambda x: x["ch"].startswith("c/") and not x["text"]):  # 현인처럼 파일만(회사 이름뿐) 올린 글은 맨 뒤에 — 먼저 두면 다른 증권사 글에 잘못 붙음 (12/21 현대모비스 흥국·iM 이 섞임)
        r = {k: re.sub(r"\s*\n\s*", "", v) if isinstance(v, str) else v for k, v in parse_post(x).items()}
        if not r.get("t") or not (r.get("firm") or r.get("co") or CURATED(x["ch"])) or re.match(r"#|bbs\b", r["t"]) or re.search(r"\d{10}", r["t"]):  # 해시태그·게시판 번호뿐인 글
            continue
        if not r.get("firm") and x.get("fm"):
            r["firm"] = x["fm"]
        sg = r.pop("segs", [])
        if not r.get("co") and sg:  # 파일 이름 조각이 회사 이름 ('2026년_12월_18일_삼성전기')
            co = next((s for s in sg if s in names), None) or (sg[0] if x["ch"].startswith("c/") and len(sg) == 1 and re.fullmatch(r"[가-힣A-Za-z0-9&]{2,15}", sg[0]) else None)
            if co:
                r["co"], r["t"] = co, " ".join(s for s in sg if s != co) or co
        if re.match(r"SMIC\b", r.get("firm") or ""):  # 'SMIC 3팀' (소중한추억)
            r["firm"] = SMIC
            if "수정보고서" in unicodedata.normalize("NFC", r["t"]):  # '26_2_4주차_수정보고서_3팀_에이피알.pdf'
                r["co"], r["t"] = r.get("co") or (sg or [""])[-1], "학생 보고서 (서울대 투자연구회)"
        if not r.get("co") and (m := re.match(r"([가-힣A-Za-z&]{2,20})\s*\(\d{6}\)", r["t"])):  # 'LX인터내셔널(001120) Earnings Preview'
            r["co"] = m[1]
        if r.get("co"):
            r["co"] = re.sub(r"\s*\(\d{6}\)$", "", r["co"])  # 'F&F (383220)'
            r["co"] = C.get("kn", {}).get(kn(r["co"])) or next((n for n, v in us.items() if v[2].search(r["co"])), None) or r["co"]
        elif (n := next((n for n, v in us.items() if re.search(rf"\({v[0]}(?:[. ]US)?\)", r["t"])), None)):  # 'Micron(MU.US): …'
            r["co"] = n
        if r.get("firm"):
            r["firm"] = fnm(r["firm"])
        if r.get("sm") and not r.get("co"):  # 요약 글: 제목 앞쪽(25자)에 내 종목이 있으면 그 회사 리포트 ('키옥시아; 마이크론 시사점'은 키옥시아 글)
            h, sj = r["t"].split(";")[0], re.split(r"[;,:(…–—]", r["t"])[0]
            at = [(m.start(), n) for n, v in us.items() if (m := v[3].search(h))]
            at += [(m.start(), v) for k, v in [*((n, n) for n in my), *ALT.items()] if v in my and fk(v) != fk(r["firm"]) and (m := re.search(rf"(?<![가-힣A-Za-z]){re.escape(k)}(?![A-Za-z]|[가-힣]{{3}})", h))]
            r["co"] = min((a for a in at if a[0] <= 25), default=(0, C.get("kn", {}).get(kn(sj))))[1]
            if r.get("pk") and not r["co"] and sj.strip() in names:  # '고려아연, 제련 찌꺼기가 효자…' = 내 종목이 아니어도 그 회사 리포트
                r["co"] = sj.strip()
            if not r["co"]:
                r.setdefault("ind", sj[:24].strip())
        if r.get("co") and not r.get("tp") and r["co"] not in names and r["co"] not in us and (IND_W.match(r["co"]) or re.search(r"및|/", r["co"]) or re.match(r"(한국|중국|미국|일본|유럽|국내|해외|글로벌)\s", r["co"])):  # '지엔원에너지' = 회사 (업종 말로 시작하거나 여러 말일 때만 업종)  # 소중한추억 '[전기전자 / …]' = 업종 리포트
            r["ind"], r["co"] = r["co"], None
        y = same(r, x.get("size") or 0)
        if not y:
            y = {**r, "nt": rn(r["t"]), "d": x["dt"], "u": link(x), "srcs": [], "sz": [], "al": [], "mb": 0, "pg": 0, "fn": "", "body": "", "cur": False}
            reps.append(y)
        elif (y.get("_fn") and not r.get("_fn")) or (y["nt"] == rn(y.get("co")) and rn(r["t"]) != y["nt"]):  # 파일 이름·회사 이름뿐인 제목보다 글에 적힌 제목이 나음
            y.update(t=r["t"], nt=rn(r["t"]), _fn=0)
        for k, v in r.items():
            if v and not y.get(k):
                y[k] = v
        lab = x.get("lab") or ("내 채널 (리폿)" if x["ch"].startswith("c/") else x["ch"])  # 공개 채널은 주소 이름 (DOC_POOL 방 이름 = '소중한추억.')
        if lab not in y["srcs"]:
            y["srcs"].append(lab)
        y["cur"], y["d"] = y["cur"] or bool(r.get("sm")) or CURATED(x["ch"]), min(y["d"], x["dt"])
        if x["ch"] in UNI:  # 🎓 대학 동아리 리포트 — 증권사 칸에 동아리 이름
            y["uni"], y["firm"] = y.get("uni") or x["ch"] != "kirs", y.get("firm") or UNI[x["ch"]]
        y["uni"] = y.get("uni") or y.get("firm") == SMIC
        y["pg"], y["own"] = max(y["pg"], x.get("pg") or 0), x.get("own") or y.get("own")
        y["pub"], y["en"] = max(y.get("pub") or "", x.get("pub") or ""), x.get("en") or y.get("en")
        y["al"].append(link(x))
        y["pick"], y["ln"], y["zu"] = y.get("pick") or lab in PICK, y.get("ln", 0) + x.get("ln", 0), x.get("zu") or y.get("zu")
        if x.get("size"):
            y["sz"].append(x["size"])
            y["mb"] = max(y["mb"], round(x["size"] / 1e6, 1))
        if x.get("pdf") and (not y.get("pdf") or ("t.me/c/" in y["u"] and not x["ch"].startswith("c/")) or x.get("url")):  # 링크 = PDF 가 붙은 글 (사용자 12/15 "보거나 내려받게") · 공개 채널 먼저
            y["u"], y["pdf"] = link(x), 1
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
    G = {g: [] for g in ("보유", "보유 산업", "관심", "관심 산업", "공동", "공동 산업", "신호", "신호 산업", "그 외", "채널", "기타")}
    gi = ["보유", "관심", "공동"].index
    hit = lambda n, s: re.search(rf"{re.escape(n)}(?:그룹|[의가는은와과를을도에])?(?![가-힣A-Za-z])", s)  # noqa: E731
    dp, skip = "DOC_POOL" in chs, 0
    for y in reps:
        t, co, fn = y.get("t", ""), y.get("co"), y.get("fn", "")
        # 🔬 심층 = 기업·산업 모두 10쪽+ · 📖 꼭 읽기 = 15쪽+ (IR협의회·대학생 리포트일 수도) — 사용자 12/21 · 쪽수를 못 셌으면 산업 리포트만 제목 말·3MB+ 로
        if co and y.get("own"):  # 모닝미팅 묶음 → 그 회사 쪽수로만
            y["mix"], y["pg"] = y["pg"], y["own"]
        tags = (["이닛"] if INIT.search(" ".join([t, y.get("rating", ""), fn])) else []) + (["인뎁스"] if (y["pg"] >= DEEP_PG if y["pg"] else not co and (DEEP.search(t + " " + fn) or y["mb"] >= 3)) else []) \
            + (["꼭 읽기"] if y["pg"] >= READ_PG else []) + (["대학"] if y.get("uni") else []) + (["IR협의회"] if "IR협의회" in (y.get("firm") or "") else []) \
            + (["용량"] if co and not y.get("mix") and y["pg"] < DEEP_PG and y["mb"] >= max(2, BIG * C.get("avg", 1)) else [])  # 📦 쪽수는 적어도 용량이 기업 리포트 평균의 3배+ (사용자 12/23)
        one = co and fk(co) != fk(y.get("firm")) and (co in names or co in us or y.get("tp")) and not NOT_CO.search(t)  # 회사 리포트는 제목 말로 안 거름 ('좋은 시황에 덜 좋은 실적'·'환율 부담'·'… 코멘트' 가 버려졌음, 사용자 12/23 "왜 빠진 게 많지")
        wk = NOT_REP.search(t) and "인뎁스" not in fn and not y.get("pick") and not y.get("pk") and not one
        if wk and (y["pg"] < DEEP_PG or co and co not in my and co not in us):
            skip += 1
            continue  # 주간·일간 모음은 리포트로 안 셈 (10쪽+ 업종 주간은 아래에서 내 종목 업종이면 남김 — 12/21 iM 'Auto With Robot' 26쪽)
        if y.get("pick") or y.get("pk") or one and y.get("firm"):
            pass
        elif (co and fk(co) == fk(y.get("firm"))) or (MACRO.search(" ".join([co or "", y.get("ind") or "", t])) and (y.get("ind") or "?").split("/")[0].strip() not in kw and co not in my and co not in us and co not in sig):
            skip += 1
            continue
        elif re.search(r"Earnings Revision|GUIDE BOOK|Theme Tracker", t) or (co and not y.get("firm") and co not in my and co not in us and co not in sig):  # 시장 전체 모음 · 증권사 이름이 없는 남의 회사 PDF = 회사 IR 자료 (누리플랜 49쪽)
            continue  # 위: 쓴 곳 = 그 회사 자신 (키움증권 자기 리서치) · 시장 전체 글
        mine, sg, txt = my.get(co) or us.get(co) if co else None, sig.get(co, []) if co else [], y["body"][:1500] + " " + t
        rel = [] if co else [n for n in my if fk(n) != fk(y.get("firm")) and hit(n, txt)]
        kwm = [] if co or rel else list(dict.fromkeys(n for w in kw if re.search(rf"(?<![가-힣]){re.escape(w)}", " ".join([y.get("ind") or "", t])) for n in kw[w]))
        if y.get("pk") and not co and not rel:  # ⚡ 업종 낱말 대신 업종 표로 (전력기기·원자재·에너지 → 내 종목)
            kwm = [n for _, n, _ in sect.names(y.get("sec") or [], C.get("sy") or {}) if n in my or n in us]
        rel += [] if co else [n for n, v in us.items() if fk(n) != fk(y.get("firm")) and v[3].search(t)]  # 해외 종목은 제목에 나올 때만 (본문엔 너무 자주 나옴)
        rels = [] if co or rel or kwm else [n for n in sig if n not in my and hit(n, txt)]
        if mine:
            g = mine[1]
        elif sg:
            g = "신호"
        elif rel or kwm:
            rel = rel or kwm
            g = min(((my.get(n) or us[n])[1] for n in rel), key=gi) + " 산업"
        elif wk:
            continue
        elif rels:
            g, rel = "신호 산업", rels
        elif tags:
            g = "그 외"
        elif y["cur"]:
            g = "채널"
        else:
            g = "기타"  # 사용자 12/23 "올라온 리포트는 다 올려 줘" — 예전엔 내 종목·업종·신호가 아니면 버렸음 (직접 모은 67개 중 27개가 이래서 안 보였음)
        if re.fullmatch(r"[A-Za-z .,&'/-]{5,}", y.get("who") or "") and "증권" in (y.get("firm") or ""):  # 'Esther Yim' (삼성증권) = 영문판 (PDF 를 못 센 것도)
            y["en"] = 1
        if y.get("en") and y.get("co") and not re.search("[가-힣]", y["co"]) and (e := en_file(y["u"])).exists() and (c := re.search(r"\((\d{6})\)", e.read_text(encoding="utf-8").split("[1쪽]")[-1][:600])):  # 'HK inno.N (195940)'
            y["co"] = C.get("cd", {}).get(c[1]) or y["co"]
        if old_pub(y) or y.get("en"):  # 올라온 날에 그대로 두되 '심층·꼭 읽기'로는 안 권함 — 옛 발행일·영어는 화면이 강조 (사용자 12/23)
            tags = [t for t in tags if t in ("대학", "IR협의회")]
        if y.get("pub", "") >= y["d"][:10]:
            y["pub"] = ""
        G[g].append({k: y[k] for k in ("pub", "en", "d", "co", "ind", "t", "firm", "who", "tp", "tp_prev", "rating", "u", "pdf", "ib", "srcs", "mb", "pg", "mix", "ln", "pk", "one", "o") if y.get(k)}
                    | ({"zip": 1} if y.get("zu") and y["u"] == y["zu"] else {})
                    | ({"code": mine[0]} if mine else {}) | ({"tags": tags} if tags else {}) | ({"my": rel[:6]} if rel else {}) | ({"sig": sg[:3]} if sg else {})
                    | ({"miss": 1} if dp and y["cur"] and not y.get("pk") and "DOC_POOL" not in y["srcs"] else {}) | {"nt": y["nt"], "sz": y.get("sz") or [], "al": [a for a in y.get("al") or [] if a != y["u"]]})  # al = 같은 리포트의 다른 글 주소 (📚 서재가 옛 줄과 합치는 데 씀)
    for L in G.values():
        L.sort(key=lambda z: (-len(z.get("sig", [])), -len(z.get("tags", [])), z["d"]))
    return {"_dp": [(y["nt"], fk(y.get("firm"))) for y in reps if "DOC_POOL" in y["srcs"]], "day": day, "chs": chs, "n": len(reps), "skip": skip, "miss": sum(z.get("miss", 0) for L in G.values() for z in L), "groups": [{"g": g, "items": L} for g, L in G.items() if L]}


def build(raw, days=7):
    """받아 둔 글 → 최근 7일 (글이 있는 날) 하루씩 묶음 — 📚 리포트 탭 (사용자 12/20)."""
    C, raw = ctx(), lists(raw)
    sz = {x["size"] for x in raw if x.get("size") and 0 < (x.get("pg") or 0) < DEEP_PG and parse_post(x).get("co")}
    C["avg"] = round(sum(sz) / len(sz) / 1e6, 2) if sz else 1  # 10쪽 안 되는 보통 기업 리포트의 평균 용량(MB)
    B = [build_day([x for x in raw if x["dt"][:10] == d], d, C) for d in sorted({x["dt"][:10] for x in raw if x["ch"] not in UNI})]  # 옛날 → 최근 (대학 글만 있는 옛날은 아래 uni 칸에)
    # 대학 동아리 글 = PDF 또는 '보고서 원문' 링크 (YIG·KUVIC 는 보통 자기 누리집 링크만 올림 → 쪽수는 못 셈) · 제목 = 링크 뺀 앞 두 줄
    uni = [{"d": x["dt"], "ch": x["ch"], "t": parse_post(x)["t"], "co": parse_post(x)["co"], "who": parse_post(x).get("who"), "u": x["url"], "pg": x.get("pg") or 0, "pdf": 1} if x["ch"] == "kirs" else
           {"d": x["dt"], "ch": x["ch"], "t": " · ".join([l.strip() for l in x["text"].split("\n") if l.strip() and not re.search(r"http|원문", l)][:2]) or re.sub(r"\.pdf$", "", x.get("fn") or "", flags=re.I),
            "u": f"https://t.me/{x['ch']}/{x['id']}", "pg": x.get("pg") or 0, "pdf": x.get("pdf") or 0} for x in reversed(raw) if x["ch"] in UNI and (x.get("pdf") or "원문" in x["text"])]
    near = lambda a, b: abs((datetime.fromisoformat(a) - datetime.fromisoformat(b)).days) <= 3  # noqa: E731
    like = lambda a, b: (min(len(a), len(b)) >= 6 and (a in b or b in a)) or SequenceMatcher(None, a, b, autojunk=False).find_longest_match(0, len(a), 0, len(b)).size >= 12  # noqa: E731
    seen = []  # 12/20 갤러리가 소중한추억보다 하루 늦게 올린 리포트 = 같은 것 → 앞날 줄에 출처만 붙이고 뒷날 줄은 뺌
    for b in B:
        for g in b["groups"]:
            keep = []
            for z in g["items"]:
                nt, f, sz = z.pop("nt"), fk(z.get("firm")), {s for s in z.pop("sz") if s > 5e4}
                o = next((o for d, ont, of, osz, o in seen if near(d, b["day"]) and (sz & osz or z.get("co") and f and z["co"] == o.get("co") and f == of and bool(z.get("pdf")) != bool(o.get("pdf")) or (not f or not of or f == of) and (z.get("co") or "") == (o.get("co") or "") and like(nt, ont))), None)
                if o:
                    o["al"] += [z["u"], *z["al"]]
                    o.update({k: z[k] for k in ("firm", "who", "ind", "tp", "rating", "code", "pk", "one", "o") if z.get(k) and not o.get(k)})
                    if z.get("ln"):
                        o["ln"] = o.get("ln", 0) + z["ln"]
                    if z.get("pdf") and not o.get("pdf"):  # 요약이 먼저, 원문 PDF 가 나중에 올라옴 → 원문으로 바꿈 (사용자 12/23)
                        o["al"].append(o["u"])
                        o.update({k: z[k] for k in ("u", "pdf", "pg", "mb", "tags", "t") if z.get(k)})
                    o["srcs"] += [s for s in z["srcs"] if s not in o["srcs"]]
                    continue
                seen.append((b["day"], nt, f, sz, z))
                keep.append(z)
            g["items"] = keep
        b["groups"] = [g for g in b["groups"] if g["items"]]
    A = [(b, g, z) for b in B for g in b["groups"] for z in g["items"]]  # 🇬🇧 영문판 → 같은 증권사 한글판이 앞뒤에 있으면 영문판 줄은 뺌 (사용자 12/23 현대모비스 삼성증권: 하루 전 한글판 12쪽이 있었음)
    for b, g, z in A:
        if z.get("en") and (ks := sorted((abs((datetime.fromisoformat(k["d"][:10]) - datetime.fromisoformat(z["d"][:10])).days), i) for i, (_, _, k) in enumerate(A) if not k.get("en") and k.get("pdf") and fk(k.get("firm")) == fk(z.get("firm"))
                                            and (k.get("co") == z["co"] if z.get("co") else not k.get("co") and (k.get("ind") or "?")[:2] == (z.get("ind") or "")[:2]))) and ks[0][0] <= (7 if z.get("co") else 4):
            A[ks[0][1]][2]["al"] += [z["u"], *z["al"]]
            g["items"].remove(z)
    K = ko_merge()
    for b in B:
        b["groups"] = [g for g in b["groups"] if g["items"]]
        for z in (z for g in b["groups"] for z in g["items"]):  # 영어 리포트 + 글에 제목도 없는 파일(현인)을 내가 읽고 적은 것
            if v := next((K[u] for u in (z["u"], *z["al"]) if u in K), None):
                z.update(t=v["t"], ko=v["x"])
    ra = {}
    for r in C["ra"]:
        ra.setdefault((r[2], fk(r[6])), []).append(r)
    for z in (z for b in B for g in b["groups"] for z in g["items"] if z.get("co") and z.get("firm") and not z.get("pdf")):  # 요약 글만 있으면 한경 컨센서스에서 원문을 찾음
        if r := next((r for r in ra.get((z["co"], fk(z["firm"])), []) if near(r[0], z["d"][:10])), None):
            z["al"].append(z["u"])
            z.update(u=HK_PDF + str(r[7]), pdf=1, t=re.sub(r"^[^(]*\(\w{6}\)\s*", "", r[3]))
            z["srcs"] += [] if "한경" in z["srcs"] else ["한경"]
    for b in B:  # 🔁 '소중한추억엔 없음' = 앞뒤 3일 소중한추억 글에도 없을 때만
        dp = [(nt, f) for c in B if near(c["day"], b["day"]) for nt, f in c["_dp"]]
        for z in (z for g in b["groups"] for z in g["items"] if z.get("miss")):
            if "DOC_POOL" in z["srcs"] or any((not f or not fk(z.get("firm")) or f == fk(z.get("firm"))) and like(rn(z["t"]), nt) for nt, f in dp):
                del z["miss"]
        b["miss"] = sum(z.get("miss", 0) for g in b["groups"] for z in g["items"])
    out = [{k: v for k, v in b.items() if k != "_dp"} for b in reversed(B) if b["groups"]][:days]
    ln = {d: sum(x.get("ln", 0) for x in raw if x["dt"][:10] == d) for d in {b["day"] for b in out}}  # 📌 직접 모은 목록이 다 들어갔나 (빠지면 화면에 빨갛게)
    got = sum(z.get("ln", 0) for b in B for g in b["groups"] for z in g["items"])
    return {"updated_at": now_kst().strftime("%Y-%m-%d %H:%M"), "pick": {"n": sum(x.get("ln", 0) for x in raw), "got": got, "day": ln}, "days": out, "nsig": len(C["sig"]), "avg": C["avg"], "uni": uni, "posts": {d: sum(x["dt"][:10] == d for x in raw) for d in {b["day"] for b in out}}}


def summary(J):
    return " / ".join(f"{b['day'][5:]} {b['n']}개 (소중한추억에 없던 것 {b['miss']}) · " + " · ".join(f"{x['g']} {len(x['items'])}" for x in b["groups"]) for b in J["days"])


def main():
    a = sys.argv[1:]
    if "--en-todo" in a:  # 한글판도 한글 요약도 없는 영어 리포트의 글자 파일 (한 번에 4개)
        E = [z["u"] for b in json.loads((DATA / "rep_day.json").read_text(encoding="utf-8"))["days"] for g in b["groups"] if g["g"] not in ("기타", "채널") for z in g["items"] if z.get("en") and not z.get("ko")]
        print("\n".join([en_file(u).relative_to(ROOT).as_posix() for u in E if en_file(u).exists()][:4]))
        return
    if "--build" in a:  # 받아 둔 글로 다시 묶기만
        J = build(json.loads(RAW.read_text(encoding="utf-8")))
        write_json(DATA / "rep_day.json", J)
        print("■ " + summary(J))
        return
    hours = int(a[a.index("--hours") + 1]) if "--hours" in a else 40
    old = json.loads(RAW.read_text(encoding="utf-8")) if RAW.exists() else []
    known = seen_pdf(old)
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
    try:
        raw += kirs(old)
    except (subprocess.SubprocessError, OSError) as e:  # 누리집이 안 열려도 텔레그램 리포트는 그대로
        print(f"  IR협의회: 실패 {type(e).__name__}")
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
        p = parse_post({"ch": PK, "text": "[⚡️하나금융투자] 이턴, 반도체 변압기 판매 개시…800V DC 시계는 2028년으로 (2026.12.23)\n\n작성: 피카츄 아저씨 텔레그램 (http://t.me/pikachu_aje)\n\n📌 한 줄 요약\n• 이턴의 SST 상용 판매가 시작됐지만 실적 기여는 2028년부터\n\n1️⃣ 핵심 내용\nhttps://t.me/hanaglobalbottomup/9380"})
        assert (p["firm"], p["t"][:4], p["pub"], p["one"][:7], p["o"], p.get("ib")) == ("하나금융투자", "이턴, ", "2026-12-23", "이턴의 SST", "https://t.me/hanaglobalbottomup/9380", None), p
        assert not parse_post({"ch": PK, "text": "빠진 종목들 중에서 상황 개선된 종목들 찾아보시져"}).get("t")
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
        h = lambda t: parse_post({"ch": HANA, "text": t})  # noqa: E731 - 하나증권 리서치 글 모양 넷
        p = h("* 하나증권 미래산업팀\n* 스몰캡/로봇/AI (Analyst 한유건, 권태우, 박찬솔)\n★ 지씨지놈 (340450.KQ): 유전자로 미래를 진단하다 ★\n원문링크: https://a")
        assert (p["co"], p["t"], p["who"]) == ("지씨지놈", "유전자로 미래를 진단하다", "한유건, 권태우, 박찬솔"), p
        p = h("[하나증권 반도체 김록호/박규연]\nIndustry Research\n보고서 링크: https://a\n반도체/소부장(Overweight): 악재에 둔감해진 주가")
        assert (p["ind"], p["t"], p["who"]) == ("반도체/소부장", "악재에 둔감해진 주가", "김록호/박규연"), p
        p = h("글로벌 타이어 판매 동향(2026년 11월): 바닥은 Valuation\n[하나증권 Analyst 자동차 송선재]\nKey")
        assert (p["ind"], p["who"], p["t"][:6]) == ("자동차", "송선재", "글로벌 타이"), p
        assert kn("알에프에이치아이씨") == kn("RFHIC") and kn("현대모비스 (012330)") == kn("현대모비스") and kn("KT&G") == kn("케이티앤지")
        a, b = us_rx("META", "메타"), us_rx("MU", "마이크론")
        assert a[0].search("메타 플랫폼스") and not a[0].search("메타바이오메드") and b[0].search("Micron Technology, Inc (MU)") and b[1].search("반도체 업종 Update: Micron이 답한 것") and not us_rx("INTC", "인텔")[0].search("인텔리안테크")
        assert from_fn("2026년_12월_22일_산업증권_관심_있게_볼_중소형_증권사.pdf")["ind"] == "증권"
        cc = {"my": {"RFHIC": ("218410", "관심"), "현대차": ("005380", "보유")}, "kw": {"자동차": ["현대차"]}, "sig": {}, "names": set(), "hk": [], "ra": [], "kn": {kn("RFHIC"): "RFHIC"}, "us": {"마이크론": ("MU", "관심", *b)}, "avg": 0.8}
        P = lambda i, t, pg, mb=.5: {"ch": "DOC_POOL", "id": i, "dt": "2026-12-22 20:07", "text": t, "pdf": 1, "size": int(mb * 1e6) + i, "fn": f"{i}.pdf", "pg": pg}  # noqa: E731
        b = build_day([P(1, "[알에프에이치아이씨 / 통신장비]\n제목: 높은 PBR\n작성자: 김 (하나증권)", 3), P(2, "[삼화콘덴서 / 전기전자]\n제목: 탐방\n작성자: 임 (삼성증권)", 7, 3.6), P(3, "[자동차 / 산업분석]\n제목: Auto Weekly\n작성자: 이 (iM증권)", 26), P(4, "[자동차 / 산업분석]\n제목: 자동차 Daily\n작성자: 이 (KB증권)", 2), {"ch": "bornlupin", "id": 1, "dt": "2026-12-22 20:08", "text": "캔터 피츠제럴드, 마이크론( $MU) 비중확대, 목표주가 1,500달러\n본문"}], "2026-12-22", cc)
        g = {x["g"]: [(z.get("co"), z.get("tags")) for z in x["items"]] for x in b["groups"]}
        assert g == {"관심": [("RFHIC", None), ("마이크론", None)], "보유 산업": [(None, ["인뎁스", "꼭 읽기"])], "그 외": [("삼화콘덴서", ["용량"])]}, g
        q = lambda t: (lambda r: (r.get("firm"), r.get("t"), r.get("who"), r.get("ib")))(parse_sum(t))  # noqa: E731 - 요약 채널 글 모양
        assert q("삼성전자, HBM 주도권 회복 가시화…1위 전망\n2026.12.22 | KB증권 김동원·이창민") == ("KB증권", "삼성전자, HBM 주도권 회복 가시화…1위 전망", "김동원·이창민", None)
        assert q("Citi) 삼성전자 (005930.KS); 4Q26E 프리뷰") == ("씨티", "삼성전자 (005930.KS); 4Q26E 프리뷰", None, 1) and q("씨티(Citi) – 테슬라 옵티머스")[:2] == ("씨티", "테슬라 옵티머스")
        assert q("RBC Capital Markets – 반도체 산업\nMATCH 법안")[:2] == ("RBC", "반도체 산업") and q("제이피모건\n삼전 30만원 하향")[:2] == ("JP모건", "삼전 30만원 하향")
        assert q("펄어비스                      골드만\n도깨비")[:2] == ("골드만삭스", "펄어비스 — 도깨비") and q("2026 마지막 코리아 킥스타트\n골드만삭스")[0] == "골드만삭스"
        assert q("[메리츠증권 반도체/디스플레이 김선우]\nMicron: FY1Q27리뷰 (1) 관성적 우려")[::2] == ("메리츠증권", "김선우") and q("KB證 “메모리 품귀 2028년까지”")[0] == "KB증권"
        assert not parse_sum("로이터 단독) JP모건, 양자내성암호 도입") and not parse_sum("앤트로픽, 비트코인 연구 공개\n앤트로픽이") and not parse_sum("삼성 소식\n2026.12.22 | 연합뉴스")
        tr = "<tr><td class='a'>{} ({})</td><td><p class='new'></p>{}</td><td>{}\n</td><td>{}</td><td><a href='https://w4.kirs.or.kr/download/research/{}'><img onclick='add_hit({})'></a></td></tr>"
        K = kirs_rows("<tr><th>종목명</th></tr>" + tr.format("에스티팜", "237690", "수주성장과 증설효과", "박선영", "2026-12-23", "에스티팜(글세&라이징) Final.pdf", 2568) + tr.format("피스피스스튜디오", "0117P0", "개화를 기다리며", "서진경", "2026-12-18", "★261218.pdf", 2565))
        assert len(K) == 2 and K[0]["id"] == 2568 and K[0]["url"].endswith("%26%EB%9D%BC%EC%9D%B4%EC%A7%95%29%20Final.pdf") and K[1]["text"].startswith("[피스피스스튜디오]\n"), K
        p = parse_post(K[0])
        assert (p["co"], p["t"], p["who"], p["firm"]) == ("에스티팜", "수주성장과 증설효과", "박선영", "한국IR협의회"), p
        cj = {**cc, "names": {"에스티팜"}}  # 현인이 파일만 올린 같은 회사 PDF 는 한 줄로 · 한국투자증권의 같은 종목 리포트는 따로
        b = build_day([{**K[0], "pg": 27, "size": 3000000}, {"ch": "c/1", "id": 5, "dt": "2026-12-23 20:00", "text": "", "pdf": 1, "size": 3000000, "fn": "2026년_12월_23일_에스티팜.pdf"}, {**P(9, "[에스티팜 / 제약]\n제목: 기업 방문\n작성자: 위 (한국투자증권)", 12), "dt": "2026-12-23 09:00"}], "2026-12-23", cj)["groups"]
        z = [z for g in b for z in g["items"]]
        assert len(z) == 2 and (z := next(z for z in z if z["firm"] == "한국IR협의회"))["tags"] == ["인뎁스", "꼭 읽기", "IR협의회"] and z["u"].startswith("https://w4") and z["al"] == ["https://t.me/c/1/5"], b
        n = None
        assert own_pages([n, 1, 2, 3, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 1, 2]) == 3 and not own_pages([n, *range(2, 26)]) and not own_pages([n, *range(1, 13), 1, 2]) and not own_pages([n] * 14)
        assert (page_no(" \n1 \n \nLG생활건강"), page_no("본문\n2026 전망\n 12 "), page_no("12월 전망\n본문")) == (1, 12, n)
        b = build_day([{**P(21, "[LG생활건강 / 화장품]\n제목: 체질 개선\n작성자: 하희지 (현대차증권)", 16, 9), "own": 3}, P(22, "[글로벌텍스프리]\n제목: 물 들어올 때\n작성자: 조은애 (IBK투자증권)\n목표주가: 9,000원", 14)], "2026-12-22", cc)["groups"]
        z = {z.get("co"): (z["pg"], z.get("mix"), z.get("tags")) for g in b for z in g["items"]}
        assert z == {"LG생활건강": (3, 16, None), "글로벌텍스프리": (14, None, ["인뎁스"])} or z == {"글로벌텍스프리": (14, None, ["인뎁스"])}, z
        two = [{"ch": "c/1", "id": 1, "dt": "2026-12-21 10:14", "text": "", "pdf": 1, "size": 1279054, "fn": "2026년_12월_21일_반도체_장비.pdf", "pg": 17},
               {"ch": "DOC_POOL", "id": 2, "dt": "2026-12-21 12:40", "text": "[반도체/장비]\n제목: Micron FQ1: 실적은 상회\n작성자: 백길현 (유안타증권)", "pdf": 1, "size": 1279054, "fn": "a.pdf", "pg": 17}]
        b = build_day(two, "2026-12-21", {"my": {}, "kw": {}, "sig": {}, "names": set(), "hk": [], "ra": []})
        assert b["n"] == 1 and b["groups"][0]["items"][0]["firm"] == "유안타증권" and len(b["groups"][0]["items"][0]["al"]) == 1, b  # 같은 PDF 두 제목 → 한 줄
        assert rn("소중한추억.") == "소중한추억" and rn("언젠간 현인") == "언젠간현인"
        import io
        import pypdf
        w, b = pypdf.PdfWriter(), io.BytesIO()
        for _ in range(12):
            w.add_blank_page(100, 100)
        w.write(b)
        assert pdf_pages(b.getvalue()) == {"pg": 12, "pub": "", "en": 0, "own": 0} and pdf_pages(b"not a pdf") == {}
        for t, d in {"산업분석 2026.11.30 www": "2026-11-30", "(12/21) 2026. 12. 21 \n 26.12.18 종가": "2026-12-21", "2026년 12월 9일": "2026-12-09", "22 December 2026": "2026-12-22", "Dec 9, 2026 / 2027.3.1 예정": "2026-12-09",
                     "2026. 12. 2 2": "", "2026. 12. 25 (월)": "2026-12-25", "배당 2027.1.20": "", "PER 26.4 24.3 2026F": "", "1300-691": ""}.items():
            assert pub_date(t, "2026-12-22 12:31") == d, (t, pub_date(t, "2026-12-22 12:31"))
        o = {**P(31, "[코스맥스 / 화장품]\n제목: 로레알이\n작성자: 김다혜 (대신증권)", 88), "pub": "2026-11-30"}
        cm = {**cc, "my": {"코스맥스": ("192820", "관심"), "현대모비스": ("012330", "관심")}, "kw": {"자동차": ["현대모비스"]}, "ra": []}
        g = {g["g"]: [(z["co"], z["pub"], z.get("tags")) for z in g["items"]] for g in build_day([o], "2026-12-22", cm)["groups"]}
        assert g == {"관심": [("코스맥스", "2026-11-30", None)]}, g
        import zipfile
        zb = io.BytesIO()
        with zipfile.ZipFile(zb, "w") as zf:
            zf.writestr("20261222/[LG생활건강] 아쉬운 실적과 사라진 모멘텀.pdf", b"%PDF")
            zf.writestr("20261222/메모.txt", b"x")
        assert zip_pdfs(zb.getvalue()) == [("[LG생활건강] 아쉬운 실적과 사라진 모멘텀.pdf", b"%PDF")]
        assert firm_of("작성자 SMIC 3팀 팀장 자료: 키움증권") == SMIC and firm_of("노우호 wooho.rho@meritz.co.kr 유가증권") == "메리츠증권" and firm_of("이현욱 6915 IBKS RESEARCH") == "IBK투자증권" and firm_of("중국 SMIC 파운드리") == ""
        assert pub_date("2025.06.11 기준 2026년 12월 21일", "2026-12-21") == "2026-12-21" and pub_date("기준일 2025.06.11", "2026-12-21") == ""
        W2 = [{"ch": "c/9", "lab": "내 채널 (리폿)", "id": 1, "dt": "2026-12-22 13:34", "text": "📌오늘의 리포트들\n[화학] 소외의 끝에서"}, {"ch": "c/9", "id": 1000, "mid": 1, "dt": "2026-12-22 13:34", "text": "", "pdf": 1, "size": 9, "fn": "[화학] 소외의 끝에서.pdf", "pg": 61}]
        assert [(x.get("pg"), x.get("ln")) for x in lists(W2)] == [(61, 1)]
        assert firm_of("유가증권 IBK투자증권 자료: IBK투자증권 KB증권") == "IBK투자증권" and firm_of("유가증권(DR, CB)") == ""
        c = {"ch": "c/9", "lab": "내 채널 (리폿)"}
        W = [{**c, "id": 53, "dt": "2026-12-22 13:34", "text": "📌오늘의 리포트들\n\n20261222\n\n[LG생활건강] 아쉬운 실적과 사라진 모멘텀\n[코미코] 전환사채 발행, 희석보다 캐파 확대에 주목\n\n💎산업리포트\n[투자전략] CES 2027 PREVIEW - 라스베이거스에 출근한 AI\n"},
             {**c, "id": 53000, "mid": 53, "dt": "2026-12-22 13:34", "text": "", "pdf": 1, "size": 4890000, "fn": "[LG생활건강] 아쉬운 실적과 사라진 모멘텀.pdf", "pg": 7, "pub": "2026-12-22", "en": 0, "fm": "교보증권"}]
        b = build_day(lists(W), "2026-12-22", cc)["groups"]
        z = {z.get("co") or z["ind"]: (z["t"][:6], z.get("firm"), z.get("pg"), z.get("pdf"), z.get("zip"), z["ln"]) for g in b for z in g["items"]}
        assert z == {"LG생활건강": ("아쉬운 실적", "교보증권", 7, 1, 1, 1), "코미코": ("전환사채 발", None, None, None, 1, 1), "투자전략": ("CES 20", None, None, None, 1, 1)}, z
        assert seen_pdf(W)["zip", "c/9", 53][0]["pg"] == 7
        E = lambda i, t, d, **k: {**P(i, t, 14, i / 9), "dt": d, "pub": d[:10], **k}  # noqa: E731
        ctx0, globals()["ctx"] = ctx, lambda: cm
        J = build([E(41, "[현대모비스 / 자동차]\n제목: 램프 사업 매각\n작성자: 임은영 (삼성증권)", "2026-12-21 16:13"), E(42, "[현대모비스 / 자동차부품]\n제목: Lamp divestment to boost\n작성자: Esther Yim (삼성증권)", "2026-12-22 16:11", en=1),
                   E(43, "[자동차 / 산업분석]\n제목: 아틀라스, 동작에서 공정으로\n작성자: 임은영 (삼성증권)", "2026-12-18 16:12"), E(44, "[자동차 및 부품 / 로보틱스]\n제목: Atlas: From movement to process\n작성자: Esther Yim (삼성증권)", "2026-12-21 16:09", en=1),
                   E(45, "[자동차 / 산업분석]\n제목: 2027 outlook focus\n작성자: Kim (한화투자증권)", "2026-12-22 16:09", en=1)])
        globals()["ctx"] = ctx0
        z = {z["u"][-2:]: (z.get("en"), z.get("tags"), [a[-2:] for a in z["al"]]) for b in J["days"] for g in b["groups"] for z in g["items"]}
        assert z == {"41": (None, ["인뎁스"], ["42"]), "43": (None, ["인뎁스"], ["44"]), "45": (1, None, [])}, z
        print("ok")
    else:
        main()
