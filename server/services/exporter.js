import { strToU8, zipSync } from 'fflate';
import { parse, serialize } from 'parse5';

const SCAFFOLD_ATTRIBUTES = new Set([
  'data-bp-overlay-layer',
  'data-bp-overlay-outline',
  'data-bp-overlay-padding',
  'data-bp-overlay-badge'
]);
const SCAFFOLD_MARKERS = new Set([
  ...SCAFFOLD_ATTRIBUTES,
  'data-bp-overlay',
  'data-bp-preview',
  'data-bp-editor-style',
  'data-bp-editor-script',
  'data-bp-click-router',
  'data-bp-overlay-controller'
]);

function isScaffoldNode(node) {
  return node.attrs?.some((attribute) => SCAFFOLD_MARKERS.has(attribute.name)) ?? false;
}

function cleanTree(node) {
  if (node.content) cleanTree(node.content);
  if (!Array.isArray(node.childNodes)) return;

  node.childNodes = node.childNodes.filter((child) => !isScaffoldNode(child));
  for (const child of node.childNodes) cleanTree(child);

  if (node.attrs) {
    node.attrs = node.attrs.filter((attribute) => {
      const name = attribute.name.toLowerCase();
      return !name.startsWith('data-bp-') && !SCAFFOLD_ATTRIBUTES.has(name);
    });
  }
}

function ensureAssetReferences(document) {
  const html = document.childNodes.find((node) => node.tagName === 'html');
  const head = html?.childNodes.find((node) => node.tagName === 'head');
  const body = html?.childNodes.find((node) => node.tagName === 'body');
  if (!head || !body) return;

  const hasStylesheet = (head.childNodes ?? []).some((node) =>
    node.tagName === 'link'
    && node.attrs?.some((attribute) => attribute.name === 'rel' && attribute.value === 'stylesheet')
    && node.attrs?.some((attribute) => attribute.name === 'href'
      && (attribute.value === 'styles.css' || attribute.value === './styles.css')));
  if (!hasStylesheet) {
    head.childNodes.push({
      nodeName: 'link',
      tagName: 'link',
      attrs: [
        { name: 'rel', value: 'stylesheet' },
        { name: 'href', value: 'styles.css' }
      ],
      namespaceURI: 'http://www.w3.org/1999/xhtml',
      childNodes: [],
      parentNode: head
    });
  }

  const hasScript = (body.childNodes ?? []).some((node) =>
    node.tagName === 'script'
    && node.attrs?.some((attribute) => attribute.name === 'src'
      && (attribute.value === 'script.js' || attribute.value === './script.js')));
  if (!hasScript) {
    body.childNodes.push({
      nodeName: 'script',
      tagName: 'script',
      attrs: [
        { name: 'src', value: 'script.js' },
        { name: 'defer', value: '' }
      ],
      namespaceURI: 'http://www.w3.org/1999/xhtml',
      childNodes: [],
      parentNode: body
    });
  }
}

export function sanitizeExportHtml(source) {
  if (typeof source !== 'string') {
    throw new TypeError('html must be a string.');
  }

  const document = parse(source);
  cleanTree(document);
  ensureAssetReferences(document);
  return serialize(document);
}

export function createExportArchive({ html, css, js }, response) {
  const zip = zipSync({
    'index.html': strToU8(sanitizeExportHtml(html)),
    'styles.css': strToU8(css),
    'script.js': strToU8(js)
  }, { level: 6 });
  return response
    .status(200)
    .set('Content-Type', 'application/zip')
    .attachment('blueprintai-export.zip')
    .send(Buffer.from(zip));
}
