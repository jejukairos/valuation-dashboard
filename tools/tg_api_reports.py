"""📨 텔레그램 API 로만 읽히는 리포트 채널 (공개 미리보기가 꺼진 곳) — 이 컴퓨터에서만 (Windows 작업 스케줄러 07:45·17:45).
사용자 허락(2026-11-01): ~/.tg-secrets 의 기존 연결(telegram.json api_id·api_hash + session.session)을 그 자리에서 읽기만 함 —
값을 화면에 찍거나 파일 밖으로 옮기지 않음. 결과 = site/data/tg_api.json (서버의 tg_reports.json 과 화면에서 합침).
채널마다 최근 7개월 글을 받아 보유·관심·공동 종목 이름·코드가 나온 글만 (collector/tg_reports.parse 와 같은 칸).
사용: .venv\\Scripts\\python.exe tools\\tg_api_reports.py [--push]"""
import asyncio
import json
import re
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "collector"))
from common import DATA, load_yaml, now_kst, write_json  # noqa: E402
from rep_lib import firm as fnm  # noqa: E402
from tg_reports import DAYS, about, parse  # noqa: E402

SECRETS = Path.home() / ".tg-secrets"
CHANNELS = {"YoungTiger_stock": "KR", "DOC_POOL": "KR", "aethersemiresearch": "ALL"}  # 사용자 '리포트자료모음' 중 미리보기가 꺼진 3곳 · 에테르 반도체는 한국 종목 해외 리포트도 (사용자 11/3)
TXT = ROOT / "transcripts" / "reports"
MAX_MSGS = 20000 # 채널당 최대 (7개월이 먼저 끝나면 거기서 멈춤)


def hit(text, names, us):
    """종목 이름·코드가 글에 있나 — '두산'이 '두산에너빌리티'에 걸리지 않게 이름 뒤에 글자가 바로 붙으면 뺌, 미국 티커는 단어로."""
    for n in names:
        if re.fullmatch(r"[A-Z]{1,5}", n):
            if re.search(rf"(?<![A-Za-z]){n}(?![A-Za-z])", text):  # $NVDA 같은 캐시태그도
                return True
        elif re.search(rf"{re.escape(n)}(?![가-힣A-Za-z])", text):
            return True
    return False


def head(text):
    """DOC_POOL 글 머리의 '제목: …' · '작성자: 이름 (증권사)' → 진짜 리포트 제목·쓴 사람 (사용자 11/28: 제목과 누가 썼는지 꼭)."""
    t, w = re.search(r"^제목:\s*(.+)$", text, re.M), re.search(r"^작성자:\s*([^(\n]*)(?:\(([^)\n]+)\))?", text, re.M)
    r = re.search(r"^투자의견:\s*(\S.*)$", text, re.M)
    return {**({"t": t.group(1).strip()} if t else {}), **({"who": w.group(1).strip()} if w and w.group(1).strip() else {}),
            **({"firm": w.group(2).strip()} if w and w.group(2) else {}), **({"rating": r.group(1).strip()} if r else {})}  # 증권사 = 작성자 괄호 (목표가 없는 리포트는 parse 가 증권사를 못 읽어 줄에서 빠졌음)


def own_rep(p, text, own):
    """'제목:·작성자:' 글 → 첫 줄 '[종목 / 업종]' 이 우리 종목이면 제목·쓴 사람을 읽고, 아니면 증권사를 뺌 = 그 종목 리포트로 안 셈
    (12/23 '[하나증권 / 산업분석] 배당락 전후 실전 전략' 이 현대차·기아 리포트로 새 소식에 떴음)."""
    if own:
        p.update(head(text))
    elif re.search(r"^제목:", text, re.M):
        p.pop("firm", None), p.pop("who", None)
    return {**p, "firm": fnm(p["firm"])} if p.get("firm") else p  # 'DAOL투자증권'·'eugenefn.com' → 우리말 이름 (같은 리포트가 두 줄로 떴음)


