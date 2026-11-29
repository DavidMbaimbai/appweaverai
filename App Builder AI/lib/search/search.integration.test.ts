import { afterEach, describe, expect, it } from 'vitest';

import { deleteProjectFile, writeProjectFile } from '@/lib/project-files';
import { searchWorkspace } from '@/lib/search/orchestrator';
import { makeProjectFor, makeUser } from '@/tests/integration/db';

describe('universal search integration', () => {
  const files: Array<{ projectId: string; artifactSlug: string; relativePath: string }> = [];

  afterEach(async () => {
    for (const file of files.splice(0)) {
      await deleteProjectFile(file);
    }
  });

  it('only indexes content from projects the user can access', async () => {
    const userA = await makeUser();
    const userB = await makeUser();
    const projectA = await makeProjectFor(userA);
    const projectB = await makeProjectFor(userB);
    const fileA = { projectId: projectA.project.id, artifactSlug: 'site', relativePath: 'src/secret.ts' };
    const fileB = { projectId: projectB.project.id, artifactSlug: 'site', relativePath: 'src/secret.ts' };
    files.push(fileA, fileB);

    await writeProjectFile({ ...fileA, content: 'const tenantSecret = "alpha";' });
    await writeProjectFile({ ...fileB, content: 'const tenantSecret = "bravo";' });

    const results = await searchWorkspace(userA.id, 'tenantSecret');

    expect(results.every((result) => result.projectId === projectA.project.id)).toBe(true);
    expect(results.some((result) => result.snippet?.includes('alpha'))).toBe(true);
    expect(results.some((result) => result.snippet?.includes('bravo'))).toBe(false);
  });
});
