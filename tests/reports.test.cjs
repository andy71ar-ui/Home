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

function reports(data) {
  const context = vm.createContext({
    TextEncoder, TextDecoder, URLSearchParams, crypto: webcrypto, btoa, atob,
    location: { hostname: 'localhost', search: '?local=1' }, navigator: {},
    document: { querySelector: () => ({}), addEventListener() {} }
  });
  vm.runInContext(source + `
    const panel={getBoundingClientRect:()=>({top:0}),focus(){}};
    document.querySelector=()=>panel;
    render=()=>{panel.html=renderReports();wireReports()};
    globalThis.app = {
      load(data){state=normalizeState(data);view='reportes';selectedMonth='2026-12'},
      get state(){return state},
      rows:reportRows, filter:reportFilter, html:renderReports,
      total(month,currency='ARS',mode){return reportSum(reportRows(month,currency,mode))},
      change(id,value){render();panel.onchange({target:{id,value}});return panel.html},
      click(group){render();panel.onclick({target:{closest:()=>({dataset:{reportRow:group}})}});return panel.html}
    };
  `, context);
  context.app.load({
    version: 1, members: ['Yo'], accounts: [{ id: 'bank', name: 'Banco', type: 'bank' }],
    cards: [{ id: 'visa', name: 'Visa', accountId: 'bank' }],
    expenseCategories: [{ id: 'food', name: 'Supermercado' }, { id: 'tax', name: 'Impuestos' }],
    payees: [{ id: 'arba', name: 'ARBA', categoryId: 'tax' }],
    transactions: [], bills: [], charges: [], statements: [], loans: [], ...data
  });
  return context.app;
}
const dec = '2026-12', jan = '2027-01';
const expense = { kind: 'expense', date: '2026-12-03', accountId: 'bank', amount: 10.5, expenseCategoryId: 'food', description: 'Súper' };
const payment = { kind: 'card_payment', cardId: 'visa', date: '2026-12-04', statementMonth: dec, amount: 40 };
const charge = { cardId: 'visa', month: dec, description: 'Súper', expenseCategoryId: 'food', amount: 75 };
const summary = { cardId: 'visa', month: dec, amount: 100 };

test('Rubro combines cash, account expenses and card purchases by statement month, including from grouped cards', () => {
  const app = reports({
    accounts: [{ id: 'cash', name: 'Efectivo', type: 'cash' }, { id: 'bank', name: 'Banco', type: 'bank' }],
    transactions: [
      { ...expense, accountId: 'cash', amount: 82500, description: 'Día' },
      { ...expense, amount: 12000, description: 'Coto' },
      { ...expense, kind: 'transfer_out', amount: 9000 }, payment
    ],
    charges: [
      { ...charge, date: '2026-11-30', amount: 30000, description: 'Coto' },
      { ...charge, month: jan, amount: 9500, description: 'Día' },
      { ...charge, expenseCategoryId: '', payeeId: 'arba', amount: 150 }
    ],
    statements: [{ ...summary, amount: 35000 }]
  });
  const before = JSON.stringify(app.state);
  const select = (id, value) => app.change('report-' + id, value);
  assert.match(app.html(), /value="split" selected>Por rubro de compra/);
  for (const action of ['direct', 'grouped', 'chart']) {
    if (action !== 'direct') {
      const grouped = select('cards', 'grouped');
      assert.match(grouped, /value="Impuestos"/); // Only recorded on the card.
      assert.match(grouped, /report-card-title/);
    }
    const html = (action === 'chart' ? app.click('Supermercado') : select('group', 'Supermercado')).replace(/\s/g, '');
    assert.equal(app.filter.cardMode, 'split');
    assert.equal(app.filter.group, 'Supermercado');
    assert.match(html, /Diciembrede2026<\/h3><strong>\$124\.500,00/);
    assert.match(html, /Enerode2027<\/h3><strong>\$9\.500,00/);
    assert.match(html, /Efectivo<b>\$82\.500,00/);
    assert.match(html, /Cuentas<b>\$12\.000,00/);
    assert.match(html, /Tarjetas<b>\$30\.000,00/);
    assert.doesNotMatch(html, /ARBA|Restodelresumen/);
    assert.match(select('item', 'Coto').replace(/\s/g, ''), /Diciembrede2026<\/h3><strong>\$42\.000,00/);
  }
  select('cards', 'grouped');
  assert.match(select('group', 'Impuestos').replace(/\s/g, ''), /Diciembrede2026<\/h3><strong>\$150,00/);
  assert.equal(JSON.stringify(app.state), before);
});

