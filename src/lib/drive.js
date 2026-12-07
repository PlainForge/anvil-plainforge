/** Extracts a Google Drive file id from the common share-link formats. */
export function driveFileId(url) {
  if (!url || typeof url !== 'string') return null;
  const patterns = [/\/file\/d\/([\w-]{10,})/, /\/d\/([\w-]{10,})/, /[?&]id=([\w-]{10,})/];
  for (const p of patterns) {
    const m = url.match(p);
    if (m) return m[1];
  }
  return null;
}

/**
 * Older "anyone with the link" files carry a per-file resource key in their share link
 * (…?resourcekey=0-abc). Without it Drive refuses the request, so keep it on every URL we build.
 */
export function driveResourceKey(url) {
  return url?.match(/[?&]resourcekey=([\w-]+)/i)?.[1] || null;
}

const withKey = (base, key, joiner = '?') => (key ? `${base}${joiner}resourcekey=${encodeURIComponent(key)}` : base);

export const driveThumbnail = (id, width = 800, key = null) =>
  withKey(`https://drive.google.com/thumbnail?id=${id}&sz=w${width}`, key, '&');
export const drivePreview = (id, key = null) => withKey(`https://drive.google.com/file/d/${id}/preview`, key);
export const driveView = (id, key = null) => withKey(`https://drive.google.com/file/d/${id}/view`, key);

/** Extracts a Google Drive folder id from a folder link (…/drive/folders/<id>, …?id=<id>). */
export function driveFolderId(url) {
  if (!url || typeof url !== 'string') return null;
  return url.match(/\/folders\/([\w-]{10,})/)?.[1] || url.match(/[?&]id=([\w-]{10,})/)?.[1] || null;
}

export const driveFolderUrl = (id) => `https://drive.google.com/drive/folders/${id}`;
