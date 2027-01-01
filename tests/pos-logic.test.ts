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
      querySelector: () => null,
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

test('normalizeCardCode accepts strictly 4 digits and strips spaces/symbols', () => {
  assert.equal(logic.normalizeCardCode('4829'), '4829');
  assert.equal(logic.normalizeCardCode(' 48 29 '), '4829');
  assert.equal(logic.normalizeCardCode('12-34'), '1234');
  assert.equal(logic.normalizeCardCode('482'), '');
  assert.equal(logic.normalizeCardCode(''), '');
  assert.equal(logic.normalizeCardCode('abcd'), '');
  assert.equal(logic.normalizeCardCode('48291'), '4829');
});

test('getLoyaltyTier computes tier thresholds and progress accurately', () => {
  const newbie = logic.getLoyaltyTier(0);
  assert.equal(newbie.name, 'Новичок');
  assert.equal(newbie.percent, 3);
  assert.equal(newbie.remaining, 1500);
  assert.equal(newbie.progressPct, 0);

  const midNewbie = logic.getLoyaltyTier(750);
  assert.equal(midNewbie.progressPct, 50);

  const regular = logic.getLoyaltyTier(1500);
  assert.equal(regular.name, 'Свой человек');
  assert.equal(regular.percent, 5);
  assert.equal(regular.nextName, 'VIP');
  assert.equal(regular.remaining, 3500);

  const vip = logic.getLoyaltyTier(6200);
  assert.equal(vip.name, 'VIP');
  assert.equal(vip.percent, 10);
  assert.equal(vip.remaining, 0);
  assert.equal(vip.progressPct, 100);
});

test('getMaxRedeemPoints caps redemption at min(balance, floor(orderTotal * 50%))', () => {
  assert.equal(logic.getMaxRedeemPoints(120, 588, 50), 120);
  assert.equal(logic.getMaxRedeemPoints(500, 588, 50), 294);
  assert.equal(logic.getMaxRedeemPoints(500, 101, 50), 50);
  assert.equal(logic.getMaxRedeemPoints(0, 500, 50), 0);
  assert.equal(logic.getMaxRedeemPoints(120, 0, 50), 0);
});

test('calculateLoyaltyReward computes proportional shares, favorite categories, and active coupons', () => {
  const plain = (v: unknown) => JSON.parse(JSON.stringify(v));
  const items = [
    { id: 3, name: 'Круассан с шоколадом', price: 89, qty: 1, category: 'Выпечка и хлеб' },
    { id: 14, name: 'Кофе растворимый (95 г)', price: 349, qty: 1, category: 'Напитки' },
    { id: 5, name: 'Молоко 3,2% (1 л)', price: 96, qty: 1, category: 'Молочные продукты' },
    { id: 1, name: 'Батон нарезной', price: 54, qty: 1, category: 'Выпечка и хлеб' }
  ];
  // gross total = 89 + 349 + 96 + 54 = 588; redeem 100 => finalTotal = 488
  const reward = plain(logic.calculateLoyaltyReward({
    items,
    orderTotal: 588,
    redeemPoints: 100,
    totalSpent: 0,
    favoriteCategories: ['Выпечка и хлеб', 'Напитки'],
    coupons: [
      { id: 'croissant20', active: true, used: false },
      { id: 'drinks15', active: true, used: true },
      { id: 'bonus30', active: true, used: false }
    ]
  }));

  assert.equal(reward.baseRate, 3);
  assert.equal(reward.finalTotal, 488);
  assert.deepEqual(reward.appliedCouponIds, ['croissant20', 'bonus30']);
  assert.ok(reward.baseCashback > 0);
  assert.ok(reward.couponBonus >= 30);
  assert.equal(reward.totalEarned, reward.baseCashback + reward.couponBonus);

  // Proportional paid shares check with zero redeem & no favs & below 500 for bonus30
  const small = plain(logic.calculateLoyaltyReward({
    items: [{ id: 10, name: 'Вода без газа (1,5 л)', price: 100, qty: 2 }],
    orderTotal: 200,
    redeemPoints: 0,
    totalSpent: 1500, // Свой человек 5%
    favoriteCategories: [],
    coupons: [
      { id: 'drinks15', active: true, used: false },
      { id: 'bonus30', active: true, used: false }
    ]
  }));
  assert.equal(small.baseRate, 5);
  assert.equal(small.baseCashback, 10);
  assert.equal(small.couponBonus, 30); // 15% of 200 drinks, bonus30 skipped since < 500
  assert.deepEqual(small.appliedCouponIds, ['drinks15']);
  assert.equal(small.totalEarned, 40);

  // Full redemption edge case
  const zeroPaid = plain(logic.calculateLoyaltyReward({
    items: [{ id: 3, name: 'Круассан с шоколадом', price: 89, qty: 1 }],
    orderTotal: 89,
    redeemPoints: 89,
    totalSpent: 0,
    favoriteCategories: ['Выпечка и хлеб'],
    coupons: [{ id: 'croissant20', active: true, used: false }]
  }));
  assert.equal(zeroPaid.finalTotal, 0);
  assert.equal(zeroPaid.baseCashback, 0);
  assert.equal(zeroPaid.couponBonus, 0);
  assert.deepEqual(zeroPaid.appliedCouponIds, []);
});

