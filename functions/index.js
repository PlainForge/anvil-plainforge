import { onCall, onRequest, HttpsError } from 'firebase-functions/v2/https';
import { setGlobalOptions } from 'firebase-functions/v2';
import { defineSecret, defineString } from 'firebase-functions/params';
import { createHmac, createSign, randomBytes, timingSafeEqual } from 'node:crypto';
import { Readable } from 'node:stream';
import { GoogleAuth } from 'google-auth-library';
import { parse as parseYaml } from 'yaml';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { onDocumentCreated, onDocumentUpdated, onDocumentWritten } from 'firebase-functions/v2/firestore';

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
// Shared secret GitHub signs issue webhooks with. See README > GitHub issue sync.
const GITHUB_WEBHOOK_SECRET = defineSecret('GITHUB_WEBHOOK_SECRET');

const db = getFirestore();
const auth = getAuth();

const RANK = { owner: 3, coowner: 2, contributor: 1 };
const rank = (role) => RANK[role] ?? 0;

/** Which sections a project has. Custom projects choose theirs; the fixed types always have their own. */
function hasFeature(project, feature) {
  if (!project) return false;
  if (project.type === 'custom') return project.features?.[feature] === true;
  if (feature === 'library') return project.type === 'content';
  return feature === 'tasks' || feature === 'chat';
}

/** Loads a project and makes sure the caller can open it. */
async function getProjectFor(caller, projectId) {
  if (typeof projectId !== 'string' || !projectId || projectId.includes('/')) {
    throw new HttpsError('invalid-argument', 'Missing project.');
  }
  const snap = await db.doc(`projects/${projectId}`).get();
  if (!snap.exists) throw new HttpsError('not-found', 'Project not found.');
  if (rank(caller.role) < 2 && !(snap.data().members || []).includes(caller.uid)) {
    throw new HttpsError('permission-denied', 'You are not in this project.');
  }
  return { id: snap.id, ref: snap.ref, ...snap.data() };
}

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
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'anvil-plainforge-app',
      ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
  });
  if (!res.ok) {
    const err = new Error(`GitHub ${init.method || 'GET'} ${path} failed with ${res.status}`);
    err.status = res.status;
    err.ghMessage = await res
      .json()
      .then((b) => b?.message || '')
      .catch(() => '');
    throw err;
  }
  if (res.status === 204) return null;
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

/** The GitHub App's id and private key, or a failed-precondition error when they aren't set up. */
function githubAppCredentials() {
  const appId = GITHUB_APP_ID.value();
  let privateKey = '';
  try {
    privateKey = GITHUB_APP_PRIVATE_KEY.value() || '';
  } catch {
    privateKey = '';
  }
  if (!appId || !privateKey.includes('PRIVATE KEY')) {
    throw new HttpsError('failed-precondition', 'The GitHub App is not set up yet.');
  }
  // Keys pasted as a single line contain literal "\n" sequences.
  return { appId, privateKey: privateKey.replace(/\\n/g, '\n') };
}

let installationToken = { token: null, exp: 0 };
/** Access token of the App's installation on the organization (cached until shortly before it expires). */
async function githubInstallationToken() {
  if (installationToken.token && installationToken.exp - 5 * 60 * 1000 > Date.now()) return installationToken.token;
  const { appId, privateKey } = githubAppCredentials();
  const jwt = githubAppJwt(appId, privateKey);
  const org = GITHUB_ORG.value();
  const installation = await githubJson(`/orgs/${encodeURIComponent(org)}/installation`, jwt);
  const res = await githubJson(`/app/installations/${installation.id}/access_tokens`, jwt, { method: 'POST' });
  installationToken = { token: res.token, exp: Date.parse(res.expires_at) || Date.now() + 30 * 60 * 1000 };
  return res.token;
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

  try {
    githubAppCredentials();
  } catch {
    throw new HttpsError('failed-precondition', 'The repository list is not set up yet (GitHub App missing).');
  }

  const org = GITHUB_ORG.value();
  try {
    const token = await githubInstallationToken();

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

/* ───────────────────────── Google Drive folder browser ─────────────────────────
 * Content projects can link a shared Drive folder. People adding a video or image pick the file
 * from that folder inside the app instead of copying its share link. The folder (or the files in
 * it) must be readable by the functions' service account, exactly like in-app playback.
 */

const DRIVE_ID_RE = /^[\w-]{10,}$/;

function driveFolderIdOf(url) {
  if (typeof url !== 'string') return null;
  if (DRIVE_ID_RE.test(url.trim())) return url.trim();
  for (const p of [/\/folders\/([\w-]{10,})/, /[?&]id=([\w-]{10,})/]) {
    const m = url.match(p);
    if (m) return m[1];
  }
  return null;
}

async function driveApi(pathAndQuery) {
  const client = await driveAuth.getClient();
  const { token } = await client.getAccessToken();
  const res = await fetch(`https://www.googleapis.com/drive/v3/${pathAndQuery}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) {
    const err = new Error(`Drive ${pathAndQuery} failed with ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

const driveMeta = (id) => driveApi(`files/${encodeURIComponent(id)}?fields=id,name,parents,mimeType&supportsAllDrives=true`);

/** Lists one folder of the project's linked Drive folder (the folder itself or one inside it). */
export const listDriveFolder = onCall(async (request) => {
  const caller = await getCaller(request);
  const project = await getProjectFor(caller, request.data?.projectId);
  const rootId = driveFolderIdOf(project.driveFolder);
  if (!rootId) throw new HttpsError('failed-precondition', 'This project has no Google Drive folder linked.');
  const requested = request.data?.folderId;
  const targetId = typeof requested === 'string' && DRIVE_ID_RE.test(requested) ? requested : rootId;

  try {
    // Walk up from the requested folder: it must be the linked folder or sit inside it.
    const trail = [];
    let cur = await driveMeta(targetId);
    trail.unshift({ id: cur.id, name: cur.name });
    for (let depth = 0; cur.id !== rootId; depth++) {
      const parent = cur.parents?.[0];
      if (!parent || depth >= 12) throw new HttpsError('permission-denied', 'That folder is outside the project folder.');
      cur = await driveMeta(parent);
      trail.unshift({ id: cur.id, name: cur.name });
    }
    if (cur.mimeType !== 'application/vnd.google-apps.folder') {
      throw new HttpsError('failed-precondition', 'The linked Drive link is not a folder.');
    }

    const q = encodeURIComponent(`'${targetId}' in parents and trashed = false`);
    const fields = encodeURIComponent('nextPageToken,files(id,name,mimeType,modifiedTime,size,videoMediaMetadata(durationMillis))');
    const files = [];
    let pageToken = '';
    for (let page = 0; page < 5; page++) {
      const data = await driveApi(
        `files?q=${q}&fields=${fields}&orderBy=folder,modifiedTime desc&pageSize=200&supportsAllDrives=true&includeItemsFromAllDrives=true${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`,
      );
      files.push(...(data.files || []));
      if (!data.nextPageToken) break;
      pageToken = data.nextPageToken;
    }

    const key = await getMediaKey();
    const exp = Math.floor(Date.now() / 1000) + MEDIA_TOKEN_TTL_S;
    return {
      folder: { id: targetId, name: trail[trail.length - 1].name, url: `https://drive.google.com/drive/folders/${targetId}` },
      trail,
      files: files.map((f) => {
        const isFolder = f.mimeType === 'application/vnd.google-apps.folder';
        return {
          id: f.id,
          name: f.name,
          mimeType: f.mimeType,
          isFolder,
          modifiedTime: f.modifiedTime || null,
          link: isFolder ? `https://drive.google.com/drive/folders/${f.id}` : `https://drive.google.com/file/d/${f.id}/view`,
          // Lets the app show the file's thumbnail through the media proxy.
          token: isFolder ? null : signMedia({ f: f.id, k: null, exp }, key),
        };
      }),
    };
  } catch (err) {
    if (err instanceof HttpsError) throw err;
    console.error('listDriveFolder failed', err);
    if (err.status === 403 || err.status === 404) {
      throw new HttpsError('failed-precondition', 'The app cannot open this Drive folder. Share it with the app\'s service account as Viewer.');
    }
    throw new HttpsError('unavailable', 'Could not load the Drive folder. Try again.');
  }
});

/* ───────────────────────── Uploading to the project's Drive folder ─────────────────────────
 * The browser sends the file in 4 MiB pieces; each goes to a Drive resumable upload session that
 * only the functions know (driveUploads/{id}, server-only). Writing needs the full Drive scope and
 * the folder shared with the service account as Editor. Google does not let a service account own
 * files in a personal My Drive, so the folder has to be in a shared drive.
 */

const driveWriteAuth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/drive'] });
const UPLOAD_CHUNK = 4 * 1024 * 1024;
const MAX_UPLOAD = 5 * 1024 * 1024 * 1024;

async function driveWriteToken() {
  const client = await driveWriteAuth.getClient();
  return (await client.getAccessToken()).token;
}

async function serviceAccountEmail() {
  try {
    return (await driveWriteAuth.getCredentials()).client_email || null;
  } catch {
    return null;
  }
}

async function driveUploadError(res) {
  const body = await res.json().catch(() => null);
  const reason = body?.error?.errors?.[0]?.reason || '';
  const message = body?.error?.message || '';
  console.error('Drive upload failed', res.status, reason, message);
  const sa = (await serviceAccountEmail()) || "the app's service account";
  if (reason === 'storageQuotaExceeded' || /storage quota/i.test(message)) {
    return new HttpsError(
      'failed-precondition',
      `Google Drive doesn't let the app own files in someone's personal My Drive. Put the project folder in a shared drive and add ${sa} to it as Contributor.`,
    );
  }
  if (res.status === 403 || res.status === 404) {
    return new HttpsError('failed-precondition', `The app can't add files to this folder. Share it with ${sa} as Editor (in a shared drive: Contributor).`);
  }
  return new HttpsError('unavailable', 'Google Drive did not accept the upload. Try again.');
}

/** Starts uploading a video or image into the project's linked Drive folder. Any project member. */
export const startDriveUpload = onCall(async (request) => {
  const caller = await getCaller(request);
  const { name, mimeType, size } = request.data || {};
  if (typeof name !== 'string' || !name.trim() || name.length > 200) throw new HttpsError('invalid-argument', 'The file needs a name.');
  if (typeof mimeType !== 'string' || !/^(image|video)\/[\w.+-]{1,60}$/.test(mimeType)) throw new HttpsError('invalid-argument', 'Only videos and images can be uploaded.');
  if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_UPLOAD) throw new HttpsError('invalid-argument', 'Files can be up to 5 GB.');
  const project = await getProjectFor(caller, request.data?.projectId);
  if (!hasFeature(project, 'library')) throw new HttpsError('failed-precondition', 'This project has no library.');
  const folderId = driveFolderIdOf(project.driveFolder);
  if (!folderId) throw new HttpsError('failed-precondition', 'This project has no Google Drive folder linked.');

  const res = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,name,mimeType', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${await driveWriteToken()}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': mimeType,
      'X-Upload-Content-Length': String(size),
    },
    body: JSON.stringify({ name: name.replace(/[\\/]/g, '-').trim(), parents: [folderId], description: `Uploaded by ${caller.displayName} in Anvil` }),
  });
  if (!res.ok) throw await driveUploadError(res);
  const url = res.headers.get('location');
  if (!url) throw new HttpsError('unavailable', 'Google Drive did not start the upload. Try again.');
  const ref = await db.collection('driveUploads').add({ uid: caller.uid, projectId: project.id, url, size, received: 0, createdAt: FieldValue.serverTimestamp() });
  return { uploadId: ref.id, chunkSize: UPLOAD_CHUNK };
});

