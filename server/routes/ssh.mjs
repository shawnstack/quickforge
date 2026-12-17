import { sendJson, readJsonBody, decodeSegment } from '../utils/response.mjs'
import { sshHostStore } from '../ssh/host-store.mjs'
import { sshConnectionManager } from '../ssh/connection-manager.mjs'
import { readLocalSshConfig } from '../ssh/ssh-config-parser.mjs'

function httpError(message, statusCode = 400, errorCode) {
  const err = new Error(message)
  err.statusCode = statusCode
  if (errorCode) err.errorCode = errorCode
  return err
}

function assertLocalMutationAllowed(requestContext) {
  if (requestContext?.isLocalRequest === false) {
    throw httpError('SSH host management is only available from local clients', 403, 'SSH_LOCAL_ONLY')
  }
}

function matchHostRoute(pathname) {
  const match = pathname.match(/^\/api\/ssh\/hosts\/([^/]+)(?:\/([^/]+))?$/)
  if (!match) return null
  return {
    id: decodeSegment(match[1]),
    action: match[2] ? decodeSegment(match[2]) : null,
  }
}

function matchChallengeRoute(pathname) {
  const match = pathname.match(/^\/api\/ssh\/host-key-challenges\/([^/]+)$/)
  return match ? decodeSegment(match[1]) : null
}

