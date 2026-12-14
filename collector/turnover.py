"""🏦 국내 증시 하루 평균 거래대금 (사용자 12/14: 현대차증권 '국내 증시 일평균거래대금 추이' 그림 + "증권 산업에 넣고, 추세 데이터에 넣어 계속 트래킹 ·
거래대금이 점점 늘고 반등 신호가 보이면 언급") → site/data/turnover.json
다음 금융 시장 지수 일별 (코스피·코스닥 거래대금, 백만원) — 2024년부터 매번 다시 받으므로 쌓을 필요 없음. ETF·NXT 는 따로 안 셈 (그림의 KRX 막대 쪽).
반등 신호 = 하루 거래대금 20일 평균이 60일 평균 아래에 20거래일 넘게 있다가 위로 올라선 날 (sig.on) → 📡 신호 탭 추세판·🏭 산업 탭 🏦 증권·🔔 새 소식.
.github/workflows/gpe.yml 에서 하루 두 번 (17:20 KST 장 마감 뒤 포함)."""
import sys

from common import DATA, HTTP, REPORT, now_kst, write_json

URL = "https://finance.daum.net/api/market_index/days?page={p}&perPage=100&market={m}&pagination=true"
START = "2024-01-01"


def daily(m):
    """{날짜: 거래대금 조원} — START 까지 페이지를 넘기며."""
    out = {}
    for p in range(1, 15):
        rows = HTTP.get(URL.format(p=p, m=m), headers={"Referer": "https://finance.daum.net/"}, tries=3, timeout=30).json()["data"]
        for r in rows:
            out[r["date"][:10]] = round(r["accTradePrice"] / 1e6, 2)  # 백만원 → 조원
        if not rows or rows[-1]["date"][:10] < START:
            break
    return {d: v for d, v in out.items() if d >= START and v > 0}


def signal(d, n=20, slow=60, below=20):
    """d = [[날짜, 코스피, 코스닥]] 오래된 순 → 20일·60일 평균과 반등 신호 (on = 아래에 below 일 넘게 있다가 위로 올라선 날, 지금도 위일 때만)."""
    t = [a + b for _, a, b in d]
    ma = lambda k, i: sum(t[i - k + 1:i + 1]) / k if i >= k - 1 else None  # noqa: E731
    f, s = [ma(n, i) for i in range(len(t))], [ma(slow, i) for i in range(len(t))]
    on = None
    for i in range(len(t) - 1, slow + below - 1, -1):
        if f[i] > s[i] and f[i - 1] <= s[i - 1]:
            if all(f[j] <= s[j] for j in range(i - below, i)):
                on = d[i][0]
            break
    up = f[-1] > s[-1]
    return {"m20": round(f[-1], 2), "m60": round(s[-1], 2), "up": up, "on": on if up else None}


def collect():
    a, b = daily("KOSPI"), daily("KOSDAQ")
    now = now_kst()
    days = [x for x in sorted(set(a) & set(b)) if x < now.strftime("%Y-%m-%d") or now.hour * 60 + now.minute >= 15 * 60 + 40]  # 장중 값(오늘 아직 덜 찬 날)은 뺌
    if len(days) < 300:
        raise RuntimeError(f"일별이 너무 적음 ({len(days)}일)")
    d = [[x, a[x], b[x]] for x in days]
    by = {}
    for x, p, q in d:
        by.setdefault(x[:7], []).append((p, q))
    m = [[k, round(sum(p for p, _ in v) / len(v), 2), round(sum(q for _, q in v) / len(v), 2), len(v)] for k, v in sorted(by.items())]
    return {"updated_at": now_kst().strftime("%Y-%m-%d %H:%M"), "unit": "조원", "src": "다음 금융 코스피·코스닥 일별 거래대금 (원자료 한국거래소) · ETF·NXT 따로 안 셈",
            "m": m, "d": d[-130:], "sig": signal(d)}


if __name__ == "__main__":
    if sys.argv[1:] == ["--test"]:
        D = lambda v: [[f"d{i:03d}", x, 0] for i, x in enumerate(v)]  # noqa: E731
        s = signal(D([10] * 60 + [5] * 40 + [20] * 15))  # 줄었다가 (20일 평균이 60일 평균 아래 20일 넘게) 다시 늘어남
        assert s["up"] and s["on"] and "d100" <= s["on"] <= "d114", s
        assert signal(D([5] * 60 + [10] * 60))["on"] is None, "계속 늘던 중 = 반등 아님"
        assert signal(D([10] * 60 + [5] * 40 + [20] * 15 + [1] * 30))["on"] is None, "다시 꺾이면 신호 꺼짐"
        print("ok")
    else:
        try:
            out = collect()
            write_json(DATA / "turnover.json", out)
            print(f"  거래대금 {len(out['m'])}달 · 마지막 {out['d'][-1]} · 신호 {out['sig']}")
        except Exception as e:  # noqa: BLE001 - 못 받으면 어제 숫자 그대로 (화면엔 날짜가 보임)
            REPORT.block("국내 증시 거래대금", str(e)[:80])
            print("  거래대금 실패:", e)
