import { onCall, onRequest, HttpsError } from 'firebase-functions/v2/https';
import { setGlobalOptions } from 'firebase-functions/v2';
import { defineSecret, defineString } from 'firebase-functions/params';
import { createHmac, createSign, randomBytes, timingSafeEqual } from 'node:crypto';
import { Readable } from 'node:stream';
import { GoogleAuth } from 'google-auth-library';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';

initializeApp();
setGlobalOptions({ region: 'us-central1', maxInstances: 10 });

const GITHUB_ORG = defineString('GITHUB_ORG', {
  description: 'GitHub organization login whose members may use the app',
});

// GitHub App used to list the organization's repositories (including private ones).
// It only needs the read-only "Metadata" repository permission. See README > Repository dropdown.
const GITHUB_APP_ID = defineString('GITHUB_APP_ID', {
  default: '',
  description: 'App ID of the GitHub App installed on the organization',
});
const GITHUB_APP_PRIVATE_KEY = defineSecret('GITHUB_APP_PRIVATE_KEY');

const db = getFirestore();
const auth = getAuth();

const RANK = { owner: 3, coowner: 2, contributor: 1 };
const rank = (role) => RANK[role] ?? 0;

function github(path, token) {
  return fetch(`https://api.github.com${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'anvil-plainforge-app',
    },
  });
}

/** Loads the caller's profile and makes sure they are an active member. */
async function getCaller(request) {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  if (request.auth.token.member !== true) {
    throw new HttpsError('permission-denied', 'Organization membership not verified.');
  }
  const snap = await db.doc(`users/${request.auth.uid}`).get();
  if (!snap.exists || snap.data().removed) {
    throw new HttpsError('permission-denied', 'Your access has been removed.');
  }
  return { uid: snap.id, ...snap.data() };
}

/** Removes a user from the app: flags their profile, drops project memberships, revokes sessions. */
async function revokeAccess(uid, reason) {
  const batch = db.batch();
  batch.update(db.doc(`users/${uid}`), {
    removed: true,
    removedReason: reason,
    removedAt: FieldValue.serverTimestamp(),
    online: false,
  });
  const projects = await db.collection('projects').where('members', 'array-contains', uid).get();
  projects.forEach((p) => batch.update(p.ref, { members: FieldValue.arrayRemove(uid) }));
  batch.delete(db.doc(`leaveRequests/${uid}`));
  await batch.commit();
  await auth.setCustomUserClaims(uid, { member: false });
  await auth.revokeRefreshTokens(uid);
}

/**
 * Called right after GitHub sign-in with the GitHub OAuth access token.
 * Confirms the token belongs to the signed-in user and that the user is an
 * active member of the organization, then grants the `member` claim that the
 * Firestore rules require. New users start as contributors.
 */
export const verifyMembership = onCall(async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const token = request.data?.accessToken;
  if (typeof token !== 'string' || token.length < 10) {
    throw new HttpsError('invalid-argument', 'Missing GitHub access token.');
  }

  const uid = request.auth.uid;
  const record = await auth.getUser(uid);
  const githubProvider = record.providerData.find((p) => p.providerId === 'github.com');
  if (!githubProvider) throw new HttpsError('permission-denied', 'Sign in with GitHub.');

  const meRes = await github('/user', token);
  if (!meRes.ok) throw new HttpsError('unauthenticated', 'GitHub rejected the sign-in token.');
  const me = await meRes.json();
  if (String(me.id) !== String(githubProvider.uid)) {
    throw new HttpsError('permission-denied', 'GitHub token does not match this account.');
  }

  const org = GITHUB_ORG.value();
  const memRes = await github(`/user/memberships/orgs/${encodeURIComponent(org)}`, token);
  const membership = memRes.ok ? await memRes.json() : null;
  if (!membership || membership.state !== 'active') {
    await auth.setCustomUserClaims(uid, { member: false });
    throw new HttpsError(
      'permission-denied',
      `@${me.login} is not an active member of the ${org} GitHub organization.`,
    );
  }

  const ref = db.doc(`users/${uid}`);
  const outcome = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (snap.exists && snap.data().removed) return { removed: true };
    const base = {
      githubLogin: me.login,
      githubId: me.id,
      photoURL: me.avatar_url ?? null,
      online: true,
      lastActive: FieldValue.serverTimestamp(),
    };
    if (!snap.exists) {
      tx.set(ref, {
        ...base,
        uid,
        displayName: (me.name || me.login).slice(0, 40),
        role: 'contributor',
        removed: false,
        createdAt: FieldValue.serverTimestamp(),
      });
      return { role: 'contributor' };
    }
    tx.update(ref, base);
    return { role: snap.data().role };
  });

  if (outcome.removed) {
    await auth.setCustomUserClaims(uid, { member: false });
    throw new HttpsError('permission-denied', 'Your access was removed. Ask an owner to restore it.');
  }

  await auth.setCustomUserClaims(uid, { member: true });
  return { ok: true, role: outcome.role };
});

/** Owners can remove anyone below them; co-owners can remove contributors. */
export const removeUser = onCall(async (request) => {
  const caller = await getCaller(request);
  const targetId = request.data?.uid;
  if (typeof targetId !== 'string' || !targetId) throw new HttpsError('invalid-argument', 'Missing user.');
  if (targetId === caller.uid) throw new HttpsError('failed-precondition', 'Use "Leave organization" instead.');

  const target = await db.doc(`users/${targetId}`).get();
  if (!target.exists) throw new HttpsError('not-found', 'User not found.');
  if (rank(caller.role) < 2 || rank(caller.role) <= rank(target.data().role)) {
    throw new HttpsError('permission-denied', 'You cannot remove this user.');
  }
  await revokeAccess(targetId, `Removed by ${caller.displayName}`);
  return { ok: true };
});

/** Owners approve or deny requests to leave the organization. */
export const resolveLeaveRequest = onCall(async (request) => {
  const caller = await getCaller(request);
  if (caller.role !== 'owner') throw new HttpsError('permission-denied', 'Only owners can do this.');
  const { uid, approve } = request.data ?? {};
  if (typeof uid !== 'string' || !uid) throw new HttpsError('invalid-argument', 'Missing user.');
  if (uid === caller.uid) throw new HttpsError('failed-precondition', 'Another owner must approve your request.');

  const reqRef = db.doc(`leaveRequests/${uid}`);
  const reqSnap = await reqRef.get();
  if (!reqSnap.exists || reqSnap.data().status !== 'pending') {
    throw new HttpsError('not-found', 'No pending request for this user.');
  }

  if (approve) {
    await revokeAccess(uid, `Left the organization (approved by ${caller.displayName})`);
  } else {
    await reqRef.update({
      status: 'denied',
      resolvedBy: caller.uid,
      resolvedAt: FieldValue.serverTimestamp(),
    });
  }
  return { ok: true };
});

/** Deletes a project with all its items, tasks, discussions and chat. */
export const deleteProject = onCall(async (request) => {
  const caller = await getCaller(request);
  if (rank(caller.role) < 2) throw new HttpsError('permission-denied', 'Only managers can delete projects.');
  const projectId = request.data?.projectId;
  if (typeof projectId !== 'string' || !projectId) throw new HttpsError('invalid-argument', 'Missing project.');
  await db.recursiveDelete(db.doc(`projects/${projectId}`));
  return { ok: true };
});

/** Signs a short-lived JWT that authenticates as the GitHub App itself. */
function githubAppJwt(appId, privateKey) {
  const now = Math.floor(Date.now() / 1000);
  const part = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const unsigned = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iat: now - 60, exp: now + 540, iss: String(appId) })}`;
  const signature = createSign('RSA-SHA256').update(unsigned).sign(privateKey, 'base64url');
  return `${unsigned}.${signature}`;
}

async function githubJson(path, token, init = {}) {
  const res = await fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'anvil-plainforge-app',
    },
  });
  if (!res.ok) {
    const err = new Error(`GitHub ${init.method || 'GET'} ${path} failed with ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

let repoCache = { at: 0, repos: null };
const REPO_CACHE_MS = 5 * 60 * 1000;

/** Lists the organization's repositories for the project repository dropdown (managers only). */
export const listOrgRepos = onCall({ secrets: [GITHUB_APP_PRIVATE_KEY] }, async (request) => {
  const caller = await getCaller(request);
  if (rank(caller.role) < 2) throw new HttpsError('permission-denied', 'Only owners and co-owners can link repositories.');

  if (!request.data?.refresh && repoCache.repos && Date.now() - repoCache.at < REPO_CACHE_MS) {
    return { repos: repoCache.repos };
  }

  const appId = GITHUB_APP_ID.value();
  let privateKey = '';
  try {
    privateKey = GITHUB_APP_PRIVATE_KEY.value() || '';
  } catch {
    privateKey = '';
  }
  if (!appId || !privateKey.includes('PRIVATE KEY')) {
    throw new HttpsError('failed-precondition', 'The repository list is not set up yet (GitHub App missing).');
  }
  // Keys pasted as a single line contain literal "\n" sequences.
  privateKey = privateKey.replace(/\\n/g, '\n');

  const org = GITHUB_ORG.value();
  try {
    const jwt = githubAppJwt(appId, privateKey);
    const installation = await githubJson(`/orgs/${encodeURIComponent(org)}/installation`, jwt);
    const { token } = await githubJson(`/app/installations/${installation.id}/access_tokens`, jwt, { method: 'POST' });

    const repos = [];
    for (let page = 1; page <= 20; page++) {
      const data = await githubJson(`/installation/repositories?per_page=100&page=${page}`, token);
      repos.push(...data.repositories);
      if (repos.length >= data.total_count || data.repositories.length < 100) break;
    }

    const result = repos
      .map((r) => ({
        id: r.id,
        name: r.name,
        fullName: r.full_name,
        url: r.html_url,
        private: r.private,
        archived: r.archived,
        description: r.description || '',
        pushedAt: r.pushed_at,
      }))
      .sort((a, b) => Number(a.archived) - Number(b.archived) || (b.pushedAt || '').localeCompare(a.pushedAt || ''));
    repoCache = { at: Date.now(), repos: result };
    return { repos: result };
  } catch (err) {
    console.error('listOrgRepos failed', err);
    if (err.status === 404) {
      throw new HttpsError('failed-precondition', `The GitHub App is not installed on ${org}.`);
    }
    if (err.status === 401) {
      throw new HttpsError('failed-precondition', 'GitHub rejected the App credentials. Check GITHUB_APP_ID and the private key.');
    }
    throw new HttpsError('unavailable', 'Could not load repositories from GitHub. Try again.');
  }
});

/* ───────────────────────── In-app media streaming ─────────────────────────
 * Drive's embedded player breaks on phones, so the app plays files itself:
 *   1. `mediaTokens` checks project access and hands out short-lived signed tokens per item.
 *   2. `media` verifies a token and streams the Drive file (or its thumbnail) with the
 *      function's service account. Files must be readable by that account: either
 *      "anyone with the link" or shared with it directly (see README > In-app playback).
 * Tokens only name a Drive file, so a leaked URL exposes that one file for a few hours.
 */

const driveAuth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/drive.readonly'] });
const MEDIA_TOKEN_TTL_S = 6 * 60 * 60;
const MEDIA_CHUNK = 8 * 1024 * 1024;

function driveFileIdOf(url) {
  if (typeof url !== 'string') return null;
  for (const p of [/\/file\/d\/([\w-]{10,})/, /\/d\/([\w-]{10,})/, /[?&]id=([\w-]{10,})/]) {
    const m = url.match(p);
    if (m) return m[1];
  }
  return null;
}
const driveResourceKeyOf = (url) => (typeof url === 'string' ? url.match(/[?&]resourcekey=([\w-]+)/i)?.[1] || null : null);

let mediaKey = null;
/** Random HMAC key kept in Firestore (clients have no access to the `system` collection). */
async function getMediaKey() {
  if (mediaKey) return mediaKey;
  const ref = db.doc('system/media');
  const value = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (snap.exists && snap.data().key) return snap.data().key;
    const key = randomBytes(32).toString('base64');
    tx.set(ref, { key, createdAt: FieldValue.serverTimestamp() });
    return key;
  });
  mediaKey = Buffer.from(value, 'base64');
  return mediaKey;
}

function signMedia(payload, key) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = createHmac('sha256', key).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyMedia(token, key) {
  if (typeof token !== 'string' || token.length > 2000) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expected = createHmac('sha256', key).update(body).digest();
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (typeof payload.f !== 'string' || !(payload.exp > Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

/** Issues streaming tokens for content items the caller can see. */
export const mediaTokens = onCall(async (request) => {
  const caller = await getCaller(request);
  const { projectId, itemIds } = request.data ?? {};
  if (typeof projectId !== 'string' || !projectId || !Array.isArray(itemIds) || itemIds.length === 0 || itemIds.length > 200) {
    throw new HttpsError('invalid-argument', 'Missing project or items.');
  }
  const project = await db.doc(`projects/${projectId}`).get();
  if (!project.exists) throw new HttpsError('not-found', 'Project not found.');
  if (rank(caller.role) < 2 && !(project.data().members || []).includes(caller.uid)) {
    throw new HttpsError('permission-denied', 'You are not in this project.');
  }

  // An id is either "itemId" (latest version) or "itemId/versionId" (an earlier version).
  const ids = [...new Set(itemIds.filter((id) => typeof id === 'string' && /^[^/]+(\/[^/]+)?$/.test(id)))];
  if (!ids.length) return { tokens: {} };
  const pathOf = (id) => {
    const [itemId, versionId] = id.split('/');
    return versionId ? `projects/${projectId}/items/${itemId}/versions/${versionId}` : `projects/${projectId}/items/${itemId}`;
  };
  const snaps = await db.getAll(...ids.map((id) => db.doc(pathOf(id))));
  const key = await getMediaKey();
  const exp = Math.floor(Date.now() / 1000) + MEDIA_TOKEN_TTL_S;
  const tokens = {};
  snaps.forEach((snap, i) => {
    if (!snap.exists) return;
    const link = snap.data().driveLink;
    const f = driveFileIdOf(link);
    if (!f) return;
    tokens[ids[i]] = { token: signMedia({ f, k: driveResourceKeyOf(link), exp }, key), link, exp };
  });
  return { tokens };
});

async function driveFetch(fileId, resourceKey, path, headers = {}) {
  const client = await driveAuth.getClient();
  const { token } = await client.getAccessToken();
  const h = { Authorization: `Bearer ${token}`, ...headers };
  if (resourceKey) h['X-Goog-Drive-Resource-Keys'] = `${fileId}/${resourceKey}`;
  return fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}${path}`, { headers: h });
}

