'use strict';

(() => {
  const STORAGE_KEY = 'rozliczenia_pwa_v1';
  const SYNC_STORAGE_KEY = 'rozliczenia_pwa_sync_v1';
  const GIST_FILENAME = 'rozliczenia.json';
  const SCHEMA_VERSION = 1;
  const APP_VERSION = '1.3.0';
  const INSTALL_DISMISSED_KEY = 'rozliczenia_install_dismissed';

  const SPLIT_LABELS = {
    proportional: 'wg wypłat',
    equal: '50 / 50',
    p1_only: '100% Osoba 1',
    p2_only: '100% Osoba 2',
    custom: 'własny %'
  };

  // =========================================================================
  // 1. POMOCNICY FORMATOWANIA I PARSOWANIA
  // =========================================================================

  function parseDecimal(val) {
    if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
    const normalized = String(val ?? '')
      .trim()
      .replace(/\s+/g, '')
      .replace(',', '.');
    if (!normalized) return 0;
    const num = Number(normalized);
    return Number.isFinite(num) && num >= 0 ? num : 0;
  }

  function formatPLN(num) {
    const safe = Number.isFinite(num) ? num : 0;
    return safe.toLocaleString('pl-PL', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }) + ' zł';
  }

  function formatPct(ratio) {
    return (ratio * 100).toFixed(1).replace('.', ',') + '%';
  }

  function getCurrentYearMonth() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    return `${y}-${m}`;
  }

  function formatMonthName(ym) {
    const [y, m] = String(ym).split('-').map(Number);
    if (!y || !m) return ym;
    const d = new Date(y, m - 1, 1);
    return d.toLocaleDateString('pl-PL', { month: 'long', year: 'numeric' });
  }

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  // =========================================================================
  // 2. LOGIKA OBLICZEŃ
  // =========================================================================

  function getIncomeRatios(p1Income, p2Income) {
    const i1 = Math.max(0, Number(p1Income) || 0);
    const i2 = Math.max(0, Number(p2Income) || 0);
    const total = i1 + i2;
    if (total <= 0) return { p1Ratio: 0.5, p2Ratio: 0.5, totalIncome: 0 };
    const p1Ratio = i1 / total;
    return { p1Ratio, p2Ratio: 1 - p1Ratio, totalIncome: total };
  }

  function getItemBreakdown(item, p1Ratio) {
    let paidP1 = 0;
    let paidP2 = 0;
    if (item.paidBy === 'p1') {
      paidP1 = parseDecimal(item.amount);
    } else if (item.paidBy === 'p2') {
      paidP2 = parseDecimal(item.amount);
    } else {
      paidP1 = parseDecimal(item.paidP1);
      paidP2 = parseDecimal(item.paidP2);
    }

    const total = paidP1 + paidP2;
    let p1ShareRatio = p1Ratio;
    switch (item.splitMode) {
      case 'equal':
        p1ShareRatio = 0.5;
        break;
      case 'p1_only':
        p1ShareRatio = 1;
        break;
      case 'p2_only':
        p1ShareRatio = 0;
        break;
      case 'custom': {
        const pct = Math.min(100, Math.max(0, Number(item.customP1Pct ?? 50)));
        p1ShareRatio = pct / 100;
        break;
      }
      case 'proportional':
      default:
        p1ShareRatio = p1Ratio;
        break;
    }

    const p1ShouldPay = total * p1ShareRatio;
    const p2ShouldPay = total - p1ShouldPay;
    // Dodatni bilans dla Osoby 1 oznacza, że Osoba 2 powinna zwrócić jej różnicę
    const p1Net = paidP1 - p1ShouldPay;

    return {
      total,
      paidP1,
      paidP2,
      p1ShareRatio,
      p1ShouldPay,
      p2ShouldPay,
      p1Net
    };
  }

  function calculateMonthSummary(month) {
    const { p1Ratio, p2Ratio, totalIncome } = getIncomeRatios(month.p1Income, month.p2Income);
    let billsTotal = 0;
    let purchasesTotal = 0;
    let p1TotalShare = 0;
    let p2TotalShare = 0;
    let p1NetTotal = 0;

    for (const bill of month.bills) {
      const b = getItemBreakdown(bill, p1Ratio);
      billsTotal += b.total;
      p1TotalShare += b.p1ShouldPay;
      p2TotalShare += b.p2ShouldPay;
      p1NetTotal += b.p1Net;
    }

    for (const purchase of month.purchases) {
      const p = getItemBreakdown(purchase, p1Ratio);
      purchasesTotal += p.total;
      p1TotalShare += p.p1ShouldPay;
      p2TotalShare += p.p2ShouldPay;
      p1NetTotal += p.p1Net;
    }

    return {
      p1Ratio,
      p2Ratio,
      totalIncome,
      billsTotal,
      purchasesTotal,
      grandTotal: billsTotal + purchasesTotal,
      p1TotalShare,
      p2TotalShare,
      p1NetTotal
    };
  }

  // =========================================================================
  // 3. STAN I PAMIĘĆ (LOCALSTORAGE + MIGRACJE)
  // =========================================================================

  function createSeedState() {
    const ym = getCurrentYearMonth();
    const defaultBills = [
      { name: 'Prąd', amount: 494.08 },
      { name: 'Czynsz', amount: 0 },
      { name: 'Woda', amount: 0 },
      { name: 'Gaz', amount: 0 },
      { name: 'Orange', amount: 247.97 },
      { name: 'Kredyt', amount: 1345.99 },
      { name: 'Thermomix', amount: 215.64 },
      { name: 'Olo TV', amount: 57 },
      { name: 'Ikea', amount: 375.70 },
      { name: 'Rower', amount: 790 },
      { name: 'Netflix', amount: 57 },
      { name: 'Disney+', amount: 35 },
      { name: 'SkyShowtime', amount: 25 },
      { name: 'HBO Max', amount: 20 },
      { name: 'Amazon', amount: 20 },
      { name: 'Apple', amount: 33 }
    ].map((b) => ({
      id: uid(),
      name: b.name,
      amount: b.amount,
      paidBy: 'p2',
      paidP1: 0,
      paidP2: 0,
      splitMode: 'proportional',
      customP1Pct: 50,
      isPaid: false,
      note: ''
    }));

    const defaultPurchases = [
      {
        id: uid(),
        name: 'jysk stol krze',
        amount: 310.21,
        paidBy: 'p1',
        paidP1: 0,
        paidP2: 0,
        splitMode: 'proportional',
        customP1Pct: 50,
        isPaid: false,
        note: 'od grudnia'
      },
      {
        id: uid(),
        name: 'asd',
        amount: 523,
        paidBy: 'p2',
        paidP1: 0,
        paidP2: 0,
        splitMode: 'proportional',
        customP1Pct: 50,
        isPaid: false,
        note: ''
      }
    ];

    return {
      version: SCHEMA_VERSION,
      updatedAt: new Date().toISOString(),
      settings: {
        p1Name: 'Magda',
        p2Name: 'Gerard',
        defaultP1Income: 4500,
        defaultP2Income: 9300,
        theme: 'amoled'
      },
      activeMonth: ym,
      months: {
        [ym]: {
          id: ym,
          p1Income: 4500,
          p2Income: 9300,
          billsPayer: 'p2',
          settled: false,
          bills: defaultBills,
          purchases: defaultPurchases
        }
      }
    };
  }

  function sanitizeItem(raw) {
    const allowedPaid = ['p1', 'p2', 'both'];
    const allowedSplit = ['proportional', 'equal', 'p1_only', 'p2_only', 'custom'];
    return {
      id: typeof raw?.id === 'string' && raw.id ? raw.id : uid(),
      name: String(raw?.name ?? 'Pozycja').slice(0, 60),
      amount: parseDecimal(raw?.amount),
      paidBy: allowedPaid.includes(raw?.paidBy) ? raw.paidBy : 'p2',
      paidP1: parseDecimal(raw?.paidP1),
      paidP2: parseDecimal(raw?.paidP2),
      splitMode: allowedSplit.includes(raw?.splitMode) ? raw.splitMode : 'proportional',
      customP1Pct: Math.min(100, Math.max(0, Number(raw?.customP1Pct ?? 50) || 0)),
      isPaid: Boolean(raw?.isPaid),
      note: String(raw?.note ?? '').slice(0, 80)
    };
  }

  function normalizeState(raw) {
    if (!raw || typeof raw !== 'object' || !raw.months || typeof raw.months !== 'object') {
      return createSeedState();
    }

    const allowedThemes = ['auto', 'light', 'dark', 'amoled'];
    const settings = {
      p1Name: String(raw.settings?.p1Name || 'Magda').slice(0, 24),
      p2Name: String(raw.settings?.p2Name || 'Gerard').slice(0, 24),
      defaultP1Income: parseDecimal(raw.settings?.defaultP1Income ?? 4500),
      defaultP2Income: parseDecimal(raw.settings?.defaultP2Income ?? 9300),
      theme: allowedThemes.includes(raw.settings?.theme) ? raw.settings.theme : 'amoled'
    };

    const months = {};
    for (const [key, m] of Object.entries(raw.months)) {
      if (!/^\d{4}-\d{2}$/.test(key) || !m || typeof m !== 'object') continue;
      months[key] = {
        id: key,
        p1Income: parseDecimal(m.p1Income ?? settings.defaultP1Income),
        p2Income: parseDecimal(m.p2Income ?? settings.defaultP2Income),
        billsPayer: ['p1', 'p2'].includes(m.billsPayer) ? m.billsPayer : 'p2',
        settled: Boolean(m.settled),
        bills: Array.isArray(m.bills) ? m.bills.map(sanitizeItem) : [],
        purchases: Array.isArray(m.purchases) ? m.purchases.map(sanitizeItem) : []
      };
    }

    const keys = Object.keys(months).sort().reverse();
    if (keys.length === 0) return createSeedState();

    const activeMonth = months[raw.activeMonth] ? raw.activeMonth : keys[0];
    return {
      version: SCHEMA_VERSION,
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
      settings,
      activeMonth,
      months
    };
  }

  function loadState() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (!saved) {
        const seed = createSeedState();
        localStorage.setItem(STORAGE_KEY, JSON.stringify(seed));
        return seed;
      }
      return normalizeState(JSON.parse(saved));
    } catch {
      return createSeedState();
    }
  }

  function loadSyncConfig() {
    try {
      const raw = JSON.parse(localStorage.getItem(SYNC_STORAGE_KEY) || '{}');
      return {
        gistId: String(raw.gistId || '').trim(),
        gistToken: String(raw.gistToken || '').trim(),
        autoSync: raw.autoSync !== false,
        lastSyncAt: raw.lastSyncAt || null
      };
    } catch {
      return { gistId: '', gistToken: '', autoSync: true, lastSyncAt: null };
    }
  }

  function saveSyncConfig() {
    try {
      localStorage.setItem(SYNC_STORAGE_KEY, JSON.stringify(syncConfig));
    } catch {}
  }

  let syncConfig = loadSyncConfig();
  let syncPushTimer = null;
  let isSyncing = false;

  function saveState(options = {}) {
    if (!options.preserveTimestamp) {
      state.updatedAt = new Date().toISOString();
    }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      showToast('Błąd zapisu pamięci przeglądarki');
    }
    if (!options.skipAutoPush && syncConfig.autoSync && syncConfig.gistId && syncConfig.gistToken) {
      clearTimeout(syncPushTimer);
      syncPushTimer = setTimeout(() => {
        if (navigator.onLine) {
          syncWithGist({ mode: 'push', silent: true });
        }
      }, 900);
    }
  }

  let state = loadState();
  let editingContext = null; // { kind: 'bills'|'purchases', itemId: string|null }
  let currentPaidBy = 'p2';

  // =========================================================================
  // 4. REFERENCJE DOM I RENDEROWANIE
  // =========================================================================

  const els = {
    headerSubtitle: document.getElementById('headerSubtitle'),
    toggleSettledBtn: document.getElementById('toggleSettledBtn'),
    prevMonthBtn: document.getElementById('prevMonthBtn'),
    nextMonthBtn: document.getElementById('nextMonthBtn'),
    currentMonthLabel: document.getElementById('currentMonthLabel'),

    heroCard: document.getElementById('heroCard'),
    heroLabel: document.getElementById('heroLabel'),
    heroAmount: document.getElementById('heroAmount'),
    heroDesc: document.getElementById('heroDesc'),
    copyAmountBtn: document.getElementById('copyAmountBtn'),
    editIncomesBtn: document.getElementById('editIncomesBtn'),

    splitP1Label: document.getElementById('splitP1Label'),
    splitP2Label: document.getElementById('splitP2Label'),
    splitBarFill: document.getElementById('splitBarFill'),
    statBillsTotal: document.getElementById('statBillsTotal'),
    statPurchasesTotal: document.getElementById('statPurchasesTotal'),
    statP1ShareLabel: document.getElementById('statP1ShareLabel'),
    statP1Share: document.getElementById('statP1Share'),
    statP2ShareLabel: document.getElementById('statP2ShareLabel'),
    statP2Share: document.getElementById('statP2Share'),

    billsMeta: document.getElementById('billsMeta'),
    billsPayerToggle: document.getElementById('billsPayerToggle'),
    billsPayerP1Btn: document.getElementById('billsPayerP1Btn'),
    billsPayerP2Btn: document.getElementById('billsPayerP2Btn'),
    billsList: document.getElementById('billsList'),
    purchasesMeta: document.getElementById('purchasesMeta'),
    purchasesList: document.getElementById('purchasesList'),
    addBillBtn: document.getElementById('addBillBtn'),
    addPurchaseBtn: document.getElementById('addPurchaseBtn'),

    historyList: document.getElementById('historyList'),
    newMonthBtn: document.getElementById('newMonthBtn'),

    setP1Name: document.getElementById('setP1Name'),
    setP1Income: document.getElementById('setP1Income'),
    setP2Name: document.getElementById('setP2Name'),
    setP2Income: document.getElementById('setP2Income'),
    themeSegmented: document.getElementById('themeSegmented'),
    metaThemeColor: document.getElementById('metaThemeColor'),
    tabDock: document.getElementById('tabDock'),
    tabSliderPill: document.getElementById('tabSliderPill'),
    syncNowBtn: document.getElementById('syncNowBtn'),
    syncStatusText: document.getElementById('syncStatusText'),
    syncGistId: document.getElementById('syncGistId'),
    syncGistToken: document.getElementById('syncGistToken'),
    syncAutoCheckbox: document.getElementById('syncAutoCheckbox'),
    syncPullBtn: document.getElementById('syncPullBtn'),
    syncPushBtn: document.getElementById('syncPushBtn'),
    netIndicator: document.getElementById('netIndicator'),
    netIndicatorText: document.getElementById('netIndicatorText'),
    iosInstallBanner: document.getElementById('iosInstallBanner'),
    dismissInstallBannerBtn: document.getElementById('dismissInstallBannerBtn'),
    pwaInstallStatus: document.getElementById('pwaInstallStatus'),
    pwaOfflineStatus: document.getElementById('pwaOfflineStatus'),
    pwaVersionText: document.getElementById('pwaVersionText'),
    pwaUpdateHint: document.getElementById('pwaUpdateHint'),
    checkUpdateBtn: document.getElementById('checkUpdateBtn'),
    applyUpdateBtn: document.getElementById('applyUpdateBtn'),
    saveDefaultsBtn: document.getElementById('saveDefaultsBtn'),
    exportJsonBtn: document.getElementById('exportJsonBtn'),
    importJsonInput: document.getElementById('importJsonInput'),
    resetDemoBtn: document.getElementById('resetDemoBtn'),

    itemModal: document.getElementById('itemModal'),
    itemModalTitle: document.getElementById('itemModalTitle'),
    closeItemModalBtn: document.getElementById('closeItemModalBtn'),
    itemForm: document.getElementById('itemForm'),
    itemNameInput: document.getElementById('itemNameInput'),
    singleAmountGroup: document.getElementById('singleAmountGroup'),
    itemAmountInput: document.getElementById('itemAmountInput'),
    bothAmountsGroup: document.getElementById('bothAmountsGroup'),
    bothP1Label: document.getElementById('bothP1Label'),
    bothP2Label: document.getElementById('bothP2Label'),
    itemP1PaidInput: document.getElementById('itemP1PaidInput'),
    itemP2PaidInput: document.getElementById('itemP2PaidInput'),
    paidByP1Btn: document.getElementById('paidByP1Btn'),
    paidByP2Btn: document.getElementById('paidByP2Btn'),
    paidByBothBtn: document.getElementById('paidByBothBtn'),
    splitModeSelect: document.getElementById('splitModeSelect'),
    customSplitGroup: document.getElementById('customSplitGroup'),
    customSplitLabel: document.getElementById('customSplitLabel'),
    customSplitRange: document.getElementById('customSplitRange'),
    itemPaidCheckboxGroup: document.getElementById('itemPaidCheckboxGroup'),
    itemIsPaidCheckbox: document.getElementById('itemIsPaidCheckbox'),
    itemNoteInput: document.getElementById('itemNoteInput'),
    deleteItemBtn: document.getElementById('deleteItemBtn'),

    incomesModal: document.getElementById('incomesModal'),
    closeIncomesModalBtn: document.getElementById('closeIncomesModalBtn'),
    incomesForm: document.getElementById('incomesForm'),
    incP1Label: document.getElementById('incP1Label'),
    incP2Label: document.getElementById('incP2Label'),
    incP1Input: document.getElementById('incP1Input'),
    incP2Input: document.getElementById('incP2Input'),
    incomesPreviewHint: document.getElementById('incomesPreviewHint'),

    newMonthModal: document.getElementById('newMonthModal'),
    closeNewMonthModalBtn: document.getElementById('closeNewMonthModalBtn'),
    newMonthForm: document.getElementById('newMonthForm'),
    newMonthInput: document.getElementById('newMonthInput'),
    copyBillsCheckbox: document.getElementById('copyBillsCheckbox'),

    toast: document.getElementById('toast')
  };

  let toastTimer = null;
  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.remove('show'), 2400);
  }

  function getSortedMonthKeys() {
    return Object.keys(state.months).sort();
  }

  function getActiveMonth() {
    return state.months[state.activeMonth];
  }

  // Stan malowania checkboxów przez pociągnięcie palcem
  const paintState = {
    active: false,
    targetPaid: true,
    paintedIds: new Set()
  };

  function applyCheckboxVisual(chkEl, isPaid) {
    chkEl.classList.toggle('checked', isPaid);
    chkEl.textContent = isPaid ? '✓' : '';
    chkEl.setAttribute('aria-label', isPaid ? 'Oznacz jako nieopłacony' : 'Oznacz jako opłacony');
    const card = chkEl.closest('.item-card');
    if (card) card.classList.toggle('is-paid', isPaid);
  }

  document.addEventListener('pointermove', (e) => {
    if (!paintState.active) return;
    const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest('.item-check[data-bill-id]');
    if (!hit) return;
    const billId = hit.dataset.billId;
    if (paintState.paintedIds.has(billId)) return;
    const bill = getActiveMonth().bills.find((b) => b.id === billId);
    if (!bill) return;
    bill.isPaid = paintState.targetPaid;
    paintState.paintedIds.add(billId);
    applyCheckboxVisual(hit, bill.isPaid);
  });

  function finishPaint() {
    if (!paintState.active) return;
    paintState.active = false;
    paintState.paintedIds.clear();
    saveState();
    renderAll();
  }

  document.addEventListener('pointerup', finishPaint);
  document.addEventListener('pointercancel', finishPaint);

  function closeAllSwipedRows(exceptCard = null) {
    document.querySelectorAll('.item-card.swiped-open').forEach((c) => {
      if (c !== exceptCard) {
        c.classList.remove('swiped-open');
        c.style.transform = '';
      }
    });
  }

  function renderItemRow(item, kind, p1Ratio) {
    const { p1Name, p2Name } = state.settings;
    const b = getItemBreakdown(item, p1Ratio);

    const row = document.createElement('div');
    row.className = 'swipe-row';

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'swipe-delete-btn';
    delBtn.textContent = 'Usuń';
    delBtn.addEventListener('click', () => {
      const month = getActiveMonth();
      month[kind] = month[kind].filter((i) => i.id !== item.id);
      saveState();
      renderAll();
      showToast('Usunięto pozycję');
    });
    row.appendChild(delBtn);

    const card = document.createElement('div');
    card.className = 'item-card' + (kind === 'bills' && item.isPaid ? ' is-paid' : '');

    if (kind === 'bills') {
      const chk = document.createElement('button');
      chk.type = 'button';
      chk.className = 'item-check' + (item.isPaid ? ' checked' : '');
      chk.dataset.billId = item.id;
      chk.setAttribute('aria-label', item.isPaid ? 'Oznacz jako nieopłacony' : 'Oznacz jako opłacony');
      chk.textContent = item.isPaid ? '✓' : '';
      chk.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        e.stopPropagation();
        closeAllSwipedRows();
        item.isPaid = !item.isPaid;
        paintState.active = true;
        paintState.targetPaid = item.isPaid;
        paintState.paintedIds = new Set([item.id]);
        applyCheckboxVisual(chk, item.isPaid);
      });
      card.appendChild(chk);
    }

    const main = document.createElement('div');
    main.className = 'item-main';

    const title = document.createElement('div');
    title.className = 'item-title';
    title.textContent = item.name;
    main.appendChild(title);

    const payerText =
      item.paidBy === 'p1'
        ? `Płaci: ${p1Name}`
        : item.paidBy === 'p2'
        ? `Płaci: ${p2Name}`
        : `Oboje (${formatPLN(b.paidP1)} / ${formatPLN(b.paidP2)})`;

    const splitText =
      item.splitMode === 'custom'
        ? `${Math.round(b.p1ShareRatio * 100)}% / ${Math.round((1 - b.p1ShareRatio) * 100)}%`
        : item.splitMode === 'p1_only'
        ? `100% ${p1Name}`
        : item.splitMode === 'p2_only'
        ? `100% ${p2Name}`
        : SPLIT_LABELS[item.splitMode];

    const sub = document.createElement('div');
    sub.className = 'item-sub';
    sub.textContent = `${payerText} · ${splitText}${item.note ? ` · ${item.note}` : ''}`;
    main.appendChild(sub);

    const amounts = document.createElement('div');
    amounts.className = 'item-amounts';

    const totalEl = document.createElement('div');
    totalEl.className = 'item-total';
    totalEl.textContent = formatPLN(b.total);
    amounts.appendChild(totalEl);

    const shareEl = document.createElement('div');
    shareEl.className = 'item-share';
    shareEl.textContent = `${p1Name.slice(0, 1)}: ${formatPLN(b.p1ShouldPay)} · ${p2Name.slice(0, 1)}: ${formatPLN(b.p2ShouldPay)}`;
    amounts.appendChild(shareEl);

    const moreBtn = document.createElement('button');
    moreBtn.type = 'button';
    moreBtn.className = 'item-more-btn';
    moreBtn.setAttribute('aria-label', 'Edytuj pozycję');
    moreBtn.textContent = '⋯';
    moreBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeAllSwipedRows();
      openItemModal(kind, item.id);
    });

    card.appendChild(main);
    card.appendChild(amounts);
    card.appendChild(moreBtn);

    // Gest przesunięcia w lewo -> wysunięcie przycisku Usuń
    let swipeStartX = 0;
    let swipeStartY = 0;
    let swipeBaseX = 0;
    let swipeLocked = false;
    let swipeActive = false;
    let currentTx = 0;

    card.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.item-check') || e.target.closest('.item-more-btn')) return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      closeAllSwipedRows(card);
      swipeStartX = e.clientX;
      swipeStartY = e.clientY;
      swipeBaseX = card.classList.contains('swiped-open') ? -84 : 0;
      currentTx = swipeBaseX;
      swipeLocked = false;
      swipeActive = true;
    });

    card.addEventListener('pointermove', (e) => {
      if (!swipeActive) return;
      const dx = e.clientX - swipeStartX;
      const dy = e.clientY - swipeStartY;
      if (!swipeLocked) {
        if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
          swipeActive = false;
          return;
        }
        if (Math.abs(dx) > 8) {
          swipeLocked = true;
          card.classList.add('swiping');
        } else {
          return;
        }
      }
      currentTx = Math.min(0, Math.max(-84, swipeBaseX + dx));
      card.style.transform = `translateX(${currentTx}px)`;
    });

    const endSwipe = () => {
      if (!swipeActive) return;
      swipeActive = false;
      card.classList.remove('swiping');
      if (!swipeLocked) {
        if (card.classList.contains('swiped-open')) {
          card.classList.remove('swiped-open');
          card.style.transform = '';
        }
        return;
      }
      if (currentTx < -42) {
        card.classList.add('swiped-open');
        card.style.transform = 'translateX(-84px)';
      } else {
        card.classList.remove('swiped-open');
        card.style.transform = '';
      }
    };

    card.addEventListener('pointerup', endSwipe);
    card.addEventListener('pointercancel', endSwipe);

    row.appendChild(card);
    return row;
  }

  function renderSettlement() {
    const month = getActiveMonth();
    const { p1Name, p2Name } = state.settings;
    const summary = calculateMonthSummary(month);

    els.currentMonthLabel.textContent = formatMonthName(month.id);
    els.headerSubtitle.textContent = month.settled ? 'Miesiąc rozliczony ✓' : 'Rozliczenie w trakcie';
    els.headerSubtitle.className = 'brand-subtitle' + (month.settled ? ' settled' : '');
    els.toggleSettledBtn.textContent = month.settled ? 'Rozliczony ✓' : 'Oznacz jako rozliczony';
    els.toggleSettledBtn.className = 'pill-btn' + (month.settled ? ' settled' : '');

    els.heroCard.className = 'hero-card' + (month.settled ? ' settled' : '');

    const absNet = Math.abs(summary.p1NetTotal);
    if (absNet < 0.01) {
      els.heroLabel.textContent = 'Bilans wyrównany';
      els.heroAmount.textContent = '0,00 zł';
      els.heroDesc.textContent = `${p1Name} i ${p2Name} są rozliczeni na zero.`;
    } else if (summary.p1NetTotal < 0) {
      els.heroLabel.textContent = `Przelew od: ${p1Name} → ${p2Name}`;
      els.heroAmount.textContent = formatPLN(absNet);
      els.heroDesc.textContent = `${p1Name} przelewa ${p2Name.endsWith('d') ? p2Name + 'owi' : p2Name} za ten miesiąc.`;
    } else {
      els.heroLabel.textContent = `Przelew od: ${p2Name} → ${p1Name}`;
      els.heroAmount.textContent = formatPLN(absNet);
      els.heroDesc.textContent = `${p2Name} przelewa ${p1Name} za ten miesiąc.`;
    }

    els.splitP1Label.textContent = `${p1Name}: ${formatPLN(month.p1Income)} (${formatPct(summary.p1Ratio)})`;
    els.splitP2Label.textContent = `${p2Name}: ${formatPLN(month.p2Income)} (${formatPct(summary.p2Ratio)})`;
    els.splitBarFill.style.width = `${(summary.p1Ratio * 100).toFixed(2)}%`;

    els.statBillsTotal.textContent = formatPLN(summary.billsTotal);
    els.statPurchasesTotal.textContent = formatPLN(summary.purchasesTotal);
    els.statP1ShareLabel.textContent = `Koszt ${p1Name}`;
    els.statP1Share.textContent = formatPLN(summary.p1TotalShare);
    els.statP2ShareLabel.textContent = `Koszt ${p2Name}`;
    els.statP2Share.textContent = formatPLN(summary.p2TotalShare);

    // Rachunki stałe
    const activeBillsPayer = month.billsPayer === 'p1' ? 'p1' : 'p2';
    els.billsPayerP1Btn.textContent = p1Name;
    els.billsPayerP2Btn.textContent = p2Name;
    els.billsPayerP1Btn.classList.toggle('active', activeBillsPayer === 'p1');
    els.billsPayerP2Btn.classList.toggle('active', activeBillsPayer === 'p2');

    const paidCount = month.bills.filter((b) => b.isPaid).length;
    els.billsMeta.textContent = `${month.bills.length} poz. · opłacone ${paidCount}/${month.bills.length}`;
    els.billsList.textContent = '';
    if (month.bills.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = 'Brak rachunków stałych. Kliknij „+ Dodaj”.';
      els.billsList.appendChild(empty);
    } else {
      for (const bill of month.bills) {
        els.billsList.appendChild(renderItemRow(bill, 'bills', summary.p1Ratio));
      }
    }

    // Zakupy bieżące
    els.purchasesMeta.textContent = `${month.purchases.length} poz. · suma ${formatPLN(summary.purchasesTotal)}`;
    els.purchasesList.textContent = '';
    if (month.purchases.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = 'Brak zakupów w tym miesiącu. Kliknij „+ Dodaj”.';
      els.purchasesList.appendChild(empty);
    } else {
      for (const p of month.purchases) {
        els.purchasesList.appendChild(renderItemRow(p, 'purchases', summary.p1Ratio));
      }
    }
  }

  function renderHistory() {
    const keys = getSortedMonthKeys().reverse();
    const { p1Name, p2Name } = state.settings;
    els.historyList.textContent = '';

    for (const key of keys) {
      const m = state.months[key];
      const s = calculateMonthSummary(m);
      const card = document.createElement('div');
      card.className = 'item-card' + (m.settled ? ' is-paid' : '');

      const main = document.createElement('div');
      main.className = 'item-main';

      const title = document.createElement('div');
      title.className = 'item-title';
      title.style.textTransform = 'capitalize';
      title.textContent = formatMonthName(key) + (key === state.activeMonth ? ' (aktywny)' : '');
      main.appendChild(title);

      const sub = document.createElement('div');
      sub.className = 'item-sub';
      sub.textContent = `Suma wydatków: ${formatPLN(s.grandTotal)} · ${m.settled ? 'Rozliczony ✓' : 'W trakcie'}`;
      main.appendChild(sub);

      const amounts = document.createElement('div');
      amounts.className = 'item-amounts';

      const totalEl = document.createElement('div');
      totalEl.className = 'item-total';
      totalEl.textContent = formatPLN(Math.abs(s.p1NetTotal));
      amounts.appendChild(totalEl);

      const dirEl = document.createElement('div');
      dirEl.className = 'item-share';
      dirEl.textContent =
        Math.abs(s.p1NetTotal) < 0.01
          ? 'Na zero'
          : s.p1NetTotal < 0
          ? `${p1Name} → ${p2Name}`
          : `${p2Name} → ${p1Name}`;
      amounts.appendChild(dirEl);

      card.appendChild(main);
      card.appendChild(amounts);
      card.addEventListener('click', () => {
        state.activeMonth = key;
        saveState();
        switchTab('settlement');
        renderAll();
      });
      els.historyList.appendChild(card);
    }
  }

  function applyTheme(theme) {
    const t = ['auto', 'light', 'dark', 'amoled'].includes(theme) ? theme : 'amoled';
    document.documentElement.dataset.theme = t;
    const isSystemDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    const colorMap = {
      light: '#eef3f2',
      dark: '#0f1318',
      amoled: '#000000',
      auto: isSystemDark ? '#0f1318' : '#eef3f2'
    };
    if (els.metaThemeColor) {
      els.metaThemeColor.setAttribute('content', colorMap[t]);
    }
    if (els.themeSegmented) {
      els.themeSegmented.querySelectorAll('.seg-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.theme === t);
      });
    }
  }

  function renderSyncStatus() {
    const configured = Boolean(syncConfig.gistId && syncConfig.gistToken);
    if (els.syncNowBtn) {
      els.syncNowBtn.classList.toggle('syncing', isSyncing);
      els.syncNowBtn.classList.toggle('synced', configured && !isSyncing);
    }
    if (els.syncStatusText) {
      if (!configured) {
        els.syncStatusText.textContent = 'Nie skonfigurowano — dane zapisywane tylko lokalnie.';
      } else if (isSyncing) {
        els.syncStatusText.textContent = 'Synchronizowanie z GitHub Gist…';
      } else if (syncConfig.lastSyncAt) {
        const dt = new Date(syncConfig.lastSyncAt).toLocaleString('pl-PL');
        els.syncStatusText.textContent = `Połączono · ostatnia synchronizacja: ${dt}`;
      } else {
        els.syncStatusText.textContent = 'Gotowe do synchronizacji z GitHub Gist.';
      }
    }
  }

  function renderSettings() {
    els.setP1Name.value = state.settings.p1Name;
    els.setP1Income.value = String(state.settings.defaultP1Income);
    els.setP2Name.value = state.settings.p2Name;
    els.setP2Income.value = String(state.settings.defaultP2Income);
    if (els.syncGistId) els.syncGistId.value = syncConfig.gistId;
    if (els.syncGistToken) els.syncGistToken.value = syncConfig.gistToken;
    if (els.syncAutoCheckbox) els.syncAutoCheckbox.checked = syncConfig.autoSync;
    applyTheme(state.settings.theme);
    renderSyncStatus();
  }

  function renderAll() {
    renderSettlement();
    renderHistory();
    renderSettings();
  }

  // =========================================================================
  // 5. NAWIGACJA I MODALE
  // =========================================================================

  const TAB_ORDER = ['settlement', 'history', 'settings'];

  function switchTab(tabName) {
    const idx = Math.max(0, TAB_ORDER.indexOf(tabName));
    document.querySelectorAll('.tab-panel').forEach((p) => {
      p.classList.toggle('active', p.id === `tab-${tabName}`);
    });
    document.querySelectorAll('.tab-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    if (els.tabSliderPill) {
      els.tabSliderPill.classList.remove('dragging');
      els.tabSliderPill.style.transform = `translateX(${idx * 100}%)`;
    }
  }

  // Obsługa klikania i przesuwania palcem (slider iOS na dole)
  if (els.tabDock && els.tabSliderPill) {
    let dragStartX = 0;
    let startIdx = 0;
    let isDragging = false;
    let currentTranslatePx = 0;

    const getActiveIndex = () => {
      const activeBtn = els.tabDock.querySelector('.tab-item.active');
      return activeBtn ? Number(activeBtn.dataset.index || 0) : 0;
    };

    els.tabDock.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      isDragging = true;
      dragStartX = e.clientX;
      startIdx = getActiveIndex();
      const slotW = els.tabSliderPill.getBoundingClientRect().width;
      currentTranslatePx = startIdx * slotW;
      els.tabDock.setPointerCapture(e.pointerId);
    });

    els.tabDock.addEventListener('pointermove', (e) => {
      if (!isDragging) return;
      const dx = e.clientX - dragStartX;
      if (Math.abs(dx) > 4) {
        els.tabSliderPill.classList.add('dragging');
      }
      const slotW = els.tabSliderPill.getBoundingClientRect().width;
      const maxPx = slotW * (TAB_ORDER.length - 1);
      currentTranslatePx = Math.min(maxPx, Math.max(0, startIdx * slotW + dx));
      els.tabSliderPill.style.transform = `translateX(${currentTranslatePx}px)`;
    });

    const finishDrag = (e) => {
      if (!isDragging) return;
      isDragging = false;
      const dx = e.clientX - dragStartX;
      els.tabSliderPill.classList.remove('dragging');

      if (Math.abs(dx) < 8) {
        const targetBtn = document.elementFromPoint(e.clientX, e.clientY)?.closest('.tab-item');
        if (targetBtn && targetBtn.dataset.tab) {
          switchTab(targetBtn.dataset.tab);
          return;
        }
      }

      const slotW = els.tabSliderPill.getBoundingClientRect().width || 1;
      const targetIdx = Math.min(
        TAB_ORDER.length - 1,
        Math.max(0, Math.round(currentTranslatePx / slotW))
      );
      switchTab(TAB_ORDER[targetIdx]);
    };

    els.tabDock.addEventListener('pointerup', finishDrag);
    els.tabDock.addEventListener('pointercancel', finishDrag);
  }

  if (els.themeSegmented) {
    els.themeSegmented.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.settings.theme = btn.dataset.theme;
        saveState();
        applyTheme(state.settings.theme);
      });
    });
  }

  function updatePaidByUI(paidBy) {
    currentPaidBy = paidBy;
    [els.paidByP1Btn, els.paidByP2Btn, els.paidByBothBtn].forEach((b) => {
      b.classList.toggle('active', b.dataset.paid === paidBy);
    });
    const isBoth = paidBy === 'both';
    els.singleAmountGroup.hidden = isBoth;
    els.bothAmountsGroup.hidden = !isBoth;
  }

  function updateCustomSplitLabel() {
    const pct = Number(els.customSplitRange.value);
    const { p1Name, p2Name } = state.settings;
    els.customSplitLabel.textContent = `${p1Name}: ${pct}% · ${p2Name}: ${100 - pct}%`;
  }

  function openItemModal(kind, itemId = null) {
    editingContext = { kind, itemId };
    const month = getActiveMonth();
    const { p1Name, p2Name } = state.settings;
    const list = month[kind];
    const existing = itemId ? list.find((i) => i.id === itemId) : null;

    els.itemModalTitle.textContent = existing
      ? kind === 'bills'
        ? 'Edytuj rachunek'
        : 'Edytuj zakup'
      : kind === 'bills'
      ? 'Nowy rachunek stały'
      : 'Nowy zakup / wydatek';

    els.paidByP1Btn.textContent = p1Name;
    els.paidByP2Btn.textContent = p2Name;
    els.bothP1Label.textContent = `Zapłacił(a) ${p1Name} (zł)`;
    els.bothP2Label.textContent = `Zapłacił(a) ${p2Name} (zł)`;

    els.splitModeSelect.options[2].textContent = `100% na ${p1Name}`;
    els.splitModeSelect.options[3].textContent = `100% na ${p2Name}`;

    els.itemPaidCheckboxGroup.hidden = kind !== 'bills';
    els.deleteItemBtn.hidden = !existing;

    if (existing) {
      els.itemNameInput.value = existing.name;
      els.itemAmountInput.value = existing.amount ? String(existing.amount) : '';
      els.itemP1PaidInput.value = existing.paidP1 ? String(existing.paidP1) : '';
      els.itemP2PaidInput.value = existing.paidP2 ? String(existing.paidP2) : '';
      updatePaidByUI(existing.paidBy);
      els.splitModeSelect.value = existing.splitMode;
      els.customSplitRange.value = String(existing.customP1Pct ?? 50);
      els.itemIsPaidCheckbox.checked = Boolean(existing.isPaid);
      els.itemNoteInput.value = existing.note || '';
    } else {
      els.itemNameInput.value = '';
      els.itemAmountInput.value = '';
      els.itemP1PaidInput.value = '';
      els.itemP2PaidInput.value = '';
      updatePaidByUI(kind === 'bills' ? (month.billsPayer || 'p2') : 'p1');
      els.splitModeSelect.value = 'proportional';
      els.customSplitRange.value = '50';
      els.itemIsPaidCheckbox.checked = false;
      els.itemNoteInput.value = '';
    }

    els.customSplitGroup.hidden = els.splitModeSelect.value !== 'custom';
    updateCustomSplitLabel();
    els.itemModal.hidden = false;
    setTimeout(() => els.itemNameInput.focus(), 60);
  }

  function closeItemModal() {
    els.itemModal.hidden = true;
    editingContext = null;
  }

  [els.paidByP1Btn, els.paidByP2Btn, els.paidByBothBtn].forEach((btn) => {
    btn.addEventListener('click', () => updatePaidByUI(btn.dataset.paid));
  });

  els.splitModeSelect.addEventListener('change', () => {
    els.customSplitGroup.hidden = els.splitModeSelect.value !== 'custom';
  });

  els.customSplitRange.addEventListener('input', updateCustomSplitLabel);
  els.closeItemModalBtn.addEventListener('click', closeItemModal);
  els.itemModal.addEventListener('click', (e) => {
    if (e.target === els.itemModal) closeItemModal();
  });

  els.itemForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!editingContext) return;
    const month = getActiveMonth();
    const list = month[editingContext.kind];
    const name = els.itemNameInput.value.trim();
    if (!name) return;

    const payload = {
      id: editingContext.itemId || uid(),
      name,
      amount: currentPaidBy === 'both' ? 0 : parseDecimal(els.itemAmountInput.value),
      paidBy: currentPaidBy,
      paidP1: currentPaidBy === 'both' ? parseDecimal(els.itemP1PaidInput.value) : 0,
      paidP2: currentPaidBy === 'both' ? parseDecimal(els.itemP2PaidInput.value) : 0,
      splitMode: els.splitModeSelect.value,
      customP1Pct: Number(els.customSplitRange.value),
      isPaid: editingContext.kind === 'bills' ? els.itemIsPaidCheckbox.checked : false,
      note: els.itemNoteInput.value.trim()
    };

    const idx = list.findIndex((i) => i.id === payload.id);
    if (idx >= 0) {
      list[idx] = payload;
    } else {
      list.push(payload);
    }

    saveState();
    closeItemModal();
    renderAll();
    showToast('Zapisano pozycję');
  });

  els.deleteItemBtn.addEventListener('click', () => {
    if (!editingContext || !editingContext.itemId) return;
    const month = getActiveMonth();
    month[editingContext.kind] = month[editingContext.kind].filter(
      (i) => i.id !== editingContext.itemId
    );
    saveState();
    closeItemModal();
    renderAll();
    showToast('Usunięto pozycję');
  });

  // Wypłaty bieżącego miesiąca
  function updateIncomesHint() {
    const i1 = parseDecimal(els.incP1Input.value);
    const i2 = parseDecimal(els.incP2Input.value);
    const { p1Ratio, p2Ratio } = getIncomeRatios(i1, i2);
    els.incomesPreviewHint.textContent = `Proporcja: ${state.settings.p1Name} ${formatPct(p1Ratio)} / ${state.settings.p2Name} ${formatPct(p2Ratio)}`;
  }

  els.editIncomesBtn.addEventListener('click', () => {
    const m = getActiveMonth();
    els.incP1Label.textContent = `${state.settings.p1Name} (zł)`;
    els.incP2Label.textContent = `${state.settings.p2Name} (zł)`;
    els.incP1Input.value = String(m.p1Income);
    els.incP2Input.value = String(m.p2Income);
    updateIncomesHint();
    els.incomesModal.hidden = false;
  });

  els.incP1Input.addEventListener('input', updateIncomesHint);
  els.incP2Input.addEventListener('input', updateIncomesHint);
  els.closeIncomesModalBtn.addEventListener('click', () => {
    els.incomesModal.hidden = true;
  });

  els.incomesForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const m = getActiveMonth();
    m.p1Income = parseDecimal(els.incP1Input.value);
    m.p2Income = parseDecimal(els.incP2Input.value);
    saveState();
    els.incomesModal.hidden = true;
    renderAll();
    showToast('Zaktualizowano wypłaty');
  });

  // Nowy miesiąc
  els.newMonthBtn.addEventListener('click', () => {
    const [y, m] = state.activeMonth.split('-').map(Number);
    const nextDate = new Date(y, m, 1); // +1 miesiąc
    const nextYm = `${nextDate.getFullYear()}-${String(nextDate.getMonth() + 1).padStart(2, '0')}`;
    els.newMonthInput.value = nextYm;
    els.newMonthModal.hidden = false;
  });

  els.closeNewMonthModalBtn.addEventListener('click', () => {
    els.newMonthModal.hidden = true;
  });

  els.newMonthForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const ym = els.newMonthInput.value;
    if (!/^\d{4}-\d{2}$/.test(ym)) return;
    if (state.months[ym]) {
      state.activeMonth = ym;
      saveState();
      els.newMonthModal.hidden = true;
      switchTab('settlement');
      renderAll();
      showToast('Przełączono na istniejący miesiąc');
      return;
    }

    const current = getActiveMonth();
    const copiedBills = els.copyBillsCheckbox.checked
      ? current.bills.map((b) => ({ ...b, id: uid(), isPaid: false }))
      : [];

    state.months[ym] = {
      id: ym,
      p1Income: state.settings.defaultP1Income,
      p2Income: state.settings.defaultP2Income,
      billsPayer: current.billsPayer || 'p2',
      settled: false,
      bills: copiedBills,
      purchases: []
    };
    state.activeMonth = ym;
    saveState();
    els.newMonthModal.hidden = true;
    switchTab('settlement');
    renderAll();
    showToast(`Utworzono ${formatMonthName(ym)}`);
  });

  // Nawigacja między miesiącami
  els.prevMonthBtn.addEventListener('click', () => {
    const keys = getSortedMonthKeys();
    const idx = keys.indexOf(state.activeMonth);
    if (idx > 0) {
      state.activeMonth = keys[idx - 1];
      saveState();
      renderAll();
    } else {
      showToast('To najstarszy zapisany miesiąc');
    }
  });

  els.nextMonthBtn.addEventListener('click', () => {
    const keys = getSortedMonthKeys();
    const idx = keys.indexOf(state.activeMonth);
    if (idx >= 0 && idx < keys.length - 1) {
      state.activeMonth = keys[idx + 1];
      saveState();
      renderAll();
    } else {
      els.newMonthBtn.click();
    }
  });

  els.toggleSettledBtn.addEventListener('click', () => {
    const m = getActiveMonth();
    m.settled = !m.settled;
    saveState();
    renderAll();
    showToast(m.settled ? 'Oznaczono jako rozliczony' : 'Przywrócono do edycji');
  });

  els.copyAmountBtn.addEventListener('click', async () => {
    const s = calculateMonthSummary(getActiveMonth());
    const val = Math.abs(s.p1NetTotal).toFixed(2).replace('.', ',');
    try {
      await navigator.clipboard.writeText(val);
      showToast(`Skopiowano ${val} zł`);
    } catch {
      showToast(`Kwota: ${val} zł`);
    }
  });

  els.addBillBtn.addEventListener('click', () => openItemModal('bills'));
  els.addPurchaseBtn.addEventListener('click', () => openItemModal('purchases'));

  if (els.billsPayerToggle) {
    els.billsPayerToggle.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const payer = btn.dataset.payer === 'p1' ? 'p1' : 'p2';
        const month = getActiveMonth();
        if (month.billsPayer === payer) return;
        month.billsPayer = payer;
        month.bills.forEach((bill) => {
          if (bill.paidBy !== 'both') {
            bill.paidBy = payer;
          }
        });
        saveState();
        renderAll();
        const payerName = payer === 'p1' ? state.settings.p1Name : state.settings.p2Name;
        showToast(`Stałe rachunki opłaca: ${payerName}`);
      });
    });
  }

  // Ustawienia i kopia zapasowa
  els.saveDefaultsBtn.addEventListener('click', () => {
    state.settings.p1Name = els.setP1Name.value.trim() || 'Osoba 1';
    state.settings.p2Name = els.setP2Name.value.trim() || 'Osoba 2';
    state.settings.defaultP1Income = parseDecimal(els.setP1Income.value);
    state.settings.defaultP2Income = parseDecimal(els.setP2Income.value);
    saveState();
    renderAll();
    showToast('Zapisano domyślne ustawienia');
  });

  els.exportJsonBtn.addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rozliczenia-kopia-${getCurrentYearMonth()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Pobrano kopię JSON');
  });

  els.importJsonInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object' || !parsed.months) {
        throw new Error('Nieprawidłowy format');
      }
      state = normalizeState(parsed);
      saveState();
      renderAll();
      showToast('Zaimportowano kopię zapasową');
    } catch {
      showToast('Błąd: nieprawidłowy plik JSON');
    } finally {
      els.importJsonInput.value = '';
    }
  });

  els.resetDemoBtn.addEventListener('click', () => {
    if (!confirm('Przywrócić dane startowe z Excela? Obecne dane zostaną zastąpione.')) return;
    state = createSeedState();
    saveState();
    renderAll();
    showToast('Przywrócono dane startowe');
  });

  // =========================================================================
  // 6. SYNCHRONIZACJA GITHUB GIST
  // =========================================================================

  async function fetchRemoteGist() {
    const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(syncConfig.gistId)}`, {
      method: 'GET',
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${syncConfig.gistToken}`,
        Accept: 'application/vnd.github+json'
      }
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    const fileObj =
      data.files?.[GIST_FILENAME] ||
      Object.values(data.files || {}).find((f) => f?.filename?.endsWith('.json'));
    const rawText = (fileObj?.content || '').trim();
    if (!rawText || rawText === '{}') {
      return { empty: true };
    }
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== 'object' || !parsed.months) {
      return { empty: true };
    }
    return { empty: false, state: normalizeState(parsed) };
  }

  async function pushRemoteGist() {
    const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(syncConfig.gistId)}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${syncConfig.gistToken}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        files: {
          [GIST_FILENAME]: {
            content: JSON.stringify(state, null, 2)
          }
        }
      })
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    syncConfig.lastSyncAt = new Date().toISOString();
    saveSyncConfig();
  }

  async function syncWithGist({ mode = 'auto', silent = false } = {}) {
    if (!syncConfig.gistId || !syncConfig.gistToken) {
      if (!silent) {
        switchTab('settings');
        showToast('Wpisz Gist ID i Token w Ustawieniach');
      }
      return;
    }
    if (!navigator.onLine) {
      if (!silent) showToast('Brak internetu — tryb offline');
      return;
    }
    if (isSyncing) return;

    isSyncing = true;
    renderSyncStatus();

    try {
      if (mode === 'push') {
        await pushRemoteGist();
        if (!silent) showToast('Wysłano do GitHub Gist ✓');
      } else {
        const remote = await fetchRemoteGist();
        if (remote.empty) {
          if (mode === 'auto') {
            await pushRemoteGist();
            if (!silent) showToast('Wysłano pierwsze dane do Gista ✓');
          } else if (!silent) {
            showToast('Gist jest pusty — najpierw wyślij dane');
          }
        } else {
          const remoteTime = Date.parse(remote.state.updatedAt || 0) || 0;
          const localTime = Date.parse(state.updatedAt || 0) || 0;

          if (mode === 'pull' || remoteTime > localTime) {
            state = remote.state;
            saveState({ skipAutoPush: true, preserveTimestamp: true });
            syncConfig.lastSyncAt = new Date().toISOString();
            saveSyncConfig();
            renderAll();
            if (!silent) showToast('Pobrano nowsze dane z Gista ✓');
          } else if (localTime > remoteTime) {
            await pushRemoteGist();
            if (!silent) showToast('Wysłano lokalne zmiany do Gista ✓');
          } else {
            syncConfig.lastSyncAt = new Date().toISOString();
            saveSyncConfig();
            if (!silent) showToast('Dane są aktualne ✓');
          }
        }
      }
    } catch (err) {
      if (!silent) showToast(`Błąd synchronizacji (${err.message})`);
    } finally {
      isSyncing = false;
      renderSyncStatus();
    }
  }

  function updateSyncInputsFromUI() {
    syncConfig.gistId = (els.syncGistId?.value || '').trim();
    syncConfig.gistToken = (els.syncGistToken?.value || '').trim();
    syncConfig.autoSync = Boolean(els.syncAutoCheckbox?.checked);
    saveSyncConfig();
    renderSyncStatus();
  }

  if (els.syncGistId) els.syncGistId.addEventListener('change', updateSyncInputsFromUI);
  if (els.syncGistToken) els.syncGistToken.addEventListener('change', updateSyncInputsFromUI);
  if (els.syncAutoCheckbox) els.syncAutoCheckbox.addEventListener('change', updateSyncInputsFromUI);
  if (els.syncNowBtn) els.syncNowBtn.addEventListener('click', () => syncWithGist({ mode: 'auto' }));
  if (els.syncPullBtn) els.syncPullBtn.addEventListener('click', () => {
    updateSyncInputsFromUI();
    syncWithGist({ mode: 'pull' });
  });
  if (els.syncPushBtn) els.syncPushBtn.addEventListener('click', () => {
    updateSyncInputsFromUI();
    syncWithGist({ mode: 'push' });
  });

  // =========================================================================
  // 7. TRYB OFFLINE, INSTALACJA IPHONE I SPRAWDZANIE AKTUALIZACJI
  // =========================================================================

  let swRegistration = null;

  function updateNetworkIndicator() {
    const online = navigator.onLine;
    if (els.netIndicator) {
      els.netIndicator.classList.toggle('online', online);
      els.netIndicator.classList.toggle('offline', !online);
    }
    if (els.netIndicatorText) {
      els.netIndicatorText.textContent = online ? 'Online' : 'Offline';
    }
  }

  function updatePwaStatusUI() {
    const isStandalone =
      window.navigator.standalone === true ||
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
    const dismissed = localStorage.getItem(INSTALL_DISMISSED_KEY) === '1';

    if (els.iosInstallBanner) {
      els.iosInstallBanner.hidden = isStandalone || dismissed;
    }
    if (els.pwaInstallStatus) {
      els.pwaInstallStatus.textContent = isStandalone ? 'Zainstalowana (PWA) ✓' : 'Przeglądarka Safari';
    }
    if (els.pwaVersionText) {
      els.pwaVersionText.textContent = `v${APP_VERSION}`;
    }
    if (els.pwaOfflineStatus) {
      if (!('serviceWorker' in navigator)) {
        els.pwaOfflineStatus.textContent = 'Brak wsparcia';
      } else if (navigator.serviceWorker.controller || swRegistration?.active) {
        els.pwaOfflineStatus.textContent = 'Gotowa offline ✓';
      } else {
        els.pwaOfflineStatus.textContent = 'Buforowanie…';
      }
    }
  }

  function showUpdateAvailableUI() {
    if (els.applyUpdateBtn) els.applyUpdateBtn.hidden = false;
    if (els.pwaUpdateHint) {
      els.pwaUpdateHint.textContent = 'Dostępna jest nowa wersja aplikacji — kliknij poniżej, aby zaktualizować.';
    }
  }

  if (els.dismissInstallBannerBtn) {
    els.dismissInstallBannerBtn.addEventListener('click', () => {
      localStorage.setItem(INSTALL_DISMISSED_KEY, '1');
      if (els.iosInstallBanner) els.iosInstallBanner.hidden = true;
    });
  }

  window.addEventListener('online', () => {
    updateNetworkIndicator();
    if (syncConfig.autoSync && syncConfig.gistId && syncConfig.gistToken) {
      syncWithGist({ mode: 'auto', silent: true });
    }
  });
  window.addEventListener('offline', updateNetworkIndicator);

  if (els.checkUpdateBtn) {
    els.checkUpdateBtn.addEventListener('click', async () => {
      if (!navigator.onLine) {
        showToast('Brak internetu — nie można sprawdzić aktualizacji');
        return;
      }
      if (!swRegistration) {
        showToast('Tryb offline nie jest jeszcze aktywny (otwórz przez HTTPS)');
        return;
      }
      els.checkUpdateBtn.disabled = true;
      els.checkUpdateBtn.textContent = 'Sprawdzanie…';
      try {
        await swRegistration.update();
        if (swRegistration.waiting) {
          showUpdateAvailableUI();
          showToast('Dostępna nowa wersja!');
        } else if (swRegistration.installing) {
          swRegistration.installing.addEventListener('statechange', (e) => {
            if (e.target.state === 'installed' && navigator.serviceWorker.controller) {
              showUpdateAvailableUI();
              showToast('Dostępna nowa wersja!');
            }
          });
        } else {
          if (els.pwaUpdateHint) {
            els.pwaUpdateHint.textContent = `Masz najnowszą wersję (v${APP_VERSION}) ✓`;
          }
          showToast(`Masz najnowszą wersję (v${APP_VERSION}) ✓`);
        }
      } catch {
        showToast('Nie udało się sprawdzić aktualizacji');
      } finally {
        els.checkUpdateBtn.disabled = false;
        els.checkUpdateBtn.textContent = 'Sprawdź aktualizacje';
      }
    });
  }

  if (els.applyUpdateBtn) {
    els.applyUpdateBtn.addEventListener('click', () => {
      if (swRegistration?.waiting) {
        swRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
      } else {
        window.location.reload();
      }
    });
  }

  // Rejestracja Service Workera (PWA offline)
  if ('serviceWorker' in navigator) {
    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    });

    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('./sw.js')
        .then((reg) => {
          swRegistration = reg;
          if (reg.waiting) showUpdateAvailableUI();
          reg.addEventListener('updatefound', () => {
            const newWorker = reg.installing;
            if (!newWorker) return;
            newWorker.addEventListener('statechange', () => {
              if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                showUpdateAvailableUI();
              }
              updatePwaStatusUI();
            });
          });
          updatePwaStatusUI();
        })
        .catch(() => updatePwaStatusUI());
    });
  }

  updateNetworkIndicator();
  updatePwaStatusUI();
  renderAll();
  if (syncConfig.autoSync && syncConfig.gistId && syncConfig.gistToken && navigator.onLine) {
    syncWithGist({ mode: 'auto', silent: true });
  }
})();
