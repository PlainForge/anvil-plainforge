import { useState } from 'react';
import { ExternalLink, Info, Play } from 'lucide-react';
import { MEDIA_SERVICE_ACCOUNT } from '../firebase';
import { useData } from '../context/DataContext';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { driveFileId, drivePreview, driveResourceKey, driveThumbnail, driveView } from '../lib/drive';
import { mediaUrl, useMediaToken } from '../lib/media';
import { Spinner } from './EmptyState';
import { Thumbnail } from '../views/ContentLibrary';

/**
 * Plays a content item inside the app by streaming it through the `media` function.
 * If the file can't be streamed, desktop falls back to Drive's embedded player and
 * touch devices (where that player fails) get a link to open the file in Drive.
 */
export default function MediaPlayer({ projectId, item }) {
  const { isManager } = useData();
  const { token, failed } = useMediaToken(projectId, item);
  const [broken, setBroken] = useState(false);
  const canEmbed = useMediaQuery('(hover: hover) and (pointer: fine)');
  const fileId = driveFileId(item.driveLink);
  const resourceKey = driveResourceKey(item.driveLink);
  const driveUrl = fileId ? driveView(fileId, resourceKey) : item.driveLink;
  const isImage = item.kind === 'image';

  if (fileId && !failed && !broken) {
    if (!token)
      return (
        <div className={`player ${isImage ? 'is-image' : ''}`}>
          <div className="player-loading">
            <Thumbnail link={item.driveLink} kind={item.kind} large />
            <span className="player-spinner">
              <Spinner />
            </span>
          </div>
        </div>
      );
    return (
      <div className={`player ${isImage ? 'is-image' : ''}`}>
        {isImage ? (
          <img className="player-media" src={mediaUrl(token)} alt={item.title} onError={() => setBroken(true)} />
        ) : (
          <video
            key={token}
            className="player-media"
            src={mediaUrl(token)}
            poster={driveThumbnail(fileId, 1280, resourceKey)}
            controls
            playsInline
            preload="metadata"
            onError={() => setBroken(true)}
          />
        )}
      </div>
    );
  }

  const hint = fileId && isManager && MEDIA_SERVICE_ACCOUNT && (
    <p className="player-hint">
      <Info size={14} />
      <span>
        To play this in the app, share the file (or its Drive folder) as Viewer with <code>{MEDIA_SERVICE_ACCOUNT}</code>, or set it to “Anyone with the link”.
      </span>
    </p>
  );

  if (fileId && canEmbed)
    return (
      <>
        <div className={`player ${isImage ? 'is-image' : ''}`}>
          <iframe src={drivePreview(fileId, resourceKey)} title={item.title} allow="autoplay; fullscreen" allowFullScreen loading="lazy" />
        </div>
        {hint}
      </>
    );

  return (
    <>
      <div className={`player ${isImage ? 'is-image' : ''}`}>
        <a className="player-poster" href={driveUrl} target="_blank" rel="noreferrer">
          <Thumbnail link={item.driveLink} kind={item.kind} large projectId={projectId} itemId={item.id} />
          <span className="poster-overlay">
            <span className="poster-play">{isImage ? <ExternalLink size={24} /> : <Play size={28} fill="currentColor" />}</span>
            <span className="poster-caption">{isImage ? 'Open in Google Drive' : 'Play in Google Drive'}</span>
          </span>
        </a>
      </div>
      {hint}
    </>
  );
}
