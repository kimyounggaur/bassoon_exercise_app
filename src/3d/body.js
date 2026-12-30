// 바순 본체 재질. 붉은 단풍나무, 은색 키, 상아색 벨 테, 코르크, 리드를 재질 하나로 그린다.
// 정점마다 재질과 묶음의 번호(aKind = 재질 x 64 + 묶음), 따라 움직이는 몫(aGive, 키 쪽 1 ~ 축 쪽 0, 축 너머는 음수), 누른 색이 드는 몫(aMark), 트인 정도(aOpen)를 받는다.
// 묶음은 키 28개와, 키를 따라 움직이는 덮개다. uMove 의 xyz 는 다 눌렸을 때 옮겨 가는 거리, w 는 지금 눌린 정도(0~1)다.
import * as THREE from './vendor/three.module.min.js';
import { SOFT_SHADOW, replaceOrThrow, setShadowQuality, withSoftShadow } from './skin.js';

// 가리는 것을 몇 점으로 찾다가 놓친 화소가 흰 점으로 남지 않게, 여유가 있는 기기에서는 놓쳐도 좁게 한 번 더 잰다
const STEADY_SHADOW = replaceOrThrow(
  replaceOrThrow(SOFT_SHADOW, 'if (hits < .5) return 1.;', '\n#if SHADOW_TAPS < 20\n  if (hits < .5) return 1.;\n#endif\n'),
  'clamp((c.z - block / hits) * uShadow.x, uShadow.y, uShadow.z)',
  '(hits < .5 ? uShadow.y : clamp((c.z - block / hits) * uShadow.x, uShadow.y, uShadow.z))',
);

/** 재질마다: 색(선형)과 거칠기 / 금속, 투명 칠, 주변 빛, 스스로 내는 빛 */
const LOOK = {
  wood: [[0.082, 0.0142, 0.0080, 0.34], [0, 0.34, 0.62, 0]],
  silver: [[0.90, 0.895, 0.88, 0.17], [1, 0, 1.0, 0]],
  ivory: [[0.80, 0.74, 0.62, 0.4], [0, 0.35, 0.8, 0]],
  cork: [[0.42, 0.25, 0.12, 0.9], [0, 0, 0.7, 0]],
  black: [[0.014, 0.014, 0.016, 0.3], [0, 0.5, 0.8, 0]],
  bore: [[0.004, 0.003, 0.003, 0.9], [0, 0, 0.05, 0]],
  thread: [[0.26, 0.022, 0.03, 0.8], [0, 0, 0.7, 0]],
  cane: [[0.72, 0.50, 0.24, 0.55], [0, 0.1, 0.8, 0]],
  pad: [[0.60, 0.40, 0.24, 0.85], [0, 0, 0.7, 0]],
  steel: [[0.10, 0.17, 0.30, 0.3], [1, 0, 0.8, 0]],
  screw: [[0.50, 0.49, 0.48, 0.34], [1, 0, 0.8, 0]],
};
export const MARK = [0.02, 0.60, 0.58]; // 누른 키의 색
export const FLICK = [0.90, 0.36, 0.012]; // 움직이는 키의 색(운지표의 주황): 잠깐 쳤다 떼는 키, 앞 음에서 달라진 키
const glsl = c => `vec3( ${c.map(x => x.toFixed(4)).join(', ')} )`;

const VERTEX = /* glsl */`
attribute float aOpen; attribute float aKind; attribute float aGive; attribute float aMark;
uniform vec4 uTone[ MATS ]; uniform vec4 uKind[ MATS ]; uniform vec4 uMove[ GROUPS ]; uniform float uHue[ GROUPS ]; uniform float uWarm[ GROUPS ];
varying float vOpen; varying vec4 vTone; varying vec4 vKind; varying vec4 vWood;
void main() {
  int kind = int( aKind + .5 ); int mat = kind / 64; float hue = uHue[ kind - mat * 64 ]; float warm = uWarm[ kind - mat * 64 ]; // hue: 0~1 누른 키, -1~0 잠깐 치는 키. warm: 앞 음에서 달라진 키
  vWood = vec4( position * 1000., mat == WOOD ? 1. : 0. );
  vOpen = aOpen; vTone = uTone[ mat ]; vKind = uKind[ mat ];
  { float f = max( min( abs( hue ), 1. ), warm * .85 ) * aMark; float go = hue < 0. ? 1. : warm; vTone = mix( vTone, vec4( mix( ${glsl(MARK)}, ${glsl(FLICK)}, go ), .5 ), f ); vKind = mix( vKind, vec4( 0., .12, .42, mix( .16, .22, go ) ), f ); }
`;
const DOWN = '#include <begin_vertex>\n  { int k = int( aKind + .5 ); k -= ( k / 64 ) * 64; transformed += uMove[ k ].xyz * ( uMove[ k ].w * aGive ); }';

