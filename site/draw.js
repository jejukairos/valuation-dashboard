// ✏️ 내 차트 — 트레이딩뷰처럼 손으로 선 긋는 캔들 차트 (사용자 11/25: 즐겨찾기 3개 = 추세선·가격 범위·가로줄, 일·주·월·연봉,
// 오른쪽 미래 빈칸, 누르면 점선 십자 + 그 날짜, 지금 주가 점선 + 오른쪽 눈금 꼬리표, 선 색·굵기 바꾸기, 도구 막대는 점 6개를 잡고 옮김)
// 캔들: 한국 종목·코스피·코스닥 = /px/{코드} (functions/_middleware.js 가 네이버 일봉 13년을 대신 받아 줌) → 안 되면 data/ohlc/{코드}.json (우리 종목, 미국은 늘 이쪽)
// 그은 선은 이 기기 브라우저에만 저장 (localStorage "draw:코드"). 점은 [날짜, 가격]이라 일·주·월·연봉 어디서나 같은 자리에 보임
// app.js 의 $, esc, n, css, DASH, OHLC 를 그대로 씀 (app.js 다음에 불러옴)
const DW_TF = [["d", "일"], ["w", "주"], ["m", "월"], ["y", "연"]];
const DW_COL = ["ink", "#e0453a", "#f29d38", "#e8c520", "#4caf50", "#26a69a", "#42bcd4", "#2962ff", "#673ab7", "#e91e63"];
const DW_PEN = "#e6aa6e";  // 형광펜 기본색: 사용자 스탁이지 캡처의 줄 색 (250,238,226) 을 흰 바탕·투명도 0.2 로 거꾸로 계산
const DW_ICON = {
  t: '<path d="M8 20L20 8"/><circle cx="6.5" cy="21.5" r="2"/><circle cx="21.5" cy="6.5" r="2"/>',
  r: '<path d="M5 6h14M9 22h14M14 22V9M11 12l3-3 3 3"/><circle cx="21" cy="6" r="2"/><circle cx="7" cy="22" r="2"/>',
  h: '<path d="M3 14h8M17 14h8"/><circle cx="14" cy="14" r="2.5"/>',
  f: '<path d="M4 5h20M4 23h20"/><path d="M4 14h20" stroke-dasharray="4 3" stroke-width="2.4"/><path d="M8 8v3M8 17v3" stroke-width="1"/>',
  p: '<path d="M9 17l9-9 3 3-9 9H9v-3zM6 23h16"/>',
};
const DW_TOOL = [["t", "추세선: 두 번 누르거나 끌어서 긋기"], ["r", "가격 범위: 두 점 사이가 몇 % 인지"], ["h", "가로줄: 한 번 누르면 그 가격에 줄"], ["f", "반값(50%): 오른(내린) 구간의 시작과 끝을 누르면 딱 절반 가격에 줄"], ["p", "형광펜: 손가락으로 끌어서 칠하기"]];
const DW = { code: "", name: "", dec: 0, tf: "w", tool: "", sel: -1, pend: null, cross: null, end: 0, bw: 8, fix: null, pr: [0, 1], grp: "보유", src: {}, B: null, dr: [], hist: [], snap: "[]", fl: [], fm: [], fsel: null, extra: [], def: {}, raf: 0, head: "" };
// 새 선의 색·굵기: 처음엔 파랑 1px (형광펜은 연한 주황 4) → 선의 색·굵기를 바꾸면 그 도구의 기본값으로 기억 (localStorage "draw:def", 사용자 11/25)
const dwDef = (k) => ({ c: k === "p" ? DW_PEN : "#2962ff", w: k === "p" ? 4 : 1, ...DW.def[k] });
const DWG = { W: 0, H: 0, pw: 0, ph: 0, ax: 60, bx: 24 };
const dwGet = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (_) { return d; } };
// ☁ 서버에도 저장 (사용자 11/28 "긋고 나면 계속 저장해 줘 — 업데이트 뒤 초기화돼서 불편"): 선(draw:코드)·검색 목록·색 기본값·거꾸로 → /draw-sync
//   (functions/_middleware.js drawSync · Cloudflare KV 'DRAW' 가 연결돼 있을 때만, 아니면 지금처럼 그 기기에만) · 열쇠마다 더 새것(t)이 이김 · 보던 종목·도구 자리·공시 켬은 기기마다
const DW_LOCAL = /^draw:(last|tb|ts|fil2)$/, DWS = { q: {}, tm: 0, off: false };
const dwPut = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* 사생활 보호 창이면 화면에만 */ } };
const dwSet = (k, v, t = Date.now()) => {
  dwPut(k, v);
  if (DW_LOCAL.test(k)) return;
  dwPut("draw:ts", { ...dwGet("draw:ts", {}), [k]: t });
  if (DWS.off) return;
  DWS.q[k] = { v, t }; clearTimeout(DWS.tm); DWS.tm = setTimeout(dwPush, 1500);
};
async function dwPush() {
  const q = DWS.q; DWS.q = {}; clearTimeout(DWS.tm);
  if (DWS.off || !Object.keys(q).length) return;
  try { const r = await (await fetch("/draw-sync", { method: "PUT", body: JSON.stringify(q), keepalive: true })).json(); if (r.off) DWS.off = true; else if (!r.ok) throw 0; }
  catch (_) { DWS.q = { ...q, ...DWS.q }; }  // 못 보냈으면 다음 저장 때 같이
}
addEventListener("pagehide", dwPush);
async function dwPull() {  // 처음 열 때: 서버 것이 더 새것이면 받아 오고, 이 기기 것이 더 새것이거나 서버에 없으면 올림
  let S;
  try { S = await (await fetch("/draw-sync", { cache: "no-store" })).json(); } catch (_) { return; }
  const lab = document.getElementById("dwSync");
  if (!S || S.off || S.err) { DWS.off = !!S?.off; return; }
  if (lab) lab.textContent = "☁ 서버에도 저장 (다른 기기·브라우저에서도 같은 선)";
  DWS.on = true;
  const ts = dwGet("draw:ts", {}), keys = new Set(Object.keys(S));
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith("draw:") && !DW_LOCAL.test(k)) keys.add(k); } } catch (_) { /* 저장소를 못 읽으면 서버 것만 */ }
  for (const k of keys) {
    const x = S[k], loc = dwGet(k, null), lt = ts[k] || 0;
    if (x && loc != null && !lt && Array.isArray(loc) && Array.isArray(x.v) && loc.length) {  // 이 기능 전에 그은 선 (시각 없음) + 서버에도 있음 → 합침
      const has = new Set(x.v.map((d) => JSON.stringify(d))); dwSet(k, [...x.v, ...loc.filter((d) => !has.has(JSON.stringify(d)))]);
    } else if (x && x.t > lt) { dwPut(k, x.v); dwPut("draw:ts", { ...dwGet("draw:ts", {}), [k]: x.t }); }
    else if (loc != null && (!x || lt > x.t)) dwSet(k, loc, lt || Date.now());
  }
  DW.def = dwGet("draw:def", null) || DW.def; DW.extra = dwGet("draw:extra", null) || DW.extra;
  if (DW.code && !DW.pend) { const dr = dwGet("draw:" + DW.code, []) || []; if (JSON.stringify(dr) !== JSON.stringify(DW.dr)) { DW.dr = dr; DW.snap = JSON.stringify(dr); DW.sel = -1; } dwPickDraw(); dwUi(); if (DW.B) dwSize(); }
  dwBakUi();
}
// 💾 선 백업 (사용자 11/28 "정말 열심히 그렸으니 다음엔 안 지워졌으면"): 차트 아래에 지금 저장된 선 개수를 늘 보여 주고, 파일로 받아 두기·불러오기
//   불러오기는 합치기만 함 (같은 선은 한 번만, 지금 있는 선은 안 지움) — 브라우저 저장분이 통째로 비워져도 파일이 있으면 되살림
const DW_META = /^draw:(extra|def|inv|cmsel)$/, DW_KEY = /^draw:[\w.^=-]{1,24}$/;
const dwKeys = () => { const ks = []; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (DW_KEY.test(k) && !DW_LOCAL.test(k)) ks.push(k); } } catch (_) { /* 저장소를 못 읽음 */ } return ks; };
function dwBakUi(msg = "") {
  const e = document.getElementById("dwBak"); if (!e) return;
  const L = dwKeys().filter((k) => !DW_META.test(k)).map((k) => (dwGet(k, []) || []).length).filter(Boolean), bs = "font:inherit;font-size:13px;padding:6px 10px;margin:2px;border-radius:8px;border:1px solid var(--border);background:var(--surface-2);color:var(--ink);cursor:pointer";
  e.innerHTML = `💾 지금 저장된 선: <b>${L.length}종목 ${L.reduce((a, b) => a + b, 0)}개</b> <span class="src">(${DWS.on ? "이 브라우저 + ☁ 서버" : "이 브라우저에만"} · 긋는 즉시 저절로 저장)</span>
    <button data-bak="1" style="${bs}">💾 백업 파일 받기</button><button data-res="1" style="${bs}">📂 백업 불러오기</button><input type="file" accept=".json,application/json" hidden>${msg ? ` <b>${esc(msg)}</b>` : ""}`;
}
function dwMerge(data) {  // 백업 파일 → 지금 저장분에 합침 · 돌려주는 값 = 새로 들어온 선 개수
  let add = 0;
  for (const [k, v] of Object.entries(data || {})) {
    if (!DW_KEY.test(k) || DW_LOCAL.test(k)) continue;
    if (DW_META.test(k)) { if (dwGet(k, null) == null) dwSet(k, v); continue; }
    if (!Array.isArray(v)) continue;
    const cur = dwGet(k, []) || [], has = new Set(cur.map((d) => JSON.stringify(d))), nw = v.filter((d) => d && d.k && !has.has(JSON.stringify(d)));
    if (nw.length) { dwSet(k, [...cur, ...nw]); add += nw.length; }
  }
  DW.def = dwGet("draw:def", null) || DW.def; DW.extra = dwGet("draw:extra", null) || DW.extra;
  if (DW.code) { DW.dr = dwGet("draw:" + DW.code, []) || []; DW.snap = JSON.stringify(DW.dr); DW.sel = -1; dwPickDraw(); dwUi(); if (DW.B) dwSize(); }
  return add;
}
function dwBakInit() {
  const e = document.getElementById("dwBak"); if (!e) return;
  e.addEventListener("click", (ev) => {
    const b = ev.target.closest("button"); if (!b) return;
    if (b.dataset.res) return e.querySelector("input").click();
    const data = Object.fromEntries(dwKeys().map((k) => [k, dwGet(k, null)])), a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify({ app: "valuation-draw", at: new Date().toISOString(), data })], { type: "application/json" }));
    a.download = `내차트-선-백업-${new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 10)}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    dwBakUi("백업 파일을 받았어요 (다운로드 폴더)");
  });
  e.addEventListener("change", async (ev) => {
    const f = ev.target.files?.[0]; if (!f) return;
    try { const j = JSON.parse(await f.text()); if (j.app !== "valuation-draw") throw 0; const nAdd = dwMerge(j.data); dwBakUi(nAdd ? `백업에서 선 ${nAdd}개를 되살렸어요` : "백업의 선이 이미 다 있어요"); }
    catch (_) { dwBakUi("이 파일은 내 차트 백업 파일이 아니에요"); }
  });
  dwBakUi();
}
// 📢 중요 공시 표시 (사용자 11/26): data/filings.json (한국 보유·관심·공동, 최근 1년 — 자사주·소각·임원/대주주 매매·공급계약 …) 을 그 날짜 봉 위에 동그라미로
// '📢 공시' 단추로 켜고 끔 (이 기기에 기억, 작은 캔들에도 같이). 국민연금의 매일 사고팖은 뺌 (타임라인과 같게). FILINGS = app.js 가 상세 화면에서 쓰는 그 자료
DW.fil = dwGet("draw:fil2", false);  // 기본은 안 보임 (사용자 11/28 "차트 기본값은 공시 안 보이게") — 열쇠 이름을 바꿔 예전에 저장된 켜짐도 꺼짐으로
async function dwFilLoad() { if (FILINGS === null) { try { FILINGS = await (await fetch("data/filings.json?t=" + encodeURIComponent(DASH.updated_at))).json(); } catch (_) { FILINGS = {}; } } }
const dwFilRows = (code) => (FILINGS?.companies?.[code] || []).filter((r) => r.d && !/국민연금/.test(r.t || "")).map((r) => ({ ...r, day: Date.parse(r.d) / 864e5 }));
function dwInfo(rs) {  // 동그라미를 누르면 나오는 공시 내용 칸 (rs 없으면 닫기)
  DW.fsel = rs ? rs[0] : null;
  const e = $("#dwInfo"); e.hidden = !rs;
  if (rs) e.innerHTML = `<button class="dwix" data-x="1" aria-label="닫기">✕</button>` + rs.map((r) => `<p><span class="src">${esc(r.d)}</span> <span class="qtag${r.lv === "bad" ? " bad" : r.lv === "good" ? "" : " muted"}">${esc(r.k)}</span><br>${esc(r.t)}${r.x ? ` — <b>${esc(r.x)}</b>` : ""}${r.why ? `<br><span class="src">${esc(r.why)}</span>` : ""}${r.u ? ` <a href="${esc(r.u)}" target="_blank" rel="noopener">공시 원문 ↗</a>` : ""}</p>`).join("");
  dwInfoPos();
}
function dwInfoPos() {  // 칸 자리: 캔들·동그라미 줄을 안 가리게 거래량 자리(동그라미 줄과 아래 단추 사이)에, 여러 건이면 칸 안에서 밀어 봄 · 그 틈이 좁은 화면만 동그라미 줄 위 (사용자 11/27)
  const e = $("#dwInfo"); if (e.hidden) return;
  const vt = DWG.ph * 0.82, room = $("#dwBtns").offsetTop - vt - 4, fits = room >= 60;
  e.style.top = fits ? vt + 2 + "px" : "auto"; e.style.bottom = fits ? "auto" : DWG.H + (DWG.bb || 0) - vt + 30 + "px"; e.style.maxHeight = fits ? room + "px" : "";
}
const dwClamp = (v, a, b) => Math.max(a, Math.min(b, v));
// 날짜 ↔ 날 번호 (1970-01-01 = 0). shortcut: 두 자리 연도 70~99 = 19xx, 2070년 넘으면 네 자리로
const dwDay = (t) => { const [y, m, d] = t.split("-").map(Number); return Date.UTC((y >= 70 ? 1900 : 2000) + y, m - 1, d) / 864e5; };
const dwYmd = (day) => { const x = new Date(day * 864e5); return [x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate(), x.getUTCDay()]; };
const dwStr = (day) => { const [y, m, d] = dwYmd(day); return `${String(y).slice(2)}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`; };
// 봉 묶기: key(날 번호) 가 같은 봉끼리 시가 = 첫 봉 · 고가 = 최고 · 저가 = 최저 · 종가 = 끝 봉 · 거래량 = 합
function dwAgg(b, key) {
  const o = { t: [], o: [], h: [], l: [], c: [], v: [] };
  b.t.forEach((t, i) => {
    const k = dwStr(key(dwDay(t))), j = o.t.length - 1;
    if (o.t[j] === k) { o.h[j] = Math.max(o.h[j], b.h[i]); o.l[j] = Math.min(o.l[j], b.l[i]); o.c[j] = b.c[i]; o.v[j] += b.v[i]; }
    else { o.t.push(k); o.o.push(b.o[i]); o.h.push(b.h[i]); o.l.push(b.l[i]); o.c.push(b.c[i]); o.v.push(b.v[i]); }
  });
  return o;
}
const dwFri = (d) => d + 5 - ((d + 4) % 7);  // 그 주 금요일 (주봉 날짜, ohlc.py 와 같음)
const dwMonEnd = (d, add = 0) => { const [y, m] = dwYmd(d); return Date.UTC(y, m + 1 + add, 0) / 864e5; };
const dwYearEnd = (d, add = 0) => Date.UTC(dwYmd(d)[0] + add, 11, 31) / 864e5;
// 그 봉 종류의 봉 + 앞으로 빈칸 날짜 (일봉 2년 · 주봉 5년 · 월봉 10년 · 연봉 20년 — 주말만 건너뜀, 공휴일은 모름)
function dwBars(src, tf) {
  const b = tf === "y" ? dwAgg(src.m, dwYearEnd) : src[tf];
  if (!b?.c?.length) return null;
  const T = b.t.map(dwDay), N = T.length;
  let d = T[N - 1];
  for (let k = { d: 520, w: 260, m: 120, y: 20 }[tf]; k > 0; k--) {
    if (tf === "d") { do d++; while ([0, 6].includes((d + 4) % 7)); } else d = tf === "w" ? d + 7 : tf === "m" ? dwMonEnd(d, 1) : dwYearEnd(d, 1);
    T.push(d);
  }
  return { ...b, T, N, tf, hi: Math.max(...b.h) };
}
const dwIdx = (day) => { const T = DW.B.T; let a = 0, z = T.length - 1; while (a < z) { const m = (a + z) >> 1; if (T[m] < day) a = m + 1; else z = m; } return a; };  // 그 날짜가 들어 있는 봉
// 형광펜은 봉 사이 자리도 씀: 봉 번호(소수) ↔ 날 번호(소수)
const dwIdxF = (day) => { const T = DW.B.T, a = dwIdx(day); return a === 0 || T[a] <= day ? a : a - 1 + (day - T[a - 1]) / (T[a] - T[a - 1]); };
const dwDayF = (f) => { const T = DW.B.T, g = dwClamp(f, 0, T.length - 1), i = Math.min(T.length - 2, Math.floor(g)); return T[i] + (g - i) * (T[i + 1] - T[i]); };
const dwX = (i) => DWG.pw - (DW.end - i) * DW.bw, dwI = (x) => DW.end - (DWG.pw - x) / DW.bw;
// 가격 ↔ 화면 높이. DW.inv = 거꾸로 보기 (트레이딩뷰 '인버트 스케일', 사용자 11/25): 싼 가격이 위, 비싼 가격이 아래
const dwY = (p) => { const f = (DW.pr[1] - p) / (DW.pr[1] - DW.pr[0]); return (DW.inv ? 1 - f : f) * DWG.ph; };
const dwP = (y) => { const f = y / DWG.ph; return DW.pr[1] - (DW.inv ? 1 - f : f) * (DW.pr[1] - DW.pr[0]); };
const dwFmt = (v) => (DW.cm ? `${v > 0.004 ? "+" : v < -0.004 ? "−" : ""}${n(Math.abs(v), Math.abs(v) >= 1000 ? 0 : 2)}%` : n(v, DW.dec));  // ⚖️ 비교 = 기간 첫날 대비 %
// 호가 단위로 맞춤 (한국 주식) · 달러·지수는 소수 둘째 자리
const dwTick = (p) => { if (DW.dec) return Math.round(p * 100) / 100; const u = p < 2000 ? 1 : p < 5000 ? 5 : p < 20000 ? 10 : p < 50000 ? 50 : p < 200000 ? 100 : p < 500000 ? 500 : 1000; return Math.round(p / u) * u; };
const dwDateLab = (day, tf) => { const [y, m, d, w] = dwYmd(day); return tf === "y" ? `${y}년` : tf === "m" ? `${y}년 ${m + 1}월` : `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")} (${"일월화수목금토"[w]})${tf === "w" ? " 주" : ""}`; };
// 화면 자리 → {i: 봉 번호(미래 칸 포함), p: 가격}. 약한 자석: 그 봉 시·고·저·종가가 12px 안이면 거기에 붙음
function dwPos(x, y, magnet = true) {
  const b = DW.B, i = dwClamp(Math.round(dwI(x)), 0, b.T.length - 1);
  let p = dwP(y), best = 12;
  if (magnet && i < b.N) for (const v of DW.cm ? DW.cm.ser.map((s) => s[i]).filter((x) => x != null) : [b.o[i], b.h[i], b.l[i], b.c[i]]) { const g = Math.abs(dwY(v) - y); if (g < best) { best = g; p = v; } }  // 비교 = 그 날 각 종목 선
  return { i, p: best < 12 ? p : dwTick(p) };
}
const dwPt = (pos) => [DW.B.T[pos.i], pos.p];
const dwPx = (pt) => [dwX(dwIdx(pt[0])), dwY(pt[1])];
// 저장할 때마다 바로 앞 모습을 쌓아 둠 → '↶ 이전' 단추 (긋기·옮기기·색·지우기·전부 지우기 모두 되돌림, 화면을 열어 둔 동안만)
const dwSave = () => { const s = JSON.stringify(DW.dr); if (s !== DW.snap) { DW.hist.push(DW.snap); if (DW.hist.length > 50) DW.hist.shift(); DW.snap = s; } dwSet("draw:" + DW.code, DW.dr); dwBakUi(); };
function dwUndo() { if (!DW.hist.length) return; DW.snap = DW.hist.pop(); DW.dr = JSON.parse(DW.snap); DW.sel = DW.pal = -1; DW.pend = null; dwSet("draw:" + DW.code, DW.dr); dwPickDraw(); }
const dwAsk = () => { if (!DW.raf) DW.raf = requestAnimationFrame(dwRender); };

