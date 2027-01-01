import fs from 'fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  detectWocsProgram,
  extractLinkedIssueNumbers,
  validatePullRequestPolicy,
  WOCS_LABEL,
} from '../.github/scripts/pr-policy.mjs';
import {
  parseAndValidateLabelsYaml,
  syncLabels,
} from '../.github/scripts/labels-sync.mjs';

function createPrMock({
  issues = new Map(),
  comments = [],
}: {
  issues?: Map<number, any>;
  comments?: any[];
}) {
  const createdComments: string[] = [];
  const updatedComments: string[] = [];

  const github = {
    paginate: vi.fn(async (fn: any, params: any) => fn(params)),
    rest: {
      issues: {
        addLabels: vi.fn(),
        getLabel: vi.fn(async ({ name }: { name: string }) => ({ data: { name } })),
        createLabel: vi.fn(),
        get: vi.fn(async ({ issue_number }: any) => {
          const item = issues.get(issue_number);
          if (!item) throw new Error('Not found');
          return { data: item };
        }),
        listComments: vi.fn(async () => comments),
        createComment: vi.fn(async ({ body }: any) => {
          createdComments.push(body);
        }),
        updateComment: vi.fn(async ({ body }: any) => {
          updatedComments.push(body);
        }),
      },
    },
  };
  return { github, createdComments, updatedComments };
}

