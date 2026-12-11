# dsh-host-metrics

[![CI](https://github.com/gtdsj/dsh-host-metrics/actions/workflows/ci.yml/badge.svg)](https://github.com/gtdsj/dsh-host-metrics/actions/workflows/ci.yml)

[English](README.md) · [决策记录](docs/DECISION.md)

[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的顶栏主机资源小组件。它展示的是**运行 DSH Host 的那台机器**（不是沙箱，也不是浏览器所在设备）：对话页顶栏一个紧凑药丸，悬停展开详情面板。

```text
对话顶栏：   ...   (  CPU 12% · 内存 43% )   [ 模型 ▾ ]
                          │ 悬停 / 点击
                          ▼
                ┌──────────────────────────────┐
                │ CPU                     12%  │
                │ ▁▂▁▃▂▁▁▂▃▂▁▁▂▁▃▂▁▁▂▃▁▂▁▁▂▃▂ │
                │ 内存                    43%  │
                │ ████████████░░░░░░░░░░░░░    │
                │ 磁盘 (/)                61%  │
                │ 网络   ↓ 1.2 MB/s  ↑ 84 KB/s │
                │ 负载 1/5/15  0.42 · 0.55 · 0.61│
                │ 运行时长、Node、处理器、温度、PID │
                └──────────────────────────────┘
```

## 为什么做

DSH 已经能告诉你一次会话花了多少 token；这个插件回答另一个更本地的问题：**这台机器现在有没有压力？** 顶栏一眼可见，悬停看细节，不开终端、不另开监控面板。

## 安装

要求 DSH `0.2.2-rc.5` 及以上（0.2 系列）、Node `24.9.0+`（与 DSH 自身的下限一致），并且 `PATH` 里有 `pnpm`；`dsh plugin` 会把安装委托给 pnpm。

从 npm 安装：

```sh
dsh plugin --profile web add dsh-host-metrics
```

从本仓库的 checkout 安装（开发用）：

```sh
dsh plugin --profile web add /absolute/path/to/dsh-host-metrics
```

包内声明了 `dsh.bundle`，因此 `dsh plugin` 会安装它、追加到 `dsh.profile.bundles`，并用随包的 patch 插入已启用的 `host-metrics` 行。刷新现有的 DSH Web 页面即可；如果没有出现，再重启 DSH Web。不启动也可以验证这一层：

```sh
dsh --profile web --dump-config | grep -A2 host-metrics
```

卸载：

```sh
dsh plugin --profile web remove dsh-host-metrics
```

## 展示内容

药丸刻意保持很小：一个严重度圆点，加上 CPU 与内存；磁盘本身偏高时，再多一个磁盘读数。其余信息都在悬停后出现。

| 指标 | 默认药丸 | 悬停面板 | 来源与说明 |
|---|---|---|---|
| CPU | `CPU 12%` | 总使用率、核数、0–100 迷你曲线 | `os.cpus()` 差值；第一次采样只建立基线 |
| 内存 | `内存 43%` | 已用 / 总量、可用量、进度条、曲线 | `/proc/meminfo`；macOS/Windows 回退到 `os.totalmem()` |
| 交换分区 | — | 存在 swap 时显示已用 / 总量 | `/proc/meminfo` |
| 磁盘 | 偏高时 `磁盘 95%` | 指定文件系统的已用比例 | `statfs(diskPath)`，默认 DSH 的当前目录 |
| 网络 | — | 非回环网卡的上下行速率 | `/proc/net/dev` 差值（Linux） |
| 负载 | — | 1 / 5 / 15 分钟负载，附每核归一化提示 | `os.loadavg()`（Windows 不提供） |
| 运行时长 | — | 主机 uptime 与 DSH 进程 uptime | `os.uptime()`、`process.uptime()` |
| 进程 | — | PID、RSS、堆内存 | `process.memoryUsage()` |
| 主机 | — | 处理器型号、核数、Node 版本、系统版本 | `os` |
| 温度 | — | 最热的 thermal zone | `/sys/class/thermal`（Linux） |
| 容器 | — | cgroup CPU 配额 / 内存上限 | cgroup v2，其次 v1（Linux） |

严重度阈值固定：`< 75%` 正常，`75–89%` 警告，`≥ 90%` 危险。药丸取 CPU、内存、磁盘三者中最差的一档。任一读数进入警告或危险时，面板顶部会出现一行 **最紧张：**，直接点名最该处理的指标（磁盘还附带剩余空间），药丸的无障碍标签也把这一项放在最前面。

## 交互

- **悬停** 120 ms 后打开面板；移出后 180 ms 关闭。
- **点击** 将面板固定；再次点击、按 `Esc`、点击面板外部都会关闭。
- **键盘**：`Tab` 聚焦药丸，`Enter` / `Space` 打开并固定，焦点进入面板。
- 面板通过 portal 挂到 `body`，按药丸位置定位并限制在视口内；窗口缩放、滚动或内容变高时重新定位。
- 轮询失败时保留最后一次数据，显示“数据已过期”标记和**重试**按钮；从未拿到数据时药丸变成错误态。
- 会话打开时药丸位于会话头部；新会话的空白首页显示在右上角。两个位置共享同一个轮询循环。
- **显示开关**：在 **设置 → 通用 → 主机资源显示** 里关闭或开启。开关所在的行本身不会隐藏，关闭后回到同一行即可重新开启；偏好按浏览器保存在 `dsh.host-metrics.visible`。
- 轮询按需启动：所有组件共享一个 2 s 循环，页面隐藏时不发请求，失败后退避至最长 15 s，请求超时 5 s。客户端使用返回负载里的 `intervalMs`，并限制在 1–60 s。

Host 侧独立采样；`GET /api/host-metrics` 是仅限本机所有者（owner-only）的精确路由，在第一次基线采样完成前返回 `503`，响应带 `no-store`。

## 资源开销

这个组件是为小机器设计的（2 vCPU / 2 GB 跑 DSH 本身已经够紧张，不应该因为监控组件再加配置）。

- **没有额外进程、没有守护进程。** 采样器运行在现有 DSH Host 进程里，直接读 `os`、`/proc`、`/sys`。
- **CPU**：在 2 vCPU Linux 上实测**每次采样约 1.5 ms CPU**。默认 2 s 一次，约等于**双核的 0.04%**（每秒 0.5 次 × 1.5 ms）。把 `intervalMs` 改成 5000 可再减半。
- **网络**：一次负载约 **1 KB**。一个可见标签页按默认间隔约 **1.8 MB/小时**；页面隐藏时停止轮询。
- **内存**：不保留历史、不写磁盘。快照就是一个约 1 KB 的 JSON 对象；客户端模块约 57 KB，从 DSH 同源加载一次。
- 以上数字来自作者的 Linux 主机；具体数值会随内核和文件系统略有差异，但 2 核机器上的量级相同。

## 配置

插件行支持三个可选字段，未知字段会被忽略：

```yaml
- id: host-metrics
  name: dsh-host-metrics
  config:
    intervalMs: 2000        # host 采样间隔，500..60000，默认 2000
    diskPath: /             # 要报告的文件系统，默认 process.cwd()
    includeHostname: false  # 是否把 os.hostname() 放进负载
```

`intervalMs` 影响 Host 采样频率；客户端按自己的定时器拉取，不假设 Host 的间隔。

显示开关属于浏览器偏好，不在这一行的 YAML 配置里：它按浏览器 profile 保存（`dsh.host-metrics.visible`，无此键即显示）；隐藏药丸时会停掉轮询循环，而不只是把界面调暗。

## 隐私

- 全部数据在 Host 机器上通过 Node `os`、`/proc`、`/sys` 读取，不访问外部服务，不上报遥测。
- 路由通过 Host Connection 注册为精确的、仅限所有者的 `/api/host-metrics`，不是公开 API。
- 默认不暴露 hostname；内存、磁盘、进程信息只留在本页面。
- 网络与温度仅 Linux 可用；容器限制仅在 cgroup 暴露时出现。

## 兼容性

| 平台 | CPU / 内存 / 磁盘 / 进程 | 负载 | 网络 | 温度 | cgroup |
|---|---|---|---|---|---|
| Linux | 是 | 是 | 是 | 通常可用 | v2 与 v1 |
| macOS | 是 | 是 | — | — | — |
| Windows | 是 | — | — | — | — |

macOS 的内存来自 `os.freemem()` 估算，文件缓存会算作已用，百分比通常高于“活动监视器”的已用内存；Windows 磁盘使用 `fs.statfs`，运行时或文件系统不支持时该行隐藏，不影响整次采样。

CPU 百分比需要相隔约 500 ms 的两次采样，所以启动后的第一份负载里 `usagePct` 为 `null`；这是预期行为，下一次 tick 就会恢复。

## 开发

```sh
npm test        # node --test：解析器、采样器、Host 路由、客户端契约
```

无构建步骤，无运行时依赖。`index.js` 是 Host 半边，`src/host/` 是采样器与纯解析函数，`client.js` 是通过 `window.__ModuleLoader__` 注册的 classic-script 客户端模块，`cordis.patch.yml` 是 bundle 层。

客户端契约测试会在 VM 里用 stub 模块加载器执行 `client.js`，断言 slot id、注册元数据、语言词典与 scoped CSS。采样器测试读取真实机器，只断言形状和范围，并验证单个数据源失败时能优雅降级。

## 局限

- 历史只存在页面内（30 个样本），不落盘、不导出、不告警。
- Linux 数据最完整；其他平台按上表降级。
- macOS 的内存回退把 cache 算作已用，百分比可能高于“活动监视器”。
- 负载不做归一化；面板同时展示原始值和每核提示。
- 它是监视器，不是 profiler：单进程明细和历史图表不在范围内。

## 许可证

MIT，见 [LICENSE](LICENSE)。