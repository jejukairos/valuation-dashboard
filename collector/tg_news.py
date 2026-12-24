"""📰 텔레그램 뉴스 채널 → 내 종목 뉴스 (사용자 2026-12-07: "채널들이 매일 뉴스를 보내 주는데, 보유·관심·공동 종목에 뿌려 주고
나머지는 골라서 · 원문을 읽고 일정·중요한 내용을 뽑아 · 중복은 빼고 · 우선순위 보유 → 관심 → 공동 → 그 외").

1) 증권사 데일리 뉴스 채널 공개 미리보기(t.me/s/…) 최근 글 → 글 안의 '제목 + 기사 주소 (+ 요약 줄)' 를 기사 하나씩으로 쪼갬
2) 제목·요약 줄에 내 종목 검색어(config/news.yaml own, 없으면 종목 이름)가 있으면 그 종목 · 없으면 내 종목 업종 말이 있을 때만 '그 외 업종'
3) 구글 뉴스 내 종목 기사(news.json own, 최근 2일)도 합쳐서 같은 기사(제목이 40% 넘게 겹침)는 하나로 · 몇 곳이 썼는지
4) 📅 일정: 제목·요약·원문 요약에서 앞으로의 날짜 말('12월 15일', '내년 2월', '2027년 하반기')이 든 구절
5) --fetch: 내 종목 기사 원문 글자를 transcripts/news/ 에 → PC 예약 작업(tools/ir_live.ps1)의 Claude 가 읽고 요약·일정 → merge → cache/news_digest.json
→ site/data/tg_news.json (feed.py 가 새 소식 탭 '📰 뉴스' 줄로)."""
import hashlib
import json
import re
import sys
from datetime import date, datetime, timedelta
from html import unescape

from common import CACHE, DATA, HTTP, KST, ROOT, load_yaml, now_kst, read_json, write_json
from news import norm, same

# 사용자가 12/7 붙여 넣은 데일리 뉴스 채널 (모두 공개 미리보기 됨 확인) — 늘리면 한 줄
CH = {"auto_revolution": "다올 자동차·2차전지 유지웅", "kmj_retailcosmetics": "한투 유통·화장품 김명주", "skitteam": "SK증권 IT",
      "shinhanconsumer": "신한 화장품·의복", "hanwha_yujunghan": "한화 음식료·화장품 한유정", "alexppark": "다올 의료기기·화장품 박종현",
      "cosmeticsS2DS": "대신 화장품 김다혜", "HJS_YSK": "유안타 유틸리티·전력기기·음식료 손현정",
      # 12/10 사용자 "내가 보는 텔레그램 중 관심 섹터" 12곳 (위 8곳 + 아래 4곳, 모두 공개 미리보기 됨)
      "cjdbj": "미래에셋 배터리·디스플레이 김철중", "joonsungkim": "메리츠 자동차 김준성", "merITz_tech": "메리츠 테크 김선우·양승수·김동관",
      "kyobofnbcosmetic": "교보 음식료·화장품 권우정",
      "sjpark_sobi": "키움 음식료·유통 박상준",  # 12/14 사용자 "음식료 채널, 매일 뉴스 올림 — 여기도 참고" (공개 미리보기 됨)
      "HI_GS": "다올 조선·기계·방산 최광식 (GS 채널)",
      # 12/15 사용자 "AI·AI 에이전트·인터넷 기사 계속 올림 — 잘 트래킹" (둘 다 데일리뉴스 '제목 주소' 모음, 공개 미리보기 됨)
      "internetgameLJH": "하나 AI·인터넷·게임 이준호", "mirae_internet": "미래에셋 인터넷·AI"}  # 12/15 사용자 "여기 채널 추가 · 영어는 한국어로" — 데일리뉴스 + 기사 한 개짜리 글 '[제목]\n• 요약\nURL: …'
HEAD = {"w_compass": "부의 나침반 (2차전지 많이)",
        "Badonions": "나쁜양파 (AI·메모리·신용 데이터)",
        "kiwoom_semibat": "키움 반도체 박유악 (D램 현물·스팟 숫자)"}  # 12/16 사용자 "D램 현물 트래킹 — 우리 것과 크로스체크" (D램 숫자 맞대기는 dram.py XC)  # 12/16 사용자 "무료로 푸는 것들 — 내가 안 보내도 최신화" · 숫자 글(ARR·토큰·신용스프레드·제미나이)은 ai_arr.py, 나머지 짧은 소식 글은 여기 · 12/15 사용자 "2차전지 기사 많이 올림 — 네가 찾는 기사와 거의 겹칠 것 → 크로스체크 용도" · 글 하나 = 기사 하나 ('제목\n본문', 주소 거의 없음)
