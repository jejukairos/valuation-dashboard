"""📚 리포트 서재 (사용자 12/22 "산업 공부할 때 리포트를 종목별·산업별로 모아 놓고 · 쪽수로 심층 구분 · 증권사·애널리스트·날짜 · 같은 사람 것은 모아서") → site/data/rep_lib.json.
지우지 않고 계속 쌓음 — rep_day.json (텔레그램 채널 7일, PC 매시간 · 쪽수 있음) + reports.json (한경: 내 종목 1년 · 산업 6개월, 쪽수는 산업만) 를 갱신 때마다 합침.
줄 = [날짜, 종목코드, 회사, 업종, 제목, 증권사, 애널리스트, 쪽수, 링크, 표시] · 표시: i 산업 리포트 · n 이닛 · u 대학 · p PDF 링크
링크만 (PDF 파일은 안 올림 — 저작권 · 공개 저장소)."""
import re

from common import DATA, now_kst, read_json, write_json

D, CODE, CO, IND, T, FIRM, WHO, PG, U, F = range(10)


def _core(t):
    """같은 리포트 맞추기용 제목: '삼양식품(003230) ' 같은 앞머리·기호·띄어쓰기 빼고 앞 14자."""
    t = re.sub(r"^[^()]{1,20}\(\d{6}\)\s*", "", t or "")
    return re.sub(r"[\W_]+", "", t)[:14]


def key(r):
    """같은 날 같은 증권사가 같은 종목을 쓴 건 한 리포트 (제목이 채널마다 달라서) · 산업·종목 없는 건 제목으로."""
    return (r[D], r[FIRM], r[CODE]) if r[CODE] and r[FIRM] else (r[D], r[FIRM], _core(r[T]))


def merge(old, new):
    """같은 리포트 → 한 줄: 쪽수 큰 쪽 · PDF 링크가 있는 쪽 · 빈 칸은 채움 · 표시는 합침."""
    out = list(old)
    for i in (CODE, CO, IND, FIRM, WHO):
        out[i] = out[i] or new[i]
    out[PG] = max(old[PG] or 0, new[PG] or 0)
    if "p" in new[F] and "p" not in old[F] or not out[U]:
        out[U] = new[U]
    if len(new[T]) > len(out[T]):
        out[T] = new[T]
    out[F] = "".join(sorted(set(old[F]) | set(new[F])))
    return out


def from_day(J):
    rows = []
    for b in (J or {}).get("days") or []:
        for g in b.get("groups") or []:
            for x in g.get("items") or []:
                tg = x.get("tags") or []
                rows.append([x["d"][:10], x.get("code") or "", x.get("co") or "", x.get("ind") or "", x.get("t") or "", x.get("firm") or "", x.get("who") or "",
                             x.get("pg") or 0, x.get("u") or "", ("i" if not x.get("co") else "") + ("n" if "이닛" in tg else "") + ("p" if x.get("pdf") else "")])
    for x in (J or {}).get("uni") or []:
        rows.append([x["d"][:10], "", "", "", x.get("t") or "", {"yigreport": "YIG (연세대)", "ku_kuvic": "KUVIC (고려대)"}.get(x.get("ch"), x.get("ch") or ""), "",
                     x.get("pg") or 0, x.get("u") or "", "u" + ("p" if x.get("pdf") else "")])
    return rows


def from_hk(R):
    rows = []
    for s in (R or {}).get("stocks") or []:
        if s.get("market") != "KR":
            continue
        for x in s.get("list") or []:
            u = x.get("u") or ""
            rows.append([x["d"][:10], s["code"], s["name"], "", x.get("t") or "", x.get("firm") or "", x.get("who") or "", 0, u, "p" if "downpdf" in u else ""])
    for x in (R or {}).get("industry") or []:
        u = x.get("u") or ""
        rows.append([x["d"][:10], "", "", "|".join(x.get("inds") or []), x.get("t") or "", x.get("firm") or "", x.get("who") or "", x.get("p") or 0, u, "i" + ("p" if "downpdf" in u else "")])
    return rows


def build(prev, new_rows):
    """지난 서재 + 새 줄 → 같은 리포트는 합치고 날짜 최신순 (지난 줄은 절대 안 지움)."""
    lib = {}
    for r in (prev or []) + new_rows:
        if not r[T] or not r[D]:
            continue
        k = key(r)
        lib[k] = merge(lib[k], r) if k in lib else list(r)
    return sorted(lib.values(), key=lambda r: (r[D], r[FIRM], r[T]), reverse=True)


def collect():
    prev = (read_json(DATA / "rep_lib.json", {}) or {}).get("rows") or []
    rows = build(prev, from_day(read_json(DATA / "rep_day.json", {})) + from_hk(read_json(DATA / "reports.json", {})))
    # shortcut: 한 파일에 계속 쌓음 (1년 약 1MB 예상) — 3MB 넘으면 해마다 나눠 담기
    write_json(DATA / "rep_lib.json", {"updated_at": now_kst().strftime("%Y-%m-%d %H:%M"), "cols": ["d", "code", "co", "ind", "t", "firm", "who", "pg", "u", "f"], "rows": rows})
    print(f"📚 리포트 서재 {len(prev)} → {len(rows)}줄 · 심층 10쪽+ {sum(r[PG] >= 10 for r in rows)}")


if __name__ == "__main__":
    a = ["2026-12-21", "003230", "삼양식품", "", "삼양식품(003230) 역대 최대 CAPA", "한화투자증권", "한유정", 0, "https://consensus.hankyung.com/analysis/downpdf?report_idx=1", "p"]
    b = ["2026-12-21", "003230", "삼양식품", "음식료", "역대 최대 수준의 CAPA", "한화투자증권", "", 23, "https://t.me/x/1", "n"]
    c = ["2026-12-21", "", "", "반도체", "반도체 장비 톺아보기", "", "", 17, "https://t.me/c/1/2", "ip"]
    old = ["2026-06-01", "", "", "조선", "조선 전망", "KB증권", "김", 30, "https://a", "ip"]
    L = build([old], [a, b, c, list(c)])
    assert len(L) == 3 and L[-1] == old, L  # 지난 줄 그대로 · 같은 리포트 두 번 → 하나
    m = [r for r in L if r[CODE] == "003230"][0]
    assert m[PG] == 23 and m[U].startswith("https://consensus") and m[IND] == "음식료" and m[WHO] == "한유정" and m[F] == "np", m  # 한경 PDF 링크·쪽수·이닛 합침
    assert _core("삼양식품(003230) 역대 최대 CAPA") == "역대최대CAPA"
    print("ok")
