import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import './style.css';
import { createWorldEditor } from './world-editor.js';

const app = document.querySelector('#app');
const scene = new THREE.Scene();
let worldEditor = null;
scene.background = new THREE.Color(0x9bb9ca);
scene.fog = new THREE.Fog(0x9bb9ca, 75, 260);
const camera = new THREE.PerspectiveCamera(65, innerWidth / innerHeight, 0.1, 500);
// Keep WebGL startup lightweight: MSAA is disabled and the drawing buffer
// is capped to the actual display size to reduce GPU memory pressure.
const renderer = new THREE.WebGLRenderer({
  antialias: false,
  alpha: false,
  depth: true,
  stencil: false,
  powerPreference: 'high-performance',
  failIfMajorPerformanceCaveat: false
});
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1));
renderer.shadowMap.enabled = false; // Disable expensive real-time shadows for smoother gameplay
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
app.prepend(renderer.domElement);

scene.add(new THREE.HemisphereLight(0xdceeff, 0x59604d, 2.0));
const sun = new THREE.DirectionalLight(0xffedcf, 3.1);
sun.position.set(-45, 85, 35); sun.castShadow = true;
sun.shadow.mapSize.set(2048,2048); sun.shadow.camera.left=-100; sun.shadow.camera.right=100; sun.shadow.camera.top=100; sun.shadow.camera.bottom=-100;
scene.add(sun);

const mat = (color, roughness=0.85) => new THREE.MeshStandardMaterial({color,roughness});

// Procedural plaster/concrete surface: subtle grain and natural tonal variation.
// Generated locally in the browser, so no extra image downloads are required.
function makeFacadeMaterial(color, repeat=2.5){
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=256;
  const ctx=canvas.getContext('2d');
  const image=ctx.createImageData(256,256);
  for(let i=0;i<image.data.length;i+=4){
    const grain= Math.random()*22-11;
    const stain= Math.sin((i/4/256)*.035)*2;
    const value=Math.max(0,Math.min(255,226+grain+stain));
    image.data[i]=value;
    image.data[i+1]=value;
    image.data[i+2]=value;
    image.data[i+3]=255;
  }
  ctx.putImageData(image,0,0);
  // Fine, irregular plaster pores.
  for(let i=0;i<850;i++){
    const x=Math.random()*256,y=Math.random()*256,r=Math.random()*1.15;
    ctx.fillStyle=Math.random()>.5?'rgba(65,58,48,.10)':'rgba(255,255,255,.16)';
    ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();
  }
  const texture=new THREE.CanvasTexture(canvas);
  texture.colorSpace=THREE.SRGBColorSpace;
  texture.wrapS=texture.wrapT=THREE.RepeatWrapping;
  texture.repeat.set(repeat,repeat);
  texture.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy());
  return new THREE.MeshStandardMaterial({color,map:texture,roughness:.94,emissive:color,emissiveIntensity:.22});
}
const facade=(color)=>makeFacadeMaterial(color);
// OPEN CITY: flat mainland-style world, without surrounding ocean or mountain terrain.
scene.background=new THREE.Color(0x9bb9ca);
scene.fog=new THREE.Fog(0x9bb9ca,420,1500);
// Shared flat ground height for roads, buildings, forests and vehicles.
const islandWidth=1100,islandDepth=900;
const heightAt=(x=0,z=0)=>worldEditor ? worldEditor.getTerrainHeight(x,z) : 0; // Sample sculpted editor terrain when present.
// One continuous low-poly terrain mesh keeps the world lightweight.
{
  const width=islandWidth,depth=islandDepth,cols=140,rows=116,positions=[],colors=[],indices=[];
  const green=new THREE.Color(0x55794a),deepGreen=new THREE.Color(0x365b3b),sand=new THREE.Color(0xc9a66c),beach=new THREE.Color(0xd9c18b);
  for(let iz=0;iz<=rows;iz++)for(let ix=0;ix<=cols;ix++){
    const x=(ix/cols-.5)*width,z=(iz/rows-.5)*depth,nx=x/(width*.5),nz=z/(depth*.5),r=Math.sqrt(nx*nx+nz*nz);
    const y=heightAt(x,z);
    positions.push(x,y,z);
    let c=green.clone();
    if(r>.84)c=beach.clone();
    if(x>185&&z>25)c=sand.clone();
    if(x< -180&&z> -250&&z<250)c=deepGreen.clone();
    const variation=.94+.06*Math.sin(x*.07)*Math.cos(z*.055);
    c.multiplyScalar(variation);colors.push(c.r,c.g,c.b);
    if(ix<cols&&iz<rows){const a=iz*(cols+1)+ix,b=a+1,d=a+cols+1,e=d+1;indices.push(a,d,b,b,d,e);}
  }
  const geo=new THREE.BufferGeometry();geo.parameters={width, height:depth, widthSegments:cols, heightSegments:rows};geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));geo.setIndex(indices);geo.computeVertexNormals();
  const terrain=new THREE.Mesh(geo,new THREE.MeshStandardMaterial({vertexColors:true,roughness:1,flatShading:true}));terrain.name='Main Editable Terrain';terrain.userData.editorTerrain=true;terrain.userData.editorTerrainSize=[width,depth];terrain.userData.editorTerrainSegments=140;terrain.userData.editorCollision=false;terrain.position.y=-.08;terrain.receiveShadow=true;scene.add(terrain);
}
// Forest belts: instanced trees keep draw calls low.
{
  const trunkGeo=new THREE.CylinderGeometry(.55,.8,9,6),leafGeo=new THREE.ConeGeometry(5.2,15,7);
  const trunks=new THREE.InstancedMesh(trunkGeo,mat(0x59452f),260),leaves=new THREE.InstancedMesh(leafGeo,mat(0x28583b),260);
  let n=0,attempts=0;
  while(n<260&&attempts<900){attempts++;const x=-390+Math.random()*300,z=-180+Math.random()*520;
    if(Math.abs(x)<180&&Math.abs(z)<175)continue;
    if(Math.hypot(x/550,z/450)>.88)continue;
    const y=heightAt(x,z);if(y>45)continue;
    const scale=.72+Math.random()*.7,m=new THREE.Matrix4();
    m.makeScale(scale,scale,scale).setPosition(x,y+4.5*scale,z);trunks.setMatrixAt(n,m);
    m.makeScale(scale,scale,scale).setPosition(x,y+15*scale,z);leaves.setMatrixAt(n,m);n++;
  }
  trunks.count=n;leaves.count=n;trunks.name='Forest Tree Trunks';leaves.name='Forest Tree Canopies';trunks.userData.editorCollision=false;leaves.userData.editorCollision=false;scene.add(trunks,leaves);
}
// Main waterfront river: a wide, low-cost water ribbon beside downtown.
{
  const riverCurve=new THREE.CatmullRomCurve3([
    new THREE.Vector3(255,-.16,-450),new THREE.Vector3(278,-.16,-330),
    new THREE.Vector3(248,-.16,-210),new THREE.Vector3(270,-.16,-80),
    new THREE.Vector3(250,-.16,65),new THREE.Vector3(278,-.16,205),
    new THREE.Vector3(250,-.16,330),new THREE.Vector3(270,-.16,450)
  ]);
  const positions=[],uv=[],indices=[],segments=100,halfWidth=15;
  for(let i=0;i<=segments;i++){
    const t=i/segments,p=riverCurve.getPoint(t),tangent=riverCurve.getTangent(t);
    const nx=-tangent.z,nz=tangent.x;
    for(const side of [-1,1]){
      positions.push(p.x+nx*halfWidth*side,p.y,p.z+nz*halfWidth*side);
      uv.push(side*.5+.5,t*12);
    }
    if(i<segments){const a=i*2;indices.push(a,a+1,a+2,a+1,a+3,a+2);}
  }
  const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));geo.setIndex(indices);geo.computeVertexNormals();
  const water=new THREE.Mesh(geo,new THREE.MeshStandardMaterial({color:0x287d9b,roughness:.2,metalness:.18,side:THREE.DoubleSide}));
  water.name='Blue Water River';water.userData.editorCollision=false;water.receiveShadow=true;scene.add(water);
}
function makeRoadSurfaceMaterial(baseColor=0x292d30){
  const canvas=document.createElement('canvas');canvas.width=canvas.height=512;
  const ctx=canvas.getContext('2d');ctx.fillStyle='#292d30';ctx.fillRect(0,0,512,512);
  for(let i=0;i<18000;i++){
    const v=Math.floor(35+Math.random()*35);
    ctx.fillStyle='rgba('+v+','+v+','+v+','+(0.10+Math.random()*.22)+')';
    const x=Math.random()*512,y=Math.random()*512,r=.35+Math.random()*1.25;ctx.fillRect(x,y,r,r);
  }
  for(let i=0;i<28;i++){
    const x=Math.random()*512,y=Math.random()*512,r=8+Math.random()*34;
    const g=ctx.createRadialGradient(x,y,1,x,y,r);g.addColorStop(0,'rgba(8,10,11,.16)');g.addColorStop(1,'rgba(8,10,11,0)');
    ctx.fillStyle=g;ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();
  }
  const tex=new THREE.CanvasTexture(canvas);tex.colorSpace=THREE.SRGBColorSpace;tex.wrapS=tex.wrapT=THREE.RepeatWrapping;
  tex.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy());
  return new THREE.MeshStandardMaterial({color:baseColor,map:tex,roughness:.96,metalness:0});
}
function makeConcreteMaterial(){
  const canvas=document.createElement('canvas');canvas.width=canvas.height=256;
  const ctx=canvas.getContext('2d');ctx.fillStyle='#aaa69c';ctx.fillRect(0,0,256,256);
  for(let i=0;i<6000;i++){const v=90+Math.floor(Math.random()*90);ctx.fillStyle='rgba('+v+','+v+','+v+',.13)';ctx.fillRect(Math.random()*256,Math.random()*256,1+Math.random()*2,1+Math.random()*2);}
  const tex=new THREE.CanvasTexture(canvas);tex.colorSpace=THREE.SRGBColorSpace;tex.wrapS=tex.wrapT=THREE.RepeatWrapping;
  return new THREE.MeshStandardMaterial({color:0xb5aa94,map:tex,roughness:1});
}
function roadSurface(w,d,material,x,y,z,repeatX,repeatY){
  // Materials such as park paths may be colour-only and have no texture map.
  const m=material.clone();
  if(material.map){
    m.map=material.map.clone();
    m.map.repeat.set(repeatX,repeatY);
    m.map.wrapS=m.map.wrapT=THREE.RepeatWrapping;
    m.map.needsUpdate=true;
  }
  const mesh=new THREE.Mesh(new THREE.PlaneGeometry(w,d),m);
  mesh.rotation.x=-Math.PI/2;mesh.position.set(x,y,z);mesh.receiveShadow=true;
  mesh.name='Road Surface';mesh.userData.editorCollision=false;scene.add(mesh);return mesh;
}
const roadMat=makeRoadSurfaceMaterial(),sidewalkMat=makeConcreteMaterial(), lineMat=mat(0xe8dfbb), glassMat=new THREE.MeshStandardMaterial({color:0x426477,metalness:.35,roughness:.3}), buildingMats=[0xc9b99e,0xb9a78c,0xd1c7b5,0x9b927f,0xd8cbb2,0xa9aaa2].map(c=>facade(c));
 
