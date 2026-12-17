const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const fixture = require('./helpers/services-fixture.cjs');

const source = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8')
  .replace(/^import \* as pdfjs.*\r?\n/m, '')
  .replace(/^pdfjs\.GlobalWorkerOptions.*\r?\n/m, '')
  .replace(/^bootAuth\(\);/m, '');
const password = 'test-backup-password-only';

function application(data = fixture()) {
  const nodes = new Map(['lock', 'month', 'add-main', 'nav', 'connection-status', 'view'].map(id => ['#' + id, {}]));
  const alerts = [], downloads = [];
  let downloadBlob;
  const context = vm.createContext({
    TextEncoder, TextDecoder, URLSearchParams, crypto: webcrypto, btoa, atob,
    location: { hostname: 'localhost', search: '?local=1' }, navigator: {},
    document: {
      querySelector: selector => nodes.get(selector) || null, addEventListener() {},
      createElement: () => ({ click() { downloads.push({ name: this.download, blob: downloadBlob }); } })
    },
    Blob, URL: { createObjectURL: blob => { downloadBlob = blob;return 'blob:test-backup'; }, revokeObjectURL() {} },
    setTimeout: callback => { callback();return 0; }, clearTimeout() {},
    alert: message => alerts.push(message), prompt: () => password
  });
  vm.runInContext(source + `
    let saves=0;
    save=async()=>{saves++};
    globalThis.app={
      load(data){state=normalizeState(data);storageMode='cloud'},
      get state(){return state},get saves(){return saves},
      enc64,dec64,derive,encrypted,unlocked,
      downloadBackup(){wire();return $('#view').onclick({target:{closest:()=>({id:'export-backup',dataset:{}})}})}
    };
  `, context);
  context.app.load(data);
  return { app: context.app, alerts, downloads };
}

test('base64 conversion preserves binary bytes and padding for large arrays and partial views', () => {
  const { app } = application();
  for (const length of [0, 1, 2, 3, 32767, 32768, 32769, 65537, 500000]) {
    const bytes = Uint8Array.from({ length }, (_, i) => (i * 29 + 7) & 255);
    const expected = Buffer.from(bytes).toString('base64');
    assert.equal(app.enc64(bytes), expected);
    assert.equal(app.enc64(bytes.buffer), expected);
    assert.deepEqual(Buffer.from(app.dec64(expected)), Buffer.from(bytes));
  }
  const bytes = Uint8Array.from([0, 128, 255, 13, 10]);
  assert.equal(app.enc64(bytes.subarray(1, 4)), Buffer.from([128, 255, 13]).toString('base64'));
});

test('the cloud download handler produces a large encrypted backup that restores every record without a stack overflow', async () => {
  const data = fixture();
  data.payeeMonths = [{ id: 'manual', payeeId: 'gas', month: '2026-10', paid: true, markedDate: '2026-11-05' }];
  data.charges = [{ id: 'credit', cardId: 'visa', month: '2026-12', date: '2026-11-05', serviceMonth: '2026-11', amount: 100, usdAmount: 0, servicePayment: true, payeeId: 'edenor', description: 'Edenor' }];
  data.cards = [{ id: 'visa', accountId: 'bank', name: 'Visa' }];
  for (let i = 0; i < 3000; i++) data.transactions.push({
    id: 'backup-' + i, kind: 'expense', accountId: 'bank', date: '2026-11-05',
    amount: 1 + i / 100, description: ('Registro de prueba: Ñandú, café, dólares y hogar 🏡. ').repeat(6)
  });
  const { app, alerts, downloads } = application(data), before = JSON.stringify(app.state);
  assert.ok(Buffer.byteLength(before, 'utf8') > 1000000);
  await app.downloadBackup();
  assert.deepEqual(alerts, []);
  assert.equal(downloads.length, 1);
  assert.match(downloads[0].name, /^hogar-respaldo-nube-\d{4}-\d{2}-\d{2}\.json$/);
  const blob = JSON.parse(await downloads[0].blob.text());
  assert.equal(blob.format, 'hogar-cifrado');
  assert.equal(blob.version, 1);
  assert.equal(blob.kdf, 'PBKDF2-SHA256');
  assert.equal(blob.iterations, 310000);
  const restored = await app.unlocked(blob, password);
  assert.equal(JSON.stringify(restored.data), before);
  assert.equal(JSON.stringify(app.state), before);
  assert.equal(app.saves, 1);
});

test('existing encrypted backup files remain compatible and still reject an incorrect password', async () => {
  const { app } = application(), before = JSON.stringify(app.state);
  const salt = Uint8Array.from({ length: 16 }, (_, i) => i), iv = Uint8Array.from({ length: 12 }, (_, i) => 20 + i);
  const key = await app.derive(password, salt);
  const cipher = await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(before));
  const legacy = {
    format: 'hogar-cifrado', version: 1, kdf: 'PBKDF2-SHA256', iterations: 310000,
    salt: Buffer.from(salt).toString('base64'), iv: Buffer.from(iv).toString('base64'), data: Buffer.from(cipher).toString('base64')
  };
  assert.equal(JSON.stringify((await app.unlocked(legacy, password)).data), before);
  await assert.rejects(app.unlocked(legacy, 'incorrect-password'), error => error.name === 'OperationError');
});
