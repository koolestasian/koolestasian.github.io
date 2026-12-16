// tests/fresh.py --writing starts Studio in an isolated copy with the owner's real stories.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {chromium} = require('playwright');
assert.equal(process.cwd(),process.env.TEST_COPY);
assert(process.cwd().startsWith(require('node:os').tmpdir()+path.sep));
const base = 'http://127.0.0.1:'+process.argv[2];
const visitor = 'http://127.0.0.1:'+(Number(process.argv[2])+1);
const slug = 'writing-test-gradient';
const read = name => fs.readFileSync(name,'utf8');
const sample = [
  '## {#results} Results', '',
  'Start with $x^2$ and [return to results](#results).', '',
  '| Input | Output |', '| --- | ---: |', '| 5 | 25 |', '',
  '~~~python', 'def square(x):', '    return x ** 2  # {{literal}} {#raw} $x$ <tag>', '~~~', '',
  '$$', '\\frac{d}{dx} x^2 = 2x', '$$', '',
  '> Check the slope.', '', '- Step one', '- Step two', '', '---', '',
  '<details><summary>Method</summary>Exact derivative</details>', '',
  '<svg viewBox="0 0 300 50" width="900" role="img" aria-label="Slope">',
  '<title>Slope</title><path d="M0 48 L300 2" stroke="currentColor" /></svg>', '',
  'Insert here'
].join('\n');

