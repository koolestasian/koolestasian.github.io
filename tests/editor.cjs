// Launched only by tests/fresh.py --editor, in a disposable Git repository.
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {spawn,execFileSync} = require('node:child_process');
const {once} = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
assert.equal(process.cwd(),process.env.TEST_COPY);
assert(process.cwd().startsWith(require('node:os').tmpdir()+path.sep));
const python = process.env.PYTHON;
const read = file => fs.readFileSync(file,'utf8');
const git = (...args) => execFileSync('git',args,{encoding:'utf8'});
function verify() {
  git('add','-A');
  const names = git('ls-files').split('\n');
  assert(!names.some(name=>name.startsWith('.local/') || name.startsWith('dist/') || name.includes('original.jpg')));
  execFileSync(python,['tests/fresh.py','--staged'],{stdio:'inherit'});
}
async function run(browser, editor, visitor) {
  function checkVisitor() {
    execFileSync(process.execPath,['tests/site.cjs'],{stdio:'inherit',
      env:{...process.env,PREVIEW:new URL(visitor).origin,LIVE_SITE:'0'}});
  }
  const p = await browser.newPage();
  const errors = [];
  p.on('pageerror',err=>errors.push(err.message));
  p.on('dialog',d=>d.accept());
  p.setDefaultTimeout(5000);
  const btn = name => p.getByRole('button',{name,exact:typeof name==='string'}).click();
  const fill = (name,value)=>p.fill('[name="'+name+'"]',value);
  async function submit(fail=false) {
    const res = p.waitForResponse(r=>r.url()===editor+'save');
    await btn('Save & preview');
    const result = await res;
    const data = await result.json();
    assert.equal(result.ok(),!fail,data.error);
    await p.locator('main:not([inert])').waitFor();
    return data;
  }
  async function upload(file) {
    await p.locator('input[type=file]').setInputFiles(file);
    await p.locator('canvas').waitFor();
    await p.getByLabel('Zoom').fill('160');
    await p.getByLabel('Horizontal').fill('70');
    await p.getByLabel('Vertical').fill('25');
  }
  const before = read('content/site.json');
  const initial = JSON.parse(before);
  const old = await browser.newPage();
  await old.goto(editor);
  await old.getByText('Profile',{exact:true}).waitFor();
  await p.goto(editor);
  assert.equal((await p.request.get(editor+'content/site.json')).status(),404);
  assert.equal((await p.request.post(editor+'save',{data:{}})).status(),403);
  await btn('+ Add project');
  await fill('title','Small & Useful');
  await fill('summary','Testing <b>literal</b> & “quotes”.');
  await fill('link','javascript:void(0)');
  assert.match((await submit(true)).error,/https/);
  assert.equal(read('content/site.json'),before);
  await fill('link','https://example.org/demo?one=1&two=2');
  await p.getByLabel('Feature on Home').check();
  await submit();
  const v = await browser.newPage();
  await v.goto(visitor);
  await v.click('.primary');
  assert.equal(v.url(),visitor+'small-useful.html');
  assert.equal(await v.innerText('h1'),'Small & Useful');
  assert.equal(await v.innerText('.lede'),'Testing <b>literal</b> & “quotes”.');
  assert.equal(await v.getAttribute('.prose a','href'),'https://example.org/demo?one=1&two=2');
  await old.getByText('Profile',{exact:true}).click();
  await old.fill('[name=intro]','Older tab');
  await old.click('#save');
  await old.getByText(/Files changed/).waitFor();
  await old.close();
  await fill('story','## New results\n\nHere is [a link](https://example.org/).');
  await fill('linkLabel','Try it');
  await upload('src/assets/night.webp');
  await btn('← Projects');
  const position = initial.projects.length ? 1 : 0;
  if (position) await btn('Move Small & Useful down');
  await btn('Profile');
  await fill('intro','Intro changed once.');
  await fill('name','Editor (Test) Owner');
  await fill('email','public@example.org');
  await fill('about','First paragraph.\n\nSecond paragraph.');
  // Add a JPEG comment to an in-memory screenshot. Neither name nor metadata should survive.
  const jpeg = await v.screenshot({type:'jpeg'});
  const marker = Buffer.from('metadata-private-test');
  const buffer = Buffer.concat([jpeg.subarray(0,2),Buffer.from([255,254,0,marker.length+2]),marker,jpeg.subarray(2)]);
  await upload({name:'original.jpg',mimeType:'image/jpeg',buffer});
  await fill('portraitAlt','Temporary test image');
  await btn('Site');
  await fill('contactNav','Connect');
  await submit();
  const media = fs.readdirSync('content/media');
  const originalCovers = new Set(initial.projects.map(p=>p.cover).filter(Boolean));
  const saved = JSON.parse(read('content/site.json'));
  assert.equal(media.length,new Set([...originalCovers,saved.portrait,saved.projects[position].cover]).size);
  for (const file of media) assert(!fs.readFileSync('content/media/'+file).includes(marker));
  await v.goto(visitor);
  assert.equal(await v.innerText('.hero p'),'Intro changed once.');
  assert.equal(await v.innerText('.address a'),'public@example.org');
  assert.equal(await v.innerText('nav a:last-of-type'),'Connect');
  assert.equal(await v.locator('.portrait').evaluate(i=>i.naturalWidth),640);
  assert.equal(await v.locator('.project').nth(position).getAttribute('href'),'small-useful.html');
  await v.click('.primary');
  assert.equal(await v.innerText('.prose h2'),'New results');
  assert.equal(await v.locator('img.cover').evaluate(i=>i.naturalWidth),1215);
  if (position) assert.equal(await v.innerText('.next strong'),(initial.projects[1] || initial.projects[0]).title);
  else assert.equal(await v.locator('.next').count(),0);
  verify();
  checkVisitor();
  await btn('Profile');
  await btn('Remove image');
  await btn('Projects');
  await btn(/^Small & Useful/);
  await btn('Hide as draft');
  await submit();
  assert.equal((await v.goto(visitor+'small-useful.html')).status(),404);
  await v.goto(visitor);
  assert.equal(await v.getAttribute('.primary','href'),'#work');
  assert.equal(await v.locator('.portrait').count(),0);
  assert.equal(fs.readdirSync('content/media').length,originalCovers.size);
  assert(!read('content/site.json').includes('Small & Useful'));
  assert(!fs.existsSync('content/small-useful.story.txt'));
  verify();
  await btn(/^Small & Useful/);
  await btn('Restore project');
  await submit();
  await v.goto(visitor);
  assert.equal(await v.getAttribute('.primary','href'),'small-useful.html');
  await btn(/^Small & Useful/);
  await btn('Remove project');
  await submit();
  assert.equal((await v.goto(visitor+'small-useful.html')).status(),404);
  await btn('Undo save');
  await p.locator('.pick').filter({hasText:'Small & Useful'}).waitFor();
  assert.equal((await v.goto(visitor+'small-useful.html')).status(),200);
  if (initial.projects.some(project=>project.slug==='teamsim')) {
    await p.locator('label select').selectOption('teamsim');
    await submit();
    const order = JSON.parse(read('content/site.json')).projects;
    await p.locator('.pick').nth(order.findIndex(p=>p.slug==='teamsim')).click();
    await btn('Hide as draft');
    await submit();
    for (const filename of ['teamsim.html','budget.json','budget_probe.py.txt','replay.js']) {
      assert.equal((await v.goto(visitor+filename)).status(),404,filename);
    }
    await v.goto(visitor);
    assert.equal(await v.getAttribute('.primary','href'),'#work');
    assert.equal(await v.locator('a[href*="teamsim"]').count(),0);
    verify();
    checkVisitor();
  }
  await btn('Projects');
  while (await p.locator('label select option').count()>1) {
    await p.locator('.pick').first().click();
    await btn('Hide as draft');
  }
  await submit();
  await v.goto(visitor);
  assert.equal(await v.locator('.project').count(),0);
  assert.equal(await v.getAttribute('.primary','href'),'#work');
  verify();
  checkVisitor();
  assert.deepEqual(errors,[]);
  console.log('Passed editor lifecycle, privacy, stale edits, validation, image crops, feature fallback, direct links and undo');
}

(async()=>{
  const proc = spawn(python,['edit.py','--no-open','--port','44264'],{stdio:['ignore','pipe','inherit']});
  let browser;
  try {
    const started = await Promise.race([
      once(proc.stdout,'data').then(([data])=>data),
      once(proc,'exit').then(()=>{ throw Error('Could not start test editor on port 44264.'); })
    ]);
    browser = await chromium.launch({channel:'chrome'});
    const [,editor,,visitor] = started.toString().split(/\s+/);
    await run(browser,editor,visitor);
  } finally {
    proc.kill();
    await browser?.close();
  }
})().catch(e=>{console.error(e);process.exitCode=1});
