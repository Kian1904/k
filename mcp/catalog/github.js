export default {
  id: 'github',
  name: 'GitHub',
  url: 'https://api.githubcopilot.com/mcp/',
  description: 'GitHub API lewat MCP: issues, PRs, repos, actions, search code. Butuh akun GitHub gratis (PAT).',
  envUrlVar: 'GITHUB_MCP_URL',
  envKeyVar: 'GITHUB_TOKEN', // PAT wajib
  requiresKey: true,
};
