import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseLogFile, analyzeFiles, buildInsights, getFriendlyAppName, decodeHashPayload } from '../web/js/parser.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOGS_DIR = path.resolve(__dirname, '../logs');

function readLog(name) {
  return fs.readFileSync(path.join(LOGS_DIR, name), 'utf8');
}

test('getFriendlyAppName maps known bundle IDs and falls back cleanly', () => {
  assert.equal(getFriendlyAppName('com.apple.AppStore'), 'App Store');
  assert.equal(getFriendlyAppName('com.thucnv.vietnam-lunarcalendar'), 'Lịch Vạn Niên');
  assert.equal(getFriendlyAppName('com.example.unknown'), 'com.example.unknown');
});

test('parseLogFile parses log-power session and defaults missing app_energy to 0', () => {
  const res = parseLogFile(
    'log-power-2026-12-19-063615.session',
    readLog('log-power-2026-12-19-063615.session')
  );
  assert.equal(res.kind, 'power');
  assert.equal(res.data.totalDrain, 51);
  assert.equal(res.data.energyConsumed, 5256998);
  assert.equal(res.data.pluggedInDuration, 0);

  const lunar = res.data.apps.find((a) => a.bundleId === 'com.thucnv.vietnam-lunarcalendar');
  assert.ok(lunar, 'Lunar calendar app should be present');
  assert.equal(lunar.bgEnergy, 5185);

  const sms = res.data.apps.find((a) => a.bundleId === 'com.apple.MobileSMS');
  assert.ok(sms, 'MobileSMS should be present');
  assert.equal(sms.bgEnergy, 0);
  assert.equal(sms.totalEnergy, 0);
});

test('analyzeFiles computes JetsamEvent delta even when files are out of order', () => {
  const later = readLog('JetsamEvent-2026-12-20-194755.ips');
  const earlier = readLog('JetsamEvent-2026-12-20-021625.ips');

  const result = analyzeFiles([
    { name: 'JetsamEvent-2026-12-20-194755.ips', text: later },
    { name: 'JetsamEvent-2026-12-20-021625.ips', text: earlier },
  ]);

  assert.equal(result.jetsamSnapshots.length, 2);
  assert.ok(result.jetsamDelta, 'jetsamDelta should be computed');

  const linkd = result.jetsamDelta.processes.find((p) => p.name === 'linkd');
  assert.ok(linkd);
  assert.ok(Math.abs(linkd.deltaCpuTime - 274.34) < 0.1, `Expected ~274.34, got ${linkd.deltaCpuTime}`);
});

test('parseLogFile parses cpu_resource exception logs', () => {
  const res = parseLogFile(
    'knowledgeconstructiond.cpu_resource-2026-12-14-074011.ips',
    readLog('knowledgeconstructiond.cpu_resource-2026-12-14-074011.ips')
  );
  assert.equal(res.kind, 'cpu_resource');
  assert.equal(res.data.appName, 'knowledgeconstructiond');
  assert.match(res.data.cpuLine, /96% cpu average/);
});

test('analyzeFiles handles 0-byte, malformed, and unknown files without throwing', () => {
  const result = analyzeFiles([
    { name: 'Analytics-2026-12-20-070059.ips.ca.synced', text: '' },
    { name: 'broken.ips', text: '{not valid json' },
    { name: 'log-power-2026-12-20-194929.session', text: readLog('log-power-2026-12-20-194929.session') },
  ]);

  assert.equal(result.powerSessions.length, 1);
  assert.equal(result.errors.length, 2);
});

test('decodeHashPayload decodes Base64 with 76-char line breaks from iOS Shortcuts', () => {
  const sample = readLog('log-power-2026-12-20-194929.session');
  const b64 = Buffer.from(sample, 'utf8').toString('base64');
  // Simulate iOS Shortcuts 76-char line wrapping
  const wrapped = b64.match(/.{1,76}/g).join('\n');
  const hash = `#data=${encodeURIComponent(wrapped)}&name=my-log.session`;

  const decoded = decodeHashPayload(hash);
  assert.ok(decoded);
  assert.equal(decoded.name, 'my-log.session');

  const parsed = analyzeFiles([decoded]);
  assert.equal(parsed.powerSessions.length, 1);
  assert.equal(parsed.powerSessions[0].totalDrain, 24);
});

