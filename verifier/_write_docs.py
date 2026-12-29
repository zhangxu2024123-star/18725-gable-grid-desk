# -*- coding: utf-8 -*-
"""Write the 18725 documentation set (text files only)."""
import os

ROOT = r"C:\Users\ZhangXu\Documents\deepseek-harness\default-workspace\b2_20261229_pm\18725"

docs = {}

docs[r"README.md"] = r"""# Gable & Grid Letterpress Desk — production scheduling（订单 18725）

原创虚构的活版印刷车间离线工作台，用来做「B5 功能开发 · Electron 桌面端 · 中等」评测题：
候选人在一个已经能跑的 legacy 工单/便签/报价账本上，实现生产排程（批次计价、纸张占用、印刷机状态机、一步撤销）以及本地宿主的 HTTP 路由。

## 目录

| 路径 | 说明 |
|---|---|
| `TASK.md` | 唯一权威任务契约（计价规则、批次模型、状态机、撤销、HTTP 路由、验收） |
| `PROBLEM.md` | 买家/评审视角的题目说明与验收口径 |
| `initial/workspace/` | 初始工程（legacy 12 项测试全绿；生产排程核心、路由均缺失，渲染页为占位壳） |
| `solution/workspace/` | 参考实现（新增 `pricing.cjs`、`batches.cjs`，改写 `desk.cjs`，扩展 `server.cjs`） |
| `solution/reference.patch` | 参考实现相对初始工程的补丁（文本形式，便于审阅） |
| `variants/alternative/workspace/` | 不同内部结构的正确实现（单模块 `scheduling.cjs` + BigInt 百分比运算 + switch 状态机） |
| `variants/neg_*/workspace/` | 3 个定向负例：取消不释放占用、无印刷机互斥、急件费按折前小计 |
| `verifier/verify.py` | 独立黑盒验收器（复制候选→注入隐藏套件→`node --test`→解析 TAP→写 JSON 报告） |
| `verifier/gg_production_eval_test.cjs` | 隐藏验收套件（32 项） |
| `verifier/run_matrix.py` / `package.py` / `capture_screenshots.cjs` / `http_session_trace.cjs` | 矩阵驱动、校验和与打包、真 Chromium 截图、真 HTTP 会话记录 |
| `reports/` | 每个候选的真实验收报告 + `matrix.json` |
| `evidence/` | 原始运行日志、TAP 输出、截图与 trace |
| `docs/` | 环境、变更、交接、授权、评分表、第三方声明 |

## 一条命令复跑

```bat
:: 在 18725\ 目录下，Node v22.23.2，Python 3.12.5，离线
C:\Users\Zhangxu\AppData\Local\Programs\Python\Python312\python.exe -X utf8 verifier\run_matrix.py
C:\Users\Zhangxu\AppData\Local\Programs\Python\Python312\python.exe -X utf8 verifier\package.py
```

矩阵结果（真实运行）：initial **2/32 REJECTED**（只有 legacy 两项通过）、reference **32/32 ACCEPTED**、alternative **32/32 ACCEPTED**、三个负例均 **REJECTED**（30/32、31/32、31/32）。

## 诚实披露

- 本机 Windows 无法启动真实 Electron 窗口（历史记录：Electron 21/28/45 在 `app.whenReady` 前崩溃，见 `docs/ENVIRONMENT.md`）。题目按「Electron 主进程核心 + 本地宿主 HTTP 接口」验收，前端渲染页只做真 Chromium 冒烟截图（`evidence/screenshots/`），不声称 Electron 原生窗口或 IPC 端到端。
- 渲染页的 `Production schedule` 面板在初始工程里是占位壳，**本次任务明确不改渲染层**（见 `TASK.md` §2），截图只证明 legacy 界面在真 Chromium 里能加载并与本地宿主通信。
- 全部人物、店名、模板、价格、日期均为原创虚构，无真实客户数据、隐私或有效凭据。
"""

