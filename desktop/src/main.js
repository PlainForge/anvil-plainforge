// Windows desktop shell for Anvil Plainforge.
//
// The window loads the hosted web app rather than a bundled copy, so the desktop app
// is always on the latest deploy and GitHub sign-in runs on the authorized Firebase
// auth domain. To point it at another address, change APP_URL below or set the
// ANVIL_URL environment variable.
const { app, BrowserWindow, Menu, shell, screen } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const APP_URL = process.env.ANVIL_URL || 'https://anvil.plain-forge.com';
const APP_ORIGIN = new URL(APP_URL).origin;

// Older addresses of the app. The site redirects them to the main domain, and they
// are still treated as part of the app (never opened in the external browser).
const APP_HOSTS = new Set([
  new URL(APP_URL).host,
  'anvil.plain-forge.com',
  'app.plain-forge.com',
  'anvil-plainforge.web.app',
  'anvil-plainforge.firebaseapp.com',
]);
const BACKGROUND = '#0f0f11';

// Hosts GitHub sign-in needs to visit, including GitHub's "Continue with Google/Apple".
const AUTH_HOSTS = new Set([
  'github.com',
  'www.github.com',
  'accounts.google.com',
  'appleid.apple.com',
]);

let mainWindow = null;

// ---------- window size/position memory ----------
const stateFile = () => path.join(app.getPath('userData'), 'window-state.json');

function loadWindowState() {
  try {
    const state = JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
    // Ignore a saved position that is no longer on any connected monitor.
    const visible = screen.getAllDisplays().some(({ workArea: a }) =>
      state.x >= a.x - 50 && state.y >= a.y - 50 &&
      state.x < a.x + a.width - 100 && state.y < a.y + a.height - 100);
    return visible ? state : { width: state.width, height: state.height, maximized: state.maximized };
  } catch {
    return { width: 1280, height: 820 };
  }
}

function saveWindowState(win) {
  try {
    const bounds = win.getNormalBounds();
    fs.writeFileSync(stateFile(), JSON.stringify({ ...bounds, maximized: win.isMaximized() }));
  } catch {
    // Not worth failing over.
  }
}

// ---------- link handling ----------
const isAppUrl = (url) => {
  try {
    const u = new URL(url);
    return u.origin === APP_ORIGIN || (u.protocol === 'https:' && APP_HOSTS.has(u.host));
  } catch {
    return false;
  }
};

const isAuthUrl = (url) => {
  if (url === 'about:blank' || url === '') return true;
  try {
    const u = new URL(url);
    // Firebase's sign-in handler, on any of the app's domains.
    if (isAppUrl(url) && u.pathname.startsWith('/__/auth/')) return true;
    return AUTH_HOSTS.has(u.hostname);
  } catch {
    return false;
  }
};

const openExternal = (url) => {
  if (/^(https?|mailto):/i.test(url)) shell.openExternal(url);
};

function wireLinks(win) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    // Sign-in popup: open as a real child window so it can report back to the app.
    if (isAuthUrl(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 720,
          parent: win,
          autoHideMenuBar: true,
          backgroundColor: '#ffffff',
        },
      };
    }
    // App page opened in a new tab: show it in the main window instead.
    if (isAppUrl(url)) {
      win.loadURL(url);
      return { action: 'deny' };
    }
    // Everything else (GitHub issues, YouTube, docs...) goes to the default browser.
    openExternal(url);
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    if (isAppUrl(url) || isAuthUrl(url)) return;
    event.preventDefault();
    openExternal(url);
  });
}

// ---------- offline handling ----------
function showOffline(win, failedUrl) {
  const target = isAppUrl(failedUrl) ? failedUrl : APP_URL;
  win.loadFile(path.join(__dirname, 'offline.html'), { query: { url: target } });
}

// ---------- window ----------
function createWindow() {
  const state = loadWindowState();
  const win = new BrowserWindow({
    x: state.x,
    y: state.y,
    width: state.width || 1280,
    height: state.height || 820,
    minWidth: 380,
    minHeight: 500,
    title: 'Anvil Plainforge',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    backgroundColor: BACKGROUND,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: true,
    },
  });
  mainWindow = win;

  if (state.maximized) win.maximize();
  // Show once the first paint is ready, with fallbacks so a slow or failed load
  // never leaves the window hidden.
  const reveal = () => { if (!win.isDestroyed() && !win.isVisible()) win.show(); };
  win.once('ready-to-show', reveal);
  win.webContents.once('did-finish-load', reveal);
  setTimeout(reveal, 4000);
  win.on('close', () => saveWindowState(win));
  win.on('closed', () => { mainWindow = null; });

  wireLinks(win);

  win.webContents.on('did-fail-load', (_e, code, _desc, url, isMainFrame) => {
    // -3 is an aborted load (e.g. a redirect), not a real failure.
    if (isMainFrame && code !== -3) showOffline(win, url);
  });

  // If the page's process dies, reload instead of leaving a blank window.
  win.webContents.on('render-process-gone', (_e, details) => {
    if (details.reason !== 'clean-exit') win.webContents.reload();
  });

  win.loadURL(APP_URL);
  return win;
}

// Hidden menu that still provides the usual keyboard shortcuts.
function buildMenu() {
  const template = [
    {
      label: 'App',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'Navigate',
      submenu: [
        {
          label: 'Back',
          accelerator: 'Alt+Left',
          click: () => mainWindow?.webContents.navigationHistory.goBack(),
        },
        {
          label: 'Forward',
          accelerator: 'Alt+Right',
          click: () => mainWindow?.webContents.navigationHistory.goForward(),
        },
        {
          label: 'Home',
          accelerator: 'Alt+Home',
          click: () => mainWindow?.loadURL(APP_URL),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------- app lifecycle ----------
// Only one copy runs; launching it again focuses the existing window.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  // Needed for Windows notifications to show the app's name and icon.
  app.setAppUserModelId('com.plainforge.anvil');

  app.whenReady().then(() => {
    buildMenu();
    createWindow();
  });

  app.on('window-all-closed', () => app.quit());
}
