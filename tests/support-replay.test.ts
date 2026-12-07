import{test}from'node:test';import assert from'node:assert/strict';
import{BEYS}from'../src/catalog.ts';import{createBattle,stepBattle,shout}from'../src/physics.ts';
import{createMatch,roundSeed,applyRound}from'../src/match.ts';import{validateMatch}from'../src/storage.ts';import{replayAt}from'../src/replay-navigation.ts';
function recorded(){
 const m=createMatch([BEYS.slice(0,3),BEYS.slice(3,6)],'local','normal',41),inputs=[{power:.9,lane:1,angle:10},{power:.9,lane:1,angle:10}];
 while(m.winner===null){
  const b=createBattle(BEYS.find(x=>x.id===m.teams[0][m.slot])!,BEYS.find(x=>x.id===m.teams[1][m.slot])!,inputs,roundSeed(m));b.supportVersion=1;
  while(!b.result){for(const p of [0,1]as const)if([144,720,1296].includes(b.tick))shout(b,p);stepBattle(b);}
  applyRound(m,b.result,inputs,b.shouts,b);
 }
 return m;
}
test('多次節奏應援隨戰績保存，匯入、整場重播與跳轉均重現原結果',()=>{
 const m=recorded(),restored=validateMatch(JSON.parse(JSON.stringify(m)));assert.deepEqual(restored,m);
 for(const r of restored.rounds){assert.equal(r.supportVersion,1);assert.equal(r.shouts[0].length,3);const b=replayAt(r,Infinity);assert.deepEqual(b.result,r.result);assert.deepEqual(b.shouts,r.shouts);const earlier=replayAt(r,8);assert.equal(earlier.supportVersion,1);assert.ok(earlier.shouts[0].length<=2);}
});
test('拒絕未知控制版、舊引擎冒用、多於三次、重複或違反冷卻的輸入',()=>{
 const m=recorded();
 for(const change of [(r:any)=>r.supportVersion=2,(r:any)=>r.engineVersion=6,(r:any)=>r.shouts[0].push(1500),(r:any)=>r.shouts[0]=[144,144],(r:any)=>r.shouts[0]=[144,400],(r:any)=>r.shouts[0]=[720,144]]){const bad=structuredClone(m);change(bad.rounds[0]);assert.throws(()=>validateMatch(bad));}
 const legacy=structuredClone(m);delete legacy.rounds[0].supportVersion;assert.throws(()=>validateMatch(legacy));
});
