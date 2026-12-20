const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createIsolatedSession, createSignInWindow } = require('../electron/integrationSession.cjs');

test('isolated sessions deny permissions, devices, and downloads', () => {
  const isolated = new EventEmitter();
  isolated.setPermissionRequestHandler = (handler) => {
    handler(null, 'notifications', (allowed) => assert.equal(allowed, false));
  };
  isolated.setPermissionCheckHandler = (handler) => assert.equal(handler(), false);
  isolated.setDevicePermissionHandler = (handler) => assert.equal(handler(), false);
  const session = {
    fromPartition(partition) {
      assert.equal(partition, 'persist:example');
      return isolated;
    },
  };
  assert.equal(createIsolatedSession(session, 'persist:example'), isolated);
  let blocked = false;
  isolated.emit('will-download', { preventDefault: () => (blocked = true) });
  assert.equal(blocked, true);
});

test('sign-in windows are sandboxed, deny popups, and restrict navigation and redirects', () => {
  class BrowserWindow {
    constructor(options) {
      this.options = options;
      this.webContents = new EventEmitter();
      this.webContents.setWindowOpenHandler = (handler) => {
        this.popup = handler;
      };
    }
  }
  const session = {};
  const parent = {};
  for (const preventUnload of [false, true]) {
    const win = createSignInWindow({
      BrowserWindow,
      session,
      getWindow: () => parent,
      title: 'Sign in',
      origin: 'https://example.test',
      preventUnload,
    });
    assert.deepEqual(win.options, {
      title: 'Sign in',
      width: 900,
      height: 760,
      parent,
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
    assert.deepEqual(win.popup(), { action: 'deny' });
    for (const type of ['will-navigate', 'will-redirect']) {
      for (const target of [
        'https://other.test/',
        'https://example.test.evil.test/',
        'https://user:password@example.test/',
        'http://example.test/',
        'file:///secret',
        'invalid',
      ]) {
        let blocked = false;
        win.webContents.emit(type, { preventDefault: () => (blocked = true) }, target);
        assert.equal(blocked, true, `${type} must block ${target}`);
      }
      win.webContents.emit(
        type,
        { preventDefault: () => assert.fail('Same-origin navigation was blocked') },
        'https://example.test/login'
      );
    }
    let blockedUnload = false;
    win.webContents.emit('will-prevent-unload', { preventDefault: () => (blockedUnload = true) });
    assert.equal(blockedUnload, preventUnload);
  }
});
