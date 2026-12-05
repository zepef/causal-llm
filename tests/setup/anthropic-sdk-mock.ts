// Minimal stand-in for @anthropic-ai/sdk: a client whose messages.create is
// the given mock, plus the error classes the routes test with instanceof.
import type { Mock } from 'vitest';

export function createSdkMock(create: Mock) {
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
  class APIUserAbortError extends APIError {}
  class APIConnectionError extends APIError {}

  class Anthropic {
    apiKey: string;
    messages = { create };
    static APIError = APIError;
    static AuthenticationError = AuthenticationError;
    static APIUserAbortError = APIUserAbortError;
    static APIConnectionError = APIConnectionError;
    constructor(opts: { apiKey: string }) {
      this.apiKey = opts.apiKey;
    }
  }
  return { default: Anthropic };
}
