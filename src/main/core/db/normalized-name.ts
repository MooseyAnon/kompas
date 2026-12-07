/** Shared by SQLite and its callers; deliberately independent of locale. */
export function cleanName(name: string): string {
  return name.trim().replace(/\s+/gu, ' ');
}

export function normalizedName(name: string): string {
  return cleanName(name).toLowerCase();
}
