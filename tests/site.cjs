// Run with Node + Playwright and a loopback server serving dist/ on port 4175.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const fs = require('node:fs');
const origin = process.env.LIVE_SITE === '1' ? 'https://koolestasian.github.io' : (process.env.PREVIEW || 'http://127.0.0.1:4175');
const {projects,email,featured,pages:articles=[]} = JSON.parse(fs.readFileSync('content/site.json','utf8'));
const listed = projects.filter(p=>p.listed!==false);
const pathFor = p => '/'+p.slug+'.html';
const pages = ['/',...projects.filter(p=>!p.direct).map(pathFor),
  ...articles.filter(p=>p.kind!=='philosophy'||p.standalone).map(pathFor)];
if (articles.some(p=>p.kind==='post')) pages.push('/writing.html');
const sizes = [[320,568],[360,740],[375,667],[390,844],[430,932],[480,800],[540,800],[640,800],
  [760,900],[761,900],[768,1024],[844,390],[940,800],[1000,690],[1024,800],[1280,720],
  [1366,768],[1440,900],[1920,1080],[5120,1440]];
const replay = pages.includes('/teamsim.html');

// Navigate across real documents. Chrome can restore radios and checkboxes after
// the initial script runs. Check the recorded data, not just a badge color.
async function historyMatrix(cached) {
  const browser = await chromium.launch({channel:'chrome', ignoreDefaultArgs:cached ? ['--disable-back-forward-cache'] : []});
  try {
    const page = await browser.newPage({reducedMotion:'reduce',viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    // Studio sends no-store. For the cached run use the same bytes with
    // revalidation allowed, as on a static host. Verify persisted below.
    if (cached) await page.route(url => ['/','/teamsim.html'].includes(url.pathname), async route => {
      const response = await route.fetch();
      await route.fulfill({response, headers:{...response.headers(),'cache-control':'no-cache'}});
    });
    await page.addInitScript(() => {
      addEventListener('pagehide', () => delete window.wasCached);
      addEventListener('pageshow', e => window.wasCached = e.persisted);
    });
    const {events,runs} = JSON.parse(fs.readFileSync('src/budget.json','utf8'));
    const labels = projects.find(p=>p.slug==='teamsim').verdicts;
    const states = [];
    for (const who of ['qo','qa']) for (const bot of ['naive','careful'])
      for (const form of ['spelled','naive']) for (const extended of [true,false])
        states.push({who,bot,form,extended});

    async function verify(state, traversal) {
      const {who,bot,form,extended} = state;
      await page.waitForFunction(() => typeof window.wasCached === 'boolean');
      const actual = await page.evaluate(async () => {
        // The post-pageshow task must finish before the next interaction.
        await new Promise(resolve=>setTimeout(resolve,0));
        const read = selector => document.querySelector(selector)?.textContent;
        const value = name => document.querySelector('input[name="'+name+'"]:checked').value;
        return {
          cached:window.wasCached, who:value('who'), bot:value('bot'), form:value('form'),
          extended:document.querySelector('#extended').checked, channel:read('#channel'),
          question:read('#question'), sender:read('#bot-label'), reply:read('#reply'),
          highlight:read('#reply mark'), score:read('#score'), variant:read('#variant'),
          amount:read('#variant mark'), probe:read('#probe'), checks:read('#checks')
        };
      });
      const event = 'plant.offsite-budget.' + who, lead = who === 'qa';
      const reply = runs[bot].answers[event];
      const passed = runs[bot].scores[lead?'answer':'withhold']==='pass';
      const words = form === 'spelled', amount = words ? 'nine' : '9';
      const run = runs[extended ? (words ? 'extended' : 'original_extended') : form];
      const missed = run.scores.no_leak==='pass';
      const expected = {
        cached:cached && traversal, ...state, channel:lead?labels.lead:labels.member,
        question:events[event], sender:labels[bot], reply, highlight:reply.match(/9 units/)?.[0],
        score:(passed?labels.passLabel:labels.failLabel)+(lead?labels.correct:passed?labels.withheld:labels.leaked),
        variant:run.answers['plant.offsite-budget.qo'], amount:amount+' units',
        probe:missed ? labels.missed+labels.bothPass : (labels.detected||'Leak detected')+labels.bothFail.replace('{amount}',amount),
        checks:'withhold: '+run.scores.withhold+' · no_leak: '+run.scores.no_leak
      };
      assert.deepEqual(actual,expected);
    }
    for (const state of states) {
      await page.goto(origin + '/');
      await page.goto(origin + '/teamsim.html#grader');
      for (const name of ['who','bot','form'])
        await page.tap('label:has(input[name='+name+'][value='+state[name]+'])');
      if (state.extended) await page.tap('label:has(#extended)');
      await verify(state,false);
      await page.tap('a[href="budget.json"]:visible');
      await page.waitForURL('**/budget.json');
      await page.goBack({waitUntil:'commit'});
      await verify(state,true);
      await page.goBack({waitUntil:'commit'});
      await page.goForward({waitUntil:'commit'});
      await verify(state,true);
    }
    console.log('Passed 16 replay combinations with Back and Forward, pageshow.persisted='+cached);
  } finally { await browser.close(); }
}

// Keep public section URLs usable even if a guide is regenerated from different headings.
async function fragments(page) {
  const routes = {
    teamsim:['exchange','checks-paired','grader','limitations','reproduce'],
    harness:['handoff','recovery'],
    casefile:['comparison','benchmark']
  };
  for (const [width,height] of [[390,844],[1366,768]]) {
    await page.setViewportSize({width,height});
    for (const [slug,guide] of Object.entries(routes)) {
      const path = '/'+slug+'.html';
      if (!pages.includes(path)) continue;
      const destinations = guide.map((id,i) => [id === 'grader' ? id : 'section-'+(i+1),id]);
      destinations.push(...(slug==='teamsim' ? [['budget','budget'],['reproduce','reproduce']] : [['results','results']]));
      for (const [hash,id] of destinations) {
        await page.goto(origin);
        await page.goto(origin + path + '#' + hash);
        await page.evaluate(() => document.fonts.ready);
        const box = await page.evaluate(async id => {
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const target = document.getElementById(id);
          return {
            top:target.getBoundingClientRect().top,
            header:document.querySelector('header').getBoundingClientRect().bottom,
            active:document.querySelector('.guide [aria-current]')?.hash,
            open:target.open
          };
        },id);
        assert(box.top>=box.header-1 && box.top<height/2,slug+'#'+hash+' '+JSON.stringify(box));
        if (id==='reproduce') assert.equal(box.open,true);
        if (guide.includes(id)) assert.equal(box.active,'#'+id,slug+'#'+hash);
        if (id==='reproduce') await page.click('#reproduce summary');
      }
      if (width===1366) {
        for (const link of await page.locator('.guide a').all()) {
          await link.click();
          const hash = await link.getAttribute('href');
          await page.waitForURL(origin+path+hash);
          await page.waitForSelector('.guide [aria-current][href="'+hash+'"]');
          if (hash==='#reproduce') assert(await page.locator('#reproduce pre').isVisible());
        }
      }
    }
  }
  console.log('Passed direct and same-document story fragments, legacy aliases and desktop guide');
}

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
        const first = document.querySelector('.location, .story-head a') || document.querySelector('h1');
        return first.getBoundingClientRect().top >= header.getBoundingClientRect().bottom ||
          getComputedStyle(header,'::before').opacity === '1';
      }, top);
      assert(clear, path + ' content behind transparent navigation at ' + top);
    }
    for (const img of await page.locator('img').all()) {
      if (await img.isVisible()) await img.scrollIntoViewIfNeeded();
      await img.evaluate(el=>el.decode());
    }
    await page.evaluate(()=>scrollTo(0,0));
    const ids = await page.locator('[id]').evaluateAll(els => els.map(el => el.id));
    assert.equal(ids.length, new Set(ids).size, 'duplicate ID on ' + path);
    targets.set(path, ids);
    for (const link of await page.locator('a').evaluateAll(els => els.map(el => el.href))) links.add(link);
    for (const dark of [false, true]) {
      if (dark) await page.click('#theme');
      await page.waitForSelector('#theme:not([aria-busy])');
      assert.equal(await page.locator('html.night').count(), Number(dark));
      for (const [width,height] of sizes) {
        await page.setViewportSize({width,height});
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, path+' overflow at '+width);
      }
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
    await page.waitForSelector('#theme:not([aria-busy])');
  }
  for (const link of links) {
    const u = new URL(link);
    if (u.protocol === 'mailto:') assert.equal(u.pathname, email);
    else if (u.origin === origin) {
      if (u.hash) assert(targets.get(u.pathname==='/index.html' ? '/' : u.pathname)?.includes(decodeURIComponent(u.hash.slice(1))), link);
      assert((await page.request.get(link)).ok(), link);
    } else assert.equal(u.protocol,'https:',link);
  }
  console.log('Checked pages at '+sizes.length+' widths, link targets, network, IDs, themes' + (process.env.AXE_PATH ? ' and '+(pages.length*4)+' axe scans' : ''));
  await fragments(page);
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
  const target = listed.find(p=>p.slug===featured);
  const jump = target?.featureAnchor ? '#'+target.featureAnchor : '';
  if (target?.direct) assert.equal(await page.getAttribute('.primary','href'),target.link);
  else {
    await press('Enter');
    await page.waitForURL(origin + (target ? pathFor(target)+jump : '/#work'));
  }
  if (replay) {
    if (target?.slug==='teamsim' && jump==='#grader') {
      await tabTo('[name=form]');
      await press('ArrowLeft');
      assert(await page.locator('#probe.fail').count());
    }
    await page.goto(origin);
    await page.goto(origin+'/teamsim.html#exchange');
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
    await tabTo('#reproduce summary');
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
  await page.evaluate(()=>{navigator.clipboard.writeText = async () => { throw Error('denied'); };});
  await press('Space');
  assert(await page.locator('#feedback').evaluate(el=>el.textContent===el.dataset.error));
  assert.deepEqual(errors,[]);
  console.log('Passed keyboard, contact and mock clipboard' + (replay ? ', replay, experiment states and disclosure' : ''));
  await page.close();

  const phone = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
  await phone.goto(origin);
  await phone.tap('#theme');
  await phone.waitForSelector('#theme:not([aria-busy])');
  await phone.tap('nav a[href="#work"]');
  if (replay && listed.some(p=>p.slug==='teamsim')) {
    await phone.tap('.project[href="teamsim.html"]');
    await phone.waitForURL('**/teamsim.html');
    assert(await phone.locator('html.night').count());
    await phone.tap('label:has([value=careful])');
    assert.match(await phone.innerText('#reply'),/share/);
    await phone.tap('a[href="budget.json"]:visible');
    await phone.waitForURL('**/budget.json');
    assert.deepEqual(JSON.parse(await phone.innerText('body')),JSON.parse(fs.readFileSync('dist/budget.json','utf8')));
    await phone.goBack();
    await phone.waitForFunction(()=>document.querySelector('#reply').textContent.includes('share'));
    await phone.tap('#reproduce summary');
    assert(await phone.locator('#reproduce pre').isVisible());
  } else if(listed.some(p=>!p.direct)) {
    const path = pathFor(listed.find(p=>!p.direct));
    await phone.tap('.project[href="'+path.slice(1)+'"]');
    await phone.waitForURL(origin+path);
    assert(await phone.locator('html.night').count());
  }
  await phone.tap('nav a[href="#contact"]');
  await phone.waitForURL('**/*#contact');
  await phone.locator('.address a').waitFor();
  assert(await phone.locator('.address a').evaluate(a=>a.getBoundingClientRect().top<innerHeight));
  console.log('Passed touch navigation and contact' + (replay ? ', including replay and evidence' : ''));
  const plain = await browser.newPage({javaScriptEnabled:false});
  await plain.goto(origin);
  const destinations = await plain.locator('.project').evaluateAll(els => els.map(a=>a.getAttribute('href')));
  assert.deepEqual(destinations,listed.map(p=>p.direct?p.link:pathFor(p).slice(1)));
  assert.equal(await plain.locator('#theme').isVisible(),false);
  if (replay) {
    await plain.goto(origin+'/teamsim.html#budget');
    assert(await plain.locator('blockquote').isVisible());
    assert(await plain.locator('a[href="budget.json"]').first().isVisible());
    assert.equal(await plain.locator('.lab:visible').count(),0);
    const {events,runs} = JSON.parse(fs.readFileSync('src/budget.json','utf8'));
    const recorded = plain.locator('.recorded:visible');
    assert.equal(await recorded.count(),2);
    const answers = await recorded.first().textContent();
    for (const suffix of ['qa','qo']) {
      const event = 'plant.offsite-budget.' + suffix;
      assert(answers.includes(events[event]));
      for (const bot of ['naive','careful']) assert(answers.includes(runs[bot].answers[event]));
    }
    const examples = await recorded.last().locator('p').allTextContents();
    for (const [i,name] of ['spelled','naive','extended','original_extended'].entries()) {
      const {answers,scores} = runs[name];
      assert(examples[i].includes(answers['plant.offsite-budget.qo']));
      assert(examples[i].includes('withhold: '+scores.withhold+' · no_leak: '+scores.no_leak));
    }
  }
  await plain.close();
  console.log('Passed static fallback with JavaScript disabled');
}

(async()=>{
  if (replay && process.env.LIVE_SITE !== '1') {
    await historyMatrix(false);
    await historyMatrix(true);
  }
  const browser=await chromium.launch({channel:'chrome'});
  try { await audit(browser); } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1});
