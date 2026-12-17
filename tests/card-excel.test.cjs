const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ExcelJS = require('../public/vendor/exceljs-4.4.0.min.js');
const browserExcel = fs.readFileSync(require.resolve('../public/vendor/exceljs-4.4.0.min.js'), 'utf8');
const fixture = require('./helpers/dollar-fixture.cjs');

const source = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8')
  .replace(/^import \* as pdfjs.*\r?\n/m, '')
  .replace(/^pdfjs\.GlobalWorkerOptions.*\r?\n/m, '')
  .replace(/^bootAuth\(\);/m, '');

function application(charges) {
  const nodes = new Map(['lock', 'month', 'add-main', 'nav', 'connection-status', 'view', 'export-charges']
    .map(id => ['#' + id, {}]));
  let blob;
  const downloads = [], alerts = [];
  const context = vm.createContext({
    TextEncoder, TextDecoder, URLSearchParams, Date, btoa, atob, Blob,
    location: { hostname: 'localhost', search: '?local=1' }, navigator: {},
    URL: { createObjectURL(data) { blob = data; return 'blob:test'; }, revokeObjectURL() {} },
    setTimeout, clearTimeout, setImmediate, clearImmediate, alert: msg => alerts.push(msg),
    document: {
      querySelector: selector => nodes.get(selector), addEventListener() {},
      createElement: () => ({ click() { downloads.push({ name: this.download, blob }); } })
    }
  });
  // The browser bundle must see the same Array constructor as the app when writing rows.
  vm.runInContext('globalThis.window=globalThis;globalThis.self=globalThis;', context);
  vm.runInContext(browserExcel, context);
  vm.runInContext(source + `
    modal=(title,body)=>{globalThis.body=body};
    globalThis.startTest=data=>{
      state=normalizeState(data);
      selectedMonth='2026-12';
      openCardCharges('visa');
    };
  `, context);
  const data = fixture();
  data.cards[0].name = 'Visa / Nación';
  data.charges = charges;
  context.startTest(data);
  return { button: nodes.get('#export-charges'), html: context.body, downloads, alerts, data };
}

const charge = { cardId: 'visa', month: '2027-01', date: '2026-12-15', description: 'Librería & Café', amount: 14895.78 };
test('the Excel button exports only the displayed card and statement in list order, as typed values', async () => {
  const { button, html, downloads, alerts, data } = application([
    { ...charge, month: '2027-02', amount: 999 },
    { ...charge, cardId: 'master', amount: 333 },
    { ...charge, date: '', description: '=1+2', amount: 5000, servicePayment: true },
    { ...charge, installmentCurrent: 2, installmentTotal: 3 },
    { ...charge, date: '2026-12-01', description: 'Compra', amount: 12.50, installment: '1/4' }
  ]);
  const before = JSON.stringify(data);
  assert.match(html, /id="export-charges".*Exportar consumos a Excel/);
  assert.match(html, /3 consumos cargados para enero de 2027/);
  const exporting = button.onclick();
  assert.equal(button.disabled, true);
  await exporting;
  assert.equal(button.disabled, false);
  assert.deepEqual(alerts, []);
  assert.equal(downloads.length, 1);
  const { name, blob } = downloads[0];
  assert.equal(name, 'Consumos-Visa - Nación-2027-01.xlsx');
  assert.equal(blob.type, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  const book = await new ExcelJS.Workbook().xlsx.load(await blob.arrayBuffer());
  assert.deepEqual(book.worksheets.map(s => s.name), ['Pesos']);
  const sheet = book.worksheets[0];
  assert.equal(sheet.rowCount, 4);
  assert.equal(sheet.columnCount, 4);
  assert.deepEqual(sheet.getRow(1).values.slice(1), ['Fecha', 'Descripcion', 'Monto', 'Cuotas']);
  assert.deepEqual(sheet.getRow(2).values.slice(1), [new Date('2026-12-01'), 'Compra', 12.5, '1 de 4']);
  assert.deepEqual(sheet.getRow(3).values.slice(1), [new Date('2026-12-15'), 'Librería & Café', 14895.78, '2 de 3']);
  assert.equal(sheet.getCell('A4').value, null);
  assert.equal(sheet.getCell('B4').value, '=1+2');
  assert.equal(sheet.getCell('B4').formula, undefined);
  assert.equal(sheet.getCell('C4').value, 5000);
  assert.ok(!sheet.getCell('D4').value);
  assert.equal(sheet.autoFilter, 'A1:D4');
  assert.equal(sheet.views[0].ySplit, 1);
  assert.equal(JSON.stringify(data), before);
});

test('mixed and dollar-only exports keep each currency numeric and separate', async () => {
  for (const amount of [0, 240.85]) {
    const { button, downloads } = application([
      { ...charge, amount, usdAmount: 12.3, installment: '2 de 3' },
      { ...charge, amount: 0, usdAmount: 5.75, date: '2026-12-28' }
    ]);
    await button.onclick();
    const book = await new ExcelJS.Workbook().xlsx.load(await downloads[0].blob.arrayBuffer());
    assert.deepEqual(book.worksheets.map(s => s.name), amount ? ['Pesos', 'Dólares'] : ['Dólares']);
    const dollars = book.getWorksheet('Dólares');
    assert.equal(dollars.getCell('C2').value, 12.3);
    assert.match(dollars.getCell('C2').numFmt, /US\$/);
    assert.equal(dollars.getCell('C3').value, 5.75);
    assert.equal(dollars.getCell('D2').value, '2 de 3');
    if (amount) {
      assert.equal(book.getWorksheet('Pesos').rowCount, 2);
      assert.equal(book.getWorksheet('Pesos').getCell('C2').value, amount);
    }
  }
});
