from datetime import datetime, timezone

from flask_login import UserMixin
from flask_sqlalchemy import SQLAlchemy

db = SQLAlchemy()


def now():
    return datetime.now(timezone.utc)


class User(db.Model, UserMixin):
    """팝업스토어 관리자 계정. 뷰어(방문자)는 로그인이 필요 없고, 데이터를
    만들고 바꾸는 관리자 액션(업로드, 핀 추가/삭제, 시뮬레이션 실행 등)만
    로그인으로 막는다."""

    id = db.Column(db.Integer, primary_key=True)
    store_name = db.Column(db.String(100), nullable=False)
    username = db.Column(db.String(80), unique=True, nullable=False)
    password_hash = db.Column(db.String(255), nullable=False)
    created_at = db.Column(db.DateTime, default=now)
    # 관리자(팝업스토어 운영 — 업로드/상품 관리) vs 일반 유저(발견/열람). 로그인
    # 후 홈 화면과 접근 권한이 갈린다. 기존 계정은 마이그레이션에서 admin으로.
    role = db.Column(db.String(20), default="viewer", nullable=False)

    @property
    def is_admin(self):
        return self.role == "admin"


class ScanSession(db.Model):
    """휴대폰 영상 -> 3D 점군 재구성 기록. 아직 Venue/Layout/Booth로 자동
    변환하지는 않는다 (점군에서 벽/바닥/부스 경계를 뽑아내는 건 별도 작업) —
    지금은 "실제로 찍어서 3D로 보는 것"까지만."""

    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(200), nullable=False)
    # 이 스캔이 어느 매장(Venue)의 실제 공간인지 — 있으면 플랫폼 홈/혼잡도
    # 히트맵이 "같은 매장"의 배치 시뮬레이션과 스캔을 하나로 묶어 보여줄 수
    # 있다. 선택 사항: 스캔만 올리고 배치 시뮬레이션은 아직 안 돌렸을 수도 있다.
    venue_id = db.Column(db.Integer, db.ForeignKey("venue.id"), nullable=True)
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
    # 실제 스캔 색상 텍스처(Scaniverse OBJ+MTL+사진 등) — 있으면 회색 단색 대신
    # 입힌다. mesh_uvs_json은 mesh_vertices_json과 1:1 대응하는 정점별 [u,v].
    texture_filename = db.Column(db.String(300), nullable=True)
    mesh_uvs_json = db.Column(db.Text, nullable=True)
    # 연결된 매장의 혼잡도 히트맵을 스캔 바닥 위에 얹을 때 쓰는 위치 보정값
    # ({"offset_x","offset_z","scale","rotation_y"}) — 배치 시뮬레이션 좌표계와
    # 스캔 좌표계는 단위/원점이 다르므로 자동 정렬이 불가능해 관리자가 눈대중으로
    # 맞춘 값을 저장한다. 없으면(None) 기본값(중앙 정렬, 배율 1)을 쓴다.
    heatmap_calib_json = db.Column(db.Text, nullable=True)
    created_at = db.Column(db.DateTime, default=now)
    finished_at = db.Column(db.DateTime, nullable=True)


class ScanAnnotation(db.Model):
    """3D 스캔 위의 핀 — 관리자가 "이 자리에 이 매대/상품이 있다"처럼
    위치에 정보를 붙이는 용도. 좌표는 스캔의 점군/메시와 같은 좌표계
    (스캔 당시 COLMAP/RoomPlan/스캔 앱이 쓴 단위 그대로, 미터 근사)."""

    id = db.Column(db.Integer, primary_key=True)
    scan_id = db.Column(db.Integer, db.ForeignKey("scan_session.id"), nullable=False)
    x = db.Column(db.Float, nullable=False)
    y = db.Column(db.Float, nullable=False)
    z = db.Column(db.Float, nullable=False)
    title = db.Column(db.String(100), nullable=False)
    description = db.Column(db.Text, nullable=True)
    # 매대/상품 사진 — 있으면 핀이 원형 사진 뱃지로 보인다. 없으면 이니셜만
    # 보여주는 단색 원으로 대체(텍스트 라벨보다는 "핀"에 가깝게).
    image_filename = db.Column(db.String(300), nullable=True)
    created_at = db.Column(db.DateTime, default=now)

    scan = db.relationship("ScanSession", backref=db.backref("annotations", cascade="all, delete-orphan"))


