import { readFileSync } from 'node:fs'
import { readAppSource } from './helpers/app-source'
import { describe, expect, it } from 'vitest'

const appSource = readAppSource()
const dialogsSource = readFileSync(
  new URL('../../src/components/bots/BotDialogs.tsx', import.meta.url),
  'utf8',
)
const dataSource = readFileSync(
  new URL('../../src/components/bots/bots-data.ts', import.meta.url),
  'utf8',
)
const serverSource = readFileSync(new URL('../../server/bots.mjs', import.meta.url), 'utf8')
const i18nSource = readFileSync(new URL('../../src/lib/i18n.ts', import.meta.url), 'utf8')

describe('bot 吉祥物「在输入框上方显示」开关', () => {
  it('服务端默认值带 showOnComposer: true，归一化读这个字段', () => {
    expect(serverSource).toContain('showOnComposer: true')
    expect(serverSource).toContain("flag('animated')")
    expect(serverSource).toContain("flag('showOnComposer')")
  })

  it('前端类型与服务端 mascot 一一对应', () => {
    expect(dataSource).toContain('showOnComposer: boolean')
  })

  it('App 的 composerMascot 受开关控制，且拿不到 activeBot 时默认显示', () => {
    expect(appSource).toContain('composerMascot={botMode && composerMascotVisible')
    const botWorkspaceSource = readFileSync(new URL('../../src/hooks/useBotWorkspace.ts', import.meta.url), 'utf8')
    expect(botWorkspaceSource).toContain(
      'const composerMascotVisible = activeBot ? activeBot.mascot.showOnComposer !== false : true',
    )
  })

  it('设置弹窗里渲染这个开关，切换会写回 showOnComposer', () => {
    expect(dialogsSource).toContain("label={t('botMascotComposer')}")
    expect(dialogsSource).toContain('showOnComposer: mascotDraft.showOnComposer === false')
    expect(dialogsSource).toContain('animated: true, showOnComposer: true')
  })

  it('弹窗 header 是「吉祥物 + 名字」的身份行，预览跟草稿联动', () => {
    const headerIdx = dialogsSource.indexOf('border-b border-border px-5 py-3')
    expect(headerIdx).toBeGreaterThan(-1)
    const headerChunk = dialogsSource.slice(headerIdx, headerIdx + 900)
    expect(headerChunk).toContain('BotMascot state="idle" size={44} look={mascotDraft}')
    expect(headerChunk).toContain('{bot.name}')
  })

  it('四处开关走同一个 SwitchRow（吉祥物三开关 + 心跳到点必醒），不再各写一份', () => {
    const uses = dialogsSource.match(/<SwitchRow/g)?.length ?? 0
    expect(uses).toBe(4)
  })

  it('两种语言都有文案', () => {
    expect(i18nSource).toContain("botMascotComposer: 'Show above the chat input'")
    expect(i18nSource).toContain("botMascotComposer: '在输入框上方显示'")
    expect(i18nSource).toContain('botMascotComposerHint')
  })
})
