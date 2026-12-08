const PANEL_ID = 'migrator-panel';

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><style>
body{font:14px/1.5 system-ui,sans-serif;margin:0;padding:12px;color:#222}
h2{font-size:16px;margin:0 0 8px}
p{margin:0 0 12px}
button{padding:8px 12px;cursor:pointer}
#status{margin-top:10px;white-space:pre-wrap}
</style></head><body>
<h2 id="title">Migrator</h2>
<p id="description">Move legacy inline #tags from note text into each note's frontmatter tags property. A backup is created before any document is changed.</p>
<button id="run" type="button">Migrate inline tags</button>
<div id="status" role="status" aria-live="polite"></div>
<script>
const status = document.getElementById('status');
const button = document.getElementById('run');
taglineWebview.onMessage((message) => {
  if (message.type === 'result') {
    status.textContent = message.ok
      ? message.accepted
        ? 'Migration complete. The app will reload with the upgraded vault.'
        : 'Migration cancelled; no files were changed.'
      : 'Migration failed: ' + message.error;
    button.disabled = false;
  }
});
button.addEventListener('click', () => {
  status.textContent = 'Preparing migration...';
  button.disabled = true;
  taglineWebview.postMessage({ action: 'migrate' });
});
taglineWebview.postMessage({ ready: true });
</script></body></html>`;

tagline.panels.onMessage(PANEL_ID, async (message) => {
  if (message?.action !== 'migrate') {
    return;
  }
  try {
    const accepted = await tagline.vault.migrate();
    await tagline.panels.postMessage(PANEL_ID, {
      type: 'result',
      ok: true,
      accepted: Boolean(accepted),
    });
  } catch (error) {
    await tagline.panels.postMessage(PANEL_ID, {
      type: 'result',
      ok: false,
      error: String(error?.message || error),
    });
  }
});

await tagline.commands.register('open-migrator', async () => {
  await tagline.panels.setHtml(PANEL_ID, html);
  await tagline.panels.show(PANEL_ID);
});