CH.update(HEAD)
# 12/17 사용자 "테크 쪽으로 깊게 아는 사람 · 출근길·퇴근길 뉴스를 계속 보냄 · 내용도 깊음" — '① 제목\n\n본문\n\n안테나`s 뷰: …\n원문: 주소' 모양 (공개 미리보기 됨)
NUM = {"ahnttena": "안테나 (안석현의 테크 나들이)"}
CH.update(NUM)
CIRC = "①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮"
ONE = {"HI_GS": "조선·방산"}  # 기사 한 개짜리 글·주소 없는 영어 제목(TradeWinds·Upstream)도 받는 채널 → 내 종목 말이 없어도 이 업종으로 둠 (채널 전체가 내 업종)
HANGUL = re.compile(r"[가-힣]")
KEEP, SHOW = 14, 3  # 14일 쌓고 화면엔 3일
PRI = {"보유": 0, "관심": 1, "공동": 2}
JUNK = re.compile(r"^\(\d\d\.\d\d\.\d\d\.?[^)]*\)$|기사 ?링크|텔레그램|채널|구독|대시보드|컴플라이언스|Compliance|^\(?Daily|데일리\s*NEWS|업데이트 드리|감사합니다|도움이 되시길|참조|^\*|^※|^link:?$", re.I)
OK_NEXT = ("그룹", "차", "백화점", "볶음", "에서", "으로", "까지", "부터", "보다", "와의", "과의", "에게")  # shortcut: '두산' ↔ '두산에너빌리티' 를 가르려고 검색어 뒤에 한글이 붙으면 다른 말로 봄 — 이 말들만 예외, 새로 틀리면 한 줄
PARTICLE = set("은는이가을를의에와과도로만측")
TG_NOT = {"AMZN": ["아마존 블랙", "아마존에서", "아마존 판매", "아마존 매출", "아마존 Top", "아마존 프라임"]}  # 아마존에서 파는 K-뷰티 기사 ≠ 아마존 회사 소식
URL = re.compile(r"https?://\S+")


def msg_text(html):
    """메시지 HTML → 줄글 (링크는 주소로, <br> 은 줄바꿈)."""
    h = re.sub(r'<a [^>]*href="([^"]+)"[^>]*>(.*?)</a>', lambda m: m[1] if re.match(r"https?://|[\w.-]+\.\w{2,}/", unescape(re.sub("<[^>]+>", "", m[2]))) else m[2], html, flags=re.S)
    return unescape(re.sub(r"<[^>]+>", "", re.sub(r"<br\s*/?>", "\n", h)))


def clean(t):
    t = re.sub(r"^[^\w(\[\"'“‘’]+", "", unescape(t)).strip()  # 앞 ■▶★·- 와 이모지 떼기 · '&amp;' 남은 것 풀기
    return re.sub(r"\s+", " ", t)


def split_items(text, en=False):
    """데일리 뉴스 글 → [{t, u, x}] — 모양 4가지를 같이 처리:
    '■제목\\n주소' · '▶ 제목 (언론)\\n주소\\n- 요약' (요약이 주소 바로 아래) · '제목\\n- 요약\\n- link: 주소' (요약이 주소 위) · '제목 주소' (한 줄).
    en=True: 주소 없이 영어 제목 한 줄인 문단도 기사로 (u 빈칸 → collect 가 글 링크로)."""
    items, block, after = [], [], False
    text = re.sub(r"\n[ \t]*\n(?=[ \t]*https?://\S+[ \t]*(?:\n|$))", "\n", text)  # '제목\n\n주소' (빈 줄 뒤 주소만 있는 줄, 하나 이준호) → 제목에 붙임
    for raw in text.splitlines():
        ln = raw.strip()
        if not ln:  # 빈 줄 = 문단 끝 (기사 사이 · '1) 산업' 같은 머리줄은 앞 문단이라 버려짐)
            one = [b for b in block if not re.fullmatch(r"\[.*\]", b)]  # '[TradeWinds]' 출처 줄 빼고
            if en and len(one) == 1 and not HANGUL.search(one[0]) and len(one[0].split()) >= 4 and not JUNK.search(one[0]):
                items.append({"t": clean(one[0]), "u": "", "x": []})
            after, block = False, []
            continue
        m = URL.search(ln)
        if m and "t.me/" not in m[0]:
            head = clean(re.sub(r"^-?\s*link\s*:?", "", ln[: m.start()], flags=re.I))
            lines = [b for b in block + ([head] if head else []) if not re.fullmatch(r"\[.*\]", b)  # '[12월 6일/블로터]' 출처 줄은 뺌
                     and (b.startswith("-") or len(clean(b)) >= 8)]  # '🚢 조선' 같은 칸 머리줄이 빈 줄 없이 첫 기사 위에 붙은 것도 뺌 (다올 최광식)
            title = next((clean(b) for b in lines if not b.startswith("-")), clean(lines[0]) if lines else "")  # 다 '- ' 줄이면 첫 줄이 제목 (김명주 모양)
            body = [clean(b) for b in lines if clean(b) and clean(b) != title and not JUNK.search(clean(b))]
            if title and len(title) >= 8 and not JUNK.search(title):
                items.append({"t": title, "u": m[0].rstrip(").,>"), "x": body[:4]})
            block, after = [], True
            continue
        if after and ln.startswith("-") and items:  # 주소 바로 아래 '- 요약' = 앞 기사 요약 (메리츠 모양)
            items[-1]["x"].append(clean(ln))
            continue
        after = False
        block.append(ln)
    return items


