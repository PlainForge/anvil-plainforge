// Security tests: Firestore rules and Cloud Functions, run against the local emulators.
//   npm test   (starts the emulators, seeds them with scripts/seed-emulator.mjs, runs this file)
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { initializeApp, deleteApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInWithCustomToken } from 'firebase/auth';
import {
  addDoc,
  collection,
  connectFirestoreEmulator,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  serverTimestamp,
  setDoc,
  terminate,
  updateDoc,
  writeBatch,
  deleteField,
} from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';

const PROJECT = process.env.GCLOUD_PROJECT || 'demo-anvil-plainforge';
const REGION = 'us-central1';
process.env.FIREBASE_AUTH_EMULATOR_HOST ??= '127.0.0.1:9099';
process.env.FIRESTORE_EMULATOR_HOST ??= '127.0.0.1:8080';

const root = fileURLToPath(new URL('..', import.meta.url));
const functionsRequire = createRequire(new URL('../functions/package.json', import.meta.url));
const admin = functionsRequire('firebase-admin/app');
const { getAuth: getAdminAuth } = functionsRequire('firebase-admin/auth');
const { getFirestore: getAdminDb, FieldValue } = functionsRequire('firebase-admin/firestore');
const adminApp = admin.initializeApp({ projectId: PROJECT }, 'tests-admin');
const adminAuth = getAdminAuth(adminApp);
const adminDb = getAdminDb(adminApp);

const apps = [];
/** A signed-in client (or anonymous when uid is null) talking to the emulators. */
async function as(uid) {
  const app = initializeApp({ apiKey: 'demo-key', projectId: PROJECT }, `client-${uid || 'anon'}-${apps.length}`);
  apps.push(app);
  const auth = getAuth(app);
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  const db = getFirestore(app);
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  const fns = getFunctions(app, REGION);
  connectFunctionsEmulator(fns, '127.0.0.1', 5001);
  if (uid) await signInWithCustomToken(auth, await adminAuth.createCustomToken(uid));
  return { db, call: (name, data) => httpsCallable(fns, name)(data) };
}

const allowed = (p) => assert.doesNotReject(p);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Waits for a Cloud Function trigger to have written what `check` looks for. */
async function eventually(check, timeoutMs = 15000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error('Timed out waiting for a trigger');
    await sleep(250);
  }
}
const denied = (p) => assert.rejects(p);

// Seeded users: u-owner (owner), u-co (co-owner), u-jo / u-mi / u-ty (contributors).
// u-jo and u-mi are in p-shorts (content); u-jo and u-ty in p-obby; u-mi in p-site.
let anon, jo, mi, ty, co, ow;

before(async () => {
  execFileSync(process.execPath, ['scripts/seed-emulator.mjs', PROJECT], { cwd: root, stdio: 'ignore' });
  [anon, jo, mi, ty, co, ow] = await Promise.all([null, 'u-jo', 'u-mi', 'u-ty', 'u-co', 'u-owner'].map(as));
});

after(async () => {
  await Promise.all(apps.map(async (app) => {
    await terminate(getFirestore(app)).catch(() => {});
    await deleteApp(app).catch(() => {});
  }));
  await admin.deleteApp(adminApp).catch(() => {});
});

describe('users', () => {
  test('signed-out visitors cannot read anything', () => denied(getDocs(collection(anon.db, 'users'))));
  test('members can read the member list', () => allowed(getDocs(collection(jo.db, 'users'))));
  test('a contributor cannot make themselves owner', () => denied(updateDoc(doc(jo.db, 'users/u-jo'), { role: 'owner' })));
  test('members can change their own display name', () => allowed(updateDoc(doc(jo.db, 'users/u-jo'), { displayName: 'Jordan B.' })));
  test("members cannot rename someone else", () => denied(updateDoc(doc(jo.db, 'users/u-mi'), { displayName: 'x' })));
  test('co-owners cannot change roles', () => denied(updateDoc(doc(co.db, 'users/u-jo'), { role: 'coowner' })));
  test('owners can promote and demote', async () => {
    await allowed(updateDoc(doc(ow.db, 'users/u-mi'), { role: 'coowner' }));
    await allowed(updateDoc(doc(ow.db, 'users/u-mi'), { role: 'contributor' }));
  });
  test('nobody can grant the owner role from the app', () => denied(updateDoc(doc(ow.db, 'users/u-mi'), { role: 'owner' })));
});

