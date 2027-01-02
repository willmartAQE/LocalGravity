import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { SkillManager } from '../src/main/agents/skills'
import { SubagentManager } from '../src/main/agents/subagents'
import { createAgentContextSnapshot } from '../src/main/agent/contextSnapshot'

const root = await fs.mkdtemp(join(tmpdir(), 'iuman-agents-'))
const userRoot = join(root, 'user')
const workspace = join(root, 'workspace')
await fs.mkdir(workspace, { recursive: true })
await fs.mkdir(userRoot, { recursive: true })

try {
  const skills = new SkillManager(userRoot)
  await skills.setWorkspace(workspace)
  await skills.saveWorkspaceConfig({
    skills: [
      {
        id: 'code-review',
        name: 'Code review',
        description: 'Review code with concrete findings.',
        activation: 'auto',
        triggers: ['review', 'audit'],
        fileMatch: ['src/**/*.ts'],
        instructions: 'Report correctness and security findings by severity.'
      },
      {
        id: 'release-safety',
        name: 'Release safety',
        description: 'Check releases before publication.',
        activation: 'manual',
        triggers: [],
        fileMatch: [],
        instructions: 'Verify versions, signatures, checksums, and artifacts.'
      }
    ]
  })
  let statuses = await skills.listStatuses()
  assert.equal(statuses.length, 2)
  assert(statuses.every(status => !status.trusted))
  assert.deepEqual(await skills.buildContext('review this code', ['src/main.ts']), { content: '', activated: [] })

  await skills.trust('code-review')
  let context = await skills.buildContext('Please review this change', [])
  assert.deepEqual(context.activated, ['code-review'])
  assert.match(context.content, /correctness and security/)
  context = await skills.buildContext('Implement this', ['src/main.ts'])
  assert.deepEqual(context.activated, ['code-review'])

  await skills.trust('release-safety')
  context = await skills.buildContext('Prepare only', [])
  assert(!context.activated.includes('release-safety'))
  context = await skills.buildContext('Prepare @skill:release-safety', [])
  assert(context.activated.includes('release-safety'))

  const skillFile = await fs.readFile(join(workspace, '.iuman', 'skills', 'code-review', 'SKILL.md'), 'utf8')
  assert.match(skillFile, /^---\nname:/)
  assert.match(skillFile, /activation: auto/)

  // Changing a Skill revokes its trust hash.
  const workspaceSkills = await skills.getWorkspaceConfig()
  workspaceSkills.skills[0].instructions += '\nAlso inspect tests.'
  await skills.saveWorkspaceConfig(workspaceSkills)
  statuses = await skills.listStatuses()
  assert.equal(statuses.find(status => status.id === 'code-review')?.trusted, false)

  const agents = new SubagentManager(userRoot)
  await agents.setWorkspace(workspace)
  await agents.saveWorkspaceConfig({
    agents: [{
      id: 'reviewer',
      name: 'Reviewer',
      description: 'Independent read-only reviewer.',
      systemPrompt: 'Find concrete defects and cite evidence.',
      modelProfile: 'quality',
      allowedTools: ['read_file', 'search_code', 'write_file' as never],
      maxIterations: 50,
      enabled: true
    }]
  })
  statuses = await agents.listStatuses()
  assert.equal(statuses[0].trusted, false)
  assert.equal(agents.getToolDefinitions().length, 0)
  await agents.trust('reviewer')
  statuses = await agents.listStatuses()
  assert.equal(statuses[0].trusted, true)
  const definitions = agents.getToolDefinitions()
  assert.equal(definitions[0].function.name, 'delegate__reviewer')
  assert.deepEqual(definitions[0].function.parameters.required, ['task'])
  const savedAgents = await agents.getWorkspaceConfig()
  assert.deepEqual(savedAgents.agents[0].allowedTools, ['read_file', 'search_code'])
  assert.equal(savedAgents.agents[0].maxIterations, 10)

  savedAgents.agents[0].description = 'Changed reviewer'
  await agents.saveWorkspaceConfig(savedAgents)
  assert.equal((await agents.listStatuses())[0].trusted, false)
  assert.equal(agents.getToolDefinitions().length, 0)

  const snapshot = createAgentContextSnapshot({
    model: 'qwen4-35b-a3b',
    steering: [{ id: 'product', reason: 'always' }],
    skills: ['code-review'],
    semanticSources: [{ path: 'src/main.ts', startLine: 10, endLine: 20, score: 4.2 }],
    attachments: [{ id: 'invoice-id', name: 'invoice.pdf', kind: 'document', pageCount: 2, totalCharacters: 20000, includedCharacters: 16000, truncated: true }],
    hookContext: ['first hook', 'second'],
    systemPromptCharacters: 6000,
    messageCharacters: 2000,
    historyTruncated: false,
    activeFileTruncated: true,
    semanticContextTruncated: false
  })
  assert.equal(snapshot.model, 'qwen4-35b-a3b')
  assert.equal(snapshot.budget.estimatedCharacters, 8000)
  assert.equal(snapshot.budget.estimatedTokens, 2000)
  assert.deepEqual(snapshot.semanticSources[0], { path: 'src/main.ts', startLine: 10, endLine: 20, score: 4.2 })
  assert.equal(snapshot.attachments[0].pageCount, 2)
  assert.deepEqual(snapshot.hooks, { entries: 2, characters: 16 })
  assert.equal(snapshot.truncation.attachments, true)
  assert.equal(snapshot.truncation.activeFile, true)
  assert.equal(snapshot.truncation.any, true)
  console.log('agents tests: PASS')
} finally {
  await fs.rm(root, { recursive: true, force: true })
}