def one_item(text):
    """기사 한 개짜리 글 '[제목]\\n• 요약…\\n출처: […]\\nURL: 주소' → {t, u, x} (모양이 다르면 None)."""
    m, u = re.match(r"\s*\[(.+)\]\s*\n", text), re.search(r"^URL:\s*(https?://\S+)", text, re.M)
    if not (m and u):
        return None
    return {"t": clean(m[1]), "u": u[1], "x": [clean(b) for b in re.findall(r"^•\s*(.+)$", text, re.M)][:3]}


def num_items(text):
    """'출근길 안테나' 글 → [{t, u, x}] — ①②③ 칸마다 첫 줄 = 제목 · '원문:' 주소 · x = 본문 첫 문단 + '안테나`s 뷰' (글쓴이 해석이 이 채널의 값어치)."""
    out = []
    for blk in re.split(rf"\n\s*(?=[{CIRC}])", text):
        m = re.match(rf"\s*[{CIRC}]\s*(.+)", blk)
        if not m:
            continue
        u = re.search(r"원문:\s*(https?://\S+)", blk)
        rest = [clean(s) for s in blk.strip().splitlines()[1:] if s.strip() and not s.strip().startswith("원문:")]
        out.append({"t": clean(m[1]), "u": u[1] if u else "", "x": [s[:220] for s in rest[:2]]})
    return out


def list_items(text):
    """'지난 12시간 뉴스 모음' 글 (12/18 HI_GS 가 새로 쓰는 모양: '1. 제목' 줄만, 주소 없음) → [{t, u:"", x:[]}] · 주소는 글 링크로 채움."""
    return [{"t": clean(m), "u": "", "x": []} for m in re.findall(r"^\s*\d{1,2}\.\s+(.{6,})$", text, re.M)] if "뉴스 모음" in text else []


def head_item(text):
    """'제목\\n본문 문단…' 글 → {t, u, x} — 첫 줄이 기사 제목처럼 생겼을 때만 (8~80자, '.'·'요'로 안 끝남, '1)' 로 시작 안 함 → 개인 의견·시황 메모는 뺌)."""
    L = [clean(s) for s in text.splitlines() if s.strip() and not URL.fullmatch(s.strip())]
    u = URL.search(text)
    if not L or not 8 <= len(L[0]) <= 80 or L[0].endswith((".", "요")) or re.match(r"\d+\)", L[0]):
        return None
    return {"t": L[0], "u": u[0] if u and "t.me/" not in u[0] else "", "x": [s[:150] for s in L[1:3]]}


def terms():
    """code → (이름, 묶음, [검색어], [뺄 말]) — 보유가 먼저 (stocks.yaml 순서)."""
    sy, nw, out = load_yaml("stocks.yaml"), load_yaml("news.yaml") or {}, {}
    for k, g in (("holdings", "보유"), ("watchlist", "관심"), ("joint", "공동")):
        for h in sy.get(k) or []:
            c = str(h["code"])
            if c in out or h.get("data_code"):
                continue
            e = nw.get(c) or {}
            out[c] = (h["name"], g, [t for t in dict.fromkeys(e.get("own") or [h["name"]]) if len(norm(t)) >= 2], (e.get("not") or []) + TG_NOT.get(c, []))
    return out


def hit(term, text):
    """검색어가 다른 낱말의 앞부분이 아닌 자리에 있나 ('두산'은 '두산에너빌리티'에서 안 잡힘 · '현대차그룹'은 잡힘)."""
    for m in re.finditer(re.escape(term), text, re.I):
        nxt = text[m.end():m.end() + 3]
        if re.match(r"[A-Za-z]", term[-1]) and re.match(r"[A-Za-z0-9]", nxt[:1]) or re.match(r"[A-Za-z]", term[0]) and m.start() and re.match(r"[A-Za-z]", text[m.start() - 1]):
            continue
        if not re.match(r"[가-힣]", nxt[:1]) or nxt[0] in PARTICLE and not re.match(r"[가-힣]", nxt[1:2]) or nxt.startswith(OK_NEXT):  # '두산에너빌리티'의 '에'는 조사가 아님
            return True
    return False


