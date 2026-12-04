import { isEmail, normalizeEmail } from './logic';
import { loadConnection } from '@/lib/integrations/service';

export const EMAIL_VERIFICATION_STATUSES = ['verified', 'risky', 'guess', 'invalid'] as const;
export type EmailVerificationStatus = (typeof EMAIL_VERIFICATION_STATUSES)[number];

export type EmailVerificationResult = {
  status: EmailVerificationStatus;
  evidence: string;
  provider: string;
};

const RISKY_LOCAL_PARTS = new Set(['admin', 'billing', 'contact', 'help', 'info', 'no-reply', 'noreply', 'sales', 'support']);
const DISPOSABLE_DOMAINS = new Set(['10minutemail.com', 'guerrillamail.com', 'mailinator.com', 'tempmail.com', 'yopmail.com']);

/** Offline baseline: it never claims mailbox ownership without provider evidence. */
export function verifyEmailAddress(email: string | null | undefined): EmailVerificationResult {
  const normalized = normalizeEmail(email);
  if (!normalized || !isEmail(normalized)) {
    return { status: 'invalid', evidence: 'missing or malformed email address', provider: 'local' };
  }
  const [local, domain] = normalized.split('@');
  if (DISPOSABLE_DOMAINS.has(domain)) {
    return { status: 'invalid', evidence: 'disposable email domain', provider: 'local' };
  }
  if (RISKY_LOCAL_PARTS.has(local)) {
    return { status: 'risky', evidence: 'role-based or disposable email pattern', provider: 'local' };
  }
  return { status: 'guess', evidence: 'syntax is valid; mailbox ownership was not verified', provider: 'local' };
}

export function canReceiveOutreach(status: string | null | undefined): status is 'verified' | 'risky' {
  return status === 'verified' || status === 'risky';
}

export type ProviderVerificationResponse = {
  status?: string;
  result?: string;
  reason?: string;
  provider?: string;
};

/** Normalizes common provider vocabulary for a future Hunter/Reoon/ZeroBounce adapter. */
export function mapProviderVerification(response: ProviderVerificationResponse): EmailVerificationResult {
  const value = (response.status ?? response.result ?? '').toLowerCase();
  const status: EmailVerificationStatus =
    value === 'valid' || value === 'verified' || value === 'deliverable'
      ? 'verified'
      : value === 'risky' || value === 'accept_all' || value === 'accept-all' || value === 'unknown'
        ? 'risky'
        : value === 'invalid' || value === 'undeliverable' || value === 'disposable'
          ? 'invalid'
          : 'guess';
  return {
    status,
    evidence: response.reason?.slice(0, 500) || `provider result: ${value || 'unknown'}`,
    provider: response.provider?.slice(0, 80) || 'external',
  };
}

export interface EmailVerificationProvider {
  verify(email: string): Promise<EmailVerificationResult>;
}

export type VerificationProviderName = 'hunter' | 'reoon' | 'zerobounce';

function providerError(provider: string, status: number) {
  return new Error(`${provider} verification failed (HTTP ${status}).`);
}

async function jsonResponse(response: Response, provider: string) {
  if (!response.ok) throw providerError(provider, response.status);
  const parsed = (await response.json()) as ProviderVerificationResponse & { data?: ProviderVerificationResponse };
  return parsed.data ?? parsed;
}

export function createVerificationProvider(
  provider: VerificationProviderName,
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
): EmailVerificationProvider {
  if (!apiKey) throw new Error(`${provider} API key is not configured.`);
  return {
    async verify(email) {
      if (provider === 'hunter') {
        const data = await jsonResponse(
          await fetchImpl(`https://api.hunter.io/v2/email-verifier?email=${encodeURIComponent(email)}&api_key=${encodeURIComponent(apiKey)}`),
          'Hunter',
        );
        return mapProviderVerification({ ...data, status: data.status ?? data.result, provider: 'hunter' });
      }
      if (provider === 'reoon') {
        const data = await jsonResponse(
          await fetchImpl(`https://emailverifier.reoon.com/api/v1/verify?email=${encodeURIComponent(email)}&key=${encodeURIComponent(apiKey)}`),
          'Reoon',
        );
        return mapProviderVerification({ ...data, status: data.status ?? data.result, provider: 'reoon' });
      }
      const data = await jsonResponse(
        await fetchImpl(`https://api.zerobounce.net/v2/validate?api_key=${encodeURIComponent(apiKey)}&email=${encodeURIComponent(email)}`),
        'ZeroBounce',
      );
      return mapProviderVerification({ ...data, status: data.status ?? data.result, provider: 'zerobounce' });
    },
  };
}

export async function verifyWithProjectProvider(projectId: string, email: string): Promise<EmailVerificationResult> {
  const normalized = normalizeEmail(email);
  if (!normalized || !isEmail(normalized)) return verifyEmailAddress(email);
  for (const provider of ['hunter', 'reoon', 'zerobounce'] as const) {
    const connection = await loadConnection(projectId, `email-verification-${provider}`);
    if (!connection) continue;
    const key = connection.values.apiKey;
    if (!key) continue;
    try {
      return await createVerificationProvider(provider, key).verify(normalized);
    } catch (error) {
      const local = verifyEmailAddress(normalized);
      return {
        ...local,
        evidence: `${local.evidence}; ${provider} unavailable (${error instanceof Error ? error.message : 'provider error'})`,
      };
    }
  }
  return verifyEmailAddress(normalized);
}

export function verificationSummary(result: EmailVerificationResult) {
  if (result.status === 'guess') {
    return 'Local syntax check passed, but no mailbox-verification provider is configured.';
  }
  if (result.status === 'risky') return `Local check flagged this address as risky: ${result.evidence}.`;
  if (result.status === 'invalid') return `Local check rejected this address: ${result.evidence}.`;
  return `Verified by ${result.provider}: ${result.evidence}.`;
}
