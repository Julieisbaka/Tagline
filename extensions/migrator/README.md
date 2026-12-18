# Migrator

Migrator is a bundled extension using the same sandbox and permission checks as installed extensions.
Its left-ribbon button opens a declared dialog through the `tagline.dialogs` API.
Run **Convert legacy documents to JSON** after opening a vault. Conversion runs in its worker;
the generic staged-changes API handles confirmation, conflict detection, backups, and recovery.
The extension also registers a legacy Markdown provider for template conversion.
