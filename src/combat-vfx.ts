import * as THREE from 'three';
import { stadiumSurface } from './stadium-surface.ts';

export function impactWave(age:number,strength:number,reduced=false){
 const power=Math.max(0,Math.min(14,Number.isFinite(strength)?strength:0))/14;
 const u=Math.max(0,Math.min(1,age/.48));
 return {radius:.55+(1-Math.pow(1-u,2))*(1.5+power*3.8),
  opacity:reduced||age<0||power<1/14?0:Math.min(1,age/.018)*Math.pow(1-u,2)*(.38+power*.62)};
}
interface Contact {time:number;x:number;z:number;height:number;strength:number;nx:number;nz:number;glance:number;color:string;otherColor:string;dash?:boolean;finish?:'burst'|'over'|'extreme';landing?:boolean}

const PRESSURE = {
 dash: { bands: 2, radius: .49, growth: 1.1, travel: 2.2, sweep: 1.38, rise: .24 },
 burst: { bands: 3, radius: .43, growth: .78, travel: 1.25, sweep: .59, rise: .48 },
 over: { bands: 2, radius: .68, growth: 1.39, travel: 1.75, sweep: 1.02, rise: .32 },
 extreme: { bands: 3, radius: .54, growth: 1.14, travel: 2.7, sweep: 1.53, rise: .3 },
} as const;

