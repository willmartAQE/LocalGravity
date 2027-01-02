import { promises as fs } from 'fs'
import { join } from 'path'
import type { CodingAttachment } from '@shared/workspace'

const CONVERSATION_ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/
const MAX_SAVED_ATTACHMENTS = 20

function isCodingAttachment(value: unknown): value is CodingAttachment {
  if (!value || typeof value !== 'object') return false
  const item = value as Partial<CodingAttachment>
  return typeof item.id === 'string'
    && item.id.length > 0
    && typeof item.name === 'string'
    && typeof item.mimeType === 'string'
    && typeof item.size === 'number'
    && Number.isFinite(item.size)
    && ['image', 'text', 'document', 'data', 'binary'].includes(String(item.kind))
    && typeof item.context === 'string'
    && (item.imageBase64 === undefined || typeof item.imageBase64 === 'string')
    && (item.previewDataUrl === undefined || typeof item.previewDataUrl === 'string')
}

export class ConversationAttachmentStore {
  constructor(private readonly root: string) {}

  async list(conversationId: string): Promise<CodingAttachment[]> {
    const path = this.pathFor(conversationId)
    try {
      const parsed = JSON.parse(await fs.readFile(path, 'utf-8')) as unknown
      if (!Array.isArray(parsed)) return []
      return parsed.filter(isCodingAttachment).slice(-MAX_SAVED_ATTACHMENTS)
    } catch {
      return []
    }
  }

  async write(conversationId: string, attachments: CodingAttachment[]): Promise<CodingAttachment[]> {
    const id = this.validateConversationId(conversationId)
    const retained = attachments.filter(isCodingAttachment).slice(-MAX_SAVED_ATTACHMENTS)
    await fs.mkdir(this.root, { recursive: true, mode: 0o700 })
    const path = join(this.root, `${id}.json`)
    const temporary = `${path}.tmp`
    await fs.writeFile(temporary, JSON.stringify(retained), { encoding: 'utf-8', mode: 0o600 })
    await fs.rename(temporary, path)
    return retained
  }

  async remove(conversationId: string, attachmentId: string): Promise<CodingAttachment[]> {
    const retained = (await this.list(conversationId)).filter(item => item.id !== attachmentId)
    return this.write(conversationId, retained)
  }

  async deleteConversation(conversationId: string): Promise<void> {
    await fs.rm(this.pathFor(conversationId), { force: true })
  }

  private pathFor(conversationId: string): string {
    return join(this.root, `${this.validateConversationId(conversationId)}.json`)
  }

  private validateConversationId(value: string): string {
    if (!CONVERSATION_ID_PATTERN.test(value)) throw new Error('Invalid conversation identifier')
    return value
  }
}