class Venue(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(200), nullable=False)
    width = db.Column(db.Float, nullable=False)
    height = db.Column(db.Float, nullable=False)
    created_at = db.Column(db.DateTime, default=now)
    # 서울 위치 지도(일반 유저 '발견' 화면)용 좌표/주소 — 없으면 지도에 안 찍힌다.
    lat = db.Column(db.Float, nullable=True)
    lng = db.Column(db.Float, nullable=True)
    address = db.Column(db.String(300), nullable=True)

    layouts = db.relationship("Layout", backref="venue", lazy=True)
    scans = db.relationship("ScanSession", backref="venue", lazy=True)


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
    created_at = db.Column(db.DateTime, default=now)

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


# ── 게임화 미션 + 행동 분석 ──────────────────────────────────────────────
# 핵심 제품: 3D 팝업 맵 위 미션을 깔면, 방문자가 게임을 즐기는 과정 자체가
# '동의된 행동 로그'가 되어 "누가 / 어떤 동선으로 / 어떤 상품에 관심"을 남긴다.
# 운영자(마케팅사)는 그 데이터를 분석 대시보드로 본다.
class Mission(db.Model):
    """3D 맵의 특정 위치(존)에 배치되는 게임 미션. mtype: arrival(도착 인증)·
    quiz(퀴즈)·experience(상품 체험)·character(숨은 캐릭터)."""
    id = db.Column(db.Integer, primary_key=True)
    venue_id = db.Column(db.Integer, db.ForeignKey("venue.id"), nullable=False)
    scan_id = db.Column(db.Integer, db.ForeignKey("scan_session.id"), nullable=True)
    mtype = db.Column(db.String(20), nullable=False, default="arrival")
    title = db.Column(db.String(200), nullable=False)
    description = db.Column(db.Text, nullable=True)
    zone = db.Column(db.String(100), nullable=True)      # 분석 그룹핑용 존 이름
    product = db.Column(db.String(200), nullable=True)   # 관심 상품 분석용
    reward = db.Column(db.String(200), nullable=True)
    x = db.Column(db.Float, nullable=True)
    y = db.Column(db.Float, nullable=True)
    z = db.Column(db.Float, nullable=True)
    created_at = db.Column(db.DateTime, default=now)

    venue = db.relationship("Venue", backref=db.backref("missions", cascade="all, delete-orphan"))


class MissionPlay(db.Model):
    """방문자 한 명의 게임 세션 — 입장 때 받은 세그먼트(연령/성별/동행)."""
    id = db.Column(db.Integer, primary_key=True)
    venue_id = db.Column(db.Integer, db.ForeignKey("venue.id"), nullable=False)
    age_band = db.Column(db.String(10), nullable=True)   # "10s"/"20s"/"30s"/"40s+"
    gender = db.Column(db.String(10), nullable=True)     # "F"/"M"/"NA"
    companion = db.Column(db.String(10), nullable=True)  # "solo"/"couple"/"group"
    started_at = db.Column(db.DateTime, default=now)
    finished_at = db.Column(db.DateTime, nullable=True)

    venue = db.relationship("Venue")


class MissionCompletion(db.Model):
    """한 플레이가 완료한 미션 — seq로 방문 순서(동선)까지 남긴다."""
    id = db.Column(db.Integer, primary_key=True)
    play_id = db.Column(db.Integer, db.ForeignKey("mission_play.id"), nullable=False)
    mission_id = db.Column(db.Integer, db.ForeignKey("mission.id"), nullable=False)
    seq = db.Column(db.Integer, nullable=False, default=0)
    completed_at = db.Column(db.DateTime, default=now)

    play = db.relationship("MissionPlay", backref=db.backref("completions", cascade="all, delete-orphan"))
    mission = db.relationship("Mission")
