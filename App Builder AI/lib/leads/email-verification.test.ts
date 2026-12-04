import { describe, expect, it } from 'vitest';

import { canReceiveOutreach, createVerificationProvider, mapProviderVerification, verificationSummary, verifyEmailAddress } from './email-verification';

describe('email verification', () => {
  it('uses a conservative deterministic mapping', () => {
    expect(verifyEmailAddress('not-an-email').status).toBe('invalid');
    expect(verifyEmailAddress('person@mailinator.com').status).toBe('invalid');
    expect(verifyEmailAddress('info@example.com').status).toBe('risky');
    expect(verifyEmailAddress('person@example.com').status).toBe('guess');
    expect(canReceiveOutreach('guess')).toBe(false);
    expect(canReceiveOutreach('risky')).toBe(true);
    expect(verificationSummary(verifyEmailAddress('person@example.com'))).toMatch(/no mailbox-verification provider/);
  });

  it('maps external provider results without calling a provider', () => {
    expect(mapProviderVerification({ result: 'deliverable', provider: 'hunter' })).toMatchObject({ status: 'verified', provider: 'hunter' });
    expect(mapProviderVerification({ status: 'accept_all' }).status).toBe('risky');
    expect(mapProviderVerification({ result: 'undeliverable' }).status).toBe('invalid');
  });

  it('uses the provider adapter response and surfaces HTTP failures', async () => {
    const fetchImpl = async () => new Response(JSON.stringify({ result: 'deliverable' }), { status: 200 });
    await expect(createVerificationProvider('hunter', 'secret', fetchImpl).verify('person@example.com')).resolves.toMatchObject({ status: 'verified', provider: 'hunter' });
    await expect(createVerificationProvider('hunter', 'secret', async () => new Response('', { status: 401 })).verify('person@example.com')).rejects.toThrow('Hunter verification failed');
  });
});
