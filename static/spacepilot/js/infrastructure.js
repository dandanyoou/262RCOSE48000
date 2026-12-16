import {THREE,box,mat} from './miniature.js';
import {INFRA} from './infrastructure-data.js';
import {GEODATA} from './geodata.js';
import {inside,buildingSeed} from './architecture.js';

export function addInfrastructure(root,lots,radius) {
  const g=new THREE.Group();root.add(g);
  const concrete=mat('#D0CFC8'),steel=mat('#5F676C'),rail=mat('#555C5B',{metal:.65,rough:.35});
  const part=(w,h,d,x,y,z,m,angle=0)=>{const b=box(w,h,d,m);b.position.set(x,y,z);b.rotation.y=angle;g.add(b);return b;};
  const beam=(a,b,y,w,h,m)=>{const dx=b[0]-a[0],dz=b[1]-a[1];return part(Math.hypot(dx,dz),h,w,(a[0]+b[0])/2,y,(a[1]+b[1])/2,m,-Math.atan2(dz,dx));};
  const deckY=.78;
  const exitAnchors=new Map();g.userData.exitAnchors=exitAnchors;
  for(const line of INFRA.tracks)for(let i=1;i<line.length;i++) {
    const a=line[i-1],b=line[i],L=Math.hypot(b[0]-a[0],b[1]-a[1]);
    if(L<.02)continue;
    // Subdivide before clipping so no viaduct extends beyond the circular model.
    const count=Math.ceil(L/.7),dx=(b[0]-a[0])/L,dz=(b[1]-a[1])/L,nx=-dz,nz=dx;
    for(let k=0;k<count;k++) {
      const p=[a[0]+(b[0]-a[0])*k/count,a[1]+(b[1]-a[1])*k/count],q=[a[0]+(b[0]-a[0])*(k+1)/count,a[1]+(b[1]-a[1])*(k+1)/count];
      if(Math.hypot(...p)>radius-.5||Math.hypot(...q)>radius-.5)continue;
      beam(p,q,deckY,.42,.13,concrete);
      for(const side of [-1,1]) {
        beam([p[0]+nx*side*.06,p[1]+nz*side*.06],[q[0]+nx*side*.06,q[1]+nz*side*.06],deckY+.09,.012,.02,rail);
        beam([p[0]+nx*side*.21,p[1]+nz*side*.21],[q[0]+nx*side*.21,q[1]+nz*side*.21],deckY+.11,.035,.15,mat('#B3B6B2'));
      }
      if(k%3===0 && !inside(p,INFRA.station)) {
        part(.15,deckY-.08,.19,p[0],(deckY-.08)/2,p[1],concrete);
        beam([p[0]+nx*.24,p[1]+nz*.24],[p[0]-nx*.24,p[1]-nz*.24],deckY-.11,.15,.12,concrete);
      }
      beam([p[0]-nx*.12,p[1]-nz*.12],[p[0]+nx*.12,p[1]+nz*.12],deckY+.075,.035,.02,mat('#90968E'));
    }
  }
  const poly=INFRA.station;
  const shape=new THREE.Shape();poly.forEach(([x,z],i)=>i?shape.lineTo(x,-z):shape.moveTo(x,-z));shape.closePath();
  const prism=(depth,y,m)=>{const b=new THREE.Mesh(new THREE.ExtrudeGeometry(shape,{depth,bevelEnabled:false}),m);b.rotation.x=-Math.PI/2;b.position.y=y;b.castShadow=b.receiveShadow=true;g.add(b);};
  prism(.17,deckY-.12,concrete);
  const a=poly[0],b=poly[3],dx=b[0]-a[0],dz=b[1]-a[1],L=Math.hypot(dx,dz),angle=-Math.atan2(dz,dx);
  const otherA=poly[1],otherB=poly[2];
  // Elevated hall: open road below, continuous side glazing and roof above.
  for(const [p,q] of [[a,b],[otherA,otherB]]) {
    beam(p,q,deckY+.2,.065,.35,mat('#E0DFD9'));
    beam(p,q,deckY+.22,.08,.11,mat('#22A85A'));
    for(let k=0;k<Math.ceil(L/.38);k++) {
      const t=(k+.5)/Math.ceil(L/.38),x=p[0]+(q[0]-p[0])*t,z=p[1]+(q[1]-p[1])*t;
      part(.27,.18,.075,x,deckY+.23,z,mat('#8EB2C2',{rough:.24}),angle);
    }
  }
  // 박공 모양 반투명 유리 지붕: 긴 변을 따라 용마루를 세우고, 흰 철골 리브가 유리를 받친다.
  {
    const eave=deckY+.385,rise=.5,ov=.08;
    const mid=(p,q)=>[(p[0]+q[0])/2,(p[1]+q[1])/2];
    const out=(p,from,k)=>[p[0]+(p[0]-from[0])*k,p[1]+(p[1]-from[1])*k];
    // 처마가 벽보다 살짝 나오도록 바깥으로 민다.
    const A=out(a,otherA,ov),B=out(b,otherB,ov),OA=out(otherA,a,ov),OB=out(otherB,b,ov);
    const R0=mid(a,otherA),R1=mid(b,otherB);
    const v=(p,y)=>[p[0],y,p[1]];
    const tris=[[v(A,eave),v(B,eave),v(R1,eave+rise)],[v(A,eave),v(R1,eave+rise),v(R0,eave+rise)],
      [v(OA,eave),v(R0,eave+rise),v(R1,eave+rise)],[v(OA,eave),v(R1,eave+rise),v(OB,eave)],
      [v(A,eave),v(R0,eave+rise),v(OA,eave)],[v(B,eave),v(OB,eave),v(R1,eave+rise)]];
    const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(tris.flat(2),3));geo.computeVertexNormals();
    const glass=new THREE.MeshPhysicalMaterial({color:'#CFE8E6',roughness:.12,metalness:0,transparent:true,opacity:.42,clearcoat:1,clearcoatRoughness:.08,side:THREE.DoubleSide,depthWrite:false,emissive:'#FFE2BC',emissiveIntensity:.05});
    const roof=new THREE.Mesh(geo,glass);roof.renderOrder=3;g.add(roof);
    const rib=mat('#F2F1EC',{rough:.5,metal:.2});
    const seg=(p3,q3,t)=>{const from=new THREE.Vector3(...p3),to=new THREE.Vector3(...q3),d=to.clone().sub(from),m=box(t,d.length(),t,rib,{cast:false});m.position.copy(from.add(to).multiplyScalar(.5));m.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),d.normalize());g.add(m);};
    seg(v(R0,eave+rise),v(R1,eave+rise),.035);seg(v(A,eave),v(B,eave),.03);seg(v(OA,eave),v(OB,eave),.03);
    const n=Math.ceil(L/.55);
    for(let k=0;k<=n;k++){const t=k/n,lerp2=(p,q)=>[p[0]+(q[0]-p[0])*t,p[1]+(q[1]-p[1])*t];
      const r=v(lerp2(R0,R1),eave+rise);seg(v(lerp2(A,B),eave),r,.018);seg(v(lerp2(OA,OB),eave),r,.018);}
    g.userData.stationGlass=glass;
  }
  const signCanvas=document.createElement('canvas');signCanvas.width=768;signCanvas.height=128;
  const ctx=signCanvas.getContext('2d');ctx.fillStyle='#2D7251';ctx.fillRect(0,0,768,128);
  ctx.fillStyle='#FAF8E9';ctx.font='700 66px sans-serif';ctx.textAlign='center';ctx.fillText('② 성수  Seongsu',384,88);
  const signMap=new THREE.CanvasTexture(signCanvas);signMap.colorSpace=THREE.SRGBColorSpace;
  for(const [p,q] of [[a,b],[otherA,otherB]]) {
    const sign=new THREE.Mesh(new THREE.PlaneGeometry(2,.34),new THREE.MeshStandardMaterial({map:signMap,emissiveMap:signMap,emissive:'#fff',emissiveIntensity:.25,side:THREE.DoubleSide}));
    const mx=(p[0]+q[0])/2,mz=(p[1]+q[1])/2,cx=poly.reduce((v,p)=>v+p[0],0)/4,cz=poly.reduce((v,p)=>v+p[1],0)/4,norm=Math.hypot(mx-cx,mz-cz);
    sign.position.set(mx+(mx-cx)/norm*.055,deckY+.23,mz+(mz-cz)/norm*.055);sign.rotation.y=angle;g.add(sign);
  }

  for(let k=0;k<=Math.floor(L/1.5);k++) {
    const t=(k+.3)/(Math.floor(L/1.5)+1),x=(a[0]+otherA[0])/2+dx*t,z=(a[1]+otherA[1])/2+dz*t;
    part(.22,deckY-.15,.3,x,(deckY-.15)/2,z,concrete,angle);
  }
  // Each surveyed exit ascends to the nearest side of the elevated station.
  for(const exit of lots.filter(l=>l.landmark==='station')) {
    let best=null;
    for(let j=0;j<poly.length;j++) {
      const p=poly[j],q=poly[(j+1)%poly.length],vx=q[0]-p[0],vz=q[1]-p[1];
      const t=Math.max(0,Math.min(1,((exit.x-p[0])*vx+(exit.z-p[1])*vz)/(vx*vx+vz*vz)));
      const target=[p[0]+vx*t,p[1]+vz*t],distance=Math.hypot(target[0]-exit.x,target[1]-exit.z);
      if(!best||distance<best.distance)best={target,distance};
    }
    const p=[exit.x,exit.z];
    // Stair run follows the viaduct; an elevated landing joins the station side.
    const direction=['1','4'].includes(exit.ref)?1:-1,run=1.15;
    const q=[p[0]+dx/L*run*direction,p[1]+dz/L*run*direction];
    const join=[best.target[0]+dx/L*run*direction,best.target[1]+dz/L*run*direction];
    beam(q,join,deckY-.035,.3,.07,concrete);
    for(const side of [-1,1])beam([q[0]+dx/L*side*.15,q[1]+dz/L*side*.15],[join[0]+dx/L*side*.15,join[1]+dz/L*side*.15],deckY+.2,.018,.018,steel);
    exitAnchors.set(exit.ref,new THREE.Vector3(join[0],deckY+.65,join[1]));
    const length=run,n=16,nx=-(q[1]-p[1])/length,nz=(q[0]-p[0])/length;
    for(let k=0;k<n;k++) {
      const u=(k+.5)/n,v=(k+1)/n;
      part(length/n+.005,deckY*v,.27,p[0]+(q[0]-p[0])*u,deckY*v/2,p[1]+(q[1]-p[1])*u,mat('#CDCDC6'),-Math.atan2(q[1]-p[1],q[0]-p[0]));
      for(const side of [-1,1])part(.025,.24,.025,p[0]+(q[0]-p[0])*u+nx*side*.15,deckY*v+.12,p[1]+(q[1]-p[1])*u+nz*side*.15,steel);
    }
    const handrail=(side)=>{
      const from=new THREE.Vector3(p[0]+nx*side*.15,.25,p[1]+nz*side*.15),to=new THREE.Vector3(q[0]+nx*side*.15,deckY+.25,q[1]+nz*side*.15);
      const v=to.clone().sub(from),m=box(.035,v.length(),.035,steel);m.position.copy(from.add(to).multiplyScalar(.5));m.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),v.normalize());g.add(m);
    };handrail(-1);handrail(1);
  }
  // Crosswalks use mapped crossing nodes; orientation follows the nearest road.
  for(const p of INFRA.crossings) {
    const nearest=nearestRoad(p);
    if(!nearest)continue;
    const {dx,dz,width}=nearest,angle=-Math.atan2(dz,dx),nx=-dz,nz=dx;
    for(let k=-Math.floor(width/.095)/2;k<Math.floor(width/.095)/2;k++)part(.28,.009,.052,p[0]+nx*k*.095,.014,p[1]+nz*k*.095,mat('#FCFAED'),angle);
    for(const side of [-1,1]) {
      const x=p[0]+nx*side*(width/2+.12),z=p[1]+nz*side*(width/2+.12);
      if(lots.some(l=>l.polygon&&inside([x,z],l.polygon)))continue;
      part(.025,.45,.025,x,.225,z,steel);
      part(.06,.16,.045,x,.45,z,mat('#283735'));
      const lamp=new THREE.Mesh(new THREE.SphereGeometry(.018,8,6),mat('#77AD7D',{emissive:'#64AE72',emissiveIntensity:.6}));lamp.position.set(x,.48,z+.03);g.add(lamp);
      part(.025,.62,.025,x,.31,z,steel);
      const tx=x-nx*side*.28,tz=z-nz*side*.28;
      beam([x,z],[tx,tz],.62,.022,.025,steel);
      part(.18,.065,.045,tx,.6,tz,mat('#273532'),angle);
      for(let k=0;k<3;k++) {
        const color=k===0?'#BD7263':k===1?'#B6A05E':'#76AF82';
        const bulb=new THREE.Mesh(new THREE.SphereGeometry(.019,8,6),mat(color,{emissive:color,emissiveIntensity:k===2?.7:.05}));
        bulb.position.set(tx+dx*(k-1)*.05,.6,tz+dz*(k-1)*.05+.028);g.add(bulb);
      }

    }
  }
  const placed=[];
  let plantingIndex=0;
  const random=()=>buildingSeed('planting-'+plantingIndex++);
  for(const road of GEODATA.streets.filter(s=>s.width>=.4))for(let i=1;i<road.points.length;i++) {
    const a=road.points[i-1],b=road.points[i],L=Math.hypot(b[0]-a[0],b[1]-a[1]);if(L<.3)continue;
    const dx=(b[0]-a[0])/L,dz=(b[1]-a[1])/L;
    for(let d=.35+random()*.6;d<L;d+=(road.main?1:.7)+random()*1.35)for(const side of [-1,1]) {
      if(random()<.34)continue;
      const offset=road.width/2+.18+random()*.2,jitter=(random()-.5)*.25;
      const x=a[0]+dx*(d+jitter)-dz*side*offset,z=a[1]+dz*(d+jitter)+dx*side*offset;
      if(Math.hypot(x,z)>radius-.7||placed.some(p=>Math.hypot(x-p[0],z-p[1])<.7)||lots.some(l=>l.polygon&&inside([x,z],l.polygon))||INFRA.crossings.some(p=>Math.hypot(x-p[0],z-p[1])<.6)||inside([x,z],poly))continue;
      const near=nearestRoad([x,z]);if(near&&near.distance<near.width/2+.08)continue;
      if(lots.some(l=>l.landmark&&Math.hypot(l.x-x,l.z-z)<.6))continue;
      placed.push([x,z]);
      const treeScale=.65+random()*.65,treeHeight=.23+random()*.16;
      part(.025,treeHeight,.025,x,treeHeight/2,z,mat('#9C8466'));
      // 가로수 사이사이 벚꽃 나무 — 참고 이미지의 분홍 포인트.
      const blossom=buildingSeed('blossom'+x+z)>.8;
      for(let k=0;k<3;k++) {
        const leaf=new THREE.Mesh(new THREE.IcosahedronGeometry((.12+k*.018)*treeScale,1),mat((blossom?['#F0AFC3','#F6C3D2','#FBD7E1']:['#6DB257','#86C266','#A3D27A'])[k]));
        leaf.position.set(x+(k-1)*.045*treeScale,treeHeight+.04+k*.055*treeScale,z+(random()-.5)*.04);leaf.castShadow=true;g.add(leaf);
      }
      part(.22,.015,.22,x,.012,z,mat('#A9A497'));
    }
  }
  const streetBulb=new THREE.MeshStandardMaterial({color:'#FFF0CF',emissive:'#FFCD85',emissiveIntensity:.3});
  // 밤에만 보이는 가로등 빛: 전구 주변 번짐(스프라이트)과 바닥에 떨어지는 빛 웅덩이.
  const glowMap=(()=>{const c=document.createElement('canvas');c.width=c.height=128;const ctx=c.getContext('2d'),gr=ctx.createRadialGradient(64,64,0,64,64,64);
    gr.addColorStop(0,'rgba(255,236,196,1)');gr.addColorStop(.25,'rgba(255,205,140,.55)');gr.addColorStop(1,'rgba(255,190,120,0)');ctx.fillStyle=gr;ctx.fillRect(0,0,128,128);
    const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;return t;})();
  // 해 질 녘에도 몇몇 가로등(lit)은 은은하게 켜져 있고, 밤에는 모두 켜진다.
  const haloMat=new THREE.SpriteMaterial({map:glowMap,color:'#FFD9A0',transparent:true,opacity:0,blending:THREE.AdditiveBlending,depthWrite:false});
  const poolMat=new THREE.MeshBasicMaterial({map:glowMap,color:'#FFC982',transparent:true,opacity:0,blending:THREE.AdditiveBlending,depthWrite:false});
  const haloLit=haloMat.clone(),poolLit=poolMat.clone();
  const bulbLit=new THREE.MeshStandardMaterial({color:'#FFF0CF',emissive:'#FFCD85',emissiveIntensity:1.4});
  const poolGeo=new THREE.CircleGeometry(.42,24);
  const glows=[],litGlows=[];
  // Alternate lamps and planting beds along the safe sidewalk positions.
  for(let i=0;i<placed.length;i++) {
    const [x,z]=placed[i],road=nearestRoad([x,z]);if(!road)continue;
    const angle=-Math.atan2(road.dz,road.dx);
    if(buildingSeed(x+':lamp:'+z)>.62) {
      const lx=x+.2*road.dx,lz=z+.2*road.dz;
      if(lots.some(l=>l.polygon&&inside([lx,lz],l.polygon)))continue;
      part(.035,.7,.035,lx,.35,lz,steel);
      part(.21,.025,.025,lx+.08*road.dx,.7,lz+.08*road.dz,steel,angle);
      const lit=buildingSeed(x+':lit:'+z)>.55;
      part(.15,.025,.07,lx+.15*road.dx,.685,lz+.15*road.dz,lit?bulbLit:streetBulb,angle);
      const halo=new THREE.Sprite(lit?haloLit:haloMat);halo.scale.setScalar(.42);halo.position.set(lx+.15*road.dx,.67,lz+.15*road.dz);g.add(halo);halo.userData.noMerge=true;(lit?litGlows:glows).push(halo);
      const pool=new THREE.Mesh(poolGeo,lit?poolLit:poolMat);pool.rotation.x=-Math.PI/2;pool.position.set(lx+.15*road.dx,.018,lz+.15*road.dz);pool.renderOrder=2;pool.userData.noMerge=true;g.add(pool);(lit?litGlows:glows).push(pool);
    } else if(buildingSeed(x+':bed:'+z)>.42) {
      const w=.38,d=.18;
      const corners=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([sx,sz])=>[x+road.dx*sx*w/2-road.dz*sz*d/2,z+road.dz*sx*w/2+road.dx*sz*d/2]);
      if(corners.some(p=>lots.some(l=>l.polygon&&inside(p,l.polygon))))continue;
      part(w,.065,d,x,.035,z,mat('#B6B0A4'),angle);
      for(let k=0;k<4;k++) {
        const ox=(k-1.5)*.085,shrub=new THREE.Mesh(new THREE.IcosahedronGeometry(.075,1),mat(k%2?'#82B35F':'#5A984B'));
        shrub.position.set(x+road.dx*ox,.13,z+road.dz*ox);g.add(shrub);
        if(k%2===0){const flower=new THREE.Mesh(new THREE.SphereGeometry(.022,6,5),mat('#F3C86E'));flower.position.set(x+road.dx*ox,.19,z+road.dz*ox);g.add(flower);}
      }
    }
  }
  // Use mapped surface parking parcels; do not invent lots on roads or buildings.
  let parkingSpaces=0;
  for(const parking of INFRA.parking || []) {
    const p=parking.polygon,shape=new THREE.Shape();p.forEach(([x,z],i)=>i?shape.lineTo(x,-z):shape.moveTo(x,-z));shape.closePath();
    const surface=new THREE.Mesh(new THREE.ShapeGeometry(shape),mat('#A9ACAD'));
    surface.rotation.x=-Math.PI/2;surface.position.y=.018;surface.receiveShadow=true;g.add(surface);
    const xs=p.map(p=>p[0]),zs=p.map(p=>p[1]);
    for(let z=Math.min(...zs)+.3;z<Math.max(...zs)-.25;z+=.53)for(let x=Math.min(...xs)+.16;x<Math.max(...xs)-.12;x+=.27) {
      const corners=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([sx,sz])=>[x+sx*.12,z+sz*.23]);
      if(corners.some(q=>!inside(q,p)||lots.some(l=>l.polygon&&inside(q,l.polygon))))continue;
      const road=nearestRoad([x,z]);if(road.distance<road.width/2+.1)continue;
      parkingSpaces++;
      for(const side of [-1,1])part(.009,.006,.43,x+side*.12,.027,z,mat('#F8F4DB'));
      part(.24,.006,.009,x,.027,z-.21,mat('#F8F4DB'));
      part(.13,.03,.025,x,.04,z-.17,mat('#DFC676'));
      if(parkingSpaces%3!==0) {
        const color=['#F2F1EE','#2F3438','#B8BCBF','#3E5672'][parkingSpaces%4];
        part(.17,.09,.33,x,.08,z,mat(color));
        part(.145,.065,.17,x,.15,z-.01,mat('#56707C',{rough:.2}));
        part(.145,.018,.11,x,.19,z-.01,mat(color));
        for(const sx of [-1,1])for(const sz of [-1,1])part(.025,.055,.055,x+sx*.085,.055,z+sz*.11,mat('#3D4546'));
      }
    }
  }
  // Small planted courtyards soften remaining gaps without blocking streets.
  let courtyards=0;
  for(let z=-radius+1;z<radius-1&&courtyards<14;z+=1.4)for(let x=-radius+1;x<radius-1&&courtyards<14;x+=1.4) {
    if(Math.hypot(x,z)>radius-.8||buildingSeed('court'+x+z)<.35)continue;
    const corners=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([sx,sz])=>[x+sx*.34,z+sz*.3]);
    if(corners.some(p=>inside(p,poly)||lots.some(l=>l.polygon&&inside(p,l.polygon)))||lots.some(l=>l.polygon&&inside([l.x,l.z],corners))||INFRA.parking.some(p=>inside([x,z],p.polygon))||GEODATA.transit.some(t=>Math.hypot(x-t.x,z-t.z)<1))continue;
    const road=nearestRoad([x,z]);if(road.distance<road.width/2+.65||road.distance>3)continue;
    courtyards++;
    part(.58,.02,.5,x,.018,z,mat('#94C277'));
    part(.45,.015,.1,x,.035,z+.16,mat('#CFC6B5'));
    part(.3,.035,.085,x,.12,z+.16,mat('#C9A27C'));
    for(const sx of [-1,1])part(.025,.08,.025,x+sx*.12,.07,z+.16,steel);
    for(let k=0;k<3;k++){
      const shrub=new THREE.Mesh(new THREE.IcosahedronGeometry(.09+k*.015,1),mat(['#64A552','#86B962','#4F9A5E'][k]));
      shrub.position.set(x+(k-1)*.17,.13,z-.12);g.add(shrub);
    }
  }
  g.userData.updateNight=n=>{
    streetBulb.emissiveIntensity=.2+n*3.2;bulbLit.emissiveIntensity=1.4+n*2;
    haloMat.opacity=n*.95;poolMat.opacity=n*.6;
    haloLit.opacity=.42+n*.53;poolLit.opacity=.16+n*.44;
    for(const o of glows)o.visible=n>.02;
    if(g.userData.stationGlass)g.userData.stationGlass.emissiveIntensity=.05+n*.5;
  };
  g.userData.detailCounts={sidewalkPositions:placed.length,parkingSpaces};
  return g;
}
function nearestRoad(p) {
  let best=null;
  for(const road of GEODATA.streets)for(let i=1;i<road.points.length;i++) {
    const a=road.points[i-1],b=road.points[i],vx=b[0]-a[0],vz=b[1]-a[1],L=Math.hypot(vx,vz);if(!L)continue;
    const t=Math.max(0,Math.min(1,((p[0]-a[0])*vx+(p[1]-a[1])*vz)/(L*L)));
    const distance=Math.hypot(a[0]+vx*t-p[0],a[1]+vz*t-p[1]);
    if(!best||distance<best.distance)best={distance,dx:vx/L,dz:vz/L,width:road.width};
  }
  return best;
}
