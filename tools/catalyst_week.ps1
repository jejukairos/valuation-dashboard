# ⭐ 일정 점검 — 이 컴퓨터의 Windows 예약 작업이 매일 저녁 실행 (무료: Claude 구독) · 일요일 = 매주 점검 전체, 다른 날 = '매일 점검' (catalyst_task.md 맨 위)
# 사용자 12/9: "보유·관심·공동 모두 뉴스를 매일 한 번씩 서칭 — 거의 24시간 감시 · 중요한 뉴스를 뽑아 거기서 일정을 나한테 보내줘 (뉴스 자체는 올리지 말고)"
# 사용자 12/3: "일정은 구글 캘린더 + 텔레그램 '일정 현모' + 주 1회 보유·관심 종목까지만 뉴스 검색 + 리포트 내용, 1년 뒤까지 모아서"
# 0번 묶음 = 구글 캘린더(claude 연결 도구) + 텔레그램 '일정 현모' 최근 글 · 그다음 보유·관심 종목(stocks.yaml, 한국·미국)을 10개씩 나눠 claude 로 tools/catalyst_task.md 를 돌림
# → config/timeline.yaml 만 고침 → YAML 확인 → 그 파일만 git push (사이트 반영은 다음 데이터 갱신의 timeline.json)
# 사용자 11/26 "매주 점검 이렇게, 보유·관심 전부, 수급·목표가 빼고, 확정·예상 구분" · 비밀 정보는 건드리지 않음 · 로그: transcripts\catalyst_week.log
$ErrorActionPreference = "Continue"
$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo
$td = Join-Path $repo "transcripts"
New-Item -ItemType Directory -Force $td | Out-Null
$log = Join-Path $td "catalyst_week.log"
function Log($m) { Add-Content -Path $log -Value "$(Get-Date -Format 'yyyy-MM-dd HH:mm') $m" -Encoding UTF8 }
$py = Join-Path $repo ".venv\Scripts\python.exe"
$claude = Join-Path $env:USERPROFILE ".local\bin\claude.exe"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $OutputEncoding = New-Object System.Text.UTF8Encoding $false  # 파이썬에 넘길 때 BOM 없이
$tl = "config/timeline.yaml"; $kc = "config/keychart.yaml"  # keychart = 0번 묶음의 🔐 양자보안 표만 (사용자 12/6)
$today = Get-Date -Format "yyyy-MM-dd"
$wk = (Get-Date).DayOfWeek -eq [DayOfWeek]::Sunday
$daily = if ($wk) { "" } else { " 오늘은 일요일이 아니라 '매일 점검'이야 (catalyst_task.md 맨 위 '매일 점검' 칸대로 가볍게)." }

Log "시작"
git pull --rebase --autostash -q
# 종목 묶음: 보유 → 관심 → 공동 순 (사용자 12/5 "보유·관심·공동 앞으로 일정은 늘 신문 기사로 검증, 최소 1주일 단위" — 12/3 에 뺐던 공동 다시 넣음), 같은 종목은 한 번 (우선주 005935 는 보통주와 같아서 뺌), 10개씩 한 줄
$batches = @'
import yaml
d = yaml.safe_load(open("config/stocks.yaml", encoding="utf-8"))
seen, out = set(), []
for g in ("holdings", "watchlist", "joint"):
    for s in d.get(g) or []:
        c = str(s["code"])
        if c not in seen and c != "005935":
            seen.add(c); out.append(f"{c}({s['name']})")
for i in range(0, len(out), 20):  # 12/18 사용량 줄이기: 10개 → 20개씩 (claude 호출 12번 → 7번)
    print(" ".join(out[i:i + 20]))
