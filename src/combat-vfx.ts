import * as THREE from 'three';
import { stadiumSurface } from './stadium-surface.ts';

export function impactWave(age:number,strength:number,reduced=false){
 const power=Math.max(0,Math.min(14,Number.isFinite(strength)?strength:0))/14;
 const u=Math.max(0,Math.min(1,age/.48));
 return {radius:.55+(1-Math.pow(1-u,2))*(1.5+power*3.8),
  opacity:reduced||age<0||power<1/14?0:Math.min(1,age/.018)*Math.pow(1-u,2)*(.38+power*.62)};
}
interface Contact {time:number;x:number;z:number;height:number;strength:number;nx:number;nz:number;glance:number;color:string;otherColor:string;dash?:boolean;finish?:'burst'|'over'|'extreme';landing?:boolean}
type ActiveContact=Contact & {finishCue?:Contact};
const WAVE_LIFE=.48, CREST_LIFE=.30, DASH_CREST_DELAY=.019;
const {clamp,lerp,smoothstep}=THREE.MathUtils;
const crestFade=(phase:number)=>phase>0&&phase<1?Math.min(1,phase*22)*(1-phase)**1.45:0;
// Each band has 64 segments. Reserve two independently timed rims for a
// dash so even a late finish can launch without pulling the first rim back.
const RIM_SEGMENTS=16;

const PRESSURE = {
 dash: { bands: 2, radius: .49, growth: 1.1, travel: 2.2, sweep: 1.38, rise: .24 },
 burst: { bands: 3, radius: .43, growth: .78, travel: 1.25, sweep: .59, rise: .48 },
 over: { bands: 2, radius: .68, growth: 1.39, travel: 1.75, sweep: 1.02, rise: .32 },
 extreme: { bands: 3, radius: .54, growth: 1.14, travel: 2.7, sweep: 1.53, rise: .3 },
} as const;

