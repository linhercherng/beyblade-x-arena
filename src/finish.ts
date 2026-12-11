import type { Finish, Result } from "./physics.ts";
import{frictionSamples,type FrictionMaterial}from'./friction.ts';
import{stopMotion}from'./motion.ts';
export type Cue = Finish | "draw" | "victory" | "defeat";
export const FINISH_COLORS = { spin: "#b6f55b", burst: "#ffbc56", over: "#68dbff", extreme: "#ff634c", draw: "#b9c9d7" };
export const FINISH_RECOVERY = .22;
const LANDING_TIME = {burst:1.17,over:.95,extreme:.55} as const;
export const LANDING_RAMP=.045, LANDING_HOLD=.085, LANDING_RELEASE=.10;
const LANDING_BEATS = {
  burst: {at:LANDING_TIME.burst,rate:.59,yaw:.006,pitch:.006,frequency:86},
  over: {at:LANDING_TIME.over,rate:.64,yaw:.012,pitch:.004,frequency:56},
  extreme: {at:LANDING_TIME.extreme,rate:.48,yaw:.004,pitch:.013,frequency:44},
} as const;
export type LandingBeat = (typeof LANDING_BEATS)[keyof typeof LANDING_BEATS];
export function finishLandingBeat(kind:Finish|'draw',reduced=false):LandingBeat|null {
  return reduced||kind==='spin'||kind==='draw'?null:LANDING_BEATS[kind];
}
export function landingRampStart(beat:LandingBeat,initialRate:number) {
  return beat.at-.06+(1-initialRate)*FINISH_RECOVERY/2;
}
export function finishDrama(kind:Finish|'draw',age:number,reduced=false){
  if(reduced||kind==='spin'||kind==='draw')return{rate:1,orbit:0,elevation:.75,shock:0,trail:0,landingAt:-1};
  const t=Math.max(0,Number.isFinite(age)?age:0),landingAt=LANDING_TIME[kind];
  const landing=t<landingAt?0:Math.max(0,1-(t-landingAt)/.22);
  return{rate:kind==='burst'?.42:kind==='over'?.6:.35,
    orbit:(kind==='burst'?.38:kind==='over'?-.18:-.25)*(1-Math.exp(-t*4)),
    elevation:kind==='burst'?.7:kind==='over'?.58:.42,
    shock:Math.max(Math.max(0,1-t/.24)*(kind==='over'?.45:1),landing),
    trail:kind==='burst'?0:Math.max(0,1-t/1.25),landingAt};
}
export function finishPlayback(age: number, initialRate=1, beat:LandingBeat|null=null) {
  const t=Math.max(0,age),ramp=Math.min(t,FINISH_RECOVERY);
  const elapsed=t-(1-initialRate)*(ramp-ramp*ramp/(2*FINISH_RECOVERY));
  if(!beat)return elapsed;
  const local=Math.max(0,t-landingRampStart(beat,initialRate));
  const inRamp=Math.min(LANDING_RAMP,local),hold=Math.min(LANDING_HOLD,Math.max(0,local-LANDING_RAMP));
  const outRamp=Math.min(LANDING_RELEASE,Math.max(0,local-LANDING_RAMP-LANDING_HOLD));
  return elapsed-(1-beat.rate)*(inRamp*inRamp/(2*LANDING_RAMP)+hold+outRamp-outRamp*outRamp/(2*LANDING_RELEASE));
}
export function exitPose(kind: "over" | "extreme", age: number, origin: {x:number;y:number;z:number}, reduced=false) {
  const u = reduced ? 1 : Math.max(0, Math.min(1, age / (kind === "over" ? .95 : .55)));
  const x = kind === "over" ? (origin.x < 0 ? -5.65 : 5.65) : Math.max(-.65, Math.min(.65, origin.x));
  const z = kind === "extreme" ? 5.65 : Math.max(-.5, Math.min(.5, origin.z));
  const tilt = kind === "over" ? 1.15 : .45;
  if (!u) return { ...origin, tilt: 0 };
  if (u === 1) return { x, y: .13, z, tilt };
  const travel = 1 - Math.pow(1 - u, 3);
  return { x: origin.x + (x-origin.x)*travel, z: origin.z + (z-origin.z)*travel,
    y: origin.y + (.13-origin.y)*u + Math.sin(Math.PI*u)*(kind === "over" ? .8 : .24), tilt: tilt*u };
}
export function burstPose(age: number, link: number, floor: number, reduced=false) {
  const u = reduced ? 1 : Math.max(0, Math.min(1, age / 1.25));
  const travel = 1 - Math.pow(1-u, 3), angle = .45 + link * 2.39996;
  const radius = [.82, .65, .48][link] ?? .48;
  return { x: Math.cos(angle)*radius*travel, z: Math.sin(angle)*radius*travel,
    y: Math.sin(Math.PI*u)*(.65-link*.14) - Math.max(0, floor-.025)*travel,
    tilt: Math.sin(Math.PI*u)*.35*(link%2 ? -1 : 1) };
}
export function scorePreview(result: Result, scores: readonly number[]) {
  const next = [...scores];
  if (result.winner !== null) next[result.winner] += result.points;
  return next;
}
export function cueSamples(kind: Cue, rate: number,material?:FrictionMaterial) {
  const duration = kind === "burst" ? 1.5 : kind === "victory" ? 1.45 : kind === "over" ? 1.3 : kind === "extreme" ? 1.25 : material&&kind==='spin'?1.65:.95;
  const samples = new Float32Array(Math.ceil(duration*rate));
  const notes = kind === "victory" ? [523.25,659.25,783.99,1046.5]
    : kind === "defeat" ? [392,349.23,261.63] : [329.63,311.13];
  let seed = 81731, low = 0;
  for (let i=0; i<samples.length; i++) {
    const t=i/rate;
    seed = (Math.imul(seed,1664525)+1013904223)>>>0;
    const noise=seed/2147483648-1; low += .18*(noise-low);
    let value=0;
    if (kind === "burst") {
      for (let j=0;j<3;j++) { const s=t-j*.075; if(s>=0)
        value += (noise-low)*.5*Math.exp(-s/.035)+Math.sin(2*Math.PI*(1361+j*731)*s)*.23*Math.exp(-s/.14); }
      for(let j=0;j<3;j++){
        const s=t-(LANDING_TIME.burst+j*.04);
        if(s>=0)value+=(Math.sin(2*Math.PI*(1040+j*530)*s)*.34*Math.exp(-s/.037)
          +(noise-low)*.23*Math.exp(-s/.011))*Math.min(1,s/.002);
      }
      const s=t-LANDING_TIME.burst;
      if(s>=0)value+=Math.sin(2*Math.PI*145*s)*.36*Math.exp(-s/.058);
    } else if (kind === "over") {
      if(t<LANDING_TIME.over) value=(noise-low)*.4*Math.sin(Math.PI*t/LANDING_TIME.over)+Math.sin(2*Math.PI*(430*t-130*t*t))*.16*Math.sin(Math.PI*t/LANDING_TIME.over);
      const s=t-LANDING_TIME.over;
      if(s>=0) value+=(Math.sin(2*Math.PI*116*s)*.68*Math.exp(-s/.088)
        +Math.sin(2*Math.PI*560*s)*.24*Math.exp(-s/.034)+(noise-low)*.32*Math.exp(-s/.017))*Math.min(1,s/.002);
    } else if (kind === "extreme") {
      if(t<LANDING_TIME.extreme) value=((noise-low)*.45*(t/LANDING_TIME.extreme)+Math.sin(2*Math.PI*(120*t+1100*t*t))*.24)*Math.min(1,(LANDING_TIME.extreme-t)/.014);
      const s=t-LANDING_TIME.extreme;
      if(s>=0) value+=(Math.sin(2*Math.PI*(74*s+42*.032*(1-Math.exp(-s/.032))))*.78*Math.exp(-s/.155)
        +Math.sin(2*Math.PI*278*s)*.32*Math.exp(-s/.068)+(noise-low)*.55*Math.exp(-s/.032))*Math.min(1,s/.002);
    } else if (kind === "spin") {
      value=Math.sin(2*Math.PI*(130*t-48*t*t))*.35*Math.exp(-t/.2);
      const s=t-.5; if(s>=0) value+=Math.sin(2*Math.PI*79*s)*.25*Math.exp(-s/.07);
    } else {
      notes.forEach((freq,j)=>{const s=t-j*.16; if(s>=0)
        value += (Math.sin(2*Math.PI*freq*s)+.22*Math.sin(2*Math.PI*freq*2*s))*.3*Math.min(1,s/.006)*Math.exp(-s/.22);});
      if(kind === "victory" && t>.58) for(const freq of [523.25,659.25,783.99]) {
        const s=t-.58; value+=Math.sin(2*Math.PI*freq*s)*.1*Math.min(1,s/.02)*Math.exp(-s/.35);
      }
    }
    samples[i]=value*Math.min(1,t/.002)*Math.min(1,(duration-t)/.04);
  }
  const peak=samples.reduce((m,v)=>Math.max(m,Math.abs(v)),0);
  for(let i=0;i<samples.length;i++) samples[i]*=.82/peak;
  if(material&&['burst','over','extreme','spin'].includes(kind)){
    const texture=frictionSamples(rate,material),tap=(t:number,at:number,decay:number)=>t<at?0:Math.min(1,(t-at)/.004)*Math.exp(-(t-at)/decay);
    for(let i=0;i<samples.length;i++){
      const t=i/rate,contact=kind==='burst'?tap(t,LANDING_TIME.burst,.07)+tap(t,LANDING_TIME.burst+.04,.07)+tap(t,LANDING_TIME.burst+.08,.07):kind==='over'?tap(t,LANDING_TIME.over,.16):kind==='extreme'?tap(t,LANDING_TIME.extreme,.18):Math.abs(stopMotion(t,.08).rock)*20+tap(t,1.5,.04);
      samples[i]=samples[i]*.85+texture[i%texture.length]*.18*Math.min(1,contact)*Math.min(1,(duration-t)/.04);
    }
  }
  return samples;
}
