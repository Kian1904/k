export default {
  id: 'vercel',
  name: 'Vercel',
  url: 'https://mcp.vercel.com/',
  description: 'Deploy, manage projects, baca runtime logs, query Web Analytics langsung dari agent. OAuth device flow — jalankan `npx vercel login --mcp` atau `/setup vercel` di KIAN.',
  envUrlVar: 'VERCEL_MCP_URL',
  // Auth: OAuth device flow (external — vercel login --mcp)
  authType: 'oauth_device',
  authGuide: 'Jalankan: npx vercel login --mcp  (buka link, login browser)',
};
