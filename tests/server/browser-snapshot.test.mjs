import { describe, expect, it } from 'vitest'
import { buildSnapshot, parseRef, resolveRef } from '../../server/browser/page-snapshot.mjs'

describe('server browser page snapshot', () => {
  it('compresses AXTree into dense generation-tagged refs and resolves them strictly', () => {
    const nodes = [
      { nodeId: '1', role: { value: 'RootWebArea' }, childIds: ['2', '3', '4'] },
      { nodeId: '2', parentId: '1', role: { value: 'heading' }, name: { value: 'Sign in' }, backendDOMNodeId: 101, childIds: ['2a'] },
      { nodeId: '2a', parentId: '2', role: { value: 'StaticText' }, name: { value: 'Sign in' } },
      { nodeId: '3', parentId: '1', role: { value: 'textbox' }, name: { value: 'Email' }, backendDOMNodeId: 102 },
      { nodeId: '4', parentId: '1', role: { value: 'button' }, name: { value: 'Submit' }, backendDOMNodeId: 103 },
    ]

    const snap = buildSnapshot(nodes, { generation: 3 })
    expect(snap.text).toContain('- heading - Sign in [ref=e1@g3]')
    expect(snap.text).toContain('- textbox - Email [ref=e2@g3]')
    expect(snap.text).toContain('- button - Submit [ref=e3@g3]')
    expect(snap.text).not.toContain('StaticText')

    expect(parseRef('e2@g3')).toEqual({ id: 'e2', generation: 3 })
    expect(parseRef('bad')).toBeNull()
    expect(resolveRef('e2@g3', snap)).toEqual({ ok: true, backendNodeId: 102 })
    expect(resolveRef('e2@g2', snap)).toMatchObject({ ok: false })
    expect(resolveRef('e99@g3', snap)).toMatchObject({ ok: false })
  })

  it('traverses non-ignored children inside ignored AXTree containers such as html and body', () => {
    const nodes = [
      { nodeId: '1', role: { value: 'RootWebArea' }, childIds: ['2'] },
      { nodeId: '2', parentId: '1', ignored: true, role: { value: 'none' }, childIds: ['3'] },
      { nodeId: '3', parentId: '2', ignored: true, role: { value: 'none' }, childIds: ['4', '5'] },
      { nodeId: '4', parentId: '3', ignored: false, role: { value: 'heading' }, name: { value: 'Hello' }, backendDOMNodeId: 10 },
      { nodeId: '5', parentId: '3', ignored: false, role: { value: 'button' }, name: { value: 'ClickMe' }, backendDOMNodeId: 11 },
    ]
    const snap = buildSnapshot(nodes, { generation: 2 })
    expect(snap.text).toContain('- heading - Hello [ref=e1@g2]')
    expect(snap.text).toContain('- button - ClickMe [ref=e2@g2]')
  })

  it('respects maxNodes and maxChars truncation budgets', () => {
    const children = Array.from({ length: 20 }, (_, i) => ({
      nodeId: String(i + 2),
      parentId: '1',
      role: { value: 'button' },
      name: { value: `Action ${i + 1}` },
      backendDOMNodeId: 200 + i,
    }))
    const nodes = [{ nodeId: '1', role: { value: 'RootWebArea' }, childIds: children.map((c) => c.nodeId) }, ...children]

    const byNodes = buildSnapshot(nodes, { generation: 1, maxNodes: 5 })
    expect(byNodes.truncated).toBe(true)
    expect(byNodes.nodeCount).toBe(5)

    const byChars = buildSnapshot(nodes, { generation: 1, maxChars: 60 })
    expect(byChars.truncated).toBe(true)
    expect(byChars.text).toContain('truncated at 60 characters')
  })
})
