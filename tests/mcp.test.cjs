const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { tagdoc, heading, paragraph, text } = require('./helpers/tagdoc.cjs');
const {
  createMcpHttpServer,
  createMcpService,
  normalizeConfig,
  registerMcp,
} = require('../electron/mcp.cjs');
const { registerExtensions } = require('../electron/extensions.cjs');
const { readVaultSnapshot } = require('../electron/vaultFiles.cjs');

async function withMcp(run, { allowWrites = true, getAllowModels, getLocalModels } = {}) {
  const vault = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-mcp-'));
  await fs.mkdir(path.join(vault, 'Case'), { recursive: true });
  await fs.writeFile(
    path.join(vault, 'Case', 'Plan.tagdoc'),
    tagdoc([heading('Plan'), paragraph('Text about Nuclear war'), heading('Solvency', 2)])
  );
  const events = [];
  const service = createMcpService({
    getVaultRoot: () => vault,
    getAllowWrites: () => allowWrites,
    getAllowModels,
    getLocalModels,
    writeNote: async (rel, prepare) => {
      const full = path.join(vault, rel);
      const { content, result } = await prepare(full);
      await fs.mkdir(path.dirname(full), { recursive: true });
      await fs.writeFile(full, content);
      return result;
    },
    renamePath: async (from, to) => {
      await fs.rename(path.join(vault, from), path.join(vault, to));
      return { ok: true, path: to };
    },
    trashItem: (full) => fs.rm(full, { recursive: true }),
    notifyChanged: () => events.push('changed'),
    openNote: (rel) => events.push(`open:${rel}`),
  });
  const server = createMcpHttpServer({ service, getToken: () => 'a'.repeat(32) });
  const port = await server.listen(0);
  const post = (body, headers = {}) =>
    fetch(`http://127.0.0.1:${port}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${'a'.repeat(32)}`,
        ...headers,
      },
      body: JSON.stringify(body),
    });
  let id = 0;
  const call = async (name, args) => {
    const response = await (
      await post({
        jsonrpc: '2.0',
        id: ++id,
        method: 'tools/call',
        params: { name, arguments: args },
      })
    ).json();
    return response.result;
  };
  try {
    await run({ vault, port, post, call, events });
  } finally {
    await server.close();
    await fs.rm(vault, { recursive: true, force: true });
  }
}

