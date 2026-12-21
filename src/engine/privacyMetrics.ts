/**
 * Backend privacy summary. Only states what the code can actually prove.
 * No made-up "anonymity %" numbers are shown to users.
 */
import type { TunnelMode } from './mixnetTransport.js';

export interface PrivacySummary {
  batchedCallRatio: string;
  uniformPacketBytes: number;
  bullets: string[];
}

export function computeShannonEntropyBits(nodeWeights: number[]): number {
  const total = nodeWeights.reduce((acc, w) => acc + Math.max(0, w), 0);
  if (total <= 0) return 0;
  let entropy = 0;
  for (const w of nodeWeights) {
    if (w <= 0) continue;
    const p = w / total;
    entropy -= p * Math.log2(p);
  }
  return Number(entropy.toFixed(2));
}

export function buildPrivacySummary(params: {
  mode: TunnelMode;
  separateCalls: number;
  batchedCalls: number;
  packetBytes: number;
  blockedAttempts: number;
  directRequests: number;
}): PrivacySummary {
  const ratio = `${params.separateCalls} -> ${params.batchedCalls}`;
  const bullets: string[] = [];
  if (params.mode === 'live-nym') {
    bullets.push('Requests travel through the Nym mixnet. Servers see the Nym exit IP, not yours.');
    bullets.push(`${params.separateCalls} lookups are merged into ${params.batchedCalls} request, padded to ${params.packetBytes || 2048}-byte blocks.`);
    bullets.push(`Direct (non-Nym) requests: ${params.directRequests}. Blocked attempts: ${params.blockedAttempts}.`);
  } else if (params.mode === 'demo-direct') {
    bullets.push('DEMO MODE: requests go straight to the RPC node. Your IP is NOT hidden.');
    bullets.push('Padding and batching still work. Switch to live Nym mode for IP privacy.');
    bullets.push(`Direct requests so far: ${params.directRequests}.`);
  } else {
    bullets.push('Not connected. Every request is blocked (fail-closed).');
    bullets.push('Nothing is sent until you connect the Nym tunnel.');
    bullets.push(`Blocked attempts: ${params.blockedAttempts}.`);
  }
  return { batchedCallRatio: ratio, uniformPacketBytes: params.packetBytes, bullets };
}