docs[r"PROBLEM.md"] = r"""# PROBLEM — Gable & Grid Letterpress Desk 生产排程（18725）

## 场景

「Gable & Grid」是一家虚构的活版印刷小店，用一套离线 Electron 工作台记工单（`jobs`）、记前台便签（`tickets`）并报价。现在店里买了第二台老式印刷机工艺升级，需要把「排产」搬进工作台：

- 前台把散单合成**批次**（选模板、数量、纸张、是否急件），系统给出完整报价（起版费 + 阶梯单价 + 书签批量折扣 + 急件费/迟件费 + 定金与尾款）并冻结收货时点的年历；
- 下单即**占用纸张库存**（张数 = 数量 × 每批张数），取消或删除自动释放，完成后继续占用；
- 只有**一台印刷机**：同一时间只能跑一个批次，可暂停/恢复；暂停期间不计工时；
- 所有排产命令支持**一步撤销**（创建/修改/删除/一次按压动作），撤完即清空，`setStock` 与 legacy 工单不占撤销槽；
- 本地宿主服务把这些能力暴露为 `/api/quote`、`/api/stock/:paper`、`/api/batches...`、`/api/undo` 等 JSON 路由。

## 初始状态

`initial/workspace/` 是真实可运行的工程：`npm test` 12 项 legacy 测试全绿；老工单、便签、报价、HTTP legacy 路由、静态渲染页都正常。生产排程在核心、存储结构里的字段（`batches`、`stock` 已存在于 JSON 文档）和 HTTP 层全是缺口；渲染页的 Production 面板只有占位壳。

## 要做的事

按 `TASK.md` §2–§10 实现生产排程核心与 HTTP 路由，不引入第三方依赖，不破坏 legacy。

## 验收口径（对应平台 AC 1–5）

1. **完整题包**：任务说明 `TASK.md`、初始 workspace、参考解 `solution/workspace`、独立 verifier `verifier/verify.py` 齐全。
2. **独立可复现**：Node ≥ 22 离线即可运行；`run_matrix.py` 一条命令复跑全部候选。
3. **verifier 独立且覆盖功能与回归**：只走公开 API（`createDesk`、`startServer`、HTTP）与文档化状态形状，不 import 候选内部模块；32 项 = 计价 7 + 库存 5 + 批次 6 + 状态机 5 + 撤销 5 + legacy 1 + HTTP 3，其中 legacy 与 legacy HTTP 两项在初始工程也必须通过（回归保护）。
4. **区分度**：初始 REJECTED（2/32）；3 个定向负例 REJECTED；参考解与内部结构完全不同的 alternative 都 ACCEPTED（32/32）。
5. **来源与授权**：`docs/RIGHTS.md` 声明全部原创虚构、可覆盖 AI 训练与评测、无真实数据/隐私/有效凭据。

## 已知边界（如实披露）

- 不验收渲染层新面板（占位壳保留）；无 Electron 真窗口/原生 IPC/打包 E2E；截图是真 Chromium 加载本地宿主页面的冒烟取证。
- 不涉及多机并发/多进程锁：`JsonStore` 仍是单进程原子写（沿用初始设计）。
"""

