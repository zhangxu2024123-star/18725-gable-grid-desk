# PROBLEM — Gable & Grid Letterpress Desk 生产排程（18725）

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
