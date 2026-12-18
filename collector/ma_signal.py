"""📶 차트 신호 — 이동평균선 신호를 중요한 순서로 (사용자 2026-12-02 "보유 종목이 가장 우선 → 관심·공동 → 나머지는 업종 시총판 종목 중 큰 신호만").
정배열(5>20>50>100>200일선)이 막 갖춰짐·역배열 · 200일선 돌파·이탈 (미국은 더 중요) · 50/200·20/50·5/20 골든·데드크로스 · 100일선(≈20주선) 회복·이탈 ·
내려가던 50일선·20일선이 고개를 듦 · 곧 정배열 — 점수 = 중요도 − 지난 날 수 (최근일수록 큼). 지지·저항은 사용자가 직접 봄 (계산 안 함).
한국 = 네이버 일봉 (sector_rank.closes) · 미국 = 야후 (board.us_ohlcv) → site/data/ma_signals.json · scan.yml 의 board.py 가 업종 시총 순위 다음에 부름.
  python collector/ma_signal.py [--test]"""
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

import numpy as np
import pandas as pd
import requests

from common import DATA, load_yaml, now_kst, read_json, write_json
from compute import weekly_close
from bigtech import rsi_s
from patterns import _cup, _dtl, _ihs, _prior, _prior_sig, _round, _rsidiv, _wbot

MAS = (5, 20, 50, 100, 200)
OTHER_MIN = 92  # 우리 종목이 아닌 업종 시총판 종목은 이 점수 이상만 (정배열·역배열 막 완성 · 200일선 돌파·이탈 1일 안 · 50/200 교차) — 84 로는 하루 54곳이라 너무 많았음
# (열쇠, 기본 점수, 날마다 빼는 점수, 며칠 안까지) — 사용자 말 + 큰손들이 보는 순서: 추세가 확정되는 신호 → 장기선 → 중기 교차 → 짧은 교차
RULE = {"align": (100, 4, 5), "rev": (100, 4, 5), "p200": (96, 4, 5), "x50_200": (92, 2, 10), "x20_50": (84, 3, 5), "p100": (78, 3, 5),
        "turn50": (72, 3, 5), "turn20": (64, 3, 5), "near": (60, 0, 0), "x5_20": (50, 5, 3),
        # 차트 모양 (사용자 12/3 "역헤드앤숄더·헤드앤숄더도 신호로 · 컵앤핸들은 주봉으로"): 목선 돌파·이탈 = 큰 신호, 만드는 중 = 참고 · 업종 종목도 돌파·이탈(SHAPE)은 점수와 상관없이 보여 줌 (12/3 에 320곳 중 7곳)
        "ihs": (90, 3, 5), "hs": (90, 3, 5), "cup": (88, 1, 14), "ihsf": (58, 0, 0), "hsf": (58, 0, 0), "cupf": (56, 0, 0),
        # 사용자 12/4 코스피 그림: 하락 추세선(쐐기 윗선) 돌파 = 큰 신호 · 닿음 = 참고 · RSI 다이버전스 = 중간 (저점·고점이 확정된 날부터 10일, 좌우 3일을 봐야 해서 빨라도 3일 뒤) — 업종 종목엔 안 띄움 (우리 종목만)
        "dtl": (90, 3, 5), "dtlf": (58, 0, 0), "rdiv": (76, 2, 10), "rdivb": (76, 2, 10),
        # 긴 흐름 — 주봉(w)·월봉(m) (사용자 12/5 그림 5장: 치폴레·디즈니 월봉 하락 채널·수렴 윗선 돌파 · 옴니콤 주봉 둥근 바닥 · 엔비디아 주봉 상승 추세선 이탈 + 200주선(침체 방어선) + 주봉 RSI 30 + 전고점 지지)
        #   셋째 값 = 그 봉으로 몇 개 전까지 · 업종 종목엔 안 띄움 (전부 OTHER_MIN 아래 · 업종 종목은 일봉을 800일만 받아 200주선도 없음)
        "wdtl": (88, 0.6, 6), "wutl": (88, 0.6, 6), "mdtl": (90, 0.5, 2), "mutl": (90, 0.5, 2), "wdtlf": (57, 0, 0), "wutlf": (57, 0, 0), "mdtlf": (59, 0, 0), "mutlf": (59, 0, 0),
        "w200": (90, 1, 3), "w200t": (74, 0, 0), "wrsi": (74, 1, 3), "pbrk": (88, 1, 0), "ptest": (60, 0, 0), "plost": (78, 0, 0), "rnd": (88, 1, 0), "rndf": (58, 0, 0),
        # 🌕 올타임하이 (사용자 12/5 지니언스 월봉 글: "월봉 저항선 미리 체크 제일 중요 · 뚫기 전에 · 미리 신호") — 바로 아래 = 86 − 남은 % (15% 안) · 막 넘음 = 20거래일 안 · 업종 종목도 띄움 (SHAPE 처럼)
        "athf": (86, 0, 0), "ath": (90, 1, 20),
        # 사용자 12/10 🐒 그림 4장 (로블록스 주봉 W · 유니티 월봉 둥근 바닥 + 가로 저항선 · 디즈니 월봉 수렴 + 가로선 · 에어비앤비 3년 컵 + 손잡이) "우리 차트 신호에서도 추세선·W·컵위드핸들·저항선 표시":
        #   W 바닥(쌍바닥·세 번 다진 바닥) 목선 돌파 (주봉 3주 안) · 월봉 컵앤핸들 (2달 안 · 주봉 컵이 못 잡는 몇 년짜리) · 최근 4년 월봉 저항선 (올타임하이가 아닌 가로선 · 7% 안 아래 / 넘은 지 20거래일 안)
        "wbot": (88, 0.6, 3), "wbotf": (57, 0, 0), "mcup": (88, 0.5, 2), "mcupf": (57, 0, 0), "mresf": (80, 0, 0), "mres": (88, 1, 20),
        # 사용자 12/11 캐터필러 주봉 그림 "헤드앤숄더도 중요! 꼭 체크" — 주봉 가로 목선 (8주 안 = 두 달) · 유니티 월봉 '상장 후 첫 흑자 (턴어라운드) 11/5' "흑자전환도 저렇게 표시" — 발표 뒤 65거래일 (다음 실적 전까지)
        "whs": (90, 0.4, 8), "wihs": (90, 0.4, 8), "whsf": (58, 0, 0), "wihsf": (58, 0, 0), "turnp": (86, 0.25, 65),
        # 🧲 일봉 눌림 (사용자 12/13 그림 '눌림매매(지지매매)' + 책 '추세에 올라타는 가장 좋은 길 = 되돌림 뒤' — "직장인이라 일봉 기준 눌림 나오면 꼭 언급 · 강조 음영"):
        #   dpb = 박스 윗선 돌파 → 더 오름 → 그 윗선으로 되돌아옴 (10일 안) · pb20·pb50 = 오르는 추세 속 20일선·50일선까지 되돌림 (5일 안)
        "dpb": (88, 1, 10), "pb20": (72, 2, 5), "pb50": (76, 2, 5),
        # 사용자 12/15 그림 '눌림매매 잘하는 방법' (@going_tothe_moon) ④ 기대감 유지되는 거래대금 터진 종목 ⑦ 기준봉(장대양봉) 중심선 = 무난한 자리 — 닿은 지 5일 안
        "kbar": (80, 2, 5),
        # 🔁 200일선 재도전 (사용자 12/16 한국피아이엠 일봉 "알고도 놓침 — 200일선 깨지고 폭락 · 저항 두들기고 또 밀림 · 몇 달 지지부진 · RSI 저점 높임 → 거래량 터지며 200일선 돌파 → 눌림 → 한 번 더.
        #   돌파 전 자리를 미리 · 돌파하면 꼭 언급 · 눌림 = 두 번째 기회") — 돌파 15일 안 · 돌파 뒤 눌림 · 준비 = 200일선 −10% 안 · 업종 종목도 띄움
        "r200": (95, 1, 15), "r200pb": (90, 0, 0), "r200f": (84, 0, 0),
        # 🌱 정배열 첫 눌림 (사용자 12/17 눌림·돌파 매매 고수 글 "정배열 초입을 모아 두기 · 역배열보다 정배열 우선 · 정배열의 첫 눌림(20일선 근처)") — 닿은 지 5일 안
        "apb": (92, 2, 5)}
PB = ("dpb", "pb20", "pb50", "kbar", "apb")
AL0 = 20  # 🌱 정배열 초입 = 20·50·100·200일선이 줄 선 지 20거래일(약 한 달) 안 — 업종 시총판 종목도 이 안이면 줄에 남김
R2 = ("r200", "r200pb", "r200f")
# 바닥에서 돌아서는 모양 (사용자 12/18 나스닥100 역헤드앤숄더·브로드컴 하락 채널 돌파 "이런 것도 알려 줘") → 🔔 새 소식 (pbl 기록)
BOT = ("ihs", "wihs", "dtl", "wdtl", "mdtl")
VOLK = ("p200", "p100", "x50_200", "align", "ihs", "dtl", "ath", "mres")  # 일봉 돌파 신호 — 그날 거래량이 터졌는지 같이 적음 (사용자 12/16 "차트 모양 보여줄 때 거래량 터졌는지도 체크")
# 차트만 보는 종목 (보유·관심·공동이 아니라 실적·적정주가 카드는 없고 📶 차트 신호 탭에만) — 그림을 또 받으면 여기에 한 줄 추가 (티커, 이름, 시장, 전달받은 글·그림 메모)
EXTRA = [("RBLX", "로블록스", "US", "12/10 전달 그림 (주봉): 바닥을 세 번 찍고(W) 200주선 위로 올라선 자리에 동그라미 — '10대 대표 게임 · AI로 비용 절감 + 광고' · 12/12 일봉: 200일선·240일선 위로 올라선 자리에 동그라미"),
         ("U", "유니티", "US", "12/10 전달 그림 (월봉): 4년 둥근 바닥 뒤 가로 저항선(약 51.7) 위로 올라선 자리에 동그라미 — '게임엔진 + 광고 · AI발 비용 절감'"),
         ("ABNB", "에어비앤비", "US", "12/10 전달 그림 (주봉): 3년짜리 컵 + 손잡이 — '여행·숙박 대표 · 여행주 중 실적 1위' · 12/12 다시: '유가가 내리면 가장 민감한 건 여행주 — 27년엔 에어비앤비가 가장 유리 (지정학 충격이 없다는 전제)'"),
         ("CAT", "캐터필러", "US", "12/11 전달 그림 (주봉): 헤드앤숄더 — 가로 목선(약 785) 아래로 내려온 뒤 27년까지 500~600 사이에서 옆으로 기는 흐름을 그려 둠 — '인프라 대장 · 데이터센터 + 전력 발전기'")]
SHAPE = ("ihs", "hs", "cup", "wihs", "whs")
ATH = ("ath", "athf")