test('MCP server requires the bearer token and rejects browser origins', async () => {
  await withMcp(async ({ port, post }) => {
    const body = { jsonrpc: '2.0', id: 1, method: 'ping' };
    assert.equal((await post(body, { Authorization: 'Bearer wrong' })).status, 401);
    assert.equal((await post(body, { Origin: 'https://example.com' })).status, 403);
    const hostStatus = await new Promise((resolve, reject) => {
      const req = require('node:http').request(
        {
          host: '127.0.0.1',
          port,
          path: '/mcp',
          method: 'POST',
          headers: { Host: 'evil.example' },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        }
      );
      req.on('error', reject);
      req.end('{}');
    });
    assert.equal(hostStatus, 403);
    assert.equal((await fetch(`http://127.0.0.1:${port}/mcp`)).status, 401);
    assert.equal((await post(body)).status, 200);
    assert.equal((await post({ jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
  });
});

test('MCP initialize negotiates protocol and lists tools and resources', async () => {
  await withMcp(async ({ post }) => {
    const init = await (
      await post({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test' } },
      })
    ).json();
    assert.equal(init.result.protocolVersion, '2025-03-26');
    assert.equal(init.result.serverInfo.name, 'tagline');
    const tools = await (await post({ jsonrpc: '2.0', id: 2, method: 'tools/list' })).json();
    assert.ok(tools.result.tools.some((tool) => tool.name === 'write_note'));
    const resources = await (
      await post({ jsonrpc: '2.0', id: 3, method: 'resources/list' })
    ).json();
    const uri = resources.result.resources[0].uri;
    const read = await (
      await post({ jsonrpc: '2.0', id: 4, method: 'resources/read', params: { uri } })
    ).json();
    assert.match(read.result.contents[0].text, /Solvency/);
    const unknown = await (await post({ jsonrpc: '2.0', id: 5, method: 'nope' })).json();
    assert.equal(unknown.error.code, -32601);
  });
});

test('MCP excludes legacy notes from normal document operations', async () => {
  await withMcp(async ({ vault, post, call }) => {
    await fs.writeFile(path.join(vault, 'Old.md'), '#### LegacyOnly\nEvidence');
    const notes = JSON.parse((await call('list_notes', {})).content[0].text);
    assert.ok(!notes.notes.some((note) => note.path === 'Old.md'));
    const search = JSON.parse(
      (await call('search_notes', { query: 'LegacyOnly' })).content[0].text
    );
    assert.equal(search.count, 0);
    for (const [name, args] of [
      ['read_note', { path: 'Old.md' }],
      ['read_note', { path: 'Old' }],
      ['get_outline', { path: 'Old.md' }],
      ['list_cards', { path: 'Old.md' }],
      ['rename_path', { from: 'Old.md', to: 'Renamed' }],
      ['delete_path', { path: 'Old.md' }],
    ]) {
      assert.equal((await call(name, args)).isError, true, name);
    }
    assert.equal(
      await fs.readFile(path.join(vault, 'Old.md'), 'utf8'),
      '#### LegacyOnly\nEvidence'
    );
    const resources = await (
      await post({ jsonrpc: '2.0', id: 21, method: 'resources/list' })
    ).json();
    assert.ok(!resources.result.resources.some((item) => item.name === 'Old.md'));
    const read = await (
      await post({
        jsonrpc: '2.0',
        id: 22,
        method: 'resources/read',
        params: { uri: 'tagline://note/Old.md' },
      })
    ).json();
    assert.ok(read.error);
  });
});

test('filtered vault snapshots do not open excluded legacy files', async () => {
  await withMcp(async ({ vault }) => {
    const legacy = path.join(vault, 'Old.md');
    await fs.writeFile(legacy, 'legacy');
    const open = fs.open;
    let legacyOpened = false;
    fs.open = async (file, ...args) => {
      if (file === legacy) {
        legacyOpened = true;
      }
      return open(file, ...args);
    };
    try {
      const { contents } = await readVaultSnapshot(vault, { extensions: ['.tagdoc'] });
      assert.equal(legacyOpened, false);
      assert.ok(contents['Case/Plan.tagdoc']);
      assert.equal(contents['Old.md'], undefined);
    } finally {
      fs.open = open;
    }
  });
});

test('MCP tools read, search, write, rename and delete inside the vault', async () => {
  await withMcp(async ({ vault, call, events, post }) => {
    const read = await call('read_note', { path: 'Case/Plan' });
    assert.match(read.content[0].text, /Nuclear war/);
    const outline = JSON.parse(
      (await call('get_outline', { path: 'Case/Plan.tagdoc' })).content[0].text
    );
    assert.deepEqual(
      outline.headings.map((heading) => [heading.level, heading.text]),
      [
        [1, 'Plan'],
        [2, 'Solvency'],
      ]
    );
    assert.deepEqual(
      outline.headings.map((heading) => heading.nodePath),
      [[0], [2]]
    );
    const found = JSON.parse((await call('search_notes', { query: 'nuclear' })).content[0].text);
    assert.deepEqual(found.matches[0].nodePath, [1]);

    const newDocument = JSON.stringify({
      type: 'tagline-document',
      version: 1,
      metadata: { tags: ['aff'] },
      content: {
        type: 'doc',
        content: [
          { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'New' }] },
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'hello from a structured document' }],
          },
        ],
      },
    });
    assert.equal(
      (await call('write_note', { path: 'Case/New', content: newDocument })).isError,
      undefined
    );
    const newPath = path.join(vault, 'Case', 'New.tagdoc');
    const createdDocument = JSON.parse(await fs.readFile(newPath, 'utf8'));
    assert.equal(createdDocument.type, 'tagline-document');
    const clash = await call('write_note', { path: 'Case/New', content: newDocument });
    assert.equal(clash.isError, true);
    await call('append_to_note', { path: 'Case/New', content: 'more' });
    const appended = JSON.parse(await fs.readFile(newPath, 'utf8'));
    assert.equal(appended.content.content.at(-1).content[0].text, 'more');
    const jsonOutline = JSON.parse(
      (await call('get_outline', { path: 'Case/New' })).content[0].text
    );
    assert.deepEqual(jsonOutline.headings, [{ level: 1, text: 'New', nodePath: [0] }]);
    const jsonSearch = JSON.parse(
      (await call('search_notes', { query: 'structured document' })).content[0].text
    );
    assert.deepEqual(jsonSearch.matches[0].nodePath, [1]);
    const resources = await (
      await post({
        jsonrpc: '2.0',
        id: 20,
        method: 'resources/list',
      })
    ).json();
    assert.ok(
      resources.result.resources.some(
        (resource) =>
          resource.name === 'Case/New.tagdoc' && resource.mimeType === 'application/json'
      )
    );
    await call('rename_path', { from: 'Case/New.tagdoc', to: 'Case/Moved' });
    const movedPath = path.join(vault, 'Case', 'Moved.tagdoc');
    assert.equal(JSON.parse(await fs.readFile(movedPath, 'utf8')).type, 'tagline-document');
    await call('delete_path', { path: 'Case/Moved.tagdoc' });
    await assert.rejects(fs.access(movedPath));
    await call('open_note', { path: 'Case/Plan' });
    assert.ok(events.includes('open:Case/Plan.tagdoc'));
    assert.ok(events.filter((event) => event === 'changed').length >= 4);
  });
});

