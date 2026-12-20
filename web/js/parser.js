const APP_NAME_MAP = {
  'com.apple.AppStore': 'App Store',
  'com.apple.Health': 'Sức khỏe (Health)',
  'com.apple.Home': 'Nhà (Home)',
  'com.apple.MobileSMS': 'Tin nhắn (Messages)',
  'com.apple.NanoUniverse.AegirProxyApp': 'Hình nền / Đồng hồ Thiên văn',
  'com.apple.Passbook': 'Ví (Wallet)',
  'com.apple.Preferences': 'Cài đặt (Settings)',
  'com.apple.mobilecal': 'Lịch (Calendar)',
  'com.apple.mobilemail': 'Mail',
  'com.apple.mobilephone': 'Điện thoại (Phone)',
  'com.apple.mobilesafari': 'Safari',
  'com.apple.mobileslideshow': 'Ảnh (Photos)',
  'com.apple.reminders': 'Lời nhắc (Reminders)',
  'com.thucnv.vietnam-lunarcalendar': 'Lịch Vạn Niên',
  'com.beeasy.shopee.vn': 'Shopee',
  'com.facebook.Facebook': 'Facebook',
  'com.facebook.Messenger': 'Messenger',
  'com.google.ios.youtube': 'YouTube',
  'com.zhiliaoapp.musically': 'TikTok',
  'vn.com.vng.zingalo': 'Zalo',
  'ph.telegra.Telegraph': 'Telegram',
};

/**
 * Returns a human-friendly name for known iOS bundle IDs, falling back to the raw bundle ID.
 * @param {string} bundleId
 * @returns {string}
 */
export function getFriendlyAppName(bundleId) {
  if (!bundleId) return 'Unknown';
  return APP_NAME_MAP[bundleId] || bundleId;
}

function sumValues(obj) {
  if (!obj || typeof obj !== 'object') return 0;
  return Object.values(obj).reduce((acc, v) => acc + (Number(v) || 0), 0);
}

function extractTimestampFromFilename(filename) {
  const m = filename.match(/(\d{4}-\d{2}-\d{2})-(\d{2})(\d{2})(\d{2})/);
  if (!m) return null;
  return `${m[1]}T${m[2]}:${m[3]}:${m[4]}`;
}

function splitHeaderAndBody(text) {
  const trimmed = text.trim();
  if (!trimmed) {
    throw new Error('Tệp rỗng (0 byte)');
  }
  const firstNewline = trimmed.indexOf('\n');
  if (firstNewline === -1) {
    return { header: JSON.parse(trimmed), bodyText: '' };
  }
  const firstLine = trimmed.slice(0, firstNewline).trim();
  const rest = trimmed.slice(firstNewline + 1).trim();
  let header = null;
  if (firstLine.startsWith('{')) {
    header = JSON.parse(firstLine);
  }
  return { header, bodyText: rest };
}

function parsePowerSession(filename, header, bodyText) {
  const payload = bodyText ? JSON.parse(bodyText) : header;
  if (!payload || !Array.isArray(payload.metrics)) {
    throw new Error('Không tìm thấy dữ liệu metrics trong log-power');
  }

  const apps = payload.metrics.map((m) => {
    const pm = m.power_metrics || {};
    const ae = pm.app_energy || {};
    const at = pm.app_time || {};
    const net = pm.network_io || {};
    const bundleId = m.app_bundleid || 'unknown';

    const bgEnergy = sumValues(ae.bg);
    const fgEnergy = sumValues(ae.fg);
    const totalEnergy = sumValues(ae.total) || bgEnergy + fgEnergy;
    const bgUnpluggedSec = Number(at.bg_unplugged?.total) || 0;
    const bgTotalSec = Number(at.bg_total?.total) || 0;
    const fgUnpluggedSec = Number(at.fg_unplugged) || 0;
    const fgTotalSec = Number(at.fg_total) || 0;
    const wifiBytes = (Number(net.wifi?.totalUpload) || 0) + (Number(net.wifi?.totalDownload) || 0);
    const cellBytes = (Number(net.cellular?.totalUpload) || 0) + (Number(net.cellular?.totalDownload) || 0);

    return {
      bundleId,
      name: getFriendlyAppName(bundleId),
      bgEnergy,
      fgEnergy,
      totalEnergy,
      bgUnpluggedSec,
      bgTotalSec,
      fgUnpluggedSec,
      fgTotalSec,
      wifiBytes,
      cellBytes,
    };
  });

  apps.sort((a, b) => b.bgEnergy - a.bgEnergy || b.bgUnpluggedSec - a.bgUnpluggedSec || b.wifiBytes - a.wifiBytes);

  return {
    filename,
    timestamp: payload.log_timestamp || extractTimestampFromFilename(filename) || '',
    machineConfig: payload.machine_config || '',
    osVersion: payload.os_version || header?.os_version || '',
    totalDrain: Number(payload.total_drain) || 0,
    energyConsumed: Number(payload.energy_consumed) || 0,
    pluggedInDuration: Number(payload.plugged_in_duration) || 0,
    apps,
  };
}

