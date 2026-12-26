"""🏁 업종 시총 순위 (사용자 2026-11-27, BRILLER '화장품 시총 변화' 글): 업종 안 1등이 바뀌거나 밑에 있던 회사가 치고 올라오면 신호,
시총이 빠지는 회사는 위험 신호 → 산업 탭 업종 칸 맨 위 표 + 📡 신호 탭 카드 + 🔔 새 소식 (feed.py 가 log 를 읽음).

네이버 증권 업종(WICS 와 같은 이름 79개) 종목·지금 시총 → config/sector_rank.yaml 묶음 → 종목마다 일봉 종가로
1주(5거래일)·1개월(20)·3개월(60) 전 시총 = 지금 시총 × 그때 종가 ÷ 지금 종가 (그 사이 주식 수는 그대로라고 봄 — 증자·소각이 있으면 조금 다름)
→ 그때 순위와 지금 순위. 차트 스캔(scan.yml, 평일 06:40·16:10)에서 board.py 가 부름."""
import re
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta

import requests

from common import DATA, load_yaml, now_kst, read_json, write_json

API = "https://m.stock.naver.com/api/stocks/industry"
UA = {"User-Agent": "Mozilla/5.0"}
PREF = re.compile(r"\d?우[A-C]?$|우\(전환\)$|리츠$")
H = (5, 20, 60)  # 거래일: 1주 · 1개월 · 3개월
HN = {5: "1주", 20: "1개월", 60: "3개월"}
FETCH_TOP = 30  # 묶음마다 지금 시총 상위 몇 개까지 일봉을 받나 (그 밑은 순위 변화 신호를 안 봄)
LOG_DAYS = 60
MKT = {}  # 코드 → '코스피'/'코스닥' (_grp 가 채움) — 사용자 12/10 "업종 안 말고 코스피·코스닥 전체 순위 변동도"
NB = 25  # 전체 순위: 지금 순위 위아래 이만큼은 일봉을 받아 그때 시총을 다시 셈


def _num(s):
    try:
        return float(str(s).replace(",", ""))
    except ValueError:
        return 0.0


def _grp(ses, url):
    """네이버 업종·테마 한 묶음 → [(코드, 이름, 시총 억원)] (100개씩 넘겨 받음)."""
    rows, p = [], 1
    while p < 30:
        j = ses.get(f"{url}?page={p}&pageSize=100", headers=UA, timeout=20).json()
        rows += j.get("stocks") or []
        if not j.get("stocks") or len(rows) >= j.get("totalCount", 0):
            break
        p += 1
    for r in rows:
        m = {"KOSPI": "코스피", "KOSDAQ": "코스닥"}.get((r.get("stockExchangeType") or {}).get("name"))
        if m and r.get("itemCode") and r.get("stockEndType", "stock") == "stock":  # ETF·ETN 은 회사가 아니라 전체 순위에서 뺌 (12/13 머니마켓 ETF 가 '계속 오름'에 잡힘)
            MKT[r["itemCode"]] = m
    return [(r["itemCode"], r["stockName"], _num(r.get("marketValue"))) for r in rows if r.get("itemCode")]


def refile(out, fix):
    """yaml fix {코드: 업종} — 네이버 분류가 하는 일과 다른 회사를 그 업종으로 옮김 (테마 묶음은 손으로 고른 거라 그대로 · 업종 이름이 없으면 안 옮김)."""
    for c, to in (fix or {}).items():
        row = next((r for L in out.values() for r in L if r[0] == str(c)), None)
        if row and to in out:
            out.update({n: [r for r in L if r[0] != str(c)] for n, L in out.items() if not n.startswith("테마:")})
            out[to].append(row)
    return out


def industries(ses, cfg=None):
    """네이버 업종 이름 → [(코드, 이름, 시총 억원)] + yaml up 에 적은 '테마:번호' (사용자 12/5 원전·로봇 — 업종 분류엔 없는 묶음 · 네이버 테마 api/stocks/theme)."""
    out = {g["name"]: _grp(ses, f"{API}/{g['no']}") for g in ses.get(f"{API}?page=1&pageSize=100", headers=UA, timeout=20).json()["groups"]}
    for no in sorted({str(u)[3:] for s in (cfg or {}).get("sectors") or [] for u in s.get("up") or [] if str(u).startswith("테마:")}):
        out["테마:" + no] = _grp(ses, f"{API.rsplit('/', 1)[0]}/theme/{no}")
    return refile(out, (cfg or load_yaml("sector_rank.yaml") or {}).get("fix"))


def closes(ses, code, days=130, tf="day", vol=False):
    """네이버 일봉 (날짜, 종가, 시가, 고가, 저가) — 오래된 것 → 최근. [1] = 종가 (순위 계산), 나머지는 시총판 작은 캔들. tf="month" = 월봉 (⛰ 비중 옛날 값).
    vol=True 면 끝에 거래량 (🧲 기준봉 눌림, ma_signal) — 시총판 파일이 커지지 않게 기본은 뺌."""
    end, start = now_kst(), now_kst() - timedelta(days=days)
    t = ses.get(f"https://api.finance.naver.com/siseJson.naver?symbol={code}&requestType=1&startTime={start:%Y%m%d}&endTime={end:%Y%m%d}&timeframe={tf}",
                headers=UA, timeout=20).text
    rows = re.findall(r'\["(\d{8})",\s*([\d.]+),\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?', t)
    return [(d, float(c), float(o), float(h), float(lo), *((float(v or 0),) if vol else ())) for d, o, h, lo, c, v in rows if float(c) > 0]


def ours():
    """우리 한국 종목 코드 (보유·관심·공동) — 시총판에서 15등 밖이어도 표에 넣으려고."""
    sy = load_yaml("stocks.yaml") or {}
    return {str(h["code"]) for k in ("holdings", "watchlist", "joint") for h in sy.get(k) or [] if str(h.get("market", "KR")).upper() == "KR"}


def ranks(caps):
    """{코드: 시총} → {코드: 순위 1~}."""
    return {c: i + 1 for i, c in enumerate(sorted(caps, key=lambda c: -caps[c]))}


def weeks(days):
    """거래일(YYYYMMDD, 오래된 것 → 최근) → 달력 주 [이번 주, 지난주] = [(기준 종가일, 첫 거래일, 끝 거래일)] (사용자 12/3 "며칠부터 며칠까지 일주일 · 이번 주가 안 끝났으면 지난주도").
    기준 = 그 주 월요일 앞 마지막 거래일 (보통 앞 주 금요일) · 한 주가 통째로 쉬면 그 주는 뺌."""
    out = []
    if days:
        last = datetime.strptime(days[-1], "%Y%m%d")
        mon, end = last - timedelta(days=last.weekday()), days[-1]
        for _ in range(2):
            b = [d for d in days if d < mon.strftime("%Y%m%d")]
            if not b:
                break
            first = next(d for d in days if d > b[-1])
            if first <= end:
                out.append((b[-1], first, end))
            end, mon = b[-1], mon - timedelta(days=7)
    return out


