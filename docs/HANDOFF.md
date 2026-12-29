# HANDOFF — order 18725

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
