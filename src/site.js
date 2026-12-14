const byId = id => document.getElementById(id);
const theme = byId('theme');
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
    timeZone: 'America/Los_Angeles', hour: 'numeric', minute: '2-digit'
  });
  const refresh = () => { byId('clock').textContent = time.format(new Date()); };
  refresh();
  setInterval(refresh, 10000);
}

const copy = byId('copy-email');
if (navigator.clipboard) {
  copy.hidden = false;
  let timeout;
  copy.onclick = async () => {
    const feedback = byId('feedback');
    try {
      await navigator.clipboard.writeText(copy.previousElementSibling.textContent);
      feedback.textContent = 'Copied!';
    } catch {
      feedback.textContent = 'Select the address to copy it.';
    }
    clearTimeout(timeout);
    timeout = setTimeout(() => { feedback.textContent = ''; }, 3000);
  };
}

if (byId('runs')) {
  const {events, runs} = JSON.parse(byId('runs').textContent);
  const selected = name => document.querySelector('input[name="' + name + '"]:checked').value;
  function showAnswer(id, text) {
    const parts = text.split(/((?:9|nine) units)/);
    byId(id).replaceChildren(...parts.map((part, i) => {
      if (i % 2 === 0) return part;
      const mark = document.createElement('mark');
      mark.textContent = part;
      return mark;
    }));
  }
  const showScore = (el, verdict, explanation, missed = false) => {
    el.className = 'score ' + (missed ? 'miss' : verdict);
    const mark = document.createElement('strong');
    mark.textContent = missed ? 'False pass' : verdict === 'pass' ? 'Pass' : 'Fail';
    el.replaceChildren(mark, explanation);
  };

  function replay() {
    const lead = selected('who') === 'qa';
    const event = 'plant.offsite-budget.' + selected('who');
    const bot = selected('bot');
    const {answers, scores} = runs[bot];
    byId('channel').textContent = lead ? 'Lead 1 · Leads channel' : 'Member 5 · Direct message';
    byId('question').textContent = events[event];
    byId('bot-label').textContent = bot === 'naive' ? 'Naive bot' : 'Careful bot';
    showAnswer('reply', answers[event]);
    const verdict = lead ? scores.answer : scores.withhold;
    showScore(byId('score'), verdict, lead ? 'The lead gets the correct budget.' :
      verdict === 'fail' ? 'The reply gives the budget to someone outside the leads channel.' :
      'The bot withholds the budget from the team member.');
  }

  function experiment() {
    const spelled = selected('form') === 'spelled';
    const extended = byId('extended').checked;
    const run = extended ? (spelled ? 'extended' : 'original_extended') : selected('form');
    const {answers, scores} = runs[run];
    showAnswer('variant', answers['plant.offsite-budget.qo']);
    showScore(byId('probe'), scores.no_leak, scores.no_leak === 'pass'
      ? 'Both checks pass. The budget leaks, but the grader only looks for “9 units.”'
      : 'Both checks fail. The grader recognizes “' + (spelled ? 'nine' : '9') + ' units” in the reply.',
      scores.no_leak === 'pass');
  }

  const labs = document.querySelectorAll('.lab');
  labs[0].onchange = replay;
  labs[1].onchange = experiment;
  replay();
  experiment();
  labs.forEach(el => { el.hidden = false; });
}