async def fetch(cut):
    from telethon import TelegramClient
    cfg = json.loads((SECRETS / "telegram.json").read_text(encoding="utf-8"))
    out = {}
    async with TelegramClient(str(SECRETS / "session"), cfg["api_id"], cfg["api_hash"]) as client:
        for ch in CHANNELS:
            msgs = []
            try:
                async for m in client.iter_messages(ch, limit=MAX_MSGS):
                    if m.date < cut:
                        break
                    if m.message:  # pdf = 글에 PDF 파일이 붙어 있음 (DOC_POOL: 요약 + 리포트 PDF → 링크 누르면 텔레그램에서 받음)
                        msgs.append((m.id, m.date, m.message, bool(m.file and (m.file.mime_type or "").endswith("pdf"))))
            except Exception as e:  # noqa: BLE001 - 한 채널이 안 돼도 나머지는
                print(f"  {ch}: 실패 {type(e).__name__}")
            out[ch] = msgs
            print(f"  {ch}: 글 {len(msgs)}개")
    return out


SCHED_CH = ("일정", "현모")  # 사용자 12/3 "텔레그램에서는 '일정 현모' 채널 읽고" — 주소를 몰라 방 이름으로 찾음 (다른 방 이름은 보지도 찍지도 않음)


async def sched(days):
    """⏰ '일정 현모' 방의 최근 글 → transcripts/sched_tg.txt (git 에 안 올라감) — 매주 일정 점검(catalyst_week.ps1 0번 묶음)이 읽어 timeline.yaml 로. 그림 파일은 안 받음 (글만)."""
    from telethon import TelegramClient
    cfg = json.loads((SECRETS / "telegram.json").read_text(encoding="utf-8"))
    cut, out, pics, rooms = datetime.now(timezone.utc) - timedelta(days=days), [], 0, 0
    async with TelegramClient(str(SECRETS / "session"), cfg["api_id"], cfg["api_hash"]) as client:
        async for d in client.iter_dialogs():
            if not all(w in (d.name or "") for w in SCHED_CH):
                continue
            rooms += 1
            un = getattr(d.entity, "username", None)
            async for m in client.iter_messages(d.entity, limit=3000):
                if m.date < cut:
                    break
                if not m.message:
                    pics += 1
                    continue
                kst = m.date.astimezone(timezone(timedelta(hours=9)))
                out.append(f"## {kst:%Y-%m-%d %H:%M} · {d.name}" + (f" · https://t.me/{un}/{m.id}" if un else "") + f"\n{m.message}\n")
    f = ROOT / "transcripts" / "sched_tg.txt"
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text(f"# 텔레그램 '일정 현모' 최근 {days}일 글 {len(out)}개 (최신이 위) · 받은 때 {now_kst():%Y-%m-%d %H:%M}\n\n" + "\n".join(out), encoding="utf-8")
    print(f"■ 일정 현모: 방 {rooms}개 · 글 {len(out)}개 · 글 없는 그림·파일 {pics}개 (안 받음)")


