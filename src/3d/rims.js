// 엄지에 가린 키의 윤곽선. 뒤에서 볼 때 엄지가 덮은 키는 보이지 않으므로, 누른 키의 둘레를 엄지 위로 비쳐 보이게 그린다.
// 손이 맨 앞에 보이는 자리(스텐실 1)이면서 손보다 뒤에 있는 부분에만 그리고, 키가 보는 쪽을 향할 때만 나타난다.
import * as THREE from './vendor/three.module.min.js';

const TEAL = [0.03, 0.80, 0.76]; // 누른 키(화면에 그대로 나가는 sRGB 값)
const ORANGE = [1.0, 0.62, 0.10]; // 잠깐 쳤다 떼는 키, 앞 음에서 달라진 키
const BAND = 0.8; // 선의 너비(mm)
const step = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** rims: 키마다 둘레의 점 p(mm), 따라 움직이는 몫 w, 바깥 방향 n / move: 본체와 함께 쓰는 묶음의 움직임 */
export function createRims(rims, groups, move) {
  const P = []; const K = []; const G = []; const E = []; const F = []; const keys = [];
  for (const [key, { n, p, w }] of Object.entries(rims)) {
    const m = p.length / 3; const normal = new THREE.Vector3(...n); const points = Array.from({ length: m }, (_, i) => new THREE.Vector3(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]));
    const middle = points.reduce((a, b) => a.add(b), new THREE.Vector3()).divideScalar(m); const base = P.length / 3; const id = groups.indexOf(key);
    const put = (v, give, edge) => { P.push(v.x * 0.001, v.y * 0.001, v.z * 0.001); K.push(id); G.push(give); E.push(edge); };
    const inward = points.map((v, i) => { const t = points[(i + 1) % m].clone().sub(points[(i + m - 1) % m]); const d = t.cross(normal).normalize(); return d.dot(middle.clone().sub(v)) < 0 ? d.negate() : d; });
    points.forEach((v, i) => put(v, w[i], 1)); points.forEach((v, i) => put(v.clone().addScaledVector(inward[i], BAND), w[i], 1)); points.forEach((v, i) => put(v.clone().addScaledVector(inward[i], BAND), w[i], 0)); put(middle, w.reduce((a, b) => a + b) / m, 0);
    for (let i = 0; i < m; i += 1) { const j = (i + 1) % m; F.push(base + i, base + j, base + m + i, base + j, base + m + j, base + m + i, base + 2 * m + i, base + 2 * m + j, base + 3 * m); }
    keys.push({ key, id, normal, middle: middle.multiplyScalar(0.001) });
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  geometry.setAttribute('aKey', new THREE.Float32BufferAttribute(K, 1)); geometry.setAttribute('aGive', new THREE.Float32BufferAttribute(G, 1)); geometry.setAttribute('aEdge', new THREE.Float32BufferAttribute(E, 1));
  geometry.setIndex(F);
  const show = groups.map(() => new THREE.Vector4(0, 0, 0, 0));
  const material = new THREE.ShaderMaterial({
    name: 'Rims', defines: { GROUPS: groups.length }, uniforms: { uMove: { value: move }, uShow: { value: show } }, transparent: true, side: THREE.DoubleSide, depthWrite: false, depthFunc: THREE.GreaterDepth, stencilWrite: true, stencilRef: 1, stencilFunc: THREE.EqualStencilFunc,
    vertexShader: /* glsl */`
attribute float aKey; attribute float aGive; attribute float aEdge;
uniform vec4 uMove[ GROUPS ]; uniform vec4 uShow[ GROUPS ];
varying vec4 vColor;
void main() { int k = int( aKey + .5 ); vColor = vec4( uShow[ k ].rgb, uShow[ k ].a * mix( .16, .92, aEdge ) ); gl_Position = projectionMatrix * modelViewMatrix * vec4( position + uMove[ k ].xyz * ( uMove[ k ].w * aGive ), 1. ); }`,
    fragmentShader: 'varying vec4 vColor;\nvoid main() { if ( vColor.a < .01 ) discard; gl_FragColor = vColor; }',
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = 10; mesh.frustumCulled = false;
  const at = new THREE.Vector3(); const face = new THREE.Vector3();
  return {
    mesh,
    /** tint(키): 0~1 누른 키, -1~0 잠깐 치는 키. warm(키): 앞 음에서 달라진 키의 색이 드러난 정도 */
    show(camera, world, tint, warm) {
      let any = false;
      for (const { key, id, normal, middle } of keys) {
        const t = tint(key); const w = warm(key); const go = t < 0 ? 1 : w; const facing = face.copy(normal).applyQuaternion(world.quaternion).dot(at.copy(camera.position).sub(world.localToWorld(middle.clone())).normalize());
        const a = Math.max(Math.min(1, Math.abs(t)), w) * step(0.35, 0.7, facing); show[id].set(...TEAL.map((c, i) => c + (ORANGE[i] - c) * go), a); any ||= a > 0.01;
      }
      mesh.visible = any;
    },
  };
}
