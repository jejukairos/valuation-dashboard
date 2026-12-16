"""🤖 AI 3사 매출 속도계(ARR) · 토큰 사용량 — 나쁜양파(t.me/Badonions) 주간 추정 글을 읽어 쌓음 (사용자 12/15 "ARR 계속 올려줘 · 토큰 데이터도 다 트래킹 · 뉴스랑 크로스체크").

글 모양 (공개 미리보기):
  '26년 12월 14일 | Anthropic + OpenAI + Gemini 합산 ARR $164.49B 추정 | 추정 범위: $147.80B~$188.73B | 4주 증가율: +9.44% (2026-12-14) | 2026-12-31 예측: $157.23B'
  'Token Usage (OpenRouter) | 26년 12월 13일 | - 12월 7~13일 주간 사용량: 252.60T tokens | - YoY +4,275.73%'
  'AI 에이전트 주간 토큰 (OpenRouter, 12/13 주) | Claude Code 20.7조 (4주 +31%) | Muse 모델 12.7조 (+124%) …'
  '26년 12월 4일 토큰 단가 지수: 32.62 전주 대비: +0.60%' · 'LLM Token Expenditure Index | 26년 12월 11일 | - WoW +27.84%'
→ cache/ai_arr.json (전부 쌓음) · site/data/ai_arr.json = 카드 한 장 (app.js keyCard 모양 그대로) · 보도·공시 숫자는 keychart.yaml ipo 오픈AI 그림과 비교 줄.
"""
import re
import sys

import pandas as pd

from common import CACHE, DATA, load_yaml, now_kst, read_json, write_json
from tg_reports import search

CH, FX_NOTE = "Badonions", "https://badonion.co.kr/ai-revenue"
CO = {"Anthropic + OpenAI + Gemini 합산": "합산", "Anthropic": "앤트로픽", "OpenAI": "오픈AI", "Google (Gemini)": "구글 제미나이"}
DAY = r"(\d{2})년\s*(\d{1,2})월\s*(\d{1,2})일"
f = lambda s: float(s.replace(",", ""))  # noqa: E731


def ymd(m):
    return f"20{m[0]}-{int(m[1]):02d}-{int(m[2]):02d}"


