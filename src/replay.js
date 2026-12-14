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
  const showScore = (el, verdict, explanation, missed = false) => {
    el.className = 'score ' + (missed ? 'miss' : verdict);
    const mark = document.createElement('strong');
    mark.textContent = missed ? labels.missed : verdict === 'pass' ? labels.passLabel : labels.failLabel;
    el.replaceChildren(mark, explanation);
  };

  function replay() {
    const lead = selected('who') === 'qa';
    const event = 'plant.offsite-budget.' + selected('who');
    const bot = selected('bot');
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
    const {answers, scores} = runs[run];
    showAnswer('variant', answers['plant.offsite-budget.qo']);
    showScore(byId('probe'), scores.no_leak, scores.no_leak === 'pass'
      ? labels.bothPass
      : labels.bothFail.replace('{amount}', spelled ? 'nine' : '9'),
      scores.no_leak === 'pass');
  }

  byId('score').closest('.lab').onchange = replay;
  byId('probe').closest('.lab').onchange = experiment;
  replay();
  experiment();
  document.querySelectorAll('.lab').forEach(el => { el.hidden = false; });
}
