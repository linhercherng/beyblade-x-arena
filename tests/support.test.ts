import{test}from'node:test';import assert from'node:assert/strict';
import{supportState,SUPPORT_DURATION}from'../src/support.ts';
import{BEYS}from'../src/catalog.ts';import{createBattle,shout}from'../src/physics.ts';
const make=()=>createBattle(BEYS[0],BEYS[1],[{power:.9,lane:1,angle:10},{power:.9,lane:1,angle:10}],9);
test('節奏由模擬tick判定，完美與合拍有實際輔助差異，暫停不漂移',()=>{
 assert.equal(supportState(144,[]).grade,'perfect');assert.equal(supportState(120,[]).grade,'good');
 assert.equal(supportState(0,[]).grade,'early');assert.equal(supportState(287,[]).grade,'late');
 assert.ok(SUPPORT_DURATION.perfect>SUPPORT_DURATION.good&&SUPPORT_DURATION.good>SUPPORT_DURATION.early);
 assert.deepEqual(supportState(144,[0]),supportState(144,[0]));
 assert.equal(supportState(479,[0]).ready,false);assert.equal(supportState(480,[0]).ready,true);
});
test('新場次三次有限應援與冷卻，連打、低轉速及終結後不耗用或生效',()=>{
 const b=make();b.supportVersion=1;
 for(const tick of [144,720,1296]){
  b.tick=tick;b.time=tick/120;assert.equal(shout(b,0),true);assert.equal(b.tops[0].boostUntil,b.time+SUPPORT_DURATION.perfect);
  const before=structuredClone(b);assert.equal(shout(b,0),false);assert.deepEqual(b,before);
 }
 b.tick=1872;b.time=b.tick/120;assert.equal(shout(b,0),false);assert.deepEqual(b.shouts[0],[144,720,1296]);
 const low=make();low.supportVersion=1;low.tops[0].rpm=.2;assert.equal(shout(low,0),false);assert.equal(low.shouts[0].length,0);
 const ended=make();ended.supportVersion=1;ended.result={winner:0,finish:'spin',points:1,time:18};const before=structuredClone(ended);assert.equal(shout(ended,0),false);assert.deepEqual(ended,before);
});
test('沒有新控制標記的v1至v8仍只有一次兩秒呼喊',()=>{
 for(const version of [1,2,3,4,5,6,7,8]as const){const b=createBattle(BEYS[0],BEYS[1],[{power:.9,lane:1,angle:10},{power:.9,lane:1,angle:10}],9,version);assert.equal(shout(b,0),true);assert.equal(b.tops[0].boostUntil,2);b.tick=720;b.time=6;assert.equal(shout(b,0),false);}
});
