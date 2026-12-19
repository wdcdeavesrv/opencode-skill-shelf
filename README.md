# Skill Shelf · OpenCode 技能分组

在 OpenCode Desktop 的会话侧栏整理技能，在聊天框底部按组选择。界面为简体中文。

**Skill Shelf** is a Chinese-language GUI plugin for OpenCode Desktop (Rune). Organize skills in a side panel and insert `@skill-id` into a draft from the composer toolbar. No automatic sending.

## 安装 / Install

需要支持 [GUI 插件契约 1.22](https://opencode.ai/docs/build/plugins/gui/) 的 OpenCode Desktop。仅适用于桌面端的 Rune 界面。无需安装 npm 依赖或构建。

1. 在 GitHub 点击 **Code → Download ZIP**，解压。
2. 在 `~/.config/opencode/plugins/` 下新建 `skill-shelf` 文件夹，把 `plugin.toml` 和 `init.ts` 放在里面。Windows 的 `~` 对应 `%USERPROFILE%`。如果已安装同名插件，请先备份原文件。
3. 在 OpenCode 桌面端打开 **设置 → 扩展 → 插件**，找到「技能分组」，检查来源并启用。更新文件后点「重新加载」，桌面端可能再次要求确认。

Copy `plugin.toml` and `init.ts` into `~/.config/opencode/plugins/skill-shelf/` and enable **技能分组** in **Settings → Extensions → Plugins**. Requires Rune GUI contract 1.22. No build step.

```text
plugins/
└── skill-shelf/
    ├── plugin.toml
    └── init.ts
```

## 第一次使用

1. 打开一条会话，点顶部「技能管理」，也可以用 `/skill-shelf` 打开侧栏。
2. 首次使用时，当前项目的技能都在「未分组」。点「新建分组」，例如「写作」，再点技能旁的「移组」加入该组。点技能名查看说明。
3. 点击聊天框底部「技能」，展开分组或搜索，点「插入」。插件只在草稿中插入 `@技能ID`，你可以继续编辑。
4. 也可以在输入框键入 `@sk:`，接着输入分组名或关键词。候选数量受桌面端限制，完整列表可从「技能」按钮打开。

删除分组时其中的技能会回到「未分组」。分组按技能 ID 保存，同一 ID 在不同项目中共用分组。新增技能会自动进入「未分组」。如果列表过期，点「刷新」。

## 数据与权限

- 通过当前 OpenCode 服务的 `GET /api/skill` 获取列表。接口可能返回技能正文，插件只保留 ID、名称和说明用于显示及搜索。
- 分组名称与技能 ID 存在桌面端的插件存储中。插件不修改技能文件、配置或权限，不向第三方发送数据。
- 插件不附带任何技能。关闭插件可在扩展设置中完成；卸载时移除上述 `skill-shelf` 文件夹。

## 测试 / Tests

在仓库根目录使用 Node.js 24 或更高版本运行 `node --test test.cjs`。测试使用虚构技能和模拟桌面服务，不连接 OpenCode 实例。
