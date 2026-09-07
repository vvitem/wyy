# WYYYY

> 跨平台桌面端网易云音乐客户端 · **Vinyl Night** 深色视觉  
> macOS · Windows · Tauri 2 · v0.2.5

[下载安装包](https://github.com/vvitem/wyy/releases) · [源码仓库](https://github.com/vvitem/wyy)

底栏封面主色 bleed 是签名交互；未登录可逛公开内容，登录后解锁推荐、红心、云盘与自建歌单。

<p align="center">
  <img src="docs/screenshots/04-now-playing.jpg" alt="全屏播放" width="880" />
  <br />
  <sub>全屏播放页</sub>
</p>

---

## 截图

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/01-discover.jpg" alt="发现" /><br />
      <sub>发现 · 精选歌单</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/02-search.jpg" alt="搜索" /><br />
      <sub>搜索 · 歌曲 / 歌单</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/03-playlist.jpg" alt="歌单详情" /><br />
      <sub>歌单详情</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/05-comments.jpg" alt="评论" /><br />
      <sub>评论抽屉</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/08-fm.jpg" alt="私人漫游" /><br />
      <sub>私人漫游</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/07-fm-danmaku.jpg" alt="弹幕设置" /><br />
      <sub>FM 评论弹幕设置</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/06-login.jpg" alt="扫码登录" /><br />
      <sub>扫码登录</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/04-now-playing.jpg" alt="全屏播放" /><br />
      <sub>全屏播放</sub>
    </td>
  </tr>
</table>

---

## 功能

| 模块 | 说明 |
|------|------|
| **每日推荐** | 登录后启动默认页，展示今日推荐歌曲 |
| **发现** | 精选歌单；搜索分「歌曲 / 歌单」栏，回车查询 |
| **私人漫游** | FM 播放；评论弹幕可调速度、密度、区域 |
| **最近播放** | 本机记录；登录后可与账号同步 |
| **我的 / 云盘** | 红心、自建歌单（创建 · 重命名 · 加歌）、云盘曲库 |
| **播放** | 队列、随机 / 循环、喜欢、评论、全屏播放页 |
| **登录** | 网易云 App 扫码，会话持久化到本机 |

**访客**：公开歌单、搜索可用。  
**登录后**：推荐、红心、云盘、自建歌单解锁。

---

## 下载

到 [Releases](https://github.com/vvitem/wyy/releases) 取当前版本安装包：

| 平台 | 文件名 |
|------|--------|
| macOS (Intel / x64) | `WYYYY-*-macos-x64.dmg` 或 `.app.zip` |
| Windows (x64) | `WYYYY-*-windows-x64-setup.exe` |

**macOS 未签名**：首次打开若被 Gatekeeper 拦截，打开「系统设置 → 隐私与安全性」，允许本次打开即可。

---

## 开发

**栈**：Tauri 2 · Rust · React · Vite · TypeScript

```bash
pnpm install
pnpm tauri:dev    # 完整桌面壳（扫码登录需此模式）
pnpm dev          # 仅 Web UI（无 Tauri 后端）
```

构建：

```bash
pnpm tauri:build  # macOS .app / .dmg · Windows NSIS
```

`tauri:build` 已设置 `CI=true`，避免 macOS 上 Finder AppleScript 定制 DMG 失败（常见 `-10006`）；产物仍是可用的 `.app` / `.dmg`。

只要 `.app`：

```bash
CI=true pnpm tauri build --bundles app
```

---

## 许可与声明

仅供学习与个人使用。音乐及相关版权归属网易云及权利方。

灵感来自 [Kumone](https://github.com/missuo/kumone)；本项目为独立实现。
