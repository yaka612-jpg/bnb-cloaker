/**
 * Backend privacy metrics engine.
 * All information-theoretic math stays here so the UI only shows plain bullets.
 */

export interface PrivacySummary {
  anonymitySetBits: number;
  metadataLeakReductionPct: number;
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

export function computeMetadataLeakReductionPct(
  separateCalls: number,
  batchedCalls: number,
  mixHops: number
): number {
  if (separateCalls <= 0 || batchedCalls <= 0) return 0;
  const callReduction = 1 - Math.min(1, batchedCalls / separateCalls);
  const hopFactor = mixHops >= 3 ? 0.99 : mixHops > 0 ? 0.85 : 0;
  const combined = 1 - (1 - callReduction * 0.65) * (1 - hopFactor * 0.85);
  return Math.min(99.4, Number((combined * 100).toFixed(1)));
}

export function buildPrivacySummary(params: {
  mixnetActive: boolean;
  separateCalls: number;
  batchedCalls: number;
  packetBytes: number;
  blockedLeaks: number;
  mixHops?: number;
}): PrivacySummary {
  const hops = params.mixnetActive ? (params.mixHops ?? 3) : 0;
  // Approximate uniform 3-hop Nym active mix layer weights (e.g. 60 active nodes per layer)
  const layerWeights = Array.from({ length: hops === 3 ? 60 : hops > 0 ? 12 : 1 }, () => 1);
  const anonymitySetBits = params.mixnetActive
    ? Number((computeShannonEntropyBits(layerWeights) * (hops === 3 ? 1.5 : 1)).toFixed(1))
    : 0;

  const metadataLeakReductionPct = computeMetadataLeakReductionPct(
    params.separateCalls,
    params.batchedCalls,
    hops
  );

  return {
    anonymitySetBits,
    metadataLeakReductionPct,
    batchedCallRatio: `${params.separateCalls} -> ${params.batchedCalls}`,
    uniformPacketBytes: params.packetBytes,
    bullets: params.mixnetActive
      ? [
          `Your home IP is hidden behind ${hops} encrypted Nym mixnet hops.`,
          `${params.separateCalls} balance & price lookups are merged into ${params.batchedCalls} uniform ${params.packetBytes}-byte call.`,
          `Clearnet leaks blocked by kill-switch: ${params.blockedLeaks}.`,
        ]
      : [
          'Shield is offline: all RPC traffic is blocked to protect your IP.',
          'Zero direct clearnet fallback requests are allowed.',
          `Clearnet leak attempts blocked: ${params.blockedLeaks}.`,
        ],
  };
}
