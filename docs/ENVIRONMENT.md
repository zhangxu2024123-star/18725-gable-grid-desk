# ENVIRONMENT — order 18725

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
