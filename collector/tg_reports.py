"""📨 텔레그램 리포트 채널 (사용자 '리포트자료모음' 폴더): 보유·관심·공동 종목 이름·코드로 공개 미리보기(t.me/s/…)를 검색해
오늘 기준 7개월 안의 글 → site/data/tg_reports.json (tg.yml: 매일 07:30·17:30 + 일~목 19:30~01:30 매시간, 본 갱신과 따로).
한국 종목 = KR 채널, 미국 종목 = US 채널. 원문은 링크로만 — 제목·종목이 나온 줄·숫자(목표주가, 12M Fwd 영업이익 추정치 1주 변화)만 저장.
미리보기가 꺼진 채널(OFF)은 텔레그램 API 가 있어야 읽혀서 아직 빠짐."""
import re
import sys
from html import unescape

import pandas as pd

from common import DATA, HTTP, load_yaml, now_kst, read_json, write_json
from street import _text

AICA = "aicorporateanalysisdeepdive"  # 기사 요약(원문 링크) + '종목 3Q26 증권사 리포트 종합'(몇 곳·목표가 상향/유지/하향) — 사용자 2026-11-03 크로스체크용
# 에테르 반도체 새 채널 (사용자 2026-11-06: 옛 aethersemiresearch 에서 하나씩 옮김 — 미국 리포트·외국계 증권사의 한국 종목 리포트가 많음)
# 공개 미리보기가 열려 있음 · 시황·데스크 코멘트도 많아 제목(첫 두 줄)에 종목이 있을 때만
AETHER = "aethersemiconductor"
LUPIN = "bornlupin"  # 루팡 — 해외 증권사 리포트·목표가 요약 + 뉴스 (사용자 12/5 "미국 종목에도 — 목표가랑 리포트 요약해서 올려") · 미국은 뉴스가 섞여 제목(첫 두 줄)에 종목이 있을 때만
HANA = "HanaResearch"  # 하나증권 리서치 — 매경 베스트 1위 많음 (박종대 유통·김현수 2차전지 …), 글 머리말 '[하나증권 유통/화장품 박종대]' + 리포트 내려받기 링크 (사용자 12/15)
KR_CH = ["report_figure_by_offset", "ked_epic_ai", "maddingStock", AICA, "bumgore", LUPIN, AETHER, HANA]  # bumgore·본루팡 = 한국 종목 해외 증권사 리포트 요약 (사용자 2026-11-03)
INSIDER = "insidertracking"  # 미국 주식 인사이더 — '(티커) Q3 어닝콜 요약'·'실적 요약' (사용자 2026-11-03: 경쟁사 실적·콜은 여기 참고) · 뉴스도 많아 제목에 종목이 있을 때만
US_CH = ["Fundeasyearnings", "fundeasy_choi", INSIDER, AETHER, LUPIN]
# 🎙 경쟁사(미국) 새 실적 요약 알림: peer_calls 의 미국 경쟁사 → 그 회사 이름이 제목에 있고 '실적·어닝·콜' 글
# shortcut: 회사 이름 검색어를 손으로 적음 — 경쟁사를 새로 넣으면 여기에도 한 줄
PEER_Q = {"EL": "Lauder", "ELF": "e.l.f.", "MU": "마이크론", "LMT": "록히드", "RTX": "RTX"}
OFF = ["YoungTiger_stock", "DOC_POOL", "aethersemiresearch"]  # t.me/s 미리보기가 꺼져 있음 (2026-11-01 확인)
DAYS, PAGES = 214, 3  # 7개월 · 검색어마다 최대 3쪽(쪽당 약 20글)


def search(ch, q, cut):
    """채널에서 q 로 검색 → [{id, d, text}] (cut 보다 오래된 글이 나오면 그만, 최대 PAGES 쪽)."""
    out, before = [], None
    for _ in range(PAGES):
        html = HTTP.get(f"https://t.me/s/{ch}", params={"q": q, **({"before": before} if before else {})}, tries=2, timeout=20).text
        blocks = html.split('data-post="')[1:]
        if not blocks:
            break
        for b in blocks:
            pid, dt, t = b.split('"', 1)[0], re.search(r'datetime="([^"]+)"', b), _text(b)
            if t and dt:
                ts = pd.Timestamp(dt.group(1)).tz_convert("Asia/Seoul")
                src = re.search(r'href="(https?://(?!t\.me/)[^"/]+/[^"]+)"', b)  # 주소 뒤가 빈 링크('MT.NA' 티커가 자동 링크된 것)는 빼고  # 글에 붙은 원문(기사·리포트) 첫 링크
                out.append({"id": pid, "d": ts.strftime("%Y-%m-%d"), "hm": ts.strftime("%H:%M"), "text": t, **({"src": unescape(src.group(1))} if src else {})})
        oldest = min((x["d"] for x in out), default=cut)
        before = min(int(b.split('"', 1)[0].rsplit("/", 1)[-1]) for b in blocks)
        if oldest < cut or len(blocks) < 15:
            break
    return [x for x in out if x["d"] >= cut]


