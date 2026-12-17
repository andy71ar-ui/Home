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

function application({ payment = true } = {}) {
  const data = fixture(), alerts = [];
  data.loans = [{ id: 'loan', name: 'Préstamo', accountId: 'bank', member: 'Yo', due: '2026-11-30',
    installment: 550, current: '4', total: '10', paid: payment }];
  data.transactions = payment ? [{ id: 'october-payment', kind: 'loan_payment', loanId: 'loan',
    date: '2026-10-30', amount: 460, accountId: 'bank' }] : [];
  const form = {};
  const nodes = new Map(['lock', 'month', 'add-main', 'nav', 'view', 'connection-status'].map(id => [`#${id}`, {}]));
  nodes.set('#edit-form', form);
  const context = vm.createContext({
    TextEncoder, TextDecoder, URLSearchParams, crypto: webcrypto, btoa, atob,
    location: { hostname: 'localhost', search: '?local=1' }, navigator: {},
    alert: message => alerts.push(message), confirm: () => true,
    FormData: class extends Map { constructor(form) { super(Object.entries(form.data)); } },
    document: { querySelector: selector => nodes.get(selector) || null, addEventListener() {} }
  });
  vm.runInContext(source + `
    let dialog={},paymentSeed;
    render=()=>{};toast=()=>{};close=()=>{};save=async()=>{};
    modal=(title,body)=>{dialog={title,body}};
    globalThis.app={
      load(data){state=normalizeState(data);selectedMonth='2026-11';wire()},
      get state(){return state},setMonth(month){$('#month').onchange({target:{value:month}})},
      get dialog(){return dialog},renderLoans,renderDues,dueItems,
      capturePayment(){openTransaction=seed=>{paymentSeed=seed}},
      get paymentSeed(){return paymentSeed},
      click(dataset){return $('#view').onclick({target:{closest:()=>({dataset})}})},
      record(data,id){return recordTransaction(data,byId(state.transactions,id)||{})},
      setSave(fn){save=fn},snapshot(){return cloudSnapshot(state)},
      async reloadCloud(api){
        cloud={dbApi:api};currentUser={uid:'test-user'};storageMode='cloud';save=saveCloudState;
        const loaded=await loadCloudState();state=loaded.data;cloudMirror=loaded.mirror;
        if(!sameCloudSnapshot(cloudMirror,cloudSnapshot(state)))await save();
      },
      async backup(){const s=crypto.getRandomValues(new Uint8Array(16)),k=await derive('test-only-password',s);
        return (await unlocked(await encrypted(state,k,s),'test-only-password')).data},
      async submit(data){const form=$('#edit-form');form.data=data;
        await form.onsubmit({preventDefault(){},target:form,submitter:{disabled:false}})}
    };
  `, context);
  context.app.load(data);
  return { app: context.app, alerts };
}

const october = { name: 'Préstamo', accountId: 'bank', member: 'Yo', installment: '470', due: '2026-10-28', current: '3', total: '10' };

test('November is migrated once and October gets its own editable amount, installment number and due date', async () => {
  const { app } = application();
  const novemberHtml = app.renderLoans();
  assert.match(novemberHtml, /4 \/ 10/);
  assert.match(novemberHtml, /550,00/);
  assert.doesNotMatch(novemberHtml, /Pago registrado/);
  app.setMonth('2026-10');
  assert.match(app.renderLoans(), /3 \/ 10/);
  assert.match(app.renderLoans(), /30\/10\/2026/);
  assert.match(app.renderLoans(), /460,00/);
  assert.match(app.renderLoans(), /Pago registrado/);
  assert.doesNotMatch(app.renderLoans(), /550,00|30\/11\/2026/);

  await app.click({ editLoan: 'loan' });
  assert.match(app.dialog.title, /octubre de 2026/);
  assert.match(app.dialog.body, /name="installment" value="460"/);
  await app.submit(october);
  assert.match(app.renderLoans(), /Editar cuota/);
  assert.match(app.renderDues(), /28\/10\/2026/);
  assert.match(app.renderDues(), /470,00/);
  assert.doesNotMatch(app.renderDues(), /30\/11\/2026/);
  app.setMonth('2026-11');
  assert.equal(app.renderLoans(), novemberHtml);

  const snapshot = app.snapshot();
  assert.equal(JSON.parse(snapshot.loanMonths['lm-loan-2026-10']).installment, 470);
  assert.equal(JSON.parse(snapshot.loanMonths['lm-loan-2026-11']).installment, 550);
  app.load(await app.backup());
  assert.equal(app.state.loanMonths.length, 2);
  app.setMonth('2026-10');
  assert.match(app.renderLoans(), /28\/10\/2026/);
  assert.match(app.renderLoans(), /470,00/);
});

