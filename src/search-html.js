import { parseDocument } from 'htmlparser2';

export function parseSearchHtml(html) {
  return parseDocument(String(html ?? ''));
}

export function findElements(root, predicate) {
  const found = [];
  const stack = root ? [root] : [];
  while (stack.length) {
    const node = stack.pop();
    if (node?.type === 'tag' && predicate(node)) found.push(node);
    const children = node?.children || [];
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push(children[index]);
    }
  }
  return found;
}

export function findFirst(root, predicate) {
  return findElements(root, predicate)[0] || null;
}

export function hasClass(node, className) {
  return typeof node?.attribs?.class === 'string'
    && node.attribs.class.split(/\s+/).includes(className);
}

export function textContent(root) {
  if (!root) return '';
  const chunks = [];
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    if (node?.type === 'text') {
      chunks.push(node.data || '');
      continue;
    }
    const children = node?.children || [];
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push(children[index]);
    }
  }
  return chunks.join('');
}

export function closestElement(node, predicate) {
  let current = node;
  while (current) {
    if (current.type === 'tag' && predicate(current)) return current;
    current = current.parent;
  }
  return null;
}
