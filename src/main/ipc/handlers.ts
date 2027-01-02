import { ipcMain, dialog, BrowserWindow, app } from 'electron'
import type { WebContents } from 'electron'
import { promises as fs, existsSync, statSync, createReadStream, writeFileSync } from 'fs'
import { createHash, randomUUID } from 'crypto'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { join, extname } from 'path'
import { homedir } from 'os'
import { z } from 'zod'
import { engineManager } from '../engine'
import {
  getSettings,
  saveSettings,
  getConversations,
  createConversation,
  updateConversationTitle,
  deleteConversation,
  getMessages,
  addMessage,
  clearConversationMessages
} from '../database'
import { toolsManager } from '../tools'
import { backendManager } from '../backends'
import { llamaCppBackend } from '../backends/llamacpp'
import { terminalManager } from '../terminal'
import { agentOrchestrator } from '../agent/orchestrator'
import { modelRouter } from '../routing/modelRouter'
import { modelPerformance } from '../routing/modelPerformance'
import { checkpointManager } from '../checkpoints/manager'
import { applyFileChanges } from '../checkpoints/applyChanges'
import { steeringManager } from '../steering/manager'
import { mcpManager } from '../mcp/manager'
import { hookManager } from '../hooks/manager'
import { skillManager } from '../agents/skills'
import { subagentManager } from '../agents/subagents'
import { validationManager } from '../validation/manager'
import { gitWorkspaceManager } from '../git/manager'
import { diagnosticsManager } from '../diagnostics/manager'
import { semanticIndexManager } from '../indexing/manager'
import { attachmentManager } from '../attachments/manager'
import type { EngineConfig, EngineStatus, ChatMessage, ChatRequestOptions } from '../engine/types'
import type { AgentAttachmentContextInput } from '@shared/context'
import type { BackendConfig, DownloadProgress, ModelSource } from '../backends/types'

const execFileAsync = promisify(execFile)

const SettingsSchema = z.object({
  baseUrl: z.string(),
  port: z.number().int().min(1).max(65535),
  modelName: z.string(),
  contextLength: z.number().int().min(2048).max(128000),
  maxTokens: z.number().int().min(256).max(32768),
  temperature: z.number().min(0).max(2).optional(),
  topP: z.number().min(0).max(1).optional(),
  systemPrompt: z.string().optional(),
  routingMode: z.enum(['auto', 'speed', 'quality', 'fixed']).optional()
})

const BackendConfigSchema = z.object({
  type: z.enum(['ollama', 'vllm', 'llamacpp']),
  endpoint: z.string(),
  port: z.number(),
  modelName: z.string(),
  modelPath: z.string().optional(),
  contextLength: z.number().int().min(2048).max(128000),
  maxTokens: z.number().int().min(256).max(32768),
  gpuLayers: z.number().optional(),
  threads: z.number().optional()
})

const QWEN4_MODEL_DIR = join(homedir(), '.iuman', 'models', 'Qwen4-35B-A3B-UD-IQ2_XXS')
const QWEN4_SHARD1 = join(QWEN4_MODEL_DIR, 'Qwen4-35B-A3B-UD-IQ2_XXS-00001-of-00002.gguf')
const QWEN4_SHARD2 = join(QWEN4_MODEL_DIR, 'Qwen4-35B-A3B-UD-IQ2_XXS-00002-of-00002.gguf')
const QWEN4_EXPECTED_SIZE = 12396617824 + 11520258240
const QWEN4_VERIFIED_MARKER = join(QWEN4_MODEL_DIR, '.sha256-verified')
const QWEN4_SHARD1_HASH = 'ec9685f94d5e0340e5a13c1064d6aaaf0b595fc7720ac4c2bc808fc5a5d5fa80'
const QWEN4_SHARD2_HASH = '419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4'
let qwen4Verification: Promise<boolean> | null = null

