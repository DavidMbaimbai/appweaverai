'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

import { generateCampaignAction } from '@/lib/actions/project-marketing';
import { publishProjectAction } from '@/lib/actions/publish';
import { persistHeroPromptState } from '@/lib/hero-prompt-draft';

type SearchMode = 'answer' | 'research';
type SearchSource = {
  title: string;
  url: string;
  description: string;
  excerpt: string;
  provider?: string;
};
type InternalSearchResult = {
  type: 'project' | 'file' | 'conversation';
  title: string;
  description: string;
  href: string;
  projectId?: string;
  snippet?: string;
};
type SearchTurn = { role: 'user' | 'assistant'; content: string };
type SearchResult = {
  id: string;
  query: string;
  title?: string;
  mode: SearchMode;
  answer: string;
  turns: SearchTurn[];
  sources: SearchSource[];
  internalResults: InternalSearchResult[];
  pinned?: boolean;
  model?: string;
};
type SearchHistoryItem = SearchResult & { createdAt: string };

export function SearchWorkspace() {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<SearchMode>('answer');
  const [result, setResult] = useState<SearchResult | null>(null);
  const [history, setHistory] = useState<SearchHistoryItem[]>([]);
  const [historyFilter, setHistoryFilter] = useState('');
  const [historyCursor, setHistoryCursor] = useState<string | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [messages, setMessages] = useState<SearchTurn[]>([]);
  const [error, setError] = useState('');
  const [actionMessage, setActionMessage] = useState('');
  const [actionPending, setActionPending] = useState(false);
  const [pending, setPending] = useState(false);
  const initialQueryHandled = useRef(false);

  useEffect(() => {
    const params = new URLSearchParams({ limit: '20' });
    if (historyFilter.trim()) params.set('q', historyFilter.trim());
    void fetch(`/api/search?${params}`)
      .then(async (response) => {
        if (!response.ok) return;
        const data = (await response.json()) as {
          history?: SearchHistoryItem[];
          nextCursor?: string | null;
        };
        setHistory(data.history ?? []);
        setHistoryCursor(data.nextCursor ?? null);
      })
      .catch(() => undefined)
      .finally(() => setHistoryLoading(false));
  }, [historyFilter]);

  async function loadMoreHistory() {
    if (!historyCursor || historyLoading) return;
    setHistoryLoading(true);
    try {
      const response = await fetch(
        `/api/search?limit=20&cursor=${encodeURIComponent(historyCursor)}${
          historyFilter.trim() ? `&q=${encodeURIComponent(historyFilter.trim())}` : ''
        }`,
      );
      if (!response.ok) throw new Error('Could not load more search history.');
      const data = (await response.json()) as {
        history?: SearchHistoryItem[];
        nextCursor?: string | null;
      };
      setHistory((current) => [...current, ...(data.history ?? [])]);
      setHistoryCursor(data.nextCursor ?? null);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not load history.');
    } finally {
      setHistoryLoading(false);
    }
  }

  async function search(nextQuery = query, priorMessages = messages) {
    const clean = nextQuery.trim();
    if (clean.length < 2 || pending) return;
    setPending(true);
    setError('');
    try {
      const response = await fetch('/api/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: clean, mode, messages: priorMessages }),
      });
      const data = (await response.json()) as SearchResult & { error?: string };
      if (!response.ok) throw new Error(data.error ?? 'Search failed.');
      setResult(data);
      setQuery(clean);
      const nextMessages: SearchTurn[] = [
        ...priorMessages,
        { role: 'user' as const, content: clean },
        { role: 'assistant' as const, content: data.answer },
      ].slice(-8);
      setMessages(nextMessages);
      setHistory((current) => [
        { ...data, createdAt: new Date().toISOString() },
        ...current.filter((item) => item.query !== clean),
      ].slice(0, 20));
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Search failed.');
    } finally {
      setPending(false);
    }
  }

  useEffect(() => {
    if (initialQueryHandled.current) return;
    initialQueryHandled.current = true;
    const initialQuery = new URLSearchParams(window.location.search).get('q');
    if (initialQuery) {
      window.setTimeout(() => void search(initialQuery, []), 0);
    }
    // The URL query is intentionally read once when the search page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function buildFromSearch() {
    if (!result) return;
    await persistHeroPromptState({
      value: `Using this research, build a working product:\n\nQuestion: ${result.query}\n\nFindings:\n${result.answer}`,
      categoryId: null,
      planMode: true,
      attachments: [],
      autostart: true,
    });
    router.push('/app?autostart=1');
  }

  function revisit(item: SearchHistoryItem) {
    setMode(item.mode);
    setMessages(item.turns?.length ? item.turns : [
      { role: 'user', content: item.query },
      { role: 'assistant', content: item.answer },
    ]);
    setResult(item);
    setQuery(item.query);
  }

  async function clearHistory() {
    const response = await fetch('/api/search', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ all: true }),
    });
    if (!response.ok) {
      setError('Could not clear search history.');
      return;
    }
    setHistory([]);
  }

  async function updateHistory(
    id: string,
    changes: { title?: string | null; pinned?: boolean },
  ) {
    const response = await fetch('/api/search', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, ...changes }),
    });
    if (!response.ok) {
      setError('Could not update search history.');
      return;
    }
    setHistory((current) =>
      current.map((item) => ({
        ...item,
        ...(item.id === id && changes.title !== undefined
          ? { title: changes.title ?? item.query }
          : {}),
        ...(item.id === id && changes.pinned !== undefined
          ? { pinned: changes.pinned }
          : {}),
      })),
    );
  }

  async function deleteHistory(id: string) {
    const response = await fetch('/api/search', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    if (!response.ok) {
      setError('Could not delete search history.');
      return;
    }
    setHistory((current) => current.filter((item) => item.id !== id));
    if (result?.id === id) setResult(null);
  }

  function renameHistory(item: SearchHistoryItem) {
    const title = window.prompt('Name this search', item.title ?? item.query);
    if (title !== null) void updateHistory(item.id, { title });
  }

  async function publishPrivately(projectId: string) {
    setActionPending(true);
    setError('');
    setActionMessage('');
    try {
      const response = await publishProjectAction(projectId, 'private');
      if (response.error) {
        setError(response.error);
        return;
      }
      setActionMessage('Project published privately and is ready to preview.');
    } finally {
      setActionPending(false);
    }
  }

  async function generateMarketing(projectId: string) {
    setActionPending(true);
    setError('');
    setActionMessage('');
    try {
      const response = await generateCampaignAction(
        projectId,
        result?.answer ?? '',
        Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      );
      if (!response.ok) {
        setError(response.error ?? 'Could not generate the campaign.');
        return;
      }
      setActionMessage('Marketing campaign generated. Review and approve posts before publishing.');
    } finally {
      setActionPending(false);
    }
  }

  return (
    <main className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-6xl px-6 py-10">
        <div className="mx-auto max-w-4xl">
          <p className="text-sm font-medium text-appweaver-orange">AppWeaver AI Search</p>
          <h1 className="mt-2 font-display text-4xl tracking-tight text-app-text">
            Search anything. Build from what you find.
          </h1>
          <p className="mt-3 max-w-3xl text-app-text-muted">
            Ask naturally about the web, APIs, code, products, jobs, opportunities,
            your projects, files, or previous AI conversations.
          </p>

          <form
            className="mt-8 rounded-2xl border border-app-border bg-app-surface p-3 shadow-sm"
            onSubmit={(event) => {
              event.preventDefault();
              void search();
            }}>
            <textarea
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="What do you want to understand, find, compare, or build?"
              rows={3}
              className="w-full resize-none bg-transparent p-2 text-base text-app-text outline-none placeholder:text-app-text-muted"
              disabled={pending}
            />
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-app-border-subtle pt-3">
              <div className="flex gap-1">
                {(['answer', 'research'] as const).map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => setMode(item)}
                    className={`rounded-lg px-3 py-1.5 text-xs ${mode === item ? 'bg-app-surface-active text-app-text' : 'text-app-text-muted hover:text-app-text'}`}>
                    {item === 'answer' ? 'Quick answer' : 'Deep research'}
                  </button>
                ))}
              </div>
              <button
                type="submit"
                disabled={pending || query.trim().length < 2}
                className="rounded-lg bg-app-accent-blue px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
                {pending ? 'Searching…' : messages.length > 0 ? 'Ask follow-up' : 'Search'}
              </button>
            </div>
          </form>

          {history.length > 0 ? (
            <section className="mt-6">
              <div className="mb-2 flex items-center justify-between gap-3">
                <h2 className="text-xs font-medium uppercase tracking-wide text-app-text-muted">
                  Search history
                </h2>
                <div className="flex items-center gap-3">
                  <input
                    value={historyFilter}
                    onChange={(event) => setHistoryFilter(event.target.value)}
                    placeholder="Filter history"
                    className="w-36 rounded border border-app-border-subtle bg-transparent px-2 py-1 text-xs text-app-text outline-none placeholder:text-app-text-muted"
                    aria-label="Filter search history"
                  />
                  <button
                    type="button"
                    onClick={() => void clearHistory()}
                    className="text-xs text-app-text-muted hover:text-app-text">
                    Clear history
                  </button>
                </div>
              </div>
              <div className="space-y-2">
                {history
                  .map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center gap-2 rounded-lg border border-app-border-subtle px-3 py-2">
                      <button
                        type="button"
                        onClick={() => revisit(item)}
                        className="min-w-0 flex-1 truncate text-left text-xs text-app-text-muted hover:text-app-text">
                        {item.pinned ? '★ ' : ''}{item.title ?? item.query}
                      </button>
                      <button
                        type="button"
                        onClick={() => void updateHistory(item.id, { pinned: !item.pinned })}
                        className="text-xs text-app-text-muted hover:text-app-text"
                        aria-label={item.pinned ? 'Unpin search' : 'Pin search'}>
                        {item.pinned ? 'Unpin' : 'Pin'}
                      </button>
                      <button
                        type="button"
                        onClick={() => renameHistory(item)}
                        className="text-xs text-app-text-muted hover:text-app-text">
                        Rename
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteHistory(item.id)}
                        className="text-xs text-red-400 hover:text-red-300">
                        Delete
                      </button>
                    </div>
                  ))}
              </div>
              {historyCursor ? (
                <button
                  type="button"
                  onClick={() => void loadMoreHistory()}
                  disabled={historyLoading}
                  className="mt-3 text-xs text-app-text-muted hover:text-app-text disabled:opacity-50">
                  {historyLoading ? 'Loading…' : 'Load more'}
                </button>
              ) : null}
            </section>
          ) : null}

          {error ? <p className="mt-6 rounded-lg bg-red-500/10 p-3 text-sm text-red-400">{error}</p> : null}
          {actionMessage ? <p className="mt-6 rounded-lg bg-green-500/10 p-3 text-sm text-green-500">{actionMessage}</p> : null}

          {result ? (
            <div className="mt-8 space-y-6">
              <section className="rounded-2xl border border-app-border bg-app-surface p-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="font-display text-xl text-app-text">Answer</h2>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void buildFromSearch()}
                      className="rounded-lg bg-app-accent-blue px-3 py-1.5 text-sm text-white hover:brightness-110">
                      Build from this research
                    </button>
                    <Link
                      href="/app/studio"
                      className="rounded-lg border border-app-border px-3 py-1.5 text-sm text-app-text hover:bg-app-surface-hover">
                      Open Studio
                    </Link>
                  </div>
                </div>
                <div className="mt-4 whitespace-pre-wrap text-sm leading-7 text-app-text-secondary">
                  {result.answer}
                </div>
                {result.model ? <p className="mt-4 text-xs text-app-text-muted">Answered with {result.model}</p> : null}
              </section>

              {result.internalResults.length > 0 ? (
                <section>
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                    <h2 className="font-display text-xl text-app-text">Your AppWeaver workspace</h2>
                    {result.internalResults[0]?.projectId ? (
                      <div className="flex gap-2 text-xs">
                        <button
                          type="button"
                          disabled={actionPending}
                          onClick={() => void publishPrivately(result.internalResults[0].projectId!)}
                          className="rounded-lg border border-app-border px-2.5 py-1.5 text-app-text-muted hover:text-app-text disabled:opacity-50">
                          Publish privately
                        </button>
                        <button
                          type="button"
                          disabled={actionPending}
                          onClick={() => void generateMarketing(result.internalResults[0].projectId!)}
                          className="rounded-lg border border-app-border px-2.5 py-1.5 text-app-text-muted hover:text-app-text disabled:opacity-50">
                          Generate campaign
                        </button>
                      </div>
                    ) : null}
                  </div>
                  <div className="grid gap-3 md:grid-cols-2">
                    {result.internalResults.map((item) => (
                      <Link
                        key={`${item.type}-${item.href}-${item.title}`}
                        href={item.href}
                        className="rounded-xl border border-app-border-subtle p-4 hover:bg-app-surface-hover">
                        <p className="text-xs uppercase tracking-wide text-app-text-muted">{item.type}</p>
                        <p className="mt-1 line-clamp-2 text-sm font-medium text-app-text">{item.title}</p>
                        <p className="mt-2 line-clamp-3 text-xs leading-5 text-app-text-muted">{item.description}</p>
                        {item.snippet ? (
                          <p className="mt-2 line-clamp-2 text-xs leading-5 text-app-text-secondary">
                            {item.snippet}
                          </p>
                        ) : null}
                      </Link>
                    ))}
                  </div>
                </section>
              ) : null}

              <section>
                <h2 className="mb-3 font-display text-xl text-app-text">Web sources</h2>
                {result.sources.length > 0 ? (
                  <div className="grid gap-3 md:grid-cols-2">
                    {result.sources.map((source, index) => (
                      <a
                        key={source.url}
                        href={source.url}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="rounded-xl border border-app-border-subtle p-4 hover:bg-app-surface-hover">
                        <p className="text-xs text-app-text-muted">
                          [{index + 1}] {source.provider ? `· ${source.provider}` : ''}
                        </p>
                        <p className="mt-1 line-clamp-2 text-sm font-medium text-app-text">{source.title || source.url}</p>
                        <p className="mt-2 line-clamp-3 text-xs leading-5 text-app-text-muted">{source.description || source.excerpt}</p>
                      </a>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-app-text-muted">No web sources were returned.</p>
                )}
              </section>
            </div>
          ) : (
            <div className="mt-10 grid gap-3 text-sm text-app-text-muted md:grid-cols-3">
              <div className="rounded-xl border border-app-border-subtle p-4">Compare tools, APIs, and products</div>
              <div className="rounded-xl border border-app-border-subtle p-4">Research markets, jobs, and opportunities</div>
              <div className="rounded-xl border border-app-border-subtle p-4">Find your projects, files, and AI conversations</div>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