// NEW CITY MASTERPLAN: waterfront ring road, two bridges, central park and docks.
// Roads and water are visual/ground surfaces only; they never enter solidColliders.
function makeRoadRibbon(name,points,width,material,y=.055){
  const curve=new THREE.CatmullRomCurve3(points.map(p=>new THREE.Vector3(p[0],y,p[1])),false,'catmullrom',.12);
  const positions=[],indices=[],uv=[],segments=Math.max(80,points.length*18);
  for(let i=0;i<=segments;i++){
    const t=i/segments,p=curve.getPoint(t),tan=curve.getTangent(t),nx=-tan.z,nz=tan.x;
    positions.push(p.x+nx*width*.5,y,p.z+nz*width*.5,p.x-nx*width*.5,y,p.z-nz*width*.5);
    uv.push(0,t*12,1,t*12);
    if(i<segments){const a=i*2;indices.push(a,a+2,a+1,a+1,a+2,a+3);}
  }
  const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));geo.setIndex(indices);geo.computeVertexNormals();
  const mesh=new THREE.Mesh(geo,material);mesh.name=name;mesh.userData.editorCollision=false;mesh.receiveShadow=true;scene.add(mesh);return mesh;
}
{
  const asphalt=roadMat.clone();asphalt.map=roadMat.map.clone();asphalt.map.repeat.set(8,8);
  const ring=[];
  for(let i=0;i<=64;i++){const a=i/64*Math.PI*2;ring.push([210*Math.cos(a),190*Math.sin(a)]);}
  makeRoadRibbon('Waterfront Ring Road',ring,13,asphalt,.075);
  // Two flat, driveable bridges cross the river; low rails are visual only.
  for(const z of [-205,205]){
    const deck=roadSurface(150,17,asphalt,270,.09,z,18,2);
    deck.name=z<0?'North River Bridge Deck':'South River Bridge Deck';deck.userData.editorCollision=false;
    for(const side of [-1,1]){
      const rail=box(150,.75,.28,mat(0x777d7b),270,.72,z+side*8.1,false);
      rail.name='Bridge Guardrail';rail.userData.editorCollision=false;
      for(let x=202;x<=338;x+=12){const post=box(.22,.78,.22,mat(0x626967),x,.72,z+side*8.1,false);post.name='Bridge Rail Post';post.userData.editorCollision=false;}
    }
    for(let x=210;x<=330;x+=18){
      const stripe=box(7,.025,.13,lineMat,x,.19,z,false);stripe.name='Bridge Lane Marking';
    }
  }
  // Central civic park with a walking loop, fountain and grouped tree instances.
  const parkGround=new THREE.Mesh(new THREE.PlaneGeometry(42,42),mat(0x52794a));
  parkGround.rotation.x=-Math.PI/2;parkGround.position.set(0,.075,0);parkGround.name='Central City Park Lawn';parkGround.userData.editorCollision=false;scene.add(parkGround);
  const pathMat=mat(0xb9ad94);
  roadSurface(3,38,pathMat,0,.095,0,1,8).name='Park Main Walkway';
  roadSurface(38,3,pathMat,0,.098,0,8,1).name='Park Cross Walkway';
  const fountainBase=new THREE.Mesh(new THREE.CylinderGeometry(4.2,4.5,.45,24),mat(0xaaa99e));
  fountainBase.position.set(0,.32,0);fountainBase.name='Central Park Fountain';scene.add(fountainBase);
  const fountainWater=new THREE.Mesh(new THREE.CylinderGeometry(3.65,3.65,.08,24),new THREE.MeshStandardMaterial({color:0x438fa4,roughness:.2}));
  fountainWater.position.set(0,.57,0);fountainWater.name='Fountain Water';fountainWater.userData.editorCollision=false;scene.add(fountainWater);
  const parkTreeGeo=new THREE.CylinderGeometry(.22,.32,2.7,7),parkCrownGeo=new THREE.SphereGeometry(1.7,9,7);
  const parkTrunks=new THREE.InstancedMesh(parkTreeGeo,mat(0x59452f),12),parkCrowns=new THREE.InstancedMesh(parkCrownGeo,mat(0x356342),12);
  let ti=0;for(let x=-15;x<=15;x+=10)for(let z=-15;z<=15;z+=10){if(Math.abs(x)<7&&Math.abs(z)<7)continue;
    const m=new THREE.Matrix4().makeTranslation(x,1.4,z);parkTrunks.setMatrixAt(ti,m);
    parkCrowns.setMatrixAt(ti,new THREE.Matrix4().makeTranslation(x,4,z));ti++;
  }
  parkTrunks.count=ti;parkCrowns.count=ti;parkTrunks.name='Central Park Tree Trunks';parkCrowns.name='Central Park Tree Canopies';parkTrunks.userData.editorCollision=false;parkCrowns.userData.editorCollision=false;scene.add(parkTrunks,parkCrowns);
  // Compact working waterfront with a quay, cargo stacks and mooring piers.
  const quay=box(42,.65,82,mat(0x777a76),350,.12,110,false);quay.name='Harbour Quay';quay.userData.editorCollision=false;
  const dockMat=mat(0x594d3c);
  for(const z of [78,108,138]){
    const pier=box(52,.35,4,dockMat,380,.18,z,false);pier.name='Harbour Pier';pier.userData.editorCollision=false;
  }
  const cargoMats=[mat(0x9a4937),mat(0x315b70),mat(0x9a793c),mat(0x4d6751)];
  for(let i=0;i<12;i++){
    const x=334+(i%4)*8,z=82+Math.floor(i/4)*15;
    const cargo=box(7,2.6,2.8,cargoMats[i%cargoMats.length],x,1.75,z,false);cargo.name='Harbour Cargo Container';cargo.userData.editorCollision=false;
  }
  // Small marina boats are lightweight visual props.
  for(let i=0;i<3;i++){
    const boat=box(10,.65,2.8,mat(0xe0ded5),390,.22,80+i*27,false);boat.name='Harbour Boat';boat.userData.editorCollision=false;
  }
}
const solidColliders=[];
const cameraBlockers=[];
function addCollider(x,z,halfX,halfZ){solidColliders.push({minX:x-halfX,maxX:x+halfX,minZ:z-halfZ,maxZ:z+halfZ});}
function circleHitsBox(x,z,radius,b){
  const px=THREE.MathUtils.clamp(x,b.minX,b.maxX),pz=THREE.MathUtils.clamp(z,b.minZ,b.maxZ);
  return (x-px)*(x-px)+(z-pz)*(z-pz)<radius*radius;
}
function carCompoundHitsBox(object,b){
  // Compound, rounded vehicle collider: central body, four tyre zones,
  // side-door rails and front/rear bumper contact zones. All points rotate
  // with the vehicle, rather than using one oversized rectangular box.
  const yaw=object.rotation.y,c=Math.cos(yaw),sn=Math.sin(yaw);
  const circles=[];
  const add=(lx,lz,r)=>circles.push({
    x:object.position.x+lx*c+lz*sn,
    z:object.position.z-lx*sn+lz*c,
    r
  });
  // Main lower chassis and curved body perimeter.
  add(0,0,1.02);
  add(0,-1.05,.83);add(0,1.05,.83);
  add(-.72,-.72,.48);add(.72,-.72,.48);
  add(-.72,.72,.48);add(.72,.72,.48);
  // Individual tyre collision lobes.
  for(const x of [-1.02,1.02])for(const z of [-1.42,1.42])add(x,z,.43);
  // Side doors / sills.
  for(const x of [-1.08,1.08])for(const z of [-.75,0,.75])add(x,z,.27);
  // Front and rear bumper segments, including both corners.
  for(const x of [-.78,0,.78]){add(x,-2.12,.32);add(x,2.12,.32);}
  return circles.some(p=>circleHitsBox(p.x,p.z,p.r,b));
}
function circleBoxPenetration(x,z,radius,b){
  const px=THREE.MathUtils.clamp(x,b.minX,b.maxX),pz=THREE.MathUtils.clamp(z,b.minZ,b.maxZ);
  const dx=x-px,dz=z-pz,dist=Math.hypot(dx,dz);
  if(dist>1e-8)return radius-dist;
  return radius+Math.min(x-b.minX,b.maxX-x,z-b.minZ,b.maxZ-z);
}
function collisionPenetration(x,z,radius,object,b){
  if(object&&radius>1){
    const yaw=object.rotation.y,c=Math.cos(yaw),sn=Math.sin(yaw);
    const circles=[];
    const add=(lx,lz,r)=>circles.push({x:x+lx*c+lz*sn,z:z-lx*sn+lz*c,r});
    add(0,0,1.02);add(0,-1.05,.83);add(0,1.05,.83);
    add(-.72,-.72,.48);add(.72,-.72,.48);add(-.72,.72,.48);add(.72,.72,.48);
    for(const lx of [-1.02,1.02])for(const lz of [-1.42,1.42])add(lx,lz,.43);
    for(const lx of [-1.08,1.08])for(const lz of [-.75,0,.75])add(lx,lz,.27);
    for(const lx of [-.78,0,.78]){add(lx,-2.12,.32);add(lx,2.12,.32);}
    return Math.max(...circles.map(p=>circleBoxPenetration(p.x,p.z,p.r,b)));
  }
  return circleBoxPenetration(x,z,radius,b);
}
function collidesAt(x,z,radius,object=null,fromX=null,fromZ=null){
  return solidColliders.some(b=>{
    const penetration=collisionPenetration(x,z,radius,object,b);
    if(penetration<=0)return false;
    if(fromX!==null&&fromZ!==null){
      const oldPenetration=collisionPenetration(fromX,fromZ,radius,object,b);
      // Let an actor continue along a surface or escape an overlap, but never move deeper into it.
      if(oldPenetration>0&&penetration<=oldPenetration+.012)return false;
    }
    return true;
  });
}
function moveWithCollision(object,dx,dz,radius,collisionObject=null){
  // Continuous substeps with a compound car shape or rounded player shape.
  const distance=Math.hypot(dx,dz),steps=Math.max(1,Math.ceil(distance/.12));
  const sx=dx/steps,sz=dz/steps;
  let blocked=false;
  for(let i=0;i<steps;i++){
    const nx=object.position.x+sx,nz=object.position.z+sz;
    if(!collidesAt(nx,nz,radius,object,object.position.x,object.position.z)){
      object.position.x=nx;object.position.z=nz;
    }else{
      blocked=true;
      // Slide along the free axis. If both axes are blocked, report the exact
      // collider once per second so a misplaced world collider can be fixed.
      const canX=!collidesAt(nx,object.position.z,radius,object,object.position.x,object.position.z);
      const canZ=!collidesAt(object.position.x,nz,radius,object,object.position.x,object.position.z);
      if(canX)object.position.x=nx;
      else if(canZ)object.position.z=nz;
      else {
        const now=performance.now();
        if(!window.__openCityBlockLogAt||now-window.__openCityBlockLogAt>1000){
          window.__openCityBlockLogAt=now;
          const blockers=solidColliders.map((b,index)=>({b,index,p:collisionPenetration(nx,nz,radius,object,b)})).filter(v=>v.p>0).sort((a,b)=>b.p-a.p).slice(0,5).map(v=>({index:v.index,penetration:Number(v.p.toFixed(3)),minX:v.b.minX,maxX:v.b.maxX,minZ:v.b.minZ,maxZ:v.b.maxZ,shape:v.b.shape||'box'}));
          console.warn('OPEN CITY BLOCKED MOVEMENT',{actor:object===player?'player':(object===car?'compact-car':'vehicle'),before:{x:object.position.x,z:object.position.z},attempt:{x:nx,z:nz},radius,canX,canZ,blockers});
        }
        break;
      }
    }
  }
  return blocked;
}
function box(w,h,d,material,x,y,z,shadow=true){const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),material);m.position.set(x,y,z);m.castShadow=shadow;m.receiveShadow=true;scene.add(m);return m;}
// City blocks and broad intersecting roads
for(let i=-4;i<=4;i++){
  const p=i*30;
  // Continuous textured road planes replace the old raised road blocks.
  roadSurface(12,300,roadMat,p,.025,0,2,50);
  roadSurface(300,12,roadMat,0,.03,p,50,2);
  roadSurface(1.2,300,sidewalkMat,p-6.6,.042,0,1,36);
  roadSurface(1.2,300,sidewalkMat,p+6.6,.042,0,1,36);
  roadSurface(300,1.2,sidewalkMat,0,.047,p-6.6,36,1);
  roadSurface(300,1.2,sidewalkMat,0,.047,p+6.6,36,1);
  // Road markings are added below as instanced meshes to reduce draw calls.
}
// Draw all road dashes with only two GPU draw calls instead of hundreds.
{
  const dashGeo=new THREE.BoxGeometry(.16,.035,3.2);
  const dashMat=lineMat;
  const vertical=[],horizontal=[];
  for(let i=-4;i<=4;i++)for(let n=-9;n<=9;n++){
    const p=i*30;
    vertical.push(new THREE.Matrix4().makeTranslation(p,.09,n*15));
    horizontal.push(new THREE.Matrix4().makeRotationY(Math.PI/2).setPosition(n*15,.09,p));
  }
  const v=new THREE.InstancedMesh(dashGeo,dashMat,vertical.length);
  vertical.forEach((m,i)=>v.setMatrixAt(i,m));scene.add(v);
  const h=new THREE.InstancedMesh(dashGeo,dashMat,horizontal.length);
  horizontal.forEach((m,i)=>h.setMatrixAt(i,m));scene.add(h);
}