describe('projects', () => {
  test('contributors cannot create projects', () =>
    denied(addDoc(collection(jo.db, 'projects'), { type: 'content', name: 'x', members: [], createdBy: 'u-jo' })));
  test('contributors cannot add themselves to a project', () => denied(updateDoc(doc(jo.db, 'projects/p-site'), { members: ['u-mi', 'u-jo'] })));
  test('co-owners can create projects', () =>
    allowed(addDoc(collection(co.db, 'projects'), { type: 'webapp', name: 'Tmp', members: [], createdBy: 'u-co', createdAt: serverTimestamp() })));
  test('contributors cannot read tasks or chat of projects they are not in', async () => {
    await denied(getDocs(collection(jo.db, 'projects/p-site/tasks')));
    await denied(getDocs(collection(jo.db, 'projects/p-site/messages')));
  });
});

describe('content items and versions', () => {
  const item = (id) => doc(jo.db, `projects/p-shorts/items/${id}`);
  test('members can add items as themselves only', async () => {
    await allowed(addDoc(collection(jo.db, 'projects/p-shorts/items'), { title: 'Mine', driveLink: 'https://drive.google.com/file/d/abcdefghijkl/view', createdBy: 'u-jo', createdAt: serverTimestamp() }));
    await denied(addDoc(collection(jo.db, 'projects/p-shorts/items'), { title: 'x', driveLink: 'x', createdBy: 'u-mi' }));
  });
  test("contributors edit their own items, not other people's", async () => {
    await allowed(updateDoc(item('i-0'), { title: 'Neon city v2' }));
    await denied(updateDoc(item('i-1'), { title: 'x' }));
    await denied(deleteDoc(item('i-1')));
  });
  test("any member can add a new version to someone else's item", async () => {
    const before = (await getDoc(doc(mi.db, 'projects/p-shorts/items/i-0'))).data();
    const batch = writeBatch(mi.db);
    batch.set(doc(collection(mi.db, 'projects/p-shorts/items/i-0/versions')), {
      number: before.version || 1, driveLink: before.driveLink, prompt: before.prompt || '', createdBy: before.createdBy, archivedBy: 'u-mi', archivedAt: serverTimestamp(),
    });
    batch.update(doc(mi.db, 'projects/p-shorts/items/i-0'), {
      driveLink: 'https://drive.google.com/file/d/newVersionFileId/view', prompt: 'v2', version: (before.version || 1) + 1, versionBy: 'u-mi', versionAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    await allowed(batch.commit());
  });
  test('a version must increase by exactly one and be credited to the writer', async () => {
    await denied(updateDoc(doc(mi.db, 'projects/p-shorts/items/i-0'), { driveLink: 'https://x', version: 9, versionBy: 'u-mi', updatedAt: serverTimestamp() }));
    await denied(updateDoc(doc(mi.db, 'projects/p-shorts/items/i-0'), { driveLink: 'https://x', version: 3, versionBy: 'u-jo', updatedAt: serverTimestamp() }));
  });
  test('adding a version cannot change the title or platform', () =>
    denied(updateDoc(doc(mi.db, 'projects/p-shorts/items/i-0'), { title: 'renamed', driveLink: 'https://x', version: 3, versionBy: 'u-mi', updatedAt: serverTimestamp() })));
  test('archived versions cannot be edited', () => denied(updateDoc(doc(jo.db, 'projects/p-shorts/items/i-1/versions/v-1'), { prompt: 'x' })));
  test("only the item's creator or a manager deletes a version", async () => {
    await denied(deleteDoc(doc(jo.db, 'projects/p-shorts/items/i-1/versions/v-1'))); // i-1 belongs to u-mi
    await allowed(deleteDoc(doc(mi.db, 'projects/p-shorts/items/i-1/versions/v-1')));
  });
  test('people outside the project cannot read its library', () => denied(getDocs(collection(ty.db, 'projects/p-shorts/items'))));
});

describe('likes and dislikes', () => {
  // "Cat astronaut" (i-1, by u-mi) is at version 3.
  const vote = (as, id, data) => setDoc(doc(as.db, `projects/p-shorts/items/i-1/votes/${id}`), { at: serverTimestamp(), ...data });
  test('members vote once per version, as themselves, on versions that exist', async () => {
    await allowed(vote(jo, 'v3_u-jo', { uid: 'u-jo', version: 3, value: 1 }));
    await allowed(vote(mi, 'v3_u-mi', { uid: 'u-mi', version: 3, value: -1 }));
    await allowed(vote(jo, 'v1_u-jo', { uid: 'u-jo', version: 1, value: 1 }));
    await denied(vote(jo, 'v4_u-jo', { uid: 'u-jo', version: 4, value: 1 }));
    await denied(vote(jo, 'v3_u-mi', { uid: 'u-mi', version: 3, value: 1 }));
    await denied(vote(jo, 'v2_u-jo', { uid: 'u-jo', version: 3, value: 1 }));
    await denied(vote(jo, 'v2_u-jo', { uid: 'u-jo', version: 2, value: 5 }));
    await denied(vote(jo, 'v2_u-jo', { uid: 'u-jo', version: 2, value: 1, extra: true }));
    await denied(vote(ty, 'v3_u-ty', { uid: 'u-ty', version: 3, value: 1 }));
    await denied(deleteDoc(doc(jo.db, 'projects/p-shorts/items/i-1/votes/v3_u-mi')));
  });
  test('vote totals are kept by the server, per version', async () => {
    await denied(updateDoc(doc(mi.db, 'projects/p-shorts/items/i-1'), { stats: { 3: { likes: 99, dislikes: 0 } } }));
    await denied(addDoc(collection(jo.db, 'projects/p-shorts/items'), { title: 'x', driveLink: 'https://x', createdBy: 'u-jo', stats: { 1: { likes: 9, dislikes: 0 } } }));
    const stats = await eventually(async () => {
      const s = (await adminDb.doc('projects/p-shorts/items/i-1').get()).data().stats;
      return s?.['3']?.likes === 1 && s?.['3']?.dislikes === 1 && s?.['1']?.likes === 1 ? s : null;
    }, 60000);
    assert.deepEqual(stats['1'], { likes: 1, dislikes: 0 });
    await allowed(deleteDoc(doc(jo.db, 'projects/p-shorts/items/i-1/votes/v3_u-jo')));
    await eventually(async () => (await adminDb.doc('projects/p-shorts/items/i-1').get()).data().stats['3'].likes === 0, 60000);
  });
});

describe('tasks', () => {
  const task = (db, id) => doc(db, `projects/p-obby/tasks/${id}`);
  test('contributors cannot create tasks', () =>
    denied(addDoc(collection(jo.db, 'projects/p-obby/tasks'), { title: 'x', status: 'todo', assignees: [], createdBy: 'u-jo' })));
  test('assignees can move their task but not edit it', async () => {
    await allowed(updateDoc(task(jo.db, 't-0'), { status: 'done', updatedAt: serverTimestamp(), completedAt: serverTimestamp() }));
    await denied(updateDoc(task(jo.db, 't-0'), { title: 'hacked' }));
  });
  test('non-assignees cannot move a task', () => denied(updateDoc(task(jo.db, 't-1'), { status: 'done', updatedAt: serverTimestamp() })));
  test('tasks get unique 5-digit numbers that only the server writes; GitHub tasks get none', async () => {
    const add = (title) => addDoc(collection(co.db, 'projects/p-obby/tasks'), { title, status: 'todo', assignees: [], createdBy: 'u-co', createdAt: serverTimestamp() });
    const refs = await Promise.all([add('one'), add('two'), add('three')]);
    const numbers = await eventually(async () => {
      const got = await Promise.all(refs.map(async (r) => (await adminDb.doc(r.path).get()).data().number));
      return got.every(Boolean) && got;
    }, 60000); // runs early: the triggers of the seed data are still queued in the emulator
    assert.equal(new Set(numbers).size, 3);
    assert.ok(numbers.every((n) => /^\d{5}$/.test(String(n))), String(numbers));
    await denied(updateDoc(doc(co.db, refs[0].path), { number: 1 }));
    await denied(addDoc(collection(co.db, 'projects/p-obby/tasks'), { title: 'x', status: 'todo', assignees: [], createdBy: 'u-co', number: 12345 }));

    await adminDb.doc('projects/p-obby/tasks/gh-77').set({ title: 'From GitHub', status: 'todo', assignees: [], github: { repo: 'a/b', number: 77 }, createdBy: 'github' });
    await adminDb.doc(refs[1].path).update({ number: FieldValue.delete() }); // as if made before numbers existed
    await denied(mi.call('numberTasks', { projectId: 'p-obby' }));
    await allowed(jo.call('numberTasks', { projectId: 'p-obby' }));
    const renumbered = (await adminDb.doc(refs[1].path).get()).data().number;
    assert.ok(renumbered > Math.max(...numbers), 'numbers are not reused');
    assert.equal((await adminDb.doc('projects/p-obby/tasks/gh-77').get()).data().number, undefined);
    await Promise.all([...refs.map((r) => adminDb.doc(r.path).delete()), adminDb.doc('projects/p-obby/tasks/gh-77').delete()]);
  });
  test('only managers delete tasks', async () => {
    await denied(deleteDoc(task(jo.db, 't-1')));
    await allowed(deleteDoc(task(co.db, 't-1')));
  });
});

describe('chat and discussions', () => {
  test('members post as themselves only', async () => {
    await allowed(addDoc(collection(jo.db, 'projects/p-obby/messages'), { text: 'hi', authorId: 'u-jo', createdAt: serverTimestamp() }));
    await denied(addDoc(collection(jo.db, 'projects/p-obby/messages'), { text: 'hi', authorId: 'u-co', createdAt: serverTimestamp() }));
  });
  test('messages can link tasks, as a small map', async () => {
    const msg = (tasks) => addDoc(collection(jo.db, 'projects/p-obby/messages'), { text: 'see #10001', authorId: 'u-jo', createdAt: serverTimestamp(), tasks });
    await allowed(msg({ '#10001': 'p-obby/t-0' }));
    await denied(msg('p-obby/t-0'));
    await denied(msg(Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`#${i}`, 'p/t']))));
  });
  test("non-members cannot post in another project's chat", () =>
    denied(addDoc(collection(jo.db, 'projects/p-site/messages'), { text: 'hi', authorId: 'u-jo', createdAt: serverTimestamp() })));
  test("contributors cannot delete other people's messages; managers can", async () => {
    await denied(deleteDoc(doc(jo.db, 'projects/p-obby/messages/m-0')));
    await allowed(deleteDoc(doc(co.db, 'projects/p-obby/messages/m-0')));
  });
});

