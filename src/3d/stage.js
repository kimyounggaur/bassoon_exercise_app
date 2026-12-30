// 바순 운지법 배우기 앱의 3D 무대. 확정한 3D 화면(「바순 3D 손」)의 엔진을 tools/make_stage.py 로 옮긴 것이다.
// 바순과 두 손을 그리는 3D 무대. 손은 한 벌을 두 번 쓰고 왼손은 좌우로 뒤집는다.
// 길이 단위는 미터. 악기의 좌표는 x = 연주자 왼쪽, y = 벨 쪽(0 은 부트 바닥), z = 손가락 구멍이 있는 앞면 쪽이다. 정면에서는 이 좌표 그대로 보인다.
// 키와 덮개는 손가락을 따라 내려가고 올라온다. 그 정도는 미리 계산한 곡선(rest.txt 의 curves)에 있다.
// 플릭 키(notes 의 flick)는 음을 낼 때 한 번 눌렀다가 곧 뗀다(off 의 손 모양). 뗀 뒤에도 색은 남겨 어느 키를 쳤는지 보인다.
import * as THREE from './vendor/three.module.min.js';
import { OrbitControls } from './vendor/controls/OrbitControls.js';
import { MeshoptDecoder } from './vendor/libs/meshopt_decoder.module.js';
import { buildHandMeshes, readHand, shapeSkin } from './hand.js';
import { createNailMaterial, createPlainMaterials, createSkinMaterial, createStudio, setShadowQuality } from './skin.js';
import { createBody, createRoom, setBodyQuality } from './body.js';
import { createRims } from './rims.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ease = t => t * t * (3 - 2 * t);

// ───────────────────────── 파일 읽기

// Student preview. The complete set of poses, motions and textures is embedded for file:// use.
import { SIZES, STORE } from './embedded-data.js';
const TOTAL = Object.values(SIZES).reduce((a,b)=>a+b,0);
let received = 0;
let report = () => {};
async function bytes(file) {
  const data = STORE[file];
  if (!data) throw new Error('No model asset '+file);
  let bytes;
  if (typeof Uint8Array.fromBase64 === 'function') {
    bytes = Uint8Array.fromBase64(data);
  } else {
    const binary = atob(data);
    bytes = new Uint8Array(binary.length);
    for (let i=0; i<binary.length; i++) bytes[i] = binary.charCodeAt(i);
  }
  received += SIZES[file];
  report(clamp(received / TOTAL));
  return bytes;
}
async function unzip(file) {
  const packed = await bytes(file);
  return new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
/** 앞에 머리말(JSON)이 붙은 묶음: take(이름, 형) 으로 꺼낸다 */
function open(buffer) {
  const n = new DataView(buffer).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, n)));
  return { head, take: (name, Type) => new Type(buffer, 4 + n + head.at[name][0], head.at[name][1]) };
}
/** 바이트 층으로 나눠 적은 숫자를 되돌린다. 부호는 끝자리에 있다(0, 1, 2, 3 → 0, -1, 1, -2) */
function merge(layers, width) {
  const n = layers.length / width;
  const out = new Int32Array(n);
  for (let i = 0; i < n; i += 1) { let u = 0; for (let b = width - 1; b >= 0; b -= 1) u = (u << 8) | layers[b * n + i]; out[i] = (u >>> 1) ^ -(u & 1); }
  return out;
}
/** 칸마다 '앞 점과의 차이'로 적은 표(칸 x 점)를 되돌린다 */
function undo(steps, columns, Type) {
  const n = steps.length / columns;
  const out = new Type(steps.length);
  for (let c = 0; c < columns; c += 1) { let v = 0; for (let i = 0; i < n; i += 1) { v += steps[c * n + i]; out[i * columns + c] = v; } }
  return out;
}
/** 세모: 첫 꼭짓점은 앞 세모와의 차이, 나머지 둘은 첫 꼭짓점과의 차이 */
function undoFaces(steps) {
  const n = steps.length / 3;
  const out = new Uint32Array(steps.length);
  let a = 0;
  for (let i = 0; i < n; i += 1) { a += steps[i]; out[i * 3] = a; out[i * 3 + 1] = a + steps[n + i]; out[i * 3 + 2] = a + steps[2 * n + i]; }
  return out;
}
const plus = (a, b) => { const o = new Uint8Array(a.length); for (let i = 0; i < o.length; i += 1) o[i] = a[i] + b[i]; return o; };
/** WebAssembly 를 막아 둔 곳에서는 느리지만 같은 일을 하는 일반 스크립트로 바꾼다 */
async function unpacker() {
  try { await MeshoptDecoder.ready; return MeshoptDecoder; } catch { return (await import('./vendor/libs/meshopt_decoder_reference.js')).MeshoptDecoder; }
}
async function picture(file, color = false) {
  const url = URL.createObjectURL(new Blob([await bytes(file)], { type: 'image/webp' }));
  const image = new Image();
  image.src = url;
  try { await image.decode(); } finally { URL.revokeObjectURL(url); }
  const t = new THREE.Texture(image);
  t.flipY = false;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 6;
  t.needsUpdate = true;
  return t;
}

// ───────────────────────── 보는 자리

/** 네 곳과 정면의 카메라(악기 좌표, mm). at: 가운데, from: 카메라 쪽 방향. 둘 다 확정한 그림을 그린 카메라와 같다. w/h: 칸이 어떤 모양이든 꼭 담을 반너비·반높이, up: 그림의 가운데를 위로 옮기는 거리.
 *  크게 볼 자리(key-half …)는 play.json 의 views 에 있다 */
export const PANES = {
  left: { at: [22, 606, 8], from: [0.30, 0.42, 1], w: 72, h: 64, up: -8 },
  thumb_left: { at: [12, 642, -14], from: [0.16, 0.05, -1], w: 56, h: 53, up: -3 },
  right: { at: [-24, 304, 8], from: [0.22, 0.30, 1], w: 74, h: 68, up: -1 },
  thumb_right: { at: [-24, 346, -14], from: [-0.16, 0.12, -1], w: 54, h: 50, up: 1 },
  front: { at: [-4, 459, 0], from: [0.06, 0.03, 1], w: 112, h: 232 },
};
const FOV = 20;
const LIGHT = V(-0.42, 0.5, 0.6).normalize();
const LIGHT_NEAR = 0.3;
const LIGHT_FAR = 2.0;
const LIGHT_SIZE = 0.16;
const MOVE = 0.45; // 한 운지에서 다음 운지까지 걸리는 시간(초)
const HURRY = 2.5; // 움직이는 중에 다른 음을 고르면 남은 길을 이만큼 빨리 간다
const FLICK_HOLD = 0.5; // 플릭 키를 누르고 있는 시간(초). 실제보다 조금 길게 두어 눈에 보이게 한다
const FLICK_MOVE = 0.34; // 플릭 키에서 엄지를 떼거나 다시 대는 데 걸리는 시간(초)
const ROLL = 0.25; // 엄지가 키를 누른 채 자세를 크게 바꿀 때, 살이 펴지고 다시 눌리는 데 드는 몫(처음과 끝)
const HOLD = 0.4; // 보호판에 기대 쉬는 오른엄지는 이만큼 눌려 있다
const STEPS = [{ ratio: 2, map: 2048, shade: 'full' }, { ratio: 2, map: 1024, shade: 'light' }, { ratio: 1.5, map: 1024, shade: 'light' }, { ratio: 1, map: 1024, shade: 'light' }]; // 기기가 느리면 한 단계씩 내린다

