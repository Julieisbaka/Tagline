const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

async function createViteTestServer() {
  const { createServer } = await import('vite');
  const react = (await import('@vitejs/plugin-react')).default;
  return createServer({
    configFile: false,
    plugins: [react()],
    server: { middlewareMode: true },
    logLevel: 'silent',
  });
}

function findElements(node, predicate, results = []) {
  if (!node || typeof node !== 'object') {
    return results;
  }
  if (Array.isArray(node)) {
    for (const child of node) {
      findElements(child, predicate, results);
    }
    return results;
  }
  if (predicate(node)) {
    results.push(node);
  }
  if (node.props && node.props.children !== undefined) {
    findElements(node.props.children, predicate, results);
  }
  return results;
}

test('ErrorBoundary helpers detect resetKeys changes and sanitize error summaries', async () => {
  const server = await createViteTestServer();
  try {
    const { haveResetKeysChanged, formatErrorSummary } = await server.ssrLoadModule(
      '/src/components/ErrorBoundary.jsx'
    );

    assert.equal(haveResetKeysChanged(['a', 1], ['a', 1]), false);
    assert.equal(haveResetKeysChanged([NaN], [NaN]), false);
    assert.equal(haveResetKeysChanged(['tab-1', 'a.tagdoc'], ['tab-2', 'a.tagdoc']), true);
    assert.equal(haveResetKeysChanged(['a'], ['a', 'b']), true);
    assert.equal(haveResetKeysChanged(undefined, undefined), false);

    assert.equal(
      formatErrorSummary(
        new Error('Unable to index backlinks\n    at Backlinks (RightPanel.jsx:33)')
      ),
      'Unable to index backlinks'
    );
    assert.equal(formatErrorSummary('  Plain error message  '), 'Plain error message');
    assert.equal(formatErrorSummary(null), '');
    const longMessage = 'x'.repeat(250);
    const truncated = formatErrorSummary(new Error(longMessage));
    assert.equal(truncated.length, 180);
    assert.ok(truncated.endsWith('…'));
  } finally {
    await server.close();
  }
});

test('ErrorBoundary catches errors, logs with region context, resets via Retry and resetKeys', async () => {
  const server = await createViteTestServer();
  try {
    const React = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { default: ErrorBoundary, ErrorFallback } = await server.ssrLoadModule(
      '/src/components/ErrorBoundary.jsx'
    );

    const logged = [];
    const originalError = console.error;
    console.error = (...args) => logged.push(args);

    let resetCount = 0;
    let closed = false;
    let reloadCalled = false;
    const child = React.createElement('div', { id: 'editor' }, 'Healthy editor');
    const props = {
      region: 'workspace',
      variant: 'workspace',
      resetKeys: ['tab-1', 'Aff/1AC.tagdoc'],
      onReset: () => {
        resetCount += 1;
      },
      onClose: () => {
        closed = true;
      },
      closeLabel: 'Close tab',
      onReload: () => {
        reloadCalled = true;
      },
      children: child,
    };

    try {
      const boundary = new ErrorBoundary(props);
      boundary.setState = (updater) => {
        const patch =
          typeof updater === 'function' ? updater(boundary.state, boundary.props) : updater;
        boundary.state = { ...boundary.state, ...patch };
      };

      // Healthy render returns children directly.
      assert.equal(boundary.render(), child);

      // Simulate React catching a render error.
      const boom = new Error('Corrupt node in document\n    at TagDocumentView (App.jsx:10)');
      boundary.state = { ...boundary.state, ...ErrorBoundary.getDerivedStateFromError(boom) };
      boundary.componentDidCatch(boom, { componentStack: '\n    in TagDocumentView' });

      assert.equal(logged.length, 1);
      assert.match(String(logged[0][0]), /\[workspace\]/);
      assert.equal(logged[0][1], boom);

      // Fallback renders localized role="alert" UI with Retry and Close tab, without Reload yet.
      const fallbackEl = boundary.render();
      assert.equal(fallbackEl.type, ErrorFallback);
      const html = renderToStaticMarkup(fallbackEl);
      assert.match(html, /role="alert"/);
      assert.match(html, /This document could not load/);
      assert.match(html, /Corrupt node in document/);
      assert.doesNotMatch(html, /at TagDocumentView/);
      assert.match(html, />Retry</);
      assert.match(html, />Close tab</);
      assert.doesNotMatch(html, />Reload</);
      assert.equal(reloadCalled, false);

      // Clicking Close tab invokes onClose.
      fallbackEl.props.onClose();
      assert.equal(closed, true);

      // Clicking Retry resets error state and restores children.
      fallbackEl.props.onRetry();
      assert.equal(boundary.state.error, null);
      assert.equal(resetCount, 1);
      assert.equal(boundary.render(), child);

      // If Retry fails again, Reload is offered as an explicit secondary button (still not auto-called).
      boundary.state = { ...boundary.state, ...ErrorBoundary.getDerivedStateFromError(boom) };
      const afterFailedRetryHtml = renderToStaticMarkup(boundary.render());
      assert.match(afterFailedRetryHtml, />Retry</);
      assert.match(afterFailedRetryHtml, />Reload</);
      assert.equal(reloadCalled, false);

      // Unchanged resetKeys do NOT clear the error.
      boundary.componentDidUpdate({ ...boundary.props, resetKeys: ['tab-1', 'Aff/1AC.tagdoc'] });
      assert.equal(boundary.state.error, boom);

      // Changing resetKeys (e.g. switching tabs) automatically clears error and resets retry state.
      const prevProps = boundary.props;
      boundary.props = { ...boundary.props, resetKeys: ['tab-2', 'Neg/DA.tagdoc'] };
      boundary.componentDidUpdate(prevProps);
      assert.equal(boundary.state.error, null);
      assert.equal(boundary.state.retryAttempted, false);
      assert.equal(resetCount, 2);
      assert.equal(boundary.render(), child);
    } finally {
      console.error = originalError;
    }
  } finally {
    await server.close();
  }
});

