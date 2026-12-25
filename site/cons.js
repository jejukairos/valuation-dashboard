/* 🧮 컨센서스 탭 (#cons · #cons/코드) — 사용자 12/25 "네이버 증권 컨센서스 화면을 보유 종목마다, 연간·분기 · 매출액·영업이익 · 주재무제표·연결·별도 나눠서"
   왼쪽 = 주가 & EPS · 오른쪽 = 주가 & 고른 항목. 빨강 = 증권사 예상(왼쪽 눈금) · 초록 = 주가 · 파랑 = 목표주가(오른쪽 눈금)
   자료 = data/cons/{코드}.json (collector/consensus.py) + 주가 = dashboard.json 1년 일봉 + 목표주가 = 리포트 탭이 쓰는 목록(repMerge) + 별도 = data/ofs.json (DART) */
const CS = { grp: "보유", code: "", per: "y", term: "", item: "op", fs: "main", all: false }, CS_D = {};
let CS_OFS = null, CS_SEQ = 0;
const CS_IT = { sales: "매출액", op: "영업이익", ni: "당기순이익", eps: "EPS", per: "PER", bps: "BPS", pbr: "PBR", roe: "ROE" };
const csAt = (L, d) => { let v = null; for (const [t, x] of L || []) { if (t > d) break; v = x; } return v; };  // 그날까지 마지막 값
const csFmt = (it, cur) => (it === "per" || it === "pbr" ? (v) => n(v, it === "per" ? 1 : 2) + "배" : it === "roe" ? (v) => n(v, 1) + "%"
  : it === "eps" || it === "bps" ? (cur.px === "KRW" ? (v) => n(v, 0) + "원" : (v) => estFx(v, cur.px === "JPY" ? "엔" : cur.px === "EUR" ? "€" : "$")) : cur.co === "KRW" ? kqFmt : (v) => qMoney(v, true));