test('parseLogFile parses wakeups_resource, diskwrites_resource, crash, and other iOS logs', () => {
  const wakeup = parseLogFile(
    'demo.wakeups_resource-2026-12-20-100000.ips',
    '{"bug_type":"202","app_name":"DemoApp","timestamp":"2026-12-20 10:00:00 +0700"}\nEvent: wakeups\nWakeups: 45001 wakeups over 150 seconds (300 wakeups per second average)'
  );
  assert.equal(wakeup.kind, 'cpu_resource');
  assert.equal(wakeup.data.resourceType, 'wakeups');
  assert.match(wakeup.data.detailLine, /45001 wakeups/);

  const crash = parseLogFile(
    'SomeApp-2026-12-20-100000.ips',
    '{"bug_type":"309","app_name":"SomeApp","timestamp":"2026-12-20 10:00:00 +0700"}\n{"procName":"SomeApp","exception":{"type":"EXC_CRASH","subtype":"SIGABRT"}}'
  );
  assert.equal(crash.kind, 'crash');
  assert.equal(crash.data.appName, 'SomeApp');
  assert.match(crash.data.reason, /EXC_CRASH/);

  const other = parseLogFile(
    'SFA-local.json-2026-12-20-195349.ips',
    '{"bug_type":"313","os_version":"iPhone OS 18.4","timestamp":"2026-12-20 19:53:49 +0700"}\n{}'
  );
  assert.equal(other.kind, 'other');
  assert.equal(other.data.bugType, '313');
});

test('parseLogFile merges last_value_CycleCount and NominalChargeCapacity from Analytics NDJSON', () => {
  const analytics = [
    '{"bug_type":"193","os_version":"iPhone OS 18.4"}',
    '{"message":{"last_value_CycleCount":1960},"name":"com.apple.power.battery"}',
    '{"message":{"last_value_NominalChargeCapacity":3349,"last_value_DesignCapacity":3943},"name":"com.apple.power.battery"}',
  ].join('\n');

  const res = parseLogFile('Analytics-2026-12-20-070059.ips', analytics);
  assert.equal(res.kind, 'analytics');
  assert.equal(res.data.cycleCount, 1960);
  assert.equal(res.data.nominalChargeCapacity, 3349);
  assert.equal(res.data.designCapacity, 3943);
});

test('buildInsights surfaces silent apps, GPS, AI daemons and resource rates from real logs', () => {
  const names = fs.readdirSync(LOGS_DIR);
  const entries = names.map((name) => ({
    name,
    text: fs.readFileSync(path.join(LOGS_DIR, name), 'utf8'),
  }));
  const analysis = analyzeFiles(entries);
  const insights = analysis.insights || buildInsights(analysis);
  assert.ok(insights.length > 0);

  assert.ok(insights.some((i) => i.title.includes('Lịch Vạn Niên')), 'silent third-party app insight');
  assert.ok(insights.some((i) => i.level === 'danger' && i.title.includes('lập chỉ mục')), 'AI daemon insight');
  assert.ok(insights.some((i) => i.title.includes('Tăng CPU mạnh nhất') || i.title.includes('tăng CPU mạnh nhất')), 'jetsam delta insight');
  assert.ok(insights.some((i) => i.title.includes('Mức tụt pin lúc chờ') || i.title.includes('Tụt')), 'standby drain insight');

  const order = { danger: 0, warn: 1, info: 2 };
  for (let i = 1; i < insights.length; i += 1) {
    assert.ok(order[insights[i - 1].level] <= order[insights[i].level], 'insights sorted by severity');
  }
});

