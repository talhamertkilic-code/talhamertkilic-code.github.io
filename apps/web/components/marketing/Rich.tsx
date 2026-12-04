import { Fragment, type ReactNode } from 'react';

/**
 * A line of copy with its few marks, so a dictionary can stay plain strings.
 *
 *   *seal*     the seal-coloured accent a headline carries
 *   {strong}   the brighter phrase inside a paragraph
 *   [cite]     a reference or a date, set in the citation face
 *   |          a line break on wider screens
 *   ~          a line break on every screen
 *
 * Three languages share one layout; the marks are what lets "Önce *5 gün*
 * deneyin" and "Try it *free for 5 days*" put the accent on different words.
 */
export function Rich({
  text,
  strongClass = 'text-text-on-ink',
  citeClass = 'cite text-text-on-ink',
}: {
  text: string;
  strongClass?: string;
  citeClass?: string;
}): ReactNode {
  const parts = text.split(/(\*[^*]+\*|\{[^}]+\}|\[[^\]]+\]|\||~)/g).filter((part) => part !== '');
  return (
    <>
      {parts.map((part, i) => {
        if (part === '|') return <br key={i} className="hidden sm:block" />;
        if (part === '~') return <br key={i} />;
        if (part.startsWith('*') && part.endsWith('*')) {
          return (
            <span key={i} className="seal-text">
              {part.slice(1, -1)}
            </span>
          );
        }
        if (part.startsWith('{') && part.endsWith('}')) {
          return (
            <span key={i} className={strongClass}>
              {part.slice(1, -1)}
            </span>
          );
        }
        if (part.startsWith('[') && part.endsWith(']')) {
          return (
            <span key={i} className={citeClass}>
              {part.slice(1, -1)}
            </span>
          );
        }
        return <Fragment key={i}>{part}</Fragment>;
      })}
    </>
  );
}
