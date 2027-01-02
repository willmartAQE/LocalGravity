import { contextBridge, ipcRenderer } from 'electron'
import type { SpecData, SpecDocumentType, SpecSummary, SpecTaskEvent } from '@shared/specs'
import type { SteeringContextResult, SteeringDocument, SteeringSummary } from '@shared/steering'
import type { McpConfigFile, McpConfigurationResult, McpServerStatus } from '@shared/mcp'
import type { HookEvent, HooksConfigFile, HooksConfigurationResult, HookStatus } from '@shared/hooks'
import type { AgentExtensionsConfiguration, SkillsConfigFile, SubagentsConfigFile } from '@shared/agents'
import type { ValidationCommand, ValidationConfig, ValidationConfigurationResult } from '@shared/validation'
import type { AttachmentAnalysisResult, CodingAttachment, DiagnosticsRunResult, GitWorkspaceStatus, WorkspaceDiagnostic } from '@shared/workspace'
import type { IndexStatus, SemanticSearchResponse } from '@shared/indexing'
import type { AgentAttachmentContextInput, AgentContextSnapshot } from '@shared/context'

// Types
export interface IUMANAPI {
  getSettings: () => Promise<Settings>
  saveSettings: (settings: Settings) => Promise<{ success: boolean; error?: string }>
  getAppInfo: () => Promise<AppInfo>
  getUpdateStatus: () => Promise<UpdateStatus>
  checkForUpdates: () => Promise<UpdateStatus>
  installUpdate: () => Promise<{ success: boolean; error?: string }>
  onUpdateStatus: (callback: (status: UpdateStatus) => void) => () => void
  openWorkspace: () => Promise<{ canceled: boolean; path: string | null }>
  saveWritingDocument: (request: WritingSaveRequest) => Promise<{ success: boolean; canceled: boolean; path?: string; error?: string }>
  getEngineStatus: () => Promise<EngineStatus>
  sendChat: (messages: Array<{ role: string; content: string }>, options?: ChatRequestOptions) => Promise<{ success: boolean; error?: string }>
  generateWebsite: (prompt: string) => Promise<{ success: boolean; error?: string }>
  cancelGeneration: () => Promise<{ success: boolean }>
  sendWritingRequest: (messages: Array<{ role: string; content: string }>, options?: ChatRequestOptions) => Promise<{ success: boolean; error?: string }>
  onWritingToken: (callback: (token: string) => void) => () => void
  onWritingComplete: (callback: () => void) => () => void
  onWritingError: (callback: (error: string) => void) => () => void
  listModels: () => Promise<{ success: boolean; models: Array<{ name: string; size?: number; backend?: 'ollama' | 'llamacpp'; port?: number }>; error?: string }>
  getRoutingStats: () => Promise<{ entries: ModelPerformanceEntry[] }>
  onChatToken: (callback: (token: string) => void) => () => void
  onChatComplete: (callback: () => void) => () => void
  onChatError: (callback: (error: string) => void) => () => void
  onGenerationMetrics: (callback: (data: { tokensPerSecond: number }) => void) => () => void
  onGenerationStatus: (callback: (data: GenerationStatus) => void) => () => void
  // File System
  listDirectory: (path?: string) => Promise<{ success: boolean; data?: FileInfo[]; error?: string }>
  readFile: (path: string) => Promise<{ success: boolean; data?: { path: string; content: string }; error?: string }>
  writeFile: (path: string, content: string) => Promise<{ success: boolean; data?: { path: string; size: number }; error?: string }>
  searchCode: (query: string, path?: string) => Promise<{ success: boolean; data?: SearchResult[]; error?: string }>
  applyFileChanges: (request: { label?: string; changes: Array<{ path: string; content: string }> }) => Promise<{ success: boolean; checkpointId?: string; files: string[]; error?: string }>
  getLatestCheckpoint: () => Promise<{ checkpoint: { id: string; label: string; createdAt: number; fileCount: number } | null }>
  undoLastCheckpoint: () => Promise<{ success: boolean; files: string[]; error?: string }>
  // Coding attachments
  selectCodingAttachments: () => Promise<{ success: boolean; attachments: CodingAttachment[]; error?: string }>
  processClipboardImage: (request: { name?: string; mimeType: string; dataBase64: string }) => Promise<{ success: boolean; attachment?: CodingAttachment; error?: string }>
  persistConversationAttachments: (conversationId: string, attachments: CodingAttachment[]) => Promise<{ success: boolean; attachments: CodingAttachment[]; error?: string }>
  listConversationAttachments: (conversationId: string) => Promise<{ success: boolean; attachments: CodingAttachment[]; error?: string }>
  deleteConversationAttachment: (conversationId: string, attachmentId: string) => Promise<{ success: boolean; attachments: CodingAttachment[]; error?: string }>
  analyzeCodingImages: (prompt: string, attachments: CodingAttachment[]) => Promise<AttachmentAnalysisResult>
  // Git
  getGitStatus: () => Promise<GitWorkspaceStatus>
  getGitDiff: (path?: string, staged?: boolean) => Promise<{ success: boolean; diff: string; error?: string }>
  stageGitFiles: (paths: string[]) => Promise<{ success: boolean; status?: GitWorkspaceStatus; error?: string }>
  unstageGitFiles: (paths: string[]) => Promise<{ success: boolean; status?: GitWorkspaceStatus; error?: string }>
  commitGitChanges: (message: string) => Promise<{ success: boolean; status?: GitWorkspaceStatus; error?: string }>
  createGitBranch: (name: string) => Promise<{ success: boolean; status?: GitWorkspaceStatus; error?: string }>
  checkoutGitBranch: (name: string) => Promise<{ success: boolean; status?: GitWorkspaceStatus; error?: string }>
  pushGitBranch: () => Promise<{ success: boolean; status?: GitWorkspaceStatus; error?: string }>
  pullGitBranch: () => Promise<{ success: boolean; status?: GitWorkspaceStatus; error?: string }>
  discardGitFile: (path: string) => Promise<{ success: boolean; status?: GitWorkspaceStatus; checkpointId?: string; error?: string }>
  // Diagnostics
  getDiagnostics: () => Promise<{ diagnostics: WorkspaceDiagnostic[] }>
  runDiagnostics: (mode: 'problems' | 'tests' | 'build') => Promise<DiagnosticsRunResult>
  cancelDiagnostics: () => Promise<{ success: boolean }>
  onDiagnosticsProgress: (callback: (data: { mode: string; message: string }) => void) => () => void
  // Local semantic index
  getIndexStatus: () => Promise<IndexStatus>
  refreshSemanticIndex: (force?: boolean) => Promise<IndexStatus>
  semanticSearch: (query: string, limit?: number) => Promise<SemanticSearchResponse>
  onIndexStatus: (callback: (status: IndexStatus) => void) => () => void
  // Shell
  runCommand: (command: string, timeout?: number) => Promise<{ success: boolean; data?: { stdout: string; stderr: string }; error?: string }>
  openExternal: (url: string) => Promise<{ success: boolean }>
  // Workspace
  getWorkspace: () => Promise<{ path: string | null }>
  setWorkspace: (path: string) => Promise<{ success: boolean }>
  // Backend Management
  detectBackends: () => Promise<Array<{ type: string; available: boolean; name: string }>>
  startBackend: (config: BackendConfig) => Promise<{ success: boolean; error?: string }>
  stopBackend: () => Promise<{ success: boolean }>
  getQwen4Status: () => Promise<Qwen4Status>
  startQwen4: () => Promise<{ success: boolean; error?: string }>
  stopQwen4: () => Promise<{ success: boolean }>
  // HuggingFace Models
  getPopularModels: () => Promise<ModelSource[]>
  downloadModel: (url: string, name: string) => Promise<{ success: boolean; path?: string; error?: string }>
  cancelDownload: () => Promise<{ success: boolean }>
  onDownloadProgress: (callback: (progress: DownloadProgress) => void) => () => void
  listDownloadedModels: () => Promise<ModelSource[]>
  deleteModel: (name: string) => Promise<{ success: boolean }>
  selectLocalModel: () => Promise<{ canceled: boolean; path: string | null }>
  getModelsDir: () => Promise<{ path: string }>
  // Terminal
  createTerminal: (id: string, cwd?: string) => Promise<{ success: boolean }>
  writeTerminal: (id: string, data: string) => Promise<{ success: boolean }>
  resizeTerminal: (id: string, cols: number, rows: number) => Promise<{ success: boolean }>
  destroyTerminal: (id: string) => Promise<{ success: boolean }>
  listTerminals: () => Promise<{ terminals: string[] }>
  onTerminalData: (callback: (id: string, data: string) => void) => () => void
  onTerminalExit: (callback: (id: string, code: number) => void) => () => void
  // Conversations
  listConversations: () => Promise<{ conversations: ConversationData[] }>
  createConversation: (id: string, title?: string) => Promise<{ success: boolean; conversation?: ConversationData }>
  updateConversationTitle: (id: string, title: string) => Promise<{ success: boolean }>
  deleteConversation: (id: string) => Promise<{ success: boolean }>
  clearConversationMessages: (id: string) => Promise<{ success: boolean }>
  getConversationMessages: (id: string) => Promise<{ messages: MessageData[] }>
  addConversationMessage: (conversationId: string, message: MessageData) => Promise<{ success: boolean }>
  // Steering
  listSteering: () => Promise<{ success: boolean; documents: SteeringSummary[]; error?: string }>
  getSteering: (id: string) => Promise<{ success: boolean; document?: SteeringDocument; error?: string }>
  createSteering: (title: string) => Promise<{ success: boolean; document?: SteeringDocument; error?: string }>
  saveSteering: (document: SteeringDocument) => Promise<{ success: boolean; document?: SteeringDocument; error?: string }>
  deleteSteering: (id: string) => Promise<{ success: boolean; error?: string }>
  generateDefaultSteering: () => Promise<{ success: boolean; documents: SteeringDocument[]; error?: string }>
  previewSteering: (request: { filePaths?: string[]; prompt?: string }) => Promise<{ success: boolean; context?: SteeringContextResult; error?: string }>
  // MCP
  getMcpConfiguration: () => Promise<{ success: boolean; configuration?: McpConfigurationResult; error?: string }>
  saveMcpWorkspaceConfig: (config: McpConfigFile) => Promise<{ success: boolean; configuration?: McpConfigurationResult; error?: string }>
  createMcpStarterPack: () => Promise<{ success: boolean; configuration?: McpConfigurationResult; error?: string }>
  trustAndConnectMcp: (name: string) => Promise<{ success: boolean; servers: McpServerStatus[]; error?: string }>
  connectMcp: (name: string) => Promise<{ success: boolean; servers: McpServerStatus[]; error?: string }>
  disconnectMcp: (name: string) => Promise<{ success: boolean; servers: McpServerStatus[]; error?: string }>
  // Hooks
  getHooksConfiguration: () => Promise<{ success: boolean; configuration?: HooksConfigurationResult; error?: string }>
  saveHooksWorkspaceConfig: (config: HooksConfigFile) => Promise<{ success: boolean; configuration?: HooksConfigurationResult; error?: string }>
  trustHook: (id: string) => Promise<{ success: boolean; hooks: HookStatus[]; error?: string }>
  testHookEvent: (event: HookEvent) => Promise<{ success: boolean; result?: { allowed: boolean; context: string[]; blockedBy?: string; reason?: string }; hooks: HookStatus[]; error?: string }>
  // Skills and sub-agents
  getAgentExtensions: () => Promise<{ success: boolean; configuration?: AgentExtensionsConfiguration; error?: string }>
  saveWorkspaceSkills: (config: SkillsConfigFile) => Promise<{ success: boolean; configuration?: AgentExtensionsConfiguration; error?: string }>
  saveWorkspaceAgents: (config: SubagentsConfigFile) => Promise<{ success: boolean; configuration?: AgentExtensionsConfiguration; error?: string }>
  trustAgentExtension: (kind: 'skill' | 'subagent', id: string) => Promise<{ success: boolean; configuration?: AgentExtensionsConfiguration; error?: string }>
  previewSkills: (prompt: string, filePaths: string[]) => Promise<{ success: boolean; context?: { content: string; activated: string[] }; error?: string }>
  testSubagent: (id: string, task: string) => Promise<{ success: boolean; data?: unknown; error?: string }>
  exportWorkspaceSetup: () => Promise<{ success: boolean; canceled?: boolean; path?: string; warnings?: string[]; error?: string }>
  importWorkspaceSetup: () => Promise<{ success: boolean; canceled?: boolean; source?: string; error?: string }>
  // Automatic validation
  getValidationConfiguration: () => Promise<{ success: boolean; configuration?: ValidationConfigurationResult; error?: string }>
  saveValidationConfiguration: (config: ValidationConfig) => Promise<{ success: boolean; configuration?: ValidationConfigurationResult; error?: string }>
  trustValidationConfiguration: () => Promise<{ success: boolean; configuration?: ValidationConfigurationResult; error?: string }>
  discoverValidationCommands: () => Promise<{ success: boolean; commands: ValidationCommand[]; error?: string }>
  // Specs
  listSpecs: () => Promise<{ success: boolean; specs: SpecSummary[]; error?: string }>
  getSpec: (id: string) => Promise<{ success: boolean; spec?: SpecData; error?: string }>
  createSpec: (request: { name: string; description: string }) => Promise<{ success: boolean; spec?: SpecData; error?: string }>
  saveSpecDocument: (request: { id: string; type: SpecDocumentType; content: string }) => Promise<{ success: boolean; spec?: SpecData; error?: string }>
  approveSpecDocument: (request: { id: string; type: SpecDocumentType }) => Promise<{ success: boolean; spec?: SpecData; error?: string }>
  generateSpecDocument: (request: { id: string; type: SpecDocumentType }) => Promise<{ success: boolean; spec?: SpecData; error?: string }>
  deleteSpec: (id: string) => Promise<{ success: boolean; error?: string }>
  executeSpecTask: (request: { specId: string; taskId: string }) => Promise<{ success: boolean; paused?: boolean; spec?: SpecData; error?: string }>
  addDiagnosticToActiveSpecTask: (context: string) => Promise<{ success: boolean; spec?: SpecData; error?: string }>
  rollbackSpecTask: (request: { specId: string; taskId: string }) => Promise<{ success: boolean; spec?: SpecData; files: string[]; error?: string }>
  recoverSpec: (request: { specId: string; action: 'restore' | 'keep' }) => Promise<{ success: boolean; spec?: SpecData; files: string[]; error?: string }>
  cancelSpecOperation: () => Promise<{ success: boolean }>
  getPendingSpecConfirmation: () => Promise<{ confirmation: SpecConfirmationRequest | null }>
  respondSpecConfirmation: (requestId: string, approved: boolean) => Promise<{ success: boolean; error?: string }>
  onSpecGenerationToken: (callback: (data: { id: string; type: SpecDocumentType; token: string }) => void) => () => void
  onSpecGenerationStatus: (callback: (data: { id: string; type: SpecDocumentType; status: string; error?: string }) => void) => () => void
  onSpecTaskEvent: (channel: SpecTaskEventChannel, callback: (data: SpecTaskEvent) => void) => () => void
  onSpecConfirmationRequest: (callback: (data: SpecConfirmationRequest) => void) => () => void
  // Agent
  executeAgent: (request: AgentRequest) => Promise<{ success: boolean; error?: string }>
  cancelAgent: () => Promise<{ success: boolean }>
  resetAgent: () => Promise<{ success: boolean }>
  onAgentToolCall: (callback: (data: { toolName: string; args: Record<string, unknown> }) => void) => () => void
  onAgentToolResult: (callback: (data: { toolName: string; result: Record<string, unknown> }) => void) => () => void
  onAgentConfirmationRequest: (callback: (data: { requestId: string; toolName: string; args: Record<string, unknown> }) => void) => () => void
  respondAgentConfirmation: (requestId: string, approved: boolean) => Promise<{ success: boolean; error?: string }>
  onAgentToolOutput: (callback: (data: { toolName: string; chunk: string; stream: 'stdout' | 'stderr' }) => void) => () => void
  onAgentContextSnapshot: (callback: (snapshot: AgentContextSnapshot) => void) => () => void
}

