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
    return { count, total: choices.length, pass };
  }

  const seats = rooms.flatMap((room, j) => {
    room.innerHTML = '<div class="pie-label"><strong>' + talks[j] + '</strong></div><div class="pie-seats"></div>';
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
    const row = (label, test) => '<div><span>' + label + '</span><b>' + test.count + ' / ' +
      test.total + '</b><strong class="' + (test.pass ? 'yes' : 'no') + '">' +
      (test.pass ? 'Pass' : 'Fail') + '</strong></div>';
    panel.querySelector('.pie-result').innerHTML =
      '<div><strong>Shuffle</strong><span>As good or better</span><span>Test</span></div>' +
      row('All guests', compare(forecast, false)) + row('Same talk', compare(forecast, true));
  }

  // Older shared links (#pizza-<rule>-<seats>) still open their setup.
  function load() {
    const parts = /^#pizza-([01])-([01]{12})$/.exec(location.hash);
    historyRule = parts?.[1] === '1';
    crowd = [...(parts?.[2] || original)].map(Number);
    render();
    panel.hidden = false;
    if (parts) panel.scrollIntoView({block:'start'});
  }
  rules.forEach((button, i) => button.onclick = () => { historyRule = Boolean(i); render(); });
  panel.querySelector('#pie-reset').onclick = () => {
    historyRule = false;
    crowd = [...original].map(Number);
    render();
  };
  addEventListener('hashchange', () => { if (location.hash.startsWith('#pizza-')) load(); });
  load();
})();
