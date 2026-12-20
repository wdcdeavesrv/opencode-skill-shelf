import plugin from "@opencode/plugin"
import ui from "@opencode/ui"

type Skill = { id: string; name: string; description?: string; path?: string }
type Backup = { id: string; date: string; key: string }
type Plan = { action: string; ticket: string; id: string; source: string; dest: string; count?: number; mode?: string }
type Result = Partial<Plan> & { error?: string; done?: boolean; refreshed?: boolean; backups?: Backup[] }
type Group = { name: string; ids: string[] }
type Folder = { name: string; skills: Skill[] }
const other = "未分组"
const defaults: Group[] = []

function folders(groups: Group[], skills: Skill[], search: string): Folder[] {
  const lines: Folder[] = groups.map(g => ({ name: g.name, skills: [] }))
  lines.push({ name: other, skills: [] })
  const query = search.toLowerCase().trim().replace(/^@/, "")
  const words = query.split(/\s+/)
  const exact = query && skills.some(s => s.id.toLowerCase() === query)
  for (const s of skills) {
    if (exact && s.id.toLowerCase() !== query) continue
    const index = groups.findIndex(g => g.ids.includes(s.id))
    const line = lines[index < 0 ? groups.length : index]
    if (!query || exact || words.every(w => `${line.name} ${s.name} ${s.id} ${s.description || ""}`.toLowerCase().includes(w))) line.skills.push(s)
  }
  return lines
}

