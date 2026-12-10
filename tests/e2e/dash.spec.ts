import{test,expect}from'@playwright/test';
const fixture='/tests/fixtures/dash.html'+(process.env.CI?'?software-gpu':'');
import{writeFileSync}from'node:fs';
const metrics=(page:import('@playwright/test').Page)=>page.evaluate(()=>(window as any).dashMetrics());
test('齒軌咬合亮點、釋放拖尾、暫停精確且不改動物理狀態',async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.setViewportSize(process.env.CI?{width:640,height:480}:{width:1200,height:800});await page.goto(fixture);
  await page.locator('#latch').click();const latch=await metrics(page);
  expect(latch.rail[0][0]*Math.cos(.55)+latch.rail[0][2]*Math.sin(.55)).toBeCloseTo(4.13,3);
  expect(latch.rail[0][1]).toBeGreaterThanOrEqual(.43);expect(latch.rail[0][1]).toBeLessThan(.532);
  expect(latch.flashes).toBeGreaterThan(0);expect(Math.hypot(latch.model[0][0],latch.model[0][2])).toBeGreaterThan(3.7);
  await page.screenshot({path:'artifacts/dash-latch-v0120.png'});
  await page.reload();await page.locator('#capture').click();await page.locator('#dash').click();
  const frozen=await metrics(page);expect(frozen.ribbons[0].visible).toBe(true);expect(frozen.ribbons[0].count).toBeGreaterThan(20);
  const core=await page.evaluate(()=>(window as any).dashCoreMetrics()[0]);expect(core.visible&&core.white).toBe(true);expect(core.count).toBeGreaterThan(20);expect(core.count).toBeLessThanOrEqual(180);
  expect(core.laneTips).toHaveLength(3);
  expect(core.laneTips[1][0]).toBeCloseTo(frozen.model[0][0],5);
  expect(core.laneTips[1][1]).toBeCloseTo(frozen.model[0][2],5);
  expect(Math.hypot(core.laneTips[0][0]-core.laneTips[2][0],core.laneTips[0][1]-core.laneTips[2][1])).toBeGreaterThan(.35);
  const edges=frozen.ribbons[0].points;
  expect(edges.slice(6,9)).toEqual(edges.slice(18,21));
  const marks=await page.evaluate(()=>(window as any).dashMarks());
  expect(marks.length).toBeGreaterThan(0);expect(marks.length).toBeLessThanOrEqual(3);
  expect(marks.every((m:number)=>m>0)).toBe(true);
  await page.screenshot({path:'artifacts/dash-ribbon-v0120.png'});await page.waitForTimeout(150);
  const still=await metrics(page);expect(still.time).toBe(frozen.time);expect(still.ribbons).toEqual(frozen.ribbons);expect(still.quaternion).toEqual(frozen.quaternion);
  expect(await page.evaluate(()=>(window as any).drawDoesNotMutate())).toBe(true);
  // Effect lifetime follows simulated time; software WebGL can render very few frames per wall-clock second.
  await page.evaluate(()=>(window as any).endDash());expect((await metrics(page)).ribbons[0].visible).toBe(false);
  expect(await page.evaluate(()=>(window as any).dashCoreMetrics()[0].white)).toBe(false);
  expect((await metrics(page)).geometryStable).toBe(true);expect(errors).toEqual([]);
});
test('齒鳴與風切在最大配樂前景可辨，暫停及靜音會取消衝刺聲',async({page})=>{
  await page.goto(fixture+(process.env.CI?'&audio-only':''));await page.locator('#bgm').click();
  await expect.poll(async()=>(await metrics(page)).playing).toBe('battle');await page.waitForTimeout(650);
  await page.locator('#both').click();await expect.poll(async()=>(await metrics(page)).peakSfx).toBeGreaterThan(.01);
  // 第一個FFT區塊可能仍含起音前的轉子與配樂，先涵蓋衝刺起音再比較前景。
  await page.waitForTimeout(80);
  const m=await metrics(page);expect(m.renderProfile.audioOnly).toBe(!!process.env.CI);expect(m.peakSfx).toBeGreaterThan(m.musicAtPeak*1.5);expect(m.peakMix).toBeLessThan(.95);expect(m.duck).toBeLessThan(.8);
  await page.locator('#pause').click();await expect.poll(async()=>(await metrics(page)).voices).toBe(0);
  await page.waitForTimeout(150);await page.locator('#dash').click();await expect.poll(async()=>(await metrics(page)).voices).toBeGreaterThan(0);
  await page.locator('#mute').click();await expect.poll(async()=>(await metrics(page)).voices).toBe(0);await expect.poll(async()=>(await metrics(page)).rms).toBeLessThan(.0005);
  writeFileSync('artifacts/dash-audio-v0120.json',JSON.stringify(m,null,2));
});
test('手機密集衝刺與碰撞不重建幾何，粒子及音訊聲部有界',async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await page.setViewportSize({width:390,height:844});
  await page.goto(fixture);const startFrames=await page.evaluate(()=>(window as any).dashFrameCount());await page.locator('#rapid').click();const m=await metrics(page);
  expect(m.particles).toBeLessThanOrEqual(360);expect(m.voices).toBeLessThanOrEqual(2);expect(m.ribbons.every((r:any)=>r.count<=180)).toBe(true);
  if(process.env.CI)await expect.poll(()=>page.evaluate(()=>(window as any).dashFrameCount()),{timeout:30000}).toBeGreaterThan(startFrames+50);else await page.waitForTimeout(2200);const done=await metrics(page);expect(done.geometryStable).toBe(true);expect(done.peakMix).toBeLessThan(.95);
  const frames=done.frames.slice(20).sort((a:number,b:number)=>a-b);expect(frames.length).toBeGreaterThan(30);expect(m.renderProfile.softwareGpu).toBe(!!process.env.CI);expect(frames.every((n:number)=>Number.isFinite(n)&&n>0)).toBe(true);if(!process.env.CI)expect(frames[Math.floor(frames.length*.95)]).toBeLessThan(100);
  writeFileSync(process.env.CI?'artifacts/dash-software-v0430.json':'artifacts/dash-mobile-performance-v0120.json',JSON.stringify({profile:done.renderProfile,calls:done.calls,samples:frames.length,medianFrameMs:frames[Math.floor(frames.length*.5)],p95FrameMs:frames[Math.floor(frames.length*.95)],geometryStable:done.geometryStable,peakMix:done.peakMix},null,2));expect(errors).toEqual([]);
});
test('減少動態停用貼軌偏移、拖尾和閃光，保留少量接觸提示',async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});await page.setViewportSize({width:390,height:844});
  await page.goto(fixture);await page.locator('#latch').click();const m=await metrics(page);
  expect(m.flashes).toBe(0);expect(m.ribbons.every((r:any)=>!r.visible)).toBe(true);expect(m.particles).toBeLessThanOrEqual(4);expect(Math.hypot(m.centers[0][0],m.centers[0][2])).toBeCloseTo(3.325,3);
});

