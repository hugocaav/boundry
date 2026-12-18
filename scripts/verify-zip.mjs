import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { unzipSync, strFromU8 } from 'fflate';

const { name, version } = JSON.parse(readFileSync('package.json', 'utf8'));
const path = `.output/${name}-${version}-chrome.zip`;
const data = readFileSync(path);
const files = unzipSync(data);
function resource(file) {
  assert(files[file]?.length, `Missing resource: ${file}`);
  return files[file];
}
const manifest = JSON.parse(strFromU8(resource('manifest.json')));
assert.equal(manifest.manifest_version, 3);
assert.equal(manifest.version, version);
assert.deepEqual(manifest.permissions.sort(), ['offscreen', 'storage']);
assert.deepEqual(manifest.host_permissions ?? [], []);
assert.match(manifest.content_security_policy.extension_pages, /(?:^|;)\s*connect-src 'self';/);
const hosts = [
  'chat.openai.com',
  'chatgpt.com',
  'claude.ai',
  'copilot.cloud.microsoft',
  'copilot.com',
  'copilot.microsoft.com',
  'gemini.google.com',
  'm365.cloud.microsoft',
].map((host) => `https://${host}/*`);
assert.deepEqual(manifest.content_scripts.flatMap((script) => script.matches).sort(), hosts);
for (const script of manifest.content_scripts) {
  assert.equal(script.run_at, 'document_start');
  script.js.forEach(resource);
}
for (const asset of manifest.web_accessible_resources) {
  assert.deepEqual(asset.matches.sort(), hosts);
  asset.resources.forEach(resource);
}
for (const file of [
  manifest.action.default_popup,
  manifest.background.service_worker,
  manifest.options_ui.page,
  manifest.storage.managed_schema,
  'offscreen.html',
  'sanitizer.js',
  'fonts/OFL.txt',
  'THIRD-PARTY-NOTICES.txt',
  'ocr/worker.min.js.LICENSE.txt',
])
  resource(file);
assert.equal(strFromU8(resource('LICENSE.txt')).trim(), readFileSync('LICENSE', 'utf8').trim());
for (const size of [16, 32, 48, 128]) {
  const icon = Buffer.from(resource(manifest.icons[size]));
  assert.equal(icon.readUInt32BE(16), size);
  assert.equal(icon.readUInt32BE(20), size);
}
for (const source of [
  'tesseract.js/dist/worker.min.js',
  'tesseract.js-core/tesseract-core-lstm.wasm.js',
  '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
]) {
  const file = source.split('/').at(-1);
  assert(
    readFileSync('node_modules/' + source).equals(resource('ocr/' + file)),
    `OCR asset mismatch: ${file}`,
  );
}
for (const file of Object.keys(files)) {
  assert(
    !/(^|\/)(\.|tests?\/|docs\/|node_modules\/)|\.(map|pem|key|ts|log)$/i.test(file),
    `Unexpected file: ${file}`,
  );
}
console.log(path, 'SHA-256', createHash('sha256').update(data).digest('hex'));
