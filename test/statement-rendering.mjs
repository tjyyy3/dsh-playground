import assert from 'node:assert/strict';
import { createRequire, registerHooks } from 'node:module';
import { resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const rendererPackage = pathToFileURL(resolve(process.argv[2] ?? '.', 'package.json'));
const renderer = createRequire(rendererPackage);
registerHooks({
  resolve(specifier, context, next) {
    return next(specifier, specifier === 'react' ? { ...context, parentURL: rendererPackage.href } : context);
  },
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', source: 'export default {}', shortCircuit: true };
    return next(url, context);
  },
});
const { MarkdownText } = renderer('@deepseek-ai/dsh-client-ui-primitives');
const { createElement } = renderer('react');
const { renderToStaticMarkup } = renderer('react-dom/server');
const { JSDOM } = renderer('jsdom');
const { window } = new JSDOM();
Object.assign(globalThis, { DOMParser: window.DOMParser, Node: window.Node, Element: window.Element });
const { renderStatementBody } = await import('../src/client/catalog/statement.js');

function render(content, factory = (slot, { text, running }) => {
  assert.equal(slot, 'conversation.chat.reasoning.content');
  assert.equal(running, false);
  return createElement(MarkdownText, { text, variant: 'compact', labels: { code: { copyLabel: 'Copy', copiedLabel: 'Copied' } } });
}) {
  return JSDOM.fragment(renderToStaticMarkup(createElement('section', {}, renderStatementBody(content, factory))));
}

test('statement comparisons render as table cells and TeX with the DSH factory', () => {
  for (const comparison of ['x < y', 'x<y']) {
    const table = '| Rule | Formula |\n| --- | --- |\n| Error < 5 | $' + comparison + '$ |';
    const display = '$$\n' + comparison + '\n$$';
    for (const suffix of ['', '\n\nhttps://example.test']) {
      const cells = render(table + suffix).querySelectorAll('tbody td');
      assert.equal(cells[0]?.textContent, 'Error < 5', comparison);
      assert.equal(cells[1]?.querySelector('.katex annotation')?.textContent, comparison);
      assert.equal(render(display + suffix).querySelector('.katex-display annotation')?.textContent, comparison);
    }
  }
});

test('an isolated URL preserves the following indented code and literal fallbacks', () => {
  const code = 'example\n  nested\n\n![figure](./image.png)';
  const indented = code.split('\n').map(line => line && '    ' + line).join('\n');
  const content = ['https://example.test', indented, '<b>literal</b>', '[paper](./paper.pdf)', '![figure](./image.png)'].join('\n\n');
  const result = render(content);
  assert.equal(result.querySelector('pre code')?.textContent, code);
  assert.deepEqual([...result.querySelectorAll('pre.pg-statement')].map(node => node.textContent),
    ['https://example.test\n\n', '<b>literal</b>\n\n']);
  assert.equal(result.querySelector('a, img, b'), null);
  assert.equal(render(content, (_slot, _input, { fallback }) => fallback).textContent, content);
});

test('a grading table keeps formulas and turns reference links into text', () => {
  const statement = '| Formula | Reference |\n| --- | --- |\n| $x < y$ | [rubric](https://example.test/rubric) |';
  const result = render(statement);
  const cells = result.querySelectorAll('tbody td');
  assert.equal(cells[0]?.querySelector('.katex annotation')?.textContent, 'x < y');
  assert.equal(cells[1]?.textContent, 'rubric');
  assert.equal(result.querySelector('a, pre.pg-statement'), null);
});
