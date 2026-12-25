// 사이트 전체 비밀번호 잠금 (Cloudflare Pages Functions, 무료).
// 비밀번호는 Cloudflare 화면의 환경 변수 SITE_PASSWORD 에 넣는다. 코드에는 비밀번호가 없다.
const COOKIE = "vd_auth";
const DAYS = 30;

async function token(pw) {
  const data = new TextEncoder().encode("valuation-dashboard:" + pw);
  const buf = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function page(msg) {
  return new Response(
    `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>밸류 신호등 · 로그인</title><style>
:root{color-scheme:light dark}body{margin:0;font-family:system-ui,-apple-system,"Apple SD Gothic Neo","Malgun Gothic",sans-serif;background:#f9f9f7;color:#0b0b0b;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:16px;box-sizing:border-box}
@media (prefers-color-scheme:dark){body{background:#0d0d0d;color:#fff}input{background:#1a1a19;color:#fff}}
form{width:100%;max-width:340px}h1{font-size:22px}input,button{width:100%;font-size:18px;padding:14px;border-radius:12px;border:1px solid #c3c2b7;box-sizing:border-box;margin-top:10px}
button{background:#2a78d6;color:#fff;border:0;font-weight:700}p{color:#d03b3b;font-size:14px}</style></head>
<body><form method="post"><h1>🚦 밸류 신호등</h1><input type="password" name="pw" placeholder="비밀번호" autocomplete="current-password" autofocus required>
<button type="submit">들어가기</button>${msg ? `<p>${msg}</p>` : ""}</form></body></html>`,
    // 401 로 보내면 일부 휴대폰 브라우저가 자체 오류 화면을 띄워서 200 으로 보낸다
    { status: 200, headers:{ "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } }
  );
}

// Cloudflare 의 "Build output directory" 가 site 가 아니라 저장소 맨 위(/)로 돼 있어도
// 화면 파일(site/ 폴더)을 찾아서 보여준다.
async function serveSite(ctx) {
  const url = new URL(ctx.request.url);
  const res = await ctx.next();
  if (res.status !== 404 || url.pathname.startsWith("/site/")) return res;
  const alt = new URL(url);
  alt.pathname = "/site" + (url.pathname === "/" ? "/index.html" : url.pathname);
  let r = await ctx.next(new Request(alt, ctx.request));
  // /site/index.html → /site/ 같은 자동 이동은 안에서 따라간다 (주소창은 그대로)
  for (let i = 0; i < 3 && r.status >= 300 && r.status < 400 && r.headers.get("location"); i++) {
    r = await ctx.next(new Request(new URL(r.headers.get("location"), alt), ctx.request));
  }
  return r;
}

// ✏️ 내 차트 (site/draw.js): 한국 종목·코스피·코스닥 일봉 13년을 네이버 차트 자료에서 대신 받아 줌 (로그인한 사람만) — /px/<코드>
// 거래 정지 날은 시가·고가·저가가 0 이라 종가로 채움. 수정주가 · KRX 만 (넥스트레이드 뺌)
const NV = { headers: { "user-agent": "Mozilla/5.0" } };
const J = (v, status = 200, age = 0) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": age ? `private, max-age=${age}` : "no-store" } });
// 🏦 금리·환율·금 (사용자 12/17 "차트 탭에 원자재·금리 — 며칠선·일봉·주봉·월봉으로 보면 사람들 심리가 보임") — 네이버 시장지표 일별 시세 (한 번에 60개, 최신부터 거꾸로)
//   채권·금 = 시가·고가·저가·종가 · 환율은 종가만 → 봉 = 전날 종가 → 오늘 종가 · 달러 지수는 해외 지수 .DXY 로 아래 길
const MI = { FX_USDKRW: "exchange", FX_JPYKRW: "exchange", "US2YT=RR": "bond", "US10YT=RR": "bond", "KR3YT=RR": "bond", "KR10YT=RR": "bond", GCcv1: "metals" };
export async function px(code) {
  code = decodeURIComponent(code);
  const mi = MI[code];
  const ix = /^\.[A-Z0-9]{2,6}$/.test(code);  // 해외 지수 = 앞에 점 (.INX S&P 500 · .NDX 나스닥100 · .DJI 다우 · .SOX 필라델피아 반도체 · .N225 닛케이 · .TOPX 토픽스) — 사용자 11/30 '지수·ETF 묶음'
  const fx = ix || /^[A-Za-z0-9]{1,10}\.[A-Za-z]{0,3}$/.test(code);  // 해외 종목 = 네이버 해외 코드에 점 (NVDA.O · 점 없는 뉴욕 종목은 끝에 점: KO.) — 사용자 11/25 '검색하면 다 보이게'
  if (!mi && !fx && !/^[A-Z0-9]{2,12}$/.test(code)) return J({ err: "잘못된 코드" }, 400);
  const now = new Date(Date.now() + 9 * 36e5), ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, ""), from = ymd(new Date(now - 13 * 365.25 * 864e5));
  const o = { t: [], o: [], h: [], l: [], c: [], v: [] };
  const add = (d8, op, hi, lo, cl, v) => { const c = +cl; if (!(c > 0)) return; o.t.push(`${d8.slice(2, 4)}-${d8.slice(4, 6)}-${d8.slice(6)}`); o.o.push(+op || c); o.h.push(+hi || c); o.l.push(+lo || c); o.c.push(c); o.v.push(+v || 0); };
  if (mi) {
    const L = [], num = (v) => +String(v ?? "").replace(/,/g, "");
    for (let p = 1; p <= 40; p += 8) {  // shortcut: 40쪽 × 60개 = 약 9년 반 (Cloudflare 무료 = 요청 하나에 바깥 요청 50개까지) — 더 길게 보려면 cache 파일로
      const R = await Promise.all(Array.from({ length: 8 }, (_, i) => fetch(`https://api.stock.naver.com/marketindex/${mi}/${encodeURIComponent(code)}/prices?page=${p + i}&pageSize=60`, NV).then((r) => (r.ok ? r.json() : [])).catch(() => [])));
      for (const x of R) L.push(...x);
      if (R.some((x) => !x.length)) break;
    }
    const D = new Map(L.map((x) => [String(x.localTradedAt).slice(0, 10).replace(/-/g, ""), x]));
    let pc = 0;
    for (const d8 of [...D.keys()].sort()) {
      const x = D.get(d8), c = num(x.closePrice), op = x.openPrice == null ? pc || c : num(x.openPrice);
      add(d8, op, Math.max(op, c, num(x.highPrice) || 0), Math.min(op, c, num(x.lowPrice) || c), c, 0);  // 미국채 2년은 시가가 고가·저가 밖인 날이 있어 감쌈
      pc = c || pc;
    }
    o.at = mi === "exchange" ? "네이버 시장지표 (환율은 종가만 · 봉 = 전날 → 오늘 종가)" : "네이버 시장지표 일봉";
  } else if (code === "BTC") {  // 🪙 사용자 12/6 "내 차트 지수 쪽에 비트코인" — 업비트 원화 일봉 (공개 시세, 17년 9월부터) · 한 번에 200개라 최신부터 거꾸로 이어 받음
    const B = [];
    for (let to = "", i = 0; i < 30; i++) {
      const u = `https://api.upbit.com/v1/candles/days?market=KRW-BTC&count=200${to ? "&to=" + to : ""}`;
      let r = await fetch(u, NV);
      if (r.status === 429) { await new Promise((f) => setTimeout(f, 1100)); r = await fetch(u, NV); }  // 초당 횟수 제한이면 1초 쉬고 한 번 더
      if (!r.ok) break;
      const L = await r.json();
      B.push(...L);
      if (L.length < 200) break;
      to = L.at(-1).candle_date_time_utc + "Z";
    }
    for (const x of B.reverse()) add(x.candle_date_time_kst.slice(0, 10).replace(/-/g, ""), x.opening_price, x.high_price, x.low_price, x.trade_price, x.candle_acc_trade_volume);
  } else if (fx) {
    const r = await fetch(`https://api.stock.naver.com/chart/foreign/${ix ? "index/" + code : "item/" + code.replace(/\.$/, "")}/day?startDateTime=${from}0000&endDateTime=${ymd(now)}0000`, NV);
    if (!r.ok) return J({ err: "가격 없음" }, 404);
    for (const x of await r.json()) add(String(x.localDate), x.openPrice, x.highPrice, x.lowPrice, x.closePrice, x.accumulatedTradingVolume);
  } else {
    const r = await fetch(`https://api.finance.naver.com/siseJson.naver?symbol=${code}&requestType=1&startTime=${from}&endTime=${ymd(now)}&timeframe=day`, NV);
    for (const m of (await r.text()).matchAll(/\["(\d{8})",\s*([\d.]+),\s*([\d.]+),\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)/g)) add(m[1], m[2], m[3], m[4], m[5], m[6]);
  }
  return o.t.length ? J(o, 200, 300) : J({ err: "가격 없음" }, 404);
}
// 종목 찾기 — /pxq?q=이름 (네이버 자동 완성: 한국 주식·국내 지수 + 해외 주식). 해외는 code = 네이버 해외 코드, tk = 티커, idx = 가격에 소수점
async function pxq(q) {
  if (!q.trim()) return J([]);
  const r = await fetch(`https://ac.stock.naver.com/ac?q=${encodeURIComponent(q.trim().slice(0, 30))}&target=stock,index`, NV);
  const kr = (x) => x.nationCode === "KOR" || (x.category === "index" && /^\/domestic\//.test(x.url || ""));
  const L = ((await r.json()).items || []).filter((x) => kr(x) || (x.category === "stock" && x.reutersCode));
  return J(L.slice(0, 12).map((x) => ({ code: kr(x) ? x.code : x.reutersCode.includes(".") ? x.reutersCode : x.reutersCode + ".", tk: x.code, name: x.name, type: x.typeName, idx: x.category === "index" || !kr(x) })), 200, 60);
}

// 📋 내 차트 투자정보 — 내 종목이 아닌 종목도 (사용자 12/14 "차트에서 조회할 수 있는 종목은 다") — /pxi/<코드>
//   한국 = 네이버 종합(시총·외인소진율·52주·배당·같은 업종 회사) + 와이즈리포트 연간 표 (실적 5년 + 추정 3년, collector/kr_stock.py wise_annual 과 같은 표)
//          + 같은 업종 회사마다 PER·추정 PER·PBR (네이버) · 해외 = 네이버 해외 종목 기본 (지난 실적 기준 PER·EPS·PBR·BPS·배당, 예상치 없음)
const WISE = "https://navercomp.wisereport.co.kr/v2/company";
const nNum = (s) => { const v = parseFloat(String(s ?? "").replace(/[^\d.-]/g, "")); return Number.isFinite(v) ? v : null; };
const nTi = (L) => Object.fromEntries((L || []).map((x) => [x.code, x.value]));
export const capOf = (s) => { const m = String(s ?? "").replace(/,/g, "").match(/^\s*(?:([\d.]+)조)?\s*(?:([\d.]+)억)?/), v = m ? (+m[1] || 0) * 1e12 + (+m[2] || 0) * 1e8 : 0; return v > 0 ? v : null; };  // 네이버 시총 '39조 1,234억' → 원
// 자사주 비중 (사용자 12/15) = 와이즈리포트 '주요주주' 표의 '자사주' 줄 (주식 수 · %) — 줄이 없으면 주주 표가 있을 때만 0
export const tsyOf = (page) => {
  const m = page.match(/title="자사주"[\s\S]{0,600}?>([\d,]+)<\/td>\s*<td[^>]*>([\d.]+)<\/td>/);
  return m ? { tsy: nNum(m[2]), tsyN: nNum(m[1]) } : { tsy: /p_sJJ\d/.test(page) ? 0 : null };
};
export async function pxi(code, only) {
  if (/^[A-Z0-9]{6}$/.test(code)) {
    const pg = `${WISE}/c1010001.aspx?cmp_cd=${code}`;
    if (only === "tsy") return J(tsyOf(await fetch(pg, NV).then((r) => r.text()).catch(() => "")), 200, 600);  // 내 종목은 나머지를 이미 갖고 있어 자사주만
    const [ig, page] = await Promise.all([fetch(`https://m.stock.naver.com/api/stock/${code}/integration`, NV).then((r) => r.json()), fetch(pg, NV).then((r) => r.text()).catch(() => "")]);
    const t = nTi(ig.totalInfos), o = { kr: 1, ...tsyOf(page), capT: t.marketValue, me: { per: nNum(t.per), fper: nNum(t.cnsPer), pbr: nNum(t.pbr), cap: capOf(t.marketValue) }, frgn: nNum(t.foreignRate), hi: nNum(t.highPriceOf52Weeks), lo: nNum(t.lowPriceOf52Weeks), dps: nNum(t.dividend), dy: nNum(t.dividendYieldRatio),
      wics: page.match(/WICS\s*:\s*([^<]+)/)?.[1].trim() || "", secPer: nNum(page.match(/업종PER\s*<b[^>]*>([^<]+)/)?.[1]), ann: [] };
    const enc = page.match(/encparam\s*:\s*'([^']+)'/)?.[1];
    if (enc) {
      const h = await (await fetch(`${WISE}/ajax/cF1001.aspx?cmp_cd=${code}&fin_typ=0&freq_typ=Y&extY=0&extQ=0&encparam=${encodeURIComponent(enc)}`, { headers: { ...NV.headers, referer: pg } })).text();
      const ys = [];
      for (const m of h.matchAll(/(\d{4})\/\d{2}(\(E\))?/g)) { if (ys.some((y) => y[0] === +m[1])) break; ys.push([+m[1], !!m[2]]); }  // 머리글 칸 = 처음 한 바퀴
      const row = (lab) => { const m = h.match(new RegExp(`<th[^>]*>\\s*${lab}[^<]*</th>([\\s\\S]*?)</tr>`)); return m ? [...m[1].matchAll(/title="([^"]*)"/g)].map((x) => nNum(x[1])) : []; };
      const K = { eps: "EPS", bps: "BPS", dps: "현금DPS", payout: "현금배당성향", sales: "매출액", op: "영업이익", ni: "당기순이익\\(지배\\)", per: "PER", pbr: "PBR", roe: "ROE" }, V = Object.entries(K).map(([k, lab]) => [k, row(lab)]);  // 매출액~ROE 는 🧮 컨센서스 탭 (내 종목이 아닌 종목, 12/25)
      o.ann = ys.map(([year, estimate], i) => ({ year, estimate, ...Object.fromEntries(V.map(([k, a]) => [k, a[i] ?? null])) }));
    }
    o.peers = await Promise.all((ig.industryCompareInfo || []).filter((x) => x.itemCode && x.itemCode !== code).slice(0, 6).map(async (x) => {
      try { const u = nTi((await (await fetch(`https://m.stock.naver.com/api/stock/${x.itemCode}/integration`, NV)).json()).totalInfos); return { code: x.itemCode, name: x.stockName, per: nNum(u.per), fper: nNum(u.cnsPer), pbr: nNum(u.pbr), cap: capOf(u.marketValue) }; } catch { return { code: x.itemCode, name: x.stockName }; }
    }));
    return J(o, 200, 600);
  }
  if (!/^[A-Za-z0-9]{1,10}\.[A-Za-z]{0,3}$/.test(code)) return J({ err: "잘못된 코드" }, 400);
  const b = await (await fetch(`https://api.stock.naver.com/stock/${code.replace(/\.$/, "")}/basic`, NV)).json(), t = nTi(b.stockItemTotalInfos);
  const capW = nNum(b.marketValueKrwRaw), capL = capOf(t.marketValue);  // fxr = 그 나라 돈 1 = 몇 원 (시총 원화 ÷ 시총 현지 돈) — 주당 값 옆 (약 ○원) 에 씀 (사용자 12/19 일본 종목)
  return J({ fx: 1, cur: b.currencyType?.code || "", fxr: capW && capL ? capW / capL : null, capT: t.marketValue, capW, per: nNum(t.per), eps: nNum(t.eps), pbr: nNum(t.pbr), bps: nNum(t.bps), dps: nNum(t.dividend), dy: nNum(t.dividendYieldRatio),
    hi: nNum(t.highPriceOf52Weeks), lo: nNum(t.lowPriceOf52Weeks), ind: t.industryGroupKor || "" }, 200, 600);
}

// 📄 받아 적은 원문: 저장소엔 암호 파일(site/data/irnote/<이름>.bin, tools/irnote_seal.mjs)만 있고,
// 로그인한 사람만 /irnote/<이름> 으로 풀어 본다. 열쇠는 Cloudflare 환경 변수 IRNOTE_KEY (코드·저장소에 없음).
// ✏️ 내 차트에 그은 선을 서버에도 저장 (사용자 11/28 "긋고 나면 계속 저장해 줘 — 업데이트 뒤 초기화돼서 불편") — 비밀번호를 넣은 사람만.
//   Cloudflare KV 를 DRAW 라는 이름으로 연결해야 켜짐 (없으면 {off} → 화면은 그 기기에만 저장). 값 = {열쇠: {v, t 밀리초}}, 열쇠마다 더 새것(t)이 이김.
export async function drawSync(ctx) {
  const kv = ctx.env.DRAW;
  if (!kv) return J({ off: 1 });
  const cur = JSON.parse((await kv.get("all")) || "{}");
  if (ctx.request.method !== "PUT") return J(cur);
  const txt = await ctx.request.text();
  if (txt.length > 2e6) return J({ err: "너무 큼" }, 413);
  let n = 0;
  for (const [k, x] of Object.entries(JSON.parse(txt) || {})) if (/^draw:[\w.^=-]{1,24}$/.test(k) && x && +x.t > (cur[k]?.t || 0)) { cur[k] = { v: x.v, t: +x.t }; n++; }
  if (n) await kv.put("all", JSON.stringify(cur));
  return J({ ok: 1, n });
}
// 암호 파일 하나를 풀어 글로 돌려줌 — 실패하면 [상태 코드, 이유] 를 던짐
async function unseal(ctx, name) {
  const k = ctx.env.IRNOTE_KEY;
  if (!k) throw [503, "원문 열쇠(IRNOTE_KEY)가 Cloudflare 에 아직 없어요."];
  if (!/^[\w-]+$/.test(name)) throw [400, "잘못된 이름이에요."];
  const u = new URL(`/data/irnote/${name}.bin`, ctx.request.url);
  const r = await serveSite({ ...ctx, request: new Request(u), next: (req) => ctx.next(req || new Request(u)) });
  if (!r.ok) throw [404, "원문 파일이 없어요."];
  const b = new Uint8Array(await r.arrayBuffer());
  try {
    const key = await crypto.subtle.importKey("raw", Uint8Array.from(atob(k.trim()), (c) => c.charCodeAt(0)), "AES-GCM", false, ["decrypt"]);
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: b.slice(0, 12) }, key, b.slice(12)));
  } catch {
    throw [500, "원문을 풀지 못했어요 (열쇠가 달라요)."];
  }
}
async function irnote(ctx, name) {
  const H = { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" };
  try { return new Response(await unseal(ctx, name), { headers: H }); }
  catch (e) { return new Response(e[1] || "원문을 풀지 못했어요.", { status: e[0] || 500, headers: H }); }
}

// 🧓 버핏 서한에 물어보기 (사용자 12/9) — 화면이 고른 서한 조각 번호(refs) + 우리 자료(facts) + 질문(q) → Claude 답을 그대로 흘려보냄 (SSE)
// 서한 원문 = 암호 파일 site/data/irnote/bf-연도.bin (tools/buffett_build.py, 조각 사이 = BF_SEP) · 열쇠 = Cloudflare 환경 변수 ANTHROPIC_API_KEY (코드·저장소에 없음)
// npm 빌드가 없는 Pages Functions 라 SDK 대신 fetch 로 /v1/messages 를 부름
const BF_SEP = "\n\n⁂\n\n";
const BF_SYS = `당신은 워런 버핏의 버크셔 해서웨이 주주서한(1977~2024)을 깊이 읽은 도우미입니다. 사용자는 육아로 바쁜 한국 개인 투자자예요.
- <letters> 안의 서한 조각과 <stock> 안의 우리 사이트 숫자만 근거로, 버핏의 원칙에 비춰 이 종목을 점검해 주세요. 조각에 없는 버핏의 말을 지어내지 마세요.
- 매수·매도·비중 추천이나 목표가는 말하지 마세요. '버핏이라면 이런 걸 물었을 것'처럼 점검과 질문으로 써 주세요.
- 쉬운 한국어로. 맨 위에 🐣 로 시작하는 핵심 3줄, 그다음 원칙별 점검 (✅ 맞음 · ⚠ 걸림 · ❓ 자료 부족), 그다음 '버핏이라면 물었을 질문' 3개.
- 서한을 근거로 쓴 문장 끝에는 [연도] 를 붙이고, 우리 숫자를 쓴 문장은 (우리 자료), 당신의 해석은 (해석) 이라고 적어 주세요. 영어 원문은 한 번에 15단어 넘게 옮기지 마세요.
- 자료가 없거나 이상해 보이면 (예: 적정가가 지금 가격과 너무 다름) 그렇다고 말해 주세요.`;
async function buffett(ctx) {
  const key = ctx.env.ANTHROPIC_API_KEY;
  if (!key) return J({ err: "Cloudflare 에 ANTHROPIC_API_KEY 가 아직 없어요 (Pages → 설정 → 환경 변수에 넣어 주세요)." }, 503);
  let b;
  try { b = await ctx.request.json(); } catch { return J({ err: "잘못된 요청" }, 400); }
  const q = String(b.q || "").slice(0, 600), facts = String(b.facts || "").slice(0, 8000), name = String(b.name || "").slice(0, 60);
  const refs = (Array.isArray(b.refs) ? b.refs : []).filter((r) => Number.isInteger(r?.[0]) && r[0] >= 1977 && r[0] < 2100 && Number.isInteger(r[1]) && r[1] >= 0 && r[1] < 1000).slice(0, 30);
  const years = [...new Set(refs.map((r) => r[0]))].slice(0, 14), text = {};
  for (const y of years) { try { text[y] = (await unseal(ctx, `bf-${y}`)).split(BF_SEP); } catch (_) { /* 그해 암호 파일이 없으면 뺌 (12/9: 서한 원문은 아직 PC 에만) */ } }
  const parts = refs.filter((r) => text[r[0]]?.[r[1]]).map((r) => `[${r[0]}]\n${text[r[0]][r[1]]}`);
  if (!parts.length) parts.push("(서한 조각을 서버에 아직 올리지 않았어요. 서한 내용은 당신이 확실히 아는 것만, 연도를 모르면 연도 없이 쓰고, 답 맨 위에 '서한 원문 조각 없이 쓴 답'이라고 밝혀 주세요.)");
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2026-10-21", "anthropic-beta": "server-side-fallback-2026-07-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: "claude-opus-5-5", max_tokens: 8000, stream: true, fallbacks: "default", output_config: { effort: "medium" }, system: BF_SYS,
      messages: [{ role: "user", content: `<letters>\n${parts.join("\n\n---\n\n")}\n</letters>\n\n<stock name="${name.replace(/"/g, "")}">\n${facts}\n</stock>\n\n질문: ${q || "버핏의 원칙으로 보면 이 회사를 어떻게 점검할 수 있을까요?"}` }],
    }),
  });
  if (!r.ok) return J({ err: `Claude 응답 오류 ${r.status}`, detail: (await r.text()).slice(0, 300) }, 502);
  return new Response(r.body, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store" } });
}

