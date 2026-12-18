// 방문 기록을 Supabase에 보낸다 (설정이 있을 때만). 운영자는 어느 골목·매장까지 사람들이 갔는지 본다.
// 보내는 것: 무작위 방문자 번호, 무슨 일(보물 찾음 / 매장 들어감 / 상세 봄), 매장·보물·길 이름, 기기 종류. 이름·연락처·정확한 위치는 보내지 않는다.
import { CLOUD } from "./cloud-config.js";

const on = !!(CLOUD.url && CLOUD.key);
const visitor = (() => {
  try {
    let v = localStorage.getItem("sp-visitor");
    if (!v) { v = crypto.randomUUID?.() || String(Math.random()).slice(2); localStorage.setItem("sp-visitor", v); }
    return v;
  } catch { return "anon"; }
})();
const device = matchMedia("(pointer: coarse)").matches ? "mobile" : "desktop";

export function track(kind, { popup = null, item = null, street = null } = {}) {
  if (!on) return;
  fetch(`${CLOUD.url}/rest/v1/events`, {
    method: "POST", keepalive: true,
    headers: { apikey: CLOUD.key, Authorization: `Bearer ${CLOUD.key}`, "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify({ visitor, kind, popup_id: popup, item_id: item, street, device }),
  }).catch(() => {});
}
export const cloudOn = on;
