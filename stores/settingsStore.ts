// DEMOCRITUS - Settings state management
// Stores user preferences. The Anthropic API key is not kept here: it lives in
// an httpOnly cookie managed by /api/settings/api-key, out of reach of page
// scripts, and this store only knows whether a key is available.

import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  DEFAULT_MAX_TOKENS,
  DEFAULT_MODEL,
  MAX_MAX_TOKENS,
  MIN_MAX_TOKENS,
  isLlmModelId,
  type LlmModelId,
  type LlmRequestOptions,
} from '@/lib/llm/models';

export interface ApiKeyStatus {
  /** A key saved by the user in this browser (cookie) */
  userKey: boolean;
  /** Last characters of the saved key, to recognise it */
  hint: string | null;
  /** The server's ANTHROPIC_API_KEY is set and may be used for this caller */
  serverKey: boolean;
}

// A key persisted by older versions in the settings blob. The migration moves
// it to this entry of its own, and refreshApiKeyStatus() deletes the entry
// once the key is in the cookie, or once the server has rejected it: any
// other failure (network, rate limit, 403) keeps it for the next page load.
const LEGACY_KEY_STORAGE = 'democritus-legacy-api-key';
// Statuses that mean the key itself is unusable, so keeping it is pointless.
// Not 403: the origin check answers it too, without having looked at the key.
const REJECTED_KEY_STATUSES = new Set([400, 401]);
let legacyMigration: Promise<ApiKeyStatus | null> | null = null;

function legacyStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

class StatusError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function readStatus(response: Response): Promise<ApiKeyStatus> {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new StatusError(data.error || `Request failed (${response.status})`, response.status);
  return data as ApiKeyStatus;
}

/** Move a key left by older versions into the cookie; null when there is none or it could not be moved. */
async function migrateLegacyKey(): Promise<ApiKeyStatus | null> {
  const storage = legacyStorage();
  const key = storage?.getItem(LEGACY_KEY_STORAGE)?.trim();
  if (!storage || !key) return null;
  try {
    const status = await readStatus(await fetch('/api/settings/api-key', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey: key }),
    }));
    storage.removeItem(LEGACY_KEY_STORAGE);
    return status;
  } catch (error) {
    if (error instanceof StatusError && REJECTED_KEY_STATUSES.has(error.status)) {
      storage.removeItem(LEGACY_KEY_STORAGE);
    }
    console.warn('Could not move the stored API key to a secure cookie:', error);
    return null;
  }
}

interface SettingsState {
  // API key availability (not persisted, always read from the server)
  apiKeyStatus: ApiKeyStatus | null;
  /** Why the last status request failed; null once a status was read */
  apiKeyStatusError: string | null;

  // LLM Settings
  llmModel: LlmModelId;
  maxTokens: number;
  /** Parallel LLM requests in batch operations and the auto-run pipeline. */
  llmConcurrency: number;

  // Pipeline Settings
  maxTopicDepth: number;
  questionsPerTopic: number;
  statementsPerQuestion: number;

  // Visualization Settings
  graphDimensions: 2 | 3;
  showEdgeLabels: boolean;
  nodeSize: number;

  // Actions
  refreshApiKeyStatus: () => Promise<void>;
  saveApiKey: (key: string) => Promise<void>;
  removeApiKey: () => Promise<void>;
  setLlmModel: (model: SettingsState['llmModel']) => void;
  setMaxTokens: (tokens: number) => void;
  setLlmConcurrency: (n: number) => void;
  setMaxTopicDepth: (depth: number) => void;
  setQuestionsPerTopic: (count: number) => void;
  setStatementsPerQuestion: (count: number) => void;
  setGraphDimensions: (dims: 2 | 3) => void;
  setShowEdgeLabels: (show: boolean) => void;
  setNodeSize: (size: number) => void;
  resetToDefaults: () => void;
}

function clampMaxTokens(tokens: number): number {
  if (!Number.isFinite(tokens)) return DEFAULT_MAX_TOKENS;
  return Math.min(MAX_MAX_TOKENS, Math.max(MIN_MAX_TOKENS, Math.round(tokens)));
}

export const MIN_CONCURRENCY = 1;
export const MAX_CONCURRENCY = 8;
export const DEFAULT_CONCURRENCY = 3;

function clampConcurrency(n: unknown): number {
  if (typeof n !== 'number' || !Number.isFinite(n)) return DEFAULT_CONCURRENCY;
  return Math.min(MAX_CONCURRENCY, Math.max(MIN_CONCURRENCY, Math.round(n)));
}

