import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { validateRenderShortcuts } from './validate-render-shortcuts.mjs';

const script = fileURLToPath(new URL('./validate-render-shortcuts.mjs', import.meta.url));
const scripts = { 'render:demo': 'remotion render src/index.ts Demo out/demo.mp4' };
const compositionImport = "import { Composition } from 'remotion';";
const root = `${compositionImport}
export const RemotionRoot = () => <Composition id="Demo" />;`;
const table = `### Render Shortcuts

| Command | Composition | Output |
|---|---|---|`;
const row = '| `npm run render:demo` | `Demo` | `out/demo.mp4` |';
const readme = `${table}\n${row}`;

function validate(changes) {
  return validateRenderShortcuts({ scripts, root, readme, ...changes });
}

test('the CLI validates the real video package from another directory', () => {
  const output = execFileSync(process.execPath, [script], {
    cwd: new URL('../../', import.meta.url),
    encoding: 'utf8',
  });
  assert.match(output, /^Validated [1-9]\d* render shortcuts?\.$/m);
});

test('importing the validator does not run the CLI', () => {
  const output = execFileSync(process.execPath, ['--input-type=module', '-'], {
    cwd: new URL('../', import.meta.url),
    input: "import './scripts/validate-render-shortcuts.mjs';",
    encoding: 'utf8',
  });
  assert.equal(output, '');
});

test('the CLI validates a package and reports unregistered targets', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'render-shortcuts-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const pkg = join(dir, 'video');
  const target = join(pkg, 'scripts', 'validate.mjs');
  mkdirSync(join(pkg, 'scripts'), { recursive: true });
  mkdirSync(join(pkg, 'src'));
  copyFileSync(script, target);
  symlinkSync(fileURLToPath(new URL('../node_modules', import.meta.url)), join(pkg, 'node_modules'), 'junction');
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ scripts }));
  writeFileSync(join(pkg, 'README.md'), readme);

  function checkInvocation(...args) {
    const options = { cwd: dir, encoding: 'utf8' };
    writeFileSync(join(pkg, 'src/Root.tsx'), root);
    assert.equal(execFileSync(process.execPath, args, options).trim(), 'Validated 1 render shortcut.');

    writeFileSync(join(pkg, 'src/Root.tsx'), root.replace('Demo', 'Other'));
    const { status, stderr } = spawnSync(process.execPath, args, options);
    assert.equal(status, 1);
    assert.match(stderr, /\[render:demo\].*Demo.*not registered/);
  }

  checkInvocation(target);
  await t.test('ordinary and preserved external symlinks validate the target package', (t) => {
    const link = join(dir, 'check.mjs');
    try {
      symlinkSync(target, link);
    } catch (error) {
      if (process.platform === 'win32' && error.code === 'EPERM') return t.skip('Windows denied file symlink creation');
      throw error;
    }
    checkInvocation(link);
    checkInvocation('--preserve-symlinks-main', link);
  });
});

test('a matching shortcut passes without requiring a shortcut for every composition', () => {
  const result = validate({
    root: `${compositionImport}
      export const RemotionRoot = () => (<><Composition id="Extra" /><Composition id="Demo" /></>);`,
  });
  assert.deepEqual(result, { count: 1, errors: [] });
});

test('discovers new scripts, tolerates reordered rows and whitespace, and ignores other sections and fences', () => {
  const result = validate({
    scripts: {
      ...scripts,
      'render:new-cut': ' remotion   render\t./src/index.ts NewCut  out/new.mp4 ',
      'preview:demo': 'remotion render src/index.ts Demo out/preview.mp4 --scale=0.5',
    },
    root: `${compositionImport}
    export const RemotionRoot = () => {
      return (
        <>
          <Composition id="Demo" />
          <Composition
            component={Cut}
            id={'NewCut'}
          ></Composition>
        </>
      );
    };`,
    readme: [
      '## Approved Compositions',
      row,
      '~~~md',
      table,
      row,
      '~~~',
      table.replace('|---|---|---|', '| :--- | ---: | :---: |'),
      '| npm  run render:new-cut | NewCut | out/new.mp4 |',
      '| npm run preview:demo | Demo | out/preview.mp4 |',
      row,
      '',
      '`npm run render:demo` is a full render.',
      '```md',
      row,
      '```',
      '### Custom Renders',
      row,
    ]
      .join('\n')
      .replaceAll('\n', '\r\n'),
  });
  assert.deepEqual(result, { count: 2, errors: [] });
});