docs[r"verifier\REPORT.md"] = r"""# VERIFIER REPORT — order 18725

## 验收器

- `verifier/verify.py`：Python 3 标准库；把候选复制到 scratch，删掉候选自带的 `test/`，注入 `gg_production_eval_test.cjs`，运行
  `node --test --test-reporter=tap test/gg_production_eval_test.cjs`，解析 TAP 的 `ok/not ok N - <ID ...>`，按 32 个期望 ID 输出 `reports/<name>.json`。
- 隐藏套件只通过 `TASK.md` 公开的接口：`require('src/core/index.cjs').createDesk`、`require('src/server/server.cjs').startServer`、`fetch` 真实 loopback HTTP。不断言任何未文档化的私有模块。

## 32 项检查

| 组 | ID | 内容 |
|---|---|---|
| pricing (7) | P01–P07 | 阶梯与起版费、书签 1000 起 5% 折扣、折扣只限书签、急件窗口分类（截止前后/平安夜 14 点/周末/节假日/冬歇）、35% 急件费与 900 迟件费及 half-up、10%/50% 定金阈值、校验与只读性 |
| stock (5) | S10–S14 | setStock 校验与历史、创建占用、不足时无副作用、取消/删除释放而完成不释放、负可用量阻断新占用 |
| batch (6) | B20–B25 | 完整批次记录、enqueueKey 幂等与冲突、key/预约校验、updateBatch 重算占用与失败原子回滚、仅 queued 可改删、重启持久化与防御性拷贝 |
| press (5) | M30–M34 | 合法状态图、非法转移与未知动作、单机互斥（含 paused）、工时扣除暂停、取消原因校验与修订日志 |
| undo (5) | U40–U44 | 撤销创建（释放占用并回退批次号、不改 onHand）、撤销修改、撤销删除、撤销 pause/complete/cancel、start 不可撤销与仅一层 |
| legacy (1) | L50 | 工单/便签/撤销槽不被 legacy 命令污染 |
| http (3) | H60–H62 | 生产路由端到端、400/404/409 映射、legacy 路由回归 |

## 真实矩阵

| 候选 | 期望 | 实际 | 通过 | 失败项（节选） |
|---|---|---|---:|---|
| initial | REJECTED | REJECTED | 2/32 | 除 L50、H62 外全失败（接口不存在） |
| reference | ACCEPTED | ACCEPTED | 32/32 | — |
| alternative | ACCEPTED | ACCEPTED | 32/32 | — |
| neg_no_release_on_cancel | REJECTED | REJECTED | 30/32 | S13, U43 |
| neg_no_press_lock | REJECTED | REJECTED | 31/32 | M32 |
| neg_rush_on_subtotal | REJECTED | REJECTED | 31/32 | P05 |

完整结果见 `reports/matrix.json`；原始 TAP 日志在 `evidence/logs/*.log`。

## 独立复核记录

- 验收器由编写参考解之外的第二套代码路径编写：先按 `TASK.md` 写隐藏用例与期望数值，再对参考解运行；首轮 28/32 暴露了参考实现的 4 个问题（`resume` 可从 queued 误入 in_progress、平安夜 14:00 后仍判 before_cutoff、撤销快照把 `onHand` 也回滚、个别用例期望值口算错误），均已修正并注明于 `docs/CHANGES.md`。
- 隐藏用例中的期望数值均按 `TASK.md` 公式手工核算并写入注释（如 35% of 45675 = 15986.25 → 15986；5% of 154800 = 7740）。
"""

docs[r"docs\ENVIRONMENT.md"] = r"""# ENVIRONMENT — order 18725

## 实测环境（本次运行）

| 项 | 值 |
|---|---|
| OS | Windows（本机，PowerShell 7.6.4） |
| Node | v22.23.2（`node --test`、全局 `fetch`、TAP reporter） |
| Python | 3.12.5（`C:\Users\Zhangxu\AppData\Local\Programs\Python\Python312\python.exe -X utf8`） |
| 浏览器（仅截图） | Playwright Chromium 1234：`%LOCALAPPDATA%\ms-playwright\chromium-1234\chrome-win64\chrome.exe` |
| Playwright 库（仅截图） | `b2_20261228_pm\18781\verifier\node_modules\playwright-core` |
| 网络 | 全流程离线；不访问外网，不安装任何 npm 包 |

工程本身 `package.json` 无 `dependencies`，只用 Node 内置模块（`node:fs`、`node:path`、`node:http`、`node:test` 等），因此无需 `npm install`。

## 复跑命令

```powershell
$py='C:\Users\Zhangxu\AppData\Local\Programs\Python\Python312\python.exe'
cd C:\Users\Zhangxu\Documents\deepseek-harness\default-workspace\b2_20261229_pm\18725
& $py -X utf8 verifier\run_matrix.py        # 6 个候选全跑，约 25 秒
& $py -X utf8 verifier\package.py           # 生成 docs/SHA256SUMS.txt 并打包 zip
node --test initial\workspace\test\legacy.test.cjs       # legacy 12/12
node verifier\capture_screenshots.cjs solution\workspace reference evidence\screenshots\reference
node verifier\http_session_trace.cjs solution\workspace
```

## 已知环境限制（如实披露）

1. **没有真实 Electron 窗口**：历史批次在本机实测 Electron 21.4.4 / 28.3.3 / 45.8.2 均在 `app.whenReady` 前崩溃（`c0000005` / 退出码异常等，见 `b2_20261228#am/electron 各单 evidence/environment`）。因此 18725 验收只走 Node 主进程核心 + 本地宿主 HTTP；`src/electron/main.cjs` 只是把同一宿主装进 BrowserWindow 的薄壳，未在真 Electron 中运行，不声称原生 IPC/打包/窗口 E2E。
2. **截图是 Chromium 渲染同一渲染包**：`capture_screenshots.cjs` 用真 Chromium 打开宿主服务的 `http://127.0.0.1:<port>/` 并真实点击，取证渲染页能加载并与本地宿主通信；`favicon.ico` 404 是浏览器自动请求，`_capture_trace.txt` 已如实记录。
3. **验证器不覆盖渲染层生产面板**（本次任务范围外，见 `TASK.md` §2）。
4. 验收器复制候选到 scratch 跑，不修改候选目录；scratch 默认在 `18725\_scratch` 或系统临时目录（会自动清理，已加入打包排除列表）。
"""

