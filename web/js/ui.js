import { analyzeFiles, decodeHashPayload } from './parser.js';

const dropzone = document.getElementById('dropzone');
const fileInput = document.getElementById('fileInput');
const resetBtn = document.getElementById('resetBtn');
const errorBanner = document.getElementById('errorBanner');
const resultsEl = document.getElementById('results');
const summaryGrid = document.getElementById('summaryGrid');

const insightsSection = document.getElementById('insightsSection');
const insightsList = document.getElementById('insightsList');
const copyReportBtn = document.getElementById('copyReportBtn');

const powerSection = document.getElementById('powerSection');
const sessionSelect = document.getElementById('sessionSelect');
const powerMeta = document.getElementById('powerMeta');
const powerList = document.getElementById('powerList');

const jetsamSection = document.getElementById('jetsamSection');
const jetsamSub = document.getElementById('jetsamSub');
const jetsamList = document.getElementById('jetsamList');
const filterBtns = document.querySelectorAll('.filter-btn');

const cpuSection = document.getElementById('cpuSection');
const cpuList = document.getElementById('cpuList');

const STORAGE_KEY = 'ios_debug_collected_files_v1';

let collectedFiles = [];
let currentAnalysis = null;
let selectedSessionIdx = 0;
let jetsamFilter = 'all';

function loadStoredFiles() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveStoredFiles(files) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(files));
  } catch {
    // Ignore quota errors for very large files; keep in memory
  }
}