/** One piece of an upload (base64), at `offset`. Answers how much Drive has, or the finished file. */
export const uploadDriveChunk = onCall({ memory: '512MiB', timeoutSeconds: 120 }, async (request) => {
  const caller = await getCaller(request);
  const { uploadId, offset, data } = request.data || {};
  if (typeof uploadId !== 'string' || !/^\w{1,40}$/.test(uploadId)) throw new HttpsError('invalid-argument', 'Unknown upload.');
  if (typeof data !== 'string' || data.length > Math.ceil(UPLOAD_CHUNK / 3) * 4 + 8) throw new HttpsError('invalid-argument', 'Bad piece.');
  const ref = db.doc(`driveUploads/${uploadId}`);
  const snap = await ref.get();
  if (!snap.exists || snap.data().uid !== caller.uid) throw new HttpsError('not-found', 'This upload has ended. Start again.');
  const up = snap.data();
  if (offset !== up.received) return { received: up.received };
  const buf = Buffer.from(data, 'base64');
  const end = offset + buf.length;
  if (!buf.length || end > up.size || (buf.length !== UPLOAD_CHUNK && end !== up.size)) throw new HttpsError('invalid-argument', 'Bad piece size.');

  const res = await fetch(up.url, { method: 'PUT', headers: { 'Content-Length': String(buf.length), 'Content-Range': `bytes ${offset}-${end - 1}/${up.size}` }, body: buf });
  if (res.status === 308) {
    const range = res.headers.get('range');
    const received = range ? Number(range.split('-')[1]) + 1 : 0;
    await ref.update({ received });
    return { received };
  }
  if (res.ok) {
    const file = await res.json();
    await ref.delete();
    return { done: true, file: { id: file.id, name: file.name, mimeType: file.mimeType, link: `https://drive.google.com/file/d/${file.id}/view` } };
  }
  if (res.status === 404 || res.status === 410) {
    await ref.delete();
    throw new HttpsError('aborted', 'The upload expired. Start again.');
  }
  throw await driveUploadError(res);
});

/** Stops an upload: Drive drops what it received. */
export const cancelDriveUpload = onCall(async (request) => {
  const caller = await getCaller(request);
  const uploadId = request.data?.uploadId;
  if (typeof uploadId !== 'string' || !/^\w{1,40}$/.test(uploadId)) throw new HttpsError('invalid-argument', 'Unknown upload.');
  const ref = db.doc(`driveUploads/${uploadId}`);
  const snap = await ref.get();
  if (!snap.exists || snap.data().uid !== caller.uid) return { ok: true };
  await fetch(snap.data().url, { method: 'DELETE' }).catch(() => {});
  await ref.delete();
  return { ok: true };
});

/* ───────────────────────── Posting a video completes its tasks ─────────────────────────
 * When a library item is marked as posted, every task that links it moves to Completed. The column
 * it came from is kept in `autoDone`, so marking the item as not posted (by accident) puts the task
 * back where it was. Moving the task by hand clears `autoDone`.
 */
/**
 * Likes and dislikes of a library item: votes live in items/{iid}/votes/v<version>_<uid>, and the
 * totals of each version are kept on the item as stats.<version> = { likes, dislikes } (recounted,
 * so retries and out-of-order events settle on the right numbers).
 */
export const onItemVote = onDocumentWritten('projects/{pid}/items/{iid}/votes/{vid}', async (event) => {
  const vote = event.data?.after?.data() || event.data?.before?.data();
  const version = vote?.version;
  if (!Number.isInteger(version) || version < 1) return;
  const { pid, iid } = event.params;
  const item = db.doc(`projects/${pid}/items/${iid}`);
  const snap = await item.collection('votes').where('version', '==', version).get();
  let likes = 0;
  let dislikes = 0;
  snap.forEach((d) => {
    if (d.data().value === 1) likes++;
    else if (d.data().value === -1) dislikes++;
  });
  try {
    await item.update({ [`stats.${version}`]: { likes, dislikes } });
  } catch (err) {
    if (err.code !== 5) throw err; // NOT_FOUND: the item was deleted
  }
});

export const onItemPostedChange = onDocumentUpdated('projects/{pid}/items/{iid}', async (event) => {
  const before = event.data.before.data();
  const after = event.data.after.data();
  if (!before || !after || !!before.posted === !!after.posted) return;
  const { pid, iid } = event.params;
  const tasks = db.collection(`projects/${pid}/tasks`);
  const now = FieldValue.serverTimestamp();
  const batch = db.batch();
  let writes = 0;

  if (after.posted) {
    const snap = await tasks.where('items', 'array-contains', iid).get();
    snap.forEach((t) => {
      const status = t.data().status || 'todo';
      if (status === 'done') return;
      batch.update(t.ref, { status: 'done', completedAt: now, updatedAt: now, autoDone: { from: status, itemId: iid } });
      writes++;
    });
  } else {
    const snap = await tasks.where('autoDone.itemId', '==', iid).get();
    for (const t of snap.docs) {
      const task = t.data();
      // Another linked item that is still posted keeps the task completed.
      const others = (task.items || []).filter((id) => id !== iid);
      const otherSnaps = others.length ? await db.getAll(...others.map((id) => db.doc(`projects/${pid}/items/${id}`))) : [];
      const stillPosted = otherSnaps.find((s) => s.exists && s.data().posted);
      if (stillPosted) {
        batch.update(t.ref, { 'autoDone.itemId': stillPosted.id });
      } else if (task.status === 'done') {
        batch.update(t.ref, { status: task.autoDone.from || 'todo', completedAt: null, updatedAt: now, autoDone: FieldValue.delete() });
      } else {
        batch.update(t.ref, { autoDone: FieldValue.delete() });
      }
      writes++;
    }
  }
  if (writes) await batch.commit();
});

/* ───────────────────────── GitHub issue sync ─────────────────────────
 * Projects with a linked repository get a task for every issue (task id `gh-<issue id>`).
 *   GitHub → app: the `githubWebhook` endpoint receives `issues` events from the GitHub App
 *   (open/closed, title, assignees) and `projects_v2_item` events (the "Status" column of a
 *   GitHub Projects board, which is where an issue is marked In progress).
 *   App → GitHub: `onTaskStatusChange` closes the issue when its task is completed, reopens it
 *   when the task leaves Completed, and moves the issue to the matching Status column on every
 *   GitHub Projects board it is on.
 * Completed always follows the issue being closed; the Status column only decides between
 * To do and In progress, so the two can't contradict each other.
 */

/** Maps a GitHub Projects "Status" option name to a task status. */
function statusFromColumn(name) {
  const n = String(name || '').trim().toLowerCase();
  if (!n) return null;
  if (/progress|doing|working|wip|started|review/.test(n)) return 'inprogress';
  if (/done|complete|closed|finished|shipped/.test(n)) return 'done';
  return 'todo';
}