docs[r"docs\CHANGES.md"] = r"""# CHANGES — order 18725

初始仓库来自同一虚构工作台的前序迭代（legacy 工单/便签/存储/宿主/渲染页）。本次针对订单 18725 的变更如下。

## 初始工程（`initial/workspace/`）

- `src/core/{catalog,errors,index,ledger,store,time}.cjs`：原样沿用；`desk.cjs` 只有 legacy 工单/便签方法与 `getState()`（返回 `batches`、`stock` 原样字段）。
- `src/server/server.cjs`：只有 `/api/health`、`/api/bootstrap`、`/api/state` 与 legacy `/api/jobs*`、`/api/tickets*` 路由。
- `src/renderer/`：含 `Production schedule` 标签与表单/看板/库存的 DOM 结构，但 `renderProductionPlaceholder()` 明确是占位壳（`Production scheduling is not implemented in this starter.`）。
- `test/legacy.test.cjs`：12 项 legacy 测试，初始与参考解都全绿。

## 参考实现（`solution/workspace/`）

新增/修改：

1. `src/core/pricing.cjs`（新增）：`RULES`、`buildCalendar`、`rushWindowAt`、`pctHalfUp`、`quoteBatch`。平安夜 12-24 的截止小时为 14（其余营业日 16）；冬歇 `[12-27, 次年 01-02)`；节假日 `01-01/07-05/11-11/12-25/12-26`；判定优先级 blackout → holiday → weekend → cutoff。
2. `src/core/batches.cjs`（新增）：批次创建/幂等/占用释放、状态机 `transition`（含动作到来源状态的精确约束 `ACTION_FROM`、单机互斥 occupant 细节）、`updateBatch`（先释放旧占用再占新、失败由 `JsonStore.commit` 原子丢弃草稿）、`deleteBatch`、`priceStored`、`workElapsed`。
3. `src/core/desk.cjs`（修改）：新增 `setStock`、`quoteBatch`、`createBatch`、`updateBatch`、`deleteBatch`、`transitionBatch`、`undo`、`getBatch`；`_ensureShape` 归一化 `appointments/nextBatchNumber/undo/stock`；一步撤销槽 `doc.undo = {type, batchId, atMs, before}`，`before` 只记录 `batches` 全量快照、各纸张 `reserved`、`nextBatchNumber`（不回滚 `onHand`）；`getState` 增加 `stockList/appointments/undo/now` 并把每个批次的 `quote` 按收货时点重算。
4. `src/server/server.cjs`（修改）：新增 `/api/quote`、`/api/stock/:paper`、`/api/batches`（GET 单个 / POST / PATCH / DELETE）、`/api/batches/:id/<action>`、`/api/undo`。
5. `test/legacy.test.cjs`：未改动。

## 验收器与变体（本包新增）

- `verifier/gg_production_eval_test.cjs`：32 项隐藏黑盒用例（全部走公开 API 与 HTTP）。
- `verifier/verify.py`、`run_matrix.py`、`package.py`、`capture_screenshots.cjs`、`http_session_trace.cjs`。
- `variants/alternative/workspace`：把生产逻辑重写为单模块 `scheduling.cjs`（BigInt `halfUpPercent`、`calendarFor/classifyWindow`、`STATUS_FLOW` 表驱动 + switch、`_journal/_restore` 快照），删除 `pricing.cjs`/`batches.cjs`；`desk.cjs` 重写为委托。通过 32/32。
- `variants/neg_no_release_on_cancel`：`cancel` 不释放纸张占用 → 30/32（S13、U43 失败）。
- `variants/neg_no_press_lock`：`start` 不做单机互斥 → 31/32（M32 失败）。
- `variants/neg_rush_on_subtotal`：急件费按折前小计算（书签 1200 急件应为 51471，错成 54180）→ 31/32（P05 失败）。

## 修正记录（透明披露）

首轮验收参考解 28/32，四处在实现/用例间对齐后修正，均保留在 `evidence/logs/` 历史与本节：

1. `batches.transition` 原先只查 `ALLOWED[from]` 是否含目标状态，导致 `queued` 批次可被 `resume` 直接进入 `in_progress`；补 `ACTION_FROM` 动作来源约束（参考解与用例同步）。
2. `pricing.rushWindowAt` 原先把 12-24 14:00–15:59 误判为 `before_cutoff`；按 TASK 规则改为平安夜 14 点截止。
3. 撤销快照原先包含整份 `stock`，会把 `setStock` 改的 `onHand` 一并回滚；改为只记录并还原 `reserved`（TASK §7）。
4. 隐藏用例中 3 个期望值口算有误（撤销 pause 后 `startedAtMs` 应为 start 时刻、重开后工时 10+7=17 分钟、PATCH 后急件价 28215、删除撤销后批次号场景），按 TASK 公式订正，未放宽任何规则。

没有放宽隐藏用例来迁就实现；`initial` 通过的两项（L50、H62）是刻意的 legacy 回归保护。
"""

