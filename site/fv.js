"use strict";
// 📊 핀비즈식 차트 (사용자 12/1 "핀비즈 유료 화면처럼 — 이동평균 5·20·50·100·200일, 매물대는 단추로 켜고 끄고, 아래 RSI, 추세선·지지선·저항선은 알아서, 기존 차트엔 방해 안 되게 따로 탭")
//   ✏️ 내 차트(draw.js)와 따로: 여기선 손으로 못 긋고 저장도 안 함. 가격은 내 차트와 같은 곳에서 받음 (dwLoad — 핀비즈에서 가져오지 않음, 그쪽 약관이 자동 수집을 막음).
//   색은 핀비즈 그대로: 초록 = 오른 날 · 빨강 = 내린 날 (다른 탭과 반대)
//   사용자 12/1 (2): 기간 단추(3개월~2년) 대신 일봉·주봉·월봉·연봉 · 이동평균은 봉 종류 그대로 (5·20·50·100·200주선 …) · 240선은 단추로 켜고 끔
//   shortcut: 보이는 봉 수는 봉 종류마다 정해 둠 (끌어서 옮기기·벌려서 키우기 없음), 필요하면 내 차트처럼 손가락 움직임 붙이기
const FV_MA = [[5, "#1fb141"], [20, "#e0453a"], [50, "#8e44ad"], [100, "#f08c00"], [200, "ink"]], FV_240 = [240, "#00a3b4"];  // 사용자 12/3·12/10: 5일 초록 · 20일 빨강 · 50일 보라 (12/10 분홍→보라) · 100일 주황 · 200일 검정 — 모든 차트 같은 색
const FV_TF = { d: ["일봉", "일", 190], w: ["주봉", "주", 160], m: ["월봉", "개월", 160], y: ["연봉", "년", 40] };  // 이름 · 이동평균 단위 · 한 화면 봉 수 (일봉 190개 = 핀비즈 일봉 화면쯤)
const FV_UP = "#1e9e55", FV_DN = "#d8443c", FV_TR = "#1565c0", FV_HZ = "#8a8f98", FV_MK = "#1e88e5", FV_BB = "#78909c";  // TR = 추세선 파랑 (사용자 12/10 "추세선은 파란색", 50일선 보라와 안 겹치게) · HZ = 가로 지지·저항 (회색, 100일선 주황과 안 겹치게) · MK = 📶 신호 번호 (이동평균 색과 안 겹치는 파랑) · BB = 볼린저 밴드
const FV = { init: false, code: "", name: "", dec: 0, grp: "보유", tf: "d", m240: false, vp: true, al: true, bb: false, sg: true, full: false, end: null, cnt: null, mk: null, emb: null, extra: [], S: null, B: null, cur: -1, G: null, raf: 0, head: "" };
const fvMas = () => (FV.m240 && "dw".includes(FV.tf) ? [...FV_MA, FV_240] : FV_MA);  // 월봉·연봉은 240개가 안 돼서 단추도 숨김
const fvGet = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (_) { return d; } };
const fvSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* 저장 공간이 없으면 그냥 넘어감 */ } };
const fvVol = (v) => (v >= 1e8 ? n(v / 1e8, 1) + "억" : v >= 1e4 ? n(v / 1e4, v >= 1e6 ? 0 : 1) + "만" : n(v));

