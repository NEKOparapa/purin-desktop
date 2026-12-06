# Purin Desktop

Purin 的 Windows/macOS 桌面设备，使用 Electron、React 和 TypeScript。

## 连接 Agent

1. 打开 Purin 后端的 HTTPS 管理面板，在「设备」点击「添加设备」并复制配对链接。
2. 在桌面端「设置 → 连接」粘贴完整链接，客户端会以本机名称和平台自动登记。「手动配置」可用于已有设备凭据或本机 HTTP 调试。
3. 应用直接打开对话。输入时按 Enter 换行，点击发送按钮或按 Ctrl + Enter（macOS 可用 ⌘ + Enter）发送，等待期间可继续补充。同一会话里来自其他设备的发言，以及定时提醒触发的 Agent 回复，也会自动显示。

左上角的小日历显示今天的日期，有未读通知时会亮起圆点。点「日程」查看安排，点同一位置的「对话」回到聊天。右上角可以直接打开设置。

点击对话窗口顶部正中的助手头像，小猫首次会停在当前屏幕顶部。按住小猫可以拖到桌面的其他位置，松手后会记住所选屏幕和位置。单击小猫打开输入框，按 Enter 发送、Shift + Enter 换行。输入框和回复气泡会根据屏幕边缘的空间调整位置。双击小猫即可回到主窗口。使用键盘时，按 Esc 可依次收起输入框、气泡，再返回主窗口。

连接设备后，点击输入框旁的麦克风开始录音，再点停止即可转写。识别出的文字会追加到草稿，编辑后按 Enter 发送。

把图片或文档拖到小猫身上，输入框会展开，附件区会列出文件名。可以继续拖入文件，也可以移除附件、补充文字，或直接按 Enter 发送附件。

回复气泡按内容长度显示 12 至 30 秒。鼠标悬停或使用键盘聚焦气泡时会暂停收起，离开后重新计时。输入框闲置 30 秒后会收起，单击小猫可以继续编辑草稿。使用中文输入法选字、录音或转写时，输入框会保持展开。

「设置 → 外观」提供跟随系统、浅色和深色，默认跟随系统。选择立即生效，保存在当前设备上，连接 Agent 前也可以设置。

模型密钥由后端管理面板的「模型密钥」统一配置。

点击聊天框右下角的麦克风开始录音，再点停止即可转写。文字会追加到草稿，编辑后点击发送。后端默认使用 `DEEPSEEK_API_KEY` 转写。

将文件拖进聊天框，或点击回形针选择文件。每条消息最多附带 4 个文件，每个最大 32 MiB。草稿显示文件名，图片另有缩略图，可以逐个移除。点击发送后开始上传；解析失败时可保留草稿并重试。JPEG、PNG、WebP 和 GIF 以静态 JPEG 交给视觉模型。其余本地文件由后端 MarkItDown 识别和解析，包括 Office 文档、PDF、表格、HTML、文本、EPUB 和 ZIP。后续在同一会话中可直接追问文件内容。

桌面端启动及运行期间会读取后端会话历史。滚动到顶部可加载更早的消息。后端清空后，桌面端下一次成功同步就会清除旧聊天。本机只保存待发送或待确认的请求与重试状态；发送超时后点击“重试发送”会复用原消息 ID。处理失败或中断时，可以点“重新提问”生成新请求。

## 在对话中调用AI助手

在桌面端「设置 → 连接器 → AI助手」中，点击对应助手的「安装」，Purin 会从官方渠道下载命令行工具，并在完成后重新检测。已安装的助手可以点击「更新」。安装后，在终端完成首次登录。

