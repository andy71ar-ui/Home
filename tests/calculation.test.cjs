const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

const source = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8')
  .replace(/^import \* as pdfjs.*\r?\n/m, '')
  .replace(/^pdfjs\.GlobalWorkerOptions.*\r?\n/m, '')
  .replace(/^bootAuth\(\);/m, '');

const month = '2026-12';
function calculation(data = {}) {
  const nodes = new Map();
  const context = vm.createContext({
    TextEncoder, TextDecoder, URLSearchParams, crypto: webcrypto, btoa, atob,
    location: { hostname: 'localhost', search: '?local=1' }, navigator: {},
    document: { querySelector: key => nodes.get(key) || {}, addEventListener() {} }
  });
  vm.runInContext(source + `
    globalThis.app = {
      load(data){state=normalizeState(data);view='calculo';selectedMonth='2026-12'},
      get state(){return state},
      balance:availableForPayments, payments:pendingPayments, html:renderCalculation, wire:wireCalculation
    };
  `, context);
  context.app.load({
    version: 1, members: ['Yo'], accounts: [{ id: 'bank', name: 'Banco', opening: 100 }],
    cards: [{ id: 'visa', name: 'Visa', accountId: 'bank' }],
    expenseCategories: [{ id: 'service', name: 'Servicios' }],
    payees: [{ id: 'water', name: 'Agua', categoryId: 'service' }],
    transactions: [], bills: [], charges: [], statements: [], loans: [], ...data
  });
  return { app: context.app, nodes };
}

test('available funds include all account balances through the chosen month in one currency', () => {
  const { app } = calculation({
    accounts: [{ id: 'a', opening: 100 }, { id: 'b', opening: -30 }, { id: 'usd', opening: 80, currency: 'USD' }],
    transactions: [
      { accountId: 'a', date: '2026-11-01', kind: 'income', amount: 50 },
      { accountId: 'a', date: '2026-12-01', kind: 'transfer_out', amount: 40 },
      { accountId: 'b', date: '2026-12-01', kind: 'transfer_in', amount: 40 },
      { accountId: 'a', date: '2026-12-20', kind: 'expense', amount: 0.25 },
      { accountId: 'usd', date: '2026-12-21', kind: 'expense', amount: 5 },
      { accountId: 'b', date: '2027-01-03', kind: 'income', amount: 800 }
    ]
  });
  assert.equal(app.balance('ARS', month), 119.75);
  assert.equal(app.balance('USD', month), 75);
  assert.equal(app.balance('ARS', '2027-01'), 919.75);
  assert.match(app.html(), /No hay pagos pendientes/);
});

test('each card owes only its remaining balance, including a carry once even without a due date', () => {
  const { app } = calculation({
    statements: [{ cardId: 'visa', month: '2026-11', amount: 100, usdAmount: 25, carriedForward: true }],
    transactions: [
      { kind: 'card_payment', cardId: 'visa', statementMonth: '2026-11', amount: 60, date: '2026-11-20' },
      { kind: 'card_payment', cardId: 'visa', statementMonth: month, amount: 10, date: '2026-12-03' }
    ],
    charges: [{ cardId: 'visa', month, amount: 20, usdAmount: 5 }]
  });
  const list = currency => app.payments(currency, month);
  assert.deepEqual(Array.from(list('ARS'), p => p.amount), [50]);
  assert.match(list('ARS')[0].detail, /Estimado/);
  assert.equal(list('USD')[0].amount, 30);
  app.state.statements.push({ cardId: 'visa', month, amount: 75, usdAmount: 35, due: '2026-12-20' });
  assert.deepEqual(Array.from(list('ARS'), p => p.amount), [65]);
  assert.equal(list('USD')[0].amount, 35);
  app.state.transactions.push({ kind: 'card_payment', cardId: 'visa', statementMonth: month, amount: 65 });
  assert.equal(list('ARS').length, 0);
});

test('paid, manual and credit-covered bills are excluded and one payment cannot cover two invoices', () => {
  const bill = { name: 'Agua', payeeId: 'water', amount: 30, due: '2026-12-05' };
  const { app } = calculation({
    bills: [bill, { ...bill, due: '2026-12-10', paid: true },
      { ...bill, due: '2026-11-01' }, { ...bill, due: '2026-10-01' }],
    payeeMonths: [{ payeeId: 'water', month: '2026-11', paid: true }],
    transactions: [{ kind: 'expense', payeeId: 'water', date: '2026-12-08', amount: 40 }],
    charges: [{ cardId: 'visa', month: '2026-11', servicePayment: true, payeeId: 'water', serviceMonth: '2026-10', amount: 30 }]
  });
  const list = app.payments('ARS', month);
  assert.deepEqual(Array.from(list, p => p.amount), [20]);
  assert.equal(list[0].due, bill.due);
  assert.match(list[0].detail, /Pago parcial/);
  assert.equal(app.payments('ARS', '2026-10').length, 0);
  const november = app.payments('ARS', '2026-11');
  assert.equal(november.length, 1);
  assert.match(november[0].detail, /Tarjeta/);
  assert.equal(november[0].amount, 30);
});

