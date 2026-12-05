// DEMOCRITUS - Whether LLM calls can use the server's API key (GET /api/settings/server-key)

import { useEffect, useState } from 'react';

export interface ServerKeyStatus {
  accessProtected: boolean;
  serverKeyConfigured: boolean;
  serverKeyUsable: boolean;
}

/** null while loading or if the route is unreachable. */
export function useServerKeyStatus(): ServerKeyStatus | null {
  const [status, setStatus] = useState<ServerKeyStatus | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch('/api/settings/server-key')
      .then((r) => (r.ok ? r.json() : null))
      .then((s) => !cancelled && setStatus(s))
      .catch(() => !cancelled && setStatus(null));
    return () => {
      cancelled = true;
    };
  }, []);
  return status;
}