/** The Status option to use for a task status: the standard name first ("Todo", "In Progress", "Done"), then any that maps to it. */
function columnFor(options, status) {
  const standard = { todo: /^to ?do$/i, inprogress: /^in ?progress$/i, done: /^done$/i }[status];
  return options.find((o) => standard.test(o.name.trim())) || options.find((o) => statusFromColumn(o.name) === status) || null;
}

async function githubGraphql(query, variables, token) {
  const res = await githubJson('/graphql', token, { method: 'POST', body: { query, variables } });
  if (res?.errors?.length) {
    const err = new Error(`GitHub GraphQL: ${res.errors.map((e) => e.message).join('; ')}`);
    err.status = res.errors.some((e) => e.type === 'FORBIDDEN' || e.type === 'INSUFFICIENT_SCOPES') ? 403 : 400;
    throw err;
  }
  return res.data;
}

const STATUS_VALUE = 'status: fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { name } }';

/** Task status from an issue's GitHub Projects boards (the first board item that has a Status), or null. */
function statusFromItems(items) {
  const withStatus = (items || []).find((i) => !i.isArchived && i.status?.name);
  return withStatus ? statusFromColumn(withStatus.status.name) : null;
}

/** Open issues of a repository → their status on GitHub Projects boards (issue database id → task status). */
async function openIssueColumns(repo, token) {
  const [owner, name] = repo.split('/');
  const map = new Map();
  let after = null;
  for (let page = 0; page < 5; page++) {
    const data = await githubGraphql(
      `query($owner: String!, $name: String!, $after: String) {
        repository(owner: $owner, name: $name) {
          issues(states: OPEN, first: 100, after: $after) {
            pageInfo { hasNextPage endCursor }
            nodes { databaseId projectItems(first: 10) { nodes { isArchived ${STATUS_VALUE} } } }
          }
        }
      }`,
      { owner, name, after },
      token,
    );
    const issues = data.repository?.issues;
    for (const issue of issues?.nodes || []) {
      const status = statusFromItems(issue.projectItems?.nodes);
      if (status) map.set(issue.databaseId, status);
    }
    if (!issues?.pageInfo?.hasNextPage) break;
    after = issues.pageInfo.endCursor;
  }
  return map;
}

/** Moves an issue to the column matching `status` on every GitHub Projects board it is on. */
async function setIssueColumn(repo, number, status, token) {
  const [owner, name] = repo.split('/');
  const data = await githubGraphql(
    `query($owner: String!, $name: String!, $number: Int!) {
      repository(owner: $owner, name: $name) {
        issue(number: $number) {
          projectItems(first: 20) {
            nodes {
              id
              isArchived
              ${STATUS_VALUE}
              project { id title field(name: "Status") { ... on ProjectV2SingleSelectField { id options { id name } } } }
            }
          }
        }
      }
    }`,
    { owner, name, number: Number(number) },
    token,
  );
  const items = data.repository?.issue?.projectItems?.nodes || [];
  const report = { boards: items.length, moved: [], skipped: [] };
  for (const item of items) {
    const field = item.project?.field;
    const board = item.project?.title || item.project?.id;
    if (item.isArchived) {
      report.skipped.push(`${board}: archived item`);
      continue;
    }
    if (!field?.options?.length) {
      report.skipped.push(`${board}: no single-select "Status" field`);
      continue;
    }
    if (statusFromColumn(item.status?.name) === status) {
      report.skipped.push(`${board}: already in "${item.status?.name}"`);
      continue;
    }
    const option = columnFor(field.options, status);
    if (!option) {
      report.skipped.push(`${board}: no column for ${status} (has ${field.options.map((o) => o.name).join(', ')})`);
      continue;
    }
    await githubGraphql(
      `mutation($project: ID!, $item: ID!, $field: ID!, $option: String!) {
        updateProjectV2ItemFieldValue(input: { projectId: $project, itemId: $item, fieldId: $field, value: { singleSelectOptionId: $option } }) { projectV2Item { id } }
      }`,
      { project: item.project.id, item: item.id, field: field.id, option: option.id },
      token,
    );
    report.moved.push(`${board}: ${item.status?.name || 'no status'} → ${option.name}`);
  }
  return report;
}

/** Applies a `projects_v2_item` event (an issue's Status column changed on a GitHub Projects board). */
async function applyProjectItemEvent(payload) {
  const item = payload.projects_v2_item;
  if (!item?.node_id || item.content_type !== 'Issue' || !['created', 'edited', 'restored'].includes(payload.action)) return { result: 'ignored' };
  const changed = payload.changes?.field_value;
  if (payload.action === 'edited' && changed?.field_name && changed.field_name !== 'Status') return { result: 'ignored' };

  const token = await githubInstallationToken();
  const data = await githubGraphql(
    `query($id: ID!) {
      node(id: $id) {
        ... on ProjectV2Item {
          isArchived
          ${STATUS_VALUE}
          content { ... on Issue { databaseId number state repository { nameWithOwner } } }
        }
      }
    }`,
    { id: item.node_id },
    token,
  );
  const node = data.node;
  const issue = node?.content;
  if (!issue?.databaseId || node.isArchived) return { result: 'ignored' };
  const status = statusFromColumn(node.status?.name);
  // Closed issues stay Completed, and Completed only comes from closing the issue.
  if (issue.state !== 'OPEN' || !status || status === 'done') return { result: 'ignored', issue: issue.number };

  const projects = await projectsForRepo(issue.repository.nameWithOwner);
  let updated = 0;
  await Promise.all(
    projects.map(async (p) => {
      const ref = p.ref.collection('tasks').doc(`gh-${issue.databaseId}`);
      const snap = await ref.get();
      if (!snap.exists || (snap.data().status || 'todo') === status || snap.data().status === 'done') return;
      await ref.update({ status, completedAt: null, updatedAt: FieldValue.serverTimestamp() });
      updated++;
    }),
  );
  return { result: updated ? 'synced' : 'unchanged', issue: issue.number, repo: issue.repository.nameWithOwner, projects: updated };
}

