import { readProjectFile } from '@/lib/project-files';
import { prisma } from '@/lib/prisma';

const INDEXABLE_LIMIT = 2_000_000;

function isIndexable(mimeType: string | null) {
  return Boolean(
    !mimeType ||
      mimeType.startsWith('text/') ||
      mimeType.includes('json') ||
      mimeType.includes('javascript'),
  );
}

export async function indexProjectFiles(batchSize = 100) {
  const files = await prisma.projectFile.findMany({
    where: { indexedAt: null },
    select: { id: true, projectId: true, path: true, mimeType: true },
    orderBy: { updatedAt: 'asc' },
    take: batchSize,
  });
  let indexed = 0;
  let failed = 0;

  for (const file of files) {
    try {
      if (!isIndexable(file.mimeType)) {
        await prisma.projectFile.update({
          where: { id: file.id },
          data: { indexedAt: new Date(), searchText: null },
        });
        indexed += 1;
        continue;
      }

      const [artifactSlug, ...relativeParts] = file.path.split('/');
      const content =
        artifactSlug && relativeParts.length
          ? await readProjectFile(file.projectId, artifactSlug, relativeParts.join('/'))
          : null;
      const searchText =
        content && Buffer.byteLength(content, 'utf8') <= INDEXABLE_LIMIT ? content : null;
      await prisma.projectFile.update({
        where: { id: file.id },
        data: { indexedAt: new Date(), searchText },
      });
      indexed += 1;
    } catch (error) {
      failed += 1;
      console.warn('[search-index] file unavailable', {
        fileId: file.id,
        projectId: file.projectId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return { scanned: files.length, indexed, failed };
}