test('unsaved months advance the number across years, clamp the date and leave unknown amounts blank', () => {
  const { app } = application({ payment: false });
  app.setMonth('2026-10');
  assert.match(app.renderLoans(), /Sin cargar/);
  assert.doesNotMatch(app.renderLoans(), /550,00/);
  app.setMonth('2027-02');
  assert.match(app.renderLoans(), /7 \/ 10/);
  assert.match(app.renderLoans(), /28\/02\/2027/);
  app.setMonth('2027-06');
  assert.match(app.renderLoans(), /No hay cuotas ni vencimientos/);
  assert.equal(app.state.loanMonths.length, 1);
});

test('paying October in November affects only October and keeps the actual date in Movimientos', async () => {
  const { app } = application({ payment: false });
  app.setMonth('2026-10');
  await app.click({ editLoan: 'loan' });
  await app.submit(october);
  app.capturePayment();
  await app.click({ payLoan: 'loan' });
  assert.equal(app.paymentSeed.loanMonth, '2026-10');
  assert.equal(app.paymentSeed.amount, 470);
  app.record({ ...app.paymentSeed, date: '2026-11-03' });
  const due = month => app.dueItems().find(d => d.kind === 'loan' && d.date.startsWith(month));
  assert.equal(app.state.transactions[0].date, '2026-11-03');
  assert.equal(due('2026-10').paid, true);
  assert.equal(due('2026-11').paid, false);
  assert.match(app.renderLoans(), /Pago registrado/);
  assert.match(app.renderLoans(), /470,00/);
  const id = app.state.transactions[0].id;
  const undo = app.record({ ...app.state.transactions[0], loanMonth: '2026-11' }, id);
  assert.equal(due('2026-10').paid, false);
  assert.equal(due('2026-11').paid, true);
  undo();
  assert.equal(due('2026-10').paid, true);
  await app.click({ deleteLoan: 'loan' });
  assert.equal(due('2026-10'), undefined);
  assert.equal(due('2026-11').amount, 550);
  assert.equal(app.state.transactions.length, 1);
  assert.doesNotMatch(app.renderLoans(), /Cuota sugerida/);
});

test('the monthly list includes a quota or a due date and hides loans with neither', async () => {
  const { app } = application({ payment: false });
  const loans = [
    { id: 'undated', name: 'Cuota sin fecha', installment: 225 },
    { id: 'dated', name: 'Fecha sin importe', due: '2026-11-05' },
    { id: 'empty', name: 'Adelanto sin datos', current: 1 },
    { id: 'old', name: 'Adelanto de octubre', due: '2026-10-04', current: 1, installment: 110 },
    { id: 'single', name: 'Adelanto en una cuota', due: '2026-10-02', current: 1, total: 1, installment: 95 }
  ];
  app.state.loans.push(...loans.map(({id,name,due='',current='',total=''})=>({id,name,total,accountId:'bank',
    schedule:{month:due.slice(0,7)||'2026-10',due,current}})));
  for (const {id,name,due='',installment=0} of loans.filter(l=>l.id!=='empty')) {
    const month=due.slice(0,7)||'2026-11';
    app.state.loanMonths.push({id:`lm-${id}-${month}`,loanId:id,month,name,due,installment,accountId:'bank'});
  }
  const html = app.renderLoans();
  assert.match(html, /Cuota sin fecha/);
  assert.match(html, /Fecha sin importe/);
  assert.doesNotMatch(html, /Adelanto sin datos|Adelanto de octubre|Adelanto en una cuota/);

  await app.click({ action: 'choose-loan' });
  assert.match(app.dialog.body, /Adelanto de octubre/);
  await app.submit({ loanId: 'old' });
  assert.match(app.dialog.title, /Cargar cuota de noviembre/);
  assert.match(app.dialog.body, /name="current" value="2"/);
});

