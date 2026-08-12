import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.ico', '.avif']);
const URL_RE = /https?:\/\/[^\s'"`<>()\[\]{}]+/g;
// Non-space tokens ending in an extension we can render (used for terminal links).
const PREVIEWABLE_PATH_RE = /[^\s'"`<>()\[\]{}]+\.(?:pdf|png|jpe?g|gif|webp|svg|bmp|ico|avif|html?)\b/gi;

type Target = { url: string } | { file: vscode.Uri };

interface QuickPreviewTerminalLink extends vscode.TerminalLink {
  target: string;
}

export function activate(context: vscode.ExtensionContext) {
  context.subscriptions.push(
    vscode.commands.registerCommand('quickPreview.previewFile', (uri?: vscode.Uri) => {
      const target = uri ?? vscode.window.activeTextEditor?.document.uri;
      if (target) {
        openPreview(context, { file: target });
      } else {
        vscode.commands.executeCommand('quickPreview.previewUrl');
      }
    }),

    vscode.commands.registerCommand('quickPreview.previewUrl', async () => {
      const input = await vscode.window.showInputBox({
        prompt: 'URL or file path to preview',
        placeHolder: 'https://example.com  or  ~/Documents/report.pdf',
      });
      if (!input) {
        return;
      }
      const target = resolveTarget(input.trim());
      if (target) {
        openPreview(context, target);
      } else {
        vscode.window.showWarningMessage(`Quick Preview: could not find "${input}"`);
      }
    }),

    vscode.commands.registerCommand('quickPreview.previewCursor', () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) {
        return;
      }
      const raw = linkUnderCursor(editor);
      const target = raw && resolveTarget(raw, path.dirname(editor.document.uri.fsPath));
      if (target) {
        openPreview(context, target);
      } else {
        vscode.window.showInformationMessage('Quick Preview: no URL or file path under the cursor.');
      }
    }),

    // Cmd+Click on URLs / previewable file paths printed in the integrated terminal.
    vscode.window.registerTerminalLinkProvider({
      provideTerminalLinks(ctx: vscode.TerminalLinkContext): QuickPreviewTerminalLink[] {
        const links: QuickPreviewTerminalLink[] = [];
        const claimed: Array<[number, number]> = [];
        for (const m of ctx.line.matchAll(URL_RE)) {
          const start = m.index ?? 0;
          links.push({ startIndex: start, length: m[0].length, tooltip: 'Quick Preview', target: m[0] });
          claimed.push([start, start + m[0].length]);
        }
        for (const m of ctx.line.matchAll(PREVIEWABLE_PATH_RE)) {
          const start = m.index ?? 0;
          if (claimed.some(([s, e]) => start < e && start + m[0].length > s)) {
            continue; // already part of a URL link
          }
          if (resolveTarget(m[0])) {
            links.push({ startIndex: start, length: m[0].length, tooltip: 'Quick Preview', target: m[0] });
          }
        }
        return links;
      },
      handleTerminalLink(link: QuickPreviewTerminalLink) {
        const target = resolveTarget(link.target);
        if (target) {
          openPreview(context, target);
        }
      },
    }),

    // Default editor for *.pdf — catches terminal file links, Explorer double-click, `code foo.pdf`.
    vscode.window.registerCustomEditorProvider(
      'quickPreview.pdf',
      {
        openCustomDocument(uri: vscode.Uri): vscode.CustomDocument {
          return { uri, dispose() {} };
        },
        resolveCustomEditor(document: vscode.CustomDocument, panel: vscode.WebviewPanel) {
          panel.webview.options = {
            enableScripts: true,
            localResourceRoots: pdfLocalRoots(context, document.uri),
          };
          panel.webview.html = buildPdfHtml(panel.webview, context, document.uri);
        },
      },
      {
        webviewOptions: { retainContextWhenHidden: true },
        supportsMultipleEditorsPerDocument: true,
      }
    ),

    // Allows triggering previews from outside VS Code, e.g.:
    //   open "vscode://meriton.quick-preview/preview?target=/path/to/file.pdf"
    vscode.window.registerUriHandler({
      handleUri(uri: vscode.Uri) {
        const raw = new URLSearchParams(uri.query).get('target');
        const target = raw && resolveTarget(raw.trim());
        if (target) {
          openPreview(context, target);
        } else {
          vscode.window.showWarningMessage(`Quick Preview: could not resolve "${raw ?? ''}"`);
        }
      },
    })
  );
}

export function deactivate() {}