// Charsadda Chowk and the main Sardaryab corridor.
// The existing local streets remain, while these wider roads create a
// recognizable arterial junction and clear exits towards nearby cities.
{
  const arterial=roadMat,paint=mat(0xe7dfc7),yellow=mat(0xd8b84f),concrete=sidewalkMat;
  // Main Charsadda Road and Ring Road use continuous textured asphalt planes.
  roadSurface(500,20,arterial,0,.04,0,84,3.4);
  roadSurface(18,500,arterial,0,.045,0,3,84);
  // Wider textured junction apron at Charsadda Chowk.
  roadSurface(42,42,arterial,0,.05,0,7,7);
  // Main road lane dividers and centre markings, stopping at the junction.
  for(const z of [-4.7,4.7]){
    for(let x=-235;x<=235;x+=14){
      if(Math.abs(x)<25)continue;
      box(5,.025,.13,paint,x,.105,z,false);
    }
  }
  // Double centre line on the main Sardaryab corridor.
  for(const z of [-.34,.34]){
    box(500,.026,.12,yellow,0,.11,z,false);
  }
  // Ring Road centre dashes.
  for(let z=-235;z<=235;z+=14){
    if(Math.abs(z)<25)continue;
    box(.13,.026,5,paint,.0,.112,z,false);
  }
  // Raised pedestrian crossings on each approach to the chowk.
  for(let n=-4;n<=4;n++){
    const offset=n*.95;
    box(5.6,.035,.52,paint,0,.13,offset-8,false);
    box(5.6,.035,.52,paint,0,.13,offset+8,false);
    box(.52,.035,5.6,paint,offset-8,.13,0,false);
    box(.52,.035,5.6,paint,offset+8,.13,0,false);
  }
  // Traffic islands and low kerbs guide vehicles through the junction.
  for(const side of [-1,1]){
    box(7,.18,1.1,concrete,side*14,.14,side*5.8,false);
    box(1.1,.18,7,concrete,side*5.8,.14,side*14,false);
  }
  // Road signs use canvas textures so their labels stay crisp in the 3D world.
  function roadSignTexture(title,subtitle){
    const canvas=document.createElement('canvas');canvas.width=512;canvas.height=160;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#14513d';ctx.fillRect(0,0,512,160);
    ctx.strokeStyle='#f4e8c9';ctx.lineWidth=9;ctx.strokeRect(7,7,498,146);
    ctx.fillStyle='#fff4d7';ctx.textAlign='center';ctx.font='bold 48px Arial';ctx.fillText(title,256,68);
    ctx.font='bold 25px Arial';ctx.fillText(subtitle,256,112);
    const tex=new THREE.CanvasTexture(canvas);tex.colorSpace=THREE.SRGBColorSpace;
    return new THREE.MeshBasicMaterial({map:tex});
  }
  function addRoadSign(title,subtitle,x,z,rotation=0){
    const pole=box(.22,3.7,.22,mat(0x666b68),x,1.85,z,false);
    const board=new THREE.Mesh(new THREE.BoxGeometry(7.2,2.25,.16),roadSignTexture(title,subtitle));
    board.position.set(x,3.65,z);board.rotation.y=rotation;scene.add(board);
  }
  addRoadSign('SARDARYAB','RIVER ROAD',-62,13,0);
  addRoadSign('CHARSADDA','CITY ROAD',-190,13,0);
  addRoadSign('NOWSHERA','GT ROAD',13,-78,Math.PI/2);
  addRoadSign('MARDAN','REGIONAL ROUTE',13,78,Math.PI/2);
  // Four traffic-signal poles at the main junction.
  for(const [sx,sz] of [[-12,-12],[12,-12],[-12,12],[12,12]]){
    box(.22,4.2,.22,mat(0x454a4b),sx,2.1,sz,false);
    box(.72,1.65,.42,mat(0x24282a),sx,3.75,sz,false);
    for(let lamp=0;lamp<3;lamp++){
      const bulb=new THREE.Mesh(new THREE.SphereGeometry(.19,10,8),mat([0xd33c32,0xd7b43c,0x3e9c58][lamp]));
      bulb.position.set(sx,4.28-lamp*.52,sz+.23);scene.add(bulb);
    }
  }
  // Streetlights along the arterial, spaced away from the crossing.
  for(let x=-220;x<=220;x+=44){
    if(Math.abs(x)<35)continue;
    for(const side of [-1,1]){
      const lx=x,lz=side*12.5;
      box(.18,5.6,.18,mat(0x555b5a),lx,2.8,lz,false);
      box(1.5,.12,.22,mat(0x555b5a),lx+.65,5.45,lz,false);
      box(.55,.12,.42,mat(0xffe2a0),lx+1.25,5.4,lz,false);
    }
  }
}
const rng=(a,b)=>a+Math.random()*(b-a);
const lotRandom=(x,z,salt=0)=>{const v=Math.sin(x*127.1+z*311.7+salt*74.7)*43758.5453;return v-Math.floor(v);};
// Rotate each ordinary building so its architectural front faces a different street direction.
function orientedDetailMatrix(x,y,z,cx,cz,angle){
  const dx=x-cx,dz=z-cz,c=Math.cos(angle),sn=Math.sin(angle);
  return new THREE.Matrix4().makeRotationY(angle).setPosition(cx+dx*c+dz*sn,y,cz-dx*sn+dz*c);
}
const windowMatrices=[];
const balconySlabMatrices=[],balconyRailMatrices=[],balconySideMatrices=[],roofTrimMatrices=[];
const shopEntrances=[];
let mainShop=null;
let shopDoor=null;
for(let x=-4;x<=4;x++)for(let z=-4;z<=4;z++){
  const isSpecialLot=(x===-1&&z===0)||(x===1&&z===0);
  // Reserve the four central lots for the civic park; keep buildings outside its footprint.
  const reservedForCentralPark=Math.abs(x*30+15)<38&&Math.abs(z*30+15)<38;
  const keepBuilding=!reservedForCentralPark&&(isSpecialLot||((Math.abs(x*13+z*7)%4)!==0));
  if(!(x===0&&z===0)&&keepBuilding){
    // Place each building in the middle of its city block, safely between roads.
    const isPakistaniHouse=x===-1&&z===0;
    const bx=x*30+15+(lotRandom(x,z,1)-.5)*1.4,bz=z*30+15+(lotRandom(x,z,2)-.5)*1.4,w=isPakistaniHouse?13:10+lotRandom(x,z,3)*3,d=isPakistaniHouse?12:10+lotRandom(x,z,4)*3,h=isPakistaniHouse?10.5:8+lotRandom(x,z,5)*21;
    const frontAngle=([0,Math.PI/2,Math.PI,-Math.PI/2])[(((x*17+z*31)%4)+4)%4];
    const isMainShop=x===1&&z===0;
    const facadeMaterial=isMainShop?facade(0xc47d55):buildingMats[Math.floor(lotRandom(x,z,6)*buildingMats.length)];
    if(isMainShop){
      mainShop={x:bx,z:bz,w,d,h};
      shopEntrances.push({x:bx,z:bz+d/2+1.25});
      // Build the shop as a real shell with an open doorway, not a solid box.
      const wall=facadeMaterial,thick=.38,doorWidth=2.25,shopWallHeight=4.2,frontZ=bz+d/2-thick/2;
      const upperH=Math.max(0,h-shopWallHeight);
      const upper=box(w,upperH,d,wall,bx,shopWallHeight+upperH/2,bz);cameraBlockers.push(upper);
      const leftSide=box(thick,shopWallHeight,d,wall,bx-w/2+thick/2,shopWallHeight/2,bz);cameraBlockers.push(leftSide);
      const rightSide=box(thick,shopWallHeight,d,wall,bx+w/2-thick/2,shopWallHeight/2,bz);cameraBlockers.push(rightSide);
      const backWall=box(w,shopWallHeight,thick,wall,bx,shopWallHeight/2,bz-d/2+thick/2);cameraBlockers.push(backWall);
      const sideWidth=(w-doorWidth)/2;
      const frontLeft=box(sideWidth,shopWallHeight,thick,wall,bx-w/2+sideWidth/2,shopWallHeight/2,frontZ);cameraBlockers.push(frontLeft);
      const frontRight=box(sideWidth,shopWallHeight,thick,wall,bx+w/2-sideWidth/2,shopWallHeight/2,frontZ);cameraBlockers.push(frontRight);
      const lintel=box(doorWidth,.42,thick,wall,bx,shopWallHeight-.21,frontZ);cameraBlockers.push(lintel);
      addCollider(bx-w/2+thick/2,bz,thick/2,d/2);
      addCollider(bx+w/2-thick/2,bz,thick/2,d/2);
      addCollider(bx,bz-d/2+thick/2,w/2,thick/2);
      addCollider(bx-w/2+sideWidth/2,bz+d/2-thick/2,sideWidth/2,thick/2);
      addCollider(bx+w/2-sideWidth/2,bz+d/2-thick/2,sideWidth/2,thick/2);
      // Keep the doorway clear; the hinged door swings out of the way.
      // Detailed wooden door sits in the real opening; interaction opens the shop.
      const frontDoorZ=bz+d/2+.08;
      const doorZ=frontDoorZ;
      const doorFrame=mat(0x493326),doorWood=mat(0x68432d),doorInset=mat(0x80563a),brass=mat(0xc49a50,.35);
      const doorFrameMesh=box(1.95,4.0,.22,doorFrame,bx,2.02,doorZ,false);cameraBlockers.push(doorFrameMesh);
      // Hinged wooden door: rotate the complete leaf around its left hinge.
      const doorPivot=new THREE.Group();
      doorPivot.position.set(bx-.79,0,doorZ+.13);
      scene.add(doorPivot);
      const addDoorPart=(geometry,material,x,y,z)=>{
        const part=new THREE.Mesh(geometry,material);
        part.position.set(x,y,z);part.castShadow=false;doorPivot.add(part);return part;
      };
      addDoorPart(new THREE.BoxGeometry(1.58,3.62,.12),doorWood,.79,1.88,0);
      addDoorPart(new THREE.BoxGeometry(.12,3.28,.035),doorInset,.15,1.88,.075);
      addDoorPart(new THREE.BoxGeometry(.12,3.28,.035),doorInset,1.43,1.88,.075);
      addDoorPart(new THREE.BoxGeometry(1.28,.12,.035),doorInset,.79,3.55,.075);
      const doorHandle=addDoorPart(new THREE.SphereGeometry(.075,10,8),brass,1.27,1.88,.14);
      shopDoor={pivot:doorPivot,angle:0,target:0,entrance:{x:bx,z:doorZ+.7}};
      // Warm signboard and a small canopy make the entrance easy to spot.
      box(4.4,.72,.24,mat(0x315b55),bx,4.55,doorZ+.02,false);
      box(4.65,.12,1.05,mat(0x9a5738),bx,4.13,doorZ+.48,false);
      for(let post=-1;post<=1;post+=2)box(.12,.8,.12,doorFrame,bx+post*2.05,3.75,doorZ+.48,false);
      box(.16,.16,.12,brass,bx-.22,4.56,doorZ+.16,false);
      box(.16,.16,.12,brass,bx+.22,4.56,doorZ+.16,false);
    }
    else if(isPakistaniHouse){
      // Custom two-storey Peshawar-style family house with a prepared front entrance.
      const wallMat=facade(0xd9cbb5),cream=facade(0xeee4d2),sand=facade(0xb89a75),darkStone=mat(0x655e55);
      const wood=mat(0x593a28),woodTrim=mat(0x8b6242),metal=mat(0x303b3d,.55),windowGlass=new THREE.MeshStandardMaterial({color:0x35596b,metalness:.25,roughness:.28});
      const front=bz+d/2,back=bz-d/2,sideL=bx-w/2,sideR=bx+w/2,thick=.42,doorW=2.25,groundH=3.65,topH=5.25,totalH=9.25;
      const houseWall=(ww,hh,dd,xx,yy,zz)=>{
        const mesh=box(ww,hh,dd,wallMat,xx,yy,zz);
        cameraBlockers.push(mesh);addCollider(xx,zz,ww/2,dd/2);return mesh;
      };
      houseWall(thick,totalH,d,sideL+thick/2,totalH/2,bz);
      houseWall(thick,totalH,d,sideR-thick/2,totalH/2,bz);
      houseWall(w,totalH,thick,bx,totalH/2,back+thick/2);
      const sideWidth=(w-doorW)/2;
      houseWall(sideWidth,groundH,thick,bx-w/2+sideWidth/2,groundH/2,front-thick/2);
      houseWall(sideWidth,groundH,thick,bx+w/2-sideWidth/2,groundH/2,front-thick/2);
      houseWall(doorW,.48,thick,bx,groundH-.24,front-thick/2);
      houseWall(w,topH,thick,bx,groundH+topH/2,front-thick/2);
      box(w,.28,d,mat(0x8c8172),bx,.05,bz,false);
      box(w+.15,.24,d+.15,mat(0x8c8172),bx,totalH+.08,bz,false);
      for(const [xx,zz,ww,dd] of [[bx,front,w,.28],[bx,back,w,.28],[sideL,bz,.28,d],[sideR,bz,.28,d]]){
        box(ww,.72,dd,cream,xx,totalH+.52,zz,false);
      }
      box(2.65,3.42,.16,darkStone,bx,1.78,front+.08,false);
      box(2.28,3.15,.12,wood,bx,1.62,front+.17,false);
      box(.12,2.85,.045,woodTrim,bx-1.02,1.62,front+.245,false);
      box(.12,2.85,.045,woodTrim,bx+1.02,1.62,front+.245,false);
      box(2.12,.12,.045,woodTrim,bx,3.12,front+.245,false);
      box(.07,.07,.08,mat(0xc49a50,.35),bx+.72,1.65,front+.31,false);
      for(let step=0;step<3;step++)box(2.8-step*.16,.18,.48,mat(0x9a9184),bx,.09+step*.16,front+.48+step*.42,false);
      for(const sx of [-1,1]){
        box(.34,3.55,.42,cream,bx+sx*6.05,1.82,front+.08,false);
        box(.52,.2,.55,sand,bx+sx*6.05,3.55,front+.08,false);
        box(.52,.2,.55,sand,bx+sx*6.05,.18,front+.08,false);
      }
      box(w+.15,.22,.48,sand,bx,3.82,front+.08,false);
      box(w+.15,.2,.48,sand,bx,9.35,front+.08,false);
      for(const wx of [-3.65,3.65]){
        box(2.25,1.85,.12,darkStone,bx+wx,6.65,front+.12,false);
        box(1.92,1.52,.08,windowGlass,bx+wx,6.65,front+.21,false);
        box(.12,1.68,.08,cream,bx+wx-1.02,6.65,front+.27,false);
        box(.12,1.68,.08,cream,bx+wx+1.02,6.65,front+.27,false);
        box(2.12,.12,.08,cream,bx+wx,7.48,front+.27,false);
        box(2.12,.12,.08,cream,bx+wx,5.82,front+.27,false);
        box(.07,1.5,.08,metal,bx+wx,6.65,front+.31,false);
        box(1.9,.07,.08,metal,bx+wx,6.65,front+.31,false);
      }
      box(9.2,.22,1.35,sand,bx,5.15,front+.55,false);
      box(9.2,.12,.12,metal,bx,5.72,front+1.12,false);
      for(let rail=-4;rail<=4;rail++)box(.075,.58,.075,metal,bx+rail*1.12,5.42,front+1.12,false);
      for(const side of [-1,1]){
        const sx=side<0?sideL-.025:sideR+.025;
        for(const yy of [2.2,6.5]){
          box(.08,1.45,1.65,windowGlass,sx,yy,bz-.5,false);
          box(.12,1.62,1.82,cream,sx,yy,bz-.5,false);
        }
        box(.72,.55,.62,mat(0xe4e0d6),bx+side*5.35,2.45,front-.9,false);
        box(.5,.08,.08,metal,bx+side*5.35,2.72,front-.9,false);
      }
      const tank=new THREE.Mesh(new THREE.CylinderGeometry(.82,.82,1.75,16),mat(0x8a9694));
      tank.position.set(bx+3.8,totalH+1.05,bz-2.8);tank.castShadow=true;scene.add(tank);
      box(1.8,.12,1.8,mat(0x777d79),bx+3.8,totalH+.2,bz-2.8,false);
      for(const sx of [-1,1]){
        box(.9,.55,.85,mat(0x9a7654),bx+sx*3.5,.28,front+.9,false);
        const shrub=new THREE.Mesh(new THREE.SphereGeometry(.48,10,8),mat(0x416b4c));
        shrub.position.set(bx+sx*3.5,.88,front+.9);scene.add(shrub);
      }
    }
    else{
      const b=box(w,h,d,facadeMaterial,bx,h/2,bz);b.rotation.y=frontAngle;addCollider(bx,bz,w/2+.45,d/2+.45);cameraBlockers.push(b);
    }
    const floors=Math.max(2,Math.floor(h/3.2));
    if(!isMainShop&&!isPakistaniHouse){
      // Repeated balconies and roof edging add depth to otherwise flat facades.
      for(let f=0;f<Math.min(floors,5);f++){
        const fy=2+f*3.1;
        if(fy>h-1)continue;
        const localFront=d/2+.52;
        balconySlabMatrices.push(orientedDetailMatrix(bx,fy-.68,bz+localFront,bx,bz,frontAngle));
        balconyRailMatrices.push(orientedDetailMatrix(bx,fy-.12,bz+localFront+.34,bx,bz,frontAngle));
        for(const side of [-1,1])balconySideMatrices.push(orientedDetailMatrix(bx+side*1.12,fy-.12,bz+localFront,bx,bz,frontAngle));
      }
      roofTrimMatrices.push(orientedDetailMatrix(bx,h+.12,bz+d/2,bx,bz,frontAngle));
    }
    for(let f=0;f<floors;f++){
      const y=2+f*3.1;if(y>h-1)continue;
      for(let wx=-1;wx<=1;wx++){
        if(isMainShop&&wx===0&&y<4.2)continue;
        windowMatrices.push(orientedDetailMatrix(bx+wx*w*.27,y,bz+d/2+.05,bx,bz,frontAngle));
      }
    }
    if(h>18){box(w*.45,.7,d*.45,mat(0x77756c),bx,h+.35,bz,false);}
    if(Math.abs(x)<=2&&Math.abs(z)<=2){const shopY=1.45;box(w*.78,.16,.8,mat([0x9b4e32,0x315b55,0x9a783d][(x-z+6)%3]),bx,shopY+1.25,bz+d/2+.48,false);box(w*.72,1.65,.12,mat(0x77736a),bx,shopY,bz+d/2+.12,false);for(let k=-2;k<=2;k++)box(.035,1.5,.035,mat(0xaaa18f),bx+k*w*.13,shopY,bz+d/2+.045,false);}
  }else if(!(x===0&&z===0)){
    // Open urban plots: small green courtyards and pocket parks between streets.
    const px=x*30+15,pz=z*30+15;
    box(15,.06,15,mat(0x667b55),px,.015,pz,false);
    for(const side of [-1,1]){
      const tree=new THREE.Mesh(new THREE.CylinderGeometry(.12,.17,1.7,7),mat(0x59452f));
      tree.position.set(px+side*4,.88,pz);scene.add(tree);
      const crown=new THREE.Mesh(new THREE.SphereGeometry(1.05,9,7),mat(0x416b4c));
      crown.position.set(px+side*4,2.05,pz);scene.add(crown);
    }
    box(5,.12,.65,mat(0x82725e),px, .28,pz+3,false);
  }
}
// Instanced architectural details keep the city detailed without hundreds of draw calls.
if(balconySlabMatrices.length){
  const slabs=new THREE.InstancedMesh(new THREE.BoxGeometry(2.5,.13,.95),mat(0x77746c),balconySlabMatrices.length);
  balconySlabMatrices.forEach((m,i)=>slabs.setMatrixAt(i,m));scene.add(slabs);
  const rails=new THREE.InstancedMesh(new THREE.BoxGeometry(2.5,.09,.09),mat(0x4b514f),balconyRailMatrices.length);
  balconyRailMatrices.forEach((m,i)=>rails.setMatrixAt(i,m));scene.add(rails);
  const sides=new THREE.InstancedMesh(new THREE.BoxGeometry(.09,.55,.8),mat(0x626763),balconySideMatrices.length);
  balconySideMatrices.forEach((m,i)=>sides.setMatrixAt(i,m));scene.add(sides);
}
if(roofTrimMatrices.length){
  const trims=new THREE.InstancedMesh(new THREE.BoxGeometry(12,.24,.32),mat(0x766e61),roofTrimMatrices.length);
  roofTrimMatrices.forEach((m,i)=>trims.setMatrixAt(i,m));scene.add(trims);
}
// Render all building windows in one instanced draw call.
if(windowMatrices.length){
  const windowMesh=new THREE.InstancedMesh(new THREE.BoxGeometry(1.45,1.15,.08),glassMat,windowMatrices.length);
  windowMatrices.forEach((matrix,index)=>windowMesh.setMatrixAt(index,matrix));
  scene.add(windowMesh);
}
// Street trees and simple lamps
for(let x=-4;x<=4;x+=2)for(let z=-4;z<=4;z+=2)for(const side of [-1]){
  const tx=x*30+side*7.5,tz=z*30+7.5;
  const trunk=new THREE.Mesh(new THREE.CylinderGeometry(.18,.25,2.4,7),mat(0x59452f));trunk.position.set(tx,1.2,tz);trunk.castShadow=true;scene.add(trunk);
  const crown=new THREE.Mesh(new THREE.SphereGeometry(1.65,9,7),mat(0x416b4c));crown.position.set(tx,3.1,tz);crown.castShadow=true;scene.add(crown);addCollider(tx,tz,.62,.62);
}
// Keep the original hand-placed city colliders. Do not auto-register every camera blocker as a solid collider.
// Camera blockers are for camera occlusion only. Solid gameplay colliders are the deliberately sized addCollider() shapes above; do not turn every decorative wall/door mesh into an extra overlapping player blocker.
console.info('Gameplay collision regions:',solidColliders.length,'camera-only meshes:',cameraBlockers.length);
// Player character: layered outfit, face details and articulated limbs
const player=new THREE.Group();scene.add(player);
const skin=mat(0xb87955),shirt=mat(0x253b50),jacket=mat(0x344f62),pants=mat(0x202832),shoe=mat(0x111820),hair=mat(0x211b19),white=mat(0xf1eee5),iris=mat(0x354b60);
const sphere=(parent,geometry,material,x,y,z)=>{const m=new THREE.Mesh(geometry,material);m.position.set(x,y,z);m.castShadow=true;m.receiveShadow=true;parent.add(m);return m;};
const torso=sphere(player,new THREE.CapsuleGeometry(.39,.72,6,12),jacket,0,1.42,0);
const chest=sphere(player,new THREE.BoxGeometry(.64,.5,.34),shirt,0,1.48,-.015);
const neck=sphere(player,new THREE.CylinderGeometry(.13,.15,.2,12),skin,0,1.98,0);
const headGroup=new THREE.Group();headGroup.position.y=2.18;player.add(headGroup);
sphere(headGroup,new THREE.SphereGeometry(.29,20,16),skin,0,0,0);
sphere(headGroup,new THREE.SphereGeometry(.30,18,12,0,Math.PI*2,0,Math.PI*.48),hair,0,.105,.015);
sphere(headGroup,new THREE.BoxGeometry(.18,.07,.24),hair,0,.22,-.12);
for(const side of [-1,1]){
  sphere(headGroup,new THREE.SphereGeometry(.045,10,8),white,side*.105,.025,-.25);
  sphere(headGroup,new THREE.SphereGeometry(.022,10,8),iris,side*.105,.025,-.289);
  sphere(headGroup,new THREE.SphereGeometry(.012,8,8),mat(0x10151a),side*.105,.025,-.307);
  sphere(headGroup,new THREE.SphereGeometry(.055,10,8),skin,side*.292,-.015,0);
}
const nose=sphere(headGroup,new THREE.ConeGeometry(.045,.11,10),skin,0,-.025,-.285);nose.rotation.x=-Math.PI/2;
const mouth=sphere(headGroup,new THREE.BoxGeometry(.09,.018,.012),mat(0x59382f),0,-.12,-.285);
for(const side of [-1,1]){
  const brow=sphere(headGroup,new THREE.CapsuleGeometry(.018,.09,3,6),hair,side*.105,.105,-.255);
  brow.rotation.z=side*-.08;
  const ear=sphere(headGroup,new THREE.SphereGeometry(.065,12,10),skin,side*.292,-.015,-.005);
  ear.scale.set(.55,1,.7);
}
const collar=sphere(player,new THREE.TorusGeometry(.19,.035,7,18),shirt,0,1.88,-.015);
collar.rotation.x=Math.PI/2;
const belt=sphere(player,new THREE.BoxGeometry(.55,.075,.36),mat(0x29221d),0,.99,0);
const hips=sphere(player,new THREE.BoxGeometry(.55,.22,.34),pants,0,.91,0);
const legs=[],arms=[],lowerLegs=[],lowerArms=[];
for(const side of [-1,1]){
  // Upper and lower limbs pivot independently at the knee and elbow.
  const leg=new THREE.Group();leg.position.set(side*.19,.91,0);player.add(leg);legs.push(leg);
  sphere(leg,new THREE.CapsuleGeometry(.13,.38,4,10),pants,0,-.2,0);
  sphere(leg,new THREE.SphereGeometry(.125,10,8),pants,0,-.41,0);
  const shin=new THREE.Group();shin.position.set(0,-.42,0);leg.add(shin);lowerLegs.push(shin);
  sphere(shin,new THREE.CapsuleGeometry(.105,.38,4,10),pants,0,-.2,0);
  sphere(shin,new THREE.BoxGeometry(.27,.14,.43),shoe,0,-.43,-.07);
  const arm=new THREE.Group();arm.position.set(side*.48,1.76,0);arm.rotation.z=side*.1;player.add(arm);arms.push(arm);
  sphere(arm,new THREE.CapsuleGeometry(.105,.34,4,10),jacket,0,-.17,0);
  sphere(arm,new THREE.SphereGeometry(.105,10,8),jacket,0,-.36,0);
  const forearm=new THREE.Group();forearm.position.set(0,-.36,0);arm.add(forearm);lowerArms.push(forearm);
  sphere(forearm,new THREE.CapsuleGeometry(.085,.3,4,10),jacket,0,-.15,0);
  sphere(forearm,new THREE.SphereGeometry(.11,12,10),skin,0,-.32,0);
  // Separate fingers and knuckles make the hands read more like human hands.
  for(let finger=0;finger<4;finger++){
    const offset=(finger-1.5)*.047;
    const digit=sphere(forearm,new THREE.CapsuleGeometry(.022,.105,3,7),skin,offset,-.405,.018);
    digit.rotation.z=(finger-1.5)*-.09;
    sphere(forearm,new THREE.SphereGeometry(.024,7,6),skin,offset,-.46,.018);
  }
  if(side===1){
    // Thumb curls around the weapon grip so the gun is visibly held, not floating.
    const thumb=sphere(forearm,new THREE.CapsuleGeometry(.045,.15,3,8),skin,.095,-.29,.045);
    thumb.rotation.z=-.72;thumb.rotation.x=.28;
  }
}