def _ath(mb, c, look=RULE["ath"][2], near=0.15):
    """🌕 월봉 저항선 = 월봉 고가로 가장 높았던 자리 (최근 3달 빼고 · 6달 넘게 지남 · 그 뒤 20% 넘게 빠진 적 있음 = '의미 있는' 고점, 계속 오르는 중인 종목은 빼려고).
    mb = 월봉 DataFrame {h 고가, l 저가} (마지막 = 이번 달) · c = 일봉 종가 → (kind 'f' 15% 안 아래 / 'brk' 종가가 막 넘음, R, R 의 달, 막 넘은 지 며칠, 그 뒤 최저) 또는 None."""
    h, lo = mb["h"].values.astype(float), mb["l"].values.astype(float)
    n = len(h)
    if n < 24:
        return None
    j = int(h[:n - 3].argmax())
    R, low = h[j], lo[j + 1:].min()
    if n - 1 - j < 6 or low > R * 0.8:
        return None
    v = c.values
    if v[-1] > R:
        k = next((i for i in range(1, min(look + 1, len(v))) if v[-1 - i] <= R), None)  # 오늘부터 거슬러 처음으로 저항선 아래였던 날 = 그 다음 날 넘음
        return ("brk", R, mb.index[j], k - 1, low) if k else None
    return ("f", R, mb.index[j], 0, low) if R / v[-1] - 1 <= near else None  # 15% 안 = 미리 알림 (사용자 "뚫기 전에 미리 신호") — 지니언스는 11/초 약 11% 아래였음


def _dpb(v, T, look=RULE["dpb"][2]):
    """🧲 돌파 뒤 눌림 (12/13 그림: 박스(매집) 윗선 돌파 → 더 오름 → 그 윗선 근처로 되돌아옴 = '첫 번째 눌림 구간') — 일봉 종가.
    윗선 = patterns._prior 를 일봉에 (좌우 13일 최고 · 그 앞 104일보다 높음 · 13일 넘게 못 넘음) · 넘은 지 120일 안 · 넘은 뒤 6%+ 더 오름 → 윗선 +3% 안으로 내려옴 (look 일 안 · 그 뒤 다시 6% 위로 안 감).
    넘은 뒤 종가가 윗선 −3% 아래로 간 적 있으면 (가짜 돌파) 뺌. → (R, 윗선 날 j, 돌파 날 b, 몇 번째 눌림 n, 닿은 날 e) | None"""
    for j, b, R in sorted(_prior(v, T), key=lambda p: -p[1]):  # 가장 최근에 넘은 윗선부터
        if T - b > 120 or v[b:T + 1].min() < R * 0.97:
            continue
        n, armed, e = 0, False, None
        for i in range(b, T + 1):
            if v[i] >= R * 1.06:
                armed = True
            elif armed and v[i] <= R * 1.03:
                n, armed, e = n + 1, False, i
        if e is not None and not armed and T - e <= look:
            return R, j, b, n, e
    return None


def _mapb(v, m, T, look=RULE["pb20"][2]):
    """🧲 오르는 추세 속 되돌림 (12/13 같은 글 · 책) — 50일선 > 200일선 · 그 선이 10일 전보다 높음 (20일선이면 20일선 > 50일선) ·
    닿기 전 15일 안 가장 높은 종가가 그때 선보다 8%+ 위 → 지금 종가가 선의 −2~+2% (닿은 지 look 일 안). 20일선 → 50일선 순서로 하나만. → (선, 닿은 날 e, 고점 날 h) | None"""
    if 200 not in m or not m[50].iloc[-1] > m[200].iloc[-1]:
        return None
    for n in (20, 50):
        a = m[n].values
        near = lambda i: a[i] * 0.98 <= v[i] <= a[i] * 1.02  # noqa: E731
        if not near(T) or (n == 20 and not a[T] > m[50].values[T]):
            continue
        e = T
        while e > 16 and near(e - 1):
            e -= 1
        h = e - 15 + int(v[e - 15:e].argmax())
        if T - e <= look and a[e] > a[e - 10] and v[h] >= a[h] * 1.08:
            return n, e, h
    return None


def _apb(v, a, n4, T, look=RULE["apb"][2]):
    """🌱 정배열 첫 눌림 (12/17) — a = 20일선 · n4 = 20>50>100>200일선이 줄 선 지 며칠 (5일선은 뺌: 눌리면 5일선이 먼저 20일선 아래로 가서 '정배열'이 끊겨 보임).
    줄 선 뒤로 종가가 20일선보다 5%+ 위로 감 → 처음으로 20일선 +2% 안으로 내려옴 (닿은 지 look 일 안 · 두 번째 닿음·다시 5% 위로 감 = 끝) · 지금 20일선 −3% 위. → (닿은 날 e, 그 앞 최고 종가 날 h) | None"""
    if not 1 <= n4 <= 120:
        return None
    s, n, armed, e = T - n4 + 1, 0, False, None
    for i in range(s, T + 1):
        if v[i] >= a[i] * 1.05:
            armed = True
        elif armed and v[i] <= a[i] * 1.02:
            n, armed, e = n + 1, False, e if n else i
    if n != 1 or armed or T - e > look or v[T] < a[T] * 0.97:
        return None
    return e, s + int(v[s:e].argmax())


def _kbar(df, T, us=False, look=15):
    """🧲 기준봉 중심선 눌림 (12/15 그림 ④·⑦ + ② 음봉·기다림) — df = 일봉 {o 시가, c 종가, v 거래량}, c 와 같은 날짜.
    기준봉 = 최근 look 일 안 · 전날보다 +7% (미국 +5%) 넘게 오른 양봉 · 거래량 20일 평균의 3배 넘음 → 그 뒤 종가가 기준봉 시가 아래로 간 적 없음 (기대감 유지) ·
    지금 종가가 몸통 가운데 (시가+종가)/2 의 ±3% · 최근 3일 평균 거래량이 기준봉 날의 절반 아래 (조용한 눌림). 가장 최근 기준봉만 → (b, 가운데, 닿은 날 e, 3일 거래량 ÷ 기준봉, 그 뒤 최고 종가) | None"""
    o, c, v = df["o"].values, df["c"].values, df["v"].values
    for b in range(T - 2, max(T - look, 21) - 1, -1):
        avg = v[b - 20:b].mean()
        if not (c[b] > o[b] and c[b] >= c[b - 1] * (1.05 if us else 1.07) and avg > 0 and v[b] >= 3 * avg):
            continue
        mid, q = (o[b] + c[b]) / 2, v[T - 2:T + 1].mean() / v[b]
        near = lambda i: mid * 0.97 <= c[i] <= mid * 1.03  # noqa: E731
        if c[b + 1:T + 1].min() < o[b] or not near(T) or q > 0.5:  # 가장 최근 기준봉이 깨졌거나 아직 그 자리가 아니면 옛날 것은 안 봄
            return None
        e = T
        while e > b + 1 and near(e - 1):
            e -= 1
        return b, mid, e, q, float(c[b:T + 1].max())
    return None


def _rsi_app(c, n=14):
    """증권사 앱 RSI — 14일 오른 폭·내린 폭의 단순 평균 (와일더보다 더 출렁임: 한국피아이엠 26.07 앱식 15 ↔ 와일더 30). 사용자 12/16 "RSI 이렇게 쓰는 게 맞나"."""
    d = c.diff()
    u, w = d.clip(lower=0).rolling(n).mean(), (-d.clip(upper=0)).rolling(n).mean()
    return (100 * u / (u + w)).tolist()


def _r200(v, vol, a, r, T, look=RULE["r200"][2]):
    """🔁 200일선 재도전 — v 종가 · vol 거래량 (없으면 None) · a 200일선 · r RSI 14 (None 섞임), 모두 같은 길이 → dict | None.
    밑판 = 돌파 전날(돌파가 없으면 오늘)부터 거슬러 종가가 200일선 아래였던 구간 (위로 11일 넘게 이어지면 끝) · 60거래일 넘게 ·
    밑판 앞 60일 최고 종가보다 35% 넘게 빠진 바닥 · RSI 가 30 아래로 갔다가 그 뒤 다시 내려온 저점(45 아래)이 5 넘게 높음, 또는 가장 낮은 종가가 앞쪽 2/3 에 있고 끝 1/3 저점이 8% 넘게 높음.
    돌파 = 종가가 200일선 위로 올라선 지 look 일 안 (그 뒤 200일선 −3% 아래로 간 적 없음) · 눌림 = 돌파 뒤 200일선보다 8% 넘게 갔다가 지금 +5% 안 · 준비 = 아직 아래인데 −20% 안 + 바닥에서 20% 넘게 올라옴."""
    if T < 230 or a[T] != a[T]:
        return None
    bo = next((i for i in range(T, max(T - look, 201), -1) if v[i] > a[i] and v[i - 1] <= a[i - 1]), None)
    if bo is not None and (v[bo:T + 1] < a[bo:T + 1] * 0.97).any():
        bo = None  # 돌파했다가 다시 3% 넘게 밀림 = 실패 (아직 밑판)
    if bo is None and v[T] >= a[T]:
        return None
    e = bo - 1 if bo is not None else T
    st, k, up = e, e, 0
    while k > 0 and a[k] == a[k]:
        if v[k] > a[k]:
            up += 1
            if up > 10:
                break
        else:
            up, st = 0, k
        k -= 1
    L = e - st + 1
    if L < 60:
        return None
    hi = float(v[max(0, st - 60):st + 1].max())
    lo_i = st + int(v[st:e + 1].argmin())
    lo = float(v[lo_i])
    if lo > hi * 0.65:
        return None
    rr = np.array([np.nan if x is None else x for x in r[st:e + 1]], float)
    j1 = int(np.nanargmin(rr)) if np.isfinite(rr).any() else None
    r1 = float(rr[j1]) if j1 is not None else None
    rest = rr[max(j1 + 10, L - 25):] if j1 is not None else rr[:0]  # 밑판 끝 25일 안의 가장 최근 저점 (가장 낮았던 날보다 10일 넘게 뒤)
    r2 = float(np.nanmin(rest)) if np.isfinite(rest).any() else None
    rsi_up = r1 is not None and r1 <= 30 and r2 is not None and r1 + 5 <= r2 <= 50  # 앱식 RSI (_rsi_app): 30 밑 공포 → 최근 저점이 5 넘게 높음
    cut = st + (L * 2) // 3
    lo3 = float(v[cut:e + 1].min())
    px_up = lo_i < cut and lo3 >= lo * 1.08
    if not (rsi_up or px_up):
        return None
    gap = v[T] / a[T] - 1
    if bo is None and not (gap >= -0.20 and v[T] >= lo * 1.2):
        return None
    near = v[st:e + 1] >= a[st:e + 1] * 0.95  # 200일선 5% 안까지 올라온 날
    tests, i = [], st
    while i <= e:
        if near[i - st]:
            j = i
            while j + 1 <= e and near[j + 1 - st]:
                j += 1
            pk = i + int(v[i:j + 1].argmax())
            if j + 1 <= e and v[j + 1:e + 1].min() <= v[pk] * 0.85:
                tests.append(pk)  # 두들겼다가 15% 넘게 밀림
            i = j + 10
        else:
            i += 1

    def vm(i):  # 그날 거래량 ÷ 앞 20일 평균
        if vol is None or i < 20:
            return None
        m = vol[i - 20:i].mean()
        return float(vol[i] / m) if m > 0 and vol[i] > 0 else None
    out = {"st": st, "L": L, "hi": hi, "lo_i": lo_i, "lo": lo, "tests": tests, "rsi": (r1, r2) if rsi_up else None, "lo3": lo3 if px_up else None, "gap": gap, "bo": bo}
    if vol is not None and T >= 120:
        b = vol[T - 119:T - 19].mean()
        out["vr"] = float(vol[T - 19:T + 1].mean() / b) if b > 0 else None
    if bo is not None:
        X = [(vm(i) or 0, i) for i in range(bo, T + 1)]
        top_i = bo + int(v[bo:T + 1].argmax())
        out.update(vx=vm(bo), vmax=max(X)[0], vmax_i=max(X)[1], r70=any((r[i] or 0) >= 70 for i in range(bo, T + 1)), top=float(v[top_i]),
                   pb=top_i < T and v[top_i] >= a[top_i] * 1.08 and v[T] <= a[T] * 1.05)
    return out


