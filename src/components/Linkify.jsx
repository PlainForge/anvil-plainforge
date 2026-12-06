// http(s) URLs and bare "www." addresses.
const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"']+/gi;
// Punctuation that usually ends the sentence rather than the URL.
const TRAILING = `.,;:!?'"]}`;

/** Splits trailing punctuation off a matched URL. A ")" stays if the URL opened one (e.g. Wikipedia links). */
function trimUrl(raw) {
  let end = raw.length;
  while (end > 0) {
    const ch = raw[end - 1];
    if (TRAILING.includes(ch)) end -= 1;
    else if (ch === ')') {
      const body = raw.slice(0, end);
      if ((body.match(/\(/g) || []).length >= (body.match(/\)/g) || []).length) break;
      end -= 1;
    } else break;
  }
  return [raw.slice(0, end), raw.slice(end)];
}

/** Renders plain text with web addresses turned into links that open in a new tab. */
export default function Linkify({ text }) {
  if (!text) return null;
  const parts = [];
  let last = 0;
  for (const match of text.matchAll(URL_RE)) {
    const [url, tail] = trimUrl(match[0]);
    const start = match.index;
    if (start > last) parts.push(text.slice(last, start));
    const href = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    parts.push(
      <a key={start} className="msg-link" href={href} target="_blank" rel="noopener noreferrer nofollow" onClick={(e) => e.stopPropagation()}>
        {url}
      </a>,
    );
    if (tail) parts.push(tail);
    last = start + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}
