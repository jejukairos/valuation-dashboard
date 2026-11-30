"use strict";
// 📊 핀비즈식 차트 (사용자 12/1 "핀비즈 유료 화면처럼 — 이동평균 5·20·50·100·200일, 매물대는 단추로 켜고 끄고, 아래 RSI, 추세선·지지선·저항선은 알아서, 기존 차트엔 방해 안 되게 따로 탭")
//   ✏️ 내 차트(draw.js)와 따로: 여기선 손으로 못 긋고 저장도 안 함. 가격은 내 차트와 같은 곳에서 받음 (dwLoad — 핀비즈에서 가져오지 않음, 그쪽 약관이 자동 수집을 막음).
//   색은 핀비즈 그대로: 초록 = 오른 날 · 빨강 = 내린 날 (다른 탭과 반대)
//   shortcut: 일봉만 · 기간 단추로만 바꿈 (끌어서 옮기기·벌려서 키우기 없음), 필요하면 내 차트처럼 손가락 움직임 붙이기
const FV_MA = [[5, "#8d8d8d"], [20, "ink"], [50, "#e0453a"], [100, "#1fb141"], [200, "#2962ff"]];
const FV_RNG = [[63, "3개월"], [126, "6개월"], [252, "1년"], [504, "2년"]];
const FV_UP = "#1e9e55", FV_DN = "#d8443c", FV_TR = "#9c27b0", FV_HZ = "#f08c00";
const FV = { init: false, code: "", name: "", dec: 0, grp: "보유", rng: 126, vp: true, al: true, extra: [], B: null, cur: -1, G: null, raf: 0, head: "" };
const fvGet = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (_) { return d; } };
const fvSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* 저장 공간이 없으면 그냥 넘어감 */ } };
const fvVol = (v) => (v >= 1e8 ? n(v / 1e8, 1) + "억" : v >= 1e4 ? n(v / 1e4, v >= 1e6 ? 0 : 1) + "만" : n(v));

