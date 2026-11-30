import { sendJson, readJsonBody } from '../utils/response.mjs'
import { getActiveProject, projectContextFromId, readProjectConfig } from '../project-config.mjs'
import { atomicProjectConfigUpdate } from '../storage.mjs'
import {
  filterKnownGlobalSkillNames,
  filterKnownProjectSkillNames,
  findGlobalSkill,
  findProjectSkill,
  loadSelectedGlobalSkills,
  loadSelectedProjectSkills,
  mergeSkills,
  projectSkillSearchPaths,
  listGlobalSkillSummaries,
  listProjectSkillSummaries,
  skillSearchPaths,
  summarizeSkills,
  withRequiredSkills,
  withoutRequiredSkills,
} from '../skills.mjs'

function getProject(config, projectId) {
  if (!projectId) return getActiveProject(config)
  return config.projects.find((project) => project.id === projectId)
}

function selectedSkillsForProject(project) {
  return Array.isArray(project?.skills) ? project.skills : []
}

function selectedGlobalSkills(config) {
  return Array.isArray(config.globalSkills) ? config.globalSkills : []
}

function filterSelectedSkills(selectedSkills, skills) {
  const known = new Set(skills.map((skill) => skill.name))
  return selectedSkills.filter((name) => known.has(name))
}

async function projectWorkspaceRoot(projectId) {
  if (!projectId) return null
  try {
    const context = await projectContextFromId(projectId)
    return context.workspaceRoot
  } catch {
    return null
  }
}

export async function handleSkillsApi(req, res, url) {
  const config = await readProjectConfig()
  const projectId = url.searchParams.get('projectId')
  const scope = url.searchParams.get('scope') === 'global' ? 'global' : 'project'

  if (req.method === 'GET' && url.pathname === '/api/skills') {
    if (url.searchParams.get('available') === 'true') {
      // Merged view of what the current session can activate: global enabled
      // skills always, plus project enabled skills (including plugin
      // contributions) when a valid project is in scope. Mirrors the merge in
      // loadSkillToolContext / activeSkillsForContext (project overrides global).
      // 强制启用的 skill 照常出现在这里：这是 AI 实际能用的清单（输入框「/」菜单同源），
      // 「不显示」只针对设置页的技能开关列表。
      const project = projectId ? getProject(config, projectId) : null
      const workspaceRoot = await projectWorkspaceRoot(project?.id)
      const globalSkills = await loadSelectedGlobalSkills(selectedGlobalSkills(config))
      const projectSkills = workspaceRoot
        ? await loadSelectedProjectSkills(selectedSkillsForProject(project), workspaceRoot)
        : []
      sendJson(res, 200, {
        available: true,
        skills: summarizeSkills(mergeSkills(globalSkills, projectSkills)),
      })
      return
    }

    if (scope === 'global') {
      sendJson(res, 200, {
        scope: 'global',
        skills: withoutRequiredSkills(await listGlobalSkillSummaries()),
        selectedSkills: selectedGlobalSkills(config),
        searchPaths: skillSearchPaths.global,
      })
      return
    }

    const project = getProject(config, projectId)
    const workspaceRoot = await projectWorkspaceRoot(project?.id)
    const skills = workspaceRoot ? await listProjectSkillSummaries(workspaceRoot) : []
    sendJson(res, 200, {
      scope: 'project',
      skills,
      projectId: project?.id ?? null,
      selectedSkills: filterSelectedSkills(selectedSkillsForProject(project), skills),
      searchPaths: workspaceRoot ? projectSkillSearchPaths(workspaceRoot) : skillSearchPaths.project,
    })
    return
  }

  if (req.method === 'GET' && url.pathname === '/api/skills/content') {
    const skillName = url.searchParams.get('name')
    if (!skillName) {
      const error = new Error('Missing skill name')
      error.statusCode = 400
      throw error
    }

    let skill
    if (scope === 'project') {
      const project = getProject(config, projectId)
      const workspaceRoot = await projectWorkspaceRoot(project?.id)
      skill = workspaceRoot ? await findProjectSkill(skillName, workspaceRoot) : null
      if (!skill) {
        skill = await findGlobalSkill(skillName)
      }
    } else {
      skill = await findGlobalSkill(skillName)
    }

    if (!skill) {
      const error = new Error(`Skill not found: ${skillName}`)
      error.statusCode = 404
      throw error
    }

    const lines = (skill.instructions || '').split(/\r?\n/)
    sendJson(res, 200, {
      name: skill.name,
      displayName: skill.displayName || null,
      description: skill.description || null,
      version: skill.version || null,
      tags: skill.tags || [],
      triggers: skill.triggers || [],
      compatibility: skill.compatibility || null,
      allowedTools: skill.allowedTools || null,
      license: skill.license || null,
      source: skill.source || null,
      instructions: skill.instructions || '',
      totalLines: lines.length,
    })
    return
  }

  if (req.method === 'GET' && url.pathname === '/api/skills/global') {
    sendJson(res, 200, {
      scope: 'global',
      selectedSkills: selectedGlobalSkills(config),
    })
    return
  }

  if (req.method === 'GET' && url.pathname === '/api/skills/project') {
    const project = getProject(config, projectId)
    sendJson(res, 200, {
      scope: 'project',
      projectId: project?.id ?? null,
      selectedSkills: selectedSkillsForProject(project),
    })
    return
  }

  if (req.method === 'PUT' && url.pathname === '/api/skills/global') {
    const body = await readJsonBody(req)
    // 传入当前已启用的名单：此刻加载不到的技能（写到一半、被占用、插件停用）要被保住，
    // 否则保存任何一个勾选都会把它从配置里永久抹掉。
    const selectedSkills = withRequiredSkills(
      await filterKnownGlobalSkillNames(body?.selectedSkills, selectedGlobalSkills(config)),
    )
    const updated = await atomicProjectConfigUpdate((cfg) => {
      cfg.globalSkills = selectedSkills
      return cfg
    })

    sendJson(res, 200, {
      scope: 'global',
      selectedSkills: selectedGlobalSkills(updated),
      projects: updated.projects,
    })
    return
  }

  if (req.method === 'PUT' && url.pathname === '/api/skills/project') {
    const body = await readJsonBody(req)
    const targetProjectId = body?.projectId || projectId
    if (!targetProjectId) {
      const error = new Error('Missing projectId')
      error.statusCode = 400
      throw error
    }

    const workspaceRoot = await projectWorkspaceRoot(targetProjectId)
    if (!workspaceRoot) {
      const error = new Error('Unknown project')
      error.statusCode = 404
      throw error
    }

    const selectedSkills = await filterKnownProjectSkillNames(
      body?.selectedSkills,
      workspaceRoot,
      selectedSkillsForProject(getProject(config, targetProjectId)),
    )
    const updated = await atomicProjectConfigUpdate((cfg) => {
      const project = cfg.projects.find((item) => item.id === targetProjectId)
      if (!project) {
        const error = new Error('Unknown project')
        error.statusCode = 404
        throw error
      }
      project.skills = selectedSkills
      return cfg
    })

    const project = updated.projects.find((item) => item.id === targetProjectId)
    sendJson(res, 200, {
      scope: 'project',
      projectId: targetProjectId,
      selectedSkills: selectedSkillsForProject(project),
      projects: updated.projects,
    })
    return
  }

  const error = new Error('Not found')
  error.statusCode = 404
  throw error
}
