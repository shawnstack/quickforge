import { readStore, atomicUpdate } from '../storage.mjs'
import { UI_LIMITS, pluginUiError } from './ui-schema.mjs'

const PLUGIN_STORE_SCHEMA_VERSION = 2
const LEGACY_BUNDLED_PLUGIN_NAMES = {
  'openai-documents': 'documents',
  'openai-presentations': 'presentations',
  'openai-spreadsheets': 'spreadsheets',
}

export function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function normalizePluginStore(store) {
  const source = isPlainObject(store) ? store : {}
  const next = {
    schemaVersion: Number.isInteger(source.schemaVersion) ? source.schemaVersion : 1,
    enabled: isPlainObject(source.enabled) ? { ...source.enabled } : {},
    config: isPlainObject(source.config) ? { ...source.config } : {},
  }
  if (isPlainObject(source.kv) && Object.keys(source.kv).length > 0) {
    next.kv = { ...source.kv }
  }
  return next
}

export function migratePluginStore(store) {
  const next = normalizePluginStore(store)
  if (next.schemaVersion >= PLUGIN_STORE_SCHEMA_VERSION) return { store: next, changed: false }

  for (const [legacyName, name] of Object.entries(LEGACY_BUNDLED_PLUGIN_NAMES)) {
    if (!(name in next.enabled) && legacyName in next.enabled) next.enabled[name] = next.enabled[legacyName]
    if (!(name in next.config) && legacyName in next.config) next.config[name] = next.config[legacyName]
    delete next.enabled[legacyName]
    delete next.config[legacyName]
  }
  next.schemaVersion = PLUGIN_STORE_SCHEMA_VERSION
  return { store: next, changed: true }
}

export async function readPluginStore() {
  const current = await readStore('plugins')
  const migration = migratePluginStore(current)
  if (!migration.changed) return migration.store
  return atomicUpdate('plugins', (store) => migratePluginStore(store).store)
}

export async function writePluginEnabled(name, enabled) {
  await atomicUpdate('plugins', (store) => {
    const next = migratePluginStore(store).store
    next.enabled[name] = enabled === true
    return next
  })
}

export async function writePluginConfig(name, config) {
  await atomicUpdate('plugins', (store) => {
    const next = migratePluginStore(store).store
    next.config[name] = isPlainObject(config) ? config : {}
    return next
  })
}

export async function removePluginStoreEntries(name) {
  await atomicUpdate('plugins', (store) => {
    const next = migratePluginStore(store).store
    delete next.enabled[name]
    delete next.config[name]
    if (isPlainObject(next.kv)) {
      delete next.kv[name]
      if (Object.keys(next.kv).length === 0) delete next.kv
    }
    return next
  })
}

export async function readPluginKvMap() {
  const store = await readPluginStore()
  return isPlainObject(store.kv) ? store.kv : {}
}

export async function getPluginKv(name) {
  const kv = await readPluginKvMap()
  return isPlainObject(kv[name]) ? { ...kv[name] } : {}
}

export async function setPluginKv(name, patch) {
  if (!isPlainObject(patch)) throw pluginUiError(`Plugin ${name} UI state must be an object.`)
  for (const [key, value] of Object.entries(patch)) {
    if (!/^[A-Za-z0-9_.-]{1,64}$/.test(key)) {
      throw pluginUiError(`Plugin ${name} UI state key is invalid: ${key || '(empty)'}.`)
    }
    const bytes = Buffer.byteLength(JSON.stringify(value ?? null), 'utf8')
    if (bytes > UI_LIMITS.maxKvValueBytes) {
      throw pluginUiError(`Plugin ${name} UI state value "${key}" exceeds ${UI_LIMITS.maxKvValueBytes} bytes.`)
    }
  }

  const updated = await atomicUpdate('plugins', (store) => {
    const next = migratePluginStore(store).store
    const kvMap = isPlainObject(next.kv) ? next.kv : {}
    const current = isPlainObject(kvMap[name]) ? kvMap[name] : {}
    const merged = { ...current, ...patch }
    const total = Buffer.byteLength(JSON.stringify(merged), 'utf8')
    if (total > UI_LIMITS.maxKvBytes) {
      throw pluginUiError(`Plugin ${name} UI state exceeds ${UI_LIMITS.maxKvBytes} bytes.`)
    }
    next.kv = { ...kvMap, [name]: merged }
    return next
  })

  return isPlainObject(updated?.kv?.[name]) ? { ...updated.kv[name] } : {}
}