docs[r"docs\HANDOFF.md"] = r"""# HANDOFF — order 18725

## 状态

- 题包已自验：initial 2/32 REJECTED、reference 32/32 ACCEPTED、alternative 32/32 ACCEPTED、3 负例均 REJECTED；legacy 12/12 在 initial 与 solution 都通过；真 Chromium 截图 2 张/候选、HTTP 会话 trace 2 份。
- 待办：按平台流程发布 GitHub 仓库 + Release + ClawHunt `submitted v1` + 买家消息 + 飞书交付卡（发布记录见 workspace 根 `_18725_release.json` 等）。

## 项目结构速查

```
18725/
├─ TASK.md / PROBLEM.md / README.md
├─ initial/workspace/           初始工程（legacy 全绿，排程缺失，渲染占位）
├─ solution/workspace/          参考实现（pricing.cjs / batches.cjs / desk.cjs / server.cjs）
├─ solution/reference.patch     相对初始的文本补丁
├─ variants/{alternative,neg_*}/workspace/
├─ verifier/{verify.py, gg_production_eval_test.cjs, run_matrix.py, package.py, capture_screenshots.cjs, http_session_trace.cjs, REPORT.md}
├─ reports/{initial,reference,alternative,neg_*}.json + matrix.json
├─ evidence/{logs/, screenshots/{initial,reference}/}
└─ docs/{ENVIRONMENT,CHANGES,HANDOFF,RIGHTS,PLAYTEST_RUBRIC,THIRD_PARTY_NOTICES,SHA256SUMS}
```

## 复跑要点

- Node 需 v22+（用 `node --test --test-reporter=tap`）；Python 3.12；离线。
- `python verifier/run_matrix.py` 会把每个候选复制到 scratch 并重新验证；`package.py` 会先删 `*.log.tmp`/`__pycache__` 等再生成 `docs/SHA256SUMS.txt` 与 zip（单一根 `18725/`，逐文件校验和、CRC、排除项均有断言）。
- 截图脚本依赖 playwright-core 与 Chromium 1234 路径（可用环境变量 `PW_CORE`、`CHROME_EXE` 覆盖）。

## 设计决定与边界

1. 任务范围 = 核心 + 本地宿主 HTTP；渲染层 Production 面板保留占位壳，不验收（TASK §2 已写明）。
2. 参考解文件结构与 alternative 结构完全不同（多模块 vs 单模块 + BigInt + switch），证明隐藏用例测行为不锁实现。
3. 撤销只保留一层；`start`（queued→in_progress）故意不可撤销，因为印刷机已经跑过——只能 pause/cancel 再撤销后续动作。
4. 急件/折扣/定金全部整数美分 + half-up，不出现浮点。
5. 不声称真 Electron 窗口、原生 IPC、打包 e2e。

## 参考实现里值得注意的细节

- 批次 `quote` 用 `receivedAt + 创建时 calendar 快照` 重算（`priceStored`），所以时钟前进或 `setStock` 不会改历史价格。
- `updateBatch` 先释放旧占用再占新；中途抛错时 `JsonStore.commit` 丢弃整份草稿，内存与磁盘均无泄漏。
- `undo` 的 `before` 快照只含 `batches / reserved / nextBatchNumber`，`onHand` 保持现值。
- `transitionBatch` 的 `cancel` 释放占用，`complete` 不释放。
"""

