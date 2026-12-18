import json
import os
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path

import sqlalchemy as sa
from flask import Flask, abort, jsonify, redirect, render_template, request, send_from_directory, url_for
from werkzeug.exceptions import RequestEntityTooLarge
from werkzeug.utils import secure_filename

import floor_insight
import track_runner
from models import Booth, Layout, ScanSession, SimResult, SimRun, TrackSession, Venue, db
from scan_reconstruct import generate_mesh, reconstruct
from simulation import run_simulation
from tiled_import import LayoutImportError, parse_layout_json

ALLOWED_IMAGE_EXT = {"png", "jpg", "jpeg", "webp"}
ALLOWED_VIDEO_EXT = {"mp4", "mov", "webm", "m4v"}


def now():
    return datetime.now(timezone.utc)


def create_app(database_uri=None, instance_path=None):
    """앱 팩토리. 라우트를 전부 안에 두는 이유는 단 하나 — 테스트에서 완전히
    독립된 앱 인스턴스(= 독립된 SQLAlchemy 엔진)를 만들기 위해서다.

    이전엔 모듈 레벨 app = Flask(__name__) 하나만 쓰고 테스트에서
    app.config["SQLALCHEMY_DATABASE_URI"]를 :memory:로 바꿔치기했는데,
    Flask-SQLAlchemy가 엔진을 앱당 한 번만 만들고 캐싱하기 때문에 설정을
    나중에 바꿔도 이미 만들어진 "진짜 파일 DB" 엔진을 계속 썼다. 그 상태로
    테스트의 db.drop_all()이 실행되면서 로컬 개발 DB(instance/rodo.db)의
    테이블이 통째로 날아갔다 — 실제로 이 세션에서 한 번 일어난 사고다.
    팩토리 패턴은 호출할 때마다 완전히 새 엔진을 만들어서 이 문제 자체가
    생길 수 없게 한다.

    instance_path도 같은 이유로 받는다 — 업로드 영상과 추적 결과가 instance/
    아래에 쌓이는데, 테스트가 실제 폴더를 쓰면 id가 겹치는 진짜 결과를 덮어쓰고
    지운다(이것도 실제로 한 번 일어났다). 테스트는 임시 폴더를 넘긴다.
    """
    app = Flask(__name__, instance_path=instance_path)
    upload_dir = os.path.join(app.static_folder, "uploads")
    os.makedirs(upload_dir, exist_ok=True)
    scan_video_dir = os.path.join(app.instance_path, "scan_videos")
    os.makedirs(scan_video_dir, exist_ok=True)
    track_out_dir = os.path.join(app.instance_path, "track_out")
    os.makedirs(track_out_dir, exist_ok=True)

    # DATABASE_URL: 대부분의 PaaS(Railway/Render/Fly)가 Postgres를 붙이면 이
    # env var로 접속 문자열을 주입한다. 없으면 로컬 SQLite로 떨어진다.
    db_url = database_uri or os.environ.get("DATABASE_URL", "sqlite:///rodo.db")
    if db_url.startswith("postgres://"):
        db_url = db_url.replace("postgres://", "postgresql://", 1)
    app.config["SQLALCHEMY_DATABASE_URI"] = db_url
    app.config["SQLALCHEMY_TRACK_MODIFICATIONS"] = False
    # 공개 서버에서 누구나 영상을 올릴 수 있으니 크기를 막는다. 화면(scan.js)은 500MB까지 받는다 — 폼 여유분을 더한다.
    max_mb = int(os.environ.get("RODO_MAX_UPLOAD_MB", "520"))
    app.config["MAX_CONTENT_LENGTH"] = max_mb * 1024 * 1024
    db.init_app(app)

    @app.errorhandler(RequestEntityTooLarge)
    def too_large(_e):
        return jsonify({"error": f"파일이 너무 커요. {max_mb - 20}MB 이하로 올려 주세요."}), 413

    with app.app_context():
        db.create_all()
        _add_missing_columns()

    @app.route("/")
    def home():
        """SpacePilot 디자인이 메인 화면. 예전 서버 렌더링 화면은 /venues 아래에 남겨 둔다."""
        return redirect(url_for("static", filename="spacepilot/index.html"))

    # 시연 모드가 슬롯에 넣는 예시 배치안. 파일 이름을 그대로 받지 않고 정해 둔 것만 내준다.
    demo_layouts = {"video-a": "mall_video_store.design.json", "video-b": "mall_video_store_B.design.json"}

    @app.route("/api/demo/layouts/<key>")
    def api_demo_layout(key):
        name = demo_layouts.get(key)
        if name is None:
            return jsonify({"error": "없는 예시 배치안입니다."}), 404
        return send_from_directory(Path(__file__).parent / "sample_layouts", name, mimetype="application/json")

    @app.route("/venues")
    def index():
        venues = Venue.query.order_by(Venue.created_at.desc()).all()
        return render_template("index.html", venues=venues)

    @app.route("/layouts/upload", methods=["GET", "POST"])
    def upload_layout():
        if request.method == "GET":
            return render_template("upload.html", error=None)

        venue_name = request.form.get("venue_name", "").strip()
        layout_name = request.form.get("layout_name", "").strip()
        file = request.files.get("layout_file")
        floor_image = request.files.get("floor_image")  # 선택: 실제 평면도 이미지

        if not venue_name or not layout_name or not file:
            return render_template("upload.html", error="행사장 이름, 배치안 이름, 배치도 JSON 파일을 모두 입력하세요.")

        try:
            data = json.load(file.stream)
            (width, height), (ex, ey), (xx, xy), booths = parse_layout_json(data)
        except (LayoutImportError, ValueError, json.JSONDecodeError) as e:
            return render_template("upload.html", error=f"배치도를 읽지 못했습니다: {e}")

        floor_image_filename = None
        if floor_image and floor_image.filename:
            ext = floor_image.filename.rsplit(".", 1)[-1].lower() if "." in floor_image.filename else ""
            if ext not in ALLOWED_IMAGE_EXT:
                return render_template("upload.html", error="평면도 이미지는 png/jpg/jpeg/webp만 지원합니다.")
            floor_image_filename = f"{uuid.uuid4().hex}_{secure_filename(floor_image.filename)}"
            floor_image.save(os.path.join(upload_dir, floor_image_filename))

        venue = Venue(name=venue_name, width=width, height=height)
        db.session.add(venue)
        db.session.flush()

        layout = Layout(
            venue_id=venue.id,
            name=layout_name,
            entrance_x=ex,
            entrance_y=ey,
            exit_x=xx,
            exit_y=xy,
            floor_image_filename=floor_image_filename,
        )
        db.session.add(layout)
        db.session.flush()

        for b in booths:
            db.session.add(
                Booth(layout_id=layout.id, name=b["name"], x=b["x"], y=b["y"], w=b["w"], h=b["h"], stay_type=b["stay_type"])
            )

        db.session.commit()
        return redirect(url_for("view_layout", layout_id=layout.id))

    @app.route("/layouts/<int:layout_id>")
    def view_layout(layout_id):
        layout = Layout.query.get_or_404(layout_id)
        simruns = SimRun.query.filter_by(layout_id=layout_id).order_by(SimRun.created_at.desc()).all()
        return render_template("layout.html", layout=layout, venue=layout.venue, booths=layout.booths, simruns=simruns)

    @app.route("/layouts/<int:layout_id>/simruns", methods=["POST"])
    def create_simrun(layout_id):
        layout = Layout.query.get_or_404(layout_id)
        try:
            visitor_count = int(request.form.get("visitor_count", "500"))
        except ValueError:
            visitor_count = 500
        visitor_count = max(10, min(visitor_count, 5000))

        simrun = SimRun(layout_id=layout.id, visitor_count=visitor_count, status="pending")
        db.session.add(simrun)
        db.session.commit()

        thread = threading.Thread(target=_execute_simrun, args=(app, simrun.id), daemon=True)
        thread.start()

        return redirect(url_for("view_simrun", simrun_id=simrun.id))

    @app.route("/simruns/<int:simrun_id>")
    def view_simrun(simrun_id):
        simrun = SimRun.query.get_or_404(simrun_id)
        return render_template("simrun.html", simrun=simrun)

    @app.route("/simruns/<int:simrun_id>.json")
    def simrun_status_json(simrun_id):
        simrun = SimRun.query.get_or_404(simrun_id)
        payload = {
            "id": simrun.id,
            "status": simrun.status,
            "error": simrun.error,
            "visitor_count": simrun.visitor_count,
            "layout": _layout_geometry(simrun.layout),
        }
        if simrun.result:
            payload["booth_stats"] = json.loads(simrun.result.booth_stats_json)
            payload["bottleneck_ranking"] = json.loads(simrun.result.bottleneck_ranking_json)
            payload["overall_congestion_score"] = simrun.result.overall_congestion_score
            payload["heatmap_cells"] = json.loads(simrun.result.heatmap_cells_json)
            payload["cell_size"] = simrun.result.cell_size
        return jsonify(payload)

    @app.route("/simruns/<int:simrun_id>/tracks.json")
    def simrun_tracks_json(simrun_id):
        """사람별 궤적 — 상태 응답에 넣으면 커서 따로 준다."""
        simrun = SimRun.query.get_or_404(simrun_id)
        if not simrun.result or not simrun.result.tracks_json:
            return jsonify({"error": "이 시뮬레이션에는 사람별 궤적이 없습니다."}), 404
        return app.response_class(simrun.result.tracks_json, mimetype="application/json")

    @app.route("/compare")
    def compare():
        a_id = request.args.get("a", type=int)
        b_id = request.args.get("b", type=int)
        if not a_id or not b_id:
            layouts = Layout.query.all()
            return render_template("compare_pick.html", layouts=layouts)

        a = SimRun.query.get_or_404(a_id)
        b = SimRun.query.get_or_404(b_id)
        if a.status != "done" or b.status != "done":
            abort(400, "두 시뮬레이션이 모두 완료되어야 비교할 수 있습니다.")

        more_congested = "A" if a.result.overall_congestion_score > b.result.overall_congestion_score else "B"
        if a.result.overall_congestion_score == b.result.overall_congestion_score:
            more_congested = "동일"

        return render_template(
            "compare.html",
            a=a,
            b=b,
            a_ranking=json.loads(a.result.bottleneck_ranking_json),
            b_ranking=json.loads(b.result.bottleneck_ranking_json),
            a_geom_json=json.dumps(_layout_geometry(a.layout), ensure_ascii=False),
            b_geom_json=json.dumps(_layout_geometry(b.layout), ensure_ascii=False),
            a_heatmap_json=json.dumps(
                {"cells": json.loads(a.result.heatmap_cells_json), "cell_size": a.result.cell_size}, ensure_ascii=False
            ),
            b_heatmap_json=json.dumps(
                {"cells": json.loads(b.result.heatmap_cells_json), "cell_size": b.result.cell_size}, ensure_ascii=False
            ),
            more_congested=more_congested,
        )

    @app.route("/scan")
    def scan_capture():
        """휴대폰 브라우저로 바로 열어서 카메라로 공간을 촬영하는 페이지."""
        return render_template("scan.html")

    @app.route("/scan/upload", methods=["POST"])
    def scan_upload():
        video = request.files.get("video")
        name = request.form.get("name", "").strip() or "이름 없는 스캔"
        if not video or not video.filename:
            return jsonify({"error": "영상 파일이 없습니다."}), 400

        ext = video.filename.rsplit(".", 1)[-1].lower() if "." in video.filename else "webm"
        if ext not in ALLOWED_VIDEO_EXT:
            ext = "webm"  # MediaRecorder 기본 산출물은 확장자가 없는 경우가 많음
        video_filename = f"{uuid.uuid4().hex}.{ext}"
        video.save(os.path.join(scan_video_dir, video_filename))

        scan = ScanSession(name=name, video_filename=video_filename, status="pending")
        db.session.add(scan)
        db.session.commit()

        thread = threading.Thread(target=_execute_scan, args=(app, scan.id, scan_video_dir), daemon=True)
        thread.start()

        return jsonify({"scan_id": scan.id, "redirect": url_for("view_scan", scan_id=scan.id)})

    @app.route("/scan/<int:scan_id>")
    def view_scan(scan_id):
        scan = ScanSession.query.get_or_404(scan_id)
        return render_template("scan_view.html", scan=scan)

    @app.route("/scan/<int:scan_id>.json")
    def scan_status_json(scan_id):
        scan = ScanSession.query.get_or_404(scan_id)
        payload = {
            "id": scan.id,
            "name": scan.name,
            "status": scan.status,
            "error": scan.error,
            "point_count": scan.point_count,
            "camera_count": scan.camera_count,
        }
        if scan.status == "done" and scan.pointcloud_json:
            payload["points"] = json.loads(scan.pointcloud_json)
            payload["has_mesh"] = bool(scan.mesh_vertices_json)
            if scan.mesh_vertices_json:
                payload["mesh_vertices"] = json.loads(scan.mesh_vertices_json)
                payload["mesh_faces"] = json.loads(scan.mesh_faces_json)
                payload["mesh_method"] = scan.mesh_method
        return jsonify(payload)

    # ── SpacePilot 디자인용 JSON API ─────────────────────────────────────
    # 디자인(static/spacepilot)은 A/B 두 슬롯의 배치안을 편집한다. 슬롯마다
    # 가장 최근 Layout 한 행을 "현재 배치안"으로 쓰고, 편집할 때마다 같은 행을
    # 갱신한다(version 증가). 시뮬레이션·스캔은 기존 백엔드 로직을 그대로 쓴다.

    def _slot_layout(slot):
        return Layout.query.filter_by(slot=slot).order_by(Layout.id.desc()).first()

    def _design_payload(layout):
        return {
            "slot": layout.slot,
            "server_id": layout.id,
            "version": layout.version,
            "design": json.loads(layout.design_json) if layout.design_json else None,
            "floor_image_url": url_for("static", filename=f"uploads/{layout.floor_image_filename}")
            if layout.floor_image_filename
            else None,
            "updated_at": (layout.updated_at or layout.created_at).isoformat() if (layout.updated_at or layout.created_at) else None,
        }

    def _check_slot(slot):
        if slot not in SLOTS:
            abort(404)

    @app.route("/api/layouts")
    def api_layouts():
        out = {}
        for slot in SLOTS:
            layout = _slot_layout(slot)
            if layout and layout.design_json:
                out[slot] = _design_payload(layout)
        return jsonify({"layouts": out})

    @app.route("/api/layouts/<slot>", methods=["PUT"])
    def api_save_layout(slot):
        _check_slot(slot)
        body = request.get_json(silent=True) or {}
        design = body.get("design")
        backend = body.get("backend")
        if not isinstance(design, dict) or not isinstance(backend, dict):
            return jsonify({"error": "design과 backend 배치 데이터가 모두 필요합니다."}), 400
        try:
            (width, height), (ex, ey), (xx, xy), booths = parse_layout_json(backend)
        except (LayoutImportError, ValueError, KeyError, TypeError) as e:
            return jsonify({"error": f"배치를 읽지 못했습니다: {e}"}), 400

        venue_name = str(backend.get("venue", {}).get("name") or design.get("venueName") or "SpacePilot 프로젝트")[:200]
        layout_name = str(design.get("name") or f"{slot}안")[:200]

        layout = _slot_layout(slot)
        # 창(탭)마다 배치안을 메모리에 들고 통째로 저장한다. 오래전에 연 창이 저장하면 다른 창에서
        # 방금 옮긴 배치를 덮어써서, 화면이 마지막으로 받은 버전(base_version)이 지금과 다르면 거절한다.
        base = body.get("base_version")
        stale = lambda: (jsonify({"error": "다른 창에서 이 배치안이 먼저 바뀌었습니다.", "layout": _design_payload(layout)}), 409)
        if layout is not None:
            cur = layout.version or 1
            if base is not None and base != cur:
                return stale()
            # 버전 확인과 올리기를 한 문장으로 — 두 창이 같은 버전을 들고 동시에 저장하면 하나만 통과한다.
            claimed = db.session.execute(
                sa.update(Layout)
                .where(Layout.id == layout.id,
                       Layout.version == layout.version if layout.version is not None else Layout.version.is_(None))
                .values(version=cur + 1)
                .execution_options(synchronize_session=False)
            ).rowcount
            if not claimed:
                db.session.rollback()
                db.session.refresh(layout)
                return stale()
        if layout is None:
            venue = Venue(name=venue_name, width=width, height=height)
            db.session.add(venue)
            db.session.flush()
            layout = Layout(venue_id=venue.id, slot=slot, name=layout_name, version=1,
                            entrance_x=ex, entrance_y=ey, exit_x=xx, exit_y=xy)
            db.session.add(layout)
            db.session.flush()
        else:
            layout.venue.name, layout.venue.width, layout.venue.height = venue_name, width, height
            layout.name = layout_name
            layout.entrance_x, layout.entrance_y, layout.exit_x, layout.exit_y = ex, ey, xx, xy
            layout.version = cur + 1
            Booth.query.filter_by(layout_id=layout.id).delete()

        layout.design_json = json.dumps(design, ensure_ascii=False)
        layout.updated_at = now()
        for b in booths:
            db.session.add(Booth(layout_id=layout.id, name=b["name"], x=b["x"], y=b["y"], w=b["w"], h=b["h"], stay_type=b["stay_type"]))
        db.session.commit()
        return jsonify(_design_payload(layout))

    @app.route("/api/layouts/<slot>/floor-image", methods=["POST", "DELETE"])
    def api_floor_image(slot):
        _check_slot(slot)
        layout = _slot_layout(slot)
        if layout is None:
            return jsonify({"error": "먼저 배치안을 저장해야 도면을 올릴 수 있습니다."}), 404
        if request.method == "DELETE":
            layout.floor_image_filename = None
            db.session.commit()
            return jsonify(_design_payload(layout))
        image = request.files.get("image")
        if not image or not image.filename:
            return jsonify({"error": "도면 이미지 파일이 없습니다."}), 400
        ext = image.filename.rsplit(".", 1)[-1].lower() if "." in image.filename else ""
        if ext not in ALLOWED_IMAGE_EXT:
            return jsonify({"error": "평면도 이미지는 png/jpg/jpeg/webp만 지원합니다."}), 400
        filename = f"{uuid.uuid4().hex}_{secure_filename(image.filename) or 'floor.' + ext}"
        image.save(os.path.join(upload_dir, filename))
        layout.floor_image_filename = filename
        db.session.commit()
        return jsonify(_design_payload(layout))

    @app.route("/api/layouts/<slot>/simruns", methods=["POST"])
    def api_create_simrun(slot):
        _check_slot(slot)
        layout = _slot_layout(slot)
        if layout is None:
            return jsonify({"error": "저장된 배치안이 없습니다."}), 404
        body = request.get_json(silent=True) or {}
        try:
            visitor_count = int(body.get("visitor_count", 500))
        except (TypeError, ValueError):
            visitor_count = 500
        visitor_count = max(10, min(visitor_count, 5000))
        simrun = SimRun(layout_id=layout.id, visitor_count=visitor_count, status="pending")
        db.session.add(simrun)
        db.session.commit()
        threading.Thread(target=_execute_simrun, args=(app, simrun.id), daemon=True).start()
        return jsonify({
            "simrun_id": simrun.id,
            "layout_version": layout.version,
            "status_url": url_for("simrun_status_json", simrun_id=simrun.id),
            "page_url": url_for("view_simrun", simrun_id=simrun.id),
        }), 202

    @app.route("/api/scans")
    def api_scans():
        scans = ScanSession.query.order_by(ScanSession.created_at.desc()).limit(20).all()
        return jsonify({"scans": [
            {"id": s.id, "name": s.name, "status": s.status, "point_count": s.point_count,
             "created_at": s.created_at.isoformat() if s.created_at else None}
            for s in scans
        ]})

    # ── 동선 스캔: 매장 영상 → 사람 추적·동선 (SpacePilot "동선 스캔" 탭) ──────
    def _track_payload(t):
        files = {}
        out = os.path.join(track_out_dir, str(t.id))
        if t.status == "done" and os.path.isdir(out):   # 결과 폴더를 지웠으면 요약만 남는다
            have = set(os.listdir(out))
            files = {name: url_for("api_track_file", track_id=t.id, name=name)
                     for name in track_runner.FILES if name in have}
        return {
            "id": t.id, "name": t.name, "status": t.status, "stage": t.stage, "progress": t.progress or 0.0,
            "error": t.error, "staff_color": t.staff_color,
            "summary": json.loads(t.summary_json) if t.summary_json else None, "files": files,
            "calibration": json.loads(t.calibration_json) if t.calibration_json else None,
            "created_at": t.created_at.isoformat() if t.created_at else None,
        }

    @app.route("/api/tracks")
    def api_tracks():
        ts = TrackSession.query.order_by(TrackSession.id.desc()).limit(30).all()
        return jsonify({"tracks": [_track_payload(t) for t in ts]})

    @app.route("/api/tracks", methods=["POST"])
    def api_create_track():
        video = request.files.get("video")
        if not video or not video.filename:
            return jsonify({"error": "영상 파일이 없습니다."}), 400
        ext = video.filename.rsplit(".", 1)[-1].lower() if "." in video.filename else ""
        if ext not in ALLOWED_VIDEO_EXT:
            return jsonify({"error": "MP4, MOV, WEBM, M4V 영상만 올릴 수 있습니다."}), 400
        staff_color = request.form.get("staff_color") or None
        if staff_color not in track_runner.STAFF_COLORS:
            staff_color = None
        video_filename = f"{uuid.uuid4().hex}.{ext}"
        video.save(os.path.join(scan_video_dir, video_filename))

        t = TrackSession(name=request.form.get("name", "").strip() or "이름 없는 영상",
                         video_filename=video_filename, staff_color=staff_color, status="pending")
        db.session.add(t)
        db.session.commit()
        threading.Thread(target=_execute_track, args=(app, t.id, scan_video_dir, track_out_dir), daemon=True).start()
        return jsonify({"track_id": t.id, "status_url": url_for("api_track", track_id=t.id)}), 202

    @app.route("/api/tracks/<int:track_id>")
    def api_track(track_id):
        return jsonify(_track_payload(TrackSession.query.get_or_404(track_id)))

    def _points(raw, n=4):
        try:
            pts = [[float(p[0]), float(p[1])] for p in raw]
        except (TypeError, ValueError, IndexError):
            return None
        return pts if len(pts) == n else None

    @app.route("/api/tracks/<int:track_id>/calibration", methods=["PUT"])
    def api_track_calibration(track_id):
        """영상 바닥과 도면에서 같은 지점 4곳씩 — 동선을 도면 좌표(m)로 옮기는 기준."""
        t = TrackSession.query.get_or_404(track_id)
        body = request.get_json(silent=True) or {}
        slot = body.get("slot", "A")
        _check_slot(slot)
        img, flr = _points(body.get("image_points")), _points(body.get("floor_points"))
        if img is None or flr is None:
            return jsonify({"error": "영상과 도면에서 각각 4개 지점이 필요합니다."}), 400
        try:
            floor_insight.homography(img, flr)
        except floor_insight.CalibrationError as e:
            return jsonify({"error": str(e)}), 400
        t.calibration_json = json.dumps({"slot": slot, "image_points": img, "floor_points": flr})
        db.session.commit()
        return jsonify(_track_payload(t))

    def _track_on_floor(t, products=()):
        """맞춘 동선을 배치안 위에서 분석한다. 반환: (결과 dict, 배치안 Layout) 또는 (오류 응답, None)."""
        if t.status != "done":
            return (jsonify({"error": "아직 분석이 끝나지 않은 영상입니다."}), 409), None
        if not t.calibration_json:
            return (jsonify({"error": "먼저 영상과 도면을 맞춰 주세요."}), 409), None
        cal = json.loads(t.calibration_json)
        layout = _slot_layout(cal["slot"])
        if layout is None or not layout.design_json:
            return (jsonify({"error": f"{cal['slot']}안 배치가 저장돼 있지 않습니다."}), 404), None
        tracks_path = os.path.join(track_out_dir, str(t.id), "tracks.json")
        if not os.path.exists(tracks_path):
            return (jsonify({"error": "동선 좌표 파일이 없습니다. 영상을 다시 분석해 주세요."}), 404), None
        with open(tracks_path) as f:
            tracks = json.load(f)
        summary = json.loads(t.summary_json) if t.summary_json else {}
        try:
            result = floor_insight.analyze(tracks, json.loads(layout.design_json), cal["image_points"], cal["floor_points"],
                                           products[:60], camera_moved=bool(summary.get("camera_moved")))
        except floor_insight.CalibrationError as e:
            return (jsonify({"error": str(e)}), 400), None
        result.update(slot=cal["slot"], layout_version=layout.version, track_id=t.id)
        return result, layout

    @app.route("/api/tracks/<int:track_id>/insight", methods=["POST"])
    def api_track_insight(track_id):
        """맞춘 동선을 배치안 위에서 분석해 매대·상품 자리를 추천한다. 본문의 products는
        [{name, role}] — 저장하지 않고 이번 계산에만 쓴다."""
        t = TrackSession.query.get_or_404(track_id)
        body = request.get_json(silent=True) or {}
        products = body.get("products") if isinstance(body.get("products"), list) else []
        result, layout = _track_on_floor(t, products)
        return jsonify(result) if layout is not None else result

    @app.route("/api/tracks/<int:track_id>/compare", methods=["POST"])
    def api_track_compare(track_id):
        """실측(이 영상 동선)과 예측(같은 배치안으로 돌린 서버 시뮬레이션)을 매대마다 견준다.
        본문: {"simrun_id"} — 그 배치안을 지금 모양 그대로 돌린 시뮬레이션이어야 한다."""
        t = TrackSession.query.get_or_404(track_id)
        body = request.get_json(silent=True) or {}
        simrun = db.session.get(SimRun, body.get("simrun_id")) if isinstance(body.get("simrun_id"), int) else None
        if simrun is None:
            return jsonify({"error": "견줄 시뮬레이션이 없습니다."}), 404
        result, layout = _track_on_floor(t)
        if layout is None:
            return result
        if simrun.layout_id != layout.id:
            return jsonify({"error": f"이 시뮬레이션은 {result['slot']}안 배치로 돌린 것이 아닙니다."}), 409
        if simrun.status != "done" or not simrun.result or not simrun.result.tracks_json:
            return jsonify({"error": "시뮬레이션이 아직 끝나지 않았거나 사람별 궤적이 없습니다."}), 409
        agents = json.loads(simrun.result.tracks_json)["agents"]
        cmp = floor_insight.compare_reach(json.loads(layout.design_json), result["elements"], agents)
        cmp.update(slot=result["slot"], layout_version=layout.version, track_id=t.id, simrun_id=simrun.id,
                   visitor_count=simrun.visitor_count, tracks_used=result["tracks_used"], near_m=floor_insight.NEAR,
                   warnings=result["warnings"])
        return jsonify(cmp)

    @app.route("/api/tracks/<int:track_id>/files/<name>")
    def api_track_file(track_id, name):
        if name not in track_runner.FILES:
            abort(404)
        return send_from_directory(os.path.join(track_out_dir, str(track_id)), name)

    return app


