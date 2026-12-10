import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseSearchHtml,
  findElements,
  findFirst,
  hasClass,
  textContent,
  closestElement
} from '../src/search-html.js';

test('htmlparser2 helpers find search result links and decode nested text', () => {
  const document = parseSearchHtml('<li class="b_algo"><h2><a href="https://www.instagram.com/reel/abc/">A &amp; B <strong>Reel</strong></a></h2><div class="b_caption"><p>Caption <em>text</em></p></div></li>');
  const result = findFirst(document, node => node.name === 'li' && hasClass(node, 'b_algo'));
  const heading = findFirst(result, node => node.name === 'h2');
  const anchor = findFirst(heading, node => node.name === 'a');
  const caption = findFirst(result, node => node.name === 'p');

  assert.equal(anchor.attribs.href, 'https://www.instagram.com/reel/abc/');
  assert.equal(textContent(anchor), 'A & B Reel');
  assert.equal(textContent(caption), 'Caption text');
  assert.equal(closestElement(anchor, node => node.name === 'li'), result);
  assert.equal(findElements(document, node => node.name === 'a').length, 1);
});
