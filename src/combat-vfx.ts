import * as THREE from 'three';
import { stadiumSurface } from './stadium-surface.ts';

export function impactWave(age:number,strength:number,reduced=false){
 const power=Math.max(0,Math.min(14,Number.isFinite(strength)?strength:0))/14;
 const u=Math.max(0,Math.min(1,age/.48));
 return {radius:.48+(1-Math.pow(1-u,2))*(1.1+power*1.65),
  opacity:reduced||age<0||power<1/14?0:Math.min(1,age/.018)*Math.pow(1-u,2)*(.25+power*.4)};
}
interface Contact {time:number;x:number;z:number;strength:number;nx:number;nz:number;glance:number;color:string;otherColor:string}

// One fixed batch keeps simultaneous contacts bounded, including replay seeks.
export class ContactVfx {
 private contacts:Contact[]=[];
 private positions=new Float32Array(4*2*64*6*3);
 private colors=new Float32Array(4*2*64*6*4);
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
  if(![contact.time,contact.x,contact.z,contact.strength,contact.nx,contact.nz,contact.glance].every(Number.isFinite))return;
  if(contact.strength<1)return;
  if(this.contacts.length===4)this.contacts.shift();
  this.contacts.push(contact);
 }
 clear(){this.contacts.length=0;this.mesh.visible=false;this.mesh.geometry.setDrawRange(0,0);}
 update(time:number,reduced=false){
  let vertex=0;
  this.contacts=this.contacts.filter(c=>time-c.time<.48&&time>=c.time);
  if(!reduced)for(const c of this.contacts){
   const age=time-c.time,wave=impactWave(age,c.strength),angle=Math.atan2(c.nz,c.nx);
   for(let band=0;band<2;band++){
    this.tint.set(band?c.otherColor:c.color);
    const radius=wave.radius*(band?.74:1),width=(.025+c.strength*.004)*(1-age/.48);
    const sweep=Math.PI*(c.glance>.5?.85:1.85),offset=angle+band*Math.PI;
    for(let s=0;s<64;s++){
     const a=offset-sweep/2+s/64*sweep,b=a+sweep/64;
     for(let v=0;v<6;v++){
      const theta=v===2||v>=4?b:a,r=radius+(v===1||v===2||v===4?width:-width);
      const x=c.x+Math.cos(theta)*r,z=c.z+Math.sin(theta)*r;
      this.positions[vertex*3]=x;this.positions[vertex*3+1]=stadiumSurface(Math.hypot(x,z))+.035+band*.003;this.positions[vertex*3+2]=z;
      this.colors[vertex*4]=this.tint.r;this.colors[vertex*4+1]=this.tint.g;this.colors[vertex*4+2]=this.tint.b;this.colors[vertex*4+3]=wave.opacity*(band?.6:1);vertex++;
     }
    }
   }
  }
  this.mesh.geometry.setDrawRange(0,vertex);this.mesh.visible=vertex>0;
  this.mesh.geometry.getAttribute('position').needsUpdate=true;
  this.mesh.geometry.getAttribute('color').needsUpdate=true;
 }
}