FIRM = r"([가-힣A-Za-z&]+(?:투자증권|증권|자산운용|리서치|Securities))"
# 해외 증권사(IB): 제목(첫 두 줄)에 이 이름 + 종목 이름이 있으면 그 증권사 리포트 요약 ('메모리 가격 골드만 … (삼성전자 CL…)')
IB = {"골드만삭스": "골드만삭스", "골드만": "골드만삭스", "제이피모건": "JP모건", "JP모건": "JP모건", "JPM": "JP모건", "모건스탠리": "모건스탠리",
      "모건 스탠리": "모건스탠리", "씨티": "씨티", "맥쿼리": "맥쿼리", "노무라": "노무라", "UBS": "UBS", "도이치": "도이치", "바클레이즈": "바클레이즈",
      "BofA": "BofA", "뱅크오브아메리카": "BofA", "메릴린치": "BofA", "CLSA": "CLSA", "HSBC": "HSBC", "번스타인": "번스타인", "제프리스": "제프리스",
      "다이와": "다이와", "미즈호": "미즈호", "BNP": "BNP파리바"}
IB_RE = "|".join(sorted(map(re.escape, IB), key=len, reverse=True))


def about(text, names):
    """종목 이름이 증권사(키움증권 등)면 다른 종목 리포트의 '글쓴 증권사'로도 나와서, 첫 줄(제목)에 있거나 종목 코드가 있을 때만 그 종목 글."""
    return not names[0].endswith("증권") or names[0] in text.strip().split("\n", 1)[0] or any(c in text for c in names[1:])


def aica_ok(text, names):
    """AICA 는 시황·정책 기사도 많아서, 제목이나 '관련 기업' 줄에 그 종목이 있을 때만 (관련 없는 글이 섞이지 않게)."""
    lines = [x.strip() for x in text.split("\n") if x.strip()]
    rel = next((lines[i + 1] for i, x in enumerate(lines[:-1]) if "관련 기업" in x), "")
    return any(n in (lines[0] if lines else "") or n in rel for n in names)


def parse(text, names):
    """글 → {t 제목, s 종목이 나온 줄, tp 목표주가, firm 증권사, dir 상향·하향·유지, est_w 12M Fwd 영업이익 1주 변화 %}."""
    lines = [x.replace("\xa0", " ").strip() for x in text.split("\n") if x.strip()]
    hd = re.match(r"\[[^\]]*?(하나증권)\s[^\]]*?\s([가-힣]{2,4}(?:/[가-힣]{2,4})*)\]", lines[0]) if len(lines) > 1 else None  # '[하나증권 유통/화장품 박종대]' 머리말 → 다음 줄이 제목
    if hd:
        co = re.match(r"\[([^,\]]+?)\s*리포트\s*,", text.strip())  # '[삼성에스디에스 리포트, 하나증권 … 이준호]' → 제목 앞에 회사
        lines = lines[1:]
        lines[0] = f"{co.group(1)}: {lines[0]}" if co else lines[0]
    title = lines[0][:140] if lines else ""
    i = next((k for k, x in enumerate(lines) if any(n in x for n in names)), None)
    out = {"t": title, "s": " ".join(lines[i:i + 2])[:160] if i is not None and i > 0 else ""}
    own = any(n in title for n in names)  # 제목에 그 종목이 있는 글 (리포트 요약) — 여러 종목 표는 그 줄만
    row = next((re.search(rf"{re.escape(n)}\s*\|\s*([\d,]{{5,}})\s*\|\s*{FIRM}", text) for n in names if re.search(rf"{re.escape(n)}\s*\|", text)), None)
    # '목표주가 540,000원 >> 435,000원' (ked_epic_ai 요약) 은 화살표 뒤가 새 목표가, 앞은 tp_prev
    tp = re.search(r"(?:목표\s*주?가|TP)\s*(?:\([^)]*\))?\s*[:：]?\s*([\d,]{5,})\s*원(?:\s*(?:>>|→|->|➡️?|▶)\s*([\d,]{5,})\s*원)?", text) if own else None
    if row:  # '[리서치] 목표주가 상향/하향 보고서' 표: 종목 | 목표가 | 증권사
        out.update(tp=float(row.group(1).replace(",", "")), firm=row.group(2))
    elif tp:
        out["tp"] = float((tp.group(2) or tp.group(1)).replace(",", ""))
        if tp.group(2):
            out["tp_prev"] = float(tp.group(1).replace(",", ""))
        f = next((m.group(1) for m in re.finditer(FIRM, text) if m.group(1) not in names), None)  # 종목이 증권사(키움증권)면 그 이름은 건너뜀
        if f:
            out["firm"] = f
    if own and "firm" not in out and (m := re.search(IB_RE, " ".join(lines[:2]))):
        out.update(firm=IB[m.group(0)], ib=True)
    if hd:
        out.setdefault("firm", hd.group(1))
        out["who"] = hd.group(2)
    if own and (d := re.search(r"목표\s*주?가\s*(상향|하향|유지)", title)):
        out["dir"] = d.group(1)
    if (r := revision(text, names)):
        out["rev"] = r
    if own and "리포트 종합" in title:  # AICA '삼성전기 3Q26 IR·증권사 리포트 종합 · 14개사 리포트 · 목표가는 상향 4·하향 2'
        seg = next((m.group(0) for m in re.finditer(r"목표가[^\n]{0,40}", text) if re.search(r"(상향|유지|하향)\s*\d", m.group(0))), "")
        g = lambda rx, s=text: (lambda m: int(m.group(1)) if m else None)(re.search(rx, s))  # noqa: E731
        out["sum"] = {"n": g(r"(\d+)\s*개사") or g(r"증권사\s*(\d+)\s*곳"), "up": g(r"상향\s*(\d+)", seg), "keep": g(r"유지\s*(\d+)", seg), "down": g(r"하향\s*(\d+)", seg)}
    if "추정치 변화" in title and "1주" in title:
        m = next((re.search(rf"\d+\.\s*{re.escape(n)}\s*([+-]\d+(?:\.\d+)?)%", text) for n in names if re.search(rf"\d+\.\s*{re.escape(n)}\s*[+-]", text)), None)
        if m:
            out["est_w"] = float(m.group(1))
    return out


