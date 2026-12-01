import { describe, expect, it } from 'vitest';
import {
  buildOtpAuthUri,
  generateTotpCode,
  generateTotpSecret,
  verifyTotpCode,
} from '../utils/totp.js';

describe('TOTP 2FA helper', () => {
  it('generates valid Base32 secret, otpauth URI, and verifies 6-digit codes', () => {
    const secret = generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]+$/);

    const uri = buildOtpAuthUri('founder@example.com', secret);
    expect(uri).toContain('otpauth://totp/');
    expect(uri).toContain(secret);

    const now = 1733000000000;
    const code = generateTotpCode(secret, now);
    expect(code).toMatch(/^\d{6}$/);
    expect(verifyTotpCode(secret, code, now)).toBe(true);
    expect(verifyTotpCode(secret, '000000', now)).toBe(false);
  });
});
