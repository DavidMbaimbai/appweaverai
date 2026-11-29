import { fetchPageText } from '@/lib/outreach/discover';
import { findProjectFileMatch, findTextSnippet } from '@/lib/project-files';
import { prisma } from '@/lib/prisma';
import { searchWithProviders, type SearchProviderId } from '@/lib/search/providers';

export type UniversalSearchSource = {
  title: string;
  url: string;
  description: string;
  excerpt: string;
  provider?: SearchProviderId;
};

export type InternalSearchResult = {
  type: 'project' | 'file' | 'conversation';
  title: string;
  description: string;
  href: string;
  projectId?: string;
  snippet?: string;
  score?: number;
};

export type UniversalSearchResults = {
  sources: UniversalSearchSource[];
  internalResults: InternalSearchResult[];
};

const projectAccess = (userId: string) => ({
  OR: [
    { workspace: { ownerId: userId } },
    { workspace: { members: { some: { userId } } } },
    { members: { some: { userId } } },
  ],
});

function searchTerms(query: string) {
  return query
    .split(/\s+/)
    .map((term) => term.replace(/[^\p{L}\p{N}_-]/gu, '').trim())
    .filter((term) => term.length >= 2)
    .slice(0, 8);
}

function personalizedScore(
  query: string,
  title: string,
  description: string,
  updatedAt: Date,
  recentSearches: Array<{ query: string; pinned: boolean }>,
  snippet?: string,
  preferred = false,
) {
  const text = `${title} ${description} ${snippet ?? ''}`.toLowerCase();
  const queryText = query.toLowerCase();
  const queryTerms = searchTerms(query).map((term) => term.toLowerCase());
  const termMatches = queryTerms.filter((term) => text.includes(term)).length;
  const exactMatch = text.includes(queryText) ? 4 : 0;
  const ageDays = Math.max(0, (Date.now() - updatedAt.getTime()) / 86_400_000);
  const activityScore = Math.max(0, 3 - ageDays / 14);
  const historyScore = recentSearches.reduce((score, search) => {
    const matches = searchTerms(search.query).some((term) =>
      text.includes(term.toLowerCase()),
    );
    return score + (matches ? (search.pinned ? 2 : 1) : 0);
  }, 0);
  return exactMatch + termMatches * 2 + activityScore + historyScore + (preferred ? 5 : 0);
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  mapper: (item: T) => Promise<R>,
) {
  const results: R[] = [];
  let nextIndex = 0;
  async function worker() {
    while (nextIndex < items.length) {
      const index = nextIndex++;
      results[index] = await mapper(items[index]);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, () => worker()),
  );
  return results;
}

