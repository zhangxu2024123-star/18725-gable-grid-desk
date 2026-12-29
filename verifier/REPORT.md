# VERIFIER REPORT — order 18725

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
