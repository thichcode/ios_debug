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
    const bgLocationSec = Number(at.bg_total?.location) || 0;
    const bgAudioSec = Number(at.bg_total?.audio) || 0;
    const fgUnpluggedSec = Number(at.fg_unplugged) || 0;
    const fgTotalSec = Number(at.fg_total) || 0;
    const wifiBytes = (Number(net.wifi?.totalUpload) || 0) + (Number(net.wifi?.totalDownload) || 0);
    const cellBytes = (Number(net.cellular?.totalUpload) || 0) + (Number(net.cellular?.totalDownload) || 0);
    const peakMemoryBytes = Number(m.performance_metrics?.memory?.peak) || 0;

    return {
      bundleId,
      name: getFriendlyAppName(bundleId),
      bgEnergy,
      fgEnergy,
      totalEnergy,
      bgUnpluggedSec,
      bgTotalSec,
      bgLocationSec,
      bgAudioSec,
      fgUnpluggedSec,
      fgTotalSec,
      wifiBytes,
      cellBytes,
      peakMemoryBytes,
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

const AI_DAEMONS = [
  'knowledgeconstructiond',
  'spotlightknowledged',
  'intelligenceplatformd',
  'photoanalysisd',
  'mediaanalysisd',
];

const SEVERITY_ORDER = { danger: 0, warn: 1, info: 2 };

function formatDataSize(bytes) {
  if (!bytes) return '0 KB';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

function formatMemoryBytes(bytes) {
  if (!bytes) return '0 MB';
  const mb = bytes / (1024 * 1024);
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`;
}

function extractResourceRate(item) {
  const detail = item.detailLine || item.cpuLine || '';
  if (item.resourceType === 'wakeups') {
    const m = detail.match(/\((\d+)\s+wakeups per second/i);
    return m ? Number(m[1]) : null;
  }
  if (item.resourceType === 'diskwrites') {
    const m = detail.match(/\(([\d.]+)\s*MB\/s/i);
    return m ? Number(m[1]) : null;
  }
  const m = detail.match(/\((\d+)%\s+cpu average/i);
  return m ? Number(m[1]) : null;
}

/**
 * Generates actionable Vietnamese diagnostics from aggregated analysis results.
 * @param {ReturnType<typeof analyzeFiles>} analysis
 */
export function buildInsights(analysis) {
  const insights = [];

  // 1. Battery health / cycle count
  const bh = analysis.batteryHealth;
  if (bh) {
    const pct = bh.maximumCapacityPercent ||
      (bh.nominalChargeCapacity && bh.designCapacity
        ? Math.round((bh.nominalChargeCapacity / bh.designCapacity) * 100)
        : null);
    const isBad = (bh.cycleCount && bh.cycleCount >= 1200) || (pct !== null && pct < 80);
    if (isBad || (bh.cycleCount && bh.cycleCount >= 800) || (pct !== null && pct < 85)) {
      insights.push({
        level: isBad ? 'danger' : 'warn',
        title: `Pin đã lão hóa (${bh.cycleCount ? `${bh.cycleCount} chu kỳ` : ''}${pct !== null ? `${bh.cycleCount ? ' · ' : ''}~${pct}% dung lượng` : ''})`,
        detail: 'Pin có số chu kỳ sạc cao sẽ sụt % lúc chờ nhanh hơn dù không có app chạy nặng.',
        action: 'Nếu pin tụt nhanh bất thường và dưới 80%, cân nhắc thay pin chính hãng.',
      });
    }
  }

  // 2. Standby drain / battery session analysis
  const latestSession = analysis.powerSessions[0];
  if (latestSession) {
    const latestUnplugged = analysis.powerSessions.find((s) => !s.pluggedInDuration);
    if (latestUnplugged && latestUnplugged.totalDrain >= 20) {
      insights.push({
        level: latestUnplugged.totalDrain >= 40 ? 'danger' : 'warn',
        title: `Tụt ${latestUnplugged.totalDrain}% pin lúc chờ không cắm sạc`,
        detail: `Phiên ${latestUnplugged.timestamp.replace('T', ' ').slice(0, 16)} tiêu thụ ${latestUnplugged.energyConsumed.toLocaleString()} năng lượng trong thời gian không cắm sạc.`,
        action: 'Mở khóa máy kiểm tra Cài đặt > Pin, tắt Background App Refresh cho app không cần và bật Chế độ tối giản/Tập trung khi ngủ.',
      });
    }

    const totalBgEnergy = latestSession.apps.reduce((acc, a) => acc + a.bgEnergy, 0);
    const silentApps = latestSession.apps.filter(
      (a) =>
        !a.bundleId.startsWith('com.apple.') &&
        a.bgEnergy >= 500 &&
        a.fgTotalSec === 0
    );
    if (silentApps.length > 0) {
      const names = silentApps.slice(0, 3).map((a) => `${a.name} (${a.bgEnergy.toLocaleString()} bg_E)`).join(', ');
      insights.push({
        level: 'warn',
        title: `App bên thứ 3 chạy ngầm dù không mở: ${silentApps[0].name}`,
        detail: `Các app tiêu thụ pin nền khi không mở màn hình: ${names}.`,
        action: 'Tắt "Làm mới ứng dụng trong nền" (Background App Refresh) & gỡ Widget của app này nếu không cần.',
      });
    }

    const topBgApp = latestSession.apps.find((a) => a.bgEnergy > 0);
    if (topBgApp && totalBgEnergy > 0) {
      const share = Math.round((topBgApp.bgEnergy / totalBgEnergy) * 100);
      if (share >= 30) {
        insights.push({
          level: 'info',
          title: `App chiếm ${share}% năng lượng nền: ${topBgApp.name}`,
          detail: `${topBgApp.name} dùng ${topBgApp.bgEnergy.toLocaleString()} bg_E trên tổng ${totalBgEnergy.toLocaleString()} bg_E của toàn bộ app trong phiên.`,
          action: 'Ưu tiên xử lý app này trước (tắt quyền nền, thông báo đẩy hoặc gỡ widget) để giảm pin chờ rõ rệt.',
        });
      }
    }

    const astronomy = latestSession.apps.find(
      (a) => a.bundleId === 'com.apple.NanoUniverse.AegirProxyApp' && a.bgEnergy > 0
    );
    if (astronomy) {
      insights.push({
        level: 'info',
        title: 'Hình nền / Mặt đồng hồ Thiên văn đang chạy nền',
        detail: `AegirProxyApp tiêu thụ ${astronomy.bgEnergy.toLocaleString()} bg_E trong phiên.`,
        action: 'Đổi sang hình nền tĩnh nếu muốn tiết kiệm pin chờ.',
      });
    }

    const locApps = latestSession.apps.filter((a) => a.bgLocationSec > 0);
    if (locApps.length > 0) {
      insights.push({
        level: 'warn',
        title: `Ứng dụng dùng GPS/Định vị nền (${locApps.map((a) => a.name).join(', ')})`,
        detail: 'Định vị liên tục dưới nền đánh thức chip GPS và ngốn pin chờ rất mạnh.',
        action: 'Vào Cài đặt > Quyền riêng tư > Dịch vụ định vị, đổi sang "Khi dùng ứng dụng".',
      });
    }

    const audioApps = latestSession.apps.filter((a) => a.bgAudioSec > 30);
    if (audioApps.length > 0) {
      const names = audioApps.slice(0, 3).map((a) => `${a.name} (${Math.round(a.bgAudioSec)}s)`).join(', ');
      insights.push({
        level: 'warn',
        title: `Ứng dụng phát âm thanh dưới nền (${audioApps[0].name})`,
        detail: `Thời gian hoạt động audio nền: ${names}. Âm thanh nền giữ CPU/audio codec thức và làm giảm thời gian chờ.`,
        action: 'Kiểm tra app nghe nhạc/podcast/thông báo thoại đang phát ngầm và tắt sau khi dùng.',
      });
    }

    const heavyCellApps = latestSession.apps.filter((a) => a.cellBytes >= 20 * 1024 * 1024);
    if (heavyCellApps.length > 0) {
      const names = heavyCellApps
        .slice(0, 3)
        .map((a) => `${a.name} (${formatDataSize(a.cellBytes)})`)
        .join(', ');
      insights.push({
        level: 'warn',
        title: `App dùng nhiều dữ liệu di động dưới nền (${heavyCellApps[0].name})`,
        detail: `Dữ liệu 4G/5G tiêu thụ: ${names}. Radio di động tốn pin hơn Wi-Fi đáng kể.`,
        action: 'Vào Cài đặt > Mạng di động, tắt dữ liệu di động cho các app không cần đồng bộ nền.',
      });
    }

    const heavyMemoryApps = latestSession.apps.filter(
      (a) => a.peakMemoryBytes >= 300 * 1024 * 1024
    );
    if (heavyMemoryApps.length > 0) {
      const names = heavyMemoryApps
        .slice(0, 3)
        .map((a) => `${a.name} (${formatMemoryBytes(a.peakMemoryBytes)})`)
        .join(', ');
      insights.push({
        level: 'info',
        title: `App ngốn RAM đỉnh cao (${heavyMemoryApps[0].name})`,
        detail: `Bộ nhớ đỉnh trong phiên: ${names}. RAM cao dễ khiến iOS đóng app nền rồi tự khởi động lại, gây tốn pin.`,
        action: 'Đóng app này khi không dùng và hạn chế mở nhiều app nặng cùng lúc.',
      });
    }

    // Trend across unplugged sessions
    const unplugged = analysis.powerSessions.filter((s) => !s.pluggedInDuration);
    if (unplugged.length >= 2) {
      const newest = unplugged[0];
      const prev = unplugged[1];
      if (newest.totalDrain - prev.totalDrain >= 5) {
        insights.push({
          level: 'warn',
          title: `Mức tụt pin lúc chờ tăng giữa các phiên (${prev.totalDrain}% → ${newest.totalDrain}%)`,
          detail: `So sánh 2 phiên không cắm sạc gần nhất: ${prev.timestamp.slice(0, 10)} tụt ${prev.totalDrain}%, ${newest.timestamp.slice(0, 10)} tụt ${newest.totalDrain}%.`,
          action: 'Xem lại app/tiến trình mới tăng CPU hoặc chạy nền trong phiên gần nhất.',
        });
      }
    }
  }

  // 3. Jetsam process CPU & memory pressure
  const procs = analysis.jetsamDelta
    ? analysis.jetsamDelta.processes
    : analysis.jetsamSnapshots[analysis.jetsamSnapshots.length - 1]?.processes || [];

  if (analysis.jetsamDelta) {
    const topDelta = analysis.jetsamDelta.processes.filter((p) => p.deltaCpuTime >= 30).slice(0, 4);
    if (topDelta.length > 0) {
      const names = topDelta.map((p) => `${p.name} (+${p.deltaCpuTime}s)`).join(', ');
      const maxDelta = topDelta[0].deltaCpuTime;
      insights.push({
        level: maxDelta >= 200 ? 'warn' : 'info',
        title: `Tiến trình tăng CPU mạnh nhất: ${topDelta[0].name} (+${topDelta[0].deltaCpuTime}s)`,
        detail: `Mức tăng CPU giữa 2 ảnh chụp Jetsam: ${names}.`,
        action: maxDelta >= 200
          ? 'Đây là nhóm tiến trình hệ thống/mạng hoạt động nhiều khi máy chờ. Thử tắt bớt đồng bộ nền, định vị nền hoặc để máy ổn định trên Wi-Fi khỏe.'
          : 'Theo dõi thêm nếu mức tăng này tiếp tục lớn qua các phiên.',
      });
    }
  }

  const latestJetsam = analysis.jetsamSnapshots[analysis.jetsamSnapshots.length - 1];
  if (latestJetsam?.largestProcess) {
    insights.push({
      level: 'info',
      title: `Tiến trình chiếm nhiều RAM nhất: ${latestJetsam.largestProcess}`,
      detail: `Ghi nhận trong ${latestJetsam.filename}.`,
      action: 'Nếu tiến trình này là app người dùng, hãy đóng app khi không dùng để giảm áp lực bộ nhớ và pin.',
    });
  }

  const aiDaemons = procs.filter(
    (p) => AI_DAEMONS.includes(p.name) && (p.deltaCpuTime > 60 || p.cpuTime > 300)
  );
  const cpuSpikes = analysis.cpuResources.filter(
    (c) => c.resourceType === 'cpu' && AI_DAEMONS.includes(c.appName)
  );

  if (aiDaemons.length > 0 || cpuSpikes.length > 0) {
    const names = Array.from(new Set([...aiDaemons.map((d) => d.name), ...cpuSpikes.map((c) => c.appName)]));
    insights.push({
      level: 'danger',
      title: 'Tiến trình hệ thống iOS lập chỉ mục / AI chạy ngầm quá tải',
      detail: `Phát hiện ${names.join(', ')} tiêu tốn CPU nền bất thường (mục Cài đặt > Pin mặc định sẽ ẩn các tiến trình này).`,
      action: 'Vào Cài đặt > Tìm kiếm & Siri, tắt gợi ý/lập chỉ mục cho các app không dùng; cắm sạc qua đêm có Wi-Fi để iOS hoàn tất lập chỉ mục.',
    });
  }

  // 4. Resource exceptions: generic CPU, wakeups, disk writes
  const otherCpuSpikes = analysis.cpuResources.filter(
    (c) => c.resourceType === 'cpu' && !AI_DAEMONS.includes(c.appName)
  );
  if (otherCpuSpikes.length > 0) {
    const names = Array.from(new Set(otherCpuSpikes.map((c) => c.appName)));
    const worst = Math.max(...otherCpuSpikes.map((c) => extractResourceRate(c) || 0));
    insights.push({
      level: 'warn',
      title: `Cảnh báo quá tải CPU: ${names.slice(0, 3).join(', ')}`,
      detail: `${otherCpuSpikes.length} báo cáo vượt ngưỡng CPU${worst ? ` (cao nhất ~${worst}%)` : ''}.`,
      action: 'Tắt app không dùng, cập nhật app lên bản mới và kiểm tra app nào chạy nền liên tục.',
    });
  }

  const wakeupItems = analysis.cpuResources.filter((c) => c.resourceType === 'wakeups');
  if (wakeupItems.length > 0) {
    const apps = Array.from(new Set(wakeupItems.map((c) => c.appName)));
    const maxRate = Math.max(...wakeupItems.map((c) => extractResourceRate(c) || 0));
    insights.push({
      level: 'warn',
      title: `Đánh thức CPU quá mức (wakeups): ${apps.slice(0, 3).join(', ')}`,
      detail: `${wakeupItems.length} báo cáo wakeups vượt ngưỡng${maxRate ? `, cao nhất ~${maxRate} wakeups/giây` : ''}. Wakeups liên tục ngăn CPU ngủ sâu.`,
      action: 'Giảm thông báo đẩy, tắt Background App Refresh và hạn chế app định vị/thông báo liên tục.',
    });
  }

  const diskItems = analysis.cpuResources.filter((c) => c.resourceType === 'diskwrites');
  if (diskItems.length > 0) {
    const apps = Array.from(new Set(diskItems.map((c) => c.appName)));
    const maxRate = Math.max(...diskItems.map((c) => extractResourceRate(c) || 0));
    insights.push({
      level: 'warn',
      title: `Ghi bộ nhớ flash quá mức: ${apps.slice(0, 3).join(', ')}`,
      detail: `${diskItems.length} báo cáo disk writes vượt ngưỡng${maxRate ? `, cao nhất ~${maxRate} MB/giây` : ''}.`,
      action: 'Tạm tắt đồng bộ Ảnh/iCloud Drive, sao lưu tự động hoặc app ghi log liên tục khi máy chờ.',
    });
  }

  // 5. Network / iCloud daemons
  const netDaemons = procs.filter(
    (p) =>
      ['wifid', 'CommCenter', 'cloudd'].includes(p.name) &&
      (p.deltaCpuTime > 40 || p.cpuTime > 600)
  );
  if (netDaemons.length > 0) {
    insights.push({
      level: 'info',
      title: `Tiến trình mạng & iCloud hoạt động nhiều (${netDaemons.map((d) => d.name).join(', ')})`,
      detail: 'Sóng di động/Wi-Fi yếu hoặc đồng bộ iCloud liên tục làm máy không ngủ sâu được.',
      action: 'Kiểm tra lại sóng Wi-Fi/4G nơi để máy chờ, hoặc tắt bớt đồng bộ iCloud Drive/Ảnh qua dữ liệu di động.',
    });
  }

  // 6. Crashes
  const crashGroups = new Map();
  for (const crash of analysis.crashes) {
    const key = crash.appName || 'Không rõ';
    const list = crashGroups.get(key) || [];
    list.push(crash);
    crashGroups.set(key, list);
  }
  for (const [appName, list] of crashGroups) {
    if (list.length >= 2) {
      insights.push({
        level: 'danger',
        title: `Ứng dụng bị crash lặp lại: ${appName} (${list.length} lần)`,
        detail: `Crash ghi nhận lúc: ${list.map((c) => c.timestamp || c.filename).slice(0, 4).join(', ')}.`,
        action: 'Cập nhật hoặc gỡ app này; nếu là app hệ thống, khởi động lại máy và cập nhật iOS.',
      });
    } else {
      insights.push({
        level: 'info',
        title: `Ứng dụng gặp crash: ${appName}`,
        detail: `${list[0].reason}${list[0].timestamp ? ` · ${list[0].timestamp}` : ''}`,
        action: 'Theo dõi nếu app tiếp tục bị đóng đột ngột, hãy cập nhật app lên bản mới nhất.',
      });
    }
  }

  return insights.sort((a, b) => (SEVERITY_ORDER[a.level] ?? 9) - (SEVERITY_ORDER[b.level] ?? 9));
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

  const result = {
    powerSessions,
    jetsamSnapshots,
    jetsamDelta,
    cpuResources,
    crashes,
    otherLogs,
    batteryHealth,
    errors,
  };
  result.insights = buildInsights(result);
  return result;
}
