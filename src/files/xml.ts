export const decodeXml = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (m, e: string) => {
    const lower = e.toLowerCase();
    if (lower === 'lt') return '<';
    if (lower === 'gt') return '>';
    if (lower === 'amp') return '&';
    if (lower === 'quot') return '"';
    if (lower === 'apos') return "'";
    const code = lower.startsWith('#x')
      ? parseInt(lower.slice(2), 16)
      : parseInt(lower.slice(1), 10);
    return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : m;
  });

/** Thrown for XML that is not well-formed (or uses DTDs/entities this parser does not expand). */
export class XmlError extends Error {}
const fail = (why: string): never => {
  throw new XmlError(why);
};

export type Kind = 'open' | 'close' | 'empty' | 'chars' | 'cdata' | 'comment' | 'pi' | 'decl';
export interface Token {
  raw: string;
  kind: Kind;
  name: string;
}
const TOKEN =
  /<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<![^>]*>|<\/?[^\s<>/!?][^\s<>/]*(?:"[^"]*"|'[^']*'|[^'">])*>|[^<]+/g;

/** Lossless tokenization: the tokens concatenate back to the input, or it throws. */
export function tokenize(xml: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  for (const m of xml.matchAll(TOKEN)) {
    if (m.index !== at) fail('stray markup');
    const raw = m[0];
    at += raw.length;
    const kind: Kind =
      raw[0] !== '<'
        ? 'chars'
        : raw.startsWith('<![CDATA[')
          ? 'cdata'
          : raw.startsWith('<!--')
            ? 'comment'
            : raw.startsWith('<?')
              ? 'pi'
              : raw.startsWith('<!')
                ? 'decl'
                : raw[1] === '/'
                  ? 'close'
                  : raw.endsWith('/>')
                    ? 'empty'
                    : 'open';
    tokens.push({ raw, kind, name: /^<\/?([^\s/>]+)/.exec(raw)?.[1] ?? '' });
  }
  if (at !== xml.length) fail('stray markup');
  return tokens;
}

const NAME = /^[A-Za-z_][\w.-]*(?::[A-Za-z_][\w.-]*)?$/;
const ATTRIBUTE = /\s+([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
// Legal XML 1.0 characters; a lone surrogate or C0 control (other than tab/LF/CR) is not.
// Built from an escaped string: a regex literal with lone surrogates is emitted raw by the bundler,
// and a content script that is not valid UTF-8 stops Chrome from loading the extension at all.
const ILLEGAL = new RegExp(String.raw`[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]|\p{Cs}`, 'u');
const REFERENCES = /&(?!(?:lt|gt|amp|quot|apos|#\d+|#x[0-9a-fA-F]+);)/;

/** Attributes of a start/empty tag, in order, decoded. Throws on anything malformed. */
export function tagAttributes(raw: string): [string, string][] {
  const name = /^<([^\s/>]+)/.exec(raw)![1]!;
  const end = raw.endsWith('/>') ? raw.length - 2 : raw.length - 1;
  const out: [string, string][] = [];
  let i = 1 + name.length;
  while (i < end) {
    ATTRIBUTE.lastIndex = i;
    const m = ATTRIBUTE.exec(raw);
    if (!m || m.index !== i) {
      if (/^\s*$/.test(raw.slice(i, end))) break;
      return fail('bad attribute');
    }
    const value = m[2] ?? m[3]!;
    if (!NAME.test(m[1]!) || value.includes('<') || REFERENCES.test(value)) fail('bad attribute');
    out.push([m[1]!, decodeXml(value)]);
    i = ATTRIBUTE.lastIndex;
  }
  return out;
}

/**
 * Tokenize and check well-formedness: element and attribute names, unique attributes, quoted
 * values, entity references (only the predefined and numeric ones), legal characters, balanced
 * tags, exactly one root, no DOCTYPE/ENTITY declarations, and every namespace prefix declared in
 * scope. Returns the tokens of a valid document.
 */
export function parseXml(xml: string): Token[] {
  const tokens = tokenize(xml);
  const stack: { name: string; prefixes: Set<string> }[] = [];
  let roots = 0;
  let declared = new Set(['xml', 'xmlns']);
  tokens.forEach((t, i) => {
    switch (t.kind) {
      case 'decl':
        return fail('DOCTYPE/ENTITY declarations are not accepted');
      case 'pi':
        if (/^<\?xml[\s?]/i.test(t.raw) && i !== 0) fail('misplaced XML declaration');
        if (ILLEGAL.test(t.raw)) fail('illegal character');
        return;
      case 'comment':
        if (t.raw.slice(4, -3).includes('--') || ILLEGAL.test(t.raw)) fail('bad comment');
        return;
      case 'cdata':
        if (!stack.length || ILLEGAL.test(t.raw)) fail('bad CDATA');
        return;
      case 'chars':
        if (ILLEGAL.test(t.raw) || REFERENCES.test(t.raw) || t.raw.includes(']]>'))
          fail('bad character data');
        if (!stack.length && t.raw.trim()) fail('text outside the root');
        return;
      case 'open':
      case 'empty': {
        if (!NAME.test(t.name)) fail('bad element name');
        if (!stack.length && roots++) fail('more than one root');
        const attrs = tagAttributes(t.raw);
        const names = attrs.map(([n]) => n);
        if (new Set(names).size !== names.length) fail('duplicate attribute');
        const scope = new Set(declared);
        for (const [n, v] of attrs)
          if (n.startsWith('xmlns:')) {
            if (!v) fail('empty namespace');
            scope.add(n.slice(6));
          }
        for (const n of [t.name, ...names.filter((n) => !n.startsWith('xmlns'))]) {
          const prefix = n.includes(':') ? n.split(':')[0]! : '';
          if (prefix && !scope.has(prefix)) fail(`undeclared prefix ${prefix}`);
        }
        if (t.kind === 'open') {
          stack.push({ name: t.name, prefixes: declared });
          declared = scope;
        }
        return;
      }
      case 'close': {
        if (!/^<\/[^\s>]+\s*>$/.test(t.raw)) fail('bad end tag');
        const open = stack.pop();
        if (!open || open.name !== t.name) fail('unbalanced tags');
        declared = open!.prefixes;
        return;
      }
    }
  });
  if (stack.length || roots !== 1) fail('unbalanced tags');
  return tokens;
}

export const escapeText = (s: string) =>
  s.replace(/[&<>\r]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\r': '&#13;' })[c]!);
export const escapeAttribute = (s: string, quote: string) =>
  s.replace(/[&<"'\t\n\r]/g, (c) =>
    (c === '"' || c === "'") && c !== quote ? c : `&#${c.charCodeAt(0)};`,
  );
