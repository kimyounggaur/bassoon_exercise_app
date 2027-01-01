// 곡의 계산: 곡 읽기, 두 운지 견주기, 어려운 곳, 재생 계획, 때, 안내 문장.
// 화면과 소리와 3D를 모르는 함수만 둔다. 검사(tests/)도 이 파일을 쓴다
const SPEEDS = [0.5, 0.7, 1];   // 빠르기
const GUIDE = 0.45;             // 따라 연주에서 길잡이 소리의 크기
const START = 0.25;             // 누른 뒤 첫 박까지의 틈(초)
const AHEAD = 0.25;             // 소리를 이만큼 앞까지 미리 맡긴다(초). 가장 짧은 음(0.3초)보다 짧아야 한다
const SPOT_BEATS = 2;           // 어려운 곳에서 한 음의 박 수
const HAND_MOVE = 0.45;         // 3D 손이 평소에 움직이는 시간(초). src/3d/stage.js의 MOVE와 같아야 한다
const HAND_SHARE = 0.55;        // 짧은 음에서는 앞뒤 음 길이의 이만큼 안에서 움직인다. 0.57을 넘으면 앞 움직임과 겹칠 수 있다

/** notes: 음의 표(낮은 음까지 더한 것), keys: 키의 표(data.json의 keys) */
function createScore({ notes, keys }) {
  const SOLFEGE = ['도', '도♯', '레', '레♯', '미', '파', '파♯', '솔', '솔♯', '라', '라♯', '시'];
  const byMidi = new Map(Object.keys(LOW_NOTES).map(id => [notes[id].midi, id]));

  /* 곡 읽기: 적힌 계이름 → 도에서의 반음 수 → 높이 → 곡에 쓰는 낮은 음.
     값: notes[{ id, beat(처음부터의 박), dur, line, bar, index, last(줄의 끝인가) }], lines[[처음, 끝 다음]], bars[마디마다 박의 합], beats */
  function readSong(song, tonic) {
    const list = [], lines = [], bars = []; let beat = 0;
    song.lines.forEach((text, line) => {
      const from = list.length;
      for (const barText of text.split('|')) {
        let sum = 0;
        for (const token of barText.trim().split(/\s+/)) {
          const [raw, len] = token.split(':'); let name = raw, octave = 0;
          while (name.startsWith('낮은')) { octave -= 12; name = name.slice(2); }
          while (name.startsWith('높은')) { octave += 12; name = name.slice(2); }
          const degree = SOLFEGE.indexOf(name), dur = len === undefined ? 1 : Number(len);
          if (degree < 0 || !(dur > 0)) throw new Error(`${song.title}: 읽을 수 없는 음이에요 (${token})`);
          const id = byMidi.get(tonic + degree + octave);
          if (!id) throw new Error(`${song.title}: 곡에 쓰는 음 일곱 개에 없는 음이에요 (${token})`);
          list.push({ id, beat, dur, line, bar: bars.length, index: list.length, last: false }); beat += dur; sum += dur;
        }
        bars.push(sum);
      }
      list.at(-1).last = true; lines.push([from, list.length]);
    });
    return { notes: list, lines, bars, beats: beat };
  }
  /** 곡이 쓰는 음들(낮은 음부터) */
  const notesOf = read => [...new Set(read.notes.map(x => x.id))].sort((a, b) => notes[a].midi - notes[b].midi);

  /* 두 운지 견주기: 바뀌는 키마다 { key, was, now }. 값은 on, half, off */
  const held = (id, key) => { const v = notes[id].keys[key]; return v === 'on' || v === 'half' ? v : 'off'; };
  const changes = (a, b) => Object.keys(keys).map(key => ({ key, was: held(a, key), now: held(b, key) })).filter(c => c.was !== c.now);
  /** 어려움: 바뀌는 손가락 하나에 1점, 반 구멍을 만들거나 풀면 2점 더하기 */
  const hardness = (a, b) => changes(a, b).reduce((n, c) => n + (c.was === 'half' || c.now === 'half' ? 3 : 1), 0);
  const pairKey = (a, b) => [a, b].sort((x, y) => notes[x].midi - notes[y].midi).join('-');
  /** 어려운 곳: 2점 이상인 짝을 어려운 순, 자주 나오는 순, 먼저 나오는 순으로 많아야 most개. 방향만 다른 짝은 하나로 친다.
   *  그런 짝이 없는 곡에서는 두 손이 갈리는 짝(한 음은 오른손을 쓰고 한 음은 쓰지 않는다) 하나를 고른다 */
  function hardSpots(read, most = 3) {
    const found = new Map(), right = id => Object.keys(keys).some(k => k.startsWith('rh') && held(id, k) !== 'off');
    for (let i = 1; i < read.notes.length; i++) {
      const a = read.notes[i - 1].id, b = read.notes[i].id; if (a === b) continue;
      const key = pairKey(a, b), seen = found.get(key);
      if (seen) seen.times++; else found.set(key, { a, b, key, score: hardness(a, b), cross: right(a) !== right(b), times: 1, at: i });
    }
    const all = [...found.values()].sort((x, y) => y.score - x.score || y.times - x.times || x.at - y.at), hard = all.filter(s => s.score >= 2);
    return hard.length ? hard.slice(0, most) : all.filter(s => s.cross).slice(0, 1);
  }
  const spotText = s => { const n = changes(s.a, s.b).length, half = changes(s.a, s.b).some(c => c.was === 'half' || c.now === 'half'); return half ? '반 구멍' : n > 1 ? `손가락 ${n}개` : '한 손과 두 손'; };

  /* 재생 계획. 어려운 곳이면 두 음을 두 박씩(멈출 때까지), 줄 되풀이면 지금 줄(멈출 때까지), 아니면 지금 음부터 끝까지(한 번).
     값: list[{ id, at(이 재생의 처음부터의 박), dur, breath(뒤에 숨을 쉬는가), index? }], beats(한 바퀴의 박), cycle(되풀이하는가), first(화면이 가 있을 음) */
  function playPlan(read, { index = 0, loop = false, spot = null } = {}) {
    if (spot) return { list: [spot.a, spot.b].map((id, k) => ({ id, at: k * SPOT_BEATS, dur: SPOT_BEATS, breath: false })), beats: 2 * SPOT_BEATS, cycle: true, first: index };
    const { notes: list, lines } = read; let from = index, to = list.length;
    if (loop) [from, to] = lines[list[index].line]; else if (from >= list.length - 1) from = 0; // 마지막 음에 있으면 처음부터
    const start = list[from].beat, last = list[to - 1];
    return { list: list.slice(from, to).map(x => ({ id: x.id, at: x.beat - start, dur: x.dur, breath: x.last, index: x.index })), beats: last.beat + last.dur - start, cycle: loop, first: from };
  }

  /* 안내 문장. 앱의 말투(~해요)와 손가락 이름을 그대로 쓴다 */
  const last = text => (text.charCodeAt(text.length - 1) - 0xac00) % 28; // 0이면 받침이 없다
  const eul = text => text + (last(text) ? '을' : '를'), ida = (text, sol = text) => text + (last(sol) ? '이에요' : '예요');
  /** 음을 부르는 이름. 같은 계이름이 두 높이로 나오는 곡(아리랑의 솔)에서는 음이름을 붙인다 */
  const callIn = read => { const ids = notesOf(read), twice = id => ids.some(x => x !== id && notes[x].sol === notes[id].sol); return id => notes[id].sol + (twice(id) ? `(${notes[id].name})` : ''); };
  function fingers(list) { // ['왼손 약지', '오른손 검지', …] → '왼손 약지와 오른손 검지'
    const both = new Set(list.map(k => keys[k][0][0])).size > 1, parts = ['왼손', '오른손'].map(hand => {
      const mine = list.filter(k => keys[k][0].startsWith(hand)); if (!mine.length) return '';
      const main = mine.filter(k => /^[lr]h[123]$/.test(k)), names = mine.map(k => keys[k][0].split(' ')[1]);
      if (main.length === 3 && mine.length === 3) return `${hand} 세 손가락`;
      return `${hand} ` + (both || names.length < 2 ? names.join(', ') : names.slice(0, -1).join(', ') + '와 ' + names.at(-1));
    }).filter(Boolean);
    return parts.join(last(parts[0]) ? '과 ' : '와 ');
  }
  /** 무엇을 누르고 떼는지 한 문장으로. '오른손 중지를 눌러요.' */
  function moveText(a, b) {
    const list = changes(a, b), half = list.find(c => c.now === 'half'), full = list.find(c => c.was === 'half' && c.now === 'on'), rest = list.filter(c => c !== half && c !== full);
    const down = rest.filter(c => c.now === 'on').map(c => c.key), up = rest.filter(c => c.now === 'off').map(c => c.key), plain = down.filter(k => /^[lr]h[123]$/.test(k)), other = down.filter(k => !plain.includes(k)), out = [];
    if (half) out.push([`${keys[half.key][0]}로 구멍을 반만 덮`, '고', '어요']); if (full) out.push([`${keys[full.key][0]}로 구멍을 다 덮`, '고', '어요']);
    for (const k of other) out.push([`${keys[k][0].replace('왼손 ', half ? '' : '왼손 ')}로 ${eul(keys[k][1])} `, '누르고', '눌러요']);
    if (plain.length) out.push([`${eul(fingers(plain))} `, '누르고', '눌러요']);
    const left = Object.keys(keys).filter(k => held(b, k) !== 'off' && !keys[k][0].includes('엄지') && k !== full?.key); // 떼고 난 뒤에 더 누르고 있는 손가락
    if (up.length) out.push([up.length > 3 && !left.length ? '나머지 손가락은 모두 ' : `${eul(fingers(up))} `, '떼고', '떼요']);
    return out.map(([text, more, end], i) => text + (i < out.length - 1 ? more : end)).join(', ') + '.';
  }
  function preview(id, next, call) {
    if (!next) return '마지막 음이에요.'; const name = ida(call(next), notes[next].sol);
    return id === next ? `다음도 ${name}. 손은 그대로 두고 혀로 다시 시작해요.` : `다음은 ${name}. ${moveText(id, next)}`;
  }
  const countIn = (first, call) => `곧 시작해요. 첫 음은 ${ida(call(first), notes[first].sol)}. 숨을 들이쉬어요.`;
  const spotIntro = (s, call) => { const list = changes(s.a, s.b).map(c => c.key), who = fingers(list), a = call(s.a), b = call(s.b); return `${a}${last(notes[s.a].sol) ? '과' : '와'} ${b}${last(notes[s.b].sol) ? '을' : '를'} 두 박씩 오가요. ${who}${last(who) ? '이' : '가'} ${list.length > 1 ? '함께 ' : ''}움직여요.`; };
  return { spotIntro, readSong, notesOf, changes, hardness, hardSpots, pairKey, spotText, playPlan, callIn, moveText, preview, countIn };
}

