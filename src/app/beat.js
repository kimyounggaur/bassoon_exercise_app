// 박자: 재생 계획(score.js의 playPlan)을 소리판의 시계에 맞춰 흘린다.
// 0.025초마다 시계를 보고, 곧 날 소리를 미리 맡기고, 손을 소리보다 먼저 움직이고, 음이 나는 순간을 알려 준다.
// 화면 타이머로 음을 하나씩 내면 3D를 그리느라 바쁠 때마다 박이 밀린다. 여기서는 때를 모두 첫 음에서 세므로 밀림이 쌓이지 않는다
const TICK = 25, WAIT = 1000; // 시계를 보는 틈, 소리판이 열리기를(또는 다시 흐르기를) 기다리는 가장 긴 때(ms)

/** tones: 소리(tone.js). hand(앞 음, 이 음, 쓸 시간): 3D 손을 움직인다. settle(앞 음, 이 음): 움직임을 시작한 뒤 새 음의 손이 다 되는 때(움직임의 몇 분의 몇). 손이 그림이면 0 */
function createBeat({ tones, hand, settle }) {
  let run = null, turn = 0;
  function stop() { turn++; if (!run) return; clearInterval(run.timer); run = null; tones.hush(); }
  /** plan: 재생 계획, beat: 한 박(초), count: 예비 박의 수, loud: 소리의 크기.
   *  onNote(지금 음, 다음 음), onCount(몇째 예비 박, 끝나면 0), onLit(지금 음에서 몇째 박), onEnd(), onStuck(): 소리판이 멎었다 */
  async function start(plan, { beat, count = 0, loud = 1, onNote, onCount, onLit, onEnd, onStuck }) {
    stop(); const mine = turn, open = tones.wake(), until = performance.now() + WAIT;
    run = { plan, beat, count, loud, onNote, onCount, onLit, onEnd, onStuck, click: 0, book: 0, hand: 1, show: -1, lit: 0, said: 0, slow: 0, last: 0, timer: 0 };
    if (open) { await tones.prepare([...new Set(plan.list.map(q => q.id))]); while (mine === turn && !tones.live && performance.now() < until) await new Promise(done => setTimeout(done, 20)); }
    if (mine !== turn) return; // 기다리는 사이에 멈추거나 다른 것을 시작했다
    run.sound = open && tones.live; run.now = run.sound ? () => tones.time : () => performance.now() / 1000; run.seen = run.now(); run.seenAt = performance.now(); // 소리판을 열 수 없으면 화면의 시계로 소리 없이 간다
    run.t0 = run.seen + START + count * beat; run.timer = setInterval(tick, TICK); tick();
  }
  function tick() {
    const r = run; if (!r) return; const { plan, beat } = r, now = r.now(), when = q => r.t0 + q.at * beat; let q;
    if (now !== r.seen) { r.seen = now; r.seenAt = performance.now(); } else if (performance.now() - r.seenAt > WAIT) { stop(); r.onStuck(); return; } // 전화가 오거나 해서 소리판이 멎은 때
    // 1) 소리: 곧 날 딱 소리와 음을 미리 맡긴다. 화면이 바빠도 소리는 맡긴 때에 난다. 이미 0.1초 넘게 늦은 음은 건너뛴다
    for (; r.click < r.count && r.t0 - (r.count - r.click) * beat < now + AHEAD; r.click++) if (r.sound) tones.click(r.t0 - (r.count - r.click) * beat, r.click === 0);
    for (; (q = strokeAt(plan, r.book)) && when(q) < now + AHEAD; r.book++) if (r.sound && when(q) > now - 0.1) { const at = Math.max(when(q), now), sec = soundFor(q.dur * beat, q.breath) - (at - when(q)); if (sec > 0.06) tones.play(q.id, at, sec, r.loud); }
    // 2) 손: 새 음의 손이 다 되는 때를 소리에 맞춘다. 음마다 손이 다 되는 때가 달라 먼저 출발하는 때도 다르다. 같은 음이면 움직이지 않는다.
    //    느린 기기에서는 시계를 보는 틈이 벌어지고 3D도 늦게 떠나므로, 벌어진 만큼(slow, 초) 더 일찍 떠난다
    if (r.last) r.slow += (Math.max(0, performance.now() - r.last - TICK) / 1000 - r.slow) * 0.1; r.last = performance.now();
    const heard = now - (r.sound ? tones.late : 0); let due = null; // heard: 지금 귀에 닿는 소리의 때
    for (; (q = strokeAt(plan, r.hand)); r.hand++) { const time = handTime(q.gap * beat, q.dur * beat); if (heard < when(q) - (q.id === q.prev ? 0 : settle(q.prev, q.id) * time + Math.min(0.15, r.slow * 2))) break; due = [q, time]; }
    if (due && due[0].id !== due[0].prev) hand(due[0].prev, due[0].id, due[1]);
    // 3) 알림: 예비 박의 수, 음이 나는 순간, 그 음에서 지나간 박
    if (r.count) { const b = Math.floor((heard - r.t0) / beat + 1e-6) + r.count + 1, said = b > 0 && b <= r.count ? b : 0; if (said !== r.said) { r.said = said; r.onCount(said); } }
    let moved = false; while ((q = strokeAt(plan, r.show + 1)) && heard >= when(q) - 1e-6) { r.show++; moved = true; }
    if (moved) { r.lit = 0; r.onNote(strokeAt(plan, r.show), strokeAt(plan, r.show + 1)); if (run !== r) return; }
    if (!plan.cycle && heard >= r.t0 + plan.beats * beat) { clearInterval(r.timer); run = null; turn++; r.onEnd(); return; }
    if (r.show >= 0) { const lit = Math.floor((heard - when(strokeAt(plan, r.show))) / beat + 1e-6) + 1; if (lit !== r.lit) { r.lit = lit; r.onLit(lit); } }
  }
  return { start, stop, get on() { return Boolean(run); } };
}
