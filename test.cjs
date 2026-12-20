// Run with Node.js 24+. All data and desktop services here are synthetic.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { stripTypeScriptTypes } = require('node:module')
const { join } = require('node:path')

const source = stripTypeScriptTypes(readFileSync(join(__dirname, 'init.ts'), 'utf8'))
  .replace(/^import .+ from "@opencode\/.+";?$/gm, '')
  .replace('export default plugin.defineWindow', 'return plugin.defineWindow')
const skills = [
  { id: 'demo-write', name: '撰稿', description: '起草一段说明' },
  { id: 'demo-review', name: '审阅', description: 'Review demo-write output' },
]

function signal() {
  const handlers = []
  let version = 0
  return { Connect: fn => handlers.push(fn), Version: () => version,
    Fire(value) { version++; handlers.forEach(fn => fn(value)) } }
}

function editor() {
  let text = ''
  const Changed = signal()
  return { Changed, Submitted: signal(), Version: Changed.Version, Text: () => text,
    SetText(t) { text = t; Changed.Fire(t) } }
}

async function boot(disk = {}) {
  const calls = [], pending = [], contributions = {}, ui = {}
  for (const kind of ['frame', 'col', 'row', 'text', 'icon', 'button', 'field']) {
    ui[kind] = (a, b) => ({ kind, props: kind === 'text' ? { ...b, text: a } : a,
      children: Array.isArray(b) ? b.filter(Boolean) : [] })
  }
  const setup = new Function('plugin', 'ui', 'task', source)(
    { defineWindow: f => f }, ui, { spawn: f => pending.push(f()) })
  const props = { sessionId: 'sample', directory: '/demo', width: 360 }
  const state = { draft: 'Draft', dialog: null }
  const Changed = signal()
  const services = {
    Store: { Value(key, initial) {
      disk[key] ??= structuredClone(initial)
      return { Changed, Version: Changed.Version, Get: () => structuredClone(disk[key]),
        Set(value) { disk[key] = structuredClone(value); Changed.Fire(value) } }
    } },
    Server: { IsLocal: () => true, CanWrite: () => true, Connected: signal(), OnEvent: signal, async RequestAsync(method, path, body, options) {
      calls.push([method, path, options.directory]); return { ok: true, json: { data: skills } }
    } },
    Servers: { Current: () => 'local' }, App: { Route: () => props, RouteChanged: signal() },
    Layout: { OpenPanel: id => { state.panel = id } },
    Dialog: { Open: (id, data) => { state.dialog = { id, data } }, Close: () => { state.dialog = null },
      IsOpen: id => state.dialog?.id === id },
    Composer: { Active: () => true, Directory: () => props.directory, Text: () => state.draft,
      InsertText: t => { state.draft += t }, Focus() {} },
  }
  const ctx = { GetService: key => services[key], CreateEditor: editor, CreateSignal: signal }
  for (const type of ['Panel', 'TitlebarItem', 'Slot', 'Dialog', 'Command', 'MentionProvider']) {
    ctx['Add' + type] = spec => { contributions[type] = spec }
  }
  setup(ctx)
  await Promise.all(pending)
  assert.deepEqual(calls, [['GET', '/api/skill', '/demo']])
  const view = { Handler: f => f, Memo: (key, version, build) => build() }
  const flatten = n => [n, ...n.children.flatMap(flatten)]
  function nodes() {
    return flatten(state.dialog ? contributions.Dialog.render(view, state.dialog) : contributions.Panel.render(view, props))
  }
  function click(text) {
    const b = nodes().find(n => n.kind === 'button' && n.props.text === text)
    assert.ok(b, 'Missing button: ' + text); b.props.onPress()
  }
  function fill(key, text) { nodes().find(n => n.props.key === key).props.editor.SetText(text) }
  const mention = (text, context = props) => contributions.MentionProvider.query(text, context)
  return { state, contributions, view, props, nodes, click, fill, mention, services, settle: () => Promise.all(pending) }
}

test('group management, exact ID search, persistence and removal', async () => {
  const disk = {}
  const a = await boot(disk)
  assert.equal(a.mention('sk:未分组').length, 2)
  a.click('新建分组'); a.fill('name', '写作'); a.click('保存')
  a.fill('search', 'demo-write'); a.click('移组'); a.click('写作')
  assert.deepEqual(a.mention('sk:写作').map(x => x.id), ['demo-write'])
  a.click('改名'); a.fill('name', '文章'); a.click('保存')
  const b = await boot(disk)
  assert.equal(b.mention('文章')[0].text, '@demo-write ')
  assert.deepEqual(b.mention('sk:', { directory: '/other' }), [])
  b.click('删除'); b.click('确认删除')
  assert.equal(b.mention('未分组').length, 2)
})

