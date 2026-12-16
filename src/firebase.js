import { initializeApp } from 'firebase/app';
import { getAuth, connectAuthEmulator } from 'firebase/auth';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  connectFirestoreEmulator,
} from 'firebase/firestore';
import { getFunctions, connectFunctionsEmulator, httpsCallable } from 'firebase/functions';

const env = import.meta.env;

// The auth domain should be the domain the app is served from (anvil.plain-forge.com, the only
// address of the app; index.html sends Firebase's built-in addresses there). Same-origin auth is what makes redirect sign-in work in iOS home-screen
// (standalone) mode with Safari's storage partitioning. It must also match the host of the
// GitHub OAuth App's callback URL: https://<authDomain>/__/auth/handler

const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || 'anvil.plain-forge.com',
  projectId: env.VITE_FIREBASE_PROJECT_ID || 'anvil-plainforge',
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: env.VITE_FIREBASE_APP_ID,
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
});
export const functions = getFunctions(app, env.VITE_FUNCTIONS_REGION || 'us-central1');

if (env.VITE_USE_EMULATORS === 'true') {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  connectFunctionsEmulator(functions, '127.0.0.1', 5001);
}

export const callables = {
  verifyMembership: httpsCallable(functions, 'verifyMembership'),
  removeUser: httpsCallable(functions, 'removeUser'),
  resolveLeaveRequest: httpsCallable(functions, 'resolveLeaveRequest'),
  deleteProject: httpsCallable(functions, 'deleteProject'),
  listOrgRepos: httpsCallable(functions, 'listOrgRepos'),
  mediaTokens: httpsCallable(functions, 'mediaTokens'),
  listDriveFolder: httpsCallable(functions, 'listDriveFolder'),
  startDriveUpload: httpsCallable(functions, 'startDriveUpload'),
  uploadDriveChunk: httpsCallable(functions, 'uploadDriveChunk', { timeout: 120000 }),
  cancelDriveUpload: httpsCallable(functions, 'cancelDriveUpload'),
  runningActions: httpsCallable(functions, 'runningActions'),
  clearTasks: httpsCallable(functions, 'clearTasks'),
  numberTasks: httpsCallable(functions, 'numberTasks'),
  syncRepoIssues: httpsCallable(functions, 'syncRepoIssues'),
  githubSyncStatus: httpsCallable(functions, 'githubSyncStatus'),
  listRepoCommits: httpsCallable(functions, 'listRepoCommits'),
  getRepoCommit: httpsCallable(functions, 'getRepoCommit'),
  listActions: httpsCallable(functions, 'listActions'),
  getWorkflowRun: httpsCallable(functions, 'getWorkflowRun'),
  getJobLog: httpsCallable(functions, 'getJobLog'),
  runWorkflow: httpsCallable(functions, 'runWorkflow'),
  controlWorkflowRun: httpsCallable(functions, 'controlWorkflowRun'),
};

const region = env.VITE_FUNCTIONS_REGION || 'us-central1';
/** HTTP endpoint of the `media` function that streams Drive files into the app. */
export const MEDIA_ENDPOINT =
  env.VITE_USE_EMULATORS === 'true'
    ? `http://127.0.0.1:5001/${firebaseConfig.projectId}/${region}/media`
    : `https://${region}-${firebaseConfig.projectId}.cloudfunctions.net/media`;

/** Service account the functions run as; Drive files must be readable by it. */
export const MEDIA_SERVICE_ACCOUNT = firebaseConfig.messagingSenderId
  ? `${firebaseConfig.messagingSenderId}-compute@developer.gserviceaccount.com`
  : null;

export const GITHUB_ORG = env.VITE_GITHUB_ORG || 'anvil-plainforge';
