import { ArrowRight, Bot, Database, Plus, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { PROVIDER_PRESETS, type PresetKey } from '@/components/settings/custom-providers/shared'
import { t, type AppTextKey } from '@/lib/i18n'

type ModelSetupEmptyStateProps = {
  onAddModel: () => void
  onSelectPreset: (preset: PresetKey) => void
}

type SetupPresetItem = {
  key: PresetKey
  labelKey: AppTextKey
  subText: string
}

const SETUP_PRESETS: readonly SetupPresetItem[] = [
  { key: 'deepseek', labelKey: 'presetDeepseek', subText: PROVIDER_PRESETS.deepseek.baseUrl },
  { key: 'openai', labelKey: 'presetOpenai', subText: PROVIDER_PRESETS.openai.baseUrl },
  { key: 'glm', labelKey: 'presetGlm', subText: PROVIDER_PRESETS.glm.baseUrl },
  { key: 'ollama', labelKey: 'presetOllama', subText: PROVIDER_PRESETS.ollama.baseUrl },
  { key: 'litellm', labelKey: 'presetLitellm', subText: PROVIDER_PRESETS.litellm.baseUrl },
  { key: 'custom', labelKey: 'presetManual', subText: '' },
]

/** 首次无可用模型时的引导空态：提供高频服务商预设直达草稿，替代盲目写入示例连接。 */
export function ModelSetupEmptyState({ onAddModel, onSelectPreset }: ModelSetupEmptyStateProps) {
  return (
    <div className="quickforge-model-setup">
      <div className="quickforge-model-setup-card">
        <div className="quickforge-model-setup-head">
          <div className="quickforge-model-setup-icon" aria-hidden="true">
            <Bot className="size-5" />
          </div>
          <h2 className="quickforge-model-setup-title">{t('modelSetupTitle')}</h2>
          <p className="quickforge-model-setup-desc">{t('modelSetupDescription')}</p>
        </div>

        <div className="quickforge-model-setup-section">
          <div className="quickforge-model-setup-section-label">{t('modelSetupQuickPick')}</div>
          <div className="quickforge-model-setup-presets">
            {SETUP_PRESETS.map((item) => (
              <button
                key={item.key}
                type="button"
                className="quickforge-model-setup-preset"
                data-preset={item.key}
                onClick={() => onSelectPreset(item.key)}
              >
                <span className="quickforge-model-setup-preset-copy">
                  <span className="quickforge-model-setup-preset-name">{t(item.labelKey)}</span>
                  <span className="quickforge-model-setup-preset-sub">
                    {item.subText || t('presetManualSub')}
                  </span>
                </span>
                <ArrowRight className="quickforge-model-setup-preset-arrow size-3.5" aria-hidden="true" />
              </button>
            ))}
          </div>
        </div>

        <div className="quickforge-model-setup-meta">
          <div className="quickforge-model-setup-meta-row">
            <Sparkles className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
            <span>{t('modelSetupSupports')}</span>
          </div>
          <div className="quickforge-model-setup-meta-row">
            <Database className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
            <span>{t('modelSetupLocalStorage')}</span>
          </div>
        </div>

        <div className="quickforge-model-setup-actions">
          <Button onClick={onAddModel} className="gap-2">
            <Plus className="size-4" />
            {t('modelSetupAddModel')}
          </Button>
        </div>
      </div>
    </div>
  )
}
