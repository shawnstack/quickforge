import { randomId } from '@/lib/random-id'

const syncSourceId = randomId()

export function getCrossTabSyncSourceId() {
  return syncSourceId
}