test('comments, unrelated IDs and unused JSX cannot register a shortcut target', () => {
  const { errors } = validate({
    root: `${compositionImport}
      const unused = <Composition id="Demo" />;
      export const RemotionRoot = () => (
        <>
          {/* <Composition id="Demo" /> */}
          <div id="Demo">{label}</div>
          <svg:path id="Demo" />
          <Demo-widget id="Demo" />
          <Composition id="Other" />
        </>
      );`,
  });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /\[render:demo\].*Demo.*not registered.*src\/Root\.tsx/);
});

test('nested intrinsic elements expose static registrations but ignore expressions and namespaced subtrees', () => {
  const result = validate({
    root: `${compositionImport}
      export const RemotionRoot = () => (
        <div>
          {flag && <Composition id={dynamic} />}
          <svg:path><Composition id={dynamic} /></svg:path>
          <section><Composition id="Demo" /></section>
        </div>
      );`,
  });
  assert.deepEqual(result, { count: 1, errors: [] });
});

test('Composition must be a value import from remotion, with no local shadowing', () => {
  for (const input of [
    root.replace(compositionImport, ''),
    root.replace(compositionImport, 'const Composition = () => null;'),
    root.replace('remotion', 'other'),
    root.replace('import {', 'import type {'),
    root.replace('{ Composition }', '{ Folder as Composition }'),
    root.replace('()', '({ Composition })'),
  ]) {
    const { errors } = validate({ root: input });
    assert.match(errors.join('\n'), /<Composition>.*remotion/, input);
    assert.match(errors.join('\n'), /\[render:demo\].*Demo.*not registered/, input);
  }
});

test('only imported Remotion and React wrappers expose their children', () => {
  for (const [tag, binding] of [
    ['Folder', "import { Folder } from 'remotion';"],
    ['Fragment', "import { Fragment } from 'react';"],
    ['React.Fragment', "import React from 'react';"],
    ['React.Fragment', "import * as React from 'react';"],
  ]) {
    const wrapped = root.replace('<Composition id="Demo" />', `<${tag}><Composition id="Demo" /></${tag}>`);
    assert.deepEqual(validate({ root: binding + wrapped }), { count: 1, errors: [] }, binding);
    const local = tag === 'React.Fragment' ? 'const React = { Fragment: () => null };' : `const ${tag} = () => null;`;
    const { errors } = validate({ root: local + wrapped });
    assert.ok(errors[0]?.includes(`<${tag}>`), tag);
    assert.match(errors.join('\n'), /\[render:demo\].*Demo.*not registered/);
  }
});

test('a Composition with duplicate id attributes cannot register its first id', () => {
  const { errors } = validate({ root: root.replace('id="Demo"', 'id="Demo" id="Other"') });
  assert.match(errors.join('\n'), /src\/Root\.tsx: .*exactly one static string id/);
  assert.match(errors.join('\n'), /\[render:demo\].*Demo.*not registered/);
});

test('quoted JSX IDs decode decimal and hexadecimal character references', () => {
  for (const id of ['"Demo"', '"D&#101;mo"', "'D&#x65;mo'", '"&#68;&#x65;mo"']) {
    assert.deepEqual(validate({ root: root.replace('"Demo"', id) }), { count: 1, errors: [] }, id);
  }
});

test('malformed, out-of-range and double-encoded references cannot register a shortcut', () => {
  for (const id of ['D&#101mo', 'D&#x110000;mo', 'D&#38;#101;mo']) {
    const { errors } = validate({ root: root.replace('Demo', id) });
    assert.match(errors.join('\n'), /\[render:demo\].*Demo.*not registered/, id);
  }
});

test('expression IDs use JavaScript string escapes and keep character references literal', () => {
  for (const id of ["{'Demo'}", "{'D\\x65mo'}"]) {
    assert.deepEqual(validate({ root: root.replace('"Demo"', id) }), { count: 1, errors: [] }, id);
  }
  const { errors } = validate({ root: root.replace('"Demo"', "{'D&#101;mo'}") });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /\[render:demo\].*Demo.*not registered/);
});

