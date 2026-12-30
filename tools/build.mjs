import { readFileSync, writeFileSync } from 'node:fs';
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

const substitutions = [
  ['/*STYLE*/', read('src/app/style.css')],
  ['/*MODEL*/', read('assets/stage.bundle.js')],
  ['/*DATA*/', JSON.stringify(JSON.parse(read('src/app/data.json'))).replaceAll('</', '<\\/')],
  ['/*UI*/', read('src/app/controls.js')],
  ['<!--LICENSES-->', escapeHtml(read('licenses/3d-model.txt') + '\n\n' + read('licenses/web-app.txt'))],
];

let html = read('src/app/mockup.html');
for (const [placeholder, value] of substitutions) {
  if (!html.includes(placeholder)) throw new Error(`Missing placeholder: ${placeholder}`);
  html = html.replace(placeholder, () => value);
}
writeFileSync(resolve(root, 'index.html'), html, 'utf8');
console.log('Built index.html');
