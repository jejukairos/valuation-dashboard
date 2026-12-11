"""📐 주봉 차트 모양 — 조건에 맞으면 종목 상세·첫 화면에 한 줄로 알려 줌 (매수·매도 판단 아님).
① 윌리엄 오닐 컵위드핸들 ② 하락 추세선(고점-고점 / 저점-저점) 돌파·이탈 ③ 전고점 돌파 ④ 돌파한 전고점으로 다시 내려와 지지 시험.
shortcut: 주봉 '종가'만으로 판단 (장중 고가·저가 꼬리는 못 봄) — 더 정확히 하려면 가격 수집을 고가·저가 포함으로 바꿀 것."""
import numpy as np

from compute import weekly_close


def _piv(w, k, hi=True):
    """좌우 k주 안에서 가장 높은(hi) / 낮은 주. 마지막 k주는 아직 확정이 안 돼서 뺌."""
    return [i for i in range(k, len(w) - k) if w[i] == (w[i - k:i + k + 1].max() if hi else w[i - k:i + k + 1].min())]


def _prior(w, T):
    """전고점: 2년 안에서 가장 높았고 13주 넘게 못 넘던 고점(좌우 13주 최고), 최근 3년 안에 넘은 것 → [(고점 주, 처음 넘은 주, 값)]"""
    out = []
    for j in _piv(w, 13):
        L = w[j]
        up = np.nonzero(w[j + 1:T + 1] > L)[0]
        if len(up) and up[0] + 1 >= 13 and T - (j + 1 + up[0]) <= 156 and L >= w[max(0, j - 104):j + 1].max():
            out.append((j, j + 1 + int(up[0]), L))
    return out


def _prior_sig(w, T):
    """전고점 신호 하나만 (돌파 > 지지 시험 > 아래로 내려옴) → (kind, 고점 주, 처음 넘은 주, 값) | None — 주봉 차트 모양(weekly)과 📶 차트 신호(ma_signal)가 같이 씀."""
    pri = _prior(w, T)
    far = [p for p in pri if T - p[1] >= 4 and w[p[1]:T + 1].max() >= p[2] * 1.10]  # 넘은 뒤 10%+ 더 올랐던 전고점
    for kind, ps in (("brk", [p for p in pri if T - p[1] <= 2 and w[T] > p[2]]), ("test", [p for p in far if p[2] * 0.97 <= w[T] <= p[2] * 1.05]),
                     ("lost", [p for p in far if w[T] < p[2] * 0.97 and T - max(i for i in range(p[1], T + 1) if w[i] >= p[2] * 0.97) <= 4])):
        if ps:
            return (kind, *max(ps, key=lambda p: p[2]))
    return None


def _round(w, T):
    """둥근 바닥 (주봉 종가 · 📶 차트 신호, 사용자 12/5 옴니콤 그림: 고점에서 내려와 1~2년 접시처럼 바닥을 다지고 다시 올라옴 — 손잡이가 없어 컵앤핸들엔 안 잡히는 모양).
    왼쪽 고점 a (좌우 4주 최고 + 앞 26주 최고, 30~156주 전) → 15~50% 내려간 바닥 b (전체 기간의 가운데 60% 안 = V 자 아님) → 떨어진 폭의 3/4 넘게 되찾음 + 바닥 뒤 최고 종가의 3% 안 (아직 올라가는 중) ·
    a~지금 절반 넘는 주가 a 보다 10%+ 아래 (접시) · a 를 넘은 적 없으면 '만드는 중', 2주 안에 처음 넘었으면 out. → {a, b, out, ago} | None"""
    for a in sorted((i for i in _piv(w, 4) if T - 156 <= i <= T - 30), key=lambda i: -w[i]):
        H, b = w[a], a + 1 + int(w[a + 1:T + 1].argmin())
        over = np.nonzero(w[a + 1:T + 1] > H)[0]
        t = a + 1 + int(over[0]) if len(over) else None  # a 를 처음 넘은 주
        if H < w[max(0, a - 26):a + 1].max() or not 0.15 <= 1 - w[b] / H <= 0.50 or not 0.2 <= (b - a) / (T - a) <= 0.8 or (t is not None and (T - t > 2 or w[T] <= H)):
            continue
        if w[T] < w[b] + 0.75 * (H - w[b]) or w[T] < 0.97 * w[b:T + 1].max() or (w[a + 1:T + 1] < 0.9 * H).mean() < 0.5:
            continue
        return {"a": a, "b": b, "out": t is not None, "ago": T - t if t is not None else 0}
    return None