test('MCP tools refuse paths outside the vault and writes in read-only mode', async () => {
  await withMcp(async ({ call }) => {
    for (const bad of [
      '../outside.tagdoc',
      'C:\\Windows\\win.ini',
      '/etc/passwd',
      '.tagline/history.tagdoc',
    ]) {
      const result = await call('write_note', { path: bad, content: 'x' });
      assert.equal(result.isError, true, bad);
    }
    assert.equal((await call('read_note', { path: '../secret' })).isError, true);
  });
  await withMcp(
    async ({ call }) => {
      assert.equal((await call('write_note', { path: 'a', content: 'x' })).isError, true);
      assert.equal((await call('read_note', { path: 'Case/Plan' })).isError, undefined);
    },
    { allowWrites: false }
  );
});

test('MCP delete refuses paths that normalize to the vault root', async () => {
  await withMcp(async ({ vault, call }) => {
    const result = await call('delete_path', { path: './' });
    assert.equal(result.isError, true);
    await fs.access(path.join(vault, 'Case', 'Plan.tagdoc'));
  });
});

test('MCP evidence tools share the app parsers and work in read-only mode', async () => {
  await withMcp(
    async ({ vault, call, post }) => {
      await fs.writeFile(
        path.join(vault, 'Case', 'Cards.tagdoc'),
        tagdoc([
          {
            type: 'card',
            content: [
              heading('Impact', 4),
              {
                type: 'citation',
                attrs: { author: 'Smith', year: '2001' },
                content: [text('Smith 2001 — Example')],
              },
              paragraph('Evidence.'),
            ],
          },
          { type: 'card', content: [heading('No citation', 4), paragraph('Evidence.')] },
        ])
      );
      const listed = await (await post({ jsonrpc: '2.0', id: 8, method: 'tools/list' })).json();
      for (const name of ['list_cards', 'validate_isbn', 'audit_evidence']) {
        assert.equal(
          listed.result.tools.find((tool) => tool.name === name).annotations.readOnlyHint,
          true
        );
      }
      const cards = JSON.parse((await call('list_cards', {})).content[0].text);
      assert.equal(cards.count, 2);
      assert.equal(cards.cards[0].path, 'Case/Cards.tagdoc');
      assert.equal(cards.cards[0].citation.author, 'Smith');
      const audit = JSON.parse(
        (await call('audit_evidence', { path: 'Case/Cards', staleYears: 5 })).content[0].text
      );
      assert.equal(audit.cardsScanned, 2);
      assert.ok(audit.issues.some((issue) => issue.kind === 'stale_date'));
      assert.ok(audit.issues.some((issue) => issue.kind === 'missing_citation'));
      assert.ok(!audit.issues.some((issue) => issue.kind === 'dead_link'));
      assert.equal(
        listed.result.tools.some((tool) => tool.name === 'extract_citation'),
        false
      );
      assert.equal(
        JSON.parse((await call('validate_isbn', { isbn: '978-0-201-89683-1' })).content[0].text)
          .valid,
        true
      );
      assert.equal(
        JSON.parse((await call('validate_isbn', { isbn: '978-0-201-89683-2' })).content[0].text)
          .valid,
        false
      );
      assert.equal((await call('list_cards', { path: '../secret.tagdoc' })).isError, true);
      assert.equal((await call('audit_evidence', { staleYears: 0 })).isError, true);
      assert.equal((await call('list_cards', { offset: -1 })).isError, true);
      assert.equal((await call('list_cards', { path: 'example.flow' })).isError, true);
      const page = JSON.parse((await call('list_cards', { limit: 1, offset: 1 })).content[0].text);
      assert.equal(page.count, 2);
      assert.equal(page.cards[0].title, 'No citation');
      assert.equal(page.truncated, false);
      const first = JSON.parse((await call('list_cards', { limit: 1 })).content[0].text);
      assert.equal(first.truncated, true);
      await fs.writeFile(
        path.join(vault, 'Case', 'Structured.tagdoc'),
        JSON.stringify({
          type: 'tagline-document',
          version: 1,
          metadata: {},
          content: {
            type: 'doc',
            content: [
              {
                type: 'card',
                content: [
                  {
                    type: 'citation',
                    attrs: { author: 'Jones', year: '2010', url: 'https://example.com' },
                    content: [{ type: 'text', text: 'Jones 2010' }],
                  },
                ],
              },
            ],
          },
        })
      );
      const structured = JSON.parse(
        (await call('list_cards', { path: 'Case/Structured.tagdoc' })).content[0].text
      );
      assert.equal(structured.cards[0].citation.author, 'Jones');
      assert.deepEqual(structured.cards[0].nodePath, [0]);
      assert.equal(structured.cards[0].lineIndex, -1);
      const structuredAudit = JSON.parse(
        (await call('audit_evidence', { path: 'Case/Structured.tagdoc' })).content[0].text
      );
      assert.ok(structuredAudit.issues.some((issue) => issue.kind === 'stale_date'));
    },
    { allowWrites: false }
  );
});

