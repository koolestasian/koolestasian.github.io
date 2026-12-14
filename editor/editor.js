const $ = selector => document.querySelector(selector);
const panel = $('#panel'), frame = $('iframe'), origin = new URL(frame.src).origin;
let model, site, dirty = false, section = 'Projects', editing, pending = false;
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
}
window.onbeforeunload = event => {
  if (dirty) {event.preventDefault(); event.returnValue = true;}
};

function showPage(path) {
  const select = $('#page');
  select.value = path;
  if (!select.value) select.value = '/';
  // A new frame URL also refreshes an already-open page after a save.
  const [file, anchor] = select.value.split('#');
  frame.src = origin + file + '?preview=' + Date.now() + (anchor ? '#' + anchor : '');
  $('#open').href = origin + select.value;
}
function pages() {
  const select = $('#page');
  select.replaceChildren();
  for (const [label,path] of [['Home','/'],['Work','/#work'],['About','/#about'],['Contact','/#contact'],
       ...site.projects.map(p => [p.title,'/'+p.slug+'.html'])]) select.add(new Option(label,path));
}
$('#page').onchange = e => showPage(e.target.value);
const box = $('.frame');
function fit() {
  const width = box.classList.contains('mobile') ? box.clientWidth : Math.max(1280,box.clientWidth);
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
    savedSlugs = [...site.projects,...model.hidden].map(p => p.slug);
    editing = [...site.projects,...model.hidden].find(p => p.slug === slug);
    dirty = false;
    $('#status').textContent = route === 'save' ? 'Saved locally' : 'Local only';
    $('#save').disabled = true;
    $('#undo').disabled = !model.undo;
    $('#undo').textContent = 'Undo save';
    pages();
    showPage(editing && site.projects.includes(editing) ? '/' + slug + '.html' : path);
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
    const p = [...site.projects,...model.hidden].find(p => p.slug === story[1]);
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
function choose(obj,key,label,options) {
  const wrap = el('label',label), select = el('select');
  for (const [value,text] of options) select.add(new Option(text,value));
  select.value = obj[key];
  select.onchange = () => {obj[key] = select.value; changed();};
  wrap.append(select);
  panel.append(wrap);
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
      changed(); render();
    }));
    block.append(controls,el('small','Only the crop is saved. Choose the original again to reframe.'));
    if (obj[key]) field(obj,alt,'Image description',0,square ? 'Defaults to your name.' : 'Leave blank for decorative art.',block);
    file.onchange = async () => {
      if (!file.files.length) return;
      try {
        const img = await createImageBitmap(file.files[0]);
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
          changed();
        }
        crop();
        render();
        block.querySelector('img').replaceWith(canvas,sliders);
      } catch(e) { message('Could not crop this file. Choose JPEG, PNG or WebP. ' + e.message); }
    };
  }
  render();
}

function profile() {
  panel.append(el('h2','Profile'),el('p','Your name and contact details update across the site.'));
  field(site,'name','Display name',0,'Parentheses pick up the accent color.');
  field(site,'intro','Introduction',4);
  field(site,'location','Location');
  field(site,'timezone','Clock time zone',0,'Leave blank to hide the clock.');
  field(site,'about','About',9,'Blank lines separate paragraphs. Project-specific notes live with each project.');
  photo(site,'portrait','portraitAlt','About portrait');
  panel.append(el('h3','Contact'));
  field(site,'contact','Invitation',3);
  field(site,'email','Public email');
  field(site,'github','GitHub profile');
  field(site,'linkedin','LinkedIn profile');
}

function settings() {
  panel.append(el('h2','Site'),el('p','Choose a color pairing for day and night.'));
  choose(site,'palette','Accent',[['iris','Iris · original'],['tide','Tide · deep teal'],['berry','Berry · rose']]);
  field(site,'tagline','Browser title after your name');
  field(site,'description','Search and sharing description',4);
  panel.append(el('h3','Labels and accessibility'));
  for (const key in site.labels) {
    const label = key.replace(/[A-Z]/g,c => ' '+c.toLowerCase());
    field(site.labels,key,label[0].toUpperCase()+label.slice(1));
  }
}