export async function onRequest(ctx) {
  // 접속 점검용 (보유종목 정보 없음): 휴대폰이 서버에 닿는지 확인
  if (new URL(ctx.request.url).pathname === "/check") {
    return new Response(
      `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>점검</title></head>
<body style="font:16px system-ui;padding:16px;word-break:break-all"><h3>접속 점검</h3><pre id="o">확인 중…</pre>
<p><a href="/?t=${Date.now()}" style="font-size:20px">👉 대시보드 열기</a></p>
<script>(async()=>{const o=document.getElementById('o');let s='';
try{const r=await fetch('/?t='+Date.now(),{cache:'no-store',credentials:'include'});const t=await r.text();s+='첫 화면 응답: '+r.status+' / 길이 '+t.length+' / 비밀번호칸 '+(t.includes('type="password"'))+'\\n';}catch(e){s+='첫 화면 오류: '+e+'\\n';}
try{const g=navigator.serviceWorker?await navigator.serviceWorker.getRegistrations():[];s+='서비스워커: '+g.length+'개\\n';}catch(e){s+='서비스워커 확인 실패\\n';}
s+='쿠키 사용: '+navigator.cookieEnabled+'\\n';o.textContent=s;})();</script></body></html>`,
      { status: 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } }
    );
  }
  if (new URL(ctx.request.url).pathname === "/ping-files") {
    // 공개돼도 괜찮은 파일(아이콘·화면 틀)이 실제로 올라가 있는지만 확인
    const out = [];
    // ✏️ 내 차트: 이 서버에서 네이버가 열리는지 (공개 시세의 개수만 — 로그인 없이 확인하려고)
    for (const [label, f] of [["/px 한국 일봉", () => px("005930")], ["/px 해외 일봉", () => px("NVDA.O")], ["/px 해외 지수", () => px(".INX")], ["/pxq 검색", () => pxq("삼성전자")], ["/pxi 투자정보", () => pxi("006110")]]) {
      try { const r = await f(), d = await r.json(); out.push(`${label} → ${r.status} (${d.t ? d.t.length + "봉" : Array.isArray(d) ? d.length + "개" : d.ann ? `${d.ann.length}년 · 같은 업종 ${d.peers?.length}곳 · 자사주 ${d.tsy}%` : d.err})`); } catch (_) { out.push(`${label} → 네이버 응답 없음`); }
    }
    for (const p of ["/", "/icon.svg", "/style.css", "/app.js", "/draw.js", "/fv.js", "/cons.js"]) {  // app.js 는 글자 수만 (배포가 됐는지 Claude 가 로그인 없이 확인)
      const fake = { ...ctx, request: new Request(new URL(p, ctx.request.url), { method: "GET" }),
        next: (req) => ctx.next(req || new Request(new URL(p, ctx.request.url))) };
      const r = await serveSite(fake);
      const body = await r.text();
      out.push(`${p} → ${r.status} (${body.length}자${body.includes("밸류 신호등") ? ", 화면 틀 확인" : ""})`);
    }
    return new Response(out.join("\n"), { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  }
  if (new URL(ctx.request.url).pathname === "/ping") {
    const h = ctx.request.headers;
    const cf = ctx.request.cf || {};
    return new Response(
      `OK - 서버에 잘 닿았어요\n시각: ${new Date().toISOString()}\n데이터센터: ${cf.colo || "?"}\n통신사: ${cf.asOrganization || "?"}\nHTTP: ${cf.httpProtocol || "?"}\n브라우저: ${h.get("user-agent") || "?"}\n`,
      { status: 200, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } }
    );
  }
  const pw = ctx.env.SITE_PASSWORD || ctx.env.SITE_Password || ctx.env.site_password;
  if (!pw) return page("관리자 설정 필요: Cloudflare 에 SITE_PASSWORD 가 없어요.");
  const good = await token(pw);
  const cookie = ctx.request.headers.get("cookie") || "";
  if (cookie.split(/;\s*/).includes(`${COOKIE}=${good}`)) {
    const path = new URL(ctx.request.url).pathname;
    if (path.startsWith("/irnote/")) return irnote(ctx, path.slice(8));
    if (path === "/draw-sync") { try { return await drawSync(ctx); } catch { return J({ err: "저장 실패" }, 500); } }
    if (path === "/buffett" && ctx.request.method === "POST") { try { return await buffett(ctx); } catch { return J({ err: "버핏 서한 묻기 실패" }, 500); } }
    try {
      if (path.startsWith("/px/")) return await px(path.slice(4));
      if (path === "/pxq") return await pxq(new URL(ctx.request.url).searchParams.get("q") || "");
      if (path.startsWith("/pxi/")) return await pxi(decodeURIComponent(path.slice(5)), new URL(ctx.request.url).searchParams.get("q"));
    } catch { return J({ err: "네이버 응답 없음" }, 502); }
    const res = await serveSite(ctx);
    const out = new Response(res.body, res);
    out.headers.set("cache-control", "private, no-cache");
    return out;
  }
  if (ctx.request.method === "POST") {
    const form = await ctx.request.formData().catch(() => null);  // 로그인 전 다른 모양 POST (예: /buffett) 는 비밀번호 화면으로
    if (form && (form.get("pw") || "") === pw) {
      const url = new URL(ctx.request.url);
      return new Response(null, {
        status: 303,
        headers: {
          location: url.pathname + url.search,
          "set-cookie": `${COOKIE}=${good}; Max-Age=${DAYS * 86400}; Path=/; HttpOnly; Secure; SameSite=Lax`,
        },
      });
    }
    await new Promise((r) => setTimeout(r, 800));
    return page("비밀번호가 달라요.");
  }
  return page("");
}
