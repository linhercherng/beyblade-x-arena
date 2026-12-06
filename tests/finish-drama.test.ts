import {test} from 'node:test';
import assert from 'node:assert/strict';
import {finishDrama,finishPlayback} from '../src/finish.ts';

test('三種終結的慢速開場與鏡頭不同，落地脈衝與原音效時點一致',()=>{
 const kinds=['burst','over','extreme'] as const,profiles=kinds.map(k=>finishDrama(k,0));
 assert.equal(new Set(profiles.map(p=>p.rate)).size,3);
 assert.equal(new Set(profiles.map(p=>p.elevation)).size,3);
 for(const kind of kinds){
  const p=finishDrama(kind,0);assert.ok(p.rate>=.35&&p.rate<1);
  assert.ok(finishPlayback(.1,p.rate)<.1);
  assert.ok(finishDrama(kind,p.landingAt+.01).shock>finishDrama(kind,p.landingAt-.01).shock);
  assert.equal(finishDrama(kind,2).shock,0);assert.equal(finishDrama(kind,2).trail,0);
  for(let age=0;age<=2.3;age+=.01)assert.ok(Object.values(finishDrama(kind,age)).every(Number.isFinite));
 }
});
test('減少動態、停轉與平手不額外慢放、震動或產生終結拖尾',()=>{
 for(const kind of ['burst','over','extreme','spin','draw'] as const){
  const p=finishDrama(kind,.1,true);assert.equal(p.rate,1);assert.equal(p.shock,0);assert.equal(p.orbit,0);assert.equal(p.trail,0);
 }
 for(const kind of ['spin','draw'] as const)assert.equal(finishDrama(kind,0).rate,1);
});
