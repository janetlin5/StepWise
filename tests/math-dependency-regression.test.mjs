import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown from 'react-markdown';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import katex from 'katex';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
test('math dependency uses patched KaTeX consistently', () => {
  assert.equal(katex.version, '0.18.2');
  for (const plugin of ['rehype-katex', 'micromark-extension-math']) {
    const fromPlugin = createRequire(require.resolve(plugin));
    assert.equal(fromPlugin.resolve('katex'), require.resolve('katex'));
  }
});
test('inline and display tutoring math still render through markdown pipeline', () => {
  const html = renderToStaticMarkup(createElement(ReactMarkdown, {
    remarkPlugins: [remarkMath], rehypePlugins: [rehypeKatex]
  }, 'Solve $x^2 + 1$.\n\n$$\n\\frac{1}{2}\n$$'));
  assert.match(html, /class="katex"/);
  assert.match(html, /class="katex-display"/);
  assert.match(html, /<math/);
  assert.doesNotMatch(html, /katex-error/);
});
test('untrusted math cannot create external links', () => {
  const html = renderToStaticMarkup(createElement(ReactMarkdown, {
    remarkPlugins: [remarkMath], rehypePlugins: [rehypeKatex]
  }, String.raw`$\href{https://example.invalid}{click}$`));
  assert.doesNotMatch(html, /<a\b|href="https:\/\/example\.invalid/);
});

test('inherited trust option cannot enable external link rendering', () => {
  const options = Object.create({ trust: true });
  const html = katex.renderToString(String.raw`\href{https://example.invalid}{click}`, options);
  assert.doesNotMatch(html, /<a\b|href="https:\/\/example\.invalid/);
});
