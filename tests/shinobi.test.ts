import {test} from "node:test";
import assert from "node:assert/strict";
import {BEYS,getBey} from "../src/catalog.ts";
import {createBattle,stepBattle,shout,ENGINE_VERSION,type Launch} from "../src/physics.ts";
import {validateMatch} from "../src/storage.ts";
import {replayAt} from "../src/replay-navigation.ts";
import originalMatch from "./fixtures/v7-shinobi-match.json" with {type:"json"};
import v7 from "./fixtures/v7-shinobi.json" with {type:"json"};

const id="ux-05-shinobi-shadow";
test("v0.67.0 的忍者闇影應援戰績匯入及跳轉沿用 v7，首場不因校準改判",()=>{
  const restored=validateMatch(structuredClone(originalMatch));
  for(const round of restored.rounds){
    const replay=replayAt(round,Infinity);
    assert.deepEqual(replay.result,round.result);
    assert.deepEqual(replay.shouts,round.shouts);
    assert.deepEqual(replay.tops.map(t=>t.rpm),round.reports.map(t=>t.rpm));
  }
  const first=restored.rounds[0];
  assert.equal(replayAt(first,12).tops[0].bey.stats.sta,72);
  assert.notEqual(replayAt({...first,engineVersion:8},Infinity).result!.winner,first.result.winner);
});
test("v7 忍者闇影維持舊耐力，連同對手、一般呼喊與三次應援比對中途狀態及結果",()=>{
  assert.equal(v7.length,4);
  for(const e of v7){
    const [a,b]=e.beys.map(key=>getBey(key));
    const changed=(bey:typeof a)=>({...bey,stats:{...bey.stats,sta:1}});
    const s=createBattle(changed(a),changed(b),e.inputs as Launch[],e.seed,7);
    s.supportVersion=e.supportVersion as 1|undefined;
    assert.equal(s.tops.find(t=>t.bey.id===id)!.bey.stats.sta,72);
    const states=[];
    while(!s.result && s.time<40){
      for(const p of [0,1] as const)if(e.shouts[p].includes(s.tick))assert.ok(shout(s,p));
      stepBattle(s);
      if(e.states.some(v=>v.tick===s.tick))states.push({
        tick:s.tick,tops:s.tops.map(({x,z,rpm,vx,vz,burst})=>({x,z,rpm,vx,vz,burst}))
      });
    }
    assert.deepEqual(states,e.states);
    assert.deepEqual(s.result,e.result);
    assert.deepEqual(s.shouts,e.shouts);
  }
});
test("新版本只有忍者闇影耐力上調，其餘 92 款數值與 v7 相同",()=>{
  assert.equal(ENGINE_VERSION,8);
  const inputs=v7[0].inputs as Launch[];
  for(const b of BEYS){
    const old=createBattle(b,BEYS[0],inputs,9,7).tops[0].bey.stats;
    const current=createBattle(b,BEYS[0],inputs,9);
    assert.equal(current.version,8);
    assert.deepEqual(current.tops[0].bey.stats,b.stats);
    if(b.id===id){
      assert.equal(old.sta,72);
      assert.ok(b.stats.sta>72 && b.stats.sta<=100);
      assert.deepEqual({...b.stats,sta:old.sta},old);
    }else assert.deepEqual(b.stats,old);
  }
});

test("忍者闇影配對對照固定同一批對手，三批驗收禁止重複種子與遺漏",async()=>{
  const {runShinobiBatch,assertShinobiBatch}=await import("../scripts/shinobi-balance.ts");
  const pool=["attack","defense","stamina","balance"].map(type=>BEYS.find(b=>b.type===type&&b.id!==id)!);
  const used=new Set<number>();
  const data=runShinobiBatch(12345,used,pool,2);
  for(const version of [data.before,data.after]){
    assert.equal(version.matched.played,4*2*12*2);
    assert.equal(version.canonical.played,4*2*4*2);
    assert.equal(version.matched.raw.pairs,4*2*12);
    assert.equal(version.matched.sides[0].played,4*2*12);
    assert.equal(version.matched.sides[1].played,4*2*12);
  }
  assert.equal(used.size,4*2*16);
  assert.throws(()=>runShinobiBatch(12345,used,pool,2),/重複/);
  assert.throws(()=>assertShinobiBatch(data),/樣本/);
});
test("忍者闇影補測以實際勝場數及四類等權驗收，防止缺樣本、過度校準及對決超時",async()=>{
  const {assertShinobiRates}=await import("../scripts/shinobi-balance.ts");
  const vsTypes=Object.fromEntries(["attack","defense","stamina","balance"].map(k=>[k,{played:20,wins:10}]));
  const ok={played:80,wins:40,vsTypes,minSeconds:15,maxSeconds:40};
  assert.doesNotThrow(()=>assertShinobiRates(ok));
  for(const change of [{wins:31},{wins:49},{minSeconds:14.9},{maxSeconds:40.01},{played:0}]){
    assert.throws(()=>assertShinobiRates({...ok,...change}));
  }
  const uneven={attack:{played:68,wins:40},balance:{played:4,wins:0},stamina:{played:4,wins:0},defense:{played:4,wins:0}};
  assert.throws(()=>assertShinobiRates({...ok,vsTypes:uneven}),/等權/);
});
