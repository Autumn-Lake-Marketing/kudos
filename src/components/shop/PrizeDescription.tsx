import { parseDescription } from "@/lib/points/description";

/**
 * A prize description: paragraphs split on blank lines, "- " lines as a highlights list. Always
 * plain text (React escapes it), so a description can't add HTML, scripts or links.
 */
export function PrizeDescription({ text }: { text: string }) {
  const blocks = parseDescription(text);
  if (blocks.length === 0) return null;
  return (
    <div className="prize-description">
      {blocks.map((block, i) =>
        block.kind === "paragraph" ? (
          <p key={i}>{block.text}</p>
        ) : (
          <ul key={i} className="prize-highlights">
            {block.items.map((item, j) => (
              <li key={j}>{item}</li>
            ))}
          </ul>
        ),
      )}
    </div>
  );
}
