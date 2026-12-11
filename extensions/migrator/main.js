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
<p id="description">Markdown editing and inline-tag migration are retired. Reopen an older vault to run the backup-preserving JSON conversion wizard.</p>
<p>The conversion report is saved inside your vault at <code>.tagline/migrations/markdown-to-json.json</code>. It lists converted notes, notes kept as legacy Markdown, and content needing review.</p>
<p>Exact Markdown originals remain in <code>.tagline/migrations/markdown-originals</code> as well as the sibling vault backup. Legacy Markdown can still be read in Tagline.</p>
</body></html>`;

await tagline.commands.register('open-migrator', async () => {
  await tagline.panels.setHtml(PANEL_ID, html);
  await tagline.panels.show(PANEL_ID);
});
