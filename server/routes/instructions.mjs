import { sendJson } from '../utils/response.mjs'
import { buildInstructionsPayload } from '../project-config.mjs'
import { listSubagentProfiles } from '../agent-profiles.mjs'
import { BASE_SYSTEM_PROMPT, composeSystemPrompt } from '../system-prompt.mjs'

export async function handleInstructionsApi(req, res, url) {
  if (req.method !== 'GET') {
    const error = new Error('Method not allowed')
    error.statusCode = 405
    throw error
  }

  const projectId = url.searchParams.get('projectId')
  const instructions = await buildInstructionsPayload(projectId)
  const subagents = Array.isArray(instructions.subagents)
    ? instructions.subagents
    : await listSubagentProfiles({
        projectId,
        workspaceRoot: instructions.workspace?.root || null,
      }).catch(() => [])
  const fullInstructions = { ...instructions, subagents }

  sendJson(res, 200, {
    base: BASE_SYSTEM_PROMPT,
    systemPrompt: composeSystemPrompt(fullInstructions),
    ...fullInstructions,
  })
}
