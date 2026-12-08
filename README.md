<div align="center">

<img src="./public/app-icon.png" width="96" alt="Purin Desktop Logo" />

# Purin Desktop

**住在屏幕边缘的数字执事与桌面生产力中枢**

闲暇时化作一只安静趴在桌面的小猫，忙碌时为你连接本机 AI 编程助手、系统应用与跨端工作流。

<p>
  <a href="https://github.com/NEKOparapa/purin-desktop/releases/latest">
    <img src="https://img.shields.io/github/v/release/NEKOparapa/purin-desktop?style=flat-square&label=Latest%20Release&color=EA580C" alt="Latest Release" />
  </a>
  <img src="https://img.shields.io/badge/Windows-x64%20%C2%B7%20ARM64-18181B?style=flat-square&logo=windows" alt="Windows" />
  <img src="https://img.shields.io/badge/macOS-Apple%20Silicon%20%C2%B7%20Intel-18181B?style=flat-square&logo=apple" alt="macOS" />
  <img src="https://img.shields.io/badge/Stack-Electron%20%C2%B7%20React%20%C2%B7%20TS-18181B?style=flat-square" alt="Tech Stack" />
</p>

<p>
  <a href="https://github.com/NEKOparapa/purin-desktop/releases/latest"><b>⬇️ 下载 Windows / macOS 最新安装包</b></a>
</p>

<p>
  <a href="https://github.com/NEKOparapa/Purin">🧠 Purin 核心大脑</a> ·
  <b>💻 Desktop 桌面端</b> ·
  <a href="https://github.com/NEKOparapa/purin-mobile">📱 Mobile 移动端</a> ·
  <a href="https://github.com/NEKOparapa/purin-esp32">📟 ESP32 墨水屏终端</a>
</p>

</div>

---

## ✨ 核心体验

**Purin Desktop** 是 [Purin](https://github.com/NEKOparapa/Purin) 个人 AI 执事在 Windows 与 macOS 上的原生桌面终端。它把“无压力的陪伴感”与“深度的本地桌面控制力”合二为一。

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>🐱 灵动桌面小猫模式</h3>
      <p>轻点助手头像，主窗口即刻收拢为停驻在屏幕边缘的小猫。支持跨屏拖拽记忆位置、单击速聊、<b>直接把文档或图片拖到小猫身上投喂</b>；回复气泡随阅读时长温柔停留，不抢占你的注意力。</p>
    </td>
    <td width="50%" valign="top">
      <h3>🤖 对话中调度本地 AI 助手</h3>
      <p>内置 AI 编程助手连接器，一键安装并接入本机的 <b>Claude Code</b>、<b>ChatGPT Codex</b> 与 <b>Google Antigravity</b>。即便人不在电脑前，也能在手机对话里让家里或工位上的电脑帮你读代码、跑任务。</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>📎 多模态交互与原生应用桥接</h3>
      <p>内置语音录音转写，支持拖拽上传图片及 PDF、Office、表格、EPUB 等本地文档并在会话中持续追问；macOS 端更可直接联动<b>访达（Finder）、备忘录、Apple Music 与系统朗读</b>。</p>
    </td>
    <td width="50%" valign="top">
      <h3>🛡️ 懂分寸的专注感知（可选）</h3>
      <p>按需开启桌面前台活动、长停留窗口快照与输入脉络采集。密码框自动跳过，疑似密钥、卡号与验证码在<b>本机入队前即完成脱敏遮盖</b>，让执事理解你在忙什么，同时守住隐私底线。</p>
    </td>
  </tr>
</table>

### 更多贴心细节

- **跨端实时会话与日程日历**：左上角内嵌紧凑周视图 / 宽屏月视图日历，当日安排与跨设备通知圆点提示一目了然；来自手机或定时任务的对话实时同步浮现。
- **可控的远程终端工具**：支持按需授权本机 PowerShell / CMD / macOS Shell 执行受限时长的远程指令，随时可一键关停。
- **精致明暗主题与丝滑热更**：提供浅色、深色与跟随系统三种外观；支持应用内检查更新，Windows 端可一键下载并自动重启完成升级。

---

## 🚀 三步连接上手

1. **下载安装**：前往 [Releases 页面](https://github.com/NEKOparapa/purin-desktop/releases/latest) 下载对应系统的安装包（Windows 通用安装包 `Purin-windows.exe`，或 macOS 对应的 `arm64` / `x86_64` DMG）。
2. **获取配对链接**：在你的 Purin 后端管理面板打开 **「设备 → 添加设备」**，复制生成的配对邀请链接。
3. **一键接入**：打开桌面端 **「设置 → 连接」** 粘贴链接，客户端将自动完成本机登记并同步历史对话。

---

## 🛠️ 本地开发与构建

环境要求：**Node.js 24 LTS**。

```bash
# 安装依赖并启动桌面开发模式（Vite + Electron）
npm ci
npm run dev

# 打包发行安装包
npm run dist:win   # 构建 Windows (x64 + arm64) 安装包
npm run dist:mac   # 构建 macOS (Apple Silicon + Intel) DMG
```

---

<div align="center">
  <sub>Part of the <a href="https://github.com/NEKOparapa/Purin">Purin</a> Ecosystem · 在屏幕一角，随时准备接住你的奇思妙想。</sub>
</div>