const repoNameOf = (project) => {
  const name = project?.repoFullName || project?.repo?.match(/github\.com\/([^/]+\/[^/?#]+)/)?.[1]?.replace(/\.git$/, '') || '';
  return /^[\w.-]+\/[\w.-]+$/.test(name) ? name : '';
};

let loginCache = { at: 0, map: null };
/** GitHub login (lowercase) → app user id, for active users. */
async function usersByLogin() {
  if (loginCache.map && Date.now() - loginCache.at < 60_000) return loginCache.map;
  const snap = await db.collection('users').get();
  const map = new Map();
  snap.forEach((u) => {
    const d = u.data();
    if (d.githubLogin && !d.removed) map.set(d.githubLogin.toLowerCase(), u.id);
  });
  loginCache = { at: Date.now(), map };
  return map;
}

async function taskFromIssue(issue, repo) {
  const logins = await usersByLogin();
  const closed = issue.state === 'closed';
  const now = FieldValue.serverTimestamp();
  const created = Date.parse(issue.created_at);
  return {
    title: String(issue.title || `Issue #${issue.number}`).slice(0, 200),
    description: String(issue.body || '').slice(0, 8000),
    status: closed ? 'done' : 'todo',
    priority: 'medium',
    assignees: [...new Set((issue.assignees || []).map((a) => logins.get(String(a.login).toLowerCase())).filter(Boolean))],
    dueDate: null,
    createdBy: logins.get(String(issue.user?.login || '').toLowerCase()) || 'github',
    createdAt: Number.isFinite(created) ? Timestamp.fromMillis(created) : now,
    updatedAt: now,
    completedAt: closed ? now : null,
    github: githubFields(issue, repo),
  };
}

const githubFields = (issue, repo) => ({
  id: issue.id,
  number: issue.number,
  url: issue.html_url,
  repo,
  state: issue.state === 'closed' ? 'closed' : 'open',
  author: issue.user?.login || null,
});

/** Applies one `issues` webhook event to a project's task board. */
async function applyIssueEvent(projectRef, payload, repo) {
  const { action, issue } = payload;
  const ref = projectRef.collection('tasks').doc(`gh-${issue.id}`);
  if (action === 'deleted' || action === 'transferred') {
    await db.recursiveDelete(ref);
    return;
  }
  const snap = await ref.get();
  if (!snap.exists) {
    await ref.set(await taskFromIssue(issue, repo));
    return;
  }
  const task = snap.data();
  const closed = issue.state === 'closed';
  const now = FieldValue.serverTimestamp();
  const update = { github: githubFields(issue, repo), updatedAt: now };
  if (action === 'edited' || action === 'opened') {
    update.title = String(issue.title || task.title).slice(0, 200);
    update.description = String(issue.body || '').slice(0, 8000);
  }
  if (action === 'assigned' || action === 'unassigned') {
    const uid = (await usersByLogin()).get(String(payload.assignee?.login || '').toLowerCase());
    if (uid) update.assignees = action === 'assigned' ? FieldValue.arrayUnion(uid) : FieldValue.arrayRemove(uid);
  }
  if (closed && task.status !== 'done') {
    update.status = 'done';
    update.completedAt = now;
  } else if (!closed && task.status === 'done') {
    update.status = 'todo';
    update.completedAt = null;
  }
  await ref.update(update);
}

/** Projects (with a task board) linked to this repository. */
async function projectsForRepo(fullName) {
  const want = String(fullName || '').toLowerCase();
  const snap = await db.collection('projects').get();
  return snap.docs.filter((p) => hasFeature(p.data(), 'tasks') && repoNameOf(p.data()).toLowerCase() === want);
}

/** Creates tasks for the repository's open issues that don't have one yet. */
async function importOpenIssues(projectRef, repo) {
  const token = await githubInstallationToken();
  const [owner, name] = repo.split('/');
  const issues = [];
  for (let page = 1; page <= 5; page++) {
    const data = await githubJson(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/issues?state=open&per_page=100&page=${page}`, token);
    issues.push(...data.filter((i) => !i.pull_request));
    if (data.length < 100) break;
  }
  if (!issues.length) return 0;
  // In progress lives on GitHub Projects boards; without access to them, issues just start as To do.
  const columns = await openIssueColumns(repo, token).catch((err) => {
    console.warn(`Reading the Projects status of ${repo} failed`, err.message);
    return new Map();
  });
  const refs = issues.map((i) => projectRef.collection('tasks').doc(`gh-${i.id}`));
  const existing = await db.getAll(...refs);
  const writer = db.bulkWriter();
  let created = 0;
  for (const [n, issue] of issues.entries()) {
    const column = columns.get(issue.id);
    const status = column === 'inprogress' ? 'inprogress' : column === 'todo' ? 'todo' : null;
    if (existing[n].exists) {
      // Re-sync To do / In progress of tasks that already exist (Completed follows the issue state).
      const current = existing[n].data().status || 'todo';
      if (status && current !== 'done' && current !== status) writer.update(refs[n], { status, updatedAt: FieldValue.serverTimestamp() });
      continue;
    }
    const task = await taskFromIssue(issue, repo);
    if (status) task.status = status;
    writer.set(refs[n], task);
    created++;
  }
  await writer.close();
  return created;
}

/** Receives `issues` events from the GitHub App (signed with GITHUB_WEBHOOK_SECRET). */
export const githubWebhook = onRequest({ secrets: [GITHUB_WEBHOOK_SECRET] }, async (req, res) => {
  if (req.method !== 'POST') {
    res.set('Allow', 'POST').status(405).end();
    return;
  }
  let secret = '';
  try {
    secret = GITHUB_WEBHOOK_SECRET.value() || '';
  } catch {
    secret = '';
  }
  if (!secret) {
    res.status(503).send('Webhook secret is not configured.');
    return;
  }
  const given = Buffer.from(String(req.get('x-hub-signature-256') || ''));
  const expected = Buffer.from(`sha256=${createHmac('sha256', secret).update(req.rawBody || Buffer.alloc(0)).digest('hex')}`);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    res.status(401).send('Bad signature.');
    return;
  }

  const event = req.get('x-github-event');
  const payload = req.body || {};
  if (event === 'projects_v2_item') {
    const summary = { event, action: payload.action || null, item: payload.projects_v2_item?.node_id || null };
    try {
      const outcome = await applyProjectItemEvent(payload);
      console.log('githubWebhook project item', { ...summary, ...outcome });
      await recordDelivery({ ...summary, ...outcome });
      res.status(outcome.result === 'ignored' ? 202 : 200).send(outcome.result);
    } catch (err) {
      console.error('githubWebhook project item failed', summary, err);
      await recordDelivery({ ...summary, result: 'error', error: String(err.message || err).slice(0, 300) });
      res.status(500).send('Sync failed.');
    }
    return;
  }

  const summary = { event: event || null, action: payload.action || null, repo: payload.repository?.full_name || null, issue: payload.issue?.number ?? null };
  if (event !== 'issues' || !payload.issue || payload.issue.pull_request || !payload.repository?.full_name) {
    // Draft items on a GitHub Projects board (e.g. "Backlog") are not issues and arrive as other events.
    console.log('githubWebhook ignored', summary);
    await recordDelivery({ ...summary, result: 'ignored' });
    res.status(202).send('Ignored.');
    return;
  }
  try {
    const repo = payload.repository.full_name;
    const projects = await projectsForRepo(repo);
    await Promise.all(projects.map((p) => applyIssueEvent(p.ref, payload, repoNameOf(p.data()) || repo)));
    console.log('githubWebhook synced', { ...summary, projects: projects.map((p) => p.id) });
    await recordDelivery({ ...summary, result: projects.length ? 'synced' : 'no-project', projects: projects.length });
    res.status(200).send(`Synced ${projects.length} project(s).`);
  } catch (err) {
    console.error('githubWebhook failed', summary, err);
    await recordDelivery({ ...summary, result: 'error', error: String(err.message || err).slice(0, 300) });
    res.status(500).send('Sync failed.');
  }
});

/** Remembers the last webhook delivery so "Check sync" can show whether GitHub is reaching the app. */
async function recordDelivery(info) {
  await db
    .doc('system/githubWebhook')
    .set({ last: { ...info, at: FieldValue.serverTimestamp() } }, { merge: true })
    .catch(() => {});
}

/**
 * "Check sync" in project settings: walks through everything issue sync needs and reports
 * which step is missing (App credentials, permission, events, repository access, webhook, secret).
 */
/** Looks at a few open issues and reports which GitHub Projects boards the App sees them on. */
async function checkIssueBoards(repo, token, add) {
  const [owner, name] = repo.split('/');
  try {
    const data = await githubGraphql(
      `query($owner: String!, $name: String!) {
        repository(owner: $owner, name: $name) {
          issues(states: OPEN, first: 5, orderBy: { field: UPDATED_AT, direction: DESC }) {
            nodes {
              number
              projectItems(first: 10) {
                nodes {
                  isArchived
                  ${STATUS_VALUE}
                  project { title owner { __typename } field(name: "Status") { ... on ProjectV2SingleSelectField { options { name } } } }
                }
              }
            }
          }
        }
      }`,
      { owner, name },
      token,
    );
    const issues = data.repository?.issues?.nodes || [];
    if (!issues.length) {
      add('Open issues on a GitHub Projects board', false, 'The repository has no open issues to check.');
      return;
    }
    const lines = [];
    let onBoard = 0;
    let missingColumn = false;
    for (const issue of issues) {
      const items = (issue.projectItems?.nodes || []).filter((i) => !i.isArchived);
      if (!items.length) {
        lines.push(`#${issue.number}: on no board`);
        continue;
      }
      onBoard++;
      for (const i of items) {
        const options = i.project?.field?.options?.map((o) => o.name) || [];
        const hasProgress = options.some((o) => statusFromColumn(o) === 'inprogress');
        if (!hasProgress) missingColumn = true;
        lines.push(
          `#${issue.number}: "${i.project?.title}" (${i.project?.owner?.__typename === 'User' ? 'personal board' : 'org board'}), Status "${i.status?.name || 'none'}"${
            options.length ? `, columns: ${options.join(' / ')}` : ', no Status field'
          }${hasProgress ? '' : ' (no In progress column)'}`,
        );
      }
    }
    add(
      'Open issues on a GitHub Projects board',
      onBoard > 0 && !missingColumn,
      `${onBoard ? '' : 'In progress lives in the Status column of a GitHub Projects board; issues on no board can only be open or closed. Add the issues to an organization board. '}${lines.join(' · ')}`,
    );
  } catch (err) {
    add('Open issues on a GitHub Projects board', false, err.status === 403 ? 'The App may not read Projects. Give it the organization permission "Projects: Read and write" and accept it.' : `Could not check (${err.message}).`);
  }
}

export const githubSyncStatus = onCall({ secrets: [GITHUB_APP_PRIVATE_KEY, GITHUB_WEBHOOK_SECRET] }, async (request) => {
  const caller = await getCaller(request);
  if (rank(caller.role) < 2) throw new HttpsError('permission-denied', 'Only owners and co-owners can do this.');
  const project = await getProjectFor(caller, request.data?.projectId);
  const repo = repoNameOf(project);
  const expectedUrl = `https://us-central1-${process.env.GCLOUD_PROJECT || 'anvil-plainforge'}.cloudfunctions.net/githubWebhook`;
  const checks = [];
  const add = (label, ok, detail = '') => checks.push({ label, ok, detail });

  add('Repository linked to this project', !!repo, repo || 'Pick a repository in the details above.');
  add('Task board turned on', hasFeature(project, 'tasks'), hasFeature(project, 'tasks') ? '' : 'Issues become tasks only in projects with a task board.');

  let secret = '';
  try {
    secret = GITHUB_WEBHOOK_SECRET.value() || '';
  } catch {
    secret = '';
  }
  add('Webhook secret stored in Firebase', !!secret, secret ? '' : 'Run: npx firebase functions:secrets:set GITHUB_WEBHOOK_SECRET, then deploy.');

  let jwt = null;
  try {
    const { appId, privateKey } = githubAppCredentials();
    jwt = githubAppJwt(appId, privateKey);
    add('GitHub App credentials', true);
  } catch {
    add('GitHub App credentials', false, 'GITHUB_APP_ID or the private key is missing.');
  }

  if (jwt) {
    const org = GITHUB_ORG.value();
    try {
      const inst = await githubJson(`/orgs/${encodeURIComponent(org)}/installation`, jwt);
      add(`App installed on ${org}`, true);
      const perm = inst.permissions?.issues;
      add(
        'Issues permission (read and write) accepted',
        perm === 'write',
        perm === 'write' ? '' : perm ? `The installation only has "${perm}". Accept the new permission: Organization settings → GitHub Apps → Configure.` : 'Give the App "Issues: Read and write", then accept it under Organization settings → GitHub Apps → Configure.',
      );
      const subscribed = (inst.events || []).includes('issues');
      add('Subscribed to "Issues" events', subscribed, subscribed ? '' : 'In the App settings → Permissions & events → Subscribe to events, check "Issues" (and accept the change for the organization).');
      const actionsPerm = inst.permissions?.actions;
      add(
        'Actions permission (read and write), for the Actions tab',
        actionsPerm === 'write',
        actionsPerm === 'write' ? '' : actionsPerm ? `The installation only has "${actionsPerm}": runs can be watched but not started. Set "Actions: Read and write" and accept it under Configure.` : 'Give the App the repository permission "Actions: Read and write", then accept it under Organization settings → GitHub Apps → Configure.',
      );
      const contents = inst.permissions?.contents;
      add(
        'Contents permission (read), for the Commits tab',
        contents === 'read' || contents === 'write',
        contents ? '' : 'Give the App the repository permission "Contents: Read-only", then accept it under Organization settings → GitHub Apps → Configure.',
      );
      const projectsPerm = inst.permissions?.organization_projects;
      add(
        'Projects permission (read and write), for In progress sync',
        projectsPerm === 'write',
        projectsPerm === 'write' ? '' : 'Give the App the organization permission "Projects: Read and write", then accept it under Organization settings → GitHub Apps → Configure.',
      );
      const projectEvents = (inst.events || []).includes('projects_v2_item');
      add(
        'Subscribed to "Projects v2 item" events, for In progress sync',
        projectEvents,
        projectEvents ? '' : 'In the App settings → Permissions & events → Subscribe to events, check "Projects v2 item".',
      );
      if (repo) {
        try {
          const token = await githubInstallationToken();
          const [owner, name] = repo.split('/');
          await githubJson(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`, token);
          add(`App can see ${repo}`, true);
          await checkIssueBoards(repo, token, add);
        } catch (err) {
          add(`App can see ${repo}`, false, err.status === 404 ? 'The App is not installed on this repository. Under Configure, choose "All repositories" or add it.' : `GitHub answered ${err.status || 'with an error'}.`);
        }
      }
    } catch (err) {
      add(`App installed on ${org}`, false, err.status === 404 ? 'Install the App on the organization (App settings → Install App).' : `GitHub answered ${err.status || 'with an error'}.`);
    }

    try {
      const hook = await githubJson('/app/hook/config', jwt);
      const urlOk = (hook.url || '').replace(/\/$/, '') === expectedUrl;
      add('Webhook URL', urlOk, urlOk ? '' : `It is "${hook.url || 'empty'}". Set it to ${expectedUrl} and make sure the webhook is Active.`);
      add('Webhook sends JSON', hook.content_type === 'json', hook.content_type === 'json' ? '' : 'Set the content type to application/json.');
    } catch (err) {
      add('Webhook configured', false, err.status === 404 ? 'The App has no active webhook. Check "Active" under Webhook in the App settings.' : `GitHub answered ${err.status || 'with an error'}.`);
    }

    try {
      const deliveries = await githubJson('/app/hook/deliveries?per_page=10', jwt);
      const recent = (deliveries || []).map((d) => ({ at: d.delivered_at, event: d.event, action: d.action, status: d.status_code }));
      const bad = recent.find((d) => d.status === 401);
      const boardEvent = (deliveries || []).some((d) => d.event === 'projects_v2_item');
      add(
        'GitHub sends board moves (Projects v2 item events)',
        boardEvent,
        boardEvent
          ? ''
          : 'None of the recent deliveries is a board move. Moving a card only sends one when the board belongs to the organization (not a personal account), the App has "Projects" permission, and "Projects v2 item" is checked under Subscribe to events. Drag an issue between columns to test.',
      );
      add(
        'GitHub reaches the app',
        recent.length > 0 && !bad,
        !recent.length ? 'GitHub has not sent any webhook yet. Open an issue after fixing the steps above.' : bad ? 'GitHub is sending, but the signature is rejected: the webhook secret in GitHub and in Firebase differ.' : '',
      );
      const last = (await db.doc('system/githubWebhook').get()).data()?.last || null;
      return { checks, recent, last: last ? { ...last, at: last.at?.toDate?.().toISOString() || null } : null, webhookUrl: expectedUrl };
    } catch (err) {
      add('Recent deliveries', false, `Could not read them (${err.status || 'error'}).`);
    }
  }
  return { checks, recent: [], last: null, webhookUrl: expectedUrl };
});

/**
 * When a synced task's status changes in the app: closes or reopens its GitHub issue, and moves the
 * issue to the matching Status column (Todo / In Progress / Done) on its GitHub Projects boards.
 * Changes that came from GitHub already match there, so nothing is written back (no loops).
 */
export const onTaskStatusChange = onDocumentUpdated({ document: 'projects/{pid}/tasks/{tid}', secrets: [GITHUB_APP_PRIVATE_KEY] }, async (event) => {
  const before = event.data.before.data();
  const after = event.data.after.data();
  const gh = after?.github;
  const to = after?.status || 'todo';
  if (!gh?.repo || !gh.number || (before?.status || 'todo') === to) return;
  const [owner, name] = gh.repo.split('/');
  let token;
  try {
    token = await githubInstallationToken();
  } catch (err) {
    console.error('GitHub App token unavailable', err.message);
    return;
  }

  const wantClosed = to === 'done';
  if (wantClosed !== (gh.state === 'closed')) {
    try {
      await githubJson(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/issues/${Number(gh.number)}`, token, {
        method: 'PATCH',
        body: wantClosed ? { state: 'closed', state_reason: 'completed' } : { state: 'open' },
      });
      await event.data.after.ref.update({ 'github.state': wantClosed ? 'closed' : 'open' });
    } catch (err) {
      console.error(`Could not ${wantClosed ? 'close' : 'reopen'} ${gh.repo}#${gh.number}`, err);
    }
  }

  try {
    const report = await setIssueColumn(gh.repo, gh.number, to, token);
    if (!report.boards) {
      console.warn(`${gh.repo}#${gh.number} → ${to}: the issue is on no GitHub Projects board the App can see (add it to an organization board, and give the App "Projects: Read and write").`);
    } else {
      console.log(`${gh.repo}#${gh.number} → ${to}`, report);
    }
  } catch (err) {
    console.error(`Could not move ${gh.repo}#${gh.number} on its GitHub Projects board`, err.message);
  }
});

/** Imports open issues when a repository is first linked to a project (or its task board is turned on). */
export const onProjectRepoLinked = onDocumentWritten({ document: 'projects/{pid}', secrets: [GITHUB_APP_PRIVATE_KEY] }, async (event) => {
  const after = event.data.after?.data();
  if (!after) return;
  const before = event.data.before?.data();
  const repo = repoNameOf(after);
  if (!repo || !hasFeature(after, 'tasks')) return;
  if (before && repoNameOf(before) === repo && hasFeature(before, 'tasks')) return;
  try {
    await importOpenIssues(event.data.after.ref, repo);
  } catch (err) {
    console.warn(`Importing issues of ${repo} failed`, err.message);
  }
});

/** "Import open issues" button in project settings (managers). */
export const syncRepoIssues = onCall({ secrets: [GITHUB_APP_PRIVATE_KEY] }, async (request) => {
  const caller = await getCaller(request);
  if (rank(caller.role) < 2) throw new HttpsError('permission-denied', 'Only owners and co-owners can do this.');
  const project = await getProjectFor(caller, request.data?.projectId);
  const repo = repoNameOf(project);
  if (!repo) throw new HttpsError('failed-precondition', 'This project has no GitHub repository linked.');
  if (!hasFeature(project, 'tasks')) throw new HttpsError('failed-precondition', 'This project has no task board.');
  try {
    return { created: await importOpenIssues(project.ref, repo) };
  } catch (err) {
    if (err instanceof HttpsError) throw err;
    console.error('syncRepoIssues failed', err);
    if (err.status === 404 || err.status === 403) {
      throw new HttpsError('failed-precondition', 'The GitHub App cannot read issues of this repository. Give it the Issues permission.');
    }
    throw new HttpsError('unavailable', 'Could not reach GitHub. Try again.');
  }
});

/* ───────────────────────── Repository commits ───────────────────────── */

const COMMITS_PER_PAGE = 30;
const COMMIT_CACHE_MS = 60 * 1000;
const commitCache = new Map();
const SHA_RE = /^[0-9a-f]{7,40}$/i;
const validBranch = (b) => typeof b === 'string' && b.length > 0 && b.length <= 250 && !b.includes('..') && !/[\s~^:?*[\\]/.test(b);

/** Small in-memory cache so switching tabs back and forth doesn't spend the App's rate limit. */
async function cached(key, load, ttl = COMMIT_CACHE_MS) {
  const hit = commitCache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.value;
  const value = await load();
  commitCache.set(key, { at: Date.now(), value });
  if (commitCache.size > 200) commitCache.delete(commitCache.keys().next().value);
  return value;
}

/** Project member + linked repo + installation token, or a readable error. */
async function repoAccess(request) {
  const caller = await getCaller(request);
  const project = await getProjectFor(caller, request.data?.projectId);
  const repo = repoNameOf(project);
  if (!repo) throw new HttpsError('failed-precondition', 'This project has no GitHub repository linked.');
  const token = await githubInstallationToken();
  const [owner, name] = repo.split('/');
  return { caller, project, repo, token, base: `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}` };
}

function commitsError(err, what) {
  if (err instanceof HttpsError) throw err;
  console.error(`${what} failed`, err);
  if (err.status === 404 || err.status === 403) {
    throw new HttpsError('failed-precondition', 'The GitHub App cannot read this repository’s code. Give it the "Contents: Read-only" permission and accept it for the organization.');
  }
  throw new HttpsError('unavailable', 'Could not reach GitHub. Try again.');
}

function commitSummary(c, logins) {
  const message = c.commit?.message || '';
  const [title, ...rest] = message.split('\n');
  const login = c.author?.login || null;
  return {
    sha: c.sha,
    url: c.html_url,
    title: title.trim(),
    body: rest.join('\n').trim().slice(0, 4000),
    authorName: c.commit?.author?.name || login || 'Unknown',
    authorLogin: login,
    authorAvatar: c.author?.avatar_url || null,
    authorUid: (login && logins.get(login.toLowerCase())) || null,
    committerName: c.commit?.committer?.name || null,
    date: c.commit?.author?.date || c.commit?.committer?.date || null,
    committedAt: c.commit?.committer?.date || null,
    parents: c.parents?.length || 0,
    verified: c.commit?.verification?.verified === true,
    comments: c.commit?.comment_count || 0,
  };
}

/** One page of the linked repository's commits (newest first), with its branches. Any project member. */
export const listRepoCommits = onCall({ secrets: [GITHUB_APP_PRIVATE_KEY] }, async (request) => {
  const { repo, token, base } = await repoAccess(request);
  const page = Math.min(Math.max(Number.parseInt(request.data?.page, 10) || 1, 1), 100);
  const wanted = request.data?.branch;
  if (wanted !== undefined && wanted !== null && !validBranch(wanted)) throw new HttpsError('invalid-argument', 'Unknown branch.');
  const fresh = request.data?.refresh === true;
  try {
    const load = async () => {
      const info = await githubJson(base, token);
      const branchList = await githubJson(`${base}/branches?per_page=100`, token).catch(() => []);
      return { defaultBranch: info.default_branch, branches: (branchList || []).map((b) => b.name), private: info.private === true };
    };
    if (fresh) commitCache.delete(`repo:${repo}`);
    const meta = await cached(`repo:${repo}`, load);
    const branch = wanted || meta.defaultBranch;
    const key = `commits:${repo}:${branch}:${page}`;
    if (fresh) commitCache.delete(key);
    const list = await cached(key, async () => {
      try {
        return await githubJson(`${base}/commits?sha=${encodeURIComponent(branch)}&per_page=${COMMITS_PER_PAGE}&page=${page}`, token);
      } catch (err) {
        if (err.status === 409) return []; // empty repository
        if (err.status === 404 && wanted) throw new HttpsError('not-found', `Branch "${branch}" was not found.`);
        throw err;
      }
    });
    const logins = await usersByLogin();
    return {
      repo,
      branch,
      defaultBranch: meta.defaultBranch,
      branches: meta.branches.includes(branch) ? meta.branches : [branch, ...meta.branches],
      commits: list.map((c) => commitSummary(c, logins)),
      hasMore: list.length === COMMITS_PER_PAGE,
      page,
    };
  } catch (err) {
    return commitsError(err, 'listRepoCommits');
  }
});

/** Changed files and line counts of one commit of the linked repository. Any project member. */
export const getRepoCommit = onCall({ secrets: [GITHUB_APP_PRIVATE_KEY] }, async (request) => {
  const sha = request.data?.sha;
  if (typeof sha !== 'string' || !SHA_RE.test(sha)) throw new HttpsError('invalid-argument', 'Unknown commit.');
  const { repo, token, base } = await repoAccess(request);
  try {
    const c = await cached(`commit:${repo}:${sha}`, () => githubJson(`${base}/commits/${sha}`, token));
    const files = c.files || [];
    return {
      sha: c.sha,
      stats: { additions: c.stats?.additions || 0, deletions: c.stats?.deletions || 0, total: c.stats?.total || 0 },
      fileCount: files.length,
      files: files.slice(0, 100).map((f) => ({
        name: f.filename,
        previous: f.previous_filename || null,
        status: f.status,
        additions: f.additions || 0,
        deletions: f.deletions || 0,
        url: f.blob_url || null,
      })),
    };
  } catch (err) {
    if (err.status === 422 || err.status === 404) throw new HttpsError('not-found', 'Commit not found.');
    return commitsError(err, 'getRepoCommit');
  }
});

/* ───────────────────────── GitHub Actions ───────────────────────── */

const ACTIVE_RUN = new Set(['queued', 'in_progress', 'waiting', 'requested', 'pending']);
const RUN_STATUS_FILTERS = new Set(['in_progress', 'queued', 'waiting', 'success', 'failure', 'cancelled', 'skipped', 'timed_out', 'action_required', 'neutral', 'completed']);
const RUNS_PER_PAGE = 40;
const LOG_TAIL_BYTES = 160 * 1024;

function actionsError(err, what, write = false) {
  if (err instanceof HttpsError) throw err;
  console.error(`${what} failed`, err.status, err.ghMessage || err.message);
  if (err.status === 403 || (err.status === 404 && !write)) {
    throw new HttpsError(
      'failed-precondition',
      `The GitHub App cannot ${write ? 'run or change' : 'read'} this repository's workflows. Give it the repository permission "Actions: Read and write" and accept it for the organization.`,
    );
  }
  if (err.status === 422 || err.status === 404) throw new HttpsError('failed-precondition', err.ghMessage || 'GitHub refused the request.');
  if (err.status === 409) throw new HttpsError('failed-precondition', err.ghMessage || 'The run is not in a state that allows this.');
  throw new HttpsError('unavailable', 'Could not reach GitHub. Try again.');
}

/** Default branch and branch names (shared with the Commits tab's cache). */
function repoMeta(repo, token, base) {
  return cached(`repo:${repo}`, async () => {
    const info = await githubJson(base, token);
    const branchList = await githubJson(`${base}/branches?per_page=100`, token).catch(() => []);
    return { defaultBranch: info.default_branch, branches: (branchList || []).map((b) => b.name), private: info.private === true };
  });
}

/** `on:` of a workflow file → whether it can be run by hand, and its inputs. */
function dispatchInfo(yamlText) {
  let doc;
  try {
    doc = parseYaml(yamlText);
  } catch {
    return { dispatch: false, inputs: [] };
  }
  // YAML 1.1 parsers read a bare `on` key as true; the yaml package keeps it as "on".
  const on = doc?.on ?? doc?.true;
  const has = typeof on === 'string' ? on === 'workflow_dispatch' : Array.isArray(on) ? on.includes('workflow_dispatch') : on && typeof on === 'object' && 'workflow_dispatch' in on;
  if (!has) return { dispatch: false, inputs: [] };
  const raw = (on && typeof on === 'object' && !Array.isArray(on) && on.workflow_dispatch?.inputs) || {};
  const inputs = Object.entries(raw)
    .slice(0, 25)
    .map(([key, def]) => ({
      key,
      description: String(def?.description || '').slice(0, 300),
      type: ['boolean', 'choice', 'number', 'environment'].includes(def?.type) ? def.type : 'string',
      required: def?.required === true,
      default: def?.default === undefined || def?.default === null ? '' : String(def.default).slice(0, 1000),
      options: Array.isArray(def?.options) ? def.options.slice(0, 100).map(String) : [],
    }));
  return { dispatch: true, inputs };
}

/** The repository's workflows, with what's needed to run each by hand (file read through Contents). */
function repoWorkflows(repo, token, base, defaultBranch) {
  return cached(
    `workflows:${repo}`,
    async () => {
      const data = await githubJson(`${base}/actions/workflows?per_page=100`, token);
      const list = (data?.workflows || []).slice(0, 60);
      return Promise.all(
        list.map(async (w) => {
          let info = { dispatch: false, inputs: [] };
          if (w.state === 'active' && w.path?.startsWith('.github/workflows/')) {
            try {
              const file = await githubJson(`${base}/contents/${w.path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(defaultBranch)}`, token);
              if (file?.content) info = dispatchInfo(Buffer.from(file.content, 'base64').toString('utf8'));
            } catch {
              /* unreadable file: listed, but not runnable from the app */
            }
          }
          return { id: w.id, name: w.name, path: w.path, state: w.state, url: w.html_url, badge: w.badge_url, ...info };
        }),
      );
    },
    3 * 60 * 1000,
  );
}

function runSummary(r, logins, dispatches) {
  const login = r.actor?.login || null;
  const trigger = r.triggering_actor?.login || login;
  let startedBy = null;
  if (r.event === 'workflow_dispatch' && /\[bot\]$/.test(trigger || '')) {
    const created = Date.parse(r.created_at);
    const d = dispatches.find((x) => x.workflowId === r.workflow_id && created >= x.at - 10_000 && created <= x.at + 180_000);
    startedBy = d?.uid || null;
  }
  return {
    id: r.id,
    workflowId: r.workflow_id,
    name: r.name,
    title: r.display_title || r.head_commit?.message?.split('\n')[0] || r.name,
    status: r.status,
    conclusion: r.conclusion,
    active: ACTIVE_RUN.has(r.status),
    event: r.event,
    branch: r.head_branch,
    sha: r.head_sha,
    runNumber: r.run_number,
    attempt: r.run_attempt || 1,
    actorLogin: trigger,
    actorAvatar: r.triggering_actor?.avatar_url || r.actor?.avatar_url || null,
    actorUid: startedBy || (trigger && logins.get(trigger.toLowerCase())) || null,
    viaApp: !!startedBy,
    createdAt: r.created_at,
    startedAt: r.run_started_at || r.created_at,
    updatedAt: r.updated_at,
    url: r.html_url,
    commitMessage: r.head_commit?.message || '',
    commitAuthor: r.head_commit?.author?.name || null,
    pullRequests: (r.pull_requests || []).map((p) => p.number),
  };
}

async function recentDispatches(projectRef) {
  const snap = await projectRef.collection('actionDispatches').orderBy('at', 'desc').limit(30).get();
  return snap.docs.map((d) => ({ uid: d.data().uid, workflowId: d.data().workflowId, at: d.data().at?.toMillis?.() || 0 }));
}

/** Workflows and recent runs of the linked repository. Any project member. */
export const listActions = onCall({ secrets: [GITHUB_APP_PRIVATE_KEY] }, async (request) => {
  const page = Math.min(Math.max(Number.parseInt(request.data?.page, 10) || 1, 1), 50);
  const workflowId = request.data?.workflowId == null ? null : Number(request.data.workflowId);
  if (workflowId !== null && !Number.isSafeInteger(workflowId)) throw new HttpsError('invalid-argument', 'Unknown workflow.');
  const status = request.data?.status || null;
  if (status && !RUN_STATUS_FILTERS.has(status)) throw new HttpsError('invalid-argument', 'Unknown status.');
  const { project, repo, token, base } = await repoAccess(request);
  try {
    if (request.data?.refresh === true) {
      commitCache.delete(`workflows:${repo}`);
      commitCache.delete(`repo:${repo}`);
    }
    const meta = await repoMeta(repo, token, base);
    const [workflows, runs, logins, dispatches] = await Promise.all([
      repoWorkflows(repo, token, base, meta.defaultBranch),
      cached(
        `runs:${repo}:${workflowId}:${status}:${page}`,
        () =>
          githubJson(
            `${base}/actions${workflowId ? `/workflows/${workflowId}` : ''}/runs?per_page=${RUNS_PER_PAGE}&page=${page}${status ? `&status=${status}` : ''}`,
            token,
          ),
        4000,
      ),
      usersByLogin(),
      recentDispatches(project.ref),
    ]);
    const list = runs?.workflow_runs || [];
    return {
      repo,
      defaultBranch: meta.defaultBranch,
      branches: meta.branches,
      workflows,
      runs: list.map((r) => runSummary(r, logins, dispatches)),
      total: runs?.total_count || 0,
      hasMore: page * RUNS_PER_PAGE < (runs?.total_count || 0),
      page,
    };
  } catch (err) {
    return actionsError(err, 'listActions');
  }
});

/** Runs going on now in the linked repository (for the project's hover card). Any project member. */
export const runningActions = onCall({ secrets: [GITHUB_APP_PRIVATE_KEY] }, async (request) => {
  const { repo, token, base } = await repoAccess(request);
  try {
    const runs = await cached(
      `running:${repo}`,
      async () => {
        const lists = await Promise.all(['in_progress', 'queued'].map((st) => githubJson(`${base}/actions/runs?status=${st}&per_page=10`, token)));
        return lists
          .flatMap((l) => l?.workflow_runs || [])
          .map((r) => ({ id: r.id, name: r.name, title: r.display_title, status: r.status, branch: r.head_branch, startedAt: r.run_started_at || r.created_at }));
      },
      10000,
    );
    return { runs };
  } catch (err) {
    console.warn('runningActions', repo, err.status || err.message);
    return { runs: [], unavailable: true };
  }
});

const runIdOf = (v) => {
  const id = Number(v);
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpsError('invalid-argument', 'Unknown run.');
  return id;
};

/** One run with its jobs, their steps and the run's artifacts. Any project member. */
export const getWorkflowRun = onCall({ secrets: [GITHUB_APP_PRIVATE_KEY] }, async (request) => {
  const runId = runIdOf(request.data?.runId);
  const { project, repo, token, base } = await repoAccess(request);
  try {
    const [run, jobs, logins, dispatches] = await Promise.all([
      cached(`run:${repo}:${runId}`, () => githubJson(`${base}/actions/runs/${runId}`, token), 3000),
      cached(`jobs:${repo}:${runId}`, () => githubJson(`${base}/actions/runs/${runId}/jobs?per_page=100&filter=latest`, token), 3000),
      usersByLogin(),
      recentDispatches(project.ref),
    ]);
    const done = run.status === 'completed';
    const artifacts = done ? await cached(`artifacts:${repo}:${runId}`, () => githubJson(`${base}/actions/runs/${runId}/artifacts?per_page=50`, token).catch(() => null)) : null;
    return {
      run: runSummary(run, logins, dispatches),
      jobs: (jobs?.jobs || []).map((j) => ({
        id: j.id,
        name: j.name,
        status: j.status,
        conclusion: j.conclusion,
        startedAt: j.started_at,
        completedAt: j.completed_at,
        url: j.html_url,
        runner: j.runner_name || null,
        labels: j.labels || [],
        steps: (j.steps || []).map((st) => ({ number: st.number, name: st.name, status: st.status, conclusion: st.conclusion, startedAt: st.started_at, completedAt: st.completed_at })),
      })),
      artifacts: (artifacts?.artifacts || []).map((a) => ({ id: a.id, name: a.name, size: a.size_in_bytes, expired: a.expired })),
    };
  } catch (err) {
    return actionsError(err, 'getWorkflowRun');
  }
});

/** The end of a finished job's log. Any project member. */
export const getJobLog = onCall({ secrets: [GITHUB_APP_PRIVATE_KEY], memory: '512MiB' }, async (request) => {
  const jobId = runIdOf(request.data?.jobId);
  const { repo, token, base } = await repoAccess(request);
  try {
    return await cached(
      `log:${repo}:${jobId}`,
      async () => {
        const res = await fetch(`https://api.github.com${base}/actions/jobs/${jobId}/logs`, {
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'anvil-plainforge-app' },
        });
        if (res.status === 404 || res.status === 410) return { available: false, text: '', truncated: false };
        if (!res.ok) {
          const err = new Error(`job log ${res.status}`);
          err.status = res.status;
          throw err;
        }
        const buf = Buffer.from(await res.arrayBuffer());
        const truncated = buf.length > LOG_TAIL_BYTES;
        let text = buf.subarray(Math.max(0, buf.length - LOG_TAIL_BYTES)).toString('utf8');
        if (truncated) text = text.slice(text.indexOf('\n') + 1);
        return { available: true, text, truncated };
      },
      5 * 60 * 1000,
    );
  } catch (err) {
    return actionsError(err, 'getJobLog');
  }
});

const cleanInputs = (raw) => {
  if (raw == null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new HttpsError('invalid-argument', 'Inputs must be an object.');
  const out = {};
  for (const [k, v] of Object.entries(raw).slice(0, 25)) {
    if (!/^[\w-]{1,100}$/.test(k)) throw new HttpsError('invalid-argument', `Bad input name "${k}".`);
    if (!['string', 'boolean', 'number'].includes(typeof v)) throw new HttpsError('invalid-argument', `Bad value for "${k}".`);
    out[k] = String(v).slice(0, 1000);
  }
  return out;
};

/** Starts a workflow that has `workflow_dispatch`. Any project member. */
export const runWorkflow = onCall({ secrets: [GITHUB_APP_PRIVATE_KEY] }, async (request) => {
  const workflowId = Number(request.data?.workflowId);
  if (!Number.isSafeInteger(workflowId) || workflowId <= 0) throw new HttpsError('invalid-argument', 'Unknown workflow.');
  const ref = request.data?.ref;
  if (!validBranch(ref)) throw new HttpsError('invalid-argument', 'Pick a branch.');
  const inputs = cleanInputs(request.data?.inputs);
  const { caller, project, repo, token, base } = await repoAccess(request);
  try {
    const meta = await repoMeta(repo, token, base);
    const workflow = (await repoWorkflows(repo, token, base, meta.defaultBranch)).find((w) => w.id === workflowId);
    if (!workflow) throw new HttpsError('not-found', 'Workflow not found.');
    if (!workflow.dispatch) throw new HttpsError('failed-precondition', `"${workflow.name}" can't be run by hand: it has no workflow_dispatch trigger.`);
    await githubJson(`${base}/actions/workflows/${workflowId}/dispatches`, token, { method: 'POST', body: { ref, inputs } });
    await project.ref.collection('actionDispatches').add({ uid: caller.uid, workflowId, ref, at: FieldValue.serverTimestamp() });
    for (const k of commitCache.keys()) if (k.startsWith(`runs:${repo}:`)) commitCache.delete(k);
    return { ok: true };
  } catch (err) {
    return actionsError(err, 'runWorkflow', true);
  }
});

/** Re-runs a finished run (all jobs, or only the failed ones), or cancels an active one. Any project member. */
export const controlWorkflowRun = onCall({ secrets: [GITHUB_APP_PRIVATE_KEY] }, async (request) => {
  const runId = runIdOf(request.data?.runId);
  const action = request.data?.action;
  const paths = { rerun: 'rerun', rerunFailed: 'rerun-failed-jobs', cancel: 'cancel' };
  if (!paths[action]) throw new HttpsError('invalid-argument', 'Unknown action.');
  const { repo, token, base } = await repoAccess(request);
  try {
    await githubJson(`${base}/actions/runs/${runId}/${paths[action]}`, token, { method: 'POST' });
    for (const k of commitCache.keys()) if (k.startsWith(`runs:${repo}:`) || k === `run:${repo}:${runId}` || k === `jobs:${repo}:${runId}`) commitCache.delete(k);
    return { ok: true };
  } catch (err) {
    return actionsError(err, 'controlWorkflowRun', true);
  }
});

/* ───────────────────────── Task numbers ─────────────────────────
 * Tasks made in the app get a 5-digit number (#10001, #10002, …), unique across all projects so a
 * link in a direct message is never ambiguous. Tasks from GitHub issues keep their issue number.
 * `number` is written only here; numbers are never reused.
 */

const FIRST_TASK_NUMBER = 10001;

/** Numbers the given tasks in order, skipping GitHub tasks and ones that already have a number. */
async function assignTaskNumbers(refs) {
  let assigned = 0;
  const counterRef = db.doc('system/taskCounter');
  for (let i = 0; i < refs.length; i += 200) {
    const chunk = refs.slice(i, i + 200);
    assigned += await db.runTransaction(async (tx) => {
      const [counter, ...snaps] = await tx.getAll(counterRef, ...chunk);
      const todo = snaps.filter((s) => s.exists && !s.data().github && !s.data().number);
      if (!todo.length) return 0;
      const next = counter.data()?.next || FIRST_TASK_NUMBER;
      todo.forEach((s, n) => tx.update(s.ref, { number: next + n }));
      tx.set(counterRef, { next: next + todo.length });
      return todo.length;
    });
  }
  return assigned;
}

export const onTaskCreated = onDocumentCreated('projects/{pid}/tasks/{tid}', async (event) => {
  if (!event.data || event.data.data().github) return;
  await assignTaskNumbers([event.data.ref]);
});

/** Numbers a project's tasks that have none yet: ones made before numbers existed. Any project member. */
export const numberTasks = onCall(async (request) => {
  const project = await getProjectFor(await getCaller(request), request.data?.projectId);
  const snap = await project.ref.collection('tasks').get();
  const missing = snap.docs
    .filter((d) => !d.data().github && !d.data().number)
    .sort((a, b) => (a.data().createdAt?.toMillis?.() || 0) - (b.data().createdAt?.toMillis?.() || 0));
  return { assigned: await assignTaskNumbers(missing.map((d) => d.ref)) };
});

/* ───────────────────────── Clearing tasks ───────────────────────── */

/** Deletes the chosen tasks of a project, with their discussions (owners and co-owners). */
export const clearTasks = onCall(async (request) => {
  const caller = await getCaller(request);
  if (rank(caller.role) < 2) throw new HttpsError('permission-denied', 'Only owners and co-owners can clear tasks.');
  const project = await getProjectFor(caller, request.data?.projectId);
  const ids = request.data?.taskIds;
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > 2000) throw new HttpsError('invalid-argument', 'Choose between 1 and 2000 tasks.');
  const valid = [...new Set(ids.filter((id) => typeof id === 'string' && /^[\w-]{1,200}$/.test(id)))];
  const writer = db.bulkWriter();
  for (let i = 0; i < valid.length; i += 25) {
    await Promise.all(valid.slice(i, i + 25).map((id) => db.recursiveDelete(project.ref.collection('tasks').doc(id), writer)));
  }
  await writer.close();
  return { deleted: valid.length };
});

/* ───────────────────────── Notifications ─────────────────────────
 * notifications/{uid}/items/{id}: written only here, read and dismissed by their owner.
 *   - mention: someone tagged the user (@name) in a chat, discussion, direct message or note.
 *   - dm: a new direct message (one notification per conversation, counting unread messages).
 * A mention only notifies people who can actually read the message.
 */

const snippet = (text) => String(text || '').replace(/\s+/g, ' ').trim().slice(0, 200);

async function activeUsers(ids) {
  const unique = [...new Set(ids.filter((id) => typeof id === 'string' && id && !id.includes('/')))].slice(0, 20);
  if (!unique.length) return [];
  const snaps = await db.getAll(...unique.map((id) => db.doc(`users/${id}`)));
  return snaps.filter((s) => s.exists && !s.data().removed).map((s) => ({ id: s.id, ...s.data() }));
}

async function notifyMentions({ message, project, link, context }) {
  const mentioned = (Array.isArray(message.mentions) ? message.mentions : []).filter((id) => id !== message.authorId);
  if (!mentioned.length) return;
  const users = await activeUsers(mentioned);
  const batch = db.batch();
  let writes = 0;
  for (const u of users) {
    const canRead = !project || rank(u.role) >= 2 || (project.members || []).includes(u.id);
    if (!canRead) continue;
    batch.set(db.collection(`notifications/${u.id}/items`).doc(), {
      type: 'mention',
      actorId: message.authorId,
      text: snippet(message.text),
      link,
      context,
      read: false,
      createdAt: FieldValue.serverTimestamp(),
    });
    writes++;
  }
  if (writes) await batch.commit();
}

async function projectMessageContext(pid, kind, id) {
  const project = (await db.doc(`projects/${pid}`).get()).data();
  if (!project) return null;
  if (kind === 'chat') return { project, link: `/projects/${pid}/chat`, context: `${project.name} · Group chat` };
  const sub = (await db.doc(`projects/${pid}/${kind}/${id}`).get()).data();
  const path = kind === 'items' ? 'items' : 'tasks';
  return { project, link: `/projects/${pid}/${path}/${id}`, context: `${sub?.title || (kind === 'items' ? 'Library item' : 'Task')} · ${project.name}` };
}

export const onProjectChatMessage = onDocumentCreated('projects/{pid}/messages/{mid}', async (event) => {
  const message = event.data?.data();
  if (!message?.mentions?.length) return;
  const ctx = await projectMessageContext(event.params.pid, 'chat');
  if (ctx) await notifyMentions({ message, ...ctx });
});

export const onItemComment = onDocumentCreated('projects/{pid}/items/{iid}/comments/{cid}', async (event) => {
  const message = event.data?.data();
  if (!message?.mentions?.length) return;
  const ctx = await projectMessageContext(event.params.pid, 'items', event.params.iid);
  if (ctx) await notifyMentions({ message, ...ctx });
});

export const onTaskComment = onDocumentCreated('projects/{pid}/tasks/{tid}/comments/{cid}', async (event) => {
  const message = event.data?.data();
  if (!message?.mentions?.length) return;
  const ctx = await projectMessageContext(event.params.pid, 'tasks', event.params.tid);
  if (ctx) await notifyMentions({ message, ...ctx });
});

/**
 * Notes: people newly tagged in a note (its `mentions`) are notified. Notes save as they're typed,
 * so a note has one notification per person (notifications/{uid}/items/note_{nid}), refreshed
 * when they're tagged again. Every member can read every note.
 */
export const onNoteWritten = onDocumentWritten('notes/{nid}', async (event) => {
  const after = event.data?.after?.data();
  if (!after) return;
  const before = event.data?.before?.data() || {};
  const had = new Set(Array.isArray(before.mentions) ? before.mentions : []);
  const added = (Array.isArray(after.mentions) ? after.mentions : []).filter((id) => !had.has(id) && id !== after.createdBy);
  if (!added.length) return;
  const users = await activeUsers(added);
  if (!users.length) return;
  const lines = String(after.text || '').split('\n');
  const title = snippet(after.title).slice(0, 80) || 'Untitled note';
  const batch = db.batch();
  for (const u of users) {
    const line = lines.find((l) => u.displayName && l.toLowerCase().includes(`@${u.displayName.toLowerCase()}`));
    batch.set(db.doc(`notifications/${u.id}/items/note_${event.params.nid}`), {
      type: 'mention',
      actorId: after.createdBy,
      text: snippet(line || after.text),
      link: `/notes/${event.params.nid}`,
      context: `${title} · Notes`,
      read: false,
      createdAt: FieldValue.serverTimestamp(),
    });
  }
  await batch.commit();
});

/** Direct messages: conversation id is the two user ids, sorted and joined with "_". */
export const onDirectMessage = onDocumentCreated('dms/{cid}/messages/{mid}', async (event) => {
  const message = event.data?.data();
  if (!message) return;
  const parts = event.params.cid.split('_');
  const otherId = parts.find((p) => p !== message.authorId);
  if (parts.length !== 2 || !parts.includes(message.authorId) || !otherId) return;
  const [other] = await activeUsers([otherId]);
  if (!other) return;
  const link = `/users/${message.authorId}?chat=1`;

  if ((message.mentions || []).includes(otherId)) {
    await notifyMentions({ message: { ...message, mentions: [otherId] }, project: null, link, context: 'Direct message' });
    return;
  }
  const ref = db.doc(`notifications/${otherId}/items/dm_${event.params.cid}`);
  await db.runTransaction(async (tx) => {
    const prev = await tx.get(ref);
    const count = prev.exists && prev.data().read === false ? (prev.data().count || 1) + 1 : 1;
    tx.set(ref, {
      type: 'dm',
      actorId: message.authorId,
      text: snippet(message.text),
      link,
      context: 'Direct message',
      count,
      read: false,
      createdAt: FieldValue.serverTimestamp(),
    });
  });
});
