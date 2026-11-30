export type CronAlertCondition = 'above' | 'below' | 'cross';
export type CronAlertSource = 'binance' | 'okx' | 'dex' | 'yahoo';

export interface EvaluableAlert {
  active: boolean;
  triggered?: boolean;
  triggeredAt?: number | null;
  condition: CronAlertCondition;
  targetPrice: number;
}

const BINANCE_COMPACT_RE = /^[A-Z0-9]{1,16}(USDT|USDC|EUR)$/;
const BINANCE_SLASH_RE = /^([A-Z0-9]{1,16})\/(USDT|USDC|EUR|USD)$/;
const OKX_CANONICAL_RE = /^OKX:([A-Z0-9]{1,20})-(USDT|USDC|EUR)$/;
const DEX_CANONICAL_RE =
  /^DEX:(solana|eth|base|arbitrum|bsc|polygon|avax|optimism|sui|ton):([A-Z0-9]{1,16}):([a-zA-Z0-9]{20,66})$/;

const DEX_CHAIN_SHORT_LABELS: Record<string, string> = {
  solana: 'SOL',
  eth: 'ETH',
  base: 'BASE',
  arbitrum: 'ARB',
  bsc: 'BSC',
  polygon: 'POL',
  avax: 'AVAX',
  optimism: 'OP',
  sui: 'SUI',
  ton: 'TON',
};

export function resolveServerAlertSource(symbol: string): CronAlertSource {
  const trimmed = symbol.trim();
  if (DEX_CANONICAL_RE.test(trimmed)) return 'dex';
  const upper = trimmed.toUpperCase();
  if (OKX_CANONICAL_RE.test(upper)) return 'okx';
  if (BINANCE_COMPACT_RE.test(upper) || BINANCE_SLASH_RE.test(upper)) return 'binance';
  return 'yahoo';
}

export function escapeTelegramHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function formatTelegramPrice(price: number): string {
  if (!Number.isFinite(price)) return '0';
  const abs = Math.abs(price);
  let decimals = 2;
  if (abs === 0) decimals = 2;
  else if (abs < 0.0001) decimals = 8;
  else if (abs < 0.01) decimals = 6;
  else if (abs < 1) decimals = 4;
  else if (abs < 100) decimals = 3;
  else decimals = 2;

  return price.toLocaleString('en-US', {
    minimumFractionDigits: Math.min(2, decimals),
    maximumFractionDigits: decimals,
  });
}

export function formatTelegramSymbolLabel(symbol: string): string {
  const trimmed = symbol.trim();
  const dexMatch = DEX_CANONICAL_RE.exec(trimmed);
  if (dexMatch) {
    const chainLabel = DEX_CHAIN_SHORT_LABELS[dexMatch[1]] ?? dexMatch[1].toUpperCase();
    return `${dexMatch[2]} (${chainLabel} DEX)`;
  }

  const upper = trimmed.toUpperCase();
  const okxMatch = OKX_CANONICAL_RE.exec(upper);
  if (okxMatch) {
    return `${okxMatch[1]}/${okxMatch[2]} (OKX)`;
  }

  if (BINANCE_SLASH_RE.test(upper)) {
    return upper;
  }

  const binanceMatch = /^([A-Z0-9]{1,16})(USDT|USDC|EUR)$/.exec(upper);
  if (binanceMatch) {
    return `${binanceMatch[1]}/${binanceMatch[2]}`;
  }

  return upper;
}

export function formatConditionVerb(condition: CronAlertCondition): string {
  switch (condition) {
    case 'above':
      return 'crossed above';
    case 'below':
      return 'crossed below';
    case 'cross':
      return 'crossed';
  }
}

export function evaluateServerAlertTrigger(
  alert: EvaluableAlert,
  previousPrice: number | null,
  currentPrice: number
): boolean {
  if (!alert.active || alert.triggered === true || alert.triggeredAt !== null && alert.triggeredAt !== undefined) {
    return false;
  }
  if (!Number.isFinite(currentPrice) || currentPrice <= 0) return false;
  if (!Number.isFinite(alert.targetPrice) || alert.targetPrice <= 0) return false;

  if (alert.condition === 'above') {
    return currentPrice >= alert.targetPrice;
  }

  if (alert.condition === 'below') {
    return currentPrice <= alert.targetPrice;
  }

  if (previousPrice === null || !Number.isFinite(previousPrice) || previousPrice <= 0) {
    const relDiff = Math.abs(currentPrice - alert.targetPrice) / alert.targetPrice;
    return relDiff <= 0.0005;
  }

  const crossedUp = previousPrice < alert.targetPrice && currentPrice >= alert.targetPrice;
  const crossedDown = previousPrice > alert.targetPrice && currentPrice <= alert.targetPrice;
  return crossedUp || crossedDown;
}

export function formatTelegramAlertMessage(params: {
  symbol: string;
  condition: CronAlertCondition;
  targetPrice: number;
  triggeredPrice: number;
  note?: string;
}): string {
  const ticker = escapeTelegramHtml(formatTelegramSymbolLabel(params.symbol));
  const verb = formatConditionVerb(params.condition);
  const currentFmt = formatTelegramPrice(params.triggeredPrice);
  const targetFmt = formatTelegramPrice(params.targetPrice);

  const lines = [
    `🔔 <b>VinnieView Price Alert</b>`,
    `<b>${ticker}</b> ${verb} <b>$${targetFmt}</b>`,
    `Triggered Price: <code>$${currentFmt}</code>`,
    `Target Price: <code>$${targetFmt}</code>`,
  ];

  const cleanNote = typeof params.note === 'string' ? params.note.trim().slice(0, 200) : '';
  if (cleanNote) {
    lines.push(`Note: ${escapeTelegramHtml(cleanNote)}`);
  }

  return lines.join('\n');
}

export function formatTelegramTestMessage(userEmail?: string | null): string {
  const timestamp = new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  const lines = [
    `✅ <b>VinnieView Telegram Connected</b>`,
    `Your Telegram alert delivery is working.`,
    `Sent: <code>${escapeTelegramHtml(timestamp)}</code>`,
  ];
  if (userEmail && userEmail.trim()) {
    lines.push(`Account: ${escapeTelegramHtml(userEmail.trim())}`);
  }
  return lines.join('\n');
}