def parse(t, d_post):
    """글 하나 → [(종류, 키, 값 dict)] (모르는 글은 [])."""
    t = t.replace("\xa0", " ")
    out = []
    if (m := re.search(DAY + r"[\s|]*(" + "|".join(map(re.escape, CO)) + r")\s*ARR:?\s*\$([\d.,]+)B", t)):
        v = {"d": ymd(m.groups()[:3]), "co": CO[m[4]], "v": f(m[5])}
        if (r := re.search(r"추정 범위:\s*\$([\d.,]+)B\s*~\s*\$([\d.,]+)B", t)):
            v.update(lo=f(r[1]), hi=f(r[2]))
        if (g := re.search(r"4주 증가율:\s*([+-]?[\d.,]+)%(?:\s*\((\d{4}-\d{2}-\d{2})\))?", t)):
            v.update(g4=f(g[1]), **({"g4d": g[2]} if g[2] else {}))
        if (p := re.search(r"(\d{4}-\d{2}-\d{2}) 예측:\s*\$([\d.,]+)B", t)):
            v.update(pd=p[1], pv=f(p[2]))
        out.append(("arr", f"{v['d']}|{v['co']}", v))
    if "Token Usage" in t and (m := re.search(r"(\d{1,2})월\s*(\d{1,2})일?\s*~\s*(?:(\d{1,2})월\s*)?(\d{1,2})일 주간 사용량:\s*([\d.,]+)T", t)):
        mo, y = int(m[3] or m[1]), int(d_post[:4])
        y -= mo > int(d_post[5:7])  # 1월 초 글이 12월 주를 말할 때
        v = {"wk": f"{y}-{mo:02d}-{int(m[4]):02d}", "v": f(m[5])}
        if (yy := re.search(r"주간 사용량:\s*[\d.,]+T tokens\s*[|\s-]*YoY\s*([+-][\d.,]+)%", t)):
            v["yoy"] = f(yy[1])
        out.append(("tok", v["wk"], v))
    if (m := re.search(r"AI 에이전트 주간 토큰 \(OpenRouter,\s*(\d{1,2})/(\d{1,2}) 주\)", t)):
        mo, y = int(m[1]), int(d_post[:4])
        y -= mo > int(d_post[5:7])
        rows = [{"n": a.strip(), "v": f(b), "g4": f(c)} for a, b, c in re.findall(r"(?m)^\s*([^\n|*]{2,30}?)\s+([\d.]+)조\s*\((?:4주\s*)?([+-][\d.]+)%\)", t)]
        if rows:
            out.append(("agents", f"{y}-{mo:02d}-{int(m[2]):02d}", {"wk": f"{y}-{mo:02d}-{int(m[2]):02d}", "rows": rows}))
    if (m := re.search(DAY + r"\s*토큰 단가 지수:\s*([\d.]+)\s*[|\s]*전주 대비:\s*([+-][\d.]+)%", t)):
        out.append(("px", ymd(m.groups()[:3]), {"d": ymd(m.groups()[:3]), "v": f(m[4]), "wow": f(m[5])}))
    if "Token Expenditure Index" in t and (m := re.search(DAY + r"[\s|-]*WoW\s*([+-][\d.]+)%", t)):
        out.append(("spend", ymd(m.groups()[:3]), {"d": ymd(m.groups()[:3]), "wow": f(m[4])}))
    # 🏦 12/16 사용자 "무료로 푸는 것 다 최신화": 빅테크·네오클라우드 회사채 신용스프레드 평균 (AI 자금줄 경고 지표)
    if (m := re.search(r"(하이퍼스케일러 4사|네오클라우드·DC 7개) 평균 × SOX.*?신용 (\d{4}-\d{2}-\d{2}).*?평균 신용스프레드:\s*([\d.]+)\s*bp(?:.*?최초 관측 대비:\s*([+-][\d.]+)\s*bp)?", t, re.S)):
        g = "하이퍼스케일러" if m[1].startswith("하이퍼") else "네오클라우드"
        out.append(("cred", f"{m[2]}|{g}", {"d": m[2], "g": g, "v": f(m[3]), **({"dv": f(m[4])} if m[4] else {})}))
    # 🔍 제미나이 지출 비중 (기업 결제 · 개발자 API) — 알파벳
    if (m := re.search(DAY + r".{0,40}?Gemini.{0,30}?기업 결제(?: 지출 비중)?:\s*([\d.]+)%.{0,10}?개발자 API(?: 지출 비중)?:\s*([\d.]+)%", t, re.S)):
        out.append(("gem", ymd(m.groups()[:3]), {"d": ymd(m.groups()[:3]), "ent": f(m[4]), "api": f(m[5])}))
    return out


def reported():
    """keychart.yaml ipo 오픈AI 카드 'ARR — 오픈AI vs 앤트로픽' 그림의 마지막 보도·공시 점 → {회사: (달, 억$)}."""
    for c in (load_yaml("keychart.yaml") or {}).get("ipo") or []:
        for ch in c.get("charts") or []:
            if "ARR" in ch.get("t", "") and ch.get("lines"):
                return {s["n"]: next(((q, v) for q, v in reversed(list(zip(ch["q"], s["v"]))) if v is not None), None) for s in ch["lines"]}
    return {}


