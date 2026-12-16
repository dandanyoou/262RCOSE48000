import { buildImportedBuilding } from "./imported-buildings.js";
import { reducedMotion } from "./ui.js";
import { THREE, box, mat } from './miniature.js';

// Stable avalanche hash avoids neighboring OSM IDs receiving identical facades.
export function buildingSeed(id) {
  let h = 2166136261;
  for (const c of String(id)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h ^= h >>> 16; h = Math.imul(h, 0x7feb352d); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}
export function inside(point, polygon) {
  let yes = false;
  for (let i=0,j=polygon.length-1;i<polygon.length;j=i++) {
    const a=polygon[i],b=polygon[j];
    if ((a[1]>point[1]) !== (b[1]>point[1]) && point[0] < (b[0]-a[0])*(point[1]-a[1])/(b[1]-a[1])+a[0]) yes=!yes;
  }
  return yes;
}
let reflectionEnvironment=null;
function glassEnvironment() {
  if(reflectionEnvironment)return reflectionEnvironment;
  const c=document.createElement('canvas');c.width=512;c.height=256;
  const ctx=c.getContext('2d'),gradient=ctx.createLinearGradient(0,0,0,256);
  // 해 질 녘 하늘: 위는 맑은 파랑, 지평선 쪽은 복숭아·분홍 노을.
  gradient.addColorStop(0,'#5F8EE6');gradient.addColorStop(.25,'#8FB4F2');gradient.addColorStop(.42,'#C6D6F6');gradient.addColorStop(.49,'#FFE3D2');gradient.addColorStop(.55,'#F8C9D8');gradient.addColorStop(.68,'#B7C6F4');gradient.addColorStop(.85,'#86AEEE');gradient.addColorStop(1,'#5F8BDD');
  ctx.fillStyle=gradient;ctx.fillRect(0,0,512,256);
  const glow=ctx.createRadialGradient(95,103,1,95,103,100);glow.addColorStop(0,'rgba(255,247,230,.95)');glow.addColorStop(1,'rgba(255,247,230,0)');ctx.fillStyle=glow;ctx.fillRect(0,0,512,256);
  ctx.fillStyle='rgba(255,255,255,.28)';ctx.fillRect(320,25,24,140);ctx.fillRect(355,20,9,140);
  // 벽면마다 다른 빛줄기가 비치도록 아래 반구에도 밝은 띠를 흩뿌린다.
  ctx.fillStyle='rgba(255,255,255,.24)';[[40,132,30,92],[150,128,12,100],[250,140,40,88],[420,130,26,100],[480,138,10,94]].forEach(r=>ctx.fillRect(...r));
  ctx.fillStyle='rgba(255,214,190,.34)';[[200,130,16,100],[380,134,22,96],[10,136,14,90]].forEach(r=>ctx.fillRect(...r));
  reflectionEnvironment=new THREE.CanvasTexture(c);reflectionEnvironment.colorSpace=THREE.SRGBColorSpace;
  reflectionEnvironment.mapping=THREE.EquirectangularReflectionMapping;return reflectionEnvironment;
}

const GLASS_ENV=0.9;
// 유리 한 장(공용 재질) + 월드 높이에 따라 부드럽게 변하는 색: 낮은 곳은 연한 하늘빛, 높을수록 짙은 파랑.
const glassMat=new THREE.MeshPhysicalMaterial({color:'#ffffff',roughness:.3,metalness:0,specularIntensity:.25,clearcoat:.35,clearcoatRoughness:.2,envMap:glassEnvironment(),envMapIntensity:GLASS_ENV,emissive:new THREE.Color('#FFCB8A'),emissiveIntensity:0});
const glassSky={value:1}; // 낮=1, 밤=0 — 하늘빛 자체발광(반사된 하늘 느낌)
glassMat.onBeforeCompile=(sh)=>{
  sh.uniforms.uSkyGlow=glassSky;
  sh.vertexShader=sh.vertexShader
    .replace('#include <common>','#include <common>\nvarying float vGlassY;')
    .replace('#include <begin_vertex>','#include <begin_vertex>\nvGlassY=(modelMatrix*vec4(transformed,1.0)).y;');
  sh.fragmentShader=sh.fragmentShader
    .replace('#include <common>','#include <common>\nvarying float vGlassY;\nuniform float uSkyGlow;')
    .replace('#include <emissivemap_fragment>','#include <emissivemap_fragment>\ntotalEmissiveRadiance+=mix(vec3(0.20,0.32,0.55),vec3(0.07,0.24,0.62),smoothstep(0.0,7.0,vGlassY))*uSkyGlow*0.5;\ntotalEmissiveRadiance+=vec3(0.30,0.11,0.08)*mix(1.0,0.35,smoothstep(0.0,7.0,vGlassY))*uSkyGlow;')
    .replace('#include <color_fragment>','#include <color_fragment>\ndiffuseColor.rgb*=mix(vec3(0.17,0.45,0.93),vec3(0.04,0.20,0.81),smoothstep(0.0,7.0,vGlassY));');
};
const GLASS_BUCKETS=[glassMat];
const glassBucket=()=>glassMat;

// 옥상 실외기: buildArchitecture가 모은 자리(acSpots)를 도시 전체에서 인스턴스 두 개로 그린다.
export function buildRooftopUnits(spots) {
  const g=new THREE.Group(),m4=new THREE.Matrix4(),q=new THREE.Quaternion(),one=new THREE.Vector3(1,1,1),up=new THREE.Vector3(0,1,0);
  const body=new THREE.InstancedMesh(new THREE.BoxGeometry(.2,.12,.15),mat('#F2EFEC',{rough:.6}),spots.length);
  const fan=new THREE.InstancedMesh(new THREE.CylinderGeometry(.05,.05,.006,14),mat('#6A6C78',{rough:.5}),spots.length);
  spots.forEach(([x,y,z,r],i)=>{q.setFromAxisAngle(up,r);body.setMatrixAt(i,m4.compose(new THREE.Vector3(x,y+.06,z),q,one));fan.setMatrixAt(i,m4.compose(new THREE.Vector3(x,y+.123,z),q,one));});
  body.castShadow=body.receiveShadow=true;g.add(body,fan);return g;
}

export function buildArchitecture(lot, popup, accent) {
  if(lot.assetArchetype){const imported=buildImportedBuilding(lot,popup);if(imported)return imported;}
  const g=new THREE.Group();g.position.set(lot.x,0,lot.z);
  // Small inset prevents shared parcel edges and eaves from intersecting.
  const poly=lot.polygon.map(([x,z])=>[(x-lot.x)*.975,(z-lot.z)*.975]);
  const shape=new THREE.Shape();poly.forEach(([x,z],i)=>i?shape.lineTo(x,-z):shape.moveTo(x,-z));shape.closePath();
  const seed=buildingSeed(lot.osmId),style=Math.floor(seed*6);
  const levels=Number(lot.tags['building:levels']);
  const floors=levels>0?Math.min(35,levels):2+Math.floor(buildingSeed(lot.osmId+'height')*4);
  const H=parseFloat(lot.tags.height)/12 || floors*.29;
  // 성수 골목: 붉은 벽돌, 분홍빛 흰 미장, 크림 타일 빌라, 남색 철제 공장, 라벤더 회색 콘크리트.
  const colors=['#B65E47','#EEDFDA','#F5E8D9','#777C90','#D3CAD5','#D3E4EA'];
  // 진한 철제 공장 외벽은 실제 성수에서도 드문 편이라 style 3 중 약 1/5만(전체 약 3~4%) 남기고, 나머지는 따뜻한 회색 미장으로.
  const dark=style===3&&buildingSeed(lot.osmId+':dark')<.2;
  const glazed=style===5||(floors>=9&&buildingSeed(lot.osmId+':curtainwall')<.15); // 고층 중 일부(약 15%)만 유리 커튼월 — 비율은 이 숫자로 조절
  const facade=glazed ? new THREE.MeshPhysicalMaterial({color:'#BBD3EA',roughness:.3,metalness:0,transmission:.25,transparent:true,opacity:.2,depthWrite:false,side:THREE.FrontSide}) : mat(style===3&&!dark?'#DCD2CB':colors[style],{rough:.86});
  const paneColors=glazed?['#8FB2DE','#9BBBE2','#A9C4E6','#95B6E0','#B3CAE8','#8AAED9','#BCCFEA','#A1BEE2']:['#93B1D2','#9EB9D8','#AAC2DD','#97B4D4','#88A8CB'];
  const panes=paneColors.map((color,i)=>new THREE.MeshPhysicalMaterial({color,roughness:.2+i%3*.025,metalness:0,clearcoat:.95,clearcoatRoughness:.12,envMap:glassEnvironment(),envMapIntensity:.75+(i%3)*.08,transmission:glazed?.07:0,transparent:glazed,opacity:glazed?.96:1,thickness:.035,emissive:'#F6C995',emissiveIntensity:0}));
  // Physical specular response: no painted, position-based color gradient.
  // 통창 유리는 모듈 공용 GLASS_BUCKETS(층 높이별 그라데이션)를 쓴다.
  const warmPane=new THREE.MeshStandardMaterial({color:'#E8CFA8',roughness:.35,emissive:'#FFC784',emissiveIntensity:.16});
  const prism=(height,y,material)=>{
    const m=new THREE.Mesh(new THREE.ExtrudeGeometry(shape,{depth:height,bevelEnabled:true,bevelThickness:.008,bevelSize:.01,bevelSegments:2,steps:1}),material);
    m.rotation.x=-Math.PI/2;m.position.y=y;m.castShadow=m.receiveShadow=true;g.add(m);return m;
  };
  const shell=prism(H,0,facade);
  if(glazed){
    shell.castShadow=true;
    for(let fl=0;fl<floors;fl++) {
      const slab=prism(.025,fl*H/floors,mat('#DCD9D2'));slab.scale.set(.94,.94,1);slab.castShadow=false;
    }
    const core=box(Math.min(.35,lot.w*.2),H,Math.min(.35,lot.d*.2),mat('#D6D3CC'));
    core.position.y=H/2;g.add(core);
  }
  // 평지붕은 회색 슬래브, 낮은 빌라 일부는 서울 옥상 특유의 초록 방수 페인트.
  prism(.045,H,mat(glazed?'#C6D6F0':(style===1||style===4)&&floors<=6?'#8DB89D':'#CFC8C8'));
  const win=new THREE.MeshStandardMaterial({color:glazed?'#C3D6EC':'#97B3D3',roughness:.3,metalness:.12,emissive:'#FFD59B',emissiveIntensity:.08});
  const trim=mat(glazed?'#F4F1F1':style===0?'#F3E7DD':style===1?'#FAF4F2':dark?'#5E6276':'#FBF6F1');
  const winding=Math.sign(poly.reduce((v,a,i)=>{const b=poly[(i+1)%poly.length];return v+a[0]*b[1]-b[0]*a[1];},0))||1;
  const flatRoof=(lot.tags['roof:shape']||['gabled','flat','flat','sawtooth','barrel','flat'][style])==='flat'||floors>5;
  const parapetMat=mat(glazed?'#D3DEF0':'#E8E1DC');
  let frontage=null;
  const part=(w,h,d,x,y,z,material,angle=0)=>{const m=box(w,h,d,material,{cast:false});m.position.set(x,y,z);m.rotation.y=angle;g.add(m);return m;};
  for(let j=0;j<poly.length;j++) {
    const a=poly[j],b=poly[(j+1)%poly.length],dx=b[0]-a[0],dz=b[1]-a[1],L=Math.hypot(dx,dz);
    if(L<.06)continue;
    const nx=dz/L*winding,nz=-dx/L*winding,angle=-Math.atan2(dz,dx);
    if(!frontage || nx*lot.face[0]+nz*lot.face[1]>frontage.score)frontage={a,b,L,nx,nz,angle,score:nx*lot.face[0]+nz*lot.face[1]};
    const n=Math.max(1,Math.floor(L/(glazed?.27:style===2?.46:.37))),pitch=L/n;
    for(let fl=0;fl<floors;fl++)for(let k=0;k<n;k++) {
      const t=(k+.5)/n,x=a[0]+dx*t+nx*.014,z=a[1]+dz*t+nz*.014;
      const wh=H/floors*(glazed?.91:.54),ww=glazed?pitch*.93:Math.min(pitch*.7,.24),y=(fl+.53)*H/floors;
      const variation=buildingSeed(lot.osmId+':'+j+':'+fl+':'+k);
      const pane=glazed ? glassBucket((fl+.5)/floors) : panes[Math.floor(variation*panes.length)];
      if(!glazed) {
        part(ww+.036,wh+.036,.024,x,y,z,trim,angle);
        part(ww+.008,wh+.008,.012,x+nx*.016,y,z+nz*.016,mat(dark?'#4A4E64':'#F2EDEA'),angle);
      }
      part(ww,wh,.018,x+nx*.027,y,z+nz*.027,pane,angle);
      if(!glazed)part(ww+.035,.025,.035,x,y-wh/2-.018,z,trim,angle);
      if(glazed) {
        const tx=dx/L,tz=dz/L;
        part(.012,H/floors,.026,x+tx*pitch*.48,y,z+tz*pitch*.48,trim,angle);
      } else if(style===2)part(.018,wh,.035,x,y,z,trim,angle);
    }
    for(let f=1;f<=floors;f++) {
      const bandH=glazed?.013:style===0?.014:.024;
      part(L,bandH,.024,(a[0]+b[0])/2+nx*.014,f*H/floors,(a[1]+b[1])/2+nz*.014,trim,angle);
    }
    // Cornices and corner piers give the facade a readable physical silhouette.
    part(L,.055,glazed?.035:.07,(a[0]+b[0])/2+nx*.015,H+.025,(a[1]+b[1])/2+nz*.015,trim,angle);
    if(flatRoof&&!lot.terrace)part(L+.028,.075,.028,(a[0]+b[0])/2-nx*.012,H+.0825,(a[1]+b[1])/2-nz*.012,parapetMat,angle); // 옥상 난간벽
    if(style===0 || style===2) {
      part(.055,H,.065,a[0]+nx*.023,H/2,a[1]+nz*.023,trim,angle);
      if(floors>=3)part(L,.04,.055,(a[0]+b[0])/2+nx*.025,H/floors,(a[1]+b[1])/2+nz*.025,trim,angle);
    }
    // Sparse mortar joints, rather than a stretched texture on the entire roof.
    if(style===0)for(let f=1;f<H/.085;f++)part(L,.006,.008,(a[0]+b[0])/2+nx*.01,f*.085,(a[1]+b[1])/2+nz*.01,mat('#D9AE9C'),angle);
  }
  // Roof profiles are clipped to the exact footprint by constructing the surface
  // over the triangulated building cap. No arbitrary equipment boxes on rooftops.
  const roofKind=lot.tags['roof:shape'] || ['gabled','flat','flat','sawtooth','barrel','flat'][style];
  if(floors<=5 && roofKind!=='flat') {
    // The roof ridge follows the longest surveyed facade, not the world X axis.
    let ridge={length:0,dx:1,dz:0};
    for(let i=0;i<poly.length;i++){const a=poly[i],b=poly[(i+1)%poly.length],L=Math.hypot(b[0]-a[0],b[1]-a[1]);if(L>ridge.length)ridge={length:L,dx:(b[0]-a[0])/L,dz:(b[1]-a[1])/L};}
    const across=poly.map(([x,z])=>-ridge.dz*x+ridge.dx*z),minAcross=Math.min(...across),span=Math.max(.1,Math.max(...across)-minAcross),rise=Math.min(.32,span*.23);
    const triangles=THREE.ShapeUtils.triangulateShape(poly.map(([x,z])=>new THREE.Vector2(x,z)),[]);
    const roofHeight=(x,z)=>{
      const t=Math.max(0,Math.min(1,(-ridge.dz*x+ridge.dx*z-minAcross)/span));
      if(roofKind==='barrel')return rise*Math.sin(Math.PI*t);
      if(roofKind==='sawtooth')return rise*((t*3)%1);
      return rise*(1-Math.abs(t*2-1));
    };
    const positions=[];
    const addTriangle=(a,b,c)=>{for(const p of [a,b,c])positions.push(p[0],H+.055+roofHeight(p[0],p[1]),p[1]);};
    // Subdivision samples roof ridges without any bounding-box overhang.
    const subdivide=(a,b,c,n)=>{if(!n){addTriangle(a,b,c);return;}const mid=(p,q)=>[(p[0]+q[0])/2,(p[1]+q[1])/2];const ab=mid(a,b),bc=mid(b,c),ca=mid(c,a);subdivide(a,ab,ca,n-1);subdivide(ab,b,bc,n-1);subdivide(ca,bc,c,n-1);subdivide(ab,bc,ca,n-1);};
    for(const [a,b,c]of triangles)subdivide(poly[a],poly[b],poly[c],3);
    for(let i=0;i<poly.length;i++) {
      const a=poly[i],b=poly[(i+1)%poly.length];
      for(let k=0;k<12;k++) {
        const p=[a[0]+(b[0]-a[0])*k/12,a[1]+(b[1]-a[1])*k/12],q=[a[0]+(b[0]-a[0])*(k+1)/12,a[1]+(b[1]-a[1])*(k+1)/12];
        const py=H+.055+roofHeight(p[0],p[1]),qy=H+.055+roofHeight(q[0],q[1]);
        positions.push(p[0],H+.045,p[1],q[0],H+.045,q[1],q[0],qy,q[1],p[0],H+.045,p[1],q[0],qy,q[1],p[0],py,p[1]);
      }
    }
    const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geo.computeVertexNormals();
    // 경사지붕 색: 성수 골목에 실제로 섞여 있는 기와·강판 색. 건물마다 고정된 무작위로 고르고 초록은 일부만.
    const ROOF_COLORS=['#B4583F','#C8714A','#8B4A52','#7183A3','#4F8796','#86634F','#8C8F9C','#93B9A2'];
    const roofMat=new THREE.MeshStandardMaterial({color:ROOF_COLORS[Math.floor(buildingSeed(lot.osmId+':roof')*ROOF_COLORS.length)],roughness:.78,side:THREE.DoubleSide});
    const roof=new THREE.Mesh(geo,roofMat);roof.castShadow=roof.receiveShadow=true;g.add(roof);
  }
  // 옥상 설비 — 옥탑(계단실·기계실), 물탱크, 실외기. 모두 건물의 가장 긴 벽을 기준축으로 줄 맞춰 놓는다
  // (지도 X/Z축 기준으로 놓으면 비스듬한 건물 위에서 삐뚤어 보인다). 슬래브 윗면(H+.053)에 바로 앉힌다.
  const acSpots=[];
  if(flatRoof && !lot.terrace && lot.w*lot.d>.5) {
    let ux=1,uz=0,longL=0;
    for(let i=0;i<poly.length;i++){const a=poly[i],b=poly[(i+1)%poly.length],L=Math.hypot(b[0]-a[0],b[1]-a[1]);if(L>longL){longL=L;ux=(b[0]-a[0])/L;uz=(b[1]-a[1])/L;}}
    const roofAngle=-Math.atan2(uz,ux),vx=-uz,vz=ux; // box의 로컬 X=벽 방향(u), 로컬 Z=벽에 수직(v)
    const su=poly.map(([x,z])=>x*ux+z*uz),sv=poly.map(([x,z])=>x*vx+z*vz);
    const u0=Math.min(...su),u1=Math.max(...su),v0=Math.min(...sv),v1=Math.max(...sv);
    const onRoof=(fu,fv)=>{const s=(u0+u1)/2+fu*(u1-u0),t=(v0+v1)/2+fv*(v1-v0);return [s*ux+t*vx,s*uz+t*vz];}; // 건물 축 기준 -.5~.5 비율 → 로컬 좌표
    const fits=(x,z,hw,hd)=>[[-hw,-hd],[hw,-hd],[-hw,hd],[hw,hd]].every(([a,b])=>inside([x+a*ux+b*vx,z+a*uz+b*vz],poly));
    const used=[],free=(x,z,r)=>used.every(([px,pz,pr])=>Math.hypot(px-x,pz-z)>pr+r);
    const roofTop=H+.053,r1=buildingSeed(lot.osmId+':pent'),r2=buildingSeed(lot.osmId+':tank');
    if(floors>=3 && r1<.7) {
      const pw=Math.min(.36,(u1-u0)*.22),pd=Math.min(.28,(v1-v0)*.22),ph=.12+r1*.07;
      const cands=[[.24,-.2],[-.24,.2],[0,0],[.24,.2],[-.24,-.2]];
      for(let k=0;k<cands.length;k++) {
        const [x,z]=onRoof(...cands[(k+Math.floor(seed*5))%5]);
        if(!fits(x,z,pw/2+.03,pd/2+.03))continue;
        const body=box(pw,ph,pd,mat(glazed?'#E6ECF6':'#F1ECE8'));body.position.set(x,roofTop+ph/2,z);body.rotation.y=roofAngle;g.add(body);
        const cap=box(pw+.03,.018,pd+.03,mat('#CFC9C6'));cap.position.set(0,ph/2+.009,0);body.add(cap);
        const door=box(pw*.3,ph*.62,.012,mat('#5E6275'),{cast:false});door.position.set(0,-ph/2+ph*.31,pd/2+.006);body.add(door);
        used.push([x,z,Math.hypot(pw,pd)/2]);break;
      }
    }
    if(r2<.4) {
      for(const c of [[-.28,-.24],[.28,.24],[-.28,.24],[.28,-.24]]) {
        const [x,z]=onRoof(...c);
        if(!fits(x,z,.08,.08)||!free(x,z,.09))continue;
        const base=box(.12,.02,.12,mat('#6E7078'));base.position.set(x,roofTop+.01,z);base.rotation.y=roofAngle;g.add(base);
        const tank=new THREE.Mesh(new THREE.CylinderGeometry(.055,.055,.1,18),mat('#DCE9F2',{rough:.5}));tank.position.set(x,roofTop+.07,z);tank.castShadow=tank.receiveShadow=true;g.add(tank);
        const lid=new THREE.Mesh(new THREE.CylinderGeometry(.045,.055,.014,18),mat('#B9C9D6',{rough:.5}));lid.position.set(x,roofTop+.127,z);g.add(lid);
        used.push([x,z,.09]);break;
      }
    }
    // 실외기는 도시 전체를 인스턴스 한 번으로 그리도록 자리만 모은다(팝업 건물은 마우스를 올리면 떠오르므로 제외).
    if(!popup) {
      const count=1+Math.floor(buildingSeed(lot.osmId+':ac')*4);
      const spots=[[-.3,.26],[-.12,.26],[.3,-.26],[.12,-.26]];
      for(let k=0;k<spots.length&&acSpots.length<count;k++) {
        const [x,z]=onRoof(...spots[(k+Math.floor(seed*4))%4]);
        if(!fits(x,z,.12,.09)||!free(x,z,.11))continue;
        acSpots.push([lot.x+x,roofTop,lot.z+z,roofAngle]);used.push([x,z,.11]);
      }
    }
  }
  // Furnished terraces only on flat roofs, with every footprint sample inside.
  if(lot.terrace && (roofKind==='flat' || floors>5)) {
    for(let i=0;i<poly.length;i++) {
      const a=poly[i],b=poly[(i+1)%poly.length],dx=b[0]-a[0],dz=b[1]-a[1],L=Math.hypot(dx,dz);
      const nx=dz/L*winding,nz=-dx/L*winding,angle=-Math.atan2(dz,dx);
      for(const y of [H+.12,H+.24])part(L,.014,.014,(a[0]+b[0])/2-nx*.025,y,(a[1]+b[1])/2-nz*.025,mat('#3A3E42'),angle);
      const n=Math.ceil(L/.25);for(let k=0;k<=n;k++)part(.012,.2,.012,a[0]+dx*k/n-nx*.025,H+.14,a[1]+dz*k/n-nz*.025,mat('#3A3E42'));
    }
    let longest={length:0,angle:0};
    for(let i=0;i<poly.length;i++){const a=poly[i],b=poly[(i+1)%poly.length],length=Math.hypot(b[0]-a[0],b[1]-a[1]);if(length>longest.length)longest={length,angle:Math.atan2(b[1]-a[1],b[0]-a[0])};}
    const ca=Math.cos(longest.angle),sa=Math.sin(longest.angle);
    const fits=(x,z,w,d)=>{for(let i=0;i<=4;i++)for(let j=0;j<=4;j++){const px=x+(i/4-.5)*w,pz=z+(j/4-.5)*d;if(!inside([ca*px-sa*pz,sa*px+ca*pz],poly))return false;}return true;};
    const deckGroup=new THREE.Group();deckGroup.rotation.y=-longest.angle;g.add(deckGroup);
    const terracePart=(w,h,d,x,y,z,material)=>{const m=box(w,h,d,material,{cast:false});m.position.set(x,y,z);deckGroup.add(m);return m;};
    const rw=Math.min(lot.w*.58,1.1),rd=Math.min(lot.d*.58,1.1);
    if(fits(0,0,rw,rd)) {
      terracePart(rw,.025,rd,0,H+.065,0,mat('#D6B188'));
      for(let x=-rw/2+.035;x<rw/2;x+=.065)terracePart(.005,.004,rd,x,H+.08,0,mat('#BE9A74'));
      // Compact cafe table and four chairs read as usable space, not equipment.
      const table=new THREE.Mesh(new THREE.CylinderGeometry(.09,.09,.025,16),mat('#F6EFE2'));table.position.set(0,H+.22,0);deckGroup.add(table);
      terracePart(.018,.13,.018,0,H+.14,0,mat('#3A3E42'));
      for(const [x,z] of [[-.16,0],[.16,0],[0,-.16],[0,.16]])if(fits(x,z,.1,.1)) {
        terracePart(.085,.025,.085,x,H+.14,z,mat('#F0DCBC'));
        terracePart(.014,.07,.014,x,H+.105,z,mat('#3A3E42'));
        terracePart(.085,.085,.014,x,H+.19,z-.04,mat('#F0DCBC'));
      }
      for(const x of [-rw*.38,rw*.38])if(fits(x,rd*.35,.14,.16)) {
        terracePart(.14,.09,.16,x,H+.115,rd*.35,mat('#B5AFA5'));
        const shrub=new THREE.Mesh(new THREE.IcosahedronGeometry(.095,1),mat('#6A9656'));shrub.position.set(x,H+.23,rd*.35);deckGroup.add(shrub);
      }
    }
  }
  if(frontage && lot.illustrative) {
    const {a,b,L,nx,nz,angle}=frontage,x=(a[0]+b[0])/2,z=(a[1]+b[1])/2;
    const ww=L*.72,accent=mat(['#3D7253','#B9593A','#33485E','#D6A64F'][Math.floor(seed*4)]);
    part(ww,.18,.025,x+nx*.025,.16,z+nz*.025,win,angle);
    part(ww+.04,.045,.13,x+nx*.065,.32,z+nz*.065,accent,angle);
    part(.015,.18,.035,x+nx*.04,.16,z+nz*.04,trim,angle);
  }
  if(frontage && popup) {
    const {a,b,L,nx,nz,angle}=frontage,x=(a[0]+b[0])/2,z=(a[1]+b[1])/2;
    const ww=Math.min(L*.72,1.1);
    part(ww,.045,.18,x+nx*.085,.34,z+nz*.085,mat(accent),angle);
    for(let k=0;k<9;k++) {
      const along=(k-4)*ww/9,tx=(b[0]-a[0])/L,tz=(b[1]-a[1])/L;
      const stripe=mat(k%2===0?'#FFF3DD':accent);
      part(ww/9,.012,.18,x+tx*along+nx*.085,.37,z+tz*along+nz*.085,stripe,angle);
      part(ww/9,.065,.02,x+tx*along+nx*.17,.32,z+tz*along+nz*.17,stripe,angle);
    }
    part(ww*.8,.19,.02,x+nx*.018,.16,z+nz*.018,win,angle);
  }
  if(frontage && (glazed || popup)) {
    const {a,b,L,nx,nz,angle}=frontage,tx=(b[0]-a[0])/L,tz=(b[1]-a[1])/L;
    const x=(a[0]+b[0])/2,z=(a[1]+b[1])/2,ww=Math.min(L*.6,.8);
    const frame=mat('#2F3236'),entryGlass=panes[1];
    part(ww,.29,.035,x+nx*.035,.16,z+nz*.035,frame,angle);
    part(ww*.88,.25,.025,x+nx*.06,.16,z+nz*.06,entryGlass,angle);
    part(.018,.25,.035,x+nx*.08,.16,z+nz*.08,frame,angle);
    const canopyMat=mat(glazed?'#C3D2D7':'#E7E1D6',{rough:.28,transparent:true,opacity:.8});
    part(ww+.08,.024,.18,x+nx*.09,.34,z+nz*.09,canopyMat,angle);
    for(const side of [-1,1]) {
      const px=x+tx*side*ww*.58+nx*.07,pz=z+tz*side*ww*.58+nz*.07;
      // Small entrance planters stay close to the facade.
      part(.075,.065,.075,px,.035,pz,mat('#A8A298'));
      const leaf=new THREE.Mesh(new THREE.IcosahedronGeometry(.055,1),mat('#6A9853'));leaf.position.set(px,.12,pz);g.add(leaf);
    }
  }
  if(lot.companySign && frontage) {
    const {a,b,L,nx,nz,angle}=frontage,tx=(b[0]-a[0])/L,tz=(b[1]-a[1])/L;
    const c=document.createElement('canvas');c.width=768;c.height=128;
    const ctx=c.getContext('2d');ctx.fillStyle='#FFFBEC';ctx.font='600 76px sans-serif';ctx.textAlign='right';ctx.fillText(lot.companySign,750,93);
    const map=new THREE.CanvasTexture(c);map.colorSpace=THREE.SRGBColorSpace;
    const sm=new THREE.MeshStandardMaterial({map,transparent:true,roughness:.45,emissive:'#FFF2D8',emissiveIntensity:.08,depthWrite:false});
    const sign=new THREE.Mesh(new THREE.PlaneGeometry(Math.min(.95,L*.65),.16),sm);
    sign.position.set((a[0]+b[0])/2+tx*L*.13+nx*.052,H-.18,(a[1]+b[1])/2+tz*L*.13+nz*.052);sign.rotation.y=Math.atan2(nx,nz);g.add(sign);
    g.userData.companySignMaterial=sm;
  }
  // Facade campaigns stay flush to an actual edge instead of floating over neighbors.
  let campaign=null;
  if(popup && frontage && seed>.52 && frontage.L>.6) {
    const {a,b,L,nx,nz,angle}=frontage,ww=Math.min(L*.65,.9),hh=Math.min(H*.34,.55);
    const maps=[false,true].map(alternate=>{
      const c=document.createElement('canvas');c.width=512;c.height=256;
      const ctx=c.getContext('2d');ctx.fillStyle=alternate?'#EFE7A8':'#2D5E66';ctx.fillRect(0,0,512,256);
      ctx.fillStyle=alternate?'#2D5E66':'#F2EDDF';ctx.font='700 32px sans-serif';ctx.fillText('SEONGSU / POP-UP',28,55);
      ctx.font='800 62px sans-serif';ctx.fillText(alternate?'MEET HERE.':popup.brand,28,155,455);
      ctx.font='400 22px sans-serif';ctx.fillText('OPEN YOUR NEXT CHAPTER',28,220);
      const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;return t;
    });
    const m=new THREE.MeshStandardMaterial({map:maps[0],emissiveMap:maps[0],emissive:'#fff',emissiveIntensity:.4,roughness:.6});
    const screen=new THREE.Mesh(new THREE.PlaneGeometry(ww,hh),m);
    // Plane local +z faces the outward normal for either footprint winding.
    screen.rotation.y=Math.atan2(nx,nz);
    screen.position.set((a[0]+b[0])/2+nx*.035,H*.6,(a[1]+b[1])/2+nz*.035);g.add(screen);
    campaign={maps,material:m,frame:-1};
  }
  g.traverse(o=>{if(o.isMesh && popup)o.userData.popupId=popup.id;});
  const anchor=new THREE.Vector3(lot.x,H+.3,lot.z);let hover=false,selected=false,lift=0;
  return {group:g,anchor,lot,height:H,id:popup?.id,acSpots,
    setHover(v){hover=v;},setSelected(v){selected=v;},
    dispose(){if(g.userData.companySignMaterial){g.userData.companySignMaterial.map.dispose();g.userData.companySignMaterial.dispose();}for(const m of panes)m.dispose();warmPane.dispose();win.dispose();if(campaign)for(const t of campaign.maps)t.dispose();},
    _tick(k,night){
      if(campaign){const frame=reducedMotion() ? 0 : Math.floor(performance.now()/4000)%2;if(frame!==campaign.frame){campaign.frame=frame;campaign.material.map=campaign.maps[frame];campaign.material.emissiveMap=campaign.maps[frame];}}
      glassSky.value=1-night;GLASS_BUCKETS.forEach((m,i)=>{m.envMapIntensity=GLASS_ENV*(1-night*.6);m.emissiveIntensity=night*(.25+(i%3)*.15);});
      lift+=( (hover ? .1 : selected ? .04 : 0)-lift)*k;g.position.y=lift;anchor.y=H+.3+lift;win.emissiveIntensity=.22+night*1.55+(hover ? .35 : 0);panes.forEach((m,i)=>m.emissiveIntensity=(i%3===0?.42:i%3===1?.08:0)+night*(i%3===0?1.1:i%3===1?.3:.04)+(hover?.12:0));warmPane.emissiveIntensity=.35+night*1.8;}
  };
}
