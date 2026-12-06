'use client';

// DEMOCRITUS - Loads the API key status once per page load (and moves a key
// left in localStorage by older versions into the httpOnly cookie).

import { useEffect } from 'react';
import { useSettingsStore } from '@/stores/settingsStore';

export function ApiKeyStatusSync() {
  const refreshApiKeyStatus = useSettingsStore((s) => s.refreshApiKeyStatus);
  useEffect(() => {
    refreshApiKeyStatus();
  }, [refreshApiKeyStatus]);
  return null;
}
