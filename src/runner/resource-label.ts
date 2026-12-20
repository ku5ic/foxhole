const MAX_PATH_LENGTH = 200;

// A resource's path without its query or origin, as findings show it and IDs hash it.
function sanitizeResourceUrl(rawUrl: string): string {
  const path = URL.canParse(rawUrl)
    ? new URL(rawUrl).pathname
    : (rawUrl.split("?", 1)[0] ?? rawUrl);
  return path.slice(0, MAX_PATH_LENGTH);
}

function formatKb(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export { formatKb, sanitizeResourceUrl };
