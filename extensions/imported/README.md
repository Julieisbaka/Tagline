# Imported

Imported is a core extension for importing DOCX and text-based PDF files directly into
`.tagdoc` JSON documents. Enable it under Settings > Extensions and use **Import document**.
The source file is never modified. No Markdown intermediate or external converter is used.

It uses the ordinary `api` permission and the same sandbox and limits as any other
extension. The app supplies only the bytes of a user-selected file; the extension has
no filesystem, network, editor, or vault permissions.

DOCX supports paragraphs, headings, common inline formatting, hyperlinks, lists, and
tables. Tracked changes use the accepted state. Footnotes and endnotes are appended as
ordinary text. Images, comments, headers, footers, and page layout are not retained.
PDF support extracts text in file reading order, not formatting or page layout.
Scanned/image-only PDFs need external OCR. Password-protected PDFs are not supported.
Always review warnings and verify quotations against the original.

Inputs are limited to 20 MB. DOCX XML expansion is limited to 32 MB; PDF imports allow
up to 1,000 pages and 1,000,000 text characters. The normal extension result-size and
execution-time limits also apply.

Run `node scripts/build-extensions.cjs` to build its self-contained worker bundle.
