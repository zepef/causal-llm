// DEMOCRITUS - Settings state management
// Stores user preferences and API configuration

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

interface SettingsState {
  // API Configuration
  anthropicApiKey: string;

  // LLM Settings
  llmModel: LlmModelId;
  maxTokens: number;

  // Pipeline Settings
  maxTopicDepth: number;
  questionsPerTopic: number;
  statementsPerQuestion: number;

  // Visualization Settings
  graphDimensions: 2 | 3;
  showEdgeLabels: boolean;
  nodeSize: number;

  // Actions
  setAnthropicApiKey: (key: string) => void;
  setLlmModel: (model: SettingsState['llmModel']) => void;
  setMaxTokens: (tokens: number) => void;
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

export function migrateSettings(persisted: unknown, version = 0): Partial<SettingsState> {
  const state = { ...((persisted ?? {}) as Record<string, unknown>) };
  delete state.temperature;
  if (!isLlmModelId(state.llmModel)) state.llmModel = DEFAULT_MODEL;
  // v0 budgets (1024-8192) were sized before adaptive thinking, whose tokens
  // count against max_tokens: reset them rather than keep a truncating value.
  state.maxTokens =
    version >= 1 && typeof state.maxTokens === 'number'
      ? clampMaxTokens(state.maxTokens)
      : DEFAULT_MAX_TOKENS;
  return state as Partial<SettingsState>;
}

const defaultSettings = {
  anthropicApiKey: '',
  llmModel: DEFAULT_MODEL,
  maxTokens: DEFAULT_MAX_TOKENS,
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

      setAnthropicApiKey: (key) => set({ anthropicApiKey: key }),
      setLlmModel: (model) => set({ llmModel: model }),
      setMaxTokens: (tokens) => set({ maxTokens: clampMaxTokens(tokens) }),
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
      version: 1,
      // v0 stored retired model IDs, a 1024-8192 token range and a temperature
      // that current models reject: map them onto the v1 shape.
      migrate: (persisted, version) => migrateSettings(persisted, version),
    }
  )
);

// Selector for API key availability
export const useHasApiKey = () => useSettingsStore((state) => !!state.anthropicApiKey);

/**
 * LLM options to send with every /api/llm/* request, read at call time so
 * callbacks never hold stale settings.
 */
export function getLlmRequestOptions(): LlmRequestOptions {
  const { anthropicApiKey, llmModel, maxTokens } = useSettingsStore.getState();
  return {
    apiKey: anthropicApiKey || undefined,
    model: llmModel,
    maxTokens,
  };
}