def _line(w, T, hi):
    """하락 추세선: 최근 2.5년 안 가장 높은 고점 A ~ 그 뒤 더 낮은 고점 B (저점선은 A 뒤 첫 큰 저점 ~ 더 낮은 저점).
    A~B 사이 종가가 선 밖(2% 넘게)으로 나간 적 없어야 함. → (A, B, 기울기, 처음 뚫은 주 | None)"""
    lo = max(0, T - 130)
    hp = [i for i in _piv(w, 6) if lo <= i <= T - 4]
    if not hp:
        return None
    A0 = max(hp, key=lambda i: w[i])
    piv = hp if hi else [i for i in _piv(w, 6, False) if A0 < i <= T - 4]
    if len(piv) < 2:
        return None
    A, sign = (A0 if hi else piv[0]), (1 if hi else -1)
    for B in reversed([i for i in piv if i - A >= 8 and w[i] < w[A]]):
        s = (w[B] - w[A]) / (B - A)
        ln = w[A] + s * (np.arange(len(w)) - A)
        if np.any(sign * (w[A + 1:B] - ln[A + 1:B] * (1 + sign * 0.02)) > 0):
            continue  # 사이에서 선을 뚫은 적이 있으면 다음 B
        if hi and w[A] / w[B] - 1 < 0.10:
            return None  # 10% 도 안 내려온 선은 추세라 부르기 어려움
        brk = np.nonzero(sign * (w[B + 1:T + 1] - ln[B + 1:T + 1]) > 0)[0]
        return A, B, s, (B + 1 + int(brk[0]) if len(brk) else None)
    return None


def _cup(w, T, lip=1.05):
    """오닐 컵위드핸들: 25% 넘게 오른 뒤 왼쪽 입술 → 12~40% 내려간 둥근 바닥 → 왼쪽 입술 90~105% 까지 회복(오른쪽 입술, 7~65주)
    → 3~15% 짧게 눌림(손잡이 1~10주, 컵 위쪽 절반) → 손잡이 고점 위로 종가가 올라서면 '돌파'."""
    for t in (T, T - 1, T - 2):  # 돌파는 2주 전까지 '돌파'로 보여 줌
        for a in sorted((i for i in _piv(w, 4) if t - 75 <= i <= t - 9), reverse=True):
            H = w[a]
            if H < 1.25 * w[max(0, a - 30):a + 1].min():
                continue
            b = a + 1 + int(w[a + 1:t].argmin())
            if not 0.12 <= 1 - w[b] / H <= 0.40 or b >= t - 3:
                continue
            c = b + 1 + int(w[b + 1:t].argmax())
            R = w[c]
            if not (0.90 * H <= R <= lip * H and 7 <= c - a <= 65) or w[a + 1:c].max() > max(H, R):  # lip = 오른쪽 입술이 왼쪽보다 얼마까지 높아도 되나 (월봉 컵은 1.15 — 에어비앤비 12/10)
                continue
            out = w[t] > R
            h = w[c + 1:t] if out else w[c + 1:t + 1]
            if not 1 <= len(h) <= 10 or not 0.03 <= 1 - h.min() / R <= 0.15 or h.min() < w[b] + (H - w[b]) / 2:
                continue
            if t < T and not (out and w[T] > R):
                continue
            return {"a": a, "b": b, "c": c, "R": R, "out": bool(out), "ago": T - t}
    return None


