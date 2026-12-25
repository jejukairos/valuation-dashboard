"""🧮 컨센서스 탭 (사용자 12/25 네이버 증권 '종목분석 > 컨센서스' 화면을 내 종목마다: 주가 & EPS · 주가 & 매출/영업이익, 연간·분기, 주재무제표·연결·별도)
① build() — main.py 끝에서: 방금 만든 site/data/stocks/*.json 의 추정치를 날짜별로 cache/cons_day.json 에 쌓고(바뀐 날만) + 지난 1년 월별 추이(cache/cons_hist.json)와 합쳐 site/data/cons/{코드}.json
   새로 받는 자료는 없음 — 이미 받는 표만 씀 (와이즈리포트는 자동 접속을 막아 둔 곳이라 접속을 늘리지 않음, 12/25)
② ofs() — gpe.yml 에서: 별도 재무제표 실적 (OpenDART 공식 자료, 한 번 낸 보고서는 안 바뀌니 다시 안 받음) → site/data/ofs.json"""
import json
import sys

from common import CACHE, DATA, REPORT, load_yaml, now_kst, read_json, write_json

DAY, HIST, OUT, OFS = CACHE / "cons_day.json", CACHE / "cons_hist.json", DATA / "cons", DATA / "ofs.json"
F = ("sales", "op", "ni", "eps", "bps", "per", "pbr", "roe")
OFS_CAP = 400  # 한 번에 새로 받을 보고서 수 (1초에 1개 → 약 7분)


def table(d):
    """stocks/{코드}.json → {"y": {"26": {sales, op, …, est}}, "q": {"26.4Q": {…}}} (한국 억원·원, 미국 달러). 해 이름 = 회계연도가 끝나는 해."""
    kq, us = d.get("kq") or {}, d.get("market") == "US"
    wt = d.get("wt") or {}
    y, q = {k: dict(v) for k, v in (wt.get("y") or {}).items()}, {k: dict(v) for k, v in (wt.get("q") or {}).items()}
    for r in d.get("history") or []:
        k = (r.get("fy_end") or str(r["year"]))[2:4]
        t = y.setdefault(k, {"est": bool(r.get("estimate"))})
        for f in ("eps", "bps", "roe", "ni"):
            if t.get(f) is None and r.get(f) is not None:
                t[f] = r[f]
    if us:
        for e, r in (d.get("qtrs_y") or {}).items():
            t = y.setdefault(e[2:4], {"est": False})
            t.update({f: r.get(k) for f, k in (("sales", "rev"), ("op", "op"), ("ni", "ni")) if r.get(k) is not None})
        for k, c in ((d.get("est") or {}).get("chg") or {}).items():
            y.setdefault(k, {})["est"] = True
            y[k]["eps"] = c["now"]  # 흐름 그림과 같은 야후 값으로
        for k, v in zip(sorted(k for k, t in y.items() if t.get("est")), kq.get("sales_y") or []):
            if v:
                y[k]["sales"] = v
    else:
        for r in kq.get("annual") or []:
            t = y.setdefault(r["q"][:2], {"est": r["est"]})
            t.update({f: r[f] for f in ("sales", "op", "ni") if r.get(f) is not None})
    odd = any("월" in r["q"] for r in kq.get("quarters") or [])  # 1월·7월 결산 회사는 longq 이름(달력 분기)이 달라 겹침 → 안 씀
    for k, r in [] if odd else list((d.get("longq") or {}).items())[-14:]:  # 1년 전 같은 분기와 견줄 옛 분기 (kq 는 6~8분기뿐)
        if r.get("rev") is not None:
            q[k] = {**q.get(k, {}), "est": False, "sales": r["rev"] * (1e6 if us else 1), **({"op": r["op"] * (1e6 if us else 1)} if r.get("op") is not None else {})}
    for r in kq.get("quarters") or []:
        t = q.setdefault(r["q"], {})
        t.update({"est": False, **{f: r[f] for f in ("sales", "op", "ni", "eps") if r.get(f) is not None}})
    for r in kq.get("fwd") or []:
        t = q.setdefault(r["q"].rstrip("E"), {})
        t.update({"est": True, **{f: r[f] for f in ("sales", "op", "ni", "eps") if r.get(f) is not None}})
    return {"y": dict(sorted(y.items())), "q": dict(sorted(q.items(), key=lambda x: (x[0][:2], int("".join(c for c in x[0][3:] if c.isdigit()) or 0))))}


