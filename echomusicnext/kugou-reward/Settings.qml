pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import EchoMusic.PluginSdk
import EchoMusic.Controls
import EchoMusic.Theme
import "./entry.mjs" as Backend

ColumnLayout {
    id: root
    objectName: "kugouRewardSettings"
    required property EchoPluginContext plugin
    property var snapshot: plugin.ui.state
    property bool busy: false
    property string message: ""
    property bool messageError: false
    property string draftMixsongId: ""
    property bool mixsongEditing: false
    readonly property var settings: snapshot.settings || ({})
    spacing: 12
    implicitWidth: 560
    implicitHeight: 760

    function invoke(command: string, args: var): void {
        if (busy)
            return;
        busy = true;
        message = "";
        Backend.awaitOperation(plugin.executeCommand(command, args || {})).then(function () {
            root.busy = false;
            root.snapshot = root.plugin.ui.state;
            root.messageError = false;
        }, function (error) {
            root.busy = false;
            root.messageError = true;
            root.message = error && error.message ? String(error.message) : String(error);
        });
    }

    function taskRunning(id: string): bool {
        const running = snapshot.running || [];
        return running.indexOf(id) >= 0;
    }

    Connections {
        target: root.plugin.ui
        function onStateChanged(): void {
            root.snapshot = root.plugin.ui.state;
            if (!root.mixsongEditing)
                root.draftMixsongId = String(root.settings.manualMixsongId || "");
        }
    }

    Component.onCompleted: {
        draftMixsongId = String(settings.manualMixsongId || "");
        invoke("state.refresh", {});
    }

    Rectangle {
        Layout.fillWidth: true
        radius: 16
        color: Theme.floating.elevated
        border.color: Theme.floatingBorder
        implicitHeight: overview.implicitHeight + 28
        RowLayout {
            id: overview
            anchors.fill: parent
            anchors.margins: 14
            spacing: 12
            Rectangle {
                Layout.preferredWidth: 48
                Layout.preferredHeight: 48
                radius: 14
                color: "#20b486"
                Label {
                    anchors.centerIn: parent
                    text: "♫"
                    color: "#08251d"
                    font: Theme.font(25, 800)
                }
            }
            ColumnLayout {
                Layout.fillWidth: true
                spacing: 3
                Label {
                    Layout.fillWidth: true
                    text: "酷狗奖励助手"
                    color: Theme.floatingText
                    font: Theme.font(16, Theme.semiboldWeight)
                }
                Label {
                    Layout.fillWidth: true
                    text: "每日奖励 · 听歌上报 · 广告奖励 · VIP 查询"
                    color: Theme.floatingSecondaryText
                    font: Theme.font(11, Theme.regularWeight)
                    wrapMode: Text.Wrap
                }
                Label {
                    Layout.fillWidth: true
                    text: "版本 1.0.0 · EchoMusicNext 原生插件"
                    color: Theme.floatingSecondaryText
                    font: Theme.font(10, Theme.regularWeight)
                }
            }
            EchoTag {
                text: String((snapshot.dashboard || {}).completed || 0) + "/" + String((snapshot.dashboard || {}).total || 0)
                tone: EchoTag.Accent
            }
        }
    }

    Rectangle {
        Layout.fillWidth: true
        radius: 10
        color: Theme.floating.elevated
        border.color: Theme.floatingBorder
        implicitHeight: statusRow.implicitHeight + 22
        RowLayout {
            id: statusRow
            anchors.fill: parent
            anchors.margins: 12
            spacing: 8
            Rectangle {
                Layout.preferredWidth: 8
                Layout.preferredHeight: 8
                radius: 4
                color: root.snapshot.running && root.snapshot.running.length > 0 ? "#d69a36" : "#20b486"
            }
            Label {
                Layout.fillWidth: true
                text: snapshot.statusText || "正在初始化…"
                color: Theme.floatingText
                font: Theme.font(12, Theme.mediumWeight)
                wrapMode: Text.Wrap
            }
            Label {
                text: snapshot.date || ""
                color: Theme.floatingSecondaryText
                font: Theme.font(10, Theme.regularWeight)
            }
        }
    }

    SettingsSection {
        Layout.fillWidth: true
        heading: "今日任务"
        subtitle: "同一天的完成状态会保存在本地；重复执行由酷狗服务端判断是否已领取"
        body: Component {
            ColumnLayout {
                spacing: 8
                Repeater {
                    model: root.snapshot.tasks || []
                    delegate: Rectangle {
                        required property var modelData
                        Layout.fillWidth: true
                        radius: 11
                        color: Theme.floating.elevated
                        border.color: Theme.floatingBorder
                        implicitHeight: taskColumn.implicitHeight + 20
                        ColumnLayout {
                            id: taskColumn
                            anchors.fill: parent
                            anchors.margins: 10
                            spacing: 5
                            RowLayout {
                                Layout.fillWidth: true
                                Label {
                                    Layout.fillWidth: true
                                    text: modelData.label || modelData.id
                                    color: Theme.floatingText
                                    font: Theme.font(12, Theme.semiboldWeight)
                                }
                                EchoTag {
                                    text: modelData.statusText || "待执行"
                                    tone: modelData.status === "success" || modelData.status === "already" || modelData.status === "exhausted" ? EchoTag.Accent : modelData.status === "failed" ? EchoTag.Custom : EchoTag.Neutral
                                    customTone: "#ef4444"
                                }
                            }
                            Label {
                                Layout.fillWidth: true
                                text: modelData.detail || ""
                                color: Theme.floatingSecondaryText
                                font: Theme.font(11, Theme.regularWeight)
                                wrapMode: Text.Wrap
                            }
                            ProgressBar {
                                Layout.fillWidth: true
                                visible: modelData.progress !== null && modelData.progress !== undefined
                                value: Math.max(0, Math.min(1, Number(modelData.progress || 0)))
                            }
                        }
                    }
                }
                RowLayout {
                    Layout.fillWidth: true
                    spacing: 8
                    EchoSoftButton {
                        Layout.fillWidth: true
                        text: root.busy ? "处理中…" : "补领今日未完成"
                        colors: Theme.floating
                        enabled: !root.busy
                        onClicked: root.invoke("task.runMissing", {})
                    }
                    EchoSoftButton {
                        Layout.fillWidth: true
                        text: "停止全部任务"
                        colors: Theme.floating
                        enabled: !root.busy && (root.snapshot.running || []).length > 0
                        onClicked: root.invoke("task.cancelAll", {})
                    }
                    EchoSoftButton {
                        text: "查询 VIP"
                        colors: Theme.floating
                        enabled: !root.busy && !root.taskRunning("vipStatus")
                        onClicked: root.invoke("task.run", { id: "vipStatus", force: true })
                    }
                }
            }
        }
    }

    SettingsSection {
        Layout.fillWidth: true
        heading: "手动操作"
        subtitle: "手动操作不会改变自动任务开关"
        body: Component {
            ColumnLayout {
                spacing: 8
                RowLayout {
                    Layout.fillWidth: true
                    EchoSoftButton {
                        Layout.fillWidth: true
                        text: "领取每日奖励"
                        colors: Theme.floating
                        enabled: !root.busy && !root.taskRunning("dailyClaim")
                        onClicked: root.invoke("task.run", { id: "dailyClaim", force: true })
                    }
                    EchoSoftButton {
                        Layout.fillWidth: true
                        text: "上报听歌奖励"
                        colors: Theme.floating
                        enabled: !root.busy && !root.taskRunning("listenReward")
                        onClicked: root.invoke("task.run", { id: "listenReward", force: true, trackId: root.settings.manualMixsongId || root.snapshot.currentTrack.id || "" })
                    }
                    EchoSoftButton {
                        Layout.fillWidth: true
                        text: "广告奖励"
                        colors: Theme.floating
                        enabled: !root.busy && !root.taskRunning("adReward")
                        onClicked: root.invoke("task.run", { id: "adReward", force: true })
                    }
                }
                Label {
                    Layout.fillWidth: true
                    text: {
                        const track = root.snapshot.currentTrack || {};
                        return track.id ? "当前歌曲：" + (track.title || "未命名歌曲") + (track.artist ? " · " + track.artist : "") + "（" + track.id + "）" : "当前歌曲：尚未识别到 MixSongID";
                    }
                    color: Theme.floatingSecondaryText
                    font: Theme.font(11, Theme.regularWeight)
                    wrapMode: Text.Wrap
                }
            }
        }
    }

    SettingsSection {
        Layout.fillWidth: true
        heading: "自动化设置"
        subtitle: "启动时只补领当日尚未完成的任务；听歌奖励在歌曲自然结束时触发"
        body: Component {
            ColumnLayout {
                spacing: 0
                SettingRow {
                    Layout.fillWidth: true
                    title: "启动时补领每日奖励"
                    hint: "登录并完成授权后自动检查当天状态"
                    switchRow: true
                    editor: Component {
                        EchoSwitch {
                            checked: !!root.settings.autoDailyClaim
                            enabled: !root.busy
                            onToggled: root.invoke("settings.patch", { autoDailyClaim: checked })
                        }
                    }
                }
                SettingRow {
                    Layout.fillWidth: true
                    title: "启动时补领广告奖励"
                    hint: "最多执行设置的次数；可随时停止"
                    switchRow: true
                    editor: Component {
                        EchoSwitch {
                            checked: !!root.settings.autoAd
                            enabled: !root.busy
                            onToggled: root.invoke("settings.patch", { autoAd: checked })
                        }
                    }
                }
                SettingRow {
                    Layout.fillWidth: true
                    title: "歌曲自然结束后自动上报"
                    hint: "同一播放序列只处理一次；每日任务完成后不重复上报"
                    switchRow: true
                    editor: Component {
                        EchoSwitch {
                            checked: !!root.settings.autoListenReward
                            enabled: !root.busy
                            onToggled: root.invoke("settings.patch", { autoListenReward: checked })
                        }
                    }
                }
            }
        }
    }

    SettingsSection {
        Layout.fillWidth: true
        heading: "高级设置"
        subtitle: "广告次数、请求间隔和歌曲 MixSongID"
        body: Component {
            ColumnLayout {
                spacing: 10
                SettingRow {
                    Layout.fillWidth: true
                    title: "手动 MixSongID"
                    hint: "留空时优先识别当前歌曲；仅接受正整数"
                    switchRow: false
                    editor: Component {
                        EchoTextField {
                            id: mixsong
                            Layout.fillWidth: true
                            colors: Theme.floating
                            text: root.draftMixsongId
                            placeholderText: "自动识别当前歌曲"
                            maximumLength: 24
                            onActiveFocusChanged: root.mixsongEditing = activeFocus
                            onTextEdited: root.draftMixsongId = text
                            onEditingFinished: {
                                root.mixsongEditing = false
                                root.invoke("settings.patch", { manualMixsongId: text })
                            }
                        }
                    }
                }
                SettingRow {
                    Layout.fillWidth: true
                    title: "广告奖励次数"
                    hint: "1–8 次；实际可领取次数以服务端返回为准"
                    switchRow: false
                    editor: Component {
                        SpinBox {
                            from: 1
                            to: 8
                            editable: true
                            value: Number(root.settings.adMaxTimes || 8)
                            onValueModified: root.invoke("settings.patch", { adMaxTimes: value })
                        }
                    }
                }
                SettingRow {
                    Layout.fillWidth: true
                    title: "广告请求间隔"
                    hint: "5–120 秒"
                    switchRow: false
                    editor: Component {
                        SpinBox {
                            from: 5
                            to: 120
                            editable: true
                            value: Number(root.settings.adDelaySeconds || 30)
                            onValueModified: root.invoke("settings.patch", { adDelaySeconds: value })
                        }
                    }
                }
                SettingRow {
                    Layout.fillWidth: true
                    title: "请求超时"
                    hint: "5–120 秒"
                    switchRow: false
                    editor: Component {
                        SpinBox {
                            from: 5
                            to: 120
                            editable: true
                            value: Number(root.settings.requestTimeoutSeconds || 20)
                            onValueModified: root.invoke("settings.patch", { requestTimeoutSeconds: value })
                        }
                    }
                }
            }
        }
    }

    SettingsSection {
        Layout.fillWidth: true
        heading: "运行日志"
        subtitle: "最多保留最近 80 条；不会记录登录凭证或授权快照"
        body: Component {
            ColumnLayout {
                spacing: 6
                Label {
                    Layout.fillWidth: true
                    text: root.snapshot.auth ? root.snapshot.auth.message : "尚未检查账号授权"
                    color: Theme.floatingSecondaryText
                    font: Theme.font(11, Theme.regularWeight)
                    wrapMode: Text.Wrap
                }
                TextArea {
                    Layout.fillWidth: true
                    Layout.preferredHeight: 150
                    readOnly: true
                    wrapMode: TextEdit.Wrap
                    color: Theme.floatingText
                    text: {
                        const logs = root.snapshot.logs || [];
                        return logs.slice().reverse().map(function (entry) {
                            const time = entry.at ? new Date(entry.at).toLocaleTimeString() : "--:--:--";
                            return "[" + time + "] [" + entry.level + "] " + entry.message;
                        }).join("\n");
                    }
                }
            }
        }
    }

    Label {
        Layout.fillWidth: true
        visible: root.message.length > 0
        text: root.message
        color: root.messageError ? Theme.colors.danger : Theme.floatingSecondaryText
        font: Theme.font(11, Theme.regularWeight)
        wrapMode: Text.Wrap
    }
    Label {
        Layout.fillWidth: true
        text: "首次执行需要在 EchoMusicNext 的插件授权提示中允许读取酷狗登录凭证和网络访问。凭证只用于当前会话，不会保存到插件数据或日志。"
        color: Theme.floatingSecondaryText
        font: Theme.font(10, Theme.regularWeight)
        wrapMode: Text.Wrap
    }
}
