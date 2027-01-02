import type { AgentAttachmentContextInput, AgentContextSnapshot } from '@shared/context'

interface ContextSnapshotInput {
  model: string
  steering: Array<{ id: string; reason: string }>
  skills: string[]
  semanticSources: AgentContextSnapshot['semanticSources']
  attachments: AgentAttachmentContextInput[]
  hookContext: string[]
  systemPromptCharacters: number
  messageCharacters: number
  historyTruncated: boolean
  activeFileTruncated: boolean
  semanticContextTruncated: boolean
}

export function createAgentContextSnapshot(input: ContextSnapshotInput): AgentContextSnapshot {
  const estimatedCharacters = input.systemPromptCharacters + input.messageCharacters
  const attachmentContextTruncated = input.attachments.some(attachment => attachment.truncated)
  const anyTruncation = input.historyTruncated
    || input.activeFileTruncated
    || input.semanticContextTruncated
    || attachmentContextTruncated
  return {
    generatedAt: Date.now(),
    model: input.model,
    steering: input.steering,
    skills: input.skills,
    semanticSources: input.semanticSources,
    attachments: input.attachments,
    hooks: {
      entries: input.hookContext.length,
      characters: input.hookContext.reduce((total, context) => total + context.length, 0)
    },
    budget: {
      estimatedCharacters,
      estimatedTokens: Math.ceil(estimatedCharacters / 4)
    },
    truncation: {
      history: input.historyTruncated,
      activeFile: input.activeFileTruncated,
      semanticContext: input.semanticContextTruncated,
      attachments: attachmentContextTruncated,
      any: anyTruncation
    }
  }
}