def record(H, code, day, tb):
    """추정치 칸만, 앞 기록과 값이 달라진 날만 한 점 — H[코드][y|q][기간][항목] = [[날짜, 값], …]."""
    for g in ("y", "q"):
        for k, r in tb[g].items():
            if not r.get("est"):
                continue
            for f in F:
                if r.get(f) is None:
                    continue
                L = H.setdefault(code, {}).setdefault(g, {}).setdefault(k, {}).setdefault(f, [])
                if L and L[-1][0] == day:
                    L.pop()
                if not L or L[-1][1] != r[f]:
                    L.append([day, r[f]])


def mult(tb, d, o):
    """표의 빈 PER·PBR 채우기: 예상 = 지금 주가, 실적 = 그 회계연도 마지막 달 종가 (수정주가) ÷ EPS·BPS."""
    m = o.get("m") or {}
    px = {t[:5]: c for t, c in zip(m.get("t") or [], m.get("c") or [])}
    end = {(r.get("fy_end") or f"{r['year']}-12")[2:4]: (r.get("fy_end") or f"{r['year']}-12")[2:7] for r in d.get("history") or []}
    for k, r in tb["y"].items():
        p = d.get("price") if r.get("est") else px.get(end.get(k))
        for f, b in (("per", "eps"), ("pbr", "bps")):
            if r.get(f) is None and p and (r.get(b) or 0) > 0:
                r[f] = round(p / r[b], 2)


def merge(mon, day):
    """월별 추이(와이즈리포트 1년 치) + 매일 쌓은 점 → 날짜순 한 줄. 매일 기록이 시작된 뒤로는 매일 기록만."""
    d0 = day[0][0] if day else "9999"
    return [[d, v] for d, v in sorted((mon or {}).items()) if d < d0] + (day or [])


def build():
    H, M = read_json(DAY, {}) or {}, read_json(HIST, {}) or {}
    today, n = now_kst().strftime("%Y-%m-%d"), 0
    OUT.mkdir(exist_ok=True)
    for p in sorted((DATA / "stocks").glob("*.json")):
        d = read_json(p)
        if not d:
            continue
        code, tb = d["code"], table(d)
        record(H, code, today, tb)
        mult(tb, d, read_json(DATA / "ohlc" / f"{d['code']}.json", {}) or {})
        h, tr = H.get(code) or {}, {"y": {}, "q": {}}
        for k in {*(h.get("y") or {}), *(M.get(code) or {})}:
            mon, day = (M.get(code) or {}).get(k) or {}, (h.get("y") or {}).get(k) or {}
            tr["y"][k] = {("sales" if f == "rev" else f): None for f in {*day, *mon} if f != "hl"}
            tr["y"][k] = {f: L for f in tr["y"][k] if (L := merge(mon.get("rev" if f == "sales" else f), day.get(f)))}
            if mon.get("hl"):
                tr["y"][k]["hl"] = mon["hl"]
        tr["q"] = {k: v for k, v in (h.get("q") or {}).items()}
        cur = d.get("currency") if d.get("market") == "US" else "KRW"
        write_json(OUT / f"{code}.json", {"code": code, "at": today, "cur": cur, "pcur": d.get("pcur"), "tb": tb, "tr": tr})
        n += 1
    write_json(DAY, H)
    print(f"  🧮 컨센서스 {n}종목")


# ---------- 별도 재무제표 (OpenDART) ----------
A = {"sales": (("Revenue",), ("매출액", "수익(매출액)", "영업수익", "매출")), "op": (("OperatingIncomeLoss",), ("영업이익", "영업이익(손실)", "영업손익")),
     "ni": (("ProfitLoss",), ("당기순이익", "당기순이익(손실)", "분기순이익", "분기순이익(손실)", "반기순이익", "반기순이익(손실)")),
     "eps": (("BasicEarningsLossPerShare",), ("기본주당이익", "기본주당이익(손실)", "기본주당순이익", "기본주당순이익(손실)", "보통주기본주당이익"))}


def pick(rows, k, fld):
    ids, names = A[k]
    pl = sorted((r for r in rows if r.get("sj_div") in ("IS", "CIS")), key=lambda r: r["sj_div"] != "IS")
    r = next((r for r in pl if r.get("account_id", "").split("_", 1)[-1] in ids), None) or next((r for r in pl if r.get("account_nm", "").replace(" ", "") in names), None)
    try:
        return float(str((r or {}).get(fld) or "").replace(",", ""))
    except ValueError:
        return None


