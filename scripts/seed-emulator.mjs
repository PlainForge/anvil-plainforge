// Seeds the local Firebase emulators with sample users, projects, items, tasks and chat.
// Usage (emulators running):  node scripts/seed-emulator.mjs
// Then, in the browser console of the dev app (VITE_USE_EMULATORS=true):
//   await __apfDevSignIn('<token printed below>')
import { createRequire } from 'node:module';

process.env.FIRESTORE_EMULATOR_HOST ??= '127.0.0.1:8080';
process.env.FIREBASE_AUTH_EMULATOR_HOST ??= '127.0.0.1:9099';

const require = createRequire(new URL('../functions/package.json', import.meta.url));
const { initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');

const projectId = process.env.GCLOUD_PROJECT || process.argv[2] || 'demo-anvil-plainforge';
initializeApp({ projectId });
const auth = getAuth();
const db = getFirestore();

const ago = (mins) => Timestamp.fromMillis(Date.now() - mins * 60_000);

const users = [
  { uid: 'u-owner', displayName: 'Alex Rivera', githubLogin: 'alex-rivera', role: 'owner', online: true, lastActive: ago(0) },
  { uid: 'u-co', displayName: 'Sam Chen', githubLogin: 'samchen', role: 'coowner', online: true, lastActive: ago(1) },
  { uid: 'u-jo', displayName: 'Jordan Blake', githubLogin: 'jblake', role: 'contributor', online: true, lastActive: ago(0) },
  { uid: 'u-mi', displayName: 'Mia Santos', githubLogin: 'mia-s', role: 'contributor', online: false, lastActive: ago(240) },
  { uid: 'u-ty', displayName: 'Tyler Okafor', githubLogin: 'tokafor', role: 'contributor', online: false, lastActive: ago(3000) },
];

for (const u of users) {
  try {
    await auth.createUser({ uid: u.uid, displayName: u.displayName });
  } catch {
    /* exists */
  }
  await auth.setCustomUserClaims(u.uid, { member: true });
  await db.doc(`users/${u.uid}`).set({ ...u, photoURL: null, removed: false, createdAt: ago(10000) });
}

const projects = [
  { id: 'p-shorts', type: 'content', name: 'AI Shorts', description: 'Short-form AI videos for YouTube Shorts and TikTok. Upload renders to the shared Drive folder first.', members: ['u-jo', 'u-mi'] },
  { id: 'p-obby', type: 'roblox', name: 'Sky Obby Tycoon', description: 'Obby + tycoon hybrid. Target: public beta by end of month.', link: 'https://www.roblox.com/games/123456789', members: ['u-jo', 'u-ty'] },
  { id: 'p-site', type: 'webapp', name: 'Studio Website', description: 'Marketing site for the studio.', link: 'https://example.com', repo: 'https://github.com/example/site', members: ['u-mi'] },
  { id: 'p-brand', type: 'custom', name: 'Brand Kit', description: 'Logos, colors and launch planning.', features: { tasks: true, library: true, chat: false }, members: ['u-jo'] },
];
for (const p of projects) {
  const { id, ...data } = p;
  await db.doc(`projects/${id}`).set({ ...data, createdBy: 'u-owner', createdAt: ago(9000), updatedAt: ago(100) });
}

const items = [
  { title: 'Neon city flythrough', platform: 'youtube', posted: true, postedDate: '2026-11-28', postedBy: 'u-jo', createdBy: 'u-jo', kind: 'video', prompt: 'Cinematic drone flythrough of a neon cyberpunk city at night, rain, reflections, 4k' },
  { title: 'Cat astronaut', platform: 'tiktok', posted: true, postedDate: '2026-12-01', postedBy: 'u-mi', createdBy: 'u-mi', kind: 'video', prompt: 'A fluffy orange cat in a tiny astronaut suit floating in the ISS' },
  { title: 'Underwater kingdom', platform: 'tiktok', posted: false, createdBy: 'u-jo', kind: 'video', prompt: '' },
  { title: 'Cozy cabin thumbnail', platform: 'instagram', posted: false, createdBy: 'u-mi', kind: 'image', prompt: 'Cozy cabin in snowy woods, warm window light, watercolor' },
  { title: 'Desert time-lapse', platform: 'youtube', posted: false, createdBy: 'u-co', kind: 'video', prompt: 'Time-lapse of sand dunes shifting, golden hour' },
];
for (const [i, it] of items.entries()) {
  await db.doc(`projects/p-shorts/items/i-${i}`).set({
    driveLink: `https://drive.google.com/file/d/1FAKEfileid${i}abcdefghijk/view`,
    postUrl: '',
    postedDate: null,
    postedBy: null,
    ...it,
    createdAt: ago(600 - i * 100),
    updatedAt: ago(10),
  });
}

// "Cat astronaut" has three versions: the item is v3, v1 and v2 are archived.
await db.doc('projects/p-shorts/items/i-1').update({
  driveLink: 'https://drive.google.com/file/d/1FAKEfileidV3abcdefghijk/view',
  prompt: 'Final cut: slower zoom, added star field and a helmet reflection.',
  version: 3,
  versionBy: 'u-jo',
  versionAt: ago(40),
});
for (const [n, by, mins, prompt] of [
  [1, 'u-mi', 500, 'A fluffy orange cat in a tiny astronaut suit floating in the ISS'],
  [2, 'u-mi', 200, 'Same prompt, 9:16 crop and brighter lighting.'],
]) {
  await db.doc(`projects/p-shorts/items/i-1/versions/v-${n}`).set({
    number: n,
    driveLink: `https://drive.google.com/file/d/1FAKEfileidV${n}abcdefghijk/view`,
    prompt,
    createdBy: by,
    createdAt: ago(mins),
    archivedBy: 'u-jo',
    archivedAt: ago(mins - 10),
  });
}

const tasks = [
  { title: 'Build checkpoint system', status: 'inprogress', priority: 'high', assignees: ['u-jo'], dueDate: '2026-12-10', description: 'Save the last touched checkpoint per player and respawn there.' },
  { title: 'Design tycoon droppers', status: 'todo', priority: 'medium', assignees: ['u-ty'], description: 'Three tiers of droppers with upgrade path.' },
  { title: 'Leaderstats + DataStore', status: 'done', priority: 'high', assignees: ['u-jo'], description: '' },
  { title: 'Lobby music', status: 'todo', priority: 'low', assignees: [], description: '' },
  { title: 'Fix kill bricks on stage 12', status: 'todo', priority: 'urgent', assignees: ['u-jo', 'u-ty'], dueDate: '2026-12-02', description: 'Players fall through.' },
];
for (const [i, t] of tasks.entries()) {
  await db.doc(`projects/p-obby/tasks/t-${i}`).set({ ...t, dueDate: t.dueDate ?? null, createdBy: 'u-co', createdAt: ago(500 - i * 50), updatedAt: ago(5), completedAt: t.status === 'done' ? ago(60) : null });
}

// Content-project tasks that link library items (posting an item completes them).
await db.doc('projects/p-shorts/tasks/t-edit').set({ title: 'Edit underwater kingdom', status: 'inprogress', priority: 'high', assignees: ['u-jo'], items: ['i-2'], dueDate: '2026-12-12', description: '', createdBy: 'u-co', createdAt: ago(300), updatedAt: ago(5), completedAt: null });
await db.doc('projects/p-shorts/tasks/t-thumb').set({ title: 'Cabin thumbnail variants', status: 'todo', priority: 'medium', assignees: ['u-mi'], items: ['i-3'], dueDate: null, description: '', createdBy: 'u-co', createdAt: ago(200), updatedAt: ago(5), completedAt: null });

const chat = [
  ['u-co', 'Morning! Beta build goes out Friday.', 180],
  ['u-jo', 'Checkpoints are almost done, pushing tonight.', 175],
  ['u-jo', 'Also found the stage 12 bug, will look after.', 174],
  ['u-ty', 'Droppers mockups are in the drive 👍', 60],
  ['u-owner', 'Great work everyone.', 5],
];
for (const [i, [authorId, text, mins]] of chat.entries()) {
  await db.doc(`projects/p-obby/messages/m-${i}`).set({ authorId, text, createdAt: ago(mins) });
}
await db.doc('projects/p-obby/tasks/t-0/comments/c-0').set({ authorId: 'u-co', text: 'Remember to handle teleport pads too.', createdAt: ago(30) });
await db.doc('leaveRequests/u-ty').set({ uid: 'u-ty', status: 'pending', reason: 'Moving on to school projects, thanks all!', createdAt: ago(90) });

for (const u of users) console.log(`${u.role.padEnd(12)} ${u.displayName.padEnd(14)} ${await auth.createCustomToken(u.uid)}`);
process.exit(0);
