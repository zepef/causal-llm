// A key left in localStorage by older versions is moved to the httpOnly cookie
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSettingsStore } from '@/stores/settingsStore';

const LEGACY_KEY = 'democritus-legacy-api-key';
const NO_KEY = { userKey: false, hint: null, serverKey: false };
const SAVED = { userKey: true, hint: '…1234', serverKey: false };

const stored = new Map<string, string>();

/** The server's answer to the POST that moves the key; GET reports no key. */
function answerMigrationWith(status: number, body: unknown) {
  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) =>
    init?.method === 'POST' ? Response.json(body, { status }) : Response.json(NO_KEY)
  );
}

beforeEach(() => {
  stored.clear();
  stored.set(LEGACY_KEY, 'sk-ant-old-1234');
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('legacy API key migration', () => {
  it('removes the old key once it is in the cookie', async () => {
    answerMigrationWith(200, SAVED);
    await useSettingsStore.getState().refreshApiKeyStatus();
    expect(stored.has(LEGACY_KEY)).toBe(false);
    expect(useSettingsStore.getState().apiKeyStatus).toEqual(SAVED);
  });

  it.each([400, 401])('removes a key the server rejects with %i', async (status) => {
    answerMigrationWith(status, { error: 'Invalid API key' });
    await useSettingsStore.getState().refreshApiKeyStatus();
    expect(stored.has(LEGACY_KEY)).toBe(false);
  });

  it.each([403, 429, 502])('keeps the key for the next page load on a %i', async (status) => {
    answerMigrationWith(status, { error: 'Refused' });
    await useSettingsStore.getState().refreshApiKeyStatus();
    expect(stored.get(LEGACY_KEY)).toBe('sk-ant-old-1234');
    expect(useSettingsStore.getState().apiKeyStatus).toEqual(NO_KEY);
  });
});