const csPx = (p) => (p === "KRW" ? (v) => (Math.abs(v) >= 1e5 ? n(v / 1e4, Math.abs(v) >= 1e6 ? 0 : 1) + "만" : n(v, 0)) : p === "JPY" ? (v) => n(v, 0) + "엔" : (v) => "$" + n(v, v < 100 ? 1 : 0));
const csStock = (code) => DASH.stocks.find((c) => c.code === code);
async function csLoad(code) {
  if (!(code in CS_D)) { try { const r = await fetch(`data/cons/${code}.json?v=${encodeURIComponent(DASH.updated_at)}`); CS_D[code] = r.ok ? await r.json() : null; } catch (_) { CS_D[code] = null; } }
  return CS_D[code];
}
// 목표주가 평균 = 증권사마다 최근 3개월(92일) 안 마지막 목표가의 평균 — 네이버(에프앤가이드)와 같은 방식이지만 우리가 모은 리포트만이라 조금 다름
function csTarget(code, px) {
  const L = repMerge(code, REPS?.stocks?.find((x) => x.code === code)).filter((x) => x.tp > px / 8 && x.tp < px * 8).map((x) => [x.d, fKey(x.firm), x.tp]).sort((a, b) => a[0].localeCompare(b[0]));
  return (d) => { const from = new Date(Date.parse(d) - 92 * 864e5).toISOString().slice(0, 10), m = {}; for (const [t, f, v] of L) if (t <= d && t >= from) m[f] = v; const v = Object.values(m); return v.length ? { v: v.reduce((a, b) => a + b, 0) / v.length, n: v.length } : null; };
}
const csTerms = (d, per) => Object.keys(d.tb[per]).filter((k) => d.tb[per][k].est && d.tr[per]?.[k]);
function csTerm(d, per) { const T = csTerms(d, per); return T.includes(CS.term) ? CS.term : T[per === "y" && new Date().getMonth() >= 9 ? Math.min(1, T.length - 1) : 0]; }  // 10월부터는 내년 예상을 먼저
const csTermL = (d, per, k) => (per === "y" ? `20${k}년 예상` : `${/Q$/.test(k) ? `20${k.slice(0, 2)}년 ${k[3]}분기` : `20${k.replace(".", "년 ")} 끝 분기`} 예상`);
// 그림 한 쌍에 쓸 날짜: 연간 = 달마다 마지막 거래일 1년 · 분기 = 5거래일마다 3개월
function csDates(c, per) {
  const D = c.chart?.dates || [];
  return per === "y" ? D.filter((d, i) => i === D.length - 1 || d.slice(0, 7) !== D[i + 1].slice(0, 7)).slice(-13) : D.filter((_, i) => (D.length - 1 - i) % 5 === 0).slice(-13);
}
function csSeries(c, d, per, term, it, ds) {
  const t = d.tr[per]?.[term] || {}, P = Object.fromEntries(c.chart.dates.map((x, i) => [x, c.chart.close[i]])), div = { per: "eps", pbr: "bps" }[it];
  return ds.map((x) => { if (!div) return csAt(t[it], x); const v = csAt(t[div], x); return v > 0 ? P[x] / v : null; });
}
function csCharts(c, d, tpF) {
  const per = CS.per, term = csTerm(d, per);
  if (!term) return `<div class="empty">${per === "q" ? "분기" : "연간"} 예상을 낸 증권사가 없어요.</div>`;
  const ds = csDates(c, per), P = Object.fromEntries(c.chart.dates.map((x, i) => [x, c.chart.close[i]])), cur = { px: pxCur(c), co: d.cur };
  const tp = ds.map((x) => tpF(x)?.v ?? null), px = ds.map((x) => P[x]), lab = (i) => (i % 3 === 0 || i === ds.length - 1 ? (per === "y" ? ds[i].slice(2, 7) : ds[i].slice(5)).replace("-", "/") : "");
  const one = (it) => {
    const v = csSeries(c, d, per, term, it, ds);
    if (v.filter((x) => x != null).length < 1) return `<div class="qp"><div class="qt"><b>주가 & ${CS_IT[it]}</b></div><div class="empty">${csTermL(d, per, term)} ${CS_IT[it]} 자료가 없어요.</div></div>`;
    return lineChart({ t: `주가 & ${CS_IT[it]}`, tag: ` <span class="src">${csTermL(d, per, term)}</span>`, labels: ds, tick: lab, minSpan: 0.2, fl: csFmt(it, cur), fr: csPx(cur.px),
      s: [{ n: "목표주가", v: tp, col: "var(--s1)", right: true, area: true, nolab: true }, { n: CS_IT[it] + " 예상", v, col: "var(--bad)" }, { n: "주가", v: px, col: "var(--s3)", right: true, lab: "below" }] });
  };
  const has = (it) => csSeries(c, d, per, term, it, ds).some((x) => x != null), it2 = [CS.item, "sales", "per"].find(has) || CS.item;  // 미국은 영업이익 예상이 없어 매출 → PER 로 대신
  return `<div class="qgrid">${one("eps")}${one(it2)}</div>${it2 !== CS.item ? `<div class="note src">${CS_IT[CS.item]} 예상은 자료가 없어 ${CS_IT[it2]} 그림으로 바꿨어요 (미국 종목은 무료 자료에 매출·EPS 예상만 있어요)</div>` : ""}${csKid(c, d, per, term, ds, px)}`;
}
// 🐣 주가와 예상이 같은 방향인지 — 그림에 보이는 첫 점 → 지금
function csKid(c, d, per, term, ds, px) {
  const it = CS.item === "sales" ? "sales" : "op", v = csSeries(c, d, per, term, d.tr[per][term][it] ? it : "eps", ds), i = v.findIndex((x) => x != null), a = v[i], b = v.at(-1);
  if (i < 0 || i >= ds.length - 1 || a == null || b == null) return "";
  const p = (px.at(-1) / px[i] - 1) * 100, e = a > 0 && b > 0 ? (b / a - 1) * 100 : null, nm = d.tr[per][term][it] ? CS_IT[it] : "EPS";
  const s = e == null ? (b < 0 ? "예상이 적자예요" : a <= 0 ? "예상이 적자에서 흑자로 바뀌었어요" : "") : e > 3 && p < -3 ? "예상은 올랐는데 주가는 내렸어요 (벌어짐)" : e < -3 && p > 3 ? "예상은 내렸는데 주가만 올랐어요 (기대가 앞섬)"
    : e > 3 && p > 3 ? (p > e * 1.5 ? "둘 다 올랐는데 주가가 더 많이 올랐어요" : e > p * 1.5 ? "둘 다 올랐는데 예상이 더 많이 올랐어요" : "둘 다 비슷하게 올랐어요") : e < -3 && p < -3 ? "둘 다 내렸어요" : "예상은 거의 그대로예요";
  return `<div class="kidbox" style="margin:6px 0;font-size:13px">🐣 ${esc(ds[i].slice(2).replaceAll("-", "/"))} → 지금: ${nm} 예상 ${e == null ? "" : estP(e)} · 주가 ${estP(p)} — <b>${s}</b></div>`;
}
const csAgo = (per, k) => `${String(+k.slice(0, 2) - 1).padStart(2, "0")}${k.slice(2)}`;
function csTable(c, d) {
  const per = CS.per, sep = CS.fs === "ofs", src = sep ? CS_OFS?.stocks?.[c.code]?.[per] : d.tb[per], cur = { px: pxCur(c), co: d.cur };
  if (sep && c.market !== "KR") return `<div class="empty">별도 재무제표는 한국 종목만 있어요.</div>`;
  if (!src || !Object.keys(src).length) return `<div class="empty">별도 재무제표를 아직 못 받았어요 (금감원 공시에서 평일 두 번 채워요).</div>`;
  const all = Object.keys(src).filter((k) => src[k].est || src[k].op != null || src[k].ni != null || src[k].eps != null), nE = all.filter((k) => src[k].est).length, ks = all.slice(-(nE + 4));
  const F = ["sales", "yoy", "op", "ni", "eps", "bps", "per", "pbr", "roe"], M = d.tb[per];
  const same = sep && ks.filter((k) => M[k]?.sales && src[k].sales).length && ks.every((k) => !M[k]?.sales || !src[k].sales || Math.abs(src[k].sales / M[k].sales - 1) < 0.005);
  const val = (k, f) => { const r = src[k]; if (f !== "yoy") return r[f]; const p = src[csAgo(per, k)]?.sales; return p > 0 && r.sales != null ? (r.sales / p - 1) * 100 : null; };
  const row = (k) => `<tr${src[k].est ? ' style="background:var(--warn-bg)"' : ""}><td style="text-align:left;white-space:nowrap">${per === "y" ? "20" + esc(k) : esc(k)} ${src[k].est ? "(예상)" : '<span class="src">(실적)</span>'}</td>${F.map((f) => { const v = val(k, f); return `<td>${v == null ? "-" : f === "yoy" ? `<span class="${v < 0 ? "neg" : ""}">${v > 0 ? "+" : ""}${n(v, 1)}%</span>` : (f === "per" || f === "pbr") && v <= 0 ? "적자" : `<span class="${v < 0 ? "neg" : ""}">${csFmt(f, cur)(v)}</span>`}</td>`; }).join("")}</tr>`;
  return `<div class="tbl-wrap"><table class="compact"><thead><tr><th style="text-align:left">${per === "y" ? "해" : "분기"}</th><th>매출액</th><th>1년 전보다</th><th>영업이익</th><th>당기순이익</th><th>EPS</th><th>BPS</th><th>PER</th><th>PBR</th><th>ROE</th></tr></thead><tbody>${ks.map(row).join("")}</tbody></table></div>
    <div class="note src">${sep ? `별도 = 자회사를 빼고 그 회사만 (금감원 공시 · ${esc(CS_OFS?.at || "")}) · 증권사 예상은 주재무제표로만 나와서 별도엔 예상 줄이 없어요 · BPS·PER·PBR 은 연결로 봐요${same ? " · <b>이 회사는 주재무제표와 숫자가 같아요</b>" : ""}`
      : `노란 줄 = 증권사 예상 평균 · 예상 PER·PBR = 지금 주가 기준${c.market === "KR" ? " · 주재무제표 = 회사가 대표로 내는 재무제표 (자회사가 있으면 연결이라 '연결'과 같은 숫자)" : " · 회계연도가 끝나는 해로 적었어요"}`}</div>`;
}
function csTrend(c, d) {
  const per = CS.per, term = csTerm(d, per); if (!term) return "";
  const t = d.tr[per][term], cur = { px: pxCur(c), co: d.cur }, D = c.chart.dates, last = D.at(-1), ago = (k) => new Date(Date.parse(last) - k * 864e5).toISOString().slice(0, 10);
  const day = (k) => D.filter((x) => x <= ago(k)).at(-1) || D[0], cols = per === "y" ? [["1주 전", day(7)], ["1개월 전", day(30)], ["3개월 전", day(91)], ["1년 전", day(361)]] : [["1주 전", day(7)], ["1개월 전", day(30)], ["2개월 전", day(61)]];
  const hl = per === "y" ? t.hl || {} : {}, hasH = Object.keys(hl).length;
  const rows = Object.keys(CS_IT).map((it) => {
    const F = csFmt(it, cur), v = csSeries(c, d, per, term, it, [last, ...cols.map((x) => x[1])]), m = v[2], ch = v[0] > 0 && m > 0 ? (v[0] / m - 1) * 100 : null;
    if (v[0] == null) return "";
    return `<tr><td style="text-align:left">${CS_IT[it]}</td><td><b>${F(v[0])}</b></td>${v.slice(1).map((x) => `<td>${x == null ? "-" : F(x)}</td>`).join("")}<td>${it === "per" || it === "pbr" ? '<span class="src">-</span>' : estP(ch)}</td>${hasH ? `<td>${hl[it] ? `${F(hl[it][0])} ~ ${F(hl[it][1])}` : "-"}</td>` : ""}</tr>`;
  }).join("");
  return `<h3>📈 컨센서스 추이 <span class="src">${csTermL(d, per, term)}가 어떻게 바뀌어 왔나</span></h3><div class="card"><div class="tbl-wrap"><table class="compact"><thead><tr><th style="text-align:left">항목</th><th>지금</th>${cols.map((x) => `<th>${x[0]}</th>`).join("")}<th>한 달 변화</th>${hasH ? "<th>가장 낮은 ~ 높은 예상</th>" : ""}</tr></thead><tbody>${rows}</tbody></table></div>
    <div class="note src">'-' = 우리가 기록하기 전이라 값이 없어요 (매출·영업이익은 1년 전부터, 나머지는 26년 10~11월부터 매일)</div></div>`;
}
const csSel = (id, L, v, lab) => `<label class="src" style="display:inline-flex;gap:4px;align-items:center">${lab} <select class="sel" data-cs="${id}">${L.map(([k, t]) => `<option value="${esc(k)}"${k === v ? " selected" : ""}>${esc(t)}</option>`).join("")}</select></label>`;
function csBar(d) {
  const T = d ? csTerms(d, CS.per).map((k) => [k, csTermL(d, CS.per, k)]) : [];
  return `<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:8px 0"><div class="seg">${[["y", "연간"], ["q", "분기"]].map(([k, t]) => `<button data-csp="${k}" class="${CS.per === k ? "on" : ""}">${t}</button>`).join("")}</div>
    ${T.length ? csSel("term", T, csTerm(d, CS.per), "언제") : ""}${csSel("item", Object.entries(CS_IT).filter(([k]) => k !== "eps"), CS.item, "오른쪽 그림")}${CS.all ? "" : csSel("fs", [["main", "주재무제표"], ["cfs", "연결"], ["ofs", "별도"]], CS.fs, "표")}</div>`;
}
const csHead = (c, tpF) => { const t = tpF(c.chart.dates.at(-1)), p = c.price; return `<b style="font-size:17px">${esc(c.name)}</b> <span class="src">${pxCur(c) === "KRW" ? `${n(p, 0)}원` : csPx(pxCur(c))(p)}${t ? ` · 목표주가 평균 ${pxCur(c) === "KRW" ? `${n(t.v, 0)}원` : csPx(pxCur(c))(t.v)} (${t.n}곳 · 지금보다 ${pct((t.v / p - 1) * 100, 0, true)})` : " · 최근 3개월 목표주가 없음"}</span>`; };
async function csOpen(code) {
  const seq = ++CS_SEQ, box = $("#consBody"), grps = ["보유", "관심", "공동"];
  if (code !== undefined) { CS.code = code || CS.code; if (code) CS.all = false; }
  if (!CS.code) CS.code = DASH.stocks.find((c) => grp(c) === "보유").code;
  const own = csStock(CS.code), L = DASH.stocks.filter((c) => (grp(c) === CS.grp || (c.also || []).includes(CS.grp)) && !PREF_COMMON[c.code]);
  $("#consPick").innerHTML = `<input class="sel" id="csQ" type="search" list="csL" placeholder="🔎 종목 이름 (예: 파마리서치) → Enter" aria-label="종목 이름으로 찾기" autocomplete="off" style="width:100%;box-sizing:border-box"><datalist id="csL">${DASH.stocks.map((c) => `<option value="${esc(c.name)}">`).join("")}</datalist><div id="csFind"></div>
    <div style="display:flex;flex-wrap:wrap;gap:8px;margin:8px 0"><div class="seg">${grps.map((g) => `<button data-csg="${g}" class="${CS.grp === g ? "on" : ""}">${g}</button>`).join("")}</div><div class="seg"><button data-csa="0" class="${CS.all ? "" : "on"}">한 종목 자세히</button><button data-csa="1" class="${CS.all ? "on" : ""}">${CS.grp} 전체 그림</button></div></div>
    ${CS.all ? "" : `<div class="chips" style="margin-bottom:10px">${L.map((c) => `<a class="chip ${c.code === CS.code ? "on" : ""}" href="#cons/${esc(c.code)}">${esc(c.name)}</a>`).join("")}</div>`}`;
  await Promise.all([repGet().catch(() => null), tgGet().catch(() => null), dgGet(), CS_OFS ? 0 : fetch("data/ofs.json?t=" + Date.now(), { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((j) => { CS_OFS = j; }).catch(() => null)]);
  if (seq !== CS_SEQ) return;
  if (CS.all) {  // 묶음 전체: 종목마다 그림 두 장 — 데이터는 종목당 5KB 안팎
    const D = await Promise.all(L.map((c) => csLoad(c.code)));
    if (seq !== CS_SEQ) return;
    const ok = L.map((c, i) => [c, D[i]]).filter(([c, d]) => d && c.chart?.dates?.length && csTerms(d, CS.per).length), no = L.filter((c) => !ok.some(([x]) => x === c));
    const keep = CS.term;
    box.innerHTML = csBar(ok[0]?.[1]) + ok.map(([c, d]) => { const f = csTarget(c.code, c.price); return `<div class="card" style="margin-top:10px"><a href="#cons/${esc(c.code)}" style="color:inherit;text-decoration:none">${csHead(c, f)} <span class="src">자세히 →</span></a>${csCharts(c, d, f)}</div>`; }).join("") + (no.length ? `<div class="note src">예상 자료가 없는 종목: ${no.map((c) => esc(c.name)).join(" · ")}</div>` : "");
    CS.term = keep;
    return;
  }
  if (!own) return csOther(seq, box);
  const real = csStock(PREF_COMMON[own.code]) || own, d = await csLoad(real.code);  // 우선주는 보통주 예상으로
  if (seq !== CS_SEQ) return;
  if (!d || !real.chart?.dates?.length) { box.innerHTML = `<div class="empty">${esc(own.name)} 예상 자료가 아직 없어요.</div>`; return; }
  const f = csTarget(real.code, real.price);
  box.innerHTML = `<div class="card">${csHead(real, f)} <span class="src">· <a href="#stock/${esc(own.code)}">종목 상세</a>${real.market === "KR" ? ` · <a href="https://finance.naver.com/item/coinfo.naver?code=${esc(real.code)}" target="_blank" rel="noopener">네이버 원래 화면 ↗</a>` : ""}</span>
      ${csBar(d)}${csCharts(real, d, f)}<h3 style="margin-top:12px">📋 실적과 예상 <span class="src">${CS.per === "y" ? "연간" : "분기"} · ${{ main: "주재무제표", cfs: "연결", ofs: "별도" }[CS.fs]}</span></h3>${csTable(real, d)}</div>
    ${csTrend(real, d)}<div id="csKq"></div>
    <details class="bandall card" data-code="${esc(real.code)}" style="margin-top:10px"><summary class="chart-title"><b>📈 밴드차트</b> <span class="src">PER·PBR 밴드 · 눌러서 보기</span></summary><div class="bwb">불러오는 중…</div></details>`;
  try {
    const s = await (await fetch(`data/stocks/${real.code}.json?v=${encodeURIComponent(DASH.updated_at)}`)).json();
    if (seq === CS_SEQ && s.kq) $("#csKq").innerHTML = `<h3>🎯 어닝서프라이즈 <span class="src">가장 최근 분기 실적이 예상보다 얼마나 좋았나</span></h3><div class="card">${kqTable(s.kq)}</div>`;
  } catch (_) { /* 이 칸만 빠짐 */ }
}
async function csOther(seq, box) {  // 내 종목이 아닌 한국 종목: 서버가 이미 받는 연간 표만 (/pxi)
  const code = CS.code;
  box.innerHTML = `<div class="empty">불러오는 중…</div>`;
  const o = /^[A-Z0-9]{6}$/.test(code) ? await fetch("/pxi/" + code).then((r) => (r.ok ? r.json() : null)).catch(() => null) : null;
  if (seq !== CS_SEQ) return;
  const A = (o?.ann || []).filter((r) => r.sales != null || r.eps != null);
  if (!A.length) { box.innerHTML = `<div class="empty">이 종목은 예상 자료를 못 찾았어요. 한국 종목만 볼 수 있어요.</div>`; return; }
  const c = { code, market: "KR", currency: "KRW" }, d = { cur: "KRW", tb: { y: Object.fromEntries(A.map((r) => [String(r.year).slice(2), { ...r, est: r.estimate }])), q: {} } }, was = [CS.per, CS.fs];
  [CS.per, CS.fs] = ["y", "main"];
  box.innerHTML = `<div class="card"><b style="font-size:17px">${esc(CS.nm || code)}</b> <span class="src">내 종목이 아님 · 시총 ${esc(o.capT || "-")} · <a href="https://finance.naver.com/item/coinfo.naver?code=${esc(code)}" target="_blank" rel="noopener">네이버 원래 화면 ↗</a></span>${csTable(c, d)}
    <div class="note">📌 예상 추이 그림은 날마다 쌓아 둔 기록이 있어야 그려져요. ⭐ 관심 종목에 넣은 종목은 그림까지 다 보여요.</div></div>`;
  [CS.per, CS.fs] = was;
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-csp],[data-csg],[data-csa]"); if (!b) return;
  if (b.dataset.csp) { CS.per = b.dataset.csp; CS.term = ""; }
  if (b.dataset.csg) CS.grp = b.dataset.csg;
  if (b.dataset.csa) CS.all = b.dataset.csa === "1";
  csOpen();
});
document.addEventListener("change", (e) => { const k = e.target.dataset?.cs; if (k) { CS[k] = e.target.value; csOpen(); } });
document.addEventListener("keydown", async (e) => {
  if (e.key !== "Enter" || e.target.id !== "csQ") return;
  const q = e.target.value.trim().replace(/\s/g, "").toLowerCase(); if (!q) return;
  const c = DASH.stocks.find((x) => x.code.toLowerCase() === q || x.name.replace(/\s/g, "").toLowerCase() === q) || DASH.stocks.find((x) => x.name.replace(/\s/g, "").toLowerCase().includes(q));
  if (c) { location.hash = "#cons/" + c.code; return; }
  const L = (await fetch("/pxq?q=" + encodeURIComponent(q)).then((r) => (r.ok ? r.json() : [])).catch(() => [])).filter((x) => /^[A-Z0-9]{6}$/.test(x.code) && !x.idx);
  $("#csFind").innerHTML = L.length ? `<div class="chips" style="margin-top:6px">${L.map((x) => `<a class="chip" href="#cons/${esc(x.code)}" data-csn="${esc(x.name)}">${esc(x.name)}</a>`).join("")}</div>` : `<div class="note src">찾는 종목이 없어요.</div>`;
});
document.addEventListener("click", (e) => { const a = e.target.closest("[data-csn]"); if (a) CS.nm = a.dataset.csn; });
