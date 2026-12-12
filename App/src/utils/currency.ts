export function isStellarAmount(amount: unknown): amount is string {
  return typeof amount === 'string' && /^\d+(?:\.\d{1,7})?$/.test(amount);
}

export function formatUSDC(amount: string | number): string {
  const [whole, fractional = ''] = (typeof amount === 'number' ? amount.toFixed(7) : amount).split('.');
  const fraction = fractional.replace(/0+$/, '').padEnd(2, '0');
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${fraction} USDC`;
}