/** 악기를 길이(y)로 잘라 토막마다 따로 둔다. 칸에 보이지 않는 토막은 그리지 않아도 된다. 점은 함께 쓰고 세모만 나눈다 */
function slice(g, faces, count = 20) {
  const P = g.attributes.position.array; const n = faces.length / 3; const at = new Uint8Array(n); const many = new Uint32Array(count);
  let lo = Infinity; let hi = -Infinity;
  for (let i = 1; i < P.length; i += 3) { if (P[i] < lo) lo = P[i]; if (P[i] > hi) hi = P[i]; }
  for (let t = 0; t < n; t += 1) { const y = (P[faces[t * 3] * 3 + 1] + P[faces[t * 3 + 1] * 3 + 1] + P[faces[t * 3 + 2] * 3 + 1]) / 3; at[t] = Math.min(count - 1, Math.floor(((y - lo) / (hi - lo)) * count)); many[at[t]] += 1; }
  const lists = Array.from(many, m => new Uint32Array(m * 3)); const fill = new Uint32Array(count);
  for (let t = 0; t < n; t += 1) { const k = at[t]; for (let c = 0; c < 3; c += 1) lists[k][fill[k]++] = faces[t * 3 + c]; }
  return lists.filter(list => list.length).map(list => {
    const part = new THREE.BufferGeometry(); for (const [name, a] of Object.entries(g.attributes)) part.setAttribute(name, a);
    part.setIndex(new THREE.BufferAttribute(list, 1));
    const box = new THREE.Box3(); const v = V(0, 0, 0); for (const i of list) box.expandByPoint(v.fromArray(P, i * 3));
    part.boundingSphere = box.getBoundingSphere(new THREE.Sphere()); part.boundingSphere.radius += 0.008; // 키가 내려가는 만큼 넉넉히
    return part;
  });
}