player.position.set(0,heightAt(0,8),8);player.rotation.y=Math.PI;
// Simple fictional weapon props attached to the player's right hand.
const weaponRoot=new THREE.Group();weaponRoot.position.set(0,-.12,-.02);lowerArms[1].add(weaponRoot);

// Keep the existing procedural character as a hidden fallback, while the
// existing player transform continues to drive movement, collisions and camera.
const legacyPlayerVisual=new THREE.Group();
legacyPlayerVisual.name='LEGACY_PROCEDURAL_PLAYER';
weaponRoot.removeFromParent();
for(const child of [...player.children])legacyPlayerVisual.add(child);
player.add(legacyPlayerVisual);
legacyPlayerVisual.visible=false;
const playerAvatar=new THREE.Group();
playerAvatar.name='KHALIL_AVATAR';
player.add(playerAvatar);
// Keep the selected weapon visible even while the character GLB is loading or if it fails.
playerAvatar.add(weaponRoot);
weaponRoot.position.set(.34,1.05,-.22);
weaponRoot.rotation.set(0,0,0);
let playerMixer=null;
let playerActions={};
let activePlayerAction=null;
let playerAnimationState='idle';
const khalilBones={};
const khalilRestRotations=new Map();
const khalilBoneOffsets={};
function playPlayerAnimation(state){
  playerAnimationState=state;
  if(!playerMixer)return;
  // Keep the working Mixamo idle and use separate Remy clips for each movement.
  const action=state==='idle'?playerActions.idle:
    state==='walk'?playerActions.walk:
    state==='run'?(playerActions.run||playerActions.walk):
    state==='jump'?playerActions.jump:null;
  if(!action){
    if(activePlayerAction){activePlayerAction.fadeOut(.12);activePlayerAction=null;}
    return;
  }
  if(action===activePlayerAction)return;
  if(activePlayerAction)activePlayerAction.fadeOut(.12);
  action.enabled=true;
  action.timeScale=1;
  action.setLoop(THREE.LoopRepeat,Infinity);
  action.clampWhenFinished=false;
  action.reset().fadeIn(.18).play();
  activePlayerAction=action;
}
function animateKhalilSkeleton(dt,state,phase,idleTime,upperBodyOnly=false){
  if(!Object.keys(khalilBones).length)return;
  const moving=state==='walk'||state==='run';
  const running=state==='run';
  const airborne=state==='jump';
  const speed=running?1.05:.72;
  const swing=moving?Math.sin(phase)*speed:0;
  const idle=Math.sin(idleTime*1.8);
  const firing=(performance.now()-lastShot)<420;
  const recoil=firing?-.48:0;
  const pose={
    hips:[airborne?-.38:idle*.055,0,0],
    spine:[airborne?-.34:(running?.12:0)+idle*.065+(firing?-.18:0),0,moving?Math.sin(phase)*.045:idle*.035],
    spine1:[airborne?-.2:idle*.035,0,0],
    spine2:[0,0,0],
    head:[airborne?.18:idle*.045,0,0],
    leftArm:[0,0,airborne?1.05:(moving?-.18-swing*.18:idle*.035)],
    rightArm:[0,0,airborne?-1.05:(moving?.18+swing*.18:recoil+idle*.035)],
    leftForeArm:[0,0,airborne?-.55:(moving?-.05-Math.max(0,-swing)*.12:idle*.018)],
    rightForeArm:[0,0,airborne?.55:(moving?.05+Math.max(0,swing)*.12:recoil*.9+idle*.018)],
    leftUpLeg:[airborne?-.95:swing,0,0],
    rightUpLeg:[airborne?-.95:-swing,0,0],
    leftLeg:[airborne?1.35:Math.max(0,-swing)*.95,0,0],
    rightLeg:[airborne?1.35:Math.max(0,swing)*.95,0,0],
    leftFoot:[airborne?-.38:0,0,0],
    rightFoot:[airborne?-.38:0,0,0]
  };
  const euler=new THREE.Euler();
  const delta=new THREE.Quaternion();
  // During the idle clip, gently correct the torso chain toward Remy's
  // neutral upright rest pose. This removes a slouched lean without freezing
  // the natural arm motion from the imported professional idle animation.
  if(upperBodyOnly&&!firing&&state!=='idle')return;
  for(const [key,angles] of Object.entries(pose)){
    if(upperBodyOnly){
      const allowed=state==='idle'
        ? ['hips','spine','spine1','spine2','head']
        : ['spine','spine1','spine2','head','rightArm','rightForeArm'];
      if(!allowed.includes(key))continue;
    }
    const bone=khalilBones[key],rest=khalilRestRotations.get(key);
    if(!bone||!rest)continue;
    euler.set(angles[0],angles[1],angles[2],'XYZ');
    delta.setFromEuler(euler);
    // Apply custom gameplay poses in each bone's own local space.
    // The imported walk clip is left untouched; these poses run only at idle,
    // in the air, or briefly during firing.
    const target=rest.clone().multiply(delta);
    bone.quaternion.slerp(target,1-Math.exp(18*dt));
  }
}
// Inspect the downloaded Mixamo idle FBX before binding it to Cool Man.
// This diagnostic does not alter the current character or its working walk action.
const idleFbxLoader=new FBXLoader();
idleFbxLoader.load('/models/CoolMan_Idle.fbx',(idleFbx)=>{
  const clips=idleFbx.animations||[];
  console.info('Cool Man idle FBX loaded; clips:',clips.map(clip=>({name:clip.name,duration:clip.duration,tracks:clip.tracks.length})));
  if(clips[0])console.info('Cool Man idle FBX track names:',clips[0].tracks.map(track=>track.name));
  const sourceBones=[];
  idleFbx.traverse(node=>{if(node.isBone)sourceBones.push(node.name);});
  console.info('Cool Man idle FBX bones:',sourceBones);
},undefined,error=>console.error('Cool Man idle FBX load failed:',error));

