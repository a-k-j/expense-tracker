// js/views/dashboard.js - Main dashboard view

import { APP_VERSION } from '../config.js';

import {
  getTodayExpenses, getMonthExpenses, getCategories, sumByCategory, sumTotal,
  getSetting, setSetting, categoryBucket,
} from '../db.js';
import { formatAmount, formatAmountShort, monthLabel, getSmartDefaultDate, saveLastUsedDate } from '../utils/date-utils.js';
import { renderExpenseList } from '../components/expense-list.js';
import { renderBarChart }    from '../components/chart.js';
import { renderCategoryGrid } from '../components/category-grid.js';
import { openAddExpense }    from '../components/expense-form.js';
import { showToast }         from '../components/toast.js';
import { createDatePicker }  from '../components/date-picker.js';
import { focusAmountAtEnd }  from '../utils/input-focus.js';

let lastBudgetSnapshot = null;

export async function renderDashboard(container) {
  container.innerHTML = `<div class="page" id="dashboard-page"><div class="spinner"></div></div>`;
  const page = container.querySelector('#dashboard-page');

  const [categories, todayExpenses, monthExpenses, budget, alertsSeen] = await Promise.all([
    getCategories(),
    getTodayExpenses(),
    getMonthExpenses(new Date().getFullYear(), new Date().getMonth()),
    getSetting('budget', 0),
    getSetting('budgetAlertsSeen', []),
  ]);

  const catMap     = Object.fromEntries(categories.map(c => [c.id, c]));
  const todayTotal = await sumTotal(todayExpenses);
  const monthTotal = await sumTotal(monthExpenses);

  // Compute analytics-included totals (exclude flagged rows and non-expense buckets)
  const bucketById = Object.fromEntries(categories.map(c => [c.id, categoryBucket(c)]));
  const isLifestyle = (e) => !e.excludeFromAnalytics && (bucketById[e.categoryId] || 'expense') === 'expense';
  const includedMonthExpenses = monthExpenses.filter(isLifestyle);
  const includedMonthTotal = await sumTotal(includedMonthExpenses);
  const includedTodayTotal = await sumTotal(todayExpenses.filter(isLifestyle));
  const monthCatSum = await sumByCategory(includedMonthExpenses);
  const hasExcluded = includedMonthTotal !== monthTotal;
  const alertMonth = new Date().toISOString().slice(0, 7);
  const previousSpent = lastBudgetSnapshot?.month === alertMonth
    && lastBudgetSnapshot.budget === budget
    ? lastBudgetSnapshot.spent
    : null;
  lastBudgetSnapshot = { month: alertMonth, budget, spent: includedMonthTotal };

  // Check budget alerts against analytics-included spending only
  if (budget > 0) {
    await checkBudgetAlerts(includedMonthTotal, budget, alertsSeen, previousSpent);
  }

  const budgetPct   = budget > 0 ? (includedMonthTotal / budget) * 100 : 0;
  const overBudget  = Math.max(0, includedMonthTotal - budget);
  const isOverBudget = overBudget > 0;
  const warnClass   = budgetPct >= 100 ? 'warn-100' : budgetPct >= 90 ? 'warn-90' : budgetPct >= 75 ? 'warn-75' : budgetPct >= 50 ? 'warn-50' : '';
  const now         = new Date();
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const monthPct    = Math.min((now.getDate() / daysInMonth) * 100, 100);

  page.innerHTML = `
    <!-- Header -->
    <div style="display:flex;align-items:center;justify-content:space-between;padding:8px 0 16px">
      <div>
        <div style="font-size:13px;color:var(--text-muted);font-weight:500">${new Date().toLocaleDateString('en-IN',{weekday:'long'})}</div>
        <div style="font-size:22px;font-weight:800;letter-spacing:-0.5px">SpendSense <span style="font-size:11px;font-weight:500;color:var(--text-muted);letter-spacing:0">v${APP_VERSION}</span></div>
      </div>
      <div style="font-size:28px">👋</div>
    </div>

    <!-- Balance hero card -->
    <div class="balance-card mb-md">
      <div class="balance-label">This Month · ${monthLabel()}</div>
      <div class="balance-amount">
        <span class="currency">₹</span>${includedMonthTotal.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
      </div>
      ${hasExcluded ? `
      <div class="balance-actual-spend">
        Actual Spend: <span class="actual-val">${formatAmount(monthTotal)}</span>
      </div>` : ''}
      <div class="balance-meta">
        <div class="balance-meta-item">
          <span class="label">Today</span>
          <span class="value">${formatAmountShort(includedTodayTotal)}</span>
        </div>
        <div class="balance-meta-item">
          <span class="label">Entries</span>
          <span class="value">${monthExpenses.length}</span>
        </div>
        ${budget > 0 ? `
        <div class="balance-meta-item">
          <span class="label">${isOverBudget ? 'Over budget' : 'Budget left'}</span>
          <span class="value" style="color:${isOverBudget?'#f87171':budgetPct>=90?'#fca5a5':budgetPct>=75?'#fcd34d':'white'}">${isOverBudget ? formatAmount(overBudget) : formatAmountShort(budget - includedMonthTotal)}</span>
        </div>` : ''}
      </div>
      ${budget > 0 ? `
      <div class="budget-progress">
        <div class="budget-progress-label">
          <span>Budget: ${formatAmountShort(budget)}</span>
          <span>${budgetPct.toFixed(0)}% Spent · ${monthPct.toFixed(0)}% Month Done</span>
        </div>
        <div class="budget-progress-track">
          <div class="budget-progress-fill ${warnClass}" style="width:0%" id="budget-fill"></div>
        </div>
      </div>` : ''}
    </div>

    <!-- Quick Add -->
    <div class="card mb-md">
      <div class="section-header mb-sm">
        <span class="section-title">Quick Add</span>
      </div>
      <div class="amount-input-wrapper mb-md" id="quick-amount-wrap">
        <span class="amount-currency-symbol">₹</span>
        <input
          type="number"
          id="quick-amount"
          class="amount-input"
          placeholder="0"
          inputmode="decimal"
          step="0.01"
          min="0"
          autocomplete="off"
          aria-label="Quick-add amount"
          style="font-size:28px"
        />
      </div>
      <div id="quick-cat-grid" class="category-grid" style="margin-bottom:24px"></div>
      <div class="form-field" id="quick-custom-name-wrapper" style="display:none;margin-top:16px;margin-bottom:24px">
        <input
          type="text"
          id="quick-custom-name"
          class="form-input"
          placeholder="Expense Name (e.g. WiFi Bill, Gift)"
          maxlength="60"
          autocomplete="off"
          aria-label="Expense custom name"
        />
      </div>
      <div class="form-field" style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:8px;margin-bottom:20px;">
        <label class="form-label" style="margin-bottom:0;font-size:13px;white-space:nowrap;color:var(--text-muted);">Date</label>
        <div id="quick-date-picker" style="max-width:180px"></div>
      </div>
      <div class="form-field mb-md" id="quick-exclude-wrapper">
        <div class="toggle-row">
          <div class="toggle-row-info">
            <div class="toggle-row-label">Exclude from Analytics</div>
            <div class="toggle-row-sub">Won't count in trends & reports</div>
          </div>
          <label class="toggle-switch">
            <input type="checkbox" id="quick-exclude-analytics" />
            <span class="toggle-track"></span>
            <span class="toggle-knob"></span>
          </label>
        </div>
      </div>
      <button class="btn btn-primary" id="quick-add-btn" aria-label="Save expense">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
        Add Expense
      </button>
    </div>

    <!-- Monthly breakdown chart -->
    <div class="card mb-md">
      <div class="section-header">
        <span class="section-title">📊 Monthly Breakdown</span>
      </div>
      <div class="chart-container" id="month-chart"></div>
    </div>

    <!-- Recent expenses -->
    <div>
      <div class="section-header mb-sm">
        <span class="section-title">Recent Expenses</span>
        <button class="section-action" id="view-all-btn">View all</button>
      </div>
      <div id="recent-list"></div>
    </div>
  `;

  // Animate budget bar
  if (budget > 0) {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const fill = document.getElementById('budget-fill');
      if (fill) fill.style.width = Math.min(budgetPct, 100) + '%';
    }));
  }

  const updateQuickCategoryFields = (id) => {
    const wrap = document.getElementById('quick-custom-name-wrapper');
    const cat = catMap[id];
    const isOther = cat && cat.name.toLowerCase().startsWith('other');
    if (wrap) wrap.style.display = isOther ? 'block' : 'none';

    // Investment/savings entries aren't lifestyle spending, so exclusion does
    // not apply to them.
    const excludeWrap = document.getElementById('quick-exclude-wrapper');
    if (excludeWrap) {
      const isLifestyle = !cat || categoryBucket(cat) === 'expense';
      excludeWrap.style.display = isLifestyle ? '' : 'none';
      if (!isLifestyle) {
        const checkbox = document.getElementById('quick-exclude-analytics');
        if (checkbox) checkbox.checked = false;
      }
    }
  };

  // Render category quick-add grid
  let selectedQuickCat = categories[0]?.id ?? null;
  renderCategoryGrid(
    document.getElementById('quick-cat-grid'),
    categories,
    selectedQuickCat,
    (id) => {
      selectedQuickCat = id;
      updateQuickCategoryFields(id);
    }
  );
  updateQuickCategoryFields(selectedQuickCat);

  // Mount quick-add date picker
  let quickDateValue = getSmartDefaultDate();
  const quickDatePicker = createDatePicker({
    value: quickDateValue,
    id: 'quick-date',
    ariaLabel: 'Quick-add date',
    onChange: (val) => { quickDateValue = val; },
  });
  document.getElementById('quick-date-picker').appendChild(quickDatePicker);

  // Quick-add handler
  document.getElementById('quick-add-btn').addEventListener('click', async () => {
    const amountInput = document.getElementById('quick-amount');
    const amount = parseFloat(amountInput.value);
    if (!amount || amount <= 0) {
      showToast('Enter a valid amount', 'warning');
      focusAmountAtEnd(amountInput);
      return;
    }
    if (!selectedQuickCat) {
      showToast('Select a category', 'warning');
      return;
    }
    const selectedCat = catMap[selectedQuickCat];
    const customName  = document.getElementById('quick-custom-name')?.value.trim() || '';
    if (selectedCat && selectedCat.name.toLowerCase().startsWith('other') && !customName) {
      showToast('Enter a name for this expense', 'warning');
      document.getElementById('quick-custom-name')?.focus();
      return;
    }
    const date = quickDateValue;

    const btn = document.getElementById('quick-add-btn');
    btn.disabled = true;
    try {
      const isLifestyle = !selectedCat || categoryBucket(selectedCat) === 'expense';
      const excludeFromAnalytics = isLifestyle
        && (document.getElementById('quick-exclude-analytics')?.checked || false);
      const { addExpense } = await import('../db.js');
      await addExpense({ amount, categoryId: selectedQuickCat, customName, date, excludeFromAnalytics });
      // Remember the date so adding several back-dated entries is quicker
      saveLastUsedDate(date);
      showToast(`${formatAmount(amount)} added ✓`, 'success');
      amountInput.value = '';
      const quickNameInput = document.getElementById('quick-custom-name');
      if (quickNameInput) quickNameInput.value = '';
      await refreshDashboard(container);
    } catch (e) {
      showToast('Failed to save', 'error');
      btn.disabled = false;
    }
  });

  // View all → switch to history
  document.getElementById('view-all-btn').addEventListener('click', () => {
    document.querySelector('[data-view="history"]')?.click();
  });

  // Render bar chart
  renderBarChart(document.getElementById('month-chart'), categories, monthCatSum);

  // Render recent (last 8)
  const recent = [...monthExpenses].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 8);
  renderExpenseList(
    document.getElementById('recent-list'),
    recent,
    catMap,
    () => refreshDashboard(container)
  );
}

