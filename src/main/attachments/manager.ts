import { randomUUID } from 'crypto'
import { promises as fs } from 'fs'
import { homedir } from 'os'
import { extname, basename, join } from 'path'
import { BrowserWindow, dialog } from 'electron'
import { modelRouter } from '../routing/modelRouter'
import { mimeForExtension, processAttachmentBuffer, safeText } from './extract'
import { ConversationAttachmentStore } from './storage'
import type { CodingAttachment, AttachmentAnalysisResult } from '@shared/workspace'

export class AttachmentManager {
  private cache = new Map<string, { attachment: CodingAttachment; createdAt: number }>()
  private exports = new Map<string, { attachmentId: string; path: string; format: 'csv' | 'json' | 'text'; chunks: string[]; createdAt: number }>()
  private readonly storage: ConversationAttachmentStore

  constructor(storageRoot = join(homedir(), '.iuman', 'attachments')) {
    this.storage = new ConversationAttachmentStore(storageRoot)
  }

  private remember(attachment: CodingAttachment): CodingAttachment {
    this.cache.set(attachment.id, { attachment, createdAt: Date.now() })
    for (const [id, entry] of this.cache) {
      if (Date.now() - entry.createdAt > 60 * 60 * 1000 || this.cache.size > 50) this.cache.delete(id)
    }
    for (const [id, session] of this.exports) {
      if (Date.now() - session.createdAt > 60 * 60 * 1000 || this.exports.size > 50) this.exports.delete(id)
    }
    return attachment
  }

  async persistConversationAttachments(conversationId: string, attachments: CodingAttachment[]): Promise<CodingAttachment[]> {
    const existing = await this.listConversationAttachments(conversationId)
    const merged = [...existing]
    for (const attachment of attachments) {
      if (!merged.some(item => item.id === attachment.id)) merged.push(attachment)
      this.remember(attachment)
    }
    return this.storage.write(conversationId, merged)
  }

  async listConversationAttachments(conversationId: string): Promise<CodingAttachment[]> {
    const attachments = await this.storage.list(conversationId)
    attachments.forEach(attachment => this.remember(attachment))
    return attachments
  }

  async deleteConversationAttachment(conversationId: string, attachmentId: string): Promise<CodingAttachment[]> {
    this.cache.delete(attachmentId)
    return this.storage.remove(conversationId, attachmentId)
  }

  async deleteConversationAttachments(conversationId: string): Promise<void> {
    const attachments = await this.storage.list(conversationId)
    attachments.forEach(attachment => this.cache.delete(attachment.id))
    await this.storage.deleteConversation(conversationId)
  }

  getAttachmentInfo(id: string): { success: boolean; data?: unknown; error?: string } {
    const entry = this.cache.get(id)
    if (!entry) return { success: false, error: 'Attachment is no longer available. Attach it again.' }
    const pageMatches = [...entry.attachment.context.matchAll(/--- PDF PAGE (\d+) OF (\d+) ---/g)]
    return {
      success: true,
      data: {
        id,
        name: entry.attachment.name,
        kind: entry.attachment.kind,
        mimeType: entry.attachment.mimeType,
        totalCharacters: entry.attachment.context.length,
        pageCount: pageMatches.length > 0 ? Number(pageMatches[0][2]) : null,
        renderedPages: pageMatches.length
      }
    }
  }

  readAttachmentPage(id: string, page: number): { success: boolean; data?: unknown; error?: string } {
    const entry = this.cache.get(id)
    if (!entry) return { success: false, error: 'Attachment is no longer available. Attach it again.' }
    const requested = Math.max(1, Math.floor(page))
    const marker = new RegExp(`--- PDF PAGE ${requested} OF (\\d+) ---\\n([\\s\\S]*?)(?=\\n\\n--- PDF PAGE \\d+ OF \\d+ ---|$)`)
    const match = entry.attachment.context.match(marker)
    if (!match) return { success: false, error: `Page ${requested} is unavailable for ${entry.attachment.name}` }
    return { success: true, data: { id, name: entry.attachment.name, page: requested, pageCount: Number(match[1]), content: match[2].trim() } }
  }

  beginExport(attachmentId: string, path: string, format: 'csv' | 'json' | 'text', header?: string): { success: boolean; data?: unknown; error?: string } {
    if (!this.cache.has(attachmentId)) return { success: false, error: 'Attachment is no longer available. Attach it again.' }
    const target = path.trim()
    if (!target) return { success: false, error: 'Export path is required' }
    const exportId = randomUUID()
    this.exports.set(exportId, { attachmentId, path: target, format, chunks: header?.trim() ? [header.trimEnd() + '\n'] : [], createdAt: Date.now() })
    return { success: true, data: { exportId, attachmentId, path: target, format } }
  }

  appendExport(exportId: string, content: string): { success: boolean; data?: unknown; error?: string } {
    const session = this.exports.get(exportId)
    if (!session) return { success: false, error: 'Export session is unavailable or expired' }
    const chunk = content.trimEnd()
    if (!chunk) return { success: false, error: 'Export chunk is empty' }
    const currentSize = session.chunks.reduce((total, value) => total + value.length, 0)
    if (currentSize + chunk.length > 2 * 1024 * 1024) return { success: false, error: 'Export exceeds the 2 MB safety limit' }
    session.chunks.push(chunk + '\n')
    return { success: true, data: { exportId, chunks: session.chunks.length, characters: currentSize + chunk.length + 1 } }
  }

