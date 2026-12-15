import * as THREE from "three";
import { createStadium } from "./stadium.ts";
import{stadiumSurface,stadiumNormal}from"./stadium-surface.ts";
import{BowlContact}from"./bey-contact.ts";
import{frictionFrame,type FrictionFrame}from'./friction.ts';
import{beyEffects,effectMode,effectVertices,hitBey,collisionAccent,finishAccent,type BeyEffects}from"./bey-effects.ts";
import { impactProfile, impactShake, contactFeedback, contactRecoil } from "./impact.ts";
import { dashVisual, hasRail, railLatch } from "./dash.ts";
import { DashHitPlayback, dashContactPlayer, hitZoomFactor } from "./dash-hit.ts";
import { ContactVfx } from './combat-vfx.ts';
import { strikeArt } from './strike-art.ts';
import { combatFrame, combatDistance, combatTurn } from './combat-camera.ts';
import { exitPose, burstPose, finishPlayback, finishDrama, finishLandingBeat, FINISH_COLORS, type LandingBeat } from "./finish.ts";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import type { Bey } from "./catalog.ts";
import { BEYS,TYPE } from "./catalog.ts";
import { beyModel, modelSpec } from "./bey-model.ts";
import {
  interpolatePose,
  spinPhase,
  spinLean,
  stopMotion,
  entryPose,
  damping,
  type TopPose,
} from "./motion.ts";
import { TOP_RADIUS, type Battle, type BattleEvent } from "./physics.ts";

export function keepAboveFloor(group: THREE.Object3D, floor: number, bounds = new THREE.Box3()) {
  group.updateMatrixWorld(true);
  bounds.setFromObject(group, true);
  group.position.y += Math.max(0, floor - bounds.min.y);
}
export function settleOnBowl(group:THREE.Object3D,bounds=new THREE.Box3()){
  group.updateMatrixWorld(true);bounds.setFromObject(group,true);
  const r=Math.hypot(Math.max(Math.abs(bounds.min.x),Math.abs(bounds.max.x)),Math.max(Math.abs(bounds.min.z),Math.abs(bounds.max.z)));
  group.position.y+=Math.max(0,stadiumSurface(r)+.012-bounds.min.y);
}
export function settleBurstParts(group: THREE.Group, bounds = new THREE.Box3(), lift = new THREE.Vector3(), inverse = new THREE.Quaternion()) {
  group.updateMatrixWorld(true);
  const parts = group.userData.parts as THREE.Group[], links = group.userData.partLinks as number[];
  inverse.copy(group.quaternion).invert();
  for (const link of new Set(links)) {
    bounds.makeEmpty();
    parts.forEach((part, i) => { if (links[i] === link) bounds.expandByObject(part, true); });
    const r2 = Math.max(bounds.min.x**2, bounds.max.x**2) + Math.max(bounds.min.z**2, bounds.max.z**2);
    const amount = Math.max(0, stadiumSurface(Math.sqrt(r2))+.012-bounds.min.y);
    lift.set(0, amount, 0).applyQuaternion(inverse).divide(group.scale);
    parts.forEach((part, i) => { if (links[i] === link) { part.position.add(lift); part.updateMatrixWorld(true); } });
  }
}