NUM = r"([+-]\d+(?:\.\d+)?)%"


def revision(text, names):
    """maddingStock '주간 EPS 컨센서스 리비전' (매주 일요일 밤) → 그 종목 줄 {wk 기간, sec 칸(상향 TOP·하향 TOP·적자… ·참고), y1 올해 EPS %, y2 내년 EPS %, op 영업이익 %, px 주가 %}.
    TOP 8 · 적자 종목 · 참고(주가 미반영·저PER 상향·목표주가 상향)에 이름이 나올 때만 — '외 N종목'은 이름이 없어 못 씀."""
    if "EPS 컨센서스 리비전" not in text.strip().split("\n", 1)[0]:
        return None
    wk, sec = re.search(r"(\d{1,2}/\d{1,2})\s*→\s*(\d{1,2}/\d{1,2})", text), ""
    for s in (x.strip() for x in text.split("\n")):
        if s[:1] in ("▲", "▼", "▌"):
            sec = s.lstrip("▲▼▌ ").strip()
            continue
        n = next((n for n in names if re.match(rf"{re.escape(n)}(?![가-힣A-Za-z])", s) or (sec == "참고" and n in s)), None)
        if not n:
            continue
        out = {"wk": f"{wk[1]}→{wk[2]}" if wk else "", "sec": sec}
        if sec == "참고":  # '저PER 상향  HDC현대산업개발 3.0배 · 티앤엘 5.2배' → 그 종목 조각만
            out["note"] = f"{s.split('  ')[0]} {next((p for p in s.split(' · ') if n in p), s).split('  ')[-1]}"[:80]
            return out
        if (m := re.search(rf"{NUM}/{NUM}", s)):
            out.update(y1=float(m[1]), y2=float(m[2]))
        for k, w in (("op", "영익"), ("px", "주가")):
            if (m := re.search(rf"{w}\s*{NUM}", s)):
                out[k] = float(m[1])
        return out
    return None


REV_OP = 30  # 우리 기준 (사용자 11/28 "채널 글은 복잡하다 · 더 깐깐하게 · 영업이익으로"): 올해 영업이익 예상이 1주 새 ±30% 넘게 바뀐 곳만 (채널 글은 EPS ±3% 전부)