function handleSshEventsStream(req, res) {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  })

  const writeFrame = (event, payload) => {
    if (res.writableEnded || res.destroyed) return
    try {
      res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`)
    } catch {
      return
    }
  }

  writeFrame('snapshot', {
    statuses: sshConnectionManager.listStatuses(),
    challenges: sshConnectionManager.listPendingChallenges(),
  })

  const offStatus = sshConnectionManager.on('status', (status) => writeFrame('status', status))
  const offChallenge = sshConnectionManager.on('host_key_challenge', (challenge) => writeFrame('host_key_challenge', challenge))
  const offResolved = sshConnectionManager.on('challenge_resolved', (info) => writeFrame('challenge_resolved', info))

  const keepalive = setInterval(() => {
    if (!res.writableEnded && !res.destroyed) {
      res.write(': keepalive\n\n')
    }
  }, 20_000)
  keepalive.unref?.()

  const cleanup = () => {
    clearInterval(keepalive)
    offStatus()
    offChallenge()
    offResolved()
  }

  req.once('close', cleanup)
  res.once('close', cleanup)
}

/** Handle all /api/ssh/* HTTP routes for SSH hosts, connections, TOFU challenges, and remote browsing. */
export async function handleSshApi(req, res, url, requestContext = {}) {
  const pathname = url.pathname

  if (req.method === 'GET' && pathname === '/api/ssh/events') {
    handleSshEventsStream(req, res)
    return
  }

  if (req.method === 'GET' && pathname === '/api/ssh/status') {
    sendJson(res, 200, {
      statuses: sshConnectionManager.listStatuses(),
      challenges: sshConnectionManager.listPendingChallenges(),
      secretStorageMode: sshHostStore.getSecretStorageMode(),
    })
    return
  }

  if (pathname === '/api/ssh/config-import') {
    assertLocalMutationAllowed(requestContext)
    if (req.method === 'GET') {
      const parsed = await readLocalSshConfig()
      sendJson(res, 200, parsed)
      return
    }
    if (req.method === 'POST') {
      const body = await readJsonBody(req, 256 * 1024) || {}
      const requestedAliases = Array.isArray(body.aliases) ? new Set(body.aliases.map(String)) : null
      const parsed = await readLocalSshConfig()
      const existing = await sshHostStore.listHosts()
      const existingKeys = new Set(existing.map((h) => `${h.username}@${h.host}:${h.port}`))
      const candidates = requestedAliases
        ? parsed.hosts.filter((h) => requestedAliases.has(h.alias))
        : parsed.hosts
      const created = []
      const skipped = []
      const aliasToId = new Map()

      for (const candidate of candidates) {
        const key = `${candidate.username}@${candidate.host}:${candidate.port}`
        if (existingKeys.has(key)) {
          skipped.push({ alias: candidate.alias, reason: 'duplicate' })
          continue
        }
        const record = await sshHostStore.createHost({
          name: candidate.name,
          host: candidate.host,
          port: candidate.port,
          username: candidate.username,
          authType: candidate.authType,
          privateKeyPath: candidate.privateKeyPath,
        })
        existingKeys.add(key)
        aliasToId.set(candidate.alias, record.id)
        created.push(record)
      }

      for (const candidate of candidates) {
        if (!candidate.proxyJumpAlias) continue
        const targetId = aliasToId.get(candidate.alias)
        const jumpId = aliasToId.get(candidate.proxyJumpAlias)
        if (targetId && jumpId && targetId !== jumpId) {
          await sshHostStore.updateHost(targetId, { jumpHostId: jumpId }).catch(() => {})
        }
      }

      sendJson(res, 200, { created, skipped })
      return
    }
  }

  const challengeId = matchChallengeRoute(pathname)
  if (challengeId && req.method === 'POST') {
    assertLocalMutationAllowed(requestContext)
    const body = await readJsonBody(req, 16 * 1024) || {}
    const result = await sshConnectionManager.resolveHostKeyChallenge(challengeId, body.accept === true)
    sendJson(res, 200, result)
    return
  }

  if (pathname === '/api/ssh/hosts') {
    if (req.method === 'GET') {
      const hosts = await sshHostStore.listHosts()
      const statuses = Object.fromEntries(
        hosts.map((h) => [h.id, sshConnectionManager.getStatus(h.id)]),
      )
      sendJson(res, 200, {
        hosts,
        statuses,
        secretStorageMode: sshHostStore.getSecretStorageMode(),
      })
      return
    }
    if (req.method === 'POST') {
      assertLocalMutationAllowed(requestContext)
      const body = await readJsonBody(req, 64 * 1024) || {}
      const host = await sshHostStore.createHost(body)
      sendJson(res, 201, { host })
      return
    }
  }

  const hostRoute = matchHostRoute(pathname)
  if (hostRoute) {
    const { id, action } = hostRoute
    if (!action) {
      if (req.method === 'GET') {
        const host = await sshHostStore.getHost(id)
        if (!host) throw httpError(`SSH host not found: ${id}`, 404)
        sendJson(res, 200, { host, status: sshConnectionManager.getStatus(id) })
        return
      }
      if (req.method === 'PUT') {
        assertLocalMutationAllowed(requestContext)
        const body = await readJsonBody(req, 64 * 1024) || {}
        const host = await sshHostStore.updateHost(id, body)
        sendJson(res, 200, { host })
        return
      }
      if (req.method === 'DELETE') {
        assertLocalMutationAllowed(requestContext)
        await sshConnectionManager.disconnect(id)
        const result = await sshHostStore.deleteHost(id)
        sendJson(res, 200, result)
        return
      }
    }

    if (action === 'status' && req.method === 'GET') {
      sendJson(res, 200, { status: sshConnectionManager.getStatus(id) })
      return
    }

    if ((action === 'connect' || action === 'test') && req.method === 'POST') {
      assertLocalMutationAllowed(requestContext)
      const body = await readJsonBody(req, 32 * 1024) || {}
      const connected = await sshConnectionManager.ensureConnected(id, {
        forceReconnect: body.forceReconnect === true,
        password: typeof body.password === 'string' ? body.password : undefined,
        passphrase: typeof body.passphrase === 'string' ? body.passphrase : undefined,
      })
      sendJson(res, 200, {
        ok: true,
        status: sshConnectionManager.getStatus(id),
        systemInfo: connected.systemInfo,
        daemon: {
          hash: connected.daemonInfo.hash,
          pid: connected.daemonInfo.pid,
          transport: connected.daemonInfo.transport,
          reused: connected.daemonInfo.reused,
        },
      })
      return
    }

    if (action === 'disconnect' && req.method === 'POST') {
      assertLocalMutationAllowed(requestContext)
      await sshConnectionManager.disconnect(id)
      sendJson(res, 200, { ok: true, status: sshConnectionManager.getStatus(id) })
      return
    }

    if (action === 'directories' && req.method === 'GET') {
      assertLocalMutationAllowed(requestContext)
      const connected = await sshConnectionManager.ensureConnected(id)
      const requested = url.searchParams.get('path') || connected.systemInfo?.homedir || '/'
      const listing = await connected.rpc.call('fs.readdir', {
        path: requested,
        allowSensitive: false,
        limit: 500,
      })
      const directories = listing.entries
        .filter((item) => item.isDirectory)
        .map((item) => ({
          name: item.name,
          path: item.fullPath || item.path,
        }))
      const normalizedCurrent = listing.path.replace(/\\/g, '/')
      const parentPath = normalizedCurrent === '/'
        ? null
        : (normalizedCurrent.split('/').slice(0, -1).join('/') || '/')
      sendJson(res, 200, {
        hostId: id,
        currentPath: normalizedCurrent,
        parentPath,
        homedir: connected.systemInfo?.homedir || '/',
        directories,
      })
      return
    }

    if (action === 'mkdir' && req.method === 'POST') {
      assertLocalMutationAllowed(requestContext)
      const body = await readJsonBody(req, 16 * 1024) || {}
      const parentPath = String(body.parentPath || '').trim()
      const name = String(body.name || '').trim()
      if (!parentPath || !name || name.includes('/') || name.includes('\\') || name === '.' || name === '..') {
        throw httpError('Valid parentPath and directory name are required', 400)
      }
      const connected = await sshConnectionManager.ensureConnected(id)
      const fullPath = `${parentPath.replace(/\/+$/, '')}/${name}`
      const created = await connected.rpc.call('fs.mkdir', { path: fullPath, recursive: false })
      sendJson(res, 201, { path: created.path })
      return
    }
  }

  throw httpError('Not found', 404)
}
