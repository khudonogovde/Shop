import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function loadPosLogic() {
  const html = fs.readFileSync('index.html', 'utf8');
  const match = html.match(/<script>([\s\S]*?)<\/script>\s*<\/body>/);
  assert.ok(match, 'Main inline script must exist in index.html');

  const scriptSrc = match[1]
    .replace(/\bboot\(\);\s*$/, '// boot skipped in unit test');

  const noop = () => {};
  const fakeEl = () => ({
    classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
    dataset: {},
    style: {},
    addEventListener: noop,
    setAttribute: noop,
    querySelectorAll: () => [],
    appendChild: noop,
    focus: noop,
    innerHTML: '',
    textContent: '',
    value: '',
    disabled: false,
    offsetWidth: 0
  });

  const sandbox: Record<string, any> = {
    console,
    Math,
    Date,
    Number,
    String,
    Array,
    Object,
    Set,
    JSON,
    URL,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    document: {
      getElementById: fakeEl,
      querySelectorAll: () => [],
      createElement: fakeEl,
      addEventListener: noop,
      body: { classList: { toggle: noop } }
    },
    localStorage: { getItem: () => null, setItem: noop },
    sessionStorage: { getItem: () => null, setItem: noop },
    navigator: {},
    window: {
      location: { href: 'http://localhost:3000/', search: '' },
      history: { replaceState: noop },
      addEventListener: noop
    }
  };
  sandbox.window.window = sandbox.window;
  vm.createContext(sandbox);
  vm.runInContext(scriptSrc, sandbox);
  assert.ok(sandbox.window.__POS_LOGIC__, '__POS_LOGIC__ must be exported');
  return sandbox.window.__POS_LOGIC__;
}

const logic = loadPosLogic();

test('catalog contains exactly 25 unique products with sequential barcodes 4600001-4600025', () => {
  assert.equal(logic.PRODUCTS.length, 25);
  const barcodes = new Set(logic.PRODUCTS.map((p: { barcode: string }) => p.barcode));
  assert.equal(barcodes.size, 25);
  for (let i = 1; i <= 25; i++) {
    const expected = '46000' + String(i).padStart(2, '0');
    assert.ok(barcodes.has(expected), `Missing barcode ${expected}`);
  }
  const byCategory = new Map();
  for (const p of logic.PRODUCTS) {
    byCategory.set(p.category, (byCategory.get(p.category) || 0) + 1);
  }
  assert.equal(byCategory.get('Выпечка и хлеб'), 4);
  assert.equal(byCategory.get('Молочные продукты'), 5);
  assert.equal(byCategory.get('Напитки'), 5);
  assert.equal(byCategory.get('Овощи и фрукты'), 5);
  assert.equal(byCategory.get('Бакалея и сладости'), 6);
});

test('normalizePairCode and pairCodeToPeerId handle full code and digits only', () => {
  assert.equal(logic.normalizePairCode('482910'), 'KASSA-482910');
  assert.equal(logic.normalizePairCode('kassa-482910'), 'KASSA-482910');
  assert.equal(logic.normalizePairCode('KASSA 48 29 10'), 'KASSA-482910');
  assert.equal(logic.normalizePairCode('123'), '');
  assert.equal(logic.pairCodeToPeerId('KASSA-482910'), 'kassa-pos-482910');
});

test('calculateCartTotals computes positions, units, subtotal, discount, and total accurately', () => {
  const items = [
    { price: 54, qty: 2 }, // 108
    { price: 349, qty: 1 } // 349
  ];
  const r0 = logic.calculateCartTotals(items, 0);
  assert.equal(r0.positions, 2);
  assert.equal(r0.units, 3);
  assert.equal(r0.subtotal, 457);
  assert.equal(r0.discountAmount, 0);
  assert.equal(r0.total, 457);

  const r10 = logic.calculateCartTotals(items, 10);
  assert.equal(r10.discountAmount, 46); // round(45.7)
  assert.equal(r10.total, 411);

  const rOver = logic.calculateCartTotals(items, 150);
  assert.equal(rOver.discountPercent, 100);
  assert.equal(rOver.total, 0);
});

test('calculateChange handles empty, exact, overpaid, and underpaid values', () => {
  const plain = (v: unknown) => JSON.parse(JSON.stringify(v));
  assert.equal(logic.calculateChange(500, '').entered, false);
  assert.deepEqual(plain(logic.calculateChange(500, '500')), { entered: true, enough: true, change: 0, shortfall: 0 });
  assert.deepEqual(plain(logic.calculateChange(500, '1000')), { entered: true, enough: true, change: 500, shortfall: 0 });
  assert.deepEqual(plain(logic.calculateChange(500, '350')), { entered: true, enough: false, change: 0, shortfall: 150 });
});

test('filterProducts searches by name, barcode, and category', () => {
  const byBarcode = logic.filterProducts(logic.PRODUCTS, '4600014', 'Все');
  assert.equal(byBarcode.length, 1);
  assert.equal(byBarcode[0].name, 'Кофе растворимый (95 г)');

  const byName = logic.filterProducts(logic.PRODUCTS, 'сыр', 'Молочные продукты');
  assert.equal(byName.length, 1);
  assert.equal(byName[0].barcode, '4600008');

  const mismatch = logic.filterProducts(logic.PRODUCTS, 'сыр', 'Напитки');
  assert.equal(mismatch.length, 0);
});

test('buildShiftSummary and formatRub produce expected totals and Russian formatting', () => {
  const summary = JSON.parse(JSON.stringify(logic.buildShiftSummary([
    { method: 'card', total: 1200 },
    { method: 'cash', total: 350 },
    { method: 'card', total: 499 }
  ])));
  assert.deepEqual(summary, { count: 3, revenue: 2049, cardTotal: 1699, cashTotal: 350 });
  assert.equal(logic.formatRub(12500), '12 500 ₽');
  assert.equal(logic.formatReceiptNumber(7), '0007');
});