'@ | & $py -X utf8 -
$sum = @()
$n = -1
$tools = "Read,Edit,Write,Grep,Glob,WebSearch,WebFetch"
# 0번 묶음: 텔레그램 '일정 현모' 최근 9일 글을 파이썬이 먼저 받아 둠 (transcripts/sched_tg.txt · 비밀 정보는 그 파이썬 파일만 그 자리에서 읽음) → claude 가 구글 캘린더와 같이 읽음
& $py -X utf8 tools\tg_api_reports.py --sched 9 2>&1 | Out-File -Append -FilePath $log -Encoding utf8
# 12/18 사용자: 하루 2번 — 아침(07:00) = 0번 묶음만 가볍게 (캘린더·일정 현모), 저녁(17:13) = 전체 · 저녁 8시 전에 사이트 최신화 (timeline.yaml 올리면 tg.yml 이 바로 timeline.json)
$am = (Get-Date).Hour -lt 12
if ($am) { $batches = @() }
foreach ($b in @("캘린더·일정 현모") + $batches) {
    if (-not $b.Trim()) { continue }
    $n++
    Copy-Item $tl "$tl.bak" -Force; Copy-Item $kc "$kc.bak" -Force
    Remove-Item (Join-Path $td "catalyst_week_last.txt") -ErrorAction SilentlyContinue
    $prompt = "tools/catalyst_task.md 를 읽고 그대로 해줘 (맨 아래 '0번 묶음' 부분은 하지 마). 오늘: $today.$daily 이번 종목: $b. 뉴스 기사와 함께 회사 뉴스룸·홈페이지 IR 일정 페이지도 확인해 (사용자 12/18). 파일 수정만 하고 git 은 하지 마. 모든 답변은 쉬운 한국어로."
    $allow = $tools
    if ($n -eq 0) {
        $prompt = "tools/catalyst_task.md 를 읽고 '0번 묶음' 부분대로 해줘 (종목별 뉴스 검색은 하지 마). 오늘: $today.$daily 파일 수정만 하고 git 은 하지 마. 모든 답변은 쉬운 한국어로."
        $allow = "$tools,mcp__claude_ai_Google_Calendar__list_events"
    }
    Log "묶음 $n : $b"
    & $claude -p $prompt --model claude-opus-5-5 --permission-mode acceptEdits --allowedTools $allow 2>&1 | Out-File -Append -FilePath $log -Encoding utf8
    & $py -X utf8 tools\yaml_ok.py $tl $kc 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) { Log "묶음 $n YAML 깨짐 - 이 묶음은 되돌림"; Copy-Item "$tl.bak" $tl -Force; Copy-Item "$kc.bak" $kc -Force; continue }
    $f = Join-Path $td "catalyst_week_last.txt"
    if (Test-Path $f) { $sum += Get-Content $f -Encoding UTF8 }
}
Remove-Item "$tl.bak", "$kc.bak" -ErrorAction SilentlyContinue
git diff --quiet -- $tl $kc
if ($LASTEXITCODE -eq 0) { Log "바뀐 일정 없음 - 끝"; exit 0 }
# 커밋 첫 줄 = 🔔 새 소식 탭 문장
$new = ($sum | ForEach-Object { if ($_ -match "새 (\d+)") { [int]$Matches[1] } else { 0 } } | Measure-Object -Sum).Sum
$late = ($sum | ForEach-Object { if ($_ -match "늦어짐 (\d+)") { [int]$Matches[1] } else { 0 } } | Measure-Object -Sum).Sum
$kind = if ($wk) { "매주 일정 점검" } else { "매일 일정 점검" }
$msg = "⭐ $kind ($(Get-Date -Format 'M/d')) — 구글 캘린더·일정 현모 + 보유·관심·공동 종목 뉴스에서 찾은 앞으로 1년 일정$(if ($wk) { ' (검증·정정 포함)' }): 새 재료 ${new}개 · 늦어짐 ${late}개`n`n" + (($sum | Select-Object -First 15 | ForEach-Object { "- $_" }) -join "`n") + "`n`nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
git commit -q -m $msg -- $tl $kc
for ($i = 0; $i -lt 3; $i++) {
    git push -q 2>&1 | Out-Null
    if ($LASTEXITCODE -eq 0) { Log "올림: 새 $new · 늦어짐 $late"; exit 0 }
    git pull --rebase --autostash -q
}
Log "push 실패 (3번) - 다음에 다시"