test('toolbar opens a dialog, preserves draft, and links to the manager', async () => {
  const a = await boot()
  const { Slot, Dialog, Panel } = a.contributions
  assert.equal(Slot.at, 'composer.toolbar')
  for (const compact of [true, false]) {
    Slot.render(a.view, { ...a.props, compact }).props.onPress()
    assert.equal(a.state.dialog.id, Dialog.id)
    if (compact) {
      a.fill('quick', '撰稿'); a.click('插入')
      assert.equal(a.state.draft, 'Draft @demo-write ')
    } else {
      a.click('管理'); assert.equal(a.state.panel, Panel.id)
    }
    assert.equal(a.state.dialog, null)
  }
})

test('drop and click both preview a single source before confirmation', async () => {
  const a = await boot(), requests = []
  const box = () => a.nodes().find(n => n.props.key === 'skill-import')?.props
  let picks = 0
  a.services.Workspace = {
    PickFileAsync: async () => { picks++; return ['demo.md'] },
    PickDirectoryAsync: async () => null,
  }
  a.services.Server.RpcAsync = async (id, method, input) => {
    assert.equal(id, 'skill-shelf'); assert.equal(method, 'manage')
    requests.push(input)
    return { ok: true, json: { output: input.action === 'apply' ? { done: true } :
      { ...input, id: 'demo', ticket: 'preview', dest: '/demo/skills/demo' } } }
  }
  a.click('安装技能'); a.click('选择文件夹'); await a.settle()
  box().onFileDrop({ paths: ['a', 'b'] }); assert.equal(requests.length, 0)
  const drop = box()
  drop.onFileDrop({ paths: ['资料/demo.zip'] }); drop.onPress(); await a.settle()
  assert.equal(picks, 0); assert.equal(box(), undefined)
  a.click('取消'); assert.deepEqual(requests, [{ action: 'install', source: '资料/demo.zip' }])
  a.click('安装技能'); box().onPress(); await a.settle()
  assert.equal(picks, 1); assert.equal(requests[1].source, 'demo.md')
  a.click('确认安装'); await a.settle()
  assert.deepEqual(requests[2], { action: 'apply', ticket: 'preview' })
  a.services.Server.IsLocal = () => false
  assert.ok(!a.nodes().some(n => n.props.text === '安装技能'))
})

test('local manager preserves attachments, blocks conflicts and restores backups', async t => {
  const fs = require('node:fs/promises')
  const { createManager } = await import('./manage.mjs')
  const tmp = await fs.mkdtemp(join(require('node:os').tmpdir(), 'shelf-test-'))
  t.after(() => fs.rm(tmp, { recursive: true, force: true }))
  const base = await fs.realpath(tmp), src = join(base, 'demo'), installed = join(base, 'skills', 'demo')
  await fs.mkdir(src); await fs.writeFile(join(src, 'SKILL.md'), '# Demo')
  await fs.writeFile(join(src, 'example.txt'), 'sample')
  const manage = createManager(base, {
    list: async () => [{ id: 'builtin', path: 'skill://builtin/SKILL.md' },
      { id: 'demo', path: join(installed, 'SKILL.md') }].filter(s => s.id !== 'demo' || require('node:fs').existsSync(installed)),
    reload: async () => {},
  })
  const preview = () => manage({ action: 'install', source: src })
  const apply = plan => manage({ action: 'apply', ticket: plan.ticket })
  assert.ok((await manage({ action: 'remove', id: 'builtin' })).error)
  const stale = await preview(); assert.equal(stale.count, 2)
  await fs.writeFile(join(src, 'SKILL.md'), '# Updated')
  assert.ok((await apply(stale)).error)
  const plan = await preview(); assert.ok((await apply(plan)).done)
  assert.ok((await apply(plan)).error); assert.ok((await preview()).error)
  const removal = await manage({ action: 'remove', id: 'demo' })
  assert.ok((await apply(removal)).done); await assert.rejects(fs.stat(installed), { code: 'ENOENT' })
  const [backup] = (await manage({ action: 'backups' })).backups
  assert.ok((await apply(await manage({ action: 'restore', key: backup.key }))).done)
  assert.equal(await fs.readFile(join(installed, 'example.txt'), 'utf8'), 'sample')
  assert.equal(await fs.readFile(join(installed, 'SKILL.md'), 'utf8'), '# Updated')
})