test('SHIFT_MODULES contains exactly 6 working modules and ANOMALY_CATALOG never targets customer', () => {
  assert.equal(logic.SHIFT_MODULES.length, 6);
  const ids = logic.SHIFT_MODULES.map((m: { id: string }) => m.id);
  assert.deepEqual(JSON.parse(JSON.stringify(ids)), [
    'catalog',
    'cart',
    'history',
    'terminal_pay',
    'terminal_loyalty',
    'connection'
  ]);
  assert.equal(logic.ANOMALY_CATALOG.length, 7);
  for (const a of logic.ANOMALY_CATALOG) {
    assert.ok(!a.roles.includes('customer'), `Anomaly ${a.type} must never target customer`);
  }
});

test('getShiftDifficulty scales chance, damage, level, and fuse steps by shift number', () => {
  const s1 = logic.getShiftDifficulty(1);
  assert.equal(s1.chance, 0.25);
  assert.equal(s1.damage, 25);
  assert.equal(s1.maxLevel, 1);
  assert.equal(s1.fuseSteps, 3);

  const s2 = logic.getShiftDifficulty(2);
  assert.equal(s2.chance, 0.50);
  assert.equal(s2.damage, 35);
  assert.equal(s2.maxLevel, 2);

  const s3 = logic.getShiftDifficulty(3);
  assert.equal(s3.chance, 0.75);
  assert.equal(s3.damage, 50);
  assert.equal(s3.maxLevel, 3);

  const s4 = logic.getShiftDifficulty(4);
  assert.equal(s4.chance, 0.95);
  assert.equal(s4.damage, 60);
  assert.equal(s4.maxLevel, 4);
  assert.equal(s4.maxPerReceipt, 2);
  assert.equal(s4.fuseSteps, 5);
});

test('getModuleStatusInfo, applyModuleDamage, and countBrokenModules behave accurately', () => {
  assert.equal(logic.getModuleStatusInfo(100).label, 'Исправен');
  assert.equal(logic.getModuleStatusInfo(65).label, 'Сбоит');
  assert.equal(logic.getModuleStatusInfo(0).label, 'Сломан');

  let mods = logic.createDefaultModulesStatus();
  assert.equal(logic.countBrokenModules(mods), 0);
  mods = logic.applyModuleDamage(mods, 'catalog', 60);
  assert.equal(mods.catalog.integrity, 40);
  assert.equal(logic.countBrokenModules(mods), 0);
  mods = logic.applyModuleDamage(mods, 'catalog', 60);
  assert.equal(mods.catalog.integrity, 0);
  assert.equal(logic.countBrokenModules(mods), 1);
});

test('pickAnomalyForShift respects maxLevel and never selects customer role', () => {
  for (let shift = 1; shift <= 5; shift++) {
    const maxLevel = logic.getShiftDifficulty(shift).maxLevel;
    for (let r = 0; r < 10; r++) {
      const a = logic.pickAnomalyForShift(shift, () => (r * 0.097) % 1);
      const spec = logic.ANOMALY_CATALOG.find((x: { type: string }) => x.type === a.type);
      assert.ok(spec && spec.level <= maxLevel);
      assert.ok(a.targetRole === 'cashier' || a.targetRole === 'terminal');
    }
  }
});

test('calculateCartTotals ignores phantom glitch items so real totals stay uncorrupted', () => {
  const r = logic.calculateCartTotals([
    { id: 1, price: 54, qty: 2 },
    { id: -1001, price: 13, qty: 1, isPhantom: true }
  ], 0);
  assert.equal(r.positions, 1);
  assert.equal(r.units, 2);
  assert.equal(r.subtotal, 108);
  assert.equal(r.total, 108);
});