def rev_week(text):
    """'주간 EPS 컨센서스 리비전' 글 전체 (시장 800종목) → {wk, n 종목 수, up_n·dn_n 채널 기준 상향·하향 수, th, rows}.
    rows = 글에 이름이 나온 회사 (상향·하향 TOP 8 + 적자·저EPS 칸): {n, y1·y2 올해·내년 EPS %, op 올해 영업이익 %, px 주가 %, turn, e0→e1 EPS 원,
    k = 우리 기준에 걸린 것: U 영업이익 +REV_OP% 이상 · D -REV_OP% 이하 · R 적자전환 · B 흑자전환}. '외 N종목'은 이름이 없어 못 씀."""
    if "EPS 컨센서스 리비전" not in text.strip().split("\n", 1)[0]:
        return None
    wk, cnt, tot = re.search(r"(\d{1,2}/\d{1,2})\s*→\s*(\d{1,2}/\d{1,2})", text), re.search(r"상향\s*(\d+)\s*·\s*하향\s*(\d+)", text), re.search(r"([\d,]+)종목", text)
    rows, sec = [], ""
    for s in (x.strip() for x in text.split("\n")):
        if s[:1] in ("▲", "▼", "▌"):
            sec = s.lstrip("▲▼▌ ").strip()
            continue
        m = re.match(r"(.+?)\s+(?=[+-]\d|영익|흑자전환|적자전환)", s)  # 이름에 빈칸이 있는 회사도 (CJ ENM)
        if not m or not sec or sec == "참고" or s.startswith(("└", "외 ")):
            continue
        r, rest = {"n": m[1].strip()}, s[m.end():]
        if (e := re.match(rf"{NUM}(?:/{NUM})?", rest)):
            r.update(y1=float(e[1]), **({"y2": float(e[2])} if e[2] else {}))
        for k, w in (("op", "영익"), ("px", "주가")):
            if (v := re.search(rf"{w}\s*{NUM}", rest)):
                r[k] = float(v[1])
        if (t := re.search(r"(흑자전환|적자전환)\s*\(EPS\s*(-?[\d,]+)\s*→\s*(-?[\d,]+)원", rest)):
            r.update(turn=t[1], e0=int(t[2].replace(",", "")), e1=int(t[3].replace(",", "")), k="R" if t[1] == "적자전환" else "B")
        elif abs(r.get("op") or 0) >= REV_OP:
            r["k"] = "U" if r["op"] > 0 else "D"
        rows.append(r)
    secs = {k: [x.strip() for x in m[1].split("·") if x.strip()] for k, w in (("up_sec", "상향"), ("dn_sec", "하향")) if (m := re.search(rf"^\s*{w} 우세\s+(.+)$", text, re.M))}  # 11/30~ 글: 업종별 우세
    return {"wk": f"{wk[1]}→{wk[2]}" if wk else "", "n": int(tot[1].replace(",", "")) if tot else None,
            "up_n": int(cnt[1]) if cnt else None, "dn_n": int(cnt[2]) if cnt else None, "th": REV_OP, **secs, "rows": rows}


def big5(text):
    """🏦 '5% 대량보유 보고 · 자산운용사 동향' 주간 글 (maddingStock 월요일, 사용자 11/30 "국내·해외 운용사가 국내 종목을 담는 걸 우리도 추적") →
    {wk, all_n 전체 보고 수, n 운용사 보고 수, rows: [{s 국내/해외/참고, m 운용사, n 종목, a 보고 전 % (신규면 없음), b 보고 후 %, d 'M/D', x 꼬리 설명}]}.
    줄 모양: '🔴 미래에셋자산운용 (2건, 11/27) · 전부 매수' → '• 케이씨텍  4.82 → 5.1' · '그 외 1건씩' → '• 디에스자산운용 · 유니퀘스트  신규 5.04 (11/27)' · '외 3건' 은 이름이 없어 못 씀."""
    if "대량보유" not in text.strip().split("\n", 1)[0]:
        return None
    wk, cnt = re.search(r"(\d{4})\.(\d{1,2})\.(\d{1,2})\s*~\s*(\d{1,2})\.(\d{1,2})", text), re.search(r"전체\s*([\d,]+)건\s*중\s*운용사\s*(\d+)건", text)
    rows, side, mgr, md = [], "", None, None
    for s in (x.strip() for x in text.split("\n")):
        if s.startswith("▌"):
            side = "참고" if "참고" in s else "국내" if "국내" in s else "해외" if "해외" in s else ""  # '참고: 연기금·해외 IB' 에도 '해외'가 있어서 참고 먼저
            mgr = None
            continue
        if s.startswith("그 외"):
            mgr, md = None, None
            continue
        if (h := re.match(r"^[🔴🔵⚪🟢🟡]?\s*([^•].*?)\s*\((\d+)건([^)]*)\)", s)) and not s.startswith("•"):
            mgr, md = h[1].strip(), (re.search(r"(\d{1,2}/\d{1,2})", h[3]) or [None, None])[1]
            continue
        b = re.match(r"^•\s*(.+?)\s+(?:신규\s*([\d.]+)|([\d.]+)\s*→\s*([\d.]+))\s*(?:\(([^)]*)\))?\s*[▲▼]?\s*$", s)
        if not b or not side:
            continue
        who, nm = (b[1].split(" · ", 1) if mgr is None and " · " in b[1] else (mgr, b[1]))
        tail = b[5] or ""
        d = (re.search(r"(\d{1,2}/\d{1,2})", tail) or [None, md])[1]
        x = " · ".join(p.strip() for p in tail.split("·") if p.strip() and not re.fullmatch(r"\d{1,2}/\d{1,2}", p.strip()))
        rows.append({k: v for k, v in {"s": side, "m": (who or "").strip(), "n": nm.strip(), "a": float(b[3]) if b[3] else None,
                                       "b": float(b[2] or b[4]), "d": d, "x": x}.items() if v not in (None, "")})
    return {"wk": f"{int(wk[2])}/{int(wk[3])}~{int(wk[4])}/{int(wk[5])}" if wk else "", "all_n": int(cnt[1].replace(",", "")) if cnt else None,
            "n": int(cnt[2]) if cnt else None, "rows": rows}