const secondsPerBeat = (bpm, speed) => 60 / (bpm * speed);
const finished = speed => { const next = SPEEDS[SPEEDS.indexOf(speed) + 1]; return next ? `끝까지 했어요. 다음에는 ${Math.round(next * 100)}%로 해 보세요.` : '제 빠르기로 끝까지 했어요.'; };
/** 계획의 n째 음(0부터, 되풀이하면 끝없이 이어진다). 끝났으면 null. at: 첫 음에서 센 박, prev: 바로 앞 음(첫 음은 null), gap: 앞 음이 난 뒤 이 음까지의 박(첫 음은 null) */
function strokeAt(plan, n) {
  const size = plan.list.length; if (n < 0 || (!plan.cycle && n >= size)) return null;
  const k = n % size, pass = Math.floor(n / size), x = plan.list[k], before = plan.list[k ? k - 1 : size - 1];
  return { ...x, k, at: pass * plan.beats + x.at, prev: n ? before.id : null, gap: n ? before.dur : null };
}
/** 실제로 소리가 나는 길이(초). sec: 음의 길이. 다음 음과 끊어 들리게 조금 일찍 끝내고, 줄의 끝에서는 숨 쉴 틈을 더 준다 */
const soundFor = (sec, breath) => sec - (breath ? Math.min(0.4, sec * 0.3) : Math.min(0.08, sec * 0.18));
/** 손이 옮겨 가는 데 쓰는 시간(초). before, after: 이 음의 앞 음과 이 음의 길이(초) */
const handTime = (before, after) => Math.min(HAND_MOVE, HAND_SHARE * Math.min(before, after));
