// Lane N (night/c-ground) custom shaders for Direction C ("Sierra Timber & Stone"):
// 1. Terrain enhancement: feathered coreRect transition (zero hard seam), anti-aliased
//    walking-distance lawn blade micro-detail & plaza slab joints, rain wetness, and
//    far-terrain valley street/block continuation that fades smoothly into the foothills.
// 2. Unified 1-draw-call paving shader for roads & paths: analytic fwidth()-filtered
//    brick walks, scored concrete walks (+ stair treads), asphalt streets with kerbs/
//    gutters/aggregate/lane markings, unpaved Sierra trails, and rail — with virtual
//    bevel normal perturbation and fwidth()-filtered periodic joints for mobile clarity.
// 3. Sierra alpine reflective water shader (Manzanita Lake & water bodies): shore-depth
//    color & bank clarity, distance-damped wind ripples, energy-conserved Schlick Fresnel
//    blue-sky & bank-silhouette reflection, day sun glint, and organic shoreline night reflections.

import * as THREE from 'three';
import { NIGHT, LAMPLIGHT } from '../../world/night.js';
import { REALM_WET } from './materials.js';

const GLSL_UTILS = `float gHash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float gNoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(gHash(i),gHash(i+vec2(1,0)),f.x),mix(gHash(i+vec2(0,1)),gHash(i+vec2(1,1)),f.x),f.y);}
float aaJoint(float c,float P,float J){float p=c/P,fw=max(fwidth(p),1e-4),r=clamp(J/P,0.,.5),d=abs(fract(p+.5)-.5),hw=max(r*.5,fw*.55),ln=1.-smoothstep(max(0.,hw-fw*.75),hw+fw*.75,d),en=clamp(r/max(r,fw*1.1),0.,1.),fd=1.-smoothstep(.28,.75,fw);return mix(r,ln*en,fd);}
float aaStripe(float c,float hw){float fw=max(fwidth(c),1e-4);return(1.-smoothstep(max(0.,hw-fw*.75),hw+fw*.75,abs(c)))*clamp((2.*hw)/max(2.*hw,fw*1.15),0.,1.);}`;