export interface Settings { 
  baseUrl: string
  port: number
  modelName: string
  contextLength: number
  maxTokens: number
  temperature?: number
  topP?: number
  systemPrompt?: string
  routingMode?: 'auto' | 'speed' | 'quality' | 'fixed'
}
export interface ChatRequestOptions {
  systemPrompt?: string
  temperature?: number
  topP?: number
  maxTokens?: number
}
export interface GenerationStatus {
  phase: 'preparing' | 'prompt' | 'generating' | 'tool' | 'continuing' | 'completed' | 'error' | 'idle'
  message: string
  elapsedSeconds: number
  progress?: number
  generatedTokens?: number
}
export interface ModelPerformanceEntry {
  model: string
  task: 'coding' | 'execution' | 'website' | 'writing'
  samples: number
  successes: number
  failures: number
  averageTokensPerSecond: number
  averageDurationSeconds: number
  lastUsedAt: number
}
export interface AppInfo { name: string; version: string; platform: string; arch: string }
export interface UpdateStatus {
  phase: 'idle' | 'checking' | 'available' | 'not-available' | 'downloading' | 'installing' | 'error'
  currentVersion: string
  latestVersion?: string
  progress?: number
  message: string
  releaseUrl?: string
}
export interface WritingSaveRequest {
  title: string
  content: string
  currentPath?: string | null
  saveAs?: boolean
}
export interface EngineStatus { running: boolean; endpoint: string | null; modelName: string | null; modelLoaded: boolean; error: string | null; lastCheck: number | null }
export interface FileInfo { name: string; path: string; type: 'file' | 'directory'; size?: number; modified?: number }
export interface SearchResult { path: string; line: number; column: number; content: string }
export interface BackendConfig {
  type: 'ollama' | 'vllm' | 'llamacpp'
  endpoint: string
  port: number
  modelName: string
  modelPath?: string
  contextLength: number
  maxTokens: number
  gpuLayers?: number
  threads?: number
}
export interface ModelSource { type: string; name: string; path?: string; url?: string; size?: number; downloaded?: boolean }
export interface DownloadProgress { modelId: string; progress: number; downloadedBytes: number; totalBytes: number; status: string; error?: string }
export interface Qwen4Status {
  installed: boolean
  modelReady: boolean
  downloadedBytes: number
  totalBytes: number
  serverRunning: boolean
  modelPath: string
}
export interface ConversationData { id: string; title: string; createdAt: number; updatedAt: number }
export interface MessageData { id: string; conversationId: string; role: 'user' | 'assistant' | 'system'; content: string; timestamp: number }
export interface SpecConfirmationRequest extends SpecTaskEvent {
  requestId: string
  toolName: string
  args: Record<string, unknown>
}
export type SpecTaskEventChannel = 'status' | 'token' | 'toolCall' | 'toolResult' | 'toolOutput'
export interface AgentRequest {
  history: Array<{ role: 'user' | 'assistant'; content: string }>
  editorContext?: {
    activeFile?: { path: string; content: string; isDirty: boolean }
    openFilePaths?: string[]
    attachments?: AgentAttachmentContextInput[]
  }
}

