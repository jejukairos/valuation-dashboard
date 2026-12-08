"""📈 이익 추정치 변화 — 컨센서스를 하루 한 번 cache/est_hist.json 에 쌓아 올라가는지·내려가는지(1일·1주·1개월·3개월) 본다.
한국 = 와이즈리포트 연간 영업이익 추정(억원), 미국 = 야후 연간 EPS 추정($). 미국은 야후가 7·30·60·90일 전 값도 줘서 첫날부터 비교돼요.
사용자가 보낸 다른 출처 숫자(블룸버그 등)는 config/est_seed.yaml 에 적으면 같은 칸에 따로 보여줘요."""
from datetime import timedelta

import yfinance as yf

from common import CACHE, load_yaml, now_kst, read_json, write_json

HIST = CACHE / "est_hist.json"
H = read_json(HIST) or {}
SPANS = (("1일", 1), ("1주", 7), ("1개월", 30), ("3개월", 91), ("6개월", 182), ("1년", 365))
YF = {"1주": "7daysAgo", "1개월": "30daysAgo", "3개월": "90daysAgo"}


def record(code, vals):
    """vals = {"27": 값, ...} — 오늘 날짜 칸을 덮어씀 (하루 여러 번 돌면 마지막 값)."""
    vals = {k: v for k, v in (vals or {}).items() if v is not None}
    if not vals:
        return
    rows = H.setdefault(code, {})
    rows[now_kst().strftime("%Y-%m-%d")] = vals
    for d in sorted(rows)[:-400]:
        del rows[d]
    write_json(HIST, H)  # shortcut: 종목마다 파일을 다시 씀 (작아서 괜찮음) — 느려지면 main 끝에서 한 번만


def _ago(rows, days, today):
    cut = (today - timedelta(days=days)).strftime("%Y-%m-%d")
    ks = [d for d in rows if d <= cut]
    return rows[max(ks)] if ks else None


def _pct(cur, old):
    return round((cur / old - 1) * 100, 2) if cur is not None and old and old > 0 and cur > 0 else None


def us(tkr, annual):
    """야후 eps_trend: 올해·내년 EPS 지금 값 + 7·30·90일 전. 연도 = 마지막 연간 실적 다음 회계연도."""
    t, rows = yf.Ticker(tkr).eps_trend, H.get(tkr) or {}
    # 연간 실적이 비면 지난 기록의 연도 그대로 (12/8 야후 빈 표 → '올해 1년 전'으로 떨어져 1월·6월 결산 회사 라벨이 한 칸 밀렸음)
    # shortcut: 새 회계연도 실적이 막 나온 주에 연간 표까지 비면 한 해 늦은 라벨 — 그땐 info['lastFiscalYearEnd'] 로
    y = int(max(annual)[:4]) if annual else 1999 + int(min(rows[max(rows)])) if rows else now_kst().year - 1
    vals, trend = {}, {}
    for row, fy in (("0y", y + 1), ("+1y", y + 2)):
        if row not in t.index:
            continue
        r, k = t.loc[row], str(fy)[2:]
        vals[k] = round(float(r["current"]), 4) if r["current"] == r["current"] else None
        trend[k] = {nm: float(r[c]) for nm, c in YF.items() if c in r and r[c] == r[c]}
    return vals, trend


