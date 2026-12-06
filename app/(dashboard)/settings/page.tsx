'use client';

// DEMOCRITUS - Settings Page
// Configure API keys, LLM parameters, and visualization options

import { useState, useSyncExternalStore } from 'react';
import { useServerKeyStatus } from '@/hooks/useServerKeyStatus';
import { useSettingsStore, MIN_CONCURRENCY, MAX_CONCURRENCY, type ApiKeyStatus } from '@/stores/settingsStore';
import { ExportImport } from '@/components/ui/ExportImport';
import { LLM_MODELS, MIN_MAX_TOKENS, MAX_MAX_TOKENS, type LlmModelId } from '@/lib/llm/models';

type KeyActionStatus = 'idle' | 'busy' | 'success' | 'error';
type ServerKeyStatus = ReturnType<typeof useServerKeyStatus>;

function keyStatusText(status: ApiKeyStatus | null, error: string | null): string {
  if (status === null) return error ? `Could not read the key status: ${error}` : 'Checking key status...';
  if (status.userKey) return `A key ending in ${status.hint} is saved for this browser.`;
  if (status.serverKey) return 'No key saved here: the server key (ANTHROPIC_API_KEY) is used.';
  return 'No API key configured.';
}

function serverKeyText(serverKey: NonNullable<ServerKeyStatus>): string {
  if (serverKey.serverKeyUsable) return 'Optional: without a key here, requests use the server key.';
  if (serverKey.serverKeyConfigured) {
    return 'Required: the server has a key, but it is only used when the app is protected by APP_PASSWORD.';
  }
  return 'Required: the server has no API key.';
}

function statusColor(status: KeyActionStatus): string {
  if (status === 'success') return 'text-green-400';
  if (status === 'error') return 'text-red-400';
  return 'text-gray-400';
}

// Nothing to subscribe to: the snapshot only differs between server and client
const subscribeToNothing = () => () => {};

