"""📚 오늘 리포트 한눈에 — 리포트 채널 + 텔레그램 '리폿 현모' 폴더 채널의 최근 글을 모아 같은 리포트는 하나로 (사용자 12/15).
"DOC_POOL·리포트 갤러리·영타이거·에테르·한경 에픽 + 리폿 현모 폴더를 크로스체크해서 중복은 빼고, 내 종목 + 그 외 꼭 읽을 것, 인뎁스·이닛 산업 리포트는 강조"
~/.tg-secrets 연결은 그 자리에서 읽기만 (tools/tg_api_reports.py 와 같은 허락 — 값을 찍거나 옮기지 않음).
'리폿 현모'·'인뎁스 리폿' (사용자 개인 채널) 은 방 이름이 정확히 같은 것만 열고, 다른 방 이름은 찍지 않음. 파일(PDF)은 안 받음 — 이름·크기만 봄.
결과: transcripts/rep_day_raw.json (글 본문 · git 에 안 올라감) → site/data/rep_day.json (제목·증권사·링크·분류만)
사용: .venv\\Scripts\\python.exe tools\\tg_day_reports.py [--hours 40] [--push]   ·   --test"""
import asyncio
import json
import re
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "collector"))
sys.path.insert(0, str(ROOT / "tools"))
from common import DATA, load_yaml, now_kst, write_json  # noqa: E402
from tg_api_reports import SECRETS, head, hit  # noqa: E402

CHANNELS = ["DOC_POOL", "report_figure_by_offset", "YoungTiger_stock", "aethersemiconductor", "ked_epic_ai"]  # 사용자 12/15 가 적어 준 5곳
ROOMS = ("리폿 현모", "인뎁스 리폿")  # 사용자 개인 채널 (주소 없음) — '소중한추억.' 은 DOC_POOL 이라 이미 위에
RAW = ROOT / "transcripts" / "rep_day_raw.json"
KST = timezone(timedelta(hours=9))


async def fetch(cut):
    from telethon import TelegramClient
    cfg = json.loads((SECRETS / "telegram.json").read_text(encoding="utf-8"))
    out = []
    async with TelegramClient(str(SECRETS / "session"), cfg["api_id"], cfg["api_hash"]) as client:
        srcs = [(c, c) for c in CHANNELS]
        async for d in client.iter_dialogs():  # 이름이 정확히 같은 방만 (다른 방 이름은 찍지 않음)
            if (d.name or "").strip() in ROOMS:
                srcs.append((d.entity, f"c/{d.entity.id}"))
        for ent, key in srcs:
            n = 0
            try:
                title = getattr(await client.get_entity(ent), "title", key) if isinstance(ent, str) else getattr(ent, "title", key)
                async for m in client.iter_messages(ent, limit=3000):
                    if m.date < cut:
                        break
                    if not (m.message or m.file):
                        continue
                    pdf = bool(m.file and (m.file.mime_type or "").endswith("pdf"))
                    out.append({"ch": key, "chn": title, "id": m.id, "dt": m.date.astimezone(KST).strftime("%Y-%m-%d %H:%M"), "text": m.message or "",
                                **({"pdf": 1, "size": m.file.size, "fn": m.file.name or ""} if pdf else {})})
                    n += 1
            except Exception as e:  # noqa: BLE001 - 한 채널이 안 돼도 나머지는
                print(f"  {key}: 실패 {type(e).__name__}")
            print(f"  {key}: 글 {n}개")
    return out


fk = lambda f: re.sub(r"\s", "", (f or "").replace("한투", "한국"))[:2].upper()  # noqa: E731 - 증권사 앞 두 글자 (rep_digest.fk · app.js fKey 와 같음)
nk = lambda t: re.sub(r"[^0-9A-Za-z가-힣]", "", t or "")[:24]  # noqa: E731 - 같은 리포트 찾기용 제목 열쇠
INIT = re.compile(r"신규|개시|이닛|Initiat|커버리지\s*시작", re.I)
DEEP = re.compile(r"인뎁스|심층|Deep\s*Dive|In-?depth|Outlook|백서|대해부|총정리|톺아보기|밸류체인|(?:20)?\d{2}년\s*[가-힣A-Za-z·]{0,12}\s*(?:섹터|업종|산업)?\s*(?:전망|투자전략)", re.I)
NOT_REP = re.compile(r"Weekly|위클리|Daily|데일리|모닝|Morning|주간|월간|Monthly|시황|ETF Issue|Brief|Theme Rotation|일간|Monitor|코멘트|at a glance|Letter|레터", re.I)
MACRO = re.compile(r"채권|환율|원/달러|달러/원|FX|크레딧|금리|시황|글로벌 주식|포트폴리오|자산배분|매크로|경제|KOSPI|코스피|퀀트|산타|증시")  # 시장 전체 = 심리매크로 세션 몫