def view(code, unit, what, trend=None):
    rows, today = H.get(code) or {}, now_kst()
    if not rows:
        return None
    # 한국: 매일 기록이 쌓이기 전 칸(1개월~1년 전)·흐름 그림 앞부분은 와이즈리포트 '컨센서스 추이'(지난 1년 달마다, cons_trend.py → cache/cons_hist.json)
    mon = {y: v.get("op") or {} for y, v in ((read_json(CACHE / "cons_hist.json") or {}).get(code) or {}).items()} if unit == "억원" else {}
    last = rows[max(rows)]
    chg = {}
    for y in sorted(last):
        ago = {}
        for nm, days in SPANS:
            old = (_ago(rows, days, today) or {}).get(y)
            if old is None and trend and nm in (trend.get(y) or {}):
                old = trend[y][nm]  # 미국: 쌓인 기록이 없으면 야후가 준 과거 값
            if old is None and mon.get(y):
                old = _ago({d: {y: v} for d, v in mon[y].items()}, days, today)
                old = old and old[y]
            if old is not None:
                ago[nm] = [old, _pct(last[y], old)]
        chg[y] = {"now": last[y], "ago": ago}
    pts = {y: sorted({**(mon.get(y) or {}), **{d: v[y] for d, v in rows.items() if v.get(y) is not None}}.items()) for y in sorted(last)}
    return {"unit": unit, "what": what, "since": min(d for p in pts.values() for d, _ in p), "daily": min(rows), "chg": chg,
            "pts": {y: [list(x) for x in p] for y, p in pts.items()},
            "seed": (load_yaml("est_seed.yaml") or {}).get(code)}


def brief(est):
    """카드·방향판용 한 줄: 내년(없으면 마지막 해) 추정치의 1주·1개월·3개월 변화 %."""
    if not est or not est.get("chg"):
        return None
    y = str(now_kst().year + 1)[2:]
    y = y if y in est["chg"] else max(est["chg"])
    a = est["chg"][y]["ago"]
    b = {"y": y, "what": est["what"], **{nm: (a.get(nm) or [None, None])[1] for nm in ("1주", "1개월", "3개월")}}
    # 🔔 새 소식 '얼마에서 얼마로 · 언제' (사용자 12/3 "구체적으로 — 얼마에서 얼마로, 어디에서 내렸는지"): v = [1주 전, 지금] · cd = 마지막으로 숫자가 바뀐 날 · yrs = 해마다 [1주 전, 지금]
    pts = (est.get("pts") or {}).get(y) or []
    cd = next((pts[i][0] for i in range(len(pts) - 1, 0, -1) if pts[i][1] != pts[i - 1][1]), None)
    yrs = {k: [(c["ago"].get("1주") or [None])[0], c["now"]] for k, c in est["chg"].items()}
    return {**b, "sig": signal(b), "v": [(a.get("1주") or [None])[0], est["chg"][y]["now"]], "un": est["unit"], "cd": cd, "yrs": yrs}


def wise_reps(code, n=6):
    """와이즈리포트 '최근 리포트' 표 (네이버 증권 종목분석 > 컨센서스 화면과 같은 곳) → [{d, firm, who, t, sum, rating, tp}] 최신이 위.
    한경 컨센서스 목록에 없는 리포트(요약만 있는 것)도 잡혀요. 어느 증권사가 컨센서스 숫자를 바꿨는지는 공개되지 않아서 '그 무렵 리포트'로 보여 줌."""
    import html
    import re

    from common import HTTP
    t = HTTP.get(f"https://navercomp.wisereport.co.kr/v2/company/c1080001.aspx?cmp_cd={code}", timeout=20, tries=2).text
    return parse_reps(t, n, html, re)


def parse_reps(t, n, html, re):
    """칸마다 class(c1 날짜 · c2 제목·요약 · c3 작성자 · c4 증권사 · c5 의견 · c6 목표가)로 찾음 — 요약(data-content) 안에 <br/> 가 있어 칸을 '>' 로 자르면 깨짐."""
    out, cl = [], lambda s: re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", s or ""))).strip()  # noqa: E731
    g = lambda pat, tr: (re.search(pat, tr, re.S) or [None, ""])[1]  # noqa: E731
    for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", t, re.S):
        d = g(r"class='c1[^']*'>\s*(\d\d/\d\d/\d\d)", tr)
        if not d or 'id="td' not in tr:
            continue
        ti = cl(g(r"class=\"c2[^\"]*\"\s*title='([^']*)'", tr))
        sm = cl(g(r'data-content="(.*?)"\s*id="td\d+"', tr))
        c5, c6 = g(r"class='c5[^']*'>(.*?)</td>", tr), g(r"class='c6[^']*'>(.*?)</td>", tr)
        out.append({"d": f"20{d[:2]}-{d[3:5]}-{d[6:]}", "t": ti[:80], "sum": sm[len(ti):].strip()[:220] if sm.startswith(ti) else sm[:220],
                    "who": cl(g(r"class='c3[^']*' title='([^']*)'", tr)), "firm": cl(g(r"class='c4[^']*' title='([^']*)'", tr)),
                    "rating": cl(g(r"class='first[^']*' title='([^']*)'", c5)), "tp": cl(g(r"class='first[^']*' title='([^']*)'", c6)),
                    "tp_chg": cl(g(r"class='last[^']*' title='([^']*)'", c6))})
        if len(out) >= n:
            break
    return out


