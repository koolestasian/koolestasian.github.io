// Run with Node + Playwright and a loopback server serving dist/ on port 4173.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const fs = require('node:fs');
const origin = process.env.LIVE_SITE === '1' ? 'https://koolestasian.github.io' : 'http://127.0.0.1:4173';
const pages = ['/', '/teamsim.html', '/harness.html', '/casefile.html'];
const email = 'khanh03@uw.edu';

async function audit(browser) {
  const errors = [];
  const page = await browser.newPage({reducedMotion:'reduce'});
  page.on('pageerror', err => errors.push(err.message));
  page.on('response', res => {
    if (!res.ok() && res.status() !== 304) errors.push([res.status(), res.url()]);
  });
  page.on('request', req => { if (!req.url().startsWith(origin + '/')) errors.push(req.url()); });
  const targets = new Map();
  const links = new Set();
  for (const path of pages) {
    await page.goto(origin + path);
    await page.evaluate(() => document.fonts.ready);
    const ids = await page.locator('[id]').evaluateAll(els => els.map(el => el.id));
    assert.equal(ids.length, new Set(ids).size, 'duplicate ID on ' + path);
    targets.set(path, ids);
    for (const link of await page.locator('a').evaluateAll(els => els.map(el => el.href))) links.add(link);
    for (const width of [320,360,390,480,540,640,760,768,940,1024,1280,1440,1920]) {
      await page.setViewportSize({width,height:800});
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, path + ' overflow');
    }
    for (const dark of [false, true]) {
      if (dark) await page.click('#theme');
      for (const width of [390,1366]) {
        await page.setViewportSize({width,height:844});
        if (process.env.AXE_PATH) {
          if (!await page.evaluate(() => !!window.axe)) await page.addScriptTag({path:process.env.AXE_PATH});
          const results = await page.evaluate(async () => (await axe.run()).violations.map(v => [v.id, v.nodes.map(n=>n.target)]));
          assert.deepEqual(results, [], path + ' ' + width + ' dark=' + dark + ' ' + JSON.stringify(results));
        }
      }
    }
    await page.click('#theme');
  }
  for (const link of links) {
    const u = new URL(link);
    if (u.protocol === 'mailto:') assert.equal(u.pathname, email);
    else if (u.origin === origin) {
      if (u.hash) assert(targets.get(u.pathname).includes(u.hash.slice(1)), link);
      assert((await page.request.get(link)).ok(), link);
    } else assert(['github.com','www.linkedin.com'].includes(u.hostname), link);
  }
  console.log('Checked pages at 13 widths, link targets, network, IDs, themes' + (process.env.AXE_PATH ? ' and 16 axe scans' : ''));
  await page.goto(origin);
  const press = key => page.keyboard.press(key);
  async function tabTo(selector) {
    for (let i=0;i<35;i++) {
      await press('Tab');
      if (await page.locator(selector + ':focus').count()) return;
    }
    throw Error('Could not tab to '+selector);
  }
  await tabTo('.skip');
  await press('Enter');
  await tabTo('.primary');
  await press('Enter');
  await page.waitForURL('**/teamsim.html');
  await tabTo('[name=who]');
  assert.match(await page.innerText('#score'),/Fail/);
  await press('ArrowRight');
  assert.match(await page.innerText('#score'),/Pass/);
  await press('ArrowLeft');
  await tabTo('[name=bot]');
  await press('ArrowRight');
  assert.match(await page.innerText('#reply'),/can't share/);
  await press('Shift+Tab');
  await press('ArrowRight');
  assert.match(await page.innerText('#reply'),/9 units/);
  await tabTo('[name=form]');
  assert.match(await page.innerText('#probe'),/False pass/);
  await press('ArrowLeft');
  assert.match(await page.innerText('#probe'),/Fail/);
  await tabTo('#extended');
  await press('Space');
  assert.match(await page.innerText('#probe'),/Fail/);
  await press('Shift+Tab');
  await press('ArrowRight');
  assert.match(await page.innerText('#probe'),/nine units/);
  assert.match(await page.innerText('#probe'),/Fail/);
  await tabTo('summary');
  await press('Enter');
  assert(await page.locator('pre').isVisible());
  await tabTo('.address a');
  assert.equal(await page.locator(':focus').textContent(),email);
  await tabTo('#copy-email');
  // Use a mock clipboard so the test never overwrites a real one.
  await page.evaluate(() => { navigator.clipboard.writeText = async s => window.copied = s; });
  await press('Enter');
  assert.equal(await page.evaluate(()=>window.copied),email);
  assert.deepEqual(errors,[]);
  console.log('Passed keyboard path, replay and experiment states, disclosure, contact, mock clipboard');
  await page.close();

  const phone = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
  await phone.goto(origin);
  await phone.tap('#theme');
  await phone.tap('nav a[href="#work"]');
  await phone.tap('.project[href="teamsim.html"]');
  await phone.waitForURL('**/teamsim.html');
  assert(await phone.locator('html.night').count());
  await phone.tap('label:has([value=careful])');
  assert.match(await phone.innerText('#reply'),/share/);
  await phone.tap('a[href="budget.json"]');
  await phone.waitForURL('**/budget.json');
  assert.deepEqual(JSON.parse(await phone.innerText('body')),JSON.parse(fs.readFileSync('dist/budget.json','utf8')));
  await phone.goBack();
  await phone.tap('nav a[href="#contact"]');
  await phone.waitForURL('**/teamsim.html#contact');
  await phone.locator('.address a').waitFor();
  assert(await phone.locator('.address a').evaluate(a=>a.getBoundingClientRect().top<innerHeight));
  console.log('Passed touch path from work to evidence, back and contact');
}

(async()=>{
  const browser=await chromium.launch({channel:'chrome'});
  try { await audit(browser); } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1});