def collect():
    sy = load_yaml("stocks.yaml")
    cut = (now_kst() - pd.Timedelta(days=DAYS)).strftime("%Y-%m-%d")
    out, fails, seen_codes = {}, [], set()
    for h in [x for k in ("holdings", "watchlist", "joint") for x in (sy.get(k) or [])]:
        code = str(h["code"])
        if h.get("data_code") or code in seen_codes:
            continue
        seen_codes.add(code)
        us = h.get("market", "KR").upper() == "US"
        names = [h["name"]] + ([code] if len(code) > 1 else []) + (["구글", "GOOGL"] if code == "GOOG" else [])  # 'O'(리얼티 인컴) 같은 한 글자 티커는 검색어로 안 씀
        posts = {}
        for ch in US_CH if us else KR_CH:
            for q in names:
                try:
                    ok = lambda x: about(x["text"], names) and (ch != AICA or aica_ok(x["text"], names)) and (ch != INSIDER or any(n in x["text"].split("\n", 1)[0] for n in names)) \
                        and ((ch != AETHER and not (us and ch == LUPIN)) or any(n in " ".join(x["text"].strip().split("\n")[:2]) for n in names))  # noqa: E731
                    for x in filter(ok, search(ch, q, cut)):
                        posts.setdefault(x["id"], {"d": x["d"], "hm": x["hm"], "ch": ch, "u": f"https://t.me/{x['id']}",
                                                   **({"src": x["src"]} if x.get("src") else {}), **parse(x["text"], names)})
                except Exception as e:  # noqa: BLE001 - 한 채널이 막혀도 나머지는 모은다
                    fails.append(f"{ch} {q}: {str(e)[:50]}")
        out[code] = sorted(posts.values(), key=lambda p: p["d"], reverse=True)[:30]
        print(f"  {h['name']}: {len(out[code])}개")
    peers, pcut = {}, (now_kst() - pd.Timedelta(days=45)).strftime("%Y-%m-%d")
    for code, q in PEER_Q.items():
        try:  # 회사 이름과 티커 둘 다로 검색 ('RTX(RTX) Q3 2026 어닝콜 요약' · 'The Estée Lauder Companies … 실적 요약')
            hits = {x["id"]: x for qq in (q, code) for x in search(INSIDER, qq, pcut) if peer_hit(x["text"], q) or peer_hit(x["text"], f"({code})")}
            peers[code] = sorted([{"d": x["d"], "t": x["text"].split("\n", 1)[0][:120], "u": f"https://t.me/{x['id']}"} for x in hits.values()], key=lambda p: p["d"], reverse=True)[:5]
        except Exception as e:  # noqa: BLE001
            fails.append(f"{INSIDER} {q}: {str(e)[:50]}")
    revw = []
    try:  # 📊 주간 이익 추정치 — 시장 전체 글이라 종목 검색과 따로 (월요일 아침 07:47 에 올라옴), 최근 5주
        hits = search("maddingStock", "EPS 컨센서스 리비전", (now_kst() - pd.Timedelta(days=40)).strftime("%Y-%m-%d"))
        revw = sorted(({"d": x["d"], "u": f"https://t.me/{x['id']}", **r} for x in hits if (r := rev_week(x["text"]))), key=lambda p: p["d"], reverse=True)[:5]
    except Exception as e:  # noqa: BLE001
        fails.append(f"maddingStock 주간 리비전: {str(e)[:50]}")
    prev = read_json(DATA / "tg_reports.json", {}) or {}
    hana = []
    try:  # 📮 하나증권 리서치 — 매경 베스트 1~3위가 쓴 새 리포트는 내 종목이 아니어도 (사용자 12/15 "링크·출처·내려받기 링크 꼭"), 30일
        top = {}
        for sec, L in ((load_yaml("best_analyst.yaml") or {}).get("sec") or {}).items():
            for r, nm, f in (str(e).split(" ")[:3] for e in L):
                if f == "하나" and int(r) <= 3 and int(r) < top.get(nm, (9,))[0]:
                    top[nm] = (int(r), sec)
        c30 = (now_kst() - pd.Timedelta(days=30)).strftime("%Y-%m-%d")
        for x in search(HANA, "", c30):
            p, head = parse(x["text"], ["\0"]), " ".join(x["text"].split("\n")[:2])
            if (nm := next((n for n in top if n in head), None)):  # 머리말 모양이 제각각 ('[Battery Weekly 이배속 - 하나증권 2차전지 김현수/김희제]') → 이름으로 찾음
                hana.append({"d": x["d"], "hm": x["hm"], "u": f"https://t.me/{x['id']}", **({"src": x["src"]} if x.get("src") else {}),
                             "t": p["t"] if not re.fullmatch(r"\[.*\]", p["t"]) else (x["text"].strip().split("\n") + [""])[1].strip()[:140] or p["t"], "who": nm, "r": top[nm][0], "s": top[nm][1]})
        hana = sorted({x["u"]: x for x in (prev.get("hana") or []) + hana if x["d"] >= c30}.values(), key=lambda x: (x["d"], x["hm"]), reverse=True)[:40]
    except Exception as e:  # noqa: BLE001
        fails.append(f"{HANA} 베스트: {str(e)[:50]}")
    wk5 = lambda old, new: sorted({x["wk"]: x for x in old + new}.values(), key=lambda p: p["d"], reverse=True)[:5]  # noqa: E731 — 지난 주들과 합침 (검색에 안 걸린 주·사용자가 준 글을 손으로 넣은 주도 남게, 같은 주는 새것)
    revw = wk5(prev.get("revw") or [], revw)
    revw = wk5(revw, (read_json(DATA / "rev_week.json", {}) or {}).get("weeks") or [])  # 12/7 부터 채널 글이 비어서 우리가 직접 센 주 (rev_week.py, gpe.yml 주 1번)
    b5w = []
    try:  # 🏦 운용사 5% 대량보유 — 같은 채널 월요일 글, 최근 5주
        c40 = (now_kst() - pd.Timedelta(days=40)).strftime("%Y-%m-%d")
        by = {int(x["id"].rsplit("/", 1)[1]): x for q in ("대량보유 보고", "보유목적은") for x in search("maddingStock", q, c40)}
        for i, x in sorted(by.items(), reverse=True):  # 글이 길면 두 개로 나뉘어 올라옴 ('▌ 해외 운용사'부터 다음 글) → 맺음말이 나올 때까지 다음 번호 글을 이어 붙임
            if not big5(x["text"]):
                continue
            txt, j = x["text"], i + 1
            while "보유목적은 별도" not in txt and j in by and j - i <= 3:  # shortcut: 맺음말이 없는 가운데 글(세 개로 나뉨)은 검색에 안 걸려 못 붙임
                txt, j = txt + "\n" + by[j]["text"], j + 1
            if (r := big5(txt))["rows"]:
                b5w.append({"d": x["d"], "u": f"https://t.me/{x['id']}", **r})
        b5w = b5w[:5]
    except Exception as e:  # noqa: BLE001
        fails.append(f"maddingStock 대량보유: {str(e)[:50]}")
    b5w = wk5(prev.get("b5w") or [], b5w)
    try:  # 12/7 부터 채널 글이 비어 보여서 DART 에서 직접 최근 3주 (이번 주는 오늘까지, 돌 때마다 새로) — 사용자 12/14 "매일 서칭해서 최신화"
        from holders import market5
        b5w = wk5(b5w, market5())
    except Exception as e:  # noqa: BLE001
        fails.append(f"DART 대량보유: {str(e)[:50]}")
    return {"updated_at": now_kst().strftime("%Y-%m-%d %H:%M"), "days": DAYS, "kr": KR_CH, "us": US_CH, "off": OFF,
            "fails": fails[:30], "stocks": out, "peers": peers, "revw": revw, "b5w": b5w, "hana": hana}


