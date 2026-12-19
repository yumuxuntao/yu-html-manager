import type { HtmlDocument } from '../types';

/**
 * Lightweight offline substring search with field weighting and AND multi-token semantics.
 * Zero heavy tokenizer dictionaries; fast for Chinese & English across thousands of docs.
 */
export function searchDocuments(
  docs: HtmlDocument[],
  contentMap: Map<string, string>,
  query: string
): HtmlDocument[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return docs;

  const tokens = normalized.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return docs;

  const scored: Array<{ doc: HtmlDocument; score: number }> = [];

  for (const doc of docs) {
    const title = doc.title.toLowerCase();
    const fileName = doc.fileName.toLowerCase();
    const convTitle = (doc.conversationTitle ?? '').toLowerCase();
    const appName = doc.sourceAppName.toLowerCase();
    const excerpt = doc.excerpt.toLowerCase();
    const features = doc.cover.features.join(' ').toLowerCase();
    const body = contentMap.get(doc.id) ?? '';

    let totalScore = 0;
    let allMatched = true;

    for (const token of tokens) {
      let tokenScore = 0;
      if (title.includes(token)) tokenScore += 5;
      if (fileName.includes(token)) tokenScore += 3;
      if (convTitle.includes(token)) tokenScore += 3;
      if (appName.includes(token)) tokenScore += 2;
      if (excerpt.includes(token)) tokenScore += 2;
      if (features.includes(token)) tokenScore += 1;
      if (body.includes(token)) tokenScore += 1;

      if (tokenScore === 0) {
        allMatched = false;
        break;
      }
      totalScore += tokenScore;
    }

    if (allMatched) {
      scored.push({ doc, score: totalScore });
    }
  }

  scored.sort((a, b) => b.score - a.score || b.doc.updatedAt - a.doc.updatedAt);
  return scored.map((item) => item.doc);
}
