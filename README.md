# Anvil Plainforge

Project hub for the organization. Built with React (Vite) and Firebase. Sign-in is GitHub only, and only members of the GitHub organization can get in.

- **Projects:** Content (a library of AI videos and images), Roblox game, Web application (each with a task board)
- **Per project:** a group chat. Every video, image and task has its own discussion thread.
- **Roles:** Owner, Co-Owner, Contributor
- **Members list:** shows who is online
- **Appearance:** light, dark, or device theme
- **Mobile:** works as a full-screen iOS/Android home-screen app

## How access works

1. The user signs in with GitHub through Firebase Auth. The app requests the `read:org` scope.
2. The app sends the GitHub access token to the `verifyMembership` Cloud Function. The function:
   - checks that the token belongs to the signed-in user,
   - asks GitHub whether that user is an **active** member of `GITHUB_ORG`,
   - creates the user's profile as a **Contributor** on first sign-in,
   - grants the `member` custom claim.
3. [`firestore.rules`](firestore.rules) requires the `member` claim **and** a profile that has not been removed for every read and write. Roles are enforced in the rules, not only in the UI.

| Role | How it's set | Can do |
| --- | --- | --- |
| Owner | Only in the Firestore console (`users/{uid}.role = "owner"`) | Everything. Promotes and demotes co-owners. Approves leave requests. |
| Co-Owner | By an owner, from a user's profile page | Create, edit and delete every project. Manage contributors (project access, removal). Moderate all chats. |
| Contributor | Automatically on first sign-in | Work in the projects they've been added to. Add videos and edit their own. Move tasks assigned to them. Chat and discuss. |

Removing a user (or approving their leave request) flags their profile as `removed`, takes them out of every project, and revokes their sessions. To restore them, an owner sets `removed: false` in the Firestore console.

## Setup

### 1. Firebase project

- The project id is `anvil-plainforge`. It needs the **Blaze** plan, because Cloud Functions call the GitHub API.
- Create **Firestore** (production mode).
- In **Authentication → Sign-in method**, enable **GitHub**. Leave this page open; you need the Client ID and secret from step 2.
- In **Project settings → Your apps**, add a **Web app** and copy its config.

### 2. GitHub OAuth App

Create the OAuth App under the **organization**: *Organization settings → Developer settings → OAuth Apps → New*.

- Homepage URL: `https://anvil-plainforge.web.app`
- Authorization callback URL: `https://anvil-plainforge.web.app/__/auth/handler`

Paste its Client ID and a new client secret into Firebase's GitHub provider.

> If the org has **third-party application access restrictions**, approve this OAuth App under *Organization settings → Third-party access*. Otherwise GitHub will hide membership from it and nobody can sign in.

### 3. Configure

```bash
cp .env.example .env.local      # fill in the web app config from step 1
```

Set your organization's login in [`functions/.env`](functions/.env):

```ini
GITHUB_ORG=your-org-login
```

Set the same value as `VITE_GITHUB_ORG` in `.env.local`. It only controls the text on the login screen.

### 4. Install and deploy

```bash
npm install
npm --prefix functions install
npx firebase login
npm run deploy                  # builds, then deploys hosting, rules and functions
```

### 5. Make yourself owner

Sign in once. Then, in the Firestore console, open `users/<your uid>` and set `role` to `owner`.

## Repository dropdown (GitHub App)

When creating or editing a Roblox game or Web application project, Owners and Co-Owners can pick a repository from the organization, including private ones. The `listOrgRepos` Cloud Function lists them through a GitHub App. The app has read-only access to repository **metadata only** (names, descriptions, visibility), not code. Until it's set up, the dropdown offers a plain URL field instead.

1. **Create the app.** Go to *Organization settings → Developer settings → GitHub Apps → New GitHub App*.
   - GitHub App name: e.g. `PlainForge Hub` (must be unique on GitHub)
   - Homepage URL: `https://anvil-plainforge.web.app`
   - **Webhook:** uncheck *Active*
   - **Repository permissions → Metadata:** Read-only (this is the default; leave every other permission at *No access*)
   - Where can this GitHub App be installed: *Only on this account*
2. **Note the App ID.** After creating the app, copy the **App ID** from its settings page into [`functions/.env`](functions/.env):

   ```ini
   GITHUB_APP_ID=1234567
   ```

3. **Generate a private key.** On the same page, click *Generate a private key*. A `.pem` file downloads. Store it as a Firebase secret, then delete the file:

   ```bash
   npx firebase functions:secrets:set GITHUB_APP_PRIVATE_KEY --data-file path/to/key.pem
   ```

4. **Install it.** Go to *Install App* in the left sidebar, choose the organization, then select **All repositories**.
5. **Deploy:** `npm run deploy`.