def _when(d):
    return "오늘" if d == 0 else f"{d}일 전"


def _last_cross(diff, w):
    """diff 가 최근 w 거래일 안에 0 을 지나간 마지막 자리 → (지난 날 수, 위로?) · 지금 방향과 같은 것만 (지났다가 바로 되돌아간 건 버림)."""
    v = diff.dropna().values
    n = len(v)
    for k in range(min(w, n - 1)):
        i = n - 1 - k
        if (v[i - 1] <= 0 < v[i]) or (v[i - 1] > 0 >= v[i]):
            up = v[i] > 0
            return (k, up) if (v[-1] > 0) == up else None
    return None


def _turn_up(ma, look, need):
    """내려가던 선이 고개를 듦: 지금 2~5일째 오름 + 그 전 look 일 가운데 need 일 이상 내림 → 오른 날 수."""
    s = ma.diff().dropna().values
    if len(s) < look + 6:
        return None
    up = 0
    while up < len(s) and s[-1 - up] > 0:
        up += 1
    if not 2 <= up <= 5:
        return None
    before = s[-1 - up - look:-1 - up]
    return up if (before < 0).sum() >= need else None


def signals(close, us=False, mb=None, ohlcv=None):
    """종가 Series (날짜 순) → {st 지금 상태, ev 신호 목록 (점수 큰 순)} · mb = 월봉 고가·저가 (🌕 올타임하이, 없으면 그 신호만 안 셈) ·
    ohlcv = 일봉 {o, c, v} (🧲 기준봉 눌림, 없으면 그 신호만 안 셈)."""
    c = close.dropna().astype(float)
    m = {n: c.rolling(n).mean() for n in MAS if len(c) >= n + 2}
    ev, st = [], {"px": round(float(c.iloc[-1]), 2)}

    def add(k, d, up, t, bonus=0, **draw):
        b, per, _ = RULE[k]
        ev.append({"k": k, "d": d, "up": up, "s": b - per * d + bonus, "t": t, **draw})

    def streak(mask):
        n = 0
        for x in reversed(mask.values):
            if not x:
                break
            n += 1
        return n

    if len(m) == len(MAS):
        a = m[5]
        ok = pd.Series(True, index=c.index)
        rv = pd.Series(True, index=c.index)
        for x, y in zip(MAS, MAS[1:]):
            ok &= m[x] > m[y]
            rv &= m[x] < m[y]
        ok &= a.notna() & m[200].notna()
        rv &= a.notna() & m[200].notna()
        na, nr = streak(ok), streak(rv)
        st["align"] = "정배열" if na else "역배열" if nr else "섞임"
        st["ad"] = na or nr or 0
        st["a4"] = streak((m[20] > m[50]) & (m[50] > m[100]) & (m[100] > m[200]) & m[200].notna())  # 🌱 초입 셈 (5일선 빼고 — 12/17)
        st["g20"] = round(float(c.iloc[-1] / m[20].iloc[-1] - 1) * 100, 1)  # 20일선에서 떨어진 정도 %
        if 1 <= na <= RULE["align"][2] + 1:
            add("align", na - 1, True, f"정배열 시작 {na}일째 — 5·20·50·100·200일선이 위에서부터 차례로 (상승 추세가 갖춰짐)")
        if 1 <= nr <= RULE["rev"][2] + 1:
            add("rev", nr - 1, False, f"역배열 시작 {nr}일째 — 이동평균선이 아래에서부터 차례로 (하락 추세)")
        if not na and not nr:  # 곧 정배열: 네 쌍 중 세 쌍이 차례대로 + 남은 한 쌍이 2% 안으로 붙음
            L = {n: float(m[n].iloc[-1]) for n in MAS}
            bad = [(x, y) for x, y in zip(MAS, MAS[1:]) if not L[x] > L[y]]
            if len(bad) == 1:
                x, y = bad[0]
                gap = (L[y] - L[x]) / L[y] * 100
                if gap < 2:
                    st["near"] = f"{x}일선이 {y}일선 바로 아래 ({gap:.1f}%)"
                    add("near", 0, True, f"곧 정배열 — 남은 것: {x}일선이 {y}일선 위로 (차이 {gap:.1f}%)")
    for n, key in ((200, "p200"), (100, "p100")):
        if n not in m:
            continue
        diff = c - m[n]
        side = streak(diff > 0) or streak(diff <= 0)
        st[f"a{n}"], st[f"d{n}"] = bool(diff.iloc[-1] > 0), side
        x = _last_cross(diff, RULE[key][2] + 1)
        if x:
            d, up = x
            nm = "200일선" if n == 200 else "100일선(≈20주선)"
            t = (f"{nm} 위로 올라섬 ({_when(d)}) — " + ("큰 지지선 회복" if n == 200 else "두 분기 동안 산 사람들 평균값 위로")) if up \
                else (f"{nm} 아래로 내려감 ({_when(d)}) — " + ("큰 지지선이 깨짐, 급락 조심" if n == 200 else "두 분기 평균값 아래"))
            add(key, d, up, t, bonus=4 if (us and n == 200) else 0)
    for a_, b_, key in ((50, 200, "x50_200"), (20, 50, "x20_50"), (5, 20, "x5_20")):
        if a_ not in m or b_ not in m:
            continue
        x = _last_cross(m[a_] - m[b_], RULE[key][2] + 1)
        if x:
            d, up = x
            low = up and 200 in m and c.iloc[-1] < m[200].iloc[-1]  # 차트가 다 깨진 자리에서 나온 골든크로스 (사용자: 이때가 먹을 게 많음)
            add(key, d, up, f"{a_}일선이 {b_}일선 {'위로 — 골든크로스' if up else '아래로 — 데드크로스'} ({_when(d)})" + (" · 200일선 아래 (바닥에서 돌아섬)" if low else ""), bonus=3 if low else 0)
    for n, key, look, need in ((50, "turn50", 20, 15), (20, "turn20", 15, 10)):
        if n in m:
            u = _turn_up(m[n], look, need)
            if u:
                add(key, u - 1, True, f"{n}일선이 내려가다 고개를 듦 — {look}일 중 {need}일 넘게 내리다 {u}일째 오름")
    # 차트 모양: 역헤드앤숄더·헤드앤숄더 (일봉) · 컵앤핸들 (주봉) — pts = 큰 차트에 이어 그릴 점 [며칠 전, 값] · ln = 목선·손잡이 고점 (점선)
    v, T = c.values, len(c) - 1
    f = lambda x: f"{x:,.2f}" if us else f"{x:,.0f}"  # noqa: E731
    pt = lambda i, y: [int(T - i), float(f"{y:.5g}")]  # noqa: E731
    for inv in ((True, False) if T >= 60 else ()):
        g = _ihs(v if inv else 1 / v, T, RULE["ihs"][2])
        if not g:
            continue
        nk = g["nk"] if inv else 1 / g["nk"]
        nm, e = ("역헤드앤숄더" if inv else "헤드앤숄더"), (g["t"] if g["out"] else T)
        sh = f"왼쪽 어깨 {f(v[g['L']])} · 머리 {f(v[g['H']])} · 오른쪽 어깨 {f(v[g['R']])}"
        t = (f"{nm} 목선 {'돌파' if inv else '이탈'} ({_when(g['ago'])}) — {sh} → 목선 {f(nk[e])} {'위로 종가가 올라섬' if inv else '아래로 종가가 내려감 (급락 조심)'}") if g["out"] \
            else f"{nm} 만드는 중 — {sh} · 목선 {f(nk[T])} 까지 {abs(v[T] / nk[T] - 1) * 100:.1f}% ({'넘는지' if inv else '깨지는지'} 볼 자리)"
        add(("ihs" if inv else "hs") + ("" if g["out"] else "f"), g["ago"] if g["out"] else 0, inv, t, on=f"{c.index[e]:%y-%m-%d}",
            pts=[pt(i, v[i]) for i in (g["L"], g["P1"], g["H"], g["P2"], g["R"], e)], ln=[pt(g["P1"], nk[g["P1"]]), pt(e, nk[e])])
    # 하락 추세선·하락 쐐기 + RSI 다이버전스 (사용자 12/4 코스피 그림: 고점을 이은 선에 닿은 자리 · 저점선과 모이는 쐐기 · 주가 저점은 낮아지는데 RSI 저점은 높아짐)
    md = lambda i: f"{c.index[i]:%m/%d}"  # noqa: E731
    g = _dtl(v, T, RULE["dtl"][2]) if T >= 60 else None
    if g:
        A, B, up = g["A"], g["B"], g["up"]
        nm = "하락 쐐기 윗선" if g["wedge"] else "하락 추세선"
        base = f"{md(A)} 고점 {f(v[A])} · {md(B)} 고점 {f(v[B])} 을 이은 선"
        tail = f" · 저점선({md(g['lo'][0])}·{md(g['lo'][1])} 저점)과 모이는 쐐기 모양" if g["wedge"] else ""
        t = f"{nm} 돌파 ({_when(g['ago'])}) — {base} {f(up[T - g['ago']])} 위로 종가가 올라섬{tail}" if g["out"] \
            else f"{nm}에 닿음 — {base} {f(up[T])} 까지 {(up[T] / v[T] - 1) * 100:.1f}% (넘는지 볼 자리){tail}"
        add("dtl" if g["out"] else "dtlf", g["ago"], True, t, on=f"{c.index[T - g['ago']]:%y-%m-%d}", pts=[pt(A, v[A]), pt(T, up[T])], ln=[pt(g["lo"][0], g["lo"][2][g["lo"][0]]), pt(T, g["lo"][2][T])] if g["lo"] else [])
    if T >= 60:
        r = pd.Series(rsi_s(c), dtype=float).values
        for bull in (True, False):
            x = _rsidiv(v if bull else 1 / v, r if bull else 100 - r, T, RULE["rdiv"][2])
            if x:
                a, b_ = x
                t = (f"RSI 상승 다이버전스 ({md(b_)} 저점) — 주가 저점은 {f(v[a])} → {f(v[b_])} 로 더 낮아졌는데 RSI 는 {r[a]:.0f} → {r[b_]:.0f} 로 높아짐 (내리는 힘이 약해짐)" if bull
                     else f"RSI 하락 다이버전스 ({md(b_)} 고점) — 주가 고점은 {f(v[a])} → {f(v[b_])} 로 더 높아졌는데 RSI 는 {r[a]:.0f} → {r[b_]:.0f} 로 낮아짐 (오르는 힘이 약해짐)")
                add("rdiv" if bull else "rdivb", T - b_, bull, t, pts=[pt(a, v[a]), pt(b_, v[b_])], ln=[])
    wk = weekly_close(c)
    w, Tw = wk.values.astype(float), len(wk) - 1
    cup = _cup(w, Tw) if Tw >= 45 else None
    pw = c.index.searchsorted(wk.index, side="right") - 1  # 주마다 그 주 마지막 일봉 자리
    day = lambda i: int(pw[i])  # noqa: E731
    if cup:
        a, b_, cc, R = cup["a"], cup["b"], cup["c"], cup["R"]
        e = day(Tw - cup["ago"])
        sh = f"{wk.index[a]:%y년 %m월} 고점 {f(w[a])} → {(1 - w[b_] / w[a]) * 100:.0f}% 눌린 컵 {cc - a}주 → 손잡이 고점 {f(R)}"
        t = (f"컵앤핸들 돌파 (주봉{f' · {cup['ago']}주 전' if cup['ago'] else ''}) — {sh} 위로 주봉 종가가 올라섬") if cup["out"] \
            else f"컵앤핸들 만드는 중 (주봉) — {sh} 까지 {(1 - w[Tw] / R) * 100:.1f}%"
        add("cup" if cup["out"] else "cupf", T - e if cup["out"] else 0, True, t,
            pts=[pt(day(i), w[i]) for i in (a, b_, cc)] + [pt(T, v[T])], ln=[pt(day(cc), R), pt(T, R)])
    # ── 긴 흐름 (주봉·월봉 종가, 사용자 12/5 그림 5장) — 그림 점은 [날짜, 값] 이라 fv.js 가 주봉·월봉에서도 그림 · tf = 큰 차트를 열 봉 종류 · on = 신호가 생긴 봉 날짜
    D = lambda i: f"{c.index[int(i)]:%y-%m-%d}"  # noqa: E731
    ym = lambda i: f"{c.index[int(i)]:%y년 %m월}"  # noqa: E731
    dp = lambda i, y: [D(i), float(f"{y:.5g}")]  # noqa: E731
    ago = lambda k, u: f"이번 {u}" if not k else f"{k}{'주' if u == '주' else '달'} 전"  # noqa: E731
    pm = pd.Series(range(T + 1), index=c.index).groupby(c.index.to_period("M")).last().values  # 달마다 그 달 마지막 일봉 자리 (마지막 달은 아직 덜 찬 봉)
    # ① 추세선: 하락 추세선(고점-고점) 위로 돌파 · 상승 추세선(저점-저점) 아래로 이탈 — 일봉이 볼 수 있는 선(130일)은 일봉에서, 주봉이 볼 수 있는 선(130주)은 주봉에서만 (같은 선이 두 번 안 나오게)
    #   shortcut: 상승 추세선은 주가를 위아래로 뒤집어(K − 주가) 하락 추세선 식을 그대로 씀 — 직선은 그대로지만 2%·4% 여유가 자리마다 조금 달라요. 어긋난 종목이 보이면 patterns._line 에 저점용 식을 따로 둘 것.
    broke = set()  # 월봉 선을 넘은(깬) 쪽은 주봉 선을 또 안 띄움 (같은 흐름이 두 줄로 안 나오게 · 더 긴 선이 먼저)
    for key, u, pos in (("m", "달", pm), ("w", "주", pw)):
        x, Tx, nm = v[pos], len(pos) - 1, f"{'주' if key == 'w' else '월'}봉"
        if Tx < 40:
            continue
        K = x[max(0, Tx - 130):].max() + x[max(0, Tx - 130):].min()
        seen = T - 130 if key == "w" else int(pw[max(0, Tw - 130)])  # 이 자리보다 최근에 시작한 선은 더 짧은 봉 몫
        for dn in (True, False):
            k = key + ("dtl" if dn else "utl")
            g = _dtl(x if dn else K - x, Tx, RULE[k][2])
            if not g or dn in broke or (pos[g["A"]] >= seen and (dn or key == "m")):
                continue
            broke |= {dn} if g["out"] else set()
            A, B, ln, e, lo = g["A"], g["B"], (g["up"] if dn else K - g["up"]), Tx - g["ago"], g["lo"] if dn else None
            hl, way = ("고점", "하락") if dn else ("저점", "상승")
            base = f"{ym(pos[A])} {hl} {f(x[A])} · {ym(pos[B])} {hl} {f(x[B])} 을 이은 선"
            tail = " · 저점선과 모이는 쐐기 모양" if dn and g["wedge"] else " · 저점을 이은 아랫선과 함께 내려오던 채널" if lo else ""
            t = (f"{nm} {way} 추세선 {'돌파' if dn else '이탈'} ({ago(g['ago'], u)}) — {base} {f(ln[e])} {'위로' if dn else '아래로'} {nm} 종가가 {'올라섬' if dn else '내려감 (오르던 흐름이 꺾였는지 볼 자리)'}{tail}") if g["out"] \
                else f"{nm} {way} 추세선에 닿음 — {base} {f(ln[Tx])} 까지 {abs(ln[Tx] / v[T] - 1) * 100:.1f}% ({'넘는지' if dn else '버티는지'} 볼 자리){tail}"
            add(k if g["out"] else k + "f", T - int(pos[e]) if g["out"] else 0, dn or not g["out"], t, tf=key, on=D(pos[e]),
                pts=[dp(pos[A], x[A]), dp(T, ln[Tx])], ln=[dp(pos[lo[0]], lo[2][lo[0]]), dp(T, lo[2][Tx])] if lo else [])
    # ② 200주선 (약 4년 평균 — '침체 방어선') · 주봉 RSI 30 아래 (과매도)
    rw = rsi_s(wk)
    if rw[-1] is not None:
        st["wrsi"] = round(rw[-1])
        low = [i for i in range(max(0, Tw - RULE["wrsi"][2] + 1), Tw + 1) if rw[i] is not None and rw[i] <= 30]
        if low:
            add("wrsi", T - day(low[-1]), True, f"주봉 RSI 30 아래 ({'' if low[-1] == Tw else f'{Tw - low[-1]}주 전 {rw[low[-1]]:.0f} · '}지금 {rw[-1]:.0f}) — 많이 팔린 자리 (과매도). 반등이 자주 나오던 자리지만 더 빠질 수도 있어요", tf="w", on=D(day(low[-1])))
    if Tw >= 201:
        m2 = wk.rolling(200).mean()
        L, lo10 = float(m2.iloc[-1]), float(v[-10:].min())
        st["w200"] = round(float(v[T] / L - 1) * 100, 1)
        x = _last_cross(wk - m2, RULE["w200"][2])
        if x:
            e = day(Tw - x[0])
            add("w200", T - e, x[1], f"200주선 {'위로 올라섬' if x[1] else '아래로 내려감'} ({ago(x[0], '주')}) — 약 4년 평균값 {f(L)} " + ("을 되찾음 (큰 지지선 회복)" if x[1] else "이 깨짐 ('침체 방어선' 아래 · 급락 조심)"), tf="w", on=D(e))
        elif v[T] > L and lo10 <= L * 1.10 and w[-27:].max() >= v[T] * 1.2:  # 반년 안 고점에서 크게 내려와 선 10% 안까지 옴
            add("w200t", 0, True, f"200주선(침체 방어선) 근처까지 내려옴 — 2주 안 가장 낮은 종가 {f(lo10)} 가 200주선 {f(L)} 보다 {(lo10 / L - 1) * 100:+.1f}% · 지금 {st['w200']:+.1f}% (버티는지 볼 자리 · 종가만 봐서 장중 꼬리는 못 봐요)", tf="w", on=D(T))
    # ③ 전고점: 오래 못 넘던 고점을 넘음 · 넘은 뒤 그 자리로 다시 내려옴 (지지 시험) · 그 아래로 내려감 ← patterns._prior_sig (종목 상세 주봉 차트 모양과 같은 규칙)
    ps = _prior_sig(w, Tw) if Tw >= 60 else None
    if ps:
        kind, j, t0, Lv = ps
        gap = f"지금 {(w[Tw] / Lv - 1) * 100:+.1f}%"
        t = {"brk": f"전고점 돌파 (주봉 · {ago(Tw - t0, '주')}) — {ym(day(j))} 고점 {f(Lv)} 을 {t0 - j}주 만에 주봉 종가로 넘음",
             "test": f"돌파했던 전고점 지지 시험 (주봉) — {ym(day(t0))} 에 넘었던 {ym(day(j))} 고점 {f(Lv)} 근처로 내려옴 ({gap} · 버티는지 볼 자리)",
             "lost": f"돌파했던 전고점 아래로 (주봉) — {ym(day(t0))} 에 넘었던 {ym(day(j))} 고점 {f(Lv)} 아래로 내려옴 ({gap})"}[kind]
        add("p" + kind, T - day(t0) if kind == "brk" else 0, kind != "lost", t, tf="w", on=D(day(t0) if kind == "brk" else T), pts=[dp(day(j), Lv), dp(T, Lv)], ln=[])
    # ④ 둥근 바닥 (주봉 · 컵앤핸들이 잡았으면 그쪽만)
    rb = _round(w, Tw) if Tw >= 45 and not cup else None
    if rb:
        a, b_ = rb["a"], rb["b"]
        sh = f"{ym(day(a))} 고점 {f(w[a])} → {(1 - w[b_] / w[a]) * 100:.0f}% 내려간 바닥 ({ym(day(b_))}) → {Tw - a}주에 걸쳐 둥글게 올라옴"
        t = f"둥근 바닥 돌파 (주봉 · {ago(rb['ago'], '주')}) — {sh}, 왼쪽 고점 위로 주봉 종가가 올라섬" if rb["out"] \
            else f"둥근 바닥 만드는 중 (주봉) — {sh}, 왼쪽 고점까지 {(w[a] / w[Tw] - 1) * 100:.1f}%"
        e = day(Tw - rb["ago"])
        add("rnd" if rb["out"] else "rndf", T - e if rb["out"] else 0, True, t, tf="w", on=D(e), pts=[dp(day(i), w[i]) for i in (a, b_, Tw)], ln=[dp(day(a), w[a]), dp(T, w[a])])
    # ⑤ 🌕 올타임하이 — 월봉 저항선 바로 아래 (뚫기 전) · 막 넘음 (그 뒤는 추세 구간) ← _ath
    at = _ath(mb, c) if mb is not None else None
    if at:
        kind, R, mR, d, low = at
        st["ath"] = round((v[T] / R - 1) * 100, 1)
        base = f"월봉 저항선 {f(R)} ({mR:%y년 %m월} 고가 · {mb.index[0]:%Y}년부터 가장 높음 · 그 뒤 {(1 - low / R) * 100:.0f}% 빠졌다 다시 옴)"
        t = (f"올타임하이 바로 아래 — {base} 까지 {(R / v[T] - 1) * 100:.1f}% (뚫기 전 자리 · 재료가 크고 신선한지 뉴스로 확인)" if kind == "f"
             else f"올타임하이 돌파 ({_when(d)}) — {base} 위로 종가가 올라섬 → 이제 추세 구간 (돌파 뒤 다시 밀리는 경우도 많아요)")
        s0 = min(int(c.index.searchsorted(mR)), T)  # 저항선이 일봉 자료보다 옛날이면 첫 봉부터 가로선
        add("athf" if kind == "f" else "ath", d, True, t, bonus=-round((R / v[T] - 1) * 100) if kind == "f" else 0, tf="m", on=D(T - d), pts=[dp(s0, R), dp(T, R)], ln=[])
    # ⑥ W 바닥 (주봉 · 컵앤핸들·둥근 바닥이 잡았으면 그쪽만) · 월봉 컵앤핸들 (주봉 컵이 못 잡는 몇 년짜리) · 최근 4년 월봉 저항선 — 사용자 12/10 그림 4장
    wb = _wbot(w, Tw, RULE["wbot"][2]) if Tw >= 45 and not cup and not rb else None
    if wb:
        L, N, e = wb["lows"], wb["N"], day(Tw - wb["ago"])
        nm = "쌍바닥(W)" if len(L) == 2 else f"{len(L)}번 다진 바닥(W)"
        sh = "저점 " + " · ".join(f"{ym(day(i))} {f(w[i])}" for i in L) + f" → 사이 가장 높았던 종가(목선) {f(N)}"
        t = f"{nm} 목선 돌파 (주봉 · {ago(wb['ago'], '주')}) — {sh} 위로 주봉 종가가 올라섬" if wb["out"] else f"{nm} 만드는 중 (주봉) — {sh} 까지 {(N / w[Tw] - 1) * 100:.1f}% (넘는지 볼 자리)"
        zig = [L[0]] + [j for a, b_ in zip(L, L[1:]) for j in (a + int(w[a:b_ + 1].argmax()), b_)]  # 저점 → 사이 고점 → 저점 …
        add("wbot" if wb["out"] else "wbotf", T - e if wb["out"] else 0, True, t, tf="w", on=D(e), pts=[dp(day(i), w[i]) for i in zig] + [dp(T, v[T])], ln=[dp(day(L[0]), N), dp(T, N)])
    x, Tx = v[pm], len(pm) - 1
    mc = _cup(x, Tx, lip=1.15) if Tx >= 24 and not cup else None
    if mc:
        a, b_, cc, R = mc["a"], mc["b"], mc["c"], float(mc["R"])
        e = int(pm[Tx - mc["ago"]])
        hi = float(mb["h"].values[-(Tx - cc + 1):].max()) if mb is not None and len(mb) > Tx - cc else None  # 오른쪽 입술 뒤 장중 최고 (종가는 넘었어도 꼬리는 아직일 수 있음)
        sh = f"{ym(pm[a])} 고점 {f(x[a])} → {(1 - x[b_] / x[a]) * 100:.0f}% 눌린 컵 {cc - a}달 → 오른쪽 입술 {ym(pm[cc])} {f(R)} → 손잡이 {(1 - x[cc + 1:Tx + 1].min() / R) * 100:.0f}% 눌림"
        tail = f" · 손잡이 구간 장중 고가 {f(hi)} 까지는 {(hi / v[T] - 1) * 100:.1f}% 남음" if hi and v[T] < hi else ""
        t = (f"컵앤핸들 돌파 (월봉 · {ago(mc['ago'], '달')}) — {sh} → 월봉 종가가 오른쪽 입술 위로 올라섬{tail}") if mc["out"] \
            else f"컵앤핸들 만드는 중 (월봉) — {sh} · 오른쪽 입술까지 {(R / v[T] - 1) * 100:.1f}%"
        add("mcup" if mc["out"] else "mcupf", T - e if mc["out"] else 0, True, t, tf="m", on=D(e), pts=[dp(pm[i], x[i]) for i in (a, b_, cc)] + [dp(T, v[T])], ln=[dp(pm[cc], R), dp(T, R)])
    mr = _ath(mb.iloc[-48:], c, RULE["mres"][2], 0.07) if mb is not None and len(mb) > 48 else None
    if mr and not (at and at[1] == mr[1]) and not (ps and ps[0] == "brk" and abs(ps[3] / mr[1] - 1) < 0.06):  # 올타임하이·주봉 전고점 돌파와 같은 자리면 그쪽만
        kind, R, mR, d, low = mr
        h4 = mb["h"].values[-48:-3]
        hit = [i for i in range(len(h4)) if h4[i] >= 0.94 * R]
        nt = sum(1 for i, j in zip(hit, [-9] + hit) if i - j >= 4)  # 6% 안까지 왔던 달 묶음 수 (넉 달 넘게 떨어져 있으면 따로)
        base = f"최근 4년 월봉 저항선 {f(R)} ({mR:%y년 %m월} 고가{f' · {nt}번 막혔던 자리' if nt >= 2 else ''} · 그 뒤 {(1 - low / R) * 100:.0f}% 빠졌다 다시 옴)"
        t = f"월봉 저항선 바로 아래 — {base} 까지 {(R / v[T] - 1) * 100:.1f}% (넘는지 볼 자리)" if kind == "f" else f"월봉 저항선 돌파 ({_when(d)}) — {base} 위로 종가가 올라섬 (돌파 뒤 다시 밀리는 경우도 많아요)"
        s0 = min(int(c.index.searchsorted(mR)), T)
        add("mresf" if kind == "f" else "mres", d, True, t, bonus=-round((R / v[T] - 1) * 100) if kind == "f" else 0, tf="m", on=D(T - d), pts=[dp(s0, R), dp(T, R)], ln=[])
    # ⑦ 주봉 헤드앤숄더·역헤드앤숄더 (사용자 12/11 캐터필러 주봉 그림 "헤드앤숄더도 중요! 꼭 체크") — 가로 목선 = 머리와 오른쪽 어깨 사이 종가 · 일봉이 같은 쪽을 잡았으면 그쪽만
    for inv in ((True, False) if Tw >= 60 else ()):
        if any(x["k"] in (("ihs", "ihsf") if inv else ("hs", "hsf")) for x in ev):
            continue
        g = _ihs(w if inv else 1 / w, Tw, RULE["wihs"][2], flat=True)
        if not g:
            continue
        N, nm, e = float(w[g["P2"]]), ("역헤드앤숄더" if inv else "헤드앤숄더"), (g["t"] if g["out"] else Tw)
        sh = " · ".join(f"{a} {ym(day(g[k]))} {f(w[g[k]])}" for a, k in (("왼쪽 어깨", "L"), ("머리", "H"), ("오른쪽 어깨", "R")))
        t = (f"{nm} 목선 {'돌파' if inv else '이탈'} (주봉 · {ago(g['ago'], '주')}) — {sh} → 가로 목선 {f(N)} {'위로 주봉 종가가 올라섬' if inv else '아래로 주봉 종가가 내려감 (급락 조심)'} · 지금 목선보다 {(v[T] / N - 1) * 100:+.1f}%") if g["out"] \
            else f"{nm} 만드는 중 (주봉) — {sh} · 가로 목선 {f(N)} 까지 {abs(v[T] / N - 1) * 100:.1f}% ({'넘는지' if inv else '깨지는지'} 볼 자리)"
        add(("wihs" if inv else "whs") + ("" if g["out"] else "f"), T - day(e) if g["out"] else 0, inv, t, tf="w", on=D(day(e)),
            pts=[dp(day(g[k]), w[g[k]]) for k in ("L", "P1", "H", "P2", "R")] + [dp(day(e), w[e])], ln=[dp(day(g["L"]), N), dp(T, N)])
    # ⑧ 🧲 일봉 눌림 (사용자 12/13) — 돌파 뒤 눌림이 잡히면 이평선 눌림은 같은 흐름이라 안 띄움
    ymd = lambda i: f"{c.index[int(i)]:%y.%m.%d}"  # noqa: E731
    g = _dpb(v, T) if T >= 60 else None
    if g:
        R, j, b_, k, e = g
        top = float(v[b_:e].max())
        t = (f"돌파 뒤 {'첫' if k == 1 else f'{k}번째'} 눌림 ({_when(T - e)} 닿음) — {ymd(j)} 고점 {f(R)}(박스 윗선)을 {ymd(b_)} 에 넘고 {f(top)} 까지 {(top / R - 1) * 100:.0f}% 오른 뒤 "
             f"그 자리로 되돌아옴 · 지금 윗선보다 {(v[T] / R - 1) * 100:+.1f}% · 종가가 {f(R * 0.97)} 아래로 가면 눌림이 아니라 돌파 실패로 봐요")
        add("dpb", T - e, True, t, bonus=0 if k == 1 else -6, on=D(e), pts=[dp(j, R), dp(T, R)], ln=[])
    if not g and st.get("a4"):  # 🌱 정배열 첫 눌림 (12/17) — 잡히면 아래 20·50일선 눌림은 같은 흐름이라 안 띄움
        g = _apb(v, m[20].values, st["a4"], T)
        if g:
            e, h = g
            a = float(m[20].iloc[-1])
            t = (f"정배열 첫 눌림 ({_when(T - e)} 닿음) — 20·50·100·200일선이 줄 선 지 {st['a4']}일째 · {ymd(h)} 종가 {f(v[h])} 에서 {(1 - v[T] / v[h]) * 100:.0f}% 내려와 "
                 f"20일선 {f(a)} 근처 (지금 {(v[T] / a - 1) * 100:+.1f}%) · 종가가 {f(a * 0.97)} (20일선 −3%) 아래면 눌림 실패 · 50일선 {f(m[50].iloc[-1])} 아래면 정배열이 흔들림")
            add("apb", T - e, True, t, on=D(e))
    g = _mapb(v, m, T) if T >= 60 and not g else None
    if g:
        n, e, h = g
        a = float(m[n].iloc[-1])
        t = (f"오르는 추세 속 {n}일선 눌림 ({_when(T - e)} 닿음) — {ymd(h)} 종가 {f(v[h])} 에서 {(1 - v[T] / v[h]) * 100:.0f}% 내려와 올라가는 {n}일선 {f(a)} 근처 "
             f"(지금 {(v[T] / a - 1) * 100:+.1f}%) · 50일선이 200일선 위 · {n}일선 아래로 종가가 내려가면 눌림이 길어지는 신호")
        add(f"pb{n}", T - e, True, t, on=D(e))
    df = ohlcv.reindex(c.index) if ohlcv is not None and T >= 60 else None
    g = _kbar(df.fillna({"v": 0}), T, us) if df is not None and not df[["o", "c"]].iloc[-40:].isna().any().any() else None
    if g and T - g[2] <= RULE["kbar"][2]:
        b_, mid, e, q, top = g
        ob, vx = float(df["o"].iloc[b_]), float(df["v"].iloc[b_] / df["v"].iloc[b_ - 20:b_].mean())
        t = (f"기준봉 중심선 눌림 ({_when(T - e)} 닿음) — {ymd(b_)} 장대양봉 (+{(v[b_] / v[b_ - 1] - 1) * 100:.0f}%, 거래량 20일 평균의 {vx:.1f}배) 뒤 {f(top)} 까지 갔다가 "
             f"몸통 가운데 {f(mid)} 근처로 내려옴 (지금 {(v[T] / mid - 1) * 100:+.1f}%) · 최근 3일 거래량은 기준봉 날의 {q * 100:.0f}% (조용한 눌림) · 종가가 기준봉 시가 {f(ob)} 아래로 가면 기준봉이 깨진 것")
        add("kbar", T - e, True, t, on=D(e), pts=[dp(b_, mid), dp(T, mid)], ln=[])
    # ⑨ 🔁 200일선 재도전 (사용자 12/16 한국피아이엠) ← _r200 · 거래량 = 일봉 v (없으면 거래량 말만 빠짐)
    vv = ohlcv["v"].reindex(c.index).fillna(0).values.astype(float) if ohlcv is not None and "v" in ohlcv else None
    rs = _rsi_app(c)
    g = _r200(v, vv, m[200].values, rs, T) if 200 in m else None
    if g:
        st0, bo = g["st"], g["bo"]
        # 사용자 12/16 "글이 너무 많아 무슨 말인지 모르겠어" → 숫자 몇 개만: 어디까지 남았나 · 거래량 · RSI · 실패선 · 바닥 모양
        mo = f"{g['L'] / 21:.0f}달" if g["L"] >= 42 else f"{g['L']}일"
        base = " · ".join([f"고점 −{(1 - g['lo'] / g['hi']) * 100:.0f}% 폭락 뒤 {mo} 바닥"]
                          + ([f"200일선에 {len(g['tests'])}번 막힘"] if g["tests"] else [])
                          + ([f"RSI 바닥 {g['rsi'][0]:.0f} → {g['rsi'][1]:.0f}"] if g["rsi"] else ["주가 바닥 올림"] if g["lo3"] else []))
        vtx = lambda q: "" if q is None else f"거래량 평소의 {q:.1f}배" + (" 🔊" if q >= 2 else " (약함)" if q < 1.2 else "")  # noqa: E731 — 평소 = 앞 20일 평균
        rn = rs[T] if rs[T] == rs[T] else 0
        rt = f"RSI {rn:.0f}" + (" 과열" if rn >= 70 else "")
        fail = f"실패선 {f(m[200].iloc[-1] * 0.97)} (종가가 이 아래면 실패)"  # 200일선 −3%
        pts = [dp(i, v[i]) for i in sorted({st0, g["lo_i"], *g["tests"]})] + [dp(T, v[T])]
        if bo is None:
            vr = g.get("vr") or 0
            t = f"200일선까지 {-g['gap'] * 100:.0f}% 남음 · {base} · " + (f"최근 거래량 평소의 {vr:.1f}배" if vr >= 1.3 else "거래량은 아직 조용")
            add("r200f", 0, True, t, bonus=-round(-g["gap"] * 100), on=D(T), pts=pts, ln=[], gap=round(g["gap"] * 100, 1), vr=round(vr, 1))
        else:
            vx, vmx = g["vx"], g["vmax"]
            vb = vtx(max(vx or 0, vmx) or None)
            if g["pb"]:
                t = f"{ymd(bo)} 돌파 ({vb}) 뒤 200일선 근처로 내려옴 ({g['gap'] * 100:+.0f}%) · 두 번째 자리 · {fail} · {base}"
                add("r200pb", 0, True, t, on=D(T), pts=pts, ln=[], vx=round(max(vx or 0, vmx), 1))
            else:
                t = f"{_when(T - bo)} 200일선 위로 · {vb} · {rt} · {fail} · {base}"
                add("r200", T - bo, True, t, bonus=3 if max(vx or 0, vmx) >= 3 else 0, on=D(bo), pts=pts, ln=[], vx=round(max(vx or 0, vmx), 1))
    # 일봉 돌파 신호엔 그날 거래량 (사용자 12/16 "차트 모양 보여줄 때 거래량 터졌는지도 체크")
    for e_ in ev if vv is not None else ():
        i = T - int(e_["d"])
        if e_["up"] and e_["k"] in VOLK and "vx" not in e_ and 20 <= i <= T and vv[i - 20:i].mean() > 0 and vv[i] > 0:
            q = float(vv[i] / vv[i - 20:i].mean())
            e_["vx"] = round(q, 1)
            e_["t"] += f" · 그날 거래량 평소의 {q:.1f}배" + (" 🔊" if q >= 2 else " (약함)" if q < 1.2 else "")
    ev.sort(key=lambda e: -e["s"])
    return {"st": st, "ev": ev}