test('unsupported wrappers and aliases are named alongside supported registrations', () => {
  const { errors } = validate({
    root: `import { Composition, Composition as Comp, Folder } from 'remotion';
      import React, { Fragment } from 'react';
      const Wrapper = () => <Composition id="Hidden" />;
      export const RemotionRoot = () => (
        <Folder name="Examples">
          <Fragment><React.Fragment><Composition id="Demo" /></React.Fragment></Fragment>
          <Wrapper />
          <Comp id="Extra" />
        </Folder>
      );`,
  });
  assert.equal(errors.length, 2);
  assert.match(errors[0], /src\/Root\.tsx: unsupported registration .*<Wrapper>/);
  assert.match(errors[1], /src\/Root\.tsx: unsupported registration .*<Comp>/);
});

test('reports a documented shortcut missing from package.json', () => {
  const { errors } = validate({ readme: `${readme}\n${row.replace('render:demo', 'render:gone')}` });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /\[render:gone\].*README\.md.*missing from package\.json/);
});

test('reports both an unregistered script target and the resulting README mismatch', () => {
  const { errors } = validate({ scripts: { 'render:demo': scripts['render:demo'].replace('Demo', 'Unknown') } });
  assert.equal(errors.length, 2);
  assert.match(errors[0], /\[render:demo\].*Unknown.*not registered/);
  assert.match(errors[1], /\[render:demo\].*ID mismatch.*package\.json.*Unknown.*README\.md.*Demo/);
});

test('either a stale README ID or output path fails independently', () => {
  const id = validate({ readme: readme.replace('Demo', 'Wrong') });
  assert.match(id.errors.join('\n'), /\[render:demo\].*ID mismatch.*package\.json.*Demo.*README\.md.*Wrong/);
  const path = validate({ readme: readme.replace('demo.mp4', 'wrong.mp4') });
  assert.match(
    path.errors.join('\n'),
    /\[render:demo\].*path mismatch.*package\.json.*demo\.mp4.*README\.md.*wrong\.mp4/,
  );
});

test('requires exactly one README row for each render script', () => {
  const missing = validate({ scripts: { ...scripts, 'render:extra': scripts['render:demo'] } });
  assert.match(missing.errors.join('\n'), /\[render:extra\].*Missing.*README\.md/);
  const duplicate = validate({ readme: `${readme}\n${row}` });
  assert.match(duplicate.errors.join('\n'), /\[render:demo\].*Duplicate.*README\.md/);
});

test('rejects unsupported commands instead of skipping them', () => {
  for (const command of [
    'remotion render src/index.ts Demo',
    'remotion render other.ts Demo out/demo.mp4',
    scripts['render:demo'] + ' && echo extra',
  ]) {
    const { errors } = validate({ scripts: { 'render:demo': command } });
    assert.match(errors.join('\n'), /\[render:demo\].*package\.json.*expected/);
  }
});

test('rejects missing, ambiguous and malformed tables, including extra broken rows', () => {
  for (const input of [
    '',
    table,
    readme + '\n' + table,
    readme.replace('---', 'bad'),
    readme.replace('\n|---', '\n\n|---'),
    table + '\n\n' + row,
    table + '\n<!--\n' + row + '\n-->',
    readme + '\n| npm run render:broken | Demo |',
  ]) {
    assert.match(validate({ readme: input }).errors.join('\n'), /README\.md: .*Render Shortcuts/);
  }
});

test('empty inputs, invalid TSX and dynamic IDs cannot silently pass', () => {
  assert.match(validate({ scripts: {}, root: '', readme: '' }).errors.join('\n'), /package\.json: no render/);
  assert.match(validate({ root: root + ' <' }).errors.join('\n'), /src\/Root\.tsx:/);
  assert.match(validate({ root: root.replace('"Demo"', '{id}') }).errors.join('\n'), /static string id/);
  const conditional = 'export const RemotionRoot = () => { if (flag) return null; return <Composition id="Demo" />; };';
  assert.match(validate({ root: conditional }).errors.join('\n'), /src\/Root\.tsx:/);
});