// One fixed batch keeps simultaneous contacts bounded, including replay seeks.
export class ContactVfx {
 private contacts:ActiveContact[]=[];
 private positions=new Float32Array(4*(2*64*6+16*6+4*24*6)*3);
 private colors=new Float32Array(4*(2*64*6+16*6+4*24*6)*4);
 private tint=new THREE.Color();
 private finishColor=new THREE.Color();
 mesh:THREE.Mesh;
 get active(){return this.contacts.length;}
 constructor(){
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.BufferAttribute(this.positions,3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('color',new THREE.BufferAttribute(this.colors,4).setUsage(THREE.DynamicDrawUsage));
  geometry.setDrawRange(0,0);
  this.mesh=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({vertexColors:true,transparent:true,depthWrite:false,side:THREE.DoubleSide,toneMapped:false}));
  this.mesh.frustumCulled=false;this.mesh.visible=false;
 }
 emit(contact:Contact,dashAt?:number){
  if(![contact.time,contact.x,contact.z,contact.height,contact.strength,contact.nx,contact.nz,contact.glance].every(Number.isFinite))return;
  if(contact.strength<1)return;
  if(dashAt!==undefined&&contact.finish&&!contact.landing&&contact.time>=dashAt){
   for(let i=this.contacts.length-1;i>=0;i--){
    const hit=this.contacts[i];
    if(hit.dash&&hit.time===dashAt&&hit.x===contact.x&&hit.z===contact.z){hit.finishCue=contact;return;}
   }
  }
  if(this.contacts.length===4)this.contacts.shift();
  this.contacts.push({...contact,strength:Math.min(14,contact.strength)});
 }
 clear(){this.contacts.length=0;this.mesh.visible=false;this.mesh.geometry.setDrawRange(0,0);}
 // Two triangular faces share the spine of each flying chip. Reuse the
 // original 16 streak slots, including when three separate parts land.
 private shards(c:ActiveContact,angle:number,age:number,mix:number,vertex:number){
  const kind=(c.finishCue??c).finish;
  const power=c.strength/14;
  const size=c.landing?(kind==='burst'?.52:.85):1;
  const turn=c.landing&&kind==='over'?Math.PI:0;
  const fan=kind==='extreme'?.24:kind==='over'?.37:1;
  const sweep=Math.PI*lerp(c.dash?.58:1,fan,mix);
  const coreRise=lerp(1,kind==='extreme'?1.42:kind==='over'?.65:1,mix);
  for(let i=0;i<16;i++){
   // Interleave both sides so the first frame already reads as a fan.
   const lane=((i*7)%16-7.5)/8;
   const delay=(i%4)*.008;
   const phase=clamp((age-delay)/(.28-delay),0,1);
   const opacity=smoothstep(phase,0,.07)*(1-smoothstep(phase,.29,1));
   const drift=(i%2?1:-1)*phase*(1-phase)*.65;
   const a=angle+turn+lane*sweep+drift;
   const dx=Math.cos(a),dz=Math.sin(a);
   const speed=.74+.26*Math.cos(i*4.1);
   const travel=1-(1-phase)**2;
   const reach=size*(.23+travel*(2.8+power*2.05)*speed);
   const height=size*(.34+power*.96)*coreRise*4*phase*(1-phase)*(.55+.45*speed);
   const length=reach*(i%4===0?.88:.53)*(1-phase*.75);
   const width=size*(.06+power*.12)*opacity*(i%3===0?1.3:.78);
   const bank=(i%2?1:-1)*(.55+.35*Math.sin(i+phase*5));
   this.tint.set(i%2?c.otherColor:c.color).lerp(this.finishColor,mix*.74);
   for(let v=0;v<6;v++){
    const tip=v===2||v===5,tail=v===0||v===3,shadow=v>=3;
    const r=reach-(tail?length:tip?0:length*.58);
    const lateral=tail?bank*width:tip?0:width*(shadow?-.72:1);
    const x=c.x+dx*r-dz*lateral,z=c.z+dz*r+dx*lateral;
    const floor=c.landing&&kind!=='burst'?c.height:stadiumSurface(Math.hypot(x,z));
    const y=c.height+height*(tail?.55:1)+lateral*bank;
    this.positions[vertex*3]=x;this.positions[vertex*3+1]=Math.max(floor+.05,y);this.positions[vertex*3+2]=z;
    const white=tip?.96:tail?.03:.17;
    this.colors[vertex*4]=shadow?.004:lerp(this.tint.r,1,white);
    this.colors[vertex*4+1]=shadow?.012:lerp(this.tint.g,1,white);
    this.colors[vertex*4+2]=shadow?.05:lerp(this.tint.b,1,white);
    this.colors[vertex*4+3]=opacity*(shadow?(tip?.46:.87):tail?.42:1);
    vertex++;
   }
  }
  return vertex;
 }
 private pressure(c:ActiveContact,angle:number,age:number,finishAge:number,mix:number,vertex:number) {
  const kind=(c.finishCue??c).finish??'dash',profile=PRESSURE[kind],dash=PRESSURE.dash;
  const burst=kind==='burst',over=kind==='over',column=c.landing&&kind==='extreme';
  const scale=c.landing&&burst?.55:1;
  const sweep=Math.PI*(column?2:lerp(dash.sweep,profile.sweep,mix));
  const bank=lerp(.16,over?.58:.16,mix),rise=lerp(dash.rise,profile.rise,mix),lift=lerp(1,over?.66:1,mix);
  for(let band=0;band<profile.bands;band++){
   const delay=band*.02;
   const dashPhase=(age-delay-DASH_CREST_DELAY)/CREST_LIFE,finishPhase=(finishAge-delay)/CREST_LIFE;
   const fade=lerp(band<dash.bands?crestFade(dashPhase):0,crestFade(finishPhase),mix);
   if(fade<=0)continue;
   // Start the finishing crest at the distance the dash wave already reached.
   const reached=c.finishCue?clamp((age-finishAge-delay-DASH_CREST_DELAY)/CREST_LIFE,0,1):0;
   const dashTravel=1-(1-clamp(dashPhase,0,1))**2;
   const finishTravel=1-((1-reached)*(1-clamp(finishPhase,0,1)))**2;
   const travel=lerp(dashTravel,finishTravel,mix);
   const turn=angle+(burst?band*Math.PI*2/3*mix:over&&c.landing?Math.PI:0);
   const forwardX=Math.cos(turn),forwardZ=Math.sin(turn);
   const push=column?0:(.23+travel*lerp(dash.travel,profile.travel,mix))*scale;
   const radius=(lerp(dash.radius,profile.radius,mix)+travel*lerp(dash.growth,profile.growth,mix))*scale*(band===0?1:.78);
   const width=(.06+.23*fade)*scale;
   const height=c.height+(column?.04+travel*(1.08+band*.28):rise*travel)*scale;
   this.tint.set(band===0?c.color:c.otherColor).lerp(this.finishColor,mix*(band===0?.94:.68));
   for(let side=0;side<2;side++)for(let segment=0;segment<12;segment++)for(let v=0;v<6;v++){
    const point=segment+(v===2||v>=4?1:0),outer=v===1||v===2||v===4;
    const ridge=side===0?outer:!outer,u=point/12;
    const glint=1-smoothstep(Math.abs(Math.abs(u-.5)-travel*.55),0,.19);
    const taper=(column?1:.28+.72*Math.sin(u*Math.PI))*(1+glint*.48);
    const theta=Math.PI/2+(u-.5)*sweep;
    const teeth=burst?1+.12*Math.cos(theta*9)*mix:1;
    const r=radius*teeth+width*(ridge?.3:side===0?-1:1)*taper;
    const across=Math.cos(theta)*r;
    const up=Math.sin(theta)*r;
    const distance=column?up:push-up*bank;
    const x=c.x+forwardX*distance-forwardZ*across,z=c.z+forwardZ*distance+forwardX*across;
    const floor=c.landing&&!burst?c.height:stadiumSurface(Math.hypot(x,z));
    const y=Math.max(floor+.055,height+(column?0:up*lift));
    const white=ridge?.94:side===0?.19:.04;
    this.positions[vertex*3]=x;this.positions[vertex*3+1]=y;this.positions[vertex*3+2]=z;
    this.colors[vertex*4]=this.tint.r+(1-this.tint.r)*white;
    this.colors[vertex*4+1]=this.tint.g+(1-this.tint.g)*white;
    this.colors[vertex*4+2]=this.tint.b+(1-this.tint.b)*white;
    this.colors[vertex*4+3]=Math.min(1,fade*(ridge?.98:side===0?.5:.2)*taper);
    vertex++;
   }
  }
  return vertex;
 }
 update(time:number,reduced=false,landingTime=time){
  if(!this.contacts.length&&!this.mesh.visible)return;
  let vertex=0;
  this.contacts=this.contacts.filter(c=>{
   const now=c.landing?landingTime:time;
   return now-(c.finishCue?.time??c.time)<WAVE_LIFE&&now>=c.time;
  });
  if(!reduced)for(const c of this.contacts){
   const age=(c.landing?landingTime:time)-c.time+(c.landing?0:c.finish?.026:c.dash?.014:0);
   const finish=c.finishCue??c,kind=finish.finish,finishAge=c.finishCue?Math.max(0,time-finish.time):age;
   const mix=c.finishCue?smoothstep(finishAge,0,.14):kind?1:0;
   const wave=impactWave(age,c.strength),hitAngle=Math.atan2(c.nz,c.nx),power=c.strength/14;
   const turn=Math.atan2(finish.nz,finish.nx)-hitAngle;
   const angle=hitAngle+Math.atan2(Math.sin(turn),Math.cos(turn))*mix;
   const along=lerp(1,kind==='extreme'?1.25:kind==='over'?1.08:1,mix);
   const across=lerp(1,kind==='extreme'?.34:kind==='over'?.52:1,mix);
   const cos=Math.cos(angle),sin=Math.sin(angle);
   this.finishColor.set(finish.otherColor);
   const rims=c.dash?2:kind?1:0;
   const segments=64-rims*RIM_SEGMENTS;
   for(let band=0;band<2;band++){
    this.tint.set(band?c.otherColor:c.color).lerp(this.finishColor,mix*(band?.64:.46));
    const size=c.landing&&kind==='burst'?.48:1;
    const radius=wave.radius*(band?.74:1)*size,width=(.045+power*.26)*Math.max(0,1-age/WAVE_LIFE)*size;
    const spread=c.glance>.5?.85:1.85;
    const sweep=Math.PI*lerp(spread,kind==='extreme'?.72:kind==='over'?1.1:spread,mix),offset=band*Math.PI;
    for(let s=0;s<segments;s++){
     const a=offset-sweep/2+s/segments*sweep,b=a+sweep/segments;
     for(let v=0;v<6;v++){
      const theta=v===2||v>=4?b:a,outer=v===1||v===2||v===4;
      const teeth=kind==='burst'?1+.16*Math.cos(theta*9)*mix:1;
      const r=radius*teeth+(outer?width:-width);
      const forward=Math.cos(theta)*r*along,side=Math.sin(theta)*r*across;
      const x=c.x+cos*forward-sin*side,z=c.z+sin*forward+cos*side;
      const floor=c.landing&&kind!=='burst'?c.height:stadiumSurface(Math.hypot(x,z));
      this.positions[vertex*3]=x;this.positions[vertex*3+1]=floor+.035+band*.003;this.positions[vertex*3+2]=z;
      const white=outer?.7:0;
      this.colors[vertex*4]=this.tint.r+(1-this.tint.r)*white;this.colors[vertex*4+1]=this.tint.g+(1-this.tint.g)*white;this.colors[vertex*4+2]=this.tint.b+(1-this.tint.b)*white;this.colors[vertex*4+3]=wave.opacity*(band?.85:1)*(outer?.08:1);vertex++;
     }
    }
    // The two strips crossfade while their radii advance independently.
    for(let rim=0;rim<rims;rim++){
     const decisive=!c.dash||rim===1;
     const delay=.031+band*.022;
     const progress=clamp(((decisive?finishAge:age)-delay)/.36,0,1);
     const release=decisive?mix:0;
     const light=crestFade(progress)*(decisive?smoothstep(mix,0,.63):1-mix);
     if(!light){
      const next=vertex+RIM_SEGMENTS*6;
      this.positions.fill(0,vertex*3,next*3);
      this.colors.fill(0,vertex*4,next*4);
      vertex=next;
      continue;
     }
     const reach=(.48+(1-(1-progress)**2)*(3.4+power*1.4))*size;
     const fan=Math.PI*lerp(.75,kind==='burst'?1:kind==='over'?.82:.54,release);
     const axis=offset+lerp(0,kind==='over'?.24:0,release);
     for(let s=0;s<RIM_SEGMENTS;s++)for(let v=0;v<6;v++){
      const point=s+(v===2||v>=4?1:0),outer=v===1||v===2||v===4;
      const u=point*2/RIM_SEGMENTS-1,theta=axis+u*fan*.5;
      const edge=1-u*u;
      const spike=point%2===0?0:point%4===1?1:.44;
      const split=kind==='extreme'?release*(1-smoothstep(Math.abs(Math.abs(u)-.25),0,.25)):0;
      const flare=(spike*(.32+(kind==='burst'?release*.6:0))+split)*edge;
      const r=reach*(1+.08*flare)+(outer?.08+flare*.4:-.32-.32*flare)*size;
      const forward=Math.cos(theta)*r*along,side=Math.sin(theta)*r*across;
      const x=c.x+cos*forward-sin*side,z=c.z+sin*forward+cos*side;
      const floor=c.landing&&kind!=='burst'?c.height:stadiumSurface(Math.hypot(x,z));
      const rise=(.14+flare*(kind==='over'?1+.8*u*release:1))*size;
      this.positions[vertex*3]=x;this.positions[vertex*3+1]=floor+.058+(outer?rise*light:0);this.positions[vertex*3+2]=z;
      const white=outer?.91:0;
      this.colors[vertex*4]=lerp(this.tint.r,1,white);this.colors[vertex*4+1]=lerp(this.tint.g,1,white);this.colors[vertex*4+2]=lerp(this.tint.b,1,white);
      this.colors[vertex*4+3]=Math.min(1,light*(outer?1.32:.42)*edge*(.65+.35*power));
      vertex++;
     }
    }
   }
   if(c.strength>=6&&age<.28)vertex=this.shards(c,angle,age,mix,vertex);
   if(c.dash||kind)vertex=this.pressure(c,angle,age,finishAge,mix,vertex);
   const slashLife=c.dash?.21:.26;
   if(!c.landing&&(!kind||c.dash)&&c.strength>=3.5&&age<slashLife){
    const arcs=!c.dash&&c.strength>=6&&c.glance<=.5?4:1;
    for(let slash=0;slash<arcs;slash++){
     const echo=slash>=2,sign=slash%2?-1:1;
     const delay=(echo?.044:0)+(sign<0?.028:0);
     const phase=Math.max(0,age-delay)/(slashLife-delay);
     const fade=Math.min(1,phase*18)*(1-phase)**1.45*(echo?.56:1)*(1-.64*mix);
     const radius=(.92+power*2.16)*(.68+phase*.62)*(c.dash?1.15:echo?.82:sign<0?.9:1);
     this.tint.set(sign<0?c.otherColor:c.color);
     const direction=c.dash?angle+.28*(1-mix):hitAngle+sign*(echo?.99:.63)+c.glance*Math.PI/2,dx=Math.cos(direction),dz=Math.sin(direction);
     const sweep=.61+.39*smoothstep(phase,0,.22);
     const head=lerp(-.67,1.55,smoothstep(phase,0,.44));
     for(let sideIndex=0;sideIndex<2;sideIndex++)for(let segment=0;segment<12;segment++)for(let v=0;v<6;v++){
      const point=segment+(v===2||v>=4?1:0),outer=v===1||v===2||v===4;
      const ridge=sideIndex===0?outer:!outer;
      const u=point/6-1,blade=sign*(-1+(u+1)*sweep),arch=1-blade*blade,taper=(1-u*u)**.65;
      const glint=(1-smoothstep(Math.abs(u-head),0,.44))*power;
      const width=(.034+power*.092)*taper*(1-phase*.56)*(echo?.48:1)*(1+.66*glint);
      const edge=width*(ridge?.45:sideIndex===0?-1:1),travel=blade*radius;
      const side=sign*(arch*radius*.49+edge+(echo?.35+.4*phase:0));
      const x=c.x+dx*travel-dz*side,z=c.z+dz*travel+dx*side;
      const height=c.height+radius*(.12+arch*.29+sign*blade*.24)-edge*.3;
      this.positions[vertex*3]=x;this.positions[vertex*3+1]=Math.max(stadiumSurface(Math.hypot(x,z))+.055,height);this.positions[vertex*3+2]=z;
      const white=ridge?(echo?.64:.97):.008+.09*glint,ink=ridge?1:sideIndex===0?1:.08;
      this.colors[vertex*4]=(this.tint.r+(1-this.tint.r)*white)*ink;
      this.colors[vertex*4+1]=(this.tint.g+(1-this.tint.g)*white)*ink;
      this.colors[vertex*4+2]=(this.tint.b+(1-this.tint.b)*white)*ink;
      this.colors[vertex*4+3]=Math.min(1,fade*(ridge?1:.83)*(.19+.81*taper+.85*glint));vertex++;
     }
    }
   }
  }
  this.mesh.geometry.setDrawRange(0,vertex);this.mesh.visible=vertex>0;
  this.mesh.geometry.getAttribute('position').needsUpdate=true;
  this.mesh.geometry.getAttribute('color').needsUpdate=true;
 }
}
