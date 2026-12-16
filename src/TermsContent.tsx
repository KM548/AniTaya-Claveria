import type { ReactNode } from "react";

export type TermsDocument = {
  content: string;
  version: number;
  updatedAt: string | null;
};

function renderInline(text: string): ReactNode[] {
  return text.split(/(\*\*.+?\*\*)/g).map((part, index) =>
    part.startsWith("**") && part.endsWith("**")
      ? <strong key={index}>{part.slice(2, -2)}</strong>
      : part);
}

export function TermsContent({ content }: { content: string }) {
  const lines = content.split(/\r?\n/);
  const blocks: ReactNode[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index].trim();
    if (!line) {
      index += 1;
      continue;
    }

    const heading = line.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      const Heading = heading[1].length <= 2 ? "h2" : "h3";
      blocks.push(<Heading key={index}>{renderInline(heading[2])}</Heading>);
      index += 1;
      continue;
    }

    const bullet = line.match(/^[-*]\s+(.+)$/);
    const numbered = line.match(/^\d+\.\s+(.+)$/);
    if (bullet || numbered) {
      const isNumbered = Boolean(numbered);
      const items: ReactNode[] = [];
      while (index < lines.length) {
        const item = lines[index].trim().match(
          isNumbered ? /^\d+\.\s+(.+)$/ : /^[-*]\s+(.+)$/,
        );
        if (!item) break;
        items.push(<li key={index}>{renderInline(item[1])}</li>);
        index += 1;
      }
      const List = isNumbered ? "ol" : "ul";
      blocks.push(<List key={`list-${index}`}>{items}</List>);
      continue;
    }

    const paragraph: string[] = [];
    while (index < lines.length && lines[index].trim() &&
      !/^(#{1,4})\s+/.test(lines[index].trim()) &&
      !/^[-*]\s+/.test(lines[index].trim()) &&
      !/^\d+\.\s+/.test(lines[index].trim())) {
      paragraph.push(lines[index].trim());
      index += 1;
    }
    blocks.push(<p key={`paragraph-${index}`}>{paragraph.map((part, partIndex) => (
      <span key={partIndex}>{partIndex > 0 && <br />}{renderInline(part)}</span>
    ))}</p>);
  }

  return <div className="terms-content">{blocks}</div>;
}