def _turnp(rows, date, c, us):
    """🌱 흑자 전환 (사용자 12/11 유니티 월봉 그림 '상장 후 첫 흑자 기록 (턴어라운드) 11/5' — "흑자전환 하는 것도 중요해, 저렇게 표시"):
    rows = [(분기, 영업이익, 순이익)] 오래된 → 최근 · date = 마지막 분기 발표일 · 마지막 영업이익 > 0 이고 바로 전 분기 ≤ 0 → 발표일 봉에 번호 (65거래일 안).
    한국 = 억 원 · 미국 = 달러. → ev 한 개 | None"""
    if len(rows) < 2 or not date or rows[-1][1] is None or rows[-2][1] is None or not rows[-1][1] > 0 >= rows[-2][1]:
        return None
    i = min(int(c.index.searchsorted(pd.Timestamp(date))), len(c) - 1)  # 발표일 (장 마감 뒤 발표·휴일이면 다음 거래일 봉)
    d, (b, per, look) = len(c) - 1 - i, RULE["turnp"]
    if d > look:
        return None
    n = next((k for k, r in enumerate(reversed(rows[:-1])) if r[1] is None or r[1] > 0), len(rows) - 1)  # 바로 앞까지 이어진 적자 분기 수
    amt = (lambda x: f"{x / 1e8:,.2f}억 달러" if abs(x) >= 1e8 else f"{x / 1e4:,.0f}만 달러") if us else (lambda x: f"{x:,.0f}억 원")  # noqa: E731
    q, op, ni = rows[-1]
    run = f"적자 {n}개 분기 뒤 흑자" + (" (자료가 있는 분기 내내 적자였음 — 처음 흑자일 수 있어요)" if n == len(rows) - 1 else "")
    nit = "" if ni is None or ni != ni else f" · 순이익도 흑자 ({amt(ni)})" if ni > 0 else f" · 순이익은 아직 적자 ({amt(ni)})"
    t = f"흑자 전환 ({date[5:7]}/{date[8:10]} 실적 발표 · {q}) — 영업이익 {amt(rows[-2][1])} → {amt(op)} · {run}{nit}"
    return {"k": "turnp", "d": d, "up": True, "s": round(b - per * d + min(n, 4), 1), "t": t, "on": f"{c.index[i]:%y-%m-%d}"}