test('MCP evidence scans reject oversized notes, excessive headings and links outside the vault', async () => {
  await withMcp(
    async ({ vault, call }) => {
      const big = path.join(vault, 'Huge.tagdoc');
      await fs.writeFile(big, '');
      await fs.truncate(big, 10 * 1024 * 1024 + 1);
      assert.equal((await call('list_cards', { path: 'Huge.tagdoc' })).isError, true);
      assert.equal((await call('audit_evidence', {})).isError, true);
      await fs.unlink(big);
      await fs.writeFile(path.join(vault, 'Many.tagdoc'), '{"type":"card"}'.repeat(5001));
      assert.equal((await call('list_cards', { path: 'Many.tagdoc' })).isError, true);
      const manyCards = {
        type: 'tagline-document',
        version: 1,
        metadata: {},
        content: {
          type: 'doc',
          content: Array.from({ length: 5001 }, () => ({
            type: 'card',
            content: [{ type: 'paragraph' }],
          })),
        },
      };
      await fs.writeFile(
        path.join(vault, 'Many.tagdoc'),
        JSON.stringify(manyCards).replaceAll('"card"', '"c\\u0061rd"')
      );
      assert.equal((await call('list_cards', { path: 'Many.tagdoc' })).isError, true);
      await fs.unlink(path.join(vault, 'Many.tagdoc'));
      // Windows may require developer mode or elevated privileges to create symlinks.
      const outside = path.join(path.dirname(vault), `${path.basename(vault)}-outside.tagdoc`);
      await fs.writeFile(outside, tagdoc([heading('Private', 4)]));
      try {
        try {
          await fs.symlink(outside, path.join(vault, 'Outside.tagdoc'));
        } catch (error) {
          if (error.code !== 'EPERM' && error.code !== 'EACCES') {
            throw error;
          }
          return;
        }
        assert.equal((await call('list_cards', { path: 'Outside.tagdoc' })).isError, true);
        // Snapshot-based scans now skip the symlink entirely instead of following it.
        const audit = await call('audit_evidence', {});
        assert.equal(audit.isError, undefined, audit.content?.[0]?.text);
        assert.ok(!JSON.stringify(audit).includes('Private'));
      } finally {
        await fs.unlink(outside);
      }
    },
    { allowWrites: false }
  );
});

