import { useAppStore, type ChatMessage } from '../../store'
import { CodeEditor } from '../editor/CodeEditor'
import { BrowserPanel } from './BrowserPanel'
import { WritingPanel } from './WritingPanel'
import { SpecsPanel } from './SpecsPanel'
import { useState, useEffect, useCallback, useRef, type ClipboardEvent } from 'react'
import { DiffReviewDialog, ConfirmationDialog } from '../dialogs/ReviewDialogs'
import type { CodingAttachment } from '@shared/workspace'
import type { AgentAttachmentContextInput, AgentContextSnapshot } from '@shared/context'

/**
 * Pannello centrale: cambia contenuto in base alla modalità
 */
export function PanelCenter(): JSX.Element {
  const { mode } = useAppStore()

  switch (mode) {
    case 'browser':
      return <BrowserPanel />
    case 'writing':
      return <WritingPanel />
    case 'specs':
      return <SpecsPanel />
    case 'coding':
    default:
      return <CodingPanel />
  }
}

/**
 * Modalità Coding: Editor + Chat
 */
function CodingPanel(): JSX.Element {
  const { openFiles, activeFilePath, editorLocation, closeFile, setActiveFile, updateFileContent, engineStatus, workspacePath } = useAppStore()

  const activeFile = openFiles.find(f => f.path === activeFilePath)
  const hasOpenFiles = openFiles.length > 0

  const handleSaveActiveFile = useCallback(async (): Promise<void> => {
    const file = useAppStore.getState().openFiles.find(f => f.path === useAppStore.getState().activeFilePath)
    if (!file || !file.isDirty) return
    const result = await window.iuman.writeFile(file.path, file.content)
    if (result.success) {
      useAppStore.getState().markFileDirty(file.path, false)
    }
  }, [])

  // Scorciatoia Cmd/Ctrl+S per salvare il file attivo nell'editor
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent): void => {
      const isSaveShortcut = (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's'
      if (isSaveShortcut) {
        e.preventDefault()
        handleSaveActiveFile()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [handleSaveActiveFile])

  return (
    <div className="flex flex-col h-full bg-lg-bg">
      {/* Tab bar per file aperti */}
      {hasOpenFiles && (
        <div className="flex items-center bg-lg-surface border-b border-lg-border overflow-x-auto flex-shrink-0">
          {openFiles.map((file) => (
            <div
              key={file.path}
              className={`flex items-center gap-1.5 px-3 py-2 border-r border-lg-border cursor-pointer group min-w-0 ${
                activeFilePath === file.path
                  ? 'bg-lg-bg text-lg-text'
                  : 'text-lg-text-dim hover:text-lg-text hover:bg-lg-surface2'
              }`}
              onClick={() => setActiveFile(file.path)}
            >
              <span className="text-xs truncate max-w-[120px]">{file.name}</span>
              {file.isDirty && <span className="text-xs text-lg-warning">●</span>}
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  closeFile(file.path)
                }}
                className="text-lg-text-dim hover:text-lg-text opacity-0 group-hover:opacity-100 ml-1"
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Editor (se ci sono file aperti) */}
      {hasOpenFiles && activeFile && (
        <div className="h-[50%] min-h-[200px] border-b border-lg-border relative">
          <CodeEditor
            filePath={activeFile.path}
            content={activeFile.content}
            onChange={(content) => updateFileContent(activeFile.path, content)}
            revealLocation={editorLocation?.path === activeFile.path ? editorLocation : null}
          />
          {/* Toolbar editor */}
          <div className="absolute top-2 right-2 flex items-center gap-2">
            <button
              onClick={handleSaveActiveFile}
              disabled={!activeFile.isDirty}
              title={activeFile.isDirty ? 'Save (Cmd/Ctrl+S)' : 'No changes to save'}
              className="px-2 py-1 bg-lg-accent disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs rounded hover:bg-lg-accent-hover"
            >
              💾 Save
            </button>
          </div>
        </div>
      )}

      {/* Chat */}
      <div className={`flex-1 min-h-[200px] ${hasOpenFiles ? '' : 'flex-1'}`}>
        <ChatPanel activeFile={activeFile} />
      </div>
    </div>
  )
}

/**
 * Chat Panel con supporto multi-turn
 */
function ChatPanel({ activeFile }: { activeFile?: { path: string; name: string; content: string; isDirty: boolean } }): JSX.Element {
  const {
    refreshFileTree,
    workspacePath,
    showToast,
    generationStatus,
    engineStatus,
    conversations,
    activeConversationId,
    loadConversations,
    createConversation,
    deleteConversation,
    clearConversationMessages,
    setActiveConversation,
    addMessage,
    conversationsLoaded
  } = useAppStore()

  const [input, setInput] = useState(() => localStorage.getItem('iuman-chat-draft') || '')
  const [isLoading, setIsLoading] = useState(false)
  const [streamingContent, setStreamingContent] = useState('')
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [showSidebar, setShowSidebar] = useState(() => localStorage.getItem('iuman-chat-sidebar') === 'open')
  const [toolCalls, setToolCalls] = useState<Array<{ name: string; args: Record<string, unknown>; status: 'pending' | 'running' | 'done' | 'error'; result?: unknown; output?: string }>>([])
  const [pendingConfirmation, setPendingConfirmation] = useState<{ requestId: string; toolName: string; args: Record<string, unknown> } | null>(null)
  const [pendingGeneratedChanges, setPendingGeneratedChanges] = useState<Array<{ path: string; content: string; originalContent: string }> | null>(null)
  const [attachments, setAttachments] = useState<CodingAttachment[]>([])
  const [conversationAttachments, setConversationAttachments] = useState<CodingAttachment[]>([])
  const [isLoadingConversationAttachments, setIsLoadingConversationAttachments] = useState(false)
  const [isProcessingAttachments, setIsProcessingAttachments] = useState(false)
  const [contextSnapshot, setContextSnapshot] = useState<AgentContextSnapshot | null>(null)
  const [showContextInspector, setShowContextInspector] = useState(false)
  const [pendingAutoSend, setPendingAutoSend] = useState(false)
  const messagesEndRef = useRef<HTMLDivElement>(null)
  // Ref sempre aggiornato sincronicamente: evita che onChatComplete legga
  // un valore "stale" di streamingContent quando chat:token e chat:complete
  // arrivano molto ravvicinati (es. quando il contenuto viene inviato in un
  // unico blocco invece che token per token).
  const streamingContentRef = useRef('')

  // Trova la conversazione attiva
  const activeConversation = conversations.find(c => c.id === activeConversationId)

  // Carica conversazioni all'avvio
  useEffect(() => {
    if (!conversationsLoaded) {
      loadConversations()
    }
  }, [conversationsLoaded, loadConversations])

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [activeConversation?.messages, streamingContent, toolCalls])

  useEffect(() => {
    localStorage.setItem('iuman-chat-draft', input)
  }, [input])

  useEffect(() => {
    localStorage.setItem('iuman-chat-sidebar', showSidebar ? 'open' : 'closed')
  }, [showSidebar])

  useEffect(() => {
    let cancelled = false
    setAttachments([])
    setConversationAttachments([])
    setContextSnapshot(null)
    setShowContextInspector(false)
    if (!activeConversationId) return () => { cancelled = true }
    setIsLoadingConversationAttachments(true)
    void window.iuman.listConversationAttachments(activeConversationId).then(result => {
      if (cancelled) return
      if (result.success) setConversationAttachments(result.attachments)
      else showToast(result.error || 'Unable to load conversation attachments.', 'error')
    }).finally(() => {
      if (!cancelled) setIsLoadingConversationAttachments(false)
    })
    return () => { cancelled = true }
  }, [activeConversationId, showToast])

  useEffect(() => {
    const unsubToken = window.iuman.onChatToken((token) => {
      streamingContentRef.current += token
      setStreamingContent(streamingContentRef.current)
    })

    const unsubComplete = window.iuman.onChatComplete(async () => {
      const prev = streamingContentRef.current
      streamingContentRef.current = ''
      setStreamingContent('')
      setToolCalls([]) // Reset tool calls

      if (prev && activeConversationId) {
        // Salva il messaggio assistant nella conversazione
        await addMessage(activeConversationId, {
          id: crypto.randomUUID(),
          role: 'assistant',
          content: prev,
          timestamp: Date.now()
        })

        const commands = parseCommands(prev)
        const writableCommands = commands.filter(command =>
          (command.type === 'create_file' || command.type === 'edit_file') && command.path && command.content
        ) as Array<ParsedCommand & { path: string; content: string }>

        if (writableCommands.length > 0) {
          const proposed = (await Promise.all(writableCommands.map(async command => {
            const original = await window.iuman.readFile(command.path)
            return {
              path: command.path,
              content: command.content,
              originalContent: original.success && original.data ? original.data.content : ''
            }
          }))).filter(change => change.content !== change.originalContent)
          if (proposed.length > 0) {
            setPendingGeneratedChanges(proposed)
          }
        }

        // Read-only open commands can still be applied immediately.
        for (const cmd of commands) {
          if (cmd.type === 'open_file' && cmd.path) {
            const result = await window.iuman.readFile(cmd.path)
            if (result.success && result.data) {
              useAppStore.getState().openFile({
                path: cmd.path,
                name: cmd.path.split('/').pop() || cmd.path,
                content: result.data.content,
                isDirty: false
              })
            }
          }
        }
      }
      setIsLoading(false)
    })

    const unsubError = window.iuman.onChatError((message) => {
      streamingContentRef.current = '';
      setStreamingContent('');
      setIsLoading(false);
      setToolCalls([])
      showToast(message || 'The task was not completed.', 'error')
    })

    // Listener per tool calls
    const unsubToolCall = window.iuman.onAgentToolCall?.(({ toolName, args }) => {
      setToolCalls(prev => [...prev, { name: toolName, args, status: 'running' }])
    })

    const unsubToolResult = window.iuman.onAgentToolResult?.(({ toolName, result }) => {
      setToolCalls(prev => prev.map(tc =>
        tc.name === toolName ? { ...tc, status: 'done', result } : tc
      ))

      // Refresh del file tree se il tool ha modificato file
      if ((['write_file', 'finalize_attachment_export', 'run_command', 'create_project'].includes(toolName) || toolName.startsWith('mcp__')) && (result as { success?: boolean })?.success) {
        refreshFileTree()
      }
    })

    // The agent requests approval before critical operations. For writes,
    // load the current file so the dialog can show an actual diff.
    const unsubConfirmation = window.iuman.onAgentConfirmationRequest?.(async ({ requestId, toolName, args }) => {
      let enrichedArgs = args
      if ((toolName === 'write_file' || toolName === 'finalize_attachment_export') && typeof args.path === 'string') {
        const original = await window.iuman.readFile(args.path)
        enrichedArgs = {
          ...args,
          originalContent: original.success && original.data ? original.data.content : ''
        }
      }
      setPendingConfirmation({ requestId, toolName, args: enrichedArgs })
    })

    // Output live di run_command mentre il comando è ancora in esecuzione
    const unsubToolOutput = window.iuman.onAgentToolOutput?.(({ toolName, chunk }) => {
      setToolCalls(prev => prev.map(tc =>
        tc.name === toolName && tc.status === 'running'
          ? { ...tc, output: (tc.output || '') + chunk }
          : tc
      ))
    })

    const unsubContextSnapshot = window.iuman.onAgentContextSnapshot?.((snapshot) => {
      setContextSnapshot(snapshot)
    })

    return () => {
      unsubToken();
      unsubComplete();
      unsubError();
      unsubToolCall?.();
      unsubToolResult?.();
      unsubConfirmation?.();
      unsubToolOutput?.()
      unsubContextSnapshot?.()
    }
  }, [activeConversationId, addMessage, refreshFileTree, showToast])

  const handleConfirmationResponse = useCallback(async (approved: boolean) => {
    if (!pendingConfirmation) return
    await window.iuman.respondAgentConfirmation(pendingConfirmation.requestId, approved)
    setPendingConfirmation(null)
  }, [pendingConfirmation])

  const handleApplyGeneratedChanges = useCallback(async (): Promise<void> => {
    if (!pendingGeneratedChanges) return
    const result = await window.iuman.applyFileChanges({
      label: 'Generated files',
      changes: pendingGeneratedChanges.map(change => ({ path: change.path, content: change.content }))
    })
    if (!result.success) {
      showToast(result.error || 'Unable to apply generated files', 'error')
      return
    }

    for (const change of pendingGeneratedChanges) {
      useAppStore.getState().openFile({
        path: change.path,
        name: change.path.split('/').pop() || change.path,
        content: change.content,
        isDirty: false
      })
      if (useAppStore.getState().activeFilePath === change.path) {
        useAppStore.getState().updateFileContent(change.path, change.content)
        useAppStore.getState().markFileDirty(change.path, false)
      }
    }
    refreshFileTree()
    showToast(`Applied ${result.files.length} file${result.files.length === 1 ? '' : 's'} with checkpoint`, 'success')
    setPendingGeneratedChanges(null)
  }, [pendingGeneratedChanges, refreshFileTree, showToast])

  const addAttachments = useCallback((items: CodingAttachment[]) => {
    setAttachments(current => {
      const merged = [...current]
      for (const item of items) if (!merged.some(existing => existing.id === item.id)) merged.push(item)
      return merged.slice(0, 10)
    })
  }, [])

  const handleDeleteConversationAttachment = useCallback(async (attachmentId: string): Promise<void> => {
    if (!activeConversationId) return
    const result = await window.iuman.deleteConversationAttachment(activeConversationId, attachmentId)
    if (!result.success) {
      showToast(result.error || 'Unable to delete the conversation attachment.', 'error')
      return
    }
    setConversationAttachments(result.attachments)
    setAttachments(current => current.filter(item => item.id !== attachmentId))
  }, [activeConversationId, showToast])

  const handleSelectAttachments = useCallback(async (): Promise<void> => {
    setIsProcessingAttachments(true)
    try {
      const result = await window.iuman.selectCodingAttachments()
      if (!result.success) showToast(result.error || 'Unable to attach files.', 'error')
      else addAttachments(result.attachments)
    } finally { setIsProcessingAttachments(false) }
  }, [addAttachments, showToast])

  const handlePaste = useCallback(async (event: ClipboardEvent<HTMLTextAreaElement>): Promise<void> => {
    const imageFiles = Array.from(event.clipboardData.files).filter(file => file.type.startsWith('image/'))
    if (imageFiles.length === 0) return
    event.preventDefault()
    setIsProcessingAttachments(true)
    try {
      const processed: CodingAttachment[] = []
      for (const file of imageFiles.slice(0, 4)) {
        const dataBase64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader()
          reader.onerror = () => reject(reader.error)
          reader.onload = () => resolve(String(reader.result).split(',')[1] || '')
          reader.readAsDataURL(file)
        })
        const result = await window.iuman.processClipboardImage({
          name: file.name || `screenshot-${Date.now()}.png`,
          mimeType: file.type || 'image/png',
          dataBase64
        })
        if (!result.success || !result.attachment) throw new Error(result.error || 'Unable to process pasted image')
        processed.push(result.attachment)
      }
      addAttachments(processed)
      showToast(`Attached ${processed.length} pasted image${processed.length === 1 ? '' : 's'}.`, 'success')
    } catch (error) {
      showToast((error as Error).message, 'error')
    } finally { setIsProcessingAttachments(false) }
  }, [addAttachments, showToast])

  const handleSend = useCallback(async (): Promise<void> => {
    if ((!input.trim() && attachments.length === 0) || isLoading || isProcessingAttachments) return
    if (!workspacePath) {
      showToast('Open a folder in the left file tree before starting a Coding task.', 'warning')
      return
    }
    if (!engineStatus.running || !engineStatus.modelLoaded) return

    // Crea una nuova conversazione se non ce n'è una attiva
    let conversationId = activeConversationId
    if (!conversationId) {
      conversationId = await createConversation()
    }

    const userPrompt = input.trim() || 'Analyze the attached files and explain the relevant findings.'
    const attachedNames = attachments.map(attachment => attachment.name)
    const userMessage: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: attachedNames.length > 0 ? `${userPrompt}\n\n📎 ${attachedNames.join(', ')}` : userPrompt,
      timestamp: Date.now()
    }

    // Se la richiesta fa esplicito riferimento al file attivo ma nessun
    // file è aperto in Monaco, rispondiamo in modo deterministico invece
    // di lasciare che un modello piccolo inventi che sia una directory.
    const referencesActiveFile = /\b(file attivo|file corrente|questo file|active file|current file|this file)\b/i.test(userMessage.content)
    const currentEditorState = useAppStore.getState()
    const currentEditorFile = currentEditorState.openFiles.find(f => f.path === currentEditorState.activeFilePath)
    if (referencesActiveFile && !currentEditorFile) {
      await addMessage(conversationId, userMessage)
      await addMessage(conversationId, {
        id: crypto.randomUUID(),
        role: 'assistant',
        content: 'No file is open in the editor. Select a file from the left file tree to open it in Monaco, then try again.',
        timestamp: Date.now()
      })
      setInput('')
      return
    }

    // Aggiungi il messaggio utente alla conversazione
    await addMessage(conversationId, userMessage)
    const submittedAttachments = [...attachments]
    setInput('')
    setAttachments([])
    setIsLoading(true)
    streamingContentRef.current = ''
    setStreamingContent('')

    try {
      if (submittedAttachments.length > 0) {
        const persisted = await window.iuman.persistConversationAttachments(conversationId, submittedAttachments)
        if (persisted.success) setConversationAttachments(persisted.attachments)
        else showToast(persisted.error || 'Attachments are available for this task but could not be saved for reuse.', 'warning')
      }

      let attachmentContext = ''
      const attachmentContextDetails: AgentAttachmentContextInput[] = submittedAttachments.map(attachment => {
        const pageMatch = attachment.context.match(/--- PDF PAGE \d+ OF (\d+) ---/)
        return {
          id: attachment.id,
          name: attachment.name,
          kind: attachment.kind,
          pageCount: pageMatch ? Number(pageMatch[1]) : null,
          totalCharacters: attachment.context.length,
          includedCharacters: 0,
          truncated: false
        }
      })
      if (submittedAttachments.length > 0) {
        const sections: Array<{ content: string; attachmentIds: string[] }> = submittedAttachments
          .filter(attachment => attachment.kind !== 'image')
          .map(attachment => ({
            content: `[Attachment ID: ${attachment.id} | ${attachment.name} | ${attachment.kind}]\n${attachment.context}`,
            attachmentIds: [attachment.id]
          }))
        const imageAttachments = submittedAttachments.filter(attachment => attachment.kind === 'image')
        const imageResult = await window.iuman.analyzeCodingImages(userPrompt, submittedAttachments)
        if (!imageResult.success && imageAttachments.length > 0) {
          throw new Error(imageResult.error || 'Unable to analyze image attachment')
        }
        if (imageResult.context) sections.push({ content: imageResult.context, attachmentIds: imageAttachments.map(attachment => attachment.id) })
        let used = 0
        const visibleSections: string[] = []
        for (const section of sections) {
          const remaining = 16000 - used
          const visible = remaining > 0 ? section.content.slice(0, remaining) : ''
          if (visible) visibleSections.push(visible)
          used += visible.length
          for (const attachmentId of section.attachmentIds) {
            const details = attachmentContextDetails.find(item => item.id === attachmentId)
            if (!details) continue
            if (details.kind === 'image') details.totalCharacters = section.content.length
            details.includedCharacters = visible.length
            details.truncated = visible.length < section.content.length
          }
        }
        attachmentContext = visibleSections.join('\n\n')
      }
      const agentPrompt = attachmentContext
        ? `${userPrompt}\n\nATTACHMENT CONTEXT (local extraction/vision):\n${attachmentContext}`
        : userPrompt
      // Le pagine HTML complete vengono generate in una singola risposta
      // streammata e autosufficiente: evita tool call JSON enormi e round
      // agentici multipli con Qwen4.
      const normalizedPrompt = userMessage.content.toLowerCase()
      const isNewWebsiteRequest = /\b(?:create|generate|build|design|crea|genera|realizza|costruisci)\b/i.test(normalizedPrompt)
        && /\b(?:html\s+page|web\s*site|website|landing\s+page|pagina\s+html|sito\s+web)\b/i.test(normalizedPrompt)
      const isHtmlRewriteRequest = /\b(?:rewrite|regenerate|complete|fix|rebuild|riscrivi|rigenera|completa|correggi|rifai)\b/i.test(normalizedPrompt)
        && /\b(?:index\.html|html\s+page|web\s*site|website|pagina\s+html|sito\s+web)\b/i.test(normalizedPrompt)
      const isWebsiteGeneration = isNewWebsiteRequest || isHtmlRewriteRequest
      if (isWebsiteGeneration) {
        let websitePrompt = agentPrompt
        if (isHtmlRewriteRequest) {
          const currentConversation = useAppStore.getState().conversations.find(conversation => conversation.id === conversationId)
          const originalRequest = [...(currentConversation?.messages || [])]
            .reverse()
            .find(message =>
              message.id !== userMessage.id
              && message.role === 'user'
              && /\b(?:html\s+page|web\s*site|website|landing\s+page|pagina\s+html|sito\s+web)\b/i.test(message.content)
            )
          if (originalRequest) {
            websitePrompt = `${originalRequest.content}\n\nRICHIESTA DI REVISIONE:\n${userMessage.content}`
          }
        }
        const result = await window.iuman.generateWebsite(websitePrompt)
        if (!result.success) showToast(result.error || 'Page generation failed.', 'error')
        return
      }

      // Passa l'intera cronologia (già aggiornata con il nuovo messaggio
      // utente) così l'agente ha memoria dei turni precedenti e può
      // gestire follow-up come "mostrami il risultato" riferiti a prima.
      const updatedConversation = useAppStore.getState().conversations.find(c => c.id === conversationId)
      const history = (updatedConversation?.messages || [])
        .filter(m => m.role !== 'system')
        .map(m => ({
          role: m.role as 'user' | 'assistant',
          content: m.id === userMessage.id ? agentPrompt : m.content
        }))

      const editorState = useAppStore.getState()
      const currentActiveFile = editorState.openFiles.find(f => f.path === editorState.activeFilePath)
      await window.iuman.executeAgent({
        history,
        editorContext: {
          activeFile: currentActiveFile
            ? {
                path: currentActiveFile.path,
                content: currentActiveFile.content,
                isDirty: currentActiveFile.isDirty
              }
            : undefined,
          openFilePaths: editorState.openFiles.map(f => f.path),
          attachments: attachmentContextDetails
        }
      })
    } catch (e) {
      console.error(e)
      if (submittedAttachments.length > 0) setAttachments(submittedAttachments)
      showToast((e as Error).message || 'The task was not completed.', 'error')
      setIsLoading(false)
    }
  }, [input, attachments, isLoading, isProcessingAttachments, engineStatus, workspacePath, showToast, activeConversationId, createConversation, addMessage])

  useEffect(() => {
    const listener = (event: Event): void => {
      const detail = (event as CustomEvent<{ prompt?: string; autoSend?: boolean }>).detail
      if (!detail?.prompt) return
      setInput(detail.prompt)
      setPendingAutoSend(Boolean(detail.autoSend))
    }
    window.addEventListener('iuman:prefill-chat', listener)
    return () => window.removeEventListener('iuman:prefill-chat', listener)
  }, [])

  useEffect(() => {
    if (!pendingAutoSend || !input.trim() || isLoading) return
    setPendingAutoSend(false)
    void handleSend()
  }, [handleSend, input, isLoading, pendingAutoSend])

  const handleStop = useCallback(async (): Promise<void> => {
    await Promise.all([
      window.iuman.cancelAgent(),
      window.iuman.cancelGeneration()
    ])
    setIsLoading(false)
    if (streamingContent && activeConversationId) {
      await addMessage(activeConversationId, {
        id: crypto.randomUUID(),
        role: 'assistant',
        content: streamingContent + ' [stopped]',
        timestamp: Date.now()
      })
      setStreamingContent('')
    }
  }, [streamingContent, activeConversationId, addMessage])

  const handleCopy = useCallback(async (content: string, id: string) => {
    try {
      await navigator.clipboard.writeText(content)
      setCopiedId(id)
      setTimeout(() => setCopiedId(null), 2000)
    } catch {}
  }, [])

  const handleNewChat = useCallback(async () => {
    await createConversation()
  }, [createConversation])

  const handleDeleteConversation = useCallback(async (id: string) => {
    await deleteConversation(id)
  }, [deleteConversation])

  const handleClearChat = useCallback(async () => {
    if (!activeConversationId) return
    const confirmed = window.confirm('Delete all messages in this chat? This action cannot be undone.')
    if (!confirmed) return
    await clearConversationMessages(activeConversationId)
  }, [activeConversationId, clearConversationMessages])

  const isEngineReady = engineStatus.running && engineStatus.modelLoaded
  const messages = activeConversation?.messages || []

  return (
    <div className="flex h-full relative">
      {/* Agent approval and diff review dialogs. */}
      {pendingConfirmation && (pendingConfirmation.toolName === 'write_file' || pendingConfirmation.toolName === 'finalize_attachment_export') ? (
        <DiffReviewDialog
          title="Review agent change"
          files={[{
            path: String(pendingConfirmation.args.path || ''),
            content: String(pendingConfirmation.args.content || ''),
            originalContent: String(pendingConfirmation.args.originalContent || '')
          }]}
          onApprove={() => handleConfirmationResponse(true)}
          onReject={() => void handleConfirmationResponse(false)}
        />
      ) : pendingConfirmation ? (
        <ConfirmationDialog
          toolName={pendingConfirmation.toolName}
          args={pendingConfirmation.args}
          onApprove={() => handleConfirmationResponse(true)}
          onReject={() => handleConfirmationResponse(false)}
        />
      ) : null}

      {pendingGeneratedChanges && (
        <DiffReviewDialog
          title="Review generated files"
          files={pendingGeneratedChanges}
          onApprove={handleApplyGeneratedChanges}
          onReject={() => setPendingGeneratedChanges(null)}
        />
      )}

      {/* Sidebar conversazioni */}
      {showSidebar && (
        <div className="w-48 flex-shrink-0 bg-lg-surface border-r border-lg-border flex flex-col">
          <div className="flex items-center justify-between px-3 py-2 border-b border-lg-border">
            <span className="text-xs font-medium text-lg-text-dim">Chat</span>
            <button
              onClick={handleNewChat}
              className="text-xs text-lg-accent hover:text-lg-accent-hover"
            >
              + New
            </button>
          </div>

          <div className="flex-1 overflow-y-auto">
            {conversations.length === 0 && (
              <div className="px-3 py-4 text-center">
                <p className="text-xs text-lg-text-dim">No conversations</p>
                <button
                  onClick={handleNewChat}
                  className="mt-2 text-xs text-lg-accent hover:underline"
                >
                  Start a chat
                </button>
              </div>
            )}

            {conversations.map((conv) => (
              <div
                key={conv.id}
                className={`group flex items-center gap-1 px-3 py-2 cursor-pointer border-b border-lg-border ${
                  activeConversationId === conv.id
                    ? 'bg-lg-surface2 text-lg-text'
                    : 'text-lg-text-dim hover:bg-lg-surface2 hover:text-lg-text'
                }`}
                onClick={() => setActiveConversation(conv.id)}
              >
                <span className="text-xs truncate flex-1">{conv.title}</span>
                <button
                  onClick={async (e) => {
                    e.stopPropagation()
                    await handleDeleteConversation(conv.id)
                  }}
                  className="text-xs text-lg-text-dim hover:text-lg-error opacity-0 group-hover:opacity-100"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Chat principale */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-2 border-b border-lg-border bg-lg-surface flex-shrink-0">
          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowSidebar(!showSidebar)}
              className="text-xs text-lg-text-dim hover:text-lg-text"
            >
              {showSidebar ? '◀' : '▶'}
            </button>
            <span className="text-xs font-medium text-lg-text-dim">
              {activeConversation?.title || 'New chat'}
            </span>
          </div>
          <div className="flex items-center gap-3">
            <span
              className={`text-[10px] font-mono ${activeFile ? 'text-lg-accent' : 'text-lg-text-dim'}`}
              title={activeFile?.path || 'No file open in Monaco'}
            >
              {activeFile ? `📄 ${activeFile.name}${activeFile.isDirty ? ' •' : ''}` : 'No active file'}
            </span>
            {messages.length > 0 && (
              <button
                onClick={handleClearChat}
                title="Delete all messages in this chat"
                className="text-xs text-lg-text-dim hover:text-lg-error"
              >
                🗑️ Clear chat
              </button>
            )}
            <span className="text-[10px] text-lg-text-dim">{engineStatus.modelName || 'No model'}</span>
          </div>
        </div>

        {/* Messaggi */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
          {messages.length === 0 && !streamingContent && !isEngineReady && (
            <div className="flex flex-col items-center justify-center h-full text-center">
              <div className="text-2xl mb-2">⚠️</div>
              <p className="text-sm text-lg-text-dim">Engine offline. Start Ollama or a local backend.</p>
            </div>
          )}

          {messages.length === 0 && isEngineReady && (
            <div className="flex flex-col items-center justify-center h-full text-center">
              <div className="text-2xl mb-2">💬</div>
              <p className="text-sm text-lg-text-dim">Start a new conversation</p>
            </div>
          )}

          {messages.map((msg) => (
            <div key={msg.id} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'} group`}>
              <div className={`max-w-[85%] rounded-xl px-3 py-2 text-sm relative ${
                msg.role === 'user'
                  ? 'bg-lg-accent text-white'
                  : 'bg-lg-surface2 text-lg-text border border-lg-border'
              }`}>
                <MessageContent content={msg.content} />
                {msg.role === 'assistant' && (
                  <button
                    onClick={() => handleCopy(msg.content, msg.id)}
                    className={`absolute -right-2 -top-2 w-6 h-6 rounded-full bg-lg-surface border text-xs opacity-0 group-hover:opacity-100 ${
                      copiedId === msg.id ? 'text-lg-success' : 'text-lg-text-dim'
                    }`}
                  >
                    {copiedId === msg.id ? '✓' : '📋'}
                  </button>
                )}
              </div>
            </div>
          ))}

          {streamingContent && (
            <div className="flex justify-start">
              <div className="max-w-[85%] rounded-xl px-3 py-2 text-sm bg-lg-surface2 text-lg-text border border-lg-border">
                <MessageContent content={streamingContent} />
                <span className="inline-block w-1 h-4 bg-lg-accent ml-0.5 animate-pulse" />
              </div>
            </div>
          )}

          {/* Tool calls attivi */}
          {toolCalls.length > 0 && (
            <div className="flex justify-start">
              <div className="max-w-[85%] w-full rounded-xl px-3 py-2 text-sm bg-lg-surface2 text-lg-text border border-lg-border space-y-1.5">
                {toolCalls.map((tc, i) => (
                  <div key={i}>
                    <div className="flex items-center gap-2 text-xs">
                      {tc.status === 'running' && <span className="animate-spin">⚙️</span>}
                      {tc.status === 'done' && <span className="text-green-500">✓</span>}
                      {tc.status === 'error' && <span className="text-red-500">✗</span>}
                      <span className="font-mono text-lg-accent">{tc.name}</span>
                      <span className="text-lg-text-dim">
                        {tc.status === 'running' ? 'running...' : tc.status === 'done' ? 'completed' : 'error'}
                      </span>
                    </div>
                    {/* Output live del comando, mostrato mentre è in esecuzione */}
                    {tc.name === 'run_command' && tc.output && (
                      <pre className="mt-1 text-[11px] font-mono bg-lg-bg rounded p-2 max-h-40 overflow-auto whitespace-pre-wrap text-lg-text-dim">
                        {tc.output.slice(-3000)}
                      </pre>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {isLoading && !streamingContent && toolCalls.length === 0 && (
            <div className="flex justify-start">
              <div className="min-w-[280px] max-w-[85%] bg-lg-surface2 border border-lg-border rounded-xl px-3 py-2">
                <div className="flex items-center gap-2 text-xs text-lg-text">
                  <span className="w-2 h-2 bg-lg-accent rounded-full animate-pulse" />
                  <span>{generationStatus?.message || 'Model is working…'}</span>
                  {generationStatus && (
                    <span className="ml-auto font-mono text-lg-text-dim">
                      {Math.floor(generationStatus.elapsedSeconds / 60)}:{String(generationStatus.elapsedSeconds % 60).padStart(2, '0')}
                    </span>
                  )}
                </div>
                {typeof generationStatus?.progress === 'number' && (
                  <div className="mt-2 h-1.5 bg-lg-bg rounded-full overflow-hidden">
                    <div className="h-full bg-lg-accent transition-all" style={{ width: `${generationStatus.progress}%` }} />
                  </div>
                )}
                <p className="mt-1 text-[10px] text-lg-text-dim">The ⏹ button stops the task if needed.</p>
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Input */}
        <div className="flex-shrink-0 border-t border-lg-border p-3">
          {/* Quick actions per file aperto */}
          {activeFile && !isLoading && isEngineReady && (
            <div className="flex items-center gap-2 mb-2">
              <button
                onClick={() => setInput(`Analyze ${activeFile.name} and suggest improvements:\n\n\`\`\`\n${activeFile.content.slice(0, 2000)}${activeFile.content.length > 2000 ? '...' : ''}\n\`\`\``)}
                className="px-2 py-1 bg-lg-surface2 text-xs text-lg-text rounded hover:bg-lg-border"
              >
                📝 Analyze file
              </button>
              <button
                onClick={() => setInput(`Explain what this code does:\n\n\`\`\`\n${activeFile.content.slice(0, 2000)}${activeFile.content.length > 2000 ? '...' : ''}\n\`\`\``)}
                className="px-2 py-1 bg-lg-surface2 text-xs text-lg-text rounded hover:bg-lg-border"
              >
                💡 Explain code
              </button>
              <button
                onClick={() => setInput(`Refactor and improve this code:\n\n\`\`\`\n${activeFile.content.slice(0, 2000)}${activeFile.content.length > 2000 ? '...' : ''}\n\`\`\``)}
                className="px-2 py-1 bg-lg-surface2 text-xs text-lg-text rounded hover:bg-lg-border"
              >
                🔧 Refactor
              </button>
            </div>
          )}
          {contextSnapshot && (
            <div className="mb-2 rounded-lg border border-lg-border bg-lg-surface2/50">
              <button
                onClick={() => setShowContextInspector(value => !value)}
                className="flex w-full items-center gap-2 px-2 py-1.5 text-left text-[10px] text-lg-text-dim hover:text-lg-text"
              >
                <span>{showContextInspector ? '▾' : '▸'}</span>
                <span className="font-medium uppercase tracking-wide">Context Inspector</span>
                <span className="truncate">{contextSnapshot.model}</span>
                <span className="ml-auto font-mono">≈{contextSnapshot.budget.estimatedTokens.toLocaleString()} tokens</span>
                {contextSnapshot.truncation.any && <span className="text-lg-warning">truncated</span>}
              </button>
              {showContextInspector && (
                <div className="grid max-h-48 grid-cols-2 gap-x-4 gap-y-2 overflow-y-auto border-t border-lg-border px-2 py-2 text-[10px]">
                  <div>
                    <div className="font-medium text-lg-text">Model</div>
                    <div className="break-all text-lg-text-dim">{contextSnapshot.model}</div>
                  </div>
                  <div>
                    <div className="font-medium text-lg-text">Estimated prompt</div>
                    <div className="text-lg-text-dim">{contextSnapshot.budget.estimatedCharacters.toLocaleString()} chars · ≈{contextSnapshot.budget.estimatedTokens.toLocaleString()} tokens</div>
                  </div>
                  <div>
                    <div className="font-medium text-lg-text">Steering</div>
                    <div className="text-lg-text-dim">{contextSnapshot.steering.length > 0 ? contextSnapshot.steering.map(item => `${item.id} (${item.reason})`).join(', ') : 'None'}</div>
                  </div>
                  <div>
                    <div className="font-medium text-lg-text">Skills</div>
                    <div className="text-lg-text-dim">{contextSnapshot.skills.length > 0 ? contextSnapshot.skills.join(', ') : 'None'}</div>
                  </div>
                  <div className="col-span-2">
                    <div className="font-medium text-lg-text">Workspace sources</div>
                    <div className="text-lg-text-dim">{contextSnapshot.semanticSources.length > 0 ? contextSnapshot.semanticSources.map(source => `${source.path}:${source.startLine}-${source.endLine}`).join(', ') : 'None'}</div>
                  </div>
                  <div className="col-span-2">
                    <div className="font-medium text-lg-text">Attachments</div>
                    <div className="text-lg-text-dim">{contextSnapshot.attachments.length > 0 ? contextSnapshot.attachments.map(attachment => `${attachment.name} · ${attachment.id.slice(0, 8)}${attachment.pageCount ? ` · ${attachment.pageCount} page${attachment.pageCount === 1 ? '' : 's'}` : ''}${attachment.truncated ? ' · truncated' : ''}`).join(', ') : 'None'}</div>
                  </div>
                  <div>
                    <div className="font-medium text-lg-text">Hook context</div>
                    <div className="text-lg-text-dim">{contextSnapshot.hooks.entries} entries · {contextSnapshot.hooks.characters.toLocaleString()} chars</div>
                  </div>
                  <div>
                    <div className="font-medium text-lg-text">Truncation</div>
                    <div className="text-lg-text-dim">{contextSnapshot.truncation.any ? Object.entries(contextSnapshot.truncation).filter(([key, value]) => key !== 'any' && value).map(([key]) => key).join(', ') : 'None'}</div>
                  </div>
                  <div className="col-span-2 text-[9px] text-lg-text-dim">Workspace excerpts and attachment text are treated as untrusted data.</div>
                </div>
              )}
            </div>
          )}
          {activeConversationId && (isLoadingConversationAttachments || conversationAttachments.length > 0) && (
            <div className="mb-2 rounded-lg border border-lg-border bg-lg-surface2/50 p-2">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[10px] font-medium uppercase tracking-wide text-lg-text-dim">Conversation attachments</span>
                <span className="text-[9px] text-lg-text-dim">{isLoadingConversationAttachments ? 'Loading…' : `${conversationAttachments.length}/20 saved locally`}</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {conversationAttachments.map(attachment => {
                  const selected = attachments.some(item => item.id === attachment.id)
                  return (
                    <div key={attachment.id} className="flex max-w-[260px] items-center gap-1 rounded-md border border-lg-border bg-lg-surface px-1.5 py-1">
                      <span className="truncate text-[10px] text-lg-text" title={attachment.name}>📎 {attachment.name}</span>
                      <button
                        onClick={() => addAttachments([attachment])}
                        disabled={selected || attachments.length >= 10 || isLoading}
                        className="whitespace-nowrap text-[9px] text-lg-accent hover:text-lg-accent-hover disabled:text-lg-text-dim"
                        title={selected ? 'Already added to this message' : 'Reuse in this message'}
                      >
                        {selected ? 'Added' : '+ Add'}
                      </button>
                      <button
                        onClick={() => void handleDeleteConversationAttachment(attachment.id)}
                        disabled={isLoading}
                        className="text-[10px] text-lg-text-dim hover:text-lg-error disabled:opacity-40"
                        title="Delete saved attachment"
                      >×</button>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-2 mb-2">
              {attachments.map(attachment => (
                <div key={attachment.id} className="flex items-center gap-2 max-w-[220px] px-2 py-1 rounded-lg border border-lg-border bg-lg-surface2">
                  {attachment.previewDataUrl ? <img src={attachment.previewDataUrl} alt="" className="w-8 h-8 rounded object-cover" /> : <span className="text-lg">📄</span>}
                  <div className="min-w-0"><div className="text-[10px] text-lg-text truncate" title={attachment.name}>{attachment.name}</div><div className="text-[9px] text-lg-text-dim">{attachment.kind} · {(attachment.size / 1024).toFixed(0)} KB</div></div>
                  <button onClick={() => setAttachments(current => current.filter(item => item.id !== attachment.id))} className="text-xs text-lg-text-dim hover:text-lg-error">×</button>
                </div>
              ))}
            </div>
          )}
          <div className="flex items-end gap-2 bg-lg-surface rounded-xl border border-lg-border p-2">
            <button onClick={() => void handleSelectAttachments()} disabled={isLoading || isProcessingAttachments || attachments.length >= 10} title="Attach files or images" className="px-2 py-1.5 text-sm text-lg-text-dim hover:text-lg-text disabled:opacity-40">{isProcessingAttachments ? '…' : '📎'}</button>
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onPaste={(event) => void handlePaste(event)}
              onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && (e.preventDefault(), handleSend())}
              placeholder={isEngineReady ? "Type a message, attach files, or paste a screenshot…" : "Configure the engine..."}
              disabled={!isEngineReady}
              className="flex-1 bg-transparent text-sm text-lg-text placeholder-lg-text-dim resize-none outline-none min-h-[76px] max-h-[200px] disabled:opacity-50"
              rows={3}
            />
            {isLoading ? (
              <button onClick={handleStop} className="px-3 py-1.5 bg-lg-error text-white text-xs rounded-lg">⏹</button>
            ) : (
              <button onClick={handleSend} disabled={(!input.trim() && attachments.length === 0) || !isEngineReady || isProcessingAttachments} className="px-3 py-1.5 bg-lg-accent disabled:opacity-40 text-white text-xs rounded-lg">Send</button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

function MessageContent({ content }: { content: string }): JSX.Element {
  const parts = content.split(/(```[\w]*\n[\s\S]*?```)/g)
  return (
    <div className="whitespace-pre-wrap">
      {parts.map((part, i) => {
        if (part.startsWith('```')) {
          const lines = part.split('\n')
          const code = lines.slice(1, -1).join('\n')
          return (
            <pre key={i} className="mt-1 mb-1 bg-lg-bg rounded p-2 overflow-x-auto text-xs font-mono">
              <code>{code}</code>
            </pre>
          )
        }
        return <span key={i}>{part}</span>
      })}
    </div>
  )
}

interface ParsedCommand {
  type: 'create_file' | 'open_file' | 'edit_file'
  path?: string
  content?: string
}

function parseCommands(text: string): ParsedCommand[] {
  const commands: ParsedCommand[] = []

  // Pattern per "apri il file X" o "open file X"
  const openFilePattern = /(?:apri|open)\s+(?:il\s+)?file\s+([a-zA-Z0-9_\-\/.]+)/gi
  let openMatch
  while ((openMatch = openFilePattern.exec(text)) !== null) {
    commands.push({ type: 'open_file', path: openMatch[1] })
  }

  // Pattern per blocchi di codice
  // Applica solo blocchi completi: la pipeline codegen richiede
  // automaticamente continuazioni e non deve mai sovrascrivere un file
  // valido con HTML troncato.
  const codeBlockPattern = /```(\w*)\n([\s\S]*?)```/g
  const codeBlocks: Array<{lang: string, code: string, index: number}> = []
  let blockMatch
  while ((blockMatch = codeBlockPattern.exec(text)) !== null) {
    codeBlocks.push({
      lang: blockMatch[1] || '',
      code: blockMatch[2].trim(),
      index: blockMatch.index
    })
  }

  codeBlocks.forEach((block) => {
    const textBefore = text.substring(Math.max(0, block.index - 200), block.index)
    let filePath = ''

    // Cerca riferimento al file nel testo precedente
    const fileBeforeMatch = textBefore.match(/(?:file\s+|ecco\s+(?:il\s+)?|crea\s+(?:il\s+)?|salva\s+(?:il\s+)?|modifica\s+(?:il\s+)?|in\s+)?([a-zA-Z0-9_\-]+\.[a-zA-Z]{1,5})[`'""]?\s*[:：]?\s*$/i)
    if (fileBeforeMatch) {
      filePath = fileBeforeMatch[1]
    }

    if (!filePath && block.lang) {
      const langExtensions: Record<string, string> = {
        'html': 'index.html', 'css': 'style.css', 'javascript': 'script.js', 'js': 'script.js',
        'typescript': 'main.ts', 'ts': 'main.ts', 'tsx': 'App.tsx', 'python': 'main.py', 'py': 'main.py',
        'json': 'data.json', 'markdown': 'README.md', 'md': 'README.md'
      }
      filePath = langExtensions[block.lang.toLowerCase()] || ''
    }

    if (filePath && !commands.find(c => c.path === filePath)) {
      // Determina se è una modifica o creazione
      const isEdit = /modifica|edit|aggiorna|update/i.test(textBefore)
      commands.push({
        type: isEdit ? 'edit_file' : 'create_file',
        path: filePath,
        content: block.code
      })
    }
  })

  return commands
}