describe('notes', () => {
  let noteId;
  const newNote = (uid, extra = {}) => ({ title: 'Idea', content: '<p>Hi</p>', text: 'Hi', createdBy: uid, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...extra });
  test('anyone can create a note as themselves', async () => {
    const ref = doc(collection(jo.db, 'notes'));
    await allowed(setDoc(ref, newNote('u-jo')));
    noteId = ref.id;
    await denied(setDoc(doc(collection(jo.db, 'notes')), newNote('u-mi')));
  });
  test('every member can read every note', () => allowed(getDoc(doc(ty.db, `notes/${noteId}`))));
  test('signed-out visitors cannot read notes', () => denied(getDoc(doc(anon.db, `notes/${noteId}`))));
  test('only the author edits a note', async () => {
    await allowed(updateDoc(doc(jo.db, `notes/${noteId}`), { title: 'Better idea', updatedAt: serverTimestamp() }));
    await denied(updateDoc(doc(mi.db, `notes/${noteId}`), { title: 'hacked', updatedAt: serverTimestamp() }));
    await denied(updateDoc(doc(co.db, `notes/${noteId}`), { title: 'hacked', updatedAt: serverTimestamp() }));
  });
  test('notes cannot be locked or given extra fields', async () => {
    await denied(updateDoc(doc(jo.db, `notes/${noteId}`), { locked: true, updatedAt: serverTimestamp() }));
    await denied(setDoc(doc(collection(jo.db, 'notes')), newNote('u-jo', { private: true })));
  });
  test('the author cannot be changed', () => denied(updateDoc(doc(jo.db, `notes/${noteId}`), { createdBy: 'u-mi', updatedAt: serverTimestamp() })));
  test('other contributors cannot delete a note; managers can', async () => {
    await denied(deleteDoc(doc(mi.db, `notes/${noteId}`)));
    await allowed(deleteDoc(doc(co.db, `notes/${noteId}`)));
  });
  test('authors tag people in a note, up to 50; the tagged are notified once per note', async () => {
    const ref = doc(collection(jo.db, 'notes'));
    const tagged = { content: '<p><span data-type="mention" data-kind="user" data-id="u-mi" data-label="Mia">@Mia</span> look</p>', text: '@Mia look', mentions: ['u-mi'] };
    await allowed(setDoc(ref, newNote('u-jo', tagged)));
    await denied(updateDoc(ref, { mentions: Array.from({ length: 51 }, (_, i) => `u-${i}`), updatedAt: serverTimestamp() }));
    await denied(updateDoc(doc(mi.db, ref.path), { mentions: [], updatedAt: serverTimestamp() }));
    const n = await eventually(async () => (await adminDb.doc(`notifications/u-mi/items/note_${ref.id}`).get()).data(), 60000);
    assert.equal(n.type, 'mention');
    assert.equal(n.actorId, 'u-jo');
    assert.equal(n.link, `/notes/${ref.id}`);
    assert.match(n.context, /Notes$/);
    // Saving again (no one new tagged) doesn't notify anyone else; the author is never notified.
    await allowed(updateDoc(ref, { text: '@Mia look again', mentions: ['u-mi', 'u-jo'], updatedAt: serverTimestamp() }));
    await new Promise((r) => setTimeout(r, 3000));
    assert.equal((await adminDb.doc(`notifications/u-jo/items/note_${ref.id}`).get()).exists, false);
  });
});

