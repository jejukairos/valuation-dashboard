"use strict";
// 📊 핀비즈식 차트 (사용자 12/1 "핀비즈 유료 화면처럼 — 이동평균 5·20·50·100·200일, 매물대는 단추로 켜고 끄고, 아래 RSI, 추세선·지지선·저항선은 알아서, 기존 차트엔 방해 안 되게 따로 탭")
//   ✏️ 내 차트(draw.js)와 따로: 여기선 손으로 못 긋고 저장도 안 함. 가격은 내 차트와 같은 곳에서 받음 (dwLoad — 핀비즈에서 가져오지 않음, 그쪽 약관이 자동 수집을 막음).
//   색은 핀비즈 그대로: 초록 = 오른 날 · 빨강 = 내린 날 (다른 탭과 반대)
//   사용자 12/1 (2): 기간 단추(3개월~2년) 대신 일봉·주봉·월봉·연봉 · 이동평균은 봉 종류 그대로 (5·20·50·100·200주선 …) · 240선은 단추로 켜고 끔
//   shortcut: 보이는 봉 수는 봉 종류마다 정해 둠 (끌어서 옮기기·벌려서 키우기 없음), 필요하면 내 차트처럼 손가락 움직임 붙이기
const FV_MA = [[5, "#8d8d8d"], [20, "ink"], [50, "#e0453a"], [100, "#1fb141"], [200, "#2962ff"]], FV_240 = [240, "#00a3b4"];
const FV_TF = { d: ["일봉", "일", 190], w: ["주봉", "주", 160], m: ["월봉", "개월", 160], y: ["연봉", "년", 40] };  // 이름 · 이동평균 단위 · 한 화면 봉 수 (일봉 190개 = 핀비즈 일봉 화면쯤)
const FV_UP = "#1e9e55", FV_DN = "#d8443c", FV_TR = "#9c27b0", FV_HZ = "#f08c00";
const FV = { init: false, code: "", name: "", dec: 0, grp: "보유", tf: "d", m240: false, vp: true, al: true, full: false, emb: null, extra: [], S: null, B: null, cur: -1, G: null, raf: 0, head: "" };
const fvMas = () => (FV.m240 && "dw".includes(FV.tf) ? [...FV_MA, FV_240] : FV_MA);  // 월봉·연봉은 240개가 안 돼서 단추도 숨김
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
function fvTol(b, i0, i1) { let rg = 0; for (let i = i0; i <= i1; i++) rg += (b.h[i] - b.l[i]) / b.c[i] / (i1 - i0 + 1); return Math.max(0.012, Math.min(0.04, rg / 2)); }  // 많이 출렁이는 종목은 더 봐줌 (봉 하나 평균 오르내림의 절반, 1.2~4%)
function fvTrend(b, P, i0, i1, top, lo, hi) {
  const sg = top ? 1 : -1, gap = Math.max(8, Math.round((i1 - i0) / 8)), tol = fvTol(b, i0, i1);
  for (let y = P.length - 1; y > 0 && y >= P.length - 2; y--) {  // 가장 최근 꺾인 자리 2곳까지만 — 거기에 맞는 선이 없으면 '지금은 없음' (옛 선을 억지로 안 그림)
    let best = null;
    for (let x = 0; x < y; x++) {
      const [ia, pa] = P[x], [ib, pb] = P[y];
      if (ib - ia < gap) continue;
      const m = (pb - pa) / (ib - ia), at = (j) => pa + m * (j - ia), end = at(i1);
      if (!(end > lo - (hi - lo) * 0.1 && end < hi + (hi - lo) * 0.1) || end > b.c[i1] * 2 || end < b.c[i1] / 2) continue;  // 지금 화면 밖으로 나간 선 · 지금 주가의 2배 위 / 절반 아래로 멀어진 선은 뺌 (월봉에서 10배 오른 종목의 옛 선)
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
// 모양 이름 — 핀비즈 도움말(finviz.com/help/technical-analysis/charts-patterns)의 정의 그대로: 두 선이 나란히 = 채널 · 모이면 = 쐐기 · 모이는데 한쪽이 평평 = 삼각형 · 선 하나뿐 = 추세선
//   기울기 = 보이는 기간 동안 선이 움직인 폭 ÷ 화면 가격 폭(sp). 12% 안쪽 = 평평 · 두 선 차이 20% 안쪽 = 나란히 (이 숫자는 우리가 정함 — 핀비즈 계산식은 공개 안 됨)
function fvPattern(top, bot, nv, sp) {
  if (!top || !bot) return top ? "고점 추세선 (TL Resistance)" : bot ? "저점 추세선 (TL Support)" : "";
  const ft = (top.m * nv) / sp, fb = (bot.m * nv) / sp, dir = (f) => (Math.abs(f) < 0.12 ? 0 : f > 0 ? 1 : -1), dt = dir(ft), db = dir(fb);
  if (Math.abs(ft - fb) < 0.2) return ["하락 채널 (Channel Down)", "수평 채널 (Channel)", "상승 채널 (Channel Up)"][dir((ft + fb) / 2) + 1];
  if (ft > fb) return "두 선이 벌어지는 모양 (핀비즈엔 없는 이름)";
  if (!dt && fb > 0) return "상승 삼각형 (Triangle Ascending)";
  if (!db && ft < 0) return "하락 삼각형 (Triangle Descending)";
  return dt > 0 && db > 0 ? "상승 쐐기 (Wedge Up)" : dt < 0 && db < 0 ? "하락 쐐기 (Wedge Down)" : "쐐기 (Wedge)";
}
// 쌍봉·쌍바닥 (핀비즈 Double / Multiple Top·Bottom): 보이는 기간에서 가장 높은(낮은) 꺾인 자리와 2% 안에 꺾인 자리가 또 있고, 그 사이에 값이 dep 넘게 꺼졌다(솟았다) 돌아온 횟수.
//   ext = 보이는 기간의 최고가(최저가) — 지금 그 자리를 2% 넘게 벗어났으면 이미 깨진 모양이라 0
function fvTwin(b, P, top, ext, dep) {
  const near = P.filter(([, p]) => Math.abs(p - ext) <= ext * 0.02);
  let cnt = near.length ? 1 : 0;
  for (let k = 1; k < near.length; k++) { let m = ext; for (let j = near[k - 1][0]; j <= near[k][0]; j++) m = top ? Math.min(m, b.l[j]) : Math.max(m, b.h[j]); if (Math.abs(m - ext) >= ext * dep) cnt++; }
  return cnt;
}
function fvAuto(b, i0, i1) {
  let lo = Infinity, hi = -Infinity;
  for (let i = i0; i <= i1; i++) { lo = Math.min(lo, b.l[i]); hi = Math.max(hi, b.h[i]); }
  const { H, L } = fvPivots(b, i0, i1, Math.max(4, Math.min(12, Math.round((i1 - i0 + 1) / 25))));
  const top = fvTrend(b, H, i0, i1, true, lo, hi), bot = fvTrend(b, L, i0, i1, false, lo, hi), dep = Math.max(0.06, 4 * fvTol(b, i0, i1)), tw = (c, a, z) => (c >= 3 ? a : c === 2 ? z : "");
  const pat = [fvPattern(top, bot, i1 - i0 + 1, hi - lo || 1), tw(fvTwin(b, H, true, hi, dep), "여러 번 천정 (Multiple Top)", "쌍봉 (Double Top)"), tw(fvTwin(b, L, false, lo, dep), "여러 번 바닥 (Multiple Bottom)", "쌍바닥 (Double Bottom)")].filter(Boolean);
  return { top, bot, pat, ...fvLevels(H, L, b.c[i1]) };
}

// ── 화면
const fvAsk = () => { if (!FV.raf) FV.raf = requestAnimationFrame(fvRender); };
function fvRender() {
  FV.raf = 0;
  const b = FV.B, cv = $("#fvCv"), W = $("#fvBox").clientWidth;
  if (!b || !W) return;  // 숨은 화면이면 폭이 0
  const dpr = window.devicePixelRatio || 1, top = 8, rh = 110, bx = 22;
  const ph = FV.full ? Math.max(200, innerHeight - $("#fvBox").offsetTop - top - 12 - rh - bx - 10) : Math.round(Math.max(280, Math.min(520, W * 0.6))), ry0 = top + ph + 12, H = ry0 + rh + bx;  // 전체 화면 = 단추·머리글 아래를 차트가 꽉 채움
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); cv.style.height = H + "px"; }
  const c = cv.getContext("2d"), K = { bg: css("--surface"), ink: css("--ink"), ink2: css("--ink-2"), grid: css("--grid"), mut: css("--muted") };
  const col = (v) => (v === "ink" ? K.ink : v), fmt = (v) => n(v, FV.dec);
  c.setTransform(dpr, 0, 0, dpr, 0, 0); c.fillStyle = K.bg; c.fillRect(0, 0, W, H);
  c.font = "11px system-ui, sans-serif"; c.textBaseline = "middle";
  const [, U, base] = FV_TF[FV.tf], MAS = fvMas();
  const i1 = b.N - 1, i0 = Math.max(0, b.N - Math.min(base, Math.max(110, Math.round((W - 70) / 4)))), nv = i1 - i0 + 1;  // 좁은 화면은 봉을 덜 보여 줌 (봉 하나 4px 쯤, 적어도 110개)
  let lo = Infinity, hi = -Infinity, vmax = 1;
  for (let i = i0; i <= i1; i++) { lo = Math.min(lo, b.l[i]); hi = Math.max(hi, b.h[i]); vmax = Math.max(vmax, b.v[i]); }
  const ax = Math.ceil(c.measureText(fmt(hi)).width) + 14, pw = W - ax, bw = pw / (nv + 3), sp = hi - lo || hi * 0.1;
  const p0 = lo - sp * 0.24, p1 = hi + sp * 0.06, X = (i) => (i - i0 + 0.5) * bw, Y = (p) => top + ((p1 - p) / (p1 - p0)) * ph, RY = (v) => ry0 + ((100 - v) / 100) * rh;
  FV.G = { bw, i0, i1 };
  const line = (x1, y1, x2, y2) => { c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke(); };
  const tag = (y, t, bg, fg) => { c.fillStyle = bg; c.fillRect(pw, y - 9, ax, 18); c.fillStyle = fg; c.textAlign = "left"; c.fillText(t, pw + 5, y + 0.5); };
  const clip = (y, h, f) => { c.save(); c.beginPath(); c.rect(0, y, pw, h); c.clip(); f(); c.restore(); };
  const path = (arr, yf) => { c.beginPath(); let on = false; for (let i = i0; i <= i1; i++) { if (arr[i] == null) { on = false; continue; } if (on) c.lineTo(X(i), yf(arr[i])); else c.moveTo(X(i), yf(arr[i])); on = true; } c.stroke(); };
  // 가격 눈금 (점선) · 세로줄 (일봉 = 달마다 · 주봉 = 분기마다 · 월봉·연봉 = 해마다)
  const part = (i) => { const [y, m] = dwYmd(dwDay(b.t[i])), yy = String(y).slice(2) + "년"; return FV.tf === "d" ? [y * 12 + m, m ? `${m + 1}월` : yy] : FV.tf === "w" ? [y * 4 + Math.floor(m / 3), m < 3 ? yy : `${m - (m % 3) + 1}월`] : [y, yy]; };
  const raw = (p1 - p0) / 6, e10 = 10 ** Math.floor(Math.log10(raw)), fr = raw / e10, st = (fr < 1.5 ? 1 : fr < 3.5 ? 2 : fr < 7.5 ? 5 : 10) * e10;
  c.strokeStyle = K.grid; c.lineWidth = 1; c.setLineDash([3, 3]);
  for (let p = Math.max(st, Math.ceil(p0 / st) * st); p < p1; p += st) { line(0, Y(p), pw, Y(p)); c.fillStyle = K.ink2; c.textAlign = "left"; c.fillText(fmt(p), pw + 5, Y(p)); }
  let lx = -99;
  for (let i = i0 + 1; i <= i1; i++) {
    const [k, lab] = part(i);
    if (k === part(i - 1)[0]) continue;
    line(X(i), top, X(i), ry0 + rh);
    if (X(i) - lx > 30) { c.fillStyle = K.ink2; c.textAlign = "center"; c.fillText(lab, Math.max(14, X(i)), H - bx / 2); lx = X(i); }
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
  // 이동평균선 5개 (+ 240선 단추)
  clip(top, ph, () => { for (const [p, cl] of MAS) { c.strokeStyle = col(cl); c.lineWidth = p >= 50 ? 1.6 : 1.2; path(b.ma[p], Y); } });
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
  const has = (p) => b.ma[p][i1] != null, LG = [...MAS].reverse().filter(([p]) => has(p)).map(([p, cl]) => [`${p}${U}선 · ${b.ma[p][j] == null ? "-" : fmt(b.ma[p][j])}`, col(cl)]);
  if (LG.length < MAS.length) LG.push([`봉이 모자란 선: ${MAS.filter(([p]) => !has(p)).map(([p]) => p).join("·")}${U}`, K.mut]);
  c.textAlign = "left"; c.globalAlpha = 0.72; c.fillStyle = K.bg; c.fillRect(2, top, Math.max(...LG.map(([t]) => c.measureText(t).width)) + 8, LG.length * 15 + 4); c.globalAlpha = 1;
  LG.forEach(([t, cl], k) => { c.fillStyle = cl; c.fillText(t, 6, top + 10 + k * 15); });
  // 📶 차트 신호에서 열었을 때 (FV.mk · 일봉만): 신호가 생긴 날 = 세로 점선 + 그 자리 동그라미 + 이름표 (초록 = 오르는 쪽 · 빨강 = 내리는 쪽)
  if (FV.mk && FV.tf === "d") {
    let ib = i1; while (ib > i0 && b.t[ib] > FV.mk.d) ib--;  // 신호를 계산한 날의 봉 — 그 뒤에 새 봉이 생겼어도 자리가 안 밀리게
    FV.mk.L.forEach((m, k) => {
      const i = ib - m.d; if (i < i0) return;
      const cl = m.up ? FV_UP : FV_DN, x = X(i), y = Y((m.p && b.ma[m.p][i]) || b.c[i]), t = `${m.up ? "▲" : "▼"} ${m.t}`, ty = top + 12 + k * 20;
      c.strokeStyle = cl; c.lineWidth = 1.2; c.setLineDash([4, 3]); line(x, top, x, top + ph); c.setLineDash([]);
      c.lineWidth = 2.5; c.beginPath(); c.arc(x, y, 7, 0, 7); c.stroke();
      c.font = "bold 12px system-ui, sans-serif"; const tw = c.measureText(t).width + 10, tx = Math.max(2, x - 6 - tw);
      c.fillStyle = cl; c.fillRect(tx, ty - 9, tw, 18); c.fillStyle = "#fff"; c.textAlign = "left"; c.fillText(t, tx + 5, ty + 0.5); c.font = "11px system-ui, sans-serif";
    });
  }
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
  const head = `<div class="fvh1"><b>${esc(FV.name)}</b><span class="src">${dwDateLab(dwDay(b.t[j]), FV.tf)}</span><b style="color:${ch >= 0 ? FV_UP : FV_DN}">${sgn}${fmt(ch)} (${sgn}${n(pc, 2)}%)</b></div>
    <div class="src">시 ${fmt(b.o[j])} · 고 ${fmt(b.h[j])} · 저 ${fmt(b.l[j])} · 종 <b>${fmt(b.c[j])}</b> · 거래량 ${fvVol(b.v[j])}${j !== i1 ? " · 빈 곳을 벗어나면 오늘로" : ""}</div>`;
  if (head !== FV.head) { FV.head = head; $("#fvHead").innerHTML = head; }
  const pos = (t) => { const v = t.end, d = ((b.c[i1] - v) / v) * 100; return `지금 자리 ${fmt(v)} (종가가 그보다 ${n(Math.abs(d), 1)}% ${d >= 0 ? "위" : "아래"} · ${t.t}번 닿음)`; };
  const lv = (L) => L.map((g) => `${fmt(g.p)} (${g.n}번)`).join(" · ");
  const note = !FV.al ? "" : `<b>📐 자동 선</b> (우리 규칙으로 계산 · 참고용)${A.pat.length ? ` · 🔖 모양: <b>${A.pat.join(" · ")}</b>` : ""}<br><span style="color:${FV_TR}">━</span> 고점 잇는 선: ${A.top ? pos(A.top) : "지금은 없음"}<br><span style="color:${FV_TR}">━</span> 저점 잇는 선: ${A.bot ? pos(A.bot) : "지금은 없음"}<br>
    <span style="color:${FV_HZ}">┅</span> 가로 저항: ${lv(A.res) || "보이는 기간 안엔 없음"} · 가로 지지: ${lv(A.sup) || "보이는 기간 안엔 없음"}`;
  if (note !== FV.note) { FV.note = note; $("#fvAuto").innerHTML = note; $("#fvAuto").hidden = !note; }
}

function fvPickDraw() {
  const list = FV.grp === "검색" ? FV.extra : DASH.stocks.filter((c) => (c.group || "보유") === FV.grp), GL = { 검색: "🔎 종목 검색", 지수: "📊 지수·ETF" };
  const chip = (code, name, sub) => `<button class="chip${code === FV.code ? " on" : ""}" data-code="${esc(code)}">${esc(name)}${sub ? ` <span class="src">${esc(sub)}</span>` : ""}</button>`;
  const bar = `<div class="seg">${Object.entries(FV_TF).map(([k, [l]]) => `<button data-tf="${k}" class="${k === FV.tf ? "on" : ""}">${l}</button>`).join("")}</div>
    <div class="seg"><button data-tg="vp" class="${FV.vp ? "on" : ""}" aria-pressed="${FV.vp}">▤ 매물대</button><button data-tg="al" class="${FV.al ? "on" : ""}" aria-pressed="${FV.al}">📐 자동 선</button>${"dw".includes(FV.tf) ? `<button data-tg="m240" class="${FV.m240 ? "on" : ""}" aria-pressed="${FV.m240}">240${FV_TF[FV.tf][1]}선</button>` : ""}</div>
    <div class="seg"><button data-fs="1" class="${FV.full ? "on" : ""}" aria-pressed="${FV.full}">${FV.full ? "✕ 전체 화면 끄기" : "⤢ 전체 화면"}</button></div>`;
  if (FV.emb) { $("#fvPick").innerHTML = `<div class="dwbar">${bar}</div>${FV.emb.length > 1 ? `<div class="dwlist">${FV.emb.map((c) => chip(c.code, c.name)).join("")}</div>` : ""}`; return; }  // 신호 탭 ETF 표 아래: 그 표의 ETF 만 칩으로 (표로 안 올라가도 바로 바꿈)
  if (FV.full) { $("#fvPick").innerHTML = `<div class="dwbar">${bar}</div>`; return; }  // 전체 화면: 종목 고르는 줄은 숨김 (차트 자리 넓게)
  $("#fvPick").innerHTML = `<div class="dwbar"><div class="seg">${["보유", "관심", "공동", "지수", "검색"].map((g) => `<button data-g="${g}" class="${g === FV.grp ? "on" : ""}">${GL[g] || g}</button>`).join("")}</div>
    ${bar}</div>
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
// emb = [{code, name}] 이면 📡 신호 탭 ETF 표 아래(#sigEtfCh)에 이 차트 묶음(#fvWrap)을 옮겨서 엶 (사용자 12/1 "ETF 마다 차트를 바로바로") — 핀비즈식 탭으로 돌아오면 묶음도 돌아오고 원래 보던 종목으로
//   opt.host = 묶음을 옮겨 놓을 칸 (없으면 ETF 표 아래) · opt.mk = { d: 신호를 계산한 날 "YY-MM-DD", L: [{ d 며칠 전, up, p 이동평균 길이, t 이름 }] } → 그날에 표시 (📶 차트 신호, 사용자 12/3) · emb 의 us = 미국 종목
async function fvOpen(code, emb, opt) {
  if (!FV.init) fvInit();
  const host = emb ? opt?.host || $("#sigEtfCh") : $("#fvView"), wr = $("#fvWrap"), was = wr.parentNode;
  if (was !== host) { host.prepend(wr); FV.code = ""; FV.B = null; if (was.id !== "fvView") was.hidden = true; }  // 빌려 쓰던 칸은 닫음
  FV.emb = emb || null; FV.mk = (emb && opt?.mk) || null;
  const own = (c) => DASH.stocks.find((x) => x.code === c);
  code = code || FV.code || fvGet("fv:last", {}).code || DASH.stocks[0].code;
  const o = emb ? null : own(code), ex0 = emb ? null : FV.extra.find((x) => x.code === code), ix = emb ? null : DW_IDXL.find((x) => x.code === code), ex = emb ? emb.find((x) => x.code === code) : ex0 || ix;
  if (!o && !ex) return emb ? null : fvOpen(DASH.stocks[0].code);
  if (code === FV.code && FV.B) return fvAsk();
  const say = (t) => { FV.head = ""; $("#fvHead").innerHTML = `<div class="fvh1"><b>${esc(FV.name)}</b></div><div class="src">${t}</div>`; };
  FV.code = code; FV.name = (o || ex).name; FV.dec = o ? (o.currency === "USD" ? 2 : 0) : ex.idx || ex.us ? 2 : 0; FV.B = null; FV.cur = -1;
  if (!emb && !(FV.grp === "검색" && ex0) && !(FV.grp === "지수" && ix) && !DASH.stocks.some((x) => x.code === code && (x.group || "보유") === FV.grp)) FV.grp = o ? o.group || "보유" : ex0 ? "검색" : "지수";
  fvPickDraw(); say("불러오는 중…");
  const s = await dwLoad(code, o?.market === "US" || !!ex?.us);
  if (FV.code !== code) return;  // 그 사이 다른 종목을 누름
  if (!s?.d?.c?.length) return say("캔들 자료를 못 받았어요");
  FV.S = s; fvBuild();
  if (!emb) fvSet("fv:last", { code });
  fvAsk();
}
// 고른 봉 종류로 봉·이동평균·RSI 다시 계산 (연봉 = 월봉을 해마다 묶음, 내 차트와 같은 식)
function fvBuild() {
  const s = FV.S, d = FV.tf === "y" ? dwAgg(s.m, dwYearEnd) : s[FV.tf], nm = FV_TF[FV.tf][0];
  FV.B = { ...d, N: d.c.length, ma: Object.fromEntries([...FV_MA, FV_240].map(([p]) => [p, fvSma(d.c, p)])), rsi: fvRsi(d.c) }; FV.cur = -1;
  $("#fvSrc").textContent = `자료: ${/네이버/.test(s.at || "") ? s.at : "야후 (" + (s.at || "") + " 받음)"} · 마지막 봉 20${d.t.at(-1)} · ${nm} ${n(d.c.length)}개${FV.tf === "d" ? "" : " (일봉을 묶어서 만듦 · 마지막 봉은 아직 덜 찬 봉일 수 있어요)"}`;
}
// 전체 화면: 이 탭을 화면 가득 (봉 종류·켜고 끄는 단추·머리글·차트). 내 차트와 같은 식 — 브라우저의 진짜 전체 화면은 안 씀 · 폰 뒤로 가기 = 끄기 (popstate)
function fvFull(on) {
  if (on === FV.full) return;
  FV.full = on; $("#fvWrap").classList.toggle("full", on);
  if (on) { history.pushState({ fvFull: 1 }, ""); $("#fvWrap").scrollTop = 0; } else if (history.state?.fvFull) history.back();
  fvPickDraw(); fvAsk();
}
function fvInit() {
  FV.init = true;
  window.addEventListener("popstate", () => fvFull(false));
  window.addEventListener("keydown", (e) => { if (e.key === "Escape") fvFull(false); });
  const o = fvGet("fv:opt", {});
  FV.extra = fvGet("fv:extra", []); FV.vp = o.vp !== false; FV.al = o.al !== false; FV.m240 = !!o.m240; if (FV_TF[o.tf]) FV.tf = o.tf;
  const save = () => fvSet("fv:opt", { vp: FV.vp, al: FV.al, m240: FV.m240, tf: FV.tf });
  $("#fvPick").addEventListener("click", (e) => {
    const t = e.target.closest("button"); if (!t) return;
    const d = t.dataset;
    if (d.g) { FV.grp = d.g; fvPickDraw(); if (d.g === "검색") $("#fvQ")?.focus(); }
    else if (d.tf) { FV.tf = d.tf; save(); if (FV.S) fvBuild(); fvPickDraw(); fvAsk(); }
    else if (d.tg) { FV[d.tg] = !FV[d.tg]; save(); fvPickDraw(); fvAsk(); }
    else if (d.fs) fvFull(!FV.full);
    else if (d.add) { if (!FV.extra.some((x) => x.code === d.add)) { FV.extra.push({ code: d.add, name: d.nm, idx: d.idx ? 1 : 0 }); fvSet("fv:extra", FV.extra); } fvOpen(d.add); }
    else if (d.rm) { FV.extra = FV.extra.filter((x) => x.code !== d.rm); fvSet("fv:extra", FV.extra); fvPickDraw(); }
    else if (d.code) { if (FV.emb) etfPick(d.code, true); else fvOpen(d.code); }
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
  const T = (m) => ({ m }), pt = (a, c) => fvPattern(a == null ? null : T(a), c == null ? null : T(c), 100, 100);  // 기울기 m × 100봉 ÷ 폭 100 = 화면 폭 대비 움직임
  ok(/Channel Up/.test(fvAuto(z, 0, N - 1).pat[0]) && /Channel Down/.test(pt(-0.5, -0.45)) && /\(Channel\)/.test(pt(0.05, -0.05)), "채널");
  ok(/Ascending/.test(pt(0, 0.5)) && /Descending/.test(pt(-0.5, 0)) && /Wedge Up/.test(pt(0.3, 0.8)) && /Wedge Down/.test(pt(-0.8, -0.3)) && /\(Wedge\)/.test(pt(-0.4, 0.4)) && /벌어/.test(pt(0.4, -0.4)), "삼각형·쐐기");
  ok(/TL Resistance/.test(pt(1, null)) && /TL Support/.test(pt(null, 1)) && pt(null, null) === "", "선 하나");
  // 쌍봉: 고점 110 두 번, 사이에 90 까지 꺼짐 → 2 · 사이가 얕으면(105) 1 · 지금 최고가가 120 이면(이미 넘어섬) 0
  const tb = (dip) => ({ l: [100, 108, dip, 108, 100], h: [102, 110, dip + 2, 110, 102] });
  ok(fvTwin(tb(90), [[1, 110], [3, 110]], true, 110, 0.06) === 2 && fvTwin(tb(105), [[1, 110], [3, 110]], true, 110, 0.06) === 1 && fvTwin(tb(90), [[1, 110], [3, 110]], true, 120, 0.06) === 0, "쌍봉");
  const lv = fvLevels([[1, 100], [9, 101], [20, 120]], [[5, 90], [15, 90.5], [30, 80]], 95);
  ok(lv.res.length === 1 && near(lv.res[0].p, 100.5) && lv.res[0].n === 2 && lv.sup.length === 1 && near(lv.sup[0].p, 90.25), "가로 지지·저항");
  return "fvTest ok";
}