test('creating a loan stores its first installment only in the selected month', async () => {
  const { app } = application({ payment: false });
  app.setMonth('2026-12');
  await app.click({ action: 'new-loan' });
  assert.match(app.dialog.title, /diciembre de 2026/);
  await app.submit({ ...october, name: 'Otro préstamo', current: '1', due: '2026-12-31' });
  const loan = app.state.loans.find(l => l.name === 'Otro préstamo');
  const month = app.state.loanMonths.find(l => l.loanId === loan.id);
  assert.equal(month.month, '2026-12');
  assert.equal(month.due, '2026-12-31');
  assert.equal(month.installment, 470);
  app.setMonth('2027-01');
  assert.match(app.renderLoans(), /2 \/ 10/);
  assert.match(app.renderLoans(), /31\/01\/2027/);
  assert.doesNotMatch(app.renderLoans(), /470,00/);
});

test('monthly loan changes write only their own cloud document and survive reloading', async () => {
  const { app } = application();
  const records = new Map(), writes = [];
  for (const [collection, items] of Object.entries(app.snapshot())) {
    if (collection === 'loanMonths') continue;
    for (const [id, item] of Object.entries(items)) records.set(`users/test-user/${collection}/${id}`, JSON.parse(item));
  }
  records.set('users/test-user/loans/loan', { id: 'loan', name: 'Préstamo', accountId: 'bank', due: '2026-11-30', installment: 550, current: '4', total: '10' });
  const api = {
    collection: (_, ...parts) => parts.join('/'),
    doc: (...parts) => parts.filter(p => typeof p === 'string').join('/'),
    serverTimestamp: () => 'test-time',
    getDoc: async () => ({ exists: () => true, data: () => ({ members: ['Yo'] }) }),
    getDocs: async ref => {
      const docs = [...records].filter(([key]) => key.startsWith(ref + '/'))
        .map(([key, item]) => ({ id: key.split('/').at(-1), data: () => structuredClone(item) }));
      return { docs, empty: docs.length === 0 };
    },
    writeBatch: () => {
      const ops = [];
      return { set: (ref, value) => ops.push([ref, value]), commit: async () => {
        for (const [ref, value] of ops) { writes.push(ref); records.set(ref, value); }
      } };
    }
  };
  await app.reloadCloud(api);
  const november = 'users/test-user/loanMonths/lm-loan-2026-11';
  assert.equal(records.get(november).installment, 550);
  writes.length = 0;
  app.setMonth('2026-10');
  await app.click({ editLoan: 'loan' });
  await app.submit(october);
  assert.deepEqual(writes.filter(ref => !ref.includes('/meta/')), ['users/test-user/loanMonths/lm-loan-2026-10']);
  await app.reloadCloud(api);
  assert.match(app.renderLoans(), /470,00/);
  assert.match(app.renderDues(), /28\/10\/2026/);
  app.setMonth('2026-11');
  assert.match(app.renderLoans(), /550,00/);
});

test('invalid dates and failed saves keep existing months intact, and retry saves to the month opened', async () => {
  const { app, alerts } = application();
  app.setMonth('2026-10');
  await app.click({ editLoan: 'loan' });
  const before = JSON.stringify(app.state);
  await app.submit({ ...october, due: '2026-11-02' });
  assert.match(alerts[0], /vencimiento de octubre/);
  app.setSave(async () => { throw Error('Sin conexión'); });
  await app.submit(october);
  assert.match(alerts[1], /Sin conexión/);
  assert.equal(JSON.stringify(app.state), before);
  app.setMonth('2026-11');
  app.setSave(async () => {});
  await app.submit(october);
  assert.equal(app.state.loanMonths.find(l => l.month === '2026-10').installment, 470);
  assert.equal(app.state.loanMonths.find(l => l.month === '2026-11').installment, 550);
});