def _qrows(u):
    """_turnp 재료: 우리 종목 = stocks/{코드}.json kq (잠정 실적 포함 · 발표일 kq.date) · 차트만 보는 종목 = 야후 분기 손익 (5개 분기) + 지난 실적 발표일."""
    if u["g"] != "차트":
        kq = (read_json(DATA / "stocks" / f"{u['code']}.json", {}) or {}).get("kq") or {}
        return [(q.get("q"), q.get("op"), q.get("ni")) for q in kq.get("quarters") or []], kq.get("date")
    import yfinance as yf
    tk = yf.Ticker(u["code"])
    q = tk.quarterly_income_stmt
    ok = lambda x: None if x is None or x != x else float(x)  # noqa: E731 — NaN = 빈칸
    rows = [(f"{c:%y}.{(c.month - 1) // 3 + 1}Q", ok(q.at["Operating Income", c]), ok(q.at["Net Income", c]) if "Net Income" in q.index else None)
            for c in q.columns[::-1]] if "Operating Income" in q.index else []
    ed = tk.get_earnings_dates(limit=8).index
    past = ed[ed <= pd.Timestamp.now(tz=ed.tz)]
    return [r for r in rows if r[1] is not None], (f"{past.max():%Y-%m-%d}" if len(past) else None)


