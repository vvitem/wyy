# WYYYY

跨平台桌面端网易云音乐客户端（macOS · Windows）。深色 **Vinyl Night** 视觉，签名动作是底栏封面主色 bleed。

[下载预编译包](https://github.com/vvitem/wyy/releases) · [源码仓库](https://github.com/vvitem/wyy)

**栈**：Tauri 2 · Rust · React · Vite · TypeScript  
**当前版本**：v0.2.5

<p align="center">
  <img src="docs/screenshots/01-discover.jpg" alt="发现 · 精选歌单" width="900" />
</p>

---

## 截图

| 发现 | 搜索（歌曲 / 歌单） |
|:---:|:---:|
| <img src="docs/screenshots/01-discover.jpg" alt="发现" width="420" /> | <img src="docs/screenshots/02-search.jpg" alt="搜索" width="420" /> |

| 歌单详情 | 全屏播放 |
|:---:|:---:|
| <img src="docs/screenshots/03-playlist.jpg" alt="歌单" width="420" /> | <img src="docs/screenshots/04-now-playing.jpg" alt="播放页" width="420" /> |

| 评论抽屉 | 扫码登录 |
|:---:|:---:|
| <img src="docs/screenshots/05-comments.jpg" alt="评论" width="420" /> | <img src="docs/screenshots/06-login.jpg" alt="登录" width="420" /> |

| 私人漫游 | 弹幕设置 |
|:---:|:---:|
| <img src="docs/screenshots/08-fm.jpg" alt="漫游" width="420" /> | <img src="docs/screenshots/07-fm-danmaku.jpg" alt="弹幕" width="420" /> |

---

## 功能

- **每日推荐** — 启动默认页，登录后看今日歌曲
- **发现** — 精选歌单；搜索支持歌曲 / 歌单分栏，回车查询
- **私人漫游** — FM 播放；评论弹幕（速度 / 密度 / 区域可调）
- **最近播放** — 本机记录，登录后可与账号同步
- **我的 / 云盘** — 红心、自建歌单（创建 · 重命名 · 加歌）、云盘曲库
- **播放体验** — 队列、随机 / 循环、喜欢、评论、全屏播放页
- **扫码登录** — 网易云 App 扫码，会话持久化到本机

未登录也可浏览公开歌单与搜索；登录后解锁推荐、红心、云盘与自建歌单。

---

## 下载

到 [Releases](https://github.com/vvitem/wyy/releases) 下载对应平台安装包：

| 平台 | 文件 |
|------|------|
| macOS (Intel) | `WYYYY-*-macos-x64.dmg` / `.app.zip` |
| Windows | `WYYYY-*-windows-x64-setup.exe` |

macOS 未签名：首次打开若被拦截，到「系统设置 → 隐私与安全性」允许即可。

---

## 开发

```bash
pnpm install
pnpm tauri:dev          # 完整桌面壳（扫码登录需此模式）
pnpm dev                # 仅 Web UI（无后端）
```

构建：

```bash
pnpm tauri:build        # macOS .app/.dmg · Windows NSIS
```

macOS 上若 Finder AppleScript 定制 DMG 失败（常见 `-10006`），`tauri:build` 已设 `CI=true` 跳过该步骤；产物仍是可用的 `.app` / `.dmg`。仅需 `.app`：

```bash
CI=true pnpm tauri build --bundles app
```

---

## 架构

```
src/                    # React UI（侧栏 / 发现 / 漫游 / 底栏 / 登录）
src-tauri/src/
  crypto/               # weapi (AES-CBC+RSA) · eapi (AES-ECB+MD5)
  api/                  # NeteaseClient + cookie 持久化
  auth/                 # 二维码 URL / SVG
  player/               # 队列 · 随机 · 循环
  unblock/              # 灰歌：官方失败 → 可插拔 Source
  commands.rs           # Tauri IPC
  models/               # Track / PlayUrl / HomeFeed
```

登录：侧栏「扫码登录」→ `auth_qr_start` / `auth_qr_poll`（801 等待 / 802 确认 / 803 成功）。  
Cookie：`~/Library/Application Support/wyyyy/cookies.json`（Windows：`%APPDATA%/wyyyy/`）。

播放地址：`resolve_play_url` → 官方 URL → `UnblockService`（当前 stub，可换 Kuwo / Kugou / pyncmd）。未登录或失败时不返回假音源。

---

## 许可与声明

仅供学习与个人使用。音乐版权归属网易云及权利方。  
灵感来自 [Kumone](https://github.com/missuo/kumone)；实现独立，架构分层有参考。