// ── 계산 (화면과 따로, fvTest 가 확인)
function fvSma(c, p) { const o = new Array(c.length).fill(null); let s = 0; for (let i = 0; i < c.length; i++) { s += c[i]; if (i >= p) s -= c[i - p]; if (i >= p - 1) o[i] = s / p; } return o; }
function fvRsi(c, p = 14) {  // 와일더 방식 (핀비즈·증권사 화면과 같은 식)
  const o = new Array(c.length).fill(null); let g = 0, l = 0;
  for (let i = 1; i < c.length; i++) {
    const d = c[i] - c[i - 1], u = Math.max(d, 0), dn = Math.max(-d, 0);
    if (i <= p) { g += u / p; l += dn / p; } else { g = (g * (p - 1) + u) / p; l = (l * (p - 1) + dn) / p; }
    if (i >= p) o[i] = l === 0 ? (g === 0 ? 50 : 100) : 100 - 100 / (1 + g / l);
  }
  return o;
}
// 매물대: 보이는 기간의 거래량을 가격 칸(24칸)에 나눠 담음 — 그날 저가~고가에 걸친 칸에 똑같이 나눔 · 오른 날 / 내린 날 따로
function fvProfile(b, i0, i1, lo, hi, nb = 24) {
  const up = new Array(nb).fill(0), dn = new Array(nb).fill(0), st = (hi - lo) / nb || 1, k = (p) => Math.max(0, Math.min(nb - 1, Math.floor((p - lo) / st)));
  for (let i = i0; i <= i1; i++) { const a = k(b.l[i]), z = k(b.h[i]), t = b.c[i] >= b.o[i] ? up : dn; for (let j = a; j <= z; j++) t[j] += b.v[i] / (z - a + 1); }
  return { up, dn, st };
}
// 꺾인 자리: 앞뒤 k 봉 가운데 가장 높은(낮은) 봉 [봉 번호, 가격] — 맨 끝 2봉은 아직 몰라서 뺌
function fvPivots(b, i0, i1, k) {
  const H = [], L = [];
  for (let i = i0 + 1; i <= i1 - 2; i++) {
    let hi = true, lo = true;
    for (let j = Math.max(i0, i - k); j <= Math.min(i1, i + k); j++) { if (b.h[j] > b.h[i]) hi = false; if (b.l[j] < b.l[i]) lo = false; }
    if (hi && !(H.length && i - H.at(-1)[0] <= k)) H.push([i, b.h[i]]);
    if (lo && !(L.length && i - L.at(-1)[0] <= k)) L.push([i, b.l[i]]);
  }
  return { H, L };
}
// 추세선: 꺾인 자리 두 곳을 이은 선 가운데, 그 뒤 종가가 선을 1.2%(출렁이는 종목은 4%까지) 넘게 벗어난 적이 없는 것 (맨 끝 3봉은 봐줌 = 막 넘어선 것도 보이게).
//   가장 최근 꺾인 자리를 지나는 선부터 찾음 (옛날 고점끼리 이은 먼 선보다 지금 주가 가까운 선) → 같으면 닿은 횟수가 많은 것 → 더 긴 것.
//   top = 고점 잇는 선 (종가가 위로 못 넘음) · 아니면 저점 잇는 선
function fvTrend(b, P, i0, i1, top, lo, hi) {
  let rg = 0; for (let i = i0; i <= i1; i++) rg += (b.h[i] - b.l[i]) / b.c[i] / (i1 - i0 + 1);
  const sg = top ? 1 : -1, gap = Math.max(8, Math.round((i1 - i0) / 8)), tol = Math.max(0.012, Math.min(0.04, rg / 2));  // 많이 출렁이는 종목은 더 봐줌 (하루 평균 오르내림의 절반, 1.2~4%)
  for (let y = P.length - 1; y > 0 && y >= P.length - 2; y--) {  // 가장 최근 꺾인 자리 2곳까지만 — 거기에 맞는 선이 없으면 '지금은 없음' (옛 선을 억지로 안 그림)
    let best = null;
    for (let x = 0; x < y; x++) {
      const [ia, pa] = P[x], [ib, pb] = P[y];
      if (ib - ia < gap) continue;
      const m = (pb - pa) / (ib - ia), at = (j) => pa + m * (j - ia), end = at(i1);
      if (!(end > lo - (hi - lo) * 0.1 && end < hi + (hi - lo) * 0.1)) continue;  // 지금 화면 밖으로 나간 선은 뺌
      let ok = true;
      for (let j = ia; j <= i1 - 3 && ok; j++) if (sg * (b.c[j] - at(j)) > at(j) * tol) ok = false;
      if (!ok) continue;
      const t = P.filter(([j, p]) => j >= ia && Math.abs(p - at(j)) <= at(j) * tol).length, sc = t * 1e4 + (i1 - ia);
      if (!best || sc > best.sc) best = { ia, pa, m, t, sc, end };
    }
    if (best) return best;
  }
  return null;
}
// 가로 지지·저항: 꺾인 자리 가격이 1.5% 안에 2번 넘게 모인 곳 — 지금 종가 위 가까운 2개 = 저항 · 아래 가까운 2개 = 지지
function fvLevels(H, L, last) {
  const G = [];
  for (const [i, p] of [...H, ...L].sort((a, b) => a[1] - b[1])) { const g = G.at(-1); if (g && p <= g.p * 1.015) { g.s += p; g.n++; g.p = g.s / g.n; g.i = Math.min(g.i, i); } else G.push({ p, s: p, n: 1, i }); }
  const ok = G.filter((g) => g.n >= 2);
  return { res: ok.filter((g) => g.p > last).slice(0, 2), sup: ok.filter((g) => g.p <= last).slice(-2) };
}
function fvAuto(b, i0, i1) {
  let lo = Infinity, hi = -Infinity;
  for (let i = i0; i <= i1; i++) { lo = Math.min(lo, b.l[i]); hi = Math.max(hi, b.h[i]); }
  const { H, L } = fvPivots(b, i0, i1, Math.max(4, Math.min(12, Math.round((i1 - i0 + 1) / 25))));
  return { top: fvTrend(b, H, i0, i1, true, lo, hi), bot: fvTrend(b, L, i0, i1, false, lo, hi), ...fvLevels(H, L, b.c[i1]) };
}

