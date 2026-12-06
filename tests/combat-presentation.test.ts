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
 for(let i=0;i<30;i++)fx.emit({time:i*.001,x:0,z:0,strength:14,nx:1,nz:0,glance:0,color:'#278be8',otherColor:'#ff864a'});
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
 const fx=new ContactVfx(),contact={time:0,x:0,z:0,strength:14,nx:1,nz:0,glance:0,color:'#278be8',otherColor:'#ff864a'};
 fx.emit(contact);fx.update(.06);assert.equal(fx.mesh.geometry.drawRange.count,864);
 const positions=fx.mesh.geometry.getAttribute('position');
 assert.ok(Array.from({length:96},(_,i)=>positions.getY(768+i)).some(y=>y>.12));
 const data=Array.from(positions.array);fx.clear();fx.emit({...contact,strength:1e200});fx.update(.06);
 assert.deepEqual(Array.from(positions.array),data);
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