describe('leave requests', () => {
  test('contributors cannot list leave requests', () => denied(getDocs(collection(jo.db, 'leaveRequests'))));
  test('a contributor can request to leave, but not approve it', async () => {
    await allowed(setDoc(doc(jo.db, 'leaveRequests/u-jo'), { uid: 'u-jo', status: 'pending', reason: '', createdAt: serverTimestamp() }));
    await denied(updateDoc(doc(jo.db, 'leaveRequests/u-jo'), { status: 'approved' }));
    await allowed(deleteDoc(doc(jo.db, 'leaveRequests/u-jo')));
  });
  test('owners can read leave requests', () => allowed(getDocs(collection(ow.db, 'leaveRequests'))));
});

describe('custom projects', () => {
  test('managers create custom projects with chosen sections', () =>
    allowed(addDoc(collection(co.db, 'projects'), { type: 'custom', name: 'Custom', members: [], features: { tasks: true, library: false, chat: true }, createdBy: 'u-co', createdAt: serverTimestamp() })));
  test('sections must be known ones', () =>
    denied(addDoc(collection(co.db, 'projects'), { type: 'custom', name: 'Bad', members: [], features: { admin: true }, createdBy: 'u-co' })));
  test('managers choose an icon and a color; only #rrggbb colors', async () => {
    const proj = doc(co.db, 'projects/p-site');
    const base = { name: 'Studio Website', members: ['u-mi'] };
    await allowed(updateDoc(proj, { ...base, icon: 'rocket', color: '#3b82f6' }));
    await allowed(updateDoc(proj, { ...base, icon: '', color: '' }));
    await denied(updateDoc(proj, { ...base, color: 'red; background: url(x)' }));
    await denied(updateDoc(proj, { ...base, icon: 'x'.repeat(41) }));
    await denied(updateDoc(doc(mi.db, 'projects/p-site'), { ...base, color: '#000000' }));
  });
  test('unknown project types are refused', () => denied(addDoc(collection(co.db, 'projects'), { type: 'secret', name: 'x', members: [], createdBy: 'u-co' })));
});