// ── 계산 (화면과 따로, fvTest 가 확인)
function fvBoll(c, p = 20, k = 2) {  // 볼린저 밴드: p봉 평균 ± k × 표준편차 (모표준편차, 증권사 화면과 같은 식)
  const m = fvSma(c, p), up = [], dn = [];
  for (let i = 0; i < c.length; i++) { if (m[i] == null) { up.push(null); dn.push(null); continue; } let s = 0; for (let j = i - p + 1; j <= i; j++) s += (c[j] - m[i]) ** 2; const sd = Math.sqrt(s / p); up.push(m[i] + k * sd); dn.push(m[i] - k * sd); }
  return { up, dn };
}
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
// 헤드앤숄더 (사용자 12/16 KBWB 주봉 그림 "LS·H·RS 표시 · 반대(역헤드앤숄더)도"): 꺾인 고점 가운데 머리(H)가 양쪽 어깨(LS·RS)보다 dep 넘게 높고, 두 어깨 높이 차가 머리 높이(목선 위)의 35% 안
//   목선 = 어깨와 머리 사이 두 골(가장 낮은 저가)을 이은 선 · 오른쪽 어깨 뒤 종가가 목선 아래로 = 이탈 (top=false 면 저점으로 = 역헤드앤숄더, 목선 위로 = 돌파) · 그 뒤 머리를 넘어서면 깨진 모양이라 뺌
//   오른쪽 어깨가 보이는 기간 뒤쪽 40% 안 · 모양 폭이 보이는 기간의 1/6 넘게 · 왼쪽 어깨 = 머리 앞 꺾인 자리 가운데 오른쪽 어깨와 높이가 가장 비슷한 것 (사이 작은 꺾임은 건너뜀)
function fvHS(b, P, top, i0, i1, dep, wd = 6) {
  const sg = top ? 1 : -1, ex = top ? b.l : b.h, ed = top ? b.h : b.l, nv = i1 - i0 + 1;
  const far = (a, z) => { let k = a; for (let j = a; j <= z; j++) if (sg * (ex[j] - ex[k]) < 0) k = j; return [k, ex[k]]; };
  const p0 = wd > 6 ? Math.max(i0, i1 - Math.round(nv / 2)) : i0; let pk = ed[p0]; for (let j = p0; j <= i1; j++) if (sg * (ed[j] - pk) > 0) pk = ed[j];  // 머리 = 보이는 기간의 꼭대기(바닥) 자리 — 중간 작은 출렁임은 모양으로 안 봄
  for (let y = P.length - 1; y >= 2; y--) {
    const h = P[y - 1], rs = P[y];
    if (rs[0] < i1 - nv * 0.4) break;
    if (sg * (h[1] - rs[1]) <= h[1] * dep || sg * (pk - h[1]) > Math.abs(pk) * 0.01) continue;
    let ls = null;
    for (let x = y - 2; x >= 0 && sg * (P[x][1] - h[1]) < 0 && h[0] - P[x][0] <= 2.5 * (rs[0] - h[0]); x--)
      if (sg * (h[1] - P[x][1]) > h[1] * dep && (!ls || Math.abs(P[x][1] - rs[1]) < Math.abs(ls[1] - rs[1]))) ls = P[x];
    if (!ls || rs[0] - ls[0] < nv / wd || rs[0] - h[0] > 2.5 * (h[0] - ls[0])) continue;  // 양쪽 폭이 2.5배 넘게 차이 나면 어깨로 안 봄
    const t1 = far(ls[0], h[0]), t2 = far(h[0], rs[0]), nk = (j) => t1[1] + ((t2[1] - t1[1]) * (j - t1[0])) / (t2[0] - t1[0] || 1);
    if (Math.abs(ls[1] - rs[1]) > Math.abs(h[1] - nk(h[0])) * 0.35 || sg * (ls[1] - nk(ls[0])) <= 0 || sg * (rs[1] - nk(rs[0])) <= 0) continue;
    let out = -1, bad = false;
    for (let j = rs[0] + 1; j <= i1 && !bad; j++) { if (sg * (ed[j] - h[1]) > 0) bad = true; else if (out < 0 && sg * (b.c[j] - nk(j)) < 0) out = j; }
    if (!bad) return { top, ls, h, rs, t1, t2, nk, out };
  }
  return null;
}
// 깨진 상승 추세선·채널 (사용자 12/16 KBWB·JP모건 주봉 그림 "상승 채널이 깨지면 위험할 수 있다는 걸 꼭 알려 줘"): 저점 두 곳을 이은 오르는 선을 종가가 오래 지키다 tol 넘게 아래로 내려간 것
//   이탈한 봉이 보이는 기간 뒤쪽 35% 안 · 이탈 전까지 지킨 기간이 보이는 기간의 30% 넘게 · 닿은 횟수 많은 것 → 오래 지킨 것 · 고점 2곳 넘게가 나란한 윗선에 닿으면 채널 (up = 윗선까지 거리)
//   dn = 거꾸로 (사용자 12/18 브로드컴 그림 "고점과 고점을 이은 선 · 저점과 저점을 이은 선"): 고점 두 곳을 이은 내리는 선을 종가가 오래 못 넘다가 tol 넘게 위로 뚫은 것 = 하락 추세선·채널(쐐기 윗선) 돌파
//   back = 다시 선 반대쪽 (상승선: 다시 위 = 회복 · 하락선: 다시 아래 = 돌파 실패) · up = 나란한 반대쪽 선까지 거리 (하락 채널은 아랫선이라 마이너스)
function fvBroken(b, H, L, i0, i1, tol, dn) {
  const nv = i1 - i0 + 1, gap = Math.max(8, Math.round(nv / 8)), s = dn ? -1 : 1, P = dn ? H : L, Q = dn ? L : H;
  let best = null;
  for (let y = 1; y < P.length; y++) for (let x = 0; x < y; x++) {
    const [ia, pa] = P[x], [ib, pb] = P[y], m = (pb - pa) / (ib - ia), at = (j) => pa + m * (j - ia);
    if (s * m <= 0 || ib - ia < gap) continue;
    let out = -1;
    for (let j = ia; j <= i1 && out < 0; j++) if (s * (b.c[j] - at(j)) < -at(j) * tol) out = j;
    if (out <= ib || out < i1 - nv * 0.35 || out - ia < nv * 0.3 || s * m * (out - ia) < pa * 0.08) continue;  // 뚫리기 전까지 8% 넘게 오른(내린) 선만 (거의 평평한 선 = 헤드앤숄더 목선·가로 지지 몫)
    const t = P.filter(([j, p]) => j >= ia && j < out && Math.abs(p - at(j)) <= at(j) * tol).length, sc = t * 1e4 + (out - ia);
    if (t >= 3 && (!best || sc > best.sc)) best = { ia, pa, m, t, sc, out, at };  // 세 번 넘게 닿아야 '지켜 온(막아 온) 선'
  }
  if (!best) return null;
  const hs = Q.filter(([j]) => j > best.ia && j < best.out), off = Math.max(0, ...hs.map(([j, p]) => s * (p - best.at(j))));
  best.up = hs.filter(([j, p]) => Math.abs(s * (p - best.at(j)) - off) <= best.at(j) * tol * 1.5).length >= 2 ? s * off : 0;
  best.back = s * (b.c[i1] - best.at(i1)) > 0;
  best.dn = !!dn;
  return best;
}
// RSI 우상향 (사용자 12/18 브로드컴 "RSI 도 이렇게 우상향하는 거 — 그런 게 중요"): 뒤쪽 60봉 안 RSI 바닥이 40 아래 (15봉 넘게 전) → 최근 15봉 바닥이 5 넘게 높고 → 지금 55 위
//   shortcut: 60봉·40·55 는 우리가 정한 숫자 — 너무 많이(적게) 잡히면 여기만 고침
function fvRsiUp(r, i0, i1) {
  const a = Math.max(i0, i1 - 59);
  if (!r || r[a] == null || r[i1] == null || i1 - a < 30) return null;
  let lo = a, rl = i1 - 14;
  for (let i = a; i <= i1; i++) if (r[i] < r[lo]) lo = i;
  for (let i = i1 - 14; i <= i1; i++) if (r[i] < r[rl]) rl = i;
  return r[lo] <= 40 && lo < i1 - 15 && r[rl] >= r[lo] + 5 && r[i1] >= 55 ? { lo, rl, a: r[lo], b: r[rl], now: r[i1] } : null;
}
function fvAuto(b, i0, i1) {
  let lo = Infinity, hi = -Infinity;
  for (let i = i0; i <= i1; i++) { lo = Math.min(lo, b.l[i]); hi = Math.max(hi, b.h[i]); }
  const { H, L } = fvPivots(b, i0, i1, Math.max(4, Math.min(12, Math.round((i1 - i0 + 1) / 25))));
  const tol = fvTol(b, i0, i1), brk = fvBroken(b, H, L, i0, i1, tol), b0 = fvTrend(b, L, i0, i1, false, lo, hi), bo = fvBroken(b, H, L, i0, i1, tol, true), t0 = fvTrend(b, H, i0, i1, true, lo, hi);
  const same = (x, y) => x && y && x.ia === y.ia && x.pa === y.pa, ru = fvRsiUp(b.rsi, i0, i1);
  const top = same(t0, bo) ? null : t0, bot = same(b0, brk) ? null : b0, dep = Math.max(0.06, 4 * tol), tw = (c, a, z) => (c >= 3 ? a : c === 2 ? z : "");  // 막 깨진(뚫린) 선은 '깨진 선'으로만
  const k2 = Math.max(4, Math.round(Math.max(4, Math.min(12, Math.round((i1 - i0 + 1) / 25))) * 0.6)), P2 = fvPivots(b, i0, i1, k2);  // 12/18 나스닥100: 일봉 190개 화면(꺾임 폭 8봉)에선 11/5 왼쪽 어깨가 꺾임으로 안 잡혀 → 못 찾으면 더 잘게 본 꺾임으로 한 번 더
  const hsq = (top) => fvHS(b, top ? H : L, top, i0, i1, Math.max(0.03, 2 * tol)) || fvHS(b, top ? P2.H : P2.L, top, i0, i1, Math.max(0.03, 2 * tol), 8);  // 잘게 볼 땐 모양 폭 = 보이는 기간의 1/8 넘게
  const hq = [hsq(true), hsq(false)].filter(Boolean).sort((x, y) => y.rs[0] - x.rs[0]), hs = hq[0] || null;  // 둘 다면 더 최근 것 하나만
  const pat = [hs && (hs.top ? "헤드앤숄더 (Head & Shoulders)" : "역헤드앤숄더 (Inverse H&S)"), brk && `${brk.back ? "✅ 깨졌던 " : "⚠ "}상승 ${brk.up ? "채널" : "추세선"} ${brk.back ? "다시 위로" : "이탈"}`,
    bo && `${bo.back ? "⚠ 뚫었던 " : "✅ "}하락 ${bo.up ? "채널" : "추세선"} ${bo.back ? "다시 아래로" : "위로 돌파"}`, ru && `📈 RSI 바닥에서 우상향 (${Math.round(ru.a)} → ${Math.round(ru.b)} → 지금 ${Math.round(ru.now)})`,
    fvPattern(top, bot, i1 - i0 + 1, hi - lo || 1), tw(fvTwin(b, H, true, hi, dep), "여러 번 천정 (Multiple Top)", "쌍봉 (Double Top)"), tw(fvTwin(b, L, false, lo, dep), "여러 번 바닥 (Multiple Bottom)", "쌍바닥 (Double Bottom)")].filter(Boolean);
  return { top, bot, pat, hs, brk, bo, ru, ...fvLevels(H, L, b.c[i1]) };
}

