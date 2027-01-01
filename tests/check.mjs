// 곡 자료와 낮은 음의 자료, 계산, 안내 문장을 본다. 실행: node tests/check.mjs (저장소의 맨 위 폴더에서, Node 22 이상). 설치할 것은 없다
import assert from 'node:assert/strict';
import { engineNotes, load, tables } from './load.mjs';

const get = load(['songs', 'score']), { notes, keys } = tables(get), LOW = get('LOW_NOTES'), SONGS = get('SONGS'), TONIC = get('SONG_TONIC'), SPEEDS = get('SPEEDS');
const score = get('createScore')({ notes, keys }), [secondsPerBeat, finished, strokeAt, soundFor, handTime] = ['secondsPerBeat', 'finished', 'strokeAt', 'soundFor', 'handTime'].map(get);
const read = id => score.readSong(SONGS.find(s => s.id === id), TONIC[id]), plain = x => JSON.parse(JSON.stringify(x)), same = (a, b, m) => assert.deepEqual(plain(a), plain(b), m); let groups = 0;
const group = (title, run) => { try { run(); groups++; } catch (e) { console.error('맞지 않습니다: ' + title + '\n  ' + e.message); process.exit(1); } };

group('낮은 음: 높이와 이름이 맞고, 누르는 키가 3D 손 자료와 같다', () => {
  const steps = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }, sol = { C: '도', D: '레', E: '미', F: '파', G: '솔', A: '라', B: '시' }, engine = engineNotes();
  same(Object.keys(LOW), ['G2', 'A2', 'B2', 'C3', 'D3', 'E3', 'G3']);
  for (const [id, n] of Object.entries(LOW)) {
    assert.equal(n.midi, 12 * (Number(id[1]) + 1) + steps[id[0]], id); assert.equal(n.sol, sol[id[0]], id); assert.equal(n.name, id); assert.ok(n.how.endsWith('요.'), id);
    const { on, half = [], flick = [] } = engine[id]; assert.equal(flick.length, 0, id + ': 잠깐 치는 키가 있음'); same(Object.keys(n.keys).sort(), [...on].sort(), id); for (const k of on) assert.equal(n.keys[k], half.includes(k) ? 'half' : 'on', `${id} ${k}`);
    assert.equal(n.keys.wh, 'on', id + ': 위스퍼 키'); assert.ok(Object.keys(n.keys).every(k => k in keys), id);
  }
});

group('곡: id가 겹치지 않고, 곡마다 조와 원곡과 빠르기가 있다', () => {
  assert.equal(new Set(SONGS.map(s => s.id)).size, SONGS.length); same(Object.keys(TONIC).sort(), SONGS.map(s => s.id).sort());
  for (const s of SONGS) { assert.ok(s.origin.trim(), s.title); assert.ok(s.bpm > 0 && s.beats > 0, s.title); }
});

group('곡: 마디마다 박이 맞고, 부르는 계이름이 가락을 그 조로 옮긴 것과 같다', () => {
  const move = { 사: { 도: '솔', 레: '라', 미: '시', 파: '도', 솔: '레', 라: '미' }, 다: { 도: '도', 레: '레', 미: '미', 솔: '솔', 라: '라' } };
  for (const s of SONGS) {
    const r = read(s.id); r.bars.forEach((sum, k) => assert.ok(Math.abs(sum - s.beats) < 1e-9, `${s.title}: ${k + 1}째 마디의 박이 ${sum}`)); assert.equal(r.lines.length, s.lines.length); same(r.notes.filter(x => x.last).map(x => x.index), r.lines.map(([, to]) => to - 1));
    const words = s.lines.join(' ').replaceAll('|', ' ').trim().split(/\s+/).map(t => t.split(':')[0].replace('낮은', '')); same(r.notes.map(x => notes[x.id].sol), words.map(w => move[TONIC[s.id] === 43 ? '사' : '다'][w]), s.title);
  }
});

group('곡: 읽을 수 없는 음과 쓰지 않는 음은 곡 이름과 그 글을 알려 준다', () => {
  const bad = line => () => score.readSong({ ...SONGS[0], lines: [line] }, 43);
  assert.throws(bad('미 레 도♭ 레'), /비행기: 읽을 수 없는 음이에요 \(도♭\)/); assert.throws(bad('미:0 레'), /읽을 수 없는 음이에요 \(미:0\)/); assert.throws(bad('시 도'), /비행기: 곡에 쓰는 음 일곱 개에 없는 음이에요 \(시\)/);
});

group('곡: 크기, 쓰는 음, 한 음 옮길 때 바뀌는 손가락', () => {
  const facts = Object.fromEntries(SONGS.map(s => { const r = read(s.id), c = r.notes.slice(1).map((x, i) => score.changes(r.notes[i].id, x.id).length).filter(Boolean); return [s.id, [r.notes.length, r.bars.length, r.beats, score.notesOf(r).join(' '), Number((c.reduce((a, b) => a + b, 0) / c.length).toFixed(1)), Math.max(...c)]]; }));
  same(facts, { airplane: [25, 8, 32, 'G2 A2 B2 D3', 1.1, 2], butterfly: [54, 16, 64, 'G2 A2 B2 C3 D3', 1.4, 2], twinkle: [42, 12, 48, 'G2 A2 B2 C3 D3 E3', 1.5, 4], ode: [30, 8, 32, 'G2 A2 B2 C3 D3', 1, 1], arirang: [57, 16, 48, 'G2 A2 C3 D3 E3 G3', 1.4, 7] });
});

