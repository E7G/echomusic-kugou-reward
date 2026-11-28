# 酷狗奖励助手（EchoMusicNext）

EchoMusicNext 原生插件版本。本仓库只维护 EchoMusicNext 插件，不再包含旧版 EchoMusic 插件。

## 功能

- 每日奖励领取：启动时可补领当日尚未完成的奖励。
- 听歌奖励：歌曲自然结束时可自动上报，支持手动 MixSongID。
- 广告奖励：按配置次数执行，服务端返回次数耗尽时自动停止。
- VIP 状态：手动查询当前酷狗 VIP 到期信息。
- 原生设置页：任务状态、进度、自动化开关、高级设置和最近日志。
- 本地持久化：按自然日保存任务状态；账号切换时清空旧账号当日任务状态。
- 安全：通过 EchoMusicNext 的酷狗授权快照读取当前会话；凭证只保留在内存，不写入日志或持久化数据。

## 安装

下载仓库根目录的 `kugou-reward-1.0.0.echomod`，在 EchoMusicNext 插件管理器中导入并启用「酷狗奖励助手」。

首次执行时，按提示允许酷狗凭证读取和网络访问权限。

**运行要求：** EchoMusicNext >= 0.1.9，Plugin SDK 1.x。

## 从源码构建

本仓库是插件源码目录。需要在 EchoMusicNextPlugins SDK 工作区中构建：

```sh
git clone https://github.com/hoowhoami/EchoMusicNextPlugins.git
git clone https://github.com/E7G/echomusic-kugou-reward.git plugins/kugou-reward
npx echo-plugin build plugins/kugou-reward --out dist
npx echo-plugin validate dist/kugou-reward-1.0.0.echomod
node plugins/kugou-reward/tests/crypto-smoke.cjs
```

也可以直接使用仓库根目录提供的预构建 `.echomod` 安装包。

## 目录结构

- `manifest.json`：EchoMusicNext 插件清单。
- `plugin.config.json`：SDK 构建配置。
- `src/entry.ts`：插件逻辑。
- `Settings.qml`：原生设置界面。
- `tests/crypto-smoke.cjs`：签名、授权解析和状态迁移冒烟测试。
- `kugou-reward-1.0.0.echomod`：预构建安装包。

## 来源与许可说明

奖励接口、签名参数和任务行为依据 DeH40/echomusic-kugou-reward 0.5.0 进行适配。所依据的上游仓库快照未包含 LICENSE 文件；公开分发或再授权前，请先确认相关代码的授权范围。具体说明见 [NOTICE.md](NOTICE.md)。

设置页的 `SettingRow.qml` 与 `SettingsSection.qml` 来自 EchoMusicNextPlugins，随包附带其 MIT 许可文本 [LICENSE-ECHOMUSICNEXT-UI-COMPONENTS.txt](LICENSE-ECHOMUSICNEXT-UI-COMPONENTS.txt)。该许可仅适用于对应 UI 组件，不代表上游奖励逻辑也采用 MIT 许可。

实际领取结果、账号权益与可用次数以酷狗服务器响应为准。
