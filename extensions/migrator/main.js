import { migrateMarkdown } from './documentMigration.js';
import { convertMarkdownVault, REPORT } from './vaultMigration.js';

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
<p>Use the command palette's <b>Convert legacy documents to JSON</b> command to prepare a conversion. Tagline asks before applying the staged changes and keeps the original vault as a sibling backup.</p>
<p>The report and exact originals are saved in <code>.tagline/extensions/migrator/</code>. Unsafe notes stay unchanged as read-only plain text.</p>
</body></html>`;

await tagline.documents.registerImporter('markdown', migrateMarkdown);
await tagline.commands.register('convert-documents', async () => {
  const snapshot = await tagline.vault.stagedSnapshot();
  const result = await convertMarkdownVault(snapshot);
  const committed = await tagline.vault.applyStagedChanges({
    token: snapshot.token,
    title: 'Convert legacy documents to JSON',
    description: `${result.summary}\nReport: ${REPORT}`,
    changes: result.changes,
  });
  if (committed.canceled) {
    await tagline.notify('Conversion canceled. No documents were changed.');
  }
});

await tagline.commands.register('open-migrator', async () => {
  await tagline.panels.setHtml(PANEL_ID, html);
  await tagline.panels.show(PANEL_ID);
});