describe('task fields written by the server', () => {
  test('nobody can attach a fake GitHub issue to a task', async () => {
    await denied(addDoc(collection(co.db, 'projects/p-obby/tasks'), { title: 'x', status: 'todo', assignees: [], createdBy: 'u-co', github: { number: 1 } }));
    await denied(updateDoc(doc(co.db, 'projects/p-obby/tasks/t-3'), { github: { number: 1, repo: 'a/b' } }));
  });
  test('clients cannot set autoDone, only clear it', async () => {
    await denied(updateDoc(doc(co.db, 'projects/p-obby/tasks/t-3'), { autoDone: { from: 'todo', itemId: 'x' } }));
    await allowed(updateDoc(doc(jo.db, 'projects/p-obby/tasks/t-0'), { status: 'inprogress', updatedAt: serverTimestamp(), completedAt: null, autoDone: deleteField() }));
  });
});

describe('mentions, direct messages and notifications', () => {
  test('messages may carry a list of mentioned users', () =>
    allowed(addDoc(collection(jo.db, 'projects/p-obby/messages'), { text: '@Tyler Okafor hi', authorId: 'u-jo', createdAt: serverTimestamp(), mentions: ['u-ty'] })));
  test('only the two people in a conversation can read and write it', async () => {
    await allowed(addDoc(collection(jo.db, 'dms/u-jo_u-mi/messages'), { text: 'hey', authorId: 'u-jo', createdAt: serverTimestamp() }));
    await allowed(getDocs(collection(mi.db, 'dms/u-jo_u-mi/messages')));
    await denied(getDocs(collection(ty.db, 'dms/u-jo_u-mi/messages')));
    await denied(addDoc(collection(ty.db, 'dms/u-jo_u-mi/messages'), { text: 'x', authorId: 'u-ty', createdAt: serverTimestamp() }));
  });
  test('a mention notifies the tagged person, who alone can read it', async () => {
    await addDoc(collection(co.db, 'projects/p-obby/tasks/t-0/comments'), { text: '@Jordan Blake please check', authorId: 'u-co', createdAt: serverTimestamp(), mentions: ['u-jo'] });
    const n = await eventually(async () => (await adminDb.collection('notifications/u-jo/items').where('type', '==', 'mention').get()).docs[0]);
    assert.equal(n.data().actorId, 'u-co');
    assert.equal(n.data().link, '/projects/p-obby/tasks/t-0');
    await allowed(getDocs(collection(jo.db, 'notifications/u-jo/items')));
    await denied(getDocs(collection(mi.db, 'notifications/u-jo/items')));
    await allowed(updateDoc(doc(jo.db, `notifications/u-jo/items/${n.id}`), { read: true }));
    await denied(updateDoc(doc(jo.db, `notifications/u-jo/items/${n.id}`), { text: 'forged' }));
    await denied(setDoc(doc(jo.db, 'notifications/u-mi/items/fake'), { type: 'mention', read: false }));
  });
  test('mentioning someone outside the project does not notify them', async () => {
    await addDoc(collection(jo.db, 'projects/p-shorts/messages'), { text: '@Tyler Okafor', authorId: 'u-jo', createdAt: serverTimestamp(), mentions: ['u-ty'] });
    await sleep(2500);
    const snap = await adminDb.collection('notifications/u-ty/items').get();
    assert.ok(snap.docs.every((d) => d.data().link !== '/projects/p-shorts/chat'));
  });
  test('a direct message notifies the other person', async () => {
    await addDoc(collection(mi.db, 'dms/u-co_u-mi/messages'), { text: 'quick question', authorId: 'u-mi', createdAt: serverTimestamp() });
    const n = await eventually(async () => (await adminDb.doc('notifications/u-co/items/dm_u-co_u-mi').get()).data());
    assert.equal(n.type, 'dm');
    assert.equal(n.actorId, 'u-mi');
  });
  test('tracked tasks are private to their owner', async () => {
    await allowed(setDoc(doc(jo.db, 'userState/u-jo'), { tracked: ['p-obby/t-0'], updatedAt: serverTimestamp() }));
    await denied(getDoc(doc(mi.db, 'userState/u-jo')));
    await denied(setDoc(doc(mi.db, 'userState/u-jo'), { tracked: [] }));
  });
});

