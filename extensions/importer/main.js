import { importDocx } from './docx.js';
import { importPdf } from './pdf.js';

await tagline.documents.registerImporter('docx', importDocx);
await tagline.documents.registerImporter('pdf', importPdf);
