# 酷狗奖励助手（EchoMusicNext）

将原 EchoMusic 酷狗奖励助手迁移到 EchoMusicNext 原生插件 SDK。

## 功能

- 每日奖励领取：启动时可补领当日尚未完成的奖励。
- 听歌奖励：歌曲自然结束时可自动上报；支持手动 MixSongID。
- 广告奖励：按配置次数执行，服务端返回次数耗尽时自动停止。
- VIP 状态：手动查询当前酷狗 VIP 到期信息。
- 原生设置页：任务状态、进度、自动化开关、高级设置和最近日志。
- 本地持久化：按自然日保存任务状态；账号切换时清空旧账号当日任务状态。
- 安全：通过 EchoMusicNext 的酷狗授权快照读取当前会话；凭证只保留在内存，不写入日志或持久化数据。

## 安装

使用 EchoMusicNext 插件管理器导入 kugou-reward-1.0.0.echomod。安装后打开插件设置页，首次执行时允许酷狗凭证读取与网络访问权限。

要求 EchoMusicNext >= 0.1.9，Plugin SDK 1.x。

## 构建

在 EchoMusicNextPlugins SDK 工作区中，将本目录复制到 plugins/kugou-reward 后运行：

\`\`\`sh
npm ci --ignore-scripts
npx echo-plugin build plugins/kugou-reward --out dist
npx echo-plugin validate dist/kugou-reward-1.0.0.echomod
node plugins/kugou-reward/tests/crypto-smoke.cjs
\`\`\`

## 来源与许可说明

奖励接口、签名参数和任务行为依据 DeH40/echomusic-kugou-reward 0.5.0 进行适配；该仓库快照未包含 LICENSE 文件，因此此构建作为请求者的本地适配成品，不应在未确认上游授权前公开再分发。项目原 README 还列出了 develop202/kgcheckin 作为奖励流程参考。

设置页的 SettingRow.qml 与 SettingsSection.qml 来自 EchoMusicNextPlugins，随包附带其 MIT 许可文本 LICENSE-ECHOMUSICNEXT-UI-COMPONENTS.txt。该许可仅适用于对应 UI 组件，不代表上游奖励逻辑也采用 MIT 许可。

实际领取结果、账号权益与可用次数以酷狗服务器响应为准。
