import { maskSecret, openSecret, sealSecret } from './secret-box';

describe('secret-box', () => {
  it('round-trips and never stores plaintext', () => {
    const sealed = sealSecret('cf_secret_abcd1234');
    expect(sealed).not.toContain('abcd1234');
    expect(openSecret(sealed)).toBe('cf_secret_abcd1234');
  });
  it('rejects tampered or malformed values', () => {
    const sealed = sealSecret('hello-secret');
    const parts = sealed.split('.');
    parts[3] = Buffer.from('tampered').toString('base64url');
    expect(openSecret(parts.join('.'))).toBeNull();
    expect(openSecret('garbage')).toBeNull();
  });
  it('masks to the last 4 characters', () => {
    expect(maskSecret('abcdefgh1234')).toBe('••••1234');
  });
});
