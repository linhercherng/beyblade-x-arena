import{test}from'node:test';
import assert from'node:assert/strict';
import*as THREE from'three';
import{ContactVfx,impactWave}from'../src/combat-vfx.ts';
import{combatFrame,combatTurn}from'../src/combat-camera.ts';

test('直向追蹤跨角度邊界與繞圈後近身都取最短轉角，暫停不轉動',()=>{
 const blend=1-Math.exp(-3/60);
 assert.ok(Math.abs(combatTurn(Math.PI-.01,-Math.PI+.01,blend)-(Math.PI-.01))<.002);
 assert.ok(Math.abs(combatTurn(Math.PI*2+.4,.4,blend)-(Math.PI*2+.4))<1e-12);
 assert.equal(combatTurn(7,.4,0),7);
});

test('碰撞波有清楚攻擊與收尾、弱擦碰不放大、減少動態不閃光',()=>{
 assert.equal(impactWave(.06,.5).opacity,0);
 const early=impactWave(.035,14),late=impactWave(.3,14);
 assert.ok(early.opacity>late.opacity&&late.radius>early.radius&&late.radius>2);
 assert.equal(impactWave(.6,14).opacity,0);assert.equal(impactWave(.06,14,true).opacity,0);
 assert.deepEqual(impactWave(.06,NaN),impactWave(.06,0));
});
test('密集碰撞仍只使用固定mesh與有限buffer，定格一致且可完整清理',()=>{
 const fx=new ContactVfx(),geometry=fx.mesh.geometry,material=fx.mesh.material;
 for(let i=0;i<30;i++)fx.emit({time:i*.001,x:0,z:0,height:.45,strength:14,nx:1,nz:0,glance:0,color:'#278be8',otherColor:'#ff864a'});
 fx.update(.12);assert.ok(fx.mesh.visible);assert.ok(fx.active<=4);
 const data=Array.from(geometry.getAttribute('position').array);assert.ok(data.every(Number.isFinite));
 assert.ok(geometry.drawRange.count<=geometry.getAttribute('position').count);
 fx.update(.12);assert.deepEqual(Array.from(geometry.getAttribute('position').array),data);
 assert.equal(fx.mesh.geometry,geometry);assert.equal(fx.mesh.material,material);
 fx.update(.8);assert.equal(fx.mesh.visible,false);fx.clear();assert.equal(fx.active,0);
});

test('重擊衝擊波跨越盤心，尖芒有立體高度，極端強度不放大到無限',()=>{
 const heavy=impactWave(.12,14),medium=impactWave(.12,4);
 assert.ok(heavy.radius>2.6&&heavy.opacity>.5);
 assert.ok(impactWave(.3,14).radius>4.5&&heavy.radius>medium.radius*1.4);
 const fx=new ContactVfx(),contact={time:0,x:0,z:0,height:.45,strength:14,nx:1,nz:0,glance:0,color:'#278be8',otherColor:'#ff864a'};
 fx.emit(contact);fx.update(.06);assert.equal(fx.mesh.geometry.drawRange.count,1440);
 const positions=fx.mesh.geometry.getAttribute('position');
 assert.ok(Array.from({length:96},(_,i)=>positions.getY(768+i)).some(y=>y>.12));
 const data=Array.from(positions.array);fx.clear();fx.emit({...contact,strength:1e200});fx.update(.06);
 assert.deepEqual(Array.from(positions.array),data);
});