test('MCP search never returns content from symlinks outside the vault', async () => {
  await withMcp(
    async ({ vault, call }) => {
      const outside = path.join(path.dirname(vault), `${path.basename(vault)}-outside.tagdoc`);
      await fs.writeFile(outside, tagdoc('Private needle'));
      try {
        try {
          await fs.symlink(outside, path.join(vault, 'Outside.tagdoc'));
        } catch (error) {
          if (error.code !== 'EPERM' && error.code !== 'EACCES') {
            throw error;
          }
          return;
        }
        const result = await call('search_notes', { query: 'Private needle' });
        assert.equal(result.isError, undefined, result.content?.[0]?.text);
        const payload = JSON.parse(result.content[0].text);
        assert.equal(payload.count, 0);
        assert.deepEqual(payload.matches, []);
      } finally {
        await fs.unlink(outside);
      }
    },
    { allowWrites: false }
  );
});

function fakeMcpStorage() {
  return {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (value) => Buffer.from(`encrypted:${[...value].reverse().join('')}`),
    decryptStringAsync: async (value) => {
      const encoded = value.toString();
      if (!encoded.startsWith('encrypted:')) {
        throw new Error('Invalid ciphertext');
      }
      return { result: [...encoded.slice(10)].reverse().join('') };
    },
  };
}

function mcpHarness(initialConfig = {}, safeStorage = fakeMcpStorage(), write = null) {
  const handlers = {};
  const webContents = { mainFrame: {} };
  const event = { sender: webContents, senderFrame: webContents.mainFrame };
  let config = structuredClone(initialConfig);
  const service = registerMcp({
    app: { getVersion: () => 'test' },
    ipcMain: { handle: (name, handler) => (handlers[name] = handler) },
    safeStorage,
    getWindow: () => ({ webContents, isDestroyed: () => false }),
    getVaultRoot: () => null,
    readConfig: () => config,
    writeConfig: async (patch) => {
      if (write) {
        await write(patch);
      }
      config = { ...config, ...patch };
    },
  });
  return { handlers, event, service, getConfig: () => config };
}

test('MCP configuration is normalized', () => {
  assert.equal(normalizeConfig({}).allowWrites, false);
  assert.deepEqual(normalizeConfig({ port: 80, allowWrites: false }), {
    enabled: false,
    keepRunning: false,
    allowWrites: false,
    allowModels: false,
    port: 38419,
    encryptedToken: '',
  });
});

test('MCP migrates a legacy token and decrypts it after restart', async () => {
  const legacyToken = 'legacy-token-'.repeat(4);
  const first = mcpHarness({ mcp: { token: legacyToken, allowWrites: true } });
  let saved;
  try {
    const status = await first.handlers['mcp:status'](first.event);
    assert.equal(status.token, legacyToken);
    assert.equal(status.allowWrites, true);
    saved = first.getConfig();
    assert.equal(saved.mcp.token, undefined);
    assert.ok(saved.mcp.encryptedToken);
    assert.ok(!JSON.stringify(saved).includes(legacyToken));
  } finally {
    await first.service.close();
  }
  const second = mcpHarness(saved);
  try {
    assert.equal((await second.handlers['mcp:status'](second.event)).token, legacyToken);
  } finally {
    await second.service.close();
  }
});

test('MCP generates and rotates an encrypted token used by the running server', async () => {
  const net = require('node:net');
  const probe = net.createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const port = probe.address().port;
  await new Promise((resolve, reject) => probe.close((err) => (err ? reject(err) : resolve())));
  const instance = mcpHarness({ mcp: { port } });
  try {
    const original = (await instance.handlers['mcp:status'](instance.event)).token;
    assert.equal(original.length, 64);
    const running = await instance.handlers['mcp:configure'](instance.event, { enabled: true });
    assert.equal(running.running, true);
    const request = (token) =>
      fetch(running.url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Connection: 'close',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
      });
    assert.equal((await request(original)).status, 200);
    const rotated = (await instance.handlers['mcp:regenerateToken'](instance.event)).token;
    assert.notEqual(rotated, original);
    assert.equal((await request(original)).status, 401);
    assert.equal((await request(rotated)).status, 200);
    assert.ok(!JSON.stringify(instance.getConfig()).includes(rotated));
    assert.equal(instance.getConfig().mcp.token, undefined);
    await instance.service.close();
    const restarted = mcpHarness(instance.getConfig());
    try {
      const restored = await restarted.handlers['mcp:status'](restarted.event);
      assert.equal(restored.running, true);
      assert.equal(restored.token, rotated);
      assert.equal((await request(rotated)).status, 200);
      assert.equal((await request(original)).status, 401);
    } finally {
      await restarted.service.close();
    }
  } finally {
    await instance.service.close();
  }
});