SLOTS = ("A", "B")


def _add_missing_columns():
    """create_all()은 이미 있는 테이블에 새 컬럼을 추가하지 않는다. 마이그레이션
    도구를 들이기 전까지, 이 프로젝트에서 나중에 추가한 nullable 컬럼만 여기서
    ALTER TABLE로 채운다 (SQLite·Postgres 모두 동작)."""
    from sqlalchemy import inspect, text

    wanted = {"layout": {"slot": "VARCHAR(10)", "design_json": "TEXT", "updated_at": "TIMESTAMP"},
              "track_session": {"calibration_json": "TEXT"},
              "sim_result": {"tracks_json": "TEXT"}}
    insp = inspect(db.engine)
    with db.engine.begin() as conn:
        for table, cols in wanted.items():
            if not insp.has_table(table):
                continue
            have = {c["name"] for c in insp.get_columns(table)}
            for name, ddl in cols.items():
                if name not in have:
                    conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {name} {ddl}"))


def _layout_geometry(layout):
    return {
        "venue_width": layout.venue.width,
        "venue_height": layout.venue.height,
        "entrance": {"x": layout.entrance_x, "y": layout.entrance_y},
        "exit": {"x": layout.exit_x, "y": layout.exit_y},
        "booths": [{"id": b.id, "name": b.name, "x": b.x, "y": b.y, "w": b.w, "h": b.h} for b in layout.booths],
        "floor_image_url": url_for("static", filename=f"uploads/{layout.floor_image_filename}")
        if layout.floor_image_filename
        else None,
    }


