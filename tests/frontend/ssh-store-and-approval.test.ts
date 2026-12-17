import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { useSshStore } from '@/stores/ssh-store'
import { buildApprovalCardDisplayModel } from '@/components/chat/panel-decoration/approval-card'

describe('SSH frontend store and approval card', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    useSshStore.getState().reset()
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('ignores stale loadHosts responses that arrive after a newer mutation or load', async () => {
    let resolveSlowFetch: ((value: Response) => void) | null = null
    let callCount = 0

    globalThis.fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === '/api/ssh/hosts' && (!init?.method || init.method === 'GET')) {
        callCount += 1
        if (callCount === 1) {
          return new Promise<Response>((resolve) => {
            resolveSlowFetch = resolve
          })
        }
        return Promise.resolve(new Response(JSON.stringify({
          hosts: [{ id: 'h-new', name: 'New Host', host: '10.0.0.2', port: 22, username: 'dev', authType: 'agent', createdAt: '', updatedAt: '' }],
          statuses: {},
          secretStorageMode: 'memory',
        }), { status: 200 }))
      }
      if (url === '/api/ssh/hosts' && init?.method === 'POST') {
        return Promise.resolve(new Response(JSON.stringify({
          host: { id: 'h-created', name: 'Created Host', host: '10.0.0.9', port: 22, username: 'ops', authType: 'agent', createdAt: '', updatedAt: '' },
        }), { status: 201 }))
      }
      return Promise.resolve(new Response('{}', { status: 200 }))
    }) as typeof fetch

    const staleLoad = useSshStore.getState().loadHosts()
    await useSshStore.getState().createHost({
      name: 'Created Host',
      host: '10.0.0.9',
      username: 'ops',
      authType: 'agent',
    })

    resolveSlowFetch!(new Response(JSON.stringify({
      hosts: [{ id: 'h-stale', name: 'Stale Host', host: '10.0.0.1', port: 22, username: 'old', authType: 'agent', createdAt: '', updatedAt: '' }],
      statuses: {},
      secretStorageMode: 'memory',
    }), { status: 200 }))
    await staleLoad

    expect(useSshStore.getState().hosts.map((h) => h.id)).toEqual(['h-created'])
  })

  it('renders prominent SSH host badge and target info on tool approval card when remoteTarget is set', () => {
    const model = buildApprovalCardDisplayModel({
      toolName: 'run_command',
      args: { command: 'rm -rf dist' },
      remoteTarget: {
        hostId: 'ssh_prod',
        hostName: 'prod-web-01',
        host: '10.9.8.7',
        port: 22,
        username: 'deploy',
        remotePath: '/srv/app',
      },
    })

    expect(model.badges).toContain('SSH · prod-web-01')
    expect(model.criticalParameters[0]).toEqual({
      label: 'SSH',
      value: 'prod-web-01 (deploy@10.9.8.7:/srv/app)',
    })
  })
})
