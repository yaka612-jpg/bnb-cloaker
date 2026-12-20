import {
  encodeFunctionData,
  decodeFunctionResult,
  formatUnits,
  type Address,
  type Hex,
} from 'viem';

/** BNB Smart Chain Mainnet (Chain ID 56) canonical addresses */
export const BSC_CHAIN_ID = 56;
export const BSC_DEFAULT_RPC = 'https://bsc-dataseed.binance.org';
export const MULTICALL3_ADDRESS: Address = '0xcA11bde05977b3631167028862bE2a173976CA11';
export const BSC_USDT_ADDRESS: Address = '0x55d398326f99059fF775485246999027B3197955';
export const BSC_USDC_ADDRESS: Address = '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d';
export const BSC_WBNB_ADDRESS: Address = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c';
export const CHAINLINK_BNB_USD_FEED: Address = '0x0567F2323251f0Aab15c8dFb1967E4e8A7D42aeE';
export const DEFAULT_DEMO_WALLET: Address = '0x8894E0a0c962CB723c1976a4421c95949bE2D4E3';

const MULTICALL3_ABI = [
  {
    name: 'getEthBalance',
    type: 'function',
    stateMutability: 'view',
    inputs: [{ name: 'addr', type: 'address' }],
    outputs: [{ name: 'balance', type: 'uint256' }],
  },
  {
    name: 'aggregate3',
    type: 'function',
    stateMutability: 'payable',
    inputs: [
      {
        name: 'calls',
        type: 'tuple[]',
        components: [
          { name: 'target', type: 'address' },
          { name: 'allowFailure', type: 'bool' },
          { name: 'callData', type: 'bytes' },
        ],
      },
    ],
    outputs: [
      {
        name: 'returnData',
        type: 'tuple[]',
        components: [
          { name: 'success', type: 'bool' },
          { name: 'returnData', type: 'bytes' },
        ],
      },
    ],
  },
] as const;

const ERC20_BALANCE_ABI = [
  {
    name: 'balanceOf',
    type: 'function',
    stateMutability: 'view',
    inputs: [{ name: 'account', type: 'address' }],
    outputs: [{ name: 'balance', type: 'uint256' }],
  },
] as const;

const CHAINLINK_FEED_ABI = [
  {
    name: 'latestRoundData',
    type: 'function',
    stateMutability: 'view',
    inputs: [],
    outputs: [
      { name: 'roundId', type: 'uint80' },
      { name: 'answer', type: 'int256' },
      { name: 'startedAt', type: 'uint256' },
      { name: 'updatedAt', type: 'uint256' },
      { name: 'answeredInRound', type: 'uint80' },
    ],
  },
] as const;

export interface BscPortfolioSnapshot {
  wallet: Address;
  chainId: number;
  rpcCallsBatched: number;
  rpcCallsSent: number;
  bnbBalance: string;
  usdtBalance: string;
  usdcBalance: string;
  wbnbBalance: string;
  bnbUsdPrice: number;
  totalUsdValue: number;
  fetchedAt: string;
  callTarget: Address;
}

export function encodePortfolioMulticall(wallet: Address): Hex {
  const calls = [
    {
      target: MULTICALL3_ADDRESS,
      allowFailure: true,
      callData: encodeFunctionData({
        abi: MULTICALL3_ABI,
        functionName: 'getEthBalance',
        args: [wallet],
      }),
    },
    {
      target: BSC_USDT_ADDRESS,
      allowFailure: true,
      callData: encodeFunctionData({
        abi: ERC20_BALANCE_ABI,
        functionName: 'balanceOf',
        args: [wallet],
      }),
    },
    {
      target: BSC_USDC_ADDRESS,
      allowFailure: true,
      callData: encodeFunctionData({
        abi: ERC20_BALANCE_ABI,
        functionName: 'balanceOf',
        args: [wallet],
      }),
    },
    {
      target: BSC_WBNB_ADDRESS,
      allowFailure: true,
      callData: encodeFunctionData({
        abi: ERC20_BALANCE_ABI,
        functionName: 'balanceOf',
        args: [wallet],
      }),
    },
    {
      target: CHAINLINK_BNB_USD_FEED,
      allowFailure: true,
      callData: encodeFunctionData({
        abi: CHAINLINK_FEED_ABI,
        functionName: 'latestRoundData',
      }),
    },
  ];

  return encodeFunctionData({
    abi: MULTICALL3_ABI,
    functionName: 'aggregate3',
    args: [calls],
  });
}

export function decodePortfolioMulticall(wallet: Address, rawResult: Hex): BscPortfolioSnapshot {
  const decoded = decodeFunctionResult({
    abi: MULTICALL3_ABI,
    functionName: 'aggregate3',
    data: rawResult,
  });

  const safeUint = (entry: { success: boolean; returnData: Hex }, fn: 'eth' | 'erc20'): bigint => {
    if (!entry?.success || !entry.returnData || entry.returnData === '0x') return 0n;
    if (fn === 'eth') {
      return decodeFunctionResult({
        abi: MULTICALL3_ABI,
        functionName: 'getEthBalance',
        data: entry.returnData,
      });
    }
    return decodeFunctionResult({
      abi: ERC20_BALANCE_ABI,
      functionName: 'balanceOf',
      data: entry.returnData,
    });
  };

  const bnbRaw = safeUint(decoded[0], 'eth');
  const usdtRaw = safeUint(decoded[1], 'erc20');
  const usdcRaw = safeUint(decoded[2], 'erc20');
  const wbnbRaw = safeUint(decoded[3], 'erc20');

  let bnbUsdPrice = 0;
  if (decoded[4]?.success && decoded[4].returnData && decoded[4].returnData !== '0x') {
    const round = decodeFunctionResult({
      abi: CHAINLINK_FEED_ABI,
      functionName: 'latestRoundData',
      data: decoded[4].returnData,
    });
    bnbUsdPrice = Number(round[1]) / 1e8;
  }

  const bnbNum = Number(formatUnits(bnbRaw, 18));
  const usdtNum = Number(formatUnits(usdtRaw, 18));
  const usdcNum = Number(formatUnits(usdcRaw, 18));
  const wbnbNum = Number(formatUnits(wbnbRaw, 18));
  const totalUsdValue = (bnbNum + wbnbNum) * bnbUsdPrice + usdtNum + usdcNum;

  return {
    wallet,
    chainId: BSC_CHAIN_ID,
    rpcCallsBatched: 5,
    rpcCallsSent: 1,
    bnbBalance: bnbNum.toFixed(4),
    usdtBalance: usdtNum.toFixed(2),
    usdcBalance: usdcNum.toFixed(2),
    wbnbBalance: wbnbNum.toFixed(4),
    bnbUsdPrice: Number(bnbUsdPrice.toFixed(2)),
    totalUsdValue: Number(totalUsdValue.toFixed(2)),
    fetchedAt: new Date().toISOString(),
    callTarget: MULTICALL3_ADDRESS,
  };
}

export interface RpcCaller {
  (method: string, params: unknown[]): Promise<unknown>;
}

/**
 * Fetches BNB, USDT, USDC, WBNB balances + live Chainlink BNB/USD price
 * in ONE single Multicall3 RPC call to minimize observable metadata.
 */
export async function fetchBscPortfolioBatched(
  wallet: Address,
  rpcCall: RpcCaller
): Promise<BscPortfolioSnapshot> {
  const callData = encodePortfolioMulticall(wallet);
  const result = (await rpcCall('eth_call', [
    { to: MULTICALL3_ADDRESS, data: callData },
    'latest',
  ])) as Hex;
  return decodePortfolioMulticall(wallet, result);
}
