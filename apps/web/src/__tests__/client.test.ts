import { describe, expect, it } from 'vitest';
import { getAccessToken, setAccessToken } from '../api/client';

describe('Web API client token store', () => {
  it('stores and clears access token in memory', () => {
    expect(getAccessToken()).toBeNull();
    setAccessToken('jwt-token-123');
    expect(getAccessToken()).toBe('jwt-token-123');
    setAccessToken(null);
    expect(getAccessToken()).toBeNull();
  });
});
