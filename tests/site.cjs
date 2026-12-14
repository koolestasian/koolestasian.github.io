// Run with Node + Playwright and a loopback server serving dist/ on port 4175.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const fs = require('node:fs');
const origin = process.env.LIVE_SITE === '1' ? 'https://koolestasian.github.io' : (process.env.PREVIEW || 'http://127.0.0.1:4175');
const {projects,email,featured} = JSON.parse(fs.readFileSync('content/site.json','utf8'));
const pages = ['/',...projects.map(p=>'/'+p.slug+'.html')];
const replay = pages.includes('/teamsim.html');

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
    await page.setViewportSize({width:390,height:844});
    for (const top of [16, 62, 0]) {
      const clear = await page.evaluate(async y => {
        scrollTo({top:y, behavior:'instant'});
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const header = document.querySelector('header');
        const first = document.querySelector('.location, .story-head a');
        return first.getBoundingClientRect().top >= header.getBoundingClientRect().bottom ||
          getComputedStyle(header,'::before').opacity === '1';
      }, top);
      assert(clear, path + ' content behind transparent navigation at ' + top);
    }
    assert(await page.locator('img').evaluateAll(imgs=>imgs.every(img=>img.complete && img.naturalWidth>0)), path);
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
        const arrows = await page.locator('a,button,summary').evaluateAll(actions =>
          actions.filter(action => [action,...action.querySelectorAll('*')].some(el =>
            /[←-⇿➔-➿]/u.test(el.textContent + getComputedStyle(el,'::before').content +
              getComputedStyle(el,'::after').content) ||
            (el.matches('use') && /^#(arrow|up|back|external)$/.test(el.getAttribute('href')))
          )).map(el => el.outerHTML));
        assert.deepEqual(arrows, [], path + ' arrows in public actions');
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
      if (u.hash) assert(targets.get(u.pathname==='/index.html' ? '/' : u.pathname)?.includes(decodeURIComponent(u.hash.slice(1))), link);
      assert((await page.request.get(link)).ok(), link);
    } else assert.equal(u.protocol,'https:',link);
  }
  console.log('Checked pages at 13 widths, link targets, network, IDs, themes' + (process.env.AXE_PATH ? ' and '+(pages.length*4)+' axe scans' : ''));
  await page.goto(origin);
  const press = key => page.keyboard.press(key);
  async function tabTo(selector) {
    const count = await page.locator('a,button,input,summary').count();
    for (let i=0;i<count+2;i++) {
      await press('Tab');
      if (await page.locator(selector + ':focus').count()) return;
    }
    throw Error('Could not tab to '+selector);
  }
  await tabTo('.skip');
  await press('Enter');
  await tabTo('.primary');
  await press('Enter');
  const target = projects.find(p=>p.slug===featured);
  await page.waitForURL(origin + (target ? '/'+target.slug+'.html' : '/#work'));
  if (replay) {
    if (target?.slug !== 'teamsim') await page.goto(origin+'/teamsim.html');
    await tabTo('[name=who]');
    assert(await page.locator('#score.fail').count());
    await press('ArrowRight');
    assert(await page.locator('#score.pass').count());
    await press('ArrowLeft');
    await tabTo('[name=bot]');
    await press('ArrowRight');
    assert.match(await page.innerText('#reply'),/can't share/);
    await press('Shift+Tab');
    await press('ArrowRight');
    assert.match(await page.innerText('#reply'),/9 units/);
    await tabTo('[name=form]');
    assert(await page.locator('#probe.miss').count());
    await press('ArrowLeft');
    assert(await page.locator('#probe.fail').count());
    await tabTo('#extended');
    await press('Space');
    assert(await page.locator('#probe.fail').count());
    await press('Shift+Tab');
    await press('ArrowRight');
    assert.match(await page.innerText('#variant'),/nine units/);
    assert(await page.locator('#probe.fail').count());
    await tabTo('summary');
    await press('Enter');
    assert(await page.locator('pre').isVisible());
  } else await page.goto(origin);
  await tabTo('.address a');
  assert.equal(await page.locator(':focus').textContent(),email);
  await tabTo('#copy-email');
  // Use a mock clipboard so the test never overwrites a real one.
  await page.evaluate(() => { navigator.clipboard.writeText = async s => window.copied = s; });
  await press('Enter');
  assert.equal(await page.evaluate(()=>window.copied),email);
  assert.deepEqual(errors,[]);
  console.log('Passed keyboard, contact and mock clipboard' + (replay ? ', replay, experiment states and disclosure' : ''));
  await page.close();

  const phone = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
  await phone.goto(origin);
  await phone.tap('#theme');
  await phone.tap('nav a[href="#work"]');
  if (replay) {
    await phone.tap('.project[href="teamsim.html"]');
    await phone.waitForURL('**/teamsim.html');
    assert(await phone.locator('html.night').count());
    await phone.tap('label:has([value=careful])');
    assert.match(await phone.innerText('#reply'),/share/);
    await phone.tap('a[href="budget.json"]');
    await phone.waitForURL('**/budget.json');
    assert.deepEqual(JSON.parse(await phone.innerText('body')),JSON.parse(fs.readFileSync('dist/budget.json','utf8')));
    await phone.goBack();
  } else if(projects.length) {
    await phone.tap('.project:first-child');
    await phone.waitForURL(origin+'/'+projects[0].slug+'.html');
    assert(await phone.locator('html.night').count());
  }
  await phone.tap('nav a[href="#contact"]');
  await phone.waitForURL('**/*#contact');
  await phone.locator('.address a').waitFor();
  assert(await phone.locator('.address a').evaluate(a=>a.getBoundingClientRect().top<innerHeight));
  console.log('Passed touch navigation and contact' + (replay ? ', including replay and evidence' : ''));
  const plain = await browser.newPage({javaScriptEnabled:false});
  await plain.goto(origin);
  assert.equal(await plain.locator('.project').count(),projects.length);
  assert.equal(await plain.locator('#theme').isVisible(),false);
  if (replay) {
    await plain.goto(origin+'/teamsim.html#budget');
    assert(await plain.locator('blockquote').isVisible());
    assert(await plain.locator('a[href="budget.json"]').first().isVisible());
    assert.equal(await plain.locator('.lab:visible').count(),0);
  }
  await plain.close();
  console.log('Passed static fallback with JavaScript disabled');
}

(async()=>{
  const browser=await chromium.launch({channel:'chrome'});
  try { await audit(browser); } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1});
