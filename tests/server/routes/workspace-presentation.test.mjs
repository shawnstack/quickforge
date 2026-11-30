import { afterEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Writable } from 'node:stream'
import { EventEmitter } from 'node:events'
import { handleWorkspaceApi, openWorkspaceExternalPath } from '../../../server/routes/workspace.mjs'
import { openPresentationFile } from '../../../server/utils/platform.mjs'

vi.mock('../../../server/project-config.mjs', async importOriginal => ({ ...await importOriginal(), registeredProjectContextFromId: vi.fn() }))
import { registeredProjectContextFromId } from '../../../server/project-config.mjs'

const dirs = []
async function workspace() {
  const workspaceRoot = await fs.mkdtemp(path.join(tmpdir(), 'qf-present-'))
  dirs.push(workspaceRoot)
  return { workspaceRoot }
}
afterEach(async () => { for (const dir of dirs.splice(0)) await fs.rm(dir, { recursive: true, force: true }) })

describe('workspace presentations', () => {
  it.each(['汇报 & 定稿.PPTX', '旧版.ppt'])('opens the original %s using its registered association', async name => {
    const ctx = await workspace(), opener = vi.fn(), file = path.join(ctx.workspaceRoot, name)
    await fs.writeFile(file, 'sample')
    await openWorkspaceExternalPath(ctx, name, 'presentation', { presentation: opener })
    expect(opener).toHaveBeenCalledWith(await fs.realpath(file))
  })
  it.each([['outside.txt', 415], ['../outside.pptx', 403], ['a.pptx:b.pptx', 400], ['missing.ppt', 404], ['folder.pptx', 400]])('rejects %s before launch', async (name, statusCode) => {
    const ctx = await workspace(), opener = vi.fn()
    await fs.mkdir(path.join(ctx.workspaceRoot, 'folder.pptx'))
    await expect(openWorkspaceExternalPath(ctx, name, 'presentation', { presentation: opener })).rejects.toMatchObject({ statusCode })
    expect(opener).not.toHaveBeenCalled()
  })
  it('rejects remote application launch before reading the body', async () => {
    await expect(handleWorkspaceApi({method:'POST'}, {}, new URL('http://localhost/api/workspace/open-external'), {isLocalRequest:false})).rejects.toMatchObject({statusCode:403})
  })
  it('sends exact presentation bytes as a UTF-8 named attachment', async () => {
    const ctx = await workspace(), chunks = [], name = '演示 (1).pptx', content = Buffer.from([0, 255, 1])
    await fs.writeFile(path.join(ctx.workspaceRoot, name), content)
    const response = new Writable({ write(chunk, _, done) { chunks.push(chunk); done() } })
    response.writeHead = vi.fn()
    vi.mocked(registeredProjectContextFromId).mockResolvedValueOnce(ctx)
    const url = new URL('http://localhost/api/workspace/presentation-download')
    url.search = new URLSearchParams({projectId:'registered',path:name}).toString()
    await expect(handleWorkspaceApi({method:'GET'}, response, url, {isLocalRequest:false, remoteAuthorized:false})).rejects.toMatchObject({statusCode:403})
    await handleWorkspaceApi({method:'GET'}, response, url, {isLocalRequest:false, remoteAuthorized:true})
    expect(response.writeHead).toHaveBeenCalledWith(200, expect.objectContaining({'content-disposition': `attachment; filename="presentation.pptx"; filename*=UTF-8''%E6%BC%94%E7%A4%BA%20%281%29.pptx`}))
    expect(Buffer.concat(chunks)).toEqual(content)
  })
  it.each(['win32','darwin','linux'])('hands a path to the %s opener as data', async platform => {
    const file = '/folder/展示 & 定稿.pptx'
    const child = new EventEmitter(), launch = vi.fn(() => { queueMicrotask(() => child.emit('close', 0)); return child })
    await openPresentationFile(file, platform, launch)
    const [,args,settings] = launch.mock.calls[0]
    expect(settings.shell).toBe(false)
    if (platform === 'win32') { expect(settings.env.QUICKFORGE_PRESENTATION_FILE).toBe(file); expect(args.join(' ')).not.toContain(file) }
    else expect(args).toContain(file)
  })
})