def spark(close, n=80):
    """줄 오른쪽 작은 차트 (사용자 12/3 "차트 모양을 작게 · 직관적으로"): 최근 n 거래일 종가 · 50일선 · 200일선 (유효 숫자 4자리 — 그림용)."""
    c = close.dropna().astype(float)
    cut = lambda s: [None if pd.isna(x) else float(f"{x:.4g}") for x in s.iloc[-n:]]  # noqa: E731
    return {"c": cut(c), "m50": cut(c.rolling(50).mean()), "m200": cut(c.rolling(200).mean())}


def universe():
    """우리 종목 (보유·관심·공동, 우선주 뺌) + 업종 시총판 종목 (sector_rank.json 업종마다 15곳)."""
    sy = load_yaml("stocks.yaml") or {}
    out = {c: {"code": c, "name": n, "g": "지수", "mkt": "KR"} for c, n in (("KOSPI", "코스피"), ("KOSDAQ", "코스닥"))}  # 📈 시장 지수 (사용자 12/4 코스피 쐐기·RSI 그림 "우리 차트 신호에서 참고") — 네이버 일봉이 같은 주소로 줌
    for k, g in (("holdings", "보유"), ("watchlist", "관심"), ("joint", "공동")):
        for h in sy.get(k) or []:
            c = str(h["code"])
            if h.get("data_code") or c in out:  # 우선주(보통주 코드로 실적을 받는 종목)는 보통주와 같은 그림
                continue
            out[c] = {"code": c, "name": h["name"], "g": g, "mkt": str(h.get("market", "KR")).upper()}
    for c, n, m, memo in EXTRA:
        out.setdefault(c, {"code": c, "name": n, "g": "차트", "mkt": m, "memo": memo})
    for s in (read_json(DATA / "sector_rank.json", {}) or {}).get("sec") or []:
        for r in s["rows"][:15]:
            out.setdefault(r["code"], {"code": r["code"], "name": r["name"], "g": "업종", "mkt": "KR", "sec": s["n"]})
    return list(out.values())


def build():
    from board import us_ohlcv
    from sector_rank import closes
    U = universe()
    kr = [u for u in U if u["mkt"] == "KR"]
    ses = requests.Session()

    def kr_close(u):  # 일봉 {c 종가, o 시가, v 거래량}
        try:
            cl = closes(ses, u["code"], days=800 if u["g"] == "업종" else 3700, vol=True)  # 업종 종목 = 약 545 거래일 (200일선 + 주봉 컵앤핸들) · 우리 종목·지수 = 10년 (200주선 · 월봉 추세선, 12/5)
            return pd.DataFrame({"c": [x[1] for x in cl], "o": [x[2] for x in cl], "v": [x[5] for x in cl]}, index=pd.to_datetime([x[0] for x in cl]))
        except Exception:  # noqa: BLE001 — 한 종목 실패는 빠짐
            return None

    def kr_month(u):  # 🌕 올타임하이용 월봉 (상장 뒤 전부 · 고가·저가)
        try:
            cl = closes(ses, u["code"], days=365 * 40, tf="month")
            return pd.DataFrame({"h": [x[3] for x in cl], "l": [x[4] for x in cl]}, index=pd.to_datetime([x[0] for x in cl]))
        except Exception:  # noqa: BLE001 — 없으면 그 신호만 빠짐
            return None
    with ThreadPoolExecutor(8) as ex:
        ohl = {k: d for k, d in zip([u["code"] for u in kr], ex.map(kr_close, kr)) if d is not None and len(d)}
        mbs = dict(zip([u["code"] for u in kr], ex.map(kr_month, kr)))
    usd = us_ohlcv([u["code"] for u in U if u["mkt"] == "US"], period="10y")
    ohl.update({t: pd.DataFrame({"c": d["Close"], "o": d["Open"], "v": d["Volume"]}) for t, d in usd.items()})
    px = {k: d["c"] for k, d in ohl.items()}
    for t, d in usd.items():  # 미국 = 야후 10년 일봉으로 월봉 (그래서 '○○년부터 가장 높음' 으로 적음)
        g = d.groupby(d.index.to_period("M"))
        mbs[t] = pd.DataFrame({"h": g["High"].max(), "l": g["Low"].min()}).set_axis(g.size().index.to_timestamp())
    rows, last = [], {}
    for u in U:
        s = px.get(u["code"])
        if s is None or len(s.dropna()) < 60:
            continue
        r = signals(s, us=u["mkt"] == "US", mb=mbs.get(u["code"]), ohlcv=ohl.get(u["code"]))
        if u["g"] not in ("업종", "지수"):
            try:
                tp = _turnp(*_qrows(u), s.dropna(), u["mkt"] == "US")
            except Exception:  # noqa: BLE001 — 실적 자료가 없으면 이 신호만 빠짐
                tp = None
            if tp:
                r["ev"] = sorted(r["ev"] + [tp], key=lambda e: -e["s"])
        if u["g"] == "업종":  # 🔁 업종 종목은 센 것만 (12/16 첫 계산에 업종 55곳이라): 돌파·눌림 = 돌파 뒤 거래량 2배 넘게 터진 날 · 준비 = 200일선 10% 안 + 최근 20일 거래량 1.3배 넘게
            r["ev"] = [e for e in r["ev"] if e["k"] not in R2 or (e.get("vx") or 0) >= 2 or e["k"] == "r200f" and e["gap"] >= -10 and e["vr"] >= 1.3]
        top = r["ev"][0]["s"] if r["ev"] else 0
        if u["g"] == "업종" and top < OTHER_MIN and not 1 <= r["st"].get("a4", 0) <= AL0 and not any(e["k"] in SHAPE + ATH + R2 and not (e["k"] in ("wihs", "whs") and e["d"] > 15) or e["k"] == "dpb" and e["s"] >= 82 for e in r["ev"]):  # 업종 종목 주봉 모양은 3주 안만 (12/11 10월 급락 뒤 8주 안이 11곳) · 돌파 뒤 첫 눌림은 6일 안
            continue
        d = s.dropna().index[-1].strftime("%Y-%m-%d")
        last[u["mkt"]] = max(last.get(u["mkt"], ""), d)
        rows.append({**u, "d": d, "score": top, **r, "sp": spark(s)})
    # 🧲 눌림 기록 (🔔 새 소식용): 우리 종목에 눌림 신호가 처음 보인 날 · 같은 (종목, 신호, 닿은 날) 은 한 번만 · 30일 · 기록이 처음 생기는 날은 seed (새 소식에 안 올림)
    prev = read_json(DATA / "ma_signals.json", {}) or {}
    cut = (now_kst() - timedelta(days=30)).strftime("%Y-%m-%d")
    pbl = [x for x in prev.get("pbl") or [] if x["d"] >= cut and not (x["k"] in R2 and "재도전" in x["t"])]  # 12/16 첫날 긴 글 ('재도전 …') 은 지우고 짧은 글로 다시 기록
    key = lambda c, k, on: (c, k, "" if k == "r200f" else on)  # noqa: E731 — 🔁 재도전 준비는 날마다 on 이 바뀌어서 30일에 한 번만
    seen = {key(x["code"], x["k"], x["on"]) for x in pbl}
    for r in rows:
        for e in r["ev"] if r["g"] in ("보유", "관심", "공동") else ():
            if (e["k"] in PB + R2 or e["k"] in BOT and e["d"] <= 5) and key(r["code"], e["k"], e["on"]) not in seen:  # 🔁 200일선 재도전도 (12/16) · 바닥 돌파 모양은 5거래일 안 것만 (12/18)
                pbl.append({"d": r["d"], "code": r["code"], "name": r["name"], "k": e["k"], "on": e["on"], "t": e["t"], **({} if "pbl" in prev else {"seed": 1})})
    return {"updated_at": now_kst().strftime("%Y-%m-%d %H:%M"), "date": last, "n": len(U), "rows": rows, "pbl": pbl}