| 助手 | 首次登录 |
| --- | --- |
| [Claude Code](https://code.claude.com/docs/en/setup) | 运行 `claude auth login`。 |
| [ChatGPT（Codex）](https://developers.openai.com/codex/cli/) | 运行 `codex login`，使用 ChatGPT 账号登录。 |
| [Google Antigravity](https://antigravity.google/docs/cli/tutorial/) | 运行 `agy` 完成首次设置和登录。已有安装需要支持流式 JSON 的 CLI（1.1.15 或以上）。 |

1. 配对桌面设备，打开「设置 → 连接器 → AI助手」。
2. 启用已登录的助手。如果是在 Purin 之外安装的，可以点击「AI助手」标题右侧的刷新图标重新检测。
3. 回到对话，告诉 Purin 要使用哪个助手、完成什么任务。例如输入「让 Codex 阅读 `D:\Github\Purin\README.md`，告诉我怎么运行测试」。Purin 会把结果送回同一段对话。

Purin 为每个设备连接自动准备工作目录。需要处理已有项目时，在消息中写明本机路径。助手能读取、修改哪些文件以及能否运行命令，取决于本机 CLI 的权限设置。

每次派发会启动一个独立任务，最长运行 10 分钟，回传最多 8 KiB 的最终回复。停用助手会终止它正在执行的任务。请搭配包含「AI助手」连接器的 Purin 后端使用。

## 远程命令

在“设备设置 → 设备工具”开启“命令行工具”。桌面端使用 HTTPS 或本机回环地址连接，以当前用户身份在用户主目录执行命令。Windows 提供已安装的 PowerShell 和 CMD，macOS 提供 `sh`。切换服务器、设备或令牌后，需要为新连接开启权限。

命令运行时间可设为 1–120 秒。标准输出和标准错误各返回最多 8 KiB。关闭开关会停止正在执行的命令。断线时客户端暂存结果并重试回传，进程意外退出前未保存结果的调用标为结果未知。在后端管理面板的「历史记录 → 连接器」可查看调用记录。

## Mac 应用连接器

在「设置 → 连接器 → Mac 应用」可查看应用列表，Windows 上的启用按钮会禁用。在 Mac 上，通过 HTTPS 或本机回环地址连接后，可逐项启用。开关保存在本机，切换服务、设备或令牌后需重新启用。

| 应用 | 可以对 Agent 说 |
| --- | --- |
| Finder 访达 | “列出我在访达中选中的文件。”返回最多 20 项的名称和类型。 |
| 备忘录 | “把这份会议摘要存成一篇备忘录。”新笔记保存在默认账户的默认文件夹。 |
| 音乐 | “Mac 正在播放哪首歌？”也可暂停、继续、切到上一首或下一首。 |
| 系统朗读 | “在 Mac 上朗读这段话。”每次最多 200 个字符。 |

首次访问访达、备忘录或音乐时，macOS 可能弹出自动化授权。可以在「系统设置 → 隐私与安全性 → 自动化」中调整。

## 接收设备通知

点左上角的「日程」，选择日期即可查看「当日通知」和「当日安排」。通知按本地计划时间排列，列出目标设备和投递状态，点「显示全部」可浏览当天其余通知。展开已投递到本设备的通知可查看正文并保存附件。桌面端运行时约每 5 秒检查一次待收通知，窗口在前台时显示应用内横幅，在后台时使用系统通知。点击提醒会定位到对应日期。退出程序期间的通知会在下次启动后补收。

## 查看主 Agent 的日历

打开「日程」时，紧凑窗口显示本周，宽窗口显示整月。左右箭头用于翻周或翻月，点「今天」回到当天。日期下的圆点表示有安排，空心菱形表示有通知。选中日期后，可按本机时间查看安排、筛选触发状态和展开通知。可在对话里让 Agent 新建、改期或取消安排。打开的日历会自动刷新。

## 查看历史记录

登录后端管理面板，打开「历史记录」并选择账号和会话，可查看对话历史、交流层、通知层、感知层、切片层、记录层、合并线和连接器调用。打开「模型记忆」可浏览档案、调整整理间隔和运行时间。

## 桌面活动采集

连接设备后，在“设备设置 → 信息采集”分别启用需要的来源。

- **桌面活动。** 开启“采集桌面活动”后，客户端约每秒采样一次，未操作键鼠也会累计前台停留。应用切走或锁屏时上传该次完整停留，包含起止时间、采样估算时长和依次观察到的窗口标题变化。切回同一应用或解锁后开始新的停留。采样中断超过 45 秒（如系统休眠）时，上一段只计至最后一次采样。后端保留原始记录，规则阶段过滤 8 秒及以内的应用停留或标题。扣除短标题后，剩余不足 8 秒的活动也整条过滤。macOS 读取其他应用的窗口标题可能需要辅助功能和自动化权限。
- **自动截图。** 开启后，同一应用连续在前台停留满 10 分钟时，客户端对当前窗口截图一次。浏览器切换标签页、同一应用更换窗口或文档都会沿用计时，未操作键鼠不会中断。切到其他应用、锁屏或采样中断超过 45 秒会中断计时。截图暂存在本机，离开应用后随本次停留记录上传，离线时进入待发队列。可在后端管理面板的「历史记录 → 感知层」查看截图和识别文字。关闭截图会清理待传图片。macOS 需要录屏权限。

- **前台文本输入。** 开启后，客户端将编辑产生的文本段随停留记录上传，每条记录携带采集时的平台和设备名称。密码框跳过采样，疑似凭据、银行卡号和验证码在本机入队前遮盖。后端在「过滤处理」中检查输入长度（最多 500 个 Unicode 字符）、清理空白并脱敏。有有效输入的短停留也会保留。「压缩处理」按窗口切换时间列出标题，同一次停留中的多段输入用 ` → ` 连接。

每台设备有独立待发队列，可在“设备设置 → 连接”中重试或丢弃失败的上传。

## 开发

使用 Node.js **24 LTS** 和 npm，依赖由 `package-lock.json` 锁定。

```sh
npm ci
npm run dev
```

`dev` 同时启动 Vite 与 Electron；关闭开发命令时两个进程一并结束。只预览网页可运行 `npm run dev:web`，访问 `http://127.0.0.1:5173`。端口固定，若已被占用会报错，避免 Electron 加载错误服务。

```sh
npm run lint
npm run build
npm start
```

以上命令使用 Electron 加载构建后的本地文件，不依赖开发服务器。

## 打包

```sh
npm run pack       # 当前系统的应用目录，输出 release/
npm run dist:win   # Windows NSIS 安装包，x64 + arm64
npm run dist:mac   # 分别生成 Purin-macOS-x86_64.dmg 和 Purin-macOS-arm64.dmg
```

Windows 本机预览程序位于 `release/win-unpacked/Purin.exe`，请保留整个目录。聊天窗口默认以 560×680 打开，小屏幕会自动缩小。可以拖动窗口顶部的空白处移动窗口，使用系统窗口按钮最小化、最大化或关闭窗口。macOS 保留原生菜单，关闭窗口后应用继续运行。Windows 关闭所有窗口时退出。

## 版本和应用内更新

桌面端的版本号取自 `package.json`，可在「设置 → 应用设置 → 版本更新」中查看。安装包和 Windows 更新清单使用同一版本号，对应的 Git 标签形如 `v0.0.2`。

Windows 首次安装请运行 `Purin-windows.exe`，同一个安装包支持 x64 和 ARM64。安装版启动时检查 GitHub Releases，也可以在「版本更新」手动检查。发现新版后，点击「下载并重启」，下载完成后会自动安装并重新打开 Purin。

Intel Mac 使用 `Purin-macOS-x86_64.dmg`，Apple 芯片 Mac 使用 `Purin-macOS-arm64.dmg`。打开 DMG，将 Purin 拖入「应用程序」。更新时请退出 Purin 后替换旧版本。分架构版本在「版本更新」中可打开相应的新版安装包。[桌面端下载](https://github.com/NEKOparapa/purin-desktop/releases/latest)

已安装桌面版 v0.0.2 或更早版本的 Mac 用户，请从上方发布页手动下载下一版。更新后即可在应用内打开带 `Purin-` 前缀的 DMG。

### 在 GitHub 发布

1. 在干净的分支运行 `npm version patch`、`npm version minor` 或 `npm version major`，再用 `git push origin HEAD --follow-tags` 推送版本提交和标签。
2. 推送与 `package.json` 一致的 `vX.Y.Z` 标签会触发 **Desktop release**。工作流在 macOS 上挂载两个 DMG，分别验证应用架构和版本，在 Windows 上校验安装包大小、SHA-512 和更新清单。发布页提供三个安装包和更新清单 `latest.yml`。Windows 更新时下载完整的 `Purin-windows.exe`，根据清单校验后安装。
3. 可在仓库 **Settings → Secrets and variables → Actions** 配置 macOS 签名和公证。`CSC_LINK` 保存 Base64 编码的 Developer ID Application 证书（含私钥的 .p12），`CSC_KEY_PASSWORD` 保存证书密码。`APPLE_ID`、`APPLE_APP_SPECIFIC_PASSWORD` 和 `APPLE_TEAM_ID` 用于公证。缺少凭据时，工作流使用临时签名并在发布说明中注明。Windows Authenticode 签名可用 `WIN_CSC_LINK` 和 `WIN_CSC_KEY_PASSWORD` 配置。

通过 **Actions → Desktop release → Run workflow** 可以单独验证打包，并在该次运行的 Artifacts 下取得安装包。[GitHub Actions 手动运行说明](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow)

## 结构

- `src/App.tsx`、`src/components/agent-settings.tsx`：会话、设备设置和主页。
- `src/components/ui/`：由 shadcn CLI 生成并纳入源码的 Button、Badge、Dialog。
- `src/index.css`、`src/App.css`：主题和响应式布局。
- `electron/main.cjs`、`electron/preload.cjs`：应用生命周期和类型受限的 IPC 接口。渲染器启用 sandbox/contextIsolation。
- `electron/agent.cjs`、`electron/activity.cjs`：主进程内的认证、持久收发、队列和系统活动采样。
- `electron-builder.yml`：Windows/macOS 打包目标。

构建资源使用相对路径，支持 Electron 的 `file://` 加载。生产页面使用 CSP，Vite 开发模式单独允许 React 热更新所需的内联脚本。

可继续通过 `npx shadcn@latest add <component>` 添加组件。参考：[shadcn Vite 配置](https://ui.shadcn.com/docs/installation/vite)、[Electron 上下文隔离](https://www.electronjs.org/docs/latest/tutorial/context-isolation)。
