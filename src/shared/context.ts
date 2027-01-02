import type { CodingAttachmentKind } from './workspace'

export interface AgentAttachmentContextInput {
  id: string
  name: string
  kind: CodingAttachmentKind
  pageCount: number | null
  totalCharacters: number
  includedCharacters: number
  truncated: boolean
}

export interface AgentContextSnapshot {
  generatedAt: number
  model: string
  steering: Array<{ id: string; reason: string }>
  skills: string[]
  semanticSources: Array<{
    path: string
    startLine: number
    endLine: number
    score: number
  }>
  attachments: AgentAttachmentContextInput[]
  hooks: {
    entries: number
    characters: number
  }
  budget: {
    estimatedCharacters: number
    estimatedTokens: number
  }
  truncation: {
    history: boolean
    activeFile: boolean
    semanticContext: boolean
    attachments: boolean
    any: boolean
  }
}