function dwFit(maxK = Infinity) {  // 처음 화면: 최근 봉들 + 오른쪽 16% 는 미래 빈칸 (maxK = 작은 캔들은 봉을 덜 넣음)
  const b = DW.B, k = DW.cm ? b.N : Math.min(b.N, { d: 140, w: 150, m: 150, y: 30 }[b.tf], maxK);  // ⚖️ 비교 = 고른 기간 전체
  DW.bw = dwClamp((DWG.pw * (DW.cm ? 0.95 : 0.82)) / k, DW.cm ? 0.1 : 1.5, 40);
  DW.end = b.N - 1 + (DWG.pw * (DW.cm ? 0.03 : 0.16)) / DW.bw;
  DW.fix = null;
}
function dwZoom(f, x) { const i = dwI(x); DW.bw = dwClamp(DW.bw * f, DW.cm ? 0.1 : 1.2, 80); DW.end = i + (DWG.pw - x) / DW.bw; dwLim(); }
function dwLim() { DW.end = dwClamp(DW.end, 3, DW.B.T.length + 1); }
function dwSize() {
  const cv = $("#dwCv"), bt = $("#dwBtns").offsetHeight;
  if (!DW.B) return;
  DWG.bb = bt ? bt + 8 : 0; cv.style.height = `calc(100% - ${DWG.bb}px)`;  // 아래 단추 줄(일·주·월·연·거꾸로·처음 화면)은 캔버스 밑 — 거래량·날짜를 안 가림 (사용자 12/3)
  const r = cv.getBoundingClientRect();
  if (!r.width) return;
  const dpr = window.devicePixelRatio || 1, first = !DWG.W;
  DWG.W = r.width; DWG.H = r.height;
  cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
  const c = cv.getContext("2d"); c.font = "12px system-ui, sans-serif";
  DWG.ax = Math.ceil(c.measureText(dwFmt(DW.B.hi * 1.3)).width) + 16;
  DWG.pw = DWG.W - DWG.ax; DWG.ph = DWG.H - DWG.bx;
  if (first || DW.refit) { dwFit(); DW.refit = false; }  // 폭만 바뀌면 오른쪽 끝 봉은 그대로
  dwToolPos(); dwInfoPos();  // 화면 크기가 바뀌면 (전체 화면·돌리기) 공시 칸도 다시 자리 잡기
  dwAsk();
}

function dwRender(mini) {  // mini = 종목 카드의 작은 캔들 캔버스 (dwmDraw) · 큰 차트는 인자 없이 (rAF 가 주는 숫자는 무시)
  if (!mini?.getContext) { mini = null; DW.raf = 0; }
  const b = DW.B, cv = mini || $("#dwCv");
  if (!b || !DWG.W || (!mini && dwHidden())) return;
  const c = cv.getContext("2d"), { W, H, pw, ph } = DWG, dpr = window.devicePixelRatio || 1;
  const K = { bg: css("--surface"), ink: css("--ink"), ink2: css("--ink-2"), grid: css("--grid"), up: css("--bad"), dn: css("--s1"), good: css("--good"), mut: css("--muted") };
  const col = (v) => (v === "ink" ? K.ink : v);
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.fillStyle = K.bg; c.fillRect(0, 0, W, H);
  c.font = "12px system-ui, sans-serif"; c.textBaseline = "middle";
  // 가격 눈금: 보이는 봉의 고가~저가 (아래 28% 는 거래량 자리) · 눈금을 손으로 늘였으면 그대로 (fix)
  const i0 = Math.max(0, Math.ceil(dwI(0))), i1 = Math.min(b.N - 1, Math.floor(dwI(pw)));
  let lo = Infinity, hi = -Infinity, vmax = 1;
  if (DW.cm) { lo = hi = 0; for (const v of DW.cm.ser) for (let i = i0; i <= i1; i++) if (v[i] != null) { lo = Math.min(lo, v[i]); hi = Math.max(hi, v[i]); } if (!(hi > lo)) hi = lo + 1; }  // 비교: 보이는 구간 모든 선 + 0% 줄
  else for (let i = i0; i <= i1; i++) { lo = Math.min(lo, b.l[i]); hi = Math.max(hi, b.h[i]); vmax = Math.max(vmax, b.v[i]); }
  if (!(hi > lo)) { const p = b.c[b.N - 1]; lo = p * 0.95; hi = p * 1.05; }
  DW.pr = DW.fix || (DW.cm ? [lo - (hi - lo) * 0.06, hi + (hi - lo) * (0.1 + 0.05 * Math.ceil(DW.cm.ser.length / 3))] : [lo - (hi - lo) * (DW.inv ? 0.08 : 0.28), hi + (hi - lo) * (DW.inv ? 0.28 : 0.08)]);  // 거꾸로면 거래량 자리(화면 아래)가 비싼 쪽 · 비교는 거래량 없음
  const line = (x1, y1, x2, y2) => { c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke(); };
  const tag = (y, t, bg) => { c.fillStyle = bg; c.fillRect(pw, y - 10, W - pw, 20); c.fillStyle = "#fff"; c.textAlign = "left"; c.fillText(t, pw + 6, y + 0.5); };
  // 눈금 선 (점선) + 숫자
  const nice = (x) => { const e = 10 ** Math.floor(Math.log10(x)), f = x / e; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * e; };
  const st = nice((DW.pr[1] - DW.pr[0]) / Math.max(2, ph / 46));
  c.strokeStyle = K.grid; c.lineWidth = 1; c.setLineDash([1, 3]); c.fillStyle = K.ink2; c.textAlign = "left";
  for (let p = DW.cm ? Math.ceil(DW.pr[0] / st) * st : Math.max(st, Math.ceil(DW.pr[0] / st) * st); p <= DW.pr[1]; p += st) { const y = Math.round(dwY(p)) + 0.5; line(0, y, pw, y); c.fillText(dwFmt(p), pw + 6, y); }
  const ym = (i) => { const [y, m] = dwYmd(b.T[i]); return b.tf === "y" ? y * 12 : y * 12 + m; };
  const ppm = DW.bw * { d: 21, w: 4.35, m: 1, y: 1 / 12 }[b.tf], ms = [1, 2, 3, 6, 12, 24, 60, 120, 240].find((k) => ppm * k >= 64) || 240;
  c.textAlign = "center";
  for (let i = Math.max(1, Math.floor(dwI(0))); i <= Math.min(b.T.length - 1, Math.ceil(dwI(pw))); i++) {
    const k = ym(i); if (k === ym(i - 1) || k % ms) continue;
    const x = Math.round(dwX(i)) + 0.5, yr = k % 12 === 0;
    c.strokeStyle = K.grid; line(x, 0, x, ph);
    c.font = `${yr ? "700 " : ""}12px system-ui, sans-serif`; c.fillStyle = yr ? K.ink : K.ink2; c.fillText(yr ? k / 12 : `${(k % 12) + 1}월`, x, ph + DWG.bx / 2);
  }
  c.font = "12px system-ui, sans-serif"; c.setLineDash([]);
  c.save(); c.beginPath(); c.rect(0, 0, pw, ph); c.clip();
  // 캔들 + 거래량 (한국식: 오르면 빨강 · 내리면 파랑 — 사이트 다른 차트와 같게)
  const bwid = Math.max(1, DW.bw * 0.7), vh = ph * 0.18;
  if (DW.cm) {  // ⚖️ 비교: 0% 기준선 + 종목마다 선 (첫 종목은 조금 굵게 — 네이버 종목 비교처럼)
    const y0 = Math.round(dwY(0)) + 0.5; c.strokeStyle = K.mut; c.lineWidth = 1; line(0, y0, pw, y0);
    DW.cm.ser.forEach((v, k) => {
      c.strokeStyle = CM_COL[k]; c.lineWidth = k ? 1.4 : 2.2; c.lineJoin = "round"; c.beginPath();
      let on = false;
      for (let i = Math.max(0, i0 - 1); i <= Math.min(b.N - 1, i1 + 1); i++) { if (v[i] == null) { on = false; continue; } const x = dwX(i), y = dwY(v[i]); if (on) c.lineTo(x, y); else c.moveTo(x, y); on = true; }
      c.stroke();
    });
  }
  for (let i = DW.cm ? i1 + 1 : i0; i <= i1; i++) {
    const x = dwX(i), up = b.c[i] >= b.o[i];
    c.fillStyle = c.strokeStyle = up ? K.up : K.dn;
    c.globalAlpha = 0.3; c.fillRect(x - bwid / 2, ph - (b.v[i] / vmax) * vh, bwid, (b.v[i] / vmax) * vh); c.globalAlpha = 1;
    c.lineWidth = 1; line(Math.round(x) + 0.5, dwY(b.h[i]), Math.round(x) + 0.5, dwY(b.l[i]));
    if (bwid >= 2) { const y1 = dwY(b.o[i]), y2 = dwY(b.c[i]); c.fillRect(x - bwid / 2, Math.min(y1, y2), bwid, Math.max(1, Math.abs(y2 - y1))); }
  }
  // 보이는 구간 최고가·최저가 숫자 (스탁이지처럼, 사용자 11/25)
  if (i1 > i0 && !DW.cm) {
    const mark = (i, v, t = dwFmt(v)) => { const x = dwX(i), y = dwY(v), left = x + 10 + c.measureText(t).width > pw; c.strokeStyle = c.fillStyle = K.ink2; c.lineWidth = 1; line(x, y, x + (left ? -8 : 8), y); c.textAlign = left ? "right" : "left"; c.fillText(t, x + (left ? -10 : 10), y); };
    let hI = 0, lI = i0;
    for (let i = 0; i < b.N; i++) if (b.h[i] > b.h[hI]) hI = i;  // 최고가 = 받은 자료 전체에서 가장 높은 봉, 화면에 보일 때만 (확대한 구간 최고가는 안 적음 · 사용자 11/27)
    for (let i = i0; i <= i1; i++) if (b.l[i] < b.l[lI]) lI = i;
    const dd = (b.c[b.N - 1] / b.h[hI] - 1) * 100;  // 지금 주가가 최고가보다 몇 % 아래인지
    if (hI >= i0 && hI <= i1) mark(hI, b.h[hI], dwFmt(b.h[hI]) + (dd <= -0.05 ? ` (${dd.toFixed(Math.abs(dd) < 10 ? 1 : 0)}%)` : ""));
    mark(lI, b.l[lI]);
  }
  // 지금 주가: 점선 (그 봉 종류의 앞 봉 종가보다 오르면 빨강)
  const last = b.c[b.N - 1], prev = b.c[b.N - 2] ?? b.o[b.N - 1], nowCol = last >= prev ? K.up : K.dn, yl = DW.cm ? -1 : Math.round(dwY(last)) + 0.5;  // 비교는 지금 주가 점선 대신 오른쪽 꼬리표
  if (!DW.cm) { c.strokeStyle = nowCol; c.setLineDash([2, 3]); line(0, yl, pw, yl); c.setLineDash([]); }
  // 내가 그은 선
  const tags = [];
  const dot = (x, y, cl) => { c.beginPath(); c.arc(x, y, 5, 0, 7); c.fillStyle = K.bg; c.fill(); c.strokeStyle = cl; c.lineWidth = 2; c.stroke(); };
  const shape = (d, sel) => {
    const cl = col(d.c);
    c.strokeStyle = cl; c.lineWidth = d.w || 1;
    if (d.k === "p") {  // 형광펜: 굵고 비치는 손 그림 (고르면 가운데 점선) — 스탁이지 기본값 그대로 (사용자 11/25): 굵기 5 × 4 = 20px · 투명도 0.2 · 둥근 끝 · 부드러운 곡선
      const P = d.pts.map((q) => [dwX(dwIdxF(q[0])), dwY(q[1])]);
      c.beginPath(); c.moveTo(P[0][0], P[0][1]);
      for (let j = 1; j < P.length - 1; j++) c.quadraticCurveTo(P[j][0], P[j][1], (P[j][0] + P[j + 1][0]) / 2, (P[j][1] + P[j + 1][1]) / 2);
      c.lineTo(P.at(-1)[0], P.at(-1)[1]);
      c.globalAlpha = 0.2; c.lineWidth = 5 * (d.w || 4); c.lineCap = c.lineJoin = "round"; c.stroke(); c.globalAlpha = 1; c.lineCap = "butt";
      if (sel) { c.lineWidth = 1.5; c.setLineDash([4, 3]); c.stroke(); c.setLineDash([]); }
      return;
    }
    const [xa, ya] = dwPx(d.a), [xb, yb] = d.b ? dwPx(d.b) : [xa, ya];
    if (d.k === "h") { line(0, Math.round(ya) + 0.5, pw, Math.round(ya) + 0.5); tags.push([ya, dwFmt(d.a[1]), cl]); if (sel) dot(pw - 46, ya, cl); return; }
    if (d.k === "t") { line(xa, ya, xb, yb); if (sel) { dot(xa, ya, cl); dot(xb, yb, cl); } return; }
    if (d.k === "f") {  // 반값(50%) — 사용자 11/28 "오른 구간의 딱 반 (피보나치 50%)": 구간의 두 끝 가격에 가는 줄 + 딱 절반 가격에 굵은 점선, 오른쪽 끝까지
      const x0 = Math.min(xa, xb), mid = (d.a[1] + d.b[1]) / 2, ym = dwY(mid);
      c.globalAlpha = 0.06; c.fillStyle = cl; c.fillRect(x0, Math.min(ya, yb), pw - x0, Math.abs(yb - ya)); c.globalAlpha = 1;
      c.lineWidth = 1; line(x0, ya, pw, ya); line(x0, yb, pw, yb);
      c.lineWidth = Math.max(2, d.w || 1); c.setLineDash([6, 4]); line(x0, ym, pw, ym); c.setLineDash([]);
      c.fillStyle = cl; c.textAlign = "left"; c.font = "bold 13px system-ui, sans-serif"; c.fillText(`50% 반값 ${dwFmt(mid)}`, x0 + 6, ym - 9);
      c.font = "12px system-ui, sans-serif"; c.fillText(`시작 ${dwFmt(d.a[1])}`, x0 + 6, ya + (ya > yb ? -8 : 12)); c.fillText(`끝 ${dwFmt(d.b[1])}`, x0 + 6, yb + (yb > ya ? -8 : 12));
      tags.push([ym, dwFmt(mid), cl]);
      if (sel) { dot(xa, ya, cl); dot(xb, yb, cl); }
      return;
    }
    // 가격 범위: 두 가격에 짧은 가로줄 + 가운데 화살표 + '차이 (몇 %)' 꼬리표
    const xm = (xa + xb) / 2, dir = yb < ya ? -1 : 1, dp = d.b[1] - d.a[1];
    c.globalAlpha = 0.08; c.fillStyle = cl; c.fillRect(Math.min(xa, xb), Math.min(ya, yb), Math.abs(xb - xa), Math.abs(yb - ya)); c.globalAlpha = 1;
    line(Math.min(xa, xb) - 8, ya, Math.max(xa, xb) + 8, ya); line(Math.min(xa, xb) - 8, yb, Math.max(xa, xb) + 8, yb); line(xm, ya, xm, yb);
    if (Math.abs(yb - ya) > 8) { c.beginPath(); c.moveTo(xm - 6, yb - dir * 8); c.lineTo(xm, yb); c.lineTo(xm + 6, yb - dir * 8); c.stroke(); }
    const rr = DW.cm ? ((1 + d.b[1] / 100) / (1 + d.a[1] / 100) - 1) * 100 : 0;  // 비교: 두 점이 같은 종목 선이면 그 사이 실제 오른(내린) %
    const t = DW.cm ? `${rr > 0 ? "+" : rr < 0 ? "−" : ""}${n(Math.abs(rr), 2)}% (${dwFmt(d.a[1])} → ${dwFmt(d.b[1])})`
      : `${dp > 0 ? "+" : dp < 0 ? "−" : ""}${dwFmt(Math.abs(dp))} (${dp > 0 ? "+" : dp < 0 ? "−" : ""}${n(Math.abs(dp / d.a[1]) * 100, 2)}%)`;
    c.font = "13px system-ui, sans-serif"; const tw = c.measureText(t).width + 16, tx = dwClamp(xm - tw / 2, 2, pw - tw - 2), ty = dwClamp(yb + dir * 20, 14, ph - 14);
    c.fillStyle = K.bg; c.strokeStyle = K.grid; c.lineWidth = 1; c.beginPath(); c.roundRect(tx, ty - 12, tw, 24, 6); c.fill(); c.stroke();
    c.fillStyle = K.ink; c.textAlign = "center"; c.fillText(t, tx + tw / 2, ty + 0.5); c.font = "12px system-ui, sans-serif";
    if (sel) { dot(xa, ya, cl); dot(xb, yb, cl); }
  };
  DW.dr.forEach((d, k) => shape(d, k === DW.sel));
  if (DW.ink) shape({ k: "p", pts: DW.ink, ...dwDef("p") });
  if (DW.pend) { const a = dwPt(DW.pend.a); if (DW.pend.b) shape({ k: DW.tool, a, b: dwPt(DW.pend.b), ...dwDef(DW.tool) }, true); else dot(...dwPx(a), "#2962ff"); }
  // 📢 공시 동그라미: 거래량 바로 위 한 줄에 (봉 위에 두면 차트를 가림 · 사용자 11/27) — 초록 = 좋은 쪽 · 빨강 = 조심 · 회색 = 보통, 가까운 봉끼리는 하나로 묶어 개수만
  const fm = [];
  if (DW.fil && DW.fl.length) {
    const R = mini ? 8 : 10, per = Math.ceil((R * 2 + 2) / DW.bw), by = new Map();
    for (const r of DW.fl) { if (r.day < b.T[0] - 31) continue; const i = Math.min(b.N - 1, dwIdx(r.day)), k = Math.floor(i / per); if (i >= i0 && i <= i1) (by.get(k) || by.set(k, { i, rs: [] }).get(k)).rs.push(r); }  // DW.fl 은 최신이 먼저 → 묶음 자리 = 가장 최근 공시의 봉
    c.textAlign = "center"; c.font = `${R + 1}px system-ui, sans-serif`;
    for (const { i, rs } of by.values()) {
      const x = dwX(i), y = ph - vh - R - 3, cl = rs.some((r) => r.lv === "bad") ? K.up : rs.some((r) => r.lv === "good") ? K.good : K.mut;
      c.beginPath(); c.arc(x, y, R, 0, 7); c.fillStyle = K.bg; c.fill(); c.strokeStyle = cl; c.lineWidth = !mini && DW.fsel === rs[0] ? 3 : 1.5; c.stroke();
      c.fillStyle = cl; c.fillText(rs.length > 1 ? rs.length : [...rs[0].k][0], x, y + 1);
      fm.push({ x, y, rs });
    }
    c.font = "12px system-ui, sans-serif";
  }
  if (!mini) DW.fm = fm;
  c.restore();
  tags.forEach(([y, t, cl]) => { if (y > 8 && y < ph - 8) tag(y, t, cl); });
  if (yl > 0 && yl < ph) tag(yl, dwFmt(last), nowCol);
  if (DW.cm) {  // 종목마다 마지막 % 꼬리표 (겹치면 20px 씩 밀어 내림)
    const lt = DW.cm.ser.map((v, k) => { let i = b.N - 1; while (i >= 0 && v[i] == null) i--; return i < 0 ? null : [dwY(v[i]), dwFmt(v[i]), CM_COL[k]]; }).filter(Boolean).sort((a, z) => a[0] - z[0]);
    for (let j = 1; j < lt.length; j++) lt[j][0] = Math.max(lt[j][0], lt[j - 1][0] + 20);
    lt.forEach(([y, t, cl]) => { if (y > 8 && y < ph - 8) tag(y, t, cl); });
  }
  // 십자선: 점선 + 아래 날짜 꼬리표 + 오른쪽 가격 꼬리표 (미래 칸도 날짜가 나옴)
  const X = DW.cross;
  if (X) {
    const x = Math.round(dwX(X.i)) + 0.5, y = Math.round(dwY(X.p)) + 0.5;
    c.strokeStyle = K.mut; c.lineWidth = 1; c.setLineDash([4, 4]);
    if (x > 0 && x < pw) line(x, 0, x, ph);
    if (y > 0 && y < ph) line(0, y, pw, y);
    c.setLineDash([]);
    if (y > 0 && y < ph) tag(y, dwFmt(X.p), K.ink2);
    if (x > 0 && x < pw) { const t = dwDateLab(b.T[X.i], b.tf), tw = c.measureText(t).width + 14, tx = dwClamp(x - tw / 2, 0, W - tw);
      c.fillStyle = K.ink2; c.fillRect(tx, ph + 1, tw, DWG.bx - 2); c.fillStyle = "#fff"; c.textAlign = "center"; c.fillText(t, tx + tw / 2, ph + DWG.bx / 2); }
  }
  if (mini) return;
  dwEditPos();
  // 왼쪽 위 글: 이름 · 봉 종류 / 지금 주가·등락 / 십자선이 봉 위면 그 봉 시·고·저·종·거래량
  const ch = last - prev, i = X && X.i < b.N ? X.i : -1;
  if (DW.cm) {  // 비교: 종목마다 색 점 · 이름 · % (십자선 날짜, 없으면 마지막 날) · 그날 종가
    const j = i >= 0 ? i : b.N - 1, C = DW.cm;
    const hd = `<b>⚖️ 기간 첫날 대비</b> <span class="src">${dwDateLab(b.T[j], b.tf)}${i >= 0 ? "" : " · 마지막"}</span><br>` + C.ser.map((v, k) => `<span class="cmh"><i class="cmdot" style="background:${CM_COL[k]}"></i>${esc(C.nm[k])} <b>${v[j] == null ? "-" : dwFmt(v[j])}</b>${C.px[k][j] == null ? "" : ` <span class="src">${n(C.px[k][j], C.dec[k])}</span>`}</span>`).join("");
    if (hd !== DW.head) $("#dwHead").innerHTML = DW.head = hd;
    return;
  }
  const head = `<span class="dwh1"><b>${esc(DW.name)}</b> · 1${{ d: "일", w: "주", m: "달", y: "년" }[b.tf]}${DW.inv ? ' · <b style="color:var(--s1)">⇅ 거꾸로 보는 중</b>' : ""}</span><br><span style="color:${nowCol}">${dwFmt(last)} ${ch >= 0 ? "+" : "−"}${dwFmt(Math.abs(ch))} (${ch >= 0 ? "+" : "−"}${n(Math.abs(ch / prev) * 100, 2)}%)</span>`
    + (i >= 0 ? `<br><span class="src">${dwDateLab(b.T[i], b.tf)} · 시 ${dwFmt(b.o[i])} · 고 ${dwFmt(b.h[i])} · 저 ${dwFmt(b.l[i])} · 종 ${dwFmt(b.c[i])} · 거래량 ${n(b.v[i])}</span>` : "");
  if (head !== DW.head) { $("#dwHead").innerHTML = DW.head = head; dwFqPos(); }
}
// 전체 화면 🔎 = 종목 이름 줄 바로 오른쪽 (이름 길이마다 다름)
function dwFqPos() { const h = $("#dwHead .dwh1") || $("#dwHead b"); $("#dwFq").style.left = 10 + (h ? h.offsetWidth : 80) + 12 + "px"; }

