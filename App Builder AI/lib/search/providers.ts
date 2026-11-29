import { braveSearch, type SearchHit } from '@/lib/outreach/discover';

export type SearchProviderId =
  | 'web'
  | 'github'
  | 'documentation'
  | 'jobs'
  | 'products'
  | 'ai-models';

export type SearchProvider = {
  id: SearchProviderId;
  label: string;
  matches: (query: string) => boolean;
  search: (query: string, count: number) => Promise<SearchHit[]>;
};

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(url, {
        ...init,
        signal: init?.signal ?? AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error(`Search provider failed: ${response.status}`);
      return (await response.json()) as T;
    } catch (error) {
      lastError = error;
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 150 * 2 ** attempt));
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Search provider failed.');
}

async function documentationSearch(query: string, count: number): Promise<SearchHit[]> {
  const [stackOverflow, npm] = await Promise.allSettled([
    getJson<{
      items?: Array<{
        title?: string;
        link?: string;
        is_answered?: boolean;
        answer_count?: number;
        tags?: string[];
      }>;
    }>(
      `https://api.stackexchange.com/2.3/search/advanced?${new URLSearchParams({
        site: 'stackoverflow',
        q: query,
        order: 'desc',
        sort: 'relevance',
        pagesize: String(Math.min(count, 10)),
      })}`,
    ),
    getJson<{
      objects?: Array<{
        package?: {
          name?: string;
          description?: string;
          links?: { npm?: string };
          version?: string;
        };
      }>;
    }>(
      `https://registry.npmjs.org/-/v1/search?${new URLSearchParams({
        text: query,
        size: String(Math.min(count, 10)),
      })}`,
    ),
  ]);

  const hits: SearchHit[] = [];
  if (stackOverflow.status === 'fulfilled') {
    for (const item of stackOverflow.value.items ?? []) {
      if (!item.link) continue;
      hits.push({
        title: item.title ?? 'Stack Overflow answer',
        url: item.link,
        description: `${item.is_answered ? 'Answered' : 'Unanswered'} · ${item.answer_count ?? 0} answers${item.tags?.length ? ` · ${item.tags.join(', ')}` : ''}`,
      });
    }
  }
  if (npm.status === 'fulfilled') {
    for (const item of npm.value.objects ?? []) {
      const pkg = item.package;
      if (!pkg?.name) continue;
      hits.push({
        title: `${pkg.name} package documentation`,
        url: pkg.links?.npm ?? `https://www.npmjs.com/package/${encodeURIComponent(pkg.name)}`,
        description: `${pkg.description ?? 'npm package'}${pkg.version ? ` · v${pkg.version}` : ''}`,
      });
    }
  }
  return hits;
}

async function jobsSearch(query: string, count: number): Promise<SearchHit[]> {
  const [remotive, arbeitnow] = await Promise.allSettled([
    getJson<{
      jobs?: Array<{
        title?: string;
        url?: string;
        description?: string;
        company_name?: string;
        job_type?: string;
        candidate_required_location?: string;
      }>;
    }>(
      `https://remotive.com/api/remote-jobs?${new URLSearchParams({
        search: query,
        limit: String(Math.min(count, 10)),
      })}`,
    ),
    getJson<{
      data?: Array<{
        title?: string;
        url?: string;
        description?: string;
        company_name?: string;
        location?: string;
      }>;
    }>(
      `https://www.arbeitnow.com/api/job-board-api?${new URLSearchParams({
        search: query,
      })}`,
    ),
  ]);

  const hits: SearchHit[] = [];
  if (remotive.status === 'fulfilled') {
    for (const job of remotive.value.jobs ?? []) {
      if (!job.url) continue;
      hits.push({
        title: job.title ?? 'Remote job',
        url: job.url,
        description: [job.company_name, job.job_type, job.candidate_required_location]
          .filter(Boolean)
          .join(' · ') || job.description?.slice(0, 240) || 'Remote job listing',
      });
    }
  }
  if (arbeitnow.status === 'fulfilled') {
    for (const job of arbeitnow.value.data ?? []) {
      if (!job.url) continue;
      hits.push({
        title: job.title ?? 'Job listing',
        url: job.url,
        description: [job.company_name, job.location].filter(Boolean).join(' · ') ||
          job.description?.slice(0, 240) ||
          'Job listing',
      });
    }
  }
  return hits;
}

async function productSearch(query: string, count: number): Promise<SearchHit[]> {
  const token = process.env.PRODUCT_HUNT_API_TOKEN?.trim();
  if (!token) return [];

  const data = await getJson<{
    data?: {
      posts?: {
        edges?: Array<{
          node?: {
            name?: string;
            url?: string;
            tagline?: string;
            votesCount?: number;
          };
        }>;
      };
    };
  }>('https://api.producthunt.com/v2/api/graphql', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      query: `query Search($query: String!, $first: Int!) {
        posts(first: $first, query: $query) {
          edges { node { name url tagline votesCount } }
        }
      }`,
      variables: { query, first: Math.min(count, 10) },
    }),
  });

  return (data.data?.posts?.edges ?? [])
    .map((edge) => edge.node)
    .filter((node): node is { name: string; url: string; tagline?: string; votesCount?: number } =>
      Boolean(node?.name && node.url),
    )
    .map((node) => ({
      title: node.name,
      url: node.url,
      description: `${node.tagline ?? 'Product Hunt launch'}${typeof node.votesCount === 'number' ? ` · ${node.votesCount.toLocaleString()} votes` : ''}`,
    }));
}

