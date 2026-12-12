import{test,expect,type Page}from'@playwright/test';import{writeFileSync}from'node:fs';
const fixture='/tests/fixtures/finish-chain.html'+(process.env.CI?'?software-gpu':'');
const metrics=(page:Page,withBounds=true)=>page.evaluate(bounds=>(window as any).chainMetrics(bounds),withBounds);
for(const mobile of [false,true])test(`${mobile?'手機':'桌機'}衝刺命中接三種終結保留鏡位，暫停不跳動且落點穩定`,async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await page.setViewportSize(mobile?{width:390,height:844}:{width:1200,height:800});await page.goto(fixture);
 for(const kind of ['burst','over','extreme']){
  await page.locator('#'+kind).click();await expect.poll(async()=>(await metrics(page)).cached).toBe(true);const m=await metrics(page);expect(m.rate).toBeGreaterThanOrEqual(.35);expect(m.rate).toBeLessThan(1);expect(m.cached).toBe(true);expect(m.camera).toEqual(m.beforeCamera);expect(m.focus).toEqual(m.beforeFocus);expect(m.wave).toBeGreaterThan(0);expect(m.carried).toBe(true);expect(m.hitPosition[0]).toBeCloseTo(kind==='over'?3.6:0);expect(m.hitPosition[2]).toBeCloseTo(kind==='extreme'?3.6:0);
  expect(m.wave).toBe(m.beforeWave);expect(m.waveContacts).toBe(1);
  await page.locator('#step').click();const step=await metrics(page);expect(step.elapsed).toBeLessThan(step.age);expect(step.bounds.every((v:number[])=>Math.abs(v[0])<1&&Math.abs(v[1])<1)).toBe(true);
  expect(step.wake.visible).toBe(true);expect(step.flightSparks).toBeGreaterThan(0);
  expect(m.spark.current).toEqual(m.spark.before);
  expect(m.spark.current.some((channel:number)=>channel>0)).toBe(true);
  expect(m.flightSparks).toBe(0);
  expect(Math.hypot(step.spark.flight[0]-m.hitPosition[0],step.spark.flight[2]-m.hitPosition[2])).toBeLessThan(.75);
  if(kind==='burst')expect(step.wake.vertices).toBe(48*step.wake.links);
  else{
   expect(step.wake.tip[0]).toBeCloseTo(step.positions[1][0],5);
   expect(step.wake.tip[1]).toBeCloseTo(step.positions[1][2],5);
  }
  await page.screenshot({path:`artifacts/chain-${kind}-${mobile?'mobile':'desktop'}-v0140.png`});await page.waitForTimeout(140);expect((await metrics(page)).camera).toEqual(step.camera);expect((await metrics(page)).positions).toEqual(step.positions);
  for(let i=0;i<4;i++){await page.locator('#step').click();const next=await metrics(page);expect(next.bounds.every((v:number[])=>Math.abs(v[0])<1&&Math.abs(v[1])<1)).toBe(true);if(kind!=='burst'){const axis=kind==='over'?0:2;expect(next.spark.flight[axis]).toBeGreaterThan(step.spark.flight[axis]);}}
  await page.evaluate(()=>(window as any).chainLanding(-.015));const arriving=await metrics(page);
  expect(arriving.landingWave).toBe(false);expect(arriving.wake.visible).toBe(true);
  await page.evaluate(()=>(window as any).chainLanding(.045));const landing=await metrics(page);
  expect(landing.age-arriving.age).toBeGreaterThan(landing.elapsed-arriving.elapsed+.02);
  expect(landing.kick).toBeGreaterThan(.001);
  expect(Math.hypot(...landing.focus.map((v:number,i:number)=>v-m.focus[i]))).toBeGreaterThan(.15);
  expect(landing.landingWave).toBe(true);expect(landing.wake.visible).toBe(true);
  expect(landing.flightSparks).toBe(arriving.flightSparks);expect(landing.flightSparks).toBeGreaterThan(0);
  expect(landing.wave).toBeGreaterThanOrEqual(kind==='burst'?2304:768);
  expect(landing.wave).toBeLessThanOrEqual(5760);expect(landing.waveId).toBe(m.waveId);
  expect(Math.hypot(...landing.spark.flight.map((value:number,axis:number)=>value-arriving.spark.flight[axis]))).toBeLessThan(.4);
  if(kind==='over')expect(landing.spark.flight[0]).toBeLessThan(landing.hitPosition[0]);
  if(kind==='extreme')expect(landing.spark.flight[1]).toBeGreaterThan(.28);
  await page.evaluate(()=>(window as any).chainLanding(.36));const faded=await metrics(page);
  expect(faded.flightSparks).toBe(0);expect(faded.wake.visible).toBe(false);
  await page.locator('#end').click();const end=await metrics(page);if(kind==='over')expect(end.positions[1][0]).toBeGreaterThan(5.4);if(kind==='extreme')expect(end.positions[1][2]).toBeCloseTo(5.65,2);if(kind==='burst')expect(new Set(end.parts[1].map((p:number[])=>p.join())).size).toBe(3);expect(end.bounds.every((v:number[])=>Math.abs(v[0])<1&&Math.abs(v[1])<1)).toBe(true);expect(end.stable).toBe(true);expect(end.ringStable).toBe(true);
 }
 await page.locator('#terminal').click();expect((await metrics(page)).rate).toBeLessThan(1);expect(errors).toEqual([]);
});
test('終結音效從慢速恢復、交叉淡化，暫停與靜音取消殘留尾音',async({page})=>{
 const audioMetrics=()=>metrics(page,false);await page.goto(fixture+(process.env.CI?'&audio-only':''));await page.locator('#extreme').click();await expect.poll(async()=>(await audioMetrics()).cached).toBe(true);const start=await audioMetrics();expect(start.renderProfile.audioOnly).toBe(!!process.env.CI);expect(start.rate).toBeLessThan(1);expect(start.cached).toBe(true);expect(start.cueRamps).toEqual([1,.48,1]);await expect.poll(async()=>(await audioMetrics()).peak).toBeGreaterThan(.01);await expect.poll(async()=>(await audioMetrics()).cueRates[0]??1).toBe(1);expect((await audioMetrics()).peak).toBeLessThan(.95);
 await page.locator('#extreme').click();await page.locator('#pause').click();await expect.poll(async()=>(await audioMetrics()).cues).toBe(0);expect((await audioMetrics()).tails).toBe(0);
 await page.locator('#burst').click();await page.locator('#mute').click();await expect.poll(async()=>(await audioMetrics()).cues).toBe(0);expect((await audioMetrics()).tails).toBe(0);
});
test('減少動態不啟用慢速交接，全場選擇保留；手機實際幀間隔及粒子有界',async({page})=>{
 await page.emulateMedia({reducedMotion:'reduce'});await page.goto(fixture);await page.locator('#burst').click();await expect.poll(async()=>(await metrics(page)).cached).toBe(true);await page.locator('#step').click();const reduced=await metrics(page);expect(reduced.rate).toBe(1);expect(reduced.wake.visible).toBe(false);expect(reduced.flightSparks).toBe(0);
 await page.emulateMedia({reducedMotion:'no-preference'});await page.setViewportSize({width:390,height:844});await page.reload();await page.locator('#whole').click();await page.locator('#burst').click();await expect.poll(async()=>(await metrics(page)).cached).toBe(true);const whole=await metrics(page);expect(Math.hypot(...whole.camera)).toBeGreaterThan(15);
 await page.locator('#play').click();if(process.env.CI)await expect.poll(()=>page.evaluate(()=>(window as any).chainFrameCount()),{timeout:30000}).toBeGreaterThan(44);else await page.waitForTimeout(1650);const m=await metrics(page),frames=m.frames.slice(8).sort((a:number,b:number)=>a-b);expect(frames.length).toBeGreaterThan(35);expect(m.renderProfile.softwareGpu).toBe(!!process.env.CI);expect(frames.every((n:number)=>Number.isFinite(n)&&n>0)).toBe(true);if(!process.env.CI)expect(frames[Math.floor(frames.length*.95)]).toBeLessThan(100);expect(m.particles).toBeLessThanOrEqual(360);expect(m.ringStable).toBe(true);expect(m.peak).toBeLessThan(.95);
 writeFileSync(process.env.CI?'artifacts/finish-chain-software-v0430.json':'artifacts/finish-chain-performance-v0140.json',JSON.stringify({profile:m.renderProfile,samples:frames.length,median:frames[Math.floor(frames.length*.5)],p95:frames[Math.floor(frames.length*.95)],peak:m.peak,geometryCount:m.geometryCount,stable:m.stable},null,2));
});