test('buildInsights flags location, audio, cellular, memory, wakeups, disk writes and repeated crashes', () => {
  const powerPayload = {
    log_timestamp: '2026-12-20T12:00:00+0000',
    total_drain: 30,
    energy_consumed: 999999,
    plugged_in_duration: 0,
    machine_config: 'iPhone12,5',
    metrics: [
      {
        app_bundleid: 'com.example.heavy',
        power_metrics: {
          app_energy: { bg: { cpu: 900 }, fg: { cpu: 10 }, total: { cpu: 910 } },
          app_time: {
            bg_unplugged: { total: 900 },
            bg_total: { total: 900, location: 120, audio: 80 },
            fg_unplugged: 0,
            fg_total: 0,
          },
          network_io: {
            wifi: { totalUpload: 0, totalDownload: 0 },
            cellular: { totalUpload: 0, totalDownload: 30 * 1024 * 1024 },
          },
        },
        performance_metrics: { memory: { peak: 400 * 1024 * 1024 } },
      },
    ],
  };

  const analysis2 = analyzeFiles([
    { name: 'log-power-2026-12-20-120000.session', text: `{"bug_type":"278"}\n${JSON.stringify(powerPayload)}` },
    { name: 'Demo.wakeups_resource-2026-12-20-100000.ips', text: '{"bug_type":"202","app_name":"DemoApp","timestamp":"2026-12-20 10:00:00 +0700"}\nEvent: wakeups\nWakeups: 45001 wakeups over 150 seconds (300 wakeups per second average)' },
    { name: 'Demo.diskwrites_resource-2026-12-20-100000.ips', text: '{"bug_type":"202","app_name":"DemoApp","timestamp":"2026-12-20 10:00:00 +0700"}\nEvent: disk writes\nDisk writes: 12000 MB of writes over 150 seconds (80 MB/s average)' },
    { name: 'Crashy-2026-12-20-100000.ips', text: '{"bug_type":"309","app_name":"Crashy","timestamp":"2026-12-20 10:00:00 +0700"}\n{"procName":"Crashy","exception":{"type":"EXC_CRASH","subtype":"SIGABRT"}}' },
    { name: 'Crashy-2026-12-20-110000.ips', text: '{"bug_type":"309","app_name":"Crashy","timestamp":"2026-12-20 11:00:00 +0700"}\n{"procName":"Crashy","exception":{"type":"EXC_CRASH","subtype":"SIGABRT"}}' },
  ]);
  assert.equal(analysis2.powerSessions.length, 1);
  const heavy = analysis2.powerSessions[0].apps[0];
  assert.equal(heavy.bgLocationSec, 120);
  assert.equal(heavy.bgAudioSec, 80);
  assert.equal(heavy.peakMemoryBytes, 400 * 1024 * 1024);

  const titles = analysis2.insights.map((i) => i.title);
  assert.ok(titles.some((t) => t.includes('Tụt 30%')), 'standby drain insight');
  assert.ok(titles.some((t) => t.includes('chạy ngầm dù không mở')), 'silent app insight');
  assert.ok(titles.some((t) => t.includes('GPS/Định vị nền')), 'location insight');
  assert.ok(titles.some((t) => t.includes('phát âm thanh dưới nền')), 'audio insight');
  assert.ok(titles.some((t) => t.includes('dữ liệu di động')), 'cellular insight');
  assert.ok(titles.some((t) => t.includes('ngốn RAM')), 'memory insight');
  assert.ok(titles.some((t) => t.includes('wakeups')), 'wakeups insight');
  assert.ok(titles.some((t) => t.includes('ghi') || t.includes('Ghi bộ nhớ flash')), 'disk writes insight');
  assert.ok(titles.some((t) => t.includes('crash lặp lại')), 'repeated crash insight');

  const wakeInsight = analysis2.insights.find((i) => i.title.includes('wakeups'));
  assert.match(wakeInsight.detail, /300 wakeups\/giây/);
  const diskInsight = analysis2.insights.find((i) => i.title.includes('Ghi bộ nhớ flash'));
  assert.match(diskInsight.detail, /80 MB\/giây/);
});
