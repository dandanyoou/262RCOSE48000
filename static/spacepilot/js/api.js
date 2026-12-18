// Flask 백엔드 연결. 페이지를 Flask(/static/spacepilot/...)로 열면 서버에 저장·
// 시뮬레이션·스캔을 보내고, 파일로 직접 열었거나 서버가 꺼져 있으면 online=false로
// 두고 화면은 기존 데모 데이터만으로 동작한다.

export const api = {
  online: false,

  async probe() {
    if (location.protocol === "file:") return (this.online = false);
    try {
      const r = await fetch("/api/layouts", { headers: { Accept: "application/json" } });
      this.online = r.ok;
      return this.online ? r.json() : null;
    } catch {
      this.online = false;
      return null;
    }
  },

  async json(url, opts = {}) {
    const r = await fetch(url, { ...opts, headers: { Accept: "application/json", ...(opts.body && !(opts.body instanceof FormData) ? { "Content-Type": "application/json" } : {}), ...opts.headers } });
    let body = null;
    try { body = await r.json(); } catch { /* 빈 응답 */ }
    if (!r.ok) throw Object.assign(new Error(body?.error || `서버 오류 (${r.status})`), { status: r.status, body });
    return body;
  },

  saveLayout(slot, design, backend, baseVersion) {
    return this.json(`/api/layouts/${slot}`, { method: "PUT", body: JSON.stringify({ design, backend, base_version: baseVersion ?? null }) });
  },

  uploadFloorImage(slot, file) {
    const fd = new FormData();
    fd.append("image", file);
    return this.json(`/api/layouts/${slot}/floor-image`, { method: "POST", body: fd });
  },

  removeFloorImage(slot) {
    return this.json(`/api/layouts/${slot}/floor-image`, { method: "DELETE" });
  },

  startSimRun(slot, visitorCount) {
    return this.json(`/api/layouts/${slot}/simruns`, { method: "POST", body: JSON.stringify({ visitor_count: visitorCount }) });
  },

  // 업로드 진행률이 필요해서 fetch 대신 XHR.
  uploadTrack(file, name, staffColor, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const fd = new FormData();
      fd.append("video", file);
      fd.append("name", name);
      if (staffColor) fd.append("staff_color", staffColor);
      xhr.open("POST", "/api/tracks");
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total, e.loaded);
      xhr.onload = () => {
        let body = null;
        try { body = JSON.parse(xhr.responseText); } catch { /* noop */ }
        if (xhr.status >= 200 && xhr.status < 300 && body?.track_id) resolve(body);
        else reject(new Error(body?.error || `업로드 실패 (${xhr.status})`));
      };
      xhr.onerror = () => reject(new Error("서버에 연결하지 못했어요"));
      xhr.onabort = () => reject(Object.assign(new Error("취소됨"), { aborted: true }));
      xhr.send(fd);
      this._trackXhr = xhr;
    });
  },

  abortTrackUpload() {
    this._trackXhr?.abort();
    this._trackXhr = null;
  },

  // pending/running이 끝날 때까지 폴링. signal.cancelled = true 로 중단.
  async poll(url, { interval = 1500, signal = {}, onTick } = {}) {
    for (;;) {
      if (signal.cancelled) throw Object.assign(new Error("취소됨"), { aborted: true });
      const body = await this.json(url);
      onTick?.(body);
      if (body.status === "done" || body.status === "failed") return body;
      await new Promise((r) => setTimeout(r, interval));
    }
  },
};
