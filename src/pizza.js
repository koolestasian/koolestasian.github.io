(() => {
  const panel = document.querySelector('#pizza');
  const rules = [...panel.querySelectorAll('.pie-choice button')];
  const rooms = [...panel.querySelectorAll('.pie-room')];
  const original = '111101001000';
  const talks = ['Free pizza', 'No pizza'];
  let crowd, historyRule;

  // Each mask is one equally likely placement of the six 80% forecasts.
  // With the number of high forecasts fixed, more hits always lowers Brier.
  const placements = [];
  for (let i = 0; i < 4096; i++) {
    const mask = i.toString(2).padStart(12, '0');
    if (mask.replaceAll('0', '').length === 6) placements.push(mask);
  }

  function compare(forecast, sameTalk) {
    const hits = mask => crowd.reduce((sum, came, i) => sum + came * Number(mask[i]), 0);
    const observed = hits(forecast);
    const first = mask => mask.slice(0, 6).replaceAll('0', '').length;
    const choices = sameTalk ? placements.filter(mask => first(mask) === first(forecast)) : placements;
    const scores = choices.map(hits);
    const count = scores.filter(n => n >= observed).length;
    // Each extra hit removes two mistakes costing (0.64 - 0.04) apiece.
    const gain = (observed - scores.reduce((a,b) => a+b, 0) / choices.length) / 10;
    const pass = gain > 0.01 && count / choices.length < 0.05;
    const better = scores.filter(n => n > observed).length;
    return { count, better, gain, total: choices.length, pass };
  }

  function drawGrid(test) {
    const ctx = panel.querySelector('canvas').getContext('2d');
    const style = getComputedStyle(panel);
    const colors = ['--good', '--accent', '--line'].map(key => style.getPropertyValue(key));
    ctx.clearRect(0, 0, 840, 440);
    for (let i = 0; i < test.total; i++) {
      ctx.fillStyle = colors[i < test.better ? 0 : i < test.count ? 1 : 2];
      ctx.beginPath();
      ctx.arc(i % 42 * 20 + 10, Math.floor(i / 42) * 20 + 10, 8, 0, Math.PI*2);
      ctx.fill();
    }
    panel.querySelector('.pie-counts').textContent =
      test.better + ' better · ' + (test.count - test.better) + ' tied · ' + (test.total - test.count) + ' worse';
  }

  const seats = rooms.flatMap((room, j) => {
    room.innerHTML = '<div class="pie-label"><strong>' + talks[j] + '</strong><span></span></div><div class="pie-seats"></div>';
    return Array.from({length:6}, (_, k) => {
      const i = j * 6 + k;
      const seat = document.createElement('button');
      seat.type = 'button';
      seat.innerHTML = '<i aria-hidden="true"></i><span></span>';
      seat.onclick = () => { crowd[i] ^= 1; render(); };
      room.lastElementChild.append(seat);
      return seat;
    });
  });

  function render() {
    const forecast = historyRule ? original : '111111000000';
    rules.forEach((button, i) => button.setAttribute('aria-pressed', i === Number(historyRule)));
    seats.forEach((seat, i) => {
      const chance = forecast[i] === '1' ? '80%' : '20%';
      seat.lastElementChild.textContent = chance;
      seat.setAttribute('aria-pressed', Boolean(crowd[i]));
      seat.setAttribute('aria-label', talks[Math.floor(i/6)] + ', guest ' + (i+1) + ', forecast ' + chance + ', attending');
    });
    rooms.forEach((room, i) => {
      const n = crowd.slice(i*6,i*6+6).reduce((a,b) => a+b);
      room.querySelector('span').textContent = n + ' of 6 came';
    });

    const correct = crowd.filter((came, i) => came === Number(forecast[i])).length;
    panel.querySelector('.pie-head strong').textContent = correct + ' of 12 calls right';
    const all = compare(forecast, false);
    const fixed = compare(forecast, true);
    drawGrid(all);
    const row = (label, test) => '<div><span>' + label + '</span><b>' + test.count + ' / ' +
      test.total + '</b><strong class="' + (test.pass ? 'yes' : 'no') + '">' +
      (test.pass ? 'Pass' : 'Fail') + '</strong></div>';
    const note = historyRule
      ? 'Only regulars get 80%. Their fictional histories were picked to fit the original crowd.'
      : 'The rule knows the menu. Every swap within a talk leaves its forecasts unchanged.';
    panel.querySelector('.pie-result').innerHTML =
      '<div><strong>Shuffle</strong><span>As good or better</span><span>Test</span></div>' +
      row('All guests', all) + row('Same talk', fixed) +
      '<p>Brier change across talks ' + all.gain.toFixed(3) + ' · within ' + fixed.gain.toFixed(3) +
      '</p><p>' + note + '</p>';
    panel.querySelector('input').hidden = true;
    panel.querySelector('#pie-feedback').textContent = '';
  }

  function load() {
    const parts = /^#pizza-([01])-([01]{12})$/.exec(location.hash);
    historyRule = parts?.[1] === '1';
    crowd = [...(parts?.[2] || original)].map(Number);
    render();
    panel.hidden = false;
    if (parts) panel.scrollIntoView({block:'start'});
  }
  if (/^\/draft-/.test(location.pathname)) panel.querySelector('#pie-copy').hidden = true;
  rules.forEach((button, i) => button.onclick = () => { historyRule = Boolean(i); render(); });
  panel.querySelector('#pie-reset').onclick = () => {
    historyRule = false;
    crowd = [...original].map(Number);
    render();
  };
  panel.querySelector('#pie-copy').onclick = async () => {
    const url = new URL(location.pathname, location.origin);
    url.hash = 'pizza-' + Number(historyRule) + '-' + crowd.join('');
    const message = panel.querySelector('#pie-feedback');
    try {
      await navigator.clipboard.writeText(url.href);
      message.textContent = 'Link copied with these seats and rule.';
    } catch {
      const field = panel.querySelector('input');
      field.value = url.href;
      field.hidden = false;
      field.select();
      message.textContent = 'Copy the selected link.';
    }
  };
  addEventListener('hashchange', () => { if (location.hash.startsWith('#pizza-')) load(); });
  new MutationObserver(() => drawGrid(compare(historyRule ? original : '111111000000', false)))
    .observe(document.documentElement, {attributes:true, attributeFilter:['class']});
  load();
})();