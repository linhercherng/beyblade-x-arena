import {test,expect,type Page} from '@playwright/test';
import {profileGame} from './game-render-profile.ts';
import {installProbe} from './audio-probe.ts';
async function start(page:Page,local=false){
 await page.addInitScript(()=>{let seed=7181;Object.defineProperty(crypto,'getRandomValues',{value:(v:Uint32Array)=>{v.fill(seed++);return v;}});});
 if(process.env.CI)await installProbe(page);
 await profileGame(page);await page.goto(process.env.CI?'/?software-gpu':'/');
 if(local)await page.locator('[data-action="mode"][data-value="local"]').click();
 await page.locator('[data-action="quick-battle"]').click();
 await expect(page.locator('#app')).toHaveAttribute('data-screen','battle',{timeout:20000});
 await expect(page.locator('#shout-0')).toBeEnabled({timeout:10000});
 await expect.poll(async()=>Number.parseFloat(await page.locator('#battle-time').textContent()??'0'),{timeout:15000}).toBeGreaterThan(2);
}
test('節奏應援三次、冷卻與暫停同步，結算呈現技巧且下場重置',async({page})=>{
 await page.addInitScript(()=>{
  const request=window.requestAnimationFrame.bind(window),w=window as any;
  window.requestAnimationFrame=cb=>request(time=>{
   if(w.supportFrameProbe===true){const until=performance.now()+180;while(performance.now()<until){}cb(performance.now());const button=document.querySelector<HTMLButtonElement>('#shout-0');if(button&&!button.disabled&&button.dataset.grade==='perfect'){button.click();w.supportFrameProbe=document.querySelector('#support-feedback-0')?.textContent;}}
   else cb(time);
  });
 });
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await start(page);
 await page.evaluate(()=>(window as any).supportFrameProbe=true);
 await expect.poll(()=>page.evaluate(()=>(window as any).supportFrameProbe),{timeout:20000}).toMatch(/^完美應援/);
 await expect(page.locator('#support-left-0')).toHaveText('2/3');await expect(page.locator('#shout-0')).toBeDisabled();
 await expect(page.locator('#support-feedback-0')).toContainText('應援');
 await page.locator('[data-action="pause"]').first().click();await expect(page.locator('#pause-overlay')).toBeVisible();
 const frozen=await page.locator('#support-cursor-0').getAttribute('style'),time=await page.locator('#battle-time').textContent();
 await page.waitForTimeout(500);expect(await page.locator('#support-cursor-0').getAttribute('style')).toBe(frozen);await expect(page.locator('#battle-time')).toHaveText(time!);
 await page.locator('#pause-overlay [data-action="pause"]').click();
 for(const count of ['1/3','0/3']){await expect(page.locator('#shout-0')).toBeEnabled({timeout:18000});await page.locator('#shout-0').click();await expect(page.locator('#support-left-0')).toHaveText(count);}
 await expect(page.locator('#shout-0')).toBeDisabled();await expect(page.locator('#support-ready-0')).toHaveText('本場三次已用完');
 while(await page.locator('[data-action="speed"]').textContent()!=='4×')await page.locator('[data-action="speed"]').click();
 await expect(page.locator('#highlight-panel,[data-action="next-round"],[data-action="rematch"]').first()).toBeVisible({timeout:60000});
 if(await page.locator('[data-action="skip-highlight"]').isVisible())await page.locator('[data-action="skip-highlight"]').click();
 await expect(page.locator('.round-result,.result-hero').first()).toContainText('節奏應援技巧');await expect(page.locator('.round-result,.result-hero').first()).toContainText('已用3/3');
 await page.locator('[data-action="next-round"]').click();await page.locator('[data-action="lock"]').click();
 await expect(page.locator('#support-left-0')).toHaveText('3/3',{timeout:20000});expect(errors).toEqual([]);
});
test('手機節奏應援兩人同時觸控各自生效，放手不連打且左右區域不重疊',async({page})=>{
 await page.setViewportSize({width:390,height:844});await start(page,true);
 await expect(page.locator('#shout-1')).toBeEnabled();
 const cdp=await page.context().newCDPSession(page);
 const points=await Promise.all([0,1].map(async p=>{const b=(await page.locator(`#shout-${p}`).boundingBox())!;return{id:p+1,x:b.x+b.width/2,y:b.y+b.height/2,radiusX:5,radiusY:5,force:1};}));
 await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:points});
 for(const p of [0,1])await expect(page.locator(`#support-left-${p}`)).toHaveText('2/3');
 await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
 await page.waitForTimeout(300);for(const p of [0,1])await expect(page.locator(`#support-left-${p}`)).toHaveText('2/3');
 await page.locator('[data-action="pause"]').first().click();
 for(const viewport of [{width:320,height:740},{width:390,height:844},{width:844,height:390}]){
  await page.setViewportSize(viewport);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  const left=(await page.locator('#shout-0').boundingBox())!,right=(await page.locator('#shout-1').boundingBox())!;
  expect(left.x+left.width).toBeLessThanOrEqual(right.x);expect(left.width).toBeGreaterThanOrEqual(44);expect(left.height).toBeGreaterThanOrEqual(44);
 }
 await page.screenshot({path:'artifacts/support-mobile-v0490.png',fullPage:true});await cdp.detach();
});