// 1. Terrain enhancement (near & mid meshes) — +0 draw calls, +0 tris
export function patchRealmGroundMat(mat, { plazaMaskTex, coreRect, worldBounds, tag }) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, r) => {
    if (prev) prev(shader, r);
    shader.uniforms.uPlazaMask = { value: plazaMaskTex };
    shader.uniforms.uPlazaRect = { value: new THREE.Vector4(coreRect.minX, coreRect.minZ, coreRect.maxX, coreRect.maxZ) };
    shader.uniforms.uWorldBounds = { value: new THREE.Vector4(worldBounds.minX, worldBounds.minZ, worldBounds.maxX, worldBounds.maxZ) };
    shader.uniforms.uRealmWet = REALM_WET;

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform sampler2D uPlazaMask;uniform vec4 uPlazaRect;uniform vec4 uWorldBounds;uniform float uRealmWet;\n${GLSL_UTILS}`)
      .replace(
        'float inCore = step(0.0, cuv.x) * step(cuv.x, 1.0) * step(0.0, cuv.y) * step(cuv.y, 1.0);',
        'float coreEdge=min(min(vWorldPos.x-uCoreRect.x,uCoreRect.z-vWorldPos.x),min(vWorldPos.z-uCoreRect.y,uCoreRect.w-vWorldPos.z));float inCore=smoothstep(0.,38.,coreEdge);',
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
{vec2 wp=vWorldPos.xz;float pxFoot=max(length(fwidth(wp)),1e-4);
vec2 puv=(wp-uPlazaRect.xy)/(uPlazaRect.zw-uPlazaRect.xy);
float inP=step(0.,puv.x)*step(puv.x,1.)*step(0.,puv.y)*step(puv.y,1.);
float plazaW=texture2D(uPlazaMask,clamp(puv,0.,1.)).r*inP;
if(plazaW>.04){
float jx=aaJoint(wp.x,2.2,.028),jz=aaJoint(wp.y,2.2,.028),subx=aaJoint(wp.x,1.1,.015)*.42;
float jt=clamp(max(max(jx,jz),subx),0.,1.);
float tv=(gHash(floor(wp/2.2))-.5)*.105*(1.-smoothstep(.35,1.4,pxFoot));
float gr=(gNoise(wp*5.2)-.5)*.08*(1.-smoothstep(.045,.22,pxFoot));
vec3 slab=diffuseColor.rgb*(1.+tv+gr);
diffuseColor.rgb=mix(diffuseColor.rgb,mix(slab,diffuseColor.rgb*.54,jt*.88),plazaW);}
float gBias=smoothstep(.008,.055,diffuseColor.g-diffuseColor.b*.88)*smoothstep(-.02,.06,diffuseColor.g-diffuseColor.r*.78);
float grassW=gBias*(1.-plazaW);
if(grassW>.02){
float cF=1.-smoothstep(.025,.22,pxFoot),mF=1.-smoothstep(.18,1.1,pxFoot);
float tA=gNoise(wp*2.6+vec2(0.,gNoise(wp*.45)*1.4)),tB=gNoise(wp*8.5+vec2(3.1,7.4)),br=gNoise(wp*.16);
float mic=(tA-.5)*.16*mF+(tB-.5)*.15*cF;
vec3 tt=mix(vec3(.88,.94,.86),vec3(1.06,1.04,.9),clamp(.5+(br-.5)*.8+(tA-.5)*.65*mF,0.,1.));
diffuseColor.rgb*=mix(vec3(1.),tt*(1.+mic),grassW);}
float bareW=(1.-plazaW)*(1.-grassW);
if(bareW>.05){diffuseColor.rgb*=1.+(gNoise(wp*4.8)-.5)*.11*(1.-smoothstep(.03,.28,pxFoot))*bareW;}
float bEdge=min(min(wp.x-uWorldBounds.x,uWorldBounds.z-wp.x),min(wp.y-uWorldBounds.y,uWorldBounds.w-wp.y));
float oB=1.-smoothstep(0.,110.,bEdge);
if(oB>.005){diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.32,.27,.19),oB*.36);}
diffuseColor.rgb*=mix(1.,mix(.88,.78,plazaW),uRealmWet);}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
{vec2 pR=(vWorldPos.xz-uPlazaRect.xy)/(uPlazaRect.zw-uPlazaRect.xy);
float pW=texture2D(uPlazaMask,clamp(pR,0.,1.)).r*step(0.,pR.x)*step(pR.x,1.)*step(0.,pR.y)*step(pR.y,1.);
roughnessFactor=mix(.95,.84,pW)*mix(1.,mix(.68,.36,pW),uRealmWet);}`,
      );
  };
  mat.customProgramCacheKey = () => `realm-ground-n-${tag}`;
  mat.needsUpdate = true;
}