test('MCP fails closed when encryption, decryption or persistence fails', async () => {
  const legacyToken = 'x'.repeat(64);
  const unavailable = mcpHarness(
    { mcp: { enabled: true, token: legacyToken } },
    { ...fakeMcpStorage(), isAsyncEncryptionAvailable: async () => false }
  );
  try {
    const status = await unavailable.handlers['mcp:status'](unavailable.event);
    assert.equal(status.running, false);
    assert.equal(status.token, '');
    assert.match(status.error, /encryption/);
    assert.equal(unavailable.getConfig().mcp.token, legacyToken);
    await assert.rejects(
      unavailable.handlers['mcp:regenerateToken'](unavailable.event),
      /encryption/
    );
  } finally {
    await unavailable.service.close();
  }
  let available = false;
  const recovering = mcpHarness(
    { mcp: { token: legacyToken } },
    { ...fakeMcpStorage(), isAsyncEncryptionAvailable: async () => available }
  );
  try {
    assert.match((await recovering.handlers['mcp:status'](recovering.event)).error, /encryption/);
    available = true;
    const recovered = await recovering.handlers['mcp:status'](recovering.event);
    assert.equal(recovered.token, legacyToken);
    assert.equal(recovered.error, '');
    assert.equal(recovering.getConfig().mcp.token, undefined);
  } finally {
    await recovering.service.close();
  }
  const corrupt = mcpHarness({ mcp: { enabled: true, encryptedToken: 'invalid' } });
  try {
    const status = await corrupt.handlers['mcp:status'](corrupt.event);
    assert.equal(status.running, false);
    assert.equal(status.token, '');
    assert.match(status.error, /could not be decrypted/);
    assert.equal(corrupt.getConfig().mcp.encryptedToken, 'invalid');
  } finally {
    await corrupt.service.close();
  }
  const malformed = mcpHarness({ mcp: { encryptedToken: 42 } });
  try {
    const status = await malformed.handlers['mcp:status'](malformed.event);
    assert.match(status.error, /could not be decrypted/);
    assert.equal(malformed.getConfig().mcp.encryptedToken, 42);
  } finally {
    await malformed.service.close();
  }
  const failedWrite = mcpHarness({ mcp: { token: legacyToken } }, fakeMcpStorage(), async () => {
    throw new Error('Write failed');
  });
  try {
    const status = await failedWrite.handlers['mcp:status'](failedWrite.event);
    assert.equal(status.token, '');
    assert.match(status.error, /Write failed/);
    assert.equal(failedWrite.getConfig().mcp.token, legacyToken);
  } finally {
    await failedWrite.service.close();
  }
});

test('MCP model tools require independent permission and return local results', async () => {
  let allowed = false;
  const calls = [];
  const models = {
    embeddings: {
      status: () => ({ ready: true, busy: false }),
      embed: async (text) => (calls.push(text), [0.6, 0.8]),
    },
    summary: {
      status: () => ({ ready: true, busy: false }),
      summarize: async (text) => (calls.push(text), 'short'),
    },
    nli: {
      status: () => ({ ready: false, busy: false }),
      analyze: async (input) => (calls.push(input), { scores: [0.7] }),
    },
  };
  await withMcp(
    async ({ call, post }) => {
      const listed = (await (await post({ jsonrpc: '2.0', id: 8, method: 'tools/list' })).json())
        .result.tools;
      for (const name of [
        'local_model_status',
        'embed_text',
        'summarize_text',
        'analyze_hypotheses',
      ]) {
        assert.ok(listed.some((tool) => tool.name === name));
      }
      const args = [
        ['embed_text', { text: 'query' }],
        ['summarize_text', { text: 'document' }],
        ['analyze_hypotheses', { premise: 'evidence', hypotheses: ['claim'] }],
      ];
      for (const [name, input] of args) {
        assert.equal((await call(name, input)).isError, true);
      }
      assert.equal(calls.length, 0);
      assert.equal(
        JSON.parse((await call('local_model_status', {})).content[0].text).allowed,
        false
      );
      allowed = true;
      assert.deepEqual(JSON.parse((await call(...args[0])).content[0].text).vector, [0.6, 0.8]);
      assert.equal(JSON.parse((await call(...args[1])).content[0].text).summary, 'short');
      assert.deepEqual(JSON.parse((await call(...args[2])).content[0].text).scores, [0.7]);
      for (const hypotheses of [[], [''], Array(11).fill('x'), ['x'.repeat(401)], [42]]) {
        assert.equal(
          (await call('analyze_hypotheses', { premise: 'text', hypotheses })).isError,
          true
        );
      }
      assert.equal(calls.length, 3);
      allowed = false;
      assert.equal((await call(...args[0])).isError, true);
    },
    { allowWrites: false, getAllowModels: () => allowed, getLocalModels: () => models }
  );
});

