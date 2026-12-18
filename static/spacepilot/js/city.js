import { addInfrastructure } from "./infrastructure.js";
import { buildArchitecture, buildRooftopUnits, buildingSeed, inside } from "./architecture.js";
import { ASSET_FLOORS } from "./imported-buildings.js";
// 성수역 주변 OpenStreetMap 좌표 기반 건축 모형. 외관·누락 높이는 추정한다.
// 지도 보기(buyer.js의 SVG)도 여기서 만든 길·필지 데이터를 그대로 쓰므로 두 보기가
// 같은 장소를 가리킨다. 월드 단위 1 = 12m, x는 동쪽, z는 남쪽.

import { THREE, box, contactShadow, mat, addStudioLights, mergeStatic, quality } from "./miniature.js";
import { CITY, POPUPS, CATEGORY_COLORS } from "./data.js";
import { INFRA } from "./infrastructure-data.js";
import { GEODATA } from "./geodata.js";
import { reducedMotion } from "./ui.js";

const R = CITY.radius;
const RIM = R + 0.8;
const FH = 0.3; // 층 높이
const GAP = 0.13; // 필지와 건물 사이 여유
const SIDEWALK = 0.55;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BODY_COLORS = ["#F6EFE2", "#E7C6B3", "#CBD8CA", "#C68F78", "#D0DCE0", "#FFF8ED", "#D4C9DB", "#EDD5BC", "#D8DFCB"];
const lerp = (a, b, t) => a + (b - a) * t;

// ── 길과 필지 ────────────────────────────────────────────────────────────

function intervals(streets) {
  const edges = streets.map((s) => ({ a: s.at - s.width / 2, b: s.at + s.width / 2, s })).sort((p, q) => p.a - q.a);
  const out = [];
  let cur = -R, low = null;
  for (const e of edges) {
    out.push({ from: cur, to: e.a, low, high: e.s });
    cur = e.b; low = e.s;
  }
  out.push({ from: cur, to: R, low, high: null });
  return out.filter((iv) => iv.to - iv.from > 1.5);
}