// Load Remy as the visible player character. Keep the existing player controller,
// weapons, camera, collision and vehicle systems unchanged.
const characterLoader=new FBXLoader();
characterLoader.load('/models/Remy.fbx',(avatar)=>{
  avatar.name='Remy';
  avatar.rotation.y=Math.PI;
  avatar.updateMatrixWorld(true);
  // Fit Remy to the same 2.85-unit player height used by the previous character.
  const bounds=new THREE.Box3().setFromObject(avatar);
  const size=bounds.getSize(new THREE.Vector3());
  if(size.y>0){
    const scale=2.85/size.y;
    avatar.scale.setScalar(scale);
    avatar.updateMatrixWorld(true);
    const fitted=new THREE.Box3().setFromObject(avatar);
    const center=fitted.getCenter(new THREE.Vector3());
    avatar.position.set(-center.x,-fitted.min.y,-center.z);
  }
  avatar.traverse(node=>{
    if(node.isMesh){
      node.castShadow=true;
      node.receiveShadow=true;
      if(node.material){
        const materials=Array.isArray(node.material)?node.material:[node.material];
        for(const material of materials){
          if(material){material.needsUpdate=true;}
        }
      }
    }
  });
  playerAvatar.add(avatar);

  // Map Remy's Mixamo bones for gameplay poses and weapon attachment.
  const normalizeBoneName=name=>(name||'').toLowerCase().replace(/[^a-z0-9]/g,'').replace(/\\d+$/,'');
  const remyBones=new Map();
  avatar.traverse(node=>{
    if(node.isBone){
      remyBones.set(normalizeBoneName(node.name),node.name);
      const n=normalizeBoneName(node.name);
      const has=part=>n.includes('mixamorig'+part);
      if(has('hips')&&!khalilBones.hips)khalilBones.hips=node;
      else if(has('spine2')&&!khalilBones.spine2)khalilBones.spine2=node;
      else if(has('spine1')&&!khalilBones.spine1)khalilBones.spine1=node;
      else if(has('spine')&&!/spine[12]/.test(n)&&!khalilBones.spine)khalilBones.spine=node;
      else if(has('head')&&!n.includes('headtop')&&!khalilBones.head)khalilBones.head=node;
      else if(has('leftupleg')&&!khalilBones.leftUpLeg)khalilBones.leftUpLeg=node;
      else if(has('rightupleg')&&!khalilBones.rightUpLeg)khalilBones.rightUpLeg=node;
      else if(has('leftleg')&&!n.includes('leftupleg')&&!khalilBones.leftLeg)khalilBones.leftLeg=node;
      else if(has('rightleg')&&!n.includes('rightupleg')&&!khalilBones.rightLeg)khalilBones.rightLeg=node;
      else if(has('leftfoot')&&!khalilBones.leftFoot)khalilBones.leftFoot=node;
      else if(has('rightfoot')&&!khalilBones.rightFoot)khalilBones.rightFoot=node;
      else if(has('leftarm')&&!n.includes('leftforearm')&&!khalilBones.leftArm)khalilBones.leftArm=node;
      else if(has('rightarm')&&!n.includes('rightforearm')&&!khalilBones.rightArm)khalilBones.rightArm=node;
      else if(has('leftforearm')&&!khalilBones.leftForeArm)khalilBones.leftForeArm=node;
      else if(has('rightforearm')&&!khalilBones.rightForeArm)khalilBones.rightForeArm=node;
    }
  });
  for(const [key,bone] of Object.entries(khalilBones)){
    if(bone)khalilRestRotations.set(key,bone.quaternion.clone());
  }
  console.info('Remy rig mapped:',Object.keys(khalilBones));

  // Mount the weapon visibly in Remy's right hand. Match the hand by its
  // normalized Mixamo name so minor FBX naming differences do not break it.
  let handBone=null;
  avatar.traverse(node=>{
    if(!node.isBone)return;
    const n=normalizeBoneName(node.name);
    if(n==='mixamorigrighthand'||n==='righthand')handBone=node;
  });
  weaponRoot.visible=true;
  weaponRoot.scale.setScalar(1.25);
  if(handBone){
    handBone.add(weaponRoot);
    // Keep the pistol geometry in the character's local forward-facing axes.
    // The previous compound rotation turned the small weapon away from view.
    // Keep the pistol slightly forward of the palm and large enough to read
    // clearly at the normal third-person camera distance.
    weaponRoot.position.set(0,-0.015,-0.10);
    weaponRoot.rotation.set(0,0,0);
    weaponRoot.scale.setScalar(2.35);
    weaponRoot.traverse(part=>{
      if(part.isMesh){
        part.visible=true;
        part.frustumCulled=false;
        part.renderOrder=1000;
        if(part.material){
          part.material=part.material.clone();
          part.material.depthTest=false;
          part.material.depthWrite=false;
          part.material.side=THREE.DoubleSide;
          part.material.needsUpdate=true;
        }
      }
    });
    console.info('Weapon attached visibly to Remy hand:',handBone.name);
  }else{
    playerAvatar.add(weaponRoot);
    weaponRoot.position.set(.34,1.12,-.30);
    weaponRoot.rotation.set(0,0,0);
    console.warn('Remy right-hand bone not found; using visible fallback weapon mount.');
  }

  playerMixer=new THREE.AnimationMixer(avatar);

  // Load the three dedicated Remy Mixamo animations and retarget their bone tracks.
  // Position tracks are intentionally excluded so animation cannot move Remy away
  // from the game controller's position.
  const remyAnimationLoader=new FBXLoader();
  const loadRemyAnimation=(file,state)=>{
    remyAnimationLoader.load('/models/'+file,(source)=>{
      const sourceClip=source.animations&&source.animations[0];
      if(!sourceClip){console.warn(file+' contains no animation clip');return;}
      const clip=sourceClip.clone();
      let mapped=0;
      clip.tracks=clip.tracks.filter(track=>{
        const dot=track.name.lastIndexOf('.');
        if(dot<0||track.name.slice(dot+1)!=='quaternion')return false;
        const targetName=remyBones.get(normalizeBoneName(track.name.slice(0,dot)));
        if(!targetName)return false;
        track.name=targetName+'.quaternion';
        mapped++;
        return true;
      });
      if(!mapped){console.warn(file+' retarget failed: no matching Mixamo bones');return;}
      clip.name='Remy_'+state.charAt(0).toUpperCase()+state.slice(1);
      playerActions[state]=playerMixer.clipAction(clip);
      console.info('Remy '+state+' animation retargeted:',mapped,'tracks');
      if(playerAnimationState===state)playPlayerAnimation(state);
    },undefined,error=>console.error(file+' load failed:',error));
  };
  loadRemyAnimation('Remy_Walk.fbx','walk');
  loadRemyAnimation('Remy_Run.fbx','run');
  loadRemyAnimation('Remy_Jump.fbx','jump');

  // Reuse the known working Cool Man walk clip only as a fallback if Remy Walk fails.
  const walkSourceLoader=new GLTFLoader();
  walkSourceLoader.load('/models/CoolMan.glb',(walkSource)=>{
    const sourceClip=(walkSource.animations||[]).find(clip=>/walk|move/i.test(clip.name));
    if(!sourceClip){console.warn('No existing walk clip found in CoolMan.glb');return;}
    const clip=sourceClip.clone();
    let mapped=0;
    clip.tracks=clip.tracks.filter(track=>{
      const dot=track.name.lastIndexOf('.');
      if(dot<0)return false;
      const property=track.name.slice(dot+1);
      if(property!=='quaternion')return false;
      const sourceName=track.name.slice(0,dot);
      const targetName=remyBones.get(normalizeBoneName(sourceName));
      if(!targetName)return false;
      track.name=targetName+'.quaternion';
      mapped++;
      return true;
    });
    if(mapped){
      clip.name='Remy_Walk';
      playerActions.walk=playerMixer.clipAction(clip);
      console.info('Remy walk animation retargeted:',mapped,'tracks');
      if(playerAnimationState==='walk'||playerAnimationState==='run')playPlayerAnimation(playerAnimationState);
    }else console.warn('Remy walk retarget failed: no matching Mixamo bones');
  },undefined,error=>console.error('Cool Man walk source failed:',error));

  // Retarget the existing Mixamo idle FBX to Remy's skeleton.
  const idleFbxLoader=new FBXLoader();
  idleFbxLoader.load('/models/CoolMan_Idle.fbx',(idleFbx)=>{
    const sourceClip=idleFbx.animations&&idleFbx.animations[0];
    if(!sourceClip){console.warn('Idle FBX contains no animation clip');return;}
    const idleClip=sourceClip.clone();
    let mapped=0,missing=0;
    idleClip.tracks=idleClip.tracks.filter(track=>{
      const dot=track.name.lastIndexOf('.');
      if(dot<0||track.name.slice(dot+1)!=='quaternion')return false;
      const targetName=remyBones.get(normalizeBoneName(track.name.slice(0,dot)));
      if(!targetName){missing++;return false;}
      track.name=targetName+'.quaternion';
      mapped++;
      return true;
    });
    if(mapped){
      idleClip.name='Remy_Idle';
      playerActions.idle=playerMixer.clipAction(idleClip);
      playerActions.idle.setLoop(THREE.LoopRepeat,Infinity);
      console.info('Remy idle animation retargeted:',{mappedTracks:mapped,unmatchedTracks:missing});
      if(playerAnimationState==='idle')playPlayerAnimation('idle');
    }else console.warn('Remy idle retarget failed: no matching Mixamo bones');
  },undefined,error=>console.error('Idle FBX load failed:',error));

  legacyPlayerVisual.visible=false;
  playerAvatar.visible=true;
  console.info('Remy character loaded; embedded clips:',(avatar.animations||[]).map(clip=>clip.name));
  notify('Remy character ready');
},undefined,error=>{
  console.error('Remy character load failed:',error);
  notify('Remy model failed to load');
});
const weaponMetal=mat(0x252b30,.48),weaponGrip=mat(0x4a3025),weaponAccent=mat(0x777f82,.5);
let weaponMeshes=[];
function buildWeapon(kind){
  weaponMeshes.forEach(m=>weaponRoot.remove(m));weaponMeshes=[];
  const add=(geo,material,x,y,z)=>{const visibleMaterial=material.clone();visibleMaterial.depthTest=false;visibleMaterial.depthWrite=false;visibleMaterial.side=THREE.DoubleSide;const m=new THREE.Mesh(geo,visibleMaterial);m.position.set(x,y,z);m.renderOrder=1000;m.frustumCulled=false;weaponRoot.add(m);weaponMeshes.push(m);return m;};
  if(kind===0){
    add(new THREE.BoxGeometry(.16,.17,.48),weaponMetal,0,0,0);
    add(new THREE.BoxGeometry(.12,.25,.14),weaponGrip,0,-.18,.12);
    add(new THREE.CylinderGeometry(.035,.035,.42,8),weaponMetal,0,.015,-.42).rotation.x=Math.PI/2;
  }else if(kind===1){
    add(new THREE.BoxGeometry(.19,.2,.72),weaponMetal,0,.02,-.08);
    add(new THREE.BoxGeometry(.14,.32,.18),weaponGrip,0,-.22,.1);
    add(new THREE.CylinderGeometry(.04,.04,.55,8),weaponMetal,0,.015,-.62).rotation.x=Math.PI/2;
    add(new THREE.BoxGeometry(.12,.22,.2),weaponMetal,0,-.19,-.12);
  }else{
    add(new THREE.BoxGeometry(.2,.2,.95),weaponMetal,0,.02,-.12);
    add(new THREE.BoxGeometry(.15,.3,.2),weaponGrip,0,-.2,.12);
    add(new THREE.CylinderGeometry(.055,.055,.68,8),weaponAccent,0,.02,-.72).rotation.x=Math.PI/2;
    add(new THREE.BoxGeometry(.17,.12,.32),weaponGrip,0,-.08,-.38);
  }
}
const weaponData=[
  {name:'PISTOL',capacity:12,ammo:12,damage:50,delay:360,reload:1.25},
  {name:'SMG',capacity:30,ammo:30,damage:25,delay:115,reload:1.7},
  {name:'SHOTGUN',capacity:6,ammo:6,damage:85,delay:780,reload:2.0}
];
let weaponIndex=0,reloading=false,reloadEnds=0,lastShot=0;
buildWeapon(weaponIndex);

let walkPhase=0,idlePhase=0,playerMoving=false;
// Player's parked car
const car=new THREE.Group();scene.add(car);car.position.set(4,0,4);
const bodyMat=mat(0x9b302b,.4),dark=mat(0x171c21,.55),rubber=mat(0x101214);
const chassis=new THREE.Mesh(new THREE.BoxGeometry(2.2,.65,4.2),bodyMat);chassis.position.y=.85;chassis.castShadow=true;car.add(chassis);
const cabin=new THREE.Mesh(new THREE.BoxGeometry(1.75,.78,2.05),glassMat);cabin.position.set(0,1.52,-.2);cabin.castShadow=true;car.add(cabin);
const hood=new THREE.Mesh(new THREE.BoxGeometry(2.05,.18,1.05),bodyMat);hood.position.set(0,1.12,-1.48);car.add(hood);
const carWheels=[];
for(const x of [-1,1])for(const z of [-1.35,1.35]){
  const wheelPivot=new THREE.Group();
  wheelPivot.position.set(x,.48,z);
  car.add(wheelPivot);
  const rollingPivot=new THREE.Group();
  wheelPivot.add(rollingPivot);
  const wheel=new THREE.Mesh(new THREE.CylinderGeometry(.42,.42,.28,16),rubber);
  wheel.rotation.z=Math.PI/2;
  wheel.castShadow=true;
  rollingPivot.add(wheel);
  carWheels.push({pivot:wheelPivot,rollPivot:rollingPivot,wheel,front:z<0});
}
for(const x of [-.72,.72]){const light=new THREE.Mesh(new THREE.BoxGeometry(.35,.18,.06),mat(0xffe9b0));light.position.set(x,.92,-2.13);car.add(light);}
car.rotation.y=0;

