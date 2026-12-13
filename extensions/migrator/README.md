# Migrator

Migrator is a bundled extension using the same sandbox and permission checks as installed extensions.
Its left-ribbon button opens a declared dialog through the ordinary `tagline.dialogs` API,
without replacing the built-in sidebar.
Run **Convert legacy documents to JSON** after opening a vault. Conversion runs in its worker;
the generic staged-changes API handles confirmation, conflict detection, backups, and recovery.
Reports and exact originals are saved in `.tagline/extensions/migrator/`. Unsafe conversions
are left unchanged. The extension also registers a legacy Markdown provider for template conversion.

`npm run build`, `npm run dev`, and `npm test` build its self-contained worker entry script.
After changing its source while developing, run `node scripts/build-extensions.cjs` and reload
extensions. It requires the ordinary `api`, `ui`, `vault:read`, and `vault:write` grants; disabling
or revoking grants does not fall back to privileged application conversion.