function mergeEntries(newEntries) {
  const existing = collectedFiles.length > 0 ? collectedFiles : loadStoredFiles();
  const map = new Map();
  for (const f of existing) {
    const sig = `${f.name}::${f.text.length}::${f.text.slice(0, 80)}`;
    map.set(sig, f);
  }
  for (const f of newEntries) {
    const sig = `${f.name}::${f.text.length}::${f.text.slice(0, 80)}`;
    map.set(sig, f);
  }
  collectedFiles = Array.from(map.values());
  saveStoredFiles(collectedFiles);
  currentAnalysis = analyzeFiles(collectedFiles);
  selectedSessionIdx = 0;
  renderAll();
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

function formatBytes(bytes) {
  if (!bytes) return '0 KB';
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

function formatDuration(sec) {
  if (!sec) return '0s';
  if (sec < 60) return `${Math.round(sec)}s`;
  const min = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  if (min < 60) return rem ? `${min}p ${rem}s` : `${min}p`;
  const hr = Math.floor(min / 60);
  const remMin = min % 60;
  return `${hr}g ${remMin}p`;
}

function formatMemory(bytes) {
  if (!bytes) return '0 MB';
  const mb = bytes / (1024 * 1024);
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`;
}

const INSIGHT_LEVEL_LABELS = {
  danger: 'Nguy hiểm',
  warn: 'Cần chú ý',
  info: 'Gợi ý',
};

function makeSummaryCard(label, value, sub) {
  const card = document.createElement('div');
  card.className = 'summary-card';

  const l = document.createElement('div');
  l.className = 'summary-label';
  l.textContent = label;

  const v = document.createElement('div');
  v.className = 'summary-value';
  v.textContent = value;

  card.appendChild(l);
  card.appendChild(v);

  if (sub) {
    const s = document.createElement('div');
    s.className = 'summary-sub';
    s.textContent = sub;
    card.appendChild(s);
  }
  return card;
}

function renderSummary(data) {
  summaryGrid.replaceChildren();
  const session = data.powerSessions[selectedSessionIdx];

  if (session) {
    summaryGrid.appendChild(
      makeSummaryCard(
        'Mức tụt pin phiên',
        `${session.totalDrain}%`,
        session.pluggedInDuration > 0
          ? `Cắm sạc: ${formatDuration(session.pluggedInDuration)}`
          : 'Không cắm sạc (chờ hoàn toàn)'
      )
    );

    const topApp = session.apps.find((a) => a.bgEnergy > 0 || a.bgUnpluggedSec > 0);
    const totalBgEnergy = session.apps.reduce((acc, a) => acc + a.bgEnergy, 0);
    const topShare = topApp && totalBgEnergy > 0
      ? ` · ${Math.round((topApp.bgEnergy / totalBgEnergy) * 100)}% năng lượng nền`
      : '';
    summaryGrid.appendChild(
      makeSummaryCard(
        'App hao nền nhất',
        topApp ? topApp.name : 'Không đáng kể',
        topApp ? `bg_E: ${topApp.bgEnergy.toLocaleString()} · ${topApp.bgUnpluggedSec}s nền${topShare}` : ''
      )
    );

    const unpluggedSessions = data.powerSessions.filter((s) => !s.pluggedInDuration);
    if (unpluggedSessions.length >= 2) {
      const avgDrain = Math.round(
        unpluggedSessions.reduce((acc, s) => acc + s.totalDrain, 0) / unpluggedSessions.length
      );
      summaryGrid.appendChild(
        makeSummaryCard(
          'Tụt pin TB lúc chờ',
          `${avgDrain}% / phiên`,
          `${unpluggedSessions.length} phiên không cắm sạc`
        )
      );
    }
  }

  if (data.jetsamDelta) {
    const topDelta = data.jetsamDelta.processes[0];
    summaryGrid.appendChild(
      makeSummaryCard(
        'Tăng CPU mạnh nhất',
        topDelta ? topDelta.name : '-',
        topDelta ? `+${topDelta.deltaCpuTime}s CPU giữa 2 mốc` : ''
      )
    );
  } else if (data.jetsamSnapshots.length > 0) {
    const topProc = data.jetsamSnapshots[data.jetsamSnapshots.length - 1].processes[0];
    summaryGrid.appendChild(
      makeSummaryCard(
        'Tiến trình CPU cao nhất',
        topProc ? topProc.name : '-',
        topProc ? `${topProc.cpuTime.toFixed(1)}s (${(topProc.cpuTime / 3600).toFixed(1)} giờ)` : ''
      )
    );
  }

  if (data.batteryHealth) {
    const bh = data.batteryHealth;
    const capText = bh.maximumCapacityPercent
      ? `${bh.maximumCapacityPercent}%`
      : bh.nominalChargeCapacity && bh.designCapacity
      ? `${Math.round((bh.nominalChargeCapacity / bh.designCapacity) * 100)}%`
      : 'Đã đọc';
    summaryGrid.appendChild(
      makeSummaryCard(
        'Sức khỏe pin',
        capText,
        bh.cycleCount ? `Chu kỳ sạc: ${bh.cycleCount}` : ''
      )
    );
  } else if (data.cpuResources.length > 0) {
    summaryGrid.appendChild(
      makeSummaryCard(
        'Cảnh báo quá tải CPU',
        `${data.cpuResources.length} lần`,
        data.cpuResources[0].appName
      )
    );
  }

  if (collectedFiles.length > 0) {
    summaryGrid.appendChild(
      makeSummaryCard(
        'Tệp đang tổng hợp',
        `${collectedFiles.length} tệp`,
        collectedFiles.map((f) => f.name).join(', ')
      )
    );
  }
}

function renderInsights(data) {
  const insights = data.insights || [];
  if (insights.length === 0) {
    insightsSection.classList.add('hidden');
    return;
  }
  insightsSection.classList.remove('hidden');
  insightsList.replaceChildren();

  for (const insight of insights.slice(0, 10)) {
    const level = ['danger', 'warn', 'info'].includes(insight.level) ? insight.level : 'info';
    const card = document.createElement('div');
    card.className = `insight-card insight-${level}`;

    const head = document.createElement('div');
    head.className = 'insight-head';

    const badge = document.createElement('span');
    badge.className = 'insight-level';
    badge.textContent = INSIGHT_LEVEL_LABELS[level];

    const title = document.createElement('span');
    title.className = 'insight-title';
    title.textContent = insight.title;

    head.appendChild(badge);
    head.appendChild(title);
    card.appendChild(head);

    if (insight.detail) {
      const detail = document.createElement('p');
      detail.className = 'insight-detail';
      detail.textContent = insight.detail;
      card.appendChild(detail);
    }

    if (insight.action) {
      const action = document.createElement('p');
      action.className = 'insight-action';
      action.textContent = `Cách xử lý: ${insight.action}`;
      card.appendChild(action);
    }

    insightsList.appendChild(card);
  }
}

function renderPowerSection(data) {
  if (data.powerSessions.length === 0) {
    powerSection.classList.add('hidden');
    return;
  }
  powerSection.classList.remove('hidden');

  if (data.powerSessions.length > 1) {
    sessionSelect.classList.remove('hidden');
    sessionSelect.replaceChildren();
    data.powerSessions.forEach((s, idx) => {
      const opt = document.createElement('option');
      opt.value = String(idx);
      opt.textContent = `${s.timestamp.slice(0, 16).replace('T', ' ')} (-${s.totalDrain}%)`;
      opt.selected = idx === selectedSessionIdx;
      sessionSelect.appendChild(opt);
    });
  } else {
    sessionSelect.classList.add('hidden');
  }

  const session = data.powerSessions[selectedSessionIdx] || data.powerSessions[0];
  powerMeta.replaceChildren();
  const pills = [
    `Thiết bị: ${session.machineConfig || 'iPhone'}`,
    `Hao pin: ${session.totalDrain}%`,
    `Tổng năng lượng: ${session.energyConsumed.toLocaleString()}`,
    `Cắm sạc: ${formatDuration(session.pluggedInDuration)}`,
  ];
  for (const text of pills) {
    const span = document.createElement('span');
    span.className = 'pill';
    span.textContent = text;
    powerMeta.appendChild(span);
  }

  powerList.replaceChildren();
  const maxBg = Math.max(1, ...session.apps.map((a) => a.bgEnergy));
  const totalBgEnergy = session.apps.reduce((acc, a) => acc + a.bgEnergy, 0);
  for (const app of session.apps.slice(0, 10)) {
    const row = document.createElement('div');
    row.className = 'metric-row';

    const top = document.createElement('div');
    top.className = 'metric-top';

    const title = document.createElement('span');
    title.className = 'metric-title';
    title.textContent = app.name;

    const val = document.createElement('span');
    val.className = 'metric-val';
    const share = totalBgEnergy > 0 ? ` · ${Math.round((app.bgEnergy / totalBgEnergy) * 100)}%` : '';
    val.textContent = app.bgEnergy > 0
      ? `${app.bgEnergy.toLocaleString()} bg_E${share}`
      : `${app.bgTotalSec}s nền`;

    top.appendChild(title);
    top.appendChild(val);

    const sub = document.createElement('div');
    sub.className = 'metric-sub';
    const parts = [
      app.bundleId !== app.name ? app.bundleId : null,
      `Nền rút sạc: ${app.bgUnpluggedSec}s`,
      `Tổng nền: ${app.bgTotalSec}s`,
      app.fgTotalSec > 0 ? `Mở màn hình: ${Math.round(app.fgTotalSec)}s` : null,
      app.fgEnergy > 0 ? `fg_E: ${app.fgEnergy.toLocaleString()}` : null,
      app.bgLocationSec > 0 ? `Định vị nền: ${Math.round(app.bgLocationSec)}s` : null,
      app.bgAudioSec > 0 ? `Audio nền: ${Math.round(app.bgAudioSec)}s` : null,
      `Wi-Fi: ${formatBytes(app.wifiBytes)}`,
      app.cellBytes > 0 ? `4G/5G: ${formatBytes(app.cellBytes)}` : null,
      app.peakMemoryBytes > 0 ? `RAM đỉnh: ${formatMemory(app.peakMemoryBytes)}` : null,
    ].filter(Boolean);
    for (const part of parts) {
      const span = document.createElement('span');
      span.textContent = part;
      sub.appendChild(span);
    }
    if (app.bgLocationSec > 0) {
      const tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = 'GPS nền';
      sub.appendChild(tag);
    }
    if (app.cellBytes >= 20 * 1024 * 1024) {
      const tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = 'Nhiều 4G/5G';
      sub.appendChild(tag);
    }

    const track = document.createElement('div');
    track.className = 'bar-track';
    const fill = document.createElement('div');
    fill.className = `bar-fill ${app.bgEnergy > maxBg * 0.6 ? 'warn' : ''}`;
    fill.style.width = `${Math.max(app.bgEnergy > 0 ? 4 : 0, Math.round((app.bgEnergy / maxBg) * 100))}%`;
    track.appendChild(fill);

    row.appendChild(top);
    row.appendChild(sub);
    row.appendChild(track);
    powerList.appendChild(row);
  }
}

function renderJetsamSection(data) {
  if (data.jetsamSnapshots.length === 0) {
    jetsamSection.classList.add('hidden');
    return;
  }
  jetsamSection.classList.remove('hidden');

  const isDelta = Boolean(data.jetsamDelta);
  const sourceList = isDelta
    ? data.jetsamDelta.processes
    : data.jetsamSnapshots[data.jetsamSnapshots.length - 1].processes;

  jetsamSub.textContent = isDelta
    ? `So sánh mức tăng CPU từ ${data.jetsamDelta.fromFile} → ${data.jetsamDelta.toFile}`
    : `Top tiến trình theo tổng CPU time (${data.jetsamSnapshots[0].filename})`;

  const filtered = sourceList
    .filter((p) => {
      if (jetsamFilter === 'daemon') return p.isDaemon;
      if (jetsamFilter === 'app') return !p.isDaemon;
      return true;
    })
    .slice(0, 10);

  jetsamList.replaceChildren();
  const maxVal = Math.max(
    1,
    ...filtered.map((p) => (isDelta ? p.deltaCpuTime : p.cpuTime))
  );

  for (const p of filtered) {
    const row = document.createElement('div');
    row.className = 'metric-row';

    const top = document.createElement('div');
    top.className = 'metric-top';

    const left = document.createElement('span');
    left.className = 'metric-title';
    left.textContent = `${p.name} `;

    const badge = document.createElement('span');
    badge.className = `badge ${p.isDaemon ? 'badge-daemon' : 'badge-app'}`;
    badge.textContent = p.isDaemon ? 'daemon' : 'app/active';
    left.appendChild(badge);

    const val = document.createElement('span');
    val.className = 'metric-val';
    if (isDelta) {
      val.textContent = `+${p.deltaCpuTime}s`;
    } else {
      val.textContent = p.cpuTime >= 3600
        ? `${p.cpuTime.toFixed(0)}s (${(p.cpuTime / 3600).toFixed(1)}h)`
        : `${p.cpuTime.toFixed(1)}s`;
    }

    top.appendChild(left);
    top.appendChild(val);

    const sub = document.createElement('div');
    sub.className = 'metric-sub';
    sub.textContent = isDelta
      ? `Tổng CPU tích lũy: ${p.cpuTime.toFixed(1)}s · Trạng thái: ${p.states.join(', ') || '-'}`
      : `Trạng thái: ${p.states.join(', ') || '-'} · RAM pages: ${p.rpages}`;

    const score = isDelta ? p.deltaCpuTime : p.cpuTime;
    const track = document.createElement('div');
    track.className = 'bar-track';
    const fill = document.createElement('div');
    fill.className = `bar-fill ${score > maxVal * 0.65 ? 'danger' : ''}`;
    fill.style.width = `${Math.max(score > 0 ? 3 : 0, Math.round((score / maxVal) * 100))}%`;
    track.appendChild(fill);

    row.appendChild(top);
    row.appendChild(sub);
    row.appendChild(track);
    jetsamList.appendChild(row);
  }
}

function renderCpuSection(data) {
  const totalItems =
    data.cpuResources.length + data.crashes.length + data.otherLogs.length;
  if (totalItems === 0) {
    cpuSection.classList.add('hidden');
    return;
  }
  cpuSection.classList.remove('hidden');
  cpuList.replaceChildren();

  for (const item of data.cpuResources.slice(0, 10)) {
    const card = document.createElement('div');
    card.className = 'cpu-item';

    const title = document.createElement('div');
    title.className = 'cpu-item-title';
    const typeLabel =
      item.resourceType === 'wakeups'
        ? 'Wakeups'
        : item.resourceType === 'diskwrites'
        ? 'Disk Writes'
        : 'CPU';
    title.textContent = `[${typeLabel}] ${item.appName} (${item.timestamp})`;

    const detail = document.createElement('div');
    detail.className = 'cpu-item-detail';
    detail.textContent = item.detailLine || item.cpuLine;

    card.appendChild(title);
    card.appendChild(detail);
    cpuList.appendChild(card);
  }

  for (const c of data.crashes.slice(0, 10)) {
    const card = document.createElement('div');
    card.className = 'cpu-item';

    const title = document.createElement('div');
    title.className = 'cpu-item-title';
    title.textContent = `[Crash · bug ${c.bugType}] ${c.appName} (${c.timestamp})`;

    const detail = document.createElement('div');
    detail.className = 'cpu-item-detail';
    detail.textContent = c.reason;

    card.appendChild(title);
    card.appendChild(detail);
    cpuList.appendChild(card);
  }

  for (const o of data.otherLogs.slice(0, 10)) {
    const card = document.createElement('div');
    card.className = 'metric-row';

    const title = document.createElement('div');
    title.className = 'metric-title';
    title.textContent = `${o.appName} (bug_type: ${o.bugType})`;

    const detail = document.createElement('div');
    detail.className = 'metric-sub';
    detail.textContent = `${o.filename}${o.timestamp ? ` · ${o.timestamp}` : ''}${o.osVersion ? ` · ${o.osVersion}` : ''}`;

    card.appendChild(title);
    card.appendChild(detail);
    cpuList.appendChild(card);
  }
}

function renderAll() {
  if (!currentAnalysis) return;
  const data = currentAnalysis;

  if (data.errors.length > 0) {
    errorBanner.classList.remove('hidden');
    errorBanner.textContent = `Đã bỏ qua ${data.errors.length} tệp: ${data.errors.join(' | ')}`;
  } else {
    errorBanner.classList.add('hidden');
  }

  const hasAnyData =
    data.powerSessions.length > 0 ||
    data.jetsamSnapshots.length > 0 ||
    data.cpuResources.length > 0 ||
    data.crashes.length > 0 ||
    data.otherLogs.length > 0 ||
    Boolean(data.batteryHealth);

  if (!hasAnyData) {
    resultsEl.classList.add('hidden');
    return;
  }

  resetBtn.classList.remove('hidden');
  resultsEl.classList.remove('hidden');
  renderSummary(data);
  renderInsights(data);
  renderPowerSection(data);
  renderJetsamSection(data);
  renderCpuSection(data);
}

async function handleFiles(fileList) {
  if (!fileList || fileList.length === 0) return;

  const entries = await Promise.all(
    Array.from(fileList).map(async (f) => ({
      name: f.name,
      text: await f.text(),
    }))
  );

  mergeEntries(entries);
}

fileInput.addEventListener('change', (e) => {
  handleFiles(e.target.files);
});

dropzone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropzone.classList.add('dragover');
});

dropzone.addEventListener('dragleave', () => {
  dropzone.classList.remove('dragover');
});

dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropzone.classList.remove('dragover');
  handleFiles(e.dataTransfer?.files);
});

sessionSelect.addEventListener('change', (e) => {
  selectedSessionIdx = Number(e.target.value) || 0;
  renderSummary(currentAnalysis);
  renderPowerSection(currentAnalysis);
});

filterBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    filterBtns.forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    jetsamFilter = btn.dataset.filter || 'all';
    if (currentAnalysis) renderJetsamSection(currentAnalysis);
  });
});

function buildReportText(data) {
  const lines = ['BÁO CÁO PHÂN TÍCH PIN IPHONE'];
  const session = data.powerSessions[selectedSessionIdx] || data.powerSessions[0];

  if (session) {
    lines.push(
      '',
      `Phiên: ${session.timestamp || session.filename}`,
      `Thiết bị: ${session.machineConfig || 'iPhone'}${session.osVersion ? ` · ${session.osVersion}` : ''}`,
      `Tụt pin: ${session.totalDrain}% · Năng lượng: ${session.energyConsumed.toLocaleString()} · Cắm sạc: ${formatDuration(session.pluggedInDuration)}`
    );
    const topApps = session.apps.filter((a) => a.bgEnergy > 0).slice(0, 8);
    if (topApps.length > 0) {
      lines.push('', 'Top app hao pin nền:');
      topApps.forEach((a, i) => {
        lines.push(`${i + 1}. ${a.name}: ${a.bgEnergy.toLocaleString()} bg_E · ${Math.round(a.bgUnpluggedSec)}s nền rút sạc · Wi-Fi ${formatBytes(a.wifiBytes)}${a.cellBytes > 0 ? ` · 4G/5G ${formatBytes(a.cellBytes)}` : ''}`);
      });
    }
  }

  if (data.jetsamDelta) {
    lines.push('', 'Tiến trình tăng CPU mạnh nhất (giữa 2 mốc Jetsam):');
    data.jetsamDelta.processes.slice(0, 8).forEach((p, i) => {
      lines.push(`${i + 1}. ${p.name}: +${p.deltaCpuTime}s`);
    });
  } else if (data.jetsamSnapshots.length > 0) {
    const latest = data.jetsamSnapshots[data.jetsamSnapshots.length - 1];
    lines.push('', 'Tiến trình CPU cao nhất:');
    latest.processes.slice(0, 8).forEach((p, i) => {
      lines.push(`${i + 1}. ${p.name}: ${p.cpuTime.toFixed(1)}s`);
    });
  }

  if (data.batteryHealth) {
    const bh = data.batteryHealth;
    const pct = bh.maximumCapacityPercent ||
      (bh.nominalChargeCapacity && bh.designCapacity
        ? Math.round((bh.nominalChargeCapacity / bh.designCapacity) * 100)
        : null);
    lines.push('', `Sức khỏe pin: ${pct !== null ? `~${pct}%` : 'đã đọc'}${bh.cycleCount ? ` · ${bh.cycleCount} chu kỳ` : ''}`);
  }

  if (data.cpuResources.length > 0) {
    lines.push('', 'Cảnh báo tài nguyên:');
    for (const item of data.cpuResources.slice(0, 10)) {
      lines.push(`- [${item.resourceType}] ${item.appName}: ${item.detailLine}`);
    }
  }

  if (data.crashes.length > 0) {
    lines.push('', 'Crash:');
    for (const c of data.crashes.slice(0, 10)) {
      lines.push(`- ${c.appName}: ${c.reason}${c.timestamp ? ` (${c.timestamp})` : ''}`);
    }
  }

  const insights = data.insights || [];
  if (insights.length > 0) {
    lines.push('', 'Chẩn đoán & gợi ý:');
    for (const insight of insights) {
      lines.push(`- [${INSIGHT_LEVEL_LABELS[insight.level] || insight.level}] ${insight.title}`);
      if (insight.detail) lines.push(`  ${insight.detail}`);
      if (insight.action) lines.push(`  -> ${insight.action}`);
    }
  }

  return lines.join('\n');
}

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  document.execCommand('copy');
  area.remove();
}

copyReportBtn.addEventListener('click', async () => {
  if (!currentAnalysis) return;
  const original = copyReportBtn.textContent;
  try {
    await copyText(buildReportText(currentAnalysis));
    copyReportBtn.textContent = 'Đã sao chép ✓';
  } catch {
    copyReportBtn.textContent = 'Không thể sao chép';
  }
  setTimeout(() => {
    copyReportBtn.textContent = original;
  }, 1600);
});

resetBtn.addEventListener('click', () => {
  collectedFiles = [];
  currentAnalysis = null;
  fileInput.value = '';
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {}
  resultsEl.classList.add('hidden');
  errorBanner.classList.add('hidden');
  resetBtn.classList.add('hidden');
  if (window.location.hash || window.location.search) {
    history.replaceState(null, '', window.location.pathname);
  }
});

async function loadFromSessionId(sessionId) {
  try {
    const resp = await fetch(`./api/session/${encodeURIComponent(sessionId)}`);
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const payload = await resp.json();
    if (!Array.isArray(payload.files) || payload.files.length === 0) {
      throw new Error('Phiên không có tệp nào');
    }
    mergeEntries(payload.files);
  } catch (err) {
    errorBanner.classList.remove('hidden');
    errorBanner.textContent = `Không thể tải phiên từ server (có thể đã hết hạn 15 phút): ${err?.message || 'Lỗi mạng'}`;
  }
}

function loadFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const sessionId = params.get('id');
  if (sessionId) {
    loadFromSessionId(sessionId);
    return;
  }

  if (window.location.hash) {
    try {
      const entry = decodeHashPayload(window.location.hash);
      if (entry) {
        mergeEntries([entry]);
        return;
      }
    } catch (err) {
      errorBanner.classList.remove('hidden');
      errorBanner.textContent = `Không thể giải mã dữ liệu từ URL Shortcut: ${err?.message || 'Base64 không hợp lệ'}`;
      return;
    }
  }

  const saved = loadStoredFiles();
  if (saved.length > 0) {
    collectedFiles = saved;
    currentAnalysis = analyzeFiles(collectedFiles);
    selectedSessionIdx = 0;
    renderAll();
  }
}

window.addEventListener('hashchange', loadFromUrl);
loadFromUrl();