// 누른 자리에 있는 내 선 (위에 그린 것부터) · 선택된 선의 손잡이: "a"·"b" = 끝점, "m" = 몸통
const dwSegD = (x, y, x1, y1, x2, y2) => { const dx = x2 - x1, dy = y2 - y1, t = dwClamp(((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy || 1), 0, 1); return Math.hypot(x - x1 - t * dx, y - y1 - t * dy); };
function dwHit(d, x, y) {
  if (d.k === "p") { const P = d.pts.map((q) => [dwX(dwIdxF(q[0])), dwY(q[1])]); return P.some((q, j) => j && dwSegD(x, y, ...P[j - 1], ...q) <= 14) ? "m" : null; }
  const [xa, ya] = dwPx(d.a), [xb, yb] = d.b ? dwPx(d.b) : [xa, ya];
  if (d.k === "h") return Math.abs(y - ya) <= 12 ? "m" : null;
  if (Math.hypot(x - xa, y - ya) <= 16) return "a";
  if (Math.hypot(x - xb, y - yb) <= 16) return "b";
  if (d.k === "t") return dwSegD(x, y, xa, ya, xb, yb) <= 12 ? "m" : null;
  if (d.k === "f") return x >= Math.min(xa, xb) - 12 && [ya, yb, dwY((d.a[1] + d.b[1]) / 2)].some((v) => Math.abs(y - v) <= 12) ? "m" : null;  // 세 줄 가까이
  return x >= Math.min(xa, xb) - 12 && x <= Math.max(xa, xb) + 12 && y >= Math.min(ya, yb) - 12 && y <= Math.max(ya, yb) + 12 ? "m" : null;
}
const dwFind = (x, y) => { for (let k = DW.dr.length - 1; k >= 0; k--) if (dwHit(DW.dr[k], x, y)) return k; return -1; };
function dwAdd(d) { DW.dr.push(d); DW.sel = -1; DW.tool = ""; DW.pend = null; dwSave(); dwUi(); dwPickDraw(); }  // 긋고 나면 색 막대는 안 뜸 — 선을 눌러야 나옴 (사용자 11/25)
const DW_FS = ['<path d="M4 10V4h6M18 4h6v6M24 18v6h-6M10 24H4v-6"/>', '<path d="M10 4v6H4M24 10h-6V4M18 24v-6h6M4 18h6v6"/>'];  // 전체 화면 켜기 · 끄기
// 전체 화면: 차트 칸을 화면 안에 꽉 채우기만 함. 브라우저의 진짜 전체 화면(주소 줄 숨김)은 "종료하려면 드래그…" 안내가 떠서 뺌 (사용자 11/25)
function dwBackTo(b) {  // 보던 자리로 — 상세는 다시 그리는 데 1~2초(폰은 더) 걸리고, 폰 브라우저가 늦게 맨 위로 되돌리기도 해서 (사용자 12/9)
  //   최대 6초 동안 0.1초마다 맞추고, 자리가 0.4초 그대로면 끝 · 손으로 스크롤하면 바로 멈춤 (싸우지 않게)
  let k = 0, ok = 0;
  const ac = new AbortController(), end = () => ac.abort();
  for (const t of ["touchstart", "wheel", "keydown"]) addEventListener(t, end, { signal: ac.signal, passive: true });
  const go = () => {
    if (ac.signal.aborted) return;
    const sh = document.getElementById("sheet"), inSheet = b.s != null && sh?.classList.contains("open");
    const el = inSheet ? sh : document.documentElement, want = inSheet ? b.s : b.y, cur = inSheet ? sh.scrollTop : scrollY;
    const to = () => (inSheet ? (sh.scrollTop = want) : scrollTo(0, want));
    if (el.scrollHeight - el.clientHeight >= want - 2) { if (Math.abs(cur - want) > 4) { ok = 0; to(); } else if (++ok >= 4) return end(); }
    if (++k < 60) setTimeout(go, 100); else { to(); end(); }
  };
  setTimeout(go, 60);
}
function dwFull(on) {
  $("#dwBox").classList.toggle("full", on);
  if (on) history.pushState({ dwFull: 1 }, "");  // 폰 뒤로 가기 = 전체 화면 끄기 (popstate)
  else if (history.state?.dwFull) history.go(DW.back != null && /\/full$/.test(location.hash) ? -2 : -1);  // 사용자 12/5 "전체 화면 끄면 바로 전 화면으로": 카드 ⤢ 로 왔으면 두 칸 뒤 (= 그 카드·상세 화면), 아니면 한 칸
  else if (/\/full$/.test(location.hash)) {  // 종목 카드의 ⤢ 로 들어온 전체 화면: 끄면 그 카드로 돌아감 (주소로 바로 열었으면 내 차트 탭에 남음)
    if (DW.back != null) history.back(); else history.replaceState(null, "", location.hash.replace(/\/full$/, ""));
  }
  dwUi();
}
// ── 종목 카드의 작은 캔들 (보기만 — 사용자 11/25: 스탁이지 요약 차트처럼, 내가 그은 선도 보이게 · ⤢ = 내 차트 전체 화면). 캔들 = data/ohlc 파일 (카드마다 네이버를 부르지 않게)
// 큰 차트의 그리기 코드를 그대로 쓰려고 DW·DWG 를 잠깐 바꿔 끼웠다가 되돌림 (바꿔 낀 동안은 기다리는 코드가 없어 큰 차트와 안 섞임)
async function dwmDraw(el) {
  const code = el.dataset.code, cv = el.querySelector("canvas");
  let s = null;
  try { s = OHLC[code] = OHLC[code] || await (await fetch(`data/ohlc/${code}.json?v=${encodeURIComponent(DASH.updated_at)}`)).json(); } catch (_) { /* 아래에서 예전 그림을 엶 */ }
  await dwFilLoad();
  const B = s && (dwBars(s, el.dataset.tf) || dwBars(s, "d")), r = cv.getBoundingClientRect();
  if (!B) { el.hidden = true; if (el.nextElementSibling?.tagName === "DETAILS") el.nextElementSibling.open = true; return; }  // 캔들 자료가 없는 종목은 예전 선 그림으로
  if (!r.width) return;
  const keep = { ...DW }, keepG = { ...DWG }, dpr = window.devicePixelRatio || 1;
  try {
    Object.assign(DW, { code, B, dec: pxCur(DASH.stocks.find((x) => x.code === code) || {}) === "USD" ? 2 : 0, dr: dwGet("draw:" + code, []) || [], fl: dwFilRows(code), inv: false, sel: -1, pend: null, cross: null, ink: null, cm: null });  // 카드는 늘 바로 선 그림 (⚖️ 비교 모양 끔)
    cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
    const c = cv.getContext("2d"); c.font = "12px system-ui, sans-serif";
    DWG.W = r.width; DWG.H = r.height; DWG.ax = Math.ceil(c.measureText(dwFmt(B.hi * 1.3)).width) + 16; DWG.pw = DWG.W - DWG.ax; DWG.ph = DWG.H - DWG.bx;
    dwFit(Math.max(30, Math.floor((DWG.pw * 0.82) / 5)));
    dwRender(cv);
  } finally { Object.assign(DW, keep); Object.assign(DWG, keepG); }
}
document.addEventListener("click", (e) => {
  const b = e.target.closest(".dwm [data-m], .dwm canvas"), el = b?.closest(".dwm"); if (!el) return;
  const m = b.dataset.m;
  if (!m || m === "fs") { const sh = document.getElementById("sheet"); DW.back = { y: scrollY, s: sh?.classList.contains("open") ? sh.scrollTop : null }; location.hash = "#draw/" + el.dataset.code + "/full"; return; }  // ⤢·그림 = 내 차트 전체 화면 (돌아올 때 보던 자리로 — 탭 화면이면 창, 종목 상세면 상세 칸의 스크롤)
  el.dataset.tf = m; el.querySelectorAll("[data-m]").forEach((x) => x.classList.toggle("on", x === b)); dwmDraw(el);
});
// 화면에 보이는 카드만 그림 (종목이 수십 개) · 다시 보일 때마다 다시 그려서 새로 그은 선도 반영 · 폭이 바뀌면 다시
const dwmRO = new ResizeObserver((es) => es.forEach((e) => { if (e.target.dataset.vis) dwmDraw(e.target); }));
const dwmIO = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.dataset.vis = 1; dwmDraw(e.target); } else delete e.target.dataset.vis; }), { rootMargin: "300px" });
new MutationObserver(() => document.querySelectorAll(".dwm:not([data-io])").forEach((el) => { el.dataset.io = 1; dwmIO.observe(el); dwmRO.observe(el); })).observe(document.documentElement, { childList: true, subtree: true });