// 필지를 결정적으로 나눈다. 블록의 긴 방향으로 폭 2.3~4의 필지를 자르고,
// 깊은 블록은 앞뒤 두 줄로 나눠 가운데를 마당으로 비운다.
export function computeLots() {
  const lots = GEODATA.buildings.filter(b => b.tags.building !== "train_station" && b.polygon.every(p => Math.hypot(...p) < R - .3)).map(b => {
    const xs = b.polygon.map(p => p[0]), zs = b.polygon.map(p => p[1]);
    const x = (Math.min(...xs) + Math.max(...xs)) / 2, z = (Math.min(...zs) + Math.max(...zs)) / 2;
    const hash = buildingSeed(b.id);
    const nearest = GEODATA.streets.flatMap(st => st.points.slice(1).map((q, i) => {
      const a = st.points[i], dx = q[0] - a[0], dz = q[1] - a[1];
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
      const px = a[0] + dx * t, pz = a[1] + dz * t;
      return { distance: Math.hypot(px - x, pz - z), dx: px - x, dz: pz - z, st };
    })).sort((a, b) => a.distance - b.distance)[0];
    const face = Math.abs(nearest.dx) > Math.abs(nearest.dz) ? [Math.sign(nearest.dx) || 1, 0] : [0, Math.sign(nearest.dz) || 1];
    return { x, z, w: Math.max(...xs) - Math.min(...xs), d: Math.max(...zs) - Math.min(...zs), polygon: b.polygon, tags: b.tags, osmId: b.id, seed: hash, face, street: nearest.st.name, main: nearest.st.main };
  });
  for (let i=lots.length-1;i>=0;i--) {
    const a=lots[i];
    if(lots.some((b,j)=>j!==i && b.w*b.d<a.w*a.d*.95 && b.w*b.d>a.w*a.d*.55 && b.polygon.every(p=>inside(p,a.polygon)))) lots.splice(i,1);
  }
  // Context infill is illustrative where OSM has no footprints, never a surveyed building.
  const overlaps=(a,b)=>{
    if(a.some(p=>inside(p,b))||b.some(p=>inside(p,a)))return true;
    const cross=(p,q,r)=>(q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0]);
    return a.some((p,i)=>b.some((r,j)=>{const q=a[(i+1)%a.length],t=b[(j+1)%b.length];return cross(p,q,r)*cross(p,q,t)<0&&cross(r,t,p)*cross(r,t,q)<0;}));
  };
  let infill=0;
  for(const road of GEODATA.streets)for(let i=1;i<road.points.length&&infill<90;i++) {
    const a=road.points[i-1],b=road.points[i],L=Math.hypot(b[0]-a[0],b[1]-a[1]);if(!L)continue;
    const dx=(b[0]-a[0])/L,dz=(b[1]-a[1])/L;
    for(let along=.5;along<L&&infill<90;along+=.95)for(const side of [-1,1]) {
      const seed=buildingSeed(road.id+':'+i+':'+along+':'+side),w=.55+seed*.35,d=.65+seed*.3;
      const offset=road.width/2+.15+d/2,x=a[0]+dx*along-dz*side*offset,z=a[1]+dz*along+dx*side*offset;
      const polygon=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([sx,sz])=>[x+dx*sx*w/2-dz*sz*d/2,z+dz*sx*w/2+dx*sz*d/2]);
      if(polygon.some(p=>Math.hypot(...p)>R-.6)||lots.some(l=>overlaps(polygon,l.polygon))||overlaps(polygon,INFRA.station)||INFRA.parking.some(p=>overlaps(polygon,p.polygon))||GEODATA.transit.some(t=>Math.hypot(x-t.x,z-t.z)<1.1))continue;
      const samples=[...polygon,[x,z],...polygon.map((p,j)=>[(p[0]+polygon[(j+1)%4][0])/2,(p[1]+polygon[(j+1)%4][1])/2])];
      const blocked=samples.some(p=>GEODATA.streets.some(st=>st.points.slice(1).some((q,j)=>{
        const a=st.points[j],vx=q[0]-a[0],vz=q[1]-a[1],t=Math.max(0,Math.min(1,((p[0]-a[0])*vx+(p[1]-a[1])*vz)/(vx*vx+vz*vz||1)));
        return Math.hypot(p[0]-a[0]-vx*t,p[1]-a[1]-vz*t)<st.width/2+.08;
      })));if(blocked)continue;
      lots.push({x,z,w:Math.max(...polygon.map(p=>p[0]))-Math.min(...polygon.map(p=>p[0])),d:Math.max(...polygon.map(p=>p[1]))-Math.min(...polygon.map(p=>p[1])),polygon,tags:{building:'yes','building:levels':String(1+Math.floor(seed*3))},osmId:'context-'+infill,seed,face:[dz*side,-dx*side],street:road.name,main:false,illustrative:true});infill++;
    }
  }
  // A second pass fills deeper parcel gaps that frontage-only placement misses.
  for(let gz=-R+.8;gz<R-.8 && infill<145;gz+=.85)for(let gx=-R+.8;gx<R-.8 && infill<145;gx+=.85) {
    const seed=buildingSeed(`gap:${gx.toFixed(2)}:${gz.toFixed(2)}`),w=.55+seed*.25,d=.6+seed*.27;
    const x=gx+(seed-.5)*.15,z=gz+(buildingSeed('z'+gx+gz)-.5)*.15;
    let nearest=null;
    for(const st of GEODATA.streets)for(let j=1;j<st.points.length;j++) {
      const a=st.points[j-1],b=st.points[j],vx=b[0]-a[0],vz=b[1]-a[1],ll=vx*vx+vz*vz;if(!ll)continue;
      const t=Math.max(0,Math.min(1,((x-a[0])*vx+(z-a[1])*vz)/ll)),px=a[0]+vx*t,pz=a[1]+vz*t,distance=Math.hypot(x-px,z-pz);
      if(!nearest||distance<nearest.distance)nearest={distance,px,pz,dx:vx/Math.sqrt(ll),dz:vz/Math.sqrt(ll),st};
    }
    if(!nearest||nearest.distance>3.6)continue;
    const polygon=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([sx,sz])=>[x+nearest.dx*sx*w/2-nearest.dz*sz*d/2,z+nearest.dz*sx*w/2+nearest.dx*sz*d/2]);
    if(polygon.some(p=>Math.hypot(...p)>R-.2)||lots.some(l=>overlaps(polygon,l.polygon))||overlaps(polygon,INFRA.station)||INFRA.parking.some(p=>overlaps(polygon,p.polygon))||GEODATA.transit.some(t=>Math.hypot(x-t.x,z-t.z)<1))continue;
    const samples=[...polygon,[x,z],...polygon.map((p,j)=>[(p[0]+polygon[(j+1)%4][0])/2,(p[1]+polygon[(j+1)%4][1])/2])];
    const blocked=samples.some(p=>GEODATA.streets.some(st=>st.points.slice(1).some((b,j)=>{
      const a=st.points[j],vx=b[0]-a[0],vz=b[1]-a[1],ll=vx*vx+vz*vz,t=Math.max(0,Math.min(1,((p[0]-a[0])*vx+(p[1]-a[1])*vz)/(ll||1)));
      return Math.hypot(p[0]-a[0]-vx*t,p[1]-a[1]-vz*t)<st.width/2+.16;
    })));if(blocked)continue;
    const vx=nearest.px-x,vz=nearest.pz-z;
    lots.push({x,z,w,d,polygon,tags:{building:'yes','building:levels':String(seed>.65?3:2)},osmId:'gap-'+infill,seed,face:Math.abs(vx)>Math.abs(vz)?[Math.sign(vx),0]:[0,Math.sign(vz)],street:nearest.st.name,main:false,illustrative:true});infill++;
  }
  // Popup content remains fictional; no real shop identity is asserted here.
  const candidates = lots.filter(l => !l.illustrative && Math.min(l.w, l.d) > 1.1 && Math.max(l.w, l.d) < 4.5);
  const chosen = [];
  for (const p of POPUPS) {
    const available = candidates.filter(l => !l.popupId);
    available.sort((a, b) => {
      const score = l => chosen.length ? Math.min(...chosen.map(c => Math.hypot(c.x-l.x,c.z-l.z))) : -Math.hypot(l.x,l.z);
      return score(b)-score(a);
    });
    if (available[0]) { available[0].popupId = p.id; chosen.push(available[0]); }
  }
  for (const t of GEODATA.transit.filter(t=>Math.hypot(t.x,t.z)<R-1)) lots.push({ ...t, w: 0.8, d: 1.3, face: [0, 1], seed: 0.5 });
  const terraces=lots.filter(l=>l.polygon&&!l.illustrative&&[1,2,5].includes(Math.floor(buildingSeed(l.osmId)*6)))
    .sort((a,b)=>buildingSeed(a.osmId+'terrace')-buildingSeed(b.osmId+'terrace')).slice(0,3);
  for(const l of terraces)l.terrace=true;
  // Apply handcrafted Blender assets only to near-rectangular surveyed parcels.
  const available=lots.filter(l=>l.polygon&&!l.illustrative).map(l=>{
    let edge={length:0,angle:0};for(let i=0;i<l.polygon.length;i++){const a=l.polygon[i],b=l.polygon[(i+1)%l.polygon.length],length=Math.hypot(b[0]-a[0],b[1]-a[1]);if(length>edge.length)edge={length,angle:Math.atan2(b[1]-a[1],b[0]-a[0])};}
    const ca=Math.cos(edge.angle),sa=Math.sin(edge.angle),local=l.polygon.map(([x,z])=>[ca*(x-l.x)+sa*(z-l.z),-sa*(x-l.x)+ca*(z-l.z)]);
    const xs=local.map(p=>p[0]),zs=local.map(p=>p[1]),w=Math.max(...xs)-Math.min(...xs),d=Math.max(...zs)-Math.min(...zs);
    const area=Math.abs(l.polygon.reduce((sum,a,i)=>{const b=l.polygon[(i+1)%l.polygon.length];return sum+a[0]*b[1]-b[0]*a[1];},0))/2;
    return {lot:l,ratio:area/(w*d),frame:{w,d,angle:edge.angle}};
  }).filter(c=>c.ratio>.97&&c.frame.w>.7&&c.frame.d>.6&&c.frame.w/c.frame.d>.95&&c.frame.w/c.frame.d<1.8);
  // Two of each archetype, only where the surveyed storey count is close to the model's,
  // spread apart so the same building never repeats next door.
  const STYLE_MATCH={glass_tower:5,brick_shop:0,pitched_shop:3,corner_cafe:4,gallery_loft:2};
  const placed=[];
  for(const kind of ['glass_tower','brick_shop','corner_cafe','pitched_shop','gallery_loft'])for(let n=0;n<2;n++) {
    const levels=c=>Number(c.lot.tags['building:levels'])||0;
    const pool=available.filter(c=>!levels(c)||Math.abs(levels(c)-ASSET_FLOORS[kind])<=(kind==='glass_tower'?3:1))
      .filter(c=>!placed.some(p=>p.kind===kind&&Math.hypot(p.lot.x-c.lot.x,p.lot.z-c.lot.z)<6));
    const score=c=>(Math.floor(buildingSeed(c.lot.osmId)*6)===STYLE_MATCH[kind]?100:0)+(c.lot.popupId?1:0);
    pool.sort((a,b)=>score(b)-score(a));
    const chosen=pool[0];if(!chosen)break;
    available.splice(available.indexOf(chosen),1);placed.push({kind,lot:chosen.lot});
    chosen.lot.assetArchetype=kind;chosen.lot.assetFrame=chosen.frame;
  }
  const signedTowers=lots.filter(l=>l.polygon&&!l.illustrative&&(l.assetArchetype==='glass_tower'||(!l.assetArchetype&&Math.floor(buildingSeed(l.osmId)*6)===5)))
    .sort((a,b)=>{
      const volume=l=>{const area=Math.abs(l.polygon.reduce((v,p,i)=>{const q=l.polygon[(i+1)%l.polygon.length];return v+p[0]*q[1]-q[0]*p[1];},0))/2;const h=parseFloat(l.tags.height)/12||(Number(l.tags['building:levels'])||2+Math.floor(buildingSeed(l.osmId+'height')*4))*.29;return area*h;};
      return volume(b)-volume(a);
    }).slice(0,2);
  signedTowers.forEach((l,i)=>{l.companySign=['LUMA WORKS','ATELIER NOVA'][i];});
  return { lots, streets: GEODATA.streets, radius: R };
}

