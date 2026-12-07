import{test,expect}from'@playwright/test';
for(const mobile of [false,true])test(`${mobile?'手機':'桌機'}組隊選取與取消保留瀏覽位置和鍵盤焦點，交接玩家仍回頁首`,async({page})=>{
 await page.setViewportSize(mobile?{width:390,height:844}:{width:1280,height:900});await page.goto('/');await page.locator('[data-action="mode"][data-value="local"]').click();await page.locator('[data-action="play"]').first().click();
 const card=page.locator('.select-bey').nth(40),id=await card.getAttribute('data-id');await card.scrollIntoViewIfNeeded();await card.focus();
 const y=await page.evaluate(()=>scrollY);expect(y).toBeGreaterThan(500);
 await page.keyboard.press('Enter');await expect(page.locator(`.select-bey[data-id="${id}"]`)).toHaveClass(/selected/);
 expect(Math.abs(await page.evaluate(()=>scrollY)-y)).toBeLessThan(4);await expect(page.locator(`.select-bey[data-id="${id}"]`)).toBeFocused();
 await page.keyboard.press('Enter');await expect(page.locator(`.select-bey[data-id="${id}"]`)).not.toHaveClass(/selected/);expect(Math.abs(await page.evaluate(()=>scrollY)-y)).toBeLessThan(4);
 await page.locator('[data-action="quick"]').click();await page.locator('[data-action="confirm-team"]').click();await expect(page.locator('#app')).toHaveAttribute('data-screen','privacy');await page.locator('[data-action="handoff"]').click();expect(await page.evaluate(()=>scrollY)).toBe(0);
});
