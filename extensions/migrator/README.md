# Migrator

Migrator is a first-party core extension for moving data from older Tagline versions.
Its bundled conversion modules handle legacy document conversion. The application coordinates
staging, backups, validation, and recovery before opening an older vault. The same document
converter is used for Pandoc imports; unsafe conversions are rejected rather than overwritten.
