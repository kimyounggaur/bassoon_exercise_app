// 곡 연습의 화면: 곡 고르기, 듣기, 한 음씩, 어려운 곳, 따라 연주.
// 박과 소리는 beat.js와 tone.js가 맡고, 여기서는 고르기, 글, 계이름 줄, 손에 보이는 표시를 맡는다

/** 낮은 음의 운지표 그림: 이미 있는 20음의 운지표에서 키마다의 그림(누름, 반, 안 누름)을 모아 다시 짠다 */
function createCharts(notes) {
  const parts = {}, made = {}; let frame = null;
  const read = uri => new TextDecoder().decode(Uint8Array.from(atob(uri.split(',')[1]), c => c.charCodeAt(0))), pack = svg => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  function gather() {
    if (frame) return;
    for (const id of Object.keys(notes)) {
      if (LOW_NOTES[id]) continue; const svg = read(notes[id].chart), at = svg.indexOf('<g data-part="keys">'); frame ??= svg.slice(svg.indexOf('<g data-part="body"'), at);
      for (const [whole, key, state] of svg.slice(at).matchAll(/<g data-key="(\w+)" data-state="(\w+)"[^>]*>.*?<\/g>/g)) (parts[key] ??= {})[state] ??= whole;
    }
  }
  function inside(id) { gather(); return made[id] ??= frame + '<g data-part="keys">' + Object.keys(parts).map(key => [key, notes[id].keys[key] ?? 'off']).sort((a, b) => (a[1] !== 'off') - (b[1] !== 'off')).map(([key, state]) => parts[key][state]).join('') + '</g>'; }
  return {
    whole: id => pack(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 780" width="300" height="780" data-note="${id}">${inside(id)}</svg>`),
    /** 왼손 쪽과 오른손 쪽을 나란히. 3D를 쓸 수 없는 기기에서 손 그림 자리에 넣는다 */
    hands: id => pack(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 620 390" width="620" height="390"><svg width="300" height="386" viewBox="0 0 300 386">${inside(id)}</svg><svg x="320" width="300" height="386" viewBox="0 393 300 386">${inside(id)}</svg></svg>`),
  };
}

/** app: controls.js가 넘겨주는 것들. $, notes, keys, icon, tones, stage(), place(음)(지금 음을 바꾸고 다시 그린다), panes()(손의 칸을 다시 짠다), quiet()(소리 듣기를 멈춘다) */
function createSongs(app) {
  const LISTEN = 0, ONE = 1, SPOT = 2, ALONG = 3, STEPS = ['듣기', '한 음씩', '어려운 곳', '따라 연주'];
  const { $, notes, keys, icon, tones } = app, score = createScore({ notes, keys }), calm = matchMedia('(prefers-reduced-motion: reduce)').matches, charts = createCharts(notes), roads = new Map(), songs = [];
  for (const id of Object.keys(LOW_NOTES)) Object.defineProperties(notes[id], { chart: { get: () => charts.whole(id) }, pic: { get: () => charts.hands(id) } });
  for (const s of SONGS) try { const read = score.readSong(s, SONG_TONIC[s.id]); songs.push({ ...s, read, call: score.callIn(read), spots: score.hardSpots(read) }); } catch (error) { console.error(error.message); } // 읽을 수 없는 곡은 목록에서 뺀다

  let mode = '', song = null, step = LISTEN, at = 0, spot = 0, loop = false, lit = 0, text = '', next = [], drawn = '', buttons = '', lock = null, seq = 0;
  const speed = [0.7, 1, 0.5, 0.5], now = () => song.read.notes[at], lineOf = () => song.read.lines[now().line];
  /** 움직임을 시작한 뒤 새 음의 손이 다 되는 때. 3D가 없거나 움직임을 줄인 기기에서는 바로 바뀐다 */
  function settle(a, b) { const stage = app.stage(); if (!stage || calm || !stage.state.whole) return 0; const key = a + '>' + b; if (!roads.has(key)) roads.set(key, stage.settleOf(a, b)); return roads.get(key); }
  function hand(a, b, time = HAND_MOVE) { const stage = app.stage(); if (!stage) return; stage.setSpeed(HAND_MOVE / time); stage.setNote(b); }
  const beat = createBeat({ tones, hand, settle });
  /** 다음에 바뀔 키를 주황으로 둔다 */
  function hint(a, b) { next = b && a !== b ? score.changes(a, b).map(c => c.key) : []; app.stage()?.setChanged(next, { keep: true }); }

  $('book').innerHTML = songs.map(s => `<button data-song="${s.id}"><b>${s.title}</b><small>${s.lines.length}줄 ${s.read.notes.length}음</small></button>`).join('');
  $('steps').innerHTML = STEPS.map((name, i) => `<button data-step="${i}">${name}</button>`).join('');

  /* 열고 닫기 */
  function show(value) {
    mode = value; const { dataset } = document.body; if (mode) dataset.song = mode; else delete dataset.song;
    $('pad').hidden = Boolean(mode); $('book').hidden = mode !== 'list'; for (const id of ['songHead', 'song']) $(id).hidden = mode !== 'on'; app.panes();
  }
  function list() { if (mode === 'list') return; halt(); if (mode !== 'on') app.quiet(); show('list'); hint(); app.place(app.current()); }
  /** 곡 묶음에서 나간다. 원래의 음 고르기로 돌아갈 때 부른다 */
  function leave() { if (!mode) return; halt(); show(''); hint(); }
  function open(id) {
    app.quiet(); halt(); song = songs.find(s => s.id === id); spot = 0; at = 0; step = LISTEN; drawn = buttons = ''; $('songName').firstElementChild.textContent = song.title;
    show('on'); const ids = score.notesOf(song.read); for (const a of ids) for (const b of ids) if (a !== b) settle(a, b); // 손이 지나갈 길을 미리 풀어 둔다
    if (tones.wake()) tones.prepare(ids); go(LISTEN, 0);
  }
  /** 하던 것을 모두 멈춘다 */
  function halt() { seq++; beat.stop(); tones.hush(); lit = 0; $('count').textContent = ''; lock?.release().catch(() => {}); lock = null; $('pitch').setAttribute('aria-live', 'polite'); }
  function pause() { if (mode === 'on' && beat.on) ready(); }

  /* 걸음과 줄 */
  function go(to, index = at) { step = to; at = index; ready(); stand(step === SPOT ? song.spots[spot]?.a ?? now().id : now().id); }
  function line(d) { const to = song.read.lines[now().line + d]; if (step !== SPOT && to) go(step, to[0]); }
  /** 멈춰 있을 때 손을 그 음에 놓고, 다음에 바뀔 키를 보여 준다 */
  function stand(id) { hand(null, id); hint(id, step === SPOT ? song.spots[spot]?.b : song.read.notes[at + 1]?.id); app.place(id); paint(); }
  function ready(said = '') {
    halt(); const s = song.spots[spot];
    text = said || [`원곡: ${song.origin}. ${SONG_TONIC[song.id] === 48 ? '다' : '사'}장조로 불어요.`, first(), s ? score.spotIntro(s, song.call) : '이 곡에는 두 손이 갈리는 곳이 없어요.', `예비 박 ${song.beats}번 뒤에 시작해요. 바순으로 함께 불어 보세요. 앱의 소리는 작게 나요.`][step]; paint();
  }
  const first = () => score.preview(now().id, song.read.notes[at + 1]?.id, song.call);

  /* 이어서 연주 */
  /** soon: 예비 박 없이(연주하는 동안 빠르기나 줄 되풀이를 바꾼 때) */
  function play(soon = false) {
    app.quiet(); halt(); const mine = seq, count = step === ALONG && !soon ? song.beats : 0, plan = score.playPlan(song.read, { index: at, loop, spot: step === SPOT ? song.spots[spot] : null }), start = plan.list[0].id;
    if (step !== SPOT) at = plan.first; hint(); hand(null, start); app.place(start); // 첫 음의 손을 먼저 잡는다
    beat.start(plan, {
      beat: secondsPerBeat(song.bpm, speed[step]), count, loud: step === ALONG ? GUIDE : 1,
      onNote(q, after) { if (q.index !== undefined) at = q.index; lit = 1; text = score.preview(q.id, after?.id, song.call); hint(q.id, after?.id); app.place(q.id); paint(); },
      onCount(n) { $('count').textContent = n || ''; }, onLit(n) { lit = n; dots(); },
      onEnd() { ready(step === ALONG ? finished(speed[ALONG]) : '끝까지 들었어요.'); }, onStuck() { ready('소리가 멎어서 연습도 멈췄어요. 다시 눌러 주세요.'); },
    });
    text = count ? score.countIn(start, song.call) : '시작해요.'; $('pitch').setAttribute('aria-live', 'off'); paint(); // 연주하는 동안에는 음마다 읽지 않는다
    navigator.wakeLock?.request('screen').then(l => { if (mine === seq) lock = l; else l.release(); }).catch(() => {}); // 연주하는 동안 화면이 꺼지지 않게 부탁한다
  }
  const again = () => { if (beat.on) play(true); else paint(); };

  /* 한 음씩 */
  /** 지금 음을 들려준다. wait: 손이 다 될 때까지 기다리는 때(초) */
  async function sound(wait = 0) { app.quiet(); tones.hush(); const mine = ++seq, id = app.current(); if (!tones.wake()) return app.inform('이 브라우저에서 소리를 낼 수 없어요.'); await tones.prepare([id]); if (mine === seq) tones.play(id, tones.time + 0.03 + wait, 1.2); }
  function turn(d) { const to = at + d >= song.read.notes.length ? 0 : at + d; if (to < 0) return; const a = now().id; at = to; const b = now().id; text = first(); stand(b); sound(a === b ? 0 : settle(a, b) * HAND_MOVE); }

  /* 화면 */
  function paint() {
    if (mode !== 'on') return; const { lines } = song.read, l = now().line, run = beat.on; strip(run); $('instruction').textContent = text;
    $('lineNo').textContent = step === SPOT ? '' : `${l + 1} / ${lines.length}줄`; for (const [id, d] of [['prevLine', -1], ['nextLine', 1]]) $(id).disabled = step === SPOT || !lines[l + d];
    [...$('steps').children].forEach((b, i) => b.setAttribute('aria-pressed', i === step)); acts(run);
  }
  function acts(run) {
    const b = (act, label, { sign = '', main = false, on } = {}) => `<button data-act="${act}"${main ? ' class="main"' : ''}${on === undefined ? '' : ` aria-pressed="${on}"`}>${sign ? icon(sign) : ''}<span>${label}</span></button>`, end = at === song.read.notes.length - 1;
    const html = (step === ONE ? [b('back', '이전 음'), b('sound', '다시 듣기', { sign: 'speaker' }), b('turn', end ? '처음으로' : '다음 음', { main: true })]
      : [run ? b('halt', '멈추기', { sign: 'stop', main: true }) : b('play', ['듣기', '', '되풀이', '시작'][step], { sign: 'play', main: true }), b('speed', `빠르기 ${Math.round(speed[step] * 100)}%`), ...(step === SPOT ? [] : [b('loop', '줄 되풀이', { on: loop })])]).join('');
    if (buttons === html) return; // 같은 단추이면 다시 만들지 않는다. 누르는 도중에 바뀌면 눌리지 않는다
    const el = $('acts'), act = el.contains(document.activeElement) ? document.activeElement.dataset.act : ''; el.innerHTML = buttons = html; if (act) (el.querySelector(`[data-act="${act}"]`) || el.firstElementChild).focus({ preventScroll: true });
  }
  /** 계이름 줄. 줄이 바뀔 때만 새로 만들고, 그 밖에는 칸의 표시만 옮긴다 */
  function strip(run) {
    const el = $('strip'), [from, to] = lineOf(), key = [song.id, step === SPOT, from].join();
    if (key !== drawn) {
      drawn = key; el.className = step === SPOT ? 'spots' : '';
      if (step === SPOT) { el.style.gridTemplateColumns = `repeat(${Math.max(1, song.spots.length)},minmax(0,1fr))`; el.innerHTML = song.spots.map((s, i) => `<li><button data-spot="${i}">${notes[s.a].sol} · ${notes[s.b].sol}<small>${score.spotText(s)}</small></button></li>`).join(''); }
      else {
        const list = song.read.notes.slice(from, to), hard = new Set(song.spots.map(s => s.key)); el.style.gridTemplateColumns = list.map((q, i) => `minmax(${i && q.bar !== list[i - 1].bar ? 30 : 24}px,${q.dur}fr)`).join(' ');
        el.innerHTML = list.map((q, i) => {
          const bar = i && q.bar !== list[i - 1].bar, h = i && hard.has(score.pairKey(list[i - 1].id, q.id));
          return `<li class="${[bar && 'bar', h && 'hard', q.last && 'breath'].filter(Boolean).join(' ')}" aria-label="${notes[q.id].sol} ${notes[q.id].name}, ${q.dur}박${h ? ', 어려운 곳' : ''}${q.last ? ', 뒤에 숨' : ''}"><b>${notes[q.id].sol}</b><small>${notes[q.id].name}</small>${q.dur >= 2 ? `<span class="dots">${'<u></u>'.repeat(q.dur)}</span>` : ''}</li>`;
        }).join('');
      }
    }
    if (step === SPOT) { el.querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-pressed', i === spot)); return; }
    [...el.children].forEach((li, i) => { const d = i - (at - from), s = d === 0 ? 'now' : d < 0 && run ? 'done' : d === 1 ? 'next' : ''; li.dataset.s = s; if (d === 0) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current'); }); dots();
  }
  /** 두 박 이상인 음: 지나간 박만큼 점을 채운다 */
  function dots() { const from = lineOf()[0]; [...$('strip').children].forEach((li, i) => li.querySelectorAll('.dots u').forEach((u, j) => u.classList.toggle('lit', i === at - from && j < lit))); }

  /* 누르기 */
  function press(act) {
    if (act === 'play') play(); else if (act === 'halt') ready(); else if (act === 'turn') turn(1); else if (act === 'back') turn(-1); else if (act === 'sound') sound();
    else if (act === 'speed') { speed[step] = SPEEDS[(SPEEDS.indexOf(speed[step]) + 1) % SPEEDS.length]; again(); } else if (act === 'loop') { loop = !loop; again(); }
  }
  $('book').onclick = e => { const b = e.target.closest('button'); if (b) open(b.dataset.song); };
  $('steps').onclick = e => { const b = e.target.closest('button'); if (b) go(Number(b.dataset.step)); };
  $('acts').onclick = e => { const b = e.target.closest('button'); if (b) press(b.dataset.act); };
  $('strip').onclick = e => { const b = e.target.closest('[data-spot]'); if (!b) return; const run = beat.on; spot = Number(b.dataset.spot); go(SPOT); if (run) play(); };
  $('prevLine').onclick = () => line(-1); $('nextLine').onclick = () => line(1); $('songName').onclick = $('songClose').onclick = list;
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
  /** 단축키. 처리했거나 막아야 하면 true. 곡: Space 큰 단추, ← → 앞뒤 줄(한 음씩에서는 앞뒤 음), Esc 멈추기나 곡 고르기로. 곡 고르기: 숫자 1~5. Ctrl, Shift, Alt로 음을 고르는 단축키는 곡 묶음에서 듣지 않는다 */
  function key(e, digit, plain) {
    if (!mode) return false;
    if (mode === 'list') { if (!digit) return e.key === 'ArrowLeft' || e.key === 'ArrowRight'; if (!plain) return true; const s = songs[digit - 1]; if (s) { e.preventDefault(); open(s.id); } return true; }
    if (digit) return true; if (!plain) return false;
    if (e.key === 'Escape') { if (beat.on) ready(); else if (app.zoomed()) return false; else list(); } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { const d = e.key === 'ArrowLeft' ? -1 : 1; if (step === ONE) turn(d); else line(d); }
    else if (e.code === 'Space' && !e.target.closest('button,a,summary')) press(beat.on ? 'halt' : step === ONE ? 'turn' : 'play'); else return false;
    e.preventDefault(); return true;
  }
  return { list, leave, pause, key, sound, get mode() { return mode; }, get next() { return next; }, get text() { return text; } };
}