// ── 화면
const fvAsk = () => { if (!FV.raf) FV.raf = requestAnimationFrame(fvRender); };
function fvRender() {
  FV.raf = 0;
  const b = FV.B, cv = $("#fvCv"), W = $("#fvBox").clientWidth;
  if (!b || !W || $("#fvView").hidden) return;
  const dpr = window.devicePixelRatio || 1, top = 8, ph = Math.round(Math.max(280, Math.min(520, W * 0.6))), rh = 110, ry0 = top + ph + 12, bx = 22, H = ry0 + rh + bx;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); cv.style.height = H + "px"; }
  const c = cv.getContext("2d"), K = { bg: css("--surface"), ink: css("--ink"), ink2: css("--ink-2"), grid: css("--grid"), mut: css("--muted") };
  const col = (v) => (v === "ink" ? K.ink : v), fmt = (v) => n(v, FV.dec);
  c.setTransform(dpr, 0, 0, dpr, 0, 0); c.fillStyle = K.bg; c.fillRect(0, 0, W, H);
  c.font = "11px system-ui, sans-serif"; c.textBaseline = "middle";
  const i1 = b.N - 1, i0 = Math.max(0, b.N - FV.rng), nv = i1 - i0 + 1;
  let lo = Infinity, hi = -Infinity, vmax = 1;
  for (let i = i0; i <= i1; i++) { lo = Math.min(lo, b.l[i]); hi = Math.max(hi, b.h[i]); vmax = Math.max(vmax, b.v[i]); }
  const ax = Math.ceil(c.measureText(fmt(hi)).width) + 14, pw = W - ax, bw = pw / (nv + 3), sp = hi - lo || hi * 0.1;
  const p0 = lo - sp * 0.24, p1 = hi + sp * 0.06, X = (i) => (i - i0 + 0.5) * bw, Y = (p) => top + ((p1 - p) / (p1 - p0)) * ph, RY = (v) => ry0 + ((100 - v) / 100) * rh;
  FV.G = { bw, i0, i1 };
  const line = (x1, y1, x2, y2) => { c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke(); };
  const tag = (y, t, bg, fg) => { c.fillStyle = bg; c.fillRect(pw, y - 9, ax, 18); c.fillStyle = fg; c.textAlign = "left"; c.fillText(t, pw + 5, y + 0.5); };
  const clip = (y, h, f) => { c.save(); c.beginPath(); c.rect(0, y, pw, h); c.clip(); f(); c.restore(); };
  const path = (arr, yf) => { c.beginPath(); let on = false; for (let i = i0; i <= i1; i++) { if (arr[i] == null) { on = false; continue; } if (on) c.lineTo(X(i), yf(arr[i])); else c.moveTo(X(i), yf(arr[i])); on = true; } c.stroke(); };
  // 가격 눈금 (점선) · 달 세로줄
  const raw = (p1 - p0) / 6, e10 = 10 ** Math.floor(Math.log10(raw)), fr = raw / e10, st = (fr < 1.5 ? 1 : fr < 3.5 ? 2 : fr < 7.5 ? 5 : 10) * e10;
  c.strokeStyle = K.grid; c.lineWidth = 1; c.setLineDash([3, 3]);
  for (let p = Math.max(st, Math.ceil(p0 / st) * st); p < p1; p += st) { line(0, Y(p), pw, Y(p)); c.fillStyle = K.ink2; c.textAlign = "left"; c.fillText(fmt(p), pw + 5, Y(p)); }
  let lx = -99;
  for (let i = i0 + 1; i <= i1; i++) {
    const [y, m] = dwYmd(dwDay(b.t[i])), pm = dwYmd(dwDay(b.t[i - 1]))[1];
    if (m === pm) continue;
    line(X(i), top, X(i), ry0 + rh);
    if (X(i) - lx > 30) { c.fillStyle = K.ink2; c.textAlign = "center"; c.fillText(m === 0 ? `${String(y).slice(2)}년` : `${m + 1}월`, Math.max(14, X(i)), H - bx / 2); lx = X(i); }
  }
  c.setLineDash([]);
  // 매물대 (왼쪽에서 가로 막대: 초록 = 오른 날 거래 · 빨강 = 내린 날 거래)
  if (FV.vp) {
    const vp = fvProfile(b, i0, i1, lo, hi), mx = Math.max(1, ...vp.up.map((u, k) => u + vp.dn[k]));
    c.globalAlpha = 0.3;
    vp.up.forEach((u, k) => { const y = Y(lo + (k + 1) * vp.st), h = Math.max(1, Y(lo + k * vp.st) - y - 1), wu = (u / mx) * pw * 0.38, wd = (vp.dn[k] / mx) * pw * 0.38; c.fillStyle = FV_UP; c.fillRect(0, y, wu, h); c.fillStyle = FV_DN; c.fillRect(wu, y, wd, h); });
    c.globalAlpha = 1;
  }
  // 거래량 (아래 16%) · 캔들
  const vh = ph * 0.16, cw = Math.max(1, Math.min(14, bw * 0.7));
  c.globalAlpha = 0.45;
  for (let i = i0; i <= i1; i++) { const h = (b.v[i] / vmax) * vh; c.fillStyle = b.c[i] >= b.o[i] ? FV_UP : FV_DN; c.fillRect(X(i) - cw / 2, top + ph - h, cw, h); }
  c.globalAlpha = 1; c.fillStyle = K.mut; c.textAlign = "left"; c.fillText("거래량 최대 " + fvVol(vmax), 4, top + ph - vh - 7);
  for (let i = i0; i <= i1; i++) {
    const u = b.c[i] >= b.o[i], x = X(i), y1 = Y(Math.max(b.o[i], b.c[i])), y2 = Y(Math.min(b.o[i], b.c[i]));
    c.strokeStyle = c.fillStyle = u ? FV_UP : FV_DN; c.lineWidth = 1; line(x, Y(b.h[i]), x, Y(b.l[i])); c.fillRect(x - cw / 2, y1, cw, Math.max(1, y2 - y1));
  }
  // 이동평균선 5개
  clip(top, ph, () => { for (const [p, cl] of FV_MA) { c.strokeStyle = col(cl); c.lineWidth = p >= 50 ? 1.6 : 1.2; path(b.ma[p], Y); } });
  // 자동 선: 보라 = 추세선 (실선) · 주황 = 가로 지지·저항 (점선)
  const A = FV.al ? fvAuto(b, i0, i1) : null;
  if (A) clip(top, ph, () => {
    c.lineWidth = 1.6; c.strokeStyle = FV_TR;
    for (const t of [A.top, A.bot]) if (t) line(X(t.ia), Y(t.pa), X(i1 + 3), Y(t.pa + t.m * (i1 + 3 - t.ia)));
    c.strokeStyle = FV_HZ; c.setLineDash([6, 4]); c.textAlign = "right";
    for (const [L, nm] of [[A.res, "저항"], [A.sup, "지지"]]) for (const g of L) { line(X(g.i), Y(g.p), pw, Y(g.p)); c.fillStyle = FV_HZ; c.fillText(`${nm} ${fmt(g.p)}`, pw - 4, Y(g.p) - 7); }
    c.setLineDash([]);
  });
  // 지금 가격 꼬리표 (핀비즈처럼 노란 칸) · 이동평균 이름표 (왼쪽 위, 고른 날 값)
  const j = FV.cur >= i0 && FV.cur <= i1 ? FV.cur : i1;
  tag(Y(b.c[i1]), fmt(b.c[i1]), "#ffe600", "#111");
  const LG = [...FV_MA].reverse().map(([p, cl]) => [`${p}일선 · ${b.ma[p][j] == null ? "자료 모자람" : fmt(b.ma[p][j])}`, col(cl)]);
  c.textAlign = "left"; c.globalAlpha = 0.72; c.fillStyle = K.bg; c.fillRect(2, top, Math.max(...LG.map(([t]) => c.measureText(t).width)) + 8, LG.length * 15 + 4); c.globalAlpha = 1;
  LG.forEach(([t, cl], k) => { c.fillStyle = cl; c.fillText(t, 6, top + 10 + k * 15); });
  // RSI 14 (아래 칸): 70 위 = 과열 쪽 · 30 아래 = 침체 쪽
  c.strokeStyle = K.grid; c.strokeRect(0.5, ry0 + 0.5, pw - 1, rh - 1);
  for (const v of [20, 40, 60, 80]) { c.fillStyle = K.ink2; c.textAlign = "left"; c.fillText(v, pw + 5, RY(v)); }
  c.strokeStyle = "#d86fd0"; line(0, RY(70), pw, RY(70)); c.strokeStyle = "#4aa3df"; line(0, RY(30), pw, RY(30));
  c.strokeStyle = FV_DN; c.setLineDash([4, 4]); line(0, RY(50), pw, RY(50)); c.setLineDash([]);
  const band = (y, h, base, cl) => { c.save(); c.beginPath(); c.rect(0, y, pw, h); c.clip(); c.beginPath(); c.moveTo(X(i0), RY(base)); for (let i = i0; i <= i1; i++) c.lineTo(X(i), RY(b.rsi[i] ?? base)); c.lineTo(X(i1), RY(base)); c.fillStyle = cl; c.globalAlpha = 0.45; c.fill(); c.restore(); };
  band(RY(30), RY(0) - RY(30), 30, "#4aa3df"); band(ry0, RY(70) - ry0, 70, "#d86fd0");
  c.strokeStyle = K.ink; c.lineWidth = 1.3; path(b.rsi, RY);
  c.fillStyle = K.ink2; c.textAlign = "left"; c.font = "bold 11px system-ui, sans-serif"; c.fillText(`RSI 14 · ${b.rsi[j] == null ? "-" : n(b.rsi[j], 2)}`, 6, ry0 + 10); c.font = "11px system-ui, sans-serif";
  if (b.rsi[i1] != null) tag(RY(b.rsi[i1]), n(b.rsi[i1], 2), K.ink2, K.bg);
  // 고른 날 세로줄
  if (j !== i1) { c.strokeStyle = K.mut; c.lineWidth = 1; c.setLineDash([2, 3]); line(X(j), top, X(j), ry0 + rh); c.setLineDash([]); }
  // 머리글 (이름 · 날짜 · 그날 오르내림 · 시고저종 · 거래량) — 글자가 바뀔 때만 다시 씀
  const ch = j ? b.c[j] - b.c[j - 1] : 0, pc = j ? (ch / b.c[j - 1]) * 100 : 0, sgn = ch >= 0 ? "+" : "";
  const head = `<div class="fvh1"><b>${esc(FV.name)}</b><span class="src">${dwDateLab(dwDay(b.t[j]), "d")}</span><b style="color:${ch >= 0 ? FV_UP : FV_DN}">${sgn}${fmt(ch)} (${sgn}${n(pc, 2)}%)</b></div>
    <div class="src">시 ${fmt(b.o[j])} · 고 ${fmt(b.h[j])} · 저 ${fmt(b.l[j])} · 종 <b>${fmt(b.c[j])}</b> · 거래량 ${fvVol(b.v[j])}${j !== i1 ? " · 빈 곳을 벗어나면 오늘로" : ""}</div>`;
  if (head !== FV.head) { FV.head = head; $("#fvHead").innerHTML = head; }
  const pos = (t) => { const v = t.end, d = ((b.c[i1] - v) / v) * 100; return `지금 자리 ${fmt(v)} (종가가 그보다 ${n(Math.abs(d), 1)}% ${d >= 0 ? "위" : "아래"} · ${t.t}번 닿음)`; };
  const lv = (L) => L.map((g) => `${fmt(g.p)} (${g.n}번)`).join(" · ");
  const note = !FV.al ? "" : `<b>📐 자동 선</b> (우리 규칙으로 계산 · 참고용)<br><span style="color:${FV_TR}">━</span> 고점 잇는 선: ${A.top ? pos(A.top) : "지금은 없음"}<br><span style="color:${FV_TR}">━</span> 저점 잇는 선: ${A.bot ? pos(A.bot) : "지금은 없음"}<br>
    <span style="color:${FV_HZ}">┅</span> 가로 저항: ${lv(A.res) || "보이는 기간 안엔 없음"} · 가로 지지: ${lv(A.sup) || "보이는 기간 안엔 없음"}`;
  if (note !== FV.note) { FV.note = note; $("#fvAuto").innerHTML = note; $("#fvAuto").hidden = !note; }
}