export async function searchWorkspace(
  userId: string,
  query: string,
): Promise<InternalSearchResult[]> {
  const terms = searchTerms(query);
  if (terms.length === 0) return [];

  const [projects, files, conversations, contentCandidates, recentSearches, preferences] = await Promise.all([
    prisma.project.findMany({
      where: {
        deletedAt: null,
        AND: [
          projectAccess(userId),
          {
            OR: terms.flatMap((term) => [
              { name: { contains: term, mode: 'insensitive' as const } },
              { description: { contains: term, mode: 'insensitive' as const } },
            ]),
          },
        ],
      },
      select: {
        id: true,
        name: true,
        slug: true,
        description: true,
        updatedAt: true,
        workspace: { select: { slug: true } },
      },
      orderBy: { updatedAt: 'desc' },
      take: 8,
    }),
    prisma.projectFile.findMany({
      where: {
        AND: [
          {
            project: {
              deletedAt: null,
              ...projectAccess(userId),
            },
          },
          {
            OR: terms.map((term) => ({
              path: { contains: term, mode: 'insensitive' as const },
            })),
          },
        ],
      },
      select: {
        path: true,
        projectId: true,
        updatedAt: true,
        project: { select: { name: true, slug: true, workspace: { select: { slug: true } } } },
      },
      orderBy: { updatedAt: 'desc' },
      take: 12,
    }),
    prisma.agentConversation.findMany({
      where: {
        userId,
        AND: [
          {
            project: {
              deletedAt: null,
              ...projectAccess(userId),
            },
          },
          {
            OR: [
              ...terms.map((term) => ({
                title: { contains: term, mode: 'insensitive' as const },
              })),
              {
                messages: {
                  some: {
                    content: { contains: query, mode: 'insensitive' as const },
                  },
                },
              },
            ],
          },
        ],
      },
      select: {
        id: true,
        title: true,
        projectId: true,
        updatedAt: true,
        project: { select: { name: true, slug: true, workspace: { select: { slug: true } } } },
      },
      orderBy: { updatedAt: 'desc' },
      take: 8,
    }),
    prisma.projectFile.findMany({
      where: {
        AND: [
          { project: { deletedAt: null, ...projectAccess(userId) } },
          {
            OR: [
              ...terms.map((term) => ({
                path: { contains: term, mode: 'insensitive' as const },
              })),
              ...terms.map((term) => ({
                searchText: { contains: term, mode: 'insensitive' as const },
              })),
              { indexedAt: null },
              { sizeBytes: { gt: 2_000_000 } },
            ],
          },
        ],
      },
      select: {
        path: true,
        projectId: true,
        updatedAt: true,
        mimeType: true,
        searchText: true,
        sizeBytes: true,
        project: {
          select: {
            name: true,
            slug: true,
            workspace: { select: { slug: true } },
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
      take: 250,
    }),
    prisma.searchHistory.findMany({
      where: { userId },
      select: { query: true, pinned: true },
      orderBy: { createdAt: 'desc' },
      take: 20,
    }),
    prisma.userProjectPreference.findMany({
      where: { userId, OR: [{ isPinned: true }, { lastOpenedAt: { not: null } }] },
      select: { projectId: true, isPinned: true, lastOpenedAt: true },
      orderBy: [{ isPinned: 'desc' }, { lastOpenedAt: 'desc' }],
      take: 50,
    }),
  ]);
  const preferredProjectIds = new Set(preferences.map((preference) => preference.projectId));

  const contentResults = (
    await mapWithConcurrency(contentCandidates, 8, async (file) => {
        const [artifactSlug, ...relativeParts] = file.path.split('/');
        if (!artifactSlug || relativeParts.length === 0) return null;
        if (
          file.mimeType &&
          !file.mimeType.startsWith('text/') &&
          !file.mimeType.includes('json') &&
          !file.mimeType.includes('javascript')
        ) {
          return null;
        }

        try {
          const snippet =
            (file.searchText ? findTextSnippet(file.searchText, terms) : null) ??
            (file.searchText
              ? null
              : await findProjectFileMatch(
                  file.projectId,
                  artifactSlug,
                  relativeParts.join('/'),
                  terms,
                ));
          if (!snippet) return null;
          return {
            type: 'file' as const,
            title: file.path,
            description: `Content match in ${file.project.name}`,
            href: `/app/projects/${file.project.workspace.slug}/${file.project.slug}`,
            projectId: file.projectId,
            snippet,
            score: personalizedScore(
              query,
              file.path,
              `Content match in ${file.project.name}`,
              file.updatedAt,
              recentSearches,
              snippet,
              preferredProjectIds.has(file.projectId),
            ),
          };
        } catch (error) {
          console.warn('[search] project file content unavailable', {
            projectId: file.projectId,
            path: file.path,
            error: error instanceof Error ? error.message : String(error),
          });
          return null;
        }
      })
  ).filter((result): result is NonNullable<typeof result> => Boolean(result));

  return [
    ...projects.map((project) => ({
      type: 'project' as const,
      title: project.name,
      description: project.description || 'AppWeaver project',
      href: `/app/projects/${project.workspace.slug}/${project.slug}`,
      projectId: project.id,
      score: personalizedScore(
        query,
        project.name,
        project.description || 'AppWeaver project',
        project.updatedAt,
        recentSearches,
        undefined,
        preferredProjectIds.has(project.id),
      ),
    })),
    ...files.map((file) => ({
      type: 'file' as const,
      title: file.path,
      description: `File in ${file.project.name}`,
      href: `/app/projects/${file.project.workspace.slug}/${file.project.slug}`,
      projectId: file.projectId,
      score: personalizedScore(
        query,
        file.path,
        `File in ${file.project.name}`,
        file.updatedAt,
        recentSearches,
        undefined,
        preferredProjectIds.has(file.projectId),
      ),
    })),
    ...contentResults,
    ...conversations.map((conversation) => ({
      type: 'conversation' as const,
      title: conversation.title || 'Untitled conversation',
      description: `Conversation in ${conversation.project.name}`,
      href: `/app/projects/${conversation.project.workspace.slug}/${conversation.project.slug}`,
      projectId: conversation.projectId,
      score: personalizedScore(
        query,
        conversation.title || 'Untitled conversation',
        `Conversation in ${conversation.project.name}`,
        conversation.updatedAt,
        recentSearches,
        undefined,
        preferredProjectIds.has(conversation.projectId),
      ),
    })),
  ].sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
}

export async function searchWeb(
  query: string,
  count: number,
): Promise<UniversalSearchSource[]> {
  const hits = await searchWithProviders(query, count);
  const sources = await Promise.all(
    hits.map(async ({ provider, hit }) => {
      const pageText = await fetchPageText(hit.url);
      return {
        title: hit.title,
        url: hit.url,
        description: hit.description,
        excerpt: (pageText ?? hit.description).slice(0, 3_000),
        provider,
      };
    }),
  );
  return sources.filter((source) => source.excerpt.trim());
}

export async function rankWebSources(
  userId: string,
  query: string,
  sources: UniversalSearchSource[],
) {
  const recentSearches = await prisma.searchHistory.findMany({
    where: { userId },
    select: { query: true, pinned: true },
    orderBy: { createdAt: 'desc' },
    take: 20,
  });
  const terms = searchTerms(query).map((term) => term.toLowerCase());
  return sources
    .map((source) => {
      const text = `${source.title} ${source.description} ${source.excerpt}`.toLowerCase();
      const direct = terms.filter((term) => text.includes(term)).length * 2;
      const prior = recentSearches.reduce(
        (score, search) =>
          score +
          (searchTerms(search.query).some((term) => text.includes(term.toLowerCase()))
            ? search.pinned
              ? 2
              : 1
            : 0),
        0,
      );
      return { source, score: direct + prior };
    })
    .sort((a, b) => b.score - a.score)
    .map(({ source }) => source);
}
