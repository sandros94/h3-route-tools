/** The labels of a comma-separated list, trimmed, the empty ones left out. */
export function splitLabels(list: string): string[] {
  return list
    .split(",")
    .map((label) => label.trim())
    .filter(Boolean);
}