async function refreshDashboard(container) {
  await renderDashboard(container);
}

// ── Budget alert logic ───────────────────────────────────────────────────────
const ALERT_THRESHOLDS = [50, 75, 90, 100];
const ALERT_STATE_VERSION = 3;

async function checkBudgetAlerts(spent, budget, alertsSeen, previousSpent = null) {
  const pct = (spent / budget) * 100;
  const month = new Date().toISOString().slice(0, 7); // YYYY-MM
  // Version the keys so old monthly markers don't suppress this alert behavior.
  const newlyUnseen = ALERT_THRESHOLDS.filter((threshold) =>
    pct >= threshold && !alertsSeen.includes(`${month}-${threshold}-v${ALERT_STATE_VERSION}`)
  );
  const crossed = previousSpent === null ? [] : ALERT_THRESHOLDS.filter((threshold) =>
    previousSpent < budget * threshold / 100 && spent >= budget * threshold / 100
  );
  const thresholdsToNotify = crossed.length ? crossed : newlyUnseen;

  if (!thresholdsToNotify.length) return;

  // Mark all reached thresholds, but notify only for the highest one. When an
  // expense crosses a threshold, report that crossing even if an older marker
  // says it was already reached before spending later fell below it.
  const thresholdsToMark = new Set([...newlyUnseen, ...crossed]);
  for (const threshold of thresholdsToMark) {
    const key = `${month}-${threshold}-v${ALERT_STATE_VERSION}`;
    if (!alertsSeen.includes(key)) alertsSeen.push(key);
  }
  await setSetting('budgetAlertsSeen', alertsSeen);

  const threshold = Math.max(...thresholdsToNotify);
  const type    = threshold >= 100 ? 'error' : threshold >= 90 ? 'warning' : 'info';
  const emoji   = threshold >= 100 ? '🚨' : threshold >= 90 ? '⚠️' : threshold >= 75 ? '🔶' : '📢';
  const msg     = threshold >= 100
    ? `${emoji} Budget exceeded by ${formatAmount(spent - budget)}. You've spent ${formatAmount(spent)} (${pct.toFixed(0)}% of budget)`
    : `${emoji} ${threshold}% of budget used: ${formatAmountShort(spent)} of ${formatAmountShort(budget)}`;
  showToast(msg, type, 6000);
}
