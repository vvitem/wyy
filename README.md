# 雲音 (yunyin)

跨平台桌面端网易云音乐客户端（Mac + Windows），灵感来自 [Kumone](https://github.com/missuo/kumone) v0.3.16。

仓库：[github.com/vvitem/wyy](https://github.com/vvitem/wyy) · 预编译包见 [Releases](https://github.com/vvitem/wyy/releases)

**栈**：Tauri 2 · Rust 核心 · React + Vite + TypeScript  
**视觉**：Vinyl Night（深色 + `#EC4141`），签名动作 = 底栏封面主色 bleed

## 开发

```bash
pnpm install
pnpm tauri:dev          # 完整桌面壳（扫码登录需此模式）
pnpm dev                # 仅 Web UI（无后端，需登录的页面为空态）
```

构建：

```bash
pnpm tauri:build        # macOS .app/.dmg · Windows NSIS
```

macOS 上若本机 Finder AppleScript 定制 DMG 失败（常见 `-10006`），`tauri:build` 已设 `CI=true` 跳过该步骤；产物仍是可用的 `.app` / `.dmg`（布局为默认图标排列）。仅需 `.app` 时可：`CI=true pnpm tauri build --bundles app`。

## 架构

```
src/                    # React UI（侧栏 / 发现 / 底栏 / 队列 / 扫码登录）
src-tauri/src/
  crypto/               # weapi (AES-CBC+RSA) · eapi (AES-ECB+MD5)
  api/                  # NeteaseClient + cookie 持久化
  auth/                 # 二维码 URL / SVG
  player/               # 队列 · 随机 · 循环
  unblock/              # P0 灰歌：官方失败 → 可插拔 Source
  commands.rs           # Tauri IPC
  models/               # Track / PlayUrl / HomeFeed
```

登录：侧栏「扫码登录」→ `auth_qr_start` / `auth_qr_poll`（801 等待 / 802 确认 / 803 成功）。Cookie 存 `~/Library/Application Support/yunyin/cookies.json`（Windows: `%APPDATA%/yunyin/`）。

灰歌路径：`resolve_play_url` → 官方 URL → `UnblockService`（当前 stub，可换 Kuwo/Kugou/pyncmd）。未登录或失败时不返回假音源。

## 许可与声明

仅供学习与个人使用。音乐版权归属网易云及权利方。实现独立于 Kumone，架构分层有参考。
