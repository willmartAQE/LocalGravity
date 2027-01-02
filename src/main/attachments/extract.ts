import { execFile } from 'child_process'
import { randomUUID } from 'crypto'
import { existsSync, promises as fs } from 'fs'
import { tmpdir } from 'os'
import { extname, join, resolve } from 'path'
import { promisify } from 'util'
import mammoth from 'mammoth'
import pdfParse from 'pdf-parse'
import * as XLSX from 'xlsx'
import Papa from 'papaparse'
import type { CodingAttachment } from '@shared/workspace'

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.tiff', '.heic'])
const TEXT_EXTENSIONS = new Set(['.txt', '.md', '.markdown', '.json', '.jsonc', '.yaml', '.yml', '.toml', '.ini', '.env', '.xml', '.html', '.htm', '.css', '.scss', '.less', '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.py', '.rb', '.go', '.rs', '.java', '.kt', '.swift', '.c', '.h', '.cpp', '.hpp', '.cs', '.php', '.sql', '.sh', '.bash', '.zsh', '.ps1', '.log', '.csv'])
const MAX_FILE_BYTES = 25 * 1024 * 1024
const MAX_IMAGE_BYTES = 15 * 1024 * 1024
const MAX_CONTEXT_CHARS = 1000000
const execFileAsync = promisify(execFile)

interface NativeDocumentResult {
  pageCount: number
  nativePages: number
  ocrPages: number
  pages: Array<{ page: number; nativeText: string; ocrText: string; usedOCR: boolean; confidence?: number }>
}

function documentOcrToolPath(): string | null {
  const electronProcess = process as NodeJS.Process & { resourcesPath?: string; defaultApp?: boolean }
  const candidates = [
    electronProcess.resourcesPath && !electronProcess.defaultApp ? join(electronProcess.resourcesPath, 'document-tools', 'iuman-document-ocr') : '',
    resolve(process.cwd(), 'build', 'iuman-document-ocr')
  ].filter(Boolean)
  return candidates.find(existsSync) || null
}

async function extractWithNativeOcr(buffer: Buffer): Promise<NativeDocumentResult | null> {
  const tool = documentOcrToolPath()
  if (!tool || process.platform !== 'darwin') return null
  const path = join(tmpdir(), `iuman-pdf-${randomUUID()}.pdf`)
  try {
    await fs.writeFile(path, buffer, { mode: 0o600 })
    const { stdout } = await execFileAsync(tool, [path], { timeout: 5 * 60 * 1000, maxBuffer: 20 * 1024 * 1024 })
    return JSON.parse(stdout) as NativeDocumentResult
  } finally {
    await fs.rm(path, { force: true })
  }
}

export function mimeForExtension(extension: string): string {
  return ({
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp', '.tiff': 'image/tiff', '.heic': 'image/heic',
    '.pdf': 'application/pdf', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.xls': 'application/vnd.ms-excel', '.csv': 'text/csv'
  } as Record<string, string>)[extension] || 'application/octet-stream'
}

export function safeText(value: string): string {
  const cleaned = value.replace(/\0/g, '').trim()
  return cleaned.length > MAX_CONTEXT_CHARS
    ? `${cleaned.slice(0, MAX_CONTEXT_CHARS)}\n\n[Attachment content truncated]`
    : cleaned
}

async function renderPdfPage(pageData: any): Promise<string> {
  const textContent = await pageData.getTextContent({ normalizeWhitespace: false, disableCombineTextItems: false }) as {
    items: Array<{ str?: string; transform?: number[] }>
  }
  let lastY: number | undefined
  let text = ''
  for (const item of textContent.items) {
    const value = item.str || ''
    const y = item.transform?.[5]
    text += lastY === undefined || y === lastY ? value : `\n${value}`
    lastY = y
  }
  return text.trim()
}