let LOTS_CACHE = null;
export const cityLayout = () => (LOTS_CACHE ||= computeLots());

// ── 받침 윗면 텍스처 (길·보도·횡단보도) ──────────────────────────────────

function groundTexture() {
  const S = 2048;
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const ctx = c.getContext("2d");
  const toPx = (v) => ((v + RIM) / (2 * RIM)) * S;
  const len = (v) => (v / (2 * RIM)) * S;
  // 성수 골목 바닥: 회색 보도블록과 아스팔트.
  ctx.fillStyle = "#EBDCD6";
  ctx.fillRect(0, 0, S, S);
  // Subtle paving around buildings avoids a single uninterrupted beige ground.
  for(const lot of cityLayout().lots.filter(l=>l.polygon)) {
    ctx.fillStyle=lot.illustrative ? '#E2D2CD' : '#F4EAE6';ctx.beginPath();
    lot.polygon.forEach(([x,z],i)=>{const px=lot.x+(x-lot.x)*1.12,pz=lot.z+(z-lot.z)*1.12;i?ctx.lineTo(toPx(px),toPx(pz)):ctx.moveTo(toPx(px),toPx(pz));});ctx.closePath();ctx.fill();
  }
  // The same georeferenced polylines are used by the SVG map.
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  for (const border of [true, false]) for (const road of GEODATA.streets) {
    ctx.strokeStyle = border ? "#FBF5F2" : road.main ? "#C2B8BD" : "#D3CACD";
    ctx.lineWidth = len(road.width + (border ? 0.18 : 0)); ctx.beginPath();
    road.points.forEach(([x,z],i) => i ? ctx.lineTo(toPx(x),toPx(z)) : ctx.moveTo(toPx(x),toPx(z))); ctx.stroke();
  }
  const texture = new THREE.CanvasTexture(c); texture.colorSpace = THREE.SRGBColorSpace; texture.anisotropy = 8;
  return texture;
}

