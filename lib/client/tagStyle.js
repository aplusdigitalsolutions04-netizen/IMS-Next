// Tags from Row Appearance are saved as { tagName, tagColor, intensity? } where tagColor is "#rrggbb|intensity"
// (the colour picked plus how strong, in %). Using tagColor directly as a CSS colour broke it ("#4f46e5|15"), so every
// table that shows tags goes through these helpers.

export const DEFAULT_TAG_HEX = "#4f46e5";

export function tagParts(tag) {
  const [rawHex, rawIntensity] = String(tag?.tagColor || "").split("|");
  const hex = /^#[0-9a-f]{6}$/i.test(rawHex) ? rawHex : DEFAULT_TAG_HEX;
  const intensity = Number(tag?.intensity) || parseInt(rawIntensity, 10) || 15;
  return { hex, intensity };
}

/** Inline style for the small tag chip next to an order number. */
export function tagChipStyle(tag) {
  const { hex } = tagParts(tag);
  return { backgroundColor: `${hex}20`, color: hex, borderColor: `${hex}50` };
}

/** Parses a row's saved tags (JSON string or array) into a list; never throws. */
export function parseRowTags(tags) {
  if (Array.isArray(tags)) return tags;
  try {
    const list = tags ? JSON.parse(tags) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** Background colour for the WHOLE table row: the first tag's colour at its intensity. undefined when the row has no tag. */
export function tagRowBackground(tags) {
  const first = parseRowTags(tags).find((t) => t?.tagColor);
  if (!first) return undefined;
  const { hex, intensity } = tagParts(first);
  return `${hex}${Math.round(Math.min(Math.max(intensity, 0), 100) * 2.55).toString(16).padStart(2, "0")}`;
}