def parse_post(x):
    """채널 글 → {co, ind, t, firm, who, tp, rating} (모르면 빈 칸). DOC_POOL '[회사 / 업종]\n제목:\n작성자: 이름 (증권사)' · 리폿 현모 '[증권사 이름]\n[회사/의견/목표가]\n★ 제목' · 에픽 '[✨ 리서치 요약]'."""
    s, r = x["text"], {}
    m = re.match(r"\[([^\]/]+?)\s*/\s*([^\]]+)\]", s)
    if m and re.search(r"^제목:", s, re.M):
        r.update(head(s))
        a, b = m.group(1).strip(), m.group(2).strip()
        r.update({"ind": a} if b.endswith("산업분석") else {"ind": b} if a == "산업분석" else {"co": a, "ind": b})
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
    elif x["ch"].startswith("c/"):  # 리폿 현모: 첫 줄 [증권사 업종 이름] — 증권사·회사·제목만
        L = [y.strip() for y in s.split("\n") if y.strip()]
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
        if b and not r.get("co"):
            r["ind"] = b.group(1)
        if t:
            r["t"] = t
    tp = re.search(r"목표주가:\s*([\d,]+)", s)
    if tp and not r.get("tp"):
        r["tp"] = int(tp.group(1).replace(",", ""))
    return r


