import { createPaymentLinkToken, verifyPaymentLinkToken } from './payment-links.service';

describe('payment link tokens', () => {
  const claims = { o: 'org-1', b: 'branch-1', s: 'student-1' };

  it('round-trips a valid token', () => {
    const { token } = createPaymentLinkToken(claims);
    expect(verifyPaymentLinkToken(token)).toMatchObject(claims);
  });

  it('rejects a tampered payload', () => {
    const { token } = createPaymentLinkToken(claims);
    const [payload, sig] = token.split('.');
    const forged = Buffer.from(
      JSON.stringify({ ...claims, s: 'student-2', exp: 9999999999 }),
    ).toString('base64url');
    expect(verifyPaymentLinkToken(`${forged}.${sig}`)).toBeNull();
    expect(verifyPaymentLinkToken(`${payload}.bad`)).toBeNull();
  });

  it('rejects an expired token', () => {
    const { token } = createPaymentLinkToken(claims, -1);
    expect(verifyPaymentLinkToken(token)).toBeNull();
  });

  it('rejects garbage', () => {
    expect(verifyPaymentLinkToken('nope')).toBeNull();
  });
});