def codes_of(title, body, T):
    """미국 종목은 제목에 있을 때만 (요약 줄의 '미국 아마존 등에서 판매'·'엔비디아는 코어위브에 투자' 같은 곁다리는 뺌)."""
    both = f"{title} {body}"
    return [c for c, (_, _, ts, nots) in T.items() if any(hit(t, both if c[:1].isdigit() else title) for t in ts) and not any(w.lower() in both.lower() for w in nots)]


def sectors():
    """'그 외' 기사를 고르는 업종 말 = 내 종목 업종 이름 조각 + 자주 쓰는 다른 이름."""
    sy, w = load_yaml("stocks.yaml"), set()
    for k in ("holdings", "watchlist", "joint"):
        for h in sy.get(k) or []:
            w |= {p for p in re.split(r"[·/ ,]+", h.get("industry") or "") if len(p) >= 2 and p not in ("AI", "모델", "소재")}  # 너무 넓은 말은 뺌 ('모델 Y' 등)
    return sorted(w | {"배터리", "이차전지", "K뷰티", "뷰티", "라면", "K푸드", "식품", "반도체", "HBM", "D램", "메모리", "방산", "조선", "전력", "원전", "자동차", "전기차", "로봇", "휴머노이드", "데이터센터", "ESS"})


DT = re.compile(r"((?:20\d\d년|내년|올해|오는|다음 ?달)\s*)?(\d{1,2})월\s*(\d{1,2})일|(20\d\d년|내년|올해)\s*(\d{1,2}월|[1-4]분기|상반기|하반기|초|말|중반|연말)|(이달 ?(?:중|내|말)|연내|다음 주|내년(?:부터|까지|에|중)?(?= )|20\d\d년(?:까지|부터|에|중)?(?= ))")


def sched(lines, today):
    """앞으로의 날짜 말이 든 구절 [{when, what}] — 지난 날짜(올해 이미 지난 'M월 D일')·과거형 문맥('지난')은 뺌."""
    out = []
    for ln in lines:
        for part in re.split(r"(?<=[.;])\s|, (?=[가-힣A-Z])| · ", ln):
            m = DT.search(part)
            if not m or re.search(r"지난|전년|작년|누적|~\d{1,2}월", part[: m.start()]):
                continue
            if m[2]:  # 'M월 D일'
                y = today.year + (1 if (m[1] or "").startswith("내년") else 0)
                if (m[1] or "").startswith("20"):
                    y = int(m[1][:4])
                try:
                    d = date(y, int(m[2]), int(m[3]))
                except ValueError:
                    continue
                if d < today and not m[1]:
                    d = date(y + 1, d.month, d.day) if today.month >= 11 and d.month <= 2 else d  # 12월에 '2월 18일' = 내년
                if d < today:
                    continue
            elif m[4] and m[4].startswith("20") and int(m[4][:4]) < today.year or m[6] and m[6].startswith("20") and int(m[6][:4]) <= today.year:
                continue  # 지난해 · 올해 숫자만 있는 '2026년 매출' 같은 건 일정이 아님
            what = part.strip()[:110]
            if what and not any(what == o["what"] or m[0].strip() == o["when"] for o in out):  # 제목·요약에 같은 '내년'이 두 번이면 한 번
                out.append({"when": m[0].strip(), "what": what})
    return out[:3]


def iid(t):
    return hashlib.md5(norm(t).encode()).hexdigest()[:10]


