import sys, yaml
bad = 0
for f in sys.argv[1:]:
    try:
        yaml.safe_load(open(f, encoding='utf-8')); print(f, 'OK')
    except Exception as e:
        print(f, 'ERR', e); bad = 1
sys.exit(bad)  # catalyst_week.ps1 이 0 이 아니면 그 묶음을 되돌림
