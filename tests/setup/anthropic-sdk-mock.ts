// Minimal stand-in for @anthropic-ai/sdk: a client whose messages.create (and
// models.list, used to validate keys) are the given mocks, plus the error
// classes the routes test with instanceof.
import type { Mock } from 'vitest';

export function createSdkMock(create: Mock, list: Mock | (() => Promise<unknown>) = async () => ({ data: [] })) {
  class APIError extends Error {
    constructor(
      readonly status: number | undefined,
      message = 'API error',
      readonly headers?: Headers
    ) {
      super(message);
    }
  }
  class AuthenticationError extends APIError {}
  class PermissionDeniedError extends APIError {}
  class RateLimitError extends APIError {}
  class APIUserAbortError extends APIError {}
  class APIConnectionError extends APIError {}

  class Anthropic {
    apiKey: string;
    messages = { create };
    models = { list };
    static APIError = APIError;
    static AuthenticationError = AuthenticationError;
    static PermissionDeniedError = PermissionDeniedError;
    static RateLimitError = RateLimitError;
    static APIUserAbortError = APIUserAbortError;
    static APIConnectionError = APIConnectionError;
    constructor(opts: { apiKey: string }) {
      this.apiKey = opts.apiKey;
    }
  }
  return { default: Anthropic };
}
