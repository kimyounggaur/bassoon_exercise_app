// 박자(beat.js)와 소리(tone.js)를 화면 없이 돌려, 다섯 곡의 소리가 박에 정확히 맡겨지고 손이 먼저 움직이는지, 낮은 음의 소리가 제 높이로 끊김 없이 나는지 본다.
// 실행: node tests/play.mjs (저장소의 맨 위 폴더에서, Node 22 이상). 설치할 것은 없다. 소리를 듣거나 화면을 보는 검사는 아니다
import assert from 'node:assert/strict';
import { load, tables } from './load.mjs';

/* 흉내 시계: 시간을 손으로 흘린다. busy(몇째)는 화면을 그리느라 타이머가 늦는 때(ms) */
let T = 0, ids = 0, jobs = [], busy = () => 0, turns = 0;
const add = (f, ms, every = 0) => (jobs.push({ id: ++ids, at: T + (ms || 0), f, every }), ids), del = id => { jobs = jobs.filter(j => j.id !== id); }, rest = async () => { for (let i = 0; i < 12; i++) await null; };
async function flow(ms) { const end = T + ms; await rest(); for (;;) { const j = jobs.sort((a, b) => a.at - b.at)[0]; if (!j || j.at > end) break; T = Math.max(T, j.at) + busy(turns++); if (j.every) j.at = T + j.every; else del(j.id); j.f(); await rest(); } T = Math.max(T, end); }

