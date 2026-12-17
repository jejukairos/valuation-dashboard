"""🔎 네이버 검색 트렌드 — HIFU(고강도 초음파) 리프팅 장비 (사용자 12/17: 에이피알 메디큐브 '맥스트리' vs 울쎄라·슈링크·슈링크유니버스·지코어,
BRILLER 글처럼 여성만) → site/data/naver_trend.json → 에이피알 상세 💄 아마존 순위 아래 (app.js ntrHTML)
네이버 데이터랩 검색어 트렌드 공식 API (developers.naver.com · 하루 1,000번 무료) — GitHub Secrets NAVER_ID·NAVER_SECRET 이 있어야 받음, 없으면 건너뜀.
값 = 그 기간·그 묶음 안에서 가장 많이 검색된 날 = 100 인 비율 (검색 수가 아님) → 매번 최근 120일을 통째로 다시 받음 (쌓지 않음).
snap = 사용자가 보낸 데이터랩 그림을 눈으로 읽은 값 (키가 생기기 전 자리) — 다시 받아도 그대로 둠. .github/workflows/gpe.yml 평일 두 번."""
import os
import sys
from datetime import date, timedelta

from common import DATA, HTTP, REPORT, now_kst, read_json, write_json

KW = ["맥스트리", "울쎄라", "슈링크", "슈링크유니버스", "지코어"]  # 5개 = API 한 번에 넣을 수 있는 최대 묶음 수
URL = "https://openapi.naver.com/v1/datalab/search"


def body(end, gender="", days=120):
    b = {"startDate": (end - timedelta(days=days)).isoformat(), "endDate": end.isoformat(), "timeUnit": "date",
         "keywordGroups": [{"groupName": k, "keywords": [k]} for k in KW]}
    return {**b, "gender": gender} if gender else b


def parse(js):
    """API 답 → {키워드: [[날짜, 값]]} — 검색이 거의 없는 날은 답에서 빠져서 0 으로 채움 (모든 키워드가 같은 날짜 줄)."""
    days = sorted({p["period"] for r in js["results"] for p in r["data"]})
    out = {}
    for r in js["results"]:
        m = {p["period"]: round(p["ratio"], 2) for p in r["data"]}
        out[r["title"]] = [[d, m.get(d, 0)] for d in days]
    return out


def collect():
    i, s = os.environ.get("NAVER_ID"), os.environ.get("NAVER_SECRET")
    if not (i and s):
        return None
    end, h = now_kst().date() - timedelta(days=1), {"X-Naver-Client-Id": i, "X-Naver-Client-Secret": s, "Content-Type": "application/json"}  # 데이터랩 = 어제까지
    got = {}
    for g in ("f", ""):  # f = 여성만 (BRILLER 글 잣대) · "" = 전체 (제이퀀트 그림 잣대)
        r = HTTP.s.post(URL, json=body(end, g), headers=h, timeout=30)
        r.raise_for_status()
        got[g or "all"] = parse(r.json())
    if len(got["f"].get("맥스트리") or []) < 30:
        raise RuntimeError("날짜가 너무 적음")
    return got


if __name__ == "__main__":
    if sys.argv[1:] == ["--test"]:
        js = {"results": [{"title": "맥스트리", "data": [{"period": "2026-12-15", "ratio": 28.1234}]},
                          {"title": "울쎄라", "data": [{"period": "2026-12-14", "ratio": 70}, {"period": "2026-12-15", "ratio": 74}]}]}
        assert parse(js) == {"맥스트리": [["2026-12-14", 0], ["2026-12-15", 28.12]], "울쎄라": [["2026-12-14", 70], ["2026-12-15", 74]]}, parse(js)
        b = body(date(2026, 12, 16), "f")
        assert b["gender"] == "f" and b["startDate"] == "2026-08-18" and len(b["keywordGroups"]) == 5 and "gender" not in body(date(2026, 12, 16))
        print("ok")
    else:
        old = read_json(DATA / "naver_trend.json", {}) or {}
        try:
            got = collect()
            if got is None:
                print("  네이버 데이터랩 키(NAVER_ID·NAVER_SECRET) 없음 — 건너뜀")
            else:
                write_json(DATA / "naver_trend.json", {**old, "updated_at": now_kst().strftime("%Y-%m-%d %H:%M"), "kw": KW, **got,
                                                        "src": "네이버 데이터랩 검색어 트렌드 (공식 API) · 일별 · 그 기간 최고 = 100"})
                print(f"  검색 트렌드 {len(got['f']['맥스트리'])}일 · 마지막 {got['f']['맥스트리'][-1]}")
        except Exception as e:  # noqa: BLE001 - 못 받으면 어제 파일 그대로 (화면엔 날짜가 보임)
            REPORT.block("네이버 검색 트렌드", str(e)[:80])
            print("  네이버 검색 트렌드 실패:", e)