// 🎲 확률 계산 (사용자 12/22 현대로템 "기술적인 지표만으로 상승·하락 확률 — 월스트리트·여의도 기술로") — 늘 일봉으로 셈
//   ① 방향 = 비슷한 자리(200일선에서 떨어진 거리)의 과거 20·60거래일 뒤 오른 비율 (tools/prob_study.py → data/prob.json) ② 폭 = 최근 20·60·250일 출렁임 평균 σ√t ③ 닿을 확률 = 2·N(−|ln(자리/지금)| ÷ σ√t)
let FV_PB = null;
const fvN = (x) => { const t = 1 / (1 + 0.2316419 * Math.abs(x)), q = Math.exp((-x * x) / 2) * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))) / Math.sqrt(2 * Math.PI); return x < 0 ? q : 1 - q; };  // 표준정규 누적 (오차 1e-7)
function fvSig(c) {  // 하루 출렁임: 로그 수익률 표준편차 20·60·250일을 섞음 (어느 하나만 쓴 것보다 과거에 더 잘 맞음)
  const r = c.slice(1).map((v, i) => Math.log(v / c[i])), sd2 = (k) => { const a = r.slice(-k), m = a.reduce((x, y) => x + y, 0) / k; return a.reduce((x, y) => x + (y - m) ** 2, 0) / (k - 1); };
  return r.length < 250 ? null : Math.sqrt((sd2(20) + sd2(60) + sd2(250)) / 3);
}
const fvTouch = (p, now, sig, h) => 2 * fvN(-Math.abs(Math.log(p / now)) / (sig * Math.sqrt(h)));
function fvProb(d, mk, T, fmt) {  // T = prob.json 의 그 시장 (없으면 ②③ 만: 지수·ETF·일본·환율)
  const c = d.c, N = c.length, sig = fvSig(c); if (!sig || sig < 0.002) return "";
  const now = c[N - 1], [A, A2] = [190, 110].map((k) => fvAuto(d, Math.max(0, N - k), N - 1)), hs = [A.hs, A2.hs].find((h) => h && h.out < 0), avg = (k) => c.slice(-k).reduce((x, y) => x + y, 0) / k, m2 = avg(200), g = now / m2 - 1, z = T?.z.find((x) => g > x.a && g <= x.b), S = (v) => (v >= 0 ? "+" : "−") + n(Math.abs(v), 1);
  const dir = !z?.[20] ? "" : [20, 60].map((h) => { const [u, a, e, , pa, pe] = z[h], up = Math.round(u), t = pa > 0 ? "또래보다 조금 높음" : pe < 0 ? "또래보다 낮음" : "평소와 차이 없음";
    return `<div style="margin:4px 0"><b>${h}거래일(${h === 20 ? "약 한 달" : "약 석 달"}) 뒤</b> <span class="src">과거 범위 ${n(a)}~${n(e)}% · 평소 ${n(T.base[h])}% · ${t}</span>
      <div style="display:flex;height:22px;border-radius:6px;overflow:hidden;color:#fff;font-size:12px;font-weight:700;line-height:22px;text-align:center"><span style="width:${up}%;background:${FV_UP}">오름 ${up}%</span><span style="width:${100 - up}%;background:${FV_DN}">내림 ${100 - up}%</span></div></div>`; }).join("")
    + `<span class="src">비슷한 자리 = 200일선보다 ${S(g * 100)}% (${z.a < -1 ? `${n(z.b * 100)}% 아래` : z.b > 9 ? `+${n(z.a * 100)}% 위` : `${n(z.a * 100)}~${n(z.b * 100)}%`} 구간) · 과거 ${n(z.n)}번 · ${n(z.c)}종목</span>`;
  const w = (h) => { const k = sig * Math.sqrt(h); return `${h}거래일 뒤 <b>${fmt(now * Math.exp(-k))} ~ ${fmt(now * Math.exp(k))}</b>`; };
  const res = [...A.res, ...A2.res].map((x) => x.p), sup = [...A.sup, ...A2.sup].map((x) => x.p), L = [[Math.max(...d.h.slice(-250)), "1년 최고"], [m2, "200일선"], [avg(50), "50일선"], hs && [hs.nk(N - 1), `${hs.top ? "" : "역"}헤드앤숄더 목선`], res.length && [Math.min(...res), "가까운 저항"], sup.length && [Math.max(...sup), "가까운 지지"], [Math.min(...d.l.slice(-250).filter((x) => x > 0)), "1년 최저"]].filter((x) => x && Math.abs(x[0] / now - 1) > 0.005).sort((x, y) => y[0] - x[0]);
  const ev = T && mk ? mk.L.filter((m) => !(m.d > 5)).map((m) => [m, T.s[m.k + (m.up ? "" : "-")]?.[20]]).filter((x) => x[1]) : [], hit = ev.filter(([, r]) => r[4] * r[5] > 0);
  return `<b>🎲 확률 계산</b> (월가 방식 · 과거에 그랬다는 숫자일 뿐, 추천이 아니에요)${dir ? `<br><b>① 방향</b> ${dir}` : ""}
    ${hit.length ? `<br><b>갓 켜진 신호</b> (일주일 안 · 같은 달 다른 종목보다 한 달 뒤 오른 비율 차이): ${hit.map(([m, r]) => `${esc(m.t.split(/[(—]/)[0].trim())} <b style="color:${r[3] > 0 ? FV_UP : FV_DN}">${S(r[3])}</b>`).join(" · ")}` : ""}${ev.length > hit.length ? `<span class="src"> · 갓 켜진 다른 신호 ${ev.length - hit.length}개는 차이가 뚜렷하지 않음</span>` : ""}
    <br><b>② 폭</b> 10번 중 7번은 이 안: ${w(20)} · ${w(60)}
    <br><b>③ 닿을 확률</b> <span class="src">(그 사이 한 번이라도)</span><table class="tbl" style="margin-top:4px"><tr><th>자리</th><th>가격</th><th>거리</th><th>20일 안</th><th>60일 안</th></tr>${L.map(([p, t]) => `<tr><td>${t}</td><td>${fmt(p)}</td><td>${S((p / now - 1) * 100)}%</td>${[20, 60].map((h) => `<td><b>${n(fvTouch(p, now, sig, h) * 100)}%</b></td>`).join("")}</tr>`).join("")}</table>`;
}

