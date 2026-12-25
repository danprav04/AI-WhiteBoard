import test from 'node:test';
import assert from 'node:assert/strict';

import { escapeHtml, renderInline, renderMarkdown, sanitizeUrl } from '../public/markdown.js';

test('escapeHtml escapes the five HTML-significant characters', () => {
  assert.equal(escapeHtml(`<a href="x" title='y'>&</a>`), '&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;');
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(undefined), '');
  assert.equal(escapeHtml(42), '42');
});

test('sanitizeUrl only allows http(s), plus mailto when requested', () => {
  assert.equal(sanitizeUrl('https://example.com/a?b=1'), 'https://example.com/a?b=1');
  assert.equal(sanitizeUrl('http://example.com'), 'http://example.com/');
  assert.equal(sanitizeUrl('mailto:hi@example.com'), null);
  assert.equal(sanitizeUrl('mailto:hi@example.com', { allowMailto: true }), 'mailto:hi@example.com');
  assert.equal(sanitizeUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeUrl('JaVaScRiPt:alert(1)'), null);
  assert.equal(sanitizeUrl('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(sanitizeUrl('vbscript:msgbox(1)'), null);
  assert.equal(sanitizeUrl('/relative/path'), null);
  assert.equal(sanitizeUrl('//example.com/x'), null);
  assert.equal(sanitizeUrl(''), null);
  assert.equal(sanitizeUrl(null), null);
});

test('empty or whitespace-only input renders to an empty string', () => {
  assert.equal(renderMarkdown(''), '');
  assert.equal(renderMarkdown('   \n\n\t  '), '');
  assert.equal(renderMarkdown(null), '');
  assert.equal(renderMarkdown(undefined), '');
});

test('headings levels 1-6 and closing hashes', () => {
  const md = ['# One', '## Two ##', '### Three', '#### Four', '##### Five', '###### Six'].join('\n\n');
  assert.equal(
    renderMarkdown(md),
    '<h1>One</h1>\n<h2>Two</h2>\n<h3>Three</h3>\n<h4>Four</h4>\n<h5>Five</h5>\n<h6>Six</h6>',
  );
});

test('paragraphs keep single newlines as line breaks', () => {
  assert.equal(renderMarkdown('Hello\nworld'), '<p>Hello<br>world</p>');
  assert.equal(renderMarkdown('first\n\nsecond'), '<p>first</p>\n<p>second</p>');
  assert.equal(renderMarkdown('  padded  '), '<p>padded</p>');
});

test('emphasis, strong, strikethrough and underscores inside words', () => {
  assert.equal(renderMarkdown('**bold** and *italic*'), '<p><strong>bold</strong> and <em>italic</em></p>');
  assert.equal(renderMarkdown('***both***'), '<p><strong><em>both</em></strong></p>');
  assert.equal(renderMarkdown('~~gone~~'), '<p><del>gone</del></p>');
  assert.equal(renderMarkdown('a _very_ fine __day__'), '<p>a <em>very</em> fine <strong>day</strong></p>');
  assert.equal(renderMarkdown('snake_case_name stays'), '<p>snake_case_name stays</p>');
});

test('backslash escapes disable markdown punctuation', () => {
  assert.equal(renderMarkdown('\\*not italic\\*'), '<p>*not italic*</p>');
  assert.equal(renderMarkdown('\\*\\*not bold\\*\\*'), '<p>**not bold**</p>');
  assert.equal(renderMarkdown('\\# not a heading'), '<p># not a heading</p>');
  assert.equal(renderInline('a \\[b\\](c)'), 'a [b](c)');
});

test('inline code is escaped and not formatted', () => {
  assert.equal(renderMarkdown('`const x = 1 < 2`'), '<p><code>const x = 1 &lt; 2</code></p>');
  assert.equal(renderMarkdown('`<b>*x*</b>`'), '<p><code>&lt;b&gt;*x*&lt;/b&gt;</code></p>');
  assert.equal(renderMarkdown('` code `'), '<p><code>code</code></p>');
  assert.equal(renderMarkdown('a ` b ` c'), '<p>a <code>b</code> c</p>');
  assert.equal(renderMarkdown('`  `'), '<p><code>  </code></p>');
});

test('links are rendered with safe attributes and emphasized labels', () => {
  assert.equal(
    renderMarkdown('[Docs](https://example.com/docs)'),
    '<p><a href="https://example.com/docs" target="_blank" rel="noopener noreferrer">Docs</a></p>',
  );
  assert.equal(
    renderMarkdown('[**Bold** _link_](https://example.com/x "title ignored")'),
    '<p><a href="https://example.com/x" target="_blank" rel="noopener noreferrer"><strong>Bold</strong> <em>link</em></a></p>',
  );
  assert.equal(
    renderMarkdown('[Mail](mailto:hi@example.com)'),
    '<p><a href="mailto:hi@example.com" target="_blank" rel="noopener noreferrer">Mail</a></p>',
  );
  assert.equal(
    renderMarkdown('[Query](https://example.com/?a=1&b=2)'),
    '<p><a href="https://example.com/?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">Query</a></p>',
  );
});

test('unsafe link and image URLs never become links or images', () => {
  const hostile = [
    '[x](javascript:alert)',
    '[x](JaVaScRiPt:alert)',
    '[x](data:text/html,boom)',
    '[x](vbscript:msgbox)',
    '[x](//evil.example/x)',
    '![x](javascript:alert)',
    '![x](data:image/svg+xml,<svg/onload=alert(1)>)',
  ].join('\n\n');
  const html = renderMarkdown(hostile);
  assert.ok(!html.includes('<a '), html);
  assert.ok(!html.includes('<img'), html);
  assert.ok(html.includes('[x](javascript:alert)'));
});

test('images render only for http(s) URLs with escaped attributes', () => {
  assert.equal(
    renderMarkdown('![A dot](https://example.com/dot.png)'),
    '<p><img class="md-image" src="https://example.com/dot.png" alt="A dot" loading="lazy" referrerpolicy="no-referrer"></p>',
  );
  assert.equal(
    renderInline('![a"b](https://example.com/x.png "cap")'),
    '<img class="md-image" src="https://example.com/x.png" alt="a&quot;b" loading="lazy" referrerpolicy="no-referrer">',
  );
});

test('bare URLs are autolinked and trailing punctuation stays outside', () => {
  assert.equal(
    renderMarkdown('See https://example.com/docs.'),
    '<p>See <a href="https://example.com/docs" target="_blank" rel="noopener noreferrer">https://example.com/docs</a>.</p>',
  );
  assert.equal(
    renderMarkdown('Wait (https://en.wikipedia.org/wiki/Foo_(bar))!'),
    '<p>Wait (<a href="https://en.wikipedia.org/wiki/Foo_(bar)" target="_blank" rel="noopener noreferrer">https://en.wikipedia.org/wiki/Foo_(bar)</a>)!</p>',
  );
  assert.equal(
    renderInline('https://example.com/?a=1&b=2'),
    '<a href="https://example.com/?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">https://example.com/?a=1&amp;b=2</a>',
  );
  assert.equal(renderInline('http://localhost:3000/api/display, then'), '<a href="http://localhost:3000/api/display" target="_blank" rel="noopener noreferrer">http://localhost:3000/api/display</a>, then');
});

test('fenced code blocks keep content verbatim and escape HTML', () => {
  assert.equal(
    renderMarkdown('```python\nconst a = 1 < 2 && "x";\nalert(a);\n```'),
    '<pre class="md-code"><code>const a = 1 &lt; 2 &amp;&amp; &quot;x&quot;;\nalert(a);</code></pre>',
  );
  assert.equal(
    renderMarkdown('```html\n<div class="x">**not bold**</div>\n```'),
    '<pre class="md-code"><code>&lt;div class=&quot;x&quot;&gt;**not bold**&lt;/div&gt;</code></pre>',
  );
  assert.equal(renderMarkdown('~~~\nplain\n~~~'), '<pre class="md-code"><code>plain</code></pre>');
  assert.equal(renderMarkdown('```\nunclosed fence\nstill code'), '<pre class="md-code"><code>unclosed fence\nstill code</code></pre>');
});

test('longer fences can contain shorter fences', () => {
  const md = '````md\n```js\nconst a = 1;\n```\n````';
  assert.equal(
    renderMarkdown(md),
    '<pre class="md-code"><code>```js\nconst a = 1;\n```</code></pre>',
  );
});

test('unordered and ordered lists', () => {
  assert.equal(renderMarkdown('- one\n- two\n* three'), '<ul><li>one</li><li>two</li><li>three</li></ul>');
  assert.equal(renderMarkdown('1. first\n2. second'), '<ol><li>first</li><li>second</li></ol>');
  assert.equal(renderMarkdown('3. third\n4. fourth'), '<ol start="3"><li>third</li><li>fourth</li></ol>');
  assert.equal(renderMarkdown('- **bold** item\n- with `code`'), '<ul><li><strong>bold</strong> item</li><li>with <code>code</code></li></ul>');
});

test('nested lists are parsed inside their parent item', () => {
  const md = ['- parent', '  - child a', '  - child b', '- sibling'].join('\n');
  assert.equal(
    renderMarkdown(md),
    '<ul><li>parent<ul><li>child a</li><li>child b</li></ul></li><li>sibling</li></ul>',
  );

  const ordered = ['1. first', '   - bullet under first', '2. second'].join('\n');
  assert.equal(
    renderMarkdown(ordered),
    '<ol><li>first<ul><li>bullet under first</li></ul></li><li>second</li></ol>',
  );
});

test('task list items render a checkbox span and checked state', () => {
  assert.equal(
    renderMarkdown('- [ ] open\n- [x] done\n- [X] also done\n- [ ]not a task'),
    '<ul><li><span class="md-task" aria-hidden="true"></span>open</li>' +
      '<li><span class="md-task is-checked" aria-hidden="true">✓</span>done</li>' +
      '<li><span class="md-task is-checked" aria-hidden="true">✓</span>also done</li>' +
      '<li>[ ]not a task</li></ul>',
  );
});

test('lists with blank lines between items are marked loose', () => {
  assert.equal(
    renderMarkdown('- one\n\n- two'),
    '<ul class="md-loose"><li>one</li><li>two</li></ul>',
  );
});

test('tables support alignment, escaped pipes and ragged rows', () => {
  const md = [
    '| Name | Score | Note |',
    '| :--- | :---: | ---: |',
    '| Ada | 10 | a \\| b |',
    '| Grace | 9 |',
  ].join('\n');

  assert.equal(
    renderMarkdown(md),
    '<div class="md-table-wrap"><table><thead><tr>' +
      '<th style="text-align:left">Name</th><th style="text-align:center">Score</th><th style="text-align:right">Note</th>' +
      '</tr></thead><tbody>' +
      '<tr><td style="text-align:left">Ada</td><td style="text-align:center">10</td><td style="text-align:right">a | b</td></tr>' +
      '<tr><td style="text-align:left">Grace</td><td style="text-align:center">9</td><td style="text-align:right"></td></tr>' +
      '</tbody></table></div>',
  );
});

test('blockquotes and nested blockquotes', () => {
  assert.equal(
    renderMarkdown('> **Quoted** text\n> second line'),
    '<blockquote><p><strong>Quoted</strong> text<br>second line</p></blockquote>',
  );
  assert.equal(
    renderMarkdown('> outer\n> > inner'),
    '<blockquote><p>outer</p>\n<blockquote><p>inner</p></blockquote></blockquote>',
  );
});

test('horizontal rules', () => {
  assert.equal(renderMarkdown('---'), '<hr>');
  assert.equal(renderMarkdown('before\n\n***\n\nafter'), '<p>before</p>\n<hr>\n<p>after</p>');
  assert.equal(renderMarkdown('- - -'), '<hr>');
});

test('CRLF and NUL bytes are normalized', () => {
  assert.equal(renderMarkdown('# Title\r\n\r\nBody\u0000 here'), '<h1>Title</h1>\n<p>Body here</p>');
});

test('raw HTML and script payloads are always escaped', () => {
  const hostile = [
    '<script>alert("xss")</script>',
    '<img src=x onerror=alert(1)>',
    '<svg onload=alert(1)>',
    '<a href="javascript:alert(1)">click</a>',
    '<iframe src="https://evil.example"></iframe>',
  ].join('\n\n');
  const html = renderMarkdown(hostile);
  assert.ok(!html.includes('<script'), html);
  assert.ok(!html.includes('<img'), html);
  assert.ok(!html.includes('<svg'), html);
  assert.ok(!html.includes('<iframe'), html);
  assert.ok(!html.includes('<a href="javascript'), html);
  assert.ok(html.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'));
  assert.ok(html.includes('&lt;svg onload=alert(1)&gt;'));
  // A URL that was plain text inside escaped markup may still become a safe http(s) link.
  assert.ok(html.includes('&lt;iframe src=&quot;<a href="https://evil.example/" target="_blank" rel="noopener noreferrer">https://evil.example</a>&quot;&gt;&lt;/iframe&gt;'));
});

test('HTML inside headings, lists, tables, quotes and code stays inert', () => {
  const md = [
    '# <img src=x onerror=alert(1)>',
    '- <script>alert(2)</script>',
    '| <b>h</b> |',
    '| --- |',
    '| <i>c</i> |',
    '> <svg onload=alert(3)>',
    '`<script>alert(4)</script>`',
    '```',
    '<iframe src="https://evil.example"></iframe>',
    '```',
  ].join('\n');

  const html = renderMarkdown(md);
  assert.ok(!/<(script|img|svg|iframe|i|b)\b/.test(html), html);
  assert.ok(html.includes('<h1>&lt;img src=x onerror=alert(1)&gt;</h1>'));
  assert.ok(html.includes('<td>&lt;i&gt;c&lt;/i&gt;</td>'));
  assert.ok(html.includes('<blockquote><p>&lt;svg onload=alert(3)&gt;</p></blockquote>'));
  assert.ok(html.includes('<code>&lt;script&gt;alert(4)&lt;/script&gt;</code>'));
});