export function migrateSettings(persisted: unknown, version = 0): Partial<SettingsState> {
  const state = { ...((persisted ?? {}) as Record<string, unknown>) };
  delete state.temperature;
  // v0-v2 stored the API key in plain text in the settings: set it aside
  // until refreshApiKeyStatus() has moved it to the httpOnly cookie
  if (typeof state.anthropicApiKey === 'string' && state.anthropicApiKey.trim()) {
    legacyStorage()?.setItem(LEGACY_KEY_STORAGE, state.anthropicApiKey.trim());
  }
  delete state.anthropicApiKey;
  if (!isLlmModelId(state.llmModel)) state.llmModel = DEFAULT_MODEL;
  // v0 budgets (1024-8192) were sized before adaptive thinking, whose tokens
  // count against max_tokens: reset them rather than keep a truncating value.
  state.maxTokens =
    version >= 1 && typeof state.maxTokens === 'number'
      ? clampMaxTokens(state.maxTokens)
      : DEFAULT_MAX_TOKENS;
  state.llmConcurrency = clampConcurrency(state.llmConcurrency);
  return state as Partial<SettingsState>;
}

const defaultSettings = {
  llmModel: DEFAULT_MODEL,
  maxTokens: DEFAULT_MAX_TOKENS,
  llmConcurrency: DEFAULT_CONCURRENCY,
  maxTopicDepth: 3,
  questionsPerTopic: 5,
  statementsPerQuestion: 3,
  graphDimensions: 3 as const,
  showEdgeLabels: true,
  nodeSize: 5,
};

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      ...defaultSettings,
      apiKeyStatus: null,
      apiKeyStatusError: null,

      refreshApiKeyStatus: async () => {
        // One migration at a time (effects can run twice in development)
        legacyMigration ??= migrateLegacyKey().finally(() => {
          legacyMigration = null;
        });
        const migrated = await legacyMigration;
        if (migrated) {
          set({ apiKeyStatus: migrated, apiKeyStatusError: null });
          return;
        }
        try {
          set({ apiKeyStatus: await readStatus(await fetch('/api/settings/api-key')), apiKeyStatusError: null });
        } catch (error) {
          console.error('Failed to read API key status:', error);
          // Keep the last known status, but stop showing "checking" forever
          set({ apiKeyStatusError: error instanceof Error ? error.message : 'Request failed' });
        }
      },
      saveApiKey: async (key) => {
        const status = await readStatus(await fetch('/api/settings/api-key', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ apiKey: key }),
        }));
        set({ apiKeyStatus: status, apiKeyStatusError: null });
      },
      removeApiKey: async () => {
        set({
          apiKeyStatus: await readStatus(await fetch('/api/settings/api-key', { method: 'DELETE' })),
          apiKeyStatusError: null,
        });
      },
      setLlmModel: (model) => set({ llmModel: model }),
      setMaxTokens: (tokens) => set({ maxTokens: clampMaxTokens(tokens) }),
      setLlmConcurrency: (n) => set({ llmConcurrency: clampConcurrency(n) }),
      setMaxTopicDepth: (depth) => set({ maxTopicDepth: depth }),
      setQuestionsPerTopic: (count) => set({ questionsPerTopic: count }),
      setStatementsPerQuestion: (count) => set({ statementsPerQuestion: count }),
      setGraphDimensions: (dims) => set({ graphDimensions: dims }),
      setShowEdgeLabels: (show) => set({ showEdgeLabels: show }),
      setNodeSize: (size) => set({ nodeSize: size }),
      resetToDefaults: () => set(defaultSettings),
    }),
    {
      name: 'democritus-settings',
      version: 3,
      // v0 stored retired model IDs, a 1024-8192 token range and a temperature
      // that current models reject: map them onto the v1 shape. v2 adds
      // llmConcurrency. v3 moves the API key out of the settings (cookie).
      migrate: (persisted, version) => migrateSettings(persisted, version) as SettingsState,
      // Only preferences are stored; the key status always comes from the server
      partialize: (state) => {
        const { apiKeyStatus, apiKeyStatusError, ...rest } = state;
        void apiKeyStatus;
        void apiKeyStatusError;
        return rest;
      },
    }
  )
);

/**
 * Whether LLM calls have a key: the user's saved key or a usable server key.
 * True while the status is unknown, so the server gives the authoritative answer.
 */
export const useHasApiKey = () =>
  useSettingsStore((state) => !state.apiKeyStatus || state.apiKeyStatus.userKey || state.apiKeyStatus.serverKey);

/**
 * LLM options to send with every /api/llm/* request, read at call time so
 * callbacks never hold stale settings. The key travels in its cookie.
 */
export function getLlmRequestOptions(): LlmRequestOptions {
  const { llmModel, maxTokens } = useSettingsStore.getState();
  return {
    model: llmModel,
    maxTokens,
  };
}
