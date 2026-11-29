import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  session: null as { user: { id: string } } | null,
  historyFindMany: vi.fn(),
  historyUpdateMany: vi.fn(),
  historyCreate: vi.fn(),
  searchWeb: vi.fn(),
  searchWorkspace: vi.fn(),
  messagesCreate: vi.fn(),
}));

vi.mock('@/lib/auth/cached', () => ({
  getCachedSession: vi.fn(() => mocks.session),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    searchHistory: {
      findMany: mocks.historyFindMany,
      updateMany: mocks.historyUpdateMany,
      create: mocks.historyCreate,
      deleteMany: vi.fn(),
    },
  },
}));

vi.mock('@/lib/search/orchestrator', () => ({
  searchWeb: mocks.searchWeb,
  searchWorkspace: mocks.searchWorkspace,
  rankWebSources: (_userId: string, _query: string, sources: unknown[]) => sources,
}));

vi.mock('@/lib/anthropic', () => ({
  getAnthropicClient: () => ({
    messages: { create: mocks.messagesCreate },
  }),
}));

import { GET, PATCH, POST } from './route';

describe('/api/search', () => {
  beforeEach(() => {
    mocks.session = null;
    vi.clearAllMocks();
  });

  it('rejects unauthenticated history reads', async () => {
    const response = await GET(new Request('http://localhost/api/search'));
    expect(response.status).toBe(401);
    expect(mocks.historyFindMany).not.toHaveBeenCalled();
  });

  it('scopes history updates to the authenticated user', async () => {
    mocks.session = { user: { id: 'user-1' } };
    mocks.historyUpdateMany.mockResolvedValue({ count: 1 });

    const response = await PATCH(
      new Request('http://localhost/api/search', {
        method: 'PATCH',
        body: JSON.stringify({ id: 'history-1', pinned: true }),
      }),
    );

    expect(response.status).toBe(200);
    expect(mocks.historyUpdateMany).toHaveBeenCalledWith({
      where: { id: 'history-1', userId: 'user-1' },
      data: { pinned: true },
    });
  });

  it('persists cited web and workspace results for the authenticated user', async () => {
    mocks.session = { user: { id: 'user-1' } };
    mocks.searchWeb.mockResolvedValue([
      {
        title: 'Docs',
        url: 'https://example.com/docs',
        description: 'Documentation',
        excerpt: 'Supported documentation',
        provider: 'documentation',
      },
    ]);
    mocks.searchWorkspace.mockImplementation(async (userId: string) => {
      expect(userId).toBe('user-1');
      return [
        {
          type: 'project',
          title: 'Authorized project',
          description: 'Tenant-scoped result',
          href: '/app/projects/workspace/project',
          projectId: 'project-1',
        },
      ];
    });
    mocks.messagesCreate.mockResolvedValue({
      model: 'test-model',
      content: [
        {
          type: 'text',
          text: '<answer>Use the docs [1] and project [W1], not [99].</answer>',
        },
      ],
    });
    mocks.historyCreate.mockResolvedValue({ id: 'history-1' });

    const response = await POST(
      new Request('http://localhost/api/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: 'build a project', mode: 'answer' }),
      }),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.answer).toContain('[1]');
    expect(body.answer).toContain('[W1]');
    expect(body.answer).not.toContain('[99]');
    expect(mocks.historyCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: 'user-1',
          sources: expect.arrayContaining([
            expect.objectContaining({ url: 'https://example.com/docs' }),
          ]),
          internalResults: expect.arrayContaining([
            expect.objectContaining({ projectId: 'project-1' }),
          ]),
        }),
        select: { id: true },
      }),
    );
  });
});