/* 흉내 소리판: 맡긴 때와 크기만 적는다 */
let log = [], stuck = false, frozen = 0, dead = false;
class Board {
  state = 'suspended'; sampleRate = 8000; destination = {}; outputLatency = 0.03; t0 = 0;
  get currentTime() { return stuck ? frozen : this.state === 'running' ? (T - this.t0) / 1000 : 0; }
  resume() { if (!dead && this.state !== 'running') { this.state = 'running'; this.t0 = T; } return Promise.resolve(); }
  createGain() { const gain = { value: 1, set: [], cut: null, setValueAtTime: (v, t) => gain.set.push([v, t]), linearRampToValueAtTime: (v, t) => gain.set.push([v, t]), exponentialRampToValueAtTime() {}, setTargetAtTime: (v, t) => { gain.cut = t; }, cancelScheduledValues() {} }; return { gain, connect: d => d, disconnect() {} }; }
  createBuffer(c, n, rate) { const d = new Float32Array(n); return { rate, getChannelData: () => d }; }
  #source(kind) { const s = { kind, frequency: {}, stops: [], disconnect() {}, connect: g => { s.out = g; return g; }, start: t => { s.t = t; s.booked = this.currentTime; log.push(s); }, stop: t => s.stops.push(t) }; return s; }
  createBufferSource() { return this.#source('tone'); } createOscillator() { return this.#source('click'); }
}

const get = load(['songs', 'score', 'tone', 'beat'], { performance: { now: () => T }, setTimeout: add, setInterval: (f, ms) => add(f, ms, ms), clearTimeout: del, clearInterval: del, atob });
const { notes, keys } = tables(get), score = get('createScore')({ notes, keys }), [secondsPerBeat, strokeAt, soundFor, handTime, makeTone, sustain, level] = ['secondsPerBeat', 'strokeAt', 'soundFor', 'handTime', 'makeTone', 'sustain', 'level'].map(get), SPEEDS = get('SPEEDS'), GUIDE = get('GUIDE'), LOW = Object.keys(get('LOW_NOTES'));
const songs = get('SONGS').map(s => ({ ...s, read: score.readSong(s, get('SONG_TONIC')[s.id]) })), board = new Board(), tones = get('createTones')({ audio: () => board, notes }), hands = [], settle = (a, b) => 0.3 + ((notes[a].midi * 7 + notes[b].midi) % 6) / 10; // 0.3~0.8: 음마다 손이 다 되는 때가 다르다
const beat = get('createBeat')({ tones, settle, hand: (a, b, time) => hands.push({ a, b, time, at: T / 1000 }) }), near = (a, b, e = 1e-6) => Math.abs(a - b) <= e; let groups = 0, count = 0;
const group = async (title, run) => { log = []; busy = () => 0; try { await run(); beat.stop(); groups++; } catch (e) { console.error('맞지 않습니다: ' + title + '\n  ' + e.message); process.exit(1); } };
/** 계획을 돌려 음이 난 순간, 예비 박, 끝을 적는다 */
async function play(plan, sec, count = 0, loud = 1, ms = 1e9) {
  const got = { notes: [], counts: [], lits: [], end: false, stuck: false }; log = []; hands.length = 0;
  beat.start(plan, { beat: sec, count, loud, onNote: (q, n) => got.notes.push([q, n, T / 1000]), onCount: n => got.counts.push(n), onLit: n => got.lits.push(n), onEnd: () => { got.end = true; }, onStuck: () => { got.stuck = true; } });
  for (let t = 0; t < ms && beat.on; t += 50) await flow(50); return { ...got, tones: log.filter(s => s.kind === 'tone'), clicks: log.filter(s => s.kind === 'click') };
}
const ends = s => s.out.gain.set.at(-1)[1];

await group('곡: 모든 음이 박에 정확히 맡겨지고, 화면이 바빠도 밀리지 않는다', async () => {
  for (const s of songs) for (const v of SPEEDS) for (const [how, f] of [['한가함', () => 0], ['바쁨', k => [20, 90, 140, 30, 160][k % 5]]]) {
    busy = f; const sec = secondsPerBeat(s.bpm, v), plan = score.playPlan(s.read), r = await play(plan, sec, s.beats, GUIDE), where = `${s.title} ${v * 100}% ${how}`; assert.ok(r.end, where + ': 끝나지 않음'); assert.equal(r.tones.length, plan.list.length, where + ': 음의 수');
    const t0 = r.tones[0].t; r.tones.forEach((h, k) => { const q = plan.list[k]; assert.ok(near(h.t, t0 + q.at * sec), `${where}: ${k + 1}째 음이 박에서 어긋남`); assert.ok(h.t > h.booked, `${where}: ${k + 1}째 음을 늦게 맡김`); assert.ok(near(ends(h), h.t + soundFor(q.dur * sec, q.breath)), `${where}: ${k + 1}째 음의 길이`); if (k) assert.ok(h.t - ends(r.tones[k - 1]) > 0.049, `${where}: ${k + 1}째 음이 앞 음과 붙음`); assert.equal(h.out.gain.set[1][0], GUIDE); assert.ok(h.loop && h.loopEnd > h.loopStart); count++; });
    assert.equal(r.clicks.length, s.beats); r.clicks.forEach((c, k) => assert.ok(near(c.t, t0 - (s.beats - k) * sec), where + ': 딱 소리')); assert.deepEqual(r.counts, [...Array(s.beats).keys()].map(k => k + 1).concat(0), where + ': 예비 박의 수');
    assert.deepEqual(r.notes.map(([q]) => q.index), Array.from(plan.list, q => q.index), where + ': 알리는 차례'); assert.equal(r.notes.at(-1)[1], null);
  }
});

await group('손: 새 음의 손이 다 되는 때가 소리와 같고, 같은 음에서는 움직이지 않고, 앞 움직임이 끝난 뒤에 떠난다', async () => {
  for (const s of songs) for (const v of SPEEDS) {
    const sec = secondsPerBeat(s.bpm, v), plan = score.playPlan(s.read), r = await play(plan, sec), where = `${s.title} ${v * 100}%`, turns = plan.list.map((q, k) => strokeAt(plan, k)).filter(q => q.prev && q.prev !== q.id); assert.equal(hands.length, turns.length, where); let free = 0;
    hands.forEach((h, i) => { const q = turns[i], heard = board.t0 / 1000 + r.tones[q.k].t + board.outputLatency, done = h.at + settle(q.prev, q.id) * h.time; assert.ok(h.a === q.prev && h.b === q.id && h.time === handTime(q.gap * sec, q.dur * sec), where); assert.ok(done >= heard - 1e-6 && done < heard + 0.026, `${where}: ${q.k + 1}째 음의 손이 소리와 ${(done - heard).toFixed(3)}초 어긋남`); assert.ok(h.at >= free - 0.026, `${where}: ${q.k + 1}째 음의 손이 앞 움직임과 겹침`); free = h.at + h.time; });
    r.notes.forEach(([, , at], k) => { const heard = board.t0 / 1000 + r.tones[k].t + board.outputLatency; assert.ok(at >= heard - 1e-5 && at < heard + 0.026, `${where}: ${k + 1}째 음의 글이 어긋남`); });
  }
});

await group('되풀이: 줄 되풀이와 어려운 곳이 스무 바퀴를 돌아도 박이 같다', async () => {
  const s = songs.find(q => q.id === 'arirang'), sec = secondsPerBeat(s.bpm, 1), line = score.playPlan(s.read, { index: 9, loop: true }), [spot] = score.hardSpots(s.read), two = score.playPlan(s.read, { spot }); busy = k => (k % 7 ? 5 : 90);
  for (const plan of [line, two]) { const r = await play(plan, sec, 0, 1, plan.beats * sec * 20000); assert.ok(beat.on && !r.end); assert.ok(r.tones.length >= plan.list.length * 19); r.tones.forEach((h, k) => assert.ok(near(h.t, r.tones[0].t + strokeAt(plan, k).at * sec, 1e-5))); beat.stop(); }
});

await group('긴 음: 지나간 박을 하나씩 알린다', async () => { const r = await play(score.playPlan(songs[0].read, { index: 23 }), 0.6); assert.deepEqual(r.lits, [1, 1, 2, 3, 4]); });

await group('화면이 0.6초 멎었다 풀려도 그 뒤의 음은 제 박에 난다', async () => {
  const s = songs[1], sec = secondsPerBeat(s.bpm, 1), plan = score.playPlan(s.read); let k = 0; busy = () => (++k === 200 ? 600 : 0); const r = await play(plan, sec); assert.ok(r.end); assert.ok(r.tones.length >= plan.list.length - 2, '건너뛴 음이 둘보다 많음');
  const t0 = r.tones[0].t, grid = plan.list.map(q => t0 + q.at * sec), off = r.tones.filter(h => !grid.some(g => near(h.t, g))); assert.ok(off.length <= 1 && off.every(h => grid.some(g => h.t - g > 0 && h.t - g < 0.11)));
});

await group('멈춤: 미리 맡긴 소리까지 0.1초 안에 멎고, 더 맡기지 않는다', async () => {
  const s = songs[1], plan = score.playPlan(s.read), sec = secondsPerBeat(s.bpm, 1);
  for (let ms = 100; ms < 3000; ms += 85) { await play(plan, sec, 0, 1, ms); const n = log.length, now = board.currentTime; beat.stop(); await flow(2000); assert.equal(log.length, n); for (const h of log) assert.ok(ends(h) <= now || (h.out.gain.cut === now && h.stops.at(-1) <= now + 0.08 + 1e-9), '멎지 않은 소리'); }
});

await group('소리판이 도중에 멎으면 1초 뒤에 알리고 멈춘다', async () => { const plan = score.playPlan(songs[0].read); await play(plan, 0.6, 0, 1, 2000); frozen = board.currentTime; stuck = true; const r = await play(plan, 0.6, 0, 1, 3000); stuck = false; assert.ok(r.stuck && !beat.on); });

await group('소리판을 열 수 없으면 화면의 시계로 소리 없이 끝까지 간다', async () => {
  dead = true; const quiet = get('createBeat')({ tones: get('createTones')({ audio: () => new Board(), notes }), settle: () => 0, hand() {} }), s = songs[0], got = []; let end = false; log = [];
  quiet.start(score.playPlan(s.read), { beat: 0.6, onNote: q => got.push([q.index, T]), onCount() {}, onLit() {}, onEnd: () => { end = true; }, onStuck: () => assert.fail('멎음') }); await flow(23000); dead = false;
  assert.ok(end && got.length === 25 && log.length === 0); got.forEach(([, t], k) => assert.ok(Math.abs((t - got[0][1]) / 1000 - s.read.notes[k].beat * 0.6) < 0.03));
});

/** 그 주파수의 세기(dB) */
const power = (data, hz, rate) => { let a = 0, b = 0; for (let i = 0; i < data.length; i++) { a += data[i] * Math.cos(2 * Math.PI * hz * i / rate); b += data[i] * Math.sin(2 * Math.PI * hz * i / rate); } return 20 * Math.log10(2 * Math.hypot(a, b) / data.length + 1e-9); };
await group('낮은 음의 소리: 높이가 맞고, 가장 센 배음이 바순의 봉우리(430~600Hz)에 있고, 되풀이하는 자리가 매끄럽다', () => {
  for (const id of LOW) for (const rate of [44100, 48000]) {
    const { midi } = notes[id], pitch = 440 * 2 ** ((midi - 69) / 12), { data, from, to } = makeTone(midi, rate), real = Math.round(pitch) * rate / (to - from); assert.ok(Math.abs(1200 * Math.log2(real / pitch)) < 0.1, id + ': 높이'); assert.ok(near(level(data), 0.2, 1e-4)); assert.ok(data.every(v => Math.abs(v) < 0.6), id + ': 너무 큼');
    let step = 0; for (let i = 1; i < data.length; i++) step = Math.max(step, Math.abs(data[i] - data[i - 1])); assert.ok(Math.abs(data[from] - data[to - 1]) <= step, id + ': 이음매');
    const list = Array.from({ length: 12 }, (_, i) => [power(data, real * (i + 1), rate), real * (i + 1)]).sort((a, b) => b[0] - a[0]); assert.ok(list[0][1] > 430 && list[0][1] < 600, `${id}: 가장 센 배음 ${Math.round(list[0][1])}Hz`); assert.ok(power(data, real * 1.5, rate) < list[0][0] - 40, id + ': 엉뚱한 소리');
  }
});

await group('소리 파일: 3초짜리 소리를 파일처럼 넣어도 되풀이하는 자리가 매끄럽고 크기가 고르다', () => {
  const rate = 44100, hz = 98.6, file = Float32Array.from({ length: rate * 3 }, (_, i) => { const t = i / rate, swell = Math.min(1, t / 0.08) * Math.min(1, Math.max(0, (2.6 - t) / 0.2)) * (1 - 0.06 * t); return t < 0.1 ? 0 : swell * (0.2 * Math.sin(2 * Math.PI * hz * t) + 0.5 * Math.sin(2 * Math.PI * hz * 5 * t + 1)); });
  const { data, from, to } = sustain(file, 43, rate), long = new Float32Array(rate * 5); for (let i = 0, p = 0; i < long.length; i++) { long[i] = data[p++]; if (p >= to) p = from; }
  let step = 0; for (let i = 1; i < long.length; i++) step = Math.max(step, Math.abs(long[i] - long[i - 1])); assert.ok(step < 0.2 * 1.6 * 2 * Math.PI * hz * 5 / rate * 1.3, '이음매에서 튐'); const parts = Array.from({ length: 45 }, (_, i) => level(long, rate * 0.3 + i * 4410, rate * 0.3 + (i + 1) * 4410)); assert.ok(Math.min(...parts) > 0.17 && Math.max(...parts) < 0.23, '크기가 고르지 않음');
  assert.throws(() => sustain(new Float32Array(1000), 43, rate), /너무 짧아요/);
});

console.log(`모두 맞습니다: 곡 ${songs.length}개 × 빠르기 ${SPEEDS.length}가지 × 화면 두 가지, ${count}음, 검사 ${groups}묶음`);