export default plugin.defineWindow(ctx => {
  const store = ctx.GetService("Store").Value<Group[]>("groups", defaults)
  const server = ctx.GetService("Server")
  const app = ctx.GetService("App")
  const layout = ctx.GetService("Layout")
  const composer = ctx.GetService("Composer")
  const dialog = ctx.GetService("Dialog")
  const changed = ctx.CreateSignal()
  const search = ctx.CreateEditor(), quick = ctx.CreateEditor(), name = ctx.CreateEditor()
  const update = () => changed.Fire()
  let skills: Skill[] = [], scope = "", revision = 0, loading = false, error = ""
  let editing = false, rename = "", remove = "", moving = "", detail = "", notice = ""
  let folded: string[] = [], opened = ""
  let tools = false, busy = false, plan: Plan | null = null, backups: Backup[] | null = null
  const writable = () => server.IsLocal() && server.CanWrite()
  const keyFor = (dir: string) => `${ctx.GetService("Servers").Current() || ""}|${dir}`
  const directory = () => app.Route().directory || composer.Directory() || ""

  // Keep only metadata. Never request the bodies of individual skills or activate them.
  function load(dir: string, force = false) {
    const next = keyFor(dir)
    if (scope === next && !force) return
    if (scope !== next) {
      skills = []; detail = moving = notice = ""; scope = next; tools = false; plan = backups = null
    }
    const version = ++revision
    loading = true; error = ""; update()
    task.spawn(async () => {
      try {
        const r = await server.RequestAsync<{ data: Skill[] }>("GET", "/api/skill", undefined,
          { directory: dir || undefined, timeout: 10 })
        if (version !== revision) return
        if (!r.ok || !Array.isArray(r.json?.data)) throw new Error("skill list")
        skills = r.json.data.filter(s => s && typeof s.id === "string" && s.id.length > 0)
          .map(s => ({ id: s.id, name: s.name || s.id, description: (s.description || "").trim(), path: s.path }))
          .sort((a, b) => a.id < b.id ? -1 : a.id === b.id ? 0 : 1)
      } catch {
        if (version === revision) error = skills.length ? "刷新失败，仍显示上次列表" : "读取失败，请检查连接后刷新"
      } finally {
        if (version === revision) { loading = false; update() }
      }
    })
  }
  app.RouteChanged.Connect(route => load(route.directory || directory()))
  server.Connected.Connect(live => { if (live) load(directory(), true) })
  server.OnEvent("skill.updated").Connect(() => load(directory(), true))
  store.Changed.Connect(update)
  search.Changed.Connect(update); quick.Changed.Connect(update)
  load(directory())

  function reset() {
    tools = false; plan = backups = null
    editing = false; rename = remove = moving = notice = ""; name.SetText(""); update()
  }
  function manage(action: string, arg = "", dropped?: string) {
    if (busy) return
    const dir = directory(), current = scope, serverId = ctx.GetService("Servers").Current() || "local"
    const ready = () => current === scope && keyFor(directory()) === current && writable()
    if (!ready()) { notice = "仅支持本机可写服务，请检查当前项目。"; update(); return }
    const pending = plan
    if (action === "apply" && !pending) return
    reset(); busy = true; update()
    task.spawn(async () => {
      try {
        const input: Record<string, string> = { action }
        if (action === "install") {
          tools = true
          let path: string | null | undefined = dropped
          if (path === undefined) {
            const ws = ctx.GetService("Workspace")
            path = arg === "folder" ? await ws.PickDirectoryAsync({ title: "选择含 SKILL.md 的技能文件夹" })
              : (await ws.PickFileAsync({ title: "选择技能 ZIP 或 Markdown", extensions: ["zip", "md"], multiple: false }))?.[0]
          }
          if (!path || !ready()) return
          input.source = path
        } else if (action === "remove") input.id = arg
        else if (action === "restore") input.key = arg
        else if (action === "apply" && pending) input.ticket = pending.ticket
        const r = await server.RpcAsync<Result & {output?: Result}>("skill-shelf", "manage", input,
          { server: serverId, directory: dir || undefined, timeout: 65 })
        if (!ready()) return
        const result = r.json?.output || r.json
        if (!r.ok || !result) throw new Error("rpc")
        if (result.error) notice = result.error
        else if (result.done && pending) {
          const verb = pending.action === "remove" ? "已卸载并备份" : pending.action === "restore" ? "已恢复" : "已安装"
          notice = `${verb} @${pending.id}` + (result.refreshed === false ? "，请刷新技能列表" : "")
          if (pending.action !== "remove") {
            const group = store.Get().find(g => g.ids.includes(pending.id))?.name || other
            folded = folded.filter(f => f !== group); search.SetText(""); detail = pending.id
          } else detail = ""
          load(dir, true)
        } else if (result.backups) backups = result.backups
        else if (result.ticket && result.action && result.id && result.source && result.dest) {
          tools = false; plan = result as Plan
        } else throw new Error("rpc result")
      } catch {
        if (current === scope) notice = "未收到管理服务的结果。请先刷新核对，再检查插件是否已启用并允许 server-rpc。"
      } finally { busy = false; update() }
    })
  }
  function edit(target: string) {
    reset(); editing = true; rename = target; name.SetText(target); update()
  }
  function save() {
    if (!editing) return
    const label = name.Text().trim(), groups = store.Get()
    if (!label || label.length > 32) notice = "请输入 1–32 个字符"
    else if (label === other || groups.some(g => g.name !== rename && g.name.toLowerCase() === label.toLowerCase())) notice = "分组名已存在，请换一个"
    else if (rename && !groups.some(g => g.name === rename)) notice = "分组已变更，请取消后重试"
    else {
      store.Set(rename ? groups.map(g => g.name === rename ? { name: label, ids: g.ids } : g)
        : [...groups, { name: label, ids: [] }])
      if (opened === rename) opened = label
      folded = folded.filter(n => n !== rename)
      search.SetText(""); reset(); return
    }
    update()
  }
  name.Submitted.Connect(save)
  function move(id: string, to: string) {
    const groups = store.Get()
    if (to !== other && !groups.some(g => g.name === to)) return
    store.Set(groups.map(g => {
      const ids = g.ids.filter(x => x !== id)
      if (g.name === to) ids.push(id)
      return { name: g.name, ids }
    }))
    folded = folded.filter(n => n !== to); search.SetText(""); reset()
  }
  function insert(id: string) {
    if (!composer.Active() || keyFor(composer.Directory() || directory()) !== scope) {
      notice = "请在当前项目的聊天窗口中选择技能"; update(); return
    }
    if (dialog.IsOpen("picker")) dialog.Close()
    composer.InsertText((composer.Text() ? " " : "") + "@" + id + " ")
    composer.Focus(); notice = ""; update()
  }
  function button(text: string, run: () => void, variant: ButtonVariant = "ghost", help = "") {
    return ui.button({ text, size: "small", variant, help: help || text, onPress: run })
  }
  function hint(text: string) {
    return ui.text(text, { size: 12, color: "text-weak", wrap: true })
  }
  function head(label: string, count: number, open: boolean, run: () => void) {
    return ui.row({ grow: 1, minW: 0, align: "center", gap: 6, py: 6, px: 4, radius: 6,
      hover: "surface-hover", role: "button", cursor: "pointer", onPress: run }, [
      ui.icon(open ? "chevron-down" : "chevron-right", { size: 13, color: "icon-weak" }),
      ui.text(label, { grow: 1, minW: 0, truncate: true, weight: "semibold", color: "text-strong", help: label }),
      ui.text(count, { size: 12, tabular: true, color: "text-weak" }),
    ])
  }
  function skillRow(s: Skill, compact: boolean) {
    const expanded = !compact && detail === s.id
    return ui.col({ key: "s-" + s.id, gap: 5, px: 8, py: 6, radius: 7, fill: "surface-1" }, [
      ui.row({ w: "full", align: "center", gap: 4 }, [
        ui.col({ grow: 1, minW: 0, gap: 2, role: "button", cursor: "pointer", help: s.description || s.id,
          onPress: () => { if (compact) insert(s.id); else { detail = expanded ? "" : s.id; update() } } }, [
          ui.text(s.name, { truncate: !expanded, wrap: expanded, weight: "medium", size: 13 }),
          s.name !== s.id && ui.text("@" + s.id, { size: 11, truncate: !expanded, color: "text-weak" }),
        ]),
        !compact && button("移组", () => { reset(); moving = s.id; update() }),
        button("插入", () => insert(s.id), "outline", "将 @" + s.id + " 插入草稿"),
      ]),
      expanded && hint(s.description || "暂无说明"),
      expanded && (s.path && !s.path.startsWith("skill://") && writable()
        ? ui.row({ w: "full", align: "center", gap: 6 }, [
          ui.text("@" + s.id, { grow: 1, minW: 0, truncate: true, help: s.path, size: 12, color: "text-weak" }),
          button("卸载", () => manage("remove", s.id), "outline", "查看卸载路径并确认"),
        ]) : hint("只读技能 · 由系统、MCP 或远程服务提供")),
    ])
  }
  function groupRow(f: Folder, compact: boolean, filtering: boolean) {
    const open = filtering || (compact ? opened === f.name : !folded.includes(f.name))
    const custom = !compact && f.name !== other
    return ui.col({ key: "g-" + f.name, gap: 4, w: "full" }, [
      ui.row({ w: "full", align: "center", gap: 2 }, [
        head(f.name, f.skills.length, open, () => {
          if (filtering) (compact ? quick : search).SetText("")
          if (compact) opened = open && !filtering ? "" : f.name
          else folded = open && !filtering ? [...folded, f.name] : folded.filter(x => x !== f.name)
          update()
        }),
        custom && button("改名", () => edit(f.name)),
        custom && button("删除", () => { reset(); remove = f.name; update() }, "ghost-muted"),
      ]),
      open && !f.skills.length && hint(f.name === other ? "新技能会出现在此处" : "在技能旁点「移组」即可加入"),
      ...(open ? f.skills.map(s => skillRow(s, compact)) : []),
    ])
  }
  function manager(groups: Group[]) {
    if (busy) return hint("正在处理技能…")
    if (plan) {
      const p = plan, deleting = p.action === "remove"
      const verb = deleting ? "卸载" : p.action === "restore" ? "恢复" : "安装"
      return ui.col({ gap: 5, maxH: 230, scrollY: true }, [
        ui.text(`${verb} @${p.id}` + (p.count ? ` · ${p.count} 个文件` : ""), { weight: "semibold", wrap: true }),
        hint("来源：" + p.source), hint((deleting ? "备份至：" : "安装至：") + p.dest),
        hint(deleting ? "将移走整个技能，影响所有项目。保留分组，可从「备份」恢复。"
          : (p.mode === "md" ? "只安装此文件，不含附件。" : "") + "全局生效，请确认来源可信。"),
        ui.row({ gap: 6 }, [button("确认" + verb, () => manage("apply"), deleting ? "danger" : "primary"), button("取消", reset)]),
      ])
    }
    if (backups) return ui.col({ gap: 4 }, [
      hint(backups.length ? "已卸载的技能 · 恢复时保留原分组" : "暂无已卸载的技能"),
      ui.col({ maxH: 150, scrollY: true, gap: 3 }, backups.map(b =>
        button(`恢复 @${b.id} · ${b.date}`, () => manage("restore", b.key), "outline"))),
      button("返回", reset),
    ])
    if (tools) return ui.col({ w: "full", gap: 4 }, [
      ui.frame({ key: "skill-import", direction: "col", w: "full", minH: 108, pad: 12, gap: 6,
        align: "center", justify: "center", radius: 10, border: "border-strong", fill: "surface-1",
        hover: "surface-hover", role: "button", label: "拖拽技能到这里，或点击导入", cursor: "pointer", focusable: true,
        onPress: () => { if (tools) manage("install", "file") },
        onFileDrop: e => {
          if (!tools || busy) return
          const paths = e.paths
          if (!paths || paths.length !== 1 || !paths[0]) {
            notice = "请一次拖入一个 ZIP、MD 文件或技能文件夹。"; update(); return
          }
          manage("install", "drop", paths[0])
        },
      }, [
        ui.icon("cloud-upload", { size: 23, color: "text-interactive" }),
        ui.text("拖拽技能到这里，或点击导入", { weight: "semibold", size: 13, color: "text-strong", wrap: true }),
        hint("ZIP、MD 或含 SKILL.md 的文件夹"),
      ]),
      ui.row({ w: "full", gap: 4, align: "center" }, [button("选择文件夹", () => manage("install", "folder")),
        ui.frame({ grow: 1 }, []), button("取消", reset)]),
    ])
    if (editing) return ui.col({ gap: 6 }, [
      hint(rename ? "修改「" + rename + "」" : "新建分组"),
      ui.field({ editor: name, key: "name", placeholder: "输入分组名，回车保存", w: "full" }),
      ui.row({ gap: 6 }, [button("保存", save, "primary"), button("取消", reset)]),
    ])
    if (remove) return ui.col({ gap: 6 }, [
      hint(`删除「${remove}」？组内技能将移到「未分组」，技能文件保留。`),
      ui.row({ gap: 6 }, [button("确认删除", () => {
        store.Set(store.Get().filter(g => g.name !== remove))
        folded = folded.filter(n => n !== remove); if (opened === remove) opened = ""
        reset()
      }, "danger"), button("取消", reset)]),
    ])
    if (moving) return ui.col({ gap: 5 }, [
      hint("将 @" + moving + " 移至"),
      ui.col({ maxH: 166, scrollY: true, gap: 3 }, [...groups.map(g => g.name), other].map(n =>
        button(n, () => move(moving, n), "outline"))),
      button("取消", reset),
    ])
    return null
  }
  function render(view: View, dir: string, compact: boolean, width: number) {
    const editor = compact ? quick : search
    const version = [keyFor(dir), changed.Version(), store.Version(), editor.Version(), width].join("/")
    return view.Memo(compact ? "picker" : "panel", version, () => {
      const groups = store.Get(), term = editor.Text().trim()
      const here = !dir || keyFor(dir) === scope
      const list = folders(groups, here ? skills : [], term).filter(f => (!compact && !term) || f.skills.length)
      const total = list.reduce((n, f) => n + f.skills.length, 0)
      return ui.frame({ direction: "col", w: "full", h: compact ? 380 : "full", pad: 12, gap: 8,
        focusReturn: compact ? "skill-shelf-trigger" : undefined }, [
        ui.row({ w: "full", align: "center", gap: 4 }, [
          ui.text(`技能 · ${total}`, { grow: 1, weight: "semibold", color: "text-strong" }),
          button("刷新", () => load(dir || directory(), true)),
          compact ? button("管理", () => { dialog.Close(); layout.OpenPanel("library") }, "outline") : button("新建分组", () => edit(""), "primary"),
          compact && button("关闭", () => dialog.Close()),
        ]),
        ui.field({ key: compact ? "quick" : "search", editor, clearable: true, w: "full", placeholder: "搜索分组、技能或说明" }),
        !compact && !busy && !tools && !plan && !backups && !editing && !moving && !remove && (writable()
          ? ui.row({ gap: 6, align: "center" }, [
            button("安装技能", () => { reset(); tools = true; update() }, "outline"),
            button("备份", () => manage("backups")), hint("点技能名可卸载"),
          ]) : hint("安装和卸载仅限本机可写服务")),
        !compact && manager(groups),
        !!notice && hint(notice),
        loading ? hint("读取技能中…") : error ? hint(error) : !here ? hint("项目已切换，请刷新列表")
          : !total ? hint(term ? "没有匹配的技能" : "当前项目未发现技能") : null,
        ui.col({ key: "rows", w: "full", grow: 1, minH: 0, scrollY: true, gap: 7 },
          list.map(f => groupRow(f, compact, !!term))),
        hint(compact ? "选择后插入草稿，不会发送" : "点技能名查看说明 · 聊天框输入 @sk: 搜索"),
      ])
    })
  }

  ctx.AddPanel({ id: "library", title: "技能管理", icon: "folder", pane: "side", width: 360, launcher: true,
    onFocus: p => load(p.directory || directory()), render: (v, p) => render(v, p.directory, false, p.width) })
  const open = () => layout.OpenPanel("library")
  ctx.AddCommand({ id: "open", title: "技能管理：打开分组侧栏", slash: { name: "skill-shelf" }, run: open })
  ctx.AddTitlebarItem({ id: "library-btn", alwaysInTitlebar: true,
    show: () => app.Route().sessionId ? { label: "技能管理", icon: "folder", title: "整理技能分组" } : null, run: open })
  // Toolbar buttons can lack usable popover anchor bounds in Rune.
  ctx.AddDialog<{ directory: string }>({ id: "picker", title: "选择技能", size: "normal",
    render: (v, p) => render(v, p.data?.directory || directory(), true, 0) })
  ctx.AddSlot({ id: "skills", at: "composer.toolbar",
    render: (view, p) => view.Memo("skills-button", p.compact, () => ui.button({
      key: "skill-shelf-trigger", text: "技能", icon: p.compact ? undefined : "folder",
      size: "small", variant: "ghost", help: "按分组插入技能",
      onPress: view.Handler(() => {
        const dir = composer.Directory() || directory()
        load(dir)
        dialog.Open("picker", { directory: dir })
      }),
    })) })
  ctx.AddMentionProvider({ id: "grouped", label: "技能分组", prefix: "sk:", icon: "folder",
    query: (text, context) => {
      if (context.directory && keyFor(context.directory) !== scope) return []
      const result: MentionItem[] = []
      for (const group of folders(store.Get(), skills, text.replace(/^@?sk:/i, ""))) {
        for (const s of group.skills) {
          result.push({ id: s.id, label: group.name + " · " + s.name, text: "@" + s.id + " ",
            description: "@" + s.id + "  " + (s.description || "").slice(0, 64) })
          if (result.length >= 32) return result
        }
      }
      return result
    },
  })
})
