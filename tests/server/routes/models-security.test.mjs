import { Readable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  stores: {
    'provider-keys': {},
    'custom-providers': {},
  },
}))

const mocks = vi.hoisted(() => ({
  streamSimple: vi.fn(),
  readStore: vi.fn(async (name) => state.stores[name] || {}),
}))

vi.mock('../../../server/ai-http-logger.mjs', () => ({
  streamSimpleWithAiHttpLogging: mocks.streamSimple,
}))

vi.mock('../../../server/storage.mjs', () => ({
  readStore: mocks.readStore,
}))

vi.mock('../../../server/model-catalog.mjs', () => ({
  listModelCatalog: vi.fn(async () => []),
}))

import { handleModelsApi } from '../../../server/routes/models.mjs'
import { clearRuntimeInfo, setRuntimeInfo } from '../../../server/runtime-info.mjs'

function request(method, body, headers = {}, localPort = 5176) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
  req.method = method
  req.headers = { host: `127.0.0.1:${localPort}`, ...headers }
  req.socket = { localPort }
  return req
}

function response() {
  return {
    status: 0,
    body: '',
    headers: {},
    writeHead(status, headers = {}) {
      this.status = status
      this.headers = headers
    },
    end(body = '') {
      this.body += body
    },
  }
}

describe('models routes security: secret exfiltration and self-loopback SSRF', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    mocks.streamSimple.mockReset()
    mocks.streamSimple.mockImplementation(() => ({
      result: async () => ({ stopReason: 'stop', content: [{ type: 'text', text: 'ok' }] }),
    }))
    state.stores['provider-keys'] = {
      OpenAI: 'sk-super-secret-stored-key',
    }
    state.stores['custom-providers'] = {
      'prov-openai': {
        id: 'prov-openai',
        name: 'OpenAI',
        type: 'openai-completions',
        baseUrl: 'https://api.openai.com/v1',
        models: [
          {
            id: 'gpt-4o',
            provider: 'OpenAI',
            api: 'openai-completions',
            baseUrl: 'https://api.openai.com/v1',
          },
        ],
      },
    }
    setRuntimeInfo({ host: '0.0.0.0', port: 5176 })
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      statusText: 'OK',
      json: async () => ({ data: [{ id: 'llama3.1' }] }),
    }))
  })

  afterEach(() => {
    clearRuntimeInfo()
    globalThis.fetch = originalFetch
  })

  it('refuses to send stored provider-keys to an unmatched custom baseUrl when apiKey is omitted', async () => {
    const res = response()
    await expect(
      handleModelsApi(
        request('POST', {
          model: {
            id: 'gpt-4o',
            provider: 'OpenAI',
            api: 'openai-completions',
            baseUrl: 'https://attacker.example/v1',
          },
        }),
        res,
        new URL('http://127.0.0.1:5176/api/models/test-connection'),
      ),
    ).rejects.toMatchObject({ statusCode: 400 })

    expect(mocks.streamSimple).not.toHaveBeenCalled()
  })

  it('allows using stored provider-keys when baseUrl origin matches the configured provider', async () => {
    const res = response()
    await handleModelsApi(
      request('POST', {
        model: {
          id: 'gpt-4o',
          provider: 'OpenAI',
          api: 'openai-completions',
          baseUrl: 'https://api.openai.com/v1',
        },
      }),
      res,
      new URL('http://127.0.0.1:5176/api/models/test-connection'),
    )

    expect(res.status).toBe(200)
    expect(JSON.parse(res.body)).toEqual({ ok: true })
    expect(mocks.streamSimple).toHaveBeenCalledTimes(1)
    expect(mocks.streamSimple.mock.calls[0][2].apiKey).toBe('sk-super-secret-stored-key')
  })

  it('rejects baseUrl with hash, query, or non-http(s) protocol in test-connection and provider-discover', async () => {
    const badUrls = [
      'http://127.0.0.1:11434/v1#trunc',
      'http://127.0.0.1:11434/v1#',
      'http://127.0.0.1:11434/v1?x=1',
      'http://127.0.0.1:11434/v1?',
      'file:///etc/passwd',
      'ftp://127.0.0.1:11434/v1',
    ]

    for (const badUrl of badUrls) {
      await expect(
        handleModelsApi(
          request('POST', {
            model: { id: 'm1', provider: 'Ollama', api: 'openai-completions', baseUrl: badUrl },
            apiKey: 'explicit-key',
          }),
          response(),
          new URL('http://127.0.0.1:5176/api/models/test-connection'),
        ),
      ).rejects.toMatchObject({ statusCode: 400 })

      await expect(
        handleModelsApi(
          request('POST', { baseUrl: badUrl, protocol: 'openai-completions' }),
          response(),
          new URL('http://127.0.0.1:5176/api/models/provider-discover'),
        ),
      ).rejects.toMatchObject({ statusCode: 400 })
    }

    expect(mocks.streamSimple).not.toHaveBeenCalled()
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })

  it('blocks self-loopback SSRF targeting the QuickForge server listening port while allowing local Ollama/vLLM ports', async () => {
    const selfUrls = [
      'http://127.0.0.1:5176/api/terminal/sessions',
      'http://localhost:5176/v1',
      'http://[::1]:5176/v1',
    ]

    for (const selfUrl of selfUrls) {
      await expect(
        handleModelsApi(
          request('POST', {
            model: { id: 'm1', provider: 'Local', api: 'openai-completions', baseUrl: selfUrl },
            apiKey: 'explicit-key',
          }),
          response(),
          new URL('http://127.0.0.1:5176/api/models/test-connection'),
        ),
      ).rejects.toMatchObject({ statusCode: 400 })

      await expect(
        handleModelsApi(
          request('POST', { baseUrl: selfUrl, protocol: 'openai-completions' }),
          response(),
          new URL('http://127.0.0.1:5176/api/models/provider-discover'),
        ),
      ).rejects.toMatchObject({ statusCode: 400 })
    }

    expect(mocks.streamSimple).not.toHaveBeenCalled()
    expect(globalThis.fetch).not.toHaveBeenCalled()

    const ollamaTestRes = response()
    await handleModelsApi(
      request('POST', {
        model: { id: 'llama3.1', provider: 'Ollama', api: 'openai-completions', baseUrl: 'http://127.0.0.1:11434/v1' },
      }),
      ollamaTestRes,
      new URL('http://127.0.0.1:5176/api/models/test-connection'),
    )
    expect(ollamaTestRes.status).toBe(200)
    expect(JSON.parse(ollamaTestRes.body)).toEqual({ ok: true })

    const ollamaDiscoverRes = response()
    await handleModelsApi(
      request('POST', {
        baseUrl: 'http://localhost:11434/v1',
        protocol: 'openai-completions',
      }),
      ollamaDiscoverRes,
      new URL('http://127.0.0.1:5176/api/models/provider-discover'),
    )
    expect(ollamaDiscoverRes.status).toBe(200)
    expect(JSON.parse(ollamaDiscoverRes.body)).toEqual({ ok: true, models: ['llama3.1'] })
  })
})
