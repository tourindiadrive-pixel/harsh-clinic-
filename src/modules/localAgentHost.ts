/** Node-only integration harness. No listener, RPC transport, model or approval issuer. */
import { AsyncLocalStorage } from 'node:async_hooks';
import { createMcpGateway, mcpHandlers, type GatewayConfig } from './mcpGateway';
import { processAgentUtterance, type AgentBooking } from './aiAgent';
import { z } from 'zod';

const speech = z.strictObject({
  channel: z.enum(['voice', 'chat']),
  language: z.enum(['hi', 'en', 'hinglish']),
  text: z.string().min(1).max(512),
});

type LocalConfig = Pick<GatewayConfig, 'audit' | 'confirmationKey' | 'mode' | 'enabled'> & {
  port: number;
  hostKey: Uint8Array;
};

export function createLocalAgentHost(config: LocalConfig) {
  const sessions = new AsyncLocalStorage<string>();
  if (config.mode !== 'local-test' || config.enabled !== true || !Number.isInteger(config.port) ||
      config.port < 1024 || config.port > 65535 || typeof config.audit !== 'function' ||
      !(config.hostKey instanceof Uint8Array) || config.hostKey.length !== 32 ||
      !(config.confirmationKey instanceof Uint8Array) || config.confirmationKey.length !== 32 ||
      Buffer.from(config.hostKey).equals(config.confirmationKey)) throw new Error('Agent host disabled');
  const origin = `http://127.0.0.1:${config.port}`;
  const hostKey = Buffer.from(config.hostKey).toString('hex');
  async function post(path: string, args: unknown, signal: AbortSignal, headers: Record<string,string> = {}) {
    const session = sessions.getStore();
    if (!session || !/^[a-zA-Z0-9_-]{43}$/.test(session)) return null;
    const response = await fetch(`${origin}/api/v1/agents/${path}`, {
      signal, redirect: 'error', method: 'POST', body: JSON.stringify(args),
      headers: {
        'Content-Type': 'application/json', 'X-Agent-Host': hostKey,
        Cookie: `precure_session=${session}`,
        ...headers,
      },
    });
    if (response.status >= 500) throw new Error('Agent service unavailable');
    return response.ok ? response.json() : null;
  }
  const gateway = createMcpGateway({
    mode: 'local-test', enabled: true, supported: ['check_availability', 'book_appointment'],
    confirmationKey: Buffer.from(config.confirmationKey), audit: config.audit,
    authenticate: signal => post('session', {}, signal),
    services: {
      availability: (args, ctx) => post('tools/check_availability', args, ctx.signal),
      resolve(action, ctx) {
        if (action.toolName !== 'book_appointment') return Promise.resolve(null);
        const { hold_id, patient_id, idempotency_key } = action.arguments;
        return post('resolve', { hold_id, patient_id, idempotency_key }, ctx.signal);
      },
      async apply(action, ctx) {
        if (action.toolName !== 'book_appointment') return { accepted: false };
        return await post('tools/book_appointment', action.arguments, ctx.signal,
          { 'Idempotency-Key': action.arguments.idempotency_key,
            'X-Agent-Correlation': ctx.correlationId, 'X-Agent-Body-Hash': ctx.bodyHash }) ?? { accepted: false };
      },
    },
  });
  const handlers = mcpHandlers(gateway);
  // Only the trusted host supplies the session and already-approved action. Neither
  // is parsed from tool params, conversation state or the transcript.
  return {
    list: (session: string) => sessions.run(session, handlers['tools/list']),
    call: (session: string, params: unknown) => sessions.run(session, handlers['tools/call'], params),
    utterance(session: string, input: unknown, approved?: AgentBooking['approvedBooking']) {
      const { text, language } = speech.parse(input);
      return sessions.run(session, () => processAgentUtterance(text, language,
        approved ? { action: 'book' } : null, approved ? { gateway, approvedBooking: approved } : undefined));
    },
  };
}
