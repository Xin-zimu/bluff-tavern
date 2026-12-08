import { CHARACTER_IDS } from './art';

// HUB-07.2 D 阶段：对局资源预热。
// 目的：开局瞬间不再出现"空牌位/无头像框"的观感缺陷（原素材每张 2 MB 时无法预取，
// 现在整套对局资源约 0.35 MB，预取才有意义）。
// 约束：
//   1. 只在房间进入"全员准备"后触发，因此不影响首屏与大厅的传输量；
//   2. 弱网/省流量（Save-Data、2G、下行 <1.5 Mbps）一律跳过，避免抢占带宽；
//   3. 走 requestIdleCallback，不阻塞交互；已预取过的 URL 不重复请求。

const GAME_ART = [
  '/assets/cards/card_back.webp',
  '/assets/cards/joker.webp',
  '/assets/ui/portrait_frame_active.webp',
  '/assets/ui/portrait_frame_eliminated.webp',
  '/assets/ui/challenge_button_plate.webp',
  '/assets/textures/dark_walnut_table.webp',
  '/assets/effects/challenge_burst.webp',
  ...CHARACTER_IDS.map((id) => `/assets/characters/${id.toLowerCase()}/eliminated.webp`),
];

const prefetched = new Set<string>();

interface NetworkInformationLike {
  saveData?: boolean;
  effectiveType?: string;
  downlink?: number;
}

function connectionAllowsPrefetch(): boolean {
  const connection = (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
  if (!connection) return true;
  if (connection.saveData) return false;
  if (connection.effectiveType && ['slow-2g', '2g'].includes(connection.effectiveType)) return false;
  if (typeof connection.downlink === 'number' && connection.downlink < 1.5) return false;
  return true;
}

function runPrefetch(): void {
  for (const url of GAME_ART) {
    if (prefetched.has(url)) continue;
    prefetched.add(url);
    const image = new Image();
    image.decoding = 'async';
    image.src = url;
  }
}

export function prefetchGameArt(): void {
  if (prefetched.size >= GAME_ART.length) return;
  if (!connectionAllowsPrefetch()) return;
  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(runPrefetch, { timeout: 2000 });
    return;
  }
  globalThis.setTimeout(runPrefetch, 900);
}

export const GAME_ART_URLS: readonly string[] = GAME_ART;
