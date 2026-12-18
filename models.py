from datetime import datetime, timezone

from flask_sqlalchemy import SQLAlchemy

db = SQLAlchemy()


def now():
    return datetime.now(timezone.utc)


class ScanSession(db.Model):
    """휴대폰 영상 -> 3D 점군 재구성 기록. 아직 Venue/Layout/Booth로 자동
    변환하지는 않는다 (점군에서 벽/바닥/부스 경계를 뽑아내는 건 별도 작업) —
    지금은 "실제로 찍어서 3D로 보는 것"까지만."""

    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(200), nullable=False)
    video_filename = db.Column(db.String(300), nullable=False)
    status = db.Column(db.String(20), default="pending")  # pending/running/done/failed
    error = db.Column(db.Text, nullable=True)
    point_count = db.Column(db.Integer, nullable=True)
    camera_count = db.Column(db.Integer, nullable=True)
    pointcloud_json = db.Column(db.Text, nullable=True)
    # 메싱(점 -> 면)은 선택 단계 — open3d venv가 없는 환경에서는 비어있다.
    mesh_vertices_json = db.Column(db.Text, nullable=True)
    mesh_faces_json = db.Column(db.Text, nullable=True)
    mesh_method = db.Column(db.String(30), nullable=True)  # "ball_pivoting" | "poisson"
    created_at = db.Column(db.DateTime, default=now)
    finished_at = db.Column(db.DateTime, nullable=True)


class TrackSession(db.Model):
    """매장 영상 -> 사람 추적·동선 기록. 결과 파일(영상·동선 지도·좌표)은
    instance/track_out/<id>/에 두고, 여기에는 진행 상태와 요약만 남긴다."""

    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(200), nullable=False)
    video_filename = db.Column(db.String(300), nullable=False)
    staff_color = db.Column(db.String(20), nullable=True)   # 이 색 상의를 직원으로 본다 (없으면 구분 안 함)
    status = db.Column(db.String(20), default="pending")  # pending/running/done/failed
    stage = db.Column(db.String(20), nullable=True)       # detect/clean/look/render — 스크립트가 알려주는 단계
    progress = db.Column(db.Float, default=0.0)           # 그 단계 안에서 0~1
    error = db.Column(db.Text, nullable=True)
    summary_json = db.Column(db.Text, nullable=True)
    # 영상과 도면의 맞춤점 {slot, image_points, floor_points} — 동선을 도면 좌표로 옮길 때 쓴다
    calibration_json = db.Column(db.Text, nullable=True)
    created_at = db.Column(db.DateTime, default=now)
    finished_at = db.Column(db.DateTime, nullable=True)


class Venue(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(200), nullable=False)
    width = db.Column(db.Float, nullable=False)
    height = db.Column(db.Float, nullable=False)
    created_at = db.Column(db.DateTime, default=now)

    layouts = db.relationship("Layout", backref="venue", lazy=True)