test('重擊碎光分成亮面與墨面，衝刺順著撞擊方向飛出，落點隨重播時間定格',()=>{
 const fx=new ContactVfx(),g=fx.mesh.geometry,p=g.getAttribute('position'),color=g.getAttribute('color');
 const hit={time:0,x:0,z:0,height:.32,strength:14,nx:1,nz:0,glance:0,color:'#234be0',otherColor:'#fe9410'};
 const tips=Array.from({length:16},(_,i)=>768+i*6+2);
 const fragments=()=>Array.from(p.array.slice(768*3,864*3));
 fx.emit(hit);fx.update(.08);
 assert.ok(tips.some(i=>color.getW(i)>.6&&color.getX(i)>.8&&color.getZ(i)>.8));
 assert.ok(tips.some(i=>color.getW(i+1)>.5&&color.getX(i+1)<.04&&color.getZ(i+1)<.1));
 for(const direction of [1,-1]){
  fx.clear();fx.emit({...hit,dash:true,nx:direction});fx.update(.05);
  const extent=()=>Math.max(...tips.map(i=>direction*p.getX(i)));
  const start=extent();fx.update(.13);
  assert.ok(extent()>start+.55);
  assert.ok(tips.filter(i=>direction*p.getX(i)>0).length>=12);
 }
 for(const finish of ['burst','over','extreme'] as const){
  fx.clear();fx.emit({...hit,finish,landing:true});
  fx.update(1,false,.09);
  assert.equal(g.drawRange.count,864+(finish==='over'?2:3)*144);
  const frozen=fragments();
  fx.update(2,false,.09);assert.deepEqual(fragments(),frozen);
  const xs=tips.map(i=>p.getX(i));
  if(finish==='burst')assert.ok(Math.min(...xs)<-.4&&Math.max(...xs)>.4);
  if(finish==='over')assert.ok(Math.max(...xs)<0);
  if(finish==='extreme')assert.ok(Math.min(...xs)>0);
  fx.update(2,false,.18);assert.notDeepEqual(fragments(),frozen);
  fx.update(2,true,.18);assert.equal(g.drawRange.count,0);
 }
});
test('縱橫向交戰鏡位在保留HUD空間後仍包含兩顆模型完整外緣',()=>{
 for(const aspect of[.46,.75,1.5,2.4])for(const separation of[0,.86,4,8])for(const az of[0,.4,1.6]){
  const points=[{x:-separation/2,y:.32,z:0},{x:separation/2,y:.32,z:0}];
  const shot=combatFrame(points,39,aspect,az),camera=new THREE.PerspectiveCamera(39,aspect,.1,100);
  camera.setViewOffset(aspect*1000,1000,0,-100,aspect*1000,1000);
  camera.position.set(shot.x,shot.y,shot.z);camera.lookAt(0,.32,0);camera.updateMatrixWorld();
  for(const p of points)for(let i=0;i<48;i++)for(const y of[-.32,.42]){
   const a=i/48*Math.PI*2,v=new THREE.Vector3(p.x+Math.cos(a)*.55,p.y+y,p.z+Math.sin(a)*.55).project(camera);
   assert.ok(Math.abs(v.x)<.94&&v.y<.65&&v.y>-.94,`${aspect}/${separation}/${az}: ${v.toArray()}`);
  }
 }
});

test('攻擊斬弧沿碰撞方向立起，中擊單弧、重擊依序亮起交叉弧與殘影，尾端不留亮線',()=>{
 const fx=new ContactVfx(),c={time:0,x:0,z:0,height:.45,strength:14,nx:1,nz:0,glance:0,color:'#278be8',otherColor:'#ff864a'};
 const g=fx.mesh.geometry,p=g.getAttribute('position'),color=g.getAttribute('color');
 const slashAlpha=(arc:number)=>Math.max(...Array.from({length:144},(_,i)=>color.getW(864+arc*144+i)));
 fx.emit(c);fx.update(.018);
 assert.ok(slashAlpha(0)>.5);
 assert.deepEqual([slashAlpha(1),slashAlpha(2),slashAlpha(3)],[0,0,0]);
 fx.update(.06);assert.ok(slashAlpha(1)>.45);assert.equal(slashAlpha(3),0);
 fx.update(.1);assert.ok(slashAlpha(3)>.2&&slashAlpha(0)<.6);
 fx.update(.06);
 assert.equal(g.drawRange.count,1440);
 const vertices=Array.from({length:576},(_,i)=>864+i);
 // The leading crescent should frame the tops instead of covering the hub.
 const middle=864+6*6;
 const edgeGap=Math.hypot(p.getX(middle)-p.getX(middle+72+1),p.getZ(middle)-p.getZ(middle+72+1));
 assert.ok(edgeGap<.46, String(edgeGap));
 assert.ok(Math.hypot(p.getX(middle),p.getZ(middle))>.72);
 assert.ok(vertices.some(i=>p.getY(i)>.95));
 assert.ok(vertices.some(i=>Math.hypot(p.getX(i),p.getZ(i))>1.5));
 assert.ok(vertices.some(i=>color.getX(i)>.8&&color.getY(i)>.8&&color.getZ(i)>.8&&color.getW(i)>.5));
 const original=vertices.map(i=>[p.getX(i),p.getY(i),p.getZ(i)]);
 fx.clear();fx.emit({...c,nx:0,nz:1});fx.update(.06);
 vertices.forEach((i,j)=>{assert.ok(Math.abs(p.getX(i)+original[j][2])<1e-6);assert.ok(Math.abs(p.getZ(i)-original[j][0])<1e-6);assert.ok(Math.abs(p.getY(i)-original[j][1])<1e-6);});
 fx.clear();fx.emit({...c,strength:4});fx.update(.06);assert.equal(g.drawRange.count,912);
 fx.clear();fx.emit({...c,glance:1});fx.update(.06);assert.equal(g.drawRange.count,1008);
 fx.update(.3);assert.equal(g.drawRange.count,768);
 fx.update(.6);assert.equal(g.drawRange.count,0);
 fx.clear();fx.emit({...c,height:NaN});assert.equal(fx.active,0);
});