// Reuse only the compact car from the downloaded GLB. The five houses are never
// added to the scene, so this restores the detailed car without restoring the houses.
const assetLoader=new GLTFLoader();
assetLoader.load('/models/5_lots_terrace_houses.glb',(gltf)=>{
  const development=gltf.scene;
  development.updateMatrixWorld(true);
  let sourceCar=development.getObjectByName('Compact_Car_24_-_FU_-_014');
  if(!sourceCar){
    const candidates=[];
    development.traverse(node=>{
      if(node!==development && /^Compact_Car_24_-_FU_-_014(?:_|$)/i.test(node.name)){
        const bounds=new THREE.Box3().setFromObject(node);
        if(!bounds.isEmpty()){
          const size=bounds.getSize(new THREE.Vector3());
          const volume=size.x*size.y*size.z;
          if(size.x>.5 && size.z>.5 && volume>.2)candidates.push({node,volume});
        }
      }
    });
    candidates.sort((a,b)=>b.volume-a.volume);
    sourceCar=candidates[0]?.node||null;
  }
  if(!sourceCar){
    console.warn('Compact car model was not found in the GLB.');
    notify('Detailed car model not found · Using the basic car');
    return;
  }
  // Temporary model inspection: report the imported car's actual mesh layout
  // so wheel parts can be identified from real geometry instead of guessed names.
  sourceCar.updateWorldMatrix(true,true);
  const modelParts=[];
  sourceCar.traverse(node=>{
    if(!node.isMesh||!node.geometry)return;
    const partBounds=new THREE.Box3().setFromObject(node);
    if(partBounds.isEmpty())return;
    const partSize=partBounds.getSize(new THREE.Vector3());
    const partCenter=partBounds.getCenter(new THREE.Vector3());
    modelParts.push({name:node.name||'(unnamed)',parent:node.parent?.name||'',x:+partCenter.x.toFixed(3),y:+partCenter.y.toFixed(3),z:+partCenter.z.toFixed(3),width:+partSize.x.toFixed(3),height:+partSize.y.toFixed(3),length:+partSize.z.toFixed(3)});
  });
  console.group('OPEN CITY · IMPORTED CAR MODEL INSPECTION');
  console.log('Mesh parts found:',modelParts.length);
  console.table(modelParts);
  console.log('Full model object:',sourceCar);
  console.groupEnd();
  const bounds=new THREE.Box3().setFromObject(sourceCar);
  const center=bounds.getCenter(new THREE.Vector3());
  const axis=new THREE.Vector3().setFromMatrixColumn(sourceCar.matrixWorld,0).normalize();
  const yaw=-Math.atan2(axis.z,axis.x);
  const normalize=new THREE.Matrix4().makeRotationY(yaw).multiply(
    new THREE.Matrix4().makeTranslation(-center.x,-bounds.min.y,-center.z)
  );
  const detailedCar=new THREE.Group();
  const preparedMeshes=[];
  const allBounds=new THREE.Box3();
  sourceCar.traverse(source=>{
    if(!source.isMesh)return;
    // Keep the imported model's original materials exactly as authored.
    // This preserves factory body paint, glass, tyres, rims, headlights,
    // taillights, grille, chrome and interior materials without recolouring.
    const geometry=source.geometry.clone();
    geometry.applyMatrix4(source.matrixWorld);
    geometry.applyMatrix4(normalize);
    geometry.computeBoundingBox();
    const bounds=geometry.boundingBox.clone();
    allBounds.union(bounds);
    preparedMeshes.push({geometry,material:source.material,bounds,sourceName:source.name||''});
  });
  const originalSize=allBounds.getSize(new THREE.Vector3());
  const originalCenter=allBounds.getCenter(new THREE.Vector3());
  // Driving controls use -Z as forward. Rotate the imported geometry 90°
  // when its length is along X, so the visible nose matches the movement.
  const axisCorrection=originalSize.x>originalSize.z?Math.PI/2:0;
  // The model was already centered horizontally and placed on the ground
  // by normalize. Rotate around its origin only; do not shift it down again.
  const alignGeometry=new THREE.Matrix4().makeRotationY(axisCorrection);
  const alignedBounds=new THREE.Box3();
  preparedMeshes.forEach(part=>{
    part.geometry.applyMatrix4(alignGeometry);
    part.geometry.computeBoundingBox();
    part.bounds=part.geometry.boundingBox.clone();
    alignedBounds.union(part.bounds);
  });
  const carSize=alignedBounds.getSize(new THREE.Vector3());
  const carCenter=alignedBounds.getCenter(new THREE.Vector3());
  const wheelParts=[];
  // The source GLB combines all four tyres into one mesh (and the zinc rims
  // into another). Split those disconnected wheel islands into four meshes.
  const tyrePart=preparedMeshes.find(part=>/builtInMatBlackTyre/i.test(part.sourceName||''));
  const wheelClusters=[];
  function splitWheelGeometry(geometry,centers){
    const source=geometry.index?geometry.toNonIndexed():geometry.clone();
    const position=source.getAttribute('position');
    const groups=centers.map(()=>[]);
    for(let i=0;i<position.count;i+=3){
      const cx=(position.getX(i)+position.getX(i+1)+position.getX(i+2))/3;
      const cz=(position.getZ(i)+position.getZ(i+1)+position.getZ(i+2))/3;
      let best=0,bestDistance=Infinity;
      for(let k=0;k<centers.length;k++){
        const dx=cx-centers[k].x,dz=cz-centers[k].z;
        const distance=dx*dx+dz*dz;
        if(distance<bestDistance){bestDistance=distance;best=k;}
      }
      groups[best].push(i,i+1,i+2);
    }
    return groups.map(indices=>{
      const part=new THREE.BufferGeometry();
      for(const [name,attribute] of Object.entries(source.attributes)){
        const values=[];
        for(const index of indices)for(let c=0;c<attribute.itemSize;c++)values.push(attribute.array[index*attribute.itemSize+c]);
        part.setAttribute(name,new THREE.Float32BufferAttribute(values,attribute.itemSize,attribute.normalized));
      }
      part.computeBoundingBox();part.computeBoundingSphere();
      return part;
    });
  }
  if(tyrePart){
    const pos=tyrePart.geometry.getAttribute('position');
    let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;
    for(let i=0;i<pos.count;i++){
      const x=pos.getX(i),z=pos.getZ(i);
      minX=Math.min(minX,x);maxX=Math.max(maxX,x);
      minZ=Math.min(minZ,z);maxZ=Math.max(maxZ,z);
    }
    // Start at the four corners of the tyre mesh's horizontal footprint,
    // then refine the centres from the nearest tyre vertices.
    const centers=[
      {x:minX,z:minZ},{x:minX,z:maxZ},
      {x:maxX,z:minZ},{x:maxX,z:maxZ}
    ];
    for(let pass=0;pass<12;pass++){
      const sums=centers.map(()=>({x:0,z:0,n:0}));
      for(let i=0;i<pos.count;i++){
        const x=pos.getX(i),z=pos.getZ(i);
        let best=0,bestDistance=Infinity;
        for(let k=0;k<4;k++){
          const dx=x-centers[k].x,dz=z-centers[k].z,d=dx*dx+dz*dz;
          if(d<bestDistance){bestDistance=d;best=k;}
        }
        sums[best].x+=x;sums[best].z+=z;sums[best].n++;
      }
      sums.forEach((sum,k)=>{if(sum.n){centers[k].x=sum.x/sum.n;centers[k].z=sum.z/sum.n;}});
    }
    wheelClusters.push(...centers);
  }
  preparedMeshes.forEach(({geometry,material,bounds,sourceName})=>{
    const isTyre=/builtInMatBlackTyre/i.test(sourceName||'');
    const isWheelRim=/Metal_-_Zinc/i.test(sourceName||'');
    if((isTyre||isWheelRim)&&wheelClusters.length===4){
      const pieces=splitWheelGeometry(geometry,wheelClusters);
      pieces.forEach((piece,index)=>{
        piece.computeBoundingBox();
        const center=piece.boundingBox.getCenter(new THREE.Vector3());
        const pieceSize=piece.boundingBox.getSize(new THREE.Vector3());
        // A tyre spins around its axle: the axle is the thinnest dimension
        // of the individual wheel mesh, not necessarily the car's X axis.
        const rollAxis=pieceSize.x<=pieceSize.y&&pieceSize.x<=pieceSize.z?'x':pieceSize.y<=pieceSize.z?'y':'z';
        const mesh=new THREE.Mesh(piece,material);
        mesh.position.set(-center.x,-center.y,-center.z);
        mesh.castShadow=true;mesh.receiveShadow=true;
        wheelParts.push({mesh,center,cluster:index,rollAxis,pieceSize});
      });
      return;
    }
    const mesh=new THREE.Mesh(geometry,material);
    mesh.castShadow=true;mesh.receiveShadow=true;
    geometry.translate(-carCenter.x,0,-carCenter.z);
    detailedCar.add(mesh);
  });
  const size=alignedBounds.getSize(new THREE.Vector3());
  const scale=5.6/Math.max(size.x,size.z);
  detailedCar.scale.setScalar(scale);
  while(car.children.length)car.remove(car.children[0]);
  carWheels.length=0;
  car.add(detailedCar);
  // Tyre rubber and metal rims are separate material meshes. Put both
  // pieces for each corner on the SAME axle pivot, at the tyre's true centre.
  const axlePivots=new Map();
  wheelParts.forEach(({mesh,center,cluster})=>{
    const axleCenter=wheelClusters[cluster];
    let pivot=axlePivots.get(cluster);
    if(!pivot){
      pivot=new THREE.Group();
      // Outer pivot steers around the axle centre; its child spins independently.
      pivot.position.set(axleCenter.x-carCenter.x,center.y,axleCenter.z-carCenter.z);
      pivot.userData.front=axleCenter.z<carCenter.z;
      detailedCar.add(pivot);
      const rollingPivot=new THREE.Group();
      rollingPivot.name='COMPACT_ROLL_PIVOT_'+cluster;
      pivot.add(rollingPivot);
      axlePivots.set(cluster,{steering:pivot,rolling:rollingPivot});
      carWheels.push({pivot,rollPivot:rollingPivot,wheel:null,front:pivot.userData.front,rollAxis:wheelParts.find(part=>part.cluster===cluster)?.rollAxis||'x'});
    }
    // Offset each wheel mesh into the rolling pivot's local axle-centred space.
    const pivots=axlePivots.get(cluster);
    mesh.position.set(-(axleCenter.x),-center.y,-(axleCenter.z));
    pivots.rolling.add(mesh);
  });
  console.info('Detailed compact car loaded with '+wheelParts.length+' articulated wheel parts. Five-house development was not added.');
},undefined,error=>{
  console.error('Could not load compact car from GLB',error);
  notify('Detailed car could not load · Using the basic car');
});

// Five-house buildings remain removed.

// Mixed city traffic: sedans, vans, buses and motorcycles share the road lanes.
const trafficCars=[];
const trafficPaint=[0x2f6b8a,0xd7d0bd,0x27634c,0xb58a32,0x555b66,0x8b3e32,0x3d7890,0xc4c0b5];
function makeTrafficVehicle(type,color){
  const vehicle=new THREE.Group();
  const paint=mat(color,.48);
  const addPart=(geometry,material,x,y,z)=>{const part=new THREE.Mesh(geometry,material);part.position.set(x,y,z);part.castShadow=true;part.receiveShadow=true;vehicle.add(part);return part;};
  if(type==='bus'){
    addPart(new THREE.BoxGeometry(2.25,1.65,6.2),paint,0,1.12,0);
    addPart(new THREE.BoxGeometry(2.28,.72,5.65),glassMat,0,1.48,-.05);
    for(let z=-2.35;z<=2.36;z+=.92)for(const x of [-1.14,1.14])addPart(new THREE.BoxGeometry(.035,.48,.62),mat(0xe4e0d2),x,1.48,z);
  }else if(type==='van'){
    addPart(new THREE.BoxGeometry(2,1.35,4.25),paint,0,.98,0);
    addPart(new THREE.BoxGeometry(1.72,.58,1.65),glassMat,0,1.68,-1.02);
  }else if(type==='motorcycle'){
    addPart(new THREE.BoxGeometry(.48,.48,1.35),paint,0,.82,0);
    addPart(new THREE.SphereGeometry(.28,10,8),mat(0x252a30),0,1.18,-.12);
    for(const z of [-.65,.62]){const wheel=addPart(new THREE.TorusGeometry(.31,.09,7,12),rubber,0,.38,z);wheel.rotation.y=Math.PI/2;}
  }else{
    addPart(new THREE.BoxGeometry(1.75,.58,3.25),paint,0,.68,0);
    addPart(new THREE.BoxGeometry(1.42,.68,1.55),glassMat,0,1.25,-.12);
  }
  if(type!=='motorcycle'){
    const wheelZ=type==='bus'?2.35:type==='van'?1.48:1.02;
    const wheelX=type==='bus'?1.14:type==='van'?1.02:.89;
    for(const wx of [-1,1])for(const wz of [-1,1]){
      const tire=addPart(new THREE.CylinderGeometry(type==='bus'?.38:.31,type==='bus'?.38:.31,.2,12),rubber,wx*wheelX,.38,wz*wheelZ);
      tire.rotation.z=Math.PI/2;
    }
  }
  scene.add(vehicle);
  vehicle.userData.collisionRadius=type==='bus'?2.15:type==='van'?1.55:type==='motorcycle'?.48:1.2;vehicle.userData.vx=0;vehicle.userData.vz=0;vehicle.userData.mass=type==='bus'?7:type==='van'?3.5:type==='motorcycle'?.65:2.4;
  return vehicle;
}
const trafficTypes=['sedan','van','bus','motorcycle','sedan','van','motorcycle','bus','sedan','van','sedan','motorcycle'];
for(let i=0;i<12;i++){
  const horizontal=i<6;
  const roadIndex=(i%6)-3;
  const type=trafficTypes[i];
  const vehicle=makeTrafficVehicle(type,trafficPaint[i%trafficPaint.length]);
  const lane=(i%2===0?-2.35:2.35);
  const direction=i%2===0?1:-1;
  const start=-120+(i%6)*43;
  if(horizontal){
    vehicle.position.set(start,0,roadIndex*30+lane);
    vehicle.rotation.y=direction>0?Math.PI/2:-Math.PI/2;
  }else{
    vehicle.position.set(roadIndex*30+lane,0,start);
    vehicle.rotation.y=direction>0?0:Math.PI;
  }
  const speed=type==='bus'?4.2:type==='motorcycle'?8.2:5.5+(i%4)*1.1;
  trafficCars.push({vehicle,horizontal,direction,speed});
}


// Pedestrians: lightweight low-poly people walking along the pavements.
const pedestrians=[];
const pedestrianClothes=[0x315f82,0x8b4938,0x526b48,0x6d557f,0xb28a42,0x39434b];
function makePedestrian(index){
  const person=new THREE.Group();
  const clothes=mat(pedestrianClothes[index%pedestrianClothes.length]);
  const trousers=mat(index%2?0x303943:0x4c4b43);
  const head=sphere(person,new THREE.SphereGeometry(.19,10,8),skin,0,1.55,0);
  sphere(person,new THREE.CapsuleGeometry(.22,.48,3,7),clothes,0,1.02,0);
  const leftLeg=new THREE.Group(),rightLeg=new THREE.Group();
  leftLeg.position.set(-.11,.76,0);rightLeg.position.set(.11,.76,0);
  person.add(leftLeg,rightLeg);
  sphere(leftLeg,new THREE.CapsuleGeometry(.075,.48,3,6),trousers,0,-.27,0);
  sphere(rightLeg,new THREE.CapsuleGeometry(.075,.48,3,6),trousers,0,-.27,0);
  const leftArm=new THREE.Group(),rightArm=new THREE.Group();
  leftArm.position.set(-.27,1.2,0);rightArm.position.set(.27,1.2,0);
  person.add(leftArm,rightArm);
  sphere(leftArm,new THREE.CapsuleGeometry(.065,.38,3,6),clothes,0,-.22,0);
  sphere(rightArm,new THREE.CapsuleGeometry(.065,.38,3,6),clothes,0,-.22,0);
  scene.add(person);
  person.userData.collisionRadius=.34;person.userData.vx=0;person.userData.vz=0;person.userData.mass=1;
  const lane=index%2===0?1:-1;
  const road=(Math.floor(index/2)%7-3)*30;
  const along=index%4<2?'z':'x';
  const start=-115+(index*29)%230;
  if(along==='z')person.position.set(road+lane*6.95,0,start);
  else person.position.set(start,0,road+lane*6.95);
  person.rotation.y=along==='z'?(lane>0?Math.PI:0):(lane>0?Math.PI/2:-Math.PI/2);
  pedestrians.push({person,along,direction:index%2===0?1:-1,speed:0.65+(index%4)*.16,phase:index*.8,leftLeg,rightLeg,leftArm,rightArm,health:100,dead:false});
}
for(let i=0;i<12;i++)makePedestrian(i);

// First enterable shop: furnished inside the actual shop building.
if(mainShop){
  const {x:sx,z:sz,w:sw,d:sd}=mainShop;
  const floor=box(sw-.8,.16,sd-.8,mat(0x8b7961),sx,.02,sz,false);
  // Interior wall finishes and warm ceiling lights.
  box(sw-.9,.08,sd-.9,mat(0xd6c5a8),sx,4.12,sz,false);
  for(const lx of [-sw*.25,sw*.25]){
    const lamp=box(.5,.08,.5,mat(0xffd88a),sx+lx,4.0,sz-.2,false);
  }
  // Wooden sales counter and rear product shelving, all within the building footprint.
  const counterZ=sz-.65;
  const counter=box(sw*.58,.92,.62,mat(0x65452f),sx,.52,counterZ,false);
  const counterTop=box(sw*.61,.12,.7,mat(0x9b7449),sx,1.04,counterZ,false);
  const shelfZ=sz-sd*.36;
  const shelf=box(sw*.72,1.85,.34,mat(0x76543a),sx,.96,shelfZ,false);
  for(let j=0;j<3;j++){
    const shelfBoard=box(sw*.73,.09,.42,mat(0x9b7449),sx,.42+j*.55,shelfZ+.23,false);
    for(let i=0;i<5;i++){
      const product=box(.42,.34,.32,mat([0xb75a3d,0x4f8a70,0xd0a84f,0x527b9d][(i+j)%4]),sx-sw*.29+i*sw*.145,.64+j*.55,shelfZ+.02,false);
      
    }
  }
  for(let i=0;i<4;i++)box(.42,.38,.42,mat([0xc28d45,0x527b65,0x9d5948,0xd5c8a5][i]),sx-sw*.22+i*sw*.145,1.42,counterZ-.12,false);
}
let insideShop=false;
let activeShopEntrance=null;

// Shared circle-based collision checks for vehicles, pedestrians and the player.
function actorBlockedAt(x,z,radius,ignore,includeCrowd=true){
  const overlaps=(other,otherRadius)=>other!==ignore&&Math.hypot(x-other.position.x,z-other.position.z)<radius+otherRadius;
  if(!driving&&overlaps(player,.48))return true;
  if(overlaps(car,1.55))return true;
  // The player and driven car collide with all actors. AI actors only check
  // the player and car, so pedestrians/traffic cannot deadlock one another.
  if(includeCrowd){
    for(const t of trafficCars)if(overlaps(t.vehicle,t.vehicle.userData.collisionRadius))return true;
    for(const p of pedestrians)if(!p.dead&&overlaps(p.person,p.person.userData.collisionRadius))return true;
  }
  return false;
}


