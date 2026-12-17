# Anvil Plainforge

Project hub for the organization. Built with React (Vite) and Firebase. Sign-in is GitHub only, and only members of the GitHub organization can get in.

- **Projects:** Content (a library of AI videos and images), Roblox game, Web application (each with a task board), and Custom projects that switch their library, task board and group chat on or off
- **Per project:** a group chat. Every video, image and task has its own discussion thread.
- **Overview** (the landing page): a calendar of every task with a due date, tracked tasks, notifications, and who's online
- **Mentions and direct messages:** tag people with `@name` in any chat; message anyone from their profile. Both show up as notifications.
- **Task links:** every task has a 5-digit ID (`#10001`), unique across projects; tasks from GitHub keep their issue number instead. Type `#` in any chat to link a task (in direct messages, GitHub tasks are written `repo#12`). Clicking the link shows the task's details.
- **Task board:** select tasks to move or delete them together. Owners and co-owners can clear tasks in bulk (by column, by age, or all).
- **Automation:** marking a video or image as posted completes the tasks that link it (and un-posting puts them back). A linked GitHub repository's issues become tasks and stay in sync.
- **Commits:** projects with a linked repository have a Commits tab: the repository's history by branch, with each commit's title, description, author, changed files and a link to it on GitHub.
- **Actions:** projects with a linked repository have an Actions tab: the repository's GitHub Actions runs grouped by workflow, live progress of running jobs and steps, job logs, and running, re-running or cancelling workflows.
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

- Homepage URL: `https://anvil.plain-forge.com`
- Authorization callback URL: `https://anvil.plain-forge.com/__/auth/handler`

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
   - Homepage URL: `https://anvil.plain-forge.com`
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

## GitHub issue sync

A project with a linked repository gets a task for every issue. Closing the issue completes the task; completing the task closes the issue. Reopening either reopens the other. Issue assignees whose GitHub login matches a member are assigned to the task.

**In progress** comes from the **Status** column of a GitHub Projects board (issues themselves are only open or closed). Moving an open issue to *In Progress* (or back to *Todo*, *Backlog*, …) on the board moves its task, and moving a task in the app moves the issue on every board it is on (to *Todo*, *In Progress* or *Done*). Column names containing "progress", "doing" or "review" count as In progress. Completed always follows the issue being closed.

It uses the same GitHub App as the repository dropdown, with two more settings. In *Organization settings → Developer settings → GitHub Apps → your app*:

1. **Permissions → Repository permissions → Issues:** Read and write. Then accept the new permission under *Organization settings → GitHub Apps → Configure*.
2. **Webhook:** check *Active*.
   - Webhook URL: `https://us-central1-anvil-plainforge.cloudfunctions.net/githubWebhook`
   - Webhook secret: a long random string (for example from `openssl rand -hex 32`).
3. **Subscribe to events:** check **Issues**.
4. For In progress sync: **Permissions → Organization permissions → Projects:** Read and write (accept it under *Configure* as above), and under **Subscribe to events** check **Projects v2 item**.
5. Store the same secret for the functions **before the next deploy**. The deploy fails while it's missing.

   ```bash
   npx firebase functions:secrets:set GITHUB_WEBHOOK_SECRET
   ```

When a repository is linked to a project, its open issues are imported once, with their board status. *Project settings → Import open issues* does that again on demand and also re-syncs To do / In progress of existing tasks. *Check sync* there lists any missing App setting.

## Commits tab

Projects with a linked repository show a **Commits** tab next to Tasks. It reads the history live from GitHub through the same App: pick a branch, search, and expand a commit for its changed files and line counts. Every commit links to GitHub. It needs one more permission:

- **Permissions → Repository permissions → Contents:** Read-only. Accept it under *Organization settings → GitHub Apps → Configure*. *Check sync* in project settings shows whether it's granted.

## Actions tab

Projects with a linked repository also show an **Actions** tab with the repository's GitHub Actions:

- **Left:** runs grouped by workflow (each group collapses), with search and filters by workflow and status. Running workflows are marked live.
- **Right:** the focused run, with its trigger, branch, commit, duration, jobs and their steps, and artifacts. A run that starts takes the right side by itself, and updates every few seconds while it runs. Finished jobs show their log.
- **Run workflow** starts any workflow that has a `workflow_dispatch` trigger, on a chosen branch, with the workflow's inputs. Runs can also be re-run (all jobs or only the failed ones) or cancelled. Any member of the project can do this. GitHub shows the App as the actor, and Anvil shows who started the run.

It needs one more App permission:

- **Permissions → Repository permissions → Actions:** Read and write (read-only is enough to watch runs). Accept it under *Organization settings → GitHub Apps → Configure*. Reading the inputs of a workflow uses the **Contents** permission from the Commits tab.

## Google Drive folder (content library)

In a content project (or a custom project with a library), *Project settings → Google Drive folder* takes a link to a shared folder. "Add video" and "Add version" then have **Choose from folder**: a browser of that folder and its subfolders inside the app. **Upload in Drive** opens the folder to upload, and the list refreshes when you come back. The folder must be shared with the functions' service account as Viewer, as for in-app playback (see below).

"Add video" also has **Upload**: pick a video or image (up to 5 GB) on the device, and the functions upload it into the linked folder in 4 MiB chunks, then fill in the link. The button is hidden when no folder is linked. Uploading needs more than playback:

- The folder must be in a **shared drive**. A service account has no storage of its own, so it can't create files in someone's My Drive.
- Add the service account `<PROJECT_NUMBER>-compute@developer.gserviceaccount.com` to that shared drive (or the folder) as **Contributor** or higher. Viewer is not enough.

If either is missing, the upload fails with a message that says which one.

## Project look and hover card

Owners, co-owners and project managers can pick a project's icon and color in *Project settings → Details*. The color tints the project's row in the navigation bar and its icon everywhere in the app.

Hovering a project in the navigation bar shows its To do / In progress / Completed counts, GitHub Actions runs that are running now, unread notifications, and how many members are online. Projects with unread notifications also get a bell badge. The Members list shows the owners and co-owners, who are in every project, above the contributors.

## Likes and dislikes

Everyone in a content project can like or dislike an item, once per version: the buttons on an item's page vote on the version being viewed. Votes are stored in `items/{id}/votes/v<version>_<uid>`, and the `onItemVote` function keeps each version's totals on the item (`stats.<version>`), which the library cards (current version) and the versions list show. Clients can't write `stats`.

## Tags in notes

In a note, type `@` to tag a person or a project and `#` to tag a task. Tagged people get a notification (one per note, from `onNoteWritten`). Readers click a tag to open it; the author Ctrl/⌘-clicks, as with links. Hovering any tag (in notes or chats) for a second shows a card about the person, task or project.

## Always on the latest version

Every build writes `/version.json`. When the app is opened or comes back to the foreground (iOS home-screen apps resume from memory instead of reloading), it checks that file and reloads if a newer build has been deployed.

## Installing on a phone

- **iOS:** open the site in Safari, then *Share → Add to Home Screen*. It runs full-screen. Sign-in uses a redirect in this mode, which is why the auth domain must be the domain the app is served from.
- **Android:** Chrome menu → *Install app*.

## Windows desktop app

`desktop/` is an Electron app that opens the hosted web app in its own window. Its installer is built with electron-builder. It loads the live site, so every web deploy reaches desktop users without a reinstall. You only need to rebuild the installer to change the desktop shell itself.

```bash
cd desktop
npm install
npm start             # run it locally
npm run dist          # build release/Anvil-Plainforge-Setup-<version>.exe
npm run dist:portable # optional single .exe that runs without installing
```

- **Installer:** lets the user choose the install folder, and adds Start menu and desktop shortcuts. The app appears under *Apps → Installed apps* for uninstalling.
- **Address:** `https://anvil.plain-forge.com`. To change it, edit `APP_URL` in `desktop/src/main.js` or set the `ANVIL_URL` environment variable. It must be the same domain as `VITE_FIREBASE_AUTH_DOMAIN`. The older domains are still treated as part of the app.
- **Sign-in:** GitHub sign-in happens inside the main window, with a redirect instead of a popup.
- **Links:** links outside the app open in the default browser.
- **Window behaviour:** the window remembers its size and position. A second launch focuses the window that's already open.
- **Offline:** an offline screen retries automatically.
- **Signing:** the installer isn't code-signed, so Windows SmartScreen shows *Windows protected your PC* → *More info* → *Run anyway* the first time. To remove the warning, sign it with a code-signing certificate. electron-builder reads `CSC_LINK` and `CSC_KEY_PASSWORD`.
- **Releases:** bump `version` in `desktop/package.json` for each new installer.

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
functions/index.js          Cloud Functions: membership, users, projects, repositories, media, Drive folders,
                            GitHub issue sync, clearing tasks, notifications (mentions and direct messages)
firestore.rules             Role-based security rules
scripts/seed-emulator.mjs   Sample data for the emulators
src/context/                Auth, data (users/projects/presence), theme, toasts
src/components/             Sidebar, Chat, modals, shared UI
src/views/                  Login, project, content library, task board, details, user, settings
```
