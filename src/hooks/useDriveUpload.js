import { useCallback, useEffect, useRef, useState } from 'react';
import { callables } from '../firebase';
import { errorMessage } from '../lib/errors';

const toBase64 = (blob) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

const transient = (err) => ['unavailable', 'deadline-exceeded', 'internal', 'functions/unavailable', 'functions/deadline-exceeded', 'functions/internal'].includes(err?.code);

/**
 * Uploads a file from the device into the project's linked Google Drive folder, piece by piece
 * through the functions. state: null | { name, sent, size, error? }. `start` resolves with the
 * Drive file ({ id, name, mimeType, link }) or null when cancelled or failed.
 */
export function useDriveUpload(projectId) {
  const [state, setState] = useState(null);
  const current = useRef(null); // { uploadId, cancelled }

  const cancel = useCallback(() => {
    const up = current.current;
    if (!up) return;
    up.cancelled = true;
    current.current = null;
    setState(null);
    if (up.uploadId) callables.cancelDriveUpload({ uploadId: up.uploadId }).catch(() => {});
  }, []);

  // Closing the form stops an upload in progress.
  useEffect(() => cancel, [cancel]);

  const start = useCallback(
    async (file) => {
      cancel();
      const up = { uploadId: null, cancelled: false };
      current.current = up;
      setState({ name: file.name, sent: 0, size: file.size });
      try {
        const { data } = await callables.startDriveUpload({ projectId, name: file.name, mimeType: file.type, size: file.size });
        up.uploadId = data.uploadId;
        let offset = 0;
        let failures = 0;
        while (!up.cancelled) {
          const piece = file.slice(offset, Math.min(offset + data.chunkSize, file.size));
          try {
            const { data: res } = await callables.uploadDriveChunk({ uploadId: up.uploadId, offset, data: await toBase64(piece) });
            failures = 0;
            if (res.done) {
              current.current = null;
              setState(null);
              return res.file;
            }
            offset = res.received;
            setState((s) => s && { ...s, sent: offset });
          } catch (err) {
            if (!transient(err) || ++failures > 3) throw err;
            await new Promise((r) => setTimeout(r, 1000 * failures));
          }
        }
        return null;
      } catch (err) {
        if (up.cancelled) return null;
        current.current = null;
        if (up.uploadId) callables.cancelDriveUpload({ uploadId: up.uploadId }).catch(() => {});
        setState({ name: file.name, sent: 0, size: file.size, error: errorMessage(err) });
        return null;
      }
    },
    [projectId, cancel],
  );

  return { state, start, cancel, clear: () => setState(null), uploading: !!state && !state.error };
}
