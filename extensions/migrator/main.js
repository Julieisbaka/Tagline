import { migrateFlows } from './flows.js';

const DIALOG_ID = 'migrator-dialog';
let migrating = false;

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><style>
h2{font-size:16px;margin:0 0 8px}
p{margin:0 0 12px}
button{padding:8px 12px;cursor:pointer}
#status{margin-top:10px;white-space:pre-wrap}
</style></head><body>
<h2 id="title">Migrator</h2>
<p>Upgrade version 1 flows in this vault to version 2. A backup is created before changes are applied.</p>
<button id="migrate">Upgrade flows to version 2</button>
<div id="status" role="status"></div>
<script>
const button = document.getElementById('migrate');
const status = document.getElementById('status');
button.onclick = () => {
  button.disabled = true;
  status.textContent = 'Checking flows...';
  taglineWebview.postMessage({ action: 'migrate-flows' });
};
taglineWebview.onMessage(message => {
  if (message.type === 'result') {
    status.textContent = message.message;
    button.disabled = false;
  }
});
</script>
</body></html>`;

await tagline.dialogs.onMessage(DIALOG_ID, async (message) => {
  if (message?.action !== 'migrate-flows' || migrating) {
    return;
  }
  migrating = true;
  try {
    await tagline.vault.flush();
    const snapshot = await tagline.vault.stagedSnapshot();
    const changes = migrateFlows(snapshot);
    if (!changes.length) {
      await tagline.dialogs.postMessage(DIALOG_ID, {
        type: 'result',
        message: 'No version 1 flows found.',
      });
      return;
    }
    const result = await tagline.vault.applyStagedChanges({
      token: snapshot.token,
      title: 'Upgrade flows to version 2',
      description: `Upgrade ${changes.length} flow file${changes.length === 1 ? '' : 's'} from version 1 to version 2.`,
      changes,
    });
    if (result.canceled) {
      await tagline.dialogs.postMessage(DIALOG_ID, {
        type: 'result',
        message: 'Migration canceled. No files were changed.',
      });
    }
  } catch (error) {
    await tagline.dialogs.postMessage(DIALOG_ID, {
      type: 'result',
      message: `Migration failed: ${error.message}`,
    });
  } finally {
    migrating = false;
  }
});

await tagline.commands.register('open-migrator', async () => {
  await tagline.dialogs.setHtml(DIALOG_ID, html);
  await tagline.dialogs.show(DIALOG_ID);
});