group('어려운 곳', () => {
  const spots = id => { const r = read(id), call = score.callIn(r); return score.hardSpots(r).map(s => `${call(s.a)}·${call(s.b)} ${score.spotText(s)} ${s.times}`); };
  same(spots('airplane'), ['시·레 손가락 2개 2']); same(spots('butterfly'), ['레·시 손가락 2개 7', '도·라 손가락 2개 3', '솔·시 손가락 2개 2']); same(spots('twinkle'), ['솔·레 손가락 4개 3', '라·레 손가락 3개 1']);
  same(spots('ode'), ['시·도 한 손과 두 손 4']); same(spots('arirang'), ['솔(G3)·미 반 구멍 1', '도·솔(G3) 반 구멍 1', '라·도 손가락 2개 9']);
});

group('재생 계획과 차례: 처음부터, 중간부터, 줄 되풀이, 어려운 곳', () => {
  const r = read('airplane'), whole = score.playPlan(r), mid = score.playPlan(r, { index: 3 }), line = score.playPlan(r, { index: 9, loop: true }), [spot] = score.hardSpots(r), two = score.playPlan(r, { index: 3, spot });
  same([whole.list.length, whole.beats, whole.cycle, whole.first], [25, 32, false, 0]); same([mid.list.length, mid.beats, mid.first, mid.list[0].at], [22, 29, 3, 0]); assert.equal(score.playPlan(r, { index: 24 }).first, 0, '마지막 음에서 시작하면 처음부터');
  same([line.first, line.list.length, line.beats, line.cycle], [7, 6, 8, true]); same([two.list.map(q => q.at), two.beats, two.cycle, two.first], [[0, 2], 4, true, 3]); assert.equal(strokeAt(whole, 25), null); assert.equal(strokeAt(whole, -1), null);
  same([strokeAt(whole, 0).gap, strokeAt(whole, 7).at, strokeAt(whole, 7).gap, strokeAt(whole, 7).prev], [null, 8, 2, 'B2']); same([strokeAt(line, 6).at, strokeAt(line, 6).gap, strokeAt(line, 6).prev], [8, 2, 'D3']); assert.equal(strokeAt(line, 600).at, 800);
});

group('때: 음 사이가 끊기고, 줄 끝에 숨 쉴 틈이 있고, 손의 움직임이 서로 겹치지 않는다', () => {
  assert.equal(secondsPerBeat(100, 0.5), 1.2); let least = 9;
  for (const s of SONGS) for (const v of SPEEDS) { const list = read(s.id).notes, beat = secondsPerBeat(s.bpm, v); list.forEach((x, i) => {
    const sec = x.dur * beat; least = Math.min(least, sec); assert.ok(soundFor(sec, x.last) < sec && soundFor(sec, x.last) >= sec * 0.69); assert.ok(sec - soundFor(sec, x.last) >= 0.05);
    if (i && i < list.length - 1) { const gap = list[i - 1].dur * beat, a = handTime(gap, sec), b = handTime(sec, list[i + 1].dur * beat); assert.ok(a <= 0.45 && 0.85 * a + 0.9 * b <= sec + 1e-9, s.title); }
  }); }
  assert.ok(Math.abs(least - 0.3) < 1e-9); assert.ok(get('AHEAD') < least);
});

group('안내 문장', () => {
  const call = score.callIn(read('airplane')), ari = score.callIn(read('arirang')), say = score.preview;
  assert.equal(say('B2', 'A2', call), '다음은 라예요. 오른손 중지를 눌러요.'); assert.equal(say('B2', 'B2', call), '다음도 시예요. 손은 그대로 두고 혀로 다시 시작해요.'); assert.equal(say('D3', 'B2', call), '다음은 시예요. 왼손 약지와 오른손 검지를 눌러요.');
  assert.equal(say('G2', 'D3', call), '다음은 레예요. 왼손 약지와 오른손 세 손가락을 떼요.'); assert.equal(say('A2', 'D3', call), '다음은 레예요. 왼손 약지와 오른손 검지, 중지를 떼요.'); assert.equal(say('A2', 'G2', ari), '다음은 솔(G2)이에요. 오른손 약지를 눌러요.');
  assert.equal(say('C3', 'G3', ari), '다음은 솔(G3)이에요. 왼손 검지로 구멍을 반만 덮고, 새끼로 미♭ 키를 누르고, 오른손 세 손가락을 눌러요.'); assert.equal(say('G3', 'E3', ari), '다음은 미예요. 왼손 검지로 구멍을 다 덮고, 나머지 손가락은 모두 떼요.'); assert.equal(say('G2', undefined, call), '마지막 음이에요.');
  assert.equal(score.countIn('B2', call), '곧 시작해요. 첫 음은 시예요. 숨을 들이쉬어요.'); assert.equal(score.spotIntro(score.hardSpots(read('airplane'))[0], call), '시와 레를 두 박씩 오가요. 왼손 약지와 오른손 검지가 함께 움직여요.'); assert.equal(finished(0.5), '끝까지 했어요. 다음에는 70%로 해 보세요.'); assert.equal(finished(1), '제 빠르기로 끝까지 했어요.');
});

console.log(`모두 맞습니다: 낮은 음 ${Object.keys(LOW).length}개, 곡 ${SONGS.length}개 ${SONGS.reduce((n, s) => n + read(s.id).notes.length, 0)}음, 검사 ${groups}묶음`);