def equity(rows, fld):
    r = next((r for r in rows if r.get("sj_div") == "BS" and r.get("account_id", "").split("_", 1)[-1] == "Equity"), None)
    try:
        return float(str((r or {}).get(fld) or "").replace(",", ""))
    except ValueError:
        return None


def read_report(rows, rc):
    """보고서 하나 → 사업보고서는 {해: …} 3년 치(원), 분기는 이번 분기 3개월 + 누적(4분기 계산용)."""
    if rc == "11011":
        return {i: {**{k: pick(rows, k, f) for k in A}, "eq": equity(rows, f)} for i, f in ((0, "thstrm_amount"), (1, "frmtrm_amount"), (2, "bfefrmtrm_amount"))}
    return {**{k: pick(rows, k, "thstrm_amount") for k in A}, "cum": {k: pick(rows, k, "thstrm_add_amount") for k in A}}


def view(raw):
    """받아 둔 보고서들 → {"y": {"25": {sales, op, ni (억원), eps, roe}}, "q": {"26.3Q": …}}."""
    u = lambda k, v: None if v is None else v if k == "eps" else round(v / 1e8, 1)  # noqa: E731
    yr = {}
    for key in sorted(raw):
        yy, rc = key.split("_")
        if rc == "11011" and raw[key]:
            for i, r in raw[key].items():
                if any(v is not None for v in r.values()):
                    yr[int(yy) - int(i)] = r
    y = {}
    for yy, r in sorted(yr.items()):
        pe, ce = (yr.get(yy - 1) or {}).get("eq"), r.get("eq")
        y[str(yy)[2:]] = {**{k: u(k, r.get(k)) for k in A}, "roe": round(r["ni"] / ((pe + ce) / 2) * 100, 2) if None not in (pe, ce, r.get("ni")) and pe + ce > 0 else None}
    q = {}
    for key in sorted(raw):
        yy, rc = key.split("_")
        r = raw[key]
        if not r or rc not in ("11013", "11012", "11014"):
            continue
        q[f"{yy[2:]}.{ {'11013': 1, '11012': 2, '11014': 3}[rc] }Q"] = {k: u(k, r.get(k)) for k in A}
        if rc == "11014" and yr.get(int(yy)):
            a = yr[int(yy)]
            q[f"{yy[2:]}.4Q"] = {k: u(k, a[k] - r["cum"][k]) if None not in (a.get(k), r["cum"].get(k)) else None for k in A}
    return {"y": y, "q": dict(sorted(q.items()))}


def ofs():
    """한국 종목마다 사업보고서 2개(= 6년 치) + 지난해 3분기부터의 분기보고서 — 빠진 것만 OFS_CAP 개까지."""
    from common import HTTP
    from kr_stock import corp_code, dart_key
    C, now, left = read_json(OFS, {}) or {}, now_kst(), OFS_CAP
    raw, y0 = C.setdefault("raw", {}), now.year
    fy = y0 - 1 if now.month >= 4 else y0 - 2
    want = [f"{fy}_11011", f"{fy - 3}_11011", *(f"{fy}_{rc}" for rc in ("11014", "11012", "11013")), *(f"{fy + 1}_{rc}" for rc in ("11014", "11012", "11013"))]
    sy, seen = load_yaml("stocks.yaml"), set()
    for h in [x for k in ("holdings", "watchlist", "joint") for x in (sy.get(k) or [])]:
        code = str(h["code"])
        if h.get("market", "KR").upper() != "KR" or code in seen or h.get("data_code"):
            continue
        seen.add(code)
        R = raw.setdefault(code, {})
        for key in want:
            if key in R or left <= 0:
                continue
            yy, rc = key.split("_")
            left -= 1
            try:
                j = HTTP.get("https://opendart.fss.or.kr/api/fnlttSinglAcntAll.json", tries=2,
                             params={"crtfc_key": dart_key(), "corp_code": corp_code(code), "bsns_year": yy, "reprt_code": rc, "fs_div": "OFS"}).json()
            except Exception as e:  # noqa: BLE001 - 이 보고서만 다음에 다시
                REPORT.block("별도 재무제표", f"{h['name']} {key}: {type(e).__name__}")
                continue
            if j.get("status") == "000":
                R[key] = read_report(j["list"], rc)
            elif j.get("status") == "013" and int(yy) < y0 - 1:  # 상장 전 → 다시 안 받음. 최근 것은 아직 안 냈을 수 있음
                R[key] = {}
            elif j.get("status") not in ("000", "013"):  # 하루 한도 초과 등
                REPORT.block("별도 재무제표", f"DART {j.get('status')}")
                left = 0
    # 새해가 되면 안 쓰는 옛 보고서도 그대로 둠 (한 줄이라 작음)
    C["stocks"] = {c: v for c, R in raw.items() if (v := view(json.loads(json.dumps(R))))["y"]}
    C["at"] = now.strftime("%Y-%m-%d %H:%M")
    write_json(OFS, C)
    print(f"  별도 재무제표 {len(C['stocks'])}종목 · 새로 받은 보고서 {OFS_CAP - left}개")


