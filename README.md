# Skill Shelf · OpenCode 技能分组

**v1.1.1** · 在 OpenCode Desktop 侧栏拖入、安装、卸载和恢复本机技能，在聊天框底部按分组选择。界面为简体中文。

**Skill Shelf** is a Chinese-language plugin for OpenCode Desktop (Rune). Organize skills, drag in local packages, review changes before installation, and restore removed skills. Insert `@skill-id` from the composer toolbar without sending the draft.

## 安装 / Install

需要支持 [GUI 插件契约 1.22](https://opencode.ai/docs/build/plugins/gui/) 和 [插件 RPC](https://opencode.ai/docs/build/plugins/rpc/) 的 OpenCode Desktop。开发环境为 Windows、Rune 和 OpenCode 2.6.4。无需安装 npm 依赖或构建。

1. 在 GitHub 点击 **Code → Download ZIP**，解压。
2. 在 `~/.config/opencode/plugins/` 下新建 `skill-shelf` 文件夹，复制下图中的 **5 个文件**。Windows 的 `~` 对应 `%USERPROFILE%`。从 1.0.x 升级时请先备份旧文件，保留目录名并更新全部 5 个文件。
3. 在 OpenCode 桌面端打开 **设置 → 扩展 → 插件**，找到「技能分组」，检查来源并启用。更新后点「重新加载」。新版申请 `server-rpc` 权限，桌面端可能要求重新确认。

Copy all five files below into `~/.config/opencode/plugins/skill-shelf/` and enable or reload **技能分组** in **Settings → Extensions → Plugins**. Review the `server-rpc` permission. ZIP import uses Windows PowerShell; elsewhere, extract the package and select its folder. Other platforms are untested.

```text
plugins/
└── skill-shelf/
    ├── plugin.toml
    ├── init.ts
    ├── server.js
    ├── manage.mjs
    └── archive.ps1
```

## 第一次使用

1. 打开一条会话，点顶部「技能管理」，也可以用 `/skill-shelf` 打开侧栏。
2. 首次使用时，当前项目的技能都在「未分组」。点「新建分组」，例如「写作」，再点技能旁的「移组」加入该组。点技能名查看说明。
3. 点击聊天框底部「技能」，展开分组或搜索，点「插入」。插件只在草稿中插入 `@技能ID`，你可以继续编辑。
4. 也可以在输入框键入 `@sk:`，接着输入分组名或关键词。候选数量受桌面端限制，完整列表可从「技能」按钮打开。

删除分组时其中的技能会回到「未分组」。分组按技能 ID 保存，同一 ID 在不同项目中共用分组。新增技能会自动进入「未分组」。如果列表过期，点「刷新」。

## 安装、卸载与恢复技能

- **导入**：点侧栏「安装技能」，将一个 ZIP、MD 或含 `SKILL.md` 的文件夹拖入方框。也可点击方框选择文件，或点「选择文件夹」。核对技能 ID、来源和目标路径，再点「确认安装」。带脚本或附件的技能请选择整个文件夹或 ZIP；单选 MD 只复制该文件。
- **范围**：安装到 `~/.config/opencode/skills/`，影响本机所有项目。只导入可信来源。已有同名技能会阻止安装或恢复。每次导入一个技能，最多 100 MB，正文为不超过 4 MB 的 UTF-8 文本。ZIP 导入依赖 Windows PowerShell；若系统限制脚本运行，可手动解压后选择文件夹。
- **卸载**：点技能名称展开详情，点「卸载」，检查路径后确认。插件会把整个技能移到 `~/.config/opencode/skill-shelf-backups/`，保留分组记录。仅支持全局技能目录下的直属技能文件夹和单个 MD。内置、MCP 和项目技能不支持卸载。
- **恢复**：点侧栏「备份」，选中记录并确认恢复。备份保存在本机，移除插件时仍会保留。若列表未及时更新，点「刷新」。

## 数据与权限

- 通过当前 OpenCode 服务的 `GET /api/skill` 获取列表。接口可能返回技能正文，界面只保留 ID、名称、说明和路径。
- 分组名称与技能 ID 存在桌面端的插件存储中。安装、卸载和恢复通过 `server-rpc` 调用服务端模块。界面仅在连接本机可写服务时提供管理操作。仅向可信客户端开放 OpenCode 服务。
- 文件操作使用默认配置目录 `~/.config/opencode/`。插件不会修改主配置或权限规则，不向第三方上传技能。
- 插件不附带任何技能。关闭插件可在扩展设置中完成；卸载时移除上述 `skill-shelf` 文件夹。

## 测试 / Tests

在仓库根目录使用 Node.js 24 或更高版本运行 `node --test test.cjs`。测试使用虚构技能、临时目录和模拟桌面服务，不连接 OpenCode 实例。拖拽测试模拟桌面事件。
