import {THREE} from './miniature.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {DRACOLoader} from 'three/addons/loaders/DRACOLoader.js';
// Blender assets from tools/blender/build_landmarks.py (Draco-compressed, merged per material).
// Template frame: 2 x 1.5 footprint, 2.8 wall height, street front at -z after glTF axis conversion.
export const ASSET_FLOORS={glass_tower:7,brick_shop:5,pitched_shop:3,corner_cafe:3,gallery_loft:2};
const draco=new DRACOLoader().setDecoderPath('https://unpkg.com/three@0.160.0/examples/jsm/libs/draco/gltf/');
const loader=new GLTFLoader().setDRACOLoader(draco);
const library=new Map();
await Promise.all(Object.keys(ASSET_FLOORS).map(async name=>{
  try {const asset=await loader.loadAsync(new URL(`../models/${name}.glb`,import.meta.url).href);library.set(name,asset.scene);}
  catch(error){console.warn(`Landmark model unavailable: ${name}`,error.message);}
}));
draco.dispose();

export function buildImportedBuilding(lot,popup) {
  const source=library.get(lot.assetArchetype);if(!source)return null;
  const root=new THREE.Group(),model=source.clone(true);root.position.set(lot.x,0,lot.z);root.add(model);
  const frame=lot.assetFrame,H=parseFloat(lot.tags.height)/12 || (Number(lot.tags['building:levels']) || ASSET_FLOORS[lot.assetArchetype])*.29;
  // Template body 2 x 1.5 x 2.8. Fit an inset oriented parcel rectangle.
  // The template front (-z) must face the street side recorded on the lot.
  const flip=Math.sin(frame.angle)*lot.face[0]-Math.cos(frame.angle)*lot.face[1]<0;
  model.rotation.y=-frame.angle+(flip?Math.PI:0);model.scale.set(frame.w/2*.94,H/2.8,frame.d/1.5*.94);
  const materials=new Map(),windows=[],lamps=[];
  model.traverse(o=>{
    if(!o.isMesh)return;o.castShadow=o.receiveShadow=true;if(popup)o.userData.popupId=popup.id;
    const original=o.material;
    if(!materials.has(original)) {
      let m;
      if(original.name.startsWith('window_glass')){
        m=new THREE.MeshPhysicalMaterial({name:'window_glass',color:'#A9C2CE',roughness:.2,metalness:0,transmission:.35,transparent:true,opacity:.82,ior:1.46,thickness:.035,clearcoat:.7,depthWrite:false});windows.push(m);
      } else {m=original.clone();if(original.name.startsWith('warm_light'))lamps.push(m);}
      materials.set(original,m);
    }
    o.material=materials.get(original);
  });
  let signMaterial=null;
  if(lot.companySign) {
    const poly=lot.polygon,winding=Math.sign(poly.reduce((v,p,i)=>{const q=poly[(i+1)%poly.length];return v+p[0]*q[1]-q[0]*p[1];},0))||1;
    let face=null;
    for(let i=0;i<poly.length;i++) {
      const a=poly[i],b=poly[(i+1)%poly.length],L=Math.hypot(b[0]-a[0],b[1]-a[1]);if(!L)continue;
      const nx=(b[1]-a[1])/L*winding,nz=-(b[0]-a[0])/L*winding,score=nx*lot.face[0]+nz*lot.face[1];
      if(!face||score>face.score)face={a,b,L,nx,nz,score};
    }
    const {a,b,L,nx,nz}=face,c=document.createElement('canvas');c.width=768;c.height=128;
    const ctx=c.getContext('2d');ctx.fillStyle='#FFFBEC';ctx.font='600 76px sans-serif';ctx.textAlign='right';ctx.fillText(lot.companySign,750,93);
    const map=new THREE.CanvasTexture(c);map.colorSpace=THREE.SRGBColorSpace;
    signMaterial=new THREE.MeshStandardMaterial({map,transparent:true,roughness:.45,emissive:'#FFF2D8',emissiveIntensity:.08,depthWrite:false});
    const sign=new THREE.Mesh(new THREE.PlaneGeometry(Math.min(.95,L*.65),.16),signMaterial);
    sign.position.set((a[0]+b[0])/2-lot.x+(b[0]-a[0])*.13+nx*.06,H-.18,(a[1]+b[1])/2-lot.z+(b[1]-a[1])*.13+nz*.06);sign.rotation.y=Math.atan2(nx,nz);root.add(sign);
  }
  const center=new THREE.Box3().setFromObject(root).getCenter(new THREE.Vector3());
  const anchor=new THREE.Vector3(lot.x,H+.4,lot.z);let hovered=false,selected=false,lift=0;
  root.userData.assetArchetype=lot.assetArchetype;
  return {id:popup?.id,group:root,anchor,lot,height:H,
    setHover(v){hovered=v;},setSelected(v){selected=v;},
    _tick(k,night){lift+=((hovered ? .1 : selected ? .04 : 0)-lift)*k;root.position.y=lift;anchor.y=H+.4+lift;for(const m of windows){m.emissive.set('#F2C68E');m.emissiveIntensity=night*1.1+(hovered ? .1 : 0);}for(const m of lamps)m.emissiveIntensity=.2+night*2.8;},
    dispose(){if(signMaterial){signMaterial.map.dispose();signMaterial.dispose();}for(const m of materials.values())m.dispose();}
  };
}