function fvPickDraw() {
  const list = FV.grp === "검색" ? FV.extra : DASH.stocks.filter((c) => (c.group || "보유") === FV.grp), GL = { 검색: "🔎 종목 검색", 지수: "📊 지수·ETF" };
  const chip = (code, name, sub) => `<button class="chip${code === FV.code ? " on" : ""}" data-code="${esc(code)}">${esc(name)}${sub ? ` <span class="src">${esc(sub)}</span>` : ""}</button>`;
  $("#fvPick").innerHTML = `<div class="dwbar"><div class="seg">${["보유", "관심", "공동", "지수", "검색"].map((g) => `<button data-g="${g}" class="${g === FV.grp ? "on" : ""}">${GL[g] || g}</button>`).join("")}</div>
    <div class="seg">${FV_RNG.map(([k, l]) => `<button data-rng="${k}" class="${k === FV.rng ? "on" : ""}">${l}</button>`).join("")}</div>
    <div class="seg"><button data-tg="vp" class="${FV.vp ? "on" : ""}" aria-pressed="${FV.vp}">▤ 매물대</button><button data-tg="al" class="${FV.al ? "on" : ""}" aria-pressed="${FV.al}">📐 자동 선</button></div></div>
    ${FV.grp === "검색" ? `<div class="dwq"><input id="fvQ" class="sel" type="search" placeholder="종목 이름·코드 (한국·미국, 예: 엔비디아, 블룸에너지)" autocomplete="off"><div class="dwlist" id="fvQr"></div></div>` : ""}
    ${FV.grp === "지수" ? DW_IDX.map(([h, L]) => `<div class="src" style="margin:6px 2px 2px">${h}</div><div class="dwlist">${L.map(([code, s, etf]) => chip(code, s, /^[A-Z]+$/.test(etf || "") ? etf : "")).join("")}</div>`).join("")
    : `<div class="dwlist">${list.map((c) => chip(c.code, c.name)).join("")}${FV.grp === "검색" && FV.extra.some((c) => c.code === FV.code) ? `<button class="chip" data-rm="${esc(FV.code)}">− 목록에서 빼기</button>` : ""}</div>`}`;
}
let fvQT = 0;
async function fvSearch(q) {
  const box = $("#fvQr"); if (!box) return;
  if (!q.trim()) { box.innerHTML = ""; return; }
  try {
    const r = await fetch("/pxq?q=" + encodeURIComponent(q.trim())), L = r.ok ? await r.json() : null;
    if ($("#fvQ")?.value !== q) return;  // 그 사이 글자가 바뀜
    box.innerHTML = L ? (L.length ? L.map((x) => `<button class="chip" data-add="${esc(x.code)}" data-nm="${esc(x.name)}" data-idx="${x.idx ? 1 : ""}">＋ ${esc(x.name)} <span class="src">${esc(x.type || "")}</span></button>`).join("") : `<span class="src">못 찾았어요</span>`)
      : `<span class="src">검색이 안 돼요 (서버 응답 ${r.status})</span>`;
  } catch (_) { box.innerHTML = `<span class="src">검색이 안 돼요 (인터넷 확인)</span>`; }
}
async function fvOpen(code) {
  if (!FV.init) fvInit();
  const own = (c) => DASH.stocks.find((x) => x.code === c);
  code = code || FV.code || fvGet("fv:last", {}).code || DASH.stocks[0].code;
  const o = own(code), ex0 = FV.extra.find((x) => x.code === code), ix = DW_IDXL.find((x) => x.code === code), ex = ex0 || ix;
  if (!o && !ex) return fvOpen(DASH.stocks[0].code);
  if (code === FV.code && FV.B) return fvAsk();
  const say = (t) => { FV.head = ""; $("#fvHead").innerHTML = `<div class="fvh1"><b>${esc(FV.name)}</b></div><div class="src">${t}</div>`; };
  FV.code = code; FV.name = (o || ex).name; FV.dec = o ? (o.currency === "USD" ? 2 : 0) : ex.idx ? 2 : 0; FV.B = null; FV.cur = -1;
  if (!(FV.grp === "검색" && ex0) && !(FV.grp === "지수" && ix) && !DASH.stocks.some((x) => x.code === code && (x.group || "보유") === FV.grp)) FV.grp = o ? o.group || "보유" : ex0 ? "검색" : "지수";
  fvPickDraw(); say("불러오는 중…");
  const s = await dwLoad(code, o?.market === "US");
  if (FV.code !== code) return;  // 그 사이 다른 종목을 누름
  const d = s?.d;
  if (!d?.c?.length) return say("캔들 자료를 못 받았어요");
  FV.B = { ...d, N: d.c.length, ma: Object.fromEntries(FV_MA.map(([p]) => [p, fvSma(d.c, p)])), rsi: fvRsi(d.c) };
  $("#fvSrc").textContent = `자료: ${/네이버/.test(s.at || "") ? s.at : "야후 일봉 (" + (s.at || "") + " 받음)"} · 마지막 봉 20${d.t.at(-1)} · 일봉 ${n(d.c.length)}개`;
  fvSet("fv:last", { code });
  fvAsk();
}
function fvInit() {
  FV.init = true;
  const o = fvGet("fv:opt", {});
  FV.extra = fvGet("fv:extra", []); FV.vp = o.vp !== false; FV.al = o.al !== false; if (FV_RNG.some(([k]) => k === o.rng)) FV.rng = o.rng;
  const save = () => fvSet("fv:opt", { vp: FV.vp, al: FV.al, rng: FV.rng });
  $("#fvPick").addEventListener("click", (e) => {
    const t = e.target.closest("button"); if (!t) return;
    const d = t.dataset;
    if (d.g) { FV.grp = d.g; fvPickDraw(); if (d.g === "검색") $("#fvQ")?.focus(); }
    else if (d.rng) { FV.rng = +d.rng; FV.cur = -1; save(); fvPickDraw(); fvAsk(); }
    else if (d.tg) { FV[d.tg] = !FV[d.tg]; save(); fvPickDraw(); fvAsk(); }
    else if (d.add) { if (!FV.extra.some((x) => x.code === d.add)) { FV.extra.push({ code: d.add, name: d.nm, idx: d.idx ? 1 : 0 }); fvSet("fv:extra", FV.extra); } fvOpen(d.add); }
    else if (d.rm) { FV.extra = FV.extra.filter((x) => x.code !== d.rm); fvSet("fv:extra", FV.extra); fvPickDraw(); }
    else if (d.code) fvOpen(d.code);
  });
  $("#fvPick").addEventListener("input", (e) => { if (e.target.id !== "fvQ") return; clearTimeout(fvQT); const q = e.target.value; fvQT = setTimeout(() => fvSearch(q), 250); });
  const cv = $("#fvCv"), at = (e) => { const g = FV.G; if (!g) return; const i = g.i0 + Math.floor((e.clientX - cv.getBoundingClientRect().left) / g.bw), k = i > g.i1 || i < g.i0 ? -1 : i; if (k !== FV.cur) { FV.cur = k; fvAsk(); } };
  cv.addEventListener("pointermove", at); cv.addEventListener("pointerdown", at);
  cv.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse" && FV.cur !== -1) { FV.cur = -1; fvAsk(); } });  // 손가락은 눌러 둔 날이 그대로 남음
  window.addEventListener("resize", fvAsk);
}

