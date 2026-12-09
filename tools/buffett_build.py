"""🧓 버핏 주주서한 → 주제별 조각 번호 (site/data/buffett.json) + 연도별 원문 조각 (transcripts/bf-연도.txt → 암호 파일).

원문은 PC 에만 (~/.vd-buffett/txt/연도.txt, 1977~2024 버크셔 공식 사이트 · 저작권이라 공개 저장소에 안 올림).
쓰기:
  .venv/Scripts/python.exe -X utf8 tools/buffett_build.py          # buffett.json + transcripts/bf-*.txt
  node tools/irnote_seal.mjs bf-1977 bf-1978 ...                    # 암호 파일 site/data/irnote/bf-*.bin (도구가 마지막에 명령을 찍어 줌)
  .venv/Scripts/python.exe -X utf8 tools/buffett_build.py --test   # 조각 나누기·점수 자체 점검
서버(functions/_middleware.js /buffett)는 조각 번호로 암호 파일을 풀어 그 조각만 Claude 에게 보냄.
"""
import json, re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "collector"))
from common import load_yaml, write_json, now_kst  # noqa: E402

TXT = Path.home() / ".vd-buffett" / "txt"
SEP = "\n\n⁂\n\n"  # 서버가 이 글자로 조각을 나눔 (_middleware.js 와 같아야 함)
PER_TOPIC, PER_YEAR = 12, 2  # 주제마다 조각 12개까지, 한 해에서 2개까지 (여러 해에 고르게)


def chunks(t, lo=700, hi=1600):
    """빈 줄 = 문단. PDF 는 줄마다 끊겨 있어서 한 줄 바꿈은 띄어쓰기로. 짧은 문단은 이어 붙이고 긴 문단은 문장에서 자름."""
    paras = [re.sub(r"\s*\n\s*", " ", p).strip() for p in re.split(r"\n\s*\n", t)]
    out, cur = [], ""
    for p in filter(None, paras):
        while len(cur) + len(p) > hi:  # 아주 긴 문단은 남은 자리 안쪽 마지막 문장 끝에서 자름
            room = max(hi - len(cur) - 2, lo // 2)
            cut = p.rfind(". ", 0, room)
            cut = cut if cut > 0 else room - 1
            out.append((cur + " " + p[:cut + 1]).strip() if cur else p[:cut + 1]); cur, p = "", p[cut + 1:].strip()
        cur = (cur + "\n\n" + p).strip() if cur else p
        if len(cur) >= lo:
            out.append(cur); cur = ""
    if cur:
        out.append(cur) if not out or len(cur) > 200 else out.__setitem__(-1, out[-1] + "\n\n" + cur)
    return out


def score(text, pats):
    """첫 규칙(그 주제의 대표 말: Mr. Market·circle of competence 등)은 3배."""
    return sum((3 if j == 0 else 1) * len(p.findall(text)) for j, p in enumerate(pats))


def pick(cands, n=PER_TOPIC, per_year=PER_YEAR):
    """점수 높은 순으로, 한 해에서 per_year 개까지."""
    seen, out = {}, []
    for s, y, i in sorted(cands, key=lambda x: (-x[0], -x[1], x[2])):
        if s <= 0 or seen.get(y, 0) >= per_year: continue
        seen[y] = seen.get(y, 0) + 1; out.append([y, i])
        if len(out) >= n: break
    return out


def build():
    cfg = load_yaml("buffett.yaml")
    years = sorted(int(p.stem) for p in TXT.glob("*.txt"))
    assert years, f"원문이 없어요: {TXT}"
    C = {y: chunks((TXT / f"{y}.txt").read_text(encoding="utf-8")) for y in years}
    tops = {}
    for k, t in cfg["topics"].items():
        pats = [re.compile(r, re.I) for r in t["re"]]
        cands = [(score(c, pats), y, i) for y, L in C.items() for i, c in enumerate(L)]
        refs = pick(cands)
        hits = {}
        for s, y, _ in cands:
            hits[y] = hits.get(y, 0) + s
        tops[k] = {"ko": t["ko"], "refs": refs, "years": [y for y, _ in sorted(hits.items(), key=lambda x: -x[1])[:3]]}
        assert refs, f"주제 {k}: 맞는 조각이 없어요"
    for r in cfg["rules"]:
        assert r["k"] in tops, f"원칙 {r['k']} 의 주제가 topics 에 없어요"
        r["years"] = sorted(tops[r["k"]]["years"])
    out = ROOT / "transcripts"; out.mkdir(exist_ok=True)
    for y, L in C.items():
        with open(out / f"bf-{y}.txt", "w", encoding="utf-8", newline="\n") as fp:  # 윈도에서도 \n 그대로 (서버가 SEP 로 나눔)
            fp.write(SEP.join(L))
    write_json(ROOT / "site" / "data" / "buffett.json", {
        "updated_at": now_kst().strftime("%Y-%m-%d"),
        "src": f"버크셔 해서웨이 주주서한 {years[0]}~{years[-1]} (berkshirehathaway.com/letters) — 원문은 PC 에만, 여기엔 조각 번호만",
        "url": "https://www.berkshirehathaway.com/letters/letters.html",
        "n": {str(y): len(L) for y, L in C.items()},
        "rules": cfg["rules"], "topics": tops, "ind": cfg.get("ind") or {},
    })
    print("조각", sum(len(L) for L in C.values()), "개 ·", len(years), "년 · 주제", len(tops))
    for k, t in tops.items():
        print(f"  {k:12s} {t['years']} · {len(t['refs'])}개")
    print("암호 파일:", "node tools/irnote_seal.mjs " + " ".join(f"bf-{y}" for y in years))


if __name__ == "__main__":
    if "--test" in sys.argv:
        t = "Short para.\n\nAnother line\nwrapped here.\n\n" + ("Long sentence here. " * 120)
        L = chunks(t, lo=100, hi=400)
        assert all(len(c) <= 420 for c in L), [len(c) for c in L]
        assert "Another line wrapped here." in L[0], L[0]
        assert pick([(3, 1990, 0), (5, 1990, 1), (4, 1990, 2), (1, 1991, 0), (0, 1992, 0)], n=5, per_year=2) == [[1990, 1], [1990, 2], [1991, 0]]
        assert score("Mr. Market was fearful; MR. MARKET", [re.compile(r"Mr\. Market", re.I), re.compile("fearful")]) == 7
        print("ok")
    else:
        build()
