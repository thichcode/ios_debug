# iPhone Battery & Standby Log Analyzer Web App Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a 100% client-side, zero-build Static Web App / PWA that lets iPhone users drag-and-drop or select iOS diagnostic log files on their phone (without USB) to identify which apps and system daemons are draining battery during standby.

**Architecture:** Pure ES Module JavaScript (`js/parser.js` for log parsing, `js/ui.js` for DOM rendering and file/drag-drop handling), mobile-first `index.html` + `styles.css`, and PWA `manifest.json` + `sw.js` for offline use.

**Tech Stack:** HTML5, CSS3, Vanilla ES Modules JS, `node --test` (v22+) for parser unit tests, Python `http.server` + Playwright for mobile UI verification.

**Spec:** `docs/superpowers/specs/2026-12-20-ios-battery-web-analyzer-design.md`

## Global Constraints
- 100% client-side processing in browser memory (`File.text()`); zero server uploads.
- Zero-build static files under `d:\pupeteer\ios_debug\web\` (no Node/bundler required at runtime).
- Mobile-first UI optimized for iOS Safari (`390x844` viewport) with dark/light mode support.
- Malformed or unsupported files must be reported in `errors[]` without breaking valid files.

## Review Focus
- Empty file or truncated `.ips` / `.session` file (e.g., 0-byte `Analytics-*.ips.ca.synced`) must be safely skipped with a clear error message, not crash `JSON.parse`.
- `log-power-*.session` with missing `app_energy` or `network_io` fields on some app entries must default those metrics to `0` instead of `NaN`.
- Multiple `JetsamEvent` files loaded out of chronological order must still compute `deltaCpuTime` from earliest to latest timestamp.
- Selecting `0` files or cancelling the file picker must leave the current state intact without errors.
- XSS safety: untrusted `app_bundleid`, process `name`, or `filename` strings must be escaped or rendered via `textContent` rather than raw `innerHTML`.

---

### Task 1: Pure Log Parser Module (`js/parser.js`)

**Files:**
- Create: `d:\pupeteer\ios_debug\web\js\parser.js`
- Test: `d:\pupeteer\ios_debug\tests\parser.test.mjs`

**Interfaces:**
- Produces:
  - `parseLogFile(filename, text)` → `{ kind: 'power'|'jetsam'|'cpu_resource'|'analytics'|'unknown', data?, error? }`
  - `analyzeFiles(fileEntries)` (where `fileEntries` is `Array<{ name: string, text: string }>`) → `{ powerSessions, jetsamSnapshots, jetsamDelta, cpuResources, batteryHealth, errors }`
  - `getFriendlyAppName(bundleId)` → `string`

- [ ] **Step 1: Write the failing test** (`tests/parser.test.mjs`) testing:
  - Parsing `logs/log-power-2026-12-20-194929.session` and `logs/log-power-2026-12-19-063615.session` (verifying `totalDrain`, `energyConsumed`, `com.thucnv.vietnam-lunarcalendar` `bgEnergy === 5185` on 19/12, missing `app_energy` defaulting to `0`).
  - Parsing `logs/JetsamEvent-2026-12-20-021625.ips` and `logs/JetsamEvent-2026-12-20-194755.ips` (even in reverse order) and verifying `knowledgeconstructiond` `cpuTime` and `deltaCpuTime` for `linkd` (~`274.34s`).
  - Parsing `logs/knowledgeconstructiond.cpu_resource-2026-12-14-074011.ips` (`bug_type: 202`).
  - Handling 0-byte / malformed files gracefully in `errors[]`.
- [ ] **Step 2: Run test to verify it fails**
  Run: `node --test d:\pupeteer\ios_debug\tests\parser.test.mjs`
  Expected: FAIL (module not found).
- [ ] **Step 3: Implement `d:\pupeteer\ios_debug\web\js\parser.js`**
  Implement `getFriendlyAppName`, `parseLogFile`, and `analyzeFiles`.
- [ ] **Step 4: Run tests to verify they pass**
  Run: `node --test d:\pupeteer\ios_debug\tests\parser.test.mjs`
  Expected: All tests PASS.

---

### Task 2: Mobile-First UI, PWA Shell & End-to-End Verification

**Files:**
- Create: `d:\pupeteer\ios_debug\web\index.html`
- Create: `d:\pupeteer\ios_debug\web\styles.css`
- Create: `d:\pupeteer\ios_debug\web\js\ui.js`
- Create: `d:\pupeteer\ios_debug\web\manifest.json`
- Create: `d:\pupeteer\ios_debug\web\sw.js`

**Interfaces:**
- Consumes: `analyzeFiles`, `getFriendlyAppName` from `./parser.js`.

- [ ] **Step 1: Create `manifest.json` and `sw.js`** for offline PWA support and iOS "Add to Home Screen" metadata.
- [ ] **Step 2: Create `index.html` and `styles.css`** with:
  - Mobile-first responsive layout (`390x844` friendly), automatic dark/light theme (`prefers-color-scheme`).
  - Drag-and-drop zone + large file picker button (`<input type="file" multiple>`).
  - Collapsible 3-step Vietnamese guide on how to export logs on iPhone without USB.
  - Summary cards, "Hao pin lúc chờ (log-power)" section, "Tiến trình hệ thống & Quá tải CPU (Jetsam + cpu_resource)" section with filter (*Tất cả* / *Daemon hệ thống* / *App*), and error banner.
- [ ] **Step 3: Create `js/ui.js`** connecting drag-and-drop, file input, `analyzeFiles`, safe DOM rendering (`textContent`), session selector, and process filter.
- [ ] **Step 4: Verify in real browser (Playwright) at mobile viewport (`390x844`)**
  Serve `d:\pupeteer\ios_debug\web` via Python `http.server`, upload the real log files from `d:\pupeteer\ios_debug\logs\`, verify zero console errors, verify rendered summary numbers, app rankings, and Jetsam delta.
