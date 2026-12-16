const byId = id => document.getElementById(id);
const theme = byId('theme');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let paused = false;
try { paused = localStorage.getItem('scenery') === 'paused'; } catch {}
document.body.classList.add('ready');
const root = document.documentElement;
theme.hidden = false;
theme.setAttribute('aria-pressed', root.classList.contains('night'));
theme.onclick = () => {
  const night = root.classList.toggle('night');
  theme.setAttribute('aria-pressed', night);
  try { localStorage.setItem('theme', night ? 'night' : 'day'); } catch {}
};

if (byId('clock')) {
  const time = new Intl.DateTimeFormat('en-US', {
    timeZone: byId('clock').dataset.zone, hour: 'numeric', minute: '2-digit'
  });
  const refresh = () => { byId('clock').textContent = time.format(new Date()); };
  refresh();
  setInterval(refresh, 10000);
}

const postLink = document.querySelector('[data-copy-post]');
if (postLink && navigator.clipboard && !/^\/draft-/.test(location.pathname)) {
  postLink.hidden = false;
  postLink.onclick = async () => {
    const message = postLink.parentElement.querySelector('[role=status]');
    const url = new URL(location.pathname, location.origin).href;
    try {
      await navigator.clipboard.writeText(url);
      message.textContent = 'Link copied.';
    } catch {
      message.textContent = url;
    }
  };
}

const copy = byId('copy-email');
if (navigator.clipboard) {
  copy.hidden = false;
  let timeout;
  copy.onclick = async () => {
    const feedback = byId('feedback');
    try {
      await navigator.clipboard.writeText(copy.previousElementSibling.textContent);
      feedback.textContent = feedback.dataset.success;
      byId('contact').classList.add('sent');
    } catch {
      feedback.textContent = feedback.dataset.error;
    }
    clearTimeout(timeout);
    timeout = setTimeout(() => { feedback.textContent = ''; byId('contact').classList.remove('sent'); }, 3000);
  };
}

// Show the dated Latest entry only while it is recent. The build stays the same every day.
const latest = document.querySelector('.latest[data-until]');
if (latest) latest.hidden = Date.now() / 864e5 + 719163 > +latest.dataset.until;

// Keep navigation within reach without moving the underlying page.
let docked;
function dock() {
  // On phones the clock and the story's return link start just below the nav.
  const next = scrollY > 8;
  if (docked === next) return;
  docked = next;
  document.body.classList.toggle('docked', docked);
}
dock();
addEventListener('scroll', dock, {passive:true});

const study = document.querySelector('.study');
if (study) {
  new IntersectionObserver(([entry]) => {
    study.classList.toggle('visible', entry.isIntersecting);
  }).observe(study);
}

const toggles = document.querySelectorAll('.motion, .snow-pause');
function motion() {
  document.body.classList.toggle('still', paused || reduced.matches);
  document.querySelectorAll('.particle').forEach(light => light.remove());
  for (const toggle of toggles) {
    toggle.hidden = reduced.matches;
    toggle.title = paused ? toggle.dataset.play : toggle.dataset.pause;
    toggle.setAttribute('aria-label', toggle.title);
  }
}
for (const toggle of toggles) {
  toggle.onclick = () => {
    paused = !paused;
    motion();
    try { localStorage.setItem('scenery', paused ? 'paused' : 'active'); } catch {}
  };
}
reduced.addEventListener('change', motion);
motion();

// Back can restore an entire phone page from before a change on another page.
addEventListener('pageshow', event => {
  if (!event.persisted || !matchMedia('(max-width: 760px)').matches) return;
  try {
    const night = localStorage.getItem('theme') === 'night';
    root.classList.toggle('night', night);
    theme.setAttribute('aria-pressed', night);
    paused = localStorage.getItem('scenery') === 'paused';
    motion();
  } catch {}
});

const scene = document.querySelector('.overlook');
if (scene) {
  const landscape = scene.querySelector('.wildlife');
  const friend = scene.querySelector('.friend');
  new IntersectionObserver(([entry]) => {
    scene.classList.toggle('offscreen', !entry.isIntersecting);
  }, {rootMargin:'-86px 0px 0px'}).observe(scene);

  // Place details in painting coordinates, including when the sides are cropped.
  function scatter(name, points) {
    points.forEach(([x,y], i) => {
      const point = document.createElement('i');
      point.className = name;
      point.style.left = x / 1983 * 100 + '%';
      point.style.top = y / 793 * 100 + '%';
      point.style.animationDelay = -i * 1.13 + 's';
      landscape.append(point);
    });
  }
  scatter('spark', [[1060,149],[1311,124],[1210,217],[1390,176],[944,82],[103,480],[1134,313],[1680,177]]);
  scatter('firefly', [[1773,720],[1400,733],[1686,662],[1915,693],[1542,771],[1293,725],[1812,611]]);
  scatter('glint', [[225,726],[337,749],[512,760],[590,708],[761,737],[836,712],[376,714],[692,754],[940,731]]);
  friend.hidden = false;
  let goodbye;
  friend.onclick = () => {
    clearTimeout(goodbye);
    friend.classList.add('hello');
    goodbye = setTimeout(() => friend.classList.remove('hello'), 2400);
    if (paused || reduced.matches) return;

    // The star arcs from the robot's antenna to the Needle, then bursts.
    landscape.querySelectorAll('.particle').forEach(light => light.remove());
    const scale = scene.clientWidth / 1983;
    const particle = (x,y) => {
      const light = document.createElement('i');
      light.className = 'beacon particle';
      light.style.left = x / 1983 * 100 + '%';
      light.style.top = y / 793 * 100 + '%';
      light.style.opacity = '0';
      landscape.append(light);
      return light;
    };
    for (let i = 0; i < 8; i++) {
      const light = particle(1511,562);
      const frames = Array.from({length: 31}, (_, step) => {
        const t = step / 30;
        const x = -206 * t, y = -235 * t - 143 * Math.sin(t * Math.PI);
        return {opacity:1, transform: 'translate('+ x*scale +'px,'+ y*scale +'px) scale('+ (1.8-i*.2) +')'};
      });
      light.animate(frames, {duration:830, delay:i*26}).onfinish = () => light.remove();
    }
    for (let i = 0; i < 12; i++) {
      const light = particle(1305,327);
      const x = Math.cos(i*Math.PI/6)*77*scale, y = Math.sin(i*Math.PI/6)*77*scale;
      light.animate([{opacity:1, transform:'scale(1.4)'}, {
        transform:'translate('+x+'px,'+y+'px) scale(.3)',opacity:0
      }], {delay:830, duration:660, easing:'ease-out'}).onfinish = () => light.remove();
    }
  };
}