/** Extract a URL or path-like token at the cursor position. */
function linkUnderCursor(editor: vscode.TextEditor): string | undefined {
  const pos = editor.selection.active;
  if (!editor.selection.isEmpty) {
    return editor.document.getText(editor.selection);
  }
  const line = editor.document.lineAt(pos.line).text;
  for (const m of line.matchAll(URL_RE)) {
    const start = m.index ?? 0;
    if (pos.character >= start && pos.character <= start + m[0].length) {
      return m[0];
    }
  }
  const range = editor.document.getWordRangeAtPosition(pos, /[^\s'"`<>()\[\]{}]+/);
  return range ? editor.document.getText(range) : undefined;
}

/** Turn user input into a web URL or an existing file on disk. */
function resolveTarget(input: string, baseDir?: string): Target | undefined {
  if (/^https?:\/\//i.test(input)) {
    return { url: input };
  }
  let p = input;
  if (p === '~' || p.startsWith('~/')) {
    p = path.join(os.homedir(), p.slice(1));
  }
  const candidates = path.isAbsolute(p)
    ? [p]
    : [
        ...(baseDir ? [path.join(baseDir, p)] : []),
        ...(vscode.workspace.workspaceFolders ?? []).map((f) => path.join(f.uri.fsPath, p)),
        path.join(os.homedir(), p),
      ];
  for (const c of candidates) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) {
      return { file: vscode.Uri.file(c) };
    }
  }
  return undefined;
}

function openPreview(context: vscode.ExtensionContext, target: Target) {
  if ('url' in target) {
    openWebPanel(context, target.url);
    return;
  }
  const file = target.file;
  const ext = path.extname(file.fsPath).toLowerCase();
  if (ext === '.pdf') {
    openPdfPanel(context, file);
  } else if (IMAGE_EXTS.has(ext)) {
    openImagePanel(context, file);
  } else if (ext === '.html' || ext === '.htm') {
    openLocalHtmlPanel(context, file);
  } else {
    vscode.window.showInformationMessage(
      `Quick Preview doesn't render ${ext || 'this file type'} yet — opening in the editor.`
    );
    vscode.window.showTextDocument(file, { preview: true });
  }
}

function createPanel(title: string, localRoots: vscode.Uri[]): vscode.WebviewPanel {
  return vscode.window.createWebviewPanel('quickPreview', title, vscode.ViewColumn.Beside, {
    enableScripts: true,
    retainContextWhenHidden: true,
    localResourceRoots: localRoots,
  });
}

function openImagePanel(context: vscode.ExtensionContext, file: vscode.Uri) {
  const panel = createPanel(path.basename(file.fsPath), [vscode.Uri.file(path.dirname(file.fsPath))]);
  const webview = panel.webview;
  const src = webview.asWebviewUri(file);
  const nonce = makeNonce();
  webview.html = /* html */ `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy"
        content="default-src 'none'; img-src ${webview.cspSource} data:; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
  <style>
    html, body { margin: 0; padding: 0; height: 100%; }
    body {
      display: flex; align-items: center; justify-content: center;
      background-image: repeating-conic-gradient(rgba(128,128,128,0.18) 0% 25%, transparent 0% 50%);
      background-size: 22px 22px;
    }
    body.full { display: block; overflow: auto; }
    img { max-width: 100%; max-height: 100vh; cursor: zoom-in; display: block; }
    body.full img { max-width: none; max-height: none; cursor: zoom-out; }
    #cap {
      position: fixed; bottom: 8px; right: 10px;
      font: 12px var(--vscode-font-family, sans-serif);
      color: var(--vscode-foreground);
      background: var(--vscode-editorWidget-background);
      border: 1px solid var(--vscode-editorWidget-border, transparent);
      padding: 2px 8px; border-radius: 4px; opacity: 0.9;
    }
  </style>
</head>
<body>
  <img id="img" src="${src}" alt="">
  <div id="cap">…</div>
  <script nonce="${nonce}">
    const img = document.getElementById('img');
    const cap = document.getElementById('cap');
    img.addEventListener('load', () => {
      cap.textContent = img.naturalWidth + ' × ' + img.naturalHeight + ' — click to zoom';
    });
    img.addEventListener('click', () => document.body.classList.toggle('full'));
  </script>
</body>
</html>`;
}

function pdfLocalRoots(context: vscode.ExtensionContext, file: vscode.Uri): vscode.Uri[] {
  return [
    vscode.Uri.file(path.dirname(file.fsPath)),
    vscode.Uri.joinPath(context.extensionUri, 'media'),
  ];
}

function openPdfPanel(context: vscode.ExtensionContext, file: vscode.Uri) {
  const panel = createPanel(path.basename(file.fsPath), pdfLocalRoots(context, file));
  panel.webview.html = buildPdfHtml(panel.webview, context, file);
}