test('衝刺斬弧接上向前的波前，終結從同一幀開始過渡並沿用既有容量',()=>{
 const fx=new ContactVfx(),g=fx.mesh.geometry,p=g.getAttribute('position'),colors=g.getAttribute('color');
 const contact={time:0,x:0,z:0,height:.32,strength:14,nx:1,nz:0,glance:0,color:'#2ba8ff',otherColor:'#ff923f',dash:true};
 const frame=()=>{const n=g.drawRange.count;return [n,...p.array.slice(0,n*3),...colors.array.slice(0,n*4)];};
 fx.emit(contact);fx.update(.004);
 assert.equal(g.drawRange.count,864+144);
 assert.ok(Array.from({length:144},(_,i)=>colors.getW(864+i)).some(alpha=>alpha>.5));
 for(const direction of [1,-1]){
  fx.clear();fx.emit({...contact,nx:direction});fx.update(.08);
  assert.equal(g.drawRange.count,864+3*144);
  const crest=Array.from({length:2*144},(_,i)=>864+i);
  assert.ok(crest.every(i=>p.getX(i)*direction>.1));
  assert.ok(crest.some(i=>p.getY(i)>1));
 }
 for(const finish of ['burst','over','extreme'] as const){
  fx.clear();fx.emit(contact);fx.update(.19);
  const before=frame();
  fx.emit({...contact,time:.19,dash:false,finish,nx:0,nz:1,otherColor:'#ff634c'},contact.time);
  fx.update(.19);
  assert.equal(fx.active,1);
  assert.deepEqual(frame(),before);
  fx.update(.26);
  assert.notDeepEqual(frame(),before);
  assert.ok(g.drawRange.count>864&&g.drawRange.count<=1440);
  fx.clear();
  for(let i=0;i<4;i++)fx.emit({...contact,x:i*.2,height:.13,dash:false,finish,landing:true});
  fx.update(.07);
  assert.ok(g.drawRange.count>4*768&&g.drawRange.count<=5760);
  assert.ok(p.array.every(Number.isFinite));
  fx.update(.07,true);assert.equal(g.drawRange.count,0);
 }
 fx.clear();fx.emit(contact);fx.emit({...contact,time:.42,dash:false,finish:'extreme'},contact.time);
 fx.update(.54);
 assert.equal(fx.active,1);
 assert.equal(g.drawRange.count,768+3*144);
 assert.ok(Array.from({length:g.drawRange.count},(_,i)=>colors.getW(i)).some(alpha=>alpha>.25));
 fx.update(1);
 assert.equal(g.drawRange.count,0);
});

test('重擊刃光移向尖端，延遲終結也能從斬擊方向帶出第二道地面震波',()=>{
 const fx=new ContactVfx(),g=fx.mesh.geometry,p=g.getAttribute('position'),rgba=g.getAttribute('color');
 const hit={time:0,x:0,z:0,height:.32,strength:14,nx:1,nz:0,glance:0,color:'#2ba8ff',otherColor:'#ff923f'};
 // Sample the white ridge of the first slash, ordered from hilt to tip.
 function brightest(time:number){
  fx.update(time);
  const levels=Array.from({length:12},(_,s)=>rgba.getW(864+6*s+1));
  return levels.indexOf(Math.max(...levels));
 }
 fx.emit(hit);
 assert.ok(brightest(.082)-brightest(.02)>=4);
 for(const finish of ['burst','over','extreme'] as const){
  fx.clear();fx.emit({...hit,dash:true});
  fx.emit({...hit,time:.42,finish,otherColor:'#ffd932'},0);
  const floor=()=>Array.from({length:384},(_,i)=>i);
  fx.update(.42);
  assert.ok(Math.max(...floor().map(i=>rgba.getW(i)))<.05);
  fx.update(.51);
  assert.ok(g.drawRange.count>=768);
  assert.ok(Math.max(...floor().map(i=>rgba.getW(i)))>.4);
  const extent=()=>Math.max(...floor().filter(i=>rgba.getW(i)>.02).map(i=>p.getX(i)));
  const early=extent();
  fx.update(.62);assert.ok(extent()>early+.5);
  const once=p.array.slice(0,768*3);
  fx.update(.62);assert.deepEqual(p.array.slice(0,768*3),once);
  fx.update(.89);assert.ok(Math.max(...floor().map(i=>rgba.getW(i)))<.01);
  fx.update(.91);assert.equal(g.drawRange.count,0);
 }
});