export function createBody(turn, softness, room, { mats, groups, parent, go }) {
  const move = go.map(v => new THREE.Vector4(v[0] * 0.001, v[1] * 0.001, v[2] * 0.001, 0));
  const hue = new Float32Array(groups.length);
  const warm = new Float32Array(groups.length);
  const m = new THREE.MeshPhysicalMaterial({ name: 'Body', clearcoat: 1, clearcoatRoughness: 0.2, envMap: room, envMapIntensity: 1 });
  m.envMapRotation = turn;
  setBodyQuality(m, 'full');
  Object.assign(m.defines, { MATS: mats.length, GROUPS: groups.length, WOOD: mats.indexOf('wood') });
  const vec4s = at => mats.map(name => new THREE.Vector4(...LOOK[name][at]));
  m.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, { uShadow: { value: softness }, uTone: { value: vec4s(0) }, uKind: { value: vec4s(1) }, uMove: { value: move }, uHue: { value: hue }, uWarm: { value: warm } });
    shader.vertexShader = replaceOrThrow(replaceOrThrow(shader.vertexShader, 'void main() {', VERTEX), '#include <begin_vertex>', DOWN);
    const edits = [
      ['void main() {', 'varying float vOpen; varying vec4 vTone; varying vec4 vKind; varying vec4 vWood; float gSh = 1.;\nvoid main() {'],
      ['#include <shadowmap_pars_fragment>', `#include <shadowmap_pars_fragment>\n${STEADY_SHADOW}`],
      ['#include <color_fragment>', `diffuseColor.rgb = vTone.rgb;
  if ( vWood.w > .5 ) { vec3 p = vWood.xyz; // 단풍나무의 가로 물결과 세로 결
    float bend = 2.6 * sin( p.x * .085 + p.z * .06 + p.y * .011 );
    float wave = ( .6 * sin( p.y * .53 + bend + 3.1 * sin( p.y * .043 ) ) + .4 * sin( p.y * .31 - .7 * bend + 2.3 * sin( p.y * .029 + p.x * .04 ) ) ) * ( .5 + .5 * sin( p.y * .021 + p.x * .05 + 1.7 * sin( p.y * .009 ) ) );
    float grain = sin( p.x * 2.3 + p.z * 1.7 + 1.4 * sin( p.y * .019 ) ) * sin( p.x * .71 - p.z * .53 + p.y * .006 );
    diffuseColor.rgb *= 1. + .20 * wave + .07 * grain; }`],
      ['#include <roughnessmap_fragment>', 'float roughnessFactor = vTone.a;'],
      ['#include <metalnessmap_fragment>', 'float metalnessFactor = vKind.x;'],
      ['#include <emissivemap_fragment>', 'totalEmissiveRadiance += vTone.rgb * vKind.w;'],
      ['#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n  material.clearcoat = vKind.y;'],
      ['#include <lights_fragment_begin>', withSoftShadow(THREE.ShaderChunk.lights_fragment_begin, ' directLight.color *= gSh;')], // 멀리서 드리운 그림자일수록 부드럽다
      ['#include <aomap_fragment>', /* glsl */`
  { float open = clamp( vOpen, 0., 1. );
    reflectedLight.indirectDiffuse *= vKind.z * mix( vec3( .10, .055, .04 ), vec3( 1. ), pow( open, 1.1 ) ); // 손 가까이에서는 살빛이 돈다
    reflectedLight.indirectSpecular *= vKind.z * mix( .08, 1., open );
    reflectedLight.directDiffuse *= mix( .30, 1., smoothstep( .02, .35, open ) );
    clearcoatSpecularIndirect *= vKind.z * mix( .05, 1., smoothstep( .15, .8, open ) ); }`],
    ];
    for (const [find, replacement] of edits) shader.fragmentShader = replaceOrThrow(shader.fragmentShader, find, replacement);
  };
  m.customProgramCacheKey = () => 'bassoon-app';
  // 그림자도 내려간 키로 만든다. 그러지 않으면 누른 키가 제 그림자에 덮인다
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  depth.defines = { GROUPS: groups.length };
  depth.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, { uMove: { value: move } });
    shader.vertexShader = replaceOrThrow(replaceOrThrow(shader.vertexShader, 'void main() {', 'attribute float aKind; attribute float aGive;\nuniform vec4 uMove[ GROUPS ];\nvoid main() {'), '#include <begin_vertex>', DOWN);
  };
  depth.customProgramCacheKey = () => 'bassoon-depth';
  const mine = Object.fromEntries(groups.map((g, i) => [g, groups.map((_, j) => j).filter(j => j === i || (g && parent[j] === g))]).filter(([g]) => g && !g.startsWith('~')));
  /** 키를 누른 정도(0~1)와 색(0~1 누른 키, -1~0 잠깐 치는 키)을 정한다. 덮개도 함께 움직인다 */
  const press = (key, amount, tint = amount) => { for (const j of mine[key]) move[j].w = amount; hue[groups.indexOf(key)] = tint; };
  /** 앞 음에서 달라진 키들과, 그 색이 드러난 정도 */
  const mark = (list, amount) => { warm.fill(0); for (const key of list) { const n = groups.indexOf(key); if (n >= 0) warm[n] = amount; } };
  return { material: m, depth, press, mark, warm: key => warm[groups.indexOf(key)], on: key => move[groups.indexOf(key)].w, tint: key => hue[groups.indexOf(key)], move };
}