// Far valley/mountain terrain: organic Reno valley street-grid & block continuation (strictly on flat valley floor!)
export function patchRealmFarTerrainMat(farMesh, { worldBounds, elev0 }) {
  const mat = farMesh.material;
  const geo = farMesh.geometry;
  const pos = geo.attributes.position, nrm = geo.attributes.normal, col = geo.attributes.color;
  if (pos && nrm && col) {
    const cTown = new THREE.Color(0x9a8c70), cSage = new THREE.Color(0x747e5c), cDirt = new THREE.Color(0x9b825d);
    const cPine = new THREE.Color(0x2a4a39), cSnow = new THREE.Color(0xeef2f6), tmp = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i), e = y + elev0, slope = 1 - nrm.getY(i);
      const n = Math.sin(x * 0.0021 + z * 0.0013) * 0.5 + Math.sin(x * 0.0007 - z * 0.0017) * 0.5;
      const distBox = Math.hypot(Math.max(0, Math.max(worldBounds.minX - x, x - worldBounds.maxX)), Math.max(0, Math.max(worldBounds.minZ - z, z - worldBounds.maxZ)));
      const valleyW = (1 - THREE.MathUtils.smoothstep(e, 1380, 1445)) * (1 - THREE.MathUtils.smoothstep(slope, 0.01, 0.045));
      const nearBox = 1 - THREE.MathUtils.smoothstep(distBox, 0, 2400);
      tmp.copy(cSage).lerp(cDirt, Math.min(1, slope * 5.2 + 0.25 * n)).lerp(cTown, valleyW * (0.58 + 0.34 * nearBox));
      if (e > 1880) tmp.lerp(cPine, Math.min(0.75, (e - 1880) / 480) * (0.6 + 0.4 * n));
      if (e > 2280) tmp.lerp(cSnow, Math.min(1, (e - 2280) / 360) * (slope > 0.5 ? 0.5 : 1));
      col.setXYZ(i, tmp.r, tmp.g, tmp.b);
    }
    col.needsUpdate = true;
  }

  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, r) => {
    if (prev) prev(shader, r);
    shader.uniforms.uFarBounds = { value: new THREE.Vector4(worldBounds.minX, worldBounds.minZ, worldBounds.maxX, worldBounds.maxZ) };
    shader.uniforms.uElev0 = { value: elev0 };
    shader.uniforms.uFarNight = NIGHT;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vFarSlope;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvFarSlope=1.-clamp(normal.y,0.,1.);');

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform vec4 uFarBounds;uniform float uElev0;uniform float uFarNight;varying float vFarSlope;\n${GLSL_UTILS}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
{vec2 wp=vWorldPos.xz;float dB=length(max(vec2(0.),max(uFarBounds.xy-wp,wp-uFarBounds.zw))),el=vWorldPos.y+uElev0;
float distM=1.-smoothstep(100.,1850.,dB);
float clust=smoothstep(.22,.75,gNoise(wp*.0026)+.35*distM);
float vM=(1.-smoothstep(1382.,1432.,el))*(1.-smoothstep(.008,.036,vFarSlope))*distM*clust;
if(vM>.01){
float st=clamp(max(max(aaJoint(wp.x+18.,115.,9.5),aaJoint(wp.y+12.,92.,8.5))*.68,max(aaJoint(wp.x+18.,460.,15.),aaJoint(wp.y+12.,368.,14.))),0.,1.);
float bh=gHash(floor(vec2((wp.x+18.)/115.,(wp.y+12.)/92.))),sub=gNoise(wp*.038);
vec3 blk=mix(mix(vec3(.22,.24,.13),vec3(.29,.21,.15),smoothstep(.25,.78,sub)),vec3(.32,.28,.21),step(.74,bh)*.55);
diffuseColor.rgb=mix(diffuseColor.rgb,mix(blk,vec3(.11,.105,.098),st*.72),vM*.84);}}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
{if(uFarNight>.08){vec2 wp=vWorldPos.xz;float dB=length(max(vec2(0.),max(uFarBounds.xy-wp,wp-uFarBounds.zw))),el=vWorldPos.y+uElev0;
float distM=1.-smoothstep(80.,1950.,dB);
float clust=smoothstep(.28,.78,gNoise(wp*.0028)+.3*distM);
float cG=(1.-smoothstep(1382.,1430.,el))*(1.-smoothstep(.008,.034,vFarSlope))*distM*clust;
if(cG>.01){float gr=clamp(max(aaJoint(wp.x+18.,115.,12.),aaJoint(wp.y+12.,92.,11.)),0.,1.);
float dts=smoothstep(.48,.85,gNoise(wp*.045));
totalEmissiveRadiance+=vec3(1.,.64,.28)*(gr*.065+dts*.055)*(.5+.5*gNoise(wp*.018))*cG*smoothstep(.1,.55,uFarNight);}}}`,
      );
  };
  mat.customProgramCacheKey = () => 'realm-far-townfade-n2';
  mat.needsUpdate = true;
}

// 2. Unified 1-draw-call paving material (Brick / Concrete / Steps / Asphalt / Trail / Rail)
export const ROAD_SURF = { BRICK: 0, CONCRETE: 1, STEPS: 2, ASPHALT: 3, TRAIL: 4, RAIL: 5 };

export function createRealmRoadMaterial(textures) {
  const mat = new THREE.MeshStandardMaterial({
    map: textures.path,
    vertexColors: true,
    roughness: 0.90,
    metalness: 0.02,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -4,
    side: THREE.DoubleSide,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRealmWet = REALM_WET;
    shader.uniforms.uLampMap = LAMPLIGHT.map;
    shader.uniforms.uLampRect = LAMPLIGHT.rect;
    shader.uniforms.uLampNight = NIGHT;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aRoadData;attribute vec2 aRoadRight;varying vec4 vRoadData;varying vec2 vRoadRight;varying vec3 vWorldPos;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvRoadData=aRoadData;vRoadRight=aRoadRight;vWorldPos=(modelMatrix*vec4(transformed,1.)).xyz;');

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uRealmWet;uniform sampler2D uLampMap;uniform vec4 uLampRect;uniform float uLampNight;varying vec4 vRoadData;varying vec2 vRoadRight;varying vec3 vWorldPos;float gRoadRough;vec2 gBevelSlope;\n${GLSL_UTILS}`)
      .replace(
        '#include <map_fragment>',
        `{float u=vRoadData.x,v=vRoadData.y,hw=max(vRoadData.z,.5),sf=floor(vRoadData.w+.5),dE=max(0.,hw-abs(u)),eS=u>=0.?1.:-1.;
float pxF=max(length(fwidth(vWorldPos.xz)),1e-4),cF=1.-smoothstep(.02,.18,pxF),mF=1.-smoothstep(.15,.8,pxF),fwE=max(fwidth(dE),.008);
gRoadRough=.88;gBevelSlope=vec2(0.);vec3 col=diffuseColor.rgb;
float mac=gNoise(vWorldPos.xz*.14),fin=gNoise(vWorldPos.xz*5.6);
if(sf<.5){
float kW=min(.28,hw*.22),inK=1.-smoothstep(kW-fwE,kW+fwE,dE);
float kJ=aaJoint(v,.62,.02),kV=(gHash(vec2(floor(v/.62),eS))-.5)*.1*mF,oL=1.-smoothstep(0.,.065,dE),iG=aaStripe(dE-kW,.016);
vec3 kC=mix(vec3(.47,.43,.36)*(1.+kV+(fin-.5)*.08*cF),vec3(.14,.12,.1),kJ*.78)*(1.-oL*.36);
float bx=.16,by=.32,row=floor(u/bx),st=mod(row,2.)*(by*.5),mW=clamp(max(aaJoint(u,bx,.019),aaJoint(v+st,by,.019)),0.,1.);
vec2 bC=vec2(row,floor((v+st)/by));float h1=gHash(bC),h2=gHash(bC+19.3);
vec3 bB=mix(mix(vec3(.34,.118,.070),vec3(.20,.068,.044),h1),vec3(.40,.175,.102),smoothstep(.50,.92,h2));
vec3 bCol=mix(vec3(.285,.104,.065),bB,1.-smoothstep(.08,.28,pxF))*(.90+.18*mac+(fin-.5)*.09*cF);
float uB=u/max(.6,hw*.55);
vec3 fld=mix(bCol,vec3(.21,.185,.155),mW*.90)*mix(1.,1.05,exp(-uB*uB)*.4);
col=mix(mix(fld,kC,inK),vec3(.13,.11,.09),iG*.72);
gRoadRough=mix(mix(.83,.95,mW),.88,inK);gBevelSlope.x=eS*(aaStripe(dE-kW,.04)*.38-oL*.45);
}else if(sf<2.5){
bool isSt=sf>1.5;float kW=min(.18,hw*.18),inK=1.-smoothstep(kW-fwE,kW+fwE,dE),sL=isSt?.36:1.55;
float jE=aaStripe(dE-kW,.015),jt=clamp(max(max(aaJoint(v,sL,isSt?.024:.022),hw>1.7?aaJoint(u,1.7,.02):0.),jE),0.,1.);
float sV=(gHash(vec2(floor(u/1.7),floor(v/sL)))-.5)*.085*mF,br=(gNoise(vec2(u*2.8,v*14.))-.5)*.075*cF;
vec3 cB=vec3(.45,.415,.348);
if(isSt){float stF=fract(v/sL),stW=1.-smoothstep(.09,.3,pxF);cB*=mix(1.,mix(.74,1.08,smoothstep(0.,.25,stF))*(1.-smoothstep(.85,1.,stF)*.18),stW);gBevelSlope.y=(.5-stF)*.45*stW;}
float oL=1.-smoothstep(0.,.055,dE);
vec3 kC=vec3(.50,.46,.39)*(.95+.1*mac)*(1.-oL*.34);
col=mix(mix(cB*(.92+.15*mac+sV+br),kC,inK),vec3(.14,.13,.11),jt*.78);
gRoadRough=mix(.86,.95,jt);gBevelSlope.x=eS*(jE*.28-oL*.42);
}else if(sf<3.5){
float kW=min(.22,hw*.12),gW=min(.46,hw*.22),fA=max(fwidth(dE),.01);
float inK=1.-smoothstep(kW-fA,kW+fA,dE),inG=(1.-smoothstep(gW-fA,gW+fA,dE))*(1.-inK);
float kCr=aaStripe(dE-kW,.022),gSm=aaStripe(dE-gW,.016),kJ=aaJoint(v,1.5,.018);
float uA=(abs(u)-hw*.44)/max(.45,hw*.16),wTr=exp(-uA*uA);
vec3 aC=vec3(.095,.092,.088)*(.86+.24*mac+(gNoise(vWorldPos.xz*7.5)-.5)*.14*cF+(gNoise(vWorldPos.xz*2.1)-.5)*.11*mF)*mix(1.,.87,wTr*.45);
if(hw>=3.65){
float dP=fract(v/6.),dF=max(fwidth(v/6.),1e-4),dsh=smoothstep(0.,dF,dP)*(1.-smoothstep(.46-dF,.46+dF,dP));
float cLn=mix(aaStripe(u,.09)*mix(.46,dsh,1.-smoothstep(.32,.78,dF)),max(aaStripe(u-.14,.065),aaStripe(u+.14,.065)),step(5.2,hw));
aC=mix(aC,vec3(.62,.44,.12)*(.82+.25*mac),cLn*.72);
if(hw>=5.){aC=mix(aC,vec3(.55,.53,.49),aaStripe(dE-gW-.35,.065)*.48);}}
float oL=1.-smoothstep(0.,.055,dE);
vec3 kC=vec3(.46,.43,.38)*(.94+.1*mac)*(1.-kJ*.36)*(1.-oL*.35);
vec3 gC=vec3(.32,.3,.265)*(.92+.14*mac)*(1.-kJ*.28);
col=mix(mix(mix(aC,gC,inG),kC,inK),vec3(.055,.052,.048),max(kCr*.78,gSm*.48));
gRoadRough=mix(mix(.84,.72,wTr*.55),.88,max(inK,inG));gBevelSlope.x=eS*(kCr*.55-oL*.42);
}else if(sf<4.5){
float gr=(fin-.5)*.16*cF+(gNoise(vWorldPos.xz*1.4)-.5)*.15*mF,uT=u/max(.5,hw*.72);
col=mix(vec3(.24,.21,.12),vec3(.34,.24,.14),exp(-uT*uT))*(.9+.2*mac+gr);gRoadRough=.96;
}else{
float tie=aaJoint(v,.65,.18),rl=max(aaStripe(u-.72,.065),aaStripe(u+.72,.065));
col=mix(mix(vec3(.2,.18,.16)*(.85+.28*mac+(fin-.5)*.16*cF),vec3(.09,.065,.045),tie*.75),vec3(.36,.37,.39),rl*.85);
gRoadRough=mix(.95,.32,rl);}
diffuseColor.rgb=col*mix(1.,.76,uRealmWet);}`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
{if(length(gBevelSlope)>.001){vec3 vR=normalize((viewMatrix*vec4(vRoadRight.x,0.,vRoadRight.y,0.)).xyz),vF=normalize((viewMatrix*vec4(-vRoadRight.y,0.,vRoadRight.x,0.)).xyz);normal=normalize(normal+vR*gBevelSlope.x+vF*gBevelSlope.y);}}`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor=clamp(gRoadRough*mix(1.,.35,uRealmWet),.16,.98);')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
{vec2 luv=(vWorldPos.xz-uLampRect.xy)/(uLampRect.zw-uLampRect.xy);
float pool=texture2D(uLampMap,clamp(luv,0.,1.)).r*step(0.,luv.x)*step(luv.x,1.)*step(0.,luv.y)*step(luv.y,1.);
totalEmissiveRadiance+=(diffuseColor.rgb*.48+.095)*vec3(1.,.66,.34)*(pool*smoothstep(.12,.55,uLampNight)*1.75);}`,
      );
  };

  mat.customProgramCacheKey = () => 'realm-road-paving-n-v3';
  return mat;
}

