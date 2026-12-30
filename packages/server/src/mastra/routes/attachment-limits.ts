// What a composer attachment may be, checked by controller-guard.ts before a message
// reaches Mastra's built-in session routes.
//
// Mastra DOWNLOADS any file given as an http(s) URL (`downloadAssetsFromMessages`), so
// the guard only accepts inline base64 data, of a media type the models read, under a
// size cap.

/** The media types a composer attachment may have: images, PDFs and plain text. */
export const ATTACHMENT_MEDIA_TYPES = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'application/pdf',
  'text/plain',
  'text/markdown',
  'text/csv',
] as const;

/** At most this many files per message. */
export const MAX_ATTACHMENTS = 4;

/** At most this many bytes per file, decoded (Anthropic's per-image cap). */
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
