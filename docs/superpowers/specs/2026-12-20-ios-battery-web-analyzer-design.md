# Design Spec: iPhone Battery & Standby Log Analyzer Web App

**Date:** 2026-12-20  
**Status:** Approved for Spec Review  
**Workspace:** `d:\pupeteer\ios_debug\web\`

---

## 1. Purpose & Constraints
- **Goal:** Provide a mobile-friendly, zero-install Static Web App / PWA that runs 100% client-side in Safari (iOS) or desktop browsers, allowing users to drag-and-drop or select iOS diagnostic log files (exported from *Settings > Privacy & Security > Analytics & Improvements > Analytics Data*) to identify which apps and system daemons are consuming battery during standby/idle.
- **Privacy & Security:** All file parsing runs locally in browser memory via `File.text()`. No data is uploaded to any server.
- **Zero-Build Architecture:** Pure HTML, CSS, and ES Modules JavaScript (`index.html`, `styles.css`, `js/parser.js`, `js/ui.js`, `manifest.json`, `sw.js`). No Node.js/bundler required to run or host.

---

## 2. File Structure

```text
d:\pupeteer\ios_debug\
└── web\
    ├── index.html          # Mobile-first shell, dropzone, results containers, 3-step iOS guide
    ├── styles.css          # Responsive dark/light theme, cards, horizontal bar charts, badges
    ├── manifest.json       # PWA manifest for "Add to Home Screen" on iOS Safari
    ├── sw.js               # Service Worker for offline caching
    └── js\
        ├── parser.js       # Pure JS log parsers (no DOM dependency)
        └── ui.js           # File handling, state management, DOM rendering
```

---

## 3. Supported Log Formats & Parser (`js/parser.js`)

`parser.js` exports pure functions that accept `(filename, text)` and return structured objects, plus an aggregator `analyzeFiles(files)` that merges multiple files.

### 3.1 `log-power-*.session` (`bug_type: "278"`)
- Format: Line 1 is JSON header (`bug_type`, `os_version`), remaining lines are JSON object.
- Extracted fields:
  - Session metadata: `log_timestamp`, `total_drain` (%), `energy_consumed`, `plugged_in_duration` (seconds), `machine_config`, `os_version`.
  - Per-app metrics from `metrics[]`:
    - `app_bundleid` + friendly label lookup (e.g., `com.apple.AppStore` → `App Store`, `com.apple.mobileslideshow` → `Ảnh (Photos)`, etc., falling back to bundle ID).
    - `bgEnergy`: sum of `power_metrics.app_energy.bg` values.
    - `totalEnergy`: sum of `power_metrics.app_energy.total` values.
    - `bgUnpluggedSec`: `power_metrics.app_time.bg_unplugged.total`.
    - `bgTotalSec`: `power_metrics.app_time.bg_total.total`.
    - `fgUnpluggedSec`: `power_metrics.app_time.fg_unplugged`.
    - `wifiBytes` & `cellBytes`: sum of `totalUpload + totalDownload`.
  - Sorted by `bgEnergy` descending, then `bgUnpluggedSec` descending.

### 3.2 `JetsamEvent-*.ips`
- Format: Line 1 is JSON header, remaining lines are JSON object containing `processes[]`.
- Extracted fields:
  - `name`, `cpuTime` (seconds), `rpages`, `states[]` (classify `daemon` vs `active`/`frontmost`/`suspended`).
  - Timestamp parsed from JSON `timestamp` or filename (`YYYY-MM-DD-HHMMSS`).
  - **Multi-file Delta:** When ≥ 2 `JetsamEvent` files are loaded, sort chronologically and compute `deltaCpuTime` between the earliest and latest snapshot for matching process names.

### 3.3 `*.cpu_resource-*.ips` (`bug_type: "202"`)
- Format: Line 1 is JSON header (`app_name`, `timestamp`, `duration_ms`), followed by Apple Crash/Resource text report.
- Extracted fields:
  - `appName`, `timestamp`, `cpuLine` (parsed from `CPU: ...` line, e.g., `90 seconds cpu time over 93 seconds (96% cpu average)`).

### 3.4 `Analytics-*.ips` / `Analytics-*.ips.ca.synced` (NDJSON)
- Format: Newline-delimited JSON objects.
- Extracted fields: Scan for battery health records (`CycleCount`, `NominalChargeCapacity`, `DesignCapacity`, `MaximumCapacityPercent`, `DailyMaxSoc`, `DailyMinSoc`) if present.

### 3.5 Error Handling
- Unrecognized or malformed files are recorded in `errors[]` with filename and reason, without interrupting parsing of other valid files.

---

## 4. UI & User Flow (`index.html`, `styles.css`, `js/ui.js`)

1. **Header & Dropzone:**
   - Drag-and-drop area + large mobile-friendly **"Chọn tệp từ iPhone / Tệp"** button (`<input type="file" multiple>`).
   - **"Xóa / Làm mới"** button when results are loaded.
   - Collapsible **3-step iOS guide** explaining how to export from *Cài đặt > Quyền riêng tư & Bảo mật > Phân tích & Cải tiến > Dữ liệu Phân tích > Lưu vào Tệp*.
2. **Summary Cards:**
   - Total battery drain %, plugged-in duration, number of parsed files, and highlight of the top background offender (app or daemon).
   - Battery health card (shown when `Analytics` battery metrics are present).
3. **Tab / Section 1 — Ứng dụng hao pin lúc chờ (`log-power`):**
   - Session selector (if multiple `log-power` files are loaded) or aggregated view.
   - Ranked list with horizontal energy bar, `bg_E`, `bg_unplugged` time, and Wi-Fi/Cellular background data.
4. **Tab / Section 2 — Tiến trình hệ thống & Quá tải CPU (`JetsamEvent` + `cpu_resource`):**
   - Ranked list of top CPU-consuming processes, with `deltaCpuTime` badge when ≥ 2 `JetsamEvent` files are provided.
   - Filter toggle: *Tất cả* / *Chỉ Daemon hệ thống* / *App người dùng*.
   - List of CPU resource exception spikes (`*.cpu_resource-*.ips`).

---

## 5. Verification Plan
- **Parser unit test:** Run a Node/Python script or browser test against the real log files in `d:\pupeteer\ios_debug\logs\` (`log-power-2026-12-20-194929.session`, `log-power-2026-12-19-063615.session`, `JetsamEvent-2026-12-20-021625.ips`, `JetsamEvent-2026-12-20-194755.ips`, `*.cpu_resource-*.ips`) to verify exact numbers match our earlier Python analysis.
- **Browser UI test:** Serve `d:\pupeteer\ios_debug\web\` locally, open in headless browser (Playwright) at mobile viewport (`390x844`), upload the real log files, and verify rendered cards, tables, and zero console errors.