export async function processAttachmentBuffer(name: string, buffer: Buffer, suppliedMime: string): Promise<CodingAttachment> {
  if (buffer.length > MAX_FILE_BYTES) throw new Error(`${name} exceeds the 25 MB attachment limit`)
  const extension = extname(name).toLowerCase()
  const mimeType = suppliedMime || mimeForExtension(extension)
  const base = { id: randomUUID(), name, mimeType, size: buffer.length }
  if (mimeType.startsWith('image/') || IMAGE_EXTENSIONS.has(extension)) {
    if (buffer.length > MAX_IMAGE_BYTES) throw new Error(`${name} exceeds the 15 MB image limit`)
    const imageBase64 = buffer.toString('base64')
    return { ...base, kind: 'image', context: `Image attachment: ${name} (${mimeType}, ${buffer.length} bytes).`, imageBase64, previewDataUrl: `data:${mimeType};base64,${imageBase64}` }
  }
  if (extension === '.pdf') {
    const native = await extractWithNativeOcr(buffer).catch(() => null)
    if (native) {
      const pageSections = native.pages.map(result => {
        const nativeText = result.nativeText.trim()
        const ocrText = result.ocrText.trim()
        const text = ocrText && ocrText !== nativeText
          ? [nativeText, ocrText ? `[OCR TEXT${typeof result.confidence === 'number' ? ` · confidence ${(result.confidence * 100).toFixed(0)}%` : ''}]\n${ocrText}` : ''].filter(Boolean).join('\n\n')
          : nativeText || ocrText
        return `--- PDF PAGE ${result.page} OF ${native.pageCount} ---\n[Extraction: ${result.usedOCR ? 'OCR' : 'native text'}]\n${text}`
      }).join('\n\n')
      return {
        ...base,
        kind: 'document',
        context: `PDF ${name}\nPages: ${native.pageCount}\nNative text pages: ${native.nativePages}\nOCR pages: ${native.ocrPages}\nProcessed pages: ${native.pages.length}/${native.pageCount}\n\n${safeText(pageSections)}`
      }
    }
    const pages: string[] = []
    const parsed = await pdfParse(buffer, {
      pagerender: async pageData => {
        const text = await renderPdfPage(pageData)
        pages.push(text)
        return text
      }
    })
    const pageSections = pages.map((page, index) => `--- PDF PAGE ${index + 1} OF ${parsed.numpages} ---\n${page}`).join('\n\n')
    return {
      ...base,
      kind: 'document',
      context: `PDF ${name}\nPages: ${parsed.numpages}\nRendered pages: ${pages.length}\n\n${safeText(pageSections || parsed.text)}`
    }
  }
  if (extension === '.docx') {
    const parsed = await mammoth.extractRawText({ buffer })
    return { ...base, kind: 'document', context: `Word document ${name}:\n${safeText(parsed.value)}` }
  }
  if (extension === '.xlsx' || extension === '.xls') {
    const workbook = XLSX.read(buffer, { type: 'buffer' })
    const content = workbook.SheetNames.slice(0, 20).map(sheetName => `## Sheet: ${sheetName}\n${XLSX.utils.sheet_to_csv(workbook.Sheets[sheetName], { blankrows: false })}`).join('\n\n')
    return { ...base, kind: 'data', context: `Spreadsheet ${name}:\n${safeText(content)}` }
  }
  if (extension === '.csv') {
    const parsed = Papa.parse<string[]>(buffer.toString('utf-8'), { skipEmptyLines: true, preview: 2000 })
    return { ...base, kind: 'data', context: `CSV ${name}:\n${safeText(parsed.data.map(row => row.join(', ')).join('\n'))}` }
  }
  if (TEXT_EXTENSIONS.has(extension) || mimeType.startsWith('text/')) {
    return { ...base, kind: 'text', context: `File ${name}:\n${safeText(buffer.toString('utf-8'))}` }
  }
  return { ...base, kind: 'binary', context: `Binary attachment ${name} (${mimeType}, ${buffer.length} bytes). Its contents could not be converted to text.` }
}