test('Deferred retries load() in place without reloading and renders a single ModalBackdrop', async () => {
  const server = await createViteTestServer();
  try {
    const React = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { deferred } = await server.ssrLoadModule('/src/components/Deferred.jsx');
    const { default: ErrorBoundary } = await server.ssrLoadModule(
      '/src/components/ErrorBoundary.jsx'
    );
    const { default: ModalBackdrop } = await server.ssrLoadModule(
      '/src/components/dialogs/ModalBackdrop.jsx'
    );

    let reloadCalled = false;
    const prevWindow = global.window;
    global.window = {
      ...(prevWindow || {}),
      api: { platform: 'linux' },
      location: {
        reload: () => {
          reloadCalled = true;
        },
      },
    };

    try {
      let attempts = 0;
      const LoadedDialog = ({ title }) => React.createElement('div', null, `Loaded: ${title}`);
      const load = () => {
        attempts += 1;
        if (attempts === 1) {
          return Promise.reject(new Error('Chunk fetch failed'));
        }
        return Promise.resolve({ default: LoadedDialog });
      };

      const DeferredModal = deferred(load, true);

      // Render Deferred component with a minimal hook harness so we can inspect the tree and trigger Retry.
      let stateSlots = [];
      let stateIndex = 0;
      let rerenderNeeded = false;
      const renderDeferred = (props) => {
        stateIndex = 0;
        // Use renderToStaticMarkup to verify loading state has single ModalBackdrop via element tree inspection.
        const origUseState = React.useState;
        const origUseSyncExternalStore = React.useSyncExternalStore;
        const dispatcher = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
        const prevDispatcher = dispatcher.H;
        dispatcher.H = {
          useState: (initial) => {
            const idx = stateIndex++;
            if (!(idx in stateSlots)) {
              stateSlots[idx] = typeof initial === 'function' ? initial() : initial;
            }
            const setState = (next) => {
              stateSlots[idx] = typeof next === 'function' ? next(stateSlots[idx]) : next;
              rerenderNeeded = true;
            };
            return [stateSlots[idx], setState];
          },
          useSyncExternalStore: (_sub, getSnapshot) => getSnapshot(),
          useEffect: () => {},
          useLayoutEffect: () => {},
          useRef: (v) => ({ current: v }),
        };
        try {
          return DeferredModal(props);
        } finally {
          dispatcher.H = prevDispatcher;
          void origUseState;
          void origUseSyncExternalStore;
        }
      };

      let closed = false;
      const tree = renderDeferred({
        title: 'Settings',
        onClose: () => {
          closed = true;
        },
      });

      // Outer wrapper is a single ModalBackdrop with className='deferred-dialog'.
      assert.equal(tree.type, ModalBackdrop);
      assert.equal(tree.props.className, 'deferred-dialog');

      const boundaryEl = tree.props.children;
      assert.equal(boundaryEl.type, ErrorBoundary);
      assert.equal(typeof boundaryEl.props.fallback, 'function');

      // Simulate first load() rejection and render the fallback returned by ErrorBoundary.
      await assert.rejects(() => load(), /Chunk fetch failed/);
      assert.equal(attempts, 1);

      let boundaryResetCount = 0;
      const fallbackTree = boundaryEl.props.fallback({
        error: new Error('Chunk fetch failed'),
        reset: () => {
          boundaryResetCount += 1;
        },
      });

      // Fallback must NOT nest another ModalBackdrop inside the outer ModalBackdrop.
      const nestedBackdrops = findElements(fallbackTree, (el) => el.type === ModalBackdrop);
      assert.equal(nestedBackdrops.length, 0);
      assert.equal(fallbackTree.type, 'div');
      assert.equal(fallbackTree.props.className, 'modal-backdrop');

      // Fallback markup renders alert, Retry button, Close button, and never Reload.
      const fallbackHtml = renderToStaticMarkup(fallbackTree);
      assert.match(fallbackHtml, /role="alert"/);
      assert.match(fallbackHtml, /Could not load this view: Chunk fetch failed/);
      assert.match(fallbackHtml, />Retry</);
      assert.match(fallbackHtml, />Close</);
      assert.doesNotMatch(fallbackHtml, />Reload</);

      // Clicking Retry resets boundary and increments attempt without calling window.location.reload().
      const buttons = findElements(fallbackTree, (el) => el.type === 'button');
      const retryButton = buttons.find((btn) => btn.props.children === 'Retry');
      const closeButton = buttons.find((btn) => btn.props.children === 'Close');
      assert.ok(retryButton);
      assert.ok(closeButton);

      retryButton.props.onClick();
      assert.equal(boundaryResetCount, 1);
      assert.equal(rerenderNeeded, true);
      assert.equal(reloadCalled, false);

      // Subsequent load() succeeds and resolves to LoadedDialog.
      const loadedModule = await load();
      assert.equal(attempts, 2);
      assert.equal(loadedModule.default, LoadedDialog);

      // Clicking Close invokes props.onClose.
      closeButton.props.onClick();
      assert.equal(closed, true);
    } finally {
      if (prevWindow === undefined) {
        delete global.window;
      } else {
        global.window = prevWindow;
      }
    }
  } finally {
    await server.close();
  }
});