// 3. Manzanita Lake & Sierra alpine reflective water material (day & night — energy-conserved, organic ripples!)
export function createRealmWaterMaterial(ctx, textures) {
  const uniforms = {
    uWaterTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.4, 0.65, 0.55).normalize() },
    uSkyZenith: { value: new THREE.Color(0x2d649b) },
    uSkyHorizon: { value: new THREE.Color(0xc8d9e6) },
    uNight: NIGHT,
    uWet: REALM_WET,
    uLampMap: LAMPLIGHT.map,
    uLampRect: LAMPLIGHT.rect,
  };

  const mat = new THREE.MeshStandardMaterial({
    map: textures.water,
    color: 0xffffff,
    roughness: 0.15,
    metalness: 0.06,
    transparent: true,
    opacity: 0.96,
  });

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aShoreDist;varying float vShoreDist;varying vec3 vWorldPos;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvShoreDist=aShoreDist;vWorldPos=(modelMatrix*vec4(transformed,1.)).xyz;');

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uWaterTime;uniform vec3 uSunDir;uniform vec3 uSkyZenith;uniform vec3 uSkyHorizon;uniform float uNight;uniform float uWet;uniform sampler2D uLampMap;uniform vec4 uLampRect;varying float vShoreDist;varying vec3 vWorldPos;vec3 gWaveN;float gWaveH;\n${GLSL_UTILS}`)
      .replace(
        '#include <map_fragment>',
        `{vec2 wp=vWorldPos.xz;float cD=length(cameraPosition-vWorldPos),pxF=max(length(fwidth(wp)),1e-4),t=uWaterTime;
float rA=(.065+.025*uWet)*(1.-smoothstep(.045,.42,pxF))/(1.+cD*.010);
float h0=gNoise(wp*.36+vec2(t*.16,t*.10)),h1=gNoise(wp*.92-vec2(t*.22,-t*.15)),h2=gNoise(wp*vec2(.55,1.45)+vec2(-t*.12,t*.20));
gWaveH=h0*.5+h1*.32+h2*.18;
float hX=gNoise((wp+vec2(.22,0.))*.36+vec2(t*.16,t*.10))*.5+gNoise((wp+vec2(.14,0.))*.92-vec2(t*.22,-t*.15))*.32+gNoise((wp+vec2(.14,0.))*vec2(.55,1.45)+vec2(-t*.12,t*.20))*.18;
float hZ=gNoise((wp+vec2(0.,.22))*.36+vec2(t*.16,t*.10))*.5+gNoise((wp+vec2(0.,.14))*.92-vec2(t*.22,-t*.15))*.32+gNoise((wp+vec2(0.,.14))*vec2(.55,1.45)+vec2(-t*.12,t*.20))*.18;
gWaveN=normalize(vec3((gWaveH-hX)*rA*7.5,1.,(gWaveH-hZ)*rA*7.5));
float dT=smoothstep(0.,5.0,vShoreDist),sE=1.-smoothstep(0.,2.2,vShoreDist);
float peb=(gNoise(wp*2.6)-.5)*.26*(1.-smoothstep(.04,.32,pxF))*sE;
vec3 shC=vec3(.058,.138,.122)*(1.+peb)*mix(1.,.36,uNight);
vec3 dpC=mix(vec3(.018,.092,.145),vec3(.014,.036,.074),uNight);
vec3 wB=mix(shC,dpC,dT);
wB*=.90+.20*gWaveH;
float lRim=(1.-smoothstep(0.,.60,vShoreDist))*smoothstep(.35,.78,gWaveH)*(1.-smoothstep(.08,.45,pxF));
wB=mix(wB,mix(vec3(.16,.24,.26),vec3(.04,.06,.09),uNight),lRim*.26);
diffuseColor.rgb=wB;
diffuseColor.a=mix(.74,.98,smoothstep(0.,2.0,vShoreDist));}`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
normal=normalize((viewMatrix*vec4(gWaveN,0.)).xyz);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
{vec2 wp=vWorldPos.xz;vec3 V=normalize(cameraPosition-vWorldPos);vec3 N=gWaveN;
float ndv=clamp(dot(N,V),0.,1.);
float fr=clamp(.035+.46*pow(max(1.-ndv,0.),3.4),.035,.46)*mix(.40,1.,smoothstep(0.,2.4,vShoreDist));
vec3 R=reflect(-V,N);float ry=clamp(R.y,0.,1.);
vec3 daySky=mix(uSkyHorizon*.72+vec3(.04,.10,.15),uSkyZenith,pow(clamp(ry+.22,0.,1.),.42));
vec3 nightSky=mix(uSkyHorizon*.88,uSkyZenith*1.25,pow(clamp(ry+.12,0.,1.),.55));
vec3 skyR=mix(daySky,nightSky,uNight);
float bB=(1.-smoothstep(.02,.26,ry))*(1.-smoothstep(0.,24.,vShoreDist))*(.55+.45*gNoise(vec2(atan(R.z,R.x+1e-5)*8.,1.7)));
vec3 bankSil=mix(vec3(.045,.075,.065),vec3(.010,.015,.026),uNight);
skyR=mix(skyR,bankSil,bB*.68);
float wMod=.78+.44*smoothstep(.28,.76,gWaveH);
vec3 sD=normalize(uSunDir);float dSW=smoothstep(-.04,.18,sD.y)*(1.-uWet*.72);
vec3 sGl=mix(vec3(1.,.62,.32),vec3(1.,.94,.82),smoothstep(0.,.32,sD.y))*(pow(max(dot(R,sD),0.),96.)*.85+pow(max(dot(R,sD),0.),16.)*.10)*dSW;
vec3 nR=vec3(0.);
if(uNight>.06){float on=smoothstep(.08,.55,uNight);vec2 rH=normalize(R.xz+vec2(1e-5,0.)),pp=vec2(-rH.y,rH.x);
float jt=(gWaveH-.5)*1.4,lR=0.;
for(int k=0;k<3;k++){float stD=k==0?3.0:(k==1?7.0:12.0);vec2 sp=wp+rH*stD+pp*jt*(.3+.25*float(k));vec2 luv=(sp-uLampRect.xy)/(uLampRect.zw-uLampRect.xy);
lR+=texture2D(uLampMap,clamp(luv,0.,1.)).r*step(0.,luv.x)*step(luv.x,1.)*step(0.,luv.y)*step(luv.y,1.)*(k==0?.46:(k==1?.34:.20));}
float shoreMask=1.-smoothstep(1.0,12.0,vShoreDist);
float frAtten=smoothstep(.05,.36,fr);
float ripGlint=.38+.62*smoothstep(.34,.78,gWaveH)*(.7+.3*gNoise(vec2(dot(wp,pp)*.55,dot(wp,rH)*2.4+uWaterTime*.35)));
nR+=vec3(1.,.70,.34)*lR*shoreMask*frAtten*ripGlint*on*.36;}
totalEmissiveRadiance+=skyR*fr*wMod*mix(.52,.78,uNight)+sGl+nR;}`,
      );
  };

  let skyMesh = null, searchedSky = false;
  const _dayZen = new THREE.Color(0x28629c), _dayHor = new THREE.Color(0xd2c8b4);
  const _duskZen = new THREE.Color(0x162958), _duskHor = new THREE.Color(0xdf8852);
  const _nightZen = new THREE.Color(0x07122a), _nightHor = new THREE.Color(0x162544);

  function syncWaterUniforms() {
    if (!searchedSky && ctx.scene) {
      searchedSky = true;
      for (const ch of ctx.scene.children) if (ch.isMesh && ch.material?.uniforms?.uHorizonColor) { skyMesh = ch; break; }
    }
    uniforms.uWaterTime.value = (typeof performance !== 'undefined' ? performance.now() : 0) * 0.001;
    const st = ctx.getAtmosphere?.();
    if (st?.sunDir) uniforms.uSunDir.value.set(st.sunDir.x, st.sunDir.y, st.sunDir.z).normalize();
    const su = skyMesh?.material?.uniforms;
    if (su?.uZenithColor?.value && su?.uHorizonColor?.value) {
      uniforms.uSkyZenith.value.copy(su.uZenithColor.value);
      uniforms.uSkyHorizon.value.copy(su.uHorizonColor.value);
    } else {
      const n = NIGHT.value, dusk = Math.exp(-Math.pow((n - 0.35) / 0.22, 2));
      uniforms.uSkyZenith.value.copy(_dayZen).lerp(_duskZen, dusk).lerp(_nightZen, n);
      uniforms.uSkyHorizon.value.copy(_dayHor).lerp(_duskHor, dusk).lerp(_nightHor, n);
    }
  }

  mat.customProgramCacheKey = () => 'realm-water-sierra-n-v3';
  return { mat, syncWaterUniforms };
}
