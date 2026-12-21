// M63: CLI command registry — semua command terdaftar di satu tempat.
// Written by K'

export const COMMANDS = [
  { name: '/agent', desc: 'pilih/daftar agent' },
  { name: '/auth', desc: 'kelola API key' },
  { name: '/clear', desc: 'bersihkan percakapan (thread baru)' },
  { name: '/exit', desc: 'keluar' },
  { name: '/help', desc: 'tampilkan bantuan' },
  { name: '/history', desc: 'lihat history task' },
  { name: '/load', desc: 'load session' },
  { name: '/mcp', desc: 'kelola MCP connector: list, add, catalog, info' },
  { name: '/memory', desc: 'memory graph: status | list | evolve | sync' },
  { name: '/mode', desc: 'mode approval: safe | wellwell | yolo' },
  { name: '/model', desc: 'switch model' },
  { name: '/plan', desc: 'lihat rencana tanpa eksekusi' },
  { name: '/plugin', desc: 'plugin tool: list | reload | enable | disable | mode' },
  { name: '/replan', desc: 'susun ulang rencana' },
  { name: '/reset', desc: 'reset session' },
  { name: '/resume', desc: 'lanjutkan task' },
  { name: '/retry', desc: 'ulang task' },
  { name: '/rollback', desc: 'restore file ke snapshot' },
  { name: '/route', desc: 'auto-routing: on | off | test' },
  { name: '/save', desc: 'simpan session' },
  { name: '/setup', desc: 'lihat/ubah config sync memory' },
  { name: '/squad', desc: 'rencana squad → review → eksekusi' },
  { name: '/status', desc: 'status task aktif' },
  { name: '/stop', desc: 'hentikan task' },
  { name: '/task', desc: 'task journal: list | show <id>' },
  { name: '/tools', desc: 'daftar tool agent (tool registry)' },
  { name: '/update', desc: 'git pull update KIAN dari repo' },
  { name: '/usage', desc: 'statistik sesi' },
];

export function getCommandList() {
  return [...COMMANDS];
}

export function isRegisteredCommand(name) {
  return COMMANDS.some(c => c.name === name);
}
