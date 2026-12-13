// Server only. Never expose issuance as a model tool or ship keys to Vite.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { canonicalJsonStringify } from '../core/resilience';
import type { Identity, Mutation, Target } from './mcpContract';

type Confirmable = Exclude<Mutation, { toolName: 'send_reminder' }>;
export type Intent = {
  [C in Confirmable as C['toolName']]: {
    toolName: C['toolName'];
    arguments: Omit<C['arguments'], 'confirmation_token'>;
  };
}[Confirmable['toolName']];

// Bind the retry key, but exclude the signature so a fresh approval can retry the same operation.
export function canonicalAction(action: Mutation | Intent) {
  return canonicalJsonStringify({
    toolName: action.toolName,
    arguments: { ...action.arguments, confirmation_token: undefined },
  });
}

const lifetime = 120_000;
function signature(key: Uint8Array, actor: Identity, action: Intent, target: Target, expires: number) {
  if (key.byteLength < 32) throw new Error('Confirmation signing unavailable');
  return createHmac('sha256', key)
    .update(
      JSON.stringify([
        'precure:mcp:v1',
        actor.orgId,
        actor.accountId,
        actor.role,
        canonicalAction(action),
        target.branchId,
        target.patientId,
        target.amountPaise,
        target.version,
        expires,
        ...(target.selection === undefined ? [] : [target.selection]),
      ])
    )
    .digest();
}

/** Trusted approval handler only, after explicit review of this exact service quote. */
export function signApprovedIntent(key: Uint8Array, actor: Identity, action: Intent, target: Target) {
  const expires = Date.now() + lifetime;
  return `${expires}.${signature(key, actor, action, target, expires).toString('hex')}`;
}

export function confirmed(key: Uint8Array, actor: Identity, action: Confirmable, target: Target) {
  const [timestamp, mac] = action.arguments.confirmation_token.split('.');
  const expires = Number(timestamp);
  const remaining = expires - Date.now();
  return (
    remaining > 0 &&
    remaining <= lifetime &&
    timingSafeEqual(signature(key, actor, action, target, expires), Buffer.from(mac, 'hex'))
  );
}
