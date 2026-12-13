// Only the isolated sandbox subset used by the test checkout.
declare module '@cashfreepayments/cashfree-js' {
  export function load(config: { mode: 'sandbox' }): Promise<{
    checkout(options: { paymentSessionId: string; redirectTarget: '_modal' }): Promise<unknown>;
  } | null>;
}
