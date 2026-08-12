# Quick Preview

Quickly preview **webpages, PDFs, and images** in a VS Code editor tab — each preview opens in its own tab.

## Install

Download the `.vsix` from the [latest release](https://github.com/meriton/vscode-quick-preview/releases/latest), then:

```sh
code --install-extension quick-preview-*.vsix
```

(or in VS Code: Extensions panel → `···` menu → **Install from VSIX…**)

## Triggers

| Trigger | How |
|---|---|
| PDF files | PDFs open rendered by default (custom editor) — just click one in the Explorer |
| Explorer | Right-click a file → **Quick Preview** |
| Terminal | Cmd+Click any URL or previewable file path printed in the integrated terminal |
| Anywhere | `open "vscode://meriton.quick-preview/preview?target=<path-or-URL>"` |
| Active file / prompt | `Cmd+Alt+P` (`Ctrl+Alt+P`) — previews the active file, or prompts for a URL/path if none |
| URL or path | Command Palette → **Quick Preview: Preview URL or Path…** |
| Link under cursor | `Cmd+Alt+Shift+P`, or right-click → **Preview Link Under Cursor** |

## Supported content

- **Images**: png, jpg, gif, webp, svg, bmp, ico, avif — checkerboard background, click to zoom
- **PDFs**: rendered with bundled [pdf.js](https://mozilla.github.io/pdf.js/)
- **Webpages**: `https://…` URLs and local `.html` files in an iframe, with an *Open in Browser* fallback

> Note: some sites (e.g. google.com, github.com) send `X-Frame-Options`/CSP headers that forbid embedding and will show a blank frame — that's a browser security rule, not a bug. Use **Open in Browser** for those.

## Develop

```sh
npm install
npm run compile
```

Then open this folder in VS Code and press **F5** to launch an Extension Development Host with the extension loaded.