def collect(today=None):
    today = today or now_kst().date()
    T, SEC = terms(), sectors()
    cache = read_json(CACHE / "tg_news.json") or {}
    items, cut = cache.get("items") or [], (today - timedelta(days=KEEP)).isoformat()
    fails = []
    fresh = []
    for ch, who in CH.items():
        try:
            html = HTTP.get(f"https://t.me/s/{ch}", tries=2, timeout=20).text
        except Exception as e:  # noqa: BLE001 - 한 채널이 안 되면 나머지만
            fails.append(f"{ch}: {str(e)[:50]}")
            continue
        for b in html.split('data-post="')[1:]:
            pid, dt, m = b.split('"', 1)[0], re.search(r'datetime="([^"]+)"', b), re.search(r'tgme_widget_message_text[^>]*>(.*?)</div>', b, re.S)
            if not (dt and m):
                continue
            ts = datetime.fromisoformat(dt[1]).astimezone(KST)
            d = ts.strftime("%Y-%m-%d")
            txt = msg_text(m[1])
            its = num_items(txt) if ch in NUM else split_items(txt, en=ch in ONE) or (list_items(txt) if ch in ONE else [])
            if len(its) < 2 and ch not in NUM and not (ch in ONE and list_items(txt)):  # 뉴스 모음은 1건이어도 그대로  # 기사 2개 넘는 글 = 데일리 뉴스 모음 (리포트·잡담 글은 뺌) · ONE 채널은 '[제목] … URL:', HEAD 채널은 '제목\n본문' 한 개짜리 글도
                f = one_item if ch in ONE else head_item if ch in HEAD else None
                its = [o] if f and (o := f(txt)) else []
            if not its or d < (today - timedelta(days=SHOW)).isoformat():
                continue
            for it in its:
                fresh.append({**it, "u": it["u"] or f"https://t.me/{pid}", "d": d, "hm": ts.strftime("%H:%M"), "src": [who], "p": f"https://t.me/{pid}", "ch": ch})
    # 구글 뉴스 내 종목 기사 (news.py 가 쌓은 것 중 최근 2일)
    for st in (read_json(DATA / "news.json") or {}).get("stocks") or []:
        for a in st.get("own") or []:
            if a.get("d", "") >= (today - timedelta(days=1)).isoformat() and a.get("n", 1) >= 2:  # 두 곳 넘게 쓴 기사만 (한 곳만 쓴 건 📰 뉴스 탭에 그대로)
                fresh.append({"t": unescape(a["t"]), "u": a["u"], "x": [], "d": a["d"][:10], "hm": a["d"][11:16], "src": [a.get("s") or "구글 뉴스"], "gc": str(st["code"])})
    for a in fresh:
        byid = {x["id"]: x for x in items}
        old = byid.get(iid(a["t"])) or next((x for x in items if same(x["t"], a["t"])), None)
        if old:
            old["src"] = list(dict.fromkeys(old["src"] + a["src"]))
            old["x"] = old["x"] or a["x"]
            continue
        txt = " ".join([a["t"], *a["x"]])
        cs = list(dict.fromkeys(([a["gc"]] if a.get("gc") in T else []) + codes_of(a["t"], " ".join(a["x"]), T)))
        sec = [] if cs else [w for w in SEC if w in txt][:2] or ([ONE[a["ch"]]] if a.get("ch") in ONE else [])
        if not (cs or sec):
            continue  # 내 종목도 내 업종도 아닌 기사는 버림
        items.append({"id": iid(a["t"]), "d": a["d"], "hm": a["hm"], "t": a["t"], "u": a["u"], "x": a["x"], "src": a["src"], "codes": cs, "sec": sec,
                      **({"p": a["p"]} if a.get("p") else {}), "first": now_kst().strftime("%Y-%m-%d %H:%M")})
    items = sorted((x for x in items if x["d"] >= cut), key=lambda x: (x["d"], x["hm"]), reverse=True)
    write_json(CACHE / "tg_news.json", {"items": items})
    try:  # 🌏 중국·아시아 소식 (12/24) — 이쪽이 안 돼도 뉴스는 그대로
        import cn_news
        cn_news.collect()
    except Exception as e:  # noqa: BLE001
        fails.append(f"중국·아시아 소식: {type(e).__name__} {str(e)[:50]}")
    return export(items, T, today), fails


def export(items, T, today):
    dg = read_json(CACHE / "news_digest.json") or {}
    show = (today - timedelta(days=SHOW - 1)).isoformat()
    out = []
    for x in items:
        if x["d"] < show:
            continue
        e = dg.get(x["id"]) or {}
        t = e.get("tk") or x["t"]  # 영어 제목 → PC Claude 가 쓴 한국어 제목 (사용자 12/15 "영어는 한국어로")
        cs = x["codes"] or (codes_of(t, " ".join(e.get("pts") or []), T) if e.get("tk") else [])  # 'Hanwha Ocean …' 은 한국어 제목으로 다시 찾음
        g = min((T[c][1] for c in cs if c in T), key=PRI.get, default="그 외")
        vw = [v for v in x["x"] if v.startswith("안테나`s 뷰")]  # 12/17 안테나 해석 줄 = 이 채널을 넣은 이유 → PC 요약(pts)이 있어도 맨 앞에 남김 (📌 꼭 알 소식은 x 2줄)
        out.append({**{k: x[k] for k in ("id", "d", "hm", "u", "src", "sec") if x.get(k)}, "t": t, **({"codes": cs} if cs else {}), **({"en": x["t"]} if e.get("tk") else {}), "g": g, "x": vw + [p for p in e["pts"] if p not in vw] if e.get("pts") else x["x"],
                    "sch": e.get("sched") or sched([t, *x["x"]], today), **({"ai": 1} if e else {}), **({"imp": e["imp"]} if e.get("imp") else {}), **({"p": x["p"]} if x.get("p") else {})})
    out.sort(key=lambda x: (x["d"], -PRI.get(x["g"], 3), x["hm"]), reverse=True)
    return {"updated_at": now_kst().strftime("%Y-%m-%d %H:%M"), "items": out,
            "source": f"텔레그램 뉴스 채널 {len(CH)}곳 ({' · '.join(CH.values())}) + 구글 뉴스 · 같은 기사는 하나로"}


