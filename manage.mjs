import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)
const limit = 100 * 1024 * 1024
const valid = id => typeof id === 'string' && /^[\p{L}\p{N}_-][\p{L}\p{N}_.-]{0,99}$/u.test(id) && !id.endsWith('.') && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(id)
const fail = message => { throw new RangeError(message) }
const stat = file => fs.lstat(file).catch(e => { if (e.code !== 'ENOENT') throw e })
const same = (a,b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
async function directory(dir, create = false) {
  if (create && !await stat(dir)) await fs.mkdir(dir, { recursive: true })
  const s = await stat(dir)
  if (!s?.isDirectory() || s.isSymbolicLink() || !same(dir, await fs.realpath(dir))) fail('目录不存在或是链接，已停止。')
}
async function regular(file) {
  const s = await stat(file)
  if (!s?.isFile() || s.isSymbolicLink() || s.nlink > 1 || s.size > limit) fail('文件不存在、属于链接或超过 100 MB。')
  return s
}
async function checkMarkdown(file) {
  const s = await regular(file)
  if (!s.size || s.size > 4 * 1024 * 1024) fail('技能正文为空或超过 4 MB。')
  const text = await fs.readFile(file, 'utf8')
  if (!text.trim() || /[\0\ufffd]/.test(text)) fail('技能正文必须是有效的 UTF-8 文本。')
}
async function archive(script, file, dest) {
  const exe = path.join(process.env.SystemRoot || 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe')
  try {
    const result = await run(exe,['-NoProfile','-NonInteractive','-File',script,file,...(dest ? [dest] : [])],{ windowsHide:true,timeout:45000,maxBuffer:65536 })
    return JSON.parse(result.stdout.trim())
  } catch { fail('无法读取 ZIP。请使用只含一个技能的标准 ZIP（含 SKILL.md，解压后不超过 100 MB），或解压后选择文件夹。') }
}

// The same ordered file manifest must be seen at preview and at staging time.
async function folder(source, target) {
  const hash = createHash('sha256')
  let count = 0, size = 0, entries = 0
  async function visit(dir, relative, depth) {
    if (depth > 32) fail('文件夹层级过深。')
    await directory(dir)
    for (const name of (await fs.readdir(dir)).sort()) {
      if (++entries > 6000) fail('最多支持 6000 个文件和目录。')
      if (/^\.git$|^\.env(?:\.|$)/i.test(name)) fail('目录含 .git 或 .env，请先整理出单独的技能文件夹。')
      const file = path.join(dir,name), rel = path.join(relative,name)
      const s = await stat(file)
      if (!s || s.isSymbolicLink()) fail('文件夹含链接或文件发生变化，已停止。')
      if (s.isDirectory()) {
        if (target) await fs.mkdir(path.join(target,rel))
        await visit(file,rel,depth+1)
      } else {
        const info = await regular(file)
        if ((size += info.size) > limit) fail('技能总大小超过 100 MB。')
        const bytes = await fs.readFile(file)
        hash.update(JSON.stringify([rel,bytes.length])).update(bytes)
        if (target) await fs.writeFile(path.join(target,rel),bytes,{flag:'wx'})
        count++
      }
    }
  }
  await directory(source)
  await checkMarkdown(path.join(source,'SKILL.md'))
  await visit(source,'',0)
  return {count, digest:hash.digest('hex')}
}

export function createManager(base, registry) {
  const root = path.join(base,'skills'), bin = path.join(base,'skill-shelf-backups')
  const script = path.join(base,'plugins','skill-shelf','archive.ps1')
  const tickets = new Map()
  let working = false
  const target = (id,flat) => path.join(root, id + (flat ? '.md' : ''))
  async function list() {
    const result = await registry.list()
    const skills = result.data ?? result
    if (!Array.isArray(skills)) fail('无法核对当前技能，请刷新后重试。')
    return skills
  }
  async function available(id) {
    if (!valid(id)) fail('请用字母、汉字、数字、横线或下划线命名技能目录。')
    if ((await list()).some(s=>s.id.toLowerCase() === id.toLowerCase()) || await stat(target(id,false)) || await stat(target(id,true))) fail(`@${id} 已存在。请先卸载原版或更换名称，不会覆盖。`)
  }
  async function installInfo(source) {
    if (typeof source !== 'string' || !path.isAbsolute(source) || /^[/\\]{2}/.test(source) || source.includes('\0')) fail('请选择本机文件或文件夹。')
    const file = path.resolve(source), s = await stat(file)
    if (!s || s.isSymbolicLink() || !same(file,await fs.realpath(file))) fail('不能安装链接或不存在的路径。')
    let id = path.basename(file), mode = 'dir', info
    if (s.isDirectory()) {
      await available(id)
      if (same(file,base) || !path.relative(file,base).startsWith('..') && !path.isAbsolute(path.relative(file,base))) fail('请选择单个技能文件夹。')
      info = await folder(file)
    } else {
      await regular(file)
      const ext = path.extname(file).toLowerCase()
      id = path.parse(file).name
      info = {count:1,digest:createHash('sha256').update(await fs.readFile(file)).digest('hex')}
      if (ext === '.zip') {
        mode = 'zip'
        const meta = await archive(script,file)
        id = meta.folder || id; info.count = meta.count
      } else if (ext === '.md') {
        mode = 'md'
        if (id.toLowerCase() === 'skill') id = path.basename(path.dirname(file))
        await checkMarkdown(file)
      } else fail('请选择 ZIP、Markdown 或含 SKILL.md 的文件夹。')
      await available(id)
    }
    return {action:'install',id,mode,source:file,dest:target(id,false),...info}
  }
  async function removeInfo(id) {
    if (!valid(id)) fail('该技能只读。')
    const s = (await list()).find(s=>s.id === id)
    if (!s?.path || !path.isAbsolute(s.path)) fail('此技能由系统或其他服务提供，不能在这里卸载。')
    const flat = same(s.path,target(id,true)), source = target(id,flat)
    if (!flat && !same(s.path,path.join(source,'SKILL.md'))) fail('仅可卸载全局技能目录直属的本地技能。')
    await directory(root)
    if (!flat) await directory(source)
    const meta = await regular(s.path)
    return {action:'remove',id,source,dest:bin,flat,digest:[meta.ino,meta.size,meta.mtimeMs].join(':')}
  }
  async function backup(key) {
    if (typeof key !== 'string' || !/^\d{13}-[0-9a-f-]{36}$/.test(key)) fail('备份编号无效。')
    const parent = path.join(bin,key)
    await directory(bin); await directory(parent)
    const files = await fs.readdir(parent)
    if (files.length !== 1) fail('备份内容已变更。')
    const source = path.join(parent,files[0]), flat = (await stat(source))?.isFile()
    const id = flat ? path.parse(source).name : files[0]
    if (!valid(id) || flat && !files[0].endsWith('.md')) fail('备份名称无效。')
    if (!flat) await directory(source)
    await regular(flat ? source : path.join(source,'SKILL.md'))
    return {action:'restore',key,id,source,dest:target(id,flat),date:new Date(Number(key.slice(0,13))).toISOString().slice(0,10)}
  }
  async function publish(item) {
    await directory(root,true)
    if (item.action === 'remove') {
      const current = await removeInfo(item.id)
      if (current.source !== item.source || current.digest !== item.digest) fail('技能已变化，请重新确认。')
      await directory(bin,true)
      const parent = path.join(bin,Date.now()+'-'+randomUUID())
      await fs.mkdir(parent)
      await fs.rename(item.source,path.join(parent,path.basename(item.source)))
    } else if (item.action === 'restore') {
      const current = await backup(item.key)
      if (current.source !== item.source || current.dest !== item.dest) fail('备份已变化。')
      await available(item.id)
      await fs.rename(item.source,item.dest)
      await fs.rmdir(path.dirname(item.source)).catch(()=>{})
    } else {
      await available(item.id)
      const temp = await fs.mkdtemp(path.join(base,'.shelf-stage-'))
      try {
        const dest = path.join(temp,'skill')
        await fs.mkdir(dest)
        if (item.mode === 'dir') {
          if ((await folder(item.source,dest)).digest !== item.digest) fail('文件夹内容已变化，请重新选择。')
        } else {
          await regular(item.source)
          const bytes = await fs.readFile(item.source)
          if (createHash('sha256').update(bytes).digest('hex') !== item.digest) fail('文件已变化，请重新选择。')
          if (item.mode === 'zip') {
            const file = path.join(temp,'package.zip')
            await fs.writeFile(file,bytes,{flag:'wx'})
            await archive(script,file,dest)
          } else await fs.writeFile(path.join(dest,'SKILL.md'),bytes,{flag:'wx'})
        }
        await checkMarkdown(path.join(dest,'SKILL.md'))
        await available(item.id)
        await fs.rename(dest,item.dest)
      } finally { await fs.rm(temp,{recursive:true,force:true}).catch(()=>{}) }
    }
    let refreshed = true
    try { await registry.reload() } catch { refreshed = false }
    return {done:true, id:item.id, refreshed}
  }
  return async input => {
    if (working) return {error:'有操作正在进行，请稍后重试。'}
    working = true
    try {
      for (const [k,v] of tickets) if (v.expiry < Date.now()) tickets.delete(k)
      if (input.action === 'backups') {
        const backups = []
        if (await stat(bin)) {
          await directory(bin)
          for (const key of (await fs.readdir(bin)).sort().reverse()) {
            try { const {id,date} = await backup(key); backups.push({key,id,date}) } catch {}
          }
        }
        return {backups}
      }
      if (input.action === 'apply') {
        const entry = tickets.get(input.ticket)
        if (!entry) fail('确认已过期，请重新选择。')
        tickets.delete(input.ticket)
        return await publish(entry.item)
      }
      let item
      if (input.action === 'install') item = await installInfo(input.source)
      else if (input.action === 'remove') item = await removeInfo(input.id)
      else if (input.action === 'restore') { item = await backup(input.key); await available(item.id) }
      else fail('无效操作。')
      const ticket = randomUUID()
      if (tickets.size >= 32) tickets.delete(tickets.keys().next().value)
      tickets.set(ticket,{item,expiry:Date.now()+300000})
      const {action,id,source,dest,count,mode} = item
      return {ticket,action,id,source,dest,...(count ? {count,mode} : {})}
    } catch (e) {
      return {error:e instanceof RangeError ? e.message : '操作失败，请检查文件权限、占用及路径，再刷新列表。'}
    } finally { working = false }
  }
}