def card(H):
    A = sorted(H["arr"].values(), key=lambda x: x["d"])
    last = {co: next((x for x in reversed(A) if x["co"] == co), None) for co in CO.values()}
    won = lambda b: f"약 {b * 1.32333:,.0f}조원"  # noqa: E731 — 1$ ≈ 1,323원 (app.js wonize 와 같은 값)
    L = []
    for co, x in last.items():
        if x:
            L.append(f"{'💰' if co == '합산' else '·'} {co} ARR {x['v']:,.2f}B$ ({won(x['v'])}, {x['d'][5:].replace('-', '/')} 추정)"
                     + (f" · 범위 {x['lo']:,.1f}~{x['hi']:,.1f}B$" if "lo" in x else "") + (f" · 4주 {x['g4']:+.2f}%" if "g4" in x else "")
                     + (f" · {x['pd'][5:].replace('-', '/')} 예측 {x['pv']:,.2f}B$" if "pv" in x else ""))
    rep = reported()
    for co, nm in (("앤트로픽", "앤트로픽"), ("오픈AI", "오픈AI")):
        if (x := last.get(co)) and rep.get(nm):
            q, v = rep[nm]
            L.append(f"🔁 크로스체크 {co}: 보도·공시 마지막 {v / 10:,.0f}B$ ({q}) vs 나쁜양파 {x['v']:,.1f}B$ ({x['d'][5:].replace('-', '/')}) = {(x['v'] * 10 / v - 1) * 100:+.0f}% (직접 계산)")
    T = sorted(H["tok"].values(), key=lambda x: x["wk"])
    if T:
        t = T[-1]
        L.append(f"🔤 OpenRouter 주간 토큰 {t['v']:,.2f}T ({t['wk'][5:].replace('-', '/')} 까지 한 주)" + (f" · 1년 전보다 {t['yoy']:+,.0f}% (약 {t['yoy'] / 100 + 1:,.0f}배)" if "yoy" in t else ""))
    G = sorted(H["agents"].values(), key=lambda x: x["wk"])
    if G:
        L.append(f"🤖 에이전트별 주간 토큰 ({G[-1]['wk'][5:].replace('-', '/')} 주, 4주 합 대비): " + " · ".join(f"{r['n']} {r['v']:g}조 ({r['g4']:+g}%)" for r in G[-1]["rows"]))
    P, S = sorted(H["px"].values(), key=lambda x: x["d"]), sorted(H["spend"].values(), key=lambda x: x["d"])
    if P or S:
        L.append("💲 " + " · ".join(([f"토큰 단가 지수 {P[-1]['v']:g} (전주 {P[-1]['wow']:+g}%, {P[-1]['d'][5:].replace('-', '/')})"] if P else [])
                                    + ([f"LLM 토큰 지출 지수 전주 대비 {S[-1]['wow']:+g}% ({S[-1]['d'][5:].replace('-', '/')})"] if S else [])))
    for g in ("하이퍼스케일러", "네오클라우드"):  # 🏦 회사채 신용스프레드 평균 — 넓어질수록 돈 빌리기 어려움
        C = sorted((x for x in H.get("cred", {}).values() if x["g"] == g), key=lambda x: x["d"])
        if C:
            c, p = C[-1], (C[-2] if len(C) > 1 else None)
            L.append(f"🏦 {g}{' 4사' if g.startswith('하이퍼') else '·DC 7곳'} 회사채 신용스프레드 평균 {c['v']:g}bp ({c['d'][5:].replace('-', '/')})"
                     + (f" · 앞 글 {p['v']:g}bp ({p['d'][5:].replace('-', '/')}) → 지금 {c['v']:g}bp" if p else "") + (f" · 처음 잰 날보다 {c['dv']:+g}bp" if "dv" in c else "")
                     + " — 넓어질수록 돈 빌리기 어려움 (🏭 AI 자금줄 경고 지표)")
    E = sorted(H.get("gem", {}).values(), key=lambda x: x["d"])
    if E:
        e = E[-1]
        L.append(f"🔍 제미나이 지출 비중 ({e['d'][5:].replace('-', '/')} 주): 기업 결제 {e['ent']:g}% · 개발자 API {e['api']:g}%" + (f" (앞 주 {E[-2]['ent']:g}% · {E[-2]['api']:g}%)" if len(E) > 1 else "") + " — 💼 알파벳")
    L.append("⚠ 나쁜양파 자체 모형 추정이라 회사 공식 숫자가 아니에요 (모형에 WSJ 같은 보도 숫자도 들어가 완전히 따로 잰 값은 아님) · 토큰은 OpenRouter 를 거친 양만이라 크기보다 방향으로 · 사고팔라는 신호가 아님")
    charts = []
    ds = sorted({x["d"] for x in A})[-40:]
    if len(ds) >= 2:
        by = {(x["d"], x["co"]): x["v"] for x in A}
        charts.append({"t": "AI 3사 ARR 추정 흐름 (억$, 나쁜양파)", "kind": "line", "u": "억$", "q": [d[5:].replace("-", "/") for d in ds],
                       "lines": [{"n": co, "v": [round(by[(d, co)] * 10) if (d, co) in by else None for d in ds]} for co in CO.values() if any((d, co) in by for d in ds)],
                       "col": ["#7c7c7c", "#d97757", "#10a37f", "#4285f4"],
                       "why": "나쁜양파가 매일·매주 올리는 추정값 (점 = 그날 글) · 합산 = 앤트로픽 + 오픈AI + 제미나이 · 빈칸 = 그날 그 회사 글이 없음",
                       "kid": "ARR 은 '요즘 한 달 매출 × 12' 같은 속도계예요. 세 회사 속도계를 매주 재서, 빨라지는지 느려지는지 보는 그림이에요."})
    if len(T) >= 2:
        charts.append({"t": "OpenRouter 주간 토큰 사용량 (조 개 = T)", "kind": "line", "u": "T", "d": 1, "q": [x["wk"][5:].replace("-", "/") for x in T[-26:]],
                       "lines": [{"n": "주간 토큰", "v": [x["v"] for x in T[-26:]]}], "col": ["#7c5cff"],
                       "why": "OpenRouter(여러 AI 모델을 한 곳에서 쓰게 해 주는 중개 회사)를 거친 양만 · 나쁜양파 'Token Usage' 글",
                       "kid": "토큰은 AI 가 읽고 쓴 글자 조각이에요. 많이 쓸수록 AI 칩·데이터센터가 더 필요해요."})
    if G:
        g = G[-1]
        charts.append({"t": f"AI 에이전트별 주간 토큰 ({g['wk'][5:].replace('-', '/')} 주, 조 개)", "u": "조", "d": 1, "side": True, "q": [r["n"] for r in g["rows"]],
                       "bars": [{"n": "주간 토큰", "v": [r["v"] for r in g["rows"]]}], "col": ["#7c5cff"],
                       "why": "OpenRouter 를 거친 에이전트 앱(코딩 도우미 등) 사용량 · 괄호 % 는 위 글 줄 (최근 4주 합 vs 그 전 4주)",
                       "kid": "클로드 코드·코덱스 같은 'AI 일꾼' 앱이 한 주에 AI 를 얼마나 썼는지예요."})
    d = max([x["d"] for x in A] + [x["wk"] for x in T] + [x["wk"] for x in G] + [""])
    return {"id": "ai-arr", "t": "🤖 AI 3사 매출 속도계(ARR) · 토큰 사용량 — 나쁜양파 추정 (자동)", "d": d, "charts": charts, "lines": L,
            "src": "나쁜양파 BadOnion 텔레그램 (t.me/Badonions) · badonion.co.kr/ai-revenue · 토큰 = OpenRouter datasets (CC BY 4.0) · 보도·공시 비교 = 이 카드 아래 오픈AI 그림 (keychart.yaml ipo)",
            "u": [{"t": "나쁜양파 채널", "u": "https://t.me/Badonions"}, {"t": "AI 매출 추정 페이지", "u": FX_NOTE}]}


