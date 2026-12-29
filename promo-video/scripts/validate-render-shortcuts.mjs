import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const scriptPath = realpathSync(new URL(import.meta.url));
const require = createRequire(scriptPath);
const renderCommand = /^remotion render (?:\.\/)?src\/index\.ts (\w[\w-]*) ([\w./][\w./-]*)$/;

function decodeJsxId(text) {
  // Only numeric JSX references can encode characters allowed by renderCommand's ID pattern.
  return text.replace(/&#(?:(\d+)|x([\da-fA-F]+));/g, (reference, decimal, hex) => {
    const codePoint = hex ? Number.parseInt(hex, 16) : Number(decimal);
    return codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : reference;
  });
}

function compositionIds(root, errors) {
  // Resolve TypeScript after reading package.json so malformed JSON gets a concise CLI error.
  const ts = require('typescript');
  const source = ts.createSourceFile('src/Root.tsx', root, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const ids = new Set();
  if (source.parseDiagnostics.length) {
    errors.push(`src/Root.tsx: ${source.parseDiagnostics[0].messageText}`);
    return ids;
  }

  // Only inspect JSX returned by the component registered in src/index.ts.
  const component = source.statements
    .filter(ts.isVariableStatement)
    .flatMap((statement) => statement.declarationList.declarations)
    .find((declaration) => declaration.name.getText(source) === 'RemotionRoot')?.initializer;
  let jsx = component && ts.isArrowFunction(component) ? component.body : undefined;
  if (jsx && ts.isBlock(jsx)) {
    const [first] = jsx.statements;
    jsx = jsx.statements.length === 1 && ts.isReturnStatement(first) ? first.expression : undefined;
  }
  if (!jsx) {
    errors.push('src/Root.tsx: expected a RemotionRoot arrow function with a single static JSX return.');
    return ids;
  }

  // Bind only Root.tsx so a local or shadowed name cannot stand in for an import.
  const options = { noResolve: true, noLib: true, types: [] };
  const host = ts.createCompilerHost(options);
  host.getSourceFile = (file) => (file === source.fileName ? source : undefined);
  const checker = ts.createProgram([source.fileName], options, host).getTypeChecker();

  function hasImport(tagName, moduleName) {
    const member = ts.isPropertyAccessExpression(tagName);
    const binding = member ? tagName.expression : tagName;
    const declarations = checker.getSymbolAtLocation(binding)?.declarations;
    if (declarations?.length !== 1) return false;
    const [declaration] = declarations;
    if (ts.isTypeOnlyImportDeclaration(declaration)) return false;
    if (ts.findAncestor(declaration, ts.isImportDeclaration)?.moduleSpecifier.text !== moduleName) return false;
    // React.Fragment uses a default or namespace import. Other tags use named imports.
    if (member) return ts.isImportClause(declaration) || ts.isNamespaceImport(declaration);
    return ts.isImportSpecifier(declaration) && !declaration.propertyName;
  }

  function visit(node) {
    if (ts.isParenthesizedExpression(node)) return visit(node.expression);
    if (ts.isJsxFragment(node)) return node.children.forEach(visit);
    if (ts.isJsxText(node) || (ts.isJsxExpression(node) && !node.expression)) return;

    const tag = ts.isJsxElement(node) ? node.openingElement : node;
    if (!ts.isJsxOpeningElement(tag) && !ts.isJsxSelfClosingElement(tag)) {
      errors.push('src/Root.tsx: expected static composition registrations.');
      return;
    }
    const name = tag.tagName.getText(source);
    if (ts.isJsxNamespacedName(tag.tagName)) return;
    if (ts.isIdentifier(tag.tagName) && /^[a-z]|-/.test(name)) {
      // Inspect static JSX children, ignoring unrelated expressions such as {label}.
      if (ts.isJsxElement(node)) {
        for (const child of node.children) {
          if (!ts.isJsxExpression(child)) visit(child);
        }
      }
      return;
    }
    if (!['Composition', 'Folder', 'Fragment', 'React.Fragment'].includes(name)) {
      errors.push(`src/Root.tsx: unsupported registration element <${name}>. Use <Composition> directly.`);
      return;
    }
    const moduleName = name === 'Composition' || name === 'Folder' ? 'remotion' : 'react';
    if (!hasImport(tag.tagName, moduleName)) {
      errors.push(`src/Root.tsx: <${name}> must use a value import from '${moduleName}'.`);
      return;
    }
    if (name !== 'Composition') {
      if (ts.isJsxElement(node)) node.children.forEach(visit);
      return;
    }

    const props = tag.attributes.properties;
    const idProps = props.filter((prop) => ts.isJsxAttribute(prop) && prop.name.getText(source) === 'id');
    const id = idProps.length === 1 ? idProps[0].initializer : undefined;
    const value = id && ts.isJsxExpression(id) ? id.expression : id;
    if (!value || !ts.isStringLiteralLike(value) || !value.text || props.some(ts.isJsxSpreadAttribute)) {
      errors.push('src/Root.tsx: each Composition needs exactly one static string id and no spread attributes.');
      return;
    }
    ids.add(ts.isStringLiteral(id) ? decodeJsxId(id.text) : value.text);
  }

  visit(jsx);
  if (!ids.size) errors.push('src/Root.tsx: no static Composition IDs found.');
  return ids;
}

function shortcutTable(readme, errors) {
  const rows = [];
  let inSection = false;
  let found = false;
  let fence;
  let lastRow;
  const lines = readme.replace(/<!--[\s\S]*?-->/g, '\n').split(/\r?\n/);
  for (const [index, raw] of lines.entries()) {
    const line = raw.trim();
    if (fence) {
      if (line.startsWith(fence) && /^(`+|~+)$/.test(line)) fence = undefined;
      continue;
    }
    fence = line.match(/^(`{3,}|~{3,})/)?.[1];
    if (fence) continue;
    if (/^#{1,6}\s/.test(line)) {
      inSection = /^###\s+Render\s+Shortcuts$/.test(line);
      if (inSection && found) errors.push('README.md: duplicate Render Shortcuts section.');
      found ||= inSection;
    } else if (inSection && line.includes('|')) {
      if (rows.length && index !== lastRow + 1) {
        errors.push(`README.md: expected one continuous Render Shortcuts table. Detached row: ${line}`);
      }
      rows.push(
        line
          .replace(/^\||\|$/g, '')
          .split('|')
          .map((cell) => cell.trim().replace(/^`([^`]+)`$/, '$1')),
      );
      lastRow = index;
    }
  }
  return rows;
}

function documentedShortcuts(readme, errors) {
  const docs = new Map();
  const [header, separator, ...entries] = shortcutTable(readme, errors);
  if (
    header?.join('|') !== 'Command|Composition|Output' ||
    separator?.length !== 3 ||
    !separator.every((cell) => /^:?-+:?$/.test(cell))
  ) {
    errors.push('README.md: expected a Render Shortcuts table with Command, Composition and Output columns.');
    return docs;
  }
  for (const row of entries) {
    const [command, id, output] = row;
    const name = command.match(/^npm\s+run\s+([\w:.-]+)$/)?.[1];
    if (name && !name.startsWith('render:')) continue;
    if (!name || name === 'render:' || row.length !== 3 || !id || !output) {
      errors.push(`README.md: malformed Render Shortcuts row: ${row.join(' | ')}`);
    } else if (docs.has(name)) {
      errors.push(`[${name}] Duplicate shortcut in README.md.`);
    } else {
      docs.set(name, { id, output });
    }
  }
  if (!docs.size) errors.push('README.md: no shortcuts in the Render Shortcuts table.');
  return docs;
}

export function validateRenderShortcuts({ scripts, root, readme }) {
  const errors = [];
  const ids = compositionIds(root, errors);
  const docs = documentedShortcuts(readme, errors);
  const shortcuts = Object.entries(scripts ?? {}).filter(([name]) => name.startsWith('render:'));
  if (!shortcuts.length) errors.push('package.json: no render:* scripts found.');

  for (const [name, command] of shortcuts) {
    const row = docs.get(name);
    if (!row) errors.push(`[${name}] Missing from the README.md Render Shortcuts table.`);

    const match = typeof command === 'string' && renderCommand.exec(command.trim().replace(/[ \t]+/g, ' '));
    if (!match) {
      errors.push(`[${name}] package.json: expected "remotion render src/index.ts <id> <output>", got "${command}".`);
      continue;
    }
    const [, id, output] = match;
    if (!ids.has(id)) errors.push(`[${name}] package.json targets "${id}", which is not registered in src/Root.tsx.`);
    if (!row) continue;
    if (row.id !== id) {
      errors.push(`[${name}] Composition ID mismatch: package.json "${id}", README.md "${row.id}".`);
    }
    if (row.output !== output) {
      errors.push(`[${name}] Output path mismatch: package.json "${output}", README.md "${row.output}".`);
    }
  }
  for (const name of docs.keys()) {
    if (!Object.hasOwn(scripts ?? {}, name)) {
      errors.push(`[${name}] Documented in README.md but missing from package.json.`);
    }
  }
  return { count: shortcuts.length, errors };
}

const entry = process.argv[1];
if (entry && existsSync(entry) && realpathSync(entry) === scriptPath) {
  const read = (file) => readFileSync(join(dirname(scriptPath), '..', file), 'utf8');
  try {
    const { count, errors } = validateRenderShortcuts({
      scripts: JSON.parse(read('package.json')).scripts,
      root: read('src/Root.tsx'),
      readme: read('README.md'),
    });
    if (errors.length) {
      console.error(errors.join('\n'));
      process.exitCode = 1;
    } else {
      console.log(`Validated ${count} render shortcut${count === 1 ? '' : 's'}.`);
    }
  } catch (error) {
    const context = error instanceof SyntaxError ? 'Invalid package.json' : 'Cannot validate render shortcuts';
    console.error(`${context}: ${error.message}`);
    process.exitCode = 1;
  }
}
