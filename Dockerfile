FROM python:3.12-slim

# opencv(ultralytics가 끌어오는 opencv-python)가 쓰는 시스템 라이브러리,
# ffmpeg: 동선 영상을 브라우저가 재생하는 H.264로 다시 인코딩한다 (없으면 mp4v라 재생 안 되는 브라우저가 있다)
RUN apt-get update \
 && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 ffmpeg \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt requirements-track.txt ./
RUN pip install --no-cache-dir -r requirements.txt \
 && pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu torch torchvision \
 && pip install --no-cache-dir -r requirements-track.txt

# 사람 인식 모델 — 빌드 때 받아 두고 해시를 확인한다 (실행 중에 인터넷에서 받지 않게)
RUN mkdir -p /app/models \
 && python -c "import urllib.request; urllib.request.urlretrieve('https://github.com/ultralytics/assets/releases/download/v8.3.0/yolov8n.pt', '/app/models/yolov8n.pt')" \
 && echo "f59b3d833e2ff32e194b5bb8e08d211dc7c5bdf144b90d2c8412c47ccfc83b36  /app/models/yolov8n.pt" | sha256sum -c -

COPY . .

# 올린 평면도 이미지(static/uploads)도 영구 디스크에 — 컨테이너를 다시 띄우면 지워지지 않게
RUN rm -rf static/uploads && ln -s /data/uploads static/uploads

# RODO_DATA_DIR: SQLite DB·올린 영상·추적 결과. 호스팅에서 이 경로에 볼륨(영구 디스크)을 붙인다.
ENV PORT=5050 \
    RODO_DATA_DIR=/data \
    RODO_TRACK_PYTHON=/usr/local/bin/python \
    RODO_YOLO_MODEL=/app/models/yolov8n.pt \
    YOLO_CONFIG_DIR=/tmp/ultralytics
EXPOSE 5050

# 워커는 하나: 시뮬레이션·추적이 백그라운드 스레드로 돌고, 추적 차례(동시 1개)와 SQLite 쓰기가
# 프로세스 하나 안에서만 지켜진다. 요청은 스레드 8개로 받는다.
CMD ["sh", "-c", "mkdir -p \"$RODO_DATA_DIR/uploads\" && exec gunicorn app:app --workers 1 --threads 8 --timeout 120 --bind 0.0.0.0:${PORT}"]