def collect():
    H = read_json(CACHE / "ai_arr.json", {}) or {}
    for k in ("arr", "tok", "agents", "px", "spend", "cred", "gem"):
        H.setdefault(k, {})
    cut, n = (now_kst() - pd.Timedelta(days=60)).strftime("%Y-%m-%d"), 0
    for q in ("", "ARR", "Token Usage", "Expenditure", "토큰", "신용스프레드", "Gemini"):  # 채널 검색은 글 낱말로만 걸려서 글 종류마다 따로
        for x in sorted(search(CH, q, cut), key=lambda x: x["id"]):  # 같은 날 숫자를 고친 글이 또 오면 뒤 글이 이김 (제미나이 11/28 18.09 → 16.45)
            for kind, key, v in parse(x["text"], x["d"]):
                v["u"] = f"https://t.me/{x['id']}"
                n += key not in H[kind]
                H[kind][key] = v
    write_json(CACHE / "ai_arr.json", H)
    write_json(DATA / "ai_arr.json", {"updated_at": now_kst().strftime("%Y-%m-%d %H:%M"), "card": card(H)})
    print(f"  나쁜양파 새 숫자 {n}개 · ARR {len(H['arr'])} · 토큰 {len(H['tok'])}주 · 에이전트 {len(H['agents'])}주")