test('purchase dates override statement dates and undated single charges count one month earlier', () => {
  const app = reports({
    transactions: [expense, payment],
    statements: [{ ...summary, amount: 300, carriedForward: true }],
    charges: [
      { ...charge, month: '2027-02', date: '2026-12-30', amount: 35, usdAmount: 6 },
      { ...charge, month: jan, amount: 26, usdAmount: 2 },
      { ...charge, month: jan, date: '2027-01-05', amount: 12 },
      { ...charge, month: dec, date: '2026-11-25', amount: 300 },
      { ...charge, month: jan, date: '2026-12-10', installment: '1 de 2', amount: 18 },
      { ...charge, month: '2027-02', date: '2026-12-10', installment: '2 de 2', amount: 18 }
    ]
  });
  app.change('report-group', 'Supermercado');
  const html = app.change('report-cards', 'purchases');
  assert.equal(app.filter.group, 'Supermercado');
  assert.match(html, /Sin fecha de compra · Resumen de enero de 2027/);
  assert.equal(app.total(dec), 71.5);
  assert.equal(app.total(dec, 'USD'), 8);
  assert.equal(app.total(jan), 30);
  assert.equal(app.total('2027-02'), 18);
  assert.equal(app.total('2026-11'), 300);
  assert.doesNotMatch(html, /report-card-title|class="report-estimate"|Parte pagada/);
  app.change('report-cards', 'split');
  assert.equal(app.filter.group, 'Supermercado');
  assert.equal(app.total(jan), 316);
});

test('a service paid by card covers the bill once in purchase view, even with a later statement', () => {
  const app = reports({
    bills: [{ name: 'ARBA', payeeId: 'arba', due: '2026-12-10', amount: 100 }],
    charges: [{ ...charge, date: '2026-12-11', servicePayment: true, payeeId: 'arba', expenseCategoryId: 'tax', serviceMonth: dec, month: jan, amount: 100 }]
  });
  app.change('report-cards', 'purchases');
  assert.equal(app.total(dec), 100);
  assert.equal(app.total(jan), 0);
  assert.deepEqual(Array.from(app.rows(dec, 'ARS'), r => [r.group, r.item, r.source]), [['Impuestos', 'ARBA', 'Tarjetas']]);
});

test('reports compare only recorded expenses across the year boundary and do not change the ledger', () => {
  const app = reports({
    transactions: [
      expense, { ...expense, date: '2027-01-01', amount: 8 }, { ...expense, currency: 'USD', amount: 3 },
      ...['income', 'transfer_in', 'transfer_out', 'cash_withdrawal'].map(kind => ({ ...expense, kind }))
    ],
    bills: [{ due: '2027-01-05', amount: 12, name: 'ARBA', payeeId: 'arba' }]
  });
  const before = JSON.stringify(app.state);
  assert.equal(app.total(dec), 10.5);
  assert.equal(app.total(dec, 'USD'), 3);
  assert.equal(app.total(jan), 20);
  const html = app.html();
  assert.match(html, /Diciembre de 2026/);
  assert.match(html, /Enero de 2027/);
  assert.match(html, /data-report-row="Impuestos"/);
  Object.assign(app.filter, { group: 'Supermercado', item: 'Súper' });
  assert.match(app.html(), /10,50/);
  assert.match(app.html(), /8,00/);
  assert.doesNotMatch(app.html(), /20,00|ARBA/);
  assert.equal(JSON.stringify(app.state), before);
});

