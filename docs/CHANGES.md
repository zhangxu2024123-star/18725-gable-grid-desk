# CHANGES — order 18725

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