test('the list and select-all checkboxes never include another month or advance the next card statement', () => {
  const { app } = calculation({
    bills: [
      { name: 'Anterior', due: '2026-11-30', amount: 12 },
      { name: 'Actual', due: '2026-12-18', amount: 25 },
      { name: 'Futura', due: '2027-01-02', amount: 34 }
    ],
    statements: [{ cardId: 'visa', month, amount: 100, usdAmount: 10, carriedForward: true }],
    transactions: [{ kind: 'card_payment', cardId: 'visa', statementMonth: month, amount: 60, date: '2026-12-05' }],
    charges: [{ cardId: 'visa', date: '2026-12-03', month: '2027-01', amount: 50, usdAmount: 5 }]
  });
  const html = app.html();
  assert.match(html, /Pagos de diciembre de 2026/);
  assert.doesNotMatch(html, /Todos los meses|calc-scope|Anterior|Futura|Visa/);
  assert.deepEqual(Array.from(html.matchAll(/type="checkbox" value="([^"]+)"/g), m => m[1]), ['25']);
  assert.equal(app.payments('USD', month).length, 0);
  const january = currency => Array.from(app.payments(currency, '2027-01'), p => p.amount);
  assert.deepEqual(january('ARS'), [34, 90]);
  assert.deepEqual(january('USD'), [15]);
  app.state.statements.push({ cardId: 'visa', month: '2027-01', amount: 95, usdAmount: 16 });
  assert.doesNotMatch(app.html(), /Visa/);
  assert.deepEqual(january('ARS'), [34, 95]);
  assert.deepEqual(january('USD'), [16]);
});

test('a statement with a later due date is payable in its due month only', () => {
  const { app } = calculation({ statements: [{ cardId: 'visa', month, due: '2027-01-03', amount: 85 }] });
  assert.equal(app.payments('ARS', month).length, 0);
  assert.deepEqual(Array.from(app.payments('ARS', '2027-01'), p => p.amount), [85]);
});

test('loan installments subtract partial payments only in the selected installment month', () => {
  const installment = { loanId: 'loan', name: 'Personal', installment: 100 };
  const { app } = calculation({
    loanMonths: [{ ...installment, month }, { ...installment, month: '2026-10', skipped: true },
      { ...installment, month: '2026-11' }, { ...installment, month: '2027-01' }],
    transactions: [{ kind: 'loan_payment', loanId: 'loan', date: '2027-01-04', loanMonth: month, amount: 15.1 },
      { kind: 'loan_payment', loanId: 'loan', date: '2026-12-01', loanMonth: month, amount: 20.2 }]
  });
  const totals = period => Array.from(app.payments('ARS', period), p => p.amount);
  assert.deepEqual(totals(month), [64.7]);
  assert.deepEqual(totals('2026-10'), []);
  assert.deepEqual(totals('2026-11'), [100]);
  assert.deepEqual(totals('2027-01'), [100]);
  assert.equal(app.payments('USD', month).length, 0);
  app.state.transactions.push({ kind: 'loan_payment', loanId: 'loan', loanMonth: month, amount: 64.7 });
  assert.deepEqual(totals(month), []);
});

test('checking, unchecking, selecting all and clearing only change the simulation', () => {
  const { app, nodes } = calculation({ bills: [30.2, 69.8, 10].map((amount, i) => ({
    id: String(i), name: '<Factura ' + i + '>', due: '2026-12-05', amount
  })) });
  const before = JSON.stringify(app.state);
  const html = app.html();
  assert.match(html, /&lt;Factura 0&gt;/);
  const classes = { toggle() {} };
  const boxes = Array.from(html.matchAll(/type="checkbox" value="([\d.]+)"/g), m => {
    const status = { classList: classes };
    return { checked: false, value: m[1], status, closest: () => ({ classList: classes, querySelector: () => status }) };
  });
  assert.equal(boxes.length, 3);
  nodes.set('#calculation', {
    dataset: { available: '100' }, classList: classes,
    querySelectorAll: () => boxes, querySelector: () => ({ style: {} })
  });
  for (const id of ['sum', 'left', 'caption', 'count', 'all', 'clear']) nodes.set('#calc-' + id, {});
  app.wire();
  const toggle = i => { boxes[i].checked = !boxes[i].checked; boxes[i].onchange(); };
  const text = id => nodes.get('#calc-' + id).textContent;
  toggle(1);
  toggle(0);
  assert.equal(text('count'), 'Seleccionado (2)');
  assert.match(text('sum'), /100,00/);
  assert.match(text('left'), /\s0,00$/);
  assert.equal(boxes[1].status.textContent, 'Prioridad 1');
  nodes.get('#calc-all').onclick();
  assert.equal(text('caption'), 'Te faltan');
  assert.match(text('left'), /10,00/);
  assert.match(boxes[2].status.textContent, /Sin cubrir/);
  toggle(1);
  assert.equal(text('caption'), 'Te quedan');
  assert.match(text('left'), /59,80/);
  assert.equal(boxes[0].status.textContent, 'Prioridad 1');
  assert.match(boxes[1].status.textContent, /Faltan .*10,00/);
  nodes.get('#calc-clear').onclick();
  assert.ok(boxes.every(box => !box.checked));
  assert.match(text('left'), /100,00/);
  assert.equal(JSON.stringify(app.state), before);
});