def peer_hit(text, q):
    """제목(첫 줄)에 회사 이름 + 실적·어닝·콜 → 경쟁사 실적 요약 글."""
    t = text.strip().split("\n", 1)[0]
    return q.lower() in t.lower() and bool(re.search(r"실적|어닝|컨퍼런스콜|콜 요약", t))


if __name__ == "__main__":
    if sys.argv[1:] == ["--test"]:  # 자체 점검: 퀀트 시그널 글에서 그 종목의 1주 변화·목표주가 줄
        t = ("[퀀트 시그널] 12M Fwd 영업이익 추정치 변화 | 1주간 변화\n📉 하위 10개 기업 (1주간 변화)\n8. 롯데에너지머티리얼즈 -32.2%\n9. 롯데쇼핑 -7.7%\n10. 로보티즈 -6.2%")
        p = parse(t, ["롯데쇼핑", "023530"])
        assert p["est_w"] == -7.7 and p["s"].startswith("9. 롯데쇼핑") and "tp" not in p, p
        p = parse("[✨ 리서치 요약] 롯데쇼핑 목표주가 하향 리포트 요약\n하나증권: 목표주가 155,000원\n투자의견 Buy", ["롯데쇼핑", "023530"])
        assert p["tp"] == 155000 and p["firm"] == "하나증권" and p["dir"] == "하향" and "est_w" not in p, p
        p = parse("[✨ 리서치 요약] 에이피알 목표주가 하향 리포트 요약\n목표주가 540,000원 >> 435,000원 | 투자의견 매수-유지 | 유안타증권", ["에이피알", "278470"])
        assert (p["tp"], p["tp_prev"], p["firm"], p["dir"]) == (435000, 540000, "유안타증권", "하향"), p
        assert not about("[✨ 리서치 요약] 에이피알 목표주가 하향\n목표주가 460,000원 | 키움증권", ["키움증권", "039490"])
        assert about("[키움증권 / 증권]\n3분기 순이익 증가", ["키움증권", "039490"]) and about("에이피알 | 키움증권", ["에이피알", "278470"])
        assert parse("[키움증권 / 증권]\n목표주가 370,000원\n한국투자증권", ["키움증권", "039490"])["firm"] == "한국투자증권"
        p = parse("[하나증권\xa0유통/화장품 박종대]\n롯데쇼핑(023530.KS/매수): 업황 부진(26.12.15)\n목표주가 120,000원", ["롯데쇼핑", "023530"])
        assert (p["t"][:4], p["tp"], p["firm"], p["who"]) == ("롯데쇼핑", 120000, "하나증권", "박종대"), p
        p = parse("[삼성에스디에스 리포트, 하나증권 AI/인터넷/게임 이준호]\n'보안은 단순 테마가 아니다'\n리포트: https://x.y/z", ["삼성에스디에스"])
        assert p["t"].startswith("삼성에스디에스: ") and p["who"] == "이준호", p
        rv = ("주간 EPS 컨센서스 리비전\n10/26 → 11/01 · 연간 추정 · 784종목\n\n▲ 상향 TOP\n대한항공 +21.5%/+12.1%  영익 -6.8%  주가 +5.8%\n외 23종목\n"
              "▼ 하향 TOP\n대한전선 -77.6%/-6.3%  영익 -8.1%  주가 -3.2%\n▌ 적자·저EPS 종목의 영업이익 변화\n엘앤에프  영익 -3.7%  주가 -1.4%\n"
              "▌ 참고\n저PER 상향  HDC현대산업개발 3.0배 · 티앤엘 5.2배\n목표주가 상향  이노와이어리스 +23.1% · 디아이 +11.8%")
        assert parse(rv, ["대한항공", "003490"])["rev"] == {"wk": "10/26→11/01", "sec": "상향 TOP", "y1": 21.5, "y2": 12.1, "op": -6.8, "px": 5.8}
        assert parse(rv, ["대한전선"])["rev"]["sec"] == "하향 TOP" and parse(rv, ["엘앤에프"])["rev"] == {"wk": "10/26→11/01", "sec": "적자·저EPS 종목의 영업이익 변화", "op": -3.7, "px": -1.4}
        assert parse(rv, ["디아이"])["rev"]["note"] == "목표주가 상향 디아이 +11.8%" and "rev" not in parse(rv, ["삼성전자"])
        w = rev_week("주간 EPS 컨센서스 리비전\n11/16 → 11/22 · 연간 추정 · 794종목\n\n상향 33 · 하향 93 · 상향비율 26%\n인텍플러스 EPS 추정치 21.6% 상향 및 주가 19.8% 하락\n▲ 상향 TOP\n"
                     "동국홀딩스 +307.1%/-2.6%  영익 +118.4%  주가 -4.9%\n└ 올해 예상EPS +307.1%, 내년 예상EPS -2.6%\nTYM +27.9%  영익 +30.7%  주가 +8.2%\nSK +31.7%/+23.0%  영익 +8.3%  주가 -2.8%\n외 25종목\n"
                     "▼ 하향 TOP\n하이비젼시스템 -83.4%/-16.8%  주가 -17.7%\nCJ ENM -42.4%/-4.7%  영익 +2.7%  주가 -12.5%\n레이언스 -43.5%/-24.9%  영익 보합  주가 -1.9%\nDI동일 -71.6%/+0.0%  영익 -68.6%  주가 +0.0%\n"
                     "▌ 적자·저EPS 종목의 영업이익 변화\nSBS  흑자전환 (EPS -43→280원)\n대주전자재료  적자전환 (EPS 1,728→-3원)\n케이카  영익 -75.1%  주가 +5.1%\n▌ 참고\n저PER 상향  SK 2.1배")
        assert (w["wk"], w["n"], w["up_n"], w["dn_n"], len(w["rows"])) == ("11/16→11/22", 794, 33, 93, 10), w
        assert [(r["n"], r.get("k")) for r in w["rows"]] == [("동국홀딩스", "U"), ("TYM", "U"), ("SK", None), ("하이비젼시스템", None), ("CJ ENM", None), ("레이언스", None),
                                                             ("DI동일", "D"), ("SBS", "B"), ("대주전자재료", "R"), ("케이카", "D")], w["rows"]
        assert w["rows"][1] == {"n": "TYM", "y1": 27.9, "op": 30.7, "px": 8.2, "k": "U"} and w["rows"][8]["e0"] == 1728 and w["rows"][8]["e1"] == -3 and "y1" not in w["rows"][9]
        assert rev_week("삼성전자 리포트") is None
        w = rev_week("주간 EPS 컨센서스 리비전\n11/23 → 11/29 · 연간 추정 · 798종목\n\n상향 25 · 하향 46 · 상향비율 35%\n상향 우세  바이오 · 2차전지\n하향 우세  IT/플랫폼 · 전력/에너지 · 지주사\n"
                     "▲ 상향 TOP\n핌스 +400.0%/+400.0%  주가 -14.4%\n▼ 하향 TOP\n크레버스 -36.4%  영익 보합  주가 +3.6%\n세아홀딩스 -28.4%/-50.8%  영익 -33.5%  주가 +5.2%")
        assert w["up_sec"] == ["바이오", "2차전지"] and w["dn_sec"] == ["IT/플랫폼", "전력/에너지", "지주사"] and [r.get("k") for r in w["rows"]] == [None, None, "D"], w
        b = big5("5% 대량보유 보고 · 자산운용사 동향\n2026.11.23 ~ 11.29 접수 기준 · 전체 210건 중 운용사 14건\n\n▌ 국내 운용사 7건\n\n🔴 미래에셋자산운용 (2건, 11/27) · 전부 매수\n• 케이씨텍  4.82 → 5.1\n"
                 "\n🔴 에셋플러스자산운용 (2건) · 전부 매수\n• 엔에프씨  신규 6.35 (11/26)\n\n그 외 1건씩\n• 아트만자산운용 · 디알텍  10.98 → 3.91 (CB 관련 · 5% 이탈 · 11/24)\n"
                 "\n▌ 해외 운용사 7건\n\n🔴 JP모건자산운용 (3건, 11/24)\n• 성광벤드  7.21 → 6.23 ▼\n반도체 소부장 7종목에서 대거 이탈\n\n그 외 1건씩\n• 미리캐피탈 · JYP Ent.  6.31 → 7.87 (11/26)\n"
                 "\n▌ 참고: 연기금·해외 IB\n\nJ.P.모건증권 (9건)\n• 유진로봇  신규 5.44 (11/26)\n외 3건\n보유목적은 별도 표기가 없으면 단순투자")
        assert (b["wk"], b["all_n"], b["n"]) == ("11/23~11/29", 210, 14) and len(b["rows"]) == 6, b
        assert b["rows"][0] == {"s": "국내", "m": "미래에셋자산운용", "n": "케이씨텍", "a": 4.82, "b": 5.1, "d": "11/27"}, b["rows"][0]
        assert b["rows"][1] == {"s": "국내", "m": "에셋플러스자산운용", "n": "엔에프씨", "b": 6.35, "d": "11/26"}, b["rows"][1]
        assert b["rows"][2] == {"s": "국내", "m": "아트만자산운용", "n": "디알텍", "a": 10.98, "b": 3.91, "d": "11/24", "x": "CB 관련 · 5% 이탈"}, b["rows"][2]
        assert b["rows"][3]["m"] == "JP모건자산운용" and b["rows"][3]["s"] == "해외" and b["rows"][4]["n"] == "JYP Ent." and b["rows"][4]["m"] == "미리캐피탈"
        assert b["rows"][5] == {"s": "참고", "m": "J.P.모건증권", "n": "유진로봇", "b": 5.44, "d": "11/26"} and big5("주간 EPS 컨센서스 리비전") is None
        p = parse("[✨ 리서치] 목표주가 상향/하향 보고서\n- 롯데쇼핑 | 120,000 | 하나증권\n- 롯데케미칼 | 60,000 | 하나증권", ["롯데쇼핑"])
        assert p["tp"] == 120000 and p["firm"] == "하나증권" and "dir" not in p, p
        assert "est_w" not in parse("[퀀트 시그널] 12M Fwd 영업이익 추정치 변화 | 1주간 변화\n1. 롯데에너지머티리얼즈 +3.1%", ["롯데쇼핑"])
        assert "tp" not in parse("오늘 실적발표 예정\n• 롯데쇼핑 (023530)\n• 신세계 목표주가 300,000원", ["롯데쇼핑"])  # 다른 종목 목표가는 안 잡음
        s = parse("삼성전기 3Q26 IR·증권사 리포트 종합\n2026.10.29 | IR(10/28) + 14개사 리포트\n14개사 모두 '27 영업이익을 높게 제시. 목표가는 상향 4·하향 2로 엇갈림", ["삼성전기", "009150"])["sum"]
        assert s == {"n": 14, "up": 4, "keep": None, "down": 2}, s
        s = parse("팬오션 3Q26 증권사 리포트 종합\n2026.11.03 | 10개사 리포트\n• 주가\n목표가 상향 2 / 유지 8 / 하향 0", ["팬오션"])["sum"]
        assert s == {"n": 10, "up": 2, "keep": 8, "down": 0}, s
        assert aica_ok("LG엔솔 3분기 영업익\n► 관련 기업\nLG에너지솔루션 · LG화학", ["LG화학"]) and not aica_ok("대통령 부동산 발언\n► 관련 산업\n건설\n현대건설 언급", ["현대건설"])
        assert peer_hit("The Estée Lauder Companies 2027 회계연도 1분기 실적 요약\n📍실적", "Lauder") and peer_hit("마이크론(MU) Q4 FY2026 어닝콜 요약", "마이크론")
        assert not peer_hit("디인포메이션에 따르면 마이크론 HBM 수출 규제", "마이크론")
        print("ok")
    else:
        d = collect()
        write_json(DATA / "tg_reports.json", d)
        print(f"■ 텔레그램 리포트 채널: {sum(len(v) for v in d['stocks'].values())}개 · 실패 {len(d['fails'])}")