test('calculateShiftGrade assigns S, A, B, and C grades based on fix ratio and broken modules', () => {
  assert.equal(logic.calculateShiftGrade(0, 0, 0), 'S');
  assert.equal(logic.calculateShiftGrade(3, 3, 0), 'S');
  assert.equal(logic.calculateShiftGrade(3, 2, 0), 'A');
  assert.equal(logic.calculateShiftGrade(4, 2, 1), 'B');
  assert.equal(logic.calculateShiftGrade(4, 0, 2), 'C');
});

test('formatShiftDuration formats elapsed milliseconds as MM:SS and clamps negatives', () => {
  assert.equal(logic.formatShiftDuration(10000, 10000), '00:00');
  assert.equal(logic.formatShiftDuration(10000, 144000), '02:14');
  assert.equal(logic.formatShiftDuration(50000, 10000), '00:00');
});

test('accumulateReceiptStats tracks revenue, gross, discounts, points, non-phantom items, and topProduct', () => {
  const plain = (v: unknown) => JSON.parse(JSON.stringify(v));
  let s = logic.createDefaultShiftStats(1000);
  s = logic.accumulateReceiptStats(s, {
    total: 310,
    gross: 400,
    discountAmount: 40,
    redeemPoints: 50,
    items: [
      { name: 'Батон нарезной', qty: 2 },
      { name: 'Молоко 3,2% (1 л)', qty: 1 },
      { name: 'Шум сканера', qty: 99, isPhantom: true }
    ]
  });
  s = logic.accumulateReceiptStats(s, {
    total: 108,
    gross: 108,
    discountAmount: 0,
    redeemPoints: 0,
    items: [{ name: 'Батон нарезной', qty: 2 }]
  });
  assert.equal(s.revenue, 418);
  assert.equal(s.grossRevenue, 508);
  assert.equal(s.discountsTotal, 40);
  assert.equal(s.pointsRedeemedTotal, 50);
  assert.equal(s.itemsSold, 5);
  assert.deepEqual(plain(logic.getTopProduct(s.productCounts)), { name: 'Батон нарезной', qty: 4 });
});

test('archiveShiftSummary prepends unique shift records and caps history at 20 entries', () => {
  const mods = logic.applyModuleDamage(logic.createDefaultModulesStatus(), 'catalog', 50);
  const shift1 = {
    shiftNumber: 1,
    receiptsInShift: 6,
    shiftRevenue: 1200,
    anomaliesFixed: 1,
    modulesStatus: mods,
    currentShiftStats: {
      revenue: 1200,
      grossRevenue: 1350,
      discountsTotal: 100,
      pointsRedeemedTotal: 50,
      itemsSold: 9,
      productCounts: { 'Батон нарезной': 4 },
      anomaliesTriggered: 1,
      anomaliesFixed: 1,
      modulesRepaired: 0,
      startedAt: 1000,
      endedAt: 66000
    }
  };
  let hist = logic.archiveShiftSummary([], shift1);
  assert.equal(hist.length, 1);
  assert.equal(hist[0].shiftNumber, 1);
  assert.equal(hist[0].revenue, 1200);
  assert.equal(hist[0].avgReceipt, 200);
  assert.equal(hist[0].duration, '01:05');

  // Re-archiving the exact same shift doesn't duplicate
  hist = logic.archiveShiftSummary(hist, shift1);
  assert.equal(hist.length, 1);

  for (let i = 2; i <= 25; i++) {
    hist = logic.archiveShiftSummary(hist, { ...shift1, shiftNumber: i, currentShiftStats: { ...shift1.currentShiftStats, endedAt: i * 10000 } });
  }
  assert.equal(hist.length, 20);
  assert.equal(hist[0].shiftNumber, 25);
});

