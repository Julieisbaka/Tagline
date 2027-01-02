const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('api', {
  platform: process.platform,
  editText: (action) => ipcRenderer.invoke('app:editText', action),
  spellcheck: {
    replace: (suggestion) => ipcRenderer.invoke('spellcheck:replace', suggestion),
    listWords: () => ipcRenderer.invoke('spellcheck:listWords'),
    addWord: (word) => ipcRenderer.invoke('spellcheck:addWord', word),
    removeWord: (word) => ipcRenderer.invoke('spellcheck:removeWord', word),
    onContext: (callback) => {
      const listener = (_event, info) => callback(info);
      ipcRenderer.on('spellcheck:context', listener);
      return () => ipcRenderer.removeListener('spellcheck:context', listener);
    },
  },
  clipboardWrite: (text) => ipcRenderer.invoke('app:clipboardWrite', text),
  clipboardRead: () => ipcRenderer.invoke('app:clipboardRead'),
  systemLanguages: (() => {
    try {
      const arg = process.argv.find((a) => a.startsWith('--tagline-languages='));
      return arg ? JSON.parse(decodeURIComponent(arg.split('=')[1])) : [];
    } catch {
      return [];
    }
  })(),
  getInstallationInfo: () => ipcRenderer.invoke('app:installation'),
  getConfigRecovery: () => ipcRenderer.invoke('config:getRecovery'),
  checkForUpdates: () => ipcRenderer.invoke('app:checkUpdates'),
  getUpdateState: () => ipcRenderer.invoke('app:getUpdateState'),
  downloadUpdate: () => ipcRenderer.invoke('app:downloadUpdate'),
  installUpdate: () => ipcRenderer.invoke('app:installUpdate'),
  autoUpdate: () => ipcRenderer.invoke('app:autoUpdate'),
  getAutoUpdateEnabled: () => ipcRenderer.invoke('app:getAutoUpdate'),
  setAutoUpdateEnabled: (enabled) => ipcRenderer.invoke('app:setAutoUpdate', enabled),
  onUpdateState: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('app:updateState', listener);
    return () => ipcRenderer.removeListener('app:updateState', listener);
  },
  openProjectPage: (page) => ipcRenderer.invoke('app:openProjectPage', page),
  openMicrophoneSettings: () => ipcRenderer.invoke('app:openMicrophoneSettings'),
  uninstallApp: (removeProfile) => ipcRenderer.invoke('app:uninstall', removeProfile),
  googleDocs: {
    status: () => ipcRenderer.invoke('googleDocs:status'),
    connect: () => ipcRenderer.invoke('googleDocs:connect'),
    cancelConnect: () => ipcRenderer.invoke('googleDocs:cancelConnect'),
    save: (endpoint, secret, connectionId) =>
      ipcRenderer.invoke('googleDocs:save', endpoint, secret, connectionId),
    disconnect: (connectionId) => ipcRenderer.invoke('googleDocs:disconnect', connectionId),
    reset: () => ipcRenderer.invoke('googleDocs:reset'),
    pickDocument: (connectionId) => ipcRenderer.invoke('googleDocs:pickDocument', connectionId),
    readDocument: (connectionId, documentId) =>
      ipcRenderer.invoke('googleDocs:readDocument', connectionId, documentId),
    sendNote: (document) => ipcRenderer.invoke('googleDocs:sendNote', document),
    uploadFile: (connectionId) => ipcRenderer.invoke('googleDocs:uploadFile', connectionId),
    saveScript: () => ipcRenderer.invoke('googleDocs:saveScript'),
    openSetup: () => ipcRenderer.invoke('googleDocs:openSetup'),
    openDocument: (url, accountEmail) =>
      ipcRenderer.invoke('googleDocs:openDocument', url, accountEmail),
  },
  tabroom: {
    status: () => ipcRenderer.invoke('tabroom:status'),
    login: () => ipcRenderer.invoke('tabroom:login'),
    logout: () => ipcRenderer.invoke('tabroom:logout'),
    load: (tournament) => ipcRenderer.invoke('tabroom:load', tournament),
    page: (id, index) => ipcRenderer.invoke('tabroom:page', id, index),
    records: (id, kind, index, query) =>
      ipcRenderer.invoke('tabroom:records', id, kind, index, query),
    openJson: (source) => ipcRenderer.invoke('tabroom:openJson', source),
    snapshotRecordsForJson: (token, kind, index, query) =>
      ipcRenderer.invoke('tabroom:snapshotRecordsForJson', token, kind, index, query),
    download: (id) => ipcRenderer.invoke('tabroom:download', id),
  },
  openCaselist: {
    writePasswordStatus: () => ipcRenderer.invoke('opencaselist:writePasswordStatus'),
    verifyWritePassword: (password) =>
      ipcRenderer.invoke('opencaselist:verifyWritePassword', password),
    configureWritePassword: (enabled, password, currentPassword) =>
      ipcRenderer.invoke('opencaselist:configureWritePassword', enabled, password, currentPassword),
    status: () => ipcRenderer.invoke('opencaselist:status'),
    login: () => ipcRenderer.invoke('opencaselist:login'),
    logout: () => ipcRenderer.invoke('opencaselist:logout'),
    list: (kind, selection, options) =>
      ipcRenderer.invoke('opencaselist:list', kind, selection, options),
    search: (caselist, query, options) =>
      ipcRenderer.invoke('opencaselist:search', caselist, query, options),
    resolveTabroomTeam: (caselist, team, options) =>
      ipcRenderer.invoke('opencaselist:resolveTabroomTeam', caselist, team, options),
    write: (action, selection, value, options) =>
      ipcRenderer.invoke('opencaselist:write', action, selection, value, options),
    upload: (selection, value, options) =>
      ipcRenderer.invoke('opencaselist:upload', selection, value, options),
    download: (remotePath, options) =>
      ipcRenderer.invoke('opencaselist:download', remotePath, options),
  },
  onPrepareClose: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('app:prepareClose', listener);
    ipcRenderer.send('app:saveHandlerReady', true);
    return () => {
      ipcRenderer.removeListener('app:prepareClose', listener);
      ipcRenderer.send('app:saveHandlerReady', false);
    };
  },
  closeReady: (success) => ipcRenderer.send('app:closeReady', success),
  openWebsite: (url, bounds, options) => ipcRenderer.invoke('browser:open', url, bounds, options),
  resizeWebsite: (bounds) => ipcRenderer.invoke('browser:bounds', bounds),
  onWebsiteResize: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('browser:resize', listener);
    return () => ipcRenderer.removeListener('browser:resize', listener);
  },
  closeWebsite: () => ipcRenderer.invoke('browser:close'),
  websiteAction: (action, url) => ipcRenderer.invoke('browser:action', action, url),
  onWebsiteLink: (callback) => {
    const listener = (_event, url) => callback(url);
    ipcRenderer.on('browser:link', listener);
    return () => ipcRenderer.removeListener('browser:link', listener);
  },
  onWebsiteState: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('browser:state', listener);
    return () => ipcRenderer.removeListener('browser:state', listener);
  },
  cancelNetworkOperation: (operationId) => ipcRenderer.invoke('network:cancel', operationId),
  onNetworkProgress: (callback) => {
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on('network:progress', listener);
    return () => ipcRenderer.removeListener('network:progress', listener);
  },
  extractCitation: (url, options) => ipcRenderer.invoke('citation:extract', url, options),
  sourceCitationMetadata: (url, options) =>
    ipcRenderer.invoke('citation:sourceMetadata', url, options),
  checkEvidenceLinks: (urls, options) => ipcRenderer.invoke('evidence:checkLinks', urls, options),
  fetchQuoteSource: (url, options) => ipcRenderer.invoke('evidence:quoteSource', url, options),
  setKeybindings: (overrides) => ipcRenderer.invoke('keybindings:set', overrides),
  nextFlowFile: () => ipcRenderer.invoke('flow:pending'),
  openFlowFile: (file) => ipcRenderer.invoke('flow:open', file),
  onFlowAvailable: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('flow:available', listener);
    return () => ipcRenderer.removeListener('flow:available', listener);
  },
  nextUri: () => ipcRenderer.invoke('uri:pending'),
  onUriAvailable: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('uri:available', listener);
    return () => ipcRenderer.removeListener('uri:available', listener);
  },
  onMenuCommand: (callback) => {
    const listener = (_e, command) => callback(command);
    ipcRenderer.on('menu:command', listener);
    return () => ipcRenderer.removeListener('menu:command', listener);
  },
  listExtensions: () => ipcRenderer.invoke('extensions:list'),
  loadExtension: (id) => ipcRenderer.invoke('extensions:load', id),
  extensionNetworkFetch: (id, url, options) =>
    ipcRenderer.invoke('extensions:networkFetch', id, url, options),
  extensionNetworkFetchToFile: (id, url, destination, options) =>
    ipcRenderer.invoke('extensions:networkFetchToFile', id, url, destination, options),
  extensionOAuthAuthorize: (id, url, options) =>
    ipcRenderer.invoke('extensions:oauthAuthorize', id, url, options),
  extensionOAuthCancel: (id) => ipcRenderer.invoke('extensions:oauthCancel', id),
  extensionChooseVaultPath: (id, kind) =>
    ipcRenderer.invoke('extensions:chooseVaultPath', id, kind),
  extensionReadFile: (id, relPath, encoding) =>
    ipcRenderer.invoke('extensions:readFile', id, relPath, encoding),
  extensionStagedSnapshot: (id) => ipcRenderer.invoke('extensions:stagedSnapshot', id),
  extensionChooseFile: (id, options) => ipcRenderer.invoke('extensions:chooseFile', id, options),
  extensionSaveFile: (id, options, content) =>
    ipcRenderer.invoke('extensions:saveFile', id, options, content),
  extensionApplyStagedChanges: (id, request) =>
    ipcRenderer.invoke('extensions:applyStagedChanges', id, request),
  extensionSecret: (id, action, key, value) =>
    ipcRenderer.invoke('extensions:secret', id, action, key, value),
  extensionStorage: (id, action, key, value) =>
    ipcRenderer.invoke('extensions:storage', id, action, key, value),
  clearExtensionSecrets: (id) => ipcRenderer.invoke('extensions:clearSecrets', id),
  completeExtensionInstall: (id, token) =>
    ipcRenderer.invoke('extensions:completeInstall', id, token),
  setExtensionEnabled: (id, enabled, reviewToken, options) =>
    ipcRenderer.invoke('extensions:setEnabled', id, enabled, reviewToken, options),
  setExtensionPermissions: (id, permissions, reviewToken) =>
    ipcRenderer.invoke('extensions:setPermissions', id, permissions, reviewToken),
  uninstallExtension: (id) => ipcRenderer.invoke('extensions:uninstall', id),
  openExtensionsFolder: () => ipcRenderer.invoke('extensions:openFolder'),
  pathForFile: (file) => webUtils.getPathForFile(file),
  installExtensionFolder: (source) => ipcRenderer.invoke('extensions:installFolder', source),
  chooseExtensionFolder: () => ipcRenderer.invoke('extensions:chooseAndInstall'),
  listExtensionRegistry: (refresh) => ipcRenderer.invoke('extensions:registryList', refresh),
  installRegistryExtension: (url, id) => ipcRenderer.invoke('extensions:registryInstall', url, id),
  mcp: {
    status: () => ipcRenderer.invoke('mcp:status'),
    configure: (options) => ipcRenderer.invoke('mcp:configure', options),
    background: () => ipcRenderer.invoke('mcp:background'),
    regenerateToken: () => ipcRenderer.invoke('mcp:regenerateToken'),
  },
  onVaultChanged: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('mcp:vaultChanged', listener);
    return () => ipcRenderer.removeListener('mcp:vaultChanged', listener);
  },
  onMcpOpen: (callback) => {
    const listener = (_event, rel) => callback(rel);
    ipcRenderer.on('mcp:open', listener);
    return () => ipcRenderer.removeListener('mcp:open', listener);
  },
  getCustomizationLimits: () => ipcRenderer.invoke('customization:get'),
  exportExtensionSettings: (id, values) =>
    ipcRenderer.invoke('extensions:exportSettings', id, values),
  setCustomizationLimits: (limits) => ipcRenderer.invoke('customization:set', limits),
  readFont: () => ipcRenderer.invoke('fonts:read'),
  importFont: () => ipcRenderer.invoke('fonts:import'),
  activateFont: () => ipcRenderer.invoke('fonts:activate'),
  readTimerSound: () => ipcRenderer.invoke('timerSound:read'),
  importTimerSound: () => ipcRenderer.invoke('timerSound:import'),
  clearTimerSound: () => ipcRenderer.invoke('timerSound:clear'),
  setFloatingTimer: (state) => ipcRenderer.send('timer:overlay', state),
  setModelAutoload: (enabled) => ipcRenderer.invoke('embeddings:autoload', enabled),
  getLowResourceMode: () => ipcRenderer.invoke('embeddings:lowResource:get'),
  setLowResourceMode: (enabled) => ipcRenderer.invoke('embeddings:lowResource:set', enabled),
  getLastVault: () => ipcRenderer.invoke('vault:getLast'),
  chooseVault: () => ipcRenderer.invoke('vault:choose'),
  listRecentVaults: () => ipcRenderer.invoke('vault:listRecent'),
  openRecentVault: (root) => ipcRenderer.invoke('vault:openRecent', root),
  forgetRecentVault: (root) => ipcRenderer.invoke('vault:forgetRecent', root),
  revealRecentVault: (root) => ipcRenderer.invoke('vault:revealRecent', root),
  cleanupVaultMigrationBackups: (root) => ipcRenderer.invoke('vault:cleanupMigrationBackups', root),
  readPins: () => ipcRenderer.invoke('vault:readPins'),
  writePins: (pins) => ipcRenderer.invoke('vault:writePins', pins),
  createSampleVault: () => ipcRenderer.invoke('vault:createSample'),
  list: () => ipcRenderer.invoke('fs:list'),
  readSnapshot: () => ipcRenderer.invoke('fs:snapshot'),
  readAll: () => ipcRenderer.invoke('fs:readAll'),
  read: (p) => ipcRenderer.invoke('fs:read', p),
  write: (p, c, retention, canvasMode) =>
    ipcRenderer.invoke('fs:write', p, c, retention, canvasMode),
  create: (p, c, expectedRoot) => ipcRenderer.invoke('fs:create', p, c, expectedRoot),
  writeGuarded: (p, expected, content, retention, root) =>
    ipcRenderer.invoke('fs:writeGuarded', p, expected, content, retention, root),
  mkdir: (p) => ipcRenderer.invoke('fs:mkdir', p),
  rename: (a, b) => ipcRenderer.invoke('fs:rename', a, b),
  remove: (p) => ipcRenderer.invoke('fs:delete', p),
  reveal: (p) => ipcRenderer.invoke('shell:reveal', p),
  listHistory: (p) => ipcRenderer.invoke('history:list', p),
  readHistory: (p, id) => ipcRenderer.invoke('history:read', p, id),
  latestWorkingHistory: (p) => ipcRenderer.invoke('history:latest-working', p),
  importReadingSamples: () => ipcRenderer.invoke('documents:readingSamples'),
  saveTheme: (theme) => ipcRenderer.invoke('themes:save', theme),
  embeddingStatus: () => ipcRenderer.invoke('embeddings:status'),
  saveHfToken: (token) => ipcRenderer.invoke('embeddings:token', token),
  downloadEmbeddingModel: () => ipcRenderer.invoke('embeddings:download'),
  embeddingCacheSize: () => ipcRenderer.invoke('embeddings:cacheSize'),
  manageEmbeddingModel: (remove) => ipcRenderer.invoke('embeddings:manage', remove),
  semanticSearch: (request) => ipcRenderer.invoke('embeddings:search', request),
  nliStatus: () => ipcRenderer.invoke('nli:status'),
  setNliRepo: (repo) => ipcRenderer.invoke('nli:setRepo', repo),
  chooseNliFolder: () => ipcRenderer.invoke('nli:chooseFolder'),
  loadNliModel: () => ipcRenderer.invoke('nli:load'),
  unloadNliModel: () => ipcRenderer.invoke('nli:unload'),
  nliCacheSize: () => ipcRenderer.invoke('nli:cacheSize'),
  removeNliCache: () => ipcRenderer.invoke('nli:removeCache'),
  analyzeHypotheses: (request) => ipcRenderer.invoke('nli:analyze', request),
  summaryStatus: () => ipcRenderer.invoke('summary:status'),
  loadSummaryModel: () => ipcRenderer.invoke('summary:load'),
  summaryCacheSize: () => ipcRenderer.invoke('summary:cacheSize'),
  manageSummaryModel: (remove) => ipcRenderer.invoke('summary:manage', remove),
  summarizeDocument: (content) => ipcRenderer.invoke('summary:run', content),
});
