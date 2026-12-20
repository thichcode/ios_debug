import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseLogFile, analyzeFiles, getFriendlyAppName, decodeHashPayload } from '../web/js/parser.js';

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
