import path from 'node:path';
import fs from 'node:fs';
import { app, BrowserWindow, Tray, Menu, shell, nativeImage, dialog, session } from 'electron';
import { createAppServer } from '../server.mjs';

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

let mainWindow = null;
let tray = null;
let localServer = null;
let serverUrl = '';
let dataDir = '';
let isQuitting = false;
let shownTrayHint = false;

function getIconPath() {
  const icoPath = path.join(app.getAppPath(), 'electron', 'icon.ico');
  const pngPath = path.join(app.getAppPath(), 'electron', 'icon.png');
  return fs.existsSync(pngPath) ? pngPath : icoPath;
}

function isSafeExternalUrl(raw) {
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 980,
    minHeight: 620,
    title: '游戏活动排期 · 多游戏实时活动日历',
    backgroundColor: '#111317',
    icon: getIconPath(),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (serverUrl && url.startsWith(serverUrl)) return;
    if (isSafeExternalUrl(url)) {
      event.preventDefault();
      shell.openExternal(url).catch(() => {});
    }
  });

  mainWindow.on('close', (event) => {
    if (!isQuitting && tray) {
      event.preventDefault();
      mainWindow.hide();
      if (!shownTrayHint && process.platform === 'win32') {
        shownTrayHint = true;
        try {
          tray.displayBalloon({
            title: '游戏活动排期',
            content: '已最小化到系统托盘，将继续后台刷新与到期提醒。右键托盘图标可退出。',
          });
        } catch {
          // ignore on unsupported builds
        }
      }
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.loadURL(serverUrl);
}

function buildTrayMenu() {
  const loginSettings = app.getLoginItemSettings();
  return Menu.buildFromTemplate([
    { label: '显示主界面', click: () => showMainWindow() },
    {
      label: '立即刷新活动',
      click: async () => {
        if (!serverUrl) return;
        try {
          await fetch(`${serverUrl}/api/refresh`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({}),
          });
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.reload();
          }
        } catch {
          // ignore transient network failure
        }
      },
    },
    { type: 'separator' },
    {
      label: '开机自动启动',
      type: 'checkbox',
      checked: Boolean(loginSettings.openAtLogin),
      click: (menuItem) => {
        app.setLoginItemSettings({ openAtLogin: menuItem.checked });
      },
    },
    {
      label: '打开数据目录',
      click: () => {
        if (dataDir) shell.openPath(dataDir);
      },
    },
    { type: 'separator' },
    {
      label: '退出程序',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
}

function createTray() {
  const icon = nativeImage.createFromPath(getIconPath());
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
  tray.setToolTip('游戏活动排期 · 多游戏实时活动日历');
  tray.setContextMenu(buildTrayMenu());
  tray.on('click', () => {
    if (mainWindow && mainWindow.isVisible() && mainWindow.isFocused()) {
      mainWindow.hide();
    } else {
      showMainWindow();
    }
  });
  tray.on('double-click', () => showMainWindow());
}

async function startLocalServer() {
  const publicDir = path.join(app.getAppPath(), 'public');
  dataDir = path.join(app.getPath('userData'), 'data');
  fs.mkdirSync(dataDir, { recursive: true });

  localServer = createAppServer({ publicDir, dataDir });
  await localServer.initScheduler();

  await new Promise((resolve, reject) => {
    localServer.once('error', reject);
    localServer.listen(0, '127.0.0.1', () => resolve());
  });

  const addr = localServer.address();
  serverUrl = `http://127.0.0.1:${addr.port}`;
}

app.on('second-instance', () => {
  showMainWindow();
});

app.on('before-quit', () => {
  isQuitting = true;
  if (localServer) {
    try {
      localServer.close();
    } catch {
      // ignore
    }
    localServer = null;
  }
});

app.on('window-all-closed', () => {
  if (isQuitting) {
    app.quit();
  }
});

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  app.setAppUserModelId('com.gameeventcalendar.app');

  // 自动放行本机页面的通知权限，使桌面提醒弹窗免手动授权
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    const reqUrl = webContents?.getURL() || '';
    if (permission === 'notifications' && reqUrl.startsWith('http://127.0.0.1')) {
      return callback(true);
    }
    callback(false);
  });

  try {
    await startLocalServer();
    createTray();
    createMainWindow();
  } catch (err) {
    dialog.showErrorBox('启动失败', `本地服务初始化失败：${err?.message || err}`);
    isQuitting = true;
    app.quit();
  }
});