const specTaskEventChannels: Record<SpecTaskEventChannel, string> = {
  status: 'specs:taskStatus',
  token: 'specs:taskToken',
  toolCall: 'specs:taskToolCall',
  toolResult: 'specs:taskToolResult',
  toolOutput: 'specs:taskToolOutput'
}

// Expose API
contextBridge.exposeInMainWorld('iuman', {
  // Settings
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (s: Settings) => ipcRenderer.invoke('settings:save', s),
  getAppInfo: () => ipcRenderer.invoke('app:info'),
  getUpdateStatus: () => ipcRenderer.invoke('updates:status'),
  checkForUpdates: () => ipcRenderer.invoke('updates:check'),
  installUpdate: () => ipcRenderer.invoke('updates:install'),
  onUpdateStatus: (cb: (status: UpdateStatus) => void) => {
    const handler = (_event: unknown, status: UpdateStatus) => cb(status)
    ipcRenderer.on('updates:statusChanged', handler)
    return () => ipcRenderer.removeListener('updates:statusChanged', handler)
  },
  
  // Workspace
  openWorkspace: () => ipcRenderer.invoke('dialog:openWorkspace'),
  saveWritingDocument: (request: WritingSaveRequest) => ipcRenderer.invoke('writing:save', request),
  getWorkspace: () => ipcRenderer.invoke('workspace:get'),
  setWorkspace: (path: string) => ipcRenderer.invoke('workspace:set', path),
  
  // Engine
  getEngineStatus: () => ipcRenderer.invoke('engine:status'),
  sendChat: (m: Array<{ role: string; content: string }>, options?: ChatRequestOptions) => ipcRenderer.invoke('chat:send', m, options),
  generateWebsite: (prompt: string) => ipcRenderer.invoke('codegen:website', prompt),
  cancelGeneration: () => ipcRenderer.invoke('generation:cancel'),
  sendWritingRequest: (m: Array<{ role: string; content: string }>, options?: ChatRequestOptions) => ipcRenderer.invoke('writing:generate', m, options),
  onWritingToken: (cb: (token: string) => void) => {
    const handler = (_event: unknown, token: string) => cb(token)
    ipcRenderer.on('writing:token', handler)
    return () => ipcRenderer.removeListener('writing:token', handler)
  },
  onWritingComplete: (cb: () => void) => {
    const handler = () => cb()
    ipcRenderer.on('writing:complete', handler)
    return () => ipcRenderer.removeListener('writing:complete', handler)
  },
  onWritingError: (cb: (error: string) => void) => {
    const handler = (_event: unknown, error: string) => cb(error)
    ipcRenderer.on('writing:error', handler)
    return () => ipcRenderer.removeListener('writing:error', handler)
  },
  listModels: () => ipcRenderer.invoke('engine:listModels'),
  getRoutingStats: () => ipcRenderer.invoke('routing:stats'),
  onChatToken: (cb: (t: string) => void) => {
    const h = (_e: unknown, t: string) => cb(t)
    ipcRenderer.on('chat:token', h)
    return () => ipcRenderer.removeListener('chat:token', h)
  },
  onChatComplete: (cb: () => void) => {
    ipcRenderer.on('chat:complete', cb)
    return () => ipcRenderer.removeAllListeners('chat:complete')
  },
  onChatError: (cb: (e: string) => void) => {
    const h = (_e: unknown, e: string) => cb(e)
    ipcRenderer.on('chat:error', h)
    return () => ipcRenderer.removeListener('chat:error', h)
  },
  onGenerationMetrics: (cb: (data: { tokensPerSecond: number }) => void) => {
    const h = (_e: unknown, data: { tokensPerSecond: number }) => cb(data)
    ipcRenderer.on('engine:metrics', h)
    return () => ipcRenderer.removeListener('engine:metrics', h)
  },
  onGenerationStatus: (cb: (data: GenerationStatus) => void) => {
    const h = (_e: unknown, data: GenerationStatus) => cb(data)
    ipcRenderer.on('generation:status', h)
    return () => ipcRenderer.removeListener('generation:status', h)
  },
  
  // File System
  listDirectory: (path?: string) => ipcRenderer.invoke('fs:listDirectory', path),
  readFile: (path: string) => ipcRenderer.invoke('fs:readFile', path),
  writeFile: (path: string, content: string) => ipcRenderer.invoke('fs:writeFile', path, content),
  searchCode: (query: string, path?: string) => ipcRenderer.invoke('fs:searchCode', query, path),
  applyFileChanges: (request: { label?: string; changes: Array<{ path: string; content: string }> }) => ipcRenderer.invoke('files:applyChanges', request),
  getLatestCheckpoint: () => ipcRenderer.invoke('checkpoints:latest'),
  undoLastCheckpoint: () => ipcRenderer.invoke('checkpoints:undoLast'),

  // Coding attachments
  selectCodingAttachments: () => ipcRenderer.invoke('attachments:select'),
  processClipboardImage: (request: { name?: string; mimeType: string; dataBase64: string }) => ipcRenderer.invoke('attachments:clipboardImage', request),
  persistConversationAttachments: (conversationId: string, attachments: CodingAttachment[]) => ipcRenderer.invoke('attachments:persistConversation', conversationId, attachments),
  listConversationAttachments: (conversationId: string) => ipcRenderer.invoke('attachments:listConversation', conversationId),
  deleteConversationAttachment: (conversationId: string, attachmentId: string) => ipcRenderer.invoke('attachments:deleteConversation', conversationId, attachmentId),
  analyzeCodingImages: (prompt: string, attachments: CodingAttachment[]) => ipcRenderer.invoke('attachments:analyzeImages', prompt, attachments),
  // Git
  getGitStatus: () => ipcRenderer.invoke('git:status'),
  getGitDiff: (path?: string, staged?: boolean) => ipcRenderer.invoke('git:diff', path, staged),
  stageGitFiles: (paths: string[]) => ipcRenderer.invoke('git:stage', paths),
  unstageGitFiles: (paths: string[]) => ipcRenderer.invoke('git:unstage', paths),
  commitGitChanges: (message: string) => ipcRenderer.invoke('git:commit', message),
  createGitBranch: (name: string) => ipcRenderer.invoke('git:createBranch', name),
  checkoutGitBranch: (name: string) => ipcRenderer.invoke('git:checkoutBranch', name),
  pushGitBranch: () => ipcRenderer.invoke('git:push'),
  pullGitBranch: () => ipcRenderer.invoke('git:pull'),
  discardGitFile: (path: string) => ipcRenderer.invoke('git:discard', path),
  // Diagnostics
  getDiagnostics: () => ipcRenderer.invoke('diagnostics:get'),
  runDiagnostics: (mode: 'problems' | 'tests' | 'build') => ipcRenderer.invoke('diagnostics:run', mode),
  cancelDiagnostics: () => ipcRenderer.invoke('diagnostics:cancel'),
  onDiagnosticsProgress: (cb: (data: { mode: string; message: string }) => void) => {
    const handler = (_event: unknown, data: { mode: string; message: string }) => cb(data)
    ipcRenderer.on('diagnostics:progress', handler)
    return () => ipcRenderer.removeListener('diagnostics:progress', handler)
  },
  // Local semantic index
  getIndexStatus: () => ipcRenderer.invoke('indexing:status'),
  refreshSemanticIndex: (force?: boolean) => ipcRenderer.invoke('indexing:refresh', force),
  semanticSearch: (query: string, limit?: number) => ipcRenderer.invoke('indexing:search', query, limit),
  onIndexStatus: (cb: (status: IndexStatus) => void) => {
    const handler = (_event: unknown, status: IndexStatus) => cb(status)
    ipcRenderer.on('indexing:status', handler)
    return () => ipcRenderer.removeListener('indexing:status', handler)
  },

  // Shell
  runCommand: (cmd: string, timeout?: number) => ipcRenderer.invoke('shell:runCommand', cmd, timeout),
  openExternal: (url: string) => ipcRenderer.invoke('shell:openExternal', url),
  
  // Backend Management
  detectBackends: () => ipcRenderer.invoke('backend:detect'),
  startBackend: (config: BackendConfig) => ipcRenderer.invoke('backend:start', config),
  stopBackend: () => ipcRenderer.invoke('backend:stop'),
  getQwen4Status: () => ipcRenderer.invoke('qwen4:status'),
  startQwen4: () => ipcRenderer.invoke('qwen4:start'),
  stopQwen4: () => ipcRenderer.invoke('qwen4:stop'),
  
  // HuggingFace Models
  getPopularModels: () => ipcRenderer.invoke('models:popular'),
  downloadModel: (url: string, name: string) => ipcRenderer.invoke('models:download', url, name),
  cancelDownload: () => ipcRenderer.invoke('models:cancelDownload'),
  onDownloadProgress: (cb: (p: DownloadProgress) => void) => {
    const h = (_e: unknown, p: DownloadProgress) => cb(p)
    ipcRenderer.on('models:downloadProgress', h)
    return () => ipcRenderer.removeListener('models:downloadProgress', h)
  },
  listDownloadedModels: () => ipcRenderer.invoke('models:list'),
  deleteModel: (name: string) => ipcRenderer.invoke('models:delete', name),
  selectLocalModel: () => ipcRenderer.invoke('models:selectLocal'),
  getModelsDir: () => ipcRenderer.invoke('models:getDir'),
  // Terminal
  createTerminal: (id: string, cwd?: string) => ipcRenderer.invoke('terminal:create', id, cwd),
  writeTerminal: (id: string, data: string) => ipcRenderer.invoke('terminal:write', id, data),
  resizeTerminal: (id: string, cols: number, rows: number) => ipcRenderer.invoke('terminal:resize', id, cols, rows),
  destroyTerminal: (id: string) => ipcRenderer.invoke('terminal:destroy', id),
  listTerminals: () => ipcRenderer.invoke('terminal:list'),
  onTerminalData: (cb: (id: string, data: string) => void) => {
    const h = (_e: unknown, id: string, data: string) => cb(id, data)
    ipcRenderer.on('terminal:data', h)
    return () => ipcRenderer.removeListener('terminal:data', h)
  },
  onTerminalExit: (cb: (id: string, code: number) => void) => {
    const h = (_e: unknown, id: string, code: number) => cb(id, code)
    ipcRenderer.on('terminal:exit', h)
    return () => ipcRenderer.removeListener('terminal:exit', h)
  },
  // Conversations
  listConversations: () => ipcRenderer.invoke('conversations:list'),
  createConversation: (id: string, title?: string) => ipcRenderer.invoke('conversations:create', id, title),
  updateConversationTitle: (id: string, title: string) => ipcRenderer.invoke('conversations:updateTitle', id, title),
  deleteConversation: (id: string) => ipcRenderer.invoke('conversations:delete', id),
  clearConversationMessages: (id: string) => ipcRenderer.invoke('conversations:clearMessages', id),
  getConversationMessages: (id: string) => ipcRenderer.invoke('conversations:getMessages', id),
  addConversationMessage: (conversationId: string, message: MessageData) => ipcRenderer.invoke('conversations:addMessage', conversationId, message),
  // Steering
  listSteering: () => ipcRenderer.invoke('steering:list'),
  getSteering: (id: string) => ipcRenderer.invoke('steering:get', id),
  createSteering: (title: string) => ipcRenderer.invoke('steering:create', title),
  saveSteering: (document: SteeringDocument) => ipcRenderer.invoke('steering:save', document),
  deleteSteering: (id: string) => ipcRenderer.invoke('steering:delete', id),
  generateDefaultSteering: () => ipcRenderer.invoke('steering:generateDefaults'),
  previewSteering: (request: { filePaths?: string[]; prompt?: string }) => ipcRenderer.invoke('steering:preview', request),
  // MCP
  getMcpConfiguration: () => ipcRenderer.invoke('mcp:getConfiguration'),
  saveMcpWorkspaceConfig: (config: McpConfigFile) => ipcRenderer.invoke('mcp:saveWorkspaceConfig', config),
  createMcpStarterPack: () => ipcRenderer.invoke('mcp:createStarterPack'),
  trustAndConnectMcp: (name: string) => ipcRenderer.invoke('mcp:trustAndConnect', name),
  connectMcp: (name: string) => ipcRenderer.invoke('mcp:connect', name),
  disconnectMcp: (name: string) => ipcRenderer.invoke('mcp:disconnect', name),
  // Hooks
  getHooksConfiguration: () => ipcRenderer.invoke('hooks:getConfiguration'),
  saveHooksWorkspaceConfig: (config: HooksConfigFile) => ipcRenderer.invoke('hooks:saveWorkspaceConfig', config),
  trustHook: (id: string) => ipcRenderer.invoke('hooks:trust', id),
  testHookEvent: (event: HookEvent) => ipcRenderer.invoke('hooks:test', event),
  // Skills and sub-agents
  getAgentExtensions: () => ipcRenderer.invoke('extensions:getConfiguration'),
  saveWorkspaceSkills: (config: SkillsConfigFile) => ipcRenderer.invoke('extensions:saveSkills', config),
  saveWorkspaceAgents: (config: SubagentsConfigFile) => ipcRenderer.invoke('extensions:saveAgents', config),
  trustAgentExtension: (kind: 'skill' | 'subagent', id: string) => ipcRenderer.invoke('extensions:trust', kind, id),
  previewSkills: (prompt: string, filePaths: string[]) => ipcRenderer.invoke('extensions:previewSkills', prompt, filePaths),
  testSubagent: (id: string, task: string) => ipcRenderer.invoke('extensions:testAgent', id, task),
  exportWorkspaceSetup: () => ipcRenderer.invoke('extensions:exportBundle'),
  importWorkspaceSetup: () => ipcRenderer.invoke('extensions:importBundle'),
  // Automatic validation
  getValidationConfiguration: () => ipcRenderer.invoke('validation:getConfiguration'),
  saveValidationConfiguration: (config: ValidationConfig) => ipcRenderer.invoke('validation:saveConfiguration', config),
  trustValidationConfiguration: () => ipcRenderer.invoke('validation:trust'),
  discoverValidationCommands: () => ipcRenderer.invoke('validation:discoverCommands'),
  // Specs
  listSpecs: () => ipcRenderer.invoke('specs:list'),
  getSpec: (id: string) => ipcRenderer.invoke('specs:get', id),
  createSpec: (request: { name: string; description: string }) => ipcRenderer.invoke('specs:create', request),
  saveSpecDocument: (request: { id: string; type: SpecDocumentType; content: string }) => ipcRenderer.invoke('specs:saveDocument', request),
  approveSpecDocument: (request: { id: string; type: SpecDocumentType }) => ipcRenderer.invoke('specs:approve', request),
  generateSpecDocument: (request: { id: string; type: SpecDocumentType }) => ipcRenderer.invoke('specs:generate', request),
  deleteSpec: (id: string) => ipcRenderer.invoke('specs:delete', id),
  executeSpecTask: (request: { specId: string; taskId: string }) => ipcRenderer.invoke('specs:executeTask', request),
  addDiagnosticToActiveSpecTask: (context: string) => ipcRenderer.invoke('specs:addDiagnosticToActiveTask', context),
  rollbackSpecTask: (request: { specId: string; taskId: string }) => ipcRenderer.invoke('specs:rollbackTask', request),
  recoverSpec: (request: { specId: string; action: 'restore' | 'keep' }) => ipcRenderer.invoke('specs:recover', request),
  cancelSpecOperation: () => ipcRenderer.invoke('specs:cancel'),
  getPendingSpecConfirmation: () => ipcRenderer.invoke('specs:pendingConfirmation'),
  respondSpecConfirmation: (requestId: string, approved: boolean) => ipcRenderer.invoke('specs:confirmationResponse', requestId, approved),
  onSpecGenerationToken: (cb: (data: { id: string; type: SpecDocumentType; token: string }) => void) => {
    const handler = (_event: unknown, data: { id: string; type: SpecDocumentType; token: string }) => cb(data)
    ipcRenderer.on('specs:generationToken', handler)
    return () => ipcRenderer.removeListener('specs:generationToken', handler)
  },
  onSpecGenerationStatus: (cb: (data: { id: string; type: SpecDocumentType; status: string; error?: string }) => void) => {
    const handler = (_event: unknown, data: { id: string; type: SpecDocumentType; status: string; error?: string }) => cb(data)
    ipcRenderer.on('specs:generationStatus', handler)
    return () => ipcRenderer.removeListener('specs:generationStatus', handler)
  },
  onSpecTaskEvent: (channel: SpecTaskEventChannel, cb: (data: SpecTaskEvent) => void) => {
    const handler = (_event: unknown, data: SpecTaskEvent) => cb(data)
    ipcRenderer.on(specTaskEventChannels[channel], handler)
    return () => ipcRenderer.removeListener(specTaskEventChannels[channel], handler)
  },
  onSpecConfirmationRequest: (cb: (data: SpecConfirmationRequest) => void) => {
    const handler = (_event: unknown, data: SpecConfirmationRequest) => cb(data)
    ipcRenderer.on('specs:confirmationRequest', handler)
    return () => ipcRenderer.removeListener('specs:confirmationRequest', handler)
  },
  // Agent
  executeAgent: (request: AgentRequest) => ipcRenderer.invoke('agent:execute', request),
  cancelAgent: () => ipcRenderer.invoke('agent:cancel'),
  resetAgent: () => ipcRenderer.invoke('agent:reset'),
  onAgentToolCall: (cb: (data: { toolName: string; args: Record<string, unknown> }) => void) => {
    const h = (_e: unknown, data: { toolName: string; args: Record<string, unknown> }) => cb(data)
    ipcRenderer.on('agent:toolCall', h)
    return () => ipcRenderer.removeListener('agent:toolCall', h)
  },
  onAgentToolResult: (cb: (data: { toolName: string; result: Record<string, unknown> }) => void) => {
    const h = (_e: unknown, data: { toolName: string; result: Record<string, unknown> }) => cb(data)
    ipcRenderer.on('agent:toolResult', h)
    return () => ipcRenderer.removeListener('agent:toolResult', h)
  },
  onAgentConfirmationRequest: (cb: (data: { requestId: string; toolName: string; args: Record<string, unknown> }) => void) => {
    const h = (_e: unknown, data: { requestId: string; toolName: string; args: Record<string, unknown> }) => cb(data)
    ipcRenderer.on('agent:confirmationRequest', h)
    return () => ipcRenderer.removeListener('agent:confirmationRequest', h)
  },
  respondAgentConfirmation: (requestId: string, approved: boolean) => ipcRenderer.invoke('agent:confirmationResponse', requestId, approved),
  onAgentToolOutput: (cb: (data: { toolName: string; chunk: string; stream: 'stdout' | 'stderr' }) => void) => {
    const h = (_e: unknown, data: { toolName: string; chunk: string; stream: 'stdout' | 'stderr' }) => cb(data)
    ipcRenderer.on('agent:toolOutput', h)
    return () => ipcRenderer.removeListener('agent:toolOutput', h)
  },
  onAgentContextSnapshot: (cb: (snapshot: AgentContextSnapshot) => void) => {
    const h = (_e: unknown, snapshot: AgentContextSnapshot) => cb(snapshot)
    ipcRenderer.on('agent:contextSnapshot', h)
    return () => ipcRenderer.removeListener('agent:contextSnapshot', h)
  }
} satisfies IUMANAPI)
