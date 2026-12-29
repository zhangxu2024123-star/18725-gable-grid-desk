# TASK — Gable & Grid Letterpress Desk: production scheduling (order 18725)

> 类型：B5 功能开发 · Electron 桌面端 · 中等。  
> 本文件是唯一权威契约；初始 workspace 在 `initial/workspace/`，参考解在 `solution/workspace/`，隐藏验收套件在 `verifier/`。

## 1. 背景

`Gable & Grid Letterpress Desk` 是一个虚构的活版印刷车间离线工作台（Electron 桌面端壳 + Node 本地 HTTP 宿主 + JSON 账本）。初始代码里已经完整实现了老功能：

- 报价目录（`src/core/catalog.cjs`）：三种印刷模板与阶梯单价、四种纸张；
- 印刷工单账本与桌面便签（`src/core/ledger.cjs`、`src/core/desk.cjs` 的 legacy 方法）；
- 原子 JSON 存储 `JsonStore`（`commit` 失败自动回滚、损坏文件隔离）、确定性时钟工具 `time.cjs`；
- 本地宿主服务与静态渲染页（`src/server/server.cjs`、`src/renderer/`）。

车间现在要上一套**生产排程**：把零散工单合并成印刷批次（batch），按日历计价并收定金、占用纸张库存、在唯一一台印刷机上走状态机、支持一步撤销。初始仓库里核心与 HTTP 层完全没有这套能力，渲染页也只有一个占位壳（`renderProductionPlaceholder`）。

## 2. 本次任务范围

在初始 workspace 基础上实现生产排程的**核心模块 + 本地宿主 HTTP 路由**，并保持既有 legacy 行为不变：

1. `src/core/` 新增/修改代码，使 `createDesk(options)` 返回的实例具备 §4–§9 的全部方法；
2. `src/server/server.cjs` 暴露 §10 的 HTTP 路由；
3. 数据持久化仍写在同一个 `JsonStore` 文档中，重启后状态完整恢复；
4. 不引入任何第三方 npm 依赖（只用 Node ≥ 22 标准库）；时间只能来自注入的 `clock`；
5. **不在本次范围**：渲染层 `Production schedule` 面板的 DOM 绑定（占位壳保留即可，隐藏验收不检查浏览器界面）；Electron 真实窗口（本机环境无法稳定启动，见 `docs/ENVIRONMENT.md`）。

## 3. 常量与通用约定

- 金额一律为**整数美分**；百分比用 bps（万分之一）表示。`pctHalfUp(cents, bps) = floor((cents * bps + 5000) / 10000)`（四舍五入到美分）。
- 时间：所有“店铺本地时间”用 `Date.UTC` 解析/格式化为无时区的 `YYYY-MM-DDTHH:mm`（沿用 `time.cjs`）。所有报价/窗口分类都以 `receivedAt`（epoch 毫秒，默认取当前 `desk.now()`）为准，宿主时区不影响结果。
- 纸张：`PAPER_STOCKS = ['cotton-rag','recycled-kraft','linen-ivory','speckled-buff']`（见 `catalog.cjs`）。
- 模板（`catalog.cjs`）：`postcard`（起版 7400，每批张数 4，阶梯 1→310 / 50→270 / 100→235，maxQty 2000）、`broadsheet`（10800，6 张/批，1→520 / 75→465 / 150→410，maxQty 3000）、`bookmark`（4800，3 张/批，1→175 / 40→150 / 120→125，maxQty 5000）。阶梯取 `minQty <= quantity` 中最大的那档。
- 数量必须为整数且 `1 <= quantity <= template.maxQty`；`paper` 缺省为 `cotton-rag`；`rush` 缺省为 `false`，给出时必须是布尔。
- 校验失败抛 `AppError`（`src/core/errors.cjs`），错误码沿用 `errors.cjs` 现有映射：`VALIDATION`(400)、`UNKNOWN_TEMPLATE`(400)、`IDEMPOTENCY_CONFLICT`(409)、`UNKNOWN_BATCH`(404)、`ILLEGAL_TRANSITION`(409)、`INSUFFICIENT_STOCK`(409)、`NOTHING_TO_UNDO`(409)、`UNDO_NOT_POSSIBLE`(409)、`UNKNOWN_JOB`(404) 等。

## 4. 批次计价（`desk.quoteBatch(input)`）

`quoteBatch({templateId, quantity, paper?, rush?})` 是**只读**报价：以 `desk.now()` 为 `receivedAt`，绝不修改任何状态（不占库存、不耗批次号、不写历史）。

计算顺序：

