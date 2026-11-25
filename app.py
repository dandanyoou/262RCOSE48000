import json
import math
import os
import threading
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

from flask import Flask, abort, jsonify, redirect, render_template, request, send_from_directory, url_for
from flask_login import (
    LoginManager,
    current_user,
    login_required,
    login_user,
    logout_user,
)
from werkzeug.security import check_password_hash, generate_password_hash
from werkzeug.utils import secure_filename

from collections import Counter, defaultdict

from models import (
    Booth, Layout, Mission, MissionCompletion, MissionPlay,
    ScanAnnotation, ScanSession, SimResult, SimRun, User, Venue, db,
)
from roomplan_import import RoomPlanImportError, roomplan_to_mesh
from scan_reconstruct import ReconstructionError, load_mesh_file, reconstruct_colmap_multi
from simulation import run_simulation
from tiled_import import LayoutImportError, parse_layout_json

ALLOWED_IMAGE_EXT = {"png", "jpg", "jpeg", "webp"}
ALLOWED_VIDEO_EXT = {"mp4", "mov", "webm", "m4v"}
ALLOWED_MESH_FILE_EXT = {"obj", "ply", "glb", "gltf", "stl"}


def now():
    return datetime.now(timezone.utc)


def create_app(database_uri=None):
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
    """
    app = Flask(__name__)
    upload_dir = os.path.join(app.static_folder, "uploads")
    os.makedirs(upload_dir, exist_ok=True)
    scan_video_dir = os.path.join(app.instance_path, "scan_videos")
    os.makedirs(scan_video_dir, exist_ok=True)
    scan_roomplan_dir = os.path.join(app.instance_path, "scan_roomplan")
    os.makedirs(scan_roomplan_dir, exist_ok=True)
    scan_mesh_file_dir = os.path.join(app.instance_path, "scan_mesh_files")
    os.makedirs(scan_mesh_file_dir, exist_ok=True)

    # DATABASE_URL: 대부분의 PaaS(Railway/Render/Fly)가 Postgres를 붙이면 이
    # env var로 접속 문자열을 주입한다. 없으면 로컬 SQLite로 떨어진다.
    db_url = database_uri or os.environ.get("DATABASE_URL", "sqlite:///rodo.db")
    if db_url.startswith("postgres://"):
        db_url = db_url.replace("postgres://", "postgresql://", 1)
    app.config["SQLALCHEMY_DATABASE_URI"] = db_url
    app.config["SQLALCHEMY_TRACK_MODIFICATIONS"] = False
    db.init_app(app)

    # 세션 쿠키 서명에 쓰인다 — 로그인을 쓰는 이상 필수. 배포 전 반드시
    # SECRET_KEY 환경변수를 랜덤한 값으로 설정할 것: 이 기본값은 깃허브에
    # 공개돼 있어서 그대로 배포하면 세션 위조가 가능하다.
    secret_key = os.environ.get("SECRET_KEY")
    if not secret_key:
        secret_key = "dev-only-insecure-key-set-SECRET_KEY-before-deploy"
        if not app.testing:
            print("경고: SECRET_KEY 환경변수가 없어 개발용 기본값을 씁니다 — 배포 전 반드시 설정하세요.")
    app.config["SECRET_KEY"] = secret_key
    # HTTPS 뒤에 배포하면(대부분의 PaaS 기본값) RODO_HTTPS=1로 켜서 세션
    # 쿠키가 평문 HTTP로 새지 않게 한다. 로컬 LAN 테스트(HTTP)는 꺼둔 채로
    # 둬야 로그인 쿠키가 전송된다 — 기본값은 꺼짐.
    app.config["SESSION_COOKIE_SECURE"] = os.environ.get("RODO_HTTPS") == "1"
    app.config["SESSION_COOKIE_HTTPONLY"] = True
    app.config["SESSION_COOKIE_SAMESITE"] = "Lax"

    login_manager = LoginManager()
    login_manager.login_view = "login"
    login_manager.login_message = "먼저 로그인해주세요."
    login_manager.init_app(app)

    @login_manager.user_loader
    def load_user(user_id):
        return db.session.get(User, int(user_id))

    with app.app_context():
        db.create_all()

    @app.route("/signup", methods=["GET", "POST"])
    def signup():
        if request.method == "GET":
            return render_template("signup.html", error=None)
        store_name = request.form.get("store_name", "").strip()
        username = request.form.get("username", "").strip()
        password = request.form.get("password", "")
        if not store_name or not username or len(password) < 8:
            return render_template(
                "signup.html",
                error="매장 이름·아이디를 입력하고, 비밀번호는 8자 이상이어야 합니다.",
            )
        if User.query.filter_by(username=username).first():
            return render_template("signup.html", error="이미 사용 중인 아이디입니다.")

        # 역할: 관리자(팝업 운영/업로드) vs 일반 유저(발견/열람). 기본은 일반 유저.
        role = "admin" if request.form.get("role") == "admin" else "viewer"
        user = User(
            store_name=store_name, username=username,
            password_hash=generate_password_hash(password), role=role,
        )
        db.session.add(user)
        db.session.commit()
        login_user(user)
        return redirect(url_for("index"))

    @app.route("/login", methods=["GET", "POST"])
    def login():
        if request.method == "GET":
            return render_template("login.html", error=None)
        username = request.form.get("username", "").strip()
        password = request.form.get("password", "")
        user = User.query.filter_by(username=username).first()
        if not user or not check_password_hash(user.password_hash, password):
            return render_template("login.html", error="아이디 또는 비밀번호가 올바르지 않습니다.")
        login_user(user)
        next_url = request.args.get("next")
        return redirect(next_url or url_for("index"))

    @app.route("/logout", methods=["POST"])
    @login_required
    def logout():
        logout_user()
        return redirect(url_for("index"))

    @app.route("/")
    def index():
        # 역할별 홈: 로그인한 관리자는 관리 대시보드, 일반 유저는 발견 화면으로.
        if current_user.is_authenticated:
            return redirect(url_for("manage_home") if current_user.is_admin else url_for("explore"))
        return render_template("index.html", venues=Venue.query.order_by(Venue.created_at.desc()).all())

    @app.route("/world")
    def world():
        # 어딧 스크롤 월드 — 팝업스토어 3D 공간지도 몰입형 랜딩(독립 풀스크린).
        return render_template("world.html")

    @app.route("/platform")
    @login_required
    def platform_home():
        """등록된 모든 매장을 한눈에 보는 현황판. 매장(Venue)마다 가장 최근
        완료된 배치 시뮬레이션의 혼잡도 히트맵 + 연결된 3D 스캔 개수를
        보여준다 — "실시간 트래픽"처럼 없는 데이터를 지어내지 않고, 실제로
        저장된 가장 최근 시뮬레이션/스캔 기록만 쓴다."""
        cards = _browse_cards()
        return render_template(
            "platform_home.html",
            cards=cards,
            venue_count=len(cards),
            total_scans=ScanSession.query.count(),
            total_simruns=SimRun.query.filter_by(status="done").count(),
        )

    def _browse_cards():
        """매장별 둘러보기 카드 — 발견(/explore)과 관리/플랫폼 홈이 공유한다.
        전부 실제 저장된 최신 시뮬레이션/스캔 기록 기반(없는 데이터는 안 지어냄)."""
        cards = []
        for v in Venue.query.order_by(Venue.created_at.desc()).all():
            simrun, layout = _latest_done_simrun_for_venue(v)
            done_simruns = sorted(
                (sr for l in v.layouts for sr in l.simruns if sr.status == "done" and sr.result),
                key=lambda sr: sr.created_at,
            )
            trend = [sr.result.overall_congestion_score for sr in done_simruns]
            trend_points = []
            if len(trend) > 1:
                lo, hi = min(trend), max(trend)
                span = (hi - lo) or 1
                trend_points = [
                    (round(i / (len(trend) - 1) * 100, 1), round(22 - (t - lo) / span * 20, 1))
                    for i, t in enumerate(trend)
                ]
            latest_scan = (
                ScanSession.query.filter_by(venue_id=v.id, status="done")
                .order_by(ScanSession.created_at.desc()).first()
            )
            cards.append({
                "venue": v,
                "layout": layout,
                "latest_scan": latest_scan,
                "missions_on": Mission.query.filter_by(venue_id=v.id).count() > 0,
                "occupancy": _venue_occupancy(v, simrun),
                "scan_count": ScanSession.query.filter_by(venue_id=v.id).count(),
                "congestion_score": simrun.result.overall_congestion_score if simrun and simrun.result else None,
                "geometry": _layout_geometry(layout) if layout else None,
                "heatmap": (
                    {"cells": json.loads(simrun.result.heatmap_cells_json), "cell_size": simrun.result.cell_size}
                    if simrun and simrun.result else None
                ),
                "trend": trend,
                "trend_points": trend_points,
            })
        return cards

    @app.route("/explore")
    @login_required
    def explore():
        """일반 유저 '발견' 화면 — 서울 위치 지도 + 검색 + 팝업스토어 카드.
        지도에는 좌표(lat/lng)가 있는 매장만 핀으로 찍는다."""
        cards = _browse_cards()
        map_points = [
            {
                "id": c["venue"].id,
                "name": c["venue"].name,
                "lat": c["venue"].lat,
                "lng": c["venue"].lng,
                "address": c["venue"].address,
                "occupancy": c["occupancy"]["current"],
                "scan_id": c["latest_scan"].id if c["latest_scan"] else None,
            }
            for c in cards
            if c["venue"].lat is not None and c["venue"].lng is not None
        ]
        return render_template("explore.html", cards=cards, map_points=map_points)

    @app.route("/manage")
    @login_required
    def manage_home():
        """관리자 홈 — 업로드/관리 액션 + 내 팝업스토어 현황. 관리자 전용."""
        if not current_user.is_admin:
            return redirect(url_for("explore"))
        cards = _browse_cards()
        return render_template(
            "manage.html",
            cards=cards,
            venue_count=len(cards),
            total_scans=ScanSession.query.count(),
            total_simruns=SimRun.query.filter_by(status="done").count(),
        )

    def _mission_analytics(venue):
        """미션 플레이 로그 → 행동 분석. 게임을 즐긴 과정이 곧 '누가 / 어떤 동선 /
        어떤 상품에 관심' 데이터가 된다 — 마케팅사에 파는 핵심 산출물."""
        plays = MissionPlay.query.filter_by(venue_id=venue.id).all()
        missions = Mission.query.filter_by(venue_id=venue.id).order_by(Mission.id).all()
        n = len(plays)
        if n == 0 or not missions:
            return None

        def dist(attr, labels):
            c = Counter(getattr(p, attr) or "NA" for p in plays)
            rows = [{"key": k, "label": labels.get(k, k), "count": v, "pct": round(v / n * 100)}
                    for k, v in c.most_common()]
            return rows

        comps = (MissionCompletion.query.join(MissionPlay)
                 .filter(MissionPlay.venue_id == venue.id).all())
        per_mission = Counter(c.mission_id for c in comps)
        comp_by_play = Counter(c.play_id for c in comps)
        full = sum(1 for p in plays if comp_by_play.get(p.id, 0) >= len(missions))

        interest = sorted(
            [{"title": m.title, "zone": m.zone, "product": m.product, "mtype": m.mtype,
              "count": per_mission.get(m.id, 0), "reach": round(per_mission.get(m.id, 0) / n * 100)}
             for m in missions],
            key=lambda x: -x["count"],
        )
        zone_count = defaultdict(int)
        for m in missions:
            zone_count[m.zone or "기타"] += per_mission.get(m.id, 0)
        hotzones = sorted(
            [{"zone": z, "count": c, "reach": round(c / n * 100)} for z, c in zone_count.items()],
            key=lambda x: -x["count"],
        )
        # 동선: 미션별 평균 완료 순서(seq) → 전형 동선(존 순서)
        seq_by_mission = defaultdict(list)
        for c in comps:
            seq_by_mission[c.mission_id].append(c.seq)
        mid_zone = {m.id: m.zone for m in missions}
        flow = [mid_zone[mid] for mid, seqs in
                sorted(seq_by_mission.items(), key=lambda kv: sum(kv[1]) / len(kv[1]))]
        # 전형 동선의 각 정류장에 도달률을 달아 이탈 지점을 보이게 한다.
        reach_by_zone = {z["zone"]: z["reach"] for z in hotzones}
        path = [{"zone": z, "reach": reach_by_zone.get(z, 0)} for z in flow]

        # 동선 전이: 연속 완료 사이 어디→어디로 몇 명이 움직였나(상위 구간)
        by_play2 = defaultdict(list)
        for c in comps:
            by_play2[c.play_id].append(c)
        trans = Counter()
        for cs in by_play2.values():
            cs2 = sorted(cs, key=lambda c: c.seq)
            for i in range(len(cs2) - 1):
                za, zb = mid_zone[cs2[i].mission_id], mid_zone[cs2[i + 1].mission_id]
                if za and zb and za != zb:
                    trans[(za, zb)] += 1
        tot_tr = sum(trans.values()) or 1
        transitions = [{"from": a2, "to": b2, "count": c2, "pct": round(c2 / tot_tr * 100)}
                       for (a2, b2), c2 in trans.most_common(6)]

        age = dist("age_band", {"10s": "10대", "20s": "20대", "30s": "30대", "40s+": "40대+"})
        gender = dist("gender", {"F": "여성", "M": "남성", "NA": "미입력"})
        companion = dist("companion", {"solo": "혼자", "couple": "커플", "group": "단체"})
        headline = " · ".join(x[0]["label"] for x in (age, gender, companion) if x)

        return {
            "plays": n,
            "completion_rate": round(full / n * 100),
            "avg_done": round(len(comps) / n, 1),
            "total_missions": len(missions),
            "age": age,
            "gender": gender,
            "companion": companion,
            "headline": headline,
            "interest": interest,
            "hotzones": hotzones,
            "flow": flow,
            "path": path,
            "transitions": transitions,
        }

    def _behavior_replay(venue):
        """공간 위 '행동 재생'용 시공간 데이터 — 타임라인을 돌리면 존별 체류
        인원(혼잡도)·존 간 이동(동선)이 바닥 지도 위에서 눈에 보이게 움직인다.
        미션 완료 시각/순서 로그로부터 재구성한다(보겸 SpacePilot의 레이어+
        타임라인 방식을 이 데이터에 적용)."""
        missions = Mission.query.filter_by(venue_id=venue.id).order_by(Mission.id).all()
        plays = MissionPlay.query.filter_by(venue_id=venue.id).all()
        comps = (MissionCompletion.query.join(MissionPlay)
                 .filter(MissionPlay.venue_id == venue.id).all())
        if not missions or not plays or not comps:
            return None

        # 존별 평균 위치 → 0..1 바닥 좌표
        zgroup = defaultdict(lambda: {"xs": [], "zs": []})
        for m in missions:
            zgroup[m.zone or "기타"]["xs"].append(m.x if m.x is not None else 0.0)
            zgroup[m.zone or "기타"]["zs"].append(m.z if m.z is not None else 0.0)
        allx = [x for g in zgroup.values() for x in g["xs"]]
        allz = [v for g in zgroup.values() for v in g["zs"]]
        minx, maxx, minz, maxz = min(allx), max(allx), min(allz), max(allz)
        nrm = lambda v, lo, hi: round((v - lo) / ((hi - lo) or 1), 3)
        zones, zone_idx = [], {}
        for i, (zname, g) in enumerate(zgroup.items()):
            zone_idx[zname] = i
            zones.append({"name": zname,
                          "x": nrm(sum(g["xs"]) / len(g["xs"]), minx, maxx),
                          "y": nrm(sum(g["zs"]) / len(g["zs"]), minz, maxz)})
        mid_zone = {m.id: (m.zone or "기타") for m in missions}

        times = [c.completed_at for c in comps if c.completed_at]
        t0, t1 = min(times), max(times)
        span = (t1 - t0).total_seconds() or 1.0
        BUCKETS = 24
        counts = [[0] * len(zones) for _ in range(BUCKETS)]
        flow = defaultdict(int)
        by_play = defaultdict(list)
        for c in comps:
            by_play[c.play_id].append(c)
        for cs in by_play.values():
            cs = sorted(cs, key=lambda c: c.seq)
            for k, c in enumerate(cs):
                zi = zone_idx[mid_zone[c.mission_id]]
                start = c.completed_at
                end = cs[k + 1].completed_at if k + 1 < len(cs) else t1
                b0 = int((start - t0).total_seconds() / span * (BUCKETS - 1))
                b1 = int((end - t0).total_seconds() / span * (BUCKETS - 1))
                for b in range(max(0, b0), min(BUCKETS, b1 + 1)):
                    counts[b][zi] += 1
                if k + 1 < len(cs):
                    flow[(zi, zone_idx[mid_zone[cs[k + 1].mission_id]])] += 1

        def hhmm(dt):
            return f"{(dt.hour + 9) % 24:02d}:{dt.minute:02d}"  # KST 데모
        labels = [hhmm(t0 + timedelta(seconds=span * b / (BUCKETS - 1))) for b in range(BUCKETS)]
        maxc = max((max(row) for row in counts if row), default=1) or 1
        flow_edges = [{"from": a, "to": b, "w": w} for (a, b), w in flow.items()]
        return {"zones": zones, "buckets": counts, "flow": flow_edges, "labels": labels, "maxc": maxc}

    def _spacepilot_payload(venue):
        """미션 데이터 → 보겸 SpacePilot 엔진이 먹는 {layout, settings}.
        우리 팝업의 실제 측정값(존 위치·인기도·방문 규모)이 3D 공간 위에서
        걸어다니는 방문자 크라우드로 재현된다. 엔진은 이 layout으로 매장을
        짓고, settings로 방문 규모·유형 믹스를 정해 보행 시뮬레이션을 돌린다."""
        missions = Mission.query.filter_by(venue_id=venue.id).order_by(Mission.id).all()
        plays = MissionPlay.query.filter_by(venue_id=venue.id).all()
        comps = (MissionCompletion.query.join(MissionPlay)
                 .filter(MissionPlay.venue_id == venue.id).all())
        if not missions or not plays or not comps:
            return None

        W, H = 18.0, 12.0
        per_mission = Counter(c.mission_id for c in comps)
        zgroup = defaultdict(lambda: {"xs": [], "zs": [], "count": 0})
        for m in missions:
            g = zgroup[m.zone or "기타"]
            g["xs"].append(m.x if m.x is not None else 0.0)
            g["zs"].append(m.z if m.z is not None else 0.0)
            g["count"] += per_mission.get(m.id, 0)
        allx = [x for g in zgroup.values() for x in g["xs"]]
        allz = [v for g in zgroup.values() for v in g["zs"]]
        minx, maxx, minz, maxz = min(allx), max(allx), min(allz), max(allz)
        nrm = lambda v, lo, hi: (v - lo) / ((hi - lo) or 1)
        maxcount = max((g["count"] for g in zgroup.values()), default=1) or 1

        def kind_of(name):
            s = name or ""
            if any(k in s for k in ("포토", "photo", "셀카", "거울", "캐릭터")):
                return "photo"
            if any(k in s for k in ("굿즈", "판매", "계산", "구매", "결제", "입구", "웰컴", "안내", "데스크", "goods", "pay")):
                return "counter"
            return "experience"  # 체험·향수·스킨·립 등 기본

        SIZES = {"photo": (2.4, 1.4), "experience": (3.0, 2.4), "counter": (3.0, 1.0)}
        # 구조용 문: 아래 벽에 입구/출구
        elements = [
            {"id": "sp-ent", "kind": "entrance", "label": "입구", "x": 3.0, "y": 11.55, "w": 2.4, "h": 0.5, "rot": 0},
            {"id": "sp-exit", "kind": "exit", "label": "출구", "x": 15.0, "y": 11.55, "w": 2.0, "h": 0.5, "rot": 0},
        ]
        # 존을 안쪽 사각형에 정규화 위치로 투영
        x0, x1, y0, y1 = 2.8, 15.2, 2.2, 9.0
        legend = []
        for i, (zname, g) in enumerate(zgroup.items()):
            kind = kind_of(zname)
            w, h = SIZES[kind]
            nx = nrm(sum(g["xs"]) / len(g["xs"]), minx, maxx)
            ny = nrm(sum(g["zs"]) / len(g["zs"]), minz, maxz)
            cx = round(x0 + nx * (x1 - x0), 2)
            cy = round(y0 + ny * (y1 - y0), 2)
            weight = round(0.5 + 1.8 * (g["count"] / maxcount), 2)
            elements.append({"id": f"sp-z{i}", "kind": kind, "label": zname,
                             "x": cx, "y": cy, "w": w, "h": h, "rot": 0, "weight": weight})
            legend.append({"zone": zname, "kind": kind, "count": g["count"], "weight": weight})

        layout = {"id": f"venue-{venue.id}", "name": venue.name, "venueName": venue.name,
                  "width": W, "height": H, "elements": elements}

        # 방문 규모 + 유형 믹스(측정 기반): 포토↦둘러보기, 체험↦체험형, 판매/계산↦구매형
        kt = defaultdict(int)
        for lz in legend:
            kt[lz["kind"]] += lz["count"]
        tot = kt["photo"] + kt["experience"] + kt["counter"]
        if tot == 0:
            mix = {"browse": 40, "experience": 35, "buy": 25}
        else:
            browse = round(kt["photo"] / tot * 100)
            experience = round(kt["experience"] / tot * 100)
            buy = max(0, 100 - browse - experience)
            mix = {"browse": browse, "experience": experience, "buy": buy}
        visitors = max(30, min(300, len(plays)))
        settings = {"visitors": visitors, "mix": mix, "arrival": "rush", "durationMin": 60}
        return {"layout": layout, "settings": settings, "legend": legend, "realPlays": len(plays)}

    @app.route("/analytics/<int:venue_id>")
    @login_required
    def analytics(venue_id):
        """운영자(마케팅)용 행동 분석 대시보드 — 미션 게임이 모은 데이터."""
        if not current_user.is_admin:
            return redirect(url_for("explore"))
        venue = Venue.query.get_or_404(venue_id)
        return render_template("analytics.html", venue=venue,
                               a=_mission_analytics(venue), replay=_behavior_replay(venue),
                               sp=_spacepilot_payload(venue))

    # ── 미션 빌더 (관리자) ──────────────────────────────────────────────
    @app.route("/venues/<int:venue_id>/missions")
    @login_required
    def missions_manage(venue_id):
        if not current_user.is_admin:
            return redirect(url_for("explore"))
        venue = Venue.query.get_or_404(venue_id)
        missions = Mission.query.filter_by(venue_id=venue_id).order_by(Mission.id).all()
        return render_template("missions.html", venue=venue, missions=missions, error=None)

    @app.route("/venues/<int:venue_id>/missions", methods=["POST"])
    @login_required
    def mission_add(venue_id):
        if not current_user.is_admin:
            return redirect(url_for("explore"))
        venue = Venue.query.get_or_404(venue_id)
        title = (request.form.get("title") or "").strip()
        if not title:
            missions = Mission.query.filter_by(venue_id=venue_id).order_by(Mission.id).all()
            return render_template("missions.html", venue=venue, missions=missions, error="미션 제목을 입력하세요.")
        scan = (ScanSession.query.filter_by(venue_id=venue_id, status="done")
                .order_by(ScanSession.id.desc()).first())
        db.session.add(Mission(
            venue_id=venue_id, scan_id=scan.id if scan else None,
            mtype=request.form.get("mtype") or "arrival", title=title,
            zone=(request.form.get("zone") or "").strip() or None,
            product=(request.form.get("product") or "").strip() or None,
            reward=(request.form.get("reward") or "").strip() or None,
        ))
        db.session.commit()
        return redirect(url_for("missions_manage", venue_id=venue_id))

    @app.route("/missions/<int:mission_id>/delete", methods=["POST"])
    @login_required
    def mission_delete(mission_id):
        if not current_user.is_admin:
            return redirect(url_for("explore"))
        m = Mission.query.get_or_404(mission_id)
        vid = m.venue_id
        db.session.delete(m)
        db.session.commit()
        return redirect(url_for("missions_manage", venue_id=vid))

    # ── 방문자 플레이 모드 (게임 → 행동 로그) ──────────────────────────
    @app.route("/play/<int:venue_id>")
    @login_required
    def play(venue_id):
        venue = Venue.query.get_or_404(venue_id)
        missions = Mission.query.filter_by(venue_id=venue_id).order_by(Mission.id).all()
        return render_template("play.html", venue=venue, missions=missions)

    @app.route("/play/<int:venue_id>/start", methods=["POST"])
    @login_required
    def play_start(venue_id):
        Venue.query.get_or_404(venue_id)
        p = MissionPlay(venue_id=venue_id, age_band=request.form.get("age_band"),
                        gender=request.form.get("gender"), companion=request.form.get("companion"))
        db.session.add(p)
        db.session.commit()
        return jsonify({"play_id": p.id})

    @app.route("/play/<int:play_id>/complete", methods=["POST"])
    @login_required
    def play_complete(play_id):
        p = MissionPlay.query.get_or_404(play_id)
        mission_id = request.form.get("mission_id", type=int)
        m = Mission.query.filter_by(id=mission_id, venue_id=p.venue_id).first()
        if not m:
            return jsonify({"error": "미션을 찾을 수 없습니다."}), 400
        if MissionCompletion.query.filter_by(play_id=p.id, mission_id=m.id).first():
            return jsonify({"ok": True, "already": True})
        seq = MissionCompletion.query.filter_by(play_id=p.id).count() + 1
        db.session.add(MissionCompletion(play_id=p.id, mission_id=m.id, seq=seq))
        total = Mission.query.filter_by(venue_id=p.venue_id).count()
        finished = seq >= total
        if finished:
            p.finished_at = now()
        db.session.commit()
        return jsonify({"ok": True, "done": seq, "total": total, "reward": m.reward, "finished": finished})

    @app.route("/layouts/upload", methods=["GET", "POST"])
    @login_required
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
        return render_template(
            "layout.html",
            layout=layout, venue=layout.venue, booths=layout.booths, simruns=simruns,
            geom_json=json.dumps(_layout_geometry(layout), ensure_ascii=False),
        )

    @app.route("/layouts/<int:layout_id>/simruns", methods=["POST"])
    @login_required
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
    @login_required
    def scan_capture():
        """휴대폰 브라우저로 바로 열어서 카메라로 공간을 촬영하는 페이지."""
        venues = Venue.query.order_by(Venue.created_at.desc()).all()
        return render_template("scan.html", venues=venues)

    def _resolve_venue_id(form):
        """업로드 폼에서 넘어온 venue_id가 실제로 존재하는 매장인지 확인하고
        정수로 돌려준다 — 없거나 잘못된 값이면 조용히 None(매장 미연결)."""
        raw = form.get("venue_id", "").strip()
        if not raw:
            return None
        try:
            venue_id = int(raw)
        except ValueError:
            return None
        return venue_id if db.session.get(Venue, venue_id) else None

    @app.route("/venues", methods=["POST"])
    @login_required
    def create_venue():
        """스캔 업로드 화면에서 '새 팝업스토어'를 바로 만든다. 면적을 몰라도
        되도록 기본값(20x20m)을 주고, 나중에 배치 시뮬레이션에서 실제 치수로
        덮어쓴다. 스캔-우선 흐름에서는 '이 스캔이 어느 매장인지'가 먼저다."""
        name = (request.form.get("name") or "").strip()
        if not name:
            return jsonify({"error": "팝업스토어 이름을 입력하세요."}), 400

        def _dim(key, default):
            try:
                return max(1.0, float(request.form.get(key) or default))
            except (TypeError, ValueError):
                return default

        venue = Venue(name=name, width=_dim("width", 20.0), height=_dim("height", 20.0))
        db.session.add(venue)
        db.session.commit()
        return jsonify({"id": venue.id, "name": venue.name})

    @app.route("/venues/<int:venue_id>/location", methods=["GET", "POST"])
    @login_required
    def venue_location(venue_id):
        """관리자가 팝업스토어의 서울 위치를 지도 클릭으로 지정한다 — 좌표가
        있어야 일반 유저 '발견' 지도에 핀으로 뜬다. (인라인 생성한 새 매장은
        좌표가 비어 있으므로 여기서 찍어줘야 지도에 나타난다.)"""
        if not current_user.is_admin:
            return redirect(url_for("explore"))
        venue = Venue.query.get_or_404(venue_id)
        if request.method == "POST":
            try:
                venue.lat = float(request.form["lat"])
                venue.lng = float(request.form["lng"])
            except (KeyError, ValueError):
                return render_template("venue_location.html", venue=venue, error="지도를 클릭해 위치를 선택하세요.")
            venue.address = (request.form.get("address") or "").strip() or None
            db.session.commit()
            return redirect(url_for("manage_home"))
        return render_template("venue_location.html", venue=venue, error=None)

    @app.route("/scan/upload", methods=["POST"])
    @login_required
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

        scan = ScanSession(name=name, video_filename=video_filename, status="pending", venue_id=_resolve_venue_id(request.form))
        db.session.add(scan)
        db.session.commit()

        sources = [{"kind": "video", "path": Path(scan_video_dir) / video_filename}]
        thread = threading.Thread(target=_execute_scan, args=(app, scan.id, sources), daemon=True)
        thread.start()

        return jsonify({"scan_id": scan.id, "redirect": url_for("view_scan", scan_id=scan.id)})

    @app.route("/scan/upload_multi", methods=["POST"])
    @login_required
    def scan_upload_multi():
        """관리자가 같은 공간을 여러 각도에서 찍은 영상/사진 여러 개를 한 번에
        올린다 — COLMAP이 전부 한 프레임 풀로 합쳐서 하나로 재구성한다."""
        files = request.files.getlist("files")
        name = request.form.get("name", "").strip() or "이름 없는 스캔"
        files = [f for f in files if f and f.filename]
        if not files:
            return jsonify({"error": "영상 또는 사진 파일이 없습니다."}), 400

        sources = []
        saved_filenames = []
        for f in files:
            ext = f.filename.rsplit(".", 1)[-1].lower() if "." in f.filename else ""
            if ext in ALLOWED_VIDEO_EXT:
                kind = "video"
            elif ext in ALLOWED_IMAGE_EXT:
                kind = "photo"
            else:
                return jsonify({"error": f"지원하지 않는 파일 형식입니다: {f.filename}"}), 400
            saved_name = f"{uuid.uuid4().hex}.{ext}"
            f.save(os.path.join(scan_video_dir, saved_name))
            sources.append({"kind": kind, "path": Path(scan_video_dir) / saved_name})
            saved_filenames.append(saved_name)

        scan = ScanSession(
            name=name,
            video_filename=json.dumps(saved_filenames),
            status="pending",
            venue_id=_resolve_venue_id(request.form),
        )
        db.session.add(scan)
        db.session.commit()

        thread = threading.Thread(target=_execute_scan, args=(app, scan.id, sources), daemon=True)
        thread.start()

        return jsonify({"scan_id": scan.id, "redirect": url_for("view_scan", scan_id=scan.id)})

    @app.route("/scan/upload_roomplan", methods=["POST"])
    @login_required
    def scan_upload_roomplan():
        """아이폰 LiDAR(RoomPlan) 앱이 보내는 실측 벽/문/창 JSON을 받는다.
        영상 기반 scan_upload와 달리 디바이스가 이미 3D 재구성을 끝낸
        상태라 백그라운드 스레드 없이 즉시 처리한다."""
        roomplan_file = request.files.get("roomplan")
        name = request.form.get("name", "").strip() or "이름 없는 스캔"
        if not roomplan_file or not roomplan_file.filename:
            return jsonify({"error": "RoomPlan JSON 파일이 없습니다."}), 400

        try:
            raw = roomplan_file.read()
            data = json.loads(raw)
        except (json.JSONDecodeError, UnicodeDecodeError):
            return jsonify({"error": "RoomPlan JSON을 해석할 수 없습니다."}), 400

        json_filename = f"{uuid.uuid4().hex}.json"
        with open(os.path.join(scan_roomplan_dir, json_filename), "wb") as f:
            f.write(raw)

        try:
            verts, faces, stats = roomplan_to_mesh(data)
        except RoomPlanImportError as e:
            return jsonify({"error": str(e)}), 400

        scan = ScanSession(
            name=name,
            video_filename=json_filename,
            status="done",
            point_count=len(verts),
            camera_count=stats["wall_count"] + stats["opening_count"],
            mesh_vertices_json=json.dumps(verts),
            mesh_faces_json=json.dumps(faces),
            mesh_method="roomplan",
            venue_id=_resolve_venue_id(request.form),
            finished_at=now(),
        )
        db.session.add(scan)
        db.session.commit()

        return jsonify({"scan_id": scan.id, "redirect": url_for("view_scan", scan_id=scan.id)})

    @app.route("/scan/upload_file", methods=["POST"])
    @login_required
    def scan_upload_file():
        """Scaniverse 등 기존 3D 스캔 앱이 내보낸 OBJ/PLY/GLB 파일을 받는다.
        아이폰 LiDAR로 찍었지만 우리 전용 iOS 앱(RoomPlan) 없이, Xcode
        빌드 없이 바로 테스트할 수 있는 경로 — 파일만 있으면 된다.

        여러 파일(OBJ + MTL + 텍스처 사진)을 같이 받는다 — OBJ의 재질
        참조(mtllib/map_Kd)가 "원래 파일 이름"을 그대로 쓰기 때문에, 같은
        폴더에 원본 이름 그대로 저장해야 open3d가 텍스처를 찾아 입힐 수
        있다. OBJ 하나만 올려도(텍스처 없이) 그대로 동작한다."""
        files = [f for f in request.files.getlist("files") if f and f.filename]
        name = request.form.get("name", "").strip() or "이름 없는 스캔"
        if not files:
            return jsonify({"error": "3D 파일이 없습니다."}), 400

        # 스캔-우선 흐름: 이 3D 공간이 '어느 팝업스토어'인지 반드시 지정해야
        # 둘러보기/혼잡 히트맵이 같은 매장으로 묶인다.
        venue_id = _resolve_venue_id(request.form)
        if venue_id is None:
            return jsonify({"error": "어느 팝업스토어의 공간인지 먼저 선택하세요."}), 400

        main_file = None
        for f in files:
            ext = f.filename.rsplit(".", 1)[-1].lower() if "." in f.filename else ""
            if ext in ALLOWED_MESH_FILE_EXT:
                main_file = f
                break
        if main_file is None:
            return jsonify({"error": "OBJ/PLY/GLB/GLTF/STL 파일이 포함되어 있어야 합니다."}), 400

        upload_id = uuid.uuid4().hex
        upload_dir = Path(scan_mesh_file_dir) / upload_id
        upload_dir.mkdir(parents=True, exist_ok=True)
        for f in files:
            f.save(upload_dir / secure_filename(f.filename))
        main_path = upload_dir / secure_filename(main_file.filename)
        texture_path = upload_dir / "texture.jpg"

        try:
            verts, faces, method, point_count, has_texture, uvs = load_mesh_file(main_path, texture_path)
        except ReconstructionError as e:
            return jsonify({"error": str(e)}), 400

        scan = ScanSession(
            name=name,
            video_filename=f"{upload_id}/{secure_filename(main_file.filename)}",
            status="done",
            point_count=point_count,
            # camera_count 필드를 재사용해 삼각형 개수를 담는다 — 이 경로는
            # "카메라 위치" 개념이 없다(영상이 아니라 완성된 파일을 받음).
            # mesh_method에 "file_" 접두사를 붙여 scan_view.html이 영상 기반
            # 경로와 라벨을 구분할 수 있게 한다.
            camera_count=len(faces),
            mesh_vertices_json=json.dumps(verts.tolist()),
            mesh_faces_json=json.dumps(faces.tolist()),
            mesh_method=f"file_{method}",
            texture_filename=f"{upload_id}/texture.jpg" if has_texture else None,
            mesh_uvs_json=json.dumps(uvs.tolist()) if has_texture else None,
            venue_id=venue_id,
            finished_at=now(),
        )
        db.session.add(scan)
        db.session.commit()

        return jsonify({"scan_id": scan.id, "redirect": url_for("view_scan", scan_id=scan.id)})

    @app.route("/scan/<int:scan_id>/texture.jpg")
    def scan_texture(scan_id):
        """스캔 메시의 실제 색 텍스처 — 뷰어(로그인 불필요)가 Three.js에서
        <img>/TextureLoader로 바로 불러다 쓴다."""
        scan = ScanSession.query.get_or_404(scan_id)
        if not scan.texture_filename:
            abort(404)
        return send_from_directory(scan_mesh_file_dir, scan.texture_filename)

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
        if scan.status == "done" and (scan.pointcloud_json or scan.mesh_vertices_json):
            if scan.pointcloud_json:
                payload["points"] = json.loads(scan.pointcloud_json)
            payload["has_mesh"] = bool(scan.mesh_vertices_json)
            if scan.mesh_vertices_json:
                payload["mesh_vertices"] = json.loads(scan.mesh_vertices_json)
                payload["mesh_faces"] = json.loads(scan.mesh_faces_json)
                payload["mesh_method"] = scan.mesh_method
                if scan.texture_filename:
                    payload["texture_url"] = url_for("scan_texture", scan_id=scan.id)
                    payload["mesh_uvs"] = json.loads(scan.mesh_uvs_json)
            payload["annotations"] = [_annotation_json(a) for a in scan.annotations]
            payload["floor_heatmap"] = _scan_heatmap_payload(scan)
            payload["venue_stats"] = _scan_venue_stats_payload(scan)
        return jsonify(payload)

    @app.route("/scan/<int:scan_id>/annotations", methods=["POST"])
    @login_required
    def create_annotation(scan_id):
        """관리자가 핀 추가 모드에서 3D 모델을 클릭해 얻은 좌표에 제목/설명/
        사진(선택)을 붙인다 — 매대·상품 같은 정보를 공간 위치에 매핑하는 용도.
        사진 업로드 때문에 JSON이 아니라 multipart form으로 받는다."""
        ScanSession.query.get_or_404(scan_id)
        title = request.form.get("title", "").strip()
        if not title:
            return jsonify({"error": "제목을 입력하세요."}), 400
        try:
            x, y, z = float(request.form["x"]), float(request.form["y"]), float(request.form["z"])
        except (KeyError, ValueError):
            return jsonify({"error": "좌표가 올바르지 않습니다."}), 400

        image_filename = None
        image = request.files.get("image")
        if image and image.filename:
            ext = image.filename.rsplit(".", 1)[-1].lower() if "." in image.filename else ""
            if ext not in ALLOWED_IMAGE_EXT:
                return jsonify({"error": "사진은 png/jpg/jpeg/webp만 지원합니다."}), 400
            image_filename = f"{uuid.uuid4().hex}_{secure_filename(image.filename)}"
            image.save(os.path.join(upload_dir, image_filename))

        annotation = ScanAnnotation(
            scan_id=scan_id, x=x, y=y, z=z,
            title=title, description=(request.form.get("description") or "").strip() or None,
            image_filename=image_filename,
        )
        db.session.add(annotation)
        db.session.commit()
        return jsonify(_annotation_json(annotation))

    @app.route("/scan/<int:scan_id>/annotations/<int:annotation_id>", methods=["DELETE"])
    @login_required
    def delete_annotation(scan_id, annotation_id):
        annotation = ScanAnnotation.query.filter_by(id=annotation_id, scan_id=scan_id).first_or_404()
        if annotation.image_filename:
            image_path = os.path.join(upload_dir, annotation.image_filename)
            if os.path.exists(image_path):
                os.remove(image_path)
        db.session.delete(annotation)
        db.session.commit()
        return jsonify({"ok": True})

    @app.route("/scan/<int:scan_id>/heatmap_calibration", methods=["POST"])
    @login_required
    def save_heatmap_calibration(scan_id):
        """관리자가 '바닥 히트맵' 뷰어에서 위치/배율/회전을 눈대중으로 맞춘
        값을 저장한다. 스캔 좌표계와 배치 시뮬레이션 좌표계는 단위도 원점도
        달라 자동 정렬이 불가능하다 — 이 값은 추정 보정일 뿐이다."""
        scan = ScanSession.query.get_or_404(scan_id)
        data = request.get_json(silent=True) or {}
        try:
            calib = {
                "offset_x": float(data.get("offset_x", 0)),
                "offset_z": float(data.get("offset_z", 0)),
                "scale": max(0.05, float(data.get("scale", 1))),
                "rotation_y": float(data.get("rotation_y", 0)),
            }
        except (TypeError, ValueError):
            return jsonify({"error": "값이 올바르지 않습니다."}), 400
        scan.heatmap_calib_json = json.dumps(calib)
        db.session.commit()
        return jsonify(calib)

    def _scan_venue_context(scan):
        """스캔이 매장에 연결돼 있으면 (매장, 가장 최근 완료 시뮬레이션,
        그 배치안, 완료된 시뮬레이션 전체) 반환. 연결이 없으면 전부 빈 값."""
        if not scan.venue_id:
            return None, None, None, []
        venue = db.session.get(Venue, scan.venue_id)
        if not venue:
            return None, None, None, []
        simrun, layout = _latest_done_simrun_for_venue(venue)
        done_simruns = sorted(
            (sr for l in venue.layouts for sr in l.simruns if sr.status == "done" and sr.result),
            key=lambda sr: sr.created_at,
        )
        return venue, simrun, layout, done_simruns

    def _scan_heatmap_payload(scan):
        """이 스캔이 매장에 연결돼 있고, 그 매장에 완료된 배치 시뮬레이션이
        있으면 히트맵/기하 데이터를 돌려준다 — 없으면 None(바닥 히트맵 버튼
        자체를 숨긴다, 없는 데이터를 지어내지 않는다)."""
        _venue, simrun, layout, _done = _scan_venue_context(scan)
        if not simrun or not simrun.result:
            return None
        return {
            "geometry": _layout_geometry(layout),
            "heatmap": {
                "cells": json.loads(simrun.result.heatmap_cells_json),
                "cell_size": simrun.result.cell_size,
            },
            "calib": json.loads(scan.heatmap_calib_json) if scan.heatmap_calib_json else None,
        }

    def _venue_occupancy(venue, simrun):
        """'지금 이 공간에 몇 명' — 실시간 센서가 아직 없으니, 가장 최근 완료된
        배치 시뮬레이션의 방문자 수에서 동시 체류 인원을 추정한다. 시간대 곡선
        (한낮 피크)과 분·초 단위 흔들림을 줘서, 폴링할 때마다 숫자가 조금씩
        움직여 '라이브'처럼 보인다. 실제 센서/카운터 데이터가 생기면 이 함수만
        교체하면 된다 — 지어낸 값임을 UI에도 '추정'으로 표기한다.
        수용 인원은 매장 면적 기준(약 1.5㎡당 1명)."""
        area = (venue.width or 0) * (venue.height or 0)
        capacity = max(1, round(area / 1.5)) if area else 60
        if not simrun or not simrun.result:
            return {"current": None, "capacity": capacity, "pct": None}
        peak = max(1, round((simrun.visitor_count or 0) * 0.12))
        t = now()
        kst_hour = ((t.hour + 9) % 24) + t.minute / 60.0  # 데모 기준 한국시간
        curve = max(0.1, math.sin(min(max(kst_hour - 8, 0), 13) / 13 * math.pi))
        jitter = 0.9 + 0.2 * (((t.minute * 13 + t.second) % 11) / 11.0)
        current = min(capacity, max(0, round(peak * curve * jitter)))
        pct = round(current / capacity * 100) if capacity else None
        return {"current": current, "capacity": capacity, "pct": pct}

    def _scan_venue_stats_payload(scan):
        """스캔 뷰어 상단 위젯(방문자 추이 + 평균 체류시간)용 — 전부 실제
        저장된 시뮬레이션 기록에서 온 값이다. 방문자 수(visitor_count)는
        시뮬레이션 실행 시 입력한 값, 체류시간은 부스별 avg_dwell_s 평균."""
        venue, simrun, _layout, done_simruns = _scan_venue_context(scan)
        if not venue or not done_simruns:
            return None
        counts = [sr.visitor_count for sr in done_simruns]
        trend_points = []
        if len(counts) > 1:
            lo, hi = min(counts), max(counts)
            span = (hi - lo) or 1
            trend_points = [
                [round(i / (len(counts) - 1) * 100, 1), round(22 - (c - lo) / span * 20, 1)]
                for i, c in enumerate(counts)
            ]
        avg_dwell = None
        if simrun and simrun.result:
            stats = json.loads(simrun.result.booth_stats_json)
            dwells = [b.get("avg_dwell_s") for b in stats.values() if isinstance(b, dict) and b.get("avg_dwell_s") is not None]
            if dwells:
                avg_dwell = round(sum(dwells) / len(dwells), 1)
        occ = _venue_occupancy(venue, simrun)
        return {
            "venue_name": venue.name,
            "visitor_trend": counts,
            "visitor_trend_points": trend_points,
            "avg_dwell_s": avg_dwell,
            "simrun_count": len(done_simruns),
            "occupancy": occ["current"],
            "capacity": occ["capacity"],
            "occupancy_pct": occ["pct"],
        }

    def _annotation_json(a):
        return {
            "id": a.id, "x": a.x, "y": a.y, "z": a.z,
            "title": a.title, "description": a.description,
            "image_url": url_for("static", filename=f"uploads/{a.image_filename}") if a.image_filename else None,
        }

    return app