describe('posting a video completes its tasks', () => {
  test('posting moves linked tasks to Completed; unposting puts them back', async () => {
    await allowed(updateDoc(doc(jo.db, 'projects/p-shorts/items/i-2'), { title: 'Underwater kingdom', driveLink: 'https://drive.google.com/file/d/1FAKEfileid2abcdefghijk/view', posted: true, postedBy: 'u-jo', updatedAt: serverTimestamp() }));
    const done = await eventually(async () => {
      const t = (await adminDb.doc('projects/p-shorts/tasks/t-edit').get()).data();
      return t.status === 'done' && t;
    });
    assert.deepEqual(done.autoDone, { from: 'inprogress', itemId: 'i-2' });
    await allowed(updateDoc(doc(jo.db, 'projects/p-shorts/items/i-2'), { title: 'Underwater kingdom', driveLink: 'https://drive.google.com/file/d/1FAKEfileid2abcdefghijk/view', posted: false, postedBy: null, updatedAt: serverTimestamp() }));
    const back = await eventually(async () => {
      const t = (await adminDb.doc('projects/p-shorts/tasks/t-edit').get()).data();
      return t.status === 'inprogress' && t;
    });
    assert.equal(back.autoDone, undefined);
  });
});

describe('cloud functions', () => {
  test('contributors cannot remove users or delete projects', async () => {
    await denied(jo.call('removeUser', { uid: 'u-mi' }));
    await denied(jo.call('deleteProject', { projectId: 'p-site' }));
  });
  test('co-owners cannot remove owners or resolve leave requests', async () => {
    await denied(co.call('removeUser', { uid: 'u-owner' }));
    await denied(co.call('resolveLeaveRequest', { uid: 'u-ty', approve: true }));
  });
  test('membership cannot be verified with a fake GitHub token', () => denied(jo.call('verifyMembership', { accessToken: 'gho_not_a_real_token_value' })));
  test('media tokens are only issued to people in the project', async () => {
    await denied(ty.call('mediaTokens', { projectId: 'p-shorts', itemIds: ['i-1'] }));
    const { data } = await jo.call('mediaTokens', { projectId: 'p-shorts', itemIds: ['i-1', 'i-1/v-2'] });
    assert.ok(data.tokens['i-1']?.token, 'token for the latest version');
    assert.ok(data.tokens['i-1/v-2']?.token, 'token for an earlier version');
  });
  test('the media endpoint rejects missing and forged tokens', async () => {
    const url = `http://127.0.0.1:5001/${PROJECT}/${REGION}/media`;
    assert.equal((await fetch(url)).status, 403);
    const forged = Buffer.from(JSON.stringify({ f: 'anyFileId123', exp: 9999999999 })).toString('base64url');
    assert.equal((await fetch(`${url}?t=${forged}.c2lnbmF0dXJl`)).status, 403);
  });
  test('only managers can clear tasks, and only in projects they can open', async () => {
    await denied(jo.call('clearTasks', { projectId: 'p-shorts', taskIds: ['t-thumb'] }));
    await allowed(co.call('clearTasks', { projectId: 'p-shorts', taskIds: ['t-thumb'] }));
    assert.equal((await adminDb.doc('projects/p-shorts/tasks/t-thumb').get()).exists, false);
  });
  test('Drive folders are only listed for people in the project', async () => {
    await assert.rejects(ty.call('listDriveFolder', { projectId: 'p-shorts' }), (e) => /permission-denied/.test(e.code));
    await assert.rejects(jo.call('listDriveFolder', { projectId: 'p-shorts' }), (e) => /failed-precondition/.test(e.code)); // no folder linked
  });
  test('commits are only listed for project members with a linked repository', async () => {
    await assert.rejects(ty.call('listRepoCommits', { projectId: 'p-shorts' }), (e) => /permission-denied/.test(e.code));
    await assert.rejects(jo.call('listRepoCommits', { projectId: 'p-shorts' }), (e) => /failed-precondition/.test(e.code)); // no repository
    await assert.rejects(jo.call('getRepoCommit', { projectId: 'p-shorts', sha: 'not a sha' }), (e) => /invalid-argument/.test(e.code));
    await assert.rejects(jo.call('listRepoCommits', { projectId: 'p-shorts', branch: '../x' }), (e) => /failed-precondition|invalid-argument/.test(e.code));
  });
  test('Actions are only for project members with a linked repository, with checked arguments', async () => {
    await assert.rejects(ty.call('listActions', { projectId: 'p-shorts' }), (e) => /permission-denied/.test(e.code));
    await assert.rejects(ty.call('runWorkflow', { projectId: 'p-shorts', workflowId: 1, ref: 'main' }), (e) => /permission-denied/.test(e.code));
    await assert.rejects(jo.call('listActions', { projectId: 'p-shorts' }), (e) => /failed-precondition/.test(e.code)); // no repository
    await assert.rejects(jo.call('listActions', { projectId: 'p-shorts', status: 'nope' }), (e) => /invalid-argument/.test(e.code));
    await assert.rejects(jo.call('runWorkflow', { projectId: 'p-shorts', workflowId: 1, ref: '../main' }), (e) => /invalid-argument/.test(e.code));
    await assert.rejects(jo.call('runWorkflow', { projectId: 'p-shorts', workflowId: 1, ref: 'main', inputs: { 'bad key!': 'x' } }), (e) => /invalid-argument/.test(e.code));
    await assert.rejects(jo.call('controlWorkflowRun', { projectId: 'p-shorts', runId: 5, action: 'delete' }), (e) => /invalid-argument/.test(e.code));
    await assert.rejects(jo.call('getJobLog', { projectId: 'p-shorts', jobId: -1 }), (e) => /invalid-argument/.test(e.code));
  });
  test('Drive uploads are for project members, into a linked folder, videos and images only', async () => {
    const file = { name: 'clip.mp4', mimeType: 'video/mp4', size: 1000 };
    await assert.rejects(ty.call('startDriveUpload', { projectId: 'p-shorts', ...file }), (e) => /permission-denied/.test(e.code));
    await assert.rejects(jo.call('startDriveUpload', { projectId: 'p-shorts', ...file }), (e) => /failed-precondition/.test(e.code)); // no folder linked
    await assert.rejects(jo.call('startDriveUpload', { projectId: 'p-shorts', ...file, mimeType: 'application/x-msdownload' }), (e) => /invalid-argument/.test(e.code));
    await assert.rejects(jo.call('startDriveUpload', { projectId: 'p-shorts', ...file, size: 6 * 1024 ** 3 }), (e) => /invalid-argument/.test(e.code));
    await assert.rejects(jo.call('uploadDriveChunk', { uploadId: 'nope', offset: 0, data: 'AAAA' }), (e) => /not-found/.test(e.code));
    // Upload sessions are server-only.
    await denied(getDocs(collection(jo.db, 'driveUploads')));
  });
  test('running Actions are only listed for project members', () =>
    assert.rejects(ty.call('runningActions', { projectId: 'p-shorts' }), (e) => /permission-denied/.test(e.code)));
  test('only managers can run the GitHub sync check', () => denied(jo.call('githubSyncStatus', { projectId: 'p-obby' })));
  test('the GitHub webhook rejects unsigned requests', async () => {
    const res = await fetch(`http://127.0.0.1:5001/${PROJECT}/${REGION}/githubWebhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-github-event': 'issues' }, body: '{}' });
    assert.ok([401, 503].includes(res.status), `status ${res.status}`);
  });
  test('owners can approve a leave request, which removes access', async () => {
    await allowed(ow.call('resolveLeaveRequest', { uid: 'u-ty', approve: true }));
    const profile = (await adminDb.doc('users/u-ty').get()).data();
    assert.equal(profile.removed, true);
    const obby = (await adminDb.doc('projects/p-obby').get()).data();
    assert.ok(!obby.members.includes('u-ty'), 'removed from project members');
    const fresh = await as('u-ty'); // new sign-in: the member claim is gone
    await denied(getDocs(collection(fresh.db, 'users')));
  });
  test('owners can delete a project with everything in it', async () => {
    await allowed(ow.call('deleteProject', { projectId: 'p-obby' }));
    assert.equal((await adminDb.collection('projects/p-obby/tasks').get()).size, 0);
  });
});
