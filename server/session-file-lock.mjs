let tail = Promise.resolve()

export function withSessionFileLock(operation) {
  const result = tail.then(operation)
  tail = result.catch(() => {})
  return result
}