def _execute_simrun(app_obj, simrun_id):
    """백그라운드 스레드에서 실행 — D3: HTTP 요청과 동기로 묶지 않는다."""
    with app_obj.app_context():
        simrun = db.session.get(SimRun, simrun_id)
        if simrun is None:
            return
        try:
            simrun.status = "running"
            simrun.started_at = now()
            db.session.commit()

            layout = simrun.layout
            # 고정 seed: 배치안 비교가 핵심 가치제안이므로 난수 노이즈가 아니라
            # 배치 구조 차이가 결과를 가르도록 한다 (FR-15의 "여러 번 돌려 편차
            # 확인"은 2차 범위).
            result = run_simulation(layout.venue, layout, layout.booths, simrun.visitor_count, seed=42)

            db.session.add(
                SimResult(
                    simrun_id=simrun.id,
                    booth_stats_json=json.dumps(result["booth_stats"], ensure_ascii=False),
                    bottleneck_ranking_json=json.dumps(result["bottleneck_ranking"], ensure_ascii=False),
                    overall_congestion_score=result["overall_congestion_score"],
                    heatmap_cells_json=json.dumps(result["heatmap_cells"], ensure_ascii=False),
                    cell_size=result["cell_size"],
                    tracks_json=json.dumps(result["tracks"]),
                )
            )
            simrun.status = "done"
            simrun.finished_at = now()
            db.session.commit()
        except Exception as e:  # noqa: BLE001 — background job: surface error to UI, never crash silently
            simrun.status = "failed"
            simrun.error = str(e)
            simrun.finished_at = now()
            db.session.commit()