// 도구 막대 (즐겨찾기 3개, 점 6개를 잡고 옮김) · 선을 고르면 색·굵기·지우기 막대
function dwUi() {
  $("#dwTools").innerHTML = `<span class="dwgrip" title="잡고 옮기기">⋮⋮</span>` + DW_TOOL.map(([k, t]) => `<button data-tool="${k}" class="${DW.tool === k ? "on" : ""}" title="${t}" aria-label="${t}"><svg viewBox="0 0 28 28" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.6">${DW_ICON[k]}</svg></button>`).join("");
  const d = DW.dr[DW.sel], e = $("#dwEdit");
  e.hidden = !d;
  // 선을 고르면 작은 단추 셋(🎨·📋·🗑)만, 그 선 바로 옆에 (dwEditPos) — 색·굵기 막대는 🎨 를 눌러야 펼쳐짐 (사용자 11/25: 막대가 차트를 가림)
  if (d && DW.pal !== DW.sel) e.innerHTML = `<button data-pal="1" title="색·굵기 바꾸기" aria-label="색·굵기 바꾸기">🎨</button><button data-cp="1" title="이 선 복사 — 옆에 똑같은 선이 생겨요, 끌어서 옮기세요" aria-label="이 선 복사">📋</button><button data-del="1" title="이 선 지우기" aria-label="이 선 지우기">🗑</button><button data-all="1" class="dwall" title="그은 선 전부 지우기 (↶ 이전으로 되돌릴 수 있어요)" aria-label="그은 선 전부 지우기">🗑 전부</button>`;
  else if (d) e.innerHTML = DW_COL.map((v) => `<button data-c="${v}" class="dwsw${d.c === v ? " on" : ""}" style="background:${v === "ink" ? "var(--ink)" : v}" aria-label="색"></button>`).join("")
    + [1, 2, 3, 4].map((w) => `<button data-w="${w}" class="${(d.w || 1) === w ? "on" : ""}" aria-label="굵기 ${w}"><i style="border-top-width:${w}px"></i>${w}px</button>`).join("") + `<button data-del="1" title="이 선 지우기">🗑</button><button data-x="1" title="이 막대 닫기" aria-label="닫기">✕</button>`;
  const full = $("#dwBox").classList.contains("full");
  $("#dwFs").innerHTML = `<svg viewBox="0 0 28 28" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8">${DW_FS[+full]}</svg>`;
  $("#dwFs").title = full ? "전체 화면 끄기" : "전체 화면";
  $("#dwBtns").innerHTML = `${full || !DW.cm ? DW_TF.map(([k, l]) => `<button data-tf="${k}" class="${k === DW.tf ? "on" : ""}">${l}</button>`).join("") : ""}${full && DW.cm ? CM_PER.map(([k, l]) => `<button data-per="${k}" class="${k === CM.per ? "on" : ""}">${l}</button>`).join("") : ""}<button data-zm="0.7" title="축소 — 더 긴 기간" aria-label="축소">🔍−</button><button data-zm="1.4" title="확대 — 봉을 크게" aria-label="확대">🔍+</button>${DW.cm ? "" : `<button data-inv="1" class="${DW.inv ? "on" : ""}" title="가격 눈금 뒤집기: 싼 가격이 위로">⇅ 거꾸로</button>`}${DW.fl.length ? `<button data-fil="1" class="${DW.fil ? "on" : ""}" title="중요 공시 표시 켜기·끄기">📢 공시</button>` : ""}${DW.hist.length ? `<button data-undo="1" title="방금 한 것 되돌리기">↶ 이전</button>` : ""}${DW.fix ? `<button data-auto="1">↕ 눈금 자동</button>` : ""}<button data-fit="1">↺ 처음 화면</button>${DW.dr.some((d) => d.k === "p") ? `<button data-pen="1" title="형광펜으로 칠한 것만 지우기 (선은 그대로 · ↶ 이전으로 되돌릴 수 있어요)">🧽 형광펜 지우기</button>` : ""}${DW.dr.length ? `<button data-all="1">${DW.arm ? "한 번 더 누르면 전부 지움" : "🗑 선 전부"}</button>` : ""}`;
  const bt = $("#dwBtns").offsetHeight; if ((bt ? bt + 8 : 0) !== DWG.bb) dwSize();  // 단추 수가 바뀌어 줄 수가 달라지면 캔버스 높이도 다시
  dwEditPos();
  dwAsk();
}
// 작은 단추(🎨·📋·🗑)는 고른 선의 오른쪽 끝 바로 옆 (사용자 12/2) · 차트를 움직이면 따라감 (dwRender) · 색 막대를 펼치면 원래 자리(아래 왼쪽)
function dwEditPos() {
  const e = $("#dwEdit"), d = DW.dr[DW.sel];
  if (!d || DW.pal === DW.sel || !DW.B || !DWG.pw) { e.style.left = e.style.top = e.style.bottom = ""; return; }
  const P = (d.k === "p" ? d.pts.map((q) => [dwX(dwIdxF(q[0])), dwY(q[1])]) : d.k === "h" ? [[DW.selX ?? DWG.pw / 2, dwY(d.a[1])]] : [dwPx(d.a), dwPx(d.b)]).sort((a, b) => a[0] - b[0]);
  const [x, y] = P.at(-1), up = y <= P[0][1], w = e.offsetWidth, h = e.offsetHeight, side = x + 18 + w <= DWG.pw - 4;
  // 오른쪽에 자리가 없으면 끝점 위(오르는 선)·아래(내리는 선) — 끝점 손잡이를 가리면 끝을 못 잡음
  let top = side ? y - h / 2 : up ? y - h - 18 : y + 18;
  if (!side && (top < 4 || top + h > DWG.ph - 4)) top = up ? y + 18 : y - h - 18;
  e.style.bottom = "auto";
  e.style.left = dwClamp(side ? x + 18 : x - w / 2, 4, Math.max(4, DWG.pw - w - 4)) + "px";
  e.style.top = dwClamp(top, 4, Math.max(4, DWG.ph - h - 4)) + "px";
}
function dwToolPos() {  // 저장해 둔 자리 (차트 밖으로 못 나가게)
  const t = $("#dwTools"), p = dwGet("draw:tb", null) || { x: 10, y: 66 };
  t.style.left = dwClamp(p.x, 0, Math.max(0, DWG.pw - 150)) + "px"; t.style.top = dwClamp(p.y, 0, Math.max(0, DWG.ph - 50)) + "px";
  $("#dwFs").style.right = DWG.ax + 6 + "px";  // 오른쪽 가격 눈금 바로 왼쪽
}

// 📊 지수·ETF 묶음 (사용자 11/30 "종목 검색 왼쪽에 — 대표 지수, 그 밑에 미국·한국 업종 대표 ETF, 업종마다 시총이 가장 큰 것 하나, 겹치지 않게")
//   [코드, 칩 글자, ETF 이름] — 코드 = /px 가 받는 네이버 코드 (해외 지수는 앞에 점 · 미국 ETF 는 네이버 해외 코드, 뉴욕은 끝에 점)
//   shortcut: 11/30 네이버 시총으로 손으로 고름 (큰 순서) — 업종 1등 ETF 가 바뀌면 여기만 고침 · 한국은 신호 탭 📊 섹터별 대표 ETF(sector_etf.py)와 거의 같은 목록
const DW_IDX = [
  ["대표 지수", [[".INX", "S&P 500"], [".NDX", "나스닥100"], [".DJI", "다우존스"], [".SOX", "필라델피아 반도체"], ["KOSPI", "코스피"], ["KOSDAQ", "코스닥"], [".N225", "🇯🇵 닛케이225"], [".TOPX", "🇯🇵 TOPIX"], ["BTC", "🪙 비트코인 (원화)"]]],  // BTC = 업비트 원화 일봉 (사용자 12/6) · 일본 지수 12/19
  ["🇺🇸 미국 업종 ETF", [["VGT.", "기술", "VGT"], ["SMH.O", "반도체", "SMH"], ["XLF.", "금융", "XLF"], ["XLV.", "헬스케어", "XLV"], ["VNQ.", "리츠", "VNQ"], ["XLE.", "에너지", "XLE"], ["XLI.", "산업재", "XLI"],
    ["GDX.", "금광", "GDX"], ["XLU.", "유틸리티", "XLU"], ["XLY.", "경기소비재", "XLY"], ["XLC.", "통신·미디어", "XLC"], ["XLP.", "필수소비재", "XLP"], ["IGV.", "소프트웨어", "IGV"], ["ITA.", "방산·항공", "ITA"],
    ["XBI.", "바이오", "XBI"], ["XLB.", "소재", "XLB"], ["URA.", "우라늄·원전", "URA"], ["KBTY.K", "K-뷰티", "KBTY"]]],  // KBTY = 미국 첫 K-뷰티 ETF (26/11/12 상장, 사용자 12/2)
  ["🇰🇷 한국 업종 ETF", [["069500", "코스피200", "KODEX 200"], ["229200", "코스닥150", "KODEX 코스닥150"], ["396500", "반도체", "TIGER 반도체TOP10"], ["487240", "전력기기", "KODEX AI전력핵심설비"],
    ["305720", "2차전지", "KODEX 2차전지산업"], ["329200", "리츠", "TIGER 리츠부동산인프라"], ["445290", "로봇", "KODEX 로봇액티브"], ["466940", "은행", "TIGER 은행고배당플러스TOP10"],
    ["466920", "조선", "SOL 조선TOP3플러스"], ["449450", "방산", "PLUS K방산"], ["102970", "증권", "KODEX 증권"], ["0091P0", "원자력", "TIGER 코리아원자력"], ["462900", "바이오", "KoAct 바이오헬스케어액티브"],
    ["091180", "자동차", "KODEX 자동차"], ["385510", "신재생에너지", "KODEX 신재생에너지액티브"], ["228790", "화장품", "TIGER 화장품"], ["421320", "우주항공", "PLUS 우주항공"], ["117700", "건설", "KODEX 건설"],
    ["475050", "엔터", "ACE KPOP포커스"], ["228800", "여행·레저", "TIGER 여행레저"], ["157490", "소프트웨어", "TIGER 소프트웨어"], ["438900", "음식료", "HANARO Fn K-푸드"]]],
];
// 🇺🇸 미국 큰 회사 묶음 (사용자 12/3 "S&P500 100위·나스닥100·다우존스까지 차트 조회") ← data/us_big.json (collector/us_big.py, 네이버 지수 구성 · 시총 큰 순)
//   내 종목(미국)은 내 종목 코드로 엶 (그은 선 draw:NVDA 를 그대로 보려고) · 나머지는 네이버 해외 코드 (/px, 13년 일봉) · 핀비즈식(fv.js)도 같이 씀
const DW_US_H = [["sp", "S&P 500 시가총액 1~100위"], ["ndx", "나스닥100"], ["dji", "다우존스 30"]];
const DW_JP_H = [["jp", "TOPIX 시가총액 1~100위"]];  // 🇯🇵 사용자 12/19 "일본 TOP100 — 호야·소프트뱅크·키옥시아·TEL 흐름" (같은 파일 us_big.json · 코드 7741.T)
const dwNat = (code) => (/\.T$/.test(code) ? "일본" : "미국");  // 큰 회사 목록 종목이 어느 칸인지
let DW_US = null;
const dwUsLoad = () => (DW.usp ||= fetch(`data/us_big.json?v=${encodeURIComponent(DASH.updated_at)}`).then((r) => r.json()).catch(() => ({})).then((j) => {
  const own = new Map(DASH.stocks.filter((c) => c.market === "US").map((c) => [c.code, c])), G = { 관심: "⭐", 공동: "🤝" };
  DW_US = { at: j.at, map: new Map() };
  for (const [k] of [...DW_US_H, ...DW_JP_H]) DW_US[k] = (j[k] || []).map(([code, name, tk]) => { const c = own.get(tk), x = c ? { code: c.code, name: `${G[c.group] || "💼"} ${c.name}`, tk } : { code, name, tk, idx: 1 }; DW_US.map.set(x.code, x); return x; });
  return DW_US;
}));
function dwUsHTML(chip, again, H = DW_US_H) {  // again = 목록이 오면 다시 그릴 함수 · H = 🇺🇸 DW_US_H / 🇯🇵 DW_JP_H
  if (!DW_US) { dwUsLoad().then(again); return `<div class="src" style="margin:6px 2px">목록 불러오는 중…</div>`; }
  if (!H.some(([k]) => DW_US[k]?.length)) return `<div class="src" style="margin:6px 2px">목록을 못 받았어요${H === DW_JP_H ? " (일본 목록은 다음 평일 갱신부터)" : ""} — 위 🔎 검색창으로 찾아 주세요</div>`;
  const tt = `시가총액 큰 순 · 네이버 지수 구성 (${esc(DW_US.at || "")}) · 💼⭐🤝 = 내 종목 (내 종목 자료·그은 선 그대로)`;  // 설명은 이름표에 손가락 올리면 (12/18 압축)
  return H.map(([k, h]) => `<div class="dwlist"><span class="src dwh" title="${tt}">${h.replace(" 시가총액 1~100위", " 1~100위")} · ${DW_US[k].length}</span>${DW_US[k].map((x) => chip(x.code, x.name, x.tk)).join("")}</div>`).join("");
}
// 🏦 금리·환율·금 (사용자 12/17 "지수 다음에 탭 하나 더 — 미국채 2년·10년, 국고채 3년·10년, 원/달러, 원/엔, 금, 달러 지수 · 며칠선·일·주·월봉으로 보면 사람들 심리가 다 들어가 있음")
//   /px 가 네이버 시장지표 일별 시세 (채권·금은 3년치, 환율은 종가만 약 9년) · 달러 지수 = 네이버 해외 지수 .DXY (13년)
const DW_MAC = [["🏦 금리 (%) — 네이버 시장지표 일봉 3년치", [["US2YT=RR", "미국채 2년"], ["US10YT=RR", "미국채 10년"], ["KR3YT=RR", "국고채 3년"], ["KR10YT=RR", "국고채 10년"]]],
  ["💱 환율·달러 — 환율은 종가만 있어 봉 = 전날 → 오늘 종가", [["FX_USDKRW", "원/달러"], ["FX_JPYKRW", "원/100엔"], [".DXY", "달러 지수 (DXY)"]]],
  ["🥇 원자재", [["GCcv1", "금 (뉴욕 선물 · 달러/온스)"]]]];
const DW_IDXL = [...DW_IDX.flatMap(([, L]) => L.map(([code, s, etf]) => ({ code, name: etf ? `${s} · ${etf}` : s, idx: /^(\d|BTC$)/.test(code) ? 0 : 1 }))),  // idx = 가격에 소수점 (한국 ETF·비트코인 원화만 원 단위)
  ...DW_MAC.flatMap(([, L]) => L.map(([code, s]) => ({ code, name: s, idx: 1, mac: 1 })))];
// 사용자 12/18 "위 단추와 차트 사이가 너무 넓다 — 압축" → 묶음 이름은 칩 줄 맨 앞 작은 글씨 (설명은 손가락 올리면 · 차트 아래 '자료:' 줄에도) · 칩 10개 이하면 한 칸에 이어서 줄바꿈
const dwIdxHTML = (G, chip, sub) => { const one = G.reduce((s, [, L]) => s + L.length, 0) <= 10;
  const row = ([h, L]) => `<span class="src dwh" title="${esc(h)}${/ETF/.test(h) ? " — 업종마다 시총이 가장 큰 것 하나" : ""}">${esc(h.split(" — ")[0])}</span>${L.map(([code, s, etf]) => chip(code, s, sub(etf))).join("")}`;
  return one ? `<div class="dwlist dwwrap">${G.map(row).join("")}</div>` : G.map((g) => `<div class="dwlist">${row(g)}</div>`).join(""); };  // 📊 지수·ETF · 🏦 금리·환율·금 칸 (내 차트·핀비즈식 같이)