class Layout(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    venue_id = db.Column(db.Integer, db.ForeignKey("venue.id"), nullable=False)
    name = db.Column(db.String(200), nullable=False)
    version = db.Column(db.Integer, default=1)
    entrance_x = db.Column(db.Float, nullable=False)
    entrance_y = db.Column(db.Float, nullable=False)
    exit_x = db.Column(db.Float, nullable=False)
    exit_y = db.Column(db.Float, nullable=False)
    # 실제 평면도 이미지(선택) — 업로드하면 3D 바닥에 깔아서 "진짜 이 장소"처럼
    # 보이게 한다. 없으면 추상적인 단색 바닥 + 히트맵만 쓴다.
    floor_image_filename = db.Column(db.String(300), nullable=True)
    # SpacePilot 디자인(웹 편집기)에서 만든 배치안이면 슬롯("A"/"B")과 편집기
    # 원본(회전·요소 종류 포함 JSON)을 같이 저장한다. Booth 행은 시뮬레이션용
    # 축 정렬 근사치라 편집기로 다시 불러올 때는 design_json을 쓴다.
    slot = db.Column(db.String(10), nullable=True, index=True)
    design_json = db.Column(db.Text, nullable=True)
    created_at = db.Column(db.DateTime, default=now)
    updated_at = db.Column(db.DateTime, default=now, onupdate=now)

    booths = db.relationship("Booth", backref="layout", lazy=True, cascade="all, delete-orphan")
    simruns = db.relationship("SimRun", backref="layout", lazy=True, cascade="all, delete-orphan")


class Booth(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    layout_id = db.Column(db.Integer, db.ForeignKey("layout.id"), nullable=False)
    name = db.Column(db.String(200), nullable=False)
    x = db.Column(db.Float, nullable=False)
    y = db.Column(db.Float, nullable=False)
    w = db.Column(db.Float, nullable=False)
    h = db.Column(db.Float, nullable=False)
    # 관람형 / 체험형 / 판매형 (dev spec FR-04)
    stay_type = db.Column(db.String(20), default="관람형")


class SimRun(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    layout_id = db.Column(db.Integer, db.ForeignKey("layout.id"), nullable=False)
    visitor_count = db.Column(db.Integer, nullable=False)
    repeats = db.Column(db.Integer, default=1)
    status = db.Column(db.String(20), default="pending")  # pending/running/done/failed
    error = db.Column(db.Text, nullable=True)
    created_at = db.Column(db.DateTime, default=now)
    started_at = db.Column(db.DateTime, nullable=True)
    finished_at = db.Column(db.DateTime, nullable=True)

    result = db.relationship("SimResult", backref="simrun", uselist=False, cascade="all, delete-orphan")


class SimResult(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    simrun_id = db.Column(db.Integer, db.ForeignKey("sim_run.id"), nullable=False)
    # {"booth_id": {"name":..., "avg_dwell_s":..., "visit_ratio":...}}
    booth_stats_json = db.Column(db.Text, nullable=False)
    # [{"booth_id":..., "name":..., "congestion_score":...}] sorted desc
    bottleneck_ranking_json = db.Column(db.Text, nullable=False)
    overall_congestion_score = db.Column(db.Float, nullable=False)
    # [{"x":.., "y":.., "density":..}, ...] — 캔버스 히트맵 렌더링용 원본 셀
    heatmap_cells_json = db.Column(db.Text, nullable=False, default="[]")
    cell_size = db.Column(db.Float, nullable=False, default=1.0)
    # 사람별 궤적 {"every_s", "agents": [[[t, x, y], ...], ...]} — 실측 동선과 견주는 데 쓴다
    tracks_json = db.Column(db.Text, nullable=True)


# FieldLog / Accuracy / SegmentWeight: schema only for PoC round 1 (D1) —
# ingestion stays manual (spreadsheet/notebook) until a PoC round produces
# real field data worth wiring into the app.
class FieldLog(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    venue_id = db.Column(db.Integer, db.ForeignKey("venue.id"), nullable=False)
    measured_at = db.Column(db.DateTime, nullable=False)
    zone = db.Column(db.String(200), nullable=False)
    headcount = db.Column(db.Integer, nullable=False)


class Accuracy(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    simrun_id = db.Column(db.Integer, db.ForeignKey("sim_run.id"), nullable=False)
    fieldlog_id = db.Column(db.Integer, db.ForeignKey("field_log.id"), nullable=False)
    metric = db.Column(db.String(50), nullable=False)
    predicted = db.Column(db.Float, nullable=False)
    actual = db.Column(db.Float, nullable=False)
    error_pct = db.Column(db.Float, nullable=False)


class SegmentWeight(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    segment = db.Column(db.String(100), nullable=False)
    booth_stay_type = db.Column(db.String(20), nullable=False)
    stay_multiplier = db.Column(db.Float, default=1.0)
    evidence_log_count = db.Column(db.Integer, default=0)