async function run(browser) {
  const p = await browser.newPage({viewport:{width:1360,height:900}});
  const v = await browser.newPage({reducedMotion:'reduce'});
  const errors = [];
  p.on('console',m=>{if (/Content Security Policy/i.test(m.text())) errors.push(m.text());});
  p.on('dialog',dialog=>dialog.accept());
  for (const page of [p,v]) page.on('pageerror',e=>errors.push(e.message));
  const btn = name => p.getByRole('button',{name,exact:true}).click();
  const body = p.locator('.cm-content');
  const frame = p.frameLocator('iframe');
  p.setDefaultTimeout(7500);
  await p.goto(base);
  assert.equal((await p.request.post(base+'/image',{data:{}})).status(),403);
  const invalid = await p.evaluate(async slug=>{
    const response = await fetch('/image',{method:'POST',headers:{'Content-Type':'application/json',
      'X-Editor':document.querySelector('meta[name=token]').content},
      body:JSON.stringify({slug,svg:true,data:btoa('<svg onload="alert(1)"/>')})});
    return response.status;
  },slug);
  assert.equal(invalid,400);
  for (const post of JSON.parse(read('content/site.json')).pages.filter(p=>p.kind==='post')) {
    await v.goto(visitor+'/'+post.slug+'.html');
    assert.equal(await v.innerText('.essay h1'),post.title);
    assert.equal(await v.locator('script[src^="https://"]').count(),0);
    if (post.slug === 'writing-pizza') {
      await v.click('.pie-choice button:last-child');
      assert.match(await v.innerText('.pie-result'),/1 \/ 36/);
    }
    const text = read('content/'+post.slug+'.story.txt');
    if (post.category === 'think') {
      assert.equal(await v.locator('.essay hr').count(),(text.match(/^---$/gm)||[]).length);
      assert.equal(await v.locator('.essay h2').count(),(text.match(/^## /gm)||[]).length);
    }
    console.log('Checked existing post',post.slug);
  }
  // An incomplete public figure should preview but fail to save. Keep the real copy intact.
  const model = await p.evaluate(async () => {
    const options = {method:'POST',headers:{'Content-Type':'application/json',
      'X-Editor':document.querySelector('meta[name=token]').content}};
    const call = async (path,body) => fetch(path,{...options,body:JSON.stringify(body)});
    const data = await (await call('/load',{})).json();
    const post = data.site.pages.find(post=>post.kind==='post');
    if (!post) return null;
    post.story += '\n\n![Describe the image](assets/work.webp)';
    const preview = await call('/preview',data);
    const saving = await call('/save',data);
    return [preview.status,saving.status,(await saving.json()).error];
  });
  if (model) {
    assert.deepEqual(model.slice(0,2),[200,400]);
    assert.match(model[2],/Describe the image/);
  }
  await btn('Writing');
  await btn('+ New post');
  await p.fill('[name=title]','Test gradient');
  await p.fill('[name=summary]','A technical post for testing.');
  await p.fill('[name=published]','2026-01-02');
  await btn('Code');
  await frame.locator('.language-python').waitFor();
  await body.press('Control+z');
  assert.equal(await body.textContent(),'');
  await body.focus();
  await p.keyboard.insertText(sample);
  await frame.locator('code.language-python .keyword').first().waitFor();
  assert(await p.locator('.cm-editor').evaluate(el=>getComputedStyle(el).display==='flex'));
  assert(!(await p.locator('.post-body input[type=file]').isVisible()));
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 16"><circle cx="8" cy="8" r="7" fill="#7254be"/></svg>';
  async function transfer(type, mime, data) {
    const response = p.waitForResponse(r=>r.url()===base+'/image');
    await body.evaluate((el,{type,mime,data})=>{
      const dt = new DataTransfer();
      dt.items.add(new File([Uint8Array.from(atob(data), c=>c.charCodeAt(0))], 'figure', {type:mime}));
      const rect = el.closest('.cm-scroller').getBoundingClientRect();
      el.dispatchEvent(type==='paste' ? new ClipboardEvent(type,{clipboardData:dt,bubbles:true,cancelable:true})
        : new DragEvent(type,{dataTransfer:dt,bubbles:true,cancelable:true,clientX:rect.x+20,clientY:rect.bottom-10}));
    },{type,mime,data});
    const res = await response;
    const result = await res.json();
    assert(res.ok(),result.error);
    await p.locator('main:not([inert])').waitFor();
    return result.url;
  }
  await body.press('Control+End');
  const photo = await transfer('paste','image/png',await v.evaluate(()=>{
    const canvas = document.createElement('canvas');
    canvas.width = 640; canvas.height = 100;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#7254be'; ctx.fillRect(0,0,640,100);
    return canvas.toDataURL().split(',')[1];
  }));
  await p.keyboard.insertText('Gradient chart');
  await body.press('Control+End');
  await body.press('ArrowLeft');
  await body.press('ArrowLeft');
  await p.keyboard.insertText('Figure 1. Gradient');
  await frame.locator('figcaption').waitFor();
  await body.press('Control+End');
  await body.press('Enter');
  await body.press('Enter');
  const vector = await transfer('drop','image/svg+xml',Buffer.from(svg).toString('base64'));
  await p.keyboard.insertText('A point');
  await frame.locator('figure img[alt="A point"]').waitFor();
  await p.fill('[name=slug]',slug+'-renamed');
  await frame.locator('figure img[src*="-renamed/"]').first().waitFor();
  await p.fill('[name=slug]',slug);
  await frame.locator('figure img[src="'+vector+'"]').waitFor();
  await p.locator('.post-body').evaluate(el=>el.scrollIntoView({block:'center'}));
  assert.equal(await p.evaluate(()=>window.scrollY),0,'only the editor pane should scroll');
  if (process.env.WRITING_SHOTS) {
    await p.screenshot({path:path.join(process.env.WRITING_SHOTS,'studio.png')});
  }
  const expected = await frame.locator('.essay .prose').innerHTML();
  await p.setViewportSize({width:390,height:844});
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Studio mobile overflow');
  await p.setViewportSize({width:1360,height:900});
  const assets = [photo,vector];
  const file = url => url.replace('assets/','content/media/');
  for (const url of assets) {
    assert(url.startsWith('assets/posts/'+slug+'/'));
    assert(!fs.existsSync(file(url)));
    assert.equal((await p.request.get(visitor+'/'+url)).status(),404);
  }
  async function save() {
    const response = p.waitForResponse(r=>r.url()===base+'/save');
    await btn('Save & preview');
    const result = await response;
    assert(result.ok(),(await result.json()).error);
    await p.locator('main:not([inert])').waitFor();
  }
  await save();
  assert(assets.every(url=>!fs.existsSync(file(url))));
  await btn('Include post');
  await save();
  for (const url of assets) assert.deepEqual(fs.readFileSync(file(url)),fs.readFileSync('dist/'+url));
  execFileSync('git',['add','-A']);
  execFileSync(process.env.PYTHON,['tests/fresh.py','--staged'],{stdio:'inherit'});
  await v.goto(visitor+'/'+slug+'.html');
  const rendered = await v.locator('.essay .prose').innerHTML();
  // Byline, related/older links and share controls are outside the Markdown body.
  const article = html=>html.slice(html.indexOf('<h2'),html.lastIndexOf('</figure>')+9);
  assert.equal(article(rendered),article(expected));
  for (const selector of ['#results','a[href="#results"]','table td','code.language-python .keyword',
    '.math.inline .katex','.math.block .katex-display','blockquote','ul li','hr','details summary',
    'svg[aria-label="Slope"] path','figure img[alt="Gradient chart"]','figcaption']) {
    assert(await v.locator('.essay '+selector).count(),selector);
  }
  assert.equal(await v.innerText('figcaption'),'Figure 1. Gradient');
  assert((await v.textContent('pre')).includes('{{literal}} {#raw} $x$ <tag>'));
  assert(read('dist/feed.xml').includes('Figure 1. Gradient'));
  for (const width of [1280,390,320]) {
    await v.setViewportSize({width,height:920});
    for (const night of [false,true]) {
      await v.evaluate(n=>document.documentElement.classList.toggle('night',n),night);
      await v.evaluate(()=>document.fonts.ready);
      assert(await v.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow at '+width);
      assert(await v.evaluate(()=>[...document.querySelectorAll('figure img')].every(i=>i.naturalWidth>0)));
      assert(await v.evaluate(()=>document.fonts.check('16px KaTeX_Main')));
      if (process.env.WRITING_SHOTS) await v.locator('article').screenshot({
        path:path.join(process.env.WRITING_SHOTS,width+'-'+(night?'night':'day')+'.png')});
    }
  }
  await p.getByRole('button',{name:/^Test gradient/}).click();
  await btn('Hide as draft');
  await save();
  assert(assets.every(url=>!fs.existsSync(file(url)) && !fs.existsSync('dist/'+url)));
  await btn('Undo save');
  await p.locator('main:not([inert])').waitFor();
  assert(assets.every(url=>fs.existsSync(file(url))));
  assert.deepEqual(errors,[]);
  console.log('Passed Markdown, preview parity, paste/drop, draft isolation, save, hide, undo and day/night at 3 widths.');
}
(async () => {
  const browser = await chromium.launch({channel:'chrome'});
  try { await run(browser); } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1});
