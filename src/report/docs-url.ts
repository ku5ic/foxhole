// A report read from a file can set docs_url to anything, so only a plain https URL with no
// character that could end a Markdown link is rendered as a link.
const PLAIN_HTTPS_URL = /^https:\/\/[^\s()<>[\]`\\"']+$/;

function linkableDocsUrl(docsUrl: string | null): string | null {
  return docsUrl !== null && PLAIN_HTTPS_URL.test(docsUrl) ? docsUrl : null;
}

export { linkableDocsUrl };