def signal(b):
    """변곡점 꼬리표: 상향 중 · 하향 중 · 상향 전환? · 꺾임? · 그대로."""
    w, m = (b or {}).get("1주"), (b or {}).get("1개월")
    if w is None and m is None:
        return None
    w, m = w or 0, m if m is not None else w or 0
    if w > 0.5 and m < -0.5:
        return "🔄 상향 전환?"
    if w < -0.5 and m > 0.5:
        return "⚠ 꺾임?"
    if m >= 1 or (w >= 1 and m >= 0):
        return "📈 상향 중"
    if m <= -1 or (w <= -1 and m <= 0):
        return "📉 하향 중"
    return "➖ 그대로"


if __name__ == "__main__":  # 규칙만 확인
    assert signal({"1주": 3.4, "1개월": 5.1}) == "📈 상향 중"
    assert signal({"1주": -2, "1개월": -4}) == "📉 하향 중"
    assert signal({"1주": 1.2, "1개월": -3}) == "🔄 상향 전환?"
    assert signal({"1주": -1.2, "1개월": 4}) == "⚠ 꺾임?"
    assert signal({"1주": 0.1, "1개월": 0.2}) == "➖ 그대로" and signal({}) is None
    assert _pct(591.3, 571.97) == 3.38 and _pct(5, -1) is None
    import html as _h
    import re as _r
    row = ("<tr>\n<td scope=\"row\" class='c1 center line '>26/11/16</td>\n<td class=\"c2 left line txt \"\n title='확실한 성장'\n data-content=\"확실한 성장\n<br/><span class='comment_text'>▶</span> 채워진 수주잔고\r\n<br/><span class='comment_text'>▶</span> 데이터센터 이상 무\"\n id=\"td0\"\n data-summary=\"\"><a>확실한 성장</a></td>"
           "<td class='c3 left line txt ' title='김세련'><div>김세련</div></td><td class='c4 left line txt ' title='LS'><div>LS</div></td>"
           "<td class='c5 left line txt '><div class='first cut float-right' title='Buy'>Buy</div></td><td class='c6 right line num '><div class='first float-right' title='12,000'>12,000</div><div class='last float-right typ2' title='변동없음'></div></td></tr><tr><td id=\"c0\">요약정보</td></tr>")
    assert parse_reps(row, 6, _h, _r) == [{"d": "2026-11-16", "t": "확실한 성장", "sum": "▶ 채워진 수주잔고 ▶ 데이터센터 이상 무", "who": "김세련", "firm": "LS", "rating": "Buy", "tp": "12,000", "tp_chg": "변동없음"}], parse_reps(row, 6, _h, _r)
    e = {"what": "영업이익", "unit": "억원", "chg": {"26": {"now": 504, "ago": {"1주": [518, -2.7]}}, "27": {"now": 913, "ago": {"1주": [977, -6.55], "1개월": [1011, -9.71]}}},
         "pts": {"27": [["2026-11-20", 977], ["2026-11-26", 977], ["2026-11-27", 913], ["2026-12-03", 913]]}}
    b = brief(e)
    assert b["v"] == [977, 913] and b["cd"] == "2026-11-27" and b["yrs"] == {"26": [518, 504], "27": [977, 913]} and b["un"] == "억원", b
    print("ok")