def _wbot(w, T, look=3):
    """W 바닥 — 쌍바닥·세 번 다진 바닥 (주봉 종가 · 📶 차트 신호, 사용자 12/10 로블록스 주봉 그림: 바닥을 세 번 찍고 올라섬).
    최근 45주 안 저점들(좌우 3주 최저) 중 가장 낮은 저점의 25% 안에 있는 것만 · 6주 안에 붙은 저점은 한 번으로 (더 낮은 쪽) → 2번 이상 · 첫 저점~끝 저점 8주+ ·
    목선 N = 그 사이 가장 높은 종가 (두 끝 저점보다 15%+ 위) · 첫 저점 앞 40주 안에 N 의 1.3배 넘는 값 (크게 내려와서 생긴 바닥) ·
    끝 저점 뒤 종가가 N 위로 올라서서 계속 위 (look 주 안) = out · 아직 아래인데 5% 안 = 만드는 중. → {lows, N, out, ago} | None"""
    lows = [i for i in _piv(w[:T + 1], 3, False) if i >= T - 45]
    if len(lows) < 2:
        return None
    B = min(w[i] for i in lows)
    grp = []
    for i in (i for i in lows if w[i] <= B * 1.25):
        if grp and i - grp[-1] < 6:
            grp[-1] = min(grp[-1], i, key=lambda j: w[j])
        else:
            grp.append(i)
    if len(grp) < 2 or grp[-1] - grp[0] < 8:
        return None
    F, Z = grp[0], grp[-1]
    N = w[F:Z + 1].max()
    if N < 1.15 * max(w[F], w[Z]) or w[max(0, F - 40):F + 1].max() < 1.3 * N:
        return None
    under = np.nonzero(w[Z:T + 1] <= N)[0]  # 목선 아래(위)에 있던 마지막 주 — 그 뒤로 계속 위면 돌파
    last = Z + int(under[-1])
    out = bool(last < T)
    if (out and T - last - 1 > look) or (not out and w[T] < 0.95 * N):
        return None
    return {"lows": grp, "N": float(N), "out": out, "ago": T - last - 1 if out else 0}


def _ihs(c, T, look=5, flat=False):
    """역헤드앤숄더 (일봉 종가 · 📶 차트 신호, 사용자 12/3): 내려오다 왼쪽 어깨 L → 더 깊은 머리 H → 오른쪽 어깨 R, 두 반등 고점 P1·P2 를 이은 선 = 목선.
    머리가 두 어깨보다 3%+ 깊음 · 두 어깨 높이 차 12% 안 · 어깨는 목선보다 4%+ 아래 · 목선~머리 8%+ · 좌우 폭 1/3~3배 · 전체 20~130일 · 어깨·머리 사이 다리마다 3일+ (하루 이틀 흔들린 건 어깨가 아님 — 파두 12/3: 급반등 중 하루 눌림이 어깨로 잡혔음) ·
    L 앞 60일 안에 목선보다 높은 값 (내려와서 생긴 바닥) → 종가가 목선 위로 올라서면 out (look 일 전까지), 아니면 목선 5% 안이면 '만드는 중'.
    flat = 목선을 P2 (머리와 오른쪽 어깨 사이) 높이의 가로선으로 — 주봉용 (사용자 12/11 캐터필러 주봉 그림: 가로 목선 · 주봉 종가로는 왼쪽 어깨~머리 사이 눌림이 2.5% 뿐이라 기울어진 목선으론 못 잡음).
    헤드앤숄더(천장)는 1/c 를 넣으면 같은 식. shortcut: 종가만 봄 (장중 꼬리는 못 봄), 꼬리까지 보려면 고가·저가도 받아서 어깨·머리를 저가로."""
    for t in range(T, T - look - 1, -1):
        for W in (40, 70, 110, 150):
            lo = max(0, t - W)
            if t - lo < 25:
                continue
            H = lo + int(c[lo:t - 4].argmin())
            if H - lo < 8 or t - H < 6:
                continue
            P2 = H + 1 + int(c[H + 1:t].argmax())
            if P2 + 1 >= t or P2 - H < 3:
                continue
            R = P2 + 1 + int(c[P2 + 1:t].argmin())
            if R - P2 < 3 or t - R < 2 or c[H] > 0.97 * c[R] or c[R] > 0.96 * c[P2]:
                continue
            for L in range(H - 5, max(4, H - 3 * (R - H)) - 1, -1):
                if c[L] != c[max(0, L - 3):L + 4].min() or not (1 / 3 <= (H - L) / (R - H) <= 3 and 20 <= R - L <= 130):
                    continue
                P1 = L + 1 + int(c[L + 1:H].argmax())
                s = 0.0 if flat else (c[P2] - c[P1]) / (P2 - P1)
                nk = c[P2] + s * (np.arange(T + 1) - P2)  # 기울어진 목선이면 nk[P1] = c[P1]
                if P1 - L < 3 or H - P1 < 3 or c[L] > c[L:P1 + 1].min() or c[H] > 0.97 * c[L] or abs(c[L] / c[R] - 1) > 0.12 or c[L] > 0.96 * nk[P1] or abs(c[P1] / c[P2] - 1) > 0.10 \
                        or (flat and max(c[L], c[R]) > 1.5 * c[H]):  # 주봉: 머리가 어깨보다 50% 넘게 튀면 급등·급락 (12/11 롯데쇼핑 머리 195,600 vs 어깨 113,300)
                    continue
                if 1 - c[H] / nk[H] < 0.08 or c[max(0, L - 60):L].max() <= nk[P1] or np.any(c[L:t] > nk[L:t] * 1.015):
                    continue
                out = bool(c[t] > nk[t])
                if (out and not np.all(c[t:T + 1] > nk[t:T + 1])) or (not out and (t < T or c[T] < 0.95 * nk[T])):
                    continue
                return {"L": L, "P1": P1, "H": H, "P2": P2, "R": R, "t": t, "out": out, "ago": T - t, "nk": nk}
    return None