def _execute_scan(app_obj, scan_id, scan_video_dir):
    """백그라운드 스레드에서 영상 -> 점군 재구성 실행 (D3와 같은 이유 —
    HTTP 요청과 동기로 묶지 않는다. 재구성은 영상 길이에 따라 수십 초 걸릴 수
    있다)."""
    with app_obj.app_context():
        scan = db.session.get(ScanSession, scan_id)
        if scan is None:
            return
        try:
            scan.status = "running"
            db.session.commit()

            video_path = Path(scan_video_dir) / scan.video_filename
            cloud, camera_count = reconstruct(video_path)

            scan.point_count = len(cloud)
            scan.camera_count = camera_count
            scan.pointcloud_json = json.dumps(cloud.tolist())

            # 메싱은 선택 단계 — 실패하거나 open3d venv가 없으면 점군만으로
            # 처리한다(generate_mesh가 (None, None, None)을 돌려줌).
            verts, faces, method = generate_mesh(cloud)
            if verts is not None:
                scan.mesh_vertices_json = json.dumps(verts.tolist())
                scan.mesh_faces_json = json.dumps(faces.tolist())
                scan.mesh_method = method

            scan.status = "done"
            scan.finished_at = now()
            db.session.commit()
        except Exception as e:  # noqa: BLE001 — surface to UI, never crash silently
            scan.status = "failed"
            scan.error = str(e)
            scan.finished_at = now()
            db.session.commit()