/** 매끈한 겉면에서는 부드러운 그림자의 알갱이가 눈에 띄어, 여유가 있는 기기에서는 더 촘촘하게 잰다 */
export function setBodyQuality(material, quality) {
  setShadowQuality(material, quality);
  if (quality === 'full') Object.assign(material.defines, { SHADOW_SEARCH: 12, SHADOW_TAPS: 32 });
}

/** 은색 키와 칠한 나무에 비치는 방(보는 쪽 기준: +z 가 카메라 쪽). 앞은 밝고 뒤는 어두워 가장자리가 또렷하다. 어두운 띠 두 줄이 둥근 겉면에 결을 준다 */
export function createRoom(renderer) {
  const scene = new THREE.Scene();
  const ball = new THREE.SphereGeometry(6, 144, 96);
  const p = ball.attributes.position;
  const step = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const band = (x, at, half, soft) => 1 - step(half, half + soft, Math.abs(((x - at + 540) % 360) - 180));
  const tone = [];
  for (let i = 0; i < p.count; i += 1) {
    const x = p.getX(i) / 6; const y = p.getY(i) / 6; const z = p.getZ(i) / 6;
    const az = Math.atan2(x, z) * 180 / Math.PI; const up = 1 - step(0.75, 0.97, Math.abs(y)); // 옆으로 돌아간 각(앞 0, 오른쪽 90)
    let t = 0.64 + 0.30 * step(9, 44, Math.abs(az)) - 0.62 * step(92, 150, Math.abs(az)) - 0.14 * step(140, 170, Math.abs(az));
    t = t * (1 - up) * 0.9 + t * up;
    t *= y < 0 ? 1 - 0.42 * step(0, 0.75, -y) : 1 + 0.35 * step(0.1, 0.8, y);
    t *= 1 - 0.80 * up * band(az, 31, 4, 5) * step(-0.95, -0.5, y);
    t *= 1 - 0.62 * up * band(az, 6.5, 2.2, 3.2);
    t *= 1 - 0.80 * up * band(az, -138, 6, 9);
    t += 4.2 * band(az, -48, 12, 7) * step(-0.62, -0.35, y) * (1 - step(0.55, 0.85, y));
    t += 2.6 * band(az, 78, 4, 4) * step(-0.62, -0.35, y) * (1 - step(0.55, 0.85, y));
    t += 3.0 * step(0.80, 0.90, y) * step(-0.2, 0.3, z);
    tone.push(t, t * 0.995, t * 0.985);
  }
  ball.setAttribute('color', new THREE.Float32BufferAttribute(tone, 3));
  scene.add(new THREE.Mesh(ball, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  const generator = new THREE.PMREMGenerator(renderer);
  const texture = generator.fromScene(scene, 0.004).texture;
  generator.dispose();
  scene.traverse(node => { node.geometry?.dispose?.(); node.material?.dispose?.(); });
  return texture;
}
