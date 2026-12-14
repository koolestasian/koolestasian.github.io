// Run against the same local preview as tests/site.cjs.
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const origin = process.env.PREVIEW || 'http://127.0.0.1:4175';

async function audit(browser) {
  const page = await browser.newPage({reducedMotion:'reduce'});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', res => { if (res.status() >= 400) errors.push(res.url()); });
  await page.goto(origin);
  await page.evaluate(() => document.fonts.ready);
  const sizes = [[320,568],[390,844],[812,375],[1024,425],[768,1024],[1366,768],
    [1920,1080],[2560,1080],[3440,1440],[5120,940],[5120,1440]];
  for (const dark of [false,true]) {
    if (dark) await page.click('#theme');
    for (const [width,height] of sizes) {
      await page.setViewportSize({width,height});
      const layout = await page.evaluate(() => {
        const rect = selector => document.querySelector(selector).getBoundingClientRect();
        const city = rect('.overlook');
        const friend = rect('.friend');
        return {
          width:document.documentElement.scrollWidth,
          sceneWidth:city.width, waterfront:city.bottom, work:rect('#work').top,
          accessible:!!document.elementFromPoint(friend.x+friend.width/2,friend.y+friend.height/2)?.closest('.friend'),
          running:document.querySelector('.overlook').getAnimations({subtree:true}).length
        };
      });
      assert.equal(layout.width,width);
      assert.equal(layout.running,0);
      assert(layout.sceneWidth <= 1983);
      assert(Math.abs(layout.waterfront-layout.work) < 1);
      if (width >= 1920) {
        assert(layout.work < height, JSON.stringify(layout));
        assert(layout.accessible);
      }
    }
  }
  assert(await page.locator('.motion').isHidden());
  await page.click('.friend');
  assert.equal(await page.locator('.particle').count(),0);
  await page.setViewportSize({width:1440,height:900});
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.click('.motion');
  await page.reload();
  assert(await page.locator('html.night body.still').count());
  const ferry = () => page.locator('.ferry').evaluate(el => getComputedStyle(el).animationPlayState);
  assert.equal(await ferry(),'paused');
  await page.click('.motion');
  assert.equal(await ferry(),'running');
  await page.focus('.friend');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.particle', {state:'attached'});
  await page.waitForSelector('.particle', {state:'detached', timeout:5000});
  await page.locator('header nav a').first().click();
  await page.waitForTimeout(950);
  if (await page.locator('.overlook').evaluate(el => el.getBoundingClientRect().bottom < 28))
    assert.equal(await ferry(),'paused');
  assert.deepEqual(errors,[]);
  console.log('Passed both scenes at 11 viewport sizes, reduced motion, keyboard signal, pause and preference persistence.');
}

(async () => {
  const browser = await chromium.launch({channel:'chrome'});
  try { await audit(browser); } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });

