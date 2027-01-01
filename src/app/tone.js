// 곡에 쓰는 낮은 음의 소리. 때와 길이와 크기를 정해 미리 맡길 수 있다.
// 소리 파일(src/app/sounds/G2.mp3 …)을 넣고 빌드하면 그 소리를 쓰고, 없으면 계산해서 만든다.
// 어느 쪽이든 고른 부분을 되풀이해서(loop) 음이 아무리 길어도 끊기지 않는다
const LOUD = 0.2; // 소리의 평균 크기(RMS)를 모두 이 값으로 맞춘다. 앱이 쓰는 가온 도 소리와 비슷하다

// 배음의 세기: [주파수(Hz), 세기(dB)]. 262Hz부터는 앱에 든 가온 도 합성음에서 잰 값이고, 그 아래는 이어서 정한 값이다.
// 500Hz 근처가 가장 센 것이 바순 소리의 특징이라, 음이 낮아져도 이 봉우리는 제자리에 있어야 한다
const BODY = [[60, -36], [130, -28], [262, -22], [390, -14], [470, -10.5], [540, -10], [650, -16], [785, -21.5], [1046, -22], [1307, -31], [1569, -42], [2092, -46], [2615, -62], [3138, -64], [4200, -75]];
function strength(hz) {
  let i = 1; while (i < BODY.length - 1 && BODY[i][0] < hz) i++;
  const [[a, x], [b, y]] = [BODY[i - 1], BODY[i]], t = Math.log(hz / a) / Math.log(b / a);
  return 10 ** ((x + (y - x) * t) / 20);
}
const level = (data, from = 0, to = data.length) => { let s = 0; for (let i = from; i < to; i++) s += data[i] * data[i]; return Math.sqrt(s / Math.max(1, to - from)); };

/** 계산한 소리: 약 1초이고 끝이 처음과 이어진다. 값: { data, from, to }(되풀이할 자리, 표본의 수) */
function makeTone(midi, rate) {
  const pitch = 440 * 2 ** ((midi - 69) / 12), cycles = Math.round(pitch), size = Math.round(cycles * rate / pitch), data = new Float32Array(size), turn = 2 * Math.PI / size;
  for (let k = 1; k * pitch < 4200; k++) {
    // 배음 하나. 크기가 1초에 두세 번 아주 조금(±5%) 흔들려 전자음처럼 굳어 들리지 않는다
    const step = turn * cycles * k, sway = turn * (2 + (k * 7) % 4), amp = strength(k * pitch), cs = Math.cos(step), sn = Math.sin(step), cw = Math.cos(sway), sw = Math.sin(sway);
    let x = Math.cos(k * k * 2.4), y = Math.sin(k * k * 2.4), u = Math.cos(k * 1.7), v = Math.sin(k * 1.7);
    for (let i = 0; i < size; i++) { data[i] += amp * (1 + 0.05 * v) * y; let t = x * cs - y * sn; y = x * sn + y * cs; x = t; t = u * cw - v * sw; v = u * sw + v * cw; u = t; }
  }
  const gain = LOUD / level(data); for (let i = 0; i < size; i++) data[i] *= gain;
  return { data, from: 0, to: size };
}

/** 소리 파일: 고른 부분을 찾아 끝이 처음과 이어지게 겹친다. 값은 makeTone과 같다 */
function sustain(source, midi, rate) {
  const block = Math.round(rate / 50), loud = Array.from({ length: Math.floor(source.length / block) }, (_, i) => level(source, i * block, (i + 1) * block)), top = Math.max(...loud);
  const first = loud.findIndex(v => v > top * 0.05) * block, begin = loud.findIndex(v => v > top * 0.6) * block, end = loud.findLastIndex(v => v > top * 0.6) * block, long = end - begin;
  if (!(long > rate * 0.5)) throw new Error('소리가 너무 짧아요');
  // 한 번 떨리는 길이를 실제 소리에서 잰다: 정해진 높이의 위아래 3% 안에서 가장 비슷하게 겹치는 간격
  const want = rate / (440 * 2 ** ((midi - 69) / 12)), at = begin + Math.round(long * 0.4), many = 8, look = Math.round(want * 4);
  let best = -Infinity, lag = Math.round(want * many);
  for (let d = Math.round(want * many * 0.97); d <= want * many * 1.03; d++) { let s = 0; for (let i = 0; i < look; i++) s += source[at + i] * source[at + d + i]; if (s > best) { best = s; lag = d; } }
  const period = lag / many, size = Math.round(Math.max(1, Math.round(Math.min(rate, long * 0.4) / period)) * period), blend = Math.min(Math.round(rate * 0.12), Math.floor(size / 3), at - first), data = source.slice(first, at + size), from = at - first;
  for (let i = 0; i < blend; i++) { const t = (i + 0.5) / blend, a = from + size - blend + i; data[a] = data[a] * (1 - t) + data[from - blend + i] * t; } // 끝부분을 되풀이할 자리의 바로 앞부분으로 천천히 바꾼다
  const gain = LOUD / level(data, from, from + size); for (let i = 0; i < data.length; i++) data[i] *= gain;
  return { data, from, to: from + size };
}

/** audio(): 앱의 소리판(AudioContext)을 돌려준다. 만들 수 없으면 오류를 낸다. files: { G2: base64로 적은 소리 파일, … } */
function createTones({ audio, notes, files = {} }) {
  const kept = new Map(), playing = new Set(); let board = null;
  const make = async id => {
    const { midi } = notes[id]; let tone = null, soft = 0.03;
    if (files[id]) try { const sound = await board.decodeAudioData(Uint8Array.from(atob(files[id]), c => c.charCodeAt(0)).buffer); tone = sustain(sound.getChannelData(0), midi, sound.sampleRate); tone.rate = sound.sampleRate; soft = 0.008; } catch (error) { console.info(`${id} 소리 파일 대신 계산한 소리를 써요`, String(error)); }
    if (!tone) { tone = makeTone(midi, board.sampleRate); tone.rate = board.sampleRate; }
    const buffer = board.createBuffer(1, tone.data.length, tone.rate); buffer.getChannelData(0).set(tone.data);
    return { buffer, from: tone.from / tone.rate, to: tone.to / tone.rate, soft };
  };
  const keep = (source, gain) => { const one = { source, gain }; playing.add(one); source.onended = () => { playing.delete(one); source.disconnect(); gain.disconnect(); }; };
  return {
    /** 소리판을 깨운다. 사람이 누른 그 자리에서 불러야 휴대폰이 소리를 허락한다. 소리판이 없으면 false */
    wake() { try { board = audio(); if (board.state !== 'running') board.resume().catch(() => {}); return true; } catch { board = null; return false; } },
    get live() { return board?.state === 'running'; },
    get time() { return board.currentTime; },
    /** 맡긴 소리가 귀에 닿기까지 늦는 때(초) */
    get late() { const v = board?.outputLatency; return v > 0 ? Math.min(v, 0.25) : 0.05; },
    /** 쓸 음을 하나씩 준비한다. 한 번 준비한 음은 다시 만들지 않는다 */
    async prepare(ids) { for (const id of ids) { if (!board) return; if (!kept.has(id)) { kept.set(id, make(id)); await new Promise(done => setTimeout(done)); } const tone = await kept.get(id); kept.set(id, tone); } },
    /** at: 소리판의 시각, seconds: 소리가 나는 길이, loud: 크기 */
    play(id, at, seconds, loud = 1) {
      const tone = kept.get(id); if (!tone?.buffer) return; const source = board.createBufferSource(), gain = board.createGain(), end = at + seconds, hush = Math.min(0.05, seconds / 4);
      source.buffer = tone.buffer; source.loop = true; source.loopStart = tone.from; source.loopEnd = tone.to;
      gain.gain.value = 0; gain.gain.setValueAtTime(0, at); gain.gain.linearRampToValueAtTime(loud, at + tone.soft); gain.gain.setValueAtTime(loud, end - hush); gain.gain.linearRampToValueAtTime(0, end);
      source.connect(gain).connect(board.destination); source.start(at); source.stop(end + 0.02); keep(source, gain);
    },
    /** 예비 박의 딱 소리 */
    click(at, first) {
      const source = board.createOscillator(), gain = board.createGain(); source.frequency.value = first ? 1800 : 1300;
      gain.gain.value = 0; gain.gain.setValueAtTime(0.28, at); gain.gain.exponentialRampToValueAtTime(0.001, at + 0.07); source.connect(gain).connect(board.destination); source.start(at); source.stop(at + 0.08); keep(source, gain);
    },
    /** 나는 소리와 맡겨 둔 소리를 모두 멈춘다 */
    hush() { if (!board) return; const now = board.currentTime; for (const { source, gain } of playing) { gain.gain.cancelScheduledValues(now); gain.gain.setTargetAtTime(0, now, 0.012); source.stop(now + 0.08); } playing.clear(); },
  };
}