describe('Phase 4 PR Policy & Label Sync', () => {
  it('extracts Closes, Fixes, and Resolves issue numbers from same-repo references only', () => {
    const body = [
      'Fixes #12',
      'Closes https://github.com/vib3withsimran/AI-Context-Companion/issues/34',
      'Resolves https://github.com/other/repo/issues/99',
    ].join('\n');

    expect(extractLinkedIssueNumbers(body, 'vib3withsimran', 'AI-Context-Companion')).toEqual([12, 34]);
  });

  it('exempts maintainers and dependabot[bot]', async () => {
    const mock = createPrMock({});
    const maintainer = await validatePullRequestPolicy({
      github: mock.github,
      owner: 'vib3withsimran',
      repo: 'AI-Context-Companion',
      prNumber: 101,
      prBody: 'No issue link',
      authorLogin: 'vib3withsimran',
      authorAssociation: 'OWNER',
    });
    const dependabot = await validatePullRequestPolicy({
      github: mock.github,
      owner: 'vib3withsimran',
      repo: 'AI-Context-Companion',
      prNumber: 102,
      prBody: 'Bump vitest',
      authorLogin: 'dependabot[bot]',
      authorAssociation: 'NONE',
    });
    expect(maintainer.status).toBe('exempt');
    expect(dependabot.status).toBe('exempt');
    expect(mock.createdComments).toHaveLength(0);
  });

  it('posts advisory failure when PR lacks link, links unapproved/closed issue, or author is unassigned', async () => {
    const issues = new Map([
      [10, { number: 10, state: 'closed', labels: [{ name: 'ready-for-contribution' }], assignees: [{ login: 'alice' }] }],
      [11, { number: 11, state: 'open', labels: [{ name: 'needs-triage' }], assignees: [{ login: 'alice' }] }],
      [12, { number: 12, state: 'open', labels: [{ name: 'ready-for-contribution' }], assignees: [{ login: 'bob' }] }],
    ]);
    const mock = createPrMock({ issues });

    const rMissing = await validatePullRequestPolicy({
      github: mock.github,
      owner: 'vib3withsimran',
      repo: 'AI-Context-Companion',
      prNumber: 200,
      prBody: 'Some fix',
      authorLogin: 'alice',
      authorAssociation: 'NONE',
    });
    expect(rMissing.status).toBe('advisory_fail');

    const rInvalid = await validatePullRequestPolicy({
      github: mock.github,
      owner: 'vib3withsimran',
      repo: 'AI-Context-Companion',
      prNumber: 201,
      prBody: 'Closes #10, Fixes #11, Resolves #12',
      authorLogin: 'alice',
      authorAssociation: 'NONE',
    });
    expect(rInvalid.status).toBe('advisory_fail');
    expect(rInvalid.reasons).toHaveLength(3);
  });

  it('passes when PR links an open approved issue assigned to the author and resolves prior advisory comment', async () => {
    const issues = new Map([
      [15, { number: 15, state: 'open', labels: [{ name: 'ready-for-contribution' }], assignees: [{ login: 'alice' }] }],
    ]);
    const mock = createPrMock({
      issues,
      comments: [{ id: 555, body: 'Old failure\n<!-- pr-policy-advisory -->' }],
    });

    const res = await validatePullRequestPolicy({
      github: mock.github,
      owner: 'vib3withsimran',
      repo: 'AI-Context-Companion',
      prNumber: 202,
      prBody: 'Closes #15',
      authorLogin: 'alice',
      authorAssociation: 'CONTRIBUTOR',
    });

    expect(res.status).toBe('pass');
    expect(mock.updatedComments).toHaveLength(1);
    expect(mock.updatedComments[0]).toContain('All issue-first checks passed');
  });

  it('parses .github/labels.yml and syncs missing/changed labels while preserving unrelated ones', async () => {
    const yamlText = fs.readFileSync('.github/labels.yml', 'utf8');
    const parsed = parseAndValidateLabelsYaml(yamlText);
    expect(parsed.length).toBeGreaterThanOrEqual(19);

    const created: string[] = [];
    const updated: string[] = [];
    const github = {
      paginate: vi.fn(async (fn: any, p: any) => fn(p)),
      rest: {
        issues: {
          listLabelsForRepo: vi.fn(async () => [
            { name: 'bug', color: '000000', description: 'Old desc' },
            { name: 'custom-unrelated', color: '111111', description: 'Keep me' },
          ]),
          createLabel: vi.fn(async ({ name }: any) => created.push(name)),
          updateLabel: vi.fn(async ({ name }: any) => updated.push(name)),
        },
      },
    };

    const res = await syncLabels({
      github,
      owner: 'vib3withsimran',
      repo: 'AI-Context-Companion',
      yamlText,
    });
    expect(updated).toEqual(['bug']);
    expect(created).toContain('needs-triage');
    expect(created).toContain('wocs');
    expect(created).toContain('SWoC27');
    expect(created).toContain('level 1');
    expect(created).toContain('level 2');
    expect(created).toContain('level 3');
    expect(res.preservedCount).toBe(1);
  });

  it('renames lowercase difficulty labels to Easy, Medium, and Hard in place and is idempotent on re-sync', async () => {
    const yamlText = fs.readFileSync('.github/labels.yml', 'utf8');
    const parsed = parseAndValidateLabelsYaml(yamlText);
    const names = parsed.map((l: any) => l.name);

    expect(names).toContain('Easy');
    expect(names).toContain('Medium');
    expect(names).toContain('Hard');
    expect(names).not.toContain('easy');
    expect(names).not.toContain('medium');
    expect(names).not.toContain('hard');

    const lowercaseExisting = [
      {
        name: 'easy',
        color: '2da44e',
        description: 'Small task with a clear starting point and a focused check',
      },
      {
        name: 'medium',
        color: 'bf8700',
        description: 'Involves understanding related code paths or several edge cases',
      },
      {
        name: 'hard',
        color: 'cf222e',
        description: 'Requires deeper investigation or careful work across components',
      },
      {
        name: 'wocs',
        color: '0052cc',
        description: 'Contribution under Winter of Social Code (WoCS)',
      },
      { name: 'level 1', color: 'bfd4f2', description: 'WoCS Level 1 contribution' },
      { name: 'level 2', color: '7fa8e8', description: 'WoCS Level 2 contribution' },
      { name: 'level 3', color: '3b76d4', description: 'WoCS Level 3 contribution' },
    ];

    const updateCalls: any[] = [];
    const githubFirst = {
      paginate: vi.fn(async (fn: any, p: any) => fn(p)),
      rest: {
        issues: {
          listLabelsForRepo: vi.fn(async () => lowercaseExisting),
          createLabel: vi.fn(async () => {}),
          updateLabel: vi.fn(async (payload: any) => updateCalls.push(payload)),
        },
      },
    };

    const firstRes = await syncLabels({
      github: githubFirst,
      owner: 'vib3withsimran',
      repo: 'AI-Context-Companion',
      yamlText,
    });

    expect(firstRes.updated).toEqual(['Easy', 'Medium', 'Hard']);
    expect(updateCalls).toEqual([
      {
        owner: 'vib3withsimran',
        repo: 'AI-Context-Companion',
        name: 'easy',
        new_name: 'Easy',
        color: '2da44e',
        description: 'Small task with a clear starting point and a focused check',
      },
      {
        owner: 'vib3withsimran',
        repo: 'AI-Context-Companion',
        name: 'medium',
        new_name: 'Medium',
        color: 'bf8700',
        description: 'Involves understanding related code paths or several edge cases',
      },
      {
        owner: 'vib3withsimran',
        repo: 'AI-Context-Companion',
        name: 'hard',
        new_name: 'Hard',
        color: 'cf222e',
        description: 'Requires deeper investigation or careful work across components',
      },
    ]);
    expect(firstRes.unchanged).toEqual(
      expect.arrayContaining(['wocs', 'level 1', 'level 2', 'level 3']),
    );

    const renamedExisting = lowercaseExisting.map((label) => {
      if (label.name === 'easy') return { ...label, name: 'Easy' };
      if (label.name === 'medium') return { ...label, name: 'Medium' };
      if (label.name === 'hard') return { ...label, name: 'Hard' };
      return label;
    });

    const secondUpdateLabel = vi.fn(async () => {});
    const githubSecond = {
      paginate: vi.fn(async (fn: any, p: any) => fn(p)),
      rest: {
        issues: {
          listLabelsForRepo: vi.fn(async () => renamedExisting),
          createLabel: vi.fn(async () => {}),
          updateLabel: secondUpdateLabel,
        },
      },
    };

    const secondRes = await syncLabels({
      github: githubSecond,
      owner: 'vib3withsimran',
      repo: 'AI-Context-Companion',
      yamlText,
    });

    expect(secondRes.updated).toEqual([]);
    expect(secondUpdateLabel).not.toHaveBeenCalled();
    expect(secondRes.unchanged).toEqual(
      expect.arrayContaining(['Easy', 'Medium', 'Hard', 'wocs', 'level 1', 'level 2', 'level 3']),
    );
  });

  it('continues label sync when the PR check creates a missing label first', async () => {
    const yamlText = '- name: SWoC27\n  color: 0e7490\n- name: next\n  color: 0052cc';
    const issues = {
      listLabelsForRepo: vi.fn(),
      createLabel: vi.fn().mockRejectedValueOnce({ status: 422 }),
      getLabel: vi.fn().mockResolvedValue({ data: { name: 'SWoC27', color: '0e7490' } }),
    };
    const github = {
      paginate: vi.fn().mockResolvedValue([{ name: 'unrelated' }]),
      rest: { issues },
    };
    const result = await syncLabels({ github, owner: 'owner', repo: 'repo', yamlText });
    expect(result).toEqual({
      created: ['next'],
      updated: [],
      unchanged: ['SWoC27'],
      preservedCount: 1,
    });
  });

  it('plans label changes in dry-run mode without making write calls', async () => {
    const yamlText = `
- name: New
  color: "00ff00"
  description: "A newly configured label"
- name: Update
  color: "ff0000"
  description: "Updated description"
- name: Keep
  color: "0000ff"
  description: "Unchanged label"
`;

    const github = {
      paginate: vi.fn(async (fn: any, params: any) => fn(params)),
      rest: {
        issues: {
          listLabelsForRepo: vi.fn(async () => [
            { name: 'Update', color: '000000', description: 'Old description' },
            { name: 'Keep', color: '0000ff', description: 'Unchanged label' },
            { name: 'Other', color: 'ffffff', description: 'Unconfigured label' },
          ]),
          createLabel: vi.fn(async () => {}),
          updateLabel: vi.fn(async () => {}),
          deleteLabel: vi.fn(async () => {}),
        },
      },
    };

    const result = await syncLabels({
      github,
      owner: 'vib3withsimran',
      repo: 'AI-Context-Companion',
      yamlText,
      dryRun: true,
    });

    expect(result).toEqual({
      created: ['New'],
      updated: ['Update'],
      unchanged: ['Keep'],
      preservedCount: 1,
    });
    expect(github.rest.issues.createLabel).not.toHaveBeenCalled();
    expect(github.rest.issues.updateLabel).not.toHaveBeenCalled();
    expect(github.rest.issues.deleteLabel).not.toHaveBeenCalled();
  });

  it('detects Winter of Social Code only when checked or explicitly written and applies wocs label', async () => {
    const uncheckedBody = `
## Contribution Program
- [ ] Winter of Social Code (WoCS)
- [x] Independent / Open Source Contributor
`;
    expect(detectWocsProgram(uncheckedBody)).toBe(false);

    const checkedBody = `
Closes #15
## Contribution Program
- [x] Winter of Social Code (WoCS)
- [ ] Independent / Open Source Contributor
`;
    expect(detectWocsProgram(checkedBody)).toBe(true);
    expect(detectWocsProgram('## Contribution Program\n- [ ] Winter of Social Code (WoCS)\n- [ ] Other: WoCS')).toBe(true);

    const mock = createPrMock({
      issues: new Map([
        [
          15,
          {
            state: 'open',
            labels: [{ name: 'ready-for-contribution' }],
            assignees: [{ login: 'alice' }],
          },
        ],
      ]),
    });

    await validatePullRequestPolicy({
      github: mock.github,
      owner: 'vib3withsimran',
      repo: 'AI-Context-Companion',
      prNumber: 303,
      prBody: checkedBody,
      authorLogin: 'alice',
      authorAssociation: 'CONTRIBUTOR',
    });

    expect(mock.github.rest.issues.addLabels).toHaveBeenCalledWith(
      expect.objectContaining({
        issue_number: 303,
        labels: [WOCS_LABEL],
      }),
    );
  });

  describe('Social Winter of Code (SWoC Season 7)', () => {
    const template = fs.readFileSync('.github/PULL_REQUEST_TEMPLATE.md', 'utf8');
    const program = 'Social Winter of Code (SWoC Season 7)';
    const checked = template.replace(`- [ ] ${program}`, `- [x] ${program}`);

    afterEach(() => {
      vi.restoreAllMocks();
    });

    function setup() {
      const { github } = createPrMock({
        issues: new Map([
          [15, { state: 'open', labels: ['ready-for-contribution'], assignees: [{ login: 'alice' }] }],
        ]),
      });
      const run = (prBody: string) =>
        validatePullRequestPolicy({
          github,
          owner: 'vib3withsimran',
          repo: 'AI-Context-Companion',
          prNumber: 304,
          prBody,
          authorLogin: 'alice',
          authorAssociation: 'CONTRIBUTOR',
        });
      return { run, ...github.rest.issues };
    }

    it('adds only SWoC27 to the PR when the author checks the box in an edit', async () => {
      const { run, addLabels, getLabel, createLabel } = setup();
      await run(template);
      expect(addLabels).not.toHaveBeenCalled();
      expect(getLabel).not.toHaveBeenCalled();

      const edited = checked.replace('Closes #', 'Closes #15');
      const expectedRequest = {
        owner: 'vib3withsimran',
        repo: 'AI-Context-Companion',
        issue_number: 304,
        labels: ['SWoC27'],
      };
      await run(edited);
      expect(addLabels).toHaveBeenCalledExactlyOnceWith(expectedRequest);

      await run(edited);
      expect(addLabels.mock.calls).toEqual([[expectedRequest], [expectedRequest]]);
      expect(createLabel).not.toHaveBeenCalled();
    });

    it('matches the actual PR template with CRLF line endings', async () => {
      const { run, addLabels } = setup();
      await run(checked.replace(/\r?\n/g, '\r\n'));
      expect(addLabels).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ issue_number: 304, labels: ['SWoC27'] }),
      );
    });

    it('creates SWoC27 from the repository configuration before applying it', async () => {
      const { run, getLabel, createLabel, addLabels } = setup();
      getLabel.mockRejectedValueOnce({ status: 404 });
      const labels = parseAndValidateLabelsYaml(fs.readFileSync('.github/labels.yml', 'utf8'));
      const swoc = labels.find((label) => label.name === 'SWoC27');
      await run(checked);
      expect(createLabel).toHaveBeenCalledExactlyOnceWith({
        owner: 'vib3withsimran',
        repo: 'AI-Context-Companion',
        ...swoc,
      });
      expect(createLabel).toHaveBeenCalledBefore(addLabels);
      expect(addLabels).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ issue_number: 304, labels: ['SWoC27'] }),
      );
    });

    it('confirms a concurrent label creation before labeling and validating the PR', async () => {
      const { run, getLabel, createLabel, addLabels } = setup();
      getLabel.mockRejectedValueOnce({ status: 404 });
      createLabel.mockRejectedValueOnce({ status: 422 });
      const result = await run(checked.replace('Closes #', 'Closes #15'));
      expect(getLabel).toHaveBeenCalledTimes(2);
      expect(getLabel).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'SWoC27' }));
      expect(addLabels).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ labels: ['SWoC27'] }),
      );
      expect(result.status).toBe('pass');
    });

    it('still applies WoCS and posts the advisory if SWoC27 cannot be created', async () => {
      const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const { run, getLabel, createLabel, addLabels, createComment } = setup();
      getLabel.mockRejectedValueOnce({ status: 404 });
      createLabel.mockRejectedValueOnce({ status: 403 });
      const result = await run(checked.replace('[ ] Winter of Social Code', '[x] Winter of Social Code'));
      expect(addLabels).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ issue_number: 304, labels: [WOCS_LABEL] }),
      );
      expect(result.status).toBe('advisory_fail');
      expect(createComment).toHaveBeenCalledOnce();
      expect(warning).toHaveBeenCalledWith(expect.stringContaining('403'));
    });

    it('checks linked issues even when applying labels fails', async () => {
      const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const { run, addLabels, get } = setup();
      addLabels.mockRejectedValueOnce({ status: 503 });
      const result = await run(checked.replace('Closes #', 'Closes #15'));
      expect(get).toHaveBeenCalledWith(expect.objectContaining({ issue_number: 15 }));
      expect(result.status).toBe('pass');
      expect(warning).toHaveBeenCalledWith(expect.stringContaining('503'));
    });

    it('recognizes an uppercase X and adds both selected programs in one request', async () => {
      const { run, addLabels } = setup();
      const both = checked
        .replace(`[x] ${program}`, `[X] ${program}`)
        .replace('[ ] Winter of Social Code', '[x] Winter of Social Code');
      await run(both);
      expect(addLabels).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ issue_number: 304, labels: [WOCS_LABEL, 'SWoC27'] }),
      );
    });

    it.each([
      ['plain text', `## Contribution Program\n${program}`],
      ['a comment', `## Contribution Program\n<!--\n- [x] ${program}\n-->`],
      ['another section', `${template}\n- [x] ${program}`],
    ])('ignores a program mention in %s', async (_, body) => {
      const { run, addLabels } = setup();
      await run(body);
      expect(addLabels).not.toHaveBeenCalled();
    });
  });
});