1. `printsCents = unitCents * quantity`；`subtotalCents = baseSheetCents + printsCents`。
2. **批量折扣**：仅 `bookmark` 且 `quantity >= 1000` 时，`volumeDiscountCents = pctHalfUp(subtotalCents, 500)`（即 5%），否则 0。`afterDiscountCents = subtotalCents - volumeDiscountCents`。
3. **急件窗口**（`rushWindow.code`，按下列优先级判定，`date` 为 `YYYY-MM-DD`，`hour` 为 0–23）：
   1. `blackout`：收货时间落在 `[当年12-27 00:00, 次年01-02 00:00)`（“当年”= `receivedAt` 的 UTC 年份）；
   2. `holiday_closed`：日期等于 `YYYY-01-01 / 07-05 / 11-11 / 12-25 / 12-26`（同一“当年”年份）；
   3. `weekend`：周六或周日；
   4. `after_cutoff`：营业日 `hour >= 16`，**或** 12-24 当天 `hour >= 14`；
   5. `before_cutoff`：其余。
   仅 `before_cutoff` 时 `eligible = true`。
4. **急件费**：窗口 `eligible` 时 `rushCents = pctHalfUp(afterDiscountCents, 3500)`（折后小计的 35%），`rushRule = 'before_cutoff_percent'`；不 `eligible` 时 `rushCents = 900`（固定迟件台费），`rushRule = 'late_fee_flat'`。`rushFeeCents = rush ? rushCents : 0`；`rushApplies = rush && eligible`；`totalCents = afterDiscountCents + rushFeeCents`。
5. **定金**：`totalCents > 50000`（严格大于）时 `depositMode='high_value'`、`depositRateBps=5000`，否则 `'standard'`、`1000`。`depositCents = pctHalfUp(totalCents, depositRateBps)`，`balanceCents = totalCents - depositCents`。
6. `sheets = quantity * template.sheetsPerBatch`。

报价对象必须包含以下字段：

```
templateId, templateName, quantity, paper, rush, receivedAt, receivedAtText,
calendarYear, baseSheetCents, sheetsPerBatch, tierMinQty, unitCents, printsCents,
subtotalCents, discountApplies, discountBps, volumeDiscountCents, afterDiscountCents,
rushWindow:{code, eligible}, rushApplies, rushRule, rushRateBps, rushCents, rushFeeCents,
totalCents, depositMode, depositRateBps, depositCents, balanceCents, sheets
```

参考数值：`postcard 100` 无急件 → subtotal 30900，total 30900，定金 3090；`postcard 100 rush` 周三 09:00 → rush 10815，total 41715；`broadsheet 75 rush` 窗口内 → rush 15986，total 61661，定金 30831；`bookmark 1200` → 折扣 7740，afterDiscount 147060，`rush` 时 rush 51471；`postcard 100 rush` 在 16:00 之后 → 迟件费 900，`rushApplies=false`。

## 5. 纸张库存（`desk.setStock(paper, onHand)`）

- `paper` 必须在 `PAPER_STOCKS` 中，`onHand` 必须是 ≥0 的整数，否则 `VALIDATION`。
- 设置的是**绝对**在库张数；不改 `reserved`。当 `onHand < reserved` 时 `available = onHand - reserved` 为负数，允许存在，但会阻止新占用。
- 返回 `{paper, onHand, reserved, available}`；向历史追加 `stock.adjusted`。
- 初始文档 `stock` 可能缺少某些纸张条目，读取时应视为 `{onHand:0, reserved:0}`。

## 6. 批次记录与生命周期

### 6.1 创建 `desk.createBatch(input)`

`input = {enqueueKey, templateId, quantity, paper?, rush?, appointment?}`。

- `enqueueKey`：必填字符串，`trim()` 后长度 1–80，否则 `VALIDATION`。
- 幂等：若已存在相同 `enqueueKey` 的批次：
  - 请求的四元组 `{templateId, quantity, paper, rush}` 与已存批次完全一致 → 返回 `{batch: 原批次(带 quote), created:false, replayed:true}`，不新增、不重复占纸、不耗批次号；
  - 不一致 → `IDEMPOTENCY_CONFLICT`（`details.batchId` 为已有批次号）。
- `appointment` 可省略：缺省 `{startAt: 收货时刻, runMinutes: 120}`。给出时 `startAt` 必须是有限数值，`runMinutes` 必须是 5–480 的整数（缺省 120），否则 `VALIDATION`。
- 纸张占用：`sheets = quantity * sheetsPerBatch`，`available < sheets` 时抛 `INSUFFICIENT_STOCK`（`details: {paper, needed, available}`），且不留下任何副作用（不耗号、不占纸、不写批次、不写历史）。
- 批次号从 `B-101` 起，每创建成功一个（含被 `delete` 的，号码不复用，除非 undo）`nextBatchNumber` +1；`batchNumber` 从 1 起。
- 成功后向历史追加 `batch.created`，并写入一步撤销槽（见 §9）。

