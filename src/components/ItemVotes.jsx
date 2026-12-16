import { collection, deleteDoc, doc, query, serverTimestamp, setDoc, where } from 'firebase/firestore';
import { ThumbsDown, ThumbsUp } from 'lucide-react';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { useUserLookup } from '../context/DataContext';
import { useToast } from '../context/ToastContext';
import { useQuerySnapshot } from '../hooks/useFirestore';

/*
 * Likes and dislikes of a library item, per version: one vote per person per version, stored in
 * items/{id}/votes/v<version>_<uid>. The onItemVote function keeps each version's totals on the
 * item (stats.<version>), which is what lists show.
 */

function who(voters, lookup, verb) {
  if (!voters.length) return verb;
  const names = voters.map((v) => lookup(v.uid).displayName);
  return names.length > 4 ? `${names.slice(0, 4).join(', ')} and ${names.length - 4} more` : names.join(', ');
}

/** Like and dislike buttons for one version, with live counts and who voted. */
export function VoteButtons({ projectId, itemId, version }) {
  const { user } = useAuth();
  const lookup = useUserLookup();
  const toast = useToast();
  const votesRef = collection(db, 'projects', projectId, 'items', itemId, 'votes');
  const { data: votes } = useQuerySnapshot(() => query(votesRef, where('version', '==', version)), [projectId, itemId, version]);
  const likes = votes.filter((v) => v.value === 1);
  const dislikes = votes.filter((v) => v.value === -1);
  const mine = votes.find((v) => v.uid === user.uid)?.value || 0;

  const vote = (value) => {
    const ref = doc(votesRef, `v${version}_${user.uid}`);
    const write = mine === value ? deleteDoc(ref) : setDoc(ref, { uid: user.uid, version, value, at: serverTimestamp() });
    write.catch((err) => toast.error(err));
  };

  return (
    <div className="vote-buttons" role="group" aria-label={`Votes on version ${version}`}>
      <button type="button" className={`vote-btn like ${mine === 1 ? 'on' : ''}`} aria-pressed={mine === 1} onClick={() => vote(1)} data-tip={likes.length ? `Liked by ${who(likes, lookup)}` : 'Like'}>
        <ThumbsUp size={15} fill={mine === 1 ? 'currentColor' : 'none'} />
        <span>{likes.length}</span>
      </button>
      <button type="button" className={`vote-btn dislike ${mine === -1 ? 'on' : ''}`} aria-pressed={mine === -1} onClick={() => vote(-1)} data-tip={dislikes.length ? `Disliked by ${who(dislikes, lookup)}` : 'Dislike'}>
        <ThumbsDown size={15} fill={mine === -1 ? 'currentColor' : 'none'} />
        <span>{dislikes.length}</span>
      </button>
    </div>
  );
}

/** A version's totals, read-only (from the item's `stats`). Nothing when no one has voted. */
export function VoteCounts({ stats, className = '' }) {
  const likes = stats?.likes || 0;
  const dislikes = stats?.dislikes || 0;
  if (!likes && !dislikes) return null;
  return (
    <span className={`vote-counts ${className}`} data-tip={`${likes} ${likes === 1 ? 'like' : 'likes'} · ${dislikes} ${dislikes === 1 ? 'dislike' : 'dislikes'}`}>
      <span className="vote-count like">
        <ThumbsUp size={12} /> {likes}
      </span>
      <span className="vote-count dislike">
        <ThumbsDown size={12} /> {dislikes}
      </span>
    </span>
  );
}

/** The totals of one version of an item. */
export const versionStats = (item, number) => item?.stats?.[String(number)] || null;