test('buildNextShiftState preserves all 6 module integrities while resetting shift counters and stats', () => {
  let mods = logic.createDefaultModulesStatus();
  mods = logic.applyModuleDamage(mods, 'catalog', 100);
  mods = logic.applyModuleDamage(mods, 'cart', 35);
  mods = logic.applyModuleDamage(mods, 'connection', 55);

  const prev = {
    shiftNumber: 1,
    receiptsInShift: 6,
    shiftRevenue: 900,
    anomaliesFixed: 2,
    shiftMinAnomalyTriggered: true,
    activeAnomaly: { id: 'abc', type: 'header_glitch' },
    modulesStatus: mods,
    currentShiftStats: {
      revenue: 900,
      grossRevenue: 1000,
      discountsTotal: 100,
      pointsRedeemedTotal: 0,
      itemsSold: 6,
      productCounts: { 'Хлеб': 6 },
      anomaliesTriggered: 3,
      anomaliesFixed: 2,
      modulesRepaired: 1,
      startedAt: 0,
      endedAt: 50000
    }
  };
  const next = logic.buildNextShiftState(prev, 99999);
  assert.equal(next.shiftNumber, 2);
  assert.equal(next.receiptsInShift, 0);
  assert.equal(next.shiftRevenue, 0);
  assert.equal(next.anomaliesFixed, 0);
  assert.equal(next.shiftMinAnomalyTriggered, false);
  assert.equal(next.activeAnomaly, null);
  assert.equal(next.currentShiftStats.revenue, 0);
  assert.equal(next.currentShiftStats.itemsSold, 0);
  assert.equal(next.currentShiftStats.startedAt, 99999);

  // Modules MUST carry over unchanged!
  assert.equal(next.modulesStatus.catalog.integrity, 0);
  assert.equal(next.modulesStatus.cart.integrity, 65);
  assert.equal(next.modulesStatus.connection.integrity, 45);
  assert.equal(next.modulesStatus.history.integrity, 100);
  assert.equal(next.modulesStatus.terminal_pay.integrity, 100);
  assert.equal(next.modulesStatus.terminal_loyalty.integrity, 100);
});

test('MODULE_REPAIR_GAMES defines 18 thematic mini-games (3 per module) and explicit ownerRole mapping', () => {
  assert.equal(logic.countTotalRepairGames(), 18);
  const expectedOwners: Record<string, string> = {
    catalog: 'cashier',
    cart: 'cashier',
    history: 'cashier',
    terminal_pay: 'terminal',
    terminal_loyalty: 'terminal',
    connection: 'terminal'
  };
  for (const mod of logic.SHIFT_MODULES) {
    assert.equal(mod.ownerRole, expectedOwners[mod.id], `Unexpected ownerRole for ${mod.id}`);
    assert.ok(mod.serviceName && mod.serviceName.endsWith('.service'));
    assert.equal(logic.MODULE_REPAIR_GAMES[mod.id].length, 3);
  }
});

test('canAcceptModuleRepair strictly enforces ownerRole and buildRemoteRepairPayload targets owner', () => {
  const plain = (v: unknown) => JSON.parse(JSON.stringify(v));
  assert.equal(logic.canAcceptModuleRepair('catalog', 'cashier'), true);
  assert.equal(logic.canAcceptModuleRepair('catalog', 'terminal'), false);
  assert.equal(logic.canAcceptModuleRepair('terminal_loyalty', 'terminal'), true);
  assert.equal(logic.canAcceptModuleRepair('terminal_loyalty', 'cashier'), false);
  assert.equal(logic.canAcceptModuleRepair('connection', 'terminal'), true);
  assert.equal(logic.canAcceptModuleRepair('connection', 'cashier'), false);
  assert.equal(logic.canAcceptModuleRepair('unknown_mod', 'cashier'), false);

  assert.deepEqual(plain(logic.buildRemoteRepairPayload('terminal_loyalty', 'cashier')), {
    moduleId: 'terminal_loyalty',
    targetRole: 'terminal',
    requestedByRole: 'cashier'
  });
  assert.deepEqual(plain(logic.buildRemoteRepairPayload('catalog', 'terminal')), {
    moduleId: 'catalog',
    targetRole: 'cashier',
    requestedByRole: 'terminal'
  });
});

test('getRepairDiagCommands and getRepairRestoreCommands generate module-specific Linux commands', () => {
  const loyDiag = logic.getRepairDiagCommands('terminal_loyalty');
  assert.equal(loyDiag.length, 5);
  assert.equal(loyDiag[0].text, 'sudo systemctl stop kassa-loyalty-pad.service');
  assert.equal(loyDiag[1].text, 'dmesg | grep -i "keypad-bus fault"');
  assert.equal(loyDiag[2].text, 'fsck.ext4 -f /dev/loyalty_matrix0');
  assert.equal(loyDiag[3].text, 'modprobe -r card_input && modprobe card_input');
  assert.equal(loyDiag[4].kind, 'warn');

  const catDiag = logic.getRepairDiagCommands('catalog');
  assert.ok(catDiag[0].text.includes('catalog-grid.service'));

  const restore = logic.getRepairRestoreCommands('connection');
  assert.equal(restore.length, 4);
  assert.equal(restore[0].text, 'apply-patch --module=connection --verify-crc');
  assert.equal(restore[1].text, 'mount -o remount,rw /srv/kassa/connection');
  assert.equal(restore[2].text, 'sudo systemctl restart kassa-connection.service');
  assert.equal(restore[3].text, 'healthcheck --module=connection ... OK (100%)');
  assert.equal(restore[3].pct, 100);
});