def article(u):
    """기사 원문 글자 (짧은 주소는 따라감) — 제목·설명·본문 문단."""
    h = HTTP.get(u, tries=1, timeout=15).text
    og = re.search(r'<meta[^>]+property="og:description"[^>]+content="([^"]*)"', h)
    body = re.sub(r"<(script|style|header|footer|nav)[\s\S]*?</\1>", " ", h)
    paras = [unescape(re.sub(r"<[^>]+>", "", p)).strip() for p in re.findall(r"<p[^>]*>([\s\S]*?)</p>", body)]
    if sum(map(len, paras)) < 300:  # 문단 태그가 없는 언론사 = 본문 div 글자를 통째로
        paras = [unescape(re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", body)))]
    txt = "\n".join([unescape(og[1]) if og else "", *[p for p in paras if len(p) > 30]])
    return txt[:5000]


def fetch(max_n=8):
    """내 종목 기사 중 아직 요약 안 한 것(최근 2일) 원문 → transcripts/news/<id>.txt · 만든 파일 이름을 한 줄씩."""
    T, dg = terms(), read_json(CACHE / "news_digest.json") or {}
    td, done = ROOT / "transcripts" / "news", set()
    td.mkdir(parents=True, exist_ok=True)
    sent = td / ".sent"
    done = set(sent.read_text(encoding="utf-8").split()) if sent.exists() else set()
    cut = (now_kst().date() - timedelta(days=1)).isoformat()
    todo = [x for x in (read_json(CACHE / "tg_news.json") or {}).get("items") or [] if (x["codes"] or not HANGUL.search(x["t"])) and x["d"] >= cut and x["id"] not in dg and x["id"] not in done
            and "news.google.com" not in x["u"]]  # 구글 뉴스 주소는 자바스크립트로 넘어가서 원문을 못 읽음 → 제목만 · 영어 제목은 내 종목이 아니어도 (한국어 제목 tk)
    todo.sort(key=lambda x: min(PRI.get(T[c][1], 3) for c in x["codes"] if c in T) if any(c in T for c in x["codes"]) else 3)
    for x in todo[:max_n]:
        try:
            body = "" if "t.me/" in x["u"] else article(x["u"])  # 주소 없는 영어 제목(TradeWinds 등) = 글 링크뿐 → 제목만 번역
        except Exception:  # noqa: BLE001 - 못 열면 제목·요약 줄만으로
            body = ""
        f = td / f"{x['id']}.txt"
        f.write_text(f"# id: {x['id']}\n# 날짜: {x['d']} {x['hm']}\n# 종목: {', '.join(T[c][0] for c in x['codes'] if c in T)}\n# 제목: {x['t']}\n# 주소: {x['u']}\n# 채널 요약: {' / '.join(x['x'])}\n\n{body}\n", encoding="utf-8")
        print(f"transcripts/news/{f.name}")
    try:
        import cn_news
        if n := cn_news.bundle():
            print(f"transcripts/news/{n}")
    except Exception as e:  # noqa: BLE001 - 못 받으면 내일
        print(f"중국·아시아 소식 묶음 실패: {type(e).__name__}", file=sys.stderr)


def merge(path):
    """Claude 가 쓴 요약 YAML ({id: {pts, sched, imp}}) → cache/news_digest.json (30일 치)."""
    import yaml
    new = yaml.safe_load(open(path, encoding="utf-8")) or {}
    assert isinstance(new, dict), "형식: {id: {pts: [...], sched: [...]}}"
    dg = read_json(CACHE / "news_digest.json") or {}
    cut = (now_kst().date() - timedelta(days=30)).isoformat()
    for k, v in new.items():
        if isinstance(v, dict) and (v.get("pts") or v.get("sched") or v.get("tk") or v.get("imp") or v.get("dup")):
            dg[str(k)] = {"pts": [str(p) for p in v.get("pts") or []][:4], "sched": [{"when": str(s.get("when", "")), "what": str(s.get("what", "")), **({"kind": s["kind"]} if s.get("kind") else {})}
                                                                             for s in v.get("sched") or [] if isinstance(s, dict)][:3], "d": now_kst().strftime("%Y-%m-%d"),
                         **({"imp": int(v["imp"])} if str(v.get("imp", "")).isdigit() else {}), **({"tk": str(v["tk"])[:120]} if v.get("tk") else {}), **({"codes": [str(c) for c in v["codes"]][:4]} if v.get("codes") else {}), **({"dup": str(v["dup"])} if v.get("dup") else {})}
    write_json(CACHE / "news_digest.json", {k: v for k, v in dg.items() if v.get("d", "") >= cut})


def test():
    import cn_news
    cn_news._test()
    meritz = "▶ 현대차, 자율주행 실증 지연…“주행평가 이달 내 통과할것” (서울경제)\nhttps://han.gl/UuLGg\n- 현대차가 주행 평가에서 부적합 판정\n\n▶ France Backs Tesla's FSD Ahead of Dec. 15 EU Vote (BigGo)\nhttps://han.gl/plwAI\n- 12월 15일 열리는 회의에서 찬성표"
    a = split_items(meritz)
    assert [x["t"][:6] for x in a] == ["현대차, 자", "France"] and a[0]["x"] == ["현대차가 주행 평가에서 부적합 판정"], a
    daishin = "K-뷰티용품 특허등록 세계 1위, 아모레퍼시픽 2위\n- 최근 12년간 점유율 26.8%\n- 용기 36.9%\n- link: https://buly.kr/9iJGHGh\n\n코스맥스, 내년 글로벌 생산능력 40억개로 확대\n- 연말 약 38억개\n- link: https://buly.kr/C0D713h"
    b = split_items(daishin)
    assert len(b) == 2 and b[1]["t"].startswith("코스맥스") and b[1]["x"] == ["연말 약 38억개"], b
    one = "삼양식품·에이피알·더파운더즈, 글로벌 돌풍...나란히 '수출 금자탑' https://myip.kr/FvHQx\n\nCJ제일제당, 식품엔 '현장통' https://myip.kr/jHuLH"
    assert [x["u"] for x in split_items(one)] == ["https://myip.kr/FvHQx", "https://myip.kr/jHuLH"]
    kmj = "- 실리콘투(전일주가 -6.94%): 실리콘투 바이어 7000명 확보\nhttps://vo.la/FUPal9z\n\n- 이마트(전일주가 -1.06%): 이마트 PL 117%\nhttps://vo.la/Z2MxFVX"
    assert [x["t"][:4] for x in split_items(kmj)] == ["실리콘투", "이마트("]
    mirae = "(기업) 삼성SDI 계약부채 1조원 돌파…선수금 90% 증가\n삼성SDI 3분기 계약부채가 1조122억원.\n[12월 6일/블로터]\nhttps://han.gl/qu9HY"
    c = split_items(mirae)
    assert c[0]["t"].startswith("(기업) 삼성SDI") and c[0]["x"] == ["삼성SDI 3분기 계약부채가 1조122억원."], c
    gs = ("[다올투자증권 조선/기계/방산 최광식]\n\n12/15(화) 데일리뉴스\n\n🛳 조선\n\n[TradeWinds]\nAET locks in time charters for LNG dual-fuel VLCC newbuildings\n\n"
          "Dimitris Procopiou returns to fledgling Chinese shipyard for six tankers\n\n🚢 조선\nHD현대중, 국내 첫 美 방산 사이버보안 인증 획득\nhttps://tinyurl.com/2747c4wp\n\n"
          "한화엔진, 3분기 누적 수주 지난해 이미 초과\nhttps://tinyurl.com/24gkm9pr\n\n🚀 방산\nLIG D&A, 차세대 군용 무전기 후속양산…2천524억원 계약 체결\nhttps://tinyurl.com/2bwzbb53")
    g = split_items(gs, en=True)
    assert [x["t"][:6] for x in g] == ["AET lo", "Dimitr", "HD현대중,", "한화엔진, ", "LIG D&"] and g[0]["u"] == "" and g[2]["x"] == [], g
    assert len(split_items(gs)) == 3  # 다른 채널은 영어 줄을 안 받음
    o = one_item("[Papua LNG FID Rescheduled to 17 December]\n• 파푸아뉴기니 정부, 지분 25% 확보\n• 당초 12월 15일 예정\n\n❗️ 건설 단계 임박\n출처: [The PNG Bulletin]\nURL: https://thepngbulletin.com/x/\n───\n📈 텔레그램 공개 채널 https://t.me/HI_GS")
    assert o == {"t": "Papua LNG FID Rescheduled to 17 December", "u": "https://thepngbulletin.com/x/", "x": ["파푸아뉴기니 정부, 지분 25% 확보", "당초 12월 15일 예정"]}, o
    assert one_item("[GS🎴 조선·방산·건기] 수급 브리핑\n· 현대힘스 +0.1%") is None
    li = list_items("📰 12/17(목) 지난 12시간 뉴스 모음 · 16건\n\n1. HD한국조선해양, 지난달 누적 수주 19억달러…연간 목표 140% 달성\n16. HD현대중공업, 미국 조선소 인수·지분투자 검토…확정된 사항 없어\n\nhttps://t.me/HI_GS")
    assert [x["t"][:6] for x in li] == ["HD한국조선", "HD현대중공"] and li[0]["u"] == "", li
    assert list_items("1. 그냥 번호 붙은 메모 줄입니다") == []
    an = num_items("출근길 안테나 | 12.17 목요일\n\n기준: 12월 17일 07:00 한국시간\n\n① 애플·마이크론, 모뎀용 LPDDR5X 85억달러 규모 계약\n\n애플과 마이크론은 16일 전략 계약을 발표했다.\n\n"
                   "안테나`s 뷰: 모뎀용 메모리 구매 약정이다.\n원문: https://www.apple.com/newsroom/x/\n\n② 스페이스X, 브로드컴과 자체 AI 칩 개발 보도\n\n로이터 보도.\n\n안테나`s 뷰: 초기 단계.\n원문: https://www.reuters.com/y")
    assert [(x["t"][:6], x["u"][-2:], len(x["x"])) for x in an] == [("애플·마이크", "x/", 2), ("스페이스X,", "/y", 2)] and an[0]["x"][1].startswith("안테나`s 뷰"), an
    w = head_item("삼성SDI, 3조원대 ESS 배터리 프로젝트 본격화\n삼성SDI가 3조원대 에너지저장장치(ESS)용 배터리 공급 계약을 체결했다.\n고객사는 글로벌 SI 기업이다.")
    assert w["t"] == "삼성SDI, 3조원대 ESS 배터리 프로젝트 본격화" and w["u"] == "" and len(w["x"]) == 2, w
    assert head_item("李대통령 \"지금이 韓증시 가장 싸\"…증안펀드 확대\nhttps://news.einfomax.co.kr/x")["u"] == "https://news.einfomax.co.kr/x"
    assert [head_item(s) for s in ("시장 반등 중.", "가스터빈 슬롯 계약 취소가 또 나왔네요\n지멘스", "1) 국내 증시는 대형주와 중소형주 수급이 상충\n2) …")] == [None, None, None]
    assert hit("두산", "두산, 자사주 소각") and not hit("두산", "두산에너빌리티 수주") and hit("현대차", "현대차그룹, 美 조지아") and hit("불닭", "불닭볶음면 수출")
    assert not hit("AMD", "XAMDX") and hit("AMD", "AMD 신제품")
    td = date(2026, 12, 7)
    s = sched(["EU가 내년 2월 18일부터 배터리 패스포트 의무화", "12월 15일 열리는 회의에서 찬성", "지난 12월 2일 본회의 통과", "Geely가 2027년 하반기부터 조립"], td)
    assert [x["when"] for x in s] == ["내년 2월 18일", "12월 15일", "2027년 하반기"], s
    assert [x["when"] for x in sched(["SK하이닉스, 24GB LPDDR5X 내년 생산 중단", "2025년 독일 공장 가동률 68%", "폴란드 공장 2029년까지 원통형 생산"], td)] == ["내년", "2029년까지"]
    T = {"AMZN": ("아마존", "관심", ["아마존"], []), "192820": ("코스맥스", "관심", ["코스맥스"], [])}
    assert codes_of("세아상역, 스킨케어 출시 검토", "미국 아마존 등 해외 판매 · 코스맥스 생산", T) == ["192820"]
    t = "[하나증권 AI/디지털자산/인터넷/게임 이준호]\n\n<12/14 데일리뉴스>\n\n카페24, 페이코 간편결제 신규 신청 중단…NHN페이코 유출 여파\n\nhttps://naver.me/x52i0Q2U\n\nSKT’ 모두의 AI’ 에이전트, 사용자 010 번호 쓴다\n\nhttps://naver.me/GrgTzlVf"
    assert [(x["t"][:4], x["u"][-4:]) for x in split_items(t)] == [("카페24", "0Q2U"), ("SKT’", "zlVf")], split_items(t)
    print("ok")


if __name__ == "__main__":
    a = sys.argv[1:]
    if a == ["--test"]:
        test()
    elif a[:1] == ["--fetch"]:
        fetch(int(a[1]) if a[1:] else 8)  # 12/18: 저녁 한 번에 몰아서 (ir_live.ps1 이 30)
    elif a[:1] == ["merge"]:
        merge(a[1])
        import cn_news
        cn_news.export((read_json(cn_news.OUT) or {}).get("items") or [])
        T = terms()
        write_json(DATA / "tg_news.json", export((read_json(CACHE / "tg_news.json") or {}).get("items") or [], T, now_kst().date()))
    else:
        out, fails = collect()
        write_json(DATA / "tg_news.json", out)
        print(f"뉴스 {len(out['items'])}개 (내 종목 {sum(1 for x in out['items'] if x.get('codes'))})" + (f" · 못 받은 채널: {fails}" if fails else ""))
