// global mutual exclusion. JSON-mirror mode and auto-archive keep the global
const persistenceQueues = new Map()

export function withSessionPersistenceLock(operation, key = '') {
  const previous = persistenceQueues.get(key) ?? Promise.resolve()
  const result = previous.catch(() => undefined).then(operation)
  const tail = result.then(() => undefined, () => undefined)
  persistenceQueues.set(key, tail)
  tail.then(() => {
    if (persistenceQueues.get(key) === tail) persistenceQueues.delete(key)
  })
  return result
}
