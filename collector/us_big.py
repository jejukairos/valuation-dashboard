"""🇺🇸 내 차트·핀비즈식 '미국 큰 회사' 묶음 (사용자 12/3 "S&P500 100위·나스닥100·다우존스까지 차트 조회") + 🇯🇵 일본 토픽스 시총 1~100위 (12/19) → site/data/us_big.json
네이버 해외 지수 구성 종목 (enrollStocks: .INX 503 · .NDX 101 · .DJI 30, 한국 이름·시가총액) → 시총 큰 순. S&P500 은 100위까지.
code = /px 가 받는 네이버 해외 코드 (나스닥 AAPL.O · 뉴욕은 끝에 점 KO. BRKb.) · 평일 scan.yml (board.py) 에서 같이 돎."""
from common import DATA, HTTP, now_kst, write_json

URL = "https://api.stock.naver.com/index/{}/enrollStocks?page={}&pageSize=100"
LISTS = (("sp", ".INX", 100, 450), ("ndx", ".NDX", None, 95), ("dji", ".DJI", None, 28),
         ("jp", ".TOPX", 100, 1500))  # (열쇠, 네이버 지수, 몇 위까지, 이보다 적게 받으면 실패) · 🇯🇵 jp = 토픽스 약 1,670곳 가운데 시총 1~100위 (사용자 12/19 "일본 TOP100 — 호야·소프트뱅크·키옥시아·TEL 흐름")


def members(ix):
    out = []
    for p in range(1, 20):  # 토픽스 = 100개씩 17쪽
        s = HTTP.get(URL.format(ix, p), timeout=20, tries=2).json().get("stocks") or []
        out += s
        if len(s) < 100:
            break
    return out


def rows(L, top=None):
    """네이버 종목 → 시총 큰 순 [코드, 한국 이름, 티커]."""
    mv = lambda x: float(str(x.get("marketValue") or 0).replace(",", "") or 0)  # noqa: E731
    L = sorted((x for x in L if x.get("reutersCode")), key=mv, reverse=True)[:top]
    return [[x["reutersCode"] if "." in x["reutersCode"] else x["reutersCode"] + ".", x.get("stockName") or x.get("stockNameEng"), x.get("symbolCode")] for x in L]


def main():
    out = {"at": now_kst().strftime("%Y-%m-%d")}
    for k, ix, top, least in LISTS:
        L = members(ix)
        assert len(L) >= least, (ix, len(L))  # 덜 받으면 지난 파일 그대로
        out[k] = rows(L, top)
    write_json(DATA / "us_big.json", out)
    print(f"■ 🇺🇸 미국 큰 회사: S&P500 {len(out['sp'])} · 나스닥100 {len(out['ndx'])} · 다우 {len(out['dji'])} · 🇯🇵 토픽스 {len(out['jp'])}")


if __name__ == "__main__":
    t = rows([{"reutersCode": "BRKb", "stockName": "버크셔", "symbolCode": "BRK.B", "marketValue": "1,000"},
              {"reutersCode": "AAPL.O", "stockName": "애플", "symbolCode": "AAPL", "marketValue": "5,100"}], 5)
    assert t == [["AAPL.O", "애플", "AAPL"], ["BRKb.", "버크셔", "BRK.B"]], t
    main()
