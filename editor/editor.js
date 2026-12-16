const $ = selector => document.querySelector(selector);
const panel = $('#panel'), frame = $('iframe'), origin = new URL(frame.src).origin;
let model, site, dirty = false, section = 'Home', editing, pending = false;
const el = (tag, text, className) => {
  const item = document.createElement(tag);
  if (text) item.textContent = text;
  if (className) item.className = className;
  return item;
};
function button(label, action, style) {
  const b = el('button', label, style);
  b.onclick = action;
  return b;
}
function message(text = '') {
  $('#message').textContent = text;
  $('#message').hidden = !text;
  if (text) {
    $('.tools').scrollTop = 0;
    $('#message').scrollIntoView({block:'center'});
  }
}
function changed() {
  dirty = true;
  message();
  $('#status').textContent = 'Unsaved edits';
  $('#save').disabled = false;
  $('#undo').disabled = false;
  $('#undo').textContent = 'Discard edits';
  $('#publish').disabled = true;
  $('#publish').title = 'Save your edits first';
  schedulePreview();
}
window.onbeforeunload = event => {
  if (dirty) {event.preventDefault(); event.returnValue = true;}
};

const entries = () => [...site.projects,...site.pages];
const allItems = () => [...entries(),...model.hidden];
const privateItem = item => model.hidden.includes(item);
const isPage = item => Boolean(item.kind);
const pagePath = item => {
  if (!item || !item.slug) return '/';
  if (item.direct) return '/#work';
  if (item.kind === 'philosophy' && !item.standalone) return '/about.html#philosophy';
  return '/' + item.slug + '.html';
};
const urlLabel = item => item?.direct ? item.link || 'Direct link' : pagePath(item);
let night = false, previewPath = '/', previewPrefix = '', seen = {path:'', y:0};
const fileOf = path => (path.split('#')[0] || '/').replace(/\/index\.html$/,'/');
function renderPreview(keep = false) {
  const select = $('#page');
  select.querySelector('[data-draft]')?.remove();
  if (editing && privateItem(editing) && editing.kind === 'post' && editing.slug) {
    const option = new Option('Draft · '+editing.title,pagePath(editing));
    option.dataset.draft = '';
    select.add(option);
  }
  select.value = previewPath;
  const [file, anchor] = previewPath.split('#');
  // A live refresh of the same page returns to where the visitor had scrolled.
  const y = keep && seen.path === fileOf(previewPath) ? seen.y : 0;
  const query = '?theme=' + (night ? 'night' : 'day') + '&preview=' + Date.now() + (y ? '&y=' + y : '');
  frame.src = origin + previewPrefix + file + query + (anchor && !y ? '#' + anchor : '');
  $('#open').href = origin + previewPrefix + previewPath;
  $('#open').textContent = previewPrefix ? 'Open preview ↗' : 'Open site ↗';
  $('#destination').textContent = new URL(previewPath,model.origin).href;
  previewState(previewPrefix ? 'Live preview · Private until you save' : 'Saved site · Saving never publishes');
}
function previewState(text, problem = false) {
  $('#preview-state').textContent = text;
  $('#preview-state').classList.toggle('danger',problem);
}
function showPage(path) {
  const select = $('#page');
  select.value = path;
  if (!select.value) select.value = '/';
  previewPath = select.value;
  // Unsaved edits: rebuild, since a private preview expires 15 minutes after the last one.
  if (previewPrefix) schedulePreview(0); else renderPreview();
}
// The preview reports its page and scroll position (see REPORTER in edit.py).
addEventListener('message', e => {
  if (e.origin !== origin || e.source !== frame.contentWindow || !['page','scroll'].includes(e.data?.studio)) return;
  const path = String(e.data.path).replace(/^\/draft-[\w-]+/,'').replace(/\/index\.html$/,'/') || '/';
  seen = {path, y:Math.max(0,Math.min(1e7,Math.round(+e.data.y || 0)))};
  if (path !== fileOf(previewPath)) {
    // The visitor followed a link inside the preview: refresh that page from now on.
    previewPath = path;
    $('#page').value = path;
    $('#destination').textContent = new URL(path,model.origin).href;
  }
});
// Live preview: every edit rebuilds the site in memory, a moment after typing stops.
let previewTimer, previewing = false, again = false, generation = 0;
function schedulePreview(delay = 350) {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(livePreview,delay);
}
function draftModel(item) {
  const draft = structuredClone(model);
  if (item && model.hidden.includes(item)) {
    const copy = draft.hidden[model.hidden.indexOf(item)];
    if (item.kind === 'philosophy' && !item.standalone && !site.pages.some(p=>p.kind === 'about')) {
      const about = draft.hidden.find(p=>p.kind === 'about');
      if (!about) throw Error('Start an About page before previewing Philosophy.');
      include(draft,about);
    }
    if (copy.kind === 'post') {
      copy.published ||= new Date().toISOString().slice(0,10);
      copy.summary ||= copy.title;
    }
    include(draft,copy);
  }
  return draft;
}
async function livePreview() {
  if (!model || pending) return;
  if (previewing) {again = true; return;}
  previewing = true;
  const started = generation;
  try {
    previewState('Updating preview…');
    const {prefix} = await call('preview',draftModel(editing));
    if (started !== generation) return;  // A save or reload replaced the model meanwhile.
    previewPrefix = prefix.slice(0,-1);
    renderPreview(true);
  } catch(e) {
    if (started === generation) previewState('Preview paused · ' + e.message, true);
  } finally {
    previewing = false;
    if (again) {again = false; schedulePreview(0);}
  }
}
function pages() {
  const select = $('#page');
  select.replaceChildren();
  const options = [['Home','/'],['Work','/#work'],['About','/#about'],['Contact','/#contact']]
    .filter(([,url]) => url !== '/#about' || site.aboutOnHome !== false);
  for (const p of entries()) {
    if (p.direct) continue;
    if (p.kind === 'post' && !options.some(([,url]) => url === '/writing.html'))
      options.push(['Writing','/writing.html']);
    options.push([p.title,pagePath(p)]);
    if (p.slug === site.featured && p.featureAnchor)
      options.push([p.title + ' · featured section',pagePath(p) + '#' + p.featureAnchor]);
  }
  for (const [label,path] of options) select.add(new Option(label,path));
}
$('#page').onchange = e => showPage(e.target.value);
$('#night').onclick = () => {
  night = !night;
  $('#night').setAttribute('aria-pressed',night);
  if (previewPrefix) schedulePreview(0); else renderPreview(true);
};
async function previewEdit(item) {
  previewPath = pagePath(item);
  $('#page').value = previewPath;
  seen = {path:'', y:0};
  clearTimeout(previewTimer);
  await livePreview();
  if (matchMedia('(max-width:850px)').matches) $('.viewer').scrollIntoView();
}
const box = $('.frame');
function fit() {
  const width = box.classList.contains('mobile') || editing?.kind === 'post'
    ? box.clientWidth : Math.max(1280,box.clientWidth);
  const scale = box.clientWidth / width;
  frame.style.width = width + 'px';
  frame.style.height = Math.ceil(box.clientHeight / scale) + 'px';
  frame.style.transform = 'scale(' + scale + ')';
}
new ResizeObserver(fit).observe(box);
$('#phone').onclick = () => {
  $('#phone').setAttribute('aria-pressed',box.classList.toggle('mobile'));
  fit();
};

async function request(route) {
  if (pending) return;
  pending = true;
  $('main').inert = true;
  message();
  try {
    if (route === 'save' && site.timezone) {
      try { new Intl.DateTimeFormat('en',{timeZone:site.timezone}); }
      catch { throw Error('Profile · Check your time zone or leave it empty to hide the clock.'); }
    }
    if (route === 'save') {
      $('#status').textContent = 'Drawing share cards…';
      await refreshCards();
    }
    const res = await fetch('/' + route, {method:'POST', headers:{
      'Content-Type':'application/json','X-Editor':$('meta[name=token]').content
    },body:JSON.stringify(route === 'save' ? model : {revision:model?.revision})});
    if (res.status === 403) throw Error('Portfolio studio restarted. Copy any unsaved text, then reload this page.');
    const data = await res.json();
    if (!res.ok) throw Error(data.error);
    const slug = route === 'save' && editing?.slug;
    const path = $('#page').value || '/';
    model = data;
    site = model.site;
    savedSlugs = entries().map(p=>p.slug);
    publishedStories = site.projects.filter(p=>!p.direct).map(p=>p.slug);
    for (const p of model.hidden) {
      if (p.locked) {
        savedSlugs.push(p.slug);
        if (!p.kind && !p.direct) publishedStories.push(p.slug);
      }
    }
    editing = allItems().find(p => p.slug === slug);
    dirty = false;
    generation++;
    clearTimeout(previewTimer);
    previewPrefix = '';
    $('#status').textContent = route === 'save' ? 'Saved locally' : 'Local only';
    $('#save').disabled = true;
    $('#undo').disabled = !model.undo;
    $('#undo').textContent = 'Undo save';
    pages();
    showPage(editing && !privateItem(editing) ? pagePath(editing) : path);
    if (editing?.kind === 'post' && privateItem(editing)) {
      previewPath = pagePath(editing);
      schedulePreview(0);
    }
    draw();
  } catch (e) {
    message(e.message);
  } finally {
    pending = false;
    $('main').inert = false;
    refreshPublish();
  }
}