const dwIxGrp = (ix) => (ix.mac ? "금리" : "지수");
// 종목 고르기: 보유 · 관심 · 공동 · 📊 지수·ETF · 🔎 검색 (찾은 종목은 이 기기에 남음) · 일·주·월·연은 전체 화면처럼 차트 아래 줄 (dwUi, 사용자 12/23)
function dwPickDraw() {
  const list = DW.grp === "검색" ? DW.extra : DASH.stocks.filter((c) => (c.group || "보유") === DW.grp);
  const has = (code) => (dwGet("draw:" + code, []) || []).length, GL = { 검색: "🕘 찾은 종목", 지수: "📊 지수·ETF", 금리: "🏦 금리·환율", 미국: "🇺🇸 미국", 일본: "🇯🇵 일본" };
  const chip = (code, name, sub) => `<button class="chip${code === DW.code ? " on" : ""}" data-code="${esc(code)}"${sub ? ` title="${esc(sub)}"` : ""}>${has(code) ? "✏️ " : ""}${esc(name)}${sub && /^[A-Z]+$/.test(sub) ? ` <span class="src">${esc(sub)}</span>` : ""}</button>`;
  // 🔎 검색창은 단추 줄 바로 아래 늘 보임 (사용자 12/13 "종목 검색을 바로 아래 따로 검색창") — 다시 그려도 친 글자·결과·커서 그대로
  const qi = $("#dwQ"), q0 = qi?.value || "", r0 = q0 ? $("#dwQr")?.innerHTML || "" : "", qf = qi && document.activeElement === qi;
  $("#dwPick").innerHTML = `<div class="dwbar"><div class="seg">${["보유", "관심", "공동", "지수", "금리", "미국", "일본", "검색"].map((g) => `<button data-g="${g}" class="${g === DW.grp ? "on" : ""}">${GL[g] || g}</button>`).join("")}</div></div>
    <div class="dwq"><input id="dwQ" class="sel" type="search" value="${esc(q0)}" placeholder="🔎 종목 검색 — 이름·코드 (한국·미국·일본, 예: 하나머티, 엔비디아, 호야)" aria-label="종목 검색" autocomplete="off"><div class="dwlist" id="dwQr">${r0}</div></div>
    ${DW.grp === "미국" || DW.grp === "일본" ? dwUsHTML(chip, dwPickDraw, DW.grp === "일본" ? DW_JP_H : DW_US_H) : DW.grp === "지수" || DW.grp === "금리" ? dwIdxHTML(DW.grp === "지수" ? DW_IDX : DW_MAC, chip, (e) => e)
    : `<div class="dwlist">${list.map((c) => chip(c.code, c.name)).join("")}
    ${DW.grp === "검색" && DW.extra.some((c) => c.code === DW.code && !c.keep) ? `<button class="chip" data-rm="${esc(DW.code)}">− 목록에서 빼기</button>` : ""}</div>`}`;
  if (qf) $("#dwQ").focus();
}
let dwQT = 0;
async function dwSearch(q, qi = "#dwQ", qr = "#dwQr", at = "add") {  // ⚖️ 비교도 같이 씀 (#cmQ · data-cmadd)
  const box = $(qr); if (!box) return;
  if (!q.trim()) { box.innerHTML = ""; return; }
  try {
    const r = await fetch("/pxq?q=" + encodeURIComponent(q.trim())), L = r.ok ? await r.json() : null;
    if ($(qi)?.value !== q) return;  // 그 사이 글자가 바뀜
    box.innerHTML = L ? (L.length ? L.map((x) => `<button class="chip" data-${at}="${esc(x.code)}" data-tk="${esc(x.tk || "")}" data-nm="${esc(x.name)}" data-idx="${x.idx ? 1 : ""}">＋ ${esc(x.name)} <span class="src">${esc(x.type || "")}</span></button>`).join("") : `<span class="src">못 찾았어요</span>`)
      : `<span class="src">검색이 안 돼요 (서버 응답 ${r.status})</span>`;
  } catch (_) { box.innerHTML = `<span class="src">검색이 안 돼요 (인터넷 확인)</span>`; }
}

// 📋 투자정보 칸 — 차트 옆(넓은 화면)·아래(폰), 전체 화면 전에만 보임 (사용자 12/13: 네이버 '투자정보' 모양 + 같은 업종 숫자·종목 · 제목을 누르면 종목 상세)
//   확정 = 마지막으로 실적이 확정된 회계연도 (지금 25년 → 26년 실적이 나오면 저절로 26년 · 사용자 12/13) · 12MF = 앞으로 12개월 예상 (카드와 같은 값)
//   같은 업종 = 비교 탭 🏷 업종별 주요 지표 묶음(peers.json)의 가운데 값(중앙값) · 묶음에 없는 한국 종목은 네이버 같은 업종
const dwMed = (xs) => { xs = xs.filter((x) => x > 0).sort((a, b) => a - b); return xs.length ? (xs[(xs.length - 1) >> 1] + xs[xs.length >> 1]) / 2 : null; };
const dwW0 = (ds) => { const t = new Date(String(ds).slice(0, 10)); return [t.getFullYear(), Math.max(0, (12 - t.getMonth() - t.getDate() / 31) / 12)]; };  // 올해 추정치 몫 (collector 12MF 와 같은 식)
function dwSideCalc(c, d, bars, peers) {  // 숫자만 (아래 dwSideTest 가 확인)
  const o = {}, cut = bars ? dwDay(bars.t.at(-1)) - 365 : 0, i0 = bars ? bars.t.findIndex((t) => dwDay(t) > cut) : 0;
  if (bars) { o.px = bars.c.at(-1); o.hi = Math.max(...bars.h.slice(i0)); o.lo = Math.min(...bars.l.slice(i0)); }
  if (!c) return o;
  const H = d?.history || [], last = (k) => H.filter((r) => !r.estimate && r[k] != null).at(-1), now = d?.now || {}, p = c.price;
  o.px = p; o.fe = last("eps"); o.fb = last("bps"); o.hi ??= now.high52; o.lo ??= now.low52;  // 캔들을 못 받았으면 네이버 52주 값
  o.perA = o.fe?.eps > 0 ? p / o.fe.eps : null; o.pbrA = o.fb?.bps > 0 ? p / o.fb.bps : null;
  const [y, w0] = dwW0(d?.price_date || DASH.updated_at), mix = (k) => { const a = H.find((r) => r.year === y)?.[k], b = H.find((r) => r.year === y + 1)?.[k]; return c.market === "KR" && a != null && b != null ? w0 * a + (1 - w0) * b : null; };
  o.perF = c.fwd_mult?.PER?.["12MF"] ?? c.fwd_per ?? null; o.epsF = mix("eps") ?? (o.perF > 0 ? p / o.perF : null);
  o.perF ??= o.epsF > 0 ? p / o.epsF : null;  // 내 종목이 아니면 (/pxi) 카드 12MF PER 이 없어 섞은 EPS 로
  o.bpsF = mix("bps"); o.pbrF = c.fwd_mult?.PBR?.["12MF"] ?? (o.bpsF > 0 ? p / o.bpsF : null);
  o.frgn = now.frgn; o.dpsN = now.dps; o.dyN = now.div_yield;  // 네이버 '최근' 배당 (회계연도 배당과 다를 수 있음)
  // 배당: 확정 = 확정 EPS 와 같은 해 · 12MF = EPS 와 같은 식으로 섞기 (미국은 연도별 예상이 없어 야후 '지금 배당 1년치')
  o.dpsA = o.fe?.dps ?? null; o.dpsF = mix("dps") ?? now.div_rate ?? null;
  o.dyA = o.dpsA != null && p > 0 ? o.dpsA / p * 100 : null; o.dyF = o.dpsF != null && p > 0 ? o.dpsF / p * 100 : null;
  o.payA = o.fe?.payout ?? (o.dpsA != null && o.fe.eps > 0 ? o.dpsA / o.fe.eps * 100 : null); o.payF = o.dpsF != null && o.epsF > 0 ? o.dpsF / o.epsF * 100 : null;
  const G = peers?.groups || [];
  let gi = G.findIndex((g) => (g.main || []).includes(c.code)); if (gi < 0) gi = G.findIndex((g) => g.rows.some((r) => r.code === c.code));
  if (gi >= 0) {  // 업종의 '확정' PER = 회사마다 마지막 확정 해 (peers.py act · 사용자 12/23) · shortcut: 확정 PBR 은 아직 올해 − 1 — 1~3월엔 추정이 섞임
    const R = G[gi].rows, [Y, pw] = dwW0(peers.updated_at), K = R.filter((r) => r.ann?.[Y - 1]?.bps > 0 && r.price);  // PBR 두 칸은 한국 회사만 (해외는 연도별 BPS 가 없어, 섞으면 확정·12MF 가 서로 다른 회사 묶음이 됨)
    o.sec = { gi, name: G[gi].name, y: Y - 1, rows: R, nk: K.length, perA: dwMed(R.map((r) => (r.act ? r.act.per : r.per_y?.[Y - 1]))), perF: dwMed(R.map((r) => r.fwd_per)),
      pbrA: dwMed(K.map((r) => r.price / r.ann[Y - 1].bps)),
      pbrF: dwMed(K.map((r) => { const a = r.ann[Y]?.bps, b = r.ann[Y + 1]?.bps; return a > 0 && b > 0 ? r.price / (pw * a + (1 - pw) * b) : null; })) };
  } else if (c.scen?.ind?.peers?.length) { const x = c.scen.ind; o.nav = { wics: x.wics, perA: x.per, perF: x.peer_med, pbrA: x.pbr_med, names: x.peers.map((r) => r.name) }; }
  return o;
}
// 🏁 같은 업종 시총 TOP3 (사용자 12/17: 한국 TOP3 + 그 업종 회사가 많은 나라 두 곳 TOP3 = 9곳 · 해외 비교할 곳이 없으면 한국만) — 내 종목이 TOP3 밖이면 그 나라 끝에 순위와 같이
const DW_NAT = { KR: "한국", US: "미국", EU: "유럽", JP: "일본", TW: "대만", CN: "중국", AU: "호주" };
function dwTop(code, rows) {  // rows = [{code, name, market, cap, …}] → [[나라, [줄 (rk = 그 나라 시총 순위)]]…]
  const by = {};
  for (const r of rows) if (r.cap > 0) (by[r.market] ||= []).push(r);
  for (const k in by) by[k].sort((a, b) => b.cap - a.cap).forEach((r, i) => { r.rk = i + 1; });
  const fx = Object.keys(by).filter((k) => k !== "KR").sort((a, b) => by[b].length - by[a].length || by[b][0].cap - by[a][0].cap).slice(0, 2);
  const out = (by.KR ? ["KR"] : []).concat(fx).map((k) => [k, by[k].slice(0, 3)]), me = rows.find((r) => r.code === code && r.cap > 0);
  if (me && !out.some(([, L]) => L.includes(me))) { const s = out.find(([k]) => k === me.market); if (s) s[1].push(me); else out.push([me.market, [me]]); }
  return out;
}
async function dwSide(code) {
  const el = $("#dwSide"); if (!el) return;
  const own = DASH.stocks.find((x) => x.code === code), bars = DW.src[code]?.d, v = encodeURIComponent(DASH.updated_at), ixc = /^(\.|KOSPI$|KOSDAQ$|BTC$)/.test(code) || !!DW_IDXL.find((x) => x.code === code)?.mac;  // ixc = 지수·비트코인·금리·환율 (회사 숫자 없음)
  const pp = ixc ? null : PEERS ? Promise.resolve(PEERS) : fetch(`data/peers.json?t=${v}`).then((r) => r.json()).catch(() => null);
  const [d0, peers, x, t0] = ixc ? [] : await Promise.all([own ? fetch(`data/stocks/${code}.json?v=${v}`).then((r) => r.json()).catch(() => null) : null, pp,
    own ? null : fetch("/pxi/" + encodeURIComponent(code)).then((r) => (r.ok ? r.json() : null)).catch(() => null),  // 내 종목이 아니면 서버가 네이버·와이즈리포트에서 바로 받음 (사용자 12/14 "차트에서 조회할 수 있는 종목은 다")
    // 🏦 자사주 비중 (사용자 12/15) — 내 종목도 서버에서 그때그때 · 🏁 업종 묶음에 없는 한국 내 종목은 네이버 같은 업종 회사까지 (자사주도 같이 옴)
    own?.market === "KR" ? pp.then((P) => fetch(`/pxi/${code}${(P?.groups || []).some((g) => g.rows.some((r) => r.code === code)) ? "?q=tsy" : ""}`)).then((r) => (r.ok ? r.json() : null)).catch(() => null) : null]);
  const tsy = (own ? t0 : x)?.tsy;
  if (DW.code !== code) return;  // 그 사이 다른 종목을 누름
  if (peers) PEERS = peers;
  const px0 = bars?.c.at(-1), pv = (x?.peers || []).filter((r) => r.per != null || r.pbr != null), m3 = (a) => (a.filter((v) => v > 0).length >= 3 ? dwMed(a) : null);  // 값이 3곳 안 되면 가운데 값을 안 씀 (2곳이면 평균이라 한 곳에 휘둘림)
  const c = own || (x?.kr && px0 && x.ann?.length ? { code, market: "KR", currency: "KRW", price: px0, scen: pv.length ? { ind: { wics: x.wics, per: x.secPer, peer_med: m3(pv.map((r) => r.fper)), pbr_med: m3(pv.map((r) => r.pbr)), peers: pv } } : null } : null);
  const fxu = !c && x?.fx && x.cur === "USD", fxj = !c && x?.fx && x.cur === "JPY", won = (v) => (fxj && x.fxr && v ? `약 ${n(v * x.fxr, 0)}원` : "");  // 🇯🇵 엔 + (약 ○원) (12/19)
  const d = own ? d0 : c ? { history: x.ann, now: { frgn: x.frgn, dps: x.dps, div_yield: x.dy, high52: x.hi, low52: x.lo }, price_date: "20" + bars.t.at(-1) } : null;
  const o = dwSideCalc(c, d, bars, peers), usd = c?.currency === "USD", M = (x) => (x == null ? "–" : c ? money(x, pxCur(c)) : fxu ? "$" + n(x, 2) : fxj ? n(x, x < 1000 ? 1 : 0) + "엔" : n(x, DW.dec)), X =(x, k = 1) => (x > 0 ? times(x, k) : "–");
  const kv = (k, val, sub) => `<div class="k">${k}${sub ? ` <span class="src">${sub}</span>` : ""}</div><div class="v">${val}</div>`, yy = (r) => (r ? `${String(r.year).slice(2)}년${r.fy_end ? ` · ${r.fy_end.slice(2, 7).replace("-", "/")} 결산` : ""}` : "");
  const P = (x, k = 2) => (x == null ? "–" : pct(x, k)), y2 = o.fe ? `${String(o.fe.year).slice(2)}년` : "";
  const r52 = o.hi > o.lo && o.px != null ? Math.min(100, Math.max(0, (o.px - o.lo) / (o.hi - o.lo) * 100)).toFixed(1) : null;  // 52주 최저~최고 사이 지금 자리 (사용자 12/13)
  let h = `<h4>${own ? `<a href="#stock/${esc(code)}" title="종목 상세로">📋 투자정보 <span class="src">${esc(own.name)} 상세 보기 ›</span></a>` : "📋 투자정보"}</h4>`
    + (r52 == null ? "" : `<div class="dw52" role="img" aria-label="52주 최저 ${M(o.lo)}, 최고 ${M(o.hi)}, 지금 ${M(o.px)}"><div class="dw52t"><b style="left:${r52}%;transform:translate(-${r52}%,-50%)">${M(o.px)}</b></div>
      <div class="dw52l"><span>52주 최저<b>${M(o.lo)}</b></span><span>아래에서 ${Math.round(r52)}%<br>고점 대비 ${pct((o.px / o.hi - 1) * 100, 0)}</span><span>52주 최고<b>${M(o.hi)}</b></span></div></div>`)
    + `<div class="kv">` + (own ? kv("시가총액", capTxt(own), usd ? `약 ${bigWon(own.market_cap)}` : "") : x?.capT ? kv("시가총액", esc(x.capT), x.capW ? `약 ${bigWon(x.capW)}` : "") : "") + kv("현재주가", M(o.px), esc(own ? d?.price_date || "" : bars?.t.at(-1) || "") + (won(o.px) ? ` · ${won(o.px)}` : ""))
    + (r52 == null ? kv("52주 최저", M(o.lo), "장중 기준") + kv("52주 최고", M(o.hi)) : "");
  if (c) {
    // 확정 | 12MF 를 한 줄에 나란히 (줄 수를 반으로 — 칸이 차트보다 길어지지 않게)
    const k3 = (k, x, f, sub) => `<div class="k">${k}${sub ? ` <span class="src">${sub}</span>` : ""}</div><div class="v">${x}</div><div class="v">${f}</div>`;
    h += kv("외인소진율", o.frgn == null ? "–" : pct(o.frgn, 2), usd ? "한국 종목만" : o.frgn == null ? "다음 갱신부터" : "")
      + `</div><div class="kv kv3"><div></div><div class="v src">확정${y2 ? ` ${y2}` : ""}</div><div class="v src">12MF</div>`
      + k3("PER", o.fe?.eps < 0 ? "적자" : X(o.perA), o.epsF < 0 ? "적자" : X(o.perF)) + k3("PBR", X(o.pbrA, 2), X(o.pbrF, 2)) + k3("BPS", M(o.fb?.bps), M(o.bpsF)) + k3("EPS", M(o.fe?.eps), M(o.epsF))
      + k3("주당 배당금", M(o.dpsA), M(o.dpsF)) + k3("배당 수익률", P(o.dyA), P(o.dyF)) + k3("배당성향", P(o.payA, 1), P(o.payF, 1))
      + (o.dpsN != null && o.dpsN !== o.dpsA ? `<div class="src" style="grid-column:1/-1;text-align:right">최근 배당금 ${M(o.dpsN)}${o.dyN != null ? ` · ${pct(o.dyN, 2)}` : ""} (네이버)</div>` : "")
      // 배당 바로 밑 = 주주환원 한 묶음 (사용자 12/15 "자사주 비중 꼭 · 배당성향 아래") — 한 값이라 두 칸을 합침
      + (usd ? "" : `<div class="k">자사주 비중</div><div class="v" style="grid-column:2/-1">${tsy == null ? "–" : tsy === 0 ? "없음" : pct(tsy, 2)}</div>`);
    const s = o.sec, a = o.nav;
    if (s) h += `<div class="k kgrp">같은 업종 — ${esc(s.name.replace(/\s*[(—].*$/, ""))} <span class="src">${s.rows.length}곳 가운데 값 · ${String(s.y).slice(2)}년</span></div>`
      + k3("PER", X(s.perA), X(s.perF)) + k3("PBR", X(s.pbrA, 2), X(s.pbrF, 2), `한국 ${s.nk}곳`);
    else if (a) h += `</div><div class="kv"><div class="k kgrp">같은 업종 — 네이버 ${esc(a.wics || "")} <span class="src">${a.names.length}곳</span></div>`
      + kv("확정 PER", X(a.perA), "업종 전체 · 최근 4분기") + kv("추정 PER", X(a.perF), "올해 예상 · 가운데 값") + kv("PBR", X(a.pbrA, 2), "마지막 발표 BPS · 가운데 값");
    else h += `<div class="k kgrp">같은 업종 <span class="src">비교할 묶음이 아직 없어요</span></div>`;
    h += `</div>`;
    if (s) h += `<div class="src" style="margin-top:6px">넣은 회사: ${s.rows.map((r) => `${FLAG[r.market] || ""}${r.code === code ? `<b>${esc(r.name)}</b>` : esc(r.name)}`).join(" · ")}</div>
      <div style="margin-top:6px"><a href="#compare" data-secgo="${s.gi}">비교 탭 🏷 업종별 주요 지표에서 보기 →</a></div>`;
    else if (a) h += `<div class="src" style="margin-top:6px">넣은 회사 (네이버가 고름): ${a.names.map(esc).join(" · ")}</div>`;
    const nv = own ? t0 : x, nm = own?.name || DW.extra.find((e) => e.code === code)?.name || code;
    const [TR, TH] = s ? [s.rows.map((r) => ({ code: r.code, name: r.name, market: r.market, cap: r.cap_krw, per: r.act ? (r.act.loss ? -1 : r.act.per) : r.per_y?.[s.y], fy: r.act && r.act.fy !== `${s.y}-12` ? r.act.fy.slice(2).replace("-0", "/").replace("-", "/") : "", fper: r.fwd_per ?? (r.eps_12mf <= 0 ? r.eps_12mf : null), pbr: r.pbr })), [`PER ${String(s.y).slice(2)}년`, "12MF PER"]]
      : nv?.peers?.length && nv.me ? [[...nv.peers.map((r) => ({ ...r, market: "KR" })), { code, name: nm, market: "KR", ...nv.me }], ["PER 최근", "추정 PER"]] : [[], []];
    const T = dwTop(code, TR), cs = (v) => (v >= 1e14 ? n(v / 1e12, 0) + "조" : v >= 1e12 ? n(v / 1e12, 1) + "조" : n(v / 1e8, 0) + "억"), N = (v, k = 1) => (v > 0 ? n(v, k) : v < 0 ? `<span class="src">적자</span>` : "–");  // 빈칸 이유를 나눔: 적자 / – = 자료 없음 (사용자 12/23)
    if (T.length) h += `<div class="k kgrp" style="margin-top:10px">🏁 같은 업종 시총 TOP3 — ${T.map(([k]) => FLAG[k] || k).join(" ")}</div>
      <div class="tbl-wrap"><table class="compact" style="width:100%"><thead><tr><th style="text-align:left">회사</th><th>시총</th><th>${TH[0]}</th><th>${TH[1]}</th><th>PBR</th></tr></thead><tbody>`
      + T.map(([k, L]) => `<tr><td colspan="5" class="src" style="text-align:left">${FLAG[k] || ""} ${DW_NAT[k] || k} ${L.filter((r) => r.rk <= 3).length < 3 ? `${L.filter((r) => r.rk <= 3).length}곳 (표에 있는 곳만)` : "TOP3"}</td></tr>`
        + L.map((r) => `<tr${r.code === code ? ` style="font-weight:700"` : ""}><td style="text-align:left">${esc(r.name)}${r.rk > 3 ? ` <span class="src">${r.rk}위</span>` : ""}</td><td>${cs(r.cap)}</td><td>${N(r.per)}${r.fy ? ` <span class="src">${r.fy}</span>` : ""}</td><td>${N(r.fper)}</td><td>${N(r.pbr, 2)}</td></tr>`).join("")).join("")
      + `</tbody></table></div><div class="src" style="margin-top:4px">시총 순 · 단위: PER·PBR = 배 · ${s ? `위 업종 표에 넣은 회사 가운데 나라마다 시총 큰 3곳 + 해외는 그 표에 회사가 많은 두 나라 · PER ${String(s.y).slice(2)}년 = 그해 실적, 옆에 작은 숫자(26/8)가 있으면 그달에 끝난 마지막 확정 해 · – = 자료 없음 · PBR = 주가 ÷ 가장 최근 BPS` : "네이버 같은 업종 회사 가운데 시총 큰 3곳 (해외 비교 묶음이 아직 없어 한국만) · PER 최근 = 최근 4분기 (– = 적자이거나 자료 없음) · 추정 PER = 올해 예상 · PBR = 주가 ÷ 가장 최근 BPS"}</div>`;
    h += `<div class="src" style="margin-top:6px">확정 = 마지막으로 확정된 연간 실적${o.fe?.fy_end ? ` (${yy(o.fe)})` : ""} · 주가 ÷ 그해 EPS·연말 BPS — 다음 해 실적이 나오면 저절로 바뀜 · 12MF = 앞으로 12개월 예상 (12M Fwd 와 같은 말) · 배당성향 = 주당 배당금 ÷ EPS${usd ? "" : " · 자사주 비중 = 회사가 가진 자기 주식 ÷ 발행주식 (와이즈리포트 주요주주 표)"} · 52주 = 최근 1년 장중${usd ? " · 미국 종목은 BPS·확정 배당 자료가 없고, 12MF 배당 = 지금 배당 1년치" : ""}${s && new Date().getMonth() < 3 ? " · ⚠ 1~3월엔 업종 '확정' 칸에 아직 발표 전 숫자가 섞여요" : ""}${own ? "" : " · 내 종목이 아니라 지금 받은 값: 확정·12MF = 와이즈리포트 연간 표 (실적 + 추정 3년, 추정이 없으면 –) · 시총·외인·배당 = 네이버"}</div>`;
  } else if (x?.fx) {  // 해외 (내 종목 아님) = 네이버 해외 종목 기본 — 지난 실적 기준, 예상치 없음
    const F = (v) => (v == null ? "–" : x.cur === "USD" ? "$" + n(v, 2) : fxj ? `${n(v, Math.abs(v) < 100 ? 1 : 0)}엔${won(v) ? ` <span class="src">(${won(v)})</span>` : ""}` : `${n(v, 2)} ${esc(x.cur)}`);
    h += kv("PER", X(x.per), "최근 4분기") + kv("EPS", F(x.eps)) + kv("PBR", X(x.pbr, 2)) + kv("BPS", F(x.bps)) + kv("주당 배당금", F(x.dps)) + kv("배당 수익률", x.dy == null ? "–" : pct(x.dy, 2)) + (x.ind ? kv("업종", esc(x.ind)) : "")
      + `</div><div class="src" style="margin-top:6px">내 종목이 아니라 네이버 해외 종목 값이에요 (지난 실적 기준) — 12MF(앞으로 12개월 예상)·같은 업종 값은 내 종목만${fxj && x.fxr ? ` · 원화 = 시총(원) ÷ 시총(엔)으로 거꾸로 셈한 오늘 환율 (100엔 ≈ ${n(x.fxr * 100, 0)}원) · 일본은 3월 결산 회사가 많아요` : ""}</div>`;
  } else h += `</div><div class="src" style="margin-top:6px">${ixc ? "지수라 회사 숫자가 없어요" : x?.kr ? "ETF 라 회사 실적 숫자가 없어요" : "나머지 숫자를 서버에서 못 받았어요 (잠시 뒤 다시)"}</div>`;
  el.innerHTML = h;
}
document.addEventListener("click", (e) => {  // 같은 업종 링크 → 비교 탭 🏷 표를 그 업종으로 연 채 그 자리로
  const a = e.target.closest("[data-secgo]"); if (!a) return;
  SEC_G = +a.dataset.secgo;
  let k = 0; const t = setInterval(() => { const b = $("#secBox"); if (b && !$("#compareView").hidden) { clearInterval(t); scrollTo(0, b.getBoundingClientRect().top + scrollY - 120); } else if (++k > 40) clearInterval(t); }, 150);
});
function dwSideTest() {  // 콘솔에서 dwSideTest() — 계산 확인 (GS건설 12/11 숫자)
  const H = [{ year: 2025, eps: 1093, bps: 56462, dps: 500, payout: 45.39 }, { year: 2026, eps: 1767, bps: 57928, dps: 558, estimate: true }, { year: 2027, eps: 4350, bps: 61622, dps: 700, estimate: true }];
  const o = dwSideCalc({ code: "X", market: "KR", price: 30900, fwd_mult: { PER: { "12MF": 7.33 } } }, { history: H, price_date: "2026-12-11", now: { dps: 500, div_yield: 1.53 } },
    { t: ["25-12-01", "26-06-01", "26-12-11"], h: [99, 44850, 31000], l: [1, 30000, 18220], c: [5, 40000, 30900] },
    { updated_at: "2026-12-12 20:01", groups: [{ name: "건설", rows: [{ code: "X", per_y: { 2025: 28.3 }, fwd_per: 7.3, price: 30900, ann: { 2025: { bps: 56462 }, 2026: { bps: 57928 }, 2027: { bps: 61622 } } }, { code: "A", per_y: { 2025: 13.7 }, fwd_per: 12.3, pbr: 2.15 }, { code: "B", per_y: {}, fwd_per: -3, pbr: 3.91 }] }] });
  const near = (a, b) => Math.abs(a / b - 1) < 0.005;
  console.assert(o.hi === 44850 && o.lo === 18220, "52주 = 최근 365일만", o.hi, o.lo);
  console.assert(o.fe.year === 2025 && near(o.perA, 28.27) && near(o.pbrA, 0.547), "확정 = 추정 아닌 마지막 해", o.perA, o.pbrA);
  console.assert(near(o.epsF, 4211) && near(o.bpsF, 61423) && near(o.pbrF, 0.503) && o.perF === 7.33, "12MF 섞기", o.epsF, o.bpsF, o.pbrF);
  console.assert(o.dpsA === 500 && near(o.dyA, 1.618) && o.payA === 45.39 && near(o.dpsF, 692.4) && near(o.dyF, 2.241) && near(o.payF, 16.44), "배당 확정·12MF", o.dpsA, o.dpsF, o.payF);
  console.assert(near(o.sec.perA, 21) && near(o.sec.perF, 9.8) && near(o.sec.pbrA, 0.547) && near(o.sec.pbrF, 0.503) && o.sec.nk === 1, "업종 가운데 값 (음수·없는 값 빼고 · PBR 은 한국만)", o.sec);
  console.assert(dwMed([]) === null && dwSideCalc(null, null, null).px === undefined, "빈 값");
  const q = dwSideCalc({ code: "Y", market: "KR", price: 30900 }, { history: H, price_date: "2026-12-11", now: {} }, null, null);
  console.assert(near(q.perF, 30900 / 4211) && near(q.epsF, 4211), "내 종목 아님 (/pxi) = 12MF PER 을 섞은 EPS 로", q.perF);
  const tp = dwTop("B", [{ code: "K1", market: "KR", cap: 9 }, { code: "K2", market: "KR", cap: 8 }, { code: "K3", market: "KR", cap: 7 }, { code: "B", market: "KR", cap: 1 }, { code: "U1", market: "US", cap: 99 },
    { code: "C1", market: "CN", cap: 5 }, { code: "C2", market: "CN", cap: 4 }, { code: "J1", market: "JP", cap: 50 }, { code: "Z", market: "US", cap: 0 }]);
  console.assert(tp.map(([k]) => k).join() === "KR,CN,US" && tp[0][1].map((r) => r.code).join() === "K1,K2,K3,B" && tp[0][1][3].rk === 4, "🏁 TOP3 = 한국 + 회사 많은 두 나라 (같으면 1등이 큰 나라) · 내 종목은 끝에 순위", tp);
  return "ok";
}

