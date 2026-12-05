/**
 * Books converted from PDF break paragraphs where the PDF broke lines or pages:
 * "…нейтринного" / "спалаху" become two paragraphs. Such pieces are marked here
 * and the book's stylesheet (see bookCss) shows them as one paragraph again.
 *
 * Only attributes change, never the document's structure: the places saved as
 * CFIs (positions, the way back from a note) point to the same text as before.
 */

/** The attribute on the pieces: "first" on the paragraph that starts, "next" on each that goes on. */
export const JOIN_ATTRIBUTE = 'data-reader-join';

/** Text that stops mid-sentence: on a letter, a digit or a comma. */
const OPEN_END = /[\p{L}\p{N},]$/u;
/** Text that goes on a sentence: a lowercase letter. */
const LOWER_START = /^\p{Ll}/u;

/** Whether the second paragraph's text is the first one's, broken off. */
export function continues(previous: string, next: string): boolean {
  return OPEN_END.test(previous.trimEnd()) && LOWER_START.test(next.trimStart());
}

/** Calibre keeps the PDF's page anchors ("page_25") when it converts one. */
export function looksMadeFromPdf(doc: Document): boolean {
  return doc.querySelector('[id^="page_"]') !== null;
}

const PICTURES = 'img, svg, image, video, table';

/**
 * The first-line indent the book's stylesheets give an element. Read from the rules,
 * not the computed style: the section is not laid out yet when it is marked.
 */
function declaredIndent(element: HTMLElement): string {
  let indent = '';
  for (const sheet of Array.from(element.ownerDocument.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue; // A stylesheet from elsewhere can't be read.
    }
    for (const rule of Array.from(rules)) {
      // Rules come from the book's window, so `instanceof CSSStyleRule` would not match.
      const { selectorText, style } = rule as Partial<CSSStyleRule>;
      if (!selectorText || !style?.textIndent) continue;
      try {
        if (element.matches(selectorText)) indent = style.textIndent;
      } catch {
        // A selector this browser does not know.
      }
    }
  }
  return element.style.textIndent || indent;
}

/** Marks the broken pieces in a section of the book; returns how many were joined. */
export function markBrokenParagraphs(doc: Document): number {
  if (!doc.body || !looksMadeFromPdf(doc)) return 0;
  let joined = 0;
  for (const paragraph of Array.from(doc.body.querySelectorAll('p'))) {
    const next = paragraph.nextElementSibling;
    if (next?.localName !== 'p' || paragraph.querySelector(PICTURES) || next.querySelector(PICTURES)) continue;
    if (!continues(paragraph.textContent ?? '', next.textContent ?? '')) continue;

    if (!paragraph.hasAttribute(JOIN_ATTRIBUTE)) {
      // Joined pieces are laid out inline, which drops the first line's indent: keep it.
      // Read before marking: the joining rules themselves set the indent to 0.
      const indent = declaredIndent(paragraph);
      if (parseFloat(indent) > 0) paragraph.style.setProperty('--reader-indent', indent);
      paragraph.setAttribute(JOIN_ATTRIBUTE, 'first');
    }
    next.setAttribute(JOIN_ATTRIBUTE, 'next');
    joined++;
  }
  return joined;
}

/** The rules that show the marked pieces as one paragraph. */
export const JOIN_CSS = `
  p[${JOIN_ATTRIBUTE}] { display: inline !important; margin: 0 !important; text-indent: 0 !important; }
  p[${JOIN_ATTRIBUTE}="first"]::before { content: ""; display: inline-block; width: var(--reader-indent, 0); }
  p[${JOIN_ATTRIBUTE}="next"]::before { content: " "; }
`;
