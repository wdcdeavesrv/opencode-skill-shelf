import { Plugin } from '@opencode/plugin'
import { Rpc } from '@opencode/plugin/rpc'
import { homedir } from 'node:os'
import path from 'node:path'
import { createManager } from './manage.mjs'

const shelf = Rpc.define({ id: 'skill-shelf', methods: {
  manage: { input: { type: 'object', properties: {
    action: { type: 'string' }, source: { type: 'string' }, id: { type: 'string' }, key: { type: 'string' }, ticket: { type: 'string' },
  }, required: ['action'], additionalProperties: false }, output: { type: 'object' } },
}, events: {} })

export default Plugin.define({ id: 'skill-shelf', async setup(ctx) {
  const base = path.join(homedir(), '.config', 'opencode')
  await ctx.rpc.register(shelf, { manage: createManager(base, ctx.skill) })
} })
