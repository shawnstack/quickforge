import type { AgentMessage, ThinkingLevel } from '@earendil-works/pi-agent-core'
import type { Api, Model } from '@earendil-works/pi-ai'

export interface StorageTransaction {
  /** Get a value by key from a specific store. */
  get<T = unknown>(storeName: string, key: string): Promise<T | null>

  /** Set a value for a key in a specific store. */
  set<T = unknown>(storeName: string, key: string, value: T): Promise<void>

  /** Delete a key from a specific store. */
  delete(storeName: string, key: string): Promise<void>
}

export interface StorageBackend {
  /** Get a value by key from a specific store. Returns null if key doesn't exist. */
  get<T = unknown>(storeName: string, key: string): Promise<T | null>

  /** Set a value for a key in a specific store. */
  set<T = unknown>(storeName: string, key: string, value: T): Promise<void>

  /** Delete a key from a specific store. */
  delete(storeName: string, key: string): Promise<void>

  /** Get all keys from a specific store, optionally filtered by prefix. */
  keys(storeName: string, prefix?: string): Promise<string[]>

  /**
   * Get all values from a specific store, ordered by an index.
   * @param storeName - The store to query
   * @param indexName - The index to use for ordering
   * @param direction - Sort direction ('asc' or 'desc')
   */
  getAllFromIndex<T = unknown>(storeName: string, indexName: string, direction?: 'asc' | 'desc'): Promise<T[]>

  /** Clear all data from a specific store. */
  clear(storeName: string): Promise<void>

  /** Check if a key exists in a specific store. */
  has(storeName: string, key: string): Promise<boolean>

  /** Execute atomic operations across multiple stores. */
  transaction<T>(
    storeNames: string[],
    mode: 'readonly' | 'readwrite',
    operation: (tx: StorageTransaction) => Promise<T>,
  ): Promise<T>

  /** Get storage quota information. Used for warning users when approaching limits. */
  getQuotaInfo(): Promise<{ usage: number; quota: number; percent: number }>

  /** Request persistent storage (prevents eviction). Returns true if granted. */
  requestPersistence(): Promise<boolean>
}

export interface SessionMetadata {
  id: string

  title: string

  createdAt: string

  lastModified: string

  messageCount: number

  usage: {
    input: number
    output: number
    cacheRead: number
    cacheWrite: number
    totalTokens: number
    cost: {
      input: number
      output: number
      cacheRead: number
      cacheWrite: number
      total: number
    }
  }

  thinkingLevel: ThinkingLevel

  preview: string
}

export interface SessionData {
  id: string

  title: string

  model: Model<Api>

  thinkingLevel: ThinkingLevel

  messages: AgentMessage[]

  createdAt: string

  lastModified: string
}

export interface StoreConfig {
  name: string
  keyPath?: string
  autoIncrement?: boolean
  indices?: IndexConfig[]
}

export interface IndexConfig {
  name: string
  keyPath: string
  unique?: boolean
}

export interface IndexedDBConfig {
  dbName: string
  version: number
  stores: StoreConfig[]
}