// Build the reading guide from the actual story, including edited headings.
// The short layout keeps just the shortcut to the first experiment or report.
const head = document.querySelector('.story-head');
if (head) {
  const guide = document.createElement('nav');
  guide.className = 'guide';
  guide.setAttribute('aria-label', head.querySelector('h1').textContent);
  const sections = document.querySelectorAll('.reading h2:not(.headline), .reading #exchange, .reading details');
  const report = document.querySelector('.reading .report');
  const stops = [];
  function linkTo(section, title, jump) {
    if (!section.id) {
      let number = stops.length + 1;
      while (byId('section-' + number)) number++;
      section.id = 'section-' + number;
    }
    const link = document.createElement('a');
    link.textContent = title.textContent;
    link.href = '#' + section.id;
    if (jump) link.className = 'jump';
    if (section.matches('details')) link.onclick = () => { section.open = true; };
    guide.append(link);
    stops.push([section,link]);
  }
  sections.forEach(section => {
    const label = section.querySelector('.lab-title strong, summary') || section;
    linkTo(section, label, section.matches('#exchange'));
  });
  if (report) {
    const heading = report.previousElementSibling;
    const existing = stops.find(([section]) => section === heading);
    if (existing) existing[1].className = 'jump';
    else if (report.querySelector('strong')) linkTo(report, report.querySelector('strong'), true);
  }
  if (stops.length) {
    head.querySelector('.passage').before(guide);
    // Highlight one stop at a time, even with multiple headings on screen.
    let active;
    function updateGuide() {
      const current = stops.filter(([section]) =>
        section.getBoundingClientRect().top <= innerHeight * .38).at(-1);
      if (current === active) return;
      active?.[1].removeAttribute('aria-current');
      current?.[1].setAttribute('aria-current', 'location');
      active = current;
    }
    function visitFragment() {
      const node = byId(location.hash.slice(1));
      if (!node) return;
      const target = node.dataset.alias ? byId(node.dataset.alias) : node;
      if (target.matches('details')) target.open = true;
      if (node.dataset.alias || target.matches('details')) {
        const focus = target.querySelector('summary') || target;
        if (focus === target) focus.tabIndex = -1;
        focus.focus({preventScroll:true});
        target.scrollIntoView({behavior:'instant'});
      }
      updateGuide();
    }
    addEventListener('hashchange', visitFragment);
    // Wait until the replay has replaced its static comparison.
    if (performance.getEntriesByType('navigation')[0]?.type !== 'back_forward') {
      addEventListener('load', () => requestAnimationFrame(visitFragment), {once:true});
    } else {
      const target = byId(location.hash.slice(1));
      const disclosure = target?.closest('details');
      if (disclosure) disclosure.open = true;
    }
    updateGuide();
    addEventListener('scroll', updateGuide, {passive:true});
    addEventListener('resize', updateGuide);
  }
}


const menu = document.querySelector('details.menu');
if (menu) {
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && menu.open) {
      menu.open = false;
      menu.querySelector('summary').focus();
    }
  });
  // A tap on plain text may not generate a click in mobile WebKit.
  document.addEventListener('pointerdown', event => {
    if (menu.open && !menu.contains(event.target)) menu.open = false;
  });
  menu.addEventListener('click', event => {
    if (event.target.closest('a')) menu.open = false;
  });
  menu.addEventListener('focusout', event => {
    // WebKit can blur the summary without focusing the tapped link.
    // Let the click land before closing when there is no new focus target.
    if (event.relatedTarget && !menu.contains(event.relatedTarget)) menu.open = false;
  });
}

// Blog categories: writing.html#topic-<id> lists only that category. Without this script every post stays listed.
const topics = document.querySelector('.topics');
if (topics) {
  const links = [...topics.querySelectorAll('a')];
  const posts = [...document.querySelectorAll('a.post')];
  const filter = () => {
    const wanted = location.hash.startsWith('#topic-') ? location.hash.slice(7) : '';
    const pick = links.some(link => link.dataset.topic && link.dataset.topic === wanted) ? wanted : '';
    for (const link of links) {
      if (link.dataset.topic === pick) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    }
    for (const post of posts) post.hidden = Boolean(pick) && post.dataset.topic !== pick;
  };
  topics.addEventListener('click', event => {
    const link = event.target.closest('a');
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const url = link.dataset.topic ? '#topic-' + link.dataset.topic : location.pathname + location.search;
    history.pushState(null, '', url);
    filter();
  });
  addEventListener('hashchange', filter);
  addEventListener('popstate', filter);
  filter();
}
