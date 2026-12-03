// Raya works inside Chrome, so it cannot start programs on the computer. A plain "open Excel" gets a plain answer from
// code (no model call, so no chance of a stale or invented reply), with the web version as a suggestion only.
const APPS: Record<string, { name: string; web?: { label: string; url: string } }> = {
  excel: { name: 'Microsoft Excel', web: { label: 'Excel on the web', url: 'https://www.office.com' } },
  word: { name: 'Microsoft Word', web: { label: 'Word on the web', url: 'https://www.office.com' } },
  powerpoint: { name: 'Microsoft PowerPoint', web: { label: 'PowerPoint on the web', url: 'https://www.office.com' } },
  outlook: { name: 'Microsoft Outlook', web: { label: 'Outlook on the web', url: 'https://outlook.office.com' } },
  onenote: { name: 'Microsoft OneNote', web: { label: 'OneNote on the web', url: 'https://www.office.com' } },
  notepad: { name: 'Notepad' },
  calculator: { name: 'Calculator' },
  paint: { name: 'Paint' },
  'file explorer': { name: 'File Explorer' },
  explorer: { name: 'File Explorer' },
  terminal: { name: 'Terminal' },
  'command prompt': { name: 'Command Prompt' },
  cmd: { name: 'Command Prompt' },
  powershell: { name: 'PowerShell' },
  photoshop: { name: 'Photoshop' },
  'vs code': { name: 'VS Code' },
  vscode: { name: 'VS Code' },
  'visual studio code': { name: 'VS Code' },
};

/** The answer for "open <desktop app>", or null when the text is anything else. */
export function desktopAppReply(text: string): string | null {
  const m = /^\s*(?:please\s+)?(?:open|launch|start|run)\s+(?:up\s+)?(?:the\s+)?(?:microsoft\s+|ms\s+)?(?:app\s+)?([a-z ]+?)(?:\s+app|\s+application)?\s*[.!]?\s*$/i.exec(
    text,
  );
  const app = m ? APPS[m[1].trim().toLowerCase()] : undefined;
  if (!app) return null;
  const base = `${app.name} is a program on your computer, and Raya can only work inside Chrome, so it cannot open it.`;
  return app.web
    ? `${base} If you want, you can ask me to open ${app.web.label} (${app.web.url}) instead. I have not opened anything.`
    : `${base} I have not opened anything.`;
}