The list is cached for 5 minutes. The refresh button in the dropdown fetches it again.

## Local development

```bash
npm run dev                     # runs against the real Firebase project (popup sign-in works on localhost)
```

To develop against the emulators without touching real data:

```bash
firebase emulators:start --project demo-anvil-plainforge --only auth,firestore,functions
node scripts/seed-emulator.mjs  # sample users/projects; prints a sign-in token per user
VITE_USE_EMULATORS=true VITE_FIREBASE_PROJECT_ID=demo-anvil-plainforge VITE_FIREBASE_API_KEY=demo npm run dev
```

The emulators can't reach GitHub, so in the browser console sign in with a printed token: `await __apfDevSignIn('<token>')`. This hook only exists when `VITE_USE_EMULATORS=true`.

### Tests

```bash
npm test        # security tests: Firestore rules + Cloud Functions, in the emulators (needs Java 21+)
npm run check   # functions syntax check + production build + npm test (what CI runs)
```

`npm test` starts the emulators, seeds them with `scripts/seed-emulator.mjs` and runs `tests/*.test.mjs` with Node's built-in test runner. When you change `firestore.rules` or the functions' permission checks, add or adjust a test in `tests/security.test.mjs`.

## Continuous deployment

`.github/workflows/ci-deploy.yml` runs on GitHub Actions:

- **Pull requests into `main`:** the checks run (functions syntax, production build, security tests).
- **Pushes to `main`:** the same checks, and if they all pass, `npm run deploy` publishes hosting, Firestore rules/indexes and functions. A failing check means nothing is deployed.
- **Actions → Checks and deploy → Run workflow:** runs the same pipeline by hand.

Configuration used by CI lives in the repo and holds no secrets:

- `.env.production`: the Firebase web config (it ships in the public JavaScript anyway). Your local `.env.local` still takes precedence on your machine.
- `functions/.env.anvil-plainforge`: function settings for production. `functions/.env.demo-anvil-plainforge` holds the ones for the emulators and tests.

**One-time setup: give GitHub permission to deploy.**

1. In [Google Cloud → IAM → Service accounts](https://console.cloud.google.com/iam-admin/serviceaccounts?project=anvil-plainforge), create a service account such as `github-deploy`.
2. Grant it these roles on the project:
   - Firebase Admin
   - Cloud Functions Admin
   - Cloud Run Admin
   - Artifact Registry Administrator
   - Secret Manager Admin
   - Service Account User
   - Service Usage Consumer

   If a deploy fails naming a missing permission, add the role that grants it.
3. Open the service account → **Keys → Add key → JSON**. A key file downloads.
4. In the GitHub repo, go to **Settings → Environments → New environment**, name it `production`, and add an environment secret `FIREBASE_SERVICE_ACCOUNT` containing the whole JSON file. Then delete the downloaded file.
   - Optional: under that environment's **Deployment protection rules**, add required reviewers so each deploy waits for approval.
5. Recommended: in **Settings → Rules → Rulesets**, require pull requests and the **Build and test** check for `main`, so untested code can't reach production.

The deploy runs without `--force`. If a change removes a Cloud Function, the deploy stops instead of deleting it in production. Run `firebase deploy --only functions --force` yourself once you have confirmed the removal.

## Installing on a phone

- **iOS:** open the site in Safari, then *Share → Add to Home Screen*. It runs full-screen. Sign-in uses a redirect in this mode, which is why the auth domain must be the domain the app is served from.
- **Android:** Chrome menu → *Install app*.

## Google Drive links

Videos and images are links to files in the shared Google Drive.

### In-app playback

The app plays files itself (on phones too) by streaming them through the `media` Cloud Function:

1. `mediaTokens` checks that the caller can see the project, then signs a short-lived (6 h) token for each item's Drive file.
2. `media` checks the token and streams the file from Drive with the functions' service account. Range requests are supported, so videos can be seeked.

One-time setup:

- Enable the [Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com?project=anvil-plainforge) for the project.
- Make the files readable by the service account `<PROJECT_NUMBER>-compute@developer.gserviceaccount.com`. Either share the Drive folder with it as **Viewer**, or set the files to "anyone with the link".

If a file can't be streamed, desktop falls back to Drive's embedded player and phones get an "Open in Google Drive" button. Managers also see a hint that names the service account.

## Project layout

```text
functions/index.js          Cloud Functions: verifyMembership, removeUser, resolveLeaveRequest, deleteProject, listOrgRepos
firestore.rules             Role-based security rules
scripts/seed-emulator.mjs   Sample data for the emulators
src/context/                Auth, data (users/projects/presence), theme, toasts
src/components/             Sidebar, Chat, modals, shared UI
src/views/                  Login, project, content library, task board, details, user, settings
```
