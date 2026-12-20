const { createMcpHttpServer } = require('./mcp/transport.cjs');
const { ToolError } = require('./mcp/vault.cjs');
const crypto = require('node:crypto');
const { createMcpService } = require('./mcp/service.cjs');

// A minimal Model Contehandling and logging for the MCP server.xt Protocol server (Streamable HTTP, JSON responses) that lets agents work
// with the open vault. It listens on loopback only, requires a bearer token, and is off by default.
const DEFAULT_PORT = 38419;

function normalizeConfig(value) {
  const config = value && typeof value === 'object' ? value : {};
  return {
    enabled: config.enabled === true,
    keepRunning: config.keepRunning === true,
    allowWrites: config.allowWrites === true,
    allowModels: config.allowModels === true,
    port:
      Number.isInteger(config.port) && config.port >= 1024 && config.port <= 65535
        ? config.port
        : DEFAULT_PORT,
    encryptedToken: typeof config.encryptedToken === 'string' ? config.encryptedToken : '',
  };
}

function registerMcp({
  app,
  ipcMain,
  safeStorage,
  getWindow,
  getVaultRoot,
  readConfig,
  writeConfig,
  ...operations
}) {
  const config = () => normalizeConfig(readConfig().mcp);
  let token = '';
  let loadedCiphertext = '';
  let saveQueue = Promise.resolve();
  const save = (patch, regenerate = false) => {
    const task = saveQueue
      .catch(() => {})
      .then(async () => {
        const raw = readConfig().mcp || {};
        const current = normalizeConfig(raw);
        const next = { ...current, ...patch };
        let nextToken = token;
        if (!(await safeStorage?.isAsyncEncryptionAvailable())) {
          throw new Error('MCP requires operating system encryption to store its bearer token.');
        }
        if (
          !regenerate &&
          Object.hasOwn(raw, 'encryptedToken') &&
          (typeof raw.encryptedToken !== 'string' || !raw.encryptedToken)
        ) {
          throw new Error('MCP bearer token could not be decrypted.');
        }
        if (!regenerate && current.encryptedToken) {
          if (current.encryptedToken !== loadedCiphertext || !nextToken) {
            try {
              nextToken = (
                await safeStorage.decryptStringAsync(Buffer.from(current.encryptedToken, 'base64'))
              ).result;
              if (typeof nextToken !== 'string' || nextToken.length < 32) {
                throw new Error('Invalid token');
              }
            } catch {
              throw new Error('MCP bearer token could not be decrypted.');
            }
          }
        } else {
          nextToken =
            !regenerate && typeof raw.token === 'string' && raw.token.length >= 32
              ? raw.token
              : crypto.randomBytes(32).toString('hex');
          next.encryptedToken = (await safeStorage.encryptStringAsync(nextToken)).toString(
            'base64'
          );
        }
        await writeConfig({ mcp: next });
        token = nextToken;
        loadedCiphertext = next.encryptedToken;
        return next;
      });
    saveQueue = task;
    return task;
  };
  const send = (channel, ...args) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send(channel, ...args);
    }
  };
  const service = createMcpService({
    getVaultRoot,
    resolveInVault: operations.resolveInVault,
    getAllowWrites: () => config().allowWrites,
    getAllowModels: () => config().allowModels,
    version: app.getVersion(),
    notifyChanged: () => send('mcp:vaultChanged'),
    openNote: (rel) => {
      const win = getWindow();
      if (!win || win.isDestroyed()) {
        throw new ToolError(
          'Cannot open a note while the Tagline window is closed. Reopen the app first.'
        );
      }
      send('mcp:open', rel);
    },
    ...operations,
  });
  const server = createMcpHttpServer({ service, getToken: () => token });
  let error = '';
  let storageError = false;

  async function apply() {
    await server.close();
    error = '';
    storageError = false;
    const raw = readConfig().mcp || {};
    if (!config().enabled && !raw.token) {
      return;
    }
    let current;
    try {
      current = await save({});
    } catch (err) {
      error = err.message;
      storageError = true;
      return;
    }
    if (!current.enabled) {
      return;
    }
    try {
      await server.listen(current.port);
    } catch (listenError) {
      error =
        listenError.code === 'EADDRINUSE'
          ? `Port ${config().port} is already in use. Choose another port.`
          : listenError.message;
    }
  }
  const status = () => {
    const current = config();
    return {
      enabled: current.enabled,
      keepRunning: current.keepRunning,
      running: server.port > 0,
      port: current.port,
      url: `http://127.0.0.1:${current.port}/mcp`,
      token,
      allowWrites: current.allowWrites,
      allowModels: current.allowModels,
      vaultRoot: getVaultRoot(),
      error,
    };
  };
  const authorize = (event) => {
    const win = getWindow();
    if (!win || event.sender !== win.webContents || event.senderFrame !== event.sender.mainFrame) {
      throw new Error('MCP settings are only available to the application.');
    }
  };

  const startup = apply();
  ipcMain.handle('mcp:status', async (event) => {
    authorize(event);
    await startup;
    try {
      await save({});
      if (storageError) {
        storageError = false;
        error = '';
        if (config().enabled && !server.port) {
          await apply();
        }
      }
    } catch (err) {
      error = err.message;
      storageError = true;
    }
    return status();
  });
  ipcMain.handle('mcp:configure', async (event, options) => {
    authorize(event);
    await startup;
    const patch = {};
    if (options?.enabled !== undefined) {
      if (typeof options.enabled !== 'boolean') {
        throw new Error('Invalid MCP setting.');
      }
      patch.enabled = options.enabled;
    }
    if (options?.allowWrites !== undefined) {
      if (typeof options.allowWrites !== 'boolean') {
        throw new Error('Invalid MCP setting.');
      }
      patch.allowWrites = options.allowWrites;
    }
    if (options?.allowModels !== undefined) {
      if (typeof options.allowModels !== 'boolean') {
        throw new Error('Invalid MCP setting.');
      }
      patch.allowModels = options.allowModels;
    }
    if (options?.keepRunning !== undefined) {
      if (typeof options.keepRunning !== 'boolean') {
        throw new Error('Invalid MCP setting.');
      }
      patch.keepRunning = options.keepRunning;
    }
    if (options?.port !== undefined) {
      if (!Number.isInteger(options.port) || options.port < 1024 || options.port > 65535) {
        throw new Error('Choose a port between 1024 and 65535.');
      }
      patch.port = options.port;
    }
    const previous = config();
    await save(patch);
    if (
      storageError ||
      (patch.enabled !== undefined && patch.enabled !== previous.enabled) ||
      (patch.port !== undefined && patch.port !== previous.port)
    ) {
      await apply();
    }
    return status();
  });
  ipcMain.handle('mcp:background', (event) => {
    authorize(event);
    if (!config().enabled || !config().keepRunning || !server.port || !getVaultRoot()) {
      throw new Error(
        'Open a vault and enable the running MCP server and background option first.'
      );
    }
    const win = getWindow();
    setImmediate(() => {
      if (!win.isDestroyed()) {
        win.close();
      }
    });
    return true;
  });
  ipcMain.handle('mcp:regenerateToken', async (event) => {
    authorize(event);
    await startup;
    await save({}, true);
    if (config().enabled && !server.port) {
      await apply();
    } else if (storageError) {
      error = '';
      storageError = false;
    }
    return status();
  });

  return {
    close: async () => {
      await startup;
      await server.close();
    },
    shouldKeepRunning: () =>
      config().enabled && config().keepRunning && server.port > 0 && !!getVaultRoot(),
  };
}

module.exports = {
  DEFAULT_PORT,
  createMcpService,
  createMcpHttpServer,
  normalizeConfig,
  registerMcp,
};
