// 화면 코드(src/app)는 한 파일로 묶여 쓰이는 보통 스크립트라, 검사에서는 여기서 묶어 읽는다
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** names: src/app의 스크립트 이름들, give: 그 스크립트가 쓰는 것. 값: 이름을 주면 그 스크립트 안의 것을 돌려주는 함수 */
export function load(names, give = {}) {
  const box = vm.createContext({ console, ...give });
  vm.runInContext(names.map(name => readFileSync(resolve(root, `src/app/${name}.js`), 'utf8')).join('\n'), box);
  return what => vm.runInContext(what, box);
}
const data = JSON.parse(readFileSync(resolve(root, 'src/app/data.json'), 'utf8'));
/** 앱과 같은 음의 표(20음 + 낮은 음 일곱 개)와 키의 표 */
export const tables = get => ({ notes: { ...data.notes, ...get('LOW_NOTES') }, keys: data.keys });
/** 3D 엔진이 쓰는 음마다의 키 (src/3d/embedded-data.js의 play.json) */
export function engineNotes() {
  const text = readFileSync(resolve(root, 'src/3d/embedded-data.js'), 'utf8'), at = text.indexOf('play.json', text.indexOf('STORE')), from = text.indexOf('"', text.indexOf(':', at)) + 1;
  return JSON.parse(Buffer.from(text.slice(from, text.indexOf('"', from)), 'base64').toString('utf8')).notes;
}
