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
    const taper=column?1:.28+.72*Math.sin(u*Math.PI);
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
    this.colors[vertex*4+3]=fade*(ridge?.98:side===0?.35:.12)*taper;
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
   if(age<WAVE_LIFE)for(let band=0;band<2;band++){
    this.tint.set(band?c.otherColor:c.color).lerp(this.finishColor,mix*(band?.64:.46));
    const size=c.landing&&kind==='burst'?.48:1;
    const radius=wave.radius*(band?.74:1)*size,width=(.045+power*.26)*(1-age/WAVE_LIFE)*size;
    const spread=c.glance>.5?.85:1.85;
    const sweep=Math.PI*lerp(spread,kind==='extreme'?.72:kind==='over'?1.1:spread,mix),offset=band*Math.PI;
    for(let s=0;s<64;s++){
     const a=offset-sweep/2+s/64*sweep,b=a+sweep/64;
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
   }
   if(c.strength>=6&&age<.28&&!c.landing){
    for(let ray=0;ray<16;ray++){
     const phase=Math.max(0,age-ray%4*.009)/.28;
     const fade=Math.min(1,phase*19)*(1-phase)**1.4;
     const rise=Math.sin(phase*Math.PI)*(.4+power*.9);
     this.tint.set(ray%2?c.otherColor:c.color).lerp(this.finishColor,mix*.61);
     const a=angle+ray*Math.PI/8+.12*Math.sin(ray*2.4),dx=Math.cos(a),dz=Math.sin(a);
     const directionScale=Math.hypot(along*Math.cos(a-angle),across*Math.sin(a-angle));
     const reach=wave.radius*(ray%4===0?2.42:1.42+.43*Math.sin(ray*7.13))*directionScale*(c.dash?.76+.24*Math.cos(a-angle):1);
     for(let v=0;v<6;v++){
      const tip=v===2||v>=4,side=v===1||v===3||v===4?1:-1;
      const r=reach*(tip?1:.15+phase*.54),width=tip?.004:(.035+power*.075)*fade;
      const x=c.x+dx*r-dz*width*side,z=c.z+dz*r+dx*width*side,white=tip?.12:ray%3===0?.84:.4;
      this.positions[vertex*3]=x;this.positions[vertex*3+1]=stadiumSurface(Math.hypot(x,z))+.045+rise*(tip?.75:.15);this.positions[vertex*3+2]=z;
      this.colors[vertex*4]=this.tint.r+(1-this.tint.r)*white;this.colors[vertex*4+1]=this.tint.g+(1-this.tint.g)*white;this.colors[vertex*4+2]=this.tint.b+(1-this.tint.b)*white;this.colors[vertex*4+3]=fade*(tip?.8:1);vertex++;
     }
    }
   }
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
     const direction=hitAngle+(c.dash?.28:sign*(echo?.99:.63)+c.glance*Math.PI/2),dx=Math.cos(direction),dz=Math.sin(direction);
     const sweep=.61+.39*smoothstep(phase,0,.22);
     for(let sideIndex=0;sideIndex<2;sideIndex++)for(let segment=0;segment<12;segment++)for(let v=0;v<6;v++){
      const point=segment+(v===2||v>=4?1:0),outer=v===1||v===2||v===4;
      const ridge=sideIndex===0?outer:!outer;
      const u=point/6-1,blade=sign*(-1+(u+1)*sweep),arch=1-blade*blade,taper=(1-u*u)**.65;
      const width=(.077+power*.29)*taper*(1-phase*.56)*(echo?.43:1);
      const edge=width*(ridge?.45:sideIndex===0?-1:1),travel=blade*radius;
      const side=sign*(arch*radius*.34+edge+(echo?.26+.4*phase:0));
      const x=c.x+dx*travel-dz*side,z=c.z+dz*travel+dx*side;
      const height=c.height+radius*(.12+arch*.29+sign*blade*.24)-edge*.3;
      this.positions[vertex*3]=x;this.positions[vertex*3+1]=Math.max(stadiumSurface(Math.hypot(x,z))+.055,height);this.positions[vertex*3+2]=z;
      const white=ridge?(echo?.64:.97):.025,ink=ridge?1:sideIndex===0?.8:.56;
      this.colors[vertex*4]=(this.tint.r+(1-this.tint.r)*white)*ink;
      this.colors[vertex*4+1]=(this.tint.g+(1-this.tint.g)*white)*ink;
      this.colors[vertex*4+2]=(this.tint.b+(1-this.tint.b)*white)*ink;
      this.colors[vertex*4+3]=fade*(ridge?1:.83)*(.19+.81*taper);vertex++;
     }
    }
   }
  }
  this.mesh.geometry.setDrawRange(0,vertex);this.mesh.visible=vertex>0;
  this.mesh.geometry.getAttribute('position').needsUpdate=true;
  this.mesh.geometry.getAttribute('color').needsUpdate=true;
 }
}