async function modelSearch(query: string, count: number): Promise<SearchHit[]> {
  const models = await getJson<
    Array<{
      modelId?: string;
      pipeline_tag?: string;
      downloads?: number;
      likes?: number;
      lastModified?: string;
    }>
  >(
    `https://huggingface.co/api/models?${new URLSearchParams({
      search: query,
      sort: 'downloads',
      direction: '-1',
      limit: String(Math.min(count, 10)),
    })}`,
  );

  return models
    .filter((model): model is { modelId: string; pipeline_tag?: string; downloads?: number; likes?: number; lastModified?: string } =>
      Boolean(model.modelId),
    )
    .map((model) => ({
      title: model.modelId,
      url: `https://huggingface.co/${model.modelId}`,
      description: [
        model.pipeline_tag,
        typeof model.downloads === 'number' ? `${model.downloads.toLocaleString()} downloads` : null,
        typeof model.likes === 'number' ? `${model.likes.toLocaleString()} likes` : null,
      ]
        .filter(Boolean)
        .join(' · ') || 'Hugging Face model',
    }));
}

export const searchProviders: SearchProvider[] = [
  {
    id: 'github',
    label: 'GitHub',
    matches: (query) => /\b(github|repository|repo|open source|sdk|library|code)\b/i.test(query),
    search: async (query, count) => {
      const response = await fetch(
        `https://api.github.com/search/repositories?${new URLSearchParams({
          q: query,
          sort: 'stars',
          order: 'desc',
          per_page: String(Math.min(count, 10)),
        })}`,
        {
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': 'AppWeaverAI-UniversalSearch',
          },
          signal: AbortSignal.timeout(10_000),
        },
      );
      if (!response.ok) throw new Error(`GitHub search failed: ${response.status}`);
      const data = (await response.json()) as {
        items?: Array<{
          full_name?: string;
          html_url?: string;
          description?: string | null;
          stargazers_count?: number;
        }>;
      };
      return (data.items ?? [])
        .filter((item): item is { full_name: string; html_url: string; description?: string | null; stargazers_count?: number } =>
          Boolean(item.full_name && item.html_url),
        )
        .map((item) => ({
          title: item.full_name,
          url: item.html_url,
          description: `${item.description ?? 'GitHub repository'}${typeof item.stargazers_count === 'number' ? ` · ${item.stargazers_count.toLocaleString()} stars` : ''}`,
        }));
    },
  },
  {
    id: 'documentation',
    label: 'Documentation',
    matches: (query) => /\b(api|documentation|docs|reference|how do i|developer)\b/i.test(query),
    search: documentationSearch,
  },
  {
    id: 'jobs',
    label: 'Jobs',
    matches: (query) => /\b(job|jobs|career|careers|hiring|work|vacancy|vacancies)\b/i.test(query),
    search: jobsSearch,
  },
  {
    id: 'products',
    label: 'Products',
    matches: (query) => /\b(product|products|tool|tools|software|service|services|compare|alternative)\b/i.test(query),
    search: productSearch,
  },
  {
    id: 'ai-models',
    label: 'AI models',
    matches: (query) => /\b(ai model[s]?|llm|model|embedding|inference|claude|gpt|gemini|llama)\b/i.test(query),
    search: modelSearch,
  },
  {
    id: 'web',
    label: 'Web',
    matches: () => true,
    search: braveSearch,
  },
];

export function selectSearchProviders(query: string): SearchProvider[] {
  const web = searchProviders.find((provider) => provider.id === 'web');
  const selected = searchProviders.filter(
    (provider) => provider.id !== 'web' && provider.matches(query),
  );
  if (!web) return selected;
  return [web, ...selected];
}

export async function searchWithProviders(
  query: string,
  count: number,
): Promise<{ provider: SearchProviderId; hit: SearchHit }[]> {
  const cacheKey = `${query.trim().toLowerCase()}:${count}`;
  const cached = providerCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.results;
  const providers = selectSearchProviders(query);
  const results = await Promise.allSettled(
    providers.map(async (provider) => {
      const startedAt = Date.now();
      try {
        return {
          provider: provider.id,
          hits: await provider.search(query, count),
        };
      } finally {
        console.info('[search-provider]', {
          provider: provider.id,
          durationMs: Date.now() - startedAt,
        });
      }
    }),
  );
  const seen = new Set<string>();
  const output: { provider: SearchProviderId; hit: SearchHit }[] = [];

  for (const result of results) {
    if (result.status !== 'fulfilled') continue;
    for (const hit of result.value.hits) {
      const key = hit.url.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      output.push({ provider: result.value.provider, hit });
    }
  }

  const finalResults = output.slice(0, Math.max(count, 1) * 2);
  providerCache.set(cacheKey, { expiresAt: Date.now() + 60_000, results: finalResults });
  return finalResults;
}

const providerCache = new Map<
  string,
  { expiresAt: number; results: { provider: SearchProviderId; hit: SearchHit }[] }
>();