const weaponHud=document.querySelector('#weapon-hud');
const ammoHud=document.querySelector('#ammo-count');
const weaponNameHud=document.querySelector('#weapon-name');
const aimRaycaster=new THREE.Raycaster();
const aimCenter=new THREE.Vector2(0,0);
const shotEffects=[];
function updateWeaponHud(){
  const w=weaponData[weaponIndex];
  weaponNameHud.textContent=w.name;
  ammoHud.textContent=reloading?'RELOADING…':w.ammo+' / '+w.capacity;
}
function switchWeapon(){
  if(driving||insideShop)return;
  weaponIndex=(weaponIndex+1)%weaponData.length;
  reloading=false;buildWeapon(weaponIndex);updateWeaponHud();
  notify('Weapon: '+weaponData[weaponIndex].name);
}
function reloadWeapon(){
  if(driving||insideShop||reloading)return;
  const w=weaponData[weaponIndex];
  if(w.ammo===w.capacity){notify('Magazine is already full');return;}
  reloading=true;reloadEnds=performance.now()+w.reload*1000;
  updateWeaponHud();notify('Reloading '+w.name+'…');
}
function makeShotLine(start,end){
  const geometry=new THREE.BufferGeometry().setFromPoints([start,end]);
  const line=new THREE.Line(geometry,new THREE.LineBasicMaterial({color:0xffd27a,transparent:true,opacity:.9}));
  scene.add(line);shotEffects.push({object:line,life:.075});
}
function fireWeapon(){
  if(driving||insideShop||reloading)return;
  const w=weaponData[weaponIndex],now=performance.now();
  if(now-lastShot<w.delay)return;
  if(w.ammo<=0){notify('Out of ammo · Press R to reload');return;}
  lastShot=now;w.ammo--;updateWeaponHud();
  camera.updateMatrixWorld();
  aimRaycaster.setFromCamera(aimCenter,camera);
  aimRaycaster.far=95;
  const targets=[];
  for(const p of pedestrians){if(!p.dead&&p.person.visible)targets.push(...p.person.children);}
  const hits=aimRaycaster.intersectObjects(targets,true);
  weaponRoot.updateMatrixWorld(true);
  const muzzleZ=[-.65,-.91,-1.08][weaponIndex];
  const start=new THREE.Vector3(0,.02,muzzleZ).applyMatrix4(weaponRoot.matrixWorld);
  let end=aimRaycaster.ray.origin.clone().addScaledVector(aimRaycaster.ray.direction,55);
  if(hits.length){
    const hit=hits[0];
    end=hit.point.clone();
    let target=pedestrians.find(p=>!p.dead&&p.person.visible&&(p.person===hit.object||p.person.children.some(c=>c===hit.object||c.getObjectById(hit.object.id))));
    if(target){
      target.health-=w.damage;
      target.person.rotation.y=Math.atan2(start.x-target.person.position.x,start.z-target.person.position.z);
      target.person.userData.vx+=(target.person.position.x-start.x)*.65;
      target.person.userData.vz+=(target.person.position.z-start.z)*.65;
      if(target.health<=0){
        target.dead=true;target.person.visible=false;
        notify('NPC defeated');
      }else notify('NPC hit · '+target.health+' health left');
    }
  }
  makeShotLine(start,end);
}

const keys={};let driving=false,firstPerson=false,heading=0,camYaw=0,camPitch=.22,dragging=false,lastX=0,lastY=0;
const vehicles=[{id:'compact',name:'COMPACT',object:car,wheels:carWheels,speed:0,radius:1.25}];let activeVehicle=null;
const toast=document.querySelector('#toast'),mode=document.querySelector('#mode'),speedEl=document.querySelector('#speed'),crosshair=document.querySelector('#crosshair');
let toastTimer;function notify(s){toast.textContent=s;toast.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>toast.classList.remove('show'),1900);}
worldEditor=createWorldEditor(scene,camera,renderer,notify);
const editorColliderStart=solidColliders.length;
let editorColliderFrame=0;
function syncEditorColliders(){
  // Replace only editor-owned collision regions; preserve the game's original colliders.
  if(++editorColliderFrame%4!==0)return;
  solidColliders.length=editorColliderStart;
  for(const bounds of worldEditor.getCollisionBounds()){
    solidColliders.push({minX:bounds.minX,maxX:bounds.maxX,minZ:bounds.minZ,maxZ:bounds.maxZ,shape:bounds.shape,centerX:bounds.centerX,centerZ:bounds.centerZ,radius:bounds.radius,halfLength:bounds.halfLength,yaw:bounds.yaw});
  }
}
addEventListener('keydown',e=>{if(worldEditor.isActive)return;if(e.code==='Space'){e.preventDefault();if(!driving&&!insideShop&&player.position.y<=heightAt(player.position.x,player.position.z)+0.001){player.userData.jumpVelocity=9.5;player.userData.jumpForwardVelocity=5.0;notify('Jump!');}}keys[e.code]=true;if(e.code==='KeyV'){firstPerson=!firstPerson;notify(firstPerson?'FIRST-PERSON CAMERA':'THIRD-PERSON CAMERA');}if(e.code==='KeyE'){if(insideShop){insideShop=false;if(activeShopEntrance)player.position.set(activeShopEntrance.x,0,activeShopEntrance.z+1.4);activeShopEntrance=null;notify('You left the shop');}else if(!driving&&shopEntrances.some(shop=>Math.hypot(player.position.x-shop.x,player.position.z-shop.z)<3.2)){activeShopEntrance=shopEntrances[0];insideShop=true;player.position.set(mainShop.x,0,mainShop.z+mainShop.d/2-2.0);player.rotation.y=Math.PI;notify('Welcome to the shop · Explore inside');}else if(!driving){const nearest=vehicles.map(v=>({v,d:player.position.distanceTo(v.object.position)})).sort((a,b)=>a.d-b.d)[0];if(nearest&&nearest.d<5.5){activeVehicle=nearest.v;driving=true;firstPerson=false;camYaw=0;camPitch=.24;cameraSafeDistance=0;notify('Entered '+activeVehicle.name+' · Press E to exit');}}else if(driving&&activeVehicle){const v=activeVehicle;driving=false;activeVehicle=null;player.position.copy(v.object.position).add(new THREE.Vector3(2,0,0));notify('You left the vehicle');}}});
addEventListener('keyup',e=>{if(!worldEditor.isActive)keys[e.code]=false;});
assetLoader.load('/models/v12-goblin-compatible.glb',(gltf)=>{
 const goblin=new THREE.Group();goblin.position.set(4,heightAt(4,8),8);scene.add(goblin); // Spawn on the open road, clear of nearby tree/building colliders.
 const model=gltf.scene;
 // Remove the GLB's oversized baked shadow plane before measuring the car.
 const allNodes=[];model.traverse(node=>allNodes.push(node));
 for(const node of allNodes){if(node.isMesh&&/shadow/i.test(node.name||''))node.parent?.remove(node);}
 model.updateMatrixWorld(true);
 const bounds=new THREE.Box3().setFromObject(model),size=bounds.getSize(new THREE.Vector3());
 const scale=8.2/Math.max(size.x,size.z);model.scale.setScalar(scale);model.updateMatrixWorld(true);
 const scaled=new THREE.Box3().setFromObject(model),center=scaled.getCenter(new THREE.Vector3());
 model.position.set(-center.x,-scaled.min.y,-center.z);
 const wheelParts={BL:[],BR:[],FL:[],FR:[]};
 const wheels=[];
 let recoloredBodyMaterials=0;
 const goblinMaterialReport=[];
 model.traverse(node=>{
  if(!node.isMesh)return;
  node.castShadow=true;node.receiveShadow=true;
  // Recolour only explicitly named exterior body/paint materials on the
  // V12 Goblin. Clone before editing so shared materials and every other
  // vehicle (traffic + player's compact) remain completely untouched.
  const meshName=node.name||'';
  const materials=Array.isArray(node.material)?node.material:[node.material];
  const selected=materials.map(material=>{
   if(!material)return material;
   const materialName=material.name||'';
   // The model's true exterior shell is this single mesh. Its base-colour
   // texture is black, so tint the texture pixels themselves while retaining
   // their shading. Do not touch wheel, brake, glass, tyre or clearcoat meshes.
   const isMainBody=meshName==='car_body_car_body_0'&&materialName==='car_body';
   if(!isMainBody)return material;
   const paint=material.clone();
   // The source diffuse texture is nearly black and overrides a material tint.
   // Remove it on the exterior shell only, then apply the requested factory
   // Forest Green. Separate glass, tyres, brakes, wheels and trim are untouched.
   paint.map=null;
   paint.color.set(0x228B22);
   paint.emissive?.set(0x061806);
   paint.emissiveIntensity=0.18;
   paint.roughness=0.32;
   paint.metalness=0.18;
   recoloredBodyMaterials++;
   return paint;
  });
  node.material=Array.isArray(node.material)?materials.map((material,index)=>selected[index]):selected[0];
  const match=meshName.match(/^car_wheel_(BL|BR|FL|FR)_/i);
  if(match)wheelParts[match[1].toUpperCase()].push(node);
 });
 // The tyre and rim/body are separate meshes. Group each pair around one
 // shared centre so front steering and wheel rolling cannot wobble them apart.
 model.updateMatrixWorld(true);
 for(const corner of ['BL','BR','FL','FR']){
  const parts=wheelParts[corner];
  if(!parts.length)continue;
  // Use the combined geometry bounds, not the mesh origins: exported
  // GLB wheel submeshes can have offset origins, which makes steering orbit
  // around the wrong point and causes the tyre to swing in/out of the fender.
  const wheelBounds=new THREE.Box3();
  for(const part of parts)wheelBounds.union(new THREE.Box3().setFromObject(part));
  const worldCenter=wheelBounds.getCenter(new THREE.Vector3());
  // Keep steering and rolling on separate nested pivots. Applying both
  // Euler rotations to one pivot couples the axes and makes the wheel wobble
  // as it steers. The outer pivot only steers; the inner pivot only rolls.
  const steeringPivot=new THREE.Group();
  steeringPivot.name='V12_STEERING_PIVOT_'+corner;
  model.add(steeringPivot);
  steeringPivot.position.copy(model.worldToLocal(worldCenter.clone()));
  const rollingPivot=new THREE.Group();
  rollingPivot.name='V12_ROLLING_PIVOT_'+corner;
  steeringPivot.add(rollingPivot);
  model.updateMatrixWorld(true);
  for(const part of parts)rollingPivot.attach(part);
  wheels.push({pivot:steeringPivot,rollPivot:rollingPivot,front:corner.startsWith('F'),rollAxis:'x'});
 }
 goblin.add(model);vehicles.push({id:'goblin',name:'V12 GOBLIN',object:goblin,wheels,speed:0,radius:1.55});
 console.info('V12 Goblin loaded; tire meshes:',wheels.length,'main body materials recoloured:',recoloredBodyMaterials);console.table(goblinMaterialReport);notify('V12 Goblin ready · Press E near it');
},undefined,error=>console.error('V12 Goblin load failed',error));