function parseJetsamEvent(filename, header, bodyText) {
  const payload = bodyText ? JSON.parse(bodyText) : header;
  if (!payload || !Array.isArray(payload.processes)) {
    throw new Error('Không tìm thấy danh sách processes trong JetsamEvent');
  }

  const timestamp = payload.timestamp || header?.timestamp || extractTimestampFromFilename(filename) || '';
  const processes = payload.processes.map((p) => {
    const states = Array.isArray(p.states) ? p.states : [];
    const isDaemon = states.includes('daemon');
    return {
      name: p.name || 'unknown',
      cpuTime: Number(p.cpuTime) || 0,
      rpages: Number(p.rpages) || 0,
      states,
      isDaemon,
    };
  });

  processes.sort((a, b) => b.cpuTime - a.cpuTime);

  return {
    filename,
    timestamp,
    timestampMs: timestamp ? Date.parse(timestamp) || 0 : 0,
    largestProcess: payload.largestProcess || '',
    processes,
  };
}

function parseResourceException(filename, header, bodyText) {
  const lines = bodyText.split(/\r?\n/);
  const findLine = (prefixes) => {
    for (const prefix of prefixes) {
      const found = lines.find((l) => l.trim().toLowerCase().startsWith(prefix.toLowerCase()));
      if (found) return found.trim();
    }
    return '';
  };

  const eventLine = findLine(['Event:']);
  const detailLine =
    findLine(['CPU:', 'Wakeups:', 'Disk writes:', 'Writes:', 'Power:']) ||
    findLine(['Action taken:']) ||
    'Vượt ngưỡng tài nguyên';

  let resourceType = 'cpu';
  if (filename.includes('diskwrites') || eventLine.toLowerCase().includes('disk')) {
    resourceType = 'diskwrites';
  } else if (filename.includes('wakeups') || eventLine.toLowerCase().includes('wakeup')) {
    resourceType = 'wakeups';
  }

  return {
    filename,
    resourceType,
    appName: header?.app_name || header?.name || filename.split('.')[0],
    timestamp: header?.timestamp || extractTimestampFromFilename(filename) || '',
    durationMs: Number(header?.duration_ms) || 0,
    event: eventLine.replace(/^Event:\s*/i, '').trim() || resourceType,
    cpuLine: detailLine.replace(/^(CPU|Wakeups|Disk writes|Writes|Power):\s*/i, '').trim(),
    detailLine,
  };
}

function parseCrashReport(filename, header, bodyText) {
  let payload = null;
  if (bodyText && bodyText.trim().startsWith('{')) {
    try {
      payload = JSON.parse(bodyText);
    } catch {
      payload = null;
    }
  }

  const appName =
    header?.app_name ||
    payload?.procName ||
    header?.name ||
    filename.split('-')[0];
  const excType = payload?.exception?.type || '';
  const excSub = payload?.exception?.subtype || '';
  const termReason = payload?.termination?.reason || '';
  const summaryParts = [excType, excSub, termReason].filter(Boolean);

  return {
    filename,
    appName,
    timestamp: header?.timestamp || extractTimestampFromFilename(filename) || '',
    bugType: String(header?.bug_type ?? ''),
    reason: summaryParts.join(' · ') || 'Ứng dụng gặp sự cố / bị đóng đột ngột',
  };
}

