# Migrator

Migrator is a bundled extension using the same sandbox and permission checks as installed extensions.
Its left-ribbon button opens a declared dialog through the `tagline.dialogs` API.
Use **Upgrade flows to version 2** to migrate version 1 flows in the current vault.
Migrator validates each version 1 flow, changes only its version field, and asks for
confirmation before applying changes to a staged vault. The original vault is retained
as a sibling backup. If a flow cannot be read or validated, no changes are applied.
Importer handles conversion from other document formats.