/** onMove: 움직이기 시작할 때 { from, to, time, settle }(초). settle 뒤에 새 음의 키가 모두 제자리에 이른다. onHurry: 뒤에 갈 음이 생겨 서두를 때 { to, settle }. onArrive: 다 옮겼을 때. onFree: 크게 보다가 손가락으로 돌렸을 때 */
export async function createStage(canvas, { onProgress, onNote, onWait, onMove, onHurry, onArrive, onFree, still = false } = {}) {
  report = onProgress ?? (()=>{}); received = 0;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance', preserveDrawingBuffer: true, stencil: true }); // 달라진 칸만 다시 그리므로 나머지 칸의 그림이 남아 있어야 한다
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.02;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;

  const [handFile, bodyFile, touchFile, playFile, color, normal, surface, nailColor, nailNormal] = await Promise.all([
    unzip('hand.txt'), unzip('body.txt'), unzip('touch.txt'), bytes('play.json'),
    picture('skin_color_2k.webp', true), picture('skin_normal_2k.webp'), picture('skin_surface_2k.webp'), picture('nail_color.webp', true), picture('nail_normal.webp'),
  ]);
  const handData = readHand(handFile, await unpacker());

  const scene = new THREE.Scene();
  const turn = new THREE.Euler();
  const world = new THREE.Group(); // 악기를 기울이는 각도를 여기에 준다
  scene.add(world);
  scene.environment = createStudio(renderer);
  scene.environmentIntensity = 0.62;
  const sun = new THREE.DirectionalLight(0xfffaf4, 2.2);
  sun.castShadow = true;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.0005;
  sun.shadow.camera.near = LIGHT_NEAR;
  sun.shadow.camera.far = LIGHT_FAR;
  scene.add(sun, sun.target);
  const softness = V(0, 0, 0);

  // ── 본체, 음, 자세와 길, 눌린 살. 두 모양 사이의 길은 살이 본체를 뚫지 않게 미리 계산한 아홉 자세를 잇는다
  const read = ({ p, r, q }) => ({ p: V(...p), r: new THREE.Quaternion(...r), q: q.map(v => new THREE.Quaternion(...v)) });
  const play = JSON.parse(new TextDecoder().decode(playFile));
  const FIRST = play.order[0];
  const KEYS = Object.keys(play.finger);
  const kit = { body: null, look: null, pose: {}, path: {}, touch: { L: {}, R: {} }, skins: { L: [], R: [] } };
  {
    const file = open(bodyFile);
    const { lo, s, n, mats, groups, parent, go } = file.head;
    kit.groups = groups;
    const q = undo(merge(file.take('P', Uint8Array), 2), 3, Uint16Array);
    const P = new Float32Array(n * 3);
    for (let i = 0; i < P.length; i += 1) P[i] = (lo[i % 3] + q[i] * s) * 0.001;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(P, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(Float32Array.from(undo(merge(file.take('N', Uint8Array), 2), 3, Int16Array), x => x / 2047), 3));
    const key = undo(file.take('K', Uint8Array), 1, Uint8Array);
    g.setAttribute('aKind', new THREE.BufferAttribute(Float32Array.from(undo(file.take('M', Uint8Array), 1, Uint8Array), (m, i) => m * 64 + key[i]), 1));
    g.setAttribute('aGive', new THREE.BufferAttribute(Float32Array.from(undo(file.take('W', Uint8Array), 1, Int8Array), x => x / 127), 1));
    g.setAttribute('aMark', new THREE.BufferAttribute(Float32Array.from(undo(file.take('C', Uint8Array), 1, Uint8Array), x => x / 255), 1));
    const open_ = new THREE.BufferAttribute(new Float32Array(n), 1); // 4바이트로 맞춰야 아이폰에서도 빠르다
    open_.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aOpen', open_);
    kit.look = createBody(turn, softness, createRoom(renderer), { mats, groups, parent, go });
    const meshes = slice(g, undoFaces(merge(file.take('F', Uint8Array), 4))).map(part => {
      const mesh = new THREE.Mesh(part, kit.look.material);
      mesh.customDepthMaterial = kit.look.depth;
      mesh.castShadow = mesh.receiveShadow = true;
      world.add(mesh);
      return mesh;
    });
    kit.rims = createRims(play.rims, groups, kit.look.move);
    world.add(kit.rims.mesh);
    kit.body = { meshes, open: open_, bare: undo(file.take('O', Uint8Array), 1, Uint8Array), by: new Map() }; // bare: 악기만 놓았을 때 트인 정도. by: 두 손이 가리는 몫을 뺀 값
    const touch = open(touchFile);
    for (const side of 'RL') { kit.pose[side] = play.poses[side].map(read); learnTouch(side, play.notes[FIRST][side], touch); }
  }
  /** 모양마다: 눌린 살(점 번호와 이동), 살이 트인 정도, 그 손이 본체를 가리는 몫. 뒤의 둘은 비슷한 모양(before)과의 차이로 적혀 있다 */
  function learnTouch(side, shape, file, before) {
    const steps = file.take(`${side}_${shape}_i`, Uint16Array);
    const n = steps.length;
    const i = undo(steps, 1, Uint16Array);
    const packed = file.take(`${side}_${shape}_v`, Int8Array);
    const v = new Int8Array(n * 4);
    for (let k = 0; k < n; k += 1) for (let c = 0; c < 3; c += 1) v[k * 4 + c] = packed[c * n + k];
    const open7 = file.take(`${side}_${shape}_o`, Uint8Array);
    const hide = file.take(`${side}_${shape}_b`, Uint8Array);
    const key = file.take(`${side}_${shape}_k`, Uint8Array); // 그 살이 닿은 키(0 은 나무나 축, 보호판. 엄지의 것이면 묶음의 수)
    kit.touch[side][shape] = { i, v, key, open7: before ? plus(open7, before.open7) : open7, hide: before ? plus(hide, before.hide) : hide };
  }
  /** 두 손 모양에서 본체가 트인 정도. 두 손은 서로 떨어져 있어 가리는 몫을 따로 재서 빼도 함께 잰 것과 같다 */
  function shadeOf({ L, R }) {
    const { bare, by } = kit.body; const key = `${L}:${R}`;
    if (!by.has(key)) { const l = kit.touch.L[L].hide; const r = kit.touch.R[R].hide; by.set(key, bare.map((x, i) => Math.max(0, x - l[i] - r[i]))); }
    return by.get(key);
  }
  function shadeBody(a, b, t) {
    const o = kit.body.open; const A = shadeOf(a); const B = shadeOf(b); const O = o.array;
    for (let i = 0; i < O.length; i += 1) O[i] = (A[i] * (1 - t) + B[i] * t) / 127;
    o.needsUpdate = true;
  }
  // ── 손: 같은 손을 두 번 만들고 왼손은 좌우로 뒤집는다
  const boneAt = name => handData.bones.findIndex(b => b.name === name);
  const FORE = boneAt('forearm');
  const WRIST = boneAt('wrist');
  const JOINTS = play.joints.map(boneAt);
  const N = JOINTS.length;
  const WRIST_J = play.joints.indexOf('wrist');
  function buildHand(side) {
    const root = new THREE.Group();
    root.scale.x = side === 'L' ? -1 : 1;
    world.add(root);
    const press = new Float32Array(5); // 엄지부터 새끼까지 손끝이 눌린 정도
    const skin = createSkinMaterial({ color, normal, surface }, press, softness);
    const nail = createNailMaterial({ color: nailColor, normal: nailNormal }, press, softness);
    const { group, bones, skeleton, meshes } = buildHandMeshes(handData, { skin, nail });
    root.add(group);
    const hand = { side, root, press, skin, nail, bones, skeleton, wristAt: bones[WRIST].position.clone(), meshes };
    for (const mesh of meshes) {
      const isNail = mesh.name === 'nail';
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.renderOrder = isNail ? 2 : 3;
      Object.assign(mesh.material, { stencilWrite: true, stencilRef: 1, stencilZPass: THREE.ReplaceStencilOp }); // 손이 맨 앞에 보이는 자리를 적어 둔다(가린 키의 윤곽선은 그 위에만 그린다)
    }
    return hand;
  }
  const hands = { R: buildHand('R'), L: buildHand('L') };

  // ── 자세를 손에 입힌다
  const now = { p: V(0, 0, 0), r: new THREE.Quaternion(), q: Array.from({ length: N }, () => new THREE.Quaternion()) };
  const back = new THREE.Quaternion();
  const reach = V(0, 0, 0);
  function wear(hand, pose) {
    for (let i = 0; i < N; i += 1) hand.bones[JOINTS[i]].quaternion.copy(pose.q[i]);
    const fore = hand.bones[FORE];
    fore.quaternion.copy(pose.r).multiply(back.copy(pose.q[WRIST_J]).invert());
    fore.position.copy(pose.p).sub(reach.copy(hand.wristAt).applyQuaternion(fore.quaternion));
  }
  function along(frames, t, reverse) {
    const x = (reverse ? 1 - t : t) * (frames.length - 1);
    const i = Math.min(frames.length - 2, Math.floor(x));
    const u = x - i; const a = frames[i]; const b = frames[i + 1];
    now.p.lerpVectors(a.p, b.p, u); now.r.slerpQuaternions(a.r, b.r, u);
    for (let k = 0; k < N; k += 1) now.q[k].slerpQuaternions(a.q[k], b.q[k], u);
    return now;
  }

  // ── 피부: 모양마다 한 번만 계산해 둔다
  const inverse = hands.R.skeleton.boneInverses;
  const inHand = new THREE.Matrix4();
  function skinOf(side, k) {
    const hand = hands[side];
    const skins = kit.skins[side];
    if (skins[k]) return skins[k];
    const { w, s } = play.poses[side][k];
    const { i, v, key, open7 } = kit.touch[side][k];
    const was = hand.bones.map(b => [b.position.clone(), b.quaternion.clone()]);
    wear(hand, kit.pose[side][k]);
    const whole = b => { hand.bones[b].updateMatrix(); const { parent } = handData.bones[b]; return parent < 0 ? hand.bones[b].matrix.clone() : whole(parent).multiply(hand.bones[b].matrix); };
    const model = new Float32Array(hand.bones.length * 12);
    for (let b = 0; b < hand.bones.length; b += 1) { const e = inHand.multiplyMatrices(whole(b), inverse[b]).elements; for (let r = 0; r < 3; r += 1) for (let c = 0; c < 4; c += 1) model[b * 12 + r * 4 + c] = e[c * 4 + r]; }
    const plain = shapeSkin(handData, model, w, { i: [], v: [], s: 0 });
    const full = i.length ? shapeSkin(handData, model, w, { i, v, s }) : plain;
    const by = new Uint8Array(handData.parts.skin.n); i.forEach((at, a) => { by[at] = key[a]; });
    const ids = []; const dP = []; const dN = []; const dK = []; // 눌려서 달라지는 점만 따로 둔다. 닿은 키마다 따로 사라지고 생긴다
    if (full !== plain) for (let a = 0; a < plain.skin.P.length; a += 3) {
      const p = [0, 1, 2].map(c => full.skin.P[a + c] - plain.skin.P[a + c]); const q = [0, 1, 2].map(c => full.skin.N[a + c] - plain.skin.N[a + c]);
      if (Math.hypot(...p) > 1e-6 || Math.hypot(...q) > 0.004) { ids.push(a); dP.push(...p); dN.push(...q); dK.push(by[a / 3]); }
    }
    skins[k] = { skin: plain.skin, nail: plain.nail, open: open7.map(x => x * 2), dent: { ids: Uint32Array.from(ids), P: Float32Array.from(dP), N: Float32Array.from(dN), key: Uint8Array.from(dK) } };
    hand.bones.forEach((b, n) => { b.position.copy(was[n][0]); b.quaternion.copy(was[n][1]); });
    return skins[k];
  }

  /** 두 모양 사이 s(0..1)의 피부를 메시에 써넣는다. ga, gb: 앞뒤 모양의 눌린 살이 닿은 키마다 남아 있는 정도 */
  function dress(hand, a, b, s, ga, gb) {
    const r = 1 - s;
    ['skin', 'nail'].forEach((name, k) => {
      const { position, normal, aSkin } = hand.meshes[k].geometry.attributes;
      const P = position.array; const N = normal.array; const A = a[name]; const B = b[name];
      if (a === b || s >= 1) { P.set(B.P); N.set(B.N); } else for (let i = 0; i < P.length; i += 1) { P[i] = A.P[i] * r + B.P[i] * s; N[i] = A.N[i] * r + B.N[i] * s; }
      if (name === 'skin') {
        for (const [{ dent }, gate] of a === b ? [[b, gb]] : [[a, ga], [b, gb]]) dent.ids.forEach((at, i) => { const g = gate[dent.key[i]]; if (g > 0) for (let c = 0; c < 3; c += 1) { P[at + c] += dent.P[i * 3 + c] * g; N[at + c] += dent.N[i * 3 + c] * g; } });
        const L = aSkin.array;
        for (let i = 0; i < a.open.length; i += 1) L[i * 4] = a.open[i] * r + b.open[i] * s;
        aSkin.needsUpdate = true;
      }
      position.needsUpdate = true; normal.needsUpdate = true;
    });
  }

  // ── 나머지 손 모양의 눌림·그늘·길을 읽는다
  function learn(buffer) {
    const file = open(buffer);
    const { order, paths, curves, rolls, frames, unit, step } = file.head;
    for (const side of 'RL') for (const [shape, before] of order[side]) learnTouch(side, shape, file, kit.touch[side][before]);
    paths.forEach((key, at) => { kit.path[key] = { at, roll: rolls.includes(at) }; });
    let row = 0; // 곡선은 길마다 바뀌는 키의 수만큼 이어져 있다
    curves.forEach((list, at) => { kit.path[paths[at]].curves = Object.fromEntries(list.map(k => [kit.groups[k], row++])); });
    kit.roads = { count: paths.length, frames, unit: unit * step, small: step / 32767, lo: file.take('paths_lo', Uint8Array), hi: file.take('paths_hi', Uint8Array), curves: file.take('curves', Uint8Array) };
  }
  /** 두 모양 사이의 길을 처음 쓸 때 푼다: 두 끝을 부드럽게 이은 것에, 살이 악기를 뚫지 않게 비켜 준 만큼(적어 둔 차이)을 더한다 */
  function road(side, a, b) {
    const it = kit.path[`${side}:${Math.min(a, b)}-${Math.max(a, b)}`]; if (it.poses) return it;
    const { count, frames, unit, small, lo, hi, curves } = kit.roads; const width = 7 + N * 4; const inner = frames - 2;
    const off = new Float32Array(width * inner);
    for (let k = 0; k < width; k += 1) { let v = 0; const from = (k * count + it.at) * inner; for (let f = 0; f < inner; f += 1) { v += ((hi[from + f] << 8) | lo[from + f]) << 16 >> 16; off[f * width + k] = v; } }
    const A = kit.pose[side][Math.min(a, b)]; const B = kit.pose[side][Math.max(a, b)];
    const turned = (qa, qb, g, o) => { const sign = qa.dot(qb) < 0 ? -1 : 1; const q = new THREE.Quaternion(qa.x * (1 - g) + qb.x * g * sign, qa.y * (1 - g) + qb.y * g * sign, qa.z * (1 - g) + qb.z * g * sign, qa.w * (1 - g) + qb.w * g * sign).normalize(); q.set(q.x + off[o] * small, q.y + off[o + 1] * small, q.z + off[o + 2] * small, q.w + off[o + 3] * small); return q.normalize(); };
    it.poses = Array.from({ length: frames }, (_, f) => {
      if (f === 0) return A; if (f === frames - 1) return B;
      const g = ease(f / (frames - 1)); const o = (f - 1) * width;
      return { p: A.p.clone().lerp(B.p, g).add(V(off[o] * unit, off[o + 1] * unit, off[o + 2] * unit)), r: turned(A.r, B.r, g, o + 3), q: A.q.map((q, j) => turned(q, B.q[j], g, o + 7 + j * 4)) };
    });
    for (const [name, line] of Object.entries(it.curves)) { const c = new Float32Array(33); let v = 0; for (let i = 0; i < 33; i += 1) { v = (v + curves[line * 33 + i]) & 255; c[i] = v / 255; } it.curves[name] = c; }
    return it;
  }
  /** 나머지 손 모양은 첫 모습을 그린 뒤에 받는다. 받지 못하면 다시 부를 수 있다 */
  let more = null;
  function learnRest() {
    if (state.whole) return Promise.resolve();
    more ??= unzip('rest.txt').then(buffer => { learn(buffer); state.whole = true; if (state.wait) setNote(state.wait); ahead(); }).finally(() => { more = null; });
    return more;
  }

  // ── 상태와 움직임
  // note: 고른 운지, at: 손이 있는 운지, pose: 두 손이 지금 있는 모양의 번호, move: 음에서 음으로 가는 중, tap: 플릭 키에서 엄지를 떼거나 다시 대는 중, next: 이어서 갈 운지
  const state = { note: null, at: null, pose: null, move: null, tap: null, next: null, wait: null, whole: false, speed: 1, lift: 0, fly: null, free: false };
  const keysOf = (side, shape) => play.keys[side][shape];
  const goalOf = note => ({ L: play.notes[note].L, R: play.notes[note].R });
  const offOf = note => (play.notes[note].off ? { ...goalOf(note), ...play.notes[note].off } : null); // 플릭 키를 치고 난 뒤의 모양
  const flicks = (note, key) => Boolean(note && play.notes[note].flick?.includes(key));
  const curveAt = (c, s) => { const x = s * (c.length - 1); const i = Math.min(c.length - 2, Math.floor(x)); return c[i] + (c[i + 1] - c[i]) * (x - i); };
  /** 한 손이 두 모양 a, b 사이 s 에 있을 때: 키마다 눌린 정도와, 앞뒤 모양의 눌린 살이 남는 정도. n 번 칸은 엄지가 나무나 축에 기댄 살, 그 뒤는 나란한 두 키에 함께 닿은 살(play.pairs) */
  function between(side, a, b, s) {
    const n = kit.groups.length; const g = ease(s); const A = keysOf(side, a); const B = keysOf(side, b);
    const m = n + 1 + play.pairs.length;
    const all = new Float32Array(m); const ga = new Float32Array(m).fill(1 - g); const gb = new Float32Array(m).fill(g); // 계속 닿아 있는 살은 두 모양을 섞는다
    if (a === b) { for (const k of B) all[kit.groups.indexOf(k)] = 1; gb.fill(1); return { all, ga, gb }; }
    const { curves, roll } = road(side, a, b);
    const held = i => { if (roll) { ga[i] = clamp(1 - s / ROLL); gb[i] = clamp((s - 1 + ROLL) / ROLL); } }; // 엄지가 키를 누른 채 자세를 크게 바꾼다: 앞 모양의 살이 펴지고, 스치듯 옮겨 간 뒤, 뒤 모양의 살이 눌린다
    for (const k of new Set([...A, ...B])) {
      const i = kit.groups.indexOf(k); const c = curves[k]; const twice = A.includes(k) && B.includes(k);
      if (c) { const t = curveAt(c, a > b ? 1 - s : s); all[i] = t; ga[i] = A.includes(k) && !(twice && s >= 0.5) ? t : 0; gb[i] = B.includes(k) && !(twice && s < 0.5) ? t : 0; } // twice: 떼었다가 다시 누르는 키
      else { all[i] = 1; if (play.finger[k] === 0) held(i); }
    }
    held(n);
    play.pairs.forEach(([p, q], j) => { for (const x of [ga, gb]) x[n + 1 + j] = Math.max(x[p], x[q]); }); // 하나가 먼저 올라와도 남은 키에는 눌린 채로 있다
    return { all, ga, gb };
  }
  /** 한 손을 두 모양 사이 s 에 놓는다. 피부는 손이 옮겨 가는 만큼(ease) 섞는다 */
  function settle(side, a, b, s, force = false) {
    const hand = hands[side]; const m = between(side, a, b, s);
    if (a === b) wear(hand, kit.pose[side][b]); else wear(hand, along(road(side, a, b).poses, s, a > b));
    if (a !== b || force) dress(hand, skinOf(side, a), skinOf(side, b), a === b ? 1 : ease(s), m.ga, m.gb);
    hand.press.fill(0); hand.press[0] = HOLD * (play.rests[side][a] * (1 - s) + play.rests[side][b] * s);
    return m.all;
  }
  /** 두 손을 앞뒤 모양 사이 s 자리에 놓고, 키를 그만큼 누른다. was, note: 앞뒤의 음(플릭 키의 색을 정한다) */
  function advance({ from, to, was, note }, u) {
    const s = ease(clamp(u));
    for (const side of 'RL') {
      const all = settle(side, from[side], to[side], s, u >= 1 || from === to);
      for (const k of KEYS) if (play.side[k] === side) {
        const t = all[kit.groups.indexOf(k)]; const f = play.finger[k]; const A = flicks(was, k); const B = flicks(note, k);
        const plain = shape => (keysOf(side, shape[side]).includes(k) ? 1 : 0);
        kit.look.press(k, t, A || B ? (A ? -1 : plain(from)) * (1 - s) + (B ? -1 : plain(to)) * s : t);
        hands[side].press[f] = Math.max(hands[side].press[f], t * 0.75);
      }
    }
    shadeBody(from, to, ease(s));
  }
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  /** 새 음이 되는 때: 달라지는 키가 모두 반 넘게 옮겨진 때를 움직임의 몇 분의 몇인지로 돌려준다. a, b: 앞뒤 손 모양 */
  function settleOf(from, to, a = offOf(from) ?? goalOf(from), b = goalOf(to)) {
    const half = note => (play.notes[note].half ?? []).includes('lh1'); const holds = shape => keysOf('L', shape).includes('lh1');
    let end = !holds(a.L) || !holds(b.L) || half(from) === half(to) ? 0 : half(to) ? 0.5 : 0.85; // 반 구멍은 검지를 굴리는 중간에 열리고, 다 덮이는 것은 거의 끝이다
    for (const side of 'RL') {
      if (a[side] === b[side]) continue;
      const B = keysOf(side, b[side]); const { curves } = road(side, a[side], b[side]);
      for (const [k, c] of Object.entries(curves)) {
        const goal = B.includes(k) ? 1 : 0;
        for (let i = 32; i >= 0; i -= 1) if (Math.abs(curveAt(c, a[side] > b[side] ? 1 - i / 32 : i / 32) - goal) > 0.5) { end = Math.max(end, Math.min(1, (i + 1) / 32)); break; }
      }
    }
    return 0.5 - Math.sin(Math.asin(1 - 2 * end) / 3); // ease 를 거꾸로 푼다
  }
  /** 처음 쓰는 손 모양의 셈을 먼저 마친 뒤에 시계를 돌린다. 그래야 움직임의 앞부분이 건너뛰지 않는다 */
  function ready(a, b) { for (const side of 'RL') { skinOf(side, a[side]); skinOf(side, b[side]); if (a[side] !== b[side]) road(side, a[side], b[side]); } last = 0; }
  /** 두 손을 그 음의 모양에 바로 놓는다. rest: 플릭 키는 이미 치고 난 모양으로 */
  function stand(note, rest = false) { state.at = state.note = note; state.pose = (rest && offOf(note)) || goalOf(note); state.move = state.tap = null; clearTimeout(state.lift); state.lift = 0; place_(note, state.pose); }
  function place_(note, pose) { advance({ from: pose, to: pose, was: note, note }, 1); stain(ALL); }
  function leg(note) {
    const from = state.at; const a = state.pose; const b = goalOf(note); const time = MOVE / state.speed;
    clearTimeout(state.lift); state.lift = 0; ready(a, b);
    state.note = note; state.move = { from, to: note, was: from, note, a, b, u: 0, time };
    onMove?.({ from, to: note, time, settle: settleOf(from, note, a, b) * time }); wake();
  }
  /** 플릭 키에서 엄지를 떼거나(goal=떼고 난 모양) 다시 댄다 */
  function tap(goal, time) { ready(state.pose, goal); state.tap = { was: state.note, note: state.note, a: state.pose, b: goal, u: 0, time }; wake(); }
  const flickTime = () => FLICK_MOVE / (state.speed < 1 ? 0.6 : 1);
  function lift() { state.lift = 0; const off = offOf(state.note); if (off && !state.move && !state.tap && state.whole) tap(off, flickTime()); }
  /** 플릭 키를 누른 채 잠깐 머물렀다가 뗀다. 움직임을 줄인 기기에서는 누른 모습으로 둔다 */
  function hold() { const off = offOf(state.note); if (off && !still && !calm && state.pose.L !== off.L) state.lift = setTimeout(lift, FLICK_HOLD * 1000); }
  function arrive() {
    const done = state.move ?? state.tap; const moved = Boolean(state.move); state.pose = done.b; state.move = state.tap = null; stain(ALL);
    if (moved) { state.at = done.to; glow.left = GLOW; }
    const { next } = state; state.next = null;
    if (next && next !== state.note) { setNote(next); return; }
    if (moved || state.pose.L === goalOf(state.note).L) hold();
    if (moved) onArrive?.(state.at);
  }
  /** 플릭을 다시 보여 준다: 엄지를 다시 댔다가 뗀다. 엄지가 키에 닿기까지 걸리는 시간(초)을 돌려준다 */
  function flick() {
    const off = offOf(state.note); if (!off || state.move || state.tap || !state.whole) return null;
    clearTimeout(state.lift); state.lift = 0;
    if (calm) { state.pose = off; place_(state.note, off); wake(); state.lift = setTimeout(() => { state.lift = 0; state.pose = goalOf(state.note); place_(state.note, state.pose); wake(); }, 700); return 0.7; }
    if (state.pose.L !== off.L) { state.pose = off; place_(state.note, off); }
    tap(goalOf(state.note), flickTime()); return flickTime() * 0.8;
  }
  /** 움직이는 중에 다른 운지를 고르면, 지금 움직임을 서둘러 마친 뒤 이어서 간다. from: 그 음의 손에서 다시 온다 */
  function setNote(note, { instant = false, from = null } = {}) {
    if (!state.whole && note !== FIRST) { state.wait = note; onWait?.(note); return; } // 아직 받는 중이면 다 받은 뒤에 간다
    state.wait = null;
    if (from && from !== note) { state.next = null; stand(from, true); }
    if (!instant && (state.move || state.tap)) {
      if (state.move) { const { from: x, to, a, b, u, time } = state.move; const left = settleOf(x, to, a, b) - u; if (!state.next && note !== to && left > 0) onHurry?.({ to, settle: (left * time) / HURRY }); }
      state.next = note; return;
    }
    if (note === state.note && !instant) return;
    state.next = null;
    if (instant || calm || !state.at) { const was = state.at; stand(note); if (was && !instant) onMove?.({ from: was, to: note, time: 0, settle: 0 }); glow.left = GLOW; hold(); onArrive?.(note); wake(); } else leg(note);
    onNote?.(note);
  }
  /** 움직임의 빠르기: 1 보통, 0.225 천천히 */
  function setSpeed(speed) { state.speed = speed; }
  // 앞 음에서 달라진 키의 주황색. 다 옮긴 뒤 GLOW 초가 지나면 FADE 초에 걸쳐 사라진다
  const glow = { keys: [], left: 0 };
  const GLOW = 2.4; const FADE = 0.6;
  const paneOf = key => (play.finger[key] === 0 ? 'thumb_' : '') + (play.side[key] === 'L' ? 'left' : 'right');
  /** keys: 달라진 키들. keep: 사라지지 않게 둔다 */
  function setChanged(keys, { keep = false } = {}) { stain(sidesOf(glow.keys)); glow.keys = keys; glow.left = keep ? Infinity : GLOW; kit.look.mark(keys, 1); stain(sidesOf(keys)); wake(); }
  const sidesOf = keys => [...new Set(keys.map(k => play.side[k]))].join('');
  function stepGlow(dt) {
    if (!glow.keys.length || glow.left === Infinity) return false;
    const was = clamp((glow.left + FADE) / FADE); glow.left -= dt; const is = clamp((glow.left + FADE) / FADE);
    if (is !== was) { kit.look.mark(glow.keys, is); stain(sidesOf(glow.keys)); }
    if (glow.left <= -FADE) glow.keys = [];
    return true;
  }

  // ── 칸과 카메라. 칸(pane)마다 카메라가 하나씩이고, 하나만 크게 볼 때는 손가락으로 돌려 보는 카메라(camera)를 쓴다
  const ALL = 'LR';
  const size = { w: 1, h: 1 };
  const eye = () => new THREE.PerspectiveCamera(FOV, 1, 0.03, 10);
  const camera = eye();
  const controls = new OrbitControls(camera, canvas);
  controls.enabled = false;
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  controls.rotateSpeed = 0.9;
  controls.minDistance = 0.1;
  controls.maxDistance = 7;
  let panes = [];
  /** 그 손이 보이는 칸을 다시 그리게 한다: 'L', 'R', 'LR' */
  function stain(sides) { for (const p of panes) if (!p.side || sides.includes(p.side)) p.dirty = true; }
  const viewOf = name => PANES[name] ?? play.views[name];
  function frameFor(name, aspect) {
    const { at, from: dir, w, h, up = 0 } = viewOf(name);
    const tan = Math.tan(THREE.MathUtils.degToRad(FOV / 2)); const d = V(...dir).normalize();
    const top = V(0, 1, 0).addScaledVector(d, -d.y).normalize(); // 화면에서 위쪽
    return { at: V(...at).addScaledVector(top, up).multiplyScalar(0.001), dir: d, far: Math.max((h * 0.001) / tan, (w * 0.001) / (tan * aspect)) };
  }
  /** 고정된 칸의 카메라를 제자리에 둔다 */
  function aim(p) { const f = frameFor(p.view, p.camera.aspect); p.at.copy(f.at); p.camera.position.copy(f.at).addScaledVector(f.dir, f.far); p.camera.lookAt(f.at); }
  function place(f) { controls.target.copy(f.at); camera.position.copy(f.at).addScaledVector(f.dir, f.far); controls.update(); }
  /** 그릴 칸을 정한다. list: [{ view, el }]. 칸이 하나이고 orbit 이면 손가락으로 돌려 볼 수 있다 */
  function setPanes(list, { orbit = false } = {}) {
    const one = orbit && list.length === 1;
    panes = list.map(({ view, el }) => ({ view, el, at: one ? controls.target : V(0, 0, 0), camera: one ? camera : eye(), side: one ? null : { left: 'L', right: 'R' }[view.replace('thumb_', '')] ?? null, rect: null, dirty: true, orbit: one }));
    controls.enabled = one; state.fly = null; free(false); goal.view = one ? list[0].view : null; resize();
  }
  const goal = { view: null };
  function free(on) { if (state.free === on) return; state.free = on; onFree?.(on); }
  function flyTo(f, instant) {
    if (instant || calm) { place(f); state.fly = null; wake(); return; }
    const d = camera.position.clone().sub(controls.target);
    const far = d.length();
    state.fly = { a: { at: controls.target.clone(), dir: d.divideScalar(far), far }, b: f, u: 0 };
    state.fly.angle = state.fly.a.dir.angleTo(f.dir);
    state.fly.length = 0.55 + 0.25 * state.fly.angle / Math.PI;
    wake();
  }
  const twist = new THREE.Spherical();
  function stepFly(dt) {
    const f = state.fly;
    f.u = Math.min(1, f.u + dt / f.length);
    const t = ease(f.u);
    controls.target.lerpVectors(f.a.at, f.b.at, t);
    const A = new THREE.Spherical().setFromVector3(f.a.dir); // 위아래가 뒤집히지 않게 각도로 돈다
    const B = new THREE.Spherical().setFromVector3(f.b.dir);
    let by = B.theta - A.theta;
    if (by > Math.PI) by -= 2 * Math.PI; else if (by < -Math.PI) by += 2 * Math.PI;
    twist.set(1, A.phi + (B.phi - A.phi) * t, A.theta + by * t);
    const far = Math.exp(Math.log(f.a.far) * (1 - t) + Math.log(f.b.far) * t) * (1 + 0.12 * Math.sin(Math.PI * t) * f.angle / Math.PI);
    camera.position.setFromSpherical(twist).multiplyScalar(far).add(controls.target);
    if (f.u >= 1) state.fly = null;
  }
  /** 크게 보는 칸의 카메라를 다른 자리로 옮긴다: left, thumb_left, right, thumb_right, front, key-half … */
  function setView(name, { instant = false } = {}) { const p = panes[0]; if (!p?.orbit) return; p.view = goal.view = name; free(false); flyTo(frameFor(name, camera.aspect), instant); }

  // ── 그리기: 움직일 때만, 달라진 칸만 그린다
  const quality = { step: 0, slow: 0, count: 0 };
  const spin = new THREE.Matrix4();
  const away = V(0, 0, 0);
  function useStep(i, moving = true) {
    const s = STEPS[i];
    const ratio = Math.min(globalThis.devicePixelRatio || 1, moving ? s.ratio : 2);
    if (Math.abs(renderer.getPixelRatio() - ratio) > 0.01) { renderer.setPixelRatio(ratio); stain(ALL); } // 그림판의 크기가 바뀌면 모두 지워진다
    if (sun.shadow.mapSize.x !== s.map) { sun.shadow.mapSize.setScalar(s.map); sun.shadow.map?.dispose(); sun.shadow.map = null; }
  }
  function drawPane({ camera: eye_, at, rect, side }) {
    eye_.updateMatrixWorld();
    const far = eye_.position.distanceTo(at);
    const cover = clamp(far * Math.tan(THREE.MathUtils.degToRad(FOV / 2)) * Math.max(1, eye_.aspect) * 1.35, 0.09, 0.78);
    const c = sun.shadow.camera;
    if (Math.abs(c.right - cover) > cover * 0.02) { c.left = c.bottom = -cover; c.right = c.top = cover; c.updateProjectionMatrix(); }
    softness.set(((LIGHT_FAR - LIGHT_NEAR) * LIGHT_SIZE) / (cover * 2), 0.0006 * 0.36 / cover, 0.009 * 0.36 / cover);
    sun.target.position.copy(at);
    sun.position.copy(at).addScaledVector(away.copy(LIGHT).applyQuaternion(eye_.quaternion), 1.12);
    turn.setFromRotationMatrix(spin.makeRotationFromQuaternion(eye_.quaternion).transpose());
    scene.environmentRotation.copy(turn);
    renderer.shadowMap.needsUpdate = true;
    hands.L.root.visible = side !== 'R'; hands.R.root.visible = side !== 'L'; // 두 손은 17cm 떨어져 있어 한 손의 칸에 다른 손은 보이지 않는다
    scene.updateMatrixWorld();
    kit.rims.show(eye_, world, kit.look.tint, kit.look.warm);
    renderer.setViewport(rect.x, rect.y, rect.w, rect.h); renderer.setScissor(rect.x, rect.y, rect.w, rect.h);
    renderer.render(scene, eye_);
  }
  function draw() {
    if (!panes.some(p => p.dirty && p.rect)) return;
    hands.L.root.visible = hands.R.root.visible = true; scene.updateMatrixWorld();
    for (const h of Object.values(hands)) for (const m of h.meshes) m.skeleton.update();
    renderer.setScissorTest(true);
    for (const p of panes) if (p.dirty && p.rect) { drawPane(p); p.dirty = false; }
  }
  let frame = 0;
  let last = 0;
  let rest = 0;
  const LAZY = 2; // 이 단계부터는 달라진 손가락이 없는 칸을 움직이는 동안 그리지 않고, 다 옮긴 뒤에 한 번 그린다
  function loop(time) {
    frame = 0;
    const dt = last ? Math.min(0.5, (time - last) / 1000) : 1 / 60; // 느린 기기에서도 움직임이 소리와 같은 시각에 끝나게 지난 시간을 그대로 쓴다
    if (last && !still) { // 느린 기기에서는 단계를 낮춘다. 한 번의 움직임이 짧아 여러 번에 걸쳐 잰다
      quality.slow += time - last; quality.count += 1;
      if (quality.count >= 14) { if (quality.slow / quality.count > 36 && quality.step < STEPS.length - 1) { quality.step += 1; for (const h of Object.values(hands)) { setShadowQuality(h.skin, STEPS[quality.step].shade); setShadowQuality(h.nail, STEPS[quality.step].shade); } setBodyQuality(kit.look.material, STEPS[quality.step].shade); stain(ALL); } quality.slow = quality.count = 0; }
    }
    last = time;
    let busy = false;
    const go = state.move ?? state.tap;
    if (go) {
      go.u = Math.min(1, go.u + (dt * (state.next ? HURRY : 1)) / go.time);
      advance({ from: go.a, to: go.b, was: go.was, note: go.note }, go.u);
      const moving = ALL.split('').filter(side => go.a[side] !== go.b[side]).join('');
      if (quality.step < LAZY || panes.length === 1) stain(moving);
      else { const hot = new Set([...glow.keys, ...(play.notes[go.note].flick ?? []), ...(play.notes[go.was].flick ?? [])].map(paneOf)); for (const p of panes) if (!p.side || hot.has(p.view)) p.dirty = true; }
      if (go.u >= 1) arrive();
      busy = true;
    } else if (stepGlow(dt)) busy = true;
    if (controls.enabled) { if (state.fly) { stepFly(dt); controls.update(); panes[0].dirty = true; busy = true; } else if (controls.update()) { panes[0].dirty = true; busy = true; } }
    useStep(quality.step, busy || quality.step < 2);
    draw();
    if (busy) { rest = 0; frame ||= requestAnimationFrame(loop); } else {
      last = 0;
      if (quality.step >= 2 && !rest) rest = setTimeout(() => { rest = 0; if (!frame) { useStep(quality.step, false); draw(); } }, 160); // 멈추면 한 번 더 또렷하게
    }
  }
  function wake() { if (rest) { clearTimeout(rest); rest = 0; } if (!frame) frame = requestAnimationFrame(loop); }
  controls.addEventListener('change', () => { if (panes[0]) panes[0].dirty = true; wake(); });
  controls.addEventListener('start', () => { state.fly = null; goal.view = null; free(true); wake(); });

  /** 칸의 자리를 화면에서 다시 잰다 */
  function resize() {
    const box = canvas.parentElement.getBoundingClientRect(); if (box.width < 2 || box.height < 2) return; // 숨겨진 동안에는 앞의 크기를 지킨다
    if (box.width !== size.w || box.height !== size.h) { size.w = box.width; size.h = box.height; renderer.setSize(size.w, size.h, false); }
    const seat = canvas.getBoundingClientRect();
    renderer.setScissorTest(false); renderer.setViewport(0, 0, size.w, size.h); renderer.clear();
    for (const p of panes) {
      const r = p.el.getBoundingClientRect(); const x = Math.round(r.left - seat.left); const w = Math.round(r.right - seat.left) - x; const bottom = Math.round(r.bottom - seat.top); const h = bottom - Math.round(r.top - seat.top);
      if (w < 2 || h < 2) { p.rect = null; continue; }
      p.rect = { x, y: size.h - bottom, w, h }; p.dirty = true; p.camera.aspect = w / h; p.camera.updateProjectionMatrix();
      if (!p.orbit) aim(p); else if (goal.view) { const f = frameFor(goal.view, camera.aspect); if (state.fly) state.fly.b = f; else place(f); } // 자리를 옮기는 가운데 화면 크기가 바뀌면 새 크기에 맞는 자리로 간다
    }
    wake();
  }
  const watcher = new ResizeObserver(() => { resize(); draw(); }); // 크기가 바뀐 그 장면 안에서 바로 그려 깜박이지 않게 한다
  watcher.observe(canvas.parentElement);

  // 피부 셰이더를 받지 못하는 기기에서는 기본 재질로 그린다
  renderer.debug.onShaderError = () => {
    if (state.plain) return;
    state.plain = true;
    const plain = createPlainMaterials({ color, normal, surface, nailColor });
    for (const h of Object.values(hands)) for (const m of h.meshes) m.material = m.name === 'nail' ? plain.nail : plain.skin;
    const wood = new THREE.MeshStandardMaterial({ color: 0x6b2a1e, roughness: 0.4, metalness: 0.2 }); for (const mesh of kit.body.meshes) { mesh.material = wood; mesh.customDepthMaterial = undefined; }
    stain(ALL); wake();
  };
  canvas.addEventListener('webglcontextrestored', () => { stain(ALL); wake(); });

  /** 쉬는 틈에 나머지 손 모양을 계산해 둔다 */
  function ahead() {
    const todo = [...'RL'].flatMap(side => play.poses[side].map((_, k) => [side, k]));
    const later = globalThis.requestIdleCallback ?? (f => setTimeout(f, 120));
    const one = () => { if (frame < 0) return; if (state.move || state.tap || state.fly) { setTimeout(() => later(one), 200); return; } const job = todo.shift(); if (!job) return; skinOf(...job); later(one); };
    later(one);
  }

  /** 검사할 때만 쓴다: 한 손을 두 모양(번호) 사이 s(0..1) 자리에 놓고, 그때 키가 눌린 정도를 돌려준다 */
  function put(side, a, b, s) {
    const all = settle(side, a, b, a === b ? 1 : s, true);
    const down = Object.fromEntries(KEYS.filter(k => play.side[k] === side).map(k => [k, all[kit.groups.indexOf(k)]]));
    for (const k in down) kit.look.press(k, down[k]);
    return down;
  }

  /** 화면에서 뗄 때 */
  function dispose() { cancelAnimationFrame(frame); frame = -1; clearTimeout(rest); clearTimeout(state.lift); watcher.disconnect(); controls.dispose(); renderer.dispose(); }

  resize();
  return { state, renderer, camera, controls, setNote, setPanes, setView, setSpeed, setChanged, flick, learnRest, settleOf, goalOf, offOf, dispose, draw, wake, stain, aim, resize, play, hands, world, body: kit.body, put, poke: advance, panes: () => panes, quality, lit: () => Object.fromEntries(KEYS.map(k => [k, kit.look.on(k)])), tint: () => Object.fromEntries(KEYS.map(k => [k, kit.look.tint(k)])), warm: () => KEYS.filter(k => kit.look.warm(k) > 0) };
}

window.createStage = createStage;
