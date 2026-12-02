const ENDPOINT_GIST_RAW =
  'https://gist.githubusercontent.com/Stevenliulzl/064cf65d40a961961f096059f0e9f02e/raw/wokey-endpoint.json';
const CACHE_KEY = 'wokey_last_dashboard_v2';
const PIN_STORAGE_KEY = 'wokey_web_pin_v1';
const REMEMBER_PREF_KEY = 'wokey_remember_pin_pref_v1';

function getSavedPin() {
  try {
    return (sessionStorage.getItem(PIN_STORAGE_KEY) || localStorage.getItem(PIN_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

function savePin(pin, remember) {
  const clean = String(pin || '').trim();
  try {
    localStorage.setItem(REMEMBER_PREF_KEY, remember ? '1' : '0');
    if (remember) {
      localStorage.setItem(PIN_STORAGE_KEY, clean);
      sessionStorage.removeItem(PIN_STORAGE_KEY);
    } else {
      sessionStorage.setItem(PIN_STORAGE_KEY, clean);
      localStorage.removeItem(PIN_STORAGE_KEY);
    }
  } catch {
    // 忽略隐私模式限制
  }
}

function clearSavedPin() {
  try {
    localStorage.removeItem(PIN_STORAGE_KEY);
    sessionStorage.removeItem(PIN_STORAGE_KEY);
    localStorage.removeItem(CACHE_KEY);
  } catch {
    // 忽略
  }
}

(() => {
  try {
    const u = new URL(window.location.href);
    const p = (u.searchParams.get('pin') || u.searchParams.get('key') || '').trim();
    if (p) {
      savePin(p, true);
      u.searchParams.delete('pin');
      u.searchParams.delete('key');
      window.history.replaceState({}, '', u.toString());
    }
  } catch {
    // 忽略
  }
})();

function isRemoteFixedHost() {
  const h = (window.location.hostname || '').toLowerCase();
  return h.endsWith('.github.io');
}

function loadCachedDashboard() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

const state = {
  currency: localStorage.getItem('wokey_currency') || '',
  theme: localStorage.getItem('wokey_theme') || '',
  autoRefresh: localStorage.getItem('wokey_auto') !== '0',
  layoutMode: localStorage.getItem('wokey_layout_mode') === 'classic' ? 'classic' : 'tabs',
  activeTab: localStorage.getItem('wokey_active_tab') || 'overview',
  chartStyle: localStorage.getItem('wokey_chart_style') === 'bars' ? 'bars' : 'area',
  selectedKeyId: localStorage.getItem('wokey_selected_key_id') || 'all',
  prevSparkExpanded: localStorage.getItem('wokey_spark_open') === '1',
  trendDays: 7,
  topRange: 'month',
  mediaType: 'all',
  model: '',
  status: 'all',
  sortBy: 'time',
  lowCacheOnly: false,
  page: 1,
  selectedTrendDate: '',
  expandedLogId: '',
  loading: false,
  authRequired: false,
  pinProtected: Boolean(getSavedPin()),
  offlineMode: false,
  offlineError: '',
  streamConnected: false,
  lastSig: '',
  lastBalanceUsd: null,
  balanceChangedFlash: false,
  apiBase: '',
  data: null,
  settings: null,
};

let realtimeLoopToken = 0;
let realtimeLoopTimer = null;
let toastTimer = null;
let endpointResolvedAt = 0;

async function resolveApiBase(forceRefresh = false) {
  if (!isRemoteFixedHost()) return '';
  const now = Date.now();
  if (!forceRefresh && state.apiBase && now - endpointResolvedAt < 60000) {
    return state.apiBase;
  }
  const sources = [`${ENDPOINT_GIST_RAW}?t=${now}`, `./api-endpoint.json?t=${now}`];
  for (const src of sources) {
    try {
      const res = await fetch(src, { cache: 'no-store' });
      if (!res.ok) continue;
      const json = await res.json();
      const base = String(json?.apiBase || '').trim().replace(/\/+$/, '');
      if (base.startsWith('https://') || base.startsWith('http://')) {
        state.apiBase = base;
        endpointResolvedAt = now;
        return base;
      }
    } catch {
      // 尝试下一个来源
    }
  }
  return state.apiBase || '';
}

function buildAuthHeaders(extra = {}) {
  const headers = { ...extra };
  const savedPin = getSavedPin();
  if (savedPin) headers['X-Wokey-Pin'] = savedPin;
  return headers;
}

function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

function fmtInt(n) {
  if (!Number.isFinite(n)) return '0';
  return Math.round(n).toLocaleString('en-US');
}

function fmtTokens(n) {
  if (!Number.isFinite(n)) return '0';
  const abs = Math.abs(n);
  if (abs >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(Math.round(n));
}

function fmtDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
  const m = Math.floor(ms / 60000);
  const s = Math.round((ms % 60000) / 1000);
  return `${m}m${s}s`;
}

function fmtShortClock(ms) {
  if (!Number.isFinite(ms)) return '--';
  const d = new Date(ms);
  const p = (x) => String(x).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function fmtFullDateTime(ms) {
  if (!Number.isFinite(ms)) return '--';
  const d = new Date(ms);
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function fmtCompactTime(ms) {
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  const now = new Date();
  const p = (x) => String(x).padStart(2, '0');
  const hhmm = `${p(d.getHours())}:${p(d.getMinutes())}`;
  if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()) {
    return hhmm;
  }
  return `${p(d.getMonth() + 1)}/${p(d.getDate())} ${hhmm}`;
}

function fmtWokeyMoney(usd, currency, cnyRate, compactCost = false) {
  if (usd == null || !Number.isFinite(usd)) return '--';
  const rate = Number.isFinite(cnyRate) && cnyRate > 0 ? cnyRate : 6.9;
  const isCny = currency === 'CNY';
  const val = isCny ? usd * rate : usd;
  const sym = isCny ? '¥' : '$';
  if (compactCost) {
    if (val === 0) return `${sym}0`;
    if (Math.abs(val) < 0.01) return `${sym}${val.toFixed(4)}`;
    if (Math.abs(val) < 0.1) return `${sym}${val.toFixed(3)}`;
    return `${sym}${val.toFixed(2)}`;
  }
  if (Math.abs(val) >= 1000) return `${sym}${val.toLocaleString('en-US', { maximumFractionDigits: 1 })}`;
  return `${sym}${val.toFixed(2)}`;
}

function fmtWokeyExactCost(usd, currency, rate) {
  if (usd == null || !Number.isFinite(usd)) return '--';
  const r = Number.isFinite(rate) && rate > 0 ? rate : 6.9;
  const isCny = currency === 'CNY';
  const v = isCny ? usd * r : usd;
  const sym = isCny ? '¥' : '$';
  if (v === 0) return `${sym}0`;
  if (Math.abs(v) < 0.1) return `${sym}${v.toFixed(6).replace(/0+$/, '').replace(/\.$/, '')}`;
  return `${sym}${v.toFixed(4).replace(/0+$/, '').replace(/\.$/, '')}`;
}

function applyTheme() {
  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const effective = state.theme || (prefersDark ? 'dark' : 'light');
  document.documentElement.setAttribute('data-theme', effective);
}

function setLoadingUi(loading) {
  state.loading = loading;
  const btn = document.getElementById('refreshBtn');
  if (btn) btn.classList.toggle('spinning', loading);
}

function syncChromeUi() {
  const sub = document.getElementById('topbarSub');
  const currBtn = document.getElementById('currencyBtn');
  const autoBtn = document.getElementById('autoBtn');
  const layoutBtn = document.getElementById('layoutBtn');
  const bottomNav = document.getElementById('bottomNav');
  const shell = document.querySelector('.app-shell');

  const snap = state.data?.snapshot;
  const currency = state.currency || snap?.currencyDefault || 'USD';
  if (currBtn) currBtn.textContent = currency === 'CNY' ? '¥ / $' : '$ / ¥';

  if (autoBtn) {
    autoBtn.classList.toggle('active', state.autoRefresh);
    autoBtn.innerHTML = `<span class="live-dot ${state.autoRefresh ? 'pulse' : ''}"></span><span>${state.autoRefresh ? '实时' : '暂停'}</span>`;
  }

  const isClassic = state.layoutMode === 'classic';
  if (layoutBtn) {
    layoutBtn.classList.toggle('active', isClassic);
    layoutBtn.title = isClassic ? '当前：经典一页（点此切回新版三页）' : '当前：新版三页（点此切回经典一页）';
  }

  const showBottomNav = !isClassic && !state.authRequired && Boolean(state.data);
  if (bottomNav) {
    bottomNav.style.display = showBottomNav ? 'grid' : 'none';
    bottomNav.querySelectorAll('.bnav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === state.activeTab);
    });
  }
  if (shell) shell.classList.toggle('has-bottom-nav', showBottomNav);

  if (sub) {
    if (state.authRequired) {
      sub.textContent = '已启用访问密码保护';
    } else if (state.offlineMode) {
      sub.textContent = snap?.updatedAtMs ? `重连中 · 缓存 ${fmtShortClock(snap.updatedAtMs)}` : '电脑离线或隧道重连中';
    } else if (!snap) {
      sub.textContent = '正在连接实时流...';
    } else if (snap.status === 'ok') {
      const prefix = state.autoRefresh ? (state.streamConnected ? '实时更新' : '实时连接中') : '已暂停实时';
      sub.textContent = `${prefix} · ${fmtShortClock(snap.updatedAtMs)}`;
    } else if (snap.status === 'stale') {
      sub.textContent = `缓存模式 · ${fmtShortClock(snap.updatedAtMs)}`;
    } else {
      sub.textContent = '连接异常';
    }
  }
}

function renderLockScreen(errMsg = '') {
  const root = document.getElementById('mainView');
  if (!root) return;
  syncChromeUi();
  const rememberChecked = localStorage.getItem(REMEMBER_PREF_KEY) !== '0';
  root.innerHTML = `
    <div class="card lock-card">
      <div class="brand-icon">W</div>
      <div class="card-title" style="font-size:17px">Wokey 看板已加锁</div>
      <div class="muted">请输入访问密码查看实时余额与调用明细</div>
      ${errMsg ? `<div class="error-box">${esc(errMsg)}</div>` : ''}
      <form id="pinForm" class="lock-form">
        <input id="pinInput" class="text-input" type="password" inputmode="text" autocomplete="current-password" placeholder="输入访问密码" required />
        <label class="remember-row" for="rememberPinChk">
          <input id="rememberPinChk" type="checkbox" ${rememberChecked ? 'checked' : ''} />
          <span>在这台设备上记住密码</span>
        </label>
        <button class="btn btn-primary" type="submit">解锁进入</button>
      </form>
    </div>
  `;
  const form = document.getElementById('pinForm');
  const input = document.getElementById('pinInput');
  const rememberChk = document.getElementById('rememberPinChk');
  input?.focus();
  form?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const pin = (input?.value || '').trim();
    const remember = Boolean(rememberChk?.checked);
    if (!pin) return;
    try {
      const apiBase = await resolveApiBase(false);
      const res = await fetch(`${apiBase}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin, remember }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        renderLockScreen(json?.error || '访问密码错误，请重试');
        return;
      }
      savePin(pin, remember);
      state.pinProtected = true;
      state.authRequired = false;
      showToast(remember ? '解锁成功，已在这台设备上记住密码' : '解锁成功（仅本次会话有效）');
      if (state.autoRefresh) {
        void startRealtimeStream(true);
      } else {
        void loadDashboard(true, false);
      }
    } catch (err) {
      renderLockScreen(err?.message || '网络异常，请稍后重试');
    }
  });
}

function buildBalanceSparklineSvg(points, currency, rate) {
  if (!Array.isArray(points) || points.length < 2) return '';
  const vals = points.map((p) => Number(p.balanceUsd) || 0);
  const minV = Math.min(...vals);
  const maxV = Math.max(...vals);
  const span = Math.max(maxV - minV, 1e-4);
  const w = 280;
  const h = 44;
  const padX = 6;
  const padY = 6;
  const coords = vals.map((v, i) => {
    const x = padX + ((w - padX * 2) * i) / Math.max(1, vals.length - 1);
    const y = h - padY - ((v - minV) / span) * (h - padY * 2);
    return [Number(x.toFixed(1)), Number(y.toFixed(1))];
  });
  const poly = coords.map(([x, y]) => `${x},${y}`).join(' ');
  const last = coords[coords.length - 1];
  const first = coords[0];
  const areaPath = `M${first[0]},${first[1]} ` + coords.slice(1).map(([x, y]) => `L${x},${y}`).join(' ') + ` L${last[0]},${h} L${first[0]},${h} Z`;
  const recentTrail = vals
    .slice(-4)
    .map((v) => fmtWokeyMoney(v, currency, rate, false))
    .join(' → ');

  return `
    <div class="wokey-spark-wrap">
      <svg viewBox="0 0 ${w} ${h}" width="100%" height="44" style="display:block">
        <defs>
          <linearGradient id="wkBalSparkG" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.32"/>
            <stop offset="100%" stop-color="#38bdf8" stop-opacity="0"/>
          </linearGradient>
        </defs>
        <path d="${areaPath}" fill="url(#wkBalSparkG)"></path>
        <polyline points="${poly}" fill="none" stroke="#38bdf8" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"></polyline>
        <circle cx="${last[0]}" cy="${last[1]}" r="3.5" fill="#4ade80"></circle>
      </svg>
      <div class="row-between mono" style="font-size:10.5px;color:var(--text-3)">
        <span>轨迹: ${esc(recentTrail)}</span>
        <span>共 ${points.length} 点</span>
      </div>
    </div>
  `;
}

function buildTrendAreaSvg(points, currency, rate, activeDateKey) {
  if (!points.length) return '<div class="empty-state" style="padding:18px">暂无趋势数据</div>';
  const w = 310;
  const h = 116;
  const padL = 8;
  const padR = 8;
  const padT = 22;
  const padB = 22;
  const vals = points.map((p) => Number(p.costUsd) || 0);
  const maxVal = Math.max(...vals, 1e-6);

  let peakIdx = 0;
  for (let i = 1; i < vals.length; i += 1) {
    if (vals[i] >= vals[peakIdx]) peakIdx = i;
  }

  const coords = points.map((p, i) => {
    const x = padL + ((w - padL - padR) * i) / Math.max(1, points.length - 1);
    const ratio = (Number(p.costUsd) || 0) / maxVal;
    const y = h - padB - ratio * (h - padT - padB);
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)), p };
  });

  // 平滑二次贝塞尔路径
  let linePath = `M${coords[0].x},${coords[0].y}`;
  for (let i = 1; i < coords.length; i += 1) {
    const prev = coords[i - 1];
    const curr = coords[i];
    const midX = Number(((prev.x + curr.x) / 2).toFixed(1));
    linePath += ` C${midX},${prev.y} ${midX},${curr.y} ${curr.x},${curr.y}`;
  }
  const baseY = h - padB;
  const areaPath = `${linePath} L${coords[coords.length - 1].x},${baseY} L${coords[0].x},${baseY} Z`;

  const peak = coords[peakIdx];
  const peakLabel = `峰值 ${fmtWokeyMoney(peak.p.costUsd, currency, rate, true)}`;
  const pillX = Math.max(38, Math.min(w - 38, peak.x));

  // 均匀取最多 5 个 X 轴标签
  const labelIndices = new Set([0, coords.length - 1]);
  if (coords.length >= 4) {
    labelIndices.add(Math.floor((coords.length - 1) / 3));
    labelIndices.add(Math.floor(((coords.length - 1) * 2) / 3));
  }

  const circlesHtml = coords
    .map((c) => {
      const selected = c.p.dateKey === activeDateKey;
      const r = selected ? 4.8 : c.p.costUsd > 0 ? 3.2 : 2;
      return `<g class="wk-area-pt" data-wk-trend-date="${esc(c.p.dateKey)}">
        <circle cx="${c.x}" cy="${c.y}" r="11" fill="transparent"></circle>
        <circle cx="${c.x}" cy="${c.y}" r="${r}" fill="${selected ? '#ec4899' : '#f472b6'}" stroke="${selected ? '#fff' : 'none'}" stroke-width="1.5"></circle>
      </g>`;
    })
    .join('');

  const xLabelsHtml = [...labelIndices]
    .sort((a, b) => a - b)
    .map((idx) => {
      const c = coords[idx];
      const anchor = idx === 0 ? 'start' : idx === coords.length - 1 ? 'end' : 'middle';
      return `<text x="${c.x}" y="${h - 4}" text-anchor="${anchor}" fill="currentColor" opacity="0.58" font-size="9.5" class="mono">${esc(c.p.label)}</text>`;
    })
    .join('');

  return `
    <svg class="wk-area-svg" viewBox="0 0 ${w} ${h}">
      <defs>
        <linearGradient id="wkTrendAreaG" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#ec4899" stop-opacity="0.34"/>
          <stop offset="100%" stop-color="#ec4899" stop-opacity="0.02"/>
        </linearGradient>
      </defs>
      <line x1="${padL}" y1="${padT}" x2="${w - padR}" y2="${padT}" stroke="currentColor" stroke-opacity="0.08" stroke-dasharray="3 3"></line>
      <line x1="${padL}" y1="${(padT + baseY) / 2}" x2="${w - padR}" y2="${(padT + baseY) / 2}" stroke="currentColor" stroke-opacity="0.08" stroke-dasharray="3 3"></line>
      <line x1="${padL}" y1="${baseY}" x2="${w - padR}" y2="${baseY}" stroke="currentColor" stroke-opacity="0.12"></line>
      <path d="${areaPath}" fill="url(#wkTrendAreaG)"></path>
      <path d="${linePath}" fill="none" stroke="#ec4899" stroke-width="2.4" stroke-linecap="round"></path>
      ${
        peak.p.costUsd > 0
          ? `<rect x="${pillX - 36}" y="2" width="72" height="16" rx="6" fill="#ec4899"></rect>
             <text x="${pillX}" y="13" text-anchor="middle" fill="#fff" font-size="9" font-weight="700" class="mono">${esc(peakLabel)}</text>`
          : ''
      }
      ${circlesHtml}
      ${xLabelsHtml}
    </svg>
  `;
}

function buildLogCardHtml(item, currency, rate, showSourceKey) {
  const isOk = item.status === 'succeeded' || item.status === 'success';
  const expanded = state.expandedLogId === item.id;
  const hasBreakdown = Array.isArray(item.billingItems) && item.billingItems.length > 0;
  const ttftStr = item.firstTokenMs != null ? fmtDuration(item.firstTokenMs) : '—';
  const durStr = item.durationMs != null ? fmtDuration(item.durationMs) : '—';
  const costStr = isOk && item.costUsd != null ? fmtWokeyExactCost(item.costUsd, currency, rate) : '--';
  const cacheStr =
    item.cacheHitPercent != null
      ? item.cacheHitPercent < 10 && item.inputTokens >= 4000
        ? '未命中缓存'
        : `缓存命中 ${item.cacheHitPercent}%`
      : '';

  const breakdownHtml =
    expanded && hasBreakdown
      ? `<div class="wk-breakdown">
          <div class="wk-breakdown-head">计费拆解（原币 USD 单价 / 百万 Token）</div>
          ${item.billingItems
            .map(
              (bi) => `<div class="row-between mono" style="font-size:11.5px">
                <span>${esc(bi.label)} (${fmtInt(bi.quantity)})</span>
                <span>${bi.unitPriceUsd != null ? `$${bi.unitPriceUsd}/M · ` : ''}${esc(fmtWokeyExactCost(bi.amountUsd, currency, rate))}</span>
              </div>`,
            )
            .join('')}
        </div>`
      : '';

  const errHtml =
    !isOk && (item.errorCode || item.errorMessage)
      ? `<div class="error-box" style="margin-top:4px">${esc(item.errorCode ? `[${item.errorCode}] ` : '')}${esc(item.errorMessage || '请求失败')}</div>`
      : '';

  const srcBadge =
    showSourceKey && item.sourceKeyName
      ? `<span class="src-tag c${item.sourceKeyColorIdx ?? 0}">${esc(item.sourceKeyName)}</span>`
      : '';
  const hotBadge = item.isHighCost ? '<span class="badge badge-warn">高耗</span>' : '';

  return `<div class="wk-log-card ${isOk ? '' : 'is-error'} ${item.isHighCost ? 'is-high-cost' : ''}">
    <div class="row-between">
      <div class="wk-log-title-left">
        <span class="wk-status-mark ${isOk ? 'ok' : 'fail'}">${isOk ? '✓' : '×'}</span>
        ${hotBadge}
        ${srcBadge}
        <strong class="mono" style="font-size:13px">${esc(item.shortModel)}</strong>
        <span class="badge badge-muted mono">${esc(item.shortId || '--')}</span>
        ${!showSourceKey ? `<span class="muted">${esc(item.apiKeyDisplay || '--')}</span>` : ''}
      </div>
      <button class="wk-cost-btn mono ${hasBreakdown ? 'clickable' : ''} ${item.isHighCost ? 'is-hot' : ''}" data-wk-expand-log="${esc(item.id)}" type="button" ${hasBreakdown ? '' : 'disabled'}>
        <span>${esc(costStr)}</span>
        ${hasBreakdown ? `<span class="wk-caret">${expanded ? '▴' : '▾'}</span>` : ''}
      </button>
    </div>
    <div class="row-between muted" style="font-size:11.5px">
      <span class="mono">${esc(fmtFullDateTime(item.createdAtMs))}</span>
      <span class="mono">首字 ${esc(ttftStr)} / ${esc(durStr)}</span>
    </div>
    <div class="row-wrap muted" style="font-size:11.5px">
      <span>入/出 <strong class="mono" style="color:var(--text)">${fmtInt(item.inputTokens)}/${fmtInt(item.outputTokens)}</strong></span>
      <span>缓存 <strong class="mono" style="color:var(--text)">${fmtInt(item.cacheReadTokens)}/${fmtInt(item.cacheWriteTokens)}</strong></span>
      ${cacheStr ? `<span style="color:${item.cacheHitPercent != null && item.cacheHitPercent < 30 ? 'var(--warn)' : 'var(--ok)'}">${esc(cacheStr)}</span>` : ''}
    </div>
    ${errHtml}
    ${breakdownHtml}
  </div>`;
}

function renderDashboard() {
  const root = document.getElementById('mainView');
  if (!root) return;
  syncChromeUi();

  if (state.authRequired) {
    renderLockScreen();
    return;
  }

  const data = state.data;
  if (!data) {
    root.innerHTML = '<div class="empty-state">正在加载 Wokey 实时额度、趋势与调用明细...</div>';
    return;
  }

  const snap = data.snapshot || {};
  const availableKeys = Array.isArray(data.availableKeys) ? data.availableKeys : [];
  const activeKeyId = data.activeKeyId || snap.keyId || state.selectedKeyId || 'all';
  const currency = state.currency || snap.currencyDefault || 'USD';
  const altCurrency = currency === 'CNY' ? 'USD' : 'CNY';
  const rate = snap.cnyRate || 6.9;
  const tone = snap.tone || 'muted';
  const isAllMode = activeKeyId === 'all';
  const isClassic = state.layoutMode === 'classic';

  const keySwitcherHtml =
    availableKeys.length > 1
      ? `<div class="wk-key-switcher" role="tablist" aria-label="切换 Wokey API Key">
          <button class="wk-key-pill ${isAllMode ? 'active' : ''}" data-wk-key-id="all" type="button" title="汇总查看所有可用 Key 的总消耗与明细">
            <span>★ 全部汇总</span>
          </button>
          ${availableKeys
            .map((item, idx) => {
              const isActive = item.id === activeKeyId;
              const isPaused = item.status === 'paused';
              const dotCls = isPaused ? 'paused' : `c${idx % 4}`;
              const label = item.display || item.maskedKey || item.id;
              return `<button class="wk-key-pill ${isActive ? 'active' : ''} ${isPaused ? 'is-paused' : ''}" data-wk-key-id="${esc(item.id)}" type="button" title="${esc(`${item.maskedKey} (${item.source})`)}">
                <span class="wk-key-dot ${dotCls}"></span>
                <span>${esc(label)}${isPaused ? ' (暂停)' : ''}</span>
              </button>`;
            })
            .join('')}
        </div>`
      : '';

  const bindKeySwitcherEvents = () => {
    root.querySelectorAll('[data-wk-key-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextId = btn.dataset.wkKeyId || '';
        if (!nextId || nextId === activeKeyId) return;
        state.selectedKeyId = nextId;
        localStorage.setItem('wokey_selected_key_id', nextId);
        state.model = '';
        state.page = 1;
        state.expandedLogId = '';
        state.lastSig = '';
        showToast(nextId === 'all' ? '已切换至全部 Key 汇总' : '正在切换 Key...');
        reloadActiveView();
      });
    });
  };

  if (!snap.configured || (snap.balanceUsd == null && snap.error)) {
    root.innerHTML = `
      <div class="card wk-hero-card">
        ${keySwitcherHtml}
        <div class="card-header" style="margin-bottom:0">
          <div class="wokey-title-wrap">
            <span class="wokey-logo">W</span>
            <div class="card-title">Wokey 账户状态</div>
            ${snap.keyLabel ? `<span class="badge badge-muted mono">${esc(snap.keyLabel)}</span>` : ''}
          </div>
          <button id="wkRetryBtn" class="btn btn-sm btn-primary" type="button">重新连接</button>
        </div>
        <div class="error-box">${esc(snap.error || '未检测到 Wokey 账户凭据')}</div>
      </div>
    `;
    bindKeySwitcherEvents();
    root.querySelector('#wkRetryBtn')?.addEventListener('click', () => void loadDashboard(true, false));
    return;
  }

  let statusBadge = '<span class="badge badge-ok"><span class="live-dot pulse"></span>实时</span>';
  if (state.offlineMode) statusBadge = '<span class="badge badge-warn">离线缓存</span>';
  else if (snap.status === 'stale') statusBadge = '<span class="badge badge-warn">缓存</span>';
  else if (snap.status === 'error') statusBadge = '<span class="badge badge-danger">连接异常</span>';

  const reservedChip =
    snap.reservedUsd > 0.0001
      ? `<span class="badge badge-accent" title="请求进行中已预扣，结算后按实扣多退少补">预扣 ${esc(fmtWokeyMoney(snap.reservedUsd, currency, rate, true))}</span>`
      : '';

  const runway = data.runway || {};
  let rightMetaHtml = '';
  if (snap.keyLimitUsd != null && snap.keyLimitRemainingUsd != null && !isAllMode) {
    rightMetaHtml = `<span class="muted">Key 剩 ${esc(fmtWokeyMoney(snap.keyLimitRemainingUsd, currency, rate, false))}/${esc(fmtWokeyMoney(snap.keyLimitUsd, currency, rate, false))}</span>`;
  } else if (runway.estimatedDaysLeft7d != null) {
    const label = runway.basis === '7d' ? `按7日均耗 ≈ 可用 ${runway.estimatedDaysLeft7d} 天` : `按24h ≈ 可用 ${runway.estimatedDaysLeft7d} 天`;
    rightMetaHtml = `<span class="runway-pill">${esc(label)}</span>`;
  }

  const barHtml =
    snap.remainingPercent != null
      ? `<div class="progress-track" title="${esc(snap.remainingBasis === 'key_limit' ? 'Key 额度剩余比例' : '相对近期峰值余额比例')}">
          <div class="progress-fill ${tone === 'danger' ? 'danger' : tone === 'warn' ? 'warn' : 'ok'}" style="width:${Math.max(2, Math.min(100, snap.remainingPercent))}%"></div>
        </div>`
      : '';

  // 上次余额 + 可展开迷你曲线
  let prevBalanceHtml = '';
  if (snap.previousBalanceUsd != null && Number.isFinite(snap.previousBalanceUsd)) {
    const prevStr = fmtWokeyMoney(snap.previousBalanceUsd, currency, rate, false);
    const delta = snap.balanceDeltaUsd;
    let deltaPill = '';
    if (delta != null && Number.isFinite(delta) && Math.abs(delta) > 1e-7) {
      const isUp = delta > 0;
      const absDeltaStr = fmtWokeyMoney(Math.abs(delta), currency, rate, true);
      deltaPill = `<span class="wokey-delta-pill mono ${isUp ? 'up' : 'down'}">${isUp ? '▲ +' : '▼ -'}${esc(absDeltaStr)}</span>`;
    }
    const timeStr = snap.balanceChangedAtMs ? fmtCompactTime(snap.balanceChangedAtMs) : '';
    const hasSpark = Array.isArray(snap.balanceHistory) && snap.balanceHistory.length >= 2;
    const sparkSvg = hasSpark && state.prevSparkExpanded ? buildBalanceSparklineSvg(snap.balanceHistory, currency, rate) : '';

    prevBalanceHtml = `<div class="wokey-prev-box">
      <div id="wkPrevToggle" class="wokey-prev-row" title="点击展开/收起余额变动迷你曲线">
        <div class="wokey-prev-left">
          <span class="wokey-prev-label">上次余额</span>
          <span class="wokey-prev-val mono">${esc(prevStr)}</span>
          ${deltaPill}
        </div>
        <div class="wokey-prev-right mono">
          ${timeStr ? `<span>${esc(timeStr)}</span>` : ''}
          ${hasSpark ? `<span class="wokey-spark-toggle">${state.prevSparkExpanded ? '收起 ▴' : '曲线 ▾'}</span>` : ''}
        </div>
      </div>
      ${sparkSvg}
    </div>`;
  }

  const totalTokens = (snap.inputTokens || 0) + (snap.outputTokens || 0);
  const reqSummaryParts = [];
  if (snap.requestCount != null) reqSummaryParts.push(`${fmtInt(snap.requestCount)} 次`);
  if (totalTokens > 0) reqSummaryParts.push(`${fmtTokens(totalTokens)} tok`);
  if (snap.failedCount > 0) reqSummaryParts.push(`失败 ${fmtInt(snap.failedCount)}`);

  const k = data.kpis || {};
  const heroCardHtml = `
    <section class="card wk-hero-card tone-${tone}">
      ${keySwitcherHtml}
      <div class="row-between">
        <div class="wokey-title-wrap">
          <span class="wokey-logo">W</span>
          <strong style="font-size:14.5px">账户可用余额</strong>
          ${statusBadge}
        </div>
        ${rightMetaHtml}
      </div>

      <div class="wokey-balance-row">
        <div class="wokey-balance-main">
          <span class="wokey-balance-val mono tone-${tone} ${state.balanceChangedFlash ? 'flash-update' : ''}">${esc(fmtWokeyMoney(snap.balanceUsd, currency, rate, false))}</span>
          <span class="wokey-balance-sub mono">≈ ${esc(fmtWokeyMoney(snap.balanceUsd, altCurrency, rate, false))}</span>
          ${reservedChip}
        </div>
      </div>

      ${prevBalanceHtml}
      ${barHtml}

      <div class="wokey-stat-grid">
        <div class="wokey-stat-cell">
          <span class="wokey-stat-label">今日 (UTC)</span>
          <span class="wokey-stat-val mono">${esc(fmtWokeyMoney(k.todayUtcCostUsd, currency, rate, true))}</span>
        </div>
        <div class="wokey-stat-cell">
          <span class="wokey-stat-label">近 7 天花费</span>
          <span class="wokey-stat-val mono">${esc(fmtWokeyMoney(snap.usageWeeklyUsd, currency, rate, true))}</span>
        </div>
        <div class="wokey-stat-cell">
          <span class="wokey-stat-label">本月合计</span>
          <span class="wokey-stat-val mono">${esc(fmtWokeyMoney(k.monthCostUsd ?? snap.usageMonthlyUsd, currency, rate, true))}</span>
        </div>
      </div>

      <div class="wk-hero-foot">
        <span>${esc(data.activeKeyDisplay || snap.keyLabel || '--')}</span>
        <span>${reqSummaryParts.length ? `${esc(reqSummaryParts.join(' · '))} · ` : ''}汇率 ${esc(rate)}</span>
      </div>

      ${state.offlineMode ? `<div class="muted" style="color:var(--warn);font-size:11.5px">电脑当前离线或隧道重连中，暂显示上次缓存（${esc(state.offlineError || '连接超时')}）</div>` : ''}
      ${!state.offlineMode && snap.stale && snap.error ? `<div class="muted" style="color:var(--warn);font-size:11.5px">${esc(snap.error)}</div>` : ''}
    </section>
  `;

  // 多 Key 消费占比卡片（汇总模式且有 >=2 个 Key 时展示）
  const breakdown = Array.isArray(data.keyBreakdown) ? data.keyBreakdown : [];
  const multiKeyShareHtml =
    isAllMode && breakdown.length >= 2
      ? `<section class="card">
          <div class="row-between" style="margin-bottom:8px">
            <span class="card-title">多 Key 本月消费占比</span>
            <span class="muted mono">共 ${breakdown.length} 把活跃</span>
          </div>
          <div class="seg-bar">
            ${breakdown
              .map((kb) => `<div class="seg-piece c${kb.colorIdx}" style="width:${Math.max(4, kb.sharePercent || 0)}%" title="${esc(`${kb.display}: ${kb.sharePercent}%`)}"></div>`)
              .join('')}
          </div>
          <div class="seg-legend">
            ${breakdown
              .map(
                (kb) => `<span><span class="wk-key-dot c${kb.colorIdx}" style="display:inline-block;margin-right:4px"></span>${esc(kb.display)} <strong class="mono" style="color:var(--text)">${kb.sharePercent}% (${esc(fmtWokeyMoney(kb.monthCostUsd, currency, rate, true))})</strong></span>`,
              )
              .join('')}
          </div>
        </section>`
      : '';

  // 缓存省钱正反馈横幅
  const cs = data.cacheSavings || {};
  const cacheBannerHtml =
    cs.hitPercent != null || (cs.savedUsd || 0) > 0
      ? `<section class="save-banner">
          <div>
            <div style="font-size:12.5px;font-weight:700;color:var(--text)">
              缓存命中率 ${cs.hitPercent != null ? `${cs.hitPercent}%` : '--'}
              ${cs.hitPercent >= 75 ? ' · 效率极佳' : cs.hitPercent >= 40 ? ' · 表现良好' : ' · 可优化上下文复用'}
            </div>
            <div class="muted" style="margin-top:2px">本月 Prompt Cache 预计为你省下</div>
          </div>
          <div class="save-val mono">+${esc(fmtWokeyMoney(cs.savedUsd || 0, currency, rate, true))}</div>
        </section>`
      : '';

  // 四宫格 KPI
  const kpiGridHtml = `
    <section class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">今日消费 (UTC)</div>
        <div class="kpi-value mono">${esc(fmtWokeyMoney(k.todayUtcCostUsd, currency, rate, true))}</div>
        <div class="kpi-foot">北京时间 8:00 换日</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">本月消费</div>
        <div class="kpi-value mono">${esc(fmtWokeyMoney(k.monthCostUsd, currency, rate, true))}</div>
        <div class="kpi-foot">近 24h ${esc(fmtWokeyMoney(snap.usageDailyUsd, currency, rate, true))}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">本月调用</div>
        <div class="kpi-value mono">${fmtInt(k.monthRequests)}</div>
        <div class="kpi-foot">成功 ${fmtInt(k.monthSucceeded)} · 失败 ${fmtInt(k.monthFailed)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">本月 Tokens</div>
        <div class="kpi-value mono">${fmtTokens(k.monthTokens)}</div>
        <div class="kpi-foot">今日 ${fmtTokens(k.todayUtcTokens)} (${fmtInt(k.todayUtcRequests)} 次)</div>
      </div>
    </section>
  `;

  // 概览页最新 3 条调用速览
  const recentPreview = Array.isArray(data.recentPreview) ? data.recentPreview : [];
  const recentPreviewHtml = `
    <section class="card">
      <div class="card-header">
        <div class="card-title">最新调用速览</div>
        <button id="wkJumpLogsBtn" class="btn btn-sm" type="button">查看全部 (${fmtInt(data.logs?.counts?.all || 0)}) ›</button>
      </div>
      ${
        recentPreview.length
          ? `<div class="wk-log-list">${recentPreview.map((r) => buildLogCardHtml(r, currency, rate, isAllMode)).join('')}</div>`
          : '<div class="empty-state" style="padding:16px">暂无最新调用记录</div>'
      }
    </section>
  `;

  // 趋势图卡片（平滑面积图 / 柱状图一键切换）
  const trend = data.trend || { days: 7, totals: {}, points: [] };
  const tTotals = trend.totals || {};
  const tPoints = trend.points || [];
  const maxCost = Math.max(tTotals.maxCostUsd || 0, 1e-6);
  const maxReq = Math.max(tTotals.maxRequests || 0, 1);
  const maxTok = Math.max(tTotals.maxTokens || 0, 1);
  const activePoint =
    tPoints.find((p) => p.dateKey === state.selectedTrendDate) ||
    [...tPoints].reverse().find((p) => p.requests > 0 || p.costUsd > 0) ||
    tPoints[tPoints.length - 1] ||
    null;

  const trendBarsHtml = tPoints
    .map((p) => {
      const hCost = p.costUsd > 0 ? Math.max(6, Math.round((p.costUsd / maxCost) * 100)) : 0;
      const hReq = p.requests > 0 ? Math.max(6, Math.round((p.requests / maxReq) * 100)) : 0;
      const hTok = p.tokens > 0 ? Math.max(6, Math.round((p.tokens / maxTok) * 100)) : 0;
      const selected = activePoint && activePoint.dateKey === p.dateKey;
      return `<button class="wk-bar-group ${selected ? 'selected' : ''}" data-wk-trend-date="${esc(p.dateKey)}" type="button">
        <div class="wk-bars-pair">
          <span class="wk-bar cost" style="height:${hCost}%"></span>
          <span class="wk-bar req" style="height:${hReq}%"></span>
          <span class="wk-bar tok" style="height:${hTok}%"></span>
        </div>
        <span class="wk-bar-label">${esc(p.label)}</span>
      </button>`;
    })
    .join('');

  const trendChartBodyHtml =
    state.chartStyle === 'area'
      ? buildTrendAreaSvg(tPoints, currency, rate, activePoint?.dateKey || '')
      : `<div class="wk-chart-scroll"><div class="wk-chart-bars ${trend.days === 30 ? 'is-30d' : ''}">${trendBarsHtml}</div></div>`;

  const trendCardHtml = `
    <section class="card">
      <div class="card-header">
        <div>
          <div class="card-title">用量趋势</div>
          <div class="card-sub">近 ${trend.days} 天合计 · 按 UTC 日</div>
        </div>
        <div class="row-wrap" style="gap:5px">
          <button class="pill ${state.chartStyle === 'area' ? 'active' : ''}" data-wk-chart-style="area" type="button">曲线</button>
          <button class="pill ${state.chartStyle === 'bars' ? 'active' : ''}" data-wk-chart-style="bars" type="button">柱图</button>
          <button class="pill ${state.trendDays === 7 ? 'active' : ''}" data-wk-trend-days="7" type="button">7天</button>
          <button class="pill ${state.trendDays === 30 ? 'active' : ''}" data-wk-trend-days="30" type="button">30天</button>
        </div>
      </div>
      <div class="wk-legend-row">
        <span class="wk-legend-item"><i class="wk-dot cost"></i>消费 <strong class="mono">${esc(fmtWokeyMoney(tTotals.costUsd, currency, rate, true))}</strong></span>
        <span class="wk-legend-item"><i class="wk-dot req"></i>调用 <strong class="mono">${fmtInt(tTotals.requests)}</strong></span>
        <span class="wk-legend-item"><i class="wk-dot tok"></i>Token <strong class="mono">${fmtTokens(tTotals.tokens)}</strong></span>
      </div>
      ${trendChartBodyHtml}
      ${
        activePoint
          ? `<div class="wk-chart-tip mono">
              <span>${esc(activePoint.dateKey)} (UTC)</span>
              <span>消费 ${esc(fmtWokeyMoney(activePoint.costUsd, currency, rate, true))} · 调用 ${fmtInt(activePoint.requests)} 次 · Token ${fmtTokens(activePoint.tokens)}</span>
            </div>`
          : ''
      }
    </section>
  `;

  // Bark 消费哨兵状态卡
  const cfgSet = data.settings || state.settings || { lowBalanceAlertUsd: 1, highCostAlertUsd: 0.3, barkSentinelEnabled: true };
  const sentinelCardHtml = `
    <section class="sentinel-card">
      <div class="row-between">
        <strong style="font-size:13px;color:var(--warn)">Bark 消费哨兵（关 AGY 也常驻）</strong>
        <div class="row-wrap" style="gap:6px">
          <span class="badge ${cfgSet.barkSentinelEnabled ? 'badge-warn' : 'badge-muted'}">${cfgSet.barkSentinelEnabled ? '守护中' : '已关闭'}</span>
          <button id="wkOpenSentinelSetBtn" class="btn btn-sm" type="button">调整</button>
        </div>
      </div>
      <div class="muted" style="line-height:1.55">
        • 余额低于 <strong class="mono" style="color:var(--text)">${esc(fmtWokeyMoney(cfgSet.lowBalanceAlertUsd, currency, rate, false))}</strong> 自动推送充值提醒<br/>
        • 单次调用高于 <strong class="mono" style="color:var(--text)">${esc(fmtWokeyMoney(cfgSet.highCostAlertUsd, currency, rate, true))}</strong> 即时推送高耗预警
      </div>
    </section>
  `;

  // 模型用量排行
  const topItems = data.topModels?.items || [];
  const topHtml = topItems.length
    ? `<div class="wk-top-list">
        ${topItems
          .map((m) => {
            const pct = Math.max(0, Math.min(100, m.sharePercent || 0));
            const cacheStr = m.cacheHitPercent != null ? `缓存命中 ${m.cacheHitPercent}%` : '无缓存数据';
            return `<div class="wk-top-item">
              <div class="row-between">
                <strong class="mono" style="font-size:12.5px;word-break:break-all">${esc(m.modelId)}</strong>
                <span class="muted" style="flex-shrink:0">${esc(cacheStr)}</span>
              </div>
              <div class="wk-top-bar-row">
                <div class="progress-track wk-teal-track">
                  <div class="progress-fill wk-teal-fill" style="width:${Math.max(3, pct)}%"></div>
                </div>
                <span class="mono wk-top-val">${esc(fmtWokeyMoney(m.costUsd, currency, rate, true))} · ${pct}%</span>
              </div>
              <div class="row-wrap muted" style="font-size:11.5px">
                <span>${fmtInt(m.requests)} 次调用</span>
                <span>${fmtTokens(m.tokens)} tok</span>
              </div>
            </div>`;
          })
          .join('')}
      </div>`
    : '<div class="empty-state" style="padding:18px 8px">当前时间范围暂无模型消费记录。</div>';

  const topModelsCardHtml = `
    <section class="card">
      <div class="card-header">
        <div>
          <div class="card-title">模型用量与缓存效率</div>
          <div class="card-sub">${state.topRange === '24h' ? '按近 24 小时消费占比' : '按本月消费占比'}</div>
        </div>
        <div class="row-wrap" style="gap:5px">
          <button class="pill ${state.topRange === 'month' ? 'active' : ''}" data-wk-top-range="month" type="button">本月</button>
          <button class="pill ${state.topRange === '24h' ? 'active' : ''}" data-wk-top-range="24h" type="button">24小时</button>
        </div>
      </div>
      ${topHtml}
    </section>
  `;

  // 调用记录明细卡（支持按最贵排序、仅看低缓存、来源 Key 标签）
  const logs = data.logs || { counts: { all: 0, image: 0, video: 0, lowCache: 0 }, availableModels: [], items: [], page: 1, totalPages: 1, total: 0 };
  const modelOptions = ['<option value="">全部模型</option>']
    .concat(
      (logs.availableModels || []).map(
        (m) => `<option value="${esc(m)}" ${state.model === m ? 'selected' : ''}>${esc(m)}</option>`,
      ),
    )
    .join('');

  const logItemsHtml = (logs.items || []).length
    ? `<div class="wk-log-list">${logs.items.map((item) => buildLogCardHtml(item, currency, rate, isAllMode)).join('')}</div>`
    : '<div class="empty-state" style="padding:20px 8px">当前筛选条件下暂无调用记录。</div>';

  const logsCardHtml = `
    <section class="card">
      <div class="card-header">
        <div class="card-title">调用记录明细</div>
        <div class="card-sub">点击费用可展开计费拆解</div>
      </div>
      <div class="filter-bar" style="margin-bottom:10px">
        <div class="pill-row">
          <button class="pill ${state.sortBy === 'time' ? 'active' : ''}" data-wk-sort="time" type="button">按最新时间</button>
          <button class="pill ${state.sortBy === 'cost' ? 'active' : ''}" data-wk-sort="cost" type="button">按最贵排序 ↓</button>
          <button class="pill ${state.lowCacheOnly ? 'active' : ''}" id="wkLowCacheBtn" type="button">仅看低缓存 (${fmtInt(logs.counts?.lowCache || 0)})</button>
          <button class="pill ${state.mediaType === 'image' ? 'active' : ''}" data-wk-media="image" type="button">图片 (${fmtInt(logs.counts?.image || 0)})</button>
          <button class="pill ${state.mediaType === 'video' ? 'active' : ''}" data-wk-media="video" type="button">视频 (${fmtInt(logs.counts?.video || 0)})</button>
        </div>
        <div class="input-row">
          <select id="wkModelSelect" class="select-input">${modelOptions}</select>
          <select id="wkStatusSelect" class="select-input" style="max-width:116px">
            <option value="all" ${state.status === 'all' ? 'selected' : ''}>全部状态</option>
            <option value="succeeded" ${state.status === 'succeeded' ? 'selected' : ''}>仅成功</option>
            <option value="failed" ${state.status === 'failed' ? 'selected' : ''}>仅失败</option>
          </select>
        </div>
      </div>
      ${logItemsHtml}
      <div class="pager" style="margin-top:10px">
        <button id="wkPrevBtn" class="btn btn-sm" ${logs.page <= 1 ? 'disabled' : ''} type="button">上一页</button>
        <span class="muted">第 ${logs.page} / ${logs.totalPages} 页 (共 ${fmtInt(logs.total)} 条)</span>
        <button id="wkNextBtn" class="btn btn-sm" ${logs.page >= logs.totalPages ? 'disabled' : ''} type="button">下一页</button>
      </div>
    </section>
  `;

  const footerHtml = `
    <div class="footer-note">
      <span>独立 Wokey 实时看板 · 已缓存 ${fmtInt(data.cachedRecordCount || 0)} 条明细 · ${isClassic ? '经典一页模式' : '新版三页模式'}</span>
    </div>
  `;

  // 按当前布局模式组装视图
  if (isClassic) {
    root.innerHTML = [
      heroCardHtml,
      multiKeyShareHtml,
      cacheBannerHtml,
      kpiGridHtml,
      trendCardHtml,
      sentinelCardHtml,
      topModelsCardHtml,
      logsCardHtml,
      footerHtml,
    ].join('');
  } else if (state.activeTab === 'analytics') {
    root.innerHTML = [
      keySwitcherHtml ? `<div class="card" style="padding:10px 12px">${keySwitcherHtml}</div>` : '',
      kpiGridHtml,
      trendCardHtml,
      sentinelCardHtml,
      topModelsCardHtml,
      footerHtml,
    ].join('');
  } else if (state.activeTab === 'logs') {
    root.innerHTML = [
      keySwitcherHtml ? `<div class="card" style="padding:10px 12px">${keySwitcherHtml}</div>` : '',
      logsCardHtml,
      footerHtml,
    ].join('');
  } else {
    // 默认 overview 概览一屏
    root.innerHTML = [
      heroCardHtml,
      multiKeyShareHtml,
      cacheBannerHtml,
      recentPreviewHtml,
      footerHtml,
    ].join('');
  }

  // 事件绑定
  bindKeySwitcherEvents();

  root.querySelector('#wkPrevToggle')?.addEventListener('click', () => {
    state.prevSparkExpanded = !state.prevSparkExpanded;
    localStorage.setItem('wokey_spark_open', state.prevSparkExpanded ? '1' : '0');
    renderDashboard();
  });

  root.querySelector('#wkJumpLogsBtn')?.addEventListener('click', () => {
    state.activeTab = 'logs';
    localStorage.setItem('wokey_active_tab', 'logs');
    renderDashboard();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  root.querySelector('#wkOpenSentinelSetBtn')?.addEventListener('click', () => {
    void openSettingsDrawer();
  });

  root.querySelectorAll('[data-wk-chart-style]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.chartStyle = btn.dataset.wkChartStyle === 'bars' ? 'bars' : 'area';
      localStorage.setItem('wokey_chart_style', state.chartStyle);
      renderDashboard();
    });
  });

  root.querySelectorAll('[data-wk-trend-days]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.trendDays = Number(btn.dataset.wkTrendDays) === 30 ? 30 : 7;
      state.selectedTrendDate = '';
      reloadActiveView();
    });
  });

  root.querySelectorAll('[data-wk-trend-date]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedTrendDate = btn.dataset.wkTrendDate || '';
      renderDashboard();
    });
  });

  root.querySelectorAll('[data-wk-top-range]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.topRange = btn.dataset.wkTopRange === '24h' ? '24h' : 'month';
      reloadActiveView();
    });
  });

  root.querySelectorAll('[data-wk-sort]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.sortBy = btn.dataset.wkSort === 'cost' ? 'cost' : 'time';
      state.page = 1;
      reloadActiveView();
    });
  });

  root.querySelector('#wkLowCacheBtn')?.addEventListener('click', () => {
    state.lowCacheOnly = !state.lowCacheOnly;
    state.page = 1;
    reloadActiveView();
  });

  root.querySelectorAll('[data-wk-media]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = btn.dataset.wkMedia || 'all';
      state.mediaType = state.mediaType === m ? 'all' : m;
      state.page = 1;
      reloadActiveView();
    });
  });

  const modelSel = root.querySelector('#wkModelSelect');
  modelSel?.addEventListener('change', () => {
    state.model = modelSel.value;
    state.page = 1;
    reloadActiveView();
  });

  const statusSel = root.querySelector('#wkStatusSelect');
  statusSel?.addEventListener('change', () => {
    state.status = statusSel.value;
    state.page = 1;
    reloadActiveView();
  });

  root.querySelectorAll('[data-wk-expand-log]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.wkExpandLog;
      state.expandedLogId = state.expandedLogId === id ? '' : id;
      renderDashboard();
    });
  });

  root.querySelector('#wkPrevBtn')?.addEventListener('click', () => {
    if (state.page > 1) {
      state.page -= 1;
      reloadActiveView();
    }
  });

  root.querySelector('#wkNextBtn')?.addEventListener('click', () => {
    if (logs.page < logs.totalPages) {
      state.page += 1;
      reloadActiveView();
    }
  });
}

// ===== 手机端快捷设置抽屉 =====
async function openSettingsDrawer() {
  const backdrop = document.getElementById('settingsBackdrop');
  const body = document.getElementById('settingsBody');
  if (!backdrop || !body) return;
  backdrop.classList.add('open');
  backdrop.setAttribute('aria-hidden', 'false');

  if (!state.authRequired && !state.settings) {
    try {
      const apiBase = await resolveApiBase(false);
      const res = await fetch(`${apiBase}/api/settings`, { headers: buildAuthHeaders(), cache: 'no-store' });
      if (res.ok) {
        const j = await res.json();
        if (j?.settings) state.settings = j.settings;
      }
    } catch {
      // 回退当前数据里的设置
    }
  }

  const s = state.settings || state.data?.settings || {
    cnyRate: state.data?.snapshot?.cnyRate || 6.9,
    lowBalanceAlertUsd: 1,
    highCostAlertUsd: 0.3,
    barkSentinelEnabled: true,
  };

  body.innerHTML = `
    <div class="set-group">
      <div class="set-row">
        <div>
          <div class="set-label">页面视图版本</div>
          <div class="set-desc">随时切换新版三 Tab 或保留的经典一页</div>
        </div>
        <div class="seg-switch">
          <button class="seg-opt ${state.layoutMode === 'tabs' ? 'active' : ''}" data-set-layout="tabs" type="button">新版三页</button>
          <button class="seg-opt ${state.layoutMode === 'classic' ? 'active' : ''}" data-set-layout="classic" type="button">经典一页</button>
        </div>
      </div>

      <div class="set-row">
        <div>
          <div class="set-label">界面主题</div>
          <div class="set-desc">深色护眼或浅色简洁</div>
        </div>
        <div class="seg-switch">
          <button class="seg-opt ${state.theme === 'dark' ? 'active' : ''}" data-set-theme="dark" type="button">深色</button>
          <button class="seg-opt ${state.theme === 'light' ? 'active' : ''}" data-set-theme="light" type="button">浅色</button>
          <button class="seg-opt ${!state.theme ? 'active' : ''}" data-set-theme="" type="button">自动</button>
        </div>
      </div>
    </div>

    ${
      !state.authRequired
        ? `<div class="set-group">
            <div class="set-row">
              <div>
                <div class="set-label">Bark 消费哨兵</div>
                <div class="set-desc">关闭 AGY 后仍后台巡检低余额与高耗</div>
              </div>
              <label class="toggle-switch">
                <input id="setSentinelChk" type="checkbox" ${s.barkSentinelEnabled !== false ? 'checked' : ''} />
                <span class="toggle-slider"></span>
              </label>
            </div>

            <div class="set-row">
              <div>
                <div class="set-label">低余额警戒线 (USD)</div>
                <div class="set-desc">低于该值时自动发 Bark 充值提醒</div>
              </div>
              <input id="setLowBalInput" class="set-num-input mono" type="number" step="0.1" min="0" value="${esc(s.lowBalanceAlertUsd)}" />
            </div>

            <div class="set-row">
              <div>
                <div class="set-label">单次高耗预警线 (USD)</div>
                <div class="set-desc">单次调用高于该值高亮并推 Bark</div>
              </div>
              <input id="setHighCostInput" class="set-num-input mono" type="number" step="0.05" min="0" value="${esc(s.highCostAlertUsd)}" />
            </div>

            <div class="set-row">
              <div>
                <div class="set-label">美元汇率 (USD → CNY)</div>
                <div class="set-desc">用于所有人民币折算显示</div>
              </div>
              <input id="setRateInput" class="set-num-input mono" type="number" step="0.05" min="1" value="${esc(s.cnyRate)}" />
            </div>

            <button id="saveSettingsBtn" class="btn btn-primary" type="button">保存参数并立即生效</button>
          </div>`
        : ''
    }

    ${
      state.pinProtected
        ? `<div class="row-between" style="padding:2px 2px">
            <span class="muted">本机已开启访问密码保护</span>
            <button id="drawerLogoutBtn" class="lock-out-btn" type="button">锁定并清除记住的密码</button>
          </div>`
        : ''
    }
  `;

  body.querySelectorAll('[data-set-layout]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.layoutMode = btn.dataset.setLayout === 'classic' ? 'classic' : 'tabs';
      localStorage.setItem('wokey_layout_mode', state.layoutMode);
      renderDashboard();
      void openSettingsDrawer();
      showToast(state.layoutMode === 'classic' ? '已切换为经典一页视图' : '已切换为新版三页视图');
    });
  });

  body.querySelectorAll('[data-set-theme]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.theme = btn.dataset.setTheme || '';
      if (state.theme) localStorage.setItem('wokey_theme', state.theme);
      else localStorage.removeItem('wokey_theme');
      applyTheme();
      void openSettingsDrawer();
    });
  });

  body.querySelector('#saveSettingsBtn')?.addEventListener('click', async () => {
    const patch = {
      barkSentinelEnabled: Boolean(document.getElementById('setSentinelChk')?.checked),
      lowBalanceAlertUsd: Number(document.getElementById('setLowBalInput')?.value),
      highCostAlertUsd: Number(document.getElementById('setHighCostInput')?.value),
      cnyRate: Number(document.getElementById('setRateInput')?.value),
    };
    try {
      const apiBase = await resolveApiBase(false);
      const res = await fetch(`${apiBase}/api/settings`, {
        method: 'POST',
        headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(patch),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      state.settings = json.settings;
      state.lastSig = '';
      closeSettingsDrawer();
      showToast('设置已保存并立即生效');
      reloadActiveView();
    } catch (err) {
      showToast(`保存失败: ${err?.message || '网络异常'}`);
    }
  });

  body.querySelector('#drawerLogoutBtn')?.addEventListener('click', async () => {
    closeSettingsDrawer();
    stopRealtimeStream();
    clearSavedPin();
    state.data = null;
    state.authRequired = true;
    try {
      const apiBase = await resolveApiBase(false);
      await fetch(`${apiBase}/api/auth/logout`, { method: 'POST' });
    } catch {
      // 忽略
    }
    showToast('已锁定并清除记住的密码');
    renderLockScreen();
  });
}

function closeSettingsDrawer() {
  const backdrop = document.getElementById('settingsBackdrop');
  if (!backdrop) return;
  backdrop.classList.remove('open');
  backdrop.setAttribute('aria-hidden', 'true');
}

function buildQueryParams(force = false) {
  const params = new URLSearchParams({
    trendDays: String(state.trendDays),
    topRange: state.topRange,
    mediaType: state.mediaType,
    status: state.status,
    sortBy: state.sortBy,
    page: String(state.page),
    pageSize: '20',
  });
  if (state.selectedKeyId) params.set('keyId', state.selectedKeyId);
  if (state.model) params.set('model', state.model);
  if (state.lowCacheOnly) params.set('lowCacheOnly', '1');
  if (force) params.set('force', '1');
  return params;
}

function applyDashboardPayload(json) {
  if (json?.sig) state.lastSig = json.sig;
  if (json?.settings) state.settings = json.settings;
  const nextBal = json?.snapshot?.balanceUsd ?? null;
  state.balanceChangedFlash =
    state.lastBalanceUsd != null && nextBal != null && Math.abs(nextBal - state.lastBalanceUsd) > 1e-7;
  if (nextBal != null) state.lastBalanceUsd = nextBal;

  state.authRequired = false;
  state.offlineMode = false;
  state.offlineError = '';
  state.streamConnected = true;
  state.data = json;
  try {
    if (!state.pinProtected || localStorage.getItem(PIN_STORAGE_KEY)) {
      localStorage.setItem(CACHE_KEY, JSON.stringify(json));
    }
  } catch {
    // 忽略存储超限
  }
  renderDashboard();
  state.balanceChangedFlash = false;
}

function stopRealtimeStream() {
  realtimeLoopToken += 1;
  clearTimeout(realtimeLoopTimer);
  realtimeLoopTimer = null;
  state.streamConnected = false;
}

function reloadActiveView() {
  state.lastSig = '';
  if (state.autoRefresh && !state.authRequired && document.visibilityState === 'visible') {
    void startRealtimeStream(true);
  } else {
    void loadDashboard(false, false);
  }
}

async function startRealtimeStream(immediate = true) {
  stopRealtimeStream();
  if (!state.autoRefresh || state.authRequired || document.visibilityState !== 'visible') {
    syncChromeUi();
    return;
  }

  const myToken = realtimeLoopToken;
  const tickLoop = async (isFirst) => {
    if (myToken !== realtimeLoopToken || !state.autoRefresh || state.authRequired || document.visibilityState !== 'visible') {
      return;
    }
    const useSilent = !isFirst || Boolean(state.data);
    const ok = await loadDashboard(true, useSilent, !isFirst && Boolean(state.lastSig));
    if (myToken !== realtimeLoopToken || !state.autoRefresh || state.authRequired || document.visibilityState !== 'visible') {
      return;
    }
    realtimeLoopTimer = setTimeout(() => {
      void tickLoop(false);
    }, ok ? 2000 : 3000);
  };

  if (immediate) {
    void tickLoop(true);
  } else {
    realtimeLoopTimer = setTimeout(() => {
      void tickLoop(false);
    }, 2000);
  }
}

let inFlight = false;
async function loadDashboard(force = false, silent = false, useDiff = false) {
  if (inFlight) return true;
  inFlight = true;
  if (!silent) setLoadingUi(true);
  try {
    const params = buildQueryParams(force);
    if (useDiff && state.lastSig) params.set('since', state.lastSig);

    const doFetch = async (forceEndpointRefresh) => {
      const apiBase = await resolveApiBase(forceEndpointRefresh);
      if (isRemoteFixedHost() && !apiBase) {
        throw new Error('暂未获取到最新后端隧道地址');
      }
      return fetch(`${apiBase}/api/wokey/dashboard?${params.toString()}`, {
        cache: 'no-store',
        headers: buildAuthHeaders(),
      });
    };

    let res;
    try {
      res = await doFetch(false);
    } catch (firstErr) {
      if (isRemoteFixedHost()) {
        res = await doFetch(true);
      } else {
        throw firstErr;
      }
    }

    if (res.status === 401) {
      stopRealtimeStream();
      clearSavedPin();
      state.data = null;
      state.lastSig = '';
      state.pinProtected = true;
      state.authRequired = true;
      renderLockScreen();
      return false;
    }
    const json = await res.json();
    if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);

    if (json?.unchanged) {
      state.streamConnected = true;
      state.offlineMode = false;
      state.offlineError = '';
      if (state.data?.snapshot && json.updatedAtMs) {
        state.data.snapshot.updatedAtMs = json.updatedAtMs;
      }
      syncChromeUi();
      return true;
    }

    applyDashboardPayload(json);
    if (force && !silent) showToast('Wokey 数据已更新');
    return true;
  } catch (err) {
    state.streamConnected = false;
    state.offlineMode = true;
    state.offlineError = err?.message || '网络异常';
    if (!silent) showToast(`刷新失败: ${state.offlineError}`);
    if (!state.data && (!state.pinProtected || localStorage.getItem(PIN_STORAGE_KEY))) {
      state.data = loadCachedDashboard();
    }
    if (state.data) {
      renderDashboard();
    } else {
      const root = document.getElementById('mainView');
      if (root) {
        root.innerHTML = `<div class="card"><div class="error-box">暂未连上本机看板服务（正在自动重连）：${esc(state.offlineError)}</div></div>`;
      }
    }
    return false;
  } finally {
    inFlight = false;
    if (!silent) setLoadingUi(false);
  }
}

document.getElementById('currencyBtn')?.addEventListener('click', () => {
  const cur = state.currency || state.data?.snapshot?.currencyDefault || 'USD';
  state.currency = cur === 'CNY' ? 'USD' : 'CNY';
  localStorage.setItem('wokey_currency', state.currency);
  renderDashboard();
  showToast(state.currency === 'CNY' ? '已切换为人民币 (¥)' : '已切换为美元 ($)');
});

document.getElementById('autoBtn')?.addEventListener('click', () => {
  state.autoRefresh = !state.autoRefresh;
  localStorage.setItem('wokey_auto', state.autoRefresh ? '1' : '0');
  if (state.autoRefresh) {
    void startRealtimeStream(true);
    showToast('已开启实时更新');
  } else {
    stopRealtimeStream();
    syncChromeUi();
    showToast('已暂停实时更新');
  }
});

document.getElementById('layoutBtn')?.addEventListener('click', () => {
  state.layoutMode = state.layoutMode === 'classic' ? 'tabs' : 'classic';
  localStorage.setItem('wokey_layout_mode', state.layoutMode);
  renderDashboard();
  window.scrollTo({ top: 0, behavior: 'smooth' });
  showToast(state.layoutMode === 'classic' ? '已切回经典一页版本' : '已切换至新版三页版本');
});

document.getElementById('settingsBtn')?.addEventListener('click', () => {
  void openSettingsDrawer();
});

document.getElementById('closeSettingsBtn')?.addEventListener('click', closeSettingsDrawer);
document.getElementById('settingsBackdrop')?.addEventListener('click', (ev) => {
  if (ev.target === ev.currentTarget) closeSettingsDrawer();
});

document.getElementById('refreshBtn')?.addEventListener('click', () => {
  void loadDashboard(true, false);
});

document.querySelectorAll('#bottomNav .bnav-item').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tab = btn.dataset.tab || 'overview';
    if (tab === state.activeTab) return;
    state.activeTab = tab;
    localStorage.setItem('wokey_active_tab', tab);
    renderDashboard();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    if (state.autoRefresh && !state.authRequired) {
      void startRealtimeStream(true);
    }
  } else {
    stopRealtimeStream();
  }
});

applyTheme();
syncChromeUi();
if (state.autoRefresh) {
  void startRealtimeStream(true);
} else {
  void loadDashboard(true, false);
}
