"""🧓 미국 투자 구루 13F: 유명 투자자(config/gurus.yaml)가 우리 미국 종목을 새로 샀는지·늘렸는지·줄였는지·전부 팔았는지 (사용자 12/9).
SEC EDGAR 13F-HR 만 씀 (분기 끝 45일 안에 공시 → 최대 4.5개월 늦음). SEC 는 요청자 연락처(SEC_CONTACT)를 요구한다.
쓰기: python guru13f.py (→ site/data/guru13f.json) · python guru13f.py --test"""
import os
import sys
import time
import xml.etree.ElementTree as ET
from datetime import date

from common import CACHE, DATA, load_yaml, now_kst, read_json, write_json

STALE_DAYS = 400  # 마지막 13F 가 이보다 오래면 (펀드 닫음 등) 빼고 skipped 에 적음


def parse(xml):
    """infotable XML → {CUSIP: [주식 수, 금액]} + 총액. 같은 CUSIP 줄은 더하고, 풋·콜 옵션·채권(PRN) 줄은 뺌 (주식 보유만)."""
    out, tot = {}, 0.0
    for it in ET.fromstring(xml).iter():
        if not it.tag.endswith("infoTable"):
            continue
        f = {c.tag.split("}")[-1]: (c.text or "").strip() for c in it.iter()}
        if f.get("putCall") or f.get("sshPrnamtType", "SH").upper() != "SH":
            continue
        v, o = float(f.get("value") or 0), out.setdefault(f["cusip"].upper(), [0.0, 0.0])
        o[0] += float(f.get("sshPrnamt") or 0)
        o[1] += v
        tot += v
    return out, tot


def act(now, prev):
    """주식 수로 비교 (금액은 주가 따라 변해서) — ±1% 안이면 그대로."""
    if not now:
        return "전부 팜"
    if not prev:
        return "새로 삼"
    r = now / prev - 1
    return "늘림" if r > 0.01 else "줄임" if r < -0.01 else "그대로"


def _sec(contact):
    import requests
    ua = {"User-Agent": f"personal-valuation-dashboard {contact}", "Accept-Encoding": "gzip, deflate"}
    n = [0]

    def get(url, js=True):  # SEC 공정 사용: 초당 10회 이하 → 0.25초 간격
        time.sleep(0.25)
        n[0] += 1
        r = requests.get(url, headers=ua, timeout=40)
        if r.status_code != 200:
            raise RuntimeError(f"SEC 접속 실패 (HTTP {r.status_code}) {url.rsplit('/', 2)[-2]}")
        return r.json() if js else r.content
    return get, n


def filings(sub):
    """submissions JSON → 최근 두 분기의 원본 13F-HR [(기준일, 공시일, 접수번호)] (같은 분기는 가장 늦게 낸 원본)."""
    r, by = sub["filings"]["recent"], {}
    for form, per, fd, acc in zip(r["form"], r["reportDate"], r["filingDate"], r["accessionNumber"]):
        if form == "13F-HR" and per and (per not in by or fd > by[per][1]):
            by[per] = (per, fd, acc)
    return [by[p] for p in sorted(by, reverse=True)[:2]]


def holdings(get, cik, acc, cus, cache):
    """한 공시의 우리 종목 보유 (cache/guru13f.json 에 접수번호별로 저장 — 이미 받은 공시는 다시 안 받음)."""
    c = cache.get(acc)
    if c and set(cus) <= set(c["cus"]):
        return c
    base = f"https://www.sec.gov/Archives/edgar/data/{cik}/{acc.replace('-', '')}/"
    items = get(base + "index.json")["directory"]["item"]
    xs = [x for x in items if x["name"].lower().endswith(".xml") and x["name"].lower() != "primary_doc.xml"]
    if not xs:
        raise RuntimeError(f"보유 목록 XML 없음 {acc}")
    h, tot = parse(get(base + max(xs, key=lambda x: int(x.get("size") or 0))["name"], js=False))
    cache[acc] = c = {"cus": sorted(set(cus)), "tot": tot, "h": {k: v for k, v in h.items() if k in cus}}
    return c


