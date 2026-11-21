"""데모 시드 — 미션 + 방문 플레이 로그를 생성해 분석 대시보드가 바로 살아
보이게 한다. 실제 게임 플레이가 쌓이기 전 '팔 수 있는 데모'용. 멱등: 같은
매장의 기존 미션/플레이를 지우고 다시 만든다.

실행: .venv/bin/python seed_missions.py
"""
import random
from datetime import datetime, timedelta, timezone

from app import create_app
from models import db, Venue, ScanSession, Mission, MissionPlay, MissionCompletion

random.seed(42)
VENUE_ID = 1  # 홍대 팝업스토어 테스트 (실제 3D 스캔 보유)

# (mtype, title, zone, product, reward, x, y, z)
MISSIONS = [
    ("arrival",    "웰컴 스탬프 받기",        "입구·웰컴",   None,          "웰컴 스티커",   -2.0, 0.2,  3.2),
    ("experience", "나만의 립 컬러 찾기",     "립틴트존",    "벨벳 립틴트",  "립틴트 미니",    1.6, 0.2,  2.0),
    ("experience", "시그니처 향 블렌딩",      "향수존",      "시그니처 퍼퓸", "퍼퓸 샘플",      2.6, 0.2, -1.2),
    ("quiz",       "스킨케어 루틴 퀴즈",      "스킨케어존",  "수분 세럼",    "세럼 파우치",   -1.2, 0.2, -2.2),
    ("character",  "숨은 캐릭터 '모찌' 찾기", "포토존",      None,          "한정 포토카드",  0.0, 0.2, -3.6),
    ("arrival",    "굿즈존 비밀 코드",        "굿즈존",      "브랜드 굿즈",   "10% 쿠폰",       3.1, 0.2,  3.6),
]
# 존별 인기(완료 가중). 굿즈존은 일부러 저조 → "미션 추가 추천" 인사이트.
ZONE_POP = {1: 0.95, 2: 0.82, 3: 0.55, 4: 0.75, 5: 0.33}
PATH_ORDER = [0, 1, 2, 4, 3, 5]  # 입구→립틴트→향수→포토→스킨→굿즈 (전형 동선)

AGE = ["20s"] * 48 + ["30s"] * 28 + ["10s"] * 10 + ["40s+"] * 14
GENDER = ["F"] * 64 + ["M"] * 34 + ["NA"] * 2
COMPANION = ["solo"] * 55 + ["couple"] * 30 + ["group"] * 15
N_PLAYS = 640


def run():
    app = create_app()
    with app.app_context():
        db.create_all()
        venue = db.session.get(Venue, VENUE_ID)
        if not venue:
            print(f"venue {VENUE_ID} 없음 — 중단")
            return
        scan = (ScanSession.query.filter_by(venue_id=VENUE_ID, status="done")
                .order_by(ScanSession.id.desc()).first())

        # 멱등: 기존 데모 제거
        for p in MissionPlay.query.filter_by(venue_id=VENUE_ID).all():
            db.session.delete(p)
        for m in Mission.query.filter_by(venue_id=VENUE_ID).all():
            db.session.delete(m)
        db.session.commit()

        missions = []
        for (mtype, title, zone, product, reward, x, y, z) in MISSIONS:
            m = Mission(venue_id=VENUE_ID, scan_id=scan.id if scan else None,
                        mtype=mtype, title=title, zone=zone, product=product,
                        reward=reward, x=x, y=y, z=z)
            db.session.add(m)
            missions.append(m)
        db.session.commit()

        base = datetime.now(timezone.utc) - timedelta(hours=9)  # 오늘 영업 시작 근사
        for _ in range(N_PLAYS):
            start = base + timedelta(minutes=random.randint(0, 9 * 60))
            play = MissionPlay(venue_id=VENUE_ID, age_band=random.choice(AGE),
                               gender=random.choice(GENDER), companion=random.choice(COMPANION),
                               started_at=start)
            db.session.add(play)
            db.session.flush()

            k = random.choices([2, 3, 4, 5, 6], weights=[8, 15, 22, 27, 28])[0]
            chosen = {0}  # 입구는 거의 항상
            cand = [1, 2, 3, 4, 5]
            while len(chosen) < k and cand:
                pick = random.choices(cand, weights=[ZONE_POP[c] for c in cand])[0]
                chosen.add(pick)
                cand.remove(pick)

            seq = 0
            t = start
            for idx in PATH_ORDER:
                if idx in chosen:
                    seq += 1
                    t = t + timedelta(minutes=random.randint(2, 6))
                    db.session.add(MissionCompletion(play_id=play.id, mission_id=missions[idx].id,
                                                     seq=seq, completed_at=t))
            if len(chosen) == len(missions):
                play.finished_at = t
        db.session.commit()

        plays = MissionPlay.query.filter_by(venue_id=VENUE_ID).count()
        comps = (MissionCompletion.query.join(MissionPlay)
                 .filter(MissionPlay.venue_id == VENUE_ID).count())
        print(f"seeded: missions={len(missions)} plays={plays} completions={comps}")


if __name__ == "__main__":
    run()
