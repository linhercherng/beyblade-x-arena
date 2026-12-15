import { test, expect } from "@playwright/test";
const fixture='/tests/fixtures/impact.html'+(process.env.CI?'?software-gpu':'');
import { writeFileSync } from "node:fs";
const metrics = (page: import("@playwright/test").Page) => page.evaluate(() => (window as any).impactMetrics());

test("碰撞有亮芯、拖尾與短震動，密集事件有上限，暫停凍結", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.goto(fixture);
  await page.locator("#capture").click();
  await page.locator("#heavy").click();
  await expect.poll(async () => (await metrics(page)).streaks).toBeGreaterThan(0);
  const frozen = await metrics(page);
  expect(frozen.beams.map((b:any)=>b.ink)).toEqual([true,true]);
  expect(new Set(frozen.beams.map((b:any)=>b.id)).size).toBe(2);
  expect(frozen.beams.every((b:any)=>b.alpha>.5)).toBe(true);
  expect(frozen.flashes).toBeGreaterThan(0);
  expect(frozen.flashAxes).toHaveLength(2);expect(frozen.flashAxes.every((r:number)=>r>3)).toBe(true);
  await page.screenshot({ path: "artifacts/impact-v070.png" });
  await page.waitForTimeout(150);
  expect((await metrics(page)).quaternion).toEqual(frozen.quaternion);
  expect((await metrics(page)).beams).toEqual(frozen.beams);
  await page.evaluate(()=>(window as any).presentationCase('advance'));
  expect((await metrics(page)).beams).toEqual([]);
  await page.locator("#rapid").click();
  await page.evaluate(()=>(window as any).presentationCase('sample'));
  const rapid=await metrics(page);
  expect(rapid.beams).toHaveLength(4);
  expect(rapid.beams.every((b:any)=>frozen.beams.some((f:any)=>f.id===b.id))).toBe(true);
  expect((await metrics(page)).particles).toBeLessThanOrEqual(360);
  await page.locator("#pause").click();
  await expect.poll(async () => (await metrics(page)).particles).toBe(0);
  await page.locator('#capture').click();
  await page.locator('#medium').click();
  expect((await metrics(page)).beams.map((b:any)=>b.ink)).toEqual([false]);
});

test("最大配樂音量時重擊仍在前景，短暫壓低配樂後恢復且無削波", async ({ page }) => {
  await page.goto(fixture+(process.env.CI?'&audio-only':''));
  await page.locator("#bgm").click();
  await page.locator("#volume").fill("1");
  await expect.poll(async () => (await metrics(page)).playing).toBe("battle");
  await page.waitForTimeout(600);
  await page.locator("#heavy").click();
  await expect.poll(async () => (await metrics(page)).peakSfx).toBeGreaterThan(.03);
  await page.waitForTimeout(80);
  const hit = await metrics(page);expect(hit.renderProfile.audioOnly).toBe(!!process.env.CI);
  expect(hit.peakSfx).toBeGreaterThan(hit.musicAtPeak * 1.5);
  expect(hit.minDuck).toBeLessThan(.8);
  expect(hit.music).toBeLessThanOrEqual(.43);
  expect(hit.peakMix).toBeLessThan(.95);
  await expect.poll(async () => (await metrics(page)).duck).toBeGreaterThan(.97);
  await page.locator("#rapid").click();
  await page.waitForTimeout(150);
  expect((await metrics(page)).peakMix).toBeLessThan(.95);
  writeFileSync("artifacts/impact-audio-v070.json", JSON.stringify({ hit, rapid: await metrics(page) }, null, 2));
});

test("減少動態效果不震動或閃光，手機火花數量受控", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(fixture);
  await page.locator("#heavy").click();
  await page.waitForTimeout(80);
  const hit = await metrics(page);
  expect(hit.shake).toBe(0);
  expect(hit.flashes).toBe(0);
  expect(hit.particles).toBeLessThanOrEqual(8);
});