def _dtl(c, T, look=5, near=0.04):
    """하락 추세선·하락 쐐기 (일봉 종가 · 📶 차트 신호, 사용자 12/4 코스피 그림: 고점을 이은 내려오는 선 + 저점을 이은 선이 모이는 쐐기, 지수가 윗선에 닿은 자리).
    윗선 = _line (최근 130일 가장 높은 고점 A ~ 더 낮은 고점 B, 사이에 선을 2% 넘게 뚫은 적 없음, 10%+ 내려옴).
    look 일 안에 종가가 윗선 위로 올라서서 계속 위 = out · 아직 아래인데 near(4%) 안 = 닿음 · B 뒤에 선을 2% 안으로 살짝 넘었다 돌아온 건 닿은 것 (선은 살아 있음).
    아랫선 = A 뒤 가장 낮은 저점 j 와 그 앞 저점 i (가장 이른 것 · i~오늘 종가가 선 2% 아래로 안 감) · 윗선이 더 가파르게 내려오면 wedge.
    → {A, B, up 윗선 값들, out, ago, lo (i, j, 아랫선 값들) | None, wedge} | None"""
    ln = _line(c, T, True)
    if not ln:
        return None
    A, B, s, _ = ln
    up = c[A] + s * (np.arange(T + 1) - A)
    below = np.nonzero(c[B:T + 1] <= up[B:T + 1])[0]  # 선 아래(위)에 있던 마지막 날 — 그 뒤로 계속 위면 돌파
    last = B + int(below[-1]) if len(below) else B
    if np.any(c[B:last + 1] > up[B:last + 1] * 1.02):
        return None  # 전에 2% 넘게 뚫었다가 돌아온 선은 이미 깨진 선 (2% 안 살짝 넘은 건 닿은 것으로 봄 — 코스피 26/10/1~2)
    out, brk = last < T, last + 1
    if (out and T - brk > look) or (not out and c[T] < up[T] * (1 - near)):
        return None
    lows = [i for i in _piv(c[:T + 1], 6, False) if i > A]
    lo = None
    if len(lows) >= 2:
        j = min(lows, key=lambda i: c[i])
        for i in lows:
            if j - i >= 8 and c[i] > c[j]:
                dn = c[i] + (c[j] - c[i]) / (j - i) * (np.arange(T + 1) - i)
                if not np.any(c[i + 1:T + 1] < dn[i + 1:T + 1] * 0.98):
                    lo = (i, j, dn)
                    break
    wedge = bool(lo and s / up[T] < (lo[2][T] - lo[2][T - 1]) / lo[2][T] < 0)  # 둘 다 내려오고 윗선이 더 가파름 (하루에 몇 % 씩)
    return {"A": A, "B": B, "up": up, "out": out, "ago": T - brk if out else 0, "lo": lo, "wedge": wedge}


