function createIsolatedSession(session, partition) {
  const isolated = session.fromPartition(partition);
  isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  isolated.setPermissionCheckHandler(() => false);
  isolated.setDevicePermissionHandler(() => false);
  isolated.on('will-download', (event) => event.preventDefault());
  return isolated;
}

function createSignInWindow({
  BrowserWindow,
  session,
  getWindow,
  title,
  origin,
  preventUnload = false,
  width = 900,
  height = 760,
}) {
  const win = new BrowserWindow({
    title,
    width: width,
    height: height,
    parent: getWindow(),
    modal: true,
    autoHideMenuBar: true,
    webPreferences: {
      session,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
  });
  const guard = (event, target) => {
    let allowed = false;
    try {
      const url = new URL(target);
      allowed = url.origin === origin && !url.username && !url.password;
    } catch {
      // Invalid navigation targets are blocked.
    }
    if (!allowed) {
      event.preventDefault();
    }
  };
  win.webContents.on('will-navigate', guard);
  win.webContents.on('will-redirect', guard);
  if (preventUnload) {
    win.webContents.on('will-prevent-unload', (event) => event.preventDefault());
  }
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  return win;
}

module.exports = { createIsolatedSession, createSignInWindow };