TRACK_SLOTS = threading.BoundedSemaphore(int(os.environ.get("RODO_TRACK_CONCURRENCY", "1")))


def _execute_track(app_obj, track_id, video_dir, out_root):
    """백그라운드 스레드에서 영상 -> 사람 추적 실행. 2분짜리 영상에 몇 분씩 걸려서
    HTTP 요청과 묶지 않고, 진행 단계와 비율을 DB에 남겨 화면이 폴링하게 한다."""
    with app_obj.app_context():
        t = db.session.get(TrackSession, track_id)
        if t is None:
            return

        def on_progress(stage, frac):
            # 1% 단위로만 기록 — 프레임마다 커밋하면 SQLite가 추적보다 바빠진다
            if stage != t.stage or frac - (t.progress or 0) >= 0.01:
                t.stage, t.progress = stage, frac
                db.session.commit()

        # 추적은 CPU를 다 쓴다 — 동시에 여러 개 돌리면 모두 느려지고 메모리가 터진다. 차례를 기다리게 한다.
        if not TRACK_SLOTS.acquire(blocking=False):
            t.stage = "queued"
            db.session.commit()
            TRACK_SLOTS.acquire()
        try:
            t.status, t.stage = "running", None
            db.session.commit()
            summary = track_runner.run_tracking(Path(video_dir) / t.video_filename, Path(out_root) / str(t.id),
                                                t.staff_color, on_progress)
            t.summary_json = json.dumps(summary, ensure_ascii=False)
            t.status = "done"
        except Exception as e:  # noqa: BLE001 — surface to UI, never crash silently
            t.status = "failed"
            t.error = str(e)
        finally:
            TRACK_SLOTS.release()
        t.finished_at = now()
        db.session.commit()


# RODO_DATA_DIR: 배포 때 DB(SQLite)·올린 영상·추적 결과를 둘 영구 디스크. 없으면 ./instance
app = create_app(instance_path=os.environ.get("RODO_DATA_DIR") or None)

if __name__ == "__main__":
    # 로컬 개발용 진입점. 배포는 gunicorn(Procfile)이 app:app을 직접 들고 간다 —
    # 이 블록은 실행되지 않는다. debug는 환경변수로만 켜지게 해서 프로덕션에
    # 디버거가 실수로 노출되는 사고(원격 코드 실행 취약점)를 막는다.
    debug = os.environ.get("FLASK_DEBUG") == "1"
    port = int(os.environ.get("PORT", 5050))
    app.run(debug=debug, port=port)
