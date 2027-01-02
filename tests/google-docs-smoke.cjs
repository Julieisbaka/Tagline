if (!process.versions.electron) {
  process.exitCode = require('./helpers/smoke.cjs').runSmoke({
    script: __filename,
    prefix: 'tagline-google-docs-ui-',
    rootEnv: 'TAGLINE_GOOGLE_DOCS_ROOT',
    timeout: 90000,
  });
  return;
}

const { app, dialog, shell, safeStorage } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const {
  TOKEN_URL,
  USERINFO_URL,
  UPLOAD_URL,
  SCOPES,
  DRIVE_ABOUT_URL,
  DOCS_URL,
} = require('../electron/googleOAuth.cjs');
const nativeFetch = global.fetch;

(async () => {
  const root = process.env.TAGLINE_GOOGLE_DOCS_ROOT;
  if (!root) {
    throw new Error('Run through npm run test:smoke -- google-docs.');
  }
  const profile = path.join(root, 'profile');
  const vault = path.join(root, 'vault');
  await fs.mkdir(profile);
  await fs.mkdir(vault);
  await fs.mkdir(path.join(vault, '.tagline'), { recursive: true });
  await fs.writeFile(
    path.join(vault, '.tagline', 'vault.json'),
    JSON.stringify({ version: require('../electron/vaultMigrations.cjs').migrations.length })
  );
  await fs.writeFile(
    path.join(vault, 'Evidence.tagdoc'),
    JSON.stringify({
      type: 'tagline-document',
      version: 1,
      metadata: {},
      content: {
        type: 'doc',
        content: [
          {
            type: 'heading',
            attrs: { level: 1 },
            content: [{ type: 'text', text: 'Evidence' }],
          },
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'Bold text', marks: [{ type: 'bold' }] },
              { type: 'text', text: ' and ' },
              { type: 'text', text: 'highlighted evidence', marks: [{ type: 'highlight' }] },
              { type: 'text', text: '.' },
            ],
          },
        ],
      },
    })
  );
  await fs.writeFile(
    path.join(profile, 'config.json'),
    JSON.stringify({ lastVault: vault, modelAutoload: false })
  );
  const upload = path.join(root, 'Upload.html');
  await fs.writeFile(upload, '<h1>Uploaded evidence</h1>');
  app.setPath('userData', profile);
  const endpoint = 'https://script.google.com/macros/s/smoke-test/exec';
  const schoolEndpoint = 'https://script.google.com/macros/s/school-test/exec';
  const secret = 'smoke-test-secret-'.repeat(3);
  const schoolSecret = 'school-secret-'.repeat(3);
  const personalAccount = { email: 'personal@example.com', displayName: 'Personal' };
  const schoolAccount = { email: 'school@example.edu', displayName: 'School' };
  const docUrl = 'https://docs.google.com/document/d/smoke-doc/edit';
  const sent = [],
    confirmations = [],
    opened = [];
  const directUploads = [];
  let googleText = 'Google base';
  let googleRevision = 'r1';
  let holdOAuth = false;
  let confirm = 1,
    resultCode = 201;
  global.fetch = async (url, init) => {
    if (url === TOKEN_URL) {
      return new Response(
        JSON.stringify({
          access_token: 'smoke-access-token',
          refresh_token: 'smoke-refresh-token',
          token_type: 'Bearer',
          scope: SCOPES.join(' '),
        })
      );
    }
    if (url === USERINFO_URL) {
      return new Response(
        JSON.stringify({
          sub: 'smoke-subject',
          email: personalAccount.email,
          email_verified: true,
        })
      );
    }
    if (url === DRIVE_ABOUT_URL) {
      return new Response(JSON.stringify({ user: { emailAddress: personalAccount.email } }));
    }
    if (
      url ===
      `${DOCS_URL}/selected-doc?includeTabsContent=true&suggestionsViewMode=PREVIEW_WITHOUT_SUGGESTIONS`
    ) {
      assert.equal(init.method, undefined);
      return new Response(
        JSON.stringify({
          documentId: 'selected-doc',
          title: 'Google Evidence',
          revisionId: googleRevision,
          tabs: [
            {
              documentTab: {
                body: {
                  content: [
                    { paragraph: { elements: [{ textRun: { content: `${googleText}\n` } }] } },
                  ],
                },
              },
            },
          ],
        })
      );
    }
    if (url === UPLOAD_URL) {
      assert.equal(init.headers.Authorization, 'Bearer smoke-access-token');
      assert.equal(init.method, 'POST');
      directUploads.push(init.body);
      return new Response(
        JSON.stringify({ id: 'direct-doc', mimeType: 'application/vnd.google-apps.document' })
      );
    }
    assert.ok(
      [endpoint, schoolEndpoint].includes(url),
      'The smoke test must never contact real Google services'
    );
    const payload = JSON.parse(init.body);
    const account = url === schoolEndpoint ? schoolAccount : personalAccount;
    assert.equal(payload.secret, url === schoolEndpoint ? schoolSecret : secret);
    if (payload.action === 'account') {
      return new Response(
        JSON.stringify({
          ok: true,
          code: 200,
          document: null,
          account,
        })
      );
    }
    assert.equal(payload.expectedAccount, account.email);
    sent.push({ ...payload, endpoint: url });
    return new Response(
      JSON.stringify({
        ok: resultCode === 201,
        code: resultCode,
        message: resultCode === 201 ? 'Created' : 'Incorrect secret',
        document:
          resultCode === 201
            ? { id: 'smoke-doc', title: JSON.parse(init.body).title, url: docUrl }
            : null,
        account: resultCode === 201 ? account : null,
      })
    );
  };
  dialog.showMessageBox = async (_win, options) => {
    confirmations.push(options);
    return { response: confirm };
  };
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [upload] });
  dialog.showSaveDialog = async () => ({
    canceled: false,
    filePath: path.join(root, 'webhook.gs'),
  });
  shell.openExternal = async (url) => {
    opened.push(url);
    if (url.startsWith('https://accounts.google.com/')) {
      if (holdOAuth) {
        return;
      }
      const authorization = new URL(url);
      const callback = new URL(authorization.searchParams.get('redirect_uri'));
      callback.search = new URLSearchParams({
        code: 'mock-code',
        state: authorization.searchParams.get('state'),
        ...(authorization.searchParams.has('trigger_onepick')
          ? { picked_file_ids: 'selected-doc' }
          : {}),
      });
      assert.equal((await nativeFetch(callback)).status, 200);
    }
  };

  app.on('browser-window-created', (_event, win) => {
    win.webContents.once('did-finish-load', async () => {
      const js = async (code) => {
        try {
          return await win.webContents.executeJavaScript(code);
        } catch (error) {
          throw new Error(`Renderer script failed: ${code}`, { cause: error });
        }
      };
      const wait = require('./helpers/wait.cjs').rendererWait(js, { timeout: 6000 });
      const button = (selector, text) =>
        js(`(() => {
        const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find(el => el.textContent.trim() === ${JSON.stringify(text)});
        if (!el) throw new Error('Missing button: ' + ${JSON.stringify(text)});
        el.click();
      })()`);
      const input = (selector, value) =>
        js(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      const select = (selector, value) =>
        js(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        el.value = ${JSON.stringify(value)};
        el.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      try {
        await wait("!!document.querySelector('.onboarding-skip')");
        await js("document.querySelector('.onboarding-skip').click()");
        await wait('!!document.querySelector(\'.tree-item[title="Evidence.tagdoc"]\')');
        assert.equal(
          await safeStorage.isAsyncEncryptionAvailable(),
          true,
          'Smoke test needs OS credential encryption'
        );
        await js("document.querySelector('.ribbon-settings-button').click()");
        await wait("!!document.querySelector('[data-section=integrations]')");
        await js("document.querySelector('[data-section=integrations]').click()");
        await wait("!!document.querySelector('.google-docs-settings')");
        await button('.google-docs-settings button', 'Set up Google Docs transfer');
        await wait("!!document.querySelector('.google-docs-setup')");
        await wait(`(() => {
          const rect = document.querySelector('.google-docs-setup').getBoundingClientRect();
          return rect.top >= 0 && rect.left >= 0 && rect.bottom <= innerHeight && rect.right <= innerWidth;
        })()`);
        assert.equal(
          await js("document.querySelector('.google-docs-script textarea').value"),
          (
            await fs.readFile(
              path.join(__dirname, '..', 'electron', 'google-docs-webhook.gs'),
              'utf8'
            )
          ).replace(/\r\n/g, '\n')
        );
        assert.match(
          await js("document.querySelector('.google-docs-setup').textContent"),
          /WEBHOOK_SECRET/
        );
        await button('.google-docs-setup button', 'Save script...');
        await wait(
          "document.querySelector('.google-docs-setup').textContent.includes('Script saved')"
        );
        assert.equal(
          await fs.readFile(path.join(root, 'webhook.gs'), 'utf8'),
          await fs.readFile(
            path.join(__dirname, '..', 'electron', 'google-docs-webhook.gs'),
            'utf8'
          )
        );
        await button('.google-docs-setup button', 'Close');
        await input('[data-setting=googleDocsEndpoint]', endpoint);
        await input('[data-setting=googleDocsSecret]', secret);
        await button('.google-docs-settings button', 'Save Google Docs connection');
        await wait(
          "document.querySelector('.google-docs-settings').textContent.includes('configuration saved')"
        );
        assert.equal(
          await js("document.querySelector('[data-setting=googleDocsSecret]').value"),
          ''
        );
        assert.ok(
          !(await fs.readFile(path.join(profile, 'google-docs.json'), 'utf8')).includes(secret)
        );
        assert.ok(!(await js("localStorage.getItem('tagline-settings')")).includes(secret));
        assert.equal(sent.length, 0, 'Saving verifies the account but must not upload documents');
        assert.ok(confirmations[0].detail.includes(personalAccount.email));

        await button('.google-docs-settings button', 'Upload DOCX or HTML...');
        await wait(
          "document.querySelector('.google-docs-settings').textContent.includes('Google Doc created')"
        );
        assert.equal(sent[0].mimeType, 'text/html');
        assert.equal(
          Buffer.from(sent[0].contentBase64, 'base64').toString('utf8'),
          '<h1>Uploaded evidence</h1>'
        );
        await button('.google-docs-settings button', 'Open Google Doc');
        assert.deepEqual(opened, [
          `${docUrl}?authuser=${encodeURIComponent(personalAccount.email)}`,
        ]);
        await select('[data-setting=googleDocsConnection]', '');
        await input('[data-setting=googleDocsEndpoint]', schoolEndpoint);
        await input('[data-setting=googleDocsSecret]', schoolSecret);
        await button('.google-docs-settings button', 'Save Google Docs connection');
        await wait(
          "document.querySelector('.google-docs-settings').textContent.includes('configuration saved')"
        );
        const connections = await js('window.api.googleDocs.status()');
        assert.equal(connections.connections.length, 2);
        const schoolId = connections.connections.find(
          (item) => item.account.email === schoolAccount.email
        ).id;
        assert.ok(confirmations.at(-1).detail.includes(schoolAccount.email));
        await button('.settings-footer button', 'Done');

        await js("document.querySelector('.ribbon-settings-button').click()");
        await wait("!!document.querySelector('[data-section=integrations]')");
        await js("document.querySelector('[data-section=integrations]').click()");
        await wait("!!document.querySelector('.google-docs-settings')");
        holdOAuth = true;
        await button('.google-docs-settings button', 'Connect Google account');
        await wait(
          "[...document.querySelectorAll('.google-docs-settings button')].some(b=>b.textContent==='Cancel Google sign-in')"
        );
        await button('.google-docs-settings button', 'Cancel Google sign-in');
        await wait(
          "document.querySelector('.google-docs-settings [role=alert]')?.textContent.includes('canceled')"
        );
        holdOAuth = false;
        await button('.google-docs-settings button', 'Connect Google account');
        await wait(
          "document.querySelector('.google-docs-settings').textContent.includes('configuration saved')"
        );
        const mixed = await js('window.api.googleDocs.status()');
        assert.equal(mixed.connections.length, 3);
        const oauth = mixed.connections.find((connection) => connection.type === 'oauth');
        assert.ok(oauth);
        assert.equal(
          await js("!!document.querySelector('[data-setting=googleDocsEndpoint]')"),
          false
        );
        assert.equal(
          await js("document.querySelector('[data-setting=googleDocsConnection]').value"),
          oauth.id
        );
        const persisted = await fs.readFile(path.join(profile, 'google-docs.json'), 'utf8');
        assert.ok(!persisted.includes('smoke-refresh-token'));
        assert.ok(!persisted.includes('smoke-access-token'));
        await button('.google-docs-settings button', 'Upload DOCX or HTML...');
        await wait(
          "document.querySelector('.google-docs-settings').textContent.includes('Google Doc created')"
        );
        assert.equal(directUploads.length, 1);
        assert.ok(directUploads[0].includes(Buffer.from('<h1>Uploaded evidence</h1>')));
        assert.match(confirmations.at(-1).detail, /directly to Google Drive/);
        await select('[data-setting=googleDocsConnection]', schoolId);
        assert.equal(
          await js("document.querySelector('[data-setting=googleDocsEndpoint]').value"),
          schoolEndpoint
        );
        await button('.settings-footer button', 'Done');
        await button('.sidebar button', 'Link Google Doc…');
        await wait("!!document.querySelector('.google-docs-link-dialog')");
        await wait(
          "[...document.querySelectorAll('.google-docs-link-dialog button')].some(b=>b.textContent==='Choose Google Doc' && !b.disabled)"
        );
        await button('.google-docs-link-dialog button', 'Choose Google Doc');
        await wait(
          "document.querySelector('.google-docs-link-dialog').textContent.includes('Google Evidence')"
        );
        await button('.google-docs-link-dialog button', 'Create linked copy');
        await wait(
          "document.querySelector('.visual-document')?.textContent.includes('Google base')"
        );
        const linkedPath = path.join(vault, 'Google Evidence.tagdoc');
        let linked = JSON.parse(await fs.readFile(linkedPath, 'utf8'));
        assert.equal(linked.metadata._taglineGoogleDocs.documentId, 'selected-doc');
        assert.equal(linked.metadata._taglineGoogleDocs.revisionId, 'r1');
        assert.equal(
          await js(
            "document.querySelector('.note-properties').textContent.includes('_taglineGoogleDocs')"
          ),
          false
        );
        await button('.note-actions button', 'Open Google Doc');
        assert.ok(
          opened.includes(
            `https://docs.google.com/document/d/selected-doc/edit?authuser=${encodeURIComponent(personalAccount.email)}`
          )
        );
        googleText = 'Google revised';
        googleRevision = 'r2';
        await button('.note-actions button', 'Refresh Google Doc');
        await wait(
          "document.querySelector('.google-docs-link-dialog')?.textContent.includes('No conflicting edits')"
        );
        await button('.google-docs-link-dialog button', 'Apply Google changes');
        await wait(
          "document.querySelector('.visual-document')?.textContent.includes('Google revised')"
        );
        linked = JSON.parse(await fs.readFile(linkedPath, 'utf8'));
        assert.equal(linked.metadata._taglineGoogleDocs.revisionId, 'r2');
        await js(`(() => {
          const element = document.querySelector('.visual-document p');
          const range = document.createRange();
          range.selectNodeContents(element);
          range.collapse(false);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          document.querySelector('.visual-document').focus();
        })()`);
        await win.webContents.insertText(' local');
        await wait(
          "document.querySelector('.visual-document')?.textContent.includes('Google revised local')"
        );
        googleText = 'Google competing';
        googleRevision = 'r3';
        await button('.note-actions button', 'Refresh Google Doc');
        await wait("!!document.querySelector('.google-docs-link-dialog fieldset')");
        await js(`(() => {
          const label = [...document.querySelectorAll('.google-docs-conflict-choice')]
            .find(item => item.textContent.includes('Keep local version'));
          label.querySelector('input').click();
        })()`);
        await button('.google-docs-link-dialog button', 'Apply Google changes');
        await wait("!document.querySelector('.google-docs-link-dialog')");
        linked = JSON.parse(await fs.readFile(linkedPath, 'utf8'));
        assert.equal(linked.content.content[0].content[0].text, 'Google revised local');
        assert.equal(
          linked.metadata._taglineGoogleDocs.base.content.content[0].content[0].text,
          'Google competing'
        );
        assert.equal(linked.metadata._taglineGoogleDocs.revisionId, 'r3');
        assert.ok(
          (await fs.readdir(path.join(vault, '.tagline', 'history', 'Google Evidence.tagdoc')))
            .length
        );
        googleText = 'Google later';
        googleRevision = 'r4';
        await button('.note-actions button', 'Refresh Google Doc');
        await wait("!!document.querySelector('.google-docs-link-dialog fieldset')");
        await js(`(() => {
          const label = [...document.querySelectorAll('.google-docs-conflict-choice')]
            .find(item => item.textContent.includes('Keep local version'));
          label.querySelector('input').click();
        })()`);
        const external = `${await fs.readFile(linkedPath, 'utf8')} `;
        await fs.writeFile(linkedPath, external);
        await button('.google-docs-link-dialog button', 'Apply Google changes');
        await wait(
          "/changed/i.test(document.querySelector('.google-docs-link-dialog [role=alert]')?.textContent || '')"
        );
        assert.equal(await fs.readFile(linkedPath, 'utf8'), external);
        console.log(
          'PASS: Apps Script, OAuth, linked Google Doc selection, refresh, conflict review and revision history (mocked Google).'
        );
        app.exit(0);
      } catch (error) {
        console.error(error);
        app.exit(1);
      }
    });
  });
  require('../electron/main.cjs');
})().catch((error) => {
  console.error(error);
  app.exit(1);
});
