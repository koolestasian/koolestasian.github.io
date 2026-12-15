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
// The flow adds a project to Home, which fits six. Make room in this disposable copy if Home is full.
// The Writing and Pages steps start from a site without posts or pages, so drop real ones from the copy too.
{
  const seed = JSON.parse(read('content/site.json'));
  const onHome = seed.projects.filter(p=>p.listed !== false && p.direct);
  let edited = false;
  if (seed.projects.filter(p=>p.listed !== false).length >= 6 && onHome.length) {
    onHome.at(-1).listed = false;
    edited = true;
  }
  for (const page of seed.pages || []) {
    fs.rmSync('content/'+page.slug+'.story.txt',{force:true});
    if (page.card) fs.rmSync('content/media/'+page.card,{force:true});
    if (page.cover) fs.rmSync('content/media/'+page.cover,{force:true});
    edited = true;
  }
  if (fs.existsSync('content/media/posts')) {
    for (const entry of fs.readdirSync('content/media/posts',{withFileTypes:true,recursive:true}))
      if (entry.isFile()) fs.unlinkSync(path.join(entry.parentPath,entry.name));
  }
  seed.pages = [];
  if (edited) {
    fs.writeFileSync('content/site.json',JSON.stringify(seed,null,2)+'\n');
    execFileSync(python,['build.py'],{stdio:'ignore'});
  }
}
const crops = () => fs.readdirSync('content/media').filter(name=>name.endsWith('.crop.webp'));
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
    await p.locator('.upload input[type=file]').first().setInputFiles(file);  // The cover or portrait, not the share card.
    await p.locator('canvas').waitFor();
    await p.getByLabel('Zoom').fill('160');
    await p.getByLabel('Horizontal').fill('70');
    await p.getByLabel('Vertical').fill('25');
  }
  const before = read('content/site.json');
  const initial = JSON.parse(before);
  const siteOrigin = initial.seo?.domain ? 'https://'+initial.seo.domain.trim().toLowerCase()+'/' : 'https://koolestasian.github.io/';
  const old = await browser.newPage();
  await old.goto(editor);
  await old.getByRole('button',{name:'Home',exact:true}).waitFor();
  await p.goto(editor);
  assert.equal((await p.request.get(editor+'content/site.json')).status(),404);
  assert.equal((await p.request.post(editor+'save',{data:{}})).status(),403);
  await btn('Projects');
  await btn('+ Add project');
  await p.selectOption('[name=target]','home');
  await fill('title','Small & Useful');
  await fill('summary','Testing <b>literal</b> & “quotes”.');
  await fill('link','javascript:void(0)');
  await btn('Include project');
  await btn(/^Small & Useful/);
  assert.match((await submit(true)).error,/https/);
  assert.equal(read('content/site.json'),before);
  await fill('link','https://example.org/demo?one=1&two=2');
  await p.getByLabel('Lead Home with this project').check();
  await submit();
  const v = await browser.newPage();
  await v.goto(visitor);
  await v.click('.primary');
  assert.equal(v.url(),visitor+'small-useful.html');
  assert.equal(await v.innerText('h1'),'Small & Useful');
  assert.equal(await v.innerText('.lede'),'Testing <b>literal</b> & “quotes”.');
  assert.equal(await v.getAttribute('.prose a','href'),'https://example.org/demo?one=1&two=2');
  await old.getByRole('button',{name:'Home',exact:true}).click();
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
  await btn('Home');
  await fill('intro','Intro changed once.');
  await btn('Profile');
  await fill('name','Editor (Test) Owner');
  assert(await p.locator('[name=email]').evaluate(el=>el.readOnly));
  await fill('about','First paragraph.\n\nSecond paragraph.');
  // Add a JPEG comment to an in-memory screenshot. Neither name nor metadata should survive.
  const jpeg = await v.screenshot({type:'jpeg'});
  const marker = Buffer.from('metadata-private-test');
  const buffer = Buffer.concat([jpeg.subarray(0,2),Buffer.from([255,254,0,marker.length+2]),marker,jpeg.subarray(2)]);
  await upload({name:'original.jpg',mimeType:'image/jpeg',buffer});
  await fill('portraitAlt','Temporary test image');
  await btn('Site');
  await p.getByText('Labels and accessibility').click();
  await fill('contactNav','Connect');
  // Search and sharing: a verification code reaches Home, and a new role redraws the Home share card.
  const search = p.locator('details',{has:p.locator('summary',{hasText:'Search, sharing and AI assistants'})});
  await search.locator('summary').click();
  await search.locator('[name=google]').fill('studio-test-token-123');
  await search.locator('[name=role]').fill('A role written in the studio test.');
  const oldCard = initial.seo?.card;
  await submit();
  const media = crops();
  const originalCovers = new Set(initial.projects.map(p=>p.cover).filter(Boolean));
  const saved = JSON.parse(read('content/site.json'));
  assert.equal(saved.seo.google,'studio-test-token-123');
  assert(saved.seo.card && saved.seo.card !== oldCard && fs.existsSync('content/media/'+saved.seo.card));
  assert.match(saved.seo.cardKey,/^[0-9a-f]{16}$/);
  assert.equal(media.length,new Set([...originalCovers,saved.portrait,saved.projects[position].cover]).size);
  for (const file of fs.readdirSync('content/media',{withFileTypes:true}))
    if (file.isFile()) assert(!fs.readFileSync('content/media/'+file.name).includes(marker));
  await v.goto(visitor);
  assert.equal(await v.innerText('.hero p'),'Intro changed once.');
  assert.equal(await v.innerText('.address a'),initial.email);
  assert.equal(await v.innerText('nav > a:last-of-type'),'Connect');
  assert.equal(await v.getAttribute('meta[name=google-site-verification]','content'),'studio-test-token-123');
  assert.equal(await v.getAttribute('meta[property="og:image"]','content'),siteOrigin+'assets/'+saved.seo.card);
  await v.locator('.portrait').scrollIntoViewIfNeeded();
  await v.locator('.portrait').evaluate(i=>i.decode());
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
  assert.equal(crops().length,originalCovers.size);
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
  // Keep the sixth project off Home while preserving its story URL.
  await btn(/^Small & Useful/);
  await p.selectOption('[name=target]','off');
  await submit();
  await v.goto(visitor);
  assert.equal(await v.locator('.project[href="small-useful.html"]').count(),0);
  assert.equal((await v.goto(visitor+'small-useful.html')).status(),200);
  await btn('Projects');

  // New links, pins, profiles and stories stay private until explicitly included.
  await btn('+ Add project');
  await fill('title','An example repository');
  await fill('summary','A direct project link.');
  await fill('link','https://example.org/project');
  await p.getByText('Repository and evidence',{exact:true}).click();
  await fill('repository','private-source');
  await fill('commit','0'.repeat(40));
  await submit();
  assert(!read('content/site.json').includes('An example repository'));
  assert(!read('content/evidence.json').includes('private-source'));
  await btn('Include project');
  await submit();
  await v.goto(visitor);
  assert.equal(await v.locator('.project[href="https://example.org/project"]').count(),1);
  assert.equal((await v.goto(visitor+'an-example-repository.html')).status(),404);
  assert(read('content/evidence.json').includes('private-source'));
  await btn(/^An example repository/);
  await btn('Hide as draft');
  await submit();
  assert(!read('content/evidence.json').includes('private-source'));
  await btn('Profile');
  await btn('+ Hugging Face');
  let profile = p.locator('#panel details[open]').last();
  assert(await profile.getByLabel('Show publicly').isDisabled());
  await submit();
  // An unconfigured profile never reaches public files or the page.
  assert(!read('content/site.json').includes('"huggingface"'));
  assert(JSON.parse(read('.local/profiles.json')).some(([,item])=>item.icon==='huggingface' && !item.url));
  await v.goto(visitor);
  assert.equal(await v.locator('use[href="#huggingface"]').count(),0);
  await btn('+ Google Scholar');
  profile = p.locator('#panel details[open]').last();
  await profile.locator('[name=url]').fill('https://example.org/unshared');
  await profile.getByText(/not a Google Scholar address/).waitFor();
  await profile.locator('[name=url]').fill('https://scholar.google.com/citations?user=unshared');
  await submit();
  assert(!read('content/site.json').includes('unshared'));
  await p.locator('summary').filter({hasText:'Google Scholar'}).click();
  profile = p.locator('#panel details[open]').last();
  await profile.getByLabel('Show publicly').check();
  // Move past the original profiles and the private Hugging Face profile added above.
  for (let i = 0; i < initial.profiles.length + 1; i++) await btn('Move Google Scholar up');
  await submit();
  await v.goto(visitor);
  assert.equal(await v.locator('.actions a:not(.primary)').first().getAttribute('href'),'https://scholar.google.com/citations?user=unshared');
  await btn('Undo save');
  await p.locator('main:not([inert])').waitFor();
  assert(!read('content/site.json').includes('unshared'));

  await btn('Writing');
  await btn('+ New post');
  await fill('title','Draft evidence note');
  await fill('summary','A synthetic test.');
  await fill('story','A private paragraph. [Read more](https://example.org/)');
  await fill('published','2026-02-01');
  await upload('src/assets/study.webp');
  await submit();
  const path = 'writing-draft-evidence-note.html';
  const privateText = 'A private paragraph.';
  assert(!read('content/site.json').includes('Draft evidence note'));
  assert(!fs.existsSync('dist/'+path));
  assert(!fs.existsSync('dist/writing.html'));
  const mediaNames = fs.readdirSync('content/media');
  await btn('Preview edits');
  const frame = p.frameLocator('iframe');
  await frame.getByText(/A private paragraph/).waitFor();
  const draftURL = await p.getAttribute('#open','href');
  assert(draftURL.includes('/draft-'));
  assert.equal(await p.innerText('#destination'),siteOrigin+path);
  assert.equal((await v.goto(visitor+path)).status(),404);
  assert.deepEqual(mediaNames,fs.readdirSync('content/media'));
  assert.equal((await p.request.get(visitor+await frame.locator('img.cover').getAttribute('src'))).status(),404);
  await btn('Phone');
  await btn('Night');
  await frame.locator('html.night').waitFor();
  await btn('Night');
  await btn('Phone');
  await btn('Include post');
  await submit();
  assert.equal((await p.request.get(draftURL)).status(),404);
  await v.goto(visitor+'writing.html');
  assert((await v.innerText('.post')).includes('Draft evidence note'));
  assert(read('dist/'+path).includes(privateText));
  verify();
  await btn(/^Draft evidence note/);
  assert(await p.locator('[name=slug]').evaluate(el=>el.readOnly));
  await btn('Hide as draft');
  await submit();
  assert(!fs.existsSync('dist/'+path));
  assert(!fs.existsSync('dist/writing.html'));
  assert(!fs.existsSync('content/writing-draft-evidence-note.story.txt'));
  assert.deepEqual(mediaNames,fs.readdirSync('content/media'));
  verify();
  for (const name of git('ls-files').split('\n').filter(name=>name && !name.startsWith('tests/')))
    assert(!fs.readFileSync(name).includes(privateText),name+' holds draft text');

  // Several posts, a long title, a duplicate URL and a link to a project that is later hidden.
  const longTitle = 'A deliberately long synthetic title that keeps going so the archive, byline and phone layout must wrap it';
  for (const [title,date,related] of [['Second synthetic post','2026-03-01',true],[longTitle,'2026-04-01',false],['Second synthetic post','2026-04-02',false]]) {
    await btn('Writing');
    await btn('+ New post');
    await fill('title',title);
    await fill('summary','Synthetic summary.');
    await fill('story','Synthetic body text.');
    await fill('published',date);
    if (related) {
      await fill('updated','2026-03-09');
      await p.getByText('Related projects',{exact:true}).click();
      await p.getByLabel('Small & Useful').check();
    }
    await btn('Include post');
  }
  await p.locator('#message').filter({hasText:'Choose a unique URL name'}).waitFor();
  await btn('Remove post');
  await submit();
  await v.goto(visitor);
  // Latest names the newest dated item, and the page hides it once it is no longer recent.
  assert((await v.innerText('.latest')).includes(longTitle));
  assert.equal(await v.locator('.latest').isHidden(),Date.now() > Date.parse('2026-04-01') + 91*864e5);
  await v.goto(visitor+'writing.html');
  assert.deepEqual(await v.locator('.post h2').allInnerTexts(),[longTitle,'Second synthetic post']);
  assert.equal(await v.evaluate(()=>document.documentElement.scrollWidth),await v.evaluate(()=>innerWidth));
  await v.goto(visitor+'writing-second-synthetic-post.html');
  assert.equal(await v.locator('time[datetime="2026-03-09"]').count(),1);
  assert.equal(await v.locator('.related a[href="small-useful.html"]').count(),1);
  await v.goto(visitor+'small-useful.html');
  assert.equal(await v.locator('.related a[href="writing-second-synthetic-post.html"]').count(),1);
  // Categories: added in Studio, chosen per post, filtered on the Blog by an ID that survives a rename.
  await btn('Writing');
  await fill('newCategory','Essays');
  await btn('+ Add category');
  assert.equal(await p.inputValue('[name=category]'),'Essays');
  await btn(/^Second synthetic post/);
  await p.selectOption('[name=category]','essays');
  await btn('Writing');
  await btn(new RegExp('^'+longTitle.slice(0,20)));
  await fill('newCategory','Field notes');
  await p.press('[name=newCategory]','Enter');
  assert.equal(await p.inputValue('[name=category]'),'field-notes');
  await submit();
  assert.deepEqual(JSON.parse(read('content/site.json')).categories,[{id:'essays',name:'Essays'},{id:'field-notes',name:'Field notes'}]);
  await v.goto(visitor+'writing.html');
  assert.deepEqual(await v.locator('.topics a').allTextContents(),['All 2','Essays 1','Field notes 1']);
  await v.click('.topics a[data-topic=essays]');
  assert(v.url().endsWith('writing.html#topic-essays'),v.url());
  assert.deepEqual(await v.locator('.post:visible h2').allInnerTexts(),['Second synthetic post']);
  await v.click('.topics a[data-topic=""]');
  assert.equal(await v.locator('.post:visible').count(),2);
  await v.goto(visitor+'writing.html#topic-field-notes');
  assert.deepEqual(await v.locator('.post:visible h2').allInnerTexts(),[longTitle]);
  assert.equal(await v.getAttribute('.topics [aria-current]','data-topic'),'field-notes');
  await btn('Writing');
  await p.locator('[name=category]').first().fill('Long essays');
  await submit();
  await v.goto(visitor+'writing-second-synthetic-post.html');
  assert.equal(await v.locator('.byline a[href="writing.html#topic-essays"]').innerText(),'Long essays');
  await btn('Writing');
  await p.getByRole('button',{name:/^Remove category/}).first().click();
  await submit();
  const sorted = JSON.parse(read('content/site.json'));
  assert.deepEqual(sorted.categories,[{id:'field-notes',name:'Field notes'}]);
  assert(!sorted.pages.some(x=>x.category === 'essays'));
  await v.goto(visitor+'writing.html');
  assert.deepEqual(await v.locator('.topics a').allTextContents(),['All 2','Field notes 1']);
  await btn('Projects');
  await btn(/^Small & Useful/);
  await btn('Hide as draft');
  await submit();
  await v.goto(visitor+'writing-second-synthetic-post.html');
  assert.equal(await v.locator('a[href*="small-useful"]').count(),0);
  assert(!read('content/site.json').includes('small-useful'));
  await btn(/^Small & Useful/);
  await btn('Restore project');
  await submit();
  await v.goto(visitor+'writing-second-synthetic-post.html');
  assert.equal(await v.locator('.related a[href="small-useful.html"]').count(),1);
  verify();
  await btn('Writing');
  for (const title of [longTitle,'Second synthetic post']) {
    await btn(new RegExp('^'+title.slice(0,20)));
    await btn('Hide as draft');
  }
  await submit();
  assert(!fs.existsSync('dist/writing.html'));

  await btn('Pages');
  await btn('+ Draft About');
  assert.equal(await p.inputValue('[name=story]'),JSON.parse(read('content/site.json')).about);
  await fill('summary','A local example.');
  await fill('story','A synthetic body for testing the About page.');
  await btn('Include page');
  await btn('+ Draft Philosophy');
  await p.getByLabel('Give Philosophy a separate page').uncheck();
  await fill('summary','An example decision.');
  await fill('story','More synthetic prose for this test.');
  await btn('Include page');
  await submit();
  assert(read('dist/about.html').includes('id="philosophy"'));
  assert(!fs.existsSync('dist/philosophy.html'));
  await btn(/^Philosophy/);
  await p.getByLabel('Give Philosophy a separate page').check();
  await submit();
  assert(read('dist/philosophy.html').includes('More synthetic prose'));
  await btn('Hide as draft');
  await btn(/^About me/);
  await btn('Hide as draft');
  await submit();
  assert(!fs.existsSync('dist/about.html'));
  assert(!fs.existsSync('dist/philosophy.html'));
  console.log('Passed unlisting, direct links, private sources, profiles, post preview, images, page navigation and removal');

  // Live preview: unsaved edits appear beside the form, keep the scroll position and touch no files.
  const savedSite = read('content/site.json');
  await btn('Home');
  await fill('intro','A live preview check before any save.');
  const live = p.frameLocator('iframe');
  await live.getByText('A live preview check before any save.').waitFor();
  assert((await p.getAttribute('#open','href')).includes('/draft-'));
  assert.equal(await p.innerText('#preview-state'),'Live preview · Private until you save');
  const shown = p.frames().find(f=>f.url().includes('/draft-'));
  await shown.evaluate(()=>scrollTo({top:900,behavior:'instant'}));
  await p.waitForTimeout(400);
  await fill('intro','A second live check that keeps the scroll position.');
  await live.getByText('A second live check').waitFor();
  assert(await p.frames().find(f=>f.url().includes('/draft-')).evaluate(()=>scrollY) > 800);
  await fill('intro','');
  await p.locator('#preview-state.danger').filter({hasText:/^Preview paused/}).waitFor();
  assert.equal(read('content/site.json'),savedSite);
  assert(!read('dist/index.html').includes('live preview check'));
  await btn('Discard edits');
  await p.locator('main:not([inert])').waitFor();
  assert(!(await p.getAttribute('#open','href')).includes('/draft-'));

  // Dropping an image on an image field crops it like a chosen file; other drops are ignored.
  await btn('Profile');
  const image = fs.readFileSync('src/assets/study.webp').toString('base64');
  const drop = async (target,type) => {
    const data = await p.evaluateHandle(([b64,type])=>{
      const d = new DataTransfer();
      d.items.add(new File([Uint8Array.from(atob(b64),c=>c.charCodeAt(0))],'drop',{type}));
      return d;
    },[image,type]);
    await target.dispatchEvent('dragover',{dataTransfer:data});
    await target.dispatchEvent('drop',{dataTransfer:data});
  };
  const portrait = p.locator('#panel div:has(> .row > .upload)').first();
  await drop(portrait,'application/pdf');
  await p.getByText('Drop a JPEG, PNG or WebP image.').waitFor();
  await drop(portrait,'image/webp');
  await portrait.locator('canvas').waitFor();
  await live.locator('img.portrait').waitFor();
  await btn('Discard edits');
  await p.locator('main:not([inert])').waitFor();

  // Drag a project below the next one; the saved order follows, and Undo restores it.
  await btn('Projects');
  const names = async () => p.locator('[data-drag=projects] .pick > span:not(.thumb)').evaluateAll(s=>s.map(e=>e.firstChild.textContent));
  const startOrder = await names();
  if (startOrder.length > 1) {
    const from = await p.locator('[data-drag=projects] .grip').first().boundingBox();
    const to = await p.locator('[data-drag=projects]').nth(1).boundingBox();
    await p.mouse.move(from.x+from.width/2,from.y+from.height/2);
    await p.mouse.down();
    await p.mouse.move(from.x+from.width/2,to.y+to.height*0.8,{steps:8});
    await p.mouse.up();
    assert.deepEqual(await names(),[startOrder[1],startOrder[0],...startOrder.slice(2)]);
    await submit();
    assert.deepEqual(JSON.parse(read('content/site.json')).projects.slice(0,2).map(x=>x.title),[startOrder[1],startOrder[0]]);
    await btn('Undo save');
    await p.locator('main:not([inert])').waitFor();
    assert.equal(read('content/site.json'),savedSite);
  }
  await btn('Profile');
  assert.equal(await p.locator('[data-drag=profiles] summary .grip').count(),await p.locator('[data-drag=profiles]').count());
  console.log('Passed live preview with kept scroll, paused preview on errors, image drop and drag reordering');
  await btn('Projects');
  if (initial.projects.some(project=>project.slug==='teamsim')) {
    // Lead with a section chosen from stable IDs, undo it, then lead with the project.
    await btn('Home');
    await p.selectOption('[name=lead]','teamsim#grader');
    await submit();
    await v.goto(visitor);
    assert.equal(await v.getAttribute('.primary','href'),'teamsim.html#grader');
    await btn('Undo save');
    await p.locator('main:not([inert])').waitFor();
    await v.goto(visitor);
    assert.equal(await v.getAttribute('.primary','href'),'#work');
    await p.selectOption('[name=lead]','teamsim#');
    await submit();
    await btn('Projects');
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
  while (await p.locator('.line button[aria-label^="Move "]').count()) {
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

// Undo snapshots saved by the previous Studio, before pages and profiles existed.
const LEGACY = `
import copy, json, sys
sys.argv = ["edit.py"]
import edit
raw = json.load(open("content/site.json", encoding="utf-8"))
for key in ("pages", "profiles"):
    raw.pop(key)
raw["linkedin"] = "https://www.linkedin.com/in/example/"
json.dump(raw, open("content/site.json", "w", encoding="utf-8"), indent=2, ensure_ascii=False)
old = edit.state()
for key in ("pages", "profiles", "evidence"):
    old["site"].pop(key)
old["site"]["labels"] = raw["labels"]
before = copy.deepcopy(old)
before["site"]["intro"] = "Legacy intro"
json.dump([{"before": before, "after": edit.revision(old)}], open(".local/undo.json", "w", encoding="utf-8"))
`;
async function start(port) {
  const proc = spawn(python,['edit.py','--no-open','--port',String(port)],{stdio:['ignore','pipe','inherit']});
  const started = await Promise.race([
    once(proc.stdout,'data').then(([data])=>data),
    once(proc,'exit').then(()=>{ throw Error('Could not start test editor on port '+port+'.'); })
  ]);
  const [,editor,,visitor] = started.toString().split(/\s+/);
  return {proc,editor,visitor};
}
async function legacy(browser) {
  fs.rmSync('.local/profiles.json',{force:true});
  execFileSync(python,['-c',LEGACY]);
  const {proc,editor,visitor} = await start(44266);
  try {
    const p = await browser.newPage();
    p.on('dialog',d=>d.accept());
    await p.goto(editor);
    const undo = p.getByRole('button',{name:'Undo save'});
    await undo.and(p.locator(':enabled')).waitFor({timeout:5000});
    const undone = p.waitForResponse(r=>r.url()===editor+'undo');
    await undo.click();
    const result = await undone;
    assert(result.ok(),(await result.json()).error);
    await p.locator('main:not([inert])').waitFor();
    const saved = JSON.parse(read('content/site.json'));
    assert.equal(saved.intro,'Legacy intro');
    assert.deepEqual(saved.pages,[]);
    assert(saved.profiles.some(item=>item.url==='https://www.linkedin.com/in/example/'));
    assert(!fs.existsSync('.local/undo.json'));
    const v = await browser.newPage();
    await v.goto(visitor);
    assert.equal(await v.innerText('.hero p'),'Legacy intro');
    // A snapshot that no longer matches is kept privately, never applied or lost.
    const stale = JSON.stringify([{before:{site:saved,hidden:[]},after:'0'.repeat(64)}]);
    fs.writeFileSync('.local/undo.json',stale);
    await p.reload();
    await p.getByRole('button',{name:'Home',exact:true}).click();
    await p.fill('[name=intro]','After the upgrade.');
    const saving = p.waitForResponse(r=>r.url()===editor+'save');
    await p.getByRole('button',{name:'Save & preview'}).click();
    assert((await saving).ok());
    await p.locator('main:not([inert])').waitFor();
    const backups = fs.readdirSync('.local').filter(name=>/^undo-[0-9a-f]{16}\.json$/.test(name));
    assert.equal(backups.length,1);
    assert.equal(read('.local/'+backups[0]),stale);
    assert.equal(JSON.parse(read('.local/undo.json')).length,1);
    verify();
    console.log('Passed legacy undo snapshots and private backup of a stale history');
  } finally {
    proc.kill();
  }
}

(async()=>{
  let browser, proc;
  try {
    const first = await start(44264);
    proc = first.proc;
    browser = await chromium.launch({channel:'chrome'});
    await run(browser,first.editor,first.visitor);
    proc.kill();
    await once(proc,'exit');
    await legacy(browser);
  } finally {
    proc?.kill();
    await browser?.close();
  }
})().catch(e=>{console.error(e);process.exitCode=1});
