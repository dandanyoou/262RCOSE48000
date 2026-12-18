import sys
import textwrap

import pytest

import track_runner


# Regression: ISSUE-008 — 추적이 실패하면 서버의 절대 경로가 그대로 사용자 화면에 나갔다
# Found by /qa on 2026-12-09
# Report: .gstack/qa-reports/qa-report-127-0-0-1-2026-12-09.md
def test_failure_message_hides_server_paths(tmp_path, monkeypatch):
    script = tmp_path / "fake_tracker.py"
    script.write_text(textwrap.dedent("""
        import sys
        raise SystemExit(f"영상을 열 수 없습니다: {sys.argv[1]}")
    """))
    monkeypatch.setattr(track_runner, "SCRIPT", script)
    monkeypatch.setenv("RODO_TRACK_PYTHON", sys.executable)
    video = tmp_path / "secret" / "instance" / "scan_videos" / "abc123.mp4"

    with pytest.raises(RuntimeError) as err:
        track_runner.run_tracking(video, tmp_path / "out")

    msg = str(err.value)
    assert "영상을 열 수 없" in msg
    assert str(tmp_path) not in msg and "/" not in msg