function sha256File(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(path)
    stream.on('data', chunk => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}

async function ensureQwen4Verified(): Promise<boolean> {
  const sizesValid = existsSync(QWEN4_SHARD1) && existsSync(QWEN4_SHARD2)
    && statSync(QWEN4_SHARD1).size === 12396617824
    && statSync(QWEN4_SHARD2).size === 11520258240
  if (!sizesValid) return false
  if (existsSync(QWEN4_VERIFIED_MARKER)) return true

  if (!qwen4Verification) {
    qwen4Verification = Promise.all([sha256File(QWEN4_SHARD1), sha256File(QWEN4_SHARD2)])
      .then(([hash1, hash2]) => {
        const verified = hash1 === QWEN4_SHARD1_HASH && hash2 === QWEN4_SHARD2_HASH
        if (verified) {
          writeFileSync(QWEN4_VERIFIED_MARKER, `${hash1}\n${hash2}\n`, 'utf-8')
        }
        return verified
      })
      .finally(() => { qwen4Verification = null })
  }
  return qwen4Verification
}

async function isExpectedQwen4Server(): Promise<boolean> {
  try {
    const response = await fetch('http://127.0.0.1:8080/v1/models', {
      headers: { 'Authorization': 'Bearer local' }
    })
    if (!response.ok) return false
    const data = await response.json() as { data?: Array<{ id: string }> }
    return (data.data || []).some(model => model.id === 'qwen4-35b-a3b')
  } catch {
    return false
  }
}

// Risolutori in attesa di risposta dall'utente per le conferme dell'agente
// (es. "vuoi davvero scrivere questo file?"). Collegano una richiesta
// mandata al renderer con la risposta che torna in modo asincrono.
const pendingConfirmations = new Map<string, (approved: boolean) => void>()

interface GenerationStatusPayload {
  phase: 'preparing' | 'prompt' | 'generating' | 'tool' | 'continuing' | 'completed' | 'error' | 'idle'
  message: string
  elapsedSeconds: number
  progress?: number
  generatedTokens?: number
}

function createGenerationHeartbeat(sender: WebContents, initialMessage: string): {
  update: (phase: GenerationStatusPayload['phase'], message: string) => void
  stop: (phase?: 'completed' | 'error') => void
} {
  const startedAt = Date.now()
  let phase: GenerationStatusPayload['phase'] = 'preparing'
  let message = initialMessage
  let polling = false
  let lastDecoded = 0
  let lastMetricAt = Date.now()
  let smoothedTokensPerSecond: number | null = null

  const send = (extra: Partial<GenerationStatusPayload> = {}): void => {
    if (sender.isDestroyed()) return
    sender.send('generation:status', {
      phase,
      message,
      elapsedSeconds: Math.floor((Date.now() - startedAt) / 1000),
      ...extra
    } satisfies GenerationStatusPayload)
  }

  const poll = async (): Promise<void> => {
    if (polling) return
    polling = true
    try {
      const config = engineManager.getConfig()
      if (config && config.port !== 11434) {
        const response = await fetch(`${config.baseUrl}:${config.port}/slots`, {
          signal: AbortSignal.timeout(1200)
        })
        if (response.ok) {
          const slots = await response.json() as Array<{
            is_processing?: boolean
            n_prompt_tokens?: number
            n_prompt_tokens_processed?: number
            n_decoded?: number
            next_token?: Array<{ n_remain?: number }>
          }>
          const slot = slots.find(item => item.is_processing)
          if (slot) {
            const total = slot.n_prompt_tokens || 0
            const processed = slot.n_prompt_tokens_processed || 0
            const decoded = slot.n_decoded || 0
            if (decoded > 0) {
              const now = Date.now()
              if (decoded < lastDecoded) {
                lastDecoded = 0
                lastMetricAt = now
              }
              const deltaTokens = decoded - lastDecoded
              const deltaSeconds = Math.max((now - lastMetricAt) / 1000, 0.001)
              if (deltaTokens > 0) {
                const instant = deltaTokens / deltaSeconds
                smoothedTokensPerSecond = smoothedTokensPerSecond === null
                  ? instant
                  : (smoothedTokensPerSecond * 0.65) + (instant * 0.35)
                sender.send('engine:metrics', { tokensPerSecond: smoothedTokensPerSecond })
                lastDecoded = decoded
                lastMetricAt = now
              }
              phase = 'generating'
              message = `Generating: ${decoded} tokens produced`
              send({ generatedTokens: decoded })
              return
            }
            if (total > 0) {
              const progress = Math.min(100, Math.round((processed / total) * 100))
              phase = 'prompt'
              message = `Processing prompt: ${processed}/${total} token`
              send({ progress })
              return
            }
          }
        }
      }
      send()
    } catch {
      send()
    } finally {
      polling = false
    }
  }

  send()
  const interval = setInterval(() => void poll(), 1000)
  return {
    update: (nextPhase, nextMessage) => {
      phase = nextPhase
      message = nextMessage
      send()
    },
    stop: (finalPhase = 'completed') => {
      clearInterval(interval)
      phase = finalPhase
      message = finalPhase === 'completed' ? 'Completed' : 'Generation failed'
      send()
    }
  }
}

export function registerIpcHandlers(): void {
  // --- Settings ---
  ipcMain.handle('settings:get', async (): Promise<EngineConfig> => {
    try {
      return getSettings()
    } catch {
      return { baseUrl: 'http://127.0.0.1', port: 11434, modelName: '', contextLength: 16384, maxTokens: 4096 }
    }
  })

  ipcMain.handle('settings:save', async (_event, data: unknown) => {
    const parsed = SettingsSchema.safeParse(data)
    if (!parsed.success) return { success: false, error: 'Invalid data' }
    try {
      const previous = engineManager.getConfig()
      const modelChanged = previous && (
        previous.modelName !== parsed.data.modelName
        || previous.port !== parsed.data.port
        || previous.baseUrl !== parsed.data.baseUrl
      )
      if (modelChanged) {
        await engineManager.unloadCurrentModel()
        if (previous.port !== 11434) backendManager.stopBackend()
      }

      saveSettings(parsed.data)
      engineManager.configure(parsed.data)
      return { success: true }
    } catch (error) {
      return { success: false, error: (error as Error).message }
    }
  })

  // --- App info ---
  ipcMain.handle('app:info', async () => ({
    name: 'IUMAN', version: app.getVersion(), platform: process.platform, arch: process.arch
  }))

  // --- Dialog ---
  ipcMain.handle('dialog:openWorkspace', async () => {
    const result = await dialog.showOpenDialog(BrowserWindow.getAllWindows()[0], {
      properties: ['openDirectory', 'createDirectory']
    })
    if (result.canceled || !result.filePaths[0]) return { canceled: true, path: null }
    toolsManager.setWorkspace(result.filePaths[0])
    gitWorkspaceManager.setWorkspace(result.filePaths[0])
    diagnosticsManager.setWorkspace(result.filePaths[0])
    await semanticIndexManager.setWorkspace(result.filePaths[0])
    await mcpManager.setWorkspace(result.filePaths[0]).catch(error => {
      console.error('[MCP] Unable to load workspace config:', error)
    })
    await hookManager.setWorkspace(result.filePaths[0]).catch(error => {
      console.error('[Hooks] Unable to load workspace config:', error)
    })
    await Promise.all([
      skillManager.setWorkspace(result.filePaths[0]),
      subagentManager.setWorkspace(result.filePaths[0]),
      validationManager.setWorkspace(result.filePaths[0])
    ]).catch(error => console.error('[Agents] Unable to load workspace extensions:', error))
    void hookManager.runEvent('workspaceOpen', { path: result.filePaths[0] }).catch(error => {
      console.error('[Hooks] workspaceOpen failed:', error)
    })
    return { canceled: false, path: result.filePaths[0] }
  })

  // Salvataggio documento della modalità Scrittura. Il primo salvataggio
  // (o Salva con nome) usa il dialog nativo; i successivi aggiornano il
  // percorso scelto esplicitamente dall'utente.
  ipcMain.handle('writing:save', async (_event, request: {
    title: string
    content: string
    currentPath?: string | null
    saveAs?: boolean
  }) => {
    try {
      let targetPath = request.currentPath || null
      if (!targetPath || request.saveAs) {
        const safeTitle = request.title.trim()
          .replace(/[\\/:*?"<>|]/g, '-')
          .replace(/\s+/g, ' ')
          .slice(0, 80) || 'Document'
        const defaultDirectory = toolsManager.getWorkspace() || app.getPath('documents')
        const result = await dialog.showSaveDialog(BrowserWindow.getAllWindows()[0], {
          title: 'Save document',
          defaultPath: join(defaultDirectory, `${safeTitle}.md`),
          filters: [
            { name: 'Markdown', extensions: ['md'] },
            { name: 'Plain Text', extensions: ['txt'] },
            { name: 'Microsoft Word 97-2003 compatible', extensions: ['doc'] }
          ]
        })
        if (result.canceled || !result.filePath) {
          return { success: false, canceled: true }
        }
        targetPath = result.filePath
      }

      const extension = extname(targetPath).toLowerCase()
      let output = request.content

      if (extension === '.doc') {
        // Il vecchio .doc binario è proprietario. Usiamo RTF con estensione
        // .doc, formato aperto correttamente da Word e LibreOffice. Il file
        // contiene solo ASCII: ogni carattere Unicode viene scritto come
        // sequenza RTF \uN?, evitando completamente problemi UTF-8/Windows-1252.
        const toRtf = (value: string): string => {
          let result = ''
          for (let index = 0; index < value.length; index++) {
            const code = value.charCodeAt(index)
            const character = value[index]

            if (character === '\\' || character === '{' || character === '}') {
              result += `\\${character}`
            } else if (character === '\r') {
              // Gestito insieme all'eventuale \n successivo.
              if (value[index + 1] === '\n') index++
              result += '\\line\n'
            } else if (character === '\n') {
              // Una riga vuota diventa un nuovo paragrafo, altrimenti una
              // semplice interruzione di riga.
              if (value[index + 1] === '\n') {
                index++
                result += '\\par\n'
              } else {
                result += '\\line\n'
              }
            } else if (character === '\t') {
              result += '\\tab '
            } else if (code >= 32 && code <= 126) {
              result += character
            } else {
              // RTF usa interi signed a 16 bit per \uN. Iterando sulle code
              // unit UTF-16 gestiamo correttamente anche le surrogate pair.
              const signedCode = code > 32767 ? code - 65536 : code
              result += `\\u${signedCode}?`
            }
          }
          return result
        }

        const rtfTitle = toRtf(request.title || 'Document')
        const rtfContent = toRtf(request.content)
        output = `{\\rtf1\\ansi\\ansicpg1252\\deff0
{\\fonttbl{\\f0\\froman Georgia;}}
\\viewkind4\\uc1
\\pard\\sa240\\sl360\\slmult1\\f0\\fs24
{\\b\\fs32 ${rtfTitle}}\\par
${rtfContent}\\par
}`
      }

      if (extension === '.doc') {
        const temporaryBase = `${targetPath}.${randomUUID()}`
        const temporaryRtf = `${temporaryBase}.rtf`
        const convertedDoc = `${temporaryBase}.doc`
        try {
          await fs.writeFile(temporaryRtf, output, 'ascii')
          await execFileAsync('/usr/bin/textutil', [
            '-convert', 'doc',
            '-format', 'rtf',
            '-output', convertedDoc,
            temporaryRtf
          ])
          // rename sostituisce il file precedente in modo atomico solo
          // dopo che la conversione è riuscita, evitando perdita dati.
          await fs.rename(convertedDoc, targetPath)
        } finally {
          await fs.unlink(temporaryRtf).catch(() => {})
          await fs.unlink(convertedDoc).catch(() => {})
        }
      } else {
        await fs.writeFile(targetPath, output, 'utf-8')
      }
      return { success: true, canceled: false, path: targetPath }
    } catch (error) {
      return { success: false, canceled: false, error: (error as Error).message }
    }
  })

  // --- Engine ---
  ipcMain.handle('engine:status', async (): Promise<EngineStatus> => engineManager.getStatus())
  ipcMain.handle('engine:startHealthCheck', async () => { engineManager.startHealthCheck(); return { success: true } })
  ipcMain.handle('engine:stopHealthCheck', async () => { engineManager.stopHealthCheck(); return { success: true } })
  ipcMain.handle('engine:checkHealth', async () => engineManager.checkHealth())

  // --- Models (Ollama) ---
  ipcMain.handle('engine:listModels', async () => {
    const config = engineManager.getConfig()
    const models: Array<{ name: string; size?: number; backend?: 'ollama' | 'llamacpp'; port?: number }> = []
    const errors: string[] = []

    // Ollama viene interrogato SEMPRE, non solo quando è il backend attivo:
    // in questo modo passando a llama.cpp/Qwen4 la lista Ollama non sparisce.
    try {
      const response = await fetch('http://127.0.0.1:11434/api/tags')
      if (response.ok) {
        const data = await response.json() as { models?: Array<{ name: string; size?: number }> }
        models.push(...(data.models || []).map(model => ({
          name: model.name,
          size: model.size,
          backend: 'ollama' as const,
          port: 11434
        })))
      } else {
        errors.push(`Ollama HTTP ${response.status}`)
      }
    } catch (error) {
      errors.push(`Ollama: ${(error as Error).message}`)
    }

    // Se è configurato anche un server OpenAI-compatible diverso da
    // Ollama, aggiunge i suoi modelli senza sostituire quelli Ollama.
    if (config && config.port !== 11434) {
      try {
        const endpoint = `${config.baseUrl}:${config.port}`
        const response = await fetch(`${endpoint}/v1/models`, {
          headers: { 'Authorization': 'Bearer local' }
        })
        if (response.ok) {
          const data = await response.json() as { data?: Array<{ id: string }> }
          for (const model of data.data || []) {
            if (!models.some(existing => existing.name === model.id && existing.backend === 'llamacpp')) {
              models.push({ name: model.id, backend: 'llamacpp', port: config.port })
            }
          }
        }
      } catch (error) {
        errors.push(`Server locale: ${(error as Error).message}`)
      }
    }

    if (await ensureQwen4Verified() && !models.some(model => model.name === 'qwen4-35b-a3b')) {
      models.push({
        name: 'qwen4-35b-a3b',
        size: QWEN4_EXPECTED_SIZE,
        backend: 'llamacpp',
        port: 8080
      })
    }

    return {
      success: models.length > 0,
      models,
      error: models.length > 0 ? undefined : errors.join('; ')
    }
  })

  ipcMain.handle('routing:stats', async () => ({ entries: modelPerformance.list() }))

  // --- Chat ---
  ipcMain.handle('chat:send', async (event, messages: ChatMessage[], options: ChatRequestOptions = {}) => {
    const wc = event.sender
    try {
      await engineManager.chatStream(
        messages,
        (token) => wc.send('chat:token', token),
        () => wc.send('chat:complete'),
        (error) => wc.send('chat:error', error),
        options
      )
      return { success: true }
    } catch (error) {
      return { success: false, error: (error as Error).message }
    }
  })

  // Generazione diretta di pagine web: singola chiamata senza tool JSON.
  // L'output viene streammato subito in chat e contiene un solo index.html
  // autosufficiente, evitando round multipli e argomenti tool troncati.
  ipcMain.handle('codegen:website', async (event, userPrompt: string) => {
    const wc = event.sender
    const heartbeat = createGenerationHeartbeat(wc, 'Preparing the HTML page…')
    const startedAt = performance.now()
    let generatedCharacters = 0
    let lastLiveMetricAt = startedAt
    let routedModel = engineManager.getConfig()?.modelName || 'unknown'
    let systemPrompt = [
      'You are a senior web designer and frontend developer.',
      'Generate one complete, self-contained index.html file.',
      'Place CSS inside <style> and JavaScript inside <script>.',
      'Implement every user requirement with semantic, responsive, accessible HTML.',
      'Every navigation link must point to an existing internal anchor.',
      'Avoid generic placeholder text and duplicated sections.',
      'Keep the code compact enough to fit the output limit.',
      'Reply EXCLUSIVELY in this format:',
      'File index.html:',
      '```html',
      '[complete content]',
      '```'
    ].join('\n')

    try {
      heartbeat.update('preparing', 'Automatically selecting the frontend model…')
      const routing = await modelRouter.route(userPrompt, 'website')
      routedModel = routing.model
      heartbeat.update('preparing', `${routing.model}: ${routing.reason}`)
      const workspace = toolsManager.getWorkspace()
      if (workspace) {
        const steering = await steeringManager.buildContext(workspace, ['index.html'], userPrompt)
        if (steering.content) systemPrompt += `\n\n${steering.content}`
      }

      let accumulatedOutput = ''
      const runRound = async (
        messages: ChatMessage[],
        roundSystemPrompt: string,
        maxTokens: number
      ): Promise<void> => {
        let roundError: string | null = null
        await engineManager.chatStream(
          messages,
          (token) => {
            generatedCharacters += token.length
            accumulatedOutput += token
            wc.send('chat:token', token)
            const now = performance.now()
            if (now - lastLiveMetricAt >= 500) {
              const seconds = Math.max((now - startedAt) / 1000, 0.001)
              wc.send('engine:metrics', { tokensPerSecond: (generatedCharacters / 4) / seconds })
              lastLiveMetricAt = now
            }
          },
          () => {},
          (error) => { roundError = error },
          { systemPrompt: roundSystemPrompt, temperature: 0.2, topP: 0.9, maxTokens }
        )
        if (roundError) throw new Error(roundError)
      }

      heartbeat.update('prompt', `${engineManager.getConfig()?.modelName || 'The model'} is processing the prompt…`)
      await runRound([{ role: 'user', content: userPrompt }], systemPrompt, 4096)

      // Se il limite tronca il code fence, richiede fino a tre
      // continuazioni. Nel contesto reinvia solo la coda del file, non i
      // 16K+ caratteri completi: così Qwen4 conserva spazio per generare.
      let continuationAttempts = 0
      while (((accumulatedOutput.match(/```/g)?.length || 0) % 2 !== 0) && continuationAttempts < 3) {
        continuationAttempts++
        heartbeat.update('continuing', `Completing HTML: continuation ${continuationAttempts}/3…`)
        const continuationPrompt = [
          'Continue the HTML file exactly where the previous response stopped.',
          'The previous text is only the tail of the file already written; do not repeat it.',
          'Output only the missing part and finish with the ``` fence.',
          'Close every HTML tag, <style>, and <script> correctly.'
        ].join(' ')
        await runRound([
          { role: 'user', content: userPrompt.slice(0, 3000) },
          { role: 'assistant', content: `...[parte precedente omessa]...\n${accumulatedOutput.slice(-3000)}` },
          { role: 'user', content: continuationPrompt }
        ], continuationPrompt, 2048)
      }

      const fencesClosed = ((accumulatedOutput.match(/```/g)?.length || 0) % 2) === 0
      const htmlClosed = /<\/html>\s*(?:```)?\s*$/i.test(accumulatedOutput)
      if (!fencesClosed || !htmlClosed) {
        throw new Error('HTML generation reached the limit before completing the document. The existing file was not overwritten; try again with a more compact page.')
      }

      const seconds = Math.max((performance.now() - startedAt) / 1000, 0.001)
      const tokensPerSecond = (generatedCharacters / 4) / seconds
      wc.send('engine:metrics', { tokensPerSecond })
      wc.send('chat:complete')
      heartbeat.stop('completed')
      modelPerformance.record(routedModel, 'website', {
        success: true,
        tokensPerSecond,
        durationSeconds: seconds
      })
      return { success: true }
    } catch (error) {
      modelPerformance.record(routedModel, 'website', {
        success: false,
        durationSeconds: Math.max((performance.now() - startedAt) / 1000, 0.001)
      })
      heartbeat.stop('error')
      wc.send('chat:error', (error as Error).message)
      return { success: false, error: (error as Error).message }
    }
  })

  ipcMain.handle('generation:cancel', async () => {
    engineManager.cancelActiveGenerations()
    return { success: true }
  })

  // --- Assistente Scrittura (canali dedicati, separati dalla chat Coding) ---
  ipcMain.handle('writing:generate', async (event, messages: ChatMessage[], options: ChatRequestOptions = {}) => {
    const wc = event.sender
    const heartbeat = createGenerationHeartbeat(wc, 'Preparing writing…')
    heartbeat.update('prompt', 'The model is processing the text…')
    const startedAt = performance.now()
    let generatedCharacters = 0
    let lastLiveMetricAt = startedAt
    let routedModel = engineManager.getConfig()?.modelName || 'unknown'
    let recorded = false
    try {
      const routingPrompt = messages.map(message => message.content || '').join('\n').slice(-2000)
      heartbeat.update('preparing', 'Automatically selecting the Writing model…')
      const routing = await modelRouter.route(routingPrompt, 'writing')
      routedModel = routing.model
      heartbeat.update('prompt', `${routing.model}: ${routing.reason}`)

      await engineManager.chatStream(
        messages,
        (token) => {
          generatedCharacters += token.length
          wc.send('writing:token', token)
          const now = performance.now()
          if (now - lastLiveMetricAt >= 500) {
            const seconds = Math.max((now - startedAt) / 1000, 0.001)
            wc.send('engine:metrics', { tokensPerSecond: (generatedCharacters / 4) / seconds })
            lastLiveMetricAt = now
          }
        },
        () => {
          const seconds = Math.max((performance.now() - startedAt) / 1000, 0.001)
          const tokensPerSecond = (generatedCharacters / 4) / seconds
          wc.send('engine:metrics', { tokensPerSecond })
          wc.send('writing:complete')
          heartbeat.stop('completed')
          modelPerformance.record(routedModel, 'writing', {
            success: true,
            tokensPerSecond,
            durationSeconds: seconds
          })
          recorded = true
        },
        (error) => {
          heartbeat.stop('error')
          if (!recorded) {
            modelPerformance.record(routedModel, 'writing', {
              success: false,
              durationSeconds: Math.max((performance.now() - startedAt) / 1000, 0.001)
            })
            recorded = true
          }
          wc.send('writing:error', error)
        },
        options
      )
      return { success: true }
    } catch (error) {
      heartbeat.stop('error')
      if (!recorded) {
        modelPerformance.record(routedModel, 'writing', {
          success: false,
          durationSeconds: Math.max((performance.now() - startedAt) / 1000, 0.001)
        })
      }
      return { success: false, error: (error as Error).message }
    }
  })

  // --- Agent (con tool calling) ---
  ipcMain.handle('agent:execute', async (event, request: {
    history: Array<{ role: 'user' | 'assistant'; content: string }>
    editorContext?: {
      activeFile?: { path: string; content: string; isDirty: boolean }
      openFilePaths?: string[]
      attachments?: AgentAttachmentContextInput[]
    }
  }) => {
    const wc = event.sender
    const heartbeat = createGenerationHeartbeat(wc, 'Analyzing task…')
    const startedAt = performance.now()
    let routedModel = engineManager.getConfig()?.modelName || 'unknown'
    let latestTokensPerSecond: number | undefined
    let recorded = false
    try {
      const latestPrompt = [...request.history].reverse().find(message => message.role === 'user')?.content || ''
      heartbeat.update('preparing', 'Automatically selecting the model for this task…')
      const routing = await modelRouter.route(latestPrompt, 'coding')
      routedModel = routing.model
      heartbeat.update('preparing', `${routing.model}: ${routing.reason}`)

      const execution = await agentOrchestrator.execute(
        request.history,
        request.editorContext || {},
        // onToken
        (token) => wc.send('chat:token', token),
        // onComplete
        () => {
          heartbeat.stop('completed')
          const finalModel = engineManager.getConfig()?.modelName || routedModel
          modelPerformance.record(finalModel, 'coding', {
            success: true,
            tokensPerSecond: latestTokensPerSecond,
            durationSeconds: Math.max((performance.now() - startedAt) / 1000, 0.001)
          })
          recorded = true
          wc.send('chat:complete')
        },
        // onError
        (error) => {
          heartbeat.stop('error')
          if (!recorded) {
            modelPerformance.record(engineManager.getConfig()?.modelName || routedModel, 'coding', {
              success: false,
              durationSeconds: Math.max((performance.now() - startedAt) / 1000, 0.001)
            })
            recorded = true
          }
          wc.send('chat:error', error)
        },
        // onToolCall
        (toolName, args) => {
          heartbeat.update('tool', `Running tool: ${toolName}`)
          wc.send('agent:toolCall', { toolName, args })
        },
        // onToolResult
        (toolName, result) => wc.send('agent:toolResult', { toolName, result }),
        // onConfirmationRequest - mostra un dialog nel renderer e attende la risposta
        (toolName, args) => new Promise<boolean>((resolve) => {
          const requestId = crypto.randomUUID()
          pendingConfirmations.set(requestId, resolve)
          wc.send('agent:confirmationRequest', { requestId, toolName, args })
        }),
        // onToolOutput - output live di run_command (stdout/stderr) mentre il comando gira
        (toolName, chunk, stream) => wc.send('agent:toolOutput', { toolName, chunk, stream }),
        // Velocità reale del backend, o stima quando il server non espone timings
        (tokensPerSecond) => {
          latestTokensPerSecond = tokensPerSecond
          wc.send('engine:metrics', { tokensPerSecond })
        },
        // Snapshot of the exact local context selected for this task.
        (snapshot) => wc.send('agent:contextSnapshot', snapshot)
      )
      return { success: execution.success, error: execution.error }
    } catch (error) {
      heartbeat.stop('error')
      if (!recorded) {
        modelPerformance.record(engineManager.getConfig()?.modelName || routedModel, 'coding', {
          success: false,
          durationSeconds: Math.max((performance.now() - startedAt) / 1000, 0.001)
        })
      }
      return { success: false, error: (error as Error).message }
    }
  })

  // L'utente risponde a una richiesta di conferma (approva/rifiuta)
  ipcMain.handle('agent:confirmationResponse', async (_e, requestId: string, approved: boolean) => {
    const resolve = pendingConfirmations.get(requestId)
    if (resolve) {
      resolve(approved)
      pendingConfirmations.delete(requestId)
      return { success: true }
    }
    return { success: false, error: 'Request not found or already resolved' }
  })

  ipcMain.handle('agent:cancel', async () => {
    agentOrchestrator.cancel()
    return { success: true }
  })

  // Reset stato agente
  ipcMain.handle('agent:reset', async () => {
    agentOrchestrator.reset()
    return { success: true }
  })

  // --- File System ---
  ipcMain.handle('fs:listDirectory', async (_e, path: string) => toolsManager.listDirectory(path || '.'))
  ipcMain.handle('fs:readFile', async (_e, path: string) => toolsManager.readFile(path))
  ipcMain.handle('fs:writeFile', async (_e, path: string, content: string) => {
    const before = await hookManager.runEvent('beforeFileWrite', { path, content: content.slice(0, 50000), source: 'editor' })
    if (!before.allowed) return { success: false, error: before.reason || `Blocked by hook ${before.blockedBy}` }
    const result = await toolsManager.writeFile(path, content)
    await hookManager.runEvent('afterFileWrite', { path, success: result.success, source: 'editor' }).catch(() => {})
    return result
  })
  ipcMain.handle('fs:searchCode', async (_e, query: string, path: string) => toolsManager.searchCode(query, path || '.'))

  ipcMain.handle('files:applyChanges', async (_event, request: {
    label?: string
    changes: Array<{ path: string; content: string }>
  }) => {
    const workspace = toolsManager.getWorkspace()
    if (!workspace) return { success: false, error: 'No workspace is open', files: [] }
    for (const change of request?.changes || []) {
      const before = await hookManager.runEvent('beforeFileWrite', {
        path: change.path,
        content: typeof change.content === 'string' ? change.content.slice(0, 50000) : '',
        source: 'generated_batch'
      })
      if (!before.allowed) return { success: false, error: before.reason || `Blocked by hook ${before.blockedBy}`, files: [] }
    }
    const result = await applyFileChanges(workspace, request)
    if (result.success) {
      await Promise.all(result.files.map(path => hookManager.runEvent('afterFileWrite', { path, success: true, source: 'generated_batch' }).catch(() => null)))
    }
    return result
  })

  ipcMain.handle('checkpoints:latest', async () => {
    const workspace = toolsManager.getWorkspace()
    if (!workspace) return { checkpoint: null }
    return { checkpoint: await checkpointManager.getLatest(workspace) }
  })

  ipcMain.handle('checkpoints:undoLast', async () => {
    const workspace = toolsManager.getWorkspace()
    if (!workspace) return { success: false, files: [], error: 'No workspace is open' }
    return checkpointManager.undoLast(workspace)
  })

  // --- Shell ---
  ipcMain.handle('shell:runCommand', async (_e, command: string, timeout: number) =>
    toolsManager.runCommand(command, timeout || 30000)
  )

  // --- Workspace ---
  ipcMain.handle('workspace:get', async () => ({ path: toolsManager.getWorkspace() }))
  ipcMain.handle('workspace:set', async (_e, path: string) => {
    toolsManager.setWorkspace(path)
    gitWorkspaceManager.setWorkspace(path)
    diagnosticsManager.setWorkspace(path)
    await semanticIndexManager.setWorkspace(path)
    await mcpManager.setWorkspace(path).catch(error => {
      console.error('[MCP] Unable to load workspace config:', error)
    })
    await hookManager.setWorkspace(path).catch(error => {
      console.error('[Hooks] Unable to load workspace config:', error)
    })
    await Promise.all([
      skillManager.setWorkspace(path),
      subagentManager.setWorkspace(path),
      validationManager.setWorkspace(path)
    ]).catch(error => console.error('[Agents] Unable to load workspace extensions:', error))
    void hookManager.runEvent('workspaceOpen', { path }).catch(error => {
      console.error('[Hooks] workspaceOpen failed:', error)
    })
    return { success: true }
  })

  // === Backend Management ===

  // Rileva backend disponibili
  ipcMain.handle('backend:detect', async () => {
    return await backendManager.detectAvailableBackends()
  })

  // Configura e avvia un backend
  ipcMain.handle('backend:start', async (_e, config: unknown) => {
    const parsed = BackendConfigSchema.safeParse(config)
    if (!parsed.success) {
      return { success: false, error: 'Invalid configuration' }
    }
    await engineManager.unloadCurrentModel()
    backendManager.stopBackend()
    const result = await backendManager.startBackend(parsed.data)
    if (result.success) {
      const engineConfig: EngineConfig = {
        baseUrl: parsed.data.endpoint || 'http://127.0.0.1',
        port: parsed.data.port,
        modelName: parsed.data.modelName,
        contextLength: parsed.data.contextLength,
        maxTokens: parsed.data.maxTokens,
        temperature: 0.2,
        topP: 0.9,
        routingMode: engineManager.getConfig()?.routingMode || 'auto'
      }
      saveSettings(engineConfig)
      engineManager.configure(engineConfig)
      await engineManager.checkHealth()
    }
    return result
  })

  // Ferma il backend
  ipcMain.handle('backend:stop', async () => {
    backendManager.stopBackend()
    return { success: true }
  })

  // === Preset Qwen4 per M2 Pro 16 GB ===
  ipcMain.handle('qwen4:status', async () => {
    const shard1Size = existsSync(QWEN4_SHARD1) ? statSync(QWEN4_SHARD1).size : 0
    const shard2Size = existsSync(QWEN4_SHARD2) ? statSync(QWEN4_SHARD2).size : 0
    const downloadedBytes = shard1Size + shard2Size
    const modelReady = await ensureQwen4Verified()
    const serverRunning = await isExpectedQwen4Server()
    return {
      installed: llamaCppBackend.isInstalled(),
      modelReady,
      downloadedBytes,
      totalBytes: QWEN4_EXPECTED_SIZE,
      serverRunning,
      modelPath: QWEN4_SHARD1
    }
  })

  ipcMain.handle('qwen4:start', async () => {
    if (!await ensureQwen4Verified()) {
      return { success: false, error: 'Qwen4 download is incomplete or SHA-256 verification failed' }
    }
    if (await isExpectedQwen4Server()) {
      return { success: true }
    }

    await engineManager.unloadCurrentModel()
    backendManager.stopBackend()

    const config: BackendConfig = {
      type: 'llamacpp',
      endpoint: 'http://127.0.0.1',
      port: 8080,
      modelName: 'qwen4-35b-a3b',
      modelPath: QWEN4_SHARD1,
      contextLength: 8192,
      maxTokens: 4096,
      gpuLayers: 35,
      threads: 8
    }
    const result = await backendManager.startBackend(config)
    if (result.success) {
      const engineConfig: EngineConfig = {
        baseUrl: config.endpoint,
        port: config.port,
        modelName: config.modelName,
        contextLength: config.contextLength,
        maxTokens: config.maxTokens,
        temperature: 0.2,
        topP: 0.9,
        routingMode: engineManager.getConfig()?.routingMode || 'auto'
      }
      saveSettings(engineConfig)
      engineManager.configure(engineConfig)
      await engineManager.checkHealth()
    }
    return result
  })

  ipcMain.handle('qwen4:stop', async () => {
    if (!llamaCppBackend.isActive()) {
      return {
        success: false,
        error: 'The active Qwen4 server is not managed by this IUMAN session'
      }
    }
    llamaCppBackend.stop()
    return { success: true }
  })

  // === HuggingFace Models ===

  // Ottieni modelli popolari
  ipcMain.handle('models:popular', async (): Promise<ModelSource[]> => {
    return backendManager.getPopularModels()
  })

  // Scarica modello
  ipcMain.handle('models:download', async (event, url: string, name: string) => {
    const wc = event.sender
    try {
      const path = await backendManager.downloadModel(url, name, (progress: DownloadProgress) => {
        wc.send('models:downloadProgress', progress)
      })
      return { success: true, path }
    } catch (error) {
      return { success: false, error: (error as Error).message }
    }
  })

  // Annulla download
  ipcMain.handle('models:cancelDownload', async () => {
    backendManager.cancelDownload()
    return { success: true }
  })

  // Lista modelli scaricati
  ipcMain.handle('models:list', async (): Promise<ModelSource[]> => {
    return backendManager.listDownloadedModels()
  })

  // Elimina modello
  ipcMain.handle('models:delete', async (_e, name: string) => {
    return { success: backendManager.deleteModel(name) }
  })

  // Seleziona file GGUF locale
  ipcMain.handle('models:selectLocal', async () => {
    const path = await backendManager.selectLocalModel()
    return { canceled: !path, path }
  })

  // Ottieni percorso cartella modelli
  ipcMain.handle('models:getDir', async () => {
    return { path: backendManager.getModelsDir() }
  })

  // Apri URL nel browser esterno
  ipcMain.handle('shell:openExternal', async (_e, url: string) => {
    const { shell } = require('electron')
    await shell.openExternal(url)
    return { success: true }
  })

  // === Terminal ===

  // Crea nuovo terminale
  ipcMain.handle('terminal:create', async (event, id: string, cwd?: string) => {
    terminalManager.create(id, cwd, event.sender)
    return { success: true }
  })

  // Scrivi nel terminale
  ipcMain.handle('terminal:write', async (_e, id: string, data: string) => {
    terminalManager.write(id, data)
    return { success: true }
  })

  // Ridimensiona terminale
  ipcMain.handle('terminal:resize', async (_e, id: string, cols: number, rows: number) => {
    terminalManager.resize(id, cols, rows)
    return { success: true }
  })

  // Distruggi terminale
  ipcMain.handle('terminal:destroy', async (_e, id: string) => {
    terminalManager.destroy(id)
    return { success: true }
  })

  // Lista terminali attivi
  ipcMain.handle('terminal:list', async () => {
    return { terminals: terminalManager.list() }
  })

  // === Conversations ===

  // Ottieni tutte le conversazioni
  ipcMain.handle('conversations:list', async () => {
    return { conversations: getConversations() }
  })

  // Crea nuova conversazione
  ipcMain.handle('conversations:create', async (_e, id: string, title?: string) => {
    const conversation = createConversation(id, title)
    return { success: true, conversation }
  })

  // Aggiorna titolo conversazione
  ipcMain.handle('conversations:updateTitle', async (_e, id: string, title: string) => {
    updateConversationTitle(id, title)
    return { success: true }
  })

  // Elimina conversazione
  ipcMain.handle('conversations:delete', async (_e, id: string) => {
    await attachmentManager.deleteConversationAttachments(id)
    deleteConversation(id)
    return { success: true }
  })

  // Pulisce i messaggi di una conversazione (la mantiene, svuota la cronologia)
  ipcMain.handle('conversations:clearMessages', async (_e, id: string) => {
    clearConversationMessages(id)
    return { success: true }
  })

  // Ottieni messaggi di una conversazione
  ipcMain.handle('conversations:getMessages', async (_e, id: string) => {
    return { messages: getMessages(id) }
  })

  // Aggiungi messaggio a conversazione
  ipcMain.handle('conversations:addMessage', async (_e, conversationId: string, message: unknown) => {
    addMessage(conversationId, message as any)
    return { success: true }
  })
}