function buildPdfHtml(webview: vscode.Webview, context: vscode.ExtensionContext, file: vscode.Uri): string {
  const pdfUri = webview.asWebviewUri(file);
  const pdfjsUri = webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, 'media', 'pdfjs', 'pdf.min.mjs'));
  const workerUri = webview.asWebviewUri(
    vscode.Uri.joinPath(context.extensionUri, 'media', 'pdfjs', 'pdf.worker.min.mjs')
  );
  const viewerUri = webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, 'media', 'pdf-viewer.js'));
  const nonce = makeNonce();
  return /* html */ `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy"
        content="default-src 'none'; script-src ${webview.cspSource} 'nonce-${nonce}'; worker-src ${webview.cspSource} blob:; connect-src ${webview.cspSource}; img-src ${webview.cspSource} blob: data:; style-src 'unsafe-inline';">
  <style>
    html, body { margin: 0; padding: 0; }
    body { background: var(--vscode-editor-background); }
    #pages { display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 12px 0; }
    canvas { box-shadow: 0 2px 8px rgba(0,0,0,0.35); background: #fff; }
    #status {
      font: 13px var(--vscode-font-family, sans-serif);
      color: var(--vscode-foreground); text-align: center; padding: 16px;
    }
  </style>
</head>
<body data-pdf="${pdfUri}" data-pdfjs="${pdfjsUri}" data-worker="${workerUri}">
  <div id="pages"></div>
  <div id="status">Loading PDF…</div>
  <script type="module" nonce="${nonce}" src="${viewerUri}"></script>
</body>
</html>`;
}

function openWebPanel(context: vscode.ExtensionContext, url: string) {
  const title = url.replace(/^https?:\/\//i, '').replace(/\/$/, '');
  const panel = createPanel(shorten(title, 40), []);
  buildFramePanel(panel, url, url, false);
}

function openLocalHtmlPanel(context: vscode.ExtensionContext, file: vscode.Uri) {
  const panel = createPanel(path.basename(file.fsPath), [vscode.Uri.file(path.dirname(file.fsPath))]);
  const src = panel.webview.asWebviewUri(file).toString();
  buildFramePanel(panel, src, file.fsPath, true);
}

/** Shared iframe-based panel for external URLs and local HTML files. */
function buildFramePanel(panel: vscode.WebviewPanel, src: string, display: string, isLocal: boolean) {
  const webview = panel.webview;
  const nonce = makeNonce();
  webview.html = /* html */ `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy"
        content="default-src 'none'; frame-src https: http: ${webview.cspSource}; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
  <style>
    html, body { margin: 0; padding: 0; height: 100%; }
    body { display: flex; flex-direction: column; }
    .bar {
      display: flex; align-items: center; gap: 8px; padding: 5px 8px; flex: none;
      font: 12px var(--vscode-font-family, sans-serif);
      color: var(--vscode-foreground);
      background: var(--vscode-editorWidget-background);
      border-bottom: 1px solid var(--vscode-editorWidget-border, transparent);
    }
    .bar .url { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; opacity: 0.85; }
    .bar button {
      font: inherit; cursor: pointer; border: none; border-radius: 3px; padding: 3px 10px;
      color: var(--vscode-button-foreground); background: var(--vscode-button-background);
    }
    .bar button:hover { background: var(--vscode-button-hoverBackground); }
    iframe { flex: 1; border: 0; width: 100%; background: #fff; }
    .hint { padding: 3px 8px; font: 11px var(--vscode-font-family, sans-serif); opacity: 0.6; flex: none; }
  </style>
</head>
<body>
  <div class="bar">
    <span class="url" title="${escapeHtml(display)}">${escapeHtml(display)}</span>
    <button id="ext">Open in Browser</button>
  </div>
  <iframe src="${escapeHtml(src)}" sandbox="allow-scripts allow-forms allow-same-origin allow-downloads"></iframe>
  ${isLocal ? '' : '<div class="hint">Blank page? The site refuses to be embedded (X-Frame-Options / CSP) — use Open in Browser.</div>'}
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    document.getElementById('ext').addEventListener('click', () => vscode.postMessage({ type: 'openExternal' }));
  </script>
</body>
</html>`;
  webview.onDidReceiveMessage((msg) => {
    if (msg?.type === 'openExternal') {
      const uri = isLocal ? vscode.Uri.file(display) : vscode.Uri.parse(display);
      vscode.env.openExternal(uri);
    }
  });
}

function makeNonce(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  return Array.from({ length: 32 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function shorten(s: string, max: number): string {
  return s.length <= max ? s : s.slice(0, max - 1) + '…';
}
