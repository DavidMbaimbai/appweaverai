import { describe, expect, it } from 'vitest';

import { selectSearchProviders } from './providers';

describe('universal search providers', () => {
  it('selects GitHub for repository and SDK queries', () => {
    expect(selectSearchProviders('find a GitHub SDK for payments').map((provider) => provider.id)).toEqual([
      'web',
      'github',
    ]);
  });

  it('selects specialized providers while retaining general web coverage', () => {
    expect(selectSearchProviders('compare AI models and developer documentation').map((provider) => provider.id)).toEqual([
      'web',
      'documentation',
      'products',
      'ai-models',
    ]);
  });

  it('falls back to the general web provider', () => {
    expect(selectSearchProviders('history of Nairobi').map((provider) => provider.id)).toEqual(['web']);
  });
});
