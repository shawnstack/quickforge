import { isBotProject } from '@/lib/bot-project'
import type { ProjectInfo } from '@/lib/types'

type DeletedProjectRecoveryDecision =
  | { type: 'none' }
  | { type: 'project'; deletedProjectId: string; project: ProjectInfo }
  | { type: 'global'; deletedProjectId: string }

type DeletedProjectRecoveryInput = {
  ready: boolean
  currentToolProject?: ProjectInfo
  projects: readonly ProjectInfo[]
  activeProject?: ProjectInfo
  recoveringProjectId?: string
}

export function getDeletedProjectRecoveryDecision({
  ready,
  currentToolProject,
  projects,
  activeProject,
  recoveringProjectId,
}: DeletedProjectRecoveryInput): DeletedProjectRecoveryDecision {
  if (isBotProject(currentToolProject)) return { type: 'none' }

  if (!ready || !currentToolProject?.id || currentToolProject.id === 'default') {
    return { type: 'none' }
  }
  if (projects.some((project) => project.id === currentToolProject.id)) {
    return { type: 'none' }
  }
  if (recoveringProjectId === currentToolProject.id) {
    return { type: 'none' }
  }
  if (activeProject) {
    return { type: 'project', deletedProjectId: currentToolProject.id, project: activeProject }
  }
  return { type: 'global', deletedProjectId: currentToolProject.id }
}