// 계산 확인 (콘솔에서 fvTest() · 틀리면 멈춤)
function fvTest() {
  const ok = (v, m) => { if (!v) throw new Error("fvTest: " + m); }, near = (a, x) => Math.abs(a - x) < 1e-6;
  ok(fvSma([1, 2, 3, 4, 5], 3).join() === ",,2,3,4", "이동평균");
  const up = Array.from({ length: 30 }, (_, i) => 100 + i);
  ok(fvRsi(up)[29] === 100 && fvRsi(up)[13] === null && fvRsi(up.slice().reverse())[29] === 0 && fvRsi(new Array(30).fill(5))[29] === 50, "RSI 끝값");
  ok(near(fvRsi([44, 44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.1, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28])[14], 100 - 100 / (1 + 3.68 / 1.4)), "RSI 첫 값 (와일더)");
  // 오르는 지그재그: 저점이 봉마다 1씩 오름 → 저점 잇는 선 기울기 = 1, 3번 넘게 닿음
  const N = 80, z = { o: [], h: [], l: [], c: [], v: [] };
  for (let i = 0; i < N; i++) { const w = [0, 4, 8, 12, 8, 4][i % 6] + i, p = 100 + w; z.o.push(p); z.c.push(p + 0.5); z.h.push(p + 1); z.l.push(p - 1); z.v.push(10); }
  const { H, L } = fvPivots(z, 0, N - 1, 4), bot = fvTrend(z, L, 0, N - 1, false, 99, 100 + N + 13);
  ok(H.length >= 8 && L.length >= 8 && L.every(([i]) => i % 6 === 0) && H.every(([i]) => i % 6 === 3), "꺾인 자리");
  ok(bot && near(bot.m, 1) && bot.t >= 3, "저점 잇는 선");
  ok(fvTrend(z, H, 0, N - 1, true, 99, 100 + N + 13)?.m > 0.9, "고점 잇는 선");
  const pf = fvProfile(z, 0, N - 1, 99, 100 + N + 13), sum = (a) => a.reduce((x, y) => x + y, 0);
  ok(near(sum(pf.up) + sum(pf.dn), 10 * N) && sum(pf.dn) === 0, "매물대 합 = 거래량 합");
  const lv = fvLevels([[1, 100], [9, 101], [20, 120]], [[5, 90], [15, 90.5], [30, 80]], 95);
  ok(lv.res.length === 1 && near(lv.res[0].p, 100.5) && lv.res[0].n === 2 && lv.sup.length === 1 && near(lv.sup[0].p, 90.25), "가로 지지·저항");
  return "fvTest ok";
}