批次记录字段：

```
id, batchNumber, enqueueKey, templateId, templateName, quantity, paper, rush,
receivedAt, receivedAtText, calendar (创建时的年历快照), sheets, status:'queued',
createdAtMs, createdAt, updatedAtMs, updatedAt, revision:1,
completedAtMs:null, completedAt:null, cancelledAtMs:null, cancelledAt:null, cancelReason:null,
appointment:{startAt, runMinutes}, work:{accumulatedMs:0, startedAtMs:null}, breaks:[],
revisionLog:[{revision:1, status:'queued', action:'create', atMs, at}]
```

返回批次（及 `getState().batches[]`、`getBatch(id)`）都带一个按**收货时点与快照年历**重算的 `quote` 字段，因此事后 `setStock`、时钟前进都不会改变历史批次的价格。

### 6.2 修改 `desk.updateBatch(id, patch)`

- 仅 `queued` 批次可改，否则 `ILLEGAL_TRANSITION`；未知批次 `UNKNOWN_BATCH`。
- `patch` 可含 `templateId / quantity / paper / rush / enqueueKey / appointment`，缺省沿用旧值；校验规则同创建（新 `enqueueKey` 与其他批次冲突 → `IDEMPOTENCY_CONFLICT`）。
- 占用按“先释放旧纸、再占用新纸”重算；若新请求库存不足 → `INSUFFICIENT_STOCK`，整笔修改**原子回滚**（批次、占用、修订号、历史全部不变）。
- 成功：`revision += 1`，`revisionLog` 追加 `action:'edit'`，刷新 `updatedAtMs/updatedAt`，历史追加 `batch.updated`，更新撤销槽。
- 返回 `{batch}`（带重算后的 `quote`）。

### 6.3 删除 `desk.deleteBatch(id)`

- 仅 `queued` 批次可删，否则 `ILLEGAL_TRANSITION`；未知批次 `UNKNOWN_BATCH`。
- 删除并释放占用，历史追加 `batch.deleted`，写撤销槽（记录被删批次）。返回 `{deleted}`。

### 6.4 印刷机状态机 `desk.transitionBatch(id, action, payload)`

状态：`queued / in_progress / paused / completed / cancelled`。动作与唯一合法来源状态：

| 动作 | 允许的来源状态 | 目标状态 |
|---|---|---|
| `start` | `queued` | `in_progress` |
| `pause` | `in_progress` | `paused` |
| `resume` | `paused` | `in_progress` |
| `complete` | `in_progress` | `completed` |
| `cancel` | `queued / in_progress / paused` | `cancelled` |

- 其余一切组合都是 `ILLEGAL_TRANSITION`；未知动作名是 `VALIDATION`；未知批次 `UNKNOWN_BATCH`。
- **唯一一台印刷机**：`start` 时若已有另一个 `in_progress` 或 `paused` 批次，抛 `ILLEGAL_TRANSITION`，`details.occupant` 为占用者批次号。`paused` 也占机。
- 工时（`work`）：`start`/`resume` 记 `startedAtMs = now`；`pause` 把自上次开始以来的时间累加到 `accumulatedMs` 并把 `startedAtMs` 置 `null`，同时 `breaks.push({atMs, at})`；`resume` 给最后一条 break 补 `toMs`；`complete` 与 `cancel` 同样结清工时并把 `startedAtMs` 置 `null`。暂停期间不计工时，已累计工时不会丢失。
- `complete` 记录 `completedAtMs/completedAt`；`cancel` 记录 `cancelledAtMs/cancelledAt`，并**释放该批次全部纸张占用**（`completed` 不释放）。`cancel` 的 `payload.reason` 可选：必须为字符串（否则 `VALIDATION`），`trim()` 后长度 ≤ 200（否则 `VALIDATION`），空串记为 `null`。
- 每次成功转移：`revision += 1`，`revisionLog` 追加 `{revision, status, action, atMs, at}`，刷新 `updatedAt*`，历史追加 `batch.transition`，写撤销槽。
- 返回 `{batch, from, to}`。

## 7. 一步撤销 `desk.undo()`

