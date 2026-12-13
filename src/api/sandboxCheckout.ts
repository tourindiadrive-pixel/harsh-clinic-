import { z } from 'zod';
import { CLIENT_RUNTIME_CONFIG } from '../core/config';
import { apiClient } from './apiClient';

// Separate from the production feature flag. No third-party JS in deployed builds.
export const sandboxCheckoutEnabled =
  import.meta.env?.DEV &&
  import.meta.env.VITE_CASHFREE_SANDBOX === '1' &&
  CLIENT_RUNTIME_CONFIG.appEnv === 'development' &&
  CLIENT_RUNTIME_CONFIG.fastApiBaseUrl === '/local-api' &&
  ['127.0.0.1', 'localhost'].includes(location.hostname);

const receipt = z.object({
  environment: z.literal('sandbox'),
  paymentReference: z.string().regex(/^PG\d{6}_[A-F0-9]{12}$/),
  status: z.enum(['ACTIVE', 'SUCCESS', 'FAILED', 'ABANDONED', 'REFUND_REQUIRED', 'EXPIRED', 'TERMINATED']),
  bookingStatus: z.string(),
  paymentSessionId: z
    .string()
    .regex(/^[!-~]{8,2048}$/)
    .optional(),
});

async function sandboxRequest(ref: string, create: boolean, key: string, sessionRef?: string) {
  if (!sandboxCheckoutEnabled || !/^PG\d{6}_[A-F0-9]{12}$/.test(ref)) throw Error('Sandbox disabled');
  const response = await apiClient.requestWithTimeout(
    create ? '/api/v1/payments/attempts' : `/api/v1/payments/${ref}/sync`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(sessionRef ? { 'X-Workspace-Session': sessionRef } : {}) },
      idempotencyKey: key,
      body: JSON.stringify(create ? { paymentReference: ref } : {}),
    },
  );
  if (!response.ok) throw Error('Order not verified');
  const data = receipt.parse(response.data);
  if (data.paymentReference !== ref) throw Error('Reference mismatch');
  return data;
}

export function syncSandboxOrder(ref: string, sessionRef?: string) {
  return sandboxRequest(ref, false, crypto.randomUUID(), sessionRef);
}

export async function runSandboxCheckout(ref: string, key: string, sessionRef?: string) {
  const order = await sandboxRequest(ref, true, key, sessionRef);
  if (
    !order.paymentSessionId ||
    order.bookingStatus !== 'PENDING_PAYMENT' ||
    !['ACTIVE', 'FAILED', 'ABANDONED'].includes(order.status)
  )
    return order;
  if (import.meta.env.DEV) {
    // The loader injects its script on import. Only load after explicit user
    // action and a server-authorized sandbox session. Never persist this session.
    const { load } = await import('@cashfreepayments/cashfree-js');
    const client = await load({ mode: 'sandbox' });
    if (!client) throw Error('Sandbox checkout unavailable');
    await client.checkout({ paymentSessionId: order.paymentSessionId, redirectTarget: '_modal' });
    // The checkout result (including a claimed success) is never payment evidence.
    return syncSandboxOrder(ref, sessionRef);
  }
  throw Error('Sandbox disabled');
}

export function sandboxNotice(status: string, bookingStatus: string) {
  if (status === 'SUCCESS' && bookingStatus === 'CONFIRMED')
    return 'Sandbox payment verified. Test reservation confirmed. No live charge.';
  if (status === 'REFUND_REQUIRED')
    return 'Sandbox payment received without a booking. Refund review required. Do not retry.';
  if (status === 'EXPIRED' || status === 'TERMINATED')
    return 'Sandbox order closed. Contact the desk before booking again.';
  return 'Sandbox payment not confirmed. Verify the existing reference before retrying.';
}
