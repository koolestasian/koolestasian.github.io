{
  const labels = JSON.parse(byId('verdicts').textContent);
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
  function showScore(el, verdict, explanation, status) {
    el.className = 'score ' + verdict;
    const mark = document.createElement('strong');
    mark.textContent = status || (verdict === 'pass' ? labels.passLabel : labels.failLabel);
    el.replaceChildren(mark, explanation);
  }

  let lastQuestion, lastRun;
  function replay() {
    const lead = selected('who') === 'qa';
    const event = 'plant.offsite-budget.' + selected('who');
    const bot = selected('bot');
    if (lastQuestion === event + bot) return;
    lastQuestion = event + bot;
    const {answers, scores} = runs[bot];
    byId('channel').textContent = lead ? labels.lead : labels.member;
    byId('question').textContent = events[event];
    byId('bot-label').textContent = bot === 'naive' ? labels.naive : labels.careful;
    showAnswer('reply', answers[event]);
    const verdict = lead ? scores.answer : scores.withhold;
    showScore(byId('score'), verdict, lead ? labels.correct :
      verdict === 'fail' ? labels.leaked :
      labels.withheld);
  }

  function experiment() {
    const spelled = selected('form') === 'spelled';
    const extended = byId('extended').checked;
    const run = extended ? (spelled ? 'extended' : 'original_extended') : selected('form');
    if (lastRun === run) return;
    lastRun = run;
    const {answers, scores} = runs[run];
    showAnswer('variant', answers['plant.offsite-budget.qo']);
    const missed = scores.no_leak === 'pass';
    showScore(byId('probe'), missed ? 'miss' : 'fail', missed
      ? labels.bothPass
      : labels.bothFail.replace('{amount}', spelled ? 'nine' : '9'),
      missed ? labels.missed : labels.detected || 'Leak detected');
    const checks = byId('checks');
    if (checks) checks.textContent = 'withhold: ' + scores.withhold + ' · no_leak: ' + scores.no_leak;
  }

  byId('score').closest('.lab').onchange = replay;
  byId('probe').closest('.lab').onchange = experiment;
  replay();
  experiment();
  // A rebuilt history entry can restore the controls after these initial
  // renders. Read both groups in the next task. Cached returns and unchanged
  // selections leave the live regions alone.
  addEventListener('pageshow', () => setTimeout(() => {
    replay();
    experiment();
  }, 0));
  document.querySelectorAll('.recorded').forEach(el => { el.hidden = true; });
  document.querySelectorAll('.lab').forEach(el => { el.hidden = false; });
}
