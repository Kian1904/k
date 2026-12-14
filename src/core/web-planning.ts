// Written by K'
/** Pure web search/fetch fallback planning helpers. */

/** Satu langkah history (biasanya hasil web_search). */
export interface WebHistoryItem {
  action?: string;
  summary?: string;
  [k: string]: unknown;
}

export function collectUrls(history: WebHistoryItem[] = []): string[] {
  const urls: string[] = [];
  for (const item of Array.isArray(history) ? history : []) {
    if (item?.action !== 'web_search') continue;
    for (const url of String(item.summary || '').match(/https?:\/\/[^\s)]+/g) || []) {
      if (!urls.includes(url)) urls.push(url);
    }
  }
  return urls;
}

export function chooseOfficialUrl(urls: string[] = []): string | null {
  const list = Array.isArray(urls) ? urls : [];
  return list.find(url => /bmkg\.go\.id|\.gov\.|\.go\.id\//i.test(url)) || list[0] || null;
}

export function buildForcedResearchPrompt(instruction: string, evidence: string): string {
  return `${instruction}\n\n[SISTEM: Kamu sudah mencapai batas pencarian web. WAJIB ACTION: done sekarang. Tulis SUMMARY singkat dari evidence data yang sudah ada. Evidence terstruktur:\n${evidence}\nDILARANG ACTION: web_search atau ACTION: mcp_call apapun di langkah ini.]`;
}
