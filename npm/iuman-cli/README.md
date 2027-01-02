# IUMAN

Command-line launcher for the [IUMAN](https://github.com/willmartAQE/IUMAN) local-first agentic IDE.

## Requirements

- macOS on Apple Silicon
- Node.js 20 or later
- The IUMAN desktop app installed in `/Applications` or `~/Applications`

## Install

```bash
npm install --global iuman
iuman
```

The npm package is intentionally small and does not embed the Electron application or local models. Download the current desktop build from [GitHub Releases](https://github.com/willmartAQE/IUMAN/releases/latest), then use `iuman` to launch it.

```bash
iuman --download   # open the official release page
iuman --version    # print the launcher version
iuman --help       # show usage
```

Set `IUMAN_APP_PATH` to launch an app bundle from a non-standard location.

IUMAN runs its coding, document, OCR, indexing, and model workflows locally. Network access is only required for explicit web/GitHub tools, model downloads, release checks, and package installation.
