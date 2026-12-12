import { test,expect } from '@playwright/test';
const fixture='/tests/fixtures/impact.html'+(process.env.CI?'?software-gpu':'');
const sample=(page:import('@playwright/test').Page,name='sample')=>page.evaluate(n=>(window as any).presentationCase(n),name);

test('交戰雙色波與速度帶有固定預算，暫停定格、清理與物理隔離',async({page})=>{
 await page.goto(fixture);
 const moving=await sample(page,'motion');
 expect(moving.unchanged).toBe(true);expect(moving.ribbons.every((r:any)=>r.visible&&r.count>0&&r.count<=180)).toBe(true);
 expect(moving.spinGlows.every((r:any)=>r.visible&&r.vertices===648)).toBe(true);
 const slow=await sample(page,'slow');
 expect(slow.ribbons[0].width).toBeLessThan(moving.ribbons[0].width*.35);
 expect(slow.spinGlows[0].opacity).toBeLessThan(moving.spinGlows[0].opacity);
 const stationary=await sample(page,'idle');
 expect(stationary.ribbons.every((r:any)=>!r.visible)).toBe(true);
 expect(stationary.spinGlows.every((r:any)=>r.visible&&r.vertices===648)).toBe(true);
 expect(stationary.ribbons.map((r:any)=>r.id)).toEqual(moving.ribbons.map((r:any)=>r.id));
 await page.locator('#capture').click();await page.locator('#heavy').click();
 const hit=await sample(page);expect(hit.waves).toBe(true);expect(hit.waveVertices).toBe(1440);
 await page.waitForTimeout(150);const held=await sample(page);expect(held.time).toBe(hit.time);
 await page.locator('#rapid').click();const rapid=await sample(page);
 expect(rapid.contacts).toBeLessThanOrEqual(4);expect(rapid.waveVertices).toBeLessThanOrEqual(5760);
 expect(rapid.waveId).toBe(hit.waveId);expect(rapid.ribbons.map((r:any)=>r.id)).toEqual(hit.ribbons.map((r:any)=>r.id));
 expect(rapid.geometries).toBe(hit.geometries);
 expect((await sample(page,'expire')).waves).toBe(false);
 const cleared=await sample(page,'clear');expect(cleared.contacts).toBe(0);expect(cleared.ribbons.every((r:any)=>!r.visible)).toBe(true);
});

test('直橫向交戰與暫停旋轉螢幕都保留雙方完整模型',async({page})=>{
 await page.setViewportSize({width:390,height:844});await page.goto(fixture);
 const portrait=await sample(page,'spread');
 expect(portrait.bounds.every((b:any)=>b.x<.98&&b.y<.98)).toBe(true);
 await page.screenshot({path:'artifacts/presentation-portrait-v0460.png'});
 for(const size of[{width:844,height:390},{width:1280,height:850},{width:390,height:844}]){
  await page.setViewportSize(size);await page.waitForTimeout(120);
  const scene=await sample(page);expect(scene.unchanged).toBe(true);
  expect(scene.bounds.every((b:any)=>b.x<.98&&b.y<.98)).toBe(true);
 }
});

test('減少動態時不顯示擴散波與速度帶',async({page})=>{
 await page.emulateMedia({reducedMotion:'reduce'});await page.goto(fixture);
 await sample(page,'motion');await page.locator('#capture').click();await page.locator('#heavy').click();
 const scene=await sample(page);expect(scene.waves).toBe(false);expect(scene.ribbons.every((r:any)=>!r.visible)).toBe(true);
});

test('碰撞斬擊光弧有立體高度與亮芯，暫停後保持原樣並隨事件退場',async({page})=>{
 await page.goto(fixture);await page.locator('#capture').click();await page.locator('#heavy').click();
 const hit=await sample(page);expect(hit.strikes).toHaveLength(576);expect(hit.unchanged).toBe(true);
 expect(hit.strikes.some((p:any)=>p.y>hit.contactHeight+.5&&p.a>.1)).toBe(true);
 expect(hit.strikes.some((p:any)=>p.r>.8&&p.g>.8&&p.b>.8&&p.a>.5)).toBe(true);
 await page.waitForTimeout(100);expect((await sample(page)).strikes).toEqual(hit.strikes);
 await page.screenshot({path:'artifacts/impact-cross-slash-v0500.png'});
 const faded=await sample(page,'expire');expect(faded.strikes).toHaveLength(0);expect(faded.unchanged).toBe(true);
});
