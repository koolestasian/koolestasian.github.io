// Run against a local preview. No real clipboard, analytics or external requests.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const base = process.env.PREVIEW || 'http://127.0.0.1:4175';
assert.equal(new URL(base).hostname, '127.0.0.1');
const url = base + '/writing-pizza.html';
const python = process.env.PYTHON || 'python';

(async () => {
  const browser = await chromium.launch({channel:'chrome'});
  try {
    const errors = [];
    for (const width of [320,390,1280]) {
      const page = await browser.newPage({viewport:{width,height:844},isMobile:width<500,
        hasTouch:width<500,reducedMotion:'reduce'});
      page.setDefaultTimeout(7000);
      page.on('pageerror', e => errors.push(e.message));
      await page.route('**/*', r => r.request().url().startsWith(base+'/') ? r.continue() : r.abort());
      await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {value:{
        writeText:async text=>{window.copied=text;}
      }}));
      await page.goto(url+'?source=test');
      const interact = selector => width<500 ? page.tap(selector) : page.click(selector);
      const state = async () => page.locator('.pie-result b,.pie-result .yes,.pie-result .no').allTextContents();
      const initial = ['37 / 924','Pass','1 / 1','Fail'];
      assert.deepEqual(await state(),initial);
      await interact('.pie-grid summary');
      assert.equal(await page.innerText('.pie-counts'),'1 better · 36 tied · 887 worse');
      await interact('#theme');
      await interact('.pie-choice button:last-child');
      assert.deepEqual(await state(),['1 / 924','Pass','1 / 36','Pass']);
      assert.match(await page.innerText('.pie-result'),/0\.167/);
      const seat = page.locator('.pie-seats button').first();
      await seat.press('Space');
      assert.equal(await seat.getAttribute('aria-pressed'),'false');
      const changed = await state();
      await interact('#pie-copy');
      const link = await page.evaluate(()=>window.copied);
      assert.equal(link,url+'#pizza-1-011101001000');
      await interact('#pie-reset');
      assert.deepEqual(await state(),initial);
      await interact('.pie-seats button');
      assert.equal((await state())[1],'Fail');
      await page.goto(link);
      await page.reload();
      assert.deepEqual(await state(), changed);
      assert.equal(await seat.getAttribute('aria-pressed'),'false');
      await interact('[data-copy-post]');
      assert.equal(await page.evaluate(()=>window.copied),url);
      await page.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw Error('denied');};});
      await interact('#pie-copy');
      assert.equal(await page.inputValue('#pizza input'),link);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      await page.goto(url+'#pizza-1-000000000000');
      await page.reload();
      assert.deepEqual(await state(),['924 / 924','Fail','36 / 36','Fail']);
      await page.close();
    }
    const plain = await browser.newPage({javaScriptEnabled:false});
    await plain.goto(url);
    assert.equal(await plain.isVisible('#pizza'),false);
    assert.match(await plain.innerText('article'),/37 \/ 924/);
    const script = await (await plain.request.get(base+'/pizza.py.txt')).body();
    assert.deepEqual(script,fs.readFileSync('src/pizza.py.txt'));
    const proof = execFileSync(python,['-'],{input:script,encoding:'utf8'});
    for (const s of ['0.140000','37/924','36/36','1/924','1/36']) assert(proof.includes(s));
    assert.deepEqual(errors,[]);
    console.log('Passed exact shuffles, controls, touch, keyboard, URL replay, clipboard refusal, no JS and Python.');
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});