/** Streams a Drive file (supports Range requests for video seeking) or its thumbnail. */
export const media = onRequest({ timeoutSeconds: 300, memory: '512MiB', cors: true }, async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.set('Allow', 'GET, HEAD').status(405).end();
    return;
  }
  const payload = verifyMedia(String(req.query.t || ''), await getMediaKey());
  if (!payload) {
    res.status(403).send('Link expired. Reload the page.');
    return;
  }
  const { f: fileId, k: resourceKey } = payload;
  res.set('X-Content-Type-Options', 'nosniff');

  try {
    if (req.query.v === 'thumb') {
      const width = Math.min(Math.max(parseInt(req.query.w, 10) || 640, 64), 1920);
      const meta = await driveFetch(fileId, resourceKey, '?fields=thumbnailLink&supportsAllDrives=true');
      if (!meta.ok) {
        res.status(meta.status === 403 || meta.status === 404 ? 404 : 502).end();
        return;
      }
      const { thumbnailLink } = await meta.json();
      if (!thumbnailLink) {
        res.status(404).end();
        return;
      }
      const url = thumbnailLink.replace(/=s\d+$/, `=s${width}`);
      const client = await driveAuth.getClient();
      const { token } = await client.getAccessToken();
      let img = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
      if (!img.ok) img = await fetch(url);
      if (!img.ok || !img.body) {
        res.status(404).end();
        return;
      }
      res.set('Content-Type', img.headers.get('content-type') || 'image/jpeg');
      res.set('Cache-Control', 'private, max-age=3600');
      if (req.method === 'HEAD') return void res.end();
      Readable.fromWeb(img.body).pipe(res);
      return;
    }

    const headers = {};
    const range = /^bytes=(\d+)-(\d*)$/.exec(String(req.headers.range || ''));
    if (range) {
      const start = Number(range[1]);
      const requestedEnd = range[2] ? Number(range[2]) : Infinity;
      headers.Range = `bytes=${start}-${Math.min(requestedEnd, start + MEDIA_CHUNK - 1)}`;
    }
    const dr = await driveFetch(fileId, resourceKey, '?alt=media&supportsAllDrives=true', headers);
    if (!dr.ok) {
      if (dr.status === 416) {
        res.status(416).set('Content-Range', dr.headers.get('content-range') || '').end();
      } else {
        console.warn('media: Drive responded', dr.status, 'for', fileId);
        res.status(dr.status === 403 || dr.status === 404 ? 404 : 502).send('This file is not shared with the app.');
      }
      return;
    }
    res.status(dr.status);
    res.set('Content-Type', dr.headers.get('content-type') || 'application/octet-stream');
    res.set('Accept-Ranges', 'bytes');
    res.set('Cache-Control', 'private, max-age=3600');
    for (const h of ['content-range', 'content-length']) {
      // Without a Range the whole file is streamed chunked (Cloud Run caps fixed-length bodies at 32 MiB).
      if (dr.headers.get(h) && (range || h !== 'content-length')) res.set(h, dr.headers.get(h));
    }
    if (req.method === 'HEAD' || !dr.body) {
      dr.body?.cancel();
      res.end();
      return;
    }
    const stream = Readable.fromWeb(dr.body);
    req.on('close', () => stream.destroy());
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  } catch (err) {
    console.error('media failed', err);
    if (!res.headersSent) res.status(502).send('Could not load the file.');
    else res.destroy();
  }
});