def main():
    out = build()
    write_json(DATA / "ma_signals.json", out)
    mine = [r for r in out["rows"] if r["g"] not in ("업종", "지수")]
    print(f"■ 📶 차트 신호 {out['date']}: 우리 {len(mine)} · 업종 큰 신호 {len(out['rows']) - len(mine)} (전체 {out['n']})")
    for r in sorted(mine, key=lambda r: -r["score"])[:8]:
        if r["ev"]:
            print(f"    {r['g']} {r['name']}: {r['ev'][0]['t']}")


def _test():
    import numpy as np
    idx = pd.bdate_range("2025-01-01", periods=320)
    down = np.linspace(200, 100, 260)
    up = np.linspace(100, 190, 60)  # 260일 내리다 60일 크게 오름
    r = signals(pd.Series(np.r_[down, up], index=idx))
    ks = {e["k"]: e for e in r["ev"]}
    assert "near" in ks and r["st"]["a100"] and r["st"]["a200"] and r["st"]["align"] == "섞임", r  # 60일째: 교차는 5일보다 옛날, 100일선만 200일선 아래 1.7%
    turn = signals(pd.Series(np.r_[down, up[:6]], index=idx[:266]))  # 길게 내리다 6일째 오름 → 아직 100·200일선 아래, 정배열 아님
    assert turn["st"]["align"] != "정배열" and not turn["st"]["a200"] and not turn["st"]["a100"], turn["st"]
    flat = pd.Series(np.r_[np.linspace(100, 200, 300), [200] * 2], index=pd.bdate_range("2025-01-01", periods=302))
    f = signals(flat)
    assert f["st"]["align"] == "정배열" and f["st"]["ad"] > 50 and not any(e["k"] == "align" for e in f["ev"]), f  # 오래된 정배열은 신호 아님
    assert f["st"]["a4"] > 50 and f["st"]["g20"] >= 0, f["st"]
    # 🌱 정배열 첫 눌림 (12/17): 20일선 100 위로 110 까지 → 101 로 처음 내려옴 = 첫 눌림 · 한 번 더 올라갔다 또 내려오면 = 첫 눌림 아님 · 줄 선 날이 없으면 없음
    pv = np.r_[[100.0] * 11, np.linspace(102, 110, 8), np.linspace(109, 104, 8), [101.5, 101, 100.5, 101]]
    a20 = np.full(len(pv), 100.0)
    assert _apb(pv, a20, 20, 30) == (27, 18), _apb(pv, a20, 20, 30)
    pv2 = np.r_[pv, [106.0, 104, 101.5]]
    assert _apb(pv2, np.full(len(pv2), 100.0), 23, 33) is None and _apb(pv, a20, 0, 30) is None and _apb(np.r_[pv[:-1], 96.0], a20, 20, 30) is None
    v = pd.Series([1, -1, -2, 1, 2], dtype=float)
    assert _last_cross(v, 5) == (1, True) and _last_cross(pd.Series([1, 2, -1, 3], dtype=float), 5) == (0, True)
    assert _last_cross(pd.Series([-1, 1, -1], dtype=float), 5) == (0, False)
    fresh = pd.Series(np.r_[np.linspace(150, 100, 250), np.linspace(100, 160, 70)], index=pd.bdate_range("2025-01-01", periods=320))
    fr = signals(fresh)
    sp = spark(fresh)
    assert len(sp["c"]) == len(sp["m50"]) == len(sp["m200"]) == 80 and sp["c"][-1] == 160.0 and None not in sp["m200"], sp["m200"][:2]
    assert spark(fresh.iloc[:230])["m200"][48:50] == [None, round(float(fresh.iloc[:200].mean()), 1)]  # 230봉: 200일선은 200번째 봉부터 (그 앞은 빈칸)
    seg = lambda a, b, k: list(np.linspace(a, b, k, endpoint=False))  # noqa: E731 — 역헤드앤숄더: 200 에서 내려와 90·80·89 바닥 → 목선 위로
    ih = pd.Series(seg(200, 120, 250) + seg(120, 90, 15) + seg(90, 100, 8) + seg(100, 80, 10) + seg(80, 99, 10) + seg(99, 89, 8) + seg(89, 97, 5) + [98.0, 103.0], index=pd.bdate_range("2025-01-01", periods=308))
    e = next(x for x in signals(ih)["ev"] if x["k"] == "ihs")
    assert e["up"] and e["d"] == 0 and e["s"] == 90 and [p[1] for p in e["pts"]][:5:2] == [90.0, 80.0, 89.0] and e["pts"][0][0] == 42 and "목선 돌파 (오늘)" in e["t"], e
    cupw = seg(55, 60, 40) + seg(60, 100, 20) + list(100 - 25 * np.sin(np.linspace(0, np.pi, 30))[1:]) + [97, 98, 96, 94, 92, 93, 101]  # 주봉 컵앤핸들 돌파 (patterns 점검과 같은 모양)
    e = next(x for x in signals(pd.Series(cupw, index=pd.date_range("2025-01-03", periods=len(cupw), freq="W-FRI")))["ev"] if x["k"] == "cup")
    assert e["up"] and e["d"] == 0 and e["ln"] == [[7, 100.0], [0, 100.0]] and "컵앤핸들 돌파 (주봉)" in e["t"], e
    wd = seg(120, 200, 30) + seg(200, 140, 20) + seg(140, 170, 12) + seg(170, 128, 16) + seg(128, 150, 10) + seg(150, 120, 14) + seg(120, 134, 8) + seg(134, 114, 10) + seg(114, 119, 8)  # 하락 쐐기 (patterns 점검과 같은 모양)
    ks = {x["k"]: x for x in signals(pd.Series(wd, index=pd.bdate_range("2025-01-01", periods=len(wd))))["ev"]}
    assert "하락 쐐기 윗선에 닿음" in ks["dtlf"]["t"] and ks["dtlf"]["pts"][0] == [97, 200.0] and len(ks["dtlf"]["ln"]) == 2, ks
    e = next(x for x in signals(pd.Series(wd + [124.0, 126.0], index=pd.bdate_range("2025-01-01", periods=len(wd) + 2)))["ev"] if x["k"] == "dtl")
    assert e["up"] and e["d"] == 1 and e["s"] == 87 and "돌파 (1일 전)" in e["t"], e
    # 긴 흐름 (12/5): 5년 넘게 오르다 최근 급락 → 200주선 근처 + 주봉 RSI 30 아래 + 주봉 상승 추세선 이탈
    lg = pd.Series(seg(50, 80, 300) + seg(80, 60, 100) + seg(60, 120, 300) + seg(120, 100, 100) + seg(100, 200, 400) + seg(200, 125, 40), index=pd.bdate_range("2021-01-01", periods=1240))
    r = signals(lg)
    ks = {x["k"]: x for x in r["ev"]}
    assert {"w200t", "wrsi"} <= set(ks) and ks["wrsi"]["tf"] == "w" and 0 < r["st"]["w200"] < 25 and r["st"]["wrsi"] <= 30, (r["st"], list(ks))
    assert not ks["mutl"]["up"] and ks["mutl"]["tf"] == "m" and ks["mutl"]["pts"][0] == ["22-07-29", 62.0] and "wutl" not in ks, ks.get("mutl")  # 저점 60(22년 7월)·100(24년 1월)을 이은 선 = 주봉 130주보다 옛날 → 월봉 몫
    # 주봉 둥근 바닥 + 전고점: 60→100 → 70 → 95 (만드는 중) → 101·102 (왼쪽 고점 = 전고점 돌파)
    rbw = seg(60, 100, 30) + seg(100, 70, 25) + seg(70, 95, 25) + [95.0]
    wi = lambda k: pd.date_range("2024-01-05", periods=k, freq="W-FRI")  # noqa: E731
    e = next(x for x in signals(pd.Series(rbw, index=wi(len(rbw))))["ev"] if x["k"] == "rndf")
    assert e["up"] and e["tf"] == "w" and [p[1] for p in e["pts"]] == [100.0, 70.0, 95.0], e
    ks = {x["k"]: x for x in signals(pd.Series(rbw + [101.0, 102.0], index=wi(len(rbw) + 2)))["ev"]}
    assert ks["rnd"]["d"] == 1 and "1주 전" in ks["rnd"]["t"] and ks["pbrk"]["pts"][0][1] == 100.0, ks
    # 월봉 하락 추세선: 5년 전 고점 200 에서 고점을 낮추며 내려오다 (주봉 130주보다 옛날 선) 이번 달에 선 위로
    z = []
    for i in range(5):
        z += seg(200 - i * 25, 150 - i * 25, 130) + seg(150 - i * 25, 175 - i * 25, 130)
    ks = {x["k"]: x for x in signals(pd.Series(seg(100, 200, 200) + z + seg(75, 92, 25), index=pd.bdate_range("2020-01-01", periods=1525)))["ev"]}
    assert "mdtl" in ks and ks["mdtl"]["up"] and ks["mdtl"]["tf"] == "m" and "wdtl" not in ks, list(ks)
    # 🌕 올타임하이: 월봉 고가 100 (24년 6월) → 60 까지 빠짐 → 지금 약 94.8 = 바로 아래 5.5% · 101 로 막 넘음 = 돌파 (오늘) · 이미 오래 위 = 신호 없음
    mi = pd.date_range("2023-01-31", periods=36, freq="ME")
    hh = [70.0] * 17 + [100.0] + [80.0, 70, 62] + [65.0] * 12 + [90.0, 93, 96]
    mbx = pd.DataFrame({"h": hh, "l": [x * 0.9 for x in hh]}, index=mi)
    di = pd.bdate_range("2025-06-02", periods=120)
    e = next(x for x in signals(pd.Series(seg(70, 95, 120), index=di), mb=mbx)["ev"] if x["k"] == "athf")
    assert e["s"] == 86 - 5 and e["tf"] == "m" and e["pts"][0] == ["25-06-02", 100.0] and "5.5%" in e["t"] and "2023년부터" in e["t"] and "44% 빠졌다" in e["t"], e
    e = next(x for x in signals(pd.Series(seg(70, 99, 119) + [101.0], index=di), mb=mbx)["ev"] if x["k"] == "ath")
    assert e["d"] == 0 and e["s"] == 90 and "돌파 (오늘)" in e["t"], e
    assert _ath(mbx, pd.Series([101.0] * 30)) is None and _ath(pd.DataFrame({"h": [100.0] * 36, "l": [90.0] * 36}, index=mi), pd.Series([95.0] * 30)) is None  # 20일 넘게 위 · 20% 안 빠짐 = 의미 있는 고점 아님
    # W 바닥 (12/10 로블록스): 150 에서 내려와 저점 60 · 55 · 62 를 세 번 찍고 (사이 고점 75) 77 로 올라섬 = 목선 돌파 · 목선 아래 2% = 만드는 중
    wv = [150.0] * 10 + seg(150, 60, 20) + seg(60, 75, 6) + seg(75, 55, 6) + seg(55, 74, 6) + seg(74, 62, 6) + seg(62, 73, 5)
    g = _wbot(np.array(wv + [77.0]), len(wv))
    assert g and g["out"] and len(g["lows"]) == 3 and g["N"] == 75.0 and g["ago"] == 0, g
    g = _wbot(np.array(wv + [73.5]), len(wv))
    assert g and not g["out"], g
    assert _wbot(np.array(wv + [77.0] * 6), len(wv) + 5) is None  # 넘은 지 3주 넘음 = 지난 신호
    # 🔁 200일선 재도전 (12/16 한국피아이엠): 오르다 → 폭락 → 밑판 (흔들리며 저점 높임) → 200일선 아래 20% 안 = 준비 → 거래량 터지며 위로 = 돌파 (거래량 8배)
    z = np.sin(np.arange(400) * 1.7) * 1.5  # 매일 오르내림 (직선이면 RSI 가 0·100 으로 붙음)
    rz = seg(50, 130, 230) + seg(130, 42, 25) + seg(42, 60, 25) + seg(60, 49, 30) + seg(49, 58, 20) + seg(58, 53, 15) + seg(53, 72, 20)
    px_ = pd.Series(np.array(rz) + z[:len(rz)], index=pd.bdate_range("2025-01-01", periods=len(rz)))
    vo = pd.DataFrame({"c": px_, "o": px_, "v": [1e5] * len(rz)}, index=px_.index)
    e = next(x for x in signals(px_, ohlcv=vo)["ev"] if x["k"] in R2)
    assert e["k"] == "r200f" and -20 <= e["gap"] < 0 and "200일선까지" in e["t"] and "RSI 바닥" in e["t"], e
    px2 = pd.concat([px_, pd.Series([95.0, 96.0], index=pd.bdate_range(px_.index[-1] + pd.Timedelta(days=1), periods=2))])
    vo2 = pd.DataFrame({"c": px2, "o": px2, "v": [1e5] * len(rz) + [8e5, 2e5]}, index=px2.index)
    e = next(x for x in signals(px2, ohlcv=vo2)["ev"] if x["k"] in R2)
    assert e["k"] == "r200" and e["d"] == 1 and e["vx"] == 8.0 and "🔊" in e["t"] and "실패선" in e["t"], e
    assert not any(x["k"] in R2 for x in signals(px2, ohlcv=vo2.assign(v=1e5))["ev"] if x["k"] == "r200f")  # 돌파했으면 준비는 안 뜸
    # 최근 4년 월봉 저항선 (12/10 유니티): 올타임하이 200 은 5년 전 · 최근 4년 고가 52 를 두 번 못 넘다가 54 로 넘음
    mi = pd.date_range("2021-01-31", periods=72, freq="ME")
    hh = [200.0] * 6 + [60.0] * 18 + [30.0] * 12 + [50.0, 30, 30, 30, 30, 30] + [20.0] * 12 + [52.0, 30, 20, 25, 30, 35] + [40.0] * 12
    e = next(x for x in signals(pd.Series(seg(40, 51, 119) + [54.0], index=pd.bdate_range("2026-06-25", periods=120)), mb=pd.DataFrame({"h": hh, "l": [x * 0.9 for x in hh]}, index=mi))["ev"] if x["k"] == "mres")
    assert e["d"] == 0 and e["tf"] == "m" and "저항선 52 (" in e["t"] and "2번 막혔던" in e["t"] and e["pts"][1][1] == 52.0, e
    # 주봉 헤드앤숄더 (12/11 캐터필러 주봉 종가 그대로): 왼쪽 어깨 894 · 머리 993 · 오른쪽 어깨 843 · 가로 목선 798 → 729 로 내려감 (8주 전)
    cat = list(np.linspace(300, 700, 60)) + [722, 769, 755, 738, 677, 690, 677, 691, 713, 786, 790, 827, 886, 894, 885, 876, 872, 900, 907, 982, 993, 959, 948, 877, 887,
                                              813, 840, 855, 826, 798, 812, 817, 807, 820, 843, 799, 729, 685, 623, 559, 600, 510, 562, 586, 575]
    ks = {x["k"]: x for x in signals(pd.Series(cat, index=pd.date_range("2025-01-03", periods=len(cat), freq="W-FRI")), us=True)["ev"]}
    e = ks.get("whs")
    assert e and not e["up"] and e["tf"] == "w" and "가로 목선 798.00 아래로" in e["t"] and "(주봉 · 8주 전)" in e["t"] and "머리" in e["t"] and e["ln"][0][1] == 798.0, list(ks)
    spike = [x * 1.6 if 975 <= x <= 995 else x for x in cat]  # 머리만 1.6배로 튐 = 급등·급락 (헤드앤숄더 아님)
    assert "whs" not in {x["k"] for x in signals(pd.Series(spike, index=pd.date_range("2025-01-03", periods=len(cat), freq="W-FRI")), us=True)["ev"]}
    # 🧲 일봉 눌림 (12/13): 100 에서 막힌 박스 → 101 로 넘고 112 까지 → 102 로 되돌아옴 = 돌파 뒤 첫 눌림 · 96 (윗선 −3% 아래) = 돌파 실패라 없음
    bx = seg(60, 100, 100) + [100.0] + seg(99, 90, 15) + seg(90, 98, 15) + seg(99, 112, 10) + seg(112, 102, 6) + [102.0]
    bi = lambda L: pd.Series(L, index=pd.bdate_range("2025-01-01", periods=len(L)))  # noqa: E731
    e = next(x for x in signals(bi(bx))["ev"] if x["k"] == "dpb")
    assert e["d"] == 0 and e["s"] == 88 and "첫 눌림" in e["t"] and e["pts"][0] == ["25-05-21", 100.0] and "97 아래로" in e["t"], e
    assert "dpb" not in {x["k"] for x in signals(bi(bx + [96.0]))["ev"]}
    # 오르는 추세 (50 → 100 → 125) 뒤 114 로 내려와 20일선(약 115) −0.7% = 20일선 눌림 — 줄 선 뒤 처음 닿은 것이라 12/17 부터는 🌱 정배열 첫 눌림 (pb20 은 안 띄움)
    up = seg(50, 100, 220) + seg(100, 125, 15) + seg(125, 116, 5) + [114.0]
    ks = {x["k"]: x for x in signals(bi(up))["ev"]}
    e = ks["apb"]
    assert e["d"] == 0 and "정배열 첫 눌림" in e["t"] and "9% 내려와" in e["t"] and "pb20" not in ks, e
    # 🧲 기준봉 중심선 (12/15): 100 언저리 → 시가 100·종가 112 장대양봉 (거래량 5배) → 118 까지 → 조용히 106 (몸통 가운데) · 99 = 기준봉 시가 아래 = 깨짐
    cc = [100.0] * 80 + [112.0, 115, 118, 114, 110, 107, 106]
    oo = cc[:80] + [100.0] + cc[80:-1]
    vv = [1000.0] * 80 + [5000.0, 3000, 2000, 1500, 900, 800, 700]
    ob = lambda C, O, V: pd.DataFrame({"c": C, "o": O, "v": V}, index=pd.bdate_range("2025-01-01", periods=len(C)))  # noqa: E731
    e = next(x for x in signals(bi(cc), ohlcv=ob(cc, oo, vv))["ev"] if x["k"] == "kbar")
    assert e["d"] == 1 and "장대양봉 (+12%, 거래량 20일 평균의 5.0배)" in e["t"] and "몸통 가운데 106" in e["t"] and "기준봉 시가 100 아래로" in e["t"], e
    assert "kbar" not in {x["k"] for x in signals(bi(cc[:-1] + [99.0]), ohlcv=ob(cc[:-1] + [99.0], oo, vv))["ev"]}  # 시가 아래 = 깨짐
    assert "kbar" not in {x["k"] for x in signals(bi(cc), ohlcv=ob(cc, oo, vv[:-3] + [4000.0] * 3))["ev"]}  # 거래량이 안 줄면 조용한 눌림 아님
    # 🌱 흑자 전환 (12/11 유니티: 26.3Q 영업이익 1.01억 달러 · 11/5 발표) · 대한항공처럼 한 분기 적자 뒤 · 65거래일 지나면 없음 · 전 분기도 흑자면 없음
    ci = pd.Series(range(40), index=pd.bdate_range("2026-10-01", periods=40), dtype=float)
    e = _turnp([("26.1Q", -3.51e8, -3.48e8), ("26.2Q", -3.2e7, -2.4e7), ("26.3Q", 1.01e8, 1.21e8)], "2026-11-05", ci, True)
    assert e["on"] == "26-11-05" and e["d"] == 39 - list(ci.index).index(pd.Timestamp("2026-11-05")) and "-3,200만 달러 → 1.01억 달러" in e["t"] and "적자 2개 분기 뒤 흑자 (자료가" in e["t"] and "순이익도 흑자 (1.21억 달러)" in e["t"], e
    e = _turnp([("25.4Q", 1549.0, 183.0), ("26.1Q", 5174.0, 337.0), ("26.2Q", -2071.0, -6001.0), ("26.3Q", 3492.0, -1.0)], "2026-11-24", ci, False)
    assert "적자 1개 분기 뒤 흑자 ·" in e["t"] and "-2,071억 원 → 3,492억 원" in e["t"] and "순이익은 아직 적자" in e["t"], e
    assert _turnp([("a", -1.0, None), ("b", 1.0, None)], "2026-06-01", pd.Series(range(100), index=pd.bdate_range("2026-06-01", periods=100), dtype=float), True) is None and _turnp([("a", 1.0, None), ("b", 2.0, None)], "2026-11-05", ci, True) is None
    print("ok", fr["st"], [e["t"] for e in fr["ev"]][:4])


if __name__ == "__main__":
    _test() if "--test" in sys.argv else main()
