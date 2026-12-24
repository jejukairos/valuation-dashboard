"""🏷 업종 표 하나 — 채널 글·리포트 제목 → 업종 → 내 종목 묶음 순서 (보유 종목 > 보유 업종 > 관심 종목 > 관심 업종 > 공동 …, 사용자 12/24).
cn_news.py (🌏 중국·아시아 소식) 와 tools/tg_day_reports.py (⚡ 피카츄 아저씨 리포트 요약) 가 같이 씀.   python collector/sect.py = 점검"""
import re

# (이름, 글에서 찾는 말, 그 업종인 내 종목 = stocks.yaml industry 에서 찾는 말)
SECT = [
    ("🛠 반도체 장비", r"반도체 ?(?:제조)?장비|노광|DUV|EUV|ASML|램리서치|도쿄일렉트론|MATCH 법|수출통제 현대화|식각|증착", r"반도체장비"),
    ("🟩 기판·부품", r"기판|PCB|패키징|실리카|MLCC", r"기판"),
    ("💡 광통신", r"광모듈|광통신|광연결|광섬유|CPO|이노라이트|포토닉스", r"AIDC|AI 클라우드"),
    ("🏢 AI 데이터센터", r"데이터센터|AIDC|네오클라우드|Neocloud|AI 서버|액침|장부 ?(?:외|밖)", r"AIDC|AI 클라우드"),
    ("⚡ 전력기기·에너지", r"전력|변압기|PJM|그리드|송전|원전|원자력|SMR|가스터빈|연료전지|블룸|\bSST\b|800V|태양광|풍력|발전(?:소|기|사|용|설비)", r"전력|원자력|원전|풍력"),
    ("💾 메모리·반도체", r"메모리|반도체(?! ?변압기)|HBM|D램|낸드|NAND|DRAM|CXMT|파운드리|NVIDIA|엔비디아|TSMC|AI 칩|GPU|XPU|ASIC|하이닉스|마이크론|Micron|스토리지", r"^반도체$"),
    ("🚗 자동차·자율주행", r"자율주행|로보택시|Cybercab|사이버캡|테슬라|Tesla|전기차|완성차|자동차|FSD|웨이모|BYD", r"^자동차"),
    ("🦾 로봇", r"로봇|휴머노이드|Unitree|유니트리|옵티머스|액추에이터|감속기", r"^자동차"),
    ("🔋 2차전지·ESS", r"2차전지|이차전지|배터리|리튬|\bB?ESS\b|CATL|양극재|음극재|전고체", r"2차전지|ESS"),
    ("🤖 AI 모델·소프트웨어", r"OpenAI|오픈AI|Anthropic|앤트로픽|ChatGPT|Claude|GPT|올트먼|LLM|AI ?(?:모델|에이전트|Agent|기업|버블)|토큰 ?사용|젠슨|Oracle|오라클|소프트웨어|사이버 ?(?:보안|공격)|클라우드", r"소프트웨어|인터넷|AI 모델"),
    ("🛡 방산·우주", r"방산|방위|우주|위성|스타십|SpaceX|스페이스X|미사일|전투기|드론", r"방산"),
    ("🚢 조선·해운", r"조선(?!일보)|LNG선|선박|유조선|해운|선가", r"조선"),
    ("💄 화장품", r"화장품|뷰티|스킨케어", r"화장품"),
    ("🍜 음식료·소비", r"음식료|라면|식품|외식|뷔페|유통(?:주|업|사|채널)|백화점|면세|돼지고기|곡물|식량", r"음식료|유통|의류"),
    ("💉 바이오·의료", r"제약|바이오|FDA|임상|백신|비만치료제|GLP-1|의료기기|헬스케어", r"바이오|의료기기"),
    ("🪨 원자재·희토류", r"희토류|구리|철강|알루미늄|갈륨|텅스텐|우라늄|금값|원자재|국제유가|(?<![가-힣])유가|원유|아연|니켈|제련|광산", r"정유|2차전지"),
    ("🏦 코인·결제", r"스테이블코인|암호화폐|가상화폐|비트코인|토큰화|결제", r"스테이블코인|결제"),
    ("✈️ 항공·여행", r"항공사|항공권|여행|입국|관광|항공·", r"^항공$"),
    ("📱 통신", r"통신주|통신사|스타링크|주파수", r"^통신$"),
]
PRI = {"보유": 0, "관심": 1, "공동": 2}


def labels(title, body="", k=2):
    """제목에 나온 순서대로 업종 k개, 제목에 없으면 본문에서 맨 먼저 나온 하나."""
    def f(t):
        at = [(m.start(), n) for n, rx, _ in SECT for m in [re.search(rx, t, re.I)] if m]
        return [n for _, n in sorted(at)]
    return f(title)[:k] or f(body)[:1]


def names(labs, S):
    """업종들의 내 종목 [(묶음, 이름, 코드)] — 보유 먼저. S = stocks.yaml."""
    out = {}
    for g, key in (("보유", "holdings"), ("관심", "watchlist"), ("공동", "joint")):
        for h in S.get(key) or []:
            if any(re.search(rx, h.get("industry") or "") for n, _, rx in SECT if n in labs):
                out.setdefault(h["name"], (g, h["name"], str(h["code"])))
    return list(out.values())


def rank(codes, labs, S):
    """0 보유 종목 · 1 보유 업종 · 2 관심 종목 · 3 관심 업종 · 4 공동 종목 · 5 공동 업종 · 6 그 외."""
    of = {}
    for g, key in (("보유", "holdings"), ("관심", "watchlist"), ("공동", "joint")):
        for h in S.get(key) or []:
            of.setdefault(str(h["code"]), g)
    a = [PRI[of[c]] * 2 for c in codes if c in of] + [PRI[g] * 2 + 1 for g, _, _ in names(labs, S)]
    return min(a, default=6)


if __name__ == "__main__":
    assert labels("로봇 14억 대 시대의 승부처…두뇌보다 관절과 자석") == ["🦾 로봇"]
    assert labels("리튬 공급과잉 공포는 과했다…열쇠는 3월 배터리 생산") == ["🔋 2차전지·ESS"]
    assert labels("이턴, 반도체 변압기 판매 개시…800V DC 시계는 2028년으로") == ["⚡ 전력기기·에너지"]
    assert labels("채권 만기", "개인투자자의 주식 보유가 집중 · 기술 발전") == []
    assert labels("중국, 희토류 수출 전면 금지 검토") == ["🪨 원자재·희토류"] and labels("조선일보 기사") == [] and labels("오늘 시장", "중지이노라이트 컨콜") == ["💡 광통신"]
    S = {"holdings": [{"name": "현대차", "code": "005380", "industry": "자동차"}], "watchlist": [{"name": "LS ELECTRIC", "code": "010120", "industry": "전력기기"}]}
    assert rank([], ["🦾 로봇"], S) == 1 and rank(["010120"], [], S) == 2 and rank([], ["⚡ 전력기기·에너지"], S) == 3 and rank([], ["💉 바이오·의료"], S) == 6
    print("ok")