// ── 화면
const fvAsk = () => { if (!FV.raf) FV.raf = requestAnimationFrame(fvRender); };
function fvRender() {
  FV.raf = 0;
  const b = FV.B, cv = $("#fvCv"), W = $("#fvBox").clientWidth, boxTop = () => Math.round($("#fvBox").getBoundingClientRect().top + $("#fvWrap").scrollTop), ot = boxTop();  // 전체 화면에서 차트 상자가 시작하는 높이 (offsetTop 은 기준 칸이 달라 14px 어긋났음)
  if (!b || !W) return;  // 숨은 화면이면 폭이 0
  const dpr = window.devicePixelRatio || 1, top = 8, rh = 110, bx = 22;
  const ph = FV.full ? Math.max(200, innerHeight - ot - top - 12 - rh - bx - 10) : Math.round(Math.max(280, Math.min(520, W * 0.6))), ry0 = top + ph + 12, H = ry0 + rh + bx;  // 전체 화면 = 단추·머리글 아래를 차트가 꽉 채움
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); cv.style.height = H + "px"; }
  const c = cv.getContext("2d"), K = { bg: css("--surface"), ink: css("--ink"), ink2: css("--ink-2"), grid: css("--grid"), mut: css("--muted") };
  const col = (v) => (v === "ink" ? K.ink : v), fmt = (v) => n(v, FV.dec);
  c.setTransform(dpr, 0, 0, dpr, 0, 0); c.fillStyle = K.bg; c.fillRect(0, 0, W, H);
  c.font = "11px system-ui, sans-serif"; c.textBaseline = "middle";
  const [, U, base] = FV_TF[FV.tf], MAS = fvMas();
  const cnt = Math.max(20, Math.min(b.N, FV.cnt || Math.min(base, Math.max(110, Math.round((W - 70) / 4)))));  // 좁은 화면은 봉을 덜 보여 줌 (봉 하나 4px 쯤, 적어도 110개) · 두 손가락으로 벌리면 FV.cnt
  const i1 = FV.end == null ? b.N - 1 : Math.max(cnt - 1, Math.min(b.N - 1, Math.round(FV.end))), i0 = Math.max(0, i1 - cnt + 1), nv = i1 - i0 + 1;  // 끌면 FV.end = 보이는 마지막 봉 (사용자 12/3 "옛날 기간도 보게")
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
  // 볼린저 밴드 (20봉 평균 ± 표준편차 2배, 단추로 켬): 옅은 띠 + 가는 회색 선
  if (FV.bb) clip(top, ph, () => {
    const { up, dn } = b.bb; let k = 0; c.beginPath();
    for (let i = i0; i <= i1; i++) if (up[i] != null) c[k++ ? "lineTo" : "moveTo"](X(i), Y(up[i]));
    for (let i = i1; i >= i0; i--) if (dn[i] != null) c.lineTo(X(i), Y(dn[i]));
    c.fillStyle = FV_BB; c.globalAlpha = 0.1; c.fill(); c.globalAlpha = 1; c.strokeStyle = FV_BB; c.lineWidth = 1; path(up, Y); path(dn, Y);
  });
  // 이동평균선 5개 (+ 240선 단추)
  clip(top, ph, () => { for (const [p, cl] of MAS) { c.strokeStyle = col(cl); c.lineWidth = p >= 50 ? 1.6 : 1.2; path(b.ma[p], Y); } });
  // 자동 선: 보라 = 추세선 (실선) · 주황 = 가로 지지·저항 (점선)
  const A = FV.al ? fvAuto(b, i0, i1) : null;
  if (A && FV.mk && FV.sg && FV.mk.L.some((m) => /^w?i?hsf?$/.test(m.k || ""))) A.hs = null;  // 📶 신호의 헤드앤숄더를 그릴 땐 자동 선의 것은 빼서 LS·H·RS 가 두 벌 안 생기게
  if (A) clip(top, ph, () => {
    c.lineWidth = 1.6; c.strokeStyle = FV_TR;
    for (const t of [A.top, A.bot]) if (t) line(X(t.ia), Y(t.pa), X(i1 + 3), Y(t.pa + t.m * (i1 + 3 - t.ia)));
    c.strokeStyle = FV_HZ; c.setLineDash([6, 4]);
    for (const g of [...A.res, ...A.sup]) line(Math.max(0, X(g.i)), Y(g.p), pw, Y(g.p));  // 사용자 12/3 "저항 글씨가 방해" → 차트 안 글씨는 빼고 오른쪽 눈금에 회색 꼬리표만
    c.setLineDash([]);
    for (const t of [A.brk, A.bo]) if (t) {  // 깨진 상승선·뚫린 하락선: 뚫린 봉까지 실선 → 오늘까지 점선 (채널이면 나란한 반대쪽 선도)
      c.strokeStyle = FV_TR; c.lineWidth = 2;
      for (const o of t.up ? [0, t.up] : [0]) { line(X(t.ia), Y(t.at(t.ia) + o), X(t.out), Y(t.at(t.out) + o)); c.setLineDash([6, 4]); line(X(t.out), Y(t.at(t.out) + o), X(i1 + 3), Y(t.at(i1 + 3) + o)); c.setLineDash([]); }
    }
    if (A.hs) {  // 헤드앤숄더: 어깨·골·머리를 이은 굵은 선 + 목선 점선
      const h = A.hs; c.strokeStyle = FV_MK; c.lineWidth = 2.2; c.globalAlpha = 0.85; c.lineJoin = "round"; c.beginPath();
      [h.ls, h.t1, h.h, h.t2, h.rs].forEach(([i, p], k) => c[k ? "lineTo" : "moveTo"](X(i), Y(p))); c.stroke(); c.globalAlpha = 1;
      c.lineWidth = 1.5; c.setLineDash([6, 4]); line(X(h.t1[0]), Y(h.nk(h.t1[0])), X(i1 + 3), Y(h.nk(i1 + 3))); c.setLineDash([]);
    }
  });
  if (A) for (const g of [...A.res, ...A.sup]) if (Y(g.p) > top + 9 && Y(g.p) < top + ph - 9) tag(Y(g.p), fmt(g.p), FV_HZ, "#fff");
  const badge = (x, y, t, fg) => { c.font = "bold 12px system-ui, sans-serif"; const w = c.measureText(t).width + 8, yy = Math.max(top + 9, Math.min(top + ph - 9, y)), xx = Math.max(0, Math.min(pw - w, x - w / 2));
    c.globalAlpha = 0.85; c.fillStyle = K.bg; c.fillRect(xx, yy - 9, w, 18); c.globalAlpha = 1; c.fillStyle = fg; c.textAlign = "left"; c.fillText(t, xx + 4, yy + 0.5); c.font = "11px system-ui, sans-serif"; };
  // 사용자 12/22 팔란티어·로블록스 그림 "이 모양으로": 어깨·머리마다 둥근 그릇(역헤드앤숄더 = 아래 U · 헤드앤숄더 = 위 ∩) + 그 밖에 LS·H·RS
  const bowl = (i, p, hw, dn) => { const s = dn ? 1 : -1, y = Y(p); c.save(); c.strokeStyle = FV_MK; c.lineWidth = 3; c.globalAlpha = 0.7; c.lineCap = "round"; c.beginPath();
    c.moveTo(X(i - hw), y + s * 4); c.quadraticCurveTo(X(i), y + s * 36, X(i + hw), y + s * 4); c.stroke(); c.restore(); };
  if (A?.hs) { const h = A.hs, d = h.top ? -32 : 32, hw = Math.max(2, (h.h[0] - h.ls[0]) / 4); [[h.ls, "LS"], [h.h, "H"], [h.rs, "RS"]].forEach(([[i, p], t]) => { bowl(i, p, hw, !h.top); badge(X(i), Y(p) + d, t, FV_MK); }); if (h.out >= 0) badge(X(h.out), Y(h.nk(h.out)) - d, h.top ? "⚠ 목선 이탈" : "목선 돌파", h.top ? FV_DN : FV_UP); }  // LS = 왼쪽 어깨 · H = 머리 · RS = 오른쪽 어깨
  if (A?.brk) badge(X(A.brk.out), Y(A.brk.at(A.brk.out)) + 16, "⚠ 추세 이탈", FV_DN);
  if (A?.bo) badge(X(A.bo.out), Y(A.bo.at(A.bo.out)) - 16, "✅ 하락선 돌파", FV_UP);
  // 지금 가격 꼬리표 (핀비즈처럼 노란 칸) · 이동평균 이름표 (왼쪽 위, 고른 날 값)
  const j = FV.cur >= i0 && FV.cur <= i1 ? FV.cur : i1;
  if (i1 === b.N - 1) tag(Y(b.c[i1]), fmt(b.c[i1]), "#ffe600", "#111");  // 옛날 구간으로 끌어 갔으면 지금 가격 꼬리표는 숨김
  const has = (p) => b.ma[p][i1] != null, LG = [...MAS].reverse().filter(([p]) => has(p)).map(([p, cl]) => [`${p}${U}선 · ${b.ma[p][j] == null ? "-" : fmt(b.ma[p][j])}`, col(cl)]);
  if (LG.length < MAS.length) LG.push([`봉이 모자란 선: ${MAS.filter(([p]) => !has(p)).map(([p]) => p).join("·")}${U}`, K.mut]);
  c.textAlign = "left"; c.globalAlpha = 0.72; c.fillStyle = K.bg; c.fillRect(2, top, Math.max(...LG.map(([t]) => c.measureText(t).width)) + 8, LG.length * 15 + 4); c.globalAlpha = 1;
  LG.forEach(([t, cl], k) => { c.fillStyle = cl; c.fillText(t, 6, top + 10 + k * 15); });
  // 📶 차트 신호에서 열었을 때 (FV.mk · 일봉만): 신호가 생긴 날 = 번호 동그라미 + 가는 점선 + 그 선 위 동그라미 · 글은 차트 위 칩(#fvMk)
  //   사용자 12/3 "글씨 상자가 차트를 다 방해" → 차트 안엔 번호만
  //   12/5 긴 흐름 신호 (주봉·월봉 추세선·200주선·전고점·둥근 바닥): 점이 [날짜, 값] · m.on = 신호 봉 날짜 → 주봉·월봉에서도 같은 자리에 그림 (그 날짜가 든 봉)
  const mkI = (d, ib) => (typeof d === "string" ? b.t.findIndex((t) => t >= d) : FV.tf === "d" ? ib - d : -1);
  if (FV.mk && FV.sg) {  // sg = ① 신호 단추 (사용자 12/5 "번호 신호도 누르면 잠깐 사라지게, 기본은 보이게")
    let ib = b.N - 1; while (ib > 0 && b.t[ib] > FV.mk.d) ib--;  // 신호를 계산한 날의 봉 — 그 뒤에 새 봉이 생겼어도 자리가 안 밀리게
    const put = [];
    FV.mk.L.forEach((m, k) => {
      if (m.pts && mkI(m.pts[0][0], ib) >= 0) {  // 차트 모양 (역헤드앤숄더·헤드앤숄더·컵앤핸들, 사용자 12/3): 어깨·머리를 이은 굵은 선 + 목선(손잡이 고점) 점선 ← ma_signal.py pts·ln [며칠 전, 값]
        const path = (P) => { c.beginPath(); let on = false; P.forEach(([d, v], j) => {
          let k = mkI(d, ib);
          if (typeof d === "string" && d < b.t[0]) {  // 이 차트의 첫 봉보다 옛날 점 (월봉 선을 일봉으로 볼 때): 그 선이 첫 봉을 지나는 값에서 시작 — 안 그러면 기울기가 틀어짐
            const nx = P[j + 1]; if (!nx || nx[0] <= b.t[0]) return;
            v += ((nx[1] - v) * (dwDay(b.t[0]) - dwDay(d))) / (dwDay(nx[0]) - dwDay(d)); k = 0;
          }
          c[on ? "lineTo" : "moveTo"](X(k < 0 ? b.N - 1 : k), Y(v)); on = true; }); c.stroke(); };
        c.save(); c.beginPath(); c.rect(0, top, pw, ph); c.clip(); c.strokeStyle = FV_MK; c.globalAlpha = 0.85; c.lineJoin = "round";
        c.lineWidth = 2.5; path(m.pts); c.lineWidth = 1.5; c.setLineDash([6, 4]); path(m.ln || []); c.restore();
        if (/^w?i?hsf?$/.test(m.k || "")) { const K3 = [0, 2, 4].map((q) => (m.pts[q] ? mkI(m.pts[q][0], ib) : -1)), hw = Math.max(2, (K3[1] - K3[0]) / 4);
          [[0, "LS"], [2, "H"], [4, "RS"]].forEach(([q, t], n) => { const p = m.pts[q], k = K3[n]; if (k >= i0 && k <= i1) { bowl(k, p[1], hw, m.up); badge(X(k), Y(p[1]) + (m.up ? 32 : -32), t, FV_MK); } }); }  // 사용자 12/16 달바 "LS·RS 표시" ← pts = 왼쪽 어깨·골·머리·골·오른쪽 어깨·끝
      }
      const i = FV.tf === "d" ? ib - m.d : m.on ? mkI(m.on) : -1; if (i < i0 || i > i1) return;
      const x = X(i); let row = 0; while (put.some((p) => p[1] === row && Math.abs(p[0] - x) < 18)) row++;  // 같은 날·바로 옆 날 신호는 번호를 아래로 쌓음 (안 겹치게)
      put.push([x, row]);
      const y = Y((m.p && (m.tf || "d") === FV.tf && b.ma[m.p][i]) || b.c[i]), by = top + 10 + row * 19;
      c.strokeStyle = FV_MK; c.globalAlpha = 0.55; c.lineWidth = 1; c.setLineDash([3, 3]); line(x, by + 8, x, top + ph); c.setLineDash([]); c.globalAlpha = 1;
      c.lineWidth = 2; c.beginPath(); c.arc(x, y, 6, 0, 7); c.stroke();
      c.fillStyle = FV_MK; c.beginPath(); c.arc(x, by, 8, 0, 7); c.fill();
      c.fillStyle = "#fff"; c.textAlign = "center"; c.font = "bold 11px system-ui, sans-serif"; c.fillText(k + 1, x, by + 0.5); c.font = "11px system-ui, sans-serif";
    });
  }
  const mkh = FV.mk ? FV.mk.L.map((m, k) => `<span class="pill ${m.up ? "green" : "red"}"><b style="color:${FV_MK}">${"①②③④⑤⑥⑦⑧⑨"[k] || k + 1}</b> ${m.up ? "▲" : "▼"} ${esc(m.t)} <span class="src">${m.d ? `${m.d}일 전` : "오늘"}</span></span>`).join(" ") + (FV.tf === "d" || FV.mk.L.every((m) => m.on) ? "" : ` <span class="src">· 일봉 신호의 번호·선은 일봉에서만 보여요</span>`) + (FV.sg ? "" : ` <span class="src">· 차트 안 번호·선은 잠깐 숨김 (① 신호 단추로 다시)</span>`) : "";
  if (mkh !== FV.mkh) { FV.mkh = mkh; $("#fvMk").innerHTML = mkh; $("#fvMk").hidden = !mkh; }
  // RSI 14 (아래 칸): 70 위 = 과열 쪽 · 30 아래 = 침체 쪽
  c.strokeStyle = K.grid; c.strokeRect(0.5, ry0 + 0.5, pw - 1, rh - 1);
  for (const v of [20, 40, 60, 80]) { c.fillStyle = K.ink2; c.textAlign = "left"; c.fillText(v, pw + 5, RY(v)); }
  c.strokeStyle = "#d86fd0"; line(0, RY(70), pw, RY(70)); c.strokeStyle = "#4aa3df"; line(0, RY(30), pw, RY(30));
  c.strokeStyle = FV_DN; c.setLineDash([4, 4]); line(0, RY(50), pw, RY(50)); c.setLineDash([]);
  const band = (y, h, base, cl) => { c.save(); c.beginPath(); c.rect(0, y, pw, h); c.clip(); c.beginPath(); c.moveTo(X(i0), RY(base)); for (let i = i0; i <= i1; i++) c.lineTo(X(i), RY(b.rsi[i] ?? base)); c.lineTo(X(i1), RY(base)); c.fillStyle = cl; c.globalAlpha = 0.45; c.fill(); c.restore(); };
  band(RY(30), RY(0) - RY(30), 30, "#4aa3df"); band(ry0, RY(70) - ry0, 70, "#d86fd0");
  c.strokeStyle = K.ink; c.lineWidth = 1.3; path(b.rsi, RY);
  if (A?.ru) { const { lo, rl, a, b: z } = A.ru, k = (z - a) / (rl - lo); c.save(); c.beginPath(); c.rect(0, ry0, pw, rh); c.clip(); c.strokeStyle = FV_UP; c.lineWidth = 2.5; line(X(lo), RY(a), X(i1 + 3), RY(a + k * (i1 + 3 - lo))); c.restore(); }  // RSI 바닥 → 최근 높아진 바닥을 이은 선 (사용자 12/18 브로드컴)
  if (FV.mk && FV.sg && FV.tf === "d") {  // RSI 다이버전스 (사용자 12/4 코스피 그림): 주가 두 저점(고점) 날의 RSI 를 이은 굵은 선 — 주가 칸의 선과 기울기가 반대
    let ib = b.N - 1; while (ib > 0 && b.t[ib] > FV.mk.d) ib--;
    c.save(); c.beginPath(); c.rect(0, ry0, pw, rh); c.clip(); c.strokeStyle = FV_MK; c.lineWidth = 2.5;
    FV.mk.L.forEach((m) => { if (!m.rsi) return; const [a, e] = m.pts.map(([d]) => ib - d); if (b.rsi[a] != null && b.rsi[e] != null) line(X(a), RY(b.rsi[a]), X(e), RY(b.rsi[e])); });
    c.restore();
  }
  c.fillStyle = K.ink2; c.textAlign = "left"; c.font = "bold 11px system-ui, sans-serif"; c.fillText(`RSI 14 · ${b.rsi[j] == null ? "-" : n(b.rsi[j], 2)}`, 6, ry0 + 10); c.font = "11px system-ui, sans-serif";
  if (b.rsi[i1] != null) tag(RY(b.rsi[i1]), n(b.rsi[i1], 2), K.ink2, K.bg);
  // 고른 날 세로줄
  if (j !== i1) { c.strokeStyle = K.mut; c.lineWidth = 1; c.setLineDash([2, 3]); line(X(j), top, X(j), ry0 + rh); c.setLineDash([]); }
  // 머리글 (이름 · 날짜 · 그날 오르내림 · 시고저종 · 거래량) — 글자가 바뀔 때만 다시 씀
  const ch = j ? b.c[j] - b.c[j - 1] : 0, pc = j ? (ch / b.c[j - 1]) * 100 : 0, sgn = ch >= 0 ? "+" : "";
  const head = `${i1 < b.N - 1 ? `<div class="src" style="color:var(--warn-ink)">⏪ 옛날 구간을 보는 중 — 차트를 두 번 누르면 오늘로</div>` : ""}<div class="fvh1"><b>${esc(FV.name)}</b><span class="src">${dwDateLab(dwDay(b.t[j]), FV.tf)}</span><b style="color:${ch >= 0 ? FV_UP : FV_DN}">${sgn}${fmt(ch)} (${sgn}${n(pc, 2)}%)</b></div>
    <div class="src">시 ${fmt(b.o[j])} · 고 ${fmt(b.h[j])} · 저 ${fmt(b.l[j])} · 종 <b>${fmt(b.c[j])}</b> · 거래량 ${fvVol(b.v[j])}${j !== i1 ? " · 빈 곳을 벗어나면 오늘로" : ""}</div>`;
  if (head !== FV.head) { FV.head = head; $("#fvHead").innerHTML = head; }
  const pos = (t) => { const v = t.end, d = ((b.c[i1] - v) / v) * 100; return `지금 자리 ${fmt(v)} (종가가 그보다 ${n(Math.abs(d), 1)}% ${d >= 0 ? "위" : "아래"} · ${t.t}번 닿음)`; };
  const lv = (L) => L.map((g) => `${fmt(g.p)} (${g.n}번)`).join(" · ");
  const dt = (i) => `${b.t[i].slice(0, 2)}년 ${+b.t[i].slice(3, 5)}월${FV.tf === "d" ? ` ${+b.t[i].slice(6, 8)}일` : ""}`, gp = (v) => { const d = (b.c[i1] / v - 1) * 100; return `종가가 ${n(Math.abs(d), 1)}% ${d >= 0 ? "위" : "아래"}`; };
  const hsN = (h) => { const ht = Math.abs(h.h[1] - h.nk(h.h[0])), go = h.nk(h.out < 0 ? i1 : h.out) + (h.top ? -ht : ht);
    return `<br><b style="color:${h.out >= 0 && h.top ? FV_DN : FV_MK}">${h.out < 0 ? "🔖" : h.top ? "⚠" : "✅"} ${h.top ? "헤드앤숄더 (천장 모양)" : "역헤드앤숄더 (바닥 모양)"}${h.out < 0 ? " 만드는 중" : ""}</b> — 왼쪽 어깨 <b>LS</b> ${fmt(h.ls[1])} · 머리 <b>H</b> ${fmt(h.h[1])} · 오른쪽 어깨 <b>RS</b> ${fmt(h.rs[1])} · 목선 지금 ${fmt(h.nk(i1))} (${gp(h.nk(i1))}) · `
      + (h.out >= 0 ? `${dt(h.out)} 목선을 ${h.top ? "아래로 깸 — 더 내려갈 수 있어 조심하는 자리" : "위로 넘음 — 내리던 흐름이 바뀌었는지 보는 자리"}` : `목선을 ${h.top ? "아래로 깨면 조심" : "위로 넘으면 바닥 신호"}`) + ` · 교과서 계산 다음 자리 약 ${fmt(go)} (목선 ${h.top ? "−" : "+"} 머리 높이)`; };
  const brN = (t) => `<br><b style="color:${t.back ? FV_UP : FV_DN}">${t.back ? "✅" : "⚠"} 상승 ${t.up ? "채널" : "추세선"} ${t.back ? "깨졌다가 다시 위로" : "이탈"}</b> — ${dt(t.ia)} 저점 ${fmt(t.pa)} 부터 ${t.t}번 닿으며 지킨 오르는 선을 ${dt(t.out)} 종가가 아래로 깸 · 선 자리 지금 ${fmt(t.at(i1))} (${gp(t.at(i1))}) · ${t.back ? "다시 선 위 = 오르던 흐름이 되살아나는지 보는 자리" : "오르던 흐름이 꺾였을 수 있어 조심 — 다시 선 위로 올라오면 회복"}`;
  const m2 = b.ma[200]?.[i1], boN = (t) => `<br><b style="color:${t.back ? FV_DN : FV_UP}">${t.back ? "⚠" : "✅"} 하락 ${t.up ? "채널" : "추세선"} ${t.back ? "뚫었다가 다시 아래로" : "위로 돌파"}</b> — ${dt(t.ia)} 고점 ${fmt(t.pa)} 부터 ${t.t}번 닿으며 막던 내리는 선을 ${dt(t.out)} 종가가 위로 뚫음 · 선 자리 지금 ${fmt(t.at(i1))} (${gp(t.at(i1))})`
    + (m2 ? ` · 200${U}선 ${fmt(m2)} ${b.c[i1] > m2 ? "위 ✅" : "아래"}` : "") + (A.ru ? " · RSI 저점도 높아짐 ✅" : "")
    + ` · ${t.back ? "다시 선 아래 = 돌파가 실패했을 수 있어 조심" : "내리던 흐름이 바뀌었는지 보는 자리 — 200선 위 · RSI 저점 높아짐이 같이 오면 힘이 더 실림 (사용자 12/18 브로드컴)"}`;
  const note = !FV.al ? "" : `<b>📐 자동 선</b> (우리 규칙으로 계산 · 참고용)${A.pat.length ? ` · 🔖 모양: <b>${A.pat.join(" · ")}</b>` : ""}${A.hs ? hsN(A.hs) : ""}${A.brk ? brN(A.brk) : ""}${A.bo ? boN(A.bo) : ""}<br><span style="color:${FV_TR}">━</span> 고점 잇는 선: ${A.top ? pos(A.top) : "지금은 없음"}<br><span style="color:${FV_TR}">━</span> 저점 잇는 선: ${A.bot ? pos(A.bot) + (A.bot.m > 0 ? " — 오르는 선이라 종가가 이 아래로 내려가면 조심" : "") : "지금은 없음"}<br>
    <span style="color:${FV_HZ}">┅</span> 가로 저항: ${lv(A.res) || "보이는 기간 안엔 없음"} · 가로 지지: ${lv(A.sup) || "보이는 기간 안엔 없음"}`;
  if (note !== FV.note) { FV.note = note; $("#fvAuto").innerHTML = note; $("#fvAuto").hidden = !note; }
  const D = FV.S?.d, pk = [FV.code, D?.t.at(-1), FV.mk?.L.length, !!FV_PB].join();  // 🎲 는 종목이 바뀔 때만 다시 셈 (차트를 끌어도 그대로)
  if (D && pk !== FV.pk) {
    FV.pk = pk; const st = DASH.stocks.find((x) => x.code === FV.code), mk = /^\d{6}$/.test(FV.code) && !/^(KODEX|TIGER|ACE|SOL|RISE|PLUS|HANARO|KIWOOM|KoAct|TIMEFOLIO|WON|1Q) ?/.test(FV.name) ? "KR" : st?.market === "US" ? "US" : "";
    const h = fvProb(D, FV.mk, FV_PB?.[mk], fmt), el = $("#fvPb");
    el.innerHTML = h && h + `<div class="src">${mk && FV_PB?.[mk] ? `${mk === "KR" ? `한국 상장사 ${n(FV_PB.KR.co)}곳 (그때 시총 5,000억 넘던 날만 · 망가진 회사도 포함) · ${FV_PB.from.slice(0, 4)}년부터` : `미국은 지금 보는 ${n(FV_PB.US.co)}종목뿐이라 살아남은 회사만 센 셈 → 실제보다 높게 나왔을 수 있어요`} · ` : ""}폭은 최근 출렁임으로 셈 (과거 확인: ${mk === "US" ? 70 : 72}%가 안에 듦) · 실적·수주·뉴스는 안 들어가요 · 차트 지표를 다 합친 모델도 맞힌 비율이 동전 던지기 수준이었어요 · 과거에 그랬다고 앞으로도 그런 건 아님</div>`; el.hidden = !h;
    if (!FV_PB) fetch("data/prob.json").then((r) => r.json()).then((j) => { FV_PB = j; fvAsk(); }).catch(() => {});
  }
  if (FV.full && boxTop() !== ot) fvAsk();  // 머리글·칩 줄 높이가 방금 바뀌었으면 한 번 더 (전체 화면에서 차트 아래가 화면 밖으로 안 나가게)
}