test('a statement includes its payments and charges once, in either grouping and currency', () => {
  const app = reports({
    transactions: [payment, { ...payment, amount: 15, date: '2027-01-02' }, expense],
    statements: [{ ...summary, usdAmount: 12 }],
    charges: [{ ...charge, usdAmount: 5 }, { ...charge, month: jan, installment: '2 de 3', usdAmount: 7 }]
  });
  for (const mode of ['grouped', 'split']) {
    assert.equal(app.total(dec, 'ARS', mode), 110.5);
    assert.equal(app.total(dec, 'USD', mode), 12);
    assert.equal(app.total(jan, 'ARS', mode), 75);
    assert.equal(app.total(jan, 'USD', mode), 7);
  }
  assert.deepEqual(Array.from(app.rows(dec, 'ARS', 'split'), r => [r.group, r.amount]), [
    ['Supermercado', 75], ['Tarjetas sin detalle', 25], ['Supermercado', 10.5]
  ]);
  assert.ok(app.rows(dec, 'ARS').every(r => !r.estimated));
  assert.ok(app.rows(jan, 'ARS')[0].estimated);
  assert.match(app.html(), /Cuota 2 de 3/);
});

test('carried balances move once, whether the following statement is known or estimated', () => {
  const app = reports({
    transactions: [payment], statements: [{ ...summary, carriedForward: true, usdAmount: 20 }],
    charges: [charge, { ...charge, month: jan, amount: 10, usdAmount: 5 }]
  });
  assert.equal(app.total(dec), 40);
  assert.equal(app.total(dec, 'USD'), 0);
  assert.equal(app.total(jan), 70);
  assert.equal(app.total(jan, 'USD'), 25);
  app.state.statements.push({ ...summary, month: jan, amount: 80, usdAmount: 25 });
  assert.equal(app.total(jan), 80);
  assert.equal(app.total(jan, 'USD', 'split'), 25);
  assert.equal(app.rows(jan, 'ARS', 'split').find(r => r.group === 'Supermercado').amount, 10);
});

test('only grouped cards show original statement, payments, transfer and the next total', () => {
  const app = reports({
    transactions: [expense, payment, { ...payment, amount: 10, date: '2027-01-05' }],
    statements: [{ ...summary, carriedForward: true, usdAmount: 20 }],
    charges: [charge, { ...charge, month: jan, amount: 25, usdAmount: 3 }]
  });
  app.filter.cardMode = 'grouped';
  const chart = () => app.html().split('class="panel report-chart"')[1].split('</section>')[0];
  const values = () => Array.from(chart().matchAll(/class="report-short">([^<]+)<\/span>[^]*?<strong>([^<]+)<\/strong>/g),
    m => [m[1], m[2].replace(/^[^0-9]+/, '')]);
  assert.match(chart(), /Resumen de diciembre<\/span>\s*<strong>[^<]*100,00/);
  assert.deepEqual(values().slice(0, 3), [['dic · Pagado', '50,00'], ['Pasó a ene', '50,00'], ['ene · Total', '75,00']]);
  assert.equal(chart().match(/report-period-carry/g).length, 1);
  assert.equal(app.total(dec), 60.5);
  assert.equal(app.total(jan), 75);
  app.state.statements.push({ ...summary, month: jan, amount: 80 });
  assert.equal(values()[2][1], '80,00');
  app.filter.currency = 'USD';
  assert.deepEqual(values(), [['dic · Pagado', '0,00'], ['Pasó a ene', '20,00'], ['ene · Total', '23,00']]);
  app.filter.cardMode = 'split';
  assert.doesNotMatch(chart(), /report-card-title|report-period-carry/);
});