TOPN = 10  # 신호는 1~10등 안에서만 (사용자 "1등부터 10등") — 표는 top 까지 보여 줌
GAP = {5: 10, 20: 15}  # 업종 가운데값보다 이만큼(%p) 더 빠지면 🔴 (시장 전체가 빠질 땐 다 같이 빠지니 '업종보다 더'만)


def events(rows, top):
    """한 묶음의 바뀐 것 (1주·1개월): 👑 1등 바뀜 · 🟢 10등 안에서 치고 올라옴 (추월한 회사) · 🔴 10등 안 회사가 업종보다 많이 빠짐 (밀린 회사 포함).
    rows = 순위 계산된 표 (r0 지금, r{h} 그때, p{h} 시총 변화 %)."""
    ev = []
    for h in (5, 20):
        has = [r for r in rows if r.get(f"r{h}")]
        if len(has) < 3:
            continue
        ps = sorted(r[f"p{h}"] for r in has[:top] if r.get(f"p{h}") is not None)
        med = ps[len(ps) // 2] if ps else 0.0
        old1, new1 = min(has, key=lambda r: r[f"r{h}"]), min(has, key=lambda r: r["r0"])
        if old1["code"] != new1["code"]:
            ev.append({"typ": "king", "h": h, "code": new1["code"], "name": new1["name"], "r0": 1, "rh": new1[f"r{h}"], "pass": [old1["name"]], "p": new1.get(f"p{h}"), "med": med})
        for r in has:
            up, p = r[f"r{h}"] - r["r0"], r.get(f"p{h}")
            if up >= 1 and r["r0"] <= TOPN and (h == 5 or up >= 2 or r["r0"] <= 5) and not (r["code"] == new1["code"] and old1["code"] != new1["code"]):  # 1등이 된 건 👑 로 이미
                passed = sorted([x for x in has if x[f"r{h}"] < r[f"r{h}"] and x["r0"] > r["r0"]], key=lambda x: x["r0"])
                ev.append({"typ": "up", "h": h, "code": r["code"], "name": r["name"], "r0": r["r0"], "rh": r[f"r{h}"], "pass": [x["name"] for x in passed][:4], "p": p, "med": med})
            if r[f"r{h}"] <= TOPN and p is not None and p <= -5 and p <= med - GAP[h]:  # 진짜로 5% 넘게 빠졌고 업종보다도 많이
                passed = sorted([x for x in has if x[f"r{h}"] > r[f"r{h}"] and x["r0"] < r["r0"]], key=lambda x: x["r0"])
                ev.append({"typ": "down", "h": h, "code": r["code"], "name": r["name"], "r0": r["r0"], "rh": r[f"r{h}"], "p": p, "med": med, "pass": [x["name"] for x in passed][:4]})
    # 같은 회사·같은 종류가 1주·1개월 둘 다면 1주만 (더 최근)
    seen, out = set(), []
    for e in ev:
        k = (e["typ"], e["code"])
        if k not in seen:
            seen.add(k)
            out.append(e)
    return out


def mrank(allev, every, px, ses):
    """업종 신호마다 코스피·코스닥 전체 시총 순위 그때 → 지금 (우선주·리츠 뺌) → e['mr'] = [시장, 그때, 지금].
    shortcut: 지금 순위 위아래 NB 곳만 그때 시총을 다시 셈 (그 밖은 지금 시총 그대로) — 한 주에 수십 계단 뛰는 회사가 많아지면 NB 를 늘릴 것."""
    U = {m: sorted((c for c in every if MKT.get(c) == m and not PREF.search(every[c][0])), key=lambda c: -every[c][1]) for m in set(MKT.values())}
    need = set()
    for _, e in allev:
        L = U.get(MKT.get(e["code"]), [])
        if e["code"] in L:
            i = L.index(e["code"])
            need |= {c for c in L[max(0, i - NB): i + NB + 1] if c not in px}
    with ThreadPoolExecutor(8) as ex:
        px.update(zip(need, ex.map(lambda c: _safe(closes, ses, c), need)))
    for _, e in allev:
        m, h = MKT.get(e["code"]), e["h"]
        L = U.get(m, [])
        if e["code"] not in L:
            continue
        then = lambda c: every[c][1] * px[c][-1 - h][1] / px[c][-1][1] if len(px.get(c) or []) > h else every[c][1]  # noqa: E731
        x0 = then(e["code"])
        e["mr"] = [m, 1 + sum(1 for c in L if c != e["code"] and then(c) > x0), L.index(e["code"]) + 1]


MK_N = {"코스피": 200, "코스닥": 150}  # 사용자 12/13 "코스피는 200개 종목 안에서, 코스닥은 150개 안에서" (지수 구성 종목이 아니라 시가총액 순위 · 우선주·리츠 뺌)
MK_BUF = 40  # 순위 밖 이만큼까지 같이 셈 (밖에서 들어온 회사·밖으로 밀린 우리 종목)


def mk_trend(rk):
    """[3개월 전, 1개월 전, 1주 전, 지금] 순위 → 'up' 계속 오름 · 'down' 계속 내림 · '' (3개월→1개월, 1개월→지금 둘 다 같은 쪽 + 1주 전에 되돌림 없음 + 모두 3계단·10% 이상)."""
    if any(x is None for x in rk):
        return ""
    a, b, c, d = rk
    if abs(a - d) < max(3, round(min(a, d) * 0.1)):
        return ""
    return "up" if a > b >= c >= d and b > d else "down" if a < b <= c <= d and b < d else ""


def mk_board(every, px, ses, mine, prev):
    """📈 코스피 200·코스닥 150 시총 순위 추세 (사용자 12/13 "순위가 계속 올라가는 건 추세를 탄 것 — 강조 · 우리 종목은 계속 오르거나 내리면 꼭 언급").
    → ({시장: {n, rows}}, 새 소식 줄) · rows = 우리 종목 전부 + 그 밖엔 계속 오르는 회사만 · rk = [3개월·1개월·1주 전, 지금] 순위
    shortcut: 그때 순위는 지금 상위 N+MK_BUF 곳끼리만 매김 (그때는 안에 있다가 지금 그 밖으로 밀린 회사는 빠짐 → 그때 순위가 한두 칸 좋게 나올 수 있음) — 눈에 띄게 틀리면 MK_BUF 늘리기"""
    out, log, today = {}, [], now_kst().strftime("%Y-%m-%d")
    for m, N in MK_N.items():
        L = sorted((c for c in every if MKT.get(c) == m and not PREF.search(every[c][0])), key=lambda c: -every[c][1])[:N + MK_BUF]
        need = [c for c in L if len(px.get(c) or []) <= 250]  # 사용자 12/14 "6개월·1년도" → 1년 넘게 (400일) 받음
        if ses and need:
            with ThreadPoolExecutor(8) as ex:
                px.update((c, v) for c, v in zip(need, ex.map(lambda c: _safe(closes, ses, c, 400), need)) if v)
        then = lambda c, h: every[c][1] * px[c][-1 - h][1] / px[c][-1][1] if len(px.get(c) or []) > h else None  # noqa: E731
        rh = {h: ranks({c: v for c in L if (v := then(c, h))}) for h in (*H, 120, 250)}
        was, rows = {r["code"]: r.get("t", "") for r in ((prev or {}).get(m) or {}).get("rows") or []}, []
        for i, c in enumerate(L):
            rk, rk2 = [rh[60].get(c), rh[20].get(c), rh[5].get(c), i + 1], [rh[250].get(c), rh[120].get(c)]  # rk2 = 1년·6개월 전 (추세 판정엔 안 씀)
            t = mk_trend(rk)
            if not (c in mine or (i < N and t)):  # 12/14 "순위가 계속 떨어지는 곳도" → 그 밖은 계속 오름·내림 둘 다
                continue
            nm, cap = every[c]
            p = {f"p{h}": round((cap / v - 1) * 100, 1) for h in (20, 60, 250) if (v := then(c, h))}
            rows.append({"code": c, "name": nm, "cap": round(cap), "rk": rk, **({"rk2": rk2} if any(rk2) else {}), **p, **({"t": t} if t else {})})
            if t and was.get(c) != t and (c in mine or t == "up"):  # 새로 '계속' 표시가 붙은 날만 🔔 새 소식 (처음 만든 날은 seed) · 그 밖 계속 내림은 표에만
                log.append({"d": today, "sec": m, "typ": "mkup" if t == "up" else "mkdn", "h": 60, "code": c, "name": nm, "r0": rk[3], "rh": rk[0], **({"p": p["p60"]} if "p60" in p else {}),
                            **({"bad": 1} if t == "down" else {}), **({} if prev else {"seed": 1}),
                            "t": f"{m} 시총 순위 계속 {'오름' if t == 'up' else '내림'}: {nm} {rk[0]}위 → {rk[1]}위 → {rk[3]}위 (3개월 전 → 1개월 전 → 지금" + (f" · 시총 {p['p60']:+.0f}%)" if "p60" in p else ")")})
        out[m] = {"n": N, "rows": rows}
    return out, log


def text(sec, e):
    """새 소식·신호 탭 한 줄."""
    hn, pas = HN[e["h"]], ", ".join(e.get("pass") or [])
    p = f" · 시총 {e['p']:+.0f}% (업종 가운데 {e['med']:+.0f}%)" if e.get("p") is not None else ""
    mr = e.get("mr")
    mr = (f" · {mr[0]} {mr[1]}위 → {mr[2]}위" if mr[1] != mr[2] else f" · {mr[0]} {mr[2]}위 그대로") if mr else ""
    if e["typ"] == "king":
        return f"{sec} 1등 바뀜: {e['name']} — {pas}을(를) 제치고 1위{mr} ({hn} 전 {e['rh']}위{p})"
    if e["typ"] == "up":
        return f"{sec}: {e['name']} {e['rh']}위 → {e['r0']}위{mr} ({hn}{p})" + (f" — {pas} 추월" if pas else "")
    rk = f"{e['rh']}위 → {e['r0']}위" if e["r0"] != e["rh"] else f"{e['r0']}위 그대로"
    return f"{sec}: {e['name']} 업종보다 많이 빠짐 — {rk}{mr} ({hn}{p})" + (f" · {pas}에 밀림" if pas else "")


def members(s, ind, every):
    """묶음 한 줄 → {코드: [이름, 시총]} (up 업종 전부 + add − drop · 우선주·작은 회사 거르기 전)."""
    drop = {str(x) for x in s.get("drop") or []}
    mem = {c: v for u in s.get("up") or [] for c, *v in ind.get(u, []) if c not in drop}
    mem.update({str(c): list(every[str(c)]) for c in s.get("add") or [] if str(c) in every})
    return mem


def wt_calc(secs, caps, ratio=None):
    """⛰ 업종 시총 비중 % (사용자 12/3 유진 '주도업종 비중 급증 후유증' — "산이 높으면 골이 깊다, 업종마다 비중을 트래킹"):
    묶음 시총 ÷ 전체 시총 × 100. secs = {묶음: 코드들} · caps = {코드: 지금 시총} · ratio = {코드: 그때 종가 ÷ 지금 종가} (없으면 지금).
    그때 시총 = 지금 시총 × ratio (그 사이 주식 수는 그대로라고 봄 · 그때 상장 전이면 0)."""
    then = {c: v * (1 if ratio is None else ratio.get(c, 0)) for c, v in caps.items()}
    tot = sum(then.values())
    return {n: round(sum(then.get(c, 0) for c in cs) / tot * 100, 2) for n, cs in secs.items()} if tot else {}


def wt_now(cfg, ind, every, mn, prev):
    """이번 달 점을 덮어씀 (달마다 한 점). prev = 지난번 wt {m: [달], s: {묶음: [비중]}} — 옛날 달은 그대로 둠 (처음 채우기는 --backfill)."""
    caps = {c: v[1] for c, v in every.items() if v[1] >= mn}  # 1,000억 이상 전 종목 (우선주 포함 — 삼성전자우도 반도체 몸값)
    secs = {s["n"]: [c for c in members(s, ind, every) if c in caps] for s in cfg.get("sectors") or []}
    now, ym = wt_calc(secs, caps), now_kst().strftime("%Y-%m")
    m, hist = list((prev or {}).get("m") or []), {k: list(v) for k, v in ((prev or {}).get("s") or {}).items()}
    if not m or m[-1] != ym:
        m.append(ym)
    for n, v in now.items():
        h = (hist.get(n) or [])[:len(m) - 1]
        hist[n] = [None] * (len(m) - 1 - len(h)) + h + [v]
    return {"m": m, "s": {n: hist[n] for n in now}, "n": len(caps)}, secs, caps


def backfill(years=6):
    """⛰ 비중 옛날 값 한 번 채우기 (PC 에서 손으로: python sector_rank.py --backfill) — 1,000억 이상 전 종목 월봉 → sector_rank.json 의 wt 만 바꿈."""
    cfg = load_yaml("sector_rank.yaml") or {}
    mn, ses = float(cfg.get("min_cap", 1000)), requests.Session()
    ind = industries(ses, cfg)
    every = {c: (nm, cap) for rows in ind.values() for c, nm, cap in rows}
    wt, secs, caps = wt_now(cfg, ind, every, mn, None)
    codes = sorted(caps)
    with ThreadPoolExecutor(8) as ex:
        px = dict(zip(codes, ex.map(lambda c: _safe(closes, ses, c, 366 * years, "month"), codes)))
    by = {c: {d[:4] + "-" + d[4:6]: cl for d, cl, *_ in rows} for c, rows in px.items() if rows}  # {코드: {달: 종가}} — 같은 달 마지막 봉
    last = {c: rows[-1][1] for c, rows in px.items() if rows}
    months = sorted({ym for v in by.values() for ym in v})[:-1]  # 이번 달은 진짜 시총으로 (wt_now)
    hist = {n: [] for n in secs}
    for ym in months:
        w = wt_calc(secs, {c: v for c, v in caps.items() if c in by}, {c: by[c][ym] / last[c] for c in by if ym in by[c]})
        for n in secs:
            hist[n].append(w.get(n))
    out = read_json(DATA / "sector_rank.json", {}) or {}
    out["wt"] = {"m": months + wt["m"], "s": {n: hist[n] + wt["s"][n] for n in secs}, "n": wt["n"]}
    write_json(DATA / "sector_rank.json", out)
    print(f"■ ⛰ 업종 시총 비중 채움: {len(months) + 1}달 · {len(by)}/{len(codes)}종목 · " + " · ".join(f"{n} {v[-1]}%" for n, v in list(out['wt']['s'].items())[:6]))


WZ = ((2, "🔥 과열"), (1, "높음"), (-1, "보통"), (-2, "낮음"), (float("-inf"), "❄ 바닥권"))  # 화면 app.js SW_Z 와 같은 칸 (평균에서 표준편차 σ 몇 개 떨어졌나)


def wz_zone(v, x):
    """⛰ 비중 구간 (사용자 12/5 "여태까지 통계를 보고 특이 구간 넘어갈 때 언급 · 너무 과열된 것은 꼭 리스크"):
    그 업종 달별 비중 v 전부의 평균·표준편차로 값 x 의 칸 → (칸 번호 0 = 🔥 과열 … 4 = ❄ 바닥권, 평균, σ)."""
    P = [a for a in v if a is not None]
    mu = sum(P) / len(P)
    sd = (sum((a - mu) ** 2 for a in P) / len(P)) ** 0.5
    return (next(i for i, (t, _) in enumerate(WZ) if (x - mu) / sd >= t) if sd else 2), mu, sd


def wz_events(prev, wt, today):
    """지난번 저장값(prev wt 마지막 점) → 지금 값으로 🔥 과열·❄ 바닥권 칸에 들어가거나 나오면 log 한 줄 (🔔 새 소식) · 13달 안 된 묶음은 건너뜀."""
    out = []
    for n, v in (wt.get("s") or {}).items():
        old = ((prev or {}).get("s") or {}).get(n) or []
        if sum(a is not None for a in v) < 13 or not old or old[-1] is None or v[-1] is None:
            continue
        (a, mu, sd), b = wz_zone(v, old[-1]), wz_zone(v, v[-1])[0]
        if a == b or not {0, 4} & {a, b}:
            continue
        hot = 0 in (a, b)
        out.append({"d": today, "sec": n, "typ": "wz", "h": 0, "code": "", "name": n, "r0": b, "rh": a, **({"bad": 1} if b == 0 else {}),
                    "t": f"⛰ {n} 시총 비중 {v[-1]:.2f}% — {WZ[a][1]} → {WZ[b][1]} 구간 (그동안 평균 {mu:.2f}% {'+' if hot else '−'} 2σ = {mu + (2 if hot else -2) * sd:.2f}%)"})
    return out


PH_N = 5  # 🧭 20일선을 넘은(깬) 지 이 거래일 안 = 턴어라운드(막 깨짐) · 10일선 위 이 거래일 이상 = 주도주
PH_SP = 40  # 작은 그림에 넣는 거래일 수
PH_H = 15  # 날마다 단계 기록 (사용자 12/4 "계속 트래킹 · 바뀌면 바뀌는 대로") — h = 최근 이만큼 거래일의 단계 (끝 = 오늘) · 날짜는 json 맨 위 phd → 화면 '바뀐 기록' + 🔔 새 소식


def sec_index(mem, px, n=75):
    """묶음 지수 (최근 n 거래일) = Σ 지금 시총 × 그날 종가 ÷ 지금 종가 (시총 가중 · 그 사이 주식 수는 그대로라고 봄).
    mem = [(코드, 시총)] · 쉰 날은 앞 종가로 채움 · 첫날에 아직 상장 전인 종목은 뺌 → (지수 값들, 쓴 종목 수)."""
    days = sorted({d for c, _ in mem for d, *_ in px.get(c) or []})[-n:]
    tot, used = [0.0] * len(days), 0
    for c, cap in mem:
        by, last, v = {d: cl for d, cl, *_ in px.get(c) or []}, None, []
        for d in days:
            last = by.get(d, last)
            v.append(last)
        if v and v[0]:
            used += 1
            tot = [a + cap * x / v[-1] for a, x in zip(tot, v)]
    return tot, used


def phase(c):
    """🧭 섹터 단계 (사용자 12/4 표 '횡보중 · 하락 중 · 턴어라운드 · 조정 중 · 2등주 · 주도주' — "우리도 섹터별로 이렇게 나누자"): 묶음 지수 종가 c (오래된 것 → 최근).
    20일선 위: 넘은 지 PH_N일 안 = turn · 10일선 아래 = adj · 10일선 위 PH_N일 이상 = lead · 그 밖 = second
    20일선 아래: 깬 지 PH_N일 안이거나 20일선이 5일 전보다 1% 넘게 내려감 = down · 그 밖 = flat
    → {k 지금 단계, d 며칠째, from 그 앞 단계, g10·g20 = 10·20일선보다 몇 %, sp 작은 그림 (첫날 = 100)} · 25일보다 짧으면 None."""
    if len(c) < 26:
        return None
    ma = lambda n, t: sum(c[t - n + 1:t + 1]) / n  # noqa: E731
    ks, side, r20, r10 = [], None, 0, 0
    for t in range(19, len(c)):
        m10, m20 = ma(10, t), ma(20, t)
        up = c[t] > m20
        r20, side = (r20 + 1 if up == side else 1), up
        r10 = r10 + 1 if c[t] > m10 else 0
        if t < 24:  # 처음 5일은 며칠째인지 모름 (세기만 함)
            continue
        if up:
            k = "turn" if r20 <= PH_N else "adj" if not r10 else "lead" if r10 >= PH_N else "second"
        else:
            k = "down" if r20 <= PH_N or m20 < ma(20, t - 5) * 0.99 else "flat"
        ks.append(k)
    d = next((i for i, k in enumerate(reversed(ks)) if k != ks[-1]), len(ks))
    T, s0 = len(c) - 1, max(19, len(c) - PH_SP)
    sp = lambda f: [round(f(t) / c[s0] * 100, 1) for t in range(s0, T + 1)]  # noqa: E731
    return {"k": ks[-1], "d": d, **({"from": ks[-1 - d]} if d < len(ks) else {}), "h": ks[-PH_H:], "g10": round((c[T] / ma(10, T) - 1) * 100, 1), "g20": round((c[T] / ma(20, T) - 1) * 100, 1),
            "sp": {"c": sp(lambda t: c[t]), "m10": sp(lambda t: ma(10, t)), "m20": sp(lambda t: ma(20, t))}}


# 🗓 1월 효과 (사용자 12/26 하나증권 그림 '1월 수익률 위 2개 업종 = 그해 상반기 주도 업종' — "1월 모니터링 · 신호 쪽에 꼭 트래킹")
JAN_SKIP = {"반도체 소부장", "바이오시밀러·CDMO·헬스케어", "에이전트 AI 결제"}  # 다른 묶음과 통째로 겹쳐서 등수에선 뺌
JAN_E = ("0131", "0331", "0630")  # 1월 · 2~3월 · 4~6월 끝


def span(mem, px, a, b):
    """묶음 수익률 % (a 날 종가 → b 날 종가, a 때 시총 가중). mem = [(코드, 지금 시총)] · 그날 봉이 없으면 그 앞 봉 · a 때 상장 전이면 뺌."""
    at = lambda v, d: next((x[1] for x in reversed(v) if x[0] <= d), None)  # noqa: E731
    A = B = 0.0
    for c, cap in mem:
        v = px.get(c) or []
        p = at(v, a)
        if p:
            A, B = A + cap * p / v[-1][1], B + cap * at(v, b) / v[-1][1]
    return round((B / A - 1) * 100, 1) if A else None


def jan(mems, px, days):
    """그해 1월 등수와 2~3월·4~6월 수익률 (평일마다 처음부터 다시 셈 — 일봉 400일이라 한 해 내내 됨). mems = {업종: [(코드, 시총)]} · px 에 "KOSPI" 도 · days = 거래일
    → {y, last, done 끝난 구간 수, rows [{n, m [1월, 2~3월, 4~6월]}] 1월 등수 순, kospi}"""
    last, y = days[-1], days[-1][:4]
    if days[0] >= y + "0101":
        return None
    nxt = datetime.strptime(last, "%Y%m%d") + timedelta(days=1)
    while nxt.weekday() > 4:
        nxt += timedelta(days=1)
    st, en = [str(int(y) - 1) + "1231"] + [y + e for e in JAN_E[:2]], [y + e for e in JAN_E]
    ms = lambda mem: [span(mem, px, a, b) if last > a else None for a, b in zip(st, en)]  # noqa: E731
    rows = sorted(({"n": n, "m": ms(mem)} for n, mem in mems.items() if n not in JAN_SKIP), key=lambda r: -(r["m"][0] if r["m"][0] is not None else -999))
    return {"y": int(y), "last": iso(last), "done": sum(nxt.strftime("%Y%m%d") > e for e in en), "rows": rows, "kospi": ms([("KOSPI", 1)])}


def jan_log(j, today):
    """구간이 막 끝났으면(열흘 안) 🔔 새 소식 한 줄."""
    i = j["done"] - 1
    if i < 0 or (datetime.strptime(j["last"], "%Y-%m-%d") - datetime.strptime(str(j["y"]) + JAN_E[i], "%Y%m%d")).days > 10:
        return []
    a, b, z = j["rows"][0], j["rows"][1], j["rows"][-1]
    if i == 0:
        t = f"{j['y']}년 1월 업종 1등 {a['n']} {a['m'][0]:+.0f}% · 2등 {b['n']} {b['m'][0]:+.0f}% (꼴찌 {z['n']} {z['m'][0]:+.0f}%) — 6월까지 앞서는지 따라가요"
    else:
        v = [r["m"][i] for r in j["rows"] if r["m"][i] is not None]
        t = f"1월 1·2등이던 {a['n']}, {b['n']}의 {('2~3월', '4~6월')[i - 1]} 성적 {a['m'][i]:+.0f}% · {b['m'][i]:+.0f}% (업종 평균 {sum(v) / len(v):+.0f}%)"
    return [{"d": today, "sec": "1월 효과", "typ": "jan", "h": 0, "code": "", "name": a["n"], "r0": j["y"] * 10 + i, "rh": 0, "t": t}]


def jan_hist(y0=2007):
    """지난 해들도 같은 방법으로 (PC 에서 손으로, 해마다 7월 초: python sector_rank.py --jan) — 월봉 → site/data/jan_hist.json [{y, 위 2개·아래 2개 [이름, 1월, 2~6월], 업종 평균, 코스피, 2~6월 1등 [이름, 수익률, 1월 등수, 업종 수]}]"""
    cfg, ses = load_yaml("sector_rank.yaml") or {}, requests.Session()
    ind = industries(ses, cfg)
    every = {c: (nm, cap) for rows in ind.values() for c, nm, cap in rows}
    mems = {s["n"]: [(c, v[1]) for c, v in members(s, ind, every).items() if v[1] >= float(cfg.get("min_cap", 1000)) and not PREF.search(v[0])] for s in cfg["sectors"] if s["n"] not in JAN_SKIP}
    codes = sorted({c for m in mems.values() for c, _ in m}) + ["KOSPI"]
    Y = now_kst().year if now_kst().month > 6 else now_kst().year - 1
    with ThreadPoolExecutor(8) as ex:
        px = dict(zip(codes, ex.map(lambda c: _safe(closes, ses, c, 366 * (Y - y0 + 2), "month"), codes)))
    out = []
    for y in range(y0, Y + 1):
        a, b, e = f"{y - 1}1231", f"{y}0131", f"{y}0630"
        T = sorted(([n, span(m, px, a, b), span(m, px, b, e)] for n, m in mems.items() if sum(1 for c, _ in m if px.get(c) and px[c][0][0] <= a) >= 3), key=lambda t: -t[1])
        best = max(T, key=lambda t: t[2])
        out.append({"y": y, "top": T[:2], "bot": T[-2:], "avg": round(sum(t[2] for t in T) / len(T), 1), "kospi": span([("KOSPI", 1)], px, b, e), "best": [best[0], best[2], T.index(best) + 1, len(T)]})
    write_json(DATA / "jan_hist.json", {"updated_at": now_kst().strftime("%Y-%m-%d"), "rows": out})
    for r in out:
        print(r)


def build():
    cfg = load_yaml("sector_rank.yaml") or {}
    mn = float(cfg.get("min_cap", 1000))
    ses = requests.Session()
    ind = industries(ses, cfg)
    every = {c: (nm, cap) for rows in ind.values() for c, nm, cap in rows}
    plan = []
    for s in cfg.get("sectors") or []:
        mem = {c: v for c, v in members(s, ind, every).items() if v[1] >= mn and not PREF.search(v[0])}
        if not mem:
            print(f"  🏁 {s['n']}: 종목 없음 (업종 이름 확인: {s.get('up')})")
            continue
        plan.append((s, sorted(mem.items(), key=lambda kv: -kv[1][1])))
    mine = ours()
    need = sorted({c for _, mem in plan for c, _ in mem[:FETCH_TOP]} | {c for _, mem in plan for c, _ in mem if c in mine})
    with ThreadPoolExecutor(8) as ex:
        px = dict(zip(need, ex.map(lambda c: _safe(closes, ses, c, 400), need)))  # 400일 = 🛡🚀 약세장 표가 지수 고점(1년 안)부터 보게 (12/16 · 전엔 130일)
    secs, log_new, allev, today = [], [], [], now_kst().strftime("%Y-%m-%d")
    days_all = sorted({d for cl in px.values() for d, *_ in cl})
    wk = weeks(days_all)
    for s, mem in plan:
        top = int(s.get("top", 15))
        rows = []
        for c, (nm, cap) in mem:
            r = {"code": c, "name": nm, "cap": round(cap)}
            cl = px.get(c) or []
            if len(cl) > 1:  # 📊 시총판 (사용자 12/2 MTS 업종 화면): 오늘 등락률 + 작은 캔들 [전일 종가, 시가, 고가, 저가, 종가]
                r["d1"] = round((cl[-1][1] / cl[-2][1] - 1) * 100, 2)
                r["k"] = [cl[-2][1], cl[-1][2], cl[-1][3], cl[-1][4], cl[-1][1]]
            for h in H:
                if len(cl) > h:
                    r[f"c{h}"] = cap * cl[-1 - h][1] / cl[-1][1]
                    r[f"p{h}"] = round((cl[-1][1] / cl[-1 - h][1] - 1) * 100, 1)
            at = [next((x[1] for x in reversed(cl) if x[0] <= b), None) for b, _, _ in wk]  # 주 기준일 종가 (그날 봉이 없으면 그 앞 봉 · 상장 전이면 없음)
            r["wc"] = [a and cap * a / cl[-1][1] for a in at]
            ends = [cl[-1][1] if cl else None] + at  # 이번 주 = 기준 → 지금 · 지난주 = 그 앞 기준 → 이번 주 기준
            r["q"] = [round((ends[i] / a - 1) * 100, 1) if a and ends[i] else None for i, a in enumerate(at)]
            rows.append(r)
        r0 = ranks({r["code"]: r["cap"] for r in rows})
        for h in H:
            rh = ranks({r["code"]: r[f"c{h}"] for r in rows if f"c{h}" in r})
            for r in rows:
                if r["code"] in rh:
                    r[f"r{h}"] = rh[r["code"]]
        wr = [ranks({r["code"]: r["wc"][i] for r in rows if r["wc"][i]}) for i in range(len(wk))]
        for r in rows:
            r["r0"] = r0[r["code"]]
            for h in H:
                r.pop(f"c{h}", None)
            r["w"] = [x.get(r["code"]) for x in wr]  # 이번 주 시작·지난주 시작 때 순위 (시총판 상자 아래 '이번 주·지난주 바뀐 순서')
            del r["wc"]
        rows.sort(key=lambda r: r["r0"])
        ev = [] if s.get("quiet") else events(rows, top)  # quiet = 시총판에만 쓰는 묶음 (같은 회사가 다른 묶음에서 이미 신호를 냄)
        allev += [(s["n"], e) for e in ev]
        cut = max(top, 15)
        idx, used = sec_index([(c, v[1]) for c, v in mem[:FETCH_TOP]], px)  # 🧭 섹터 단계 = 시총 큰 30곳 지수의 10·20일선 자리
        ph = phase(idx)
        secs.append({"n": s["n"], "ind": s.get("ind", ""), "top": top, "n_all": len(rows), "rows": rows[:cut] + [r for r in rows[cut:] if r["code"] in mine], "ev": ev,
                     **({"quiet": 1} if s.get("quiet") else {}), **({"ph": {**ph, "n": used}} if ph else {})})
    _safe(mrank, allev, every, px, ses)  # 코스피·코스닥 전체 순위 (실패해도 업종 순위 줄은 그대로)
    for sn, e in allev:
        e["t"] = text(sn, e)
    log_new += [{"d": today, "sec": sn, **{k: e[k] for k in ("typ", "h", "code", "name", "r0", "rh", "t")}, **({"p": e["p"]} if e.get("p") is not None else {})} for sn, e in allev]
    # log = 처음 본 날만 (같은 묶음·회사·종류·지금 순위면 다시 안 적음) — 🔔 새 소식이 이걸 읽음
    prev = read_json(DATA / "sector_rank.json", {}) or {}
    wt = wt_now(cfg, ind, every, mn, prev.get("wt"))[0]
    log_new += wz_events(prev.get("wt"), wt, today)
    mk, mklog = _safe(mk_board, every, px, ses, mine, prev.get("mk")) or (prev.get("mk"), [])  # 실패하면 앞의 판 그대로
    log_new += mklog
    try:  # 🛡🚀 약세장에서 강한 종목·업종 (사용자 12/16 "밀릴 때 덜 밀리고 오를 때 더 오르는") — 같은 일봉으로 · 실패해도 시총판은 그대로
        import rs_bear
        sec_of = {}
        for s, mem in plan:
            for c, _ in mem:
                sec_of.setdefault(c, s["n"])
        miss = [c for c in mine if c not in px]
        with ThreadPoolExecutor(8) as ex:
            px.update((c, v) for c, v in zip(miss, ex.map(lambda c: _safe(closes, ses, c, 400), miss)) if v)
        bench = {m: closes(ses, sym, 400) for m, sym in (("코스피", "KOSPI"), ("코스닥", "KOSDAQ"))}
        rs_bear.save("kr", rs_bear.kr(px, bench, MKT, every, plan, mine, sec_of))
    except Exception as e:  # noqa: BLE001
        print("  🛡🚀 약세장 강한 종목 실패:", str(e)[:200])
    try:  # 🧭 주도주 단계 (사용자 12/25) — 위와 같은 일봉으로
        import leader
        leader.save("kr", leader.kr(px, bench, MKT, every, mine, sec_of))
    except Exception as e:  # noqa: BLE001
        print("  🧭 주도주 단계 실패:", str(e)[:200])
    jn = None
    try:  # 🗓 1월 효과 (사용자 12/26)
        px["KOSPI"] = closes(ses, "KOSPI", 400)
        jn = jan({s["n"]: [(c, v[1]) for c, v in mem[:FETCH_TOP]] for s, mem in plan}, px, [d for d, *_ in px["KOSPI"]])
        log_new += jan_log(jn, today) if jn else []
    except Exception as e:  # noqa: BLE001
        print("  🗓 1월 효과 실패:", str(e)[:200])
    jn = jn or prev.get("jan")
    key = lambda e: (e["sec"], e["code"], e["typ"], e["r0"] if e["typ"] != "down" else int((e.get("p") or 0) // 10))  # noqa: E731 시총 빠짐은 10%p 구간마다 한 번
    newt = {key(e): e["t"] for e in log_new if e.get("code")}
    old = [{**e, "t": newt.get(key(e), e["t"])} if e["d"] == today and e.get("code") else e for e in prev.get("log") or []]  # 오늘 이미 적힌 줄도 새 글(전체 순위 포함)로
    have = {key(e) for e in old}
    cut = (now_kst() - timedelta(days=LOG_DAYS)).strftime("%Y-%m-%d")
    seed = not prev.get("sec")  # 처음 만든 날은 그동안 쌓인 1개월 변화가 한꺼번에 잡혀서 🔔 새 소식엔 안 올림 (신호 탭 카드엔 보임)
    log = [{**e, **({"seed": 1} if seed else {})} for e in log_new if key(e) not in have] + [e for e in old if e["d"] >= cut]
    date = max((cl[-1][0] for cl in px.values() if cl), default="")
    return {"updated_at": now_kst().strftime("%Y-%m-%d %H:%M"), "date": f"{date[:4]}-{date[4:6]}-{date[6:]}" if date else "", "min_cap": mn,
            "fetched": sum(1 for v in px.values() if v), "need": len(need), "sec": secs, "wk": [[iso(a), iso(b)] for _, a, b in wk], "phd": [iso(d) for d in days_all[-PH_H:]], "log": log[:300], "wt": wt, **({"mk": mk} if mk else {}), **({"jan": jn} if jn else {})}


def iso(d):
    return f"{d[:4]}-{d[4:6]}-{d[6:]}"


def _safe(f, *a):
    try:
        return f(*a)
    except Exception:  # noqa: BLE001 — 한 종목 일봉 실패는 순위 변화만 빠짐
        return []


def main():
    out = build()
    write_json(DATA / "sector_rank.json", out)
    n_ev = sum(len(s["ev"]) for s in out["sec"])
    print(f"■ 🏁 업종 시총 순위 {out['date']}: {len(out['sec'])}묶음 · 일봉 {out['fetched']}/{out['need']} · 바뀐 것 {n_ev} · 새 기록 {sum(1 for e in out['log'] if e['d'] == now_kst().strftime('%Y-%m-%d'))}")
    for s in out["sec"]:
        for e in s["ev"]:
            print("   ", e["t"])


def _test():
    rows = [{"code": "A", "name": "가", "r0": 1, "r5": 2, "p5": 5.0, "r20": 2, "p20": 9.0}, {"code": "B", "name": "나", "r0": 2, "r5": 1, "p5": -12.0, "r20": 1, "p20": -3.0},
            {"code": "C", "name": "다", "r0": 3, "r5": 4, "p5": 2.0, "r20": 5, "p20": 20.0}, {"code": "D", "name": "라", "r0": 4, "r5": 3, "p5": -1.0, "r20": 3, "p20": -16.0},
            {"code": "E", "name": "마", "r0": 5, "r5": 5, "p5": 0.0, "r20": 4, "p20": -2.0}]
    ev = events(rows, 15)  # 가운데값 1주 0% · 1개월 -2%
    kinds = {(e["typ"], e["code"]) for e in ev}
    assert ("king", "A") in kinds and ("up", "A") not in kinds, ev  # 1등이 됨 = 👑 하나만
    assert ("up", "C") in kinds and ("down", "B") in kinds and ("down", "D") not in kinds, ev  # 나 1주 -12% ≤ 0-10 → 🔴 · 라 1개월 -16% > -2-15 → 조용
    assert next(e for e in ev if e["typ"] == "up" and e["code"] == "C")["pass"] == ["라"]
    assert not events([{**r, "p20": -30.0 - i, "p5": -20.0 + i, "r5": r["r0"], "r20": r["r0"]} for i, r in enumerate(rows)], 15)  # 다 같이 빠지고 순위 그대로면 조용
    D = ["20261119", "20261120", "20261123", "20261127", "20261130", "20261203"]
    assert weeks(D) == [("20261127", "20261130", "20261203"), ("20261120", "20261123", "20261127")], weeks(D)
    assert weeks(D[:4]) == [("20261120", "20261123", "20261127")] and weeks([]) == []  # 금요일로 끝난 주 = 이번 주 하나 (그 앞 기준일이 없음)
    assert weeks(["20261113", "20261130"]) == [("20261113", "20261130", "20261130")]  # 지난주가 통째로 쉼 → 뺌
    assert ranks({"x": 3, "y": 9, "z": 1}) == {"y": 1, "x": 2, "z": 3}
    assert refile({"식품": [("1", "가", 5), ("2", "나", 3)], "제약": [], "테마:9": [("1", "가", 5)]}, {"1": "제약", "2": "없는업종", "3": "제약"}) == {"식품": [("2", "나", 3)], "제약": [("1", "가", 5)], "테마:9": [("1", "가", 5)]}
    # 코스피 전체 순위: 다(150억)는 1주 새 주가 2배 → 그때 75억 = 3위 → 지금 1위 · 우선주는 셈에서 뺌
    MKT.update({"a": "코스피", "b": "코스피", "c": "코스피", "bp": "코스피"})
    ev2 = [("업", {"typ": "up", "h": 5, "code": "c", "name": "다", "r0": 1, "rh": 2, "pass": [], "p": 100.0, "med": 0.0})]
    mrank(ev2, {"a": ("가", 100.0), "b": ("나", 90.0), "bp": ("나우", 95.0), "c": ("다", 150.0)}, {"a": [("1", 10.0)] * 6, "b": [("1", 10.0)] * 6, "c": [("1", 5.0)] * 5 + [("6", 10.0)]}, None)
    assert ev2[0][1]["mr"] == ["코스피", 3, 1] and "다 2위 → 1위 · 코스피 3위 → 1위 (1주" in text("업", ev2[0][1]), ev2
    # 📈 코스피 200·코스닥 150 추세: 3개월→1개월→지금 계속 같은 쪽 + 1주 전에 되돌림 없음 + 3계단·10% 이상
    assert [mk_trend(x) for x in ([30, 20, 18, 15], [15, 18, 20, 30], [30, 20, 25, 15], [30, 31, 20, 15], [10, 9, 9, 8], [None, 20, 18, 15], [150, 145, 142, 140])] == ["up", "down", "", "", "", "", ""]
    cl = lambda *v: [("d", x) for n, x in v for _ in range(n)]  # noqa: E731
    mk, mlog = mk_board({"a": ("가", 100.0), "b": ("나", 90.0), "bp": ("나우", 95.0), "c": ("다", 150.0)}, {"a": cl((61, 10.0)), "b": cl((61, 10.0)), "c": cl((40, 2.5), (15, 6.2), (5, 9.0), (1, 10.0))}, None, {"a"}, None)
    assert mk["코스피"]["rows"] == [{"code": "a", "name": "가", "cap": 100, "rk": [1, 1, 2, 2], "p20": 0.0, "p60": 0.0}] and not mlog and mk["코스닥"]["rows"] == [], mk  # 우리 종목만 (다 는 3→2→1위지만 2계단뿐)
    assert PREF.search("삼성전자우") and PREF.search("현대차2우B") and not PREF.search("우리금융지주") and PREF.search("SK리츠")
    # ⛰ 비중: 지금 60:40 → 그때 (가 값이 절반·다 는 상장 전) 30:(40) = 42.86%
    assert wt_calc({"x": ["a"], "y": ["b", "c"]}, {"a": 60, "b": 30, "c": 10}) == {"x": 60.0, "y": 40.0}
    assert wt_calc({"x": ["a"]}, {"a": 60, "b": 40, "c": 10}, {"a": 0.5, "b": 1.0}) == {"x": 42.86}
    ind = {"업": [("a", "가", 5000.0), ("b", "가우", 2000.0), ("c", "작은", 500.0)], "딴": [("d", "라", 3000.0)]}
    ev_ = {c: (nm, cap) for rows in ind.values() for c, nm, cap in rows}
    w, _, caps = wt_now({"sectors": [{"n": "업", "up": ["업"]}]}, ind, ev_, 1000, {"m": ["2000-01"], "s": {"업": [11.0], "없어진": [1.0]}})
    assert w["m"][0] == "2000-01" and len(w["m"]) == 2 and w["s"] == {"업": [11.0, 70.0]} and "c" not in caps, w  # 우선주 포함 · 500억은 뺌
    # 🧭 섹터 단계: 40일 평평(살짝 아래) → 오르기 시작 3일 = 턴어라운드 → 10일 = 주도주 → 하루 눌림(10일선 아래·20일선 위) = 조정 → 다시 2일 = 2등주 → 급락 = 하락 → 오래 평평 = 횡보
    base = [100 - 0.01 * i for i in range(40)]
    rise = lambda n, a=base: a + [a[-1] * 1.01 ** (i + 1) for i in range(n)]  # noqa: E731
    assert phase(base[:20]) is None and phase(base)["k"] == "flat"
    t3, t10 = phase(rise(3)), phase(rise(10))
    assert (t3["k"], t3["d"], t3["from"]) == ("turn", 3, "flat") and t10["k"] == "lead" and t10["from"] == "turn" and t10["g20"] > t10["g10"] > 0, (t3, t10)
    dip = rise(10) + [rise(10)[-1] * 0.955]
    assert phase(dip)["k"] == "adj" and phase(dip)["from"] == "lead", phase(dip)
    assert phase(dip)["h"][-7:] == ["turn"] + ["lead"] * 5 + ["adj"] and len(phase(rise(40))["h"]) == PH_H, phase(dip)["h"]
    back = rise(2, dip)
    assert phase(back)["k"] == "second" and phase(rise(6, dip))["k"] == "lead", phase(back)
    crash = dip + [dip[-1] * 0.9]
    assert (phase(crash)["k"], phase(crash)["d"]) == ("down", 1) and phase(crash + [crash[-1] - 0.01 * i for i in range(1, 31)])["k"] == "flat"
    assert len(t10["sp"]["c"]) == len(t10["sp"]["m20"]) == 31 and len(phase(rise(40))["sp"]["c"]) == PH_SP
    px_ = {"a": [("1", 10.0), ("2", 11.0), ("3", 12.0)], "b": [("2", 5.0), ("3", 5.0)], "c": [("1", 4.0), ("3", 8.0)]}
    assert sec_index([("a", 120), ("b", 50), ("c", 80)], px_) == ([140.0, 150.0, 200.0], 2)  # b 는 첫날 상장 전이라 뺌 · c 는 쉰 날 앞 종가
    # 🗓 1월 효과: 가 = 1월 10→12 (+20%) · 나 = 그대로 → 2~3월 +50% · 새내기(2월 상장)는 1월에서 뺌 · 1/29(금) = 다음 평일이 2월이라 1월 끝
    J = {"a": [("20261230", 10.0), ("20270129", 12.0), ("20270331", 12.0)], "b": [("20261230", 10.0), ("20270129", 10.0), ("20270331", 15.0)], "n": [("20270210", 5.0), ("20270331", 10.0)]}
    J["KOSPI"] = J["b"]
    mm = {"나": [("b", 100)], "가": [("a", 100), ("n", 900)], "반도체 소부장": [("a", 1)]}
    j3 = jan(mm, J, ["20261230", "20270129", "20270331"])
    assert [(r["n"], r["m"]) for r in j3["rows"]] == [("가", [20.0, 0.0, None]), ("나", [0.0, 50.0, None])] and j3["done"] == 2 and j3["kospi"] == [0.0, 50.0, None], j3
    j1 = jan(mm, {k: v[:2] if k != "n" else [] for k, v in J.items()}, ["20261230", "20270129"])
    assert j1["done"] == 1 and j1["rows"][0]["m"] == [20.0, None, None] and "1등 가 +20%" in jan_log(j1, "d")[0]["t"], j1
    assert jan(mm, J, ["20261230", "20270128"])["done"] == 0 and not jan_log({**j1, "last": "2027-02-20"}, "d") and jan(mm, J, ["20270104"]) is None
    assert "업종 평균 +25%" in jan_log(j3, "d")[0]["t"], jan_log(j3, "d")
    # ⛰ 구간: 10이 12달 + 지금 → 평균·σ 안에서 🔥 과열 칸을 나오면 한 줄, 높음 ↔ 보통처럼 특이 칸이 아니면 조용
    v = [10.0] * 12 + [20.0, 14.0]
    assert wz_zone(v, 20.0)[0] == 0 and wz_zone(v, 14.0)[0] == 1 and wz_zone(v, 10.0)[0] == 2, (wz_zone(v, 20.0), wz_zone(v, 14.0))
    e = wz_events({"s": {"x": [10.0] * 12 + [20.0, 20.0]}}, {"s": {"x": v, "짧음": [1.0, 5.0]}}, "2026-12-05")
    assert len(e) == 1 and (e[0]["rh"], e[0]["r0"]) == (0, 1) and "🔥 과열 → 높음" in e[0]["t"] and "bad" not in e[0], e
    assert not wz_events({"s": {"x": v[:-1] + [14.0]}}, {"s": {"x": v}}, "d")  # 그대로면 조용
    print("ok", [text("화장품", e) for e in ev][:3])


if __name__ == "__main__":
    _test() if "--test" in sys.argv else backfill() if "--backfill" in sys.argv else jan_hist() if "--jan" in sys.argv else main()
