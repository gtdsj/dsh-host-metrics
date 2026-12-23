# dsh-host-metrics

[![CI](https://github.com/gtdsj/dsh-host-metrics/actions/workflows/ci.yml/badge.svg)](https://github.com/gtdsj/dsh-host-metrics/actions/workflows/ci.yml)

[English](README.md) · [决策记录](docs/DECISION.md)

[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的顶栏主机资源小组件。它展示的是**运行 DSH Host 的那台机器**（不是沙箱，也不是浏览器所在设备）：对话页顶栏一个紧凑药丸，悬停展开详情面板。

![DSH 会话顶栏中的主机资源药丸与展开面板](assets/host-metrics-1.png?v=2)

*药丸位于会话顶栏，悬停展开面板。预览图，数据取自 2 vCPU 的 Linux 主机。*

## 为什么做

DSH 已经能告诉你一次会话花了多少 token；这个插件回答另一个更本地的问题：**这台机器现在有没有压力？** 顶栏一眼可见，悬停看细节，不开终端、不另开监控面板。

## 安装

要求 DSH `0.2.2-rc.5` 及以上（0.2 系列），或 `0.3.0-rc.1` 及以上（0.3 系列）；Node `24.9.0+`（与 DSH 自身的下限一致），并且 `PATH` 里有 `pnpm`；`dsh plugin` 会把安装委托给 pnpm。

从 npm 安装：

```sh
dsh plugin --profile <profile> add dsh-host-metrics
```

从本仓库的 checkout 安装（开发用）：

```sh
dsh plugin --profile <profile> add /absolute/path/to/dsh-host-metrics
```

把 `<profile>` 换成实际使用的 profile 名：浏览器 Web 用 `web`，桌面版用 `desktop`，自定义 profile 用它的名称（也就是 `$DSH_HOME/profiles/` 下的目录名）。每个 profile 有各自的插件列表，装到 `web` 不会让桌面版也装上。包内声明了 `dsh.bundle`，因此 `dsh plugin` 会安装它、追加到 `dsh.profile.bundles`，并用随包的 patch 插入已启用的 `host-metrics` 行。刷新现有页面；如果没有出现，再重启 DSH Web 或桌面版。不启动也可以验证这一层：

```sh
dsh --profile <profile> --dump-config | grep -A2 host-metrics
```

卸载：

```sh
dsh plugin --profile <profile> remove dsh-host-metrics
```

## 展示内容

药丸刻意保持很小：一个严重度圆点，加上 CPU 与内存；磁盘本身偏高时，再多一个磁盘读数。其余信息都在悬停后出现。

| 指标 | 默认药丸 | 悬停面板 | 来源与说明 |
|---|---|---|---|
| CPU | `CPU 12%` | 总使用率、有效核数、0–100 表盘 | `os.cpus()` 差值；有 cgroup CPU 配额或 cpuset 限制时用 cgroup 用量 ÷ 有效核数；第一次采样只建立基线 |
| 内存 | `内存 43%` | 已用 / 总量、表盘 | Linux 用 `/proc/meminfo`；有 cgroup 内存上限时沿父链取有效限额和对应 cgroup 的用量（扣除 `inactive_file`）；macOS 用 `vm_stat`，Windows 用 `os.freemem()` |
| 交换分区 | — | 存在 swap 时显示已用 / 总量 | `/proc/meminfo`；容器内存模式下取 cgroup 的有限 swap 限额 |
| 磁盘 | 偏高时 `磁盘 C: 95%` | 指定卷的已用比例，表盘标出卷标识 | `statfs(diskPath)`，默认取 DSH 数据目录（`$DSH_HOME`，通常 `~/.dsh`），未设置时用用户主目录 |
| 网络 | — | 非回环网卡的上下行速率（不可用时不显示） | `/proc/net/dev` 差值（Linux） |
| 负载 | — | 每核百分比表盘，1 / 5 / 15 分钟负载见提示（Windows 上不显示） | `os.loadavg()` |
| 运行时长 | — | 主机 uptime 与 DSH 进程 uptime | `os.uptime()`、`process.uptime()` |
| 进程 | — | PID、RSS、堆内存 | `process.memoryUsage()` |
| 进程榜 | — | CPU 与内存各前 5（可在设置里调为 10）的进程名和数值 | `/proc/<pid>/stat`（仅 Linux；面板展开时按需采样）；CPU 百分比按有效 CPU 容量，与药丸同口径 |
| 主机 | — | 处理器型号、Node 版本、系统版本 | `os` |
| 温度 | — | 最热的 thermal zone | `/sys/class/thermal`（Linux） |
| 容器 | — | cgroup 有效 CPU 上限 / 内存上限 | cgroup v2，其次 v1（Linux） |

严重度阈值固定：`< 75%` 正常，`75–89%` 警告，`≥ 90%` 危险。药丸取 CPU、内存、磁盘三者中最差的一档。任一读数进入警告或危险时，面板顶部会出现一行 **最紧张：**，直接点名最该处理的指标（磁盘还附带剩余空间），药丸的无障碍标签也把这一项放在最前面。

磁盘读数只覆盖**一个卷**，并带上卷标识：Windows 显示盘符（如 `C:`、`D:`），Linux 和 macOS 显示该卷在文件树中的位置（挂载点或根路径）。标识会出现在悬停面板的磁盘表盘、磁盘偏高时的药丸，以及「最紧张」行；没有标识的旧数据仍退回只写“磁盘”。默认监测 DSH 数据目录 `$DSH_HOME`（通常 `~/.dsh`）所在卷，未设置时取用户主目录所在卷；插件不跟随当前会话的工作区，也不使用 DSH 的安装目录。要看另一块盘，在插件配置里设置 `diskPath`。统计的是整个卷的已用率，不是所选目录的大小。

cgroup 目录按 `/proc/self/cgroup` 和 `/proc/self/mountinfo` 解析，从当前 cgroup 沿父目录一直走到挂载根，支持 cgroup v2 和 v1。内存和 CPU 分别取父链上**最小的有限硬限额**；已用取真正设置这个限额的那个 cgroup（多个祖先限额相同时取更上层，因为它包含兄弟 cgroup 的消耗）。

- **内存**：有有限 `memory.max` 时，已用取该 cgroup 的 `memory.current − inactive_file`（扣除可回收的文件缓存），总量取 `min(memory.max, 宿主机内存)`；swap 取该 cgroup 的有限 swap 限额，没有有限限额时隐藏。限额为 `max` 或 cgroup 读不到时回退到宿主机内存。
- **CPU**：有效容量取 `cpu.max` 配额核心数、`cpuset.cpus.effective` 可用 CPU 数与宿主机核数的最小值；已用取同一 cgroup 的 `cpu.stat` 中 `usage_usec` 两次采样差值（v1 用 `cpuacct.usage`），百分比 = 已用核心 ÷ 有效容量。没有 CPU 配额和 cpuset 限制时仍用 `os.cpus()` 的整机读数；`cpu.weight` 只是相对调度权重，不算可用容量。

## 交互

- **悬停** 120 ms 后打开面板；移出后 180 ms 关闭。
- **点击** 将面板固定；再次点击、按 `Esc`、点击面板外部都会关闭。
- **键盘**：`Tab` 聚焦药丸，`Enter` / `Space` 打开并固定，焦点进入面板。
- 面板通过 portal 挂到 `body`，按药丸位置定位并限制在视口内；窗口缩放、滚动或内容变高时重新定位。
- 轮询失败时保留最后一次数据，显示“数据已过期”标记和**重试**按钮；从未拿到数据时药丸变成错误态。
- 会话打开时药丸位于会话头部；新会话的空白首页显示在右上角。两个位置共享同一个轮询循环。
- **显示开关**：在 **设置 → 通用 → 主机资源显示** 里关闭或开启。开关所在的行本身不会隐藏，关闭后回到同一行即可重新开启；偏好按浏览器保存在 `dsh.host-metrics.visible`。
- **刷新间隔**：在 **设置 → 通用 → 刷新间隔** 里选 5 / 10 / 30 秒，或跟随 Host。所有平台都能用，只影响当前浏览器的请求频率；实际间隔取它与 Host 的 `intervalMs` 中较大的那个，只能更慢，不能更快。
- **进程榜**：在 **设置 → 通用 → 进程榜** 里调显示条数（5 / 10）。条数只影响当前浏览器；这一行只在 Host 能提供进程榜时出现（Linux），其他平台不显示。
- 轮询按需启动：所有组件共享一个 2 s 循环，页面隐藏时不发请求，失败后退避至最长 15 s，请求超时 5 s。客户端使用返回负载里的 `intervalMs`，并限制在 1–60 s。

Host 侧独立采样；`GET /api/host-metrics` 是仅限本机所有者（owner-only）的精确路由，在第一次基线采样完成前返回 `503`，响应带 `no-store`。

## 资源开销

这个组件是为小机器设计的（2 vCPU / 2 GB 跑 DSH 本身已经够紧张，不应该因为监控组件再加配置）。

- **本地采样**。macOS 上所有客户端共享一个 `/usr/bin/vm_stat 5` 进程。首个读取已就绪样本的 GET 请求会启动它，连续 30 秒没有 GET 请求或插件停用时会结束它。Linux 和 Windows 不启动额外进程。
- **进程榜**。只在 Linux 上、面板展开时按需扫描 `/proc`；实测**每次约 4 ms CPU**，首次打开需要相隔 500 ms 的两次扫描（约 8 ms）才能算出百分比。面板不展开就完全不扫，代价为零；显示条数从 5 调到 10 只多不到 1 KB 负载，不增加扫描。请求频率受「刷新间隔」控制。
- **CPU**：在当前 2 vCPU Linux（无 cgroup 硬限额）上实测**每次采样约 3.3 ms CPU**（加入 cgroup 父链读取前约 1.5 ms）。默认 2 s 一次，约占**双核总算力的 0.08%**（每秒 0.5 次 × 3.3 ms）。把 `intervalMs` 改成 5000 可再减半。
- **网络**：一次负载约 **1 KB**；面板展开且请求进程榜时多约 **0.5 KB**。一个可见标签页按默认间隔约 **1.8 MB/小时**；页面隐藏时停止轮询。
- **内存**：不保留历史、不写磁盘。快照就是一个约 1 KB 的 JSON 对象；客户端模块约 69 KB，从 DSH 同源加载一次。
- 以上数字来自作者的 Linux 主机；具体数值会随内核和文件系统略有差异，但 2 核机器上的量级相同。

## 配置

插件行支持四个可选字段，未知字段会被忽略：

```yaml
- id: host-metrics
  name: dsh-host-metrics
  config:
    intervalMs: 2000        # host 采样间隔，500..60000，默认 2000
    diskPath: /             # 要报告的卷（Windows 如 D:/）；默认 DSH 数据目录或用户主目录
    includeHostname: false  # 是否把 os.hostname() 放进负载
    processScanMs: 2000     # 进程榜的最短扫描间隔，500..60000，默认 2000
```

`intervalMs` 影响 Host 采样频率；客户端按自己的定时器拉取，不假设 Host 的间隔。

`diskPath` 可以是目录或文件，插件按它所在的卷读取 `statfs`；Windows 上写 `D:/` 就监测 D:。默认取 `$DSH_HOME`（通常是 `~/.dsh`），没有该变量时取用户主目录，因此不再依赖 DSH Host 的启动目录。换盘要改插件配置；设置页目前没有磁盘选择项。

进程榜在 Host 侧只剩 `processScanMs`：它控制面板保持展开期间的最短重扫间隔，客户端即使每次轮询都带参数过来，Host 也不会扫得更勤。浏览器的实际请求间隔取 `intervalMs` 与「刷新间隔」偏好中较大的那个；数据过期判定也按这个有效间隔计算，选 30 秒不会因为比 Host 采样慢就一直显示过期。

设置页里的「刷新间隔」与「进程榜」行分别对应 `dsh.host-metrics.poll-ms`（跟随 Host 或 5 / 10 / 30 秒）和 `dsh.host-metrics.top-rows`（5 / 10），都按浏览器保存，清空即回到默认。刷新间隔只能调慢，因为 Host 的 `intervalMs` 仍是下限。

显示开关属于浏览器偏好，不在这一行的 YAML 配置里：它按浏览器 profile 保存（`dsh.host-metrics.visible`，无此键即显示）；隐藏药丸时会停掉轮询循环，而不只是把界面调暗。

## 隐私

- 全部数据在 Host 机器上通过 Node API、`/proc`、`/sys` 读取。macOS 还会直接运行 `vm_stat`，无需 shell。插件不访问外部服务，不上报遥测。
- 路由通过 Host Connection 注册为精确的、仅限所有者的 `/api/host-metrics`，不是公开 API。
- 默认不暴露 hostname；内存、磁盘、进程信息只留在本页面。磁盘只带卷标识（盘符或挂载点），完整配置路径不会进入页面。
- 进程榜只读取进程名（内核截断的 15 字符）、累计 CPU 时间和常驻内存，不读命令行参数，避免把 token、路径等参数带进页面。
- 网络、温度与进程榜仅 Linux 可用；容器限制仅在 cgroup 暴露时出现。

## 兼容性

| 平台 | CPU / 内存 / 磁盘 / 进程 | 负载 | 网络 | 温度 | 进程榜 | cgroup |
|---|---|---|---|---|---|---|
| Linux | 是 | 是 | 是 | 通常可用 | 是 | v2 与 v1 |
| macOS | 是 | 是 | — | — | — | — |
| Windows | 是 | — | — | — | — | — |

macOS 按 `物理内存字节数 − (free + file-backed) × 每页字节数` 估算已用内存。插件从 `vm_stat` 读取页大小和列名，所有请求共享最新一行数据。内存流每 5 秒更新一次，独立于 `intervalMs`。估算结果可能与活动监视器的“已使用内存”有差异。插件按使用率阈值着色，颜色与 macOS 的内存压力指标相互独立。

首行等待超过 1 秒、输出异常、进程退出或连续 12 秒没有新数据时，插件回退到 `process.availableMemory()`，必要时再使用 `os.freemem()`。30 秒后收到 GET 请求时可重试。接口的 `memory.source` 在 macOS 上为 `vm_stat` 或 `os`，在 Linux 上为 `proc` 或 `cgroup`（使用 cgroup 限额时）。`cpu.source` 为 `host` 或 `cgroup`；`cpu.capacityCores` 是 CPU 百分比使用的有效核数（cgroup 模式为限额，否则为宿主机核数）。

Windows 磁盘使用 `fs.statfs`，运行时或文件系统不支持时该行隐藏，不影响整次采样；卷标识解析失败时只省略标识，容量仍可显示。

CPU 百分比需要相隔约 500 ms 的两次采样，所以启动后的第一份负载里 `usagePct` 为 `null`；这是预期行为，下一次 tick 就会恢复。

## 开发

```sh
npm test        # node --test：解析器、采样器、Host 路由、客户端契约
```

无构建步骤，无运行时依赖。`index.js` 是 Host 半边，`src/host/` 是采样器与纯解析函数，`client.js` 是通过 `window.__ModuleLoader__` 注册的 classic-script 客户端模块，`cordis.patch.yml` 是 bundle 层。

客户端契约测试会在 VM 里用 stub 模块加载器执行 `client.js`，断言 slot id、注册元数据、语言词典与 scoped CSS。采样器测试会检查真实主机的数据范围，并用固定输入验证 macOS 内存估算和读取失败时的回退逻辑。

## 局限

- 不保留历史：面板只有当前快照与表盘，没有采样序列或历史图表。
- Linux 数据最完整；其他平台按上表降级。
- 磁盘一次只监测一个卷；多盘机器需要在插件配置里设置 `diskPath` 才能查看另一块盘，且它不跟随当前工作区。
- 负载和运行时长是宿主机级，无法按 cgroup 限额分割；网络取决于进程的网络命名空间，磁盘取决于挂载的卷，都不是 cgroup 额度。
- CPU 只在 cgroup 有 `cpu.max` 配额或 cpuset 限制时切换；`cpu.weight` 是相对权重，无法换算成固定可用核心数。
- cgroup v1 将 `cpu` 与 `cpuacct` 分开挂载时，CPU 用量退回叶 `cpuacct`：父级配额仍生效，但百分比可能不含兄弟 cgroup 的消耗；常见的 `cpu,cpuacct` 共挂载不受影响。
- 进程榜只统计当前 PID 命名空间可见的进程；共享宿主 PID 命名空间的容器可能列出不属于该 cgroup 的进程，但百分比仍按有效 CPU 容量归一。
- CPU 配额或 cpuset 存在但 cgroup 用量文件读不到时，CPU 百分比回退到宿主机 `os.cpus()`，「容器」行仍显示有效上限。
- 如果 macOS 无法提供可用内存估算值，回退算法会将缓存计入已用内存，可能高估使用率。
- 负载不做归一化；面板同时展示原始值和每核提示。
- 它是监视器，不是 profiler：没有线程视图、排序切换、历史图表或结束进程；进程榜只在面板展开时出现，并且只读进程名与数字。

## 许可证

MIT，见 [LICENSE](LICENSE)。