function row(...items) {
  const r = el('div','','row');
  r.append(...items);
  return r;
}
function list() {
  panel.append(row(el('h2','Projects'),button('+ Add project',() => {
    editing = {title:'',slug:'',summary:'',link:'',linkLabel:'',story:'',action:'',art:'',cover:'',alt:'',note:'',noteLabel:'',anchor:''};
    site.projects.unshift(editing);
    changed(); draw();
    $('[name=title]').focus();
  },'solid')),el('p','Open a project to edit its page. The arrows set the order on Home and in Next project.'));
  choose(site,'featured','Homepage button',[['','Selected work section'],...site.projects.map(p => [p.slug,p.title || 'Untitled project'])]);
  function projectRow(p, i, hidden) {
    const line = el('div','','line');
    const name = el('span',p.title || 'Untitled project');
    name.append(el('small', hidden ? 'Local draft' : p.slug && site.featured === p.slug ? 'Featured on Home' : '/'+p.slug+'.html'));
    const pick = button('',() => {
      editing = p;
      if (!hidden && p.slug) showPage('/'+p.slug+'.html');
      draw();
    },'pick');
    const thumb = el('span','','thumb '+(p.cover ? '' : p.art || 'blank'));
    thumb.style.setProperty('--art','url("'+(p.cover || origin + '/assets/work.webp')+'")');
    pick.append(thumb,name);
    line.append(pick);
    if (!hidden) for (const direction of [-1,1]) {
      const move = button(direction < 0 ? '↑' : '↓',() => {
        site.projects.splice(i,1);
        site.projects.splice(i+direction,0,p);
        changed(); draw();
      });
      move.setAttribute('aria-label','Move '+p.title+(direction < 0 ? ' up' : ' down'));
      move.disabled = !site.projects[i+direction];
      line.append(move);
    }
    panel.append(line);
  }
  site.projects.forEach((p,i) => projectRow(p,i,false));
  panel.append(el('h3','Hidden on this computer'),el('p','Hidden projects stay out of Git and the site after saving. Previously published versions remain in Git history.'));
  model.hidden.forEach((p,i) => projectRow(p,i,true));
}
function project() {
  const p = editing;
  const hidden = model.hidden.includes(p);
  let feature;
  function back() {editing = null;showPage('/#work');draw();}
  panel.append(row(button('← Projects',back),el('small',hidden ? 'Hidden · local only' : 'Included in next build')));
  panel.append(el('h2',p.slug && savedSlugs.includes(p.slug) ? 'Edit project' : 'New project'));
  const title = field(p,'title','Title');
  const slug = field(p,'slug','Page URL',0,'Lowercase words with hyphens. Keep this stable for shared links.');
  slug.readOnly = Boolean(p.slug && savedSlugs.includes(p.slug));
  if (slug.readOnly) slug.nextElementSibling.textContent = 'Saved link · /' + p.slug + '.html';
  let auto = !p.slug;
  slug.addEventListener('input',() => { auto = false; });
  title.addEventListener('input',() => {
    if (!auto) return;
    slug.value = p.slug = title.value.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').slice(0,64).replace(/^-|-$/g,'');
    if (feature?.checked) site.featured = p.slug;
  });
  slug.addEventListener('input',() => { if (feature?.checked) site.featured = p.slug; });
  field(p,'summary','Short description',3);
  field(p,'link','Project link',0,'Use https://. Optional when you have a story.');
  field(p,'linkLabel','Link label',0,'Defaults to “'+site.labels.open+'”.');
  if (!hidden) {
    feature = el('input');
    feature.type = 'checkbox';
    feature.checked = Boolean(p.slug && site.featured === p.slug);
    feature.onchange = () => {
      site.featured = feature.checked ? p.slug : '';
      changed();
    };
    const label = el('label','Feature on Home');
    label.prepend(feature);
    panel.append(label);
    field(p,'action','Homepage button text',0,'Defaults to the project title.');
  }
  photo(p,'cover','alt','Project cover');
  field(p,'story','Story',12,'Separate paragraphs with blank lines. Start a heading with ## and a space. Use [label](https://…) for links. Keep {{blocks}} on their own between blank lines.');
  for (const [group,title] of [[p.details,'Report and interaction text'],[p.verdicts,'Replay feedback']]) {
    if (!group) continue;
    const copy = el('details');
    copy.append(el('summary',title),el('small','Keep the recorded results accurate. Preserve tokens in braces.'));
    for (const [id,value] of Object.entries(group)) {
      const label = id[0].toUpperCase()+id.slice(1).replace(/[A-Z]/g,c=>' '+c.toLowerCase());
      field(group,id,label,value.length>60 || value.includes('\n') ? 4 : 0,'',copy);
    }
    panel.append(copy);
  }
  const details = el('details');
  details.append(el('summary','Mention in About'));
  field(p,'note','Closing paragraph',4,'Use {title} for the project name. Hides with this project.',details);
  field(p,'noteLabel','Link from About',0,'Leave blank to skip the link.',details);
  field(p,'anchor','Optional section ID',0,'For example, budget links to {#budget} in the story.',details);
  panel.append(details);
  function remove() {
    const from = hidden ? model.hidden : site.projects;
    from.splice(from.indexOf(p),1);
    if (site.featured === p.slug) site.featured = '';
    changed();
  }
  panel.append(row(button(hidden ? 'Restore project' : 'Hide as draft',() => {
    const index = site.projects.indexOf(p);
    const featured = Boolean(p.slug && site.featured === p.slug);
    remove();
    if (hidden) {
      site.projects.splice(p.position || 0,0,p);
      if (!site.featured && p.wasFeatured) site.featured = p.slug;
      delete p.position;
      delete p.wasFeatured;
    } else {
      model.hidden.push({...p,position:index,wasFeatured:featured});
    }
    back();
  }),button('Remove project',() => {
    if (confirm('Remove this project and its story on the next save?')) {remove();back();}
  },'danger')));
}
function draw() {
  $('#tabs').replaceChildren();
  for (const name of ['Projects','Profile','Site']) {
    const tab = button(name,() => {
      editing = null;
      section = name;
      showPage('/');
      draw();
    });
    tab.setAttribute('aria-pressed',name === section);
    $('#tabs').append(tab);
  }
  panel.replaceChildren();
  if (editing) project();
  else ({Projects:list,Profile:profile,Site:settings})[section]();
  $('.tools').scrollTop = 0;
}
let savedSlugs;
request('load');