// Publish: commits content/ only, after the same clean-build check as the README, then pushes main.
async function call(route, body = {}) {
  const res = await fetch('/' + route, {method:'POST', headers:{
    'Content-Type':'application/json','X-Editor':$('meta[name=token]').content
  },body:JSON.stringify(body)});
  if (res.status === 403) throw Error('Portfolio studio restarted. Copy any unsaved text, then reload this page.');
  const data = await res.json();
  if (!res.ok) throw Error(data.error);
  return data;
}
let waiting = null, publishing = false;
async function refreshPublish() {
  const b = $('#publish');
  try {
    waiting = await call('changes');
    const count = waiting.files.length;
    b.disabled = dirty || publishing || !(count || waiting.ahead);
    b.textContent = count ? 'Publish · ' + count : waiting.ahead ? 'Publish' : 'Live ✓';
    b.title = dirty ? 'Save your edits first' : count || waiting.ahead ? 'Send your saved changes to the live site'
      : 'The live site has your last save';
  } catch (e) {
    waiting = null;
    b.disabled = true;
    b.textContent = 'Publish';
    b.title = e.message;
  }
}
function describe(file) {
  const name = file.path.replace(/^content\//,'');
  const verb = {A:'New',D:'Removed','?':'New'}[file.status] || 'Changed';
  if (name === 'site.json') return verb + ' · profile, site settings and project list';
  if (name === 'evidence.json') return verb + ' · evidence links';
  if (name.startsWith('media/')) return verb + ' · image';
  const story = name.match(/^(.+)\.story\.txt$/);
  if (story) {
    const p = allItems().find(p => p.slug === story[1]);
    return verb + ' · ' + (p?.title || story[1]) + ' story';
  }
  return verb + ' · ' + name;
}
const dialog = $('#publisher');
dialog.oncancel = e => { if (publishing) e.preventDefault(); };
$('#publish-cancel').onclick = () => dialog.close();
$('#publish').onclick = async () => {
  if (dirty) return message('Save your edits first, then publish.');
  await refreshPublish();
  if (!waiting) return message($('#publish').title);
  $('#publish-files').replaceChildren(...waiting.files.map(f => el('li',describe(f))));
  if (waiting.ahead)
    $('#publish-files').append(el('li',(waiting.files.length ? 'Also ' : '') + waiting.ahead +
      (waiting.ahead > 1 ? ' commits' : ' commit') + ' on this computer that GitHub does not have yet'));
  $('#publish-intro').textContent = 'These saved changes go to GitHub, which updates your public site. ' +
    'Anyone can see them there. Hidden drafts stay on this computer.';
  $('#publish-result').textContent = '';
  $('#publish-result').className = '';
  $('#publish-note').hidden = !waiting.files.length;
  $('#publish-go').hidden = false;
  $('#publish-go').disabled = false;
  $('#publish-cancel').textContent = 'Cancel';
  dialog.showModal();
};
$('#publish-go').onclick = async () => {
  const result = $('#publish-result');
  publishing = pending = true;
  $('#publish-go').disabled = $('#publish-cancel').disabled = true;
  result.className = '';
  result.textContent = 'Checking a clean build, then uploading. This can take a minute…';
  try {
    const data = await call('publish',{revision:model.revision,message:$('#publish-message').value});
    const watch = el('a','Watch the build ↗'), live = el('a','Open live site ↗');
    Object.assign(watch,{href:data.actions,target:'_blank',rel:'noopener'});
    Object.assign(live,{href:data.live,target:'_blank',rel:'noopener'});
    result.className = 'done';
    result.replaceChildren(el('strong','Published · ' + data.commit),
      el('span',' GitHub is building it now. It is usually live in about a minute.'), el('br'), watch, live);
    $('#publish-go').hidden = true;
    $('#publish-note').hidden = true;
    $('#publish-message').value = '';
    $('#publish-cancel').textContent = 'Close';
    $('#status').textContent = 'Published';
  } catch (e) {
    result.className = 'failed';
    result.textContent = e.message;
    $('#publish-go').disabled = false;
  } finally {
    publishing = pending = false;
    $('#publish-cancel').disabled = false;
    refreshPublish();
  }
};
$('#save').onclick = () => request('save');
$('#undo').onclick = () => {
  if (confirm(dirty ? 'Discard all unsaved edits?' : 'Restore the previous local save, including images and hidden projects?'))
    request(dirty ? 'load' : 'undo');
};

function field(obj, key, title, rows = 0, help = '', parent = panel) {
  const label = el('label', title);
  const input = el(rows ? 'textarea' : 'input');
  input.name = key;
  if (rows) input.rows = rows;
  input.value = obj[key] || '';
  input.oninput = () => {obj[key] = input.value; changed();};
  label.append(input);
  if (help) label.append(el('small',help));
  parent.append(label);
  return input;
}
function choose(obj,key,label,options,parent = panel) {
  const wrap = el('label',label), select = el('select');
  for (const [value,text] of options) select.add(new Option(text,value));
  select.name = key;
  select.value = obj[key] || '';
  select.onchange = () => {obj[key] = select.value; changed();};
  wrap.append(select);
  parent.append(wrap);
  return select;
}

function photo(obj, key, alt, title) {
  const square = key === 'portrait';
  const block = el('div');
  panel.append(el('h3',title),block);
  function render() {
    block.replaceChildren();
    if (obj[key]) {
      const img = el('img', '', 'photo' + (square ? ' square' : ''));
      img.src = obj[key];
      img.alt = obj[alt] || title;
      block.append(img);
    }
    const controls = el('div','','row');
    const upload = el('label', obj[key] ? 'Replace photo' : 'Choose image', 'upload');
    const file = el('input');
    file.type = 'file';
    file.accept = 'image/jpeg,image/png,image/webp';
    upload.append(file);
    controls.append(upload);
    if (obj[key]) controls.append(button('Remove image',() => {
      obj[key] = obj[alt] = '';
      if (key === 'cover' && obj.cardKey !== 'custom') obj.cardKey = '';
      changed(); render();
    }));
    block.append(controls,el('small','Or drop an image here. Only the crop is saved. Choose the original again to reframe.'));
    if (obj[key]) field(obj,alt,'Image description',0,square ? 'Defaults to your name.' : 'Leave blank for decorative art.',block);
    file.onchange = () => {if (file.files.length) use(file.files[0]);};
  }
  block.ondragover = e => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    block.classList.add('over');
  };
  block.ondragleave = e => {if (!block.contains(e.relatedTarget)) block.classList.remove('over');};
  block.ondrop = e => {
    if (!e.dataTransfer.files.length) return;
    e.preventDefault();
    block.classList.remove('over');
    const dropped = [...e.dataTransfer.files].find(f=>/^image\/(jpeg|png|webp)$/.test(f.type));
    if (dropped) {message(); use(dropped);}
    else message('Drop a JPEG, PNG or WebP image.');
  };
  async function use(source) {
    try {
      const img = await createImageBitmap(source);
      const canvas = el('canvas','','photo' + (square ? ' square' : ''));
      canvas.width = square ? 640 : 1215;
      canvas.height = square ? 640 : 600;
      const ctx = canvas.getContext('2d',{alpha:false});
      const sliders = el('div');
      function range(name,start,min,max) {
        const label = el('label',name), input = el('input');
        Object.assign(input,{type:'range',min,max,value:start,oninput:crop});
        label.append(input); sliders.append(label);
        return input;
      }
      const zoom = range('Zoom',100,100,400), x = range('Horizontal',50,0,100), y = range('Vertical',50,0,100);
      function crop() {
        const scale = Math.max(canvas.width/img.width,canvas.height/img.height)*zoom.value/100;
        const w = img.width*scale, h = img.height*scale;
        ctx.fillStyle = '#f4effd';
        ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.drawImage(img,(canvas.width-w)*x.value/100,(canvas.height-h)*y.value/100,w,h);
        const data = canvas.toDataURL('image/webp',0.87);
        if (!data.startsWith('data:image/webp;')) throw Error('Use a browser that can export WebP, such as Chrome.');
        obj[key] = data;
        if (key === 'cover' && obj.cardKey !== 'custom') obj.cardKey = '';
        changed();
      }
      crop();
      render();
      block.querySelector('img').replaceWith(canvas,sliders);
    } catch(e) { message('Could not crop this file. Choose JPEG, PNG or WebP. ' + e.message); }
  }
  render();
}
// Share cards: 1200×630 JPEGs drawn from the site's own artwork. Link previews on LinkedIn,
// Slack, Discord and X show them. build.py's card_key() computes the same fingerprint, and
// tests/check.py fails when an automatic card no longer matches its title or summary.
const CARD_VERSION = 2, CARD_W = 1200, CARD_H = 630;
const ACCENT = {iris:'#7043b4', tide:'#075951', berry:'#8a184e'};
const ART = {teamsim:0, harness:1, casefile:2};
const cardHost = () => (site.seo.domain || '').trim().toLowerCase() || new URL(model.defaultOrigin).hostname;
function cardInputs(item) {
  const base = item ? [item.kind || 'project', item.title || '', item.summary || '',
    item.cover ? 'cover' : item.art || 'scene'] : ['site', site.name, site.seo.role || site.description, 'scene'];
  return [...base, cardHost(), site.palette, CARD_VERSION];
}
async function cardKey(item) {
  const bytes = new TextEncoder().encode(JSON.stringify(cardInputs(item)));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...hash.slice(0,8)].map(b=>b.toString(16).padStart(2,'0')).join('');
}
const cardAssets = {};
function loadImage(src) {
  return cardAssets[src] ??= new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(Error('Could not load ' + src.slice(0,40)));
    img.src = src;
  });
}
async function cardFont() {
  if (!cardAssets.font) {
    const face = new FontFace('CardSans','url(art/dm-sans.woff2)',{weight:'100 1000'});
    cardAssets.font = face.load().then(f=>document.fonts.add(f));
  }
  await cardAssets.font;
}
// Fill a box with part of an image, like CSS object-fit: cover. fx/fy pick the focus.
function cover(ctx, img, [sx,sy,sw,sh], x, y, w, h, fx = .5, fy = .5) {
  const scale = Math.max(w/sw, h/sh), cw = w/scale, ch = h/scale;
  ctx.drawImage(img, sx + (sw-cw)*fx, sy + (sh-ch)*fy, cw, ch, x, y, w, h);
}
function lines(ctx, text, width, max) {
  const words = String(text).split(/\s+/).filter(Boolean), out = [];
  let line = '';
  for (const word of words) {
    const next = line ? line + ' ' + word : word;
    if (ctx.measureText(next).width <= width || !line) line = next;
    else { out.push(line); line = word; }
  }
  if (line) out.push(line);
  if (out.length > max) {
    out.length = max;
    let last = out[max-1];
    while (last && ctx.measureText(last + '…').width > width) last = last.replace(/\s*\S+$/,'');
    out[max-1] = last + '…';
  }
  return out;
}
function fitted(ctx, text, width, max, from, to, weight) {
  for (let size = from; ; size -= 2) {
    ctx.font = weight + ' ' + size + 'px CardSans';
    const result = lines(ctx, text, width, max);
    if (size <= to || !result.length || !result.at(-1).endsWith('…')) return [size, result];
  }
}
async function renderCard(item) {
  await cardFont();
  const canvas = document.createElement('canvas');
  canvas.width = CARD_W; canvas.height = CARD_H;
  const ctx = canvas.getContext('2d',{alpha:false});
  const accent = ACCENT[site.palette] || ACCENT.iris, ink = '#201a36', muted = '#4f4664';
  ctx.imageSmoothingEnabled = false;  // Pixel art stays crisp.
  const scene = await loadImage('art/seattle.webp');
  ctx.textBaseline = 'alphabetic';
  if (!item) {
    // Home: the Seattle scene, with name and role over the open sky on the left.
    cover(ctx, scene, [0,0,scene.width,scene.height], 0, 0, CARD_W, CARD_H, 1, .5);
    const fade = ctx.createLinearGradient(0,0,760,0);
    fade.addColorStop(0,'rgba(252,247,255,.94)'); fade.addColorStop(.7,'rgba(252,247,255,.75)'); fade.addColorStop(1,'rgba(252,247,255,0)');
    ctx.fillStyle = fade; ctx.fillRect(0,0,760,CARD_H);
    const [size, name] = fitted(ctx, site.name, 640, 2, 76, 52, '800');
    let y = 96;
    ctx.fillStyle = ink;
    for (const line of name) { y += size; ctx.fillText(line, 72, y); y += 8; }
    ctx.fillStyle = muted;
    const [roleSize, role] = fitted(ctx, site.seo.role || site.description, 560, 4, 34, 26, '500');
    y += 24;
    for (const line of role) { y += roleSize * 1.3; ctx.fillText(line, 72, y); }
  } else {
    // A page: text on the left, its artwork on the right.
    ctx.fillStyle = '#fffcfa'; ctx.fillRect(0,0,CARD_W,CARD_H);
    const x0 = 600;
    if (item.cover) {
      const img = await loadImage(item.cover);
      cover(ctx, img, [0,0,img.width,img.height], x0, 0, CARD_W-x0, CARD_H);
    } else if (item.art in ART) {
      const work = await loadImage('art/work.webp'), panelH = work.height/3;
      cover(ctx, work, [0,panelH*ART[item.art],work.width,panelH], x0, 0, CARD_W-x0, CARD_H);
    } else {
      cover(ctx, scene, [scene.width*.62,0,scene.width*.38,scene.height], x0, 0, CARD_W-x0, CARD_H, .5, 1);
    }
    ctx.fillStyle = accent; ctx.fillRect(0,0,14,CARD_H);
    ctx.font = '700 26px CardSans'; ctx.fillStyle = accent;
    ctx.fillText(lines(ctx, site.name, 470, 1)[0], 64, 104);
    const [size, title] = fitted(ctx, item.title || 'Untitled', 470, 3, 70, 40, '800');
    let y = 128;
    ctx.fillStyle = ink;
    for (const line of title) { y += size * 1.08; ctx.fillText(line, 64, y); }
    const [small, summary] = fitted(ctx, item.summary || '', 470, Math.max(2, 6 - title.length), 34, 26, '500');
    ctx.fillStyle = muted; y += 18;
    for (const line of summary) { y += small * 1.32; ctx.fillText(line, 64, y); }
  }
  ctx.font = '600 24px CardSans'; ctx.fillStyle = item ? muted : ink;
  ctx.fillText(cardHost(), item ? 64 : 72, CARD_H - 60);
  const data = canvas.toDataURL('image/jpeg', .9);
  if (!data.startsWith('data:image/jpeg;')) throw Error('Use a browser that can export JPEG, such as Chrome.');
  return data;
}
// Before a save, redraw every automatic card whose text, art, palette or domain changed.
async function refreshCards() {
  const jobs = [[site.seo, null], ...entries().filter(p=>!p.direct).map(p=>[p,p])];
  for (const [obj,item] of jobs) {
    if (obj.cardKey === 'custom' && obj.card) continue;
    const key = await cardKey(item);
    if (obj.card && obj.cardKey === key) continue;
    obj.card = await renderCard(item);
    obj.cardKey = key;
  }
}
function cardField(obj, item, parent, title) {
  const block = el('div','','share');
  parent.append(el('h3',title),block);
  function render() {
    block.replaceChildren();
    if (obj.card) {
      const img = el('img','','photo');
      img.src = obj.card;
      img.alt = 'Share card preview';
      block.append(img);
    }
    const upload = el('label','Use my own image','upload'), file = el('input');
    file.type = 'file';
    file.accept = 'image/jpeg,image/png,image/webp';
    upload.append(file);
    const draw = button(obj.cardKey === 'custom' ? 'Use generated card' : obj.card ? 'Redraw card' : 'Make card', async () => {
      try {
        obj.card = await renderCard(item);
        obj.cardKey = await cardKey(item);
        changed(); render();
      } catch(e) { message(e.message); }
    });
    block.append(row(draw,upload), el('small', obj.cardKey === 'custom'
      ? 'Your own image, cropped to 1200 × 630. It stays until you switch back.'
      : 'Drawn from your artwork and text. Saving redraws it when the title, summary or domain changes.'));
    field(obj,'cardAlt','Card description',0,'Read out in link previews. Defaults to the page title and your name.',block);
    file.onchange = async () => {
      if (!file.files.length) return;
      try {
        const img = await createImageBitmap(file.files[0]);
        const canvas = document.createElement('canvas');
        canvas.width = CARD_W; canvas.height = CARD_H;
        const ctx = canvas.getContext('2d',{alpha:false});
        cover(ctx, img, [0,0,img.width,img.height], 0, 0, CARD_W, CARD_H);
        obj.card = canvas.toDataURL('image/jpeg', .9);
        obj.cardKey = 'custom';
        changed(); render();
      } catch(e) { message('Could not use this file. Choose JPEG, PNG or WebP. ' + e.message); }
    };
  }
  render();
}
const hex = bytes => [...crypto.getRandomValues(new Uint8Array(bytes))].map(b=>b.toString(16).padStart(2,'0')).join('');
function searchSettings() {
  const seo = site.seo;
  const box = disclosure('Search, sharing and AI assistants');
  box.append(el('p','How search results, link previews and AI assistants describe you. Blank fields use the defaults shown.'));
  field(seo,'title','Home title',0,'Shown in search results and link previews. Keep it under about 60 characters.',box)
    .placeholder = site.name + ' — ' + site.tagline;
  field(seo,'description','Home description',5,'Start with who you are and what you build. Search engines and assistants often quote this first sentence.',box)
    .placeholder = site.description;
  field(seo,'role','One-line role',2,'On the Home share card and in structured data.',box);
  field(seo,'school','School',0,'Listed as your affiliation in structured data.',box);
  field(seo,'topics','Topics',0,'Comma separated. Listed as what you know about.',box);
  cardField(seo, null, box, 'Home share card');
  box.append(el('h3','Domain'));
  field(seo,'domain','Custom domain',0,'For example yourname.dev. Blank uses ' + new URL(model.defaultOrigin).hostname +
    '. Also set it in GitHub → Settings → Pages, then save here so links and cards follow.',box);
  box.append(el('h3','Search engine verification'));
  field(seo,'google','Google Search Console code',0,'Only the content value of the google-site-verification tag.',box);
  field(seo,'bing','Bing Webmaster Tools code',0,'Only the content value of the msvalidate.01 tag. Bing also feeds Copilot.',box);
  const key = field(seo,'indexnow','IndexNow key',0,'Published as /<key>.txt so Bing and other IndexNow engines accept update pings.',box);
  box.append(button('Generate IndexNow key',() => {key.value = seo.indexnow = hex(16); changed();}));
  box.append(el('h3','Analytics'));
  choose(seo,'analytics','Privacy-friendly analytics',[['','Off'],['goatcounter','GoatCounter'],['cloudflare','Cloudflare Web Analytics']],box);
  field(seo,'analyticsId','Site code',0,'GoatCounter: the name before .goatcounter.com. Cloudflare: the token in its snippet. No cookies either way.',box);
}
function searchFields(p) {
  const box = disclosure('Search and sharing');
  if (!p.direct) {
    field(p,'seoTitle','Search title',0,'Defaults to the title and your name.',box).placeholder = (p.title || 'Title') + ' — ' + site.name;
  }
  field(p,'seoDescription','Search description',4,
    'Name the ' + (p.kind === 'post' ? 'post' : p.direct ? 'project' : 'page') + ' and say what it is in the first sentence. Defaults to the summary.',box)
    .placeholder = p.summary || '';
  if (!p.direct) cardField(p, p, box, 'Share card');
}
// A file dropped outside an image field would replace Studio and lose unsaved edits.
addEventListener('dragover', e => {
  if (e.defaultPrevented || !e.dataTransfer.types.includes('Files')) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'none';
});
addEventListener('drop', e => {if (!e.defaultPrevented && e.dataTransfer.types.includes('Files')) e.preventDefault();});