def _test():
    t = "26년 12월 14일\nAnthropic + OpenAI + Gemini 합산 ARR $164.49B 추정\n\n추정 범위: $147.80B~$188.73B\n4주 증가율: +9.44% (2026-12-14)\n2026-12-31 예측: $157.23B"
    assert parse(t, "2026-12-15") == [("arr", "2026-12-14|합산", {"d": "2026-12-14", "co": "합산", "v": 164.49, "lo": 147.8, "hi": 188.73, "g4": 9.44, "g4d": "2026-12-14", "pd": "2026-12-31", "pv": 157.23})]
    assert parse("26년 12월 12일\nOpenAI ARR $50.80B 추정\n4주 증가율: -1.17% (2026-12-07)", "2026-12-13")[0][2]["g4"] == -1.17
    assert parse("26년 12월 10일\n\nAnthropic + OpenAI + Gemini 합산 ARR: $162.38B 추정", "2026-12-11")[0][2]["v"] == 162.38
    assert parse("Token Usage (OpenRouter)\n26년 12월 13일\n\n- 12월 7~13일 주간 사용량: 252.60T tokens\n- YoY +4,275.73%", "2026-12-14") == [("tok", "2026-12-13", {"wk": "2026-12-13", "v": 252.6, "yoy": 4275.73})]
    w = parse("Token Usage (OpenRouter)\n26년 12월 12일\n- 11월 30일~12월 6일 주간 사용량: 236.63T tokens\n- YoY +3,726.75%\n- ※ 12월 7~12일 주간 사용량은 221.46T tokens로 집계 중입니다.", "2026-12-13")
    assert w[0][1] == "2026-12-06" and w[0][2]["v"] == 236.63, w
    a = parse("AI 에이전트 주간 토큰 (OpenRouter, 12/13 주)\n\nClaude Code 20.7조 (4주 +31%)\nMuse 모델 12.7조 (+124%)\nCodex 4.4조 (-1%)\nOpenClaw 1.8조 (-48%)\n\n* Claude Code 마지막 주에 13.3조 → 20.7조로", "2026-12-15")
    assert a[0][1] == "2026-12-13" and [(r["n"], r["v"], r["g4"]) for r in a[0][2]["rows"]] == [("Claude Code", 20.7, 31), ("Muse 모델", 12.7, 124), ("Codex", 4.4, -1), ("OpenClaw", 1.8, -48)], a
    assert parse("26년 12월 4일 토큰 단가 지수: 32.62 전주 대비: +0.60%", "2026-12-11")[0][2] == {"d": "2026-12-04", "v": 32.62, "wow": 0.6}
    assert parse("LLM Token Expenditure Index\n26년 12월 12일\n\n- WoW +21.09%", "2026-12-14")[0][2] == {"d": "2026-12-12", "wow": 21.09}
    assert parse("1월 2일 토큰 글 (12/28 주)", "2027-01-02") == [] and parse("AI 에이전트 주간 토큰 (OpenRouter, 12/27 주)\nClaude Code 21조 (+5%)", "2027-01-02")[0][1] == "2026-12-27"
    cr = parse("하이퍼스케일러 4사 평균 × SOX\nSOX 2026-12-09 · 신용 2026-12-08\n\n평균 신용스프레드: 51.12 bp\n최초 관측 대비: +16.50 bp\nhttps://badonion.co.kr/credit", "2026-12-11")
    assert cr == [("cred", "2026-12-08|하이퍼스케일러", {"d": "2026-12-08", "g": "하이퍼스케일러", "v": 51.12, "dv": 16.5})], cr
    assert parse("네오클라우드·DC 7개 평균 × SOX SOX 2026-12-08 · 신용 2026-12-07  평균 신용스프레드: 388.13 bp 최초 관측 대비: +134.90 bp", "2026-12-10")[0][2]["v"] == 388.13
    assert parse("네오클라우드·DC 7개 평균 × SOX\nSOX 2026-12-14 · 신용 2026-12-11", "2026-12-15") == []  # 숫자 없는 그림 글
    assert parse("😎26년 11월 28일\nGemini 기업 결제: 2.31% · 개발자 API: 16.45%", "2026-12-13")[0][2] == {"d": "2026-11-28", "ent": 2.31, "api": 16.45}
    assert parse("😎 26년 12월 5일 Google · Gemini\n\n기업 결제 지출 비중: 2.50%\n개발자 API 지출 비중: 11.64%", "2026-12-15")[0][2] == {"d": "2026-12-05", "ent": 2.5, "api": 11.64}
    c = card({"arr": {"a": {"d": "2026-12-13", "co": "합산", "v": 164.12}, "b": {"d": "2026-12-14", "co": "합산", "v": 164.49, "g4": 9.44}},
              "tok": {}, "agents": {}, "px": {}, "spend": {}, "cred": {"x": cr[0][2]}, "gem": {}})
    assert any("51.12bp" in x for x in c["lines"]), c["lines"]
    assert c["charts"][0]["lines"][0] == {"n": "합산", "v": [1641, 1645]} and "164.49B$" in c["lines"][0], c
    print("ok")


if __name__ == "__main__":
    _test() if "--test" in sys.argv else collect()
