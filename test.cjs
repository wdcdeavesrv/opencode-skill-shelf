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
    Server: { Connected: signal(), OnEvent: signal, async RequestAsync(method, path, body, options) {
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
  return { state, contributions, view, props, nodes, click, fill, mention }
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
