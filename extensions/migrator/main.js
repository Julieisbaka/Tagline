const DIALOG_ID = 'migrator-dialog';

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><style>
h2{font-size:16px;margin:0 0 8px}
p{margin:0 0 12px}
button{padding:8px 12px;cursor:pointer}
#status{margin-top:10px;white-space:pre-wrap}
</style></head><body>
<h2 id="title">Migrator</h2>
<p>There are no optional migrations available for this version.</p>
</body></html>`;

await tagline.commands.register('open-migrator', async () => {
  await tagline.dialogs.setHtml(DIALOG_ID, html);
  await tagline.dialogs.show(DIALOG_ID);
});