def build(raw, day=None):
    """글 모음 → 같은 리포트 하나로 (증권사 앞 두 글자 + 제목) → 보유·보유 산업·관심·관심 산업·공동·그 외(인뎁스·이닛만)."""
    sy = load_yaml("stocks.yaml")
    my = {}  # 이름 → (코드, 묶음)
    for g, k in (("보유", "holdings"), ("관심", "watchlist"), ("공동", "joint")):
        for h in sy.get(k) or []:
            if (h.get("market") or "KR").upper() == "KR" and h["name"] not in my:
                my[h["name"]] = (str(h["code"]), g)
    day = day or max(x["dt"][:10] for x in raw)
    reps, chs = {}, {}
    for x in sorted(raw, key=lambda x: x["dt"]):
        if x["dt"][:10] != day:
            continue
        r = parse_post(x)
        if not r.get("t") or not r.get("firm"):
            continue
        key = fk(r["firm"]) + "|" + nk(r["t"])
        key = next((k for k in reps if k.split("|")[0] == fk(r["firm"]) and min(len(k), len(key)) >= 8 and (k.startswith(key) or key.startswith(k))), key)  # '같고도 다른 길' = '같고도 다른 길 (27년 …)'
        y = reps.setdefault(key, {**r, "d": x["dt"], "u": f"https://t.me/{x['ch']}/{x['id']}", "srcs": [], "mb": 0, "fn": ""})
        for k, v in r.items():
            y.setdefault(k, v)
        lab = "내 채널 (리폿)" if x["ch"].startswith("c/") else x["ch"]  # 공개 채널은 주소 이름 (DOC_POOL 방 이름 = '소중한추억.')
        if lab not in y["srcs"]:
            y["srcs"].append(lab)
        if x.get("size"):
            y["mb"] = max(y["mb"], round(x["size"] / 1e6, 1))
        if x.get("pdf") and (not y.get("pdf") or ("t.me/c/" in y["u"] and not x["ch"].startswith("c/"))):  # 링크 = PDF 가 붙은 글 (사용자 12/15 "보거나 내려받게") · 공개 채널 먼저
            y["u"], y["pdf"] = f"https://t.me/{x['ch']}/{x['id']}", 1
        y["fn"] = y["fn"] or x.get("fn", "")
        y.setdefault("body", x["text"])
        chs[lab] = chs.get(lab, 0) + 1
    try:  # 한경 컨센서스 목록 (우리 종목) 도 크로스체크 — 이미 있는 리포트는 출처만 붙임
        for st in json.loads((DATA / "reports.json").read_text(encoding="utf-8")).get("stocks") or []:
            for r in st.get("list") or []:
                if r.get("d") != day or not r.get("t"):
                    continue
                y = next((v for v in reps.values() if v.get("co") == st.get("name") and fk(v.get("firm")) == fk(r.get("firm"))), None)
                if y:
                    y["srcs"].append("한경") if "한경" not in y["srcs"] else None
                    y.setdefault("tp", r.get("tp"))
                else:
                    reps[fk(r.get("firm")) + "|" + nk(r["t"])] = {"co": st.get("name"), "t": re.sub(r"^[^(]*\(\w{6}\)\s*", "", r["t"]), "firm": r.get("firm", ""), "tp": int(r["tp"]) if r.get("tp") else None, "tp_prev": int(r["tp_prev"]) if r.get("tp_prev") else None,
                                                                    "rating": r.get("rating", ""), "d": day, "u": r.get("u", ""), "pdf": 1 if "downpdf" in (r.get("u") or "") else 0, "srcs": ["한경"], "mb": 0, "fn": ""}
                chs["한경"] = chs.get("한경", 0) + 1
    except (OSError, ValueError):
        pass
    G = {g: [] for g in ("보유", "보유 산업", "관심", "관심 산업", "공동", "공동 산업", "그 외")}
    for y in reps.values():
        tags = []
        blob = " ".join([y.get("t", ""), y.get("rating", ""), y.get("fn", "")])
        if INIT.search(blob):
            tags.append("이닛")
        if DEEP.search(y.get("t", "") + " " + y.get("fn", "")) or y["mb"] >= 3:
            tags.append("인뎁스")
        co = y.get("co")
        if NOT_REP.search(y.get("t", "")) and "인뎁스" not in y.get("fn", ""):
            continue  # 주간·일간 모음은 리포트로 안 셈
        if (co and fk(co) == fk(y["firm"])) or MACRO.search(" ".join([co or "", y.get("ind") or "", y.get("t", "")]))  and not (co in my):
            continue  # 쓴 곳 = 그 회사 자신 (키움증권 자기 리서치) · 시장 전체 글
        mine = my.get(co) if co else None
        rel = [n for n in my if n != co and fk(n) != fk(y["firm"]) and re.search(rf"{re.escape(n)}(?:그룹|[의가는은와과를을도에])?(?![가-힣A-Za-z])", y.get("body", "")[:1500])]
        if mine:
            g = mine[1]
        elif not co and rel:  # 산업 리포트에 내 종목이 나옴
            g = min((my[n][1] for n in rel), key=["보유", "관심", "공동"].index) + " 산업"
        elif tags:
            g = "그 외"
        else:
            continue
        G[g].append({k: y[k] for k in ("d", "co", "ind", "t", "firm", "who", "tp", "tp_prev", "rating", "u", "pdf", "srcs", "mb") if y.get(k)}
                    | ({"code": mine[0]} if mine else {}) | ({"tags": tags} if tags else {}) | ({"my": rel[:6]} if rel else {}))
    for L in G.values():
        L.sort(key=lambda z: (-len(z.get("tags", [])), z["d"]), reverse=False)
    return {"updated_at": now_kst().strftime("%Y-%m-%d %H:%M"), "day": day, "chs": chs, "n": len(reps),
            "groups": [{"g": g, "items": L} for g, L in G.items() if L]}


def main():
    a = sys.argv[1:]
    if "--build" in a:  # 받아 둔 글로 다시 묶기만
        J = build(json.loads(RAW.read_text(encoding="utf-8")))
        write_json(DATA / "rep_day.json", J)
        print(f"■ {J['day']} 리포트 {J['n']}개 (중복 뺀 수) · " + " · ".join(f"{x['g']} {len(x['items'])}" for x in J["groups"]))
        return
    hours = int(a[a.index("--hours") + 1]) if "--hours" in a else 40
    for i in range(3):  # 같은 연결을 다른 프로그램이 쓰는 중이면 잠깐 뒤 다시
        try:
            raw = asyncio.run(fetch(datetime.now(timezone.utc) - timedelta(hours=hours)))
            break
        except Exception as e:  # noqa: BLE001
            if "locked" not in str(e) or i == 2:
                raise
            import time
            time.sleep(60)
    RAW.parent.mkdir(parents=True, exist_ok=True)
    RAW.write_text(json.dumps(raw, ensure_ascii=False), encoding="utf-8")
    print(f"■ 글 {len(raw)}개 → {RAW.name}")
    J = build(raw)
    write_json(DATA / "rep_day.json", J)
    print(f"■ {J['day']} 리포트 {J['n']}개 (중복 뺀 수) · " + " · ".join(f"{x['g']} {len(x['items'])}" for x in J["groups"]))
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
        print("ok")
    else:
        main()
