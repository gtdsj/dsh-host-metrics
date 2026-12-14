# dsh-host-metrics

[![CI](https://github.com/gtdsj/dsh-host-metrics/actions/workflows/ci.yml/badge.svg)](https://github.com/gtdsj/dsh-host-metrics/actions/workflows/ci.yml)

[简体中文](README.zh.md) · [Architecture decisions](docs/DECISION.md)

A top-bar host metrics widget for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness). It shows the machine that runs the DSH Host — not a sandbox, not this browser tab — as a compact pill in the conversation header, and expands into a detail panel on hover.

![Host metrics pill and expanded panel in the DSH session header](assets/host-metrics-1.png?v=2)

*The pill sits in the session header; hover opens the panel. Rendered preview with a 2-vCPU Linux sample.*

## Why

DSH already reports what a session costs. This plugin answers a different, local question: *is the machine under pressure right now?* One glance at the header, one hover for the details, no terminal, no extra dashboard.

## Install

Requires DSH `0.2.2-rc.5` or newer on the 0.2 line, or `0.3.0-rc.1` or newer on the 0.3 line; Node `24.9.0+` (DSH's own floor), and `pnpm` on `PATH` — `dsh plugin` delegates installation to pnpm.

From npm:

```sh
dsh plugin --profile web add dsh-host-metrics
```

From a checkout of this repository (development):

```sh
dsh plugin --profile web add /absolute/path/to/dsh-host-metrics
```

The package declares `dsh.bundle`, so `dsh plugin` installs it and appends it to `dsh.profile.bundles`; the shipped patch inserts the enabled `host-metrics` row. Refresh the existing DSH Web page; if the widget does not appear, restart DSH Web. Verify the layer without booting:

```sh
dsh --profile web --dump-config | grep -A2 host-metrics
```

Remove it with:

```sh
dsh plugin --profile web remove dsh-host-metrics
```

## What it shows

The pill stays deliberately small: a severity dot, CPU and memory, plus the disk reading when the disk itself is running hot. Everything else is one hover away.

| Area | Default pill | Hover panel | Source and notes |
|---|---|---|---|
| CPU | `CPU 12%` | total, core count, 0–100 dial | `os.cpus()` deltas; first sample is a baseline |
| Memory | `MEM 43%` | used / total, dial | Linux `/proc/meminfo`, macOS `vm_stat`, Windows `os.freemem()` |
| Swap | — | used / total when swap exists | `/proc/meminfo` |
| Disk | `Disk 95%` when hot | used % of the configured filesystem | `statfs(diskPath)` (default: DSH's cwd) |
| Network | — | down / up rates for non-loopback interfaces (hidden where unavailable) | `/proc/net/dev` deltas (Linux) |
| Load | — | per-core % dial, 1 / 5 / 15 min in the tooltip (hidden on Windows) | `os.loadavg()` |
| Uptime | — | host uptime and DSH process uptime | `os.uptime()`, `process.uptime()` |
| Process | — | PID, RSS, heap | `process.memoryUsage()` |
| Process ranking | — | five busiest processes by CPU and by memory (ten when chosen) | `/proc/<pid>/stat` (Linux only; sampled on demand while the panel is open). CPU percentages are shares of the whole machine, the same unit as the pill |
| Host | — | chip model, core count, Node version, OS release | `os` |
| Temperature | — | hottest thermal zone | `/sys/class/thermal` (Linux) |
| Container | — | cgroup CPU quota / memory limit | cgroup v2 then v1 (Linux) |

Tone thresholds are fixed: `< 75%` normal, `75–89%` warning, `≥ 90%` danger. The pill uses the worst tone among CPU, memory, and disk. When a reading enters warning or danger, the panel opens with a **Worst:** line that names the most urgent metric (and how much disk is left), and the accessible pill label leads with the same metric.

## Interaction

- **Hover** the pill after 120 ms to open the panel; leaving closes it after 180 ms.
- **Click** pins the panel open; click again, press `Esc`, or click outside to close.
- **Keyboard**: focus the pill with `Tab`, press `Enter` or `Space` to open; focus moves into the panel.
- The panel is portalled to `body`, positioned from the pill, and clamped to the viewport; it repositions on resize and scroll.
- If the poll fails, the last values stay visible with a stale badge and a **Retry** button. If no data has ever arrived, the pill turns into an error indicator.
- The pill sits in the session header while a conversation is open, and in the top-right corner of the blank new-session home. Both surfaces share one poll loop.
- **Visibility**: hide the pill from **Settings → General → Host metrics display**. The switch itself is never hidden, so the same row turns it back on; the choice is kept per browser under `dsh.host-metrics.visible`.
- **Refresh interval**: **Settings → General → Refresh interval** offers 5 / 10 / 30 seconds or Follow Host, on every platform. It only changes how often this browser asks for data; the effective interval is the slower of this choice and the Host's `intervalMs`, never faster.
- **Process ranking**: **Settings → General → Process ranking** holds the row count (5 or 10) only. It applies to this browser and the row appears only where the Host can rank processes (Linux); other platforms do not show it.

Polling is demand-driven: one shared 2 s loop for all widgets, with no requests while the page is hidden, exponential backoff up to 15 s after failures, and a 5 s timeout. The client uses the payload's `intervalMs`, bounded to 1–60 s. The host samples independently; `GET /api/host-metrics` is an owner-only exact route that returns `503` until the first baseline tick exists.

## Resource footprint

The widget is designed for small hosts (2 vCPU / 2 GB is enough for DSH itself; the widget should not be the reason to resize).

- **Local sampling.** On macOS all clients share one `/usr/bin/vm_stat 5` process. It starts on demand when a GET requests a ready sample and stops after 30 seconds without a GET or when the plugin stops. Linux and Windows use no extra process.
- **Process ranking.** Linux only, and only while the panel is expanded: measured at **~4 ms of CPU per scan**. The first open needs two scans 500 ms apart (~8 ms) to compute percentages. A closed panel never scans, so the idle cost is zero; raising the row count from 5 to 10 adds under 1 KB of payload and no extra scanning. Request frequency follows the refresh interval.
- **CPU:** measured at **~1.5 ms of CPU per sample** on a 2-vCPU Linux host. At the default 2 s interval that is **~0.04% of both cores** (`0.5 samples/s × 1.5 ms`). Raising `intervalMs` to 5000 halves it.
- **Network:** one payload of **~1 KB** per request, plus **~0.5 KB** when the panel shows a ranking. One visible tab at the default interval is about **1.8 MB per hour**; polling stops while the page is hidden.
- **Memory:** no history buffer and no disk writes. The snapshot is one small JSON object (~1 KB); the client module is ~68 KB, loaded once from the DSH origin.
- These numbers are from the author's Linux host; exact readings vary with kernel and filesystem, but the order of magnitude is the same on any 2-core box.

## Configuration

The row accepts four optional fields; unknown fields are ignored.

```yaml
- id: host-metrics
  name: dsh-host-metrics
  config:
    intervalMs: 2000     # host sampling interval, 500..60000, default 2000
    diskPath: /          # filesystem to report, default process.cwd()
    includeHostname: false  # adds os.hostname() to the payload
    processScanMs: 2000  # minimum interval between process scans, 500..60000, default 2000
```

Changing `intervalMs` affects the host sampler. The client asks for a fresh payload on its own timer and never assumes the host interval.

The remaining process field affects Linux only. `processScanMs` is the shortest gap between scans while the panel stays open; extra client polls return the cached ranking. The browser's actual request interval is the slower of `intervalMs` and the refresh choice, and the stale check follows that effective interval so a 30-second choice does not look permanently stale.

The Settings rows store `dsh.host-metrics.poll-ms` (Follow Host or 5 / 10 / 30 seconds) and `dsh.host-metrics.top-rows` (5 / 10) per browser; clearing them restores the default. The refresh choice can only be slower, because the Host's `intervalMs` remains the floor.

The display switch is a browser preference, not part of this row config: it is stored per browser profile (`dsh.host-metrics.visible`, absent meaning shown), and hiding the pill stops the polling loop rather than only dimming it.

## Privacy

- Everything is read on the Host via Node APIs, `/proc`, `/sys` and, on macOS, `vm_stat` launched directly without a shell. No external requests or telemetry.
- The route is registered through the Host Connection service as an exact, owner-only route (`/api/host-metrics`); it is not a public API.
- The hostname is omitted by default. Memory, disk, and process details stay local to the page.
- The ranking reads process names (kernel-truncated to 15 characters), cumulative CPU time and resident memory only; command lines are never read, so arguments such as tokens cannot reach the page.
- Network, thermal and the process ranking are Linux-only; container limits appear only when cgroups expose them.

## Compatibility

| Platform | CPU / memory / disk / process | Load | Network | Thermal | Process ranking | cgroup |
|---|---|---|---|---|---|---|
| Linux | yes | yes | yes | usually | yes | v2 and v1 |
| macOS | yes | yes | — | — | — | — |
| Windows | yes | — | — | — | — | — |

On macOS the sampler estimates used memory as `physical bytes − (free + file-backed) × page size`. It reads the page size and column names from `vm_stat` and shares the latest row across requests. The stream updates every 5 seconds independently of `intervalMs`. The estimate can differ from Activity Monitor’s Memory Used. Widget colors reflect usage thresholds independently of macOS memory pressure.

If the first row takes over 1 second, output is malformed, the process exits or no fresh row arrives for 12 seconds, requests fall back to `process.availableMemory()` and then `os.freemem()`. A new GET can retry after 30 seconds. The API reports `memory.source` as `vm_stat` or `os` on macOS.

Windows disk stats use `fs.statfs`. If the runtime or filesystem cannot provide them, the disk row is hidden without failing the sample.

CPU percentages need two samples ~500 ms apart, so the first payload after boot has `usagePct: null`. That is expected and resolves on the next tick.

## Development

```sh
npm test        # node --test: parsers, sampler, host route, client contract
```

No build step and no runtime dependencies. `index.js` is the Host half, `src/host/` the sampler and pure parsers, `client.js` the classic-script client module registered through `window.__ModuleLoader__`, and `cordis.patch.yml` the bundle layer.

The client contract test evaluates `client.js` in a VM with a stubbed module loader, asserting the slot id, registration metadata, locale dictionaries, and scoped CSS. The sampler tests check ranges on the real host and use fixed inputs to verify macOS memory estimates and fallback behavior.

## Limitations

- History is kept only in the page (30 samples); nothing is stored, exported, or alerted on.
- Linux readings are the most complete; other platforms degrade to the fields in the table above.
- If macOS cannot report available memory, the fallback counts cached pages as used and can overstate usage.
- Load averages are not normalized by design; the panel shows both raw values and the per-core hint.
- This is a monitor, not a profiler: there is no thread view, no sort switching, no history charts and no process killer; the ranking appears only while the panel is open, and reads names and numbers only.

## License

MIT. See [LICENSE](LICENSE).
