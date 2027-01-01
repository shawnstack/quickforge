import { describe, expect, it } from 'vitest'
import { readWorkbenchFile } from './helpers/workbench-test-helpers'

const analogSource = readWorkbenchFile('src/components/workbench/WorkbenchAnalog.tsx')
const analogCss = readWorkbenchFile('src/components/workbench/workbench-analog.css')
const i18nSource = readWorkbenchFile('src/lib/i18n.ts')
const headerSource = readWorkbenchFile('src/components/app/ConversationHeader.tsx')
const headerNavSource = readWorkbenchFile('src/components/sidebar/chat-sidebar/SidebarHeaderNav.tsx')

describe('工作台入口与文案契约', () => {
  it('入口不单独占 icon：顶栏无 TowerControl，左上角品牌 logo 不再开工作台（改为侧栏开合）', () => {
    expect(headerSource).not.toContain('TowerControl')
    expect(headerSource).toContain('<WorkbenchPortal open={workbenchOpen} onClose={() => setWorkbenchOpen(false)} />')
    expect(headerSource).toContain("import { WorkbenchPortal } from '@/components/workbench/WorkbenchAnalog'")
    expect(headerNavSource).not.toContain('setWorkbenchOpen')
    expect(headerNavSource).not.toContain("t('workbenchTitle')")
  })

  it('左上角品牌 icon 与展开态的收起按钮都绑 onToggleSidebar，且没有展开按钮与工作台入口', () => {
    expect(headerNavSource.match(/<QuickForgeBrandIcon/g)?.length).toBe(2)
    expect(headerNavSource).toContain('onClick={onToggleSidebar}')
    expect(headerNavSource).toContain('<PanelLeft className="size-4" />')
    expect(headerNavSource).not.toContain('PanelLeftOpen')
    expect(headerNavSource).not.toContain('setWorkbenchOpen')
  })

  it('Portal 只有一种工作台：旧看板 v8 没有被带回来', () => {
    expect(analogSource).not.toContain("from './Workbench'")
  })

  it('Esc 先清搜索、再关抽屉、最后关工作台；抽屉动作全部落真端点', () => {
    expect(analogSource).toContain("if (query) { setQuery(''); return }")
    expect(analogSource).toContain('if (drawer) setDrawer(null)')
    expect(analogSource).toContain('ensureBotSessionOpen(bot.id)')
    expect(analogSource).toContain('requestOpenSession(sessionId, { skipMetadataPrecheck: true })')
    expect(analogSource).toContain('patchBot(bot.id, { heartbeat })')
    expect(analogSource).toContain('wakeBot(botId)')
    expect(analogSource).toContain('feedBot(bot.id, text)')
    expect(analogSource).toContain('fetchBotMemory(target.id)')
  })

  it('诚实边界常量：到点未醒有宽限期，最近完成有上限，时间轴固定 6 小时', () => {
    expect(analogSource).toContain('const MISSED_GRACE_MS = 90_000')
    expect(analogSource).toContain('const ARRIVAL_CAP = 8')
    expect(analogSource).toContain('const TIMELINE_SPAN_MS = 6 * 3_600_000')
    expect(analogSource).toContain('if (!Number.isFinite(prev) || prev >= nextAt) return null')
  })

  it('没有材质：跟随全局主题，不读不写材质偏好，也没有切换按钮', () => {
    expect(analogSource).not.toContain('qf-workbench-analog-material')
    expect(analogSource).not.toContain('data-material')
    expect(analogCss).not.toContain('data-material')
    expect(i18nSource).not.toContain('wbaMaterialDay:')
    expect(i18nSource).not.toContain('wbaMaterialNight:')
  })

  it('文案不用港口/机场隐喻；工作台在用的键 en/zh 双份齐全', () => {
    for (const word of ['出港', '进港', '舰队', '塔台']) {
      expect(i18nSource).not.toContain(word)
    }
    expect(i18nSource).toContain("wbDepartures: '待运行'")
    expect(i18nSource).toContain("wbArrivals: '最近完成'")
    expect(i18nSource).toContain("wbFleet: '全部 bot'")
    for (const key of [
      'workbenchTitle', 'workbenchClose', 'workbenchNoBots', 'wbDepartures', 'wbDeparturesSub', 'wbArrivals', 'wbFleet', 'wbNow',
      'wbNotamMissed', 'wbAlwaysWake', 'wbToastFed', 'wbaRateAll', 'wbaRateAllHint', 'wbaArrivalsEmpty', 'wbSinceObserved',
      'wbKindHeartbeat', 'wbKindTask', 'wbKindSession', 'wbCountUnits', 'wbRunningCount', 'wbUntilWake', 'wbOverdueBy', 'wbNowAt',
      'wbNewChat', 'wbSelectProject', 'wbRecentWork', 'wbRecentWorkSub', 'wbViewSchedule', 'wbViewSessions',
      'wbResumeLast', 'wbInProgress', 'wbContinueChat', 'wbLastActive', 'wbReadyTitle', 'wbReadyDesc', 'wbReadyEyebrow',
      'wbTodayRhythm', 'wbTodayRhythmCount', 'wbFilterPinned', 'wbFilterToday', 'wbFilterRunning', 'wbSearchSessions',
      'wbColSession', 'wbColUsage', 'wbStatusDone', 'wbStatusInterrupted', 'wbPinnedTag', 'wbGlobalChat', 'wbMessagesCount',
      'wbSessionSummary', 'wbSessionSummaryEmpty', 'wbSessionProject', 'wbSessionThinking', 'wbSessionMessages',
      'wbSessionTokens', 'wbSessionTokenSplit', 'wbPinSession', 'wbUnpinSession', 'wbToastPinned', 'wbToastUnpinned',
      'wbActiveProjects', 'wbProjectsCount', 'wbProjectSessions', 'wbFilterProject', 'wbClearProjectFilter',
      'wbTodayActiveProjects', 'wbTodaySessionsHint', 'wbProjectNewChat', 'wbAutoNudgeTitle', 'wbAutoNudgeDesc',
      'wbAutoNudgeTasks', 'wbAutoNudgeBot', 'wbSessionErrorNotice',
    ]) {
      expect(i18nSource.match(new RegExp(`${key}:`, 'g'))?.length, key).toBe(2)
    }
  })

  it('样式只取主题 token：面板底是侧栏 / 卡片色，线条是同一根配方，没有写死的装饰色', () => {
    expect(analogCss).toContain('--panel:var(--sidebar);')
    expect(analogCss).toContain('--panel:var(--card);')
    expect(analogCss).toContain('--line:color-mix(in oklab,var(--border) 60%,transparent);')
    expect(analogCss).toContain('background:var(--background);color:var(--foreground);')
    expect(analogCss).toContain('linear-gradient(90deg,transparent,var(--success),transparent)')
    expect(analogCss).not.toContain('#ffb454')
    expect(analogCss).not.toContain('#ffc879')
  })

  it('待机样式：保留可见光标与完整操作区，内容漂移不占 transform、仅预览锁滚动、减弱动效下不漂移', () => {
    expect(analogCss).not.toContain('cursor:none')
    expect(analogCss).not.toContain('visibility:hidden')
    expect(analogCss).toContain(".qf-wb9[data-mode][data-drift='on'] .qf-wb9__body{")
    expect(analogCss).toContain('@keyframes qf-wb9-drift')
    expect(analogCss).toContain(".qf-wb9[data-mode='preview']{overflow:hidden}")
    expect(analogCss).not.toContain('.qf-wb9[data-mode]{overflow:hidden}')
    expect(analogCss).toContain('.qf-wb9[data-mode] .qf-wb9__body{animation:none;translate:none}')
    expect(analogCss).not.toMatch(/\.qf-wb9\[data-mode[^\]]*\]\{[^}]*background/)
    expect(analogCss).toContain('@keyframes qf-wb9-breathe')
  })
})