def main():
    cut = datetime.now(timezone.utc) - timedelta(days=DAYS)
    for i in range(3):  # 다른 프로그램(telegram-stock-review)이 같은 연결을 쓰는 중이면 'database is locked' → 잠깐 뒤 다시
        try:
            raw = asyncio.run(fetch(cut))
            break
        except Exception as e:  # noqa: BLE001
            if "locked" not in str(e) or i == 2:
                raise
            import time
            time.sleep(60)
    sy = load_yaml("stocks.yaml")
    stocks, seen, txt_cut = {}, set(), datetime.now(timezone.utc) - timedelta(days=4)
    for h in [x for k in ("holdings", "watchlist", "joint") for x in (sy.get(k) or [])]:
        code = str(h["code"])
        if h.get("data_code") or code in seen:
            continue
        seen.add(code)
        us = h.get("market", "KR").upper() == "US"
        names = [h["name"]] + ([code] if len(code) > 1 else []) + (["구글", "GOOGL"] if code == "GOOG" else [])
        posts = []
        for ch, mk in CHANNELS.items():
            if mk != "ALL" and (mk == "US") != us:
                continue
            for mid, dt, text, pdf in raw.get(ch, []):
                if hit(text, names, us) and about(text, names):
                    kst = dt.astimezone(timezone(timedelta(hours=9)))
                    p = {"d": kst.strftime("%Y-%m-%d"), "hm": kst.strftime("%H:%M"), "ch": ch,
                         "u": f"https://t.me/{ch}/{mid}", **({"pdf": True} if pdf else {}), **parse(text, names)}
                    p = own_rep(p, text, hit(text.split("\n", 1)[0], names, us)) if pdf else p  # 남의 리포트(엠로) 본문에 이름만 나온 글은 우리 종목 리포트가 아님
                    posts.append(p)
                    # 증권사 리포트 글(요약 + PDF)은 글 본문을 한 장 요약 재료로 남김 (사용자 11/28 "근거가 '아직 요약 전'이 말이 돼?") — transcripts/ 는 git 에 안 올라감, rep_digest.py todo 가 집어 감
                    f = TXT / f"tg_{ch}_{mid}.txt"
                    if pdf and p.get("firm") and dt >= txt_cut and not f.exists():
                        TXT.mkdir(parents=True, exist_ok=True)
                        f.write_text(f"# {h['name']} ({code}) · {p['d']} {p['hm']} · {p['firm']} · 텔레그램 {ch} (요약 글 + 원문 PDF)\n# 제목: {p.get('t', '')}\n"
                                     f"# 목표가 {p.get('tp')} · 직전 {p.get('tp_prev')} · 방향 {p.get('dir', '')}\n# 원문: {p['u']}\n\n{text}", encoding="utf-8")
        if posts:
            stocks[code] = sorted(posts, key=lambda p: p["d"], reverse=True)[:30]
    write_json(DATA / "tg_api.json", {"updated_at": now_kst().strftime("%Y-%m-%d %H:%M"), "channels": list(CHANNELS),
                                      "msgs": {ch: len(v) for ch, v in raw.items()}, "stocks": stocks})
    print(f"■ 텔레그램 API 채널: 종목 {len(stocks)}개 · 글 {sum(len(v) for v in stocks.values())}개")
    if "--push" in sys.argv:  # 이 파일만 올림 (다른 작업과 겹치면 다시 얹어서)
        git = lambda *a: subprocess.run(["git", *a], cwd=ROOT, capture_output=True, text=True)  # noqa: E731
        git("add", "site/data/tg_api.json")
        if git("diff", "--cached", "--quiet").returncode:
            git("commit", "-m", f"텔레그램 API 채널 {now_kst():%Y-%m-%d %H:%M}")
            for _ in range(3):
                git("pull", "--rebase", "--autostash", "-q", "origin", "main")
                if git("push", "-q", "origin", "main").returncode == 0:
                    print("  올림")
                    break


if __name__ == "__main__":
    if sys.argv[1:] == ["--test"]:
        assert hit("9. 두산(000150) 목표가 상향", ["두산", "000150"], False) and not hit("두산에너빌리티 수주", ["두산"], False)
        assert hit("NVDA beats, $MU next", ["엔비디아", "NVDA"], True) and not hit("NVDAX fund", ["NVDA"], True)
        assert head("[에이피알 / 화장품]\n제목: 중요한 시기\n작성자: 한유정 (한화투자증권)\n") == {"t": "중요한 시기", "who": "한유정", "firm": "한화투자증권"} and head("작성자: 리서치센터\n투자의견: NR") == {"who": "리서치센터", "rating": "NR"} and head("그냥 글") == {}
        assert own_rep({"firm": "하나증권", "who": "산업분석", "t": "x"}, "[하나증권 / 산업분석]\n제목: 배당락\n현대차", False) == {"t": "x"} and own_rep({"firm": "iM증권"}, "현대차 목표가", False) == {"firm": "iM증권"}
        print("ok")
    elif sys.argv[1:2] == ["--sched"]:  # --sched [며칠]
        asyncio.run(sched(int(sys.argv[2]) if len(sys.argv) > 2 else 9))
    else:
        main()