test('the breakdown distinguishes unpaid balances from carried ones, including filtered cards', () => {
  const app = reports({
    cards: [{ id: 'visa', name: 'Visa' }, { id: 'master', name: 'Master' }],
    statements: [summary, { ...summary, cardId: 'master', amount: 200, carriedForward: true }],
    transactions: [payment]
  });
  app.filter.cardMode = 'grouped';
  const chart = () => app.html().split('class="panel report-chart"')[1].split('</section>')[0];
  assert.match(chart(), /Resumen de diciembre<\/span>\s*<strong>[^<]*300,00/);
  assert.match(chart(), /Pendiente [^<]*60,00/);
  assert.match(chart(), /Pasó a ene[^]*?<strong>[^<]*200,00/);
  app.filter.group = 'Tarjetas';
  assert.equal(chart().match(/report-card-title/g).length, 2);
  app.filter.item = 'Visa';
  assert.match(chart(), /Resumen de diciembre<\/span>\s*<strong>[^<]*100,00/);
  assert.doesNotMatch(chart(), /Master|200,00/);
  assert.match(chart(), /Pasó a ene[^]*?<strong>[^<]*0,00/);
  app.filter.item = 'Master';
  assert.doesNotMatch(chart(), /Visa|Pendiente/);
  assert.match(chart(), /Resumen de diciembre<\/span>\s*<strong>[^<]*200,00/);
});

test('actual payments still count without a statement and a smaller confirmed statement takes precedence', () => {
  const app = reports({ transactions: [payment] });
  assert.equal(app.total(dec), 40);
  app.state.charges.push(charge);
  assert.equal(app.total(dec), 75);
  app.state.statements.push({ ...summary, amount: 60 });
  assert.equal(app.total(dec, 'ARS', 'split'), 60);
  assert.equal(app.rows(dec, 'ARS', 'split')[0].group, 'Tarjetas sin detalle');
});

test('loan installments use their own month, with no extra payment or projected installment', () => {
  const app = reports({
    loans: [{ id: 'p', name: 'Personal', current: 3, total: 12, installment: 120, due: '2026-12-15' }],
    transactions: [{ kind: 'loan_payment', loanId: 'p', loanMonth: dec, date: '2027-01-03', amount: 35 }]
  });
  assert.equal(app.total(dec), 120);
  assert.equal(app.total(jan), 0);
  assert.match(app.html(), /Cuota 3 de 12/);
  app.state.loanMonths[0].skipped = true;
  assert.equal(app.total(dec), 35);
  app.state.loanMonths.push({ loanId: 'p', month: jan, name: 'Personal', installment: 140 });
  assert.equal(app.total(jan), 140);
});

test('money paid to a service covers its bills once, including partial and credit payments', () => {
  const bill = { name: 'ARBA', payeeId: 'arba', due: '2026-12-10', amount: 100 };
  const app = reports({
    bills: [bill, { ...bill, amount: 25, due: '2026-12-18' }, { ...bill, due: '2027-01-06', paid: true }],
    transactions: [{ ...expense, description: 'arba', expenseCategoryId: 'tax', amount: 80 }],
    charges: [{ ...charge, servicePayment: true, payeeId: 'arba', serviceMonth: dec, month: jan, amount: 30 }]
  });
  assert.equal(app.total(dec), 95); // 80 paid from the account and 15 left on the bills.
  assert.equal(app.total(jan), 130); // 30 on the next card and a separate bill for January.
  assert.equal(app.rows(dec, 'ARS').find(r => r.detail.includes('Resto')).amount, 15);
});

test('custom names are escaped and missing categories or empty months remain visible', () => {
  const app = reports({ transactions: [{ ...expense, description: '<test>', expenseCategoryId: '' }] });
  assert.match(app.html(), /Sin rubro/);
  assert.match(app.html(), /&lt;test&gt;/);
  assert.doesNotMatch(app.html(), /<test>/);
  Object.assign(app.filter, { currency: 'USD', group: 'Sin rubro', item: '<test>' });
  assert.match(app.html(), /Sin gastos cargados/);
  assert.equal(app.filter.item, '');
  assert.equal(app.filter.group, '');
});