function parseAnalyticsNdjson(filename, text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().startsWith('{'));
  const merged = {
    filename,
    cycleCount: null,
    nominalChargeCapacity: null,
    designCapacity: null,
    maximumCapacityPercent: null,
    dailyMaxSoc: null,
    dailyMinSoc: null,
  };
  let found = false;

  const pickNum = (obj, keys) => {
    for (const k of keys) {
      if (obj[k] !== undefined && obj[k] !== null) {
        const n = Number(obj[k]);
        if (!Number.isNaN(n)) return n;
      }
    }
    return null;
  };

  for (const line of lines) {
    try {
      const obj = JSON.parse(line);
      const msg = obj.message || obj;
      if (!msg || typeof msg !== 'object') continue;

      const cc = pickNum(msg, [
        'CycleCount',
        'last_value_CycleCount',
        'BatteryCycleCount',
        'last_value_BatteryCycleCount',
        'cycleCount',
        'cycle_count',
      ]);
      const nom = pickNum(msg, [
        'NominalChargeCapacity',
        'last_value_NominalChargeCapacity',
        'AppleRawMaxCapacity',
        'last_value_AppleRawMaxCapacity',
      ]);
      const des = pickNum(msg, ['DesignCapacity', 'last_value_DesignCapacity']);
      const maxPct = pickNum(msg, [
        'MaximumCapacityPercent',
        'last_value_MaximumCapacityPercent',
      ]);
      const dMax = pickNum(msg, ['DailyMaxSoc', 'last_value_DailyMaxSoc']);
      const dMin = pickNum(msg, ['DailyMinSoc', 'last_value_DailyMinSoc']);

      if (cc !== null) { merged.cycleCount = cc; found = true; }
      if (nom !== null) { merged.nominalChargeCapacity = nom; found = true; }
      if (des !== null) { merged.designCapacity = des; found = true; }
      if (maxPct !== null) { merged.maximumCapacityPercent = maxPct; found = true; }
      if (dMax !== null) { merged.dailyMaxSoc = dMax; found = true; }
      if (dMin !== null) { merged.dailyMinSoc = dMin; found = true; }
    } catch {
      // Skip individual malformed NDJSON lines
    }
  }

  return found ? merged : null;
}

/**
 * Parses a single iOS diagnostic log file into a typed structure.
 * @param {string} filename
 * @param {string} text
 */
export function parseLogFile(filename, text) {
  try {
    if (!text || !text.trim()) {
      return { kind: 'unknown', error: `${filename}: Tệp rỗng (0 byte)` };
    }

    if (
      filename.includes('Analytics-') ||
      text.includes('CycleCount') ||
      text.includes('NominalChargeCapacity')
    ) {
      const batteryHealth = parseAnalyticsNdjson(filename, text);
      if (batteryHealth) {
        return { kind: 'analytics', data: batteryHealth };
      }
      if (filename.includes('Analytics-')) {
        const lineCount = text.split(/\r?\n/).filter((l) => l.trim().startsWith('{')).length;
        return {
          kind: 'other',
          data: {
            filename,
            bugType: 'Analytics',
            appName: `Analytics (${lineCount} dòng · chưa thấy trường CycleCount)`,
            timestamp: extractTimestampFromFilename(filename) || '',
            osVersion: '',
          },
        };
      }
    }

    const { header, bodyText } = splitHeaderAndBody(text);
    const bugType = String(header?.bug_type ?? '');

    if (bugType === '278' || filename.startsWith('log-power-')) {
      return { kind: 'power', data: parsePowerSession(filename, header, bodyText) };
    }
    if (
      bugType === '202' ||
      filename.includes('.cpu_resource-') ||
      filename.includes('.diskwrites_resource-') ||
      filename.includes('.wakeups_resource-')
    ) {
      return { kind: 'cpu_resource', data: parseResourceException(filename, header, bodyText) };
    }
    if (bugType === '298' || filename.startsWith('JetsamEvent-') || bodyText.includes('"processes"')) {
      return { kind: 'jetsam', data: parseJetsamEvent(filename, header, bodyText) };
    }
    if (bugType === '309' || bugType === '109' || bugType === '288') {
      return { kind: 'crash', data: parseCrashReport(filename, header, bodyText) };
    }

    if (header && (header.bug_type !== undefined || header.timestamp || header.os_version)) {
      return {
        kind: 'other',
        data: {
          filename,
          bugType: bugType || '-',
          appName: header.app_name || header.name || filename.split('-')[0],
          timestamp: header.timestamp || extractTimestampFromFilename(filename) || '',
          osVersion: header.os_version || '',
        },
      };
    }

    return { kind: 'unknown', error: `${filename}: Định dạng log chưa hỗ trợ` };
  } catch (err) {
    return { kind: 'unknown', error: `${filename}: ${err?.message || 'Lỗi đọc JSON'}` };
  }
}