def collect():
    contact = os.environ.get("SEC_CONTACT")
    if not contact:
        raise RuntimeError("SEC 연락처(SEC_CONTACT)가 없어 13F 생략")
    cfg = load_yaml("gurus.yaml") or {}
    cmap = cfg.get("cusip") or {}
    cus = [c for L in cmap.values() for c in L]
    get, n = _sec(contact)
    cache, t0, today = read_json(CACHE / "guru13f.json", {}), time.time(), now_kst().date()
    G, S, skipped, used = [], {}, [], set()
    for g in cfg.get("gurus") or []:
        try:
            fs = filings(get(f"https://data.sec.gov/submissions/CIK{int(g['cik']):010d}.json"))
            if not fs or (today - date.fromisoformat(fs[0][0])).days > STALE_DAYS:
                skipped.append({"name": g["name"], "why": f"최근 13F 없음 (마지막 {fs[0][0] if fs else '-'})"})
                continue
            now = holdings(get, g["cik"], fs[0][2], cus, cache)
            prev = holdings(get, g["cik"], fs[1][2], cus, cache) if len(fs) > 1 else {"h": {}}
            used.update(f[2] for f in fs)
        except Exception as e:  # 한 곳이 실패해도 나머지는 계속
            skipped.append({"name": g["name"], "why": str(e)[:80]})
            continue
        G.append({"name": g["name"], "en": g["en"], "cik": g["cik"], "period": fs[0][0], "filed": fs[0][1], "prev": fs[1][0] if len(fs) > 1 else None})
        for tk, L in cmap.items():
            a = [sum(now["h"].get(c, [0, 0])[i] for c in L) for i in (0, 1)]
            b = sum(prev["h"].get(c, [0, 0])[0] for c in L)
            if not a[0] and not b:
                continue
            S.setdefault(tk, []).append({"g": g["name"], "period": fs[0][0], "shares": a[0], "value": a[1],
                                         "chg_shares_pct": round((a[0] / b - 1) * 100, 1) if b and a[0] else None,
                                         "act": act(a[0], b), "pct_port": round(a[1] / now["tot"] * 100, 2) if now["tot"] else None})
    for L in S.values():
        L.sort(key=lambda x: -(x["pct_port"] or 0))
    write_json(CACHE / "guru13f.json", {k: cache[k] for k in sorted(used)})  # 지금 쓰는 공시만 남김
    print(f"  13F 구루 {len(G)}곳 · 우리 종목 {len(S)}개 · SEC 요청 {n[0]}번 · {time.time() - t0:.0f}초 · 빠짐 {len(skipped)}")
    return {"updated_at": now_kst().strftime("%Y-%m-%d %H:%M"), "gurus": G, "stocks": S, "skipped": skipped,
            "src": "SEC EDGAR 13F-HR (분기 끝 45일 안에 공시 · 최대 4.5개월 늦음 · 미국 주식 보유만, 공매도·옵션·해외 주식 빠짐 · 주식 수로 비교)"}


def _test():
    x = """<informationTable xmlns="http://www.sec.gov/edgar/document/thirteenf/informationtable">
    <infoTable><nameOfIssuer>NVIDIA CORP</nameOfIssuer><cusip>67066g104</cusip><value>1000</value><shrsOrPrnAmt><sshPrnamt>10</sshPrnamt><sshPrnamtType>SH</sshPrnamtType></shrsOrPrnAmt></infoTable>
    <infoTable><nameOfIssuer>NVIDIA CORP</nameOfIssuer><cusip>67066G104</cusip><value>500</value><shrsOrPrnAmt><sshPrnamt>5</sshPrnamt><sshPrnamtType>SH</sshPrnamtType></shrsOrPrnAmt></infoTable>
    <infoTable><nameOfIssuer>NVIDIA CORP</nameOfIssuer><cusip>67066G104</cusip><value>900</value><shrsOrPrnAmt><sshPrnamt>9</sshPrnamt><sshPrnamtType>SH</sshPrnamtType></shrsOrPrnAmt><putCall>Put</putCall></infoTable>
    <infoTable><nameOfIssuer>APPLE INC</nameOfIssuer><cusip>037833100</cusip><value>2500</value><shrsOrPrnAmt><sshPrnamt>20</sshPrnamt><sshPrnamtType>SH</sshPrnamtType></shrsOrPrnAmt></infoTable>
    </informationTable>"""
    h, tot = parse(x)
    assert h == {"67066G104": [15.0, 1500.0], "037833100": [20.0, 2500.0]} and tot == 4000.0, (h, tot)
    assert [act(*p) for p in [(0, 5), (5, 0), (12, 10), (8, 10), (10.05, 10)]] == ["전부 팜", "새로 삼", "늘림", "줄임", "그대로"]
    sub = {"filings": {"recent": {"form": ["13F-HR", "13F-HR/A", "13F-HR", "13F-HR", "13F-NT"], "reportDate": ["2026-09-30", "2026-09-30", "2026-06-30", "2026-03-31", "2025-12-31"],
                                  "filingDate": ["2026-11-14", "2026-11-20", "2026-08-14", "2026-05-15", "2026-02-14"], "accessionNumber": ["a", "b", "c", "d", "e"]}}}
    assert filings(sub) == [("2026-09-30", "2026-11-14", "a"), ("2026-06-30", "2026-08-14", "c")], filings(sub)
    print("guru13f --test OK")


if __name__ == "__main__":
    if "--test" in sys.argv:
        _test()
    else:
        write_json(DATA / "guru13f.json", collect())
