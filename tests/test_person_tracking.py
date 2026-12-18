import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "prototypes"))
import person_tracking_demo as ptd  # noqa: E402


def box(conf=0.5):
    return (10.0, 10.0, 30.0, 70.0, conf)


# Regression: 직원 색을 골라도 앱(초당 10장)에서는 직원을 0명으로 셌다.
# 붐비는 매장에서 트래커가 한 ID에 여러 사람을 이어 붙이는데, 직원 판정은 동선 전체의
# 상의 색 중앙값으로 했다. 파랑 직원이 2.4초 또렷하게 보여도 앞뒤 손님 때문에 중앙값이 0이 됐다.
# Found by /qa on 2026-12-09
# Report: .gstack/qa-reports/qa-report-127-0-0-1-2026-12-09.md
def test_staff_stretch_inside_a_mixed_track_is_split_out():
    track = {f: box() for f in range(60)}
    color = {f: 0.0 for f in range(60)}
    color.update({f: 0.7 for f in range(20, 45)})
    color[30] = 0.1   # 한 장쯤 가려져도 이어진 것으로 본다

    staff, rest = ptd.split_by_color(track, color, min_len=15)

    assert [sorted(p) for p in staff] == [list(range(20, 45))]
    assert [sorted(p) for p in rest] == [list(range(0, 20)), list(range(45, 60))]


def test_brief_color_flash_is_not_staff():
    track = {f: box() for f in range(60)}
    color = {f: (0.8 if 20 <= f < 30 else 0.0) for f in range(60)}

    staff, rest = ptd.split_by_color(track, color, min_len=15)

    assert staff == []
    assert [sorted(p) for p in rest] == [list(range(60))]


def test_long_break_ends_the_stretch_and_short_leftovers_are_dropped():
    track = {f: box() for f in range(50)}
    color = {f: 0.0 for f in range(50)}
    color.update({f: 0.6 for f in range(5, 22)})   # 17장
    color.update({f: 0.6 for f in range(30, 40)})  # 10장 — 짧아서 직원 아님
    track[3] = box(conf=-1)                         # 잇기로 채운 박스는 색을 안 잰다

    staff, rest = ptd.split_by_color(track, color, min_len=15)

    assert [sorted(p) for p in staff] == [list(range(5, 22))]
    # 앞 0~4는 5장뿐이라 버리고, 뒤 22~49는 남는다
    assert [sorted(p) for p in rest] == [list(range(22, 50))]