def _rsidiv(c, r, T, look=10):
    """RSI 상승 다이버전스 (일봉 · 사용자 12/4 코스피 그림 아래 칸): 주가 저점은 더 낮아졌는데 RSI 저점은 더 높음 = 내리는 힘이 약해짐.
    L2 = 최근 look 일 안 저점 (좌우 3일) · L1 = 그 8~70일 앞 저점 (좌우 5일) · c[L2] 가 1%+ 더 낮음 · RSI 는 3+ 높음 (여럿이면 RSI 가 가장 낮았던 저점) · L1 때 RSI 40 아래 · 지금 종가 > L2.
    하락 다이버전스는 (1/c, 100 − RSI) 를 넣으면 같은 식. → (L1, L2) | None"""
    l2 = [i for i in _piv(c[:T + 1], 3, False) if T - i <= look]
    if not l2 or c[T] <= c[l2[-1]]:
        return None
    L2 = l2[-1]
    ok = [i for i in _piv(c[:T + 1], 5, False) if 8 <= L2 - i <= 70 and r[i] == r[i] and r[i] < 40 and c[L2] < c[i] * 0.99 and r[L2] >= r[i] + 3]
    return (min(ok, key=lambda i: r[i]), L2) if ok else None


def weekly(px, dg=0, weeks=156):
    """일별 종가 → {"w": 최근 3년 주봉, "sig": [{k, t, d}], "lines": [...], "levels": [...]}"""
    s = weekly_close(px)
    if len(s) < 60:
        return None
    w, D = s.values.astype(float), [d.strftime("%Y-%m-%d") for d in s.index]
    T, r = len(w) - 1, lambda v: round(float(v), dg) if dg else int(round(float(v)))  # 한국(원)은 정수 — '257,000.0' 이 안 되게
    sig, lines, levels = [], [], []
    cup = _cup(w, T)
    if cup:
        R, depth = cup["R"], (1 - w[cup["b"]] / w[cup["a"]]) * 100
        levels.append({"v": r(R), "t": "손잡이 고점"})
        lines.append({"k": "cup", "p": [[D[i], r(w[i])] for i in (cup["a"], cup["b"], cup["c"])]})
        sig.append({"k": "cup", "t": "컵위드핸들 돌파" if cup["out"] else "컵위드핸들 만드는 중",
                    "d": f"{D[cup['a']][:7]} 고점 → {depth:.0f}% 눌린 컵 {cup['c'] - cup['a']}주 → 손잡이 고점 {r(R):,}"
                         + (f" 위로 종가 돌파{f' ({cup['ago']}주 전)' if cup['ago'] else ''}" if cup["out"] else f" 아래 {(w[T] / R - 1) * 100:.1f}%")})
    for hi in (True, False):
        ln = _line(w, T, hi)
        if not ln:
            continue
        A, B, sl, brk = ln
        if brk is not None and T - brk > 26:
            continue  # 반년 넘게 전에 뚫린 선은 그리지 않음
        end = brk if brk is not None else T
        lines.append({"k": "hi" if hi else "lo", "p": [[D[A], r(w[A])], [D[end], r(w[A] + sl * (end - A))]]})
        if brk is not None and T - brk <= 3 and (w[T] > w[A] + sl * (T - A)) == hi:
            sig.append({"k": "hi" if hi else "lo", "t": "하락 추세선 위로 돌파" if hi else "하락 추세 아래선 이탈",
                        "d": f"{D[A][:7]}·{D[B][:7]} {'고점' if hi else '저점'}을 이은 선을 {D[brk][5:]} 주 종가로 {'뚫고 올라감' if hi else '깨고 내려감'}"})
    ps = _prior_sig(w, T)
    if ps:
        kind, j, t0, L = ps
        levels.append({"v": r(L), "t": "전고점"})
        d = {"brk": f"{D[j][:7]} 고점 {r(L):,} 을 {t0 - j}주 만에 주봉 종가로 넘음",
             "test": f"{D[t0][:7]} 넘었던 {D[j][:7]} 고점 {r(L):,} 근처로 내려옴 (지금 {(w[T] / L - 1) * 100:+.1f}%) — 여기서 버티는지가 관심",
             "lost": f"{D[t0][:7]} 넘었던 {D[j][:7]} 고점 {r(L):,} 아래로 내려옴 (지금 {(w[T] / L - 1) * 100:+.1f}%)"}[kind]
        sig.append({"k": kind, "t": {"brk": "전고점 돌파", "test": "돌파한 전고점 지지 시험", "lost": "돌파한 전고점 아래로 다시 내려옴"}[kind], "d": d})
    return {"asof": D[T], "w": [[D[i], r(w[i])] for i in range(max(0, T - weeks + 1), T + 1)], "sig": sig, "lines": lines, "levels": levels}


