# 배포

`Dockerfile` 하나로 웹앱 + 서버 시뮬레이션 + 동선 스캔(YOLO 사람 추적)을 같이 띄운다.

## 필요한 것

| 항목 | 값 | 이유 |
|---|---|---|
| 메모리 | 2GB 이상 | torch + YOLOv8n을 CPU로 돌린다. 1GB에서는 추적 중에 죽을 수 있다 |
| 영구 디스크 | `/data`에 붙이기 (1~5GB) | SQLite DB, 올린 영상, 추적 결과, 평면도 이미지. 없으면 다시 띄울 때 다 지워진다 |
| 이미지 크기 | 약 2GB | CPU 전용 torch, ffmpeg |
| 포트 | `PORT` (기본 5050) | 대부분의 호스팅이 넣어 준다 |

## 환경변수

| 이름 | 기본값 | 설명 |
|---|---|---|
| `RODO_DATA_DIR` | `/data` (Docker) / `./instance` (로컬) | 데이터 폴더 |
| `DATABASE_URL` | 데이터 폴더의 SQLite | Postgres를 붙이면 그쪽을 쓴다 |
| `RODO_MAX_UPLOAD_MB` | 520 | 요청 하나의 최대 크기. 화면은 영상 500MB까지 받는다 |
| `RODO_TRACK_CONCURRENCY` | 1 | 동시에 돌리는 추적 수. 나머지는 차례를 기다린다(화면에 "다른 영상을 분석하고 있어요") |
| `FLASK_DEBUG` | 0 | 배포에서 절대 1로 두지 않는다 (디버거 = 원격 코드 실행) |

## 로컬에서 이미지 확인

```bash
docker build -t spacepilot .
docker run --rm -p 5050:5050 -v spacepilot-data:/data spacepilot
```

`http://localhost:5050` → 동선 스캔에서 짧은 영상을 올려 추적까지 끝나는지 본다.

## 공개 전에 알아 둘 것

- **로그인이 없다.** 주소를 아는 사람은 누구나 영상을 올리고 배치안을 바꿀 수 있다. 데모 기간에만 열고, 주소를 넓게 퍼뜨리지 않는다.
- **올린 영상에는 사람 얼굴이 찍힌다.** 매장 영상은 촬영 동의를 받은 것만 올리고, 데모가 끝나면 `/data/scan_videos`와 `/data/track_out`을 지운다. 스톡 영상은 라이선스가 허락하는 범위에서만 쓴다.
- 추적은 CPU를 오래 쓴다(2분 영상에 몇 분). 그래서 한 번에 하나만 돌리고, 영상은 앞 2분만 본다.
- 워커는 하나(`--workers 1 --threads 8`)다. 백그라운드 작업 차례와 SQLite 쓰기를 한 프로세스 안에서 지키기 위해서다. 사용자가 늘면 Postgres + 작업 큐로 옮긴다 (TODOS.md "SQLite 동시 쓰기").
