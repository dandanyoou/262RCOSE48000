import json
import threading
from datetime import datetime, timezone

from flask import Flask, abort, jsonify, redirect, render_template, request, url_for

from models import Booth, Layout, SimResult, SimRun, Venue, db
from simulation import run_simulation
from tiled_import import LayoutImportError, parse_layout_json

app = Flask(__name__)
app.config["SQLALCHEMY_DATABASE_URI"] = "sqlite:///rodo.db"
app.config["SQLALCHEMY_TRACK_MODIFICATIONS"] = False
db.init_app(app)

with app.app_context():
    db.create_all()


def now():
    return datetime.now(timezone.utc)


@app.route("/")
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

    if not venue_name or not layout_name or not file:
        return render_template("upload.html", error="행사장 이름, 배치안 이름, 배치도 JSON 파일을 모두 입력하세요.")

    try:
        data = json.load(file.stream)
        (width, height), (ex, ey), (xx, xy), booths = parse_layout_json(data)
    except (LayoutImportError, ValueError, json.JSONDecodeError) as e:
        return render_template("upload.html", error=f"배치도를 읽지 못했습니다: {e}")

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
    )
    db.session.add(layout)
    db.session.flush()

    for b in booths:
        db.session.add(Booth(layout_id=layout.id, name=b["name"], x=b["x"], y=b["y"], w=b["w"], h=b["h"], stay_type=b["stay_type"]))

    db.session.commit()
    return redirect(url_for("view_layout", layout_id=layout.id))


@app.route("/layouts/<int:layout_id>")
def view_layout(layout_id):
    layout = Layout.query.get_or_404(layout_id)
    simruns = SimRun.query.filter_by(layout_id=layout_id).order_by(SimRun.created_at.desc()).all()
    return render_template("layout.html", layout=layout, venue=layout.venue, booths=layout.booths, simruns=simruns)


def _execute_simrun(app_obj, simrun_id):
    """백그라운드 스레드에서 실행 — D3: HTTP 요청과 동기로 묶지 않는다."""
    with app_obj.app_context():
        simrun = SimRun.query.get(simrun_id)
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
    }
    if simrun.result:
        payload["booth_stats"] = json.loads(simrun.result.booth_stats_json)
        payload["bottleneck_ranking"] = json.loads(simrun.result.bottleneck_ranking_json)
        payload["overall_congestion_score"] = simrun.result.overall_congestion_score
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
        more_congested=more_congested,
    )


if __name__ == "__main__":
    app.run(debug=True, port=5050)
