import{test,expect,type Page}from'@playwright/test';
const metrics=(page:Page)=>page.evaluate(()=>(window as any).finishDramaMetrics());
test('三種終結分型慢放、飛行雙層拖尾與落地粒子，暫停不重複觸發',async({page})=>{
 await page.setViewportSize({width:390,height:844});await page.emulateMedia({reducedMotion:'no-preference'});
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('/tests/fixtures/finish.html'+(process.env.CI?'?software-gpu':''));await page.locator('#pause').click();
 const rates:number[]=[];
 for(const kind of ['burst','over','extreme']){
  await page.evaluate(kind=>(window as any).finishCase(kind,.16),kind);const start=await metrics(page);rates.push(start.rate);
  expect(start.profile.audioOnly).toBe(false);expect(start.profile.softwareGpu).toBe(!!process.env.CI);
  expect(start.rate).toBeLessThan(1);expect(start.stable).toBe(true);
  if(kind!=='burst')expect(start.ribbons.filter((r:any)=>r.visible)).toHaveLength(2);
  const landed=await page.evaluate(()=>{const w=window as any;w.finishLanding(.1);return {...w.finishDramaMetrics(),wave:w.finishArena.contactVfx.mesh.geometry.drawRange.count};});
  expect(landed.landed).toBe(true);expect(landed.particles).toBeGreaterThan(0);expect(landed.particles).toBeLessThanOrEqual(360);
  expect(landed.wave).toBeGreaterThanOrEqual(kind==='burst'?2304:768);expect(landed.wave).toBeLessThanOrEqual(5760);
  expect(landed.flares.some((f:any)=>f.life>0&&f.opacity>0)).toBe(true);
  for(const r of landed.ribbons)expect(r.count).toBeLessThanOrEqual(180);
  const frozen=await metrics(page);await page.waitForTimeout(100);expect(await metrics(page)).toEqual(frozen);
  await page.evaluate(()=>(window as any).finishStep(.03));expect((await metrics(page)).particles).toBeLessThanOrEqual(landed.particles);
  expect((await metrics(page)).geometryIds).toEqual(landed.geometryIds);expect(landed.geometryIds).toEqual(start.geometryIds);expect((await metrics(page)).stable).toBe(true);
  await page.screenshot({path:`artifacts/finish-drama-${kind}-mobile-v0480.png`});
 }
 expect(new Set(rates).size).toBe(3);expect(errors).toEqual([]);
});
test('減少動態不新增終結震動、拖尾或落地爆發，跳過落地時點不補播',async({page})=>{
 await page.emulateMedia({reducedMotion:'reduce'});await page.goto('/tests/fixtures/finish.html'+(process.env.CI?'?software-gpu':''));await page.locator('#pause').click();
 await page.evaluate(()=>(window as any).finishCase('extreme',.1));const first=await metrics(page);
 expect(first.rate).toBe(1);expect(first.rings).toBe(false);expect(first.ribbons.every((r:any)=>!r.visible)).toBe(true);
 await page.evaluate(()=>(window as any).finishStep(1));expect((await metrics(page)).landed).toBe(false);
 await page.emulateMedia({reducedMotion:'no-preference'});await page.reload();await page.locator('#pause').click();
 await page.evaluate(()=>(window as any).finishCase('burst',2));const late=await metrics(page);expect(late.landed).toBe(true);expect(late.particles).toBe(0);
});
