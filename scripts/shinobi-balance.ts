import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdirSync,writeFileSync} from "node:fs";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {BEYS,getBey,type Bey} from "../src/catalog.ts";
import {ENGINE_VERSION,createBattle,shout,stepBattle} from "../src/physics.ts";
import {BalanceObservation} from "./balance-observation.ts";
import {assertConfirmedAdjustment,assertModelTrial,runModelTrial,MODEL_PROFILES} from "./model-balance-suite.ts";
import {BOUNDARY_PROFILES,boundaryDecision,boundaryInputs,pairedInterval,reserveSeed,trialSeed} from "./mummy-boundary.ts";
import tuning from "../src/model-balance.json" with {type:"json"};

const id="ux-05-shinobi-shadow";
const repeats=8;
const modelSeeds=[0x0670b106,0xe834a671] as const;
// Fresh seeds, separate from the 3 original diagnostic batches and the STA sweep.
const validationSeeds=[0x29af18cb,0x616b4f20,0xcd6ae13b] as const;
const opponents=92;

export function runShinobiBatch(firstSeed:number,used:Set<number>,pool:readonly Bey[]=BEYS,n=repeats){
  const target=getBey(id);
  const make=()=>({canonical:new BalanceObservation(),matched:new BalanceObservation(),
    matchedLosses:{spin:0,burst:0,over:0,extreme:0}});
  const before=make(),after=make();
  for(const opponent of pool){
    if(opponent.id===id)continue;
    const j=BEYS.findIndex(b=>b.id===opponent.id);
    assert.ok(j>=0,"未知對手");
    for(let r=0;r<n;r++)for(let p=0;p<BOUNDARY_PROFILES.length;p++){
      const seed=trialSeed(firstSeed,j,r,p);
      reserveSeed(seed,used);
      const {inputs,shoutTicks}=boundaryInputs(p,r,seed);
      for(const side of [0,1] as const){
        const [a,b]=side?[opponent,target]:[target,opponent];
        const launches=side?[inputs[1],inputs[0]]:inputs;
        for(const [version,group] of [[7,before],[ENGINE_VERSION,after]] as const){
          const s=createBattle(a,b,launches,seed,version);
          while(!s.result&&s.time<41){
            for(const player of [0,1] as const)if(s.tick===shoutTicks[player^side])shout(s,player);
            stepBattle(s);
          }
          assert.ok(s.result&&s.time>=15&&s.time<=40,`v${version}/${opponent.id}/${seed} 超出 15–40 秒`);
          (p<4?group.canonical:group.matched).record(s,p);
          if(p>=4&&s.result.winner===1-side)group.matchedLosses[s.result.finish]++;
        }
      }
    }
  }
  function rates(observation:BalanceObservation){
    const t=observation.report().beys[id];
    return {...t,raw:pairedInterval(t.vsTypes,false),equal:pairedInterval(t.vsTypes,true)};
  }
  function summary(group:typeof before){
    return {canonical:rates(group.canonical),matched:rates(group.matched),matchedLosses:group.matchedLosses};
  }
  return {firstSeed,before:summary(before),after:summary(after)};
}

type Batch=ReturnType<typeof runShinobiBatch>;
type Rates=Pick<Batch["after"]["matched"],"played"|"wins"|"minSeconds"|"maxSeconds">&{
  vsTypes:Record<string,{played:number;wins:number}>
};
export function assertShinobiRates(t:Rates){
  assert.ok(t.played>0&&t.minSeconds!==null&&t.minSeconds>=15&&t.minSeconds<=t.maxSeconds&&t.maxSeconds<=40);
  const types=Object.values(t.vsTypes);
  assert.equal(types.reduce((n,g)=>n+g.played,0),t.played);
  assert.equal(types.reduce((n,g)=>n+g.wins,0),t.wins);
  const raw=100*t.wins/t.played,equal=pairedInterval(t.vsTypes,true).rate;
  assert.ok(raw>=40&&raw<=60&&equal>=40&&equal<=60,`忍者闇影勝率 ${raw}%／四類等權 ${equal}% 超出 40–60%`);
}
export function assertShinobiBatch(batch:Batch){
  for(const result of [batch.before,batch.after]){
    for(const [trial,count] of [[result.canonical,4],[result.matched,12]] as const){
      assert.equal(trial.played,opponents*repeats*count*2,"忍者闇影樣本數不符");
      assert.equal(Object.keys(trial.profiles).length,count);
      assert.ok(trial.sides.every(side=>side.played===trial.played/2));
    }
    assert.equal(Object.values(result.matchedLosses).reduce((n,v)=>n+v,0),result.matched.losses);
  }
  assertShinobiRates(batch.after.matched);
  assertShinobiRates(batch.after.canonical);
}