function fvPickDraw() {
  const list = FV.grp === "검색" ? FV.extra : DASH.stocks.filter((c) => (c.group || "보유") === FV.grp), GL = { 검색: "🔎 검색", 지수: "📊 지수·ETF", 금리: "🏦 금리·환율", 미국: "🇺🇸 미국", 일본: "🇯🇵 일본" };  // 12/18 글자 줄임 (폰에서 단추 줄이 덜 접히게)
  const chip = (code, name, sub) => `<button class="chip${code === FV.code ? " on" : ""}" data-code="${esc(code)}">${esc(name)}${sub ? ` <span class="src">${esc(sub)}</span>` : ""}</button>`;
  const bar = `<div class="seg">${Object.entries(FV_TF).map(([k, [l]]) => `<button data-tf="${k}" class="${k === FV.tf ? "on" : ""}">${l}</button>`).join("")}</div>
    <div class="seg"><button data-tg="vp" class="${FV.vp ? "on" : ""}" aria-pressed="${FV.vp}">▤ 매물대</button><button data-tg="al" class="${FV.al ? "on" : ""}" aria-pressed="${FV.al}">📐 자동 선</button><button data-tg="bb" class="${FV.bb ? "on" : ""}" aria-pressed="${FV.bb}">볼린저</button>${FV.mk ? `<button data-tg="sg" class="${FV.sg ? "on" : ""}" aria-pressed="${FV.sg}" title="차트 안 ①②③ 번호·선 숨기기/보이기">① 신호</button>` : ""}${"dw".includes(FV.tf) ? `<button data-tg="m240" class="${FV.m240 ? "on" : ""}" aria-pressed="${FV.m240}">240${FV_TF[FV.tf][1]}선</button>` : ""}</div>
    <div class="seg"><button data-zm="1.4" title="축소 — 더 긴 기간" aria-label="축소">🔍−</button><button data-zm="0.7" title="확대 — 봉을 크게" aria-label="확대">🔍+</button><button data-fs="1" class="${FV.full ? "on" : ""}" aria-pressed="${FV.full}">${FV.full ? "✕ 전체 화면 끄기" : "⤢ 전체"}</button></div>`;
  if (FV.emb) { $("#fvPick").innerHTML = `<div class="dwbar">${bar}</div>${FV.emb.length > 1 ? `<div class="dwlist">${FV.emb.map((c) => chip(c.code, c.name)).join("")}</div>` : ""}`; return; }  // 신호 탭 ETF 표 아래: 그 표의 ETF 만 칩으로 (표로 안 올라가도 바로 바꿈)
  if (FV.full) { $("#fvPick").innerHTML = `<div class="dwbar">${bar}</div>`; return; }  // 전체 화면: 종목 고르는 줄은 숨김 (차트 자리 넓게)
  $("#fvPick").innerHTML = `<div class="dwbar"><div class="seg">${["보유", "관심", "공동", "지수", "금리", "미국", "일본", "검색"].map((g) => `<button data-g="${g}" class="${g === FV.grp ? "on" : ""}">${GL[g] || g}</button>`).join("")}</div>
    ${bar}</div>
    ${FV.grp === "검색" ? `<div class="dwq"><input id="fvQ" class="sel" type="search" placeholder="종목 이름·코드 (한국·미국·일본, 예: 엔비디아, 블룸에너지, 호야)" autocomplete="off"><div class="dwlist" id="fvQr"></div></div>` : ""}
    ${FV.grp === "미국" || FV.grp === "일본" ? dwUsHTML((c, nm, tk) => chip(c, nm, /^[A-Z.]+$/.test(tk || "") ? tk : ""), fvPickDraw, FV.grp === "일본" ? DW_JP_H : DW_US_H) : FV.grp === "지수" || FV.grp === "금리" ? dwIdxHTML(FV.grp === "지수" ? DW_IDX : DW_MAC, chip, (e) => (/^[A-Z]+$/.test(e || "") ? e : ""))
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
  FV.emb = emb || null; FV.mk = (emb && opt?.mk) || null; FV.sg = true;  // 새 신호를 열면 번호는 늘 보이게 (숨김은 잠깐만, 저장 안 함)
  const own = (c) => DASH.stocks.find((x) => x.code === c);
  code = code || FV.code || fvGet("fv:last", {}).code || DASH.stocks[0].code;
  if (!emb && !DW_US && !own(code) && code.includes(".")) await dwUsLoad();  // 🇺🇸 미국 큰 회사 (draw.js)
  const o = emb ? null : own(code), ex0 = emb ? null : FV.extra.find((x) => x.code === code), ix = emb ? null : DW_IDXL.find((x) => x.code === code), us = emb ? null : DW_US?.map.get(code), ex = emb ? emb.find((x) => x.code === code) : ex0 || ix || us;
  if (!o && !ex) return emb ? null : fvOpen(DASH.stocks[0].code);
  if (opt?.tf && FV_TF[opt.tf] && opt.tf !== FV.tf) { FV.tf = opt.tf; FV.B = null; }  // 📶 차트 신호: 가장 큰 신호의 봉 종류(일봉·주봉·월봉)로 엶 — 저장한 기본값(fv:opt)은 안 바꿈
  if (code === FV.code && FV.B) return fvAsk();
  const say = (t) => { FV.head = ""; $("#fvHead").innerHTML = `<div class="fvh1"><b>${esc(FV.name)}</b></div><div class="src">${t}</div>`; };
  FV.code = code; FV.name = (o || ex).name; FV.dec = o && !o.pcur ? (o.currency === "USD" ? 2 : 0) : /\.T$/.test(code) ? 1 : ex.idx || ex.us ? 2 : 0; FV.B = null; FV.cur = -1;  // 일본 = 엔 소수 한 자리
  if (!emb && !(FV.grp === "검색" && ex0) && !(ix && FV.grp === dwIxGrp(ix)) && !(FV.grp === dwNat(code) && us) && !DASH.stocks.some((x) => x.code === code && (x.group || "보유") === FV.grp)) FV.grp = o ? o.group || "보유" : ex0 ? "검색" : ix ? dwIxGrp(ix) : dwNat(code);
  fvPickDraw(); say("불러오는 중…");
  const s = await dwLoad(code, o?.market === "US" || !!ex?.us);
  if (FV.code !== code) return;  // 그 사이 다른 종목을 누름
  if (!s?.d?.c?.length) return say("캔들 자료를 못 받았어요");
  if (/\.T$/.test(code) && s.d.c.at(-1) >= 1000) FV.dec = 0;  // 일본: 1,000엔 넘으면 소수점 빼기 (내 차트와 같게)
  FV.S = s; fvBuild();
  if (!emb) fvSet("fv:last", { code });
  fvAsk();
}
// 고른 봉 종류로 봉·이동평균·RSI 다시 계산 (연봉 = 월봉을 해마다 묶음, 내 차트와 같은 식)
function fvBuild() {
  const s = FV.S, d = FV.tf === "y" ? dwAgg(s.m, dwYearEnd) : s[FV.tf], nm = FV_TF[FV.tf][0];
  FV.B = { ...d, N: d.c.length, ma: Object.fromEntries([...FV_MA, FV_240].map(([p]) => [p, fvSma(d.c, p)])), rsi: fvRsi(d.c), bb: fvBoll(d.c) }; FV.cur = -1; FV.end = FV.cnt = null;  // 종목·봉 종류가 바뀌면 보던 구간도 처음으로
  $("#fvSrc").textContent = `자료: ${/네이버/.test(s.at || "") ? s.at : "야후 (" + (s.at || "") + " 받음)"} · 마지막 봉 20${d.t.at(-1)} · ${nm} ${n(d.c.length)}개${FV.tf === "d" ? "" : " (일봉을 묶어서 만듦 · 마지막 봉은 아직 덜 찬 봉일 수 있어요)"}`;
}
// 전체 화면: 이 탭을 화면 가득 (봉 종류·켜고 끄는 단추·머리글·차트) · 폰 뒤로 가기 = 끄기 (popstate)
//   사용자 12/3 "전체 화면 누르면 화면 가득 채워지게" → 브라우저의 진짜 전체 화면도 같이 (주소 줄·위아래 띠까지 숨김). 안 되는 브라우저(아이폰 등)는 예전처럼 화면 안에서만 가득
function fvFull(on) {
  if (on === FV.full) return;
  const wr = $("#fvWrap");
  FV.full = on; wr.classList.toggle("full", on);
  if (on) { history.pushState({ fvFull: 1 }, ""); wr.scrollTop = 0; try { Promise.resolve(wr.requestFullscreen?.()).catch(() => {}); } catch (_) { /* 못 쓰는 브라우저 */ } }
  else { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); if (history.state?.fvFull) history.back(); }
  fvPickDraw(); fvAsk();
}
function fvInit() {
  FV.init = true;
  window.addEventListener("popstate", () => fvFull(false));
  window.addEventListener("keydown", (e) => { if (e.key === "Escape") fvFull(false); });
  document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement) fvFull(false); fvAsk(); });  // 뒤로 가기·Esc 로 진짜 전체 화면이 풀리면 같이 끔
  const o = fvGet("fv:opt", {});
  FV.extra = fvGet("fv:extra", []); FV.vp = o.vp !== false; FV.al = o.al !== false; FV.m240 = !!o.m240; FV.bb = !!o.bb; if (FV_TF[o.tf]) FV.tf = o.tf;
  const save = () => fvSet("fv:opt", { vp: FV.vp, al: FV.al, m240: FV.m240, bb: FV.bb, tf: FV.tf });
  $("#fvPick").addEventListener("click", (e) => {
    const t = e.target.closest("button"); if (!t) return;
    const d = t.dataset;
    if (d.g) { FV.grp = d.g; fvPickDraw(); if (d.g === "검색") $("#fvQ")?.focus(); }
    else if (d.tf) { FV.tf = d.tf; save(); if (FV.S) fvBuild(); fvPickDraw(); fvAsk(); }
    else if (d.tg) { FV[d.tg] = !FV[d.tg]; save(); fvPickDraw(); fvAsk(); }
    else if (d.fs) fvFull(!FV.full);
    else if (d.zm) zoom(+d.zm);
    else if (d.add) { if (!FV.extra.some((x) => x.code === d.add)) { FV.extra.push({ code: d.add, name: d.nm, idx: d.idx ? 1 : 0 }); fvSet("fv:extra", FV.extra); } fvOpen(d.add); }
    else if (d.rm) { FV.extra = FV.extra.filter((x) => x.code !== d.rm); fvSet("fv:extra", FV.extra); fvPickDraw(); }
    else if (d.code) { if (FV.emb) etfPick(d.code, true); else fvOpen(d.code); }
  });
  $("#fvPick").addEventListener("input", (e) => { if (e.target.id !== "fvQ") return; clearTimeout(fvQT); const q = e.target.value; fvQT = setTimeout(() => fvSearch(q), 250); });
  const cv = $("#fvCv"), at = (e) => { const g = FV.G; if (!g) return; const i = g.i0 + Math.floor((e.clientX - cv.getBoundingClientRect().left) / g.bw), k = i > g.i1 || i < g.i0 ? -1 : i; if (k !== FV.cur) { FV.cur = k; fvAsk(); } };
  // 사용자 12/3 "전체 화면에서도 옛날 기간을 못 봐 — 내 차트처럼": 한 손가락(마우스)으로 끌면 옆으로 · 두 손가락 벌리면 봉 수 · 전체 화면에선 휠 · 두 번 누르면 처음 화면 · 그냥 누르면 그날 값
  const P = new Map(); let dr = null, lastTap = 0;
  const span = () => ({ end: FV.G.i1, cnt: FV.G.i1 - FV.G.i0 + 1, bw: FV.G.bw }), dist = () => { const [a, z] = [...P.values()]; return Math.abs(a - z) || 1; };
  const zoom = (k) => { if (!FV.G) return; const s = span(); FV.cnt = Math.round(s.cnt * k); FV.end = s.end; FV.cur = -1; fvAsk(); };  // 🔍 단추(사용자 12/24)·휠: 보이는 봉 수 × k, 맨 끝 봉은 제자리
  cv.addEventListener("pointerdown", (e) => {
    if (!FV.G) return;
    P.set(e.pointerId, e.clientX); try { cv.setPointerCapture(e.pointerId); } catch (_) { /* 오래된 브라우저 */ }
    dr = P.size >= 2 ? { pinch: dist(), ...span() } : { x: e.clientX, moved: false, ...span() };
  });
  cv.addEventListener("pointermove", (e) => {
    if (!P.has(e.pointerId)) { if (e.pointerType === "mouse") at(e); return; }  // 마우스를 올리기만 하면 그날 값
    P.set(e.pointerId, e.clientX);
    if (dr?.pinch && P.size >= 2) { FV.cnt = Math.round((dr.cnt * dr.pinch) / dist()); FV.end = dr.end; FV.cur = -1; fvAsk(); return; }
    if (!dr || dr.pinch) return;
    const dx = e.clientX - dr.x;
    if (Math.abs(dx) > 6) dr.moved = true;
    if (dr.moved) { FV.end = dr.end - dx / dr.bw; FV.cur = -1; fvAsk(); }
  });
  const lift = (e) => {
    if (!P.delete(e.pointerId)) return;
    if (dr && !dr.pinch && !dr.moved && e.type === "pointerup") {  // 그냥 누름: 두 번이면 처음 화면, 한 번이면 그날 값
      if (e.timeStamp - lastTap < 350) { FV.end = FV.cnt = null; FV.cur = -1; lastTap = 0; fvAsk(); } else { lastTap = e.timeStamp; at(e); }
    }
    dr = P.size ? { x: [...P.values()][0], moved: true, ...span() } : null;  // 두 손가락 중 하나만 뗐으면 남은 손가락으로 계속 끌기
  };
  cv.addEventListener("pointerup", lift); cv.addEventListener("pointercancel", lift);
  cv.addEventListener("wheel", (e) => { if (!FV.full || !FV.G) return; e.preventDefault(); zoom(e.deltaY > 0 ? 1.15 : 1 / 1.15); }, { passive: false });  // 휠은 전체 화면에서만 (작은 화면에서 쓰면 페이지가 안 내려감)
  cv.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse" && !P.size && FV.cur !== -1) { FV.cur = -1; fvAsk(); } });  // 손가락은 눌러 둔 날이 그대로 남음
  window.addEventListener("resize", fvAsk);
}

// 계산 확인 (콘솔에서 fvTest() · 틀리면 멈춤)
function fvTest() {
  const ok = (v, m) => { if (!v) throw new Error("fvTest: " + m); }, near = (a, x) => Math.abs(a - x) < 1e-6;
  ok(fvSma([1, 2, 3, 4, 5], 3).join() === ",,2,3,4", "이동평균");
  const bo = fvBoll([2, 4, 4, 4, 5, 5, 7, 9], 8);  // 평균 5 · 표준편차 2 → 위 9 · 아래 1
  ok(bo.up[6] === null && near(bo.up[7], 9) && near(bo.dn[7], 1) && near(fvBoll(new Array(25).fill(3)).up[24], 3), "볼린저");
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
  ok(!fvAuto(z, 0, N - 1).hs && !fvAuto(z, 0, N - 1).brk, "그냥 오르는 지그재그엔 모양·이탈 없음");
  // 헤드앤숄더: 120 (LS) → 105 → 130 (H) → 106 → 121 (RS) → 100 (목선 아래로) · 역헤드앤숄더 = 위아래 뒤집음
  const zz = (P) => { const c = [P[0]]; for (const [v, s] of P.slice(1)) { const a = c.at(-1); for (let j = 1; j <= s; j++) c.push(a + ((v - a) * j) / s); } return { o: c, c, h: c.map((x) => x + 1), l: c.map((x) => x - 1), v: c.map(() => 1) }; };
  const hz = zz([100, [120, 10], [105, 8], [130, 10], [106, 10], [121, 8], [100, 10]]), ha = fvAuto(hz, 0, hz.c.length - 1);
  ok(ha.hs?.top && ha.hs.ls[0] === 10 && ha.hs.h[0] === 28 && ha.hs.rs[0] === 46 && ha.hs.out === 54 && !ha.brk && /Head & Shoulders/.test(ha.pat[0]), "헤드앤숄더");
  const ia = fvAuto(zz([200, [180, 10], [195, 8], [170, 10], [194, 10], [179, 8], [200, 10]]), 0, 56).hs;
  ok(ia && !ia.top && ia.h[0] === 28 && ia.out === 54, "역헤드앤숄더");
  ok(fvAuto(zz([100, [120, 10], [105, 8], [130, 10], [106, 10], [121, 8], [133, 10]]), 0, 56).hs == null, "머리를 넘으면 깨진 모양");
  // 깨진 상승 채널: 위 지그재그 뒤 10봉 동안 183 → 150 (저점 잇는 선 아래로)
  const zb = { o: [...z.o], h: [...z.h], l: [...z.l], c: [...z.c], v: [...z.v] };
  for (let k = 1; k <= 10; k++) { const p = 183 - 3.3 * k; zb.o.push(p); zb.c.push(p); zb.h.push(p + 1); zb.l.push(p - 1); zb.v.push(10); }
  const za = fvAuto(zb, 0, N + 9);
  ok(za.brk && near(za.brk.m, 1) && za.brk.up > 0 && za.brk.out === N + 1 && !za.brk.back && za.pat.some((p) => /상승 채널 이탈/.test(p)) && !za.bo, "깨진 상승 채널");
  // 뚫린 하락 채널 (12/18 브로드컴): 내리는 지그재그 뒤 10봉 동안 226 → 260 (고점 잇는 선 위로) · RSI 30 바닥 → 45 바닥 → 60
  const zd = { o: [], h: [], l: [], c: [], v: [] };
  for (let i = 0; i < N + 10; i++) { const p = i < N ? 300 - i + [0, 4, 8, 12, 8, 4][i % 6] : 226 + 3.4 * (i - N + 1); zd.o.push(p); zd.c.push(p); zd.h.push(p + 1); zd.l.push(p - 1); zd.v.push(10); }
  zd.rsi = zd.c.map((_, i) => (i < 20 ? null : i === 40 ? 30 : i === 80 ? 45 : i >= 85 ? 60 : 50));
  const zo = fvAuto(zd, 0, N + 9);
  ok(zo.bo && near(zo.bo.m, -1) && zo.bo.up < 0 && !zo.bo.back && !zo.brk && zo.pat.some((p) => /하락 채널 위로 돌파/.test(p)) && zo.ru?.lo === 40 && zo.ru.rl === 80, "뚫린 하락 채널 · RSI 우상향");
  ok(!fvRsiUp(zd.rsi.map((v) => v && Math.min(v, 50)), 0, N + 9), "RSI 가 55 밑이면 우상향 아님");
  // 쌍봉: 고점 110 두 번, 사이에 90 까지 꺼짐 → 2 · 사이가 얕으면(105) 1 · 지금 최고가가 120 이면(이미 넘어섬) 0
  const tb = (dip) => ({ l: [100, 108, dip, 108, 100], h: [102, 110, dip + 2, 110, 102] });
  ok(fvTwin(tb(90), [[1, 110], [3, 110]], true, 110, 0.06) === 2 && fvTwin(tb(105), [[1, 110], [3, 110]], true, 110, 0.06) === 1 && fvTwin(tb(90), [[1, 110], [3, 110]], true, 120, 0.06) === 0, "쌍봉");
  const lv = fvLevels([[1, 100], [9, 101], [20, 120]], [[5, 90], [15, 90.5], [30, 80]], 95);
  ok(lv.res.length === 1 && near(lv.res[0].p, 100.5) && lv.res[0].n === 2 && lv.sup.length === 1 && near(lv.sup[0].p, 90.25), "가로 지지·저항");
  // 🎲 확률: 정규분포 표값 · 지금 자리는 100% · 멀수록 낮음 · 출렁임 1% 짜리 톱니의 σ · 한 화면 글
  ok(Math.abs(fvN(0) - 0.5) < 1e-6 && Math.abs(fvN(-1) - 0.158655) < 1e-5 && Math.abs(fvN(1.96) - 0.975) < 1e-4, "정규분포");
  const sw = Array.from({ length: 300 }, (_, i) => 100 * (i % 2 ? 1.01 : 1)), sg = fvSig(sw);
  ok(Math.abs(sg - Math.log(1.01)) < 2e-4 && fvSig(sw.slice(0, 200)) === null && Math.abs(fvTouch(100, 100, sg, 20) - 1) < 1e-6 && fvTouch(120, 100, sg, 20) < fvTouch(110, 100, sg, 20) && fvTouch(120, 100, sg, 20) < fvTouch(120, 100, sg, 60), "닿을 확률");
  const pd = { o: sw, c: sw, h: sw.map((x) => x + 1), l: sw.map((x) => x - 1), v: sw.map(() => 1) }, pz = { base: { 20: 45, 60: 44 }, z: [{ a: -9, b: 9, n: 10, c: 2, 20: [40, 35, 44, -5, -9, -1], 60: [44, 40, 50, 0, -2, 2] }], s: { wrsi: { 20: [56, 50, 60, 6, 2, 9] } } };
  const ph = fvProb(pd, { L: [{ k: "wrsi", up: true, t: "주봉 RSI (x)" }] }, pz, (v) => n(v));
  ok(/오름 40%/.test(ph) && /내림 60%/.test(ph) && /또래보다 낮음/.test(ph) && /\+6/.test(ph) && !/① 방향/.test(fvProb(pd, null, null, (v) => n(v))), "확률 칸");
  return "fvTest ok";
}