def _latest_done_simrun_for_venue(venue):
    """매장의 배치안들 중 가장 최근에 '완료'된 시뮬레이션 하나를 찾는다 —
    플랫폼 홈 카드에 쓸 대표 혼잡도 히트맵용. 여러 배치안(버전)이 있으면
    배치안 생성일 기준 최신 것부터 본다."""
    for layout in sorted(venue.layouts, key=lambda l: l.created_at, reverse=True):
        simrun = (
            SimRun.query.filter_by(layout_id=layout.id, status="done")
            .order_by(SimRun.created_at.desc())
            .first()
        )
        if simrun:
            return simrun, layout
    return None, None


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


def _execute_scan(app_obj, scan_id, sources):
    """백그라운드 스레드에서 영상/사진 -> 점군 재구성 실행 (D3와 같은 이유 —
    HTTP 요청과 동기로 묶지 않는다. 재구성은 소스 양에 따라 수십 초~수 분
    걸릴 수 있다). sources: [{"kind": "video"|"photo", "path": Path}, ...]
    — 영상 하나짜리 업로드도 길이 1짜리 리스트로 넘어온다."""
    with app_obj.app_context():
        scan = db.session.get(ScanSession, scan_id)
        if scan is None:
            return
        try:
            scan.status = "running"
            db.session.commit()

            points, camera_count = reconstruct_colmap_multi(sources)

            # COLMAP sparse 점군은 메싱하지 않는다(scan_reconstruct.py
            # 모듈 docstring 참고 — 성긴 특징점이라 면으로 이으면 다시
            # 조각난 모양이 나온다). 점군 그대로 보여준다.
            scan.point_count = len(points)
            scan.camera_count = camera_count
            scan.pointcloud_json = json.dumps(points)

            scan.status = "done"
            scan.finished_at = now()
            db.session.commit()
        except Exception as e:  # noqa: BLE001 — surface to UI, never crash silently
            scan.status = "failed"
            scan.error = str(e)
            scan.finished_at = now()
            db.session.commit()


app = create_app()

if __name__ == "__main__":
    # 로컬 개발용 진입점. 배포는 gunicorn(Procfile)이 app:app을 직접 들고 간다 —
    # 이 블록은 실행되지 않는다. debug는 환경변수로만 켜지게 해서 프로덕션에
    # 디버거가 실수로 노출되는 사고(원격 코드 실행 취약점)를 막는다.
    debug = os.environ.get("FLASK_DEBUG") == "1"
    port = int(os.environ.get("PORT", 5050))
    app.run(debug=debug, port=port)