if __name__ == "__main__":  # 간단 점검: 모양을 일부러 만든 주가로
    import pandas as pd

    def mk(v):
        idx = pd.date_range("2020-01-03", periods=len(v), freq="W-FRI")
        return pd.Series(v, index=idx, dtype=float)

    # 전고점 지지 시험: 100 고점 → 60주 동안 못 넘음 → 돌파해서 150 → 다시 101
    v = list(np.linspace(50, 100, 30)) + list(np.linspace(99, 70, 30)) + list(np.linspace(71, 99, 30)) + list(np.linspace(102, 150, 12)) + list(np.linspace(148, 101, 10))
    res = weekly(mk(v))
    assert any(x["k"] == "test" for x in res["sig"]), res["sig"]
    # 전고점 돌파: 막 넘은 주
    res = weekly(mk(list(np.linspace(50, 100, 30)) + list(np.linspace(99, 70, 30)) + list(np.linspace(71, 99, 30)) + [103]))
    assert any(x["k"] == "brk" for x in res["sig"]), res["sig"]
    # 컵위드핸들 돌파: 60→100 오름, 100→75 컵, 75→98 회복, 98→92 손잡이, 101 돌파
    cup = list(np.linspace(60, 100, 20)) + list(100 - 25 * np.sin(np.linspace(0, np.pi, 30))[1:]) + [97, 98, 96, 94, 92, 93, 101]
    res = weekly(mk(list(np.linspace(55, 60, 40)) + cup))
    assert any(x["k"] == "cup" and "돌파" in x["t"] for x in res["sig"]), res["sig"]
    # 하락 추세선 돌파: 지그재그로 내려가다 선 위로
    z = []
    for i in range(6):
        z += list(np.linspace(100 - i * 8, 80 - i * 8, 8)) + list(np.linspace(80 - i * 8, 92 - (i + 1) * 8, 8))
    res = weekly(mk(list(np.linspace(60, 100, 20)) + z + [70, 75, 82]))
    assert any(x["k"] == "hi" for x in res["sig"]), res["sig"]
    # 역헤드앤숄더 (일봉): 120→90 왼쪽 어깨 → 100 → 80 머리 → 99 → 89 오른쪽 어깨 → 목선(약 99) 위로
    seg = lambda a, b, k: list(np.linspace(a, b, k, endpoint=False))  # noqa: E731
    ih = np.array(seg(120, 90, 15) + seg(90, 100, 8) + seg(100, 80, 10) + seg(80, 99, 10) + seg(99, 89, 8) + seg(89, 97, 5) + [98.0, 103.0])
    g = _ihs(ih, len(ih) - 1)
    assert g and g["out"] and g["ago"] == 0 and (ih[g["L"]], ih[g["H"]], ih[g["R"]]) == (90, 80, 89), g
    g = _ihs(ih[:-1], len(ih) - 2)
    assert g and not g["out"], g  # 하루 전: 아직 목선 아래 = 만드는 중
    assert _ihs(np.array(seg(120, 90, 15) + seg(90, 100, 8) + seg(100, 80, 10) + seg(80, 99, 10) + [99.0, 93, 98, 103]), 46) is None  # 하루 눌린 건 오른쪽 어깨가 아님
    g = _ihs(np.r_[ih, 104, 105], len(ih) + 1)
    assert g and g["out"] and g["ago"] == 2, g  # 돌파 이틀 뒤에도 '2일 전 돌파'
    assert _ihs(np.r_[ih, 96.0], len(ih)) is None  # 돌파했다가 목선 아래로 되돌아옴
    g = _ihs(1 / (200 - ih), len(ih) - 1)  # 뒤집은 주가 = 헤드앤숄더 (천장) → 목선 아래로
    assert g and g["out"] and 200 - ih[g["H"]] == 120, g
    assert _ihs(np.array(seg(100, 150, 80) + seg(150, 120, 40)), 119) is None and _ihs(np.linspace(150, 80, 120), 119) is None  # 그냥 오르내린 주가
    # 하락 추세선·쐐기 (일봉, 사용자 12/4 코스피 그림): 오르다 200 고점 → 고점 200·170·150·134, 저점 140·128·120·114 로 모이며 내려옴 → 윗선(오늘 약 121)에 닿음 → 넘음
    wd = np.array(seg(120, 200, 30) + seg(200, 140, 20) + seg(140, 170, 12) + seg(170, 128, 16) + seg(128, 150, 10) + seg(150, 120, 14) + seg(120, 134, 8) + seg(134, 114, 10) + seg(114, 119, 8))
    g = _dtl(wd, len(wd) - 1)
    assert g and not g["out"] and g["wedge"] and wd[g["A"]] == 200 and wd[g["lo"][1]] == 114 and 0 < g["up"][-1] / wd[-1] - 1 < 0.04, g
    assert _dtl(wd[:-6], len(wd) - 7) is None  # 엿새 전: 아직 선에서 멀어요 (4% 밖)
    g = _dtl(np.r_[wd, 124.0, 126.0], len(wd) + 1)
    assert g and g["out"] and g["ago"] == 1, g  # 어제 선 위로 올라서서 오늘도 위
    assert _dtl(np.r_[wd, 126.0, 127, 128, 129, 130, 131, 132], len(wd) + 6) is None  # 7일 전에 넘은 건 지난 신호
    assert _dtl(np.r_[wd, 132.0, 118.0], len(wd) + 1) is None  # 2% 넘게 뚫었다가 다시 아래 = 이미 깨진 선
    assert _dtl(np.linspace(100, 180, 150), 149) is None
    # RSI 상승 다이버전스: 급하게 내린 저점 100 (RSI 낮음) → 반등 → 천천히 더 낮은 저점 97 (RSI 는 더 높음) → 사흘 오름
    from bigtech import rsi_s
    dv = np.array(seg(150, 148, 10) + seg(148, 100, 12) + seg(100, 116, 10) + seg(116, 97, 30) + [97.0, 98, 99, 100, 101])
    rr = pd.Series(rsi_s(pd.Series(dv)), dtype=float).values
    x = _rsidiv(dv, rr, len(dv) - 1)
    assert x and (dv[x[0]], dv[x[1]]) == (100, 97) and rr[x[1]] > rr[x[0]] + 3, (x, rr[20:24], rr[-8:])
    assert _rsidiv(dv[:-3], rr[:-3], len(dv) - 4) is None and _rsidiv(np.linspace(150, 80, 120), pd.Series(rsi_s(pd.Series(np.linspace(150, 80, 120))), dtype=float).values, 119) is None
    x = _rsidiv(1 / (300 - dv), 100 - pd.Series(rsi_s(pd.Series(300 - dv)), dtype=float).values, len(dv) - 1)
    assert x and (300 - dv[x[0]], 300 - dv[x[1]]) == (200, 203), x  # 뒤집으면 하락 다이버전스 (고점은 높아지는데 RSI 는 낮아짐)
    # 둥근 바닥 (주봉, 사용자 12/5 옴니콤 그림): 60→100 오름 → 25주 동안 70 까지 → 25주 동안 95 까지 (만드는 중) → 101·102 (왼쪽 고점 100 을 넘음)
    rb = np.array(seg(60, 100, 30) + seg(100, 70, 25) + seg(70, 95, 25) + [95.0])
    g = _round(rb, len(rb) - 1)
    assert g and not g["out"] and (rb[g["a"]], rb[g["b"]]) == (100, 70), g
    g = _round(np.r_[rb, 101.0, 102.0], len(rb) + 1)
    assert g and g["out"] and g["ago"] == 1, g
    assert _round(rb[:-8], len(rb) - 9) is None  # 8주 전: 아직 3/4 을 못 되찾음
    assert _round(np.array(seg(60, 100, 30) + seg(100, 70, 5) + seg(70, 95, 45) + [95.0]), 80) is None  # 5주 만에 급락한 V 자는 둥근 바닥이 아님
    assert _prior_sig(np.array(v), len(v) - 1)[0] == "test"
    print("patterns 점검 통과")
