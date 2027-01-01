import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = path => readFileSync(resolve(root, path), 'utf8');
const escapeHtml = value => value
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#x27;');

// 곡에 쓰는 낮은 음의 소리 파일(src/app/sounds/G2.mp3 …). 없는 음은 앱이 계산해서 소리 낸다
const lowSounds = () => Object.fromEntries(['G2', 'A2', 'B2', 'C3', 'D3', 'E3', 'G3'].map(id => [id, resolve(root, `src/app/sounds/${id}.mp3`)]).filter(([, file]) => existsSync(file)).map(([id, file]) => [id, readFileSync(file).toString('base64')]));

const substitutions = [
  ['/*STYLE*/', read('src/app/style.css')],
  ['/*MODEL*/', read('assets/stage.bundle.js')],
  ['/*DATA*/', JSON.stringify({ ...JSON.parse(read('src/app/data.json')), low: lowSounds() }).replaceAll('</', '<\\/')],
  ['/*UI*/', ['songs', 'score', 'tone', 'beat', 'song', 'controls'].map(name => read(`src/app/${name}.js`)).join('\n')],
  ['<!--LICENSES-->', escapeHtml(read('licenses/3d-model.txt') + '\n\n' + read('licenses/web-app.txt'))],
];

let html = read('src/app/mockup.html');
for (const [placeholder, value] of substitutions) {
  if (!html.includes(placeholder)) throw new Error(`Missing placeholder: ${placeholder}`);
  html = html.replace(placeholder, () => value);
}
writeFileSync(resolve(root, 'index.html'), html, 'utf8');
console.log('Built index.html');