function mesh(g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) {
  const o = new THREE.Mesh(g, m);
  o.position.set(x, y, z);
  o.castShadow = true;
  o.receiveShadow = true;
  return o;
}
function ring(radius: number, tube: number, color: THREE.ColorRepresentation) {
  const o = mesh(
    new THREE.TorusGeometry(radius, tube, 8, 96),
    new THREE.MeshBasicMaterial({ color }),
  );
  o.rotation.x = Math.PI / 2;
  return o;
}
interface Particle {
  p: THREE.Vector3;
  v: THREE.Vector3;
  life: number;
  totalLife: number;
  curl?:number;
  owner?:number;
  dashImpactAt?:number;
  color: THREE.Color;
}
const RIBBON_POINT = [0,0,1,0,1,1], RIBBON_SIDE = [-1,1,-1,1,1,-1];
const DASH_WAKE_SEGMENTS = 21; // Leave 18 vertices per mark for its two arms and spark.
const DASH_SECTION_SIZE = 5; // xyz and the horizontal normal, scaled through turns.
const LANDING_TAIL = .34;
const IMPACT_FLASH_TIME = .12;
type DashState = {at:number;x:number;z:number;grip:boolean;releaseAt?:number;impact?:{at:number;point:THREE.Vector3}};
export function viewRange(radius: number, camera: THREE.PerspectiveCamera) {
  const halfFov=Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov/2))*Math.min(1,camera.aspect));
  return radius/Math.sin(halfFov);
}
export function closeUpRange(
  distance: number,
  camera: THREE.PerspectiveCamera,
  openingHeight = 0,
) {
  const verticalHalfFov = THREE.MathUtils.degToRad(camera.fov / 2);
  return Math.max(
    3.7,
    viewRange(distance/2+.75,camera),
    (0.75 + openingHeight * 0.75) / Math.sin(verticalHalfFov),
  );
}
export function renderPixelRatio(
  width: number,
  height: number,
  deviceRatio: number,
  maxRatio = 1.75,
) {
  return Math.min(
    deviceRatio,
    maxRatio,
    Math.sqrt(2400000 / Math.max(1, width * height)),
  );
}
export class Arena {
  friction:FrictionFrame[]=[frictionFrame(1,0,0,0),frictionFrame(1,0,0,1)];
  private frictionUp=new THREE.Vector3();
  private frictionNormal=new THREE.Vector3();
  needsRender=true;
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(39, 1, 0.1, 100);
  cameraFocus = new THREE.Vector3();
  cameraBase = new THREE.Vector3();
  cameraTarget = new THREE.Vector3();
  landingRings: THREE.Mesh[] = [];
  private launchAt=-Infinity;
  private spinContactAt=-Infinity;
  stadium = createStadium();
  models: THREE.Group[] = [];
  host: HTMLElement | null = null;
  mode: "home" | "battle" | "inspect" = "home";
  observer: ResizeObserver;
  angle = 0;
  pitch = 0.54;
  exploded = false;
  closeUp = true;
  replayView:'auto'|'top'|'side'='auto';
  private cameraSnap=false;
  highlightShot: "approach" | "finish" | null = null;
  highlightImpact = new THREE.Vector3();
  highlightImpactActive = false;
  dragging = false;
  lastX = 0;
  lastY = 0;
  shake = 0;
  shakeAge = 1;
  private contactHits:{at:number;feedback:ReturnType<typeof contactFeedback>}[]=[];
  private spinContactPower=0;
  private stopQuaternion=new THREE.Quaternion();
  private stopRoll=new THREE.Quaternion();
  eventFlash = 0;
  particles: Particle[] = [];
  particleGeometry = new THREE.BufferGeometry();
  particlePoints: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  sparkStreaks: THREE.LineSegments;
  impactFlashes: THREE.Sprite[] = [];
  private readonly strokes = [strikeArt(false), strikeArt(true)];
  private readonly strikeDirection = new THREE.Vector3();
  private readonly strikeView = new THREE.Quaternion();
  impactHeight = .5;
  finishBounds = new THREE.Box3();
  finishLift = new THREE.Vector3();
  finishInverse = new THREE.Quaternion();
  floorNormal = new THREE.Vector3();
  floorUp = new THREE.Vector3(0,1,0);
  floorRotation = new THREE.Quaternion();
  ringRotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1,0,0),Math.PI/2);
  traitRings: THREE.Mesh[] = [];
  trails: THREE.Line[] = [];
  trailPositions: number[][] = [[], []];
  trailTimes: number[][] = [[], []];
  private motionStrength = [0, 0];
  private dashDistances = new Float64Array(30);
  private dashCurve = new Float64Array(30*DASH_SECTION_SIZE);
  private dashSections = new Float64Array((DASH_WAKE_SEGMENTS+1)*DASH_SECTION_SIZE);
  private dashMark = new Float64Array(DASH_SECTION_SIZE);
  dashStates: (DashState|null)[] = [null,null];
  dashRibbons: THREE.Mesh[] = [];
  motionRibbons: THREE.Mesh[] = [];
  contactVfx = new ContactVfx();
  private combatAz = .4;
  private combatOffset = 0;
  private combatNormal = new THREE.Vector3();
  hitPlayback = new DashHitPlayback();
  hitRing = ring(.45,.018,"#b8f6ff");
  get playbackScale() { return this.hitPlayback.sample(this.time,this.reduced).scale; }
  exitTrail = new THREE.Line(
    new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(new Float32Array(18 * 3), 3)).setAttribute("color",new THREE.BufferAttribute(new Float32Array(18*3),3)),
    new THREE.LineBasicMaterial({ vertexColors:true, transparent: true, opacity: 0, depthWrite: false, toneMapped: false }),
  );
  reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  time = 0;
  finishTime = 0;
  private finishLanded=false;
  private finishLandingWave=false;
  private finishLandingPoints=Array.from({length:3},()=>new THREE.Vector3());
  private finishTint=new THREE.Color();
  private finishDashPlayer:0|1|null=null;
  private finishDashTint=new THREE.Color();
  private finishImpact=new THREE.Vector3();
  private finishImpactAt=-Infinity;
  finishRate = 1;
  finishBeat: LandingBeat | null = null;
  get finishElapsed() { return finishPlayback(this.time-this.finishTime,this.finishRate,this.finishBeat); }
  private finishFraming=Array.from({length:4},()=>new THREE.Vector3());
  finishShock = 0;
  finishZoom = 0;
  finishCameraPosition = new THREE.Vector3();
  finishCameraFocus = new THREE.Vector3();
  finished: Battle | null = null;
  good = true;
  constructor() {
    this.camera.position.set(9, 10, 12.5);
    this.camera.lookAt(0, 0, 0);
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    this.renderer.domElement.addEventListener("webglcontextrestored",()=>{this.needsRender=true;});
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    const room = new RoomEnvironment(),
      pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(room, 0.06).texture;
    this.scene.environmentIntensity = 0.7;
    room.dispose();
    pmrem.dispose();
    this.renderer.shadowMap.enabled = innerWidth > 700;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.setAttribute(
      "aria-label",
      "原創立體陀螺競技場，可拖曳旋轉視角",
    );
    this.renderer.domElement.setAttribute("role", "img");
    this.scene.add(new THREE.HemisphereLight("#dcecff", "#1a2636", 1.6));
    const key = new THREE.DirectionalLight("#d8f3ff", 3);
    key.position.set(3, 9, 5);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = -6;
    key.shadow.camera.right = 6;
    key.shadow.camera.top = 6;
    key.shadow.camera.bottom = -6;
    this.scene.add(key);
    const lime = new THREE.PointLight("#caff5c", 18, 18);
    lime.position.set(-4, 4, 1);
    this.scene.add(lime);
    const blue = new THREE.PointLight("#428cff", 24, 18);
    blue.position.set(4, 4, -3);
    this.scene.add(blue);
    this.scene.add(this.stadium);
    this.scene.add(this.contactVfx.mesh);
    const hitMaterial=this.hitRing.material as THREE.MeshBasicMaterial;
    hitMaterial.transparent=true;hitMaterial.depthWrite=false;hitMaterial.toneMapped=false;
    this.hitRing.visible=false;this.hitRing.castShadow=this.hitRing.receiveShadow=false;
    this.scene.add(this.hitRing);
    this.exitTrail.visible = false;
    this.scene.add(this.exitTrail);
    for (const color of ["#a9e8ff", "#ffc7aa"]) {
      const pulse = ring(0.53, 0.009, color);
      const material = pulse.material as THREE.MeshBasicMaterial;
      material.transparent = true;
      material.depthWrite = false;
      material.toneMapped = false;
      pulse.visible = false;
      pulse.castShadow = false;
      pulse.receiveShadow = false;
      this.scene.add(pulse);
      this.landingRings.push(pulse);
    }
    const positions = new Float32Array(360 * 3),
      colors = new Float32Array(360 * 3);
    this.particleGeometry.setAttribute(
      "position",
      new THREE.BufferAttribute(positions, 3),
    );
    this.particleGeometry.setAttribute(
      "color",
      new THREE.BufferAttribute(colors, 3),
    );
    const pixels = new Uint8Array(32 * 32 * 4);
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
      const i = (y * 32 + x) * 4;
      pixels[i] = pixels[i + 1] = pixels[i + 2] = 255;
      pixels[i + 3] = Math.round(255 * Math.pow(Math.max(0, 1 - Math.hypot(x - 15.5, y - 15.5) / 15.5), 1.8));
    }
    const glow = new THREE.DataTexture(pixels, 32, 32);
    glow.magFilter = glow.minFilter = THREE.LinearFilter;
    glow.needsUpdate = true;
    this.particlePoints = new THREE.Points(
      this.particleGeometry,
      new THREE.PointsMaterial({
        size: 0.105,
        map: glow,
        toneMapped: false,
        vertexColors: true,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.scene.add(this.particlePoints);
    const streakGeometry = new THREE.BufferGeometry();
    streakGeometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(360 * 6), 3).setUsage(THREE.DynamicDrawUsage));
    streakGeometry.setAttribute("color",new THREE.BufferAttribute(new Float32Array(360*6),3).setUsage(THREE.DynamicDrawUsage));
    streakGeometry.setDrawRange(0, 0);
    this.sparkStreaks = new THREE.LineSegments(streakGeometry, new THREE.LineBasicMaterial({ vertexColors:true, transparent: true, opacity: .85, depthWrite: false, toneMapped: false }));
    this.sparkStreaks.frustumCulled = false;
    this.particlePoints.frustumCulled = false;
    this.scene.add(this.sparkStreaks);
    for (let i = 0; i < 4; i++) {
      const flare = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: "#ffb044", transparent: true, opacity: 0, depthWrite: false, toneMapped: false }));
      flare.userData.life = 0;
      flare.userData.stretch=1;
      this.impactFlashes.push(flare);
      this.scene.add(flare);
    }
    for (const c of ["#8bdfff", "#ff926b"]) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute(
        "position",
        new THREE.BufferAttribute(new Float32Array(90), 3).setUsage(
          THREE.DynamicDrawUsage,
        ),
      );
      geometry.setDrawRange(0, 0);
      const line = new THREE.Line(
        geometry,
        new THREE.LineBasicMaterial({
          color: c,
          transparent: true,
          opacity: 0.6,
          blending: THREE.AdditiveBlending,
        }),
      );
      line.frustumCulled = false;
      this.scene.add(line);
      this.trails.push(line);
      const auraGeometry=new THREE.BufferGeometry();auraGeometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array(108*18),3).setUsage(THREE.DynamicDrawUsage));
      auraGeometry.setAttribute('color',new THREE.BufferAttribute(new Float32Array(108*24).fill(1),4).setUsage(THREE.DynamicDrawUsage));
      const aura=new THREE.Mesh(auraGeometry,new THREE.MeshBasicMaterial({vertexColors:true,transparent:true,opacity:0,depthWrite:false,toneMapped:false,side:THREE.DoubleSide}));aura.userData.centers=new Float32Array(72*6);
      aura.frustumCulled=false;aura.visible=false;this.scene.add(aura);this.traitRings.push(aura);
      const ribbonGeometry=new THREE.BufferGeometry();
      ribbonGeometry.setAttribute("position",new THREE.BufferAttribute(new Float32Array(30*18),3).setUsage(THREE.DynamicDrawUsage));
      ribbonGeometry.setAttribute("color",new THREE.BufferAttribute(new Float32Array(30*24),4).setUsage(THREE.DynamicDrawUsage));
      ribbonGeometry.setDrawRange(0,0);
      const ribbon=new THREE.Mesh(ribbonGeometry,new THREE.MeshBasicMaterial({vertexColors:true,transparent:true,opacity:.85,depthWrite:false,side:THREE.DoubleSide,toneMapped:false}));
      ribbon.userData.tint=new THREE.Color(this.dashRibbons.length?"#ff743d":"#078bd6");ribbon.frustumCulled=false;ribbon.visible=false;
      this.scene.add(ribbon);this.dashRibbons.push(ribbon);
      const motion=new THREE.Mesh(ribbonGeometry.clone(),ribbon.material.clone());
      motion.userData.tint=ribbon.userData.tint;motion.frustumCulled=false;motion.visible=false;
      this.scene.add(motion);this.motionRibbons.push(motion);
    }
    this.observer = new ResizeObserver(() => this.resize());
    this.renderer.domElement.addEventListener("pointerdown", (e) => {
      this.dragging = true;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.renderer.domElement.setPointerCapture(e.pointerId);
    });
    this.renderer.domElement.addEventListener("pointermove", (e) => {
      if (this.dragging) {
        this.angle += (e.clientX - this.lastX) * 0.008;
        if (this.mode === "inspect")
          this.pitch = Math.max(
            -0.65,
            Math.min(1.2, this.pitch + (e.clientY - this.lastY) * 0.007),
          );
        this.lastX = e.clientX;
        this.lastY = e.clientY;
      }
    });
    this.renderer.domElement.addEventListener(
      "pointerup",
      () => (this.dragging = false),
    );
    this.setBeys([BEYS[0], BEYS[11]]);
  }
  attach(host: HTMLElement, mode: "home" | "battle" | "inspect" = "home") {
    if (this.host) this.observer.unobserve(this.host);
    this.host = host;
    if (this.mode !== mode) {
      this.cameraFocus.set(0, mode === "inspect" ? 0.25 : 0, 0);
      this.camera.position.set(
        ...((mode === "inspect" ? [0, 1.75, 2.5] : [9, 10, 12.5]) as [
          number,
          number,
          number,
        ]),
      );
    }
    this.mode = mode;
    this.renderer.domElement.style.touchAction =
      mode === "inspect" ? "none" : "pan-y";
    host.append(this.renderer.domElement);
    this.observer.observe(host);
    this.resize();
    this.stadium.visible = mode !== "inspect";
  }
  resize() {
    this.needsRender=true;
    if (!this.host) return;
    const w = this.host.clientWidth,
      h = this.host.clientHeight;
    if (!w || !h) return;
    const ratio = renderPixelRatio(
      w,
      h,
      devicePixelRatio,
      innerWidth < 700 ? 1.35 : 1.75,
    );
    this.camera.aspect = w / h;
    this.camera.setViewOffset(w,h,0,-h*this.combatOffset,w,h);
    this.cameraSnap=true;
    this.camera.updateProjectionMatrix();
    this.renderer.setDrawingBufferSize(w, h, ratio);
    this.renderer.domElement.style.width = w + "px";
    this.renderer.domElement.style.height = h + "px";
  }
  setReplayView(view:'auto'|'top'|'side'){this.replayView=view;this.cameraSnap=true;this.needsRender=true;}
  seekBattle(b:Battle){this.resetEffects();this.time=b.time;if(b.result){this.finish(b);this.time+=2;}this.cameraSnap=true;this.needsRender=true;}
  setBeys(beys: Bey[]) {
    this.replayView='auto';
    this.needsRender=true;
    this.highlightShot=null;
    this.impactHeight = Math.max(...beys.map(b => {
      const spec = modelSpec(b);
      return spec.bitHeight + spec.ratchetHeight + spec.bladeThickness + spec.profile.coreRise + .055;
    }));
    this.exploded = false;
    this.pitch = 0.54;
    this.renderer.domElement.dataset.assembly = "assembled";
    this.renderer.domElement.setAttribute(
      "aria-label",
      beys.map((b) => b.name).join(" 對 ") +
        "：實物貼圖與輪廓近似立體模型，可拖曳旋轉",
    );
    this.models.forEach((g) => {
      this.scene.remove(g);
      g.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          if (o instanceof THREE.InstancedMesh) o.dispose();
          o.geometry.dispose();
          const ms = Array.isArray(o.material) ? o.material : [o.material];
          ms.forEach((m) => {
            const material = m as THREE.MeshStandardMaterial;
            material.map?.dispose();
            if (material.emissiveMap !== material.map)
              material.emissiveMap?.dispose();
            m.dispose();
          });
        }
      });
    });
    this.models = beys.map((b,i) => {
      const texture = new THREE.TextureLoader().load(modelSpec(b).photo.src,()=>{this.needsRender=true;});
      const g = beyModel(b, texture);
        g.userData.spin=b.spin;
      const sizing=modelSpec(b);
      g.userData.contact=new BowlContact(g,TOP_RADIUS,sizing.bitHeight+sizing.ratchetHeight+sizing.bladeThickness*.5);
      const fx=beyEffects(b),spec=modelSpec(b);g.userData.effects=fx;g.userData.effectHitAt=-Infinity;g.userData.effectHeight=spec.bitHeight+spec.ratchetHeight+spec.bladeThickness*.5;
      const color=(this.traitRings[i].material as THREE.MeshBasicMaterial).color.set(fx.color),hsl=color.getHSL({h:0,s:0,l:0});
      if(hsl.s<.3)color.set(TYPE[b.type].color);else color.setHSL(hsl.h,Math.max(.55,hsl.s),Math.max(.38,Math.min(.58,hsl.l)));
      (this.trails[i].material as THREE.LineBasicMaterial).color.copy((this.traitRings[i].material as THREE.LineBasicMaterial).color);
      (this.dashRibbons[i].userData.tint as THREE.Color).copy((this.traitRings[i].material as THREE.LineBasicMaterial).color);
      const parts = g.userData.parts as THREE.Group[], links = g.userData.partLinks as number[];
      g.userData.partFloors = [0, 1, 2].map(link => {
        const floors = parts.flatMap((part, i) => links[i] === link ? [new THREE.Box3().setFromObject(part).min.y] : []);
        return floors.length ? Math.min(...floors) : 0;
      });
      this.scene.add(g);
      return g;
    });
    this.impactHeight=Math.max(...this.models.map(g=>g.userData.effectHeight*(g.userData.contact as BowlContact).scale));
    this.resetEffects();
  }
  private placeFloorRing(ring:THREE.Object3D,x:number,z:number){
    stadiumNormal(x,z,this.floorNormal);
    ring.quaternion.setFromUnitVectors(this.floorUp,this.floorNormal).multiply(this.ringRotation);
    ring.position.set(x,stadiumSurface(Math.hypot(x,z))+.035,z);
  }
  launch(b:Battle,age=0,frameDt=0){
    this.launchAt=this.time+Math.max(0,frameDt)-Math.max(0,age);this.needsRender=true;
    this.landingRings.forEach((ring,i)=>{const t=b.tops[i];this.placeFloorRing(ring,t.x,t.z);});
  }
  private resetEffects() {
    this.contactVfx.clear();this.motionRibbons.forEach(r=>r.visible=false);
    this.combatAz=this.angle+.4;
    this.combatOffset=0;this.camera.clearViewOffset();
    this.friction=this.friction.map((_,i)=>frictionFrame(1,0,0,i));
    this.launchAt=-Infinity;this.spinContactAt=-Infinity;this.renderer.domElement.dataset.spinContact="none";
    this.highlightImpactActive=false;
    this.finishRate=1;this.finishBeat=null;this.finishShock=this.finishZoom=0;this.finishLanded=this.finishLandingWave=false;this.finishDashPlayer=null;this.finishImpactAt=-Infinity;
    this.hitPlayback.reset();this.hitRing.visible=false;
    (this.hitRing.material as THREE.MeshBasicMaterial).color.set("#b8f6ff");
    this.models.forEach(g=>{g.userData.lean={x:0,z:0};delete g.userData.stop;delete g.userData.renderRpm;delete g.userData.bodySpin;delete g.userData.finishSpin;g.userData.contact.reset();g.userData.effectHitAt=-Infinity;(g.userData.parts as THREE.Group[]).forEach(p=>{p.position.set(0,0,0);p.rotation.set(0,0,0);});});
    this.traitRings.forEach(r=>r.visible=false);
    this.trailPositions = [[], []];
    this.trailTimes = [[], []];
    this.motionStrength.fill(0);
    this.dashStates = [null,null];
    this.dashRibbons.forEach(r=>r.visible=false);
    this.particles.length = 0;
    this.particleGeometry.setDrawRange(0,0);
    this.sparkStreaks.geometry.setDrawRange(0,0);
    this.shake = 0;
    this.contactHits=[];
    this.spinContactPower=0;
    this.impactFlashes.forEach(f => {
      f.userData.life=0;f.userData.stretch=1;f.userData.beam=null;
      f.material.map=this.particlePoints.material.map;
      f.material.rotation=0;f.material.opacity=0;f.renderOrder=0;
    });
    this.finished = null;
    this.exitTrail.visible = false;
  }
  private frameHighlight(b:Battle) {
    this.draw(0,b);
    this.camera.position.copy(this.cameraBase);this.cameraFocus.copy(this.cameraTarget);
    this.fitHighlight(b,b.tops);
    this.camera.lookAt(this.cameraFocus);
  }
  private fitHighlight(b:Battle,poses:readonly TopPose[]) {
    if(!this.highlightShot)return;
    const focus=this.cameraFocus;
    let radius=0;
    poses.forEach((p,i)=>{
      const margin=b.result?.finish==="burst"?1.62:.8;
      const ground=stadiumSurface(Math.hypot(p.x,p.z))+.065;
      const flight=b.result?.winner!==null&&b.result?.winner!==i&&["over","extreme"].includes(b.result?.finish??"")
        ?exitPose(b.result!.finish as "over"|"extreme",this.finishElapsed,{x:p.x,y:ground,z:p.z}):{x:p.x,y:ground,z:p.z};
      radius=Math.max(radius,Math.hypot(flight.x-focus.x,flight.y+.35-focus.y,flight.z-focus.z)+margin);
      const state=this.dashStates[i];
      if(!b.result&&state&&(state.grip||state.releaseAt!==undefined)&&railLatch(this.time-state.at,Infinity,state.releaseAt===undefined?0:this.time-state.releaseAt)>0)
        radius=Math.max(radius,Math.hypot(state.x-focus.x,.75-focus.y,state.z-focus.z)+.8);
    });
    if(!this.closeUp)radius=Math.max(radius,6.5+focus.length());
    const distance=this.camera.position.distanceTo(focus),required=viewRange(radius,this.camera);
    if(distance<required)this.camera.position.sub(focus).multiplyScalar(required/Math.max(.001,distance)).add(focus);
  }
  trackHighlight(hold:"impact"|"finish"|null,impact:BattleEvent|null) {
    this.highlightImpactActive=hold==="impact"&&!!impact;
    if(impact)this.highlightImpact.set(impact.x,stadiumSurface(Math.hypot(impact.x,impact.z))+.48,impact.z);
  }
  beginHighlight(b:Battle) {
    this.resetEffects();this.highlightShot="approach";this.frameHighlight(b);
  }
  showHighlightFinish(b:Battle) {
    // The replay clock already runs at 0.55x; avoid compounding its audio rate.
    this.highlightShot="finish";this.finish(b);this.finishRate=1;
    if(this.finishDashPlayer===null)this.frameHighlight(b);
  }
  endHighlight() {this.highlightShot=null;this.resetEffects();}
  soundPan(x:number,z:number) {
    this.camera.updateMatrixWorld();
    const basis=this.camera.matrixWorld.elements;
    return THREE.MathUtils.clamp(((x-this.cameraFocus.x)*basis[0]+(z-this.cameraFocus.z)*basis[2])/3,-.8,.8);
  }
  private spinAngle(g:THREE.Group,source:number,finish=false){
    const key=finish?'finishSpin':'bodySpin';return(g.userData[key]=spinPhase(source,g.userData.renderRpm??1,g.userData[key])).angle;
  }
  private drawBurstWake(index:number, model:THREE.Group, elapsed:number, approach:number, landingFade:number) {
    const origin=this.finishImpact;
    const energy=THREE.MathUtils.smoothstep(elapsed,0,.065)*(1-.46*approach)*landingFade;
    const parts=model.userData.parts as THREE.Group[], links=model.userData.partLinks as number[];
    for(const [layer,ribbon] of [this.dashRibbons[index],this.motionRibbons[index]].entries()){
      const position=ribbon.geometry.getAttribute('position') as THREE.BufferAttribute;
      const color=ribbon.geometry.getAttribute('color') as THREE.BufferAttribute;
      let vertex=0;
      if(energy>.01)for(const [i,part] of parts.entries()){
        const link=links[i];
        if(links.indexOf(link)!==i)continue;
        part.getWorldPosition(this.finishLift);
        const tip=this.finishLift;
        const contact=this.finishLandingWave?this.finishLandingPoints[link]:tip;
        const dx=THREE.MathUtils.lerp(tip.x,contact.x,approach)-origin.x;
        const dz=THREE.MathUtils.lerp(tip.z,contact.z,approach)-origin.z;
        const ground=this.finishLandingWave?contact.y:stadiumSurface(Math.hypot(tip.x,tip.z))+.05;
        const tipY=THREE.MathUtils.lerp(tip.y+.075,ground,approach);
        const length=Math.max(.02,Math.hypot(dx,dz)),nx=-dz/length,nz=dx/length;
        const bend=(link%2?-1:1)*Math.min(.43,length*.3);
        for(let segment=0;segment<8;segment++)for(let v=0;v<6;v++){
          const u=(segment+RIBBON_POINT[v])/8,arch=4*u*(1-u);
          const width=(layer?.032:.15)*(arch+u*.32)*energy*RIBBON_SIDE[v];
          const x=origin.x+dx*u+nx*(bend*arch+width),z=origin.z+dz*u+nz*(bend*arch+width);
          const y=origin.y+(tipY-origin.y)*u+arch*(.22+link*.06);
          const mix=.25+.75*u,white=layer?.84:.12*u;
          const r=THREE.MathUtils.lerp(this.finishDashTint.r,this.finishTint.r,mix);
          const g=THREE.MathUtils.lerp(this.finishDashTint.g,this.finishTint.g,mix);
          const b=THREE.MathUtils.lerp(this.finishDashTint.b,this.finishTint.b,mix);
          position.setXYZ(vertex,x,Math.max(stadiumSurface(Math.hypot(x,z))+.04,y),z);
          color.setXYZW(vertex,r+(1-r)*white,g+(1-g)*white,b+(1-b)*white,u*energy);
          vertex++;
        }
      }
      ribbon.visible=vertex>0;
      ribbon.geometry.setDrawRange(0,vertex);
      if(vertex)position.needsUpdate=color.needsUpdate=true;
    }
  }
  private prepareTrailCurve(path:number[],head:THREE.Vector3,end:number) {
    const curve=this.dashCurve,distance=this.dashDistances;
    distance[0]=0;
    for(let point=0;point<=end;point++){
      const at=point*3,section=point*DASH_SECTION_SIZE;
      let x=point===end?head.x:path[at],y=point===end?head.y+.22:path[at+1],z=point===end?head.z:path[at+2];
      if(point>0&&point<end){
        const next=point+1===end,nx=next?head.x:path[at+3],ny=next?head.y+.22:path[at+4],nz=next?head.z:path[at+5];
        const inX=x-path[at-3],inZ=z-path[at-1],outX=nx-x,outZ=nz-z;
        const before=Math.hypot(inX,inZ),after=Math.hypot(outX,outZ),shorter=Math.min(before,after);
        // Let the wake absorb the short backwards recoil of the visual rail latch.
        const fold=shorter<.18&&inX*outX+inZ*outZ<-.7*before*after;
        const trim=(fold?.65:.22)*shorter,back=trim/Math.max(.001,before),forward=trim/Math.max(.001,after);
        x+=(path[at-3]-x)*back+(nx-x)*forward;
        y+=(path[at-2]-y)*back+(ny-y)*forward;
        z+=(path[at-1]-z)*back+(nz-z)*forward;
      }
      curve[section]=x;curve[section+1]=y;curve[section+2]=z;
      if(point)distance[point]=distance[point-1]+Math.hypot(x-curve[section-DASH_SECTION_SIZE],z-curve[section-DASH_SECTION_SIZE+2]);
    }
    for(let point=0;point<=end;point++){
      const at=point*DASH_SECTION_SIZE,previous=Math.max(0,point-1)*DASH_SECTION_SIZE,next=Math.min(end,point+1)*DASH_SECTION_SIZE;
      const inX=curve[at]-curve[previous],inZ=curve[at+2]-curve[previous+2];
      const outX=curve[next]-curve[at],outZ=curve[next+2]-curve[at+2];
      const incoming=Math.hypot(inX,inZ),outgoing=Math.hypot(outX,outZ);
      const dx=inX/(incoming||1)+outX/(outgoing||1),dz=inZ/(incoming||1)+outZ/(outgoing||1),bisector=Math.hypot(dx,dz);
      // Retract both sides through a tight turn so the ribbon does not fold across itself.
      const width=incoming&&outgoing?.22+.78*bisector*.5:1;
      curve[at+3]=-(bisector>.001?dz/bisector:outZ/(outgoing||1))*width;
      curve[at+4]=(bisector>.001?dx/bisector:outX/(outgoing||1))*width;
    }
  }
  private sampleTrailCurve(at:number,end:number,from:number,into:Float64Array,offset:number) {
    const distance=this.dashDistances,curve=this.dashCurve;
    while(from+1<end&&distance[from+1]<=at)from++;
    const length=distance[from+1]-distance[from];
    const weight=length<.00001?1:(at-distance[from])/length;
    const start=from*DASH_SECTION_SIZE;
    for(let i=0;i<DASH_SECTION_SIZE;i++)into[offset+i]=THREE.MathUtils.lerp(curve[start+i],curve[start+DASH_SECTION_SIZE+i],weight);
    return from;
  }
  private drawMotionWake(index:number,path:number[],head:THREE.Vector3,strength:number) {
    const ribbon=this.motionRibbons[index],end=path.length/3-1;
    ribbon.visible=false;
    ribbon.geometry.setDrawRange(0,0);
    if(end<1||strength<.025)return;
    this.prepareTrailCurve(path,head,end);
    const length=this.dashDistances[end],sections=this.dashSections;
    if(length<.035)return;
    const segments=Math.min(15,end);
    let sample=0;
    for(let point=0;point<=segments;point++)
      sample=this.sampleTrailCurve(length*point/segments,end,sample,sections,point*DASH_SECTION_SIZE);
    const positions=ribbon.geometry.getAttribute('position'),colors=ribbon.geometry.getAttribute('color');
    const tint=ribbon.userData.tint as THREE.Color;
    let vertex=0;
    for(let layer=0;layer<2;layer++)for(let segment=0;segment<segments;segment++)for(let v=0;v<6;v++){
      const point=segment+RIBBON_POINT[v],u=point/segments,at=point*DASH_SECTION_SIZE;
      const fade=u*u*(3-2*u);
      const width=(layer?.018+.047*fade:.035+.29*fade)*strength*RIBBON_SIDE[v];
      const light=layer?.50+.42*fade:.10+.14*fade;
      positions.setXYZ(vertex,sections[at]+sections[at+3]*width,sections[at+1]+(layer?.025:0),sections[at+2]+sections[at+4]*width);
      colors.setXYZW(vertex,tint.r+(1-tint.r)*light,tint.g+(1-tint.g)*light,tint.b+(1-tint.b)*light,fade*strength*(layer?.94:.62));
      vertex++;
    }
    ribbon.visible=true;
    ribbon.geometry.setDrawRange(0,vertex);
    positions.needsUpdate=colors.needsUpdate=true;
  }
  private drawDashWake(index:number,path:number[],head:THREE.Vector3,age:number,energy:number,latch:number,impact:number,style:BeyEffects['dash']) {
    const end=path.length/3-1,sections=this.dashSections;
    this.prepareTrailCurve(path,head,end);
    const total=this.dashDistances[end],pulse=(age*3.2)%1;
    for(let layer=0;layer<2;layer++){
      const ribbon=layer?this.motionRibbons[index]:this.dashRibbons[index];
      const position=ribbon.geometry.getAttribute('position'),color=ribbon.geometry.getAttribute('color');
      const tint=ribbon.userData.tint as THREE.Color;
      const lanes=layer?3:1,segments=Math.min(end,layer?10:DASH_WAKE_SEGMENTS);
      let sample=0;
      for(let point=0;point<=segments;point++)sample=this.sampleTrailCurve(total*point/segments,end,sample,sections,point*DASH_SECTION_SIZE);
      let vertex=0;
      for(let lane=0;lane<lanes;lane++)for(let segment=0;segment<segments;segment++){
        for(let v=0;v<6;v++){
          const point=segment+RIBBON_POINT[v],u=point/segments,at=point*DASH_SECTION_SIZE;
          const flash=Math.max(0,1-Math.abs(u-pulse)*4)*(1-Math.abs(2*pulse-1)*.55);
          const spread=(.07+.83*u**.72)*style.width*energy;
          const side=RIBBON_SIDE[v],offset=layer?(lane-1)*spread*.66:0;
          const width=layer?(.027+.043*u+.025*flash)*style.width:spread*(1+.18*flash+.16*style.pulse);
          const shift=offset+side*width*energy;
          const lift=layer?.018+.054*u:0;
          const ghost=layer&&lane!==1;
          const railGlow=latch*(1-u)**2;
          const white=Math.min(1,(layer?(ghost?.24+.37*flash:.92+.06*flash):.12+.3*flash)+impact*u*.28+railGlow*.34);
          const alpha=(u**.76+railGlow*.27)*energy*(layer?.83+.16*flash:.52+.39*flash)*(ghost?1-.48*u:1);
          position.setXYZ(vertex,sections[at]+sections[at+3]*shift,sections[at+1]+lift,sections[at+2]+sections[at+4]*shift);
          color.setXYZW(vertex,tint.r+(1-tint.r)*white,tint.g+(1-tint.g)*white,tint.b+(1-tint.b)*white,alpha);
          vertex++;
        }
      }
      if(!layer)vertex=this.drawDashMarks(end,age,energy,latch,style.width,tint,position as THREE.BufferAttribute,color as THREE.BufferAttribute,vertex);
      ribbon.visible=vertex>0;
      ribbon.geometry.setDrawRange(0,vertex);
      position.needsUpdate=color.needsUpdate=true;
    }
  }
  private drawDashMarks(end:number,age:number,energy:number,latch:number,width:number,tint:THREE.Color,
    position:THREE.BufferAttribute,color:THREE.BufferAttribute,vertex:number) {
    const spacing=.75,total=this.dashDistances[end],point=this.dashMark;
    const phase=(age*5.8/spacing)%1;
    for(let i=0;i<3;i++){
      const behind=.24+(i+1-phase)*spacing,at=total-behind;
      if(at<=.12)break;
      this.sampleTrailCurve(at,end,0,point,0);
      const normal=Math.hypot(point[3],point[4]);
      if(normal<.001)continue;
      const dx=point[4]/normal,dz=-point[3]/normal,x=point[0],y=point[1]+.085,z=point[2];
      const alpha=energy*Math.min(1,(at-.12)/.32,(behind-.24)/.24,1-i*.16);
      for(let arm=-1;arm<=1;arm+=2)for(let v=0;v<6;v++){
        const tip=RIBBON_POINT[v]===1,along=(tip?.17:-.19)+RIBBON_SIDE[v]*.034;
        const across=tip?0:arm*.32*width;
        const white=tip?.9:.42;
        position.setXYZ(vertex,x+dx*along-dz*across,y,z+dz*along+dx*across);
        color.setXYZW(vertex,tint.r+(1-tint.r)*white,tint.g+(1-tint.g)*white,tint.b+(1-tint.b)*white,alpha);
        vertex++;
      }
      const glint=(age*9+i*.33)%1,side=i%2?1:-1;
      const sparkAlpha=alpha*Math.sin(Math.PI*glint)*(.66+.34*latch);
      for(let v=0;v<6;v++){
        const tip=RIBBON_POINT[v]===1;
        const along=(tip?.18:-.16)-glint*.23;
        const across=side*(.42+glint*.53+(tip?0:.09))*width+RIBBON_SIDE[v]*(tip?.019:.005);
        position.setXYZ(vertex,x+dx*along-dz*across,y+.025+glint*.14,z+dz*along+dx*across);
        color.setXYZW(vertex,1,.84+tint.g*.16,.65+tint.b*.35,sparkAlpha*(tip?1:.17));
        vertex++;
      }
    }
    return vertex;
  }
  private drawFinishSparks(model:THREE.Group,kind:'burst'|'over'|'extreme',age:number,landingAt:number,approach:number,landingFade:number) {
    const energy=THREE.MathUtils.smoothstep(age,0,.045)*landingFade;
    let slot=this.particles.length;
    if(energy<.01||slot>=360)return slot;
    const points=this.particleGeometry.getAttribute('position'),colors=this.particleGeometry.getAttribute('color');
    const streaks=this.sparkStreaks.geometry.getAttribute('position'),streakColors=this.sparkStreaks.geometry.getAttribute('color');
    const path=this.exitTrail.geometry.getAttribute('position');
    const parts=model.userData.parts as THREE.Group[],links=model.userData.partLinks as number[];
    const burst=kind==='burst',extreme=kind==='extreme',origin=this.finishImpact;
    const tint=THREE.MathUtils.smoothstep(age,.018,.22);
    const baseR=THREE.MathUtils.lerp(this.finishDashTint.r,this.finishTint.r,tint);
    const baseG=THREE.MathUtils.lerp(this.finishDashTint.g,this.finishTint.g,tint);
    const baseB=THREE.MathUtils.lerp(this.finishDashTint.b,this.finishTint.b,tint);
    const limit=innerWidth<700?6:9;
    const bounce=Math.max(0,age-landingAt)/LANDING_TAIL;
    for(let part=0;part<(burst?parts.length:1);part++){
      if(burst&&links.indexOf(links[part])!==part)continue;
      const tip=burst?parts[part].getWorldPosition(this.finishLift):model.position;
      const contact=this.finishLandingWave?this.finishLandingPoints[burst?links[part]:0]:tip;
      const ground=this.finishLandingWave?contact.y:burst?stadiumSurface(Math.hypot(contact.x,contact.z))+.05:.13;
      for(let i=0;i<(burst?limit:limit*2)&&slot<360;i++){
        const stagger=(i*.618034+part*.19)%1,delay=stagger*(extreme?.085:.13);
        const travel=age-delay;
        if(travel<=0)continue;
        const phase=Math.min(1,travel/(landingAt-delay));
        let sx:number,sy:number,sz:number,tx:number,ty:number,tz:number;
        if(bounce>0){
          const angle=burst?i*2.39996+part*.51:extreme?i*2.39996:Math.PI*(contact.x>0?1:0)+(stagger-.5)*2;
          const vx=Math.cos(angle)*(burst?.52:extreme?.73:1.38);
          const vz=Math.sin(angle)*(burst?.52:extreme?.65:1.08)+(extreme?.63:0);
          const lift=(extreme?1.28:burst?.42:.22)*(.45+.55*stagger);
          const reach=bounce*(2-bounce)*(.6+.4*stagger);
          const tail=Math.max(0,bounce-.22),tailReach=tail*(2-tail)*(.6+.4*stagger);
          sx=contact.x+vx*reach;sz=contact.z+vz*reach;
          tx=contact.x+vx*tailReach;tz=contact.z+vz*tailReach;
          sy=(burst?stadiumSurface(Math.hypot(sx,sz))+.05:ground)+lift*Math.sin(Math.PI*bounce);
          ty=(burst?stadiumSurface(Math.hypot(tx,tz))+.05:ground)+lift*Math.sin(Math.PI*tail);
        } else {
          const spreadIn=THREE.MathUtils.smoothstep(travel,0,.18);
          const u=phase**.72*(.65+.35*stagger);
          const offset=Math.min(16.999,travel/landingAt*17);
          const sample=Math.floor(offset),blend=offset-sample;
          const handoff=THREE.MathUtils.smoothstep(travel,0,.085);
          const x=THREE.MathUtils.lerp(origin.x,burst?tip.x:THREE.MathUtils.lerp(path.getX(sample),path.getX(sample+1),blend),burst?u:handoff);
          const y=burst?THREE.MathUtils.lerp(origin.y,tip.y+.1,u)+.26*4*u*(1-u):THREE.MathUtils.lerp(origin.y,THREE.MathUtils.lerp(path.getY(sample),path.getY(sample+1),blend),handoff);
          const z=THREE.MathUtils.lerp(origin.z,burst?tip.z:THREE.MathUtils.lerp(path.getZ(sample),path.getZ(sample+1),blend),burst?u:handoff);
          const dx=burst?tip.x-origin.x:path.getX(sample+1)-path.getX(sample);
          const dz=burst?tip.z-origin.z:path.getZ(sample+1)-path.getZ(sample);
          const norm=Math.max(.04,Math.hypot(dx,dz));
          const spread=(i%2?1:-1)*stagger*spreadIn*(extreme?.31:.54);
          sx=THREE.MathUtils.lerp(x-dz/norm*spread,contact.x,approach);
          sz=THREE.MathUtils.lerp(z+dx/norm*spread,contact.z,approach);
          const floor=burst?stadiumSurface(Math.hypot(sx,sz)):Math.min(y,stadiumSurface(Math.hypot(sx,sz)));
          const airY=Math.max(floor+.08,y+.045+spreadIn*stagger*(extreme?.77:burst?.42:.21));
          sy=THREE.MathUtils.lerp(airY,ground,approach);
          const length=(extreme?.65:burst?.26:.41)*spreadIn*(1-phase*.65)*(1-approach);
          tx=sx-dx/norm*length;ty=sy+.12*phase*(1-approach);tz=sz-dz/norm*length;
        }
        const brightness=THREE.MathUtils.smoothstep(phase,0,.12)*(.7+.3*stagger)*energy;
        const white=i%3===0?.88:.28;
        const red=(baseR+(1-baseR)*white)*brightness;
        const green=(baseG+(1-baseG)*white)*brightness;
        const blue=(baseB+(1-baseB)*white)*brightness;
        points.setXYZ(slot,sx,sy,sz);colors.setXYZ(slot,red,green,blue);
        streaks.setXYZ(slot*2,sx,sy,sz);streaks.setXYZ(slot*2+1,tx,ty,tz);
        streakColors.setXYZ(slot*2,red,green,blue);streakColors.setXYZ(slot*2+1,red*.24,green*.24,blue*.24);
        slot++;
      }
    }
    return slot;
  }
  event(e: BattleEvent, battle?: Battle, dashPlayer=dashContactPlayer(e,battle)): boolean {
    const dashHit=battle ? this.hitPlayback.trigger(e,battle,this.time,dashPlayer) : false;
    const dashStrike=dashPlayer!==null;
    if (e.type === "hit") {
      const contact=contactFeedback(e,battle);
      if(contact){this.contactHits=this.contactHits.filter(h=>this.time-h.at<.45).slice(-7);this.contactHits.push({at:this.time,feedback:contact});}
      this.models.forEach(g=>g.userData.effectHitAt=this.time);
      this.dashStates.forEach(s=>{if(s?.grip){s.releaseAt=this.time;s.grip=false;}});
      const lead=battle?beyEffects(hitBey(battle)):null;
      const opposed=this.models[0].userData.spin!==this.models[1].userData.spin;
      const accents=this.models.map(g=>collisionAccent(g.userData.effects,opposed));
      this.renderer.domElement.dataset.spinContact=opposed?'opposed':'matched';
      if(opposed&&!this.reduced){this.spinContactAt=this.time;this.hitRing.position.set(e.x,stadiumSurface(Math.hypot(e.x,e.z))+.09,e.z);(this.hitRing.material as THREE.MeshBasicMaterial).color.copy((this.traitRings[0].material as THREE.MeshBasicMaterial).color).lerp((this.traitRings[1].material as THREE.MeshBasicMaterial).color,.5);}
      const colors=this.models.map(g=>(g.userData.effects as BeyEffects).color);
      const profile = impactProfile(dashStrike ? Math.max(10,e.strength*1.35) : e.strength);
      const height = this.impactHeight+stadiumSurface(Math.hypot(e.x,e.z))+.03;
      const wake=dashPlayer===null?null:this.dashStates[dashPlayer];
      if(!this.reduced&&dashPlayer!==null&&wake&&!wake.impact&&this.time-wake.at<.74){
        const head=new THREE.Vector3(e.x,height-.22,e.z);
        wake.impact={at:this.time,point:head};
        this.trailPositions[dashPlayer].push(e.x,height,e.z);
        this.trailTimes[dashPlayer].push(this.time);
      }
      const driver=dashPlayer??0,target=1-driver;
      const direction=driver===0?1:-1;
      const nx=contact?contact.nx*direction:battle?battle.tops[target].x-battle.tops[driver].x:1;
      const nz=contact?contact.nz*direction:battle?battle.tops[target].z-battle.tops[driver].z:0;
      if(!this.reduced){
        this.contactVfx.emit({time:this.time,x:e.x,z:e.z,height,strength:dashStrike?Math.max(10,e.strength):e.strength,
          nx,nz,glance:contact?1-contact.headOn:0,
          color:colors[driver],otherColor:colors[target],dash:dashStrike});
      }
      if(contact){profile.gain*=contact.weight;profile.sparks=Math.max(2,Math.round(profile.sparks*contact.weight));profile.shake*=contact.headOn*contact.headOn;}
      if(opposed)this.spinContactPower=.65*Math.max(0,(profile.gain-.36)/1.14);
      if(dashStrike) {
        profile.shake*=1.5;
        this.hitRing.position.set(e.x,stadiumSurface(Math.hypot(e.x,e.z))+.09,e.z);
      }
      profile.shake=Math.min(.012,profile.shake*1.8);
      if (!this.reduced && profile.shake > this.shake * Math.exp(-this.shakeAge * 20)) {
        this.shake = profile.shake;
        this.shakeAge = 0;
      }
      if (!this.reduced && profile.tier > 0) {
        const flares=[...this.impactFlashes].sort((a,b)=>a.userData.life-b.userData.life);
        const heavy=profile.tier===2;
        for(let beam=0;beam<(heavy?2:1);beam++){
          const flare=flares[beam];
          flare.position.set(e.x, height, e.z);
          const mat=flare.material as THREE.SpriteMaterial;
          flare.userData.beam=heavy?beam:null;
          if(heavy){
            mat.color.set(0xffffff);
            flare.userData.nx=nx;
            flare.userData.nz=nz;
            flare.userData.dash=dashStrike;
            flare.userData.hold=this.highlightImpactActive&&e.time===battle?.time;
          }else{
            mat.color.set(lead?.color??colors[0]).lerp(new THREE.Color("#ffffff"),.25);
            mat.rotation=0;
          }
          flare.userData.life=flare.userData.totalLife=IMPACT_FLASH_TIME;
          flare.userData.size=heavy?.56+profile.gain*1.32:.7+profile.gain*1.65;
          flare.userData.stretch=heavy?(dashStrike?2.65:2.1):1;
        }
      }
      const count = Math.min(360 - this.particles.length, this.reduced ? 8 : innerWidth < 700 ? 24 : 48, profile.sparks);
      for (let i = 0; i < count; i++) {
        const a = i * 2.39996 + e.time,glance=contact?1-contact.headOn:0,nx=contact?.nx??1,nz=contact?.nz??0;
        const accent=accents[i%2];
        const life = this.reduced ? .08 : (.17 + profile.tier * .09 + (i % 4) * .035)*accent.decay;
        const speed = this.reduced ? 0 : (.7 + profile.gain) * (1 + (i % 4) * .65)*accent.spread*(1.4+profile.tier*.45);
        this.particles.push({
          p: new THREE.Vector3(e.x, height, e.z),
          v: new THREE.Vector3(
            (nx*Math.cos(a)*(1-glance*.65)-nz*Math.sin(a)*(1+glance*.6))*speed,
            this.reduced ? 0 : (accent.lift + (i % 5) * .35)*(1-glance*.6),
            (nz*Math.cos(a)*(1-glance*.65)+nx*Math.sin(a)*(1+glance*.6))*speed,
          ),
          life, totalLife: life,owner:i%2,curl:this.reduced?0:accent.curl,dashImpactAt:dashStrike?this.time:undefined,
          color: new THREE.Color(battle?(i%3?colors[i%2]:"#fff5d2"):dashHit ? i%3 ? "#8eefff" : "#ffffff" : i % 3 ? "#ffbd60" : "#fff5d2"),
        });
      }
    }
    if (e.type === "dash" && (e.player===0||e.player===1)) {
      const old=this.dashStates[e.player];
      if(old&&this.time-old.at<.12)return false;
      const r=Math.max(.01,Math.hypot(e.x,e.z)),nx=e.x/r,nz=e.z/r;
      const grip=hasRail(e.x,e.z);
      // shortcut: 貼軌位置依現有齒軌與模型外緣近似，盤體尺寸改動時需同步校準。
      this.dashStates[e.player]={at:this.time,x:nx*4,z:nz*4,grip};
      const startX=grip?nx*4.13:e.x,startZ=grip?nz*4.13:e.z;
      this.trailPositions[e.player]=this.reduced?[]:[startX,stadiumSurface(Math.hypot(startX,startZ))+.24,startZ];
      this.trailTimes[e.player]=this.reduced?[]:[this.time];
      if(!grip)return false;
      const x=nx*4.13,z=nz*4.13;
      if(!this.reduced) {
        const flare=this.impactFlashes.find(f=>f.userData.life<=0)??this.impactFlashes[0];
        flare.userData.beam=null;
        flare.userData.stretch=1;(flare.material as THREE.SpriteMaterial).rotation=0;
        (flare.material as THREE.SpriteMaterial).color.copy((this.traitRings[e.player].material as THREE.MeshBasicMaterial).color);
        flare.position.set(x,.51,z);flare.userData.life=flare.userData.totalLife=.16;flare.userData.size=1.1;
      }
      const count=Math.min(360-this.particles.length,this.reduced?4:innerWidth<700?12:24);
      for(let i=0;i<count;i++){
        const tangent=((i%7)-3)*.8,life=this.reduced?.08:.15+(i%4)*.025;
        this.particles.push({p:new THREE.Vector3(x,.51,z),v:this.reduced?new THREE.Vector3():new THREE.Vector3(-nx*(1+i%3)-nz*tangent,.8+(i%4)*.45,-nz*(1+i%3)+nx*tangent),life,totalLife:life,owner:e.player,curl:this.reduced?0:(this.models[e.player].userData.effects as BeyEffects).spin*5,color:new THREE.Color(i%3?(this.traitRings[e.player].material as THREE.MeshBasicMaterial).color:"#fff6d9")});
      }
    }
    return dashHit;
  }
  finish(b: Battle) {
    if (!b.result) return 1;
    this.models.forEach(g=>delete g.userData.finishSpin);
    const contact=this.hitPlayback.handoff(b,this.time,this.reduced)?this.hitPlayback.contact:null;
    const hit=this.hitPlayback.sample(this.time,this.reduced);
    const kind=b.result.winner===null?'draw':b.result.finish;
    const drama=finishDrama(kind,0,this.reduced);
    this.finishBeat=finishLandingBeat(kind,this.reduced);
    this.finishRate=contact?Math.max(.35,Math.min(drama.rate,.6,hit.scale)):drama.rate;
    this.finishShock=contact?hit.shock:0;this.finishZoom=contact?hit.zoom:0;
    this.finishDashPlayer=contact?.player??null;
    this.finishImpactAt=contact?.at??-Infinity;
    this.finishCameraPosition.copy(this.camera.position);this.finishCameraFocus.copy(this.cameraFocus);
    this.hitPlayback.reset();this.hitRing.visible=false;
    this.finished = b;
    if(b.result.finish==='spin')this.models.forEach(g=>delete g.userData.stop);
    this.dashStates=this.dashStates.map((state,i)=>i===this.finishDashPlayer&&state?.impact?state:null);
    this.dashRibbons.forEach(r=>r.visible=false);
    this.finishTime = this.time;
    this.finishLanded=this.finishLandingWave=false;
    const result = b.result;this.finishTint.set(FINISH_COLORS[kind]);
    (this.hitRing.material as THREE.MeshBasicMaterial).color.copy(this.finishTint);
    if(contact&&result.winner!==null&&(kind==='burst'||kind==='over'||kind==='extreme')) {
      const {x,z}=contact.event,player=contact.player,loser=b.tops[1-result.winner];
      const color=(this.models[player].userData.effects as BeyEffects).color;
      this.finishDashTint.set(color);
      this.finishImpact.set(x,stadiumSurface(Math.hypot(x,z))+.33,z);
      this.placeFloorRing(this.hitRing,x,z);
      this.contactVfx.emit({
        time:this.time,x,z,height:this.finishImpact.y,
        strength:kind==='over'?9:14,nx:kind==='over'?Math.sign(loser.x||1):kind==='extreme'?0:loser.x-b.tops[result.winner].x,
        nz:kind==='extreme'?1:kind==='over'?0:loser.z-b.tops[result.winner].z,
        glance:kind==='over'?.6:0,color,otherColor:FINISH_COLORS[kind],finish:kind,
      },contact.at);
      const flash=this.time-contact.at>=IMPACT_FLASH_TIME?this.impactFlashes.find(f=>f.userData.life<=0):undefined;
      if(flash){
        flash.userData.beam=null;
        flash.position.copy(this.finishImpact);
        flash.userData.life=flash.userData.totalLife=.115;
        flash.userData.size=kind==='extreme'?1.65:1.18;
        flash.userData.stretch=kind==='burst'?1:1.65;
        const material=flash.material as THREE.SpriteMaterial;
        material.rotation=kind==='over'?.4:0;
        material.color.copy(this.finishTint).lerp(new THREE.Color('#fff4d4'),.55);
      }
    }
    this.exitTrail.visible = false;
    const losers = result.winner === null ? [0, 1] : [1 - result.winner];
    for (const index of losers) {
      const top = b.tops[index], start = this.particles.length;
      if(!contact&&result.finish!=='spin')this.event({type: "hit", x: top.x, z: top.z, strength: kind === "draw" ? 1 : kind === "burst" || kind === "extreme" ? 14 : 8, player:index, time:b.time},b,null);
      if(!contact&&result.winner!==null)this.placeFloorRing(this.hitRing,top.x,top.z);
      for (let i=start;i<this.particles.length;i++){
        const p=this.particles[i];p.owner=index;p.curl=this.reduced?0:collisionAccent(this.models[index].userData.effects,b.tops[0].bey.spin!==b.tops[1].bey.spin).curl;
        p.color.copy((this.traitRings[index].material as THREE.MeshBasicMaterial).color).lerp(this.finishTint,.35);
        if(!this.reduced&&result.winner!==null){
          p.life=p.totalLife*=kind==='burst'?1.45:1.2;
          if(kind==='burst')p.v.y*=1.65;
          else if(kind==='over'){p.v.x+=Math.sign(top.x||1)*3;p.v.y*=1.35;}
          else if(kind==='extreme'){p.v.x*=.45;p.v.z+=5;}
        }
      }
      if ((result.finish === "over" || result.finish === "extreme") && result.winner !== null) {
        const positions = this.exitTrail.geometry.getAttribute("position") as THREE.BufferAttribute;
        const g=this.models[index],lean=g.userData.lean;
        (g.userData.contact as BowlContact).place(top.x,top.z,lean?.x??0,lean?.z??0,this.spinAngle(g,-top.rotation),0);
        const origin = {x:top.x, y:g.position.y, z:top.z},fx=this.models[index].userData.effects as BeyEffects;
        const colors=this.exitTrail.geometry.getAttribute('color') as THREE.BufferAttribute,own=(this.traitRings[index].material as THREE.MeshBasicMaterial).color,end=this.finishTint;
        for (let i=0; i<18; i++) {
          const pose = exitPose(result.finish, i/17*(result.finish === "over" ? .95 : .55), origin);
          const accent=finishAccent(fx,result.finish,i/17*(result.finish==='over'?.95:.55));
          positions.setXYZ(i,pose.x+Math.sin(i/17*Math.PI*4)*accent.angle*.18,pose.y+g.userData.effectHeight*(g.userData.contact as BowlContact).scale+accent.bounce,pose.z);
          const mix=i/17*.65;colors.setXYZ(i,own.r*(1-mix)+end.r*mix,own.g*(1-mix)+end.g*mix,own.b*(1-mix)+end.b*mix);
        }
        if(contact)positions.setXYZ(0,this.finishImpact.x,this.finishImpact.y,this.finishImpact.z);
        positions.needsUpdate = true;colors.needsUpdate=true;
        this.exitTrail.geometry.computeBoundingSphere();
        this.exitTrail.geometry.setDrawRange(0,0);
        (this.exitTrail.material as THREE.LineBasicMaterial).color.set("#ffffff");
        this.exitTrail.visible = !this.reduced;
      }
    }
    (this.hitRing.material as THREE.MeshBasicMaterial).color.copy(this.finishTint);
    return this.finishRate;
  }
  draw(
    dt: number,
    battle: Battle | null = null,
    previous: readonly TopPose[] = [],
    alpha = 1,
    openingSeconds: number | null = null,
    cameraDt = dt,
  ) {
    this.time += dt;
    const finishAge=Math.max(0,this.time-this.finishTime),finishElapsed=this.finishElapsed;
    const drama=finishDrama(battle?.result?.winner===null?'draw':battle?.result?.finish??'spin',finishElapsed,this.reduced);
    const landingAge=finishElapsed-drama.landingAt;
    const landingApproach=THREE.MathUtils.smoothstep(landingAge,-.17,0);
    const chainedLanding=this.finishDashPlayer!==null&&drama.landingAt>0;
    const landingFade=chainedLanding&&(landingAge<0||this.finishLandingWave||(!this.finishLanded&&landingAge<.15))
      ?1-THREE.MathUtils.smoothstep(landingAge,.025,LANDING_TAIL):0;
    const hit=this.hitPlayback.sample(this.time,this.reduced);
    const spinShock=this.reduced?0:Math.max(0,1-(this.time-this.spinContactAt)/.24)*this.spinContactPower;
    const shock=battle?.result?Math.max(drama.shock,this.finishShock*(1-THREE.MathUtils.smoothstep(finishAge,0,.18))):Math.max(hit.shock,spinShock);
    const ringPulse=shock*(chainedLanding&&landingAge>=0?landingFade*THREE.MathUtils.smoothstep(landingAge,0,.035):1);
    this.hitRing.visible=!!battle&&shock>0;
    this.hitRing.scale.setScalar(1+(1-shock)*6.8);
    const ringMaterial=this.hitRing.material as THREE.MeshBasicMaterial;
    ringMaterial.opacity=ringPulse*.9;
    if(battle?.result&&this.finishDashPlayer!==null)
      ringMaterial.color.copy(this.finishDashTint).lerp(this.finishTint,THREE.MathUtils.smoothstep(finishElapsed,0,.24));
    const poses = battle?.tops.map((t, i) =>
      interpolatePose(previous[i] ?? t, t, alpha),
    );
    const inspecting = this.mode === "inspect";
    const entry =
      openingSeconds === null
        ? null
        : entryPose(openingSeconds, 0, this.reduced);
    const openingPhase = entry?.phase ?? "none";
    if (this.renderer.domElement.dataset.opening !== openingPhase)
      this.renderer.domElement.dataset.opening = openingPhase;
    const launchAge=this.time-this.launchAt,launchPulse=!this.reduced&&battle&&!entry?Math.max(0,1-launchAge/.55):0;
    const launchPhase=launchPulse>0?'burst':'none';if(this.renderer.domElement.dataset.launch!==launchPhase)this.renderer.domElement.dataset.launch=launchPhase;
    this.landingRings.forEach(r=>{r.visible=launchPulse>0;if(launchPulse>0){r.scale.setScalar(1+(1-launchPulse)*3);(r.material as THREE.MeshBasicMaterial).opacity=launchPulse*.7;}});
    const az = inspecting ? this.angle : this.angle * 0.3+(this.highlightShot==="approach"?.75:this.highlightShot==="finish"?-.45:0);
    const previewDistance = this.exploded ? 2.4 : 1.9;
    const base = inspecting
      ? this.cameraBase.set(
          Math.sin(az) * Math.cos(this.pitch) * previewDistance,
          0.25 + Math.sin(this.pitch) * previewDistance,
          Math.cos(az) * Math.cos(this.pitch) * previewDistance,
        )
      : this.cameraBase.set(Math.sin(az) * 12.5, 10.8, Math.cos(az) * 12.5);
    if (this.mode === "home") {
      base.set(9 + Math.sin(this.time * 0.07) * 1.5, 10, 12.5);
    }
    if (battle && !this.reduced) {
      const distance = Math.hypot(
        battle.tops[0].x - battle.tops[1].x,
        battle.tops[0].z - battle.tops[1].z,
      );
      base.multiplyScalar(0.91 + Math.min(distance, 7) * 0.018);
      if (battle.tops.some((t) => t.dashUntil > battle.time)) {
        base.y *= 0.87;
      }

    }
    const look = this.cameraTarget.set(0, inspecting ? 0.25 : 0, 0);
    const exitFinish = !!battle?.result && ["over", "extreme"].includes(battle.result.finish);
    if (battle && (!this.closeUp || exitFinish))
      base.multiplyScalar(Math.max(1, 1.1 / this.camera.aspect));
    // 接盤最外緣連同傾斜模型需要6.5的取景半徑。
    if(exitFinish)base.multiplyScalar(Math.max(1,viewRange(6.5,this.camera)/base.length()));
    if (battle && this.closeUp && !exitFinish) {
      const [a, b] = poses!,
        distance = Math.hypot(a.x - b.x, a.z - b.z);
      look.set((a.x + b.x) / 2, 0.2, (a.z + b.z) / 2);
      const spread=battle.result?.finish==="burst" ? 1-Math.pow(1-Math.min(1,finishElapsed/1.25),3) : 0;
      const range = closeUpRange(distance+spread*1.64, this.camera, entry?.height ?? 0);
      base.set(
        look.x + Math.sin(az + 0.4) * range,
        3.4,
        look.z + Math.cos(az + 0.4) * range,
      );
      const zoom=battle.result?this.finishZoom*(1-THREE.MathUtils.smoothstep(finishAge,0,.3)):hit.zoom;
      if(zoom>0) {
        const factor=hitZoomFactor(base.distanceTo(look),range*1.03,zoom);
        base.sub(look).multiplyScalar(factor).add(look);
      }
    }
    const combatShot=!!battle&&this.closeUp&&!battle.result&&!entry&&!this.highlightShot&&this.replayView==='auto';
    const combatPoints=combatShot?poses!.map(p=>({x:p.x,y:stadiumSurface(Math.hypot(p.x,p.z))+.34,z:p.z})):null;
    if(combatPoints){
      const [a,b]=combatPoints,distance=Math.hypot(a.x-b.x,a.z-b.z);
      let targetAz=az+.4;
      if(this.camera.aspect<.8&&distance>2.4&&!this.reduced){
        const axis=Math.atan2(a.x-b.x,a.z-b.z);
        const delta=Math.atan2(Math.sin(axis-this.combatAz),Math.cos(axis-this.combatAz));
        targetAz=this.combatAz+(delta>Math.PI/2?delta-Math.PI:delta< -Math.PI/2?delta+Math.PI:delta);
      }
      if(this.cameraSnap)this.combatAz=targetAz;
      else this.combatAz=combatTurn(this.combatAz,targetAz,damping(cameraDt,3));
      look.set((a.x+b.x)/2,(a.y+b.y)/2,(a.z+b.z)/2);
      const shot=combatFrame(combatPoints,this.camera.fov,this.camera.aspect,this.combatAz);
      // Leave breathing room in normal play so a dash hit can close in without cropping.
      base.set(shot.x,shot.y,shot.z).sub(look).multiplyScalar(1.09-hit.zoom*.06).add(look);
    }
    const offsetTarget=combatShot?.10:0;
    const nextOffset=this.cameraSnap||!combatShot?offsetTarget:THREE.MathUtils.lerp(this.combatOffset,offsetTarget,damping(cameraDt,6));
    if(Math.abs(nextOffset-this.combatOffset)>1e-6){
      this.combatOffset=nextOffset;
      this.camera.setViewOffset(this.camera.aspect*1000,1000,0,-this.combatOffset*1000,this.camera.aspect*1000,1000);
    }
    if (entry) {
      look.y += entry.height * 0.25;
      base.y += entry.height * 0.18;
    }
    if(this.highlightShot&&battle){
      const oldX=look.x,oldY=look.y,oldZ=look.z;
      let trackingRange:number|null=null;
      if(this.highlightShot==="approach"){
        look.x+=THREE.MathUtils.clamp((battle.tops[0].vx+battle.tops[1].vx)*.025,-.25,.25);
        look.z+=THREE.MathUtils.clamp((battle.tops[0].vz+battle.tops[1].vz)*.025,-.25,.25);
        if(this.highlightImpactActive)look.lerp(this.highlightImpact,.6);
      } else if(battle.result?.winner!==null&&battle.result){
        const loser=1-battle.result.winner,p=poses![loser],winner=poses![battle.result.winner],ground=stadiumSurface(Math.hypot(p.x,p.z))+.065;
        const flight=exitFinish?exitPose(battle.result.finish as "over"|"extreme",finishElapsed,{x:p.x,y:ground,z:p.z}):{x:p.x,y:ground,z:p.z};
        look.set((winner.x+flight.x*2)/3,flight.y*.35+.2,(winner.z+flight.z*2)/3);
        if(exitFinish&&this.closeUp)trackingRange=closeUpRange(Math.hypot(winner.x-flight.x,winner.z-flight.z)+.6,this.camera);
      }
      base.x+=look.x-oldX;base.y+=look.y-oldY;base.z+=look.z-oldZ;
      if(trackingRange!==null)base.set(look.x+Math.sin(az+.4)*trackingRange,look.y+Math.max(3.2,trackingRange*.45),look.z+Math.cos(az+.4)*trackingRange);
    }
    this.models.forEach((g, i) => {
      const t = battle?.tops[i];
      this.traitRings[i].visible=false;
      this.friction[i]=frictionFrame(1,0,0,i);
      if (t) {
        const pose = poses![i], spin=t.bey.spin==="L"?1:-1,
          lean = spinLean(pose.tilt, pose.rotation, i,pose.rpm);
        if(pose.axisX!==undefined){lean.x+=(pose.axisZ??0)*.65;lean.z-=pose.axisX*.65;}
        const state=this.dashStates[i],dash=dashVisual(state?this.time-state.at:Infinity,this.reduced);
        const separation=Math.hypot(poses![0].x-poses![1].x,poses![0].z-poses![1].z);
        const latch=state&&(state.grip||state.releaseAt!==undefined)?railLatch(this.time-state.at,separation,state.releaseAt===undefined?0:this.time-state.releaseAt,this.reduced):0;
        const speed=Math.max(.01,Math.hypot(t.vx,t.vz));
        const opening =
          openingSeconds === null
            ? null
            : entryPose(
                openingSeconds,
                (t.bey.spin === "L" ? -1 : 1) * t.rpm * 65,
                this.reduced,
              );
        const currentLean = (g.userData.lean ??= { x: 0, z: 0 });
        lean.x+=t.vz/speed*dash.lean;lean.z-=t.vx/speed*dash.lean;
        const leanBlend = damping(dt, 12);
        currentLean.x += (lean.x - currentLean.x) * leanBlend;
        currentLean.z += (lean.z - currentLean.z) * leanBlend;
        const contact=g.userData.contact as BowlContact;
        const recoil={x:0,z:0};
        if(!this.reduced&&!battle!.result&&!opening)for(const h of this.contactHits){const r=contactRecoil(h.feedback,i,this.time-h.at);recoil.x+=r.x;recoil.z+=r.z;}
        const recoilScale=Math.min(1,.18/Math.max(.001,Math.hypot(recoil.x,recoil.z)));recoil.x*=recoilScale;recoil.z*=recoilScale;
        if(!battle!.result)g.userData.renderRpm=pose.rpm;
        const rotation=this.spinAngle(g,-pose.rotation-(opening?.rotation??0));
        const grip=state&&latch>0?{x:state.x,z:state.z,weight:latch}:undefined;
        const resting=battle!.result?.finish==='spin'&&(battle!.result.winner===null||battle!.result.winner!==i);
        // Three.js 正 Y 角從上方看為逆時針，顯示角與物理圈數反號。
        if(!resting)contact.place(pose.x,pose.z,currentLean.x+recoil.x,
          currentLean.z+recoil.z+(opening?.height??0)*.025*(i?-1:1),
          rotation,dt,grip);
        if(grip&&state){state.x=grip.x;state.z=grip.z;}
        const ground=g.position.y;g.position.y+=opening?.height??0;
        if (opening && opening.pulse > 0) {
          const pulse = this.landingRings[i];
          pulse.visible = true;
          this.placeFloorRing(pulse,contact.contact.x,contact.contact.z);
          pulse.scale.setScalar(1 + (1 - opening.pulse) * 0.9);
          (pulse.material as THREE.MeshBasicMaterial).opacity =
            opening.pulse * 0.45;
        }
        if (battle!.result) {
          const result = battle!.result, elapsed = finishElapsed;
          const loser = result.winner === null || result.winner !== i;
          if (loser && result.finish === "burst") {
            const upright = this.reduced ? 0 : 1-Math.min(1,elapsed/1.25);
            g.rotation.set(currentLean.x*upright,0,currentLean.z*upright);
            g.rotateY(rotation);
            (g.userData.parts as THREE.Group[]).forEach((part, j) => {
              const link = (g.userData.partLinks as number[])[j];
              const offset=burstPose(elapsed,link,g.userData.partFloors[link],this.reduced),accent=finishAccent(g.userData.effects,'burst',elapsed,this.reduced),x=offset.x;
              offset.x=x*Math.cos(accent.angle)+offset.z*Math.sin(accent.angle);offset.z=-x*Math.sin(accent.angle)+offset.z*Math.cos(accent.angle);offset.y+=accent.bounce;
              const ax = offset.x*Math.cos(rotation)+offset.z*Math.sin(rotation);
              const az = offset.z*Math.cos(rotation)-offset.x*Math.sin(rotation);
              const travel = this.reduced ? 1 : 1-Math.pow(1-Math.min(1,elapsed/1.25),3);
              const surface = stadiumSurface(Math.hypot(pose.x+ax,pose.z+az));
              const slope = (surface-ground)*travel;
              part.position.set(offset.x, offset.y+slope, offset.z);
              part.rotation.set(0, this.reduced ? 0 : spin*Math.min(elapsed,1.25)*(link+1)*3, offset.tilt);
            });
            settleBurstParts(g, this.finishBounds, this.finishLift, this.finishInverse);
          } else if (loser && result.finish === "spin") {
            if(!g.userData.stop){
              if(g.userData.renderRpm===undefined)contact.place(pose.x,pose.z,currentLean.x,currentLean.z,rotation,0);
              const from=g.quaternion.clone(),up=new THREE.Vector3(0,1,0).applyQuaternion(from),normal=new THREE.Vector3(),side=up.clone();stadiumNormal(pose.x,pose.z,normal);side.addScaledVector(normal,-side.dot(normal));
              if(side.lengthSq()<.001){side.set(-pose.x,0,-pose.z);if(side.lengthSq()<.001)side.set(Math.cos(i*1.7),0,Math.sin(i*1.7));side.projectOnPlane(normal);}
              side.normalize();const axis=new THREE.Vector3().crossVectors(up,side);if(axis.lengthSq()<.001)axis.copy(normal);axis.normalize();
              g.userData.stop={from,to:new THREE.Quaternion().setFromUnitVectors(up,side).multiply(from),axis,rpm:g.userData.renderRpm??pose.rpm};
            }
            const rest=g.userData.stop,motion=stopMotion(elapsed,rest.rpm,this.reduced);
            this.stopQuaternion.copy(rest.from).slerp(rest.to,motion.fall);this.stopRoll.setFromAxisAngle(rest.axis,motion.rock);this.stopQuaternion.premultiply(this.stopRoll);this.stopRoll.setFromAxisAngle(this.floorUp,this.spinAngle(g,spin*motion.spin,true));this.stopQuaternion.multiply(this.stopRoll);
            contact.rest(pose.x,pose.z,this.stopQuaternion);
          } else if (loser) {
            const flight = exitPose(result.finish as "over" | "extreme", elapsed, {x:pose.x,y:ground,z:pose.z}, this.reduced);
            g.position.set(flight.x, flight.y, flight.z);
            g.rotation.z = flight.tilt+finishAccent(g.userData.effects,result.finish,elapsed,this.reduced).angle*.18;
            g.rotateY(this.reduced ? 0 : this.spinAngle(g,spin*Math.min(elapsed,.95)*13,true));
            keepAboveFloor(g, .105, this.finishBounds);
          } else if (!this.reduced) {
            g.rotateY(this.spinAngle(g,spin*(result.finish==='spin'?Math.min(20,pose.rpm*65):20)*(1-Math.exp(-elapsed*1.4))/1.4,true));
          }
          if (result.winner !== null) {
            const pulse = this.landingRings[i], mat = pulse.material as THREE.MeshBasicMaterial;
            pulse.visible = true;
            mat.color.copy((this.traitRings[i].material as THREE.MeshBasicMaterial).color);if(loser)mat.color.lerp(this.finishTint,.35);
            mat.opacity = loser ? Math.max(0,.55-elapsed*.3) : .5;
            if(loser&&["over","extreme"].includes(result.finish)){pulse.position.set(g.position.x,.115,g.position.z);pulse.quaternion.copy(this.ringRotation);}
            else this.placeFloorRing(pulse,result.finish==='spin'?pose.x:g.position.x,result.finish==='spin'?pose.z:g.position.z);
            pulse.scale.setScalar(loser ? 1+Math.min(1,elapsed)*1.2 : 1.18);
          }
        }
        const fx=g.userData.effects as BeyEffects,aura=this.traitRings[i],hit=Math.max(0,1-(this.time-g.userData.effectHitAt)/.42),style=effectMode(fx,speed,Math.max(pose.tilt,Math.hypot(pose.axisX??0,pose.axisZ??0)));
        aura.userData.mode=style;
        if(!opening&&(!battle!.result||resting)){
          stadiumNormal(pose.x,pose.z,this.frictionNormal);this.frictionUp.set(0,1,0).applyQuaternion(g.quaternion);
          const tilt=Math.acos(THREE.MathUtils.clamp(this.frictionUp.dot(this.frictionNormal),-1,1));
          this.friction[i]=frictionFrame(pose.rpm,tilt,pose.rotation,i,resting?(this.reduced?2:finishElapsed):null,g.userData.stop?.rpm??0,fx.rubber?'rubber':fx.metal?'metal':'plastic');
        }
        const terminal=battle!.result?finishAccent(fx,battle!.result.finish,finishElapsed,this.reduced):null,drive=Math.max(dash.intensity,terminal?.glow??0),modelScale=(g.userData.contact as BowlContact).scale;
        const spinStrength=THREE.MathUtils.smoothstep(pose.rpm,.16,.90);
        const travelStrength=THREE.MathUtils.smoothstep(speed,.28,3.8);
        const rolling=!terminal&&!opening&&!this.reduced;
        aura.visible=!this.reduced&&!opening&&(terminal?terminal.glow>0:pose.rpm>.08);
        if(aura.visible){
          const positions=aura.geometry.getAttribute('position') as THREE.BufferAttribute;
          const centers=aura.userData.centers as Float32Array;effectVertices(fx,style,this.time,Math.max(hit,terminal?.glow??0),centers,drive);
          const width=.006+hit*.025+drive*.018+Math.max(0,pose.rpm-.2)*.05;
          for(let segment=0;segment<72;segment++)for(let v=0;v<6;v++){
            const end=RIBBON_POINT[v],side=RIBBON_SIDE[v],at=segment*6+end*3,x=centers[at],z=centers[at+2],r=Math.max(.01,Math.hypot(x,z));
            positions.setXYZ(segment*6+v,x+x/r*width*side,centers[at+1],z+z/r*width*side);
          }
          const blur=rolling?spinStrength*(.095+.065*travelStrength):0;
          const colors=aura.geometry.getAttribute('color');
          if(blur>.001)for(let segment=0;segment<36;segment++)for(let v=0;v<6;v++){
            const point=segment+RIBBON_POINT[v],edge=RIBBON_SIDE[v],radius=fx.radius+edge*blur,angle=point/36*Math.PI*2;
            const vertex=432+segment*6+v,glow=.45+.55*(.5+.5*Math.cos(angle*3))**2;
            positions.setXYZ(vertex,Math.cos(angle)*radius,.008,Math.sin(angle)*radius);
            colors.setXYZW(vertex,1,1,1,glow*spinStrength*(edge>0?.035:.86));
          }
          if(blur>.001)colors.needsUpdate=true;
          aura.geometry.setDrawRange(0,432+(blur>.001?216:0));positions.needsUpdate=true;
          if(battle!.result?.finish==='burst'&&(battle!.result.winner===null||battle!.result.winner!==i)){const blade=(g.userData.parts as THREE.Group[])[0];blade.getWorldPosition(aura.position);blade.getWorldQuaternion(aura.quaternion);}
          else{aura.position.copy(g.position);aura.quaternion.copy(g.quaternion);}
          aura.scale.setScalar(modelScale);aura.translateY(g.userData.effectHeight*modelScale);
          const glow=terminal?.glow??THREE.MathUtils.smoothstep(pose.rpm,.08,.28);
          (aura.material as THREE.MeshBasicMaterial).opacity=Math.min(.95,(style==='attack'?.08+speed*.035:style==='stamina'?.08+pose.rpm*.18:.035)+hit*.85+drive*.3+pose.rpm*.12+(rolling?spinStrength*.23:0))*glow;
        }
        const path = this.trailPositions[i];
        const times=this.trailTimes[i];
        const impact=state?.impact,impactAge=impact?this.time-impact.at:Infinity;
        if(impact&&impactAge>=.3&&!battle!.result){
          this.dashStates[i]=null;path.length=times.length=0;
        }
        if (dt > 0 && !impact && !opening && !battle!.result && (this.time-(times.at(-1)??-Infinity)>=1/90)) {
          path.push(g.position.x, g.position.y + 0.22, g.position.z);
          times.push(this.time);
        }
        const carried=!impact&&this.finishDashPlayer===i&&battle!.result?1-THREE.MathUtils.smoothstep(finishElapsed,0,.34):0;
        const ordinaryMotion=rolling&&t.dashUntil<=battle!.time&&dash.intensity<.025&&!impact;
        const trailTime=fx.trail+.15*Math.max(dash.intensity,carried)+(ordinaryMotion?.13*travelStrength*spinStrength:0);
        while(path.length>90 || (!impact&&times.length>1&&this.time-times[0]>trailTime)) {path.splice(0,3);times.shift();}
        const line = this.trails[i];
        line.visible = rolling&&t.dashUntil>battle!.time&&t.rpm>.3;
        if(line.visible){
          const positions=line.geometry.getAttribute('position') as THREE.BufferAttribute;
          (positions.array as Float32Array).set(path);
          positions.needsUpdate=true;
          line.geometry.setDrawRange(0,path.length/3);
          (line.material as THREE.LineBasicMaterial).opacity=.95;
        }
        this.motionStrength[i]=THREE.MathUtils.lerp(this.motionStrength[i],travelStrength*(.28+.72*spinStrength),damping(dt,18));
        const result=battle!.result,loser=result?.winner!=null&&result.winner!==i;
        if(loser&&result.finish==='burst'&&this.finishDashPlayer!==null&&!this.reduced){
          this.drawBurstWake(i,g,finishElapsed,landingApproach,landingFade);
          return;
        }
        const departing=loser&&(result.finish==='over'||result.finish==='extreme');
        const impactFade=1-THREE.MathUtils.smoothstep(impactAge,.024,.3);
        const age=state?(impact?.at??this.time)-state.at:0;
        const energy=impact?Math.max(.42,dashVisual(age).intensity)*impactFade:dash.intensity;
        if(!this.reduced&&!opening&&state&&!departing&&(!result||impact)&&energy>.025&&path.length>=6){
          this.drawDashWake(i,path,impact?.point??g.position,age,energy,latch,impactFade,fx.dash);
          return;
        }
        if(rolling){
          const ribbon=this.dashRibbons[i];
          ribbon.visible=false;ribbon.geometry.setDrawRange(0,0);
          this.drawMotionWake(i,path,g.position,this.motionStrength[i]);
          return;
        }
        const exitWake=departing&&this.finishDashPlayer!==null;
        const ribbonPath=departing?this.exitTrail.geometry.getAttribute('position').array:path;
        const ribbonPoints=departing?1+Math.ceil(Math.min(1,finishElapsed/Math.max(.01,drama.landingAt))*17):path.length/3;
        const exitWidth=result?.finish==='extreme'?(exitWake?.78:.45):(exitWake?.4:.24);
        const headHeight=THREE.MathUtils.lerp(g.position.y+g.userData.effectHeight*modelScale,.13,exitWake?landingApproach:0);
        for(let layer=0;layer<2;layer++){
        const ribbon=layer?this.motionRibbons[i]:this.dashRibbons[i],rp=ribbon.geometry.getAttribute("position") as THREE.BufferAttribute,rc=ribbon.geometry.getAttribute("color") as THREE.BufferAttribute,tint=ribbon.userData.tint as THREE.Color;
        const core=!!layer&&(dash.intensity>=.1||departing||carried>0);
        const intensity=departing?drama.trail*(exitWake?landingFade:1):carried>0?carried:dash.intensity;
        ribbon.visible=!this.reduced&&!opening&&(departing||carried>0||!battle!.result)&&intensity>.01&&ribbonPoints>=2;
        let vertex=0;
        if(ribbon.visible)for(let segment=0;segment<ribbonPoints-1;segment++){
          const last=departing&&segment===ribbonPoints-2;
          const dx=(last?g.position.x:ribbonPath[(segment+1)*3])-ribbonPath[segment*3];
          const dz=(last?g.position.z:ribbonPath[(segment+1)*3+2])-ribbonPath[segment*3+2];
          const len=Math.max(.001,Math.hypot(dx,dz));
          for(let v=0;v<6;v++){
            const point=segment+RIBBON_POINT[v],sign=RIBBON_SIDE[v],fade=(point/(ribbonPoints-1))**2;
            const taper=exitWake?1-.6*landingApproach*fade:1;
            const width=(.018+fade*(core?(exitWake?.16:.11):departing?exitWidth:layer?.22:.7)*fx.dash.width)*(layer?1:1+fx.dash.pulse*Math.sin(this.time*42-point*1.5))*intensity*taper;
            const tip=last&&point===ribbonPoints-1;
            const x=tip?g.position.x:ribbonPath[point*3],y=tip?headHeight:ribbonPath[point*3+1],z=tip?g.position.z:ribbonPath[point*3+2];
            rp.setXYZ(vertex,x-dz/len*width*sign,y,z+dx/len*width*sign);
            const white=core?.8:0;
            const mix=departing?(exitWake?.4+fade*.52:.45):carried>0?(1-carried)*.6:0;
            const red=THREE.MathUtils.lerp(tint.r,this.finishTint.r,mix);
            const green=THREE.MathUtils.lerp(tint.g,this.finishTint.g,mix);
            const blue=THREE.MathUtils.lerp(tint.b,this.finishTint.b,mix);
            rc.setXYZW(vertex,red+(1-red)*white,green+(1-green)*white,blue+(1-blue)*white,fade*intensity);vertex++;
          }
        }
        ribbon.geometry.setDrawRange(0,vertex);rp.needsUpdate=rc.needsUpdate=true;
        }
      } else {
        g.scale.setScalar(1);
        const a = this.time * (i ? -0.7 : 0.55) + i * Math.PI;
        const r = inspecting ? 0 : 2.3;
        g.position.set(
          Math.cos(a) * r,
          inspecting ? 0.04 : stadiumSurface(r)+.23,
          Math.sin(a) * r,
        );
        g.rotation.set(0,inspecting?0:this.time*16*(g.userData.spin==="L"?1:-1)+this.angle,0);
        (g.userData.parts as THREE.Group[]).forEach((p, j) => {
          const linked = (g.userData.partLinks as number[])[j];
          p.position.set(
            0,
            inspecting && this.exploded ? [0.29, 0, -0.23][linked] : 0,
            0,
          );
          p.rotation.z = 0;
        });
      }
    });
    let finishPoints:THREE.Vector3[]|null=null;
    const winner=battle?.result?.winner;
    if(winner!=null&&drama.landingAt>0&&this.closeUp&&this.replayView==='auto'){
      const kind=battle!.result!.finish,loser=this.models[1-winner];
      const first=this.finishFraming[0].copy(this.models[winner].position);
      first.y+=.3;finishPoints=[first];
      if(kind==='burst'){
        const parts=loser.userData.parts as THREE.Group[],links=loser.userData.partLinks as number[];
        for(let i=0;i<parts.length;i++){
          if(links.indexOf(links[i])===i)finishPoints.push(parts[i].getWorldPosition(this.finishFraming[finishPoints.length]));
        }
      } else {
        const target=this.finishFraming[1].copy(loser.position);
        target.y+=.28;finishPoints.push(target);
      }
      look.copy(finishPoints[1]);
      // The leading fragment stays prominent while the rest of the burst remains framed.
      for(let i=2;i<finishPoints.length;i++)look.lerp(finishPoints[i],.19);
      look.lerp(first,(kind==='burst'?.26:kind==='over'?.3:.27)-landingApproach*.12);
      const side=Math.sign(loser.position.x||1);
      const turn=(kind==='burst'?az+.4:kind==='over'?side*.95:-.65)+drama.orbit+landingApproach*(kind==='over'?side*.16:.10);
      const slope=drama.elevation+landingApproach*(kind==='burst'?.17:kind==='extreme'?-.09:0);
      const elevation=Math.atan(Math.max(this.camera.aspect<.8?.65:0,slope)),c=Math.cos(elevation);
      this.combatNormal.set(Math.sin(turn)*c,Math.sin(elevation),Math.cos(turn)*c);
      const range=combatDistance(finishPoints,look,this.combatNormal,this.camera.fov,this.camera.aspect)*1.08;
      base.copy(this.combatNormal).multiplyScalar(range).add(look);
    }
    if(battle&&this.replayView==='top'){look.set(0,.2,0);base.set(.001,viewRange(6.5,this.camera),.001);}
    else if(battle&&this.replayView==='side'){const radius=base.distanceTo(look);base.set(look.x+Math.sin(az+.4)*radius,2,look.z+Math.cos(az+.4)*radius);}
    const snapCamera=this.cameraSnap,cameraBlend=snapCamera?1:damping(cameraDt,finishPoints?14:this.highlightShot?12:8);
    this.cameraSnap=false;
    if(!snapCamera&&cameraDt>0&&battle?.result&&(this.finishRate<1||this.finishDashPlayer!==null)&&finishAge<.36){
      const blend=THREE.MathUtils.smoothstep(finishAge,0,.36);
      this.camera.position.lerpVectors(this.finishCameraPosition,base,blend);
      this.cameraFocus.lerpVectors(this.finishCameraFocus,look,blend);
    } else {
      this.camera.position.lerp(base,cameraBlend);
      this.cameraFocus.lerp(look,cameraBlend);
    }
    const framedPoints=combatPoints??(cameraDt>0?finishPoints:null);
    if(framedPoints){
      this.combatNormal.copy(this.camera.position).sub(this.cameraFocus).normalize();
      const required=combatDistance(framedPoints,this.cameraFocus,this.combatNormal,this.camera.fov,this.camera.aspect);
      if(this.camera.position.distanceTo(this.cameraFocus)<required)this.camera.position.copy(this.combatNormal).multiplyScalar(required).add(this.cameraFocus);
    } else if(battle&&cameraDt>0)this.fitHighlight(battle,poses!);
    this.camera.lookAt(this.cameraFocus);
    this.shakeAge+=dt;
    const kick=impactShake(this.shakeAge,this.shake,this.reduced);
    const terminalKick=landingAge<0?drama.shock*Math.sin(finishElapsed*65)*.009:0;
    const beat=this.finishBeat,landingActive=this.finishLanded?this.finishLandingWave:landingAge<.15;
    const landKick=beat&&landingActive&&landingAge>=0&&landingAge<.18
      ?Math.sin(landingAge*beat.frequency)*(1-landingAge/.18)**2:0;
    const mirror=battle?.result?.finish==='over'&&winner!=null?Math.sign(this.models[1-winner].position.x||1):1;
    this.camera.rotateY(THREE.MathUtils.clamp(kick.x+terminalKick+landKick*(beat?.yaw??0)*mirror,-.014,.014));
    this.camera.rotateX(THREE.MathUtils.clamp(kick.y+terminalKick*.6+landKick*(beat?.pitch??0),-.014,.014));
    for(let i=0;i<this.friction.length;i++)if(this.friction[i].phase!=='off'){
      const {x,z}=this.models[i].position;this.friction[i].pan=this.soundPan(x,z);
    }
    if (!battle) {this.trails.forEach((l) => (l.visible = false));this.dashRibbons.forEach(r=>r.visible=false);this.motionRibbons.forEach(r=>r.visible=false);}
    this.particles = this.particles.filter((p) => p.life > dt);
    const pos = this.particleGeometry.getAttribute(
        "position",
      ) as THREE.BufferAttribute,
      col = this.particleGeometry.getAttribute(
        "color",
      ) as THREE.BufferAttribute;
    const streak = this.sparkStreaks.geometry.getAttribute("position") as THREE.BufferAttribute;
    const streakColors=this.sparkStreaks.geometry.getAttribute("color") as THREE.BufferAttribute;
    const finishSparkBlend=.68*THREE.MathUtils.smoothstep(finishElapsed,0,.16);
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      p.life -= dt;
      if (!this.reduced) p.v.y -= dt * 8;
      if(p.curl&&dt>0){const angle=p.curl*dt,c=Math.cos(angle),s=Math.sin(angle),x=p.v.x;p.v.x=x*c+p.v.z*s;p.v.z=-x*s+p.v.z*c;}
      p.p.addScaledVector(p.v, dt);
      pos.setXYZ(i, p.p.x, p.p.y, p.p.z);
      const fade = p.life / p.totalLife;
      const mix=p.dashImpactAt===this.finishImpactAt?finishSparkBlend:0;
      const r=THREE.MathUtils.lerp(p.color.r,this.finishTint.r,mix)*fade;
      const g=THREE.MathUtils.lerp(p.color.g,this.finishTint.g,mix)*fade;
      const b=THREE.MathUtils.lerp(p.color.b,this.finishTint.b,mix)*fade;
      col.setXYZ(i,r,g,b);
      streakColors.setXYZ(i*2,r,g,b);streakColors.setXYZ(i*2+1,r*.5,g*.5,b*.5);
      streak.setXYZ(i * 2, p.p.x, p.p.y, p.p.z);
      streak.setXYZ(i * 2 + 1, p.p.x - p.v.x * .085 * fade, p.p.y - p.v.y * .085 * fade, p.p.z - p.v.z * .085 * fade);
    }
    this.strikeView.copy(this.camera.quaternion).invert();
    this.impactFlashes.forEach(flare => {
      const data=flare.userData,mat=flare.material;
      const stroke=data.beam!=null;
      // A replay seek can span the whole approach in one draw. Only the
      // selected contact starts at its peak when the freeze frame is reached.
      data.life=stroke&&data.hold?data.totalLife*.72:Math.max(0,data.life-dt);
      data.hold=false;
      if(!data.life)data.beam=null;
      const fade=data.life/(data.totalLife||1);
      mat.map=stroke&&fade?this.strokes[data.beam]:this.particlePoints.material.map;
      flare.renderOrder=stroke&&fade?2:0;
      if(stroke&&fade){
        const t=1-fade;
        const axis=this.strikeDirection.set(data.nx,0,data.nz).applyQuaternion(this.strikeView);
        const angle=Math.atan2(axis.y,axis.x);
        const spread=data.dash?(data.beam?-1.08:.04):(data.beam?-.68:.48);
        mat.rotation=angle+spread+(data.beam?-1:1)*.16*t;
        const stretch=1-(1-t)**3;
        const counterScale=data.dash && data.beam===1 ? .62 : 1;
        const length=data.size*data.stretch*(.42+.62*stretch)*counterScale;
        flare.scale.set(length,length*(.12+.11*fade),1);
        mat.opacity=this.reduced?0:.98*(1-THREE.MathUtils.smoothstep(t,.4,1));
      }else{
        mat.opacity=this.reduced?0:fade*.7;
        const size=data.size*(1+(1-fade)*.5)||0;
        flare.scale.set(size*data.stretch,size/data.stretch,1);
      }
    });
    if(battle?.result&&battle.result.winner!==null&&drama.landingAt>0&&!this.finishLanded&&finishElapsed>=drama.landingAt){
      this.finishLanded=true;
      // Do not replay a landing flash when seeking past its short impact window.
      if(finishElapsed<drama.landingAt+.15){
        const index=1-battle.result.winner,g=this.models[index],kind=battle.result.finish,fx=g.userData.effects as BeyEffects;
        const curl=collisionAccent(fx,battle.tops[0].bey.spin!==battle.tops[1].bey.spin).curl;
        const targets=kind==='burst'?(g.userData.parts as THREE.Group[]).filter((_,i)=>g.userData.partLinks.indexOf(g.userData.partLinks[i])===i):[g];
        const count=innerWidth<700?kind==='burst'?3:kind==='extreme'?16:10:kind==='burst'?6:kind==='extreme'?32:20;
        for(const target of targets){
          target.getWorldPosition(this.finishLift);
          const x=this.finishLift.x,z=this.finishLift.z,y=kind==='burst'?stadiumSurface(Math.hypot(x,z))+.05:.13;
          if(kind==='burst'||kind==='over'||kind==='extreme'){
            const origin=chainedLanding?this.finishImpact:g.position;
            if(chainedLanding){
              const link=kind==='burst'?g.userData.partLinks[g.userData.parts.indexOf(target)]:0;
              this.finishLandingPoints[link].set(x,y,z);
            }
            this.contactVfx.emit({
              time:this.finishTime+drama.landingAt,x,z,height:y,
              strength:kind==='extreme'?14:kind==='over'?10:7,
              nx:kind==='burst'?x-origin.x:kind==='over'?Math.sign(x||1):0,
              nz:kind==='burst'?z-origin.z:kind==='extreme'?1:0,
              glance:0,color:fx.color,otherColor:FINISH_COLORS[kind],finish:kind,landing:true,
            });
            if(chainedLanding)continue;
          }
          for(let j=0;j<count&&this.particles.length<360;j++){
            const angle=j*2.39996,speed=kind==='extreme'?3.2:1.8,life=.26+(j%4)*.035;
            const color=j%3?new THREE.Color(fx.color).lerp(this.finishTint,.5):new THREE.Color('#fff5d2'),slot=this.particles.length;
            const vx=Math.cos(angle)*speed;
            const vy=.65+(j%4)*.4;
            const vz=Math.sin(angle)*speed+(kind==='extreme'?2.4:0);
            pos.setXYZ(slot,x,y,z);col.setXYZ(slot,color.r,color.g,color.b);
            streak.setXYZ(slot*2,x,y,z);streak.setXYZ(slot*2+1,x,y,z);
            for(let end=0;end<2;end++)streakColors.setXYZ(slot*2+end,color.r,color.g,color.b);
            this.particles.push({p:new THREE.Vector3(x,y,z),v:new THREE.Vector3(vx,vy,vz),life,totalLife:life,owner:index,curl,color});
          }
        }
        this.finishLandingWave=true;
        if(kind==='burst')this.placeFloorRing(this.hitRing,g.position.x,g.position.z);
        else{this.hitRing.position.set(g.position.x,.115,g.position.z);this.hitRing.quaternion.copy(this.ringRotation);}
        const flare=this.impactFlashes.find(f=>f.userData.life<=0);
        if(flare){flare.position.copy(this.hitRing.position);flare.position.y+=.18;flare.userData.life=flare.userData.totalLife=.14;flare.userData.size=kind==='extreme'?2.1:1.25;flare.userData.stretch=1;flare.scale.setScalar(flare.userData.size);const mat=flare.material as THREE.SpriteMaterial;mat.rotation=0;mat.color.copy(this.finishTint);mat.opacity=.7;}
      }
    }
    const result=battle?.result,kind=result?.finish;
    const sparks=!this.reduced&&landingFade>.01&&result?.winner!=null&&(kind==='burst'||kind==='over'||kind==='extreme');
    const particleCount=sparks?this.drawFinishSparks(this.models[1-result.winner!],kind,finishElapsed,drama.landingAt,landingApproach,landingFade):this.particles.length;
    this.particleGeometry.setDrawRange(0, particleCount);
    pos.needsUpdate = true;
    col.needsUpdate = true;
    streak.needsUpdate = true;streakColors.needsUpdate=true;
    this.sparkStreaks.geometry.setDrawRange(0, this.reduced ? 0 : particleCount * 2);
    if (battle?.result) {
      const age = finishElapsed;
      this.exitTrail.geometry.setDrawRange(0,Math.min(18,1+Math.floor(age/(battle.result.finish==="over"?.95:.55)*17)));
      this.exitTrail.visible = !this.reduced && ["over", "extreme"].includes(battle.result.finish) && age<1.2 && battle.result.winner!==null;
      (this.exitTrail.material as THREE.LineBasicMaterial).opacity = .7*Math.max(0,1-age/1.2)*(chainedLanding?landingFade:1);
    }
    this.eventFlash = Math.max(0, this.eventFlash - dt);
    this.contactVfx.update(this.time,this.reduced||!battle||!!entry,this.finishTime+finishElapsed);
    this.renderer.render(this.scene, this.camera);
    this.needsRender=false;
  }
}