// One fixed batch keeps simultaneous contacts bounded, including replay seeks.
export class ContactVfx {
 private contacts:Contact[]=[];
 private positions=new Float32Array(4*(2*64*6+16*6+4*24*6)*3);
 private colors=new Float32Array(4*(2*64*6+16*6+4*24*6)*4);
 private tint=new THREE.Color();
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
 emit(contact:Contact){
  if(![contact.time,contact.x,contact.z,contact.height,contact.strength,contact.nx,contact.nz,contact.glance].every(Number.isFinite))return;
  if(contact.strength<1)return;
  let time=contact.time;
  if(contact.finish&&!contact.landing){
   const prior=this.contacts.findIndex(hit=>hit.dash&&time-hit.time>=0&&time-hit.time<=.1
    &&Math.hypot(hit.x-contact.x,hit.z-contact.z)<.12);
   if(prior!==-1)time=this.contacts.splice(prior,1)[0].time;
  }
  if(this.contacts.length===4)this.contacts.shift();
  this.contacts.push({...contact,time,strength:Math.min(14,contact.strength)});
 }
 clear(){this.contacts.length=0;this.mesh.visible=false;this.mesh.geometry.setDrawRange(0,0);}
 private pressure(c:Contact,angle:number,age:number,vertex:number) {
  const kind=c.finish??'dash',profile=PRESSURE[kind];
  const burst=kind==='burst',over=kind==='over',column=c.landing&&kind==='extreme';
  const scale=c.landing&&burst?.55:1;
  for(let band=0;band<profile.bands;band++){
   const progress=(age-band*.018)/.3;
   if(progress<=0||progress>=1)continue;
   const travel=1-(1-progress)**2,fade=Math.min(1,progress*20)*(1-progress)**1.55;
   const turn=angle+(burst?band*Math.PI*2/3:over&&c.landing?Math.PI:0);
   const forwardX=Math.cos(turn),forwardZ=Math.sin(turn);
   const push=column?0:(.23+travel*profile.travel)*scale;
   const radius=(profile.radius+travel*profile.growth)*scale*(band===0?1:.78);
   const width=(.064+.2*fade)*scale;
   const sweep=Math.PI*(column?2:profile.sweep);
   const height=c.height+(column?.04+travel*(1.08+band*.28):profile.rise*travel)*scale;
   this.tint.set(band===0?c.otherColor:c.color);
   for(let segment=0;segment<24;segment++)for(let v=0;v<6;v++){
    const point=segment+(v===2||v>=4?1:0),outer=v===1||v===2||v===4;
    const theta=Math.PI/2+(point/24-.5)*sweep;
    const r=radius+(outer?width:-width);
    const across=Math.cos(theta)*r;
    const up=Math.sin(theta)*r;
    const distance=column?up:push-up*(over?.58:.16);
    const x=c.x+forwardX*distance-forwardZ*across,z=c.z+forwardZ*distance+forwardX*across;
    const floor=c.landing&&!burst?c.height:stadiumSurface(Math.hypot(x,z));
    const y=Math.max(floor+.055,height+(column?0:up*(over?.66:1)));
    const white=outer?.14:.88;
    this.positions[vertex*3]=x;this.positions[vertex*3+1]=y;this.positions[vertex*3+2]=z;
    this.colors[vertex*4]=this.tint.r+(1-this.tint.r)*white;
    this.colors[vertex*4+1]=this.tint.g+(1-this.tint.g)*white;
    this.colors[vertex*4+2]=this.tint.b+(1-this.tint.b)*white;
    this.colors[vertex*4+3]=fade*(outer?.12:.94)*(column?1:.6+.4*Math.sin(point/24*Math.PI));
    vertex++;
   }
  }
  return vertex;
 }
 update(time:number,reduced=false,landingTime=time){
  if(!this.contacts.length&&!this.mesh.visible)return;
  let vertex=0;
  this.contacts=this.contacts.filter(c=>{const now=c.landing?landingTime:time;return now-c.time<.48&&now>=c.time;});
  if(!reduced)for(const c of this.contacts){
   const age=Math.min(.48,(c.landing?landingTime:time)-c.time+(c.landing?0:c.finish?.026:c.dash?.014:0));
   const wave=impactWave(age,c.strength),angle=Math.atan2(c.nz,c.nx),power=c.strength/14;
   const along=c.finish==='extreme'?1.25:c.finish==='over'?1.08:1;
   const across=c.finish==='extreme'?.34:c.finish==='over'?.52:1;
   const cos=Math.cos(angle),sin=Math.sin(angle);
   for(let band=0;band<2;band++){
    this.tint.set(band?c.otherColor:c.color);
    const size=c.landing&&c.finish==='burst'?.48:1;
    const radius=wave.radius*(band?.74:1)*size,width=(.045+power*.26)*(1-age/.48)*size;
    const sweep=Math.PI*(c.finish==='extreme'?.72:c.finish==='over'?1.1:c.glance>.5?.85:1.85),offset=band*Math.PI;
    for(let s=0;s<64;s++){
     const a=offset-sweep/2+s/64*sweep,b=a+sweep/64;
     for(let v=0;v<6;v++){
      const theta=v===2||v>=4?b:a,outer=v===1||v===2||v===4;
      const teeth=c.finish==='burst'?1+.16*Math.cos(theta*9):1;
      const r=radius*teeth+(outer?width:-width);
      const forward=Math.cos(theta)*r*along,side=Math.sin(theta)*r*across;
      const x=c.x+cos*forward-sin*side,z=c.z+sin*forward+cos*side;
      const floor=c.landing&&c.finish!=='burst'?c.height:stadiumSurface(Math.hypot(x,z));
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
     this.tint.set(ray%2?c.otherColor:c.color);
     const a=angle+ray*Math.PI/8+.12*Math.sin(ray*2.4),dx=Math.cos(a),dz=Math.sin(a);
     const directionScale=Math.hypot(along*Math.cos(a-angle),across*Math.sin(a-angle));
     const reach=wave.radius*(ray%4===0?2.42:1.42+.43*Math.sin(ray*7.13))*directionScale;
     for(let v=0;v<6;v++){
      const tip=v===2||v>=4,side=v===1||v===3||v===4?1:-1;
      const r=reach*(tip?1:.15+phase*.54),width=tip?.004:(.035+power*.075)*fade;
      const x=c.x+dx*r-dz*width*side,z=c.z+dz*r+dx*width*side,white=tip?.12:ray%3===0?.84:.4;
      this.positions[vertex*3]=x;this.positions[vertex*3+1]=stadiumSurface(Math.hypot(x,z))+.045+rise*(tip?.75:.15);this.positions[vertex*3+2]=z;
      this.colors[vertex*4]=this.tint.r+(1-this.tint.r)*white;this.colors[vertex*4+1]=this.tint.g+(1-this.tint.g)*white;this.colors[vertex*4+2]=this.tint.b+(1-this.tint.b)*white;this.colors[vertex*4+3]=fade*(tip?.8:1);vertex++;
     }
    }
   }
   if(c.dash||c.finish)vertex=this.pressure(c,angle,age,vertex);
   else if(c.strength>=3.5&&age<.26){
    const arcs=c.strength>=6&&c.glance<=.5?4:1;
    for(let slash=0;slash<arcs;slash++){
     const echo=slash>=2,sign=slash%2?-1:1;
     const delay=(echo?.044:0)+(sign<0?.028:0);
     const phase=Math.max(0,age-delay)/(.26-delay);
     const fade=Math.min(1,phase*18)*(1-phase)**1.45*(echo?.56:1);
     const radius=(.92+power*2.16)*(.68+phase*.62)*(echo?.82:sign<0?.9:1);
     this.tint.set(sign<0?c.otherColor:c.color);
     const direction=angle+sign*(echo?.99:.63)+c.glance*Math.PI/2,dx=Math.cos(direction),dz=Math.sin(direction);
     for(let sideIndex=0;sideIndex<2;sideIndex++)for(let segment=0;segment<12;segment++)for(let v=0;v<6;v++){
      const point=segment+(v===2||v>=4?1:0),outer=v===1||v===2||v===4;
      const ridge=sideIndex===0?outer:!outer;
      const u=point/6-1,arch=1-u*u,taper=arch**.65;
      const width=(.077+power*.29)*taper*(1-phase*.56)*(echo?.43:1);
      const edge=width*(ridge?.45:sideIndex===0?-1:1),travel=u*radius;
      const side=sign*(arch*radius*.34+edge+(echo?.26+.4*phase:0));
      const x=c.x+dx*travel-dz*side,z=c.z+dz*travel+dx*side;
      const height=c.height+radius*(.12+arch*.29+sign*u*.24)-edge*.3;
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
