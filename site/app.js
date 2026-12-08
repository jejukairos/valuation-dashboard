/* 밸류 신호등 — 화면 그리기. 데이터: data/dashboard.json, data/stocks/<코드>.json */
"use strict";

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const LIGHT = {
  green: { emoji: "🟢", market: "매력 구간", stock: "저평가" },
  yellow: { emoji: "🟡", market: "중립", stock: "적정" },
  red: { emoji: "🔴", market: "위험 구간", stock: "고평가" },
  na: { emoji: "⚪", market: "N/A", stock: "N/A" },
};
let DASH = null;
let MKT = "KR"; // 🇰🇷 보유 / 🇺🇸 보유 탭
let sortMode = "cheap";
const charts = new Map();

/* ---------- 숫자 표시 ---------- */
function n(v, d = 0) {
  if (v === null || v === undefined || Number.isNaN(v)) return "N/A";
  return Number(v).toLocaleString("ko-KR", { minimumFractionDigits: d, maximumFractionDigits: d });
}
function won(v) { return v == null ? "N/A" : n(v) + "원"; }
// 💱 사용자 2026-11-04: 엔·달러·유로 등 외화 금액 옆에 (약 ○원) — 화면에 글자가 붙을 때마다 자동으로 (오늘 환율 = peers.json fx)
// shortcut: '억·조·만' 붙은 금액만 바꿈 (주가 '10,880엔' 같은 맨 숫자·'1조 7,306억엔' 앞쪽 조는 안 바뀜), 필요하면 숫자 규칙 넓히기
let FXR = null;
const FXCUR = { 대만달러: "TWD", 홍콩달러: "HKD", 스위스프랑: "CHF", 달러: "USD", $: "USD", 엔: "JPY", 유로: "EUR", "€": "EUR", 파운드: "GBP", "£": "GBP", 위안: "CNY" };
const FXMAG = { 조: 1e12, 천억: 1e11, 억: 1e8, 천만: 1e7, 만: 1e4 };
const FXRE = /(\d[\d,]*(?:\.\d+)?)\s?(조|천억|억|천만|만)\s?(대만달러|홍콩달러|스위스프랑|달러|유로|파운드|위안|엔(?!비|진|터)|\$|€|£)(?!\s?\(약?\s?[\d.,]+\s?[조억만]?\s?원)/g;  // '(약 3,840억 원)' 처럼 띄어 쓴 원화도 이미 있는 걸로 봄
const wonize = (s) => s.replace(FXRE, (m, v, mag, u) => {
  const w = parseFloat(v.replace(/,/g, "")) * FXMAG[mag] * (FXR?.[FXCUR[u]] || NaN);
  return !(w > 0) ? m : `${m} (약 ${w >= 1e12 ? n(w / 1e12, w >= 1e14 ? 0 : 1) + "조" : w >= 1e8 ? n(w / 1e8) + "억" : n(w / 1e4) + "만"}원)`;
});
const FXHIT = new RegExp(FXRE.source);  // test 용 (g 없는 판 — lastIndex 꼬임 방지)
function wonDOM(root) {
  if (!FXR || !root) return;
  const fix = (t) => { if (FXHIT.test(t.nodeValue) && !t.parentElement?.closest("svg,script,style,textarea,option")) t.nodeValue = wonize(t.nodeValue); };
  if (root.nodeType === 3) return fix(root);
  if (root.nodeType !== 1) return;
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), ts = [];
  while (tw.nextNode()) ts.push(tw.currentNode);
  ts.forEach(fix);
}
new MutationObserver((ms) => { if (FXR) ms.forEach((m) => m.addedNodes.forEach(wonDOM)); }).observe(document.documentElement, { childList: true, subtree: true });
function money(v, cur) { return v == null ? "N/A" : cur === "USD" ? "$" + n(v, 2) : n(v) + "원"; }
function bigWon(v) {
  if (v == null) return "N/A";
  if (v >= 1e12) return n(v / 1e12, 1) + "조원";
  if (v >= 1e8) return n(v / 1e8) + "억원";
  return n(v) + "원";
}
const capTxt = (o) => (o.market_cap_usd ? `$${n(o.market_cap_usd / 1e9, o.market_cap_usd >= 1e11 ? 0 : 1)}B` : bigWon(o.market_cap));  // 미국 = $B, 한국 = 조원
function pct(v, d = 1, sign = false) {
  if (v == null) return "N/A";
  const r = Number(v.toFixed(d)) || 0; // -0 방지
  return (sign && r > 0 ? "+" : "") + n(r, d) + "%";
}
function times(v, d = 1) { return v == null ? "N/A" : n(v, d) + "배"; }
function lamp(sig, cls = "") { const L = LIGHT[sig] || LIGHT.na; return `<div class="lamp ${sig} ${cls}" aria-hidden="true">${L.emoji}</div>`; }

/* ---------- 차트 ---------- */
function themeColors() {
  return { s1: css("--s1"), s2: css("--s2"), s3: css("--s3"), s4: css("--s4"), s7: css("--s7"),
    ink: css("--ink"), ink2: css("--ink-2"), muted: css("--muted"), grid: css("--grid"), surface: css("--surface") };
}
function makeChart(canvas, labels, datasets, opt = {}) {
  const C = themeColors();
  if (charts.has(canvas.id)) charts.get(canvas.id).destroy();
  const ch = new Chart(canvas, {
    type: opt.type || "line",
    data: { labels, datasets },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: C.surface, titleColor: C.ink, bodyColor: C.ink, borderColor: C.grid, borderWidth: 1,
          padding: 8, displayColors: true, boxWidth: 8, boxHeight: 8,
          callbacks: { label: (c) => ` ${c.dataset.label}: ${opt.fmt ? opt.fmt(c.parsed.y) : n(c.parsed.y, 2)}` },
        },
      },
      elements: { point: { radius: 0, hoverRadius: 4, hitRadius: 8 }, line: { borderWidth: 2, tension: 0 } },
      scales: {
        x: { grid: { display: false }, border: { color: C.grid },
          ticks: { color: C.muted, maxTicksLimit: 5, maxRotation: 0, autoSkip: true, font: { size: 12 },
            callback(v) { const l = this.getLabelForValue(v); return String(l).slice(0, opt.xlen || 7); } } },
        y: { grid: { color: C.grid }, border: { display: false }, beginAtZero: !!opt.zero,
          ticks: { color: C.muted, maxTicksLimit: 5, font: { size: 12 }, callback: (v) => (opt.yfmt ? opt.yfmt(v) : n(v, 1)) } },
      },
    },
  });
  charts.set(canvas.id, ch);
  return ch;
}
function legend(items) {
  return `<div class="legend">${items.map(([label, color, dash]) => `<span><i class="${dash ? "dash" : ""}" style="border-color:${color}"></i>${esc(label)}</span>`).join("")}</div>`;
}
function sliceYears(dates, years) {
  if (!years) return 0;
  const end = new Date(dates[dates.length - 1]);
  const cut = new Date(end); cut.setFullYear(end.getFullYear() - years);
  const c = cut.toISOString().slice(0, 10);
  const i = dates.findIndex((d) => d >= c);
  return i < 0 ? 0 : i;
}

/* ---------- 1. 시장 신호등 ---------- */
function marketCard(sig, rateObj, extraRate, key) {
  const L = LIGHT[sig.signal] || LIGHT.na;
  if (sig.signal === "na") {
    return `<div class="card"><div class="light">${lamp("na")}<div><div class="verdict na">${esc(sig.name)} · N/A</div>
      <div class="sub">${esc(sig.reason || "")}</div></div></div></div>`;
  }
  const stale = sig.stale || rateObj?.stale ? `<div class="stale">⚠ ${esc(sig.rate_label)} 금리는 이번에 못 받아서 직전 값(${esc(rateObj?.date || "")})이에요</div>` : "";
  return `<div class="card">
    <div class="light">${lamp(sig.signal)}<div>
      <div class="verdict ${sig.signal}">${esc(sig.name)} · ${L.market}</div>
      <div class="sub">비율 <span class="big">${n(sig.ratio, 2)}</span></div>
    </div></div>
    <div class="kv">
      <div class="k kgrp">배수 비교</div><div class="v"></div>
      <div class="k">${esc(sig.per_label)}</div><div class="v">${times(sig.per)}<span class="src">${esc(sig.per_source)}</span></div>
      <div class="k">채권 환산 PER <span class="src nowrap">1 ÷ 금리</span></div><div class="v">${times(sig.bond_per)}</div>
      <div class="k kgrp">수익률 비교</div><div class="v"></div>
      <div class="k">주식 이익수익률 <span class="src nowrap">1 ÷ PER</span></div><div class="v">${pct(sig.earnings_yield, 2)}</div>
      <div class="k">${esc(sig.rate_label)}</div><div class="v">${pct(sig.rate, 2)}<span class="src">${esc(rateObj?.source || "")} · ${esc(rateObj?.date || "")}</span></div>
      ${extraRate ? `<div class="k" style="font-size:12px">${esc(extraRate.label)} (참고)</div><div class="v" style="font-size:12px;font-weight:400">${pct(extraRate.latest, 2)}</div>` : ""}
    </div>${stale}${key === "kr" ? kospiPbrBrief() : ""}
    <div class="chart-title">${esc(sig.rate_label)} 추이 (5년)</div>
    <div class="chart-box"><canvas id="rate-${key}"></canvas></div>
  </div>`;
}
function drawMarketCharts() {
  const C = themeColors();
  for (const [key, rk] of [["us", "us10y"], ["kr", "kr3y"]]) {
    const r = DASH.rates[rk];
    const cv = document.getElementById(`rate-${key}`);
    if (r && cv) {
      const i = sliceYears(r.hist.map((x) => x[0]), 5);
      const h = r.hist.slice(i);
      makeChart(cv, h.map((x) => x[0]), [{ label: "금리", data: h.map((x) => x[1]), borderColor: C.s1 }], { yfmt: (v) => v.toFixed(1) + "%", fmt: (v) => v.toFixed(2) + "%" });
    }
  }
}

/* ---------- 2. 종목 카드 ---------- */
/* 종목별 금리 비교는 차이가 클 때(주식 선행 PER 이 채권 환산 PER 이상)만 보여준다 */
function bondAlert(c) {
  const lim = DASH.settings.bond_signal.stock_alert_above ?? 1.0;
  return c.bond_ratio != null && c.bond_ratio >= lim;
}
// 사용자 12/5 "PBR 배수가 12MF 인지 Fwd 인지 TTM 인지 모든 종목 명확하게" — 밴드 배수 = collector build_band: PBR 은 늘 주가 ÷ 그해 연말 BPS (shift 1), PER 은 settings per_basis (trailing = 지난해 확정 EPS)
const bandBasis = (c, kind) => { const d = kstToday(), y = +d.slice(2, 4), ly = +d.slice(5, 7) >= 4 ? y - 1 : y - 2, fw = kind === "PBR" || (c.band_info || []).find((x) => x.k === kind)?.basis === "forward";
  return fw ? [`그해 ${kind === "PBR" ? "BPS" : "EPS"} 기준`, `주가 ÷ 그해 연말 ${kind === "PBR" ? "BPS" : "EPS"} (지금 = ${ly + 1}E 추정 · 지난 시점은 그해 실제 값) — 12MF(앞 12개월 섞음)도 TTM(지난 4분기)도 아니에요`] : ["지난해 EPS 기준", `주가 ÷ 지난해 확정 EPS (연간 · 사업보고서가 나온 뒤 바뀜, 지금 = ${ly}년) — 12MF도 TTM(지난 4분기)도 아니에요`]; };
// 적정주가 표: 행 = 5년·10년 저점/평균/고점 배수, 열 = 연도별 EPS(BPS) × 배수 (지금보다 몇 %)
function fairTableHTML(c) {
  const fv = c.fv || {};
  const usd = c.currency === "USD";
  const fmtP = (v) => (v == null ? "N/A" : usd ? "$" + n(v, 0) : n(v));
  return Object.entries(fv).map(([kind, t], i) => {
    if (!t.rows || !t.rows.length) return "";
    const base = kind === "PER" ? "EPS" : "BPS";
    const head = `적정주가 · ${base} × ${KLAB(kind)} <span class="src">${t.cols.map((k) => `${k} ${base} ${fmtP(t.base[k])}`).join(" · ")}</span>`;
    // 적정가 기준 방식 표는 펼쳐서, 두 번째 방식 표는 접어서 (눌러서 펼침)
    return `<${i ? "details" : "div"} class="fvt" onclick="event.stopPropagation()">${i ? `<summary class="chart-title" style="margin-top:10px">${head}</summary>` : `<div class="chart-title" style="margin-top:10px">${head}</div>`}
      <div class="src" style="margin:2px 0 4px">📏 ${KLAB(kind)} 배수 = ${bandBasis(c, kind)[1]} · 저점·평균·고점 = 그 배수의 주간 기록</div>
      <table class="compact"><thead><tr><th>${KLAB(kind)} 배수<br><span class="src">${bandBasis(c, kind)[0]}</span></th>${t.cols.map((k) => `<th>${k}</th>`).join("")}</tr></thead><tbody>
      ${t.rows.map((r) => `<tr class="${r.label.includes("평균") ? "avg" : ""}"><td>${esc(r.label)} <span class="src">${n(r.mult, kind === "PER" ? 1 : 2)}배</span></td>${t.cols.map((k) => r.cells[k] == null ? "<td>N/A</td>" :
        `<td class="${r.cells[k] >= c.price ? "cheap" : "dear"}">${fmtP(r.cells[k])}<br><span class="src">${pct(r.pct[k], 0, true)}</span></td>`).join("")}</tr>`).join("")}
      </tbody></table></${i ? "details" : "div"}>`;
  }).join("");
}
// ① 앞으로 실적(12MF) 기준 Bear/Base/Bull 적정주가 자 위에 지금 가격을 점으로
function scenHTML(c) {
  const s = c.scen;
  if (!s || !s.base) return "";
  const usd = c.currency === "USD";
  const fmtP = (v) => (usd ? "$" + n(v, 0) : n(v));
  // Bear = 하방(이 정도면 바닥, 더 빠지면 안전마진) · Base = 적정주가 · Bull = 상방 (사용자 11/6: '최대' → '상방')
  const pts = [["bear", "Bear", "하방"], ["base", "Base", "적정주가"], ["bull", "Bull", "상방"]];
  const bar = (v) => {  // 하방·적정·상방·지금 위치 막대 (보는 칸마다 눈금을 다시 잡음)
    const lo0 = Math.min(c.price, v.bear), hi0 = Math.max(c.price, v.bull), pad = (hi0 - lo0) * 0.08 || hi0 * 0.05;
    const lo = Math.max(0, lo0 - pad), hi = hi0 + pad, at = (x) => Math.max(0, Math.min(100, ((x - lo) / (hi - lo)) * 100));
    return `<div class="scenbar" style="background:linear-gradient(90deg, var(--good-bg) 0 ${at(v.base)}%, var(--warn-bg) ${at(v.base)}% ${at(v.bull)}%, var(--bad-bg) ${at(v.bull)}%)">
      ${pts.map(([k, l]) => `<span class="tick" style="left:${at(v[k])}%"></span><span class="tl" style="left:${at(v[k])}%">${l}</span>`).join("")}
      <span class="dot" style="left:${at(c.price)}%"></span><span class="now" style="left:${at(c.price)}%">지금</span></div>`;
  };
  const fmtB = (x) => (usd ? "$" + n(x, 2) : n(x) + "원");
  const baseOf = (parts, lab) => (parts || []).map((p) => `${p.lab || lab} ${BASE_OF[p.kind]} ${fmtB(p.base_val)}`).join(" · ");
  // 칸: 가격 → 배수 → 지금 가격 대비 % (EPS·BPS 는 제목에 한 번만)
  function scenBoxes(v, parts) {
    return `<div class="scen3">${pts.map(([k, l, ko]) => {
      const up = (v[k] / c.price - 1) * 100;
      const why = (parts || []).map((p) => `${KLAB(p.kind)} ${n(p.mult[k], p.kind === "PBR" ? 2 : 1)}배`).join(" · ") + ((parts || []).length > 1 ? " 평균" : "");
      return `<div class="${k}${k === "base" ? " on" : ""}"><span>${l} <b>${ko}</b></span><b>${fmtP(v[k])}</b><span class="src basis">${why}</span><em class="${up >= 0 ? "up" : "dn"}">${pct(up, 0, true)}</em></div>`;
    }).join("")}</div>`;
  }
  // PER·PBR 을 같이 보는 종목(현대차 등): 칸 바로 아래에 방법마다 하방·적정·최대를 따로 (위 칸은 두 값의 평균)
  const partRows = (parts) => ((parts || []).length > 1 ? `<div class="tbl-wrap"><table class="compact" style="width:100%;margin-top:6px"><thead><tr><th style="text-align:left">방법별 <span class="src">위 칸 = 평균</span></th>${pts.map(([, l, ko]) => `<th>${l} ${ko}</th>`).join("")}</tr></thead><tbody>
    ${parts.map((p) => `<tr><td style="text-align:left"><b>${esc(KLAB(p.kind))}</b> <span class="src">${pts.map(([k]) => n(p.mult[k], p.kind === "PBR" ? 2 : 1)).join(" · ")}배 × ${BASE_OF[p.kind]}</span></td>${pts.map(([k]) => {
      const x = p.base_val * p.mult[k], up = (x / c.price - 1) * 100;
      return `<td><b>${fmtP(x)}</b><br><em class="${up >= 0 ? "up" : "dn"}">${pct(up, 0, true)}</em></td>`;
    }).join("")}</tr>`).join("")}</tbody></table></div>` : "");
  // 📐 PBR 로만 매기는 종목인데 업종 리레이팅 기록이 있으면 PER 로도 (접어 둠): 🔴 약세장 = 리레이팅 전 배수로 보수적 · 🐂 강세장 = 리레이팅 된 배수
  const perAlt = (mode) => {
    const a = s.per_alt;
    if (!a) return "";
    const m = mode === "easy" ? a.easy : a.tight, mm = { bear: m[0], base: m[1], bull: m[2] }, x = (k) => n(mm[k], 1);
    const v = Object.fromEntries(Object.entries(mm).map(([k, f]) => [k, a.e12 * f]));
    const why = mode === "easy" ? `🐂 강세장(금리가 내려가 돈이 들어올 때)엔 리레이팅 됐던 배수를 써요: ${x("bear")} · ${x("base")} · ${x("bull")}배 (업종 보통 ~ 최고) — ${esc(a.history || "")}`
      : `🔴 지금은 긴축·약세장이라 더 보수적으로 리레이팅 전 배수를 썼어요: ${x("bear")} · ${x("base")} · ${x("bull")}배 (업종 바닥 ~ 보통). 리레이팅 때 PER(${esc(a.history || "")})은 금리가 내려가고 돈이 다시 들어올 때나 기대할 수 있어요.`;
    return `<details class="fvt" onclick="event.stopPropagation()"><summary class="chart-title" style="margin-top:6px">📐 PER 로도 보기 <span class="src">12MF EPS ${fmtB(a.e12)} × ${x("bear")} · ${x("base")} · ${x("bull")}배 · 눌러서 열기</span></summary>
      ${scenBoxes(v, [{ kind: "PER", mult: mm }])}<div class="note src">${why}<br>💬 이익(순이익)이 해마다 들쭉날쭉해서(일회성 이익·손실) 적정주가는 위 PBR 로 매기고, PER 은 참고로만 봐요. ${s.rerating ? `🔁 ${esc(s.rerating)}` : ""}</div></details>`;
  };
  // 🐂 강세장일 때(금리가 내려가 돈이 풀릴 때): 같은 Bear·Base·Bull 칸을 탭으로 — 성장률 × 1.5·1.75·2, 업종·밴드 PER 은 보통·1.5배·2배
  const bm = s.bull_mkt, reg = s.regime;
  const bv = bm ? { bear: bm.lo, base: bm.mid ?? (bm.lo + bm.hi) / 2, bull: bm.hi } : null;
  const bparts = (s.parts || []).map((p) => ({ ...p, mult: p.bm ? { bear: p.bm.lo, base: p.bm.mid ?? (p.bm.lo + p.bm.hi) / 2, bull: p.bm.hi } : p.mult }));
  const m0 = "now";  // 처음엔 늘 '지금 시장' (사용자 11/11) — 강세장 배수는 눌러서 보기
  const regLine = reg ? `<div class="note src">지금 시장: <b>${reg.mode === "tight" ? "🔴" : "🟢"} ${esc(reg.label)}</b> — ${reg.why.map(esc).join(" · ")}</div>` : "";
  // 카드(button) 안에도 들어가서 버튼 대신 span 탭
  const tabs = bv ? `<span class="seg scenseg" style="margin-top:6px;display:inline-flex"><span data-sm="now" class="${m0 === "now" ? "on" : ""}">${reg?.mode === "tight" ? "🔴 지금 (긴축·약세장)" : "지금 시장"}</span><span data-sm="bull" class="${m0 === "bull" ? "on" : ""}">🐂 강세장일 때</span></span>` : "";
  return `<div class="scen" onclick="event.stopPropagation()">
    <div class="chart-title" style="margin-top:12px"><b>① 앞으로 실적으로 본 적정주가</b> <span class="src">${baseOf(s.parts, "12MF")}</span></div>
    ${tabs}
    ${regLine}
    <div data-sm-box="now"${m0 === "now" ? "" : " hidden"}>${bar(s)}${scenBoxes(s, s.parts)}${partRows(s.parts)}${perAlt("tight")}${multHTML(s)}</div>
    ${bv ? `<div data-sm-box="bull"${m0 === "bull" ? "" : " hidden"}>${bar(bv)}${scenBoxes(bv, bparts)}${partRows(bparts)}${perAlt("easy")}<div class="note src">🐂 금리가 내려가 돈이 풀릴 때 · ${bparts.map((p) => `${KLAB(p.kind)} ${[p.mult.bear, p.mult.base, p.mult.bull].map((x) => n(x, p.kind === "PBR" ? 2 : 1)).join(" · ")}배`).join(" + ")} <span>(성장률 방식 = 기준 PER × 1.5 · 1.75 · 2, 업종·내가 정한 배수는 그 강세장 배수)</span></div></div>` : ""}
    ${s.y2 ? `<details class="fvt" onclick="event.stopPropagation()"><summary class="chart-title" style="margin-top:6px">📅 ${esc(s.y2.label)} 기준 <span class="src">같은 배수 × ${baseOf(s.y2.parts, s.y2.label)}${c.notes?.y2?.length ? ` · 🗒 메모 ${c.notes.y2.length}` : ""}</span></summary>${scenBoxes(s.y2, s.y2.parts)}${notesHTML(c.notes?.y2, c, s.y2)}</details>` : ""}
    ${c.notes?.memo?.length ? `<details class="fvt" onclick="event.stopPropagation()"><summary class="chart-title" style="margin-top:6px">🗒 증권사 메모 <span class="src">${c.notes.memo.length}개</span></summary>${notesHTML(c.notes.memo, c)}</details>` : ""}
    ${floorHTML(c)}
    ${growthHTML(c)}
  </div>`;
}
// 적정주가 '지금 시장 / 🐂 강세장일 때' 탭 (카드 안 버튼이라 상세로 넘어가지 않게)
document.addEventListener("click", (e) => {
  const b = e.target.closest(".scenseg [data-sm]"); if (!b) return;
  e.stopPropagation();
  const box = b.closest(".scen");
  box.querySelectorAll(".scenseg [data-sm]").forEach((x) => x.classList.toggle("on", x === b));
  box.querySelectorAll("[data-sm-box]").forEach((x) => { x.hidden = x.dataset.smBox !== b.dataset.sm; });
}, true);
// 배수를 어떻게 정했는지 한 줄 (성장률 / 업종 PER / 10년 밴드) — 하방·적정주가·상방 칸 아래, '28E 기준' 바로 위 (사용자 11/6 마지막 요청) · 35배 상한 노란 칸은 뺌
// 사용자 12/5 "PBR 이라고만 하면 헷갈림 — 12MF·TTM·Fwd 를 모든 종목에서 꼭 구분": 사이트 PBR 은 세 가지뿐
const KLAB = (k) => (k === "PBR" ? "FY PBR" : k);  // 밴드·적정주가·바닥 기록의 PBR = 주가 ÷ 그해 연말 BPS (collector build_band shift 1)
const PB_DEF = "FY PBR = 주가 ÷ 그해 연말 BPS (올해 칸은 추정치 · 밴드·적정주가·바닥 기록) · 12MF PBR = 주가 ÷ 앞으로 12개월 BPS (12M Fwd 와 같은 말 · 카드 맨 위) · TTM PBR = 주가 ÷ 마지막 발표 BPS (네이버 PBR · 업종 PBR)";
const BASE_OF = { PER: "EPS", PBR: "BPS", PSR: "매출/주" };  // PSR = 적자 회사 매출 배수 (앤트로픽 11/20, main.py psr_scen)
// 🧢 사용자 12/5 "12MF PER 30배 넘게는 독점 기업·정말 핫한 업종 대장주만 — 아니면 20·25·30배로 제한" (collector compute.PER_CAP)
function capLine(c) {
  const f = c.from || {}, nm = { bear: "하방", base: "적정", bull: "상방", bm_lo: "강세장 하방", bm_mid: "강세장 적정", bm_hi: "강세장 상방" };
  const was = Object.entries(f).map(([k, v]) => `${nm[k] || k} ${n(v, 1)}`).join(" · ");
  return `<br>🧢 <b>PER 상한</b> ${c.hot ? `${n(c.max, 0)}배 (이 업종 시총 비중이 역사상 최고 = 지금 가장 핫한 업종이라 예외)` : `하방 ${c.caps?.bear ?? 20} · 적정 ${c.caps?.base ?? 25} · 상방 ${c.caps?.bull ?? 30}배 (강세장 칸도 ${n(c.max, 0)}배까지)`} — 원래 ${was}배였어요. 30배 넘게는 독점 기업이나 업종 시총 비중이 역사상 최고인 주도 업종만 (사용자 원칙)`;
}
function multHTML(s) {  const r = s.sa_ref, ref = r && (r["5y"] != null || r.sector != null)  // 시킹알파 같은 줄의 참고값
    ? ` <span style="opacity:.8">(참고: 이 종목 5년 평균 ${r["5y"] == null ? "-" : n(r["5y"], 1) + "%"} · 업종 중앙값 ${r.sector == null ? "-" : n(r.sector, 1) + "%"})</span>` : "";
  return (s.parts || []).map((p) => {
    const m = p.mult, d = p.kind === "PBR" ? 2 : 1;
    // PSR: 비교한 회사들의 내년 PSR 표 (높은 순, 지금 이 종목 자리 노란 줄)
    const pr = p.peers ? [...p.peers, ["👉 지금 이 종목", p.now]].sort((a, b) => b[1] - a[1]) : null;
    return `<div class="note src">📐 ${KLAB(p.kind)} ${n(m.bear, d)} · ${n(m.base, d)} · ${n(m.bull, d)}배 = ${esc((p.how || p.src || "").replace(" PBR ", " FY PBR "))}${p.kind === "PBR" ? `<br>📏 ${PB_DEF}` : ""}${p.kind === "PER" && /성장률/.test(p.how || "") ? ref : ""}${p.capped ? capLine(p.capped) : ""}</div>${pr ? `<details class="fvt" onclick="event.stopPropagation()"><summary class="chart-title" style="margin-top:6px">🔎 비교한 ${p.peers.length}곳 내년 PSR <span class="src">시가총액 ÷ 다음 회계연도 예상 매출 (야후) · 눌러서 보기</span></summary>
      <table class="compact" style="width:100%;font-size:12px"><tr><th style="text-align:left">회사</th><th>내년 PSR</th></tr>${pr.map(([t, v]) => `<tr${t.startsWith("👉") ? ' style="background:var(--warn-bg)"' : ""}><td style="text-align:left">${esc(t)}</td><td>${n(v, 1)}배</td></tr>`).join("")}</table>
      <div class="src">가운데 값(중앙값) = 하방 배수 · 적자 회사는 이익이 없어 PER 을 못 써서 '매출의 몇 배'로 비교해요 · 성장이 빠른 회사일수록 PSR 이 높게 매겨지는 편이라 보수적인 기준이에요</div></details>` : ""}`;
  }).join("");
}
// 배당주 점검 (리얼티 인컴 등): somong.yaml my.sa_div 에 적은 시킹알파 숫자
function divSaHTML(c) {
  const v = c.sa_div;
  if (!v) return "";
  const g = v.growth || {}, est = Object.entries(v.est || {}), P = (x) => (x == null ? "-" : n(x, 2) + "%");
  return `<div class="chart-title" style="margin-top:12px"><b>📬 배당 점검</b> <span class="src">시킹알파 ${esc(v.date || "")} 확인</span></div>
    <div class="kv">
      <div class="k">배당수익률 <span class="src">앞으로 1년 · 4년 평균 ${P(v.yield_avg4)}</span></div><div class="v">${P(v.yield_fwd)}</div>
      <div class="k">연간 배당 예상 <span class="src">컨센서스</span></div><div class="v">${est.map(([y, x]) => `${esc(String(y).slice(2))}E $${n(x, 2)}`).join(" → ")}</div>
      <div class="k">배당 성장률 <span class="src">1년 · 3년 · 5년 · 10년 (연평균)</span></div><div class="v">${[g.ttm, g.cagr3, g.cagr5, g.cagr10].map(P).join(" · ")}</div>
      <div class="k">연속 배당 인상</div><div class="v">${v.years == null ? "-" : n(v.years) + "년"}</div>
      <div class="k">AFFO 배당성향 <span class="src">번 돈(AFFO) 중 배당으로 주는 비율 · 앞으로 1년</span></div><div class="v">${P(v.affo_payout_fwd)}</div>
      <div class="k">AFFO 수익률 · 성장률 <span class="src">앞으로 1년</span></div><div class="v">${P(v.affo_yield_fwd)} · ${P(v.affo_growth_fwd)}</div>
    </div>${v.revisions_down ? `<div class="note src">최근 90일 올해 배당 추정 하향 ${n(v.revisions_down)}건${v.revisions_up != null ? ` · 상향 ${n(v.revisions_up)}건` : ""}</div>` : ""}`;
}
// 하방이 지금 가격보다 50% 넘게 높으면 경고 + 업종 PER 역사 · 네이버 업종 PER · 리레이팅 메모 (접어 둠)
function floorHTML(c) {
  const s = c.scen, ind = s.ind, sec = s.sector;
  const warn = s.bear > c.price * 1.5 ? `<div class="warnbox" style="margin-top:6px">⚠ 하방(Bear)이 지금 가격보다 ${pct((s.bear / c.price - 1) * 100, 0)} 높아요. 추정 EPS 가 너무 높거나 이익이 한 해 튄 건 아닌지 확인이 필요해요.</div>` : "";
  const out = [];
  if (sec && sec.bear != null) {
    out.push(`<div class="note src">🏷 ${esc(sec.name)} PER 역사 <span>(업종 대표값 · 12MF · 이 종목 PER 아님)</span>: 바닥 ${n(sec.bear, 1)} · 보통 ${n(sec.base, 1)} · 최고 ${n(sec.bull, 1)}배${sec.history ? ` — 근거 숫자: ${esc(sec.history)}` : ""}</div>`);
    // 사용자 11/6 '업종 PER 인지, 어떻게 계산된 건지 헷갈려' → 공식으로 계산한 평균이 아니라 위 근거 숫자를 보고 정한 세 단계
    out.push(`<div class="note src">📐 어떻게 정했나: 공식으로 계산한 평균이 아니에요. 증권사 리포트·기사에 나온 이 업종 회사들의 PER(12개월 선행)을 모아 보고 <b>바닥</b> = 업종이 가장 싸게 거래된 수준, <b>보통</b> = 평소 받는 범위, <b>최고</b> = 리레이팅 때 받아 본 수준으로 정한 값이에요 (2026-10-26 조사).${sec.basis ? `<br>→ ${esc(sec.basis)}` : ""}</div>`);
  }
  if (sec?.tight) out.push(`<div class="note">📏 적정주가에 쓰는 배수 (사용자 원칙): 🔴 긴축·약세장 <b>${sec.tight.map((x) => n(x, 1)).join(" · ")}배</b> · 🐂 강세장 <b>${(sec.easy || []).map((x) => n(x, 1)).join(" · ")}배</b> <span class="src">— 하락장엔 지금 PER 근처에서 보수적으로, 금리 인하·수급이 들어올 때 넓힘</span></div>`);
  (sec?.notes || []).forEach((x) => out.push(`<div class="note src">📝 ${esc(x.date)} ${esc(x.source)}: ${esc(x.text)}</div>`));
  if (ind && (ind.per || ind.peer_med)) out.push(`<div class="note src">🏭 네이버 업종 PER${ind.wics ? ` (WICS ${esc(ind.wics)})` : ""}: 최근 4분기 ${ind.per == null ? "-" : n(ind.per, 1) + "배"}${ind.peer_med ? ` · 같은 업종 ${ind.peers.length}곳 중앙값 <b>${n(ind.peer_med, 1)}배</b> (${ind.peers.filter((p) => p.per).map((p) => `${esc(p.name)} ${n(p.per, 1)}${p.fwd ? "" : "*"}`).join(" · ")})` : ""}${ind.peers.some((p) => p.per && !p.fwd) ? " <span>* 추정치 없어 현재 PER</span>" : ""}<br><span>↳ 최근 4분기 = 업종 전체가 지난 1년 실제로 번 이익 기준 PER (와이즈리포트) · 중앙값 = 네이버가 고른 같은 업종 회사들의 추정 PER 가운데 값 — 둘 다 매일 자동</span></div>`);
  if (s.rerating) out.push(`<div class="note src">🔁 리레이팅: ${esc(s.rerating)}</div>`);
  return warn + (out.length ? `<details class="fvt" onclick="event.stopPropagation()"><summary class="chart-title" style="margin-top:6px">🏷 업종 PER · 리레이팅 메모</summary>${out.join("")}</details>` : "") + pbrMemoBox(c);
}
// 🏷 업종 PBR · 리레이팅 메모 (사용자 11/6: 업종 PER 메모처럼 — 이 종목 PBR 10년 하단·평균·상단 + 업종 PBR 하단·평균·상단) — PBR 종목만, 열 때 stocks/*.json 으로 계산
const pbrKey = (c) => c.scen?.sector?.name || c.industry;
const pbrMemoBox = (c) => ((c.methods || []).includes("PBR") && c.market !== "US" ? `<details class="fvt pbrmemo" data-code="${esc(c.code)}" onclick="event.stopPropagation()"><summary class="chart-title" style="margin-top:6px">🏷 업종 PBR · 리레이팅 메모${c.scen?.ind?.pbr_med ? ` <span class="src">같은 업종 지금 TTM PBR ${n(c.scen.ind.pbr_med, 2)}배</span>` : ""}</summary><div class="pmb src">불러오는 중…</div></details>` : "");
document.addEventListener("toggle", async (e) => {
  const el = e.target;
  if (!el.classList?.contains("pbrmemo") || !el.open || el.dataset.done) return;
  el.dataset.done = 1;
  const c = DASH.stocks.find((x) => x.code === el.dataset.code) || {}, v = encodeURIComponent(DASH.updated_at);
  const mem = DASH.stocks.filter((x) => pbrKey(x) === pbrKey(c) && (x.methods || []).includes("PBR") && x.market !== "US" && !/우$/.test(x.name));
  try {
    const ds = await Promise.all(mem.map((x) => fetch(`data/stocks/${x.code}.json?v=${v}`).then((r) => r.json()).catch(() => null)));
    el.querySelector(".pmb").outerHTML = pbrMemoHTML(c, ds.filter((d) => d?.bands?.PBR?.mult?.length));
  } catch (_) { el.querySelector(".pmb").textContent = "자료를 못 불러왔어요"; }
}, true);
function pbrStats(dates, mult) {  // 10년 주간 PBR → 가장 낮음 · 하위 10% · 평균 · 상위 10% · 가장 높음 (compute.py stats 와 같은 잣대)
  const cut = `${+dates.at(-1).slice(0, 4) - 10}${dates.at(-1).slice(4)}`, v = mult.filter((m, i) => m > 0 && dates[i] >= cut).sort((a, b) => a - b);
  if (v.length < 20) return null;
  const q = (p) => v[Math.min(v.length - 1, Math.floor((p / 100) * (v.length - 1)))];
  return { min: v[0], low: q(10), avg: v.reduce((a, b) => a + b, 0) / v.length, high: q(90), max: v.at(-1), from: dates.find((d) => d >= cut), cur: [...mult].reverse().find((m) => m > 0), n: v.length };
}
function pbrMemoHTML(c, ds) {
  const me = ds.find((d) => d.code === c.code), f = (x) => (x == null ? "-" : n(x, 2) + "배");
  const row = (nm, st, b) => (st ? `<tr><td style="text-align:left">${b ? `<b>${nm}</b>` : nm}</td><td>${f(st.low)}</td><td><b>${f(st.avg)}</b></td><td>${f(st.high)}</td><td><b>${f(st.cur)}</b></td></tr>` : "");
  const span = (nm, st) => (st ? `${nm} ${n(st.min, 2)}~${n(st.max, 2)}배` : "");
  const own = me && pbrStats(me.bands.PBR.dates, me.bands.PBR.mult);
  // 업종 = 사이트가 추적하는 같은 업종 PBR 종목들의 주마다 평균 (현대차·기아 등)
  let sec = null;
  if (ds.length > 1) {
    const base = me || ds[0], maps = ds.map((d) => new Map(d.bands.PBR.dates.map((t, i) => [t, d.bands.PBR.mult[i]])));
    const avg = base.bands.PBR.dates.map((t) => { const xs = maps.map((m) => m.get(t)).filter((x) => x > 0); return xs.length === ds.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null; });
    sec = pbrStats(base.bands.PBR.dates, avg.map((x) => x ?? 0));
  }
  const ind = c.scen?.ind, ps = c.scen?.pbr_sec, key = pbrKey(c);
  const where = own ? (own.cur <= own.low ? "10년 하단(하위 10%) 아래 — 가장 싼 쪽" : own.cur >= own.high ? "10년 상단(상위 10%) 위 — 가장 비싼 쪽" : own.cur < own.avg ? "10년 평균 아래" : "10년 평균 위") : "";
  return `${own ? `<div class="note" style="margin-top:4px">지금 ${esc(c.name)} PBR <b>${f(own.cur)}</b> → ${where}${sec ? ` · ${esc(key)} 업종(추적 ${ds.length}곳 평균) 지금 ${f(sec.cur)}, 업종 평균 ${f(sec.avg)}` : ""}</div>` : ""}
    <div class="tbl-wrap"><table class="compact" style="width:100%;margin-top:4px"><thead><tr><th style="text-align:left">10년 FY PBR</th><th>하단</th><th>평균</th><th>상단</th><th>지금</th></tr></thead><tbody>
      ${row(esc(c.name), own, true)}${sec ? row(`${esc(key)} 업종`, sec) : ""}
      ${ds.filter((d) => d.code !== c.code).map((d) => row(`<span class="src">${esc(d.name)}</span>`, pbrStats(d.bands.PBR.dates, d.bands.PBR.mult))).join("")}</tbody></table></div>
    <div class="note src">가장 낮음~가장 높음: ${[span(esc(c.name), own), span(`${esc(key)} 업종`, sec)].filter(Boolean).join(" · ")} · 하단 = 10년 중 아래 10% 자리 · 상단 = 위 10% 자리 · ${sec ? `업종 = 사이트가 추적하는 ${ds.map((d) => esc(d.name)).join("·")} 의 주마다 평균 · ` : ""}PBR = 주가 ÷ 그때 기준 1년 뒤 BPS (주간, ${esc((own || sec)?.from?.slice(0, 4) || "")}년~) · 위 카드의 12MF PBR 과 기준이 달라요${ds.length < 2 ? ` · ${esc(key)} 업종은 사이트가 이 종목만 추적해서 업종 줄이 없어요` : ""}</div>
    ${ind?.pbr_med ? `<div class="note">🏭 지금 같은 업종 TTM PBR (네이버 = 마지막 발표 BPS)${ind.wics ? ` (WICS ${esc(ind.wics)})` : ""}: ${ind.peers.filter((p) => p.pbr > 0).length}곳 중앙값 <b>${n(ind.pbr_med, 2)}배</b>${ind.pbr_own ? ` · ${esc(c.name)} ${n(ind.pbr_own, 2)}배 (${pct((ind.pbr_own / ind.pbr_med - 1) * 100, 0, true)})` : ""}
      <span class="src">(${ind.peers.filter((p) => p.pbr > 0).map((p) => `${esc(p.name)} ${n(p.pbr, 2)}`).join(" · ")}) · 네이버, 지난 결산 BPS 기준</span></div>` : ""}
    ${ps?.history ? `<div class="note src">📰 ${esc(ps.name || key)} PBR 역사 (리포트·기사): ${esc(ps.history)}</div>` : ""}
    ${ps?.rerating ? `<div class="note src">🔁 PBR 리레이팅: ${esc(ps.rerating)}</div>` : ""}
    ${(ps?.links || []).length ? `<div class="note src">출처: ${ps.links.map((l) => `<a href="${esc(l.u)}" target="_blank" rel="noopener">${esc(l.t)}</a>`).join(" · ")}</div>` : ""}
    <div class="kidbox" style="margin-top:6px">🐣 PBR 은 '회사 순자산의 몇 배에 거래되나'예요. 이 종목과 같은 업종의 지난 10년 하단·평균·상단을 나란히 보면, 지금이 업종보다 싼지·비싼지와 역사적으로 어디쯤인지 같이 볼 수 있어요.</div>`;
}
// 성장률 방식 (내 엑셀 '소몽의 적정주가 템플릿'): 기준 PER = 성장률 · 업종 중앙값 · 업종 바닥 중 가장 낮은 값 × 1 · 1.25 · 1.5 (사용자 11/6)
function growthHTML(c) {
  const g = c.scen?.growth;
  if (!g) return "";
  const usd = c.currency === "USD";
  const fmtE = (v) => (v == null ? "-" : usd ? n(v, 2) : n(v));
  const fmtP = (v) => (v == null ? "-" : usd ? "$" + n(v, 0) : n(v));
  const e27 = c.scen.e27, alt = c.scen.alt;
  const warn = alt ? `<div class="warnbox" style="margin-top:6px">⚠ 과거 성장률과 앞으로 예상 성장률이 2배 넘게 달라요. 다른 쪽(${n(alt.g, 1)}%)으로 계산하면
    Bear ${fmtP(alt.bear)} · <b>Base ${fmtP(alt.base)}</b> (${pct((alt.base / c.price - 1) * 100, 0, true)}) · Bull ${fmtP(alt.bull)}</div>` : "";
  return `<details class="fvt" onclick="event.stopPropagation()"><summary class="chart-title" style="margin-top:6px">🔎 성장률 계산 자세히 <span class="src">출처 · 연도별</span>${alt ? ' <span class="pill yellow">⚠ 성장률 차이 큼</span>' : ""}${saDue(c) ? ' <span class="pill red">🔴 시킹알파 갱신 필요</span>' : ""}</summary>${warn}
    ${waysHTML(c, fmtP)}
    <div class="note">쓴 성장률: <b>${esc(g.src)}</b></div>
    <div class="note">기본값(${esc(g.window)} EPS 성장률 중앙값) <b>${g.median == null ? "-" : n(g.median, 1) + "%"}</b> · 보정값 ${g.adj == null ? "-" : `<b>${n(g.adj, 1)}%</b> <span class="src">${esc(g.adj_src || "")}</span>`}</div>
    <div class="tbl-wrap"><table class="compact" style="margin-top:6px"><thead><tr><th style="text-align:left">EPS</th>${g.years.map((y) => `<th>${esc(y)}</th>`).join("")}</tr></thead><tbody>
      <tr><td>EPS</td>${g.eps.map((v) => `<td>${fmtE(v)}</td>`).join("")}</tr>
      <tr><td>성장률</td>${g.yoy.map((v) => `<td class="${v != null && v < 0 ? "dear" : ""}">${v == null ? "-" : n(v, 0) + "%"}</td>`).join("")}</tr></tbody></table></div>
    <table class="compact" style="width:100%;margin-top:6px"><thead><tr><th style="text-align:left">적정 PER</th><th>배수</th><th>× 12MF EPS</th>${e27 ? "<th>× 27E EPS</th>" : ""}</tr></thead><tbody>
      ${[["Bear 하방 (기준 × 1)", "bear"], ["Base 적정주가 (× 1.25)", "base"], ["Bull 상방 (× 1.5)", "bull"]].map(([l, k]) => `<tr><td>${l}</td><td style="text-align:right">${n(g.mult[k], 1)}배${g.raw && g.raw[k] !== g.mult[k] ? `<br><span class="src">성장률로는 ${n(g.raw[k], 1)}</span>` : ""}</td>
        <td style="text-align:right"><b>${fmtP(c.scen[k])}</b></td>${e27 ? `<td style="text-align:right">${fmtP(e27[k])}</td>` : ""}</tr>`).join("")}</tbody></table>
    ${c.eps_srcs && Object.keys(c.eps_srcs).length ? `<div class="chart-title" style="margin-top:8px"><b>EPS 추정치 출처</b> <span class="src">시킹알파(유료) 대신 받을 수 있는 출처들의 평균을 써요</span></div>
      <div class="tbl-wrap"><table class="compact"><thead><tr><th style="text-align:left">연도</th>${["야후", "나스닥", "Finviz", "평균"].map((k) => `<th>${k}</th>`).join("")}</tr></thead><tbody>
      ${Object.entries(c.eps_srcs).map(([y, s]) => `<tr><td>${esc(y)}${s.note ? " ⚠" : ""}</td>${["야후", "나스닥", "Finviz", "평균"].map((k) => `<td${k === "평균" ? ' style="font-weight:700"' : ""}>${s[k] == null ? "-" : n(s[k], 2)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
      ${Object.values(c.eps_srcs).some((s) => s.note) ? `<div class="note src">⚠ = 출처끼리 15% 넘게 달라서 평균 대신 야후 값을 썼어요 (일회성 이익 포함 여부 등 기준 차이)</div>` : ""}` : ""}
    <div class="note src">기준 PER = 성장률(13% → 13배) · 같은 업종 중앙값 · 업종 바닥 중 가장 낮은(보수적인) 값 → 하방 × 1 · 적정주가 × 1.25 · 상방 × 1.5 (지금 긴축·약세장) · 🐂 강세장 칸은 × 1.5 · 1.75 · 2 (사용자 원칙 11/6) · 한국은 컨센서스 3년 영업이익 성장률(해마다 성장률 평균), 미국은 3~5년 EPS 성장률 · 성장률로 잡은 하방이 지금 가격보다 50% 넘게 높으면 성장률이 너무 센 것이라 업종 PER(없으면 이 종목 PER 밴드) · PER·PBR 을 같이 보는 종목은 PBR 밴드 값과 평균</div>
  </details>`;
}
// ④ 내가 정한 PER: 12MF EPS × 내 PER = 적정주가 · 기준 PER 대비 몇 배인지 (하방 ×1 · 적정 ×1.25 · 상방 ×1.5 · 강세장 ×2 와 같은 잣대)
const MYPER = {};
const myPerGet = (code) => { try { const v = parseFloat(localStorage.getItem("myper:" + code)); return v > 0 ? v : null; } catch (_) { return null; } };
function myPerOut(code, per) {
  const m = MYPER[code];
  if (!m || !(per > 0) || !m.e12) return '<span class="src">숫자를 넣으면 적정주가가 나와요</span>';
  const v = m.e12 * per, k = m.g > 0 ? per / m.g : null;
  return `<b>${m.fmtP(v)}</b> <em class="${v >= m.price ? "up" : "dn"}">${pct((v / m.price - 1) * 100, 0, true)}</em>${k ? `<div class="src">기준 PER ${n(m.g, 1)}배의 ${n(k, 2)}배 — ${k < 1 ? "하방(×1)보다 낮음" : k <= 1.25 ? "하방 ×1 ~ 적정 ×1.25 사이" : k <= 1.5 ? "적정 ×1.25 ~ 상방 ×1.5 사이" : k <= 2 ? "🐂 강세장 범위 (×1.5 ~ 2)" : "강세장 ×2 보다 높음"}</div>` : ""}`;
}
document.addEventListener("input", (e) => {
  const t = e.target;
  if (!t.matches?.(".myper")) return;
  const v = parseFloat(t.value), code = t.dataset.code;
  try { if (v > 0) localStorage.setItem("myper:" + code, String(v)); else localStorage.removeItem("myper:" + code); } catch (_) { /* 저장 못 해도 계산은 보여 줌 */ }
  t.closest("tr").querySelector(".myper-out").innerHTML = myPerOut(code, v);
});
// 내 엑셀의 적정주가 방법 4가지를 나란히: ① 기본값 ② 보정값 ③ Finviz (성장률 × 1 / 1.25 / 1.5, 업종과 비교 전) ④ 내가 정한 PER (칸에 입력 · 없으면 somong.yaml my.my_per)
function waysHTML(c, fmtP) {
  const w = c.scen?.ways, e12 = c.scen?.e12;
  if (!w || !e12) return "";
  const my = smData(c)?.my || {};
  const up = (v) => (v == null ? "" : ` <em class="${v >= c.price ? "up" : "dn"}">${pct((v / c.price - 1) * 100, 0, true)}</em>`);
  const rows = w.map((x, i) => `<tr${x.used ? ' style="font-weight:700"' : ""}><td style="text-align:left">${"①②③"[i]} ${esc(x.name)}${x.used ? " ✔" : ""}<div class="src">${esc(x.src)}</div></td>
    <td>${x.g == null ? "-" : n(x.g, 1) + "%"}</td>${["bear", "base", "bull"].map((k) => `<td>${x[k] == null ? "-" : fmtP(x[k]) + up(x[k])}</td>`).join("")}</tr>`).join("");
  // ④ 칸에 숫자만 넣으면 바로 계산 (사용자 2026-11-03: 깃허브 편집은 어려움) — 이 기기 브라우저에 저장, 비어 있으면 somong.yaml my_per · EPS 가 바뀌면 저절로 다시 계산
  MYPER[c.code] = { e12, price: c.price, g: c.scen.growth?.x ?? w.find((x) => x.used)?.g, fmtP };
  const per = myPerGet(c.code) ?? my.my_per ?? null;
  const mine = `<tr><td style="text-align:left">④ 내가 정한 PER<div class="src">${my.my_per_note ? `${esc(my.my_per_note)} · ` : ""}칸에 숫자만 넣으면 바로 계산 (이 휴대폰에 저장)</div></td>
    <td><input type="number" inputmode="decimal" min="0" step="0.5" class="myper" data-code="${esc(c.code)}" value="${per ?? ""}" placeholder="예: 20" aria-label="내가 정한 PER" onclick="event.stopPropagation()"> 배</td>
    <td colspan="3" class="myper-out" style="text-align:left">${myPerOut(c.code, per)}</td></tr>`;
  const sa = (c.scen.ltg_cmp || [])[0]?.[1];
  const cmp = (c.scen.ltg_cmp || []).length ? `<div class="note">3~5년 EPS 성장률 출처 비교: ${c.scen.ltg_cmp.map(([k, v], i) => `${esc(k)} <b>${v == null ? "-" : n(v, 1) + "%"}</b>${i && v != null && sa != null ? ` <span class="src">(시킹알파와 ${v - sa >= 0 ? "+" : ""}${n(v - sa, 1)}%p)</span>` : ""}`).join(" · ")}</div>` : "";
  const age = saAge(c);
  const stale = c.scen.ltg_cmp ? (sa == null ? `<div class="warnbox" style="margin-top:6px">⚠ <b>시킹알파 값이 비어 있어요.</b> 시킹알파 → ${esc(c.code)} → Growth 탭 'EPS FWD Long Term Growth (3-5Y CAGR)' 숫자를 config/somong.yaml 의 sa_ltg 에 적어 주세요.</div>`
    : saDue(c) ? `<div class="warnbox" style="margin-top:6px;border-color:var(--bad);background:var(--bad-bg)">🔴 <b>시킹알파 값 갱신 필요!</b> 마지막 확인 ${esc(c.scen.sa_date)} (${age}일 전 · ${esc(saDue(c))}) — 실적 발표 뒤 바뀌었을 수 있으니 Growth 탭에서 다시 확인해 주세요.${(c.scen.ways || []).some((w) => w.name === "보정값" && /대체/.test(w.src)) ? " 그동안은 평소 시킹알파와 가장 가까웠던 출처로 대신 계산하고 있어요." : ""}</div>`
    : `<div class="note src">시킹알파 값 확인일 ${esc(c.scen.sa_date || "-")} (${age ?? "-"}일 전) · 90일이 지나면 빨간 표시로 갱신하라고 알려줘요</div>`) : "";
  return `${stale}<div class="chart-title" style="margin-top:8px"><b>적정주가 4가지 비교</b> <span class="src">12MF EPS ${fmtP(e12)} 기준 · ✔ = 위 Bear/Base/Bull 에 쓴 방법 · 성장률만으로 계산한 값 (업종 중앙값·바닥과 비교 전)${(c.scen.parts || []).length > 1 ? " (위 값은 PBR 밴드와 평균이라 다를 수 있어요)" : ""}</span></div>
    <div class="tbl-wrap"><table class="compact"><thead><tr><th style="text-align:left">방법</th><th>성장률</th><th>Bear ×1</th><th>Base ×1.25</th><th>Bull ×1.5</th></tr></thead><tbody>${rows}${mine}</tbody></table></div>${cmp}${c.scen.ltg_note ? `<div class="note src">${esc(c.scen.ltg_note)}</div>` : ""}`;
}
// 시킹알파 3-5Y 성장률을 마지막으로 확인한 뒤 지난 날 수 (직접 입력값이라 분기마다 갱신 필요)
function saAge(c) {
  const d = c.scen?.sa_date || c.sa_div?.date;
  return d ? Math.floor((Date.now() - new Date(d + "T00:00:00+09:00")) / 864e5) : null;
}
// 📬 시킹알파 값을 다시 받아야 할 때 (사용자가 올려 줌): 값 없음 · 확인한 뒤 실적 발표(2일 지나 — 애널리스트 추정이 바뀔 시간) · 90일 지남
function saDue(c) {
  if (!c.scen?.ltg_cmp && !c.sa_div) return "";
  const sd = c.scen?.sa_date || c.sa_div?.date, kd = c.kq_date, age = saAge(c);
  if (!sd || (c.scen?.ltg_cmp && c.scen.ltg_cmp[0][1] == null && !c.sa_div)) return "값 없음";
  if (kd && kd > sd && Date.now() - new Date(kd + "T00:00:00+09:00") > 2 * 864e5) return `${kd.slice(5).replace("-", "/")} 실적 발표 뒤 아직`;
  return age > 90 ? `${age}일 지남` : "";
}
function saAlertHTML() {  // 🇺🇸 보유 탭 맨 위
  if (MKT !== "US") return "";
  const L = DASH.stocks.filter((c) => mktOf(c.code) === "US" && saDue(c));
  if (!L.length) return "";
  return `<div class="warnbox" style="margin-top:12px">📬 <b>시킹알파 숫자 올려 주세요</b> (${L.length}종목) <span class="src">실적 발표 뒤 2일이 지났거나 · 값이 없거나 · 90일 지난 종목</span>
    <div style="margin-top:4px">${L.map((c) => `<a href="https://seekingalpha.com/symbol/${encodeURIComponent(c.code)}${c.sa_div ? "" : "/growth"}" target="_blank" rel="noopener">${esc(c.name)}</a> <span class="src">${esc(saDue(c))}</span>`).join(" · ")}</div>
    <div class="src" style="margin-top:4px">Growth 탭 'EPS FWD Long Term Growth (3-5Y CAGR)' 줄(배당주는 Dividends 탭)을 캡처해 채팅에 올려 주시면 config/somong.yaml 에 적어 둘게요</div></div>`;
}
// 미국: 내 엑셀 '소몽의 적정주가 템플릿' (성장률 × 100~200 = 적정 PER, × 올해 EPS)
function somongHTML(c) {
  const s = c.us_tpl?.somong;
  if (!s) return "";
  const $f = (v) => (v == null ? "-" : "$" + n(v, 0));
  const up = (v) => (v == null ? "-" : `<b class="${v >= 0 ? "up" : "dn"}">${pct(v, 0, true)}</b>`);
  const box = (title, k, note) => {
    const x = s[k];
    if (!x) return `<div class="note">${title}: 계산할 수 없어요 (성장률이 0 이하이거나 EPS 가 없음)</div>`;
    return `<div class="tpl"><div class="tpl-t">${title} <span class="src">성장률 ${n(x.growth, 1)}% ${note}</span></div>
      <table class="compact" style="width:100%"><thead><tr><th style="text-align:left"></th><th>적정 PER</th><th>적정주가</th></tr></thead><tbody>
      <tr><td>보통 (성장률 × 100~200)</td><td>${n(x.mult.base_lo, 0)}~${n(x.mult.base_hi, 0)}배</td><td>${$f(x.price.base_lo)}~${$f(x.price.base_hi)}</td></tr>
      <tr><td>강세장 (× 150~250)</td><td>${n(x.mult.bull_lo, 0)}~${n(x.mult.bull_hi, 0)}배</td><td>${$f(x.price.bull_lo)}~${$f(x.price.bull_hi)}</td></tr></tbody></table>
      <div class="note">목표주가 보수 ${$f(x.price.base_hi)} (${up(x.up_cons)}) · 강세 ${$f(x.price.bull_hi)} (${up(x.up_bull)})</div></div>`;
  };
  return `<details class="fvt" onclick="event.stopPropagation()"><summary class="chart-title" style="margin-top:10px">🔭 3년 뒤 주가 가정 <span class="src">${esc(c.us_tpl.per_grid?.year || "28E")} EPS × PER 20~110배 · 지금 PER ${n(s.cur_mult, 1)}배</span></summary>
    ${c.us_tpl.finviz_5y != null ? `<div class="note">Finviz EPS next 5Y <b>${n(c.us_tpl.finviz_5y, 1)}%</b> <span class="src">(적정 PER 계산의 보정값 후보)</span></div>` : ""}
    ${(c.us_tpl.per_grid?.rows || []).length ? `<div class="tpl"><div class="tpl-t">${esc(c.us_tpl.per_grid.year)}(3년 뒤) 주가 가정 <span class="src">${esc(c.us_tpl.per_grid.year)} EPS $${n(c.us_tpl.per_grid.eps, 2)} × PER</span></div>
      <div class="pergrid">${c.us_tpl.per_grid.rows.map(([m, p]) => `<div><span>${m}배</span><b>${$f(p)}</b><em class="${p >= c.price ? "up" : "dn"}">${pct((p / c.price - 1) * 100, 0, true)}</em></div>`).join("")}</div></div>` : ""}
    <div class="note src">내 엑셀 '28년(3년 뒤) 주가 가정, PER 밴드 활용' 표 · 상승여력이 마이너스면 미래 성장을 이미 주가에 먼저 반영했거나 월가 예상이 보수적인 경우</div>
  </details>`;
}
// 내 엑셀 '소몽의 주가 판독기' (24.8.28): 4가지를 1~5점으로 매겨 평균 → 바늘 게이지 (1 공포 … 5 광기)
const MOOD = ["공포", "불안", "중립", "과열", "광기"];
const MOOD_ACT = ["역발상 매수(장기)", "분할 매수", "매매 보류", "매도 준비", "분할 매도"]; // 내 엑셀 '매매 판단' 표
const MOOD_COLORS = ["#2a78d6", "#5fb3e8", "#9aa0a6", "#f0a24a", "#d9442b"];
function readerScores(c) {
  const up = (th, v) => (v == null ? null : th.findIndex((x) => v < x) + 1 || th.length + 1); // 구간 → 1~5
  const mkt = DASH.signals?.us?.per;
  const t = c.us_tpl?.tipranks;
  const upside = t && t.avg ? (t.avg / c.price - 1) * 100 : null;
  return [
    ["시장 12MF P/E", mkt, up([15, 16, 18, 19], mkt), `S&P500 · ~15 공포 · 15~16 불안 · 16~18 중립 · 18~19 과열 · 19~ 광기`, `${n(mkt, 1)}배`],
    ["종목 12MF P/E", c.fwd_per, up([10, 20, 30, 50], c.fwd_per), `~10 공포 · 10~20 불안 · 20~30 중립 · 30~50 과열 · 50~ 광기`, `${n(c.fwd_per, 1)}배`],
    ["목표주가 상승여력", upside, upside == null ? null : 6 - up([0, 5, 10, 20], upside), `${esc((t?.src || "TipRanks").split(" ·")[0])} 평균 $${n(t?.avg, 0)} 대비 · 20%~ 공포 · 10~20 불안 · 5~10 중립 · 0~5 과열 · 0% 미만 광기`, pct(upside, 0, true)],
    ["PEG", c.tbl?.peg, up([1, 1.5, 2, 2.5], c.tbl?.peg), `~1 공포 · 1~1.5 불안 · 1.5~2 중립 · 2~2.5 과열 · 2.5~ 광기`, n(c.tbl?.peg, 2)],
  ];
}
function readerHTML(c) {
  if (c.market !== "US") return "";
  const sc = readerScores(c), got = sc.filter((x) => x[2] != null);
  if (got.length < 2) return "";
  const avg = got.reduce((a, x) => a + x[2], 0) / got.length;
  return `<div class="tpl" onclick="event.stopPropagation()"><div class="tpl-t">🧭 주가 판독기 <span class="src">내 엑셀 템플릿 · 4가지 점수 평균</span></div>
    <div class="gauge"><div class="gauge-c"><canvas id="gg-${esc(c.code)}" data-v="${avg}"></canvas></div><div class="gauge-v"><b style="color:${MOOD_COLORS[Math.round(avg) - 1]}">${MOOD[Math.round(avg) - 1]}</b><span>${n(avg, 1)} / 5</span></div></div>
    <div class="moodact">내 엑셀 '매매 판단' 표 기준: <b style="color:${MOOD_COLORS[Math.round(avg) - 1]}">${MOOD[Math.round(avg) - 1]} = ${MOOD_ACT[Math.round(avg) - 1]}</b>
      <div class="src">공포 → 역발상 매수(장기) · 불안 → 분할 매수 · 중립 → 매매 보류 · 과열 → 매도 준비 · 광기 → 분할 매도 <br>(내가 정해 둔 원칙을 보여주는 것이고, 이 사이트의 추천은 아니에요)</div></div>
    <table class="compact" style="width:100%">${sc.map(([lab, , s, why, val]) => `<tr><td>${lab} <b class="rv">${esc(val)}</b><br><span class="src">${esc(why)}</span></td>
      <td style="text-align:right;white-space:nowrap">${s == null ? "-" : `<b style="color:${MOOD_COLORS[s - 1]}">${s} ${MOOD[s - 1]}</b>`}</td></tr>`).join("")}</table></div>`;
}
const needle = { id: "needle", afterDatasetsDraw(ch) {
  const v = +ch.canvas.dataset.v, m = ch.getDatasetMeta(0).data[0];
  if (!m || !v) return;
  const a = Math.PI + ((v - 0.5) / 5) * Math.PI, r = m.outerRadius * 0.95, g = ch.ctx;
  g.save(); g.translate(m.x, m.y); g.rotate(a); g.fillStyle = css("--ink");
  g.beginPath(); g.moveTo(0, -4); g.lineTo(r, 0); g.lineTo(0, 4); g.fill();
  g.beginPath(); g.arc(0, 0, 6, 0, Math.PI * 2); g.fill(); g.restore();
} };
function drawGauges(list) {
  for (const c of list) {
    const cv = document.getElementById(`gg-${c.code}`);
    if (!cv) continue;
    if (charts.has(cv.id)) charts.get(cv.id).destroy();
    charts.set(cv.id, new Chart(cv, { type: "doughnut", plugins: [needle],
      data: { labels: MOOD, datasets: [{ data: [1, 1, 1, 1, 1], backgroundColor: MOOD_COLORS, borderWidth: 2, borderColor: css("--surface") }] },
      options: { responsive: true, maintainAspectRatio: false, animation: false, rotation: -90, circumference: 180, cutout: "62%",
        plugins: { legend: { display: false }, tooltip: { enabled: false } } } }));
  }
}

// 🏦 월가 의견: 증권사 의견·목표주가 변경 (야후) + 에테르 텔레그램 리서치 채널 글
function streetHTML(c) {
  const st = c.us_tpl?.street;
  if (!st || (!st.ratings && !(st.posts || []).length)) return "";
  const r = st.ratings, s = r?.summary;
  const actCls = { 상향: "up", 하향: "dn", 신규: "", 유지: "", 재확인: "" };
  const tbl = r && r.rows.length ? `<table class="compact" style="width:100%;margin-top:6px"><thead><tr><th style="text-align:left">날짜 · 증권사</th><th>의견</th><th>목표가</th></tr></thead><tbody>
    ${r.rows.slice(0, 12).map((x) => `<tr><td>${esc(x.date.slice(5))} <b>${esc(x.firm)}</b></td>
      <td style="text-align:right"><span class="${actCls[x.action] || ""}">${esc(x.action)}</span> ${x.from && x.from !== x.to ? `${esc(x.from)}→` : ""}${esc(x.to)}</td>
      <td style="text-align:right;white-space:nowrap">${x.pt == null ? "-" : `${x.prior && x.prior !== x.pt ? `$${n(x.prior)}→` : ""}<b class="${x.pt_action === "올림" ? "up" : x.pt_action === "내림" ? "dn" : ""}">$${n(x.pt)}</b>`}</td></tr>`).join("")}</tbody></table>` : "";
  const posts = (st.posts || []).map((p) => `<details class="post"><summary>${p.new ? '<span class="pill green">🆕</span> ' : ""}<span class="src">${esc(p.date)} · ${esc(p.ch || "에테르")}${(p.also || []).length ? ` (${esc(p.also.join("·"))}에도 같은 내용)` : ""}</span> ${esc(p.title)}</summary>
    <div class="pq-b" style="white-space:pre-line">${esc(p.excerpt)}${p.excerpt.length >= 600 ? "…" : ""}</div><a href="${esc(p.url)}" target="_blank" rel="noopener">원문 보기 →</a></details>`).join("");
  const latest = (st.posts || [])[0];
  return `<details class="fvt" onclick="event.stopPropagation()"><summary class="chart-title" style="margin-top:10px">🏦 월가 의견
      ${s ? `<span class="src">최근 ${r.days}일: 의견 상향 <b class="up">${s.up}</b> · 하향 <b class="dn">${s.down}</b> · 목표가 올림 <b class="up">${s.raise}</b> · 내림 <b class="dn">${s.lower}</b></span>` : ""}
      ${latest ? `<div class="src">📰 채널 최신 ${esc(latest.date.slice(5, 10))} (${esc(latest.ch || "에테르")}): ${esc(latest.title.slice(0, 50))}</div>` : ""}</summary>
    ${tbl}
    ${posts ? `<div class="chart-title" style="margin-top:10px"><b>📰 텔레그램 리서치 채널</b> <span class="src">에테르의 일본&미국 리서치 · 본루팡 · 펀디지(fundeasy_choi) · 이 종목이 나온 글, 여러 채널에 같은 내용은 하나만 · 🆕 = 지난 갱신 이후 새 글</span></div>${posts}` : ""}
    <div class="note src">의견 변경: 야후 파이낸스(증권사 발표 기록) · 채널 글은 앞부분만, 전체는 원문 링크에서 · 증권사 의견을 옮긴 것이고 이 사이트의 추천은 아니에요</div>
  </details>`;
}

// TipRanks 애널리스트 목표주가 (최근 3개월)
function tipranksHTML(c) {
  const t = c.us_tpl?.tipranks;
  if (!t || !t.avg) return "";
  const cell = (lab, v) => `<div><span>${lab}</span><b>$${n(v, 0)}</b><em class="${v >= c.price ? "up" : "dn"}">${pct((v / c.price - 1) * 100, 0, true)}</em></div>`;
  return `<div class="tpl" onclick="event.stopPropagation()"><div class="tpl-t">🎯 애널리스트 목표주가 <span class="src">${esc(t.src || "TipRanks · 최근 3개월")} · ${t.n ?? "-"}명</span></div>
    <div class="scen3" style="margin-top:6px">${cell("최저", t.low)}${cell("평균", t.avg)}${cell("최고", t.high)}</div>
    <div class="note">의견 수: 매수 ${t.buy ?? "-"} · 보유 ${t.hold ?? "-"} · 매도 ${t.sell ?? "-"} <span class="src">(애널리스트 의견을 옮긴 것, 이 사이트의 추천 아님)</span></div></div>`;
}
// 📐 PEG 4개 (사용자 11/12): 12MF PER ÷ 내년·내후년 영업이익 증가율 · EPS 증가율 (전년 대비) — 영업이익 = 와이즈리포트 예상 (tbl.op_g),
//    EPS 증가율 = 그해 PER 끼리 (같은 주가라 EPS 27E÷26E = PER 26E÷27E) · 미국은 무료 영업이익 예상이 없어 영업이익 줄은 '-'
function peg4(c, bare = false) {  // bare = 위에 새 PEG 한 줄(pegHow)이 있으면 제목 없이 표만 · PER 도 그 줄과 같은 내년 예상 PER
  const ph = c.tbl?.peg_how, p = ph?.per ?? c.fwd_per, t = c.tbl || {}, P = c.fwd_mult?.PER || {}, y0 = new Date().getFullYear(), lab = (k) => `${String(y0 + k).slice(2)}E`, Y = [lab(1), lab(2)];
  if (!(p > 0)) return "";
  const opg = (y) => { const i = (t.years || []).indexOf(y); return i > 0 ? t.op_g?.[i - 1] ?? null : null; };
  const epg = (y) => { const a = P[`${String(+y.slice(0, 2) - 1).padStart(2, "0")}E`], b = P[y]; return a > 0 && b > 0 ? (a / b - 1) * 100 : null; };
  if (!Y.some((y) => opg(y) != null || epg(y) != null)) return "";
  const cell = (g) => (g == null ? "-" : g <= 0 ? `<span class="src">감익 ${n(g, 0)}%</span>` : `<b>${n(p / g, 2)}</b> <span class="src">${pct(g, 0, true)}</span>`);
  return `${bare ? `<div class="src">해마다 따로 보면 (같은 PER ÷ 그해 1년 증가율)</div>` : `📐 PEG <span class="src">= 12MF PER ${n(p, 1)} ÷ 1년 증가율</span>`}<table class="peg4"><tr><td></td>${Y.map((y) => `<td class="src">${y}</td>`).join("")}</tr>`
    + [["영업이익", opg], ["EPS", epg]].map(([l, f]) => `<tr><td class="src">${l}</td>${Y.map((y) => `<td>${cell(f(y))}</td>`).join("")}</tr>`).join("") + `</table>`;
}
// 📐 새 PEG 한 줄 + 근거 (사용자 11/18, collector/table.py peg_kr·peg_us → tbl.peg·peg_how — 비교표 PEG 칸과 같은 값)
//    🇰🇷 내년 예상 PER ÷ 영업이익·EPS 연평균 중 낮은 쪽 (첫해가 크게 뛰면 올해부터 2년) · 🇺🇸 내년 예상 PER ÷ 시킹알파(없으면 Finviz → Zacks → 나스닥) + 출처별·내가 정한 성장률
const PEG_FLAG = { big: "성장률이 50% 를 넘어 PEG 가 실제보다 싸 보일 수 있어요", per: "내년 예상 PER 이 12MF PER 과 30% 넘게 달라요" };
function pegHow(c) {
  const h = c.tbl?.peg_how, p = c.tbl?.peg;
  if (!h) return "";
  const G = (v) => (v == null ? "-" : pct(v, 1, true)), us = !!h.srcs, warn = (h.flags || []).filter((f) => PEG_FLAG[f]).map((f) => PEG_FLAG[f]);
  let body;
  if (us) {
    const my = myPerGet(c.code), rows = h.srcs.filter((r) => r[0] !== "내가 정한" || !my).concat(my ? [["내가 정한", my, h.per / my]] : []).filter((r) => r[1] != null);
    const sa = rows.find((r) => r[0] === "시킹알파")?.[1], fv = rows.find((r) => r[0] === "Finviz")?.[1];
    if ((h.flags || []).includes("gap")) warn.unshift(`시킹알파 ${n(sa, 1)}% 와 Finviz ${n(fv, 1)}% 가 ${n(Math.abs(sa - fv), 1)}%p 달라요 — 표의 두 PEG 사이로 보세요`);
    body = `<table class="peg4"><tr><td></td>${rows.map((r) => `<td class="src">${esc(r[0])}</td>`).join("")}</tr>
      <tr><td class="src">성장률</td>${rows.map((r) => `<td class="src">${n(r[1], 1)}%</td>`).join("")}</tr>
      <tr><td class="src">PEG</td>${rows.map((r) => `<td>${r[2] == null ? '<span class="src">-</span>' : r[0] === h.by ? `<b>${n(r[2], 2)}</b>` : n(r[2], 2)}</td>`).join("")}</tr></table>`;
  } else {
    if ((h.flags || []).includes("gap")) warn.unshift(`영업이익 ${G(h.op)} 와 EPS ${G(h.eps)} 가 10%p 넘게 달라요 — 환율·일회성 같은 영업 밖 손익이 섞였을 수 있어 낮은 쪽을 썼어요`);
    body = `<div class="src">연평균 영업이익 ${G(h.op)} · EPS ${G(h.eps)} 중 낮은 쪽${h.jump ? " · 첫해가 크게 뛰어서(또는 작년 적자) 올해부터 계산" : ""}${h.alt && (h.flags || []).includes("gap") ? ` · ${esc(h.alt.by)} 기준이면 ${n(h.alt.peg, 2)}` : ""}${p == null ? " · 이익이 줄어드는 예상이라 PEG 없음" : ""}</div>`;  // '해마다 따로 보면' 4칸 표(peg4)는 뺌 (사용자 11/28 "이해가 안 가 — 모든 종목 다 빼 줘")
  }
  return `📐 PEG <b>${p == null ? "-" : n(p, 2)}</b> <span class="src">= ${esc(h.per_y)} 예상 PER ${n(h.per, 1)} ÷ ${esc(h.by)} ${us ? "3~5년 성장률" : "연평균"} ${G(h.g)}${h.win ? ` (${esc(h.win)})` : ""}</span>${body}
    ${warn.map((w) => `<div class="src" style="color:var(--warn-ink)">⚠ ${w}</div>`).join("")}`;
}
function stockCard(c) {
  const L = LIGHT[c.verdict] || LIGHT.na;
  const gap = c.gap == null ? "N/A" : pct(c.gap * 100, 0, true);
  const pos = c.band_pos;
  const pills = [];
  if (bondAlert(c)) pills.push(`<span class="pill red" data-go="g-val">⚠ 금리 대비 비쌈: 선행 PER ${times(c.fwd_per)} > ${esc(c.bond_label)} 환산 PER ${times(c.bond_per, 1)}</span>`);
  if (c.div_signal) pills.push(`<span class="pill ${c.div_signal === "na" ? "" : c.div_signal}" data-go="g-biz">${LIGHT[c.div_signal]?.emoji || ""} 배당 ${pct(c.div_yield, 2)}</span>`);
  if (c.short_history) pills.push(`<span class="pill" data-go="g-val">📅 PER·PBR 밴드가 ${esc((c.band_start || "").slice(0, 4))}년부터뿐 — 10년이 안 돼 밴드 위치·적정가는 참고만 (누르면 밴드 차트)</span>`);  // 사용자 12/5 "어떤 데이터인지 모르겠다 · 누르면 넘어가게"
  if (c.rerating_warning) pills.push(`<span class="pill yellow" data-go="g-val">⚠ 리레이팅 반영 가능성</span>`);
  if (c.new_orders) pills.push(`<span class="pill green" data-go="g-flow">🆕 새 수주 공시 ${c.new_orders}건</span>`);
  if (c.insider?.major_sell) pills.push(`<span class="pill red" data-go="g-flow">⚠ 대주주 장내매도 ${eok(c.insider.major_sell)} (3개월)</span>`);
  if (c.insider?.exec_sellers) pills.push(`<span class="pill red" data-go="g-flow">⚠ ${c.insider.ceo_sell ? `대표이사 포함 ` : ""}임원 ${c.insider.exec_sellers}명 장내매도 ${eok(c.insider.exec_sell)} (3개월)</span>`);
  if (c.insider?.exec_buyers) pills.push(`<span class="pill green" data-go="g-flow">👀 임원 ${c.insider.exec_buyers}명 장내매수 (3개월)</span>`);
  if (c.kq_new) pills.push(`<span class="pill green" data-go="g-earn">🧾 ${esc(c.kq_new)} 실적 나옴</span>`);
  if (c.kq_wait) pills.push(`<span class="pill yellow" data-go="g-earn">🧾 ${esc(c.kq_wait)} 잠정실적 공시 · 숫자 반영 대기</span>`);
  for (const x of c.holder_changes || []) {
    pills.push(`<span class="pill ${x.chg < 0 ? "red" : "green"}" data-go="g-flow">👥 ${esc(x.name.replace("공단", ""))} 지분 ${x.chg < 0 ? "▼" : "▲"}${n(Math.abs(x.chg), 2)}%p (${esc(x.date.slice(5))})</span>`);
  }
  if ((c.checks || []).some((x) => x.warn)) pills.push(`<span class="pill yellow" data-go="g-past">⚠ 출처 간 EPS 차이 큼</span>`);
  for (const x of expNew(c.code)) pills.unshift(`<span class="pill red" data-go="expw" style="font-weight:700">‼️ ${EXPW_K[x.k].t} ${expPoint(x.k, x.r) || `${x.r.p || `${+x.r.ym.slice(5)}월`} 나옴`}</span>`);  // 가장 중요한 표시라 맨 앞
  const ac = accelOf(c), aw = ac && accVerd(ac.v[accOi(ac)], ac.v[accOi(ac) + 1]);  // 🚀 내년 이익 증가율이 올해보다 높아지나 (accelHTML 과 같은 잣대)
  const ai = ac ? accOi(ac) : 1;
  const newPosts = (c.us_tpl?.street?.posts || []).filter((p) => p.new).length;
  if (newPosts) pills.push(`<span class="pill green" data-go="g-news">🆕 채널 새 글 ${newPosts}개</span>`);
  if (c.dart_check?.warn) pills.push(`<span class="pill yellow" data-go="g-past">⚠ DART 공시와 숫자 차이</span>`);
  const m2 = c.chart?.ma200_state;  // 200일선: 다시 위로 올라왔거나(🔔) 아래에 있을 때만 표시
  if (m2?.cross_up) pills.push(`<span class="pill green">🔔 200일선 위로 다시 올라옴 (${esc(m2.cross_up.slice(5).replace("-", "/"))})</span>`);
  else if (m2 && m2.gap < 0) pills.push(`<span class="pill ${ma200Sig(m2) === "🔴" ? "red" : "yellow"}">${ma200Sig(m2)} 200일선 아래 ${pct(m2.gap, 1)} · 선 ${ma200Dir(m2)}</span>`);
  if (c.fcf?.length === 2 && (c.fcf[0][1] < 0 || c.fcf[1][1] < 0)) {  // 현금흐름이 마이너스이거나 막 플러스로 돌아선 종목만
    const [[, a], [q, b]] = c.fcf, [t, cls] = fcfTag(a, b);
    pills.push(`<span class="pill ${cls === "bad" ? "red" : cls ? "yellow" : "green"}" data-go="g-past">💸 현금흐름 ${t} ${qMoney(b, c.currency === "USD")} (${esc(q)})</span>`);
  }
  let mine = "";
  if (c.avg_price && c.quantity) {
    const r = (c.price / c.avg_price - 1) * 100;
    mine = `<div class="sub">내 평단 ${money(c.avg_price, c.currency)} · ${n(c.quantity)}주 · 수익률 ${pct(r, 1, true)}</div>`;
  }
  // 현재가에 적용된 12개월 선행 EPS·PER (PBR 종목은 BPS·PBR 도): 주가 = EPS × PER
  const pe = [];
  if (c.fwd_per > 0) pe.push(`12MF EPS ${money(c.price / c.fwd_per, c.currency)} × PER <b>${n(c.fwd_per, 1)}배</b>`);
  const pbr = (c.fwd_mult?.PBR || {})["12MF"];
  if (pbr > 0 && (c.methods || []).includes("PBR")) pe.push(`12MF BPS ${money(c.price / pbr, c.currency)} × 12MF PBR <b>${n(pbr, 2)}배</b>`);
  // 📐 PEG (사용자 11/11): 12MF PER ÷ ② 보정값 성장률(시킹알파 3~5년) + 사람들이 많이 보는 값 (Finviz 자동 · 시킹알파 화면은 somong.yaml my.sa_peg 에 적은 값)
  //    미국은 모든 종목 (사용자 11/11): 보정값이 없으면 Finviz 5년 성장률로, 12MF EPS 적자면 '-' + 이유
  const gB = (c.scen?.ways || []).find((w) => w.name === "보정값")?.g, fv5 = c.us_tpl?.finviz_5y, fvp = c.us_tpl?.finviz_peg, sp = smData(c)?.my?.sa_peg;
  const [gA, gL] = gB > 0 ? [gB, "② 보정값"] : c.currency === "USD" && fv5 > 0 ? [fv5, "Finviz 5년 성장률"] : [null, ""];
  // 📐 PEG 4개 (사용자 11/12) 를 현재가 바로 아래에 — 위 한 줄짜리 PEG(보정값·Finviz·시킹알파)는 '참고' 한 줄로 줄임 (같은 이름 두 번 안 나오게)
  const seen = [c.fwd_per > 0 && gA ? `${gL} 성장률 ${n(gA, 1)}% → ${n(c.fwd_per / gA, 2)}` : "", fvp != null ? `Finviz ${n(fvp, 2)}` : "", sp ? `시킹알파 ${[sp.ngaap != null ? `${n(sp.ngaap, 2)} (Non-GAAP 예상)` : "", sp.gaap != null ? `${n(sp.gaap, 2)} (GAAP 지난 1년)` : ""].filter(Boolean).join(" · ")}${sp.date ? ` ${esc(String(sp.date).slice(5).replace("-", "/"))}` : ""}` : ""].filter(Boolean);
  const ph = pegHow(c);  // 새 PEG 근거가 있으면 그 한 칸만 (예전 '참고 PEG' 줄은 출처별 표로 들어감 — 같은 숫자 두 번 안 나오게)
  const pg = ph || (c.tbl?.peg != null ? `📐 PEG <b>${n(c.tbl.peg, 2)}</b> <span class="src">= 예상 PER ÷ 이익 성장률</span>` : "") || (c.currency === "USD" ? `📐 PEG <b>-</b> <span class="src">앞으로 12개월 EPS 가 적자라 계산 안 됨</span>` : "");
  if (pg || seen.length) pe.unshift(`${pg}${seen.length && !ph ? `<div class="src">참고 PEG: ${seen.join(" · ")}</div>` : ""}${ph && sp ? `<div class="src">시킹알파 화면 PEG: ${[sp.ngaap != null ? `${n(sp.ngaap, 2)} (Non-GAAP 예상)` : "", sp.gaap != null ? `${n(sp.gaap, 2)} (GAAP 지난 1년)` : ""].filter(Boolean).join(" · ")}</div>` : ""}`);
  const xc = xcheckHTML(c); if (xc) pe.push(xc);
  return `<button class="card stock" data-code="${esc(c.code)}" data-jump="${esc(c.code)}" data-jname="${esc(c.name)}">
    <div class="row1"><span class="name">${esc(c.name)}</span><span class="price">${money(c.price, c.currency)}</span></div>
    ${c.tag ? `<div class="sub">🏷 ${esc(c.tag)}</div>` : ""}
    ${pe.map((x) => `<div class="pe">${x}</div>`).join("")}
    <div class="sub">시가총액 ${capTxt(c)} ${c.stale ? '<span class="stale">⚠ 직전 데이터</span>' : ""}</div>
    <div class="row2">${lamp(c.verdict)}<div>
      <div class="verdict ${c.verdict}">${L.stock}</div>
      <div class="why">${esc((c.why || "").replace("10년 밴드", `10년 ${(c.band_info || []).map((b) => BAND_NM[b.k]).join("·") || "PER"} 밴드`))}</div></div></div>
    ${c.scen ? scenHTML(c) : `<div class="kv">
      <div class="k">적정주가 <b>Base</b> <span class="src">${esc(c.fair_basis)}</span></div><div class="v">${money(c.fair, c.currency)}</div>
+
    </div>`}
    ${divSaHTML(c)}
    ${divPlanHTML(c)}
    ${pbrFloorBox(c)}
    ${prefBox(c)}
    <div class="tgday" data-code="${esc(c.code)}" onclick="event.stopPropagation()">${tgDayHTML(c.code)}</div>
    ${tipranksHTML(c)}
    ${streetHTML(c)}
    ${readerHTML(c)}
    ${fairTableHTML(c)}
    ${somongHTML(c)}
    ${somongHTMLcard(c)}
    ${priceBox(c, 6, "span")}
    ${bandPosHTML(c, pos)}
    ${mine}
    <div class="pills">${pills.join("")}</div>
    <div class="upnext" data-code="${esc(c.code)}"></div>
  </button>`;
}
// ⭐ 앞으로 일정 (사용자 11/25 "에이피알 하이푸 출시를 알고도 까먹음 → 카드 맨 아래·상세에 형광펜으로, 날짜는 '쯤'이어도 됨")
// = timeline.json 의 앞으로 줄 (손으로 = config/timeline.yaml, k '⭐ 재료'·'⚠ 위험'·'🗓 일정' · 실적 발표 = ir_calendar 자동)
// 사용자 11/26 "날짜가 정확한 것과 아닌 것 구분" → dl(기간 글)이 있으면 ⏳ 예상(연한 형광펜·점선), 없으면 📌 확정(진한 형광펜)
const UP_HL = "background:#ffe45c;color:#3a2f00;border-radius:4px;padding:0 3px";  // 📌 확정 = 진한 노란 형광펜 (어두운 화면에서도 글자색 고정)
const UP_HL2 = "background:#fff6c4;color:#3a2f00;border-radius:4px;padding:0 3px;border-bottom:1.5px dashed #b39500";  // ⏳ 예상 = 연한 형광펜 + 점선
const upHl = (r) => (r.dl ? UP_HL2 : UP_HL), upFix = (r) => (r.dl ? "⏳" : "📌");
// 사용자 12/6 "일정이면 날짜 글자를 크게·굵게" — 날짜만 크게, 뒤 ' (설명)' 은 작은 회색
const upDate = (s) => { const m = s.match(/^(.+?) (\(.*)$/); return `<b style="font-size:1.15em">${esc(m ? m[1] : s)}</b>${m ? ` <span class="src">${esc(m[2])}</span>` : ""}`; };
const upImp = (r) => /^[⭐⚠]/.test(r.k || "");  // ★ 재료·⚠ 위험 = 중요
const upMark = (r) => (/^⭐/.test(r.k || "") ? '<b style="color:#d03b3b">★</b>' : /^⚠/.test(r.k || "") ? "⚠" : "🗓");
// 🔁 사용자 12/5 "이런 숫자들 굉장히 중요 — 주가가 바뀔 때마다 크로스체크, 어려우면 월~금 장 마감 후, 일주일 넘기지 말 것"
//   평일 07:30(미국장 뒤)·18:30(한국장 뒤) 갱신 때마다 다시 계산 → ① PEG 나눗셈 ② 출처끼리 EPS (한국 = 네이버 vs 와이즈리포트 · 미국 = 나스닥·Zacks 등) ③ 네이버 추정 PER
//   7일 넘게 못 바꿨거나 이번 갱신에 이 종목만 실패(직전 데이터)면 빨강
function xcheckHTML(c) {
  const up = DASH.updated_at || "", age = up ? (Date.now() - Date.parse(`${up.replace(" ", "T")}:00+09:00`)) / 864e5 : 99, it = [], bad = [];
  const h = c.tbl?.peg_how;
  if (h?.per > 0 && h.g > 0 && c.tbl.peg != null) { const ok = Math.abs(h.per / h.g - c.tbl.peg) < 0.02; it.push(`PEG ${n(h.per, 1)} ÷ ${n(h.g, 1)} = ${n(h.per / h.g, 2)} ${ok ? "✅" : "⚠"}`); if (!ok) bad.push("PEG 계산"); }
  for (const x of c.checks || []) {
    const d = x.b ? (x.a / x.b - 1) * 100 : null;
    it.push(`${esc(x.item)} ${esc(x.a_src)} ${n(x.a, x.dg || 0)} vs ${esc(x.b_src)} ${n(x.b, x.dg || 0)}${d == null || Math.abs(d) < 0.05 ? " (같음)" : ` (${pct(d, 1, true)})`} ${x.warn ? "⚠" : "✅"}`);
    if (x.warn) bad.push(`${x.item} 출처끼리 차이`);
  }
  if (c.naver_per > 0) it.push(`네이버 추정 PER (올해 ${String(new Date().getFullYear()).slice(2)}E) ${n(c.naver_per, 2)}배`);
  if (c.stale) bad.push("이번 갱신에서 이 종목만 실패 — 직전 숫자");
  if (age > 7) bad.unshift("7일 넘게 다시 계산 못 함");
  if (!it.length && !bad.length) return "";
  return `<span class="src"${bad.length ? ' style="color:var(--bad-ink);font-weight:600"' : ""}>🔁 크로스체크 ${esc(up.slice(5, 16).replace("-", "/"))} ${bad.length ? `⚠ ${bad.join(" · ")}` : "✅"}${it.length ? ` · ${it.join(" · ")}` : ""} <span style="opacity:.75">(평일 07:30·18:30 마다)</span></span>`;
}function upHTML(code, max = 99) {
  const U = (TL?.stocks?.[code] || []).filter((r) => r.up);
  // 사용자 12/5 "거짓뉴스면 거짓뉴스라고 가장 위에" — timeline.yaml 줄의 chk (정정·거짓뉴스·확인 안 됨) 를 일정 맨 위 빨간 칸으로
  const C = (TL?.stocks?.[code] || []).filter((r) => r.chk), chk = C.length ? `<div class="warnbox" style="margin-top:8px;text-align:left;border-color:var(--bad)">${C.map((r) => `🚨 <b>뉴스 확인 · ${esc(r.chk)}</b> ${esc(r.t)}${r.u ? ` <a href="${esc(r.u)}" target="_blank" rel="noopener">↗</a>` : ""}${r.src ? ` <span class="src">(${esc(r.src)})</span>` : ""}`).join("<br>")}</div>` : "";
  if (!U.length) return chk;
  // 카드(max 4)는 ★·⚠ 를 먼저 고르고 남는 자리에 🗓 — 보이는 순서는 날짜순
  const pick = U.length > max ? [...U].sort((a, b) => upImp(b) - upImp(a) || a.d.localeCompare(b.d)).slice(0, max).sort((a, b) => a.d.localeCompare(b.d)) : U;
  const Y = String(new Date().getFullYear()), md = (d) => `${d.slice(0, 4) === Y ? "" : `${d.slice(2, 4)}년 `}${+d.slice(5, 7)}/${+d.slice(8, 10)}`;
  const li = (r) => `<li>${upMark(r)} <span style="${upHl(r)}">${upFix(r)} ${upDate(r.dl || md(r.d))} ${esc(r.t)}</span>${r.src ? ` <span class="src">(${esc(r.src)})</span>` : ""}</li>`;
  return `${chk}<div style="margin-top:8px;text-align:left"><b>⭐ 앞으로 일정</b> <span class="src">${U.length > max ? `중요한 ${max}개 / ${U.length}개 · 나머지는 종목 상세` : `${U.length}개`} · <b style="color:#d03b3b">★</b> 주가를 움직일 만한 재료 · <span style="${UP_HL}">📌 날짜 확정</span> · <span style="${UP_HL2}">⏳ 예상(쯤)</span> — 늦어지면 실망, 빨라지면 깜짝</span>
    <ul class="irl" style="margin-top:4px">${pick.map(li).join("")}</ul></div>`;
}
async function upFill() {
  if (!TL) { try { TL = await (await fetch(`data/timeline.json?t=${Date.now()}`, { cache: "no-store" })).json(); } catch (_) { TL = {}; } }
  document.querySelectorAll(".upnext:not([data-done])").forEach((el) => { el.dataset.done = 1; el.innerHTML = upHTML(el.dataset.code, 4); });
}
// 💰 배당 메모 (사용자 11/28 "특별배당은 내년 것으로 계산 · 정책이 언제 끝나고 다음이 언제인지 다 적어 두기 — 삼성전자·삼성전자우·SK하이닉스") ← config/notes.yaml div
//   맨 위 = 지금 주가로 본 배당률 (작년 확정 · 올해~28E 증권사 예상, 자동) · dps 를 적은 줄은 지금 주가로 배당률을 매일 다시 계산
function divPlanHTML(c) {
  const D = c.notes?.div;
  if (!D?.length || !(c.price > 0)) return "";
  const t = c.tbl || {}, ys = t.years || [], yl = (d) => `${n((d / c.price) * 100, 1)}%`;
  const cells = [[`${ys[0] || "작년"} 확정`, t.dy_last], ...(t.dy || []).map((v, i) => [ys[i + 1] || "", v])].filter(([, v]) => v != null);
  const li = (x) => (typeof x === "string" ? `<li>${esc(x)}</li>`
    : `<li>${esc(x.t)}${x.dps != null ? ` → <b>주당 ${[].concat(x.dps).map((d) => n(d, 0)).join("~")}원 = 배당률 ${[].concat(x.dps).map(yl).join("~")}</b>` : ""}${x.src ? ` <span class="src">(${esc(x.src)})</span>` : ""}</li>`);
  return `<div class="kidbox" style="margin-top:8px;text-align:left" onclick="event.stopPropagation()">💰 <b>배당 — 지금 주가(${money(c.price, c.currency)}) 기준 배당률</b>
    ${cells.length ? `<div style="display:flex;flex-wrap:wrap;gap:4px 14px;margin:4px 0">${cells.map(([h, v]) => `<span style="white-space:nowrap"><span class="src">${esc(h)}</span> <b style="font-size:15px">${n(v, 1)}%</b> <span class="src">약 ${n((v * c.price) / 100, 0)}원</span></span>`).join("")}</div>
      <div class="src">예상(E) 칸 = 증권사 예상 주당 배당 ÷ 지금 주가 — 특별배당·증액 기대가 이미 들어 있어요 · 확정 = 작년에 실제 준 배당</div>` : ""}
    <ul class="irl" style="margin-top:4px">${D.map(li).join("")}</ul></div>`;
}
// 🔀 우선주 괴리율 (사용자 11/6: 본주와의 괴리율로 바닥·과열 판단) = (보통주 − 우선주) ÷ 보통주 — 두 종목 주간 종가(배당 밴드와 같은 날짜, 2015년~)
const PREF_COMMON = { "005935": "005930" };
const prefBox = (c) => (PREF_COMMON[c.code] ? `<div class="prefgap" data-code="${esc(c.code)}" onclick="event.stopPropagation()"></div>` : "");
async function prefFill() {
  for (const el of document.querySelectorAll(".prefgap:not([data-done])")) {
    el.dataset.done = 1;
    const v = encodeURIComponent(DASH.updated_at);
    try {
      const [p, q] = await Promise.all([PREF_COMMON[el.dataset.code], el.dataset.code].map((k) => fetch(`data/stocks/${k}.json?v=${v}`).then((r) => r.json())));
      el.innerHTML = prefGapHTML(p, q);
    } catch (_) { el.innerHTML = ""; }
  }
}
function prefGapHTML(p, q) {
  const A = p.bands?.DIV || p.bands?.PER, B = q.bands?.DIV || q.bands?.PER;
  if (!A || !B || !(p.price > 0 && q.price > 0)) return "";
  const m = new Map(B.dates.map((d, i) => [d, B.price[i]]));
  const S = A.dates.map((d, i) => [d, A.price[i], m.get(d)]).filter(([, a, b]) => a > 0 && b > 0).map(([d, a, b]) => [d, (1 - b / a) * 100]);
  if (S.length < 52) return "";
  const now = (1 - q.price / p.price) * 100, dt = q.price_date || S.at(-1)[0];
  if (S.at(-1)[0] >= dt.slice(0, 10)) S.pop();
  S.push([dt.slice(0, 10), now]);
  const v = S.map((x) => x[1]), L = v.length - 1, avg = v.reduce((a, b) => a + b, 0) / v.length;
  const sd = Math.sqrt(v.reduce((a, b) => a + (b - avg) ** 2, 0) / v.length), imin = v.indexOf(Math.min(...v)), imax = v.indexOf(Math.max(...v));
  const pos = (v.filter((x) => x < now).length / v.length) * 100;
  const y5 = S.filter((x) => x[0] >= `${+dt.slice(0, 4) - 5}${dt.slice(4, 10)}`).map((x) => x[1]), a5 = y5.reduce((a, b) => a + b, 0) / y5.length;
  const zone = pos >= 90 ? ["우선주 바닥권", "할인이 역사적으로 가장 넓은 쪽 — 우선주가 보통주보다 상대적으로 가장 싼 구간", "var(--good)"]
    : pos >= 70 ? ["우선주 싼 쪽", "할인이 평소보다 넓음 — 우선주가 상대적으로 싼 편", "var(--good)"]
    : pos > 30 ? ["보통", "할인이 평소 범위", "var(--ink)"]
    : pos > 10 ? ["우선주 비싼 쪽", "할인이 평소보다 좁음 — 우선주가 상대적으로 비싼 편", "var(--warn-ink)"]
    : ["우선주 과열권", "할인이 역사적으로 가장 좁은 쪽 — 우선주가 보통주를 바짝 따라붙은 구간", "var(--bad-ink)"];
  // 그림: 주간 괴리율 · 평균(점선) · 평균 ±1 표준편차(옅은 띠) · 가장 넓을 때·좁을 때·지금
  const W = 340, H = 170, x0 = 30, x1 = W - 56, top = 14, bot = H - 22, hi = Math.max(...v) * 1.08, lo = Math.min(0, Math.min(...v));
  const X = (i) => x0 + ((x1 - x0) * i) / L, Y = (y) => bot - ((y - lo) / (hi - lo)) * (bot - top);
  let g = `<rect x="${x0}" y="${Y(avg + sd)}" width="${x1 - x0}" height="${Y(avg - sd) - Y(avg + sd)}" fill="var(--s1)" opacity=".1"/>`;
  [0, 10, 20, 30, 40].filter((t) => t <= hi).forEach((t) => { g += `<line x1="${x0}" x2="${x1}" y1="${Y(t)}" y2="${Y(t)}" stroke="var(--grid)"/><text x="${x0 - 3}" y="${Y(t) + 3}" text-anchor="end" class="qx">${t}%</text>`; });
  S.forEach(([d], i) => { if (i && d.slice(0, 4) !== S[i - 1][0].slice(0, 4) && +d.slice(2, 4) % 2 === 0) g += `<text x="${X(i)}" y="${H - 6}" text-anchor="middle" class="qx">${d.slice(0, 4)}</text>`; });
  g += `<line x1="${x0}" x2="${x1}" y1="${Y(avg)}" y2="${Y(avg)}" stroke="var(--muted)" stroke-dasharray="4 3"/><text x="${x1 + 4}" y="${Y(avg) + 3 + (Math.abs(Y(now) - Y(avg)) < 12 ? (Y(avg) >= Y(now) ? 9 : -9) : 0)}" class="qx">평균 ${n(avg, 0)}%</text>`;
  g += `<path d="${v.map((y, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(y).toFixed(1)}`).join("")}" fill="none" stroke="var(--ink)" stroke-width="1.6"/>`;
  g += [[imax, "가장 넓음"], [imin, "가장 좁음"]].map(([i, t]) => `<circle cx="${X(i)}" cy="${Y(v[i])}" r="3" fill="var(--muted)"/><text x="${X(i) + (X(i) > W / 2 ? -5 : 5)}" y="${Y(v[i]) + (i === imax ? 4 : 13)}" text-anchor="${X(i) > W / 2 ? "end" : "start"}" class="qx">${t} ${n(v[i], 0)}% (${S[i][0].slice(2, 7).replace("-", ".")})</text>`).join("");
  g += `<circle cx="${X(L)}" cy="${Y(now)}" r="4.5" fill="${zone[2]}"/><text x="${x1 + 2}" y="${Y(now) + 3}" class="qx" style="font-weight:700">지금 ${n(now, 1)}%</text>`;
  g += tipCols(X, (x1 - x0) / L, top, bot, S.map(([d, y]) => `${d}\n괴리율 ${n(y, 1)}%`));
  return `<div class="chart-title" style="margin-top:14px"><b>🔀 보통주와 괴리율</b> <span class="src">(보통주 − 우선주) ÷ 보통주 · ${esc(S[0][0].slice(0, 4))}년~ 주간</span></div>
    <div class="kv"><div class="k">지금 괴리율 <span class="src">보통주 ${n(p.price)}원 · 우선주 ${n(q.price)}원</span></div><div class="v"><b style="color:${zone[2]}">${n(now, 1)}%</b></div>
      <div class="k">판단 <span class="src">${esc(S[0][0].slice(0, 4))}년~ ${n(v.length)}주 중 아래에서 ${n(pos, 0)}% 자리</span></div><div class="v"><b style="color:${zone[2]}">${zone[0]}</b></div></div>
    <div class="src">${zone[1]} · 평균 ${n(avg, 1)}% (최근 5년 ${n(a5, 1)}%) · 평균 ± 1표준편차 ${n(avg - sd, 1)} ~ ${n(avg + sd, 1)}% · 가장 넓을 때 ${n(v[imax], 1)}% (${esc(S[imax][0])}) · 가장 좁을 때 ${n(v[imin], 1)}% (${esc(S[imin][0])})</div>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="삼성전자 보통주·우선주 괴리율 추이" style="margin-top:4px">${g}</svg>
    <div class="kidbox" style="margin-top:6px">🐣 우선주는 회사 일에 투표할 권리가 없는 대신 배당을 조금 더 받는 주식이라 대개 보통주보다 싸게 거래돼요. 그 차이(괴리율)가 <b>평소보다 넓으면 우선주가 상대적으로 싸고(바닥 쪽)</b>, <b>좁으면 상대적으로 비싸요(과열 쪽)</b>. 지금은 ${n(now, 1)}%로 평균 ${n(avg, 0)}%보다 ${now >= avg ? "넓어요" : "좁아요"}.</div>
    <details class="fvt"><summary class="chart-title">📰 괴리율이 넓어지고 좁아지는 이유 <span class="src">기사 요약 · 눌러서 열기</span></summary>
      <ul class="irl"><li>넓어질 때: 코스피200·MSCI 같은 지수를 따라가는 ETF·패시브 자금이 보통주에만 들어와요 (26년 6월 34~36%, 5년 중 가장 넓음 — 평균 16.6%의 2배)</li>
        <li>좁아질 때: 배당 매력이 커지거나(금리 하락기) 자사주 소각·주주환원 기대가 우선주에도 퍼질 때 (20년 11월 10% 밑, 21년 6월 8.3%)</li>
        <li>21년 8.3% → 23년 14.2% → 24년 17.4% → 25년 18.5% 로 점점 넓어지는 흐름이었어요</li></ul>
      <div class="note src">출처: <a href="https://www.hankyung.com/article/2026062585451" target="_blank" rel="noopener">한국경제 26.6.25</a> · <a href="https://www.ajunews.com/view/20260614115554102" target="_blank" rel="noopener">아주경제 26.6.14</a> · <a href="https://mobile.newsis.com/view/NISX20260605_0003657504" target="_blank" rel="noopener">뉴시스 26.6.5</a> · <a href="https://newstomato.com/ReadNews.aspx?no=1008443" target="_blank" rel="noopener">뉴스토마토 20.11</a> · 사이트 계산은 주간 종가라 기사 숫자와 조금 달라요 · 참고용 (매수·매도 추천 아님)</div></details>`;
}
// 🧱 PBR 바닥 기록 (사용자 11/6: 삼성전자 PBR 이 어디까지 떨어져서 지지했나, 닫아 둠) — PBR 로 매기는 종목 모두, 열 때 stocks/{코드}.json 주간 PBR 로 계산
const pbrFloorBox = (c) => ((c.methods || []).includes("PBR") && c.market !== "US" ? `<details class="fvt pbrfloor" data-code="${esc(c.code)}" onclick="event.stopPropagation()"><summary class="chart-title" style="margin-top:6px">🧱 PBR 바닥 기록 <span class="src">어디까지 떨어져서 버텼나 · 눌러서 열기</span></summary><div class="pfb src">불러오는 중…</div></details>` : "");
document.addEventListener("toggle", async (e) => {
  const el = e.target;
  if (!el.classList?.contains("pbrfloor") || !el.open || el.dataset.done) return;
  el.dataset.done = 1;
  try {
    const v = encodeURIComponent(DASH.updated_at), d = await (await fetch(`data/stocks/${el.dataset.code}.json?v=${v}`)).json();
    if (!PBR) { try { PBR = await (await fetch("data/pbr_watch.json?v=" + v)).json(); } catch (_) { /* 들은 기준 줄만 빠짐 */ } }
    el.querySelector(".pfb").outerHTML = pbrFloorHTML(d, DASH.stocks.find((x) => x.code === el.dataset.code) || {});
  } catch (_) { el.querySelector(".pfb").textContent = "자료를 못 불러왔어요"; }
}, true);
function pbrFloors(m, W = 26) {  // 좌우 26주(반년) 안에서 가장 낮고, 그 뒤 반년 안에 15% 넘게 오른 주 = 지지한 바닥 (최근 13주는 아직 확정 아님)
  const out = [];
  for (let i = 0; i < m.length - 13; i++) {
    if (!(m[i] > 0)) continue;
    const win = m.slice(Math.max(0, i - W), i + W + 1).filter((x) => x > 0);
    if (m[i] > Math.min(...win) || out.some((j) => i - j <= W)) continue;
    if (Math.max(...m.slice(i, i + W + 1).filter((x) => x > 0)) >= m[i] * 1.15) out.push(i);
  }
  return out;
}
function pbrFloorHTML(d, c) {
  const b = d.bands?.PBR;
  if (!b?.mult?.length) return `<div class="src">PBR 밴드 자료가 없어요</div>`;
  const m = b.mult, p = b.price, ds = b.dates, L = m.length - 1, fl = pbrFloors(m);
  if (!fl.length) return `<div class="src">뚜렷한 바닥을 못 찾았어요</div>`;
  const chg = (i, w) => (p[Math.min(L, i + w)] && i + w <= L ? pct((p[i + w] / p[i] - 1) * 100, 0, true) : "-");
  const vals = fl.map((i) => m[i]).sort((a, z) => a - z), mid = vals[vals.length >> 1], f12 = (c.fwd_mult?.PBR || {})["12MF"];
  const rows = fl.map((i) => `<tr><td style="text-align:left">${esc(ds[i].slice(0, 7))}</td><td><b>${n(m[i], 2)}배</b></td><td>${n(p[i])}</td><td>${chg(i, 26)}</td><td>${chg(i, 52)}</td></tr>`).join("");
  const mk = (PBR?.items || []).find((x) => x.code === d.code)?.marks || [];
  const heard = mk.filter((x) => /바닥/.test(x[1])).map((x) => `${n(x[0], 1)}배 ${esc(x[1])}`).join(" · ");
  const basis = b.basis === "forward" ? "주가 ÷ 그때 기준 1년 뒤 BPS (아직 안 나온 해는 추정치)" : "주가 ÷ 그때 이미 발표된 BPS";
  return `<div class="note" style="margin-top:4px">지금 FY PBR <b>${n(m[L], 2)}배</b> · 지난 바닥들 가운데 값 <b>${n(mid, 2)}배</b> (지금보다 ${pct((mid / m[L] - 1) * 100, 0, true)}) · 바닥 범위 ${n(vals[0], 2)} ~ ${n(vals.at(-1), 2)}배</div>
    ${heard ? `<div class="note">🗣 들은 기준 (12MF): ${heard} · 지금 12MF PBR <b>${f12 ? n(f12, 2) + "배" : "-"}</b>${f12 ? mk.filter((x) => /바닥/.test(x[1])).map((x) => ` · ${n(x[0], 1)}배까지 ${pct((x[0] / f12 - 1) * 100, 0, true)}`).join("") : ""} <span class="src">(🧮 PBR 탭 기준선)</span></div>` : ""}
    <div class="tbl-wrap"><table class="compact" style="width:100%;margin-top:4px"><thead><tr><th style="text-align:left">바닥</th><th>FY PBR</th><th>그때 주가</th><th>6개월 뒤</th><th>1년 뒤</th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="kidbox" style="margin-top:6px">🐣 PBR 은 '회사 순자산의 몇 배에 거래되나'예요. 과거에 비슷한 PBR 에서 여러 번 하락이 멈추고 다시 올랐다면, 그 근처를 '바닥권'으로 봐요. 다만 이익이 크게 줄거나(적자) 업황이 나빠지면 바닥이 더 내려가기도 해요.</div>
    <div class="note src">FY PBR = ${basis} · 주간 · ${esc(ds[0].slice(0, 4))}년~ · 바닥 = 앞뒤 반년 중 가장 낮고, 그 뒤 반년 안에 PBR 이 15% 넘게 다시 오른 주 · 12MF PBR(카드 위 숫자)과는 기준이 달라 숫자가 달라요 · 참고용 (매수·매도 추천 아님)</div>`;
}
// ② 지난 10년 밴드 위치 (사용자 11/6: 주가 그림 아래로 · 무슨 PER 인지 눌러서 근거) — collector main.py band_info
const BAND_NM = { PER: "PER", PBR: "FY PBR", DIV: "배당수익률" };  // FY PBR = 그해 연말 BPS 기준 (KLAB 과 같은 이름)
// 밴드 위치에 쓰는 배수 (main.py poss 와 같은 규칙): 적정가 방법 중 PER·PBR, 없으면 배당수익률
const bandKinds = (c, bands) => { const k = ["PER", "PBR"].filter((x) => (c.methods || []).includes(x) && bands?.[x]); return k.length ? k : bands?.DIV ? ["DIV"] : []; };
function bandPosHTML(c, pos) {
  if (!c.scen && pos == null) return "";
  const B = c.band_info || [], what = B.length ? B.map((b) => BAND_NM[b.k]).join("·") : ["PER", "PBR"].filter((x) => (c.methods || []).includes(x)).join("·") || "PER·PBR";
  return `<div class="chart-title" style="margin-top:14px"><b>② 지난 10년 ${what} 중 지금 자리</b> <span class="src">0% = 10년 중 가장 쌌던 때 · 100% = 가장 비쌌던 때</span></div>
    <div class="bandbar">${pos == null ? "" : `<span class="dot" style="left:${Math.max(0, Math.min(100, pos))}%"></span>`}</div>
    <div class="bandlbl"><span>가장 쌌던 쪽 0%</span><span>지금 ${pos == null ? "N/A" : n(pos, 0) + "%"}</span><span>가장 비쌌던 쪽 100%</span></div>
    <details class="fvt bandwhy" data-code="${esc(c.code)}" onclick="event.stopPropagation()"><summary class="chart-title">📈 밴드 차트 모두 <span class="src">👀 PER·PBR 한눈에 (지난 실적 vs 12MF) · 12MF PBR·PER 밴드 · PBR·PER 밴드 · 선행 PER·PBR 추이 + 적정주가 표 · 5년·10년·최대 · 눌러서 열기</span></summary>
      <div class="bwb src">불러오는 중…</div>
      <div class="note src">⚠ 그림마다 쓰는 이익(앞으로 12개월 · 그해 · 지난 12개월)이 달라 배수 숫자가 조금씩 달라요 · 그림을 누르면 그 날 숫자 · 10년이 안 된 종목은 상장·데이터 시작부터 · 참고용 (매수·매도 추천 아님)</div></details>`;
}
// 📈 밴드 그림 묶음 (사용자 11/6 마지막): 신호 탭 · 카드 · 종목 상세 모두 같은 함수 — 그림 먼저, 그다음 적정주가 표
//   PBR 로 매기는 종목(삼성전자·SK하이닉스·현대차·기아…) = 12MF PBR → PBR 밴드 → 12MF PER → PER 밴드 → 선행 PER 추이 → PBR 추이 (Koyfin)
//   PER 로 매기는 종목 = 12MF PER → PER 밴드 → 12MF PBR → PBR 밴드 → 선행 PER 추이 → PBR 추이 (Koyfin)
const pbrFirstOf = (c) => (c?.scen?.parts || []).some((p) => p.kind === "PBR");
const hasBps = (d) => (d.history || []).filter((r) => r.bps > 0).length >= 2;
// ⚠ 추정치 섞임 (사용자 11/6: 올해 칸은 남은 분기가 추정 — 확정 실적·사업보고서 나온 해만 정확) · mode fwd = 12MF·선행(원래 추정 기준), year = 그해 실적을 이어 그린 그림
function estWarnHTML(d, mode, v, fut = true) {  // fut = 오른쪽에 '앞으로' 선이 있는 그림 (Koyfin 추이는 없음)
  const Y = (d.history || []).find((r) => r.estimate)?.year;
  if (!Y) return "";
  const lq = Object.keys(d.qtrs || {}).sort().pop(), qy = lq ? +lq.slice(0, 4) : 0;
  const q = qy >= Y - 1 ? ` · 지금까지 발표된 분기 실적: <b>${qy}년 ${+lq.slice(5, 7)}월 말까지</b>${qy >= Y ? ` (${Y}년 남은 분기는 추정)` : ""}` : "";
  return `<div class="warnbox" style="margin-top:6px;font-size:14px">⚠ <b>추정치 섞임</b> — ${mode === "fwd"
    ? `지금 숫자${fut ? "와 오른쪽 '앞으로' 선" : ""}은 <b>${Y}·${Y + 1}년 ${v} 추정치</b>(증권사 컨센서스)로 계산해요. 지난 구간은 나중에 나온 확정 실적으로 다시 그린 값이에요.`
    : `<b>${Y}년 1월~지금</b> 구간${fut ? "과 오른쪽 '앞으로' 선" : ""}은 <b>${Y}년 ${v} 추정치</b>(증권사 컨센서스)가 섞인 값이에요.`} <b>${Y - 1}년 결산까지는 확정 실적</b>(사업보고서)이라 정확해요${q}.</div>`;
}
function nvOne(d, px, which, tag = "button") {  // 네이버식 밴드 하나 (PER 또는 PBR) — 자기 기간 탭
  const v = which === "per" ? "EPS" : "BPS";
  return `<h3>${which === "per" ? "PER" : "FY PBR"} 밴드 차트 <span class="src">네이버 방식 · 그해 ${v} (연말 값을 달마다 이음 — 12MF·TTM 아님)</span></h3><div class="card">${segTabs(`${px}nv-${which}-seg`, NV_PERIODS, "5", tag)}${nvBlock(`${px}nv-${which}`, "")}${estWarnHTML(d, "year", v)}</div>`;
}
function wireNvOne(d, px, which) {
  if (!document.getElementById(`${px}nv-${which}`)) return;
  const draw = (p) => drawNv(`${px}nv-${which}`, d, which === "per" ? "eps" : "bps", which.toUpperCase(), p);
  draw("5");
  segWire(`#${px}nv-${which}-seg`, draw);
}
// 📌 pbr_watch.yaml chart_note — 신호 탭 표와 종목 상세 밴드 차트 위에 같은 코멘트 (사용자 11/7 삼성전자)
const pbrNoteHTML = (code) => { const L = (PBR?.items || []).find((x) => x.code === code)?.chart_note || [];
  return L.length ? `<details class="fvt" style="margin:6px 0"><summary class="chart-title">${esc(L[0])}</summary><ul class="irl">${L.slice(1).map((x) => `<li${x.startsWith("⚠") ? ' class="kid-warn"' : ""}>${esc(x)}</li>`).join("")}</ul></details>` : ""; };  // 닫힘 (사용자 11/7)
// 📊 증권사 시나리오별 밸류에이션 (사용자 11/14 유진 Base·Bear 표 → 📡 신호 탭 + 종목 상세 맨 위) ← pbr_watch.yaml scen · '지금 주가' 줄과 컨센서스 줄은 화면이 매일 다시 계산
function scenTblHTML(code, price, hist) {
  const S = (PBR?.items || []).find((x) => x.code === code)?.scen;
  if (!S?.base || !price) return "";
  const Y = S.years, H = Object.fromEntries((hist || []).map((r) => [String(r.year), r])), yr = (y) => (/^\d{2}E$/.test(y) ? `20${y.slice(0, 2)}` : String(y));
  const con = { eps: Y.map((y) => H[yr(y)]?.eps ?? null), bps: Y.map((y) => H[yr(y)]?.bps ?? null) }, C = { base: S.base, bear: S.bear, con };
  const NM = { base: "Base", bear: "Bear", con: "컨센서스" }, COL = { base: "#2f5bea", bear: "#e8692f", con: "#8c8c8c" }, ks = ["base", "bear", "con"];
  const mul = (k, f) => (C[k]?.[f] || []).map((v) => (v > 0 ? price / v : null));
  const tr = (lab, k, vals, d) => `<tr><td style="text-align:left;white-space:nowrap"><span style="color:${COL[k]}">●</span> ${lab} ${NM[k]}</td>${vals.map((v, i) => `<td>${v == null ? "-" : i === vals.length - 1 ? `<b>${n(v, d)}</b>` : n(v, d)}</td>`).join("")}</tr>`;
  const grp = (lab, f, d, fn) => ks.filter((k) => C[k]?.[f] || fn).map((k) => tr(lab, k, fn ? fn(k) : C[k][f], d)).join("");
  const sep = `<tr><td colspan="${Y.length + 1}" style="padding:0;border-top:2px solid var(--border)"></td></tr>`;
  const tbl = `<div class="tbl-wrap"><table class="compact" style="width:100%;text-align:right"><thead><tr><th style="text-align:left">원 · 배</th>${Y.map((y) => `<th>${esc(y)}</th>`).join("")}</tr></thead><tbody>
    ${grp("EPS", "eps", 0)}${sep}${grp("BPS", "bps", 0)}${sep}${grp("지금 PER", "eps", 2, (k) => mul(k, "eps"))}${sep}${grp("지금 PBR", "bps", 2, (k) => mul(k, "bps"))}</tbody></table></div>`;
  const px0 = S.base.pbr?.[1] * S.base.bps?.[1], L = Y.length - 1, pb = (k) => mul(k, "bps")[L], dE = (S.bear.eps[L] / S.bear.eps[L - 1] - 1) * 100;
  const c1 = keyChart({ t: "EPS — Base · Bear · 컨센서스", u: "원", side: true, q: Y, col: ks.map((k) => COL[k]), bars: ks.map((k) => ({ n: NM[k], v: C[k].eps })) });
  const c2 = keyChart({ kind: "line", t: `지금 주가로 본 PBR (${n(price, 0)}원)`, u: "배", d: 2, q: Y, lines: ks.map((k) => ({ n: NM[k], v: mul(k, "bps") })) });
  const kid = [`지금 ${n(price, 0)}원이면 ${Y[L]} PBR: Base ${n(pb("base"), 2)}배 · Bear ${n(pb("bear"), 2)}배${pb("con") ? ` (컨센서스 ${n(pb("con"), 2)}배)` : ""}`,
    `Bear = ${Y[L]} EPS 가 ${Y[L - 1]}보다 ${pct(dE, 0, true)} — 이익이 꺾이는 경우예요. 그래서 Bear 는 ${Y[L]} PER 이 다시 올라가요 (${n(mul("bear", "eps")[L], 1)}배)`,
    con.eps[L - 1] ? `${Y[L - 1]} EPS: Base 가 컨센서스보다 ${pct((S.base.eps[L - 1] / con.eps[L - 1] - 1) * 100, 0, true)} — 이 증권사가 시장 평균보다 ${S.base.eps[L - 1] > con.eps[L - 1] ? "높게" : "낮게"} 봐요` : ""].filter(Boolean);
  return `<details class="card" open style="margin:8px 0"><summary class="chart-title" style="margin-top:0"><b>📊 시나리오별 밸류에이션 — Base vs Bear</b> <span class="src">${esc(S.src || "")}</span></summary>
    <div class="kidbox" style="margin:4px 0;font-size:13px">🐣 ${kid.map(esc).join("<br>")}</div>${tbl}<div class="qgrid">${c1}${c2}</div>
    <details class="fvt"><summary class="src">증권사 표의 PBR·PER 원본 (표를 만든 날 주가 약 ${n(px0, 0)}원 = 26E PBR × BPS 로 거꾸로 계산 · 2025 = 25년 말 주가)</summary><div class="tbl-wrap"><table class="compact" style="width:100%;text-align:right"><tbody>
      ${["base", "bear"].map((k) => `<tr><td style="text-align:left"><span style="color:${COL[k]}">●</span> PBR ${NM[k]}</td>${S[k].pbr.map((v) => `<td>${n(v, 2)}</td>`).join("")}</tr><tr><td style="text-align:left"><span style="color:${COL[k]}">●</span> PER ${NM[k]}</td>${S[k].per.map((v) => `<td>${n(v, 2)}</td>`).join("")}</tr>`).join("")}</tbody></table></div></details>
    <div class="note src">'지금 PER·PBR' = 오늘 주가 ÷ 표의 EPS·BPS (매일 자동) · 컨센서스 = 이 사이트 연도별 추정치 (와이즈리포트, 매일 자동) · Base·Bear 숫자는 새 표를 받으면 바꿔요 · 참고용 (매수·매도 추천 아님)</div></details>`;
}
// 📉 고점 → 오더컷 → 하단 (사용자 11/14 SK증권 SK하이닉스 그림 2장 "꼭 넣어줘, 트래킹도") ← pbr_watch.yaml cycle {bands, wins}
//   선 = 우리 12MF PBR (주간, per12mfSeries) · 고점 = wins 기간 안 주가가 가장 높은 주 · 오더컷 자리 = 13주 뒤 ('3M') · 분기 영업이익 = d.longq · 지금 = 오늘 주가 ÷ 12MF BPS
function hxCycleHTML(code, d, price) {
  const Cy = (PBR?.items || []).find((x) => x.code === code)?.cycle, S = Cy && per12mfSeries(d, "all", "bps");
  if (!S) return "";
  const P = S.pts.filter((p) => p[1] != null), N = P.length, v = P.map((p) => p[1] / p[2]), fb = S.f12(kstToday()), now = price && fb ? price / fb : v.at(-1);
  const E = (Cy.wins || []).map(([a, b]) => { const ix = P.map((_, i) => i).filter((i) => P[i][0].slice(0, 7) >= a && P[i][0].slice(0, 7) <= b);
    if (!ix.length) return null; const i = ix.reduce((m, j) => (P[j][1] > P[m][1] ? j : m)); return { i, c: i + 13 < N ? i + 13 : null }; }).filter(Boolean);
  const qOf = (ds) => `${ds.slice(2, 4)}.${Math.ceil(+ds.slice(5, 7) / 3)}Q`, ym2 = (ds) => `${ds.slice(2, 4)}.${+ds.slice(5, 7)}`;
  // ① 12MF PBR 선 + SK증권 띠 (2.2배 위는 잘라서 글자로)
  const W = 480, x0 = 26, x1 = 446, top = 14, bot = 176, lo = 0.5, hi = 2.2, X = (i) => x0 + ((x1 - x0) * i) / Math.max(1, N - 1), Y = (y) => bot - ((Math.min(Math.max(y, lo), hi) - lo) / (hi - lo)) * (bot - top);
  let g = [0.5, 1, 1.5, 2].map((t) => `<line x1="${x0}" x2="${x1}" y1="${Y(t)}" y2="${Y(t)}" stroke="var(--grid)"/><text x="${x0 - 4}" y="${Y(t) + 3}" text-anchor="end" class="qx">${t}</text>`).join("");
  P.forEach((p, i) => { if (p[0].slice(5, 7) === "01" && (i === 0 || P[i - 1][0].slice(5, 7) !== "01")) g += `<text x="${X(i)}" y="${bot + 14}" text-anchor="middle" class="qx">'${p[0].slice(2, 4)}</text>`; });
  for (const B of Cy.bands || []) g += `<rect x="${x0}" y="${Y(B.hi)}" width="${x1 - x0}" height="${Y(B.lo) - Y(B.hi)}" fill="${B.col}" opacity=".22"/><text x="${x1 + 2}" y="${(Y(B.hi) + Y(B.lo)) / 2 + 3}" class="qx" style="fill:${B.col};font-weight:700">${esc(B.n)}</text>`;
  g += `<path d="${v.map((y, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(y).toFixed(1)}`).join("")}" fill="none" stroke="#ed7d31" stroke-width="1.6"/>`;
  const top3 = v.reduce((m, y, i) => (y > v[m] ? i : m), 0);
  if (v[top3] > hi) g += `<text x="${X(top3)}" y="${top + 9}" text-anchor="middle" class="qv b" style="fill:#ed7d31">${ym2(P[top3][0])} ${n(v[top3], 2)}배 ↑</text>`;
  const dot = (i, fill, st, lab, up) => `<circle cx="${X(i)}" cy="${Y(v[i])}" r="6.5" fill="${fill}" stroke="${st}" stroke-width="2"/>${lab ? `<text x="${X(i)}" y="${Y(v[i]) + (up ? -10 : 18)}" text-anchor="middle" class="qv b" style="font-size:10px">${lab}</text>` : ""}`;
  E.forEach((e) => { g += dot(e.i, "#fff27a", "#c8102e", v[e.i] <= hi ? n(v[e.i], 2) : "", true) + (e.c != null ? dot(e.c, "#8fa9bf", "#1f3f5f", n(v[e.c], 2), false) : ""); });
  g += `<circle cx="${X(N - 1)}" cy="${Y(now)}" r="4" fill="var(--ink)"/><text x="${X(N - 1) - 6}" y="${Y(now) - 8}" text-anchor="end" class="qv b">지금 ${n(now, 2)}</text>`;
  g += tipCols(X, (x1 - x0) / Math.max(1, N - 1), top, bot, P.map((p, i) => `${p[0]}\n12MF PBR ${n(v[i], 2)}배\n주가 ${n(p[1])}원`));  // 누르면 그 주 날짜·PBR·주가 (사용자 11/28)
  const c1 = `<div class="qp" style="grid-column:1/-1"><div class="qt"><b>SK하이닉스 주가 고점 · 오더컷 · 하단 — 12MF PBR <span class="src">배</span></b></div><div class="src">👆 선을 누르면(마우스를 올리면) 그 주의 날짜·PBR·주가 · 선 = 우리 계산 (주간, 매일 자동) · 띠 = SK증권 숫자 · 🟡 = 그 사이클 주가 고점 주 · 🔵 = 13주(3개월) 뒤 오더컷 자리</div>
    <svg viewBox="0 0 ${W} ${bot + 20}" role="img" aria-label="SK하이닉스 12MF PBR 고점 오더컷">${g}</svg></div>`;
  // ② 분기 영업이익 (조원): 지난 사이클 / 이번 사이클 — 고점·오더컷 분기에 동그라미
  const LQ = d.longq || {}, qs = Object.keys(LQ).filter((q) => LQ[q]?.op != null).sort(), mk = {};
  E.forEach((e) => { mk[qOf(P[e.i][0])] = "p"; if (e.c != null) mk[qOf(P[e.c][0])] = mk[qOf(P[e.c][0])] === "p" ? "pc" : "c"; });
  const opBars = (Q, t) => { if (Q.length < 3) return "";
    const w = 320, a = 8, bb = 140, tp = 34, vs = Q.map((q) => LQ[q].op / 1e4), mx = Math.max(...vs, 0), mn = Math.min(...vs, 0), bw = (w - 2 * a) / Q.length, YY = (y) => bb - ((y - mn) / ((mx - mn) || 1)) * (bb - tp);
    let s = `<line x1="${a}" x2="${w - a}" y1="${YY(0)}" y2="${YY(0)}" stroke="var(--axis)"/>`;
    Q.forEach((q, i) => { const x = a + bw * i, y = vs[i];
      s += `<rect x="${x + bw * 0.12}" y="${Math.min(YY(y), YY(0))}" width="${bw * 0.76}" height="${Math.max(1, Math.abs(YY(y) - YY(0)))}" fill="${y < 0 ? "var(--bad)" : "#c8102e"}" opacity=".75"><title>${q} ${n(y, 2)}조원</title></rect>`;
      if (mk[q]) s += `<circle cx="${x + bw / 2}" cy="${YY(Math.max(y, 0)) - 7}" r="5" fill="${mk[q] === "c" ? "#8fa9bf" : "#fff27a"}" stroke="${mk[q] === "c" ? "#1f3f5f" : "#c8102e"}" stroke-width="1.6"/>${mk[q] === "pc" ? `<circle cx="${x + bw / 2}" cy="${YY(Math.max(y, 0)) - 18}" r="5" fill="#8fa9bf" stroke="#1f3f5f" stroke-width="1.6"/>` : ""}`;
      if (q.endsWith("1Q") || i === Q.length - 1) s += `<text x="${x + bw / 2}" y="${bb + 13}" text-anchor="middle" class="qx">${i === Q.length - 1 ? q : `'${q.slice(0, 2)}`}</text>`;
      if (i === Q.length - 1 || mk[q]) s += `<text x="${x + bw / 2}" y="${YY(Math.max(y, 0)) - (mk[q] ? (mk[q] === "pc" ? 27 : 15) : 4)}" text-anchor="middle" class="qv${i === Q.length - 1 ? " b" : ""}" style="font-size:9px">${n(y, 1)}</text>`; });
    return `<div class="qp"><div class="qt"><b>${t} <span class="src">조원</span></b></div><svg viewBox="0 0 ${w} ${bb + 18}" role="img" aria-label="${esc(t)}">${s}</svg></div>`; };
  const c2 = opBars(qs.filter((q) => q < "24"), "분기 영업이익 — 지난 사이클"), c3 = opBars(qs.filter((q) => q >= "24"), "분기 영업이익 — 이번 사이클");
  // 🐣 지금 자리 (매일) + 과거 3번 + 이번 사이클
  const band = (nm) => (Cy.bands || []).find((b) => b.n === nm), oc = band("오더컷"), bt = band("하단");
  const where = oc ? (now > oc.hi ? "위" : now >= oc.lo ? "안" : bt && now < bt.lo ? "아래 (하단 띠도 아래)" : "아래") : "";
  const past = E.filter((e) => P[e.i][0] < "2024"), cur = E.find((e) => P[e.i][0] >= "2024");
  const lastQ = qs.at(-1), prevQ = qs.at(-2), qoq = lastQ && prevQ && LQ[prevQ].op > 0 ? (LQ[lastQ].op / LQ[prevQ].op - 1) * 100 : null;
  const cutTop = past.filter((e) => e.c != null).map((e) => { const q = qOf(P[e.c][0]), k = qs.indexOf(q); if (k < 0) return null;
    const near = qs.slice(Math.max(0, k - 4), k + 5).map((x) => LQ[x].op); return `${q} ${n(LQ[q].op / 1e4, 2)}조${LQ[q].op >= Math.max(...near) ? " (그 사이클 최고)" : ""}`; }).filter(Boolean);
  const wk = cur ? Math.round((Date.parse(kstToday()) - Date.parse(P[cur.i][0])) / 6048e5) : null;
  const kid = [oc ? `지금 12MF PBR ${n(now, 2)}배 — SK증권 오더컷 띠(${oc.lo}~${oc.hi}배) ${where}${bt ? ` · 하단 띠(${bt.lo}~${bt.hi}배)까지 주가 ${pct((bt.hi / now - 1) * 100, 0, true)} ~ ${pct((bt.lo / now - 1) * 100, 0, true)}` : ""}` : "",
    cur ? `이번 사이클: 고점 ${P[cur.i][0].slice(2).replace(/-/g, ".")} ${n(v[cur.i], 2)}배 → 13주 뒤 ${cur.c != null ? `${n(v[cur.c], 2)}배` : "아직"} → 지금 ${n(now, 2)}배 (고점 뒤 ${wk}주)${band("고점") && v[cur.i] > band("고점").hi * 1.3 ? ` · 고점이 SK증권 고점 띠(${band("고점").lo}~${band("고점").hi}배)의 ${n(v[cur.i] / band("고점").hi, 1)}배까지 갔었어요` : ""}` : "",
    past.length ? `지난 ${past.length}번 (우리 선): 고점 ${past.map((e) => n(v[e.i], 2)).join("·")}배 → 13주 뒤 ${past.map((e) => (e.c != null ? n(v[e.c], 2) : "-")).join("·")}배 — SK증권 블룸버그 선(1.6~1.8 → 1.1~1.2배)과 같은 모양, 고점은 조금 낮게 나와요` : "",
    lastQ ? `분기 영업이익 ${lastQ} ${n(LQ[lastQ].op / 1e4, 1)}조원${qoq != null ? ` — 직전 분기보다 ${pct(qoq, 0, true)}` : ""}${cutTop.length ? ` · 과거 오더컷 분기: ${cutTop.join(" · ")} → 다음 분기부터 크게 줄었어요` : ""}` : ""].filter(Boolean);
  return `<details class="card" open style="margin:8px 0"><summary class="chart-title" style="margin-top:0"><b>📉 고점 → 오더컷 → 하단 (12MF PBR)</b> <span class="src">${esc(Cy.src || "")} · 매일 자동</span></summary>
    <div class="kidbox" style="margin:4px 0;font-size:13px">🐣 ${kid.map(esc).join("<br>")}</div><div class="qgrid">${c1}${c2}${c3}</div>
    <div class="note src">오더컷 = 고객(서버·PC·스마트폰 회사)이 반도체 주문을 줄이기 시작한 때 (SK증권 그림: 주가 고점 3개월 뒤, 12MF PBR 1.1~1.2배) · 우리 선은 지난 날짜도 지금 아는 실적으로 계산해서 블룸버그보다 고점이 조금 낮게 나와요 — 지금 값은 둘 다 지금 컨센서스라 띠와 바로 비교돼요 (11/9 유진 그림과 1.15배로 같았음) · 참고용 (매수·매도 추천 아님)</div></details>`;
}
function bandChartsHTML(d, px, tag, pbrFirst) {
  return pbrNoteHTML(d.code || d.card?.code) + bandChartsBody(d, px, tag, pbrFirst);
}
function bandChartsBody(d, px, tag, pbrFirst) {
  // 👀 한눈에(지난 실적 vs 12MF 두 선) → 12MF 밴드 → 밴드 = 종류마다 3개씩, 모두 6개 (사용자 11/19)
  // 사용자 12/5 "PER 은 PER 끼리, PBR 은 PBR 끼리 — 모든 종목": 선행 PER 추이는 PER 밴드들 바로 아래, 선행 PBR 추이는 PBR 밴드들 바로 아래
  const P =hasBps(d) ? [gapHTML(d, px, tag, "bps"), per12mfHTML(d, px, tag, "bps"), nvOne(d, px, "pbr", tag), kfBlock(px, tag, "pb", d)] : [], E = [gapHTML(d, px, tag), per12mfHTML(d, px, tag), nvOne(d, px, "per", tag), kfBlock(px, tag, "ntm", d)];
  return (pbrFirst ? [...P, ...E] : [...E, ...P]).join("");
}
function wireBandCharts(d, px) {
  wirePer12mf(d, px);
  wireGap(d, px);
  if (hasBps(d)) { wirePer12mf(d, px, "bps"); wireGap(d, px, "bps"); wireNvOne(d, px, "pbr"); }
  wireNvOne(d, px, "per");
  wireKf(d, px);
  wireKf(d, px, "pb");  // 그림이 없으면(BPS 부족) drawKf 가 그냥 넘어감
}
let BW_N = 0;
async function bandAllRender(box, c) {  // box = '불러오는 중' 자리 (.bwb) — 카드 '📈 밴드 차트 모두' · 📡 신호 탭 '📈 밴드 차트'
  const px = `bw${++BW_N}-`;
  try {
    const d = await (await fetch(`data/stocks/${c.code}.json?v=${encodeURIComponent(DASH.updated_at)}`)).json();
    const ft = fairTableHTML(c);  // 카드에 있는 '적정주가 · EPS × PER / BPS × PBR' 표 그대로 (사용자: 🔮 표 대신)
    box.outerHTML = bandChartsBody(d, px, "span", pbrFirstOf(c))  // 📌 코멘트는 바깥(신호 표)에 이미 있음
      + (ft ? `<h3>적정주가 표 <span class="src">카드와 같은 표 · 연도별 EPS·BPS × 과거 배수 · 초록 = 지금보다 위</span></h3><div class="card">${ft}</div>` : "");
    wireBandCharts(d, px);
  } catch (err) { box.textContent = "자료를 못 불러왔어요"; console.log("bandwhy", err); }
}
document.addEventListener("toggle", (e) => {
  const el = e.target;
  if (!el.open || el.dataset.done || !(el.classList?.contains("bandwhy") || el.classList?.contains("bandall"))) return;
  el.dataset.done = 1;
  const box = el.querySelector(":scope > .bwb"), c = DASH.stocks.find((x) => x.code === el.dataset.code);
  if (box && c) bandAllRender(box, c);
}, true);
const grp = (c) => c.group || "보유";
function renderCards() {
  const list = DASH.stocks.filter((c) => grp(c) === "보유" && (c.market === "US" ? "US" : "KR") === MKT);
  // 한국 → 미국, 각각 가장 매력적인(저평가) 순: 🟢 → 🟡 → 🔴 → N/A, 같은 판정 안에서는 적정가 대비 더 싼 순
  const rank = { green: 0, yellow: 1, red: 2, na: 3 };
  const mk = (c) => (c.market === "US" ? 1 : 0);
  if (sortMode === "cheap") list.sort((a, b) => mk(a) - mk(b) || (rank[a.verdict] ?? 3) - (rank[b.verdict] ?? 3) || (a.gap ?? 9) - (b.gap ?? 9));
  else list.sort((a, b) => mk(a) - mk(b) || a.order - b.order);
  $("#stockCards").innerHTML = list.map(stockCard).join("") || `<div class="empty">종목 데이터가 아직 없어요.</div>`;
  drawGauges(list);
  prefFill();
  upFill();
  jumpBar("#stockCards", "#cardJump");
  Promise.all([tgGet().catch(() => null), repGet().catch(() => null), dgGet()]).then(() => document.querySelectorAll("#stockCards .tgday").forEach((el) => { el.innerHTML = tgDayHTML(el.dataset.code); }));
}
// 🔎 종목 찾기 줄: 아래에 그려진 [data-jump] 칸들로 이름 목록을 만들고, 이름을 누르거나 검색하면 그 칸으로 스크롤 (실적 탭·보유 탭)
function jumpBar(rootSel, barSel, ph = "🔎 종목 이름 검색 (예: 에이피알) → Enter") {
  const root = $(rootSel), bar = $(barSel);
  if (!root || !bar) return;
  const seen = new Map();  // 종목마다 첫 칸으로
  root.querySelectorAll("[data-jump]").forEach((el) => { if (!seen.has(el.dataset.jump)) seen.set(el.dataset.jump, [el.dataset.jname || el.dataset.jump, el]); });
  if (seen.size < 2) { bar.innerHTML = ""; return; }
  bar.innerHTML = `<div class="jumpbar"><input type="search" placeholder="${esc(ph)}" aria-label="검색" autocomplete="off">
    <div class="chips">${[...seen].map(([c, [nm]]) => `<button class="chip" data-to="${esc(c)}">${esc(nm)}</button>`).join("")}</div></div>`;
  const go = (c) => {
    const el = seen.get(c)?.[1];
    if (!el) return;
    openUp(el);
    el.scrollIntoView({ behavior: "smooth", block: "start" });
    el.classList.add("flash");
    setTimeout(() => el.classList.remove("flash"), 1600);
  };
  bar.querySelectorAll("[data-to]").forEach((b) => b.addEventListener("click", () => go(b.dataset.to)));
  const inp = bar.querySelector("input");
  inp.addEventListener("input", () => {  // 쓰는 대로 이름 목록을 줄여 보여 줌
    const q = inp.value.trim().toLowerCase();
    bar.querySelectorAll("[data-to]").forEach((b) => { b.hidden = !!q && !b.textContent.toLowerCase().includes(q) && !b.dataset.to.toLowerCase().includes(q); });
  });
  inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { const b = [...bar.querySelectorAll("[data-to]")].find((x) => !x.hidden); if (b) { go(b.dataset.to); inp.blur(); } } });
}

/* ---------- 보유종목 비교표 (구글 시트처럼: 머리글 눌러 정렬, 산업별 보기, 묶음별 칸) ---------- */
const CMP = { group: "sum", ind: "전체", sort: "cap", dir: -1 };
try { Object.assign(CMP, JSON.parse(localStorage.getItem("cmp") || "{}")); } catch (_) {}
function cmpCols(mk = MKT) {
  const ys =(DASH.stocks.find((c) => c.tbl && c.tbl.years) || {}).tbl?.years || ["25", "26E", "27E", "28E"];
  const t = (k, i) => (c) => (c.tbl ? (i == null ? c.tbl[k] : (c.tbl[k] || [])[i]) : null);
  const G = (v) => (v == null ? "-" : `<span class="${v < 0 ? "neg" : ""}">${pct(v, 0, true)}</span>`);
  const P = (d) => (v) => (v == null ? "-" : n(v, d));
  const R = (d) => (v) => (v == null ? "-" : `<span class="${v < 0 ? "neg" : ""}">${n(v, d)}%</span>`);
  const arrow = (i) => `${ys[i]}→${ys[i + 1]}`;
  // 🇺🇸 탭은 모두 $B: 순현금은 달러 원본(cash_raw), 없으면 원화 값을 수집 때 환율로 되돌림
  const usd = mk === "US", Bn =(v) => (v == null ? "-" : `<span class="${v < 0 ? "neg" : ""}">${n(v, 1)}</span>`);
  const ncUsd = (s, xl) => { const r = s.tbl?.cash_raw, v = s.tbl?.[xl ? "net_cash_xl" : "net_cash"];
    return r ? (r.cash + r.sti - r.debt + (xl ? r.lease : 0)) / 1e9 : v != null && DASH.fx ? v / DASH.fx / 1e9 : null; };
  const c = {
    cap: usd ? { h: "시총<br>($B)", v: (s) => (s.market_cap_usd ? s.market_cap_usd / 1e9 : null), f: P(0) }
      : { h: "시총<br>(조원)", v: (s) => (s.market_cap ? s.market_cap / 1e12 : null), f: P(1) },
    salesC: { h: `매출<br>3년 연평균`, v: t("sales_cagr"), f: G },
    opC: { h: `영업이익<br>3년 연평균`, v: t("op_cagr"), f: G },
    epsC: { h: `EPS<br>3년 연평균`, v: t("eps_cagr"), f: G },
    op10: { h: "영업이익<br>10년 연평균", v: t("op10"), f: G },  // 📏 지난 최대 10년 (종목 상세 '이익 vs 주가')
    px10: { h: "주가<br>10년 연평균", v: t("px10"), f: G },
    rr10: { h: "이익 대비 주가<br>10년 새 몇 배", v: t("rr10"), f: (v) => (v == null ? "-" : `${n(v, 1)}배`) },
    // PEG (사용자 11/18): tbl.peg_how 가 있으면 새 방식 — ⚠ = 출처·지표끼리 차이가 크거나 성장률 50% 넘음 (카드 📐 줄에 이유) · 감익이면 '감익'
    peg: { h: usd && DASH.stocks.some((s) => s.tbl?.peg_how?.srcs) ? "PEG<br>시킹알파 먼저" : "PEG", v: t("peg"), f: (v, s) => (v == null ? (s.tbl?.peg_how?.g <= 0 ? '<span class="src">감익</span>' : "-")
      : `<span class="${s.cyclical ? "dim" : ""}">${n(v, 2)}${s.cyclical ? "*" : ""}${(s.tbl?.peg_how?.flags || []).length ? " ⚠" : ""}</span>`) },
    pegF: { h: "PEG<br>Finviz", v: (s) => (s.tbl?.peg_how?.srcs || []).find((r) => r[0] === "Finviz")?.[2] ?? null, f: P(2) },
    pegM: { h: "PEG<br>내가 정한", v: (s) => (s.tbl?.peg_how?.srcs || []).find((r) => r[0] === "내가 정한")?.[2] ?? null, f: P(2) },
    per12: { h: "PER<br>12MF", v: t("per12"), f: (v, s) => (v == null ? "-" : `<span class="${s.cyclical ? "dim" : ""}">${n(v, 1)}${s.cyclical ? "*" : ""}</span>`) },
    dd: { h: "52주 고점<br>대비", v: t("dd52"), f: (v) => (v == null ? "-" : n(v, 0) + "%") },
    nc: usd ? { h: "순현금 ($B)<br>리스 포함", v: (s) => ncUsd(s, false), f: Bn }
      : { h: "순현금 (조원)<br>리스 포함", v: (s) => (s.tbl?.net_cash != null ? s.tbl.net_cash / 1e12 : null), f: Bn },
    ncp: { h: "순현금<br>÷ 시총", v: t("net_cash_pct"), f: R(0) },
    ncx: usd ? { h: "순현금 ($B)<br>리스 제외", v: (s) => ncUsd(s, true), f: Bn }
      : { h: "순현금 (조원)<br>리스 제외", v: (s) => (s.tbl?.net_cash_xl != null ? s.tbl.net_cash_xl / 1e12 : null), f: Bn },
    ncxp: { h: "순현금 리스 제외<br>÷ 시총", v: t("net_cash_xl_pct"), f: R(0) },
    fcfY: { h: "FCF ÷ 시총<br>최근 4분기", v: t("fcf_ttm_yield"), f: R(1) },
    // 🌐 전체 탭 (사용자 11/20): 어느 묶음 종목인지 · 우리 적정주가(Base) 대비 지금 주가 (마이너스 = 적정가보다 쌈 → 초록)
    grp: { h: "구분", v: (s) => ({ 보유: 0, 관심: 1, 공동: 2 })[grp(s)] ?? 3, f: (v, s) => [grp(s), ...(s.also || [])].map((g) => GTAG[g] || "").join("") },
    gap: { h: "적정가<br>대비", v: (s) => (s.gap == null ? null : s.gap * 100), f: (v) => (v == null ? "-" : `<b class="${v <= 0 ? "ok" : v >= 30 ? "neg" : ""}">${pct(v, 0, true)}</b>`) },
  };
  for (let i = 0; i < 3; i++) {
    c["sg" + i] = { h: `매출<br>${arrow(i)}`, v: t("sales_g", i), f: G };
    c["og" + i] = { h: `영업이익<br>${arrow(i)}`, v: t("op_g", i), f: G };
    // 해마다 EPS 증가율 (사용자 11/18) · shortcut: tbl.eps_g 가 들어오기 전(다음 데이터 갱신)엔 26E→27E 만 PER 두 칸으로 역산 (둘 다 지금 주가 ÷ EPS)
    c["eg" + i] = { h: `EPS<br>${arrow(i)}`, v: (s) => s.tbl?.eps_g?.[i] ?? (i === 1 && s.tbl?.per?.[1] > 0 && s.tbl?.per?.[2] > 0 ? (s.tbl.per[1] / s.tbl.per[2] - 1) * 100 : null), f: G };
  }
  // 사용자 11/28 "밸류·재무도 28E 까지 다 나열 (모든 것에)": PER·PBR·ROE 4칸 (25·26E·27E·28E) · 배당·PSR·예상 FCF·예상 ROIC 3칸 (26E·27E·28E)
  //   28E 는 다음 자료 갱신부터 채워짐 — 그 전엔 PER·PBR 만 12MF 계산에 쓰던 값(fwd_mult)으로 먼저 보여 줌
  const fm = (k, i) => (s) => (s.tbl?.[k] || [])[i] ?? (i > 0 ? s.fwd_mult?.[k.toUpperCase()]?.[ys[i]] ?? null : null);
  for (let i = 0; i < 4; i++) {
    c["per" + i] = { h: `PER<br>${ys[i]}`, v: fm("per", i), f: P(1) };
    c["pbr" + i] = { h: usd && !i ? "PBR<br>지금" : `PBR<br>${ys[i]}`, v: fm("pbr", i), f: P(2) };  // 미국 첫 칸 = 야후 지금 PBR (예상 BPS 는 무료 자료 없음)
    c["roe" + i] = { h: `ROE<br>${ys[i]}`, v: t("roe", i), f: R(0) };
    c["roa" + i] = { h: `ROA<br>${ys[i]}`, v: t("roa", i), f: R(1) };  // 순이익 ÷ 총자산 (사용자 11/28 "ROE 만 보면 빚을 놓친다 — ROE 와 ROA 가 비슷하면 빚이 적은 것")
    c["pf" + i] = { h: `P/FCF<br>${ys[i]}`, v: t("pfcf", i), f: P(1) };
    c["opm" + i] = { h: `OPM<br>${ys[i]}`, v: t("opm", i), f: R(1) };
    c["debt" + i] = { h: `부채비율<br>${ys[i]}`, v: t("debt", i), f: (v) => (v == null ? "-" : n(v) + "%") };
  }
  for (let i = 0; i < 3; i++) c["dy" + i] = { h: `배당<br>${ys[i + 1]}`, v: t("dy", i), f: (v) => (v == null ? "-" : n(v, 1) + "%") };
  c.dyL = { h: `배당<br>${ys[0]} 확정`, v: t("dy_last"), f: (v) => (v == null ? "-" : n(v, 1) + "%") };  // 작년에 실제 준 배당 ÷ 지금 주가 — 예상 칸과 차이가 크면 특별배당·증액 기대가 들어간 것
  const li = usd ? 0 : 1;  // ROE ÷ ROA = 자산이 자본의 몇 배인지 (1배에 가까울수록 빚이 적음) — 한국 = 올해 예상, 미국 = 확정 연간
  c.lev = { h: `ROE÷ROA<br>${ys[li]}`, v: (s) => { const a = s.tbl?.roe?.[li], b = s.tbl?.roa?.[li]; return a > 0 && b > 0 ? a / b : null; }, f: (v) => (v == null ? "-" : `<span class="${v >= 3 ? "neg" : ""}">${n(v, 1)}배</span>`) };
  // 엑셀 '간단 벨류' 지표 (야후 연간 실적: 최근 / 1년 전 / 2년 전) — GPM 은 증권사 예상치가 무료 자료에 없어 확정 실적만 (머리글에 그 연도, tbl.fy)
  const fyL = usd ? [] : DASH.stocks.find((s) => s.market === "KR" && s.tbl?.fy?.length)?.tbl.fy || [], ago = ["최근 연간", "1년 전", "2년 전"].map((a, i) => (fyL[i] ? `${fyL[i]} 확정` : a));  // 미국은 회사마다 회계연도가 달라(엔비디아 1월 결산) 연도를 안 붙임
  const money3 = (v, s) => (v == null ? "-" : `<span class="${v < 0 ? "neg" : ""}">${s.currency === "USD" ? "$" + n(v / 1e9, 1) + "B" : Math.abs(v) >= 1e12 ? n(v / 1e12, 1) + "조" : n(v / 1e8, 0) + "억"}</span>`);
  // GPM 26E~28E (사용자 11/29 "25 확정 + 26E·27E·28E, 나온 데까지"): 평균 컨센서스엔 없어서 최근 증권사 리포트 추정 손익표의 가운데값 (collector/gpm_est.py) — 칸에 마우스를 올리면 몇 곳인지
  for (let i = 0; i < 3; i++) c["gpmE" + i] = { h: `GPM<br>${ys[i + 1]}`, v: (s) => GPMX?.stocks?.[PREF_COMMON[s.code] || s.code]?.y?.[ys[i + 1]]?.[0] ?? null,
    f: (v, s) => { const g = GPMX?.stocks?.[PREF_COMMON[s.code] || s.code]; return v == null ? "-" : `<span class="${v < 0 ? "neg" : ""}" title="증권사 ${g.y[ys[i + 1]][1]}곳 추정의 가운데값 (${esc(g.firms.join("·"))} · ${esc(g.d)})">${n(v, 1)}%</span>`; } };
  for (let i = 0; i < 3; i++) {
    c["gpm" + i] = { h: `GPM<br>${ago[i]}`, v: t("gpm", i), f: R(1) };
    c["fcf" + i] = { h: `FCF<br>${ago[i]}`, v: t("fcf3", i), f: money3 };
  }
  c.fcfT = { h: "FCF<br>최근 4분기", v: t("fcf_ttm"), f: money3 };
  // 소몽 체크리스트 (O=2, △=1, X=0 으로 정렬)
  const vnum = { O: 2, "△": 1, X: 0 };
  const smv = (k) => (s) => vnum[smVerdict(smData(s), k)] ?? null;
  const smf = (k) => (v, s) => (v == null ? "-" : badge(smVerdict(smData(s), k)));
  c.smS = { h: "소몽<br>점수", v: (s) => smScore(smData(s)), f: (v) => (v == null ? "-" : `<b class="${v >= 90 ? "ok" : ""}">${v}</b>`) };
  for (const [k, l] of [...SM_KEYS, ["good_boss", "굿보스"], ["giant", "거인의<br>어깨"]]) c["sm_" + k] = { h: l.replace("이겨라", "<br>이겨라"), v: smv(k), f: smf(k) };
  c.ath = { h: "최고가<br>대비", v: (s) => s.mdd?.dd ?? null, f: (v) => (v == null ? "-" : n(v, 0) + "%") };
  c.nev = { h: "다음<br>이벤트", v: (s) => nextEvent(smData(s))?.date ?? null, f: (v, s) => { const e = nextEvent(smData(s)); return e ? `<span class="evt">${esc(e.date)}<br><span class="src">${esc(String(e.what).slice(0, 14))}</span></span>` : "-"; } };
  // ROIC: 확정 연간 → 최근 4분기 → 앞으로 예상 (설비투자가 늘어도 수익률이 유지되는지)
  const rs = DASH.stocks.find((s) => s.tbl?.roic_e?.length)?.tbl || {};
  c.roic = { h: `ROIC<br>${rs.roic_fy ? esc(rs.roic_fy) + " 확정" : "최근 연간"}`, v: t("roic"), f: R(0) };
  c.roicT = { h: "ROIC<br>최근 4분기", v: t("roic_ttm"), f: R(0) };
  for (let i = 0; i < 3; i++) c["roicE" + i] = { h: `ROIC<br>${esc((rs.roic_e?.[i] || [])[0] || ys[i + 1])} 예상`, v: (s) => (s.tbl?.roic_e?.[i] || [])[1] ?? null, f: R(0) };
  c.psr = { h: `PSR<br>${ys[1]}`, v: t("psr"), f: P(1) };
  for (let i = 0; i < 3; i++) {
    c["psr" + i] = { h: `PSR<br>${ys[i + 1]}`, v: (s) => (s.tbl?.psr_y || [])[i] ?? (i ? null : s.tbl?.psr ?? null), f: P(1) };
    c["fcfE" + i] = { h: `FCF<br>${ys[i + 1]}`, v: t("fcf_e", i), f: money3 };
  }
  return c;
}
const GTAG = { 보유: "💼", 관심: "⭐", 공동: "🤝" };
let GPMX = null;  // data/gpm_est.json (GPM 증권사 추정 · GPE 는 글로벌 동종 묶음이라 다른 이름)
// "|이름" = 여기서 새 묶음 (세로 줄 + 머리글 위에 묶음 이름) — 사용자 11/29 "중복은 빼고 합치고 직관적으로":
//   요약 34칸 → 16칸 (같은 칸이 두 번·다른 묶음과 겹치던 연도별 16칸은 수익성·밸류·재무에만) · 배당은 재무·배당에만 · 52주 고점 대비는 요약에만
const CMP_GROUPS = [
  // 🌐 전체 탭 첫 화면 (사용자 11/20 "26E·27E PER · PEG · EPS·영업이익 증가율 · 시총 — 무엇이 싸고 성장률이 높은지") — 다른 탭엔 안 보임
  ["scr", "스크리닝", ["grp", "cap", "gap", "|싼가", "per1", "per2", "per12", "peg", "|영업이익 늘어나나", "og0", "og1", "og2", "opC", "|EPS 늘어나나", "eg0", "eg1", "eg2", "epsC"]],
  // 맨 앞 = 해외 증권사가 중요하게 보는 칸 (사용자 11/18): PEG · FCF · 영업이익·EPS 다음 해·그다음 해 증가율 · 내년 예상 PBR — 순서 그대로
  ["sum", "요약", ["cap", "|성장 대비 값 · 현금", "peg", "fcfT", "fcfY", "pf1",  // pf1 = 야후 FCF 가 비는 종목(삼성전자·현대차 등)도 와이즈리포트 예상 FCF 로 보이게
    "|앞으로 이익 증가율", "og1", "og2", "eg1", "eg2", "|값", "pbr2", "per12", "|체력 (올해 예상)", "opm1", "roe1", "debt1", "dy0", "|주가", "dd"]],
  ["grow", "성장", ["|매출", "salesC", "sg0", "sg1", "sg2", "|영업이익", "opC", "og0", "og1", "og2", "|EPS", "epsC", "eg0", "eg1", "eg2", "|지난 10년", "op10", "px10", "rr10"]],
  ["qual", "수익성", ["|매출총이익률", "gpm0", "gpmE0", "gpmE1", "gpmE2", "|영업이익률", "opm0", "opm1", "opm2", "opm3", "|ROE (내 돈으로 번 비율)", "roe0", "roe1", "roe2", "roe3",
    "|ROA (빚까지 합친 자산으로 번 비율)", "roa0", "roa1", "roa2", "roa3", "lev", "|ROIC (사업에 넣은 돈으로 번 비율)", "roic", "roicT", "roicE0", "roicE1", "roicE2"]],
  ["val", "밸류", ["|한눈에", "per12", "peg", "|PER (이익의 몇 배)", "per0", "per1", "per2", "per3", "|PBR (순자산의 몇 배)", "pbr0", "pbr1", "pbr2", "pbr3", "|PSR (매출의 몇 배)", "psr0", "psr1", "psr2", "|P/FCF (남는 현금의 몇 배)", "pf0", "pf1", "pf2", "pf3"]],
  ["fin", "재무·배당", ["|순현금", "nc", "ncp", "ncx", "|FCF (남는 현금)", "fcfT", "fcfY", "fcf2", "fcf1", "fcf0", "fcfE0", "fcfE1", "fcfE2", "|부채비율", "debt0", "debt1", "debt2", "debt3", "|배당률", "dyL", "dy0", "dy1", "dy2"]],
  ["som", "소몽", ["smS", "sm_wallet", "sm_oligopoly", "sm_anyone_wins", "sm_good_boss", "sm_giant", "ath", "nev"]],
  ["all", "전체", null],
];
// 미국은 무료로 받을 수 있는 숫자가 달라서 (추정은 EPS·매출 위주, 나머지는 최근 실적) 칸 구성을 따로
const CMP_GROUPS_US = [
  ["scr", "스크리닝", ["grp", "cap", "gap", "|싼가", "per1", "per2", "per12", "peg", "|매출 늘어나나", "sg0", "sg1", "|EPS 늘어나나", "eg0", "eg1", "eg2", "epsC"]],  // 미국은 영업이익 예상이 없어 매출·EPS
  ["sum", "요약", ["cap", "|성장 대비 값 · 현금", "peg", "pegF", "pegM", "fcfT", "fcfY", "|앞으로 증가율", "eg1", "eg2", "sg0", "sg1", "|값", "pbr0", "per12", "|체력", "gpm0", "opm0", "roic", "roicE1", "ncx", "dy0", "|주가", "dd"]],
  ["grow", "성장", ["|매출", "sg0", "sg1", "|EPS", "epsC", "eg0", "eg1", "eg2", "|지난 10년", "op10", "px10", "rr10"]],
  ["qual", "수익성", ["|매출총이익률", "gpm2", "gpm1", "gpm0", "|이익률 · 자본 수익", "opm0", "roe0", "roa0", "lev", "|ROIC (사업에 넣은 돈으로 번 비율)", "roic", "roicT", "roicE0", "roicE1", "roicE2"]],
  ["val", "밸류", ["|한눈에", "per12", "peg", "pegF", "pegM", "|PER (이익의 몇 배)", "per0", "per1", "per2", "per3", "|PBR · PSR", "pbr0", "psr0", "psr1"]],
  ["fin", "재무·배당", ["|순현금", "nc", "ncp", "ncx", "ncxp", "|FCF (남는 현금)", "fcfT", "fcfY", "fcf0", "fcf1", "fcf2", "|빚 · 배당", "debt0", "dy0"]],
  ["som", "소몽", ["smS", "sm_wallet", "sm_oligopoly", "sm_anyone_wins", "sm_good_boss", "sm_giant", "ath", "nev"]],
  ["all", "전체", null],
];
// 같은 비교표를 🇰🇷/🇺🇸 보유 탭과 ⭐ 관심 탭에 (관심은 🇰🇷/🇺🇸 버튼) — 종목 이름을 누르면 아래 그 종목 칸으로, 나머지 칸은 상세 화면
const CMPW = { group: "sum", ind: "전체", sort: "cap", dir: -1, mkt: "KR" };
try { Object.assign(CMPW, JSON.parse(localStorage.getItem("cmpw") || "{}")); } catch (_) {}
const CMPJ = { group: "sum", ind: "전체", sort: "cap", dir: -1, mkt: "KR" };
try { Object.assign(CMPJ, JSON.parse(localStorage.getItem("cmpj") || "{}")); } catch (_) {}
const CMP_T = {
  main: { grp: "보유", st: CMP, save: "cmp", mkt: () => MKT, cards: "#stockCards", el: { group: "#cmpGroup", ind: "#cmpInd", table: "#cmpTable", note: "#cmpNote" } },
  watch: { grp: "관심", st: CMPW, save: "cmpw", mkt: () => CMPW.mkt, cards: "#watchFull", el: { group: "#wcmpGroup", ind: "#wcmpInd", table: "#wcmpTable", note: "#wcmpNote" } },  // 시장은 🇰🇷/🇺🇸 관심 탭이 정함
  joint: { grp: "공동", st: CMPJ, save: "cmpj", mkt: () => CMPJ.mkt, cards: "#jointCards", el: { mkt: "#jcmpMkt", group: "#jcmpGroup", ind: "#jcmpInd", table: "#jcmpTable", note: "#jcmpNote" } },  // 🤝 공동자산도 같은 표 (사용자 11/18) — 표 위 🇰🇷/🇺🇸 버튼
  // 🌐 전체 탭 (사용자 11/20): 보유·관심·공동 모두 · 한국 표 위, 미국 표 아래 · 처음엔 적정가 대비 싼 순
  ...Object.fromEntries(["KR", "US"].map((m) => {
    const st = { group: "scr", ind: "전체", sort: "gap", dir: 1 };
    try { Object.assign(st, JSON.parse(localStorage.getItem("cmpa" + m) || "{}")); } catch (_) {}
    return ["all" + m, { grp: "전체", st, save: "cmpa" + m, mkt: () => m, cards: "#none", el: { group: `#acmpGroup${m}`, ind: `#acmpInd${m}`, table: `#acmpTable${m}`, note: `#acmpNote${m}` } }];
  })),
};
const inGrp = (s, g) => grp(s) === g || (s.also || []).includes(g);
function renderCmp(T = CMP_T.main) {
  const MK = T.mkt(), S = T.st, cols = cmpCols(MK);
  if (!$(T.el.table)) return;
  const ys = (DASH.stocks.find((c) => c.tbl && c.tbl.years) || {}).tbl?.years || ["25", "26E", "27E", "28E"];  // 아래 설명 줄의 연도 이름
  const ALL = T.grp === "전체", GROUPS = (MK === "US" ? CMP_GROUPS_US : CMP_GROUPS).filter((x) => ALL || x[0] !== "scr");
  const g = GROUPS.find((x) => x[0] === S.group) || GROUPS[0];
  const isSep = (k) => k[0] === "|", raw = g[2] || [...new Set(GROUPS.slice(0, -1).flatMap((x) => x[2]).filter((k) => !isSep(k)))];  // '전체' = 모든 칸 한 번씩 (묶음 이름 없이)
  const keys = raw.filter((k) => !isSep(k)), sepAt = new Set(), blocks = [];  // 구분선 칸 위치 · 머리글 위 묶음 이름 줄
  for (const k of raw) {
    if (isSep(k)) { const i = blocks.reduce((a, b) => a + b.n, 0); if (i) sepAt.add(i); blocks.push({ l: k.slice(1), n: 0 }); }
    else { if (!blocks.length) blocks.push({ l: "", n: 0 }); blocks.at(-1).n++; }
  }
  const blk = blocks.some((b) => b.l) ? `<tr class="blk"><th></th><th></th>${blocks.filter((b) => b.n).map((b, j) => `<th colspan="${b.n}"${j ? ' class="sep"' : ""}>${esc(b.l)}</th>`).join("")}</tr>` : "";
  if (!keys.includes(S.sort) && S.sort !== "name" && S.sort !== "ind") S.sort = keys[0];
  const mine = DASH.stocks.filter((s) => (ALL || inGrp(s, T.grp)) && (s.market === "US" ? "US" : "KR") === MK);
  const inds = ["전체", ...new Set(mine.map((s) => s.industry).filter(Boolean))];
  if (!inds.includes(S.ind)) S.ind = "전체";
  if (T.el.mkt) $(T.el.mkt).innerHTML = ["KR", "US"].map((m) => `<button data-m="${m}" class="${m === MK ? "on" : ""}">${m === "US" ? "🇺🇸 미국" : "🇰🇷 한국"} ${DASH.stocks.filter((s) => inGrp(s, T.grp) && (s.market === "US" ? "US" : "KR") === m).length}</button>`).join("");
  $(T.el.group).innerHTML = GROUPS.map(([k, l]) => `<button data-g="${k}" class="${k === g[0] ? "on" : ""}">${l}</button>`).join("");
  $(T.el.ind).innerHTML = inds.map((x) => `<button data-i="${esc(x)}" class="chip ${x === S.ind ? "on" : ""}">${esc(x)}</button>`).join("");
  let rows = mine.filter((s) => S.ind === "전체" || s.industry === S.ind);
  const val = (s) => (S.sort === "name" ? s.name : S.sort === "ind" ? s.industry || "" : cols[S.sort].v(s));
  rows = rows.sort((a, b) => {
    const x = val(a), y = val(b);
    if (x == null && y == null) return 0;
    if (x == null) return 1; // 빈 칸은 정렬 방향과 상관없이 맨 아래
    if (y == null) return -1;
    return (typeof x === "string" ? x.localeCompare(y, "ko") : x - y) * S.dir;
  });
  const th = (k, h, i) => `<th data-k="${k}" class="${S.sort === k ? "on" : ""}${sepAt.has(i) ? " sep" : ""}">${h}${S.sort === k ? (S.dir > 0 ? " ▲" : " ▼") : ""}</th>`;
  $(T.el.table).innerHTML = `<table class="cmp"><thead>${blk}<tr>${th("name", "종목")}${th("ind", "산업")}${keys.map((k, i) => th(k, cols[k].h, i)).join("")}</tr></thead>
    <tbody>${rows.map((s) => `<tr data-code="${esc(s.code)}"><td class="nm" title="${ALL ? "상세 화면" : `아래 ${esc(s.name)} 칸으로 이동`}">${esc(s.name)}${ALL ? "" : " ↓"}</td><td class="ind">${esc(s.industry || "")}</td>
      ${keys.map((k, i) => `<td${sepAt.has(i) ? ' class="sep"' : ""}>${cols[k].f(cols[k].v(s), s)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  $(T.el.note).innerHTML = `${ALL ? `<b>구분</b> 💼 보유 · ⭐ 관심 · 🤝 공동 · <b>적정가 대비</b> = 지금 주가 ÷ 우리 적정주가(Base) − 1 — 마이너스(초록) = 적정가보다 쌈, +30% 넘으면 빨강, '-' = 적자·자료 부족으로 적정가 없음 · 줄을 누르면 상세 화면 · ` : ""}머리글을 누르면 정렬 (한 번 더 누르면 반대로) · ${ALL ? "" : "<b>종목 이름(↓)을 누르면 아래 그 종목 칸으로</b>, 숫자 칸을 누르면 상세 화면 · "}
    <b>요약 맨 앞 칸</b> = PEG · FCF(최근 4분기, 시총 대비) · ${MK === "US" ? "EPS" : "영업이익·EPS"} 증가율 ${ys[1]}→${ys[2]}·${ys[2]}→${ys[3]} (증권사 예상 평균, 적자인 해가 끼면 비움) · ${MK === "US" ? "지금 PBR (미국은 영업이익 예상·내년 예상 PBR 을 무료로 받을 곳이 없어 비움)" : `PBR ${ys[2]} = 지금 주가 ÷ 내년 예상 주당순자산`} · 3년 연평균 = 25년 실적 → 28년 추정 ·
    ${mine.some((s) => s.tbl?.peg_how) ? (MK === "US" ? "PEG = 내년 예상 PER ÷ 3~5년 EPS 성장률 — 시킹알파 값 먼저, 없으면 Finviz → Zacks → 나스닥 · 옆 칸은 Finviz·내가 정한 성장률로 계산한 값"
      : "PEG = 내년 예상 PER ÷ 앞으로 연평균 성장률 — 영업이익·EPS 중 낮은 쪽 · 25→28E 3년, 첫해가 +50% 넘게 뛰거나 작년이 적자면 26E→28E 2년") + " · ⚠ = 지표·출처끼리 차이가 크거나 성장률 50% 넘음 (아래 종목 칸 📐 줄에 이유)"
      : "PEG = 12MF PER ÷ EPS 3년 연평균 성장률(%)"} (1 아래면 성장에 비해 싼 편, 피터 린치 기준) · * = 이익이 크게 출렁이는 업종이라 PER·PEG 가 실제보다 싸 보일 수 있음 ·
    P/FCF = 지금 시가총액 ÷ 그해 잉여현금흐름 (25 = 확정 실적) · PSR = 시가총액 ÷ 올해 예상 매출 · 순현금 = 현금·단기투자 − 총차입금(최근 분기, 야후) · GPM·ROIC·FCF = 야후 연간 실적 ·
    ${MK === "US" ? "미국: 추정치는 야후·나스닥 컨센서스(EPS·매출), 나머지는 최근 실적 · 25 PER 은 지금 주가 ÷ 작년 EPS" : "25 PER·PBR 은 그해 말 주가, 26E·27E·28E 는 지금 주가 기준 · <b>ROA</b> = 순이익 ÷ 총자산 — ROE 와 비슷하면 빚이 적고, <b>ROE÷ROA</b> 가 클수록(3배 넘으면 빨강) 빚으로 ROE 를 키운 회사 · <b>배당 26E~28E</b> = 증권사 예상 주당배당금(특별배당·증액 기대 포함) ÷ 지금 주가, <b>배당 25 확정</b> = 작년에 실제 준 배당 ÷ 지금 주가 — 둘 차이가 크면 특별배당 기대가 들어간 것 · 삼성전자우 = 실적 칸은 삼성전자와 같고 PER·PBR·배당률만 달라요 (주가가 달라서) · <b>GPM 26E~28E</b> = 평균 컨센서스에는 매출총이익이 없어서, 최근 증권사 리포트의 추정 손익표에서 읽은 값의 가운데값 (종목마다 1~5곳, 칸에 마우스를 올리면 어느 증권사인지 · '-' = 리포트에 매출총이익 줄이 없거나 못 읽음)"}`;
  try { localStorage.setItem(T.save, JSON.stringify(S)); } catch (_) {}
}
// 아래 종목 칸으로 스크롤 + 잠깐 테두리 (jumpBar 와 같은 모양) — 칸이 없으면 false
function jumpTo(root, code) {
  const el = $(root)?.querySelector(`[data-jump="${CSS.escape(code)}"]`);
  if (!el) return false;
  el.scrollIntoView({ behavior: "smooth", block: "start" });
  el.classList.add("flash");
  setTimeout(() => el.classList.remove("flash"), 1600);
  return true;
}
for (const T of Object.values(CMP_T)) {
  const S = T.st, re = () => renderCmp(T);
  if (T.el.mkt) $(T.el.mkt)?.addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; S.mkt = b.dataset.m; re(); });
  $(T.el.group)?.addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; S.group = b.dataset.g; re(); });
  $(T.el.ind)?.addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; S.ind = b.dataset.i; re(); });
  $(T.el.table)?.addEventListener("click", (e) => {
    const h = e.target.closest("th");
    if (h) { const k = h.dataset.k; if (!k) return; S.dir = S.sort === k ? -S.dir : (k === "name" || k === "ind" ? 1 : -1); S.sort = k; re(); return; }  // 묶음 이름 줄은 정렬 안 함
    const r = e.target.closest("tr[data-code]");
    if (!r) return;
    if (e.target.closest("td.nm") && jumpTo(T.cards, r.dataset.code)) return;  // 이름 → 아래 그 종목 칸
    location.hash = `#stock/${r.dataset.code}`;
  });
}

/* ---------- 기업 프로필 (config/profiles.yaml: 한 줄 설명·정성 평가·매출 비중·점유율·IR 자료) ---------- */
let PROFILES = {};
const DONUT = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#7c3aed", "#e05297", "#5b8def", "#8a8a85"];
const VERD = { O: ["good", "O"], "△": ["warn", "△"], X: ["bad", "X"] };
function badge(v) { const x = VERD[v] || ["na", "-"]; return `<span class="vb ${x[0]}">${x[1]}</span>`; }
function profileHTML(code) {
  const p = PROFILES[code];
  if (!p) return "";
  const irList = (p.ir || []).length ? `<ul class="irl">${p.ir.map((x) => `<li><a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.label)}</a></li>`).join("")}</ul>` : "";
  if (!p.one_liner) return irList ? `<h3>📂 IR 자료</h3><div class="card">${irList}${p.ir_notes ? `<div class="note src">${esc(p.ir_notes)}</div>` : ""}</div>` : "";
  const q = (title, o) => (o ? `<div class="pq"><div class="pq-h">${badge(o.verdict)} <b>${title}</b></div><div class="pq-b">${esc(o.why || "")}</div></div>` : "");
  const ol = p.oligopoly || {};
  const donut = (id, title, d, extra = "") => (d && (d.items || []).length ? `<div class="pd"><div class="pd-t">${title}</div>
    <div class="pd-c"><canvas id="${id}"></canvas></div>
    <div class="pd-l">${d.items.map((x, i) => `<span><i style="background:${DONUT[i % DONUT.length]}"></i>${esc(x.name)} <b>${n(x.pct, 0)}%</b></span>`).join("")}</div>
    <div class="note src">${esc(d.market ? d.market + " · " : "")}${esc(d.period || "")}${d.source ? ` · <a href="${esc(d.source)}" target="_blank" rel="noopener">출처</a>` : ""}${d.note ? " · " + esc(d.note) : ""}</div>${extra}</div>` : "");
  const ms = p.market_share;
  const top3 = ms && ms.top3_pct != null ? `<div class="note">${badge(ms.top3_over50 ? "O" : "X")} 상위 3개 회사 합계 <b>${n(ms.top3_pct, 0)}%</b> ${ms.top3_over50 ? "(50% 넘음 → 과점)" : "(50% 안 됨)"}</div>` : "";
  const g = p.gpm;
  return `<h3>🏢 기업 프로필 <span class="src">조사일 ${esc(p.checked_at || "")}</span></h3><div class="card">
    <div class="oneliner">${esc(p.one_liner || "")}</div>
    ${g && g.value != null ? `<div class="note">${badge(g.over30 ? "O" : "X")} 매출총이익률(GPM) <b>${n(g.value, 1)}%</b> ${g.over30 ? "— 30% 이상" : "— 30% 미만"} <span class="src">${esc(g.period || "")}${g.source ? ` · <a href="${esc(g.source)}" target="_blank" rel="noopener">출처</a>` : ""}</span></div>` : ""}
    <div class="chart-title" style="margin-top:12px"><b>올리고폴리오 (성장·독점·진입장벽)</b> ${badge(ol.verdict)}</div>
    <div class="pq-b">📈 ${esc(ol.growth || "-")}<br>👑 ${esc(ol.share || "-")}<br>🏰 ${esc(ol.barriers || "-")}</div>
    ${q("아무나 이겨라 (누가 이기든 돈 버는 구조)", p.pick_and_shovel)}
    ${q("요금 인상 가능? (가격 전가력)", p.pricing_power)}
    ${q("데이터를 모으는 기업?", p.data_company)}
    ${q("내 지갑에서 돈을 빼가나? (구독)", p.wallet)}
    ${p.human_indicator ? `<div class="pq"><div class="pq-h">🧑‍🤝‍🧑 <b>인간지표</b></div><div class="pq-b">${esc(p.human_indicator)}</div></div>` : ""}
    <div class="pdg">${donut("pd-geo-" + code, "🌍 지역별 매출", p.revenue_geo)}${donut("pd-seg-" + code, "🧩 사업별 매출", p.revenue_segment)}${donut("pd-ms-" + code, "🥧 시장 점유율", ms, top3)}</div>
    ${(p.ir || []).length ? `<div class="chart-title" style="margin-top:12px"><b>📂 IR 자료</b></div><ul class="irl">${p.ir.map((x) => `<li><a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.label)}</a></li>`).join("")}</ul>` : ""}
    ${p.notes ? `<div class="note src">메모: ${esc(p.notes)}</div>` : ""}
  </div>`;
}
function drawProfile(code) {
  const p = PROFILES[code];
  if (!p) return;
  for (const [k, d] of [["geo", p.revenue_geo], ["seg", p.revenue_segment], ["ms", p.market_share]]) {
    const cv = document.getElementById(`pd-${k}-${code}`);
    if (!cv || !d) continue;
    if (charts.has(cv.id)) charts.get(cv.id).destroy();
    charts.set(cv.id, new Chart(cv, { type: "doughnut",
      data: { labels: d.items.map((x) => x.name), datasets: [{ data: d.items.map((x) => x.pct), backgroundColor: d.items.map((_, i) => DONUT[i % DONUT.length]), borderWidth: 0 }] },
      options: { responsive: true, maintainAspectRatio: false, animation: false, cutout: "62%",
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => ` ${c.label}: ${n(c.parsed, 1)}%` } } } } }));
  }
}

/* ---------- 소몽 체크리스트 (강의: 지갑털이·올리고폴리·아무나이겨라·굿보스/거인의 어깨 → 점수, MDD 반반전략, 여름에 패딩사기, 배당주 점검, 내가 이걸 왜 샀지) ---------- */
let SOMONG = {};
const SM_KEYS = [["wallet", "지갑털이"], ["oligopoly", "올리고폴리"], ["anyone_wins", "아무나이겨라"]];
function smData(c) { return SOMONG[c.code] || (c.code === "005935" ? SOMONG["005930"] : null); }
const smChecked = (s) => (s && SM_KEYS.some(([k]) => s[k]) ? s : null);  // 체크리스트 조사가 있는 종목만 (my 칸만 있는 종목은 빈 표를 안 그림)
function smVerdict(s, k) { return s?.my?.override?.[k] || s?.[k]?.v; } // 내가 고친 값이 있으면 그걸
function smScore(s) {
  if (!s) return null;
  const vs = SM_KEYS.map(([k]) => smVerdict(s, k));
  if (vs.some((v) => !v)) return null;
  let sc = 100 - 10 * vs.filter((v) => v === "X").length - 5 * vs.filter((v) => v === "△").length;
  if (smVerdict(s, "good_boss") === "O" || smVerdict(s, "giant") === "O") sc += 5;
  return Math.min(100, sc);
}
function nextEvent(s) {
  const today = new Date().toISOString().slice(0, 7);
  return (s?.events || []).filter((e) => String(e.date).slice(0, 7) >= today).sort((a, b) => String(a.date).localeCompare(String(b.date)))[0];
}
function somongHTMLcard(c) {
  const s = smChecked(smData(c));
  const sc = smScore(s);
  const m = c.mdd, d = c.div_check;
  if (!s && !m && !d) return "";
  const chips = s ? SM_KEYS.map(([k, l]) => `${l} ${badge(smVerdict(s, k))}`).join(" ") +
    ` 굿보스 ${badge(smVerdict(s, "good_boss"))} 거인 ${badge(smVerdict(s, "giant"))}` : "";
  const past = s?.past;
  const reason = (k, l) => (s?.[k] ? `<div class="pq"><div class="pq-h">${badge(smVerdict(s, k))} <b>${l}</b>${s[k].who ? ` <span class="src">${esc(s[k].who)}</span>` : ""}</div>
    <div class="pq-b">${esc(s[k].why || "")}${s[k].source ? ` <a href="${esc(s[k].source)}" target="_blank" rel="noopener">출처</a>` : ""}</div></div>` : "");
  // 반반전략: 고점 대비 -10~-50% 구간 가격, 지금 어디까지 내려왔는지
  const ladder = m ? `<div class="chart-title" style="margin-top:12px"><b>📉 현재 MDD · 반반전략 분할매수 구간</b> <span class="src">사상 최고가 ${money(m.peak, c.currency)} (${esc(m.peak_date)}) 대비</span></div>
    <div class="note">지금 고점 대비 <b>${pct(m.dd, 1)}</b></div>
    <div class="ladder">${m.levels.map(([lv, p]) => `<div class="${m.dd <= lv ? "hit" : ""}"><span>${lv}%</span><b>${money(p, c.currency)}</b></div>`).join("")}</div>
    <div class="note src">색칠된 칸 = 이미 그 구간까지 내려옴 · 강의: 월 투자금 절반은 자동 적립, 절반은 비상금으로 모아 고점 대비 하락 구간에서 3번 나눠 사고 마지막 1번은 남겨 두기</div>` : "";
  // 📜 예전에 고점 대비 -40% 넘게 빠진 뒤 흐름 (somong.yaml mdd_hist — 삼성전자, 사용자 2026-11-02): 표 → 그림 → 🐣
  const h = s?.mdd_hist;
  const mh = h ? `<div class="chart-title" style="margin-top:12px"><b>📜 예전에 고점 대비 -40% 넘게 빠졌을 때</b> <span class="src">${esc(h.src)}</span></div>
    <div class="tbl-wrap"><table class="compact"><thead><tr><th style="text-align:left">언제</th><th>고점 대비 최저</th><th>저점 뒤 1개월</th><th>3개월</th><th>5개월</th></tr></thead><tbody>
    ${h.cases.map(([m2, w, lo, ...r]) => `<tr><td style="text-align:left">${esc(m2)} <span class="src">${esc(w)}</span></td><td>${n(lo, 0)}%</td>${r.map((v) => `<td class="${kcol(v)}">${sg(v, 1)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
    ${lineChart({ t: "저점 뒤 누적 수익률 — 예전 5번", labels: h.labels, fl: (v) => `${n(v, 0)}%`, zero: true, tick: (i) => h.labels[i],
      s: [{ n: "하나증권 평균", v: h.path, col: "var(--ink)" }, { n: "우리 계산 평균", v: h.ours, col: "var(--s1)" }, { n: "가운데 값", v: h.median, col: "var(--s3)" }] })}
    <ul class="irl">${(h.lines || []).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>${h.kid ? `<div class="kidbox" style="font-size:13px">🐣 ${esc(h.kid)}</div>` : ""}` : "";
  const ev = (s?.events || []).length ? `<div class="chart-title" style="margin-top:12px"><b>🧥 여름에 패딩사기</b> <span class="src">이벤트(D-DAY) 3~6개월 전에 미리 · 이벤트 날 즈음엔 나눠서 정리</span></div>
    <ul class="irl">${s.events.map((e) => `<li><b>${esc(e.date)}</b> ${esc(e.what)}${e.src ? ` <a href="${esc(e.src)}" target="_blank" rel="noopener">출처</a>` : ""}</li>`).join("")}</ul>
    ${s.season ? `<div class="note">🔁 반복 패턴: ${esc(s.season)}</div>` : ""}` : "";
  const dv = d && d.rows?.length ? `<div class="chart-title" style="margin-top:12px"><b>💰 배당주 점검</b> <span class="src">${d.years.map(([y, v]) => `${String(y).slice(2)}년 ${c.currency === "USD" ? "$" + n(v, 2) : n(v)}`).join(" · ")}</span></div>
    ${d.rows.map((r) => `<div class="note">${badge(r.ok)} ${esc(r.item)} <span class="src">${esc(r.why)}</span></div>`).join("")}` : (d?.verdict ? `<div class="note">💰 ${esc(d.verdict)}</div>` : "");
  const my = s?.my || {};
  const mine = `<div class="chart-title" style="margin-top:12px"><b>📝 내가 이걸 왜 샀지</b></div>
    <div class="note">${my.why_bought ? esc(my.why_bought) : '<span class="src">아직 안 적었어요 (config/somong.yaml 의 my.why_bought)</span>'}
    ${my.review ? ` · 검토: <b>${esc(my.review)}</b>` : ""}${my.rank ? ` · 순위 ${esc(my.rank)}` : ""}${my.greed_price ? ` · 욕망시 ${esc(my.greed_price)}` : ""}</div>
    <div class="note src">강의: 산 이유가 사라지면 매도를 고려 · 수익률이 아니라 '지금 다시 산다면?'으로 순위를 매겨 낮은 순위부터 정리(현금 확보·갈아타기)</div>`;
  return `<details class="fvt sm" onclick="event.stopPropagation()"><summary class="chart-title" style="margin-top:10px">📋 소몽 체크리스트 ${sc == null ? "" : `<b class="smsc ${sc >= 90 ? "ok" : ""}">${sc}점</b>`}
      ${past?.score != null ? `<span class="src">(25.4.7 당시 ${past.score}점)</span>` : ""}${h ? ' <span class="src">· 📜 -40% 급락 뒤 패턴</span>' : ""}<div class="smchips">${chips}</div></summary>
    ${s ? `<div class="note src">점수 = 100 − X 1개당 10 − △ 1개당 5 (지갑털이·올리고폴리·아무나이겨라) + 굿보스·거인의 어깨 5 · 강의 기준: 90점 넘으면 투자 고려 · 조사일 ${esc(s.checked_at || "")}</div>
      ${reason("wallet", "지갑털이 (내 돈·시간을 점점 더 가져가나)")}${reason("oligopoly", "올리고폴리 (1~3위 합 50% 이상)")}${reason("anyone_wins", "아무나이겨라 (누가 이기든 돈 버나)")}
      ${reason("good_boss", "굿보스 (믿을 만한 경영자)")}${reason("giant", "거인의 어깨 (큰 기관·거물 보유)")}
      ${past ? `<div class="note">🕰 25.4.7 당시 내 판단: 지갑 ${esc(past.wallet || "-")} · 올리고 ${esc(past.oligopoly || "-")} · 아무나 ${esc(past.anyone_wins || "-")} · 굿보스/거인 ${esc(past.boss || "-")} · ${esc(past.score ?? "-")}점${past.season ? " · " + esc(past.season) : ""}${past.range ? " · 하방~상방 " + esc(past.range) : ""}${past.greed ? " · 욕망시 " + esc(past.greed) : ""}</div>` : ""}` : ""}
    ${ladder}${mh}${ev}${dv}${mine}
  </details>`;
}

/* ---------- 매수 전 최종 점검 (내 엑셀 '기업분석 3단계 Q&A' + 재파 체크리스트에서 다른 체크리스트와 겹치는 것 뺀 16개 + 기트정) ----------
   답은 이 기기 브라우저에 저장 (localStorage). 숫자로 볼 수 있는 항목은 자동. */
const PRE_Q = [
  ["이해", [["why", "왜 투자하는가? 초등학생에게 2분 안에 설명하면", "text"], ["circle", "내가 잘 아는 분야인가? (능력범위)", "ox"],
    ["bm", "뭐로 돈 벌고 고객은 누구? (B2B·B2C, 경기 사이클 타는지)", "text"]]],
  ["리스크", [["worst", "최악의 상황은? 일어날 확률은? 내가 견딜 수 있나?", "text"],
    ["drop", "주가가 빠졌다면 원인은?", "sel:시장 전체|섹터|종목 본질|오해·일시적|안 빠짐"],
    ["uncertain", "불확실성이 리스크로 확정됐나? 악재에도 더 안 빠지나?", "text"], ["china", "중국·미중 관계 영향은?", "text"]]],
  ["시장·심리", [["narrative", "내러티브(테마)는 진짜인가? 기술·트렌드·정책(기트정)이 다 받쳐 주나", "chk:기술|트렌드|정책"], ["leader", "주도주인가 소외주인가? 사람들이 이미 몰렸나, 더 몰릴까?", "text"], ["earn", "실적 발표일과 대응 전략은?", "text"]]],
  ["매매 계획", [["style", "트레이딩인가 인베스팅인가? 언제까지 들고 갈까?", "text"], ["target", "목표 주가·시총, 비중, 기간 대비 수익률은?", "text"],
    ["sell", "매도 기준은? (매수 이유 소멸 · 적정가 도달 · 급등 고평가 · 손절선)", "text"],
    ["future", "1~2년 뒤에도 좋아질 주식인가? 회사의 미래를 상상해 보면?", "text"],
    ["done3", "정량(숫자)·정성(스토리)·기술적(차트) 분석을 다 했나?", "chk:정량|정성|기술적"]]],
];
/* ---------- 분기 실적 한눈에: 4칸 핵심지표 + 돈의 흐름 (야후 분기 재무제표, cache 에 쌓음) ---------- */
const qShow = (N, i) => (N - 1 - i) % (N <= 12 ? 1 : N <= 24 ? 2 : 4) === 0;  // 칸이 많으면 분기 이름을 2·4칸마다 (마지막 칸 기준)
function qLabel(end) { const [y, m] = end.split("-").map(Number); return m % 3 ? `${String(y).slice(2)}.${m}월` : `${String(y).slice(2)}.${m / 3}Q`; }
function qMoney(v, usd) {
  if (v == null) return "-";
  const a = Math.abs(v), s = v < 0 ? "-" : "";
  if (usd) return `${s}$${n(a / 1e9, a >= 1e10 || a === 0 ? 1 : 2)}B`;  // 미국은 모두 $B (작으면 소수 둘째 자리)
  return a >= 1e12 ? `${s}${n(a / 1e12, 1)}조` : `${s}${n(a / 1e8, 0)}억`;
}
// 점 위 숫자가 선을 덮지 않게: 숫자 칸 반폭(hw) 안에서 양옆 선분이 지나는 가장 높은 곳보다 위에 (pts = [[x, y] | null])
function clearY(pts, i, hw = 14) {
  const [x, y] = pts[i];
  let m = y;
  for (const p of [pts[i - 1], pts[i + 1]]) if (p) m = Math.min(m, y + (p[1] - y) * Math.min(1, hw / Math.max(1, Math.abs(p[0] - x))));
  return Math.max(10, m - 7);
}
// 🖱 그림 숫자 보기: 칸마다 보이지 않는 막대(data-tip, 줄바꿈 = \n) — 마우스를 올리거나 누르면 그 칸 숫자 상자, 그림 밖을 누르면 닫힘
function tipCols(X, w, y0, y1, tips) {
  return tips.map((t, i) => (t ? `<rect class="tiphit" x="${(X(i) - w / 2).toFixed(1)}" y="${y0}" width="${Math.max(1, w).toFixed(1)}" height="${y1 - y0}" data-tip="${esc(t)}"/>` : "")).join("");
}
const TIP = Object.assign(document.createElement("div"), { className: "tipbox", hidden: true });
let TIP_ON = null;
function tipAt(el, x, y) {
  if (!TIP.isConnected) document.body.appendChild(TIP);
  TIP_ON?.classList.remove("on");
  TIP_ON = el;
  el.classList.add("on");
  TIP.innerHTML = el.dataset.tip.split("\n").map((s, i) => (i ? esc(s) : `<b>${esc(s)}</b>`)).join("<br>");
  TIP.hidden = false;
  const r = TIP.getBoundingClientRect(), W = document.documentElement.clientWidth;
  TIP.style.left = `${Math.max(4, Math.min(W - r.width - 4, x + 12))}px`;
  TIP.style.top = `${y - r.height - 12 < 4 ? y + 16 : y - r.height - 12}px`;
}
function tipHide() { if (!TIP_ON) return; TIP.hidden = true; TIP_ON.classList.remove("on"); TIP_ON = null; }
document.addEventListener("pointermove", (e) => {
  if (e.pointerType !== "mouse") return;
  const t = e.target.closest?.(".tiphit");
  if (t) tipAt(t, e.clientX, e.clientY); else if (!e.target.closest?.("svg")) tipHide();
});
// capture: 카드(button) 안 접힌 칸은 누르기를 막아서(stopPropagation) 그 안 그림도 눌러서 숫자가 보이게 먼저 받음 (사용자 11/6)
document.addEventListener("click", (e) => { const t = e.target.closest?.(".tiphit"); if (t) tipAt(t, e.clientX, e.clientY); else tipHide(); }, true);
// 사용자 11/6: 휴대폰에서 그림을 눌러 뜬 숫자 상자(Chart.js 툴팁)가 그림 밖을 눌러도 남아 있던 것 — 그 그림 말고 다른 곳을 누르면 모두 닫기
document.addEventListener("click", (e) => {
  const cv = e.target.closest?.("canvas");
  for (const ch of Object.values(Chart.instances || {})) {
    if (ch.canvas === cv || !ch.tooltip?.getActiveElements?.().length) continue;
    ch.tooltip.setActiveElements([], { x: 0, y: 0 });
    ch.setActiveElements([]);
    ch.update("none");
  }
}, true);
document.addEventListener("scroll", tipHide, { passive: true, capture: true });  // 화면이 움직이면 상자가 엉뚱한 데 남지 않게
// 막대(값) + 선(%) 미니 차트. 음수 막대는 빨강, 마지막 분기는 진하게
function qPanel(title, tag, labels, bars, line, usd, color, est = null) {  // est: 칸마다 추정(E) 여부 → 회색, 강조는 마지막 실적 칸
  const W = 300, x0 = 14, bw = (W - 2 * x0) / labels.length, li = est ? est.lastIndexOf(false) : bars.length - 1;
  const vals = bars.filter((v) => v != null), hi = Math.max(0, ...vals), lo = Math.min(0, ...vals);
  const top = line ? 78 : 40, bot = lo < 0 ? 138 : 150, sc = (bot - top) / ((hi - lo) || 1), zero = top + hi * sc;  // 음수 막대 글자 자리
  // 막대 위 숫자는 단위 없이 짧게 (단위는 제목 옆) — 칸이 좁아도 옆 숫자와 안 겹치게
  const big = Math.max(1, ...vals.map(Math.abs)), [dv, un, dg] = usd ? [1e9, "$B", 1] : big >= 1e12 ? [1e12, "조원", 1] : [1e8, "억원", 0];
  let g = `<line x1="${x0}" x2="${W - x0}" y1="${zero}" y2="${zero}" stroke="var(--axis)"/>`;
  bars.forEach((v, i) => {
    const cx = x0 + bw * i + bw / 2, last = i === li;
    g += `<text x="${cx}" y="166" text-anchor="middle" class="qx">${esc(labels[i])}</text>`;
    if (v == null) return;
    const y = v >= 0 ? zero - v * sc : zero, h = Math.max(1, Math.abs(v) * sc);
    g += `<rect x="${cx - bw * 0.32}" y="${y}" width="${bw * 0.64}" height="${h}" rx="2" fill="${v < 0 ? "var(--bad)" : est?.[i] ? "var(--axis)" : color}" opacity="${last || est?.[i] ? 1 : 0.55}"/>`;
    g += `<text x="${cx}" y="${v >= 0 ? y - 4 : y + h + 11}" text-anchor="middle" class="qv${last ? " b" : ""}">${n(v / dv, dg)}</text>`;
  });
  if (line) {
    const lv = line.filter((v) => v != null), lh = Math.max(...lv), ll = Math.min(...lv), ls = 34 / ((lh - ll) || 1);
    const pts = line.map((v, i) => (v == null ? null : [x0 + bw * i + bw / 2, 56 - (v - ll) * ls]));
    const seg = pts.filter(Boolean);
    if (seg.length > 1) g += `<polyline points="${seg.map((p) => p.join(",")).join(" ")}" fill="none" stroke="var(--ink)" stroke-width="2"/>`;
    pts.forEach((p, i) => { if (p) g += `<circle cx="${p[0]}" cy="${p[1]}" r="3.5" fill="var(--surface)" stroke="var(--ink)" stroke-width="2"/><text x="${p[0]}" y="${clearY(pts, i)}" text-anchor="middle" class="qv${i === li ? " b hi" : ""}"${line[i] < 0 ? ' style="fill:var(--bad-ink)"' : ""}>${n(line[i], 0)}%</text>`; });
  }
  const [bn, ln] = title.split(" & ");
  g += tipCols((i) => x0 + bw * i + bw / 2, bw, 0, 172, labels.map((l, i) => `${l}${est?.[i] ? " (예상)" : ""}\n${bn}: ${bars[i] == null ? "-" : n(bars[i] / dv, dg) + un}${line ? `\n${ln || "비율"}: ${line[i] == null ? "-" : n(line[i], 1) + "%"}` : ""}`));
  return `<div class="qp"><div class="qt"><b>${title} <span class="src">${un}</span></b>${qTag(tag)}</div><svg viewBox="0 0 ${W} 172" role="img" aria-label="${esc(title)}">${g}</svg></div>`;
}
function qTag(tag) { return tag ? `<span class="qtag${/-|적자|둔화|역성장|하락/.test(tag) ? " bad" : /늘어|줄어|CapEx/.test(tag) ? " warn" : ""}">${esc(tag)}</span>` : ""; }
// 부문별 매출 → [[기간 끝, {부문: 비중%}, {부문: 금액}|null], …] 오래된 순. 한국은 비중(%)만 있어 음수(부문 간 내부거래 제거분)는 빼고 100%로 맞춤
const SEG_COL = ["var(--s1)", "var(--s2)", "var(--s3)", "var(--s4)", "var(--s7)", "var(--muted)"];
const nearDay = (a, b, days = 40) => Math.abs(new Date(a) - new Date(b)) < days * 864e5;
function segPeriods(seg) {
  if (!seg?.hist) return [];
  return Object.entries(seg.hist).map(([k, m]) => {
    const pos = Object.entries(m).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]), o = {};
    pos.forEach(([s, v], i) => { const t = pos.length <= 6 || i < 5 ? s : "기타"; o[t] = (o[t] || 0) + v; });  // 화면에 6칸까지
    const tot = pos.reduce((a, [, v]) => a + v, 0);
    return [k.replace("/", "-"), Object.fromEntries(Object.entries(o).map(([s, v]) => [s, (v / tot) * 100])), seg.unit === "amt" ? o : null];
  }).filter(([, sh]) => Object.keys(sh).length > 1).sort(([a], [b]) => a.localeCompare(b));
}
const segAgo = (ps, k) => ps.find(([e]) => nearDay(e, new Date(k) - 365 * 864e5));
function segColors(ps) {  // 최근 비중이 큰 순서로 색을 정해 도넛·추이·돈의 흐름에서 같은 색
  const last = ps.at(-1)[1];
  const names = [...Object.keys(last).sort((a, b) => last[b] - last[a]), ...new Set(ps.flatMap(([, s]) => Object.keys(s)).filter((s) => !(s in last)))];
  return Object.fromEntries(names.map((s, i) => [s, SEG_COL[Math.min(i, SEG_COL.length - 1)]]));
}
const cut = (s, k) => (s.length > k ? s.slice(0, k - 1) + "…" : s);
// 부문별 매출 비중 도넛 + 1년 전 대비 (금액이 있으면 성장률, 비중만 있으면 %p)
function segDonut(ps, col, seg) {
  const [k, sh, amt] = ps.at(-1), pa = segAgo(ps, k), names = Object.keys(sh).sort((a, b) => sh[b] - sh[a]);
  const cx = 74, cy = 90, R = 62, r = 36, pt = (rr, a) => `${cx + rr * Math.cos(a)},${cy + rr * Math.sin(a)}`;
  let a0 = -Math.PI / 2, g = "";
  names.forEach((s) => {
    const a1 = a0 + (sh[s] / 100) * 2 * Math.PI, big = a1 - a0 > Math.PI ? 1 : 0;
    g += `<path d="M${pt(R, a0)} A${R},${R} 0 ${big} 1 ${pt(R, a1)} L${pt(r, a1)} A${r},${r} 0 ${big} 0 ${pt(r, a0)} Z" fill="${col[s]}" stroke="var(--surface)" stroke-width="1.5"/>`;
    a0 = a1;
  });
  g += `<text x="${cx}" y="${cy + 4}" text-anchor="middle" class="qv b">${esc(qLabel(k))}</text>`;
  const chg = (s) => (amt && pa?.[2]?.[s] > 0 ? (amt[s] / pa[2][s] - 1) * 100 : null), pp = (s) => (pa && !amt && pa[1][s] != null ? sh[s] - pa[1][s] : null);
  const rh = Math.min(27, 156 / names.length);
  names.forEach((s, i) => {  // 범례 두 줄: 부문 이름 / 비중 · 1년 전 대비
    const y = 18 + i * rh, c = chg(s), p = pp(s);
    const t2 = `${n(sh[s], 1)}%${c != null ? ` · ${c >= 0 ? "+" : ""}${n(c, 0)}% YoY` : p != null ? ` · ${p >= 0 ? "+" : ""}${n(p, 1)}%p` : ""}`;
    g += `<rect x="150" y="${y - 8}" width="9" height="9" rx="2" fill="${col[s]}"/><text x="164" y="${y}" class="qv b">${esc(cut(s, 13))}</text>`
      + `<text x="164" y="${y + 11}" class="qv"${(c ?? p) < 0 ? ' style="fill:var(--bad-ink)"' : ""}>${esc(t2)}</text>`;
  });
  let tag = "";
  if (pa) {
    const top0 = Object.keys(pa[1]).sort((a, b) => pa[1][b] - pa[1][a])[0];
    const best = names.map((s) => [s, chg(s) ?? pp(s)]).filter(([, v]) => v != null).sort((a, b) => b[1] - a[1])[0];
    tag = top0 !== names[0] ? `${cut(names[0], 8)} 최대 부문 등극` : best ? `${cut(best[0], 8)} ${best[1] >= 0 ? "+" : ""}${n(best[1], amt ? 0 : 1)}${amt ? "%" : "%p"}` : "";
  }
  const sub = amt ? "1년 전 대비 성장률" : `${esc(k.replace("-", "/"))} 보고서 비중`;
  return `<div class="qp"><div class="qt"><b>부문별 매출 비중 <span class="src">${sub}</span></b>${qTag(tag)}</div><svg viewBox="0 0 300 172" role="img" aria-label="부문별 매출 비중">${g}</svg></div>`;
}
// 부문별 매출 비중 추이 (100% 막대)
function segStack(ps, col) {
  const P = ps.slice(-6), W = 300, x0 = 14, bw = (W - 2 * x0) / P.length, top = 14, bot = 150;
  let g = "";
  P.forEach(([k, sh], i) => {
    const cx = x0 + bw * i + bw / 2, w = Math.min(bw * 0.62, 60);
    let y = bot;
    Object.keys(col).filter((s) => sh[s]).forEach((s) => {
      const h = (sh[s] / 100) * (bot - top);
      y -= h;
      g += `<rect x="${cx - w / 2}" y="${y}" width="${w}" height="${h}" fill="${col[s]}"/>`;
      if (sh[s] >= 9) g += `<text x="${cx}" y="${y + h / 2 + 3.5}" text-anchor="middle" class="qv sw">${n(sh[s], 0)}%</text>`;
    });
    g += `<text x="${cx}" y="166" text-anchor="middle" class="qx">${esc(qLabel(k))}</text>`;
  });
  const a = P[0][1], b = P.at(-1)[1], up = Object.keys(b).map((s) => [s, b[s] - (a[s] || 0)]).sort((x, y) => y[1] - x[1])[0];
  const tag = up && up[1] >= 1 ? `${cut(up[0], 8)} 비중 +${n(up[1], 0)}%p` : "";
  return `<div class="qp"><div class="qt"><b>부문별 매출 비중 추이</b>${qTag(tag)}</div><svg viewBox="0 0 ${W} 172" role="img" aria-label="부문별 매출 비중 추이">${g}</svg></div>`;
}
// 🧩 제품·부문별 매출: 이번 분기 비중(도넛) · 분기별 비중(100% 막대) — 금액은 config/segments.yaml, 없으면 와이즈리포트 비중 (제품별 성장률 선은 ⭐ 성장률 한눈에)
const segQ = (e) => { const [y, m] = e.split("-"); return +m % 3 ? `${y.slice(2)}.${m}월` : qLabel(e); };  // 비중 추이와 같은 이름, 7월·10월 결산도 순서대로 (25.07월)
function segBlock(d) {
  const ps = segPeriods(d.seg);
  if (!ps.length) return "";
  const col = segColors(ps);
  return `<h3>🧩 제품·부문별 매출 <span class="src">${esc(d.seg.src || "")}</span></h3><div class="card"><div class="qgrid">${segDonut(ps, col, d.seg)}${ps.length > 1 ? segStack(ps, col) : ""}</div>
    ${ps.length < 2 ? `<div class="note src">보고서가 나올 때마다 한 칸씩 쌓여 비중 변화가 그려져요</div>` : ""}</div>`;
}
// [부문별 매출 →] 매출 → 매출원가 / 매출총이익 → 영업비용(연구개발·판매·관리·기타) / 영업이익
// prev = 1년 전 같은 분기 (YoY·마진 %p), segs = [[부문, 금액, YoY, 색, 비중%, 추정?], …]
function qSankey(q, usd, prev, segs) {
  const rev = q.rev, cogs = q.cogs ?? (q.gp != null ? rev - q.gp : null), gp = q.gp ?? (cogs != null ? rev - cogs : rev);
  const opex = q.opex ?? gp - q.op;
  const pos = (v) => (v != null && v > 0 ? v : 0);
  // 아마존처럼 물류(풀필먼트)·기술·인프라를 따로 내는 회사는 kpi.yaml qtr_add 의 ful·tni 로
  let items = [["물류(풀필먼트)", pos(q.ful), "ful"], ["기술·인프라", pos(q.tni), "tni"], ["연구개발", q.tni ? 0 : pos(q.rnd), "rnd"], ["판매·마케팅", pos(q.sm), "sm"], ["관리", pos(q.ga), "ga"]];
  if (!items.some(([, v]) => v) && q.sga) items = [["판매·관리", pos(q.sga), "sga"]];
  const known = items.reduce((a, [, v]) => a + v, 0);
  if (opex - known > opex * 0.02) items.push(["기타 영업비용", opex - known, null]);
  items = items.filter(([, v]) => v > 0);
  const sg = segs && segs.length > 1 ? segs : null;
  // 영업이익 → 순이익·법인세·영업외 (App Economy Insights 그림처럼 한 칸 더). 영업외 이익이 커서 순이익 > 영업이익이면 그림 대신 한 줄
  const ni = q.ni, tax = q.tax > 0 ? q.tax : 0, net4 = q.op > 0 && ni > 0 && ni <= q.op;
  // 휴대폰에서 글자가 작아지지 않게 좁게 (부문이 있거나 순이익 칸까지 그리면 넓은 그림을 옆으로 밀어 보기)
  const W = (sg ? 700 : 480) + (net4 ? 130 : 0), H = 240, T = (sg ? 46 : 20) + (net4 ? 34 : 0), k = H / rev, nw = 12;
  const x = (sg ? [244, 374, 504] : [58, 178, 308]).concat(net4 ? [(sg ? 504 : 308) + 150] : []);
  const pct = (v) => `${n((v / rev) * 100, 1)}%`;
  const yo = (key, v) => (key && prev?.[key] > 0 && v != null ? (v / prev[key] - 1) * 100 : null);
  const yoT = (g, tail = " YoY") => (g == null ? "" : g > 9900 ? "1년 전 거의 0" : `${g >= 0 ? "+" : ""}${n(g, 0)}%${tail}`);  // 100배 넘게 늘면 % 대신 (대덕전자 연구개발비 1년 전 47만 원 → +190,269% 로 보였음, 11/12)
  const pp = (key, v) => (key && prev?.[key] != null && prev.rev ? (v / rev - prev[key] / prev.rev) * 100 : null);
  const ppT = (d) => (d == null ? "" : `${d >= 0 ? "+" : ""}${n(d, 1)}%p`);
  const tone = (d) => (d == null ? "var(--muted)" : d >= 0 ? "var(--good-ink)" : "var(--bad-ink)");
  let low = T + H;  // 그림·글자가 내려간 가장 아래 (잘리지 않게 높이를 여기에 맞춤)
  let flows = "", nodes = "", labels = "";
  const band = (x1, a1, b1, x2, a2, b2, col) => { const m = (x1 + x2) / 2; flows += `<path d="M${x1},${a1} C${m},${a1} ${m},${a2} ${x2},${a2} L${x2},${b2} C${m},${b2} ${m},${b1} ${x1},${b1} Z" fill="${col}" opacity=".28"/>`; };
  const node = (xx, y, h, col) => { nodes += `<rect x="${xx}" y="${y}" width="${nw}" height="${Math.max(h, 1.5)}" fill="${col}" rx="2"/>`; };
  const lab = (xx, y, t1, t2, anchor = "start", col = "var(--ink)", t3 = "", c3 = "var(--muted)") => {
    labels += `<text x="${xx}" y="${y}" text-anchor="${anchor}" class="sk"><tspan font-weight="700" fill="${col}">${esc(t1)}</tspan><tspan x="${xx}" dy="14" class="sk2">${esc(t2)}</tspan>`
      + `${t3 ? `<tspan x="${xx}" dy="13" class="sk2" style="fill:${c3}">${esc(t3)}</tspan>` : ""}</text>`;
  };
  const gapOf = (t3) => (t3 ? 46 : 32);  // 글자 줄 수만큼 다음 칸을 띄움
  node(x[0], T, rev * k, "var(--ink-2)");
  const gR = yo("rev", rev);
  if (sg) {  // 부문 → 매출: 왼쪽에 부문 막대를 띄엄띄엄, 매출 막대로는 붙여서 들어감
    lab(x[0] + nw / 2, T - 26, "총매출", `${qMoney(rev, usd)}${gR != null ? " · " + yoT(gR) : ""}`, "middle");
    const xs = 124;
    let sy = T, ty = T;
    sg.forEach(([s, v, g, col, sh, est]) => {
      const h = (sh / 100) * H, t3 = g != null ? yoT(g) : "";
      band(xs + nw, ty, ty + h, x[0], sy, sy + h, col); node(xs, ty, h, col);
      lab(xs - 6, ty + 12, cut(s, 10), `${est ? "≈" : ""}${qMoney(v, usd)} · ${n(sh, 1)}%`, "end", "var(--ink)", t3, tone(g));
      low = Math.max(low, ty + h, ty + gapOf(t3));
      sy += h; ty += Math.max(h, gapOf(t3)) + 6;
    });
  } else lab(x[0] - 6, T + rev * k / 2 - 10, "매출", qMoney(rev, usd), "end", "var(--ink)", yoT(gR, ""), tone(gR));
  const noCogs = !(cogs > rev * 0.01);  // 네이버처럼 매출원가를 따로 안 나누는 회사
  const gH = (noCogs ? rev : pos(gp)) * k, cH = noCogs ? 0 : pos(cogs) * k, gY = T, cY = T + gH + 14;
  node(x[1], gY, gH, "var(--good)");
  band(x[0] + nw, T, T + gH, x[1], gY, gY + gH, "var(--good)");
  const dG = noCogs ? null : pp("gp", gp);
  lab(x[1] + nw + 6, gY + 12, "매출총이익", `${qMoney(noCogs ? rev : gp, usd)} · 마진 ${pct(noCogs ? rev : gp)}`, "start", "var(--good-ink)", dG != null ? `${ppT(dG)} YoY` : "", tone(dG));
  if (!noCogs) {
    node(x[1], cY, cH, "var(--bad)");
    band(x[0] + nw, T + gH, T + gH + cH, x[1], cY, cY + cH, "var(--bad)");
    lab(x[1] + nw + 6, cY + 12, "매출원가", `${qMoney(cogs, usd)} · 매출의 ${pct(cogs)}`, "start", "var(--bad-ink)", yoT(yo("cogs", cogs)));
    low = Math.max(low, cY + cH, cY + 46);
  }
  // 매출총이익 → 영업이익(위) + 비용들(아래)
  const outs = (q.op > 0 ? [["영업이익", q.op, "var(--good)", "var(--good-ink)", "op"]] : []).concat(items.map(([l, v, key]) => [l, v, "var(--bad)", "var(--bad-ink)", key]));
  let sy = gY, ty = T;
  const gpv = noCogs ? rev : gp;
  const tot = outs.reduce((a, [, v]) => a + v, 0), f = tot > gpv ? gpv / tot : 1;  // 영업손실이면 비용을 매출총이익 폭에 맞춰 줄여 그림
  // 영업이익 → 순이익(위) · 법인세 · 영업외·기타 (영업이익 막대 오른쪽 칸)
  let bot4 = T;
  if (net4) {
    const oth = q.op - ni - tax, n4 = [["순이익", ni, "var(--good)", "var(--good-ink)", "ni"]];
    if (tax) n4.push(["법인세", tax, "var(--bad)", "var(--bad-ink)", "tax"]);
    if (oth > q.op * 0.01) n4.push([tax ? "영업외·기타" : "세금·영업외", oth, "var(--bad)", "var(--bad-ink)", null]);
    const t4 = n4.reduce((a, [, v]) => a + v, 0), f4 = t4 > q.op ? q.op / t4 : 1;  // 작은 영업외 이익이 있으면 폭을 영업이익에 맞춤
    let s4 = T;
    n4.forEach(([l, v, col, ink, key]) => {
      const h = v * k * f * f4, g = yo(key, v);
      const t3 = key === "ni" ? [yoT(g), oth < 0 ? `영업외 이익 +${qMoney(-oth, usd)} 포함` : ""].filter(Boolean).join(" · ") : "";
      band(x[2] + nw, s4, s4 + h, x[3], bot4, bot4 + h, col); node(x[3], bot4, h, col);
      lab(x[3] + nw + 6, bot4 + 12, l, `${qMoney(v, usd)}${key === "ni" ? ` · 마진 ${pct(v)}` : key === "tax" ? "" : ` · 매출의 ${pct(v)}`}`, "start", ink, t3, tone(g));
      low = Math.max(low, bot4 + h, bot4 + gapOf(t3));
      s4 += h; bot4 += Math.max(h, gapOf(t3)) + 6;
    });
  }
  outs.forEach(([l, v, col, ink, key]) => {
    const h = v * k * f, d = pp(key, v);
    const t3 = key === "op" ? (d != null ? `${ppT(d)} YoY (1년 전 ${n((prev.op / prev.rev) * 100, 1)}%)` : "")
      : [yoT(yo(key, v)), d != null ? `(${ppT(d)})` : ""].filter(Boolean).join(" ");
    band(x[1] + nw, sy, sy + h, x[2], ty, ty + h, col); node(x[2], ty, h, col);
    const sub = `${qMoney(v, usd)} · ${key === "op" ? "마진" : "매출의"} ${pct(v)}`;
    if (key === "op" && net4) {  // 오른쪽은 순이익으로 가는 띠 자리라 글자는 막대 위에
      lab(x[2] + nw / 2, T - 40, l, sub, "middle", ink, t3, tone(d));
      sy += h; ty = Math.max(ty + h + 6, bot4 + 6);  // 아래 비용 글자가 순이익 띠와 겹치지 않게
      return;
    }
    lab(x[2] + nw + 6, ty + 12, l, sub, "start", ink, t3, key === "op" ? tone(d) : "var(--muted)");
    low = Math.max(low, ty + h, ty + gapOf(t3));
    sy += h; ty += Math.max(h, gapOf(t3)) + 6;  // 글자가 다음 칸과 겹치지 않게
  });
  const vh = low + 8;
  const loss = (q.op <= 0 ? `<div class="note" style="color:var(--bad-ink)">영업손실 ${qMoney(q.op, usd)} — 영업비용이 매출총이익보다 많아요</div>` : "")
    + (noCogs ? `<div class="note src">이 회사는 매출원가를 따로 나누지 않고 비용을 한꺼번에 영업비용으로 적어서, 매출 = 매출총이익으로 그렸어요.</div>` : "")
    + (sg?.some((s) => s[5]) ? `<div class="note src">≈ 부문 금액 = 이 분기 매출 × 보고서의 부문 비중 (회사가 분기별 부문 금액을 따로 안 줘서 나눠 본 추정)</div>` : "")
    + (q.op > 0 && ni > q.op ? `<div class="note src">순이익 ${qMoney(ni, usd)} — 영업외 이익(투자 평가이익 등)이 커서 영업이익보다 많아요 (⚠ 한 번만 있는 일일 수 있음)</div>` : "");
  const wide = sg || net4;
  const svg = `<svg viewBox="0 0 ${W} ${vh}" class="sankey${wide ? " wide" : ""}"${wide ? ` style="min-width:${Math.round((W * 6) / 7)}px"` : ""} role="img" aria-label="매출에서 순이익까지 돈의 흐름">${flows}${nodes}${labels}</svg>`;
  return (wide ? `<div class="sk-wrap">${svg}</div>` : svg) + loss;
}
// 최신 분기 실적(잠정) vs 컨센서스 — 8분기 막대, 마지막 분기는 회색(발표 전 예상) + 색(실적) 나란히
const kqFmt = (v) => (Math.abs(v) >= 10000 ? n(v / 10000, 1) + "조" : n(v, 0) + "억");  // 억원 → 1조 넘으면 '104.6조'
const kqF = (f, cur) => (cur === "USD" ? (f === "eps" ? (v) => "$" + n(v, 2) : (v) => qMoney(v, true)) : f === "eps" ? (v) => n(v, 0) + "원" : kqFmt);
function kqBars(title, qs, f, est, color, cur, opt = {}) {  // opt.tag = 제목 옆 꼬리표 HTML, opt.sub = 제목 아래 한 줄
  const F = kqF(f, cur);  // 한국: EPS 원·나머지 억원 / 미국: 달러
  const W = 320, x0 = 44, x1 = W - 6, n0 = qs.length, bw = (x1 - x0) / n0;
  const ev = est && est[f] != null ? est[f] : null, vals = qs.map((q) => q[f]).concat(ev ?? []).filter((v) => v != null);
  const hi0 = Math.max(0, ...vals), lo0 = Math.min(0, ...vals), raw = (hi0 - lo0) / 4 || 1, p = 10 ** Math.floor(Math.log10(raw));
  const step = p * (raw / p <= 1 ? 1 : raw / p <= 2 ? 2 : raw / p <= 5 ? 5 : 10);  // 눈금 간격 (1·2·5 단위)
  const hi = Math.ceil((hi0 * 1.08) / step) * step || step, lo = lo0 < 0 ? Math.floor((lo0 * 1.3) / step) * step : 0;  // 음수 막대 아래 숫자 자리
  const top = 30, bot = 150, sc = (bot - top) / (hi - lo), Y = (v) => bot - (v - lo) * sc, zero = Y(0);
  // 막대 위 숫자는 단위 없이 짧게 (단위는 제목 옆) — 휴대폰에서 옆 칸 숫자와 안 겹치게
  const big = Math.max(1, ...vals.map(Math.abs));
  const [div, unit, dg] = f === "eps" ? [1, cur === "USD" ? "$" : "원", cur === "USD" ? 2 : 0] : cur === "USD" ? [1e9, "$B", 1] : big >= 1e4 ? [1e4, "조원", 1] : [1, "억원", 0];
  const SV = (v) => n(v / div, dg);
  let g = "";
  for (let t = lo; t <= hi + step / 2; t += step) g += `<line x1="${x0}" x2="${x1}" y1="${Y(t)}" y2="${Y(t)}" stroke="var(--grid)"/><text x="${x0 - 4}" y="${Y(t) + 3}" text-anchor="end" class="qx">${F(t)}</text>`;
  g += `<line x1="${x0}" x2="${x1}" y1="${zero}" y2="${zero}" stroke="var(--axis)"/>`;
  const bar = (cx, w, v, fill) => { const y = v >= 0 ? Y(v) : zero; return `<rect x="${cx - w / 2}" y="${y}" width="${w}" height="${Math.max(1, Math.abs(Y(v) - zero))}" rx="2" fill="${v < 0 ? "var(--bad)" : fill}"/>`; };
  const lab = (cx, y, v, cls, fill) => `<text x="${cx}" y="${y}" text-anchor="middle" class="${cls}"${fill ? ` style="fill:${fill}"` : ""}>${SV(v)}</text>`;
  const ly = (v) => (v >= 0 ? Y(v) - 4 : zero + Math.abs(Y(v) - zero) + 11);
  const li = qs.map((q) => !q.est).lastIndexOf(true);  // 연간 보기: 추정 연도(E)는 회색, 마지막 실적 연도를 색으로
  qs.forEach((q, i) => {
    const cx = x0 + bw * i + bw / 2, last = i === li;
    if (qShow(n0, i)) g += `<text x="${cx}" y="166" text-anchor="middle" class="qx">${esc(q.q)}</text>`;
    if (q[f] == null) {  // 실적이 아직 없는 칸 (잠정실적엔 EPS 가 없음): 예상만 회색으로, 실적 자리는 비워 둠
      if (last && ev != null) g += bar(cx - bw * 0.21, bw * 0.38, ev, "var(--muted)") + lab(cx - bw * 0.21, ly(ev), ev, "qv", "var(--muted)");
      return;
    }
    if (q.est) { g += bar(cx, bw * 0.5, q[f], "var(--axis)") + lab(cx, ly(q[f]), q[f], "qv", "var(--muted)"); return; }
    if (last && ev != null) {  // 예상(진한 회색) vs 실적(색) 막대 나란히 — 숫자는 각 막대 바로 위 가운데, 높이가 비슷해 겹치면 큰 값 숫자를 한 줄 위로 (텔레그램 실적 알림 그림처럼, 사용자 11/6)
      const xe = cx - bw * 0.21, xa = cx + bw * 0.21, v = q[f];
      let ye = ly(ev), ya = ly(v);
      if (Math.abs(ye - ya) < 11 && (ev >= 0) === (v >= 0)) {
        if (ev >= 0) { if (v >= ev) ya = ye - 11; else ye = ya - 11; }  // 위로 쌓기
        else if (v <= ev) ya = ye + 11; else ye = ya + 11;  // 음수는 막대 아래라 더 작은 값을 한 줄 아래로
      }
      g += bar(xe, bw * 0.38, ev, "var(--muted)") + bar(xa, bw * 0.38, v, color) + lab(xe, ye, ev, "qv", "var(--muted)") + lab(xa, ya, v, "qv b", color);
    } else g += bar(cx, bw * 0.5, q[f], last ? color : "var(--grid)") + (last || n0 <= 12 ? lab(cx, ly(q[f]), q[f], last ? "qv b" : "qv", last ? (q[f] < 0 ? "var(--bad)" : color) : null) : "");  // 칸이 많으면 숫자는 마지막만 (나머지는 눌러서)
  });
  g += tipCols((i) => x0 + bw * i + bw / 2, bw, 0, 172, qs.map((q, i) => `${q.q}${q.est ? " (예상 E)" : ""}\n${title}: ${q[f] == null ? "-" : SV(q[f]) + unit}${i === li && ev != null ? `\n예상(컨센서스): ${SV(ev)}${unit}` : ""}`));
  const s = ev != null && ev > 0 && qs[li]?.[f] != null ? (qs[li][f] / ev - 1) * 100 : null;  // 마지막 실적 분기 (뒤에 예상 E 가 붙어도)
  const tag = s == null ? "" : `<span class="qtag${s < 0 ? " bad" : ""}">예상대비 ${s >= 0 ? "+" : ""}${n(s, 1)}%</span>`;
  return `<div class="qp"><div class="qt"><b>${title} <span class="src">${unit}</span></b>${tag || opt.tag || ""}</div>${opt.sub ? `<div class="src">${opt.sub}</div>` : ""}<svg viewBox="0 0 ${W} 172" role="img" aria-label="${esc(title)}">${g}</svg>
    ${ev != null || qs.some((q) => q.est) ? `<div class="src" style="text-align:right;padding:0 4px 4px"><span style="color:var(${ev != null ? "--muted" : "--axis"})">■</span> ${ev != null ? `예상(컨센서스)${qs[li]?.[f] != null || li < 0 ? ` <b>${SV(ev)}</b>` : ""}` : "추정(E)"} · <span style="color:${color}">■</span> 실적${ev != null && qs[li]?.[f] != null ? ` <b style="color:${color}">${SV(qs[li][f])}</b>` : ""}</div>` : ""}</div>`;
}
// 분기 / 연간 실적 막대 — 한국은 영업이익을 맨 앞에 (연간 = 와이즈리포트 연간 실적 + 추정 E)
const KQ_MAP = {};
function kqCharts(k, mode) {
  // 분기 보기: 최근 5분기 실적 + 다음 분기들 예상(E, 와이즈리포트) — 연간 보기처럼 8칸
  const a = mode === "y" && k.annual?.length, qs = a ? k.annual.slice(-8) : k.fwd?.length ? k.quarters.slice(-5).concat(k.fwd) : k.quarters;
  const u = a ? "연간" : "분기", est = a ? null : k.est_bar;
  // 한국·미국 모두 매출액 → 영업이익 → EPS (연간은 EPS 대신 순이익) — 자료가 있는 항목만
  // 분기도 순이익을 영업이익과 EPS 사이에 (잠정실적·컨퍼런스콜엔 순이익은 있는데 EPS 는 정기보고서 때 나옴)
  const order = [["sales", "매출액", "var(--s1)"], ["op", "영업이익", "var(--good)"], ["ni", "당기순이익", "var(--s4)"], ...(a ? [] : [["eps", "EPS", "var(--s3)"]])];
  return order.filter(([f]) => qs.some((q) => q[f] != null)).map(([f, t, c]) => kqBars(`${t} (${u})`, qs, f, est, c, k.cur)).join("");
}
function kqBox(k, code) {
  KQ_MAP[code] = k;
  return `<div class="kqbox" data-code="${esc(code)}">${k.annual?.length ? `<div class="seg kseg" style="margin-top:8px"><button data-k="q" class="on">분기</button><button data-k="y">연간</button></div>` : ""}
    <div class="qgrid" style="margin-top:8px">${kqCharts(k, "q")}</div></div>`;
}
document.addEventListener("click", (e) => {
  const b = e.target.closest(".kqbox .kseg button"); if (!b) return;
  const box = b.closest(".kqbox");
  box.querySelectorAll(".kseg button").forEach((x) => x.classList.toggle("on", x === b));
  box.querySelector(".qgrid").innerHTML = kqCharts(KQ_MAP[box.dataset.code], b.dataset.k);
});
// 📋 IR 요약 · IR 분석 (config/ir_brief.yaml → data/ir_brief.json) — 사용자 11/6: 텔레그램 실적 알림 채널의 두 칸 형식 · 숫자·그래프 아래 · 두 칸 다 닫아 두고 누르면 펼침
let IRB = {};
// 📋 숫자로 먼저 (사용자 11/6 "IR 요약·분석 미리") — 회사 IR 요약이 아직 없는 분기는 잠정실적 숫자(k = kq)로만 만든 요약을 먼저, 발표가 끝나면 ir_brief.yaml 이 바꿔 넣음 (한국만)
const vsTag = (v) => (v == null ? "" : v >= 10 ? "서프라이즈" : v >= 3 ? "상회" : v > -3 ? "부합" : v > -10 ? "하회" : "쇼크");
function irAuto(k) {
  if (!k?.rows?.length || k.cur === "USD") return null;
  const R = Object.fromEntries(k.rows.map((r) => [r.f || { 매출액: "sales", 영업이익: "op", 순이익: "ni", 당기순이익: "ni" }[r.item], r])), F = (f, v) => kqF(f, k.cur)(v), P = (v, t) => (v == null ? "" : `${t} ${v >= 0 ? "+" : ""}${n(v, 1)}%`);
  const TT = Object.fromEntries(kqTurns(k).map((t, j) => [k.rows[j].item, t]));
  const line = (r) => { if (!r || r.act == null) return null; const t = TT[r.item] || {};
    return `${r.item}: ${F(r.f, r.act)} (${[t.vs ? `예상 ${F(r.f, r.est)} → ${t.vs}` : r.est != null && r.vs_est != null ? `예상 ${F(r.f, r.est)} 대비 ${r.vs_est >= 0 ? "+" : ""}${n(r.vs_est, 1)}% ${vsTag(r.vs_est)}` : "", t.qoq ? `QoQ ${t.qoq}` : P(r.qoq, "QoQ"), t.yoy ? `YoY ${t.yoy}` : P(r.yoy, "YoY")].filter(Boolean).join(" · ")})`; };
  const qs = k.quarters || [], at = (lb) => qs.find((q) => q.q === lb), i = qs.findIndex((q) => q.q === k.latest), om = (q) => (q?.sales > 0 && q.op != null ? (q.op / q.sales) * 100 : null);
  const m = [om(qs[i]), i > 0 ? om(qs[i - 1]) : null, om(at(qAgo(k.latest)))], mm = [m[1] != null ? `직전 분기 ${n(m[1], 1)}%` : "", m[2] != null ? `1년 전 ${n(m[2], 1)}%` : ""].filter(Boolean).join(" · ");
  // 숫자 줄은 바로 위 표·🧾 큰 숫자 카드와 같아서 안 씀 (사용자 11/11 "중복 지워줘") — 영업이익률 비교만 (카드는 직전 분기만 보여 줘서 1년 전 포함)
  const sum = [...(m[0] != null && mm ? [{ h: "영업이익률", l: [`${n(m[0], 1)}% (${mm})`] }] : []),
    { h: "다음 확인 사항", l: ["회사 설명·부문별 숫자·가이던스 — 회사 IR 자료·컨퍼런스콜이 정리되면 예약 작업이 이 칸을 바꿔 넣어요"] }];
  const o = R.op, s = R.sales, ni = R.ni, ana = [{ h: "한 줄 평가", l: [[o?.vs_est != null ? `영업이익 예상 대비 ${n(o.vs_est, 1)}% ${vsTag(o.vs_est)}` : "", s?.vs_est != null ? `매출 ${n(s.vs_est, 1)}% ${vsTag(s.vs_est)}` : ""].filter(Boolean).join(" · ") || "예상(컨센서스)이 없어 비교 못 함"] }];  // ✦ 포인트는 표 바로 아래 있어서 안 씀
  if (o?.qoq != null && ni?.qoq != null && (o.qoq > 0) !== (ni.qoq > 0)) ana.push({ h: "영업이익과 순이익의 차이", l: [`직전 분기보다 영업이익 ${n(o.qoq, 1)}% · 순이익 ${n(ni.qoq, 1)}% — 방향이 달라요. 영업 밖 손익(환율·이자·지분법·평가손익 등) 영향일 수 있어 분기보고서로 확인`] });
  return { quarter: k.latest, period: `${k.latest}${k.prelim ? " 잠정" : ""} · 숫자로 먼저`, date: k.filing?.date || k.date, src: "잠정실적 숫자로 자동 요약 (네이버·DART)", u: k.filing?.url, sum, ana, auto: true };
}
// 🧾 큰 숫자 카드 (사용자 11/11: 셀트리온제약·원익IPS 텔레그램 그림처럼, 보유·관심 전 종목) — 숫자는 잠정실적 표(k, 같은 분기일 때만), 글은 IR 요약·분석의 첫 줄들 · 한국식 오름 빨강·내림 파랑
function irCards(e, k) {
  const L = (re, nn = 2) => ((e.ana || []).concat(e.sum || []).find((s) => re.test(s.h || ""))?.l || []).filter((x) => typeof x === "string" && !/^잠정 공시|없음$/.test(x)).slice(0, nn);
  const ul = (a) => (a.length ? `<ul>${a.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : "");
  let N = null;
  if (k?.rows?.length && k.latest === String(e.quarter || "").replace(/^(\d)Q(\d\d)$/, "$2.$1Q")) {
    const T = kqTurns(k), qs = k.quarters || [], at = (lb) => qs.find((q) => q.q === lb), om = (q) => (q?.sales > 0 && q.op != null ? (q.op / q.sales) * 100 : null);
    const R = {}; k.rows.forEach((r, j) => { R[r.f || { 매출액: "sales", 영업이익: "op", 순이익: "ni", 당기순이익: "ni" }[r.item]] = { ...r, t: T[j].yoy }; });
    const Y = (r) => (!r ? null : r.t ? { s: r.t, up: /흑자|축소/.test(r.t) } : r.yoy == null ? null : { s: `${r.yoy >= 0 ? "+" : ""}${n(r.yoy, 1)}%`, up: r.yoy >= 0 });
    N = { R, Y, F: (r) => (r?.act == null ? "-" : kqF(r.f, k.cur)(r.act)), m: [om(at(k.latest)), om(at(qAgo(k.latest)))] };
  }
  const one = L(/회사 설명|실적 해석/, 1)[0], head = L(/한 줄 평가/, 1)[0];
  let s = "", a = "";
  if (N) {
    const { R, Y, F, m } = N, ys = Y(R.sales), yc = (y) => (y ? `<div class="${y.up ? "irU" : "irD"}">전년 동기 대비 ${esc(y.s)}</div>` : "");
    const col = (lb, r) => `<div><div class="irc-l">${lb}</div><b class="irc-big">${F(r)}</b>${yc(Y(r))}</div>`;
    s = `<div class="irc-box"><div class="irc-l">매출액</div><div class="irc-row"><b class="irc-big">${F(R.sales)}</b>${ys ? `<span class="irc-pill${ys.up ? "" : " pdn"}">전년 동기 대비 ${esc(ys.s)}</span>` : ""}</div></div>
      <div class="irc-box irc-2">${col("영업이익", R.op)}${col("순이익", R.ni)}</div>`;
    const big = (lb, r) => { const y = Y(r); return `<div><div class="irc-l">${lb}</div><b class="${y ? (y.up ? "irU" : "irD") : ""}">${y ? esc(y.s) : "-"}</b></div>`; };
    a = `<div class="irc-box"><div class="irc-l c">전년 동기 대비</div><div class="irc-3">${big("매출액", R.sales)}${big("영업이익", R.op)}${big("순이익", R.ni)}</div>${m[0] != null ? `<div class="c" style="border-top:1px solid var(--border);padding-top:6px">영업이익률 ${m[1] != null ? `${n(m[1], 1)}% → ` : ""}<b>${n(m[0], 1)}%</b></div>` : ""}</div>`;
    if (m[0] != null || one) s += `<div class="irc-box">${m[0] != null ? `<div class="irc-row"><span class="irc-l" style="font-size:15px">영업이익률</span><b style="font-size:20px">${n(m[0], 1)}%</b></div>` : ""}${one ? `<div class="irc-one"${m[0] == null ? ' style="border:0;margin:0;padding:0"' : ""}>${esc(one)}</div>` : ""}</div>`;
  } else if (one) s = `<div class="irc-box"><div class="irc-one" style="border:0;margin:0;padding:0">${esc(one)}</div></div>`;
  const pos = L(/긍정/), neg = L(/우려/), nx = L(/다음 실적에서 볼 것/);
  a = (head ? `<div class="irc-box irc-head">${esc(head)}</div>` : "") + a + (pos.length || neg.length ? `<div class="irc-box irc-2"><div><b class="irU" style="font-size:17px">긍정</b>${ul(pos)}</div><div><b class="irD" style="font-size:17px">우려</b>${ul(neg)}</div></div>` : "") + (nx.length ? `<div class="irc-box"><div class="irc-l c">다음 실적에서 볼 것</div>${ul(nx)}</div>` : "");
  return { s: s && `<div class="irc">${s}</div>`, a: a && `<div class="irc">${a}</div>`, shown: [one, head, ...pos, ...neg, ...nx].filter(Boolean) };  // shown = 카드에 이미 보인 줄 (아래 목록에서 뺌)
}
// 📄 받아 적은 원문 (사용자 11/25 "노다지 링크 대신 내가 보낸 캡처를 텍스트로, 원문은 닫아서") — 저장소가 공개라
// 암호 파일만 올리고(tools/irnote_seal.mjs) 로그인한 사이트의 /irnote/<이름> 이 풀어 줌 · 처음 열 때만 불러옴
const rawHTML = (name, t = "📄 원문 (보내 준 캡처를 받아 적은 글)") => (name ? `<details class="fvt" data-raw="${esc(name)}"><summary class="chart-title"><b>${esc(t)}</b> <span class="src">눌러서 열기</span></summary><pre style="white-space:pre-wrap;word-break:break-word;font:inherit;font-size:14px;line-height:1.6;margin:8px 0">불러오는 중…</pre></details>` : "");
document.addEventListener("toggle", (ev) => {  // toggle 은 위로 안 올라가서 capture 로 받음
  const d = ev.target, pre = d.querySelector?.(":scope > pre");
  if (!d.open || !d.dataset?.raw || d.dataset.done || !pre) return;
  d.dataset.done = "1";
  fetch(`/irnote/${encodeURIComponent(d.dataset.raw)}`, { credentials: "same-origin", cache: "no-store" })
    .then((r) => r.text().then((t) => { pre.textContent = r.ok ? t : `⚠ ${t}`; if (!r.ok) delete d.dataset.done; }))
    .catch(() => { pre.textContent = "⚠ 원문을 못 불러왔어요 (인터넷 확인)"; delete d.dataset.done; });
}, true);
function irBriefHTML(code, name, k) {
  let e = (IRB[code] || IRB[PREF_COMMON[code]] || [])[0];  // 우선주는 보통주 실적 그대로
  const qk = (q) => String(q || "").replace(/^(\d)Q(\d\d)$/, "$2.$1Q");  // '3Q26' → '26.3Q'
  if (k && (!e || qk(e.quarter) < k.latest)) e = irAuto(k) || e;  // 이번 분기 회사 IR 요약이 아직 없으면 숫자로 먼저
  if (!e) return "";
  const cd = irCards(e, k);
  // 모든 종목 같은 순서 (사용자 11/11): 📄 원문 → 📖 핵심 요약(이야기) → IR 요약 → IR 분석 → 🎤 질의응답 → ⚖️ 반대 의견·리스크 → ⭐ 핵심 포인트 (모두 닫힘)
  // 같은 날 저녁 "너무 길어, 중복 지워줘" → ⭐ 핵심 포인트는 같은 분기 🐣 쉬운 요약(맨 위)이 있으면 안 보여 줌 (둘 다 같은 핵심 4~5개를 다시 적은 칸)
  const det = (t, inner) => `<details class="fvt"><summary class="chart-title"><b>${esc(name || code)} (${esc(code)}) ${t}</b> <span class="src">${esc(e.period || e.quarter || "")}</span></summary>${inner}</details>`;
  const tag = (s) => esc(s).replace(/\((직접 찾아본 내용[^)]*|직접 계산|전달받은 글[^)]*)\)/g, '<span class="pill">$1</span>');  // 우리가 찾은 것·전달받은 글 표시
  const li = (x) => `<li${x.startsWith("⚠") ? ' class="kid-warn"' : x.startsWith("Q.") ? ' style="font-weight:700"' : ""}>${tag(x)}</li>`;
  const seen = new Set(cd.shown);  // 위 🧾 카드에 이미 보인 줄은 목록에서 빼기 (사용자 11/11 "중복 지워줘")
  const box = (t, secs, top = "") => det(t, `${top}
    ${(secs || []).map((s) => ({ ...s, l: (s.l || []).map((x) => (typeof x === "string" ? x : Object.entries(x || {}).map(([k, v]) => `${k}: ${v}`).join(" "))).filter((x) => !seen.has(x)) })).filter((s) => s.l.length)
      .map((s) => `<div style="margin-top:6px">${s.h ? `<b>${esc(s.h)}</b>` : ""}<ul class="irl">${s.l.map(li).join("")}</ul></div>`).join("")}`);  // YAML 이 '제목: 글' 줄을 표로 읽어도 화면이 안 멈추게
  // 📄 원문: 저장소가 공개라 녹취록·자막 글은 사이트에 옮기지 않고 원문 화면 링크 (한국 = 네이버 발표 자막, 미국 = 녹취록 · 휴대폰 크롬 '번역')
  const tu = e.t_u || (EARNINGS[code] || []).find((x) => x.quarter === e.quarter)?.transcript;
  // 사용자 11/28 "원문을 다 긁어와 한국어로 번역해 달라 (미국 기업 전부)" → 녹취록은 그 매체의 저작물이고 저장소가 공개라 통째로 옮겨 싣지는 않음. 대신 한 번 눌러 전체를 한국어로 (구글 번역이 원문 화면을 그대로 번역)
  const en = tu && !/naver\.com|\.kr\//.test(tu), ko = en ? `https://translate.google.com/translate?sl=auto&tl=ko&u=${encodeURIComponent(tu)}` : "";
  const raw = tu ? det("📄 원문 스크립트", `<div class="note" style="margin-top:6px">${ko ? `🇰🇷 <a href="${esc(ko)}" target="_blank" rel="noopener"><b>전체를 한국어로 번역해서 보기</b></a> <span class="src">(발표 + 질의응답 전부 · 구글 번역)</span><br>` : ""}📜 <a href="${esc(tu)}" target="_blank" rel="noopener">발표·질의응답 전체 원문 열기${ko ? " (영어)" : ""}</a></div>
    <div class="note src">${ko ? "번역 화면이 안 열리면 원문을 열고 크롬 메뉴의 '번역'을 눌러요. " : ""}녹취록은 그 매체의 글이라 사이트에 통째로 옮겨 싣지는 않아요 (저장소가 공개) — 질문마다 정리한 것은 아래 🎤 질의응답 칸에 있어요.</div>`) : "";
  const story = e.story?.length ? det("📖 핵심 요약", e.story.map((p) => `<p class="note" style="margin:8px 0;line-height:1.6">${tag(p)}</p>`).join("")) : "";
  const src = e.u ? `<a href="${esc(e.u)}" target="_blank" rel="noopener">${esc(e.src || "회사 IR 자료")}</a>` : esc(e.src || "");
  // 📌 사용자가 보낸 IR노트 (11/17 삼양) — 제목·날짜만 보이고 내용은 닫힘, IR 칸 맨 위
  const nt = e.note?.s?.length ? box(`${e.note.t || "📌 IR노트"} (${String(e.note.d || "").slice(5).replace("-", "/")})`, e.note.s, e.note.src ? `<div class="src" style="margin-top:6px">${tag(e.note.src)}</div>` : "") : "";
  return `<div class="card irbox" style="margin-top:8px;background:var(--surface-2)">${nt}${raw}${rawHTML(e.raw, "📄 IR노트 원문 (받아 적은 글)")}${story}${box("IR 요약", e.sum, cd.s)}${box("IR 분석", e.ana, cd.a)}${e.qa?.length ? box("🎤 어닝콜 질의응답", e.qa) : ""}
    ${e.bear?.length ? box("⚖️ 반대 의견 · 리스크", e.bear) : ""}${e.pts?.length && !(EARNINGS[code] || []).find((x) => x.quarter === e.quarter)?.easy?.length ? box("⭐ 핵심 포인트", [{ l: e.pts }]) : ""}
    <div class="src" style="margin-top:6px">📋 ${esc(e.date || "")} · ${src} · ${e.auto ? "회사 설명·해석은 발표가 끝나면 예약 작업이 바꿔 넣어요" : "증감률·이익률은 발표 숫자로 계산한 값"} · 분석은 해석이고 매매 추천이 아니에요</div></div>`;
}
// ✦ 포인트 (collector/kq.py points — 텔레그램 실적 알림과 같은 규칙: 5개 분기 최대·영업이익률 / QoQ 엇갈림·동반 성장)
// 사용자 11/18 "QoQ·YoY 헷갈려, 분류해 줘" → 한 줄 = '이름|내용' (🏆 최고 기록 · 💰 영업이익률 · 📈 직전 분기보다 · 📅 1년 전 같은 분기보다), '|' 없는 옛 글은 그대로
const kqPtHTML = (k) => ((k.points || []).length ? `<div class="kqpt" style="margin-top:8px"><b>✦ 포인트</b> <span class="src">최근 5개 분기 기준</span><ul class="irl">${k.points.map((x) => { const [a, b] = x.split("|"); return `<li>${b == null ? esc(a) : `<b>${esc(a)}</b> ${esc(b)}`}</li>`; }).join("")}</ul></div>` : "");
// 실적 · 예상 · 예상 대비 · QoQ · YoY 표 (상세 화면과 첫 화면 '🧾 실적 발표' 같이 씀)
// 흑자전환·적자전환·적자축소·적자확대 — 0 이하가 끼면 % 대신 말로 (텔레그램 실적 알림처럼, 사용자 11/6 CJ CGV 순이익 YoY '흑자전환')
const turnTxt = (a, b) => (a == null || b == null || (a > 0 && b > 0) ? null : b <= 0 && a > 0 ? "흑자전환" : a <= 0 && b > 0 ? "적자전환" : a > b ? "적자축소" : a < b ? "적자확대" : "적자지속");
function kqTurns(k) {  // 줄마다 {vs, qoq, yoy} 말 (null 이면 % 로)
  const qs = k.quarters || [], i = qs.findIndex((q) => q.q === k.latest), cur = qs[i], prev = i > 0 ? qs[i - 1] : null, ago = qs.find((q) => q.q === qAgo(k.latest));
  return (k.rows || []).map((r) => { const f = r.f || { 매출액: "sales", 영업이익: "op", 순이익: "ni", 당기순이익: "ni" }[r.item];
    return { vs: r.act != null && r.est != null && (r.act > 0) !== (r.est > 0) ? (r.act > 0 ? "흑자(예상 적자)" : "적자(예상 흑자)") : null, qoq: turnTxt(cur?.[f], prev?.[f]), yoy: turnTxt(cur?.[f], ago?.[f]) }; });
}
function kqTable(k) {
  const P = (v) => (v == null ? "-" : `<span class="${v < 0 ? "neg" : ""}">${v >= 0 ? "+" : ""}${n(v, 1)}%</span>`), T = kqTurns(k);
  const C = (t, v) => (t ? `<span class="${/^적자(?!축소)/.test(t) ? "neg" : ""}">${t}</span>` : P(v));
  return `<div class="tbl-wrap"><table class="compact"><thead><tr><th style="text-align:left">${esc(k.latest)}${k.prelim ? " 잠정" : ""}</th><th>실적</th><th>예상</th><th>예상 대비</th><th>직전 분기 대비<br><span class="src">QoQ</span></th><th>1년 전 대비<br><span class="src">YoY</span></th></tr></thead><tbody>
    ${k.rows.map((r, j) => `<tr><td>${esc(r.item)}</td><td><b>${r.act == null ? "-" : kqF(r.f, k.cur)(r.act)}</b></td><td>${r.est == null ? "-" : kqF(r.f, k.cur)(r.est)}</td><td>${C(T[j].vs, r.vs_est)}</td><td>${C(T[j].qoq, r.qoq)}</td><td>${C(T[j].yoy, r.yoy)}</td></tr>`).join("")}
  </tbody></table></div>`;
}
// 주가: 기간 탭 (1개월~1년 = 일봉 종가, 3년~10년 = 상세 데이터의 주봉 종가) — 부드러운 선 + 색 채움 + 오른쪽 눈금 + 마지막 가격
const PX_TABS = [[1, "1개월"], [3, "3개월"], [6, "6개월"], [12, "1년"], [36, "3년"], [60, "5년"], [120, "10년"], [999, "MAX"]];  // MAX = 받아 둔 주봉 전부
const PX_LONG = {};  // 코드 → 주봉 종가 (밴드 계산에 쓰는 가격)
function priceBox(c, m = 6, tag = "button") {  // 종목 카드는 카드 자체가 <button> 이라 탭을 span 으로 (button 안 button 은 HTML 이 깨짐)
  if (!c.chart?.dates?.length) return "";
  // 기본 = ✏️ 내 차트와 같은 캔들 (일·주·월 · 내가 그은 선 · ⤢ 전체 화면, draw.js dwmDraw) — 예전 선 그림은 지우지 않고 닫아 둠 (사용자 11/25, 스탁이지 요약 차트 모양)
  return `<div class="dwm" data-code="${esc(c.code)}" data-tf="d"><div class="seg pseg" style="margin-top:8px">${[["d", "일"], ["w", "주"], ["m", "월"]].map(([k, l]) => `<${tag} data-m="${k}" class="${k === "d" ? "on" : ""}">${l}</${tag}>`).join("")}<${tag} data-m="fs" style="color:var(--s1);font-weight:700;margin-left:auto" title="✏️ 내 차트 전체 화면: 선 긋기">⤢ 전체 화면·선 긋기</${tag}></div><div class="dwmc"><canvas></canvas></div></div>
    <details class="pold"><summary class="chart-title" style="margin-top:8px">📈 예전 주가 선 그림 <span class="src">200일선 · 1개월~MAX · 눌러서 열기</span></summary>
    <div class="pbox" data-code="${esc(c.code)}"${tag === "span" ? ' data-btn="1"' : ""}><div class="seg pseg" style="margin-top:8px">${PX_TABS.map(([mm, l]) => `<${tag} data-m="${mm}" class="${mm === m ? "on" : ""}">${l}</${tag}>`).join("")}</div>
    <div class="pbox-in">${priceSpark(c, m, tag === "span")}</div></div></details>`;
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest(".pbox .pseg [data-m]"); if (!b) return;
  const box = b.closest(".pbox"), c = DASH.stocks.find((x) => x.code === box.dataset.code), m = +b.dataset.m, el = box.querySelector(".pbox-in");
  box.querySelectorAll(".pseg [data-m]").forEach((x) => x.classList.toggle("on", x === b));
  if (m > 12 && !PX_LONG[c.code]) {
    el.innerHTML = `<div class="empty">불러오는 중…</div>`;
    try {
      const d = await (await fetch(`data/stocks/${c.code}.json?v=${encodeURIComponent(DASH.updated_at)}`)).json();
      const bd = Object.values(d.bands || {}).sort((x, y) => (x.dates?.length || 0) - (y.dates?.length || 0)).pop();
      PX_LONG[c.code] = bd ? { dates: bd.dates, close: bd.price } : null;
    } catch (_) { PX_LONG[c.code] = null; }
  }
  el.innerHTML = priceSpark(c, m, !!box.dataset.btn) || `<div class="empty">이 기간 주가 자료가 없어요.</div>`;
});
function priceSpark(c, months = 6, inBtn = false) {
  const ch = months > 12 ? PX_LONG[c.code] : c.chart, wk = months > 12;
  if (!ch?.dates?.length) return "";
  const end = new Date(ch.dates[ch.dates.length - 1]), cut = new Date(end); cut.setMonth(cut.getMonth() - months);
  const i0 = Math.max(0, ch.dates.findIndex((d) => d >= cut.toISOString().slice(0, 10)));
  const ds = ch.dates.slice(i0), v = ch.close.slice(i0), ok = v.filter((x) => x != null);
  if (ok.length < 5) return "";
  // 200일 이동평균선: 일봉은 수집기가 계산한 값, 주봉(3년~)은 40주 평균 (≈ 200거래일)
  const maAll = wk ? ch.close.map((_, i, a) => (i >= 39 ? a.slice(i - 39, i + 1).reduce((s, x) => s + (x || 0), 0) / 40 : null)) : ch.ma200 || [];
  const ma = maAll.slice(i0), mok = ma.filter((x) => x != null);
  const W = 640, x0 = 6, x1 = 560, top = 12, bot = 168;
  const lo0 = Math.min(...ok, ...mok), hi0 = Math.max(...ok, ...mok), raw = (hi0 - lo0) / 4 || 1, p = 10 ** Math.floor(Math.log10(raw));
  const step = p * (raw / p <= 1 ? 1 : raw / p <= 2 ? 2 : raw / p <= 2.5 ? 2.5 : raw / p <= 5 ? 5 : 10);
  const lo = Math.floor(lo0 / step) * step, hi = Math.ceil(hi0 / step) * step;
  const X = (i) => x0 + ((x1 - x0) * i) / (v.length - 1), Y = (y) => bot - ((y - lo) / (hi - lo || 1)) * (bot - top);
  const pts = v.map((y, i) => [X(i), Y(y ?? ok[0])]);
  let d = `M${pts[0][0]},${pts[0][1]}`;  // 곡선 (Catmull-Rom → 베지어)
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i - 1] || pts[i], b = pts[i], c2 = pts[i + 1], e = pts[i + 2] || c2;
    d += ` C${b[0] + (c2[0] - a[0]) / 6},${b[1] + (c2[1] - a[1]) / 6} ${c2[0] - (e[0] - b[0]) / 6},${c2[1] - (e[1] - b[1]) / 6} ${c2[0]},${c2[1]}`;
  }
  const gid = `pg-${c.code}`, last = pts[pts.length - 1], cur = c.currency === "USD" ? "$" : "";
  let g = "";
  for (let t = lo; t <= hi + step / 2; t += step) g += `<line x1="${x0}" x2="${x1}" y1="${Y(t)}" y2="${Y(t)}" stroke="var(--grid)"/><text x="${x1 + 8}" y="${Y(t) + 4}" class="qx" style="font-size:11px">${cur}${n(t, t < 100 ? 1 : 0)}</text>`;
  const xl = (i, t) => `<text x="${X(i)}" y="${bot + 18}" text-anchor="middle" class="qx" style="font-size:11px">${t}</text>`;
  ds.forEach((dt, i) => {
    if (months <= 1) { if (i % 5 === 2) g += xl(i, `${+dt.slice(5, 7)}/${+dt.slice(8)}`); }  // 1개월: 주마다 날짜
    else if (wk) { if (i && dt.slice(0, 4) !== ds[i - 1].slice(0, 4)) g += xl(i, `${dt.slice(2, 4)}년`); }  // 3년 이상: 해 바뀔 때
    else if (i && dt.slice(5, 7) !== ds[i - 1].slice(5, 7)) g += xl(i, `${dt.slice(5, 7)}월`);
  });
  const lbl = (PX_TABS.find((x) => x[0] === months) || [0, `${months}개월`])[1];
  const tl = trendLines(v, wk, c, (i) => X(i), Y, x1), cid = `tl-${c.code}-${months}`;
  g += `<clipPath id="${cid}"><rect x="${x0}" y="${top}" width="${x1 - x0}" height="${bot - top}"/></clipPath><g clip-path="url(#${cid})">${tl.svg}</g>`;  // 늘린 선이 그림 밖으로 안 나가게
  if (inBtn) tl.note = tl.short || "";  // 카드 전체가 <button> 이면 접는 칸이 안 열려서 한 줄 요약만 (자세히는 종목 상세·실적 탭)
  const maPts =ma.map((y, i) => (y == null ? null : [X(i), Y(y)])), mseg = maPts.filter(Boolean);
  const maPath = mseg.length > 1 ? `<path d="${mseg.map((p, j) => `${j ? "L" : "M"}${p[0]},${p[1]}`).join(" ")}" fill="none" stroke="var(--s2)" stroke-width="2" stroke-dasharray="6 3"/>` : "";
  return `<div class="qp" style="margin-top:8px"><div class="qt"><b>주가 (${lbl}, ${wk ? "주봉" : "일봉"} 종가)</b>${wk && new Date(ds[0]) - cut > 60 * 864e5 ? `<span class="src">${esc(ds[0])} 부터 (자료 있는 기간)</span>` : ""}</div>
    ${ma200Line(c)}<svg viewBox="0 0 ${W} 192" role="img" aria-label="${esc(c.name)} 주가 ${months}개월">
    <defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--s1);stop-opacity:.35"/><stop offset="1" style="stop-color:var(--s1);stop-opacity:.03"/></linearGradient></defs>
    ${g}<path d="${d} L${last[0]},${bot} L${x0},${bot} Z" fill="url(#${gid})"/><path d="${d}" fill="none" stroke="var(--s1)" stroke-width="2.5"/>${maPath}
    <circle cx="${last[0]}" cy="${last[1]}" r="4" fill="var(--s1)"/><rect x="${x1 + 3}" y="${last[1] - 10}" width="${W - x1 - 4}" height="20" rx="4" fill="var(--s1)"/><text x="${x1 + 8}" y="${last[1] + 5}" class="qv b" style="fill:#fff;font-size:13px">${cur}${n(v[v.length - 1], cur ? 2 : 0)}${cur ? "" : "원"}</text></svg>${tl.note}</div>`;  // 지금 값은 오른쪽 눈금 자리에 꼬리표로 (선을 안 가리게)
}
// 📐 선 읽기 칸 안 캔들 차트 (사용자 11/7 "일봉·주봉·월봉 + 거래량, 지지·저항·피보나치·채널 온전히") — data/ohlc/{코드}.json (collector/ohlc.py)
// 꼭짓점 = 고가·저가 · 주봉·월봉은 로그 눈금이라 선도 로그 가격으로 계산 (그림에서 곧게 보이게)
// 이평선 (사용자 11/7): 일봉 20·60·120·200일 · 주봉 4·13·26·52주 · 월봉 5개월 — 색은 [기간, 색] (그림 아래 범례와 같음)
// 일봉 색 (사용자 11/7 다시): 20일 빨강 · 50일 보라 · 100일 주황 · 200일 검정
const TA_TF = [["d", "일봉", 250, 21, [[20, "var(--bad)"], [50, "var(--s7)"], [100, "var(--warn)"], [200, "var(--ink)"]]],
  ["w", "주봉", 156, 4.33, [[4, "var(--bad)"], [13, "var(--s4)"], [26, "var(--s3)"], [52, "var(--s7)"]]], ["m", "월봉", 150, 1, [[5, "var(--s3)"]]]], OHLC = {};
function taAnalyze(full, kind, c) {
  const [, , view, pm, mas] = TA_TF.find((x) => x[0] === kind), M = full.c.length, s0 = Math.max(0, M - view);
  const ma = Object.fromEntries(mas.map(([k]) => [k, full.c.map((_, i) => (i >= k - 1 ? full.c.slice(i - k + 1, i + 1).reduce((a, b) => a + b, 0) / k : null)).slice(s0)]));
  const ch = { ...Object.fromEntries(["t", "o", "h", "l", "c", "v"].map((k) => [k, full[k].slice(s0)])), ma, maCol: Object.fromEntries(mas) }, N = ch.c.length;
  const lg = kind !== "d", F = (v) => (lg ? Math.log(v) : v), I = (v) => (lg ? Math.exp(v) : v), last = ch.c[N - 1];
  const w = kind === "d" ? 5 : kind === "w" ? 3 : 2, tol = kind === "d" ? 0.025 : kind === "w" ? 0.04 : 0.06;
  const piv = (arr, hi) => { const o = []; for (let i = w; i < N - 1; i++) { const s = arr.slice(i - w, Math.min(N, i + w + 1)); if (arr[i] === (hi ? Math.max(...s) : Math.min(...s)) && (!o.length || i - o.at(-1) > w)) o.push(i); } return o; };
  const PH = piv(ch.h, true), PL = piv(ch.l, false), fmt = c.currency === "USD" ? (v) => `$${n(v, 2)}` : (v) => n(Math.round(v / (v >= 10000 ? 100 : 1)) * (v >= 10000 ? 100 : 1), 0);
  const pp = (v) => pct((v / last - 1) * 100, 1, true);
  const per = (s) => (lg ? (Math.exp(s * pm) - 1) * 100 : ((s * pm) / last) * 100);  // 기울기 → 한 달에 몇 %
  const iA = ch.h.indexOf(Math.max(...ch.h)), iC = ch.l.indexOf(Math.min(...ch.l)), lines = [], g = [], leg = [];
  const COL = { r: "var(--bad)", s: "var(--s1)", f: "#d6409f" }  /* 피보 = 분홍 (50일선 보라와 안 겹치게) */, SW = (col, dash) => `<span style="display:inline-block;width:16px;height:0;border-top:3px ${dash ? "dashed" : "solid"} ${col};vertical-align:middle;margin-right:4px"></span>`;
  // 채널: 하락 구조(최고점이 먼저) = 고점선(최고점 → 뒤 꼭짓점 중 다른 고점이 모두 아래인 선) + 평행선(최고점 뒤 최저점) · 상승 구조 = 저점선 + 평행선
  let ch2 = null;
  // 최고점이 저점보다 뒤여도, 최고점 뒤로 12% 넘게 빠졌으면 지금은 하락 구조 (삼양식품 9월 고점 → 11월)
  const dropA = 1 - Math.min(...ch.l.slice(iA)) / ch.h[iA], down = iA < iC || (iA < N - 2 * w && dropA >= 0.12);
  if (down) {
    const B = PH.filter((i) => i > iA + w).map((i) => [i, (F(ch.h[i]) - F(ch.h[iA])) / (i - iA)]).sort((a, b) => b[1] - a[1])[0];
    if (B) { const lo = Math.min(...ch.l.slice(iA).map((v, j) => F(v) - B[1] * j)); ch2 = { kind: "하락", s: B[1], a: iA, b: B[0], top: (i) => F(ch.h[iA]) + B[1] * (i - iA), bot: (i) => lo + B[1] * (i - iA) }; }
  } else {
    const D = PL.filter((i) => i > iC + w).map((i) => [i, (F(ch.l[i]) - F(ch.l[iC])) / (i - iC)]).sort((a, b) => a[1] - b[1])[0];
    if (D) { const hi = Math.max(...ch.h.slice(iC).map((v, j) => F(v) - D[1] * j)); ch2 = { kind: "상승", s: D[1], a: iC, b: D[0], bot: (i) => F(ch.l[iC]) + D[1] * (i - iC), top: (i) => hi + D[1] * (i - iC) }; }
  }
  const rs = (P, arr) => (P.length >= 2 ? (F(arr[P.at(-1)]) - F(arr[P.at(-2)])) / (P.at(-1) - P.at(-2)) : null), sH = rs(PH, ch.h);
  if (ch2) {
    const main = ch2.kind === "하락" ? ch2.top : ch2.bot, now = I(main(N - 1));
    g.push(`<path d="M${ch2.a},${I(ch2.top(ch2.a))}L${N - 1},${I(ch2.top(N - 1))}" data-t="${ch2.kind === "하락" ? "채널 고점선" : "채널 평행선(위)"}"/>`, `<path d="M${ch2.a},${I(ch2.bot(ch2.a))}L${N - 1},${I(ch2.bot(N - 1))}" data-t="${ch2.kind === "하락" ? "채널 평행선(아래)" : "채널 저점선"}"/>`);
    const flat = sH != null && ch2.kind === "하락" && (sH >= 0 || Math.abs(sH) < Math.abs(ch2.s) * 0.5);
    lines.push(`📐 <b>${ch2.kind} 채널</b> · ${ch2.kind === "하락" ? "고점선" : "저점선"} 기울기 한 달 ${pct(per(ch2.s), 1, true)}${sH != null ? ` · 최근 고점 두 개를 이은 기울기 ${pct(per(sH), 1, true)}${flat ? " → <b>완만해짐</b> (형님 원칙: 고점선이 완만해질수록 뚫고 오를 확률↑)" : ""}` : ""}`);
    if (ch2.kind === "하락" && last > now) { const k = ch.c.findIndex((v, i) => i > ch2.b && v > I(ch2.top(i))), vb = k >= 0 ? ch.v[k] / (ch.v.slice(Math.max(0, k - 20), k).reduce((a, b) => a + b, 0) / Math.min(20, k) || 1) : null;
      lines.push(`🔔 <b>하락 채널 고점선 위로 뚫음</b>${k >= 0 ? ` (${ch.t[k]}${vb ? `, 그날 거래량 20봉 평균의 ${n(vb, 1)}배${vb >= 2 ? " — 거래량 터진 돌파" : ""}` : ""})` : ""} · 지금 고점선 ${fmt(now)} (${pp(now)}) — 형님 원칙: 하락 채널 위를 뚫을 때 산 매매가 성공 확률이 높음`); }
    if (ch2.kind === "상승" && last < now) lines.push(`⚠ <b>상승 채널 저점선 아래로 깨짐</b> · 저점선 ${fmt(now)} (${pp(now)}) — 깨진 지지는 저항이 됨`);
    if (ch2.kind === "상승") { const hits = PL.filter((i) => i > ch2.a && Math.abs(F(ch.l[i]) - ch2.bot(i)) < tol).length; if (hits >= 3) lines.push(`⚠ 상승 채널 저점선을 <b>${hits}번</b> 맞음 — 형님 원칙: 3~4번 맞으면 다음엔 크게 깨질 확률↑`); }
  }
  // 지지·저항: 고가·저가 꼭짓점이 tol 안에서 2번 넘게 모인 가격 — 위 2개 = 저항, 아래 2개 = 지지 · 예전엔 지지(저점)였는데 지금 그 아래 = '깨진 지지 → 저항'
  const cl = [];
  [...PH.map((i) => [ch.h[i], "h", i]), ...PL.map((i) => [ch.l[i], "l", i])].sort((a, b) => a[0] - b[0]).forEach(([v, k, i]) => { const x = cl.find((q) => Math.abs(v / q.v - 1) < tol); if (x) { x.n++; x.v = (x.v * (x.n - 1) + v) / x.n; x[k]++; x.lastI = Math.max(x.lastI, i); } else cl.push({ v, n: 1, h: k === "h" ? 1 : 0, l: k === "l" ? 1 : 0, lastI: i }); });
  const far = kind === "d" ? 0.3 : kind === "w" ? 0.45 : 0.6, lv = cl.filter((q) => q.n >= 2 && Math.abs(q.v / last - 1) <= far), R =lv.filter((q) => q.v > last * 1.003).sort((a, b) => a.v - b.v).slice(0, 2), S = lv.filter((q) => q.v < last * 0.997).sort((a, b) => b.v - a.v).slice(0, 2);
  R.forEach((q) => { const brk = q.l >= 1 && q.l >= q.h; g.push(`<hr data-v="${q.v}" data-t="${brk ? "깨진 지지→저항" : "저항"} ${q.n}번 · ${fmt(q.v)}" data-c="r"/>`);
    leg.push([SW(COL.r, 1), `${brk ? "<b>깨진 지지 → 저항</b>" : "저항"} ${fmt(q.v)} (${pp(q.v)}) · <b>${q.n}번</b> 닿음${brk ? " — 형님 원칙: 실패한 매매라도 이 근처까지는 반등해 손실을 메울 수 있음" : q.n >= 3 ? " — 3번 넘게 부딪히면 뚫을 확률↑ (쌍봉·삼봉)" : ""}`]); });
  S.forEach((q) => { g.push(`<hr data-v="${q.v}" data-t="지지 ${q.n}번 · ${fmt(q.v)}" data-c="s"/>`); leg.push([SW(COL.s, 1), `지지 ${fmt(q.v)} (${pp(q.v)}) · <b>${q.n}번</b> 닿음${q.n >= 3 ? " — 지지를 3~4번 맞으면 다음엔 크게 깨질 확률↑" : ""}`]); });
  // 박스(횡보): 최근 d 60봉 · w 26봉 · m 12봉의 고가~저가 폭이 좁으면
  const K = kind === "d" ? 60 : kind === "w" ? 26 : 12, bh = Math.max(...ch.h.slice(-K)), bl = Math.min(...ch.l.slice(-K)), wide = (bh / bl - 1) * 100;
  if (wide < (kind === "d" ? 18 : kind === "w" ? 30 : 45)) { g.push(`<box data-a="${N - K}" data-hi="${bh}" data-lo="${bl}"/>`);
    const at = (last - bl) / (bh - bl || 1);
    leg.push([`<span style="display:inline-block;width:14px;height:10px;background:var(--warn);opacity:.35;vertical-align:middle;margin-right:4px"></span>`, `최근 ${K}${kind === "d" ? "일" : kind === "w" ? "주" : "개월"} <b>박스권</b> ${fmt(bl)} ~ ${fmt(bh)} (폭 ${n(wide, 0)}%) · 지금 박스의 ${n(at * 100, 0)}% 자리${at <= 0.25 ? " — <b>박스 하단</b>: 횡보장 원칙은 하단 매수 (장대 음봉이어도)" : at >= 0.75 ? " — <b>박스 상단</b>: 횡보장 원칙은 상단 매도 (거래량 터진 장대 양봉이어도)" : ""} · 횡보가 길어질수록 아래로 깰 때 더 크게 빠질 수 있음`]); }
  // 피보나치: 보이는 기간 최고점 → 그 뒤 최저점 (하락) 되돌림 38.2·50·61.8% · 아니면 최저점 → 그 뒤 최고점 (상승) 눌림
  const lowAfter = Math.min(...ch.l.slice(iA)), hiAfter = Math.max(...ch.h.slice(iC));
  if (down && lowAfter < ch.h[iA] * 0.85) { const H = ch.h[iA], L = lowAfter;
    [0.382, 0.5, 0.618].forEach((r) => g.push(`<hr data-v="${L + (H - L) * r}" data-t="피보 ${n(r * 100, 1)}%${r === 0.5 ? " · " + fmt(L + (H - L) * r) : ""}" data-c="${r === 0.5 ? "f" : "f2"}"/>`));
    leg.push([SW(COL.f, 1), `피보나치 (하락 되돌림): 고점 ${fmt(H)} (${ch.t[iA]}) → 저점 ${fmt(L)} · <b>50% = ${fmt(L + (H - L) / 2)}</b> (${pp(L + (H - L) / 2)}) · 38.2% ${fmt(L + (H - L) * 0.382)} · 61.8% ${fmt(L + (H - L) * 0.618)} — 하락장 원칙: 반등하면 1/2 자리를 먼저 봄`]); }
  else if (iC < iA && hiAfter > ch.l[iC] * 1.15) { const H = hiAfter, L = ch.l[iC];
    [0.382, 0.5, 0.618].forEach((r) => g.push(`<hr data-v="${H - (H - L) * r}" data-t="피보 눌림 ${n(r * 100, 1)}%${r === 0.5 ? " · " + fmt(H - (H - L) * r) : ""}" data-c="${r === 0.5 ? "f" : "f2"}"/>`));
    leg.push([SW(COL.f, 1), `피보나치 (상승 뒤 눌림): 저점 ${fmt(L)} → 고점 ${fmt(H)} · <b>50% 눌림 = ${fmt(H - (H - L) / 2)}</b> (${pp(H - (H - L) / 2)}) · 38.2% ${fmt(H - (H - L) * 0.382)} · 61.8% ${fmt(H - (H - L) * 0.618)}`]); }
  const run = ch.h[iA] / Math.min(...ch.l.slice(0, iA + 1));
  // 📝 11/13 메모 (전달받은 엔비디아 글): 내리면서 거래량이 터지면 손바뀜 · 그 자리가 전고점이면 받쳐 주는지 보는 자리 — 최근 3봉 중 내린 봉 거래량 ≥ 앞 20봉 평균 2배
  if (kind !== "m") for (let k = N - 1; k >= Math.max(21, N - 3); k--) {
    const vx = ch.v[k] / (ch.v.slice(k - 20, k).reduce((a, b) => a + b, 0) / 20 || 1);
    if (vx < 2 || ch.c[k] >= ch.c[k - 1]) continue;
    const ph = PH.filter((i) => i < k - 13 && Math.abs(ch.l[k] / ch.h[i] - 1) < tol).sort((a, b) => Math.abs(ch.l[k] / ch.h[a] - 1) - Math.abs(ch.l[k] / ch.h[b] - 1))[0];  // 저가에 가장 가까운 전고점
    lines.push(`📝 <b>내리면서 거래량 터짐</b> (${ch.t[k]}, 앞 20봉 평균의 ${n(vx, 1)}배) — 11/13 메모: 하락 중 거래량 폭발 = 손바뀜일 수 있음${ph != null ? ` · 저가 ${fmt(ch.l[k])} 가 <b>${ch.t[ph]} 전고점 ${fmt(ch.h[ph])}</b> 근처 (예전 저항이 받쳐 주는지 보는 자리)` : ""}`);
    break;
  }
  if (run >= 5) lines.push(`🚫 이 기간 저점에서 고점까지 약 <b>${n(run, 1)}배</b> — 형님 원칙: 짧게 5~10배 오른 종목은 1~2년 쉴 수 있어 쳐다보지 않음${["012450", "003230"].includes(c.code) ? " (단 한화에어로스페이스·삼양식품은 이 원칙에서 빼서 말씀하셨어요)" : ""}`);
  if (c.market !== "US" && c.market_cap && c.market_cap < 1e12) lines.push(`🚫 시가총액 약 ${n(c.market_cap / 1e8, 0)}억 — 형님 원칙: 1조 미만은 손대지 않음`);
  // over: 위 표식 → SVG (회색 채널 · 저항 빨강 점선 · 지지 파랑 점선 · 피보 보라 · 박스 연한 칸)
  // 숫자는 그림에 안 씀 (사용자 11/7 "숫자에 가려져서 보기 힘들어") — 그림 아래 범례(leg)에 색·값
  if (ch2) leg.unshift([SW("var(--ink-2)"), `채널 ${ch2.kind === "하락" ? "고점선" : "저점선"} 지금 ${fmt(I((ch2.kind === "하락" ? ch2.top : ch2.bot)(N - 1)))} (${pp(I((ch2.kind === "하락" ? ch2.top : ch2.bot)(N - 1)))}) · 평행선 ${fmt(I((ch2.kind === "하락" ? ch2.bot : ch2.top)(N - 1)))} (${pp(I((ch2.kind === "하락" ? ch2.bot : ch2.top)(N - 1)))})`]);
  // 선(또는 오른쪽 끝 점)을 누르면 그 선 가격이 뜸 (사용자 11/7 "지지선 얼마인지 저항선 얼마인지") — 다시 누르면 숨김
  const tap = (x1, y1, x2, y2, col, dash, v, t) => `<g class="tamk" onclick="event.stopPropagation();this.classList.toggle('on')"><line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${col}" stroke-width="1.5" stroke-opacity=".8"${dash ? ` stroke-dasharray="${dash}"` : ""}/>`
    + `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="transparent" stroke-width="14" pointer-events="stroke"/><circle cx="${x2}" cy="${y2}" r="7" fill="transparent"/><circle cx="${x2}" cy="${y2}" r="3.5" fill="${col}"/>`
    + `<text class="tamt" x="${x2 - 8}" y="${y2 - 6}" text-anchor="end" style="fill:${col}">${esc(t)} ${esc(fmt(v))} (${esc(pp(v))})</text></g>`;
  // 가장 최근 봉(당일 종가)을 잘 보이게: 굵은 몸통 + 검은 테두리 (사용자 11/7)
  const lastBar = (X, Y) => { const o = ch.o[N - 1], c2 = ch.c[N - 1], w = Math.max(5, (X(N - 1) - X(N - 2)) * 2.2), col = c2 >= o ? "var(--bad)" : "var(--s1)";
    return `<line x1="${X(N - 1)}" x2="${X(N - 1)}" y1="${Y(ch.h[N - 1])}" y2="${Y(ch.l[N - 1])}" stroke="${col}" stroke-width="1.8"/><rect x="${X(N - 1) - w / 2}" y="${Math.min(Y(o), Y(c2))}" width="${w}" height="${Math.max(2, Math.abs(Y(o) - Y(c2)))}" fill="${col}" stroke="var(--ink)" stroke-width="1.2"/>`; };
  const over = (X, Y) => lastBar(X, Y) + g.filter((s) => !s.includes('data-c="f2"')).map((s) => {
    if (s.startsWith("<path")) { const m = s.match(/M([\d.]+),([\d.e+-]+)L([\d.]+),([\d.e+-]+)/); return tap(X(+m[1]), Y(+m[2]), X(+m[3]), Y(+m[4]), "var(--ink-2)", "", +m[4], s.match(/data-t="([^"]*)"/)?.[1] || "채널"); }
    if (s.startsWith("<box")) { const a = +s.match(/data-a="(\d+)"/)[1], hi = +s.match(/data-hi="([\d.]+)"/)[1], lo = +s.match(/data-lo="([\d.]+)"/)[1]; return `<rect x="${X(a)}" y="${Y(hi)}" width="${X(N - 1) - X(a)}" height="${Y(lo) - Y(hi)}" fill="var(--warn)" fill-opacity=".08" stroke="var(--warn)" stroke-opacity=".4" stroke-dasharray="3 3"/>`; }
    const v = +s.match(/data-v="([\d.e+-]+)"/)[1], k = s.match(/data-c="(\w+)"/)[1], t = s.match(/data-t="([^"]*)"/)[1].split(" · ")[0];
    return tap(X(0), Y(v), X(N - 1), Y(v), COL[k], k === "f" ? "2 3" : "6 4", v, t);
  }).join("");
  return { ch, over, lines, fmt, leg, mas };
}
function taPanel(code, kind) {
  const d = OHLC[code], c = DASH.stocks.find((x) => x.code === code) || {};
  if (!d?.[kind]?.c?.length) return `<div class="src">이 봉 자료가 없어요</div>`;
  const a = taAnalyze(d[kind], kind, c), [, nm, view] = TA_TF.find((x) => x[0] === kind);
  const u = { d: "일", w: "주", m: "개월" }[kind];
  return `${candleSVG(a.ch, kind, a.fmt, null, a.over)}
    <div class="src" style="line-height:1.8">${a.mas.map(([k, col]) => `<span style="display:inline-block;width:16px;height:0;border-top:3px solid ${col};vertical-align:middle;margin-right:3px"></span>${k}${u}선`).join(" · ")} · 아래 막대 = 거래량</div>
    <div style="margin-top:4px;line-height:1.7">${a.leg.map(([sw, t]) => `<div>${sw} ${t}</div>`).join("")}</div>
    <div class="src">${nm} 최근 ${a.ch.c.length}봉${kind !== "d" ? " · 로그 눈금" : ""} · 👆 선이나 선 오른쪽 끝 점을 누르면 그 가격이 떠요 (다시 누르면 숨김) · 괄호 = 지금 가격 대비 · ${esc(d.at || "")}</div>
    <ul class="irl" style="margin-top:6px">${a.lines.map((x) => `<li>${x}</li>`).join("") || "<li>뚜렷한 선이 없어요</li>"}</ul>`;
}
function taTab(b) {  // 버튼 onclick (선 읽기 칸이 카드 눌림을 막느라 클릭을 위로 안 올려서)
  const box = b.closest(".tabox"); box.querySelectorAll(".taseg [data-tf]").forEach((x) => x.classList.toggle("on", x === b));
  box.querySelector(".tain").innerHTML = taPanel(box.dataset.code, b.dataset.tf);
}
document.addEventListener("toggle", async (e) => {  // 📐 선 읽기를 열 때 그 종목 캔들 자료를 받음
  const box = e.target.querySelector?.(":scope > .tabox"); if (!box || !e.target.open || box.dataset.done) return;
  box.dataset.done = 1;
  const code = box.dataset.code;
  try { OHLC[code] = OHLC[code] || await (await fetch(`data/ohlc/${code}.json?v=${encodeURIComponent(DASH.updated_at)}`)).json(); } catch (_) { OHLC[code] = null; }
  if (!OHLC[code]) { box.remove(); return; }  // 자료가 아직 없으면 아래 종가 선 읽기만
  box.hidden = false; e.target.querySelector(".tlold")?.setAttribute("hidden", "");
  box.querySelector(".tain").innerHTML = taPanel(code, "d");
}, true);
// 📐 회색 연한 선 (사용자 11/7, 차트 10년 본 형님에게 배운 것): 고점끼리·저점끼리 이은 채널 · 여러 번 닿은 지지·저항 · 고점에서 내린 폭의 50% (피보나치)
// 종가만 있어서 종가 꼭짓점으로 계산 (장중 고가·저가 아님) — 그림 아래 닫힌 칸에 읽는 법
function trendLines(v, wk, c, X, Y, x1) {
  const N = v.length, f = [];
  v.forEach((y, i) => f.push(y ?? f[i - 1] ?? v.find((z) => z != null)));
  if (N < 30) return { svg: "", note: "" };
  const w = Math.max(3, Math.round(N / 20)), pm = wk ? 4.33 : 21, last = f[N - 1];
  const piv = (hi) => { const o = []; for (let i = w; i < N - Math.max(2, Math.round(w / 2)); i++) { const s = f.slice(Math.max(0, i - w), i + w + 1); if (f[i] === (hi ? Math.max(...s) : Math.min(...s)) && (!o.length || i - o.at(-1)[0] > w)) o.push([i, f[i]]); } return o; };
  const H = piv(true), L = piv(false), ST = 'stroke="var(--muted)" stroke-opacity=".5" stroke-width="1.2"';
  let svg = "";
  const line = (P) => { if (P.length < 2) return null; const [a, b] = P.slice(-2), s = (b[1] - a[1]) / (b[0] - a[0]); return { a, s, at: (i) => b[1] + s * (i - b[0]), prev: P.length > 2 ? (P.at(-2)[1] - P.at(-3)[1]) / (P.at(-2)[0] - P.at(-3)[0]) : null }; };
  const up = line(H), dn = line(L);
  [up, dn].forEach((l) => { if (l) svg += `<line x1="${X(l.a[0])}" y1="${Y(l.at(l.a[0]))}" x2="${X(N - 1)}" y2="${Y(l.at(N - 1))}" ${ST}/>`; });
  // 지지·저항: 꼭짓점 가격이 3% 안에서 2번 넘게 모인 자리 → 지금 위 가장 가까운 = 저항, 아래 = 지지
  const pts = [...H, ...L].map((p) => p[1]).sort((a, b) => a - b), cl = [];
  pts.forEach((p) => { const k = cl.find((x) => Math.abs(p / x.v - 1) < 0.03); if (k) { k.n++; k.v = (k.v * (k.n - 1) + p) / k.n; } else cl.push({ v: p, n: 1 }); });
  const lv = cl.filter((x) => x.n >= 2), res = lv.filter((x) => x.v > last * 1.005).sort((a, b) => a.v - b.v)[0], sup = lv.filter((x) => x.v < last * 0.995).sort((a, b) => b.v - a.v)[0];
  const hl = (x) => { svg += `<line x1="${X(0)}" x2="${x1}" y1="${Y(x.v)}" y2="${Y(x.v)}" ${ST} stroke-dasharray="4 4"/>`; };  // 글자는 그림에 안 씀 (선을 가려서) — 값은 아래 📐 줄
  if (res) hl(res, `저항 ${res.n}번`);
  if (sup) hl(sup, `지지 ${sup.n}번`);
  // 피보나치: 보이는 기간 최고점 → 그 뒤 최저점, 15% 넘게 내렸으면 그 폭의 50% 자리
  const pk = f.indexOf(Math.max(...f)), after = f.slice(pk), tr = Math.min(...after), fib = pk < N - 3 && tr < f[pk] * 0.85 ? tr + (f[pk] - tr) / 2 : null;
  if (fib) hl({ v: fib }, "고점→저점 50%");
  // 읽기 (닫힌 칸)
  const mo = (s) => (s == null ? null : (s * pm / last) * 100), fx = (x) => (x >= 10000 ? n(Math.round(x / 100) * 100, 0) : n(x, x < 100 ? 2 : 0)), pp = (x) => pct((x / last - 1) * 100, 0, true);
  const kind = up && dn ? (up.s > 0 && dn.s > 0 ? "우상향 채널" : up.s < 0 && dn.s < 0 ? "우하향 채널" : up.s < 0 && dn.s > 0 ? "좁아지는 삼각형 (고점은 낮아지고 저점은 높아짐)" : "넓어지는 모양") : null;
  // 📉📈 고점·저점 방향 (사용자 11/16 SOXX 글 "저점과 고점이 낮아진다 = 하락추세, 높아진다 = 상승추세" — 차트 탭 맨 위 강조 칸과 같은 규칙)
  const dir = (P) => (P.at(-1)[1] > P.at(-2)[1] * 1.01 ? 1 : P.at(-1)[1] < P.at(-2)[1] * 0.99 ? -1 : 0);  // 1% 안은 '같음' (잔물결 빼기)
  const hd = H.length > 1 && L.length > 1 ? dir(H) + dir(L) : 0;
  const trd = hd === -2 ? "📉 고점·저점 둘 다 낮아짐 = 하락추세" : hd === 2 ? "📈 고점·저점 둘 다 높아짐 = 상승추세" : null;
  const li = [];
  if (trd) li.push(`<b>${trd}</b> · 고점 ${fx(H.at(-2)[1])} → ${fx(H.at(-1)[1])} · 저점 ${fx(L.at(-2)[1])} → ${fx(L.at(-1)[1])}${hd < 0 ? " — 저점이 높아지는지부터 확인" : ""}`);
  if (kind) li.push(`채널: <b>${kind}</b> · 고점선 기울기 한 달 ${pct(mo(up.s), 1, true)}${up.prev != null ? ` (그 전 ${pct(mo(up.prev), 1, true)}${Math.abs(up.s) < Math.abs(up.prev) * 0.6 ? " → <b>완만해짐</b>" : ""})` : ""} · 저점선 한 달 ${pct(mo(dn.s), 1, true)}`);
  if (up && last > up.at(N - 1) * 1.01) li.push(`🔔 지금 가격이 <b>고점선 위</b> (${up.s < 0 ? "내려오던 채널 위로 뚫음 — 형님 원칙: 이때 성공 확률이 높고, 고점선이 완만해질수록 더 좋음" : "오르는 채널 위로 — 가파르면 바로 조정이 올 수 있음"})`);
  if (dn && last < dn.at(N - 1) * 0.99) li.push(`⚠ 지금 가격이 <b>저점선 아래</b> (지지가 깨짐 — 깨진 지지가 위에서 저항이 됨, 반등해도 그 근처까지)`);
  if (res) li.push(`저항 ${fx(res.v)} (지금보다 ${pp(res.v)}) · ${res.n}번 닿음${res.n >= 3 ? " — 3번 넘게 부딪히면 뚫을 확률이 높다고 봄" : ""}`);
  if (sup) li.push(`지지 ${fx(sup.v)} (${pp(sup.v)}) · ${sup.n}번 닿음${sup.n >= 3 ? " — 지지를 3~4번 맞으면 다음엔 크게 깨질 수 있다고 봄" : ""}`);
  if (fib) li.push(`피보나치: 보이는 기간 고점 ${fx(f[pk])} → 저점 ${fx(tr)} 의 50% = <b>${fx(fib)}</b> (${pp(fib)}) — 하락장에선 반등해도 이 근처까지를 먼저 봄`);
  const lo2 = Math.min(...f.slice(0, pk + 1)), run = f[pk] / lo2;
  if (run >= 5) li.push(`🚫 이 기간 저점에서 고점까지 약 <b>${n(run, 1)}배</b> — 형님 원칙: 짧은 기간 5~10배 오른 종목은 1~2년 쉴 수 있어 쳐다보지 않음`);
  if (c.market !== "US" && c.market_cap && c.market_cap < 1e12) li.push(`🚫 시가총액 약 ${n(c.market_cap / 1e8, 0)}억 — 형님 원칙: 국장은 1조 미만은 손대지 않음 (거래대금·수급 때문)`);
  if (!li.length) return { svg, note: "" };
  // 보유 탭 카드(카드 전체가 버튼이라 접는 칸이 안 열림)용 한 줄
  const sh = [trd && `${trd.slice(0, 2)} ${trd.split(" = ")[1]}`, kind && `${kind.split(" (")[0]}${up?.prev != null && Math.abs(up.s) < Math.abs(up.prev) * 0.6 ? " · 고점선 완만해짐" : ""}`, up && last > up.at(N - 1) * 1.01 && "🔔 고점선 돌파", dn && last < dn.at(N - 1) * 0.99 && "⚠ 저점선 이탈",
    res && `저항 ${fx(res.v)} (${pp(res.v)}, ${res.n}번)`, sup && `지지 ${fx(sup.v)} (${pp(sup.v)}, ${sup.n}번)`, fib && `50% ${fx(fib)} (${pp(fib)})`, run >= 5 && `🚫 ${n(run, 1)}배 급등`].filter(Boolean);
  return { svg, short: `<div class="src" style="padding:2px 4px 4px">📐 ${sh.join(" · ")} <span style="opacity:.7">— 회색 선 · 자세히는 종목 상세</span></div>`, note: `<details class="fvt" onclick="event.stopPropagation()"><summary class="chart-title">📐 선 읽기 <span class="src">일봉·주봉·월봉 캔들 + 거래량 · 채널 · 지지·저항 · 피보나치 · 박스 (자동 계산 · 추천 아님)</span></summary>
    <div class="tabox" data-code="${esc(c.code)}" hidden><div class="seg taseg" style="margin-top:6px">${TA_TF.map(([k, l]) => `<button data-tf="${k}" class="${k === "d" ? "on" : ""}" onclick="taTab(this)">${l}</button>`).join("")}</div> <a class="src" href="#draw/${esc(c.code)}">✏️ 내 차트에서 직접 선 긋기 →</a><div class="tain"><div class="src">불러오는 중…</div></div></div>
    <div class="tlold"><ul class="irl">${li.map((x) => `<li>${x}</li>`).join("")}</ul></div>
    <div class="note src">원칙 전체는 📈 차트 탭 맨 위 '📚 차트 원칙'. 선은 같은 규칙으로 자동으로 그어서 사람이 긋는 선과 다를 수 있어요.</div></details>` };
}
// 📈 200일 이동평균선 상태 (미국 주식에서 특히 중요): 🟢 선 위 + 선 오름 · 🟡 하나만 · 🔴 선 아래 + 선 내림 · 🔔 최근 아래→위로 다시 올라옴
function ma200Sig(m) { return !m ? null : m.gap >= 0 && m.rising && !m.turning ? "🟢" : m.gap < 0 && (!m.rising || m.turning) ? "🔴" : "🟡"; }
const ma200Dir = (m) => (m.rising && !m.turning ? "오르는 중" : m.rising ? "꺾이는 중 (최근 5일 하락)" : "내려가는 중");
function ma200Line(c) {
  const m = c.chart?.ma200_state;
  if (!m) return "";
  return `<div class="src" style="padding:0 2px">${ma200Sig(m)} <b style="color:var(--s2)">┅ 200일선</b> 이격 <b>${pct(m.gap, 1, true)}</b> (${m.gap >= 0 ? "선 위" : "선 아래"}) · 200일선 ${ma200Dir(m)}${m.cross_up ? ` · 🔔 <b>${esc(m.cross_up.slice(5).replace("-", "/"))} 200일선 위로 다시 올라옴</b> (이격이 0보다 커진 구간 — 메모해 둘 자리)` : ""}</div>`;
}
// 첫 화면: 최근 3일 안에 실적이 나온 보유·관심 종목 (예상 vs 실적 막대) + 잠정실적 공시는 났는데 숫자 반영을 기다리는 종목
// 🇰🇷 보유 탭엔 한국 종목만, 🇺🇸 보유 탭엔 미국 종목만 (실적 발표·쉬운 요약·일정) — 한국 코드는 숫자 6자리
const mktOf = (code) => (/^\d/.test(String(code || "")) ? "KR" : "US");
function renderTop() {
  $("#estAlert").innerHTML = saAlertHTML() + estAlertHTML();
  $("#patAlert").innerHTML = patAlertHTML();
  const own = (DASH?.stocks || []).filter((c) => grp(c) === "보유" && (c.market === "US" ? "US" : "KR") === MKT);
  // 🇺🇸 보유 (사용자 11/11): 📍 지도·비교표·카드를 위로, 🚀 이익 증가율 · 빅테크 현금흐름·캐펙스는 카드 아래로
  const acc = accelHTML(own), map = dotMapHTML(own, "보유", MKT), us = MKT === "US";
  $("#bigTech").innerHTML = us ? map : acc + map;
  $("#bigTechLow").innerHTML = us ? acc + bigTechHTML() + moneyHTML() : "";
  accSecFill();
}
// 📍 보유·관심 종목 지도 (사용자 전달 그림 '28년 Fwd EPS 증가율과 PER' 모양, 2026-11-01) — 카드의 fwd_mult 만으로 계산:
// PER 로 적정가를 매기는 종목 = 다음 1년 EPS 증가율(12MF→24MF, EPS 비 = PER 비의 역수) × 12개월 선행 PER (사용자 2026-11-03, 처음엔 24개월 선행) · PBR 로 매기는 종목 = ROE(= PBR ÷ PER, 12MF) × PBR
function dotMap(o) {  // o = {id, t, pts: [{x, y, n, own}], fx, fy, xt, yt}
  const W = 340, H = 330, x0 = 30, x1 = W - 8, top = 22, bot = H - 30;
  const md = o.pts.map((p) => p.y).sort((a, b) => a - b)[o.pts.length >> 1], cap = Math.max(o.cap || 40, 2.5 * md);  // 테슬라·두산에너빌리티처럼 너무 멀면 그림 밖 (회귀선에서도 뺌) — 나머지 점이 몰려 이름이 겹치지 않게
  const inn = o.pts.filter((p) => p.y > 0 && p.y <= cap && p.x >= -30 && p.x <= 100), out = o.pts.filter((p) => !inn.includes(p));
  if (inn.length < 3) return "";
  const mx = inn.reduce((s, p) => s + p.x, 0) / inn.length, my = inn.reduce((s, p) => s + p.y, 0) / inn.length;
  const b = inn.reduce((s, p) => s + (p.x - mx) * (p.y - my), 0) / (inn.reduce((s, p) => s + (p.x - mx) ** 2, 0) || 1), fit = (x) => my + b * (x - mx);
  const xl = Math.min(0, ...inn.map((p) => p.x)), xh = Math.max(...inn.map((p) => p.x)) * 1.1 + 1, yh = Math.max(...inn.map((p) => p.y)) * 1.1;
  const X = (v) => x0 + ((v - xl) / (xh - xl)) * (x1 - x0), Y = (v) => bot - (v / yh) * (bot - top);
  let g = `<clipPath id="${o.id}c"><rect x="${x0}" y="${top}" width="${x1 - x0}" height="${bot - top}"/></clipPath>`;
  for (let i = 0; i <= 4; i++) {
    const xv = xl + (i / 4) * (xh - xl), yv = (i / 4) * yh;
    g += `<line x1="${x0}" x2="${x1}" y1="${Y(yv)}" y2="${Y(yv)}" stroke="var(--grid)"/><text x="${x0 - 3}" y="${Y(yv) + 3}" text-anchor="end" class="qx">${esc(o.fy(yv))}</text>`
      + `<text x="${X(xv)}" y="${bot + 12}" text-anchor="middle" class="qx">${esc(o.fx(xv))}</text>`;
  }
  if (xl < 0) g += `<line x1="${X(0)}" x2="${X(0)}" y1="${top}" y2="${bot}" stroke="var(--axis)"/>`;
  g += `<line x1="${X(xl)}" x2="${X(xh)}" y1="${Y(fit(xl))}" y2="${Y(fit(xh))}" stroke="var(--muted)" stroke-dasharray="4 3" clip-path="url(#${o.id}c)"/>`;
  if (o.ref) { let xe = xh; while (xe > xl && o.ref.f(xe) > 0.9 * yh) xe -= (xh - xl) / 80;  // 기준선 (ROE÷10% 같은 어림셈 선) — 이름표는 선이 그림 위쪽에 닿는 자리 옆
    const lx = X(xe), lf = lx < (x0 + x1) / 2; g += `<line x1="${X(xl)}" x2="${X(xh)}" y1="${Y(o.ref.f(xl))}" y2="${Y(o.ref.f(xh))}" stroke="var(--s2)" stroke-width="1.8" clip-path="url(#${o.id}c)"/><text x="${lf ? lx + 5 : lx - 5}" y="${Y(o.ref.f(xe)) + 10}" text-anchor="${lf ? "start" : "end"}" class="qx" style="fill:var(--s2);font-weight:700">${esc(o.ref.t)}</text>`; }
  g += `<text x="${x1}" y="${bot + 24}" text-anchor="end" class="qx">${esc(o.xt)} →</text><text x="4" y="10" class="qx">↑ ${esc(o.yt)}</text>`;
  // 이름표: 점·다른 이름표와 안 겹치는 자리(오른쪽 → 왼쪽 → 위 → 아래)를 차례로 찾음
  const boxes = inn.map((p) => [X(p.x) - 3.5, Y(p.y) - 3.5, X(p.x) + 3.5, Y(p.y) + 3.5]);
  let hits = "";
  [...inn].sort((p, q) => q.own - p.own || q.y - p.y).forEach((p) => {
    const cx = X(p.x), cy = Y(p.y), w = [...p.n].reduce((s, ch) => s + (ch.charCodeAt(0) > 255 ? 9.5 : 5.6), 0);
    const cand = [[5, 3.5, 0], [-5, 3.5, 1], [-w / 2, -6, 0], [-w / 2, 13, 0], [5, -6, 0], [5, 13, 0], [-5, -6, 1], [-5, 13, 1]];
    let pick = cand[0];
    for (const c of cand) {
      const bx = c[2] ? cx + c[0] - w : cx + c[0], box = [bx, cy + c[1] - 8.5, bx + w, cy + c[1] + 1.5];
      if (box[0] >= 0 && box[2] <= W && box[1] >= 0 && !boxes.some((q) => box[0] < q[2] && box[2] > q[0] && box[1] < q[3] && box[3] > q[1])) { pick = c; boxes.push(box); break; }
    }
    // 점을 누르면(마우스를 올리면) 숫자 상자 (사용자 11/28 "점 클릭했을 때 12개월 선행 PER·다음 1년 EPS 증가율") — 손가락으로 누르기 쉽게 보이지 않는 큰 동그라미를 맨 위에
    const f0 = fit(p.x);
    hits += `<circle class="tiphit" cx="${cx}" cy="${cy}" r="11" data-tip="${esc(`${p.n}\n${o.yt} ${n(p.y, o.yd ?? 1)}배\n${o.xt} ${p.x > 0 ? "+" : ""}${n(p.x, 1)}%${f0 > 0 ? `\n점선(평균 관계)보다 ${p.y >= f0 ? "+" : ""}${n((p.y / f0 - 1) * 100, 0)}%` : ""}`)}"/>`;
    g += `<circle cx="${cx}" cy="${cy}" r="${p.own ? 4.2 : 3.4}" fill="${p.own ? "var(--s1)" : "var(--surface)"}" stroke="${p.own ? "var(--s1)" : "var(--muted)"}" stroke-width="1.6"/>`
      + `<text x="${cx + pick[0]}" y="${cy + pick[1]}" text-anchor="${pick[2] ? "end" : "start"}" style="font-size:9.5px;fill:var(${p.own ? "--ink" : "--muted"});font-weight:${p.own ? 700 : 400}">${esc(p.n)}</text>`;
  });
  const gap = (p) => (p.y / fit(p.x) - 1) * 100, rk = inn.filter((p) => fit(p.x) > 0).sort((p, q) => gap(p) - gap(q));
  return { svg: `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.t)}">${g}${hits}</svg>`, rk, gap, out, b };
}
function dotMapHTML(list, g, mk) {  // 사용자 11/6: 탭마다 그 탭 종목만 (보유 = 그 시장 보유 · 관심 = 그 시장 관심 · 공동 = 공동자산 전체)
  const S = (list || []).filter((c) => c.fwd_mult), key = ({ 보유: "own", 관심: "watch", 공동: "joint" }[g] || "all") + (mk || "");
  const own = (c) => (g === "전체" ? +(grp(c) === "보유") : 1);  // 🌐 전체 탭: 보유 = 채운 점, 관심·공동 = 빈 점
  if (!S.length) return "";
  const kinds = (c) => (c.scen?.parts || []).map((p) => p.kind), nm = (c) => c.name.replace("디펜스앤에어로스페이스", "디펜스");
  const per = [], pbr = [];
  S.forEach((c) => {
    const P = c.fwd_mult.PER || {}, B = c.fwd_mult.PBR || {}, ys = Object.keys(P).filter((k) => /^\d\dE$/.test(k)).sort(), [a, b2, c2] = ys.slice(-3).map((k) => P[k]);
    if (kinds(c).includes("PER") && P["12MF"] > 0 && b2 > 0 && c2 > 0) {
      // 사용자 2026-11-03: 세로 = 12개월 선행 PER · 가로 = 그다음 1년 EPS 증가율 (12MF EPS → 24MF EPS = 12MF PER ÷ 24MF PER − 1)
      // 24MF = 12MF 와 같은 비율로 한 해씩 밀어서 섞음 (비율 w 는 12MF PER 에서 거꾸로 구함 → 미국 회계연도 끝도 그대로 반영)
      let w = a > 0 && a !== b2 ? (1 / P["12MF"] - 1 / b2) / (1 / a - 1 / b2) : NaN;
      if (!(w >= 0 && w <= 1)) { const d = new Date(); w = Math.max(0, (12 - d.getMonth() - d.getDate() / 31) / 12); }
      const p24 = 1 / (w / b2 + (1 - w) / c2);
      per.push({ x: (P["12MF"] / p24 - 1) * 100, y: P["12MF"], n: nm(c), own: own(c) });
    }
    if (kinds(c).includes("PBR") && B["12MF"] > 0 && P["12MF"] > 0) pbr.push({ x: (B["12MF"] / P["12MF"]) * 100, y: B["12MF"], n: nm(c), own: own(c) });
  });
  const card =(m, t, unit, kid, src, extra = "") => {
    if (!m) return "";
    const top = (arr) => arr.map((p) => `${esc(p.n)} <span class="src">${pct(m.gap(p), 0, true)}</span>`).join(" · ");
    return `<div class="qp"><div class="qt"><b>${esc(t)}</b></div>
      <div class="src" style="margin:2px 0 4px">선보다 아래 (같은 ${unit}에 비해 배수 낮음): ${top(m.rk.slice(0, 3))}<br>선보다 위 (배수 높음): ${top(m.rk.slice(-3).reverse())}</div>
      ${m.svg}<div class="src">${g === "전체" ? "● 보유 · ○ 관심·공동" : `● ${g === "공동" ? "공동자산" : g} 종목`} · 점선 = 이 종목들 평균 관계 · 이름 옆 % = 점선에서 위아래로 떨어진 정도 · 점을 누르면 숫자${m.out.length ? ` · 그림 밖: ${m.out.map((p) => `${esc(p.n)} (${n(p.x, 0)}%, ${n(p.y, 1)}배)`).join(", ")}` : ""}</div>
      <div class="kidbox" style="margin-top:6px">🐣 ${kid}${m.b < 0 ? ` <b>지금 이 종목들은 점선이 거꾸로(오른쪽 아래로) 기울어 있어요</b> — ${unit}이 높은 종목이 오히려 배수가 낮게 거래되는 중이에요.` : ""}</div>${extra}<div class="note src">${src}</div></div>`;
  };
  const m1 = per.length >= 3 && dotMap({ id: `dmper${key}`, t: "", pts: per, fx: (v) => `${n(v, 0)}%`, fy: (v) => `${n(v, 0)}배`, xt: "다음 1년 EPS 증가율", yt: "12개월 선행 PER" });
  const m2 = pbr.length >= 3 && dotMap({ id: `dmpbr${key}`, t: "", pts: pbr, cap: 3, yd: 2, fx: (v) => `${n(v, 0)}%`, fy: (v) => `${n(v, 1)}배`, xt: "ROE (12MF)", yt: "PBR (12MF)", ref: { f: (x) => x / 10, t: "적정선 PBR = ROE ÷ 10%" } });
  // 사용자 12/5 "ROE·PBR 관계에 더 들어가고 싶다 — PBR 1배면 ROE 10% 적당 · PBR 2배인데 ROE 30%면 저평가 · PBR 2배 = ROE 20%를 10년 이어 간다는 값, 21·22·25%로 오르면 저평가 — 언급·강조" → 어림셈 선 + 종목마다 적정 PBR
  const roeT = pbr.length >= 3 ? `<div style="margin-top:8px;padding:8px 10px;border:2px solid var(--s2);border-radius:10px"><b>📏 ROE로 보는 PBR 어림셈</b> <span class="src">시장에서 흔히 쓰는 말 — 정답 규칙은 아니에요</span>
    <ul class="irl" style="margin:4px 0"><li><b>PBR 1배 ↔ ROE 10% = 적당</b> — 주주가 바라는 1년 수익률이 10% 안팎이라서, <b>적정 PBR ≈ ROE ÷ 10%</b> (그림의 주황 실선)</li><li><b>PBR 2배인데 ROE 30% = 저평가</b> 쪽 — ROE로 본 적정 PBR 은 3배라서</li><li><b>PBR 2배 = "ROE 20%를 10년쯤 이어 간다"는 값</b> — 그 뒤 ROE 가 21·22·25%로 오르면 저평가, 18%로 내려가면 고평가 쪽</li>
      <li>⚠ <b>그 ROE 가 오래 이어질 때만</b> 맞는 셈이에요. 반도체처럼 호황 때 ROE 가 잠깐 높아지는 업종은 ROE 가 내려가면 적정선도 같이 내려가요.</li></ul>
    <div class="tbl-wrap"><table class="compact" style="width:100%"><thead><tr><th style="text-align:left">종목</th><th>ROE<br><span class="src">12MF</span></th><th>지금 PBR</th><th>적정 PBR<br><span class="src">ROE÷10%</span></th><th>지금 ÷ 적정</th></tr></thead><tbody>${[...pbr].sort((a, b) => a.y / (a.x / 10) - b.y / (b.x / 10)).map((p) => { const f = p.x / 10, r = p.y / f; return `<tr${r < 0.8 ? ' style="background:rgba(27,175,122,.10)"' : r > 1.25 ? ' style="background:rgba(214,59,59,.08)"' : ""}><td style="text-align:left">${esc(p.n)}</td><td>${n(p.x, 1)}%</td><td>${n(p.y, 2)}배</td><td>${n(f, 2)}배</td><td><b>${n(r * 100, 0)}%</b> <span class="src">${r < 0.8 ? "ROE에 비해 낮음" : r > 1.25 ? "ROE에 비해 높음" : "비슷"}</span></td></tr>`; }).join("")}</tbody></table></div>
    <div class="src">지금 ÷ 적정 = 100% 면 어림셈과 같은 값 · 80% 아래 초록 칸 = ROE에 비해 PBR 이 낮음 · 125% 위 빨강 칸 = 높음 · ROE ≈ 12MF PBR ÷ 12MF PER · 살펴볼 거리이지 사고팔 판단이 아니에요</div></div>` : "";
  if (!m1 && !m2) return "";
  return `<details class="card" open style="margin-bottom:12px"><summary class="chart-title"><b>📍 ${g === "공동" ? "공동자산" : g} 종목 지도</b> <span class="src">${{ KR: "🇰🇷 ", US: "🇺🇸 " }[mk] || ""}이익 증가율 대비 PER · ROE 대비 PBR · 참고용 (매수·매도 추천 아님)</span></summary>
    <div class="qgrid">${card(m1, "다음 1년 EPS 증가율 × 12개월 선행 PER", "EPS 증가율",
      "오른쪽으로 갈수록 이익이 빨리 늘 거라는 예상, 위로 갈수록 주가가 이익에 비해 비싸요. 보통은 빨리 크는 회사일수록 PER 이 높아서 점들이 점선 근처에 모여요. 점선보다 한참 아래면 '성장에 비해 덜 쳐준다', 한참 위면 '성장보다 더 쳐준다'는 뜻이에요 (예상이 틀리면 달라져요).",
      "PER 로 적정가를 매기는 종목만 · 12개월 선행 PER = 지금 주가 ÷ 앞으로 12개월 EPS (증권사 컨센서스) · EPS 증가율 = 앞으로 12개월 EPS → 그다음 12개월 EPS · PBR 로 매기는 종목(삼성전자·SK하이닉스 등)은 ROE × PBR 그림")}
    ${card(m2, "ROE × PBR (12개월 선행)", "ROE",
      "ROE 는 '내 돈(자본) 100원으로 1년에 얼마 버나', PBR 은 '자본의 몇 배에 사고파나'예요. 돈을 잘 버는(ROE 높은) 회사일수록 PBR 이 높은 게 보통이라 점선 근처에 모여요. 점선보다 아래면 버는 힘에 비해 싸게, 위면 비싸게 거래되는 쪽이에요.",
      "적정가를 BPS × PBR 로 매기는 종목 (현대차·기아처럼 PER·PBR 둘 다 쓰면 양쪽 그림에 다 나옴) · ROE ≈ 12MF PBR ÷ 12MF PER · 주황 실선 = 적정선 PBR = ROE ÷ 10%", roeT)}</div></details>`;
}
// 🚀 이익 증가율이 1년 전보다 높아지나 (사용자 2026-11-04, 하나증권: 코스피는 이익 '증가율 변화'에 민감 — 2011·2016년 순이익은 2년 연속 사상 최대였지만
//    증가율은 꺾였고, 그때 증가율이 전년보다 높아진 업종이 주도) — EPS 증가율(scen.growth: 마지막 실적 연도 + E 두 해), 없으면 영업이익(tbl.op_g, E 두 해만)
function accelOf(c) {
  const t0 = c.tbl || {};
  if (mktOf(c.code) === "KR" && (t0.op_g || []).some((x) => x != null))  // 한국은 영업이익 증가율 (사용자 11/5) — 작년 = 분기보고서 영업이익 합 (card.op_last), 올해·내년 = 컨센서스
    return { b: "영업이익", ys: (t0.years || []).slice(0, 4), v: [c.op_last ?? null, t0.op_g[0], t0.op_g[1], t0.op_g[2] ?? null] };  // 12/5 후년(28E) 칸도
  const g = c.scen?.growth, ys = g?.years || [], i = ys.findLastIndex((y) => !/E$/.test(y));
  if (i >= 0 && ys[i + 2]) {
    const e = g.eps || [];
    return { b: "EPS", ys: ys.slice(i, i + 4), v: [0, 1, 2, 3].slice(0, Math.min(4, ys.length - i)).map((k) => (e[i + k] <= 0 ? "적자" : e[i + k - 1] <= 0 ? "흑전" : g.yoy[i + k])) };
  }
  const t = c.tbl || {};
  return (t.op_g || []).some((x) => x != null) ? { b: "영업이익", ys: (t.years || []).slice(0, 4), v: [null, t.op_g[0], t.op_g[1], t.op_g[2] ?? null] } : null;
}
// 1 = 증가율 높아짐(+5%p 넘게 · 흑자 전환 · 흑전 다음 해 플러스), -1 = 낮아짐, 0 = 비슷, null = 못 셈 (하나증권 표와 같은 잣대: 흑전 → 플러스면 상승)
const accVerd = (a, b) => (b === "흑전" ? 1 : typeof b !== "number" ? null : a === "흑전" ? (b > 0 ? 1 : -1) : typeof a !== "number" ? null : b - a >= 5 ? 1 : b - a <= -5 ? -1 : 0);
const ACC_E = ["🐢", "↔", "🚀"];
const accOi = (a) => { const Y = +kstToday().slice(2, 4), i = a.ys.findIndex((y) => +String(y).replace(/\D/g, "") === Y); return i >= 1 && i + 1 < a.v.length ? i : 1; };  // 올해 칸 자리 (27년 1월부터 27E 가 올해)
const accVal = (v) => (v == null ? "-" : typeof v === "number" ? pct(v, 0, true) : v === "흑전" ? "흑자 전환" : v);
function accelHTML(list) {
  // 사용자 12/5 "한 달 뒤면 27년이 올해 · 지금부터 연도를 앞에 · 27년 1월엔 25→26, 27→28 둘 다" → 칸 이름 = '24→25' 같은 연도 · 후년(27→28E) 칸 · 올해 칸은 달력 해로 찾음 (27년 1월부터 27E 가 올해)
  //   "값이 바뀌니 최소 일주일에 한 번 갱신 · 못 하면 꼭 언급" → 이번 갱신에서 예상 이익을 못 받은 종목 이름 + 갱신 날짜 (7일 넘으면 빨강)
  const all = list.filter((c) => !/우$/.test(c.name)), rows = all.map((c) => ({ c, a: accelOf(c) })).filter((x) => x.a), miss = all.filter((c) => !accelOf(c));  // 우선주는 보통주와 같아서 뺌
  if (rows.length < 2) return "";
  const yn = (s) => +String(s).replace(/\D/g, ""), oi = accOi;
  const dif = (a) => { const i = oi(a), v = a.v; return typeof v[i] === "number" && typeof v[i + 1] === "number" ? Math.round(v[i + 1] - v[i]) : null; };
  const key = ({ a }) => dif(a) ?? (accVerd(a.v[oi(a)], a.v[oi(a) + 1]) === 1 ? 1e3 : -1e9);
  rows.sort((x, y) => key(y) - key(x));
  const ups = rows.filter((x) => accVerd(x.a.v[oi(x.a)], x.a.v[oi(x.a) + 1]) === 1), kr = list.some((c) => c.market !== "US");
  const H = (rows.find((x) => x.a.ys.length === 4 && mktOf(x.c.code) === "KR") || rows.find((x) => x.a.ys.length === 4) || rows[0]).a, hi = oi(H), NC = Math.max(...rows.map((x) => x.a.v.length));
  const hl = (k) => `${k ? H.ys[k - 1] : yn(H.ys[k]) - 1}→${H.ys[k] ?? ""}${k === hi ? "<br><span class=\"src\">올해</span>" : k === hi + 1 ? "<br><span class=\"src\">내년</span>" : k === hi - 1 ? "<br><span class=\"src\">작년</span>" : ""}`;
  const upd = DASH.updated_at || DASH.generated_at || "", age = upd ? (Date.parse(kstToday()) - Date.parse(upd.slice(0, 10))) / 864e5 : 99;
  const td = (v, w) => `<td class="${typeof v === "number" && v < 0 ? "dear" : ""}">${accVal(v)}${w == null ? "" : " " + ACC_E[w + 1]}</td>`;
  const body = rows.map(({ c, a }) => {
    const d = dif(a), i = oi(a), w = accVerd(a.v[i], a.v[i + 1]);
    return `<tr><td style="text-align:left;white-space:normal"><a href="#stock/${esc(c.code)}">${esc(c.name.replace("디펜스앤에어로스페이스", " D&A"))}</a>${a.b === "영업이익" && mktOf(c.code) !== "KR" ? "*" : ""}${a.ys.join() !== H.ys.join() ? ` <span class="src">${esc(a.ys.join("→"))}</span>` : ""}</td>`
      + Array.from({ length: NC }, (_, k) => td(a.v[k], k ? accVerd(a.v[k - 1], a.v[k]) : null)).join("") + `<td><b style="color:var(${w === 1 ? "--good" : w === -1 ? "--bad" : "--muted"})">${d == null ? (w === 1 ? "🚀" : "-") : (d > 0 ? "+" : "") + n(d || 0, 0) + "%p"}</b></td></tr>`;
  }).join("");
  return `<details class="card" open style="margin-bottom:12px" onclick="event.stopPropagation()"><summary class="chart-title"><b>🚀 이익 증가율이 1년 전보다 높아지나</b> <span class="src">${kr && list.some((c) => c.market === "US") ? "한국 = 영업이익 · 미국 = EPS" : kr ? "영업이익" : "EPS"} 증가율 · 내년(${esc(H.ys[hi + 1] || "")})이 올해(${esc(H.ys[hi] || "")})보다 많이 높아지는 순 · <span style="${age > 7 ? "color:var(--bad-ink);font-weight:700" : ""}">${esc(upd.slice(0, 10))} 갱신${age > 7 ? " — ⚠ 7일 넘게 못 바꿈" : " (매일)"}</span> · 참고용 (매수·매도 추천 아님)</span></summary>
    ${ups.length ? `<div class="note">📈 내년 증가율이 올해보다 높아지는 종목 <b>${ups.length}곳</b>: ${ups.map((x) => esc(x.c.name)).join(" · ")}</div>` : ""}
    <div class="tbl-wrap"><table class="compact" style="width:100%;margin-top:6px"><thead><tr><th style="text-align:left">종목</th>${Array.from({ length: NC }, (_, k) => `<th style="line-height:1.25">${hl(k)}</th>`).join("")}<th style="line-height:1.25">내년−올해<br><span class="src">${esc(String(H.ys[hi + 1] || ""))}−${esc(String(H.ys[hi] || ""))}</span></th></tr></thead><tbody>${body}</tbody></table></div>
    ${miss.length ? `<div class="warnbox" style="margin-top:6px">⚠ 이번 갱신(${esc(upd.slice(0, 10))})에서 예상 이익을 못 받은 종목 <b>${miss.length}곳</b>: ${miss.map((c) => esc(c.name)).join(" · ")} — 표에서 빠졌어요 (다음 갱신 때 다시 받아요)</div>` : ""}
    <div class="kidbox" style="margin-top:6px">🐣 이익이 '얼마나 많은지'보다 '늘어나는 속도가 빨라지는지'를 봐요. 2011년·2016년에 코스피 이익은 2년 연속 사상 최대였지만 늘어나는 속도는 느려졌고, 그때 시장을 이끈 건 속도가 1년 전보다 빨라진 업종이었어요 (하나증권). 🚀 = 1년 전보다 증가율이 5%p 넘게 높아짐 · 🐢 = 5%p 넘게 낮아짐 · ↔ = 비슷.</div>
    <div class="note src">${kr ? "한국 = 영업이익 증가율 (올해·내년 = 에프앤가이드 컨센서스 · 작년 = 분기보고서 영업이익 4개 분기 합) · " : ""}미국 = EPS 증가율 (야후·나스닥·Finviz 평균, 회계연도라 이름 옆에 연도) · * = EPS 증가율이 없어 영업이익 증가율 (올해·내년만) · 흑자 전환은 증가율 대신 글자로</div>
    ${kr ? `<div class="accSec"></div>` : ""}</details>`;
}
// 🏭 코스피 업종별 순이익 증가율 (keychart.yaml eps_g — 증권사 표를 숫자로 옮김) · 우리 종목이 어느 업종인지 같이
function accSecFill() {
  keyLoad().then((k) => {
    const e = k.eps_g, nm = Object.fromEntries((DASH?.stocks || []).map((c) => [c.code, c.name]));
    if (!e?.rows?.length) return;
    const html = `<details class="fvt"><summary class="chart-title" style="margin-top:8px">🏭 ${esc(e.t)} <span class="src">${esc(e.src)} · 눌러서 열기</span></summary>
      ${e.top ? `<div class="note">📌 ${esc(e.top)}</div>` : ""}
      <div class="tbl-wrap"><table class="compact" style="width:100%"><thead><tr><th style="text-align:left">업종 <span class="src">시총 비중 · 우리 종목</span></th><th>26E</th><th>27E</th><th>27E 증가율</th></tr></thead><tbody>
      ${e.rows.map(([s, w, a, b, up, cs]) => `<tr><td style="text-align:left"><b>${esc(s)}</b> <span class="src">${w == null ? "" : n(w, 1) + "%"}</span>${(cs || []).length ? `<br><span class="src">${cs.map((c) => esc(nm[c] || c)).join(" · ")}</span>` : ""}</td>`
        + `<td>${accVal(a)}</td><td>${accVal(b)}</td><td><b style="color:var(${up ? "--good" : "--bad"})">${up ? "🚀 상승" : "🐢 하락"}</b></td></tr>`).join("")}</tbody></table></div>
      ${e.note ? `<div class="note src">${esc(e.note)}</div>` : ""}</details>`;
    document.querySelectorAll(".accSec").forEach((el) => { el.innerHTML = html; });
  });
}
// 🧾 실적 탭 (예전엔 보유 탭 맨 위): 쉬운 요약 · 실적 발표(최근 3일) · 실적발표·컨콜 일정 — 🇰🇷/🇺🇸 버튼
// 사용자 11/8: 첫 화면 탭을 '🧾 실적 보유'(#earn, 공동자산 포함) · '🧾 실적 관심'(#earnw) 둘로, 탭 안에서 전체 · 🇰🇷 한국 · 🇺🇸 미국
let EARN_MKT = "ALL", EARN_GRP = "보유";
const earnOk = (code) => {  // 지금 고른 탭(보유/관심)·시장(전체/한국/미국)에 들어가는 종목인지 — 목록에 없는 코드는 두 탭 모두
  if (EARN_MKT !== "ALL" && mktOf(code) !== EARN_MKT) return false;
  const c = DASH.stocks.find((s) => s.code === code);
  if (!c) return true;
  return [grp(c), ...(c.also || [])].includes(EARN_GRP);  // 11/8: 공동자산은 '실적 공동' 탭에 따로 (여러 묶음에 든 종목은 그 탭 모두)
};
function renderEarn() {
  const h = kqNewsHTML() + irCalHTML();  // 사용자 11/5: 제일 최신 발표가 맨 위 — 쉬운 요약은 그 회사 카드 안·날짜순 목록 안으로
  const where = `${EARN_MKT === "US" ? "미국 " : EARN_MKT === "KR" ? "한국 " : ""}${EARN_GRP === "공동" ? "공동자산" : EARN_GRP}`;
  // 사용자 11/10: 탭이 많아서 🧾 실적 하나로 — 안에서 보유 · 관심 · 공동, 그 아래 전체 · 한국 · 미국
  $("#earnBody").innerHTML = `<div class="seg" style="margin-bottom:6px">${[["#earn", "보유"], ["#earnw", "관심"], ["#earnj", "공동"]].map(([hs, g]) => `<a href="${hs}" class="segl${g === EARN_GRP ? " on" : ""}">${g === "공동" ? "🤝 공동자산" : g === "관심" ? "⭐ 관심" : "💼 보유"}</a>`).join("")}</div>`
    + `<div class="seg earnmk" style="margin-bottom:8px">${[["ALL", "전체"], ["KR", "🇰🇷 한국"], ["US", "🇺🇸 미국"]].map(([k, l]) => `<button data-mk="${k}" class="${k === EARN_MKT ? "on" : ""}">${l}</button>`).join("")}</div>`
    + expBanner() + `<div id="earnJump"></div><div id="earnList">${h || `<div class="empty">이번 분기에 나온 ${where} 종목 실적이 없어요.</div>`}</div>`;
  jumpBar("#earnList", "#earnJump");
}
// ‼️ 첫 화면 맨 위 한 줄: 7일 안에 새 수출·입국 숫자가 들어온 묶음과 그 종목 (누르면 상세 '📦 수출·입국' 칸으로)
function expBanner() {
  const by = {};
  [...new Map((DASH?.stocks || []).map((s) => [s.code, s])).values()].forEach((s) => expNew(s.code).forEach((x) => (by[x.k] ||= { r: x.r, s: [] }).s.push(s)));
  const ks = Object.keys(by);
  return ks.length ? `<div class="warnbox" style="margin-bottom:8px;border-color:var(--bad);font-weight:600">‼️ 📦 새 숫자 나옴 — ${ks.map((k) => `${EXPW_K[k].t} ${by[k].r.p || `${+by[k].r.ym.slice(5)}월`} (${by[k].s.map((s) => `<a href="#stock/${esc(s.code)}" onclick="GOTO='expw'">${esc(s.name)}</a>`).join("·")})`).join(" · ")} <span class="src" style="font-weight:400">누르면 그래프 · 7일 동안 보여요 · 기간별은 <a href="#exports">📦 수출입 탭</a></span></div>` : "";
}
document.addEventListener("click", (e) => { const b = e.target.closest(".earnmk button"); if (b) { EARN_MKT = b.dataset.mk; renderEarn(); } });
const earnKid = (e) => `<div class="kidbox"><b>${e.code ? `<a href="#stock/${esc(e.code)}">${esc(DASH.stocks.find((s) => s.code === e.code)?.name || e.code)}</a> · ` : ""}${esc(e.title)}</b> <span class="src">🐣 쉬운 요약 · ${esc(e.date.slice(5).replace("-", "/"))}${e.sum ? " · 누르면 상세 요약" : ""}</span>
    <ul class="irl">${e.easy.map((x) => `<li${x.startsWith("⚠") ? ' class="kid-warn"' : ""}>${esc(x)}</li>`).join("")}</ul></div>`;
// 실적 카드 한 장 (🧾 실적 탭 · 🔔 새 소식 탭이 같이 씀) — ez = 같은 분기 🐣 쉬운 요약 (EARNINGS) · feed = 새 소식 탭: 주가 그림(📐 캔들 포함, 카드당 약 19만 자)은 빼고 실적 내용만
function earnCardHTML(c, ez, feed = false) {
  const k = c.kq_brief;
  const head = `<div style="display:flex;justify-content:space-between;gap:8px;align-items:baseline;flex-wrap:wrap"><a href="#stock/${esc(c.code)}" style="text-decoration:none" title="상세 화면으로"><b style="font-size:18px;color:var(--s1)">${esc(c.name)} (${esc(c.code)})</b></a>
    <span class="src">${esc(c.industry || "")}${c.market_cap ? ` · 시총 ${capTxt(c)}` : ""} · ${esc(c.group || "")} · <a href="#stock/${esc(c.code)}">상세 화면</a></span></div>`;
  return `<div class="card" data-jump="${esc(c.code)}" data-jname="${esc(c.name)}">${head}
    <div class="sub">${esc(k.latest)}${k.prelim ? " 잠정실적" : " 실적"}${k.filing ? ` · <a href="${esc(k.filing.url)}" target="_blank" rel="noopener">${esc(k.filing.date)} ${k.cur === "USD" ? "발표" : "공시"}</a>` : ""}</div>
    ${ez ? earnKid({ date: ez.date, title: `${ez.quarter} 실적발표`, easy: ez.easy, sum: !feed }) : ""}
    ${feed ? "" : priceBox(c)}
    ${kqTable(k)}
    ${kqPtHTML(k)}
    ${irBriefHTML(c.code, c.name, k)}
    ${moodHTML(c)}
    ${kqBox(k, c.code)}
  </div>`;
}
function kqNewsHTML() {
  // 최신 날짜 먼저 (사용자 11/5) — 실적 카드 · 쉬운 요약만 있는 회사 · 공시·전망 변화(events.yaml)를 한 목록에서 (같은 날이면 실적 카드 → 보유 → 관심 순서 그대로)
  const t0 = new Date(), q0 = `${t0.getFullYear()}-${String(Math.floor(t0.getMonth() / 3) * 3 + 1).padStart(2, "0")}-01`, d3 = new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10);
  // 사용자 11/10: 이번 분기(달력 분기 시작 뒤) 발표·요약·공시 다 보이게 (분기 첫 3일은 지난 3일도)
  const cut = d3 < q0 ? d3 : q0, nm = (c) => DASH.stocks.find((s) => s.code === c)?.name;
  const easyOf = (code) => { const l = EARNINGS[code]?.[0]; return l?.easy?.length && l.date >= cut ? l : null; };
  const kid = earnKid;
  const list = DASH.stocks.filter((c) => c.kq_brief && earnOk(c.code));
  const wait = DASH.stocks.filter((c) => !c.kq_brief && c.kq_wait && earnOk(c.code));
  const rows = list.map((c) => ({ date: c.kq_brief.date || "", html: earnCardHTML(c, easyOf(c.code)) }));
  const shown = new Set(list.map((c) => c.code));
  Object.entries(EARNINGS).forEach(([code, l]) => {  // 실적 카드는 없는데 쉬운 요약은 있는 회사
    const ez = easyOf(code);
    if (ez && !shown.has(code) && earnOk(code)) rows.push({ date: ez.date, html: `<div class="card" data-jump="${esc(code)}" data-jname="${esc(nm(code) || code)}">${kid({ date: ez.date, code, title: `${ez.quarter} 실적발표`, easy: ez.easy, sum: true })}</div>` });
  });
  (EVENTS || []).filter((e) => e.date >= cut && e.easy?.length && (e.code ? earnOk(e.code) : !e.market || EARN_MKT === "ALL" || e.market === EARN_MKT))  // 종목이 없는 이벤트(업종 전체)는 보유·관심 두 탭 모두
    .forEach((e) => rows.push({ date: e.date, html: `<div class="card"${e.code ? ` data-jump="${esc(e.code)}" data-jname="${esc(nm(e.code) || e.code)}"` : ""}>${kid(e)}</div>` }));
  if (!rows.length && !wait.length) return "";
  rows.sort((a, b) => b.date.localeCompare(a.date));
  const waitHtml = wait.length ? `<div class="note">⏳ 잠정실적 공시는 났고 숫자를 읽는 중 (다음 갱신 때 반영): ${wait.map((c) => `<a href="#stock/${esc(c.code)}">${esc(c.name)}</a> ${esc(c.kq_wait || "")}`).join(" · ")}</div>` : "";
  return `<h2>🧾 실적 발표 <span class="src">이번 분기 (${esc(cut.slice(5).replace("-", "/"))}~) · 최신 발표 먼저 · 🐣 = 쉬운 요약 · 회색 = 발표 전 예상(컨센서스), 색 = 실적</span></h2>${waitHtml}<div class="grid">${rows.map((r) => r.html).join("")}</div>`;
}
// ⚠ 회계 기준 바뀜 메모 (keychart.yaml acct) — 이익률을 1년 전·다른 회사와 맞댈 때 꼭 볼 것. full = 🧾 최신 분기 실적 안, 아니면 그림 위 한 줄
function acctHTML(code, full = true) {
  const a = KEYC?.acct?.[code];
  if (!a) return "";
  if (!full) return `<div class="note" style="color:var(--warn-ink)">⚠ ${esc(a.short || a.t)} <span class="src">— 🧾 최신 분기 실적의 '회계 기준 메모'</span></div>`;
  return `<div class="kidbox" style="background:var(--warn-bg)">⚠ <b>회계 기준 메모</b> ${esc(a.t)}<ul class="irl">${(a.lines || []).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
    ${(a.u || []).length ? `<div class="src">출처: ${a.u.map((x) => `<a href="${esc(x.u)}" target="_blank" rel="noopener">${esc(x.t)}</a>`).join(" · ")}</div>` : ""}</div>`;
}
function kqHTML(d) {
  const k = d.kq;
  if (!k) return "";
  const nx = k.next;
  return `<h3>🧾 최신 분기 실적 <span class="src">${esc(k.latest)}${k.prelim ? " 잠정" : ""} · ${k.cur === "USD" ? "야후 파이낸스 · 달러 · EPS = 야후 발표 EPS" : "네이버 증권(FnGuide) · 억원"}${k.est_date ? ` · 예상 = ${esc(k.est_date)} 저장한 컨센서스` : ""}</span></h3><div class="card">
    ${k.waiting && nx ? `<div class="warnbox">🧾 ${esc(nx.q)} 잠정실적 공시가 났어요 (${esc(k.filing.date)}). 네이버 숫자에 반영되면 예상 대비가 자동으로 계산돼요. <a href="${esc(k.filing.url)}" target="_blank" rel="noopener">공시 보기</a></div>` : ""}
    ${k.prelim && k.filing ? `<div class="note">🧾 ${esc(k.latest)} 숫자는 <a href="${esc(k.filing.url)}" target="_blank" rel="noopener">DART 잠정실적 공시(${esc(k.filing.date)})</a> 값이에요. 네이버에 확정 숫자가 들어오면 자동으로 바뀌어요 (EPS 는 그때 채워짐).</div>` : ""}
    ${k.fill ? `<div class="note">🧾 ${esc(k.latest)} ${k.fill.f.map((f) => ({ sales: "매출", op: "영업이익", ni: "순이익" })[f]).join("·")}은 회사 발표 숫자예요 (실적 정리 ${esc(k.fill.date)}${k.fill.f.includes("op") && k.cur === "USD" ? " · 회계 기준 영업이익" : ""}). ${k.cur === "USD" ? "야후 재무제표" : "네이버"}에 들어오면 자동으로 바뀌어요.</div>` : ""}
    ${kqTable(k)}
    ${kqPtHTML(k)}
    ${acctHTML(d.code)}
    ${kqBox(k, d.code)}
    <div class="tbl-wrap" style="margin-top:8px"><table class="compact"><thead><tr><th style="text-align:left">분기</th><th>매출액</th><th>영업이익</th><th>순이익</th><th>EPS</th></tr></thead><tbody>
      ${k.quarters.slice().reverse().map((q) => `<tr><td>${esc(q.q)}${q.prelim ? ' <span class="src">잠정</span>' : ""}</td>${["sales", "op", "ni", "eps"].map((f) => `<td>${q[f] == null ? "-" : kqF(f, k.cur)(q[f])}</td>`).join("")}</tr>`).join("")}
    </tbody></table></div>
    ${nx ? `<div class="note">📌 다음 ${esc(nx.q)} 컨센서스: ${[["sales", "매출"], ["op", "영업이익"], ["ni", "순이익"], ["eps", "EPS"]].filter(([f]) => nx[f] != null).map(([f, l]) => `${l} ${kqF(f, k.cur)(nx[f])}`).join(" · ")} <span class="src">(${esc(nx.date)} ${k.cur === "USD" ? "발표 예정" : "기준"}, 발표되면 이 값과 비교해요)</span></div>` : ""}
    ${k.filing ? `<div class="note src">${k.cur === "USD" ? "발표" : "공시"}: <a href="${esc(k.filing.url)}" target="_blank" rel="noopener">${esc(k.filing.date)} ${esc(k.filing.name)}</a></div>` : ""}
    ${(EARNINGS[d.card?.code] || []).length ? "" : earningsHTML(d.card?.code, true)}
    ${irBriefHTML(d.card?.code, d.card?.name, k)}
    <details class="fvt"><summary class="chart-title" style="margin-top:12px"><b>📊 10년 흐름 · 손익 구조 · 돈의 흐름</b> <span class="src">맨 위 📊 실적 그림의 긴 기간판 · 눌러서 보기</span></summary>
    ${longHTML(d)}
    ${qtrHTML(d, "q", true)}</details>
  </div>`;
}
const QTR_MAP = {};
document.addEventListener("click", (e) => {
  const b = e.target.closest(".qtrbox .qseg button"); if (!b) return;
  const box = b.closest(".qtrbox");
  box.outerHTML = qtrHTML(QTR_MAP[box.dataset.code], b.dataset.q);
});
// inKq = '🧾 최신 분기 실적' 카드 안에 붙일 때: 위 막대·🔑 핵심 지표와 겹치는 매출·영업이익·FCF 칸과 분기/연간 탭은 빼고 나머지만
function qtrHTML(d, mode = "q", inKq = false) {  // mode: q = 분기, y = 연간 (야후 연간 재무제표)
  const yr = !inKq && mode === "y" && Object.keys(d.qtrs_y || {}).length >= 2, U = yr ? "년" : "분기";
  QTR_MAP[(d.card || d).code] = d;
  const all = Object.entries((yr ? d.qtrs_y : d.qtrs) || {}).filter(([, q]) => q.rev);
  if (all.length < 2) return "";
  const usd = (d.card || d).currency === "USD";
  const getQ = (end) => (all.find(([e]) => nearDay(e, new Date(end) - 365 * 864e5)) || [])[1];  // 1년 전 같은 분기 (끝 날짜 ±40일)
  const get = (end, k) => getQ(end)?.[k] ?? null;
  const qs = all.slice(-5), labels = qs.map(([e]) => (yr ? `FY${e.slice(2, 4)}` : qLabel(e))), L = qs.length - 1;
  const rev = qs.map(([, q]) => q.rev), op = qs.map(([, q]) => q.op ?? null);
  const yoy = qs.map(([e, q]) => { const p = get(e, "rev"); return p && p > 0 ? (q.rev / p - 1) * 100 : null; });
  const opm = qs.map(([, q]) => (q.op != null ? (q.op / q.rev) * 100 : null));
  const gpv = qs.map(([, q]) => (q.gp != null && q.gp < q.rev * 0.995 ? q.gp : null)), gpm = qs.map(([, q], i) => (gpv[i] != null ? (gpv[i] / q.rev) * 100 : null));
  const fcf = qs.map(([, q]) => q.fcf ?? null), capex = qs.map(([, q]) => (q.capex != null ? Math.abs(q.capex) : null));
  // 한 줄 꼬리표: 최근 분기 변화 (몇 분기 연속인지까지)
  const streak = (a) => { let c = 0; for (let i = L; i > 0 && a[i] != null && a[i - 1] != null && a[i] > a[i - 1]; i--) c++; return c; };
  const kR = streak(yoy), kG = streak(gpm);
  const tRev = yoy[L] == null ? "" : yoy[L] < 0 ? "역성장" : kR >= 2 ? `${kR}${U} 연속 성장 가속` : kR ? "성장 가속" : yoy[L - 1] != null ? "성장 둔화" : "";
  const tOp = op[L] != null && op[L - 1] != null ? (op[L - 1] <= 0 && op[L] > 0 ? "흑자 전환" : op[L - 1] > 0 && op[L] <= 0 ? "적자 전환" : opm[L] > opm[L - 1] ? `이익률 +${n(opm[L] - opm[L - 1], 1)}%p` : `이익률 ${n(opm[L] - opm[L - 1], 1)}%p`) : "";
  const dG = gpm[L] != null && gpm[L - 1] != null ? gpm[L] - gpm[L - 1] : null;
  const tG = dG == null ? "" : kG >= 2 ? `${kG}${U} 연속 마진 가속화` : Math.abs(dG) < 0.05 ? "마진 유지" : dG > 0 ? `마진 +${n(dG, 1)}%p` : `마진 ${n(dG, 1)}%p`;
  const tF = fcf[L] != null && fcf[L - 1] != null ? (fcf[L - 1] > 0 && fcf[L] < 0 ? "현금흐름 적자 전환" : fcf[L - 1] < 0 && fcf[L] > 0 ? "현금흐름 흑자 전환" : "") : "";
  const prevC = capex.slice(0, L).filter((v) => v != null), avgC = prevC.length ? prevC.reduce((a, b) => a + b, 0) / prevC.length : null;
  const tC = capex[L] != null && avgC ? (capex[L] > avgC * 1.5 ? "CapEx 대폭 상향" : capex[L] < avgC * 0.67 ? "CapEx 줄어듦" : "") : "";
  const last = qs[L];
  // 돈의 흐름은 원가·비용이 나뉜 마지막 분기로 — 잠정실적만 있는 최신 분기(prelim)는 매출·영업이익·순이익뿐
  const full = all.filter(([, q]) => q.cogs != null || q.gp != null || q.opex != null), fq = full.at(-1) || last, part = fq[0] !== last[0];
  const fLab = yr ? `FY${fq[0].slice(2, 4)}` : qLabel(fq[0]);
  // 부문별 매출: 돈의 흐름 왼쪽은 이 분기와 같은 시점 자료가 있을 때만
  const ps = segPeriods(d.seg), col = ps.length ? segColors(ps) : null;
  const sp = ps.find(([e]) => nearDay(e, fq[0])), spa = sp && segAgo(ps, sp[0]);
  const segs = sp ? Object.keys(col).filter((s) => sp[1][s]).map((s) => [s, sp[2] ? sp[2][s] : (fq[1].rev * sp[1][s]) / 100,
    sp[2] && spa?.[2]?.[s] > 0 ? (sp[2][s] / spa[2][s] - 1) * 100 : null, col[s], sp[1][s], !sp[2]]) : null;
  const nm = (d.card || d).name || "";
  const src = `${esc(last[0])} 끝난 ${yr ? "회계연도" : "분기"} · 야후 파이낸스${last[1].prelim ? " (최신 분기는 DART 잠정실적)" : ""}${d.seg ? " · 부문: " + esc(d.seg.src || "") : ""} · ${usd ? "달러" : "원"}`;
  const head = inKq ? `<div class="chart-title" style="margin-top:14px"><b>📊 손익 구조 · ${esc(labels[L])}</b> <span class="src">${src}</span></div>`
    : `<h3>📊 ${esc(nm)} 실적 요약 (핵심지표) · ${esc(labels[L])} <span class="src">${src}</span></h3><div class="card">${Object.keys(d.qtrs_y || {}).length >= 2 ? `<div class="seg qseg" style="margin-bottom:8px"><button data-q="q" class="${yr ? "" : "on"}">분기</button><button data-q="y" class="${yr ? "on" : ""}">연간</button></div>` : ""}`;
  return `<div class="qtrbox" data-code="${esc((d.card || d).code || "")}">${head}${acctHTML((d.card || d).code, false)}
    <div class="qgrid">
      ${inKq ? "" : qPanel("매출 & 성장률 (1년 전 대비)", tRev, labels, rev, yoy.some((v) => v != null) ? yoy : null, usd, "var(--ink-2)")}
      ${inKq ? "" : qPanel("영업이익 & 영업이익률", tOp, labels, op, opm, usd, "var(--good)")}
      ${gpv.filter((v) => v != null).length >= 2 ? qPanel("매출총이익 & 매출총이익률", tG, labels, gpv, gpm, usd, "var(--s3)") : ""}
      ${yr ? qPanel("잉여현금흐름 (FCF)", tF, labels, fcf, null, usd, "var(--good)") + qPanel("설비투자 (CapEx)", tC, labels, capex, null, usd, "var(--warn)") : ""}
    </div>
    <div class="chart-title" style="margin-top:12px"><b>💸 ${esc(nm)} ${esc(fLab)} 얼마 벌어서 어디에 썼나</b> <span class="src">${segs ? "부문 → " : ""}매출 → 원가·비용 → 영업이익 → 순이익 (매출 대비 %, 1년 전 ${yr ? "" : "같은 분기 "}대비)</span></div>
    ${part ? `<div class="note src">⏳ ${esc(labels[L])} 는 잠정실적이라 매출·영업이익·순이익만 있어요 — 원가·비용 나눔은 분기보고서(분기 끝 45일 안)가 나오면 채워져서, 돈의 흐름은 ${esc(fLab)} 기준이에요.</div>` : ""}
    ${qSankey(fq[1], usd, getQ(fq[0]), segs)}
    ${costHTML(DASH.stocks.find((x) => x.code === (d.card || d).code), d)}
    ${yr ? "" : (() => {  // 직전 분기 · 1년 전 같은 분기 (나란히 비교) · 최근 4분기 합계(TTM) · 최근 연간 — 접어 두고 눌러서 보기
      const out = [], pv = full.at(-2), ago = full.find(([e]) => nearDay(e, new Date(fq[0]) - 365 * 864e5));
      if (pv) out.push([`직전 분기 (${qLabel(pv[0])})`, pv[1], getQ(pv[0])]);
      if (ago && ago !== pv) out.push([`1년 전 같은 분기 (${qLabel(ago[0])})`, ago[1], getQ(ago[0])]);
      const q4 = full.slice(-4).map(([, q]) => q);
      if (q4.length === 4 && q4.every((q) => q.rev && q.op != null)) {
        const sum = {};
        for (const key of ["rev", "cogs", "gp", "rnd", "sm", "ga", "sga", "opex", "op"]) if (q4.every((q) => q[key] != null)) sum[key] = q4.reduce((a, q) => a + q[key], 0);
        out.push([`최근 4분기 합계 (${qLabel(full.at(-4)[0])}~${fLab})`, sum]);
      }
      const py = d.pl_year;
      if (py?.rev) out.push([`최근 연간 (${py.end.slice(0, 7)} 결산)`, py]);
      return out.map(([t, q, a]) => `<details class="fvt"><summary class="chart-title">💸 ${esc(t)} <span class="src">매출 ${qMoney(q.rev, usd)} · 영업이익률 ${n((q.op / q.rev) * 100, 1)}% · 눌러서 보기</span></summary>${qSankey(q, usd, a)}</details>`).join("");
    })()}
    <div class="note src">성장률은 1년 전 ${yr ? "" : "같은 분기 "}대비 (${yr ? "야후 연간 재무제표 최근 4년" : "분기 자료가 쌓이면 빈 칸이 채워져요"}) · 한국 종목은 야후 반영이 실적 발표보다 늦을 수 있어요</div>
  ${inKq ? "" : "</div>"}</div>`;
}
// 📈 긴 기간 선(·막대) 그래프 — 휴대폰 한 화면에 10년 치 (안아줘 투자이야기 블로그 그림처럼 왼쪽·오른쪽 두 눈금)
// o = {t, why, tag, labels, s: [{n, v, col, right, bar}], fl, fr (눈금 글자), zero (0 을 눈금에 넣기), tick (i → x 아래 글자)}
function lineChart(o) {
  const Lb = o.labels, N = Lb.length, S = o.s.map((s) => ({ ...s, v: s.v.map((v) => (Number.isFinite(v) ? v : null)) })).filter((s) => s.v.some((v) => v != null));  // 빈 칸·NaN 은 끊어 그림
  if (N < 3 || !S.length) return "";
  const hasR = S.some((s) => s.right), W = 340, x0 = 40, x1 = W - (hasR ? 40 : 10), top = 26, bot = 128;  // 위 26 = 끝 숫자 자리
  const X = (i) => x0 + ((x1 - x0) * (i + 0.5)) / N, bars = S.filter((s) => s.bar), bw = Math.max(1.2, Math.min(9, ((x1 - x0) / N) * 0.75 / (bars.length || 1)));
  const rng = (side) => {
    const ss = S.filter((s) => !!s.right === side), vs = ss.flatMap((s) => s.v).filter((v) => v != null);
    if (!vs.length) return null;
    let lo = Math.min(...vs), hi = Math.max(...vs);
    if (o.zero || ss.some((s) => s.bar)) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
    if (o.nice && !side && hi > lo) {  // 딱 떨어지는 눈금 (-50조 · 0 · 50조 · 100조): 칸 크기 = 1·2·2.5·5·10 × 10ⁿ 가운데 3칸 안에 드는 가장 작은 것
      const st = [1, 2, 2.5, 5, 10].map((k) => k * 10 ** Math.floor(Math.log10((hi - lo) / 3))).find((x) => (hi - lo) / x <= 3);
      return [Math.floor(lo / st) * st, Math.ceil(hi / st) * st, st];
    }
    const pad = (hi - lo) * 0.08 || Math.abs(hi) * 0.1 || 1;
    return [lo < 0 || !(o.zero || ss.some((s) => s.bar)) ? lo - pad : lo, hi + pad];
  };
  const R = { false: rng(false), true: rng(true) }, Y = (side, v) => { const [lo, hi] = R[side] || R[!side]; return bot - ((v - lo) / (hi - lo)) * (bot - top); };
  const fl = o.fl || ((v) => n(v, 0)), fr = o.fr || fl;
  let g = "";
  const st = R.false?.[2], span = R.false ? R.false[1] - R.false[0] : 0;
  (st ? Array.from({ length: Math.round(span / st) + 1 }, (_, j) => (j * st) / span) : [0, 0.5, 1]).forEach((t, j) => {  // 눈금 3줄 (아래·가운데·위) · nice 면 칸마다
    const y = bot - t * (bot - top);
    g += `<line x1="${x0}" x2="${x1}" y1="${y}" y2="${y}" stroke="var(--grid)"/>`;
    if (R.false) g += `<text x="${x0 - 3}" y="${y + 3}" text-anchor="end" class="qx">${esc(fl(st ? R.false[0] + j * st : R.false[0] + t * span))}</text>`;
    if (hasR && R.true) g += `<text x="${x1 + 3}" y="${y + 3}" class="qx">${esc(fr(R.true[0] + t * (R.true[1] - R.true[0])))}</text>`;
  });
  [false, true].forEach((side) => { const r = R[side]; if (r && r[0] < 0 && r[1] > 0 && (!side || !R.false || R.false[0] >= 0)) g += `<line x1="${x0}" x2="${x1}" y1="${Y(side, 0)}" y2="${Y(side, 0)}" stroke="var(--axis)"/>`; });
  const tick = o.tick || ((i) => shortQ(i, Lb));
  Lb.forEach((_, i) => { const t = tick(i); if (t) g += `<text x="${X(i)}" y="${bot + 13}" text-anchor="middle" class="qx">${esc(t)}</text>`; });
  bars.forEach((s, j) => s.v.forEach((v, i) => {
    if (v == null) return;
    const side = !!s.right, y0 = Y(side, 0), y = Y(side, v), x = X(i) - (bw * bars.length) / 2 + j * bw;
    g += `<rect x="${x}" y="${Math.min(y, y0)}" width="${bw * 0.9}" height="${Math.max(0.8, Math.abs(y0 - y))}" fill="${s.col}" opacity="${v < 0 ? 0.55 : 0.85}"/>`;
  }));
  S.filter((s) => !s.bar).forEach((s) => {
    const side = !!s.right;
    let d = "", pen = false;
    s.v.forEach((v, i) => { if (v == null) { pen = false; return; } d += `${pen ? "L" : "M"}${X(i).toFixed(1)},${Y(side, v).toFixed(1)}`; pen = true; });
    g += `<path d="${d}" fill="none" stroke="${s.col}" stroke-width="${s.dash ? 1.2 : N > 30 ? 1.8 : 2.4}"${s.dash ? ' stroke-dasharray="4 3"' : ""} stroke-linejoin="round"/>`;
    if (N <= 24) s.v.forEach((v, i) => { if (v != null) g += `<circle cx="${X(i)}" cy="${Y(side, v)}" r="2" fill="${s.col}"/>`; });
    const li = s.v.map((v, i) => (v != null ? i : -1)).filter((i) => i >= 0).pop();
    if (li != null && !s.dash) g += `<circle cx="${X(li)}" cy="${Y(side, s.v[li])}" r="3.2" fill="var(--surface)" stroke="${s.col}" stroke-width="2"/>`;
  });
  S.forEach((s) => { const li = s.v.map((v, i) => (v != null ? i : -1)).filter((i) => i >= 0).pop(); s.last = li == null ? null : [(s.right ? fr : fl)(s.v[li]), li]; });
  // 끝 숫자: 그림 안 마지막 점 옆에 — 숫자 칸 너비 안에서 모든 선보다 위(lab: "above", 기본) 또는 아래(lab: "below")로 비켜서 선을 안 가리게
  const lp = S.filter((s) => !s.bar).flatMap((s) => s.v.map((v, i) => (v == null ? null : [X(i), Y(!!s.right, v)])).filter(Boolean));
  const placed = [];
  S.filter((s) => !s.bar && s.last && !s.nolab).sort((a, b) => (b.lab === "below") - (a.lab === "below")).forEach((s) => {  // nolab = 중간에 끝나는 선(고점 대비 -10% 구간)은 그림 안 숫자 없이  // 아래 숫자 먼저 → 위 숫자가 그 위로 (매출 위 · 영업이익 아래 순서 유지)
    const t = s.last[0], xr = X(s.last[1]) + 4, w = String(t).length * 7 + 4, ys = lp.filter(([x]) => x >= xr - w - 8 && x <= xr + 8).map(([, y]) => y);
    const up = Math.min(...ys) - 6, dn = Math.max(...ys) + 14;
    let y = s.lab === "below" ? (dn <= bot + 2 ? dn : up) : up >= 12 ? up : dn;
    const below = y === dn;
    for (const p of placed) if (Math.abs(p - y) < 13) y = below ? p + 13 : p - 13;  // 끝 숫자끼리 겹치면 선에서 먼 쪽으로 벌림
    placed.push(y);
    g += `<text x="${xr}" y="${y}" text-anchor="end" class="qv b" style="fill:${s.col};font-size:12px">${esc(t)}</text>`;
  });
  g += tipCols(X, (x1 - x0) / N, 0, 146, Lb.map((l, i) => [l, ...S.map((s) => (s.v[i] == null ? null : `${s.n}: ${(s.right ? fr : fl)(s.v[i])}`))].filter(Boolean).join("\n")));
  const lastQ = (i) => (i === N - 1 ? "" : ` <span style="opacity:.7">(${esc(/^\d\d\.\dQ$/.test(Lb[i]) ? `${Lb[i][3]}Q${Lb[i].slice(0, 2)}` : Lb[i])})</span>`);  // 다른 선보다 일찍 끝나면 그 분기
  const leg = `<div class="src" style="padding:0 4px 4px">${S.map((s) => `<span style="color:${s.col}">${s.bar ? "■" : "●"}</span> ${esc(s.n)}${hasR ? (s.right ? " (오른쪽)" : " (왼쪽)") : ""}${s.last ? ` <b style="color:${s.col};font-size:13px">${esc(s.last[0])}</b>${lastQ(s.last[1])}` : ""}`).join(" · ")}</div>`;
  return `<div class="qp"><div class="qt"><b>${esc(o.t)}</b>${o.tag || ""}</div>${o.why ? `<div class="src">${esc(o.why)}</div>` : ""}<svg viewBox="0 0 ${W} 146" role="img" aria-label="${esc(o.t)}">${g}</svg>${leg}${o.kid ? `<div class="kidbox" style="margin:4px;font-size:13px">🐣 ${esc(o.kid)}</div>` : ""}</div>`;
}
const qAgo = (k) => `${String(+k.slice(0, 2) - 1).padStart(2, "0")}${k.slice(2)}`;  // '26.3Q' → '25.3Q'
const usdB = (v) => (v == null ? "-" : `${v < 0 ? "-" : ""}$${n(Math.abs(v), Math.abs(v) >= 100 ? 0 : 1)}B`), fPct = (v) => `${n(v, 0)}%`;
// {라벨: {rev, op, gp}} → 같은 길이 배열들 (usd = 백만 달러 → 십억 달러)
function longSeries(q, ks, usd) {
  const M = (v) => (v == null ? null : usd ? v / 1e3 : v), r = (k) => q[k] || {};
  return { rev: ks.map((k) => M(r(k).rev)), op: ks.map((k) => M(r(k).op)),
    yoy: ks.map((k) => (r(qAgo(k)).rev > 0 && r(k).rev != null ? (r(k).rev / r(qAgo(k)).rev - 1) * 100 : null)),
    opm: ks.map((k) => (r(k).op != null && r(k).rev ? (r(k).op / r(k).rev) * 100 : null)),
    gpm: ks.map((k) => (r(k).gp != null && r(k).rev && r(k).gp < r(k).rev * 0.995 ? (r(k).gp / r(k).rev) * 100 : null)) };
}
const LONG_TABS = [[12, "3년"], [20, "5년"], [40, "10년"], [999, "MAX"]], LONG_MAP = {};
// 📈 10년 실적 추이 (종목 상세): 매출·영업이익 두 눈금 선 · 매출 성장률 · 영업이익률 · 매출총이익률 (+ 삼성전자는 DS 부문만 따로)
function longHTML(d, span = 40) {
  const c = d.card || d, q = d.longq;
  const all = Object.keys(q || {}).sort();
  if (all.length < 6) return "";
  LONG_MAP[c.code] = d;
  const usd = c.currency === "USD", ks = all.slice(-span), s = longSeries(q, ks, usd), fm = usd ? usdB : kqFmt;
  const ch = [
    lineChart({ t: "매출 · 영업이익", labels: ks, s: [{ n: "매출", v: s.rev, col: "var(--s1)" }, { n: "영업이익", v: s.op, col: "var(--warn)", right: true, lab: "below" }], fl: fm, fr: fm, zero: true }),
    stackChart("🧱 제품군별 매출", d.segq?.prod, span, usd, q, d.segq?.src_prod), segPanelHTML(d, usd), callBriefHTML(c.code),  // 🌍 지역별 매출은 ⭐ 성장률 한눈에로 옮김 (11/18)
    lineChart({ t: "매출 성장률 (YoY)", labels: ks, s: [{ n: "YoY", v: s.yoy, col: "var(--s1)", bar: true }], fl: fPct }),
    lineChart({ t: "영업이익률 (OPM)", labels: ks, s: [{ n: "OPM", v: s.opm, col: "var(--good)" }], fl: fPct }),
    s.gpm.filter((v) => v != null).length >= 4 ? lineChart({ t: "매출총이익률 (GPM)", labels: ks, s: [{ n: "GPM", v: s.gpm, col: "var(--s3)" }], fl: fPct }) : "",
  ];
  const sg = d.longq_seg;  // 삼성전자 DS(반도체) 부문
  if (sg?.q) {
    const sk = Object.keys(sg.q).sort().slice(-span), ss = longSeries(sg.q, sk, false);
    ch.push(lineChart({ t: `${sg.name} 매출 · 영업이익`, labels: sk, s: [{ n: "매출", v: ss.rev, col: "var(--s1)" }, { n: "영업이익", v: ss.op, col: "var(--warn)", right: true, lab: "below" }], fl: kqFmt, fr: kqFmt, zero: true }),
      lineChart({ t: `${sg.name} 영업이익률`, labels: sk, s: [{ n: "OPM", v: ss.opm, col: "var(--good)" }], fl: fPct }));
  }
  return `<div class="lnbox" data-code="${esc(c.code)}"><div class="chart-title" style="margin-top:14px"><b>📈 10년 실적 추이</b> <span class="src">${esc(all[0])}~${esc(all.at(-1))} · 분기 · ${usd ? "SEC·야후 (달러)" : "DART 분기보고서 · 최신 분기는 잠정실적 (원)"}</span></div>
    ${acctHTML(c.code, false)}<div class="seg lseg" style="margin-top:6px">${LONG_TABS.map(([m, l]) => `<button data-ln="${m}" class="${m === span ? "on" : ""}">${l}</button>`).join("")}</div>
    <div class="qgrid" style="margin-top:6px">${ch.join("")}</div>${all.length < 20 ? `<div class="note src">예전 분기는 갱신 때마다 조금씩 채워져요 (지금 ${all.length}개 분기)</div>` : ""}</div>`;
}
// 🧱 분기 매출을 제품군·지역으로 쌓은 막대 (사용자 11/4, 샤크닌자·무인양품 그림처럼) — d.segq ← collector/segq.py·segments.yaml
// 색 = 보이는 기간 합이 큰 순 (7개 넘으면 6개 + 기타) · 범례 = 최신 분기 비중과 1년 전 대비 · 꼬리표 = 가장 빨리 크는 칸
const STK_COL = ["var(--s1)", "var(--bad)", "var(--s3)", "var(--s4)", "var(--s7)", "var(--s2)"];
function stackChart(t, q, span, usd, lq, src) {
  const L = Object.keys(q || {}).sort().slice(-span), N = L.length;
  if (N < 2) return "";
  const M = (v) => (usd ? v / 1e3 : v), fm = usd ? usdB : kqFmt, tot = {};
  L.forEach((k) => Object.entries(q[k]).forEach(([s, v]) => { if (v > 0) tot[s] = (tot[s] || 0) + v; }));
  // 지금 칸(최신 분기에 있는 칸, 큰 순) 6개까지 진한 색 · 예전 칸(부문을 새로 나누기 전) 6개까지 같은 색을 연하게 · 나머지는 '그 밖' (회사 칸 '기타'와 안 겹치게)
  const lr = q[L.at(-1)], byTot = (a, b) => tot[b] - tot[a];
  const now = Object.keys(tot).filter((s) => lr[s] > 0 && s !== "나머지").sort((a, b) => lr[b] - lr[a]), was = Object.keys(tot).filter((s) => !(lr[s] > 0) && s !== "나머지").sort(byTot);
  const keepN = now.length > 7 ? now.slice(0, 6) : now, keepW = was.length > 7 ? was.slice(0, 6) : was, keep = [...keepN, ...keepW];
  const more = now.length + was.length > keep.length, order = [...keep, ...(more ? ["그 밖"] : []), ...("나머지" in tot ? ["나머지"] : [])];
  const grp = (s) => (s === "나머지" || keep.includes(s) ? s : "그 밖");
  const col = (s) => (s === "그 밖" || s === "나머지" ? "var(--muted)" : STK_COL[(keepN.includes(s) ? keepN.indexOf(s) : keepW.indexOf(s)) % STK_COL.length]);
  const op = (s) => (keepW.includes(s) ? 0.45 : 1);
  const R = L.map((k) => { const r = {}; Object.entries(q[k]).forEach(([s, v]) => { if (v > 0) r[grp(s)] = (r[grp(s)] || 0) + v; }); return r; });
  const sum = (r) => Object.values(r).reduce((a, v) => a + v, 0), hi = Math.max(...R.map(sum)) * 1.06 || 1;
  const W = 340, x0 = 40, x1 = W - 10, top = 14, bot = 128, X = (i) => x0 + ((x1 - x0) * (i + 0.5)) / N, bw = Math.max(1.5, Math.min(26, ((x1 - x0) / N) * 0.72));
  let g = "";
  [0, 0.5, 1].forEach((f) => { const y = bot - f * (bot - top); g += `<line x1="${x0}" x2="${x1}" y1="${y}" y2="${y}" stroke="var(--grid)"/><text x="${x0 - 3}" y="${y + 3}" text-anchor="end" class="qx">${esc(fm(M(f * hi)))}</text>`; });
  R.forEach((r, i) => {
    let y = bot;
    order.forEach((s) => { if (!r[s]) return; const h = (r[s] / hi) * (bot - top); y -= h; g += `<rect x="${X(i) - bw / 2}" y="${y}" width="${bw}" height="${h}" fill="${col(s)}" fill-opacity="${op(s)}"/>`; });
    const tk = shortQ(i, L); if (tk) g += `<text x="${X(i)}" y="${bot + 13}" text-anchor="middle" class="qx">${esc(tk)}</text>`;
  });
  const shr = (r, s) => (sum(r) ? (r[s] / sum(r)) * 100 : 0), last = R.at(-1), ai = L.indexOf(qAgo(L.at(-1))), ago = ai >= 0 ? R[ai] : null;
  const yoy = (s) => (ago?.[s] > 0 && last[s] ? (last[s] / ago[s] - 1) * 100 : null);
  g += tipCols(X, (x1 - x0) / N, 0, 146, L.map((k, i) => [k, ...order.filter((s) => R[i][s]).map((s) => `${s}: ${fm(M(R[i][s]))} (${n(shr(R[i], s), 0)}%)`), `합: ${fm(M(sum(R[i])))}`].join("\n")));
  const fast = order.filter((s) => s !== "그 밖" && s !== "나머지" && shr(last, s) >= 5 && yoy(s) != null).sort((a, b) => yoy(b) - yoy(a))[0];
  const tag = fast ? `<span class="qtag">${esc(cut(fast, 9))} ${yoy(fast) >= 0 ? "+" : ""}${n(yoy(fast), 0)}% 가장 빠름</span>` : "";
  const rev = lq?.[L.at(-1)]?.rev, over = rev ? (sum(last) / rev - 1) * 100 : 0;
  const leg = order.map((s) => { const y = yoy(s);  // 최신 분기에 없는 칸(부문을 새로 나누기 전)도 색을 알 수 있게 '예전 칸'으로
    return last[s] ? `<span style="color:${col(s)}">■</span> ${esc(s)} <b>${n(shr(last, s), 0)}%</b>${y != null ? ` <span${y < 0 ? ' style="color:var(--bad-ink)"' : ""}>(${y >= 0 ? "+" : ""}${n(y, 0)}%)</span>` : ""}`
      : `<span style="color:${col(s)};opacity:${op(s)}">■</span> <span style="opacity:.75">${esc(s)} (예전 칸)</span>`; }).join(" · ");
  return `<div class="qp"><div class="qt"><b>${esc(t)}</b>${tag}</div><div class="src">${esc(L[0])}~${esc(L.at(-1))} 분기 · 범례 = ${esc(L.at(-1))} 비중 (1년 전 대비)${over > 5 ? ` · 부문 합이 매출보다 ${n(over, 0)}% 많아요 (부문끼리 사고판 내부 거래 포함)` : ""}${"나머지" in tot ? " · 나머지 = 회사가 이 표에서 안 나눈 매출" : ""}${src ? ` · 출처 ${esc(src)}` : ""}</div>
    <svg viewBox="0 0 ${W} 146" role="img" aria-label="${esc(t)}">${g}</svg><div class="src" style="padding:0 4px 4px">${leg}</div></div>`;
}
// 📊 부문별 매출·이익 7분기 (사용자 11/6, 카카오 IR 표·그림처럼) — 🧱 아래 접힘: 표(1년 전·전 분기·이번 + YoY·QoQ·비중/이익률) · 쌓은 막대 · 부문마다 작은 막대
// 매출 = d.segq.prod (🧱 와 같은 숫자) · 이익 = d.segq.op (DART 주석 '영업부문' · SEC 사업부문 축, tools/dart_seg.py · sec_segments.py) — 이익률은 같은 표의 부문 매출 op_rev
const qNo = (k) => +k.slice(0, 2) * 4 + +k[3];  // '26.3Q' → 분기 번호
function segChg(a, b, pr) {  // 1년 전·전 분기 대비 — 이익이 0 이하면 흑자 전환·적자 전환·적자 지속
  if (a == null || b == null) return '<span class="src">-</span>';
  if (pr && (a <= 0 || b <= 0)) return `<span class="src" style="${a <= 0 ? "color:var(--bad-ink)" : ""}">${b <= 0 && a > 0 ? "흑자 전환" : b > 0 ? "적자 전환" : "적자 지속"}</span>`;
  if (b <= 0) return '<span class="src">-</span>';
  const p = (a / b - 1) * 100;
  return `<span${p < 0 ? ' style="color:var(--bad-ink)"' : ""}>${n(p, 1)}%</span>`;
}
function segTbl(Q, ks, names, fT, last3, pr) {  // last3 = [이름 → 끝 칸 HTML] (비중 또는 이익률)
  const L = ks.at(-1), P = ks.at(-2), A = qAgo(L), H = [A in Q ? A : null, P, L];
  return `<div class="tbl-wrap"><table class="compact"><thead><tr><th style="text-align:left">부문</th>${H.map((k, i) => `<th${i === 2 ? ' style="background:var(--surface-2)"' : ""}>${esc(k || A)}</th>`).join("")}<th>YoY</th><th>QoQ</th><th>${pr ? "이익률" : "비중"}</th></tr></thead><tbody>
    ${names.map((s) => { const v = (k) => (k ? Q[k]?.[s] : null), tot = s === "__tot";
      return `<tr${tot ? ' style="font-weight:700;border-top:2px solid var(--axis)"' : ""}><td style="text-align:left">${esc(tot ? (pr ? "회사 전체 영업이익" : "합계") : s)}</td>${H.map((k, i) => `<td${i === 2 ? ' style="background:var(--surface-2)"' : ""}>${i === 2 ? `<b>${fT(v(k))}</b>` : fT(v(k))}</td>`).join("")}${s === "본사·조정 등" ? '<td class="src">-</td><td class="src">-</td>' : `<td>${segChg(v(L), v(H[0]), pr)}</td><td>${segChg(v(L), v(P), pr)}</td>`}<td>${last3(s)}</td></tr>`; }).join("")}</tbody></table></div>`;
}
function seg7Stack(Q, ks, names, col, fC, fS) {  // 쌓은 막대 + 칸 안 금액 + 막대 위 합계
  const W = 340, x0 = 38, x1 = W - 6, top = 16, bot = 150, N = ks.length;
  const tot = ks.map((k) => names.reduce((a, s) => a + Math.max(0, Q[k]?.[s] || 0), 0)), hi = Math.max(...tot) * 1.1 || 1;
  const X = (i) => x0 + ((x1 - x0) * (i + 0.5)) / N, bw = Math.min(34, ((x1 - x0) / N) * 0.62), Hh = (v) => (v / hi) * (bot - top);
  let g = "";
  [0, 0.5, 1].forEach((f) => { const y = bot - f * (bot - top); g += `<line x1="${x0}" x2="${x1}" y1="${y}" y2="${y}" stroke="var(--grid)"/><text x="${x0 - 3}" y="${y + 3}" text-anchor="end" class="qx">${esc(fC(f * hi))}</text>`; });
  ks.forEach((k, i) => {
    let y = bot;
    names.forEach((s, j) => { const v = Math.max(0, Q[k]?.[s] || 0); if (!v) return; const h = Hh(v); y -= h;
      g += `<rect x="${X(i) - bw / 2}" y="${y}" width="${bw}" height="${h}" fill="${col(s, j)}"><title>${esc(`${k} ${s}: ${fC(v)}`)}</title></rect>`;
      if (h >= 11 && bw >= 22) g += `<text x="${X(i)}" y="${y + h / 2 + 3}" text-anchor="middle" style="font-size:8px;fill:#fff;paint-order:stroke;stroke:rgba(0,0,0,.35);stroke-width:2px">${esc(fS(v))}</text>`; });
    g += `<text x="${X(i)}" y="${y - 3}" text-anchor="middle" class="qv${i === N - 1 ? " b" : ""}">${tot[i] ? esc(fS(tot[i])) : "못 읽음"}</text><text x="${X(i)}" y="${bot + 12}" text-anchor="middle" class="qx"${i === N - 1 ? ' style="font-weight:700"' : ""}>${esc(k)}</text>`;
  });
  return `<svg viewBox="0 0 ${W} 166" role="img" aria-label="부문별 매출 쌓은 막대">${g}</svg><div class="src" style="padding:0 4px 4px">${names.map((s, j) => `<span style="color:${col(s, j)}">■</span> ${esc(s)}`).join(" · ")}</div>`;
}
function seg7Mini(t, ks, vals, c, fS, sub, yoy) {  // 부문 하나: 7분기 막대 (이번 분기만 진하게) + 금액 + 1년 전 대비
  const W = 340, x0 = 6, x1 = W - 6, top = 24, bot = 92, N = ks.length, vv = vals.filter((v) => v != null);
  if (!vv.length) return "";
  const lo = Math.min(0, ...vv), hi = Math.max(0, ...vv), rg = hi - lo || 1, Y = (v) => bot - ((v - lo) / rg) * (bot - top);
  const X = (i) => x0 + ((x1 - x0) * (i + 0.5)) / N, bw = Math.min(30, ((x1 - x0) / N) * 0.6);
  let g = lo < 0 ? `<line x1="${x0}" x2="${x1}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--axis)"/>` : "";
  vals.forEach((v, i) => {
    if (v == null) return;
    const y0 = Y(Math.max(0, v)), h = Math.max(1, Math.abs(Y(v) - Y(0))), last = i === N - 1, yy = yoy?.[i];
    g += `<rect x="${X(i) - bw / 2}" y="${y0}" width="${bw}" height="${h}" fill="${v < 0 ? "var(--bad)" : c}" fill-opacity="${last ? 1 : 0.35}"/>`;
    const ty = v < 0 ? Y(v) + 11 : y0 - 3;
    g += `<text x="${X(i)}" y="${ty}" text-anchor="middle" class="qv${last ? " b" : ""}">${esc(fS(v))}</text>`;
    if (yy != null && v >= 0) g += `<text x="${X(i)}" y="${ty - 10}" text-anchor="middle" style="font-size:8px;fill:var(${yy < 0 ? "--bad-ink" : "--muted"})">${yy >= 0 ? "+" : ""}${n(yy, 1)}%</text>`;
    g += `<text x="${X(i)}" y="${bot + 13}" text-anchor="middle" class="qx">${esc(k2s(ks[i]))}</text>`;
  });
  return `<div class="qp"><div class="qt"><b>${esc(t)}</b>${sub || ""}</div><svg viewBox="0 0 ${W} 110" role="img" aria-label="${esc(t)}">${g}</svg></div>`;
}
const k2s = (k) => k.slice(3) + k.slice(0, 2);  // '26.3Q' → '3Q26' (그림 아래 칸 이름 짧게)
function segPanelHTML(d, usd) {
  const sq = d.segq || {}, lq = d.longq || {}, P = sq.prod || {}, O = sq.op || {}, OR = sq.op_rev || {};
  // 칸 = 마지막 분기까지 이어진 7분기 (못 읽은 분기는 빈칸 — 건너뛰면 1년 전 비교가 틀려 보여서)
  const run7 = (Q) => { const ks = Object.keys(Q).sort(), L = ks.at(-1); if (!L) return []; const r = Array.from({ length: 7 }, (_, i) => { const q = qNo(L) - 6 + i, y = Math.floor((q - 1) / 4); return `${String(y).padStart(2, "0")}.${q - 4 * y}Q`; }); return r.filter((k) => Q[k]).length >= 2 ? r : []; };
  const pk = run7(P), ok0 = Object.keys(O).sort(), endQ = Object.keys(lq).sort().at(-1) || pk.at(-1);
  const ok = ok0.length >= 2 && qNo(endQ) - qNo(ok0.at(-1)) <= 4 ? run7(O) : [];  // 1년 넘게 밀린 부문 이익(표 모양이 바뀌어 못 읽음)은 안 보임
  const uni = (Q, ks) => { const L = ks.at(-1), t = {}; ks.forEach((k) => Object.entries(Q[k] || {}).forEach(([s, v]) => { t[s] = (t[s] || 0) + Math.abs(v); }));  // 7분기에 나온 칸 모두 (이번 분기 큰 순 → 예전 칸)
    return Object.keys(t).filter((s) => s !== "나머지").sort((a, b) => (Q[L]?.[b] ?? -1e15) - (Q[L]?.[a] ?? -1e15) || t[b] - t[a]).concat("나머지" in t ? ["나머지"] : []); };
  if (pk.length < 2 && !ok.length) return "";
  const fT = (v) => (v == null ? "-" : usd ? usdB(v / 1e3) : n(Math.abs(v) < 0.5 ? 0 : v, 0)), fC = (v) => (usd ? usdB(v / 1e3) : kqFmt(v)), fS = (v) => (usd ? n(v / 1e3, 1) : n(v, 0));
  const unit = usd ? "십억 달러($B)" : "억원", col = (s, j) => (s === "나머지" ? "var(--muted)" : STK_COL[j % STK_COL.length]);
  const late = (k) => (endQ && k && qNo(endQ) > qNo(k) ? ` <span class="qtag warn">${esc(k)}까지</span>` : "");
  let h = "";
  if (pk.length >= 2) {
    const L = pk.at(-1), nm = uni(P, pk);
    const Qt = Object.fromEntries(Object.entries(P).map(([k, r]) => [k, { ...r, __tot: Object.values(r).reduce((a, v) => a + (v > 0 ? v : 0), 0) }]));
    const sh = (s) => (s === "__tot" ? "100%" : P[L][s] != null ? `${n((P[L][s] / Qt[L].__tot) * 100, 1)}%` : '<span class="src">-</span>'), yo = (s) => pk.map((k) => (P[qAgo(k)]?.[s] > 0 && P[k]?.[s] != null ? (P[k][s] / P[qAgo(k)][s] - 1) * 100 : null));
    h += `<div class="chart-title" style="margin-top:8px"><b>💵 사업부문별 매출</b> <span class="src">단위 ${unit} · ${esc(sq.src_prod || "")}</span>${late(L)}</div>
      ${segTbl(Qt, pk, [...nm, "__tot"], fT, sh, false)}
      <div class="qgrid" style="margin-top:6px"><div class="qp" style="grid-column:1/-1"><div class="qt"><b>부문 구성 · 막대 위 = 합계</b></div>${seg7Stack(P, pk, nm, col, fC, fS)}</div>
      ${nm.slice(0, 8).map((s, j) => seg7Mini(s, pk, pk.map((k) => P[k]?.[s] ?? null), col(s, j), fS, "", yo(s))).join("")}</div>`;
  }
  if (ok.length) {
    const L = ok.at(-1), nm = uni(O, ok), tq = lq[L]?.op;
    const Qt = Object.fromEntries(ok.concat(qAgo(L)).filter((k) => O[k]).map((k) => { const r = { ...O[k] }, t = lq[k]?.op;
      if (t != null) { r.__tot = t; r["본사·조정 등"] = t - Object.values(O[k]).reduce((a, v) => a + v, 0); } return [k, r]; }));
    const rows = [...nm, ...(tq != null && Math.abs(Qt[L]["본사·조정 등"]) >= Math.abs(tq) * 0.005 ? ["본사·조정 등"] : []), ...(tq != null ? ["__tot"] : [])];
    const mg = (s) => { const r = s === "__tot" ? lq[L]?.rev : OR[L]?.[s], v = Qt[L]?.[s]; return r > 0 && v != null && s !== "본사·조정 등" ? `<span${v < 0 ? ' style="color:var(--bad-ink)"' : ""}>${n((v / r) * 100, 1)}%</span>` : '<span class="src">-</span>'; };
    h += `<div class="chart-title" style="margin-top:12px"><b>💰 사업부문별 영업이익</b> <span class="src">단위 ${unit} · ${esc(sq.src_op || "")} · 이익률 = 부문 이익 ÷ 같은 부문 매출 (부문끼리 사고판 매출 포함일 수 있어요)</span>${late(L)}</div>
      ${segTbl(Qt, ok, rows, fT, mg, true)}
      ${tq != null && rows.includes("본사·조정 등") ? `<div class="note src" style="margin-top:2px">본사·조정 등 = 회사 전체 영업이익 − 부문 합 (본사 비용·부문 사이 거래 지우기 등)</div>` : ""}
      <div class="qgrid" style="margin-top:6px">${nm.slice(0, 8).map((s, j) => { const r = OR[L]?.[s], v = O[L][s];
        return seg7Mini(s, ok, ok.map((k) => O[k]?.[s] ?? null), col(s, j), fS, r > 0 ? `<span class="qtag${v < 0 ? " bad" : ""}">이익률 ${n((v / r) * 100, 1)}%</span>` : "", null); }).join("")}</div>`;
  } else h += `<div class="note src" style="margin-top:8px">💰 부문별 영업이익은 없어요 — 사업부문이 하나인 회사이거나, 회사가 매출만 나눠 공개하거나, 보고서 표 모양이 달라 아직 못 읽었어요.</div>`;
  if (endQ && pk.length && qNo(endQ) > qNo(pk.at(-1))) h += `<div class="note src">${esc(endQ)} 부문 숫자는 분기보고서(분기 끝 뒤 약 45일)가 나오면 채워져요 — 회사 전체 실적은 먼저 나와요.</div>`;
  return `<details class="fvt" style="grid-column:1/-1"><summary class="chart-title"><b>📊 사업부문별 매출·영업이익 (최근 7분기)</b> <span class="src">1년 전·전 분기 대비 · 비중·이익률 · 눌러서 열기</span></summary>${h}</details>`;
}
// 🎤 컨콜·가이던스 요지 ①~⑥ (사용자 11/6, 컨콜 정리 그림처럼) — 맨 위(최신) 분기 earnings.yaml 을 6칸으로 다시 나눔, 칸마다 접힘 · 🧱 아래
const keysHTML = (e) => ((e.keys || []).length ? `<div class="card" style="margin-top:8px;background:var(--surface-2)"><b>🎤 어닝콜 핵심</b>${e.keys.map((x, j) => `<div style="margin-top:6px"><b style="color:${x.tone === "bad" ? "var(--bad-ink)" : "var(--good-ink)"}">${"①②③④⑤⑥"[j] || "·"} ${esc(x.h)}</b> ${x.tone === "bad" ? "⚠" : "✔"}
  ${(x.q || []).map((t) => `<div class="src" style="margin-left:18px">${/^[(（]/.test(t) ? esc(t) : `“${esc(t)}”`}</div>`).join("")}</div>`).join("")}</div>` : "");
// 그 분기 📋 IR 칸(IR 요약·분석·질의응답)이 있나 — 있으면 같은 분기 실적 정리(earnings.yaml)의 겹치는 칸은 안 보여 줌 (사용자 11/11 "실적발표 내용 너무 길어, 중복 지워줘")
const irSame = (code, q) => { const b = (IRB[code] || IRB[PREF_COMMON[code]] || [])[0]; return b && b.quarter === q ? b : null; };
function callBriefHTML(code) {
  const L = EARNINGS[code] || [], e = L[0];
  if (!e || irSame(code, e.quarter)) return "";  // 같은 분기는 📋 IR 칸 + 📞 실적발표 요약(가이던스·지난 콜 비교)에 다 있음
  const li = (a) => `<ul class="irl">${a.map((x) => `<li${String(x).startsWith("⚠") ? ' class="kid-warn"' : ""}>${esc(x)}</li>`).join("")}</ul>`, prevQ = e.diff_from || L[1]?.quarter;
  const sec = (t, body, cnt) => `<details class="fvt"><summary class="chart-title"><b>${t}</b>${cnt ? ` <span class="src">${cnt}</span>` : ""}${body ? "" : ' <span class="src">· 이번엔 없음</span>'}</summary>${body || '<div class="note src">이번 분기 요약에는 이 칸이 없어요 — 다음 실적부터 예약 작업이 같이 적어요.</div>'}</details>`;
  const s1 = [(e.easy || []).length ? `<div class="kidbox">🐣 ${li(e.easy)}</div>` : "", (e.short || []).length ? `<div class="warnbox" style="margin-top:6px"><b>⚡ 핵심만</b>${li(e.short)}</div>` : "",
    (e.vs || []).length || e.after ? vsHTML({ vs: e.vs, after: e.after }) : "", onceHTML(e.once)].join("");
  const s2 = keysHTML(e) + ((e.facts || []).length ? `<div class="card" style="margin-top:8px;background:var(--surface-2)"><b>🆕 뉴팩트</b> <span class="src">이번 발표에서 새로 나온 사실</span>${li(e.facts)}</div>` : "");
  const s3 = ((e.guide || []).length ? `<div class="tbl-wrap"><table class="compact"><thead><tr><th style="text-align:left">항목</th><th style="text-align:left">회사 전망</th><th>시장 예상</th><th></th></tr></thead><tbody>${e.guide.map((x) => `<tr><td style="text-align:left"><b>${esc(x.k)}</b></td><td style="text-align:left;white-space:normal;min-width:10em">${esc(x.a ?? "-")}${typeof x.a === "number" && x.u ? esc(x.u) : ""}</td><td>${esc(x.e ?? "")}</td><td class="src" style="white-space:normal">${esc(x.b || "")}</td></tr>`).join("")}</tbody></table></div>` : "")
    + ((e.guide_note || []).length ? `<div class="note">💬 <b>가이던스 읽는 법</b>${li([].concat(e.guide_note))}</div>` : "");  // 글 한 줄로 적은 종목도 (11/11 코어위브 상세가 안 열렸음)
  const s4 = callDiffHTML({ quarter: e.quarter, qa: e.qa, qa_u: e.qa_u });
  const s5 = callDiffHTML({ quarter: e.quarter, diff: e.diff, voice: e.voice }, prevQ);
  const s6 = ((e.check || []).length ? `<div class="card" style="margin-top:8px"><b>✅ 다음 발표 때 확인할 것</b>${li(e.check)}</div>` : "") + callDiffHTML({ miss: e.miss }) + previewHTML(e.next);
  return `<details class="fvt" style="grid-column:1/-1"><summary class="chart-title"><b>🎤 컨콜·가이던스 요지</b> <span class="src">${esc(e.quarter)} · ${esc(e.date || "")} · 6칸 · 눌러서 열기</span></summary>
    <div class="note src" style="margin-top:4px">${esc(e.source || "")}</div>
    ${sec("① 한눈에 보기", s1)}${sec("② 경영진 발표 정리", s2, (e.keys || []).length ? `핵심 ${e.keys.length}개` : "")}${sec("③ 가이던스·목표", s3, (e.guide || []).length ? `${e.guide.length}개` : "")}
    ${sec(`④ 질의응답${(e.qa || []).length ? ` (${e.qa.length}개)` : ""}`, s4)}${sec(`⑤ 직전 분기 콜과 비교${prevQ ? ` (${esc(prevQ)})` : ""}`, s5)}${sec("⑥ 다음 분기까지 체크포인트", s6)}
    <div class="note src">전체 요약(일회성 점검·자세히 보기 포함)은 아래 '📞 실적발표 요약'에 있어요.</div></details>`;
}
document.addEventListener("click", (e) => {
  const b = e.target.closest(".lnbox .lseg button"); if (!b) return;
  const box = b.closest(".lnbox");
  box.outerHTML = longHTML(LONG_MAP[box.dataset.code], +b.dataset.ln);
});
// ⚖️ 비교 탭 (data/compare.json = 종목 10년 실적 + config/compare.yaml): 메모리 3사 · 낸드 · 빅테크 CapEx · 클라우드
let CMPD = null, CMP_SPAN = 40;
async function renderCompare() {
  if (!CMPD) { try { CMPD = (await (await fetch("data/compare.json?t=" + Date.now(), { cache: "no-store" })).json()) || {}; } catch (_) { CMPD = {}; } }
  if (!CAPEX) { try { CAPEX = await (await fetch("data/capex.json?t=" + Date.now(), { cache: "no-store" })).json(); } catch (_) { CAPEX = {}; } }
  $("#compareBody").innerHTML = compareHTML(CMP_SPAN);
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("#compareBody .cseg button"); if (!b) return;
  CMP_SPAN = +b.dataset.cs;
  $("#compareBody").innerHTML = compareHTML(CMP_SPAN);
});
const CMP_COL = { "000660": "var(--warn)", SK하이닉스: "var(--warn)", "005930": "var(--s1)", 삼성전자: "var(--s1)", "삼성전자 DS": "var(--s1)", MU: "var(--good)", 마이크론: "var(--good)", 샌디스크: "var(--good)",
  MSFT: "var(--s1)", GOOG: "var(--bad)", META: "var(--s3)", AMZN: "var(--warn)", ORCL: "var(--s4)" };
const cmpName = (c) => DASH?.stocks?.find((s) => s.code === c)?.name || { MU: "마이크론", ORCL: "오라클", AMZN: "아마존" }[c] || c;
// 분기 눈금 ('26.3Q' 라벨): 8칸 이하 = 분기마다 '3Q26', 16칸 이하 = 1·3분기, 그보다 길면 해마다 '25 (12년 넘으면 2년마다)
const shortQ = (i, L) => {
  const q = L[i], N = L.length;
  if (!/^\d\d\.\dQ$/.test(q || "")) return "";
  const y = q.slice(0, 2), k = +q[3];
  return N <= 8 ? `${k}Q${y}` : N <= 16 ? (k % 2 ? `${k}Q${y}` : "") : k === 1 && +y % (N > 48 ? 2 : 1) === 0 ? `'${y}` : "";
};
// 시가총액(달러, 주봉): 지금 주식 수 × 주봉 종가 (한국은 그 주 원/달러로 나눔)
function mcapChart(D, span) {
  const M = D.mcap || {}, codes = (D.cfg?.mcap || []).filter((c) => M[c]);
  if (!codes.length) return "";
  const fxd = Object.keys(D.fx_w || {}).sort();
  const fxAt = (d) => { let lo = 0, hi = fxd.length - 1, r = null; while (lo <= hi) { const m = (lo + hi) >> 1; if (fxd[m] <= d) { r = fxd[m]; lo = m + 1; } else hi = m - 1; } return r ? D.fx_w[r] : null; };
  let ds = [...new Set(codes.flatMap((c) => Object.keys(M[c].w)))].sort();
  if (span < 999) ds = ds.slice(-span * 13);
  const st = Math.max(1, Math.ceil(ds.length / 160)); ds = ds.filter((_, i) => i % st === 0 || i === ds.length - 1);
  const s = codes.map((c) => ({ n: cmpName(c), col: CMP_COL[c] || "var(--ink-2)", v: ds.map((d) => {
    const p = M[c].w[d]; if (p == null) return null;
    const v = p * M[c].shares; return M[c].cur === "USD" ? v / 1e9 : fxAt(d) ? v / fxAt(d) / 1e9 : null; }) }));
  const ev = ds.length > 400 ? 3 : ds.length > 200 ? 2 : 1;
  return lineChart({ t: "시가총액 ($B, 주봉)", why: "지금 주식 수 × 그때 주가 — 자사주 소각·증자는 반영 못 함", labels: ds, s, fl: usdB,
    tick: (i) => (i && ds[i].slice(0, 4) !== ds[i - 1].slice(0, 4) && +ds[i].slice(2, 4) % ev === 0 ? `'${ds[i].slice(2, 4)}` : "") });
}
// 💵 현금 창고 (CNBC 표 모양): 현금·현금성 + 단기투자 = 현금성 자산 합계, 여기서 빚(차입금·사채·리스)을 빼면 순현금
let CASH_MKT = "US";
document.addEventListener("click", (e) => {
  const b = e.target.closest(".cashmk button"); if (!b) return;
  CASH_MKT = b.dataset.mk; $("#cashBox").outerHTML = cashHTML();
});
function cashHTML() {
  const us = CASH_MKT === "US";
  const f = (v) => (us ? qMoney(v, true) : Math.abs(v) >= 1e12 ? `${n(v / 1e12, 1)}조` : `${n(v / 1e8, 0)}억`);
  const rows = (DASH?.stocks || []).filter((s) => s.tbl?.cash_raw && (s.market === "US") === us)
    .map((s) => ({ s, ...s.tbl.cash_raw, t: s.tbl.cash_raw.cash + s.tbl.cash_raw.sti })).sort((a, b) => b.t - a.t);
  const seg = `<div class="seg cashmk" style="margin-bottom:8px"><button data-mk="US" class="${us ? "on" : ""}">🇺🇸 미국</button><button data-mk="KR" class="${us ? "" : "on"}">🇰🇷 한국</button></div>`;
  if (!rows.length) return `<div id="cashBox"><h3>💵 현금 창고</h3><div class="card">${seg}<div class="note src">⏳ 다음 데이터 갱신 때 채워져요.</div></div></div>`;
  const mx = Math.max(...rows.flatMap((r) => [r.cash, r.sti]), 1);
  const bar = (v, col) => `<span class="cbar"><i style="width:${Math.max(0.15, (v / mx) * 6).toFixed(2)}em;background:${col}"></i>${f(v)}</span>`;
  const tr = rows.map(({ s, cash, sti, debt, t }) => {
    const nc = t - debt, pct = s.tbl.net_cash_pct;
    return `<tr><td><a href="#stock/${esc(s.code)}">${esc(s.name)}</a><br><span class="src">${esc(s.group || "")} · ${esc((s.tbl.net_cash_asof || "").slice(2).replace("-", "."))}</span></td>
      <td>${bar(cash, "var(--s1)")}</td><td>${bar(sti, "var(--s3)")}</td><td><b>${f(t)}</b></td><td>${f(debt)}</td>
      <td><b class="${nc < 0 ? "neg" : ""}">${f(nc)}</b>${pct != null ? ` <span class="src">시총의 ${n(pct, Math.abs(pct) < 10 ? 1 : 0)}%</span>` : ""}</td></tr>`;
  }).join("");
  return `<div id="cashBox"><h3>💵 현금 창고 <span class="src">보유·관심 종목 · 최근 분기 재무상태표 (야후) · ${us ? "달러" : "원"}</span></h3><div class="card">${seg}
    <div class="cmp-wrap"><table class="cmp cash"><thead><tr><th>종목 <span class="src">· 기준 분기</span></th><th>현금·현금성</th><th>단기투자</th><th>합계</th><th>빚 (리스 포함)</th><th>순현금</th></tr></thead><tbody>${tr}</tbody></table></div>
    <div class="note src">합계 = 현금·현금성 + 단기투자(단기 국채·정기예금처럼 곧 현금이 되는 것) — CNBC 표의 Total 이에요. 순현금 = 합계 − 빚(차입금·사채·리스 부채). 마이너스면 가진 현금보다 빚이 많아요.
    증권사·리츠·건설·유통처럼 빚이 사업 구조인 회사는 그대로 비교하기 어려워요. 야후에 새 분기가 올라오면 기준 분기가 바뀌어요.</div></div>${debtHTML(rows.map((r) => r.s), f)}</div>`;
}
// 🏦 빚 조달 추적: 분기말 빚 잔액 추이 + 1년 새 늘어난 빚 + 최근 4분기 회사채·장기 대출 발행 + 뉴스 메모 (config/debt.yaml)
function debtHTML(list, f) {
  const day = (d) => new Date(d).getTime() / 864e5;
  const rows = list.map((s) => {
    const dq = s.tbl.cash_raw.debt_q || {}, ks = Object.keys(dq).sort(), last = ks.at(-1);
    const ago = ks.find((k) => Math.abs(day(last) - day(k) - 365) < 40);
    const iss = Object.entries(s.tbl.debt_iss || {}).sort().slice(-4);
    return { s, dq, ks, up: ago ? dq[last] - dq[ago] : null, iss: iss.length ? iss.reduce((a, [, v]) => a + v, 0) : null, n: iss.length };
  }).filter((r) => r.ks.length).sort((a, b) => (b.up ?? -Infinity) - (a.up ?? -Infinity));
  if (!rows.length) return "";
  const spark = (dq, ks) => { const mx = Math.max(...ks.map((k) => dq[k]), 1);
    return `<svg width="${ks.length * 9}" height="22" style="vertical-align:middle">${ks.map((k, i) => `<rect x="${i * 9}" y="${22 - (dq[k] / mx) * 20}" width="6" height="${Math.max(1, (dq[k] / mx) * 20)}" rx="1" fill="${i === ks.length - 1 ? "var(--bad)" : "var(--axis)"}"><title>${esc(k)} ${f(dq[k])}</title></rect>`).join("")}</svg>`; };
  const tr = rows.map(({ s, dq, ks, up, iss, n: cnt }) => `<tr><td><a href="#stock/${esc(s.code)}">${esc(s.name)}</a><br><span class="src">${esc(ks[0].slice(2, 7).replace("-", "."))}~${esc(ks.at(-1).slice(2, 7).replace("-", "."))}</span></td>
      <td>${spark(dq, ks)} ${f(dq[ks.at(-1)])}</td><td><b class="${up > 0 ? "neg" : ""}">${up == null ? "-" : (up > 0 ? "+" : "") + f(up)}</b></td>
      <td>${iss == null ? "-" : f(iss)}${iss != null && cnt < 4 ? ` <span class="src">${cnt}개 분기</span>` : ""}</td></tr>
      ${(s.tbl.debt_news || []).map((x) => `<tr><td colspan="4" style="white-space:normal;text-align:left;position:static"><span class="src">📰 ${esc(x.date)}</span> ${esc(x.text)}${x.url ? ` <a href="${esc(x.url)}" target="_blank" rel="noopener">기사</a>` : ""}</td></tr>`).join("")}`).join("");
  return `<h3>🏦 빚 조달 추적 <span class="src">회사채·대출로 얼마나 빌리나 · 분기 재무제표 (야후)</span></h3><div class="card">
    <div class="cmp-wrap"><table class="cmp cash"><thead><tr><th>종목 <span class="src">· 기간</span></th><th>빚 잔액 (분기말)</th><th>1년 새 늘어난 빚</th><th>회사채·장기 대출 발행<br><span class="src">최근 4분기 합계</span></th></tr></thead><tbody>${tr}</tbody></table></div>
    <div class="note src">빚 잔액 = 회사채 + 은행 대출 + 리스 부채 (막대 = 분기말, 빨강 = 최근). 발행 = 현금흐름표에서 회사채·장기 대출로 새로 받은 돈 (갚은 돈은 안 뺌). 야후 재무제표는 발표 뒤 며칠~몇 주 늦게 들어와서, 최근 큰 발행은 📰 뉴스 메모로 먼저 적어 둬요.</div></div>`;
}
// 📊 종목 골라 비교 — FCF · CapEx · 영업이익률 · 매출 성장률 따로 (기본 M7). 티커나 이름을 넣으면 그 종목 선이 생겨요 (자료 = 종목별 분기 실적)
const PEER_SETS = { M7: ["MSFT", "GOOG", "META", "AMZN", "AAPL", "NVDA", "TSLA"], "빅테크 4": ["MSFT", "GOOG", "META", "AMZN"], 메모리: ["005930", "000660", "MU"] };
let PICKS = PEER_SETS.M7, PICK_MISS = "";
try { const s = JSON.parse(localStorage.getItem("PICKS") || "null"); if (Array.isArray(s) && s.length) PICKS = s; } catch (_) {}
const peerRedraw = () => { try { localStorage.setItem("PICKS", JSON.stringify(PICKS)); } catch (_) {} $("#peerBox").outerHTML = peerHTML(CMP_SPAN); };
document.addEventListener("click", (e) => {
  const s = e.target.closest("#peerBox [data-set]"), r = e.target.closest("#peerBox [data-rm]");
  if (s) { PICKS = [...PEER_SETS[s.dataset.set]]; PICK_MISS = ""; peerRedraw(); }
  if (r) { PICKS = PICKS.filter((c) => c !== r.dataset.rm); peerRedraw(); }
});
document.addEventListener("change", (e) => {
  if (e.target.id !== "peerAdd") return;
  const q = e.target.value.trim(), L = CMPD?.longq || {}, up = q.toUpperCase();
  const code = q.match(/\(([^)]+)\)\s*$/)?.[1] || (L[up] ? up : (DASH?.stocks || []).find((s) => L[s.code] && (s.name === q || s.name.toUpperCase().includes(up)))?.code);
  PICK_MISS = code ? "" : q;
  if (code && !PICKS.includes(code)) PICKS = [...PICKS, code];
  peerRedraw();
});
function peerHTML(span) {
  const D = CMPD || {}, L = D.longq || {}, fx = (k) => D.fx_q?.[k];
  const cs = PICKS.filter((c) => L[c]), usd = cs.some((c) => mktOf(c) === "US");
  // 금액: 미국 백만 달러 · 한국 억원 → 미국이 하나라도 있으면 모두 $B (한국은 그 분기 평균 환율), 아니면 조원
  const amt = (c, k, v) => (v == null ? null : mktOf(c) === "US" ? v / 1e3 : !usd ? v / 1e4 : fx(k) ? v / (fx(k) * 10) : null);
  const ks = [...new Set(cs.flatMap((c) => Object.keys(L[c])))].sort().slice(span < 999 ? -span : 0);
  const fm = usd ? usdB : (v) => `${n(v, 1)}조`, U = usd ? "$B" : "조원";
  const fcf = (c, k) => { const r = L[c][k] || {}; return r.ocf != null && r.capex != null ? amt(c, k, r.ocf - r.capex) : null; };
  const defs = [
    [`현금흐름 FCF (${U})`, fcf, fm, "영업으로 번 현금 − 설비투자 · 0 아래 = 번 돈보다 투자에 더 씀"],
    [`CapEx 설비투자 (${U})`, (c, k) => amt(c, k, L[c][k]?.capex), fm, ""],
    ["영업이익률 (OPM)", (c, k) => { const r = L[c][k] || {}; return r.rev && r.op != null ? (r.op / r.rev) * 100 : null; }, fPct, ""],
    ["매출 성장률 (YoY)", (c, k) => { const r = L[c][k] || {}, p = L[c][qAgo(k)]?.rev; return r.rev && p > 0 ? (r.rev / p - 1) * 100 : null; }, fPct, "1년 전 같은 분기 대비"],
  ];
  // 색: 회사 고유색(CMP_COL)을 먼저, 이미 쓴 색이면 안 쓴 색으로 (선끼리 같은 색 안 되게)
  const PAL = ["var(--s1)", "var(--bad)", "var(--s3)", "var(--warn)", "var(--s7)", "var(--s2)", "var(--ink-2)", "var(--s4)", "var(--good)"], used = new Set();
  const col = Object.fromEntries(cs.map((c) => { const k = CMP_COL[c] && !used.has(CMP_COL[c]) ? CMP_COL[c] : PAL.find((p) => !used.has(p)) || "var(--muted)"; used.add(k); return [c, k]; }));
  const charts = defs.map(([t, f, fl, why]) => {
    const s = cs.map((c) => ({ n: cmpName(c), col: col[c], v: ks.map((k) => f(c, k)) })).filter((x) => x.v.some((v) => v != null));
    return s.length ? lineChart({ t, why, labels: ks, s, fl, zero: true, tick: (i) => shortQ(i, ks) }) : "";
  }).join("");
  // FCF 꼬리표: 몇 분기 연속 적자 · 적자 전환 · 몇 분기 연속 악화 (확정 분기 기준)
  const tags = cs.map((c) => {
    const v = Object.keys(L[c]).sort().map((k) => fcf(c, k)).filter((x) => x != null);
    if (v.length < 2) return "";
    let neg = 0, down = 0;
    for (let i = v.length - 1; i >= 0 && v[i] < 0; i--) neg++;
    for (let i = v.length - 1; i > 0 && v[i] < v[i - 1]; i--) down++;
    const t = neg >= 2 ? `${neg}분기 연속 적자` : neg === 1 ? "적자 전환" : down >= 2 ? `${down}분기 연속 악화` : "";
    return t ? `<span class="qtag bad">${esc(cmpName(c))} ${t}</span>` : "";
  }).join(" ");
  const opts = (DASH?.stocks || []).filter((s) => L[s.code] && !PICKS.includes(s.code)).map((s) => `<option value="${esc(s.name)} (${esc(s.code)})">`).join("");
  return `<div id="peerBox"><h3>📊 종목 골라 비교 <span class="src">분기 확정 실적 · 티커나 종목명을 넣으면 선이 생겨요</span></h3><div class="card">
    <div class="seg" style="margin-bottom:6px">${Object.keys(PEER_SETS).map((k) => `<button data-set="${esc(k)}">${esc(k)}</button>`).join("")}</div>
    <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center">${cs.map((c) => `<span class="chip on" data-rm="${esc(c)}" role="button" title="빼기" style="background:${col[c]};border-color:${col[c]}">${esc(cmpName(c))} ✕</span>`).join("")}
      <input id="peerAdd" list="peerList" placeholder="+ 티커·종목명 (예: ORCL, 삼성전자)" style="min-width:12em;padding:4px 8px"><datalist id="peerList">${opts}</datalist></div>
    ${PICK_MISS ? `<div class="note src">‘${esc(PICK_MISS)}’ 는 자료가 없어요 — 보유·관심·공동 종목만 그릴 수 있어요.</div>` : ""}
    ${tags ? `<div style="margin-top:8px">${tags}</div>` : ""}
    <div class="qgrid" style="margin-top:6px">${charts || `<div class="note src">⏳ 종목별 분기 자료를 모으는 중이에요.</div>`}</div>
    <div class="note src">FCF = 영업현금흐름 − 설비투자(총액) · 아마존이 발표하는 FCF 는 설비 매각·보조금을 빼 줘서 조금 덜 나빠요 (26.3Q -$34.8B vs 회사 기준 -$33.5B) · 분기 이름 = 달력 분기 · 3년/5년/10년 탭으로 기간 바꾸기</div></div></div>`;
}
function compareHTML(span) {
  const D = CMPD || {}, cfg = D.cfg || {}, lq = (c) => D.longq?.[c] || {}, fx = (k) => D.fx_q?.[k];
  const keysOf = (...os) => [...new Set(os.flatMap((o) => Object.keys(o || {})))].sort().slice(span < 999 ? -span : 0);
  const box = (t, sub, body, note = "") => `<h3>${t} <span class="src">${sub}</span></h3><div class="card"><div class="qgrid">${body}</div>${note}</div>`;
  const wait = (what) => `<div class="note src">⏳ ${what} 자료를 모으는 중이에요 — 채워지면 그림이 나와요.</div>`;
  const opmOf = (rev, op) => rev.map((r, i) => (r && op[i] != null ? (op[i] / r) * 100 : null));
  const out = [cashHTML(), `<div class="seg cseg" style="margin:14px 0 10px">${LONG_TABS.map(([m, l]) => `<button data-cs="${m}" class="${m === span ? "on" : ""}">${l}</button>`).join("")}</div>`,
    peerHTML(span), CAPEX?.cos?.length ? `<div class="note" style="margin:10px 0">🏗 <a href="#industry">빅테크 CapEx(데이터센터 투자) 그림은 🏭 산업 탭 → 🤖 AI·빅테크 칸에 있어요</a> <span class="src">두 탭에 똑같이 있어서 한 곳으로 모음 (11/29)</span></div>` : ""];
  // 1) 메모리 3사 — 분기, 달러 (억원 ÷ (그 분기 평균 환율 × 10) = 십억 달러)
  const hy = lq("000660"), mu = lq("MU"), ds = cfg.samsung_ds || {}, kU = (v, k) => (v == null || !fx(k) ? null : v / (fx(k) * 10));
  const mk = keysOf(hy, mu, ds.rev);
  const mem = [
    { n: "SK하이닉스", rev: mk.map((k) => kU(hy[k]?.rev, k)), op: mk.map((k) => kU(hy[k]?.op, k)) },
    { n: "삼성전자 DS", rev: mk.map((k) => kU(ds.rev?.[k] != null ? ds.rev[k] * 1e4 : null, k)), op: mk.map((k) => kU(ds.op?.[k] != null ? ds.op[k] * 1e4 : null, k)) },
    { n: "마이크론", rev: mk.map((k) => (mu[k]?.rev != null ? mu[k].rev / 1e3 : null)), op: mk.map((k) => (mu[k]?.op != null ? mu[k].op / 1e3 : null)) },
  ].filter((x) => x.rev.some((v) => v != null));
  const S = (key, f = (x) => x[key]) => mem.map((x) => ({ n: x.n, v: f(x), col: CMP_COL[x.n] }));
  out.push(box("🧠 메모리 3사", "분기 · 달러(분기 평균 환율) · 삼성전자는 반도체(DS) 부문만",
    (mem.length ? lineChart({ t: "매출 ($B)", labels: mk, s: S("rev"), fl: usdB, zero: true, tick: (i) => shortQ(i, mk) })
      + lineChart({ t: "영업이익 ($B)", labels: mk, s: S("op"), fl: usdB, zero: true, tick: (i) => shortQ(i, mk) })
      + lineChart({ t: "영업이익률 (OPM)", labels: mk, s: S("opm", (x) => opmOf(x.rev, x.op)), fl: fPct, tick: (i) => shortQ(i, mk) }) : "") + mcapChart(D, span),
    (!ds.rev || !Object.keys(ds.rev).length ? wait("삼성전자 DS 부문") : "") + (Object.keys(mu).length < 12 ? wait("마이크론 10년 (SEC)") : "")));
  // 2) 낸드 — 회사가 따로 안 내서 증권가 추정 (블로그 그림에서 읽은 대략값)
  const NY = cfg.nand_y, NQ = cfg.nand_q;
  if (NY?.rev) {
    const ys = keysOf(...Object.values(NY.rev)), cs = Object.keys(NY.rev), yt = (i) => `'${String(ys[i]).slice(2)}`;
    const qk = keysOf(...Object.values(NQ?.rev || {})), qc = Object.keys(NQ?.rev || {});
    const ser = (src, ks, cs_, bar) => cs_.map((c) => ({ n: c, v: ks.map((k) => src[c]?.[k] ?? null), col: CMP_COL[c], bar }));
    const opmS = (src, ks, cs_) => cs_.map((c) => ({ n: c, v: ks.map((k) => (src.rev[c]?.[k] && src.op[c]?.[k] != null ? (src.op[c][k] / src.rev[c][k]) * 100 : null)), col: CMP_COL[c] }));
    out.push(box("💾 낸드 (NAND)", "조원 · 증권가 추정치",
      lineChart({ t: "연간 낸드 매출 (조원)", labels: ys, s: ser(NY.rev, ys, cs, true), fl: (v) => n(v, 0), tick: yt })
      + lineChart({ t: "연간 낸드 영업이익 (조원)", labels: ys, s: ser(NY.op, ys, cs, true), fl: (v) => n(v, 0), tick: yt })
      + lineChart({ t: "연간 낸드 영업이익률", labels: ys, s: opmS(NY, ys, cs), fl: fPct, tick: yt })
      + (qk.length ? lineChart({ t: "분기 낸드 매출 (조원)", labels: qk, s: ser(NQ.rev, qk, qc), fl: (v) => n(v, 0), zero: true, tick: (i) => shortQ(i, qk) })
        + lineChart({ t: "분기 낸드 영업이익 (조원)", labels: qk, s: ser(NQ.op, qk, qc), fl: (v) => n(v, 1), zero: true, tick: (i) => shortQ(i, qk) })
        + lineChart({ t: "분기 낸드 영업이익률", labels: qk, s: opmS(NQ, qk, qc), fl: fPct, tick: (i) => shortQ(i, qk) }) : ""),
      `<div class="note src">출처: ${esc(cfg.nand_src || "")}</div>`));
  }
  // 3) 빅테크 CapEx — 매출 대비 몇 %, 영업이익과 나란히
  const bt = (cfg.bigtech || []).map((c) => {
    const q = lq(c), ks = keysOf(q), capex = ks.map((k) => (q[k]?.capex != null ? q[k].capex / 1e3 : null)), rev = ks.map((k) => q[k]?.rev);
    if (capex.filter((v) => v != null).length < 3) return "";
    return lineChart({ t: `${cmpName(c)} CapEx · 매출 대비`, labels: ks, s: [{ n: "CapEx ($B)", v: capex, col: "var(--s1)", bar: true }, { n: "CapEx ÷ 매출", v: ks.map((k, i) => (rev[i] && capex[i] != null ? (capex[i] * 1e3 / rev[i]) * 100 : null)), col: "var(--warn)", right: true }], fl: usdB, fr: fPct, tick: (i) => shortQ(i, ks) })
      + lineChart({ t: `${cmpName(c)} CapEx vs 영업이익`, labels: ks, s: [{ n: "CapEx", v: capex, col: "var(--s1)" }, { n: "영업이익", v: ks.map((k) => (q[k]?.op != null ? q[k].op / 1e3 : null)), col: "var(--warn)" }], fl: usdB, zero: true, tick: (i) => shortQ(i, ks) });
  }).join("");
  out.push(box("🏗 회사별 CapEx 10년", "분기 · 달러 · 설비투자가 매출의 몇 %인지, 영업이익보다 빨리 느는지", bt, bt ? (Object.keys(lq("MSFT")).length < 12 ? wait("빅테크 10년 (SEC)") : "") : wait("빅테크 CapEx")));
  // 4) 클라우드 — AWS vs 구글 클라우드, 수주잔고(RPO)
  const aws = cfg.aws || {}, gc = cfg.gcloud || {}, rpo = cfg.rpo || {};
  const ck = keysOf(aws.rev, gc.rev), B = (o, k) => (o?.[k] != null ? o[k] / 1e3 : null);
  const ltm = (o, k) => { let s = 0, kk = k; for (let i = 0; i < 4; i++) { if (o?.[kk] == null) return null; s += o[kk]; kk = (+kk[3] === 1 ? `${String(+kk.slice(0, 2) - 1).padStart(2, "0")}.4Q` : `${kk.slice(0, 3)}${+kk[3] - 1}Q`); } return s; };
  let cl = cloudHTML(cfg);
  if (ck.length >= 3) {
    cl += lineChart({ t: "클라우드 매출 ($B) — 긴 흐름", labels: ck, s: CLOUDS.map(([k, nm], i) => ({ n: nm, v: ck.map((q) => B(cfg[k]?.rev, q)), col: KPI_COL[i] })), fl: usdB, zero: true, tick: (i) => shortQ(i, ck) })
      + lineChart({ t: "구글 클라우드 ÷ AWS 매출", labels: ck, s: [{ n: "비율", v: ck.map((k) => (aws.rev?.[k] && gc.rev?.[k] != null ? (gc.rev[k] / aws.rev[k]) * 100 : null)), col: "var(--s1)" }], fl: fPct, tick: (i) => shortQ(i, ck) })
      + lineChart({ t: "영업이익률 (OPM)", why: "애저·OCI 는 회사가 영업이익을 따로 안 줘요", labels: ck, s: [{ n: "AWS", v: ck.map((k) => (aws.rev?.[k] && aws.op?.[k] != null ? (aws.op[k] / aws.rev[k]) * 100 : null)), col: KPI_COL[0] }, { n: "구글 클라우드", v: ck.map((k) => (gc.rev?.[k] && gc.op?.[k] != null ? (gc.op[k] / gc.rev[k]) * 100 : null)), col: KPI_COL[2] }], fl: fPct, tick: (i) => shortQ(i, ck) });
  }
  const rc = Object.keys(rpo), rk = keysOf(...Object.values(rpo));
  if (rk.length >= 3) {
    const base = { AMZN: aws.rev, GOOG: gc.rev };  // 아마존은 AWS, 알파벳은 구글 클라우드 매출로 나눔 (잔고 대부분이 그 사업)
    const rev = (c) => base[c] || Object.fromEntries(Object.entries(lq(c)).map(([k, v]) => [k, v.rev]));
    cl += lineChart({ t: "수주잔고 RPO ($B)", why: "앞으로 매출이 될 계약 잔고", labels: rk, s: rc.map((c) => ({ n: cmpName(c), v: rk.map((k) => rpo[c]?.[k] ?? null), col: CMP_COL[c] })), fl: usdB, zero: true, tick: (i) => shortQ(i, rk) })
      + lineChart({ t: "RPO ÷ 최근 4분기 매출 (몇 년 치 일감)", why: "아마존 = AWS, 알파벳 = 구글 클라우드 매출로 나눔", labels: rk, s: rc.map((c) => ({ n: cmpName(c), v: rk.map((k) => { const l = ltm(rev(c), k); return l && rpo[c]?.[k] != null ? (rpo[c][k] * 1e3) / l : null; }), col: CMP_COL[c] })), fl: (v) => `${n(v, 1)}년`, tick: (i) => shortQ(i, rk) });
  }
  out.push(box("☁️ 클라우드", "분기 · 달러 · 회사 실적 보도자료", cl, cl ? "" : wait("AWS·구글 클라우드·수주잔고")));
  return out.join("") + `<div class="note src">${esc(D.updated_at || "")} 갱신 · 한국 = DART 분기보고서(최신 분기는 잠정실적), 미국 = SEC·야후 분기 재무제표 · 달러 환산 = 분기 평균 원/달러</div>`;
}
// ☁️ 4대 클라우드 (compare.yaml aws·azure·gcloud·oci, 백만 달러): 쌓은 막대(4곳 합) + 성장률 선(4곳 + 합계) — 비교 탭과 종목 상세(hi = 그 회사)
const CLOUDS = [["aws", "AWS", "AMZN"], ["azure", "애저", "MSFT"], ["gcloud", "구글 클라우드", "GOOG"], ["oci", "OCI", "ORCL"]];
function cloudHTML(cfg, hi) {
  const cs = CLOUDS.map(([k, nm, code], i) => ({ nm, code, col: KPI_COL[i], rev: cfg?.[k]?.rev || {}, est: cfg?.[k]?.est || [], yoy: cfg?.[k]?.yoy || {} }));
  const all = [...new Set(cs.flatMap((c) => Object.keys(c.rev)))].sort().filter((q) => cs.every((c) => c.rev[q] != null));
  const ks = all.slice(-9);
  if (ks.length < 2) return "";
  const yo = (o, q) => (o[qAgo(q)] ? (o[q] / o[qAgo(q)] - 1) * 100 : null), tot = Object.fromEntries(all.map((q) => [q, cs.reduce((a, c) => a + c.rev[q], 0)]));
  const last = ks.at(-1), ty = yo(tot, last), me = cs.find((c) => c.code === hi);
  const est = cs.filter((c) => c.est.some((q) => ks.includes(q))).map((c) => `${c.nm} ${c.est.filter((q) => ks.includes(q)).join("·")}`).join(" · ");
  let h = kpiStack({ t: "4대 클라우드 분기 매출 ($B)", u: "$B", s: cs.map((c) => ({ n: c.nm, v: Object.fromEntries(ks.map((q) => [q, c.rev[q] / 1e3])) })),
    tag: ty == null ? "" : ` <span class="qtag">${esc(last)} 합계 1년 전 대비 ${pct(ty, 0, true)}</span>`, why: "AWS·애저·구글 클라우드·OCI 를 쌓은 막대 — 위 숫자가 4곳 합계" })
    + lineChart({ t: "클라우드 매출 성장률 (YoY)", why: "4곳 모두 다시 빨라지는 중인지 · 검은 선 = 4곳 합계", labels: ks,
      s: [...cs.map((c) => ({ n: c.nm, v: ks.map((q) => c.yoy[q] ?? yo(c.rev, q)), col: c.col })), { n: "4곳 합계", v: ks.map((q) => yo(tot, q)), col: "var(--ink)" }], fl: fPct, tick: (i) => shortQ(i, ks) });
  if (me) {  // 종목 상세: 그 회사 클라우드 매출 막대 + 성장률 선 + 4곳 중 비중
    const mk = Object.keys(me.rev).sort().slice(-9);
    h = lineChart({ t: `${me.nm} 분기 매출 & 성장률`, labels: mk, s: [{ n: "매출 ($B)", v: mk.map((q) => me.rev[q] / 1e3), col: me.col, bar: true }, { n: "성장률 (YoY)", v: mk.map((q) => me.yoy[q] ?? yo(me.rev, q)), col: "var(--warn)", right: true }], fl: usdB, fr: fPct, tick: (i) => shortQ(i, mk) })
      + lineChart({ t: `4곳 합계 중 ${me.nm} 비중`, why: "점유율이 오르면 남보다 빨리 크는 중", labels: ks, s: [{ n: "비중", v: ks.map((q) => (me.rev[q] / tot[q]) * 100), col: me.col }], fl: fPct, tick: (i) => shortQ(i, ks) }) + h;
  }
  return h + `<div class="note src" style="grid-column:1/-1">추정 포함: ${esc(est || "없음")} · 애저는 25.3Q·26.3Q 만 회사 공시 금액(나머지는 회사 성장률로 거꾸로 계산) · OCI 는 오라클 6~8월 분기 = 3Q (증권사 그림은 9~11월을 3Q 로 써서 OCI 가 더 크게 보일 수 있어요)</div>`;
}
let CLOUD_CFG = null;
async function cloudBlock(code) {
  if (!CLOUDS.some((c) => c[2] === code)) return "";
  if (!CLOUD_CFG) { try { CLOUD_CFG = (await (await fetch("data/compare.json?t=" + encodeURIComponent(DASH.updated_at))).json())?.cfg || {}; } catch (_) { CLOUD_CFG = {}; } }
  const h = cloudHTML(CLOUD_CFG, code);
  return h ? `<h3>☁️ 클라우드 <span class="src">회사 실적 보도자료 · 분기 · 달러 · <a href="#compare">비교 탭에서 4곳 같이 보기 →</a></span></h3><div class="card"><div class="qgrid">${h}</div></div>` : "";
}
/* ---------- 실적발표(컨퍼런스콜) 요약: 분기 목록 → 누르면 자세한 요약, 맨 아래 '핵심만' (config/earnings.yaml) ---------- */
let EARNINGS = {}, IRCAL = { items: [] };
const IR_NOTE = { t: "노다지IR 컨콜공개 (전체 무료)", u: "https://contents.premium.naver.com/ystreet/irnote/contents" };  // 종목별 글은 earnings.yaml links 에
// 실적발표·컨퍼런스콜 일정 한 줄 (네이버 증권 IR 탭 / 미국은 야후)
function irWhen(e) {
  const d = new Date(e.when), dd = e.dday === 0 ? "오늘" : e.dday > 0 ? `D-${e.dday}` : `${-e.dday}일 전`;
  const t = e.time_unknown ? "" : ` ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return `<b>${esc(e.when.slice(5, 10).replace("-", "/"))}${t}</b> <span class="pill ${e.dday === 0 ? "red" : e.dday > 0 && e.dday <= 7 ? "yellow" : ""}">${dd}</span>`;
}
function irCalHTML() {
  const items = (IRCAL.items || []).filter((e) => e.dday >= -2 && e.dday <= 30 && earnOk(e.code));
  if (!items.length) return "";
  const gl = { 보유: "", 관심: " ⭐", 공동: " 🤝" };
  return `<details class="card" open style="margin-bottom:12px"><summary class="chart-title"><b>📅 실적발표·컨퍼런스콜 일정</b> <span class="src">${EARN_GRP === "공동" ? "공동자산" : EARN_GRP} · 앞으로 30일 · 네이버 증권 IR / 야후 · ${esc(IRCAL.updated_at || "")}</span></summary>
    <ul class="irl">${items.map((e) => `<li>${irWhen(e)} <a href="#stock/${esc(e.code)}">${esc(e.name)}</a>${gl[e.group] || ""} · ${esc(e.title || "")}${e.live ? " · 🔴 라이브" : ""}${e.segc ? ` · <a href="#stock/${esc(e.code)}">🎯 ${esc(e.segc)} 부문 예상</a>` : ""}${e.url ? ` · <a href="${esc(e.url)}" target="_blank" rel="noopener">IR 보기</a>` : ""}${e.script_url ? ` · <a href="${esc(e.script_url)}" target="_blank" rel="noopener">📜 실시간 자막</a>` : ""}</li>`).join("")}</ul></details>`;
}
// 🐣 쉬운 요약 (최근 3일 실적발표 easy + config/events.yaml 공시·촉매·전망 변화) — 11/5 부터 🧾 실적 발표 목록 안에 날짜순으로 (kqNewsHTML)
let EVENTS = [];
// 🧾 일회성 점검 (earnings.yaml once): 발표 이익 → 한 번만 있는 이익(+)·비용(−) → 빼면 실질 — 예상 상회·하회가 일회성 때문인지
function onceHTML(o) {
  if (!o) return "";
  return `<div class="kidbox" style="background:var(--warn-bg)">🧾 <b>일회성 점검</b> <span class="src">발표 숫자에 한 번만 있는 이익·비용이 얼마나 섞였나</span>
    <div style="margin-top:4px">발표 <b>${esc(o.rep || "-")}</b>${o.cons ? ` <span class="src">(예상 ${esc(o.cons)})</span>` : ""}</div>
    ${(o.items || []).length ? `<ul class="irl">${o.items.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
    <div>→ 일회성 빼면 <b>${esc(o.core || "확인 못 함")}</b>${o.say ? ` — ${esc(o.say)}` : ""}</div></div>`;
}
function earningsHTML(code, inline = false) {  // inline = 요약이 아직 없어 '🧾 최신 분기 실적' 카드 안에 일정 한 줄만
  const list = EARNINGS[code] || [];
  const ev = (IRCAL.items || []).find((e) => e.code === code && e.dday >= -7);
  const next = ev ? `<div class="note">📅 ${irWhen(ev)} ${esc(ev.title || "")}${ev.live ? " · 🔴 라이브 컨퍼런스콜" : ""}${ev.url ? ` · <a href="${esc(ev.url)}" target="_blank" rel="noopener">IR 보기</a>` : ""}${ev.script_url ? ` · <a href="${esc(ev.script_url)}" target="_blank" rel="noopener">📜 실시간 자막</a>` : ""}</div>` : "";
  // 네이버 발표 자막이 있는 발표만 '스크립트'가 있음 — 없는 발표(11/6 삼양·롯데쇼핑·LIG)는 저녁·아침 매일 점검이 공시·IR 자료·기사로 요약
  const how = ev?.script_url ? "발표가 끝나면 예약 작업이 네이버 발표 자막(스크립트)을 읽고 요약해서" : "지금은 네이버 발표 자막(스크립트)이 없어요 — 생기면 예약 작업이 자막을 읽고, 끝내 없으면 저녁 7시대·아침 8시대에 잠정실적 공시·IR 자료·기사로 요약해서";
  if (!list.length && inline) return next ? `${next}<div class="note src">📞 ${how} 바로 아래 📋 칸과 요약에 넣어요.</div>` : "";
  if (!list.length) return next ? `<h3>📞 실적발표</h3><div class="card">${next}<div class="note src">📞 ${how} 여기에 넣어요.</div></div>` : "";
  const top = (e, i) => `${onceHTML(e.once)}
      ${(e.explain || []).map((x) => `<div class="card" style="margin-top:8px;border:1px solid var(--s1)"><b>🔍 ${esc(x.t)}</b> <span class="src">${esc(x.src || "")}</span>
        ${(x.steps || []).map((s) => `<div style="margin-top:6px"><b>${esc(s.h)}</b><ul class="irl">${(s.lines || []).map((t) => `<li${t.startsWith("⚠") ? ' class="kid-warn"' : ""}>${esc(t)}</li>`).join("")}</ul></div>`).join("")}
        ${x.table ? `<div class="tbl-wrap"><table class="compact"><thead><tr>${x.table[0].map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${x.table.slice(1).map((r) => `<tr>${r.map((v, k) => `<td${k ? "" : ' style="text-align:left"'}>${esc(v)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>` : ""}
        ${x.kid ? `<div class="kidbox" style="margin-top:6px">🐣 ${esc(x.kid)}</div>` : ""}</div>`).join("")}
      ${i === 0 ? previewHTML(e.next) : ""}
      ${(e.easy || []).length ? `<div class="kidbox">🐣 <b>주린이를 위한 핵심 간단 요약</b><ul class="irl">${e.easy.map((x) => `<li${x.startsWith("⚠") ? ' class="kid-warn"' : ""}>${esc(x)}</li>`).join("")}</ul></div>` : ""}
      ${vsHTML(e)}`;
  const slim = (e, i) => `<details class="fvt"${i === 0 ? " open" : ""}><summary class="chart-title"><b>${esc(e.quarter)} 실적발표</b> <span class="src">${esc(e.date || "")} · 회사 설명·해석·질의응답은 위 📋 IR 칸 (같은 내용은 한 번만)</span></summary>
      ${top(e, i)}
      ${callDiffHTML({ ...e, qa: irSame(code, e.quarter).qa?.length ? null : e.qa }, e.diff_from || list[i + 1]?.quarter)}
      ${i === 0 && (e.links || []).length ? `<div class="note src">📎 다른 곳 컨콜 정리: ${e.links.map((l) => `<a href="${esc(l.u)}" target="_blank" rel="noopener">${esc(l.t)}</a>`).join(" · ")}</div>` : ""}
    </details>`;
  // 맨 위(최신) 분기만 펼침 → 🧭 바뀐 것 → 그 전 분기들은 접어 둠 (past: true 는 핵심만 짧게)
  // 📋 IR 칸이 있는 분기는 거기 없는 것만: 일회성·풀이·실적 vs 예상·가이던스·지난 콜과 달라진 점·말투 (뉴팩트·어닝콜 핵심·핵심만·자세히 보기·질의응답은 IR 칸과 같아서 뺌)
  const full = (e, i) => irSame(code, e.quarter) ? slim(e, i) : `<details class="fvt"${i === 0 ? " open" : ""}><summary class="chart-title"><b>${esc(e.quarter)} 실적발표</b> <span class="src">${esc(e.date || "")} ${esc(e.source || "")}</span></summary>
      ${top(e, i)}
      ${(e.facts || []).length ? `<div class="card" style="margin-top:8px;background:var(--surface-2)"><b>🆕 뉴팩트</b> <span class="src">이번 발표에서 새로 나온 사실</span><ul class="irl facts">${e.facts.map((x) => `<li${x.startsWith("⚠") ? ' class="kid-warn"' : ""}>${esc(x)}</li>`).join("")}</ul></div>` : ""}
      ${callDiffHTML(e, e.diff_from || list[i + 1]?.quarter)}
      ${keysHTML(e)}
      ${e.transcript ? `<div class="note">📜 <a href="${esc(e.transcript)}" target="_blank" rel="noopener">발표 자막 원문 보기 (발표·질의응답 전체)</a></div>` : ""}
      ${i === 0 ? `<div class="note">📎 다른 곳 컨콜 정리: ${[...(e.links || []), IR_NOTE].map((l) => `<a href="${esc(l.u)}" target="_blank" rel="noopener">${esc(l.t)}</a>`).join(" · ")} <span class="src">(원문은 그곳에서 · 여기엔 우리 말로 짧게만)</span></div>` : ""}
      ${(e.short || []).length ? `<div class="warnbox" style="margin-top:6px"><b>⚡ 핵심만</b><ul class="irl">${e.short.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""}
      <details class="fvt"><summary class="chart-title">📄 자세히 보기</summary><div class="note" style="white-space:pre-wrap;line-height:1.7">${esc(e.body || "")}</div></details>
    </details>`;
  // 👥 개인투자자 분위기 (earnings.yaml 맨 위 분기 crowd: {v 한 단어, lines}) — 자동 추정(시장 기대감) 옆에 사용자가 본 분위기
  const cr = list[0]?.crowd, crowd = cr ? `<div class="warnbox" style="margin-top:6px;background:var(--bad-bg);color:var(--bad-ink)">👥 <b>개인투자자 분위기: ${esc(cr.v || "")}</b> <span class="src">(사용자 판단 · ${esc(list[0].quarter)})</span>
    <ul class="irl">${(cr.lines || []).map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : "";
  return `<h3>📞 실적발표 요약 <span class="src">${list.length}개 분기 · 맨 위만 펼쳐져 있어요</span></h3><div class="card">${next}${moodHTML(DASH.stocks.find((s) => s.code === code))}${crowd}
    ${full(list[0], 0)}
    ${trendHTML(list.find((e) => e.trend)?.trend)}
    ${list.slice(1).map((e, j) => (e.past ? pastCallHTML(e) : full(e, j + 1))).join("")}
  </div>`;
}
// 🧭 컨퍼런스콜마다 바뀐 것 (earnings.yaml 맨 위 분기의 trend): 태도 흐름 + 돈 쓰는 방향 — 지난 분기들(접힘) 바로 위에 펼쳐서
function trendHTML(t) {
  if (!t) return "";
  return `<div class="card" style="margin-top:8px;background:var(--surface-2)"><b>🧭 컨퍼런스콜마다 바뀐 것</b> <span class="src">${esc(t.span || "")} · 회사 태도와 돈 쓰는 방향</span>
    ${(t.lines || []).length ? `<ul class="irl">${t.lines.map((x) => `<li${x.startsWith("⚠") ? ' class="kid-warn"' : ""}>${esc(x)}</li>`).join("")}</ul>` : ""}
    ${(t.tone || []).length ? `<div class="tbl-wrap" style="margin-top:6px"><table class="compact"><thead><tr><th style="text-align:left">분기</th><th>태도</th><th style="text-align:left">왜</th></tr></thead><tbody>
      ${t.tone.map((x) => `<tr><td style="text-align:left"><b>${esc(x.q)}</b></td><td>${voiceTag(x.v)}</td><td style="text-align:left;white-space:normal;min-width:12em" class="src">${esc(x.why || "")}</td></tr>`).join("")}</tbody></table></div>` : ""}
    ${(t.money || []).length ? `<div style="margin-top:6px"><b>💰 돈 쓰는 방향</b> <span class="src">주주환원·자사주·설비투자·M&A·증설</span><ul class="irl">${t.money.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""}</div>`;
}
// 지난 분기 실적발표 (past: true) — 핵심만, 접어 둠
function pastCallHTML(e) {
  return `<details class="fvt"><summary class="chart-title"><b>${esc(e.quarter)} 실적발표</b> ${voiceTag(e.tone)} <span class="src">${esc(e.date || "")} ${esc(e.source || "")}</span></summary>
    ${e.tone_why ? `<div class="note src">태도: ${esc(e.tone_why)}</div>` : ""}
    ${(e.easy || []).length ? `<div class="kidbox">🐣 <b>핵심</b><ul class="irl">${e.easy.map((x) => `<li${x.startsWith("⚠") ? ' class="kid-warn"' : ""}>${esc(x)}</li>`).join("")}</ul></div>` : ""}
    ${(e.money || []).length ? `<div class="note"><b>💰 돈 쓰는 방향</b><ul class="irl">${e.money.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""}
    ${(e.links || []).length ? `<div class="note src">📎 ${e.links.map((l) => `<a href="${esc(l.u)}" target="_blank" rel="noopener">${esc(l.t)}</a>`).join(" · ")}</div>` : ""}
  </details>`;
}
// 🔄 바로 이전 컨콜과 달라진 점 (diff) · 🎙 말투·뉘앙스 (voice) · 🙊 안 나온 것 (miss) · 📞 비공개 행사 (ndr) — earnings.yaml
const DIFF_T = { good: ["▲ 좋아짐", ""], bad: ["▼ 나빠짐", "bad"], same: ["= 그대로", "muted"], new: ["🆕 새로", "warn"], gone: ["🙊 말 안 함", "bad"], num: ["🔢 계산", "warn"] };
const VOICE_T = { 확신: ["💪 확신", ""], 보수: ["🛡 보수적", "muted"], 조건부: ["🤔 조건부", "warn"], 애매: ["🌫 애매", "warn"], 회피: ["🙈 피함", "bad"], 미룸: ["⏳ 나중에", "warn"] };
const voiceTag = (k) => { if (!k) return ""; const [t, c] = VOICE_T[k] || [k, "warn"]; return `<span class="qtag ${c}" style="white-space:nowrap">${esc(t)}</span>`; };
function callDiffHTML(e, prevQ) {
  const tag = (m, k) => { const [t, c] = m[k] || [k || "", "warn"]; return `<span class="qtag ${c}" style="white-space:nowrap">${esc(t)}</span>`; };
  const out = [];
  if ((e.diff || []).length) out.push(`<div class="card" style="margin-top:8px;background:var(--surface-2)"><b>🔄 바로 이전 컨콜과 달라진 점</b> <span class="src">${esc(prevQ || "지난 콜")} → ${esc(e.quarter)} · 같은 질문에 숫자·말이 어떻게 바뀌었나</span>
    <div class="tbl-wrap"><table class="compact"><thead><tr><th style="text-align:left">항목</th><th style="text-align:left">${esc(prevQ || "지난 콜")}</th><th style="text-align:left">${esc(e.quarter)}</th><th></th></tr></thead><tbody>
    ${e.diff.map((x) => `<tr><td style="text-align:left"><b>${esc(x.k)}</b></td><td style="text-align:left;white-space:normal;min-width:9em" class="src">${esc(x.b || "-")}</td>
      <td style="text-align:left;white-space:normal;min-width:11em">${esc(x.a || "-")}${x.note ? `<div class="src">${esc(x.note)}</div>` : ""}</td><td>${tag(DIFF_T, x.t)}</td></tr>`).join("")}</tbody></table></div></div>`);
  if ((e.voice || []).length) out.push(`<div class="card" style="margin-top:8px;background:var(--surface-2)"><b>🎙 말투·뉘앙스</b> <span class="src">확신 있게 말했나, 조건을 달았나, 흐렸나, 피했나 (자막 원문 기준)</span>
    ${e.voice.map((x) => `<div style="margin-top:6px">${tag(VOICE_T, x.v)} <b>${esc(x.k)}</b>${x.q ? ` <span class="src">“${esc(x.q)}”</span>` : ""}${x.note ? `<div class="src" style="margin-left:18px">→ ${esc(x.note)}</div>` : ""}</div>`).join("")}</div>`);
  // 💬 질의응답 (사용자 2026-11-02, 주식봇 방식에서 배움): Q번호 · 질문 (증권사) → 답 한 줄 + 우리 말투 표시 — 질문이 어디에 몰렸나 = 시장의 걱정거리
  if ((e.qa || []).length) out.push(`<div class="card" style="margin-top:8px;background:var(--surface-2)"><b>💬 질의응답 ${e.qa.length}개</b> <span class="src">애널리스트가 물은 것 → 회사 답 · 꼬리표 = 답할 때 말투${e.qa_u ? ` · <a href="${esc(e.qa_u)}" target="_blank" rel="noopener">주식봇 요약·전문</a>` : ""}</span>
    ${e.qa.map((x, i) => `<div style="margin-top:6px"><b>Q${i + 1}. ${esc(x.q)}</b>${x.f ? ` <span class="src">(${esc(x.f)})</span>` : ""} ${voiceTag(x.v)}<div style="margin-left:18px">→ ${esc(x.a)}</div></div>`).join("")}</div>`);
  if ((e.miss || []).length) out.push(`<div class="warnbox" style="margin-top:8px"><b>🙊 이번 콜에서 안 나온 것</b> <span class="src">질문도 회사 설명도 없었던 것 — 빠진 말도 신호예요</span><ul class="irl">${e.miss.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>`);
  if ((e.ndr || []).length) out.push(`<div class="card" style="margin-top:8px;border:1px dashed var(--axis)"><b>📞 비공개 행사 (NDR·그룹콜)</b> <span class="src">원문이 공개되지 않아 기사·리포트로 알려진 것만</span>
    ${e.ndr.map((x) => `<div style="margin-top:6px"><span class="qtag">${esc(x.d || "")}</span> <b>${esc(x.t)}</b>${(x.lines || []).map((l) => `<div class="src" style="margin-left:18px">· ${esc(l)}</div>`).join("")}${x.after ? `<div style="margin-left:18px">📉 그 뒤 주가: ${esc(x.after)}</div>` : ""}${x.raw ? `<div style="margin-left:18px">${rawHTML(x.raw)}</div>` : ""}${(x.u || []).length ? `<div class="src" style="margin-left:18px">출처: ${x.u.map((s) => `<a href="${esc(s.u)}" target="_blank" rel="noopener">${esc(s.t)}</a>`).join(" · ")}</div>` : ""}</div>`).join("")}</div>`);
  return out.join("");
}
// 🌡 시장 기대감 (자동 · 참고용): 기대가 높으면 좋은 실적에도 '기대 미달'로 빠질 수 있어요 (예: 아마존 3Q26)
// 3가지 신호를 +1(기대 높임) / 0 / -1(기대 낮춤)로 더함: 최근 3개월 주가 · PER 10년 밴드 위치 · 내년 EPS 예상치 90일 변화
function moodHTML(c) {
  if (!c) return "";
  const cl = (c.chart?.close || []).filter((v) => v != null), r3 = cl.length > 64 ? (cl.at(-1) / cl.at(-64) - 1) * 100 : null;
  const bp = c.band_pos, rv = c.tbl?.eps_rev90;
  const sig = [
    r3 == null ? null : [r3 >= 15 ? 1 : r3 <= -10 ? -1 : 0, `최근 3개월 주가 ${pct(r3, 0, true)}`],
    bp == null ? null : [bp >= 80 ? 1 : bp <= 20 ? -1 : 0, `PER 10년 밴드 ${n(bp, 0)}% 위치${bp >= 80 ? " (비싼 편)" : bp <= 20 ? " (싼 편)" : ""}`],
    rv == null ? null : [rv >= 5 ? 1 : rv <= -5 ? -1 : 0, `증권사가 본 내년 이익(EPS)이 3달 전보다 ${n(Math.abs(rv), 1)}% ${rv >= 0 ? "올라감" : "내려감"}`],  // 사용자 11/5: '90일 새 -4.4%' 가 무슨 말인지 모르겠다
  ].filter(Boolean);
  if (!sig.length) return "";
  const s = sig.reduce((a, [v]) => a + v, 0), t = s >= 2 ? "🔥 높음" : s <= -2 ? "🧊 낮음" : "🙂 보통";
  return `<div class="note">🌡 <b>시장 기대감 ${t}</b> <span class="src">(자동 추정 · 참고용)</span> ${sig.map(([v, x]) => `<span class="qtag">${v > 0 ? "▲" : v < 0 ? "▼" : "·"} ${esc(x)}</span>`).join(" ")}
    <div class="src">기대가 높으면(주가가 이미 많이 오름 · 비싼 편 · 예상치가 빠르게 오름) 좋은 실적에도 ‘기대 미달’로 빠질 수 있고, 낮으면 무난한 실적에도 오를 수 있어요.</div></div>`;
}
// 🔮 다음 분기 부문별 추정 (earnings.yaml 최신 분기의 next) — 내가 세운 추정과 근거, 발표 뒤 맞았는지 확인용 (추천 아님)
function previewHTML(x) {
  if (!x) return "";
  return `<div class="card" style="margin-top:8px;border:1px dashed var(--axis)"><b>🔮 ${esc(x.q || "다음 분기")} 부문별 추정</b> <span class="src">Claude 추정 · 근거를 보고 직접 검증해 보세요 (회사 가이던스·지난 흐름 기준, 추천 아님)</span>
    ${x.mood ? `<div style="margin-top:4px">🌡 발표 전 기대감: <b>${esc(x.mood)}</b>${x.mood_why ? ` <span class="src">— ${esc(x.mood_why)}</span>` : ""}</div>` : ""}
    <div class="tbl-wrap"><table class="compact"><thead><tr><th style="text-align:left">부문</th><th>매출</th><th>영업이익</th><th style="text-align:left">근거</th></tr></thead><tbody>
      ${(x.segs || []).map((r) => `<tr><td style="text-align:left"><b>${esc(r.n)}</b></td><td>${esc(r.rev || "-")}</td><td>${esc(r.op || "-")}</td><td style="text-align:left;white-space:normal;min-width:14em" class="src">${esc(r.why || "")}</td></tr>`).join("")}
    </tbody></table></div>
    ${(x.check || []).length ? `<div style="margin-top:6px"><b>✅ 발표 때 확인할 것</b><ul class="irl">${x.check.map((t) => `<li>${esc(t)}</li>`).join("")}</ul></div>` : ""}</div>`;
}
// 📋 실적 vs 예상(컨센서스) · 가이던스 · 발표 뒤 주가 — earnings.yaml vs / guide / after (u 단위: "$B"·"$"·"%"·"조", n 많고 적음이 좋고 나쁨이 아닌 항목, b 판정 직접)
function vsHTML(e) {
  if (!(e.vs || []).length && !(e.guide || []).length && !e.after && !(e.guide_note || []).length) return "";
  const F = (v, u) => (v == null || v === "" ? "-" : typeof v === "string" ? esc(v)
    : (u?.startsWith("$") ? "$" : "") + Number(v).toLocaleString("ko-KR", { maximumFractionDigits: 2 }) + (u?.startsWith("$") ? u.slice(1) : u || ""));
  const TAG = { 상회: '<span class="qtag">상회</span>', 하회: '<span class="qtag bad">하회</span>' };
  const row = (x) => {
    const num = typeof x.a === "number" && typeof x.e === "number" && x.e !== 0;
    const diff = !num ? "" : x.u === "%" ? `${x.a - x.e >= 0 ? "+" : ""}${(x.a - x.e).toFixed(1)}%p` : pct((x.a / x.e - 1) * 100, 1, true);
    const tag = x.b ? TAG[x.b] || `<span class="src">${esc(x.b)}</span>` : !num ? ""
      : x.n ? `<span class="src">${x.a > x.e ? "예상보다 많음" : "예상보다 적음"}</span>` : TAG[x.a >= x.e ? "상회" : "하회"];
    return `<tr><td style="text-align:left">${esc(x.k)}</td><td><b>${F(x.a, x.u)}</b></td><td>${F(x.e, x.u)}</td><td>${diff}</td><td>${tag}</td></tr>`;
  };
  const tbl = (rows, ah) => (rows || []).length ? `<div class="tbl-wrap"><table class="compact"><thead><tr><th style="text-align:left">항목</th><th>${ah}</th><th>예상</th><th>차이</th><th></th></tr></thead><tbody>${rows.map(row).join("")}</tbody></table></div>` : "";
  const up = /^\+/.test(e.after || "");
  return `<div class="card" style="margin-top:8px"><b>📋 실적 vs 예상</b>${e.after ? ` <span class="qtag ${up ? "" : "bad"}">발표 뒤 주가 ${esc(e.after)}</span>` : ""}
    ${tbl(e.vs, "실적")}${(e.guide || []).length ? `<div style="margin-top:6px"><b>🧭 가이던스</b> <span class="src">회사가 내놓은 앞으로 전망</span></div>${tbl(e.guide, "회사 전망")}` : ""}
    ${(e.guide_note || []).length ? `<div class="note" style="margin-top:6px">💬 <b>가이던스 읽는 법</b><ul class="irl">${[].concat(e.guide_note).map((t) => `<li${t.startsWith("⚠") ? ' class="kid-warn"' : ""}>${esc(t)}</li>`).join("")}</ul></div>` : ""}</div>`;
}
function preLoad(code) { try { return JSON.parse(localStorage.getItem("pre:" + code) || "{}"); } catch (_) { return {}; } }
function preSave(code, v) { try { localStorage.setItem("pre:" + code, JSON.stringify(v)); } catch (_) {} }
function precheckHTML(d) {
  const c = d.card, a = preLoad(c.code), p = c.pre || {}, s = smData(c), prof = PROFILES[c.code];
  const field = ([k, q, t]) => {
    const v = a[k] ?? "";
    let input;
    if (t === "text") input = `<textarea data-k="${k}" rows="2" placeholder="메모">${esc(v)}</textarea>`;
    else if (t === "ox") input = `<div class="oxs" data-k="${k}">${["O", "△", "X"].map((x) => `<button data-v="${x}" class="${v === x ? "on" : ""}">${x}</button>`).join("")}</div>`;
    else if (t.startsWith("sel:")) input = `<select data-k="${k}" class="sel"><option value="">선택</option>${t.slice(4).split("|").map((x) => `<option ${v === x ? "selected" : ""}>${esc(x)}</option>`).join("")}</select>`;
    else input = `<div class="chks" data-k="${k}">${t.slice(4).split("|").map((x) => `<label><input type="checkbox" value="${esc(x)}" ${(v || []).includes(x) ? "checked" : ""}> ${esc(x)}</label>`).join("")}</div>`;
    // 자동 힌트
    let hint = "";
    if (k === "china" && prof?.revenue_geo) { const cn = prof.revenue_geo.items.find((x) => /중국|China|홍콩|대만/.test(x.name)); if (cn) hint = `매출 중 ${esc(cn.name)} ${n(cn.pct, 0)}%`; }
    if (k === "leader" && c.mdd) hint = `사상 최고가 대비 ${pct(c.mdd.dd, 0)} · 10년 밴드 ${c.band_pos == null ? "-" : n(c.band_pos, 0) + "%"} 위치`;
    if (k === "earn") { const e = nextEvent(s); if (e) hint = `다음 이벤트: ${esc(e.date)} ${esc(e.what)}`; }
    if (k === "target" && c.scen) hint = `Base ${money(c.scen.base, c.currency)} · Bull ${money(c.scen.bull, c.currency)}${c.us_tpl?.tipranks ? ` · ${esc((c.us_tpl.tipranks.src || "TipRanks").split(" ·")[0])} 평균 $${n(c.us_tpl.tipranks.avg, 0)}` : ""}`;
    if (k === "narrative") hint = "셋 다 맞아야 진짜 내러티브 (예: AI는 셋 다, 코로나 때 나이키는 셋 다 놓침) · 한 테마에 80%를 둬도 20~30%는 다음 테마를 찾아보기";
    if (k === "why" && prof?.one_liner) hint = `참고(조사): ${esc(prof.one_liner)}`;
    return `<div class="preq"><div class="preq-q">${esc(q)}</div>${hint ? `<div class="note src">💡 ${hint}</div>` : ""}${input}</div>`;
  };
  const auto = [];
  if (p.equity) auto.push(`${badge(p.equity.down_years.length ? "△" : "O")} 자본총계(BPS) ${p.equity.from}~${p.equity.to}년 연평균 ${pct(p.equity.cagr, 1, true)}${p.equity.down_years.length ? ` · 줄어든 해 ${p.equity.down_years.join(", ")}` : " · 매년 늘었음"}`);
  if (p.peak) auto.push(`${badge(p.peak.flag ? "△" : "O")} 이익 피크아웃 신호: EPS 성장 ${p.peak.y[0]}→${p.peak.y[1]} ${pct(p.peak.g1, 0, true)}, ${p.peak.y[1]}→${p.peak.y[2]} ${pct(p.peak.g2, 0, true)}${p.peak.flag ? " (성장이 크게 꺾임)" : ""}`);
  if (p.dilution) auto.push(`${badge(p.dilution.length ? "X" : "O")} 최근 1년 주식 수 늘리는 공시(유상증자·CB·BW): ${p.dilution.length ? p.dilution.map((x) => `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.date)} ${esc(x.name)}</a>`).join(", ") : "없음"}`);
  if (c.mdd) auto.push(`${badge(c.mdd.dd > -5 ? "△" : "O")} 전고점: ${c.mdd.dd > -5 ? "사상 최고가 근처 (돌파 시도 구간)" : `사상 최고가보다 ${pct(c.mdd.dd, 0)} 아래`}`);
  const filled = PRE_Q.flatMap((g) => g[1]).filter(([k]) => a[k] && (a[k].length ?? 1)).length;
  const total = PRE_Q.flatMap((g) => g[1]).length;
  return `<h3>✅ 매수 전 최종 점검 <span class="src">${filled} / ${total} 작성</span></h3><div class="card" id="precheck" data-code="${esc(c.code)}">
    <div class="note src">내 엑셀 '기업분석 3단계 Q&A'·재파 체크리스트에서 다른 체크리스트(점수·프로필·소몽)와 겹치는 건 빼고 남긴 질문이에요. 적은 답은 <b>이 휴대폰(브라우저)에만</b> 저장돼요.</div>
    ${auto.length ? `<div class="chart-title" style="margin-top:10px"><b>자동 확인</b></div>${auto.map((x) => `<div class="note">${x}</div>`).join("")}` : ""}
    ${PRE_Q.map(([g, qs]) => `<div class="chart-title" style="margin-top:12px"><b>${g}</b></div>${qs.map(field).join("")}`).join("")}
  </div>`;
}
function wirePrecheck() {
  const box = $("#precheck");
  if (!box) return;
  const code = box.dataset.code;
  const save = () => {
    const v = {};
    box.querySelectorAll("textarea, select").forEach((x) => { if (x.value) v[x.dataset.k] = x.value; });
    box.querySelectorAll(".oxs").forEach((x) => { const on = x.querySelector("button.on"); if (on) v[x.dataset.k] = on.dataset.v; });
    box.querySelectorAll(".chks").forEach((x) => { const c = [...x.querySelectorAll("input:checked")].map((i) => i.value); if (c.length) v[x.dataset.k] = c; });
    preSave(code, v);
  };
  box.addEventListener("input", save);
  box.addEventListener("change", save);
  box.addEventListener("click", (e) => {
    const b = e.target.closest(".oxs button"); if (!b) return;
    b.parentElement.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b && !x.classList.contains("on")));
    save();
  });
}

/* ---------- 점수 체크리스트 탭 ---------- */
let SCORE_MKT = "전체";
const SC_GO = { 보유: 0, 관심: 1, 공동: 2 }, SC_G = ["💼 보유", "⭐ 관심", "🤝 공동자산", "그 밖"], scGo = (c) => SC_GO[c.group] ?? 3;
function scoreColor(v) { return v == null ? "na" : v >= 80 ? "green" : v >= 60 ? "yellow" : "red"; }
function renderScore() {
  if (!DASH) return;
  const mk = ["전체", "한국", "미국"];
  $("#scoreMkt").innerHTML = mk.map((x) => `<button data-m="${x}" class="chip ${x === SCORE_MKT ? "on" : ""}">${x}</button>`).join("");
  const list = DASH.stocks.filter((c) => c.score && (SCORE_MKT === "전체" || (SCORE_MKT === "미국") === (c.market === "US")))
    .sort((a, b) => scGo(a) - scGo(b) || (b.score.total ?? -1) - (a.score.total ?? -1));  // 사용자 12/5 "보유 → 관심 → 공동 → 나머지", 묶음 안은 점수 높은 순
  const head = (c, i) => (i && scGo(list[i - 1]) === scGo(c) ? "" : `<h3 style="grid-column:1/-1;margin:${i ? 14 : 4}px 0 0">${SC_G[scGo(c)]} <span class="src">${list.filter((x) => scGo(x) === scGo(c)).length}종목 · 점수 높은 순</span></h3>`);
  $("#scoreCards").innerHTML = list.map((c, i) => {
    const s = c.score;
    const bars = s.sections.map((x) => `<div class="sbar"><span>${esc(x.name.replace(" (직접 입력)", ""))}</span><i><b style="width:${x.max ? (x.got / x.max) * 100 : 0}%"></b></i>
      <em>${x.max ? `${x.got}/${x.max}` : "입력 전"}</em></div>`).join("");
    const detail = s.sections.map((x) => `<div class="chart-title" style="margin-top:10px"><b>${esc(x.name)}</b> <span class="src">${x.max ? `${x.got} / ${x.max}점` : "점수 없음"}</span></div>
      <table class="compact" style="width:100%"><tbody>${x.rows.map((r) => `<tr><td>${esc(r.item)}<br><span class="src">${esc(r.why || "")}</span></td>
        <td style="text-align:right;font-weight:700">${r.pt == null ? '<span class="src">-</span>' : r.pt + "점"}</td></tr>`).join("")}</tbody></table>`).join("");
    return `${head(c, i)}<div class="card score-card">
      <div class="row1" style="display:flex;justify-content:space-between;align-items:baseline;gap:8px">
        <span style="font-weight:700;font-size:17px">${esc(c.name)} <span class="src">${esc(c.industry || "")}</span></span>
        <span class="verdict ${scoreColor(s.total)}" style="font-size:26px">${s.total == null ? "N/A" : n(s.total, 0)}<span class="src" style="font-size:12px"> / 100</span></span></div>
      <div class="sub">${s.got} / ${s.max}점 · ${s.manual ? "직접 입력 항목 포함" : "자동 계산 항목만 (비즈니스 모델 등은 checklist.yaml 에 입력하면 더해져요)"}</div>
      ${bars}
      ${s.memo ? `<div class="memo">📝 ${esc(s.memo)}</div>` : ""}
      <details class="fvt"><summary class="chart-title" style="margin-top:8px">항목별 점수 보기</summary>${detail}
        <div class="note src">각 항목 10점 만점 · 기준: PER·PBR 은 지금 배수 ÷ 그 종목의 과거 평균, PEG 는 1 아래가 좋음(린치), 부채비율 50% 이하 10점 ~ 400% 넘으면 1점, 유동비율 200% 이상 10점 등 · 재무제표는 야후 연간 실적</div></details>
      <div class="note"><a href="#stock/${esc(c.code)}">상세 화면 →</a></div>
    </div>`;
  }).join("") || `<div class="empty">점수 데이터가 아직 없어요 (다음 갱신 후 나와요).</div>`;
}
$("#scoreMkt")?.addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; SCORE_MKT = b.dataset.m; renderScore(); });

/* ---------- 3. 종목 상세 ---------- */
const PERIODS = [["all", "역사적"], ["10y", "10년"], ["5y", "5년"]];

function bandBlock(id, band, kind) {
  const tabs = PERIODS.filter(([k]) => band.periods[k]).map(([k, l], i) => `<button data-p="${k}" class="${i === 1 || (i === 0 && !band.periods["10y"]) ? "on" : ""}">${l}</button>`).join("");
  return `<div class="seg" id="${id}-seg">${tabs}</div>
    <div class="chart-box tall"><canvas id="${id}"></canvas></div>
    <div id="${id}-legend"></div><div class="note" id="${id}-stats"></div>`;
}
function drawBand(id, band, kind, period) {
  const C = themeColors();
  const st = band.periods[period] || band.periods.all;
  const i0 = period === "all" ? 0 : band.dates.findIndex((d) => d >= st.from);
  const dates = band.dates.slice(i0);
  const unit = kind === "DIV" ? "%" : "배";
  let ds;
  let fmt = (v) => n(v) + "원";
  let yfmt = (v) => (v >= 10000 ? n(v / 10000, 0) + "만" : n(v));
  if (kind === "DIV") {
    const y = band.mult.slice(i0);
    ds = [
      { label: "배당수익률", data: y, borderColor: C.s1 },
      { label: `상단 ${n(st.high, 2)}%`, data: y.map(() => st.high), borderColor: C.s4, borderDash: [6, 4] },
      { label: `평균 ${n(st.avg, 2)}%`, data: y.map(() => st.avg), borderColor: C.s2, borderDash: [6, 4] },
      { label: `하단 ${n(st.low, 2)}%`, data: y.map(() => st.low), borderColor: C.s3, borderDash: [6, 4] },
    ];
    fmt = (v) => n(v, 2) + "%"; yfmt = (v) => v.toFixed(1) + "%";
  } else {
    const base = band.base.slice(i0);
    ds = [
      { label: "수정주가", data: band.price.slice(i0), borderColor: C.s1 },
      { label: `상단 ${n(st.high, 2)}${unit}`, data: base.map((b) => b * st.high), borderColor: C.s4, borderDash: [6, 4] },
      { label: `평균 ${n(st.avg, 2)}${unit}`, data: base.map((b) => b * st.avg), borderColor: C.s2, borderDash: [6, 4] },
      { label: `하단 ${n(st.low, 2)}${unit}`, data: base.map((b) => b * st.low), borderColor: C.s3, borderDash: [6, 4] },
    ];
  }
  makeChart(document.getElementById(id), dates, ds, { fmt, yfmt });
  $(`#${id}-legend`).innerHTML = legend(ds.map((d) => [d.label, d.borderColor, !!d.borderDash]));
  const cur = band.mult[band.mult.length - 1];
  const nm = kind === "DIV" ? "배당수익률" : kind;
  $(`#${id}-stats`).innerHTML =
    `현재 ${nm} <b>${n(cur, 2)}${unit}</b> · 평균 ${n(st.avg, 2)}${unit} · 하단 ${n(st.low, 2)} · 상단 ${n(st.high, 2)} (최저 ${n(st.min, 2)} / 최고 ${n(st.max, 2)}) · 밴드 위치 <b>${n(st.pos, 0)}%</b>
    <br><span class="src">기간 ${esc(st.from)} ~ · 주간 종가 기준 · ${band.basis !== "forward" ? "직전 연도 확정 실적 사용" : kind === "PBR" ? "<b>그해 BPS</b>: 각 시점의 그해 BPS(올해는 추정치)로 계산 · BPS 가 빨리 늘 때 PBR 이 부풀지 않게" : "<b>선행 PER</b>: 각 시점의 1년 뒤 실적(최근은 추정치)으로 계산"} · 하단/상단 = 하위 ${DASH.settings.band.low_pct}% / 상위 ${100 - DASH.settings.band.high_pct}% 지점</span>`;
}
function wireBand(id, band, kind) {
  const seg = document.getElementById(`${id}-seg`);
  const first = seg.querySelector("button.on") || seg.querySelector("button");
  drawBand(id, band, kind, first.dataset.p);
  seg.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    seg.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    drawBand(id, band, kind, b.dataset.p);
  });
}
function matrixTable(rows, cols, price, rowHead, what, cur) {
  const near = (v) => v && Math.abs(v / price - 1) < 0.05;
  return `<div class="tbl-wrap"><table><thead><tr><th>${esc(rowHead)}</th>${cols.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>
    ${rows.map((r) => `<tr><td>${esc(r.label)} <span class="src">${r.mult == null ? "" : n(r.mult, 2) + "배"}</span></td>${cols.map((c) => {
      const v = r.cells[c];
      if (v == null) return "<td>N/A</td>";
      const up = (v / price - 1) * 100;
      return `<td class="${up >= 0 ? "cheap" : "dear"} ${near(v) ? "near" : ""}">${n(v)}<br><span class="src">${pct(up, 0, true)}</span></td>`;
    }).join("")}</tr>`).join("")}</tbody></table></div>
    <div class="note">칸 아래 %는 ${what ? `현재 ${what} ${n(price, 2)}` : `현재가 ${money(price, cur)}`} 대비 차이 (초록 = 지금보다 높음, 빨강 = 낮음). 파란 테두리 = 지금과 5% 이내.</div>`;
}

/* ---------- 네이버 증권식 PER·PBR 밴드차트 ----------
   선 = 그 달의 EPS(BPS) × 배수 4개. Y년 실적(추정치 포함)은 Y년 12월 말에 놓고 달마다 직선으로 이어
   네이버(와이즈리포트)와 같은 값이 나온다 (기아 2028/06/30 = 27E·28E 를 6:6 으로 섞은 값으로 확인).
   미래는 마지막 추정 연도의 9월 30일까지 (네이버와 같음). 배수 = 보는 기간 배수의 하위 10% ~ 상위 10% 를 4등분. */
// 밴드 선 색: 눈이 덜 아프게 너무 밝은 연두·주황 대신 차분하고 서로 잘 구분되는 색 (아래 배수 → 위 배수) · 12MF PER 밴드도 같은 색
const BAND_COL = ["#7b8494", "#2e8b57", "#c98a12", "#c0392b", "#7d5ba6"];
const NV_COLORS = BAND_COL.slice(1);
const NV_STYLES = [["rectRot", 0], ["rect", 0], ["triangle", 0], ["triangle", 180]];
const NV_PERIODS = [["5", "5년"], ["10", "10년"], ["all", "최대"]];
const DAY = 86400000;
const ymd = (t) => new Date(t).toISOString().slice(0, 10).replace(/-/g, "/");
function nvSeries(d, key, period) {
  const band = d.bands.PER || d.bands.PBR || d.bands.DIV;
  if (!band) return null;
  const anchors = d.history.filter((r) => r[key] > 0).map((r) => [Date.UTC(r.year, 11, 31), r[key]]).sort((a, b) => a[0] - b[0]);
  if (anchors.length < 2) return null;
  const at = (t) => {
    for (let i = 1; i < anchors.length; i++) {
      const [t0, v0] = anchors[i - 1], [t1, v1] = anchors[i];
      if (t >= t0 && t <= t1) return v0 + ((v1 - v0) * (t - t0)) / (t1 - t0);
    }
    return null;
  };
  const px = band.dates.map((s, i) => [Date.parse(s), band.price[i]]);
  const last = px[px.length - 1][0];
  const L = new Date(last);
  const first = Math.max(px[0][0], anchors[0][0]);
  const start = period === "all" ? first : Math.max(first, Date.UTC(L.getUTCFullYear() - +period, L.getUTCMonth(), 1));
  const end = Date.UTC(new Date(anchors[anchors.length - 1][0]).getUTCFullYear(), 8, 30);
  // 월말 날짜 격자: 과거는 그달 마지막 주 종가, 이번 달은 최근 종가, 미래는 선만
  const months = [];
  const S = new Date(start);
  for (let m = S.getUTCMonth(); ; m++) {
    const t = Date.UTC(S.getUTCFullYear(), m + 1, 0);
    if (t > end) break;
    months.push(t);
  }
  let j = 0, v = null;
  const price = months.map((t) => {
    while (j < px.length && px[j][0] <= t) v = px[j++][1];
    return t - last > 31 * DAY ? null : t > last ? px[px.length - 1][1] : v;
  });
  // 배수: 보는 기간(과거) 주간 배수의 하위 10% ~ 상위 10%
  const ms = px.filter(([t]) => t >= start).map(([t, p]) => { const b = at(t); return b ? p / b : null; })
    .filter((x) => x > 0 && (key !== "eps" || x <= (DASH.settings.band.per_cap || 1e9))).sort((a, b) => a - b);
  if (ms.length < 20) return null;
  const q = (p) => ms[Math.min(ms.length - 1, Math.floor(p * ms.length))];
  const lo = q(DASH.settings.band.low_pct / 100), hi = q(DASH.settings.band.high_pct / 100);
  const dg = key === "bps" && hi < 3 ? 2 : 1;
  const mults = [0, 1, 2, 3].map((i) => Number((lo + ((hi - lo) * i) / 3).toFixed(dg)));
  const curB = at(last);
  const years = (end - start) / (365 * DAY);
  return { labels: months.map(ymd), price, base: months.map(at), mults, dg, cur: curB ? px[px.length - 1][1] / curB : null, lo, hi,
    from: ymd(start), tickStep: Math.max(1, Math.ceil(years / 3.5)) };
}
function nvBlock(id, title) {
  return `<div class="nv"><div class="nv-t">${title}</div><div class="chart-box nvbox"><canvas id="${id}"></canvas></div><div class="note" id="${id}-note"></div></div>`;
}
// px = 이름 앞 구분자 (종목 상세는 "", 카드 안 ② 칸은 종목마다 다르게) · tag = 카드(button) 안에서는 span 탭
const segTabs = (id, items, on, tag = "button") => `<div class="seg pseg" id="${id}">${items.map(([k, l]) => `<${tag} data-p="${k}" class="${k === on ? "on" : ""}">${l}</${tag}>`).join("")}</div>`;
function segWire(sel, fn) {
  const s = $(sel);
  if (!s) return;
  s.addEventListener("click", (e) => {
    const b = e.target.closest("[data-p]"); if (!b) return;
    e.stopPropagation();
    s.querySelectorAll("[data-p]").forEach((x) => x.classList.toggle("on", x === b));
    fn(b.dataset.p);
  });
}
const nvCross = { id: "nvCross", afterDatasetsDraw(ch) {
  const a = ch.tooltip?.getActiveElements?.() || [];
  if (!a.length) return;
  const x = a[0].element.x, { top, bottom } = ch.chartArea, g = ch.ctx;
  g.save(); g.strokeStyle = css("--muted"); g.lineWidth = 1; g.beginPath(); g.moveTo(x, top); g.lineTo(x, bottom); g.stroke(); g.restore();
} };
function drawNv(id, d, key, kind, period) {
  const s = nvSeries(d, key, period), cv = document.getElementById(id);
  if (!cv) return;
  if (!s) { cv.parentElement.outerHTML = `<div class="empty">밴드를 그릴 실적 자료가 부족해요.</div>`; return; }
  const C = themeColors(), usd = d.currency === "USD";
  const fmt = (v) => (usd ? "$" + n(v, 2) : n(v) + " 원");
  const ds = s.mults.map((m, i) => ({ label: `${n(m, s.dg)}배`, data: s.base.map((b) => (b ? Math.round(b * m * (usd ? 100 : 1)) / (usd ? 100 : 1) : null)),
    borderColor: NV_COLORS[i], backgroundColor: NV_COLORS[i], borderWidth: 2.4, pointStyle: NV_STYLES[i][0], pointRotation: NV_STYLES[i][1], pointHoverRadius: 7 }));
  ds.push({ label: "수정주가", data: s.price, borderColor: C.s1, backgroundColor: C.s1, borderWidth: 3.5, pointStyle: "circle", pointHoverRadius: 7 });
  if (charts.has(id)) charts.get(id).destroy();
  charts.set(id, new Chart(cv, {
    type: "line", data: { labels: s.labels, datasets: ds }, plugins: [nvCross],
    options: {
      responsive: true, maintainAspectRatio: false, animation: false,
      interaction: { mode: "index", intersect: false },
      elements: { point: { radius: 0, hitRadius: 6 }, line: { tension: 0 } },
      plugins: {
        legend: { position: "bottom", labels: { color: C.ink, boxWidth: 16, boxHeight: 4, padding: 10, font: { size: 13 },
          generateLabels: (ch) => ch.data.datasets.map((x, i) => ({ text: x.label, fillStyle: ch.isDatasetVisible(i) ? x.borderColor : C.grid,
            strokeStyle: "transparent", lineWidth: 0, hidden: false, fontColor: ch.isDatasetVisible(i) ? C.ink : C.muted, datasetIndex: i })) } },
        tooltip: { backgroundColor: C.surface, titleColor: C.ink, bodyColor: C.ink, borderColor: C.grid, borderWidth: 1, padding: 10,
          displayColors: false, titleFont: { size: 14, weight: "normal" }, bodyFont: { size: 14 },
          filter: (it) => it.parsed.y != null,
          callbacks: { label: (c) => `${c.dataset.label}: ${fmt(c.parsed.y)}`, labelTextColor: (c) => c.dataset.borderColor } },
      },
      scales: {
        x: { grid: { display: false }, border: { color: C.axis || C.grid },
          ticks: { color: C.muted, autoSkip: false, maxRotation: 0, font: { size: 12 },
            callback(v) { const l = this.getLabelForValue(v); return l.slice(5, 7) === "01" && +l.slice(0, 4) % s.tickStep === 0 ? l.slice(0, 7) + "/01" : ""; } } },
        y: { beginAtZero: true, grid: { color: C.grid }, border: { display: false },
          ticks: { color: C.muted, maxTicksLimit: 4, font: { size: 12 }, callback: (v) => (usd ? "$" + n(v) : n(v)) } },
      },
    },
  }));
  const pos = s.cur == null ? null : Math.max(0, Math.min(100, ((s.cur - s.lo) / (s.hi - s.lo)) * 100));
  const dk = kind === "PER" ? 1 : 2, nm = { 5: "최근 5년", 10: "최근 10년", all: "전체 기간" }[period];
  $(`#${id}-note`).innerHTML = `지금 ${kind} <b>${n(s.cur, dk)}배</b> · ${nm} 범위 ${n(s.lo, dk)}~${n(s.hi, dk)}배${pos == null ? "" : ` (아래에서 ${n(pos, 0)}% 위치)`}
    <br><span class="src">${s.from}~ · 선 = ${key === "eps" ? "EPS" : "BPS"} × 배수 (연간 실적·추정치를 각 해 12월 말에 두고 달마다 이음, 네이버 방식) · 배수 = ${nm} ${kind} 하위 ${DASH.settings.band.low_pct}% ~ 상위 ${100 - DASH.settings.band.high_pct}% 를 4등분 · 아래 이름을 누르면 선을 끄고 켤 수 있어요</span>`;
}

/* ---------- Koyfin 식 추이 (선 하나 + High / Median / Low) ----------
   mode "ntm" = 선행 PER: NTM EPS = 앞으로 12개월 EPS (Y년 실적을 (Y-1)년 12월 말에 두고 직선 보간 = 올해·내년 추정을 남은 기간 비율로 섞음).
   mode "pb"  = PBR (사용자 11/6, 후행 PER 추이 대신): BPS = Y년 말 BPS 를 그해 12월 말에 두고 직선 보간 (지난 결산 순자산 기준 P/B, 올해 칸은 연말 추정 포함).
   1년 이하 기간은 일별 종가, 그보다 길면 주간 종가. High / Median / Low = 그 기간 최고·가운데·최저. */
const KF_PERIODS = [["all", "ALL"], ["10y", "10Y"], ["5y", "5Y"], ["1y", "1Y"], ["ytd", "YTD"], ["6m", "6M"], ["3m", "3M"]];
const KF_M = (mode) => (mode === "pb"
  ? { id: "kfb", key: "bps", off: 0, dg: 2, title: "PBR 추이", lab: "P/B", e: "BPS = 그때의 주당 순자산 (해마다 연말 BPS 를 12월 말에 두고 이음 — 'PBR 밴드 차트'와 같은 BPS, 올해 칸은 연말 추정 포함) · Koyfin 의 P/B 도 지난 결산 순자산 기준이에요" }
  : { id: "kf", key: "eps", off: 1, dg: 1, title: "선행 PER 추이", lab: "P/E (NTM)", e: "NTM EPS = 앞으로 12개월 EPS (올해·내년 추정을 남은 기간 비율로 섞음, 지난 시점은 실제 실적으로 계산 — 12MF PER 밴드와 같은 EPS) · Koyfin 은 그 당시 컨센서스를 써서 과거 구간 숫자가 조금 다를 수 있어요" });
function kfSeries(d, period, mode = "ntm") {
  const M = KF_M(mode);
  const anchors = d.history.filter((r) => r[M.key] > 0).map((r) => [Date.UTC(r.year - M.off, 11, 31), r[M.key]]).sort((a, b) => a[0] - b[0]);
  const base = (t) => {
    for (let i = 1; i < anchors.length; i++) {
      const [t0, v0] = anchors[i - 1], [t1, v1] = anchors[i];
      if (t >= t0 && t <= t1) return v0 + ((v1 - v0) * (t - t0)) / (t1 - t0);
    }
    return null;
  };
  const band = d.bands.PER || d.bands.PBR || d.bands.DIV;
  const ch = d.card.chart;
  const short = ["1y", "ytd", "6m", "3m"].includes(period);
  let pts = short && ch ? ch.dates.map((s, i) => [Date.parse(s), ch.close[i]]) : band ? band.dates.map((s, i) => [Date.parse(s), band.price[i]]) : [];
  if (!pts.length) return null;
  const L = new Date(pts[pts.length - 1][0]);
  const back = { "10y": [10, 0], "5y": [5, 0], "1y": [1, 0], "6m": [0, 6], "3m": [0, 3] }[period];
  const from = period === "all" ? 0 : period === "ytd" ? Date.UTC(L.getUTCFullYear(), 0, 1)
    : Date.UTC(L.getUTCFullYear() - back[0], L.getUTCMonth() - back[1], L.getUTCDate());
  pts = pts.filter(([t]) => t >= from).map(([t, p]) => { const e = base(t); return [t, e ? p / e : null]; })
    .filter(([, v]) => v != null && v > 0 && (M.key !== "eps" || v <= (DASH.settings.band.per_cap || 1e9)));
  if (pts.length < 5) return null;
  const vs = pts.map((x) => x[1]).sort((a, b) => a - b);
  return { labels: pts.map(([t]) => ymd(t)), pe: pts.map((x) => Math.round(x[1] * 100) / 100),
    hi: vs[vs.length - 1], med: vs[Math.floor(vs.length / 2)], lo: vs[0], cur: pts[pts.length - 1][1] };
}
function kfBlock(px = "", tag = "button", mode = "ntm", d = null) {
  const M = KF_M(mode);
  return `<h3>${M.title} <span class="src">Koyfin 방식 · ${M.lab}</span></h3><div class="card">
    ${segTabs(`${px}${M.id}-seg`, KF_PERIODS, "10y", tag)}
    <div class="chart-box nvbox"><canvas id="${px}${M.id}-chart"></canvas></div><div class="note" id="${px}${M.id}-note"></div>${d ? estWarnHTML(d, mode === "pb" ? "year" : "fwd", mode === "pb" ? "BPS" : "EPS", false) : ""}</div>`;
}
function drawKf(d, period, px = "", mode = "ntm") {
  const M = KF_M(mode), s = kfSeries(d, period, mode), cv = document.getElementById(`${px}${M.id}-chart`);
  if (!cv) return;
  if (!s) { if (charts.has(`${px}${M.id}-chart`)) charts.get(`${px}${M.id}-chart`).destroy(); $(`#${px}${M.id}-note`).textContent = "이 기간은 자료가 부족해요."; return; }
  const C = themeColors(), flat = (v) => s.pe.map(() => v), f = (v) => n(v, M.dg);
  const ds = [{ label: M.lab, data: s.pe, borderColor: mode === "pb" ? C.s3 : C.s7, borderWidth: 3 },
    { label: `High ${f(s.hi)}배`, data: flat(s.hi), borderColor: BAND_COL[3], borderDash: [6, 4], borderWidth: 2 },
    { label: `Median ${f(s.med)}배`, data: flat(s.med), borderColor: C.ink2, borderDash: [6, 4], borderWidth: 2 },
    { label: `Low ${f(s.lo)}배`, data: flat(s.lo), borderColor: BAND_COL[1], borderDash: [6, 4], borderWidth: 2 }];
  makeChart(cv, s.labels, ds, { fmt: (v) => f(v) + "배", yfmt: (v) => n(v, mode === "pb" ? 1 : 0) + "x", xlen: 7 });
  const pos = s.hi > s.lo ? ((s.cur - s.lo) / (s.hi - s.lo)) * 100 : null;
  $(`#${px}${M.id}-note`).innerHTML = `${legend(ds.map((x) => [x.label, x.borderColor, !!x.borderDash]))}
    지금 ${M.lab} <b>${f(s.cur)}배</b> · 이 기간 가운데값 ${f(s.med)}배 대비 ${pct((s.cur / s.med - 1) * 100, 0, true)}${pos == null ? "" : ` · 최저~최고 사이 ${n(pos, 0)}% 위치`}
    <br><span class="src">${M.e}</span>`;
}
function wireKf(d, px = "", mode = "ntm") {
  drawKf(d, "10y", px, mode);
  segWire(`#${px}${KF_M(mode).id}-seg`, (p) => drawKf(d, p, px, mode));
}


// PER 적정주가 — 종목 상세에서 밴드 그림 묶음(bandChartsHTML) 바로 아래에
function perValHTML(d) {
  let h = "";
  if (d.per && d.bands.PER) {
    const p = d.per;
    const cols = Object.keys(p.eps);
    h += `<h3>PER 적정주가</h3><div class="card">
      <h3 style="margin-top:0">선행 PER</h3><div class="kv">${cols.map((k) => `<div class="k">${k} PER <span class="src">EPS ${k} ${money(p.eps[k], d.currency)} · ${esc(d.sources.consensus)}</span></div><div class="v">${times(p.fwd_per[k], 2)}</div>`).join("")}</div>
      <h3>적정주가 시나리오 (EPS × PER)</h3>${matrixTable(p.matrix, cols, d.price, "PER ↓ · EPS →", null, d.currency)}
      ${p.rerating_warning ? `<div class="warnbox">${esc(p.rerating_warning)}</div>` : ""}</div>`;
  }
  return h;
}
function detailHTML(d) {
  const c = d.card;
  const L = LIGHT[c.verdict] || LIGHT.na;
  let h = `<div class="card" style="margin-top:12px"><div class="light">${lamp(c.verdict)}<div>
      <div class="verdict ${c.verdict}">${L.stock} <span class="sub">${esc(c.why)}</span></div>
      <div class="big">${money(d.price, d.currency)}</div><div class="sub">${esc(d.price_date)} 종가 · 시가총액 ${capTxt(d)} <span class="src">${esc(d.sources.price)}</span></div></div></div>
    <div class="kv"><div class="k">적정주가 <b>Base</b> <span class="src">${esc(c.fair_basis)}</span></div><div class="v">${money(c.fair, c.currency)} (${c.gap == null ? "N/A" : pct(c.gap * 100, 0, true)})</div>
    <div class="k">12개월 선행 PER</div><div class="v">${times(c.fwd_per, 2)}</div>
    </div>${scenHTML(c)}`;
  if (bondAlert(c)) h += `<div class="warnbox">⚠ 금리 대비 비쌈: 선행 PER ${times(c.fwd_per, 1)}가 ${esc(c.bond_label)} 금리로 환산한 PER ${times(c.bond_per, 1)}보다 높아요 (주식 이익수익률이 채권 금리보다 낮음).</div>`;
  if (c.short_history) h += `<div class="warnbox">📅 ${esc((c.band_start || "").slice(0, 4))}년부터의 데이터만 있어요. 10년 평균은 가능한 기간으로 계산했어요.</div>`;
  if (c.rerating_warning) h += `<div class="warnbox">${esc(c.rerating_warning)}</div>`;
  for (const x of c.checks || []) {
    h += `<div class="note">${x.warn ? "⚠ " : "✓ "}${esc(x.item)}: ${n(x.a, x.dg || 0)} <span class="src">${esc(x.a_src)}</span> / ${n(x.b, x.dg || 0)} <span class="src">${esc(x.b_src)}</span>${x.warn ? ` — ${n(Math.abs(x.a / x.b - 1) * 100, 1)}% 차이` : " — 거의 일치"}</div>`;
  }
  const dc = c.dart_check;
  if (dc) {
    h += `<div class="chart-title" style="margin-top:12px"><b>📑 DART 공시 대조</b> <span class="src">${esc(dc.report)} (누적) vs 네이버·와이즈리포트</span></div>
      <table class="compact" style="width:100%"><thead><tr><th style="text-align:left">항목 (억원)</th><th>DART</th><th>네이버</th><th>차이</th></tr></thead><tbody>
      ${dc.rows.map((r) => `<tr><td>${esc(r.item)}</td><td style="text-align:right">${n(r.dart)}</td><td style="text-align:right">${n(r.wise)}</td>
        <td style="text-align:right">${r.diff == null ? "-" : (r.diff > 1 ? "⚠ " : "✓ ") + n(r.diff, 1) + "%"}</td></tr>`).join("")}</tbody></table>`;
  }
  h += `</div>`;

  h += `<!--profile-->`;
  if (d.pbr && d.bands.PBR) {
    const p = d.pbr;
    const cols = Object.keys(p.bps);
    h += `<h3>PBR 적정주가</h3><div class="card">
      <h3 style="margin-top:0">적정주가 (BPS × PBR)</h3>${matrixTable([...p.matrix, { label: "PBR 1배 (= BPS)", mult: 1, cells: p.bps }], cols, d.price, "PBR ↓ · BPS →")}
      <h3>ROE 와 PBR</h3><div class="kv">
        <div class="k">ROE 현재 <span class="src">${esc(p.roe_now_label)}</span></div><div class="v">${pct(p.roe_now)}</div>
        <div class="k">ROE 5년 평균</div><div class="v">${pct(p.roe5)}</div>
        <div class="k">ROE 10년 평균 <span class="src">${p.roe10_years}년치</span></div><div class="v">${pct(p.roe10)}</div>
        <div class="k">요구수익률 (국고채 3년 + ${DASH.settings ? "" : ""}위험 프리미엄)</div><div class="v">${pct(p.req_return, 2)}</div>
        <div class="k">적정 PBR ≈ ROE ÷ 요구수익률 <span class="src">${esc(p.fair_roe || "")}</span></div><div class="v">${times(p.fair_pbr, 2)}</div>
        <div class="k">현재 PBR <span class="src">올해 추정 BPS 기준</span></div><div class="v">${times(p.cur_pbr, 2)}</div></div>
      ${p.verdict ? `<div class="note"><b>${esc(p.verdict)}</b></div>` : ""}</div>`;
  }
  if (d.div && d.bands.DIV) {
    const v = d.div;
    h += `<h3>배당</h3><div class="card">${v.no_history ? `<div class="warnbox">배당을 시작한 지 얼마 안 돼서 과거 배당수익률 밴드는 없어요. 대신 목표 배당수익률로 적정주가를 계산했어요.</div>` : bandBlock("band-div", d.bands.DIV, "DIV")}
      <div class="kv">
        <div class="k">현재 배당수익률 <span class="src">${v.dps_last_year}년 배당금 ${n(v.dps_last)}원 기준</span></div><div class="v">${pct(v.cur_yield, 2)}</div>
        <div class="k">올해 예상 배당수익률 <span class="src">컨센서스</span></div><div class="v">${pct(v.fwd_yield, 2)}</div>
        <div class="k">국고채 3년 대비</div><div class="v">${v.vs_bond == null ? "N/A" : (v.vs_bond > 0 ? "+" : "") + n(v.vs_bond, 2) + "%p"}</div>
        <div class="k">최근 3년 평균 배당성향</div><div class="v">${pct(v.payout_avg)}</div></div>
      ${v.verdict ? `<div class="note"><b>${LIGHT[v.signal]?.emoji || ""} ${esc(v.verdict)}</b></div>` : ""}
      <div class="chart-title">연도별 주당배당금(DPS) <span class="src">옅은 막대 = 추정</span></div>
      <div class="chart-box"><canvas id="dps-chart"></canvas></div>
      <h3>배당으로 본 적정주가 (배당금 ÷ 배당수익률)</h3>
      <div class="tbl-wrap"><table><thead><tr><th>배당금 가정</th>${v.yield_labels.map((l, i) => `<th>${esc(v.no_history ? l : l.split(" ")[0])}<br><span class="src">${pct(v.yield_values[i], 2)}</span></th>`).join("")}</tr></thead>
      <tbody>${v.scenarios.filter((s) => s.dps).map((s) => `<tr><td>${esc(s.label)}<br><span class="src">${s.dps == null ? "N/A" : n(s.dps) + "원"}</span></td>${s.prices.map((p) => p == null ? "<td>N/A</td>" : `<td class="${p >= d.price ? "cheap" : "dear"}">${n(p)}<br><span class="src">${pct((p / d.price - 1) * 100, 0, true)}</span></td>`).join("")}</tr>`).join("")}</tbody></table></div>
      <div class="note">${v.no_history ? "배당금 ÷ 목표 배당수익률 = 그 수익률이 되는 주가예요. 목표 수익률은 config/settings.yaml 의 dividend.target_yields 에서 바꿀 수 있어요." : "하방 = 10년 중 배당수익률이 가장 높았던 수준(상위 10%)까지 주가가 내려간 경우, 상방 = 가장 낮았던 수준(하위 10%)까지 오른 경우예요."}</div></div>`;
  }
  h += `<h3>연도별 실적</h3><div class="card"><div class="tbl-wrap"><table><thead><tr><th>연도</th><th>EPS</th><th>BPS</th><th>DPS</th><th>ROE</th><th>배당성향</th><th>출처</th></tr></thead><tbody>
    ${d.history.map((r) => `<tr><td>${r.year}${r.estimate ? "E" : ""}</td><td>${n(r.eps, d.currency === "USD" ? 2 : 0)}</td><td>${n(r.bps)}</td><td>${n(r.dps)}</td><td>${pct(r.roe)}</td><td>${pct(r.payout)}</td><td class="src">${esc(r.src)}</td></tr>`).join("")}
    </tbody></table></div><div class="note">출처: 가격 ${esc(d.sources.price)} · 추정치 ${esc(d.sources.consensus)} · 과거 실적 ${esc(d.sources.history)}</div></div>
    <div class="note">평단가·수량은 <b>config/stocks.yaml</b> 의 avg_price, quantity 에 넣으면 표시돼요.</div>`;
  return h;
}
function drawDetailCharts(d) {
  if (d.div && d.bands.DIV) {
    if (!d.div.no_history) wireBand("band-div", d.bands.DIV, "DIV");
    const C = themeColors();
    const ys = d.div.dps_years;
    makeChart(document.getElementById("dps-chart"), ys.map((y) => y.year + (y.estimate ? "E" : "")),
      [{ label: "주당배당금", data: ys.map((y) => y.dps), backgroundColor: ys.map((y) => (y.estimate ? C.s1 + "66" : C.s1)), borderRadius: 4, borderSkipped: "start", maxBarThickness: 28 }],
      { type: "bar", zero: true, fmt: (v) => n(v) + "원", yfmt: (v) => n(v), xlen: 6 });
  }
}
/* ---------- 미국 중고차 가격지수 (현대차·기아 상세 화면) ---------- */
const AUTO_CODES = ["005380", "000270"];
function manheimBlock() {
  const M = DASH.market.manheim;
  if (!M || !M.hist || M.hist.length < 24) return "";
  const h = M.hist, last = h[h.length - 1], prev = h[h.length - 2];
  const peak = h.reduce((a, b) => (b[1] > a[1] ? b : a));
  const yoys = h.filter((x) => x[2] != null);
  const yHi = yoys.reduce((a, b) => (b[2] > a[2] ? b : a)), yLo = yoys.reduce((a, b) => (b[2] < a[2] ? b : a));
  const gfc = h.filter((x) => x[0] >= "2008-01" && x[0] <= "2009-12").reduce((a, b) => (b[1] < a[1] ? b : a));
  const pre = M.prelim?.includes(last[0]) ? " (그달 1~15일 잠정치)" : "";
  const mom = (last[1] / prev[1] - 1) * 100;
  return `<h3>🚗 미국 중고차 가격지수 (Manheim)</h3><div class="card">
    <div class="tiles">
      <div class="tile"><div class="tl">${esc(last[0])}${pre}</div><div class="tv">${n(last[1], 1)}</div><div class="src">1997년 1월 = 100 · 계절조정</div></div>
      <div class="tile"><div class="tl">전월 / 전년 대비</div><div class="tv" style="font-size:20px">${pct(mom, 1, true)} / ${pct(last[2], 1, true)}</div><div class="src">Manheim · Cox Automotive</div></div>
    </div>
    <div class="seg" id="mh-seg"><button data-v="idx" class="on">지수</button><button data-v="yoy">전년 대비 %</button></div>
    <div class="seg" id="mh-yseg" style="margin-left:6px"><button data-y="0">전체</button><button data-y="10" class="on">10년</button><button data-y="5">5년</button></div>
    <div class="chart-box tall"><canvas id="mh-chart"></canvas></div>
    <div class="memo" style="margin-top:10px">
      <b>중고차 값이 오르면 자동차 회사에 좋은가?</b> — 보통은 도움이 되는 쪽이에요.
      <br>· 새 차 할인(인센티브)을 덜 써도 돼서 대당 이익이 좋아져요.
      <br>· 리스로 나간 차를 돌려받아 팔 때 손해가 줄어, 할부·리스 금융(현대캐피탈 아메리카 등) 이익에 도움이 돼요.
      <br>· 타던 차를 비싸게 넘길 수 있어 새 차를 살 여력이 커져요.
      <br><b>역사적으로는</b>
      <br>· 2008년 금융위기: 지수가 ${n(gfc[1], 0)}(${esc(gfc[0])})까지 떨어짐 — 완성차 업체가 가장 어려웠던 시기.
      <br>· 2021~2022년 반도체 부족: 새 차를 못 만들어 전년 대비 ${pct(yHi[2], 0, true)}(${esc(yHi[0])})까지 급등, 최고 ${n(peak[1], 1)}(${esc(peak[0])}). 할인이 거의 사라져 현대차·기아가 역대 최대 이익을 낸 시기(2022~2023년)와 겹쳐요.
      <br>· 그 뒤 공급이 풀리며 ${pct(yLo[2], 0, true)}(${esc(yLo[0])})까지 내려와 정상화.
      <br><b>볼 점</b>: 왜 오르는지가 중요해요. 수요가 좋아서 오르면 좋은 신호지만, 재고(공급)가 줄어서 오르면 판매 대수는 늘지 않을 수 있어요. 주가와 1:1로 같이 움직이지는 않아요.
    </div>
    <div class="note src">출처: 1997-01~2025-11 Manheim 공개 엑셀, 이후 매달 Cox Automotive 발표 기사에서 자동으로 붙임${M.prelim_url ? ` · <a href="${esc(M.prelim_url)}" target="_blank" rel="noopener">최근 발표</a>` : ""}</div>
  </div>`;
}
function wireManheim() {
  const h = DASH.market.manheim.hist;
  let view = "idx", years = 10;
  const draw = () => {
    const C = themeColors();
    const i0 = years ? Math.max(0, h.length - years * 12) : 0;
    const s = h.slice(i0);
    const ds = view === "idx"
      ? [{ label: "Manheim 지수", data: s.map((x) => x[1]), borderColor: C.s1 }]
      : [{ label: "전년 대비", data: s.map((x) => x[2]), borderColor: C.s2 }, { label: "0%", data: s.map(() => 0), borderColor: C.muted, borderDash: [4, 3], borderWidth: 1 }];
    makeChart(document.getElementById("mh-chart"), s.map((x) => x[0]), ds,
      view === "idx" ? { fmt: (v) => n(v, 1), yfmt: (v) => n(v, 0) } : { fmt: (v) => pct(v, 1, true), yfmt: (v) => v.toFixed(0) + "%" });
  };
  const seg = (id, fn) => document.getElementById(id).addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    document.getElementById(id).querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    fn(b); draw();
  });
  seg("mh-seg", (b) => { view = b.dataset.v; });
  seg("mh-yseg", (b) => { years = Number(b.dataset.y); });
  draw();
}

/* ---------- ✈️ 한국 출입국 관광통계 (config/tourism.yaml, 손으로 적음 — 롯데쇼핑 상세 맨 아래) ---------- */
let TOUR = null;
const TOUR_K = [["out", "아웃바운드", "내국인 출국", "s1"], ["in", "인바운드", "외국인 입국", "s2"], ["cn", "중국인 입국", "외국인 중", "s3"]];
// 🔑 핵심 지표: 종목마다 주가를 움직이는 숫자 (config/kpi.yaml — 실적발표·컨퍼런스콜·전자공시에서 옮김, 분기마다 이어 적음)
let KPI = null;
const KPI_ALIAS = { "005935": "005930" };  // 삼성전자우 = 보통주 지표
const KPI_COL = ["var(--s1)", "var(--bad)", "var(--s3)", "var(--s4)"];
const kpiF = (v, u = "") => (u.startsWith("$") ? (v < 0 ? "-$" : "$") + n(Math.abs(v), Number.isInteger(v) ? 0 : 1) + u.slice(1)
  : u === "억원" && Math.abs(v) >= 1e4 ? n(v / 1e4, 1) + "조" : n(v, Number.isInteger(v) ? 0 : 1) + u);  // 1조 넘는 억원은 '30.3조'
// 쌓은 막대 (연간 신규 수주 국내/중국, 빅테크 CapEx 회사별 등): 칸 위에 합계, ytd = 아직 진행 중인 해
function kpiStack(ch) {
  const ks = [...new Set(ch.s.flatMap((s) => Object.keys(s.v || {})))].sort();
  if (ks.length < 2) return "";
  const tot = ks.map((k) => ch.s.reduce((a, s) => a + (s.v?.[k] || 0), 0)), hi = Math.max(...tot) * 1.15 || 1;
  const W = 320, x0 = 10, x1 = W - 10, top = 20, bot = 140, bw = (x1 - x0) / ks.length, Y = (v) => bot - (v / hi) * (bot - top);
  let g = `<line x1="${x0}" x2="${x1}" y1="${bot}" y2="${bot}" stroke="var(--axis)"/>`;
  ks.forEach((k, i) => {
    const cx = x0 + bw * i + bw / 2, ytd = k === String(ch.ytd);
    let acc = 0;
    ch.s.forEach((s, si) => {
      const v = s.v?.[k];
      if (!v) return;
      g += `<rect x="${cx - bw * 0.3}" y="${Y(acc + v)}" width="${bw * 0.6}" height="${Math.max(1, Y(acc) - Y(acc + v))}" fill="${KPI_COL[si % 4]}"${ytd ? ' opacity=".75"' : ""}/>`;
      acc += v;
    });
    g += `<text x="${cx}" y="${Y(tot[i]) - 4}" text-anchor="middle" class="qv${i === ks.length - 1 ? " b" : ""}">${kpiF(rnd1(tot[i]), ch.u)}</text>`
      + `<text x="${cx}" y="${bot + 15}" text-anchor="middle" class="qx">${esc(/^\d{4}$/.test(k) ? k.slice(2) : k)}${ytd ? " YTD" : ""}</text>`;
  });
  g += tipCols((i) => x0 + bw * i + bw / 2, bw, 0, 160, ks.map((k, i) => [`${k}${k === String(ch.ytd) ? " (YTD)" : ""}`, ...ch.s.map((s) => (s.v?.[k] ? `${s.n}: ${kpiF(rnd1(s.v[k]), ch.u)}` : null)), ch.s.length > 1 ? `합계: ${kpiF(rnd1(tot[i]), ch.u)}` : null].filter(Boolean).join("\n")));
  const leg = `<div class="src" style="padding:0 4px 4px">${ch.s.map((s, si) => `<span style="color:${KPI_COL[si % 4]}">■</span> ${esc(s.n)}`).join(" · ")}${ch.ytd_note ? ` · YTD = ${esc(ch.ytd_note)}` : ""}${ch.note ? ` · ${esc(ch.note)}` : ""}</div>`;
  return `<div class="qp"><div class="qt"><b>${esc(ch.t)}</b>${ch.tag || ""}</div>${ch.why ? `<div class="src">${esc(ch.why)}</div>` : ""}<svg viewBox="0 0 ${W} 160" role="img" aria-label="${esc(ch.t)}">${g}</svg>${leg}${ch.kid ? `<div class="kidbox" style="margin:4px;font-size:13px">🐣 ${esc(ch.kid)}</div>` : ""}</div>`;
}
const rnd1 = (v) => Math.round(v * 10) / 10;
// 📊 분기 매출 · 영업이익 · 영업이익률 한 그림 (막대 두 개 + 위에 영업이익률 선, 최근 5분기 실적)
function comboHTML(d) {
  const k = d.kq, qs = (k?.quarters || []).filter((q) => q.sales != null && q.op != null && q.sales > 0).slice(-5);
  if (qs.length < 2) return "";
  const usd = k.cur === "USD", mx = Math.max(...qs.map((q) => q.sales));
  // 단위: 한국 = 1조 넘으면 조원(소수 한 자리) 아니면 억원, 미국 = 모두 $B (10억 달러 미만이면 소수 둘째 자리)
  const [div, unit, dg] = usd ? [1e9, "$B", mx >= 1e10 ? 1 : 2] : mx >= 1e4 ? [1e4, "조원", 1] : [1, "억원", 0];
  const V = (v) => n(v / div, dg), W = 320, x0 = 8, x1 = W - 8, bw = (x1 - x0) / qs.length, top = 84, bot = 150;
  const lo = Math.min(0, ...qs.map((q) => q.op)), hi = mx * 1.1, Y = (v) => bot - ((v - lo) / (hi - lo)) * (bot - top), zero = Y(0);
  const opm = qs.map((q) => (q.op / q.sales) * 100), lmin = Math.min(...opm), lmax = Math.max(...opm), LY = (v) => 62 - ((v - lmin) / (lmax - lmin || 1)) * 34;
  let g = `<line x1="${x0}" x2="${x1}" y1="${zero}" y2="${zero}" stroke="var(--axis)"/>`;
  const bar = (x, v, fill) => { const y = v >= 0 ? Y(v) : zero; return `<rect x="${x}" y="${y}" width="${bw * 0.34}" height="${Math.max(1, Math.abs(Y(v) - zero))}" rx="2" fill="${v < 0 ? "var(--bad)" : fill}"/>`; };
  qs.forEach((q, i) => {
    const cx = x0 + bw * i + bw / 2, last = i === qs.length - 1, b = last ? " b" : "";
    g += bar(cx - bw * 0.37, q.sales, "var(--s1)") + bar(cx + bw * 0.03, q.op, "var(--s4)")
      + `<text x="${cx - bw * 0.2}" y="${Y(q.sales) - 4}" text-anchor="middle" class="qv${b}" style="font-size:9px">${V(q.sales)}</text>`
      + `<text x="${cx + bw * 0.2}" y="${q.op >= 0 ? Y(q.op) - 4 : zero + Math.abs(Y(q.op) - zero) + 10}" text-anchor="middle" class="qv${b}" style="font-size:9px${q.op < 0 ? ";fill:var(--bad-ink)" : ""}">${V(q.op)}</text>`
      + `<line x1="${cx}" x2="${cx}" y1="${LY(opm[i]) + 5}" y2="${top - 4}" stroke="var(--grid)" stroke-dasharray="2 3"/>`
      + `<text x="${cx}" y="166" text-anchor="middle" class="qx">${esc(q.q)}${q.prelim ? " 잠정" : ""}</text>`;
  });
  g += `<polyline points="${qs.map((q, i) => `${x0 + bw * i + bw / 2},${LY(opm[i])}`).join(" ")}" fill="none" stroke="var(--ink-2)" stroke-width="2"/>`;
  const op = qs.map((_, i) => [x0 + bw * i + bw / 2, LY(opm[i])]);
  qs.forEach((q, i) => {
    const cx = x0 + bw * i + bw / 2;
    g += `<circle cx="${cx}" cy="${LY(opm[i])}" r="3.5" fill="var(--surface)" stroke="var(--ink-2)" stroke-width="2"/><text x="${cx}" y="${clearY(op, i)}" text-anchor="middle" class="qv${i === qs.length - 1 ? " b" : ""}"${opm[i] < 0 ? ' style="fill:var(--bad-ink)"' : ""}>${n(opm[i], 1)}%</text>`;
  });
  g += tipCols((i) => x0 + bw * i + bw / 2, bw, 0, 172, qs.map((q, i) => `${q.q}${q.prelim ? " 잠정" : ""}\n매출: ${V(q.sales)}${unit}\n영업이익: ${V(q.op)}${unit}\n영업이익률: ${n(opm[i], 1)}%`));
  return `<div class="qp"><div class="qt"><b>📊 분기 매출 · 영업이익 · 영업이익률</b><span class="src">${unit}</span></div><svg viewBox="0 0 ${W} 172" role="img" aria-label="분기 매출 영업이익 영업이익률">${g}</svg>
    <div class="src" style="padding:0 4px 4px"><span style="color:var(--s1)">■</span> 매출 · <span style="color:var(--s4)">■</span> 영업이익 · <span style="color:var(--ink-2)">●</span> 영업이익률</div></div>`;
}
// 📦 수주 읽는 법: 신규 수주 vs 수주잔고(누적) · 언제 매출이 되나(kpi.yaml orders_lag) · 수주÷매출, 잔고÷연 매출 계산
function ordersGuideHTML(k, d) {
  const stack = (k.charts || []).find((c) => c.kind === "stack"), bl = (k.charts || []).find((c) => /잔고/.test(c.t));
  if (!k.orders_lag && !stack && !bl) return "";
  // 조원으로: $B × 10억 × 환율 ÷ 1조 = $B × 환율 ÷ 1,000
  const fx = DASH.fx || null, toJo = (v, u) => (u === "조원" ? v : u === "억원" ? v / 1e4 : u === "$B" && fx ? (v * fx) / 1e3 : u === "$M" && fx ? (v * fx) / 1e6 : null);
  const ann = Object.fromEntries((d.kq?.annual || []).filter((r) => !r.est && r.sales).map((r) => [`20${r.q}`, r.sales / 1e4]));  // 연도 → 매출(조원)
  const out = [];
  if (stack) {  // 신규 수주 ÷ 그해 매출 (Book-to-Bill)
    const bb = Object.keys(ann).sort().slice(-3).map((y) => {
      const t = stack.s.reduce((a, s) => a + (s.v?.[y] || 0), 0), j = t ? toJo(t, stack.u) : null;
      return j && y !== String(stack.ytd) ? `${y.slice(2)}년 ${n(j / ann[y], 1)}배` : null;
    }).filter(Boolean);
    if (bb.length) out.push(`① <b>신규 수주 ÷ 그해 매출</b>: ${bb.join(" · ")} <span class="src">1배보다 크면 일감이 쌓이는 중, 작으면 줄어드는 중${stack.u.startsWith("$") ? ` · 달러 수주는 지금 환율 ${n(fx, 0)}원으로 바꿔서 대략` : ""}</span>`);
  }
  if (bl) {  // 수주잔고 ÷ 최근 연 매출 = 몇 년 치 일감
    const s = bl.s[0], q = Object.keys(s.v || {}).sort().at(-1), j = q ? toJo(s.v[q], bl.u) : null, y = Object.keys(ann).sort().at(-1);
    if (j && y) out.push(`② <b>수주잔고 ÷ 연 매출</b>: ${esc(q)} 잔고 ${n(j, 1)}조 ÷ ${y.slice(2)}년 매출 ${n(ann[y], 1)}조 = <b>약 ${n(j / ann[y], 1)}년 치 일감</b>${bl.u.startsWith("$") ? ` <span class="src">(달러는 환율 ${n(fx, 0)}원으로 바꿈)</span>` : ""}`);
  }
  out.push("③ <b>비싸게 받은 주문이 언제 매출로 들어오는지</b> (위 '언제 매출이 되나') — 그때 이익률이 올라가요");
  out.push("④ 수주가 많아도 원가(강재·인건비)가 오르거나 환율이 불리하면 이익은 줄 수 있어요 — 영업이익률을 같이 보기");
  return `<div class="card" style="margin-top:8px;background:var(--surface-2)"><b>📦 수주 읽는 법</b>
    <ul class="irl" style="margin-top:4px">
      <li>🆕 <b>신규 수주</b> = 그해 새로 받은 주문 (앞으로 매출이 될 씨앗)${stack ? " — 위 '연간 신규 수주' 막대" : ""}</li>
      <li>📦 <b>수주잔고(누적 수주)</b> = 받아 놓고 아직 매출로 안 바뀐 주문 전체 = 남은 일감${bl ? ` — 위 '${esc(bl.t)}'` : ""}</li>
      <li>🔁 올해 말 잔고 = 작년 말 잔고 + 올해 신규 수주 − 올해 매출로 바뀐 만큼</li>
      ${k.orders_lag ? `<li>⏳ <b>언제 매출이 되나</b>: ${esc(k.orders_lag)}</li>` : ""}
    </ul>
    <div class="kidbox" style="margin-top:6px">👀 <b>수주에서 꼭 볼 것</b><ul class="irl">${out.map((x) => `<li>${x}</li>`).join("")}</ul></div></div>`;
}
// 연간 매출 & 영업이익률 (와이즈리포트 실적 + 추정 E): 막대 = 매출, 선 = 영업이익률(OPM)
function annualOpmHTML(d) {
  const a = (d.kq?.annual || []).filter((r) => r.sales != null).slice(-8);
  if (a.length < 3 || d.currency === "USD") return "";
  return qPanel("📈 연간 매출 & 영업이익률", "회색 = 추정(E)", a.map((r) => r.q), a.map((r) => r.sales * 1e8),
    a.map((r) => (r.op != null && r.sales ? (r.op / r.sales) * 100 : null)), false, "var(--s1)", a.map((r) => !!r.est));
}
function kpiChart(ch) {
  if (ch.kind === "stack") return kpiStack(ch);
  const gd = ch.g;  // 회사 가이던스 {q, lo, hi, si 몇 번째 선}: 맨 끝 칸에 점선 범위
  const qs = [...new Set([...ch.s.flatMap((s) => Object.keys(s.v || {})), ...(gd ? [gd.q] : [])])].sort();
  const vals = [...ch.s.flatMap((s) => Object.values(s.v || {})), ...(gd ? [gd.lo, gd.hi] : [])].filter((v) => v != null);
  if (qs.length < 2 || !vals.length) return "";
  const many = ch.s.filter((s) => !s.dash).length > 1, W = 320, x0 = 26, x1 = W - (many ? 62 : 26), top = 28, bot = 138;  // 선이 여러 개면 끝 숫자를 오른쪽에
  const lo0 = Math.min(...vals), hi0 = Math.max(...vals), pad = (hi0 - lo0) * 0.18 || Math.abs(hi0) * 0.2 || 1;
  const lo = lo0 - pad, hi = hi0 + pad, Y = (v) => bot - ((v - lo) / (hi - lo)) * (bot - top), X = (i) => x0 + ((x1 - x0) * i) / (qs.length - 1);
  const lab = (i) => (qs.length <= 7 ? true : qs.length <= 14 ? (qs.length - 1 - i) % 2 === 0 : qShow(qs.length, i)), rr = qs.length > 14 ? 2.5 : 4;  // 칸이 많으면 걸러서 이름 (마지막은 항상)
  let g = qs.map((q, i) => `<line x1="${X(i)}" x2="${X(i)}" y1="${top - 6}" y2="${bot}" stroke="var(--grid)"/>${lab(i) ? `<text x="${X(i)}" y="${bot + 16}" text-anchor="middle" class="qx">${esc(q)}</text>` : ""}`).join("");
  if (lo0 < 0 && hi0 > 0) g += `<line x1="${x0 - 10}" x2="${x1 + 10}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--axis)" stroke-dasharray="3 3"/>`;
  const ends = [];  // 선이 여러 개면 마지막 값만 글자로 (겹치지 않게 아래로 밀기)
  ch.s.forEach((s, si) => {
    const col = (ch.col || KPI_COL)[si % (ch.col || KPI_COL).length], pts = qs.map((q, i) => [i, s.v?.[q]]).filter(([, v]) => v != null);
    g += `<path d="${pts.map(([i, v], j) => `${j ? "L" : "M"}${X(i)},${Y(v)}`).join(" ")}" fill="none" stroke="${col}" stroke-width="${s.star ? 5 : 3}" stroke-linejoin="round"${s.dash ? ' stroke-dasharray="5 4" opacity=".75"' : ""}/>`;
    const xy = pts.map(([i, v]) => [X(i), Y(v)]);
    pts.forEach(([i, v], j) => {
      if (s.dash && !j) return;  // 예상 점선은 마지막 실제 값에서 시작 — 그 점·숫자는 실제 선이 그림
      const last = j === pts.length - 1;
      g += `<circle cx="${X(i)}" cy="${Y(v)}" r="${rr}" fill="var(--surface)" stroke="${col}" stroke-width="2.5"/>`;
      if (many) { if (last) ends.push([X(i), Y(v), v, col]); }  // 선이 여럿이면 끝 숫자만 오른쪽 빈칸에
      else if (last || s.dash || qs.length <= 8 || lab(i)) g += `<text x="${X(i)}" y="${s.dash ? Y(v) + 17 : clearY(xy, j, 20)}" text-anchor="middle" class="qv${last ? " b" : ""}"${last || s.dash ? ` style="fill:${col};font-size:${last ? 13 : 11}px"` : ""}>${kpiF(v, ch.u)}</text>`;  // 선 위로 비켜서 · 예상 숫자는 점 아래 (실제 마지막 숫자와 안 겹치게) · 9칸 넘으면 한 칸 걸러
    });
  });
  ends.sort((a, b) => a[1] - b[1]).forEach((e, i, a) => { if (i && e[1] - a[i - 1][1] < 14) e[1] = a[i - 1][1] + 14; });
  const over = ends.length ? ends[ends.length - 1][1] - (bot - 4) : 0;  // 아래 분기 이름과 겹치면 통째로 위로
  if (over > 0) ends.forEach((e) => { e[1] -= over; });
  ends.forEach(([x, y, v, col]) => {  // 선이 마지막 칸 전에 끝나면(오른쪽에 가이던스 칸) 점 위에
    g += x < X(qs.length - 1) - 1 ? `<text x="${x}" y="${y - 10}" text-anchor="middle" class="qv b" style="fill:${col};font-size:13px">${kpiF(v, ch.u)}</text>`
      : `<text x="${x + 8}" y="${y + 4}" text-anchor="start" class="qv b" style="fill:${col};font-size:13px">${kpiF(v, ch.u)}</text>`;
  });
  const rng = gd ? (gd.lo === gd.hi ? kpiF(gd.lo, ch.u) : `${kpiF(gd.lo, "")}~${kpiF(gd.hi, ch.u)}`) : "";
  if (gd) {  // 마지막 실제 값 → 가이던스 가운데로 점선, 범위는 옅은 막대
    const gi = qs.indexOf(gd.q), s0 = ch.s[gd.si || 0], col = (ch.col || KPI_COL)[(gd.si || 0) % (ch.col || KPI_COL).length];
    const lq = qs.slice(0, gi).reverse().find((q) => s0.v?.[q] != null), mid = (gd.lo + gd.hi) / 2;
    if (lq) g += `<line x1="${X(qs.indexOf(lq))}" y1="${Y(s0.v[lq])}" x2="${X(gi)}" y2="${Y(mid)}" stroke="${col}" stroke-width="2" stroke-dasharray="4 3"/>`;
    g += `<rect x="${X(gi) - 6}" y="${Y(gd.hi) - 2}" width="12" height="${Math.max(4, Y(gd.lo) - Y(gd.hi) + 4)}" rx="4" fill="${col}" fill-opacity=".22" stroke="${col}" stroke-dasharray="3 2"/>`
      + `<line x1="${X(gi)}" x2="${X(gi)}" y1="17" y2="${Y(gd.hi) - 2}" stroke="${col}" stroke-dasharray="1 2"/>`
      + `<text x="${X(gi) + 8}" y="13" text-anchor="end" class="qv b" style="fill:${col}">가이던스 ${rng}</text>`;  // 맨 위 빈 줄에 (마지막 값 글자와 안 겹치게)
  }
  g += tipCols(X, (x1 - x0) / (qs.length - 1), 0, 160, qs.map((q) => [q, ...ch.s.map((s) => (s.v?.[q] == null ? null : `${s.n}: ${kpiF(s.v[q], ch.u)}`)), gd && q === gd.q ? `회사 가이던스: ${rng}` : null].filter(Boolean).join("\n")));
  const leg = many ? `<div class="src" style="padding:0 4px 4px">${ch.s.map((s, si) => `<span style="color:${(ch.col || KPI_COL)[si % (ch.col || KPI_COL).length]}">●</span> ${s.star ? "⭐" : ""}${esc(s.n)}`).join(" · ")}</div>` : "";
  return `<div class="qp${ch.star ? " star" : ""}"><div class="qt"><b>${ch.star ? "⭐ " : ""}${esc(ch.t)}</b>${ch.tag || ""}</div>${ch.why ? `<div class="src">${esc(ch.why)}</div>` : ""}<svg viewBox="0 0 ${W} 160" role="img" aria-label="${esc(ch.t)}">${g}</svg>${leg}${ch.note ? `<div class="src" style="padding:0 4px 4px;color:var(--warn-ink)">${esc(ch.note)}</div>` : ""}${ch.kid ? `<div class="kidbox" style="margin:4px;font-size:13px">🐣 ${esc(ch.kid)}</div>` : ""}</div>`;
}
// 📏 이익 vs 주가 (지난 최대 10년, collector compute.long_cagr): 숫자 표 → 🐣 무슨 뜻 → 🔭 앞으로 3년 단순 계산 → 📌 읽는 법
// 오래 보면 주가 상승률 ≈ 이익 성장률 × 값(PER) 변화 — 같은 회사도 비싸게 사면(씨젠 PER 35배) 이익 12배에 주가 4배, 싸게 사면(한미 5~7배) 120배
function longCagrHTML(d) {
  const L = d.long;
  if (!L) return "";
  const usd = d.currency === "USD", t = d.card?.tbl || {};
  const M = (v) => (usd ? `$${n(v / 1e3, 1)}B` : kpiF(v, "억원")), W = (v) => (usd ? `$${n(v, 2)}` : `${n(v, 0)}원`);
  const G = (v) => (v == null ? "-" : `<b class="${v < 0 ? "neg" : ""}">${pct(v, 1, true)}</b>`), X = (a, b) => `${n(b / a, 1)}배`;
  const r = L.rerate, ry = r ? (r ** (1 / L.y) - 1) * 100 : null;
  const what = L.op_cagr == null ? `시작이나 지금 영업이익이 적자(0 이하)라 이익 연평균은 못 구해요. 주가만 연 ${pct(L.px_cagr, 1, true)} 움직였어요.`
    : r > 1.15 ? `이익은 ${X(L.op0, L.op1)}, 주가는 ${X(L.px0, L.px1)} — 주가가 이익보다 더 많이 올랐어요. 같은 이익에 매기는 값(PER)이 ${n(r, 1)}배로 비싸졌다는 뜻이에요. 앞으로 이 값이 제자리로 내려오면 이익이 늘어도 주가는 덜 오를 수 있어요.`
    : r < 0.87 ? `이익은 ${X(L.op0, L.op1)} 늘었는데 주가는 ${X(L.px0, L.px1)} — 같은 이익에 매기는 값(PER)이 ${n(r, 1)}배로 싸졌어요. 비싸게 시작했거나(씨젠처럼) 시장이 이익이 계속될지 의심한다는 뜻이에요.`
    : `이익이 ${X(L.op0, L.op1)}, 주가도 ${X(L.px0, L.px1)} — 주가가 이익을 거의 그대로 따라왔어요.`;
  const fg = usd ? t.eps_cagr : t.op_cagr, avg = (d.per?.matrix || []).find((m) => m.label === "10년 평균")?.mult, p12 = t.per12;
  const back = fg != null && avg && p12 > 0 && !d.card?.cyclical ? ((1 + fg / 100) * (avg / p12) ** (1 / 3) - 1) * 100 : null;
  const fwd = fg == null ? "" : `<div class="note">🔭 <b>앞으로 3년 단순 계산</b> — 예상 ${usd ? "EPS" : "영업이익"} 연평균 ${G(fg)} (컨센서스)${p12 ? ` · 지금 12개월 선행 PER ${n(p12, 1)}배${avg ? ` (10년 평균 ${n(avg, 1)}배)` : ""}` : ""}
    <ul class="irl">${d.card?.cyclical ? `<li class="kid-warn">⚠ 이익이 크게 오르내리는 업종이라 'PER 그대로' 계산은 빼요 — 이익 꼭대기에서 PER 이 가장 낮아 보이고, 이익이 꺾이면 주가가 먼저 내려요</li>`
      : `<li>PER 이 지금 그대로면 → 주가도 대략 연 ${G(fg)}</li>${back != null ? `<li>3년 뒤 PER 이 10년 평균으로 돌아가면 → 대략 연 ${G(back)}</li>` : ""}`}</ul>
    <span class="src">이익 성장 × PER 변화만 본 산수예요 · 배당·주식 수 변화는 뺐어요 · 매수·매도 추천이 아니에요</span></div>`;
  return `<h3>📏 이익 vs 주가 <span class="src">${esc(L.from)} → ${esc(L.to)} · ${n(L.y, 1)}년 · 영업이익 = 4분기 합 · 주가 = 배당 뺀 값</span></h3><div class="card">
    <div class="tbl-wrap"><table class="compact"><thead><tr><th style="text-align:left"></th><th>${L.y % 1 ? n(L.y, 1) : L.y}년 전</th><th>지금</th><th>몇 배</th><th>연평균</th></tr></thead><tbody>
      <tr><td style="text-align:left">영업이익</td><td>${M(L.op0)}</td><td>${M(L.op1)}</td><td>${L.op0 > 0 && L.op1 > 0 ? X(L.op0, L.op1) : "-"}</td><td>${G(L.op_cagr)}</td></tr>
      <tr><td style="text-align:left">주가</td><td>${W(L.px0)}</td><td>${W(L.px1)}</td><td>${X(L.px0, L.px1)}</td><td>${G(L.px_cagr)}</td></tr>
      ${r ? `<tr><td style="text-align:left">이익 대비 주가<br><span class="src">≈PER, 1배 위 = 비싸짐</span></td><td></td><td></td><td><b>${n(r, 1)}배</b></td><td>${G(ry)}</td></tr>` : ""}
    </tbody></table></div>
    <div class="kidbox">🐣 ${what}</div>
    ${fwd}
    <div class="note src">📌 읽는 법: 오래 보면 주가 상승률 ≈ 이익 성장률 + 값(PER)이 변한 몫. 같은 이익 성장이라도 싸게 산 한미반도체(PER 5~7배)는 이익 14배에 주가 120배, 비싸게 산 씨젠(PER 35배)은 이익 12배에 주가 4배 — 그래서 '이익이 얼마나 늘까'와 '지금 값이 과거보다 비싼가'를 같이 봐요. 반도체처럼 오르내림이 큰 회사는 시작·끝이 호황이냐 불황이냐에 따라 숫자가 크게 달라져요. 영업이익은 회사 전체 숫자라, 자사주를 많이 사서 주식 수가 줄면(애플) 주가가 이익보다 빨리 오른 것처럼 보이고 새 주식을 많이 찍으면 반대예요.</div></div>`;
}
// 📈 영업이익 성장률 (YoY): ⭐ 성장률 한눈에 안 영업이익률 바로 앞 (사용자 11/16, 🔑 핵심 지표에서 옮김) — 국내는 이 성장률로 PER 을 몇 배 줄지 정함
function opYoyHTML(d, k, FQ = [], pts = []) {  // 10년 분기 실적으로 계산 + 수집기 op_yoy(야후·네이버·DART) + kpi.yaml 같은 제목 그래프 손 숫자 · 기간 버튼(QN)만큼 · 끝에 예상 점선
  const L = d.longq || {}, base = {}, kOp = k.charts.find((c) => /^영업이익 성장률/.test(c.t));
  for (const [q, r] of Object.entries(L)) { const p = L[agoQ(q)]?.op; if (r.op != null && p > 0) base[q] = rnd1((r.op / p - 1) * 100); }
  const v = Object.fromEntries(Object.entries({ ...base, ...(d.op_yoy || {}), ...(kOp?.s[0]?.v || {}) }).sort(([a], [b]) => (a < b ? -1 : 1)).slice(-QN));
  if (!Object.keys(v).length) return "";
  const es = estSer(v, FQ, (x) => { const p = L[agoQ(x.q)]?.op; return p > 0 && x.op != null ? rnd1((x.op / p - 1) * 100) : null; });  // 1년 전 적자면 % 가 안 나옴
  const tt = turnOf(v, 5, ["가속", "둔화"], true);
  if (tt?.pt) pts.push(`영업이익 성장률 <b>${esc(tt.t)}</b> (${n(tt.f, 1)}% → ${n(tt.a, 1)}%)`);
  return kpiChart({ t: "영업이익 성장률 (YoY)", u: "%", s: [{ n: "영업이익", v }, ...(es ? [es] : [])], col: ["var(--s7)", "var(--s7)"], tag: growTag(tt && `성장 ${tt.t}`, /둔화|역성장/.test(tt?.t || "")),
    why: (kOp?.why || "1년 전 같은 분기보다 영업이익이 얼마나 늘었나 · 국내 종목은 이 성장률로 PER 을 몇 배 줄지 정해요") + (k.op_note ? ` · ⚠ ${k.op_note}` : "") + (es ? " · 점선 = 증권사 예상 평균 (컨센서스, 실적 아님)" : "") })
    || `<div class="qp"><div class="qt"><b>영업이익 성장률 (YoY)</b></div><div class="note">${Object.entries(v).map(([q, x]) => `${esc(q)} <b>${pct(x, 1, true)}</b>`).join(" · ")} <span class="src">분기 자료가 더 쌓이면 그래프로</span></div></div>`;
}
// 현금흐름(FCF = 영업현금흐름 − 설비투자): 야후 분기 재무제표 + 야후에 아직 없는 최신 분기는 kpi.yaml fcf_add (보도자료)
function fcfSeries(d, k, keep = 6) {
  const usd = d.currency === "USD", qs = Object.entries(d.qtrs || {}).filter(([, q]) => q.fcf != null).map(([e, q]) => ({ q: qLabel(e), fcf: q.fcf, capex: q.capex }));
  for (const [q, v] of Object.entries(k?.fcf_add || {})) if (!qs.some((x) => x.q === q)) qs.push({ q, fcf: v * (usd ? 1e6 : 1e8), add: true });
  return qs.slice(-keep);
}
function fcfTag(a, b) {  // 직전 분기 a → 이번 분기 b
  return a >= 0 && b < 0 ? ["적자 전환", "bad"] : a < 0 && b < 0 ? (b < a ? ["적자 폭 확대", "bad"] : ["적자 폭 축소", "warn"])
    : a < 0 ? ["흑자 전환", ""] : b >= a ? ["직전 분기보다 늘어남", ""] : ["직전 분기보다 줄어듦", "warn"];
}
function fcfBars(d, k) {  // 10년 분기 실적(longq ocf·capex: 한국 DART 현금흐름표 · 미국 SEC, 야후 분기 포함)이 있으면 그걸로 기간 버튼(QN)만큼
  const usd = d.currency === "USD", m = usd ? 1e6 : 1e8;
  const lq = Object.entries(d.longq || {}).filter(([, r]) => r.ocf != null && r.capex != null).map(([q, r]) => ({ q, ocf: r.ocf * m, fcf: (r.ocf - r.capex) * m, capex: -r.capex * m }));
  const s = lq.length >= 2 ? [...lq, ...fcfSeries(d, k, 99).filter((x) => x.add && !lq.some((z) => z.q === x.q))].sort((a, b) => (a.q < b.q ? -1 : 1)).slice(-QN) : fcfSeries(d, k, QN);
  if (s.length < 2) return "";
  const [t, cls] = fcfTag(s.at(-2).fcf, s.at(-1).fcf), cx = s.filter((x) => x.capex != null).at(-1), add = s.filter((x) => x.add).map((x) => x.q);
  const cap = (x) => (x.capex == null ? null : -Math.abs(x.capex));  // 야후 capex 는 음수, DART 는 위에서 음수로 → 그림은 늘 0 아래 (사용자 엑셀 그림처럼)
  // 설비투자 꼬리표: 앞선 4분기 평균보다 1.5배 넘게 / 3분의 2 아래 (📚 과거 실적 CapEx 막대에 있던 것 — 11/22 막대는 겹쳐서 뺌)
  const c5 = s.slice(-5).map(cap), pc = c5.slice(0, -1).filter((v) => v != null), ac = pc.length ? pc.reduce((a, b) => a + b, 0) / pc.length : 0;
  const tag = `<span class="qtag ${cls}">${t}</span>` + qTag(c5.at(-1) != null && ac ? (c5.at(-1) < ac * 1.5 ? "CapEx 대폭 상향" : c5.at(-1) > ac * 0.67 ? "CapEx 줄어듦" : "") : "");
  // 숫자 한 줄 (증권사 리포트처럼): 이번 분기 · 1년 전 · 최근 4분기 합 · 매출 대비
  const M = (v) => (v === 0 ? "0" : qMoney(v, usd).replace(/\.0+(?=B|조)/, "")), E = s.at(-1), y1 = s.find((x) => x.q === agoQ(E.q)), t4 = s.length >= 4 ? s.slice(-4) : null;
  const sum = (f) => t4.reduce((a, x) => a + f(x), 0), r4 = t4 && t4.every((x) => d.longq?.[x.q]?.rev > 0 && x.capex != null) ? sum((x) => d.longq[x.q].rev * m) : 0;
  const why = `${E.q.replace(/^(\d\d)\.(\d)Q$/, "$2Q$1")} FCF ${M(E.fcf)}${y1 ? ` (1년 전 ${M(y1.fcf)})` : ""}${t4 ? ` · 최근 4분기 합 ${M(sum((x) => x.fcf))}` : ""}${r4 ? ` = 매출의 ${n((sum((x) => x.fcf) / r4) * 100, 0)}% · 설비투자는 매출의 ${n((-sum(cap) / r4) * 100, 0)}%` : ""}`;
  // 사용자 11/21 엑셀 그림: 영업현금흐름(파랑) · 설비투자(주황, 0 아래) · FCF 선 3개, 📅 기간 버튼만큼 · 11/22 FCF 를 진한 색으로 (결론 숫자)
  return lineChart({ t: "💸 현금흐름 (OCF · CAPEX · FCF)", tag, labels: s.map((x) => x.q), zero: true, nice: true, fl: M, why,
    s: [{ n: "영업현금흐름 OCF", v: s.map((x) => x.ocf ?? (x.capex != null && x.fcf != null ? x.fcf + Math.abs(x.capex) : null)), col: "#2f6db5", nolab: true },  // 끝 숫자 3개는 위에서 겹쳐 잘림 → FCF 만 (셋 다 아래 범례에)
      { n: "설비투자 CAPEX", v: s.map(cap), col: "#e8873a", nolab: true }, { n: "FCF", v: s.map((x) => x.fcf), col: "var(--ink)" }],
    kid: `FCF = 영업현금흐름 − 설비투자예요. 진한 선이 0 위면 장사로 번 현금이 투자하고도 남았고, 0 아래면 모자랐다는 뜻이에요.${add.length ? ` ${add.join("·")} 는 보도자료 숫자라 FCF 만 있어요.` : ""}` })
    || kqBars("💸 현금흐름 (FCF)", s.map((x) => ({ q: x.q, fcf: usd ? x.fcf : x.fcf / 1e8 })), "fcf", null, "var(--s1)", usd ? "USD" : "KRW",  // 분기가 2개뿐이면 막대
      { tag, sub: `영업현금흐름 − 설비투자(CapEx)${cx ? ` · ${esc(cx.q)} CapEx ${qMoney(Math.abs(cx.capex), usd)}` : ""}` });
}
// 💸 영업이익 vs 이자비용 (야후 분기 재무제표 intx, 모든 종목 자동 — 사용자 11/11 코어위브 그림): 번 돈으로 이자를 몇 번 낼 수 있나
function intHTML(d) {
  const usd = d.currency === "USD", dv = usd ? 1e6 : 1e8, qs = Object.entries(d.qtrs || {}).filter(([, q]) => q.op != null && q.intx > 0 && !q.prelim).slice(-6);
  if (qs.length < 2) return "";
  const op = qs.map(([, q]) => q.op / dv), ix = qs.map(([, q]) => q.intx / dv), L = qs.map(([e]) => qLabel(e)), r = op.at(-1) / ix.at(-1), u = usd ? "백만$" : "억원";
  // 3년 연속 연간 이자보상배율 1 미만 = 채권은행 신용위험평가 '한계기업' 기준 (사용자 11/17)
  const yr = Object.entries(d.qtrs_y || {}).filter(([, q]) => q.op != null && q.intx > 0).slice(-3), zb = yr.length === 3 && yr.every(([, q]) => q.op < q.intx);
  const zl = zb ? `🚨 3년 연속 이자보상배율 1배 미만 (${yr.map(([e, q]) => `${e.slice(2, 4)}년 ${n(q.op / q.intx, 1)}배`).join(" · ")}) — 은행 신용위험평가의 '한계기업' 기준에 걸려요. ` : "";
  const tag = (op.at(-1) <= 0 ? "영업이익 적자" : `이자의 ${n(r, r >= 10 ? 0 : 1)}배`) + (zb ? " · 🚨 3년 연속 1배 미만" : "");
  if (op.every((v, i) => v >= 20 * ix[i]))  // 이자가 영업이익의 5% 미만이면 막대가 안 보여서 한 줄로
    return `<div class="qp"><div class="qt"><b>💸 영업이익 vs 이자비용 · ${tag}</b></div><div class="note">${L.map((q, i) => `${esc(q)} <b>${n(op[i] / ix[i], 0)}배</b>`).join(" · ")}<br><span class="src">이자가 영업이익의 5%도 안 돼요 — 이자 부담은 거의 없어요 (야후 분기 재무제표)</span></div></div>`;
  const g = (a) => (a.length >= 5 && a.at(-5) > 0 && a.at(-1) > 0 ? (a.at(-1) / a.at(-5) - 1) * 100 : null), go = g(op), gi = g(ix);
  const kid = zl + (op.at(-1) <= 0 ? "파란 막대(영업이익)가 0 아래예요. 본업에서 아직 돈을 못 벌어서 이자는 빌린 돈이나 가진 현금으로 내고 있어요."
    : r < 1 ? `파란 막대(영업이익)가 주황 막대(이자)보다 작아요. 본업으로 번 돈이 이자의 ${n(r, 1)}배라 이자를 다 못 내요. 파란 막대가 주황을 따라잡는지가 핵심이에요.`
    : r < 3 ? `본업으로 번 돈이 이자의 ${n(r, 1)}배예요. 이자는 낼 수 있지만 여유가 크지 않아요 — 이자가 이익보다 빨리 늘면 위험해요.`
    : `본업으로 번 돈이 이자의 ${n(r, 1)}배라 이자 부담은 작은 편이에요.`);
  return keyChart({ t: `💸 영업이익 vs 이자비용 · ${tag}`, u, d: Math.max(...op.map(Math.abs), ...ix) < 100 ? 1 : 0, side: true, tbl: true, q: L, col: ["#2f6db5", "#e8873a"],
    bars: [{ n: "영업이익 (회계 기준)", v: op }, { n: "이자비용", v: ix }],
    why: `야후 분기 재무제표 · 영업이익 ÷ 이자 = 이자보상배율 (1배 아래면 번 돈으로 이자를 다 못 냄)${go != null && gi != null ? ` · 1년 새 영업이익 ${pct(go, 0, true)}, 이자 ${pct(gi, 0, true)}` : ""} · 야후 반영 전 최신 분기는 빠져요`, kid });
}
// 💰 배당 추적 (사용자 11/12 코스트코 그림 4장, stocks.yaml div_track → det.dtrack = score.us_div): 3개 숫자 → 특별 포함 연간 배당 → 정기 & 인상률 → 특별배당 때 배당률 → 올해 배당률·주가
function divHTML(d) {
  const v = d.dtrack;
  if (!v?.years?.length) return "";
  const Y = v.years, yl = (y) => String(y).slice(2), pend = (v.spc || []).filter((s) => s.ann && s.pay);
  const big = (l, x, s) => `<div><div class="irc-l">${l}</div><b style="font-size:20px">${x}</b>${s ? ` <span class="src">${s}</span>` : ""}</div>`;
  const top = `<div class="irc"><div class="irc-box"><div class="irc-3">${big("연속 배당 지급", `${v.pay[0]}년`, `${v.pay[1]}~`)}${big("연속 배당 인상", `${v.inc[0]}년`, `${v.inc[1]}~`)}${big("5년 평균 인상률", v.avg5 == null ? "-" : `${n(v.avg5, 1)}%`)}</div>
    <div class="c" style="border-top:1px solid var(--border);padding-top:6px;margin-top:6px">정기 배당률 <b>${n(v.yld, 2)}%</b> <span class="src">(1년 $${n(v.rate, 2)} ÷ $${n(v.price, 2)})</span>${v.yld_all ? ` · 특별 포함 <b class="irU">${n(v.yld_all, 1)}%</b>` : ""}</div>
    ${pend.map((s) => `<div class="c">💰 특별배당 <b>$${n(s.amt, 2)}</b> 발표 ${esc(s.d.slice(5).replace("-", "/"))} · 지급 ${esc(String(s.pay).slice(5).replace("-", "/"))}${s.src ? ` <span class="src">${esc(s.src)}</span>` : ""}</div>`).join("")}</div></div>`;
  const sp = Y.filter(([, , s]) => s > 0).map(([y, , s]) => `${yl(y)}년 $${n(s, 0)}`).join(" · ");
  const a = keyChart({ t: "특별배당 포함 연간 배당", u: "달러", d: 1, q: Y.map(([y]) => yl(y)), col: ["var(--muted)", "#e03c31"],
    bars: [{ n: "정기배당", v: Y.map(([, r]) => r) }, { n: "특별배당", v: Y.map(([, , s]) => s || null) }],
    why: `야후 배당 내역 · 연도 = 배당락일 기준 (연말 특별배당은 지급 연도와 1년 다를 수 있어요)${pend.length ? " · 올해 특별배당은 발표 숫자 (야후에 들어오면 자동으로 바뀜)" : ""}`, note: sp && `특별배당: ${sp}` });
  const Y10 = Y.slice(-10), G10 = v.growth.slice(-10);  // 숫자 두 자리라 10년만 (안 겹치게)
  const b = keyChart({ t: "연간 정기배당 & 인상률", u: "달러", d: 2, q: Y10.map(([y]) => yl(y)), bars: [{ n: "연간 정기배당", v: Y10.map(([, r]) => r) }],
    pct: { n: "정기배당 인상률", v: G10.map(([, g]) => g) }, why: "특별배당 뺀 정기배당만 · 올해는 한 해 몫을 다 준 뒤에 들어가요",
    kid: `정기배당을 ${v.inc[0]}년 동안 해마다 올렸어요.${v.avg5 == null ? "" : ` 최근 5년은 해마다 평균 ${n(v.avg5, 0)}%씩 올렸어요.`}` });
  const S = (v.spc || []).slice(-6);
  const c = S.length ? keyChart({ t: "특별배당 때 배당률 (정기 + 특별)", u: "%", d: 1, tbl: true, q: S.map((s) => s.d.slice(0, 4)), col: ["var(--muted)", "#e03c31"],
    bars: [{ n: "정기 배당률", v: S.map((s) => s.ry) }, { n: "특별 배당률", v: S.map((s) => s.sy) }],
    why: `${S.some((s) => s.ann) ? "발표일 종가" : "배당락 전날 종가"} 기준 · 정기 = 그때 1년치 정기배당 ÷ 주가 · ${S.map((s) => `${s.d.slice(2).replace(/-/g, ".")} $${n(s.amt, 0)}`).join(" · ")}`,
    kid: "평소 배당률은 1%도 안 되지만, 특별배당을 주는 해에는 몇 %가 더 붙어요." }) : "";
  const t = v.ytd || {}, D = t.d || [], tk = (i) => (i && D[i].slice(0, 2) !== D[i - 1].slice(0, 2) && +D[i].slice(0, 2) % 2 ? `${+D[i].slice(0, 2)}월` : "");
  const e = lineChart({ t: "올해 정기 배당률", labels: D, tick: tk, fl: (x) => `${n(x, 2)}%`, s: [{ n: "정기 배당률", v: t.y || [], col: "var(--ink)" }],
    tag: v.yld_all ? ` <span class="src">특별 포함 <b class="irU">${n(v.yld_all, 1)}%</b></span>` : "", why: "그날까지 마지막 정기배당 × 한 해 횟수 ÷ 그날 종가 — 주가가 오르면 내려가요" });
  const f = lineChart({ t: `올해 주가${v.ytd_pct == null ? "" : ` ${pct(v.ytd_pct, 1, true)}`}`, labels: D, tick: tk, fl: (x) => `$${n(x, 0)}`,
    s: [{ n: "주가", v: t.p || [], col: "var(--muted)" }, { n: "올해 고점 대비 -10% 아래", v: t.dd || [], col: "#e03c31", nolab: true }, { n: "200일선", v: t.ma || [], col: "var(--s1)" }],
    why: `야후 종가 (배당으로 깎지 않은 값) · ${v.date || ""}까지` });
  return `<h3>💰 배당 추적 <span class="src">정기·특별 나눠서 · 야후 배당 내역 자동</span></h3><div class="card">${top}<div class="qgrid" style="margin-top:8px">${a}${b}${c}${e}${f}</div></div>`;
}
// 🔁 반복되는 패턴 메모 (kpi.yaml patterns): 예전 같은 일 → 그 뒤 숫자 흐름 → 이번 · 다음에 확인할 것 · 확인 결과
function patternHTML(p) {
  const li = (x) => `<li${x.startsWith("⚠") ? ' class="kid-warn"' : ""}>${esc(x)}</li>`;
  return `<div class="warnbox" style="margin-top:8px"><b>🔁 ${esc(p.t)}</b> <span class="src">${esc(p.date || "")}</span>
    ${(p.steps || []).length ? `<div style="margin-top:4px">${p.steps.map((s) => `<b>${esc(s.q)}</b> ${esc(s.v)}${s.note ? ` <span class="src">(${esc(s.note)})</span>` : ""}`).join(" → ")}</div>` : ""}
    <ul class="irl">${(p.lines || []).map(li).join("")}</ul>
    ${p.check ? `<div>👀 <b>확인할 때</b>: ${esc(p.check)}</div>` : ""}${p.result ? `<div>✅ <b>결과</b>: ${esc(p.result)}</div>` : ""}
    ${p.src ? `<div class="src" style="margin-top:4px">출처: ${esc(p.src)}</div>` : ""}</div>`;
}
// 1년 전 같은 분기(±20일)와 비교한 성장률 {달력 분기: %} — 결산 달이 다른 회사(엔비디아·마이크론)도 '끝나기 45일 전'이 든 달력 분기로 맞춤
function yoyOf(rows) {
  const T = (e) => new Date(e).getTime(), out = {};
  const cq = (e) => { const t = new Date(T(e) - 45 * 864e5); return `${String(t.getFullYear()).slice(2)}.${Math.floor(t.getMonth() / 3) + 1}Q`; };
  for (const [e, v] of [...rows].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const p = rows.find(([e2]) => Math.abs(T(e) - 365.25 * 864e5 - T(e2)) < 20 * 864e5);
    if (p && p[1] > 0 && v != null) out[cq(e)] = rnd1((v / p[1] - 1) * 100);
  }
  return out;
}
const lastQN = (o) => Object.fromEntries(Object.entries(o).slice(-QN));  // 📅 기간 버튼만큼 (기본 11분기)
// 다음 분기 예상 (사용자 11/16 "예상치 나온 거까지", 모든 종목): kq.fwd — 한국 = 와이즈리포트 분기 컨센서스(매출·영업이익), 미국 = 야후 0q·+1q 매출 평균
function fwdQ(d) {  // [{q:'26.4Q', rev, op}] 실제 실적 뒤 분기만 · 단위는 longq 와 같게 (한국 억원 · 미국 백만$) · 미국 결산 달이 달라도 '끝나기 45일 전' 달력 분기로
  const lastA = Object.keys(d.longq || {}).sort().at(-1) || "", m = d.currency === "USD" ? 1e6 : 1;
  const cq = (e) => { const t = new Date(new Date(e).getTime() - 45 * 864e5); return `${String(t.getFullYear()).slice(2)}.${Math.floor(t.getMonth() / 3) + 1}Q`; };
  return (d.kq?.fwd || []).map((x) => ({ q: x.end ? cq(x.end) : String(x.q).replace(/E$/, ""), rev: x.sales == null ? null : x.sales / m, op: x.op == null ? null : x.op / m }))
    .filter((x) => /^\d\d\.\dQ$/.test(x.q) && x.q > lastA);
}
function estSer(main, F, f) {  // 점선 선: 마지막 실제 값에서 시작 → '26.4QE'
  const lq = Object.keys(main).sort().at(-1), v = Object.fromEntries(F.map((x) => [x.q + "E", f(x)]).filter(([, y]) => y != null));
  return lq && Object.keys(v).length ? { n: "예상 (컨센서스)", dash: true, v: { [lq]: main[lq], ...v } } : null;
}
// ⭐ 성장률 한눈에 (애플·팔란티어 요약 그림처럼): 매출 성장률 · 매출총이익률 · 영업이익률 · 제품별 · 지역별 (+ 고객·부문 비중)
// 숫자는 자동(10년 분기 실적·segments.yaml) — 별표·가이던스·지역·조정 이익률은 config/growth.yaml, 📍 변곡점·🐣 설명은 여기서 계산
let GROWTH = null;
const GROW_RE = /^매출 성장률|^영업이익 성장률|지역별 성장률|해외 매출 성장률|국내·해외 매출 성장률/;  // kpi.yaml 의 이 그래프는 🔑 핵심 지표 대신 이 칸에
const agoQ = (q) => `${String(+q.slice(0, 2) - 1).padStart(2, "0")}${q.slice(2)}`;  // '26.3Q' → '25.3Q'
function revYoy(d) {  // 10년 분기 실적 (키 = 달력 분기 '26.3Q') — 없으면 야후 분기 실적
  const L = d.longq || {}, v = {};
  for (const q of Object.keys(L).sort()) { const p = L[agoQ(q)]; if (p?.rev > 0 && L[q].rev != null) v[q] = rnd1((L[q].rev / p.rev - 1) * 100); }
  return lastQN(Object.keys(v).length >= 2 ? v : yoyOf(Object.entries(d.qtrs || {}).filter(([, q]) => q.rev).map(([e, q]) => [e, q.rev])));
}
function margin(d, key) {  // 매출총이익률(gp)·영업이익률(op) {분기: %}
  const L = d.longq || {};
  return lastQN(Object.fromEntries(Object.keys(L).sort().filter((q) => L[q].rev > 0 && L[q][key] != null).map((q) => [q, rnd1((L[q][key] / L[q].rev) * 100)])));
}
// 📍 변곡점: 오르다 1~2분기 전 꼭대기를 찍고 내려오면 '고점 찍고 둔화', 내리다 바닥에서 오르면 '바닥 찍고 반등', 0 을 넘나들면 '플러스·역성장 전환'
// 그 밖엔 'n분기 연속 가속·둔화' (th/2 보다 작은 움직임은 제자리로 봄)
function turnOf(v, th, w, zero) {  // v = {분기: 값}, th = 의미 있는 변화(%p), w = ["가속","둔화"]|["상승","하락"], zero = 0 을 넘나드는 걸 볼지(성장률)
  const x = Object.values(v).filter((y) => y != null), n = x.length;
  if (n < 2) return null;
  const a = x[n - 1], b = x[n - 2], d1 = a - b, o = { a, b, f: b, up: d1 >= 0, pt: false };
  if (zero && b < 0 && a >= 0) return { ...o, t: "플러스 전환", pt: true };
  if (zero && b >= 0 && a < 0) return { ...o, t: "역성장 전환", pt: true };
  if (zero) th = Math.max(th, Math.max(...x.map(Math.abs)) * 0.1);  // 성장률이 100%대면 3%p 흔들림은 잡음
  const sg = (i) => { const dd = x[i] - x[i - 1]; return Math.abs(dd) < th / 2 ? 0 : Math.sign(dd); };
  const hist = x.slice(0, -1), ex = d1 < 0 ? Math.max(...hist) : Math.min(...hist), p = hist.lastIndexOf(ex);
  const into = p >= 1 && (d1 < 0 ? ex > x[p - 1] : ex < x[p - 1]);  // 오르다 찍은 꼭대기(내리다 찍은 바닥)인가
  if (into && n - 1 - p <= 2 && Math.abs(a - ex) >= th && Math.abs(d1) >= th / 2) return { ...o, f: ex, t: d1 < 0 ? `고점 찍고 ${w[1]}` : "바닥 찍고 반등", pt: true };
  if (sg(n - 1) === 0) return { ...o, t: a >= Math.max(...x) - th / 2 ? "최고 수준 유지" : a <= Math.min(...x) + th / 2 ? "최저 수준 머묾" : "비슷한 흐름" };
  let k = 1;
  while (n - 1 - k >= 1 && sg(n - 1 - k) === sg(n - 1)) k++;
  return { ...o, t: k >= 2 ? `${k}분기 연속 ${w[d1 > 0 ? 0 : 1]}` : w[d1 > 0 ? 0 : 1] };
}
function growTag(t, bad) { return t ? `<span class="qtag${bad ? " bad" : ""}">${esc(t)}</span>` : ""; }
function guideOf(G, d, key, si = 0) {  // growth.yaml guide → 그래프 끝 점선 범위 {q, lo, hi, si} (연간 가이던스는 글로만)
  const x = G?.guide;
  if (!x || !/^\d\d\.\dQ$/.test(x.q || "")) return null;
  let r = x[key];
  if (key === "rev_yoy" && !r && x.rev) { const p = d.longq?.[agoQ(x.q)]?.rev; r = p > 0 ? x.rev.map((v) => rnd1((v / p - 1) * 100)) : null; }
  if (key === "opm" && !r && x.op && x.rev) r = x.op.map((v, i) => rnd1((v / x.rev[i]) * 100));  // 영업이익 금액으로 준 가이던스(아마존) → 이익률로 계산
  return r ? { q: x.q, lo: Math.min(...r), hi: Math.max(...r), si } : null;
}
// 💰 매출원가율·판관비율 + 판관비 쪼개 보기 (사용자 11/10, 한화 삼양 리포트처럼 광고선전비율·운반비율 — 모든 종목)
//   비율 = 10년 분기 실적(longq) · 쪼개기: 한국 = 전자공시 연결 주석 '판매비와관리비' 표 (tools/dart_sga.py, 억원), 미국 = 야후 분기 연구개발·판매마케팅·일반관리
const SGA_CAT = [["인건비", /급여|상여|퇴직|복리후생|주식보상|종업원|인건비/], ["광고·판촉비", /광고|판매촉진|판촉|마케팅|홍보|견본/],
  ["운반·물류비", /운반|운송|물류|수출제비|보관|배송/], ["연구개발비", /연구|개발비/], ["감가상각비", /^(?!.*대손).*상각/], ["수수료·용역비", /수수료|용역|위탁|외주/]];
function costCards(d, pts, dup) {  // dup = 맨 위 💸 비용 구조에 같은 원가율·판관비율 그림이 있음 → 쪼개 보기만
  const L = d.longq || {}, usd = d.currency === "USD", out = [];
  const lq = Object.keys(L).sort().filter((q) => L[q].rev > 0 && L[q].gp != null && L[q].op != null).slice(-QN);  // 매출총이익이 아직 없는 잠정 실적 분기는 빼고
  const cg = Object.fromEntries(lq.map((q) => [q, rnd1(100 - (L[q].gp / L[q].rev) * 100)]));
  const sg = Object.fromEntries(lq.map((q) => [q, rnd1(((L[q].gp - L[q].op) / L[q].rev) * 100)]));
  const sn = usd ? "판관비율 (연구개발 포함)" : "판관비율", tt = turnOf(sg, 0.8, ["상승", "하락"]);
  if (tt?.pt) pts.push(`${sn} <b>${esc(tt.t)}</b> (${n(tt.f, 1)}% → ${n(tt.a, 1)}%)`);
  if (Object.keys(cg).length >= 2 && !(dup && lq.length >= 4)) out.push(kpiChart({ t: "매출원가율 · 판관비율", u: "%", s: [{ n: "매출원가율", v: cg }, { n: sn, v: sg }], col: ["var(--s3)", "var(--s4)"],
    tag: tt ? growTag(`판관비율 ${tt.t}`, /상승|반등/.test(tt.t)) : "", why: "100원어치 팔 때 재료·생산비(원가)와 인건비·광고·운반비(판관비)로 몇 원 나가나 · 100 − 둘 = 영업이익률" }));
  // 쪼개기 {분기: {묶음: 금액}} — 한국 억원(DART), 미국 달러(야후 qtrs, 분기 끝 날짜 → '26.3Q')
  const parts = {}, names = {};
  if (d.sga?.q) for (const [q, it] of Object.entries(d.sga.q)) {
    parts[q] = {};
    for (const [nm, v] of Object.entries(it)) {
      const c = (SGA_CAT.find(([, re]) => re.test(nm)) || ["기타"])[0];
      parts[q][c] = (parts[q][c] || 0) + v;
      (names[c] ??= new Set()).add(nm.replace(/,\s*판관비$/, ""));
    }
  } else if (usd) for (const [e, x] of Object.entries(d.qtrs || {})) {
    if (!x.rev || (x.rnd == null && x.sm == null && x.ga == null)) continue;
    parts[`${e.slice(2, 4)}.${Math.ceil(+e.slice(5, 7) / 3)}Q`] = { 연구개발비: x.rnd || 0, "판매·마케팅비": x.sm || 0, 일반관리비: x.ga || 0, rev: x.rev };
  }
  const rev = (q) => (usd && !d.sga ? parts[q].rev : L[q]?.rev);
  const qs = Object.keys(parts).filter((q) => rev(q) > 0).sort().slice(-QN);
  if (qs.length < 2) return out;
  const cats = [...new Set(qs.flatMap((q) => Object.keys(parts[q])))].filter((c) => c !== "rev" && (parts[qs.at(-1)][c] || 0) / rev(qs.at(-1)) >= 0.003)  // 매출의 0.3% 넘는 묶음만
    .sort((a, b) => (parts[qs.at(-1)][b] || 0) - (parts[qs.at(-1)][a] || 0));
  const s = cats.slice(0, 7).map((c) => ({ n: c, v: Object.fromEntries(qs.map((q) => [q, parts[q][c] == null ? null : rnd1((parts[q][c] / rev(q)) * 100)])) }));
  const grp = ["운반·물류비", "광고·판촉비", "수수료·용역비"].filter((c) => names[c]).map((c) => `${c} = ${[...names[c]].slice(0, 4).join("·")}`).join(" · ");
  out.push(kpiChart({ t: "판관비 쪼개 보기 (매출 대비 %)", u: "%", s, col: ["var(--s1)", "var(--s2)", "var(--s3)", "var(--s4)", "var(--s7)", "var(--muted)", "var(--ink-2)"],
    why: d.sga ? `전자공시(DART) 연결 주석 판관비 표 · 손익계산서와 15% 넘게 안 맞는 분기는 뺌${grp ? ` · ${grp}` : ""}` : "야후 분기 실적 (회사가 나눈 연구개발·판매마케팅·일반관리비)" }));
  return out;
}
function growAllHTML(code, d, k) {
  const G = GROWTH?.[code] || GROWTH?.[KPI_ALIAS[code]] || {}, st = new Set((G.star || []).map((s) => s.split(":")[0]));
  const starLine = (kind) => (G.star || []).filter((s) => s.startsWith(kind + ":")).map((s) => s.slice(kind.length + 1));
  const pts = [], cards = [];  // pts = 📍 변곡점 한 줄씩
  // 사용자 11/15 "매출총이익률 그림이 겹침": 맨 위 📊 실적 4칸·💸 비용 구조(fin4HTML)에 이미 있는 이익률·원가율 그림은 여기서 빼기 — 가이던스 점선·회사 조정·⭐ 가 붙은 칸만 남김 (📍 변곡점 줄은 그대로 계산)
  const F4 = Object.values(d.longq || {}).filter((q) => q.rev != null && q.op != null).length >= 4;
  const pp = (a, b) => `${n(b, 1)}% → ${n(a, 1)}%`;
  // ① 매출 성장률 — kpi.yaml 에 직접 적은 그래프가 있으면 그것
  // kpi.yaml 손 숫자(보통 5분기)가 있으면 그게 먼저 — 겹치는 분기가 자동 계산과 거의 같을 때만 앞쪽을 자동으로 채움 (기간 버튼, 순영업수익처럼 다른 숫자면 안 섞음)
  const kRev = k.charts.find((c) => /^매출 성장률/.test(c.t)), kv = kRev?.s[0]?.v || {}, av = revYoy(d), ov = Object.keys(kv).filter((q) => av[q] != null);
  const mix = ov.length && ov.every((q) => Math.abs(av[q] - kv[q]) <= Math.max(3, Math.abs(kv[q]) * 0.1));
  const rv = kRev ? lastQN(Object.fromEntries(Object.entries(mix ? { ...av, ...kv } : kv).sort(([a], [b]) => (a < b ? -1 : 1)))) : av, rg = guideOf(G, d, "rev_yoy");
  const rt = turnOf(rv, 2, ["가속", "둔화"], true), last = Object.keys(rv).sort().at(-1);
  if (rt?.pt) pts.push(`매출 성장률 <b>${esc(rt.t)}</b> (${pp(rt.a, rt.f)})`);
  const rgT = rg && rt ? ((rg.lo + rg.hi) / 2 < rt.a - 2 ? "성장 둔화 전망" : (rg.lo + rg.hi) / 2 > rt.a + 2 ? "성장 가속 전망" : "비슷한 성장 전망") : null;
  const FQ = fwdQ(d), EN = " · 점선 = 증권사 예상 평균 (컨센서스, 실적 아님)";
  const re = estSer(rv, FQ, (x) => { const p = d.longq?.[agoQ(x.q)]?.rev; return p > 0 && x.rev != null ? rnd1((x.rev / p - 1) * 100) : null; });
  cards.push(kpiChart({ ...(kRev || {}), t: "매출 성장률 (YoY)", u: "%", s: [{ n: "매출", v: rv }, ...(re ? [re] : [])], g: rg, star: st.has("rev"), col: ["var(--s1)", "var(--s1)"],
    tag: growTag(rgT || (rt && `성장 ${rt.t}`), /둔화|역성장/.test(rgT || rt?.t || "")),
    why: (kRev?.why || "1년 전 같은 분기보다 매출이 얼마나 늘었나 · 분기 실적으로 자동") + (re ? EN : "") }));
  // ② 매출총이익률 ③ 영업이익률 (회사 '조정' 숫자가 있으면 선 두 개)
  const mg = (key, t, col, gk, extra) => {
    const v = margin(d, key), s = [{ n: extra ? "회계 기준" : t, v }, ...(extra ? [{ n: "회사 조정", v: lastQN(extra) }] : [])];
    if (Object.keys(v).length < 2) return;
    const main = extra ? s[1].v : v, tt = turnOf(main, 0.8, ["상승", "하락"]), gd = guideOf(G, d, extra ? "adj_opm" : gk, extra ? 1 : 0);
    if (tt?.pt) pts.push(`${extra ? "조정 " : ""}${t} <b>${esc(tt.t)}</b> (${pp(tt.a, tt.f)})`);
    const gT = gd && tt ? ((gd.lo + gd.hi) / 2 < tt.a - 0.8 ? "마진 하락 전망" : (gd.lo + gd.hi) / 2 > tt.a + 0.8 ? "마진 상승 전망" : "마진 유지 전망") : null;
    const es = key === "op" && !extra ? estSer(v, FQ, (x) => (x.rev > 0 && x.op != null ? rnd1((x.op / x.rev) * 100) : null)) : null;  // 매출총이익 예상은 안 나옴 → 영업이익률만
    if (es) s.push(es);
    if (!F4 || gd || extra || es || st.has(gk)) cards.push(kpiChart({ t, u: "%", s, g: gd, star: st.has(gk), col: extra ? [col, "var(--s3)"] : [col, col],
      tag: growTag(gT || (tt && `마진 ${tt.t}`), /하락/.test(gT || tt?.t || "")),
      why: (key === "gp" ? "100원어치 팔아 재료·생산비를 빼고 남는 돈" : `인건비·광고·연구비까지 빼고 남는 돈${extra ? " · 회사 조정 = 주식 보상 비용 등을 뺀 숫자 (회사가 이걸로 말함)" : ""}`) + (es ? EN : "") }));
  };
  mg("gp", "매출총이익률", "var(--s2)", "gm");
  cards.push(opYoyHTML(d, k, FQ, pts));  // 영업이익 성장률은 영업이익률 앞 (사용자 11/16)
  mg("op", "영업이익률", "var(--s4)", "opm", G.adj_opm);
  cards.push(...costCards(d, pts, F4));
  // ④ 제품·부문별 성장률 (segments.yaml 금액, 비중 3% 넘는 큰 제품 5개까지)
  const ps = segPeriods(d.seg);
  if (ps.length) {
    const col = segColors(ps), lastS = ps.at(-1)[1], sl = starLine("prod");
    const yo = ps.map(([q, , a]) => [q, a, segAgo(ps, q)?.[2]]).filter(([, a, p]) => a && p).slice(-QN);
    const top = Object.keys(col).filter((s) => lastS[s] >= 3).slice(0, 5);
    const s = top.map((nm) => ({ n: nm, star: sl.includes(nm), v: Object.fromEntries(yo.filter(([, a, p]) => p[nm] > 0 && a[nm] != null).map(([q, a, p]) => [segQ(q), rnd1((a[nm] / p[nm] - 1) * 100)])) }));
    if (yo.length >= 2) cards.push(multiCard("제품·부문별 성장률 (YoY)", s, top.map((nm) => col[nm]), st.has("prod"), "부문", pts));
    // ⑥ 고객·부문 비중 — 1등이 바뀌면 변곡점 ('상업 첫 추월')
    if (st.has("mix") && ps.length >= 2) {
      const P = ps.slice(-QN), names = Object.keys(col).slice(0, 3), lead = (sh) => Object.keys(sh).sort((a, b) => sh[b] - sh[a])[0];
      const now = lead(P.at(-1)[1]), was = lead(P.at(-2)[1]), first = !P.slice(0, -1).some(([, sh]) => lead(sh) === now);
      const tag = now !== was ? `${now} ${first ? "첫" : "다시"} 추월` : `${now} 비중 1위 유지`;
      if (now !== was) pts.push(`고객·부문 비중 <b>${esc(now)}이 ${esc(was)} 추월</b>${first ? ` (최근 ${P.length}분기 중 처음)` : ""} (${n(P.at(-1)[1][now], 1)}% vs ${n(P.at(-1)[1][was], 1)}%)`);
      cards.push(kpiChart({ t: "고객·부문 비중", u: "%", col: names.map((nm) => col[nm]), star: true, tag: growTag(tag, false),
        s: names.map((nm) => ({ n: nm, v: Object.fromEntries(P.map(([q, sh]) => [segQ(q), rnd1(sh[nm] || 0)])) })), why: "매출 100 중 몇이 어디서 나오나" }));
    }
  }
  // ⑤ 지역별 성장률: growth.yaml region → 없으면 kpi.yaml 의 지역·해외 성장률 그래프
  const kReg = k.charts.find((c) => /지역별 성장률|해외 매출 성장률|국내·해외 매출 성장률/.test(c.t));
  const reg = G.region ? Object.entries(G.region).map(([nm, v]) => ({ n: nm, v: lastQN(Object.fromEntries(Object.entries(v).sort())) })) : kReg?.s;
  if (reg?.length) {
    const sl = starLine("region");
    cards.push(multiCard("지역별 매출 성장률 (YoY)", reg.map((s) => ({ ...s, star: sl.includes(s.n) })), null, st.has("region"), "지역", pts, G.region_src || kReg?.why));
  }
  // ⑦ 국가·지역별 매출 비중 — 사용자 11/18 엔비디아 그림 "매출 성장률·매출총이익률·부문별 성장률·국가별 비중은 모든 종목 같게" → 📈 10년 실적 추이의 쌓은 막대를 여기로 옮김 (같은 그림 두 번 금지)
  cards.push(stackChart("🌍 국가·지역별 매출 비중", d.segq?.geo, QN, d.currency === "USD", d.longq, d.segq?.src_geo));
  if (!cards.some(Boolean)) return "";
  // 🧭 가이던스 줄 + 🐣 쉬운 설명 (숫자 → 그림 → 🐣)
  const usd = d.currency === "USD", x = G.guide, gTxt = x ? [x.rev_yoy && `매출 ${pct(x.rev_yoy[0], 0, true)}~${n(x.rev_yoy[1], 0)}%`,
    x.rev && `매출 ${usd ? (x.rev[1] < 1e4 ? `$${n(x.rev[0])}~${n(x.rev[1])}M` : `$${n(x.rev[0] / 1e3, 1)}~${n(x.rev[1] / 1e3, 1)}B`) :`${kpiF(x.rev[0], "억원")}~${kpiF(x.rev[1], "억원")}`}${rg ? ` (YoY ${pct(rg.lo, 0, true)}~${n(rg.hi, 0)}%)` : ""}`,
    x.gm && `매출총이익률 ${[...new Set(x.gm)].join("~")}%`, x.opm && `영업이익률 ${x.opm.join("~")}%`, x.adj_opm && `조정 영업이익률 ${x.adj_opm.join("~")}%`,
    x.op && `영업이익 ${usd ? `$${n(x.op[0] / 1e3, 1)}~${n(x.op[1] / 1e3, 1)}B` : `${kpiF(x.op[0], "억원")}~${kpiF(x.op[1], "억원")}`}${x.rev ? " (그래프 이익률은 이걸로 계산)" : ""}`,
    x.affo && `주당 AFFO $${x.affo.join("~")}`].filter(Boolean).join(" · ") || "숫자 가이던스 없음" : "";
  const gmv = margin(d, "gp"), opv = margin(d, "op"), gl = Object.values(gmv).at(-1), ol = Object.values(opv).at(-1);
  const kid = [rt && `매출이 1년 전 같은 때보다 ${n(Math.abs(rt.a), 1)}% ${rt.a >= 0 ? "늘었어요" : "줄었어요"}${Math.abs(rt.a - rt.b) >= 1 ? ` — 늘어나는 속도는 ${rt.a > rt.b ? "빨라졌어요" : "느려졌어요"} (${pp(rt.a, rt.b)})` : ""}.`,
    gl != null && `100원어치 팔면 재료·생산비를 빼고 ${n(gl, 0)}원이 남고${ol != null ? `, 인건비·광고비까지 빼면 ${n(ol, 0)}원이 남아요` : "요"}.`,
    rgT && `회사는 다음 분기에 ${rgT.replace(" 전망", "")}${rgT.includes("둔화") ? "를" : "을"} 예상했어요 (가이던스).`,
    re && `증권사들은 ${Object.keys(re.v).slice(1).map((q) => `${q.slice(0, -1)} 매출이 1년 전보다 ${n(Math.abs(re.v[q]), 0)}% ${re.v[q] >= 0 ? "늘" : "줄"}`).join(", ")} 걸로 봐요 (점선, 실제 실적이 나오면 바뀌어요).`].filter(Boolean).join(" ");
  return `<div class="grww" data-code="${esc(code)}"><h3>⭐ 성장률 한눈에 <span class="src">${esc(last || "")}까지${FQ.length ? ` + 예상 ${FQ.map((x) => esc(x.q) + "E").join("·")}` : ""} · 실적이 나오면 자동으로 이어 그려요 · ⭐ = 이 회사 주가를 가장 움직이는 칸</span></h3>${qnChips(d)}<div class="card">
    ${G.why ? `<div class="note" style="margin-top:0">⭐ <b>이 회사 핵심</b>: ${esc(G.why)}</div>` : ""}
    ${G.once ? `<div class="note" style="color:var(--warn-ink);font-weight:600">⚠ 한 번만 있는 일: ${esc(G.once)}</div>` : ""}
    <div class="note">📍 <b>변곡점</b>:${pts.length ? pts.slice(0, 6).join(" · ") + (pts.length > 6 ? ` <span class="src">외 ${pts.length - 6}개는 그래프 꼬리표에</span>` : "") : "이번 분기는 큰 방향 전환 없음 (흐름 그대로)"}</div>
    ${gTxt ? `<div class="note">🧭 <b>회사 가이던스${x.q ? ` (${esc(x.q)})` : ""}</b>:${gTxt}${x.note ? ` <span class="src">${esc(x.note)}</span>` : ""} <span class="src">${esc(x.date || "")}${x.src ? ` · <a href="${esc(x.src)}" target="_blank" rel="noopener">원문</a>` : ""}</span></div>` : ""}
    <div class="qgrid" style="margin-top:8px">${cards.join("")}</div>
    ${kid ? `<div class="kidbox" style="margin-top:8px">🐣 ${kid}</div>` : ""}</div></div>`;
}
// 선 여러 개 (제품별·지역별 성장률): 꼬리표 = '전 부문 둔화' · 'A·B 역성장' · 별표 선 상태, 꺾인 선은 📍 에
function multiCard(t, s, col, star, word, pts, why) {
  col = col || ["var(--s1)", "var(--s2)", "var(--s3)", "var(--s4)", "var(--s7)", "var(--muted)", "var(--ink-2)"];  // 지역이 7개여도 색이 겹치지 않게
  const tr =s.map((x) => [x.n, turnOf(x.v || {}, 3, ["가속", "둔화"], true), x.star]).filter(([, r]) => r);
  if (!tr.length) return kpiChart({ t, u: "%", s, col, star, why });
  const neg = tr.filter(([, r]) => r.a < 0).map(([nm]) => cut(nm, 6)), dn = tr.filter(([, r]) => !r.up).length;
  tr.filter(([, r]) => r.pt).forEach(([nm, r]) => pts.push(`${esc(nm)} 성장률 <b>${esc(r.t)}</b> (${n(r.f, 1)}% → ${n(r.a, 1)}%)`));
  const sr = tr.find(([, , st]) => st);
  const tag = [dn === tr.length && tr.length > 1 ? `전 ${word} 성장 둔화` : dn === 0 && tr.length > 1 ? `전 ${word} 성장 가속` : sr ? `${cut(sr[0], 6)} ${sr[1].t}` : "",
    neg.length ? `${neg.join("·")} 역성장` : ""].filter(Boolean).join(" · ");
  return kpiChart({ t, u: "%", s, col, star, why, tag: growTag(tag, /둔화|역성장/.test(tag)) });
}
// 📉 주식 수 증가율 (YoY): 새 주식을 찍으면(증자·주식 보상·전환사채 전환) 이익이 그대로여도 한 주당 몫(EPS)이 줄어요 — 모든 종목
function dilHTML(d) {
  const S = d.shq, v = Object.fromEntries(Object.entries(yoyOf(Object.entries(S?.q || {}))).slice(-QN)), ks = Object.keys(v);
  if (ks.length < 2) return "";
  const g = v[ks.at(-1)], eps = (1 / (1 + g / 100) - 1) * 100;
  const kid = Math.abs(g) < 0.5 ? "1년 전과 주식 수가 거의 같아요 — 한 주가 가져가는 몫이 묽어지지 않았어요."
    : g > 0 ? `1년 새 주식이 ${n(g, 1)}% 늘었어요. 회사 이익이 그대로여도 한 주가 가져가는 몫(EPS)은 약 ${n(-eps, 1)}% 줄어요. 새 주식을 찍어 돈을 모으거나(증자) 직원에게 주식으로 월급을 주면 이렇게 돼요.`
    : `1년 새 주식이 ${n(-g, 1)}% 줄었어요 (자사주를 사서 없앰). 이익이 그대로여도 한 주가 가져가는 몫은 약 ${n(eps, 1)}% 늘어요.`;
  return kpiChart({ t: S.src === "dart" ? "주식 수 증가율 (YoY)" : "희석주식수 증가율 (YoY)", u: "%", s: [{ n: "주식 수", v }], kid,
    why: S.src === "dart" ? "보통주 유통주식수 (발행 − 자사주, 분기 말) · DART 분기·반기·사업보고서 — 3분기 보고서는 11월 중순"
      : "희석 가중평균 주식 수 (주식 보상·전환사채 포함) · 최근 분기 야후, 예전 분기 SEC (예전 4분기는 연간·9개월 평균으로 계산한 근사값)",
    note: g >= 5 ? "⚠ 1년 새 5% 넘게 늘었어요 — 증자·주식 보상이 이익 성장을 깎아 먹는지 확인" : "" });
}
// 👥 직원 수 (data/employees.json ← collector/employees.py): AI 시대엔 직원이 늘어나는지·줄어드는지 + 1인당 매출 — 모든 종목
let EMP = null;
function empHTML(d) {
  const e = EMP?.stocks?.[d.code] || EMP?.stocks?.[KPI_ALIAS[d.code]], pts = Object.entries(e?.pts || {}).sort();
  if (pts.length < 2) return "";
  const yearly = new Set(pts.map(([ds]) => ds.slice(5, 7))).size === 1;  // 한 해 한 번(미국 회계연도 말)이면 칸 이름은 연도만
  const big = Math.max(...pts.map((p) => p[1])) >= 1e4, lab = (ds) => (yearly ? ds.slice(0, 4) : `${ds.slice(2, 4)}.${ds.slice(5, 7)}`);  // 1만 명 넘으면 '만명'으로 (막대 위 글자가 겹치지 않게)
  const v = Object.fromEntries(pts.map(([ds, x]) => [lab(ds), big ? x / 1e4 : x]));
  const [d1, n1] = pts.at(-1), prev = pts.filter(([ds]) => ds <= `${+d1.slice(0, 4) - 1}${d1.slice(4)}`).at(-1), yoy = prev ? (n1 / prev[1] - 1) * 100 : null;
  const usd = d.currency === "USD", L = d.longq || {}, revY = (y) => { const q = [1, 2, 3, 4].map((k) => L[`${String(y).slice(2)}.${k}Q`]?.rev); return q.every((x) => x != null) ? q.reduce((a, x) => a + x, 0) : null; };
  const yE = +d1.slice(0, 4) - (+d1.slice(5, 7) < 12 ? 1 : 0), per = (y) => { const r = revY(y), p = pts.filter(([ds]) => ds.startsWith(String(y))).at(-1) || pts.filter(([ds]) => ds.startsWith(String(y + 1))).at(0); return r && p ? r / p[1] : null; };
  const p1 = per(yE), p0 = per(yE - 1), pf = (x) => (usd ? `$${n(x * 1e6 / 1e3, 0)}K` : `${n(x, 1)}억원`);
  const note = p1 ? `1인당 매출 ${yE}년 ${pf(p1)}${p0 ? ` (1년 전 ${pf(p0)}, ${pct((p1 / p0 - 1) * 100, 0, true)})` : ""}` : "";
  return kpiStack({ kind: "stack", t: `👥 직원 수 ${big ? n(n1 / 1e4, 1) + "만" : n(n1)}명${yoy != null ? ` · 1년 새 ${pct(yoy, 1, true)}` : ""}`, u: big ? "만" : "명", s: [{ n: "직원 수", v }],
    why: `${e.src || ""}${e.stale ? " · 이번엔 못 받아 직전 값" : ""} · 날짜 = 회계연도 말(한국은 12월 말·6월 말)`, note,
    kid: "AI 로 같은 일을 더 적은 사람이 하게 되면, 직원 수는 그대로거나 줄어도 매출은 늘어요. 그래서 직원 수와 '1인당 매출'이 같이 오르는지(혹은 직원은 줄고 1인당 매출은 오르는지)가 AI 시대의 핵심 신호예요." });
}
async function growthBlock(code, d) {  // kpiBlock 다음에 부름 (KPI 를 씀)
  if (GROWTH === null) { try { GROWTH = (await (await fetch("data/growth.json?v=" + encodeURIComponent(DASH.updated_at))).json()) || {}; } catch (_) { GROWTH = {}; } }
  return growAllHTML(code, d, KPI?.[code] || KPI?.[KPI_ALIAS[code]] || { charts: [] });
}
async function kpiBlock(code, d) {
  if (KPI === null) { try { KPI = (await (await fetch("data/kpi.json?v=" + encodeURIComponent(DASH.updated_at))).json()) || {}; } catch (_) { KPI = {}; } }
  if (EMP === null) { try { EMP = (await (await fetch("data/employees.json?t=" + Date.now(), { cache: "no-store" })).json()) || {}; } catch (_) { EMP = {}; } }
  const k = KPI[code] || KPI[KPI_ALIAS[code]] || { charts: [], auto: true };  // kpi.yaml 에 없는 종목도 자동 그림(손익·현금흐름·주식 수)은 보여 줌
  const cut = (c) => (QN === 11 || c.kind === "stack" ? c : { ...c, s: c.s.map((s) => ({ ...s, v: Object.fromEntries(Object.entries(s.v || {}).sort().slice(-QN)) })) });  // 기간 버튼: 손으로 넣은 그림은 있는 만큼만 (늘리진 못함)
  const ch = k.charts.filter((c) => !GROW_RE.test(c.t)).map((c) => kpiChart(cut(c)));  // 매출·지역 성장률은 ⭐ 성장률 한눈에 로
  const f4 = Object.values(d.longq || {}).filter((q) => q.rev != null && q.op != null).length >= 4;  // 맨 위 📊 실적 칸이 나오는 종목
  ch.unshift(f4 ? "" : comboHTML(d));  // 맨 앞: 분기 매출·영업이익·영업이익률 — 맨 위 📊 실적 4칸에 같은 그림이 있으면 뺌 (11/15 중복)
  ch.splice(2, 0, f4 ? "" : fcfBars(d, k), intHTML(d), dilHTML(d), empHTML(d), annualOpmHTML(d));  // 현금흐름은 맨 위 📊 칸(손익·재무상태 옆)에 있으면 뺌 (11/22) · 그다음 (영업이익 성장률은 11/16 ⭐ 성장률 한눈에로) · 현금흐름 · 영업이익 vs 이자 · 주식 수 증가율 · 직원 수 · 연간 매출 & 영업이익률
  if (!ch.some(Boolean)) return "";
  return `<div class="kpiw" data-code="${esc(code)}"><h3>🔑 핵심 지표 <span class="src">${k.auto ? `자동 계산 — 분기 실적·${f4 ? "" : "현금흐름·"}주식 수 (사업부별 숫자는 아직 안 넣음)` : `${esc(k.latest || "")}까지 · 실적발표·컨퍼런스콜·전자공시에서 옮김`}</span></h3>${qnChips(d)}<div class="card kpi">
    ${k.key ? `<div class="note" style="margin-top:0"><b>주가를 움직이는 열쇠:</b> ${esc(k.key)}</div>` : ""}
    ${(k.patterns || []).map(patternHTML).join("")}
    <div class="qgrid" style="margin-top:8px">${ch.join("")}</div>
    ${ordersGuideHTML(k, d)}
    ${k.memo ? `<div class="note src">${esc(k.memo)}</div>` : ""}
    ${k.src?.length ? `<div class="note src">출처: ${k.src.map((s) => (s.u ? `<a href="${esc(s.u)}" target="_blank" rel="noopener">${esc(s.t)}</a>` : esc(s.t))).join(" · ")}</div>` : ""}
  </div></div>`;
}
// 🎯 사업부문별 컨센서스(예상) vs 실적 (config/seg_cons.yaml) — 실적이 비어 있으면 '다음 실적 전에 볼 예상치'
function segcHTML(d) {
  const sc = d.segc;
  if (!sc) return "";
  const du = d.currency === "USD" ? "$B" : "억원";
  const F = (v, u) => (v == null ? "-" : u === "$" ? "$" + n(v, 2) : kpiF(v, u));
  return Object.keys(sc).sort().reverse().slice(0, 2).map((q) => {
    const x = sc[q], done = (x.items || []).some((i) => i.act != null);
    const rows = (x.items || []).map((i) => {
      const u = i.u || du, has = i.act != null && i.est != null;
      const diff = !has ? "" : i.est > 0 ? pct((i.act / i.est - 1) * 100, 1, true) : (i.act - i.est >= 0 ? "+" : "") + F(rnd1(i.act - i.est), u);
      const tag = !has ? "" : i.neutral ? `<span class="src">${i.act > i.est ? "예상보다 많음" : "예상보다 적음"}</span>`
        : i.act >= i.est ? '<span class="qtag">상회</span>' : '<span class="qtag bad">하회</span>';
      return `<tr><td style="text-align:left">${esc(i.n)}</td><td>${F(i.est, u)}</td>${done ? `<td><b>${F(i.act, u)}</b></td><td>${diff}</td><td>${tag}</td>` : ""}</tr>`;
    }).join("");
    return `<h3>🎯 ${esc(q)} 사업부문별 ${done ? "예상 vs 실적" : "예상 <span class=\"src\">발표 전에 살펴보세요</span>"}</h3><div class="card segc">
      <div class="tbl-wrap"><table class="compact"><thead><tr><th style="text-align:left">항목</th><th>예상</th>${done ? "<th>실적</th><th>예상 대비</th><th></th>" : ""}</tr></thead><tbody>${rows}</tbody></table></div>
      ${x.memo ? `<div class="note src">${esc(x.memo)}</div>` : ""}<div class="note src">출처: ${esc(x.src || "")}</div></div>`;
  }).join("");
}
// 🏗 빅테크 CapEx (마이크로소프트·알파벳·메타·아마존): 데이터센터 투자가 늘어야 메모리(삼성전자·SK하이닉스)를 더 사요
let CAPEX = null;
function capexHTML() {
  const cs = CAPEX?.cos || [];
  if (!cs.length) return "";
  const qs = [...new Set(cs.flatMap((c) => Object.keys(c.q)))].sort().slice(-6);
  const gaps = qs.map((q) => [q, cs.filter((c) => c.q[q] == null).map((c) => c.name)]).filter(([, m]) => m.length);
  const tot = (q) => cs.reduce((a, c) => a + (c.q[q] || 0), 0), full = (q) => cs.every((c) => c.q[q] != null);
  const ago = (q) => `${String(+q.slice(0, 2) - 1).padStart(2, "0")}${q.slice(2)}`;
  const lq = [...qs].reverse().find(full), yoy = lq && full(ago(lq)) ? (tot(lq) / tot(ago(lq)) - 1) * 100 : null;
  const chart = kpiStack({ t: "빅테크 4곳 분기 CapEx (설비투자)", u: "$B", s: cs.map((c) => ({ n: c.name, v: Object.fromEntries(qs.filter((q) => c.q[q] != null).map((q) => [q, c.q[q]])) })),
    tag: yoy == null ? "" : `<span class="qtag${yoy < 0 ? " bad" : ""}">${esc(lq)} 합계 1년 전 대비 ${pct(yoy, 0, true)}</span>`,
    why: "데이터센터 투자가 늘어야 메모리(삼성전자·SK하이닉스)를 더 사요", note: gaps.length ? gaps.map(([q, m]) => `${q} ${m.join("·")} 빠짐`).join(" · ") + " (발표 전·야후 반영 전)" : "" });
  const rows = cs.map((c) => {
    const k = Object.keys(c.q).sort().at(-1), v = c.q[k], p = c.q[ago(k)];
    return `<tr><td style="text-align:left">${esc(c.name)}</td><td>${esc(k)}</td><td><b>$${n(v, 1)}B</b></td><td>${p ? pct((v / p - 1) * 100, 0, true) : "-"}</td></tr>`;
  }).join("");
  return `<h3>🏗 빅테크 CapEx <span class="src">${esc(CAPEX.updated_at || "")}</span></h3><div class="card">
    ${peakHTML()}
    <div class="qgrid">${chart}${capexGuideSVG(CAPEX.guide)}${peakChart()}</div>
    ${capexConsHTML()}
    <div class="tbl-wrap" style="margin-top:8px"><table class="compact"><thead><tr><th style="text-align:left">회사</th><th>최근 분기</th><th>CapEx (막대 기준)</th><th>1년 전 대비</th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="note src">${esc(CAPEX.src || "")} · 막대는 현금으로 나간 설비투자(야후 기준). 마이크로소프트가 발표하는 CapEx 는 금융리스를 더한 숫자라 더 커요</div></div>`;
}
// 🎯 CapEx 컨센 대비 (kpi.yaml capex_cons · capex_guide cons): ① 분기 발표 vs 컨센 ② 올해 가이던스 vs 컨센 — hi = 종목 상세에서 굵게 볼 회사
function capexConsHTML(hi) {
  const cs = CAPEX?.cos || [], gs = (CAPEX?.guide || []).filter((g) => g.pts.at(-1)?.cons);
  const q = [...new Set(cs.flatMap((c) => Object.keys(c.est || {})))].sort().reverse().find((k) => cs.every((c) => c.est?.[k]?.act != null));
  if (!q && !gs.length) return "";
  const B = (v, d = 2) => `${v < 0 ? "-" : ""}$${n(Math.abs(v), d)}B`, rng = (p) => (p.lo === p.hi ? B(p.lo, 0) : `$${n(p.lo, 0)}~${n(p.hi, 0)}B`), mid = (p) => (p.lo + p.hi) / 2;
  const nm = (t, name) => (t === hi ? `👉 <b>${esc(name)}</b>` : esc(name));
  const gap = (a, e) => `${pct((a / e - 1) * 100, 1, true)} <span class="src">${a >= e ? "▲ 더" : "▼ 덜"}</span>`;
  const sum = (a) => a.reduce((x, y) => x + y, 0), who = (a, up) => a.filter(([, g]) => (up ? g >= 0 : g < 0)).map(([c, g]) => `${esc(c)} ${pct(g, 0, true)}`).join(", ");
  let out = "";
  if (q) {
    const r = cs.map((c) => [c, c.est[q]]), sa = sum(r.map(([, e]) => e.act)), se = sum(r.map(([, e]) => e.est)), gq = r.map(([c, e]) => [c.name, (e.act / e.est - 1) * 100]);
    out += `<div class="chart-title" style="margin-top:10px"><b>🎯 ${esc(q)} 분기 CapEx — 발표 vs 컨센</b> <span class="src">많고 적음이 좋고 나쁨은 아님 · 메모리·장비 회사엔 '더 쓴 곳'이 수요</span></div>
      <div class="tbl-wrap"><table class="compact"><thead><tr><th style="text-align:left">회사</th><th>발표</th><th>컨센</th><th>컨센 대비</th></tr></thead><tbody>
      ${r.map(([c, e]) => `<tr><td style="text-align:left">${nm(c.t, c.name)}${(e.s || "").includes(" · ") ? `<br><span class="src">${esc(e.s.split(" · ").slice(1).join(" · "))}</span>` : ""}</td><td><b>${B(e.act)}</b></td><td>${B(e.est)}</td><td>${gap(e.act, e.est)}</td></tr>`).join("")}
      <tr><td style="text-align:left"><b>4곳 합계</b></td><td><b>${B(sa)}</b></td><td>${B(se)}</td><td><b>${gap(sa, se)}</b></td></tr></tbody></table></div>
      <div class="src">더 씀: ${who(gq, true) || "없음"} · 덜 씀: ${who(gq, false) || "없음"}</div>`;
  }
  if (gs.length) {
    const r = gs.map((g) => [g, g.pts.at(-1), g.pts.at(-2)]), sa = sum(r.map(([, p]) => mid(p))), se = sum(r.map(([, p]) => p.cons));
    const big = [...r].sort((a, b) => Math.abs(mid(b[1]) - b[1].cons) - Math.abs(mid(a[1]) - a[1].cons))[0];
    out += `<div class="chart-title" style="margin-top:10px"><b>🎯 ${esc(r[0][1].y || "")}년 CapEx 가이던스 — 회사 계획 vs 컨센</b> <span class="src">${esc(r[0][1].q)} 발표 · 범위면 가운데 값으로 비교</span></div>
      <div class="tbl-wrap"><table class="compact"><thead><tr><th style="text-align:left">회사</th><th>직전 → 이번</th><th></th><th>컨센</th><th>컨센 대비</th></tr></thead><tbody>
      ${r.map(([g, p, pp]) => `<tr><td style="text-align:left">${nm(g.t, g.name)}</td><td>${pp ? `${rng(pp)} → ` : ""}<b>${rng(p)}</b></td><td><span class="qtag${/하향|감소/.test(p.how) ? " bad" : /상향/.test(p.how) ? "" : " muted"}">${esc(p.how || "")}</span></td><td>${B(p.cons, 0)}</td><td>${gap(mid(p), p.cons)}</td></tr>`).join("")}
      <tr><td style="text-align:left"><b>${r.length}곳 합계</b></td><td><b>${B(sa, 0)}</b></td><td></td><td>${B(se, 0)}</td><td><b>${gap(sa, se)}</b></td></tr></tbody></table></div>
      <div class="src">합계 차이 ${B(sa - se, 0)} 중 가장 큰 곳: ${esc(big[0].name)} ${B(mid(big[1]) - big[1].cons, 0)}</div>`;
  }
  const s = [...new Set(cs.map((c) => (c.est?.[q]?.s || "").split(" · ")[0]).filter(Boolean))].join(", ");
  return out + `<div class="note src">컨센 출처: ${esc(s || "-")} · 회사 발표 기준 숫자라 막대(야후 현금흐름표)와 조금 다를 수 있어요</div>`;
}
// 🏗 종목 상세: 빅테크 4곳이면 'CapEx 컨센 대비' (이 회사 줄을 👉 로)
async function capexBlock(code) {
  if (!["MSFT", "GOOG", "META", "AMZN"].includes(code)) return "";
  if (!CAPEX) { try { CAPEX = await (await fetch("data/capex.json?t=" + Date.now(), { cache: "no-store" })).json(); } catch (_) { CAPEX = {}; } }
  const h = capexConsHTML(code);
  return h ? `<h3>🏗 빅테크 CapEx — 컨센 대비 <span class="src">4곳을 같이 봐야 흐름이 보여요 · ${esc(CAPEX.updated_at || "")}</span></h3><div class="card">${h}</div>` : "";
}
// 💸 M7 현금흐름(FCF) 추이 + 🏗 CapEx 가이던스 (🇺🇸 보유 탭, 실적 일정 아래) — 지금은 현금을 버는지가 가장 중요 (capex.json fcf · guide)
const M7_COL = ["var(--s1)", "var(--bad)", "var(--good)", "var(--warn)", "var(--s3)", "var(--s4)", "var(--ink-2)"];
function bigTechHTML() {
  if (MKT !== "US") return "";
  const fs = (CAPEX?.fcf || []).filter((c) => Object.keys(c.q).length >= 2);
  if (!fs.length) return "";
  const qs = [...new Set(fs.flatMap((c) => Object.keys(c.q)))].sort().slice(-8), cur = qs.at(-1);
  const chart = kpiChart({ t: "M7 분기 현금흐름 (FCF)", u: "$B", col: M7_COL, why: "영업으로 번 현금 − 설비투자 · 0 아래 = 번 돈보다 투자에 더 씀",
    s: fs.map((c) => ({ n: c.name, v: Object.fromEntries(qs.filter((q) => c.q[q] != null).map((q) => [q, c.q[q]])) })) });
  const rows = fs.map((c) => {
    const ks = Object.keys(c.q).sort(), k = ks.at(-1), v = c.q[k], p = c.q[ks.at(-2)];
    let down = 0; for (let i = ks.length - 1; i > 0 && c.q[ks[i]] < c.q[ks[i - 1]]; i--) down++;
    const tag = p >= 0 && v < 0 ? ["적자 전환", "bad"] : down >= 2 ? [`${down}분기 연속 악화`, "bad"] : p == null ? ["", ""] : fcfTag(p, v);
    return `<tr><td style="text-align:left">${esc(c.name)}</td><td>${esc(k)}${k < cur ? ` <span class="src">(${esc(cur)} 발표 전)</span>` : ""}</td><td><b>${kpiF(v, "$B")}</b></td><td>${p == null ? "-" : kpiF(p, "$B")}</td><td><span class="qtag ${tag[1]}">${tag[0]}</span></td></tr>`;
  }).join("");
  return `<details class="card" open style="margin-bottom:12px"><summary class="chart-title"><b>💸 빅테크 현금흐름 · CapEx 가이던스</b> <span class="src">M7 · 지금은 현금을 버는지가 가장 중요 · ${esc(CAPEX.updated_at || "")}</span></summary>
    ${peakHTML()}
    <div class="qgrid">${capexGuideSVG(CAPEX.guide)}${peakChart()}${chart}</div>
    ${capexConsHTML()}
    <div class="tbl-wrap" style="margin-top:8px"><table class="compact"><thead><tr><th style="text-align:left">회사</th><th>최근 분기</th><th>FCF</th><th>직전 분기</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="note src">FCF = 영업현금흐름 − 설비투자(Purchases of property and equipment) · 야후 분기 재무제표 + 보도자료 · 회사마다 분기 끝 날짜가 달라 분기 끝에서 45일 뺀 달력 분기로 맞춤</div></details>`;
}
// 🔍 빅테크 숨은 숫자 (config/bigtech.yaml → capex.json money): 쉬운 요약 → 숫자 표 → 그래프(밑에 🐣 설명) → 장부에 없는 약속 → 돈은 어디서
const BT_COL = { MSFT: "var(--s1)", GOOG: "var(--bad)", META: "var(--good)", AMZN: "var(--warn)" };  // M7 현금흐름 그림과 같은 색
function moneyHTML() {
  const m = CAPEX?.money;
  if (MKT !== "US" || !m?.charts) return "";
  const C = Object.fromEntries(m.charts.map((c) => [c.k, c.s])), q = m.asof, ago = `${+q.slice(0, 2) - 1}${q.slice(2)}`;
  const g = (k, t, qq = q) => C[k]?.[t]?.[qq], B = (v) => (v == null ? "-" : kpiF(v, "$B")), li = (x) => `<li${x.startsWith("⚠") ? ' class="kid-warn"' : ""}>${esc(x)}</li>`;
  const rows = Object.entries(m.names).map(([t, nm]) => {
    const cap = (CAPEX.cos || []).find((c) => c.t === t)?.q?.[q], ls = m.lease?.v?.[t]?.at(-1), da0 = g("da", t, ago);
    return `<tr><td style="text-align:left">${esc(nm)}</td><td><b>${kpiF(g("capex_rev", t), "%")}</b><br><span class="src">1년 전 ${kpiF(g("capex_rev", t, ago), "%")}</span></td>
      <td><b>${B(g("da", t))}</b><br><span class="src">${da0 ? `1년 새 ${pct((g("da", t) / da0 - 1) * 100, 0, true)}` : "-"}</span></td>
      <td>${B(g("ltd", t, ago))} →<br><b>${B(g("ltd", t))}</b></td><td><b>${g("buyback", t) == null ? "안 함" : B(g("buyback", t))}</b></td>
      <td>${ls ? `<b>${B(ls)}</b>${cap ? `<br><span class="src">이번 분기 CapEx 의 ${n(ls / cap, 1)}배</span>` : ""}` : "-"}</td></tr>`;
  }).join("");
  const charts = m.charts.map((c) => kpiChart({ ...c, col: Object.keys(c.s).map((t) => BT_COL[t]), s: Object.entries(c.s).map(([t, v]) => ({ n: m.names[t], v })) })).join("");
  const promise = [m.lease, m.commit].filter(Boolean).map((p) => `<div class="chart-title" style="margin-top:10px"><b>📦 ${esc(p.t)}</b> <span class="src">${esc(p.q.join(" → "))}</span></div>
    <div class="tbl-wrap"><table class="compact"><tbody>${Object.entries(p.v).map(([t, [a, b]]) => `<tr><td style="text-align:left">${esc(m.names[t])}</td><td>${B(a)} → <b>${B(b)}</b> <span class="src">${pct((b / a - 1) * 100, 0, true)}</span></td></tr>`).join("")}</tbody></table></div>
    ${p.kid ? `<div class="kidbox" style="font-size:13px">🐣 ${esc(p.kid)}</div>` : ""}`).join("");
  return `<details class="card" open style="margin-bottom:12px"><summary class="chart-title"><b>🔍 빅테크 숨은 숫자</b> <span class="src">투자 → 감가상각 → 빚 · ${esc(q)} · SEC 10-Q 원문으로 계산</span></summary>
    <div class="kidbox" style="margin-top:0">🐣 <b>한눈에</b><ul class="irl">${(m.easy || []).map(li).join("")}</ul></div>
    <div class="tbl-wrap" style="margin-top:8px"><table class="compact"><thead><tr><th style="text-align:left">${esc(q)}</th><th>매출 대비 CapEx</th><th>감가상각비</th><th>장기 빚 (1년 전 → 지금)</th><th>자사주 매입</th><th>아직 시작 안 된 리스</th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="qgrid" style="margin-top:8px">${charts}</div>
    ${promise}
    <div class="kidbox">💰 <b>모자란 돈은 어디서 구했나</b><ul class="irl">${(m.funding || []).map(li).join("")}</ul></div>
    <div class="note"><b>📌 숫자 읽을 때 주의</b><ul class="irl">${(m.notes || []).map(li).join("")}</ul></div>
    <div class="note src">출처: ${(m.src || []).map((s) => `<a href="${esc(s.u)}" target="_blank" rel="noopener">${esc(s.t)}</a>`).join(" · ")} · 매수·매도 추천이 아니에요</div></details>`;
}
// ⚠️ 증시 고점 신호 점검 3가지 (config/peak.yaml) — 빅테크 CapEx 가 정체되면 관련주 고점 가능성 ↑ (참고용, 추천 아님)
function peakHTML() {
  const p = CAPEX?.peak;
  if (!p) return "";
  const f = p.forecast?.v, ks = f ? Object.keys(f).sort() : [];
  const gr = ks.slice(1).map((k, i) => [k, (f[k] / f[ks[i]] - 1) * 100]).filter(([k]) => +k >= 25);
  return `<div class="warnbox" style="margin:0 0 8px"><b>⚠️ ${esc(p.title || "")}</b> <span class="src">${esc(p.date || "")}</span>
    <div style="margin-top:4px">“${esc(p.rule || "")}”</div>
    ${p.now ? `<div style="margin-top:4px">👉 <b>${esc(p.now)}</b></div>` : ""}
    <div style="margin-top:6px"><b>🔎 고점 신호 점검 3가지</b></div>
    <ul class="irl">${(p.signals || []).map((s, i) => `<li>${i + 1}) <b>${esc(s.n)}</b>: <span class="qtag bad">${esc(s.s || "")}</span> ${esc(s.now || "")}${s.when ? ` <span class="src">(${esc(s.when)} 예상)</span>` : ""}</li>`).join("")}</ul>
    ${gr.length ? `<div style="margin-top:4px">📉 ${esc(p.forecast.t || "CapEx 전망")} 증가율: ${gr.map(([k, g]) => `${k}년 <b>${pct(g, 0, true)}</b>`).join(" → ")} <span class="src">— 금액은 계속 늘지만 늘어나는 속도가 꺾이는 게 핵심</span></div>` : ""}
    ${p.history ? `<div class="src" style="margin-top:4px">📚 ${esc(p.history)}</div>` : ""}
    <div class="src" style="margin-top:4px">출처: ${esc(p.src || "")} · 참고용 신호 점검이에요 (매수·매도 추천 아님)</div></div>`;
}
function peakChart() {
  const f = CAPEX?.peak?.forecast;
  return f?.v ? kpiChart({ t: `${f.t} ($B)`, u: "$B", why: "그림에서 눈으로 읽은 대략값 · 26년 이후 기울기가 눕는지 보기",
    s: [{ n: "CapEx", v: Object.fromEntries(Object.keys(f.v).sort().map((k) => [`'${k}`, f.v[k]])) }] }) : "";
}
// 🏗 회사별 연간 CapEx 가이던스가 실적 발표 때마다 어떻게 바뀌었나 (막대 = 범위 가운데 값, 마지막 막대 색 = 상향 파랑·유지 회색·감소 빨강)
function capexGuideSVG(gs) {
  gs = (gs || []).filter((g) => (g.pts || []).length);
  if (!gs.length) return "";
  const key = (q) => q.slice(2) + q[0], qs = [...new Set(gs.flatMap((g) => g.pts.map((p) => p.q)))].sort((a, b) => key(a).localeCompare(key(b))).slice(-4);
  const mid = (p) => (p.lo + p.hi) / 2, hi = Math.max(...gs.flatMap((g) => g.pts.map((p) => Math.max(p.hi, p.cons || 0)))) * 1.18;
  const W = 320, top = 26, bot = 132, gw = (W - 10) / gs.length, bw = Math.min(12, (gw * 0.8) / qs.length), Y = (v) => bot - (v / hi) * (bot - top);
  const C = (h) => (/감소|하향|이연/.test(h || "") ? "var(--bad)" : /상향|첫/.test(h || "") ? "var(--s1)" : "var(--ink-2)");
  let g = `<line x1="4" x2="${W - 4}" y1="${bot}" y2="${bot}" stroke="var(--axis)"/>`;
  gs.forEach((c, gi) => {
    const x0 = 5 + gi * gw + (gw - bw * qs.length) / 2, last = c.pts.at(-1);
    qs.forEach((q, i) => {
      const p = c.pts.find((x) => x.q === q); if (!p) return;
      const isL = p === last, x = x0 + i * bw;
      g += `<rect x="${x + 1}" y="${Y(mid(p))}" width="${bw - 2}" height="${bot - Y(mid(p))}" fill="${isL ? C(p.how) : "var(--ink-2)"}" opacity="${isL ? 1 : 0.2 + 0.15 * i}"/>`;
      if (isL) g += `<text x="${x + bw / 2}" y="${Y(Math.max(mid(p), p.cons || 0)) - 5}" text-anchor="middle" class="qv b" style="fill:${C(p.how)}">$${n(mid(p), 0)}B</text>`;
      if (isL && p.cons) g += `<line x1="${x - 2}" x2="${x + bw + 2}" y1="${Y(p.cons)}" y2="${Y(p.cons)}" stroke="var(--ink)" stroke-width="1.5" stroke-dasharray="3 2"/>`;  // 점선 = 컨센
    });
    const lab = last.q !== qs.at(-1) ? "발표 전" : last.how || "";  // 이번 분기 아직 발표 안 함 (예: 아마존)
    g += `<text x="${5 + gi * gw + gw / 2}" y="${bot + 14}" text-anchor="middle" class="qx">${esc(c.name)}</text><text x="${5 + gi * gw + gw / 2}" y="${bot + 27}" text-anchor="middle" class="qx" style="fill:${lab === "발표 전" ? "var(--ink-2)" : C(last.how)}">${esc(lab)}</text>`;
  });
  const why = gs.filter((c) => c.pts.at(-1).why).map((c) => `${esc(c.name)}: ${esc(c.pts.at(-1).why)}`);
  return `<div class="qp"><div class="qt"><b>🏗 빅테크 CapEx 가이던스</b></div><div class="src">회사가 말한 1년 설비투자 계획 · 막대 = ${qs.map(esc).join(" → ")} 발표 때 (범위면 가운데 값)${gs.some((c) => c.pts.at(-1).cons) ? " · 점선 = 시장 예상(컨센)" : ""}</div>
    <svg viewBox="0 0 ${W} 166" role="img" aria-label="빅테크 CapEx 가이던스">${g}</svg>
    <div class="src">${gs.map((c) => `${esc(c.name)} ${c.pts.map((p) => (p.lo === p.hi ? `$${n(p.lo, 0)}B` : `$${n(p.lo, 0)}~${n(p.hi, 0)}B`)).join(" → ")}${c.pts.at(-1).y ? ` (${esc(c.pts.at(-1).y)})` : ""}${c.pts.at(-1).cons ? ` · 컨센 $${n(c.pts.at(-1).cons, 0)}B` : ""}`).join(" · ")}${why.length ? `<br>${why.join(" · ")}` : ""}</div></div>`;
}
// 📈 12MF PER 밴드 (증권사 그림처럼 10·15·20배 … 고정 배수 선): 각 주의 12개월 선행 EPS = 그해 EPS × 남은 기간 + 다음 해 EPS × 지난 기간
// shortcut: 과거 시점의 선행 EPS 는 당시 컨센서스 대신 실제 연간 EPS(지난 해는 실적, 앞 해는 지금 추정)로 계산 — 무료로 과거 컨센서스를 받게 되면 바꾸기
const P12_PERIODS = [["5", "5년"], ["10", "10년"], ["all", "최대"]];  // 사용자 11/6: 밴드는 5년·10년·최대 탭으로
function per12mfSeries(d, yrs = "5", key = "eps") {  // key = eps → 12MF PER 밴드 · bps → 12MF PBR 밴드 (사용자 11/6)
  const b = d.bands?.[key === "bps" ? "PBR" : "PER"] || d.bands?.PER || d.bands?.PBR, eps = Object.fromEntries((d.history || []).map((r) => [r.year, r[key]]));  // 주가 줄은 어느 밴드든 같음
  if (!b?.dates?.length) return null;
  // 미국처럼 회계연도 끝(fy_end)이 있으면 그 날짜 기준 (compute.py fwd12 와 같게 — 마이크로소프트 6월·엔비디아 1월 결산, 카드 12MF 숫자와 맞춤 11/19)
  const FY = (d.history || []).filter((r) => r.fy_end && r[key] != null).map((r) => [Date.parse(r.fy_end), r[key]]).sort((x, y) => x[0] - y[0]);
  const f12 = (ds) => {
    const t = Date.parse(ds);
    if (FY.length && t > FY[0][0] - 366 * DAY) {
      const i = FY.findIndex((x) => x[0] >= t);
      if (i < 0 || i + 1 >= FY.length) return null;
      const w = Math.min(1, Math.max(0, (FY[i][0] - t) / (365.25 * DAY))), e = w * FY[i][1] + (1 - w) * FY[i + 1][1];
      return e > 0 ? e : null;
    }
    const dt = new Date(ds), y = dt.getFullYear(), w0 = Math.max(0, (12 - dt.getMonth() - dt.getDate() / 31) / 12);
    const a = eps[y], c = eps[y + 1], e = a != null && c != null ? w0 * a + (1 - w0) * c : null;
    return e != null && e > 0 ? e : null;
  };
  const pts = b.dates.map((ds, i) => [ds, b.price[i], f12(ds)]).filter((p) => p[2] != null).slice(yrs === "all" ? 0 : -52 * +yrs);  // 최근 N년 (주간)
  if (pts.length < 20) return null;
  const today = pts.length;  // 이 뒤로는 앞으로 (주가 없이 추정치 EPS 로 그린 선)
  for (let t = new Date(pts.at(-1)[0]); ;) {  // 다음 해 EPS 추정치가 있는 동안 4주마다 앞으로
    t = new Date(t.getTime() + 28 * 864e5);
    const ds = t.toISOString().slice(0, 10), e = f12(ds);
    if (e == null) break;
    pts.push([ds, null, e]);
  }
  const r = pts.slice(0, today).map((p) => p[1] / p[2]).sort((x, y) => x - y), lo = r[Math.floor(r.length * 0.05)], hi = r[Math.floor(r.length * 0.95)];
  const step = (key === "bps" ? [0.1, 0.2, 0.25, 0.5, 1, 2] : [2, 2.5, 5, 10, 20, 50]).find((s) => (hi - lo) / s <= 5) || (key === "bps" ? 5 : 100);
  const ms = [];
  for (let m = Math.max(step, Math.floor(lo / step) * step); m <= Math.ceil(hi / step) * step + 1e-9 && ms.length < 6; m += step) ms.push(m);
  return { pts, ms, now: pts[today - 1][1] / pts[today - 1][2], end: pts.at(-1)[0], f12 };  // f12 = 아무 날짜의 12개월 선행 EPS (앞으로 적정주가 표)
}
/* ---------- 🌍 글로벌 동종 대비 12MF PER (data/global_pe.json ← collector/global_pe.py · config/global_peers.yaml) ---------- */
let GPE = null;
const gpeGet = async () => { if (!GPE) GPE = await (await fetch("data/global_pe.json?t=" + Date.now(), { cache: "no-store" })).json(); return GPE; };
const GPE_COL = ["var(--s1)", "var(--s2)", "var(--s3)", "var(--s4)", "var(--s7)", "var(--bad)", "var(--muted)"];
const monOf = (ds) => { const t = new Date(ds + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7)); return t.toISOString().slice(0, 10); };
const ym = (ds) => `${ds.slice(2, 4)}.${+ds.slice(5, 7)}`;
// 주간 선 그림: lines [{n, v:[…], col, w, dash}] (왼쪽 = 배) + prem [… %] (오른쪽 축, 면) + marks [{i, t, up}] 작은 글씨 + 프리미엄 구간 빨간 상자
function gpeChart(dates, lines, o = {}) {
  const N = dates.length, W = 380, H = 236, x0 = 30, x1 = W - (o.prem ? 36 : 10), top = 16, bot = H - 22;
  const X = (i) => x0 + ((x1 - x0) * i) / Math.max(1, N - 1), all = lines.flatMap((l) => l.v).filter((v) => v != null);
  const hi = Math.ceil((Math.max(...all) * 1.12) / 5) * 5, Y = (v) => bot - (v / hi) * (bot - top);
  const pv = (o.prem || []).filter((v) => v != null), plo = pv.length ? Math.floor((Math.min(...pv, 0) - 12) / 10) * 10 : 0, phi = pv.length ? Math.ceil((Math.max(...pv, 0) + 12) / 10) * 10 : 1;
  const YR = (v) => bot - ((v - plo) / (phi - plo)) * (bot - top);
  const path = (a, Yf) => a.map((v, i) => (v == null ? "" : `${i && a[i - 1] != null ? "L" : "M"}${X(i).toFixed(1)},${Yf(v).toFixed(1)}`)).join("");
  let g = [0, hi / 2, hi].map((v) => `<line x1="${x0}" x2="${x1}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--grid)"/><text x="${x0 - 3}" y="${Y(v) + 3}" text-anchor="end" class="qx">${n(v, 0)}</text>`).join("");
  if (pv.length) {
    g += [plo, 0, phi].map((v) => `<text x="${x1 + 3}" y="${YR(v) + 3}" class="qx">${v > 0 ? "+" : ""}${v}%</text>`).join("");
    g += `<path d="M${X(0)},${YR(plo)} ${o.prem.map((v, i) => (v == null ? "" : `L${X(i).toFixed(1)},${YR(v).toFixed(1)}`)).join("")} L${X(N - 1)},${YR(plo)} Z" fill="var(--s1)" fill-opacity=".14"/>`;
    g += `<line x1="${x0}" x2="${x1}" y1="${YR(0)}" y2="${YR(0)}" stroke="var(--s1)" stroke-opacity=".35" stroke-dasharray="2 3"/>`;
    let s = null, e = null, gap = 0;  // 프리미엄(+) 구간 = 빨간 상자 (4주 넘게 이어진 곳만, 3주 안 끊김은 이어 봄)
    const box = () => { if (s != null && e - s >= 3) g += `<rect x="${X(s)}" y="${top}" width="${X(e) - X(s)}" height="${bot - top}" fill="none" stroke="var(--bad)" stroke-width="1.6"/><text x="${(X(s) + X(e)) / 2}" y="${top - 4}" text-anchor="middle" class="qx" style="fill:var(--bad-ink)">프리미엄</text>`; s = null; };
    o.prem.forEach((v, i) => {
      if (v != null && v > 0) { if (s == null) s = i; e = i; gap = 0; } else if (s != null && ++gap >= 3) box();
    });
    box();
  }
  dates.forEach((d, i) => { if (i && d.slice(5, 7) !== dates[i - 1].slice(5, 7) && ["01", "07"].includes(d.slice(5, 7))) g += `<text x="${X(i)}" y="${bot + 14}" text-anchor="middle" class="qx">${ym(d)}</text>`; });
  if (o.hline) g += `<line x1="${x0}" x2="${x1}" y1="${Y(o.hline.v)}" y2="${Y(o.hline.v)}" stroke="var(--ink-2)" stroke-dasharray="5 3"/><text x="${x0 + 3}" y="${Y(o.hline.v) - 3}" class="qx">${esc(o.hline.t)}</text>`;
  lines.forEach((l) => { g += `<path d="${path(l.v, Y)}" fill="none" stroke="${l.col}" stroke-width="${l.w || 2}"${l.dash ? ` stroke-dasharray="${l.dash}"` : ""} stroke-linejoin="round"/>`; });
  (o.marks || []).forEach((m) => {  // 바닥·꼭대기 옆 작은 글씨 (이유)
    const v = lines[0].v[m.i];
    if (v == null) return;
    const y = Y(v), ty = m.up ? Math.max(top + 8, y - 14) : Math.min(bot - 4, y + 18), anc = X(m.i) > (x0 + x1) / 2 ? "end" : "start";
    g += `<circle cx="${X(m.i)}" cy="${y}" r="3" fill="var(--ink)"/><line x1="${X(m.i)}" x2="${X(m.i)}" y1="${y}" y2="${ty - (m.up ? -3 : 9)}" stroke="var(--ink-2)" stroke-width=".8"/>`
      + m.t.split("\n").map((t, k) => `<text x="${X(m.i)}" y="${ty + k * 10}" text-anchor="${anc}" class="qx" style="font-size:9px;fill:var(--ink)">${esc(t)}</text>`).join("");
  });
  g += tipCols(X, (x1 - x0) / Math.max(1, N - 1), top, bot, dates.map((d, i) => [d, ...lines.map((l) => (l.v[i] == null ? null : `${l.n}: ${n(l.v[i], 1)}배`)), o.prem && o.prem[i] != null ? `${o.prem[i] >= 0 ? "프리미엄" : "할인"} ${pct(o.prem[i], 0, true)}` : null].filter(Boolean).join("\n")));
  const leg = `<div class="src" style="padding:0 4px">${lines.map((l) => `<span style="color:${l.col}">━</span> ${esc(l.n)}`).join(" · ")}${pv.length ? ` · <span style="color:var(--s1);opacity:.5">■</span> 프리미엄(+)·할인(−) % (오른쪽)` : ""}</div>`;
  return `${leg}<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="12MF PER 비교">${g}</svg>`;
}
// 종목 상세 맨 위(12MF PER 밴드 위): 우리 종목 12MF PER vs 글로벌 동종 가운데 값 + 프리미엄·할인 + 타임라인 메모
function globalPeHTML(d) {
  const G = Object.values(GPE?.groups || {}).find((g) => g.codes.includes(d.code));
  const b = d.bands?.PER, eps = Object.fromEntries((d.history || []).map((r) => [r.year, r.eps]));
  if (!G || !b?.dates?.length || !Object.keys(G.avg || {}).length) return "";
  const f12 = (ds) => { const t = new Date(ds), y = t.getFullYear(), w0 = Math.max(0, (12 - t.getMonth() - t.getDate() / 31) / 12), a = eps[y], c = eps[y + 1]; return a != null && c != null ? w0 * a + (1 - w0) * c : null; };
  // 과거 칸을 '나중에 나온 실제 이익'으로 섞으면 이익이 크게 는 회사(에이피알)는 PER 이 너무 낮게, 무너진 회사는 너무 높게 나와요 →
  // 그때까지 발표된 최근 4분기 영업이익으로 어림한 주당이익(마지막 연간 EPS × 최근 4분기 영업이익 ÷ 그해 영업이익)의 0.6~1.6배 안으로 묶음
  const act = Object.fromEntries((d.history || []).filter((r) => !r.estimate && r.eps != null).map((r) => [r.year, r.eps]));
  const QO = {}, AO = {};  // 분기 영업이익 (10년 실적·분기 실적) · 연간 영업이익 (와이즈리포트 연간)
  Object.entries(d.longq || {}).forEach(([k, v]) => { if (v.op != null) QO[k] = v.op; });
  (d.kq?.quarters || []).forEach((x) => { if (/^\d\d\.[1-4]Q$/.test(x.q || "") && x.op != null) QO[x.q] = x.op; });
  (d.kq?.annual || []).forEach((x) => { if (!x.est && x.op != null) AO[2000 + +x.q] = x.op; });
  const qs = Object.keys(QO).sort(), qEnd = (k) => Date.UTC(2000 + +k.slice(0, 2), +k[3] * 3, 0);
  const known = (t) => {
    const yA = Object.keys(act).map(Number).filter((y) => Date.UTC(y + 1, 2, 31) <= t).pop();
    if (yA == null || !(act[yA] > 0)) return null;
    const rep = qs.filter((k) => qEnd(k) + 45 * 864e5 <= t).slice(-4), ttm = (rep.reduce((a, k) => a + QO[k], 0) * 4) / (rep.length || 1);
    // 주당이익 ÷ 영업이익 비율: 그때까지 알던 해들의 가운데 값 (한 해 일회성 이익·손실에 덜 흔들리게)
    const rs = Object.keys(AO).map(Number).filter((y) => y <= yA && act[y] > 0 && AO[y] > 0).map((y) => act[y] / AO[y]).sort((a, b) => a - b);
    return rep.length && ttm > 0 && rs.length ? ttm * rs[Math.floor(rs.length / 2)] : act[yA];  // 1~4분기를 1년치로 늘려 씀
  };
  const mine = {}, free = new Date(b.dates.at(-1)).getTime() - 91 * 864e5;  // 최근 3개월은 지금 컨센서스 그대로
  b.dates.forEach((ds, i) => {
    let e = f12(ds);
    const k = e > 0 && new Date(ds).getTime() < free ? known(new Date(ds).getTime()) : null;
    if (k) e = Math.min(Math.max(e, 0.6 * k), 1.6 * k);
    if (e > 0 && b.price[i]) mine[monOf(ds)] = b.price[i] / e;
  });
  const ds = Object.keys(G.avg).filter((x) => mine[x] != null && mine[x] <= 100).sort();
  if (ds.length < 12) return "";
  const sv = ds.map((x) => mine[x]), av = ds.map((x) => G.avg[x]), pr = ds.map((x, i) => (sv[i] / av[i] - 1) * 100);
  const L = ds.length - 1, imin = pr.indexOf(Math.min(...pr)), imax = pr.indexOf(Math.max(...pr));
  const notes = (G.notes?.[d.code] || []).map((x) => ({ i: ds.findIndex((y) => y.slice(0, 7) >= x.d), t: x.t })).filter((m) => m.i >= 0);
  const near = (i) => notes.some((m) => Math.abs(m.i - i) <= 8);
  const wrap = (t) => t.replace(/(.{1,16})(\s|$)/g, "$1\n").trim();  // 작은 글씨 줄바꿈
  const marks = [...notes.map((m) => ({ i: m.i, t: wrap(`${ym(ds[m.i])} ${m.t}`), up: pr[m.i] > (pr[imin] + pr[imax]) / 2 })),
    ...(near(imin) ? [] : [{ i: imin, t: `${ym(ds[imin])} 할인 최대\n${pct(pr[imin], 0, true)}`, up: false }]),
    ...(near(imax) || pr[imax] <= 0 ? [] : [{ i: imax, t: `${ym(ds[imax])} 프리미엄 최대\n${pct(pr[imax], 0, true)}`, up: true }]),
    ...(near(L) ? [] : [{ i: L, t: `지금 ${pct(pr[L], 0, true)}`, up: pr[L] > 0 }])];
  const rank = pr.filter((v) => v < pr[L]).length / pr.length, where = rank <= 0.1 ? "비교 기간 중 가장 싼 쪽" : rank >= 0.9 ? "비교 기간 중 가장 비싼 쪽" : `비교 기간 중 아래에서 ${Math.round(rank * 100)}% 자리`;
  const peers = G.peers.map((p) => `${esc(p.n)} ${p.now == null ? "-" : n(p.now, 1) + "배"}`).join(" · ");
  const pbrOnly = (d.card?.scen?.parts || []).length && d.card.scen.parts.every((p) => p.kind === "PBR");  // 롯데쇼핑처럼 이익이 들쭉날쭉해 PBR 로 매기는 종목
  return `<h3>🌍 글로벌 동종 대비 12MF PER <span class="src">${esc(G.title)} · ${esc(ym(ds[0]))}~${esc(ym(ds[L]))} 주간 · ${esc(GPE.updated_at || "")}</span></h3><div class="card">
    <div class="note" style="margin-top:0">지금 ${esc(d.name)} <b>${n(sv[L], 1)}배</b> · 글로벌 동종 가운데 값 <b>${n(av[L], 1)}배</b> → <b style="color:${pr[L] < 0 ? "var(--s1)" : "var(--bad-ink)"}">${pr[L] < 0 ? "할인" : "프리미엄"} ${pct(pr[L], 0, true)}</b> (${where})
      <br><span class="src">할인이 가장 컸던 때 ${ym(ds[imin])} ${pct(pr[imin], 0, true)}${pr[imax] > 0 ? ` · 프리미엄이 가장 컸던 때 ${ym(ds[imax])} ${pct(pr[imax], 0, true)}` : ` · 비교 기간 내내 할인 (가장 작을 때 ${ym(ds[imax])} ${pct(pr[imax], 0, true)})`} · 동종 지금: ${peers}</span></div>
    ${gpeChart(ds, [{ n: d.name, v: sv, col: "var(--ink)", w: 2.4 }, { n: "글로벌 동종 가운데 값", v: av, col: "var(--s1)", w: 2.4 }], { prem: pr, marks, hline: { v: sv[L], t: `지금 ${n(sv[L], 1)}배` } })}
    ${pbrOnly ? `<div class="warnbox" style="margin-top:6px">⚠ 이 종목은 순이익이 해마다 들쭉날쭉해서(일회성 이익·손실) 적정주가를 PBR 로 매겨요 — 이 PER 비교, 특히 과거 칸은 참고로만 보세요</div>` : ""}
    <div class="kidbox" style="margin-top:6px">🐣 회사가 1년에 버는 돈 1원에 주식시장이 얼마를 쳐주는지(PER)를 세계 대표 회사들과 나란히 본 그림이에요. 검은 선이 파란 선보다 아래면 '할인', 위면 '프리미엄'(빨간 상자)이에요. 파란 면이 내려갈수록 할인이 커진 거예요 — 지금은 ${pct(pr[L], 0, true)}로 ${where}예요. 할인이 크다고 꼭 싼 건 아니고, 왜 할인받는지(환율·성장 둔화·신뢰) 이유를 같이 봐야 해요.</div>
    <div class="note src">${esc(GPE.how || "")} · 우리 종목: 이번·다음 해 EPS 를 섞되, 3개월 넘은 과거 칸은 그때까지 발표된 분기 영업이익으로 어림한 이익의 0.6~1.6배 안으로 묶음 · ⚠ 과거 칸은 '그때 증권사 예상'이 아니라 어림이라 리포트 그림과 다를 수 있어요 (지금 칸은 컨센서스 그대로) · 작은 글씨 = config/global_peers.yaml notes (+ 할인·프리미엄이 가장 컸던 때·지금은 자동)</div></div>`;
}
// 🏭 산업 탭: 업종마다 글로벌 대표 3~6곳 12MF PER + 가운데 값
// 🏭 산업 탭 업종 칸 하나: 🌍 글로벌 대표 기업 12MF PER (config/global_peers.yaml 그룹)
function gpeCard(k) {
  const g = GPE?.groups?.[k], ds = Object.keys(g?.avg || {}).sort().filter((x) => !g.since || x >= g.since);  // since = 그림 시작 (M7 최근 2년)
  if (ds.length < 12) return "";
  const nm = (c) => DASH.stocks.find((x) => x.code === c)?.name || c;
  const avn = g.avg_name || "가운데 값", last = g.avg[ds.at(-1)];
  const lines = g.peers.map((p, i) => ({ n: p.n, t: p.t, v: ds.map((x) => p.pe[x] ?? null), col: GPE_COL[i % GPE_COL.length], w: 1.6 })).filter((l) => !(g.skip || []).includes(l.t))  // 평균에서 뺀 회사(테슬라)는 그림에서도 빼서 눈금이 눌리지 않게
    .concat([{ n: avn, v: ds.map((x) => g.avg[x]), col: "var(--ink)", w: 2.6, dash: "5 3" }]);
  // table (M7, 사용자 11/9 전달 표 모양): 시가총액 큰 순 · 이번 주 등락 · 지금 12MF PER (100배 넘어도 그대로)
  const fx = DASH.fx, tbl = g.table ? `<table class="compact" style="margin:6px 0"><tr><th>회사</th><th>시가총액</th><th>이번 주</th><th>12MF PER</th></tr>
    ${[...g.peers].sort((a, b) => (b.cap || 0) - (a.cap || 0)).map((p) => `<tr><td>${esc(p.n)}</td><td>${p.cap && fx ? `${n((p.cap * fx) / 1e12, 0)}조원` : "-"}</td><td style="color:${p.wk < 0 ? "var(--s1)" : "var(--bad-ink)"}">${p.wk == null ? "-" : pct(p.wk, 2, true)}</td><td><b>${p.pe_now == null ? "-" : n(p.pe_now, 1) + "배"}</b></td></tr>`).join("")}
    <tr><td colspan="3"><b>${esc(avn)}</b></td><td><b>${n(last, 1)}배</b></td></tr></table>
    <div class="src">시가총액 = 야후 달러 시가총액 × 오늘 환율 · 이번 주 = 지난주 금요일 종가 대비 · 12MF PER = 지금 주가 ÷ 앞으로 12개월 예상 EPS (이번·다음 회계연도 섞음)</div>` : "";
  return `<h3>🌍 글로벌 대표 기업 12MF PER <span class="src">${esc(g.title)} · 주간 · 야후 · ${esc(GPE.updated_at || "")}</span></h3><div class="card">
    <div class="note" style="margin-top:0">지금 ${esc(avn)} <b>${n(last, 1)}배</b>${g.table ? "" : ` · ${g.peers.map((p) => `${esc(p.n)} ${p.now == null ? "-" : n(p.now, 1) + "배"}`).join(" · ")}`}</div>
    ${tbl}${gpeChart(ds, lines)}${g.codes.length ? `<div class="src">우리 종목과 할인·프리미엄은 종목 상세 맨 위 '🌍 글로벌 동종 대비': ${g.codes.map((c) => `<a href="#stock/${esc(c)}">${esc(nm(c))}</a>`).join(" · ")}</div>` : ""}
    <div class="note src">검은 점선 = ${esc(avn)}${g.avg_name ? "" : "(중앙값)"} · ${esc(GPE.how || "")}${g.skip?.length ? ` · 그림에는 평균에서 뺀 ${esc(g.peers.filter((p) => g.skip.includes(p.t)).map((p) => p.n).join("·"))} 선이 없어요 (지금 값은 표에)` : ""}</div></div>`;
}
// 📦 라면·화장품 수출 (config/exports.yaml → data/exports.json): 이번 달 나라별 표(전년·전월비, 영업일수 감안 일평균) + 2020년부터 월별 금액 + 전년비
let EXP = null;
const EXP_NOTE = "월별 금액 = 관세청 수출입실적 API (공공데이터포털, 매일 확인 · 확정치는 다음 달 중순쯤) · 아직 API 에 없는 최신 달 = 관세청 월초 발표 (사용자 전달)";
// [제목, HS, 그림·표에 쓸 줄 (앞 2개 = 연도별 같은 달 그림, 앞 3개 = 전년비 그림, 6번째부터 = 둘째 전년비 그림), 표 첫 칸, 억 달러로 보기, 밑 메모]
const EXP_K = { ramen: ["🍜 라면 수출", "HS 1902.30.1010", ["전체", "미국", "중국", "일본"], "나라", false, EXP_NOTE],
  cosmetics: ["💄 화장품 수출", "HS 3304", ["전체", "미국", "중국", "일본", "영국"], "나라", false, `${EXP_NOTE} · 기초 = 기초화장용(3304.99.10) · 색조 = 립 + 아이 + 메이크업용`],
  tech: ["💾 반도체·IT 수출", "나라 합계", ["메모리", "D램", "MCP·HBM", "낸드", "SSD", "MLCC", "디스플레이", "2차전지", "반도체 장비"], "품목", true,
    `${EXP_NOTE} · 메모리 = HS 8542.32 전체 · D램 = 8542.32.1010 · 낸드 = 8542.32.1030 (플래시) · MCP·HBM = 8542.32.3000 복합구조칩 (HBM 이 여기로 잡힘) · SSD = 8523.51.1 · MLCC = 8532.24 · 디스플레이 = 8524 · 2차전지 = 8507.60 (리튬이온) · 반도체 장비 = 8486 · 표(맨 위)는 증권사 묶음이라 그림 숫자와 정의가 다를 수 있어요`],
  power: ["⚡ 전력기기 수출", "나라 합계", ["초고압변압기", "배전변압기 650~10,000kVA", "초고압케이블 (8544.60.3)", "GIS·차단기 (72.5kV 이상)", "배전반 (1kV 초과)"], "품목 · 지역", false,
    `${EXP_NOTE} · 초고압변압기 = HS 8504.23 (10,000kVA 초과) · 배전변압기 = 8504.22 (650~10,000kVA) · 8504.21 (650kVA 이하) · 증권사 정의 확인 전 후보: GIS·차단기 = 8535.29 (72.5kV 이상) · 배전반 = 8537.20.3000 (1kV 초과 배전용) · 초고압케이블 = 8544.60.3 · 표(맨 위)는 증권사 1일 잠정치 (전월비·전년비만)`],
  car: ["🚗 자동차 수출", "산업부 월별 · 관세청 HS", ["승용차 (HS 8703)", "자동차부품 (HS 8708)", "화물차 (HS 8704)"], "달", 1,
    `표·선 그림 = 산업통상부 월별 자동차 수출액 (다올투자증권 글, 사용자 전달) · 아래 월별 그림 = 관세청 수출입실적 API (매일 확인 · 확정치는 다음 달 중순쯤) · 승용차 = HS 8703 (중고차 포함이라 산업부 '자동차'와 금액이 다를 수 있어요) · 화물차 = 8704 · 자동차부품 = 8708`],
  food: ["🥫 소스·아이스크림 수출", "나라 합계", ["소스", "아이스크림"], "품목 · 지역", false,
    `${EXP_NOTE} · 소스 = HS 2103 전체 (후보: 2103.90.9090 기타 소스) · 아이스크림 = 2105 · 담배는 뺌 (11/11) · 라면은 📦 수출입 탭 · 표(맨 위)는 증권사 1일 잠정치 (전월비·전년비만)`] };
// 🍜 올해 1~N월 라면 지역별 수출 증가율 (한화 그림14 모양, 사용자 11/10 "트래킹 할 수 있는 것만") — 관세청 숫자로 자동
//   두 해 모두 1~N월이 다 있는 지역만 (나라별 API 가 열리면 중국·미국·유럽이 저절로 들어옴) · 유럽 = 아래 나라 합
const EU_C = ["영국", "네덜란드", "독일", "프랑스", "스페인", "이탈리아", "폴란드", "스웨덴"];
function ramenYtdHTML() {
  const R = EXP?.ramen, last = Object.keys(R?.["전체"] || {}).sort().at(-1);
  if (!last) return "";
  const y = +last.slice(0, 4), m = +last.slice(5), ms = (yy) => Array.from({ length: m }, (_, i) => `${yy}-${String(i + 1).padStart(2, "0")}`);
  const sum = (cs, yy) => (cs.length && cs.every((c) => ms(yy).every((k) => R[c]?.[k] != null)) ? cs.reduce((t, c) => t + ms(yy).reduce((a, k) => a + R[c][k], 0), 0) : null);
  const reg = [["전체", ["전체"]], ["중국", ["중국"]], ["미국", ["미국"]], ["유럽", EU_C.filter((c) => R[c])]];
  const rows = reg.map(([nm, cs]) => [nm, sum(cs, y), sum(cs, y - 1)]).filter(([, a, b]) => a != null && b > 0).map(([nm, a, b]) => [nm, rnd1((a / b - 1) * 100), a]);
  if (!rows.length) return "";
  const miss = reg.map(([nm]) => nm).filter((nm) => !rows.some(([r]) => r === nm));
  return `<div class="card" style="margin-top:8px"><div class="chart-title"><b>🍜 ${y}년 1~${m}월 라면 지역별 수출 증가율</b> <span class="src">관세청 · 매달 자동 · 1년 전 같은 기간보다</span></div>
    ${rows.length >= 2 ? keyChart({ q: rows.map((r) => r[0]), u: "%", d: 1, col: ["#f39a2e"], bars: [{ n: "증가율", v: rows.map((r) => r[1]) }] }) : ""}
    <div class="note">${rows.map(([nm, g, a]) => `${esc(nm)} <b>${sg(g, 1)}</b> <span class="src">(${n(a / 100, 1)}억$)</span>`).join(" · ")}</div>
    <div class="note src">${miss.length ? `${miss.join("·")}: 올해 달마다 숫자가 다 있지 않아 아직 계산 못 함 — 관세청 나라별 API(공공데이터포털 '품목별 국가별 수출입실적')를 신청하면 자동으로 들어와요 · ` : ""}유럽 = ${EU_C.join("·")} 합 · 한화 그림14 (1~10월): 전체 26.2 · 중국 23.8 · 미국 29.1 · 유럽 45.7%</div></div>`;
}
function expHTML(kind) {
  const E = EXP?.[kind], L = EXP?.[`${kind}_latest`] || EXP?.latest, [title, hs, show, col1, eok, note] = EXP_K[kind];
  if (!L || (!E && !L[kind])) return "";  // 월별 그림(E)이 아직 없어도 증권사 표만 먼저
  const fm = (v) => (v == null ? "-" : `${n(v / 100, eok === true ? 0 : eok || 2)}억$`);  // 모든 업종 억 달러 (원화는 wonize 가 붙임) · eok 숫자 = 소수 자리 (자동차 65.5억)
  const dy = (yy) => (yy == null ? null : ((1 + yy / 100) * L.days.ly / L.days.this - 1) * 100);  // 영업일수 감안 일평균 전년비 (영업일수는 사용자 글에만 있음)
  const hv = (k) => Object.values(L[k]).some((r) => r[0] != null);  // 금액이 하나도 없으면(증권사 % 만 준 표) 금액 칸을 뺌
  const tbl = (k, nm) => (L[k] ? `<div class="tbl-wrap"><table class="compact"><thead><tr><th style="text-align:left">${esc(nm)}${hv(k) ? "" : ` (${esc(L.ym)})`}</th>${hv(k) ? `<th>${esc(L.vh || L.ym)}</th>` : ""}<th>전년비</th><th>전월비</th>${L.days ? "<th>일평균 전년비</th>" : ""}</tr></thead><tbody>
    ${Object.entries(L[k]).map(([c, [v, yy, mm]]) => `<tr><td style="text-align:left">${esc(c)}</td>${hv(k) ? `<td><b>${fm(v)}</b></td>` : ""}<td class="${kcol(yy)}">${sg(yy)}</td><td class="${kcol(mm)}">${sg(mm)}</td>${L.days ? `<td class="${kcol(dy(yy))}">${sg(dy(yy))}</td>` : ""}</tr>`).join("")}</tbody></table></div>` : "");
  const ms = [...new Set(Object.values(E || {}).flatMap((s) => Object.keys(s)))].sort(), all = [];
  if (ms.length) for (let y = +ms[0].slice(0, 4), m = +ms[0].slice(5); `${y}-${String(m).padStart(2, "0")}` <= ms.at(-1); m === 12 ? (y++, m = 1) : m++) all.push(`${y}-${String(m).padStart(2, "0")}`);
  // 연도별 같은 달 비교 (가로 1~12월, 해마다 선 하나 · 올해만 주황 굵게 — 사용자 전달 그림 모양)
  const yrs = [...new Set(ms.map((x) => x.slice(0, 4)))].sort(), YC = ["#c7d9f2", "#9cc0ea", "#6fa2de", "#4383cf", "#2563b0", "#173f7a"];
  // 단위는 모든 업종 똑같이 억 달러 (사용자 11/5 '173? 63? 뭐지') — 0 부터 그림, 예시 한 줄은 원화가 저절로 붙음(wonize)
  const season = (c) => (E?.[c] ? lineChart({ t: `${c} 월별 수출 (억 달러) — 연도별 같은 달 비교`, why: `숫자 단위 = 억 달러 · 예) ${eok ? "10" : "1.5"}억 달러 · 색깔별 숫자 = 그해 가장 최근 달`, zero: true,
    labels: Array.from({ length: 12 }, (_, i) => `${i + 1}월`), fl: (v) => n(v / 100, eok ? 0 : 2),
    s: yrs.map((y, i) => ({ n: `${y}년`, v: Array.from({ length: 12 }, (_, m) => E[c][`${y}-${String(m + 1).padStart(2, "0")}`] ?? null), col: i === yrs.length - 1 ? "#e8692f" : YC[Math.max(0, YC.length - (yrs.length - 1) + i)] })),
    tick: (i) => (i % 2 === 0 ? `${i + 1}월` : "") }) : "");
  const ago = (x) => `${+x.slice(0, 4) - 1}${x.slice(4)}`, yoy = all.slice(-36);
  const yl = (cs) => cs.filter((c) => E[c]).map((c, i) => ({ n: c, v: yoy.map((x) => (E[c][x] && E[c][ago(x)] ? (E[c][x] / E[c][ago(x)] - 1) * 100 : null)), col: i ? GPE_COL[(i - 1) % GPE_COL.length] : "var(--ink)" }));
  const ych = (t, cs) => lineChart({ t, labels: yoy, s: yl(cs), fl: (v) => `${n(v, 0)}%`, zero: true, tick: (i) => (yoy[i].endsWith("-01") ? `'${yoy[i].slice(2, 4)}` : "") });
  return `<h3 id="kc-exp-${kind}">${title} <span class="src">${hs} · 월별 · 단위 억 달러 · ${esc(L.src || "")}</span></h3><div class="card">
    ${(L.notes || []).length ? `<ul class="irl" style="margin-top:0">${L.notes.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
    ${tbl(kind, col1)}${kind === "cosmetics" ? `<details class="fvt"><summary class="chart-title">기초(스킨케어) · 색조(메이크업·립·아이) 나눠 보기</summary>${tbl("skincare", "기초")}${tbl("makeup", "색조")}</details>` : ""}
    ${L.timeline && L[kind] ? (() => {  // 🚗 줄 = 달인 표 → 선으로 이은 월별 그림 (막대 = 전년비) + 🐣
      const R = Object.entries(L[kind]).reverse(), lb = R.map(([k]) => k);
      return lineChart({ t: `월별 ${title.replace(/^\S+\s/, "")} — 선으로 이음`, labels: lb, fl: (v) => `${n(v, 0)}억`, fr: (v) => `${n(v, 0)}%`,
        s: [{ n: "수출액 (억 달러)", v: R.map(([, r]) => (r[0] == null ? null : r[0] / 100)), col: "var(--ink)" }, { n: "전년비 %", v: R.map(([, r]) => r[1]), bar: true, right: true, col: "var(--s1)" }],
        tick: (i) => (i % 2 === 0 || i === lb.length - 1 ? `${lb[i].slice(0, 2)}.${+lb[i].slice(3)}` : "") })
        + (L.kid ? `<div class="kidbox" style="margin:4px 0;font-size:13px">🐣 ${esc(L.kid)}</div>` : "");
    })() : ""}
    ${L.days ? `<div class="src">영업일수 ${L.days.this}일 (${L.days.prev ? `전월 ${L.days.prev}일 · ` : ""}작년 ${L.days.ly}일) · 일평균 전년비 = 영업일수를 맞춘 비교</div>` : ""}
    <div class="qgrid">${season(show[0])}${season(show[1])}</div>
    ${E ? ych("전년 같은 달 대비 %", show.slice(0, 3)) : ""}${E && show.length > 5 ? ych("전년 같은 달 대비 % (부품·장비)", show.slice(5)) : ""}
    <div class="note src">${note}</div></div>`;
}
// ‼️ 📦 종목별 수출·입국 추적 (사용자 11/10 "수출 발표 뜨는 날 빨간 느낌표 → 누르면 그동안 트래킹한 그래프, 막대·선으로 · 숫자만 보면 머리에 안 남음")
//   카드 꼬리표 = 새 숫자를 받은 지 7일 안 (최신 표 src 의 날짜 · 관세청 확정치 seen · 입국자 seen) → 누르면 상세 '📦 수출·입국 데이터 추적' 칸으로 바로
let TN = null, GOTO = null;  // TN = data/tour_nat.json (국적별 입국, collector/tour_stats.py) · GOTO = 상세를 열고 갈 칸
const EXPW = { "003230": ["ramen"], "278470": ["cosmetics", "tour"], "483650": ["cosmetics", "tour"], "241710": ["cosmetics"], "251970": ["cosmetics"], "092730": ["cosmetics"],
  "214450": ["med", "medx", "tour"], "214150": ["medx", "tour"], "005930": ["tech"], "005935": ["tech"], "000660": ["tech"], "009150": ["mlcc"],
  "005380": ["car"], "000270": ["car"], "012330": ["car"], "034020": ["power"], "023530": ["tour"], "004170": ["tour"], "069960": ["tour"], "003490": ["tour"] };
// s = 월별 줄 묶음 · m = 큰 줄 · sub = 나눠 볼 줄 · L = 최신 표 (lk = 표 안 이름, timeline 표는 날짜만 씀) · dv·u·dg = 그림 단위 · seen = 확정치 받은 날 묶음
const EXPW_K = {
  ramen: { t: "🍜 라면 수출", s: () => EXP?.ramen, m: "전체", sub: ["미국", "중국", "일본"], L: () => EXP?.latest, lk: "ramen", dv: 100, u: "억$", dg: 2, seen: "ramen", hs: "관세청 HS 1902.30.1010" },
  cosmetics: { t: "💄 화장품 수출", s: () => EXP?.cosmetics && { ...EXP.cosmetics, "기초(스킨케어)": EXP.skincare?.["전체"] }, m: "전체", sub: ["기초(스킨케어)", "미국", "중국", "일본"],
    L: () => EXP?.latest, lk: "cosmetics", dv: 100, u: "억$", dg: 1, seen: "cosmetics", hs: "관세청 HS 3304 · 기초 = 3304.99.10" },
  tech: { t: "💾 메모리 반도체 수출", s: () => EXP?.tech, m: "메모리", sub: ["D램", "MCP·HBM", "낸드"], L: () => EXP?.tech_latest, lk: "tech", dv: 100, u: "억$", dg: 0, seen: "tech", hs: "관세청 HS 8542.32 · HBM 은 MCP 칸 · 표 = 증권사 묶음" },
  mlcc: { t: "🔋 MLCC 수출", s: () => EXP?.tech, m: "MLCC", sub: [], dv: 100, u: "억$", dg: 1, seen: "tech", hs: "관세청 HS 8532.24" },
  car: { t: "🚗 자동차 수출", s: () => EXP?.car, m: "승용차 (HS 8703)", sub: ["자동차부품 (HS 8708)"], L: () => EXP?.car_latest, dv: 100, u: "억$", dg: 0, seen: "car", hs: "관세청 HS 8703·8708" },
  medx: { t: "💉 미용 의료기기 수출", s: () => EXP?.medx, m: "톡신 (3002.49 후보)", sub: ["미용의료기기 (9018.90 후보)", "필러·기타 화장품 (3304.99.9000)"], lk: "medx", dv: 100, u: "억$", dg: 2, seen: "medx",
    hs: "관세청 톡신 HS 3002.49 · 미용의료기기 9018.90 (다올 숫자보다 5~12% 커서 '후보' — 흐름 확인용) · 필러 = 기타 화장품 3304.99.9000 (다올과 같음 ✅) · 치과·임플란트는 뺌" },
  power: { t: "⚡ 변압기·GIS 수출", s: () => EXP?.power, m: "초고압변압기", sub: ["GIS·차단기 (72.5kV 이상)", "배전변압기 650~10,000kVA", "초고압케이블 (8544.60.3)", "배전반 (1kV 초과)"], lk: "power", dv: 100, u: "억$", dg: 2, seen: "power",
    hs: "관세청 초고압변압기 HS 8504.23 (10,000kVA 초과) · GIS·차단기 8535.29 (72.5kV 이상) · 배전변압기 8504.22 · 초고압케이블 8544.60.3 · 배전반 8537.20.3 · TRASS-BF '대형변압기' · 증권사 코멘트 = HJS_YSK" },
  med: { t: "💉 강릉 화장품·필러 수출 (리쥬란 신호)", s: () => EXP?.med, m: "강릉 3304.99 (리쥬란)", sub: [], dv: 0.01, u: "만$", dg: 0, seen: "med", hs: "관세청 시군구 · 강릉 HS 3304.99 (회사와 딱 맞진 않지만 흐름이 비슷하다고 보는 칸)" },
  tour: { t: "✈️ 외국인 입국자 수", s: () => TN?.nat, m: "전체", sub: ["중국", "일본", "미국", "유럽", "대만"], dv: 1e4, u: "만 명", dg: 0, hs: "관광지식정보시스템 국적별 입국 (원자료 법무부)" } };
const ymAdd = (x, d) => { const t = +x.slice(0, 4) * 12 + +x.slice(5) - 1 + d; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`; };
const kDays = (d) => (Date.now() - Date.parse(`${d}T00:00:00+09:00`)) / 864e5;
function expRel(k) {  // 가장 최근에 새 숫자를 받은 날 {ym, d}
  const K = EXPW_K[k], L = K.L?.(), ld = L?.src?.match(/\d{4}-\d{2}-\d{2}/)?.[0], out = [];
  if (L?.ym && ld) out.push({ ym: L.ym, d: ld });
  const sn = k === "tour" ? TN?.seen : EXP?.seen?.[K.seen], ym = sn && Object.keys(sn).sort().at(-1);
  if (ym) out.push({ ym, d: sn[ym] });
  const T = K.lk && xTen().find((t) => t[K.lk]), td = T?.src?.match(/\d{4}-\d{2}-\d{2}/)?.[0];  // 📦 채널 1~10일·1~20일 잠정 (exp_ten.json)
  if (td) out.push({ ym: T.ym, d: td, p: T.p });
  const SY = k === "ramen" && (XT?.sy?.at(-1) || (EXP?.samyang_est && { ym: Object.keys(EXP.samyang_est.v).sort().at(-1), d: EXP.samyang_est.src.match(/\d{4}-\d{2}-\d{2}/)?.[0] }));  // 🍜 삼양 추정 수출 새 달
  if (SY?.d) out.push({ ym: SY.ym, d: SY.d, p: `삼양 추정 ${+SY.ym.slice(5)}월` });
  return out.sort((a, b) => b.d.localeCompare(a.d) || b.ym.localeCompare(a.ym))[0] || null;
}
const expNew = (code) => (EXPW[code] || []).map((k) => ({ k, r: expRel(k) })).filter((x) => x.r && kDays(x.r.d) >= -1 && kDays(x.r.d) <= 7);
// 사용자 12/5 "수출 데이터 나옴이 아니라 최고치를 경신했는지·추세가 꺾였는지 가장 중요한 한 문장 + 끝에 괄호로 (11월 수출 데이터)" — 월별 확정 숫자로 판단
function expPoint(k, r) {
  const K = EXPW_K[k], M = K.s?.()?.[K.m] || {}, ks = Object.keys(M).sort();
  // 아직 확정 전인 달(채널 '11월 한 달'·'1~10일' 잠정)은 그 숫자로 — [금액 백만$, 1년 전보다 %, 지난달보다 %] + ath (사상 최고 표시)
  const T = r.p && M[r.ym] == null && K.lk ? xTen().find((x) => x.ym === r.ym && x[K.lk]) : null, tk = T && [K.m, "전체", K.m.split(" ")[0]].find((x) => T[K.lk][x]?.[1] != null);
  const ym = tk ? r.ym : M[r.ym] != null ? r.ym : ks.at(-1);
  if (!ym) return "";
  const full = !tk || /한 달/.test(T.p), yo = (x) => (M[x] != null && M[ymAdd(x, -12)] ? (M[x] / M[ymAdd(x, -12)] - 1) * 100 : null);
  const v = tk ? T[K.lk][tk][0] : M[ym], a = tk ? T[K.lk][tk][1] : yo(ym), b = yo(ymAdd(ym, -1));
  const before = ks.filter((x) => x < ym).map((x) => M[x]), same = ks.filter((x) => x < ym && x.slice(5) === ym.slice(5)).map((x) => M[x]);
  const ath = (T?.ath?.[K.lk] || []).includes(tk) || (full && v != null && before.length >= 12 && v > Math.max(...before));
  const fv = v == null ? "" : `${n(v / K.dv, K.dg)}${K.u}`, sg = (x) => `${x > 0 ? "+" : ""}${n(x, 0)}%`;
  const s = ath ? `🏆 사상 최고 경신 ${fv}${a == null ? "" : ` (1년 전보다 ${sg(a)})`}`
    : a != null && b != null && a < 0 && b >= 0 ? `⚠ 1년 전보다 줄어듦 — 늘던 흐름이 꺾임 (${sg(b)} → ${sg(a)})`
    : a != null && b != null && a > 0 && b <= 0 ? `🔄 1년 전보다 다시 늘어남 (${sg(b)} → ${sg(a)})`
    : full && v != null && same.length >= 2 && v > Math.max(...same) ? `📈 ${+ym.slice(5)}월로는 가장 많음 ${fv}${a == null ? "" : ` (1년 전보다 ${sg(a)})`}`
    : a != null && b != null && a > 0 && a < b - 10 ? `🐢 늘긴 하지만 속도가 느려짐 (1년 전보다 ${sg(b)} → ${sg(a)})`
    : a != null && b != null && a > b + 10 ? `🚀 늘어나는 속도가 빨라짐 (1년 전보다 ${sg(b)} → ${sg(a)})`
    : `${full ? fv : ""}${a == null ? "" : `${full && fv ? " · " : ""}1년 전보다 ${sg(a)}`}${b == null ? "" : ` (지난달 ${sg(b)})`}`;
  const what = k === "tour" ? "입국 데이터" : "수출 데이터";
  return `${s} (${tk ? `${esc(T.p.replace(" 한 달", ""))} ${what} · 잠정` : r.p && M[r.ym] == null ? `${+ym.slice(5)}월 확정 ${what} · ${esc(r.p)} 잠정은 따로` : `${+ym.slice(5)}월 ${what}`})`;
}function expwOne(k, isNew) {
  const K = EXPW_K[k], S = K.s(), M = S[K.m], last = Object.keys(M).sort().at(-1), lab = Array.from({ length: 25 }, (_, i) => ymAdd(last, i - 24));
  const V = (s, x) => (s?.[x] == null ? null : s[x] / K.dv), ch = (a, b) => (a != null && b ? (a / b - 1) * 100 : null);
  const yo = (s, x) => ch(s?.[x], s?.[ymAdd(x, -12)]), mo = (s, x) => ch(s?.[x], s?.[ymAdd(x, -1)]), fv = (v) => `${n(v, K.dg)}${K.u}`;
  const tk = (i) => ((lab.length - 1 - i) % 6 === 0 ? `${lab[i].slice(2, 4)}.${+lab[i].slice(5)}` : "");
  const c1 = lineChart({ t: `월별 ${K.t.replace(/^\S+\s/, "")} (막대) · 1년 전보다 % (선)`, why: `막대 단위 = ${K.u} · 예) ${fv(V(M, last))} = ${+last.slice(5)}월`, labels: lab, zero: true, tick: tk,
    fl: (v) => n(v, K.dg), fr: (v) => `${n(v, 0)}%`, s: [{ n: `${K.m} (${K.u})`, v: lab.map((x) => V(M, x)), bar: true, col: "var(--s1)" }, { n: "1년 전보다 %", v: lab.map((x) => yo(M, x)), right: true, col: "#e8692f" }] });
  // 분기 합계 (세 달이 다 있는 분기만) + 1년 전 같은 분기보다 % · 아직 덜 찬 이번 분기는 글로
  const qOf = (x) => `${x.slice(2, 4)}.${Math.ceil(+x.slice(5) / 3)}Q`, qMs = (q) => [1, 2, 3].map((j) => `20${q.slice(0, 2)}-${String((q[3] - 1) * 3 + j).padStart(2, "0")}`);
  const qSum = (q, upto = 3) => { const xs = qMs(q).slice(0, upto); return xs.every((x) => M[x] != null) ? xs.reduce((a, x) => a + M[x], 0) : null; };
  const qs = [...new Set(Object.keys(M).sort().map(qOf))].filter((q) => qSum(q) != null).slice(-12), qy = qAgo;
  const c2 = qs.length >= 5 ? lineChart({ t: "분기 합계 (막대) · 1년 전 같은 분기보다 % (선)", why: `막대 단위 = ${K.u}`, labels: qs, zero: true, fl: (v) => n(v, K.dg), fr: (v) => `${n(v, 0)}%`,
    s: [{ n: `분기 합계 (${K.u})`, v: qs.map((q) => qSum(q) / K.dv), bar: true, col: "var(--s3)" }, { n: "1년 전보다 %", v: qs.map((q) => ch(qSum(q), qSum(qy(q)))), right: true, col: "#e8692f" }] }) : "";
  const cq = qOf(last), cn = qMs(cq).indexOf(last) + 1, part = cn < 3 ? ch(qSum(cq, cn), qSum(qy(cq), cn)) : null;
  // 나눠 보기 (나라·국적·품목): 1년 전 같은 달보다 % 선 · 입국자는 사람 수 선도
  const subs = K.sub.filter((c) => S[c] && lab.filter((x) => yo(S[c], x) != null).length >= 6);
  const what = k === "tour" ? "국적별" : k === "tech" ? "품목별" : "나라별";
  const c3 = subs.length ? lineChart({ t: `${what} — 1년 전 같은 달보다 %`, labels: lab, zero: true, tick: tk, fl: (v) => `${n(v, 0)}%`, s: subs.map((c, i) => ({ n: c, v: lab.map((x) => yo(S[c], x)), col: GPE_COL[i % GPE_COL.length] })) }) : "";
  const c3b = k === "tour" ? lineChart({ t: "국적별 입국자 수 (만 명)", labels: lab, zero: true, tick: tk, fl: (v) => n(v, 0), s: subs.map((c, i) => ({ n: c, v: lab.map((x) => V(S[c], x)), col: GPE_COL[i % GPE_COL.length] })) }) : "";
  // 최신 달 한눈에: 글로 받은 표(나라별 전년·전월비)가 있으면 그것, 없으면 월별 숫자로 계산
  const L = K.L?.(), T = L && !L.timeline && K.lk && L[K.lk];
  const rows = T ? Object.entries(T).map(([c, [v, y, m]]) => ({ n: c, now: v == null ? null : v / K.dv, u: K.u, d: K.dg, yoy: y, qoq: m }))
    : [K.m, ...K.sub].filter((c) => S[c]?.[last] != null).map((c) => ({ n: c, now: S[c][last] / K.dv, u: K.u, d: K.dg, yoy: yo(S[c], last), qoq: mo(S[c], last) }));
  const tm = T ? L.ym : last, c4 = rows.length > 1 ? chgChart({ t: `${+tm.slice(5)}월 한눈에 — ${what}`, qh: "지난달보다", rows, note: T ? L.src : `${K.hs} · ${tm}` }) : "";
  // 🐣 쉬운 요약: 이번 달 · 속도가 빨라지나(최근 3개월 vs 그 전 3개월) · 가장 빨리 느는 곳 · 이번 분기 지금까지
  const avg3 = (o) => { const v = [0, 1, 2].map((i) => yo(M, ymAdd(last, -i - o))).filter((x) => x != null); return v.length === 3 ? (v[0] + v[1] + v[2]) / 3 : null; };
  const r3 = avg3(0), p3 = avg3(3), best = rows.filter((r) => K.sub.includes(r.n) && r.yoy != null).sort((a, b) => b.yoy - a.yoy)[0];  // 작은 나라(네덜란드 +70%)는 빼고 큰 나라끼리
  const speed = r3 > p3 + 3 ? (r3 > 0 ? "🚀 더 빨리 늘고 있어요" : "덜 줄고 있어요 (회복 신호인지 다음 달 확인)") : r3 < p3 - 3 ? (r3 > 0 ? "🐢 느는 속도가 느려졌어요 (변곡점인지 다음 달 확인)" : "📉 더 많이 줄고 있어요") : "비슷한 속도예요";
  const kid = [`${+last.slice(5)}월 ${K.m === "전체" ? "" : `${K.m} `}${fv(V(M, last))} — 1년 전보다 ${sg(yo(M, last))}, 지난달보다 ${sg(mo(M, last))}`,
    r3 != null && p3 != null ? `최근 3개월 평균 ${sg(r3)} (그 전 3개월 ${sg(p3)}) → ${speed}` : "",
    best ? `${K.sub.length < 2 ? "나눠 보면" : best.yoy > 0 ? "가장 빨리 느는 곳" : "가장 덜 줄어든 곳"}: ${best.n} ${sg(best.yoy)} (${+tm.slice(5)}월)` : "", part != null ? `${cq[3]}분기 지금까지 (${cn}개월) 1년 전 같은 기간보다 ${sg(part)}` : ""].filter(Boolean);
  return `<div class="card" style="margin-top:8px"><div class="chart-title"><b>${K.t}</b> ${isNew ? `<span class="pill red">‼️ 새로 나옴</span> ` : ""}<span class="src">${esc(K.hs)} · ${last}까지</span></div>
    <div class="kidbox" style="margin:4px 0;font-size:13px">🐣 ${kid.map(esc).join("<br>")}</div>
    ${k === "tour" ? tourDash() : ""}<div class="qgrid">${c1}${c2}</div>${c4}<div class="qgrid">${c3}${c3b}</div>
    ${k === "ramen" || k === "cosmetics" ? `<div class="note src">2026년 1~8월 나라별 칸은 비어 있어요 — 관세청 '품목별 국가별 수출입실적' API 를 신청하면 자동으로 채워져요 (9·10월은 글로 받은 숫자)</div>` : ""}
    ${k === "tech" ? `<div class="note src">💾 D램 현물 가격(매일)은 이 화면 맨 위 칸에 있어요 · 산업 탭 💾 반도체 칸에 품목 전체</div>` : ""}</div>`;
}
// ✈️ 방한 외래관광객 월별 대시보드 (사용자 11/27 다올 박종현 '월별 추이 대시보드' 그림 "인바운드 종목에 이렇게 + 매월 알아서 트래킹")
//   막대 = 올해 달마다 · 검은 선 = 작년 · 회색 점선 = 2019년 (코로나 전) · 위 띠 = 1년 전 같은 달보다 % · data/tour_nat.json (매일 확인, 새 달은 다음 달 하순에 자동)
function tourDash() {
  const N = TN?.nat || {}, A = N.전체 || {}, L = Object.keys(A).sort().at(-1);
  if (!L) return "";
  const Y = +L.slice(0, 4), mL = +L.slice(5), ym = (y, m) => `${y}-${String(m).padStart(2, "0")}`, ms = Array.from({ length: 12 }, (_, i) => i + 1);
  const v = (y, m, k = "전체") => N[k]?.[ym(y, m)] ?? null, ch = (a, b) => (a != null && b ? (a / b - 1) * 100 : null), man = (x) => (x == null ? null : x / 1e4);
  const cum = (y, k = "전체") => { let s = 0; for (let m = 1; m <= mL; m++) { const x = v(y, m, k); if (x == null) return null; s += x; } return s; };
  const c = keyChart({ t: `방한 외래관광객 월별 — ${Y}년 1~${mL}월`, u: "만 명", every: 1, q: ms.map((m) => `${m}월`), bars: [{ n: `${Y}년`, v: ms.map((m) => (m <= mL ? man(v(Y, m)) : null)) }], col: ["#a8835f"],
    lines: [{ n: `${Y - 1}년`, v: ms.map((m) => man(v(Y - 1, m))), col: "var(--ink)" }, { n: "2019년 (코로나 전)", v: ms.map((m) => man(v(2019, m))), col: "var(--muted)", dash: 1, nolab: 1 }],
    pct: { n: `${Y - 1}년 같은 달보다`, col: "#c0392b", v: ms.map((m) => (m <= mL ? ch(v(Y, m), v(Y - 1, m)) : null)) } });
  const nat = Object.keys(N).filter((k) => k !== "전체" && v(Y, mL, k) != null).sort((a, b) => v(Y, mL, b) - v(Y, mL, a));
  const f = (x) => `${n(x / 1e4, 1)}만 명`, cy = cum(Y), cp = cum(Y - 1), c19 = cum(2019);
  return `<div class="card" style="margin-top:8px" id="tour-dash"><div class="chart-title"><b>✈️ 방한 외래관광객 — ${Y}년 ${mL}월</b> <span class="src">매월 자동 · 관광지식정보시스템 (한국관광공사·법무부 자료)</span></div>
    <table class="compact" style="width:100%;margin:4px 0"><tbody>
    <tr><td style="text-align:left"><b>${mL}월</b></td><td><b>${f(v(Y, mL))}</b></td><td>${Y - 1}년보다 <b class="${kcol(ch(v(Y, mL), v(Y - 1, mL)))}">${sg(ch(v(Y, mL), v(Y - 1, mL)), 1)}</b></td><td>2019년보다 <b class="${kcol(ch(v(Y, mL), v(2019, mL)))}">${sg(ch(v(Y, mL), v(2019, mL)), 1)}</b></td></tr>
    ${cy != null ? `<tr><td style="text-align:left"><b>1~${mL}월</b></td><td><b>${f(cy)}</b></td><td>${Y - 1}년보다 <b class="${kcol(ch(cy, cp))}">${sg(ch(cy, cp), 1)}</b></td><td>2019년보다 <b class="${kcol(ch(cy, c19))}">${sg(ch(cy, c19), 1)}</b></td></tr>` : ""}</tbody></table>
    <div class="qgrid">${c}</div>
    ${nat.length ? `<div class="src" style="margin-top:4px"><b>국적 (${mL}월 · ${Y - 1}년 같은 달보다)</b> — ${nat.map((k) => `${esc(k)} ${f(v(Y, mL, k))} (<span class="${kcol(ch(v(Y, mL, k), v(Y - 1, mL, k)))}">${sg(ch(v(Y, mL, k), v(Y - 1, mL, k)), 1)}</span>)`).join(" · ")}</div>` : ""}
    <div class="kidbox" style="margin-top:6px;font-size:13px">🐣 갈색 막대가 올해, 검은 선이 작년, 회색 점선이 코로나 전 2019년이에요. 막대가 두 선보다 높으면 외국인 손님이 작년보다도, 코로나 전보다도 많다는 뜻이에요. 위 숫자는 작년 같은 달보다 몇 % 늘었는지예요.</div>
    <div class="note src">새 달 숫자는 다음 달 하순에 나오면 다음 갱신 때 자동으로 한 칸 늘어요 (따로 할 일 없음) · 국적은 우리 자료에 있는 나라만 (필리핀 등은 '동남아 6국' 안) · 매수·매도 추천 아님</div></div>`;
}
// 🍜 삼양식품 추정 수출 (사용자 11/17 한화 그림 "키팩터 — 삼양 상세 📦 + 수출입 탭 라면, 추정 방법 짧게") ← exports.yaml samyang_est (그림 값) + exp_ten.json sy (한화 채널 글, 자동)
//   막대 = 삼양 추정 수출 (백만$) · 선 = 라면 전체 대비 비중 = 삼양 ÷ 우리 관세청 라면 전체 (한화 그림과 ±0.3%p)
function syExpHTML() {
  const S = EXP?.samyang_est, R = EXP?.ramen?.["전체"];
  if (!S?.v) return "";
  const A = Object.fromEntries((XT?.sy || []).map((x) => [x.ym, x])), V = { ...S.v, ...Object.fromEntries(Object.entries(A).map(([k, x]) => [k, x.v[0]])) };
  const lab = Object.keys(V).sort(), last = lab.at(-1), prev = ymAdd(last, -1), ago = ymAdd(last, -12), sh = (x) => (V[x] && R?.[x] ? (V[x] / R[x]) * 100 : null);
  const yo = V[ago] ? (V[last] / V[ago] - 1) * 100 : A[last]?.v[1], ry = R?.[last] && R?.[ago] ? (R[last] / R[ago] - 1) * 100 : null, mx = lab.filter((x) => x !== last).reduce((m, x) => (V[x] > V[m] ? x : m), lab[0]);
  const c1 = lineChart({ t: "삼양식품 추정 수출 (막대) · 라면 전체 대비 비중 (선)", why: `막대 = 백만 달러 · 예) ${n(V[last], 1)} = ${+last.slice(5)}월 약 ${n(V[last] / 100, 2)}억$`, labels: lab, tick: (i) => (lab[i].endsWith("-01") || i === lab.length - 1 ? `${lab[i].slice(2, 4)}.${+lab[i].slice(5)}` : ""),
    fl: (v) => n(v, 0), fr: (v) => `${n(v, 0)}%`, s: [{ n: "삼양 추정 수출 (백만$)", v: lab.map((x) => V[x]), bar: true, col: "#b9b9b9" }, { n: "라면 전체 대비 비중 %", v: lab.map(sh), right: true, col: "#e0251b" }] });
  const C = S.city?.ym === last ? S.city.rows : null, rest = C ? V[last] - Object.values(C).reduce((a, [v]) => a + v, 0) : null;
  const c2 = C ? keyChart({ t: `${+last.slice(5)}월 지역별 — 어디서 늘었나`, u: "백만$", d: 1, side: true, q: [...Object.keys(C), "성북·중구"], col: ["#b9b9b9", "#e0251b"],
    bars: [{ n: "지난달", v: [...Object.values(C).map((x) => x[1]), null] }, { n: `${+last.slice(5)}월`, v: [...Object.values(C).map((x) => x[0]), rest > 0 ? +rest.toFixed(1) : null] }], note: "지난달 칸이 빈 곳 = 글에 '전월과 비슷'으로만 적힘 · 성북·중구 = 합계에서 세 곳을 뺀 값 (직접 계산)" }) : "";
  const kid = [`${+last.slice(5)}월 약 ${n(V[last] / 100, 2)}억$ — 1년 전보다 ${sg(yo)}${V[last] > V[mx] ? `, 역대 최대 (이전 최대 ${mx.slice(2, 4)}년 ${+mx.slice(5)}월 ${n(V[mx] / 100, 2)}억$)` : ""}`,
    ry != null ? `같은 달 라면 전체는 ${sg(ry)} → 삼양이 더 빨리 늘어 비중 ${n(sh(last), 1)}% (지난달 ${n(sh(prev), 1)}% · 1년 전 ${n(sh(ago), 1)}%)` : "",
    C && Object.values(C).some(([a, b]) => b && a > b) ? `늘어난 곳: ${Object.entries(C).filter(([, [a, b]]) => b && a > b).map(([k, [a, b]]) => `${k} ${n(b, 1)} → ${n(a, 1)}백만$ (${sg((a / b - 1) * 100)})`).join(" · ")}` : ""].filter(Boolean);
  const src = A[last] ? `한화 한유정 텔레그램 ${A[last].d} (자동)` : S.src, u = A[last]?.u || S.u;
  return `<div class="card" style="margin-top:8px" data-jump="sy-exp" data-jname="🍜 삼양 추정 수출"><div class="chart-title"><b>🍜 삼양식품 추정 수출 — 매달 (🔑 키팩터)</b> <span class="src">${esc(last)}까지</span></div>
    <div class="kidbox" style="margin:4px 0;font-size:13px">🐣 ${kid.map(esc).join("<br>")}</div><div class="qgrid">${c1}${c2}</div>
    <details class="fvt"><summary class="chart-title">📐 어떻게 추정했나 (짧게)</summary><ul class="irl">${(S.how || []).map((x) => `<li>${esc(x)}</li>`).join("")}
      <li>🔎 비중 선 = 이 값 ÷ 우리 관세청 라면 전체 (HS 1902.30.1010) — 한화 그림 비중과 24개월 모두 ±0.3%p 안 ✅</li></ul></details>
    <div class="note src">출처: <a href="${esc(u)}" target="_blank" rel="noopener">${esc(src)}</a> · 새 달 글은 한화 채널에서 자동으로 읽어요 (매달 중순 확정치 뒤) · 그 전 달은 그림에서 읽은 값 ±1 · 사고팔 판단이 아니라 숫자 확인용</div></div>`;
}
function expwHTML(code) {
  const all = EXPW[code] || [], ks = all.filter((k) => EXPW_K[k].s()?.[EXPW_K[k].m]);
  if (!all.length) return "";
  const nw = expNew(code).map((x) => x.k), open = nw.length || GOTO === "expw";
  const wait = all.includes("med") && !ks.includes("med") ? `<div class="warnbox" style="margin-top:8px">💉 강릉 화장품·필러 수출(리쥬란 신호): 관세청 '시군구별 품목별 수출입실적' API 를 공공데이터포털에서 활용신청하면 2020년부터 자동으로 들어와요 (11/10 시험: '등록되지 않은 서비스키')</div>` : "";
  return `<details class="fvt" id="expw"${open ? " open" : ""}><summary class="chart-title" style="margin-top:12px"><b>📦 수출·입국 데이터 추적</b> ${nw.length ? `<span class="pill red">‼️ 새로 나옴</span> ` : ""}<span class="src">${all.map((k) => EXPW_K[k].t).join(" · ")} · 기관도 개인도 같이 보는 원천 숫자 · 누르면 펼침</span></summary>
    ${code === "003230" ? syExpHTML() : ""}${ks.map((k) => expwOne(k, nw.includes(k))).join("")}${wait}
    <div class="note src">📅 발표: 매달 1일 지난달 잠정 · 11일·21일 1~10일·1~20일 잠정 (교보·다올·TRASS-BF 텔레그램 글을 자동으로 읽어 <a href="#exports">📦 수출입 탭</a>에 기간별로) · 15일쯤 지난달 확정 (관세청 API, 여기 그림에 자동) · 외국인 입국자는 다음 달 하순 (자동) · 빨간 ‼️ 는 새 숫자를 받은 뒤 7일 · 사고팔 판단이 아니라 숫자 확인용이에요</div></details>`;
}
// 📦 수출입 탭 (사용자 11/11 "수출입 탭 — 화장품·라면·의료기기, 1개월·3개월·6개월·1년·3년·5년·전체, 시각화 · 채널 글로 크로스 체크")
//   월별 = exports.yaml (관세청 API, 2020-01~) · 1개월 = data/exp_ten.json (collector/exp_ten.py: 교보·다올·TRASS-BF 1~10일·1~20일·한 달 잠정 + 한투·한화 글)
//   새 품목은 XP_ITEMS 에 EXPW_K 묶음 이름 한 줄
let XT = null;
const DRAM_UP = "D램 단가 (천$/kg)";  // collector/customs.py 와 같은 이름
const XP_ITEMS = ["ramen", "cosmetics", "medx", "tech", "power"];
const XP_TABS = [["1개월", 1], ["3개월", 3], ["6개월", 6], ["1년", 12], ["3년", 36], ["5년", 60], ["전체", 0]];
const xTen = () => XT?.ten || [];
const xUnit = (nm) => (nm.includes("단가") ? ["천$/kg", 1, 1] : ["억$", 100, 2]);  // [단위, 나눌 값, 소수] — 금액은 백만$ → 억$
function xTabs(labels, htmls, on = labels.length - 1, cls = "seg") {  // 기간 버튼 + 칸 (누르면 그 칸만 보임 · 키차트 tabs 도 같이 씀)
  return `<div style="grid-column:1/-1"><div class="${cls}" style="margin-bottom:4px">${labels.map((l, i) => `<button class="${i === on ? "on" : ""}" onclick="event.stopPropagation();const p=this.parentNode.parentNode;p.querySelectorAll(':scope>.seg>button').forEach((b,j)=>b.classList.toggle('on',j===${i}));p.querySelectorAll(':scope>.kct').forEach((d,j)=>d.style.display=j===${i}?'':'none')">${l}</button>`).join("")}</div>
    ${htmls.map((h, i) => `<div class="kct qgrid"${i === on ? "" : ' style="display:none"'}>${h}</div>`).join("")}</div>`;
}
function xpTenOne(k, T, main) {  // 한 글(한 채널·한 기간)의 표 + 같은 기간끼리 막대
  const R = T[k], run = T.how === "run", D = T.days, mo = +T.ym.slice(5), pm = mo === 1 ? 12 : mo - 1, full = !/1~/.test(T.p), ath = T.ath?.[k] || [];
  const rows = Object.entries(R).map(([c, [v, y, m]]) => { const [u, dv, d] = xUnit(c); return { n: `${ath.includes(c) ? "🏆 " : ""}${c}`, now: v == null ? null : v / dv, u, d, yoy: y, qoq: m }; });
  const how = run ? `한 달로 늘린 값(1~${T.upto}일 × ${n(30 / T.upto, 1)})을 작년 ${mo}월·${pm}월 한 달 전체와 비교` : full ? `작년 ${mo}월·${pm}월 한 달과 비교` : `작년 ${mo}월·${pm}월 같은 기간(1~${T.upto}일)과 비교`;
  const tops = rows.filter((r) => !r.n.includes(" · ") && !r.n.includes("모듈 제외") && r.u === "억$" && r.now != null && r.yoy != null && r.qoq != null).slice(0, 6);
  const three = tops.length ? keyChart({ t: `${T.p} — ${run ? "한 달로 늘린 값" : "같은 기간"}끼리`, u: "억$", d: 2, side: true, col: ["#9cc0ea", "var(--muted)", "#e8692f"], q: tops.map((r) => r.n.replace("🏆 ", "")),
    bars: [{ n: `작년 ${mo}월`, v: tops.map((r) => r.now / (1 + r.yoy / 100)) }, { n: `${pm}월`, v: tops.map((r) => r.now / (1 + r.qoq / 100)) }, { n: `${mo}월${run ? " (늘린 값)" : ""}`, v: tops.map((r) => r.now) }] }) : "";
  const dy = (v, base) => (v == null || !D ? null : ((1 + v / 100) * base / D.this - 1) * 100);  // 영업일수 감안 하루 평균
  const daily = D && rows.some((r) => r.now != null) ? chgChart({ t: `하루 평균 (영업일수 ${D.this}일 · 지난달 ${D.prev}일 · 작년 ${D.ly}일)`, qh: "지난달보다",
    rows: rows.filter((r) => r.u === "억$").map((r) => ({ ...r, now: r.now == null ? null : r.now / D.this, d: 3, yoy: dy(r.yoy, D.ly), qoq: dy(r.qoq, D.prev) })) }) : "";
  return `${main ? "" : `<div class="note" style="grid-column:1/-1;margin-top:8px"><b>🔁 같은 기간 다른 채널: ${esc(T.who)}</b></div>`}${three}
    ${chgChart({ t: `${T.p} ${run ? "(한 달로 늘린 값)" : ""}`, qh: run ? `${pm}월 한 달보다` : full ? "지난달보다" : "지난달 같은 기간보다", rows, note: `${how} · ${T.src}` })}${daily}
    <div class="src" style="grid-column:1/-1"><a href="${esc(T.u)}" target="_blank" rel="noopener">원문 글 열기</a>${run ? " · ⚠ 다올 숫자는 한 달로 늘린 값이라 같은 기간끼리 비교한 교보·TRASS 숫자와 % 가 달라요" : ""}${k === "medx" && R["필러"] ? " · ⚠ 다올 '필러' 줄은 '기타 화장품'(3304.99.9000) 줄과 숫자가 똑같아요 — 필러만의 숫자가 아니라 기타 화장품 전체예요" : ""}</div>`;
}
function xpTen(k) {
  const K = EXPW_K[k], all = xTen().filter((t) => t[k]), T0 = all[0];
  if (!T0) return `<div class="note" style="grid-column:1/-1">아직 1~10일·1~20일 숫자가 없어요 — 11일·21일쯤 채널 글이 올라오면 자동으로 들어와요.</div>`;
  const cur = all.filter((t) => t.ym === T0.ym && t.upto === T0.upto).sort((a, b) => (Object.values(b[k]).some((r) => r[0] != null) - Object.values(a[k]).some((r) => r[0] != null)) || (a.how === "same" ? -1 : 1));
  const M = cur[0], tot = M[k]["전체"] || Object.values(M[k])[0], tn = M[k]["전체"] ? "전체" : Object.keys(M[k])[0], D = M.days;
  // 🔁 크로스 체크: 같은 기간 '전체' 줄을 채널끼리 (교보 vs TRASS) — 1%p 안이면 ✅
  const ck = cur.slice(1).filter((t) => t[k]["전체"] && M[k]["전체"]).map((t) => { const [, y, m] = t[k]["전체"], ok = Math.abs(y - tot[1]) <= 1 && Math.abs(m - tot[2]) <= 1;
    return `${esc(t.who)} 전년비 ${sg(y)} · 전월비 ${sg(m)} ${ok ? "✅ 같아요" : `⚠ 달라요 (정의가 다를 수 있어요)`}`; });
  const subs = Object.entries(M[k]).filter(([c, r]) => c !== tn && !c.includes(" · ") && !c.includes("단가") && r[1] != null).sort((a, b) => b[1][1] - a[1][1]);
  const run = M.how === "run", up = Object.entries(M[k]).find(([c]) => c.includes("단가 (모듈 제외"));
  const kid = [`${M.p} ${tn === "전체" ? K.t.replace(/^\S+\s/, "") : tn} ${tot[0] == null ? "" : `${n(tot[0] / 100, 2)}억$${run ? " (한 달로 늘린 값)" : ""} — `}1년 전보다 ${sg(tot[1])}, 지난달보다 ${sg(tot[2])}`,
    D ? `영업일수 ${D.this}일 (지난달 ${D.prev}일 · 작년 ${D.ly}일) → 하루 평균으로 맞추면 1년 전보다 ${sg(((1 + tot[1] / 100) * D.ly / D.this - 1) * 100)}, 지난달보다 ${sg(((1 + tot[2] / 100) * D.prev / D.this - 1) * 100)}` : "",
    up ? `💾 D램 수출 단가(모듈 제외) ${n(up[1][0], 1)}천$/kg — 1년 전보다 ${sg(up[1][1])}, 지난달보다 ${sg(up[1][2])}${(M.ath?.[k] || []).includes("디램") ? " · 디램 수출액 사상 최고 🏆" : ""}` : "",
    subs.length ? `가장 빨리 느는 곳: ${subs[0][0]} ${sg(subs[0][1][1])}${subs.length > 1 ? ` · 가장 느린 곳: ${subs.at(-1)[0]} ${sg(subs.at(-1)[1][1])}` : ""}` : "",
    ...ck.map((x) => `🔁 ${x}`)].filter(Boolean);
  const P = (XT?.posts || []).filter((p) => p.items.includes(k)).slice(0, 4);
  const posts = P.length ? `<details class="fvt" style="grid-column:1/-1"><summary class="chart-title">📨 다른 증권사 채널 글 (크로스 체크) <span class="src">한투 김명주 · 한화 한유정 · HJS 전력기기·음식료 · ${P.length}개 · 한화는 원화 기준 · HJS 표는 그림이라 코멘트만</span></summary>
    ${P.map((p) => `<div class="note"><b>${esc(p.d.slice(5))} ${esc(p.t)}</b> <a href="${esc(p.u)}" target="_blank" rel="noopener">원문</a>${p.lines.length ? `<ul class="irl">${p.lines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>` : ""}</div>`).join("")}</details>` : "";
  const more = cur.slice(1).filter((t) => Object.keys(t[k]).some((c) => c !== "전체"));  // '전체' 한 줄뿐인 채널은 위 🔁 줄로 충분
  return `<div class="kidbox" style="grid-column:1/-1;margin:4px 0;font-size:13px">🐣 ${kid.map(esc).join("<br>")}</div>${xpTenOne(k, M, true)}${more.map((t) => xpTenOne(k, t, false)).join("")}${xpTenHist(k, all, M)}${posts}`;
}
function xpTenHist(k, all, M) {  // 지난 10일·20일·한 달 잠정 기록 (같은 채널끼리) → 1년 전보다 % 선
  const H = all.filter((t) => t.who === M.who).reverse(), tn = M[k]["전체"] ? ["전체"] : Object.keys(M[k]).filter((c) => !c.includes(" · ") && !c.includes("단가")).slice(0, 4);
  if (H.length < 3) return "";
  const lb = H.map((t) => `${+t.ym.slice(5)}.${/1~/.test(t.p) ? `1~${t.upto}` : "월"}`);
  return lineChart({ t: `지난 잠정 기록 — 1년 전보다 % (${M.who})`, why: `점 = 그달 1~10일 · 1~20일 · 한 달 · ${M.how === "run" ? "한 달로 늘린 값 기준" : "같은 기간끼리"}`, labels: lb, zero: true,
    fl: (v) => `${n(v, 0)}%`, tick: (i) => (i === 0 || H[i].ym !== H[i - 1].ym ? `${+H[i].ym.slice(5)}월` : ""), s: tn.map((c, i) => ({ n: c, v: H.map((t) => t[k][c]?.[1] ?? null), col: i ? GPE_COL[(i - 1) % GPE_COL.length] : "#e8692f" })) });
}
function xpMonths(k, km, lbl) {  // 월별 (관세청 확정) — 막대 = 금액 · 선 = 1년 전보다 % · 이 기간 합계
  const K = EXPW_K[k], S = K.s() || {}, M = S[K.m];
  if (!M) return `<div class="note" style="grid-column:1/-1">월별 확정치는 관세청 API 자동 갱신 뒤 들어와요 (${esc(K.hs)}).</div>`;
  const ms = Object.keys(M).sort(), last = ms.at(-1), lab = km ? Array.from({ length: km }, (_, i) => ymAdd(last, i - km + 1)) : ms;
  const V = (s, x) => (s?.[x] == null ? null : s[x] / K.dv), yo = (s, x) => (s?.[x] != null && s?.[ymAdd(x, -12)] ? (s[x] / s[ymAdd(x, -12)] - 1) * 100 : null);
  const ev = Math.max(1, Math.round(lab.length / 6)), tk = (i) => ((lab.length - 1 - i) % ev === 0 ? `${lab[i].slice(2, 4)}.${+lab[i].slice(5)}` : "");
  const c1 = lineChart({ t: `월별 ${K.m} (막대) · 1년 전보다 % (선)`, why: `막대 단위 = ${K.u} · 예) ${n(V(M, last), K.dg)}${K.u} = ${last.slice(2, 4)}년 ${+last.slice(5)}월`, labels: lab, zero: true, tick: tk,
    fl: (v) => n(v, K.dg), fr: (v) => `${n(v, 0)}%`, s: [{ n: `${K.m} (${K.u})`, v: lab.map((x) => V(M, x)), bar: true, col: "var(--s1)" }, { n: "1년 전보다 %", v: lab.map((x) => yo(M, x)), right: true, col: "#e8692f" }] });
  const subs = K.sub.filter((c) => S[c] && lab.some((x) => S[c][x] != null));
  const c2 = subs.length ? lineChart({ t: `나눠 보기 — 월별 (${K.u})`, labels: lab, zero: true, tick: tk, fl: (v) => n(v, K.dg), s: subs.map((c, i) => ({ n: c, v: lab.map((x) => V(S[c], x)), col: GPE_COL[i % GPE_COL.length] })) }) : "";
  const up = k === "tech" && S[DRAM_UP] ? lineChart({ t: "💾 D램 수출 단가 (천$/kg) — 수출 금액 ÷ 무게", why: "관세청 HS 8542.32.1010 (모듈 제외) · 메리츠·TRASS 가 보는 그 단가", labels: lab, zero: true, tick: tk, fl: (v) => n(v, 0),
    s: [{ n: "D램 단가", v: lab.map((x) => S[DRAM_UP][x] ?? null), col: "#2f6db5" }] }) : "";
  // 이 기간 합계: 1년 이하 = 1년 전 같은 기간보다 · 3년 이상 = 연평균 (처음 12개월 합 → 최근 12개월 합)
  const sum = (xs) => (xs.every((x) => M[x] != null) ? xs.reduce((a, x) => a + M[x], 0) : null), w = lab.length;
  const now = sum(lab), ago = sum(lab.map((x) => ymAdd(x, -12))), hi = lab.reduce((b, x) => (M[x] != null && (b == null || M[x] > M[b]) ? x : b), null);
  const cagr = w >= 36 ? (() => { const a = sum(lab.slice(0, 12)), b = sum(lab.slice(-12)); return a && b ? ((b / a) ** (1 / ((w - 12) / 12)) - 1) * 100 : null; })() : null;
  const gap = subs.some((c) => lab.some((x) => S[c][x] == null) && lab.some((x) => S[c][x] != null));
  const kid = [now != null ? `${lbl} 합계 ${n(now / K.dv, K.dg)}${K.u}${w <= 12 && ago ? ` — 1년 전 같은 기간보다 ${sg((now / ago - 1) * 100)}` : ""}` : "",
    gap ? "나눠 보기 빈 칸 = 관세청 나라별 숫자가 아직 없는 달 (나라별 API 신청 뒤 자동으로 채워져요)" : "",
    cagr != null ? `연평균 ${sg(cagr, 1)} 성장 (처음 12개월 합 → 최근 12개월 합)` : "", hi ? `이 기간 가장 많이 판 달: ${hi.slice(2, 4)}년 ${+hi.slice(5)}월 ${n(V(M, hi), K.dg)}${K.u}` : ""].filter(Boolean);
  return `${kid.length ? `<div class="kidbox" style="grid-column:1/-1;margin:4px 0;font-size:13px">🐣 ${kid.map(esc).join("<br>")}</div>` : ""}${c1}${c2}${up}`;
}
// 100% 쌓은 막대 + 칸 안 숫자 (현대차 '한국 화장품 수출액 국가별 비중' 모양) · o = {t, why, q, cols, rows, col, light(밝은 칸 번호 → 글자 어둡게), kid}
function shareBars(o) {
  const W = 320, top = 6, bot = 158, x0 = 6, N = o.q.length, bw = (W - 2 * x0) / N;
  let g = "";
  o.q.forEach((q, i) => {
    const r = o.rows[i], tot = r.reduce((a, v) => a + (v || 0), 0) || 1, x = x0 + bw * i + bw * 0.16;
    let acc = 0;
    r.forEach((v, j) => {
      if (!v) return;
      const h = (v / tot) * (bot - top), y = bot - (acc / tot) * (bot - top) - h;
      g += `<rect x="${x}" y="${y}" width="${bw * 0.68}" height="${h}" fill="${o.col[j]}" stroke="var(--surface)" stroke-width=".6"><title>${esc(`${q} ${o.cols[j]} ${v}%`)}</title></rect>`;
      if (v >= 3) g += `<text x="${x + bw * 0.34}" y="${y + h / 2 + 3.5}" text-anchor="middle" style="font-size:10px;fill:${o.light.includes(j) ? "#1b2a4a" : "#fff"}">${v}</text>`;
      acc += v;
    });
    g += `<text x="${x0 + bw * i + bw / 2}" y="${bot + 14}" text-anchor="middle" class="qx">${esc(q)}</text>`;
  });
  return `<div class="qp"><div class="qt"><b>${esc(o.t)} <span class="src">%</span></b></div>${o.why ? `<div class="src">${esc(o.why)}</div>` : ""}
    <svg viewBox="0 0 ${W} 178" role="img" aria-label="${esc(o.t)}">${g}</svg><div class="src" style="padding:0 4px 4px">${o.cols.map((c, j) => `<span style="color:${o.col[j]}">■</span> ${esc(c)}`).join(" · ")}</div>
    ${o.kid ? `<div class="kidbox" style="margin:4px;font-size:13px">🐣 ${esc(o.kid)}</div>` : ""}</div>`;
}
// 💄 화장품 수출 한눈에 (사용자 11/14 현대차증권 그림 3장 "수출입 탭 화장품에 넣고 트래킹") — 자동 = 관세청 월별 · 손 = exports.yaml cos_hd_latest
function cosHeroHTML() {
  const C = EXP?.cosmetics, H = EXP?.cos_hd_latest, M = C?.["전체"];
  if (!M) return "";
  const ms = Object.keys(M).sort(), last = ms.at(-1), yy = +last.slice(0, 4), mm = +last.slice(5), ago = (x) => ymAdd(x, -12);
  const yo = (s, x) => (s?.[x] != null && s?.[ago(x)] ? (s[x] / s[ago(x)] - 1) * 100 : null);
  const ytdM = Array.from({ length: mm }, (_, i) => `${yy}-${String(i + 1).padStart(2, "0")}`);
  const ytd = (s) => (ytdM.every((x) => s?.[x] != null && s?.[ago(x)] != null) ? (ytdM.reduce((a, x) => a + s[x], 0) / ytdM.reduce((a, x) => a + s[ago(x)], 0) - 1) * 100 : null);
  const hY = H?.ytd?.ym === last ? H.ytd : null, all = ytd(M);
  const barYoy = (s, nm, t) => { const lab = ms.filter((x) => x >= "2020-01"), lx = Object.keys(s).filter((x) => s[x] != null).sort().at(-1);  // 예시 = 그 줄에 값이 있는 마지막 달
    return lineChart({ t, why: `막대 = 억$ · 예) ${n(s[lx] / 100, 2)}억$ = ${lx.slice(2, 4)}년 ${+lx.slice(5)}월`, labels: lab, zero: true, tick: (i) => (lab[i].endsWith("-01") ? `${lab[i].slice(2, 4)}.01` : ""),
      fl: (v) => n(v, 2), fr: (v) => `${n(v, 0)}%`, s: [{ n: `${nm} (억$)`, v: lab.map((x) => (s[x] == null ? null : s[x] / 100)), bar: true, col: "#8c8c8c" }, { n: "1년 전보다 %", v: lab.map((x) => yo(s, x)), right: true, col: "#2f5bea" }] }); };
  const c1 = barYoy(M, "전세계", `화장품 총 수출액 및 성장률 추이 (${mm}월 누적 ${sg(all)} yoy)`);
  // 나라 비중: 그림 숫자 + 관세청·유엔 숫자로 중국·미국·일본 다시 계산 (12달 다 있는 해만)
  const S = H?.share, SC = ["#2f5bea", "#8c8c8c", "#9cc3f0", "#c9f3f5", "#555", "#dfe3ef", "#c7d0f0", "#1f3f8f"];
  const chk = S ? Object.keys(S.rows).filter((y) => /^\d{4}$/.test(y)).map((y) => { const xs = Array.from({ length: 12 }, (_, i) => `${y}-${String(i + 1).padStart(2, "0")}`);
    if (!xs.every((x) => M[x] != null)) return null; const tot = xs.reduce((a, x) => a + M[x], 0);
    const our = ["중국", "미국", "일본"].map((c) => (xs.every((x) => C[c]?.[x] != null) ? (xs.reduce((a, x) => a + C[c][x], 0) / tot) * 100 : null));
    return our.includes(null) ? null : { y, our, ok: our.every((v, i) => Math.abs(v - S.rows[y][S.cols.indexOf(["중국", "미국", "일본"][i])]) <= 1) }; }).filter(Boolean) : [];
  const c2 = S ? shareBars({ t: `한국 화장품 수출액 국가별 비중`, why: "현대차증권 그림 숫자 (TRASS) · 숫자 없는 작은 칸은 비움", q: Object.keys(S.rows), cols: S.cols, rows: Object.values(S.rows), col: SC, light: [2, 3, 5, 6],
    kid: (() => { const r = Object.values(S.rows), q = Object.keys(S.rows), f = r[0], l = r.at(-1), i = (c) => S.cols.indexOf(c);
      return `${q[0]}년엔 수출의 절반(${f[i("중국")]}%)이 중국이었는데, ${q.at(-1)}엔 중국 ${l[i("중국")]}% · 미국 ${l[i("미국")]}% · 유럽 ${l[i("유럽")]}% — 유럽이 ${f[i("유럽")]}% → ${l[i("유럽")]}%로 가장 많이 커졌어요.`; })() }) : "";
  const R = hY?.rows, c3 = R ? keyChart({ t: `나라별 화장품 ${yy}년 ${mm}월 누적 수출 증가율`, u: "%", q: Object.keys(R), every: 1, col: ["#2f5bea"], bars: [{ n: "1년 전보다 %", v: Object.values(R) }],
    why: `현대차증권 그림 (TRASS) · 지역 묶음은 현대차 정의${all != null ? ` · 🔎 전세계는 우리 관세청 숫자(HS 3304)로 ${sg(all)} — 그림 ${sg(R["전세계"])}` : ""}` }) : "";
  const U = H?.us_kr, c4 = U ? keyChart({ kind: "line", t: "미국 화장품 수입국 가운데 한국 비중", u: "%", q: U.q, lines: [{ n: "한국", v: U.v }], why: "ITC·현대차증권 · 25년 1위 (2위권 프랑스·캐나다는 그림에 숫자 표시 없음)" }) : "";
  const D = H?.dtc, c5 = D ? keyChart({ t: "K-뷰티 역직구 (해외 직접 판매) 화장품", u: "십억원", q: D.q, col: ["#2f5bea"], bars: [{ n: "역직구", v: D.v }],
    why: "통계청 온라인쇼핑동향·현대차증권", kid: `26년 3분기까지 ${n(D.v.at(-1) / 1000, 2)}조 원 — 벌써 25년 한 해(${n(D.v.at(-2) / 1000, 2)}조 원)보다 많아요.` }) : "";
  const eu = ["영국", "네덜란드", "폴란드"].filter((c) => C[c]).map((c) => { const v = ytd(C[c]), h = hY?.more?.[c];
    return barYoy(C[c], c, `${c}향 화장품 수출액 추이 (${mm}월 누적 ${v != null ? `${sg(v)} yoy` : h != null ? `${sg(h)} yoy · 현대차` : "-"})`); });
  const best = R ? Object.entries(R).filter(([k]) => k !== "전세계").sort((a, b) => b[1] - a[1]) : [];
  const kid = [`${yy}년 1~${mm}월 화장품 수출 ${n(ytdM.reduce((a, x) => a + M[x], 0) / 100, 1)}억$ — 1년 전보다 ${sg(all)} (관세청 HS 3304, 매일 자동)${R ? ` · 현대차 그림 ${sg(R["전세계"])}` : ""}`,
    best.length ? `가장 빨리 느는 곳: ${best.slice(0, 3).map(([k, v]) => `${k} ${sg(v)}`).join(" · ")} / 가장 느린 곳: ${best.at(-1)[0]} ${sg(best.at(-1)[1])}` : "",
    hY?.more ? `유럽 안에서도: ${Object.entries(hY.more).map(([k, v]) => `${k} ${sg(v)}`).join(" · ")} (현대차)` : "", ...(H?.notes || [])].filter(Boolean);
  const ck = chk.length ? `🔎 관세청·유엔 숫자로 중국·미국·일본 비중을 다시 계산: ${chk.map((c) => `${c.y.slice(2)}년 ${c.our.map((v) => n(v, 0)).join("·")}`).join(" / ")} → ${chk.every((c) => c.ok) ? "그림과 1%p 안 ✅" : "⚠ 1%p 넘게 다른 해가 있어요"}` : "";
  return `<div class="card" style="margin-bottom:8px"><div class="chart-title"><b>💄 화장품 수출 한눈에</b> <span class="src">현대차증권 그림 모양 · ${last}까지</span></div>
    <div class="kidbox" style="margin:4px 0;font-size:13px">🐣 ${kid.map(esc).join("<br>")}</div>
    <div class="qgrid">${c1}${c2}${c3}${c4}${c5}${eu.join("")}</div>
    <div class="note src">${ck ? `${esc(ck)}<br>` : ""}🔁 자동: 총 수출액·증가율 (관세청, 매일) · 영국·폴란드·네덜란드 월별 (관세청 나라별 API 승인 전이라 26년 1~8월은 빈칸 — 승인되면 저절로 채워짐) · ✋ 손으로: 나라 비중·지역별 누적 증가율·미국 수입 비중·역직구·세계 점유율 (${esc(H?.src || "")}) — 새 그림을 받으면 바꿔요</div></div>`;
}
// 💾 SK증권 반도체 수출액 잠정치 (사용자 12/1 "월별로 비교 + 분기별로도 비교 — 반도체는 이렇게도 팔로우") ← exp_ten.json sk (collector/exp_ten.py, 1~10일·1~20일·한 달 글 자동)
//   지난달 = 이번 금액 ÷ (1 + 지난달 대비 %) · 3달 전 = ÷ (1 + QoQ %) — SK 그림과 같은 '같은 기간끼리' 막대
const SK_COL = { DRAM: "var(--s1)", "DRAM 모듈": "var(--s2)", NAND: "var(--s3)", MCP: "var(--bad)", SSD: "var(--s4)" };
function skSemiHTML() {
  const L = XT?.sk || [];
  if (!L.length) return "";
  const T = L.at(-1), mo = +T.ym.slice(5), ma = (k) => ((mo - k + 11) % 12) + 1, part = /1~/.test(T.p), it = Object.keys(T.rows), isNew = kDays(T.d) >= -1 && kDays(T.d) <= 7;
  const was = (i, j) => T.rows[i][0] / (1 + T.rows[i][j] / 100), lab = (k) => `${ma(k)}월${part ? ` 1~${T.upto}일` : ""}`;
  const pair = (j, k, t) => keyChart({ t, u: "억$", d: 1, side: true, tbl: true, q: it, col: ["#f39a3c", "#e0251b"], bars: [{ n: lab(k), v: it.map((i) => was(i, j)) }, { n: lab(0), v: it.map((i) => T.rows[i][0]) }] });
  const rows = it.map((i) => { const [v, m, q] = T.rows[i]; return `<tr><td style="text-align:left">${esc(i)}</td><td><b>${n(v, 1)}</b></td><td class="${kcol(m)}">${sg(m, 0)}</td><td class="${kcol(q)}">${sg(q, 0)}</td></tr>`; }).join("");
  const F = L.filter((x) => !/1~/.test(x.p)).slice(-12), fl = F.map((x) => x.ym);
  const hist = lineChart({ t: "달마다 (한 달 잠정치)", why: `억$ · 예) ${F.length ? `${+F.at(-1).ym.slice(5)}월 DRAM ${n(F.at(-1).rows.DRAM?.[0] ?? 0, 1)}억$` : ""}`, labels: fl, zero: true, tick: (i) => `${fl[i].slice(2, 4)}.${+fl[i].slice(5)}`,
    fl: (v) => n(v, 0), s: Object.keys(SK_COL).map((i) => ({ n: i, v: F.map((x) => x.rows[i]?.[0] ?? null), col: SK_COL[i] })) });
  const big = [...it].sort((a, b) => T.rows[b][1] - T.rows[a][1])[0];
  return `<div class="card" style="margin-top:8px"><div class="chart-title" style="margin-top:0"><b>📊 SK증권 반도체 수출액 — ${esc(T.p)}</b> ${isNew ? `<span class="pill red">‼️ 새로 나옴</span>` : ""} <span class="src">${esc(T.d)} · 억$ · 잠정치</span></div>
    <div class="kidbox" style="margin-top:0">🐣 ${esc(T.p)} 메모리 반도체 수출을 <b>지난달</b>·<b>3달 전(한 분기 전)</b>의 ${part ? "같은 기간" : "한 달"}과 견줬어요. 지난달보다 가장 많이 는 건 <b>${esc(big)} ${sg(T.rows[big][1], 0)}</b>예요.</div>
    <div class="tbl-wrap"><table class="compact"><thead><tr><th style="text-align:left">품목</th><th>억$</th><th>지난달보다</th><th>3달 전보다</th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="qgrid">${pair(1, 1, `지난달 vs 이번 — ${lab(1)} → ${lab(0)}`)}${pair(2, 3, `한 분기 전 vs 이번 — ${lab(3)} → ${lab(0)}`)}${hist}</div>
    <div class="note src">출처: <a href="${esc(T.u)}" target="_blank" rel="noopener">SK증권 반도체 한동희·손 건 텔레그램</a> (관세청 잠정치, 매달 11일·21일·1일쯤 자동) · 지난달·3달 전 막대 = 이번 금액과 % 로 거꾸로 계산 (SK 그림과 같은 값) · 한 달 숫자는 다음 달 중순 관세청 확정치로 바뀔 수 있어요 · DRAM 모듈은 모듈째 수출 · HBM 은 MCP 칸 · 위 TRASS-BF 표와 품목 나눔이 달라요 · 매수·매도 추천 아님</div></div>`;
}
function xpItem(k) {
  const K = EXPW_K[k];
  if (!K.s()?.[K.m] && !xTen().some((t) => t[k])) return "";
  const body = xTabs(XP_TABS.map((t) => t[0]), XP_TABS.map(([l, km]) => (km === 1 ? xpTen(k) : xpMonths(k, km, l))), 0, "seg lseg");
  const MT = EXP?.medtour_latest, DN = EXP?.dram_latest;
  const extra = k === "ramen" ? syExpHTML() + expHTML("ramen") + ramenYtdHTML() : k === "cosmetics" ? expHTML("cosmetics")
    : k === "medx" && MT ? `<h3>🏥 외국인 의료관광 소비 <span class="src">${esc(MT.ym)} · 억원 · ${esc(MT.src)}</span></h3><div class="card">${chgChart({ t: `${+MT.ym.slice(5)}월 의료관광 카드 소비`, qh: "지난달보다",
      rows: Object.entries(MT.rows).map(([c, [v, y, m]]) => ({ n: c, now: v, u: "억원", d: 0, yoy: y, qoq: m })) })}${(MT.notes || []).length ? `<ul class="irl">${MT.notes.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}</div>`
    : k === "tech" ? `${skSemiHTML()}${DN ? `<div class="card" style="margin-top:8px"><div class="chart-title"><b>📝 ${esc(DN.p || DN.ym)} 증권사 코멘트</b> <span class="src">${esc(DN.src)}</span></div><ul class="irl">${DN.notes.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""}<div class="note"><a href="#industry" data-kc="exp-tech">💾 반도체·IT 품목 전체 월별 그림 → 산업 탭</a></div>`
    : k === "power" ? `<div class="note"><a href="#industry" data-kc="exp-power">⚡ 전력기기 품목 전체 월별 그림 → 산업 탭</a></div>` : "";
  const nw = expRel(k), isNew = nw && kDays(nw.d) >= -1 && kDays(nw.d) <= 7;
  return `<section data-jump="${esc(K.t)}" data-jname="${esc(K.t)}" id="kc-xp-${k}" style="margin-top:18px"><h2 style="border-bottom:2px solid var(--border);padding-bottom:4px">${K.t} ${isNew ? `<span class="pill red">‼️ ${esc(nw.p || `${+nw.ym.slice(5)}월`)} 새로 나옴</span>` : ""}</h2>
    ${k === "cosmetics" ? cosHeroHTML() : ""}<div class="card">${body}<div class="note src">${esc(K.hs)} · 1개월 = 채널 글 자동 (교보 음식료·화장품 · 다올 의료기기·화장품 · TRASS-BF) · 3개월~전체 = 관세청 월별 확정치 (다음 달 중순)</div></div>${extra}</section>`;
}
// 🏙 내 종목 시군구 수출 (사용자 11/16 "클래시스·파마리서치·실리콘투만 트래킹") ← exp_ten.json sgg (다올 '★ YYYY.M월 수출데이터 확정치' 글, 매달 15일쯤 자동)
const SGG_W = { 클래시스: "강남구 미용 의료기기", 파마리서치: "강릉시 필러", 실리콘투: "성남시+강남구+중구 화장품" };
function sggHTML() {
  const L = XT?.sgg || [];
  if (!L.length) return "";
  const last = L.at(-1), lab = L.map((x) => x.ym), cos = Object.keys(SGG_W), isNew = kDays(last.d) >= -1 && kDays(last.d) <= 7;
  const tbl = chgChart({ t: `${last.ym.slice(2, 4)}년 ${+last.ym.slice(5)}월 확정치`, qh: "지난달보다",
    rows: cos.filter((c) => last.rows[c]).map((c) => ({ n: `${c} (${SGG_W[c]})`, now: last.rows[c][0], u: "백만$", d: 1, yoy: last.rows[c][1], qoq: last.rows[c][2] })) });
  const ch = cos.map((c) => { const r = last.rows[c];
    return lineChart({ t: `${c} — ${SGG_W[c]}`, why: `막대 = 백만$${r ? ` · 예) ${n(r[0], 1)}백만$ = ${last.ym.slice(2, 4)}년 ${+last.ym.slice(5)}월` : ""}`, labels: lab, zero: true, tick: (i) => `${lab[i].slice(2, 4)}.${+lab[i].slice(5)}`,
      fl: (v) => n(v, 1), fr: (v) => `${n(v, 0)}%`, s: [{ n: "수출 (백만$)", v: L.map((x) => x.rows[c]?.[0] ?? null), bar: true, col: "var(--s1)" }, { n: "1년 전보다 %", v: L.map((x) => x.rows[c]?.[1] ?? null), right: true, col: "#e8692f" }] }); });
  return `<section data-jump="🏙 내 종목 시군구" data-jname="🏙 내 종목 시군구 수출" style="margin-top:8px"><h2 style="border-bottom:2px solid var(--border);padding-bottom:4px">🏙 내 종목 시군구 수출 ${isNew ? `<span class="pill red">‼️ ${+last.ym.slice(5)}월 확정치 새로 나옴</span>` : ""}</h2>
    <div class="card">${tbl}<div class="qgrid">${ch.join("")}</div><div class="note src">${esc(last.src)} · <a href="${esc(last.u)}" target="_blank" rel="noopener">원문</a> · 시군구 수출 = 그 지역 회사들 합계라 회사 매출과 딱 맞진 않아요 (증권가가 회사 신호로 보는 칸) · 관세청 시군구 API 승인 전이라 다올 글로 채움</div></div></section>`;
}
// 🇰🇷 전체 수출입 (산업통상부 매달 1일 · exports.yaml kr_all — 사용자 12/1 "시장 예상치도 앞으로 · 나오면 계속 보내줄게") — 달마다 한 줄씩 쌓임
function krAllHTML() {
  const A = EXP?.kr_all, ms = Object.keys(A?.rows || {}).sort().reverse();
  if (!ms.length) return "";
  const mo = +ms[0].slice(5), isNew = kDays(A.d) >= -1 && kDays(A.d) <= 7, v1 = (v) => (v == null ? "-" : n(v, 1));
  const beat = (r) => (r.c == null ? `<span class="src">-</span>` : `<b class="${kcol(r.y - r.c)}">${r.y > r.c ? "예상보다 높음" : r.y < r.c ? "예상보다 낮음" : "예상과 같음"} (${sg(r.y - r.c, 1, "%p")})</b>`);
  const row = (m) => { const r = A.rows[m], s = r.semi || [];
    return `<tr><td style="text-align:left">${m.slice(2, 4)}년 ${+m.slice(5)}월</td><td><b>${v1(r.x)}</b></td><td class="${kcol(r.y)}">${sg(r.y, 1)}</td><td>${r.c == null ? "-" : sg(r.c, 1)}</td><td>${beat(r)}</td><td>${v1(s[0])}${s[2] == null ? "" : ` <span class="src">(${n(s[2], 1)}%)</span>`}</td><td class="${kcol(s[1])}">${sg(s[1], 1)}</td><td class="${kcol(r.ex)}">${sg(r.ex, 0)}</td><td>${v1(r.im)}</td><td>${v1(r.bal)}</td></tr>`; };
  const top = (A.top || []).length ? chgChart({ t: `${mo}월 한눈에 — 품목·지역 (1년 전보다)`, qh: "지난달보다", rows: A.top.map(([nm, v, y]) => ({ n: nm, now: v, u: "억$", d: 1, yoy: y })) }) : "";
  return `<section data-jump="🇰🇷 전체 수출" data-jname="🇰🇷 전체 수출" style="margin-top:8px"><h2 style="border-bottom:2px solid var(--border);padding-bottom:4px">🇰🇷 전체 수출 <span class="src">매달 1일 발표</span> ${isNew ? `<span class="pill red">‼️ ${mo}월 새로 나옴</span>` : ""}</h2>
    <div class="card">${A.kid ? `<div class="kidbox" style="margin-top:0">🐣 ${esc(A.kid)}</div>` : ""}
    <div class="tbl-wrap"><table class="compact"><thead><tr><th style="text-align:left">달</th><th>수출 (억$)</th><th>1년 전보다</th><th>시장 예상</th><th>예상 대비</th><th>반도체 (억$ · 비중)</th><th>반도체 1년 전보다</th><th>반도체 뺀 수출</th><th>수입 (억$)</th><th>무역수지 (억$)</th></tr></thead><tbody>${ms.map(row).join("")}</tbody></table></div>
    ${A.ytd ? `<div class="note">📦 ${esc(A.ytd.p)} 누적: 수출 <b>${n(A.ytd.x)}억 달러</b> · 무역흑자 <b>${n(A.ytd.bal)}억 달러</b></div>` : ""}
    ${top}${(A.notes || []).length ? `<ul class="irl" style="margin-top:6px">${A.notes.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
    <div class="note src">출처: ${esc(A.src)}${A.u ? ` · <a href="${esc(A.u)}" target="_blank" rel="noopener">기사 원문</a>` : ""} · 시장 예상 = 발표 전에 증권가가 미리 내놓은 전망 (예상보다 높으면 '서프라이즈') · 달마다 받은 글로 한 줄씩 쌓아요 (자동 아님) · 매수·매도 추천 아님</div></div></section>`;
}
/* ---------- 🇰🇷 수출입 한눈에 — 연도별·분기별·업종별 (사용자 12/6 좋은생각 블로그 표: "이런 식으로 정리 · 나는 검증 · 원문은 링크로") ← exports.yaml kr_hist (천 달러, 손으로) ---------- */
function krHistHTML() {
  const H = EXP?.kr_hist;
  if (!H?.yr || !H.qt?.x || !H.sec?.rows) return "";
  const B = (v) => v / 1e5, b0 = (v) => n(B(v), 0), M = (v) => n(v / 1e3, 0), yy = (a, b) => (b > 0 ? (a / b - 1) * 100 : null), RED = "var(--bad)";  // B = 억 달러 · M = 백만 달러 (검증 표)
  const qn = (q0, i) => { const k = +q0.slice(0, 4) * 4 + +q0[5] - 1 + i; return `${String(Math.floor(k / 4)).slice(2)}.${(k % 4) + 1}Q`; };
  const qp = (t, sub, svg, leg) => `<div class="qp"><div class="qt"><b>${t}</b></div><div class="src" style="line-height:1.5">${sub}</div>${svg}${leg ? `<div class="src" style="padding:0 4px 4px">${leg}</div>` : ""}</div>`;
  const sw = (c, t) => `<span style="color:${c}">■</span> ${t}`, balC = (V) => (i) => (V[i] < 0 ? RED : F4C.a), balLeg = `${sw(F4C.a, "흑자")} · ${sw(RED, "적자")}`;
  // ① 연도별
  const ys = Object.keys(H.yr).sort(), yN = ys.length - 1, YL = ys.map((y, i) => y.slice(2) + (H.ypart && i === yN ? "*" : "")), YX = ys.map((y) => B(H.yr[y][0])), YB = ys.map((y) => B(H.yr[y][0] - H.yr[y][1]));
  const y1 = ys[yN].slice(2), y0 = ys[yN - 1].slice(2), yt = `${y1}년${H.ypart ? ` ${H.ypart}` : ""}`;
  const p1 = qp(`연도별 수출 <span class="src">(억$)</span>`, `${yt} <b>${n(YX[yN])}억$</b> — ${y0}년 한 해(${n(YX[yN - 1])}억$)보다 <b>${sg(yy(YX[yN], YX[yN - 1]))}</b>`, f4Bars(YL, [{ n: "수출", v: YX, c: F4C.a }]));
  const p2 = qp(`연도별 무역수지 <span class="src">(억$)</span>`, `${yt} 흑자 <b>${n(YB[yN])}억$</b>${YB[yN - 1] > 0 ? ` — ${y0}년(${n(YB[yN - 1])}억$)의 ${n(YB[yN] / YB[yN - 1], 1)}배` : ""} · 적자였던 해: ${ys.filter((_, i) => YB[i] < 0).map((y) => y.slice(2) + "년").join("·") || "없음"}`,
    f4Bars(YL, [{ n: "무역수지", v: YB, c: balC(YB) }]), balLeg);
  // ② 분기별 (덜 찬 마지막 분기는 그림에서 뺌 — 두 달 치라 꺾인 것처럼 보임)
  const QX = H.qt.x, QI = H.qt.im, QA = QX.map((_, i) => qn(H.qt.q0, i)), qN = QX.length - (H.qpart ? 1 : 0), k = qN - 1, QL = QA.slice(0, qN), QB = QL.map((_, i) => B(QX[i] - QI[i]));
  const p3 = qp(`분기별 수출 · 수입 <span class="src">(억$)</span>`, `${QL[k]} 수출 <b>${b0(QX[k])}억$</b> (1년 전보다 ${sg(yy(QX[k], QX[k - 4]))}) · 수입 ${b0(QI[k])}억$ (${sg(yy(QI[k], QI[k - 4]))})`,
    f4Lines(QL, [{ n: "수출", v: QL.map((_, i) => B(QX[i])), c: F4C.a }, { n: "수입", v: QL.map((_, i) => B(QI[i])), c: F4C.b, below: true }]), `${sw(F4C.a, "수출")} · ${sw(F4C.b, "수입")}`);
  const p4 = qp(`분기별 무역수지 <span class="src">(억$)</span>`, `${QL[k]} 흑자 <b>${n(QB[k])}억$</b>${QB[k] >= 1000 ? " — 분기 흑자가 1,000억$ 를 넘음" : ""} · 지난 분기 ${n(QB[k - 1])}억$ · 1년 전 ${n(QB[k - 4])}억$`, f4Bars(QL, [{ n: "무역수지", v: QB, c: balC(QB) }]), balLeg);
  // ③ 업종별 (반도체 = 전체에서 차지하는 몫까지)
  const S = H.sec, SN = Object.keys(S.rows).sort((a, b) => S.rows[b].at(-1) - S.rows[a].at(-1)), SL = S.rows[SN[0]].map((_, i) => qn(S.q0, i)), m = SL.length - 1, off = SL.indexOf(QA[0]), semi = S.rows["반도체"];
  let p5 = "", p6 = "", kidSemi = "";
  if (semi && off >= 0 && SL[m] === QL[k]) {
    const shr = QL.map((_, i) => (semi[i + off] / QX[i]) * 100), ex = yy(QX[k] - semi[m], QX[k - 4] - semi[m - 4]), top = semi[m] >= Math.max(...semi);
    p5 = qp(`반도체 분기 수출 <span class="src">(억$)</span>`, `${SL[m]} <b>${b0(semi[m])}억$</b> (1년 전보다 <b>${sg(yy(semi[m], semi[m - 4]))}</b>)${top ? ` — ${SL[0]} 뒤 가장 큼` : ""}`, f4Bars(SL, [{ n: "반도체", v: semi.map(B), c: F4C.b }]).replace("<svg ", '<svg style="overflow:visible" '));  // 칸이 43개라 마지막 숫자가 오른쪽에서 잘림
    p6 = qp(`전체 수출 가운데 반도체 <span class="src">(%)</span>`, `${QL[k]} <b>${n(shr[k], 1)}%</b> (1년 전 ${n(shr[k - 4], 1)}%) · 반도체를 뺀 수출은 1년 전보다 <b>${sg(ex, 1)}</b>`, f4Lines(QL, [{ n: "반도체 비중", v: shr, c: F4C.b }]));
    kidSemi = ` ${+QL[k][3]}분기엔 판 것의 ${n(shr[k])}%가 반도체였어요 (1년 전엔 ${n(shr[k - 4])}%). 반도체를 빼도 ${sg(ex)} 늘었어요.`;
  }
  const lastY = SL.map((q, i) => (q.startsWith(y0 + ".") ? i : -1)).filter((i) => i >= 0), pc = (v) => `<span class="${kcol(v)}">${sg(v)}</span>`;
  const srow = (nm) => { const v = S.rows[nm];
    return `<tr><td style="text-align:left"><b>${esc(nm)}</b></td><td><b>${n(B(v[m]), 1)}</b></td><td>${pc(yy(v[m], v[m - 4]))}</td><td>${pc(yy(v[m], v[m - 1]))}</td><td>${S.ytd?.[nm] ? n(B(S.ytd[nm]), 0) : "-"}<br><span class="src">${n(B(lastY.reduce((a, i) => a + v[i], 0)), 0)}</span></td><td>${tinySpark(v, `${esc(nm)} ${SL[0]}~${SL[m]} 분기 수출`)}</td></tr>`; };
  // 🔎 검증용 표 — 블로그 표와 같은 숫자 (백만 달러로 줄임), 최신이 위
  const ng = (v) => (v < 0 ? `<span style="color:var(--bad-ink)">${M(v)}</span>` : M(v)), tb = (head, rows) => `<div class="tbl-wrap"><table class="compact"><thead><tr>${head.map((x, i) => `<th${i ? "" : ' style="text-align:left"'}>${x}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
  const r3 = (lab, x, im) => `<tr><td style="text-align:left">${lab}</td><td>${M(x)}</td><td>${M(im)}</td><td>${ng(x - im)}</td></tr>`;
  const vt1 = tb(["연도", "수출", "수입", "무역수지"], [...ys].reverse().map((y) => r3(`${y}${H.ypart && y === ys[yN] ? ` (${H.ypart})` : ""}`, H.yr[y][0], H.yr[y][1])));
  const vt2 = tb(["분기", "수출", "수입", "무역수지"], QA.map((q, i) => r3(`${q}${H.qpart && i === QA.length - 1 ? ` (${H.qpart})` : ""}`, QX[i], QI[i])).reverse());
  const vt3 = tb(["분기", ...SN], SL.map((q, i) => `<tr><td style="text-align:left">${q}</td>${SN.map((nm) => { const v = S.rows[nm]; return `<td>${M(v[i])}${i >= 4 ? `<br>${pc(yy(v[i], v[i - 4]))}` : ""}</td>`; }).join("")}</tr>`).reverse());
  const part = H.qpart ? ` · 분기 그림은 ${QL[k]} 까지 — ${QA.at(-1)} 는 ${H.qpart} 두 달 치만 나와서 뺐어요 (수출 ${b0(QX.at(-1))}억$ · 흑자 ${b0(QX.at(-1) - QI.at(-1))}억$)` : "";
  return `<section data-jump="🇰🇷 연도별·분기별 수출입" data-jname="🇰🇷 연도별·분기별 수출입" style="margin-top:8px"><div class="card"><b>📚 수출입 한눈에 — 연도별 · 분기별 · 업종별</b> <span class="src">${esc(String(H.d).slice(5).replace("-", "/"))} 표 기준</span>
    <div class="kidbox" style="margin-top:6px">🐣 올해 ${esc(H.ypart || "한 해")} 동안 외국에 판 물건이 ${n(YX[yN])}억$ 로, 작년 한 해 전체(${n(YX[yN - 1])}억$)보다 ${sg(yy(YX[yN], YX[yN - 1]))} 많아요. 판 것에서 사 온 것을 뺀 무역흑자는 ${n(YB[yN])}억$ 예요 (작년 ${n(YB[yN - 1])}억$).${kidSemi}</div>
    <div class="qgrid">${p1}${p2}${p3}${p4}${p5}${p6}</div>
    <div class="note src">억$ = 억 달러${H.ypart ? ` · * ${y1}년은 ${esc(H.ypart)}` : ""}${part}</div>
    <div style="margin-top:8px"><b>업종별 수출 — ${SL[m]}</b> <span class="src">큰 순서 · 억$</span></div>
    ${tb(["업종", `${SL[m]}`, "1년 전보다", "지난 분기보다", `${y1}년 ${esc(H.ypart || "")}<br><span class="src">${y0}년 한 해</span>`, `흐름<br><span class="src">${SL[0]}~</span>`], SN.map(srow))}
    ${(H.links || []).length ? `<div class="note" style="margin-top:8px">🔗 <b>원문 자료 (직접 확인)</b>: ${H.links.map(([t, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(t)}</a>`).join(" · ")}</div>` : ""}
    <details style="margin-top:6px"><summary>🔎 검증용 숫자 표 — 받은 표와 같은 숫자 (백만 달러 · 최신이 위)</summary>
      <div class="src" style="margin-top:6px">① 연도별</div>${vt1}<div class="src" style="margin-top:8px">② 분기별</div>${vt2}<div class="src" style="margin-top:8px">③ 업종별 분기 수출 · 아래 줄 = 1년 전보다</div>${vt3}</details>
    ${(H.notes || []).length ? `<ul class="irl" style="margin-top:6px">${H.notes.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
    <div class="note src">출처: ${esc(H.src || "")} · 새 표를 받으면 칸을 덧붙여요 (자동 아님) · 매수·매도 추천 아님</div></div></section>`;
}
async function renderExports() {
  const get = (f) => fetch(`data/${f}.json?t=` + Date.now(), { cache: "no-store" }).then((r) => r.json()).catch(() => ({}));
  if (!EXP || !EXP.ramen) EXP = await get("exports");
  if (!XT) XT = await get("exp_ten");
  if (!TWR) TWR = await get("tw_rev");
  const h = XP_ITEMS.map(xpItem).join("");
  $("#exportsBody").innerHTML = h ? expBanner() + krAllHTML() + krHistHTML() + sggHTML() + `<div id="twRev">${twRevHTML()}</div>` + h : `<div class="empty">수출 데이터를 불러오지 못했어요.</div>`;
  jumpBar("#exportsBody", "#expJump", "🔎 품목 검색 (예: 화장품) → Enter");
  setTimeout(kcGo, 50);
}
/* ---------- 🇹🇼 대만 기업 월매출 판 (사용자 12/6 대만 20종목 표 그림: "해외 기업 팔로우할 때 이렇게 · 월매출 + 26E 매출(원화)·영업이익 + 주가 12·24개월") ← data/tw_rev.json (collector/tw_rev.py) ---------- */
const tinySpark = (A, lab) => { const V = (A || []).filter((v) => v != null); if (V.length < 2) return `<span class="src">-</span>`; const mx = Math.max(...V), mn = Math.min(...V), W = 64, H = 20;  // 작은 선 그림 (오르면 빨강·내리면 파랑)
  return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="vertical-align:middle" role="img" aria-label="${lab}"><polyline fill="none" stroke="${V.at(-1) >= V[0] ? "var(--bad)" : "var(--s1)"}" stroke-width="1.5" points="${V.map((v, i) => `${(1 + (i / (V.length - 1)) * (W - 2)).toFixed(1)},${(H - 2 - ((v - mn) / (mx - mn || 1)) * (H - 4)).toFixed(1)}`).join(" ")}"/></svg>`; };
let TWR = null, TWS = "yoy", TWO = -1;  // 줄 순서: 그림처럼 YoY 큰 순서 · 칸 이름 누르면 바뀜
function twSort(k) { TWO = TWS === k ? -TWO : -1; TWS = k; $("#twRev").innerHTML = twRevHTML(); }
function twRevHTML() {
  const T = TWR, fx = T?.fx;
  if (!T?.rows?.length) return "";
  const cl = (v) => (v > 0 ? "var(--bad)" : v < 0 ? "var(--s1)" : "var(--ink)"), no = `<span class="src">-</span>`;
  const pc = (v, d = 1) => (v == null ? no : `<span style="color:${cl(v)}">${v > 0 ? "+" : ""}${n(v, d)}%</span>`);
  const kw = (v) => { if (v == null || !fx) return no; const w = v * fx, a = Math.abs(w); return a >= 1e12 ? n(w / 1e12, a >= 1e13 ? 0 : 1) + "조" : n(w / 1e8, 0) + "억"; };  // 대만달러 → 원
  const sp = tinySpark;
  const bar = (v) => (v == null ? "" : `<div style="height:4px;background:var(--surface-2);border-radius:2px;margin-top:2px"><div style="height:4px;border-radius:2px;width:${Math.min(Math.abs(v), 200) / 2}%;background:${cl(v)}"></div></div>`);  // 그림의 막대 (±200% 에서 가득)
  const R = [...T.rows].sort((a, b) => ((a[TWS] ?? -Infinity) - (b[TWS] ?? -Infinity)) * TWO), y0 = T.fy ? String(T.fy).slice(2) : "올해", y1 = T.fy ? String(T.fy + 1).slice(2) : "내년";
  const sth = (k, t) => `<span onclick="twSort('${k}')" style="cursor:pointer${TWS === k ? ";color:var(--ink);text-decoration:underline" : ""}">${t}${TWS === k ? (TWO < 0 ? " ▼" : " ▲") : ""}</span>`;
  const mo = +T.ym.slice(5), late = R.filter((r) => r.ym !== T.ym);
  const tr = (r) => `<tr><td style="text-align:left;white-space:normal;min-width:7.5em;line-height:1.3"><b>${esc(r.n)}</b> <span class="src">${esc(r.c)}</span>${r.hi ? ` <span style="font-size:11px;padding:0 5px;border-radius:8px;background:var(--bad);color:#fff;white-space:nowrap">최고</span>` : ""}<br><span class="src">${esc(r.g)}${r.ym !== T.ym ? ` · ${+r.ym.slice(5)}월 숫자` : ""}</span></td>
    <td style="line-height:1.35">${kw(r.rev)}<br><b>${pc(r.yoy)}</b>${bar(r.yoy)}</td><td style="text-align:center">${sp(r.s, "24개월 월매출")}</td>
    <td style="line-height:1.35">${pc(r.mom)}<br>${pc(r.y3)}</td><td>${pc(r.ytd)}</td>
    <td style="line-height:1.35">${kw(r.re?.[0])}<br>${kw(r.re?.[1])}</td><td style="line-height:1.35">${kw(r.ni?.[0])}<br>${kw(r.ni?.[1])}</td><td>${r.opm == null ? no : n(r.opm, 0) + "%"}</td>
    <td style="line-height:1.35">${pc(r.r12, 0)}<br>${pc(r.r24, 0)}</td><td style="text-align:center">${sp(r.px, "24개월 주가")}</td></tr>`;
  return `<div class="card" id="twrev" style="margin-bottom:12px"><div class="chart-title" style="margin-top:0"><b>🇹🇼 대만 기업 월매출 — ${esc(T.ym)} 공시 완료 ${R.length - late.length}종목</b> <span class="src">${late.length ? `아직 ${late.length}종목은 지난달 숫자 · ` : ""}매달 10일까지 지난달 매출 공시 · 원화 환산 (1대만달러 = ${n(fx, 2)}원)</span></div>
    <div class="kidbox">🐣 대만 회사는 <b>매달</b> 지난달 매출을 공시해요. 한국 회사 분기 실적보다 먼저 나와서 반도체·기판·아이폰 쪽 분위기를 미리 볼 수 있어요. <b>YoY</b> = 1년 전 같은 달보다 얼마나 늘었나 · <b>최고</b> = 지금까지 가장 많이 판 달이에요. 줄 순서는 칸 이름을 누르면 바뀌어요 (옆으로 밀면 예상 실적·주가가 더 나와요).</div>
    <div class="tbl-wrap"><table class="compact"><thead><tr><th style="text-align:left">종목 <span class="src">묶음</span></th><th style="line-height:1.35">${sth("rev", `${mo}월 매출`)}<br>${sth("yoy", "YoY")}</th><th style="text-align:center">매출<br>24개월</th><th style="line-height:1.35">${sth("mom", "MoM")}<br>${sth("y3", "3개월 YoY")}</th><th>${sth("ytd", "연초누계<br>YoY")}</th>
      <th style="line-height:1.35">매출 ${y0}E<br>매출 ${y1}E</th><th style="line-height:1.35">순이익 ${y0}E<br>순이익 ${y1}E</th><th>${sth("opm", "영업<br>이익률")}</th><th style="line-height:1.35">${sth("r12", "주가 12개월")}<br>${sth("r24", "24개월")}</th><th style="text-align:center">주가<br>24개월</th></tr></thead><tbody>${R.map(tr).join("")}</tbody></table></div>
    <div class="note src" style="margin-top:6px">⚠ <b>영업이익 예상치</b>는 무료 자료에 없어서 <b>순이익 예상</b> (증권사 평균 예상 EPS × 주식 수)과 <b>영업이익률</b> (최근 12개월 실제)로 대신 보여 줘요 · 예상 매출·순이익 = 야후 (증권사 평균, 없는 회사는 -) · ${y0}E·${y1}E 는 해가 바뀌어 결산이 나오면 저절로 ${y1}E·${T.fy ? String(T.fy + 2).slice(2) : ""}E 로 넘어가요 · 월매출 = 대만 거래소 공시 (FinMind 공개 자료) · MoM = 전달 대비 · 3개월 YoY = 최근 3달 합계의 1년 전 대비 · 주가 = 대만달러 기준 등락률 (${esc(R.find((r) => r.pd)?.pd || "")}) · 금액은 오늘 환율로 바꾼 원화 · ${esc(T.updated_at || "")} · 매수·매도 추천 아님</div></div>`;
}
// 🔔 새 소식 탭 (사용자 11/11 "오늘·어제·그 주에 바뀐 것·올라온 것을 가장 최신이 위로 — 놓치지 않게 · 자동으로 업데이트한 것도 · 보유 → 관심 → 공동")
//   ← data/feed.json (collector/feed.py: 실적·IR·리포트·증권사 요약·공시·수출·추정치 + 사이트 반영 커밋, 7일 · tg.yml·update.yml)
let FEED = null, FEED_NEWS = false;  // FEED_NEWS = 📰 뉴스만 보기 (사용자 12/7 "새 소식 탭에 뉴스 탭")
const FG = { 보유: "💼 보유", 관심: "⭐ 관심", 공동: "🤝 공동자산", 공통: "🌐 시장·업종 소식 (내 종목 하나가 아닌 것)" };
const SITE_K = "🛠 사이트 반영", SITE_KS = new Set([SITE_K, "🤖 자동 정리"]);  // 🤖 = PC 예약 작업 기록 ("리포트 한 장 요약 8개") — 소식이 아니라 작업 기록이라 🛠 칸으로 (사용자 11/27 "시장·공통? 저게 뭐야")
const kstToday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
async function feedGet() {
  if (!FEED) FEED = await fetch("data/feed.json?t=" + Date.now(), { cache: "no-store" }).then((r) => r.json()).catch(() => ({}));
  return FEED;
}
function feedBadge() {  // 탭 이름 옆 = 오늘 새 소식 수 (사이트 반영 빼고)
  const n = (FEED?.items || []).filter((x) => x.d === kstToday() && !SITE_KS.has(x.k) && x.k !== "📰 업종 뉴스").length, a = document.querySelector('#tabbar a[data-view="feed"]');
  if (a) a.innerHTML = `🔔 새 소식${n ? ` <b style="color:var(--bad-ink)">${n}</b>` : ""}`;
  const g = document.querySelector('#tabgrp button[data-g="t"]');  // 다른 묶음에 있어도 새 소식 수가 보이게
  if (g) g.innerHTML = `📰 오늘${n ? ` <b>${n}</b>` : ""}`;
}
// 🏁 시총 순위 줄: 회사 이름 굵게 + 바로 옆에 작은 회색 '시총 ○조' (사용자 11/28 "시총이 얼마인지도 · 내용에 방해 안 되게")
// 종목 이름 옆 시총 (사용자 11/29 "새 소식 탭에 시총 보여 주기") — 내 종목은 대시보드 시총 (한국 조원 · 미국 $B)
// 사용자 12/5 "시총 옆에 현재가도 · 시총 글자가 너무 작다" → 시총 · 현재가를 한 덩어리로, 14px 진한 회색
const capPx = (cap, px) => (cap ? ` <span style="white-space:nowrap;font-size:14px;color:var(--ink-2)">시총 ${cap}${px ? ` · 현재가 <b style="color:var(--ink)">${px}</b>` : ""}</span>` : "");
const feedCap = (code) => { const c = DASH.stocks.find((s) => s.code === code);
  return c && (c.market_cap || c.market_cap_usd) ? capPx(capTxt(c), c.price ? (c.currency === "USD" ? `$${n(c.price, 2)}` : `${n(c.price)}원`) : "") : ""; };  // 달러 옆 원화는 wonDOM 이 자동으로 붙임
let FEED_PX = new Map();  // 시장·업종 줄의 종목 이름 → 오늘 종가 (sector_rank.json rows[].k 의 끝 = 종가) — renderFeed 가 채움
const feedT = (x, noName) => { const a = x.k === "⏰ 6개월 앞 일정" && x.t.match(/^(.*?) — (.*)$/s);  // 일정 날짜 크게 (12/6) · 늦게 넣은 꼬리는 회색
  return a ? `${upDate(a[1])} — ${esc(a[2]).replace(/ (\(늦게 넣은 일정[^)]*\))$/, ' <span class="src">$1</span>')}` : feedT0(x, noName); };
const feedT0 = (x, noName) => (!noName && x.cap && x.nm && x.t.includes(x.nm) ? esc(x.t).replace(esc(x.nm), `<b>${esc(x.nm)}</b>${capPx(srCap(x.cap), FEED_PX.has(x.nm) ? `${n(FEED_PX.get(x.nm))}원` : "")}`) : esc(x.t));
const feedRow = (x, noName) => `<div class="note" style="margin:6px 0;line-height:1.55${x.bad ? ";color:var(--bad-ink)" : ""}"><span class="pill">${esc(x.k)}</span> ${x.name && !noName ? `<a href="${esc(x.go || "#")}"><b>${esc(x.name)}</b></a>${x.cap ? "" : feedCap(x.code)} ` : ""}${feedT(x, noName)}${!x.name && x.go ? ` <a href="${esc(x.go)}">보기</a>` : ""}${x.u ? ` <a href="${esc(x.u)}" target="_blank" rel="noopener">원문</a>` : ""}${x.hm ? ` <span class="src">${esc(x.hm)}</span>` : ""}</div>`
  + ((x.x || []).length ? `<ul class="irl" style="margin:-2px 0 8px">${x.x.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>` : "");
// 사용자 11/13 "상세 화면이 아니라 오늘 있었던 일 그대로 · 실적발표면 내용 모두" → 실적은 🧾 실적 탭 카드 그대로, 리포트는 리포트 탭 줄 그대로 펼쳐서
const feedOpen = (h) => h.replace(/<details class="(fvt|rpd)"/g, '<details open class="$1"');
function feedMore(x, seen) {
  if (x.k === "🧾 실적" && x.code) {
    const c = DASH.stocks.find((s) => s.code === x.code), l = EARNINGS[x.code]?.[0], ez = l?.easy?.length && l.date >= kstDay(6) ? l : null;
    return feedOpen(c?.kq_brief ? earnCardHTML(c, ez, true) : (ez ? earnKid({ date: ez.date, title: `${ez.quarter} 실적발표`, easy: ez.easy }) : "") + irBriefHTML(x.code, x.name, null));
  }
  if (!["📑 리포트", "🌏 증권사 요약"].includes(x.k) || !x.code || seen.has(`${x.code}|${x.d}`)) return "";
  seen.add(`${x.code}|${x.d}`);  // 한경 목록·한 장 요약·텔레그램 리포트는 repMerge 가 한 줄로 합쳐서 그 날 한 번만
  const r = REPS?.stocks?.find((s) => s.code === x.code), L = repMerge(x.code, r).filter((y) => y.d === x.d);
  return L.length ? `<div style="margin:0 0 10px">${L.map((y) => repRow(y, r?.market || mktOf(x.code), x.code)).join("")}</div>` : "";  // 11/27 리포트는 접어 둠 — 방향·근거·포인트·원문은 줄에 바로 보임
}
// 📈 이익 추정치: 올림·내림을 먼저 나눠서 (사용자 11/27 "상향했냐 하향했냐를 제목으로 · 섞여 있으면 헷갈려 · 종목 이름 크게")
function feedEst(ys) {
  if (!ys.length) return "";
  const P = (x) => +(x.t.match(/1주 ([+-]?[\d.]+)%/)?.[1] ?? 0), M = (x) => x.t.match(/1개월 ([+-]?[\d.]+)%/)?.[1], W = (x) => x.t.split(" 추정치")[0];
  // 사용자 12/3 "구체적으로 — 얼마에서 얼마로, 어디에서 내렸는지 · 누르면 원문과 어느 증권사가 어떻게" ← feed.py 가 붙인 v [1주 전, 지금] · cd 바뀐 날 · yrs 해마다 · reps 그 무렵 리포트 (와이즈리포트 표)
  const fv = (x, v) => (v == null ? "-" : x.un === "$" ? `$${n(v, 2)}` : `${n(v)}억 원`), md = (d) => `${+d.slice(5, 7)}/${+d.slice(8)}`, dd = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 864e5);
  const pc = (a, b, p) => (a && b && a > 0 && b > 0 && a !== b ? ` <b class="${b > a ? "up" : "dn"}">(${b > a ? "+" : ""}${n(p ?? (b / a - 1) * 100, 1)}%)</b>` : a === b ? ' <span class="src">(그대로)</span>' : "");
  const fm = (a) => (a || "").replace(/투자증권|금융투자|증권/g, "");  // 'LS증권' ↔ 와이즈리포트 'LS'
  const body = (x) => {
    const y0 = (x.t.match(/^(\d+)년/) || [])[1], cd = x.cd || x.d, kr = x.un !== "$", hk = (REPS?.stocks?.find((s) => s.code === x.code)?.list || []);
    const R = (x.reps || hk.map((r) => ({ d: r.d, firm: r.firm, who: r.who, t: r.t, rating: r.rating, tp: r.tp ? n(r.tp) : "", tp_chg: r.tp_dir ? `목표주가 ${r.tp_dir}` : "" }))).filter((r) => r.firm !== "해당기업" && dd(cd, r.d) <= 45 && dd(r.d, cd) <= 7).slice(0, 6);
    const near = R.some((r) => Math.abs(dd(cd, r.d)) <= 3);
    const rep = (r) => { const h = hk.find((k) => k.d === r.d && fm(k.firm) === fm(r.firm)), g = dd(cd, r.d);
      return `<li${Math.abs(g) <= 3 ? ' style="background:var(--warn-bg);border-radius:6px;padding:2px 4px"' : ""}><b>${md(r.d)} ${esc(r.firm)}</b>${r.who ? ` <span class="src">${esc(r.who)}</span>` : ""} · ${esc(r.rating || "의견 없음")}${r.tp ? ` · 목표가 <b>${esc(r.tp)}원</b>` : ""}${r.tp_chg && r.tp_chg !== "목표주가 없음" ? ` <span class="src">(${esc(r.tp_chg)})</span>` : ""}
        <span class="src">· ${g === 0 ? "바뀐 날 당일" : g > 0 ? `바뀐 날 ${g}일 전` : `바뀐 날 ${-g}일 뒤`}</span><br>“${esc(r.t)}”${r.sum && r.sum !== "▶" ? `<div class="src">${esc(r.sum)}</div>` : ""}${h?.u ? ` <a href="${esc(h.u)}" target="_blank" rel="noopener">📄 원문 PDF</a>` : ""}</li>`; };
    return `<div style="margin:4px 0 2px 2px;font-size:13.5px;line-height:1.6">
      <div>📊 <b>해마다</b> (1주 전 → 지금): ${Object.entries(x.yrs || {}).map(([y, [a, b]]) => `<span style="white-space:nowrap${y === y0 ? ";font-weight:700" : ""}">${y}년 ${fv(x, a)} → ${fv(x, b)}${pc(a, b, y === y0 ? P(x) : null)}</span>`).join(" · ") || "-"}</div>
      <div>🔎 <b>어디 숫자?</b> ${kr ? "와이즈리포트(에프앤가이드) 컨센서스 — 여러 증권사 예상을 평균한 숫자예요. 네이버 증권 '종목분석 → 컨센서스'와 같은 숫자예요." : "야후 파이낸스 컨센서스 — 여러 증권사 EPS 예상의 평균이에요."} <b>어느 증권사가 숫자를 바꿨는지는 공개되지 않아요</b> — 그래서 바뀐 날(${md(cd)}) 무렵 리포트를 같이 보여 드려요.</div>
      ${R.length ? `<div style="margin-top:4px">📑 <b>그 무렵 리포트</b> <span class="src">(바뀐 날 앞 45일 ~ 뒤 7일 · 최신이 위 · 노란 줄 = 바뀐 날 앞뒤 3일)</span></div><ul class="irl" style="margin:2px 0">${R.map(rep).join("")}</ul>` : ""}
      ${kr ? `<div class="src">📄 원문 PDF 는 증권사가 공개한 것만 붙어요 · 이 목록의 출처: <a href="https://navercomp.wisereport.co.kr/v2/company/c1080001.aspx?cmp_cd=${esc(x.code)}" target="_blank" rel="noopener">와이즈리포트 '최근 리포트' 표</a> (제목·요약까지만 공개).</div>` : ""}
      ${near ? "" : `<div class="src">⚠ 바뀐 날 앞뒤 3일 안에 새 리포트가 없어요 — 증권사가 리포트 없이 예상 숫자만 고쳤거나, 오래된 예상이 평균에서 빠질 때도 이렇게 바뀌어요.</div>`}
      <div><a href="${esc(x.go || "#")}">종목 상세 📈 이익 추정치 흐름 그림 →</a></div></div>`;
  };
  const line = (x, up) => (x.v ? `<details class="fvt" style="margin-top:6px"><summary style="cursor:pointer"><a href="${esc(x.go || "#")}"><b style="font-size:17px">${esc(x.name)}</b></a> <b style="font-size:15px;color:var(--${up ? "good" : "bad"}-ink)">${P(x) > 0 ? "+" : ""}${n(P(x), 1)}%</b>${feedCap(x.code)}
      <div style="font-size:14px;margin:2px 0 0 2px">${esc(W(x))} 예상 <b>${fv(x, x.v[0])} → ${fv(x, x.v[1])}</b> <span class="src">· ${x.cd ? `${md(x.cd)} 바뀜` : "1주 새"}${M(x) ? ` · 1개월 ${+M(x) > 0 ? "+" : ""}${n(+M(x), 1)}%` : ""} · ${x.un === "$" ? "야후" : "와이즈리포트"} 컨센서스 · 누르면 그 무렵 리포트</span></div></summary>${body(x)}</details>`
    : `<div style="margin-top:6px"><a href="${esc(x.go || "#")}"><b style="font-size:17px">${esc(x.name)}</b></a> <b style="font-size:15px;color:var(--${up ? "good" : "bad"}-ink)">${P(x) > 0 ? "+" : ""}${n(P(x), 1)}%</b>${feedCap(x.code)} <span class="src">· 1주 · ${esc(W(x))}${M(x) ? ` · 1개월 ${+M(x) > 0 ? "+" : ""}${n(+M(x), 1)}%` : ""}</span></div>`);
  const box = (L, up) => (L.length ? `<div style="flex:1 1 250px;border-radius:10px;padding:8px 12px;background:var(--${up ? "good" : "bad"}-bg)"><b style="font-size:15px;color:var(--${up ? "good" : "bad"}-ink)">${up ? "📈 이익 추정치 올림" : "📉 이익 추정치 내림"} ${L.length}곳</b>
    ${L.map((x) => line(x, up)).join("")}</div>` : "");
  return `<div style="display:flex;flex-wrap:wrap;gap:8px;margin:8px 0">${box(ys.filter((x) => P(x) > 0).sort((a, b) => P(b) - P(a)), true)}${box(ys.filter((x) => P(x) <= 0).sort((a, b) => P(a) - P(b)), false)}</div>`;
}
// 🔎 지난 소식 찾기 (사용자 11/27 "7일 지나면 날아가는 게 아쉽다 — 에이피알을 검색하면 옛날 것까지 타임라인으로") ← data/feed_all.json (feed.py archive, 계속 쌓임)
let FEED_ALL = null;
async function feedFind(q) {
  const box = $("#feedHist"); q = q.trim();
  if (!q) { box.innerHTML = ""; $("#feedBody").hidden = false; return; }
  if (!FEED_ALL) FEED_ALL = await fetch("data/feed_all.json?t=" + Date.now(), { cache: "no-store" }).then((r) => r.json()).catch(() => ({ items: [] }));
  if ($("#feedQ").value.trim() !== q) return;  // 그 사이 글자가 바뀜
  const lq = q.toLowerCase(), all = FEED_ALL.items || [], hit = all.filter((x) => (x.name || "").toLowerCase().includes(lq) || (x.code || "").toLowerCase() === lq), L = hit.length ? hit : all.filter((x) => (x.t || "").toLowerCase().includes(lq));
  const many = new Set(L.map((x) => x.code)).size > 1, mo = (d) => `${d.slice(2, 4)}년 ${+d.slice(5, 7)}월`, show = L.slice(0, 400);
  $("#feedBody").hidden = true;
  box.innerHTML = !L.length ? `<div class="empty">'${esc(q)}' 로 찾은 지난 소식이 없어요 (우리 종목 이름으로 찾아 보세요)</div>`
    : `<div class="card"><div class="chart-title"><b>🔎 ${esc(q)} — 지난 소식 ${L.length}개</b> <span class="src">${esc(L.at(-1).d)} ~ ${esc(L[0].d)} · 최신이 위${L.length > show.length ? ` · 최근 ${show.length}개만` : ""}</span></div>
      ${[...new Set(show.map((x) => mo(x.d)))].map((m) => `<div style="margin-top:10px"><b>${m}</b>${show.filter((x) => mo(x.d) === m).map((x) => `<div class="note" style="margin:4px 0;line-height:1.5${x.bad ? ";color:var(--bad-ink)" : ""}"><span class="src" style="display:inline-block;min-width:38px">${+x.d.slice(5, 7)}/${+x.d.slice(8)}</span> <span class="pill">${esc(x.k)}</span> ${many && x.name ? `<a href="${esc(x.go || "#")}"><b>${esc(x.name)}</b></a> ` : ""}${esc(x.t)}${x.u ? ` <a href="${esc(x.u)}" target="_blank" rel="noopener">원문</a>` : ""}</div>`).join("")}</div>`).join("")}
      <div class="note src">${L[0].code && !many ? `<a href="#stock/${esc(L[0].code)}">종목 상세 →</a> · <a href="#reports/${esc(L[0].code)}">리포트 모두 →</a> · ` : ""}지난 소식은 ${esc((all.at(-1) || {}).d || "")} 부터 쌓였고, 앞으로 계속 쌓여요 (지우지 않음, 400일) · 검색 칸을 지우면 최근 7일로</div></div>`;
}
async function renderFeed() {
  const [F, , , , SRd] = await Promise.all([feedGet(), tgGet().catch(() => null), repGet().catch(() => null), dgGet(), srGet().catch(() => null)]), it = (F.items || []).filter((x) => !FEED_NEWS || x.k.startsWith("📰")), today = kstToday();
  feedBadge();
  const SEC = SRd?.sec || [], mine = new Set(DASH.stocks.map((c) => c.code));
  FEED_PX = new Map(SEC.flatMap((s) => s.rows.filter((r) => r.k).map((r) => [r.name, r.k[4]])));
  // 사용자 12/5 "시장·업종 소식은 노이즈 — 내 종목이 속한 업종 것만 열어 두고 나머지는 닫아 줘" ← 업종 이름은 줄 글 맨 앞 '반도체 소부장: …'
  const mySec = new Set(SEC.filter((s) => s.rows.some((r) => mine.has(r.code))).map((s) => s.n)), secOf = (x) => SEC.find((s) => x.t.startsWith(s.n + ":"))?.n;
  if (!$("#feedQ").dataset.on) {  // 검색 칸은 한 번만 연결
    $("#feedQ").dataset.on = 1; let t = 0;
    $("#feedQ").addEventListener("input", (e) => { clearTimeout(t); t = setTimeout(() => feedFind(e.target.value), 250); });
    $("#feedNames").innerHTML = DASH.stocks.filter((c) => !PREF_COMMON[c.code]).map((c) => `<option value="${esc(c.name)}">`).join("");
  }
  if (!it.length) { $("#feedBody").innerHTML = `<div class="empty">최근 7일 새 소식이 없어요.</div>`; return; }
  const dl = (d) => { const df = Math.round((Date.parse(today) - Date.parse(d)) / 864e5), w = "일월화수목금토"[new Date(`${d}T12:00:00Z`).getUTCDay()];
    return `${df === 0 ? "오늘" : df === 1 ? "어제" : `${df}일 전`} (${+d.slice(5, 7)}/${+d.slice(8)} ${w})`; };
  const isData = (x) => !SITE_KS.has(x.k), seen = new Set(), row = (x) => feedRow(x) + feedMore(x, seen), REPK = ["📑 리포트", "🌏 증권사 요약"];
  const cnt = (xs) => Object.keys(FG).map((g) => [g, xs.filter((x) => x.g === g).length]).filter(([, c]) => c).map(([g, c]) => `${FG[g].split(" (")[0]} ${c}`).join(" · ");
  // 종목마다 이름을 크게 한 번 + 그 종목 줄들 (사용자 11/27 "보유 종목 이름이 너무 작다 · 번잡하다") — 리포트는 '한경 줄 + 요약 줄' 대신 합친 리포트 줄만
  const stock = (ys) => { const x0 = ys[0], reps = ys.filter((x) => REPK.includes(x.k)), more = reps.length ? feedMore(reps[0], seen) : "";
    const rest = ys.filter((x) => !(more && REPK.includes(x.k)));
    return `<div style="margin-top:10px;padding-top:8px;border-top:1px solid var(--border)"><a href="#stock/${esc(x0.code)}"><b style="font-size:18px">${esc(x0.name)}</b></a>${feedCap(x0.code)} <span class="src">· ${[...new Set(ys.map((x) => x.k))].map(esc).join(" · ")}</span>
      ${rest.map((x) => feedRow(x, true) + (REPK.includes(x.k) ? "" : feedMore(x, seen))).join("")}${more}</div>`; };
  const group = (ys) => { const est = ys.filter((x) => x.k === "📈 추정치"), oth = ys.filter((x) => x.k !== "📈 추정치"), codes = [...new Set(oth.filter((x) => x.code && x.name).map((x) => x.code))];
    const loose0 = oth.filter((x) => !(x.code && x.name)), nw = loose0.filter((x) => x.k === "📰 업종 뉴스"), loose = loose0.filter((x) => !nw.includes(x)), far = loose.filter((x) => secOf(x) && !mySec.has(secOf(x)));
    return feedEst(est) + codes.map((c) => stock(oth.filter((x) => x.code === c))).join("") + loose.filter((x) => !far.includes(x)).map(row).join("")
      + (nw.length ? `<details class="fvt" style="margin-top:6px"${FEED_NEWS ? " open" : ""}><summary class="src" style="cursor:pointer;font-size:14px">▸ 📰 그 외 업종 뉴스 ${nw.length}개 <span class="src">(내 종목 이름은 없지만 내 종목 업종 말이 든 기사 · 같은 기사는 하나로) — 눌러서 보기</span></summary>${nw.map(row).join("")}</details>` : "")
      + (far.length ? `<details class="fvt" style="margin-top:6px"><summary class="src" style="cursor:pointer;font-size:14px">▸ 내 종목이 없는 업종 소식 ${far.length}개 <span class="src">(${[...new Set(far.map(secOf))].map(esc).join(" · ")}) — 눌러서 보기</span></summary>${far.map(row).join("")}</details>` : ""); };
  // 맨 위 = 오늘 (사용자 11/13 "당일 올라온 게 제일 위") — 예전 '💼 보유 최근 2일' 칸은 어제 것이 오늘보다 위에 와서 지움
  const head = `<div class="seg" style="margin-bottom:8px"><button class="${FEED_NEWS ? "" : "on"}" onclick="FEED_NEWS=false;renderFeed()">🔔 전체</button><button class="${FEED_NEWS ? "on" : ""}" onclick="FEED_NEWS=true;renderFeed()">📰 뉴스만</button></div>${FEED_NEWS ? `<div class="note src" style="margin-bottom:8px">📰 텔레그램 증권사 데일리 뉴스 채널 8곳 + 구글 뉴스(두 곳 넘게 쓴 기사) · 같은 기사는 하나로 · 💼 보유 → ⭐ 관심 → 🤝 공동 → 그 외 업종(접힘) · 🧠 = 원문을 Claude 가 읽고 요약 · 📅 = 기사 속 앞으로의 일정 · 10분마다 (PC 켜져 있을 때)</div>` : ""}<div class="kidbox" style="margin-bottom:10px${FEED_NEWS ? ";display:none" : ""}">🐣 최근 7일 바뀐 것 ${it.filter(isData).length}개 (${cnt(it.filter(isData))}) · 오늘 것이 맨 위 · 같은 날 안에서는 보유 → 관심 → 공동 → 시장·업종 순서<br>
    ⏱ <b>증권사 리포트는 뒤따라와요.</b> 보통 주가가 먼저 움직이고, 목표가는 그 뒤에 바뀌면서 이유가 붙어요. 그래서 '올렸다·내렸다'보다 <b>📐 근거(무엇 × 몇 배)가 새로운지</b>, 다른 사람들도 따라올 만한 논리인지를 봐요. 줄마다 '리포트 전 1개월 주가'를 같이 적어 뒀어요.
    <details style="margin-top:6px"><summary><b>ⓘ 이 탭 소식은 어디서 가져오나요</b></summary><ul class="irl">
      <li><b>🧾 실적</b> — 금융감독원 전자공시(DART) 잠정 실적 공시 + 회사 IR 자료·컨콜을 읽고 정리한 것</li>
      <li><b>📑 리포트</b> — 한경 컨센서스(consensus.hankyung.com)의 리포트 목록과 원문 PDF</li>
      <li><b>🌏 증권사 요약</b> — 텔레그램 리포트 채널: 에픽 AI(ked_epic_ai)·DOC_POOL(요약 + 원문 PDF)·해외 증권사 요약(bumgore·에테르). 근거·어조·리스크는 그 글이나 PDF 앞 8쪽을 Claude가 읽고 요약 — 근거 옆 (원문 ○쪽) = 원문 PDF 어디에 있는지 · 못 찾은 근거는 비워 둬요</li>
      <li><b>📈 이익 추정치</b> — 한국은 와이즈리포트 영업이익 컨센서스, 미국은 야후 EPS 컨센서스 (1주 전과 ±3% 넘게 달라진 것만)</li>
      <li><b>📰 뉴스</b> — 텔레그램 증권사 데일리 뉴스 채널 8곳(다올·한투·SK·신한·한화·대신·유안타) + 구글 뉴스 중 두 곳 넘게 쓴 기사 · 제목에 내 종목 이름이 있으면 그 종목, 없으면 업종 말이 있을 때만 그 외 업종 · 🧠 원문 요약·📅 일정은 PC 의 Claude 가 원문을 읽고 씀 (못 읽으면 채널 요약 줄)</li>
      <li><b>📢 중요 공시</b> — DART 공시 목록</li>
      <li><b>📦 수출</b> — 관세청 수출입 통계 + 1~10일·20일 잠정치는 교보·다올·TRASS 텔레그램 글</li>
      <li><b>🏁 시총 순위</b> — 네이버 증권 업종별 시가총액 (평일 하루 두 번)</li>
      <li><b>⏰ 6개월 앞 일정</b> — 앞으로 일정의 6개월 전 날에 7일 동안 (날짜가 넓으면 그 기간 첫날 기준) · 자세한 건 신호 탭 맨 위</li>
      <li><b>📊 주간 추정치</b> — 텔레그램 maddingStock '주간 EPS 컨센서스 리비전' 글(월요일 아침)에서 올해 영업이익 예상이 30% 넘게 바뀐 회사·적자 전환만 고름</li>
      <li><b>🏦 5% 큰손</b> — 내 종목의 DART '주식등의 대량보유상황보고' (5% 넘게 가진 투자자의 지분 변화) · <b>🏦 운용사 5%</b> — maddingStock 월요일 '자산운용사 동향' 글 (자세한 건 신호 탭)</li>
      <li><b>📌 사건·🗓 일정</b> — 손으로 적어 둔 메모 (받은 글·공시)</li>
      <li><b>⏱ 리포트 전 1개월 주가</b> — 우리 주가 자료(한국 네이버·미국 야후 종가)로 계산</li>
      <li><b>🛠 사이트 반영</b> — 이 사이트를 고친 기록</li>
    </ul><div class="src">증권사 요약 글은 채널이 다시 쓴 글이라 원문보다 정보가 적고 숫자가 틀릴 때가 있어요. 중요한 숫자는 원문 PDF로 확인해요.</div></details></div>`;
  const day = (d, i) => {
    const xs = it.filter((x) => x.d === d), data = xs.filter(isData), site = xs.filter((x) => !isData(x));
    // 사용자 12/5 "보유랑 관심 사이에 간격 — 헷갈려" → 두 번째 묶음부터 굵은 구분선 + 넓은 간격
    const grp = Object.keys(FG).filter((g) => data.some((x) => x.g === g)).map((g, k) => { const ys = data.filter((x) => x.g === g);
      return `<div style="${k ? "margin-top:28px;padding-top:16px;border-top:3px solid var(--border)" : "margin-top:12px"}"><b style="font-size:18px">${FG[g]}</b> <span class="src">${ys.length}개</span>${group(ys)}</div>`; }).join("");
    return `<details class="fvt"${i < 2 ? " open" : ""}><summary class="chart-title" style="margin-top:12px"><b>${dl(d)}</b> <span class="src">${data.length}개${data.length ? ` (${cnt(data)})` : ""}${site.length ? ` · 🛠 반영 ${site.length}` : ""}</span></summary>
      <div class="card">${grp || '<div class="note">데이터 변화 없음</div>'}${site.length ? `<details class="fvt"><summary class="chart-title">🛠 사이트에 반영한 것 ${site.length}개 <span class="src">전달받은 글 반영 · 화면·계산 고침 · 자동 정리 기록 (Claude)</span></summary>${site.map((x) => feedRow(x)).join("")}</details>` : ""}</div></details>`;
  };
  $("#feedBody").innerHTML = head + [...new Set(it.map((x) => x.d))].map(day).join("")
    + `<div class="note src" style="margin-top:10px">자동 갱신 ${esc(F.updated_at || "")} (하루 여러 번) · 🧾 실적 = 잠정실적 숫자·IR 요약·컨콜 정리 · 📑 리포트 = 한경 목표가 · 🌏 증권사 요약 = 리포트 탭 한 장 요약 · 📢 공시 = 중요 공시 · 📦 수출 = 채널 1~10일 잠정·관세청 확정 · 📈 추정치 = 1주 3% 넘게 바뀐 이익 추정 · 🤖 자동 정리 = PC 예약 작업이 스스로 정리 · 매수·매도 추천 아님</div>`;
}
/* ---------- 🌐 전체 탭 (사용자 11/20 "보유·관심·공동 모든 종목을 표로 — 무엇이 가장 저평가되고 성장률이 높은지 + 신호 탭·변화 중 가장 중요한 것만 매일")
   새 계산은 없고 이미 있는 부품을 모든 종목으로: 비교표(renderCmp allKR·allUS) · 📍 종목 지도 · 🔔 새 소식 · 📈 추정치 · 📐 차트 모양 · 📊 추세판 새 숫자 · ⏱ 리드타임 · 🚀 이익 가속 ---------- */
function allSumHTML(all) {  // 맨 위 🐣 — 표 숫자로 4줄
  const S = all.filter((c) => !/우$/.test(c.name)), P = (v) => pct(v, 0, true);  // 우선주는 보통주와 같아서 뺌
  const g1 = (c) => (mktOf(c.code) === "KR" ? c.tbl?.op_g?.[1] : null) ?? c.tbl?.eps_g?.[1] ?? null;  // 내년 이익 증가율: 한국 영업이익 · 미국 EPS (26E→27E)
  const nm = (c) => `${GTAG[grp(c)] || ""}<a href="#stock/${esc(c.code)}">${esc(c.name)}</a>`;
  const top = (xs, f, k = 3) => xs.slice(0, k).map((c) => `${nm(c)} <span class="src">${f(c)}</span>`).join(" · ") || "없음";
  const cheap = S.filter((c) => c.gap != null && c.gap < 0).sort((a, b) => a.gap - b.gap), both = cheap.filter((c) => g1(c) >= 20);
  const peg = S.filter((c) => c.tbl?.peg > 0 && !c.cyclical).sort((a, b) => a.tbl.peg - b.tbl.peg), fast = S.filter((c) => g1(c) != null && g1(c) < 500).sort((a, b) => g1(b) - g1(a));
  return `<div class="kidbox" style="margin-bottom:10px">🐣 <b>한눈에</b> <span class="src">전 종목 ${S.length}곳 (우선주 뺌) · 우리 적정주가·증권사 예상 기준 · 참고용</span><ul class="irl" style="margin:4px 0 0">
    <li>🎯 적정가보다 싸면서 내년 이익도 +20% 넘게 크는 곳 <b>${both.length}곳</b>: ${top(both, (c) => `적정가 ${P(c.gap * 100)} · 이익 ${P(g1(c))}`, 8)}</li>
    <li>🏷 적정가보다 가장 아래: ${top(cheap, (c) => P(c.gap * 100))}</li>
    <li>📐 PEG 가장 낮은 곳 (1 아래 = 성장에 비해 쌈 · 반도체처럼 이익이 크게 출렁이는 업종은 뺌): ${top(peg, (c) => n(c.tbl.peg, 2))}</li>
    <li>🚀 내년 이익 증가율 높은 곳 (한국 영업이익 · 미국 EPS): ${top(fast, (c) => P(g1(c)))}</li></ul></div>`;
}
function allNewsHTML(F) {  // 오늘·어제 새 소식 — 같은 날은 보유 → 관심 → 공동 → 공통, 날마다 12개까지
  const GO = { 보유: 0, 관심: 1, 공동: 2, 공통: 3 }, it = (F?.items || []).filter((x) => !SITE_KS.has(x.k) && x.k !== "📰 업종 뉴스" && x.d >= kstDay(1));
  const day = (d, lab) => { const xs = it.filter((x) => x.d === d).sort((a, b) => (GO[a.g] ?? 4) - (GO[b.g] ?? 4));
    return xs.length ? `<div class="chart-title" style="margin-top:6px"><b>${lab}</b> <span class="src">${xs.length}개${xs.length > 12 ? " 중 12개" : ""}</span></div>${xs.slice(0, 12).map(feedRow).join("")}` : ""; };
  return it.length ? `<h3>🔔 오늘·어제 바뀐 것 <span class="src">실적·목표가·공시·추정치·수출 · 다 보기 = <a href="#feed">🔔 새 소식 탭</a></span></h3><div class="card" style="margin-bottom:14px">${day(kstToday(), "오늘")}${day(kstDay(1), "어제")}</div>` : "";
}
async function renderAllTab() {  // (renderAll 은 처음 화면 전체를 그리는 다른 함수 — 이름 겹치지 않게)
  const all = DASH.stocks || [], by = (m) => all.filter((c) => mktOf(c.code) === m);
  $("#allSum").innerHTML = allSumHTML(all);
  renderCmp(CMP_T.allKR);
  renderCmp(CMP_T.allUS);
  $("#allMap").innerHTML = dotMapHTML(by("KR"), "전체", "KR") + dotMapHTML(by("US"), "전체", "US");
  const [F, tr] = await Promise.all([feedGet().catch(() => ({})), trendBoardHTML(true).catch(() => "")]);
  if (location.hash !== "#all") return;  // 기다리는 사이 다른 탭으로 갔으면 그리지 않음
  feedBadge();
  const W = (KEYC?.leadtime?.weeks || []).map((w) => w.d).sort().at(-1), lead = W && (Date.parse(kstToday()) - Date.parse(W)) / 864e5 <= 7 ? leadHTML(null, true) : "";  // 리드타임은 이번 주 표가 새로 왔을 때만
  $("#allKey").innerHTML = `<h2 style="margin-top:18px">📌 오늘의 핵심 <span class="src">모든 종목에서 바뀐 것·신호만 · 매일 자동 · 매수·매도 추천 아님</span></h2>`
    + allNewsHTML(F) + estAlertHTML(all) + patAlertHTML(all) + tr + lead + accelHTML(all).replace('<details class="card" open', '<details class="card"');
  accSecFill();
}
// 12MF 밴드 (key eps = PER · bps = PBR): 선 = 배수 × 그 시점의 12개월 선행 EPS·BPS, 오른쪽은 추정치로 그린 앞으로의 선
const P12K = (key) => (key === "bps" ? { k: "PBR", v: "BPS", id: "b12", dg: 2 } : { k: "PER", v: "EPS", id: "p12", dg: 1 });
function per12mfHTML(d, px = "", tag = "button", key = "eps") {
  const K = P12K(key);  // 적정가 방법과 관계없이 자료가 있으면 (사용자 11/6: 12MF PBR 밴드를 모든 종목에)
  const s = per12mfSeries(d, "5", key);
  if (!s) return "";
  return `<h3>📈 12MF ${K.k} 밴드 <span class="src">앞으로 ${esc(s.end.slice(0, 7))}까지 · 지금 ${n(s.now, K.dg)}배</span></h3><div class="card">
    ${segTabs(`${px}${K.id}-seg`, P12_PERIODS, "5", tag)}
    <div id="${px}${K.id}-legend"></div><div class="chart-box tall"><canvas id="${px}${K.id}"></canvas></div><div class="note" id="${px}${K.id}-note"></div>${estWarnHTML(d, "fwd", K.v)}
    <div class="note src">선 = 배수 × 그 시점의 12개월 선행 ${K.v} (올해·내년 ${K.v} 를 남은 달 수만큼 섞음) · 주가가 끝난 오른쪽은 추정치 ${K.v} 로 그린 앞으로의 선 · 배수 = 그 기간 ${K.k} 하위 5%~상위 5% 를 딱 떨어지는 간격으로.
    ${key === "eps" ? "적정가 계산과 같은 기준이에요. 'PER 밴드 차트'는 네이버 방식(그해 EPS 를 12월 말에 두고 이음)이라 PER 숫자가 달라요" : "📡 신호 탭 표의 12MF PBR 과 같은 기준이에요. 'PBR 밴드 차트'는 네이버 방식이라 숫자가 달라요"}</div></div>`;
}
function wirePer12mf(d, px = "", key = "eps") {
  drawPer12mf(d, px, "5", key);
  segWire(`#${px}${P12K(key).id}-seg`, (p) => drawPer12mf(d, px, p, key));
}
function drawPer12mf(d, px = "", yrs = "5", key = "eps") {
  const K = P12K(key), cv = document.getElementById(`${px}${K.id}`), s = cv && per12mfSeries(d, yrs, key);
  if (!s) return;
  const C = themeColors(), usd = d.currency === "USD";
  const ds = [{ label: "주가", data: s.pts.map((p) => p[1]), borderColor: C.s1, borderWidth: 3.5 },
    ...s.ms.map((m, i) => ({ label: `${n(m, K.dg)}배`, data: s.pts.map((p) => p[2] * m), borderColor: BAND_COL[i % BAND_COL.length], borderWidth: 2.4 }))];
  makeChart(cv, s.pts.map((p) => p[0]), ds, { fmt: (v) => (usd ? "$" + n(v, 2) : n(v) + "원"), yfmt: (v) => (usd ? "$" + n(v) : v >= 10000 ? n(v / 10000, 0) + "만" : n(v)) });
  document.getElementById(`${px}${K.id}-legend`).innerHTML = legend(ds.map((x) => [x.label, x.borderColor, false]));
  const pe = s.pts.filter((p) => p[1] != null).map((p) => p[1] / p[2]).sort((a, b) => a - b), pos = (pe.filter((x) => x < s.now).length / pe.length) * 100;
  const nt = document.getElementById(`${px}${K.id}-note`);
  if (nt) nt.innerHTML = `지금 12MF ${K.k} <b>${n(s.now, K.dg)}배</b> · 이 기간 ${n(pe[0], K.dg)}~${n(pe.at(-1), K.dg)}배 · 가운데 ${n(pe[pe.length >> 1], K.dg)}배 · 아래에서 <b>${n(pos, 0)}%</b> 자리 (${esc(s.pts[0][0].slice(0, 7))}~)`;
}
// 👀 PER·PBR 한눈에 (사용자 11/19 그림 'P/E vs Forward P/E' — "두 선 간격이 한눈에, 12MF 밴드 위에 먼저") · key eps = PER · bps = PBR
//   지난 실적 선 = 주가 ÷ 지난 12개월 EPS: 결산 EPS 를 결산일에 두고 그 사이를 이음 + 마지막 결산 뒤는 발표된 분기 4개 합 (야후 분기 순이익 × 결산 EPS ÷ 그해 순이익
//     → 우선주·자사주가 있어도 맞음), 마지막 분기 뒤는 그대로 · PBR 은 결산 BPS + 지금 BPS (네이버 최근 분기)
//   12MF 선 = per12mfSeries (바로 아래 12MF 밴드의 '지금'과 같은 값)
function ttmAnchors(d, key) {
  const end = (r) => Date.parse(r.fy_end || `${r.year}-12-31`), now = Date.parse(d.price_date || 0);
  const H = (d.history || []).filter((r) => !r.estimate && r[key] != null && (key === "eps" || r[key] > 0)).sort((a, b) => end(a) - end(b));
  const A = H.map((r) => [end(r), r[key]]).filter(([t]) => t <= now);
  if (!A.length) return A;
  const last = A.at(-1)[0];
  if (key === "bps") { if (d.now?.bps > 0 && now > last) A.push([now, d.now.bps]); return A; }
  const Q = d.qtrs || {}, qk = Object.keys(Q).sort(), niY = (r) => Object.entries(d.qtrs_y || {}).find(([e]) => Math.abs(Date.parse(e) - end(r)) < 20 * DAY)?.[1]?.ni;
  const yr = [...H].reverse().find((r) => r.eps / niY(r) > 0);  // 주당으로 바꾸는 비율 = 가장 최근 결산 (적자여도 EPS·순이익 부호가 같으면 됨 — 합병으로 주식 수가 바뀐 SK이노베이션)
  if (yr) for (let i = 3; i < qk.length; i++) {
    const t = Date.parse(qk[i]), four = qk.slice(i - 3, i + 1);
    if (t > last + 20 * DAY && t - Date.parse(four[0]) < 290 * DAY && four.every((e) => Q[e].ni != null)) A.push([t, four.reduce((s, e) => s + Q[e].ni, 0) * (yr.eps / niY(yr))]);
  }
  if (A.at(-1)[0] === last && d.now?.eps && now > last) A.push([now, d.now.eps]);  // 분기 자료가 없으면 (증권사 등) 네이버·야후의 지난 12개월 EPS
  return A;
}
function gapSeries(d, yrs = "5", key = "eps") {
  const f = per12mfSeries(d, yrs, key), A = ttmAnchors(d, key);
  if (!f || A.length < 2) return null;
  const at = (t) => { if (t >= A.at(-1)[0]) return A.at(-1)[1]; for (let i = 1; i < A.length; i++) if (t >= A[i - 1][0] && t <= A[i][0]) return A[i - 1][1] + ((A[i][1] - A[i - 1][1]) * (t - A[i - 1][0])) / (A[i][0] - A[i - 1][0]); return null; };
  const P = f.pts.filter((p) => p[1] != null).map(([ds, p, e]) => { const b = at(Date.parse(ds)); return [ds, b > 0 ? p / b : null, p / e]; }), L = P.at(-1);
  // 그림에서 비우는 PER 상한: 보통 100배 · 지금 두 선 중 하나라도 그보다 높으면(테슬라·팔란티어·ARM·두산에너빌리티) 지금 값이 보이게 올림 (300배까지, 12/2 지난 실적 선도)
  const cap = key === "eps" ? Math.max(DASH.settings.band.per_cap || 100, Math.min(300, 1.2 * Math.max(L[1] || 0, L[2]))) : 1e9, ok = (v) => (v != null && v <= cap ? v : null);
  const pts = P.map(([ds, a, b]) => [ds, ok(a), ok(b)]);
  if (!pts.some((p) => p[1] != null || p[2] != null)) return null;  // 둘 다 다 비면 빈 그림 대신 칸을 뺌 (네비우스: 12MF 이익이 거의 0)
  const g = pts.filter((p) => p[1] != null && p[2] != null).map((p) => (p[1] / p[2] - 1) * 100).sort((a, b) => a - b);
  return { pts, tr: L[1], fw: L[2], cap, gmed: g.length >= 20 ? g[g.length >> 1] : null, asof: new Date(A.at(-1)[0]).toISOString().slice(0, 10) };  // tr·fw = 자르기 전 지금 값 (tr null = 지난 12개월 적자)
}
const GAP_T = (key) => (key === "eps" ? "TTM · 지난 12개월" : "TTM · 지금 순자산");  // 사용자 12/5 PER·PBR 기준 이름 꼭
function gapHTML(d, px = "", tag = "button", key = "eps") {
  const K = P12K(key);
  if (!gapSeries(d, "5", key)) return "";
  return `<h3>👀 ${K.k} 한눈에 <span class="src">${K.k} (${GAP_T(key)}) vs 12MF ${K.k} (앞으로 12개월) · 두 선의 간격</span></h3><div class="card">
    ${segTabs(`${px}${K.id}g-seg`, P12_PERIODS, "5", tag)}
    <div id="${px}${K.id}g-legend"></div><div class="chart-box tall"><canvas id="${px}${K.id}g"></canvas></div><div class="note" id="${px}${K.id}g-note"></div>
    <div class="kidbox" style="font-size:13px">🐣 초록 = ${key === "eps" ? "지난 12개월 실적" : "지금 순자산"}으로 본 ${K.k}, 빨강 = 앞으로 12개월 예상으로 본 ${K.k} 예요. 빨강이 초록보다 많이 아래면 '${key === "eps" ? "이익" : "순자산"}이 많이 늘 것'으로 본다는 뜻이고, 빨강이 위로 올라가면 '줄 것'으로 본다는 뜻이에요.</div>
    <details class="fvt" style="margin-top:6px"><summary class="src">ⓘ 어떻게 그렸나 · 주의할 점 (눌러서 보기)</summary><div class="note src">초록 = 주가 ÷ ${key === "eps" ? "지난 12개월 EPS (결산 실적을 결산일에 두고 그 사이를 이음 · 마지막 결산 뒤는 발표된 분기 4개 합 · 마지막 분기 뒤는 그대로)" : "지난 결산 BPS (결산 BPS 를 결산일에 두고 이음 · 끝은 네이버 최근 분기 BPS)"} · 빨강 = 바로 아래 12MF ${K.k} 밴드와 같은 값 (올해·내년 추정치를 남은 기간만큼 섞음) ·
    ⚠ 지난 구간의 빨강은 그때 증권사 예상이 아니라 나중에 나온 실제 실적으로 계산해서, 블룸버그·Koyfin 그림과 과거 모양이 달라요 (지금 값은 지금 예상)${key === "eps" ? " · 적자이거나 PER 이 아주 높은(보통 100배 넘는) 구간은 비워 둠 · 초록 선의 지금 값은 가장 최근 분기까지 넣어서 네이버 PER 보다 한 분기 빠를 수 있어요" : ""}</div></details></div>`;
}
function drawGap(d, px = "", yrs = "5", key = "eps") {
  const K = P12K(key), cv = document.getElementById(`${px}${K.id}g`), s = cv && gapSeries(d, yrs, key);
  if (!s) return;
  const f = (v) => (v == null ? "-" : n(v, K.dg) + "배");
  const ds = [{ label: `${K.k} (${GAP_T(key)}) ${f(s.tr)}`, data: s.pts.map((p) => p[1]), borderColor: BAND_COL[1], borderWidth: 2.6 },
    { label: `12MF ${K.k} ${f(s.fw)}`, data: s.pts.map((p) => p[2]), borderColor: BAND_COL[3], borderWidth: 2.6 }];
  makeChart(cv, s.pts.map((p) => p[0]), ds, { fmt: f, yfmt: (v) => n(v, key === "bps" ? 1 : 0) + "배" });
  document.getElementById(`${px}${K.id}g-legend`).innerHTML = legend(ds.map((x) => [x.label, x.borderColor, false]));
  const gp = s.tr ? (s.tr / s.fw - 1) * 100 : null, g = (v) => `<b>${pct(v, 0, true)}</b>`;
  const mean = gp == null ? "" : key === "eps" ? `앞으로 12개월 이익이 지난 12개월보다 ${g(gp)} ${gp >= 0 ? "늘" : "줄"} 것으로 본다는 뜻` : `1년 뒤 예상 순자산이 지금보다 ${g(gp)} ${gp >= 0 ? "많다고" : "적다고"} 본다는 뜻`;
  document.getElementById(`${px}${K.id}g-note`).innerHTML = (gp == null ? `지금 12MF ${K.k} <b>${f(s.fw)}</b> · 지난 12개월은 적자라 ${K.k} 이 없어요 (초록 선 끊김) = 앞으로 12개월은 흑자로 본다는 뜻`
    : `지금 ${K.k} (${GAP_T(key)}) <b>${f(s.tr)}</b> → 12MF ${K.k} <b>${f(s.fw)}</b> · 12MF 가 <b>${pct(Math.abs((s.fw / s.tr - 1) * 100), 0)} ${s.fw < s.tr ? "낮아요" : "높아요"}</b> = ${mean}`
      + `${s.gmed == null ? "" : ` · 이 기간 보통(가운데) ${pct(s.gmed, 0, true)}`}${s.tr > s.cap ? ` · 지난 12개월 PER 이 ${n(s.cap, 0)}배를 넘어 그림에서는 비움` : ""}`)
    + `<br><span class="src">${key === "eps" ? "지난 실적" : "순자산"} = ${esc(s.asof)} 까지 반영 · ${esc(s.pts[0][0].slice(0, 7))}~ · 주간</span>`;
}
function wireGap(d, px = "", key = "eps") {
  drawGap(d, px, "5", key);
  segWire(`#${px}${P12K(key).id}g-seg`, (p) => drawGap(d, px, p, key));
}
// 🗒 증권사 메모 (config/notes.yaml) — pbr·per 배수를 적은 메모는 우리 28E BPS·EPS × 그 배수도 계산
function notesHTML(list, c, y2) {
  if (!list?.length) return "";
  const usd = c.currency === "USD", fmtP = (v) => (usd ? "$" + n(v, 0) : n(v));
  const calc = ["pbr", "per"].map((k) => {
    const ms = [...new Set(list.flatMap((x) => x[k] || []))].sort((a, b) => a - b), base = y2?.parts?.find((p) => p.kind === k.toUpperCase())?.base_val;
    return ms.length && base ? `<div class="note src">우리 ${esc(y2.label)} ${k === "pbr" ? "BPS" : "EPS"} ${fmtP(base)} 기준: ${ms.map((m) => `${k.toUpperCase()} ${m}배 ${fmtP(base * m)} (${pct((base * m / c.price - 1) * 100, 0, true)})`).join(" · ")}</div>` : "";
  }).join("");
  return `${list.map((x) => `<div class="note">🗒 <b>${esc(x.src)}</b> <span class="src">${esc(x.date || "")}</span> ${esc(x.text)}</div>`).join("")}${calc}`;
}
// 👥 누가 어느 가격에 샀나: KRX 투자자별 순매수 거래대금(억원) × 그날 종가, 최근 1년
const FLOW_G = [["외국인", "--s1"], ["기관", "--s3"], ["개인", "--s4"]];
function flowHTML(d) {
  const f = d.flow;
  if (!f || !(f.zones || []).length) return "";
  const sg = (v) => (v == null ? "N/A" : (v > 0 ? "+" : "") + kqFmt(v)), pw = (v) => (v >= 1e5 ? n(v / 1e4, 0) + "만" : n(v));
  const mx = Math.max(1, ...f.zones.flatMap((z) => FLOW_G.map(([g]) => Math.abs(z[g] || 0))));
  const tile = ([g, col]) => {
    const x = f.groups[g] || {}, z = f.zones[x.top];
    return `<div class="tile"><div class="tl" style="color:var(${col})"><b>${g}</b> 1년 순매수</div><div class="tv" style="font-size:20px">${sg(x.sum)}</div>
      <div class="src">최근 20거래일 ${sg(x.m1)}<br>순매수한 날 평균 ${x.avg_buy ? pw(x.avg_buy) + "원" : "N/A"}<br>가장 많이 산 가격대 ${z ? `<b>${pw(z.lo)}~${pw(z.hi)}원</b>` : "없음 (내내 순매도)"}</div></div>`;
  };
  const rows = f.zones.slice().reverse().map((z) => {
    const now = d.price >= z.lo && d.price <= z.hi;
    return `<tr${now ? ' class="now"' : ""}><td>${pw(z.lo)}~${pw(z.hi)}${now ? " <b>◀ 지금</b>" : ""}<br><span class="src">${z.days}일</span></td>${FLOW_G.map(([g, col]) => {
      const v = z[g] || 0, w = (Math.abs(v) / mx) * 50;
      return `<td><div class="fz"><i style="${v >= 0 ? "left" : "right"}:50%;width:${w}%;background:var(${col});opacity:${v >= 0 ? 1 : 0.4}"></i></div><span class="src">${z.days ? sg(v) : ""}</span></td>`;
    }).join("")}</tr>`;
  }).join("");
  return `<h3>👥 누가 어느 가격에 샀나 <span class="src">${esc(f.from)} ~ ${esc(f.to)} · 순매수 = 산 돈 − 판 돈</span></h3><div class="card">
    <div class="tiles t3">${FLOW_G.map(tile).join("")}</div>
    <table class="flow"><thead><tr><th>가격대 (그날 종가)</th>${FLOW_G.map(([g, col]) => `<th style="color:var(${col})">${g}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table>
    <div class="note src">막대가 가운데 선 오른쪽이면 그 가격대에서 순매수, 왼쪽(흐린 색)이면 순매도예요. 외국인·기관·개인·기타법인을 모두 더하면 0이에요 (누가 사면 누군가는 팔아요).
      '평균'은 순매수한 날의 종가를 주식 수로 평균한 값이라 실제 체결가와는 조금 달라요. 출처: ${esc(f.src)}</div>
  </div>`;
}
// 📋 날짜별 투자자 매매 (사용자 11/25 "키움 0796 화면처럼, 1년치까지") — flows.py day (KRX, 백만원, 최신이 위) + 종가·대비·거래량 = data/ohlc
const FD_LAB = { 기관합계: "기관계", 연기금: "연기금 등", 사모: "사모펀드" };
function flowDayHTML(d) {
  const D = d.flow?.day;
  if (!D?.rows?.length) return "";
  const O = OHLC[d.code]?.d || {}, ix = {};
  (O.t || []).forEach((t, i) => (ix[t] = i));
  const cls = (v) => (v > 0 ? "kp" : v < 0 ? "km" : "");
  const sg = (v) => `<td class="${cls(v)}">${v > 0 ? "+" : ""}${n(v)}</td>`;
  const sum = (k) => D.cols.map((_, j) => D.rows.slice(0, k).reduce((s, r) => s + (r[j + 1] || 0), 0));
  const cum = [[5, "1주"], [20, "1개월"], [60, "3개월"], [D.rows.length, "1년"]].map(([k, lab]) => `<tr class="grp"><td>누적 ${lab}</td><td></td><td></td><td></td>${sum(k).map(sg).join("")}</tr>`).join("");
  const rows = D.rows.map((r) => {
    const i = ix[r[0]], c = O.c?.[i], p = i > 0 ? O.c[i - 1] : null, ch = c != null && p != null ? c - p : null;
    return `<tr><td>${r[0].replace(/-/g, "/")}</td><td>${c != null ? n(c) : ""}</td><td class="${cls(ch)}">${ch == null ? "" : (ch > 0 ? "▲" : ch < 0 ? "▼" : "") + n(Math.abs(ch))}</td><td>${O.v?.[i] != null ? n(O.v[i]) : ""}</td>${r.slice(1).map(sg).join("")}</tr>`;
  }).join("");
  return `<h3>📋 날짜별 투자자 매매 <span class="src">증권사 '종목별 투자자' 화면처럼 · 최근 1년 · 단위 백만원</span></h3><div class="card">
    <div class="cmp-wrap fd-wrap"><table class="cmp fd"><thead><tr><th>일자</th><th>종가</th><th>대비</th><th>거래량</th>${D.cols.map((c) => `<th>${esc(FD_LAB[c] || c)}</th>`).join("")}</tr></thead><tbody>${cum}${rows}</tbody></table></div>
    <div class="note src">순매수 = 산 돈 − 판 돈 · <span class="kp">빨강 +</span> 순매수, <span class="km">파랑 −</span> 순매도 · 옆으로 밀면 금융투자~기타외국인, 아래로 내리면 1년 전까지 · 기타외국인 = 증권사 화면의 '내외국인' · 국가·지자체는 KRX 가 '연기금 등'에 넣어요 · 장중 줄은 없어요 (장 끝난 뒤 하루치) · 증권사 '통합' 화면은 넥스트레이드(NXT) 거래까지 더해서 숫자가 조금 다를 수 있어요 (여기는 KRX 만).
      출처: ${esc(d.flow.src)} · 종가·거래량 = 네이버 수정주가</div>
  </div>`;
}
async function tourBlock(code) {
  if (!TOUR) { try { TOUR = await (await fetch("data/tourism.json?t=" + Date.now(), { cache: "no-store" })).json() || {}; } catch (_) { TOUR = {}; } }
  if (!(TOUR.codes || []).includes(code) || !TOUR.months) return "";
  const ms = Object.keys(TOUR.months).sort(), last = ms[ms.length - 1], L = TOUR.months[last], P = TOUR.months[ms[ms.length - 2]] || {};
  const mo = +last.slice(5), man = (v) => n(v / 1e4, 0) + "만 명";
  const tile = ([k, lab, sub]) => { const x = L[k] || {}; return `<div class="tile"><div class="tl">${esc(lab)} <span class="src">${esc(sub)}</span></div><div class="tv" style="font-size:20px">${man(x.v)}</div>
    <div class="src">전월 ${pct(x.mom, 1, true)} · 전년 ${pct(x.yoy, 1, true)}<br>2019년 같은 달의 <b>${n(x.vs19, 1)}%</b></div></div>`; };
  const move = (k) => (P[k]?.vs19 ? `${n(P[k].vs19, 1)}% → ${n(L[k].vs19, 1)}%` : `${n(L[k].vs19, 1)}%`);
  return `<h3>✈️ 한국 출입국 관광통계 <span class="src">${last.slice(0, 4)}년 ${mo}월</span></h3><div class="card">
    <div class="tiles">${TOUR_K.map(tile).join("")}</div>
    <div class="chart-title" style="margin-top:12px"><b>${mo}월끼리 비교</b> <span class="src">만 명 · 2018·2019·${+last.slice(0, 4) - 1}년은 원문의 '대비 %'로 거꾸로 계산</span></div>
    <div id="tour-leg1"></div><div class="chart-box"><canvas id="tour-bar"></canvas></div>
    <div class="chart-title" style="margin-top:12px"><b>코로나 전(2019년 같은 달) 대비</b> <span class="src">100% = 2019년 수준 · 매달 쌓여요</span></div>
    <div id="tour-leg2"></div><div class="chart-box"><canvas id="tour-line"></canvas></div>
    <div class="memo" style="margin-top:10px">
      <b>롯데쇼핑과 어떤 관계?</b>
      <br>· 외국인, 특히 중국인 관광객이 늘면 백화점(명동 본점·잠실 등) 외국인 매출에 도움이 돼요. 롯데면세점은 호텔롯데 회사라 롯데쇼핑 실적에는 직접 안 들어가요.
      <br>· 내국인 해외여행(아웃바운드)이 늘면 국내에서 쓸 돈이 해외로 빠져서 백화점·마트에는 부담이 될 수 있어요.
      <br><b>${mo}월</b>: 중국인 입국 2019년 대비 ${move("cn")} (전월 ${pct(L.cn?.mom, 1, true)}, 전년 ${pct(L.cn?.yoy, 1, true)}) · 외국인 전체 ${move("in")} · 내국인 출국 ${move("out")}
    </div>
    <div class="note src">출처: ${TOUR.url ? `<a href="${esc(TOUR.url)}" target="_blank" rel="noopener">${esc(TOUR.source)}</a>` : esc(TOUR.source || "")} · config/tourism.yaml 에 매달 손으로 적음${Object.values(TOUR.months).some((m) => m.out?.est) ? " · 명 수가 원문에 없는 달은 다음 달 값 ÷ (1 + 전월 대비)로 계산" : ""}</div>
  </div>`;
}
function drawTour() {
  if (!document.getElementById("tour-bar")) return;
  const C = themeColors(), ms = Object.keys(TOUR.months).sort(), last = ms[ms.length - 1], L = TOUR.months[last], y = +last.slice(0, 4);
  const yrs = [["2018년", C.muted, (x) => x.v / (x.vs18 / 100)], ["2019년", C.s4, (x) => x.v / (x.vs19 / 100)],
    [`${y - 1}년`, C.s3, (x) => x.v / (1 + x.yoy / 100)], [`${y}년`, C.s1, (x) => x.v]];
  const bars = yrs.map(([label, col, f]) => ({ label, backgroundColor: col, borderColor: col, data: TOUR_K.map(([k]) => (L[k] ? f(L[k]) / 1e4 : null)) }));
  document.getElementById("tour-leg1").innerHTML = legend(yrs.map(([l, c]) => [l, c]));
  makeChart(document.getElementById("tour-bar"), TOUR_K.map((k) => k[1]), bars, { type: "bar", zero: true, fmt: (v) => n(v, 1) + "만 명", yfmt: (v) => n(v, 0) });
  const lines = TOUR_K.map(([k, lab, , s]) => ({ label: lab, borderColor: C[s], backgroundColor: C[s], pointRadius: 3, data: ms.map((m) => TOUR.months[m][k]?.vs19 ?? null) }));
  lines.push({ label: "2019년 수준", data: ms.map(() => 100), borderColor: C.muted, borderDash: [4, 3], borderWidth: 1, pointRadius: 0 });
  document.getElementById("tour-leg2").innerHTML = legend(lines.map((d) => [d.label, d.borderColor, !!d.borderDash]));
  makeChart(document.getElementById("tour-line"), ms, lines, { fmt: (v) => n(v, 1) + "%", yfmt: (v) => v.toFixed(0) + "%" });
}

/* ---------- 증권사 목표주가 트래킹 (config/broker_targets.yaml, 손으로 적음) ---------- */
let BROKER = null;
async function brokerBlock(code, price, cur) {
  if (!BROKER) {
    try { BROKER = await (await fetch("data/broker_targets.json?t=" + Date.now(), { cache: "no-store" })).json(); } catch (_) { BROKER = {}; }
  }
  const snaps = [...(BROKER[code] || [])].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  if (!snaps.length) return "";
  const last = snaps[snaps.length - 1], prev = snaps.length > 1 ? snaps[snaps.length - 2] : null;
  const names = Object.keys(last.targets || {}).sort((a, b) => last.targets[b] - last.targets[a]);
  const vals = names.map((k) => last.targets[k]);
  const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
  const chg = (k) => {
    const p = prev && prev.targets && prev.targets[k];
    return p ? `<br><span class="src">${esc(String(prev.date).slice(5))} ${n(p)} → ${pct((last.targets[k] / p - 1) * 100, 0, true)}</span>` : "";
  };
  const row = (k, v, extra = "") => `<tr><td>${esc(k)}</td><td>${money(v, cur)}${extra}</td><td class="${v >= price ? "cheap" : "dear"}">${pct((v / price - 1) * 100, 0, true)}</td></tr>`;
  return `<h3>🎯 증권사 목표주가 <span class="src">${esc(String(last.date))} · ${esc(last.source || "")}</span></h3><div class="card">
    <div class="kv"><div class="k">평균 (${names.length}곳)</div><div class="v">${money(Math.round(avg), cur)} <span class="${avg >= price ? "verdict green" : "verdict red"}" style="font-size:13px">${pct((avg / price - 1) * 100, 0, true)}</span></div>
      <div class="k">최고 / 최저</div><div class="v">${money(Math.max(...vals), cur)} / ${money(Math.min(...vals), cur)}</div>
      <div class="k">현재가</div><div class="v">${money(price, cur)}${last.price_at ? ` <span class="src">(${esc(String(last.date).slice(5))} 당시 ${n(last.price_at)})</span>` : ""}</div></div>
    <div class="tbl-wrap"><table class="compact"><thead><tr><th>증권사</th><th>목표주가</th><th>현재가 대비</th></tr></thead><tbody>
      ${names.map((k) => row(k, last.targets[k], chg(k))).join("")}
      ${Object.entries(last.others || {}).map(([k, v]) => row(k + " (개인·방송)", v)).join("")}
    </tbody></table></div>
    <div class="note">${snaps.length > 1 ? `${snaps.length}번 기록 중 최근 두 번을 비교해요.` : "날짜별로 config/broker_targets.yaml 에 추가하면 이전 기록과 비교돼요."} 현재가 대비 %는 지금 주가 기준이에요.</div>
  </div>`;
}

/* ---------- 수주 공시 (방산 등) ---------- */
let ORDERS = null;
function eok(v) { return v == null ? "N/A" : v >= 1e12 ? n(v / 1e12, 2) + "조" : n(v / 1e8, 0) + "억"; }
async function ordersBlock(code) {
  if (ORDERS === null) {
    try { ORDERS = await (await fetch("data/orders.json?t=" + encodeURIComponent(DASH.updated_at))).json(); }
    catch (e) { ORDERS = {}; }
  }
  const o = ORDERS[code];
  if (!o) return "";
  const y = String(new Date().getFullYear());
  const live = o.contracts.filter((c) => !c.cancelled && c.amount);
  const regions = {};
  live.filter((c) => (c.contract_date || c.filed) >= String(Number(y) - 2)).forEach((c) => {
    const r = (c.region || "기타").split(/[,(]/)[0].trim();
    regions[r] = (regions[r] || 0) + c.amount;
  });
  const topReg = Object.entries(regions).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const row = (c) => `<tr class="${c.cancelled ? "cancel" : ""}">
      <td>${esc((c.contract_date || c.filed).slice(2))}</td>
      <td style="white-space:normal;min-width:9em">${c.new ? "🆕 " : ""}<a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.name || c.title)}</a>
        ${c.cancelled ? `<span class="pill red">해지 ${esc(c.cancelled)}</span>` : ""}${c.corrected ? `<span class="pill">정정 ${esc(c.last_update)}</span>` : ""}
        <br><span class="src">${esc((c.party || "").slice(0, 40))}${c.region ? " · " + esc(c.region) : ""}${c.start ? " · " + esc(c.start.slice(2)) : ""}${c.end ? " ~ " + esc(c.end.slice(2)) : ""}</span>
        ${c.pay_terms && c.pay_terms !== "-" ? `<br><span class="src">💰 ${esc(c.pay_terms.slice(0, 60))}</span>` : ""}
        <br><span class="src">${esc(c.quarter || "")} 보고 · ${c.corrected ? "정정" : "신규"}</span></td>
      <td>${eok(c.amount)}<br><span class="src">${c.ratio == null ? "" : "매출의 " + n(c.ratio, 1) + "%"}</span></td></tr>`;
  const newOnes = o.contracts.filter((c) => c.new);
  return `<h3>수주 공시 <span class="src">${esc(o.source)}</span></h3><div class="card">
    ${newOnes.length ? `<div class="memo" style="background:var(--good-bg);color:var(--good-ink)">🆕 최근 7일 새 수주 공시 ${newOnes.length}건: ${newOnes.map((c) => esc(c.name || "")).join(", ")}</div>` : ""}
    <div class="tiles">
      <div class="tile"><div class="tl">최근 12개월 수주</div><div class="tv">${eok(o.last12)}</div><div class="src">공시 기준 합계</div></div>
      <div class="tile"><div class="tl">${y}년 수주</div><div class="tv">${eok(o.by_year[y] || 0)}</div><div class="src">계약일 기준</div></div>
    </div>
    ${backlogBlock(o)}
    ${o.memo ? `<div class="memo">📝 ${esc(o.memo)}</div>` : ""}
    <div class="chart-title">연도별 수주 공시 금액 (조원)</div>
    <div class="chart-box"><canvas id="orders-chart"></canvas></div>
    ${topReg.length ? `<div class="chart-title">최근 3년 지역별</div><div class="pills">${topReg.map(([r, v]) => `<span class="pill">${esc(r)} ${eok(v)}</span>`).join("")}</div>` : ""}
    <div class="chart-title">계약 목록 (최근순)</div>
    <div class="tbl-wrap"><table class="compact orders"><thead><tr><th>계약일</th><th>내용 · 상대 · 지역</th><th>금액</th></tr></thead>
    <tbody>${o.contracts.slice(0, 15).map(row).join("")}</tbody></table></div>
    ${o.contracts.length > 15 ? `<details><summary class="note">이전 계약 ${o.contracts.length - 15}건 더 보기</summary><div class="tbl-wrap"><table class="compact orders"><tbody>${o.contracts.slice(15).map(row).join("")}</tbody></table></div></details>` : ""}
    <div class="note src">금액은 공시 당시 원화 환산액, 정정 공시가 나오면 최신 금액으로 바뀌어요. 해지된 계약은 합계에서 빠져요. 계약명을 누르면 DART 원문이 열려요. · ${esc(o.updated_at)}
    ${(o.unreadable || []).length ? `<br>양식이 달라 자동으로 못 읽은 공시 ${o.unreadable.length}건: ${o.unreadable.map((u) => `<a href="${esc(u.url)}" target="_blank" rel="noopener">${esc(u.filed)}</a>`).join(", ")}` : ""}</div>
  </div>`;
}
/* 수주잔고 + 비율 (내 시트의 판단 기준을 함께 보여줌) */
function backlogBlock(o) {
  const b = o.backlog;
  if (!b) return "";
  const jo = (v) => (v == null ? "N/A" : v >= 10000 ? n(v / 10000, 1) + "조" : n(v, 0) + "억");
  const grade = (r) => r == null ? "" : r >= 5 ? "🟢 구조적 성장 국면 (5배 이상)" : r >= 3 ? "🟡 안정적 (3~4배)" : r > 2 ? "보통 (2~3배)" : "🔴 불안정·가시성 낮음 (2배 이하)";
  const segs = Object.entries(b.segments || {}).sort((a, c) => c[1] - a[1]);
  const max = segs.length ? segs[0][1] : 1;
  // 분기별 잔고 막대 (사용자 11/12 지엔씨에너지) + 지난 분기·1년 전 대비
  const h = (b.history || []).filter((x) => x.total != null), L = h.length - 1;
  const pct = (a, c) => (a && c ? `${a >= c ? "+" : ""}${n((a / c - 1) * 100, 0)}%` : null);
  const chg = L > 0 ? [pct(h[L].total, h[L - 1].total) && `지난 분기보다 ${pct(h[L].total, h[L - 1].total)}`, L >= 4 && `1년 전보다 ${pct(h[L].total, h[L - 4].total)}`].filter(Boolean).join(" · ") : "";
  const hist = L > 0 ? `<div class="qgrid">${keyChart({ t: "분기 말 수주잔고", why: `${h[L].as_of} ${jo(h[L].total)} — ${chg}`, q: h.map((x) => x.as_of), bars: [{ n: "수주잔고", v: h.map((x) => x.total) }], u: "억원" })}</div>` : "";
  return `${hist}<div class="chart-title">수주잔고 <span class="src">${esc(b.as_of)} 기준 · ${b.url ? `<a href="${esc(b.url)}" target="_blank" rel="noopener">${esc(b.source)}</a>` : esc(b.source)}</span></div>
    <div class="tiles">
      <div class="tile"><div class="tl">총 수주잔고</div><div class="tv">${jo(b.total)}</div><div class="src">${esc(b.as_of)}</div></div>
      <div class="tile"><div class="tl">잔고 ÷ ${b.sales_last_year} 매출</div><div class="tv">${n(b.backlog_to_sales_last, 2)}배</div><div class="src">${grade(b.backlog_to_sales_last)}</div></div>
      <div class="tile"><div class="tl">잔고 ÷ 올해 예상 매출</div><div class="tv">${n(b.backlog_to_sales_now, 2)}배</div><div class="src">${grade(b.backlog_to_sales_now)}</div></div>
      <div class="tile"><div class="tl">올해 신규수주 ÷ 예상 매출</div><div class="tv">${n(b.book_to_bill, 2)}</div><div class="src">${b.book_to_bill == null ? "" : b.book_to_bill >= 1 ? "🟢 1 이상: 성장" : "1 미만: 정체"} · 공시 합계 ${jo(b.new_orders_this_year)}</div></div>
    </div>
    ${segs.map(([k, v]) => `<div class="note" style="margin:4px 0 0">${esc(k)} <b>${jo(v)}</b>
      <div style="height:8px;border-radius:4px;background:var(--surface-2);margin-top:2px"><div style="height:8px;border-radius:4px;background:var(--s1);width:${(v / max) * 100}%"></div></div></div>`).join("")}
    <div class="note src">판단 기준(내 시트): 잔고÷매출 2배 이하 불안정·가시성 낮음 / 3~4배 안정적 / 5배 이상 구조적 성장 · 신규수주÷매출 1 이상 성장, 1 미만 정체.
    올해 신규수주는 공시(매출 대비 일정 규모 이상) 합계라서 실제 수주보다 작을 수 있어요.${o.backlog.history ? ` 분기별 잔고는 ${h.some((x) => /^DART/.test(x.source || "")) ? "DART 정기보고서 숫자예요 — 새 분기보고서가 나오면 자동으로 한 칸 붙어요" : "IR 자료 숫자를 분기마다 직접 넣어요"}.` : ""}</div>`;
}

function drawOrders(code) {
  const o = ORDERS && ORDERS[code];
  const cv = document.getElementById("orders-chart");
  if (!o || !cv) return;
  const C = themeColors();
  const ys = Object.keys(o.by_year).sort();
  makeChart(cv, ys, [{ label: "수주", data: ys.map((y) => o.by_year[y] / 1e12), backgroundColor: C.s1, borderRadius: 4, borderSkipped: "start", maxBarThickness: 28 }],
    { type: "bar", zero: true, fmt: (v) => n(v, 2) + "조원", yfmt: (v) => n(v, 0), xlen: 4 });
}

/* ---------- 주요 주주(국민연금 등) 지분 변화 ---------- */
let HOLDERS = null;
async function holdersBlock(code) {
  if (HOLDERS === null) {
    try { HOLDERS = await (await fetch("data/holders.json?t=" + encodeURIComponent(DASH.updated_at))).json(); }
    catch (e) { HOLDERS = { companies: {} }; }
  }
  const h = HOLDERS.companies[code];
  if (!h) return "";
  const ins = insiderHTML(h.insider);
  if (!Object.keys(h.series || {}).length) return ins;
  const sgn = (v) => (v > 0 ? "▲" : v < 0 ? "▼" : "") + n(Math.abs(v), 2) + "%p";
  return `${ins}<h3>주요 주주 지분 변화 <span class="src">5% 이상 주주 · 1%p 이상 변동 시 공시</span></h3><div class="card">
    <div class="chart-box tall"><canvas id="holders-chart"></canvas></div><div id="holders-legend"></div>
    <div class="note src">지분 30% 넘는 최대주주는 차트에서 빼고 아래 표에만 보여 줘요.</div>
    <div class="chart-title">최근 지분 변동</div>
    <div class="tbl-wrap"><table class="compact orders"><thead><tr><th>공시일</th><th>주주 · 사유</th><th>변동</th></tr></thead><tbody>
    ${h.changes.slice(0, 12).map((x) => `<tr><td>${esc(x.date.slice(2))}</td>
      <td style="white-space:normal"><a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.name)}</a><br><span class="src">${esc(x.reason)}</span></td>
      <td class="${x.chg_ratio < 0 ? "dear" : "cheap"}">${sgn(x.chg_ratio)}<br><span class="src">보유 ${n(x.ratio, 2)}%</span></td></tr>`).join("")}
    </tbody></table></div>
    <div class="note src">${esc(HOLDERS.source)} · ${esc(HOLDERS.updated_at)} · 국민연금 같은 기관의 5% 지분 변동은 아래 '내부자 거래'(대주주·임원 본인 돈) 통계와는 다른 성격이에요.</div></div>`;
}
function eokS(v) { return !v ? "0" : v >= 1e8 ? `${n(v / 1e8, 1)}억` : `${n(v / 1e4, 0)}만`; }
// 깡토 백테스트 (2016~2026.10, 임원·주요주주 소유보고 약 14만 건 중 장내매수·장내매도만, 거래대금 10억↑, 같은 날 거래대금 비슷한 종목 대비 초과수익)
const KKANGTO = {
  major_sell: "대주주 장내매도 496건: 시장 대비 1개월 −2.7% · 5개월 −11.5% · 1년 −19.7%, 이긴 비율 34% → 28% → 20%. 5개월 뒤 시장보다 나았던 해가 11년 중 0번 → '꽤 무거운 경고'",
  exec_buy: "임원(대주주 아님) 본인 돈 장내매수 7,310건: 5개월 +5.0% · 1년 +13.2%, 5개월 기준 11년 모두 플러스. 대표이사 매수 2,843건도 5개월 +3.0% (11년 중 9년) → 여러 명이 사면 관심종목에 올릴 이유",
  major_buy: "대주주 장내매수 1,229건: 평균 1개월 +0.4% · 5개월 +1.2% · 1년 +3.2%지만 중간값은 −1.2% · −3.8% · −9.2%, 이긴 비율 46% → 41% → '매수 이유는 못 된다'. 코스피가 고점 대비 20%↑ 빠진 하락장에서 산 196건도 1년 +30.8% 올랐지만 시장 대비는 −4.0%(이긴 비율 35%)",
};
function insiderHTML(x) {
  if (!x || !(x.rows || []).length) return "";
  const big = [];
  if (x.major_sell) big.push(`<div class="warnbox" style="margin-top:6px;background:var(--bad-bg);color:var(--bad-ink)">⚠ <b>대주주 장내매도 ${eokS(x.major_sell)}</b><div class="note src">${KKANGTO.major_sell}</div></div>`);
  // 국내는 임원·대표가 팔 때가 뒤 주가에 더 잘 맞음 (사용자 원칙 · 미국은 CEO·임원 매수가 더 의미) — 행이 아직 없는 옛 데이터는 표에서 직접 셈
  const es = (x.rows || []).filter((r) => r.kind === "매도" && r.role !== "대주주"), esN = x.exec_sellers ?? new Set(es.map((r) => r.name)).size;
  const ceoS = x.ceo_sell ?? new Set(es.filter((r) => r.role === "대표이사").map((r) => r.name)).size;
  if (esN) big.unshift(`<div class="warnbox" style="margin-top:6px;background:var(--bad-bg);color:var(--bad-ink);border-color:var(--bad)">🚨 <b>${ceoS ? `대표이사 ${ceoS}명 포함 ` : ""}임원 ${esN}명 장내매도 ${eokS(x.exec_sell ?? es.reduce((a, r) => a + r.amt, 0))}</b> (최근 3개월)
    <div class="note" style="color:var(--bad-ink)">국내 주식은 주요 임원·대표가 팔면 뒤 주가가 안 좋은 경우가 많아요 — 꼭 확인 (미국은 CEO·임원 매수가 더 의미 있는 신호). 아래 빨간 줄이 매도 거래예요.</div></div>`);
  if (x.exec_buyers) big.push(`<div class="warnbox" style="margin-top:6px;background:var(--good-bg);color:var(--good-ink)">👀 <b>임원 ${x.exec_buyers}명 장내매수${x.ceo_buy ? ` (대표이사 ${x.ceo_buy}명 포함)` : ""}</b><div class="note src">${KKANGTO.exec_buy}</div></div>`);
  if (x.major_buy) big.push(`<div class="note">ℹ 대주주 장내매수 ${eokS(x.major_buy)} <span class="src">${KKANGTO.major_buy}</span></div>`);
  const tag = (r) => `<span class="pill ${r.kind === "매도" ? "red" : r.role === "대주주" ? "" : "green"}">${esc(r.role)}</span>`;  // 매도 = 빨강 (누가 팔든)
  return `<h3>👥 내부자 거래 <span class="src">최근 3개월 장내매수·매도 · 임원·주요주주 소유보고 (스톡옵션·상여 제외)</span></h3><div class="card">
    <div class="mini"><div>매수<b class="cheap">${eokS(x.buy)}</b><span class="src">${x.buyers}명</span></div><div>매도<b class="dear">${eokS(x.sell)}</b><span class="src">${x.sellers}명</span></div>
      <div>순매수<b class="${x.buy - x.sell < 0 ? "dear" : "cheap"}">${x.buy - x.sell < 0 ? "−" : ""}${eokS(Math.abs(x.buy - x.sell))}</b></div></div>
    ${big.join("")}
    <div class="tbl-wrap" style="margin-top:8px"><table class="compact orders"><thead><tr><th>변동일</th><th>보고자</th><th>사유</th><th>증감(주)</th><th>단가</th><th>금액</th></tr></thead><tbody>
      ${x.rows.slice(0, 15).map((r) => `<tr${r.kind === "매도" ? ' style="background:var(--bad-bg);font-weight:700"' : ""}><td>${esc((r.date || "").slice(2))}</td><td style="white-space:normal"><a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.name)}</a> ${tag(r)}<br><span class="src">${esc(r.pos || "")}</span></td>
        <td>장내${esc(r.kind)}</td><td class="${r.chg < 0 ? "dear" : "cheap"}">${r.chg > 0 ? "+" : ""}${n(r.chg, 0)}</td><td>${n(r.price, 0)}</td><td>${eokS(r.amt)}</td></tr>`).join("")}
    </tbody></table></div>
    <div class="note src">참고(깡토 블로그 백테스트, 한 사람의 통계): 대주주가 산다는 건 매수 이유가 못 되고, 대주주가 판다는 건 꽤 무거운 경고. 임원이 여러 명 사면 관심종목에 올릴 만함. 그래도 추세(신고가·상대강도)를 먼저 보고, 시장이 나쁘면 비중은 작게. 통계는 과거 결과일 뿐 앞으로를 보장하지 않아요.</div>
  </div>`;
}
function drawHolders(code) {
  const h = HOLDERS && HOLDERS.companies[code];
  const cv = document.getElementById("holders-chart");
  if (!h || !cv) return;
  const C = themeColors();
  const pal = [C.s1, C.s3, C.s4, C.s7];
  const labels = [...new Set(Object.values(h.series).flat().map((x) => x.date))].sort();
  // 최대주주처럼 30% 넘는 주주는 선이 너무 위에 있어 다른 주주 변화가 안 보여서 차트에서는 뺀다(표에는 나옴)
  const lastRatio = (nm) => (h.series[nm].at(-1) || {}).ratio || 0;
  let names = Object.keys(h.series).filter((nm) => lastRatio(nm) < 30);
  if (!names.length) names = Object.keys(h.series);
  names.sort((a, b) => (a.includes("국민연금") ? -1 : b.includes("국민연금") ? 1 : lastRatio(b) - lastRatio(a)));
  let pi = 0;
  const ds = names.slice(0, 5).map((nm) => {
    const rows = h.series[nm];
    const data = labels.map((d) => { const r = rows.filter((x) => x.date <= d).pop(); return r ? r.ratio : null; });
    const nps = nm.includes("국민연금");
    return { label: nm, data, borderColor: nps ? C.s2 : pal[pi++ % pal.length], borderWidth: nps ? 3 : 2, stepped: "before", spanGaps: true };
  });
  makeChart(cv, labels, ds, { fmt: (v) => n(v, 2) + "%", yfmt: (v) => n(v, 0) + "%", xlen: 7 });
  document.getElementById("holders-legend").innerHTML = legend(ds.map((d) => [d.label, d.borderColor, false]));
}

/* ---------- 4. 동종업계 비교 ---------- */
let PEERS = null;
const FLAG = { KR: "🇰🇷", US: "🇺🇸", EU: "🇪🇺", JP: "🇯🇵", TW: "🇹🇼", CN: "🇨🇳", AU: "🇦🇺" };
async function peersBlock(code, noPbr) {
  if (!PEERS) {
    try { PEERS = await (await fetch("data/peers.json?t=" + encodeURIComponent(DASH.updated_at))).json(); }
    catch (e) { return ""; }
  }
  const gs = peerGroupsFor(code);
  const calls = await peerCallsHTML(code);
  // 미국 빅테크는 PBR 비교가 의미 없어서 PBR 열과 ROE-PBR 산점도를 뺀다
  return gs.map((g, gi) => {
    const warns = g.rows.filter((r) => r.warn && !noPbr).map((r) => `${esc(r.name)}: ${esc(r.warn)}`);
    const seg = g.sort === "seg", open = peerMain(g, code);
    const cnt = ["US", "EU"].map((m) => `${FLAG[m]} ${g.rows.filter((r) => r.market === m).length}곳`).join(" · ");
    const body = `${g.why ? `<div class="note src" style="margin-top:0">${esc(g.why)} · ${seg ? "관련 부문 매출 큰 순 (그 부문이 없는 회사는 뒤에 시총 순)" : "시가총액 큰 순"} · ${cnt}</div>` : ""}
      <div class="tbl-wrap"><table class="compact"><thead><tr><th>회사</th>${seg ? "<th>관련 부문<br>연 매출</th>" : ""}<th>시총<br>(조원)</th><th>EPS<br>TTM</th><th>EPS<br>12MF</th><th>PER<br>TTM</th><th>PER<br>12MF</th><th>OPM</th>${noPbr ? "" : "<th>PBR</th>"}<th>ROE</th><th>배당</th></tr></thead><tbody>
      ${g.rows.map((r) => {
        const eps = (v) => (v == null ? "-" : `<span class="${v < 0 ? "dear" : ""}">${n(v, Math.abs(v) >= 100 ? 0 : 2)}</span>`);
        const per = (v, e) => (e != null && e <= 0 ? '<span class="dear">적자</span>' : v == null ? "-" : n(v, 1) + "x");
        const sg = r.seg ? `${r.seg_krw ? `<b>${n(r.seg_krw / 1e12, 1)}조</b>` : "-"}<br><span class="src">${esc(r.seg.n)} ${esc(String(r.seg.fy || ""))}${r.seg.exp != null ? ` · 수출 ${n(r.seg.exp, 0)}%` : ""}</span>` : "-";
        return `<tr${r.code === code ? ' class="me"' : ""}><td>${FLAG[r.market] || ""} ${esc(r.name)}${r.stale ? " ⚠" : ""}<br><span class="src">${esc(r.code)}</span></td>${seg ? `<td>${sg}</td>` : ""}
        <td>${r.cap_krw == null ? "N/A" : n(r.cap_krw / 1e12, 1)}</td><td>${eps(r.eps_ttm)}</td><td>${eps(r.eps_12mf)}</td>
        <td>${per(r.per_ttm, r.eps_ttm)}</td><td><b>${per(r.fwd_per, r.eps_12mf)}</b></td><td>${r.opm == null ? "-" : `<span class="${r.opm < 0 ? "dear" : ""}">${n(r.opm, 1)}%</span>`}</td>
        ${noPbr ? "" : `<td>${times(r.pbr, 2)}</td>`}<td>${pct(r.roe)}</td><td>${pct(r.div, 2)}</td></tr>`;
      }).join("")}
      </tbody></table></div>
      ${noPbr ? `<div class="note">미국 빅테크는 PBR 이 의미가 적어서 PBR 비교는 뺐어요.</div>` : `<div class="chart-title">ROE(가로) vs PBR(세로) <span class="src">오른쪽 아래일수록 'ROE 에 비해 PBR 이 낮음'</span></div>
      <div class="chart-box tall"><canvas id="peer-scatter-${gi}"></canvas></div>
      <div id="peer-legend-${gi}"></div>`}
      <div class="note src">시총은 원화 환산(환율: 달러 ${n(PEERS.fx.USD, 0)} · 유로 ${n(PEERS.fx.EUR, 0)} · 엔 ${n(PEERS.fx.JPY, 2)}원) · 한국: 네이버 증권·와이즈리포트(선행 PER = 12개월 선행), ROE 는 최근 연간 실적 · 해외: 야후 파이낸스(선행 PER = 향후 12개월, ROE = 최근 12개월)${seg ? " · 관련 부문 매출 = 각 회사 연간 보고서의 그 사업부문 숫자를 지금 환율로" : ""} · ${esc(PEERS.updated_at)}
      ${warns.length ? "<br>" + warns.join("<br>") : ""}</div>`;
    return open ? `<h3>동종업계 비교 · ${esc(g.name)}</h3><div class="card">${body}</div>`
      : `<details class="card" style="margin-top:8px"><summary class="chart-title"><b>동종업계 비교 · ${esc(g.name)}</b> <span class="src">눌러서 열기</span></summary>${body}</details>`;
  }).join("") + calls;
}
// 그 종목의 비교 그룹: 주력(main)부터 펼치고 나머지는 접음 (main 이 없는 그룹은 holdings 모두 주력)
const peerMain = (g, code) => !g.main || g.main.includes(code);
function peerGroupsFor(code) {
  const gs = (PEERS?.groups || []).filter((g) => g.holdings.includes(code));
  return [...gs.filter((g) => peerMain(g, code)), ...gs.filter((g) => !peerMain(g, code))];
}
// 🎙 경쟁사 컨퍼런스콜 (config/peer_calls.yaml, 사용자 2026-11-03): 시총 큰 순 · 1조 미만 빼기 · 우리가 요약하는 종목은 그 요약을 그대로
let PCALL = null;
async function peerCallsHTML(code) {
  if (!PCALL) { try { PCALL = await (await fetch("data/peer_calls.json?t=" + Date.now(), { cache: "no-store" })).json() || {}; } catch (_) { PCALL = {}; } }
  const list = PCALL.lists?.[code];
  if (!list?.length) return "";
  const rowOf = {};
  (PEERS?.groups || []).forEach((g) => g.rows.forEach((r) => { rowOf[r.code] = r; }));
  // 최신 발표 순 (사용자 2026-11-03 — 처음엔 시총 순) · 날짜가 같으면 시총 큰 순 · 요약 없는 곳은 맨 뒤
  const when = (x) => x.own?.date || x.e?.date || "";
  const ps = list.map((c) => { const own = (EARNINGS[c] || []).find((q) => !q.past); return { c, r: rowOf[c] || {}, own, e: own ? null : (PCALL.calls?.[c] || [])[0] }; })
    .filter((x) => x.r.cap_krw == null || x.r.cap_krw >= 1e12)
    .sort((a, b) => String(when(b)).localeCompare(String(when(a))) || (b.r.cap_krw ?? -1) - (a.r.cap_krw ?? -1));
  const li = (x) => `<li>${esc(x)}</li>`;
  const TGP = (await tgGet().catch(() => null))?.peers || {};  // 📨 텔레그램 '미국 주식 인사이더' 실적·어닝콜 요약 (collector/tg_reports.py PEER_Q)
  const item = (x) => {
    const { own, e } = x;
    const f = (TGP[x.c] || [])[0], newer = f && f.d > String(e?.date || own?.date || "");
    const feed = f ? `<div class="src">📨 미국 주식 인사이더 요약: <a href="${esc(f.u)}" target="_blank" rel="noopener">${esc(f.t)}</a> ${mdDay(f.d)}${newer ? " — 아래 우리 요약보다 새 글이에요 (다음 예약 작업 때 반영)" : ""}</div>` : "";
    const name = x.r.name || PCALL.names?.[x.c] || x.c, tag = PCALL.tags?.[x.c];
    const meta = [x.r.cap_krw != null ? `시총 ${n(x.r.cap_krw / 1e12, 1)}조` : "", own ? `${own.quarter}${own.date ? " · " + own.date : ""} · 우리 요약` : e ? `${e.quarter}${e.date ? " · " + e.date : ""}` : "아직 없음"].filter(Boolean).join(" · ");
    // 사용자 2026-11-03: 숫자 말고 '지난 콜 대비 달라진 점'(뉴팩트·어조·K뷰티 첫 언급·새 사업·비용)이 먼저 — 숫자는 접어 둠
    const ownDiff = (own?.diff || []).slice(0, 4).map((d) => `${d.t === "bad" ? "⚠" : d.t === "good" ? "🚀" : "🆕"} ${d.k}: ${d.b} → ${d.a}`);
    const diff = own ? ownDiff : e?.diff || [];
    const head = `${FLAG[x.r.market] || ""} <b>${esc(name)}</b>${tag ? ` <span class="qtag muted">${esc(tag)}</span>` : ""} ${e?.tone ? voiceTag(e.tone) : ""} <span class="src">${esc(meta)}</span>`
      + (diff[0] ? `<div class="src" style="font-weight:400;margin:2px 0 0 1.2em">📌 ${esc(diff[0])}</div>` : "");
    const diffBox = diff.length ? `<div class="chart-title" style="margin-top:6px"><b>📌 지난 콜${(own?.diff_from || e?.prev) ? ` ${esc(own?.diff_from || e.prev)}` : ""} 대비 달라진 점</b></div><ul class="irl">${diff.map(li).join("")}</ul>` : "";
    const nums = (vs, short) => (vs || short?.length ? `<details style="margin-top:4px"><summary class="src">🔢 숫자 보기</summary>${vs ? `<div class="note">${esc(vs)}</div>` : ""}<ul class="irl">${(short || []).map(li).join("")}</ul></details>` : "");
    const body = own ? `${diffBox}${(own.voice || []).slice(0, 1).map((v) => `<div class="note">💬 ${voiceTag(v.v)} “${esc(v.q)}”</div>`).join("")}${nums(null, (own.short || []).slice(0, 3))}<div class="note"><a href="#stock/${esc(x.c)}">이 종목 상세에서 전체 요약 보기 →</a></div>`
      : e ? `${e.none ? `<div class="note">ℹ️ ${esc(e.none)}</div>` : ""}${diffBox}${e.quote ? `<div class="note">💬 “${esc(e.quote)}”</div>` : ""}
        ${!diff.length ? `<ul class="irl">${(e.short || []).map(li).join("")}</ul>` : ""}${e.guide ? `<div class="note">🧭 가이던스: ${esc(e.guide)}</div>` : ""}
        ${e.us ? `<div class="kidbox" style="margin-top:6px">👉 우리 종목에는: ${esc(e.us)}</div>` : ""}${diff.length ? nums(e.vs, e.short) : e.vs ? `<div class="note src">${esc(e.vs)}</div>` : ""}
        <div class="src">${esc(e.src || "")}${e.u ? ` · <a href="${esc(e.u)}" target="_blank" rel="noopener">원문 보기</a>` : ""}</div>`
      : `<div class="note src">요약이 아직 없어요.</div>`;
    return `<details class="fvt" onclick="event.stopPropagation()"><summary class="chart-title" style="margin-top:6px">${head}${newer ? ` <span class="qtag">📨 새 실적 요약 ${mdDay(f.d)}</span>` : ""}</summary>${feed}${body}</details>`;
  };
  return `<h3>🎙 경쟁사 컨퍼런스콜</h3><div class="card"><div class="note src">최신 발표 순 · 📌 = 지난 콜 대비 달라진 점 (🆕 새 사실 · 💪 어조·포부 · 🇰🇷 K-뷰티·한국 언급 · 🚀 성장성 · 🧭 새 사업 · ⚠ 비용·위험) · 시총 1조 원 미만은 빼요 · 눌러서 열기</div>${ps.map(item).join("")}</div>`;
}
function drawPeers(code) {
  if (!PEERS) return;
  const C = themeColors();
  peerGroupsFor(code).forEach((g, gi) => {
    const cv = document.getElementById(`peer-scatter-${gi}`);
    if (!cv) return;
    const pts = (f) => g.rows.filter((r) => r.roe != null && r.pbr != null && f(r)).map((r) => ({ x: r.roe, y: r.pbr, name: r.name }));
    const ds = [
      { label: "국내", data: pts((r) => r.market === "KR" && r.code !== code), backgroundColor: C.s1, pointRadius: 6, pointHoverRadius: 8 },
      { label: "해외", data: pts((r) => r.market !== "KR" && r.code !== code), backgroundColor: C.s3, pointRadius: 6, pointHoverRadius: 8 },
      { label: "내 종목", data: pts((r) => r.code === code), backgroundColor: C.s2, pointRadius: 10, pointHoverRadius: 12, borderColor: C.surface, borderWidth: 2 },
    ];
    const ys = ds.flatMap((d) => d.data.map((p) => p.y)).filter((v) => v > 0);
    const logY = ys.length && Math.max(...ys) / Math.min(...ys) > 15; // 차이가 너무 크면 로그 눈금
    if (charts.has(cv.id)) charts.get(cv.id).destroy();
    charts.set(cv.id, new Chart(cv, {
      type: "scatter", data: { datasets: ds },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        plugins: { legend: { display: false },
          tooltip: { backgroundColor: C.surface, titleColor: C.ink, bodyColor: C.ink, borderColor: C.grid, borderWidth: 1,
            callbacks: { label: (c) => ` ${c.raw.name}: ROE ${c.raw.x.toFixed(1)}% · PBR ${c.raw.y.toFixed(2)}배` } } },
        scales: {
          x: { title: { display: true, text: "ROE (%)", color: C.muted }, grid: { color: C.grid }, ticks: { color: C.muted } },
          y: { type: logY ? "logarithmic" : "linear", title: { display: true, text: logY ? "PBR (배, 로그 눈금)" : "PBR (배)", color: C.muted },
            grid: { color: C.grid }, ticks: { color: C.muted, callback: (v) => (logY && ![0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50].includes(v) ? "" : +v.toFixed(2)) } },  // 2.4000000000000004 → 2.4 (사용자 11/5: 소수점 2자리까지)
        },
      },
    }));
    document.getElementById(`peer-legend-${gi}`).innerHTML = `<div class="legend">${ds.map((d) => `<span><i style="display:inline-block;width:10px;height:10px;border-radius:50%;border:0;background:${d.backgroundColor}"></i>${d.label}</span>`).join("")}</div>`;
  });
}

let OPEN_SEQ = 0;
async function openStock(code) {
  const seq = ++OPEN_SEQ;  // 불러오는 사이 다른 종목을 누르면 늦게 끝난 앞 종목이 화면을 덮어쓰지 않게 (사용자 11/12 코스맥스 화면에 실리콘투)
  const sheet = $("#sheet");
  sheet.classList.add("open");
  document.body.style.overflow = "hidden";
  const c = DASH.stocks.find((x) => x.code === code);
  $("#sheetTitle").innerHTML = c ? esc(c.name) + (c.tag ? ` <span class="src" style="font-weight:400">${esc(c.tag)}</span>` : "") : esc(code);
  $("#sheetBody").innerHTML = `<div class="empty">불러오는 중…</div>`;
  sheet.scrollTop = 0;
  try {
    const d = await (await fetch(`data/stocks/${code}.json?v=${encodeURIComponent(DASH.updated_at)}`)).json();
    const peerHtml = await peersBlock(code, d.market === "US");
    const orderHtml = await ordersBlock(code);
    const holderHtml = await holdersBlock(code);
    const usedCar = AUTO_CODES.includes(code) ? manheimBlock() : "";
    const brokerHtml = await brokerBlock(code, d.price, d.currency);
    const tourHtml = await tourBlock(code);
    const kpiHtml = await kpiBlock(code, d);
    const growHtml = await growthBlock(code, d);
    if (!PBR) { try { PBR = await (await fetch(`data/pbr_watch.json?v=${encodeURIComponent(DASH.updated_at)}`)).json(); } catch (_) { /* 📊 시나리오 칸만 빠짐 */ } }
    const topHtml = scenTblHTML(code, c?.price || d.price, d.history) + hxCycleHTML(code, d, c?.price || d.price) + ((await keyLoad()).stock?.[code]?.cards || []).filter((x) => x.top).map((x) => keyCard(x, true)).join("");  // keychart.yaml top: true = 상세 맨 위 (사용자 11/13 테슬라 FSD 유럽 승인) · 📊 시나리오 = pbr_watch.yaml scen (11/14)
    try { OHLC[code] = OHLC[code] || await (await fetch(`data/ohlc/${code}.json?v=${encodeURIComponent(DASH.updated_at)}`)).json(); } catch (_) { OHLC[code] = null; }  // 📉 5년 하락률 그림 (📐 선 읽기와 같은 파일)
    if (!TL) { try { TL = await (await fetch(`data/timeline.json?t=${Date.now()}`, { cache: "no-store" })).json(); } catch (_) { TL = {}; } }  // 🗓 주요 타임라인
    const issueHtml = (await filingsBlock(code)) + (await repBlock(code)) + estHTML(d) + cycHTML(code) + patHTML(d), keyHtml = await keyBlock(code, d);  // 📰 핵심 이슈 칸은 뺌 (사용자 11/5)
    const capexHtml = (await cloudBlock(code)) + (await capexBlock(code));
    const liHtml = (LI_CODES.includes(code) ? (await liGet(), liHTML(code)) : DR_CODES.includes(code) ? (await drGet(), drHTML(code)) : "")  // 🪨 셀 회사는 맨 위에 탄산리튬 · 💾 메모리 회사는 D램 값
      + (c?.industry === "화장품" ? (await amzGet(), amzStockHTML(code)) : "");  // 💄 아마존 Top100 안 우리 브랜드 (에이피알·달바, 11/23)
    await consGet();
    const consG = consFor(code), consHtml = consG ? consHTML(consG, false) : "";  // 📈 그 종목 업종 컨센서스 (닫아 둠)
    try { await gpeGet(); } catch (_) { /* 🌍 글로벌 비교 그림만 빠짐 */ }
    const EXP_CODE = { "003230": ["ramen", "🍜 라면 수출"], "278470": ["cosmetics", "💄 화장품 수출"], "483650": ["cosmetics", "💄 화장품 수출"], "034020": ["power", "⚡ 전력기기 수출 (변압기·GIS·케이블)"],
      ...Object.fromEntries(["005380", "000270", "012330"].map((c) => [c, ["car", "🚗 자동차 수출 (산업부 월별·관세청)"]])),
      ...Object.fromEntries(["005930", "005935", "000660", "009150"].map((c) => [c, ["tech", "💾 반도체·IT 수출 (메모리·HBM·MLCC 등)"]])) }[code];  // 📦 수출 데이터 → 산업 탭 그 칸
    const xp = EXP_CODE && ["ramen", "cosmetics"].includes(EXP_CODE[0]);  // 라면·화장품은 11/11 📦 수출입 탭으로 옮김
    const expLink = EXP_CODE ? `<div class="note"><a href="${xp ? "#exports" : "#industry"}" data-kc="${xp ? "xp" : "exp"}-${EXP_CODE[0]}">📦 ${EXP_CODE[1]} ${xp ? "1~10일 잠정·월별 (1개월~전체) → 수출입 탭에서 보기" : "월별 데이터 (관세청·2020년부터) → 산업 탭에서 보기"}</a></div>` : "";
    if (seq !== OPEN_SEQ) return;
    // 사용자 11/15 "그림 먼저 · 긴 글 줄이기 · 중복 정리": 위 = 신호등·적정주가 → 실적 그림 → 최신 실적 → 하락률·타임라인 → 성장률, 그 아래는 묶음 8개로 접어 두고 눌러서 보기 (맨 위 바로가기 칩)
    const [headHtml, tailHtml = ""] = detailHTML(d).split("<!--profile-->");
    const G = [["hist", "📜 역사 · 이 회사가 걸어온 길", histBlock(code, await keyLoad())],
      ["earn", "📞 실적발표 · 컨콜 · 업종 컨센서스", consHtml + (d.kq && !(EARNINGS[code] || []).length ? "" : earningsHTML(code))],
      ["news", "📢 공시 · 🎯 리포트 · 📈 추정치", issueHtml],
      ["key", "🔑 키팩터 · 키차트", keyHtml],
      ["biz", "🧩 사업부문 · 수출 · 핵심 지표", segcHTML(d) + segBlock(d) + capexHtml + expwHTML(code) + expLink + divHTML(d) + kpiHtml],
      ["val", "💰 밸류에이션 (밴드 · 적정주가 표)", globalPeHTML(d) + bandChartsHTML(d, "", "button", pbrFirstOf(d.card)) + perValHTML(d) + longCagrHTML(d) + tailHtml],
      ["past", "📚 과거 실적 · IR 자료 · 점검표", (d.kq ? "" : (d.longq ? `<div class="card">${longHTML(d)}</div>` : "") + qtrHTML(d)) + profileHTML(code) + precheckHTML(d)],
      ["flow", "👥 수급 · 내부자 · 수주", flowDayHTML(d) + brokerHtml + usedCar + orderHtml + holderHtml + flowHTML(d) + tourHtml],
      ["peer", "🏁 동종업계 · 경쟁사 컨콜", peerHtml]].filter(([, , h]) => h && h.trim());
    const chips = `<div class="seg" style="display:flex;flex-wrap:wrap;margin-top:10px">${G.map(([id, t]) => `<a class="segl" href="#" data-jg="g-${id}" style="font-size:12px;padding:5px 9px;min-height:30px">${esc(t.split(" · ")[0].replace(/ \(.*/, ""))}</a>`).join("")}</div>`;
    const grp = ([id, t, h]) => `<details class="grp" id="g-${id}" style="margin-top:10px"><summary style="cursor:pointer;padding:12px 14px;border-radius:12px;background:var(--surface-2);font-weight:700;font-size:15px">${esc(t)} <span class="src">눌러서 보기</span></summary>${h}</details>`;
    const upBox = upHTML(code);  // ⭐ 앞으로 일정 — 상세 맨 위에도 (사용자 11/25 "구체적인 탭에서도 계속 언급")
    const memHtml = await memHTML(d);  // 🧭 메모리 공부 순서 (삼성전자·SK하이닉스·마이크론만)
    $("#sheetBody").innerHTML = headHtml + (upBox ? `<div class="card" style="margin-top:8px">${upBox}</div>` : "") + chips + fin4HTML(d) + memHtml + topHtml + liHtml + (PREF_COMMON[code] ? `<div class="card">${prefBox({ code })}</div>` : "") + kqHTML(d) + (!d.kq && (IRB[code] || IRB[PREF_COMMON[code]]) ? `<h3>📋 IR 요약 · IR 분석 <span class="src">회사 발표 → 해석 · 숫자·그래프는 바로 위, 심층 요약은 아래</span></h3>${irBriefHTML(code, d.card?.name)}` : "") + ddHTML(code) + tlHTML(code) + growHtml + G.map(grp).join("");
    drawDetailCharts(d);
    prefFill();
    wireBandCharts(d, "");
    drawProfile(code);
    wirePrecheck();
    if (usedCar) wireManheim();
    drawOrders(code);
    drawHolders(code);
    drawPeers(code);
    drawTour();
    if (GOTO) { const g = GOTO; GOTO = null; setTimeout(() => grpJump(g), 300); }  // 위 그림이 다 그려진 뒤 바로 이동 (부드럽게 움직이면 중간에 멈춤)
  } catch (e) {
    console.error("상세", code, e);
    if (seq !== OPEN_SEQ) return;
    $("#sheetBody").innerHTML = `<div class="empty">상세 데이터를 불러오지 못했어요.</div>`;
  }
}
// 접힌 묶음 안 칸으로 갈 때: 감싼 묶음을 먼저 펼치고 이동 (‼️ 수출 꼬리표 · 맨 위 바로가기 칩)
function grpJump(id) {
  const el = document.getElementById(id); if (!el) return;
  for (let p = el; p; p = p.parentElement) if (p.tagName === "DETAILS") p.open = true;
  el.scrollIntoView({ block: "start" });
}
document.addEventListener("click", (e) => { const a = e.target.closest("[data-jg]"); if (a) { e.preventDefault(); grpJump(a.dataset.jg); } });
function closeSheet() {
  $("#sheet").classList.remove("open");
  document.body.style.overflow = "";
}
function route() {
  const m = location.hash.match(/^#stock\/(\w+)/);
  if (m) openStock(m[1]); else { closeSheet(); showView(); }
}

/* ---------- 5. S&P500 PER 밴드 ---------- */
// 크로스체크: 우리 숫자 vs 우산(NNN) 채널 (5% 넘게 다르면 ⚠)
function crossCheck() {
  const w = DASH.market.woosan, el = $("#crossCheck");
  if (!el) return;
  if (!w) { el.innerHTML = `<div class="empty">우산 채널 숫자를 아직 못 받았어요.</div>`; return; }
  const k = DASH.market.kospi_forward || {}, sp = DASH.market.sp500_forward || {};
  const st = (code) => DASH.stocks.find((c) => c.code === code)?.fwd_per;
  const rows = [
    ["KOSPI 12m fwd P/E", k.value, w.kospi_pe, "배"], ["KOSPI 12m fwd P/E 3년 평균", null, w.kospi_pe3, "배"], ["KOSPI 12m fwd P/E 5년 평균", null, w.kospi_pe5, "배"],
    ["KOSPI 12m fwd 순이익(지배)", k.fwd_ni_jo, w.kospi_ni, "조원"], ["코스닥 12m fwd P/E", null, w.kosdaq_pe, "배"],
    ["S&P500 12m fwd P/E", sp.value, w.sp_pe, "배"], ["S&P500 12m fwd P/E 3년 평균", null, w.sp_pe3, "배"],
    ["S&P500 12m fwd P/E 5년 평균", sp.avg5, w.sp_pe5, "배"], ["S&P500 12m fwd EPS", sp.fwd12_eps, w.sp_eps, ""],
    ...[["GOOGL", "GOOG", "알파벳"], ["NVDA", "NVDA", "엔비디아"], ["MSFT", "MSFT", "마이크로소프트"], ["META", "META", "메타"], ["TSLA", "TSLA", "테슬라"], ["AAPL", null, "애플"], ["AMZN", null, "아마존"]]
      .map(([t, code, nm]) => [`${nm} 12m P/E`, code ? st(code) : null, (w.mag7 || {})[t], "배"]),
  ];
  el.innerHTML = `<div class="tbl-wrap"><table class="compact" style="width:100%"><thead><tr><th style="text-align:left">항목</th><th>이 사이트</th><th>우산 채널</th><th>차이</th></tr></thead><tbody>
    ${rows.filter((r) => r[2] != null).map(([lab, a, b, u]) => {
      const d = a != null && b ? (a / b - 1) * 100 : null;
      return `<tr><td>${esc(lab)}</td><td style="text-align:right">${a == null ? '<span class="src">없음</span>' : n(a, 1) + u}</td><td style="text-align:right">${n(b, 1)}${u}</td>
        <td style="text-align:right">${d == null ? "-" : `${Math.abs(d) > 5 ? "⚠ " : "✓ "}${pct(d, 1, true)}`}</td></tr>`;
    }).join("")}</tbody></table></div>
    <div class="note src">우산 채널 ${esc(w.date || "")} 글 기준 (매그7 ${esc(w.mag7_date || "")}) · <a href="${esc(w.url || "https://t.me/WoosanXNNN")}" target="_blank" rel="noopener">원문</a> ·
      이 사이트: 코스피 = 시총 상위 150개 중 컨센서스 있는 종목 합산, S&P500 = FactSet 주간 보고서, 종목 = 12MF EPS(야후·나스닥·Finviz) 기준 · 채널은 Yardeni·LSEG(Datastream) 기준이라 조금 다를 수 있어요 · 5% 넘게 다르면 ⚠</div>`;
}
function spBand() {
  const t = DASH.market.sp500_trailing;
  const f = DASH.market.sp500_forward;
  const el = $("#spBand");
  if (!t || !t.hist) { el.innerHTML = `<div class="empty">N/A — S&P500 PER 데이터를 받지 못했어요.</div>`; return; }
  const tcur = t.hist[t.hist.length - 1];
  el.innerHTML = `<div class="tiles">
      <div class="tile"><div class="tl">선행 12개월 PER</div><div class="tv">${f ? times(f.value) : "N/A"}</div><div class="src">FactSet · ${esc(f?.date || "")}</div></div>
      <div class="tile"><div class="tl">후행 PER (차트 기준)</div><div class="tv">${times(tcur[1])}</div><div class="src">multpl · ${esc(tcur[0])}</div></div>
    </div>
    <h3>후행 PER 밴드</h3>
    ${hBandHTML("sp")}
    <div class="note">차트는 후행 PER(지난 12개월 실적, ${esc(t.source)}) 기준이에요. 선행 PER 과거 이력은 무료 출처가 없어서 FactSet 값을 매번 모으고 있어요.</div>
    <h3>선행 PER 기준값 <span class="src">FactSet</span></h3>
    <div class="kv">
      <div class="k">선행 12개월 PER</div><div class="v">${f ? times(f.value) : "N/A"}</div>
      <div class="k">선행 PER 5년 평균</div><div class="v">${f ? times(f.avg5) : "N/A"}</div>
      <div class="k">선행 PER 10년 평균</div><div class="v">${f ? times(f.avg10) : "N/A"}</div></div>
    ${f && f.eps ? indexEPS(f, "sp") : `<div class="note">연도별 EPS: N/A (FactSet 보고서를 읽지 못했어요)</div>`}`;
  wireHBand("sp", t.hist, "S&P500 PER", "배", 1, 10);
}

/* 지수 연도별 EPS 표 + 'EPS × PER = 지수' 시나리오 */
function indexEPS(f, kind) {
  const ys = Object.keys(f.eps);
  const lvl = f.index;
  const extra = [["5년 평균", f.avg5], ["10년 평균", f.avg10]];
  const mults = [...(DASH.settings.index_scenarios?.sp500_per || [16, 18, 20, 22]).map((m) => [`${m}배`, m]), ...extra.map(([l, m]) => [`선행 ${l} ${m}배`, m])];
  const rows = mults.map(([label, m]) => ({ label, mult: null, cells: Object.fromEntries(ys.map((y) => [y, f.eps[y] ? Math.round(f.eps[y] * m) : null])) }));
  return `<h3>연도별 EPS·PER <span class="src">FactSet · ${esc(f.date)}</span></h3>
    <div class="tbl-wrap"><table><thead><tr><th></th>${ys.map((y) => `<th>${y}</th>`).join("")}</tr></thead><tbody>
      <tr><td>EPS ($)</td>${ys.map((y) => `<td>${f.eps[y] == null ? "N/A" : n(f.eps[y], 1)}</td>`).join("")}</tr>
      <tr><td>이익 증가율</td>${ys.map((y) => `<td>${f.growth?.[y] == null ? "N/A" : pct(f.growth[y], 1, true)}</td>`).join("")}</tr>
      <tr><td>PER (현재 지수 ${n(lvl)})</td>${ys.map((y) => `<td>${f.eps[y] ? times(lvl / f.eps[y]) : "N/A"}</td>`).join("")}</tr>
    </tbody></table></div>
    <div class="note">${esc(f.eps_note || "")}</div>
    <h3>지수 시나리오 (EPS × PER)</h3>${matrixTable(rows, ys, lvl, "PER ↓ · EPS →", "지수")}`;
}

/* 가로선 밴드 차트 (S&P500 PER, 코스피 PBR 등 지수 배수) */
function hBandHTML(id) {
  return `<div class="seg" id="${id}-seg"><button data-y="5">5년</button><button data-y="10" class="on">10년</button><button data-y="0">최대</button></div>
    <div class="chart-box tall"><canvas id="${id}-chart"></canvas></div><div id="${id}-legend"></div><div class="note" id="${id}-stats"></div>`;
}
function wireHBand(id, hist, name, unit, dg, startYears, marks = []) {
  const draw = (years) => {
    const C = themeColors();
    const dates = hist.map((x) => x[0]);
    const h = hist.slice(sliceYears(dates, years));
    const v = h.map((x) => x[1]).sort((a, b) => a - b);
    const q = (p) => v[Math.min(v.length - 1, Math.floor(p * (v.length - 1)))];
    const avg = v.reduce((a, b) => a + b, 0) / v.length;
    const lo = q(DASH.settings.band.low_pct / 100), hi = q(DASH.settings.band.high_pct / 100);
    const cur = h[h.length - 1][1];
    const posv = (v.filter((x) => x < cur).length / v.length) * 100;
    const ds = [
      { label: name, data: h.map((x) => x[1]), borderColor: C.s1 },
      { label: `상단 ${hi.toFixed(dg)}${unit}`, data: h.map(() => hi), borderColor: C.s4, borderDash: [6, 4] },
      { label: `평균 ${avg.toFixed(dg)}${unit}`, data: h.map(() => avg), borderColor: C.s2, borderDash: [6, 4] },
      { label: `하단 ${lo.toFixed(dg)}${unit}`, data: h.map(() => lo), borderColor: C.s3, borderDash: [6, 4] },
      // 내 기준선 (예: 코스피 PBR 0.8·0.9배)
      ...marks.map((m) => ({ label: `내 기준 ${m.value}${unit}`, data: h.map(() => m.value), borderColor: "#d03b3b", borderDash: [2, 3], borderWidth: 1.5 })),
    ];
    makeChart(document.getElementById(`${id}-chart`), h.map((x) => x[0]), ds, { fmt: (x) => x.toFixed(dg + 1) + unit, yfmt: (x) => x.toFixed(dg) });
    $(`#${id}-legend`).innerHTML = legend(ds.map((d) => [d.label, d.borderColor, !!d.borderDash]));
    $(`#${id}-stats`).innerHTML = `현재 <b>${cur.toFixed(dg + 1)}${unit}</b> · 밴드 위치 <b>${posv.toFixed(0)}%</b> <span class="src">(하단 0% · 상단 100%) ${h[0][0]} ~ ${h[h.length - 1][0]}</span>`;
  };
  draw(startYears);
  const seg = document.getElementById(`${id}-seg`);
  seg.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    seg.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    draw(Number(b.dataset.y));
  });
}

/* ---------- 코스피 밸류에이션 ---------- */
function kospiCard() {
  const k = DASH.market.kospi_forward;
  const t = DASH.market.kospi_trailing || {};
  const el = $("#kospiBand");
  if (!k || !k.years) { el.innerHTML = `<div class="empty">N/A — 코스피 컨센서스를 계산하지 못했어요.</div>`; return; }
  const Y = k.years;
  const ys = Object.keys(Y.per);
  const lvl = k.level;
  const sc = DASH.settings.index_scenarios || {};
  const perRows = (sc.kospi_per || [8, 9, 10, 11, 12]).map((m) => ({ label: `${m}배`, mult: null, cells: Object.fromEntries(ys.map((y) => [y, Y.eps[y] ? Math.round(Y.eps[y] * m) : null])) }));
  const pbrRows = (sc.kospi_pbr || [0.8, 1.0, 1.2]).map((m) => ({ label: `${m}배`, mult: null, cells: Object.fromEntries(ys.map((y) => [y, Y.bps[y] ? Math.round(Y.bps[y] * m) : null])) }));
  const hasBand = t.pbr_hist && t.pbr_hist.length > 20;
  el.innerHTML = `<div class="tiles">
      <div class="tile"><div class="tl">선행 12개월 PER</div><div class="tv">${times(k.value)}</div><div class="src">직접 계산 · ${esc(k.date)}</div></div>
      <div class="tile"><div class="tl">선행 12개월 PBR</div><div class="tv">${times(k.fwd_pbr, 2)}</div><div class="src">직접 계산 · ROE ${pct(k.fwd_roe)}</div></div>
      <div class="tile"><div class="tl">12개월 선행 순이익</div><div class="tv">${k.fwd_ni_jo == null ? "N/A" : n(k.fwd_ni_jo, 1) + "조"}</div><div class="src">26E ${n(k.ni_jo?.[ys[0]], 0)}조 · 27E ${n(k.ni_jo?.[ys[1]], 0)}조</div></div>
      <div class="tile"><div class="tl">PBR (지난 실적)</div><div class="tv">${times(hasBand ? t.pbr : k.pbr_now, 2)}</div><div class="src">${hasBand ? "KRX · " + esc(t.date) : "직접 계산"}</div></div>
    </div>
    ${(DASH.settings.kospi_notes || []).length ? `<div class="memo">📝 <b>시장 코멘트 메모</b>${DASH.settings.kospi_notes.map((x) => `<br>· ${esc(x.text)} <span class="src">(${esc(x.source)}, ${esc(x.date)})</span>`).join("")}</div>` : ""}
    ${DASH.market.kospi_fwd_bands ? fwdBandHTML("kfpbr", "12개월 선행 PBR 밴드") + fwdBandHTML("kfper", "12개월 선행 PER 밴드") : ""}
    ${hasBand ? kospiMarksTable() : ""}
    <h3>PBR 밴드 (지난 실적 기준, KRX)</h3>
    ${hasBand ? hBandHTML("kp") : `<div class="warnbox">코스피 PBR 10년 이력은 한국거래소(KRX) 자료에만 있어요. KRX 계정을 연결하면 여기에 밴드 차트가 나와요.</div>`}
    <h3>연도별 EPS·BPS·PER·PBR <span class="src">코스피 ${n(lvl, 2)} 기준</span></h3>
    <div class="tbl-wrap"><table><thead><tr><th></th>${ys.map((y) => `<th>${y}</th>`).join("")}</tr></thead><tbody>
      <tr><td>EPS (지수 포인트)</td>${ys.map((y) => `<td>${n(Y.eps[y], 0)}</td>`).join("")}</tr>
      <tr><td>이익 증가율</td>${ys.map((y) => `<td>${Y.growth[y] == null ? "-" : pct(Y.growth[y], 1, true)}</td>`).join("")}</tr>
      <tr><td>PER</td>${ys.map((y) => `<td>${times(Y.per[y], 2)}</td>`).join("")}</tr>
      <tr><td>BPS (지수 포인트)</td>${ys.map((y) => `<td>${n(Y.bps[y], 0)}</td>`).join("")}</tr>
      <tr><td>PBR</td>${ys.map((y) => `<td>${times(Y.pbr[y], 2)}</td>`).join("")}</tr>
    </tbody></table></div>
    <div class="note">${esc(k.method)} · ${esc(k.source)}</div>
    <h3>코스피 시나리오: EPS × PER</h3>${matrixTable(perRows, ys, lvl, "PER ↓ · EPS →", "지수")}
    <h3>코스피 시나리오: BPS × PBR</h3>${matrixTable(pbrRows, ys, lvl, "PBR ↓ · BPS →", "지수")}
    <div class="note">시나리오 배수는 config/settings.yaml 의 index_scenarios 에서 바꿀 수 있어요.</div>`;
  if (hasBand) wireHBand("kp", t.pbr_hist, "코스피 PBR", "배", 2, 10, DASH.settings.kospi_pbr_marks || []);
  if (DASH.market.kospi_fwd_bands) {
    const kb = DASH.settings.kospi_bands || {};
    wireFwdBand("kfpbr", "f_bps", kb.pbr || [0.7, 0.8, 0.9, 1.0, 1.1], "PBR");
    wireFwdBand("kfper", "f_eps", kb.per || [5, 6, 7, 8], "PER");
  }
}

/* 코스피 12개월 선행 PER·PBR 밴드 (지수 선 + '선행 EPS·BPS × 배수' 선) */
function fwdBandHTML(id, title) {
  return `<h3>${title}</h3><div class="seg" id="${id}-seg"><button data-y="5" class="on">5년</button><button data-y="10">10년</button><button data-y="0">최대</button></div>
    <div class="chart-box tall"><canvas id="${id}-chart"></canvas></div><div id="${id}-legend"></div><div class="note" id="${id}-stats"></div>`;
}
function wireFwdBand(id, key, mults, unitName) {
  const B = DASH.market.kospi_fwd_bands;
  const draw = (years) => {
    const C = themeColors();
    const i0 = sliceYears(B.dates, years);
    const dates = B.dates.slice(i0), lv = B.level.slice(i0), f = B[key].slice(i0);
    const cols = [C.s3, C.muted, C.s7, "#d03b3b", C.s4, C.s2];
    const ds = [{ label: "코스피", data: lv, borderColor: C.s1, borderWidth: 2 },
      ...mults.map((m, i) => ({ label: `${m}배`, data: f.map((x) => (x ? Math.round(x * m) : null)), borderColor: cols[i % cols.length],
        borderDash: m === 1 ? [6, 3] : [], borderWidth: m === 1 ? 2 : 1.5 }))];
    makeChart(document.getElementById(`${id}-chart`), dates, ds, { fmt: (v) => n(v, 0), yfmt: (v) => n(v, 0) });
    $(`#${id}-legend`).innerHTML = legend(ds.map((d) => [d.label, d.borderColor, !!d.borderDash?.length]));
    const cur = lv[lv.length - 1], fc = f[f.length - 1];
    $(`#${id}-stats`).innerHTML = `지금 코스피 ${n(cur, 0)} = 선행 ${unitName} <b>${n(cur / fc, 2)}배</b> · ` +
      mults.map((m) => `${m}배 = <b>${n(fc * m, 0)}</b>`).join(" · ") + `<br><span class="src">${esc(B.note)}</span>`;
  };
  draw(5);
  const seg = document.getElementById(`${id}-seg`);
  seg.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    seg.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    draw(Number(b.dataset.y));
  });
}

/* 금리 신호등 한국 카드 안에 넣는 코스피 PBR 요약 */
function kospiPbrBrief() {
  const t = DASH.market.kospi_trailing || {};
  const h = t.pbr_hist || [];
  if (!t.pbr || h.length < 20) return "";
  const dates = h.map((x) => x[0]);
  const v = h.slice(sliceYears(dates, 10)).map((x) => x[1]);
  const pos = (v.filter((x) => x < t.pbr).length / v.length) * 100;
  const ms = kospiMarks();
  return `<div class="memo" style="margin-top:12px">
    <b>코스피 PBR ${n(t.pbr, 2)}배</b> · 10년 밴드 ${n(pos, 0)}% 위치
    · 선행 PBR ${n(DASH.market.kospi_forward?.fwd_pbr, 2)}배
    ${ms.map((m) => `<br>· PBR ${m.value}배${m.label.startsWith("PBR") ? "" : ` (${esc(m.label.split(" (")[0])})`} = 코스피 선행 기준 <b>${m.level_f ? n(m.level_f, 0) : "N/A"}</b> <span class="nowrap">(${pct(m.chg_f, 0, true)})</span> · 지난 실적 기준 ${n(m.level, 0)}`).join("")}
    <br><a href="#kospiBand" onclick="document.getElementById('kospiBand').scrollIntoView({behavior:'smooth'});return false;">PBR 밴드 차트 보기 ↓</a></div>`;
}

/* 코스피 PBR 내 기준선: 그 PBR 이 되는 코스피 지수와 지금 대비 % */
function kospiMarks() {
  const t = DASH.market.kospi_trailing || {};
  const lvl = DASH.market.kospi_forward?.level;
  if (!t.pbr || !lvl) return [];
  const fp = DASH.market.kospi_forward?.fwd_pbr;
  return (DASH.settings.kospi_pbr_marks || []).map((m) => {
    const at = (lvl * m.value) / t.pbr;            // 지난 실적(KRX) PBR 기준
    const af = fp ? (lvl * m.value) / fp : null;     // 12개월 선행 PBR 기준 (증권사 차트와 같은 기준)
    return { ...m, level: at, chg: (at / lvl - 1) * 100, level_f: af, chg_f: af ? (af / lvl - 1) * 100 : null };
  });
}
function kospiMarksTable() {
  const ms = kospiMarks();
  if (!ms.length) return "";
  const t = DASH.market.kospi_trailing;
  const fp = DASH.market.kospi_forward?.fwd_pbr;
  return `<h3>내 기준선: 코스피가 얼마면? <span class="src">지금 선행 PBR ${n(fp, 2)}배 · 지난 실적 PBR ${n(t.pbr, 2)}배</span></h3>
    <div class="tbl-wrap"><table class="compact"><thead><tr><th>기준</th><th>PBR</th><th>선행 기준<br>코스피</th><th>지난 실적 기준<br>코스피</th></tr></thead><tbody>
    ${ms.map((m) => `<tr><td style="white-space:normal">${esc(m.label)}</td><td>${m.value}배</td>
      <td>${m.level_f ? n(m.level_f, 0) : "N/A"}<br><span class="src">${pct(m.chg_f, 1, true)}</span></td>
      <td>${n(m.level, 0)}<br><span class="src">${pct(m.chg, 1, true)}</span></td></tr>`).join("")}
    </tbody></table></div>
    <div class="note">선행 기준 = 12개월 선행 BPS(직접 계산, 증권사 차트와 같은 방식) · 지난 실적 기준 = KRX PBR. 자본(BPS)이 그대로라고 보고 계산했어요. 기준선은 config/settings.yaml 의 kospi_pbr_marks 에서 바꿀 수 있어요.</div>`;
}

/* ---------- 📡 신호 탭 (사용자 11/6: 맨 왼쪽 · PBR 탭을 안으로) — 코스피·코스닥·삼성전자·SK하이닉스: 지수(주가)가 얼마면 PBR·PER 이 몇 배인지 + 지금 자리 ---------- */
const SIG_REF = { d: "11/5", L: 5383.8, pbf: 1.02, pbt: 1.34, pef: 3.76, pet: 8.55 };  // 사용자 11/6 전달 증권사 표 (코스피, 비교용)
const niceStep = (x) => { const p = 10 ** Math.floor(Math.log10(x)); return [1, 2, 2.5, 5, 10].map((k) => k * p).find((s) => s >= x); };  // x 보다 크거나 같은 '딱 떨어지는' 간격 (코스피 200 · 삼성 1만 · 하이닉스 5만)
function sigTable(o) {  // o = {name, unit, L 지금 수준, date, m {pbf 12MF PBR, pbt TTM PBR, pef 12MF PER, pet TTM PER}, marks [{v, kind, t}], pos, src}
  const st = niceStep(o.L * 0.0325), lv = [o.L];  // 지금 ~ -26% 를 8~9줄로
  for (let x = Math.ceil(o.L / st) * st + st; x >= o.L * 0.74; x -= st) if (Math.abs(x - o.L) > st * 0.2) lv.push(x);
  lv.sort((a, b) => b - a);
  const K = ["pbf", "pbt", "pef", "pet"], d = o.dec || 0;
  const rows = lv.map((x) => { const now = x === o.L;
    return `<tr${now ? ' style="background:var(--warn-bg);font-weight:700"' : ""}><td style="text-align:left;white-space:nowrap">${n(x, now ? d : 0)}${now ? " ◀ 지금" : ` <span class="src">${pct((x / o.L - 1) * 100, 0, true)}</span>`}</td>${K.map((k, i) => `<td${i % 2 ? "" : ' style="border-left:1px solid var(--border)"'}>${o.m[k] > 0 ? n((o.m[k] * x) / o.L, 2) : "-"}</td>`).join("")}</tr>`; }).join("");
  const mk = (o.marks || []).filter((m) => o.m[m.kind] > 0).map((m) => { const x = (o.L * m.v) / o.m[m.kind]; return `${esc(m.t)} = <b>${n(x, 0)}</b> (${pct((x / o.L - 1) * 100, 0, true)})`; });
  return `<div class="card" style="margin-bottom:10px"><div class="chart-title"><b>${esc(o.name)}</b> <span class="src">${esc(o.date || "")}</span></div>
    <div class="tbl-wrap"><table class="compact" style="width:100%"><thead><tr><th rowspan="2" style="text-align:left">${esc(o.unit)}</th><th colspan="2" style="text-align:center;border-left:1px solid var(--border)">PBR (배) = 주가 ÷ 자산</th><th colspan="2" style="text-align:center;border-left:1px solid var(--border)">PER (배) = 주가 ÷ 이익</th></tr><tr>${["PBR", "PER"].map((k) => `<th style="text-align:right;border-left:1px solid var(--border)">${k} <b>예상</b><br><span class="src">앞으로 1년 (12MF)</span></th><th style="text-align:right">${k} <b>지난 실적</b><br><span class="src">지난 1년 (TTM)</span></th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div>
    ${o.pos ? `<div class="note">📍 ${o.pos}</div>` : ""}${mk.length ? `<div class="note">📏 ${mk.join(" · ")}</div>` : ""}<div class="note src">${o.src}</div>${o.extra || ""}</div>`;
}
// 📈 표 아래 밴드 차트 (사용자 11/6, 닫힘): 지수 = 시장 탭과 같은 함수(fwdBand·hBand)·같은 자료 · 종목 = 상세 화면과 같은 bandAllRender (한 번 갱신되면 같이 바뀜)
const idxBandBox = (k, what) => `<details class="fvt idxband" data-k="${k}"><summary class="chart-title">📈 밴드 차트 <span class="src">${what} · 5년·10년·최대 · 눌러서 열기</span></summary><div class="ibb"></div></details>`;
const stockBandBox = (code) => `<details class="fvt bandall" data-code="${esc(code)}"><summary class="chart-title">📈 밴드 차트 <span class="src">👀 PER·PBR 한눈에 (지난 실적 vs 12MF) · 12MF PBR·PER 밴드 · PBR·PER 밴드 · 선행 PER·PBR 추이 + 적정주가 표 · 5년·10년·최대 · 눌러서 열기</span></summary><div class="bwb src">불러오는 중…</div></details>`;
document.addEventListener("toggle", (e) => {
  const el = e.target;
  if (!el.classList?.contains("idxband") || !el.open || el.dataset.done) return;
  el.dataset.done = 1;
  const M = DASH.market || {}, box = el.querySelector(".ibb"), kb = DASH.settings.kospi_bands || {};
  if (el.dataset.k === "kospi") {
    const kt = M.kospi_trailing || {};
    // 순서 (사용자 11/7): 12MF PBR → PBR → 12MF PER → PER
    box.innerHTML = (M.kospi_fwd_bands ? fwdBandHTML("sg-kfpbr", "12개월 선행 PBR 밴드") : "")
      + (kt.pbr_hist?.length > 20 ? `<h3>PBR 밴드 <span class="src">지난 실적 · KRX</span></h3>${hBandHTML("sg-kpbr")}` : "")
      + (M.kospi_fwd_bands ? fwdBandHTML("sg-kfper", "12개월 선행 PER 밴드") : "")
      + (kt.hist?.length > 20 ? `<h3>PER 밴드 <span class="src">지난 실적 · KRX</span></h3>${hBandHTML("sg-kper")}` : "") || `<div class="src">밴드 자료가 없어요</div>`;
    if (M.kospi_fwd_bands) { wireFwdBand("sg-kfper", "f_eps", kb.per || [5, 6, 7, 8], "PER"); wireFwdBand("sg-kfpbr", "f_bps", kb.pbr || [0.7, 0.8, 0.9, 1.0, 1.1], "PBR"); }
    if (kt.hist?.length > 20) wireHBand("sg-kper", kt.hist, "코스피 PER", "배", 1, 10);
    if (kt.pbr_hist?.length > 20) wireHBand("sg-kpbr", kt.pbr_hist, "코스피 PBR", "배", 2, 10, DASH.settings.kospi_pbr_marks || []);
  } else {
    const kq = M.kosdaq_trailing || {};
    // 코스피와 같은 순서 (PBR → PER) · 코스닥 12MF 밴드는 무료 과거 자료가 없어 빠짐
    box.innerHTML = ((kq.pbr_hist?.length > 20 ? `<h3>PBR 밴드 <span class="src">지난 실적 · KRX</span></h3>${hBandHTML("sg-qpbr")}` : "")
      + (kq.hist?.length > 20 ? `<h3>PER 밴드 <span class="src">지난 실적 · KRX</span></h3>${hBandHTML("sg-qper")}` : "") || `<div class="src">밴드 자료가 없어요</div>`)
      + `<div class="note src">12MF PBR·PER 밴드는 코스닥 선행 실적의 무료 과거 자료가 없어서 아직 없어요 (코스피만)</div>`;
    if (kq.hist?.length > 20) wireHBand("sg-qper", kq.hist, "코스닥 PER", "배", 1, 10);
    if (kq.pbr_hist?.length > 20) wireHBand("sg-qpbr", kq.pbr_hist, "코스닥 PBR", "배", 2, 10);
  }
}, true);
// 🇰🇷 코스피·코스닥 한눈에 (📡 맨 위, 사용자 11/12 그림 모양): 지수·하루 변화 + 현재(KRX)·선행(12MF) PER·PBR·ROE — 아래 표와 같은 자료, KRX 종가 하루로 맞춤
function idxCardHTML() {
  const M = DASH.market || {}, kf = M.kospi_forward || {}, ws = M.woosan || {}, kt = M.kospi_trailing, kq = M.kosdaq_trailing;
  const row = (lb, per, pbr, note) => `<div class="ixr"><span class="src">${lb}</span><span>PER <b>${per ? n(per, 2) : "-"}</b></span><span>PBR <b>${pbr ? n(pbr, 2) : "-"}</b></span><span>ROE <b>${per && pbr ? `${n((pbr / per) * 100, 1)}%` : "-"}</b></span></div>${note ? `<div class="src" style="text-align:right">${note}</div>` : ""}`;
  const card = (nm, t, f) => {
    if (!t?.level || !t.per) return "";
    const ch = t.prev ? t.level - t.prev : null;
    return `<div class="irc-box"><div style="display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;padding-bottom:6px;border-bottom:1px solid var(--border)"><b style="font-size:16px">${nm}</b><b style="font-size:24px">${n(t.level, 2)}</b>${ch == null ? "" : `<span class="${ch >= 0 ? "irU" : "irD"}">${ch >= 0 ? "▲" : "▼"} ${n(Math.abs(ch), 2)} (${pct((ch / t.prev) * 100, 2, true)})</span>`}</div>
      ${row("현재", t.per, t.pbr)}${f ? row("선행", f.per, f.pbr, f.note) : ""}</div>`;
  };
  const a = kt?.level && kf.level ? kt.level / kf.level : 1;  // 12MF 는 다른 시각 지수로 계산돼서 KRX 종가로 맞춤 (아래 표는 지금 지수 기준)
  const fq = kq?.fwd_per ? { per: kq.fwd_per } : ws.kosdaq_pe ? { per: ws.kosdaq_pe, note: `선행 PER = 우산 텔레그램 주간 (${esc(ws.date || "")}) · PBR·ROE 는 무료 자료가 없어요` } : null;
  const body = card("코스피", kt, kf.value ? { per: kf.value * a, pbr: kf.fwd_pbr && kf.fwd_pbr * a } : null) + card("코스닥", kq, fq);
  return body ? `<div class="irc" style="margin-top:0">${body}<div class="note src">${esc(kt?.date || kq?.date || "")} 종가 · 현재 = KRX 지수 PER·PBR (지난 실적) · ROE = PBR ÷ PER · 선행 = 앞으로 12개월 (코스피는 시총 상위 150곳 컨센서스 합산) · 갱신 때마다 자동 · 자세한 표·밴드는 아래</div></div>` : "";
}
// 🎤 고점 신호 체크 (📡 코스피·코스닥 카드 아래, 사용자 11/12 · 공포·탐욕 칸은 11/13 사용자 요청으로 지움): 1등 기업 CEO 가 국민 예능·큰 광고에 나오면 경계 ← keychart.yaml peak {sub, lines, log [{d, who, where, note}]}
function peakSigHTML(p) {
  if (!p?.lines?.length) return "";
  const log = [...(p.log || [])].sort((a, b) => String(b.d).localeCompare(String(a.d)));
  return `<div class="card" style="margin-bottom:10px"><div class="chart-title" style="margin-top:0"><b>🎤 고점 신호 체크</b> <span class="src">${esc(p.sub || "")}</span></div>
    <ul class="irl">${p.lines.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
    ${log.length ? `<div class="note"><b>📝 기록</b></div><ul class="irl">${log.slice(0, 5).map((r) => `<li><b>${esc(r.d)}</b> ${esc(r.who || "")} · ${esc(r.where || "")}${r.note ? ` <span class="src">${esc(r.note)}</span>` : ""}</li>`).join("")}</ul>`
      : `<div class="note src">📝 아직 기록 없음 — 이런 방송·광고를 보면 보내 주세요 (날짜·누가·어디·그때 주가를 적어 둬요)</div>`}</div>`;
}
const pctRank = (h, v, yrs = 10) => { const ds = h.map((x) => x[0]), a = h.slice(sliceYears(ds, yrs)).map((x) => x[1]).filter((x) => x > 0); return a.length ? { pos: (a.filter((x) => x < v).length / a.length) * 100, avg: a.reduce((s, x) => s + x, 0) / a.length, from: h[sliceYears(ds, yrs)]?.[0] } : null; };
async function signalHTML() {
  const M = DASH.market || {}, kf = M.kospi_forward || {}, kt = M.kospi_trailing || {}, kq = M.kosdaq_trailing || {}, ws = M.woosan || {}, out = [];
  if (kf.level && kf.value) {  // 코스피: 12MF = 시총 상위 150 컨센서스 합산(직접 계산) · TTM = KRX (같은 날 종가로 맞춤)
    const L = kf.level, adj = kt.level ? L / kt.level : 1, r = kt.pbr_hist ? pctRank(kt.pbr_hist, kt.pbr) : null;
    out.push(sigTable({ name: "코스피", unit: "지수", L, dec: 1, date: `${kt.date || kf.date} 종가 기준`,
      m: { pbf: kf.fwd_pbr, pbt: kt.pbr && kt.pbr * adj, pef: kf.value, pet: kt.per && kt.per * adj },
      marks: (DASH.settings?.kospi_pbr_marks || []).map((m) => ({ v: m.value, kind: "pbf", t: `12MF PBR ${m.value}배${m.label && !m.label.startsWith("PBR") ? ` (${m.label.split(" (")[0]})` : ""}` })),
      pos: r ? `TTM PBR ${n(kt.pbr, 2)}배 = ${esc(String(r.from || "").slice(0, 4))}년부터 10년 중 아래에서 <b>${n(r.pos, 0)}%</b> 자리 (10년 평균 ${n(r.avg, 2)}배)` : "",
      src: `12MF = 시총 상위 150곳 중 ${kf.used || "-"}곳 컨센서스 합산 (직접 계산) · TTM = KRX 지난 실적 · 📷 비교: 전달 증권사 표(${SIG_REF.d} ${n(SIG_REF.L, 1)}) PBR ${SIG_REF.pbf}·${SIG_REF.pbt} · PER ${SIG_REF.pef}·${SIG_REF.pet}`,
      extra: idxBandBox("kospi", "12MF PBR · PBR · 12MF PER · PER (지난 실적)") }));
  }
  if (kq.level && kq.pbr) {  // 코스닥: KRX 후행 PER·PBR (+ KRX 선행 PER, 없으면 우산 텔레그램 주간 12MF PER)
    const r = kq.pbr_hist ? pctRank(kq.pbr_hist, kq.pbr) : null, fpe = kq.fwd_per || (ws.kosdaq_pe ? ws.kosdaq_pe : null);
    out.push(sigTable({ name: "코스닥", unit: "지수", L: kq.level, dec: 2, date: `${kq.date} 종가 기준`, m: { pbf: null, pbt: kq.pbr, pef: fpe, pet: kq.per },
      pos: r ? `TTM PBR ${n(kq.pbr, 2)}배 = 10년 중 아래에서 <b>${n(r.pos, 0)}%</b> 자리 (10년 평균 ${n(r.avg, 2)}배)` : "",
      src: `TTM = KRX 지난 실적 · 12MF PER = ${kq.fwd_per ? "KRX 선행 PER" : `우산 텔레그램 주간 숫자 (${esc(ws.date || "")} 기준이라 지수와 날짜가 달라요)`} · 12MF PBR 은 무료 자료가 없어 비워 둠`,
      extra: idxBandBox("kosdaq", "PBR · PER (지난 실적)") }));
  } else out.push(`<div class="card" style="margin-bottom:10px"><b>코스닥</b> <span class="src">KRX 코스닥 PER·PBR 을 다음 데이터 갱신 때부터 받아요${ws.kosdaq_pe ? ` · 지금은 12MF PER ${n(ws.kosdaq_pe, 1)}배만 (우산 텔레그램 ${esc(ws.date || "")})` : ""}</span></div>`);
  const v = encodeURIComponent(DASH.updated_at);
  for (const code of ["005930", "000660", "005380", "000270"]) {  // 삼성전자 · SK하이닉스 · 현대차 · 기아 (사용자 11/6 순서)
    const c = DASH.stocks.find((x) => x.code === code);
    if (!c) continue;
    let d = {};
    try { d = await (await fetch(`data/stocks/${code}.json?v=${v}`)).json(); } catch (_) { /* TTM 칸만 빠짐 */ }
    const L = c.price, now = d.now || {}, adj = now.price ? L / now.price : 1, fm = c.fwd_mult || {}, b = d.bands?.PBR?.periods?.["10y"];
    const mk = ((PBR?.items || []).find((x) => x.code === code)?.marks || []).map(([val, lab]) => ({ v: val, kind: "pbf", t: `12MF PBR ${val}배 ${lab}` }));
    out.push(sigTable({ name: c.name, unit: "주가 (원)", L, date: `${d.price_date || ""} 종가 기준`.trim(),
      m: { pbf: fm.PBR?.["12MF"], pbt: now.pbr && now.pbr * adj, pef: fm.PER?.["12MF"], pet: now.per && now.per * adj }, marks: mk,
      pos: b ? `PBR (1년 뒤 BPS 기준) 10년 중 아래에서 <b>${n(b.pos, 0)}%</b> 자리 (하단 ${n(b.low, 2)} · 평균 ${n(b.avg, 2)} · 상단 ${n(b.high, 2)}배)` : "",
      src: `12MF = 증권사 컨센서스 앞으로 12개월 EPS·BPS (카드 위 숫자와 같음) · TTM = 네이버 지난 실적 PER·PBR${mk.length ? " · 📏 = 🧮 PBR 기준선 (아래 계산기와 같음)" : ""}`, extra: scenTblHTML(code, L, d.history) + hxCycleHTML(code, d, L) + pbrNoteHTML(code) + stockBandBox(code) }));
  }
  // 📈 밴드 차트 (사용자 11/6): 보유 종목마다 눌러서 — bandAllRender (그림 먼저, 그다음 카드와 같은 적정주가 표)
  const own = DASH.stocks.filter((c) => grp(c) === "보유" && !/우$/.test(c.name)).sort((a, b) => (a.market === "US") - (b.market === "US"));
  const row = (c) => `<details class="fvt bandall" data-code="${esc(c.code)}" style="margin-top:4px"><summary class="chart-title"><b>${c.market === "US" ? "🇺🇸" : "🇰🇷"} ${esc(c.name)}</b> <span class="src">${money(c.price, c.currency)}${c.band_pos != null ? ` · 10년 자리 ${n(c.band_pos, 0)}%` : ""}${c.scen?.base ? ` · 적정주가 대비 ${pct((c.price / c.scen.base - 1) * 100, 0, true)}` : ""}</span></summary><div class="bwb src">불러오는 중…</div></details>`;
  const bands = `<details class="card" style="margin-top:12px"><summary class="chart-title" style="margin-top:0"><b>📈 밴드 차트 — 보유 종목</b> <span class="src">눌러서 열기 · 종목을 누르면 👀 PER·PBR 한눈에 · 12MF·PBR·PER 밴드 · 선행 PER·PBR 추이 + 적정주가 표 · 5년·10년·최대</span></summary>
    <div class="kidbox" style="margin-top:6px">🐣 밴드 선은 '그 배수를 받으면 주가가 얼마인지'예요. 오른쪽(앞으로)은 증권사 이익 추정치로 그린 선이라, 지금 주가가 어느 선 근처인지 볼 수 있어요. 그림을 누르면 그 날 숫자가 나와요.</div>${own.map(row).join("")}</details>`;
  const pk = peakSigHTML((await keyLoad()).peak);
  return `${idxCardHTML()}${pk}<div class="kidbox" style="margin-bottom:10px">🐣 위에서 아래로 갈수록 '지수(주가)가 이만큼 빠지면 PBR·PER 이 몇 배가 되나'예요. 노란 줄이 지금이에요. <b>12MF</b> = 앞으로 12개월 예상 실적 기준, <b>TTM</b> = 지난 12개월(지난 결산) 실제 실적 기준이에요. 이익이 크게 늘 때는 12MF 숫자가 TTM 보다 훨씬 낮게 나와요.</div>${out.join("")}${bands}`;
}

/* ---------- 📊 섹터별 대표 ETF (📡 신호 탭 🇰🇷 맨 위, 사용자 11/13 블로그 MTS 표 그대로: 현재가 · 등락률 · L일봉H · 시가총액) ← data/sector_etf.json (collector/sector_etf.py) ---------- */
let ETFR = [];  // 표의 ETF [{code, name}] — 표 아래 차트의 칩
function etfPick(code, keep) {  // 줄(또는 차트 위 칩 = keep)을 누르면 표 아래에 🍩 안에 든 종목 비중 + 핀비즈식 차트 (fv.js 묶음을 옮겨 옴) · 같은 줄을 또 누르면 닫음
  const host = $("#sigEtfCh"), same = !keep && !host.hidden && FV.emb && FV.code === code;
  let hold = $("#sigEtfHold");
  if (!hold) { hold = document.createElement("div"); hold.id = "sigEtfHold"; hold.style.scrollMarginTop = "110px"; host.before(hold); }
  host.hidden = hold.hidden = same;
  document.querySelectorAll("#sigEtf tr[data-etf]").forEach((tr) => tr.classList.toggle("on", !same && tr.dataset.etf === code));
  if (same) return;
  hold.innerHTML = etfHoldHTML([...(ETFD?.rows || []), ...(ETFD?.us || [])].find((r) => r.c === code));
  fvOpen(code, ETFR);
  if (!keep) hold.scrollIntoView({ block: "start", behavior: "smooth" });
}
// 🍩 ETF 안에 든 종목 비중 (사용자 12/5 "ETF 누르면 그 안에 비중을 도넛 모양으로 · 그 밑에 네이버 증권 종목분석 내용 · 가장 중요한 건 종목별 비중") ← sector_etf.json rows[].hold (네이버 ETF 분석)
const ETF_SEC = { technology: "IT", healthcare: "헬스케어", financial_services: "금융", industrials: "산업재", basic_materials: "소재", consumer_cyclical: "경기소비재", consumer_defensive: "필수소비재", energy: "에너지", utilities: "유틸리티", communication_services: "커뮤니케이션", realestate: "부동산",  // ← 야후 (미국)
  IT: "IT",INDUSTRIALS: "산업재", HEALTH_CARE: "헬스케어", HEALTHCARE: "헬스케어", FINANCIALS: "금융", MATERIALS: "소재", CONSUMER_DISCRETIONARY: "경기소비재", CONSUMER_STAPLES: "필수소비재", ENERGY: "에너지", UTILITIES: "유틸리티", COMMUNICATION_SERVICES: "커뮤니케이션", COMMUNICATION: "커뮤니케이션", REAL_ESTATE: "부동산", UNCLASSIFIED: "기타·현금" };
const ETF_COL = ["var(--s1)", "var(--s2)", "var(--s3)", "var(--s4)", "var(--s7)"];  // 위 5종목만 색 (사이트 색 5개) · 나머지는 회색 '그 밖'
function etfDonut(top) {
  const T = top.filter((x) => x[2] > 0), five = T.slice(0, 5), s610 = T.slice(5).reduce((s, x) => s + x[2], 0), rest = Math.max(0, 100 - T.reduce((s, x) => s + x[2], 0));
  const seg = [...five.map((x, i) => [x[0], x[2], ETF_COL[i]]), ...(s610 > 0.05 ? [["6~10위 합", s610, "var(--muted)"]] : []), ...(rest > 0.05 ? [["11위 아래·현금", rest, "var(--grid)"]] : [])];  // 회색 두 가지: 진한 = 6~10위, 연한 = 나머지
  const R = 62, r0 = 38, C = 70, tot = seg.reduce((s, x) => s + x[1], 0) || 1;
  let a = -Math.PI / 2, g = "";
  for (const [nm, w, col] of seg) {
    const b = a + (w / tot) * Math.PI * 2, big = b - a > Math.PI ? 1 : 0, P = (rr, t) => `${(C + rr * Math.cos(t)).toFixed(2)} ${(C + rr * Math.sin(t)).toFixed(2)}`;
    g += `<path d="M ${P(R, a)} A ${R} ${R} 0 ${big} 1 ${P(R, b)} L ${P(r0, b)} A ${r0} ${r0} 0 ${big} 0 ${P(r0, a)} Z" fill="${col}" stroke="var(--surface)" stroke-width="2"><title>${esc(nm)} ${n(w, 1)}%</title></path>`;
    a = b;
  }
  const s10 = T.reduce((s, x) => s + x[2], 0);
  return `<svg viewBox="0 0 140 140" width="150" height="150" role="img" aria-label="ETF 안 종목 비중 도넛">${g}<text x="70" y="66" text-anchor="middle" class="qx" style="font-size:10px">위 10종목</text><text x="70" y="82" text-anchor="middle" style="font-size:15px;font-weight:700;fill:var(--ink)">${n(s10, 0)}%</text></svg>`;
}
function etfHoldHTML(r) {
  const h = r?.hold;
  if (!h?.top?.length) return r ? `<div class="card" style="margin-bottom:10px"><b>🍩 ${esc(r.n)}</b> <span class="src">안에 든 종목 비중을 아직 못 받았어요 (다음 갱신 때 다시)</span></div>` : "";
  const us = /^[A-Z]{1,5}$/.test(r.c), own = (k) => k && (DASH?.stocks || []).find((x) => x.code === k || (k === "GOOGL" && x.code === "GOOG"));  // 미국 = 티커 (사용자 12/6) · 알파벳은 우리 코드가 GOOG
  const mine = (c) => (c ? ` <span class="src">${{ 보유: "💼", 관심: "⭐", 공동: "🤝" }[grp(c)] || ""}</span>` : "");
  const rows = h.top.map((x, i) => { const c = own(x[1]); return `<tr><td style="text-align:left">${i < 5 ? `<span style="display:inline-block;width:9px;height:9px;border-radius:2px;background:${ETF_COL[i]};margin-right:4px"></span>` : `<span style="display:inline-block;width:13px"></span>`}${c ? `<a href="#stock/${esc(c.code)}">${esc(c.name)}</a>` : esc(x[0])}${us ? ` <span class="src">${esc(x[1] || "")}</span>` : ""}${mine(c)}</td><td><b>${x[2] == null ? "-" : n(x[2], 1) + "%"}</b></td></tr>`; }).join("");
  const R_ = h.ret || {}, rp = (k) => (R_[k] == null ? "-" : `<span style="color:${R_[k] > 0 ? "var(--bad)" : R_[k] < 0 ? "var(--s1)" : "var(--ink)"}">${R_[k] > 0 ? "+" : ""}${n(R_[k], 1)}%</span>`);
  const F = h.flow || {}, fl = (k) => esc(F[k] || "-"), ld = h.lst ? `${h.lst.slice(0, 4)}.${h.lst.slice(4, 6)}.${h.lst.slice(6)}` : "-";
  const secw = (h.secw || []).slice(0, 4).map(([k, w]) => `${esc(ETF_SEC[k] || k)} ${n(w, 0)}%`).join(" · ");
  return `<div class="card" style="margin-bottom:10px"><div class="chart-title" style="margin-top:0"><b>🍩 ${esc(r.n)} 안에 든 종목 비중</b> <span class="src">${esc(r.sec || "")}${h.ln ? ` · ${esc(h.ln)}` : ""} · ${us ? "야후 파이낸스" : "네이버 증권 ETF 분석"} · ${esc(h.rd || "")} 기준</span></div>
    <div style="display:flex;flex-wrap:wrap;gap:10px 18px;align-items:center;margin-top:4px">${etfDonut(h.top)}
      <div class="tbl-wrap" style="flex:1;min-width:210px"><table class="compact" style="width:100%"><thead><tr><th style="text-align:left">종목</th><th>비중</th></tr></thead><tbody>${rows}</tbody></table><div class="src">💼 보유 · ⭐ 관심 · 🤝 공동 · 이름 누르면 그 종목 상세</div></div></div>
    <div class="note" style="margin-top:6px">📈 수익률 <span class="src">(${esc(h.rd || "")}${us ? " · 주가 기준, 분배금 뺌" : ""})</span> 1주 ${rp("W1")} · 1개월 ${rp("M1")} · 3개월 ${rp("M3")} · 6개월 ${rp("M6")} · 1년 ${rp("Y1")} · 올해 ${rp("YTD")}</div>
    ${us ? "" : `<div class="note">💧 들어온 돈 (순유입) <span class="src">(${esc(h.fd || "")})</span> 1주 ${fl("1w")} · 1개월 ${fl("1m")} · 3개월 ${fl("3m")} · 1년 ${fl("1y")}</div>`}
    <div class="note src">${us ? "" : `기초지수 ${esc(h.idx || "-")} · `}운용사 ${esc(h.iss || "-")} · 상장 ${esc(ld)} · 순자산 ${us && r.cap != null ? `${usB(r.cap)}${usW(r.cap) ? ` (약 ${usW(r.cap)})` : ""}` : esc(h.aum || "-")} · 총보수 ${h.fee == null ? "-" : n(h.fee, 2) + "%"} · NAV ${h.nav == null ? "-" : us ? "$" + n(h.nav, 2) : n(h.nav, 0) + "원"}${us ? "" : ` (괴리율 ${h.dev == null ? "-" : (h.dev > 0 ? "+" : "") + n(h.dev, 2) + "%"}) · 추적오차 ${h.te == null ? "-" : n(h.te, 2) + "%"}`} · 분배금 수익률 ${h.div == null ? "-" : n(h.div, 2) + "%"}${secw ? ` · 업종 ${secw}` : ""}</div>
    ${h.sum ? `<details class="fvt"><summary class="chart-title">ⓘ 어떤 ETF 인가 (운용사 설명)</summary><div class="src" style="margin-top:4px">${esc(h.sum)}</div></details>` : ""}
    <div class="kidbox" style="margin-top:6px;font-size:13px">🐣 도넛 = 이 ETF 1주를 사면 그 돈이 어느 종목에 얼마씩 들어가는지예요 (위 5종목만 색 · 진한 회색 = 6~10위 · 연한 회색 = 11위 아래와 현금).${us ? " <b>순자산</b> = 이 ETF 에 들어 있는 돈 전체 (한국 표의 시가총액과 같은 뜻) · <b>총보수</b> = 1년에 떼 가는 수수료." : " <b>괴리율</b> = 시장 가격이 실제 담긴 주식 값(NAV)보다 비싸면 +, 싸면 − · <b>추적오차</b> = 따라가려는 지수와 얼마나 어긋났나 (작을수록 잘 따라감) · <b>순유입</b> = 그 기간에 이 ETF 로 새로 들어온 돈 (− 면 빠져나감)."}</div></div>`;
}
// 🇺🇸 금액 = 억 달러로 받아 $B 로 보여 줌 (사용자 12/6 "미국 ETF 시총 단위 B 로 통일 · 원화로 환산해 주면 더 좋고") · 원화 = 오늘 환율 (peers.json fx, 못 받았으면 빈칸)
const usB = (v) => (v == null ? "-" : `$${n(v / 10, v >= 1000 ? 0 : v >= 10 ? 1 : 2)}B`);
const usW = (v) => { const w = v * (FXR?.USD || NaN) * 1e8; return !(w > 0) ? "" : w >= 1e12 ? `${n(w / 1e12, w >= 1e14 ? 0 : 1)}조원` : `${n(w / 1e8)}억원`; };
// 🔐 사이버보안 CIBR vs BUG 나란히 (사용자 12/7 구독 글 "보안주 ETF BUG·CIBR 중 뭐가?" → "미국 ETF 에서 참고해") — 숫자는 매번 받은 자료로 계산, 글 요지만 손으로
function cyberHTML(L) {
  const [a, b] = ["CIBR", "BUG"].map((t) => (L || []).find((r) => r.c === t));
  if (!a?.hold?.top || !b?.hold?.top) return "";
  const T = (r) => r.hold.top.map((x) => x[1]), only = (r, o) => r.hold.top.filter((x) => !T(o).includes(x[1])).map((x) => esc(x[0])).join(" · ") || "없음";
  const both = a.hold.top.filter((x) => T(b).includes(x[1])).map((x) => esc(x[0]));
  const pct = (v) => (v == null ? "-" : `<span style="color:${v > 0 ? "var(--bad)" : v < 0 ? "var(--s1)" : "var(--ink)"}">${v > 0 ? "+" : ""}${n(v, 1)}%</span>`);
  const sum10 = (r) => `${n(r.hold.top.reduce((s, x) => s + (x[2] || 0), 0), 0)}%`;
  const R = [["순자산", (r) => `${usB(r.cap)}${usW(r.cap) ? `<br><span class="src">약 ${usW(r.cap)}</span>` : ""}`], ["총보수 (1년)", (r) => (r.hold.fee == null ? "-" : n(r.hold.fee, 2) + "%")],
    ["위 10종목 비중 합", sum10], ["1년 수익률", (r) => pct(r.hold.ret?.Y1)], ["올해 수익률", (r) => pct(r.hold.ret?.YTD)]];
  return `<div class="card" style="margin:10px 0 0;padding:10px"><div class="chart-title" style="margin-top:0"><b>🔐 사이버보안 ETF 두 개 — CIBR vs BUG</b> <span class="src">야후 위 10종목 · ${esc(a.hold.rd || "")} 기준</span></div>
    <div class="tbl-wrap" style="max-width:560px"><table class="compact"><thead><tr><th style="text-align:left"></th><th>CIBR<br><span class="src">First Trust</span></th><th>BUG<br><span class="src">Global X</span></th></tr></thead><tbody>${R.map(([k, f]) => `<tr><td style="text-align:left">${k}</td><td>${f(a)}</td><td>${f(b)}</td></tr>`).join("")}</tbody></table></div>
    <div class="note" style="margin-top:6px">🤝 둘 다 위 10개에 든 종목 ${both.length}개: ${both.join(" · ") || "없음"}<br>🅲 CIBR 에만: ${only(a, b)}<br>🅱 BUG 에만: ${only(b, a)}</div>
    <div class="note src">📝 구독 글 요지 (사용자 12/7 전달 · 글쓴이 의견): BUG 는 순수 보안 회사에 더 몰려 있고, CIBR 은 보안 + 테크(시스코·브로드컴 같은 큰 기술 회사)에 조금 나눠 담음 → 글쓴이는 '보안 집중'이면 요즘 BUG 위주로 이야기한다고 함</div>
    <div class="kidbox" style="margin-top:6px;font-size:13px">🐣 같은 '보안 ETF' 라도 속이 달라요. CIBR 은 덩치(순자산)가 약 ${n(a.cap / b.cap, 0)}배 크고, 위 'CIBR 에만' 줄처럼 보안 회사 말고 큰 기술 회사도 섞여 있어요. BUG 는 보안 회사만 담아서 보안 업종 흐름을 더 크게 탈 수 있어요 (오를 때 더 오르고, 빠질 때 더 빠질 수 있음). 매수·매도 추천 아님.</div></div>`;
}
let ETFD = null, ETFS = "ma", ETFO = -1, ETFM = "kr";  // 받은 자료 · 줄 순서 (사용자 12/5 "세 선 위에 다 올라가 있는 순으로 먼저 · 시가총액·현재가·등락률 누르면 오름·내림차순") · -1 = 큰 순서 · 🇰🇷/🇺🇸 (12/6)
function etfSort(k) { ETFO = ETFS === k ? -ETFO : -1; ETFS = k; etfHTML(true).then((h) => { $("#sigEtf").innerHTML = h; }); }
function etfMkt(m) { ETFM = m; $("#sigEtfCh").hidden = true; const h = $("#sigEtfHold"); if (h) h.hidden = true; etfHTML(true).then((x) => { $("#sigEtf").innerHTML = x; }); }  // 나라를 바꾸면 열려 있던 비중·차트는 닫음
async function etfHTML(keep) {
  let E = keep && ETFD;
  try { E = ETFD = E || await (await fetch("data/sector_etf.json?t=" + Date.now(), { cache: "no-store" })).json(); } catch (_) { return ""; }
  // 🇺🇸 미국 (사용자 12/6 "미국 ETF도 · CIBR·BUG · 섹터별 대표 · 누르면 비중·시가총액 · 거래대금") — 같은 표, 금액만 $B + 원화 (usB·usW)
  const US = ETFM === "us", seg = `<div class="seg" style="margin-bottom:6px">${[["kr", "🇰🇷 한국", E.rows], ["us", "🇺🇸 미국", E.us]].map(([k, l, L]) => `<button class="${k === ETFM ? "on" : ""}" onclick="etfMkt('${k}')">${l} ${(L || []).length}</button>`).join("")}</div>`;
  if (US && !E.us?.length) return `<div class="card" style="margin-bottom:12px">${seg}<div class="empty">미국 ETF 는 다음 데이터 갱신(07:30·18:30) 때부터 보여요</div></div>`;
  // 흐름 (사용자 12/1 → 12/5 '20일·20주·200일선'): 지금 값이 세 선 위(▲)인지 아래(▼)인지 — 봉이 모자라면 –
  const MAK = [["m20", "20일선"], ["w20", "20주선"], ["m200", "200일선"]];
  const up = (r) => MAK.filter(([k]) => r[k] != null && r.p >= r[k]).length;
  const val = (r) => (ETFS === "ma" ? up(r) * 1e9 + (r.cap ?? 0) : r[ETFS]);  // 세 선 위 개수 → 같으면 시가총액
  const R = [...((US ? E.us : E.rows) || [])].sort((a, b) => ((val(a) ?? -Infinity) - (val(b) ?? -Infinity)) * ETFO || (b.cap ?? 0) - (a.cap ?? 0));  // ETFO -1 = 큰 순서
  if (!R.length) return "";
  const arw = (k) => (ETFS === k ? (ETFO < 0 ? " ▼" : " ▲") : "");
  const sth = (k, t) => `<span onclick="etfSort('${k}')" style="cursor:pointer${ETFS === k ? ";color:var(--ink);text-decoration:underline" : ""}">${t}${arw(k)}</span>`;  // 칸 두 개를 위아래 한 칸에 (휴대폰 폭에 시가총액·거래대금까지 다 보이게)
  const pc = (r, v) => (v / r.pc - 1) * 100, S = Math.max(3, ...R.flatMap((r) => [Math.abs(pc(r, r.h)), Math.abs(pc(r, r.l))]));  // 모든 줄 같은 눈금 (전일 종가 ±S%)
  const W = 50, X = (v) => W / 2 + (v / S) * (W / 2 - 3);  // 휴대폰 폭에 시가총액 칸까지 들어가게 (12/3 72 → 50)
  const cnd = (r) => { const upc = r.p >= r.o, col = upc ? "var(--bad)" : "var(--s1)", a = X(pc(r, Math.min(r.o, r.p))), b = X(pc(r, Math.max(r.o, r.p)));
    return `<svg viewBox="0 0 ${W} 16" width="${W}" height="16" style="vertical-align:middle" aria-label="일봉"><line x1="${W / 2}" x2="${W / 2}" y1="1" y2="15" stroke="var(--grid)"/>`
      + `<line x1="${X(pc(r, r.l))}" x2="${X(pc(r, r.h))}" y1="8" y2="8" stroke="${col}" stroke-width="1.5"/><rect x="${a}" y="3" width="${Math.max(1.5, b - a)}" height="10" fill="${col}"/></svg>`; };
  const cl = (v) => (v > 0 ? "var(--bad)" : v < 0 ? "var(--s1)" : "var(--ink)");
  const by = [...R].sort((a, b) => b.r - a.r), top = by.slice(0, 3).filter((r) => r.r > 0), bot = by.slice(-3).reverse().filter((r) => r.r < 0);
  const sn = (r) => { if (US) return `${r.sec} ${r.n}`; const s = r.n.replace(/^(KODEX|TIGER|SOL|KoAct|PLUS|ACE|RISE|HANARO|KIWOOM|TIME) /, ""); return /^\d+$/.test(s) ? r.n : s; };  // 'KODEX 200' 은 그대로
  const nm = (r) => `${esc(sn(r))} ${r.r > 0 ? "+" : ""}${n(r.r, 2)}%`;
  const ab = (r, k) => (r[k] == null ? `<span style="color:var(--muted)">–</span>` : r.p >= r[k] ? `<span style="color:var(--bad)">▲</span>` : `<span style="color:var(--s1)">▼</span>`);
  const all3 = (u) => R.filter((r) => MAK.every(([k]) => r[k] != null && (r.p >= r[k]) === u)).map((r) => esc(sn(r))).join(" · ");
  const hasMa = R.some((r) => r.m20 != null), open = typeof FV !== "undefined" && FV.emb && !$("#sigEtfCh").hidden ? FV.code : "";
  ETFR = R.map((r) => ({ code: r.c, name: sn(r), us: US ? 1 : 0 }));  // us = 차트를 네이버 해외 코드로 (fv.js)
  const u = E.updated_at || "", live = !US && u.slice(0, 10) === R[0].d && u.slice(11) < "15:40";  // 장중에 갱신된 값이면 종가가 아님 (미국은 늘 마감 값 — 07:30·18:30 은 미국 장 밖)
  const big = (v) => (v == null ? "-" : n(v, 0));
  const capCell = (r) => (US ? `${usB(r.cap)}${r.cap != null && usW(r.cap) ? `<br><span class="src">${usW(r.cap)}</span>` : ""}<br><span class="src">거래 ${usB(r.amt)}</span>` : `${big(r.cap)}<br><span class="src">${big(r.amt)}</span>`);
  const ORD = { ma: "세 선 위 개수 (같으면 시가총액)", p: "현재가", r: "등락률", cap: "시가총액", amt: "거래대금" }[ETFS];
  const a2s = R.filter((r) => r.a2);
  return `<div class="card" style="margin-bottom:12px">${seg}<div class="chart-title" style="margin-top:0"><b>📊 ${US ? "🇺🇸 미국 " : ""}섹터별 대표 ETF — ${US ? "지난밤" : "오늘"} 돈 흐름</b> <span class="src">${esc(R[0].d)} ${live ? `<b style="color:var(--warn-ink)">장중 ${esc(u.slice(11))} 값</b>` : US ? "미국 종가" : "종가"} · ${R.length}개${US ? "" : ` · 업종 1등 고른 날 ${esc(E.pick_d || "-")}`}</span></div>
    ${top.length || bot.length ? `<div class="note">🔺 많이 오름: ${top.map(nm).join(" · ") || "없음"}<br>🔻 많이 내림: ${bot.map(nm).join(" · ") || "없음"}</div>` : ""}
    ${hasMa ? `<div class="note">📈 세 선(20일·20주·200일선) <b>모두 위</b>: ${all3(true) || "없음"}<br>📉 세 선 <b>모두 아래</b>: ${all3(false) || "없음"}</div>` : ""}
    <div class="src" style="margin:4px 2px">👆 줄을 누르면 표 아래에 🍩 안에 든 종목 비중 + 차트가 떠요 — 같은 줄을 또 누르면 닫혀요 · 줄 순서 = <b>${ORD} ${ETFO < 0 ? "큰" : "작은"} 순서</b> (칸 이름 현재가·등락률·세 선·시가총액·거래대금을 누르면 바뀌고, 한 번 더 누르면 반대로) · 오른쪽 칸 ${US ? "윗줄 = 시가총액 (= 순자산, $B = 10억 달러) · 가운데 = 그 시가총액을 오늘 환율로 바꾼 원화 · 아랫줄 = 거래대금 ($B)" : "윗줄 = 시가총액, 아랫줄 = 거래대금 (억원)"}</div>
    <div class="tbl-wrap"><table class="compact"><thead><tr><th style="text-align:left">종목명 <span class="src">업종</span></th><th style="line-height:1.35">${sth("p", "현재가")}<br>${sth("r", "등락률")}</th>${hasMa ? `<th style="text-align:center;white-space:normal;line-height:1.2">${sth("ma", "20일·20주<br>·200일선")}</th>` : ""}<th style="text-align:center">L 일봉 H</th><th style="line-height:1.35">${sth("cap", "시가총액")}<br>${sth("amt", "거래대금")}</th></tr></thead><tbody>
      ${R.map((r) => `<tr data-etf="${esc(r.c)}" class="${r.c === open ? "on" : ""}" onclick="etfPick('${esc(r.c)}')"><td style="text-align:left;white-space:normal;min-width:6em;line-height:1.3">${esc(r.n)}${r.sec ? `<br><span class="src">${esc(r.sec)}</span>` : ""}</td><td style="color:${cl(r.r)};line-height:1.35">${n(r.p, US ? 2 : 0)}<br><b>${r.r > 0 ? "+" : ""}${n(r.r, 2)}%</b></td>${hasMa ? `<td style="text-align:center;letter-spacing:3px;white-space:nowrap" title="${MAK.map(([k, l]) => `${l} ${r[k] == null ? "봉 모자람" : n(r[k], US ? 2 : 0)}`).join(" · ")}">${MAK.map(([k]) => ab(r, k)).join("")}</td>` : ""}<td style="text-align:center">${cnd(r)}</td><td style="line-height:1.35">${capCell(r)}</td></tr>`).join("")}
    </tbody></table></div>
    ${a2s.length ? `<div class="note src" style="margin-top:6px">💧 거래대금은 다른 ETF 가 1등인 업종: ${a2s.map((r) => `${esc(r.sec)} = ${esc(r.a2[1])} (${n(r.a2[2], 0)}억)`).join(" · ")}</div>` : ""}
    <div class="kidbox" style="margin-top:6px">🐣 업종마다 그 업종에서 <b>시가총액이 가장 큰 ETF</b> 하나씩이라 (사람들이 그 업종에서 가장 많이 담은 ETF), 오늘 돈이 어느 업종으로 갔는지 한눈에 보여요. <b>일봉</b>: 가운데 회색 세로선 = 어제 종가, 가로선 = 오늘 최저가 ~ 최고가, 네모 = 시가 → 종가 (빨강 = 시가보다 올라서 끝남, 파랑 = 내려서 끝남). 모든 줄이 같은 눈금 (어제 종가 ±${n(S, 1)}%).${hasMa ? `<br><b>세모 3개</b> = 지금 값이 차례로 <b>20일선</b>(한 달 흐름) · <b>20주선</b>(다섯 달 흐름) · <b>200일선</b>(1년 가까운 큰 흐름)보다 위면 <span style="color:var(--bad)">▲</span>, 아래면 <span style="color:var(--s1)">▼</span>예요. 세 개가 다 ▲ 면 짧게·길게 모두 오르는 흐름, 다 ▼ 면 모두 내리는 흐름이에요. <b>거래대금</b>이 클수록 그날 돈이 많이 오간 업종이에요.` : ""}</div>
    ${US ? cyberHTML(E.us) : ""}
    ${US ? `<div class="note src">고르는 법 = 업종마다 순자산이 가장 큰 ETF 하나 (11/30 손으로 고름 · ✏️ 내 차트 📊 지수·ETF 와 같은 목록) + 사이버보안 CIBR·BUG 둘 다 (사용자 12/6) · 자동으로 다시 고르지는 않아요 · 가격 = 야후 일봉 (분배금 안 뺀 실제 가격) · 시가총액 = 순자산 · 거래대금 = 그날 종가 × 거래량 · 둘 다 $B (10억 달러) · 원화 = 오늘 환율 ·비중 = 야후 위 10종목 · ${esc(E.updated_at || "")} · 매수·매도 추천 아님</div></div>` : `<div class="note src">고르는 법 (사용자 12/5) = 네이버 ETF 목록의 국내 업종·테마 ETF 중 업종 말이 이름에 든 것의 <b>시가총액 1등</b> (레버리지·인버스·커버드콜·해외 ETF 는 뺌) · 7일마다 다시 골라요 · 코스피200·코스닥150 은 늘 맨 앞 · 가격 = 네이버 · 시가총액·거래대금 = 억원 · 20주선 = 금요일 종가 20개 평균 (이번 주 포함) · 데이터 갱신 때마다 (장 마감 뒤 18:30 무렵 = 그날 종가) · ${esc(E.updated_at || "")} · 매수·매도 추천 아님</div></div>`}`;
}
/* ---------- 📡 신호 탭 🇰🇷 한국 / 🇺🇸 미국 (사용자 11/13) — 미국 = 빅테크 8곳 고점 대비 하락률 · 올해 수익률 (전달 그림 2장 본뜸, 매일) ← data/bigtech.json (collector/bigtech.py) ---------- */
let BIGT = null;
const BT_HL = "NVDA";  // 그림처럼 엔비디아만 파랑
function btBars(rows, key) {
  const W = 380, H = 230, N = rows.length, x0 = 4, bw = (W - 8) / N, vs = rows.map((r) => r[key]), mx = Math.max(0, ...vs), mn = Math.min(0, ...vs);
  const down = mx === 0, top = down ? 30 : 20, bot = H - (down ? 22 : 42), Y = (v) => top + ((mx - v) / (mx - mn || 1)) * (bot - top);
  let g = "";
  rows.forEach((r, i) => {
    const v = r[key], cx = x0 + bw * (i + 0.5), y = Y(v), hl = r.t === BT_HL;
    g += `<rect x="${cx - bw * 0.3}" y="${Math.min(y, Y(0))}" width="${bw * 0.6}" height="${Math.max(1.5, Math.abs(y - Y(0)))}" fill="${hl ? "var(--s1)" : "var(--ink-2)"}" fill-opacity="${hl ? 1 : 0.5}"><title>${esc(r.n)} ${v > 0 ? "+" : ""}${n(v, 1)}%</title></rect>`;
    g += `<text x="${cx}" y="${v >= 0 && !down ? y - 5 : y + 13}" text-anchor="middle" style="font-size:11px;font-weight:700;fill:${hl ? "var(--s1)" : "var(--ink)"}">${v > 0 ? "+" : ""}${n(v, 1)}%</text>`;
    g += `<text x="${cx}" y="${down ? 14 : H - 10}" text-anchor="middle" class="qx"${hl ? ' style="font-weight:700;fill:var(--s1)"' : ""}>${esc(r.n)}</text>`;
  });
  g += `<line x1="${x0}" x2="${W - 4}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--ink)" stroke-width="2"/>`;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="빅테크 ${key === "dd" ? "고점 대비 하락률" : "올해 수익률"}">${g}</svg>`;
}
// RSI(14) 칸: 30 아래 = 과매도 초록 · 70 위 = 과매수 빨강 (사용자 11/22 그림처럼) ← bigtech.py rsi (와일더 방식)
const rsiTd = (v) => `<td${v == null ? "" : v <= 30 ? ' style="background:color-mix(in srgb, var(--good) 22%, transparent);font-weight:700"' : v >= 70 ? ' style="background:color-mix(in srgb, var(--bad) 18%, transparent);font-weight:700"' : ""}>${v == null ? "-" : n(v, 1)}</td>`;
function rsiTbl(t, L, feat) {  // 🇺🇸 지수 ETF · AI 인프라 대장주 (그림 순서 그대로)
  if (!L?.length) return "";
  const sg = (v) => (v == null ? "-" : `${v > 0 ? "+" : ""}${n(v, 1)}%`), k = L.filter((r) => r.rsi != null && r.rsi <= 30).length;
  return `<div class="chart-title" style="margin-top:12px"><b>${t}</b> <span class="src">RSI 30 아래(과매도) <b>${L.length}개 중 ${k}개</b> · ${esc(L[0].date)} 종가</span></div>
    <div class="tbl-wrap"><table class="compact"><thead><tr><th style="text-align:left">종목</th>${feat ? '<th style="text-align:left">특징</th>' : ""}<th>올해</th><th>고점 대비</th><th>주간</th><th>RSI(14)</th></tr></thead><tbody>
    ${L.map((r) => `<tr><td style="text-align:left">${esc(r.n)} <span class="src">${esc(r.t)}</span></td>${feat ? `<td style="text-align:left" class="src">${esc(r.f || "")}</td>` : ""}<td>${sg(r.ytd)}</td><td>${sg(r.dd)}</td><td>${sg(r.wk)}</td>${rsiTd(r.rsi)}</tr>`).join("")}</tbody></table></div>`;
}
async function renderBigTech() {
  const el = $("#sigUS");
  try { BIGT = BIGT || await (await fetch("data/bigtech.json?t=" + Date.now(), { cache: "no-store" })).json(); } catch (_) { el.innerHTML = `<div class="empty">빅테크 자료는 다음 데이터 갱신 뒤에 보여요.</div>`; return; }
  const R = BIGT.rows || [], dd = [...R].sort((a, b) => b.dd - a.dd), yt = [...R].sort((a, b) => b.ytd - a.ytd), hl = R.find((r) => r.t === BT_HL), d = R[0]?.date || "";
  const pp = (a, b) => (a == null || b == null ? "" : `<span class="src">${a - b >= 0 ? "▲" : "▼"}${n(Math.abs(a - b), 1)}</span>`), sg = (v) => `${v > 0 ? "+" : ""}${n(v, 1)}%`;
  const rk = (L) => L.findIndex((r) => r.t === BT_HL) + 1;
  const card = (t, key, L, cap) => `<div class="card" style="margin-bottom:10px"><div class="chart-title" style="margin-top:0"><b>${t}</b> <span class="src">${esc(d)} 종가</span></div>${btBars(L, key)}<div class="src">${cap}</div></div>`;
  el.innerHTML = `${hl ? `<div class="kidbox" style="margin-bottom:10px">🐣 <b>엔비디아 고점 대비 ${sg(hl.dd)}</b> (${R.length}곳 중 ${R.length - rk(dd) + 1}번째로 많이 빠짐) · <b>올해 ${sg(hl.ytd)}</b> (${R.length}곳 중 ${rk(yt)}등). 막대가 아래로 길수록 많이 빠진 거예요. 미국장이 끝난 뒤 아침 갱신 때 매일 새로 계산해요.${hl.rsi != null ? `<br><b>RSI(14) ${n(hl.rsi, 1)}</b> — 최근 14일 동안 오른 폭과 내린 폭을 비교한 0~100 숫자예요. <b>30 아래(초록 칸)면 단기로 너무 많이 빠진 '과매도'</b>라 짧은 반등이 자주 나오지만, 큰 흐름이 바뀐다는 뜻은 아니에요 (11/22 전달 글: 기술적 반등은 가능하나 추세 반등까진 시간이 더 필요하다는 개인 의견).` : ""}</div>` : ""}
    ${card("📉 주요 빅테크 고점 대비 하락률", "dd", dd, "고점 = 상장 뒤 장중 최고가 (분할 반영)")}
    ${card("📈 주요 빅테크 올해 수익률", "ytd", yt, `작년 마지막 거래일 종가 대비${R.some((r) => r.base_n !== "작년 말 종가") ? ` · ${R.filter((r) => r.base_n !== "작년 말 종가").map((r) => `${esc(r.n)} = ${esc(r.base_n)} 대비`).join(" · ")}` : ""}`)}
    <div class="tbl-wrap"><table class="compact"><thead><tr><th style="text-align:left">회사</th><th>종가</th><th>고점 (날짜)</th><th>고점 대비</th><th>올해</th><th>주간</th><th>RSI(14)</th></tr></thead><tbody>
      ${dd.map((r) => `<tr${r.t === BT_HL ? ' style="font-weight:700"' : ""}><td style="text-align:left">${esc(r.n)} <span class="src">${esc(r.t)}</span></td><td>$${n(r.close, 2)}</td><td>$${n(r.hi, 2)} <span class="src">${esc(r.hi_d.slice(2).replace(/-/g, "/"))}</span></td><td>${sg(r.dd)} ${pp(r.dd, r.dd_prev)}</td><td>${sg(r.ytd)} ${pp(r.ytd, r.ytd_prev)}</td><td>${r.wk == null ? "-" : sg(r.wk)}</td>${rsiTd(r.rsi)}</tr>`).join("")}
    </tbody></table></div>
    ${rsiTbl("📊 주요 지수 ETF", BIGT.etf, false)}${rsiTbl("🏗 주요 AI 인프라 대장주", BIGT.ai, true)}
    <div class="note src">▲▼ = 전 거래일보다 몇 %p · 야후 일봉 · 매일 07:30 무렵 갱신 (${esc(BIGT.updated_at || "")}) · 11/12 종가로 전달받은 그림 숫자 16개가 모두 같았어요 · 11/22 전달 그림(11/21) 대비: AI 인프라 12곳·지수 3개는 모두 같음, S&P500 RSI(그림 31.6)·애플 RSI(53.0)·올해 테슬라(−14.7%)·엔비디아(−19.1%)는 그림과 다름 · 매수·매도 추천 아님</div>`;
}
document.addEventListener("click", (e) => {
  const b = e.target.closest(".sigmk button"); if (!b) return;
  document.querySelectorAll(".sigmk button").forEach((x) => x.classList.toggle("on", x === b));
  const us = b.dataset.mk === "US"; $("#sigKR").hidden = us; $("#sigUS").hidden = !us;
  if (us) renderBigTech();
});
// 📐 지표 (신호 탭 맨 위 '📐 지표' 단추, 사용자 12/2 "지표 탭 하나 만들고 ISM 제조업지수 트래킹 · 초등학생도 알게") — keychart.yaml macro (손으로 적는 칸)
const MAC_C = { good: "var(--good)", bad: "var(--bad)", warn: "var(--warn)" };
function macRuler(r) {  // 눈금자: 색 띠 = 구간 뜻, 굵은 줄 = 지금, ▼ = 과거 값
  const W = 320, x0 = 10, X = (v) => x0 + ((W - 2 * x0) * (Math.min(r.hi, Math.max(r.lo, v)) - r.lo)) / (r.hi - r.lo), xn = X(r.now);
  const z = r.zones.map(([a, b, t, k]) => `<rect x="${X(a)}" y="34" width="${X(b) - X(a) - 1}" height="14" rx="3" fill="${MAC_C[k]}" opacity=".45"/><text x="${(X(a) + X(b)) / 2}" y="62" text-anchor="middle" class="qx">${esc(t)}</text><text x="${X(a)}" y="74" text-anchor="${a === r.lo ? "start" : "middle"}" class="qx">${a}</text>`).join("");
  return `<div class="qp"><div class="qt"><b>${esc(r.t)}</b></div><svg viewBox="0 0 ${W} 78" role="img" aria-label="${esc(r.t)}">${z}<text x="${W - x0}" y="74" text-anchor="end" class="qx">${r.hi}</text>
    ${(r.marks || []).map((v) => `<text x="${X(v)}" y="32" text-anchor="middle" class="qx">▼</text>`).join("")}
    <line x1="${xn}" x2="${xn}" y1="20" y2="52" stroke="var(--ink)" stroke-width="3"/><text x="${xn}" y="14" text-anchor="${xn > W - 60 ? "end" : xn < 60 ? "start" : "middle"}" class="qv b" style="font-size:13px">지금 ${n(r.now, 1)}</text></svg>
    <div class="kidbox" style="margin:4px;font-size:13px">🐣 ${esc(r.cap || "")}</div></div>`;
}
function macLine(c) {  // 달별 선 + 기준선(50): 기준선 위 = 초록 점, 아래 = 빨강 점
  const M = c.m || [], N = M.length; if (N < 2) return "";
  const ms = M.map((_, i) => ymAdd(c.m0, i)), W = 320, x0 = 22, top = 24, bot = 132, lo = Math.min(...M, c.base) - 1.5, hi = Math.max(...M) + 1.5;
  const X = (i) => x0 + ((W - 2 * x0) * i) / (N - 1), Y = (v) => bot - ((v - lo) / (hi - lo)) * (bot - top), iMin = M.indexOf(Math.min(...M)), iMax = M.indexOf(Math.max(...M));
  const lbl = (i, up) => `<text x="${X(i)}" y="${Y(M[i]) + (up ? -8 : 16)}" text-anchor="${i > N - 3 ? "end" : "middle"}" class="qv${i === N - 1 ? " b" : ""}"${i === N - 1 ? ' style="font-size:13px"' : ""}>${n(M[i], 1)}</text>`;
  return `<div class="qp"><div class="qt"><b>달마다 제조업지수 <span class="src">${esc(ms[0].slice(2).replace("-", "."))} ~ ${esc(ms[N - 1].slice(2).replace("-", "."))} · 점을 누르면 숫자</span></b></div><svg viewBox="0 0 ${W} 152" role="img" aria-label="달마다 제조업지수">
    <rect x="${x0 - 8}" y="${top - 8}" width="${W - 2 * x0 + 16}" height="${Y(c.base) - top + 8}" fill="var(--good)" opacity=".07"/><rect x="${x0 - 8}" y="${Y(c.base)}" width="${W - 2 * x0 + 16}" height="${bot - Y(c.base) + 4}" fill="var(--bad)" opacity=".07"/>
    <line x1="${x0 - 8}" x2="${W - x0 + 8}" y1="${Y(c.base)}" y2="${Y(c.base)}" stroke="var(--ink-2)" stroke-dasharray="4 3"/><text x="${W - x0 + 6}" y="${Y(c.base) + 12}" text-anchor="end" class="qx">${c.base} = 경계선</text>
    <text x="${x0 - 6}" y="${top + 2}" class="qx" style="fill:var(--good-ink)">↑ 늘어나는 중</text><text x="${W - x0 + 6}" y="${bot}" text-anchor="end" class="qx" style="fill:var(--bad-ink)">↓ 줄어드는 중</text>
    <path d="${M.map((v, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(" ")}" fill="none" stroke="var(--ink)" stroke-width="2.5" stroke-linejoin="round"/>
    ${M.map((v, i) => `<circle cx="${X(i).toFixed(1)}" cy="${Y(v).toFixed(1)}" r="${i === N - 1 ? 4.5 : 2.5}" fill="${v >= c.base ? "var(--good)" : "var(--bad)"}"/>`).join("")}
    ${[...new Set([iMin, N - 1 - iMax > 6 ? iMax : N - 1, N - 1])].map((i) => lbl(i, i !== iMin)).join("")}
    ${ms.map((m, i) => (m.endsWith("-01") ? `<text x="${X(i)}" y="${bot + 16}" text-anchor="middle" class="qx">${esc(m.slice(2, 4))}년 1월</text>` : "")).join("")}
    ${tipCols(X, (W - 2 * x0) / (N - 1), 0, 152, ms.map((m, i) => `${m.slice(2, 4)}년 ${+m.slice(5)}월: ${n(M[i], 1)}${i ? ` (지난달보다 ${M[i] - M[i - 1] >= 0 ? "+" : ""}${n(M[i] - M[i - 1], 1)})` : ""}`))}</svg></div>`;
}
// 🌦 경제 날씨 4칸 (사용자 12/2 블룸버그 'ISM 신규주문 vs Prices Paid — ISM 만 보면 골디락스'): 이번 달이 최근 3달 평균보다 높나 낮나로 칸을 고름
function macWx(ch) {
  const [a, b] = ch.lines || [], av = (v) => (v.at(-2) + v.at(-3) + v.at(-4)) / 3;
  if (!a || !b || a.v.length < 4) return "";
  const ou = a.v.at(-1) > av(a.v), pu = b.v.at(-1) > av(b.v), ar = (x, v) => `${n(v.at(-1), 1)} <span class="src">(최근 3달 평균 ${n(av(v), 1)}보다 ${x ? "▲" : "▼"})</span>`;
  const C = [[1, 0, "🌤 골디락스", "주문 ↑ · 원가 ↓ — 장사는 잘되는데 물가는 얌전 (딱 좋은 날씨)"], [1, 1, "🔥 과열", "주문 ↑ · 원가 ↑ — 물가 걱정 → 금리 올릴까 걱정"],
    [0, 0, "🧊 식는 중", "주문 ↓ · 원가 ↓ — 경기가 식어 가요"], [0, 1, "⛈ 스태그플레이션", "주문 ↓ · 원가 ↑ — 제일 나쁜 날씨"]];
  return `<div class="qp"><div class="qt"><b>🌦 경제 날씨 4칸 — ISM 만 보면 지금은?</b></div>
    <div class="tiles" style="margin:6px 4px">${C.map(([o, p, t, s]) => { const on = !!o === ou && !!p === pu; return `<div class="tile" style="${on ? "outline:3px solid var(--ink);background:var(--good-bg)" : "opacity:.5"}"><div style="font-weight:700;font-size:15px">${t}${on ? " ← 지금" : ""}</div><div class="tl">${s}</div></div>`; }).join("")}</div>
    <div class="src" style="padding:0 4px">${esc(a.n)} ${ar(ou, a.v)} · ${esc(b.n)} ${ar(pu, b.v)}</div>
    <div class="kidbox" style="margin:4px;font-size:13px">🐣 원가 ${n(b.v.at(-1), 1)} 은 아직 50보다 한참 높아요 = 재료값이 '내려간' 게 아니라 '덜 빨리 오르는' 중이에요. 그리고 ISM 하나만 본 날씨예요 — 물가·일자리 숫자는 따로 봐야 해요.</div></div>`;
}
function macHTML(K) {
  const L = K.macro || [], li = (x) => `<li>${esc(x)}</li>`, today = new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 10), md = (d) => `${+d.slice(5, 7)}/${+d.slice(8)}`;
  const df = (a, b, w) => (b == null ? "" : `<div class="tl">${w} ${n(b, 1)} → <b style="color:${a > b ? "var(--good-ink)" : a < b ? "var(--bad-ink)" : "inherit"}">${a === b ? "같음" : `${a > b ? "▲" : "▼"}${n(Math.abs(a - b), 1)}`}</b></div>`);
  if (!L.length) return `<div class="empty">지표 자료는 다음 데이터 갱신 뒤에 보여요.</div>`;
  return L.map((c) => { const up = (c.m || []).filter((v, i, a) => a.slice(i).every((x) => x >= c.base)).length, mo = +c.ym.slice(5);
    return `<div class="card" id="kc-mac-${esc(c.id)}"><div class="chart-title" style="margin-top:0"><b>${esc(c.t)}</b> <span class="src">${esc(c.ym.slice(2, 4))}년 ${mo}월치 · ${md(c.d)} 발표${up > 1 ? ` · <b>${up}개월째 ${c.base} 위</b>` : ""}</span>
      ${c.next && today > c.next ? ` <span class="pill red">⏰ ${mo % 12 + 1}월치가 나왔을 때예요 — 아직 안 고침</span>` : ""}</div>
    <div class="kidbox" style="margin-bottom:8px">🐣 ${esc(c.kid || "")}</div>
    <div class="tiles t3">${(c.tiles || []).map((t) => `<div class="tile"><div class="tl">${esc(t.n)}</div><div class="tv">${n(t.v, 1)}</div>${df(t.v, t.est, "예상")}${df(t.v, t.prev, "지난달")}<div class="tl" style="margin-top:4px">${esc(t.say || "")}</div></div>`).join("")}</div>
    <div class="qgrid">${macLine(c)}${(c.charts || []).map((ch) => keyChart({ ...ch, q: ch.q || ch.lines[0].v.map((_, i) => ymAdd(c.m0, i).slice(2).replace("-", ".")) }) + (ch.wx ? macWx(ch) : "")).join("")}${(c.rulers || []).map(macRuler).join("")}</div>
    ${(c.story || []).length ? `<div class="chart-title"><b>📖 이번 달 이야기 — 쉽게</b></div><ul class="irl">${c.story.map(li).join("")}</ul>` : ""}
    ${(c.watch || []).length ? `<div class="kidbox" style="margin-top:6px">🔄 <b>다음 달에 볼 것</b><ul class="irl">${c.watch.map(li).join("")}</ul></div>` : ""}
    <div class="note src">${c.next ? `다음 발표: ${md(c.next)} 밤 12시쯤 (${mo % 12 + 1}월치) · ` : ""}출처: ${esc(c.src || "")} · 매수·매도 추천 아님</div></div>`; }).join("");
}
document.addEventListener("click", (e) => {
  const b = e.target.closest(".sigtop button"); if (!b) return;
  document.querySelectorAll(".sigtop button").forEach((x) => x.classList.toggle("on", x === b));
  const st = b.dataset.st, mac = st === "mac"; $("#sigMain").hidden = st !== "sig"; $("#sigMac").hidden = !mac; $("#sigEtfP").hidden = st !== "etf";
  if (mac) keyLoad().then((K) => { $("#sigMac").innerHTML = macHTML(K); });
});

// ⭐ 관심 밖 종목 (사용자 11/17, 리처드 번스타인 『소음과 투자』 "모두가 떠들 때가 아니라 아무 말도 없을 때가 기회") → 📡 신호 탭 맨 위 · 보유 → 관심 → 공동
//   한국 = 한경 공개 기업 리포트 6개월 개수 (rep_all.json, 매일) · 미국 = 야후 컨센서스 애널리스트 수 (n_anal) · 우선주는 보통주와 같아서 뺌
//   ⭐⭐ = 6개월 0개 (미국 5명 이하) · ⭐ = 3개 이하 또는 마지막 리포트 90일 넘음 (미국 10명 이하) · 🆕 = ⭐ 종목에 7일 안 새 리포트 (다시 관심 받기 시작)
/* ---------- 🏁 업종 시총 순위 (사용자 11/27, BRILLER '화장품 시총 변화' 글 + 구릴라님 관점: 업종 안 1등이 바뀌거나 밑에서 치고 올라오면 신호 · 시총이 업종보다 많이 빠지면 위험)
   data/sector_rank.json ← collector/sector_rank.py (차트 스캔, 평일 06:40·16:10) · 묶음 = config/sector_rank.yaml · 📡 신호 탭 카드 + 산업 탭 업종 칸 맨 위 + 🔔 새 소식 ---------- */
let SR = null;
async function srGet() { if (!SR) { try { SR = await (await fetch("data/sector_rank.json?t=" + Date.now(), { cache: "no-store" })).json(); } catch (_) { SR = {}; } } return SR; }
const SR_I = { up: "🟢", down: "🔴", king: "👑" }, srCap = (v) => (v >= 1e4 ? `${(v / 1e4).toFixed(1)}조` : `${Math.round(v).toLocaleString()}억`);
const srLi = (e, cut) => `<li${e.typ === "down" ? ' style="color:var(--bad-ink)"' : ""}>${SR_I[e.typ] || ""} ${esc(cut ? e.t.replace(new RegExp(`^${cut.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:? `), "") : e.t)}</li>`;
// 눈에 들어오게 (사용자 11/28 "시총이 얼마인지도 · 더 시각적으로"): 꼬리표 + 회사 이름 크게 + 시총 + 순위 칸 + 막대 2개 (이 회사 시총 변화 vs 업종 가운데)
const SR_P = { up: ["green", "🟢 치고 올라옴"], down: ["red", "🔴 업종보다 많이 빠짐"], king: ["yellow", "👑 1등 바뀜"] }, SR_H = { 5: "1주", 20: "1개월", 60: "3개월" };
function srVis(e, sec) {
  const r = (SR.sec || []).find((s) => s.n === sec)?.rows.find((x) => x.code === e.code), [pc, pl] = SR_P[e.typ] || ["", ""], mx = Math.max(Math.abs(e.p || 0), Math.abs(e.med || 0), 10);
  const bar = (v, lab, bold) => (v == null ? "" : `<div style="display:flex;align-items:center;gap:6px"><span class="src" style="width:5.5em;text-align:right">${lab}</span><span class="${kcol(v)}" style="display:inline-block;height:${bold ? 10 : 6}px;width:${Math.max(2, Math.round((Math.abs(v) / mx) * 110))}px;background:currentColor;border-radius:2px;opacity:${bold ? 1 : 0.45}"></span><${bold ? "b" : "span"} class="${kcol(v)}"${bold ? "" : ' style="font-size:12px"'}>${sg(v)}</${bold ? "b" : "span"}></div>`);
  const tail = e.typ === "down" ? (/·\s*([^·()]+에 밀림)\s*$/.exec(e.t) || [])[1] : (e.pass || []).length ? `${e.pass.join(", ")} 추월` : "";
  return `<div style="display:flex;flex-wrap:wrap;gap:4px 14px;align-items:center;padding:7px 0;border-top:1px solid var(--border)">
    <div style="flex:1 1 250px;min-width:0"><span class="pill ${pc}" style="font-size:12px">${pl}</span> <span class="src">${esc(sec)}</span><br>
      <b style="font-size:16px">${DASH.stocks.some((c) => c.code === e.code) ? `<a href="#stock/${esc(e.code)}">${esc(e.name)}</a>` : esc(e.name)}</b>${r ? ` <span style="white-space:nowrap">시총 <b>${srCap(r.cap)}</b></span>` : ""}
      <span style="white-space:nowrap;margin-left:4px">${e.rh !== e.r0 ? `<span class="src">${e.rh}위 →</span> ` : ""}<b style="font-size:15px">${e.r0}위</b>${e.rh > e.r0 ? ` <b style="color:var(--good-ink)">▲${e.rh - e.r0}</b>` : e.rh < e.r0 ? ` <b style="color:var(--bad-ink)">▼${e.r0 - e.rh}</b>` : ' <span class="src">(그대로)</span>'}</span>
      ${tail ? `<div class="src">${esc(tail)}</div>` : ""}</div>
    <div style="flex:0 1 250px">${bar(e.p, `${SR_H[e.h] || ""} 시총`, true)}${bar(e.med, "업종 가운데", false)}</div></div>`;
}
function srCard(s, open) {
  const mine = new Map(DASH.stocks.map((c) => [c.code, c.group || "보유"]));
  const dr = (r, h) => { const a = r[`r${h}`]; if (a == null) return "-"; const d = a - r.r0; return d > 0 ? `<b style="color:var(--good-ink)">▲${d}</b>` : d < 0 ? `<b style="color:var(--bad-ink)">▼${-d}</b>` : "–"; };
  const pp = (v) => (v == null ? "" : ` <span class="src">${v > 0 ? "+" : ""}${Math.round(v)}%</span>`);
  const [a, b] = s.rows, dn = s.ev.some((e) => e.typ === "down"), wv = SR.wt?.s?.[s.n], ws = wv && SR.wt.m.length >= 13 ? swStat(wv, SR.wt.m) : null;  // ⛰ 시장 안 비중 (자세한 건 신호 탭)
  return `<details class="card fvt" style="margin-top:8px"${open ? " open" : ""}><summary class="chart-title"><b>🏁 ${esc(s.n)} 시총 순위</b> <span class="src">1,000억 이상 ${s.n_all}곳 · ${esc(SR.date || "")}${ws ? ` · ⛰ 시장 안 비중 ${n(ws.now, 2)}% (3년 저점의 ${n(ws.x, 1)}배 · 6년 고점 ${n(ws.hi[0], 2)}%)` : ""}</span>${s.ev.length ? ` <span class="pill ${dn ? "red" : "green"}">바뀐 것 ${s.ev.length}</span>` : ""}</summary>
    ${s.ev.length ? s.ev.map((e) => srVis(e, s.n)).join("") : `<div class="note">1주·1개월 동안 10등 안 순서 변화 없음</div>`}
    <div class="tbl-wrap"><table class="compact" style="width:100%"><thead><tr><th>순위</th><th style="text-align:left">회사</th><th>시총</th><th>1주</th><th>1개월</th><th>3개월</th></tr></thead><tbody>
    ${s.rows.map((r) => `<tr${mine.has(r.code) ? ' style="background:var(--warn-bg)"' : ""}><td><b>${r.r0}</b></td><td style="text-align:left;white-space:nowrap">${mine.has(r.code) ? `<a href="#stock/${esc(r.code)}"><b>${esc(r.name)}</b></a> <span class="src">${esc(mine.get(r.code))}</span>` : esc(r.name)}</td><td style="min-width:5.5em">${srCap(r.cap)}<div style="height:5px;margin-left:auto;width:${Math.max(3, Math.round((r.cap / s.rows[0].cap) * 100))}%;background:var(--s1);border-radius:2px" title="1등 시총을 100으로 본 크기"></div></td>${[5, 20, 60].map((h) => `<td style="white-space:nowrap">${dr(r, h)}${pp(r[`p${h}`])}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
    <div class="note src">${a && b ? `1등 ${esc(a.name)} − 2등 ${esc(b.name)} = ${srCap(a.cap - b.cap)} 차이 · ` : ""}▲▼ = 그때보다 순위가 몇 칸 올랐나·내렸나 · 작은 % = 그 사이 시총 변화 · 그때 시총 = 지금 시총 × 그때 종가 ÷ 지금 종가 (그 사이 주식 수가 바뀌면 조금 달라요) · 노란 줄 = 우리 종목 · 네이버 증권 업종 기준 (묶음은 손으로 조정) · 신호일 뿐 사고팔 판단이 아니에요</div></details>`;
}
// 📊 업종 시총판 (사용자 12/2 MTS '화장품' 업종 화면: "보유 종목 업종은 10~15곳을 시총 순으로 한눈에 · 관심 업종도") — 보유 → 관심 → 공동, 업종마다 상자 하나
//   줄 = 순위 · 이름(1주 순위 ▲▼) · 오늘 등락률 · 작은 캔들 · 시총 · 우리 종목이 12등 밖이면 밑에 덧붙임 · 이미 앞 상자에 다 나온 우리 종목뿐이면 그 업종은 건너뜀
function srMini(k) {  // [전일 종가, 시가, 고가, 저가, 종가] · 점선 = 어제 종가
  if (!k) return "<span></span>";
  const [pc, o, h, l, c] = k, lo = Math.min(l, pc), hi = Math.max(h, pc), Y = (v) => (1 + (hi > lo ? ((hi - v) / (hi - lo)) * 14 : 7)).toFixed(1), col = c >= o ? "#d63b3b" : "#2f6fdb";
  return `<svg width="12" height="16" viewBox="0 0 12 16" aria-hidden="true"><line x1="0" x2="12" y1="${Y(pc)}" y2="${Y(pc)}" stroke="var(--muted)" stroke-dasharray="2 1" stroke-width=".8"/><line x1="6" x2="6" y1="${Y(h)}" y2="${Y(l)}" stroke="${col}"/><rect x="2.5" y="${Math.min(Y(o), Y(c))}" width="7" height="${Math.max(1, Math.abs(Y(o) - Y(c))).toFixed(1)}" fill="${col}"/></svg>`;
}
// 🔄 상자 아래 주간 순위 변화 (사용자 12/3 "며칠부터 며칠까지 일주일 · 이번 주가 금요일까지 안 끝났으면 지난주도 · 뭐가 올라갔는지 짧게 · 한 번 더 누르면 자세히")
//   ← sector_rank.json wk [[첫날, 끝날] 이번 주, 지난주] · 줄 w [이번 주 시작·지난주 시작 때 순위] · q [이번 주·지난주 시총 변화 %] (sector_rank.py weeks)
function srWeek(s, G, shown) {
  const W = SR.wk || [], md = (d) => `${+d.slice(5, 7)}/${+d.slice(8)}`;
  if (!W.length) return "";
  const mv = (i) => s.rows.map((r) => ({ r, a: r.w?.[i], b: i ? r.w?.[0] : r.r0, p: r.q?.[i] })).filter((x) => x.a && x.b && x.a !== x.b).sort((x, y) => x.b - y.b);
  const M = W.map((_, i) => mv(i)), ar = (x) => `<b style="color:var(${x.a > x.b ? "--good-ink" : "--bad-ink"})">${x.a > x.b ? "▲" : "▼"}${Math.abs(x.a - x.b)}</b>`;
  const lab = (i) => `${i ? "지난주" : "이번 주"} ${md(W[i][0])}~${md(W[i][1])}`, live = new Date(W[0][1]).getUTCDay() !== 5;  // 금요일 종가까지 나왔으면 이번 주는 끝
  // 짧은 줄 = 보이는 줄(12등 안 + 우리 종목) 가운데 올라간 회사 + 내려간 우리 종목 · 우리 종목 먼저
  const key = (i) => M[i].filter((x) => shown.has(x.r.code) && (x.a > x.b || G.has(x.r.code))).sort((x, y) => (G.has(y.r.code) - G.has(x.r.code)) || x.b - y.b);
  const one = (x) => `<span style="white-space:nowrap">${G.has(x.r.code) ? `<b>${esc(x.r.name)}</b>` : esc(x.r.name)} ${x.a}→${x.b}위 ${ar(x)}</span>`;
  const short = (i) => { const K = key(i); return `<b>${lab(i)}</b>${i === 0 && live ? ' <span class="src">(진행 중)</span>' : ""} ${K.length ? K.slice(0, 3).map(one).join(" · ") + (K.length > 3 ? ` <span class="src">외 ${K.length - 3}</span>` : "") : '<span class="src">순서 그대로</span>'}`; };
  const use = W.map((_, i) => i).filter((i) => i === 0 || live);  // 이번 주가 끝났으면 이번 주만
  if (!M.some((m) => m.length)) return `<div class="src" style="border-top:1px solid var(--border);padding:4px 8px">🔄 ${use.map(lab).join(" · ")} 순서 그대로</div>`;
  const pas = (x, m) => m.filter((y) => (x.a > x.b ? y.a < x.a && y.b > x.b : y.a > x.a && y.b < x.b)).map((y) => y.r.name).slice(0, 4);
  const li = (x, m) => { const p = pas(x, m); return `<li>${ar(x)} ${G.has(x.r.code) ? `<a href="#stock/${esc(x.r.code)}"><b>${esc(x.r.name)}</b></a>` : esc(x.r.name)} ${x.a}위 → <b>${x.b}위</b>${x.p != null ? ` <span class="${kcol(x.p)}">시총 ${sg(x.p)}</span>` : ""}${p.length ? ` <span class="src">· ${esc(p.join(", "))}${x.a > x.b ? " 추월" : "에 밀림"}</span>` : ""}</li>`; };
  const full = (i) => `<div style="margin-top:4px"><b>${lab(i)}</b> <span class="src">${M[i].length ? `바뀐 회사 ${M[i].length}곳` : "순서 그대로"}</span>${M[i].length ? `<ul class="irl" style="margin:2px 0">${[...M[i].filter((x) => x.a > x.b), ...M[i].filter((x) => x.a < x.b)].map((x) => li(x, M[i])).join("")}</ul>` : ""}</div>`;
  return `<details class="fvt" style="border-top:1px solid var(--border);padding:4px 8px;font-size:12.5px;line-height:1.5"><summary style="cursor:pointer">🔄 ${use.map(short).join("<br>")}</summary>${W.map((_, i) => full(i)).join("")}
    <div class="src">순위 = 그 주 마지막 종가 기준 (${s.rows.length}곳 안에서) · 시총 % = 그 주 동안 변화 · 위 = 올라간 회사, 아래 = 내려간 회사</div></details>`;
}
// 사용자 12/5 "급등락률을 일간 / 주간 / 월간 탭으로 · 기본은 일간" ← sector_rank.json rows d1 · p5 · p20
const SR_PD = [["d1", "일간"], ["p5", "주간"], ["p20", "월간"]];
document.addEventListener("click", (e) => { const b = e.target.closest(".srpsel button"); if (!b) return; const c = b.closest("[data-sp]"); c.dataset.sp = b.dataset.p; localStorage.setItem("sr:p", b.dataset.p); b.parentNode.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b)); });
function srBoard(R) {
  const KR = DASH.stocks.filter((c) => c.market !== "US"), G = new Map(KR.map((c) => [c.code, c.group || "보유"])), IX = new Map(KR.map((c, i) => [c.code, i])), GO = ["보유", "관심", "공동"];
  const S = (R.sec || []).map((s) => { const o = s.rows.filter((r) => G.has(r.code)); return { s, o, g: Math.min(9, ...o.map((r) => GO.indexOf(G.get(r.code)))), i: Math.min(...o.map((r) => IX.get(r.code))) }; })
    .filter((x) => x.g < 9).sort((a, b) => a.g - b.g || a.i - b.i), seen = new Set();
  const box = ({ s }) => {
    const top = s.rows.slice(0, 12), L = [...top, ...s.rows.slice(12).filter((r) => G.has(r.code))];
    const avg = (k) => { const d = top.filter((r) => r[k] != null), w = d.reduce((a, r) => a + r.cap, 0); return w ? d.reduce((a, r) => a + r.cap * r[k], 0) / w : null; };
    const pv = (f, dg) => `<span class="srp">${SR_PD.map(([k]) => { const v = f(k); return `<i data-p="${k}" class="${kcol(v)}">${v == null ? "-" : sg(v, k === "d1" ? dg : 1)}</i>`; }).join("")}</span>`;  // 일간·주간·월간 셋 다 넣고 단추(카드 data-sp)로 하나만 보임
    const row = (r, i) => { const g = G.get(r.code), a = r.w?.[0] ?? r.r5, d = a != null ? a - r.r0 : 0;
      return `${i === top.length ? '<div class="srb-r src" style="justify-content:center;display:block;text-align:center">⋯</div>' : ""}<div class="srb-r"${g ? ` style="background:var(${g === "보유" ? "--warn-bg" : "--surface-2"})"` : ""}><span class="src">${r.r0}</span><span class="srb-n">${g ? `<a href="#stock/${esc(r.code)}"><b>${esc(r.name)}</b></a>` : esc(r.name)}${d ? ` <b style="font-size:10px;color:var(${d > 0 ? "--good-ink" : "--bad-ink"})">${d > 0 ? "▲" : "▼"}${Math.abs(d)}</b>` : ""}</span>${pv((k) => r[k], 2)}${srMini(r.k)}<span>${srCap(r.cap)}</span></div>`; };
    return `<div class="srb-b"><div class="srb-h"><span>${esc(s.n)}</span><span style="font-size:13px">${pv(avg, 2)}</span></div>${L.map(row).join("")}${srWeek(s, G, new Set(L.map((r) => r.code)))}</div>`;
  };
  const grp = (g, open) => { const B = S.filter((x) => GO[x.g] === g && !x.o.every((r) => seen.has(r.code))); B.forEach((x) => x.o.forEach((r) => seen.add(r.code)));
    return B.length ? `<details class="fvt"${open ? " open" : ""}><summary class="chart-title"><b>${g === "보유" ? "💼 보유" : g === "관심" ? "⭐ 관심" : "🤝 공동"} 종목 업종 ${B.length}개</b> <span class="src">${B.map((x) => esc(x.s.n)).join(" · ")}</span></summary><div class="srb">${B.map(box).join("")}</div></details>` : ""; };
  const h = grp("보유", true) + grp("관심", false) + grp("공동", false);
  const sp = SR_PD.some(([k]) => k === localStorage.getItem("sr:p")) ? localStorage.getItem("sr:p") : "d1";
  return h ? `<div class="card" style="margin-bottom:10px" data-sp="${sp}"><div class="chart-title"><b>📊 업종 시총판 — 내 종목 업종을 시총 순으로</b> <span class="src">한국 · ${esc(R.date || "")} 종가 · 평일 아침·장 마감 뒤</span>
    <span class="seg srpsel" style="margin-left:6px">${SR_PD.map(([k, t]) => `<button data-p="${k}" class="${k === sp ? "on" : ""}">${t}</button>`).join("")}</span></div>${h}
    <div class="note src">줄 = 시총 순위 · 이름 옆 ▲▼ = 이번 주(지난주 마지막 종가 → 지금) 순위가 몇 칸 올랐나·내렸나 · 상자 아래 🔄 = 이번 주·지난주에 바뀐 순서 (누르면 자세히) · % = 등락률 (위 단추: 일간 = 그날 · 주간 = 최근 5거래일 · 월간 = 최근 20거래일 · 기본은 일간, 고른 것은 이 기기에 기억) · 작은 캔들 = 그날 시가·고가·저가·종가 (점선 = 전날 종가) · 업종 옆 % = 상자 안 12곳 시총 가중 평균 · 노란 줄 = 💼 보유 · 회색 줄 = ⭐ 관심·🤝 공동 (12등 밖이면 ⋯ 밑에) · 미국 종목·묶음에 없는 업종(정유·전력·지주 등)은 아직 없음 · 네이버 증권 업종 기준</div></div>` : "";
}
async function srSigHTML() {
  const R = await srGet(), S = R.sec || [];
  if (!S.length) return "";
  return [srBoard(R), swHTML(R) + await srSigBody(R, S)];  // [맨 위 시총판, 아래 ⛰·🏁] (사용자 12/3 "시총판을 제일 위로")
}
// ⛰ 업종 시총 비중 (사용자 12/3 유진 '주도업종 비중 급증 후유증': "산이 높으면 골이 깊다 — 업종마다 비중을 넣어 트래킹") ← sector_rank.json wt {m: [달], s: {묶음: [비중 %]}} (sector_rank.py wt_now · 옛날 달 = --backfill)
// 사용자 12/5 "비중 높은 쪽 먼저 · 그다음 특이점 표시 · 올해 6월부터 반도체 비중이 빠지는데 여태 통계를 보고 특이 구간 넘어갈 때 언급·표시 · 너무 과열된 것도 꼭 리스크 표시"
//   → 그 업종 달별 비중 전부의 평균·표준편차(σ)로 5칸 (sector_rank.py WZ 와 같은 칸 · 칸을 들고 나면 거기서 🔔 새 소식 한 줄) · 🔥 과열 = 평균+2σ 위 · ❄ 바닥권 = 평균−2σ 아래 · 3년 저점 2배(⛰)도 과열 리스크
const SW_Z = [[2, "🔥 과열"], [1, "높음"], [-1, "보통"], [-2, "낮음"], [-Infinity, "❄ 바닥권"]];
function swStat(v, m) {  // 지금 · 3년(36달) 저점 [값, 달] 과 그 배수 x · 온 기간 고점 [값, 달] 과 고점 대비 dd % · 평균 mu · σ sd · 칸 k · 마지막으로 칸이 바뀐 자리 ci 와 그 앞 칸 from · 고점이 몇 달 전 ago
  const P = v.map((a, i) => [a, m[i]]).filter((p) => p[0] != null), now = P.at(-1)[0], lo = P.slice(-37).reduce((a, b) => (b[0] < a[0] ? b : a)), hi = P.reduce((a, b) => (b[0] > a[0] ? b : a));
  const xs = P.map((p) => p[0]), mu = xs.reduce((a, b) => a + b, 0) / xs.length, sd = Math.sqrt(xs.reduce((a, b) => a + (b - mu) ** 2, 0) / xs.length);
  const zk = (a) => (sd ? SW_Z.findIndex(([t]) => (a - mu) / sd >= t) : 2), Z = v.map((a) => (a == null ? null : zk(a)));
  let ci = -1;
  for (let i = Z.length - 1; i > 0; i--) if (Z[i] != null && Z[i - 1] != null && Z[i] !== Z[i - 1]) { ci = i; break; }
  return { now, lo, hi, x: lo[0] > 0 ? now / lo[0] : 0, dd: hi[0] > 0 ? (now / hi[0] - 1) * 100 : 0, y1: v.at(-13), mu, sd, k: zk(now), ci, from: ci > 0 ? Z[ci - 1] : null, ago: m.length - 1 - m.indexOf(hi[1]) };
}
function swHTML(R) {
  const w = R.wt;
  if (!w || (w.m || []).length < 13) return "";
  const L = w.m.length, rows = Object.entries(w.s).filter(([, v]) => v.some((a) => a != null)).map(([nm, v]) => ({ nm, v, ...swStat(v, w.m) })).sort((a, b) => b.now - a.now);
  const pc = (v) => (v == null ? "-" : `${n(v, v < 10 ? 2 : 1)}%`), ym = (s) => `${s.slice(2, 4)}년 ${+s.slice(5)}월`, top = (r) => r.mu + 2 * r.sd, bot = (r) => r.mu - 2 * r.sd;
  const run = (r) => (r.ci > 0 ? L - r.ci : L), since = (r) => (r.ci > 0 ? ` (${ym(w.m[r.ci])}부터 ${run(r)}달째)` : "");
  const hot = rows.filter((r) => r.k === 0 || r.x >= 2), rec = rows.filter((r) => r.ci >= L - 3 && [r.k, r.from].some((k) => k === 0 || k === 4));
  const fall = rows.filter((r) => r.ago >= 1 && r.ago <= 12 && r.dd <= -10), cold = rows.filter((r) => r.k === 4);
  const spark = (v) => { const P = v.map((a, i) => [i, a]).filter((p) => p[1] != null), hi = Math.max(...P.map((p) => p[1])), lo = Math.min(...P.map((p) => p[1]));
    return `<svg width="64" height="26" viewBox="0 0 64 26" aria-hidden="true"><polyline fill="none" stroke="var(--ink)" stroke-width="1.3" points="${P.map(([i, a]) => `${(1 + (i / (v.length - 1)) * 62).toFixed(1)},${(24 - (hi > lo ? (a - lo) / (hi - lo) : 0.5) * 22).toFixed(1)}`).join(" ")}"/></svg>`; };
  const pills = (r) => `${r.k === 0 ? ' <span class="pill red" style="font-size:11px">🔥 과열 리스크</span>' : r.k === 4 ? ' <span class="pill" style="font-size:11px;color:#2f6fdb">❄ 바닥권</span>' : r.k === 1 ? ' <span class="pill yellow" style="font-size:11px">높음</span>' : ""}${r.x >= 2 ? ` <span class="pill ${r.k === 0 ? "yellow" : "red"}" style="font-size:11px">⛰ ${n(r.x, 1)}배${r.k === 0 ? "" : " · 과열 주의"}</span>` : ""}`;
  const sub = (r) => `평균 ${pc(r.mu)} · 과열선 ${pc(top(r))}${r.k === 0 ? ` (${n(r.now - top(r), 1)}%p 위${since(r)})` : r.k === 4 ? ` · 바닥선 ${pc(bot(r))}${since(r)}` : ""} · 3년 저점 ${pc(r.lo[0])} (${ym(r.lo[1])})${r.x >= 2 ? "" : ` 의 ${n(r.x, 1)}배`}`;
  const row = (r) => `<details class="swr"${r.k === 0 || r.x >= 2 ? ' style="border-left:4px solid var(--bad-ink)"' : ""}><summary><span><b>${esc(r.nm)}</b>${pills(r)}<br><span class="src">${sub(r)}</span></span><span><b>${pc(r.now)}</b><br><span class="src">1년 전 ${pc(r.y1)}</span></span><span><b class="${r.dd <= -30 ? "dn" : ""}">${r.dd > -0.5 ? "지금이 고점" : sg(r.dd, 0)}</b><br><span class="src">고점 ${pc(r.hi[0])}</span></span>${spark(r.v)}</summary>
    ${lineChart({ t: `${r.nm} 시가총액 비중 (%)`, why: `고점 ${pc(r.hi[0])} (${ym(r.hi[1])}) · 3년 저점 ${pc(r.lo[0])} (${ym(r.lo[1])}) · 지금 ${pc(r.now)} · 빨간 점선 = 과열선 (평균+2σ) · 회색 점선 = 평균 · 파란 점선 = 바닥선 (평균−2σ)`, labels: w.m,
      s: [{ n: "비중", v: r.v, col: "var(--s1)" }, { n: "과열선", v: r.v.map(() => top(r)), col: "#d03b3b", dash: 1, nolab: 1 }, { n: "평균", v: r.v.map(() => r.mu), col: "var(--muted)", dash: 1, nolab: 1 }, ...(bot(r) > 0 ? [{ n: "바닥선", v: r.v.map(() => bot(r)), col: "#2f6fdb", dash: 1, nolab: 1 }] : [])],
      fl: (x) => n(x, x < 10 ? 1 : 0), tick: (i) => (w.m[i].endsWith("-01") ? `'${w.m[i].slice(2, 4)}` : "") })}</details>`;
  return `<div class="card fvt" style="margin-bottom:10px"><div class="chart-title"><b>⛰ 업종 시가총액 비중 — 산이 높으면 골이 깊다</b> <span class="src">한국 · ${L}달 (${ym(w.m[0])}~) · 비중 큰 업종부터 · 이번 달 점은 평일 아침·장 마감 뒤 새로</span></div>
    <div class="kidbox" style="margin:4px 0;font-size:13px">🐣 한국 주식 시장 전체 몸값을 100으로 보면, 그 업종이 몇을 차지하는지예요. <b>비중이 큰 업종부터</b> 놓았어요. 그 업종이 그동안(${Math.round(L / 12)}년) 지낸 평균에서 <b>아주 멀리 올라가면 🔥 과열</b> (평균 + 2σ 위 — σ는 평소에 오르내리는 폭, 이 높이는 거의 오지 않는 자리예요), <b>아주 멀리 내려가면 ❄ 바닥권</b>이에요. 주도 업종이 되면 비중이 2~3배로 빠르게 커지고 그 뒤 크게 줄어든 적이 많아서, <b>3년 저점의 2배(⛰)</b>를 넘어도 과열 리스크로 봐요. 구간을 들고 나면 📢 로 알려 줘요 (🔔 새 소식에도).</div>
    <div class="note" style="border-left:4px solid var(--bad-ink);padding-left:8px">🔥 <b>과열 리스크</b> ${hot.length ? hot.map((r) => `<b>${esc(r.nm)}</b> ${pc(r.now)} <span class="src">(${[r.k === 0 ? `과열선 ${pc(top(r))} 위${since(r)}` : "", r.x >= 2 ? `3년 저점 ${pc(r.lo[0])}의 ${n(r.x, 1)}배` : ""].filter(Boolean).join(" · ")})</span>`).join(" · ") : '<span class="src">지금은 없어요</span>'}</div>
    ${(() => { const ch = (r) => `<b>${esc(r.nm)}</b> ${SW_Z[r.from][1]} → <b>${SW_Z[r.k][1]}</b> <span class="src">(${ym(w.m[r.ci])})</span>`, H = rec.filter((r) => r.k === 0 || r.from === 0), C = rec.filter((r) => !H.includes(r));  // 🔥 과열 칸 들고 남 = 굵은 줄 · ❄ 바닥권은 작게 (10~11월 반등 때 여러 업종이 한꺼번에 나옴)
      return (H.length ? `<div class="note">📢 <b>최근 3달 안에 🔥 과열 칸을 들고 남</b> ${H.map(ch).join(" · ")}</div>` : "") + (C.length ? `<div class="note src">📢 ❄ 바닥권을 들고 남 (최근 3달) ${C.map(ch).join(" · ")}</div>` : ""); })()}
    ${fall.length ? `<div class="note">📉 <b>고점에서 내려오는 중</b> <span class="src">(12달 안에 찍은 고점보다 10% 넘게 줄어듦)</span> ${fall.map((r) => `<b>${esc(r.nm)}</b> ${ym(r.hi[1])} ${pc(r.hi[0])} → ${pc(r.now)} (${sg(r.dd, 0)})${r.k === 0 ? ` <span class="src">— 아직 과열 칸 · 과열선 ${pc(top(r))}까지 ${n(r.now - top(r), 1)}%p 남음, 그 아래로 내려가면 📢</span>` : ""}`).join(" · ")}</div>` : ""}
    ${cold.length ? `<div class="note">❄ <b>바닥권</b> <span class="src">(평균−2σ 아래)</span> ${cold.map((r) => `<b>${esc(r.nm)}</b> ${pc(r.now)}`).join(" · ")}</div>` : ""}
    <div class="note src">과거 봉우리 (유진투자증권, 코스피 기준): 06~08년 중국·원자재 16.2% → 30.6% · 11~12년 차화정 12.5% → 27.9% · 21~22년 2차전지 9.6% → 26.5% — 모두 2~3배로 커진 뒤 크게 줄었어요 (자세한 건 🧩 패턴 탭)</div>
    <div class="swh src"><span>업종 (누르면 ${Math.round(L / 12)}년 그림)</span><span>지금 비중</span><span>고점 대비</span><span>흐름</span></div>${rows.map(row).join("")}
    <div class="note src">비중 = 묶음 시총 ÷ 1,000억 이상 ${w.n || ""}종목 시총 (코스피 + 코스닥, 우선주 포함) · 옛날 달 = 지금 시총 × 그달 종가 ÷ 지금 종가 (그 사이 새로 찍거나 없앤 주식·없어진 회사는 반영 못 해요 — 큰 흐름만) · 평균·σ = 그 업종 ${L}달 값 전부로 (지금 오른 몫도 들어가 있어요) · 유진 그림은 코스피만 보고 묶음도 달라서 숫자가 조금 달라요 (유진 반도체 63% ↔ 우리 고점 ${pc(rows.find((r) => r.nm === "반도체")?.hi[0])}) · '반도체 소부장'은 '반도체' 안에, 원전·건설은 서로 겹쳐요 · 묶음 = config/sector_rank.yaml · 신호일 뿐 사고팔 판단이 아니에요</div></div>`;
}async function srSigBody(R, S) {
  const mine = new Set(DASH.stocks.map((c) => c.code)), all = S.flatMap((s) => s.ev.map((e) => ({ ...e, sec: s.n })));
  const ours = all.filter((e) => mine.has(e.code)), today = (R.log || []).filter((e) => e.d === R.date && !e.seed);
  const cnt = (t) => all.filter((e) => e.typ === t).length;
  return `<div class="card" style="margin-bottom:10px"><div class="chart-title"><b>🏁 업종 시총 순위 변화 — 1주·1개월</b> <span class="src">${S.length}개 업종 · 1,000억 이상 · ${esc(R.date || "")} · 평일 아침·장 마감 뒤</span></div>
    <div class="kidbox" style="margin:4px 0;font-size:13px">🐣 같은 업종 안에서 회사 몸값(시가총액) 순서가 바뀌면, 돈이 그 회사 쪽으로 옮겨 간다는 신호예요. <b>👑 1등이 바뀜</b>·<b>🟢 밑에서 치고 올라옴</b>(10등 안)은 눈여겨보고, <b>🔴 업종보다 많이 빠짐</b>(5% 넘게, 업종 가운데보다 1주 10%p·1개월 15%p 더)은 무슨 일인지 꼭 확인해요.</div>
    <div class="note">👑 ${cnt("king")} · 🟢 ${cnt("up")} · 🔴 ${cnt("down")}${today.length ? ` · 오늘 새로 ${today.length}건` : ""}</div>
    ${ours.length ? `<div class="src" style="margin-top:6px">굵은 막대 = 이 회사 시총 변화 · 옅은 막대 = 같은 업종 가운데 회사</div>` + ((gi) => ["보유", "관심", "공동"].map((g) => { const L = ours.filter((e) => grp(DASH.stocks.find((c) => c.code === e.code)) === g);  // 사용자 12/3 "보유가 맨 위, 그 밑에 관심 — 섞지 말 것" · 12/5 "보유·관심 사이 간격" = 두 번째 묶음부터 굵은 선
      return L.length ? `<div style="${gi++ ? "margin-top:26px;padding-top:14px;border-top:3px solid var(--border)" : "margin-top:8px"}"><b style="font-size:17px">${FG[g]} 종목</b> <span class="src">${L.length}건</span>${L.map((e) => srVis(e, e.sec)).join("")}</div>` : ""; }).join(""))(0) : ""}
    <details class="fvt"${ours.length ? "" : " open"}><summary class="chart-title">업종마다 바뀐 것 (${all.length}건)</summary>${S.filter((s) => s.ev.length).map((s) => `<div style="margin-top:10px"><b>${esc(s.n)}</b>${s.ev.map((e) => srVis(e, s.n)).join("")}</div>`).join("")}</details>
    <details class="fvt"><summary class="chart-title">업종별 순위표 (${S.length}개) — 눌러서 보기</summary>${S.map((s) => srCard(s, false)).join("")}</details>
    <div class="note src">산업 탭 업종 칸 맨 위에도 같은 표 · 새로 바뀐 것은 🔔 새 소식에도 올라가요 · 묶음 = config/sector_rank.yaml (네이버 증권 업종 + 손으로 더하고 뺌)</div></div>`;
}
async function quietHTML() {
  const R = (await repAllGet()).rows || [], today = kstToday(), cnt = {}, lastD = {}, G = { 보유: 0, 관심: 1, 공동: 2 };
  for (const [d, code] of R) { cnt[code] = (cnt[code] || 0) + 1; if (!lastD[code] || d > lastD[code]) lastD[code] = d; }
  const rows = DASH.stocks.filter((c) => !PREF_COMMON[c.code] && (c.market === "KR" || c.n_anal != null)).map((c) => {
    const kr = c.market === "KR", k = kr ? cnt[c.code] || 0 : c.n_anal, ld = kr ? lastD[c.code] : null, dd = ld ? Math.round((Date.parse(today) - Date.parse(ld)) / 864e5) : null;
    return { c, kr, k, ld, dd, star: kr ? (k === 0 ? 2 : k <= 3 || dd > 90 ? 1 : 0) : k <= 5 ? 2 : k <= 10 ? 1 : 0 };
  }).sort((a, b) => b.kr - a.kr || (a.kr ? (a.ld || "").localeCompare(b.ld || "") : a.k - b.k));  // 사용자 12/5 "마지막 리포트가 가장 먼 순서 — 그래야 관심에서 멀어진 것" (리포트 6개월 없음이 맨 위 · 미국은 리포트 날짜가 없어 애널리스트 적은 순으로 밑에)
  if (!rows.length) return "";
  const tr = (r) => `<tr${r.star ? ' style="background:var(--warn-bg)"' : ""}><td>${esc(r.c.group || "")}</td><td style="text-align:left;white-space:nowrap">${"⭐".repeat(r.star)} <a href="#stock/${esc(r.c.code)}">${esc(r.c.name)}</a>${r.star && r.dd != null && r.dd <= 7 ? ' <span class="pill red">🆕 리포트 다시 나옴</span>' : ""}</td>
    <td><b>${r.kr ? `${r.k}개` : `${r.k}명`}</b></td><td class="src">${r.kr ? (r.ld ? `${r.ld.slice(2).replace(/-/g, ".")} (${r.dd}일 전)` : "6개월 없음") : "애널리스트 수"}</td><td>${hi1(r.c)}</td></tr>`;
  const hi1 = (c) => { const v = (c.chart?.close || []).filter((x) => x > 0), h = v.length ? Math.max(...v) : 0; return h && c.price ? pct((c.price / h - 1) * 100, 0) : "-"; };  // 1년 고점 대비 (사상 최고가는 2000년대 옛 고점이 섞여서 안 씀)
  const th = `<thead><tr><th>묶음</th><th style="text-align:left">종목</th><th>리포트<br><span class="src">6개월</span></th><th>마지막 리포트</th><th>1년 고점<br>대비</th></tr></thead>`;
  const S = rows.filter((r) => r.star), med = [...rows.filter((r) => r.kr).map((r) => r.k)].sort((a, b) => a - b), md = med[Math.floor(med.length / 2)];
  return `<div class="card" style="margin-bottom:10px"><div class="chart-title"><b>⭐ 관심 밖 종목 — 리포트가 거의 안 나오는 내 종목</b> <span class="src">${S.length}곳 · 마지막 리포트가 오래된 순 · 매일</span></div>
    <div class="kidbox" style="margin:4px 0;font-size:13px">🐣 리처드 번스타인 『소음과 투자』: 다들 무섭다고 떠들 때보다, <b>아무도 말하지 않을 때</b>가 기회일 수 있어요. 인기 종목은 알려진 정보가 이미 주가에 들어가 있거든요. 리포트가 끊긴 종목은 값이 내릴 만큼 내린 뒤, 리포트가 다시 나오기 시작할 때(🆕) 그게 주가에 반영되는 흐름을 보려는 칸이에요.</div>
    ${S.length ? `<div class="tbl-wrap"><table class="compact" style="width:100%">${th}<tbody>${S.map(tr).join("")}</tbody></table></div>` : `<div class="note">지금 ⭐ 종목 없음</div>`}
    <details class="fvt"><summary class="chart-title">전체 순위 (${rows.length}곳 · 마지막 리포트가 오래된 순 · 우리 한국 종목 리포트 가운데값 ${md ?? "-"}개)</summary><div class="tbl-wrap"><table class="compact" style="width:100%">${th}<tbody>${rows.map(tr).join("")}</tbody></table></div></details>
    <div class="note src">⭐⭐ = 6개월 리포트 0개 (미국은 애널리스트 5명 이하) · ⭐ = 3개 이하 또는 마지막 리포트가 90일 넘음 (미국 10명 이하) · 🆕 = ⭐ 종목에 7일 안 새 리포트 · 한국 = 한경 컨센서스 공개 기업 리포트 (모든 증권사 리포트가 다 올라오진 않아 실제보다 적게 셈) · 우선주는 보통주와 같아서 뺌 · 관심 밖 = 살펴볼 후보이지 사고팔 판단이 아니에요</div></div>`;
}
/* ---------- PBR 계산기 (📡 신호 탭 아래쪽) ---------- */
let PBR = null;
/* ---------- 📊 데이터 추세판 (사용자 11/18: "달마다 나오는 자료를 막대·선으로 — 추세가 살아있나, 꺾여서 완만해졌나 · 신호 탭에 일주일치 · 보유 먼저")
   📡 신호 탭 맨 위 + 🏭 산업 탭 업종 이름 아래 신호등 + 🔋 ESS 카드 (data/ess.json ← collector/ess.py, 하나증권 월간)
   규칙: 최근 3개월 합의 전년 대비 증가율 A, 그 앞 3개월의 증가율 B → A ≤ 0 🔴 꺾임 · B − A 가 5%p 와 B 의 20% 보다 크면 🟡 완만해짐 · 그 밖 🟢 살아있음 ---------- */
let ESS = null;
async function essGet() { if (!ESS) { try { ESS = await (await fetch("data/ess.json?t=" + Date.now(), { cache: "no-store" })).json(); } catch (_) { ESS = {}; } } return ESS; }
const openUp = (el) => { for (let p = el; p; p = p.parentElement) if (p.tagName === "DETAILS") p.open = true; };  // 접힌 칸 안으로 바로가기할 때 바깥 칸부터 엶
const TR_L = { g: ["🟢", "추세 살아있음"], y: ["🟡", "완만해짐 (늘지만 느려짐)"], r: ["🔴", "꺾임 (1년 전보다 줄거나 제자리)"] };
function trendOf(M) {
  const L = Object.keys(M || {}).filter((k) => M[k] != null).sort().at(-1);
  if (!L) return null;
  const sum = (end, c) => { let s = 0; for (let i = 0; i < c; i++) { const v = M[ymAdd(end, -i)]; if (v == null) return null; s += v; } return s; };
  const g = (end, c) => { const a = sum(end, c), b = sum(ymAdd(end, -12), c); return a != null && b > 0 ? (a / b - 1) * 100 : null; };
  const g3 = g(L, 3), g3p = g(ymAdd(L, -3), 3);
  return { L, v: M[L], yoy: g(L, 1), g3, g3p, g3s: (ym) => g(ym, 3), yoys: (ym) => g(ym, 1),
    k: g3 == null ? null : g3 <= 0 ? "r" : g3p != null && g3p - g3 > Math.max(5, Math.abs(g3p) * 0.2) ? "y" : "g" };
}
const essM = (r) => Object.fromEntries((ESS?.m?.[r] || []).map(([d, a, b]) => [d, +(a + b).toFixed(1)]));  // Grid + BTM
// 지표 목록: sec = 산업 탭 칸 이름 · rel/codes = 이 숫자와 이어진 우리 종목 (보유 > 관심 > 공동 순서용) · day = 숫자가 나온 날 (7일 안이면 🆕)
function trendRows() {
  const gOf = (r) => ["보유", "관심", "공동"].find((g) => DASH.stocks.some((s) => grp(s) === g && (r.codes ? r.codes.includes(s.code) : r.rel.test(s.industry || "")))) || "";
  const E = (k, t, kind, key, sec, rel, go) => {
    const M = Object.fromEntries(Object.entries(EXP?.[kind]?.[key] || {}).map(([m, v]) => [m, v == null ? null : v / 100])), d = EXP?.seen?.[kind]?.[Object.keys(M).sort().at(-1)];  // 백만$ → 억$
    return { k, t, u: "억$", M, sec, rel, day: d > "2001" ? d : "", src: "관세청 수출 (달마다)", go };
  };
  const es = (k, t, r) => ({ k, t, u: "GWh", d: 1, M: essM(r), sec: "🔋 2차전지·ESS", rel: /2차전지|ESS/, day: ESS?.rep?.d || "", src: "하나증권 ESS 월간 (원자료 Benchmark)", go: ["#industry", "ess"] });
  // ✈️ 외국인·중국인 입국 (사용자 11/26 "인바운드·중국인 입국자 트래킹") — data/tour_nat.json 매일 확인, 숫자는 다음 달 하순에 한 번 · 자세한 그림 = 롯데쇼핑 상세 📦 칸
  const tn = (k, t, key) => { const M = Object.fromEntries(Object.entries(TN?.nat?.[key] || {}).map(([m, v]) => [m, v / 1e4])), d = TN?.seen?.[Object.keys(M).sort().at(-1)];
    return { k, t, u: "만 명", M, sec: "🏬 백화점", codes: Object.keys(EXPW).filter((c) => EXPW[c].includes("tour")), day: d > "2001" ? d : "", src: "관광지식정보시스템 국적별 입국 (원자료 법무부)", go: ["#stock/023530", "expw"], long: 1 }; };
  return [es("ess", "세계 ESS 새 설치량", "글로벌"), es("ess-na", "북미 ESS 새 설치량", "북미"), tn("in", "외국인 입국 (인바운드)", "전체"), tn("in-cn", "중국인 입국", "중국"),
    E("mem", "메모리 반도체 수출", "tech", "메모리", "💾 반도체", /반도체/, ["#industry", "exp-tech"]),
    E("ramen", "라면 수출", "ramen", "전체", "🍜 라면·음식료", /음식료/, ["#exports", "xp-ramen"]),
    E("cos", "화장품 수출", "cosmetics", "전체", "💄 화장품", /화장품/, ["#exports", "xp-cosmetics"]),
    // 승용차 수출은 뺌 (사용자 11/28 "빼도 될 것 같아") — 현대차·기아 세계 판매가 같은 이야기 · 산업 탭 🚗 그림은 그대로
    ...(AUTOS?.cars || []).map((c) => ({ k: `auto-${c.code}`, t: `${c.name} 세계 판매`, u: "만 대", M: Object.fromEntries(c.months.map((r) => [r[0], r[4] == null ? null : r[4] / 1e4])), sec: "🚗 자동차", codes: [c.code],
      day: c.last?.date || "", src: "DART 월 판매 공시", go: ["#industry", "exp-car"] })),
    E("tr", "초고압변압기 수출", "power", "초고압변압기", "⚡ 전력기기", /전력/, ["#industry", "exp-power"]),
    E("mlcc", "MLCC 수출", "tech", "MLCC", "🧱 기판·CCL", /전자부품|기판/, ["#industry", "exp-tech"]),
    E("bat", "2차전지 수출", "tech", "2차전지", "🔋 2차전지·ESS", /2차전지/, ["#industry", "exp-tech"]),
    // 🪨 탄산리튬 값 (사용자 12/5 "2차전지 수출뿐만 아니라 리튬값도 추세판에") ← data/lithium.json 매일 종가 → 달 평균 (이번 달은 지금까지 평균) · 매일 바뀌어서 🆕 나온 날은 안 붙임
    { k: "li", t: "탄산리튬 값 (달 평균)", u: "만 위안/톤", d: 1, M: (() => { const by = {}; (LI?.d || []).forEach(([d, v]) => { (by[d.slice(0, 7)] ||= []).push(v); }); return Object.fromEntries(Object.entries(by).map(([m, a]) => [m, a.reduce((x, y) => x + y, 0) / a.length / 1e4])); })(),
      sec: "🔋 2차전지·ESS", rel: /2차전지/, day: "", src: `${LI?.src || "광저우선물거래소 탄산리튬 선물"} · 달마다 평균 (이번 달은 지금까지)`, go: ["#industry", "ess"] },
    // 🇪🇺 유럽 7개국 BEV (사용자 12/8) ← keychart.yaml 자동차 'eu-bev' 카드 (손으로 · 앞쪽 1년은 거꾸로 계산한 값이라 증가율 기준으로만)
    ...[Object.values(KEYC?.industry || {}).flatMap((g) => g.cards || []).find((c) => c.id === "eu-bev")?.charts?.find((x) => x.kind === "mq")].filter(Boolean).map((ch) => ({ k: "eu-bev", t: "유럽 7개국 전기차(BEV) 판매", u: "만 대", d: 1,
      M: Object.fromEntries(Object.entries(mqSum(ch)).map(([m, v]) => [m, v == null ? null : v / 1e4])), sec: "🚗 자동차", rel: /자동차|2차전지/, day: ch.day || "", src: "각국 자동차 협회 (미래에셋 김진석 글, 손으로)", go: ["#industry", "eu-bev"] })),
  ].map((r) => ({ ...r, g: gOf(r), s: trendOf(r.M) })).filter((r) => r.s?.k);
}
const trDec = (v) => (v >= 100 ? 0 : v >= 10 ? 1 : 2);
// 최근 13개월 막대 + 위쪽 선 = 최근 3개월 합의 전년 대비 (신호와 같은 숫자) · bars 를 주면 쌓은 막대 (ESS Grid·BTM)
function trendChart(r, bars) {
  const ms = Array.from({ length: 13 }, (_, i) => ymAdd(r.s.L, i - 12)), v = ms.map((m) => r.M[m] ?? null);
  return keyChart({ t: `${r.t} — 최근 13개월`, q: ms.map((m) => `${m.slice(2, 4)}.${+m.slice(5)}`), bars: bars ? bars(ms) : [{ n: r.t, v }], u: r.u, d: r.d ?? trDec(Math.max(...v.map((x) => x || 0))), every: 3,
    col: ["var(--s1)", "var(--s3)"], pct: { n: "최근 3개월 합의 전년 대비", v: ms.map((m) => r.s.g3s(m)) } });
}
// 긴 흐름 선 (사용자 11/26 '한국 인바운드 추이' 선 그림 "이렇게 선으로 봐도 좋네"): 자료가 있는 첫 달부터 달마다 — long 을 준 줄만 (✈️ 입국)
function trendLong(r) {
  const ms = []; for (let m = Object.keys(r.M).sort()[0]; m <= r.s.L; m = ymAdd(m, 1)) ms.push(m);
  return `<div style="max-width:680px;margin-top:6px">${lineChart({ t: `${r.t} — ${ms[0].slice(0, 4)}년부터 달마다 (${r.u})`, labels: ms, zero: true, tick: (i) => (ms[i].endsWith("-01") && +ms[i].slice(0, 4) % 2 === 0 ? `'${ms[i].slice(2, 4)}` : ""),
    fl: (v) => n(v, r.d ?? trDec(r.s.v)), s: [{ n: r.t, v: ms.map((m) => r.M[m] ?? null), col: "var(--s1)" }] })}</div>`;
}
const trChg = (s) => (s.g3p != null && s.g3 != null ? s.g3 - s.g3p : 0);  // 사용자 12/5 "추세판은 데이터 변화가 가장 큰 것을 맨 위 + 음영으로 바로 보이게"
function trendRow(r, isNew) {
  const s = r.s, [ic, lab] = TR_L[s.k], ms = Array.from({ length: 12 }, (_, i) => s.yoys(ymAdd(s.L, i - 11))), mx = Math.max(10, ...ms.map((x) => Math.abs(x || 0)));
  const spark = `<svg viewBox="0 0 120 24" style="width:96px;height:20px;float:right" role="img" aria-label="최근 12개월 전년 대비"><line x1="0" x2="120" y1="12" y2="12" stroke="var(--axis)"/>${ms.map((x, i) => (x == null ? ""
    : `<rect class="${kcol(x)}" fill="currentColor" x="${i * 10 + 1}" y="${x >= 0 ? 12 - (x / mx) * 11 : 12}" width="8" height="${Math.max(1, (Math.abs(x) / mx) * 11)}"/>`)).join("")}</svg>`;
  const ch = trChg(s), big = Math.abs(ch) >= 10, chP = big ? ` <span class="pill ${ch > 0 ? "kup b5u" : "kdn b5d"}" style="font-weight:700">${ch > 0 ? "📈 빨라짐" : "📉 느려짐"} ${sg(ch, 0).replace("%", "%p")}</span>` : "";
  return `<details class="fvt" style="border-top:1px solid var(--border);padding:8px ${big ? "6px" : "0"}${big ? `;background:${ch > 0 ? "rgba(214,59,59,.08)" : "rgba(47,111,219,.09)"};border-left:4px solid ${ch > 0 ? "var(--bad-ink)" : "#2a5fb0"}` : ""}"><summary style="cursor:pointer">${spark}<b>${ic} ${esc(r.t)}</b>${chP}${r.g ? ` <span class="src">${FG[r.g]}</span>` : ""}${isNew ? ` <span class="pill red">🆕 ${+r.day.slice(5, 7)}/${+r.day.slice(8)} 나옴</span>` : r.day ? ` <span class="src">· ${+r.day.slice(5, 7)}/${+r.day.slice(8)} 나옴</span>` : ""}
    <div class="src" style="margin-top:2px">${s.L.slice(2, 4)}년 ${+s.L.slice(5)}월 <b>${n(s.v, r.d ?? trDec(s.v))}${esc(r.u)}</b> · 1년 전보다 <b class="${kcol(s.yoy)}">${sg(s.yoy)}</b> · 최근 3개월 <b class="${kcol(s.g3)}">${sg(s.g3)}</b>${s.g3p != null ? ` (그 앞 3개월 ${sg(s.g3p)})` : ""} → <b>${lab}</b></div></summary>
    ${r.k === "in" ? tourDash() : ""}${trendChart(r)}${r.long ? trendLong(r) : ""}<div class="note src">출처: ${esc(r.src)}${r.day ? ` · ${esc(r.day)} 나옴` : ""} · <a href="${r.go[0]}" ${r.go[1] === "expw" ? `onclick="GOTO='expw'"` : `data-kc="${esc(r.go[1])}"`}>자세한 그림 →</a></div></details>`;
}
async function trendBoardHTML(onlyNew = false) {  // (trendHTML 은 종목 상세의 다른 함수 — 이름 겹치지 않게) · onlyNew = 🌐 전체 탭: 최근 7일 새 숫자 줄만
  await essGet();
  if (!EXP) { try { EXP = await (await fetch("data/exports.json?t=" + Date.now(), { cache: "no-store" })).json(); } catch (_) { EXP = {}; } }
  if (!AUTOS) { try { AUTOS = await (await fetch("data/autosales.json?t=" + Date.now(), { cache: "no-store" })).json(); } catch (_) { AUTOS = {}; } }
  const today = kstToday(), isNew = (r) => !!r.day && (Date.parse(today) - Date.parse(r.day)) / 864e5 <= 7, GO = { 보유: 0, 관심: 1, 공동: 2, "": 3 };
  await liGet();
  await keyLoad();  // 🇪🇺 유럽 BEV 줄 = keychart.yaml 'eu-bev' 카드 숫자
  const rows = trendRows().sort((a, b) => Math.abs(trChg(b.s)) - Math.abs(trChg(a.s)) || (b.day || "").localeCompare(a.day || "") || GO[a.g] - GO[b.g]), cnt = (k) => rows.filter((r) => r.s.k === k).length, nw = rows.filter(isNew);
  if (onlyNew) return nw.length ? `<h3>📊 새로 나온 달별 숫자 <span class="src">최근 7일 · 📡 신호 탭 추세판에서 · 줄을 누르면 막대</span></h3><div class="card" style="margin-bottom:14px">${nw.map((r) => trendRow(r, true)).join("")}</div>` : "";
  if (!rows.length) return leadHTML(null, true);
  return `<h3 style="margin-top:0">📊 데이터 추세판 <span class="src">달마다 나오는 숫자 ${rows.length}개 — 추세가 살았나, 꺾였나</span></h3><div class="card" style="margin-bottom:14px">
    <div class="kidbox" style="margin-top:0">🐣 🟢 살아있음 ${cnt("g")}개 · 🟡 완만해짐 ${cnt("y")}개 · 🔴 꺾임 ${cnt("r")}개 · ${nw.length ? `🆕 최근 7일에 새로 나온 숫자 ${nw.length}개가 맨 위 (${nw.map((r) => esc(r.t)).join(", ")})` : "최근 7일에 새로 나온 숫자는 없어요"}. <b>흐름이 가장 크게 바뀐 숫자가 맨 위</b>예요 (최근 3개월 증가율과 그 앞 3개월의 차이 · 10%p 넘게 바뀌면 칸 색칠: <b class="kup b5u">📈 빨강 = 빨라짐</b> · <b class="kdn b5d">📉 파랑 = 느려짐</b>). 줄을 누르면 막대 그림이 열려요.</div>
    <div class="src" style="text-align:right;margin:4px 0">오른쪽 작은 막대 = <b>최근 12개월, 달마다 1년 전 같은 달보다 얼마나 늘었나</b> · <b class="kup">위 빨강 = 늘음</b> · <b class="kdn">아래 파랑 = 줄음</b> · 맨 오른쪽이 가장 최근 달 · 막대가 점점 낮아지면 힘이 빠지는 중</div>
    ${rows.map((r) => trendRow(r, isNew(r))).join("")}
    <div class="note src">신호 규칙: 최근 3개월을 더한 값이 1년 전 같은 3개월보다 얼마나 늘었는지(A)와, 그 앞 3개월은 얼마나 늘었었는지(B)를 봐요. A 가 0 아래 = 🔴 꺾임 · A 가 B 보다 눈에 띄게 낮아짐(5%p 넘게, 그리고 B 의 20% 넘게) = 🟡 완만해짐 · 그 밖 = 🟢 살아있음.
    순서: 흐름이 크게 바뀐 숫자가 위 (최근 3개월 증가율 − 그 앞 3개월, %p) → 같으면 최근에 나온 숫자 → 💼 보유 → ⭐ 관심 → 🤝 공동 관련 숫자 · 🪨 탄산리튬 = 매일 값의 달 평균 (이번 달은 지금까지) · 오른쪽 작은 막대 = 최근 12개월의 전년 대비 (위 = 늘어남) · 한 달 숫자는 들쭉날쭉해서 3개월로 봄 · 매수·매도 추천 아님</div></div>${leadHTML(null, true)}`;
}
// 🔋 글로벌 ESS 새 설치량 (하나증권 월간 — 지역별 표 + 달별 쌓은 막대) · 산업 탭 2차전지 칸 맨 위 (id kc-ess)
function essHTML() {
  const T = ESS?.tbl, g = T?.글로벌;
  if (!g) return "";
  const ym = ESS.ym, mo = +ym.slice(5), r0 = { t: "세계 ESS 새 설치량", u: "GWh", d: 1, M: essM("글로벌") }, s = trendOf(r0.M);
  const cum = (M, end) => { let a = 0, b = 0; for (let m = `${end.slice(0, 4)}-01`; m <= end; m = ymAdd(m, 1)) { if (M[m] == null || M[ymAdd(m, -12)] == null) return null; a += M[m]; b += M[ymAdd(m, -12)]; } return b ? (a / b - 1) * 100 : null; };
  const flow = (r) => { const M = essM(r); return [-3, -2, -1, 0].map((k) => ymAdd(ym, k)).filter((m) => m.slice(0, 4) === ym.slice(0, 4) && cum(M, m) != null).map((m) => `${+m.slice(5)}월 ${sg(cum(M, m))}`).join(" → "); };
  const row = (r) => { const v = T[r], t = trendOf(essM(r)); return `<tr><td style="text-align:left">${esc(r === "글로벌" ? "세계" : r)}</td><td><b>${n(v[4], 1)}</b></td><td class="${kcol(v[5])}">${sg(v[5])}</td><td>${n(v[10], 1)}</td><td class="${kcol(v[11])}">${sg(v[11])}</td><td>${t?.k ? `${TR_L[t.k][0]} ${sg(t.g3)}` : "-"}</td></tr>`; };
  const stack = (ms) => [["전력망용 (Grid)", 1], ["건물·공장용 (BTM)", 2]].map(([nm, j]) => ({ n: nm, v: ms.map((m) => (ESS.m.글로벌.find((x) => x[0] === m) || [])[j] ?? null) }));
  return `<div class="card" style="margin-top:8px" id="kc-ess" data-jump="ess" data-jname="🔋 ESS 설치량"><div class="chart-title"><b>🔋 세계 ESS 새 설치량 (달마다)</b> <span class="src">${esc(ym.slice(2, 4))}년 ${mo}월치 · ${esc(ESS.rep?.d || "")} 나옴${s?.k ? ` · <b>${TR_L[s.k][0]} ${TR_L[s.k][1]}</b>` : ""}</span></div>
    <div class="kidbox">🐣 ESS 는 전기를 모아 두었다가 필요할 때 꺼내 쓰는 큰 배터리 창고예요. ${mo}월에 세계에서 새로 단 양은 <b>${n(g[4], 1)}GWh</b>로 1년 전보다 <b>${sg(g[5], 0)}</b>예요. 달마다 들쭉날쭉해서, 1~${mo}월을 다 더한 숫자(<b>${sg(g[11], 0)}</b>)와 최근 3개월 흐름을 같이 봐요.</div>
    <div class="tbl-wrap"><table class="compact"><thead><tr><th style="text-align:left">지역</th><th>${mo}월 (GWh)</th><th>1년 전보다</th><th>1~${mo}월 누적</th><th>누적 1년 전보다</th><th>최근 3개월</th></tr></thead><tbody>${Object.keys(T).map(row).join("")}</tbody></table></div>
    ${s?.k && ESS.m?.글로벌 ? trendChart({ ...r0, s }, stack) : ""}
    <ul class="irl" style="margin-top:6px">
      ${flow("글로벌") ? `<li>📈 누적 증가율 흐름 (1월부터 더한 값 · 1년 전 같은 기간 대비): 세계 ${flow("글로벌")}${flow("북미") ? ` · 북미 ${flow("북미")}` : ""}</li>` : ""}
      <li>🇺🇸 북미를 따로 보는 까닭: 한국 배터리 회사(LG에너지솔루션·삼성SDI)가 공장을 두고 ESS 주문을 받는 곳이라서예요</li>
      ${ESS.alone ? `<li>⚡ 발전소 없이 전력망에 바로 붙는 독립형(Stand-alone): ${mo}월 ${n(ESS.alone[0], 1)}GWh (${sg(ESS.alone[1], 0)}) · 누적 ${n(ESS.alone[2], 1)}GWh (${sg(ESS.alone[3], 0)})</li>` : ""}
      <li>⚠ 한 달 숫자는 크게 튀어요 (연말·분기 말에 몰림). 하나증권은 "지난 달 숫자가 나중에 크게 고쳐지는 일이 많다"며 두 달 늦게 내요${ESS.rev ? ` · 이번 호에서 ${+ESS.rev.ym.slice(5)}월 ${n(ESS.rev.was, 1)} → ${n(ESS.rev.now, 1)}GWh 로 고쳐짐` : ""}</li></ul>
    <div class="note src">출처: ${esc(ESS.src || "")} · ${ESS.rep?.u ? `<a href="${esc(ESS.rep.u)}" target="_blank" rel="noopener">${esc(ESS.rep.t || "원문")} (하나증권 PDF)</a> · ` : ""}새 호가 나오면 자동으로 바뀜 (다음 = ${mo % 12 + 1}월치, 두 달 뒤 중순쯤) · 달별 막대는 PDF 그림에서 읽은 값이라 ±0.1GWh 차이가 날 수 있어요</div></div>`;
}
document.addEventListener("toggle", (e) => {  // 접힌 채 그린 Chart.js 그림은 크기가 0 → 산업 탭 칸을 펼칠 때 다시 맞춤 (toggle 은 capture 로)
  if (e.target.matches?.(".indsec") && e.target.open) charts.forEach((c) => { if (e.target.contains(c.canvas)) c.resize(); });
}, true);
// 🧭 신호 탭 바로가기 (사용자 12/5 "신호 탭 아래 항목 키워드를 만들어 누르면 바로 이동") — 칸들이 따로따로 늦게 그려져서 #sigMain 이 바뀔 때마다 다시 만듦
let SIGNAV = [], SIGOBS = null;
function sigNavBuild() {
  const main = $("#sigMain"), nav = $("#sigNav");
  if (!main || !nav) return;
  const lab = (el) => (/^H[23]$/.test(el.tagName) ? el.firstChild?.textContent : el.querySelector(".chart-title b")?.textContent || "").split(/ — | · /)[0].trim();
  const T = [...main.querySelectorAll(":scope > div > .card, :scope > div > h3, :scope > div > h2")].filter((el) => !el.closest("[hidden]") && !(el.classList.contains("card") && /^H[23]$/.test(el.previousElementSibling?.tagName || ""))).map((el) => [el, lab(el)])  // 제목(h3) 바로 밑 카드는 제목 하나로.filter(([, t]) => t);
  if ($(".sigmk")) T.splice(T.findIndex(([el]) => el.closest("#sigKR")) >>> 0, 0, [$(".sigmk"), "📏 코스피·반도체 PBR·PER 표"]);  // 🇰🇷/🇺🇸 지수 표 자리 (PBR 계산기 앞)
  const key = T.map(([, t]) => t).join("|");
  if (nav.dataset.k === key) return;
  nav.dataset.k = key; SIGNAV = T.map(([el]) => el);
  nav.innerHTML = T.length < 3 ? "" : `<div class="jumpbar" style="margin-top:0"><b style="font-size:13px">🧭 바로 가기</b> <span class="src">누르면 그 칸으로</span><div class="chips">${T.map(([, t], i) => `<button class="chip" data-sn="${i}">${esc(t.length > 18 ? t.slice(0, 17) + "…" : t)}</button>`).join("")}</div></div>`;
}
document.addEventListener("click", (e) => { const b = e.target.closest("[data-sn]"), el = b && SIGNAV[+b.dataset.sn]; if (!el) return;
  openUp(el); el.scrollIntoView({ behavior: "smooth", block: "start" }); el.dataset.jump ||= "sn"; el.classList.add("flash"); setTimeout(() => el.classList.remove("flash"), 1600); });
async function loadPBR() {
  if ($("#sigMain") && !SIGOBS) { let tm = 0; SIGOBS = new MutationObserver((m) => { if (m.every((x) => $("#sigNav").contains(x.target))) return; clearTimeout(tm); tm = setTimeout(sigNavBuild, 400); }); SIGOBS.observe($("#sigMain"), { childList: true, subtree: true }); }
  trendBoardHTML().then((h) => { $("#sigTrend").innerHTML = h; }).catch(() => {});
  if (!PBR) {
    try { PBR = await (await fetch("data/pbr_watch.json?t=" + Date.now(), { cache: "no-store" })).json(); }
    catch (e) { $("#pbrCards").innerHTML = `<div class="empty">PBR 계산기 데이터를 불러오지 못했어요.</div>`; return; }
  }
  signalHTML().then((h) => { $("#signalBody").innerHTML = h; }).catch(() => { $("#signalBody").innerHTML = `<div class="empty">신호 표를 못 그렸어요.</div>`; });
  quietHTML().then((h) => { $("#sigQuiet").innerHTML = h; }).catch(() => {});
  srSigHTML().then((h) => { $("#sigBoard").innerHTML = h[0] || ""; $("#sigRank").innerHTML = h[1] || ""; }).catch(() => {});
  feedGet().then(async (F) => { await repGet().catch(() => {});  // 📈 내 종목 이익 추정치 (새 소식과 같은 칸 · 종목마다 가장 최근 것만)
    const E = (F.items || []).filter((x) => x.k === "📈 추정치").filter((x, i, a) => a.findIndex((y) => y.code === x.code) === i);
    $("#sigEst").innerHTML = E.length ? `<div class="card" style="margin-bottom:10px"><div class="chart-title"><b>📈 내 종목 이익 추정치 바뀐 것</b> <span class="src">최근 7일 · 1주 새 3% 넘게 · 줄을 누르면 얼마에서 얼마로·그 무렵 리포트</span></div>${feedEst(E)}</div>` : ""; }).catch(() => {});
  revWkHTML().then((h) => { $("#sigRev").innerHTML = h; }).catch(() => {});
  big5HTML().then((h) => { $("#sigBig5").innerHTML = h; }).catch(() => {});
  Promise.all([drGet(), keyLoad()]).then(() => { $("#sigDram").innerHTML = drHTML(); }).catch(() => {});  // 💾 D램 (사용자 11/30 "D램 데이터는 신호 탭에 트래킹") — 산업 탭엔 안내 줄만
  cat6HTML().then((h) => { $("#sigCat").innerHTML = h; }).catch(() => {});
  etfHTML().then((h) => { $("#sigEtf").innerHTML = h; });
  const base = PBR.base_year;
  $("#pbrIntro").innerHTML = `연도별 추정 BPS(주당순자산) × PBR 배수로 가격을 계산해요. <b>${esc(base)}</b> 열이 기준 연도예요. 갱신 ${esc(PBR.updated_at)}`;
  $("#pbrCards").innerHTML = PBR.items.map((it, i) => pbrCard(it, base, i)).join("") || `<div class="empty">config/pbr_watch.yaml 에 종목을 넣어 주세요.</div>`;
  PBR.items.forEach((it, i) => {
    const inp = document.getElementById(`calc-${i}`);
    const out = document.getElementById(`calc-out-${i}`);
    const run = () => {
      const p = Number(String(inp.value).replace(/[^\d.]/g, ""));
      if (!p) { out.textContent = ""; return; }
      const parts = Object.entries(it.bps).map(([y, b]) => `${y} ${b ? (p / b).toFixed(2) + "배" : "N/A"}`);
      out.innerHTML = `<b>${n(p)}원</b> = ${parts.join(" · ")} <span class="src">(지금보다 ${pct((p / it.price - 1) * 100, 1, true)})</span>`;
    };
    inp.addEventListener("input", run);
  });
}
const mfmt = (m) => m.toFixed(Math.round(m * 100) % 10 ? 2 : 1);
function pbrCard(it, base, i) {
  const ys = Object.keys(it.bps);
  const cls = (y) => (y === base ? "base" : "");
  const pbrVals = it.rows.map((r) => r.mult);
  const lo = Math.min(...pbrVals), hi = Math.max(...pbrVals);
  const pbrCell = (v) => (v == null ? "N/A" : `<span class="${v <= lo ? "pill green" : v >= hi ? "pill red" : ""}">${v.toFixed(2)}배</span>`);
  const b0 = it.bps[base];
  // 🪜 가격 사다리 (사용자 11/28 "너무 조잡해 — 더 직관적으로"): 기준 연도 BPS 로 PBR 몇 배면 얼마인지를 비싼 순서로, 지금 주가를 그 사이 제자리에 노란 줄로 · 연도별 표는 접어 둠
  const ladF = () => {
    const L = [...it.rows.filter((r) => r.prices[base]).map((r) => ({ m: r.mult, p: r.prices[base], c: r.chg[base] })), { now: 1, m: it.price / b0, p: it.price }].sort((a, b) => b.p - a.p), mxp = L[0].p;
    const row = (x) => `<div style="display:grid;grid-template-columns:minmax(6.5em,9em) 1fr;gap:8px;align-items:center;padding:6px;border-top:1px solid var(--border)${x.now ? ";background:var(--warn-bg);border-radius:6px" : ""}">
      <div>${x.now ? `<b>◀ 지금 ${x.m.toFixed(2)}배</b>` : `PBR <b>${mfmt(x.m)}배</b>${mk(x.m) ? `<div style="font-size:12px;font-weight:700;color:var(--ink-2)">${esc(mk(x.m))}</div>` : ""}`}</div>
      <div><div style="height:${x.now ? 12 : 8}px;width:${Math.max(4, Math.round((x.p / mxp) * 100))}%;background:${x.now ? "var(--ink)" : x.p > it.price ? "var(--good)" : "var(--bad)"};border-radius:3px;opacity:${x.now ? 1 : 0.55}"></div>
        <b style="font-size:${x.now ? 16 : 14}px">${n(x.p)}원</b>${x.now ? "" : ` <b style="color:var(${x.c < 0 ? "--bad-ink" : "--good-ink"})">${pct(x.c, 0, true)}</b> <span class="src">${x.c < 0 ? "여기까지 내려가면" : "여기까지 오르면"}</span>`}</div></div>`;
    return `<div class="chart-title" style="margin-top:8px"><b>🪜 ${esc(base)} 기준 가격 사다리</b> <span class="src">PBR 몇 배면 주가가 얼마인지 · 위가 비쌈 · 노란 줄 = 지금</span></div>${L.map(row).join("")}`;
  };
  const band = it.band10 ? `<div class="note">10년 PBR 밴드: ${it.band10.min != null ? `가장 낮았던 때 ${it.band10.min} · ` : ""}하단 ${it.band10.low} · 평균 ${it.band10.avg} · 상단 ${it.band10.high}${it.band10.max != null ? ` · 가장 높았던 때 ${it.band10.max}` : ""}배 · 지금 위치 <b>${n(it.band10.pos, 0)}%</b> <span class="src">(직전 연도 실적 기준)</span></div>` : "";
  // 📏 내 기준선 (사용자 11/5: 삼성전자 0.7배 = 저평가, 1배 = 매력적) — 연도마다 지금 PBR 이 어느 자리인지
  // + 11/5 증권사 시각 바닥 1.2배(삼성)·1.0배(하이닉스) — marks 세 번째 칸 = 누구 기준인지, 같은 배수는 이름을 합쳐 보여 줌
  const ms = [...(it.marks || [])].sort((a, b) => a[0] - b[0]), mk = (m) => ms.filter(([v]) => v === m).map(([, t]) => t).join(" · ");
  const where = (p) => {
    const z = ms.find(([v]) => p <= v), dn = ms.filter(([v]) => v < p).at(-1);
    return [z && `${z[0]}배(<b>${esc(mk(z[0]))}</b>) 아래`, dn && `${dn[0]}배(${esc(mk(dn[0]))})까지 ${pct((dn[0] / p - 1) * 100, 0, true)}`].filter(Boolean).join(" · ");
  };
  const who = {}; ms.forEach(([v, t, s = ""]) => (who[s] ||= []).push(`${v}배 ${esc(t)}`));
  const marks = ms.length ? `<div class="kidbox" style="margin-top:8px">📏 <b>기준선</b><ul class="irl">${Object.entries(who).map(([s, a]) => `<li>${a.join(" · ")}${s ? ` <span class="src">${esc(s)}</span>` : ""}</li>`).join("")}</ul>
    <b>지금은</b><ul class="irl">${ys.filter((y) => it.pbr[y]).map((y) => `<li>${esc(y)} <b>${it.pbr[y].toFixed(2)}배</b> — ${where(it.pbr[y])}</li>`).join("")}</ul></div>` : "";
  return `<div class="card">
    <div class="stock"><div class="row1"><span class="name">${esc(it.name)}</span><span class="price">${won(it.price)}</span></div></div>
    <div class="sub">${esc(it.date)} 기준 ${it.stale ? '<span class="stale">⚠ 직전 데이터</span>' : ""} · 최근 실적(${it.bps_last.year}) BPS ${n(it.bps_last.bps)} → PBR ${times(it.bps_last.pbr, 2)}</div>
    ${b0 ? ladF() : ""}
    <details class="fvt" style="margin-top:8px"><summary class="chart-title">📋 연도별 표 (${ys.map(esc).join(" · ")})${ms.length ? " · 📏 기준선" : ""} <span class="src">눌러서 보기</span></summary>
    <div class="tbl-wrap"><table><thead><tr><th>구분</th>${ys.map((y) => `<th class="${cls(y)}">${y}${y === "12MF" ? '<br><span class="src">앞 12개월</span>' : ""}</th>`).join("")}</tr></thead><tbody>
      <tr><td>BPS</td>${ys.map((y) => `<td class="${cls(y)}">${n(it.bps[y])}</td>`).join("")}</tr>
      <tr><td>현재 PBR</td>${ys.map((y) => `<td class="${cls(y)}">${pbrCell(it.pbr[y])}</td>`).join("")}</tr>
      ${it.rows.map((r) => `<tr><td>PBR ${mfmt(r.mult)}${mk(r.mult) ? `<br><b style="white-space:normal">${esc(mk(r.mult))}</b>` : ""}</td>${ys.map((y) => `<td class="${cls(y)} ${r.chg[y] != null && Math.abs(r.chg[y]) < 10 ? "hot" : ""}">${r.prices[y] == null ? "N/A" : n(r.prices[y])}<br><span class="src">${pct(r.chg[y], 0, true)}</span></td>`).join("")}</tr>`).join("")}
    </tbody></table></div>
    ${it.auto_multiples ? `<div class="note">배수는 10년 PBR 밴드의 하단·평균·상단을 자동으로 넣었어요.</div>` : ""}
    ${marks}</details>
    ${it.alert ? (it.alert.hit
      ? `<div class="memo" style="background:var(--good-bg);color:var(--good-ink)">✅ 지금 ${esc(it.alert.year)} PBR <b>${it.alert.pbr}배</b> — ${it.alert.below}배 이하예요. <span class="src">(${esc(it.alert.text)})</span></div>`
      : `<div class="memo">🎯 ${esc(it.alert.year)} PBR ${it.alert.below}배 = <b>${n(it.alert.target_price)}원</b> (지금보다 ${pct(it.alert.gap, 1, true)}) · 지금 ${it.alert.pbr}배 <span class="src">(${esc(it.alert.text)})</span></div>`) : ""}
    ${band}
    <div class="calc"><input id="calc-${i}" inputmode="numeric" placeholder="가격을 넣어 보세요 (예: 200000)" aria-label="${esc(it.name)} 가격 입력"></div>
    <div class="calc-out" id="calc-out-${i}"></div>
    ${Array.isArray(it.memo) ? `<details class="fvt"><summary class="chart-title">📝 메모·전달받은 글 <span class="src">${it.memo.length}개 · 눌러서 보기</span></summary><ul class="irl">${it.memo.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></details>` : it.memo ? `<div class="memo">📝 ${esc(it.memo)}</div>` : ""}
    <div class="note src">${esc(it.source)} · 굵은 칸 = 지금 가격과 10% 이내 · 표의 %는 지금 가격 대비</div>
  </div>`;
}
// 📝 체크 탭 (사용자 11/17): 종목마다 매매 원칙 질문 5개 + 빈칸, 답은 이 기기 localStorage "chk:<code>"
const CHK_Q = [
  ["wait", "원하는 가격까지 얼마나 기다릴 것인가?"],
  ["drop", "주가가 하락할 때 손절할 것인가? 추가 매수할 것인가?"],
  ["zone", "그 판단의 기준이 되는 가격대는 어디인가?"],
  ["bad", "반드시 매도해야 할 부정적 사건은 무엇인가?"],
  ["exit", "목표 가격에 도달했을 때 어떤 방식으로 매도할 것인가?"],
];
const chkLoad = (code) => { try { return JSON.parse(localStorage.getItem("chk:" + code) || "{}"); } catch (_) { return {}; } };
const chkCnt = (a) => CHK_Q.filter(([k]) => String(a[k] || "").trim()).length;
function renderCheck() {
  const box = $("#chkBody");
  if (!DASH || box.dataset.done) return;  // 한 번만 그림 (다시 그려도 답은 저장돼 있지만 열어 둔 칸이 닫힘)
  box.dataset.done = 1;
  box.innerHTML = [["보유", "💼 보유"], ["관심", "⭐ 관심"], ["공동", "🤝 공동자산"]].map(([g, h]) => {
    const L = DASH.stocks.filter((c) => c.group === g);
    return L.length ? `<h3>${h} <span class="src">${L.length}곳</span></h3>${L.map((c) => {
      const a = chkLoad(c.code);
      return `<details class="card chk" data-code="${esc(c.code)}" style="margin-bottom:8px"><summary class="chart-title"><b>${esc(c.name)}</b> <span class="src">지금 ${money(c.price, c.currency)}${c.avg_price ? ` · 내 평단 ${money(c.avg_price, c.currency)}` : ""}</span> <span class="qtag chkn">${chkCnt(a)} / 5</span></summary>
        ${CHK_Q.map(([k, q], i) => `<div class="preq"><div class="preq-q">${i + 1}. ${esc(q)}</div><textarea data-k="${k}" rows="2" placeholder="내 답">${esc(a[k] || "")}</textarea></div>`).join("")}</details>`;
    }).join("")}` : "";
  }).join("");
  box.addEventListener("input", (e) => {
    const t = e.target.closest("textarea"), card = t?.closest(".chk");
    if (!card) return;
    const a = chkLoad(card.dataset.code);
    a[t.dataset.k] = t.value;
    try { localStorage.setItem("chk:" + card.dataset.code, JSON.stringify(a)); } catch (_) { /* 저장 못 하는 브라우저(사생활 보호 창)면 화면에만 */ }
    card.querySelector(".chkn").textContent = `${chkCnt(a)} / 5`;
  });
}
// 📶 차트 신호 (사용자 12/2 "보유 종목이 가장 우선 · 골든크로스·정배열·200일선·20주선… 큰손이 보는 중요한 순서대로 먼저 · 데드크로스·역배열도 · 나머지는 업종 시총판 종목 중 큰 신호만")
//   ← data/ma_signals.json (collector/ma_signal.py, scan.yml 평일 아침·장 마감 뒤) · 점수 = 중요도 − 지난 날 수 · 초록 ▲ = 오르는 쪽 신호 · 빨강 ▼ = 내리는 쪽 신호
let MAS_D = null;
const MA_K = { align: "정배열 시작", rev: "역배열 시작", p200: "200일선", x50_200: "50·200일선 교차", x20_50: "20·50일선 교차", p100: "100일선(≈20주선)", turn50: "50일선 고개 듦", turn20: "20일선 고개 듦", near: "곧 정배열", x5_20: "5·20일선 교차",
  ihs: "역헤드앤숄더 돌파", hs: "헤드앤숄더 이탈", cup: "컵앤핸들 돌파 (주봉)", ihsf: "역헤드앤숄더 만드는 중", hsf: "헤드앤숄더 만드는 중", cupf: "컵앤핸들 만드는 중 (주봉)",  // 차트 모양 (사용자 12/3) ← patterns.py _ihs·_cup
  dtl: "하락 추세선 돌파", dtlf: "하락 추세선에 닿음", rdiv: "RSI 상승 다이버전스", rdivb: "RSI 하락 다이버전스",  // 사용자 12/4 코스피 그림 (쐐기 윗선 + RSI 저점이 높아짐) ← patterns.py _dtl·_rsidiv
  // 긴 흐름 — 주봉·월봉 (사용자 12/5 그림 5장: 치폴레·디즈니 월봉 하락 추세선 돌파 · 옴니콤 둥근 바닥 · 엔비디아 상승 추세선 이탈 + 200주선 + 주봉 RSI 30 + 전고점)
  wdtl: "주봉 하락 추세선 돌파", mdtl: "월봉 하락 추세선 돌파", wutl: "주봉 상승 추세선 이탈", mutl: "월봉 상승 추세선 이탈", wdtlf: "주봉 하락 추세선에 닿음", mdtlf: "월봉 하락 추세선에 닿음", wutlf: "주봉 상승 추세선에 닿음", mutlf: "월봉 상승 추세선에 닿음",
  w200: "200주선", w200t: "200주선 근처", wrsi: "주봉 RSI 30 아래", pbrk: "전고점 돌파", ptest: "전고점 지지 시험", plost: "전고점 아래로", rnd: "둥근 바닥 돌파 (주봉)", rndf: "둥근 바닥 만드는 중 (주봉)",
  athf: "🌕 올타임하이 바로 아래", ath: "🌕 올타임하이 돌파" };  // 사용자 12/5 지니언스 월봉 글 "월봉 저항선 미리 체크 제일 중요 · 뚫기 전 · 미리 신호" ← ma_signal.py _ath
const MA_G = { 보유: "💼", 관심: "⭐", 공동: "🤝", 업종: "🏁", 지수: "📈" };
// 줄 오른쪽 작은 차트 (사용자 12/3 "차트 모양을 작게 · 직관적으로 · 누르면 밑에 크게"): 검정 = 종가 80일 · 빨강 = 50일선 · 파랑 = 200일선 · 동그라미 = 가장 큰 신호가 생긴 날 ← ma_signal.py spark
function maSpark(r) {
  const s = r.sp, bt = `<button class="msp" data-code="${esc(r.code)}" aria-label="${esc(r.name)} 차트 크게 보기">`;
  if (!s?.c?.length) return `${bt}📈</button>`;  // 작은 차트 숫자가 아직 없는 자료 — 단추만
  const W = 112, H = 44, N = s.c.length, all = [...s.c, ...s.m50, ...s.m200].filter((v) => v != null), lo = Math.min(...all), hi = Math.max(...all);
  const X = (i) => 3 + (i / (N - 1 || 1)) * (W - 9), Y = (v) => 4 + ((hi - v) / (hi - lo || 1)) * (H - 8);
  const ln = (a, col, w) => { let d = "", on = false; a.forEach((v, i) => { if (v == null) { on = false; return; } d += `${on ? "L" : "M"}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`; on = true; }); return d ? `<path d="${d}" fill="none" stroke="${col}" stroke-width="${w}" stroke-linejoin="round"/>` : ""; };
  const e = r.ev[0], i = e ? N - 1 - e.d : -1, mc = e?.up ? "var(--good)" : "var(--bad)";
  return `${bt}<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true">${ln(s.m200, "var(--ink)", 1).replace("/>", ' stroke-dasharray="3 2"/>')}${ln(s.m50, "#e85aad", 1.3)}${ln(s.c, "var(--ink)", 1.6)}${i >= 0 && i < N ? `<line x1="${X(i)}" x2="${X(i)}" y1="2" y2="${H - 2}" stroke="${mc}" stroke-dasharray="2 2"/><circle cx="${X(i)}" cy="${Y(s.c[i])}" r="3.5" fill="${mc}" stroke="var(--surface)"/>` : ""}</svg></button>`;
}
// 큰 차트 이름표: 200일선 위로 · 데드크로스 (50·200일선) · 역배열 시작 …
const maMk = (e) => (e.k === "w200" ? `200주선 ${e.up ? "위로" : "아래로"}` : /^p\d/.test(e.k) ? `${e.k.slice(1)}일선 ${e.up ? "위로" : "아래로"}` : /^x/.test(e.k) ? `${e.up ? "골든" : "데드"}크로스 (${e.k.slice(1).replace("_", "·")}일선)` : MA_K[e.k] || e.k);
document.addEventListener("click", (e) => {  // 작은 차트를 누르면 그 줄 바로 아래에 큰 차트 (핀비즈식 묶음을 빌려 옴) — 같은 것을 또 누르면 닫음
  const b = e.target.closest("#masigBody .msp"); if (!b) return;
  const row = b.closest(".msrow"), host = $("#masigCh"), r = (MAS_D?.rows || []).find((x) => x.code === b.dataset.code), same = !host.hidden && host.previousElementSibling === row;
  document.querySelectorAll("#masigBody .msrow.on").forEach((x) => x.classList.remove("on"));
  host.hidden = same;
  if (same || !r) return;
  row.classList.add("on"); row.after(host);
  const P = { p200: 200, p100: 100, x50_200: 50, x20_50: 20, x5_20: 5, turn50: 50, turn20: 20, w200: 200, w200t: 200 };  // 동그라미를 그릴 선 (없으면 종가) · w200 = 주봉에서 200주선
  const L = r.ev.filter((v) => v.k !== "near"), tf = L[0]?.tf || "d";  // 가장 큰 신호가 주봉·월봉 신호면 그 봉으로 엶 (12/5)
  fvOpen(r.code, [{ code: r.code, name: r.name, us: r.mkt === "US" }], { host, tf, mk: { d: r.d.slice(2), L: L.map((v) => ({ d: v.d, up: v.up, p: P[v.k], t: maMk(v), pts: v.pts, ln: v.ln, rsi: /^rdiv/.test(v.k), tf: v.tf, on: v.on })) } });
  $("#masigLk").innerHTML = `${tf === "d" ? "" : `<b>${tf === "w" ? "주봉" : "월봉"}으로 열었어요</b> (가장 큰 신호가 ${tf === "w" ? "주봉" : "월봉"} 신호라서 · 위 단추로 바꿀 수 있어요) · `}파란 번호 = 신호가 생긴 날 (차트 위 칩의 번호와 같아요 · 일봉 신호는 일봉에서만, 주봉·월봉 신호는 어느 봉에서나)${r.ev.some((v) => v.pts) ? " · <b>파란 굵은 선</b> = 차트 모양 (어깨·머리·컵·둥근 바닥을 이은 선 · 고점을 이은 하락 추세선 · 저점을 이은 상승 추세선 · 전고점 가로선 · 다이버전스의 두 저점 — 아래 RSI 칸에도 같은 선), 파란 점선 = 목선·손잡이 고점·쐐기(채널) 아랫선" : ""} · 선 색: 초록 5일 · 빨강 20일 · 분홍 50일 · 주황 100일 · 검정 200일 · 옆으로 끌면 옛날 구간, 두 손가락으로 벌리고 오므리면 기간 조절, 두 번 누르면 오늘로 · <b>⤢ 전체 화면</b> 단추 = 화면 가득${r.g !== "업종" ? ` · <a href="#draw/${esc(r.code)}/full"><b>✏️ 내 차트에서 열기</b></a> (선 긋기)` : ""}`;
  host.scrollIntoView({ block: "nearest", behavior: "smooth" });
});
// 🧭 섹터 단계판 (사용자 12/4 표 '횡보중 · 하락 중 · 턴어라운드 · 조정 중 · 2등주 · 주도주': "우리도 섹터별로 이렇게 다 나누자 · 따로 항목 하나") ← sector_rank.json sec[].ph (sector_rank.py phase)
//   업종 지수 = 시총 큰 30곳 시총 가중 · 20일선·10일선 위/아래와 며칠째인지로 6단계 · 강한 단계가 먼저 · 줄을 누르면 아래에 지수 그림
const PH_K = { lead: ["🚀 주도주", "10일선 위 지속"], second: ["🥈 2등주", "20일선 위 지속"], adj: ["🌀 조정 중", "20일선 위 · 10일선 아래"], turn: ["🌱 턴어라운드", "20일선 돌파"], down: ["📉 하락 중", "20일선 아래로"], flat: ["➖ 횡보 중", "20일선 아래 · 평평"] };
const phOwn = (s) => { const G = new Map(DASH.stocks.map((c) => [c.code, c.group || "보유"])); return ["보유", "관심", "공동"].map((g) => s.rows.filter((r) => G.get(r.code) === g)); };
function phHTML(R) {
  const S = (R?.sec || []).filter((s) => s.ph);
  if (!S.length) return "";
  const rank = (s) => { const i = phOwn(s).findIndex((L) => L.length); return i < 0 ? 3 : i; }, MK = ["💼 ", "⭐ ", "🤝 ", ""];
  const row = (s) => { const p = s.ph, nw = p.from && p.d <= 3;
    return `<button class="phc" data-sec="${esc(s.n)}"><span><b>${MK[rank(s)]}${esc(s.n)}</b><br><span class="src">${p.d}일째${nw ? ` · 🆕 ${esc(PH_K[p.from][0].replace(/^\S+ /, ""))}에서` : ""}</span></span><span class="${kcol(p.g20)}">${sg(p.g20)}</span></button>`; };
  const box = (k) => { const L = S.filter((s) => s.ph.k === k).sort((a, b) => rank(a) - rank(b) || b.ph.g20 - a.ph.g20);
    return `<div class="srb-b"><div class="srb-h"><span>${PH_K[k][0]} <span class="src" style="font-weight:400">${PH_K[k][1]}</span></span><span>${L.length}</span></div>${L.map(row).join("") || '<div class="src" style="padding:6px 8px">없음</div>'}</div>`; };
  const moved = S.filter((s) => s.ph.from && s.ph.d <= 3).length;
  // 🔄 바뀐 기록 (사용자 12/4 "계속 트래킹 · 바뀌면 바뀌는 대로"): 날마다 어느 업종이 어느 단계로 갔나 ← ph.h (최근 15거래일 단계, 끝 = 오늘) · phd (그 날짜)
  const D = R.phd || [], md = (d) => `${+d.slice(5, 7)}/${+d.slice(8)}`, J = D.slice(1).map((_, i) => -1 - i);
  const line = (j) => { const mv = {}; S.forEach((s) => { const h = s.ph.h || []; if (h.length > -j && h.at(j) !== h.at(j - 1)) (mv[h.at(j)] ||= []).push(s.n); });
    const ks = Object.keys(PH_K).filter((k) => mv[k]);
    return `<li><b>${md(D.at(j))}</b> ${ks.length ? ks.map((k) => `<span style="white-space:nowrap">→ ${PH_K[k][0]}</span> ${mv[k].map(esc).join(", ")}`).join(" · ") : '<span class="src">바뀐 업종 없음</span>'}</li>`; };
  const log = J.length ? `<div style="margin-top:8px"><b>🔄 바뀐 기록</b> <span class="src">그날 단계가 바뀐 업종 · 최신이 위</span><ul class="irl" style="font-size:13.5px;margin:2px 0">${J.slice(0, 2).map(line).join("")}</ul>
    ${J.length > 2 ? `<details class="fvt"><summary class="src" style="cursor:pointer">그 앞 ${J.length - 2}거래일 기록 보기</summary><ul class="irl" style="font-size:13.5px;margin:2px 0">${J.slice(2).map(line).join("")}</ul></details>` : ""}</div>` : "";
  return `<div class="card" style="margin-top:10px"><div class="chart-title"><b>🧭 섹터 단계판 — 업종마다 지금 어느 단계인가</b> <span class="src">한국 ${S.length}개 업종 · ${esc(R.date || "")} 종가 · 최근 3일 안에 단계가 바뀐 업종 ${moved}개 (🆕)</span></div>
    <div class="kidbox" style="margin:6px 0">🐣 업종마다 시총 큰 회사들을 묶어 '업종 지수'를 만들고, 그 지수가 <b>20일선</b>(한 달 평균)·<b>10일선</b>(2주 평균) 위인지 아래인지로 6단계로 나눠요. 보통 <b>횡보·하락 → 턴어라운드 → 주도주·2등주 → 조정</b> 순서로 돌아요. 오른쪽 % = 지수가 20일선보다 얼마나 위·아래인지.</div>
    <div class="phg">${["lead", "second", "adj", "turn", "down", "flat"].map(box).join("")}</div><div id="phDet"></div>${log}
    <details class="fvt" style="margin-top:6px"><summary class="src" style="cursor:pointer">ⓘ 나누는 규칙 · 자료 (눌러서 보기)</summary><ul class="irl" style="font-size:13px">
      <li><b>🌱 턴어라운드</b> — 지수가 20일선 위로 올라선 지 5거래일 안</li>
      <li><b>🚀 주도주</b> — 20일선 위 + 10일선 위에 5거래일 넘게 계속 있음</li>
      <li><b>🥈 2등주</b> — 20일선 위에 계속 있지만, 10일선은 내려갔다가 다시 올라온 지 5일이 안 됨</li>
      <li><b>🌀 조정 중</b> — 20일선 위인데 오늘 10일선 아래</li>
      <li><b>📉 하락 중</b> — 20일선 아래로 내려간 지 5거래일 안, 또는 20일선 자체가 5일 전보다 1% 넘게 내려감</li>
      <li><b>➖ 횡보 중</b> — 20일선 아래에 오래 있는데 선은 거의 평평함</li></ul>
      <div class="note src">업종 지수 = 그 업종 시총 큰 30곳(1,000억 이상 · 우선주 뺌)의 시총 가중 — 큰 회사 한두 곳이 지수를 끌고 갈 수 있어요 (반도체 = 삼성전자·SK하이닉스) · 종가만 봄 · 업종 묶음 = 🏁 업종 시총 순위와 같음 (네이버 증권 업종 · config/sector_rank.yaml) · 원전·태양광·보안·의료AI 같은 테마 묶음은 아직 없음 · 💼 보유 · ⭐ 관심 · 🤝 공동 종목이 든 업종이 먼저 · 평일 아침·장 마감 뒤 · 단계 이름은 상태 설명일 뿐 매수·매도 추천이 아니에요 · 본뜬 표: 전달받은 '#차트' 글 (12/4)</div></details></div>`;
}
document.addEventListener("click", (e) => {  // 업종 줄을 누르면 표 아래에 지수 그림 (검정 = 지수 · 파랑 = 10일선 · 빨강 = 20일선) + 시총 큰 회사 · 또 누르면 닫음
  const b = e.target.closest(".phc"); if (!b) return;
  const det = $("#phDet"), s = (SR?.sec || []).find((x) => x.n === b.dataset.sec), was = b.classList.contains("on");
  document.querySelectorAll(".phc.on").forEach((x) => x.classList.remove("on"));
  if (was || !s) { det.innerHTML = ""; return; }
  b.classList.add("on");
  const p = s.ph, sp = p.sp, W = 320, H = 96, N = sp.c.length, all = [...sp.c, ...sp.m10, ...sp.m20], lo = Math.min(...all), hi = Math.max(...all);
  const X = (i) => 4 + (i / (N - 1 || 1)) * (W - 8), Y = (v) => 5 + ((hi - v) / (hi - lo || 1)) * (H - 10);
  const ln = (a, col, w) => `<path d="${a.map((v, i) => `${i ? "L" : "M"}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`).join("")}" fill="none" stroke="${col}" stroke-width="${w}" stroke-linejoin="round"/>`;
  const own = phOwn(s).flat(), nm = (r) => (own.includes(r) ? `<a href="#stock/${esc(r.code)}"><b>${esc(r.name)}</b></a>` : esc(r.name));
  const L = [...s.rows.slice(0, 6), ...own.filter((r) => r.r0 > 6).sort((a, b) => a.r0 - b.r0)];
  det.innerHTML = `<div class="card" style="margin-top:8px;background:var(--surface-2)"><div><b style="font-size:16px">${esc(s.n)}</b> ${PH_K[p.k][0]} <b>${p.d}일째</b>${p.from ? ` <span class="src">그 전: ${PH_K[p.from][0]}</span>` : ""}</div>
    <svg viewBox="0 0 ${W} ${H}" style="width:100%;max-width:${W * 1.5}px;height:auto;margin-top:4px" role="img" aria-label="${esc(s.n)} 업종 지수 최근 ${N}거래일">${ln(sp.m20, "#d63b3b", 1.4)}${ln(sp.m10, "#2f6fdb", 1.4)}${ln(sp.c, "var(--ink)", 2)}</svg>
    <div class="src">최근 ${N}거래일 · <b style="color:var(--ink)">검정 = 업종 지수</b> · <span style="color:#2f6fdb">파랑 = 10일선</span> · <span style="color:#d63b3b">빨강 = 20일선</span> · 시총 큰 ${p.n}곳으로 계산</div>
    <div style="margin-top:4px">지수가 20일선보다 <b class="${kcol(p.g20)}">${sg(p.g20)}</b> · 10일선보다 <b class="${kcol(p.g10)}">${sg(p.g10)}</b></div>
    <div style="margin-top:4px;line-height:1.7"><span class="src">시총 큰 순 (1주 변화):</span> ${L.map((r) => `<span style="white-space:nowrap">${r.r0}. ${nm(r)}${r.p5 == null ? "" : ` <span class="${kcol(r.p5)}">${sg(r.p5, 0)}</span>`}</span>`).join(" · ")}</div></div>`;
  det.scrollIntoView({ block: "nearest", behavior: "smooth" });
});
async function renderMaSig() {
  const box = $("#masigBody"), host = $("#masigCh");
  $("#masigView").append(host); host.hidden = true;  // 큰 차트 칸이 줄 사이에 가 있으면 먼저 꺼냄 (아래에서 줄을 새로 그려도 차트 묶음이 안 지워지게)
  if (!MAS_D) MAS_D = await fetch("data/ma_signals.json?t=" + Date.now(), { cache: "no-store" }).then((r) => r.json()).catch(() => ({}));
  const R = MAS_D.rows || [], PH = phHTML(await srGet());  // 🧭 섹터 단계판 (🔥 먼저 볼 것 바로 아래)
  if (!R.length) { box.innerHTML = `<div class="empty">아직 신호 자료가 없어요 (평일 아침·장 마감 뒤에 만들어져요).</div>`; return; }
  const pill = (e, big) => `<span class="pill ${e.up ? "green" : "red"}" style="font-size:${big ? 13 : 11.5}px;white-space:nowrap">${e.up ? "▲" : "▼"} ${esc(MA_K[e.k] || e.k)}</span>`;
  const nm = (r) => `${r.g !== "업종" && r.g !== "지수" ? `<a href="#stock/${esc(r.code)}"><b style="font-size:16px">${esc(r.name)}</b></a>` : `<b style="font-size:16px">${esc(r.name)}</b>`} <span class="src">${r.mkt === "US" ? "🇺🇸" : "🇰🇷"}${r.sec ? ` ${esc(r.sec)}` : ""}</span>`;
  const chips = (s) => [s.align ? `<span class="qtag" style="${s.align === "정배열" ? "background:var(--good-bg);color:var(--good-ink)" : s.align === "역배열" ? "background:var(--bad-bg);color:var(--bad-ink)" : ""}">${s.align}${s.ad ? ` ${s.ad}일째` : ""}</span>` : "",
    ...[[100, "100일선(≈20주선)"], [200, "200일선"]].map(([n, t]) => (s[`a${n}`] == null ? "" : `<span class="qtag">${t} ${s[`a${n}`] ? "위" : "아래"} ${s[`d${n}`]}일</span>`)),
    s.w200 == null ? "" : `<span class="qtag">200주선보다 ${s.w200 >= 0 ? "+" : ""}${s.w200}%</span>`,  // 12/5: 200주선(침체 방어선)까지 거리 · 주봉 RSI 는 30 아래·70 위일 때만
    s.wrsi <= 30 || s.wrsi >= 70 ? `<span class="qtag" style="${s.wrsi <= 30 ? "background:var(--good-bg);color:var(--good-ink)" : "background:var(--bad-bg);color:var(--bad-ink)"}">주봉 RSI ${s.wrsi}</span>` : "",
    s.ath == null ? "" : `<span class="qtag">🌕 올타임하이보다 ${s.ath >= 0 ? "+" : ""}${s.ath}%</span>`].join(" ");
  const card = (r) => `<div class="msrow"><div><div>${nm(r)} ${pill(r.ev[0], true)}</div>
    <div style="margin-top:3px;font-size:14.5px"><b>${esc(r.ev[0].t)}</b></div>
    ${r.ev.slice(1).map((e) => `<div class="src" style="margin-top:2px">${pill(e)} ${esc(e.t)}</div>`).join("")}
    <div style="margin-top:4px">${chips(r.st)}</div></div>${maSpark(r)}</div>`;
  const by = (gs) => R.filter((r) => gs.includes(r.g)), hot = (L) => L.filter((r) => r.ev.length).sort((a, b) => b.score - a.score);
  const sect = (title, gs) => {
    const L = by(gs), H = hot(L), Q = L.filter((r) => !r.ev.length);
    return L.length ? `<div class="card" style="margin-top:10px"><div class="chart-title"><b>${title}</b> <span class="src">신호 ${H.length}곳 / ${L.length}곳 · 중요한 순서</span></div>${H.map(card).join("") || `<div class="note">새 신호 없음</div>`}
      ${Q.length ? `<details class="fvt"${H.length ? "" : " open"}><summary class="chart-title">새 신호 없는 종목 ${Q.length}곳 — 지금 상태만</summary>${Q.map((r) => `<div class="msrow"><div>${nm(r)} ${chips(r.st)}</div>${maSpark(r)}</div>`).join("")}</details>` : ""}</div>` : "";
  };
  // 🔥 먼저 볼 것: 보유 → 관심·공동, 점수 70 이상 (정배열·역배열·200일선·50/200·20/50·100일선 · 50일선 고개 듦)
  const top = [...hot(by(["보유"])).filter((r) => r.score >= 70).slice(0, 6), ...hot(by(["관심", "공동"])).filter((r) => r.score >= 70).slice(0, 4)];
  // 🌕 올타임하이 앞 (사용자 12/5): 바로 아래(뚫기 전)가 먼저 · 가까운 순 → 막 넘음 · 우리 종목 → 업종 종목
  const atE = (r) => r.ev.find((e) => e.k === "athf" || e.k === "ath"), AT = R.filter(atE).sort((a, b) => (atE(a).k === "ath") - (atE(b).k === "ath") || (a.g === "업종") - (b.g === "업종") || atE(b).s - atE(a).s);
  const news = (r) => (r.g === "지수" ? "" : ` <a class="src" href="${r.mkt === "US" ? `https://finance.yahoo.com/quote/${esc(r.code)}/news` : `https://finance.naver.com/item/news.naver?code=${esc(r.code)}`}" target="_blank" rel="noopener" style="white-space:nowrap">📰 뉴스 ↗</a>`);
  const athBox = `<div class="card" style="margin-top:10px;border:2px solid #e0b100"><div class="chart-title"><b>🌕 올타임하이 앞 — 월봉 저항선 바로 아래</b> <span class="src">역대 가장 높았던 월봉 고가까지 15% 안 · 막 넘은 지 20거래일 안 · 우리 종목 + 업종 시총판 종목 ${AT.length}곳</span></div>
    <div class="kidbox" style="margin:6px 0">🐣 그해 크게 오른 종목은 대부분 <b>올타임하이(역대 최고가)</b>를 넘는 길목을 지나요 (12/5 전달 글 · 지니언스 월봉: 25년 9월 고가 약 3만 원을 11월에 넘고 6만 원대까지). 글의 규칙: ① <b>월봉에서 저항선(가장 높았던 자리)을 미리 찾아 두기 — 가장 중요</b> ② 넘기 <b>전</b> 자리를 봐 두고, 넘은 뒤는 추세를 따라가는 구간 ③ 업종 분위기·성장 이야기·실적 기대가 받쳐 줘야 함 ④ <b>재료가 크고 신선한지</b> 신문·뉴스로 직접 확인 ⑤ 넘으려다 밀리는 경우가 더 많아 틀렸을 때 기준을 미리. ③④는 숫자로 못 봐서 줄마다 📰 뉴스 링크를 달았어요.</div>
    ${AT.map((r) => `<div class="msrow"><div><div>${MA_G[r.g]} ${nm(r)} ${pill(atE(r), true)}${news(r)}</div><div style="margin-top:3px;font-size:14.5px"><b>${esc(atE(r).t)}</b></div><div style="margin-top:4px">${chips(r.st)}</div></div>${maSpark(r)}</div>`).join("") || `<div class="note">지금은 15% 안까지 온 종목이 없어요.</div>`}</div>`;
  const oa = hot(by(["업종"])).filter((r) => r.score >= 92 || r.ev.some((e) => ["ihs", "hs", "cup"].includes(e.k))), others = [...oa.slice(0, 20), ...oa.slice(20).filter((r) => r.ev.some((e) => ["ihs", "hs", "cup"].includes(e.k))).slice(0, 8)], D = MAS_D.date || {};  // 업종: 큰 선 신호 20곳 + 차트 모양 돌파·이탈은 점수가 낮아도 (8곳까지)
  box.innerHTML = `<div class="kidbox">🐣 이동평균선 = 최근 며칠 종가의 평균을 이은 선이에요. <b>정배열</b> = 5·20·50·100·200일선이 위에서부터 차례로 = 올라가는 힘이 갖춰짐, <b>역배열</b> = 거꾸로. <b>골든크로스</b> = 짧은 선이 긴 선을 뚫고 위로, <b>데드크로스</b> = 아래로. 초록 ▲ = 오르는 쪽 신호 · 빨강 ▼ = 내리는 쪽 신호 · 막 생긴 신호일수록 위에 와요.<br><b>오른쪽 작은 차트</b> (최근 80일): 검정 굵은 선 = 주가 · <span style="color:#e85aad">분홍 = 50일선</span> · 검정 점선 = 200일선 · 동그라미 = 신호가 생긴 날. <b>누르면 바로 아래에 큰 차트</b>가 열리고 신호가 생긴 자리에 표시가 돼요 (또 누르면 닫혀요).<br><b>차트 모양</b>: <b>역헤드앤숄더</b> = 바닥에서 왼쪽 어깨·머리(가장 깊음)·오른쪽 어깨, 세 번 찍고 <b>목선</b>(두 반등 고점을 이은 선) 위로 올라서면 ▲ · <b>헤드앤숄더</b> = 거꾸로 천장에서 세 번 찍고 목선 아래로 내려가면 ▼ · <b>컵앤핸들</b> = 주봉으로 둥근 컵 + 짧은 손잡이, 손잡이 고점 위로 올라서면 ▲.<br><b>하락 추세선</b> = 내려오는 동안 고점과 고점을 이은 선. 주가가 이 선에 <b>닿으면</b> 넘는지 볼 자리, 종가가 선 <b>위로 올라서면</b> ▲ 돌파. 저점을 이은 선과 점점 모이면 <b>하락 쐐기</b>라고 불러요. <b>RSI 다이버전스</b> = 주가 저점은 더 낮아졌는데 RSI(힘 지표) 저점은 더 높음 → 내리는 힘이 약해졌다는 뜻 (▲) · 거꾸로 고점에서는 ▼.<br><b>긴 흐름 (주봉·월봉)</b>: 몇 년짜리 <b>하락 추세선</b>을 주봉·월봉 종가로 넘으면 ▲ · 오르는 동안 저점과 저점을 이은 <b>상승 추세선</b> 아래로 내려가면 ▼ · <b>200주선</b> = 약 4년 평균값, 크게 빠질 때 마지막으로 버티곤 해서 '침체 방어선'이라고 불러요 · <b>주봉 RSI 30 아래</b> = 많이 팔린 자리 (과매도) · <b>전고점</b> = 오래 못 넘던 옛 고점, 넘은 뒤 다시 내려오면 그 자리에서 버티는지 봐요 · <b>둥근 바닥</b> = 접시처럼 1~2년 천천히 바닥을 다지고 올라오는 모양. 이런 신호의 줄을 누르면 큰 차트가 주봉·월봉으로 열려요.</div>
    ${top.length ? `<div class="card" style="margin-top:10px;border:2px solid var(--bad)"><div class="chart-title"><b>🔥 먼저 볼 것</b> <span class="src">💼 보유 → ⭐ 관심·🤝 공동 · 큰 신호만</span></div>
      ${top.map((r) => `<div class="msrow"><div>${MA_G[r.g]} ${nm(r)} ${pill(r.ev[0], true)}<div style="font-size:14.5px;margin-top:2px"><b>${esc(r.ev[0].t)}</b></div></div>${maSpark(r)}</div>`).join("")}</div>` : `<div class="note">오늘 보유·관심·공동 종목에 큰 신호는 없어요.</div>`}
    ${athBox}${sect("📈 시장 지수 — 코스피 · 코스닥", ["지수"])}${PH}${sect("💼 보유", ["보유"])}${sect("⭐ 관심 · 🤝 공동", ["관심", "공동"])}
    ${others.length ? `<div class="card" style="margin-top:10px"><div class="chart-title"><b>🏁 업종 시총판 종목 — 가장 큰 신호만</b> <span class="src">우리 종목이 든 업종의 시총 15등 안 · 정배열·역배열 막 완성 · 200일선 돌파·이탈 · 50/200 교차 · 차트 모양 돌파·이탈 · 큰 순 ${others.length}곳</span></div>${others.map(card).join("")}</div>` : ""}
    <details class="fvt" style="margin-top:10px"><summary class="chart-title">ⓘ 왜 이 순서? · 어떻게 셌나 (눌러서 보기)</summary><ol class="irl" style="font-size:13px">
      <li><b>정배열·역배열이 막 갖춰짐</b> (5일 안) — 모든 선이 한 방향 = 추세가 확정되는 순간. 오래된 정배열은 신호가 아니라 상태 칩으로만</li>
      <li><b>200일선 돌파·이탈</b> (5일 안) — 기관·장기 투자자가 가장 많이 보는 선. 깨지면 큰 지지가 사라져 급락 조심, 다시 올라서면 많은 사람이 다시 봄 · 미국 종목은 조금 더 높게</li>
      <li><b>50·200일선 교차</b> (10일 안) — 월가에서 말하는 '골든크로스·데드크로스'</li>
      <li><b>20·50일선 교차</b> (5일 안) — 중간 길이 추세가 바뀜</li>
      <li><b>100일선(≈20주선) 회복·이탈</b> (5일 안) — 두 분기 동안 산 사람들의 평균값. 위에 있으면 멀리 보는 사람들이 아직 좋게 본다는 뜻</li>
      <li><b>50일선·20일선이 고개를 듦</b> — 오래 내려가던 선이 2~5일째 위로 꺾임 (50일선: 20일 중 15일 넘게 내리다 · 20일선: 15일 중 10일 넘게)</li>
      <li><b>곧 정배열</b> — 네 쌍 중 세 쌍이 차례대로이고 남은 한 쌍이 2% 안으로 붙음</li>
      <li><b>5·20일선 교차</b> (3일 안) — 짧은 신호라 소음이 많아 맨 아래</li></ol>
      <div class="note"><b>차트 모양은 따로 셈</b> (선 신호 사이에 점수대로 끼워 넣음): <b>역헤드앤숄더 목선 돌파 · 헤드앤숄더 목선 이탈</b> (일봉 종가, 5일 안) = 50·200일선 교차 바로 아래 · <b>컵앤핸들 돌파</b> (주봉 종가, 2주 안) = 그다음 · '만드는 중'은 곧 정배열 아래 (참고만).
      규칙: 머리가 두 어깨보다 3% 넘게 깊고(높고) · 두 어깨 높이 차 12% 안 · 목선에서 머리까지 8% 넘게 · 좌우 폭 차이 3배 안 · 전체 15~130거래일 · 목선 5% 안까지 오면 '만드는 중'. 컵앤핸들 = 25% 넘게 오른 뒤 12~40% 눌린 컵(7~65주) + 3~15% 눌린 손잡이(1~10주). 종가만 봐서 장중 꼬리는 못 봐요.</div>
      <div class="note"><b>하락 추세선 · RSI 다이버전스</b> (12/4 코스피 그림을 본뜸 · 📈 시장 지수와 우리 종목만): <b>하락 추세선</b> = 최근 130거래일 가장 높은 고점과 그 뒤 더 낮은 고점(좌우 6일 중 최고)을 이은 선, 고점에서 10% 넘게 내려왔고 사이에 선을 2% 넘게 넘은 적이 없어야 함 · 종가가 선 위로 올라선 지 5일 안 = <b>돌파</b> (역헤드앤숄더와 같은 점수) · 선까지 4% 안 = <b>닿음</b> (참고) · 저점을 이은 선도 내려오는데 윗선이 더 가파르면 '쐐기'.
      <b>RSI 다이버전스</b> = 최근 10일 안 저점(좌우 3일 중 최저 — 그래서 저점 3일 뒤부터 보임)이 8~70일 앞 저점보다 1% 넘게 낮은데 RSI 14 는 3 넘게 높음, 앞 저점 때 RSI 40 아래 (고점 쪽은 거꾸로, RSI 60 위). 100일선 회복 바로 아래 점수.</div>
      <div class="note"><b>긴 흐름 — 주봉·월봉</b> (12/5 치폴레·디즈니·옴니콤·엔비디아 그림을 본뜸 · 📈 시장 지수와 우리 종목만, 10년 치 종가): <b>추세선</b> = 일봉과 같은 식을 주봉(최근 130주)·월봉(최근 130달) 종가에 — 시작 고점이 130일 안이면 일봉, 130주 안이면 주봉, 더 옛날이면 월봉 신호로 한 번만. 돌파·이탈 = 주봉 6주·월봉 2달 안 (월봉의 마지막 봉은 아직 덜 찬 달). <b>상승 추세선</b>은 저점 두 개를 이은 선 (주가를 뒤집어 같은 식으로 계산해 여유 폭이 조금 달라요).
      <b>200주선</b> = 주봉 종가 200주 평균 · 3주 안에 위·아래로 지나감 = 큰 신호 · 반년 안 고점에서 17% 넘게 내려와 2주 안 가장 낮은 종가가 선 10% 안 = '근처' · <b>주봉 RSI</b> 14 가 3주 안에 30 아래.
      <b>전고점</b> = 2년 안 최고였고 13주 넘게 못 넘던 주봉 고점 · 넘은 지 2주 안 = 돌파 · 넘고 10% 넘게 더 올랐다가 그 값의 −3~+5% 로 내려옴 = 지지 시험 · 그 아래로 내려간 지 4주 안 = 아래로.
      <b>둥근 바닥</b> = 왼쪽 고점에서 15~50% 내려가 30주 넘게 다지고, 떨어진 폭의 3/4 을 되찾음 (바닥이 가운데쯤 · 급락 뒤 V 자는 아님) · 왼쪽 고점을 넘으면 돌파. 종가만 봐서 장중 꼬리는 못 봐요.</div>
      <div class="note"><b>🌕 올타임하이</b> (12/5 지니언스 월봉 글을 본뜸 · 우리 종목 + 업종 시총판 종목): <b>월봉 저항선</b> = 월봉 고가(장중 꼬리 포함) 가운데 가장 높았던 값 — 최근 3달은 빼고, 6달 넘게 지났고, 그 뒤 20% 넘게 빠진 적이 있어야 '의미 있는 고점' (계속 오르기만 한 종목은 안 띄움) · 종가가 그 아래 15% 안 = <b>바로 아래</b> (가까울수록 점수 큼, 86 − 남은 %) · 종가가 넘은 지 20거래일 안 = <b>돌파</b> · 한국 = 네이버 월봉 (상장 뒤 전부 · 수정주가) · 미국 = 야후 10년 일봉으로 만든 월봉이라 '○○년부터 가장 높음'으로 적어요 · 재료의 크기·신선함은 계산 못 함 → 📰 뉴스 링크로 직접.</div>
      <div class="note src">골든크로스가 200일선 아래에서 나오면 '바닥에서 돌아섬'으로 표시하고 조금 위로 올려요 (차트가 깨진 자리에서 나온 첫 신호) · 지지·저항은 계산하지 않아요 (직접 보기로 함) · 한국 = 네이버 일봉 ${esc(D.KR || "")} · 미국 = 야후 ${esc(D.US || "")} · 우선주는 보통주와 같아서 뺌 · ${esc(MAS_D.updated_at || "")} 계산 · 참고용 (매수·매도 추천 아님)</div></details>`;
}
function showView() {
  const nc = location.hash.match(/^#news\/(\w+)/), rc = location.hash.match(/^#reports\/(\w+)/);  // 종목 상세에서 들어오면 그 종목만
  const dc = location.hash.match(/^#draw(?:\/([\w.]+?))?(\/full)?$/);  // ✏️ 내 차트 (#draw/코드 = 그 종목 · 끝에 /full = 전체 화면으로, draw.js)
  NEWS_CODE = nc ? nc[1] : "";
  REP_CODE = rc ? rc[1] : "";
  // 처음 열면 🧾 실적 보유 탭 (사용자 11/5) — 🇰🇷 보유는 #kr · 🧾 실적 관심은 #earnw (11/8, 같은 화면을 관심 종목으로)
  const view = { "": "feed", "#": "feed", "#scenario": "scenario", "#kr": "main", "#pbr": "pbr", "#signal": "pbr", "#watch": "watch", "#uswatch": "uswatch", "#joint": "joint", "#market": "market", "#us": "us", "#earn": "earn", "#earnw": "earnw", "#earnj": "earnj", "#score": "score", "#news": "news", "#reports": "reports", "#industry": "industry", "#chart": "chart", "#compare": "compare", "#policy": "policy", "#pattern": "pattern", "#check": "check", "#exports": "exports", "#feed": "feed", "#all": "all", "#draw": "draw", "#fv": "fv", "#masig": "masig" }[nc ? "#news" : rc ? "#reports" : dc ? "#draw" : location.hash] || "main";
  $("#drawView").hidden = view !== "draw";
  if (view === "draw") dwOpen(dc[1], !!dc[2]);
  $("#fvView").hidden = view !== "fv";  // 📊 핀비즈식 차트 (fv.js, 내 차트와 따로)
  if (view === "fv") fvOpen();
  const eg = { earn: "보유", earnw: "관심", earnj: "공동" }[view];  // 🧾 실적 보유 · 관심 · 공동 (같은 화면, 종목 묶음만 바꿈)
  $("#earnView").hidden = !eg;
  if (eg) { EARN_GRP = eg; renderEarn(); }  // 보유·관심·공동을 바꿔도 전체/한국/미국 고른 건 그대로
  $("#chartView").hidden = view !== "chart";
  if (view === "chart") loadAlign();
  $("#masigView").hidden = view !== "masig";
  if (view === "masig") renderMaSig();
  $("#patternView").hidden = view !== "pattern";
  if (view === "pattern") loadPattern();
  $("#scenarioView").hidden = view !== "scenario";
  if (view === "scenario") loadScenario();
  $("#checkView").hidden = view !== "check";
  if (view === "check") renderCheck();
  $("#reportsView").hidden = view !== "reports";
  if (view === "reports") loadReports();
  $("#pbrView").hidden = view !== "pbr";
  $("#compareView").hidden = view !== "compare";
  if (view === "compare") renderCompare();
  $("#newsView").hidden = view !== "news";
  if (view === "news") loadNews();
  $("#industryView").hidden = view !== "industry";
  if (view === "industry") loadIndustry();
  $("#policyView").hidden = view !== "policy";
  if (view === "policy") renderPolicy();
  $("#exportsView").hidden = view !== "exports";
  if (view === "exports") renderExports();
  $("#feedView").hidden = view !== "feed";
  if (view === "feed") renderFeed();
  $("#allView").hidden = view !== "all";
  if (view === "all") renderAllTab();
  $("#marketView").hidden = view !== "market";
  $("#scoreView").hidden = view !== "score";
  if (view === "score") renderScore();
  // 🇰🇷 보유 / 🇺🇸 보유 는 같은 화면을 시장만 바꿔서 보여준다
  const mkt = view === "us" ? "US" : "KR";
  if ((view === "main" || view === "us") && MKT !== mkt) { MKT = mkt; renderTop(); renderCmp(); renderCards(); }
  $("#cmpTitle").textContent = MKT === "US" ? "미국 보유종목 비교표" : "한국 보유종목 비교표";
  $("#cardTitle").textContent = MKT === "US" ? "미국 보유종목 신호등" : "한국 보유종목 신호등";
  $("#mainView").hidden = !(view === "main" || view === "us");
  // 💼 보유 · ⭐ 관심 탭 하나씩, 안에서 🇰🇷 한국 · 🇺🇸 미국 (사용자 11/10: 실적 탭처럼) — #kr·#us·#watch·#uswatch 주소는 그대로
  document.querySelectorAll("#tabbar a").forEach((a) => a.classList.toggle("on", a.dataset.view === (eg ? "earn" : { us: "main", uswatch: "watch" }[view] || view)));
  tabGrp(document.querySelector("#tabbar a.on")?.dataset.g);  // 종목 상세처럼 탭이 없는 화면은 마지막 묶음 그대로
  document.querySelectorAll(".mktseg a").forEach((a) => a.classList.toggle("on", a.dataset.v === view));
  $("#watchView").hidden = !(view === "watch" || view === "uswatch");
  $("#jointView").hidden = view !== "joint";
  if (view === "market") drawMarketCharts(); // 숨겨진 상태에서 그린 차트는 크기가 0이라 보일 때 다시 그림
  if (view === "pbr") loadPBR();
  if (view === "watch" || view === "uswatch") renderWatchTab(view === "uswatch" ? "US" : "KR");
  if (view === "joint") { renderGroup("공동", "#jointCards"); renderCmp(CMP_T.joint); }
}
// 탭 묶음 (사용자 11/29 "틀을 직관적으로"): 윗줄 묶음 5개 → 아랫줄엔 그 묶음 탭만. 묶음을 누르면 그 묶음의 첫 탭으로 (지금 탭이 그 묶음이면 그대로)
function tabGrp(g) {
  if (!g) return;
  document.querySelectorAll("#tabgrp button").forEach((b) => b.classList.toggle("on", b.dataset.g === g));
  document.querySelectorAll("#tabbar a").forEach((a) => { a.hidden = a.dataset.g !== g; });
}
$("#tabgrp")?.addEventListener("click", (e) => {
  const g = e.target.closest("button")?.dataset.g;
  if (!g || document.querySelector("#tabbar a.on")?.dataset.g === g) return tabGrp(g);
  location.hash = document.querySelector(`#tabbar a[data-g="${g}"]`).getAttribute("href");
});
// ⭐ 관심 탭도 보유 탭처럼 🇰🇷/🇺🇸 따로 (같은 화면, 시장만 바꿈) — 2027 주도섹터 그림·빠른 판단 표는 한국 종목뿐이라 🇰🇷 에만, 🆕 상장 준비 회사는 🇺🇸 에만
function renderWatchTab(mk) {
  CMPW.mkt = mk;
  $("#watchTitle").textContent = mk === "US" ? "🇺🇸 미국 관심종목" : "🇰🇷 한국 관심종목";
  $("#watchSectors").hidden = $("#watchQuick").hidden = mk === "US";
  renderGroup("관심", "#watchFull", mk);
  renderCmp(CMP_T.watch);
  jumpBar("#watchFull", "#watchJump");
  if (mk === "KR") loadWatch();
  ipoWatch(mk);
}
// 🆕 상장 준비 중인 관심 회사 (keychart.yaml ipo — 아직 주가가 없어 신호등·비교표 대신 실적 카드만)
async function ipoWatch(mk) {
  $("#ipoWatch").innerHTML = "";
  if (mk !== "US") return;
  const L = (await keyLoad()).ipo || [];
  if (location.hash !== "#uswatch") return;  // 기다리는 사이 다른 탭으로 갔으면 그리지 않음
  $("#ipoWatch").innerHTML = L.length ? `<h3>🆕 상장 준비 중 <span class="src">아직 주식이 없어 적정주가·비교표는 상장 뒤에 · 공시·보도 숫자로 그림 · 매수·매도 추천 아님</span></h3>
    ${L.map((c) => `${(c.top || []).length ? `<div class="kidbox" style="margin-top:8px">📌 <b>${esc(c.name || "")} 핵심</b><ul class="irl">${c.top.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""}${keyCard(c, true)}`).join("")}` : "";
}
// 보유 말고도 보유종목처럼 다 추적하는 묶음 (stocks.yaml 의 watchlist = 관심, joint = 공동자산) — 매력적인 순 · mkt 를 주면 그 시장만
function renderGroup(g, el, mkt) {
  const rank = { green: 0, yellow: 1, red: 2, na: 3 }, mk = (c) => (c.market === "US" ? 1 : 0);
  const list = DASH.stocks.filter((c) => (grp(c) === g || (c.also || []).includes(g)) && (!mkt || (c.market === "US" ? "US" : "KR") === mkt)).sort((a, b) => mk(a) - mk(b) || (rank[a.verdict] ?? 3) - (rank[b.verdict] ?? 3) || (a.gap ?? 9) - (b.gap ?? 9));
  $(el).innerHTML = list.map(stockCard).join("") || `<div class="empty">config/stocks.yaml 의 ${g === "공동" ? "joint" : "watchlist"} 에 종목을 넣으면 여기에 보여요.</div>`;
  const ax = $({ "#watchFull": "#watchAccel", "#jointCards": "#jointAccel" }[el] || "#none");  // 📐 주봉 차트 모양 + 🚀 이익 증가율 가속 표 (보유 탭과 같은 칸, 11/5)
  if (ax) { ax.innerHTML = patAlertHTML(list) + accelHTML(list) + dotMapHTML(list, g, mkt); accSecFill(); }
  drawGauges(list);
  upFill();
  liGet().then(() => { const s = liStat(LI); if (s) LI_CODES.forEach((c) => $(el).querySelector(`.card.stock[data-code="${c}"] .pills`)?.insertAdjacentHTML("afterbegin", liPill(s))); });  // 🪨 셀 회사 카드에 리튬 한 줄
}

/* ---------- 🏭 산업 탭: 아마존 K-뷰티 Top100 품목 수 (config/amazon_kbeauty.yaml, 날마다 손으로 적음) ---------- */
let AMZ = null, AMZ_B = "";
/* ---------- 🗺 시장 그룹판 · 🔭 차트 스캔 (data/board.json · scan.json, collector/board.py — 밤·장 마감 뒤 따로 갱신) ---------- */
let BOARD = null, SCAN = null, SCAN_MKT = "kr";
const kcol = (v) => (v == null ? "" : v > 0 ? "kup" : v < 0 ? "kdn" : "");  // 오르면 빨강·내리면 파랑 (한국식)
const sg = (v, d = 0, u = "%") => (v == null ? "-" : `${v > 0 ? "+" : ""}${n(v, d)}${u}`);
function boardSpark(c) {
  const w = c.w.filter((v) => v != null);
  if (w.length < 10) return "";
  const W = 220, H = 74, x0 = 2, x1 = 186, top = 12, bot = 58, all = [...w, ...c.ma.filter((v) => v != null)];
  const lo = Math.min(...all), hi = Math.max(...all), X = (i) => x0 + ((x1 - x0) * i) / (c.w.length - 1), Y = (v) => bot - ((v - lo) / (hi - lo || 1)) * (bot - top);
  const path = (a) => a.map((v, i) => (v == null ? "" : `${i && a[i - 1] != null ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)}`)).join("");
  let g = `<path d="${path(c.ma)}" fill="none" stroke="var(--warn)" stroke-width="1.4" opacity=".85"/><path d="${path(c.w)}" fill="none" stroke="var(--ink)" stroke-width="1.3"/>`;
  c.dates.forEach((d, i) => { if (/\.(01|07)$/.test(d) && (i === 0 || c.dates[i - 1] !== d)) g += `<text x="${X(i)}" y="${H - 4}" text-anchor="middle" class="qx">${d}</text>`; });
  const li = c.w.length - 1;
  g += `<text x="${x1 + 3}" y="${Y(c.w[li]) + 4}" class="qv b">${sg(c.chg_2y)}</text>`;
  if (c.peak_2y != null && c.peak_2y > (c.chg_2y ?? 0) + 8) g += `<text x="${x1 + 3}" y="${top - 2}" class="qx">${sg(c.peak_2y)}</text>`;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(c.name)} 2년 주봉">${g}</svg>`;
}
function chipHTML(k, ch) {
  if (!ch) return "";
  const ar = ch.s === "up" ? "▲" : ch.s === "down" ? "▼" : ch.a ? "▲" : "▼";
  return `<span class="bchip ${ch.s}${ch.ch ? " chg" : ""}" title="${ch.s === "up" ? "이평 위·이평 상승" : ch.s === "down" ? "이평 아래·이평 하락" : "엇갈림"}${ch.ch ? " (오늘 바뀜)" : ""}">${k}${ar}</span>`;
}
// 🪜 와인스타인 4단계 판 (align.json stage ← collector/board.py stage) — 사용자 11/4: 스탠 와인스타인 『주식투자 최적의 타이밍을 잡는 법』 + 전달 그림 '한국 종목 단계 분포'
const STG = { 1: ["1단계", "바닥", "var(--muted)"], 2: ["2단계", "상승", "var(--bad)"], 3: ["3단계", "천장", "var(--warn)"], 4: ["4단계", "하락", "var(--s1)"] };
const stgTag = (s, run) => (STG[s] ? `<span class="sbadge" style="background:none;border:1.5px solid ${STG[s][2]};color:${STG[s][2]}">${STG[s][0]} ${STG[s][1]}${run ? ` · ${run}주째` : ""}</span>` : "");
const eun = (w) => ((w.charCodeAt(w.length - 1) - 0xac00) % 28 ? "은" : "는"), iga = (w) => ((w.charCodeAt(w.length - 1) - 0xac00) % 28 ? "이" : "가");
function stageSpark(c) {  // 2년 주봉 (검정) + 30주선 (주황) + 주마다 단계 배경색
  const W = 300, H = 112, x0 = 4, x1 = 258, top = 12, bot = 90, N = c.c.length;
  const vals = [...c.c, ...c.ma].filter((v) => v != null), lo = Math.min(...vals), hi = Math.max(...vals);
  const X = (i) => x0 + ((x1 - x0) * i) / (N - 1), Y = (v) => bot - ((v - lo) / (hi - lo || 1)) * (bot - top), bw = (x1 - x0) / (N - 1);
  let g = "";
  c.s.forEach((s, i) => { if (STG[s]) g += `<rect x="${(X(i) - bw / 2).toFixed(1)}" y="${top}" width="${(bw + 0.4).toFixed(1)}" height="${bot - top}" fill="${STG[s][2]}" fill-opacity=".14"/>`; });
  c.t.forEach((d, i) => { if (i && d.slice(0, 5) !== c.t[i - 1].slice(0, 5) && /\.(01|07)$/.test(d.slice(0, 5))) g += `<text x="${X(i)}" y="${H - 6}" text-anchor="middle" class="qx">${d.slice(0, 5)}</text>`; });
  const path = (a) => a.map((v, i) => (v == null ? "" : `${i && a[i - 1] != null ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)}`)).join("");
  g += `<path d="${path(c.ma)}" fill="none" stroke="var(--warn)" stroke-width="1.6"/><path d="${path(c.c)}" fill="none" stroke="var(--ink)" stroke-width="1.6"/>`;
  g += `<text x="${x1 + 3}" y="${Y(c.c[N - 1]) + 4}" class="qv b">${sg(c.chg_2y)}</text>`;
  if (c.peak_2y != null && c.peak_2y > (c.chg_2y ?? 0) + 8) g += `<text x="${x1 + 3}" y="${top + 2}" class="qx">${sg(c.peak_2y)}</text>`;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(c.name)} 2년 주봉·30주선·단계">${g}</svg>`;
}
function stageDist(S) {  // 주마다 판정 대상 종목의 단계 비율 (아래부터 2 → 1 → 3 → 4, 가운데 점선 = 50%)
  const W = 600, H = 182, x0 = 4, x1 = 510, top = 8, bot = 156, T = S.t, N = T.length;
  const X = (i) => x0 + ((x1 - x0) * i) / (N - 1), Y = (p) => bot - (p / 100) * (bot - top);
  let g = "", base = Array(N).fill(0);
  const labs = [];
  [2, 1, 3, 4].forEach((k) => {
    const v = (S.dist[`s${k}`] || []).map((x) => x ?? 0), up = base.map((b, i) => b + v[i]);
    const pts = [...up.map((u, i) => `${X(i).toFixed(1)},${Y(u).toFixed(1)}`), ...base.map((b, i) => `${X(i).toFixed(1)},${Y(b).toFixed(1)}`).reverse()];
    g += `<polygon points="${pts.join(" ")}" fill="${STG[k][2]}" fill-opacity=".5"/>`;
    labs.push({ y: Y((base[N - 1] + up[N - 1]) / 2) + 4, t: `${STG[k][0]} ${n(v[N - 1], 0)}%`, col: STG[k][2] });
    base = up;
  });
  labs.forEach((l, i) => { if (i && l.y > labs[i - 1].y - 12) l.y = labs[i - 1].y - 12; });  // 아래부터 쌓으며 글자가 안 겹치게
  g += labs.map((l) => `<text x="${x1 + 5}" y="${l.y.toFixed(1)}" class="qx" style="fill:${l.col};font-weight:700">${l.t}</text>`).join("");
  g += `<line x1="${x0}" x2="${x1}" y1="${Y(50)}" y2="${Y(50)}" stroke="var(--ink)" stroke-dasharray="4 3" opacity=".55"/>`;
  T.forEach((d, i) => { if (i && d.slice(0, 5) !== T[i - 1].slice(0, 5) && /\.(01|07)$/.test(d.slice(0, 5))) g += `<text x="${X(i)}" y="${H - 6}" text-anchor="middle" class="qx">${d.slice(0, 5)}</text>`; });
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="한국 종목 단계 분포 2년">${g}</svg>`;
}
function stageHTML(S, date) {
  if (!S?.sec?.length) return "";
  const secs = S.sec, D = S.dist, L = (S.t || []).length - 1, ago = Math.max(0, L - 4);
  const by = (k) => secs.filter((s) => s.st === k), nm = (a) => a.map((s) => s.name.split("·")[0]).join("·");
  const parts = [2, 1, 3, 4].map((k) => { const a = by(k); return !a.length ? (k === 2 ? "2단계는 없고" : "") : `${STG[k][0]} ${a.length}개${k !== 4 ? `(${nm(a)})` : ""}`; }).filter(Boolean);
  const chg = secs.filter((s) => s.prev && s.prev !== s.st);
  const pj = parts.join(", "), lc = pj.replace(/\)$/, "").slice(-1);
  const sum = `${S.idx.map((x) => `${x.name}${eun(x.name)} ${STG[x.st]?.[0] || "-"} ${x.run}주째(30주선 ${sg(x.gap, 0)})`).join(", ")}예요. 업종 ${secs.length}개 가운데 ${pj}${(lc.charCodeAt(0) - 0xac00) % 28 ? "이에요" : "예요"}.`
    + (chg.length ? ` 이번 주 ${chg.map((s) => `${s.name}${iga(s.name)} ${s.prev}→${s.st}단계`).join(", ")}로 바뀌었어요.` : "")
    + ` 종목 중 2단계 비중은 4주 전 ${n(D.s2[ago], 0)}% → ${n(D.s2[L], 0)}%, 4단계는 ${n(D.s4[ago], 0)}% → ${n(D.s4[L], 0)}%예요.`;
  const mem = (s) => `<details class="binfo" style="margin-top:4px"><summary class="src">ⓘ 구성 종목 ${s.n}개 · 어떤 업종을 묶었나</summary>
    <div class="src">${s.mem.slice(0, 40).map(([m, , st]) => `<span style="color:${STG[st]?.[2] || "inherit"}">●</span>${esc(m)}`).join(" · ")}${s.mem.length > 40 ? ` 외 ${s.mem.length - 40}개` : ""}</div>
    <div class="src" style="margin-top:4px">● 색 = 그 종목의 지금 단계 · 시가총액 큰 순 · 묶은 WICS 업종: ${(s.wics || []).map(esc).join(" · ")} · 이 업종 지수 = 위 종목들을 시가총액 크기만큼 섞음</div></details>`;
  const card = (c, idx) => `<div class="bcard"${idx ? ' style="border:2px solid var(--ink)"' : ""}><div class="bhd"><b>${esc(c.name)}</b><span class="${kcol(c.chg_w)} bchd">${sg(c.chg_w, 1)}</span></div>
    <div style="margin:2px 0">${stgTag(c.st, c.run)}${c.prev && c.prev !== c.st ? ` <span class="src">이번 주 ${c.prev}→${c.st}</span>` : ""}</div>${stageSpark(c)}
    <div class="src bft">${c.n ? `${c.n}종목 · ` : ""}30주선 대비 ${sg(c.gap, 0)} · 1개월 ${sg(c.r1m)}${c.rel3m != null ? ` · 3개월 상대 ${sg(c.rel3m, 0, "%p")}` : ""}${c.p2 != null ? ` · 종목 2단계 ${n(c.p2, 0)}%·4단계 ${n(c.p4, 0)}%` : ""}</div>${c.mem ? mem(c) : ""}</div>`;
  const rows = [[1, "바닥 (기초 다지기)", "오래 내린 뒤 30주선이 평평해지고, 주가가 선 위아래를 오가요", "아직 방향이 없어 기다리는 구간", "4단계 다음에 30주선이 평평하거나(4주 사이 ±1% 안) 주가와 선 방향이 엇갈림"],
    [2, "상승", "주가가 바닥 범위와 30주선 위로 올라서고, 선도 오르기 시작해요", "책에서 '사는 구간'으로 봐요 — 거래량이 같이 늘며 올라서면 더 믿을 만하다고 해요", "주가 > 30주선 그리고 30주선이 4주 전보다 +1% 넘게 오름"],
    [3, "천장", "많이 오른 뒤 30주선이 평평해지고, 주가가 선 위아래로 크게 흔들려요", "새로 사지 않고 번 것을 지키는 구간", "2단계 다음에 1단계와 같은 '애매한' 상태 (선이 평평하거나 방향이 엇갈림)"],
    [4, "하락", "주가가 30주선 아래로 내려가고, 선도 꺾여 내려가요", "책에서 '갖고 있지 말라'는 구간 — 싸 보여도 더 내릴 수 있다고 해요", "주가 < 30주선 그리고 30주선이 4주 전보다 -1% 넘게 내림"]];
  const how = `<details class="fvt"><summary class="chart-title" style="margin-top:8px">🔎 어떻게 나누나 — 책 내용 · 우리 계산 규칙 (눌러서 열기)</summary>
    <div class="kidbox" style="margin-top:6px">🐣 주가는 계절처럼 한 바퀴를 돌아요. 스탠 와인스타인은 <b>30주(약 7개월) 평균 가격선</b>을 기준으로 그 한 바퀴를 4단계로 나눴어요 — 땅을 다지고(1) · 오르고(2) · 꼭대기에서 흔들리고(3) · 내려가요(4). 그리고 다시 1단계로 돌아와요.</div>
    <div class="tbl-wrap"><table class="compact" style="width:100%;margin-top:6px"><thead><tr><th style="text-align:left">단계</th><th style="text-align:left">모양</th><th style="text-align:left">책에서 보는 법</th><th style="text-align:left">우리 계산 규칙</th></tr></thead><tbody>
      ${rows.map(([k, a, b, c2, d]) => `<tr><td style="text-align:left;white-space:nowrap"><b style="color:${STG[k][2]}">${k} ${a}</b></td><td style="text-align:left;white-space:normal">${b}</td><td style="text-align:left;white-space:normal">${c2}</td><td style="text-align:left;white-space:normal">${d}</td></tr>`).join("")}</tbody></table></div>
    <ul class="irl" style="margin-top:6px">
      <li>📅 주봉 = 금요일 종가 (끝난 주만) · 30주선 = 최근 30주 종가 평균 · 평일 아침·장 마감 뒤 다시 계산${date ? ` · 지금 ${esc(date)} 주 기준` : ""}</li>
      <li>🧮 처음 판정: 확실한 2·4단계가 나오기 전엔 30주선이 26주 전보다 높으면 3, 낮으면 1 · 그 뒤로는 '바로 전 확실한 단계'를 기억해서 2 다음 애매함 = 3, 4 다음 애매함 = 1</li>
      <li>👥 판정 대상 = 코스피·코스닥 보통주 중 그 주 시가총액 3,000억 이상 ${n(S.n)}종목 (리츠·인프라 펀드 빼고 — 📈 주봉 정배열과 같은 종목들)</li>
      <li>🏭 업종 = FnGuide WICS 업종(와이즈리포트)을 ${secs.length}개로 묶음 (3종목 미만 묶음은 뺌) · 업종 지수 = 그 업종 종목을 시가총액 크기만큼 섞어 매주 수익률을 이어 붙인 값 · 카드의 ⓘ 에 묶은 종목·업종</li>
      <li>📊 분포 그림 = 주마다 판정 대상 중 각 단계 종목 비율 · 빨강(2단계)이 두꺼울수록 오르는 종목이 많은 시장, 파랑(4단계)이 두꺼울수록 내리는 종목이 많은 시장</li>
      <li>🔢 카드 숫자: 30주선 대비 = 업종 지수 ÷ 30주선 − 1 · 1개월 = 4주 수익률 · 3개월 상대 = 13주 수익률 − 코스피 13주 수익률 · 종목 2단계·4단계 = 그 업종 종목 중 지금 2·4단계 비율 · 배경색 = 그 주의 업종 단계 · 코스피·코스닥 = 야후 지수 주봉</li>
      <li>⚠ 한계: 지금 시총 3,000억 이상인 종목으로만 과거를 계산해서 예전에 컸다가 작아진 종목은 빠져요 (생존 편향) · 책은 저항선·거래량·상대강도까지 눈으로 보지만 여기선 30주선 규칙만 기계적으로 써요 · 참고용 (매수·매도 추천 아님)</li></ul>
    <div class="note src">📚 스탠 와인스타인 『주식투자 최적의 타이밍을 잡는 법』(원서 Secrets for Profiting in Bull and Bear Markets) · 🗣 11/3 전달 글 (주식하는하루키 블로그): 사이클 주식(조선·방산·유행 타는 소비재)이나 한 번 크게 오른 주식에 잘 맞는 방법 · 지금 한국 업종 대부분(약 80%)이 3~4단계, 1~2단계는 20% 정도 · 다시 1~2단계로 가려면 매출·영업이익이 빨라지거나 앞으로의 기대가 올라가야 하는데 그런 업종이 아직 잘 안 보인다는 개인 의견 → 🚀 '이익 증가율이 1년 전보다 높아지나' 표(보유·관심 탭)와 같이 보기</div></details>`;
  return `<h3 data-jump="stage" data-jname="🪜 4단계 (한국)">🪜 와인스타인 4단계 — 한국 업종·종목 <span class="src">2년 주봉 · 30주선 · ${esc(date || "")} 주</span></h3>
    <div class="kidbox">${esc(sum)}</div>
    <div class="card" style="margin-top:8px;padding:8px 10px"><div class="chart-title"><b>한국 종목 단계 분포 · 2년 주봉</b></div>
      <div class="src">판정 대상 ${n(S.n)}종목 · 2단계 ${n(D.s2[L], 0)}% (4주 전 ${n(D.s2[ago], 0)}%) · 4단계 ${n(D.s4[L], 0)}% (4주 전 ${n(D.s4[ago], 0)}%) · 가운데 점선 = 50% · 빨강(2단계)이 두꺼울수록 사기 좋은 시장, 파랑(4단계)이 두꺼울수록 피할 시장 (책의 시각)</div>${stageDist(S)}</div>
    <div class="bgrid" style="margin-top:8px">${S.idx.map((x) => card(x, true)).join("")}${secs.map((s) => card(s)).join("")}</div>${how}`;
}
function boardHTML() {
  const B = BOARD;
  if (!B?.kr && !B?.us) return "";
  // ⓘ 무엇을 따라가나 (사용자 11/4): ETF 이름·기초지수 설명·상위 10 구성 종목 + 이 카드 숫자의 출처 (board.py etf_info, 7일마다)
  const info = (c, kr) => {
    const e = (B.etf || {})[c.sym] || {}, top = e.top || [];
    const what = kr && c.idx ? `${c.sym === "KOSPI" ? "유가증권시장(코스피)" : "코스닥시장"}에 상장된 종목 전체를 시가총액 크기만큼 섞은 지수예요 (큰 회사일수록 많이 반영).`
      : kr ? `${esc(e.n || `${c.sym} ETF`)}${e.by ? ` · ${esc(e.by)}` : ""}${e.aum ? ` · 순자산 ${esc(e.aum)}원` : ""}<br>${esc(e.desc || "")}` : `${esc(c.sym)} ETF — 아래 종목들을 이 비중대로 담아요.`;
    const list = top.length ? `<div class="src" style="margin-top:4px"><b>담은 종목 상위 ${top.length}</b>${e.cnt ? ` (전체 ${e.cnt}종목)` : ""}: ${top.map((t) => `${esc(t.n)} ${t.w == null ? "" : n(t.w, 1) + "%"}`).join(" · ")}</div>`
      : !c.idx || !kr ? `<div class="src" style="margin-top:4px">${kr ? "구성 종목 목록은 다음 갱신(KRX 자료) 때 채워져요." : "보유 종목 목록이 없는 ETF예요 (금·은·원유·코인처럼 실물·선물을 담음)."}</div>` : "";
    const src = kr && c.idx ? `가격 = 야후 ${c.sym === "KOSPI" ? "^KS11" : "^KQ11"} 지수` : kr ? `가격 = 네이버 ETF 일봉 (시장 가격) · 구성 = KRX 납입자산구성내역(PDF)` : `가격 = 야후 수정주가 · 구성 = 야후 상위 10 보유`;
    return `<details class="binfo" style="margin-top:4px"><summary class="src">ⓘ 무엇을 따라가나 · 구성 종목</summary><div class="src">${what}</div>${list}
      <div class="src" style="margin-top:4px">📏 ${src} · 칩: 일 = 50일선 · 주 = 30주선 · 월 = 10개월선 (선 위·선 오름 = ▲) · 2년 그림 = 주봉 종가와 30주선${c.idx ? "" : ` · 3개월 상대 = 이 ETF 3개월 수익률 − ${kr ? "코스피" : "S&P500(SPY)"} 3개월 수익률`}</div></details>`;
  };
  const card = (c, kr) => {
    const chg = Object.values(c.chips || {}).some((x) => x?.ch);
    return `<div class="bcard${c.idx ? " idx" : ""}${chg ? " bchg" : ""}"><div class="bhd"><b>${esc(c.name)}</b> <span class="src">${esc(c.idx ? "" : kr ? `${c.sym} ETF` : c.sym)}</span><span class="${kcol(c.chg_d)} bchd">${sg(c.chg_d, 1)}</span></div>
      ${boardSpark(c)}
      <div class="bchips">${chipHTML("일", c.chips?.d)}${chipHTML("주", c.chips?.w)}${chipHTML("월", c.chips?.m)}</div>
      <div class="src bft">1주 <b class="${kcol(c.r1w)}">${sg(c.r1w, 1)}</b> · 올해 <b class="${kcol(c.ytd)}">${sg(c.ytd, 1)}</b> · 1개월 ${sg(c.r1m)} · ${c.idx ? `52주 고점 대비 ${sg(c.dd52)}` : `3개월 상대 ${sg(c.rel3m, 0, "%p")}`}</div>${info(c, kr)}</div>`;
  };
  // 지수는 정해진 순서로 맨 앞 (코스피·코스닥 / S&P500·나스닥100·러셀2000·동일가중), 업종은 3개월 상대 강도 센 순서
  const IO = ["KOSPI", "KOSDAQ", "SPY", "QQQ", "IWM", "RSP"], r3 = (c) => c.rel3m ?? -999;
  const order = (list) => [...list.filter((c) => c.idx).sort((a, b) => IO.indexOf(a.sym) - IO.indexOf(b.sym)), ...list.filter((c) => !c.idx).sort((a, b) => r3(b) - r3(a))];
  const sec = (t, list, kr, jn) => (list?.length ? `<h3 data-jump="${jn}" data-jname="${jn}">${t}</h3><div class="bgrid">${order(list).map((c) => card(c, kr)).join("")}</div>` : "");
  return `<h2 data-jump="board" data-jname="🗺 시장 그룹판">🗺 시장 그룹판 <span class="src">일·주·월 추세 · 2년 주봉 종가와 30주선 · ${esc(B.updated_at || "")}</span></h2>
    <div class="note src">칩: <span class="bchip up">일▲</span> 이평 위·이평 상승 · <span class="bchip down">주▼</span> 이평 아래·이평 하락 · <span class="bchip mix">월▲</span> 엇갈림 · <span class="bchip up chg">일▲</span> 오늘 바뀜 · 일 = 50일선, 주 = 30주선, 월 = 10개월선 · 업종은 3개월 상대수익률(지수 대비) 순 · 주황 테두리 = 오늘 칩이 바뀐 곳 · 카드의 ⓘ 를 누르면 무엇을 따라가는지·구성 종목</div>
    ${sec("🇰🇷 한국 — 업종은 KRX 업종지수(구성종목 시총 가중)를 따라가는 ETF", B.kr, true, "🇰🇷 한국 업종")}${stageHTML(ALIGN?.stage, ALIGN?.date)}${sec("🇺🇸 미국 — 지수·섹터·산업 ETF", B.us, false, "🇺🇸 미국 업종")}${aiHTML(B.ai)}`;
}
// 🤖 주요 AI 인프라 상승추세 판단: 일봉 종가(검정) + 200일선(파랑) · 🟢 200일선 위 · 🟠 아래로 내려옴 (한 달 안에 바뀌면 🟢→🟠)
function aiHTML(list) {
  if (!list?.length) return "";
  const dot = (s) => `<span style="color:${s === "up" ? "var(--good)" : "var(--warn)"};font-size:18px">●</span>`;
  const card = (c) => {
    const W = 320, H = 170, x0 = 34, x1 = 312, top = 14, bot = 146, all = [...c.c, ...c.ma].filter((v) => v != null);
    const lo = Math.min(...all), hi = Math.max(...all), X = (i) => x0 + ((x1 - x0) * i) / (c.c.length - 1), Y = (v) => bot - ((v - lo) / (hi - lo || 1)) * (bot - top);
    const path = (a) => a.map((v, i) => (v == null ? "" : `${i && a[i - 1] != null ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)}`)).join("");
    let g = [lo, (lo + hi) / 2, hi].map((v) => `<line x1="${x0}" x2="${x1}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--grid)"/><text x="${x0 - 4}" y="${Y(v) + 4}" text-anchor="end" class="qx">${n(v, v < 100 ? 1 : 0)}</text>`).join("");
    c.t.forEach((d, i) => { if (i && d.slice(0, 5) !== c.t[i - 1].slice(0, 5) && /\.(01|04|07|10)$/.test(d.slice(0, 5))) g += `<text x="${X(i)}" y="${H - 6}" text-anchor="middle" class="qx">${d.slice(0, 5)}</text>`; });
    g += `<path d="${path(c.ma)}" fill="none" stroke="var(--s1)" stroke-width="3"/><path d="${path(c.c)}" fill="none" stroke="var(--ink)" stroke-width="2"/>`;
    const L = c.c.length - 1, flip = c.days <= 20;  // 한 달(20거래일) 안에 상태가 바뀌었으면 끝을 동그라미로
    if (flip) g += `<circle cx="${X(L) - 6}" cy="${Y(c.c[L])}" r="16" fill="${c.s === "up" ? "var(--good)" : "var(--warn)"}" fill-opacity=".18" stroke="${c.s === "up" ? "var(--good)" : "var(--warn)"}" stroke-width="2"/>`;
    g += tipCols(X, (x1 - x0) / L, top, bot, c.t.map((d, i) => `${d}\n종가 $${n(c.c[i], 2)}${c.ma[i] != null ? `\n200일선 $${n(c.ma[i], 2)}` : ""}`));
    const sig = flip ? `${dot(c.s === "up" ? "down" : "up")}→${dot(c.s)}` : dot(c.s);
    return `<div class="card" style="padding:8px 10px"><div class="bhd"><b>${esc(c.name)}</b> <span class="src">${esc(c.what)} · ${esc(c.sym)}</span><span class="bchd">${sig}</span></div>
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(c.name)} 일봉과 200일선">${g}</svg>
      <div class="src">$${n(c.c[L], 2)} <span class="${kcol(c.chg_d)}">${sg(c.chg_d, 1)}</span> · 200일선 $${n(c.ma[L], 2)} 대비 <b style="color:${c.s === "up" ? "var(--good)" : "var(--warn-ink)"}">${sg(c.gap, 1)}</b> · ${c.s === "up" ? "위" : "아래"} ${c.days}일째</div></div>`;
  };
  const down = list.filter((c) => c.s === "down");
  return `<h3 data-jump="ai" data-jname="🤖 AI 인프라 200일선">🤖 주요 AI 인프라 상승추세 판단 <span class="src">일봉 약 10개월 · 검정 = 종가 · <span style="color:var(--s1)">━</span> 200일선</span></h3>
    <div class="kidbox">🐣 200일선은 지난 200일(약 10개월) 평균 가격이에요. 주가가 이 선 위에 있으면 큰 흐름이 올라가는 중(🟢), 아래로 내려오면 큰 흐름이 꺾일 수 있다는 경고(🟠)예요. 지금 6곳 중 <b>${down.length}곳</b>${down.length ? `(${down.map((c) => esc(c.name)).join("·")})` : ""}이 200일선 아래예요.</div>
    <div class="grid g2" style="margin-top:8px">${list.map(card).join("")}</div>
    <div class="note src">${dot("up")} 200일선 위 · ${dot("down")} 200일선 아래 · ${dot("up")}→${dot("down")} 최근 한 달 안에 아래로 내려옴 (동그라미) · 사용자 전달 '주요 AI인프라 상승추세 판단'(10/31) 6종목 · 야후 수정주가 · 기술적 분석은 참고 수단일 뿐이에요 (매수·매도 추천 아님)</div>`;
}
// ✏️ 선 그은 차트 (board.json draw ← collector/board.py draw): 오닐 컵위드핸들 · 200일선 · 지지선·저항선 채널 — 갱신 때마다 새 가격으로 다시 계산
const DRAWBOX = [];  // 카드마다 (봉) => 차트 HTML
document.addEventListener("click", (e) => {
  const b = e.target.closest(".dtfseg [data-dtf]"); if (!b) return;
  const seg = b.closest(".dtfseg"), i = seg.dataset.di, box = document.querySelector(`.cbox[data-di="${i}"]`);
  if (!box || !DRAWBOX[i]) return;
  seg.querySelectorAll("[data-dtf]").forEach((x) => x.classList.toggle("on", x === b));
  box.innerHTML = DRAWBOX[i](b.dataset.dtf);
});
function drawHTML(list, at) {
  if (!list?.length) return "";
  const ST = { up: "컵 오른쪽이 올라오는 중", lip: "컵 오른쪽 입술 · 손잡이는 아직", handle: "손잡이 만드는 중", out: "손잡이 고점 돌파" };
  const ok = (b) => (b ? "✅" : "⬜");
  const card = (x, i) => {
    const fmt = (v) => (x.kr ? n(v, 2) : `$${n(v, 2)}`), wk = x.tf === "w", u = wk ? "주" : "일", p = x.cup, q = x.chn, m = x.ma200, t = x.ch.t, N = t.length;
    const lines = [], al = x.align, vs = x.vs;
    // 한국식 이평선 카드 (코스피, 사용자 전달 글 11/4): 이평선 배열 · 거래량 지지대 · 갭 상승
    if (al) { const ks = Object.keys(al.v); lines.push(`📉 이평선 ${ks.join("·")}일: <b style="color:${al.st === "역배열" ? "var(--warn-ink)" : al.st === "정배열" ? "var(--good)" : "inherit"}">${al.st}</b> ${al.run}일째${al.below_all ? " · <b>종가가 모든 이평선 아래</b>" : ""}`
      + `<div class="src">${ks.map((k) => `${k}일 ${fmt(al.v[k])} (${sg((x.last / al.v[k] - 1) * 100, 1)})`).join(" · ")} — 괄호 = 지금 종가가 그 선보다 얼마나 위·아래</div>`); }
    if (vs) lines.push(`🧱 거래량 지지대: <b>${fmt(vs.lo)} ~ ${fmt(vs.hi)}</b> (지금 대비 ${sg((vs.hi / x.last - 1) * 100, 1)}) — 최근 ${vs.n}일 거래량의 ${n(vs.share, 0)}% 가 이 가격대`
      + `<div class="src">지금 가격 아래에서 거래량이 가장 많이 쌓인 가격 칸 · 많이 사고판 가격일수록 받침이 강하지만, 깨지면 떨어지는 힘도 커요</div>`);
    if (x.gap) lines.push(`⤴ ${t[x.gap.i]} 갭 상승 (시가 ${sg(x.gap.pct, 1)}, 하루 종일 전날 고가 위) — 본전 매물을 건너뛰는 오름`);
    const w50 = wk ? x.ch.ma?.["50"]?.at(-1) : null;  // 주봉은 50주선(≈1년 평균)도
    if (m) lines.push(`200일선 ${fmt(m.v)} 대비 <b style="color:${m.s === "up" ? "var(--good)" : "var(--warn-ink)"}">${sg(m.gap, 1)}</b> · ${m.s === "up" ? "위" : "아래"} ${m.days}일째${Math.abs(m.gap) <= 3 ? " · <b>200일선 시험 중</b> (±3% 안)" : ""}${w50 ? ` · 50주선 ${fmt(w50)} 대비 ${sg((x.last / w50 - 1) * 100, 1)}` : ""}`);
    const w2 = x.w200;  // 🛡 200주선 (약 4년 평균) — 사용자 11/22 엔비디아 글 '대형 우량주 방어선 · 침체 방어선'
    if (w2) lines.push(`🛡 200주선 (침체 방어선) ${fmt(w2.v)} 대비 <b style="color:${w2.gap >= 0 ? "inherit" : "var(--warn-ink)"}">${sg(w2.gap, 1)}</b>${Math.abs(w2.gap) <= 5 ? " · <b>200주선 시험 중</b> (±5% 안)" : w2.gap < 0 ? " · <b>200주선 아래</b>" : ""} · 2년 고점 대비 <b>${sg(w2.dd, 0)}</b>`);
    if (p) lines.push(`☕ 컵위드핸들: <b>${ST[p.st]}</b> — ${t[p.a]} 고점 ${fmt(p.H)} → ${p.depth}% 눌린 바닥(${t[p.b]}) → 지금 왼쪽 고점의 ${Math.round((x.last / p.H) * 100)}%`
      + `<div class="src">오닐 조건: 앞선 상승 +${p.pre}% ${ok(p.pre >= 25)} · 깊이 ${p.depth}% ${ok(p.depth <= 33)}(12~33%) · 기간 ${p.wk}주 ${ok(p.wk >= 7)}(7주+) · 손잡이 ${p.st === "handle" || p.st === "out" ? `${n(p.dip, 1)}% 눌림 ✅` : "⬜ 아직"}</div>`);
    if (q) lines.push(`📏 채널: <b style="color:${q.st === "below" ? "var(--warn-ink)" : "inherit"}">${q.st === "below" ? "지지선 아래로 이탈" : q.st === "above" ? "저항선 위" : "채널 안"}</b> ${q.run}${u === "주" ? "주" : "일"}째 — 지지선 ${fmt(q.lo)} (${sg((x.last / q.lo - 1) * 100, 1)}) · 저항선 ${fmt(q.up)} (${sg((x.last / q.up - 1) * 100, 1)})`
      + `<div class="src">${q.a >= 0 ? t[q.a] : ""} 저점과 ${t[q.b]} 저점을 이은 지지선 (그 사이 한 번도 안 깨짐) · 저항선은 같은 기울기${q.was_above && q.st !== "above" ? " · 한때 저항선 위로 올라갔다가 다시 내려옴" : ""}</div>`);
    const M = x.mm;  // Ⓜ M자 (쌍봉): 고점과 고점·저점과 저점이 낮아짐 (사용자 11/6 EWY 주봉 그림)
    if (M) lines.push(`Ⓜ M자(쌍봉): <b style="color:${M.st === "form" ? "inherit" : "var(--warn-ink)"}">${{ below: "고점도 저점도 낮아짐 — 가운데 골(목선) 아래", dipped: "목선 아래로 갔다가 다시 위", form: "두 번째 고점이 더 낮음 · 목선은 아직 위" }[M.st]}</b>`
      + `<div class="src">고점 ${t[M.a]} ${fmt(M.A)} → ${t[M.c]} ${fmt(M.C)} (<b>${sg(M.lh, 1)}</b>) · 저점 ${t[M.b]} ${fmt(M.B)} → ${t[M.d]} ${fmt(M.D)} (<b>${sg(M.ll, 1)}</b>) · 목선 = 두 고점 사이 가장 낮은 종가 ${fmt(M.B)}, 지금 ${sg((x.last / M.B - 1) * 100, 1)}</div>`);
    const over = (X, Y) => {
      let g = "";
      const path = (pts) => pts.map(([i, v], j) => `${j ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join("");
      if (M) g += `<path d="${path([[M.s, x.ch.c[M.s]], [M.a, M.A], [M.b, M.B], [M.c, M.C], [N - 1, x.last]])}" fill="none" stroke="var(--warn)" stroke-width="6" stroke-opacity=".7" stroke-linecap="round" stroke-linejoin="round"/>`
        + `<line x1="${X(M.b)}" x2="${X(N - 1)}" y1="${Y(M.B)}" y2="${Y(M.B)}" stroke="var(--warn-ink)" stroke-width="1.5" stroke-dasharray="5 4"/>`
        + [[M.a, M.A, "고점1"], [M.c, M.C, "고점2"], [M.b, M.B, "저점1"]].map(([i, v, s], j) => `<text x="${X(i)}" y="${Y(v) + (j < 2 ? -8 : 16)}" text-anchor="middle" class="qx" style="font-weight:700">${s}</text>`).join("");
      if (p) g += `<path d="${path(p.path.map((v, j) => [p.a + j, v]))}" transform="translate(0,7)" fill="none" stroke="var(--good)" stroke-width="9" stroke-opacity=".3" stroke-linecap="round" stroke-linejoin="round"/>`;
      if (q) {
        const i0 = Math.max(0, q.a), ln = (k) => path(Array.from({ length: N - i0 }, (_, j) => [i0 + j, Math.exp(q.la + q.s * (i0 + j - q.a) + k)]));
        g += `<path d="${ln(0)}" fill="none" stroke="var(--s7)" stroke-width="2.5" opacity=".8"/><path d="${ln(q.off)}" fill="none" stroke="var(--s7)" stroke-width="2.5" opacity=".8"/>`
          + [q.a, q.b].filter((i) => i >= 0).map((i) => `<circle cx="${X(i)}" cy="${Y(Math.exp(q.la + q.s * (i - q.a)))}" r="4" fill="var(--s7)"/>`).join("");
      }
      if (w2 && Math.abs(w2.gap) <= 5) g += `<circle cx="${X(N - 1)}" cy="${Y(w2.v)}" r="14" fill="none" stroke="#2f6db5" stroke-width="3"/>`;
      if (m && !wk && Math.abs(m.gap) <= 3) g += `<circle cx="${X(N - 1)}" cy="${Y(m.v)}" r="14" fill="none" stroke="var(--good)" stroke-width="3"/>`;
      if (vs) g += `<rect x="${X(0)}" y="${Y(vs.hi)}" width="${X(N - 1) - X(0)}" height="${Math.max(2, Y(vs.lo) - Y(vs.hi))}" fill="var(--bad)" fill-opacity=".12"/><line x1="${X(0)}" x2="${X(N - 1)}" y1="${Y(vs.lo)}" y2="${Y(vs.lo)}" stroke="var(--bad)" stroke-width="2"/>`;
      return g;
    };
    const ref = p ? (p.st === "handle" || p.st === "out" ? { v: p.R, t: "손잡이 고점" } : { v: p.H, t: "컵 왼쪽 고점" }) : null;
    // 📅 일봉·주봉·월봉·연봉 (사용자 11/4) — 기본 봉엔 계산한 선까지, 다른 봉은 캔들 + 이평선만 (board.py draw tfs)
    const TFN = { d: "일봉", w: "주봉", m: "월봉", y: "연봉" };
    const cap = (tf) => (tf === x.tf ? `${wk ? `주봉 2년 · 로그 눈금 · 초록 20주선 · 회색 50주선(≈1년 평균)${w2 ? " · 파랑 200주선(≈4년 평균)" : ""}` : al ? "일봉 약 10개월 · 파랑 5일 · 초록 20일 · 주황 60일 · 빨강 120일선" : "일봉 약 10개월 · 초록 20일선 · 회색 50일선 · 주황 200일선"}${vs ? " · 빨간 띠 = 거래량 지지대" : ""}${q ? " · 보라 = 지지선·저항선" : ""}${p ? " · 연두 띠 = 컵 모양" : ""}${M ? " · 주황 굵은 선 = M자 · 점선 = 목선" : ""}`
      : `${{ d: "일봉 약 10개월", w: "주봉 2년 · 로그 눈금", m: "월봉 10년 · 로그 눈금", y: "연봉 (올해 봉은 진행 중) · 로그 눈금" }[tf]} · 이평선 ${Object.keys(x.tfs[tf]?.ma || {}).join("·")}${{ d: "일", w: "주", m: "개월", y: "년" }[tf]}${tf === "w" ? " (30주선 = 와인스타인 기준선)" : ""} · 계산한 선은 ${TFN[x.tf]}에서만`);
    DRAWBOX[i] = (tf) => (tf === x.tf || x.tfs?.[tf] ? `${tf === x.tf ? candleSVG(x.ch, x.tf, fmt, ref, over) : candleSVG(x.tfs[tf], tf, fmt)}<div class="src">${cap(tf)} · ${esc(x.date)} 종가</div>` : "");
    const tfBtn = `<div class="seg dtfseg" data-di="${i}" style="margin-top:6px">${["d", "w", "m", "y"].filter((k) => k === x.tf || x.tfs?.[k]).map((k) => `<button data-dtf="${k}" class="${k === x.tf ? "on" : ""}">${TFN[k]}</button>`).join("")}</div>`;
    return `<div class="card" style="padding:8px 10px"><div class="bhd"><b style="font-size:17px">${esc(x.kr ? x.name : x.sym)}</b> <span class="src">${esc(x.kr ? "지수 · 포인트" : x.name)}</span><span class="bchd"><b>${fmt(x.last)}</b> <span class="${kcol(m?.chg_d)}">${sg(m?.chg_d, 1)}</span></span></div>
      ${lines.map((l) => `<div style="margin-top:4px">${l}</div>`).join("")}
      ${tfBtn}<div class="cbox" data-di="${i}">${DRAWBOX[i](x.tf)}</div>
      ${x.memo ? `<div class="note src">🗣 ${esc(x.memo)}</div>` : ""}</div>`;
  };
  return `<h2 data-jump="draw" data-jname="✏️ 선 그은 차트">✏️ 선 그은 차트 <span class="src">컵위드핸들 · 200일선 · 200주선 · 지지선·저항선 채널 · M자 · 역배열·거래량 지지대 · 일·주·월·연봉 · ${esc(at || "")}</span></h2>
    <div class="grid g2">${list.map(card).join("")}</div>
    <div class="kidbox">🐣 <b>컵위드핸들</b>(윌리엄 오닐): 주가가 커피잔처럼 둥글게 내려갔다 올라온 뒤, 손잡이처럼 살짝 쉬었다가 손잡이 고점을 넘는 모양이에요. <b>200일선</b>: 약 10개월 평균 가격 — 위에 있으면 큰 흐름이 위쪽이에요. <b>200주선</b>: 약 4년 평균 가격 — 대형 우량주가 크게 빠질 때 자주 멈춘 자리라 '침체 방어선'이라고도 불러요. 닿으면 짧은 반등이 자주 나오지만, 다시 오르는 흐름이 되기까진 시간이 걸리기도 해요. <b>채널</b>: 바닥끼리 이은 선(지지선)과, 같은 기울기로 꼭대기에 닿는 선(저항선) 사이 길 — 지지선 아래로 내려오면 오르던 길을 벗어난 거예요. <b>역배열</b>: 이평선은 그 기간에 산 사람들의 평균 가격(평단)이에요. 긴 선(120일)이 맨 위·짧은 선(5일)이 맨 아래로 줄 서면, 6개월 안에 산 사람이 모두 손해 중이라 오를 때마다 '본전이면 팔자'는 물량이 겹겹이 나와요. <b>거래량 지지대</b>: 많이 사고판 가격대라 받침이 강해요 — 대신 깨지면 떨어지는 힘도 커요. <b>M자(쌍봉)</b>: 한 번 꼭대기를 찍고 내려왔다가 다시 올라갔는데 첫 꼭대기를 못 넘고(고점이 낮아짐) 또 내려와요. 두 꼭대기 사이 골(목선)까지 깨면 저점도 낮아진 것 — 오르던 흐름이 꺾였다는 신호로 봐요.</div>
    <div class="note src">선은 사람이 긋지 않고 갱신 때마다 같은 규칙으로 다시 계산해요 (평일 아침·한국장 마감 뒤 + 일~목 저녁 8시~새벽 2시 매시간) · 야후, 배당 안 깎은 가격 (증권사 차트와 같은 숫자) · 채널은 로그 가격 기준 · 기술적 분석은 참고 수단일 뿐이에요 (매수·매도 추천 아님)</div>`;
}
// 캔들 차트 (일봉 2년 · 주봉 5년 · 월봉 10년): 이평선 · RS 선(지수 대비) · 거래량 · 마지막 가격 · 기준선(전일 종가 / 12주 고점)
function candleSVG(ch, kind, fmt, ref, over) {  // over(X, Y, lo, hi) = 위에 덧그릴 선 (가격 칸 밖은 잘림)
  if (!ch?.c?.length) return "";
  const N = ch.c.length, W = 600, x0 = 4, x1 = 540, top = 14, bot = 168, rs0 = 178, rs1 = 206, v0 = 214, v1 = 250, H = 262, logS = kind !== "d";
  const fit = (ch.fit || []).flatMap((k) => ch.ma?.[k] || []).filter((v) => v > 0);  // fit = 눈금 안에 꼭 넣을 이평선 (엔비디아 200주선: 2년 전엔 캔들보다 한참 아래)
  const lows = [...ch.l.filter((v) => v > 0), ...fit], his = [...ch.h.filter((v) => v > 0), ...fit], lo = Math.min(...lows), hi = Math.max(...his);
  const f = (v) => (logS ? Math.log(v) : v), Y = (v) => bot - ((f(v) - f(lo)) / (f(hi) - f(lo) || 1)) * (bot - top);
  const X = (i) => x0 + ((x1 - x0) * (i + 0.5)) / N, bw = Math.max(0.6, ((x1 - x0) / N) * 0.7);
  let g = "";
  // shortcut: 두 자리 연도라 70~99 = 19xx 로 봄 (2070년 넘으면 날짜를 네 자리로)
  const Y4 = (y) => `${+y >= 70 ? 19 : 20}${y}`;
  ch.t.forEach((t, i) => { const y = t.slice(0, 2), m = t.slice(3, 5); if (i && t.slice(0, 5) !== ch.t[i - 1].slice(0, 5) && (kind === "d" ? ["01", "07"].includes(m) : kind === "y" ? +y % 5 === 0 : m === "01")) g += `<line x1="${X(i)}" x2="${X(i)}" y1="${top}" y2="${v1}" stroke="var(--grid)" stroke-dasharray="2 3"/><text x="${X(i)}" y="${H - 1}" text-anchor="middle" class="qx">${kind === "d" ? `${y}.${m}` : Y4(y)}</text>`; });
  const vmax = Math.max(...ch.v) || 1;
  ch.c.forEach((c, i) => {
    const o = ch.o[i], h = ch.h[i], l = ch.l[i]; if (!(c > 0 && o > 0)) return;
    const col = c >= o ? "var(--bad)" : "var(--s1)";
    g += `<line x1="${X(i)}" x2="${X(i)}" y1="${Y(h)}" y2="${Y(l)}" stroke="${col}" stroke-width="${Math.min(1, bw)}"/>`;
    if (bw >= 1.2) g += `<rect x="${X(i) - bw / 2}" y="${Math.min(Y(o), Y(c))}" width="${bw}" height="${Math.max(0.8, Math.abs(Y(o) - Y(c)))}" fill="${col}"/>`;
    g += `<rect x="${X(i) - bw / 2}" y="${v1 - (ch.v[i] / vmax) * (v1 - v0)}" width="${bw}" height="${(ch.v[i] / vmax) * (v1 - v0)}" fill="${col}" opacity=".35"/>`;
  });
  const maCol = { 5: "var(--s1)", 20: "var(--s3)", 50: "var(--ink-2)", 60: "var(--warn)", 120: "var(--bad)", 200: "var(--warn)", 10: kind === "m" ? "var(--warn)" : "var(--ink-2)", 30: "var(--warn)", ...AL_COL, ...(ch.maCol || {}) };  // ch.maCol = 📐 선 읽기 차트가 정한 색
  Object.entries(ch.ma || {}).forEach(([k, a]) => { let d = ""; a.forEach((v, i) => { if (v > 0) d += `${d && a[i - 1] > 0 ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)}`; }); g += `<path d="${d}" fill="none" stroke="${maCol[k] || "var(--ink-2)"}" stroke-width="1.5"/>`; });
  if (ch.rs?.length) {
    const rv = ch.rs.filter((v) => v != null), rl = Math.min(...rv), rh = Math.max(...rv), RY = (v) => rs1 - ((v - rl) / (rh - rl || 1)) * (rs1 - rs0);
    let d = ""; ch.rs.forEach((v, i) => { if (v != null) d += `${d ? "L" : "M"}${X(i).toFixed(1)},${RY(v).toFixed(1)}`; });
    g += `<path d="${d}" fill="none" stroke="var(--s7)" stroke-width="1.3"/><text x="${x1 + 6}" y="${RY(rv.at(-1)) + 4}" class="qx" style="fill:var(--s7)">RS</text>`;
  }
  if (ref) g += `<line x1="${x0}" x2="${x1}" y1="${Y(ref.v)}" y2="${Y(ref.v)}" stroke="var(--ink-2)" stroke-dasharray="4 3"/><text x="${x1 - 4}" y="${Y(ref.v) - 4}" text-anchor="end" class="qx">${esc(ref.t)} ${fmt(ref.v)}</text>`;
  const maU = kind === "w" ? "주선" : kind === "m" ? "개월선" : "일선";
  g += tipCols(X, (x1 - x0) / N, top, v1, ch.t.map((t, i) => [t, `시가 ${fmt(ch.o[i])} · 고가 ${fmt(ch.h[i])}`, `저가 ${fmt(ch.l[i])} · 종가 ${fmt(ch.c[i])}`,
    ...Object.entries(ch.ma || {}).map(([k, a]) => (a[i] > 0 ? `${k}${maU} ${fmt(a[i])}` : null)), `거래량 ${n(ch.v[i])}`].filter(Boolean).join("\n")));
  // 덧그린 선은 봉 설명 칸 위에 (📐 선을 누르면 가격이 뜨게)
  if (over) { const cid = "cp" + Math.random().toString(36).slice(2, 8); g += `<clipPath id="${cid}"><rect x="${x0}" y="${top - 6}" width="${x1 - x0 + 20}" height="${bot - top + 12}"/></clipPath><g clip-path="url(#${cid})">${over(X, Y, lo, hi)}</g>`; }
  const last = ch.c.at(-1);
  g += `<text x="${x1 + 6}" y="${Y(hi) + 8}" class="qx">${fmt(hi)}</text><text x="${x1 + 6}" y="${Y(lo)}" class="qx">${fmt(lo)}</text>`
    + `<path d="M${x1 + 2},${Y(last)} l6,-4 v8 z" fill="var(--ink)"/><text x="${x1 + 10}" y="${Y(last) + 4}" class="qv b">${fmt(last)}</text>`;
  return `<svg viewBox="0 0 ${W + 50} ${H + 4}" class="cndl" role="img" aria-label="캔들 차트">${g}</svg>`;
}
const SCAN_KIND = { gap: ["일봉", "거래량 터진 갭 상승", "d", "8~20일을 내다보는 차트"], week: ["주봉", "바닥 탈출 · 30주선과 12주 고점 돌파", "w", "8~20주를 내다보는 차트"], month: ["월봉", "바닥 탈출 · 10개월선과 6개월 고점 돌파", "m", "8~20개월을 내다보는 차트"] };
const SCAN_TF = [["d", "일봉 2년"], ["w", "주봉 5년"], ["m", "월봉 10년"]], SCAN_MAP = {};
function scanCard(c, kind, mk, tf) {
  const us = mk === "us", fmt = us ? (v) => `$${n(v, 2)}` : (v) => `${n(v, 0)}원`, h = c.hit || {}, b = c.badge || {};
  SCAN_MAP[`${mk}:${c.code}`] = [c, kind, mk];
  const ref = kind === "gap" && tf === "d" ? { v: h.prev, t: "전일 종가" } : kind === "week" && tf === "w" ? { v: h.hi12, t: "12주 고점" } : null;
  const badges = [`<span class="sbadge k">${SCAN_KIND[kind][0]} · ${SCAN_KIND[kind][1]}</span>`, b.ma200_up ? `<span class="sbadge y">200일선 돌파</span>` : "",
    b.hi52w ? `<span class="sbadge r">52주 신고가</span>` : b.hi26w ? `<span class="sbadge r">26주 신고가</span>` : "", `<span class="sbadge p">RS ${c.rs}</span>`,
    c.earn ? `<span class="sbadge y">실적 ${esc(c.earn.slice(5).replace("-", "/"))}</span>` : ""].join("");
  const foot = kind === "gap" ? `시가 갭 ${sg(h.gap, 1)} · 종가 ${sg(h.chg, 1)} · 거래량 ${n(h.vol, 1)}배 · 고가권 마감 · 전일 종가 ${fmt(h.prev)}`
    : kind === "week" ? `26주 중 ${h.below}주 30주선 아래 → 30주선 ${fmt(h.ma30)}·12주 고점 ${fmt(h.hi12)} 돌파 · 이번 주 거래량 ${n(h.vol, 1)}배 · 2년 고점 대비 ${sg(h.dd2y)}`
    : `12개월 중 ${h.below}개월 10개월선 아래 → 10개월선 ${fmt(h.ma10)} 돌파`;
  return `<div class="card scard" data-sk="${esc(mk)}:${esc(c.code)}"><div class="bhd"><b style="font-size:17px">${esc(us ? c.code : c.name)}</b> <span class="src">${esc(us ? c.name : c.code)}</span><span class="bchd"><b>${fmt(c.price)}</b> <span class="${kcol(c.chg)}">${sg(c.chg, 1)}</span></span></div>
    <div class="src">${esc([c.sec, c.sub].filter(Boolean).join(" · "))}${c.cap ? ` · 시총 ${bigWon(c.cap)}` : ""}</div>
    <div style="margin:6px 0">${badges}</div>
    <div class="src">최근 뉴스 · ${c.news?.t ? `<a href="${esc(c.news.u || "#")}" target="_blank" rel="noopener">${esc(c.news.t)}</a> ${esc(c.news.d || "")}`
      : `<a href="${us ? `https://finance.yahoo.com/quote/${encodeURIComponent(c.code)}/news` : `https://finance.naver.com/item/news.naver?code=${encodeURIComponent(c.code)}`}" target="_blank" rel="noopener">${us ? "야후 파이낸스" : "네이버 증권"}에서 보기</a>`}</div>
    <div class="seg sseg" style="margin-top:6px">${SCAN_TF.map(([k, l]) => `<button data-tf="${k}" class="${k === tf ? "on" : ""}">${l}</button>`).join("")}</div>
    <div class="cbox">${candleSVG(c.chart?.[tf], tf, fmt, ref)}<div class="src">${tf === "d" ? "일봉 2년 · 회색 50일선 · 주황 200일선" : tf === "w" ? "주봉 5년 · 회색 10주선 · 주황 30주선 · 로그 눈금" : "월봉 10년 · 주황 10개월선 · 로그 눈금"} · 보라 = RS 선 (지수 대비)</div></div>
    <div class="src" style="margin-top:4px">${foot} · 52주 고점 대비 ${sg(b.dd52)}</div></div>`;
}
document.addEventListener("click", (e) => {
  const b = e.target.closest(".scard .sseg button"); if (b) { const el = b.closest(".scard"), [c, kind, mk] = SCAN_MAP[el.dataset.sk]; el.outerHTML = scanCard(c, kind, mk, b.dataset.tf); return; }
  const m = e.target.closest(".scanmk button"); if (m) { SCAN_MKT = m.dataset.mk; $("#scanBox").outerHTML = scanHTML(); chartJump(); }
});
function scanHTML() {
  const S = SCAN?.[SCAN_MKT];
  if (!SCAN?.kr && !SCAN?.us) return "";
  const kinds = Object.keys(SCAN_KIND).map((k) => {
    const x = S?.[k];
    if (!x) return "";
    return `<h3>${SCAN_KIND[k][0]} <span class="src">${SCAN_KIND[k][3]} · 오늘 ${x.n}개</span></h3><div class="chart-title"><b>${SCAN_KIND[k][1]}</b></div>
      ${x.cards.length ? `<div class="grid g2">${x.cards.map((c) => scanCard(c, k, SCAN_MKT, SCAN_KIND[k][2])).join("")}</div>` : `<div class="note src">오늘은 조건에 걸린 종목이 없어요.</div>`}
      ${x.more?.length ? `<details class="fvt"><summary class="chart-title">▶ 그 밖에 ${x.more.length}개</summary><div class="src">${x.more.map((m) => `${esc(m.name)} (RS ${m.rs})`).join(" · ")}</div></details>` : ""}`;
  }).join("");
  return `<div id="scanBox"><h2 data-jump="scan" data-jname="🔭 차트 스캔">🔭 차트 스캔 <span class="src">${SCAN_MKT === "kr" ? "한국 시가총액 상위" : "미국 S&P500"} ${S?.universe || 0}종목 · ${esc(SCAN.updated_at || "")}</span></h2>
    <div class="seg scanmk" style="margin-bottom:8px"><button data-mk="kr" class="${SCAN_MKT === "kr" ? "on" : ""}">🇰🇷 한국</button><button data-mk="us" class="${SCAN_MKT === "us" ? "on" : ""}">🇺🇸 미국</button></div>
    <div class="note src">펀더멘털로 고른 종목을 차트로 확인하는 용도예요 (아이디어 찾기 · 매수/매도 추천 아님). RS = 지수 대비 1년 강도 순위 1~99 (3개월 40% + 6·9·12개월 20%씩)</div>${kinds}</div>`;
}
// 📈 차트 탭: 주봉 정배열 (site/data/align.json ← collector/board.py align) — 텔레그램 '[주봉 정배열]' 글과 같은 순서·모양
const AL_COL = { 4: "var(--bad)", 13: "var(--s4)", 26: "var(--s3)", 52: "var(--s7)" };
let ALIGN = null;
// 📈 차트 탭 = 🗺 시장 그룹판(한국·미국·AI 인프라 200일선) → 🔭 차트 스캔 → 주봉 정배열 (그룹판·스캔은 2026-11-01 산업 탭에서 옮김)
async function loadAlign() {
  if (!BOARD) { try { BOARD = await (await fetch("data/board.json?t=" + Date.now(), { cache: "no-store" })).json(); } catch (_) { BOARD = {}; } }
  if (!SCAN) { try { SCAN = await (await fetch("data/scan.json?t=" + Date.now(), { cache: "no-store" })).json(); } catch (_) { SCAN = {}; } }
  if (!ALIGN) { try { ALIGN = await (await fetch("data/align.json?t=" + Date.now(), { cache: "no-store" })).json(); } catch (_) { ALIGN = null; } }
  $("#chartBody").innerHTML = hlTrendHTML() + chartRulesHTML() + drawHTML(BOARD.draw, BOARD.updated_at) + boardHTML() + scanHTML() + `<h2 data-jump="align" data-jname="📈 주봉 정배열">📈 주봉 정배열</h2><p class="sub">코스피·코스닥 시가총액 3,000억 이상에서 주봉 이동평균이 4주 &gt; 13주 &gt; 26주 &gt; 52주로 줄 선(정배열) 종목 — 매주 금요일 종가 기준, 평일 아침·장 마감 뒤 갱신. 종목을 누르면 주봉 차트가 열려요. 매수·매도 추천 아님.</p>`
    + (ALIGN ? alignHTML(ALIGN) : `<div class="empty">⏳ 다음 차트 스캔(평일 아침·장 마감 뒤) 때 채워져요.</div>`) + pbHTML();
  chartJump();
}
// 🧩 패턴 탭 (사용자 11/16: "증안펀드 넣으면 반등·선거 뒤 전쟁 확대 같은 패턴 — 글 대신 핵심 키워드·문장만, 닫아 두기") ← keychart.yaml pattern: [{t 키워드, rule 한 줄, hit 적중, cases [[시기, 무엇, 결과]], now, src, d}], 최신이 위
async function loadPattern() {
  const L = (await keyLoad()).pattern || [];
  $("#patBody").innerHTML = L.map((p) => `<details class="card" style="margin-top:8px"><summary><b>${esc(p.t)}</b>${p.hit ? ` <span class="pill">${esc(p.hit)}</span>` : ""}<div style="margin-top:4px">${esc(p.rule || "")}</div><span class="src">${esc(p.d || "")}</span></summary>
    ${(p.cases || []).length ? `<div class="tbl-wrap" style="margin-top:6px"><table class="compact" style="width:100%"><thead><tr><th>시기</th><th style="text-align:left">무슨 일</th><th style="text-align:left">그 뒤</th></tr></thead><tbody>${p.cases.map(([a, b, c]) => `<tr><td style="white-space:nowrap">${esc(a)}</td><td style="text-align:left;white-space:normal">${esc(b)}</td><td style="text-align:left;white-space:normal">${esc(c || "")}</td></tr>`).join("")}</tbody></table></div>` : ""}
    ${p.now ? `<div class="kidbox" style="margin-top:6px">👀 ${esc(p.now)}</div>` : ""}${p.src ? `<div class="note src">출처: ${esc(p.src)}</div>` : ""}</details>`).join("")
    || `<div class="empty">config/keychart.yaml 의 pattern 에 넣으면 여기에 보여요.</div>`;
}
// 🎬 시나리오 탭 (사용자 11/30 "오르든 내리든 누가 가장 이득인가 · 정책이 받쳐 주는가를 늘 묻고, 핵심 차트만으로 시나리오를 계속 그려 보자") ← config/scenario.yaml (feed.py 가 scenario.json 으로)
//   핵심 차트 = 지수 일봉 13년(/px, 내 차트와 같은 dwLoad)으로 화면에서 매번 계산: dd 1년 고점 대비 · ev 사건일 앞뒤 n거래일 수익률 · yr 한 해 수익률
let SCN = null;
const scnPx = async (code) => (await dwLoad(code))?.d || null;
const scnV = (v, d = 1) => (v == null ? "-" : `<b style="color:var(${v >= 0 ? "--good-ink" : "--bad-ink"})">${sg(v, d)}</b><span style="display:inline-block;height:8px;width:${Math.min(50, Math.abs(v) * 1.2)}px;background:var(${v >= 0 ? "--good-ink" : "--bad-ink"});border-radius:2px;vertical-align:middle;margin-left:4px;opacity:.6"></span>`);
const scnTbl = (hd, rows) => `<div class="tbl-wrap"><table class="compact" style="width:100%"><thead><tr>${hd.map((h, i) => `<th${i ? "" : ' style="text-align:left"'}>${h}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td style="white-space:nowrap${i ? "" : ";text-align:left"}">${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
const scnYmd = (t) => `${t.slice(0, 2)}/${+t.slice(3, 5)}/${+t.slice(6, 8)}`;
function scnEvRows(D, events, k = 120) {  // 사건일(휴장이면 그 전 거래일) 종가 기준 앞 k거래일 · 뒤 k거래일 수익률 — done = 뒤 k일이 다 지남
  return events.map(([d, l]) => {
    const i = D.t.findLastIndex((t) => t <= d.slice(2)), j = Math.min(i + k, D.c.length - 1);
    return i < 0 ? { l, d } : { l, d, pre: i >= k ? (D.c[i] / D.c[i - k] - 1) * 100 : null, post: j > i ? (D.c[j] / D.c[i] - 1) * 100 : null, done: i + k <= D.c.length - 1, k: j - i };
  });
}
async function scnChart(c) {
  if (c.kind === "dd") {
    const R = await Promise.all(c.codes.map(async ([code, nm]) => {
      const D = await scnPx(code); if (!D) return [esc(nm), "자료 없음", "", ""];
      const k = D.c.length, dg = D.c[k - 1] < 1000 ? 2 : 0; let hi = 0, hd = "";  // 달러 종목·코스닥은 소수 둘째 자리 (12/3 '단위도 다른 미국 종목처럼')
      for (let i = Math.max(0, k - 252); i < k; i++) if (D.h[i] > hi) { hi = D.h[i]; hd = D.t[i]; }
      return [`<a href="#draw/${esc(code)}">${esc(nm)}</a>`, `${n(hi, dg)} <span class="src">${scnYmd(hd)}</span>`, `${n(D.c[k - 1], dg)} <span class="src">${scnYmd(D.t[k - 1])}</span>`, scnV((D.c[k - 1] / hi - 1) * 100)];
    }));
    return scnTbl([c.hd || "지수", "1년 고점", "지금", "고점 대비"], R);
  }
  const D = await scnPx(c.code);
  if (!D) return `<div class="src">지수 자료를 못 받았어요 (잠시 뒤 다시 열어 주세요)</div>`;
  if (c.kind === "ev") {
    const k = c.n || 120, R = scnEvRows(D, c.events, k), P = R.filter((r) => r.pre != null), Q = R.filter((r) => r.done), B = Q.filter((r) => r.pre != null), avg = (L, f) => (L.length ? L.reduce((s, r) => s + r[f], 0) / L.length : null);
    return scnTbl(["사건", `앞 ${k}거래일 (약 6개월)`, `뒤 ${k}거래일`], R.map((r) => [`${esc(r.l)} <span class="src">${esc(r.d.slice(2).replace(/-0?/g, "/"))}</span>`, scnV(r.pre), r.post == null ? "-" : scnV(r.post) + (r.done ? "" : ` <span class="src">진행 중 ${r.k}일</span>`)]))
      + `<div class="note">📌 ${esc(c.name)} — <b>앞 6개월에 오른 적 ${P.filter((r) => r.pre > 0).length}/${P.length}번</b> (평균 ${sg(avg(P, "pre"), 1)}) · <b>뒤 6개월에 오른 적 ${Q.filter((r) => r.post > 0).length}/${Q.length}번</b> (평균 ${sg(avg(Q, "post"), 1)}, 끝난 것만) · 앞이 뒤보다 좋았던 적 ${B.filter((r) => r.pre > r.post).length}/${B.length}번</div>`;
  }
  const yEnd = (y) => D.t.findLastIndex((t) => t.startsWith(String(y).slice(2) + "-")), now = +kstDay().slice(0, 4);  // yr: 그 해 마지막 종가 ÷ 앞 해 마지막 종가
  const R = c.years.map(([y, l]) => { const e = yEnd(y), s = yEnd(y - 1); return { y, l, r: e > s && s >= 0 ? (D.c[e] / D.c[s] - 1) * 100 : null }; }), G = R.filter((r) => r.r != null && r.y < now);
  return scnTbl(["해", "한 해 수익률"], R.map((r) => [`${r.y}년 <span class="src">${esc(r.l)}</span>`, scnV(r.r) + (r.y >= now ? ' <span class="src">진행 중</span>' : "")]))
    + `<div class="note">📌 ${esc(c.name)} — ${G.length}번 가운데 <b>오른 해 ${G.filter((r) => r.r > 0).length}번</b></div>`;
}
async function loadScenario() {
  if (!SCN) { try { SCN = await (await fetch("data/scenario.json?t=" + Date.now(), { cache: "no-store" })).json(); } catch (_) { SCN = {}; } }
  const L = SCN.items || [], td = kstDay(), li = (a) => (a || []).map((x) => `<li>${esc(x)}</li>`).join("");
  const dd = (d) => { const k = Math.round((new Date(d) - new Date(td)) / 864e5); return k > 0 ? `D-${k}` : k === 0 ? "오늘" : `${-k}일 지남`; };
  const box = (h, a, ok) => ((a || []).length ? `<div style="flex:1 1 240px;border:1px solid var(--border);border-left:4px solid var(${ok ? "--good-ink" : "--bad-ink"});border-radius:8px;padding:6px 10px"><b>${h}</b><ul class="irl" style="margin-top:2px">${li(a)}</ul></div>` : "");
  $("#scnBody").innerHTML = ((SCN.ask || []).length ? `<div class="kidbox" style="margin-bottom:10px"><b>🧭 늘 던질 질문</b><ol style="margin:4px 0 0 18px;padding:0">${li(SCN.ask)}</ol></div>` : "")
    + (L.map((x, i) => `<div class="card" style="margin-top:10px"><div class="chart-title"><b style="font-size:16px">${esc(x.t)}</b> <span class="src">${mdDay(x.d)} 적음</span></div>
      ${x.q ? `<div class="kidbox" style="margin:4px 0">❓ <b>${esc(x.q)}</b></div>` : ""}
      ${x.who ? `<div class="note">🎯 <b>누가 가장 이득인가</b> — ${esc(x.who)}</div>` : ""}${x.pol ? `<div class="note">🏛 <b>정책이 받쳐 주나</b> — ${esc(x.pol)}</div>` : ""}
      ${(x.base || []).length ? `<div class="note"><b>📝 시나리오</b><ul class="irl" style="margin-top:2px">${li(x.base)}</ul></div>` : ""}
      ${x.when ? `<div class="note">⏰ <b>움직일 때 (예상)</b> <span style="${UP_HL2}">${esc(x.when.l || x.when.d)}</span> <b>${dd(x.when.d)}</b></div>` : ""}
      <div style="display:flex;flex-wrap:wrap;gap:8px;margin:8px 0">${box("✅ 맞아 가는 신호", x.hit, true)}${box("❌ 틀렸다는 신호", x.miss, false)}</div>
      ${x.alt ? `<div class="note">🔄 ${esc(x.alt)}</div>` : ""}
      ${(x.log || []).length ? `<div class="note"><b>🗒 지나며 적은 것</b><ul class="irl" style="margin-top:2px">${x.log.map(([d, t]) => `<li><b>${esc(d)}</b> ${esc(t)}</li>`).join("")}</ul></div>` : ""}
      ${(x.charts || []).map((c, j) => `<div style="margin-top:12px;padding-top:8px;border-top:1px solid var(--border)"><div class="chart-title"><b>📈 ${esc(c.t)}</b></div><div class="scnc" data-i="${i}" data-j="${j}"><div class="src">계산하는 중…</div></div>${c.e ? `<div class="kidbox" style="margin-top:4px;font-size:13px">🐣 ${esc(c.e)}</div>` : ""}</div>`).join("")}
      ${x.src ? `<div class="note src">출처: ${esc(x.src)}</div>` : ""}</div>`).join("") || `<div class="empty">config/scenario.yaml 에 넣으면 여기에 보여요.</div>`)
    + `<div class="note src" style="margin-top:10px">수익률 = 지수 종가 기준 (네이버 일봉 13년치) · 사건일이 휴장이면 그 전 거래일 · 사례가 적어서 '늘 그렇다'는 뜻은 아니에요 · 관련 탭: <a href="#policy">🏛 정책·지정학</a> · <a href="#pattern">🧩 패턴</a></div>`;
  for (const el of document.querySelectorAll("#scnBody .scnc")) scnChart(L[el.dataset.i].charts[el.dataset.j]).then((h) => { el.innerHTML = h; }).catch(() => { el.innerHTML = `<div class="src">계산을 못 했어요</div>`; });
}
// 📚 돌파 vs 눌림목 (사용자 11/4: 블로그 '요약하는 고잉' 글을 차트 탭 맨 아래에) — 글의 그림은 같은 모양으로 다시 그리고, 지금 그 자리에 있는 종목을 붙임
const PB_Z = [[35, 625], [175, 460], [232, 538], [348, 392], [407, 495], [512, 312], [583, 440], [683, 227], [754, 365], [848, 138], [910, 292]];  // 계단처럼 오르는 지그재그 (홀수 번째 = 고점)
function pbSVG(kind) {
  const Z = PB_Z;
  let g = "", o = "";
  Z.slice(1).forEach((b, i) => { g += `<line x1="${Z[i][0]}" y1="${Z[i][1]}" x2="${b[0]}" y2="${b[1]}" stroke="${b[1] < Z[i][1] ? "var(--bad)" : "var(--s1)"}" stroke-width="9" stroke-linecap="round"/>`; });
  for (let i = 1; i < 9; i += 2) {
    const [pk, tr, nx] = [Z[i], Z[i + 1], Z[i + 2]], cx = tr[0] + ((nx[0] - tr[0]) * (tr[1] - pk[1])) / (tr[1] - nx[1]);  // 다음 오름선이 이 고점 높이를 넘는 x
    g += `<line x1="${pk[0] - 110}" x2="${cx + 60}" y1="${pk[1]}" y2="${pk[1]}" stroke="var(--bad)" stroke-width="5" stroke-dasharray="1 10" stroke-linecap="round"/>`;
    const [x, y] = kind === "b" ? [cx, pk[1]] : [pk[0] + (tr[0] - pk[0]) * 0.65, pk[1] + (tr[1] - pk[1]) * 0.65];
    o += `<circle cx="${x}" cy="${y}" r="22" fill="none" stroke="var(--good)" stroke-width="7"/>`;
  }
  return `<svg viewBox="20 110 910 530" role="img" aria-label="${kind === "b" ? "전고점을 넘는 곳에 표시한 돌파 자리" : "오른 뒤 내려오는 구간에 표시한 눌림목 자리"}">${g}${o}</svg>`;
}
// 📚 차트 원칙 (사용자 11/7: 차트 10년 넘게 본 형님에게 배운 것 — 차트 탭 맨 위, 닫힘) · 주가 그림의 회색 선·'📐 선 읽기'가 이 원칙으로 계산
const CHART_RULES = [
  ["🧠 가장 중요한 것", ["본전 심리 — 물린 사람은 본전 근처에서 판다. 지지·저항이 생기는 이유", "내 눈에 직관적으로 보이는 게 아닐 수도 있다 — 선을 그어서 확인"]],
  ["📐 채널 (고점끼리·저점끼리 잇기)", ["우하향 채널의 고점선을 위로 뚫을 때 산 매매가 성공 확률이 높음", "뚫은 뒤 옆으로 기면서 고점선 기울기가 40도 → 20도 → 10도처럼 완만해지면 우상향 추세로 바뀔 수 있음", "고점선이 가파를수록 뚫어도 바로 조정이 올 수 있음", "우상향 채널에서 아래 지지선을 3~4번 맞으면 다음엔 크게 깨질 확률이 높음"]],
  ["🧱 지지·저항", ["얼마나 오래 옆으로 기었나 vs 빠르게 급락했나가 중요 — 빠른 급락 뒤엔 반등이 나올 수 있음", "지지를 깨고 내려가면 그 지지가 저항이 됨 → 실패한 매매라도 그 근처까지는 반등해 손실을 메울 수 있음", "지지부진하게 옆으로 기면 사고파는 사람이 많다는 뜻 — 위 저항을 3번 부딪히면(쌍봉·삼봉) 뚫을 확률이 높다고 볼 수 있음", "10만 → 20만원 오를 때 15만원에서 판 사람은 15만원 아래에서 다시 삼 → 거래가 쌓이며 횡보 → 횡보가 길어질수록 아래로 깰 때 더 크게 빠질 수 있음"]],
  ["📈 장마다 다른 매매", ["상승장: 옆으로 기다 거래량 터지며 뚫고, 그 저항이 지지로 바뀌어 살짝 받쳐 줄 때가 기회 — 가장 쉬운 매매", "횡보장: 멀리서 보면 박스가 보임 → 박스 아래에서 사고 위에서 판다. 아래에서 장대 음봉이 나와도 사는 자리, 위에서 거래량 터진 장대 양봉이어도 파는 자리 (아래에서 산 건 실패해도 반등이 있어 실패라고 보기 어려움)", "하락장: 피보나치 — 최고점에서 내린 폭의 1/2(50%)은 되돌린다. 살 때 늘 이 자리를 신경 씀"]],
  ["🚫 국장에서 하지 말 것", ["짧은 기간 6·7·8배·10배 오른 종목(현대로템·단기 급등한 SK하이닉스·삼성전자 등)은 최소 1~2년 쉰다고 보고 쳐다보지 않음 (한화에어로스페이스·삼양식품은 예외로 봄)", "시가총액 1조 미만은 손대지 않음 (여의도 생태계 — 수급·거래대금)", "1조 이상이라도 그 섹터 대장(1등주)에서 잘 먹힘 — 거래대금이 많아서"]],
  ["📝 11/13 메모 (전달받은 엔비디아 주봉 글 · 형님 원칙 아님)", ["내려오면서 거래량이 크게 터지면 '손바뀜' — 던지는 물량을 새로 받아 가는 사람이 있다는 뜻으로 보는 시각", "그 자리가 전고점(예전에 위에서 막혔던 가격)이면, 예전 저항이 이번엔 받쳐 주는지(지지) 보는 자리 — 엔비디아 26년 11월 둘째 주: 24~25년 전고점 약 150달러(약 20만 원) 근처까지 내려오며 주간 거래량이 20주 평균의 약 3배", "많이 빠졌다 = 반드시 오른다는 아님 (글쓴이도 강조) · '📐 선 읽기' 일봉·주봉에 📝 줄로 자동 표시"]],
];
// 📉📈 추세 = 고점·저점 방향 (사용자 11/16 "차트 쪽에 이거 강조해 줘" — 🐒 SOXX 일봉 글) · 종목마다 '📐 선 읽기' 맨 위 줄에 자동 (trendLines hd)
function hlTrendHTML() {
  return `<div class="warnbox" style="margin-bottom:12px;border-color:var(--bad)"><div style="font-size:16px;font-weight:700">📉📈 추세는 고점·저점으로 본다</div>
    <ul class="irl" style="margin:6px 0 4px;font-size:15px"><li><b>고점·저점이 둘 다 낮아짐 = 하락추세</b></li><li><b>고점·저점이 둘 다 높아짐 = 상승추세</b></li><li>하락추세에선 <b>저점이 높아지는지부터 확인</b> — 확인한 뒤에 봐도 늦지 않다는 시각</li></ul>
    <div class="src">예) SOXX(미국 반도체 ETF) 일봉 26년 10~11월: 고점 약 $199 → $175 → $157, 저점 약 $157 → $131 로 둘 다 낮아짐 = 하락추세 · 11/16 종가 $144.26 (-3.4%) · 200일선($160.5) 아래 (🐒 전달 글 · 숫자는 그림에서 읽음) · 종목마다 '📐 선 읽기' 맨 위 줄에 자동으로 📉·📈 표시 · 추천 아님</div></div>`;
}
function chartRulesHTML() {
  return `<details class="card" style="margin-bottom:12px"><summary class="chart-title" style="margin-top:0"><b>📚 차트 원칙</b> <span class="src">차트 10년 넘게 본 형님에게 배운 것 (11/7) + 📝 11/13 손바뀜 메모 ·주가 그림의 연한 회색 선·'📐 선 읽기'가 이 원칙으로 계산 · 눌러서 열기 · 추천 아님</span></summary>
    ${CHART_RULES.map(([h, l]) => `<div style="margin-top:8px"><b>${h}</b><ul class="irl">${l.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>`).join("")}
    <div class="note src">회색 선은 종가 꼭짓점으로 자동 계산: 고점선 = 최근 고점 2개를 이은 선 · 저점선 = 최근 저점 2개 · 지지·저항 = 꼭짓점이 3% 안에서 2번 넘게 모인 가격 · 50% = 보이는 기간 최고점 → 그 뒤 최저점 폭의 절반</div></details>`;
}
function pbHTML() {
  const has = (k) => (DASH?.stocks || []).filter((c) => c.pat?.some((s) => s.k === k)).map((c) => `<a href="#stock/${esc(c.code)}">${esc(c.name)}</a>`).join(" · ") || "지금은 없음";
  const s2 = (ALIGN?.stage?.sec || []).filter((s) => s.st === 2).map((s) => esc(s.name)).join(" · ") || "지금은 없음";
  const rows = [["언제 들어가나", "오르던 주가가 전고점(빨간 점선)을 뚫고 올라가는 순간", "한 번 오른 뒤 잠깐 내려오는 구간(파란 선)"],
    ["좋은 점", "전고점에서 팔려던 물량이 이미 소화돼 오름세가 이어질 때가 많아요 · 들어가자마자 움직이는 경우가 많아요 · 상승장에서 힘을 써요", "되도록 싸게 산다는 원칙에 맞아요 · 평균 가격이 잘 잡히면 오래 들고 있기 편해요"],
    ["아쉬운 점", "뚫는 척하다 다시 내려오는 가짜 돌파(휩쏘)가 잦아요 · 이미 오른 뒤 따라가는 모양이라 손절선이 멀어요 · 돌파하자마자 꺾이면 대응이 어려워요", "어느 정도 물릴 각오가 필요하고 바로 안 움직여요 · 잠깐 쉬는 건지 진짜 하락(떨어지는 칼날)인지 아무도 몰라요 · 정말 센 주도주는 이런 눌림을 잘 안 줘요"]];
  return `<h2 data-jump="study" data-jname="📚 돌파 vs 눌림목">📚 차트 공부 — 돌파 매매 vs 눌림목 매매 <span class="src">블로그 '요약하는 고잉' 글 요약 · 그림은 같은 모양으로 다시 그림 · 11/4</span></h2>
    <div class="tbl-wrap"><table class="compact" style="width:100%"><thead><tr><th></th><th style="text-align:left">🚀 돌파 매매</th><th style="text-align:left">🧪 눌림목 매매</th></tr></thead><tbody>
      ${rows.map(([a, b, c]) => `<tr><td style="text-align:left;white-space:nowrap"><b>${a}</b></td><td style="text-align:left;white-space:normal">${b}</td><td style="text-align:left;white-space:normal">${c}</td></tr>`).join("")}</tbody></table></div>
    <div class="grid g2" style="margin-top:8px">
      <div class="card"><div class="chart-title"><b>🚀 돌파 자리</b></div>${pbSVG("b")}<div class="src">초록 ○ = 오르는 선이 전고점 점선을 넘는 곳</div></div>
      <div class="card"><div class="chart-title"><b>🧪 눌림목 자리</b></div>${pbSVG("p")}<div class="src">초록 ○ = 오른 뒤 내려오는 파란 선 위</div></div></div>
    <div class="src">빨강 = 오르는 구간 · 파랑 = 내리는 구간 · 빨간 점선 = 전고점 · 초록 ○ = 들어가는 자리</div>
    <div class="kidbox" style="margin-top:6px">🐣 계단을 오르는 공을 떠올려 봐요. <b>돌파</b>는 공이 계단 턱(점선)을 넘는 순간 따라가요 — 빨리 움직이지만 턱에 걸려 다시 굴러떨어지는 헛걸음이 잦아요. <b>눌림목</b>은 한 칸 오른 공이 살짝 굴러 내려왔을 때 따라가요 — 싸게 타지만 한참 기다려야 하고, 그대로 계단 밑까지 굴러갈 수도 있어요.</div>
    <div class="note src">🗣 글쓴이 결론: 어느 쪽이 늘 옳은 게 아니라 <b>시장 분위기(장세)</b>가 중요해서 둘을 섞어 써요 · 글쓴이는 평소엔 눌림목을 주로 하고, 그달 뚜렷한 주도 업종에서는 돌파를 해요 · 돌파로 잘 안 되면 눌림 쪽으로 바꿔 보고, 눌림이 몸에 익어야 돌파도 된다는 생각 · 화면을 자주 못 보는 직장인에게는 눌림 쪽이 편하다는 의견</div>
    <div class="card" style="margin-top:8px"><b>📍 지금 이 사이트에서 두 자리 찾기</b> <span class="src">보유·관심·공동 종목 · 주봉 종가 기준</span><ul class="irl">
      <li>🚀 <b>전고점 돌파</b> (13주 넘게 못 넘던 큰 고점을 주봉 종가로 넘음): ${has("brk")}</li>
      <li>🧪 <b>전고점 지지 시험</b> (넘었던 전고점까지 다시 내려옴 = 눌림목 자리): ${has("test")}</li>
      <li>🪜 <b>주도 업종 후보</b> (와인스타인 2단계 업종): ${s2} · 🔭 차트 스캔 칸은 돌파 쪽 조건(30주선·12주 고점·10개월선 돌파, 갭 상승)이에요</li></ul>
      <div class="src">📚 와인스타인 책도 두 자리를 같이 다뤄요 — 1단계 → 2단계로 넘어가며 저항선을 거래량과 함께 뚫는 돌파가 첫 자리, 돌파한 뒤 그 선 근처로 되돌아오는 눌림이 두 번째 자리예요.</div></div>
    <div class="note src">공부용 요약이에요 · 모양이 맞아도 실패가 많아요 · 매수·매도 추천이 아니에요</div>${leadSecHTML(s2)}`;
}
// 📚 주도 섹터 3가지 + 역사적 신고가 (사용자 12/7 그림 2장: '그달의 주도 섹터 = 스토리 · 이익 성장성 기대 · 전고점 돌파가 계속' + 지니언스 월봉 올타임하이 예시)
function leadSecHTML(s2) {
  const acc = (c) => { const a = accelOf(c); return !!a && accVerd(a.v[accOi(a)], a.v[accOi(a) + 1]) === 1; };
  const both = (DASH?.stocks || []).filter((c) => c.pat?.some((s) => s.k === "brk") && acc(c)).map((c) => `<a href="#stock/${esc(c.code)}">${esc(c.name)}</a>`).join(" · ") || "지금은 없음";
  // 지니언스 월봉 모양만 따라 그림 (천 원, 대략) — [21년 8월부터 몇 달째, 종가]
  const G = [[0, 7], [6, 11], [12, 9], [18, 14], [24, 12], [30, 10], [36, 10], [42, 11], [46, 22], [49, 28], [52, 20], [56, 13], [60, 15], [62, 20], [63, 27], [64, 48], [65, 66]];
  const X = (m) => 10 + m * 4.4, Y = (p) => 112 - (p / 70) * 100, ath = Y(31.013);
  const svg = `<svg viewBox="0 0 310 120" style="width:100%;max-width:420px" role="img" aria-label="역사적 신고가 선을 뚫는 모양"><line x1="6" x2="304" y1="${ath}" y2="${ath}" stroke="#e040a0" stroke-width="1.5"/><text x="8" y="${ath - 4}" style="font-size:10px;fill:#e040a0">31,013원 = 그때까지 가장 비쌌던 값</text>`
    + `<polyline points="${G.map(([m, p]) => `${X(m)},${Y(p)}`).join(" ")}" fill="none" stroke="var(--bad)" stroke-width="2"/><circle cx="${X(63.2)}" cy="${ath}" r="6" fill="none" stroke="#2e9d4f" stroke-width="2"/><text x="${X(65) - 4}" y="10" text-anchor="end" style="font-size:10px;fill:var(--ink)">최고 69,700원 (26/12)</text></svg>`;
  return `<h2 data-jump="lead" data-jname="📚 주도 섹터 3가지">📚 주도 섹터는 어디서 나오나 — 스토리 + 이익 성장 + 전고점 돌파 <span class="src">사용자 전달 그림 2장 요약 · 12/7</span></h2>
    <div class="card"><ol class="irl"><li><b>스토리(내러티브)</b> — '앞으로 이게 뜬다'는 이야기가 있어요</li><li><b>이익 성장성 기대</b> — 이익이 더 빨리 늘 거라는 예상이 있어요</li><li><b>차트에서 전고점 돌파가 계속</b> — 그 업종 종목들이 차례로 예전 고점을 넘어요</li></ol>
      <div class="chart-title" style="margin-top:8px"><b>📈 예시 — 지니언스(보안 회사) 월봉</b> <span class="src">모양만 따라 그림 (월봉 종가 대략)</span></div>${svg}
      <div class="note">분홍선 31,013원(25년 고점)이 <b>역사적 신고가</b> 선 · 26년 하반기에 이 선(초록 ○)을 뚫은 뒤 12월 최고 69,700원 = 선 위로 약 2.2배 더 감 · 21년 8월 최저 6,500원부터는 약 10.7배 (직접 계산)</div>
      <div class="kidbox" style="margin-top:6px">🐣 역사적 신고가 = 그 주식이 생긴 뒤 가장 비쌌던 값이에요. 이 값을 넘으면 '비싸게 샀다가 물려서 본전만 오면 팔려던 사람'이 없어요. 그래서 팔려는 물량이 적어 더 가볍게 오를 수 있다는 생각이에요. 글쓴이는 주도주는 이 선을 결국 지나가고, 거기서부터 힘이 더 붙는다고 봐요.</div>
      <div class="note src">🗣 글쓴이: 올해 상반기에 이런 종목이 많았고, 내년 강세장에서도 '스토리 + 차트 자리'가 겹친 종목을 잘 잡아 보자는 생각 (개인 의견)</div>
      <div class="card" style="margin-top:8px"><b>📍 지금 이 사이트에서 ② + ③ 이 겹친 종목</b> <span class="src">보유·관심·공동 · ① 스토리는 숫자로 못 재서 직접 보기</span><ul class="irl">
        <li>🚀 내년 이익 증가율이 올해보다 높아짐 + 주봉 전고점 돌파: ${both}</li>
        <li>🪜 주도 업종 후보 (와인스타인 2단계 업종): ${s2}</li></ul>
        <div class="src">⚠ 여기 '전고점 돌파'는 13주 넘게 못 넘던 큰 고점이라 역사적 신고가와 다를 수 있어요 · 업종 흐름은 📶 차트 신호 탭 🧭 섹터 단계판(주도주 업종)도 같이 보기</div></div>
      <div class="note src">공부용 요약이에요 · 매수·매도 추천이 아니에요</div></div>`;
}
// 차트 탭 맨 위 바로가기 (사용자 11/4: 키워드를 누르면 그 칸으로) — 칸 제목의 data-jump 를 모음
const chartJump = () => jumpBar("#chartBody", "#chartJump", "🔎 칸 이름 검색 (예: 4단계) → Enter");
function alignHTML(A) {
  const eok = (v) => `${n(v / 1e8, 0)}억`, WHY = { cap: "시총 3,000억 넘음", align: "정배열 새로" }, WHYO = { cap: "시총 3,000억 아래로", align: "정배열 깨짐" };
  // 한 줄 = 누르면 주봉 차트가 열리는 details (차트는 열 때 그림)
  const row = (r, tail = "", tag = "") => `<details class="alrow" data-code="${esc(r.code)}"><summary>${esc(r.name)} <span class="src">(${esc(r.code)})</span> ${eok(r.cap)}${tail}${tag ? ` <span class="sbadge ${tag[1]}">${esc(tag[0])}</span>` : ""}</summary><div class="cbox"></div></details>`;
  const top3 = [...A.pass].sort((a, b) => b.streak - a.streak || b.cap - a.cap).slice(0, 3);
  const newSet = new Set(A.new.map((r) => r.code));
  return `<div class="card" style="line-height:1.7"><b>[주봉 정배열]</b> ${esc(A.date)} 기준 · ${esc(A.rule)}
    <div><b>통과 ${A.pass.length}종목</b> (신규 ${A.new.length} / 이탈 ${A.out.length}) <span class="src">· 시총 3,000억 이상 ${A.universe}종목 중 · ${esc(A.updated_at || "")}</span></div>
    <h3 style="margin:10px 0 2px">▶️ 신규 진입 ${A.new.length}</h3>${A.new.map((r) => row(r, "", r.why === "cap" ? [WHY.cap, "y"] : null)).join("") || `<div class="src">없음</div>`}
    <h3 style="margin:10px 0 2px">▼ 이탈 ${A.out.length}</h3>${A.out.map((r) => row(r, "", [WHYO[r.why], r.why === "cap" ? "y" : "r"])).join("") || `<div class="src">없음</div>`}
    <h3 style="margin:10px 0 2px">최장 유지</h3>${top3.map((r) => row(r, ` <b>${r.streak}주</b>`)).join("")}</div>
    <h3>통과 ${A.pass.length}종목 전체 <span class="src">시총 큰 순 · 연속 = 정배열이 이어진 주 수 · 주간 = 이번 주 등락</span></h3>
    <div class="card">${A.pass.map((r) => row(r, ` · ${r.streak}주 · <span class="${kcol(r.chg)}">${sg(r.chg, 1)}</span>${r.sec ? ` <span class="src">${esc(r.sec)}</span>` : ""}`, newSet.has(r.code) ? ["신규", "k"] : null)).join("")}</div>
    <div class="note src">선 색: <span style="color:${AL_COL[4]}">━ 4주</span> · <span style="color:${AL_COL[13]}">━ 13주</span> · <span style="color:${AL_COL[26]}">━ 26주</span> · <span style="color:${AL_COL[52]}">━ 52주</span> 이동평균 · 주봉 2년 · 로그 눈금 · 지난주 시총은 지금 시총 × (지난주 종가 ÷ 지금 종가)로 계산해서 3,000억 근처 종목은 원본과 다를 수 있어요 · 아이디어 찾기 용도 (매수·매도 추천 아님)</div>`;
}
document.addEventListener("toggle", (e) => {  // toggle 은 버블링이 안 돼서 capture 로
  const d = e.target;
  if (!d.matches?.(".alrow") || !d.open || d.dataset.done) return;
  const c = d.dataset.code, s = DASH?.stocks?.find((x) => x.code === c);
  d.querySelector(".cbox").innerHTML = candleSVG(ALIGN?.charts?.[c], "w", (v) => `${n(v, 0)}원`)
    + `<div class="src"><a href="https://finance.naver.com/item/fchart.naver?code=${esc(c)}" target="_blank" rel="noopener">네이버 차트</a>${s ? ` · <a href="#stock/${esc(c)}">우리 상세</a>` : ""}</div>`;
  d.dataset.done = 1;
}, true);
// 📊 기판 3사 26E~28E 비교 (사용자 11/9 메리츠 대덕전자 NDR 표 모양 — 경쟁사는 빼고 3종목만, 26년 추가, 영업이익·EPS 증가율)
//   휴대폰에서 옆으로 밀지 않게 회사를 칸(열)으로 · 숫자 = peers.json ann (와이즈리포트 컨센서스)
const CMP3 = ["009150", "353200", "007660"];
function cmp3HTML() {
  const rs = CMP3.map((c) => (PEERS?.groups || []).flatMap((g) => g.rows).find((r) => r.code === c && r.ann)).filter(Boolean);
  if (rs.length < 2) return "";
  const a = (r, y, k) => r.ann[y]?.[k] ?? null, gr = (x, y) => (x > 0 && y > 0 ? (x / y - 1) * 100 : null);  // 적자였거나 적자로 가면 비움 (table._g 와 같은 규칙)
  const yrs = Object.keys(rs[0].ann).sort().slice(1, 4);  // 올해E ~ 2년 뒤E (첫 해 = 작년 실적, 증가율 계산용)
  const M = [["P/E (배)", "낮을수록 이익에 비해 쌈", (r, y) => (a(r, y, "eps") > 0 && r.price ? r.price / a(r, y, "eps") : null), (v) => n(v, 1), -1],
    ["P/B (배)", "낮을수록 자산에 비해 쌈", (r, y) => (a(r, y, "bps") > 0 && r.price ? r.price / a(r, y, "bps") : null), (v) => n(v, 2), -1],
    ["영업이익 증가율 (%)", "전년 대비", (r, y) => gr(a(r, y, "op"), a(r, y - 1, "op")), (v) => sg(v, 1), 1],
    ["EPS 증가율 (%)", "전년 대비 주당순이익", (r, y) => gr(a(r, y, "eps"), a(r, y - 1, "eps")), (v) => sg(v, 1), 1],
    ["ROE (%)", "자기자본 대비 순이익", (r, y) => a(r, y, "roe"), (v) => n(v, 1), 1],
    ["매출액 (억원)", "", (r, y) => a(r, y, "sales"), (v) => n(v, 0), 0],
    ["영업이익 (억원)", "", (r, y) => a(r, y, "op"), (v) => n(v, 0), 0]];
  const nm = (r) => (DASH.stocks.some((s) => s.code === r.code) ? `<a href="#stock/${esc(r.code)}">${esc(r.name)}</a>` : esc(r.name));
  const body = M.map(([t, why, f, fm, best]) => `<tr><th colspan="${rs.length + 1}" style="text-align:left">${esc(t)}${why ? ` <span class="src">${esc(why)}</span>` : ""}</th></tr>`
    + yrs.map((y) => {
      const v = rs.map((r) => f(r, +y)), ok = v.filter((x) => x != null), b = best && ok.length > 1 ? (best < 0 ? Math.min(...ok) : Math.max(...ok)) : null;
      return `<tr><td>${y.slice(2)}E</td>${v.map((x) => `<td>${x == null ? "-" : x === b ? `<b>${fm(x)}</b>` : fm(x)}</td>`).join("")}</tr>`;
    }).join("")).join("");
  return `<h3>📊 기판 3사 ${yrs[0].slice(2)}E~${yrs.at(-1).slice(2)}E 비교 <span class="src">컨센서스 · ${esc(PEERS.updated_at || "")}</span></h3><div class="card">
    <div class="tbl-wrap"><table class="compact"><thead><tr><th></th>${rs.map((r) => `<th>${nm(r)}</th>`).join("")}</tr>
    <tr><td>시가총액</td>${rs.map((r) => `<td>${r.cap_krw ? n(r.cap_krw / 1e12, 1) + "조원" : "-"}</td>`).join("")}</tr></thead><tbody>${body}</tbody></table></div>
    <div class="kidbox">🐣 굵은 글씨 = 세 회사 중 가장 싸거나(P/E·P/B) 가장 높은 값이에요. 이익이 빨리 크는데(증가율↑) P/E 가 낮으면 이익에 비해 덜 비싼 거예요.</div>
    <div class="note src">P/E·P/B = 지금 주가 ÷ 그해 예상 EPS·BPS · 증가율 = 전년 대비 (적자였으면 비움) · 예상 = 와이즈리포트(에프앤가이드) 증권사 평균 · ${esc(yrs[0].slice(2))}E 는 3분기까지 실적 + 4분기 예상 ·
    EV/EBITDA 는 안 넣음: 세 회사 모두 빚이 적어 P/E 와 순서가 같아요 (메리츠 11/9 표 27E: 대덕전자 5.7 · 이수페타시스 7.4 · 삼성전기 10.1배)</div></div>`;
}
async function loadIndustry() {
  if (!PEERS) { try { PEERS = await (await fetch("data/peers.json?t=" + encodeURIComponent(DASH.updated_at))).json(); } catch (_) { /* 📊 기판 3사 표만 빠짐 */ } }
  if (!AMZ) {
    try { AMZ = await (await fetch("data/amazon_kbeauty.json?t=" + Date.now(), { cache: "no-store" })).json(); }
    catch (e) { $("#industryBody").innerHTML = `<div class="empty">산업 데이터를 불러오지 못했어요.</div>`; return; }
  }
  if (!CAPEX) { try { CAPEX = await (await fetch("data/capex.json?t=" + Date.now(), { cache: "no-store" })).json(); } catch (_) { CAPEX = {}; } }
  if (!DEF) { try { DEF = await (await fetch("data/defense.json?t=" + Date.now(), { cache: "no-store" })).json(); } catch (_) { DEF = {}; } }
  await keyLoad();
  try { await gpeGet(); } catch (_) { /* 🌍 업종별 글로벌 PER 만 빠짐 */ }
  if (!EXP) { try { EXP = await (await fetch("data/exports.json?t=" + Date.now(), { cache: "no-store" })).json(); } catch (_) { EXP = {}; } }
  if (!AUTOS) { try { AUTOS = await (await fetch("data/autosales.json?t=" + Date.now(), { cache: "no-store" })).json(); } catch (_) { AUTOS = {}; } }
  await liGet();
  await drGet();
  await consGet();
  await essGet();
  if (!FEB) { try { FEB = await (await fetch("data/fe_backlog.json?t=" + Date.now(), { cache: "no-store" })).json(); } catch (_) { FEB = {}; } }
  await srGet();
  // 업종별로 한 칸씩 (2026-11-01 사용자 요청) — 맨 위 이름 목록을 누르면 그 업종 칸으로 · 🗺 시장 그룹판·🔭 차트 스캔은 📈 차트 탭
  const K = KEYC?.industry || {}, used = new Set(), key = (k) => { if (!K[k]) return ""; used.add(k); return keyGroup(k, K[k]); };
  const xpL = (k, t) => `<div class="note" style="margin-top:8px"><a href="#exports" data-kc="xp-${k}">📦 ${t} (1~10일 잠정 · 월별 · 나라별, 1개월~전체) → 수출입 탭</a></div>`;  // 11/11 수출입 탭으로 옮김
  const secs = [["📈 업종 컨센서스 한눈에", consIndHTML], ["💄 화장품", () => key("화장품") + consSec(["화장품"]) + xpL("cosmetics", "화장품 수출") + gpeCard("화장품") + amzHTML()],
    ["🍜 라면·음식료", () => key("음식료") + consSec(["음식료"]) + xpL("ramen", "라면 수출") + expHTML("food")],
    ["💾 반도체", () => memIndHTML() + `<div class="note" style="margin-top:8px">💾 D램 칩·모듈 현물 가격은 <a href="#signal">📡 신호 탭</a>에서 매일 추적해요 (사용자 11/30).</div>` + `<div class="card" style="margin-top:8px">${cycHTML("005930")}${cycHTML("000660")}</div>` + consSec(["반도체"]) + expHTML("tech") + key("반도체")], ["🔧 전공정", () => febHTML() + key("전공정")], ["⚡ 전력기기", () => consSec(["전력기기"]) + expHTML("power")], ["🔋 2차전지·ESS", () => essHTML() + liHTML() + consSec(["2차전지", "ESS"]) + key("2차전지")], ["🧱 기판·CCL", () => cmp3HTML() + consSec(["기판"]) + key("기판") + gpeCard("CCL·기판")],
    ["🛡 방산", () => consSec(["방산"]) + key("방산") + gpeCard("방산") + defenseHTML()], ["🤖 AI·빅테크", () => gpeCard("M7") + key("AI 자금줄") + capexHTML()],
    ["🏬 백화점", () => key("백화점") + consSec(["유통"]) + gpeCard("백화점")], ["🎤 엔터", () => key("엔터")], ["🚗 자동차", () => autosalesHTML() + consSec(["자동차"]) + key("자동차") + expHTML("car") + gpeCard("자동차")], ["🦾 로봇", () => gpeCard("로봇")]]
    .map(([t, f]) => [t, (SR.sec || []).filter((s) => s.ind && t.includes(s.ind)).map((s) => srCard(s, false)).join("") + f()]);  // 🏁 시총 순위 = 업종 칸 맨 위 (sector_rank.yaml ind)
  // 🏁 전 업종 24장은 📡 신호 탭 카드와 똑같아서 뺌 (사용자 11/29 "중복 제외") — 여기엔 업종 칸 맨 위 그 업종 표만 + 신호 탭으로 가는 줄
  if ((SR.sec || []).length) secs.push(["🏁 업종 시총 순위 (전 업종)", `<div class="note"><a href="#signal">24개 업종 시총 순위표는 📡 신호 탭 '🏁 업종 시총 순위 변화' 카드에 모아 뒀어요 →</a> <span class="src">우리 업종 표는 위 업종 칸마다 맨 위에 있어요</span></div>`]);
  secs.push(["🔑 그 밖의 업종", Object.keys(K).filter((k) => !used.has(k)).map((k) => keyGroup(k, K[k])).join("")], ["⚖️ 고정비·변동비 (전 업종)", costIndHTML()]);
  // 업종 칸은 모두 접어 둠 (사용자 11/18 "산업 탭이 너무 방대해") — 이름 아래 신호등 = 📡 신호 탭 추세판과 같은 숫자 · 바로가기(kcGo·jumpBar)는 openUp 으로 엶
  const TR = trendRows(), light = (t) => TR.filter((r) => r.sec === t).map((r) => `${TR_L[r.s.k][0]} ${esc(r.t)}`).join(" · ");
  $("#industryBody").innerHTML = `<div class="kidbox">🐣 업종 이름을 누르면 펼쳐져요 · 이름 아래 신호등 = 달마다 나오는 숫자의 추세 (🟢 살아있음 · 🟡 완만해짐 · 🔴 꺾임, 📡 신호 탭 '데이터 추세판'과 같아요)</div>`
    + secs.filter(([, h]) => h).map(([t, h]) => `<details class="grp indsec" data-jump="${esc(t)}" data-jname="${esc(t)}" style="margin-top:10px"><summary style="cursor:pointer;padding:12px 14px;border-radius:12px;background:var(--surface-2);font-weight:700;font-size:15px">${t} <span class="src">눌러서 보기</span>${light(t) ? `<div class="src" style="font-weight:400;margin-top:2px">${light(t)}</div>` : ""}</summary>${h}</details>`).join("");
  jumpBar("#industryBody", "#indJump", "🔎 업종 검색 (예: 화장품) → Enter");
  setTimeout(kcGo, 50);  // 종목 상세에서 '자세한 내용 →' 으로 왔으면 그 카드로
  drawAmz();
}
// 🔧 전공정 장비 8곳 분기 말 수주잔고 (사용자 11/20 YM리서치 그림 '수주잔고 공개하는 전공정 장비사') — data/fe_backlog.json ← collector/fe_backlog.py
//   DART 정기보고서 '수주상황' 표 합계 · 새 분기보고서가 나오면 다음 갱신 때 한 칸 자동 · 숫자 표 → 그림 8개 → 🐣
let FEB = null;
function febHTML() {
  const S = Object.entries(FEB?.stocks || {}).filter(([, s]) => s.q?.length > 1);
  if (!S.length) return "";
  const pc = (a, b) => (a != null && b ? (a / b - 1) * 100 : null), cell = (v) => `<b class="${v == null ? "" : v >= 0 ? "kup" : "kdn"}">${sg(v, 0)}</b>`;
  const R = S.map(([code, s]) => { const v = s.q.map((x) => x[1]), L = v.length - 1;
    return { code, s, v, L, qoq: pc(v[L], v[L - 1]), yoy: L >= 4 ? pc(v[L], v[L - 4]) : null, top: v[L] >= Math.max(...v) }; })
    .sort((a, b) => (b.yoy ?? -1e9) - (a.yoy ?? -1e9));
  const up = R.filter((r) => r.yoy > 0).length, tops = R.filter((r) => r.top).map((r) => r.s.name);
  const tb = `<div style="overflow-x:auto"><table class="compact" style="width:100%"><tr><th style="text-align:left">회사</th><th>기준</th><th>수주잔고<br><span class="src">억원</span></th><th>지난 분기<br>보다</th><th>1년 전<br>보다</th></tr>
    ${R.map((r) => `<tr><td style="text-align:left"><b>${esc(r.s.name)}</b>${r.top ? " 🔝" : ""}</td><td>${esc(r.s.q[r.L][0])}</td><td><b>${n(r.v[r.L], 0)}</b></td><td>${cell(r.qoq)}</td><td>${cell(r.yoy)}</td></tr>`).join("")}</table></div>`;
  const charts = R.map((r) => keyChart({ t: r.s.name, why: `${r.s.q[r.L][0]} ${n(r.v[r.L], 0)}억 · 지난 분기보다 ${sg(r.qoq, 0)}${r.yoy != null ? ` · 1년 전보다 ${sg(r.yoy, 0)}` : ""}`,
    q: r.s.q.map((x) => x[0]), bars: [{ n: "수주잔고", v: r.v }], u: "억원", endOnly: true, every: 2 })).join("");  // every 2 = 두 칸마다 이름 (15칸이면 '1Q23' 이 옆 칸과 겹침)
  return `<div class="card" style="margin-top:8px"><div class="chart-title"><b>🔧 전공정 장비 8곳 분기 말 수주잔고</b> <span class="src">DART 정기보고서 · 새 분기보고서가 나오면 자동 · ${esc(FEB.updated_at || "")}</span></div>
    <div class="kidbox">🐣 수주잔고 = 반도체 회사한테 주문은 받았는데 아직 만들어 넘기지 않은 장비 금액이에요 (앞으로 매출이 될 일감). 1년 전보다 늘어난 곳 ${up}곳 / ${R.length}곳${tops.length ? ` · 지금이 그림에서 가장 높은 곳(🔝): ${tops.map(esc).join(", ")}` : ""}.</div>
    ${tb}<div class="qgrid" style="margin-top:8px">${charts}</div>
    <div class="note src">회사마다 보고서 '수주상황' 표의 수주잔고 합계 (연결 기준이 있으면 연결) · 빨간 막대 = 가장 최근 분기 · 막대를 누르면 그 분기 숫자 · 1년 전보다 많이 늘어난 순 · 우리 보유·관심 종목은 아니고 반도체 장비 업황을 보려는 칸 · 그림 출처: 전자공시시스템, YM리서치 (11/20 전달) · ${esc(FEB.src || "")}</div></div>`;
}
// 🚗 현대차·기아 월별 글로벌 도매판매 (data/autosales.json ← collector/autosales.py, DART 월 판매 공시가 올라오면 다음 갱신 때 자동)
//   사용자 2026-11-03: 증권사 막대그림보다 쉽게 — 몇 대 팔았는지 + 전월·전 분기·전년 같은 때 대비 % 를 숫자로 먼저
let AUTOS = null;
function autosalesHTML() {
  const cars = (AUTOS?.cars || []).filter((c) => c.months.length);
  if (!cars.length) return "";
  const addM = (ym, k) => { const t = +ym.slice(0, 4) * 12 + (+ym.slice(5) - 1) + k; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`; };
  const pc = (a, b) => (a != null && b ? (a / b - 1) * 100 : null);
  const cell = (v) => `<b class="${v == null ? "" : v >= 0 ? "kup" : "kdn"}">${sg(v, 1)}</b>`;
  const card = (c) => {
    const M = Object.fromEntries(c.months.map((r) => [r[0], r])), L = c.months.at(-1)[0], tot = (ym) => M[ym]?.[4] ?? null;
    const sum3 = (end) => { const v = [0, -1, -2].map((k) => tot(addM(end, k))); return v.every((x) => x != null) ? v.reduce((a, b) => a + b, 0) : null; };
    const qE = addM(L, -(+L.slice(5) % 3)), qLab = `${qE.slice(2, 4)}년 ${(+qE.slice(5)) / 3}분기`, mo = +L.slice(5);
    const r = M[L], lyR = M[addM(L, -12)];
    const rows = [[`${mo}월`, tot(L), "전월", pc(tot(L), tot(addM(L, -1))), pc(tot(L), tot(addM(L, -12)))],
      [qLab, sum3(qE), "전 분기", pc(sum3(qE), sum3(addM(qE, -3))), pc(sum3(qE), sum3(addM(qE, -12)))],
      ...(mo % 3 ? [[`최근 3개월 (${addM(L, -2).slice(5)}~${mo}월)`, sum3(L), "직전 3개월", pc(sum3(L), sum3(addM(L, -3))), pc(sum3(L), sum3(addM(L, -12)))]] : []),
      ...(c.last?.ytd && c.last.ym === L ? [[`올해 누적 (1~${mo}월)`, c.last.ytd, "", null, pc(c.last.ytd, c.last.ytd_ly)]] : [])];
    const tbl = `<div class="tbl-wrap"><table class="compact"><thead><tr><th style="text-align:left">기간</th><th>판매 (대)</th><th>전월·전 분기 대비</th><th>작년 같은 때 대비</th></tr></thead><tbody>
      ${rows.map(([k, v, w, a, b]) => `<tr><td style="text-align:left">${esc(k)}</td><td><b>${v == null ? "-" : n(v)}</b></td><td>${w ? `<span class="src">${w}</span> ${cell(a)}` : "-"}</td><td>${cell(b)}</td></tr>`).join("")}</tbody></table></div>`;
    // 분기별 (최근 6분기, QoQ·YoY) · 연도별 (12달 다 있는 해 + 올해 누적은 작년 같은 달까지와 비교) — 사용자 2026-11-03 "QoQ·YoY 가 중요, 연도별도"
    const qRows = [0, 1, 2, 3, 4, 5].map((k) => addM(qE, -3 * k)).filter((e) => sum3(e) != null)
      .map((e) => [`${e.slice(2, 4)}.${(+e.slice(5)) / 3}Q`, sum3(e), pc(sum3(e), sum3(addM(e, -3))), pc(sum3(e), sum3(addM(e, -12)))]);
    const yt = (y, upto) => { const v = Array.from({ length: upto }, (_, i) => tot(`${y}-${String(i + 1).padStart(2, "0")}`)); return v.every((x) => x != null) ? v.reduce((a, b) => a + b, 0) : null; };
    const Y0 = +L.slice(0, 4), yRows = [Y0 - 5, Y0 - 4, Y0 - 3, Y0 - 2, Y0 - 1].filter((y) => yt(y, 12) != null).map((y) => [`${y}년`, yt(y, 12), pc(yt(y, 12), yt(y - 1, 12))]);
    if (mo < 12) yRows.push([`${Y0}년 1~${mo}월`, yt(Y0, mo) ?? c.last?.ytd, pc(yt(Y0, mo) ?? c.last?.ytd, yt(Y0 - 1, mo) ?? c.last?.ytd_ly)]);
    const mini = (h, rs, cols) => `<div class="tbl-wrap"><table class="compact"><thead><tr><th style="text-align:left">${h}</th><th>판매 (대)</th>${cols.map((x) => `<th>${x}</th>`).join("")}</tr></thead><tbody>
      ${rs.map(([k, v, ...p]) => `<tr><td style="text-align:left">${esc(k)}</td><td>${v == null ? "-" : n(v)}</td>${p.map((x) => `<td>${cell(x)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
    const qy = `<div class="grid g2" style="margin-top:6px">${qRows.length ? mini("분기별", qRows, ["QoQ", "YoY"]) : ""}${yRows.length ? mini("연도별", yRows, ["YoY"]) : ""}</div>`;
    const split = r ? `<div class="note">${mo}월 국내 <b>${n(r[1])}</b>대 (${sg(pc(r[1], lyR?.[1]), 1)}) · 해외 <b>${n(r[2])}</b>대 (${sg(pc(r[2], lyR?.[2]), 1)})${r[3] ? ` · 특수 ${n(r[3])}대` : ""} <span class="src">괄호 = 작년 같은 달 대비</span></div>` : "";
    // 그림: 2021년 1월부터 막대 (같은 달 = 주황) · 점선 = 이번 달 · 막대에 손을 대면 그달 숫자 (사용자 12/2 증권사 그림 '21~ 모양, 전엔 36개월)
    const rs = c.months.filter((x) => x[4] && x[0] >= "2021-01"), N = rs.length, W = 600, H = 196, x0 = 52, x1 = 592, top = 14, bot = 166;
    const vs = rs.map((x) => x[4]), lo = Math.floor((Math.min(...vs) * 0.92) / 1e4) * 1e4, hi = Math.max(...vs) * 1.02;
    const X = (i) => x0 + ((x1 - x0) * (i + 0.5)) / N, bw = ((x1 - x0) / N) * 0.72, Y = (v) => bot - ((v - lo) / (hi - lo)) * (bot - top);
    let g = [lo, (lo + hi) / 2, hi].map((v) => `<line x1="${x0}" x2="${x1}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--grid)"/><text x="${x0 - 4}" y="${Y(v) + 4}" text-anchor="end" class="qx">${n(v / 1e4, 0)}만</text>`).join("");
    rs.forEach((x, i) => {
      g += `<rect x="${X(i) - bw / 2}" y="${Y(x[4])}" width="${bw}" height="${bot - Y(x[4])}" rx="1.5" fill="${x[0].slice(5) === L.slice(5) ? "var(--s2)" : "var(--s1)"}"/>`;
      if (x[0].endsWith("-01")) g += `<text x="${X(i)}" y="${H - 14}" text-anchor="middle" class="qx">'${x[0].slice(2, 4)}</text>`;
    });
    g += `<line x1="${x0}" x2="${x1}" y1="${Y(tot(L))}" y2="${Y(tot(L))}" stroke="var(--ink-2)" stroke-dasharray="4 3"/><text x="${x1}" y="${Y(tot(L)) - 4}" text-anchor="end" class="qv b">${n(tot(L))}</text>`;
    g += tipCols(X, (x1 - x0) / N, top, bot, rs.map((x) => `${x[0]}\n${n(x[4])}대 (국내 ${n(x[1])} · 해외 ${n(x[2])})\n전월 ${sg(pc(x[4], tot(addM(x[0], -1))), 1)} · 작년 같은 달 ${sg(pc(x[4], tot(addM(x[0], -12))), 1)}`));
    return `<div class="card" style="padding:8px 10px"><div class="bhd"><a href="#stock/${esc(c.code)}" style="color:inherit;text-decoration:none" title="상세 화면으로"><b style="font-size:17px">${esc(c.name)}</b></a> <span class="src">${esc(c.code)} · ${esc(L)} 판매</span>${c.last?.url ? `<span class="bchd"><a href="${esc(c.last.url)}" target="_blank" rel="noopener" class="src">DART 공시 ${esc(c.last.date.slice(5))}</a></span>` : ""}</div>
      ${tbl}${split}${qy}<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(c.name)} 월별 판매">${g}</svg>
      <div class="src">${esc(rs[0][0].slice(0, 4))}년 ${+rs[0][0].slice(5)}월부터 ${N}개월 · <span style="color:var(--s2)">■</span> 매년 ${mo}월 · 점선 = 이번 달 · 세로축은 ${n(lo / 1e4, 0)}만 대부터 (차이가 잘 보이게)</div></div>`;
  };
  return `<h3>🚗 현대차·기아 글로벌 도매판매 <span class="src">DART 월 판매 공시 (매달 1~2일) · 공시가 올라오면 다음 갱신 때 자동 · ${esc(AUTOS.updated_at || "")}</span></h3>
    <div class="grid g2">${cars.map(card).join("")}</div>
    <div class="kidbox">🐣 도매판매 = 공장에서 대리점·해외 법인으로 내보낸 차 수예요 (손님에게 판 '소매'와는 조금 달라요). 차는 달마다 일하는 날 수가 달라서, <b>작년 같은 달</b>과 비교하는 게 가장 정확해요. 전월·전 분기 대비는 흐름이 바뀌는지 볼 때 써요.</div>`;
}
// 🔑 키팩터 · 키차트 (config/keychart.yaml): 업종 묶음 = 산업 탭 + 그 업종 종목 상세, 종목 묶음 = 그 종목 상세
let KEYC = null;
async function keyLoad() {
  if (!KEYC) { try { KEYC = await (await fetch("data/keychart.json?t=" + Date.now(), { cache: "no-store" })).json(); } catch (_) { KEYC = {}; } }
  return KEYC;
}
// 🔁 변화 막대표 (kind: chg): 지표마다 '지금 값' + 1년 전 대비 · 지난 분기 대비를 막대로 (초록 = 늘어남, 빨강 = 줄어듦, 🧭 점선 = 회사 가이던스)
//   rows [{n, now, ago 1년 전, prev 지난 분기, u 단위, d 소수, pp: true → %p 차이, yoy·qoq 직접 % (값이 없을 때), g: true 가이던스}]
//   사용자 2026-11-03: "숫자만으론 와닿지 않아 — 작년 동기·전 분기 대비 변화를 그림으로, 가이던스는 그림 안에"
function chgChart(ch) {
  const cap = ch.cap || 150, pc = (a, b, pp) => (a == null || b == null ? null : pp ? a - b : b > 0 ? (a / b - 1) * 100 : null);
  const R = (ch.rows || []).map((r) => ({ ...r, y: r.yoy ?? pc(r.now, r.ago, r.pp), q: r.qoq ?? pc(r.now, r.prev, r.pp) }));
  const mx = Math.max(1, ...R.flatMap((r) => [r.y, r.q]).filter((v) => v != null).map((v) => Math.min(Math.abs(v), cap)));
  const bar = (v, r) => (v == null ? `<span class="src">-</span>`
    : `<span class="cbar"><i style="width:${Math.max(2, (Math.min(Math.abs(v), cap) / mx) * 36)}px;background:${v < 0 ? "var(--bad)" : "var(--good)"}${r.g ? ";opacity:.4;outline:1px dashed var(--ink-2)" : ""}"></i><b style="color:${v < 0 ? "var(--bad-ink)" : "var(--good-ink)"}">${v > 0 ? "+" : ""}${n(v, Math.abs(v) < 10 ? 1 : 0)}${r.pp ? "%p" : "%"}</b></span>`);
  const val = (r) => (r.now == null ? "" : `${n(r.now, r.d ?? (Math.abs(r.now) < 100 && !Number.isInteger(r.now) ? 1 : 0))}${r.u || ""}`);
  return `<div class="qp"><div class="qt"><b>${esc(ch.t)}</b>${ch.tag || ""}</div>${ch.why ? `<div class="src">${esc(ch.why)}</div>` : ""}
    <div style="overflow-x:auto"><table class="compact" style="width:100%;font-size:12px"><tr><th style="text-align:left"></th><th>지금</th><th style="text-align:left">1년 전보다</th><th style="text-align:left">${ch.qh || "지난 분기보다"}</th></tr>
    ${R.map((r) => `<tr${r.g ? ' style="background:var(--surface-2)"' : ""}><td style="text-align:left">${r.g ? "🧭 " : ""}${esc(r.n)}</td><td style="white-space:nowrap"><b>${esc(val(r))}</b></td><td style="text-align:left">${bar(r.y, r)}</td><td style="text-align:left">${bar(r.q, r)}</td></tr>`).join("")}</table></div>
    ${ch.note ? `<div class="src" style="padding:4px">${esc(ch.note)}</div>` : ""}${ch.kid ? `<div class="kidbox" style="margin:4px;font-size:13px">🐣 ${esc(ch.kid)}</div>` : ""}</div>`;
}
// 그림: 쌓은 막대(bars) · 같은 단위 선(lines) · 위쪽 띠의 % 선(pct). 억원이 1조를 넘으면 조원, 칸이 많으면 연도는 1Q 에만
// 📈 kind: mcap — 시가총액 주봉 (collector/mcap.py 가 q·v 채움) + 사건 번호 (ev [{d: "2025-08", t}]) · 휴대폰이라 글은 그림 아래 번호 목록으로
function evLine(ch) {
  const q = ch.q || [], v = ch.v || [], N = q.length;
  if (N < 10) return "";
  const lo = ch.lo || 0, W = 340, x0 = 34, x1 = W - 8, top = 14, bot = 150, hi = Math.max(...v) * (lo ? 1.03 : 1.1), X = (i) => x0 + ((x1 - x0) * i) / (N - 1), Y = (y) => bot - ((y - lo) / (hi - lo)) * (bot - top);
  const t0 = 10 ** Math.floor(Math.log10((hi - lo) / 4)), tk = [1, 2, 5, 10].map((m) => m * t0).find((s) => (hi - lo) / s <= 5);
  let g = ch.base ? `<line x1="${x0}" x2="${x1}" y1="${Y(ch.base)}" y2="${Y(ch.base)}" stroke="var(--ink-2)" stroke-dasharray="4 3"/>` : "";  // base = 기준선 (소비자심리 100)
  for (let y = lo; y <= hi; y += tk) g += `<line x1="${x0}" x2="${x1}" y1="${Y(y)}" y2="${Y(y)}" stroke="var(--grid)"/><text x="${x0 - 3}" y="${Y(y) + 3}" text-anchor="end" class="qx">${n(y, 0)}</text>`;
  q.forEach((d, i) => { if (!i || d.slice(0, 4) !== q[i - 1].slice(0, 4)) g += `${i ? `<line x1="${X(i)}" x2="${X(i)}" y1="${top}" y2="${bot}" stroke="var(--grid)"/>` : ""}<text x="${X(i)}" y="${bot + 14}" text-anchor="${i ? "middle" : "start"}" class="qx">'${d.slice(2, 4)}</text>`; });
  g += `<path d="${v.map((y, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(y).toFixed(1)}`).join(" ")}" fill="none" stroke="var(--s1)" stroke-width="2"/>`;
  const ev = (ch.ev || []).map((e, k) => { const i = q.findIndex((d) => d >= (e.d.length === 7 ? `${e.d}-15` : e.d)); return { ...e, k: k + 1, i: i < 0 ? N - 1 : i }; });
  ev.forEach((e) => { const x = X(e.i), y = Y(v[e.i]), up = e.k % 2; g += `<line x1="${x}" x2="${x}" y1="${y}" y2="${y + (up ? -14 : 14)}" stroke="var(--ink-2)" stroke-dasharray="2 2"/><circle cx="${x}" cy="${y}" r="2.5" fill="var(--ink)"/>`
    + `<text x="${x}" y="${y + (up ? -17 : 24)}" text-anchor="middle" class="qv b" style="font-size:9px">${e.k}</text>`; });
  const mx = Math.max(...v), im = v.indexOf(mx), last = v.at(-1), m6 = Math.min(...v.slice(-7));
  // 🛍 소비자심리: 지금 반등 신호인지 (6개월 최저 < 100 에서 +5 이상) · 예전에 롯데쇼핑 주가가 오른 건 최저 80 아래였을 때
  const stat = ch.kind === "ccsi" ? `<div class="note">${last - m6 >= 5 && m6 < 100 ? `🔔 <b>반등 신호</b> — 6개월 최저 ${n(m6, 1)} → 지금 ${n(last, 1)}${m6 < 80 ? " · 최저가 80 아래 (예전에 주가가 오른 조건)" : " · 최저가 80 위 (예전엔 이때 주가가 대부분 안 오름)"}` : `신호 없음 — 6개월 최저 ${n(m6, 1)} · 지금 ${n(last, 1)} (100 = 보통)`}${ch.src_auto ? ` <span class="src">${esc(ch.src_auto)}</span>` : ""}</div>` : "";
  g += tipCols(X, (x1 - x0) / (N - 1), 0, bot + 16, q.map((d, i) => `${d}\n${ch.vn || "시가총액"} ${n(v[i], ch.d || 0)}${ch.u ? " " + ch.u : ""}${ev.filter((e) => e.i === i).map((e) => `\n${e.k}. ${e.t}`).join("")}`));
  return `<div class="qp" style="grid-column:1/-1"><div class="qt"><b>${esc(ch.t)}</b></div>${ch.why ? `<div class="src">${esc(ch.why)}</div>` : ""}
    ${stat || `<div class="note">지금 <b>${n(last, ch.d || 0)}${esc(ch.u || "")}</b> (${esc(q.at(-1))}) · 최고 ${n(mx, ch.d || 0)} (${esc(q[im])}) 대비 <b>${pct((last / mx - 1) * 100, 0, true)}</b></div>`}
    <svg viewBox="0 0 ${W} ${bot + 20}" width="100%" role="img" aria-label="${esc(ch.t)}">${g}</svg>
    <ol class="irl" style="font-size:12px;margin:4px 0 0;padding-left:22px">${ev.map((e) => `<li value="${e.k}"><span class="src">${esc(e.d.slice(2, 7).replace("-", "."))}</span> ${esc(e.t)}</li>`).join("")}</ol>
    ${ch.kid ? `<div class="kidbox">🐣 ${esc(ch.kid)}</div>` : ""}</div>`;
}
// 🆕 상장 주가별 시가총액·순위 (kind: ipomc, 사용자 11/19 앤트로픽 그림 2장 + "어떻게 추정했는지 누르면 보이게")
//   p0 공모가 $ · mc0 공모가 기준 시총 (조$) · prices [$] · hl [초록 칸 주가] · peers [[회사, 시총 조$, 올해 %]] 큰 순 · pd 시총 날짜 · how [덧붙일 줄]
function ipoMcap(ch) {
  const sh = ch.mc0 / ch.p0, rk = (m) => 1 + ch.peers.filter((x) => x[1] > m).length, me = rk(ch.mc0);
  const bg = (p) => (p === ch.p0 ? "background:var(--warn-bg)" : (ch.hl || []).includes(p) ? "background:var(--good-bg)" : "");
  const t1 = ch.prices.map((p) => `<tr style="${bg(p)}"><td>$${n(p)}</td><td>${n(p * sh, 2)}</td><td>${rk(p * sh)}위</td><td>${p === ch.p0 ? "공모가" : pct((p / ch.p0 - 1) * 100, 0, true)}</td></tr>`).join("");
  const L = [...ch.peers.slice(0, me - 1), [ch.name, ch.mc0, null], ...ch.peers.slice(me - 1)];
  const t2 = L.map(([nm, m, y], i) => `<tr style="${y == null ? "background:var(--warn-bg)" : ""}"><td>${i + 1}</td><td style="text-align:left">${esc(nm)}${y == null ? ' <span class="src">(공모가 기준)</span>' : ""}</td><td>${n(m, 2)}</td><td>${y == null ? "<b>NEW</b>" : pct(y, 1, true)}</td></tr>`).join("");
  // 계산 순서는 데이터에서 바로 만듦 (예시 = 초록 칸 주가) → 숫자를 바꿔도 설명이 같이 바뀜
  const ex = (ch.hl || [ch.prices[0]])[0], m = ex * sh, r = rk(m), up = ch.peers[r - 2], dn = ch.peers[r - 1];
  const how = [`① 주식 수 = 공모가 기준 시가총액 ÷ 공모가 = ${n(ch.mc0, 2)}조$ ÷ ${n(ch.p0)}$ ≈ ${n(sh * 1e4, 0)}억 주`,
    `② 시가총액 = 주가 × 주식 수 → 예: ${n(ex)}$ × ${n(sh * 1e4, 0)}억 주 ≈ ${n(m, 2)}조$`,
    `③ 상승률 = 주가 ÷ 공모가 − 1 → ${n(ex)} ÷ ${n(ch.p0)} − 1 = ${pct((ex / ch.p0 - 1) * 100, 1, true)}`,
    `④ 순위 = 아래 표 회사들의 시가총액과 크기 비교 → ${n(m, 2)}조$ 는${up ? ` ${up[0]} ${n(up[1], 2)}조$ 보다 작고` : ""}${dn ? ` ${dn[0]} ${n(dn[1], 2)}조$ 보다 커서` : ""} ${r}위`, ...(ch.how || [])];
  const th = (a) => `<tr>${a.map((x) => `<th>${x}</th>`).join("")}</tr>`;
  return `<div class="qp"><div class="qt"><b>${esc(ch.t)}</b></div>${ch.why ? `<div class="src">${esc(ch.why)}</div>` : ""}
    <div style="overflow-x:auto"><table class="compact" style="width:100%;font-size:12px">${th(["주가", "시가총액<br><span class=\"src\">조$</span>", "순위", "공모가 대비"])}${t1}</table></div>
    <details class="fvt" style="margin:6px 4px"><summary><b>🔎 어떻게 계산했나</b> <span class="src">눌러서 보기</span></summary><ul class="irl">${how.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></details>
    ${ch.kid ? `<div class="kidbox" style="margin:4px;font-size:13px">🐣 ${esc(ch.kid)}</div>` : ""}</div>
    <div class="qp"><div class="qt"><b>세계 시가총액 순위 — ${esc(ch.name)} 넣으면</b> <span class="src">${esc(ch.pd || "")}</span></div>
    <div style="overflow-x:auto"><table class="compact" style="width:100%;font-size:12px">${th(["순위", "회사", "시가총액<br><span class=\"src\">조$</span>", "올해 주가"])}${t2}</table></div>
    <div class="src" style="padding:4px">다른 회사 시가총액은 매일 바뀌어서 순위도 매일 바뀌어요</div></div>`;
}
// 📊 업종 PER 비교 막대표 (kind: perx, 사용자 11/20 신한 화장품·의류 26E/27E PER 표 "우리 종목 크로스체크 + 직관적으로")
//   rows [[회사, 26E, 27E, 코드]] (NR = null) · avg [26E, 27E] 증권사 평균 · ck {코드: [26E, 27E]} = 우리 종목이 아닌 회사의 우리 계산 (고정)
//   우리 종목은 매일 바뀌는 카드 값(tbl.per) · 27E 싼 순 · 이익↑ = 26E PER ÷ 27E PER − 1 (= 내년 예상 이익 증가율) · 27E 가 10% 넘게 다르면 ⚠
function perxChart(ch) {
  const [h0, h1] = ch.h || ["26E", "27E"], A = ch.avg, TAG = { 보유: "💼", 관심: "⭐", 공동: "🤝" };
  const mine = (code) => {
    const c = code && DASH.stocks.find((x) => x.code === code), t = c?.tbl, i = t?.years?.indexOf(h0) ?? -1;
    return c && i >= 0 && t.per ? { g: c.group, v: [t.per[i], t.per[i + 1]] } : ch.ck?.[code] ? { v: ch.ck[code] } : null;
  };
  const R = ch.rows.map(([nm, a, b, code]) => ({ nm, a, b, m: mine(code) }));
  const S = [...R.filter((r) => r.b != null).sort((x, y) => x.b - y.b), ...R.filter((r) => r.b == null)];
  if (A) { const i = S.findIndex((r) => r.b == null || r.b > A[1]); S.splice(i < 0 ? S.length : i, 0, { nm: "— 업종 평균 —", a: A[0], b: A[1], avg: true }); }
  const mx = Math.max(...S.flatMap((r) => [r.a, r.b]).filter((v) => v != null));
  const bar = (v, c) => (v == null ? `<span class="src">NR</span>` : `<span class="cbar"><i style="width:${Math.max(2, (v / mx) * 40)}px;background:${c}"></i>${n(v, 1)}</span>`);
  const ok = (r) => {
    const [x, y] = r.m?.v || [];
    return y == null || r.b == null ? "" : `${n(x, 1)} · ${n(y, 1)} ${Math.abs(y / r.b - 1) <= 0.1 ? "✅" : "⚠"}`;
  };
  const tr = (r) => `<tr style="${r.avg ? "background:var(--surface-2);font-weight:700" : r.m?.g ? "background:var(--warn-bg)" : ""}"><td style="text-align:left;white-space:nowrap">${r.m?.g ? `${TAG[r.m.g] || ""}<b>${esc(r.nm)}</b>` : esc(r.nm)}</td>`
    + `<td style="text-align:left">${bar(r.a, "var(--muted)")}</td><td style="text-align:left">${bar(r.b, r.avg ? "var(--ink-2)" : "var(--s1)")}</td><td>${r.a && r.b ? pct((r.a / r.b - 1) * 100, 0, true) : "-"}</td><td class="src" style="white-space:nowrap">${ok(r)}</td></tr>`;
  return `<div class="qp"><div class="qt"><b>${esc(ch.t)}</b></div>${ch.why ? `<div class="src">${esc(ch.why)}</div>` : ""}
    <div style="overflow-x:auto"><table class="compact" style="width:100%;font-size:11.5px"><tr><th style="text-align:left">회사 <span class="src">${esc(h1)} 싼 순</span></th><th style="text-align:left">${esc(h0)} PER</th><th style="text-align:left">${esc(h1)} PER</th><th>이익↑</th><th>우리 계산</th></tr>${S.map(tr).join("")}</table></div>
    <div class="src" style="padding:4px">💼 보유 · ⭐ 관심 = 노란 줄 · 이익↑ = ${esc(h0)} PER ÷ ${esc(h1)} PER − 1 = 내년 예상 이익 증가율 · 우리 계산 = ${esc(h0)} · ${esc(h1)} (우리 종목은 매일 바뀜), ✅ = ${esc(h1)} 차이 10% 안${ch.note ? ` · ${esc(ch.note)}` : ""}</div>
    ${ch.kid ? `<div class="kidbox" style="margin:4px;font-size:13px">🐣 ${esc(ch.kid)}</div>` : ""}</div>`;
}
// 🔋 kind: ptmix — 100대 중 몇 대가 전기차·PHEV·하이브리드·내연기관인지 (사용자 12/2 "BEV·HEV·내연기관 다 나눠서, 가장 직관적으로")
//   rows [{n, tot 대수 글, ty 전체 1년 전보다 %, tya 일한 날 맞춘 %, s [전기차, PHEV, 하이브리드, 내연기관] 비중 %, ly 1년 전 비중, y 1년 전보다 % (같은 순서), ya 일한 날 맞춘 %, evsum: s[0] = 전기차+PHEV 합, note}]
//   s 가 없으면 증가율 줄만 (비중 숫자가 없는 지역) · restn = 회색 칸 이름 (하이브리드 숫자가 없는 중국 = '하이브리드+내연기관') · {h} = 묶음 제목 줄
const PT_K = [["전기차", "#2e9e5b"], ["PHEV", "#8cc63f"], ["하이브리드", "#3b7dd8"], ["내연기관", "#9e9e9e"]];
function ptmixChart(ch) {
  const nm = (r, i) => (r.evsum && i === 0 ? "전기차+PHEV" : i === 3 && r.restn ? r.restn : PT_K[i][0]);
  const bar = (r, s, h, lab) => `<div style="display:flex;height:${h}px;border-radius:4px;overflow:hidden;background:var(--surface-2)${lab ? "" : ";opacity:.55;margin-top:2px"}">${s.map((v, i) => (v ? `<i title="${nm(r, i)} ${n(v, 1)}%" style="width:${v}%;background:${PT_K[i][1]};color:#fff;font-style:normal;font-size:11.5px;font-weight:700;line-height:1;display:flex;align-items:center;justify-content:center;overflow:hidden;white-space:nowrap">${lab && v >= 5 ? `${n(v, v < 10 ? 1 : 0)}%` : ""}</i>` : "")).join("")}</div>`;
  const gr = (r, a, tot) => [...(tot != null ? [`전체 <b class="${kcol(tot)}">${sg(tot, 1)}</b>`] : []), ...(a || []).map((v, i) => (v == null ? "" : `<span style="color:${PT_K[i][1]}">■</span> ${nm(r, i)} <b class="${kcol(v)}">${sg(v, Math.abs(v) < 10 ? 1 : 0)}</b>`)).filter(Boolean)].join(" · ");
  const row = (r) => (r.h ? `<div style="margin:16px 0 0;padding:4px 8px;border-radius:6px;background:var(--surface-2);font-weight:700;font-size:13.5px">${esc(r.h)}</div>` : `<div style="margin:10px 0 0"><div style="font-size:14px"><b>${esc(r.n)}</b>${r.tot ? ` <span class="src">${esc(r.tot)}</span>` : ""}</div>
    ${r.s ? bar(r, r.s, 24, true) + (r.ly ? bar(r, r.ly, 9, false) : "") : ""}
    <div style="font-size:12.5px;margin-top:3px">${r.s ? `<span class="src">1년 전보다</span> ` : ""}${gr(r, r.y, r.ty)}</div>
    ${r.ya || r.tya != null ? `<div class="src" style="font-size:12px">일한 날 맞추면: ${gr(r, r.ya, r.tya)}</div>` : ""}${r.note ? `<div class="src" style="font-size:12px">${esc(r.note)}</div>` : ""}</div>`);
  return `<div class="qp" style="grid-column:1/-1"><div class="qt"><b>${esc(ch.t)}</b></div>${ch.why ? `<div class="src">${esc(ch.why)}</div>` : ""}
    <div style="display:flex;flex-wrap:wrap;gap:4px 12px;font-size:12.5px;margin-top:4px">${PT_K.map(([k, c]) => `<span><span style="color:${c}">■</span> ${k}</span>`).join("")}</div>
    ${(ch.rows || []).map(row).join("")}
    <div class="src" style="margin-top:8px">굵은 막대 = 이번 달 · 얇은 흐린 막대 = 1년 전 같은 달 · 막대 밑 % = 판매 대수가 1년 전보다 몇 % 늘었나${ch.note ? ` · ${esc(ch.note)}` : ""}</div>
    ${ch.kid ? `<div class="kidbox" style="margin:6px 0 0;font-size:13px">🐣 ${esc(ch.kid)}</div>` : ""}</div>`;
}
// 🇪🇺 달별 숫자 한 묶음 → 월별(최근 13개월)·분기별·연도별 그림 + 나라별 표 (사용자 12/8 유럽 BEV "월별로도 분기별로도, 나중엔 연별로도") · keychart kind: mq
// m = {"YYYY-MM": [cols 값들..., 전체(tn)]} 단위 = 대 · est = [첫 달, 끝 달] = '1년 전보다 %'로 거꾸로 계산한 달 → 막대엔 안 그리고 증가율 기준으로만
const mqSum = (ch) => Object.fromEntries(Object.entries(ch.m || {}).map(([m, r]) => { const a = r.slice(0, ch.cols.length); return [m, a.every((v) => v != null) ? a.reduce((x, y) => x + y, 0) : null]; }));
function mqHTML(ch) {
  const S = mqSum(ch), k = ch.cols.length, dv = 1e4, est = (m) => !!ch.est && m >= ch.est[0] && m <= ch.est[1];
  const act = Object.keys(S).filter((m) => S[m] != null && !est(m)).sort(), L = act.at(-1);
  if (!L) return "";
  const yo = (a, b) => (a != null && b > 0 ? (a / b - 1) * 100 : null), add = (ms) => (ms.every((m) => S[m] != null) ? ms.reduce((a, m) => a + S[m], 0) : null);
  const span = (a, b) => { const r = []; for (let m = a; m <= b; m = ymAdd(m, 1)) r.push(m); return r; }, ago = (ms) => ms.map((m) => ymAdd(m, -12)), lab = (m) => `${m.slice(2, 4)}.${+m.slice(5)}`;
  const M = act.slice(-13), ml = +L.slice(5);
  const mo = keyChart({ t: `${ch.t} — 월별`, u: ch.u, d: 1, q: M.map(lab), every: 3, col: ["var(--s1)"], bars: [{ n: ch.sn, v: M.map((m) => S[m] / dv) }], pct: { n: "1년 전 같은 달보다", v: M.map((m) => yo(S[m], S[ymAdd(m, -12)])) } });
  // 분기: 석 달이 다 있는 분기 + 진행 중 분기(점선, 몇 월까지인지 이름에)
  const qn = (m) => `${Math.ceil(+m.slice(5) / 3)}Q${m.slice(2, 4)}`;
  const qs = act.filter((m) => +m.slice(5) % 3 === 0 && act.includes(ymAdd(m, -2))).map((m) => [qn(m), span(ymAdd(m, -2), m)]);
  if (ml % 3) { const st = ymAdd(L, -((ml - 1) % 3)); qs.push([`${qn(L)} (${+st.slice(5)}~${ml}월)`, span(st, L)]); }
  const qu = keyChart({ t: `${ch.t} — 분기별`, u: ch.u, d: 1, q: qs.map((x) => x[0]), gq: ml % 3 ? [qs.at(-1)[0]] : [], col: ["var(--s1)"], bars: [{ n: ch.sn, v: qs.map(([, ms]) => add(ms) / dv) }],
    pct: { n: "1년 전 같은 분기(같은 달들)보다", v: qs.map(([, ms]) => yo(add(ms), add(ago(ms)))) } });
  // 연도: 열두 달이 다 있는 해가 둘 넘으면 막대 (거꾸로 계산한 달이 섞인 해는 점선) — 그 전엔 올해 누적 한 줄
  const yy = (y) => span(`${y}-01`, `${y}-12`), full = [...new Set(Object.keys(S).map((m) => m.slice(0, 4)))].sort().filter((y) => add(yy(y)) != null);
  const yr = full.length >= 2 ? keyChart({ t: `${ch.t} — 연도별`, u: ch.u, q: full.map((y) => `${y}년`), gq: full.filter((y) => yy(y).some(est)).map((y) => `${y}년`), col: ["var(--s1)"], bars: [{ n: ch.sn, v: full.map((y) => add(yy(y)) / dv) }],
    pct: { n: "1년 전보다", v: full.map((y) => yo(add(yy(y)), add(yy(+y - 1)))) } }) : "";
  const ytd = span(`${L.slice(0, 4)}-01`, L), yg = yo(add(ytd), add(ago(ytd))), ytdEst = ago(ytd).some(est);
  const l3 = act.slice(-3), cv = (i) => (m) => ch.m[m]?.[i] ?? null;
  const rows = [...ch.cols.map((c, i) => [c, cv(i)]).sort((a, b) => (b[1](L) || 0) - (a[1](L) || 0)), [ch.sn, (m) => S[m]], ...(ch.tn ? [[ch.tn, cv(k)]] : [])];
  const tb = `<div class="qp"><div class="qt"><b>나라별 — 1년 전 같은 달보다 <span class="src">+ ${ml}월 대수</span></b></div><div style="overflow-x:auto"><table class="compact" style="width:100%"><tr><th></th>${l3.map((m) => `<th>${+m.slice(5)}월</th>`).join("")}<th>${ml}월 대수</th></tr>
    ${rows.map(([nm, f], ri) => `<tr${ri >= k ? ' style="font-weight:700"' : ""}><td style="text-align:left">${esc(nm)}</td>${l3.map((m) => { const g = yo(f(m), f(ymAdd(m, -12))); return `<td${g < 0 ? ' style="color:var(--bad-ink)"' : ""}>${g == null ? "-" : pct(g, 0, true)}</td>`; }).join("")}<td>${f(L) == null ? "아직" : `${n(f(L), 0)}대`}</td></tr>`).join("")}</table></div>
    <div class="note">📅 <b>${L.slice(2, 4)}년 1~${ml}월 누적</b> ${n(add(ytd) / dv, 1)}${esc(ch.u)}${yg == null ? "" : ` · 1년 전 같은 기간보다 <b>${pct(yg, 0, true)}</b>${ytdEst ? " (1년 전 일부 달은 거꾸로 계산)" : ""}`} <span class="src">— 한 해 열두 달이 다 차면 연도별 막대가 생겨요</span></div>
    ${ch.note ? `<div class="src" style="padding:4px">${esc(ch.note)}</div>` : ""}${ch.kid ? `<div class="kidbox" style="margin:4px;font-size:13px">🐣 ${esc(ch.kid)}</div>` : ""}</div>`;
  return mo + qu + yr + tb;
}
function keyChart(ch) {
  if (ch.kind === "mq") return mqHTML(ch);
  if (ch.kind === "ptmix") return ptmixChart(ch);
  if (ch.kind === "ipomc") return ipoMcap(ch);
  if (ch.kind === "perx") return perxChart(ch);
  if (ch.kind === "mcap" || ch.kind === "ccsi" || ch.kind === "pbr12") return evLine(ch);  // pbr12 = 12MF PBR 주간 선 + 사건 (keyBlock 이 채움, 11/17 삼성SDI 사이클)
  // kind: line → 0 아래(적자)도 그리는 꺾은선 + 칸마다 숫자 (종목 그래프와 같은 모양)
  if (ch.kind === "line") return kpiChart({ ...ch, s: (ch.lines || []).map((s) => ({ n: s.n, v: Object.fromEntries((ch.q || []).map((q, i) => [q, s.v[i]]).filter(([, v]) => v != null)) })) });
  if (ch.kind === "chg") return chgChart(ch);
  // side: true → 막대를 쌓지 않고 나란히 (미국 상업 vs 정부처럼 둘이 같이 크는지 보기) · gq [칸 이름] → 그 칸은 회사 가이던스 (옅은 점선 막대) · col → 막대 색
  const L = (ch.q || []).map(String), N = L.length, W = 320, x0 = 12, bw = (W - 2 * x0) / N, X = (i) => x0 + bw * i + bw / 2, side = !!ch.side, gq = new Set(ch.gq || []);
  const bars = ch.bars || [], lines = ch.lines || [], tot = L.map((_, i) => (side ? Math.max(0, ...bars.map((s) => s.v[i] || 0)) : bars.reduce((a, s) => a + (s.v[i] || 0), 0)));
  const all = [...(bars.length ? tot : []), ...lines.flatMap((s) => s.v)].filter((v) => v != null);
  if (N < 2 || !all.length) return "";
  const jo = ch.u === "억원" && Math.max(...all) >= 1e4, dv = jo ? 1e4 : 1, un = jo ? "조원" : ch.u || "", V = (v) => n(v / dv, jo ? 1 : ch.d || 0);  // d = 소수 자리 (DDR5 값 등)
  const mn = side ? Math.min(0, ...bars.flatMap((s) => s.v).filter((v) => v != null)) : 0;  // 나란히 막대는 적자(0 아래)도 아래로
  const top = ch.pct ? 72 : 24, bot = 146, hi = Math.max(...all) * 1.08, Y = (v) => bot - ((v - mn) / ((hi - mn) || 1)) * (bot - top);
  const BC = ch.col || ["var(--muted)", "var(--s1)", "var(--s3)", "var(--s4)"];
  let g = `<line x1="${x0}" x2="${W - x0}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--axis)"/>`;
  L.forEach((q, i) => {
    const isG = gq.has(q), fill = (c) => (isG ? `fill="${c}" fill-opacity=".22" stroke="${c}" stroke-dasharray="3 2"` : `fill="${c}" opacity=".8"`);
    g += `<text x="${X(i)}" y="${bot + 15}" text-anchor="middle" class="qx"${isG ? ' style="font-weight:700"' : ""}>${esc(ch.every ? ((N - 1 - i) % ch.every === 0 ? q : "") : N <= 8 || i === 0 || q.startsWith("1Q") ? q : q.slice(0, 2))}</text>`;  // every = 몇 칸마다 이름 (분기 39칸 수출 비중)
    if (!bars.length) return;
    if (side) {  // 나란히: 칸마다 막대 여러 개, 숫자는 마지막 두 칸만 (나머지는 위 표·누르면 보기)
      const w = (bw * 0.76) / bars.length;
      bars.forEach((s, si) => {
        const v = s.v[i], x = X(i) - bw * 0.38 + si * w, c = BC[si % BC.length];
        if (v == null) return;
        g += `<rect x="${x}" y="${Y(Math.max(v, 0))}" width="${w - 1}" height="${Math.max(1, Math.abs(Y(v) - Y(0)))}" ${fill(c)}/>`;
        if (i >= N - (N > 8 ? 1 : 2)) g += `<text x="${x + w / 2}" y="${v < 0 ? Y(0) - 3 : Y(v) - 3 - (si % 2) * 10}" text-anchor="${si % 2 && i < N - 1 ? "start" : "end"}" class="qv b" style="font-size:9px;fill:${c}">${V(v)}</text>`;  // 옆 막대 숫자와 안 겹치게 바깥쪽·위아래로 (맨 끝 칸은 그림 밖으로 안 나가게 왼쪽으로)
      });
      return;
    }
    let acc = 0;
    const end = ch.endOnly && i === N - 1;  // endOnly = 마지막 칸만 빨강 + 숫자 (칸이 많아 숫자가 겹칠 때, 나머지는 눌러서 보기 — 11/20 전공정 수주잔고)
    bars.forEach((s, si) => { const v = s.v[i]; if (!v) return; g += `<rect x="${X(i) - bw * 0.32}" y="${Y(acc + v)}" width="${bw * 0.64}" height="${Math.max(1, Y(acc) - Y(acc + v))}" ${fill(end ? "var(--bad)" : BC[si % BC.length])}/>`; acc += v; });
    if ((!ch.endOnly || end) && bars.some((s) => s.v[i] != null)) g += `<text x="${X(i)}" y="${Y(tot[i]) - 4}" text-anchor="middle" class="qv${i === N - 1 || isG ? " b" : ""}"${end ? ' style="fill:var(--bad-ink)"' : ""}>${V(tot[i])}</text>`;
  });
  const ends = [];  // 선은 끝 숫자만 (겹치면 아래로 밀기)
  lines.forEach((s, si) => {
    const col = s.col || KPI_COL[si % 4], pts = s.v.map((v, i) => [i, v]).filter(([, v]) => v != null);  // s.col · s.dash = 점선 (11/27 입국 2019년 선)
    g += `<path d="${pts.map(([i, v], j) => `${j ? "L" : "M"}${X(i)},${Y(v)}`).join(" ")}" fill="none" stroke="${col}" stroke-width="2.5" stroke-linejoin="round"${s.dash ? ' stroke-dasharray="5 4"' : ""}/>`
      + pts.map(([i, v]) => `<circle cx="${X(i)}" cy="${Y(v)}" r="3" fill="var(--surface)" stroke="${col}" stroke-width="2"/>`).join("");
    const xy = pts.map(([i, v]) => [X(i), Y(v)]);
    ends.push([xy.at(-1)[0], clearY(xy, xy.length - 1, 16), pts.at(-1)[1], col]);
  });
  ends.sort((a, b) => b[1] - a[1]).forEach((e, i, a) => { if (i && a[i - 1][1] - e[1] < 14) e[1] = a[i - 1][1] - 14; });  // 겹치면 위로 (선 쪽으로 안 내려가게)
  ends.forEach(([x, y, v, col]) => { g += `<text x="${x}" y="${y}" text-anchor="middle" class="qv b" style="fill:${col}">${V(v)}</text>`; });
  if (ch.pct) {  // % 선은 막대 위쪽 띠에 따로 (숫자는 칸마다)
    const pv = ch.pct.v, lv = pv.filter((v) => v != null), lh = Math.max(...lv), ll = Math.min(...lv), PY = (v) => 56 - ((v - ll) / ((lh - ll) || 1)) * 34;
    const pp = pv.map((v, i) => (v == null ? null : [X(i), PY(v)]));
    const pc = ch.pct.col || "var(--ink)";  // pct.col = 선·숫자 색 (11/27 입국: 작년 검은 선과 헷갈리지 않게 빨강)
    g += `<polyline points="${pv.map((v, i) => (v == null ? "" : `${X(i)},${PY(v)}`)).join(" ")}" fill="none" stroke="${pc}" stroke-width="2"/>`
      + pv.map((v, i) => (v == null ? "" : `<circle cx="${X(i)}" cy="${PY(v)}" r="3" fill="var(--surface)" stroke="${pc}" stroke-width="2"/><text x="${X(i)}" y="${clearY(pp, i)}" text-anchor="middle" class="qv${i === pv.length - 1 ? " b" : ""}"${v < 0 || v < lh / 4 ? ' style="fill:var(--bad-ink)"' : ch.pct.col ? ` style="fill:${pc}"` : ""}>${n(v, ch.pct.d ?? 0)}%</text>`)).join("");  // pct.d = 소수 자리 (11/27 닥터멜락신 1.6% 처럼 작은 이익률)
  }
  g += tipCols(X, bw, 0, 166, L.map((q, i) => [q, ...[...bars, ...lines].map((s) => (s.v[i] == null ? null : `${s.n}: ${V(s.v[i])}${un && un !== "%" ? " " + un : un}`)), ch.pct?.v[i] != null ? `${ch.pct.n}: ${n(ch.pct.v[i], 1)}%` : null].filter(Boolean).join("\n")));
  const leg = [...bars.map((s, si) => `<span style="color:${BC[si % BC.length]}">■</span> ${esc(s.n)}`), ...lines.map((s, si) => `<span style="color:${s.col || KPI_COL[si % 4]}">${s.dash ? "┄" : "●"}</span> ${esc(s.n)}`),
    ...(ch.pct ? [`<span style="color:${ch.pct.col || "inherit"}">●</span> ${esc(ch.pct.n)}`] : [])].join(" · ");
  // tbl: true → 그림 위에 모든 칸 숫자 표 (수치 먼저 → 그림 → 🐣 kid)
  const tb = ch.tbl ? `<div style="overflow-x:auto"><table class="compact" style="width:100%;font-size:11px"><tr><th></th>${L.map((q) => `<th>${esc(q)}</th>`).join("")}</tr>
    ${[...bars, ...lines].map((s) => `<tr><td style="text-align:left">${esc(s.n)}</td>${L.map((_, i) => `<td>${s.v[i] == null ? "-" : i === N - 1 ? `<b>${V(s.v[i])}</b>` : V(s.v[i])}</td>`).join("")}</tr>`).join("")}</table></div>` : "";
  return `<div class="qp"><div class="qt"><b>${esc(ch.t)} <span class="src">${esc(un)}</span></b></div>${ch.why ? `<div class="src">${esc(ch.why)}</div>` : ""}${tb}
    <svg viewBox="0 0 ${W} 166" role="img" aria-label="${esc(ch.t)}">${g}</svg><div class="src" style="padding:0 4px 4px">${leg}${ch.note ? `<br>${esc(ch.note)}` : ""}</div>
    ${ch.kid ? `<div class="kidbox" style="margin:4px;font-size:13px">🐣 ${esc(ch.kid)}</div>` : ""}</div>`;
}
// 이익 변동 요인 (from → 요인들 → to): 막대 길이 = 크기, 빨강 = 줄인 요인
function keyWf(w) {
  const mx = Math.max(w.from[1], w.to[1], ...w.steps.map((s) => Math.abs(s[1]))) || 1;
  const row = (name, v, col, sign) => `<tr><td style="text-align:left">${esc(name)}</td><td style="text-align:left"><span class="cbar"><i style="width:${Math.max(2, (Math.abs(v) / mx) * 120)}px;background:${col}"></i>${sign && v > 0 ? "+" : ""}${n(v, 0)}</span></td></tr>`;
  return `<div class="qp"><div class="qt"><b>${esc(w.t)} <span class="src">${esc(w.u || "억원")} · 대략</span></b></div><table class="compact" style="width:100%">
    ${row(w.from[0], w.from[1], "var(--muted)")}${w.steps.map(([k, v]) => row(k, v, v < 0 ? "var(--bad)" : "var(--good)", true)).join("")}${row(w.to[0], w.to[1], "var(--s1)")}</table></div>`;
}
// 📍 기준일(발표 전일 등) 대비 지금 주가와 그 뒤 가장 낮았던 종가 — 예전 같은 일(then)과 나란히
function keyTrack(t) {
  const c = t && DASH.stocks.find((x) => x.code === t.code);
  if (!c) return "";
  const ch = c.chart || {}, i = (ch.dates || []).findIndex((d) => d > t.d), after = i < 0 ? [] : ch.close.slice(i).filter((v) => v != null);
  const r = (v) => pct((v / t.p - 1) * 100, 1, true);
  return `<div class="note">📍 <b>${esc(c.name)} 주가</b>: ${esc(t.n)}(${esc(t.d.slice(5).replace("-", "/"))}) ${n(t.p, 0)}원 대비 지금 <b>${r(c.price)}</b>${after.length ? ` · 그 뒤 가장 낮은 종가 ${r(Math.min(...after))}` : ""}${t.then ? ` <span class="src">(예전 ${esc(t.then)})</span>` : ""}</div>`;
}
// ⏱ 분기 그림 기간 버튼 (사용자 11/11 코어위브 '매출·OPM·수주잔고'): tabs: true → 1년(4칸)·3년(12칸)·5년(20칸)·전체, 처음엔 전체
const KC_TABS = [["1년", 4], ["3년", 12], ["5년", 20]];
function kcTabs(ch) {
  const N = (ch.q || []).length, cut = (k) => { const s = (o) => o && { ...o, v: o.v.slice(-k) };
    return keyChart({ ...ch, q: ch.q.slice(-k), bars: (ch.bars || []).map(s), lines: (ch.lines || []).map(s), pct: s(ch.pct) }); };
  const tabs = ch.tabs ? [...KC_TABS.filter(([, k]) => k < N), ["전체", N]] : [];
  if (tabs.length < 2) return keyChart(ch);
  return xTabs(tabs.map((t) => t[0]), tabs.map(([, k]) => cut(k)));  // hidden 대신 style — .qgrid display 와 옛 style.css 캐시에도 안 겹치게
}
function keyCard(c, open) {
  const li = (x) => `<li>${esc(x)}</li>`;
  return `<details class="card" style="margin-top:8px;background:var(--surface-2)"${c.id ? ` id="kc-${esc(c.id)}"` : ""}${open ? " open" : ""}><summary><b>📌 ${esc(c.t)}</b> <span class="src">${esc(c.d || "")}</span></summary>
    <div class="qgrid" style="margin-top:6px">${(c.charts || []).map((ch) => kcTabs(ch)).join("")}${(c.wf || []).map(keyWf).join("")}</div>
    ${(c.img || []).map((x) => `<figure style="margin:6px 0"><img src="${esc(x.src)}" alt="${esc(x.alt || c.t)}" loading="lazy" style="width:100%;height:auto;border-radius:8px;background:#fff"><figcaption class="src">${esc(x.cap || "")}</figcaption></figure>`).join("")}
    ${(c.lines || []).length ? `<ul class="irl">${c.lines.map(li).join("")}</ul>` : ""}${keyTrack(c.track)}
    ${c.go ? `<div class="note"><a href="#industry" data-kc="${esc(c.go)}">👉 자세한 내용: 산업 탭 '${esc(c.go_t || "전체 카드")}' 보기 →</a></div>` : ""}
    ${(c.turn || []).length ? `<div class="kidbox" style="margin-top:6px">🔄 <b>변곡점 체크</b><ul class="irl">${c.turn.map(li).join("")}</ul></div>` : ""}
    <div class="note src">출처: ${esc(c.src || "")}${(c.u || []).map((x) => ` · <a href="${esc(x.u)}" target="_blank" rel="noopener">${esc(x.t)}</a>`).join("")}</div></details>`;
}
// 묶음 하나: 키팩터 한 줄 + 변곡점 체크 + 카드들 (code = 지금 보는 종목 → 그 종목이 주인공인 카드만 펼침, 산업 탭은 모두 펼침)
// 📜 역사 (사용자 11/18 "기술을 몰라도 역사부터 — 쉽게·짧게·닫아 두기"): keychart.yaml history {stock, industry} = {one 한 줄, rows [[시기, 무슨 일]], so 그래서 앞으로}
function histHTML(h) {
  if (!h?.rows?.length) return "";
  return `${h.one ? `<div class="kidbox">🐣 ${esc(h.one)}</div>` : ""}<table class="compact" style="width:100%;margin-top:6px"><tbody>${h.rows.map(([w, t]) => `<tr><td style="white-space:nowrap;vertical-align:top;text-align:left"><b>${esc(w)}</b></td><td style="text-align:left;white-space:normal">${esc(t)}</td></tr>`).join("")}</tbody></table>
    ${h.so ? `<div class="note">🔭 <b>그래서 앞으로</b> ${esc(h.so)}</div>` : ""}<div class="src">큰 흐름만 쉽게 줄인 글이에요 (연도·세부 내용은 조금 다를 수 있어요)</div>`;
}
const histFold = (t, h) => (histHTML(h) ? `<details class="fvt" style="margin-top:8px"><summary class="chart-title"><b>📜 ${esc(t)}</b> <span class="src">눌러서 보기</span></summary>${histHTML(h)}</details>` : "");
// 종목 상세 '📜 역사' 묶음: 그 회사 역사(펼침) + 그 업종 역사(닫힘) — 우선주는 보통주 글
function histBlock(code, K) {
  const H = K.history || {}, c = DASH.stocks.find((x) => x.code === code), ind = c?.industry || "", own = H.stock?.[code] || H.stock?.[PREF_COMMON[code]];
  const inds = Object.entries(H.industry || {}).filter(([k]) => ind.includes(k) || (K.industry?.[k]?.codes || []).includes(code));
  return (own ? `<div class="card" style="margin-top:8px">${histHTML(own)}</div>` : "") + (inds.length ? `<div class="card" style="margin-top:8px">${inds.map(([k, h]) => histFold(`${k === "AI 자금줄" ? "AI 투자 붐" : k + " 업종"} 역사`, h)).join("")}</div>` : "");
}
function keyGroup(name, g, code, st = { n: 0 }) {  // st = 상세에서 이미 펼친 카드 수 — 맨 위 하나만 펼침 (사용자 11/15 긴 글 줄이기, 나머지는 제목 줄만)
  const lh = leadHTML(name), lead = lh && !code ? `<div id="kc-lead-${esc(name)}">${lh}</div>` : lh;  // 산업 탭에서만 바로가기 자리 (📡 신호 탭 → kc-lead-기판)
  return `<div class="card" style="margin-top:8px"><b>🔑 ${esc(name)} 키팩터</b> ${esc(g.key || "")}${code ? "" : histFold(`${name === "AI 자금줄" ? "AI 투자 붐" : name} 역사`, KEYC?.history?.industry?.[name])}${lead}
    ${(g.turn || []).length ? `<div class="kidbox" style="margin-top:6px">🔄 <b>업종 변곡점 체크</b><ul class="irl">${g.turn.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""}${evHTML(g.ev)}${vcHTML(g.vc)}
    ${(g.cards || []).filter((c) => (code || !c.stock_only) && !(code && c.top)).map((c) => keyCard(c, !code || ([].concat(c.code).includes(code) && !st.n++))).join("")}</div>`;
}
// 📅 업종 이벤트 일정표 (keychart.yaml 묶음의 ev: {t 제목, src, note, rows [{d 정렬 날짜, w 보이는 날짜, e 이벤트, p 확인 포인트, k 1 = 특히 중요}]}) — 사용자 11/5 2차전지 일정
function evHTML(ev) {
  if (!ev?.rows?.length) return "";
  const today = new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 10), nx = ev.rows.find((x) => x.d >= today);
  const tr = (x) => {
    const past = x.d < today, dd = Math.round((new Date(x.d) - new Date(today)) / 864e5), exact = /^\d+\/\d+$/.test(x.w);
    return `<tr style="${past ? "opacity:.45;" : ""}${x.k ? "background:var(--warn-bg);" : ""}${x === nx ? "outline:2px solid var(--s1);" : ""}"><td style="white-space:nowrap">${esc(x.w)}${past ? `<br><span class="src">지남</span>` : exact ? `<br><b class="src">${dd ? `D-${dd}` : "오늘"}</b>` : ""}</td>`
      + `<td style="text-align:left;white-space:normal">${x.k ? "⭐ " : ""}${esc(x.e)}</td><td style="text-align:left;white-space:normal" class="src">${esc(x.p || "")}</td></tr>`;
  };
  return `<details class="fvt" open style="margin-top:8px"><summary class="chart-title"><b>📅 ${esc(ev.t || "주요 일정")}</b> <span class="src">⭐ = 특히 중요 · 파란 테두리 = 다음 일정 · 지난 일정은 흐리게</span></summary>
    <div class="tbl-wrap"><table class="compact" style="width:100%"><thead><tr><th>일정</th><th style="text-align:left">이벤트</th><th style="text-align:left">확인 포인트</th></tr></thead><tbody>${ev.rows.map(tr).join("")}</tbody></table></div>
    ${ev.note ? `<div class="kidbox" style="margin-top:6px">${esc(ev.note)}</div>` : ""}${ev.src ? `<div class="note src">출처: ${esc(ev.src)}</div>` : ""}</details>`;
}
// 🏛 정책 탭 (사용자 11/5: "맨 끝에 정책 탭 — 선거·정책 이런 걸 메모해 나가기") ← keychart.yaml policy: {ev 일정표, notes [카드 + top 핵심 줄], 최신이 위}
async function renderPolicy() {
  const P = (await keyLoad()).policy || {};
  $("#policyBody").innerHTML = (P.notes || []).map((c) => `${(c.top || []).length ? `<div class="kidbox" style="margin-top:12px">📌 <b>${esc(c.t)}</b> <span class="src">${esc(c.d || "")}</span><ul class="irl">${c.top.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""}${keyCard(c, true)}`).join("")
    + evHTML(P.ev) || `<div class="empty">config/keychart.yaml 의 policy 에 메모를 넣으면 여기에 보여요.</div>`;
}
// 🔗 밸류체인 표 (keychart.yaml 묶음의 vc: [{t, why, kid, rows [[단계, 회사들]]}]) — 우리 종목 이름은 굵게
function vcHTML(vc) {
  if (!vc?.length) return "";
  const ours = [...new Set((DASH?.stocks || []).map((c) => c.name))].sort((a, b) => b.length - a.length);
  const bold = (t) => ours.reduce((s, nm) => s.split(esc(nm)).join(`<b>${esc(nm)}</b>`), esc(t));
  return vc.map((v) => `<details class="fvt"${v.fold ? "" : " open"} style="margin-top:8px"><summary class="chart-title"><b>🔗 ${esc(v.t)}</b> <span class="src">굵은 글씨 = 이 사이트에서 보는 종목</span></summary>
    <div class="tbl-wrap"><table class="compact" style="width:100%"><tbody>${v.rows.map(([s, x]) => `<tr><td style="text-align:left"><b style="display:inline-block;max-width:9em">${esc(s)}</b></td><td style="text-align:left;white-space:normal">${bold(x)}</td></tr>`).join("")}</tbody></table></div>
    ${v.kid ? `<div class="kidbox" style="margin-top:6px">🐣 ${esc(v.kid)}</div>` : ""}${v.why ? `<div class="note src">${esc(v.why)}</div>` : ""}</details>`).join("");
}
// ⏱ AI 서버 부품 리드타임 (사용자 11/17: "리드타임 트래킹, 산업별로 · 특히 MLCC·ABF·DRAM·NAND · 완만해지면 위험 신호") ← keychart.yaml leadtime {items, weeks, fe}
//   반도체 묶음 = DRAM·NAND·GPU·CPU·HDD, 기판 묶음 = MLCC·ABF (+ 퓨처일렉트로닉스 MLCC 회사별 달 평균) · ⚠ = 상태가 한 단계라도 풀리거나 리드타임이 짧아짐
const LT_RK = { "Very Tight": 4, Tight: 3, Tightening: 2, Balanced: 1, Easing: 0 }, LT_KO = { "Very Tight": "아주 부족", Tight: "부족", Tightening: "부족해지는 중", Balanced: "균형", Easing: "풀리는 중" };
const ltMid = (s) => { const m = String(s ?? "").match(/(\d+)(?:\s*[-–]\s*(\d+))?/); return m ? (m[2] ? (+m[1] + +m[2]) / 2 : +m[1]) : null; };  // '24-30' → 27 · '52+' → 52
function leadHTML(name, brief = false) {  // brief = 📡 신호 탭용 (사용자 11/18 "트렌드포스 소식이 나오면 신호 탭에 딱"): 모든 부품을 바뀐 것부터, 그림 없이 + 트렌드포스 새 소식 7일
  const L = KEYC?.leadtime, W = [...(L?.weeks || [])].sort((a, b) => (a.d < b.d ? -1 : 1)), its = Object.entries(L?.items || {}).filter(([, x]) => brief || x.g === name);
  if (!W.length || !its.length) return "";
  const cur = W.at(-1), prev = W.at(-2), md = (d) => d.slice(5).replace("-", "/"), warn = [], up = [];
  const rs = its.map(([k, it]) => {
    const [s, lt] = cur.v[k] || [], [ps, plt] = prev?.v[k] || [], dl = plt != null ? ltMid(lt) - ltMid(plt) : null, dr = ps ? LT_RK[s] - LT_RK[ps] : 0, x = ltMid(lt) / ltMid(it.bal);
    const sig = dr < 0 || dl < 0 ? "⚠ 풀리기 시작" : dr > 0 || dl > 0 ? "🔺 더 부족" : "↔ 그대로";
    if (sig.startsWith("⚠")) warn.push(`${it.n}: ${ps !== s ? `${ps} → ${s}` : ""}${dl < 0 ? ` 리드타임 ${n(-dl, 0)}주 짧아짐` : ""}`);
    if (sig.startsWith("🔺")) up.push(`${esc(it.n.split(" (")[0])}${ps && ps !== s ? ` ${LT_KO[ps]} → ${LT_KO[s]}` : ""}${dl > 0 ? ` (${esc(plt)} → ${esc(lt)}주)` : ""}`);
    const col = LT_RK[s] >= 4 ? "var(--bad)" : LT_RK[s] === 3 ? "#e8564f" : LT_RK[s] === 2 ? "#e8902f" : "var(--good)";
    // 줄을 누르면 주마다 추세 (사용자 11/28 "누르면 추세 · 리드타임이 꺾이는 때를 봐야 · 나오는 기간마다 느는지"): 표가 나온 주마다 막대 + 그 전 표보다 몇 주
    const H = W.filter((w) => w.v[k]).map((w) => [w.d, ltMid(w.v[k][1]), w.v[k][1], w.v[k][0]]), mxw = Math.max(...H.map((h) => h[1] || 0), 1);
    const hist = `<tr hidden><td colspan="5" style="text-align:left;background:var(--card-2, transparent)"><div class="src">${esc(it.n)} 리드타임 — 표가 나온 주마다 (막대가 길수록 물건이 모자람 · 막대가 짧아지기 시작하면 ⚠ 꺾임)</div>
      ${H.map((h, i) => { const d0 = i ? h[1] - H[i - 1][1] : null; return `<div style="display:flex;align-items:center;gap:6px;margin-top:3px"><span class="src" style="width:3.2em">${esc(md(h[0]))}</span><span style="display:inline-block;height:12px;width:${Math.round((h[1] / mxw) * 55)}%;background:${d0 < 0 ? "var(--good)" : "var(--bad)"};border-radius:2px"></span><b>${esc(h[2])}주</b>
        <span class="src">${esc(LT_KO[h[3]] || h[3] || "")}${d0 == null ? "" : d0 > 0 ? ` · <b style="color:var(--bad-ink)">+${n(d0, 0)}주 더 길어짐</b>` : d0 < 0 ? ` · <b style="color:var(--good-ink)">⚠ ${n(-d0, 0)}주 짧아짐 (꺾임)</b>` : " · 그대로"}</span></div>`; }).join("")}
      <div class="src" style="margin-top:4px">${H.length > 1 ? `처음(${esc(md(H[0][0]))}) ${esc(H[0][2])}주 → 지금 ${esc(H.at(-1)[2])}주 · ` : ""}표가 ${H.length}번 쌓였어요 — 새 표를 받을 때마다 한 줄씩 늘어요</div></td></tr>`;
    const tint = sig.startsWith("🔺") ? "background:rgba(214,59,59,.12);box-shadow:inset 4px 0 var(--bad-ink);" : sig.startsWith("⚠") ? "background:rgba(47,111,219,.14);box-shadow:inset 4px 0 #2a5fb0;" : "";  // 사용자 12/5 "리드타임 길어지면 음영·강조, 짧아져도 꼭 강조"
    return [sig.startsWith("↔") ? 1 : 0, `<tr style="cursor:pointer;${tint}" onclick="this.nextElementSibling.hidden=!this.nextElementSibling.hidden"><td style="text-align:left"><span class="src">▸</span> <b>${esc(it.n)}</b><br><span class="src">${esc(it.who || "")}</span></td><td><span class="pill" style="background:${col};color:#fff">${esc(LT_KO[s] || s || "-")}</span></td>
      <td><b>${esc(lt || "-")}주</b>${dl ? `<br><span style="color:var(${dl > 0 ? "--bad-ink" : "--good-ink"})">${dl > 0 ? "+" : ""}${n(dl, 0)}주</span>` : ""}</td><td>${esc(it.bal)}주<br><span class="src">${x ? `${n(x, 1)}배` : ""}</span></td><td style="white-space:nowrap">${sig.startsWith("↔") ? sig : `<b class="${sig.startsWith("🔺") ? "kup" : "kdn"}">${sig}</b>`}</td></tr>${hist}`];
  });
  const rows = (brief ? rs.sort((a, b) => a[0] - b[0]) : rs).map((r) => r[1]).join("");  // 신호 탭은 바뀐 부품이 위
  const table = `<div class="tbl-wrap"><table class="compact" style="width:100%"><thead><tr><th style="text-align:left">부품</th><th>지금 상태</th><th>리드타임</th><th>정상 때<br><span class="src">지금은 몇 배</span></th><th>지난주보다</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  if (brief) {
    const fresh = (d) => (Date.parse(kstToday()) - Date.parse(d)) / 864e5 <= 7, news = (L.news || []).filter((x) => fresh(x.d)).sort((a, b) => (a.d < b.d ? 1 : -1));
    return `<h3>⏱ 부품 리드타임 · 트렌드포스 새 소식 <span class="src">${esc(md(cur.d))} 표${fresh(cur.d) ? " · 🆕 최근 7일" : ""} · 매주</span></h3><div class="card" style="margin-bottom:14px">
      <div class="kidbox" style="margin-top:0">🐣 리드타임 = 주문하고 물건을 받기까지 걸리는 주 수예요 (길수록 물건이 모자람). ${up.length ? `이번 주 <b>더 부족해진</b> 부품: ${up.join(" · ")}` : "이번 주 더 부족해진 부품은 없어요"} · ${warn.length ? `⚠ <b>풀리기 시작</b>: ${warn.map(esc).join(" · ")}` : "풀리기 시작한 부품은 없어요"}. 리드타임이 <b>짧아지기 시작하면(꺾이면)</b> 물건이 풀린다는 뜻이라 조심 신호예요 — 그때 ⚠로 알려요. <b>부품 줄을 누르면 주마다 추세</b>가 열려요.</div>
      ${table}
      ${news.length ? `<div class="chart-title" style="margin-top:8px"><b>📰 트렌드포스 새 소식 (최근 7일)</b> <span class="src">우리 업종 글만 한 줄씩 · 최신이 위</span></div><ul class="irl">${news.map((x) => `<li><span class="src">${esc(md(x.d))}</span> <b>${esc(x.k)}</b> — ${esc(x.t)}${x.u ? ` <a href="${esc(x.u)}" target="_blank" rel="noopener">원문</a>` : ""}</li>`).join("")}</ul>` : ""}
      <div class="note src">${esc(L.src || "")} · 주마다 선 그림·MLCC 회사별 표: <a href="#industry" data-kc="lead-기판">🧱 기판 칸</a> · <a href="#industry" data-kc="lead-반도체">💾 반도체 칸</a> (삼성전기 같은 종목 상세의 🔑 키팩터 묶음에도 같은 표) · 상태가 한 단계라도 풀리면 ⚠ · 매수·매도 추천 아님</div></div>`;
  }
  const ch = W.length >= 2 ? kpiChart({ t: "리드타임 (주) — 매주", u: "주", s: its.map(([k, it]) => ({ n: it.n.split(" ")[0], v: Object.fromEntries(W.filter((w) => w.v[k]).map((w) => [w.d.slice(2).replace(/-/g, "."), ltMid(w.v[k][1])])) })) }) : "";  // '26.11.16' — 해가 바뀌어도 순서 맞게
  // 퓨처일렉트로닉스 MLCC 회사·제품별 표 → 한 줄 숫자: 평균 리드타임 · 길어진/짧아진 제품 수 · 가격 올린 제품 수
  let fe = "";
  const F = L.fe;
  if (name === "기판" && F?.rows?.length) {
    const M = F.m, P = (c) => String(c).split(/\s+/), avg = (i) => F.rows.reduce((a, r) => a + ltMid(P(r[2 + i])[0]), 0) / F.rows.length, la = M.length - 1;
    const up = F.rows.filter((r) => ltMid(P(r[2 + la])[0]) > ltMid(P(r[1 + la])[0])), dn = F.rows.filter((r) => ltMid(P(r[2 + la])[0]) < ltMid(P(r[1 + la])[0]));
    const pr = (i) => F.rows.filter((r) => P(r[2 + i])[2] === "↗").length, sem = F.rows.filter((r) => r[0] === "삼성전기");
    const by = (rs) => [...new Set(rs.map((r) => r[0]))].map((m) => `${m} ${rs.filter((r) => r[0] === m).length}`).join(" · ");
    if (avg(la) < avg(la - 1) || dn.length > up.length) warn.push(`MLCC 회사별 평균 리드타임 ${n(avg(la - 1), 1)} → ${n(avg(la), 1)}주 (짧아진 제품 ${dn.length}개)`);
    const c2 = kpiChart({ t: `MLCC 리드타임 — 회사 ${new Set(F.rows.map((r) => r[0])).size}곳 · 제품 ${F.rows.length}개 평균 vs 삼성전기`, u: "주", s: [{ n: "평균", v: Object.fromEntries(M.map((m, i) => [m, +avg(i).toFixed(1)])) }, ...(sem.length ? [{ n: "삼성전기", v: Object.fromEntries(M.map((m, i) => [m, ltMid(P(sem[0][2 + i])[0])])) }] : [])] });
    fe = `<div class="qgrid">${c2}</div><div class="note">📦 ${esc(M[la])}: 리드타임 길어진 제품 <b>${up.length}개</b> · 짧아진 제품 <b>${dn.length}개</b> · 가격 올림(↗) <b>${pr(la)}/${F.rows.length}</b> (${esc(M[la - 1])} ${pr(la - 1)}개)${up.length ? `<br><span class="src">길어진 곳: ${esc(by(up))}</span>` : ""}</div>
      <div class="note src">'52+'·'30+' 는 52·30주로, 범위는 가운데 값으로 계산 · ${esc(F.src || "")}</div>`;
  }
  // more = 덧붙이는 그림 (사용자 11/20 삼성전기 리포트: TTI 종류별 리드타임·MLCC 보유재고) · ease down/up = 마지막 값이 줄면/늘면 ⚠
  const more = L.more?.[name] || [];
  more.forEach((c) => c.ease && (c.lines || []).forEach((s) => { const v = s.v.filter((x) => x != null), d = v.at(-1) - v.at(-2);
    if (c.ease === "down" ? d < 0 : d > 0) warn.push(`${c.t.split(" — ")[0]} ${s.n}: ${v.at(-2)} → ${v.at(-1)}${c.u || ""}`); }));
  if (more.length) fe += `<div class="qgrid">${more.map(keyChart).join("")}</div>`;
  return `<details class="fvt" open style="margin-top:8px"><summary class="chart-title"><b>⏱ 부품 리드타임 — 주문하고 받기까지 몇 주?</b> <span class="src">${esc(md(cur.d))} · 매주</span></summary>
    ${warn.length ? `<div class="warnbox" style="margin-top:6px">⚠ <b>완화 신호</b> — ${warn.map(esc).join(" · ")}<br><span class="src">부족이 풀리기 시작하면 값 오름도 멈출 수 있어요 — 2주 넘게 이어지는지 보기</span></div>` : `<div class="note">✅ 완화 신호 없음 — 이번 주 풀린 부품이 없어요</div>`}
    ${table}${(L.memo?.[name] || []).length ? `<ul class="irl" style="margin-top:6px">${L.memo[name].map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
    ${ch ? `<div class="qgrid">${ch}</div>` : ""}${fe}
    <div class="kidbox" style="margin-top:6px">🐣 리드타임 = 주문하고 물건을 받기까지 걸리는 시간이에요. 길어질수록 물건이 모자라 값이 오르는 쪽 → 만드는 회사엔 좋은 흐름이에요. 거꾸로 '아주 부족 → 부족'처럼 한 단계 풀리거나 리드타임이 짧아지기 시작하면, 값 오름이 꺾이는 첫 신호일 수 있어 ⚠ 로 알려 드려요.</div>
    <div class="note src">출처: ${esc(L.src || "")} · 상태 = 트렌드포스 5단계 (아주 부족 → 부족 → 부족해지는 중 → 균형 → 풀리는 중)</div></details>`;
}
/* ---------- 📈 업종별 매출·영업이익 컨센서스 추이 (data/cons_ind.json ← collector/cons_trend.py) — 사용자 11/5: 증권사 '셀 업체 컨센서스' 그림처럼 모든 업종, 종목 상세에선 닫아 둠 ---------- */
let CONS = null;
async function consGet() { if (!CONS) { try { CONS = await (await fetch("data/cons_ind.json?t=" + Date.now(), { cache: "no-store" })).json(); } catch (_) { CONS = {}; } } return CONS; }
const consJo = (v) => (Math.abs(v) >= 1e4 ? `${n(v / 1e4, 1)}조` : `${n(v, 0)}억`);
function consRef(s, mo) {  // mo 달(×30일) 전이거나 그보다 앞선 마지막 점 — 지난 1년은 달마다 점이라 그달 말 값
  const L = s.at(-1)?.[0];
  if (!L) return null;
  const cut = new Date(+new Date(L) - mo * 30 * 864e5).toISOString().slice(0, 10);
  return [...s].reverse().find((x) => x[0] <= cut) || null;
}
function consChg(s, mo) {
  const r = consRef(s, mo), v = s.at(-1)?.[1];
  return r && v != null ? { p: r[1] > 0 && v > 0 ? (v / r[1] - 1) * 100 : null, d: v - r[1] } : null;
}
const consCell = (c) => (c ? `<b class="${kcol(c.d)}">${c.p != null ? sg(c.p, 1) : (c.d > 0 ? "+" : "") + consJo(c.d)}</b>` : "-");
function consHTML(g, open) {
  const ys = CONS.years, nm = { rev: "매출", op: "영업이익" };
  const chart = (it) => {
    const L = [...new Set(ys.flatMap((y) => g[it][y].map((x) => x[0])))].sort(), at = (y) => { const m = Object.fromEntries(g[it][y]); return L.map((d) => m[d] ?? null); };
    return lineChart({ t: `${nm[it]} 컨센서스`, labels: L, s: [{ n: `${ys[0]}년`, v: at(ys[0]), col: "var(--s1)" }, { n: `${ys[1]}년`, v: at(ys[1]), col: "var(--muted)", right: true, lab: "below" }],
      fl: consJo, fr: consJo, tick: (i) => (/-(01|04|07|10)-/.test(L[i]) && (!i || L[i].slice(0, 7) !== L[i - 1].slice(0, 7)) ? `${L[i].slice(2, 4)}.${L[i].slice(5, 7)}` : "") });
  };
  const rows = ["rev", "op"].flatMap((it) => ys.map((y) => { const s = g[it][y]; return s.length ? `<tr><td style="text-align:left">${nm[it]} ${y}E</td><td><b>${consJo(s.at(-1)[1])}</b></td><td>${consCell(consChg(s, 1))}</td><td>${consCell(consChg(s, 3))}</td></tr>` : ""; })).join("");
  const r1 = consChg(g.op[ys[0]], 1) || {}, o3 = consChg(g.op[ys[1]], 3), o3a = consChg(g.op[ys[0]], 3), word = (c) => (c?.d > 0 ? "올라갔어요" : c?.d < 0 ? "내려갔어요" : "그대로예요");
  const kid = o3 ? `🐣 증권사들이 보는 ${esc(g.k)} 회사들의 내년(${ys[1]}년) 영업이익이 3달 전보다 ${o3.p != null ? n(Math.abs(o3.p), 1) + "% " : ""}${word(o3)}${o3a ? ` · 올해(${ys[0]}년)는 ${o3a.p != null ? n(Math.abs(o3a.p), 1) + "% " : ""}${word(o3a)}` : ""}. 숫자가 꾸준히 올라가면 '실적 기대가 높아지는 업종', 꺾여 내려가면 '기대가 낮아지는 업종'이에요.` : "";
  const ref = (b) => { const r = consRef(g.op[ys[0]], b); return r ? `${+r[0].slice(5, 7)}/${+r[0].slice(8, 10)} 대비` : ""; };
  const memo = Object.keys(g.mem || {}).length ? ` · 일부 칸은 자료가 짧은 종목을 뺀 합계` : "";
  return `<details class="card" style="margin-top:8px"${open ? " open" : ""}><summary class="chart-title"><b>📈 ${esc(g.k)} 매출·영업이익 컨센서스</b> <span class="src">${g.names.map(esc).join(" · ")} 합계 · 영업이익 ${ys[1]}E ${ref(3)} ${consCell(o3)}</span></summary>
    <div class="tbl-wrap"><table class="compact" style="width:100%;margin-top:6px"><thead><tr><th style="text-align:left">합계</th><th>지금</th><th>${ref(1)}</th><th>${ref(3)}</th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="grid g2">${chart("rev")}${chart("op")}</div>
    ${kid ? `<div class="kidbox" style="margin-top:6px">${kid}</div>` : ""}
    <div class="note src">${esc(CONS.src || "")} · ${esc(g[`op`][ys[0]].at(-1)?.[0] || "")} 기준 · 지난 1년은 달마다, 11/5 부터는 매일 점이 쌓여요${memo} · 영업이익이 적자→흑자로 바뀌면 % 대신 금액 차이 · 매수·매도 추천 아님</div></details>`;
}
function consIndHTML() {  // 산업 탭 맨 위: 모든 업종 한눈에 (내년 영업이익 예상이 3달 전보다 많이 오른 순)
  const G = CONS?.groups || [];
  if (!G.length) return "";
  const y = CONS.years[1], k3 = (g) => consChg(g.op[y], 3);
  const S = [...G].sort((a, b) => (k3(b)?.p ?? -1e9) - (k3(a)?.p ?? -1e9));
  return `<div class="note src">한국 보유·관심·공동 종목을 업종끼리 더한 증권사 컨센서스(와이즈리포트) · 업종을 누르면 아래에서 그림이 열려요 · 업종 칸이 따로 있는 곳(2차전지·반도체·방산 …)은 그 칸에도 있어요</div>
    <div class="tbl-wrap"><table class="compact" style="width:100%"><thead><tr><th style="text-align:left">업종</th><th>${CONS.years[0]}E 영업이익<br><span class="src">3달 전 대비</span></th><th>${y}E 영업이익<br><span class="src">3달 전 대비</span></th><th>${y}E 매출<br><span class="src">3달 전 대비</span></th></tr></thead><tbody>
    ${S.map((g) => `<tr><td style="text-align:left;white-space:normal"><a href="#industry" data-cons="${esc(g.k)}">${esc(g.k)}</a> <span class="src">${g.names.length}곳</span></td><td>${consCell(consChg(g.op[CONS.years[0]], 3))}</td><td>${consCell(k3(g))}</td><td>${consCell(consChg(g.rev[y], 3))}</td></tr>`).join("")}</tbody></table></div>
    <div id="consAll">${S.map((g) => `<div data-consk="${esc(g.k)}">${consHTML(g, false)}</div>`).join("")}</div>`;
}
document.addEventListener("click", (e) => {  // 한눈에 표의 업종 이름 → 그 업종 그림 열고 스크롤
  const a = e.target.closest("[data-cons]"); if (!a) return;
  e.preventDefault();
  const d = document.querySelector(`#consAll [data-consk="${CSS.escape(a.dataset.cons)}"] details`);
  if (d) { openUp(d); d.scrollIntoView({ behavior: "smooth", block: "start" }); }
});
const consFor = (code) => (CONS?.groups || []).find((g) => g.codes.includes(code));
const consSec = (ks) => [...new Set(ks.flatMap((k) => (CONS?.groups || []).filter((g) => g.k.includes(k))))].map((g) => consHTML(g, true)).join("");  // ks 순서대로 (2차전지 → ESS)
/* ---------- 🪨 중국 탄산리튬 가격 (data/lithium.json ← collector/lithium.py, 평일 하루 두 번) — 사용자 11/5: 매일 트래킹, 삼성SDI·LG엔솔 상세에서 바로 ---------- */
let LI = null;
const LI_CODES = ["006400", "373220", "096770"];  // 셀 회사: 삼성SDI · LG에너지솔루션 · SK이노베이션(SK온)
async function liGet() { if (!LI) { try { LI = await (await fetch("data/lithium.json?t=" + Date.now(), { cache: "no-store" })).json(); } catch (_) { LI = {}; } } return LI; }
function liStat(L) {
  const d = L?.d || [];
  if (d.length < 30) return null;
  const last = d.at(-1), t0 = +new Date(last[0]);
  const at = (days) => { for (let i = d.length - 1; i >= 0; i--) if (+new Date(d[i][0]) <= t0 - days * 864e5) return d[i][1]; return null; };
  const ch = (v) => (v ? (last[1] / v - 1) * 100 : null), y1 = String(+last[0].slice(0, 4) - 1) + last[0].slice(4);
  const hi = d.filter((x) => x[0] >= y1).reduce((a, b) => (b[1] > a[1] ? b : a)), m1 = ch(at(28));
  return { last, a1: at(365), d1: ch(d.at(-2)[1]), w1: ch(at(7)), m1, m3: ch(at(91)), y1: ch(at(365)), ytd: ch([...d].reverse().find((x) => x[0] < last[0].slice(0, 4))?.[1]), hi, dd: ch(hi[1]),
    tr: m1 == null ? null : m1 <= -5 ? ["🔻", "내리는 중", "--bad"] : m1 >= 5 ? ["🔺", "오르는 중", "--good"] : ["↔", "멈춤 (4주 ±5% 안)", "--muted"] };
}
const liW = (v) => `${n(v / 1e4, 1)}만 위안`;
const liPill = (s) => `<span class="pill ${s.tr[0] === "🔻" ? "red" : s.tr[0] === "🔺" ? "green" : "yellow"}">🪨 탄산리튬 ${liW(s.last[1])}/톤 · 4주 ${sg(s.m1, 1)} · 1년 고점 ${sg(s.dd, 0)}</span>`;
function liHTML(code) {
  const s = liStat(LI);
  if (!s) return "";
  const wk = {};  // 주마다 마지막 날 (2025년부터 — 증권사 그림과 같은 기간)
  LI.d.filter((x) => x[0] >= "2025-01-01").forEach(([dt, v]) => { const t = new Date(dt), k = new Date(t - ((t.getDay() + 1) % 7) * 864e5).toISOString().slice(0, 10); wk[k] = [dt, v]; });
  const W = Object.values(wk), cell = (t, v) => `<div class="k">${t}</div><div class="v"><b class="${kcol(v)}">${sg(v, 1)}</b></div>`;
  const me = code ? `<div class="note">🔗 ${esc(DASH?.stocks?.find((c) => c.code === code)?.name || "")}는 배터리 <b>셀</b> 회사예요 → 리튬이 싸지면 재료값이 줄어드는 쪽. 다만 판매가격도 금속값에 몇 달 늦게 따라 내려가서, 값이 빨리 내리면 비싸게 사 둔 재료 때문에 잠깐 이익률이 깎이기도 해요(역래깅).</div>` : "";
  return `<div class="card" style="margin-top:8px" data-jump="lithium" data-jname="🪨 탄산리튬"><div class="chart-title"><b>🪨 중국 탄산리튬 가격 (매일)</b> <span class="src">${esc(s.last[0])} 종가 · <b style="color:var(${s.tr[2]})">${s.tr[0]} ${s.tr[1]}</b></span></div>
    <div style="font-size:20px;margin:4px 0"><b>${liW(s.last[1])}</b> <span class="src">/톤</span> <span class="${kcol(s.d1)}">${sg(s.d1, 1)}</span> <span class="src">하루</span></div>
    <div class="kv" style="grid-template-columns:repeat(4,auto);gap:2px 10px">${cell("1주", s.w1)}${cell("4주", s.m1)}${cell("3개월", s.m3)}${cell("1년", s.y1)}${cell("올해", s.ytd)}${cell(`1년 고점 ${esc(s.hi[0].slice(2, 7).replace("-", "."))} ${liW(s.hi[1])} 대비`, s.dd)}</div>
    ${lineChart({ t: "탄산리튬 선물 (주마다 마지막 날 종가, 만 위안/톤)", labels: W.map((x) => x[0]), s: [{ n: "탄산리튬", v: W.map((x) => x[1] / 1e4), col: "var(--s1)" }], fl: (v) => n(v, 1),
      tick: (i) => (i && W[i][0].slice(5, 7) !== W[i - 1][0].slice(5, 7) && /-(01|07)-/.test(W[i][0]) ? `${W[i][0].slice(2, 4)}.${W[i][0].slice(5, 7)}` : "") })}
    <div class="kidbox" style="margin-top:6px">🐣 리튬은 배터리에 꼭 들어가는 재료예요. 1년 전엔 1톤에 ${liW(s.a1 || 0)}쯤 하던 게 ${esc(s.hi[0].slice(2, 4))}년 ${+s.hi[0].slice(5, 7)}월 ${liW(s.hi[1])}까지 올랐다가 지금 ${liW(s.last[1])}로 내려왔어요. 배터리를 <b>만드는</b> 회사(셀)엔 재료값이 싸지는 일이지만, 재료를 <b>파는</b> 회사(양극재 등 소재)엔 파는 값이 내려가는 일이에요.</div>
    <ul class="irl" style="margin-top:6px">
      <li>📉 왜 내리나 (신한투자증권): 중국 안 재고가 늘고 · 광산 공급이 늘고 · 전기차 수요가 약해서</li>
      <li>🔋 셀 회사 (LG에너지솔루션·삼성SDI·SK온) = 원재료 비용이 줄어드는 쪽</li>
      <li>🧪 소재 회사 (에코프로비엠·포스코퓨처엠·엘앤에프) = 판매가격 하락 + 재고평가손실 (비싸게 산 재고 값이 깎임)</li>
      <li>🔄 볼 것: 소재 회사는 수주가 느는 것보다, <b>리튬값이 멈추고(↔) 공장 가동률이 돌아와</b> 실제 이익이 나아지는지가 중요</li></ul>${me}
    <div class="note src">출처: ${esc(LI.src || "")} · ${esc(LI.updated_at || "")} 받음 · 4주 −5% 아래 = 🔻 · +5% 위 = 🔺 · 그 사이 = ↔ · 증권사 그림(KOMIS 현물, 달러/kg)과 단위·기준이 달라 숫자가 조금 달라요 · 원화는 오늘 환율로 바꾼 대략</div></div>`;
}
/* ---------- 💾 D램 가격 (data/dram.json ← collector/dram.py, 트렌드포스 공개 화면 평일 하루 두 번 · 받은 날은 쌓아 둠) — 사용자 11/6: 크로스체크·트래킹, "이번에 꺾였어" ---------- */
let DR = null;
const DR_CODES = ["005930", "005935", "000660", "MU"], DR_MAIN = "DDR5 16Gb (2Gx8) 4800/5600";
async function drGet() { if (!DR) { try { DR = await (await fetch("data/dram.json?t=" + Date.now(), { cache: "no-store" })).json(); } catch (_) { DR = {}; } } return DR; }
function drStat(D, name = DR_MAIN) {
  const h = D?.hist?.[name] || [], row = D?.secs?.dram_spot?.rows?.find((r) => r.n === name);
  if (!h.length || !row) return null;
  const hi = h.reduce((a, b) => (b[1] >= a[1] ? b : a)), last = h.at(-1), dd = (last[1] / hi[1] - 1) * 100;
  let down = 0; for (let i = h.length - 1; i > 0 && h[i][1] < h[i - 1][1]; i--) down++;  // 기록된 날끼리 연속 하락
  const tr = row.chg < 0 && dd <= -1 ? ["🔻", `꺾임 — 고점 대비 ${sg(dd, 1)}`, "--bad"] : row.chg > 0 && last[1] >= hi[1] ? ["🔺", "최고가", "--good"] : ["↔", "멈춤", "--muted"];
  return { h, row, hi, last, dd, down, tr };
}
const drFix = () => {  // DDR5 고정거래가 = keychart.yaml 'ddr5-price' 카드 (산업부 월별)
  const c = (KEYC?.industry?.반도체?.cards || []).find((x) => x.id === "ddr5-price")?.charts?.[0], l = c?.lines?.find((x) => x.n === "고정거래가");
  return l ? [l.v.at(-1), c.q.at(-1)] : null;
};
// 🧩 모듈 현물 (매주, 사용자 11/30 "DDR5 모듈 현물이 더 떨어진다 — 크로스체크하고 신호 탭에 트래킹") ← dram.json mhist (공개 화면은 한 주 늦은 날짜로 뜸)
const DR_MOD = [["DDR5 RDIMM 32GB 4800/5600", "서버용 DDR5 32GB 모듈 (RDIMM)", "#2f6db5"], ["DDR5 UDIMM 16GB 4800/5600", "PC용 DDR5 16GB 모듈 (UDIMM)", "#d0652a"]];
function drMod(D) {
  return DR_MOD.map(([nm, lb, col]) => {
    const h = D?.mhist?.[nm] || [], row = D?.secs?.module_spot?.rows?.find((r) => r.n === nm);
    if (h.length < 2 || !row) return null;
    const hi = h.reduce((a, b) => (b[1] >= a[1] ? b : a)), last = h.at(-1);
    let down = 0; for (let i = h.length - 1; i > 0 && h[i][1] < h[i - 1][1]; i--) down++;  // 연속으로 내린 주
    return { nm, lb, col, h, row, hi, last, down, dd: (last[1] / hi[1] - 1) * 100 };
  }).filter(Boolean);
}
function drHTML(code) {
  const s = drStat(DR);
  if (!s) return "";
  const M = drMod(DR), R5 = M.find((m) => m.nm.startsWith("DDR5 RDIMM"));
  const sec = DR.secs, ds = sec.dram_spot, d4 = ds.rows.find((r) => r.n.startsWith("DDR4 16Gb (2Gx8) 3200")), c4 = sec.dram_contract?.rows?.find((r) => r.n === "DDR4 16Gb 2Gx8"), fx = drFix();
  const usd = (v) => "$" + n(v, v >= 100 ? 0 : 2), md = (dt) => `${+dt.slice(5, 7)}/${+dt.slice(8, 10)}`;
  const dates = s.h.map((x) => x[0]), ser = [{ n: "DDR5 16Gb", v: s.h.map((x) => x[1]), col: "var(--s1)" }];  // DDR5 하나만 — 여러 개를 한 눈금에 그리면 -2% 꺾임이 평평하게 보임 (DDR4 는 아래 표)
  const tbl = Object.values(sec).map((x) => `<tr><td colspan="4" style="text-align:left;background:var(--surface-2)"><b>${esc(x.t)}</b> <span class="src">${esc(x.date.slice(0, 10))}</span></td></tr>`
    + x.rows.map((r) => `<tr><td style="text-align:left">${esc(r.n)}</td><td>${usd(r.avg)}</td><td class="${kcol(r.chg)}">${r.chg == null ? "-" : sg(r.chg, 2)}</td><td class="src">${esc(r.mk || "")}</td></tr>`).join("")).join("");
  const gap = (a, b) => sg((a / b - 1) * 100, 0);
  const me = code ? `<div class="note">🔗 ${esc(DASH?.stocks?.find((c) => c.code === code)?.name || "")}는 D램을 <b>파는</b> 회사예요 → 값이 오르면 이익이 늘고, 꺾이면 몇 달 뒤 고정거래가·이익에 반영돼요.</div>` : "";
  const modH = M.length ? `<div class="chart-title" style="margin-top:12px"><b>🧩 모듈 현물 (매주)</b> <span class="src">트렌드포스 표 날짜 ${esc(sec.module_spot.date.slice(0, 10))} · 공개 화면은 한 주 늦게 떠요</span></div>
    <div style="display:flex;flex-wrap:wrap;gap:8px;margin:4px 0">${M.map((m) => `<div style="flex:1 1 220px;border:1px solid var(--border);border-radius:10px;padding:6px 10px"><div class="src">${esc(m.lb)}</div>
      <b style="font-size:19px">${usd(m.row.avg)}</b> <span class="${kcol(m.row.chg)}">${m.row.chg == null ? "" : sg(m.row.chg, 1)}</span> <span class="src">지난 집계보다</span>
      <div>고점 ${usd(m.hi[1])} (${md(m.hi[0])}) 대비 <b class="${kcol(m.dd)}">${sg(m.dd, 1)}</b>${m.down >= 2 ? ` · <b>${m.down}주 연속 하락</b>` : ""}</div></div>`).join("")}</div>
    ${M.map((m) => lineChart({ t: `${m.lb} — 주간 평균 (달러)`, labels: m.h.map((x) => x[0]), s: [{ n: m.lb, v: m.h.map((x) => x[1]), col: m.col }], fl: (v) => n(v, 0), tick: (i) => md(m.h[i][0]) })).join("")}` : "";
  return `<div class="card" style="margin-top:8px" data-jump="dram" data-jname="💾 D램 가격"><div class="chart-title"><b>💾 D램 가격 — 칩 현물 (매일) · 모듈 현물 (매주)</b> <span class="src">${esc(ds.date)} (대만 시각) · <b style="color:var(${s.tr[2]})">${s.tr[0]} 칩 ${s.tr[1]}</b>${R5 && R5.dd <= -5 ? ` · <b style="color:var(--bad)">🔻 서버 모듈 고점 대비 ${sg(R5.dd, 1)}</b>` : ""}</span></div>
    <div style="font-size:20px;margin:4px 0"><b>${usd(s.row.avg)}</b> <span class="src">DDR5 16Gb 칩 1개 · 세션 평균</span> <span class="${kcol(s.row.chg)}">${sg(s.row.chg, 2)}</span> <span class="src">지난 세션</span></div>
    <ul class="irl">
      <li>${s.dd < 0 ? "🔻" : "🔺"} 기록 중 고점 ${usd(s.hi[1])} (${md(s.hi[0])}) → 지금 ${usd(s.last[1])} = <b class="${kcol(s.dd)}">${sg(s.dd, 1)}</b>${s.down ? ` · 기록된 날 기준 <b>${s.down}번 연속 하락</b>` : ""}</li>
      ${fx ? `<li>⚖️ DDR5 현물 ${usd(s.row.avg)} vs 고정거래가 ${usd(fx[0])} (${esc(fx[1])}, 산업부) → 현물이 <b>${gap(s.row.avg, fx[0])}</b> 위 · 현물이 고정가 아래로 내려오면 보통 고정가도 꺾여요</li>` : ""}
      ${d4 && c4 ? `<li>🧓 DDR4 16Gb 현물 ${usd(d4.avg)} vs 고정거래가 ${usd(c4.avg)} (${esc(sec.dram_contract.date.slice(0, 7))}) → 현물이 ${gap(d4.avg, c4.avg)} 위</li>` : ""}
    </ul>
    ${lineChart({ t: "DDR5 16Gb 칩 현물 (세션 평균, 달러) — 받은 날마다 쌓임", labels: dates, s: ser, fl: (v) => n(v, 2), tick: (i) => md(dates[i]) })}
    ${modH}
    <details class="fvt"><summary class="chart-title">📋 트렌드포스 표 전체 (현물·고정거래가·모듈·GDDR)</summary><div class="tbl-wrap"><table class="compact"><thead><tr><th style="text-align:left">제품</th><th>평균값</th><th>변화</th><th>만드는 곳</th></tr></thead><tbody>${tbl}</tbody></table></div>
      <div class="src">고정거래가 표는 공개 화면에서 ${esc(sec.dram_contract?.date?.slice(0, 10) || "-")} 뒤로 안 바뀌었어요 — 위 ⚖️ 줄의 DDR5 고정가는 산업부 월별 숫자예요.</div></details>
    <div class="kidbox" style="margin-top:6px">🐣 컴퓨터·서버에 들어가는 메모리 값이에요. 칩 하나 값(현물)은 고점보다 <b>${sg(s.dd, 1)}</b>로 조금 내렸어요.${R5 ? ` 칩을 여러 개 붙인 <b>서버용 모듈</b> 값은 고점보다 <b>${sg(R5.dd, 1)}</b>로 훨씬 크게 빠졌어요.` : ""} 큰 회사끼리 한 달 단위로 정하는 값(고정거래가)이 따라 꺾이는지가 다음 신호예요.</div>
    <ul class="irl" style="margin-top:6px">
      <li>🔎 볼 것 ①: 칩 현물이 며칠·몇 주 연속으로 내리는지 (하루 이틀 -1% 는 흔한 흔들림)</li>
      ${R5 ? `<li>🔎 볼 것 ②: 서버 모듈 값이 계속 빠지는지 — 지금 ${R5.down >= 2 ? `<b>${R5.down}주 연속 하락</b>` : "직전 집계 대비"} ${sg(R5.row.chg, 1)} · 칩 값은 아직 고점보다 ${sg(s.dd, 1)}뿐이라, 모듈 하락이 칩·고정가로 번지는지가 관건</li>` : ""}
      <li>🔎 볼 것 ③: 11월 고정거래가 (11월 말~12월 초 발표) — 한 달 오름폭 +3~4% 가 0%·마이너스로 바뀌는지</li></ul>${me}
    <div class="note src">출처: <a href="${esc(DR.u)}" target="_blank" rel="noopener">${esc(DR.src)}</a> · ${esc(DR.updated_at)} 받음 · ${esc(DR.seed || "")} · 꺾임 = 지난 세션 하락 + 기록 중 고점보다 1% 넘게 아래 (예측 아님) · 원화는 오늘 환율로 바꾼 대략</div></div>`;
}
// 종목 상세의 '자세한 내용 →' 링크: 산업 탭으로 가서 그 카드(id="kc-…")를 펼치고 스크롤
let KC_GO = null;
document.addEventListener("click", (e) => {
  const a = e.target.closest("a[data-kc]");
  if (!a) return;
  KC_GO = a.dataset.kc;
  if (location.hash === a.getAttribute("href")) { e.preventDefault(); kcGo(); }  // 이미 그 탭(산업·수출입)이면 바로 스크롤
});
function kcGo() {
  const el = KC_GO && document.getElementById(`kc-${KC_GO}`);
  if (!el) return;
  KC_GO = null;
  el.open = true;
  openUp(el);
  el.scrollIntoView({ behavior: "smooth", block: "start" });
}
function keyIndHTML() {
  const I = Object.entries(KEYC?.industry || {});
  return I.length ? `<h2>🔑 키팩터 · 키차트 <span class="src">업종마다 주가를 움직이는 숫자와 변곡점에서 볼 것 · 증권사 그림은 숫자로 다시 그림 · 매수·매도 추천 아님</span></h2>${I.map(([k, g]) => keyGroup(k, g)).join("")}` : "";
}
// ⚖️ 고정비 vs 변동비 (keychart.yaml cost): 산업 탭 업종 줄 + 종목 상세 한 칸 (재무제표 비율은 최근 4분기로 자동)
function costRow(code, ind) {
  const R = KEYC?.cost?.ind || [];
  return R.find((r) => (r.codes || []).includes(code)) || R.find((r) => (r.k || []).some((k) => (ind || "").includes(k)));
}
const costDots = (lv) => `고정비 ${"●".repeat(lv)}${"○".repeat(5 - lv)}`;
function costIndHTML() {
  const C = KEYC?.cost;
  if (!C?.ind?.length) return "";
  const who = (r) => [...new Set(DASH.stocks.filter((c) => costRow(c.code, c.industry) === r).map((c) => c.name))].join("·");
  return `<h2>⚖️ 고정비 vs 변동비 <span class="src">업종마다 '덜 팔아도 나가는 돈'이 얼마나 큰가 · 눌러서 보기 · 매수·매도 추천 아님</span></h2><div class="card">
    <ul class="irl" style="margin-top:0">${(C.why || []).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
    ${C.kid ? `<div class="kidbox">🐣 ${esc(C.kid)}</div>` : ""}
    ${C.ind.map((r) => `<details style="border-top:1px solid var(--border);padding:6px 0;margin-top:6px"><summary><b>${esc(r.n)}</b> · ${esc(r.t)} <span class="src">${costDots(r.lv)}${who(r) ? ` · ${esc(who(r))}` : ""}</span></summary>
      <div style="font-size:13px;line-height:1.7;margin-top:4px">💸 큰 비용: ${esc(r.big)}<br>👉 ${esc(r.so)}</div></details>`).join("")}</div>`;
}
function costHTML(c, d) {
  const r = c && costRow(c.code, c.industry), s = c && KEYC?.cost?.stock?.[c.code];
  if (!r && !s) return "";
  const e4 = Object.entries(d.qtrs || {}).filter(([, q]) => q.rev && !q.prelim).slice(-4), q4 = e4.map(([, q]) => q);  // 잠정(매출·이익만) 분기는 빼고
  const sum = (k) => (q4.length === 4 && q4.every((q) => q[k] != null) ? q4.reduce((a, q) => a + Math.abs(q[k]), 0) : 0);
  const P = [["매출원가", "cogs"], ["영업비용", "opex"], ["연구개발", "rnd"], ["설비투자", "capex"]].map(([t, k]) => (sum(k) && sum("rev") ? `${t} ${n((sum(k) / sum("rev")) * 100, 0)}%` : "")).filter(Boolean);
  const so = r ? (s ? r.so.match(/볼 것:.*$/)?.[0] || "" : r.so) : "";  // 종목 줄이 있으면 업종 설명은 겹쳐서 '볼 것'만
  return `<div class="kidbox">⚖️ <b>비용 구조${r ? `: ${esc(r.t)}` : ""}</b>${r ? ` <span class="src">${esc(r.n)} · ${costDots(r.lv)}</span>` : ""}
    <div>${esc(s || r.big)}</div>${P.length ? `<div class="src">재무제표로 보면 (${qLabel(e4[0][0])}~${qLabel(e4[3][0])} 4분기 합계, 매출 대비): ${P.join(" · ")}</div>` : ""}${so ? `<div>👉 ${esc(so)}</div>` : ""}</div>`;
}
async function keyBlock(code, d) {
  const K = await keyLoad(), c = DASH.stocks.find((x) => x.code === code), ind = c?.industry || "";
  if (d) for (const cd of K.stock?.[code]?.cards || []) for (const ch of cd.charts || []) if (ch.kind === "pbr12" && !ch.v) {  // 📈 우리 12MF PBR 주간 선 (매일 자동)
    const P = (per12mfSeries(d, "all", "bps")?.pts || []).filter((p) => p[1] != null);
    ch.q = P.map((p) => p[0]); ch.v = P.map((p) => +(p[1] / p[2]).toFixed(2));
  }
  // 종목 키팩터가 업종(음식료 등)보다 먼저 (사용자 11/17 "삼양식품 키팩터가 먼저 보여야") — 맨 위 카드 하나만 펼쳐지므로 종목 카드가 펼쳐짐
  const gs = [...(K.stock?.[code] ? [[c?.name || code, K.stock[code]]] : []), ...Object.entries(K.industry || {}).filter(([k, g]) => ind.includes(k) || (g.codes || []).includes(code))];
  return gs.length ? `<h3>🔑 키팩터 · 키차트 <span class="src">주가를 움직이는 숫자 · 변곡점 체크 (산업 탭에도 있어요)</span></h3>${((st) => gs.map(([k, g]) => keyGroup(k, g, code, st)).join(""))({ n: 0 })}` : "";
}
// 🛡 방산 (config/defense.yaml): 지정학 연표(사실) + 글쓴이 가설 + 우리 방산 종목 숫자 (stocks.yaml industry 에 '방산')
let DEF = null;
function defenseHTML() {
  const D = DEF || {}, sec = D.sector || {};
  const cs = (DASH?.stocks || []).filter((c) => /방산/.test(c.industry || ""));
  if (!D.timeline && !cs.length) return "";
  const r3 = (c) => { const cl = (c.chart?.close || []).filter((v) => v != null); return cl.length > 64 ? (cl.at(-1) / cl.at(-64) - 1) * 100 : null; };
  const tl = (D.timeline || []).map((x, i) => `<div style="display:flex;gap:8px;align-items:flex-start;margin-top:6px${x.q ? ";opacity:.75" : ""}">
      <span class="qtag${x.q ? "" : " bad"}" style="min-width:4.6em;text-align:center">${esc(x.d)}</span>
      <div><b>${x.q ? "❓" : "⚔️"} ${esc(x.n)}</b> <span class="src">${esc(x.w || "")}</span>${x.note ? `<div class="src">${esc(x.note)}</div>` : ""}</div></div>${i < D.timeline.length - 1 ? `<div class="src" style="margin-left:2.2em">↓</div>` : ""}`).join("");
  const rows = cs.map((c) => `<tr><td style="text-align:left"><a href="#stock/${esc(c.code)}">${esc(c.name)}</a> <span class="src">${esc(c.group || "")}</span></td>
      <td>${r3(c) == null ? "-" : pct(r3(c), 0, true)}</td><td>${c.tbl?.dd52 == null ? "-" : n(c.tbl.dd52, 0) + "%"}</td><td>${c.tbl?.per12 == null ? "-" : n(c.tbl.per12, 1) + "배"}</td><td>${c.band_pos == null ? "-" : n(c.band_pos, 0) + "%"}</td></tr>`).join("");
  return `<h2>🛡 방산 <span class="src">${esc(D.src || "")}</span></h2><div class="card">
    ${D.title ? `<b>🌏 ${esc(D.title)}</b> <span class="src">(일어난 순서)</span>${tl}` : ""}
    ${D.view ? `<div class="warnbox" style="margin-top:10px">💬 ${esc(D.view)}</div>` : ""}
    ${(D.facts || []).length ? `<ul class="irl">${D.facts.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>` : ""}
    ${(D.memo || []).length ? `<div class="src" style="margin-top:4px">📝 전달받은 글의 메모 (사실 확인 전): ${D.memo.map(esc).join(" · ")}</div>` : ""}
    ${D.link ? `<div class="note">🔗 ${esc(D.link)}</div>` : ""}
    ${rows ? `<div class="tbl-wrap" style="margin-top:8px"><table class="compact"><thead><tr><th style="text-align:left">우리 방산 종목</th><th>3개월 주가</th><th>52주 고점 대비</th><th>PER 12MF</th><th>PER 10년 밴드</th></tr></thead><tbody>${rows}</tbody></table></div>` : ""}
    ${sec.history ? `<div class="note src">📚 업종 PER: ${esc(sec.history)}<br>🔁 ${esc(sec.rerating || "")}</div>` : ""}
    <div class="note src">지정학 메모는 생각할 거리예요 (매수·매도 추천 아님) · 지도 그림 원본은 다올 퀀트 글에서</div></div>`;
}
const amzSum = (a) => (a || []).reduce((x, y) => x + y, 0);
function amzHTML() {
  const A = AMZ, ds = Object.keys(A.days).sort(), d = ds[ds.length - 1], p = ds[ds.length - 2];
  const cur = A.days[d].counts, prv = p ? A.days[p].counts : null;
  const brands = Object.keys(cur).sort((a, b) => amzSum(cur[b]) - amzSum(cur[a]));
  const cell = (v, pv, total) => {
    const df = prv ? v - (pv ?? 0) : 0;
    const arrow = df ? ` <span style="color:var(${df > 0 ? "--good-ink" : "--bad-ink"});font-weight:700">${df > 0 ? "▲" : "▼"}${Math.abs(df)}</span>` : "";
    return !v && !df && !total ? '<span class="src">–</span>' : `${total ? `<b>${v}</b>` : v}${arrow}`;
  };
  const tag = (b) => {
    const m = (A.brands || {})[b], c = m && DASH.stocks.find((x) => x.code === m.stock);
    return m ? ` <span class="src">${esc(m.company)}</span>${c ? `<span class="tag">${esc(c.group)}</span>` : ""}` : "";
  };
  const rows = brands.map((b) => {
    const v = cur[b], pv = prv?.[b] || [];
    const moved = prv && v.some((x, i) => x !== (pv[i] ?? 0));
    return `<tr${moved ? ' style="background:var(--na-bg)"' : ""}><td style="text-align:left">${esc(b)}${tag(b)}</td>${v.map((x, i) => `<td>${cell(x, pv[i])}</td>`).join("")}<td>${cell(amzSum(v), amzSum(pv), true)}</td></tr>`;
  }).join("");
  const colSum = (day, i) => Object.values(day || {}).reduce((s, a) => s + (a[i] || 0), 0);
  const tot = A.countries.map((_, i) => `<td>${cell(colSum(cur, i), prv ? colSum(prv, i) : null, true)}</td>`).join("");
  const all = (day) => A.countries.reduce((s, _, i) => s + colSum(day, i), 0);
  const fl = (c) => A.flags?.[A.countries.indexOf(c)] || "";
  const mv = (A.days[d].moves || []).map((m) => {
    const ic = m.out ? "❌" : m.new ? "🆕" : m.chg > 0 ? "⚡" : "⚠️";
    const what = m.out ? `#${m.rank} → 탈락` : m.new ? `#${m.rank} 새로 진입` : `#${m.rank} ${m.chg > 0 ? "▲" : "▼"}${Math.abs(m.chg)}`;
    return `<li>${ic} ${fl(m.c)} <b>${esc(m.b)}</b> ${m.u ? `<a href="${esc(m.u)}" target="_blank" rel="noopener">${esc(m.t)}</a>` : esc(m.t)} <span class="src">${esc(what)}</span></li>`;
  }).join("");
  const chips = ["", ...brands].map((b) => `<button data-b="${esc(b)}" class="chip ${b === AMZ_B ? "on" : ""}">${b ? esc(b) : "브랜드별 합계"}</button>`).join("");
  const how = A.days[d].how;
  return `<h3>💄 아마존 K-뷰티 Top100 품목 수 <span class="src">${esc(d)}${p ? ` · ▲▼ = ${esc(p.slice(5).replace("-", "/"))} 대비` : ""}</span></h3>
  <div class="card">
    ${how ? `<div class="${how.startsWith("추정") ? "warnbox" : "note src"}" style="margin:0 0 8px">표 출처: ${esc(how)}</div>` : ""}
    <div class="tbl-wrap"><table class="compact" style="width:100%;text-align:center"><thead><tr><th style="text-align:left">브랜드</th>${A.countries.map((c, i) => `<th>${A.flags?.[i] || ""} ${esc(c)}</th>`).join("")}<th>합계</th></tr></thead>
      <tbody>${rows}<tr style="border-top:2px solid var(--border)"><td style="text-align:left"><b>합계</b></td>${tot}<td>${cell(all(cur), prv ? all(prv) : null, true)}</td></tr></tbody></table></div>
    ${mv ? `<details style="margin-top:12px"><summary class="chart-title"><b>오늘 순위 변동 ${(A.days[d].moves || []).length}개</b> <span class="src">⚡ 크게 오름 · ⚠️ 크게 내림 · ❌ Top100 탈락 · 🆕 새로 진입 · 눌러서 보기</span></summary><ul class="irl">${mv}</ul></details>` : ""}
    <div class="chart-title" style="margin-top:12px"><b>추이</b> <span class="src">날마다 쌓여요 · 브랜드를 누르면 나라별</span></div>
    <div class="chips" id="amz-chips" style="margin:6px 0">${chips}</div>
    <div id="amz-leg"></div><div class="chart-box"><canvas id="amz-chart"></canvas></div>
    ${amzCross(A.days[d], cur)}
    <div class="note src">출처: ${esc(A.source || "")}${A.channels ? ` (${Object.entries({ daol: "다올", kyobo: "교보", kmj: "한투" }).map(([k, l]) => `<a href="${esc(A.channels[k])}" target="_blank" rel="noopener">${l}</a>`).join(" · ")})` : ""} · 상장사 연결: 메디큐브 = 에이피알, 달바 = 달바글로벌, COSRX = 아모레퍼시픽 자회사${ds.some((x) => A.days[x].derived) ? ` · ${ds.filter((x) => A.days[x].derived).map((x) => x.slice(5).replace("-", "/")).join(", ")}은 다음 날 표의 ▲▼로 거꾸로 계산` : ""}</div>
  </div>`;
}
// 💄 종목 상세 맨 위: 아마존 뷰티 Top100 안 우리 브랜드 제품 수 (사용자 11/23 한투 김명주 그림 '주요 국가 아마존 뷰티 Top100 내 랭크된 에이피알 제품 수'를 보기 편하게)
//   ← amazon_kbeauty.json kmj (한투 글 날짜마다 5개국 개수 + 마지막 2일 제품별 순위) · 숫자 → 그림 → 제품 순위 → 🐣
const AMZ_C5 = [["미국", "🇺🇸", "var(--s1)"], ["영국", "🇬🇧", "var(--s2)"], ["독일", "🇩🇪", "var(--s3)"], ["프랑스", "🇫🇷", "var(--s4)"], ["스페인", "🇪🇸", "var(--muted)"]];
const amzGet = async () => { if (!AMZ) { try { AMZ = await (await fetch("data/amazon_kbeauty.json?t=" + Date.now(), { cache: "no-store" })).json(); } catch (_) { /* 이 칸만 빠짐 (산업 탭은 따로 다시 시도) */ } } return AMZ; };
function amzStockHTML(code) {
  const K = AMZ?.kmj || {}, b = Object.keys(AMZ?.brands || {}).find((x) => AMZ.brands[x].stock === code), ds = Object.keys(K).sort();
  if (!b || ds.length < 2) return "";
  const v = (d) => AMZ_C5.map(([c]) => K[d]?.b?.[b]?.[c] || 0), T = ds.map((d) => amzSum(v(d))), N = ds.length, L = N - 1, md = (d) => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`;
  const avg = T.reduce((a, x) => a + x, 0) / N, wk = ds.findIndex((d) => d >= new Date(new Date(ds[L]).getTime() - 7 * 864e5).toISOString().slice(0, 10));
  const imx = T.indexOf(Math.max(...T)), imn = T.lastIndexOf(Math.min(...T)), co = AMZ.brands[b].company;
  const dt = (a, p) => (p == null ? "" : ` <span style="color:var(${a > p ? "--good-ink" : a < p ? "--bad-ink" : "--muted"});font-weight:700">${a > p ? "▲" : a < p ? "▼" : "→"}${a === p ? "" : Math.abs(a - p)}</span>`);
  // 그림: 날마다 5개국 쌓은 막대 + 점선 = 기간 평균 · 마지막·최고 막대 위 합계
  const W = 340, H = 172, x0 = 24, x1 = W - 6, top = 20, bot = 140, bw = (x1 - x0) / N, mx = Math.max(...T, 10), st = mx > 60 ? 20 : 10, hi = Math.ceil((mx * 1.1) / st) * st, Y = (y) => bot - (y / hi) * (bot - top), X = (i) => x0 + bw * (i + 0.5);
  let g = "";
  for (let y = 0; y <= hi; y += st) g += `<line x1="${x0}" x2="${x1}" y1="${Y(y)}" y2="${Y(y)}" stroke="var(--grid)"/><text x="${x0 - 3}" y="${Y(y) + 3}" text-anchor="end" class="qx">${y}</text>`;
  ds.forEach((d, i) => {
    let acc = 0;
    v(d).forEach((x, j) => { if (x) { g += `<rect x="${(X(i) - bw * 0.36).toFixed(1)}" y="${Y(acc + x).toFixed(1)}" width="${(bw * 0.72).toFixed(1)}" height="${(Y(acc) - Y(acc + x)).toFixed(1)}" fill="${AMZ_C5[j][2]}"/>`; acc += x; } });
    if (i === L || i === imx) g += `<text x="${X(i)}" y="${Y(T[i]) - 4}" text-anchor="${i === L ? "end" : "middle"}" class="qv b"${i === L ? ' style="fill:var(--bad-ink);font-size:12px"' : ""}>${T[i]}</text>`;
    if ((i % Math.ceil(N / 6) === 0 && L - i >= Math.ceil(N / 12)) || i === L) g += `<text x="${X(i)}" y="${bot + 13}" text-anchor="${i === L ? "end" : "middle"}" class="qx">${md(d)}</text>`;  // 마지막 날 글자와 안 겹치게
  });
  g += `<line x1="${x0}" x2="${x1}" y1="${Y(avg)}" y2="${Y(avg)}" stroke="var(--ink-2)" stroke-dasharray="4 3"/><text x="${x0 + 2}" y="${Y(avg) - 3}" class="qx">평균 ${n(avg, 0)}개</text>`;
  g += tipCols(X, bw, 0, H, ds.map((d, i) => [md(d), ...AMZ_C5.map(([c], j) => `${c} ${v(d)[j]}개`), `합계 ${T[i]}개`].join("\n")));
  // 제품별 순위 (마지막 날) · 어제보다 ▲▼ · 🆕 = 어제 Top100 밖
  const R = K[ds[L]].r?.[b] || {}, P0 = K[ds[L - 1]]?.r?.[b], best = (r) => Math.min(...Object.values(r));
  const rk = (r, p) => (r == null ? '<span class="src">–</span>' : `${r <= 10 ? `<b style="color:var(--good-ink)">${r}</b>` : r}${p == null ? (P0 ? ' <span class="src">🆕</span>' : "") : p !== r ? `<span class="src" style="color:var(${p > r ? "--good-ink" : "--bad-ink"})">${p > r ? "▲" : "▼"}${Math.abs(p - r)}</span>` : ""}`);
  const prods = Object.entries(R).sort(([, a], [, c]) => best(a) - best(c)), t10 = prods.filter(([, r]) => best(r) <= 10).length;
  const fx = "table-layout:fixed;width:100%;min-width:360px", cg = `<colgroup><col style="width:35%">${AMZ_C5.map(() => '<col style="width:13%">').join("")}</colgroup>`;  // 위 10개 표와 '나머지' 표 칸 너비를 같게
  const prow = ([p, r]) => `<tr><td style="text-align:left">${esc(p)}</td>${AMZ_C5.map(([c]) => `<td>${rk(r[c], P0?.[p]?.[c])}</td>`).join("")}</tr>`;
  const ptbl = prods.length ? `<div class="chart-title" style="margin-top:10px"><b>제품별 순위 · ${md(ds[L])}</b> <span class="src">${prods.length}개 제품 · 어느 나라든 10위 안 ${t10}개 (초록) · 작은 ▲▼ = 어제보다 · 🆕 = 어제는 100위 밖</span></div>
    <div class="tbl-wrap"><table class="compact" style="${fx}">${cg}<thead><tr><th style="text-align:left">제품</th>${AMZ_C5.map(([c, f]) => `<th>${f} ${c}</th>`).join("")}</tr></thead><tbody>
    ${prods.slice(0, 10).map(prow).join("")}</tbody></table></div>
    ${prods.length > 10 ? `<details><summary class="src">나머지 ${prods.length - 10}개 제품 더 보기</summary><div class="tbl-wrap"><table class="compact" style="${fx}">${cg}<tbody>${prods.slice(10).map(prow).join("")}</tbody></table></div></details>` : ""}` : "";
  const now = v(ds[L]), w0 = wk >= 0 && wk < L ? v(ds[wk]) : null;
  // 🌍 이탈리아까지 6개국 (사용자 12/1 브릴러 글): 교보 매일 6개국 합계 + 브릴러가 나라별로 센 날 (가끔) — 한투는 이탈리아가 없어서
  const KD = Object.keys(AMZ.days || {}).sort().filter((d) => AMZ.days[d]?.kyobo?.brands?.[b] != null), kyN = (d) => AMZ.days[d].kyobo.brands[b];
  const DD = Object.keys(AMZ.days || {}).sort().filter((d) => AMZ.days[d]?.daishin?.brands?.[b] != null), dsx = DD.at(-1) && `대신 ${md(DD.at(-1))} <b style="color:var(--ink)">${AMZ.days[DD.at(-1)].daishin.brands[b]}개</b>`;  // 대신 김다혜 6개국 합계 (12/2~)
  const BR = AMZ.briller || {}, bd = Object.keys(BR).filter((d) => BR[d].brands?.[b]).sort().at(-1), bm = bd && BR[bd].brands[b], bsum = bm ? Object.values(bm).reduce((a, x) => a + x, 0) : 0;
  const six = KD.length || bm ? `<div class="src" style="font-size:13px;margin-top:2px">🌍 <b>이탈리아까지 6개국</b>: ${KD.length ? `교보 ${md(KD.at(-1))} <b style="color:var(--ink)">${kyN(KD.at(-1))}개</b>${KD.length > 1 ? dt(kyN(KD.at(-1)), kyN(KD.at(-2))) : ""}` : ""}${dsx ? ` · ${dsx}` : ""}${bm ? `${KD.length ? " · " : ""}<a href="${esc(BR[bd].url?.[b] || "")}" target="_blank" rel="noopener">브릴러</a> ${md(bd)} ${[...AMZ_C5, ["이탈리아", "🇮🇹"]].map(([c, f]) => `${f} ${bm[c] ?? 0}`).join(" · ")} = <b style="color:var(--ink)">${bsum}개</b>${BR[bd].other?.[b] != null ? ` (기타 K뷰티 전체 ${BR[bd].other[b]}개)` : ""}` : ""}</div>` : "";
  return `<details class="fvt" open><summary class="chart-title"><b>💄 아마존 뷰티 Top100 안 ${esc(b)}(${esc(co)}) 제품 수 — ${md(ds[L])} ${T[L]}개</b> <span class="src">5개국 합계 · 매일 자동 (한투 김명주 텔레그램)</span></summary>
    <div style="margin:4px 0 2px;font-size:14px">어제(${md(ds[L - 1])}) ${T[L - 1]}개${dt(T[L], T[L - 1])}${w0 ? ` · 1주 전(${md(ds[wk])}) ${T[wk]}개${dt(T[L], T[wk])}` : ""} · ${N}일 평균 ${n(avg, 0)}개 · 최고 ${T[imx]}개 (${md(ds[imx])}) · 최저 ${T[imn]}개 (${md(ds[imn])})</div>
    <div class="src" style="font-size:13px">${AMZ_C5.map(([c, f], j) => `${f} ${c} <b style="color:var(--ink)">${now[j]}</b>${w0 ? dt(now[j], w0[j]) : ""}`).join(" · ")}${w0 ? " <span class=\"src\">(▲▼ = 1주 전보다)</span>" : ""}</div>${six}
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="아마존 Top100 안 ${esc(b)} 제품 수">${g}</svg>
    <div class="src">${AMZ_C5.map(([c, f, col]) => `<span style="color:${col}">■</span> ${c}`).join(" · ")} · 점선 = ${N}일 평균</div>
    ${ptbl}
    <div class="kidbox" style="margin-top:6px">🐣 미국·영국·독일·프랑스·스페인 아마존의 '뷰티 베스트셀러 100위' 안에 ${esc(b)} 제품이 몇 개 있는지예요. 많을수록 잘 팔린다는 뜻이에요. 블랙프라이데이(11/19~) 같은 할인 행사 때는 크게 늘어요. 그림은 5개국(한투)이고, 이탈리아까지 넣은 6개국 숫자는 위 🌍 줄이에요 (센 시각이 달라 나라별로 1~2개씩 다를 수 있어요).</div>
    <div class="note src">출처: <a href="${esc(K[ds[L]].u || AMZ.channels?.kmj || "")}" target="_blank" rel="noopener">한투 김명주 텔레그램 '주요 국가 아마존 뷰티 Top 100 내 브랜드별 제품 수'</a> (각국 Best Sellers in Beauty Top100) · 한투 의견(11/23): 오프라인·틱톡샵으로 판매 채널이 넓어져서 아마존 순위와 실적의 연관성은 예전보다 약해졌어요 · 브랜드 전체·이탈리아는 🏭 산업 탭 💄 화장품</div></details>`;
}
// 세 채널(다올·교보·한투)은 같은 아마존 순위를 세는 거라 표는 위 하나만 (사용자 11/5 '3개 채널 동일한 거 1개만, 중복 빼고')
//   → 다른 채널과 몇 칸 다른지 한 줄 + 우리 종목 브랜드(메디큐브·달바) 제품별 순위만 접어서 (한투)
function amzCross(day, cur) {
  const K = day.kyobo, M = day.kmj, DS = day.daishin, ci = AMZ.countries, IT = ci.indexOf("이탈리아");  // DS = 대신 김다혜 (12/2 추가, 교보와 같은 모양)
  if (!K && !M && !DS) return "";
  let bad = 0, cmp = 0;
  const chk = (v, ref) => { if (v != null && ref != null) { cmp++; bad += v !== ref; } };
  const col = (i) => Object.values(cur).reduce((s, a) => s + (a[i] || 0), 0), all = ci.reduce((s, _, i) => s + col(i), 0);
  for (const X of [K, DS]) if (X) { ci.forEach((c, i) => chk(X.countries?.[c], col(i))); chk(X.total, all); }
  for (const b of new Set([...Object.keys(M?.brands || {}), ...[K, DS].flatMap((X) => Object.keys(X?.brands || {})).filter((x) => cur[x])])) {
    const v = cur[b] || ci.map(() => 0), m = M?.brands?.[b];
    if (m) { ci.forEach((c, i) => i !== IT && chk(m[c] || 0, v[i])); chk(amzSum(Object.values(m)), amzSum(v) - v[IT]); }
    for (const X of [K, DS]) if (X?.brands?.[b] != null) chk(X.brands[b], amzSum(v));
  }
  const R = M?.ranks || {}, ours = Object.keys(R).filter((b) => DASH.stocks.some((x) => x.code === AMZ.brands?.[b]?.stock));
  const rk = ours.map((b) => `<details style="margin-top:6px"><summary><b>${esc(b)}</b> 제품별 순위 <span class="src">${esc(AMZ.brands[b].company)} · 숫자 = 그 나라 Top100 순위 · 눌러서 보기</span></summary>
    <div class="tbl-wrap"><table class="compact" style="width:100%;text-align:center"><thead><tr><th style="text-align:left">제품</th>${ci.slice(0, IT).map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead>
    <tbody>${Object.entries(R[b]).map(([p, r]) => `<tr><td style="text-align:left">${esc(p)}</td>${ci.slice(0, IT).map((c) => `<td>${r[c] ? (r[c] <= 10 ? `<b>${r[c]}</b>` : r[c]) : '<span class="src">–</span>'}</td>`).join("")}</tr>`).join("")}</tbody></table></div></details>`).join("");
  const fx = (day.fix || []).length ? `<br>✏️ 다올 표와 다르고 교보·한투 둘이 같은 숫자라서 둘을 따랐어요: ${day.fix.map(esc).join(" · ")} (이탈리아 칸은 한투에 없어 다올 그대로)` : "";
  return `<div class="note src" style="margin-top:10px">🔍 같은 날 ${[K && "교보", M && "한투", DS && "대신"].filter(Boolean).join("·")} 숫자와 비교: ${bad ? `${cmp}칸 중 ${bad}칸이 조금 달라요 (채널마다 순위를 잰 시각이 달라서)` : `${cmp}칸 모두 같아요`}${fx}</div>${rk}`;
}
function drawAmz() {
  const C = themeColors(), A = AMZ, ds = Object.keys(A.days).sort(), last = A.days[ds[ds.length - 1]].counts;
  const cols = [C.s1, C.s2, C.s3, C.s4, C.s7, C.ink2, C.muted];
  const top = Object.keys(last).sort((a, b) => amzSum(last[b]) - amzSum(last[a])).slice(0, 7);
  const sets = AMZ_B
    ? A.countries.map((c, i) => ({ label: `${A.flags?.[i] || ""} ${c}`, data: ds.map((d) => A.days[d].counts[AMZ_B]?.[i] ?? 0) }))
    : top.map((b) => ({ label: b, data: ds.map((d) => amzSum(A.days[d].counts[b])) }));
  sets.forEach((s, i) => Object.assign(s, { borderColor: cols[i % cols.length], backgroundColor: cols[i % cols.length], pointRadius: 3 }));
  document.getElementById("amz-leg").innerHTML = legend(sets.map((s) => [s.label, s.borderColor]));
  makeChart(document.getElementById("amz-chart"), ds.map((d) => d.slice(5).replace("-", "/")), sets, { zero: true, fmt: (v) => v + "개", yfmt: (v) => v.toFixed(0) });
}
$("#industryBody").addEventListener("click", (e) => { const b = e.target.closest("#amz-chips button"); if (!b) return; AMZ_B = b.dataset.b; loadIndustry(); });

/* ---------- 📑 리포트 탭 (data/reports.json): 한국 = 한경 컨센서스 공개 목록, 미국 = 야후 증권사 의견 변경, 요약 = config/reports.yaml ---------- */
let REPS = null, REP_MKT = "KR", REP_GRP = "전체", REP_CODE = "";  // REP_CODE = '#reports/코드' 로 들어오면 그 종목만
const repGet = async () => { if (!REPS) REPS = await (await fetch("data/reports.json?t=" + Date.now(), { cache: "no-store" })).json(); return REPS; };
const tpTxt = (v, mkt) => (v == null ? "-" : mkt === "US" ? `$${n(v, 0)}` : `${n(v, 0)}원`);
/* ---------- 📈 이익 추정치 · 목표주가 방향 (stocks/{코드}.json est · dashboard 카드 est · reports.json) ----------
   증권사 컨센서스(한국 = 영업이익, 미국 = EPS)가 올라가는지 매일 쌓아 보고, 목표가를 올리는 곳·내리는 곳과 같이 본다.
   이익 추정이 올라가면 기대감·수급이 따라올 수 있어서 — 꺾이거나 돌아서는 '변곡점'을 놓치지 않으려고 (참고용, 추천 아님) */
const EST_ORD = { "🔄 상향 전환?": 0, "⚠ 꺾임?": 1, "📈 상향 중": 2, "📉 하향 중": 3, "➖ 그대로": 4 };
const estP = (p) => (p == null ? '<span class="src">-</span>' : (p = Math.abs(p) < 0.05 ? 0 : p, `<b style="color:var(${p > 0 ? "--good-ink" : p < 0 ? "--bad-ink" : "--ink-2"})">${p > 0 ? "▲" : p < 0 ? "▼" : ""}${n(Math.abs(p), 1)}%</b>`));  // -0.01% 를 '▼0.0%' 빨강으로 안 보이게
function tpCnt(code) {  // 최근 30일 목표가 올린 곳·내린 곳
  const cut = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10), X = ((REPS?.stocks || []).find((x) => x.code === code)?.list || []).filter((x) => x.d >= cut && x.tp);
  return [X.filter((x) => (x.tp_prev && x.tp > x.tp_prev) || x.tp_dir === "상향").length, X.filter((x) => (x.tp_prev && x.tp < x.tp_prev) || x.tp_dir === "하향").length];
}
function estAlertHTML(list = (DASH?.stocks || []).filter((c) => mktOf(c.code) === MKT && c.group === "보유")) {  // 첫 화면: 방향 개수 + 변곡점 종목만 · 보유 탭이라 보유 종목만 (사용자 11/11), 🌐 전체 탭은 모두
  const L = list.filter((c) => c.est?.sig);
  if (!L.length) return "";
  const cnt = (s) => L.filter((c) => c.est.sig === s).length, turn = L.filter((c) => /전환|꺾임/.test(c.est.sig));
  return `<div class="card" style="margin-bottom:12px"><b>📈 이익 추정치 방향</b> <span class="src">증권사 예상 이익이 올라가면 기대감·수급이 따라올 수 있어요 · 매일 갱신 · 참고용</span>
    <div style="margin-top:4px">${Object.keys(EST_ORD).filter(cnt).map((s) => `<div style="margin-top:4px">${s} <b>${cnt(s)}</b>: ${L.filter((c) => c.est.sig === s).sort((a, b) => (b.est["1개월"] ?? 0) - (a.est["1개월"] ?? 0)).map((c) => `<span style="white-space:nowrap"><a href="#stock/${esc(c.code)}">${esc(c.name)}</a> ${estP(c.est["1개월"])}</span>`).join(" · ")}</div>`).join("")}
      <div class="src" style="margin-top:3px">${Object.keys(EST_ORD).filter((s) => !cnt(s)).map((s) => `${s} 0`).join(" · ")}${Object.keys(EST_ORD).some((s) => !cnt(s)) ? " · " : ""}숫자 = 1개월 동안 예상 이익이 바뀐 폭 (한국 = 영업이익 · 미국 = EPS, 종목 카드 📈 칸과 같음)</div></div>  <!-- 사용자 12/5 "방향이 달라진 게 무엇인지 보여 줘야" → 개수만 말고 종목 이름 -->
    ${turn.length ? `<ul class="irl">${turn.map((c) => `<li><a href="#stock/${esc(c.code)}">${esc(c.name)}</a> <b>${esc(c.est.sig)}</b> — ${esc(c.est.y)}년 ${esc(c.est.what)} 예상 1주 ${estP(c.est["1주"])} · 1개월 ${estP(c.est["1개월"])}</li>`).join("")}</ul>` : ""}</div>`;
}
/* ---------- 📐 주봉 차트 모양 (collector/patterns.py → stocks/{코드}.json pattern · 카드 pat) — 조건에 맞는 모양만 알려 줌, 매수·매도 판단 아님 ---------- */
const PAT = { cup: ["☕", "컵위드핸들"], hi: ["📐", "하락 추세선 돌파"], lo: ["📉", "추세 아래선 이탈"], brk: ["🚀", "전고점 돌파"], test: ["🧪", "전고점 지지 시험"], lost: ["⚠", "전고점 아래로"] };
const patLi = (s) => `${PAT[s.k]?.[0] || ""} <b>${esc(s.t)}</b> <span class="src">${esc(s.d)}</span>`;
function patAlertHTML(list = (DASH?.stocks || []).filter((c) => mktOf(c.code) === MKT && c.group === "보유")) {  // 보유 탭: 그 시장 보유 종목만 (사용자 11/6) · 관심·공동 탭: 그 묶음 종목 (종류별 개수 + 목록)
  const ord = Object.keys(PAT), L = list.filter((c) => c.pat?.length)
    .sort((a, b) => Math.min(...a.pat.map((s) => ord.indexOf(s.k))) - Math.min(...b.pat.map((s) => ord.indexOf(s.k))));  // 컵·추세선 돌파가 위로
  if (!L.length) return "";
  const cnt = Object.entries(PAT).map(([k, [i, t]]) => [i, t, L.filter((c) => c.pat.some((s) => s.k === k)).length]).filter(([, , x]) => x);
  return `<details class="card" style="margin-bottom:12px" open><summary><b>📐 주봉 차트 모양</b> <span class="src">${cnt.map(([i, t, x]) => `${i} ${t} <b>${x}</b>`).join(" · ")} · 주봉 종가 기준 · 줄을 누르면 차트가 열려요 · 참고용</span></summary>
    <ul class="irl" style="list-style:none;padding-left:2px">${L.map((c) => `<li><details class="patrow" data-code="${esc(c.code)}"><summary><a href="#stock/${esc(c.code)}">${esc(c.name)}</a> ${c.pat.map(patLi).join(" · ")} <span class="src">▾ 차트</span></summary><div class="cbox"></div></details></li>`).join("")}</ul></details>`;
}
document.addEventListener("toggle", (e) => {  // 📐 줄을 열 때 그 종목 주봉 차트를 받아 그림 (toggle 은 버블링이 안 돼서 capture)
  const el = e.target;
  if (!el.matches?.(".patrow") || !el.open || el.dataset.done) return;
  el.dataset.done = 1;
  const box = el.querySelector(".cbox");
  box.innerHTML = `<div class="src">불러오는 중…</div>`;
  fetch(`data/stocks/${el.dataset.code}.json?v=${encodeURIComponent(DASH.updated_at)}`).then((r) => r.json())
    .then((d) => { box.innerHTML = patSVG(d) + `<div class="src"><a href="#stock/${esc(el.dataset.code)}">상세 화면에서 '모양 읽는 법'까지 보기 →</a></div>`; })
    .catch(() => { box.innerHTML = `<div class="src">차트를 못 불러왔어요 — <a href="#stock/${esc(el.dataset.code)}">상세 화면</a>에서 봐 주세요</div>`; });
}, true);
function patSVG(d) {  // 최근 3년 주봉 종가 + 추세선·전고점·손잡이 고점 선 (상세 화면·첫 화면 목록 같이 씀)
  const p = d.pattern;
  if (!p?.w?.length) return "";
  const ws = p.w, W = 340, x0 = 6, x1 = W - 52, top = 10, bot = 146, t0 = +new Date(ws[0][0]), t1 = +new Date(ws.at(-1)[0]);
  const vs = [...ws.map((x) => x[1]), ...p.levels.map((l) => l.v)], lo = Math.min(...vs) * 0.97, hi = Math.max(...vs) * 1.03;
  const X = (dt) => x0 + ((x1 - x0) * (+new Date(dt) - t0)) / (t1 - t0 || 1), Y = (v) => bot - ((v - lo) / (hi - lo)) * (bot - top);
  const F = (v) => (d.currency === "USD" ? `$${n(v, 2)}` : n(v, 0));
  let g = "";
  ws.forEach(([dt], i) => { if (i && dt.slice(0, 4) !== ws[i - 1][0].slice(0, 4)) g += `<line x1="${X(dt)}" x2="${X(dt)}" y1="${top}" y2="${bot}" stroke="var(--grid)"/><text x="${X(dt) + 2}" y="${bot + 14}" class="qx">'${dt.slice(2, 4)}</text>`; });
  g += `<polyline points="${ws.map(([dt, v]) => `${X(dt)},${Y(v)}`).join(" ")}" fill="none" stroke="var(--ink-2)" stroke-width="1.6"/>`;
  p.levels.forEach((l) => { g += `<line x1="${x0}" x2="${x1}" y1="${Y(l.v)}" y2="${Y(l.v)}" stroke="var(--warn)" stroke-width="1.5" stroke-dasharray="5 3"/><text x="${x1 + 3}" y="${Y(l.v) + 4}" class="qv b" style="font-size:10px">${esc(F(l.v))}</text>`; });
  p.lines.forEach((l) => { g += `<polyline points="${l.p.map(([dt, v]) => `${X(dt)},${Y(v)}`).join(" ")}" fill="none" stroke="${l.k === "cup" ? "var(--good)" : "var(--s2)"}" stroke-width="2.2"${l.k === "lo" ? ' stroke-dasharray="6 3"' : ""}/>`; });
  const last = ws.at(-1);
  g += `<circle cx="${X(last[0])}" cy="${Y(last[1])}" r="3.5" fill="var(--ink)"/><text x="${x1 + 3}" y="${Math.min(bot, Math.max(top + 8, Y(last[1]) + 16))}" class="qv" style="font-size:10px">${esc(F(last[1]))}</text>`;
  return `<svg viewBox="0 0 ${W} 166" role="img" aria-label="최근 3년 주봉 종가와 추세선">${g}</svg>
    <div class="src" style="padding:0 4px 4px">── 주봉 종가 · <span style="color:var(--s2)">━</span> 고점끼리 이은 하락 추세선 · <span style="color:var(--s2)">┅</span> 저점끼리 이은 선 · <span style="color:var(--warn)">┅</span> 전고점·손잡이 고점 · <span style="color:var(--good)">━</span> 컵 모양</div>`;
}
// 📉 고점 대비 낙폭: 지금 vs 과거 큰 하락 사이클 (사용자 11/7 삼성전자 그림처럼, SK하이닉스도) — data/cycle_dd.json ← collector/cycle_dd.py (갱신 때마다)
// x = 고점 뒤 몇 개월 · y = 고점 대비 % · 빨강 굵은 선 = 지금 · 점 = 각 사이클 바닥 · 종목 상세(주봉 모양 위) + 🏭 산업 탭 반도체
let CYC = null;
const CYC_COL = ["#a3a3a3", "#c9a27a", "#9cb8d8", "#5b8fd1", "#2a9d8f", "#b39ddb", "#e0a458", "#7fb8a8"];
const CYC_NOTE = {  // 전달받은 시각 (닫힘) — 사용자 11/7
  "005930": ["최악이면 '진짜 바닥'은 10만원 중후반으로 봄 — 28년 이익 60% 넘게 역성장 + PBR 0.9배를 가정", "컨센서스를 안 믿고 28년을 보수적으로 잡아도 PBR 은 1배 수준", "지금 50% 넘는 고점 대비 낙폭은 닷컴버블 수준 — 'AI 버블'이 이미 터진 걸 가정한 주가·밸류라는 시각 (연쇄 청산이 나면 더 빠질 수도)", "내년 배당수익률이 10% 가까울 수 있다고 봄"],
};
// 🏷 역사상 반토막(고점 대비 −50%) — 사용자 전달 글 11/20: [이름, 글의 '몇 개월 만에', 우리 사이클 고점 해 (null = 우리 일봉 자료 밖) 또는 "now"]
const CYC_HALF = { "005930": [["97~99년 IMF 사태", 34, null], ["00~01년 닷컴버블 붕괴", 14, 2000], ["26년 6월~11월 (지금)", 5, "now"]] };
function cycHTML(code, open = false) {
  const S = CYC?.stocks?.[code];
  if (!S?.cycles?.length) return "";
  const cur = S.cycles.find((x) => x.now), past = S.cycles.filter((x) => !x.now), L = S.last;
  const all = S.cycles.flatMap((x) => x.pts.map((p) => p[1])), lo = Math.max(-95, Math.floor(Math.min(-60, ...all) / 10) * 10), hi = 30;
  const W = 640, x0 = 44, x1 = 600, top = 12, bot = 250, X = (m) => x0 + ((x1 - x0) * Math.min(m, 30)) / 30, Y = (v) => bot - ((Math.min(v, hi) - lo) / (hi - lo)) * (bot - top);
  const lab = (x) => `${x.peak_d.slice(0, 4)}.${+x.peak_d.slice(5, 7)}`, wonK = (v) => (v >= 10000 ? `${n(v / 10000, 2)}만원` : `${n(v, 0)}원`);
  let g = "";
  for (let v = lo; v <= hi; v += 20) g += `<line x1="${x0}" x2="${x1}" y1="${Y(v)}" y2="${Y(v)}" stroke="${v === 0 ? "var(--ink-2)" : "var(--grid)"}"/><text x="${x0 - 4}" y="${Y(v) + 4}" text-anchor="end" class="qx">${v > 0 ? "+" : ""}${v}%</text>`;
  for (let m = 0; m <= 30; m += 5) g += `<text x="${X(m)}" y="${bot + 16}" text-anchor="middle" class="qx">${m}</text>`;
  const path = (pts) => pts.map(([m, v], j) => `${j ? "L" : "M"}${X(m).toFixed(1)},${Y(v).toFixed(1)}`).join("");
  past.forEach((x, i) => { const col = CYC_COL[i % CYC_COL.length], t = [x.trough_m, x.trough];  // 바닥 점 = 일봉 바닥 (주 1점 그림보다 정확)
    g += `<path d="${path(x.pts)}" fill="none" stroke="${col}" stroke-width="1.8"/><circle cx="${X(t[0])}" cy="${Y(t[1])}" r="3" fill="${col}"/><text x="${X(t[0])}" y="${Y(t[1]) + 13}" text-anchor="middle" class="qx" style="fill:${col}">${n(t[1], 0)}%</text>`; });
  if (cur) { const e = cur.pts.at(-1);
    g += `<path d="${path(cur.pts)}" fill="none" stroke="var(--bad)" stroke-width="3.5"/><circle cx="${X(e[0])}" cy="${Y(e[1])}" r="5" fill="var(--bad)"/>`
      + `<text x="${X(e[0]) + 8}" y="${Y(e[1]) + 4}" class="qv b" style="fill:var(--bad)">${n(e[1], 1)}% (${wonK(L.px)})</text>`; }
  g += `<text x="${(x0 + x1) / 2}" y="${bot + 30}" text-anchor="middle" class="qx">고점 뒤 몇 개월</text>`;
  // 같은 시점 과거 낙폭 · 과거 바닥 → 이번 고점 기준 가격
  const at = (x, m) => { const p = x.pts.reduce((a, q) => (Math.abs(q[0] - m) < Math.abs(a[0] - m) ? q : a)); return Math.abs(p[0] - m) <= 0.6 ? p[1] : null; };
  const tr = past.map((x) => x.trough).sort((a, b) => a - b), med = tr[tr.length >> 1], deeper = past.filter((x) => x.trough < (L.dd ?? 0));
  const px = (dd) => wonK(cur.peak * (1 + dd / 100));
  const lines = cur ? [
    `지금: <b>${lab(cur)} 고점 ${wonK(cur.peak)}</b> → ${esc(L.d.slice(5).replace("-", "/"))} ${wonK(L.px)} = <b style="color:var(--bad-ink)">${n(L.dd, 1)}%</b> · 고점 뒤 ${n(L.m, 1)}개월`,
    `같은 ${n(L.m, 1)}개월 시점 과거 낙폭: ${past.map((x) => [lab(x), at(x, L.m)]).filter(([, v]) => v != null).map(([l, v]) => `${l} ${n(v, 0)}%`).join(" · ")}`,
    `지난 사이클 바닥: ${n(tr[0], 0)}% ~ ${n(tr.at(-1), 0)}% (가운데 ${n(med, 0)}%) → 이번 고점에 대 보면 <b>${px(tr[0])} ~ ${px(tr.at(-1))}</b> (가운데 ${px(med)}) — 참고용 계산, 예측 아님`,
    deeper.length ? `지금 낙폭보다 깊었던 사이클: ${deeper.map((x) => `${lab(x)} ${esc(x.label)} ${n(x.trough, 0)}%`).join(" · ")} — 나머지 ${past.length - deeper.length}개보다는 이미 깊음` : `지금 낙폭이 지난 ${past.length}개 사이클 바닥보다 모두 깊음`,
  ] : [];
  const leg = [...past.map((x, i) => `<span style="display:inline-block;width:16px;height:0;border-top:3px solid ${CYC_COL[i % CYC_COL.length]};vertical-align:middle;margin-right:4px"></span>${lab(x)} 고점 (${esc(x.label)}) 바닥 ${n(x.trough, 0)}% · ${n(x.trough_m, 1)}개월 뒤${x.back_m != null ? ` · 고점 되찾는 데 ${n(x.back_m, 0)}개월` : ""}`),
    ...(cur ? [`<span style="display:inline-block;width:16px;height:0;border-top:4px solid var(--bad);vertical-align:middle;margin-right:4px"></span><b>${lab(cur)} 고점 (지금, ${esc(cur.label)})</b>`] : [])];
  const note = CYC_NOTE[code], half = CYC_HALF[code];
  const halfRow = ([t, m, y], i) => { const x = y === "now" ? cur : past.find((c) => +c.peak_d.slice(0, 4) === y), f = x?.pts.find((p) => p[1] <= -50);
    const chk = !x ? "우리 일봉 자료 없음 (1999년 11월부터)" : `우리 일봉: ${lab(x)} 고점 → ${f ? `약 ${n(f[0], 1)}개월 만에 처음 −50% 아래 · ` : "종가로는 아직 −50% 위 · "}`
      + (x.now ? `지금 ${n(L.dd, 1)}% (${n(L.m, 1)}개월, 매일 바뀜)` : `${m}개월 뒤 ${n(at(x, m), 0)}% · 가장 깊게 ${n(x.trough, 0)}% (${n(x.trough_m, 1)}개월)`);
    return `<li><b>${i + 1}. ${esc(t)}</b>: ${m}개월 만에 고점 대비 −50% <span class="src">— ${chk}</span></li>`; };
  const halfHTML = half ? `<div class="chart-title" style="margin-top:8px"><b>🏷 역사상 세 번째 반토막</b> <span class="src">전달받은 글 (11/20) · 옆 회색 글 = 우리 일봉 종가로 맞춰 본 것</span></div>
    <ul class="irl">${half.map(halfRow).join("")}</ul><div class="kidbox">🐣 삼성전자 주가가 고점에서 반값이 된 건 이번이 세 번째예요. 앞의 두 번(IMF 34개월 · 닷컴 14개월)보다 훨씬 빠른 5개월 만에 반값 근처까지 왔어요. '몇 개월 만에'는 글쓴이 기준이라 우리 일봉 숫자와 조금 달라요.</div>` : "";
  return `<details class="fvt"${open ? " open" : ""}><summary class="chart-title"><b>📉 ${esc(S.name)} 고점 대비 낙폭: 지금 vs 과거 하락 사이클</b> <span class="src">${cur ? `지금 ${n(L.dd, 1)}% · 고점 뒤 ${n(L.m, 1)}개월 · ` : ""}${half ? "🏷 역사상 세 번째 반토막 · " : ""}매일 자동 · 눌러서 열기</span></summary>
    <svg viewBox="0 0 ${W} ${bot + 36}" role="img" aria-label="${esc(S.name)} 고점 대비 낙폭">${g}</svg>
    <div class="src" style="line-height:1.7">${leg.join("<br>")}</div>
    <ul class="irl" style="margin-top:6px">${lines.map((x) => `<li>${x}</li>`).join("")}</ul>
    ${halfHTML}
    <div class="kidbox" style="margin-top:6px">🐣 고점을 0%로 놓고, 고점 뒤 몇 달 동안 얼마나 빠졌는지를 사이클마다 겹쳐 그린 거예요. 빨간 굵은 선(지금)이 과거 선들 중 어디쯤 있는지 보면 '이번 하락이 얼마나 깊고 빠른지'를 비교할 수 있어요. 과거에 여기서 멈췄다고 이번에도 멈춘다는 뜻은 아니에요.</div>
    ${note ? `<details class="fvt"><summary class="chart-title">📌 전달받은 시각 (11/7) <span class="src">그 글의 생각 · 추천 아님 · 눌러서 보기</span></summary><ul class="irl">${note.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></details>` : ""}
    <div class="note src">고점 = 앞 1년 중 가장 높은 종가이면서 그 뒤 30개월 안에 33% 넘게 빠진 자리 · 바닥 = 고점 뒤 30개월 안 가장 낮은 종가 · 일봉 종가(장중 저가 아님) · ${esc(CYC.src || "")} · ${esc(CYC.updated_at || "")}</div></details>`;
}
// 📊 실적 한눈에 4칸 + 💸 비용 구조 4칸 (사용자 11/14: 이오테크닉스 그림 2장 '너무 깔끔' → 보유·관심·공동 전 종목 상세 맨 위)
//   d.longq (한국 억원 · 미국 백만 달러, 11분기) · d.segq.geo (국내/해외) · d.qtrs (야후 분기 재무상태, 원·달러) — 판관비 = 매출총이익 − 영업이익 (계산)
const F4C = { a: "#5b9bd5", b: "#ed7d31", y: "#f2b800", g: "#a5a5a5" };
// 📅 기간 버튼 (사용자 11/15): 📊 실적 4칸 · 💸 비용 구조 · 🔑 핵심 지표 · ⭐ 성장률 한눈에(11/16)가 같이 바뀜 · 기본 11분기 (1Q24~3Q26) · 1년 = 작년 같은 분기부터 5분기 · 고른 값은 이 기기에 기억
//   사용자 11/28: 기간 = 1·2·3·4·5·10년·전체 + 분기/연간 나누기 (연간 = 달력 해마다 분기 합, 📊 실적 4칸·💸 비용 구조 · 올해는 나온 분기까지 누적 → 작년 같은 기간과 비교)
const QNS = [["기본", 11], ["1년", 5], ["2년", 9], ["3년", 13], ["4년", 17], ["5년", 21], ["10년", 41], ["전체", 999]];
let QN = 11, QND = null, QA = false;
try { QN = +localStorage.getItem("qn") || 11; QA = localStorage.getItem("qa") === "1"; } catch (_) {}
if (!QNS.some(([, v]) => v === QN)) QN = 11;
function qnChips(d) {
  const nq = Object.values(d.longq || {}).filter((q) => q.rev != null).length, st = "font-size:12px;padding:4px 10px;min-height:28px";
  return `<div class="seg" style="display:flex;flex-wrap:wrap;margin:6px 0"><a class="segl${QA ? "" : " on"}" href="#" data-qa="0" style="${st}">분기</a><a class="segl${QA ? " on" : ""}" href="#" data-qa="1" style="${st}">연간</a><span class="src" style="align-self:center;margin:0 8px">│</span>${QNS.map(([t, v]) => `<a class="segl${v === QN ? " on" : ""}" href="#" data-qn="${v}" style="font-size:12px;padding:4px 10px;min-height:28px">${t}</a>`).join("")}${nq && nq < QN && QN < 999 ? `<span class="src" style="align-self:center;margin-left:6px">실적 자료는 ${nq}분기까지</span>` : ""}${QA ? `<span class="src" style="align-self:center;margin-left:6px">연간은 📊 실적 4칸·💸 비용 구조에만 적용 (다른 칸은 분기)</span>` : ""}</div>`;
}
function qnSwap(w, html) {  // 다시 그리면서 펼쳐 둔 칸은 그대로
  const op = [...w.querySelectorAll("details")].map((x) => x.open), t = document.createElement("div");
  t.innerHTML = html;
  const nw = t.firstElementChild;
  if (!nw) return w.remove();
  nw.querySelectorAll("details").forEach((x, i) => { if (op[i] != null) x.open = op[i]; });
  w.replaceWith(nw);
}
document.addEventListener("click", (e) => {
  const a = e.target.closest("[data-qn],[data-qa]");
  if (!a) return;
  e.preventDefault();
  if (a.dataset.qa != null) QA = a.dataset.qa === "1"; else QN = +a.dataset.qn;
  try { localStorage.setItem("qn", QN); localStorage.setItem("qa", QA ? "1" : "0"); } catch (_) {}
  if (!QND) return;
  document.querySelectorAll(".f4w").forEach((w) => qnSwap(w, fin4HTML(QND)));
  document.querySelectorAll(".kpiw").forEach((w) => kpiBlock(w.dataset.code, QND).then((h) => qnSwap(w, h)));
  document.querySelectorAll(".grww").forEach((w) => growthBlock(w.dataset.code, QND).then((h) => qnSwap(w, h)));  // ⭐ 성장률 한눈에 (11/16)
});
function f4Bars(L, S, o = {}) {  // S = [{n, v, c(색 또는 i → 색)}] · o.stack 쌓기 + o.top 막대 위 글자 · o.clamp 막대 높이 한도 (글자는 원래 값)
  const W = 360, H = 190, x0 = 4, x1 = 356, top = 16, bot = H - 18, N = L.length, bw = (x1 - x0) / N, F = o.f || ((v) => n(v, 0));
  const cl = (v) => (o.clamp ? Math.max(-o.clamp, Math.min(o.clamp, v)) : v), vals = S.flatMap((s) => s.v.filter((v) => v != null).map(cl));
  const tot = o.stack ? L.map((_, i) => S.reduce((a, s) => a + (s.v[i] || 0), 0)) : [];
  const hi = Math.max(0, ...(o.stack ? tot : vals)) || 1, lo = o.stack ? 0 : Math.min(0, ...vals), Y = (v) => bot - ((v - lo) / (hi - lo || 1)) * (bot - top);
  let g = lo < 0 ? `<line x1="${x0}" x2="${x1}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--ink-2)" stroke-width=".8"/>` : "";
  L.forEach((q, i) => {
    const cx = x0 + bw * (i + 0.5), sh = qShow(N, i), tx = N <= 12 || i === N - 1 || (sh && S.length === 1);  // 칸이 많으면 이름은 걸러서, 숫자는 마지막(한 줄짜리는 이름 칸)만
    if (sh) g += `<text x="${cx}" y="${H - 5}" text-anchor="middle" class="qx" style="font-size:8.5px">${esc(q)}</text>`;
    if (o.stack) {
      let acc = 0;
      S.forEach((s) => { const v = s.v[i]; if (!v) return; g += `<rect x="${cx - bw * 0.34}" y="${Y(acc + v)}" width="${bw * 0.68}" height="${Y(acc) - Y(acc + v)}" fill="${s.c}"/>`; acc += v; });
      if (o.top?.[i] != null && (sh || N <= 12)) g += `<text x="${cx}" y="${Y(tot[i]) - 3}" text-anchor="middle" class="qv" style="font-size:8.5px">${o.top[i]}</text>`;
      return;
    }
    const w = (bw * 0.8) / S.length;
    S.forEach((s, j) => {
      const v0 = s.v[i]; if (v0 == null) return;
      const v = cl(v0), x = cx - bw * 0.4 + j * w, c = typeof s.c === "function" ? s.c(i) : s.c;
      g += `<rect x="${x.toFixed(1)}" y="${Y(Math.max(v, 0)).toFixed(1)}" width="${Math.max(0.6, w - 0.8).toFixed(1)}" height="${Math.max(0.8, Math.abs(Y(v) - Y(0))).toFixed(1)}" fill="${c}"/>`
        + (!tx ? "" : `<text x="${(x + w / 2).toFixed(1)}" y="${(v < 0 ? Y(v) + 9 : Y(v) - 2.5).toFixed(1)}" text-anchor="middle" class="qv" style="font-size:${S.length > 1 ? 7.5 : 8.5}px${s.tc ? `;fill:${s.tc}` : ""}">${F(v0)}</text>`);
    });
  });
  return `<svg viewBox="0 0 ${W} ${H}" role="img">${g}</svg>`;
}
function f4Lines(L, S) {  // S = [{n, v, c, below: 숫자를 점 아래에}]
  const W = 360, H = 170, x0 = 6, x1 = 354, top = 16, bot = H - 18, N = L.length, X = (i) => x0 + ((x1 - x0) * (i + 0.5)) / N;
  const vs = S.flatMap((s) => s.v.filter((v) => v != null));
  if (!vs.length) return "";
  const hi = Math.max(...vs), lo = Math.min(0, ...vs), Y = (v) => bot - ((v - lo) / (hi - lo || 1)) * (bot - top);
  let g = `<line x1="${x0}" x2="${x1}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--grid)"/>`;
  L.forEach((q, i) => { if (qShow(N, i)) g += `<text x="${X(i)}" y="${H - 5}" text-anchor="middle" class="qx" style="font-size:8.5px">${esc(q)}</text>`; });
  S.forEach((s) => {
    let d = "", pen = false;
    s.v.forEach((v, i) => { if (v == null) { pen = false; return; } d += `${pen ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)}`; pen = true; });
    g += `<path d="${d}" fill="none" stroke="${s.c}" stroke-width="2"/>` + s.v.map((v, i) => (v == null ? "" : `<circle cx="${X(i).toFixed(1)}" cy="${Y(v).toFixed(1)}" r="${N > 12 ? 1.8 : 2.6}" fill="${s.c}"/>` + (!qShow(N, i) ? "" : `<text x="${X(i).toFixed(1)}" y="${(Y(v) + (s.below ? 11 : -5)).toFixed(1)}" text-anchor="middle" class="qv" style="font-size:8.5px;fill:${s.c}">${n(v, 0)}</text>`))).join("");
  });
  return `<svg viewBox="0 0 ${W} ${H}" role="img">${g}</svg>`;
}
function f4Fall(st, F) {  // 영업이익 브릿지: st = [[이름, 값, 처음·끝이면 true]]
  const W = 360, H = 180, x0 = 4, x1 = 356, top = 16, bot = H - 26, bw = (x1 - x0) / st.length;
  let acc = 0;
  const bars = st.map(([nm, v, base]) => { const a = base ? 0 : acc, b = base ? v : acc + v; acc = b; return [nm, v, base, a, b]; });
  const hi = Math.max(0, ...bars.flatMap((x) => [x[3], x[4]])) || 1, lo = Math.min(0, ...bars.flatMap((x) => [x[3], x[4]])), Y = (v) => bot - ((v - lo) / (hi - lo || 1)) * (bot - top);
  return `<svg viewBox="0 0 ${W} ${H}" role="img">${lo < 0 ? `<line x1="${x0}" x2="${x1}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--ink-2)" stroke-width=".8"/>` : ""}${bars.map(([nm, v, base, a, b], i) => {
    const cx = x0 + bw * (i + 0.5), c = base ? F4C.g : v >= 0 ? F4C.b : F4C.a;
    return `<rect x="${cx - bw * 0.32}" y="${Y(Math.max(a, b)).toFixed(1)}" width="${bw * 0.64}" height="${Math.max(0.8, Math.abs(Y(a) - Y(b))).toFixed(1)}" fill="${c}"/>`
      + `<text x="${cx}" y="${(Y(Math.max(a, b)) - 3).toFixed(1)}" text-anchor="middle" class="qv b" style="font-size:9px">${base ? F(v) : (v >= 0 ? "+" : "") + F(v)}</text>`
      + `<text x="${cx}" y="${H - 14}" text-anchor="middle" class="qx" style="font-size:8.5px">${esc(nm[0])}</text><text x="${cx}" y="${H - 4}" text-anchor="middle" class="qx" style="font-size:8.5px">${esc(nm[1] || "")}</text>`;
  }).join("")}</svg>`;
}
function fin4HTML(d) {
  const lq0 = d.longq || {}, us = d.currency === "USD", nm = d.name || d.code, ann = QA, geo0 = d.segq?.geo || {};
  QND = d;
  // 연간 (사용자 11/28): 달력 해마다 분기 합 — 4분기가 다 있는 해 + 올해(나온 분기까지 누적). 올해가 누적이면 '1년 전' = 작년 같은 분기까지의 합 (열쇠 '25p')
  let lq = lq0, geo = geo0;
  if (ann) {
    const by = {}, ok = (k) => lq0[k]?.rev != null && lq0[k]?.op != null;
    Object.keys(lq0).filter(ok).sort().forEach((k) => (by[k.slice(0, 2)] ||= []).push(k));
    const ys = Object.keys(by).sort(), last = ys.at(-1), yy = (y, dlt) => String(+y + dlt).padStart(2, "0");
    const sum = (ks) => { const o = { rev: 0, op: 0, gp: 0, n: ks.length }; for (const k of ks) { o.rev += lq0[k].rev; o.op += lq0[k].op; o.gp = o.gp == null || lq0[k].gp == null ? null : o.gp + lq0[k].gp; } return o; };
    const gsum = (ks) => { if (!ks.length || !ks.every((k) => geo0[k])) return null; const o = {}; for (const k of ks) for (const [g, v] of Object.entries(geo0[k])) o[g] = (o[g] || 0) + (v || 0); return o; };
    lq = {}; geo = {};
    for (const y of ys) if (by[y].length === 4 || y === last) { lq[y] = sum(by[y]); const g = gsum(by[y]); if (g) geo[y] = g; }
    if (by[last].length < 4) { const pk = by[last].map((k) => `${yy(last, -1)}${k.slice(2)}`).filter(ok); if (pk.length === by[last].length) { lq[`${yy(last, -1)}p`] = sum(pk); const g = gsum(pk); if (g) geo[`${yy(last, -1)}p`] = g; } }
  }
  const MINQ = ann ? 2 : 4, PW = ann ? "연간" : "분기", CW = ann ? "개 해" : "개 분기", nKeep = ann ? (QN === 11 ? 5 : QN >= 999 ? 999 : (QN - 1) / 4 + 1) : QN;
  const all = Object.keys(lq).filter((k) => !k.endsWith("p")).sort(), Q = all.filter((k) => lq[k].rev != null && lq[k].op != null).slice(-nKeep);
  if (Q.length < MINQ) return ann ? `<div class="f4w"><div class="card" style="margin-top:8px">${qnChips(d)}<div class="note">연간으로 볼 만큼 실적 자료가 없어요 — '분기'를 눌러 주세요.</div></div></div>` : "";
  // 매출총이익 = 매출이면 원가 줄이 없는 회사 (NAVER 처럼 영업수익 − 영업비용) → GPM·원가율 그림은 뺌 (100%·0% 로 보였음, 11/15)
  const at = (k, f) => { const v = lq[k]?.[f] ?? null; return f === "gp" && v != null && lq[k].rev > 0 && v >= lq[k].rev * 0.999 ? null : v; };
  const ago = ann ? (k) => { const p = String(+k - 1).padStart(2, "0"); return lq[k]?.n < 4 ? `${p}p` : p; } : (k) => `${String(+k.slice(0, 2) - 1).padStart(2, "0")}${k.slice(2)}`, prevQ = ann ? ago : (k) => all[all.indexOf(k) - 1];
  const R = Q.map((k) => at(k, "rev")), O = Q.map((k) => at(k, "op")), G = Q.map((k) => at(k, "gp")), S = Q.map((k, i) => (G[i] != null ? G[i] - O[i] : null));
  const big = Math.max(...R.map(Math.abs));
  const bf = us ? (v) => n(v / 100, big >= 1e4 ? 0 : 1) : big >= 1e4 ? (v) => n(v / 1e4, 1) : (v) => n(v, 0), unit = us ? "억 달러" : big >= 1e4 ? "조원" : "억원";  // 막대 위 숫자 (단위는 제목에)
  const T = us ? (v) => `${n(v / 100, Math.abs(v) >= 1e4 ? 0 : 1)}억$` : (v) => (Math.abs(v) >= 1e4 ? `${n(v / 1e4, 2)}조` : `${n(v, 0)}억`);  // 글 속 금액
  const sg = (v) => (v >= 0 ? "+" : "−") + T(Math.abs(v)), P = (a, b) => (a != null && b ? (a / b) * 100 : null), yoy = (a, b) => (a != null && b > 0 ? pct((a / b - 1) * 100, 1, true) : "-");
  const qp = (t, sub, svg, leg) => `<div class="qp"><div class="qt"><b>${t}</b></div><div class="src" style="line-height:1.5">${sub}</div>${svg}<div class="src" style="padding:0 4px 4px">${leg}</div></div>`;
  const sw = (c, t, line) => `<span style="color:${c}">${line ? "●" : "■"}</span> ${t}`;
  const L = Q.map((k) => (ann ? `${k}년${lq[k].n < 4 ? `(${lq[k].n}Q누적)` : ""}` : k.replace(/^(\d\d)\.(\d)Q$/, "$2Q$1"))), K = Q.at(-1), i = Q.length - 1, k4 = ago(K);
  const GPM = Q.map((_, j) => P(G[j], R[j])), OPM = Q.map((_, j) => P(O[j], R[j]));
  // ① 매출·영업이익
  const rk = 1 + R.filter((v) => v > R[i]).length, pk = prevQ(K), po = at(pk, "op");
  const p1 = qp(`${PW} 매출 · 영업이익 <span class="src">(${unit})</span>`, `${L[i]} 매출 ${T(R[i])}${ann && lq[K].n < 4 ? "" : ` — ${Q.length}${CW} 가운데 <b>${rk}위</b>`}${po != null ? ` · 영업이익 ${T(O[i])} — ${ann ? (lq[K].n < 4 ? "작년 같은 기간" : "직전 해") : "직전 분기"} ${T(po)} 대비 <b>${sg(O[i] - po)}</b>` : ""}`,
    f4Bars(L, [{ n: "매출", v: R, c: F4C.a }, { n: "영업이익", v: O, c: F4C.b, tc: F4C.b }], { f: bf }), `${sw(F4C.a, "매출")} · ${sw(F4C.b, "영업이익")}`);
  // ② GPM·OPM
  const gi = GPM.map((v, j) => [v, j]).filter(([v]) => v != null), oi = OPM.map((v, j) => [v, j]).filter(([v]) => v != null);
  const gl = gi.at(-1), gmx = gi.length ? gi.reduce((a, b) => (b[0] > a[0] ? b : a)) : null, gmn = gi.length ? gi.reduce((a, b) => (b[0] < a[0] ? b : a)) : null, omx = oi.reduce((a, b) => (b[0] > a[0] ? b : a));
  const p2 = qp(gi.length ? "GPM · OPM <span class=\"src\">(%)</span>" : "OPM <span class=\"src\">(%)</span>",
    `${gl ? `${L[gl[1]]} GPM ${n(gl[0], 1)}%, ` : ""}${L[i]} OPM ${n(OPM[i], 1)}%${gl && gl[1] === gmx[1] && i === omx[1] ? ` — <b>둘 다 ${Q.length}${CW} 가운데 가장 높음</b>` : i === omx[1] ? ` — OPM <b>${Q.length}${CW} 최고</b>` : ` (최고 ${L[omx[1]]} ${n(omx[0], 1)}%)`}${gmn ? `, GPM 최저는 ${L[gmn[1]]} ${n(gmn[0], 1)}%` : ""}`,
    f4Lines(L, [...(gi.length ? [{ n: "GPM", v: GPM, c: F4C.y }] : []), { n: "OPM", v: OPM, c: F4C.g, below: gi.length > 0 }]), `${gi.length ? `${sw(F4C.y, "GPM (매출총이익률)", 1)} · ` : ""}${sw(F4C.g, "OPM (영업이익률)", 1)}`);
  // ③ 국내 vs 해외 (지역별 매출 · '나머지'·'지역 아님' 은 빼고 합)
  const HOME = us ? ["미국", "United States", "US & Canada", "북미"] : ["국내", "내수", "Korea", "한국", "대한민국"];
  const gq = (k) => { const r = geo[k]; if (!r) return null; const e = Object.entries(r).filter(([g]) => g !== "나머지" && !g.includes("지역 아님")), h = e.find(([g]) => HOME.includes(g)); if (!h) return null; const t = e.reduce((a, [, v]) => a + (v || 0), 0); return { h: h[1], x: t - h[1], t }; };
  const GE = Q.map(gq), ge = GE[i] ? i : GE.map((x, j) => (x ? j : -1)).filter((j) => j >= 0).at(-1), g4 = ge != null && ge >= 0 ? gq(ago(Q[ge])) : null;
  const p3 = ge != null && ge >= 0 && GE.filter(Boolean).length >= MINQ ? qp(`${PW} 매출 믹스 <span class="src">(${unit} · 숫자 = 해외 비중)</span>`,
    `${L[ge]} 해외 ${T(GE[ge].x)}${g4 ? ` (1년 전 ${T(g4.x)} 대비 <b>${yoy(GE[ge].x, g4.x)}</b>) · ${us ? "미국" : "국내"} ${T(GE[ge].h)} (1년 전 ${T(g4.h)} 대비 ${yoy(GE[ge].h, g4.h)})` : ` · ${us ? "미국" : "국내"} ${T(GE[ge].h)}`} · 해외 비중 <b>${n((GE[ge].x / GE[ge].t) * 100, 0)}%</b>`,
    f4Bars(L, [{ n: "해외", v: GE.map((x) => x?.x ?? null), c: F4C.a }, { n: us ? "미국" : "국내", v: GE.map((x) => x?.h ?? null), c: F4C.y }], { stack: true, top: GE.map((x) => (x ? `${n((x.x / x.t) * 100, 0)}%` : null)) }),
    `${sw(F4C.a, us ? "미국 밖" : "해외 (수출 포함)")} · ${sw(F4C.y, us ? "미국" : "국내")} · <span class="src">${esc(d.segq.src_geo || "")}</span>`) : "";
  // ④ 재무상태: 작년 말 · 직전 분기 말 · 이번 분기 말 (야후 분기 재무상태표, 차입금 = 총 차입 − 리스)
  const qs = Object.entries(d.qtrs || {}).filter(([, v]) => ["cash", "inv", "ar", "ap", "debt"].some((f) => v[f] != null)).sort(([a], [b]) => (a < b ? -1 : 1));
  let p4 = "";
  if (qs.length >= 2) {
    const [le, lv] = qs.at(-1), fyE = Object.keys(d.qtrs_y || {}).sort().filter((e) => e < le).at(-1);  // 작년 말 = 회사 결산일 (엔비디아 1월)
    const fy = qs.find(([e]) => e === fyE) || qs.filter(([e]) => e < le && e.endsWith("-12-31")).at(-1), pv = qs.filter(([e]) => e < le && e !== fy?.[0]).at(-1);
    const cols = [fy, pv, [le, lv]].filter(Boolean).sort(([a], [b]) => (a < b ? -1 : 1)), debt = (v) => (v.debt != null ? v.debt - (v.lease || 0) : null);
    const IT = [["현금", (v) => v.cash], ["재고자산", (v) => v.inv], ["매출채권", (v) => v.ar], ["매입채무", (v) => v.ap], ["차입금", debt]];
    const bigB = Math.max(...cols.flatMap(([, v]) => IT.map(([, f]) => Math.abs(f(v) || 0)))), Fb = us ? (v) => n(v / 1e8, 0) : bigB >= 1e12 ? (v) => n(v / 1e12, 1) : (v) => n(v / 1e8, 0);
    const Tb = us ? (v) => `${n(v / 1e8, 0)}억$` : (v) => (Math.abs(v) >= 1e12 ? `${n(v / 1e12, 2)}조` : `${n(v / 1e8, 0)}억`), dl = (a, b) => (a != null && b != null ? `${b - a >= 0 ? "+" : "−"}${Tb(Math.abs(b - a))}` : "-");
    const f0 = cols[0][1], fL = cols.at(-1)[1], lab = (e) => `${e.slice(2, 4)}.${+e.slice(5, 7)}말`;
    // 매출채권 회수 기간 = 매출채권 ÷ 그 분기 매출 × 분기 일수 — 사용자 11/18 메르 글 "엔비디아 45 → 60 → 64일, 두 분기 연속 늘어난 건 지켜볼 부분" → 모든 종목
    const QE = Object.keys(d.qtrs || {}).sort(), dso = QE.map((e, j) => { const v = d.qtrs[e], dd = j ? (new Date(e) - new Date(QE[j - 1])) / 864e5 : 91;
      return v.ar > 0 && v.rev > 0 ? [e, (v.ar / v.rev) * (dd > 80 && dd < 100 ? dd : 91)] : null; }).filter(Boolean).slice(-4);
    const up2 = dso.length >= 3 && dso.at(-1)[1] > dso.at(-2)[1] + 1 && dso.at(-2)[1] > dso.at(-3)[1] + 1;
    const dsoT = dso.length >= 2 ? `<br>매출채권 회수 기간 (돈 받는 데 며칠): ${dso.map(([e, x]) => `${lab(e)} ${n(x, 0)}일`).join(" → ")}${up2 ? ` <b style="color:var(--warn-ink)">⚠ 두 분기 연속 늘어남</b> — 회사 설명(분기 말 출하 몰림 등)을 IR 분석에서 확인` : ""}` : "";
    p4 = qp(`재무상태 <span class="src">(${us ? "억 달러" : bigB >= 1e12 ? "조원" : "억원"})</span>`,
      `차입금 ${lab(cols[0][0])} ${debt(f0) != null ? Tb(debt(f0)) : "-"} → ${lab(cols.at(-1)[0])} ${debt(fL) != null ? Tb(debt(fL)) : "-"} (${dl(debt(f0), debt(fL))}), 현금 ${f0.cash != null ? Tb(f0.cash) : "-"} → ${fL.cash != null ? Tb(fL.cash) : "-"} · 재고 ${dl(f0.inv, fL.inv)}, 매출채권 ${dl(f0.ar, fL.ar)}, 매입채무 ${dl(f0.ap, fL.ap)}${dsoT}`,
      f4Bars(IT.map(([t]) => t), cols.map(([e, v], j) => ({ n: lab(e), v: IT.map(([, f]) => f(v) ?? null), c: [F4C.g, F4C.a, F4C.b][j + 3 - cols.length] })), { f: Fb }),
      `${cols.map(([e], j) => sw([F4C.g, F4C.a, F4C.b][j + 3 - cols.length], lab(e))).join(" · ")} · <span class="src">야후 분기 재무상태표 · 현금 = 현금성 + 단기 투자 · 차입금 = 총 차입 − 리스</span>`);
  }
  const hA = `${esc(nm)} ${L[i]}: 매출 ${T(R[i])} (YoY ${yoy(R[i], at(k4, "rev"))}), 영업이익 ${T(O[i])} (OPM ${n(OPM[i], 1)}%)${p3 ? `, 해외 비중 ${n((GE[ge].x / GE[ge].t) * 100, 0)}%` : ""}`;
  let h = `<details class="card" open style="margin-top:8px"><summary class="chart-title" style="margin-top:0"><b>📊 ${hA}</b></summary>${qnChips(d)}<div class="qgrid" style="margin-top:6px">${p1}${p2}${p3}${p4}${fcfBars(d, KPI?.[d.code] || KPI?.[KPI_ALIAS[d.code]])}</div>
    <div class="note src">${esc(d.sources?.history || "")} · ${us ? "SEC·야후 분기 (백만 달러 → 억 달러)" : "DART 분기·반기·사업보고서 (보고서 전 최신 분기는 잠정)"} · 분기 이름 = 달력 분기 · 비율은 직접 계산${ann ? " · <b>연간 = 달력 해마다 분기를 더한 값</b> (회사 회계연도와 다를 수 있어요 · 올해는 나온 분기까지 누적, 비교는 작년 같은 기간) · 재무상태·현금흐름 칸은 분기 그대로" : ""}</div></details>`;
  // 증분 이익률 = 영업이익 YoY 증감 ÷ 매출 YoY 증감 (매출 증감이 그 분기 매출의 3% 미만이면 빈칸) — 매출총이익이 없어도 그림
  const INC = Q.map((k, x) => { const r0 = at(ago(k), "rev"), o0 = at(ago(k), "op"); if (r0 == null || o0 == null) return null; const dR = R[x] - r0; return Math.abs(dR) < Math.abs(R[x]) * 0.03 ? null : ((O[x] - o0) / dR) * 100; });
  const ir0 = at(k4, "rev"), io0 = at(k4, "op");
  const b3 = INC.filter((v) => v != null).length >= 3 ? qp("증분 이익률 <span class=\"src\">(영업이익 YoY 증감 ÷ 매출 YoY 증감, %)</span>",
    INC[i] != null ? `${L[i]} 매출 ${sg(R[i] - ir0)}, 영업이익 ${sg(O[i] - io0)} → 증분 이익률 <b>${n(INC[i], 0)}%</b> (같은 분기 OPM ${n(OPM[i], 0)}%)` : `${L[i]} 은 매출 변화가 작아(3% 미만) 빈칸`,
    f4Bars(L, [{ n: "증분 이익률", v: INC, c: (x) => (R[x] - (at(ago(Q[x]), "rev") ?? 0) >= 0 ? F4C.b : F4C.g) }], { clamp: 200 }),
    `${sw(F4C.b, "매출 증가 분기")} · ${sw(F4C.g, "매출 감소 분기 (매출과 이익이 함께 줄어든 비율)")} · 막대는 ±200% 에서 자름`) : "";
  // 💸 비용 구조 (매출총이익이 있는 분기만)
  const gj = gi.map(([, j]) => j);
  if (gj.length < MINQ && b3) h += `<details class="card" style="margin-top:8px"><summary class="chart-title" style="margin-top:0"><b>💸 ${esc(nm)} 증분 이익률${INC[i] != null ? `: ${L[i]} ${n(INC[i], 0)}%` : ""}</b> <span class="src">매출총이익(원가) 줄이 없는 회사라 원가율 그림은 없음</span></summary><div class="qgrid" style="margin-top:6px">${b3}</div></details>`;
  if (gj.length >= MINQ) {
    const j = gj.at(-1), COGS = GPM.map((v) => (v == null ? null : 100 - v)), SGR = Q.map((_, x) => P(S[x], R[x]));
    const cmx = COGS.map((v, x) => [v, x]).filter(([v]) => v != null).reduce((a, b) => (b[0] > a[0] ? b : a)), j4 = Q.indexOf(ago(Q[j]));
    const b1 = qp("매출원가율 · 판관비율 <span class=\"src\">(매출 대비 %)</span>", `매출원가율 최고 ${L[cmx[1]]} ${n(cmx[0], 1)}%, ${L[j]} ${n(COGS[j], 1)}%${j4 >= 0 && SGR[j4] != null ? ` · 판관비율 ${n(SGR[j4], 1)}% → <b>${n(SGR[j], 1)}%</b>` : ` · 판관비율 ${n(SGR[j], 1)}%`}`,
      f4Lines(L, [{ n: "매출원가율", v: COGS, c: F4C.a }, { n: "판관비율", v: SGR, c: F4C.g, below: true }]), `${sw(F4C.a, "매출원가율", 1)} · ${sw(F4C.g, "판관비율", 1)}`);
    const b2 = qp(`${PW} 매출총이익 · 판관비 <span class="src">(${unit} · 둘의 차이 = 영업이익)</span>`, j4 >= 0 && S[j4] != null ? `판관비 ${L[j4]} ${T(S[j4])} → ${L[j]} ${T(S[j])} (${sg(S[j] - S[j4])}), 매출총이익 ${T(G[j4])} → ${T(G[j])} (<b>${sg(G[j] - G[j4])}</b>)` : `${L[j]} 매출총이익 ${T(G[j])} · 판관비 ${T(S[j])}`,
      f4Bars(L, [{ n: "매출총이익", v: G, c: F4C.y }, { n: "판관비", v: S, c: F4C.g }], { f: bf }), `${sw(F4C.y, "매출총이익")} · ${sw(F4C.g, "판관비")}`);
    // 영업이익 브릿지: 올해 누적 vs 작년 같은 분기 누적 = 매출 증가(작년 GPM) + GPM 변화 + 판관비
    const yy = Q[j].slice(0, 2), cur = all.filter((k) => k.startsWith(yy + ".") && k <= Q[j]), old = cur.map(ago);
    const ok = [...cur, ...old].every((k) => at(k, "rev") != null && at(k, "op") != null && at(k, "gp") != null);
    let b4 = "";
    if (ok && cur.length && !ann) {  // 브릿지는 분기 보기에서만 (올해 누적 vs 작년 누적)
      const sum = (ks, f) => ks.reduce((a, k) => a + at(k, f), 0), R0 = sum(old, "rev"), R1 = sum(cur, "rev"), G0 = sum(old, "gp"), G1 = sum(cur, "gp"), O0 = sum(old, "op"), O1 = sum(cur, "op");
      const eR = (R1 - R0) * (G0 / R0), eG = G1 - (R1 * G0) / R0, eS = -((G1 - O1) - (G0 - O0)), nq = cur.length;
      b4 = qp(`영업이익 브릿지 <span class="src">(${unit} · ${nq}분기 누적)</span>`, `작년 ${nq === 1 ? "1분기" : `${nq}분기 누적`} ${T(O0)} → 올해 ${T(O1)} (<b>${sg(O1 - O0)}</b>) · 매출 증가 (작년 GPM) ${sg(eR)}, GPM 변화 ${sg(eG)}, 판관비 ${sg(eS)}`,
        f4Fall([[["작년 누적", "영업이익"], O0, true], [["매출 증가", "(작년 GPM)"], eR], [["GPM 변화"], eG], [["판관비"], eS], [["올해 누적", "영업이익"], O1, true]], bf),
        `<span class="src">매출 증가 효과 = 매출 증감 × 작년 GPM · GPM 변화 효과 = 올해 매출 × (올해 GPM − 작년 GPM) · 판관비 효과 = −(판관비 증감) · 넷을 더하면 영업이익 증감과 같음</span>`);
    }
    h += `<details class="card" style="margin-top:8px"><summary class="chart-title" style="margin-top:0"><b>💸 ${esc(nm)} 비용 구조: ${L[j]} 매출원가율 ${n(COGS[j], 1)}%, 판관비율 ${n(SGR[j], 1)}%, 판관비 ${T(S[j])}</b></summary><div class="qgrid" style="margin-top:6px">${b1}${b2}${b3}${b4}</div>
      <div class="note src">판관비 = 매출총이익 − 영업이익 (계산 · 기타 영업 손익이 영업이익에 들어가는 회사는 조금 다를 수 있음) · 매출원가율 = 100 − GPM</div></details>`;
  }
  return `<div class="f4w">${h}${invHTML(d)}</div>`;
}
/* ---------- 🧭 메모리 공부 순서 6가지 (사용자 11/26 스탁이지 노트: "먼저 오는 숫자 = 주가 → 메모리 값 → 이익률 → 맨 끝이 재고·리포트 내림 · 분기마다 이 순서로 한 장")
   삼성전자·SK하이닉스·마이크론 상세 (📊 실적 카드 바로 아래) + 🏭 산업 탭 💾 반도체 맨 위 (①② · ③~⑥ 은 종목으로 가는 링크)
   ① 점유율·바뀐 점 · ⑤ 투자 끝나는 날 = keychart.yaml mem (사업보고서·공시 원문을 읽고 손으로) · ② 값 속도 ③ 재고 ④ 이익률 ⑤ 투자÷영업현금 ⑥ 목표가 내림 = 자동 계산 ---------- */
const memRow = (no, t, one, body) => `<details class="fvt" style="border-top:1px solid var(--border);padding:8px 0"><summary style="cursor:pointer"><b>${no} ${t}</b><div class="src" style="margin-top:2px;line-height:1.5">${one}</div></summary>${body}</details>`;
const memKid = (t) => `<div class="kidbox" style="margin-top:6px">🐣 ${t}</div>`;
const memBox = (svg) => (svg ? `<div style="max-width:680px;margin-top:6px">${svg}</div>` : "");
// ① 사업보고서 점유율 (codes 여럿이면 D램만 나란히)
function memShare(codes) {
  const S = KEYC?.mem?.share || {}, has = codes.filter((c) => S[c]?.dram), nm = (c) => DASH.stocks.find((s) => s.code === c)?.name || c;
  if (!has.length) return memRow("①", "사업보고서 점유율", esc(S[codes[0]]?.none || "자료 없음"), "");
  const one = has.map((c) => { const s = S[c], L = s.dram.length - 1; return `${codes.length > 1 ? `${esc(nm(c))} ` : ""}D램 ${s.q[L - 2]}년 ${n(s.dram[L - 2], 1)}% → ${s.q[L - 1]}년 ${n(s.dram[L - 1], 1)}% → ${s.q[L]} <b>${n(s.dram[L], 1)}%</b>`; }).join(" · ");
  const q = S[has[0]].q, col = ["var(--s1)", "var(--s2)", "var(--s3)"];
  const lines = has.length > 1 ? has.map((c, i) => ({ n: `${nm(c)} D램`, v: S[c].dram, col: col[i], lab: i ? "below" : "above" }))
    : [{ n: "D램", v: S[has[0]].dram, col: col[0] }, ...(S[has[0]].nand ? [{ n: "낸드", v: S[has[0]].nand, col: col[1], lab: "below" }] : [])];
  const words = (c) => { const w = S[c].words; return w ? `<div class="note" style="margin-top:6px"><b>보고서 글에 나온 횟수</b>${has.length > 1 ? ` (${esc(nm(c))})` : ""}: HBM ${w.q.map((y, i) => `${y}년 ${w.HBM[i]}`).join(" → ")} · AI ${w.q.map((y, i) => `${y}년 ${w.AI[i]}`).join(" → ")}${S[c].wnote ? `<br>👉 ${esc(S[c].wnote)}` : ""}</div>` : ""; };
  return memRow("①", "사업보고서 점유율 — 해마다 나란히", one,
    memBox(lineChart({ t: `D램${has.length > 1 ? "" : "·낸드"} 세계 점유율 (회사가 보고서에 적은 숫자, %)`, labels: q, tick: (i) => (i % 2 === 0 || i === q.length - 1 ? q[i].replace(" 상반기", "상") : ""), fl: (v) => `${n(v, 0)}%`, s: lines }))
    + has.map((c) => `<ul class="irl" style="margin-top:6px">${(S[c].note || []).map((x) => `<li>${has.length > 1 ? `<b>${esc(nm(c))}</b> ` : ""}${esc(x)}</li>`).join("")}</ul>${words(c)}`).join("")
    + memKid("한 해 보고서만 읽으면 자랑 글처럼 보여요. 그런데 해마다 같은 표를 나란히 놓으면 <b>몇 년째 제자리던 숫자가 움직인 해</b>가 눈에 띄어요. 그게 회사 사정이 진짜 바뀐 때예요. 마지막 칸(올해 숫자)은 아직 한 해가 다 안 끝난 숫자라 다음 보고서에서 다시 확인해요.")
    + `<div class="note src">${has.map((c) => esc(S[c].src)).join(" · ")} · ${esc(KEYC.mem.read || "")} 에 원문을 읽고 적음 · 회사마다 조사기관이 달라 두 회사 숫자를 그대로 더하거나 빼면 안 돼요 (방향만 봄)</div>`);
}
// ② D램 값이 오르는 속도 = 관세청 D램 수출 단가의 1년 전 대비 (달마다)
function memPrice() {
  const M = EXP?.tech?.["D램 단가 (천$/kg)"] || {}, L = Object.keys(M).filter((k) => M[k] != null).sort().at(-1);
  if (!L) return "";
  const yo = (m) => (M[m] != null && M[ymAdd(m, -12)] > 0 ? (M[m] / M[ymAdd(m, -12)] - 1) * 100 : null);
  const ms = Array.from({ length: 24 }, (_, i) => ymAdd(L, i - 23)), v = ms.map(yo), ok = v.filter((x) => x != null);
  if (ok.length < 6) return "";
  const pk = v.indexOf(Math.max(...ok)), mo = (m) => `${+m.slice(5)}월`;
  const st = pk === 23 ? "아직 더 빨라지는 중 (이번 달이 가장 빠름)" : v[23] < v[22] ? `<b>${mo(ms[pk])} ${sg(v[pk])} 가 꼭대기 → 느려지는 중</b>` : `${mo(ms[pk])} ${sg(v[pk])} 가 꼭대기 · 이번 달은 다시 조금 빨라짐`;
  return memRow("②", "메모리 값 — 오르는 '속도'", `D램 수출 단가 1년 전 대비: ${ms.slice(-3).map((m, i) => `${mo(m)} ${sg(v[21 + i])}`).join(" → ")} · ${st}`,
    memBox(lineChart({ t: "D램 수출 단가 — 1년 전 같은 달보다 몇 % (달마다)", labels: ms, zero: true, tick: (i) => (i % 3 === 2 ? `${ms[i].slice(2, 4)}.${+ms[i].slice(5)}` : ""), fl: (v2) => `${n(v2, 0)}%`, s: [{ n: "1년 전 대비", v, col: "var(--s1)" }] }))
    + memKid("값이 '오른다'는 건 다 아는 늦은 소식이에요 (주가가 두세 달 먼저 움직여요). 그래서 <b>얼마나 빨리 오르는지</b>를 봐요. 자전거가 여전히 앞으로 가도 페달을 덜 밟기 시작하면 곧 느려지는 것처럼, 오르는 폭이 줄어드는 달이 이어지면 속도가 꺾인 거예요.")
    + `<div class="note src">관세청 D램 수출 금액 ÷ 무게 (HS 8542.32.1010, 천$/kg · 달마다 15일쯤) · 노트의 숫자(8월 +249% · 9월 +248% · 10월 +219%)는 다른 가격표라 수준은 달라도 방향을 같이 봐요 · 매일 현물 가격은 💾 반도체 칸의 D램 현물 가격</div>`);
}
const memQ = (k, a) => { const t = +k.slice(0, 2) * 4 + +k[3] - 1 + a; return `${String(Math.floor(t / 4)).padStart(2, "0")}.${(t % 4) + 1}Q`; };
// ③ 재고 ÷ 한 달 매출 (몇 달 치) + 재고·매출 증가율
function memInv(d) {
  const lq = d.longq || {}, Q = Object.keys(lq).sort().filter((k) => lq[k].inv > 0 && lq[k].rev > 0), mon = (k) => lq[k].inv / (lq[k].rev / 3);
  const kid = memKid("<b>재고 ÷ 한 달 매출</b> = 창고에 쌓인 물건이 '몇 달 치 장사'만큼인지예요. 분기 매출은 석 달 치라서 3으로 나눠 한 달 매출을 만들어요. 예: 창고에 30억 원어치, 한 달에 10억 원어치 팔면 → <b>3달 치</b>. 숫자가 <b>커지면</b> 안 팔려서 쌓이는 중, <b>작아지면</b> 물건이 모자랄 만큼 잘 팔리는 중이에요. 재고는 가장 늦게 움직이는 숫자라서 꼭대기를 맞히는 데는 못 써요. 대신 재고가 가장 많이 쌓였다가 줄기 시작하면 '불황 바닥을 지났구나' 하고 <b>바닥 확인용</b>으로 써요.");
  if (Q.length < 2) return memRow("③", "재고 — 직접 나누기 (몇 달 치)", "재고 숫자를 받는 중이에요 (한국 = 서버 갱신이 몇 번 돌면 2015년부터 · 미국 = SEC 자료를 받은 뒤)", kid);
  const L = Q.at(-1), yo = (k, f) => (lq[memQ(k, -4)]?.[f] > 0 && lq[k]?.[f] != null ? (lq[k][f] / lq[memQ(k, -4)][f] - 1) * 100 : null), v = Q.map(mon), mx = Q[v.indexOf(Math.max(...v))];
  return memRow("③", "재고 — 직접 나누기 (몇 달 치)", `${Q.slice(-3).map((k) => `${k} ${n(mon(k), 1)}달`).join(" → ")}${yo(L, "inv") != null ? ` · 재고 ${sg(yo(L, "inv"))} · 매출 ${sg(yo(L, "rev"))} (1년 전 대비)` : ""} · 가장 많이 쌓인 때 ${mx} ${n(Math.max(...v), 1)}달`,
    memBox(lineChart({ t: "재고 ÷ 한 달 매출 (몇 달 치)", labels: Q, zero: true, fl: (x) => `${n(x, 1)}달`, s: [{ n: "재고 몇 달 치", v, col: "var(--bad)" }] })) + kid
    + `<div class="note src">분기 말 재고자산 ÷ (분기 매출 ÷ 3) · 재고는 만든 값(원가), 매출은 판 값이라 진짜 달수와는 조금 달라요 — 늘어나는지 줄어드는지 방향만 봐요 · 증가율 그림은 아래 📦 재고 vs 매출 칸</div>`);
}
// ④ 이익률이 전 분기보다 얼마나 덜(더) 오르나
function memOpm(d) {
  const lq = d.longq || {}, Q = Object.keys(lq).sort().filter((k) => lq[k].rev > 0 && lq[k].op != null).slice(-13);
  if (Q.length < 4) return "";
  const o = Q.map((k) => (lq[k].op / lq[k].rev) * 100), dl = o.map((x, i) => (i ? x - o[i - 1] : null)), a = dl.at(-1), b = dl.at(-2);
  const st = a < 0 ? "이익률이 전 분기보다 내려갔어요" : a < b - 0.5 ? "오르긴 하는데 <b>덜 올라요</b> (속도가 줄어듦)" : a > b + 0.5 ? "전 분기보다 <b>더 빨리</b> 올라요" : "비슷한 속도로 올라요";
  return memRow("④", "이익률 — 전 분기보다 얼마나 덜 오르나", `영업이익률 ${Q.slice(-3).map((k, i) => `${k} ${n(o[o.length - 3 + i], 1)}%`).join(" → ")} · 오른 폭 ${sg(b, 1, "%p")} → <b>${sg(a, 1, "%p")}</b> · ${st}`,
    memBox(lineChart({ t: "영업이익률 (선) · 전 분기 대비 변화 (막대)", labels: Q.slice(1), fl: (x) => `${n(x, 0)}%`, fr: (x) => sg(x, 0, "%p"),
      s: [{ n: "전 분기 대비 %p", v: dl.slice(1), col: "var(--s4)", bar: true, right: true }, { n: "영업이익률", v: o.slice(1), col: "var(--ink)" }] }))
    + memKid("이익률 = 100원어치 팔아서 몇 원 남겼나 (분기 영업이익 ÷ 분기 매출). '사상 최대'라는 말은 꼭대기 직전까지 계속 나와요. 그래서 높이보다 <b>오르는 폭</b>을 봐요. 지난 분기에 +10%p 오르다가 이번에 +3%p 만 오르면, 아직 오르고 있어도 힘이 빠지는 중이에요. 막대가 점점 낮아지는지 보세요.")
    + `<div class="note src">분기 영업이익 ÷ 분기 매출 (직접 계산 · ${d.currency === "USD" ? "SEC·야후" : "DART 분기보고서"}) · 막대 = 그 분기 이익률 − 앞 분기 이익률</div>`);
}
// ⑤ 공장: 번 현금 대비 공장에 쓴 돈 (해마다) + 투자 끝나는 날
function memFab(d) {
  const lq = d.longq || {}, Y = {}, F = KEYC?.mem?.fab?.[d.code], us = d.currency === "USD";
  Object.keys(lq).forEach((k) => { const r = lq[k]; if (r.ocf == null || r.capex == null) return; const y = (Y[k.slice(0, 2)] = Y[k.slice(0, 2)] || { o: 0, c: 0, n: 0 }); y.o += r.ocf; y.c += Math.abs(r.capex); y.n++; });
  const ys = Object.keys(Y).sort().filter((y) => Y[y].n === 4 || y === Object.keys(Y).sort().at(-1)), rt = (y) => (Y[y].o > 0 ? (Y[y].c / Y[y].o) * 100 : null), lab = (y) => `${y}년${Y[y].n < 4 ? ` (${Y[y].n}개 분기)` : ""}`;
  const over = ys.filter((y) => Y[y].o <= 0 || rt(y) > 100), fab = Array.isArray(F) ? [...F].sort((a, b) => (a.e < b.e ? -1 : 1)) : [];
  const one = (ys.length ? `${ys.slice(-3).map((y) => `${lab(y)} ${rt(y) == null ? "영업현금 적자" : `${n(rt(y), 0)}%`}`).join(" → ")} · 100% 넘은 해: ${over.length ? over.map((y) => `${y}년`).join("·") : "없음"}` : "현금흐름 숫자가 아직 없어요")
    + (fab.length ? ` · 공시된 공장 ${fab.length}곳 끝나는 날 <b>${fab.map((f) => f.e.slice(0, 7)).join(" · ")}</b>` : "");
  return memRow("⑤", "공장 — 번 돈보다 많이 쓰나 · 투자 끝나는 날", one,
    (ys.length >= 3 ? memBox(lineChart({ t: "유형자산 취득 ÷ 영업현금 (해마다, %)", labels: ys, zero: true, tick: (i) => `'${ys[i]}`, fl: (x) => `${n(x, 0)}%`,
      s: [{ n: "공장·설비에 쓴 돈 ÷ 장사로 번 현금", v: ys.map(rt), col: "var(--s1)", bar: true }, { n: "100% = 번 만큼 다 씀", v: ys.map(() => 100), col: "var(--bad)", nolab: true }] })) : "")
    + (fab.length ? `<ul class="irl" style="margin-top:6px">${fab.map((f) => `<li><b>${esc(f.t)}</b> ${esc(f.amt)} · ${esc(f.s)} ~ <b>${esc(f.e)}</b> (끝나는 날) <span class="src">${esc(f.d)} 공시</span> <a href="${esc(f.u)}" target="_blank" rel="noopener">원문</a></li>`).join("")}</ul>` : F?.none ? `<div class="note" style="margin-top:6px">${esc(F.none)}</div>` : "")
    + memKid("<b>유형자산 취득 ÷ 영업현금</b> = 장사해서 번 현금 100원 가운데 공장·기계에 몇 원을 썼나예요. 100% 를 넘으면 <b>번 돈보다 더 많이 쓴 해</b>라서 빚을 내거나 모아 둔 돈을 헐어야 해요. 메모리 회사는 그런 해가 대개 불황이었어요. <b>투자 끝나는 날</b>은 새 공장이 다 지어지는 날이에요. 그날부터 물건이 훨씬 많이 나와요. 식당이 2호점·3호점을 한꺼번에 열면 손님 수는 그대로인데 자리만 늘어 값을 내려야 하는 것처럼, 공장이 끝나는 때가 몰리면 물건이 넘쳐 값이 떨어지기 쉬워요. 그래서 그 날짜를 달력에 미리 적어 둬요.")
    + `<div class="note src">현금흐름표 유형자산 취득 ÷ 영업활동 현금흐름 (${us ? "SEC·야후" : "DART"} 분기 합) · 투자 기간 = 신규시설투자 공시 '4. 투자기간' (예정일이라 바뀔 수 있음) · 끝나는 날은 건물 기준이라 실제로 물건이 나오는 때와는 차이가 있어요</div>`);
}
// ⑥ 리포트: 목표가 내림이 몰렸나 (같은 증권사의 앞 리포트 목표가와 비교)
async function memRep(d) {
  const R = ((await repAllGet()).rows || []).filter((r) => r[1] === d.code && r[4] > 0).sort((a, b) => (a[0] < b[0] ? -1 : 1)), last = {}, by = {};
  for (const r of R) { const p = last[r[6]]; last[r[6]] = r[4]; if (p == null) continue; const b = (by[r[0].slice(0, 7)] = by[r[0].slice(0, 7)] || [0, 0, 0]); b[r[4] > p ? 0 : r[4] < p ? 1 : 2]++; }
  const ms = Object.keys(by).sort().slice(-6), tot = (m) => by[m][0] + by[m][1] + by[m][2], dn = (m) => (by[m][1] / tot(m)) * 100;
  const kid = memKid("목표가를 올리는 리포트는 주가가 오른 <b>뒤에</b> 따라 나와요. 그래서 '올림이 많다'는 건 새 소식이 아니에요. 반대로 한 달에 나온 리포트 10개 가운데 3개 넘게 목표가를 <b>내리면</b>, 그때부터 바닥 쪽 숫자(재고가 꼭대기인지 · 이익률이 바닥인지)를 같이 보기 시작해요.");
  if (!ms.length) return memRow("⑥", "리포트 — 목표가 내림이 몰렸나", d.currency === "USD" ? "한경 리포트는 한국 종목만 있어요 → 미국 종목은 아직 세지 못해요" : "목표가를 앞 리포트와 비교할 수 있는 리포트가 아직 없어요", kid);
  const hot = ms.filter((m) => tot(m) >= 5 && dn(m) >= 30);
  return memRow("⑥", "리포트 — 목표가 내림이 몰렸나", `${ms.slice(-3).map((m) => `${+m.slice(5)}월 내림 ${by[m][1]}/${tot(m)}개 (${n(dn(m), 0)}%)`).join(" → ")} · ${hot.length ? `<b style="color:var(--warn-ink)">⚠ 내림 30% 넘은 달: ${hot.map((m) => `${+m.slice(5)}월`).join("·")}</b>` : ms.slice(-3).every((m) => tot(m) < 5) ? "한 달에 비교할 리포트가 5개도 안 돼서 아직 판단하기 어려워요 (공개 리포트만 셈)" : "내림이 30% 넘게 몰린 달 없음"}`,
    `<table class="tbl" style="margin-top:6px"><tr><th style="text-align:left">달</th><th>올림</th><th>내림</th><th>그대로</th><th>내림 비율</th></tr>${ms.map((m) => `<tr><td style="text-align:left">${m.slice(2, 4)}.${+m.slice(5)}</td><td>${by[m][0]}</td><td>${by[m][1]}</td><td>${by[m][2]}</td><td><b>${n(dn(m), 0)}%</b></td></tr>`).join("")}</table>` + kid
    + `<div class="note src">한경 컨센서스 공개 기업 리포트 최근 6개월 · 같은 증권사의 바로 앞 리포트 목표가와 비교 (그 증권사의 첫 리포트는 셈에서 뺌) · 리포트 5개 미만인 달은 ⚠ 를 안 붙임</div>`);
}
async function memHTML(d) {
  await keyLoad();
  if (!(KEYC?.mem?.codes || []).includes(d.code)) return "";
  return `<details class="card" open style="margin-top:8px"><summary class="chart-title" style="margin-top:0"><b>🧭 ${esc(d.name || d.code)} 메모리 공부 순서 6가지</b> <span class="src">먼저 움직이는 숫자부터: 주가 → 메모리 값 → 이익률 → 재고·리포트 내림 · 줄을 누르면 그림과 쉬운 설명</span></summary>
    ${memShare([d.code])}${memPrice()}${memInv(d)}${memOpm(d)}${memFab(d)}${await memRep(d)}
    <div class="note src">순서는 스탁이지 커뮤니티 노트 '메모리 공부하는 순서' (사용자 전달 11/26) · 번호는 노트 순서 그대로 · 숫자 확인용이고 매수·매도 추천이 아니에요</div></details>`;
}
// 🏭 산업 탭 💾 반도체 맨 위: ①(두 회사 나란히) ② + 종목별 ③~⑥ 으로 가는 링크
function memIndHTML() {
  const C = KEYC?.mem?.codes || [];
  if (!C.length) return "";
  return `<div class="card" id="kc-mem"><div class="chart-title" style="margin-top:0"><b>🧭 메모리 공부 순서 6가지</b> <span class="src">먼저 움직이는 숫자부터: 주가 → 메모리 값 → 이익률 → 재고·리포트 내림</span></div>
    ${memShare(C)}${memPrice()}
    <div class="note" style="margin-top:8px">③ 재고 몇 달 치 · ④ 이익률 속도 · ⑤ 공장 투자 · ⑥ 목표가 내림은 종목마다 달라요 → ${C.map((c) => `<a href="#stock/${esc(c)}">${esc(DASH.stocks.find((s) => s.code === c)?.name || c)}</a>`).join(" · ")} 상세 맨 위 🧭 칸</div></div>`;
}
// 📦 재고자산 vs 매출 증가율 (사용자 11/26 코스맥스 그림: "재고자산만 한 분기 뒤로 민 게 센스 있다 · 제조업은 재고가 중요, 매출이 같이 느는지 → 모든 종목")
//   재고 선은 한 분기 뒤 자리에 그림 = '지난 분기 말 재고 증가율' 과 '이번 분기 매출 증가율' 이 같은 자리 → 재고 선의 맨 끝 점은 다음 분기 자리 (매출은 아직 없음)
//   longq.inv = 분기 말 재고자산 (한국 DART 재무상태표 · 미국 SEC InventoryNet + 야후). 재고가 없는 회사(인터넷·증권 등)는 안 나옴
function invHTML(d) {
  const lq = d.longq || {}, Q = Object.keys(lq).sort(), sh = (k, a) => { const t = +k.slice(0, 2) * 4 + +k[3] - 1 + a; return `${String(Math.floor(t / 4)).padStart(2, "0")}.${(t % 4) + 1}Q`; };
  const yo = (k, f) => { const a = lq[k]?.[f], b = lq[sh(k, -4)]?.[f]; return a != null && b > 0 ? (a / b - 1) * 100 : null; };
  const iv = Q.filter((k) => yo(k, "inv") != null), rv = Q.filter((k) => yo(k, "rev") != null);
  if (iv.length < 3 || !rv.length) return "";
  const li = iv.at(-1), ri = rv.at(-1), lab = [];
  for (let k = sh(iv[0], 1), end = sh(li, 1) > ri ? sh(li, 1) : ri; k <= end; k = sh(k, 1)) lab.push(k);
  const cl = (v) => (v == null ? null : Math.min(300, v)), a = yo(li, "inv"), b = yo(ri, "rev"), us = d.currency === "USD";
  const T = us ? (v) => `${n(v / 100, Math.abs(v) >= 1e4 ? 0 : 1)}억$` : (v) => (Math.abs(v) >= 1e4 ? `${n(v / 1e4, 2)}조` : `${n(v, 0)}억`);
  const msg = a - b > 10 ? "재고가 매출보다 빨리 늘고 있어요" : a - b < -10 ? "매출이 재고보다 빨리 늘고 있어요" : "재고와 매출이 비슷하게 움직여요";
  return `<details class="card" style="margin-top:8px"><summary class="chart-title" style="margin-top:0"><b>📦 ${esc(d.name || d.code)} 재고 vs 매출: ${li} 말 재고 ${sg(a)}, ${ri} 매출 ${sg(b)}</b> <span class="src">1년 전 같은 분기 대비 · ${msg}</span></summary>
    <div style="max-width:680px;margin-top:6px">${lineChart({ t: "재고자산·매출 증가율 (1년 전 같은 분기 대비)", labels: lab, zero: true, fl: (v) => `${n(v, 0)}%`,
      s: [{ n: "재고자산 (한 분기 뒤로 밀어 그림)", v: lab.map((k) => cl(yo(sh(k, -1), "inv"))), col: "var(--bad)" }, { n: "매출", v: lab.map((k) => cl(yo(k, "rev"))), col: "var(--ink)", lab: "below" }] })}
      ${(() => { const mq = Q.filter((k) => lq[k].inv > 0 && lq[k].rev > 0); return mq.length >= 3 ? lineChart({ t: "재고 ÷ 한 달 매출 (재고가 몇 달 치 매출만큼인지)", labels: mq, zero: true, fl: (v) => `${n(v, 1)}달`, s: [{ n: "재고 몇 달 치", v: mq.map((k) => lq[k].inv / (lq[k].rev / 3)), col: "var(--s2)" }], kid: "창고에 쌓인 물건 ÷ 한 달에 파는 금액이에요. 숫자가 커지면 안 팔려 쌓이는 중, 작아지면 잘 팔려 줄어드는 중이에요." }) : ""; })()}</div>
    <div class="kidbox" style="margin-top:6px">🐣 빨간 선(재고)은 일부러 한 분기 뒤로 밀어 그렸어요. 그래서 <b>지난 분기 말에 쌓은 재고</b>와 <b>이번 분기 매출</b>이 같은 자리에 와요. 빨간 선이 먼저 오르고 검은 선(매출)이 따라 오르면 "팔 물건을 미리 쌓았고 실제로 팔렸다"는 뜻이에요. 빨간 선만 오르고 검은 선이 안 따라오면 안 팔린 물건이 쌓이는 것일 수 있어요. 빨간 선의 맨 끝 점은 다음 분기 자리예요 (매출은 아직 안 나옴).</div>
    <div class="note src">재고자산 ${li} 말 ${T(lq[li].inv)} (1년 전 ${T(lq[sh(li, -4)].inv)}) · ${us ? "SEC·야후 분기 재무상태표" : "DART 분기·반기·사업보고서 재무상태표 (연결)"} · 증가율 300% 넘는 칸은 300% 로 자름 · 주문받아 만드는 회사(ODM·수주업)는 재고가 수주를 먼저 보여 주고, 만들어 두고 파는 회사(반도체 등)는 재고가 늘면 부담일 수 있어요 · 매수·매도 추천 아님</div></details>`;
}
// 📉 5년 주가 & 고점 대비 하락률 (사용자 11/13 '엔비디아, 고점 대비 -30% 하락' 그림처럼 전 종목 상세 · 매일 자동) — data/ohlc/{코드}.json dd ← collector/ohlc.py dd5
// 위 = 일봉 종가 (고점보다 20% 넘게 빠진 날은 빨강) · 아래 = 고점 대비 % (분홍) · 빨간 점선 = 지금 수준 · 고점 = 그날까지 가장 높은 종가 (5년 전 고점 pk0 포함)
function ddHTML(code) {
  const D = OHLC[code]?.dd, cur = (DASH.stocks.find((x) => x.code === code) || {}).currency;
  if (!D?.c?.length || D.c.length < 120) return "";
  const N = D.c.length, P = [], yrs = Math.max(1, Math.round((new Date(`20${D.t[N - 1]}`) - new Date(`20${D.t[0]}`)) / (365.25 * 864e5)));  // 11/22 5년 → 10년
  let mx = D.pk0 || 0, mt = D.pk0 ? `${yrs}년 전` : D.t[0];
  D.c.forEach((v, i) => { if (v >= mx) { mx = v; mt = D.t[i]; } P.push({ t: D.t[i], v, mx, mt, dd: (v / mx - 1) * 100 }); });
  // 하락 구간 = 고점에서 내려와 새 고점을 찍을 때까지 · 그중 바닥이 -20% 넘게 빠진 것만
  const ep = [];
  let e = null;
  P.forEach((p, i) => { if (p.dd < 0) { if (!e) e = { lo: i, st: i }; if (p.dd < P[e.lo].dd) e.lo = i; } else if (e) { e.back = i; ep.push(e); e = null; } });
  if (e) ep.push(e);
  const big = ep.filter((x) => P[x.lo].dd <= -20), L = P[N - 1], live = e && e === big.at(-1) ? e : null;
  const mon = (a, b) => { const f = (s) => new Date(`20${s}T00:00:00`); return Math.round((f(b) - f(a)) / (30.44 * 864e5)); };
  const ym = (t) => `${t.slice(0, 2)}.${+t.slice(3, 5)}`, F = (v) => money(v, cur);
  const W = 640, x0 = 44, x1 = 584, pt = 12, pb = 158, dt = 176, db = 286, X = (i) => x0 + ((x1 - x0) * i) / (N - 1);
  const W2 = D.w200 || [], w2v = W2.filter((v) => v > 0), vmin = Math.min(...D.c, ...w2v), vmax = Math.max(...D.c, ...w2v), Yp = (v) => pb - ((v - vmin) / (vmax - vmin || 1)) * (pb - pt);
  const lo = Math.min(-20, Math.floor(Math.min(...P.map((p) => p.dd)) / 20) * 20), Yd = (v) => dt + (v / lo) * (db - dt);
  let g = "";
  const step = [1, 2, 5].map((k) => k * 10 ** Math.floor(Math.log10((vmax - vmin) / 4 || 1))).find((s) => (vmax - vmin) / s <= 5) || 10 ** Math.ceil(Math.log10((vmax - vmin) / 4 || 1));
  for (let v = Math.ceil(vmin / step) * step; v <= vmax; v += step) g += `<line x1="${x0}" x2="${x1}" y1="${Yp(v)}" y2="${Yp(v)}" stroke="var(--grid)"/><text x="${x1 + 4}" y="${Yp(v) + 4}" class="qx">${n(v, cur === "USD" && step < 1 ? 1 : 0)}</text>`;
  for (let v = 0; v >= lo; v -= 20) g += `<line x1="${x0}" x2="${x1}" y1="${Yd(v)}" y2="${Yd(v)}" stroke="${v ? "var(--grid)" : "var(--ink-2)"}"/><text x="${x0 - 4}" y="${Yd(v) + 4}" text-anchor="end" class="qx">${v}%</text>`;
  P.forEach((p, i) => { if (i && p.t.slice(0, 2) !== P[i - 1].t.slice(0, 2)) g += `<line x1="${X(i)}" x2="${X(i)}" y1="${pt}" y2="${db}" stroke="var(--grid)" stroke-dasharray="3 4"/><text x="${X(i)}" y="${db + 15}" text-anchor="middle" class="qx">${p.t.slice(0, 2)}.1</text>`; });
  // 주가 선: 빨강(-20% 넘게 빠진 날)·검정 구간을 따로 이어 그림
  let run = [], red = P[0].dd <= -20;
  const flush = () => { if (run.length > 1) g += `<path d="${run.map(([x, y], j) => `${j ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("")}" fill="none" stroke="${red ? "var(--bad)" : "var(--ink)"}" stroke-width="${red ? 3 : 1.6}" stroke-linejoin="round"/>`; };
  P.forEach((p, i) => { const r = p.dd <= -20, pt2 = [X(i), Yp(p.v)]; if (r !== red) { run.push(pt2); flush(); run = [run.at(-1)]; red = r; } else run.push(pt2); });
  flush();
  // 파랑 = 200주선 (사용자 11/22 '엔비디아 4년 주기 하락' 그림 · 대형 우량주 침체 방어선)
  if (w2v.length) g += `<path d="${W2.map((v, i) => (v > 0 ? `${W2[i - 1] > 0 ? "L" : "M"}${X(i).toFixed(1)},${Yp(v).toFixed(1)}` : "")).join("")}" fill="none" stroke="#2f6db5" stroke-width="2"/>`;
  const ddPath = P.map((p, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Yd(p.dd).toFixed(1)}`).join("");
  g += `<path d="${ddPath}L${X(N - 1)},${Yd(0)}L${X(0)},${Yd(0)}Z" fill="var(--bad)" fill-opacity=".22"/><path d="${ddPath}" fill="none" stroke="var(--ink)" stroke-width="1.2"/>`;
  if (L.dd <= -5) g += `<line x1="${x0}" x2="${x1}" y1="${Yd(L.dd)}" y2="${Yd(L.dd)}" stroke="var(--bad)" stroke-width="1.5" stroke-dasharray="7 4"/>`;
  // 바닥 숫자: 지금 먼저, 그다음 깊은 순 · 옆 글자와 46px 안이면 뺌
  const lab = [], put = (i, t) => { if (lab.some((x) => Math.abs(x - X(i)) < 56)) return; lab.push(X(i)); g += `<text x="${Math.min(x1 - 4, Math.max(x0 + 22, X(i)))}" y="${Math.min(db + 2, Yd(P[i].dd) + 17)}" text-anchor="middle" class="qv b" style="fill:var(--bad);font-size:16px;paint-order:stroke;stroke:var(--surface);stroke-width:3px">${t}</text>`; };
  if (L.dd <= -5) put(N - 1, `${n(L.dd, 0)}%`);
  [...big].filter((x) => x !== live).sort((a, b) => P[a.lo].dd - P[b.lo].dd).forEach((x) => put(x.lo, `${n(P[x.lo].dd, 0)}%`));
  g += `<circle cx="${X(N - 1)}" cy="${Yp(L.v)}" r="3.5" fill="${L.dd <= -20 ? "var(--bad)" : "var(--ink)"}"/>`;
  // 🗒 큰 하락·고점 때 무슨 일 (사용자 11/22 '엔비디아 4년 주기 하락' 그림: 바닥마다 연도 + 사건 · 고점 때 오른 이유는 아래 표에 링크) ← keychart.yaml ddev {코드: [{d, s 그림 글, t 표 글, hi: 1 = 고점, u}]}
  const EV = (KEYC?.ddev?.[code] || []).map((v) => ({ ...v, k: String(v.d).slice(2) })), pkT = (x) => (/년 전$/.test(P[x.lo].mt) ? D.t[0] : P[x.lo].mt);
  const days = (a, b) => Math.abs(new Date(`20${a}`) - new Date(`20${b}`)) / 864e5;
  // 종목 메모가 없으면 🌐 시장 전체 키워드 (ddev._mkt: 바닥 날짜가 a~b 안 · mk = US/KR) — 모든 종목에 '그때 왜 빠졌나' 한 줄 (사용자 11/23)
  const MK = cur === "USD" ? "US" : "KR", mkt = (t) => (KEYC?.ddev?._mkt || []).find((m) => m.mk === MK && t >= String(m.a).slice(2) && t <= String(m.b).slice(2));
  const loEv = (x) => EV.find((v) => !v.hi && !v.memo && v.k >= pkT(x) && v.k <= (x.back != null ? P[x.back].t : "99")) || ((m) => m && { s: m.s, t: `🌐 시장 전체: ${m.t}`, mk: 1 })(mkt(P[x.lo].t));
  const hiEv = (x) => EV.find((v) => v.hi && days(v.k, pkT(x)) <= 45);
  const cl = [];
  [...(live ? [live] : []), ...[...big].filter((x) => x !== live).sort((a, b) => P[a.lo].dd - P[b.lo].dd)].forEach((x) => {  // 지금 먼저, 그다음 깊은 순 · 옆 글과 92px 안이면 그림엔 빼고 표에만
    const v = loEv(x), cx = Math.min(x1 - 56, Math.max(x0 + 56, X(x.lo)));  // 휴대폰에선 그림이 반쯤 줄어서 글씨를 크게 (19·14px ≈ 화면 10·8px)
    if (!v?.s || cl.some((c) => Math.abs(c - cx) < 124)) return;
    cl.push(cx);
    // 위 주가 칸의 빈자리에 (사용자 그림처럼): 그때 주가가 칸 아래쪽이면 선 위로, 위쪽이면 선 아래로 — 아래 분홍 칸의 % 숫자와 안 겹치게
    const ls = [`20${P[x.lo].t.slice(0, 2)}`, ...String(v.s).split(" · ").slice(0, 2)], bh = 19 + (ls.length - 1) * 16 + 4, py = Yp(P[x.lo].v);
    const y0 = py > (pt + pb) / 2 ? Math.max(pt + 18, py - 14 - bh + 19) : Math.min(pb - bh + 19, py + 30);
    g += ls.map((s, j) => `<text x="${cx}" y="${y0 + (j ? 4 + j * 16 : 0)}" text-anchor="middle" class="qv b" style="fill:var(--bad-ink);font-size:${j ? 14 : 19}px;paint-order:stroke;stroke:var(--surface);stroke-width:4px">${esc(s)}</text>`).join("");
  });
  // 🛡 200주선 + 주봉 RSI 과매도 신호 (ohlc.py w200_rsi · 사용자 11/23 엔비디아 '과거 주요 지지 구간' 그림의 초록 동그라미)
  const SG = (D.sig || []).map((s) => ({ ...s, i: D.t.findIndex((t) => t >= s.t) })).filter((s) => s.i >= 0);
  SG.forEach((s) => { g += `<circle cx="${X(s.i)}" cy="${Yp(P[s.i].v)}" r="12" fill="var(--good)" fill-opacity=".18" stroke="var(--good)" stroke-width="2.5"/>`; });
  // 👆 누르면 그 날 날짜·주가·고점 대비 (사용자 11/28 "클릭하면 날짜 볼 수 있게") — 10년 일봉이라 칸은 500개 안쪽으로 묶음
  const tk = Math.ceil(N / 500);
  g += tipCols(X, ((x1 - x0) / (N - 1)) * tk, pt, db, P.map((p, i) => (i % tk && i !== N - 1 ? "" : `20${p.t}\n주가 ${F(p.v)}\n고점 대비 ${n(p.dd, 1)}%${W2[i] > 0 ? `\n200주선 ${F(W2[i])}` : ""}`)));
  const past = big.filter((x) => x !== live), deeper = past.filter((x) => P[x.lo].dd < L.dd), nm = DASH.stocks.find((x) => x.code === code)?.name || code;
  // 🔎 그때 기사 (메모 없는 칸): 구글 뉴스 그 기간 검색 — 고점은 앞 30일, 바닥은 앞 30일 (사건은 그 전에 일어남)
  const md = (t, dd) => { const x = new Date(new Date(`20${t}T12:00:00Z`).getTime() + dd * 864e5); return `${x.getUTCMonth() + 1}/${x.getUTCDate()}/${x.getUTCFullYear()}`; };
  const news = (t) => `<a href="https://www.google.com/search?tbm=nws&q=${encodeURIComponent(nm + " 주가")}&tbs=cdr:1,cd_min:${md(t, -30)},cd_max:${md(t, 3)}" target="_blank" rel="noopener">🔎 그때 기사</a>`;
  const why = (v, t) => (v ? `${esc(v.t || v.s)}${v.u ? ` <a href="${esc(v.u)}" target="_blank" rel="noopener">↗</a>` : ""} <span class="src">${news(t)}</span>` : `<span class="src">메모 없음 · ${news(t)}</span>`);
  // 한 구간 = 두 줄: ① 고점 · 바닥 · 걸린 기간 · 회복 (숫자) ② 📈 오른 이유 · 📉 내린 이유 (글 + 링크) — 휴대폰에서 옆으로 안 밀어도 되게
  const rows = [...big].reverse().map((x) => { const pt0 = pkT(x), old = /년 전$/.test(P[x.lo].mt);
    return `<tr style="border-top:2px solid var(--grid)"><td>${old ? esc(P[x.lo].mt) : esc(pt0.replaceAll("-", "."))} <span class="src">${F(P[x.lo].mx)}</span></td>
      <td>${esc(P[x.lo].t.replaceAll("-", "."))} <b style="color:var(--bad-ink)">${n(P[x.lo].dd, 0)}%</b></td><td>${old ? "-" : `${mon(pt0, P[x.lo].t)}개월`}</td><td>${x.back != null ? `${mon(P[x.lo].t, P[x.back].t)}개월` : "<b>진행 중</b>"}</td></tr>
      <tr><td colspan="4" style="text-align:left;font-size:13px;padding-bottom:8px">${old ? "" : `📈 ${why(hiEv(x), pt0)}<br>`}📉 ${why(loEv(x), P[x.lo].t)}</td></tr>`; }).join("");
  const li = [`지금 <b style="color:var(--bad-ink)">고점 대비 ${pct(L.dd, 1)}</b> · 고점 ${F(L.mx)} (${esc(L.mt)} 종가) → ${F(L.v)} (${esc(L.t)})${L.dd > -1 ? " — 거의 고점" : ""}${w2v.length && W2[N - 1] > 0 ? ` · 200주선 ${F(W2[N - 1])} 대비 <b>${pct((L.v / W2[N - 1] - 1) * 100, 1, true)}</b>` : ""}${D.wrsi != null ? ` · 주봉 RSI <b${D.wrsi <= 30 ? ' style="color:var(--good-ink)"' : ""}>${n(D.wrsi, 1)}</b>` : ""}`,
    ...EV.filter((v) => v.memo).map((v) => `🗣 ${esc(v.t)}${v.src ? ` <span class="src">(${esc(v.src)})</span>` : ""}`),
    past.length ? "" : `지난 ${yrs}년 20% 넘게 빠진 적 없음`,
    live ? `이번 하락: ${/년 전$/.test(P[live.lo].mt) ? `${yrs}년보다 전 고점부터` : `${esc(P[live.lo].mt)} 고점 뒤 ${mon(P[live.lo].mt, L.t)}개월`} · 바닥 ${n(P[live.lo].dd, 1)}% (${esc(P[live.lo].t)})${past.length ? ` · 지금보다 깊었던 적 ${deeper.length ? deeper.map((x) => `${ym(P[x.lo].t)} ${n(P[x.lo].dd, 0)}%`).join(" · ") : `없음 (${yrs}년 중 가장 깊음)`}` : ""}` : ""].filter(Boolean);
  return `<details class="fvt" open><summary class="chart-title"><b>📉 ${yrs}년 주가 & 고점 대비 하락률</b> <span class="src">지금 ${pct(L.dd, 1)} · 매일 자동 · 눌러서 접기</span></summary>
    <svg viewBox="0 0 ${W} ${db + 22}" role="img" aria-label="${yrs}년 주가와 고점 대비 하락률">${g}</svg>
    <div class="src">👆 그림을 누르면(마우스를 올리면) 그 날 날짜·주가·고점 대비 · <span style="color:var(--ink)">━</span> 일봉 종가 ·<span style="color:var(--bad)">━</span> 고점보다 20% 넘게 빠져 있던 날${w2v.length ? ' · <span style="color:#2f6db5">━</span> 200주선 (약 4년 평균 · 대형 우량주 침체 방어선)' : ""} · 아래 분홍 = 고점 대비 % · <span style="color:var(--bad)">┅</span> 지금 수준 · 빨간 숫자 = 하락 구간 바닥</div>
    <ul class="irl" style="margin-top:6px">${li.map((x) => `<li>${x}</li>`).join("")}</ul>
    ${rows ? `<div class="chart-title" style="margin-top:8px"><b>🗒 20% 넘게 빠진 ${big.length}번 — 고점 때 왜 올랐고, 바닥까지 왜 내렸나</b> <span class="src">최신이 위 · 메모 = config/keychart.yaml ddev · 🔎 = 그 기간 구글 뉴스</span></div>
    <div class="tbl-wrap"><table class="compact"><thead><tr><th>고점 (종가)</th><th>바닥 (고점 대비)</th><th>고점→바닥</th><th>고점 회복</th></tr></thead><tbody>${rows}</tbody></table></div>` : ""}
    ${SG.length ? `<div class="chart-title" style="margin-top:8px"><b>🛡 200주선 + 주봉 RSI 과매도 신호 ${SG.length}번</b> <span class="src">초록 동그라미 · 주봉 종가가 200주선 ±10% 안 + 주봉 RSI(14) 35 아래 · 신호 첫 주 종가 기준</span></div>
    <div class="tbl-wrap"><table class="compact"><thead><tr><th>신호 주</th><th>200주선 대비 · RSI</th><th>그 뒤 1년 안<br>더 빠진 폭</th><th>반년 뒤</th><th>1년 뒤</th></tr></thead><tbody>
    ${[...SG].reverse().map((s) => `<tr><td>${esc(s.t.replaceAll("-", "."))}${s.r26 == null ? ' <b class="src">지금</b>' : ""}</td><td>${pct(s.gap, 1, true)} · ${n(s.rsi, 1)}</td><td${s.low <= -20 ? ' style="color:var(--bad-ink);font-weight:700"' : ""}>${pct(s.low, 0)}</td><td>${s.r26 == null ? "-" : pct(s.r26, 0, true)}</td><td>${s.r52 == null ? "-" : pct(s.r52, 0, true)}</td></tr>`).join("")}</tbody></table></div>
    <div class="note src" style="margin-top:2px">200주선(약 4년 평균) 근처에서 주봉 RSI 까지 과매도면 과거에 하락이 자주 멈춘 자리예요. 다만 ${SG.some((s) => s.low <= -20) ? "<b>이 종목도 신호 뒤 20% 넘게 더 빠진 적이 있어요</b> (빨간 칸)" : "신호 뒤 더 빠진 종목도 있어요 (메타 22년 −62%)"} — 바닥이라는 뜻은 아니에요. '더 빠진 폭'이 작고 반년·1년 뒤가 플러스면 지지하고 올라온 것(U자), 더 빠진 폭이 크면 지지가 깨진 것(L자)이에요.</div>` : ""}
    <div class="kidbox" style="margin-top:6px">🐣 그날까지 가장 비쌌던 값(고점)에서 얼마나 내려와 있는지예요. 아래 분홍이 깊을수록 많이 빠진 거예요. 많이 빠졌다고 반드시 오르는 건 아니고, 더 빠질 수도 있어요.</div>
    <div class="note src">고점 = 그날까지 가장 높은 종가 (${yrs}년보다 전 고점 ${D.pk0 ? F(D.pk0) : "없음"} 포함, 장중 고가 아님) · ${cur === "USD" ? "야후 (분할만 반영)" : "네이버 수정주가"} · ${esc(OHLC[code].at || "")}</div></details>`;
}
// 🗓 주요 타임라인 (사용자 11/15 엔비디아 그림 오른쪽처럼 전 종목) — data/timeline.json ← collector/feed.py timeline() · 손으로 넣는 줄 = config/timeline.yaml
let TL = null;
function tlHTML(code) {
  const R = TL?.stocks?.[code] || [];
  if (!R.length) return "";
  const md = (d) => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`, wd = (d) => "일월화수목금토"[new Date(`${d}T12:00:00Z`).getUTCDay()];
  const tone = (r) => r.up || r.good ? "good" : r.bad ? "bad" : "";
  const row = (r) => {
    const tn = tone(r), hl = r.up ? ` style="${upHl(r)}"` : tn ? ` style="background:color-mix(in srgb, var(--${tn}) 13%, transparent);color:var(--${tn}-ink);border-radius:4px;padding:0 3px"` : "";  // 앞으로 = 노란 형광펜
    const sub = [...(r.h ? [`그날 기사: ${r.h}`] : []), ...(r.x || [])], link = r.u ? ` <a href="${esc(r.u)}" target="_blank" rel="noopener">↗</a>` : "";
    const line = `${r.up ? `${upMark(r)} ${upFix(r)} ` : ""}<span style="display:inline-block;min-width:${r.up ? 64 : 40}px;color:var(--ink-2)">${r.up ? upDate(r.dl || `${md(r.d)}(${wd(r.d)})`) : r.dl ? esc(r.dl) : md(r.d)}</span> <span class="src">${esc(r.k.replace(/^📢 /, ""))}</span> <span${hl}>${esc(r.t)}</span>${link}${r.src ? ` <span class="src">(${esc(r.src)})</span>` : ""}`;
    return `<li>${sub.length ? `<details><summary>${line}</summary><div class="src" style="margin-left:44px">${sub.map(esc).join("<br>")}</div></details>` : line}</li>`;
  };
  const past = R.filter((r) => !r.up), up = R.filter((r) => r.up), old = past.slice(0, -15), rec = past.slice(-15);
  return `<details class="fvt" open><summary class="chart-title"><b>🗓 주요 타임라인</b> <span class="src">지난 ${TL.days || 90}일 ${past.length}개${up.length ? ` · 앞으로 ${up.length}개` : ""} · 매일 자동</span></summary>
    ${old.length ? `<details><summary class="src">그 전 ${old.length}개 더 보기</summary><ul class="irl">${old.map(row).join("")}</ul></details>` : ""}
    <ul class="irl">${rec.map(row).join("")}</ul>
    ${up.length ? `<div class="src" style="border-top:1px dashed var(--ink-2);margin:6px 0 2px;padding-top:4px">앞으로</div><ul class="irl">${up.map(row).join("")}</ul>` : ""}
    <div class="kidbox" style="margin-top:6px">🐣 이 회사에 최근 무슨 일이 있었는지 날짜 순서예요. <b style="color:var(--bad-ink)">빨강</b> = 안 좋은 쪽 (임원 매도·목표가 하향·하루 큰 하락), <b style="color:var(--good-ink)">초록</b> = 좋은 쪽, <span style="${UP_HL}">📌 진한 형광펜</span> = 날짜가 정해진 다가올 일정, <span style="${UP_HL2}">⏳ 연한 형광펜</span> = '쯤'으로 예상된 일정 (<b style="color:#d03b3b">★</b> = 주가를 움직일 만한 재료). 줄을 누르면 자세한 내용이 나와요.</div>
    <div class="note src">공시 = DART (국민연금 같은 기관의 매일 매매는 뺌) · 목표가 = 한경 리포트 (그대로인 날은 뺌) · 수출 = 증권사 텔레그램 · 하루 큰 주가 변동 = 지난 1년 하루 변동폭의 2.5배 넘고 4% 넘게 움직인 날 · 그날 기사 = 그날 가장 많이 쓰인 기사 제목 (주가가 움직인 원인이라고 확정한 건 아님) · 출처가 붙은 줄 = 손으로 넣은 줄 · ${esc(TL.updated_at || "")}</div></details>`;
}
function patHTML(d) {  // 종목 상세: 차트 + 조건 설명
  const p = d.pattern;
  if (!p?.w?.length) return "";
  const sig = p.sig.length ? `<ul class="irl">${p.sig.map((s) => `<li>${patLi(s)}</li>`).join("")}</ul>` : `<div class="note src" style="margin-top:0">지금은 조건에 맞는 모양이 없어요</div>`;
  return `<details${p.sig.length ? " open" : ""}><summary><h3 style="display:inline">📐 주봉 차트 모양 <span class="src">${esc(p.asof)} 주 종가까지 · ${p.sig.length ? p.sig.map((s) => esc(s.t)).join(" · ") : "해당 없음"}</span></h3></summary><div class="card">${sig}
    ${patSVG(d)}
    <div class="kidbox" style="margin-top:6px">👀 <b>모양 읽는 법</b><ul class="irl">
      <li>☕ <b>컵위드핸들</b> (윌리엄 오닐): 크게 오른 뒤 12~40% 쉬며 U자 컵을 만들고, 손잡이처럼 3~15% 살짝 눌렸다가 손잡이 고점을 넘는 모양</li>
      <li>📐 <b>하락 추세선</b>: 점점 낮아지는 고점끼리 이은 선 — 위로 뚫으면 내림세가 끝나 가는지 보는 자리 · 저점끼리 이은 선 아래로 깨지면 내림이 빨라질 수 있는 자리</li>
      <li>🚀 <b>전고점 돌파</b>: 13주 넘게 못 넘던 큰 고점을 주봉 종가로 넘음 · 🧪 <b>지지 시험</b>: 넘었던 전고점까지 다시 내려옴 — 예전에 막던 가격이 이제 받쳐 주는지 보는 자리</li>
    </ul></div>
    <div class="note src">주봉 종가로만 계산해요 (장중 꼬리는 안 봄) · 모양이 맞아도 실패가 많아요 · 매수·매도 추천이 아니에요</div></div></details>`;
}
function estHTML(d) {  // 종목 상세: 연도별 추정치 지금 vs 1일·1주·1개월·3개월·6개월·1년 전 + 흐름 그림 + 다른 출처(블룸버그 등)
  const e = d.est, sd = e?.seed, tw = (TGR?.stocks?.[d.code] || []).filter((x) => x.est_w != null).slice(0, 8);
  const rv = revHTML(d.code);
  if (!e && !sd && !tw.length && !rv) return "";
  const us = e?.unit === "$", F = (v) => (v == null ? "-" : us ? `$${n(v, 2)}` : kpiF(v, "억원")), SP = ["1일", "1주", "1개월", "3개월", "6개월", "1년"];
  const ys = Object.keys(e?.chg || {}).sort(), b = DASH.stocks.find((x) => x.code === d.code)?.est, [tu, td] = tpCnt(d.code);
  let h = b?.sig ? `<div class="note" style="margin-top:0"><b>${esc(b.sig)}</b> — ${esc(b.y)}년 ${esc(b.what)} 예상 1주 ${estP(b["1주"])} · 1개월 ${estP(b["1개월"])} · 3개월 ${estP(b["3개월"])}${tu || td ? ` · 목표가 최근 30일 <b style="color:var(--good-ink)">올림 ${tu}</b> · <b style="color:var(--bad-ink)">내림 ${td}</b>` : ""}</div>` : "";
  if (ys.length) h += `<div class="tbl-wrap"><table class="compact"><thead><tr><th style="text-align:left">${esc(e.what)} 예상</th><th>지금</th>${SP.map((s) => `<th>${s} 전</th>`).join("")}</tr></thead><tbody>
    ${ys.map((y) => `<tr><td style="text-align:left">${esc(y)}E</td><td><b>${F(e.chg[y].now)}</b></td>${SP.map((s) => { const a = e.chg[y].ago[s]; return `<td title="${a ? esc(F(a[0])) : ""}">${a ? estP(a[1]) : '<span class="src">-</span>'}</td>`; }).join("")}</tr>`).join("")}</tbody></table></div>`;
  const ds = [...new Set(ys.flatMap((y) => (e.pts[y] || []).map((p) => p[0])))].sort();
  if (ds.length >= 3) {
    const at = Object.fromEntries(ys.map((y) => [y, Object.fromEntries(e.pts[y])]));
    h += `<div class="qgrid" style="margin-top:8px">${lineChart({ t: `${e.what} 예상 흐름 (${e.since}부터${e.daily > e.since ? ` · ${e.daily} 전은 달마다, 그 뒤 매일` : " 매일"})`, labels: ds, s: ys.map((y, i) => ({ n: `${y}E`, v: ds.map((x) => at[y][x] ?? null), col: KPI_COL[i % 4] })), fl: (v) => (us ? `$${n(v, 2)}` : kpiF(Math.round(v), "억원")), tick: (i) => (i === 0 || i === ds.length - 1 ? ds[i].slice(ds[0].slice(0, 4) === ds.at(-1).slice(0, 4) ? 5 : 2) : "") })}</div>`;
  }
  h += rv;
  if (tw.length) h += `<div class="note">📨 <b>텔레그램 ked_epic_ai 퀀트 시그널</b> — 12M Fwd 영업이익 추정치 <b>1주 변화</b> (시장 전체 상·하위 10위에 들 때만 나와요): ${tw.map((x) => `<a href="${esc(x.u)}" target="_blank" rel="noopener">${esc(x.d.slice(5).replace("-", "/"))}</a> ${estP(x.est_w)}`).join(" · ")}</div>`;
  if (sd) {  // 사용자가 보낸 다른 출처 (config/est_seed.yaml)
    const cols = Object.keys(Object.values(sd.rows)[0] || {}).filter((k) => k !== "지금");
    h += `<div class="chart-title" style="margin-top:10px"><b>📎 ${esc(sd.src || "")}</b> <span class="src">${esc(sd.what)} 예상 · ${esc(sd.unit)}${sd.vs ? ` · ${esc(sd.vs.d)} 대비 ${Object.keys(sd.rows).map((y) => (sd.vs[y] ? `${y}E ${n(sd.vs[y], 1)} → ${n(sd.rows[y]["지금"], 1)} (${pct((sd.rows[y]["지금"] / sd.vs[y] - 1) * 100, 1, true)})` : "")).filter(Boolean).join(" · ")}` : ""}</span></div>
      <div class="tbl-wrap"><table class="compact"><thead><tr><th style="text-align:left">연도</th><th>지금</th>${cols.map((c) => `<th>${esc(c)} 전</th>`).join("")}</tr></thead><tbody>
      ${Object.entries(sd.rows).map(([y, r]) => `<tr><td style="text-align:left">${esc(y)}E</td><td><b>${n(r["지금"], 1)}</b></td>${cols.map((c) => `<td title="${n(r[c], 1)}">${estP(r[c] ? (r["지금"] / r[c] - 1) * 100 : null)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  }
  return `<h3>📈 이익 추정치 변화 <span class="src">${us ? "야후 EPS 컨센서스" : "와이즈리포트 영업이익 컨센서스"} · 매일 갱신 · 칸에 마우스를 올리면 그때 값</span></h3><div class="card">${h}</div>`;
}
/* ---------- 📑 리포트 한 줄 = 목표가 먼저 (사용자 11/6) ----------
   한경 목록 + 텔레그램 채널에 온 리포트 + 사용자 전달 요약(reports.yaml) + 한 장 요약(data/rep_digest.json ← config/rep_digest.yaml, PC 예약 작업이 매시간)
   을 '같은 증권사·같은 날(±1일)'로 묶음. 최신 날짜 먼저, 같은 날이면 목표가 올린 리포트를 맨 위 (약세장이라 상향을 먼저 — 사용자 11/6).
   줄을 누르면: 근거(무엇 × 몇 배) · 이익 추정 상향·하향 · 실적 vs 컨센서스 · 어조 · 일정(확정/예상/가정) · 캐파 · 주주환원 · 리스크 · 🚨 임원 매도·증여 */
let DG = null;
const dgGet = async () => { if (!DG) { try { DG = await (await fetch("data/rep_digest.json?t=" + Date.now(), { cache: "no-store" })).json(); } catch (_) { DG = { stocks: {} }; } } return DG; };
const GRP_ORD = { 보유: 0, 공동: 1, 관심: 2 }, DIR_ORD = { 상향: 0, 신규: 1, 유지: 2, 하향: 4 };
const cleanT = (t) => (t || "").replace(/^[^)]*\([0-9A-Z]{6}\)\s*/, "");
const rateH = (x) => (x.rating_prev ? `<span class="src">${esc(x.rating_prev)} →</span> <b style="color:var(--warn-ink)">${esc(x.rating)}</b>` : esc(x.act ? `${x.act} · ${x.rating || ""}` : x.rating || ""));
function repMerge(code, r) {
  const rows = [], gap = (a, b) => Math.abs(new Date(a) - new Date(b)) / 864e5;
  const find = (d, firm, tp) => rows.find((y) => fKey(y.firm) === fKey(firm) && gap(y.d, d) <= 1 && (!tp || !y.tp || y.tp === tp));
  for (const x of r?.list || []) rows.push({ ...x, links: [] });
  for (const x of TGR?.stocks?.[code] || []) {  // 텔레그램: 증권사 이름이 있는 리포트 글만 (퀀트 순위·주간 리비전·리포트 종합 글은 빼고)
    if (!x.firm || x.est_w != null || x.rev || x.sum) continue;
    const y = find(x.d, x.firm, x.tp);
    if (y) { y.links.push(x); y.tp ??= x.tp; y.tp_prev ??= x.tp_prev; y.tp_dir ||= x.dir; }
    if (y) y.who ||= x.who;
    else rows.push({ d: x.d, hm: x.hm, firm: x.firm, who: x.who, t: x.t, tp: x.tp, tp_prev: x.tp_prev, tp_dir: x.dir, links: [x] });
  }
  for (const m of r?.notes || []) { const y = find(m.d, m.firm); if (y) y.note = m; else rows.push({ d: m.d, firm: m.firm, t: m.t, tp: m.tp, tp_prev: m.tp_prev, rating: m.rating, note: m, links: [] }); }
  for (const g of DG?.stocks?.[code]?.reps || []) {
    const same = g.idx && rows.find((z) => z.u?.endsWith("=" + g.idx)), y = same || find(g.d, g.firm, g.tp);
    if (same && g.tp) { y.tp = g.tp; y.tp_prev = g.tp_prev ?? y.tp_prev; }  // 같은 PDF 면 본문에서 읽은 목표가가 맞음 (한경 목록 숫자가 틀린 때: 기아 유안타 29,000 → 129,000)
    if (y) { y.dg = g; y.tp ??= g.tp; y.tp_prev ??= g.tp_prev; y.who ||= g.who; y.tp_dir ||= g.dir; y.tu ||= g.u; }
    else rows.push({ d: g.d, firm: g.firm, who: g.who, t: g.t, tp: g.tp, tp_prev: g.tp_prev, tp_dir: g.dir, rating: g.rating, dg: g, tu: g.u, links: [] });
  }
  const last = {};  // 이전 목표가가 빈 줄(한경 목록에 많음)은 같은 증권사 바로 전 리포트 목표가로 채움
  [...rows].sort((a, b) => a.d.localeCompare(b.d)).forEach((x) => { const k = fKey(x.firm); if (x.tp && !x.tp_prev && !x.tp_dir && last[k]) x.tp_prev = last[k]; if (x.tp) last[k] = x.tp; });
  // 방향: 목표가 비교 → 채널이 적은 방향 → 미국 의견 변경(신규 = 커버리지 시작, 상향·하향 = 의견 올림·내림) → 제목에 '커버리지 개시'
  rows.forEach((x) => { x.dir = x.tp && x.tp_prev ? (x.tp > x.tp_prev ? "상향" : x.tp < x.tp_prev ? "하향" : "유지") : x.tp_dir || { 신규: "신규", 상향: "상향", 하향: "하향", 유지: "유지", 재확인: "유지" }[x.act] || (/커버리지\s*개시|신규\s*커버|Initiat/i.test(x.t || "") ? "신규" : ""); });
  rows.sort((a, b) => b.d.localeCompare(a.d) || (DIR_ORD[a.dir] ?? 3) - (DIR_ORD[b.dir] ?? 3) || (b.hm || "").localeCompare(a.hm || ""));
  rows.forEach((x, i) => { x.prev = rows.slice(i + 1).filter((y) => fKey(y.firm) === fKey(x.firm) && y.d < x.d).slice(0, 3); });  // 같은 증권사 지난 리포트 (최신이 앞) — 사용자 11/28 "그 증권사·위원의 리포트 추이"
  return rows;
}
// 🧭 같은 증권사 지난 리포트 → 이번: 목표가 길 + 근거·어조·쓴 사람이 바뀌었나 (요약이 있는 리포트끼리만 비교)
function repHist(x, mkt) {
  const P = x.prev || [], g = x.dg || {};
  if (!P.length) return `<div class="rpt src">🧭 이 증권사의 지난 리포트는 자료(최근 1년)에 없어요</div>`;
  const path = [...P].reverse().map((y) => `${mdDay(y.d)} ${y.tp ? tpTxt(y.tp, mkt) : "목표가 없음"}`).join(" → ") + ` → <b>이번 ${x.tp ? tpTxt(x.tp, mkt) : "목표가 없음"}</b>`;
  const p = P.find((y) => y.dg), pg = p?.dg || {}, w0 = P[0].who || P[0].dg?.who, w1 = x.who || g.who;
  const wk = (s) => s.replace(/\s*(수석|책임|선임)?\s*(팀장|연구원|위원|애널리스트|센터장|부장|이사|실장|팀)/g, "").split(/[,·\s]+/).filter(Boolean).sort().join();  // '임은영, 문다빈' = '임은영 팀장, 문다빈' (직함만 다른 건 같은 사람 — 사용자 12/5 "중복은 빼 줘")
  const chg = [g.val_chg ? `근거 바뀜: ${esc(g.val_chg)}` : g.val && pg.val && g.val !== pg.val ? `근거: 전(${mdDay(p.d)}) “${esc(pg.val)}” → 이번 “${esc(g.val)}”` : g.val && pg.val ? "근거 계산식은 전과 같음" : "",
    w0 && w1 && wk(w0) !== wk(w1) ? `쓴 사람 바뀜 ${esc(w0)} → ${esc(w1)}` : ""].filter(Boolean);  // 어조 변화는 repRow 의 💬 줄에서 크게
  return `<div class="rpt src">🧭 이 증권사 흐름 ${path}${chg.length ? `<br>&nbsp;&nbsp;&nbsp;&nbsp;${chg.join(" · ")}` : ""}</div>`;
}
function repImp(val, tp, mkt) {
  const m = /(EPS|BPS)\s*×[^0-9×]*([\d.]+)\s*배/.exec(val || "");
  return m && tp && +m[2] && (val.match(/×/g) || []).length === 1 && !/(EPS|BPS)\s*[\d,.]+\s*(원|달러)/.test(val) ? ` <span class="src">→ 거꾸로 계산하면 ${m[1]} 약 <b>${tpTxt(tp / +m[2], mkt)}</b> (목표가 ÷ ${m[2]}배)</span>` : "";
}
const CONS_ICO = { 서프라이즈: "🎉", 상회: "👍", 부합: "➖", 하회: "👎", 쇼크: "💥" }, KIND_CLS = { 확정: "", 예상: "warn", 가정: "bad" };
// 리포트는 후행 (사용자 11/27 "주가가 먼저 움직이고, 목표가는 뒤따라 바꾸며 논리를 끼워 맞춘다 — 이걸 강조"): 리포트 전날까지 20거래일(약 1개월) 주가 변화
function repLag(code, d) {
  const c = DASH.stocks.find((s) => s.code === code)?.chart, i = c?.dates ? c.dates.findLastIndex((x) => x < d) : -1;
  return i >= 20 && c.close[i - 20] ? (c.close[i] / c.close[i - 20] - 1) * 100 : null;
}
const REP_DIR = { 상향: ["green", "▲ 목표가", "상향"], 하향: ["red", "▼ 목표가", "하향"], 유지: ["", "＝ 목표가 유지", ""], 신규: ["yellow", "🆕 새로 분석 시작", ""] };
// 한 줄에서 바로 보이게 (사용자 11/27 "딱 처음에 목표가를 올렸는지 내렸는지 · 근거 논리는 뭔지 · 원문은 꼭"): ① 방향 꼬리표 + 목표가 ② 📐 근거 ③ 💡 포인트 ④ ⏱ 주가가 먼저 움직였나 ⑤ 원문 링크 — 누르면 어조·리스크·핵심
function repRow(x, mkt, code) {
  const g = x.dg || {}, nt = x.note || {}, val = g.val || nt.val || x.val, pts = g.pts || nt.why || [], has = !!(g.pts || g.val || nt.why);
  const pc = x.tp && x.tp_prev && x.tp !== x.tp_prev ? (x.tp / x.tp_prev - 1) * 100 : null, col = (d) => (d === "상향" ? "--good-ink" : d === "하향" ? "--bad-ink" : "--ink-2");
  const D = REP_DIR[x.dir], pill = D ? `<span class="pill ${D[0]}" style="font-size:13px;font-weight:700">${D[1]}${pc != null && D[2] ? ` ${n(Math.abs(pc), 0)}% ${D[2]}` : D[2] ? ` ${D[2]}` : ""}</span>` : `<span class="pill" style="font-size:12px">${x.tp ? "목표가 — 전 리포트와 비교 못 함" : "목표가 없음"}</span>`;
  const tpH = `${pill}${x.tp ? ` 🎯 ${pc != null ? `<span class="src">${tpTxt(x.tp_prev, mkt)} →</span> ` : ""}<b style="font-size:15px">${tpTxt(x.tp, mkt)}</b>` : ""}`;
  const cons = Object.keys(CONS_ICO).find((k) => (g.cons_tag || "").includes(k));
  const lag = repLag(code || x.code, x.d), lagWhy = lag == null ? "" : x.dir === "하향" && lag <= -10 ? " → 주가가 먼저 내린 뒤 목표가를 내림 (뒤따라감)" : x.dir === "상향" && lag >= 10 ? " → 주가가 먼저 오른 뒤 목표가를 올림 (뒤따라감)"
    : x.dir === "상향" && lag <= -5 ? " → 주가는 내렸는데 목표가를 올림 (드문 경우 · 근거 확인)" : x.dir === "하향" && lag >= 5 ? " → 주가는 올랐는데 목표가를 내림 (드문 경우 · 근거 확인)" : "";
  const t0 = cleanT(g.t || nt.t || x.t || ""), ttl = /상향\/하향 보고서|리포트 요약$|^\[[^\]]*\]$/.test(t0) ? "" : t0;  // 채널이 붙인 꼬리표('[에이피알 / 화장품]')는 리포트 제목이 아님
  // 사용자 12/5: 근거를 못 찾았으면 '못 찾았다'는 말 대신 비워 둠 · '어디서 읽음' 줄은 아래 원문 링크와 겹쳐 뺌 (원문 몇 쪽인지만 남김)
  //   어조가 바뀌면 크게 + 왜 그런지 · 포인트 말고도 매출·영업이익·숫자·일정이 있으면 한두 줄씩 바로 보이게 (누른 안쪽에서는 겹치는 줄을 뺌)
  const tc = (t) => (t === "확신" ? "good" : t === "조심" ? "bad" : "warn"), pt0 = (x.prev || []).find((y) => y.dg?.tone)?.dg.tone, tmv = g.tone && pt0 && pt0 !== g.tone;
  const P2 = [pts[0], ...pts.slice(1).filter((t) => /\d/.test(t))].filter(Boolean).slice(0, 2), S2 = [...(g.sched || [])].sort((a, b) => (a.kind === "확정" ? 0 : 1) - (b.kind === "확정" ? 0 : 1)).slice(0, 2);
  const estH = g.est || nt.eps ? `${g.est_dir === "상향" ? "📈" : g.est_dir === "하향" ? "📉" : "📊"} <b style="color:var(${col(g.est_dir)})">이익 추정${g.est_dir ? ` ${esc(g.est_dir)}` : ""}</b> ${esc(g.est || nt.eps)}` : "";
  const top = [val ? `<div class="rpt">📐 <b>근거</b> ${esc(val) + repImp(val, x.tp, mkt)}${g.val_at ? ` <span class="src">(원문 ${esc(g.val_at)})</span>` : ""}</div>` : "",
    g.tone ? `<div class="rpt" style="${tmv ? `font-size:15.5px;background:var(--${tc(g.tone)}-bg);border-radius:8px;padding:4px 8px;margin:4px 0` : ""}">💬 <b style="color:var(--${tc(g.tone)}-ink)">${tmv ? `어조 바뀜 ${esc(pt0)} → ${esc(g.tone)}` : `어조 ${esc(g.tone)}`}</b>${g.tone_why ? ` — ${esc(g.tone_why)}` : ""}</div>` : "",
    ...P2.map((t, i) => `<div class="rpt">💡 ${i ? "" : "<b>포인트</b> "}${esc(t)}</div>`),
    estH ? `<div class="rpt">${estH}</div>` : "", g.cons ? `<div class="rpt">${cons ? CONS_ICO[cons] : "🧾"} <b>실적 vs 컨센서스</b> ${esc(g.cons)}</div>` : "",
    ...S2.map((s) => `<div class="rpt">📅 <span class="qtag ${KIND_CLS[s.kind] ?? "warn"}">${esc(s.kind || "?")}</span> <b>${esc(s.when || "")}</b> ${esc(s.what || "")}</div>`),
    repHist(x, mkt), lag != null ? `<div class="rpt src">⏱ 리포트 전 1개월 주가 <b class="${kcol(lag)}">${sg(lag)}</b>${lagWhy}</div>` : ""].join("");
  const tags = [(g.insider || []).length ? `<b style="color:var(--bad-ink)">🚨 임원·대주주</b>` : ""].filter(Boolean);
  const li = (L) => ((L || []).length ? `<ul class="irl">${L.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>` : "");
  const sec = (h, body) => (body ? `<div style="margin-top:6px"><b>${h}</b>${body}</div>` : "");
  const links = [x.u ? `<a href="${esc(x.u)}" target="_blank" rel="noopener">📄 원문 PDF</a>` : "", ...(x.links || []).filter((y, i, a) => a.findIndex((z) => tgLab(z) === tgLab(y)) === i).map((y) => `<a href="${esc(y.u)}" target="_blank" rel="noopener">${tgLab(y)}</a>`),  // 같은 리포트를 여러 채널이 올리면 종류마다 하나만
    x.tu ? `<a href="${esc(x.tu)}" target="_blank" rel="noopener">🔗 텔레그램 글</a>` : "", nt.u && nt.u !== x.u ? `<a href="${esc(nt.u)}" target="_blank" rel="noopener">원문</a>` : ""].filter(Boolean);
  const restS = (g.sched || []).filter((s) => !S2.includes(s)), restP = pts.filter((t) => !P2.includes(t));  // 위에 보인 줄은 안쪽에서 또 안 씀
  const body = has ? [sec("📐 왜 그 배수인지", g.val_why ? ` ${esc(g.val_why)}` : ""),
    sec("📅 다른 일정·촉매", restS.length ? `<ul class="irl">${restS.map((s) => `<li><span class="qtag ${KIND_CLS[s.kind] ?? "warn"}">${esc(s.kind || "?")}</span> <b>${esc(s.when || "")}</b> ${esc(s.what || "")}</li>`).join("")}</ul>` : ""),
    sec("🏭 캐파·증설", li(g.capa)), sec("💰 주주환원", li(g.ret)), sec('<span style="color:var(--warn-ink)">⚠ 리스크</span>', li(g.risk)),
    (g.insider || []).length ? `<div class="note" style="background:var(--bad-bg)"><b style="color:var(--bad-ink)">🚨 임원·대표·대주주 매도·증여</b>${li(g.insider)}</div>` : "", sec("✦ 나머지 핵심", li(restP))].join("") || `<div class="src">위에 다 보여요</div>`
    : `<div class="src">요약은 아직 없어요 — 이 컴퓨터 예약 작업이 매시간 새 리포트를 요약해요${x.u || x.links?.length ? " · 지금은 원문에서 확인" : ""}</div>`;
  const edge = x.dir === "상향" ? "var(--good)" : x.dir === "하향" ? "var(--bad)" : "transparent";
  return `<details class="rpd" style="border-left:3px solid ${edge};padding-left:6px"><summary><span class="src">${mdDay(x.d)}</span> ${tpH}${x.rating ? ` · <span class="src">${rateH(x)}</span>` : ""}${has ? " ✍️" : ""}
    <div class="rpt">${ttl ? `<b style="font-size:15px">“${esc(ttl)}”</b> — ` : ""}<b>${IB_FIRM.test(x.firm || "") && mkt !== "US" ? "🌍 " : ""}${esc(x.firm || "")}</b> ${x.who || g.who ? ` <span class="src">${esc(x.who || g.who)}</span>` : ""}</div>${top}${tags.length ? `<div class="rpt" style="font-size:13px">${tags.join(" · ")}</div>` : ""}
    ${links.length || has ? `<div class="rpt src">${links.join(" · ")}${has ? `${links.length ? " · " : ""}눌러서 리스크·나머지` : ""}</div>` : ""}</summary><div class="rpb">${body}</div></details>`;
}
function repRowsHTML(code, r, max = 8, more = true) {
  const mkt = r?.market || mktOf(code), L = repMerge(code, r);
  if (!L.length) return `<div class="src">최근 리포트 없음 (${esc(REPS?.since || "26-05")}부터 쌓는 중)</div>`;
  if (more) max = Math.min(15, Math.max(max, L.filter((x) => x.d >= kstDay(6)).length));  // 최근 7일 것은 다 펼쳐 둠 (실적 날 10곳 넘게 나와도)
  const rest = L.slice(max);
  return L.slice(0, max).map((x) => repRow(x, mkt, code)).join("") + (rest.length && more ? `<details style="margin-top:4px"><summary class="src">이전 리포트 ${rest.length}개 더 (${esc(L.at(-1).d.slice(2).replaceAll("-", "/"))}부터 · 1년치까지 쌓아 둠)</summary>${rest.map((x) => repRow(x, mkt, code)).join("")}</details>` : "");
}
// 🧵 종목별 흐름 (요약의 flow — 최신 순으로 이어 쓴 타임라인)
const repFlowHTML = (code) => { const f = DG?.stocks?.[code]; return f?.flow ? `<div class="note" style="margin-top:6px">🧵 <b>흐름</b> <span class="src">최신 → 예전 · ${esc(f.flow_d || "")}</span><div>${esc(f.flow)}</div></div>` : ""; };
// 🧭 증권사별 6개월: 목표가가 어떻게 바뀌어 왔나 (같은 값이 이어지면 한 칸) + 어조 변화 (요약이 있는 리포트만)
function repFirmHTML(code, r) {
  const mkt = r?.market || mktOf(code), cut = kstDay(183), by = new Map();
  for (const x of repMerge(code, r).filter((x) => x.d >= cut && x.tp).reverse()) { const k = fKey(x.firm); if (!by.has(k)) by.set(k, []); by.get(k).push(x); }
  if (!by.size) return "";
  const rows = [...by.values()].sort((a, b) => b.at(-1).d.localeCompare(a.at(-1).d)).map((L) => {
    const seg = [];
    for (const x of L) { const p = seg.at(-1); if (p && p.tp === x.tp) p.d2 = x.d; else seg.push({ tp: x.tp, d: x.d, up: p ? x.tp > p.tp : null }); }
    const path = seg.map((s) => `${s.up == null ? "" : `<b style="color:var(${s.up ? "--good-ink" : "--bad-ink"})">${s.up ? "▲" : "▼"}</b>`}${tpTxt(s.tp, mkt)} <span class="src">(${mdDay(s.d)}${s.d2 ? "~" + mdDay(s.d2) : ""})</span>`).join(" → ");
    const tones = L.map((x) => x.dg?.tone).filter(Boolean).reduce((m, t) => (m.at(-1) === t ? m : [...m, t]), []);
    const who = [...new Set(L.flatMap((x) => (x.who || x.dg?.who || "").split(/[,·]/)).map((s) => s.trim()).filter(Boolean))].join(", ");
    return `<tr><td style="text-align:left;white-space:nowrap"><b>${esc(L.at(-1).firm)}</b>${who ? `<div class="src">${esc(who)}</div>` : ""}</td><td style="text-align:left;white-space:normal;min-width:12em">${path}${tones.length ? `<div>💬 ${esc(tones.join(" → "))}</div>` : ""}</td></tr>`;
  }).join("");
  return `<details style="margin-top:8px"><summary><b>🧭 증권사별 6개월 목표가·어조</b> <span class="src">${by.size}곳 · 같은 값이 이어지면 한 칸 · 💬 어조는 요약이 있는 리포트만</span></summary>
    <div class="tbl-wrap"><table class="compact"><thead><tr><th style="text-align:left">증권사·애널리스트</th><th style="text-align:left">목표가 (예전 → 최신) · 어조</th></tr></thead><tbody>${rows}</tbody></table></div></details>`;
}
// 최근 7개월 목표가 올린 곳·내린 곳 (30일 안 개수 따로) + 증권사별 최신 목표가 평균 — 한경 목록 + 텔레그램 리포트 채널에 나온 목표가
function repSum(r) {
  const tg = (TGR?.stocks?.[r.code] || []).filter((x) => x.tp && x.firm).map((x) => ({ d: x.d, firm: x.firm, tp: x.tp, tp_dir: x.dir }));
  const all = [...(r.list || []), ...tg].sort((a, b) => (a.d < b.d ? 1 : -1));
  const cut = (days) => new Date(Date.now() - days * 864e5).toISOString().slice(0, 10), L = all.filter((x) => x.d >= cut(214) && x.tp), n30 = L.filter((x) => x.d >= cut(30)).length;
  const up = L.filter((x) => (x.tp_prev && x.tp > x.tp_prev) || x.tp_dir === "상향").length, dn = L.filter((x) => (x.tp_prev && x.tp < x.tp_prev) || x.tp_dir === "하향").length;
  const last = Object.values(Object.fromEntries([...L].reverse().map((x) => [x.firm, x.tp])));
  const avg = last.length ? last.reduce((a, b) => a + b, 0) / last.length : null, c = DASH.stocks.find((s) => s.code === r.code);
  return L.length || avg ? `<div class="note">최근 1년 리포트 ${L.length}개 (30일 안 ${n30}개)${tg.length ? ` <span class="src">· 텔레그램 채널 목표가 ${tg.length}개 포함</span>` : ""} · 목표가 <b style="color:var(--good-ink)">올림 ${up}</b> · <b style="color:var(--bad-ink)">내림 ${dn}</b>${avg ? ` · 증권사 ${last.length}곳 최신 목표가 평균 <b>${tpTxt(avg, r.market)}</b>${c?.price ? ` (지금 주가 대비 ${pct((avg / c.price - 1) * 100, 0, true)})` : ""}` : ""}</div>` : "";
}
// 📨 텔레그램 리포트 채널 (data/tg_reports.json ← collector/tg_reports.py, 하루 두 번): 최근 7개월 글 — 제목·그 종목 줄·목표가만, 원문은 링크
let TGR = null;
const tgGet = async () => {
  if (TGR) return TGR;
  TGR = await (await fetch("data/tg_reports.json?t=" + Date.now(), { cache: "no-store" })).json();
  try {  // + 미리보기가 꺼진 채널 (data/tg_api.json ← 이 컴퓨터의 텔레그램 API, tools/tg_api_reports.py) — 같은 칸으로 합침
    const A = await (await fetch("data/tg_api.json?t=" + Date.now(), { cache: "no-store" })).json();
    for (const [c, L] of Object.entries(A.stocks || {})) TGR.stocks[c] = tgSort([...(TGR.stocks[c] || []), ...L]).slice(0, 40);
    TGR.kr = [...(TGR.kr || []), ...(A.channels || [])];
    TGR.api_at = A.updated_at;
  } catch (_) { /* API 채널만 빠짐 */ }
  return TGR;
};
const tgSort = (L) => [...L].sort((a, b) => (b.d + (b.hm || "")).localeCompare(a.d + (a.hm || "")));
const kstDay = (k = 0) => new Date(Date.now() + 9 * 36e5 - k * 864e5).toISOString().slice(0, 10);
const tgLab = (x) => (x.pdf ? "📥 원문 PDF 받기 (텔레그램)" : x.ch === "ked_epic_ai" ? "✨ 요약" : x.ib ? "🌏 해외 증권사 요약" : "🔗 원문");
// 목표가: '540,000 → 435,000 하향' (에픽 AI 요약은 이전 목표가도 있음)
const tgTp = (x, code) => (x.tp ? `${x.tp_prev ? `${tpTxt(x.tp_prev, mktOf(code))} → ` : ""}<b>${tpTxt(x.tp, mktOf(code))}</b>${x.dir
  ? ` <b style="color:${x.dir === "하향" ? "var(--bad-ink)" : x.dir === "상향" ? "var(--good-ink)" : "inherit"}">${esc(x.dir)}</b>` : ""}` : "");
// 같은 증권사 글(DOC_POOL PDF + 에픽 AI 요약)은 한 줄로 링크를 나란히, 증권사가 없는 업종·시황 글은 제목으로
function tgRows(L, code) {
  const by = new Map();
  for (const x of L) { const k = x.firm || x.u; if (!by.has(k)) by.set(k, []); by.get(k).push(x); }
  return [...by.values()].map((g) => {
    const t = g.find((x) => x.tp_prev) || g.find((x) => x.tp) || g[0];
    return `<li><span class="src">${esc(g[0].d.slice(5).replace("-", "/"))}${g[0].hm ? " " + esc(g[0].hm) : ""}</span> ${g[0].firm ? `<b>${esc(g[0].firm)}</b> ${tgTp(t, code)}` : esc(g[0].t)}
      · ${g.map((x) => `<a href="${esc(x.u)}" target="_blank" rel="noopener">${tgLab(x)}</a>${x.src ? ` · <a href="${esc(x.src)}" target="_blank" rel="noopener">📰 원문</a>` : ""}`).join(" · ")}</li>`;
  }).join("");
}
// 📊 maddingStock '주간 EPS 컨센서스 리비전' (일요일 밤) — 최근 7일 안에 그 종목이 TOP 8·적자·참고 칸에 나왔으면 한 줄 (사용자 2026-11-02 '일주일 유지')
const revTxt = (r) => (r.note ? esc(r.note) : `${r.y1 != null ? `올해 EPS ${estP(r.y1)} · 내년 ${estP(r.y2)}` : ""}${r.op != null ? ` · 영업이익 ${estP(r.op)}` : ""}${r.px != null ? ` · 주가 ${sg(r.px, 1)}` : ""}`);
const revSec = (s) => (s.includes("상향 TOP") ? "▲ 상향 TOP 8" : s.includes("하향 TOP") ? "▼ 하향 TOP 8" : s.includes("적자") ? "적자·저EPS 영업이익" : s);
function revHTML(code) {
  const x = tgSort((TGR?.stocks?.[code] || []).filter((p) => p.rev && p.d >= kstDay(6)))[0];
  return x ? `<div class="note" style="margin-top:6px">📊 <b>주간 EPS 리비전</b> <span class="src">maddingStock ${esc(x.rev.wk)} · 전주 대비</span> <b>${esc(revSec(x.rev.sec))}</b> ${revTxt(x.rev)} · <a href="${esc(x.u)}" target="_blank" rel="noopener">원문</a></div>` : "";
}
// 📊 주간 이익 추정치 — 크게 바뀐 회사만 (사용자 11/28 "채널 글은 복잡 · 기준을 깐깐하게 · 영업이익으로 · 적자 전환도") → 📡 신호 탭 + 🔔 새 소식
//   ← tg_reports.json revw (collector/tg_reports.py rev_week: 기준 REV_OP 는 거기 한 곳, 화면은 rows[].k 만 읽음)
function revWkBody(w) {
  const mine = new Map(DASH.stocks.map((c) => [c.name, c])), R = w.rows || [], K = (k) => R.filter((r) => r.k === k).sort((a, b) => Math.abs(b.op || 0) - Math.abs(a.op || 0));
  const nm = (r) => { const c = mine.get(r.n); return c ? `${GTAG[grp(c)] || ""}<a href="#stock/${esc(c.code)}"><b>${esc(r.n)}</b></a>` : `<b>${esc(r.n)}</b>`; };
  const box = (L, up, title, f) => (L.length ? `<div style="flex:1 1 250px;border-radius:10px;padding:8px 12px;background:var(--${up ? "good" : "bad"}-bg)"><b style="font-size:15px;color:var(--${up ? "good" : "bad"}-ink)">${title} ${L.length}곳</b>${L.map((r) => `<div style="margin-top:5px">${nm(r)} ${f(r)}</div>`).join("")}</div>` : "");
  // 사용자 12/5 "영업이익인지 EPS인지 정확히 구분 · 애매하면 둘 다" → 숫자마다 이름표 (📈📉 = 영업이익으로 고름, 🔴🟢 = 채널 글이 EPS로만 줌)
  const opF = (r) => `<span class="src">영업이익</span> <b style="color:var(--${r.op > 0 ? "good" : "bad"}-ink)">${sg(r.op, 0)}</b>${r.y1 != null ? ` <span class="src">· EPS ${sg(r.y1, 0)}</span>` : ""}${r.px != null ? ` <span class="src">· 그 주 주가 ${sg(r.px, 1)}</span>` : ""}`;
  const epsF = (r) => `<span class="src">올해 예상 EPS ${n(r.e0)}원 → ${n(r.e1)}원${r.op != null ? ` · 영업이익 ${sg(r.op, 0)}` : ""}</span>`;
  const ours = R.filter((r) => mine.has(r.n)), tot = (w.up_n || 0) + (w.dn_n || 0), up = tot ? Math.round((w.up_n / tot) * 100) : null;
  const any = ["U", "D", "R", "B"].some((k) => K(k).length);
  const secs = w.up_sec || w.dn_sec ? `<div style="margin-top:3px">${w.up_sec ? `올린 곳이 많은 업종 <b style="color:var(--good-ink)">${w.up_sec.map(esc).join(" · ")}</b>` : ""}${w.dn_sec ? ` · 내린 곳이 많은 업종 <b style="color:var(--bad-ink)">${w.dn_sec.map(esc).join(" · ")}</b>` : ""}</div>` : "";
  return `${up != null ? `<div class="note" style="margin:6px 0">시장 분위기: EPS 예상을 올린 회사 <b style="color:var(--good-ink)">${w.up_n}곳</b> · 내린 회사 <b style="color:var(--bad-ink)">${w.dn_n}곳</b> <span class="src">(채널 기준 = 올해 EPS 3% 넘게 · ${n(w.n)}종목 가운데 · 영업이익 아님)</span>${secs}
      <div style="display:flex;height:8px;border-radius:4px;overflow:hidden;margin-top:4px;max-width:420px"><span style="width:${up}%;background:var(--good-ink)"></span><span style="flex:1;background:var(--bad-ink)"></span></div></div>` : ""}
    ${any ? `<div style="display:flex;flex-wrap:wrap;gap:8px;margin:8px 0">${box(K("U"), true, `📈 영업이익 예상 ${w.th}%+ 올림`, opF)}${box(K("D"), false, `📉 영업이익 예상 ${w.th}%+ 내림`, opF)}</div>
    <div style="display:flex;flex-wrap:wrap;gap:8px;margin:8px 0">${box(K("R"), false, "🔴 EPS 적자 전환 (순이익 흑자 예상 → 적자 예상)", epsF)}${box(K("B"), true, "🟢 EPS 흑자 전환 (순이익 적자 예상 → 흑자 예상)", epsF)}</div>` : `<div class="note">이번 주는 우리 기준에 걸린 회사가 없어요.</div>`}
    <div class="note">⭐ <b>내 종목</b> ${ours.length ? ours.map((r) => `<div style="margin-top:3px">${nm(r)} ${r.turn ? `${esc(r.turn)} ${epsF(r)}` : `${r.y1 != null ? `올해 EPS 예상 ${estP(r.y1)}` : ""}${r.op != null ? ` · 영업이익 예상 ${estP(r.op)}` : ""}${r.px != null ? ` · 주가 ${sg(r.px, 1)}` : ""}`}${r.k ? "" : ' <span class="src">(우리 기준에는 안 걸림)</span>'}</div>`).join("") : '<span class="src">— 이번 글에 이름이 나온 내 종목 없음</span>'}</div>`;
}
// 🏦 운용사 5% 대량보유 (사용자 11/30 "국내·해외 운용사가 국내 종목을 담는 걸 우리도 추적") — tg_reports.json b5w ← maddingStock 월요일 글 (tg_reports.big5)
//   ⭐ 내 종목 = 새 소식의 '🏦 5% 큰손' 줄 (DART 대량보유 보고 전부, holders.py) → 이번 주 칸에선 내 종목을 빼서 같은 사실을 두 번 안 씀
async function big5HTML() {
  const W = (await tgGet().catch(() => null))?.b5w || [];
  if (!W.length) return "";
  const F = await feedGet().catch(() => ({})), mine = (F.items || []).filter((x) => x.k === "🏦 5% 큰손"), MY = new Map(DASH.stocks.map((c) => [c.name, c]));
  const short = (m) => (m || "").replace(/(자산운용투자일임|자산운용|투자자문|인터내셔널)$/, "");
  const kind = (r) => (r.a == null ? 0 : r.b > r.a ? 1 : r.b < r.a ? 2 : 3);  // 0 신규 · 1 늘림 · 2 줄임 · 3 그대로
  const dup = (r) => mine.some((x) => x.name === r.n && x.t.includes(`${(+r.b).toFixed(2)}%`));  // 위 ⭐ 칸(DART)에 같은 보고가 있으면 아래에선 뺌 — 7일 밖이라 ⭐ 에 없는 건 그대로
  const row = (r) => { const k = kind(r), c = MY.get(r.n), col = k < 2 ? "kup b5u" : k === 2 ? "kdn b5d" : "";  // 사용자 12/5 "늘리는 것과 줄이는 것 색으로 차이" (한국식: 빨강 = 늘림 · 파랑 = 줄임, 옅은 칸 색까지)
    return `<div style="margin-top:4px">${c ? `${GTAG[grp(c)] || "⭐"}<a href="#stock/${esc(c.code)}"><b>${esc(r.n)}</b></a>` : `<b>${esc(r.n)}</b>`} <b class="${col}">${k === 0 ? `🆕 ${n(r.b, 2)}%` : `${k === 1 ? "▲" : k === 2 ? "▼" : ""} ${n(r.a, 2)} → ${n(r.b, 2)}%${r.b < 5 && k === 2 ? " (5% 아래로)" : ""}`}</b>
      <span class="src">${esc(short(r.m))}${r.d ? ` · ${esc(r.d)}` : ""}${r.x ? ` · ${esc(r.x)}` : ""}</span></div>`; };
  const SIDE = [["국내", "🇰🇷 국내 운용사"], ["해외", "🌍 해외 운용사"], ["참고", "🏛 참고 — 연기금·해외 증권사"]];
  const body = (w, hideMine) => { const R = (w.rows || []).filter((r) => !(hideMine && dup(r))), all = (w.rows || []).filter((r) => r.s !== "참고");
    const cnt = [0, 1, 2].map((k) => all.filter((r) => kind(r) === k).length), out = all.filter((r) => kind(r) === 2 && r.b < 5).length;
    return `<div class="note" style="margin:6px 0">운용사 보고 <b>${w.n ?? "-"}건</b> <span class="src">(전체 5% 보고 ${n(w.all_n)}건 가운데)</span> · <b class="kup b5u">🆕 새로 5% 넘김 ${cnt[0]}</b> · <b class="kup b5u">▲ 늘림 ${cnt[1]}</b> · <b class="kdn b5d">▼ 줄임 ${cnt[2]}</b>${out ? ` <span class="src">(그중 5% 아래로 ${out})</span>` : ""}</div>
      <div style="display:flex;flex-wrap:wrap;gap:8px;margin:6px 0">${SIDE.map(([s, h]) => { const L = R.filter((r) => r.s === s).sort((a, b) => kind(a) - kind(b));
        return L.length ? `<div style="flex:1 1 250px;border:1px solid var(--border);border-radius:10px;padding:8px 12px"><b style="font-size:15px">${h}</b> <span class="src">${L.length}건</span>${L.map(row).join("")}</div>` : ""; }).join("")}</div>`; };
  const w = W[0], hd = (x) => `${esc(x.wk)} 접수 <span class="src">${mdDay(x.d)} 글 · <a href="${esc(x.u)}" target="_blank" rel="noopener">원문</a></span>`;
  return `<div class="card" style="margin-bottom:10px"><div class="chart-title"><b>🏦 운용사 5% 대량보유 — 누가 새로 담고 덜어냈나</b> <span class="src">${hd(w)} · 매주 월요일 아침</span></div>
    <div class="kidbox" style="margin:4px 0;font-size:13px">🐣 한 회사 주식을 <b>5% 넘게</b> 가진 투자자는 처음 넘을 때와 <b>1%p 넘게</b> 바뀔 때마다 공시해야 해요. 그래서 큰 운용사가 어떤 종목을 <b>새로 담고 덜어냈는지</b> 한 주 단위로 볼 수 있어요. 보고는 5일 안에 하면 돼서 실제 매매보다 며칠 늦어요.</div>
    <div class="note">⭐ <b>내 종목 (최근 7일)</b> <span class="src">DART 보고 전부 — 운용사가 아닌 곳, 채널 글에 없는 것도</span>${mine.length ? mine.map((x) => `<div style="margin-top:3px">${GTAG[x.g] || ""}<a href="#stock/${esc(x.code)}"><b>${esc(x.name)}</b></a> <span class="${x.bad ? "kdn b5d" : "kup b5u"}">${esc(x.t)}</span> <span class="src">${mdDay(x.d)}${x.u ? ` · <a href="${esc(x.u)}" target="_blank" rel="noopener">공시</a>` : ""}</span></div>`).join("") : ' <span class="src">— 이번 주 내 종목에 5% 보고 없음</span>'}</div>
    ${body(w, true)}
    ${W.length > 1 ? `<details class="fvt"><summary class="chart-title">지난 주들 (${W.length - 1}주) — 눌러서 보기</summary>${W.slice(1).map((x) => `<div style="margin-top:10px;padding-top:8px;border-top:1px solid var(--border)"><b>${hd(x)}</b>${body(x, false)}</div>`).join("")}</details>` : ""}
    <details class="fvt"><summary class="chart-title">ⓘ 읽는 법</summary><ul class="irl">
      <li>지분율은 <b>보고 전 → 보고 후</b>예요. 🆕 = 이번에 처음 5%를 넘긴 것 · <b class="kup b5u">▲ 빨강 칸 = 늘림</b> · <b class="kdn b5d">▼ 파랑 칸 = 줄임</b> (한국식 색)</li>
      <li>보유 목적은 따로 적지 않으면 <b>단순 투자</b>예요. '경영권'은 회사 경영에 참여하려는 목적이에요.</li>
      <li>'CB 관련'·'콜옵션 행사'·'전환가 조정'은 사고판 게 아니라 사채나 계약 때문에 숫자가 바뀐 것일 수 있어요.</li>
      <li>🏛 참고 칸의 해외 증권사(JP모건증권 등)는 고객 거래를 대신 한 몫이 섞여 있을 수 있어서 운용사 판단과 다를 수 있어요.</li>
      <li>위 ⭐ 칸(최근 7일)에 이미 있는 내 종목 보고는 아래 칸에서 뺐어요. 채널 글은 '외 3건'처럼 이름을 안 쓴 줄이 있어서 다 볼 수는 없어요. 사고팔 판단이 아니라 살펴볼 목록이에요.</li></ul></details></div>`;
}
// ⏰ 6개월 앞 일정 알림 (사용자 11/30 "주가는 일정 6개월 전부터 반영 → 6개월 전에 알려 주고, 신호 탭에 일주일 강조") — timeline.json alarm ← feed.py alarms (config/timeline.yaml 앞으로 줄)
//   s = 뜨기 시작한 날 (알림일, 늦게 넣은 줄은 넣은 날) · 오늘이 s ~ s+6일이면 형광펜으로 맨 위, 그 뒤는 '다음 알림'
async function cat6HTML() {
  if (!TL) { try { TL = await (await fetch(`data/timeline.json?t=${Date.now()}`, { cache: "no-store" })).json(); } catch (_) { TL = {}; } }
  const A = TL.alarm || [], C = TL.cal || [], td = kstDay(), w0 = kstDay(6), P = { 보유: 0, 관심: 1, 공동: 2, 공통: 3 };
  if (!A.length && !C.length) return "";
  // 사용자 12/5 "관심·공동도 보유랑 합쳐서 · 중요도는 별 3개가 최고 · 가장 가까운 일정부터 · 보유/관심/공동/나머지는 구분 · 1년까지, 6개월~1년에 기회가 많을 것
  //   — 찾고 싶은 건 사람들이 관심 없어 주가에 반영 안 된 일정" → 묶음 꼬리표 + ★ 1~3 + 3개월 주가 (±5% 안 = 🤫 조용) · 날짜 순
  const ymd = (d) => `${d.slice(2, 4)}/${+d.slice(5, 7)}/${+d.slice(8, 10)}`, isNew = (a) => a.add && a.add >= w0;
  const nm = (a) => (a.code ? `<a href="#stock/${esc(a.code)}"><b>${esc(a.name)}</b></a>` : `<b>${esc(a.name)}</b>`);
  const IMPW = /조\s*원|억\s*(달러|원)|수주|입찰|승인|허가|FDA|양산|출시|착공|준공|가동|인수|합병|상장|IPO|분할|매각|계약|규제|관세|판결|소송|선정/;
  const star = (a) => a.imp || (/^[⭐⚠]/.test(a.k || "") ? (IMPW.test(a.t) ? 3 : 2) : 1);  // 손으로 정한 imp 가 먼저 · 없으면: 재료·위험 + 돈·계약·승인·양산 같은 말 = 3 · 다른 재료·위험 = 2 · 보통 일정 = 1
  const stars = (s) => `<b style="color:#d03b3b;letter-spacing:-1px" title="중요도 ${s}/3">${"★".repeat(s)}</b><span style="color:var(--border);letter-spacing:-1px">${"★".repeat(3 - s)}</span>`;
  const GP = { 보유: ["💼 보유", "#d6e6ff", "#0f3a78"], 관심: ["⭐ 관심", "#fff0bd", "#5a4300"], 공동: ["🤝 공동", "#daf2d6", "#1b561b"], 공통: ["🌐 그 밖", "#e8e8e8", "#404040"] };
  const gp = (g) => { const [t, bg, fg] = GP[g] || GP.공통; return `<span style="background:${bg};color:${fg};border-radius:6px;padding:0 5px;font-size:12px;font-weight:700;white-space:nowrap">${t}</span>`; };
  const mv = (code) => { const c = DASH.stocks.find((s) => s.code === code)?.chart?.close, L = c?.length; return L > 60 && c[L - 61] ? (c[L - 1] / c[L - 61] - 1) * 100 : null; };
  const quiet = (a) => { const m = a.code ? mv(a.code) : null; return m == null ? "" : ` <span class="${Math.abs(m) < 5 ? "" : kcol(m)}" style="font-size:12.5px;white-space:nowrap${Math.abs(m) < 5 ? ";font-weight:700" : ""}">${Math.abs(m) < 5 ? "🤫 " : ""}3개월 주가 ${sg(m, 0)}</span>`; };
  const head = (a, hot) => `${stars(star(a))} ${gp(a.g)} ${/^⚠/.test(a.k || "") ? "⚠ " : ""}${nm(a)} <span${hot ? ` style="${upHl(a)}"` : ""}>${upFix(a)} ${upDate(a.dl || ymd(a.d))} ${esc(a.t)}</span>${quiet(a)}${isNew(a) ? ' <span class="pill green" style="font-size:11px">🆕</span>' : ""}`;
  const srcH = (a) => `${a.src ? esc(a.src) : ""}${a.u ? ` · <a href="${esc(a.u)}" target="_blank" rel="noopener">원문</a>` : ""}`;
  const row = (a, hot) => `<li style="margin:6px 0">${head(a, hot)}<div class="src">기준일 ${ymd(a.d0)} − 6개월 = 알림 ${ymd(a.al)}${a.late ? " · 🆕 새로 넣은 일정 (6개월 전 알림일은 이미 지남)" : ""}${a.src || a.u ? ` · ${srcH(a)}` : ""}</div></li>`;
  const crow = (a) => `<li style="margin:6px 0">${head(a)}${a.src || a.u ? `<div class="src">${srcH(a)}</div>` : ""}</li>`;
  const byDay = (a, b) => a.d.localeCompare(b.d) || star(b) - star(a) || P[a.g] - P[b.g];
  // ★ 하나(보통 일정)는 접어 둠 — 목록이 길어서 (12/5 기준 1년 248개 중 ★ 하나 93개)
  const list = (L, f, open) => { const hi = L.filter((a) => star(a) >= 2), lo = L.filter((a) => star(a) < 2);
    return `${hi.length ? `<ul class="irl">${hi.map(f).join("")}</ul>` : ""}${lo.length ? `<details class="fvt"${open ? " open" : ""}><summary class="src" style="cursor:pointer">★ 하나 — 보통 일정 (실적 발표일 등) ${lo.length}개 더</summary><ul class="irl">${lo.map(f).join("")}</ul></details>` : ""}`; };
  const on = A.filter((a) => a.s <= td && a.s >= w0).sort(byDay), nx = A.filter((a) => a.s > td);
  // 📅 앞으로 1년 (구글 캘린더·텔레그램 '일정 현모'·주 1회 뉴스 검색·리포트 일정 칸·실적 발표 예정일) — 1개월 안 · 1~6개월 · 6개월~1년 (기회 구간, 굵은 테두리)
  const dd = (a) => Math.round((Date.parse(a.d) - Date.parse(td)) / 864e5), cnt = (L) => [3, 2].map((s) => `${"★".repeat(s)} ${L.filter((a) => star(a) === s).length}`).join(" · ");
  const HZ = [["🔜 1개월 안 — 곧 닥침", 0, 31, true], ["📆 1~6개월", 32, 183, false], ["🎯 6개월~1년 — 기회 구간 (아직 관심 밖일 때가 많음)", 184, 400, true]];
  const calH = HZ.map(([h, lo, hi, open], i) => { const L = C.filter((a) => dd(a) >= lo && dd(a) <= hi).sort(byDay);
    return L.length ? `<details class="fvt"${open ? " open" : ""} style="margin-top:8px${i === 2 ? ";border:2px solid #e0a800;border-radius:10px;padding:2px 8px 6px" : ""}"><summary class="chart-title"><b>${h}</b> <span class="src">${L.length}개 · ${cnt(L)} · 🤫 ${L.filter((a) => a.code && Math.abs(mv(a.code) ?? 99) < 5).length}${L.some(isNew) ? ` · 🆕 ${L.filter(isNew).length}` : ""}</span></summary>${list(L, crow)}</details>` : ""; }).join("");
  const days = [...new Set(nx.map((a) => a.s))];
  return `<div class="card" style="margin-bottom:10px${on.length ? ";border:2px solid #e0a800" : ""}"><div class="chart-title"><b>⏰ 일정 — 이번 주 알림 · 앞으로 1년</b> <span class="src">💼 보유 · ⭐ 관심 · 🤝 공동 · 🌐 그 밖 합쳐서 · 가까운 날짜부터 · ${on.length ? `이번 주 알림 ${on.length}개` : "이번 주 새 알림 없음"}${nx.length ? ` · 다음 알림 = ${ymd(nx[0].s)}` : ""}</span></div>
    <div class="kidbox" style="margin:4px 0;font-size:13px">🐣 찾는 것 = <b>다가오는데 사람들이 관심이 없어 주가가 조용한 일정</b>. 주가는 일정보다 <b>6개월쯤 먼저</b> 움직인다고 보고, 일정 6개월 전에 '이번 주 알림'으로 띄워요. 그래서 <b>🎯 6개월~1년</b> 칸이 아직 덜 알려진 일정을 찾기 좋은 곳이에요.<br>
      <b style="color:#d03b3b">★★★</b> 중요도 (3개가 최고) · <b>🤫 3개월 주가 ±5% 안</b> = 그동안 주가가 조용했다는 뜻 (일정이 좋다는 뜻은 아니에요) · 📌 날짜 확정 · ⏳ 예상(쯤)</div>
    ${on.length ? `<div style="margin-top:6px"><b>📣 이번 주 알림</b> <span class="src">6개월 앞으로 다가온 일정 · 7일 동안 떠 있어요</span>${list(on, (a) => row(a, true))}</div>` : ""}
    ${nx.length ? `<details class="fvt"><summary class="chart-title">다음에 뜰 알림 ${nx.length}개 — 눌러서 보기</summary>${days.map((d) => `<div style="margin-top:8px"><b>${ymd(d)}에 뜸</b> <span class="src">${nx.filter((a) => a.s === d).length}개</span><ul class="irl">${nx.filter((a) => a.s === d).sort(byDay).map((a) => row(a)).join("")}</ul></div>`).join("")}</details>` : ""}
    ${C.length ? `<div style="margin-top:12px;padding-top:8px;border-top:2px solid var(--border)"><b style="font-size:16px">📅 앞으로 1년 일정 ${C.length}개</b> <span class="src">${cnt(C)} · 가까운 날짜부터 · 기간만 아는 일정(⏳)은 그 기간 마지막 날 자리</span>${calH}</div>` : ""}
    <div class="note src">일정은 종목 카드의 ⭐ 앞으로 일정과 같은 자료 (config/timeline.yaml) · 중요도 규칙: <b>★★★</b> = 재료·위험 가운데 돈(조 원·억 달러)·수주·계약·승인·양산·출시·착공·인수·규제·소송 같은 말이 있는 것 · <b>★★</b> = 다른 재료·위험 · <b>★</b> = 보통 일정 (실적 발표일 등) · 손으로 바꾼 별은 그대로 둠 · 🤫 = 우리 주가 자료 60거래일 변화 · 일정이 늦어지거나 바뀌면 알림도 같이 바뀌어요 · 사고팔 판단이 아니라 살펴볼 목록이에요</div></div>`;
}
// 📅 월간 = 최근 4주 주간 글 모음 (사용자 12/3 "월간도 넣어줘") — 채널에 월간 글은 없어서 주간 글 4개를 모음: 한 달 누적 변화율이 아니라 '그 달에 한 주라도 기준 넘게 바뀐 회사'
//   내 종목 줄만 우리 매일 기록의 1개월 변화 (카드 est 1개월, est_track.py) · 주간 글은 tg_reports.py 가 5개까지 보관
function revMoHTML(W) {
  const M = W.slice(0, 4);
  if (M.length < 2) return "";
  const mine = new Map(DASH.stocks.map((c) => [c.name, c])), wl = (w) => `${w.wk.split("→")[0]}주`, th = M[0].th;
  const tag = (c) => `${GTAG[grp(c)] || ""}<a href="#stock/${esc(c.code)}"><b>${esc(c.name)}</b></a>`, nm = (x) => (mine.has(x) ? tag(mine.get(x)) : `<b>${esc(x)}</b>`);
  const G = (k) => { const m = new Map(); M.forEach((w) => (w.rows || []).filter((r) => r.k === k).forEach((r) => { if (!m.has(r.n)) m.set(r.n, []); m.get(r.n).push([w, r]); }));
    return [...m].sort((a, b) => b[1].length - a[1].length || Math.abs(b[1][0][1].op || 0) - Math.abs(a[1][0][1].op || 0)); };
  const opF = ([w, r]) => `<span style="white-space:nowrap"><span class="src">${wl(w)} 영업이익</span> <b style="color:var(--${r.op > 0 ? "good" : "bad"}-ink)">${sg(r.op, 0)}</b>${r.y1 != null ? ` <span class="src">EPS ${sg(r.y1, 0)}</span>` : ""}</span>`;
  const epsF = ([w, r]) => `<span class="src" style="white-space:nowrap">${wl(w)} EPS ${n(r.e0)}원 → ${n(r.e1)}원</span>`;
  const box = (L, up, title, f) => (L.length ? `<div style="flex:1 1 250px;border-radius:10px;padding:8px 12px;background:var(--${up ? "good" : "bad"}-bg)"><b style="font-size:15px;color:var(--${up ? "good" : "bad"}-ink)">${title} ${L.length}곳</b>
    ${L.map(([x, v]) => `<div style="margin-top:5px">${nm(x)}${v.length > 1 ? ` <span class="pill ${up ? "green" : "red"}" style="font-size:11px">🔁 ${v.length}주</span>` : ""} ${v.map(f).join(" · ")}</div>`).join("")}</div>` : "");
  const sec = (key) => { const c = {}; M.forEach((w) => (w[key] || []).forEach((x) => { c[x] = (c[x] || 0) + 1; })); return Object.entries(c).sort((a, b) => b[1] - a[1]).map(([x, k]) => `${esc(x)}${k > 1 ? ` <span class="src">${k}주</span>` : ""}`).join(" · "); };
  const flow = [...M].reverse().map((w) => { const t = (w.up_n || 0) + (w.dn_n || 0), u = t ? Math.round((w.up_n / t) * 100) : 0;
    return t ? `<div style="display:flex;align-items:center;gap:6px;margin-top:3px"><span class="src" style="width:4.6em">${wl(w)}</span><span style="display:flex;height:8px;border-radius:4px;overflow:hidden;flex:0 1 200px"><span style="width:${u}%;background:var(--good-ink)"></span><span style="flex:1;background:var(--bad-ink)"></span></span><span style="font-size:12.5px;white-space:nowrap"><b style="color:var(--good-ink)">${w.up_n}</b> : <b style="color:var(--bad-ink)">${w.dn_n}</b> <span class="src">올림 ${u}%</span></span></div>` : ""; }).join("");
  const my = DASH.stocks.filter((c) => Math.abs(c.est?.["1개월"] ?? 0) >= 5).sort((a, b) => b.est["1개월"] - a.est["1개월"]);
  const myL = (up) => my.filter((c) => (c.est["1개월"] > 0) === up).map((c) => `<span style="white-space:nowrap">${tag(c)} <b style="color:var(--${up ? "good" : "bad"}-ink)">${sg(c.est["1개월"], 1)}</b></span>`).join(" · ");
  const U = G("U"), D = G("D"), R = G("R"), B = G("B"), us = sec("up_sec"), ds = sec("dn_sec");
  return `<details class="fvt" open style="margin-top:10px;padding-top:8px;border-top:2px solid var(--border)"><summary class="chart-title"><b>📅 월간 — 최근 ${M.length}주 모음</b> <span class="src">${esc(M.at(-1).wk.split("→")[0])}→${esc(M[0].wk.split("→")[1] || "")} · 올림 ${U.length} · 내림 ${D.length} · 적자 전환 ${R.length} · 흑자 전환 ${B.length}</span></summary>
    <div class="kidbox" style="margin:4px 0;font-size:13px">🐣 채널에는 월간 글이 따로 없어서 주간 글 ${M.length}개를 모았어요. '한 달 동안 모두 얼마나 바뀌었나'가 아니라, <b>그 달에 한 주라도 영업이익 예상이 ${th}% 넘게 바뀐 회사</b> 목록이에요 (🔴🟢 적자·흑자 전환은 EPS 기준). <b>🔁</b> = 여러 주에 걸쳐 같은 쪽으로 또 바뀐 회사예요.</div>
    <div class="note" style="margin:6px 0">시장 분위기 흐름 <span class="src">— 주마다 예상을 올린 회사 : 내린 회사 (채널 기준 EPS 3% 넘게) · 초록이 길어지면 좋아지는 중</span>${flow}
      ${us || ds ? `<div style="margin-top:4px">${us ? `올린 곳이 많았던 업종 <b style="color:var(--good-ink)">${us}</b>` : ""}${us && ds ? " · " : ""}${ds ? `내린 곳이 많았던 업종 <b style="color:var(--bad-ink)">${ds}</b>` : ""}</div>` : ""}</div>
    ${U.length + D.length + R.length + B.length ? `<div style="display:flex;flex-wrap:wrap;gap:8px;margin:8px 0">${box(U, true, `📈 영업이익 예상 ${th}%+ 올림`, opF)}${box(D, false, `📉 영업이익 예상 ${th}%+ 내림`, opF)}</div>
    <div style="display:flex;flex-wrap:wrap;gap:8px;margin:8px 0">${box(R, false, "🔴 EPS 적자 전환", epsF)}${box(B, true, "🟢 EPS 흑자 전환", epsF)}</div>` : `<div class="note">최근 ${M.length}주 동안 우리 기준에 걸린 회사가 없어요.</div>`}
    <div class="note">⭐ <b>내 종목 — 1개월 새 예상이 5% 넘게 바뀐 곳</b> <span class="src">(우리가 매일 적는 기록 · 한국 = 내년 영업이익, 미국 = EPS 예상)</span>
      ${my.length ? `${myL(true) ? `<div style="margin-top:3px">📈 ${myL(true)}</div>` : ""}${myL(false) ? `<div style="margin-top:3px">📉 ${myL(false)}</div>` : ""}` : '<div class="src">— 없음</div>'}</div></details>`;
}
async function revWkHTML() {
  const W = (await tgGet().catch(() => null))?.revw || [];
  if (!W.length) return "";
  const w = W[0], hd = (x) => `${esc(x.wk)} <span class="src">${mdDay(x.d)} 글 · <a href="${esc(x.u)}" target="_blank" rel="noopener">원문</a></span>`;
  return `<div class="card" style="margin-bottom:10px"><div class="chart-title"><b>📊 주간 이익 추정치 — 크게 바뀐 회사만</b> <span class="src">${hd(w)} · 매주 월요일 아침</span></div>
    <div class="kidbox" style="margin:4px 0;font-size:13px">🐣 📈📉 = 증권사들이 보는 <b>'올해 영업이익' 예상(평균)</b>이 1주일 사이 <b>${w.th}% 넘게</b> 바뀐 회사예요. 🔴🟢 = <b>'올해 EPS(주당순이익)' 예상</b>이 흑자 ↔ 적자로 바뀐 회사예요 (채널 글이 이건 EPS로만 줘요). 줄마다 <b>영업이익·EPS 이름을 붙여</b> 따로 적었어요. 실적 발표가 아니라 '예상'이 바뀐 거예요.</div>
    ${revWkBody(w)}
    ${revMoHTML(W)}
    ${W.length > 1 ? `<details class="fvt"><summary class="chart-title">지난 주들 (${W.length - 1}주) — 눌러서 보기</summary>${W.slice(1).map((x) => `<div style="margin-top:10px;padding-top:8px;border-top:1px solid var(--border)"><b>${hd(x)}</b>${revWkBody(x)}</div>`).join("")}</details>` : ""}
    <details class="fvt"><summary class="chart-title">ⓘ 채널 글과 무엇이 다른가요</summary><ul class="irl">
      <li><b>채널 글(maddingStock 주간 EPS 컨센서스 리비전)</b>: 증권사 예상 평균(컨센서스)의 올해 EPS가 지난주보다 <b>3%만</b> 바뀌어도 올려요. 그래서 매주 100곳 넘게 걸려요. 증권사 한 곳이 리포트에서 숫자를 바꿔도 평균이 움직여요.</li>
      <li><b>우리 기준</b>: EPS 말고 <b>영업이익 예상이 ${w.th}% 넘게</b> 바뀐 회사만. EPS는 환율·일회성 손익·세금으로도 크게 바뀌는데, 영업이익은 본업이라 더 믿을 만해요.</li>
      <li><b>적자·흑자 전환</b>: 올해 예상 EPS(주당순이익)의 부호가 바뀐 회사예요.</li>
      <li>⚠ 채널 글에 <b>이름이 나온 회사</b>(올림 위 8곳·내림 위 8곳·적자 칸) 안에서만 골라요. '외 ○종목'은 이름이 없어서 볼 수 없어요. 영업이익 숫자가 없는 줄도 빠져요.</li>
      <li>이익이 아주 작은 회사는 조금만 바뀌어도 %가 크게 나와요. 주가가 이미 움직였는지(그 주 주가)도 같이 봐요. 사고팔 판단이 아니라 살펴볼 목록이에요.</li></ul></details></div>`;
}
// 📄 오늘·어제 리포트 (보유 탭 카드, 소몽 체크리스트 위 — 사용자 2026-11-02·03): ① 이 종목 증권사 리포트 (한경 컨센서스 목록 + 텔레그램으로 온 것 + 사용자 전달 요약 reports.yaml)
//   → ② 이 업종 산업 리포트 (reports.json industry) → ③ 둘 다 없을 때만 🌐 인터넷(텔레그램) 글 · 최대 10개 · 줄을 누르면 요약·목표가 계산 방식
const fKey = (f) => (f || "").replace(/^한투/, "한국").replace(/\s/g, "").slice(0, 2).toUpperCase();  // 증권사 이름 앞 두 글자로 같은 곳 찾기 (IM증권 = iM증권)
const mdDay = (d) => d.slice(5).replace("-", "/");
function tgDayHTML(code) {
  if (!TGR && !REPS) return "";
  const d1 = kstDay(6), mkt = mktOf(code), r = REPS?.stocks?.find((s) => s.code === code);  // 사용자 12/5 "어제·오늘 말고 1주일을 추적 · 상세에선 1년치" → 카드 = 최근 7일
  // 사용자 11/6: 기업 리포트만 — 시황·전략·산업분석 글, 업종 리포트(📑 리포트 탭 🏭 산업 칩에 있음), 인터넷 글 대체 목록은 뺌
  const co = repMerge(code, r).filter((x) => x.d >= d1 && !REP_MACRO.test(x.t || ""));  // 최신 날짜 먼저 · 같은 날이면 상향이 위
  const at = [REPS?.updated_at, TGR?.updated_at, TGR?.api_at, DG?.updated_at].filter(Boolean).map((s) => s.slice(5)).join(" · ");
  // 🧾 텔레그램 AI 채널 '증권사 리포트 종합' (최근 10일) ↔ 우리 한경 목록 같은 기간 (사용자 2026-11-03 크로스체크)
  const sm = tgSort((TGR?.stocks?.[code] || []).filter((x) => x.sum && x.d >= kstDay(9)))[0];
  let sumLine = "";
  if (sm) {
    const from = new Date(new Date(sm.d + "T00:00:00Z") - 4 * 864e5).toISOString().slice(0, 10);
    const ours = (r?.list || []).filter((x) => x.d >= from && x.d <= sm.d), up = ours.filter((x) => (x.tp_prev && x.tp > x.tp_prev) || x.tp_dir === "상향").length, dn = ours.filter((x) => (x.tp_prev && x.tp < x.tp_prev) || x.tp_dir === "하향").length;
    const s = sm.sum, tp = [s.up != null ? `상향 ${s.up}` : "", s.keep != null ? `유지 ${s.keep}` : "", s.down != null ? `하향 ${s.down}` : ""].filter(Boolean).join(" · ");
    sumLine = `<div class="note" style="margin-top:6px">🧾 <b>증권사 리포트 종합</b> <span class="src">${mdDay(sm.d)} 텔레그램 AI 기업분석 채널</span> — ${s.n ? `${s.n}곳` : ""}${tp ? ` · 목표가 ${tp}` : ""}
      <span class="src">↔ 우리 한경 목록 ${mdDay(from)}~${mdDay(sm.d)} ${ours.length}곳 · 상향 ${up} · 하향 ${dn}</span> · <a href="${esc(sm.u)}" target="_blank" rel="noopener">종합 글</a></div>`;
  }
  const n_ = Math.min(10, co.length);
  return (n_ ? `<div class="chart-title" style="margin-top:12px"><b>📄 최근 1주 기업 리포트 ${n_}개</b> <span class="src">목표가 먼저 · 같은 날이면 상향이 위 · 눌러서 근거·이익 추정·일정 · 확인 ${esc(at)}</span></div>${co.slice(0, 10).map((x) => repRow(x, mkt)).join("")}`
    : (() => { const lst = repMerge(code, r).filter((x) => !REP_MACRO.test(x.t || ""))[0]; return `<div class="src" style="margin-top:10px">📄 최근 1주 새 기업 리포트 없음${lst ? ` · 마지막 리포트 ${esc(lst.d.slice(2).replaceAll("-", "/"))} (${Math.round((Date.parse(kstToday()) - Date.parse(lst.d)) / 864e5)}일 전)` : " · 최근 7개월에도 없음"} · 상세 화면에 1년치 · 확인 ${esc(at)}</div>`; })()) + sumLine + revHTML(code);
}
const REP_MACRO = /시황|전략|산업\s*분석|Daily|데일리|모닝|마감|매크로|경제|채권|이슈\s*점검/i;  // 기업 리포트만 (시황·업종 글 빼기)
// 📌 리포트 탭 맨 위 (사용자 11/9): 보유 → 관심 → 공동 묶음마다 최근 7일 기업 리포트를 ▲상향 → 🆕신규(이닛) → ▼하향 → ➖유지 순, 같은 칸 안은 최신이 위
//   줄마다 📥 PDF = 원문 주소로 바로 받기 (한경 PDF·텔레그램 PDF 글) — 사이트에 파일을 두지 않아 무겁지 않음 · 한국·미국 같은 기준
const TOP_DIR = [["상향", "▲ 목표가 상향", "--good-ink"], ["신규", "🆕 신규 (이닛)", "--s1"], ["하향", "▼ 목표가 하향", "--bad-ink"], ["유지", "➖ 유지", "--ink-2"], ["", "· 방향 모름 (이전 목표가 없음)", "--ink-2"]];
function repTopHTML(mkt, sel) {
  const d7 = kstDay(6);
  return ["보유", "관심", "공동"].filter((g) => sel === "전체" || sel === g).map((g) => {
    const S = DASH.stocks.filter((c) => mktOf(c.code) === mkt && [grp(c), ...(c.also || [])].includes(g) && !/우$/.test(c.name));
    const rows = S.flatMap((c) => repMerge(c.code, REPS?.stocks?.find((r) => r.code === c.code)).filter((x) => x.d >= d7 && !REP_MACRO.test(x.t || "")).map((x) => ({ ...x, code: c.code, name: c.name })))
      .sort((a, b) => b.d.localeCompare(a.d) || (b.hm || "").localeCompare(a.hm || ""));
    const row = (x) => {
      const pdf = x.u || (x.links || []).find((y) => y.pdf)?.u, alt = !pdf && (x.tu || x.links?.[0]?.u);
      const btn = pdf ? `<a href="${esc(pdf)}" target="_blank" rel="noopener" class="chip" style="float:right;margin-left:6px">📥 PDF${x.u ? "" : " (텔레그램)"}</a>` : alt ? `<a href="${esc(alt)}" target="_blank" rel="noopener" class="chip" style="float:right;margin-left:6px">🔗 원문</a>` : "";
      return repRow(x, mkt).replace("<summary>", `<summary>${btn}<a href="#reports/${esc(x.code)}"><b>${esc(x.name)}</b></a> · `);
    };
    const parts = TOP_DIR.map(([k, lab, col]) => [k, lab, col, rows.filter((x) => (x.dir || "") === k)]).filter((p) => p[3].length);
    const cnt = parts.map(([, lab, col, L]) => `<b style="color:var(${col})">${lab.split(" (")[0]} ${L.length}</b>`).join(" · ");
    return `<details class="card" style="margin-bottom:10px"${g === "보유" || sel === g ? " open" : ""}><summary><b>📌 ${g} 종목 리포트 — 최근 7일 ${rows.length}개</b> <span class="src">${cnt || "새 리포트 없음"}</span></summary>
      ${rows.length ? `<div class="src" style="margin-top:4px">${g === "보유" ? "▲ 상향 → 🆕 신규 → ▼ 하향 → ➖ 유지 순 · 같은 칸은 최신이 위 · " : ""}📥 PDF = 원문을 바로 받기 (한경 컨센서스 PDF · 텔레그램 PDF 글) · 7일 지나면 저절로 빠져요${mkt === "US" ? " · 미국은 야후 의견 변경이라 PDF 가 없는 줄이 많아요" : ""}</div>` : ""}
      ${parts.map(([, lab, col, L]) => `<div style="margin-top:8px"><b style="color:var(${col})">${lab} ${L.length}</b></div>${L.slice(0, 8).map(row).join("")}${L.length > 8 ? `<details><summary class="src">${L.length - 8}개 더</summary>${L.slice(8).map(row).join("")}</details>` : ""}`).join("")}</details>`;
  }).join("");
}
// 📥 최근 7일 리포트 (리포트 탭 맨 위): 보유·관심·공동 종목, 날짜별 — 링크만 (PDF 는 텔레그램에 있어 사이트 용량을 안 씀, 7일 지나면 저절로 빠짐)
function tgWeekHTML(mkt, grp = "전체") {  // 보유·관심·공동 칩을 누르면 그 묶음 종목만, 전체는 보유 → 공동 → 관심 순 (사용자 11/6)
  if (!TGR) return "";
  const names = {}, go = {}, days = {};
  for (const c of DASH.stocks) if (mktOf(c.code) === mkt && (grp === "전체" || c.group === grp)) { names[c.code] = c.name; go[c.code] = Math.min(go[c.code] ?? 9, GRP_ORD[c.group] ?? 9); }
  for (const [code, L] of Object.entries(TGR.stocks || {})) {
    if (!names[code]) continue;
    for (const x of L) if (x.d >= kstDay(6) && x.est_w == null && (x.pdf || x.tp || x.ib || x.ch === "ked_epic_ai")) ((days[x.d] ||= {})[code] ||= []).push(x);
  }
  const D = Object.keys(days).sort().reverse(), wd = (d) => "일월화수목금토"[new Date(d + "T12:00:00Z").getUTCDay()], lab = grp === "전체" ? "보유·공동·관심" : grp;
  const RV = Object.keys(TGR.stocks || {}).filter((c) => names[c]).sort((a, b) => go[a] - go[b]).map((c) => [c, revHTML(c)]).filter(([, h]) => h);
  if (!D.length && !RV.length) return "";
  const ch = (u, t) => `<a href="https://t.me/${u}" target="_blank" rel="noopener">${t}</a>`;
  return `<div class="card" style="margin-bottom:10px">${RV.length ? `<b>📊 이번 주 EPS 리비전 — ${lab} 종목</b> <span class="src">${ch("maddingStock", "maddingStock")} 주간 글에 이름이 나온 종목만 (TOP 8 밖 '외 N종목'은 이름이 없어요) · 7일 유지</span>
    ${RV.map(([c, h]) => h.replace("📊 <b>주간 EPS 리비전</b>", `<b>${esc(names[c])}</b>`)).join("")}<div style="margin-top:10px"></div>` : ""}<b>📥 최근 7일 리포트 — ${lab} 종목</b>
    <div class="src">📥 PDF·요약 = ${ch("DOC_POOL", "DOC_POOL")} (누르면 텔레그램에서 PDF 받기) · ✨ 요약 = ${ch("ked_epic_ai", "에픽 AI")} 리서치 요약 (목표가 올림·내림) · 🌏 = ${ch("bumgore", "bumgore")} 해외 증권사(골드만·JP모건 등) 리포트 요약 · 7일 지나면 목록에서 저절로 빠져요 · 확인 ${esc([TGR.updated_at, TGR.api_at].filter(Boolean).join(" · "))}</div>
    ${D.map((d, i) => {
      const S = Object.entries(days[d]).sort((a, b) => go[a[0]] - go[b[0]] || b[1].length - a[1].length), n = S.reduce((a, [, L]) => a + L.length, 0);
      return `<details${i === 0 ? " open" : ""} style="margin-top:6px"><summary><b>${esc(d.slice(5).replace("-", "/"))} (${wd(d)})</b> <span class="src">${S.length}종목 · ${n}개</span></summary>
        ${S.map(([code, L]) => `<div style="margin-top:6px"><a href="#reports/${esc(code)}"><b>${esc(names[code])}</b></a><ul class="irl">${tgRows(tgSort(L), code)}</ul></div>`).join("")}</details>`;
    }).join("")}</div>`;
}
function tgHTML(code, max) {
  const L = TGR?.stocks?.[code] || [], P = L.filter((x) => x.est_w == null).slice(0, max);  // 추정치 순위 글은 📈 이익 추정치 칸에
  if (!P.length) return "";
  const D = (x) => esc(x.d.slice(5).replace("-", "/"));
  return `<div class="news-h" style="margin-top:10px">📨 텔레그램 리포트 채널 <span class="src">최근 7개월 ${L.length}개 · ${esc((TGR.kr || []).concat(TGR.us || []).length)}개 채널 · ${esc(TGR.updated_at || "")}</span></div>
    <ul class="irl">${P.map((x) => `<li><span class="src">${D(x)} · ${esc(x.ch)}</span> <a href="${esc(x.u)}" target="_blank" rel="noopener">${esc(x.t)}</a>${x.pdf ? ' <span class="src">📥 PDF</span>' : ""}${x.tp ? ` · 🎯 ${esc(x.firm || "")} ${tgTp(x, code)}` : ""}${x.s ? `<div class="src">${esc(x.s)}</div>` : ""}</li>`).join("")}</ul>`;
}
async function loadReports() {
  try { await repGet(); } catch (_) { $("#reportsBody").innerHTML = `<div class="empty">리포트를 아직 못 받았어요. 다음 데이터 갱신 뒤에 보여요.</div>`; return; }
  try { await newsGet(); } catch (_) { /* 해외 증권사 기사만 빠짐 */ }
  try { await tgGet(); } catch (_) { /* 텔레그램 채널 글만 빠짐 */ }
  await dgGet();
  const all = REPS.stocks || [], grps = ["전체", ...Object.keys(GRP_ORD).filter((g) => all.some((r) => r.group === g)), "산업"];  // 🏭 산업 = 우리 종목 업종 산업 리포트 6개월 (사용자 11/5)
  $("#reportsIntro").innerHTML = `${esc(REPS.updated_at || "")} 갱신 · ${esc(REPS.src || "")}${DG?.updated_at ? ` · 한 장 요약 ${esc(DG.updated_at)}` : ""}<br><span class="src">맨 위 📌 = 보유 → 관심 → 공동 최근 7일 리포트 (▲상향 → 🆕신규 → ▼하향 → ➖유지, 📥 PDF 바로 받기) · 그 아래 종목 카드 줄 = 목표가 먼저 (최신 날짜가 위, 같은 날이면 목표가 올린 리포트가 위 — 약세장이라 상향을 먼저) · 줄을 누르면 근거·이익 추정·컨센서스·어조·일정(확정/예상/가정)·캐파·주주환원·리스크·🚨임원 매도 · 원문은 PDF·텔레그램 링크로 · 참고용 (매수·매도 추천 아님)</span>`;
  const latest = (r) => repMerge(r.code, r)[0]?.d || "";
  const list = REP_CODE ? all.filter((r) => r.code === REP_CODE)
    : all.filter((r) => r.market === REP_MKT && (REP_GRP === "전체" || r.group === REP_GRP)).sort((a, b) => (REP_GRP === "전체" ? (GRP_ORD[a.group] ?? 9) - (GRP_ORD[b.group] ?? 9) : 0) || latest(b).localeCompare(latest(a)));
  const find = `<input id="repQ" class="sel" type="search" value="${esc(REP_Q)}" placeholder="🔎 기업명·종목코드로 리포트 찾기 (예: 에코프로, 005930)" aria-label="기업명으로 리포트 찾기" autocomplete="off" style="width:100%;box-sizing:border-box;margin-bottom:6px"><div id="repFind">${repFindHTML()}</div>`;
  $("#reportsBody").innerHTML = find + (REP_CODE ? `<div class="note"><a href="#reports">← 전체 종목 리포트</a></div>` : `<div class="seg repmk" style="margin-bottom:8px"><button data-mk="KR" class="${REP_MKT === "KR" ? "on" : ""}">🇰🇷 한국 리포트</button><button data-mk="US" class="${REP_MKT === "US" ? "on" : ""}">🇺🇸 미국 리포트</button></div>
    <div class="chips repgrp" style="margin-bottom:10px">${grps.map((g) => `<button data-g="${esc(g)}" class="chip ${g === REP_GRP ? "on" : ""}">${g === "산업" ? "🏭 " : ""}${esc(g)}</button>`).join("")}</div>${REP_GRP === "산업" ? "" : repTopHTML(REP_MKT, REP_GRP) + tgWeekHTML(REP_MKT, REP_GRP)}`)
    + (REP_GRP === "산업" && !REP_CODE ? indRepHTML() : `<div class="grid g2">${list.map((r) => { const tg = tgHTML(r.code, 15); return `<div class="card" id="rep-${esc(r.code)}"><div style="display:flex;justify-content:space-between;gap:8px;align-items:baseline"><a href="#stock/${esc(r.code)}" style="color:inherit;text-decoration:none" title="상세 화면으로"><b style="font-size:17px">${esc(r.name)}</b></a>
      <span class="src">${esc(r.group)} · <a href="#stock/${esc(r.code)}">상세 화면</a></span></div>${repSum(r)}${repFlowHTML(r.code)}${repRowsHTML(r.code, r, REP_CODE ? 8 : 3)}${repFirmHTML(r.code, r)}
      ${tg ? `<details style="margin-top:6px"><summary class="src">📨 텔레그램 채널 글 전체 (시황·업종 글 포함)</summary>${tg}</details>` : ""}${ibHTML(r.code)}</div>`; }).join("") || `<div class="empty">리포트가 없어요.</div>`}</div>`);
}
// 🏭 산업 리포트 (reports.json industry ← 한경 컨센서스 산업 리포트 6개월, 제목 낱말로 우리 업종에 짝지음) — ⭐ 인뎁스(20쪽+) 먼저
const indRow = (x) => `<li><span class="src">${mdDay(x.d)}</span> ${x.deep ? "⭐ <b>" : ""}<a href="${esc(x.u)}" target="_blank" rel="noopener">${esc(x.t)}</a>${x.deep ? "</b>" : ""} <span class="src">${esc(x.firm)}${x.p ? ` · ${x.p}쪽` : ""}${x.more ? ` · 같은 제목 ${x.more}번 더 (최신만)` : ""}</span></li>`;
const indUniq = (L) => { const m = new Map(); for (const x of L) { const k = `${x.firm}|${x.t}`; if (m.has(k)) m.get(k).more++; else m.set(k, { ...x, more: 0 }); } return [...m.values()]; };  // 'F&B Weekly Talk' 같은 연재물은 최신 한 줄로 (중복 빼기)
function indRepHTML() {
  const I = REPS.industry || [], S = DASH.stocks.filter((c) => mktOf(c.code) === "KR" && c.industry && !/우$/.test(c.name));
  const inds = [...new Set(["보유", "관심", "공동"].flatMap((g) => S.filter((c) => c.group === g).map((c) => c.industry)))];
  const cut = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10), newDeep = indUniq(I.filter((x) => x.deep && x.d >= cut)).slice(0, 10);
  const empty = [], body = inds.map((k) => {
    const L = I.filter((x) => x.inds.includes(k)), D = indUniq(L.filter((x) => x.deep)), R = indUniq(L.filter((x) => !x.deep));
    if (!L.length) { empty.push(k); return ""; }
    const who = [...new Set(S.filter((c) => c.industry === k).map((c) => `${c.name}${c.group === "보유" ? "" : `(${c.group})`}`))].join("·");
    return `<details class="card" style="margin-bottom:8px"><summary><b>${esc(k)}</b> <span class="src">${esc(who)} · ${L.length}개 · ⭐ ${D.length}</span></summary>
      ${D.length ? `<ul class="irl" style="list-style:none;padding-left:2px">${D.map(indRow).join("")}</ul>` : ""}
      ${R.length ? `<details style="margin-top:6px"${D.length ? "" : " open"}><summary class="src">그 밖의 리포트 ${R.length}개 (최신 순)</summary><ul class="irl" style="list-style:none;padding-left:2px">${R.map(indRow).join("")}</ul></details>` : ""}</details>`;
  }).join("");
  return `<div class="card" style="margin-bottom:10px"><b>🏭 산업 리포트 — 보유·관심·공동 종목 업종 · 최근 6개월</b>
    <div class="src">⭐ = 인뎁스 (20쪽 넘는 리포트 · 쪽수를 아직 못 센 건 제목에 연간전망·Outlook·심층) · 업종은 제목 낱말로 짝지어서 가끔 엉뚱하게 붙을 수 있어요 · 원문 = 한경 컨센서스 PDF · 확인 ${esc(REPS.updated_at || "")}</div>
    ${newDeep.length ? `<div style="margin-top:8px"><b>🆕 최근 30일 ⭐ 인뎁스</b></div><ul class="irl" style="list-style:none;padding-left:2px">${newDeep.map((x) => indRow(x).replace("</li>", ` <span class="qtag">${esc(x.inds.join("·"))}</span></li>`)).join("")}</ul>` : ""}</div>
    ${body}${empty.length ? `<div class="note src">6개월 동안 짝지어진 산업 리포트 없음: ${esc(empty.join(" · "))}</div>` : ""}`;
}
// 🔎 기업명 검색 (사용자 11/5): 우리 종목 + 한경 6개월 기업 리포트 전부(rep_all.json, 처음 입력할 때만 받음) + 산업 리포트 제목
let REPA = null, REP_Q = "", REP_PICK = "";
const repAllGet = async () => { if (!REPA) { try { REPA = await (await fetch("data/rep_all.json?t=" + Date.now(), { cache: "no-store" })).json(); } catch (_) { REPA = { rows: [] }; } } return REPA; };
const HK_PDF = "https://consensus.hankyung.com/analysis/downpdf?report_idx=";
function repFindHTML() {
  const q = REP_Q.trim().toLowerCase();
  if (!q) return "";
  const co = new Map(), hit = (name, code) => name.toLowerCase().includes(q) || code.toLowerCase().startsWith(q);
  for (const r of REPS?.stocks || []) if (hit(r.name, r.code)) co.set(r.code, { name: r.name, ours: r, n: 0 });
  for (const x of REPA?.rows || []) if (hit(x[2], x[1])) { if (!co.has(x[1])) co.set(x[1], { name: x[2], n: 0 }); co.get(x[1]).n++; }
  const C = [...co.entries()].sort((a, b) => !!b[1].ours - !!a[1].ours || b[1].n - a[1].n).slice(0, 12);
  const pick = REP_PICK && co.get(REP_PICK), P = pick ? (REPA?.rows || []).filter((x) => x[1] === REP_PICK) : [];
  const ind = (REPS?.industry || []).filter((x) => x.t.toLowerCase().includes(q)).slice(0, 8);
  return `<div class="card" style="margin-bottom:10px">${C.length ? `<div class="chips">${C.map(([c, v]) => `<button class="chip${c === REP_PICK ? " on" : ""}" data-find="${esc(c)}" data-ours="${v.ours ? 1 : ""}">${esc(v.name)} <span class="src">${v.ours ? esc(v.ours.group) + " · " : ""}${v.n ? `${v.n}개` : esc(c)}</span></button>`).join("")}</div>` : `<div class="src">'${esc(REP_Q)}' — 최근 6개월 한경 컨센서스 기업 리포트에 없는 이름이에요${REPA ? "" : " (목록 받는 중…)"}</div>`}
    ${pick ? `<div style="margin-top:8px"><b>${esc(pick.name)}</b> <span class="src">${esc(REP_PICK)} · 최근 6개월 ${P.length}개 · 한경 컨센서스</span><div class="tbl-wrap"><table class="compact"><thead><tr><th style="text-align:left">날짜 · 증권사</th><th style="text-align:left">제목</th><th>목표주가</th><th>의견</th></tr></thead><tbody>
      ${P.slice(0, 40).map((x) => `<tr><td style="text-align:left;white-space:nowrap"><span class="src">${esc(mdDay(x[0]))}</span> ${esc(x[6])}</td><td style="text-align:left;white-space:normal;min-width:12em"><a href="${HK_PDF}${esc(x[7])}" target="_blank" rel="noopener">${esc(x[3])}</a></td><td>${x[4] ? n(x[4], 0) + "원" : "-"}</td><td>${esc(x[5] || "")}</td></tr>`).join("")}</tbody></table></div></div>` : ""}
    ${ind.length ? `<div style="margin-top:8px"><b>🏭 산업 리포트 제목에 '${esc(REP_Q)}'</b></div><ul class="irl" style="list-style:none;padding-left:2px">${ind.map(indRow).join("")}</ul>` : ""}
    <div class="src" style="margin-top:4px">이름을 누르면 리포트 목록 · 보유·관심·공동 종목은 요약·목표가 변화까지 있는 칸으로 가요</div></div>`;
}
document.addEventListener("input", async (e) => {
  if (e.target.id !== "repQ") return;
  REP_Q = e.target.value; REP_PICK = "";
  $("#repFind").innerHTML = repFindHTML();
  if (REP_Q.trim() && !REPA) { await repAllGet(); $("#repFind").innerHTML = repFindHTML(); }
});
document.addEventListener("click", (e) => {
  const m = e.target.closest("#reportsBody .repmk button"), g = e.target.closest("#reportsBody .repgrp button"), f = e.target.closest("#repFind [data-find]");
  if (m) { REP_MKT = m.dataset.mk; loadReports(); }
  if (g) { REP_GRP = g.dataset.g; loadReports(); }
  if (f && f.dataset.ours) { REP_PICK = ""; location.hash = `#reports/${f.dataset.find}`; }
  else if (f) { REP_PICK = REP_PICK === f.dataset.find ? "" : f.dataset.find; $("#repFind").innerHTML = repFindHTML(); }
});
// 🎯 증권사 시각 (종목 상세, 핵심 이슈 아래): 요약 1개 + 최근 리포트 4개 → 리포트 탭으로
async function repBlock(code) {
  let r;
  try { r = (await repGet()).stocks.find((x) => x.code === code); } catch (_) { r = null; }
  try { await newsGet(); } catch (_) { /* 뉴스 없으면 해외 증권사 기사만 빠짐 */ }
  try { await tgGet(); } catch (_) { /* 텔레그램 채널 글만 빠짐 */ }
  await dgGet();
  const ib = ibHTML(code), tg = tgHTML(code, 5), has = repMerge(code, r).length;
  if (!has && !ib && !tg) return "";
  return `<h3>🎯 증권사 시각 <span class="src"><a href="#reports/${esc(code)}">리포트 탭에서 전체 보기 →</a></span></h3><div class="card">${has ? `${r ? repSum(r) : ""}${repFlowHTML(code)}${repRowsHTML(code, r, 4, true)}` : ""}
    ${tg ? `<details style="margin-top:6px"><summary class="src">📨 텔레그램 채널 글</summary>${tg}</details>` : ""}${ib}
    <div class="note"><a href="#reports/${esc(code)}">📑 ${esc(r?.name || "")} 리포트 전체 (요약·목표가 변화) 보기 →</a></div></div>`;
}
// 🌍 해외 증권사(골드만·JP모건·모건스탠리 등)가 한국 종목에 낸 리포트 — 원문이 비공개라 그걸 다룬 기사 (news.json ib)
const IB_FIRM = /골드만|JP모건|제이피모건|모건\s?스탠리|맥쿼리|씨티|노무라|UBS|CLSA|HSBC|번스타인|BofA|뱅크오브아메리카|메릴린치|도이치|바클레이즈|제프리스/i;
function ibHTML(code) {
  const L = (NEWS?.stocks?.find((x) => x.code === code)?.ib || []).slice(0, 5);
  return L.length ? `<div class="news-h" style="margin-top:10px">🌍 해외 증권사 리포트 (기사로 알려진 것 · 원문은 비공개)</div>${newsList(L)}` : "";
}

/* ---------- 📰 뉴스 탭: 내 종목 · 경쟁사 · 외신 (config/news.yaml, Google 뉴스 30일치 쌓임) ---------- */
let NEWS = null, NEWS_GRP = "전체", NEWS_CODE = "";  // NEWS_CODE = '#news/코드' 로 들어오면 그 종목만
const newsGet = async () => { if (!NEWS) NEWS = await (await fetch("data/news.json?t=" + Date.now(), { cache: "no-store" })).json(); return NEWS; };
// 📢 중요 공시 (data/filings.json): 공급계약(매출 10%+·글로벌/대기업) · 자사주 · 배당 · 시설투자 · 장래계획 · 임원·대주주 1억+ 장내 매매
let FILINGS = null;
async function filingsBlock(code) {
  if (FILINGS === null) { try { FILINGS = await (await fetch("data/filings.json?t=" + encodeURIComponent(DASH.updated_at))).json(); } catch (_) { FILINGS = {}; } }
  const rows = (FILINGS.companies?.[code] || []).slice(0, 20);  // 자료는 60건까지 (차트 📢 표시용) · 이 칸은 최근 20건만
  if (!rows.length) return "";
  const cap = DASH.stocks.find((x) => x.code === code)?.market_cap;
  return `<h3>📢 중요 공시 <span class="src">${esc(FILINGS.rule || "")} · ${esc(FILINGS.updated_at || "")}</span></h3><div class="card">
    <ul class="irl">${rows.map((r) => `<li><span class="src">${esc(r.d)}</span> <span class="qtag${r.lv === "bad" ? " bad" : r.lv === "good" ? "" : " muted"}">${esc(r.k)}</span> ${esc(r.t)}${r.x ? ` — <b>${esc(r.x)}</b>` : ""}${cap && r.amt && /공급계약|시설/.test(r.k) ? ` <span class="src">시총 대비 ${n((r.amt / cap) * 100, 1)}%</span>` : ""}${r.why ? ` <span class="src">· ${esc(r.why)}</span>` : ""}${r.u ? ` <a href="${esc(r.u)}" target="_blank" rel="noopener">공시</a>` : ""}</li>`).join("")}</ul></div>`;
}
async function loadNews() {
  try { await newsGet(); }
  catch (e) { $("#newsCards").innerHTML = `<div class="empty">뉴스를 아직 못 받았어요. 다음 데이터 갱신 뒤에 보여요.</div>`; return; }
  const nNew = (r) => ["own", "rivals", "en"].reduce((a, k) => a + (r[k] || []).filter((x) => x.new).length, 0);
  const grps = ["전체", ...new Set(NEWS.stocks.flatMap((r) => [r.group, ...(r.also || [])])), "🆕 새 기사"];
  $("#newsIntro").innerHTML = `${NEWS.stocks.length}개 종목 · 갱신 ${esc(NEWS.updated_at)} · 🆕 = 지난 갱신 뒤 새 기사 · 같은 기사를 여러 언론사가 쓰면 하나로 묶어 '외 N곳'<br><span class="src">${esc(NEWS.source)}</span>`;
  $("#newsGrp").innerHTML = grps.map((g) => `<button data-g="${esc(g)}" class="chip ${g === NEWS_GRP ? "on" : ""}">${esc(g)}</button>`).join("");
  const list = NEWS_CODE ? NEWS.stocks.filter((r) => r.code === NEWS_CODE)
    : NEWS.stocks.filter((r) => NEWS_GRP === "전체" || r.group === NEWS_GRP || (r.also || []).includes(NEWS_GRP) || (NEWS_GRP === "🆕 새 기사" && nNew(r)));
  $("#newsCards").innerHTML = (NEWS_CODE ? `<div class="note" style="grid-column:1/-1"><a href="#news">← 전체 종목 뉴스</a></div>` : "") + (list.map((r) => newsCard(r, nNew(r))).join("") || `<div class="empty">새 기사가 없어요.</div>`);
}
function newsList(xs, showK) {
  const li = (x) => `<li><a href="${esc(x.u)}" target="_blank" rel="noopener">${x.new ? '<span class="pill green">🆕</span> ' : ""}${esc(x.t)}</a>
    <span class="src">${esc(x.d.slice(5).replace("-", "/"))} · ${esc(x.s)}${x.n > 1 ? ` 외 ${x.n - 1}곳` : ""}${showK && x.k ? ` · ${esc(x.k)}` : ""}</span></li>`;
  if (!xs.length) return `<div class="src">최근 30일 기사 없음</div>`;
  return `<ul class="news">${xs.slice(0, 4).map(li).join("")}</ul>${xs.length > 4 ? `<details><summary class="src">더 보기 (${xs.length - 4}건)</summary><ul class="news">${xs.slice(4).map(li).join("")}</ul></details>` : ""}`;
}
function newsCard(r, nNew) {
  const pin = (p) => `<li>📌 <a href="${esc(p.u)}" target="_blank" rel="noopener">${esc(p.t)}</a><span class="src">${esc(p.d || "")} · ${esc(p.s || "")}</span>${p.memo ? `<span class="note">${esc(p.memo)}</span>` : ""}</li>`;
  return `<div class="card">
    <div style="display:flex;justify-content:space-between;gap:8px;align-items:baseline"><a href="#stock/${esc(r.code)}" style="color:inherit;text-decoration:none" title="상세 화면으로"><b style="font-size:17px">${esc(r.name)}</b></a>
      <span class="src">${esc(r.group)}${nNew ? ` · 🆕 ${nNew}건` : ""} · <a href="#stock/${esc(r.code)}">상세 화면</a></span></div>
    ${(r.issues || []).length ? `<ul class="irl">${r.issues.map((x) => `<li>${x.d ? `<span class="src">${esc(x.d)}</span> ` : ""}<b>${esc(x.t || x)}</b></li>`).join("")}</ul>` : ""}
    ${r.pins.length ? `<ul class="news">${r.pins.map(pin).join("")}</ul>` : ""}
    <div class="news-h">📰 내 종목</div>${newsList(r.own)}
    ${r.rival_terms.length ? `<div class="news-h">⚔️ 경쟁사 <span class="src">${esc(r.rival_terms.join(" · "))}</span></div>${newsList(r.rivals, true)}` : ""}
    ${r.en.length ? `<div class="news-h">🌍 외신 (영어)</div>${newsList(r.en)}` : ""}
  </div>`;
}
$("#newsGrp").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; NEWS_GRP = b.dataset.g; loadNews(); });

/* ---------- 관심종목 탭 (내 시트 '빠른 판단' 자동화) ---------- */
let WATCH = null;
async function loadWatch() {
  if (!WATCH) {
    try { WATCH = await (await fetch("data/watch.json?t=" + Date.now(), { cache: "no-store" })).json(); }
    catch (e) { $("#watchCards").innerHTML = `<div class="empty">관심종목 데이터를 불러오지 못했어요.</div>`; return; }
  }
  $("#watchIntro").innerHTML = `${WATCH.rows.length}개 종목 · 갱신 ${esc(WATCH.updated_at)}<br><span class="src">${esc(WATCH.note)}</span>`;
  let s = "up";
  try { s = localStorage.getItem("watchSort") || "up"; } catch (_) {}
  $("#watchSort").value = s;
  renderWatch(s);
}
function renderWatch(mode) {
  const rows = WATCH.rows.map((r, i) => ({ ...r, i }));
  const big = (k) => (a, b) => (b[k] ?? -1e9) - (a[k] ?? -1e9);
  const small = (k) => (a, b) => (a[k] ?? 1e9) - (b[k] ?? 1e9);
  const sorter = { up: big("up_pct"), down: big("down_pct"), up5: big("up5_pct"), down5: big("down5_pct"), peg: small("peg"), per: small("per26"), mdd: small("mdd"),
    cap: big("market_cap"), sheet: (a, b) => a.i - b.i }[mode] || big("up_pct");
  rows.sort(sorter);
  $("#watchCards").innerHTML = rows.map(watchCard).join("");
}
function watchRange(label, price, lo, hi, loPct, hiPct) {
  const pos = lo && hi && hi > lo ? Math.max(0, Math.min(100, ((price - lo) / (hi - lo)) * 100)) : null;
  if (pos == null) return `<div class="note">${label} 하방·상방: N/A (밴드 자료 부족)</div>`;
  return `<div class="sub" style="margin-top:8px;font-weight:700">${label} 밴드</div>
    <div class="range"><span class="dot" style="left:${pos}%"></span></div>
    <div class="rangelbl"><span>하방 ${n(lo)}<br><b class="${loPct < 0 ? "verdict red" : "verdict green"}" style="font-size:13px">${pct(loPct, 0, true)}</b></span>
      <span style="text-align:right">상방 ${n(hi)}<br><b class="verdict green" style="font-size:13px">${pct(hiPct, 0, true)}</b></span></div>`;
}
function watchCard(r) {
  const y = (k) => (r.op_yoy || {})[k];
  const yk = Object.keys(r.op_yoy || {});
  const cell = (label, v) => `<div>${label}<b>${v}</b></div>`;
  const Y = +kstToday().slice(2, 4), Yl = `${Y - 1}·${Y}E·${Y + 1}E`;  // watch.py 의 per25·per26·per27 = 작년·올해·내년 (해가 바뀌면 이름도 같이)
  const open = r.holding ? `onclick="location.hash='#stock/${esc(r.code)}'" style="cursor:pointer"` : "";
  return `<div class="card" ${open}>
    <div class="row1" style="display:flex;justify-content:space-between;gap:8px"><span class="name" style="font-weight:700;font-size:17px">${esc(r.name)}${r.holding ? '<span class="tag">보유</span>' : ""}</span>
      <span class="price" style="font-weight:700">${won(r.price)}</span></div>
    <div class="sub">시가총액 ${bigWon(r.market_cap)} · 적정가 기준 ${r.fair === "PBR" ? "PBR" : "선행 PER"} 밴드 ${r.stale ? '<span class="stale">⚠ 직전 데이터</span>' : ""}</div>
    ${watchRange("10년", r.price, r.down, r.up, r.down_pct, r.up_pct)}
    ${watchRange("5년", r.price, r.down5, r.up5, r.down5_pct, r.up5_pct)}
    <div class="mini">
      ${cell(`PER ${Yl}`, `${n(r.per25, 1)} · ${n(r.per26, 1)} · ${n(r.per27, 1)}`)}
      ${cell(`PBR ${Yl}`, `${n(r.pbr25, 2)} · ${n(r.pbr26, 2)} · ${n(r.pbr27, 2)}`)}
      ${cell(`PEG (${Y}E)`, n(r.peg, 2))}
      ${cell(`ROE ${Y}E`, pct(r.roe26))}
      ${cell(`부채비율 ${Y}E`, pct(r.debt26, 0))}
      ${cell("고점 대비", `${pct(r.mdd, 0)}`)}
      ${cell("EPS 성장(26~28)", pct(r.eps_g, 0, true))}
      ${cell("매출 성장(25~27)", pct(r.sales_g, 0, true))}
      ${cell(`영업이익 YoY ${yk.map((k) => k).join("·")}`, yk.map((k) => (y(k) == null ? "-" : n(y(k), 0) + "%")).join(" · "))}
    </div>
    <div class="note src">52주 최고가 ${n(r.high52)} · 10년 밴드 ${esc(r.band_from || "")}~ (하단 ${n(r.band_low, 2)} / 평균 ${n(r.band_avg, 2)} / 상단 ${n(r.band_high, 2)}배) · 5년 밴드 ${esc(r.band5_from || "")}~ (하단 ${n(r.band5_low, 2)} / 평균 ${n(r.band5_avg, 2)} / 상단 ${n(r.band5_high, 2)}배)${r.holding ? " · 누르면 상세 화면" : ""}</div>
  </div>`;
}

/* ---------- 전체 ---------- */
// 🚨 데이터 갱신이 끝까지 안 됐을 때 모든 탭 맨 위에 (data/run_status.json ← update.yml '갱신 상태 기록') + 시간이 모자라 직전 값으로 둔 종목
let RUNST = null;
function runAlertHTML(rs, s) {
  const st = s?.stale || [], fl = s?.failures || [];
  // 사용자 11/30 "갱신 안 된 것들은 지금처럼 제일 위에" → 못 받은 항목 이름도 모든 탭 맨 위에 (자세한 이유는 보유 탭 ⚠ 칸)
  const fails = fl.length ? `<div class="warnbox" style="margin-top:8px">⚠ 이번 갱신에서 못 받은 항목 ${fl.length}개 (직전 값으로 보여 줘요): ${fl.map((f) => `<b>${esc(f.item)}</b>`).join(" · ")}</div>` : "";
  if (rs && !rs.ok) return fails + `<div class="warnbox" style="margin-top:8px;border-color:var(--bad);background:var(--bad-bg)">🚨 <b>데이터 갱신이 끝까지 안 됐어요</b> <span class="src">(${esc(rs.at)} · ${rs.attempt}/${rs.max}번째 시도${rs.outcome === "cancelled" ? " · 시간 초과" : ""})</span><br>
    화면 숫자는 <b>${esc(rs.data_at || "-")}</b> 갱신 기준이에요. ${rs.attempt < rs.max ? "자동으로 다시 시도하고 있어요." : `${rs.max}번 다 실패해서 다음 예약 갱신(평일 07:30·18:30) 때 다시 해요.`}${rs.last_ok ? ` · 마지막 성공 ${esc(rs.last_ok)}` : ""} · <a href="${esc(rs.url)}" target="_blank" rel="noopener">작업 기록</a></div>`;
  return fails + (st.length ? `<div class="warnbox" style="margin-top:8px">⏱ 이번 갱신은 시간이 모자라 ${st.length}종목(${st.map(esc).join("·")})을 직전 값으로 뒀어요 — 다음 갱신 때 다시 계산해요.</div>` : "");
}
// 🔑 PC 의 Claude 로그인 끝나는 날 (data/pc_login.json ← tools/ir_live.ps1 매시간) — 7일 전부터 모든 탭 맨 위에 (사용자 12/4)
let PCLOGIN = null;
function loginAlertHTML(L) {
  if (!L) return "";
  const end = L.expires ? new Date(L.expires) : null, left = end ? Math.floor((end - Date.now()) / 864e5) : -1;
  if (L.logged_in && left > 7) return "";
  const gone = !L.logged_in || left < 0, md = end ? ` (${end.getMonth() + 1}/${end.getDate()})` : "";
  return `<div class="warnbox" style="margin-top:8px${gone ? ";border-color:var(--bad);background:var(--bad-bg)" : ""}">🔑 <b>${gone ? "PC 의 Claude 로그인이 끝났어요" : `PC 의 Claude 로그인이 ${left ? left + "일 뒤" : "오늘"}${md} 끝나요`}</b><br>
    ${gone ? "리포트 한 장 요약·실적발표 요약·일요일 일정 점검이 멈춰 있어요." : "끝나면 리포트 한 장 요약·실적발표 요약·일요일 일정 점검이 멈춰요."} Claude 채팅창에 <code>! claude auth login</code> 을 써 주세요.</div>`;
}
function renderAll() {
  const s = DASH.status;
  $("#updated").textContent = `마지막 갱신 ${DASH.updated_at} (KST)`;
  const chip = $("#statusChip");
  chip.hidden = false;
  const nf = s.failures.length, bad = RUNST && !RUNST.ok;
  chip.className = "status-chip" + (nf || bad ? "" : " ok");
  chip.textContent = bad ? "🚨 갱신 실패" : nf ? `⚠ 실패 ${nf}건` : "✓ 모두 정상";
  $("#runAlert").innerHTML = loginAlertHTML(PCLOGIN) + runAlertHTML(RUNST, s);
  $("#failBox").innerHTML = nf || s.blocked.length ? `<details class="fail card" style="margin-top:12px" ${nf ? "" : ""}>
      <summary>${nf ? `⚠ 이번 갱신에서 ${nf}개 항목을 못 받아서 직전 값을 보여주고 있어요` : "ℹ 대체 출처를 쓴 항목"}</summary>
      <ul>${s.failures.map((f) => `<li><b>${esc(f.item)}</b> — ${esc(f.reason)}</li>`).join("")}
      ${s.blocked.map((b) => `<li>${esc(b.source)}: ${esc(b.reason)}</li>`).join("")}</ul></details>` : "";
  const b = DASH.settings.bond_signal;
  $("#ruleLine").textContent = `비율 = 주식 선행 PER ÷ 채권 환산 PER(1 ÷ 금리). ${b.green_max} 이하 🟢 매력 · ${b.yellow_max} 이하 🟡 중립 · 그 위 🔴 위험`;
  $("#marketSignals").innerHTML =
    marketCard(DASH.signals.us, DASH.rates.us10y, null, "us") +
    marketCard(DASH.signals.kr, DASH.rates.kr3y, DASH.rates.kr10y ? { label: "국고채 10년", latest: DASH.rates.kr10y.latest } : null, "kr");
  drawMarketCharts();
  renderTop();
  renderCmp();
  renderCards();
  kospiCard();
  spBand();
  crossCheck();
  const srcs = new Set();
  for (const r of Object.values(DASH.rates)) if (r?.source) srcs.add(r.source);
  for (const k of ["sp500_trailing", "sp500_forward", "kospi_forward"]) if (DASH.market[k]?.source) srcs.add(DASH.market[k].source.split(" (")[0]);
  ["네이버 증권", "와이즈리포트", "OpenDART"].forEach((x) => srcs.add(x));
  $("#footer").innerHTML = `<p><b>투자 판단 참고용</b>이에요. 매수·매도 추천이 아니며, 숫자는 출처의 사정으로 틀리거나 늦을 수 있어요.</p>
    <p>데이터 출처: ${[...srcs].map(esc).join(" · ")}</p>
    <p>💱 외화 금액 옆 괄호 (약 ○원) = 오늘 환율로 바꾼 대략의 원화 (그때 환율 아님)</p>
    <p>마지막 갱신: ${esc(DASH.updated_at)} KST · 갱신 시각: 전체 = 평일 07:30, 18:30 · 리포트·텔레그램·뉴스 = 매일 07:30, 17:30 + 일~목 19:30~01:30 매시간</p>`;
}

async function load() {
  try {
    const r = await fetch("data/dashboard.json?t=" + Date.now(), { cache: "no-store" });
    DASH = await r.json();
    try { PROFILES = await (await fetch("data/profiles.json?t=" + Date.now(), { cache: "no-store" })).json() || {}; } catch (_) { PROFILES = {}; }
    try { EARNINGS = await (await fetch("data/earnings.json?t=" + Date.now(), { cache: "no-store" })).json() || {}; } catch (_) { EARNINGS = {}; }
    try { IRCAL = await (await fetch("data/ir_calendar.json?t=" + Date.now(), { cache: "no-store" })).json() || { items: [] }; } catch (_) { IRCAL = { items: [] }; }
    try { IRB = await (await fetch("data/ir_brief.json?t=" + Date.now(), { cache: "no-store" })).json() || {}; } catch (_) { IRB = {}; }
    try { GPMX = await (await fetch("data/gpm_est.json?t=" + Date.now(), { cache: "no-store" })).json() || {}; } catch (_) { GPMX = {}; }  // 📊 GPM 증권사 추정 (비교표 수익성)
    try { [EXP, TN, XT] = await Promise.all(["exports", "tour_nat", "exp_ten"].map((f) => fetch(`data/${f}.json?t=` + Date.now(), { cache: "no-store" }).then((r) => r.json()).catch(() => ({})))); } catch (_) { EXP = {}; TN = {}; XT = {}; }  // ‼️ 📦 카드 꼬리표 (1~10일 잠정 포함)
    feedGet().then(feedBadge);  // 🔔 탭 이름 옆 오늘 새 소식 수
    try { PBR = await (await fetch("data/pbr_watch.json?t=" + Date.now(), { cache: "no-store" })).json(); } catch (_) { /* 📌 코멘트·기준선만 빠짐 */ }
    try { CYC = await (await fetch("data/cycle_dd.json?t=" + Date.now(), { cache: "no-store" })).json(); } catch (_) { CYC = null; }  // 📉 고점 대비 낙폭 사이클
    try { EVENTS = await (await fetch("data/events.json?t=" + Date.now(), { cache: "no-store" })).json() || []; } catch (_) { EVENTS = []; }
    try { SOMONG = await (await fetch("data/somong.json?t=" + Date.now(), { cache: "no-store" })).json() || {}; } catch (_) { SOMONG = {}; }
    try { CAPEX = await (await fetch("data/capex.json?t=" + Date.now(), { cache: "no-store" })).json() || {}; } catch (_) { CAPEX = {}; }  // 🇺🇸 탭 빅테크 현금흐름
    try { RUNST = await (await fetch("data/run_status.json?t=" + Date.now(), { cache: "no-store" })).json(); } catch (_) { RUNST = null; }  // 🚨 갱신 실패 알림
    try { PCLOGIN = await (await fetch("data/pc_login.json?t=" + Date.now(), { cache: "no-store" })).json(); } catch (_) { PCLOGIN = null; }  // 🔑 PC 로그인 끝나는 날
  } catch (e) {
    $("#updated").textContent = "데이터를 불러오지 못했어요";
    return;
  }
  renderAll();
  route();
  // 💱 환율 받고 나서 이미 그려진 글자도 한 번 바꿈 (그 뒤는 MutationObserver 가 자동)
  fetch("data/peers.json?t=" + encodeURIComponent(DASH.updated_at)).then((r) => r.json()).then((j) => { PEERS ??= j; FXR = j?.fx || null; wonDOM(document.body); }).catch(() => {});
}

for (const id of ["#stockCards", "#watchFull", "#jointCards"]) $(id).addEventListener("click", (e) => {
  const b = e.target.closest(".stock"); if (!b || e.target.closest(".pseg, .scenseg, .dwm, details")) return;  // 주가 기간·강세장 탭·작은 캔들·예전 그림 열기는 상세로 넘어가지 않음
  const sm = e.target === b && [...b.querySelectorAll("details > summary")].find((s) => { const r = s.getBoundingClientRect(); return e.clientY >= r.top && e.clientY <= r.bottom && e.clientX < r.left + 40; });  // 사용자 12/5 "▶ 단추만 눌러도 상세로 넘어감 (컴퓨터)" — ▶ 바로 왼쪽 카드 여백을 눌러도 접기 단추로 · 접힌 칸 안(details) 은 전부 상세로 안 넘어감
  if (sm) { sm.parentElement.open = !sm.parentElement.open; return; }
  GOTO = e.target.closest("[data-go]")?.dataset.go || null;  // ‼️ 수출 꼬리표 → 상세 '📦 수출·입국' 칸으로
  location.hash = `#stock/${b.dataset.code}`;
});
$("#watchSort").addEventListener("change", (e) => {
  try { localStorage.setItem("watchSort", e.target.value); } catch (_) {}
  if (WATCH) renderWatch(e.target.value);
});
$("#sortSeg").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  sortMode = b.dataset.sort;
  $("#sortSeg").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
  try { localStorage.setItem("sort", sortMode); } catch (_) {}
  renderCards();
});
$("#backBtn").addEventListener("click", () => {
  if (history.length > 1 && location.hash) history.back(); else { location.hash = ""; closeSheet(); }
});
window.addEventListener("hashchange", route);
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { if (DASH) { renderAll(); route(); } });
try {
  const s = localStorage.getItem("sort");
  if (s) { sortMode = s; document.querySelectorAll("#sortSeg button").forEach((x) => x.classList.toggle("on", x.dataset.sort === s)); }
} catch (_) {}
// ↑ 맨 위로 단추 (사용자 12/1): 한 화면쯤 내리면 보임 · 종목 상세가 열려 있으면 상세 안에서 맨 위로
(() => {
  const b = $("#toTop"), sh = $("#sheet"), box = () => (sh.classList.contains("open") ? sh : document.scrollingElement);
  const upd = () => { b.hidden = box().scrollTop < innerHeight * 0.8; };
  document.addEventListener("scroll", upd, { capture: true, passive: true });  // capture = 상세 시트 안 스크롤도 잡음
  new MutationObserver(upd).observe(sh, { attributes: true, attributeFilter: ["class"] });  // 상세 열고 닫을 때
  b.addEventListener("click", () => box().scrollTo({ top: 0, behavior: "smooth" }));
})();
load();