async function dwLoad(code, us) {
  if (DW.src[code]) return DW.src[code];
  let s = null;
  // 네이버 일봉 13년 (서버가 대신 받음) → 주봉·월봉은 여기서 묶음 · 미국 내 종목(META)은 네이버 코드를 나스닥(.O) → 뉴욕(끝에 점 · 오라클·서클은 .K) 순서로 물어봄 · GOOG 는 우리 파일처럼 GOOGL 값
  //   (사용자 12/3 "22개월이 최대라 아쉽다" — 우리 파일은 일봉 460개·주봉 5년뿐) · 둘 다 없으면 아래 파일
  const tk = code === "GOOG" ? "GOOGL" : code;
  for (const q of us && !code.includes(".") ? [tk + ".O", tk + ".", tk + ".K"] : [code]) try {
    const r = await fetch("/px/" + encodeURIComponent(q));
    if (r.ok) { const d = await r.json(); if (d?.c?.length) { s = { d, w: dwAgg(d, dwFri), m: dwAgg(d, dwMonEnd), at: d.at || (q === "BTC" ? "업비트 일봉 (원화)" : q.includes(".") ? "네이버 일봉 (해외)" : "네이버 일봉 (KRX)") }; break; } }
  } catch (_) { /* 아래 파일로 */ }
  if (!s) try { OHLC[code] = OHLC[code] || await (await fetch(`data/ohlc/${code}.json?v=${encodeURIComponent(DASH.updated_at)}`)).json(); s = OHLC[code]; } catch (_) { /* 자료 없음 */ }
  return (DW.src[code] = s);
}
async function dwOpen(code, full) {
  if (!DW.init) dwInit();
  if (DW.cm) {  // ⚖️ 비교에서 돌아옴: 차트 칸을 내 차트 자리로 되돌리고 그 종목을 다시 엶
    const last = dwGet("draw:last", {});
    DW.cm = null; DW.code = ""; DW.B = null; DW.fix = null; DW.tool = ""; DW.tf = DW_TF.some(([k]) => k === last.tf) ? last.tf : "w";
    $("#drawView .dwrow").insertBefore($("#dwBox"), $("#dwSide"));
  }
  if (full) { $("#dwBox").classList.add("full"); dwUi(); }
  const own = (c) => DASH.stocks.find((x) => x.code === c), last = dwGet("draw:last", {});
  code = code || DW.code || last.code || DASH.stocks[0].code;
  if (!DW_US && !own(code) && code.includes(".")) await dwUsLoad();  // #draw/AAPL.O 로 바로 들어오면 목록부터
  const o = own(code), ex0 = DW.extra.find((x) => x.code === code), ix = DW_IDXL.find((x) => x.code === code), us = DW_US?.map.get(code), ex = ex0 || ix || us;
  if (!o && !ex) return dwOpen(DASH.stocks[0].code);
  if (code !== DW.code || !DW.B) {
    DW.code = code; DW.name = (o || ex).name; DW.dec = o && !o.pcur ? (o.currency === "USD" ? 2 : 0) : /\.T$/.test(code) ? 1 : ex.idx ? 2 : 0;  // 일본 = 엔, 소수 한 자리 (0.1엔 호가)
    DW.grp = us && (DW.grp === dwNat(code) || (!o && !ex0 && !ix)) ? dwNat(code) : ix && (DW.grp === dwIxGrp(ix) || (!o && !ex0)) ? dwIxGrp(ix) : !o || (DW.grp === "검색" && ex0) ? "검색" : DASH.stocks.some((x) => x.code === code && (x.group || "보유") === DW.grp) ? DW.grp : o.group || "보유";  // 보유·공동 둘 다 있는 종목은 보던 묶음 그대로
    DW.dr = dwGet("draw:" + code, []) || []; DW.hist = []; DW.snap = JSON.stringify(DW.dr); DW.inv = !!(dwGet("draw:inv", null) || {})[code]; DW.sel = -1; DW.pend = null; DW.cross = null; DW.tool = ""; DW.B = null; DW.head = ""; DW.fl = []; DW.fm = []; dwInfo(null);
    dwPickDraw(); dwUi();
    dwFilLoad().then(() => { if (DW.code === code) { DW.fl = dwFilRows(code); dwUi(); } });
    $("#dwHead").innerHTML = `<b>${esc(DW.name)}</b><br><span class="src">불러오는 중…</span>`;
    const s = await dwLoad(code, o?.market === "US");
    if (DW.code !== code) return;  // 그 사이 다른 종목을 누름
    dwSide(code);
    if (!s) { const cv = $("#dwCv"); cv.getContext("2d").clearRect(0, 0, cv.width, cv.height);  // 앞 종목 그림이 새 이름 아래 남지 않게 (12/3 앤트로픽 자리에 다른 종목 캔들)
      $("#dwHead").innerHTML = `<b>${esc(DW.name)}</b><br><span class="src">캔들 자료를 못 받았어요</span>`; return; }
    if (/\.T$/.test(code) && s.d.c.at(-1) >= 1000) DW.dec = 0;  // 일본: 1,000엔 넘으면 소수점 빼기 (눈금 30,000.0 → 30,000)
    dwSet("draw:last", { code, tf: DW.tf });
    dwTf(DW.tf);
  } else dwSize();
}
// 찾은 종목 열기 (위 🔎 · 전체 화면 🔎 같이) — 내 종목이어도 검색 기록에 (새것이 앞, 코스피·코스닥 빼고 10개까지 · 사용자 11/27)
function dwPickAdd(s) {
  const mine = DASH.stocks.find((c) => c.code === s.add || c.code === s.tk), code = mine ? mine.code : s.add;  // 미국 종목이 이미 내 종목이면 그 차트로 (선이 두 군데로 갈리지 않게)
  const keep = DW.extra.filter((c) => c.keep), rest = [{ code, name: mine ? mine.name : s.nm, idx: s.idx ? 1 : 0 }, ...DW.extra.filter((c) => !c.keep && c.code !== code)];
  while (rest.length > 10) { const j = rest.findLastIndex((c) => !(dwGet("draw:" + c.code, []) || []).length); rest.splice(j > 0 ? j : rest.length - 1, 1); }  // 선 그은 종목은 되도록 남김 (빠져도 선은 저장돼 있어 다시 찾으면 나옴)
  DW.extra = [...keep, ...rest]; dwSet("draw:extra", DW.extra); DW.grp = "검색";
  for (const q of ["#dwQ", "#dwFqI"]) { const i = $(q); if (i) { i.value = ""; i.blur(); } }  // 폰 자판 닫기
  $("#dwQr") && ($("#dwQr").innerHTML = ""); $("#dwFqR").innerHTML = "";
  DW.keepFull = $("#dwBox").classList.contains("full");  // 주소를 바꾸면 popstate 가 와서 전체 화면을 끄므로 그 한 번은 건너뜀
  location.hash = "#draw/" + code; dwPickDraw(); setTimeout(() => { DW.keepFull = false; }, 500);  // popstate 를 안 쏘는 브라우저면 다음 뒤로 가기를 삼키지 않게
}
function dwTf(tf) {
  const s = DW.src[DW.code]; if (!s) return;
  DW.tf = tf; DW.B = dwBars(s, tf) || dwBars(s, "d"); DW.cross = null; DW.pend = null; DW.refit = true; DW.head = ""; dwInfo(null);
  dwSet("draw:last", { code: DW.code, tf });
  dwUi(); dwSize();
}

