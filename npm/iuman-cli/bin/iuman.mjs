#!/usr/bin/env node

import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'

const VERSION = '0.1.9'
const RELEASES_URL = 'https://github.com/willmartAQE/IUMAN/releases/latest'

function printHelp() {
  console.log(`IUMAN ${VERSION}

Usage:
  iuman              Launch the installed IUMAN desktop app
  iuman --download   Open the official download page
  iuman --version    Print the launcher version
  iuman --help       Show this help

The npm package is a lightweight launcher. Install the signed desktop app from
GitHub Releases before running the default command.`)
}

function openTarget(target) {
  const child = spawn('/usr/bin/open', [target], {
    detached: true,
    stdio: 'ignore'
  })
  child.unref()
}

const argument = process.argv[2]
if (argument === '--help' || argument === '-h') {
  printHelp()
  process.exit(0)
}
if (argument === '--version' || argument === '-v') {
  console.log(VERSION)
  process.exit(0)
}
if (argument === '--download') {
  openTarget(RELEASES_URL)
  console.log(`Opened ${RELEASES_URL}`)
  process.exit(0)
}
if (argument) {
  console.error(`Unknown option: ${argument}`)
  printHelp()
  process.exit(2)
}

if (process.platform !== 'darwin') {
  console.error('IUMAN currently supports macOS on Apple Silicon.')
  process.exit(1)
}

const candidates = [
  process.env.IUMAN_APP_PATH,
  '/Applications/IUMAN.app',
  join(homedir(), 'Applications', 'IUMAN.app')
].filter(Boolean)
const appPath = candidates.find(candidate => existsSync(candidate))
if (!appPath) {
  console.error('IUMAN.app was not found in /Applications or ~/Applications.')
  console.error(`Download it from ${RELEASES_URL} or run: iuman --download`)
  process.exit(1)
}

openTarget(appPath)
console.log(`Launching ${appPath}`)
