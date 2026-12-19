import type { HtmlDocument } from '../types';

/**
 * Single-pass offline substring search with field weighting and AND multi-token semantics.
 * Avoids intermediate feature-join / unused-field allocations for smooth mobile typing.
 */
export function searchDocuments(
  docs: HtmlDocument[],
  contentMap: Map<string, string>,
  query: string
): HtmlDocument[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return docs;

  const tokens = normalized.split(/\s+/);
  const tokenCount = tokens.length;
  const scored: Array<{ doc: HtmlDocument; score: number }> = [];

  for (let i = 0; i < docs.length; i++) {
    const doc = docs[i];
    const title = doc.title.toLowerCase();
    const fileName = doc.fileName.toLowerCase();
    const convTitle = doc.conversationTitle ? doc.conversationTitle.toLowerCase() : '';
    const appName = doc.sourceAppName.toLowerCase();
    const excerpt = doc.excerpt.toLowerCase();
    const features = doc.cover.features;
    const body = contentMap.get(doc.id) ?? '';

    let totalScore = 0;
    let matchedAll = true;

    for (let t = 0; t < tokenCount; t++) {
      const token = tokens[t];
      if (!token) continue;

      let tokenScore = 0;
      if (title.indexOf(token) !== -1) tokenScore += 5;
      if (fileName.indexOf(token) !== -1) tokenScore += 3;
      if (convTitle && convTitle.indexOf(token) !== -1) tokenScore += 3;
      if (appName.indexOf(token) !== -1) tokenScore += 2;
      if (excerpt.indexOf(token) !== -1) tokenScore += 2;
      if (features.length > 0) {
        for (let f = 0; f < features.length; f++) {
          if (features[f].toLowerCase().indexOf(token) !== -1) {
            tokenScore += 1;
            break;
          }
        }
      }
      if (body && body.indexOf(token) !== -1) tokenScore += 1;

      if (tokenScore === 0) {
        matchedAll = false;
        break;
      }
      totalScore += tokenScore;
    }

    if (matchedAll) {
      scored.push({ doc, score: totalScore });
    }
  }

  scored.sort((a, b) => b.score - a.score || b.doc.updatedAt - a.doc.updatedAt);
  const result = new Array<HtmlDocument>(scored.length);
  for (let i = 0; i < scored.length; i++) {
    result[i] = scored[i].doc;
  }
  return result;
}