addEventListener('keydown',e=>{if(e.repeat||worldEditor.isActive)return;if(e.code==='KeyQ')switchWeapon();if(e.code==='KeyR')reloadWeapon();});
renderer.domElement.addEventListener('pointerdown',e=>{if(worldEditor.isActive)return;dragging=true;lastX=e.clientX;lastY=e.clientY;renderer.domElement.setPointerCapture(e.pointerId);});
renderer.domElement.addEventListener('pointerup',()=>dragging=false);
renderer.domElement.addEventListener('click',e=>{if(!worldEditor.isActive&&e.button===0)fireWeapon();});
renderer.domElement.addEventListener('pointermove',e=>{if(worldEditor.isActive||!dragging)return;camYaw-=(e.clientX-lastX)*.005;camPitch=THREE.MathUtils.clamp(camPitch+(e.clientY-lastY)*.003,-.15,1.05);lastX=e.clientX;lastY=e.clientY;});
const clock=new THREE.Clock();const forward=new THREE.Vector3(),desiredCam=new THREE.Vector3();
const cameraRaycaster=new THREE.Raycaster();
const cameraDirection=new THREE.Vector3();
let cameraSafeDistance=0;
function placeCameraWithCollision(target,desired,dt){
  cameraDirection.subVectors(desired,target);
  const wantedDistance=cameraDirection.length();
  if(wantedDistance<.001){camera.position.copy(desired);return;}
  cameraDirection.normalize();
  cameraRaycaster.set(target,cameraDirection);
  cameraRaycaster.near=.25;
  cameraRaycaster.far=wantedDistance;
  const hits=cameraRaycaster.intersectObjects(cameraBlockers,false);
  const desiredDistance=hits.length?Math.max(.8,hits[0].distance-.9):wantedDistance;
  if(cameraSafeDistance===0)cameraSafeDistance=desiredDistance;
  // Move inward immediately at an obstruction; only ease outward. This prevents
  // the camera from crossing a wall while the smoothing catches up and stops jitter.
  if(desiredDistance<cameraSafeDistance)cameraSafeDistance=desiredDistance;
  else cameraSafeDistance=THREE.MathUtils.lerp(cameraSafeDistance,desiredDistance,1-Math.exp(-4*dt));
  camera.position.copy(target).addScaledVector(cameraDirection,Math.min(cameraSafeDistance,desiredDistance,wantedDistance));
}
function animate(){requestAnimationFrame(animate);const dt=Math.min(clock.getDelta(),.04);syncEditorColliders();if(worldEditor.isActive){worldEditor.update(dt);renderer.render(scene,camera);return;}
 if(playerMixer)playerMixer.update(dt);
 // Complete weapon reloads and fade temporary shot tracers.
 if(reloading&&performance.now()>=reloadEnds){const w=weaponData[weaponIndex];w.ammo=w.capacity;reloading=false;updateWeaponHud();notify('Reload complete');}
 for(let i=shotEffects.length-1;i>=0;i--){const fx=shotEffects[i];fx.life-=dt;fx.object.material.opacity=Math.max(0,fx.life/.075);if(fx.life<=0){scene.remove(fx.object);fx.object.geometry.dispose();fx.object.material.dispose();shotEffects.splice(i,1);}}
 // Open the shop door as the player approaches; close it after they move away.
 if(shopDoor&&!driving&&!insideShop){
   const distance=Math.hypot(player.position.x-shopDoor.entrance.x,player.position.z-shopDoor.entrance.z);
   shopDoor.target=distance<2.35?Math.PI/2:0;
 }
 if(shopDoor){
   shopDoor.angle=THREE.MathUtils.lerp(shopDoor.angle,shopDoor.target,1-Math.exp(-7*dt));
   shopDoor.pivot.rotation.y=shopDoor.angle;
 }
 // Animate pedestrians along the pavements.
 for(const p of pedestrians){
   if(p.dead)continue;
   const distance=p.speed*dt*p.direction;
   if(p.along==='z'){
     const nextZ=p.person.position.z+distance+p.person.userData.vz*dt;
     p.person.position.z=nextZ;
     if(p.person.position.z>145)p.person.position.z=-145;
     if(p.person.position.z< -145)p.person.position.z=145;
   }else{
     const nextX=p.person.position.x+distance+p.person.userData.vx*dt;
     p.person.position.x=nextX;
     if(p.person.position.x>145)p.person.position.x=-145;
     if(p.person.position.x< -145)p.person.position.x=145;
   }
   p.person.userData.vx*=Math.exp(-3.2*dt);p.person.userData.vz*=Math.exp(-3.2*dt);p.phase+=dt*5;
   const swing=Math.sin(p.phase)*.42;
   p.leftLeg.rotation.x=swing;p.rightLeg.rotation.x=-swing;
   p.leftArm.rotation.x=-swing*.65;p.rightArm.rotation.x=swing*.65;
 }
 // Advance traffic along the road lanes and wrap cars at the city edge.
 for(const t of trafficCars){
   if(t.horizontal){
     const nextX=t.vehicle.position.x+t.direction*t.speed*dt+t.vehicle.userData.vx*dt;
     t.vehicle.position.x=nextX;
     if(t.vehicle.position.x>145)t.vehicle.position.x=-145;
     if(t.vehicle.position.x< -145)t.vehicle.position.x=145;
   }else{
     const nextZ=t.vehicle.position.z+t.direction*t.speed*dt+t.vehicle.userData.vz*dt;
     t.vehicle.position.z=nextZ;
     if(t.vehicle.position.z>145)t.vehicle.position.z=-145;
     if(t.vehicle.position.z< -145)t.vehicle.position.z=145;
   t.vehicle.userData.vx*=Math.exp(-1.8*dt);t.vehicle.userData.vz*=Math.exp(-1.8*dt);
   }
 }
 if(driving&&activeVehicle){
  const v=activeVehicle,o=v.object,throttle=(keys.KeyW?1:0)-(keys.KeyS?1:0),maxForward=v.id==='goblin'?(keys.ShiftLeft?48:34):(keys.ShiftLeft?30:21);
  // Sample the ground beneath the front and rear axles to calculate the actual incline.
  const fx=-Math.sin(o.rotation.y),fz=-Math.cos(o.rotation.y);
  const frontY=heightAt(o.position.x+fx*2,o.position.z+fz*2);
  const rearY=heightAt(o.position.x-fx*2,o.position.z-fz*2);
  const slopeAngle=Math.atan2(frontY-rearY,4);
  // Engine force, gravity down the slope and rolling resistance all affect speed.
  const gravityAlongSlope=-9.81*Math.sin(slopeAngle);
  const engineForce=throttle>0?15.5:throttle<0?-10.5:0;
  const rollingResistance=Math.abs(v.speed)>.12?Math.sign(v.speed)*(.85+Math.abs(v.speed)*.035):0;
  v.speed+= (engineForce+gravityAlongSlope-rollingResistance)*dt;
  const speedLimit=throttle>0?maxForward:throttle<0?8:Math.max(0,Math.abs(v.speed));
  if(throttle!==0)v.speed=THREE.MathUtils.clamp(v.speed,-8,speedLimit);
  else v.speed=THREE.MathUtils.clamp(v.speed,-12, maxForward);
  if(Math.abs(v.speed)<.035)v.speed=0;
  const steer=(keys.KeyA?1:0)-(keys.KeyD?1:0),factor=THREE.MathUtils.clamp(Math.abs(v.speed)/5,0,1),limit=THREE.MathUtils.lerp(.2,.62,factor);
  o.rotation.y+=steer*limit*(v.speed>=0?1:-1)*dt*(1.5+factor*1.5);
  for(const w of v.wheels){if(w.front)w.pivot.rotation.y=steer*limit;(w.rollPivot||w.pivot).rotation[w.rollAxis||'x']-=v.speed*dt/.42;}
  const bx=o.position.x,bz=o.position.z;const carBlocked=moveWithCollision(o,-Math.sin(o.rotation.y)*v.speed*dt,-Math.cos(o.rotation.y)*v.speed*dt,1.35,o);
  if(o.position.x===bx&&o.position.z===bz)v.speed=0; // A wall-slide is movement, not a full stop.
  // Chassis sits above the terrain; pitch follows the axle-to-axle road gradient.
   // Four wheel contact points sample the live triangle terrain surface.
   const rightX=Math.cos(o.rotation.y),rightZ=-Math.sin(o.rotation.y);
   const wheelSamples=[
     heightAt(o.position.x+fx*1.75+rightX*.95,o.position.z+fz*1.75+rightZ*.95),
     heightAt(o.position.x+fx*1.75-rightX*.95,o.position.z+fz*1.75-rightZ*.95),
     heightAt(o.position.x-fx*1.75+rightX*.95,o.position.z-fz*1.75+rightZ*.95),
     heightAt(o.position.x-fx*1.75-rightX*.95,o.position.z-fz*1.75-rightZ*.95)
   ];
   const roadY=wheelSamples.reduce((sum,y)=>sum+y,0)/4+.52;
   const wheelFrontY=(wheelSamples[0]+wheelSamples[1])*.5,wheelRearY=(wheelSamples[2]+wheelSamples[3])*.5;
   const leftY=(wheelSamples[0]+wheelSamples[2])*.5,rightY=(wheelSamples[1]+wheelSamples[3])*.5;
   const chassisPitch=Math.atan2(wheelFrontY-wheelRearY,3.5),chassisRoll=Math.atan2(rightY-leftY,1.9);
   o.position.y=THREE.MathUtils.damp(o.position.y,roadY,16,dt);
   o.rotation.x=THREE.MathUtils.damp(o.rotation.x,chassisPitch,12,dt);
   o.rotation.z=THREE.MathUtils.damp(o.rotation.z,chassisRoll,12,dt);
player.position.copy(o.position);player.position.y-=.48;player.rotation.y=o.rotation.y;player.visible=true;player.scale.set(.78,.68,.78);legs[0].rotation.x=1.05;legs[1].rotation.x=1.05;lowerLegs[0].rotation.x=-1.05;lowerLegs[1].rotation.x=-1.05;arms[0].rotation.x=1.05;arms[1].rotation.x=1.05;lowerArms[0].rotation.x=-.9;lowerArms[1].rotation.x=-.9;
 }
 else{player.visible=true;player.scale.set(1,1,1);const move=new THREE.Vector3((keys.KeyD?1:0)-(keys.KeyA?1:0),0,(keys.KeyS?1:0)-(keys.KeyW?1:0));playerMoving=move.lengthSq()>0;if(playerMoving){move.normalize().applyAxisAngle(new THREE.Vector3(0,1,0),camYaw);const velocity=keys.ShiftLeft?12:6.2;const step=move.clone().multiplyScalar(velocity*dt);const beforeMove=player.position.clone();const movementBlocked=moveWithCollision(player,step.x,step.z,.34);if(!window.__openCityMoveTrace){window.__openCityMoveTrace=true;console.warn('OPEN CITY MOVEMENT TRACE',{keys:{W:!!keys.KeyW,A:!!keys.KeyA,S:!!keys.KeyS,D:!!keys.KeyD},before:{x:beforeMove.x,z:beforeMove.z},after:{x:player.position.x,z:player.position.z},attempt:{x:step.x,z:step.z},blocked:movementBlocked,colliders:solidColliders.length,nearby:solidColliders.filter(b=>beforeMove.x>=b.minX-.7&&beforeMove.x<=b.maxX+.7&&beforeMove.z>=b.minZ-.7&&beforeMove.z<=b.maxZ+.7).map(b=>({minX:b.minX,maxX:b.maxX,minZ:b.minZ,maxZ:b.maxZ,shape:b.shape||'box'}))});}heading=Math.atan2(-move.x,-move.z);player.rotation.y=THREE.MathUtils.damp(player.rotation.y,heading,12,dt);}const isRunning=playerMoving&&keys.ShiftLeft;const gait=isRunning?13:8;walkPhase+=dt*gait*(playerMoving?1:0);idlePhase+=dt;const swing=playerMoving?Math.sin(walkPhase)*(isRunning?.86:.62):0;const playerGroundY=heightAt(player.position.x,player.position.z);const airborne=player.position.y>playerGroundY+.08;const locomotionState=airborne?'jump':(isRunning?'run':(playerMoving?'walk':'idle'));playPlayerAnimation(locomotionState);if(playerActions[locomotionState]||(locomotionState==='run'&&playerActions.walk))animateKhalilSkeleton(dt,locomotionState,walkPhase,idlePhase,true);else animateKhalilSkeleton(dt,locomotionState,walkPhase,idlePhase);const reloadDuration=weaponData[weaponIndex].reload*1000;const reloadProgress=reloading?THREE.MathUtils.clamp(1-(reloadEnds-performance.now())/reloadDuration,0,1):0;const reloadMotion=reloading?Math.sin(reloadProgress*Math.PI):0;const idleSway=Math.sin(idlePhase*1.7)*.025;const smoothJoint=(joint,value)=>{joint.rotation.x=THREE.MathUtils.damp(joint.rotation.x,value,15,dt);};smoothJoint(legs[0],airborne?-.42:swing);smoothJoint(legs[1],airborne?-.42:-swing);smoothJoint(lowerLegs[0],airborne?1.05:Math.max(0,-swing)*.85);smoothJoint(lowerLegs[1],airborne?1.05:Math.max(0,swing)*.85);smoothJoint(arms[0],airborne?-.95:(playerMoving?-swing*.82:idleSway)+reloadMotion*.62);smoothJoint(arms[1],airborne?-.95:.28+(playerMoving?swing*.14:idleSway*.5)-reloadMotion*.18);smoothJoint(lowerArms[0],airborne?-.25:-reloadMotion*1.05);smoothJoint(lowerArms[1],airborne?-.25:-.34+reloadMotion*.42);const groundY=heightAt(player.position.x,player.position.z);if((player.userData.jumpVelocity||0)<=0){player.position.y=groundY;player.userData.jumpVelocity=0;player.userData.jumpForwardVelocity=0;}else{player.userData.jumpVelocity-=22*dt;player.position.y=Math.max(groundY,player.position.y+player.userData.jumpVelocity*dt);if(player.position.y<=groundY+.001){player.position.y=groundY;player.userData.jumpVelocity=0;player.userData.jumpForwardVelocity=0;}else if(player.userData.jumpForwardVelocity){const jumpStep=player.userData.jumpForwardVelocity*dt;moveWithCollision(player,-Math.sin(player.rotation.y)*jumpStep,-Math.cos(player.rotation.y)*jumpStep,.34);player.userData.jumpForwardVelocity*=Math.exp(-1.5*dt);}}torso.rotation.z=playerMoving?Math.sin(walkPhase)*.025:Math.sin(idlePhase*1.7)*.008;torso.rotation.x=airborne?-.12:(isRunning?.1:0)+Math.sin(idlePhase*2.1)*.012;torso.position.y=1.42+Math.sin(idlePhase*2.1)*.018+(playerMoving?Math.abs(swing)*.018:0);headGroup.rotation.x=airborne?.08:Math.sin(idlePhase*2.1)*.008;headGroup.rotation.y=THREE.MathUtils.damp(headGroup.rotation.y,0,5,dt);}
 // Resolve impacts with separation and momentum, so struck actors move instead of freezing.
 const actors=[];
 for(const t of trafficCars)actors.push({object:t.vehicle,radius:t.vehicle.userData.collisionRadius,mass:t.vehicle.userData.mass,kind:'traffic'});
 for(const p of pedestrians)if(!p.dead)actors.push({object:p.person,radius:p.person.userData.collisionRadius,mass:1,kind:'pedestrian'});
 for(const v of vehicles)actors.push({object:v.object,radius:v.radius,mass:5,kind:'playerCar',vehicle:v});
 if(!driving)actors.push({object:player,radius:.48,mass:1.2,kind:'player'});
 const velocity=a=>a.kind==='playerCar'?{x:-Math.sin(a.vehicle.object.rotation.y)*a.vehicle.speed,z:-Math.cos(a.vehicle.object.rotation.y)*a.vehicle.speed}:{x:a.object.userData.vx||0,z:a.object.userData.vz||0};
 for(let i=0;i<actors.length;i++)for(let j=i+1;j<actors.length;j++){
   const a=actors[i],b=actors[j],dx=b.object.position.x-a.object.position.x,dz=b.object.position.z-a.object.position.z;
   const minDist=a.radius+b.radius,distSq=dx*dx+dz*dz;
   if(distSq>=minDist*minDist)continue;
   const dist=Math.sqrt(Math.max(distSq,.0001)),nx=dx/dist,nz=dz/dist,overlap=minDist-dist;
   const invA=1/a.mass,invB=1/b.mass,total=invA+invB;
   a.object.position.x-=nx*overlap*(invA/total);a.object.position.z-=nz*overlap*(invA/total);
   b.object.position.x+=nx*overlap*(invB/total);b.object.position.z+=nz*overlap*(invB/total);
   const va=velocity(a),vb=velocity(b),relative=(vb.x-va.x)*nx+(vb.z-va.z)*nz;
   if(relative<0){
     const impulse=-(1.28*relative)/total,ix=impulse*nx,iz=impulse*nz;
     if(a.kind!=='playerCar'){a.object.userData.vx=(a.object.userData.vx||0)-ix*invA;a.object.userData.vz=(a.object.userData.vz||0)-iz*invA;}
     if(b.kind!=='playerCar'){b.object.userData.vx=(b.object.userData.vx||0)+ix*invB;b.object.userData.vz=(b.object.userData.vz||0)+iz*invB;}
     if(a.kind==='playerCar')a.vehicle.speed*=.72;
   if(b.kind==='playerCar')b.vehicle.speed*=.72;
   }
 }
 const driven=driving&&activeVehicle?activeVehicle.object:null;
 const target=driven?driven.position.clone().add(new THREE.Vector3(0,1.25,0)):player.position.clone().add(new THREE.Vector3(0,1.5,0));
 if(firstPerson){const angle=driven?driven.rotation.y:player.rotation.y;camera.position.copy(target).add(new THREE.Vector3(0,driven?1.0:.25,0));camera.position.x-=Math.sin(angle+camYaw)*.2;camera.position.z-=Math.cos(angle+camYaw)*.2;camera.rotation.set(-camPitch,angle+camYaw,0,'YXZ');}
 else{const dist=driven?10.5:7;const followYaw=camYaw+(driven?driven.rotation.y:0);desiredCam.set(Math.sin(followYaw)*dist,driven?4.0+camPitch*3:2.5+camPitch*4,Math.cos(followYaw)*dist).add(target);const smoothedCam=camera.position.clone().lerp(desiredCam,1-Math.exp(-5*dt));placeCameraWithCollision(target,smoothedCam,dt);camera.lookAt(target);}
 speedEl.textContent=String(Math.round(Math.abs(activeVehicle?.speed||0)*3.6)).padStart(3,'0');mode.textContent=(driving?'DRIVING':'ON FOOT')+' · '+(firstPerson?'FIRST PERSON':'THIRD PERSON');crosshair.style.display=(!driving&&!insideShop)?'block':'none';
 weaponHud.style.display=(!driving&&!insideShop)?'block':'none';
 renderer.render(scene,camera);
}
animate();document.querySelector('#loading').classList.add('hidden');
addEventListener('resize',()=>{camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight);});
updateWeaponHud();notify('Explore · Click to fire · Q change weapon · R reload');