test('App shell wires layered ErrorBoundary regions and Deferred avoids window.location.reload', () => {
  const root = path.join(__dirname, '..');
  const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

  const mainSrc = read('src/main.jsx');
  assert.match(mainSrc, /<ErrorBoundary[^>]*region='root'[^>]*showReload/);

  const layoutSrc = read('src/components/layout/AppLayout.jsx');
  assert.match(layoutSrc, /<ErrorBoundary[^>]*region='sidebar'/);
  assert.match(layoutSrc, /<ErrorBoundary[^>]*region='tab-bar'/);
  assert.match(layoutSrc, /<ErrorBoundary[^>]*region='workspace'/);
  assert.match(layoutSrc, /<ErrorBoundary[^>]*region='right-panel'/);
  assert.match(layoutSrc, /region=\{`extension-dialog:/);

  const rightPanelSrc = read('src/components/layout/RightPanel.jsx');
  assert.match(rightPanelSrc, /<ErrorBoundary[^>]*region=\{`right-panel:/);

  const extPanelSrc = read('src/components/layout/ExtensionPanelList.jsx');
  assert.match(extPanelSrc, /<ErrorBoundary[^>]*region=\{`extension-panel:/);

  const deferredSrc = read('src/components/Deferred.jsx');
  assert.doesNotMatch(deferredSrc, /window\.location\.reload/);
});