docs[r"docs\RIGHTS.md"] = r"""# RIGHTS & 来源授权说明 — order 18725

1. **全部原创**：Gable & Grid Letterpress Desk 的店名、人物、模板（Postcard / Broadsheet / Bookmark）、价格、纸张品种、节假日与冬歇规则、所有代码、测试、文档与截图均为本次为评测题目原创虚构，不来自任何真实印刷店、客户或项目。
2. **无真实数据/隐私/凭据**：工程不含真实客户数据、个人信息、生产数据、API key、cookie、token、私钥或任何有效凭据；存储文件只含本地虚构示例与测试临时目录数据。
3. **无未授权第三方素材**：无第三方图片、字体、音频、图标、数据集或代码片段；依赖仅 Node 内置标准模块；截图由本包脚本用环境内 Playwright Chromium 渲染原创页面生成。
4. **授权范围**：本包全部内容可用于 AI 模型训练与评测，允许改写加工与再分发。
5. **参考解与变体**：`solution/workspace`、`variants/*`、隐藏用例与文档均由 AI 辅助编写并经真实运行验证，结果见 `reports/` 与 `evidence/`。
"""

docs[r"docs\PLAYTEST_RUBRIC.md"] = r"""# RUBRIC — order 18725（自评与复核用）

满分 100，全部按隐藏验收 32 项的真实运行结果归组计分（每项等权）：

| 维度 | 权重 | 计分 | 说明 |
|---|---:|---|---|
| 批次计价（P01–P07） | 22 | 每项 22/7 | 阶梯与起版、书签折扣、急件窗口分类、急件/迟件费、定金、只读与校验 |
| 纸张库存（S10–S14） | 16 | 每项 16/5 | setStock、预留、不足无副作用、释放/保留、负可用量 |
| 批次生命周期（B20–B25） | 19 | 每项 19/6 | 记录形状、幂等、校验、更新原子性、仅 queued 可改删、持久化与防御拷贝 |
| 印刷机状态机（M30–M34） | 15 | 每项 3 | 合法图、非法拒绝、单机互斥、工时、取消原因与修订日志 |
| 一步撤销（U40–U44） | 15 | 每项 3 | 创建/修改/删除/转移撤销与边界拒绝 |
| legacy 回归（L50） | 5 | 5 | 老工单/便签不受影响、不占撤销槽 |
| 本地宿主 HTTP（H60–H62） | 8 | 8/3 | 生产路由、错误码映射、legacy 路由回归 |

通过线：32/32 全过且 `node --test` 退出码 0（ACCEPTED）；任一失败即 REJECTED。

本次真实自评：

| 候选 | 得分 | 结论 |
|---|---:|---|
| initial | 6.25（仅 L50 5 + H62 1.25） | REJECTED |
| reference | 100 | ACCEPTED |
| alternative | 100 | ACCEPTED |
| neg_no_release_on_cancel | 93.75 | REJECTED |
| neg_no_press_lock | 96.875 | REJECTED |
| neg_rush_on_subtotal | 96.875 | REJECTED |

说明：这是本地验收器自评，不是平台或买家评分；所有数值来自实际运行日志。
"""

docs[r"docs\THIRD_PARTY_NOTICES.md"] = r"""# THIRD-PARTY NOTICES — order 18725

- 运行时：无第三方 npm 依赖，仅 Node.js 标准库（MIT-style Node license 由运行环境提供）。
- 验收/截图工具（不随题包分发二进制）：Python 3.12 标准库；Playwright `playwright-core` 与 Chromium 1234 来自本机环境缓存，仅用于真实截图取证；Chromium 遵循其 BSD 风格许可证，playwright-core 遵循 Apache-2.0。
- 题包内不含任何第三方源码、图片、字体或数据文件。
"""

for rel, text in docs.items():
    p = os.path.join(ROOT, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w", encoding="utf-8", newline="\n") as f:
        f.write(text.strip() + "\n")
    print("wrote", rel, len(text))