test('出口空隙只呈現加速，不把咬合火花放在不存在的齒軌',async({page})=>{
  await page.goto(fixture);await page.locator('#capture').click();await page.locator('#gap').click();
  const m=await metrics(page);expect(m.flashes).toBe(0);expect(m.particles).toBe(0);expect(m.ribbons[0].visible).toBe(true);
});

test('轉彎火花接上命中殘影，對戰及精彩重播的光帶都在撞點淡出',async({page})=>{
  await page.setViewportSize({width:640,height:480});
  for(const replay of [false,true]){
    await page.goto(fixture);
    const {turn,hit,still,fading,done,point,rebound}=await page.evaluate(replay=>(window as any).dashTransition(replay),replay);
    expect(turn.sparks).toBeGreaterThan(0);
    expect(turn.alpha).toBeGreaterThan(.15);
    expect(turn.spacingRatio).toBeLessThan(1.65);
    expect(hit.count).toBeLessThanOrEqual(180);
    expect(hit).toEqual(still);
    for(const sample of [hit,fading]){
      expect(sample.tip[0]).toBeCloseTo(point[0],4);
      expect(sample.tip[1]).toBeCloseTo(point[1],4);
    }
    expect(hit.alpha).toBeGreaterThan(fading.alpha);
    expect(fading.alpha).toBeGreaterThan(0);
    expect(Math.hypot(rebound[0]-point[0],rebound[1]-point[1])).toBeGreaterThan(.3);
    expect(done).toBe(false);
  }
});