/**
 * Decodes a URL hash like `#data=<base64>&name=<optional>` produced by iOS Shortcuts.
 * Handles 76-char line breaks inserted by iOS Shortcuts' Base64 Encode action.
 * @param {string} hash
 * @returns {{ name: string, text: string } | null}
 */
export function decodeHashPayload(hash) {
  if (!hash || !hash.startsWith('#')) return null;
  const params = new URLSearchParams(hash.slice(1));
  const rawData = params.get('data');
  if (!rawData) return null;

  const cleaned = rawData.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (cleaned.length % 4)) % 4;
  const padded = cleaned + '='.repeat(padLen);

  let text = '';
  if (typeof Buffer !== 'undefined') {
    text = Buffer.from(padded, 'base64').toString('utf8');
  } else {
    const bin = atob(padded);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    text = new TextDecoder('utf-8').decode(bytes);
  }

  const name = params.get('name') || 'log-power-shortcut.session';
  return { name, text };
}

/**
 * Parses and aggregates multiple iOS diagnostic files.
 * @param {Array<{name: string, text: string}>} fileEntries
 */
export function analyzeFiles(fileEntries) {
  const powerSessions = [];
  const jetsamSnapshots = [];
  const cpuResources = [];
  const crashes = [];
  const otherLogs = [];
  const errors = [];
  let batteryHealth = null;

  for (const entry of fileEntries) {
    const res = parseLogFile(entry.name, entry.text);
    if (res.kind === 'power') {
      powerSessions.push(res.data);
    } else if (res.kind === 'jetsam') {
      jetsamSnapshots.push(res.data);
    } else if (res.kind === 'cpu_resource') {
      cpuResources.push(res.data);
    } else if (res.kind === 'crash') {
      crashes.push(res.data);
    } else if (res.kind === 'other') {
      otherLogs.push(res.data);
    } else if (res.kind === 'analytics') {
      batteryHealth = res.data;
    } else if (res.error) {
      errors.push(res.error);
    }
  }

  powerSessions.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
  jetsamSnapshots.sort((a, b) => a.timestampMs - b.timestampMs || a.filename.localeCompare(b.filename));
  cpuResources.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));

  let jetsamDelta = null;
  if (jetsamSnapshots.length >= 2) {
    const earliest = jetsamSnapshots[0];
    const latest = jetsamSnapshots[jetsamSnapshots.length - 1];
    const prevMap = new Map();
    for (const p of earliest.processes) {
      prevMap.set(p.name, p.cpuTime);
    }

    const deltaProcesses = latest.processes
      .map((p) => {
        const prevCpu = prevMap.get(p.name);
        const deltaCpuTime = prevCpu !== undefined ? Math.max(0, p.cpuTime - prevCpu) : p.cpuTime;
        return {
          ...p,
          deltaCpuTime: Number(deltaCpuTime.toFixed(2)),
        };
      })
      .sort((a, b) => b.deltaCpuTime - a.deltaCpuTime);

    jetsamDelta = {
      fromTimestamp: earliest.timestamp,
      toTimestamp: latest.timestamp,
      fromFile: earliest.filename,
      toFile: latest.filename,
      processes: deltaProcesses,
    };
  }

  return {
    powerSessions,
    jetsamSnapshots,
    jetsamDelta,
    cpuResources,
    crashes,
    otherLogs,
    batteryHealth,
    errors,
  };
}