  previewExport(exportId: string): { success: boolean; data?: { content: string; path: string; format: string; chunks: number }; error?: string } {
    const session = this.exports.get(exportId)
    if (!session) return { success: false, error: 'Export session is unavailable or expired' }
    const content = session.chunks.join('')
    if (!content.trim()) return { success: false, error: 'Export contains no data' }
    return { success: true, data: { content, path: session.path, format: session.format, chunks: session.chunks.length } }
  }

  completeExport(exportId: string): void {
    this.exports.delete(exportId)
  }

  readAttachment(id: string, offset = 0, limit = 12000): { success: boolean; data?: unknown; error?: string } {
    const entry = this.cache.get(id)
    if (!entry) return { success: false, error: 'Attachment is no longer available. Attach it again.' }
    const safeOffset = Math.max(0, Math.floor(offset))
    const safeLimit = Math.min(20000, Math.max(1000, Math.floor(limit)))
    const content = entry.attachment.context
    return {
      success: true,
      data: {
        id,
        name: entry.attachment.name,
        offset: safeOffset,
        nextOffset: safeOffset + safeLimit < content.length ? safeOffset + safeLimit : null,
        totalCharacters: content.length,
        content: content.slice(safeOffset, safeOffset + safeLimit)
      }
    }
  }

  searchAttachment(id: string, query: string): { success: boolean; data?: unknown; error?: string } {
    const entry = this.cache.get(id)
    if (!entry) return { success: false, error: 'Attachment is no longer available. Attach it again.' }
    const needle = query.trim().toLowerCase()
    if (!needle) return { success: false, error: 'Search query is required' }
    const content = entry.attachment.context
    const matches: Array<{ offset: number; excerpt: string }> = []
    let position = 0
    while (matches.length < 20) {
      const index = content.toLowerCase().indexOf(needle, position)
      if (index < 0) break
      matches.push({ offset: index, excerpt: content.slice(Math.max(0, index - 250), Math.min(content.length, index + needle.length + 500)) })
      position = index + needle.length
    }
    return { success: true, data: { id, name: entry.attachment.name, query, matches } }
  }

  async selectFiles(): Promise<CodingAttachment[]> {
    const result = await dialog.showOpenDialog(BrowserWindow.getAllWindows()[0], {
      title: 'Attach files to Coding chat',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Supported files', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'heic', 'pdf', 'docx', 'xlsx', 'xls', 'csv', 'txt', 'md', 'json', 'yaml', 'yml', 'ts', 'tsx', 'js', 'jsx', 'py', 'html', 'css', 'xml', 'log'] },
        { name: 'All files', extensions: ['*'] }
      ]
    })
    if (result.canceled) return []
    if (result.filePaths.length > 10) throw new Error('Attach at most 10 files at a time')
    const attachments: CodingAttachment[] = []
    let total = 0
    for (const path of result.filePaths) {
      const stats = await fs.stat(path)
      total += stats.size
      if (total > 50 * 1024 * 1024) throw new Error('Total attachment size exceeds 50 MB')
      attachments.push(this.remember(await processAttachmentBuffer(basename(path), await fs.readFile(path), mimeForExtension(extname(path).toLowerCase()))))
    }
    return attachments
  }

  async processClipboardImage(request: { name?: string; mimeType: string; dataBase64: string }): Promise<CodingAttachment> {
    const buffer = Buffer.from(request.dataBase64, 'base64')
    if (!request.mimeType.startsWith('image/')) throw new Error('Clipboard attachment is not an image')
    return this.remember(await processAttachmentBuffer(request.name || `screenshot-${Date.now()}.png`, buffer, request.mimeType))
  }

  async analyzeImages(prompt: string, attachments: CodingAttachment[]): Promise<AttachmentAnalysisResult> {
    const images = attachments.filter(attachment => attachment.kind === 'image' && attachment.imageBase64)
    if (images.length === 0) return { success: true, context: '' }
    if (images.length > 4) return { success: false, context: '', error: 'Analyze at most 4 images per message' }
    try {
      const decision = await modelRouter.route(`Analyze attached screenshots and images for a coding task: ${prompt}`, 'vision')
      if (decision.backend !== 'ollama') throw new Error('The selected local backend does not support image input')
      const response = await fetch('http://127.0.0.1:11434/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: decision.model,
          stream: false,
          keep_alive: '5m',
          messages: [{
            role: 'user',
            content: [
              'Analyze the attached image(s) for a software-engineering task.',
              'Transcribe all visible text exactly, including error messages, labels, file names, and code.',
              'Then describe layout, UI state, diagrams, visual defects, and any details relevant to the user request.',
              `User request: ${prompt || 'Read and explain the attachment.'}`
            ].join('\n'),
            images: images.map(image => image.imageBase64)
          }],
          options: { temperature: 0.1, num_ctx: 8192, num_predict: 2048 }
        }),
        signal: AbortSignal.timeout(180000)
      })
      if (!response.ok) throw new Error(`Vision model returned HTTP ${response.status}`)
      const data = await response.json() as { message?: { content?: string }; error?: string }
      const content = data.message?.content?.trim()
      if (!content) throw new Error(data.error || 'Vision model returned no image analysis')
      return { success: true, model: decision.model, context: `IMAGE ANALYSIS (${decision.model}):\n${safeText(content)}` }
    } catch (error) {
      return { success: false, context: '', error: `${(error as Error).message}. Install a vision-capable Ollama model such as gemma3:4b to read screenshots.` }
    }
  }
}

export const attachmentManager = new AttachmentManager()