- 只有**最近一次可撤销的生产命令**可撤销：`createBatch`（成功创建）、`updateBatch`、`deleteBatch`、`transitionBatch`。`setStock`、legacy 的工单/便签命令不进入撤销槽、也不清除已有撤销槽。
- 撤销把整块生产状态还原到**该命令执行前**：`batches` 完整快照、各纸张 `reserved`、`nextBatchNumber`；但**不回滚 `onHand`**（`setStock` 改的在库数保持不变）。撤销后 `undo` 槽清空（只能撤一步），追加历史 `batch.undone`。
- 无槽可撤 → `NOTHING_TO_UNDO`。
- 拒绝条件（均 `UNDO_NOT_POSSIBLE`）：
  - `batch.created` / `batch.updated`：目标批次不存在，或当前已不在 `queued`；
  - `batch.deleted`：同 id 批次已重新存在；
  - `batch.transition`：目标批次不存在、当前状态已不等于该次转移的 `to`，或该次转移是 `queued → in_progress`（`start`，印刷机已经跑过，只能 pause/cancel）。
- 返回 `{batchId, undoneType, batch}`，`batch` 为还原后的批次（带 `quote`），若该批次已被撤销删除/创建而不存在则为 `null`。

## 8. 读取与状态形状

- `desk.getState()` 必须返回（均为深拷贝，外部修改不得影响存储）：
  `nextJobNumber, jobs, tickets, batches（各带 quote）, stock, stockList:[{paper,onHand,reserved,available}], appointments, history, undo:{type,batchId,atMs}|null, updatedAt, now`。
- `desk.getBatch(id)` → 带 `quote` 的批次；未知 → `UNKNOWN_BATCH`。
- `desk.getJob(id)`、以及 legacy 的 `createJob / cancelJob / addTicket / resolveTicket / getState().jobs / tickets / history` 行为保持初始版本一致（`legacy.test.cjs` 12 项必须继续全绿）。
- 同一 store 文件新建 `Desk` 必须恢复全部批次、占用、撤销槽与历史；批次跨重启可以继续 `resume/complete`。

## 9. 本地宿主 HTTP 路由（`src/server/server.cjs`）

在保留 legacy 路由与静态渲染的基础上新增（请求/响应体均为 JSON，错误统一 `{error:{code,message,details}}` 并映射 §3 状态码）：

| 方法与路径 | 处理 | 成功状态 |
|---|---|---|
| `POST /api/quote` | `desk.quoteBatch(body)` | 200 报价对象 |
| `POST /api/stock/:paper` | body `{onHand}` → `desk.setStock(paper, onHand)` | 200 |
| `POST /api/batches` | `desk.createBatch(body)` | 201（新建）/ 200（幂等重放） |
| `GET /api/batches/:id` | `desk.getBatch(id)` | 200 |
| `PATCH /api/batches/:id` | `desk.updateBatch(id, body)` | 200 `{batch}` |
| `DELETE /api/batches/:id` | `desk.deleteBatch(id)` | 200 `{deleted}` |
| `POST /api/batches/:id/start|pause|resume|complete|cancel` | `desk.transitionBatch(id, action, body)` | 200 `{batch,from,to}` |
| `POST /api/undo` | `desk.undo()` | 200 |

`GET /api/state` 返回的就是 `desk.getState()`（已含新字段）。`startServer({file, clock, port:0})` 的现有签名与返回结构保持不变。

## 10. 交付物与验收

- `initial/workspace/`：可运行的初始工程（legacy 12 项测试全绿，生产排程缺失/返回占位）；
- `solution/workspace/`：参考实现（全部 32 项隐藏验收通过）；
- `variants/alternative/workspace/`：不同内部结构的正确实现（同样 32/32）；
- 3 个定向负例（均被隐藏验收判 REJECTED）：取消不释放纸张占用、无印刷机占用互斥、急件费按折前小计计算；
- `verifier/verify.py`：独立黑盒验收器（复制候选到 scratch、注入隐藏套件 `gg_production_eval_test.cjs`、跑 `node --test`、解析 TAP 写报告），报告在 `reports/`，原始日志与截图在 `evidence/`；
- 文档：`README.md`、`PROBLEM.md`、`TASK.md`、`docs/*`（含环境、变更、交接、授权来源）。

验收标准（对应平台 AC）：

1. 一道完整的「Electron 桌面端·功能开发」题：任务说明、初始 workspace、参考解、verifier 齐全；
2. 环境能独立启动并稳定复现（Node ≥ 22，离线，无第三方依赖）；
3. verifier 由工程师独立设计复核，覆盖功能与回归（32 项：计价 7、库存 5、批次 6、状态机 5、撤销 5、legacy 1、HTTP 3）；
4. 不完整实现（初始）与 3 个规避/缺陷变体均不通过；参考解与不同正确实现均通过；
5. 附来源与授权说明（`docs/RIGHTS.md`：全部原创虚构，无真实数据/隐私/有效凭据）。