function brickTexture() {
  const c = document.createElement("canvas"); c.width = c.height = 256;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#B99785"; ctx.fillRect(0, 0, 256, 256);
  const colors = ["#985B46", "#A76B52", "#B4775A", "#885441", "#BA8065"];
  for (let row = 0; row < 16; row++) for (let col = -1; col < 9; col++) {
    ctx.fillStyle = colors[((row * 7 + col * 3) % 5 + 5) % 5];
    ctx.fillRect(col * 32 + (row % 2) * 16 + 1, row * 16 + 1, 30, 14);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function billboardTexture(brand, color, alternate = false) {
  const c = document.createElement("canvas"); c.width = 512; c.height = 320;
  const ctx = c.getContext("2d");
  ctx.fillStyle = alternate ? "#EBD95D" : "#222D35"; ctx.fillRect(0, 0, 512, 320);
  ctx.fillStyle = alternate ? "#263C37" : color;
  ctx.beginPath(); ctx.arc(410, 125, 120, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = alternate ? "#263C37" : "#FFF4DD";
  ctx.font = "500 22px sans-serif"; ctx.fillText("SEONGSU / POP-UP CULTURE", 28, 40);
  ctx.font = "900 66px sans-serif"; ctx.fillText(alternate ? "MEET HERE." : "WHAT’S NEXT?", 26, 144, 460);
  ctx.font = "600 32px sans-serif"; ctx.fillText(brand, 28, 225, 440);
  ctx.font = "400 18px sans-serif"; ctx.fillText("SEOUL  •  OPEN YOUR NEXT CHAPTER", 28, 285);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function glowTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 64);
  g.addColorStop(0, "rgba(255,196,120,0.9)");
  g.addColorStop(0.5, "rgba(255,170,90,0.28)");
  g.addColorStop(1, "rgba(255,160,80,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

function signTexture(text, bg, fg = "#fff") {
  const c = document.createElement("canvas");
  c.width = 512; c.height = 128;
  const ctx = c.getContext("2d");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 128);
  ctx.fillStyle = fg;
  ctx.font = `700 64px "Pretendard Variable", Pretendard, -apple-system, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  let size = 64;
  while (ctx.measureText(text).width > 460 && size > 28) { size -= 4; ctx.font = `700 ${size}px "Pretendard Variable", Pretendard, sans-serif`; }
  ctx.fillText(text, 256, 68);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const isLight = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114 > 186;
};
export const popupColor = (p) => (isLight(p.sign) ? CATEGORY_COLORS[p.category] : p.sign);

// 정적 건물의 몸통·띠·창을 인스턴스로 모은다.
class Batch {
  constructor(geo, material, cap, { colored = false, cast = true } = {}) {
    this.mesh = new THREE.InstancedMesh(geo, material, cap);
    this.mesh.castShadow = cast;
    this.mesh.receiveShadow = true;
    this.n = 0;
    this.colored = colored;
    this.m = new THREE.Matrix4();
    this.q = new THREE.Quaternion();
    this.c = new THREE.Color();
  }
  add(x, y, z, sx, sy, sz, color) {
    if (this.n >= this.mesh.instanceMatrix.count) return;
    this.m.compose(new THREE.Vector3(x, y, z), this.q, new THREE.Vector3(sx, sy, sz));
    this.mesh.setMatrixAt(this.n, this.m);
    if (this.colored) this.mesh.setColorAt(this.n, this.c.set(color));
    this.n++;
  }
  done() {
    this.mesh.count = this.n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    return this.mesh;
  }
}

// 사각 건물 네 면에 창을 붙인다. 면 바깥으로 0.02만 내밀어 깜빡임(z-fighting)을 막는다.
function eachWindow(w, d, floors, rng, cb, { skipFace, startFloor = 0 } = {}) {
  const faces = [
    { nx: 0, nz: 1, len: w }, { nx: 0, nz: -1, len: w },
    { nx: 1, nz: 0, len: d }, { nx: -1, nz: 0, len: d },
  ];
  for (const f of faces) {
    if (skipFace && f.nx === skipFace[0] && f.nz === skipFace[1]) continue;
    const n = Math.max(1, Math.floor((f.len - 0.35) / 0.82));
    for (let fl = startFloor; fl < floors; fl++) {
      for (let i = 0; i < n; i++) {
        const along = -f.len / 2 + ((i + 0.5) * f.len) / n;
        const y = fl * FH + FH * 0.55;
        const px = f.nx ? f.nx * (w / 2 + 0.02) : along;
        const pz = f.nz ? f.nz * (d / 2 + 0.02) : along;
        cb(px, y, pz, f.nx !== 0, rng());
      }
    }
  }
}

// 값이 똑같은 재질을 하나로 모은다 (그리기 묶음 수를 줄이기 위함). 텍스처·셰이더 수정이 있는 재질은 참조가 같을 때만 같은 것으로 본다.
const fnIds = new WeakMap(); let fnSeq = 0;
const refId = (v) => (v == null ? "" : typeof v === "object" || typeof v === "function" ? (fnIds.has(v) || fnIds.set(v, ++fnSeq), fnIds.get(v)) : v);
function materialKey(m) {
  const c = (x) => (x?.isColor ? x.getHexString() : "");
  const r = (x) => (typeof x === "number" ? Math.round(x * 1e4) : "");
  return [m.type, c(m.color), c(m.emissive), r(m.emissiveIntensity), r(m.roughness), r(m.metalness), r(m.opacity), m.transparent, m.side, m.depthWrite, m.depthTest,
    m.vertexColors, m.flatShading, m.toneMapped, r(m.alphaTest), m.polygonOffset, r(m.polygonOffsetFactor), r(m.envMapIntensity), m.blending,
    refId(m.map), refId(m.emissiveMap), refId(m.envMap), refId(m.normalMap), refId(m.roughnessMap), refId(m.alphaMap), refId(m.onBeforeCompile),
    m.customProgramCacheKey?.() ?? ""].join("|");
}
function shareMaterials(roots) {
  const canon = new Map();
  for (const root of roots) root.traverse((o) => {
    if (!o.isMesh || Array.isArray(o.material) || o.isInstancedMesh) return;
    const k = materialKey(o.material);
    const c = canon.get(k);
    if (c) o.material = c; else canon.set(k, o.material);
  });
}

export function buildCity(stage) {
  const { lots } = cityLayout();
  const group = new THREE.Group();
  stage.scene.add(group);
  const lights = addStudioLights(stage.scene, 34, { look: "city" });
  // Art-directed early-afternoon daylight: high neutral sun, soft cool fill.
  // 해 질 녘: 낮게 깔린 금빛 햇살이 왼쪽에서 들어와 그림자가 길다.
  lights.sun.position.set(-24,36,15.5); // 고도 약 51° — 그림자는 건물 높이보다 조금 짧게 (방향은 그대로)
  lights.sun.shadow.radius=3;lights.sun.shadow.normalBias=.006;
  lights.sun.shadow.mapSize.setScalar(quality.settings.shadowSize);
  Object.assign(lights.sun.shadow.camera,{left:-19,right:19,top:19,bottom:-19});lights.sun.shadow.camera.updateProjectionMatrix();
  lights.fill.color.set('#BFD3FF'); // 해 반대편에서 들어오는 차가운 하늘빛 보조광 (따뜻한 해와 색 대비)
  stage.enablePostFX?.({ strength: .7, radius: .5, threshold: 1.0 }); // 블룸 + 색보정
  const rng = mulberry32(7);

  // 받침
  const top = new THREE.Mesh(new THREE.CircleGeometry(RIM, 160), new THREE.MeshStandardMaterial({ map: groundTexture(), roughness: 0.95 }));
  top.rotation.x = -Math.PI / 2;
  top.receiveShadow = true;
  group.add(top);
  const side = new THREE.Mesh(new THREE.CylinderGeometry(RIM, RIM, 0.65, 160, 1, true), mat("#E5D3CE", { rough: 0.95 }));
  side.position.y = -0.325;
  group.add(side);
  const band = new THREE.Mesh(new THREE.CylinderGeometry(RIM + 0.01, RIM + 0.01, 0.16, 160, 1, true), mat("#F7EDEA", { rough: 0.9 }));
  band.position.y = -0.08;
  group.add(band);
  const base = new THREE.Mesh(new THREE.CircleGeometry(RIM, 96), mat("#2E2A27"));
  base.rotation.x = Math.PI / 2;
  base.position.y = -0.65;
  group.add(base);
  const shadow = contactShadow(RIM * 2, RIM * 2, { opacity: 0.23, round: true, spread: 1.3 });
  shadow.position.set(0, -0.67, 1.2);
  group.add(shadow);

  const popups = new Map(), pickables = [], architectures = [];
  const billboards = [];
  for (const lot of lots.filter(l=>l.polygon)) {
    const popup=POPUPS.find(p=>p.id===lot.popupId);
    const entry=buildArchitecture(lot,popup,popup?popupColor(popup):null);
    group.add(entry.group);architectures.push(entry);
    if(popup){popups.set(popup.id,entry);pickables.push(entry.group);}
  }

  group.add(buildRooftopUnits(architectures.flatMap(a=>a.acSpots||[])));
  const infrastructure = addInfrastructure(group,lots,R);
  // 건물·도로를 재질별로 합쳐 그리기 횟수를 수만 번 → 수백 번으로 줄인다 (모양·색은 그대로).
  let mergedAway = 0;
  for (const a of architectures) mergedAway += mergeStatic(a.group);
  mergedAway += mergeStatic(infrastructure);
  // 일반 건물은 건물마다 창문 재질을 따로 만들지만 값이 같은 경우가 많다. 낮 상태로 한 번 맞춘 뒤 같은 값끼리 재질을 공유시킨다.
  // (일반 건물은 호버가 없어 밤낮 변화 공식도 같으므로, 지금 값이 같으면 앞으로도 계속 같다.)
  for (const a of architectures) a._tick(1, 0); // 값이 같아지는지만 보면 되므로 밤 정도는 아무 값이나 같게 넣으면 된다
  shareMaterials(architectures.filter(a => !a.id).map(a => a.group));
  // 움직이지 않는 일반 건물끼리도 같은 재질이면 도시 전체에서 한 번 더 묶는다. 팝업 건물은 호버 때 들썩이므로 따로 둔다.
  for (const a of popups.values()) a.group.userData.noMerge = true;
  mergedAway += mergeStatic(group);
  for (const a of popups.values()) delete a.group.userData.noMerge;
  // Exit and stop coordinates follow the source map; structures are simplified.
  const landmarkLabels = [];
  const streetGlass = mat("#A7CBCB", { transparent: true, opacity: 0.58, rough: 0.2 });
  for (const lot of lots.filter(l => l.landmark === "station")) {
    const g = new THREE.Group(); g.position.set(lot.x, 0, lot.z);
    g.rotation.y = Math.atan2(lot.face[0], lot.face[1]); group.add(g);
    const w = 0.55;
    const d = 0.85;
    g.scale.set(1, 0.5, 1);
    const part = (ww, hh, dd, x, y, z, material) => {
      const m = box(ww, hh, dd, typeof material === "string" ? mat(material) : material);
      m.position.set(x, y, z); g.add(m); return m;
    };
    const panel = (text, color, ww, hh, x, y, z) => {
      const map = signTexture(text, color);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(ww, hh), new THREE.MeshStandardMaterial({ map, emissiveMap: map, emissive: "#ffffff", emissiveIntensity: 0.45, side: THREE.DoubleSide }));
      m.position.set(x, y, z); g.add(m);
    };
    if (lot.landmark === "station") {
      // Elevated stairs and hall are constructed together in infrastructure.js.
    }
    const el = document.createElement("span");
    el.className = "bx-transit-label";
    el.textContent = lot.landmark === "station" ? `② 성수역 ${lot.ref}번 출구` : `BUS ${lot.name}`;
    stage.labels.add(`transit-${lot.landmark}-${lot.x}-${lot.z}`, el, (lot.landmark === "station" ? infrastructure.userData.exitAnchors.get(lot.ref) : new THREE.Vector3(lot.x, .95, lot.z)), { priority: lot.landmark === "station" ? 4 : 2 });
    landmarkLabels.push(`transit-${lot.landmark}-${lot.x}-${lot.z}`);
  }

  // 낮/밤 — 목표값만 바꾸고 프레임마다 부드럽게 따라간다 (약 450ms)
  let night = 0, nightT = 0;
  const C = {
    hemiSky: [new THREE.Color("#D6E4FF"), new THREE.Color("#8E9BD0")],
    hemiGround: [new THREE.Color("#F6D3CC"), new THREE.Color("#2A2D45")],
    sun: [new THREE.Color("#FFDDBA"), new THREE.Color("#AFC0FF")],
  };
  // 햇빛을 덜 진한 살구색으로 두고 노출을 조금 올려 흰 벽이 베이지로 눌리지 않게 한다.
  // 필름 톤매핑 — 하이라이트가 부드럽게 말려서 대비와 색감이 살아난다. (블룸 사용 시 OutputPass가 이 값을 읽는다)
  stage.renderer.toneMapping = THREE.ACESFilmicToneMapping;
  // 낮(=황혼) 상태에서도 창문·가로등은 이미 켜져 있고, 밤으로 갈수록 더 밝아진다.
  const DUSK_GLOW = 0.7;
  const glowOf = (n) => lerp(DUSK_GLOW, 1, n);
  // 창문은 낮에 은은하게 — 가로등(DUSK_GLOW)과 따로 두고, 밤(n=1)에는 원래 세기 그대로.
  const WINDOW_DUSK = 0.3;
  const windowGlowOf = (n) => lerp(WINDOW_DUSK, 1, n);
  const applyNight = (n) => {
    stage.renderer.toneMappingExposure = lerp(1.06, 1.05, n);
    infrastructure.userData.updateNight?.(glowOf(n));
    if (stage.post) stage.post.bloom.strength = lerp(.7, .85, n);
    // 해 질 녘은 라벤더빛 하늘이 그늘을 부드럽게 채우고, 밤은 확실히 어둡게 눌러 불빛이 드러나게.
    lights.hemi.intensity = lerp(1.28, 0.26, n);
    lights.hemi.color.lerpColors(C.hemiSky[0], C.hemiSky[1], n);
    lights.hemi.groundColor.lerpColors(C.hemiGround[0], C.hemiGround[1], n);
    lights.sun.intensity = lerp(2.05, 0.22, n);
    lights.sun.color.lerpColors(C.sun[0], C.sun[1], n);
    lights.fill.intensity = lerp(.6, 0.08, n);
  };
  applyNight(0);

  let campaignTime = 0, campaignFrame = -1;
  const update = (dt) => {
    if (!reducedMotion()) campaignTime += dt;
    const frame = Math.floor(campaignTime / 4);
    if (frame !== campaignFrame) {
      campaignFrame = frame;
      for (const b of billboards) {
        const t = b.maps[(frame + b.phase) % 2];
        b.material.map = t; b.material.emissiveMap = t;
      }
    }
    const snap = reducedMotion();
    const k = snap ? 1 : 1 - Math.exp(-dt / 0.065); // 약 200ms에 대부분 도달
    const kn = snap ? 1 : 1 - Math.exp(-dt / 0.14); // 약 450ms
    if (Math.abs(night - nightT) > 1e-3) { night = lerp(night, nightT, kn); applyNight(night); } else if (night !== nightT) { night = nightT; applyNight(night); }
    for (const p of architectures) p._tick(k, windowGlowOf(night));
    // 그림자는 고정해 두고, 팝업 건물이 들썩일 때만 다시 그린다.
    for (const p of popupEntries) { const y = p.group.position.y; if (Math.abs(y - (p._shadowY ?? 0)) > 1e-4) { p._shadowY = y; stage.invalidateShadows?.(); } }
  };
  stage.frameHooks.add(update);
  const popupEntries = [...popups.values()];
  stage.freezeShadows?.();

  return {
    group, popups, pickables, lots, mergedAway,
    setTimeOfDay(t) { nightT = t; },
    pick(e) {
      const hit = stage.pick(pickables, e);
      return hit ? hit.object.userData.popupId : null;
    },
    dispose() { stage.frameHooks.delete(update); for(const a of architectures)a.dispose(); for (const id of landmarkLabels) stage.labels.remove(id); for (const b of billboards) for (const t of b.maps) t.dispose(); },
  };
}

// ── 썸네일: 팝업마다 작은 가게 정면 모형을 렌더해 대표 이미지 자리에 쓴다 ─────
let thumbRenderer = null;
const thumbCache = new Map();

function tint(hex, amount) {
  const c = new THREE.Color(hex);
  return new THREE.Color("#F4F1EC").lerp(c, amount);
}

export function renderThumbnail(p, { width = 640, height = 440 } = {}) {
  const key=`${p.id}:${width}x${height}`;
  if(thumbCache.has(key))return thumbCache.get(key);
  const lot=cityLayout().lots.find(l=>l.popupId===p.id);
  if(!lot)return '';
  if(!thumbRenderer){
    thumbRenderer=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});
    thumbRenderer.outputColorSpace=THREE.SRGBColorSpace;thumbRenderer.shadowMap.enabled=true;
    thumbRenderer.shadowMap.type=THREE.PCFSoftShadowMap;thumbRenderer.setPixelRatio(1);
    thumbRenderer.toneMapping=THREE.LinearToneMapping;thumbRenderer.toneMappingExposure=1.24;
  }
  thumbRenderer.setSize(width,height,false);
  const scene=new THREE.Scene();scene.background=tint(CATEGORY_COLORS[p.category]||popupColor(p),.08);
  const model=buildArchitecture(lot,p,popupColor(p));model.group.position.set(0,0,0);model._tick(1,0);model.group.position.set(0,0,0);scene.add(model.group);
  const span=Math.max(6,lot.w,lot.d,model.height)*2;
  const thumbLights=addStudioLights(scene,span,{look:"city"});
  thumbLights.sun.position.set(-span*.47,span*1.62,span*.7);thumbLights.sun.color.set('#FFD2AE');thumbLights.sun.intensity=2.15;
  thumbLights.hemi.color.set('#F1E4F2');thumbLights.hemi.groundColor.set('#F3DBD3');thumbLights.hemi.intensity=.98;thumbLights.fill.color.set('#DFE8ED');thumbLights.fill.intensity=.28;
  const tile=box(lot.w+.3,.08,lot.d+.3,mat('#EBDCD6'),{cast:false});tile.position.y=-.04;scene.add(tile);
  const bounds=new THREE.Box3().setFromObject(model.group),center=bounds.getCenter(new THREE.Vector3()),size=bounds.getSize(new THREE.Vector3());
  const aspect=width/height,viewH=Math.max(size.y*1.5,Math.hypot(size.x,size.z)*.85,Math.hypot(size.x,size.z)/aspect*1.4);
  const camera=new THREE.OrthographicCamera(-viewH*aspect/2,viewH*aspect/2,viewH/2,-viewH/2,.01,200);
  const face=lot.face||[0,1];camera.position.copy(center).add(new THREE.Vector3(face[0]+face[1]*.8,.7,face[1]-face[0]*.8).normalize().multiplyScalar(25));camera.lookAt(center);
  thumbRenderer.render(scene,camera);const url=thumbRenderer.domElement.toDataURL('image/jpeg',.9);
  model.dispose();scene.traverse(o=>o.geometry?.dispose());thumbCache.set(key,url);return url;
}