test('MCP model permission is opt-in, validated, persisted and restricted to the main frame', async () => {
  const handlers = {};
  const webContents = { mainFrame: {} };
  const event = { sender: webContents, senderFrame: webContents.mainFrame };
  let config = {};
  const service = registerMcp({
    app: { getVersion: () => 'test' },
    ipcMain: { handle: (name, handler) => (handlers[name] = handler) },
    safeStorage: fakeMcpStorage(),
    getWindow: () => ({ webContents, isDestroyed: () => false }),
    getVaultRoot: () => null,
    getLocalModels: () => null,
    readConfig: () => config,
    writeConfig: (patch) => (config = { ...config, ...patch }),
  });
  try {
    assert.equal((await handlers['mcp:status'](event)).allowModels, false);
    await assert.rejects(handlers['mcp:configure'](event, { allowModels: 'true' }), /Invalid/);
    await assert.rejects(
      handlers['mcp:configure']({ ...event, senderFrame: {} }, { allowModels: true }),
      /only available/
    );
    assert.equal((await handlers['mcp:configure'](event, { allowModels: true })).allowModels, true);
    assert.equal(config.mcp.allowModels, true);
    assert.equal((await handlers['mcp:status'](event)).allowModels, true);
    assert.equal(
      (await handlers['mcp:configure'](event, { allowModels: false })).allowModels,
      false
    );
  } finally {
    await service.close();
  }
});