export function runShinobiBalance(){
  const git=(...args:string[])=>execFileSync("git",args,{encoding:"utf8"}).trim();
  const output=new URL("../artifacts/shinobi-balance.json",import.meta.url);
  mkdirSync(new URL("./",output),{recursive:true});
  const report={
    sourceCommit:git("rev-parse","HEAD"),sourceDirty:!!git("status","--porcelain"),
    id,baselineVersion:7,engineVersion:ENGINE_VERSION,staDelta:tuning[id],status:"running",error:null as string|null,
    method:"每批對其餘 92 款，每情境 8 種子，兩側互換。v7 與新版配對，平手計入分母。四組型號試驗與三批發射條件分別驗收。",
    modelProfiles:MODEL_PROFILES,profiles:BOUNDARY_PROFILES,repeats,battles:0,
    models:[] as {before:ReturnType<typeof runModelTrial>,after:ReturnType<typeof runModelTrial>}[],
    batches:[] as Batch[],baselineDecision:"pending",decision:"pending"
  };
  const save=()=>writeFileSync(output,JSON.stringify(report,null,2)+"\n");
  try{
    assert.equal(BEYS.length,opponents+1);
    const used=new Set<number>();
    const index=BEYS.indexOf(getBey(id));
    for(let j=0;j<BEYS.length;j++)if(j!==index)for(let r=0;r<repeats;r++){
      for(const seed of [0xe65d1f34,0x72919412,0x3b76000b]){
        for(let p=0;p<16;p++)reserveSeed(trialSeed(seed,j,r,p),used);
      }
      for(const seed of modelSeeds)for(let p=0;p<4;p++)reserveSeed(trialSeed(seed+index*104729,j,r,p),used);
    }
    for(const seed of modelSeeds){
      const before=runModelTrial(id,seed,repeats,7),after=runModelTrial(id,seed,repeats);
      report.models.push({before,after});
      report.battles+=before.played+after.played;
      assert.deepEqual(after.opponentStats,before.opponentStats);
      assertModelTrial(after);
    }
    const [a,b]=report.models;
    assertConfirmedAdjustment(a.before,b.before,a.after,tuning[id]);
    for(const seed of validationSeeds){
      const batch=runShinobiBatch(seed,used);
      report.batches.push(batch);
      report.battles+=batch.before.canonical.played+batch.before.matched.played+
        batch.after.canonical.played+batch.after.matched.played;
      assertShinobiBatch(batch);
      console.log(`[shinobi] ${seed} 等條件 ${batch.before.matched.winRate}% → ${batch.after.matched.winRate}%／等權 ${batch.after.matched.equal.rate.toFixed(3)}%`);
      save();
    }
    report.baselineDecision=boundaryDecision(report.batches.map(b=>b.before.matched));
    report.decision=boundaryDecision(report.batches.map(b=>b.after.matched));
    assert.equal(report.baselineDecision,"weak");
    assert.equal(report.decision,"not-confirmed");
    assert.equal(report.battles,164864);
    report.status="passed";
    return report;
  }catch(error){
    report.status="failed";
    report.error=error instanceof Error?error.message:String(error);
    throw error;
  }finally{save();}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))runShinobiBalance();
