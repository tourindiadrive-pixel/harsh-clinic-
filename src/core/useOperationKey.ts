import { useRef } from 'react';
import { createCorrelationId } from './errors';
import { canonicalJsonStringify } from './resilience';

// Keep the same key when retrying after an ambiguous outcome, not per click.
export function useOperationKey(prefix: string) {
  const keys = useRef(new Map<string, string>());
  return (payload: unknown) => {
    const fingerprint = canonicalJsonStringify(payload);
    const previous = keys.current.get(fingerprint);
    if (previous) return previous;
    const key = createCorrelationId(prefix);
    keys.current.set(fingerprint, key);
    return key;
  };
}