function dwInit() {
  DW.init = true;
  const last = dwGet("draw:last", {});
  DW.tf = DW_TF.some(([k]) => k === last.tf) ? last.tf : "w";
  DW.def = dwGet("draw:def", null) || {};
  DW.extra = dwGet("draw:extra", null) || [{ code: "KOSPI", name: "코스피", idx: 1, keep: 1 }, { code: "KOSDAQ", name: "코스닥", idx: 1, keep: 1 }];
  try { navigator.storage?.persist?.(); } catch (_) { /* 브라우저가 저장 공간을 비울 때 선이 같이 지워지지 않게 부탁 (안 돼도 그대로) */ }
  dwBakInit();
  dwPull();
  const cv = $("#dwCv"), box = $("#dwBox"), PT = new Map();
  let g0 = null, pz = null, tapAt = 0;
  new ResizeObserver(dwSize).observe(box);
  const at = (e) => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  cv.addEventListener("pointerdown", (e) => {
    if (!DW.B) return;
    try { cv.setPointerCapture(e.pointerId); } catch (_) { /* 점검용 가짜 누름은 못 잡음 */ }
    const p = at(e); PT.set(e.pointerId, p);
    if (PT.size === 2) { const [a, b] = [...PT.values()]; pz = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, bw: DW.bw, i: dwI((a.x + b.x) / 2) }; g0 = null; DW.ink = null; if (DW.pend?.fresh) DW.pend = null; return; }
    const sel = DW.dr[DW.sel];
    let mode = "pan", hit = null;
    if (p.x > DWG.pw) mode = "axis";
    else if (p.y > DWG.ph) mode = "pan";
    else if (DW.tool === "t" || DW.tool === "r" || DW.tool === "f") { mode = "draw"; if (!DW.pend) DW.pend = { a: dwPos(p.x, p.y), fresh: true }; }
    else if (DW.tool === "h") mode = "tap";
    else if (DW.tool === "p") { mode = "pen"; DW.ink = [[dwDayF(dwI(p.x)), dwP(p.y)]]; }
    else if (sel && (hit = dwHit(sel, p.x, p.y))) mode = "edit";
    g0 = { ...p, mode, hit, end: DW.end, fix: [...(DW.fix || DW.pr)], moved: false, orig: sel && JSON.parse(JSON.stringify(sel)), pos: dwPos(p.x, p.y, false) };
    dwAsk();
  });
  cv.addEventListener("pointermove", (e) => {
    if (!DW.B) return;
    const p = at(e);
    if (PT.has(e.pointerId)) PT.set(e.pointerId, p);
    if (pz && PT.size === 2) {  // 두 손가락: 벌리면 봉이 커짐
      const [a, b] = [...PT.values()], mx = (a.x + b.x) / 2;
      DW.bw = dwClamp((pz.bw * Math.hypot(a.x - b.x, a.y - b.y)) / pz.d, DW.cm ? 0.1 : 1.2, 80); DW.end = pz.i + (DWG.pw - mx) / DW.bw; dwLim(); return dwAsk();
    }
    if (!g0) {  // 마우스를 그냥 움직일 때: 십자선 · 긋는 중이면 미리 보기
      if (e.pointerType !== "mouse" || PT.size) return;
      if (DW.pend) DW.pend.b = dwPos(p.x, p.y); else DW.cross = p.x < DWG.pw && p.y < DWG.ph ? dwPos(p.x, p.y, false) : null;
      return dwAsk();
    }
    const dx = p.x - g0.x, dy = p.y - g0.y;
    if (!g0.moved && Math.hypot(dx, dy) < 8) return;
    g0.moved = true;
    if (g0.mode === "axis") { const f = Math.exp(dy * 0.006), m = (g0.fix[0] + g0.fix[1]) / 2, h = ((g0.fix[1] - g0.fix[0]) / 2) * f; if (!DW.fix) dwUiSoon(); DW.fix = [m - h, m + h]; }
    else if (g0.mode === "pan") { DW.end = g0.end - dx / DW.bw; dwLim(); if (DW.fix) { const s = ((DW.inv ? -dy : dy) / DWG.ph) * (g0.fix[1] - g0.fix[0]); DW.fix = [g0.fix[0] + s, g0.fix[1] + s]; } }
    else if (g0.mode === "draw") DW.pend.b = dwPos(p.x, p.y);
    else if (g0.mode === "pen") DW.ink.push([dwDayF(dwI(p.x)), dwP(p.y)]);
    else if (g0.mode === "edit") {
      const d = DW.dr[DW.sel], o = g0.orig, T = DW.B.T;
      if (d.k === "p") { const df = dx / DW.bw, dp = dwP(p.y) - dwP(g0.y); d.pts = o.pts.map((q) => [dwDayF(dwIdxF(q[0]) + df), q[1] + dp]); }
      else if (g0.hit === "m") { const q = dwPos(p.x, p.y, false), di = q.i - g0.pos.i, dp = dwP(p.y) - dwP(g0.y);
        for (const k of ["a", "b"]) if (o[k]) d[k] = [T[dwClamp(dwIdx(o[k][0]) + di, 0, T.length - 1)], dwTick(o[k][1] + dp)];
        if (d.k === "h") d.a[1] = dwPos(p.x, p.y).p; }
      else d[g0.hit] = dwPt(dwPos(p.x, p.y));
    }
    dwAsk();
  });
  const up = (e) => {
    const p = at(e); PT.delete(e.pointerId);
    if (pz) { if (PT.size < 2) pz = null; g0 = null; return; }
    const g = g0; g0 = null;
    if (!g || !DW.B) return;
    if (g.mode === "pen") { const pts = DW.ink; DW.ink = null; if (pts && pts.length > 2) return dwAdd({ k: "p", pts: pts.map(([d, v]) => [Math.round(d * 100) / 100, dwTick(v)]), ...dwDef("p") }); return dwAsk(); }
    if (g.mode === "draw") {
      const q = dwPos(p.x, p.y), a = DW.pend.a;
      if (!g.moved && DW.pend.fresh) { DW.pend.fresh = false; return dwAsk(); }  // 첫 점만 찍음 → 두 번째 누름을 기다림
      if (q.i === a.i && q.p === a.p) return dwAsk();
      return dwAdd({ k: DW.tool, a: dwPt(a), b: dwPt(q), ...dwDef(DW.tool) });
    }
    if (g.moved) { if (g.mode === "edit") dwSave(); return dwAsk(); }
    if (g.mode === "axis") { const now = Date.now(); if (now - tapAt < 400) DW.fix = null; tapAt = now; DW.cross = null; return dwUi(); }  // 눈금을 두 번 누르면 자동으로 · 한 번 = 점선 십자 끄기 (사용자 12/3)
    if (p.y > DWG.ph) { if (DW.cross) { DW.cross = null; dwAsk(); } return; }  // 날짜 줄을 눌러도 십자 끄기
    const hb = $("#dwHead").getBoundingClientRect(), cb = cv.getBoundingClientRect();
    if (DW.cross && p.x <= hb.right - cb.left && p.y <= hb.bottom - cb.top) { DW.cross = null; return dwAsk(); }  // 위 종목 이름·가격 칸을 눌러도 끄기
    if (g.mode === "tap") { const q = dwPos(p.x, p.y); return dwAdd({ k: "h", a: dwPt(q), ...dwDef("h") }); }
    const f = DW.fil && DW.fm.find((m) => Math.hypot(m.x - p.x, m.y - p.y) <= 18);  // 공시 동그라미를 누름 → 내용 칸
    dwInfo(f ? f.rs : null);
    if (f) { DW.sel = -1; DW.cross = null; return dwUi(); }
    const k = dwFind(p.x, p.y);
    if (k >= 0) { DW.sel = k; DW.pal = -1; DW.cross = null; DW.selX = p.x; }
    else { const q = dwPos(p.x, p.y, false), X = DW.cross; DW.sel = -1; DW.cross = X && Math.hypot(dwX(X.i) - p.x, dwY(X.p) - p.y) < 14 ? null : q; }  // 십자선 자리를 다시 누르면 숨김
    dwUi();
  };
  cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up);
  cv.addEventListener("wheel", (e) => { if (!DW.B) return; e.preventDefault(); dwZoom(Math.exp(-e.deltaY * 0.0015), at(e).x); dwAsk(); }, { passive: false });
  cv.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse" && !g0 && DW.cross) { DW.cross = null; dwAsk(); } });
  $("#dwTools").addEventListener("click", (e) => { const b = e.target.closest("[data-tool]"); if (!b) return; DW.tool = DW.tool === b.dataset.tool ? "" : b.dataset.tool; DW.pend = null; DW.sel = -1; DW.cross = null; dwInfo(null); dwUi(); });
  // 점 6개를 잡고 도구 막대 옮기기
  let tb = null;
  $("#dwTools").addEventListener("pointerdown", (e) => { if (!e.target.closest(".dwgrip")) return; const t = $("#dwTools"); t.setPointerCapture(e.pointerId); tb = { x: e.clientX - t.offsetLeft, y: e.clientY - t.offsetTop }; });
  $("#dwTools").addEventListener("pointermove", (e) => { if (!tb) return; dwSet("draw:tb", { x: e.clientX - tb.x, y: e.clientY - tb.y }); dwToolPos(); });
  $("#dwTools").addEventListener("pointerup", () => { tb = null; });
  // 차트 밖(옆 화면)을 눌러도 고른 선·작은 단추가 사라짐 (사용자 12/2) — 차트 안 빈 곳은 원래도 사라짐
  document.addEventListener("pointerdown", (e) => { if (DW.sel >= 0 && !e.target.closest?.("#dwBox")) { DW.sel = DW.pal = -1; dwUi(); } if (DW.cross && e.target !== cv) { DW.cross = null; dwAsk(); } });  // 차트 밖(단추·위 칸)을 눌러도 점선 십자 끄기 (사용자 12/3)
  $("#dwEdit").addEventListener("click", (e) => {
    const b = e.target.closest("button"), d = DW.dr[DW.sel]; if (!b || !d) return;
    if (b.dataset.pal) { DW.pal = DW.sel; return dwUi(); }  // 🎨 = 색·굵기 펼치기
    if (b.dataset.x) { DW.pal = -1; return dwUi(); }  // ✕ = 다시 작은 단추로
    if (b.dataset.all) { DW.dr = []; DW.sel = DW.pal = -1; dwSave(); dwUi(); return dwPickDraw(); }  // 🗑 전부 (사용자 12/24 "한 번에 다"): 그은 것만 — 이평선은 그대로, ↶ 이전으로 되돌림
    if (b.dataset.cp) {  // 📋 복사 (사용자 12/2): 조금 오른쪽에 똑같은 선 → 바로 골라 둠, 끌어서 옮기면 '이만큼 오르내림'을 다른 자리에 대 봄
      const c = JSON.parse(JSON.stringify(d)), T = DW.B.T, di = Math.max(2, Math.round(40 / DW.bw));
      if (c.k === "p") c.pts = c.pts.map((q) => [Math.round(dwDayF(dwIdxF(q[0]) + di) * 100) / 100, q[1]]);
      else if (c.k === "h") c.a[1] = dwTick(dwP(dwY(c.a[1]) - 24));  // 가로줄은 옆으로 옮겨도 겹쳐서 조금 위로
      else for (const k of ["a", "b"]) c[k] = [T[dwClamp(dwIdx(c[k][0]) + di, 0, T.length - 1)], c[k][1]];
      DW.dr.push(c); DW.sel = DW.dr.length - 1; DW.pal = -1; DW.selX = (DW.selX ?? DWG.pw / 2) + (c.k === "h" ? 0 : di * DW.bw);
      dwSave(); return dwUi();
    }
    if (b.dataset.c) d.c = b.dataset.c; else if (b.dataset.w) d.w = +b.dataset.w; else { DW.dr.splice(DW.sel, 1); DW.sel = DW.pal = -1; }
    if (!b.dataset.del) { DW.def[d.k] = { c: d.c, w: d.w || dwDef(d.k).w }; dwSet("draw:def", DW.def); }  // 다음에 긋는 같은 도구의 선도 이 색·굵기로
    dwSave(); dwUi(); if (b.dataset.del) dwPickDraw();
  });
  $("#dwBtns").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.tf) return DW.cm ? cmSet({ tf: b.dataset.tf }) : dwTf(b.dataset.tf);  // 일·주·월·연 (⚖️ 비교는 전체 화면일 때만)
    if (b.dataset.per) return cmSet({ per: b.dataset.per });  // ⚖️ 비교 전체 화면: 기간
    if (b.dataset.inv) { DW.inv = !DW.inv; const m = dwGet("draw:inv", null) || {}; if (DW.inv) m[DW.code] = 1; else delete m[DW.code]; dwSet("draw:inv", m); }  // 종목마다 기억
    else if (b.dataset.fil) { DW.fil = !DW.fil; dwSet("draw:fil2", DW.fil); dwInfo(null); }
    else if (b.dataset.undo) dwUndo();
    else if (b.dataset.auto) DW.fix = null;
    else if (b.dataset.fit) dwFit();
    else if (b.dataset.zm) dwZoom(+b.dataset.zm, Math.min(DWG.pw, dwX(DW.B.N - 1)));  // 🔍 확대·축소 단추 (사용자 12/24): 맨 끝 봉은 제자리 (두 손가락 벌리기는 원래 있음)
    else if (b.dataset.pen) { DW.dr = DW.dr.filter((d) => d.k !== "p"); DW.sel = DW.pal = -1; dwSave(); dwPickDraw(); }  // 형광펜만 지움 (사용자 11/28) — 선·가로줄·반값은 그대로, ↶ 이전으로 되돌림
    else if (!DW.arm) { DW.arm = true; setTimeout(() => { DW.arm = false; dwUi(); }, 3000); }  // 실수로 전부 지우지 않게 두 번 누르기
    else { DW.arm = false; DW.dr = []; DW.sel = -1; dwSave(); dwPickDraw(); }
    dwUi();
  });
  $("#dwPick").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    const s = b.dataset;
    if (s.g) { DW.grp = s.g; dwPickDraw(); }
    else if (s.code) location.hash = "#draw/" + s.code;
    else if (s.add) dwPickAdd(s);
    else if (s.rm) { DW.extra = DW.extra.filter((c) => c.code !== s.rm); dwSet("draw:extra", DW.extra); location.hash = "#draw/KOSPI"; }
  });
  $("#dwInfo").addEventListener("click", (e) => { if (e.target.closest("[data-x]")) { dwInfo(null); dwAsk(); } });
  $("#dwFs").addEventListener("click", () => dwFull(!box.classList.contains("full")));
  window.addEventListener("popstate", () => {  // 폰 뒤로 가기 (전체 화면 끄기 단추도 이리로 옴)
    // 사용자 12/9 "전체 화면에서 뒤로 가기 하면 맨 위로 감": 아직 내 차트(#draw…)면 한 칸 더 뒤로 가는 중일 수 있어 보던 자리(DW.back)를 남겨 둠
    //   (예전엔 먼저 지워서, 전체 화면을 껐다 켠 뒤 뒤로 가면 내 차트 탭에 멈추고 자리도 잊었음) → 카드·상세 화면에 닿은 popstate 에서 씀
    const b = DW.back;
    if (DW.keepFull) { DW.keepFull = false; return; }  // 전체 화면 🔎 로 종목만 바꿈 (dwPickAdd)
    if (box.classList.contains("full")) dwFull(false);
    if (/^#draw/.test(location.hash)) return;
    DW.back = null;
    if (b != null) dwBackTo(b);  // 카드 화면·상세가 다시 그려진 뒤, 보던 카드 자리로
  });
  window.addEventListener("hashchange", () => { if (!/^#draw/.test(location.hash)) DW.back = null; });  // 뒤로 가기가 아니라 탭을 눌러 나가면 남은 자리 잊기 (popstate 가 먼저 와서 뒤로 가기엔 영향 없음)
  $("#dwPick").addEventListener("input", (e) => { if (e.target.id !== "dwQ") return; clearTimeout(dwQT); const q = e.target.value; dwQT = setTimeout(() => dwSearch(q), 300); });
  // 전체 화면 🔎 (사용자 12/19 "전체 화면에서도 이름 옆 검색창 — 고르면 그 종목 전체 화면") · 엔터 = 첫 결과 · 전체 화면은 그대로 둔 채 종목만 바뀜
  const fq = $("#dwFq");
  fq.addEventListener("input", (e) => { clearTimeout(dwQT); const q = e.target.value; dwQT = setTimeout(() => dwSearch(q, "#dwFqI", "#dwFqR"), 300); });
  fq.addEventListener("keydown", (e) => { if (e.key === "Enter") $("#dwFqR [data-add]")?.click(); else if (e.key === "Escape") { e.target.value = ""; $("#dwFqR").innerHTML = ""; e.target.blur(); } });
  fq.addEventListener("click", (e) => { const b = e.target.closest("[data-add]"); if (b) dwPickAdd(b.dataset); });
  document.addEventListener("keydown", (e) => {
    if (dwHidden() || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
    if (e.key === "Escape") { DW.tool = ""; DW.pend = null; DW.sel = -1; dwUi(); }
    if ((e.key === "Delete" || e.key === "Backspace") && DW.dr[DW.sel]) { DW.dr.splice(DW.sel, 1); DW.sel = -1; dwSave(); dwUi(); dwPickDraw(); }
  });
}
// ── ⚖️ 비교 차트 (사용자 12/19 "차트 탭 '비교' = 네이버 증권 종목 비교처럼: 최대 8종목 · 한국(KRX)·미국 · 일·주·월·년 + 1개월~10년 ·
//   보조지표·공시는 빼고 내 차트 도구만 — 추세선·가로줄·위아래 몇 %·형광펜·초기화")
//   같은 캔버스·도구·전체 화면을 그대로 씀 (#dwBox 를 비교 탭으로 옮겼다가 내 차트를 열면 되돌림) — 캔들 대신 '기간 첫날 종가 = 0%' 선
//   그은 선은 기간마다 따로 (draw:cmp_1y …, 기간이 바뀌면 0% 자리가 달라서) · 고른 종목·기간·봉 = draw:cmsel
const CM_COL = ["#5b6b82", "#f08c2e", "#3ea6e0", "#3cb371", "#ec6fa8", "#8a5cd6", "#e0453a", "#20a39e"];
const CM_PER = [["1m", "1개월", 31], ["3m", "3개월", 92], ["6m", "6개월", 183], ["1y", "1년", 365], ["3y", "3년", 1096], ["5y", "5년", 1827], ["10y", "10년", 3653]];
const CM = { sel: [], per: "1y", tf: "d", grp: "보유", seq: 0, msg: "" };
const dwHidden = () => (DW.cm ? $("#compareView") : $("#drawView")).hidden;
// 봉 묶음들 → 같은 날짜 줄 (합집합 · 한국·미국 쉬는 날은 앞 종가 그대로) + 종목마다 기간 첫날 대비 % (늦게 상장한 종목은 첫 거래일 = 0%)
function cmSeries(bars, per) {
  const L = bars.map((b) => (b?.c?.length ? b.t.map((t, i) => [dwDay(t), b.c[i]]) : []));
  const end = Math.max(...L.map((x) => (x.length ? x.at(-1)[0] : -Infinity)));
  if (!isFinite(end)) return null;
  const start = end - per, T = [...new Set(L.flatMap((x) => x.filter(([d]) => d >= start).map(([d]) => d)))].sort((a, z) => a - z);
  const px = L.map((x) => { let j = -1; return T.map((d) => { while (j + 1 < x.length && x[j + 1][0] <= d) j++; return j < 0 ? null : x[j][1]; }); });
  const ser = px.map((v) => { const b0 = v.find((y) => y != null); return v.map((y) => (y == null || !b0 ? null : (y / b0 - 1) * 100)); });
  return { T, px, ser };
}
const cmSave = () => dwSet("draw:cmsel", { sel: CM.sel, per: CM.per, tf: CM.tf });
function cmSet(o) { Object.assign(CM, o); cmSave(); cmPick(); cmBuild(); }
function cmPick() {
  const on = new Map(CM.sel.map((s, k) => [s.code, k])), GL = { 지수: "📊 지수·ETF", 미국: "🇺🇸 미국", 일본: "🇯🇵 일본" };
  const chip = (code, name, sub) => { const k = on.get(code), nm = !sub ? name : /^[A-Z.]+$/.test(sub) ? `${name} ${sub}` : /^[\dA-Z]{4}$/.test(sub) ? name : sub;  // 일본 티커(7741·285A)는 이름만
    return `<button class="chip${k != null ? " on" : ""}" data-code="${esc(code)}" data-nm="${esc(nm)}"${sub ? ` title="${esc(sub)}"` : ""}>${k != null ? `<i class="cmdot" style="background:${CM_COL[k]}"></i>` : "＋ "}${esc(name)}</button>`; };
  const qi = $("#cmQ"), q0 = qi?.value || "", r0 = q0 ? $("#cmQr")?.innerHTML || "" : "", qf = qi && document.activeElement === qi;
  const list = DASH.stocks.filter((c) => (c.group || "보유") === CM.grp);
  $("#cmPick").innerHTML = `<div class="dwlist dwwrap"><span class="src dwh">비교 ${CM.sel.length}/8</span>${CM.sel.map((s, k) => `<button class="chip on" data-cmx="${esc(s.code)}" title="누르면 빼요"><i class="cmdot" style="background:${CM_COL[k]}"></i>${esc(s.name)} ✕</button>`).join("")}${CM.sel.length > 1 ? `<button class="chip" data-cmclr="1">전부 빼기</button>` : ""}${CM.msg ? ` <b style="color:var(--bad)">${esc(CM.msg)}</b>` : ""}</div>
    <div class="dwbar"><div class="seg">${["보유", "관심", "공동", "지수", "미국", "일본"].map((g) => `<button data-cg="${g}" class="${g === CM.grp ? "on" : ""}">${GL[g] || g}</button>`).join("")}</div>
      <div class="seg">${DW_TF.map(([k, l]) => `<button data-ctf="${k}" class="${k === CM.tf ? "on" : ""}">${l}</button>`).join("")}</div>
      <div class="seg">${CM_PER.map(([k, l]) => `<button data-cper="${k}" class="${k === CM.per ? "on" : ""}">${l}</button>`).join("")}</div></div>
    <div class="dwq"><input id="cmQ" class="sel" type="search" value="${esc(q0)}" placeholder="🔎 종목 검색 — 이름·코드 (한국·미국·일본, 예: 테스, 엔비디아, 호야)" aria-label="비교할 종목 검색" autocomplete="off"><div class="dwlist" id="cmQr">${r0}</div></div>
    ${CM.grp === "미국" || CM.grp === "일본" ? dwUsHTML(chip, cmPick, CM.grp === "일본" ? DW_JP_H : DW_US_H) : CM.grp === "지수" ? dwIdxHTML(DW_IDX, chip, (e) => e) : `<div class="dwlist">${list.map((c) => chip(c.code, c.name)).join("")}</div>`}`;
  if (qf) $("#cmQ").focus();
}
async function cmBuild() {
  const my = ++CM.seq, sel = CM.sel.slice(), cv = $("#dwCv");
  Object.assign(DW, { code: "cmp_" + CM.per, tf: CM.tf, dec: 2, inv: false, fl: [], fm: [], sel: -1, pal: -1, pend: null, cross: null, head: "", hist: [], fix: null });
  DW.dr = dwGet("draw:" + DW.code, []) || []; DW.snap = JSON.stringify(DW.dr); dwInfo(null);
  const empty = (t) => { DW.B = null; cv.getContext("2d").clearRect(0, 0, cv.width, cv.height); $("#dwHead").innerHTML = `<b>⚖️ 비교</b><br><span class="src">${t}</span>`; dwUi(); };
  if (!sel.length) return empty("위에서 종목을 골라 주세요 (최대 8개 · 한국·미국)");
  $("#dwHead").innerHTML = `<b>⚖️ 비교</b><br><span class="src">불러오는 중… (${sel.length}종목)</span>`;
  const us = (code) => DASH.stocks.find((x) => x.code === code)?.market === "US";
  const srcs = await Promise.all(sel.map((s) => dwLoad(s.code, us(s.code))));
  if (my !== CM.seq || !DW.cm) return;  // 그 사이 종목·기간을 또 바꿈
  const R = cmSeries(srcs.map((s) => s && (CM.tf === "y" ? dwAgg(s.m, dwYearEnd) : s[CM.tf])), CM_PER.find(([k]) => k === CM.per)[2]);
  if (!R || !R.T.length) return empty("주가 자료를 못 받았어요");
  const c = R.T.map((_, i) => R.ser.find((v) => v[i] != null)?.[i] ?? 0), fb = { t: R.T.map(dwStr), o: c, h: c, l: c, c, v: c.map(() => 0) };
  const B = dwBars({ d: fb, w: fb, m: fb }, CM.tf);
  B.hi = Math.max(100, ...R.ser.flat().filter((x) => x != null).map(Math.abs));  // 오른쪽 눈금 폭
  DW.cm = { ser: R.ser, px: R.px, nm: sel.map((s) => s.name), dec: sel.map((s) => (/^\d|^BTC$/.test(s.code) ? 0 : 2)) };  // 한국 종목·ETF·비트코인(원화) = 원 단위
  DW.B = B; DW.refit = true; dwUi(); dwSize();
  const miss = sel.filter((s, k) => !srcs[k]).map((s) => s.name), late = sel.filter((s, k) => srcs[k] && R.ser[k][0] == null).map((s) => s.name);
  $("#cmNote").innerHTML = `자료: 한국 = 네이버 일봉 (KRX 종가) · 미국·지수 = 네이버 해외 일봉 · <b>기간 첫날 종가 = 0%</b> (주·월·년 = 그 봉 종가) · 한국·미국 쉬는 날은 앞 종가 그대로${late.length ? ` · 기간 중간에 상장: ${late.map(esc).join(", ")} (첫 거래일 = 0%)` : ""}${miss.length ? ` · <b>못 받음: ${miss.map(esc).join(", ")}</b>` : ""} · 그은 선은 기간마다 따로 저장`;
}
function cmOpen() {
  if (!DW.init) dwInit();
  if (!CM.init) {
    CM.init = true;
    const P = $("#cmPick");
    P.addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b) return;
      const s = b.dataset;
      if (s.cg) { CM.grp = s.cg; return cmPick(); }
      if (s.ctf) return cmSet({ tf: s.ctf });
      if (s.cper) return cmSet({ per: s.cper });
      if (s.cmclr) return cmSet({ sel: [] });
      if (s.cmx) return cmSet({ sel: CM.sel.filter((x) => x.code !== s.cmx) });
      const code0 = s.code || s.cmadd; if (!code0) return;
      const mine = DASH.stocks.find((c) => c.code === code0 || (s.tk && c.code === s.tk)), code = mine ? mine.code : code0;  // 미국 종목이 내 종목이면 내 종목 코드로 (내 차트와 같은 자료)
      if (CM.sel.some((x) => x.code === code)) return cmSet({ sel: CM.sel.filter((x) => x.code !== code) });  // 이미 있으면 빼기
      if (CM.sel.length >= 8) { CM.msg = "최대 8종목이에요 — 하나를 빼고 넣어 주세요"; cmPick(); CM.msg = ""; return; }
      if (s.cmadd) { $("#cmQ").value = ""; $("#cmQr").innerHTML = ""; }
      cmSet({ sel: [...CM.sel, { code, name: mine ? mine.name : s.nm || code }] });
    });
    P.addEventListener("input", (e) => { if (e.target.id !== "cmQ") return; clearTimeout(dwQT); const q = e.target.value; dwQT = setTimeout(() => dwSearch(q, "#cmQ", "#cmQr", "cmadd"), 300); });
  }
  const s = dwGet("draw:cmsel", null);
  if (s) { CM.sel = (s.sel || []).slice(0, 8); CM.per = CM_PER.some(([k]) => k === s.per) ? s.per : "1y"; CM.tf = DW_TF.some(([k]) => k === s.tf) ? s.tf : "d"; }
  else if (!CM.sel.length) CM.sel = DASH.stocks.filter((c) => (c.group || "보유") === "보유").slice(0, 4).map((c) => ({ code: c.code, name: c.name }));  // 처음 = 보유 앞 4종목
  if (!DW.cm) { DW.B = null; DW.cm = { ser: [], px: [], nm: [], dec: [] }; DW.tool = ""; }
  if ($("#dwBox").parentElement.id !== "cmRow") $("#cmRow").appendChild($("#dwBox"));
  cmPick(); cmBuild();
}
function cmTest() {  // 콘솔에서 cmTest() — 날짜 합치기 · 쉬는 날 앞 종가 · 늦은 상장 = 0%
  const ok = (c, t) => { if (!c) throw new Error("cmTest: " + t); };
  const kr = { t: ["26-12-14", "26-12-15", "26-12-16", "26-12-17"], c: [100, 110, 121, 99] }, us = { t: ["26-12-15", "26-12-16", "26-12-18"], c: [50, 55, 60] };
  const R = cmSeries([kr, us], 365);
  ok(R.T.map(dwStr).join() === "26-12-14,26-12-15,26-12-16,26-12-17,26-12-18", "날짜 합집합 " + R.T.map(dwStr));
  ok(R.ser[0][0] === 0 && Math.abs(R.ser[0][2] - 21) < 1e-9 && Math.abs(R.ser[0][4] + 1) < 1e-9, "한국 % (쉬는 18일 = 17일 그대로) " + R.ser[0]);
  ok(R.ser[1][0] === null && R.ser[1][1] === 0 && Math.abs(R.ser[1][3] - 10) < 1e-9 && Math.abs(R.ser[1][4] - 20) < 1e-9, "미국 늦게 시작 = 0% · 17일 = 16일 그대로 " + R.ser[1]);
  const S = cmSeries([kr], 2);
  ok(S.T.length === 3 && S.ser[0][0] === 0 && Math.abs(S.ser[0][2] + 10) < 1e-9, "기간 자르기 " + S.ser[0]);
  ok(cmSeries([null, { t: [], c: [] }], 30) === null, "자료 없음");
  return "ok";
}
let dwUiT = 0;
function dwUiSoon() { clearTimeout(dwUiT); dwUiT = setTimeout(dwUi, 0); }  // 눈금을 처음 늘일 때 '↕ 눈금 자동' 버튼이 나오게

// 자체 점검 (화면 점검 스크립트가 부름): 봉 묶기 · 미래 날짜 · 날짜 → 봉 번호
function dwTest() {
  const d = { t: ["26-11-23", "26-11-24", "26-11-25", "26-11-30", "26-12-01"], o: [10, 12, 11, 13, 14], h: [13, 14, 12, 15, 16], l: [9, 11, 8, 12, 13], c: [12, 11, 9, 14, 15], v: [1, 2, 3, 4, 5] };
  const w = dwAgg(d, dwFri), m = dwAgg(d, dwMonEnd), ok = (c, t) => { if (!c) throw new Error("dwTest: " + t); };
  ok(w.t.join() === "26-11-27,26-12-04" && w.o[0] === 10 && w.h[0] === 14 && w.l[0] === 8 && w.c[0] === 9 && w.v[0] === 6, "주봉 " + JSON.stringify(w));
  ok(m.t.join() === "26-11-30,26-12-31" && m.c[0] === 14 && m.v[1] === 5, "월봉 " + JSON.stringify(m));
  const keep = DW.B;
  DW.B = dwBars({ d, w, m }, "d"); ok(dwStr(DW.B.T[5]) === "26-12-02" && dwStr(DW.B.T[8]) === "26-12-07", "일봉 미래 (주말 건너뜀)");
  DW.B = dwBars({ d, w, m }, "w"); ok(dwIdx(dwDay("26-11-25")) === 0 && dwIdx(dwDay("26-12-01")) === 1 && dwStr(DW.B.T[2]) === "26-12-11", "주봉 날짜 자리");
  DW.B = dwBars({ d, w, m }, "m"); ok(dwStr(DW.B.T[2]) === "27-01-31" && dwStr(DW.B.T[3]) === "27-02-28", "월봉 미래");
  DW.B = dwBars({ d, w, m }, "y"); ok(DW.B.N === 1 && DW.B.h[0] === 16 && dwStr(DW.B.T[1]) === "27-12-31", "연봉");
  DW.B = keep;
  return "ok";
}