test('platform: dropping an extension folder installs and enables it, gating reviewed permissions', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tagline-install-'));
  try {
    const manifest = (extra) =>
      JSON.stringify({
        manifestVersion: 1,
        id: 'dropped',
        name: 'Dropped',
        version: '1.0.0',
        ...extra,
      });
    const source = path.join(root, 'downloads', 'dropped');
    await fs.mkdir(path.join(source, 'node_modules'), { recursive: true });
    await fs.writeFile(path.join(source, 'manifest.json'), manifest({ main: 'main.js' }));
    await fs.writeFile(path.join(source, 'main.js'), 'void 0;');
    await fs.writeFile(path.join(source, 'node_modules', 'skip.js'), 'x');
    let config = {};
    let confirmationResponse = 1;
    let failReplacementConfigWrite = false;
    const confirmations = [];
    const handlers = {};
    registerExtensions({
      assertMainFrameSender: () => {},
      app: { getPath: () => root },
      shell: {},
      ipcMain: { handle: (name, handler) => (handlers[name] = handler) },
      readConfig: () => config,
      writeConfig: (patch) => {
        if (failReplacementConfigWrite && patch.enabledExtensions?.length === 0) {
          failReplacementConfigWrite = false;
          throw new Error('Config write failed.');
        }
        config = { ...config, ...patch };
      },
      dialog: {
        showMessageBox: async (...args) => {
          confirmations.push(args.at(-1));
          return { response: confirmationResponse };
        },
      },
      getWindow: () => null,
    });
    const result = await handlers['extensions:installFolder']({}, path.join(root, 'downloads'));
    assert.deepEqual(
      { id: result.id, enabled: result.enabled, replaced: result.replaced },
      { id: 'dropped', enabled: true, replaced: false }
    );
    assert.deepEqual(config.enabledExtensions, ['dropped']);
    await fs.access(path.join(root, 'extensions', 'dropped', 'main.js'));
    await assert.rejects(fs.access(path.join(root, 'extensions', 'dropped', 'node_modules')));

    await fs.writeFile(
      path.join(source, 'manifest.json'),
      manifest({
        main: 'main.js',
        version: '2.0.0',
        permissions: ['network'],
        networkHosts: ['example.com'],
      })
    );
    await fs.writeFile(path.join(source, 'main.js'), 'replacement;');
    config = {
      ...config,
      extensionPermissions: { dropped: ['network'] },
      extensionReviews: { dropped: 'previous-review' },
      initializedExtensions: ['dropped'],
    };
    await fs.mkdir(path.join(root, 'extension-secrets'), { recursive: true });
    await fs.mkdir(path.join(root, 'extension-storage'), { recursive: true });
    await fs.writeFile(path.join(root, 'extension-secrets', 'dropped.bin'), 'secret');
    await fs.writeFile(path.join(root, 'extension-storage', 'dropped.bin'), 'storage');
    confirmationResponse = 0;
    await assert.rejects(
      handlers['extensions:installFolder']({}, path.join(source, 'manifest.json')),
      /replacement was canceled/
    );
    assert.equal(
      await fs.readFile(path.join(root, 'extensions', 'dropped', 'main.js'), 'utf8'),
      'void 0;'
    );
    assert.deepEqual(config.enabledExtensions, ['dropped']);

    confirmationResponse = 1;
    await fs.rm(path.join(root, 'extension-staging'), { recursive: true, force: true });
    await fs.writeFile(path.join(root, 'extension-staging'), 'not a directory');
    await assert.rejects(
      handlers['extensions:installFolder']({}, path.join(source, 'manifest.json')),
      /not a directory/
    );
    assert.deepEqual(config.enabledExtensions, ['dropped']);
    assert.deepEqual(config.extensionPermissions, { dropped: ['network'] });
    assert.equal(
      await fs.readFile(path.join(root, 'extension-secrets', 'dropped.bin'), 'utf8'),
      'secret'
    );
    assert.equal(
      await fs.readFile(path.join(root, 'extension-storage', 'dropped.bin'), 'utf8'),
      'storage'
    );
    assert.equal(
      await fs.readFile(path.join(root, 'extensions', 'dropped', 'main.js'), 'utf8'),
      'void 0;'
    );
    await fs.rm(path.join(root, 'extension-staging'));
    await fs.mkdir(path.join(root, 'extension-staging'));
    failReplacementConfigWrite = true;
    await assert.rejects(
      handlers['extensions:installFolder']({}, path.join(source, 'manifest.json')),
      /Config write failed/
    );
    assert.deepEqual(config.enabledExtensions, ['dropped']);
    assert.deepEqual(config.extensionPermissions, { dropped: ['network'] });
    assert.equal(
      await fs.readFile(path.join(root, 'extension-secrets', 'dropped.bin'), 'utf8'),
      'secret'
    );
    assert.equal(
      await fs.readFile(path.join(root, 'extension-storage', 'dropped.bin'), 'utf8'),
      'storage'
    );
    assert.equal(
      await fs.readFile(path.join(root, 'extensions', 'dropped', 'main.js'), 'utf8'),
      'void 0;'
    );
    const updated = await handlers['extensions:installFolder'](
      {},
      path.join(source, 'manifest.json')
    );
    assert.equal(updated.replaced, true);
    assert.equal(updated.reviewRequired, true);
    assert.equal(updated.enabled, false);
    assert.deepEqual(confirmations.at(-1).buttons, ['Cancel', 'Replace']);
    assert.deepEqual(config.enabledExtensions, []);
    assert.deepEqual(config.extensionPermissions, { dropped: [] });
    assert.deepEqual(config.extensionReviews, {});
    assert.deepEqual(config.initializedExtensions, []);
    await assert.rejects(fs.access(path.join(root, 'extension-secrets', 'dropped.bin')));
    await assert.rejects(fs.access(path.join(root, 'extension-storage', 'dropped.bin')));
    assert.equal(
      await fs.readFile(path.join(root, 'extensions', 'dropped', 'main.js'), 'utf8'),
      'replacement;'
    );

    config = {};
    await fs.rm(path.join(root, 'extensions'), { recursive: true });
    await fs.writeFile(
      path.join(source, 'manifest.json'),
      manifest({ main: 'main.js', permissions: ['ui'] })
    );
    const gated = await handlers['extensions:installFolder']({}, source);
    assert.equal(gated.reviewRequired, true);
    assert.equal(config.enabledExtensions, undefined);

    await fs.rm(path.join(source, 'manifest.json'));
    await assert.rejects(handlers['extensions:installFolder']({}, source), /No manifest\.json/);
    await assert.rejects(handlers['extensions:installFolder']({}, 'relative'), /Choose a folder/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