def test():
    H = {}
    d = {"code": "1", "market": "KR", "history": [{"year": 2025, "eps": 10, "bps": 100, "estimate": False}, {"year": 2026, "eps": 12, "bps": 110, "estimate": True}],
         "kq": {"annual": [{"q": "25", "est": False, "sales": 5}, {"q": "26E", "est": True, "sales": 6, "op": 1}], "quarters": [{"q": "26.3Q", "sales": 2}], "fwd": [{"q": "26.4QE", "sales": 3, "eps": 4}]}}
    t = table(d)
    assert t["y"]["26"] == {"est": True, "eps": 12, "bps": 110, "sales": 6, "op": 1} and t["q"]["26.4Q"] == {"est": True, "sales": 3, "eps": 4} and not t["q"]["26.3Q"]["est"], t
    record(H, "1", "2026-12-01", t)
    record(H, "1", "2026-12-02", t)  # 값이 그대로면 점을 안 늘림
    t["y"]["26"]["op"] = 2
    record(H, "1", "2026-12-03", t)
    assert H["1"]["y"]["26"]["op"] == [["2026-12-01", 1], ["2026-12-03", 2]] and "25" not in H["1"]["y"] and "26.3Q" not in H["1"]["q"], H
    assert merge({"2026-11-28": 0.5, "2026-12-02": 9}, H["1"]["y"]["26"]["op"]) == [["2026-11-28", 0.5], ["2026-12-01", 1], ["2026-12-03", 2]]
    us = table({"code": "N", "market": "US", "history": [{"year": 2026, "fy_end": "2027-01-25", "eps": 9.6, "estimate": True}], "qtrs_y": {"2026-01-25": {"rev": 200, "op": 100}},
                "est": {"chg": {"27": {"now": 9.65}}}, "kq": {"sales_y": [300], "quarters": [{"q": "26.10월", "eps": 2}, {"q": "26.7월", "eps": 1}]}})
    assert us["y"] == {"26": {"est": False, "sales": 200, "op": 100}, "27": {"est": True, "eps": 9.65, "sales": 300}} and list(us["q"]) == ["26.7월", "26.10월"], us
    t = {"y": {"25": {"est": False, "eps": 10, "bps": 0}, "26": {"est": True, "eps": 20, "bps": 50}}}
    mult(t, {"price": 100, "history": [{"year": 2025}, {"year": 2026}]}, {"m": {"t": ["25-12-31"], "c": [80]}})
    assert t["y"] == {"25": {"est": False, "eps": 10, "bps": 0, "per": 8.0}, "26": {"est": True, "eps": 20, "bps": 50, "per": 5.0, "pbr": 2.0}}, t
    row = lambda sj, i, nm, **k: {"sj_div": sj, "account_id": "ifrs-full_" + i, "account_nm": nm, **k}  # noqa: E731
    ann = [row("IS", "Revenue", "매출액", thstrm_amount="1,000,000,000", frmtrm_amount="800000000"), row("IS", "ProfitLoss", "당기순이익", thstrm_amount="100000000"),
           row("BS", "Equity", "자본총계", thstrm_amount="1100000000", frmtrm_amount="900000000")]
    q3 = [row("IS", "Revenue", "매출액", thstrm_amount="300000000", thstrm_add_amount="700000000")]
    v = view({"2025_11011": read_report(ann, "11011"), "2025_11014": read_report(q3, "11014")})
    assert v["y"]["25"] == {"sales": 10.0, "op": None, "ni": 1.0, "eps": None, "roe": 10.0} and v["q"]["25.4Q"]["sales"] == 3.0 and v["q"]["25.3Q"]["sales"] == 3.0, v
    print("ok")


if __name__ == "__main__":
    {"--test": test, "ofs": ofs}.get((sys.argv[1:] or [""])[0], build)()