export default function SettingsPage() {
  // False while rendering on the server and hydrating, true afterwards: the
  // persisted settings are only known in the browser, so the form waits for it
  const mounted = useSyncExternalStore(subscribeToNothing, () => true, () => false);
  const [showApiKey, setShowApiKey] = useState(false);
  const [newApiKey, setNewApiKey] = useState('');
  const [keyStatus, setKeyStatus] = useState<KeyActionStatus>('idle');
  const [keyMessage, setKeyMessage] = useState('');

  const {
    apiKeyStatus,
    apiKeyStatusError,
    refreshApiKeyStatus,
    llmModel,
    maxTokens,
    llmConcurrency,
    maxTopicDepth,
    questionsPerTopic,
    statementsPerQuestion,
    graphDimensions,
    showEdgeLabels,
    nodeSize,
    saveApiKey,
    removeApiKey,
    setLlmModel,
    setMaxTokens,
    setLlmConcurrency,
    setMaxTopicDepth,
    setQuestionsPerTopic,
    setStatementsPerQuestion,
    setGraphDimensions,
    setShowEdgeLabels,
    setNodeSize,
    resetToDefaults,
  } = useSettingsStore();

  const serverKey = useServerKeyStatus();

  const run = async (busyMessage: string, action: () => Promise<string>) => {
    setKeyStatus('busy');
    setKeyMessage(busyMessage);
    try {
      setKeyMessage(await action());
      setKeyStatus('success');
    } catch (error) {
      setKeyStatus('error');
      setKeyMessage(error instanceof Error ? error.message : 'Request failed');
    }
  };

  const handleSaveKey = () => {
    if (!newApiKey.trim()) {
      setKeyStatus('error');
      setKeyMessage('Please enter an API key first');
      return;
    }
    run('Validating and saving key...', async () => {
      await saveApiKey(newApiKey.trim());
      setNewApiKey('');
      return 'API key is valid and saved';
    });
  };

  const handleTestKey = () =>
    run('Testing connection...', async () => {
      const response = await fetch('/api/settings/test-api-key', { method: 'POST' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Invalid API key');
      return 'API key is valid!';
    });

  const handleRemoveKey = () =>
    run('Removing key...', async () => {
      await removeApiKey();
      return 'Saved API key removed';
    });

  // Unknown because the status request failed: let the Test button ask the server
  const hasUsableKey = apiKeyStatus
    ? apiKeyStatus.userKey || apiKeyStatus.serverKey
    : apiKeyStatusError !== null;

  if (!mounted) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full" />
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto space-y-8">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold">Settings</h1>
        <p className="text-gray-400 mt-1">Configure your DEMOCRITUS instance</p>
      </div>

      {/* API Configuration */}
      <section className="bg-gray-800 rounded-lg p-6">
        <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
          <span className="text-2xl">🔑</span>
          API Configuration
        </h2>

        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-300 mb-2">
              Anthropic API Key
            </label>
            <p className="mb-3 text-sm text-gray-400">
              {keyStatusText(apiKeyStatus, apiKeyStatusError)}
              {apiKeyStatusError && (
                <button onClick={() => refreshApiKeyStatus()} className="ml-2 text-blue-400 hover:underline">
                  Retry
                </button>
              )}
            </p>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <input
                  type={showApiKey ? 'text' : 'password'}
                  value={newApiKey}
                  onChange={(e) => setNewApiKey(e.target.value)}
                  placeholder={apiKeyStatus?.userKey ? 'Enter a new key to replace it' : 'sk-ant-...'}
                  autoComplete="off"
                  className="w-full px-4 py-2 bg-gray-900 border border-gray-700 rounded-lg focus:outline-none focus:border-blue-500 pr-20"
                />
                <button
                  onClick={() => setShowApiKey(!showApiKey)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-white text-sm"
                >
                  {showApiKey ? 'Hide' : 'Show'}
                </button>
              </div>
              <button
                onClick={handleSaveKey}
                disabled={keyStatus === 'busy' || !newApiKey.trim()}
                className="px-4 py-2 bg-green-600 hover:bg-green-700 disabled:bg-gray-600 rounded-lg text-sm"
              >
                Save
              </button>
              <button
                onClick={handleTestKey}
                disabled={keyStatus === 'busy' || !hasUsableKey}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-gray-600 rounded-lg text-sm"
              >
                {keyStatus === 'busy' ? 'Working...' : 'Test'}
              </button>
              {apiKeyStatus?.userKey && (
                <button
                  onClick={handleRemoveKey}
                  disabled={keyStatus === 'busy'}
                  className="px-4 py-2 bg-gray-700 hover:bg-red-700 disabled:bg-gray-600 rounded-lg text-sm"
                >
                  Remove
                </button>
              )}
            </div>
            {keyMessage && <p className={`mt-2 text-sm ${statusColor(keyStatus)}`}>{keyMessage}</p>}
            {serverKey && (
              <p className={`mt-2 text-xs ${serverKey.serverKeyUsable || apiKeyStatus?.userKey ? 'text-gray-400' : 'text-amber-400'}`}>
                {serverKeyText(serverKey)}
              </p>
            )}
            <p className="mt-2 text-xs text-gray-500">
              The key is checked with Anthropic, then kept in an httpOnly cookie that page scripts cannot read.
              Get your API key from{' '}
              <a href="https://console.anthropic.com/" target="_blank" rel="noopener noreferrer" className="text-blue-400 hover:underline">
                console.anthropic.com
              </a>
            </p>
          </div>
        </div>
      </section>

      {/* LLM Settings */}
      <section className="bg-gray-800 rounded-lg p-6">
        <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
          <span className="text-2xl">🤖</span>
          LLM Settings
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div>
            <label className="block text-sm font-medium text-gray-300 mb-2">
              Model
            </label>
            <select
              value={llmModel}
              onChange={(e) => setLlmModel(e.target.value as LlmModelId)}
              className="w-full px-4 py-2 bg-gray-900 border border-gray-700 rounded-lg focus:outline-none focus:border-blue-500"
            >
              {LLM_MODELS.map((m) => (
                <option key={m.id} value={m.id}>{m.label}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-300 mb-2">
              Max Tokens: {maxTokens}
            </label>
            <input
              type="range"
              min={MIN_MAX_TOKENS}
              max={MAX_MAX_TOKENS}
              step="2000"
              value={maxTokens}
              onChange={(e) => setMaxTokens(parseInt(e.target.value))}
              className="w-full"
            />
            <p className="text-xs text-gray-500 mt-1">
              Includes the model&apos;s thinking tokens; too low truncates answers
            </p>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-300 mb-2">
              Parallel requests: {llmConcurrency}
            </label>
            <input
              type="range"
              min={MIN_CONCURRENCY}
              max={MAX_CONCURRENCY}
              step="1"
              value={llmConcurrency}
              onChange={(e) => setLlmConcurrency(parseInt(e.target.value))}
              className="w-full"
            />
            <p className="text-xs text-gray-500 mt-1">
              LLM requests in flight during batch runs and the auto-run pipeline. Higher is faster
              but hits the API rate limit sooner (rate-limited requests are retried with backoff).
            </p>
          </div>
        </div>
      </section>

      {/* Pipeline Settings */}
      <section className="bg-gray-800 rounded-lg p-6">
        <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
          <span className="text-2xl">⚙️</span>
          Pipeline Settings
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div>
            <label className="block text-sm font-medium text-gray-300 mb-2">
              Max Topic Depth: {maxTopicDepth}
            </label>
            <input
              type="range"
              min="1"
              max="5"
              value={maxTopicDepth}
              onChange={(e) => setMaxTopicDepth(parseInt(e.target.value))}
              className="w-full"
            />
            <p className="text-xs text-gray-500 mt-1">
              How deep to expand topic tree
            </p>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-300 mb-2">
              Questions per Topic: {questionsPerTopic}
            </label>
            <input
              type="range"
              min="1"
              max="10"
              value={questionsPerTopic}
              onChange={(e) => setQuestionsPerTopic(parseInt(e.target.value))}
              className="w-full"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-300 mb-2">
              Statements per Question: {statementsPerQuestion}
            </label>
            <input
              type="range"
              min="1"
              max="10"
              value={statementsPerQuestion}
              onChange={(e) => setStatementsPerQuestion(parseInt(e.target.value))}
              className="w-full"
            />
          </div>
        </div>
      </section>

      {/* Visualization Settings */}
      <section className="bg-gray-800 rounded-lg p-6">
        <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
          <span className="text-2xl">🎨</span>
          Visualization Settings
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div>
            <label className="block text-sm font-medium text-gray-300 mb-2">
              Graph Dimensions
            </label>
            <select
              value={graphDimensions}
              onChange={(e) => setGraphDimensions(parseInt(e.target.value) as 2 | 3)}
              className="w-full px-4 py-2 bg-gray-900 border border-gray-700 rounded-lg focus:outline-none focus:border-blue-500"
            >
              <option value={3}>3D (Recommended)</option>
              <option value={2}>2D</option>
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-300 mb-2">
              Node Size: {nodeSize}
            </label>
            <input
              type="range"
              min="2"
              max="15"
              value={nodeSize}
              onChange={(e) => setNodeSize(parseInt(e.target.value))}
              className="w-full"
            />
          </div>

          <div>
            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={showEdgeLabels}
                onChange={(e) => setShowEdgeLabels(e.target.checked)}
                className="w-5 h-5 rounded bg-gray-900 border-gray-700 text-blue-600 focus:ring-blue-500"
              />
              <span className="text-sm font-medium text-gray-300">Show Edge Labels</span>
            </label>
          </div>
        </div>
      </section>

      {/* Export/Import */}
      <section className="bg-gray-800 rounded-lg p-6">
        <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
          <span className="text-2xl">💾</span>
          Export / Import
        </h2>
        <ExportImport />
      </section>

      {/* Actions */}
      <div className="flex justify-end gap-4">
        <button
          onClick={resetToDefaults}
          className="px-6 py-2 bg-gray-700 hover:bg-gray-600 rounded-lg"
        >
          Reset to Defaults
        </button>
      </div>
    </div>
  );
}
