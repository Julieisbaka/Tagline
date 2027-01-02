const GUARDED_IPC = Symbol('tagline.mainFrameIpc');

function createMainFrameIpc(ipcMain, assertMainFrameSender, action = 'Main frame access') {
  if (!ipcMain || typeof assertMainFrameSender !== 'function' || ipcMain[GUARDED_IPC]) {
    return ipcMain;
  }
  const guarded = {
    handle(channel, handler) {
      if (handler.constructor?.name === 'AsyncFunction') {
        return ipcMain.handle(channel, async (event, ...args) => {
          assertMainFrameSender(event, action);
          return handler(event, ...args);
        });
      }
      return ipcMain.handle(channel, (event, ...args) => {
        assertMainFrameSender(event, action);
        return handler(event, ...args);
      });
    },
  };
  Object.defineProperty(guarded, GUARDED_IPC, { value: true });
  return guarded;
}

module.exports = { createMainFrameIpc };
