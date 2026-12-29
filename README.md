# Gable & Grid Letterpress Desk — production scheduling（订单 18725）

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