function row(...items) {
  const r = el('div','','row');
  r.append(...items);
  return r;
}
function disclosure(title) {
  const group = el('details');
  group.append(el('summary',title));
  panel.append(group);
  return group;
}
function check(parent,title,checked,update) {
  const label = el('label',title);
  const input = el('input');
  input.type = 'checkbox';
  input.checked = checked;
  input.onchange = () => {update(input.checked); changed();};
  label.prepend(input);
  parent.append(label);
  return input;
}
// Drag the grip to reorder; the arrows stay for keyboards. Pointer events cover mouse and touch.
function grip(row, items, i, render) {
  const handle = el('span','⠿','grip');
  handle.setAttribute('aria-hidden','true');
  handle.title = 'Drag to reorder';
  handle.onclick = e => e.preventDefault();
  handle.onpointerdown = e => {
    if (e.button) return;
    e.preventDefault();
    // The row follows the pointer and a line marks where it lands. The DOM stays put until
    // release, so the pointer capture holds for mouse and touch alike.
    const scroller = row.closest('.tools'), startY = e.clientY, startScroll = scroller.scrollTop;
    const others = [...row.parentNode.children].filter(n=>n !== row && n.dataset.drag === row.dataset.drag);
    let to = i;
    const mark = () => others.forEach((n,k)=>{
      n.classList.toggle('drop-before',to !== i && k === to);
      n.classList.toggle('drop-after',to !== i && to === others.length && k === others.length-1);
    });
    handle.setPointerCapture(e.pointerId);
    row.classList.add('dragging');
    handle.onpointermove = ev => {
      const box = scroller.getBoundingClientRect();
      if (ev.clientY < box.top + 40) scroller.scrollBy(0,-12);
      else if (ev.clientY > box.bottom - 40) scroller.scrollBy(0,12);
      row.style.transform = 'translateY(' + (ev.clientY - startY + scroller.scrollTop - startScroll) + 'px)';
      to = others.filter(n=>{const r = n.getBoundingClientRect(); return r.top + r.height/2 < ev.clientY;}).length;
      mark();
    };
    handle.onpointerup = handle.onpointercancel = ev => {
      handle.onpointermove = handle.onpointerup = handle.onpointercancel = null;
      const target = ev.type === 'pointercancel' ? i : to;
      row.classList.remove('dragging');
      row.style.transform = '';
      to = -1; mark();
      if (target === i) return;
      items.splice(target,0,items.splice(i,1)[0]);
      changed();
      render(target);
    };
  };
  row.dataset.drag = row.dataset.drag || 'rows';
  return handle;
}
function reorder(container, items, i, title, render) {
  for (const direction of [-1,1]) {
    const move = button(direction < 0 ? '↑' : '↓', () => {
      const [item] = items.splice(i,1);
      items.splice(i+direction,0,item);
      changed(); render(i+direction);
    });
    move.setAttribute('aria-label','Move '+title+(direction < 0 ? ' up' : ' down'));
    move.disabled = !items[i+direction];
    container.append(move);
  }
}
// Stable section IDs: the server names those in the saved page, then any {#id} typed since.
function sections(item) {
  const found = new Map(model.sections?.[item.slug] || []);
  for (const m of (item.story || '').matchAll(/^(?:## )?\{#([\w-]+)\} *(.*)$/gm)) {
    if (!found.has(m[1])) found.set(m[1],(m[2] || '#'+m[1]).replace(/[*`]/g,'').slice(0,64));
  }
  return [...found];
}
function sectionField(item,key,title,parent) {
  const control = choose(item,key,title,[],parent);
  function populate() {
    control.replaceChildren(new Option('Top of story',''));
    for (const [id,name] of sections(item)) control.add(new Option('§ '+name,id));
    control.value = item[key] || '';
    if (control.selectedIndex < 0) control.add(new Option('Missing · #'+item[key],item[key],true,true));
  }
  populate();
  return populate;
}
function featureFields(p,parent) {
  const intro = field(p,'featureIntro','Introduction while this leads',4,'Leave empty to use the default introduction.',parent);
  intro.placeholder = site.intro;
  field(p,'action','Button text',0,'Defaults to the project title.',parent).placeholder = p.title;
  if (!p.direct) return sectionField(p,'featureAnchor','Button opens',parent);
}
const leadProject = () => site.projects.find(p=>p.slug && p.slug === site.featured && p.listed !== false);
function leadPicker(parent) {
  const wrap = el('label','Home leads with'), select = el('select');
  select.name = 'lead';
  select.add(new Option('Introduction only · button opens '+site.labels.workTitle,''));
  for (const p of site.projects) {
    if (p.listed === false || !p.slug) continue;
    const group = el('optgroup');
    group.label = p.title || p.slug;
    group.append(new Option(p.title+(p.direct ? ' · repository link' : ' · top of story'),p.slug+'#'));
    if (!p.direct) for (const [id,name] of sections(p)) group.append(new Option(p.title+' › '+name,p.slug+'#'+id));
    select.append(group);
  }
  const lead = leadProject();
  select.value = lead ? lead.slug+'#'+(lead.direct ? '' : lead.featureAnchor || '') : '';
  if (select.selectedIndex < 0) select.add(new Option('Missing section · #'+lead.featureAnchor,lead.slug+'#'+lead.featureAnchor,true,true));
  select.onchange = () => {
    const [slug,id] = select.value.split('#');
    const p = site.projects.find(p=>p.slug === slug);
    site.featured = slug;
    if (p && !p.direct) p.featureAnchor = id;
    changed(); draw();
    $('[name=lead]').focus();
  };
  wrap.append(select,el('small','Choose a project or a section of its story. The button opens exactly that place.'));
  parent.append(wrap);
  return lead;
}
const day = value => new Date(value+'T12:00:00Z');
const dateText = value => day(value).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
function latestEntry() {
  const rows = [];
  for (const p of site.projects)
    if (p.listed !== false && p.change && p.updated) rows.push([p.updated,p.title,'update']);
  for (const p of site.pages)
    if (p.kind === 'post' && p.published) rows.push([p.updated || p.published,p.title,p.updated ? 'revised post' : 'post']);
  return rows.sort((a,b)=>b[0].localeCompare(a[0]))[0];
}
function home() {
  panel.append(el('h2','Home'),el('p','What a first-time visitor sees, and what a returning visitor notices.'));
  const lead = leadPicker(panel);
  if (lead) {
    field(lead,'featureIntro','Introduction while '+lead.title+' leads',4,'Leave empty to use the default introduction.').placeholder = site.intro;
    field(lead,'action','Button text',0,'Defaults to the project title.').placeholder = lead.title;
  }
  field(site,'intro','Default introduction',4,'Shown when nothing leads, or when the lead has no introduction of its own.');
  panel.append(el('h3','Latest'));
  const latest = latestEntry();
  if (!latest) {
    panel.append(el('p','Nothing dated yet, so Home shows no Latest line. A project update with a date or a published post adds one.'));
  } else {
    const until = new Date(day(latest[0]).getTime() + 90*864e5).toISOString().slice(0,10);
    const live = new Date().toISOString().slice(0,10) <= until;
    panel.append(el('p',(live ? 'Home shows ' : 'Hidden since '+dateText(until)+'. The newest entry was ') +
      '“'+latest[1]+'” ('+latest[2]+', '+dateText(latest[0])+')'+(live ? ' until '+dateText(until)+'.' : '.')));
  }
  const count = site.projects.filter(p=>p.listed !== false).length;
  panel.append(el('h3','Selected work'),
    el('p',count+' of 6 projects appear on Home. Order and placement are in Projects.',count>6 ? 'danger' : ''),
    button('Open Projects',()=>{section = 'Projects'; draw();}));
}
function profile() {
  panel.append(el('h2','Profile'),el('p','Your name and contact details update across the site.'));
  field(site,'name','Display name',0,'Parentheses pick up the accent color.');
  field(site,'location','Location');
  field(site,'timezone','Clock time zone',0,'Leave blank to hide the clock.');
  panel.append(el('small','The introduction and the homepage lead are in Home.'));
  panel.append(el('h3','About on Home'));
  check(panel,'Show the About section on Home',site.aboutOnHome !== false,v=>{
    if (v) delete site.aboutOnHome; else site.aboutOnHome = false;
    pages();
    $('#page').value = previewPath;
    if (!$('#page').value) $('#page').value = previewPath = '/';
    draw();
  });
  if (site.aboutOnHome === false) {
    const page = site.pages.some(p=>p.kind==='about');
    panel.append(el('small',page ? 'Hidden. About in the menu opens your About page.'
      : 'Hidden. About leaves the menu until you include an About page in Pages.'));
  }
  field(site,'about','Short bio',8,site.aboutOnHome === false
    ? 'Still used in llms.txt and as the starting text for a new About page.'
    : 'Blank lines separate paragraphs. Add a longer story in Pages.');
  if (site.aboutOnHome !== false) photo(site,'portrait','portraitAlt','About portrait');
  panel.append(el('h3','Contact'));
  field(site,'contact','Invitation',3,'Optional. Leave it empty to show only your email and profiles.');
  field(site,'email','Public UW email',0,'Only this address is approved for the portfolio.').readOnly = true;
  panel.append(el('h3','Public profiles'),el('p','The first two public profiles appear beside your name on Home. All of them appear in Contact. Private and unfinished profiles stay on this computer.'));
  const profiles = el('div'), missing = el('div','','row quick');
  panel.append(profiles,missing);
  function refresh(open) {
    profiles.replaceChildren();
    site.profiles.forEach((p,i) => {
      const group = el('details');
      const summary = el('summary');
      const network = NETWORKS[p.icon] || NETWORKS.link;
      group.dataset.drag = 'profiles';
      const handle = grip(group,site.profiles,i,()=>refresh());
      const title = () => {
        const state = !p.url ? 'Not set up' : p.hidden ? 'Private' : 'Public';
        summary.replaceChildren(handle,p.label || network.name,el('span',state,'state '+state.toLowerCase().replace(/ /g,'-')));
      };
      title();
      group.append(summary);
      group.open = i === open;
      field(p,'label','Name shown',0,'',group).addEventListener('input',title);
      const url = field(p,'url','Public HTTPS URL',0,'',group);
      url.type = 'url';
      url.placeholder = network.example;
      const hint = el('small');
      group.append(hint);
      choose(p,'icon','Network',Object.entries(NETWORKS).map(([key,n])=>[key,n.name]),group)
        .addEventListener('change',()=>{changed(); refresh(i);});
      const show = check(group,'Show publicly',Boolean(p.url) && !p.hidden,v=>{p.hidden = !v; title();});
      const validate = () => {
        let host = '';
        try { host = new URL(p.url).hostname.replace(/^www\./,''); } catch {}
        hint.textContent = !p.url ? 'Paste the address of your public profile. Nothing is guessed.'
          : !/^https:\/\//.test(p.url) || !host.includes('.') ? 'Use the full https:// address.'
          : network.hosts.length && !network.hosts.includes(host) ? 'This is not a '+network.name+' address. Check it, or choose Link.' : '';
        hint.className = hint.textContent && p.url ? 'danger' : '';
        show.disabled = !p.url;
        if (!p.url) {show.checked = false; p.hidden = true;}
        title();
      };
      url.addEventListener('input',validate);
      validate();
      const moves = row();
      reorder(moves,site.profiles,i,p.label || 'profile',refresh);
      moves.append(button('Remove profile',()=>{
        site.profiles.splice(i,1); changed(); refresh();
      },'danger'));
      group.append(moves);
      profiles.append(group);
    });
    missing.replaceChildren(el('small','Add a profile'));
    for (const [key,n] of Object.entries(NETWORKS)) {
      if (key !== 'link' && site.profiles.some(p=>p.icon === key)) continue;
      missing.append(button('+ '+n.name,()=>{
        site.profiles.push({label:key === 'link' ? '' : n.name,url:'',icon:key,hidden:true});
        changed(); refresh(site.profiles.length-1);
      }));
    }
    if (open !== undefined) profiles.children[open]?.querySelector('[name=url]').focus();
  }
  refresh();
}
const NETWORKS = {
  git:{name:'GitHub',hosts:['github.com'],example:'https://github.com/your-name'},
  linked:{name:'LinkedIn',hosts:['linkedin.com'],example:'https://www.linkedin.com/in/your-name/'},
  x:{name:'X',hosts:['x.com','twitter.com'],example:'https://x.com/your-handle'},
  huggingface:{name:'Hugging Face',hosts:['huggingface.co'],example:'https://huggingface.co/your-name'},
  scholar:{name:'Google Scholar',hosts:['scholar.google.com'],example:'https://scholar.google.com/citations?user=…'},
  league:{name:'League of Legends',hosts:['op.gg'],example:'https://op.gg/lol/summoners/na/Name-NA1'},
  link:{name:'Other link',hosts:[],example:'https://example.org/'},
};
function settings() {
  panel.append(el('h2','Site'),el('p','Choose a color pairing for day and night.'));
  choose(site,'palette','Accent',[['iris','Iris · original'],['tide','Tide · deep teal'],['berry','Berry · rose']]);
  field(site,'tagline','Browser title after your name');
  field(site,'description','Default description',4,'Used when the Home description in Search, sharing and AI assistants is blank.');
  searchSettings();
  const sources = disclosure('Evidence sources');
  field(site,'github','GitHub account URL',0,'Used for pinned sources and All repositories. Profile links are separate.',sources);
  for (const key in site.evidence) {
    sources.append(el('h3','$'+key));
    sourceFields(site.evidence,key,sources);
  }
  const labels = disclosure('Labels and accessibility');
  for (const key in site.labels) {
    const label = key.replace(/[A-Z]/g,c => ' '+c.toLowerCase());
    field(site.labels,key,label[0].toUpperCase()+label.slice(1),0,'',labels);
  }
}
function sourceFields(obj,key,parent) {
  const [repository = '',commit = ''] = (obj[key] || '').split('/');
  const pin = {repository,commit};
  const update = () => {
    if (pin.repository || pin.commit) obj[key] = pin.repository + '/' + pin.commit;
    else delete obj[key];
  };
  field(pin,'repository','Repository name',0,'',parent).addEventListener('input',update);
  field(pin,'commit','Evidence commit',0,'Use the full 40-character revision that produced the results.',parent).addEventListener('input',update);
}
function evidence(p) {
  const source = disclosure('Repository and evidence');
  const repo = p.direct ? null : field(p,'repo','Current repository URL',0,'Use the full HTTPS address.',source);
  const readme = field(p,'readme','README revision reviewed',0,'Record the full commit when you review your summary.',source);
  const status = el('small');
  const link = el('a','Review README ↗');
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  function refresh() {
    status.textContent = p.readme ? '' : 'No reviewed revision recorded. Check the description against the README.';
    const url = ((p.direct ? p.link : p.repo) || '').replace(/\/$/,'');
    link.hidden = !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/i.test(url);
    link.href = link.hidden ? '#' : url + (/^[0-9a-f]{40}$/.test(p.readme) ? '/blob/'+p.readme+'/README.md' : '#readme');
  }
  source.append(link,status);
  for (const input of [repo,readme,$('[name=link]')]) input?.addEventListener('input',refresh);
  refresh();
  source.append(el('h3','Pinned source'),el('small','Optional shortcut for story links such as [Test]($'+(p.slug || 'slug')+'/tests.py). Keep the revision fixed unless the underlying evidence changes.'));
  if (privateItem(p) && site.evidence[p.slug]) {
    source.append(el('p','This shared source is used by a published story. Edit it in Site.'));
  } else if (privateItem(p)) {
    sourceFields(p,'draftPin',source);
  } else {
    sourceFields(site.evidence,p.slug,source);
  }
}


// Only explicit inclusion moves a draft into the public model. Previews use
// exactly this transition on a copy, never touching the real draft.
function include(data,item) {
  const {site,hidden} = data;
  const target = isPage(item) ? site.pages : site.projects;
  hidden.splice(hidden.indexOf(item),1);
  target.splice(item.position ?? 0,0,item);
  if (item.wasFeatured && !site.featured && item.listed !== false) site.featured = item.slug;
  if (item.draftPin) site.evidence[item.slug] = item.draftPin;
  for (const slug of item.references || []) {
    const page = site.pages.find(p=>p.slug===slug);
    if (page && !page.related.includes(item.slug)) page.related.push(item.slug);
  }
  for (const key of ['position','wasFeatured','locked','draftPin','references']) delete item[key];
}

function remove(item,hide) {
  if (privateItem(item)) {
    model.hidden.splice(model.hidden.indexOf(item),1);
    return;
  }
  const from = isPage(item) ? site.pages : site.projects;
  item.position = from.indexOf(item);
  from.splice(item.position,1);
  item.locked = savedSlugs.includes(item.slug);
  if (site.featured === item.slug) {
    item.wasFeatured = true;
    site.featured = '';
  }
  if (!isPage(item)) {
    item.references = [];
    for (const page of site.pages) {
      if (page.related?.includes(item.slug)) {
        item.references.push(page.slug);
        page.related = page.related.filter(slug=>slug!==item.slug);
      }
    }
    const key = item.slug;
    const inUse = entries().some(p=>p.story.includes('$'+key+'/') || p.note?.includes('$'+key+'/')) ||
      site.about.includes('$'+key+'/');
    if (site.evidence[key] && !inUse) {
      item.draftPin = site.evidence[key];
      delete site.evidence[key];
    }
  }
  if (hide) model.hidden.push(item);
}

function edit(item) {
  editing = item;
  seen = {path:'', y:0};
  if (privateItem(item) || dirty) {
    previewPath = item.slug ? pagePath(item) : item.kind === 'post' ? '/' : isPage(item) && site.aboutOnHome !== false ? '/#about' : isPage(item) ? '/' : '/#work';
    $('#page').value = previewPath;
    schedulePreview(0);
  } else showPage(item.slug ? pagePath(item) : '/');
  draw();
}
function add(kind) {
  const p = {title:'',slug:'',summary:'',story:'',cover:'',alt:'',published:'',updated:''};
  if (kind) {
    p.kind = kind;
    p.related = [];
    if (kind !== 'post') {
      p.slug = kind;
      p.title = kind === 'about' ? site.labels.aboutTitle : 'Philosophy';
    }
    // Start About from the verified short bio. Everything else starts empty.
    if (kind === 'about') p.story = site.about;
    if (kind === 'philosophy') p.standalone = true;
  } else {
    Object.assign(p,{link:'',linkLabel:'',action:'',art:'',note:'',noteLabel:'',anchor:'',listed:true,direct:true});
  }
  model.hidden.unshift(p);
  changed(); edit(p);
  $('[name=title]').focus();
}
function itemRow(p,i) {
  const line = el('div','','line');
  const name = el('span',p.title || 'Untitled');
  let status = p.direct ? 'Direct link' : pagePath(p);
  if (privateItem(p)) status = 'Private draft';
  else if (p.listed === false) status = 'Off Home · '+status;
  else if (p.slug && site.featured === p.slug) status = 'Leads Home · '+status;
  else if (p.kind === 'post' && p.published) status = p.published;
  if (p.kind === 'post' && categoryName(p.category)) status += ' · ' + categoryName(p.category);
  name.append(el('small',status));
  const pick = button('',()=>edit(p),'pick');
  if (!isPage(p) || p.cover) {
    const thumb = el('span','','thumb '+(p.cover ? '' : p.art || 'blank'));
    thumb.style.setProperty('--art','url("'+(p.cover || origin + '/assets/work.webp')+'")');
    pick.append(thumb);
  }
  pick.append(name);
  line.append(pick);
  if (!isPage(p) && !privateItem(p)) {
    const moved = index=>{
      draw();
      panel.querySelectorAll('.pick')[index].focus();
    };
    line.dataset.drag = 'projects';
    line.prepend(grip(line,site.projects,i,moved));
    reorder(line,site.projects,i,p.title,moved);
  }
  panel.append(line);
}
function list() {
  const count = site.projects.filter(p=>p.listed!==false).length;
  panel.append(row(el('h2','Projects'),button('+ Add project',()=>add(),'solid')),
    el('p',count > 6 ? count+' projects are on Home, which fits six. Open one and choose Placement · off Home before saving.'
      : count+' of 6 on Home. The arrows set the order on Home and of Next project links between stories.',count>6?'danger':''));
  const lead = leadProject();
  panel.append(el('small','Home leads with '+(lead ? lead.title : 'your introduction')+'. Change it in Home.'));
  site.projects.forEach(itemRow);
  panel.append(el('h3','Private drafts'),el('p','Drafts stay on this computer. Hiding a published story removes its URL. Git history still contains earlier versions.'));
  model.hidden.filter(p=>!isPage(p)).forEach(itemRow);
}
function pageList() {
  panel.append(el('h2','About and Philosophy'),el('p','The short bio on Home stays in Profile. A new About page starts from that bio. Include it once it tells more than Home does.'));
  for (const kind of ['about','philosophy']) {
    const item = allItems().find(p=>p.kind===kind);
    const name = kind === 'about' ? 'About' : 'Philosophy';
    panel.append(el('h3',name));
    if (kind === 'philosophy') panel.append(el('p','Start with a belief and a decision it changed. The page title also appears in the menu.'));
    if (item) itemRow(item);
    else panel.append(button('+ Draft '+name,()=>add(kind)));
  }
  const names = [site.labels.work];
  if (site.pages.some(p=>p.kind==='post')) names.push(site.labels.writingNav);
  const aboutPage = site.pages.some(p=>p.kind==='about'), homeAbout = site.aboutOnHome !== false;
  if (aboutPage || homeAbout) names.push(site.labels.aboutNav);
  names.push(site.labels.contactNav);
  panel.append(el('h3','Navigation on next save'),el('p',names.join(' · ')),
    el('p',(aboutPage || homeAbout ? 'About points to '+(aboutPage ? '/about.html' : '/#about')+'. '
      : 'About is hidden on Home, so it leaves the menu until the About page is included. ')+'A first public post adds Writing.'));
}
function writing() {
  panel.append(row(el('h2','Writing'),button('+ New post',()=>add('post'),'solid')),
    el('p','New posts start as private drafts. Include a finished post with a publication date to show Writing in navigation.'));
  panel.append(el('h3','Private drafts'));
  const drafts = model.hidden.filter(p=>p.kind==='post');
  if (!drafts.length) panel.append(el('p','No draft posts.'));
  drafts.forEach(itemRow);
  const posts = site.pages.filter(p=>p.kind==='post').sort((a,b)=>(b.published||'').localeCompare(a.published || ''));
  panel.append(el('h3','Published · /writing.html'));
  if (!posts.length) panel.append(el('p','Nothing yet. Writing stays out of navigation until a post is included.'));
  posts.forEach(itemRow);
  categoryList();
}
// Blog categories: the owner's own list. A post has at most one. The ID is set once from the
// first name, so renaming keeps links such as writing.html#topic-essays working.
const categoryName = id => site.categories?.find(c=>c.id===id)?.name.trim() || '';
function addCategory(text) {
  site.categories ||= [];
  const name = text.trim().replace(/\s+/g,' ');
  if (!name) {message('Type a name for the new category.'); return '';}
  if (name.length > 40) {message('Keep category names to 40 characters.'); return '';}
  if (site.categories.some(c=>c.name.trim().toLowerCase() === name.toLowerCase())) {
    message('You already have a category called “'+name+'”.'); return '';
  }
  const base = name.normalize('NFKD').replace(/[̀-ͯ]/g,'').toLowerCase()
    .replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,32).replace(/-$/,'') || 'category';
  let id = base;
  for (let n = 2; site.categories.some(c=>c.id===id); n++) id = base+'-'+n;
  site.categories.push({id,name});
  changed();
  return id;
}
function categoryAdder(parent, label, done) {
  const input = el('input');
  input.name = 'newCategory';
  input.maxLength = 40;
  input.placeholder = label;
  input.setAttribute('aria-label',label);
  const add = () => {
    const id = addCategory(input.value);
    if (id) {input.value = ''; done(id);}
  };
  input.onkeydown = e => {if (e.key === 'Enter') {e.preventDefault(); add();}};
  const r = row(input,button('+ Add category',add));
  r.classList.add('adder');
  parent.append(r);
  return input;
}
function categoryList() {
  site.categories ||= [];
  panel.append(el('h3','Categories'),
    el('p','Readers can filter the Blog by category. A category shows there once a published post uses it. Names become public when you save.'));
  const box = el('div');
  panel.append(box);
  const posts = allItems().filter(p=>p.kind==='post');
  const refresh = focus => {
    box.replaceChildren();
    if (!site.categories.length) box.append(el('p','No categories yet. Add one here or while editing a post.'));
    site.categories.forEach((c,i) => {
      const line = el('div','','line category');
      line.dataset.drag = 'categories';
      const used = posts.filter(p=>p.category===c.id).length;
      const name = el('input');
      name.name = 'category';
      name.maxLength = 40;
      name.value = c.name;
      name.setAttribute('aria-label','Name of category '+(i+1));
      name.oninput = () => {c.name = name.value; changed();};
      line.append(grip(line,site.categories,i,refresh),name,el('small',used === 1 ? '1 post' : used+' posts'));
      reorder(line,site.categories,i,c.name || 'category',refresh);
      const drop = button('Remove',() => {
        if (used && !confirm('Remove “'+c.name+'”? '+(used === 1 ? 'Its post' : 'Its '+used+' posts')+' will have no category.')) return;
        for (const p of posts) if (p.category === c.id) p.category = '';
        site.categories.splice(i,1);
        changed(); refresh();
      },'danger');
      drop.setAttribute('aria-label','Remove category '+(c.name || (i+1)));
      line.append(drop);
      box.append(line);
    });
    if (focus !== undefined) box.querySelectorAll('[name=category]')[focus]?.focus();
  };
  refresh();
  categoryAdder(panel,'New category, such as Essays',()=>refresh(site.categories.length-1));
}
const itemNoun = p => !isPage(p) ? 'project' : p.kind === 'post' ? 'post' : 'page';

let bodyView;
function postBody(post) {
  const wrap = el('div','','post-body');
  const tools = el('div','','insert');
  const host = el('div');
  const help = 'Drop or paste an image here. Replace “Describe the image” before saving a public post. Leave [] for decorative images. Captions go between quotes.';
  const note = el('small',help);
  note.setAttribute('role','status');
  wrap.append(el('strong','Post body'),tools,host,note);
  panel.append(wrap);

  function insert(block, placeholder) {
    const {state} = view;
    const {from,to} = state.selection.main;
    const before = state.sliceDoc(Math.max(0,from-2),from);
    const after = state.sliceDoc(to,to+2);
    const start = before ? '\n'.repeat(2 - before.match(/\n*$/)[0].length) : '';
    const end = after ? '\n'.repeat(2 - after.match(/^\n*/)[0].length) : '';
    const anchor = from + start.length + block.indexOf(placeholder);
    view.dispatch({changes:{from,to,insert:start+block+end},
      selection:{anchor,head:anchor+placeholder.length},scrollIntoView:true});
    view.focus();
  }
  async function images(files) {
    if (!post.slug) return message('Enter a post title or URL name before adding an image.');
    // Keep the target selection stable until all files have been validated.
    $('main').inert = true;
    pending = true;
    note.textContent = 'Preparing images…';
    try {
      const links = [];
      for (const file of files) {
        if (file.size > 8_000_000) throw Error('Choose an image up to 8 MB.');
        const data = await new Promise((resolve,reject)=>{
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result.split(',')[1]);
          reader.onerror = () => reject(Error('Could not read that file.'));
          reader.readAsDataURL(file);
        });
        const svg = file.type === 'image/svg+xml' || /\.svg$/i.test(file.name);
        const {url} = await call('image',{slug:post.slug,data,svg});
        links.push('![Describe the image]('+url+' "")');
      }
      insert(links.join('\n\n'),'Describe the image');
    } catch (error) {
      message(error.message);
    } finally {
      note.textContent = help;
      pending = false;
      $('main').inert = false;
      view.focus();
    }
  }
  const view = bodyView = codemirror.mount(host,post.story, text => {
    post.story = text;
    previewPath = pagePath(post);
    $('#page').value = previewPath;
    changed();
  },images);
  const file = el('input');
  file.type = 'file';
  file.accept = 'image/jpeg,image/png,image/webp,image/svg+xml';
  file.multiple = true;
  file.hidden = true;
  file.onchange = () => {
    if (file.files.length) images(Array.from(file.files));
    file.value = '';
  };
  tools.append(button('Table',()=>insert('| Column | Value |\n| --- | ---: |\n| Item | 1 |','Column')),
    button('Code',()=>insert('~~~python\nprint("Hello")\n~~~','print("Hello")')),
    button('Math',()=>insert('$$\nE = mc^2\n$$','E = mc^2')),
    button('Image',()=>file.click()), file);
  wrap.append(el('small','Markdown · Use $…$ for inline math, ## {#id} for sections, and trusted HTML or SVG for diagrams.'));
}

function itemForm() {
  const p = editing;
  const hidden = privateItem(p);
  const noun = itemNoun(p);
  const locked = savedSlugs.includes(p.slug) || p.locked || !hidden;
  const back = () => {editing = null; showPage(section==='Projects' ? '/#work' : '/'); draw();};
  panel.append(row(button('← '+section,back),el('small',hidden ? 'Private draft' : 'Included on next save')));
  panel.append(row(el('h2','Edit '+noun),button('Preview edits',()=>previewEdit(p))));
  const title = field(p,'title','Title');
  const slug = field(p,'slug',p.kind==='post' ? 'URL name including writing-' : 'URL name',0,
    locked ? 'Saved URLs are fixed to protect shared links.' : 'Lowercase words and hyphens. The URL locks on first inclusion.');
  slug.readOnly = Boolean(locked || (p.kind && p.kind !== 'post'));
  const url = el('small','','url');
  let previousSlug = p.slug;
  const refreshURL = () => {
    url.textContent = p.direct ? urlLabel(p) : new URL(pagePath(p),model.origin).href;
    if (bodyView && p.slug) {
      previewPath = pagePath(p);
      const prefix = 'assets/posts/'+previousSlug+'/';
      if (previousSlug && p.story.includes(prefix)) {
        bodyView.dispatch({changes:{from:0,to:bodyView.state.doc.length,
          insert:p.story.replaceAll(prefix,'assets/posts/'+p.slug+'/')}});
      }
      previousSlug = p.slug;
    }
  };
  refreshURL();
  panel.append(url);
  let auto = !p.slug && !slug.readOnly;
  slug.addEventListener('input',() => {auto = false;refreshURL();});
  title.addEventListener('input',() => {
    if (!auto) return;
    const value = title.value.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
    slug.value = p.slug = ((p.kind === 'post' && value ? 'writing-' : '')+value).slice(0,64).replace(/-$/,'');
    refreshURL();
  });
  field(p,'summary',p.kind==='post'?'Why read this post?':'Short description',3);
  if (p.kind === 'post') {
    const topic = el('div');
    panel.append(topic);
    const drawTopic = () => {
      topic.replaceChildren();
      choose(p,'category','Category',[['','No category'],...(site.categories || []).map(c=>[c.id,c.name.trim() || 'Unnamed category'])],topic);
      categoryAdder(topic,'Or name a new category',id => {p.category = id; changed(); drawTopic();});
      topic.append(el('small','Rename, reorder or remove categories in the Writing tab.'));
    };
    drawTopic();
  }
  if (p.kind === 'philosophy') {
    check(panel,'Give Philosophy a separate page',p.standalone,v=>{p.standalone = v; refreshURL();});
    panel.append(el('small','Uncheck to include Philosophy as a section of About instead.'));
  }
  if (!isPage(p)) {
    // A saved story keeps its URL: it can leave Home but never become a bare link.
    const fixed = publishedStories.includes(p.slug) || (p.locked && !p.direct);
    const placement = {target:p.direct ? 'direct' : p.listed === false ? 'off' : 'home'};
    const options = [['home','Story page · listed on Home'],['off','Story page · published, kept off Home']];
    if (!fixed) options.push(['direct','Repository link on Home · no page here']);
    const type = choose(placement,'target','Placement',options);
    panel.append(el('small',fixed ? 'This story’s URL is published, so it stays a page. Keep it off Home to retire it quietly.'
      : 'A repository link opens GitHub (or your link) straight from Home, without a page or a Next link.'));
    type.addEventListener('change',()=> {
      if (placement.target === 'direct' && p.story?.trim()) {
        placement.target = type.value = p.listed === false ? 'off' : 'home';
        return message('Clear the story text first, or keep it as a page.');
      }
      p.direct = placement.target === 'direct';
      p.listed = placement.target !== 'off';
      if (!p.listed && site.featured === p.slug) site.featured = '';
      if (p.direct) {
        p.changeAnchor = ''; p.featureAnchor = ''; p.anchor = '';
        p.link = p.link || p.repo || '';
        p.repo = p.link;
      }
      draw();
    });
    const link = field(p,'link',p.direct ? 'Repository link' : 'Additional project link',0,
      p.direct?'Required HTTPS URL. No local page is generated.':'Optional HTTPS link after the story.');
    link.addEventListener('input',() => {if (p.direct) p.repo = p.link; refreshURL();});
    if (!p.direct) field(p,'linkLabel','Link label',0,'Defaults to “'+site.labels.open+'”.');
    field(p,'role','Role and scope',2,'Describe your own part and credit collaborators.');
    if (!hidden && p.listed !== false) {
      check(panel,'Lead Home with this project',Boolean(p.slug && site.featured === p.slug),on=>{
        site.featured = on ? p.slug : ''; draw();
      });
    }
  }
  const populate = [];
  if (p.kind === 'post') postBody(p);
  else if (!p.direct) {
    const story = field(p,'story','Story',12,
      'Blank lines separate paragraphs. Use ## Heading, *emphasis* or [label](https://…). Preserve {{blocks}} and {#section} links.');
    story.addEventListener('input',()=>populate.forEach(fn=>fn()));
  }
  const dates = isPage(p) ? panel : disclosure('Publication and updates');
  field(p,'published',p.kind==='post' ? 'Publication date · required' : 'Publication date',0,'Use an actual publication date.',dates).type = 'date';
  field(p,'updated','Substantial revision',0,'Leave blank for small edits. A date never makes content private.',dates).type = 'date';
  if (!isPage(p)) {
    field(p,'change','What changed?',3,'A dated update can appear on Home.',dates);
    if (!p.direct) populate.push(sectionField(p,'changeAnchor','Updated section',dates));
    if (p.listed !== false) {
      const hero = disclosure('When this project leads Home');
      if (site.featured === p.slug && !hidden) hero.open = true;
      const refresh = featureFields(p,hero);
      if (refresh) populate.push(refresh);
    }
    evidence(p);
    for (const [group,label] of [[p.details,'Report and interaction text'],[p.verdicts,'Replay feedback']]) {
      if (!group) continue;
      const copy = disclosure(label);
      copy.append(el('small','Keep recorded results accurate. Preserve tokens in braces.'));
      for (const [id,value] of Object.entries(group)) {
        const caption = id[0].toUpperCase()+id.slice(1).replace(/[A-Z]/g,c=>' '+c.toLowerCase());
        field(group,id,caption,value.length>60 || value.includes('\n') ? 4 : 0,'',copy);
      }
    }
    // Notes render only in Home's About section, so they stay out of the way while it is hidden.
    if (site.aboutOnHome !== false || p.note || p.noteLabel) {
      const details = disclosure('Mention in About');
      field(p,'note','Closing paragraph',4,'Use {title} for the project name. Hides with this project.',details);
      field(p,'noteLabel','Link from About',0,'Leave blank to skip the link.',details);
      if (!p.direct) populate.push(sectionField(p,'anchor','Linked section',details));
    }
  } else {
    const related = disclosure('Related projects');
    for (const project of site.projects) {
      check(related,project.title,p.related?.includes(project.slug),on=>{
        p.related = (p.related || []).filter(slug=>slug!==project.slug);
        if (on) p.related.push(project.slug);
      });
    }
  }
  photo(p,'cover','alt','Cover artwork');
  searchFields(p);
  panel.append(el('h3','Visibility'));
  panel.append(el('p',hidden ? 'Save to keep this draft on this computer. Include it only when the text and images can be public.' :
    'A saved public item enters the repository. Hiding it later cannot erase Git history.'));
  panel.append(row(button('Check preview',()=>previewEdit(p)),
    button(hidden ? (p.locked ? 'Restore '+noun : 'Include '+noun) : 'Hide as draft',() => {
      if (hidden) {
        if (!p.slug || allItems().some(item=>item!==p && item.slug===p.slug)) return message('Choose a unique URL name.');
        include(model,p);
      } else remove(p,true);
      changed(); back();
    },hidden?'solid':'')));
  panel.append(button('Remove '+noun,() => {
    if (confirm('Remove this '+noun+' and its content on the next save?')) {remove(p,false);changed();back();}
  },'danger remove'));
}
function draw() {
  bodyView?.destroy();
  bodyView = null;
  $('main').classList.toggle('writing',editing?.kind === 'post');
  fit();
  const tabs = {Home:home,Projects:list,Writing:writing,Pages:pageList,Profile:profile,Site:settings};
  $('#tabs').replaceChildren();
  for (const name of Object.keys(tabs)) {
    const tab = button(name,() => {
      editing = null;
      section = name;
      showPage('/');
      draw();
    });
    tab.setAttribute('aria-pressed',name===section);
    $('#tabs').append(tab);
  }
  panel.replaceChildren();
  if (editing) itemForm();
  else tabs[section]();
  $('.tools').scrollTop = 0;
}
let savedSlugs = [], publishedStories = [];
request('load');
