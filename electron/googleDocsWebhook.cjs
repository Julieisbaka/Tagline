const ERROR_MESSAGES = {
  400: 'Invalid request or document title.',
  401: 'The webhook secret is incorrect. Update it in Settings.',
  405: 'The webhook requires POST. Check the deployed script version.',
  409: 'The webhook is running as a different Google account. No document was created. Reverify the selected connection in Settings.',
  413: 'The document exceeds the 5 MiB upload limit.',
  415: 'The webhook accepts only DOCX and HTML.',
  422: 'The document content is empty or incorrectly encoded.',
  500: 'The webhook encountered an unexpected error. Check Apps Script.',
  502: 'Drive could not verify the account or create the Google Doc. Check authorization, folder access, conversion support, storage, and quotas.',
  503: 'Configure WEBHOOK_SECRET, enable the advanced Google Drive service (v3), and ensure it can identify the executing account.',
};

function validateEndpoint(value) {
  if (typeof value !== 'string' || value.length > 2048) {
    throw new Error('Enter a Google Apps Script deployment URL.');
  }
  const clean = value.trim();
  let url;
  try {
    url = new URL(clean);
  } catch {
    throw new Error('Enter a valid Google Apps Script deployment URL.');
  }
  const match = /^\/macros\/(?:u\/\d+\/)?s\/([A-Za-z0-9_-]+)\/exec$/.exec(url.pathname);
  if (
    url.origin !== 'https://script.google.com' ||
    url.username ||
    url.password ||
    url.hash ||
    !match ||
    [...url.searchParams.keys()].some((key) => key !== 'authuser') ||
    url.searchParams.getAll('authuser').length > 1
  ) {
    throw new Error(
      'Use the https://script.google.com/macros/s/DEPLOYMENT_ID/exec web app URL. Only an optional authuser account hint is accepted.'
    );
  }
  // Browser account indices do not select a web app's executing account.
  return `https://script.google.com/macros/s/${match[1]}/exec`;
}

function validateTitle(value) {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > 200 ||
    /[\u0000-\u001f]/.test(value)
  ) {
    throw new Error('Use a document title of 1-200 characters without control characters.');
  }
  return value.trim();
}

function validateAccount(value) {
  if (
    !value ||
    typeof value.email !== 'string' ||
    value.email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.email) ||
    typeof value.displayName !== 'string' ||
    value.displayName.length > 200 ||
    /[\u0000-\u001f]/.test(value.displayName)
  ) {
    throw new Error(
      'The webhook did not identify a valid Google account. Update and redeploy the bundled script, then verify the connection.'
    );
  }
  return { email: value.email.toLowerCase(), displayName: value.displayName };
}

async function readReply(response, expectedCode) {
  const limit = 64 * 1024;
  if (Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel();
    throw new Error('The Google Docs webhook response is too large.');
  }
  if (!response.body) {
    throw new Error('The Google Docs webhook returned an empty response.');
  }
  const reader = response.body.getReader();
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      length += value.byteLength;
      if (length > limit) {
        throw new Error('The Google Docs webhook response is too large.');
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
  let result;
  try {
    result = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new Error(
      'The webhook did not return JSON. Deploy it for Anyone, using the /exec URL, and authorize the script.'
    );
  }
  if (
    !result ||
    typeof result !== 'object' ||
    !Number.isInteger(result.code) ||
    typeof result.ok !== 'boolean'
  ) {
    throw new Error('The Google Docs webhook returned an invalid result code.');
  }
  if (result.code !== expectedCode || !result.ok) {
    if (result.ok || !Object.hasOwn(ERROR_MESSAGES, result.code)) {
      throw new Error('The Google Docs webhook returned an unsupported result code.');
    }
    throw new Error(`Google Docs (${result.code}): ${ERROR_MESSAGES[result.code]}`);
  }
  const account = validateAccount(result.account);
  if (expectedCode === 200) {
    return { account };
  }
  const doc = result.document;
  if (
    !doc ||
    typeof doc.id !== 'string' ||
    !/^[A-Za-z0-9_-]+$/.test(doc.id) ||
    doc.url !== `https://docs.google.com/document/d/${doc.id}/edit` ||
    typeof doc.title !== 'string'
  ) {
    throw new Error('The webhook returned invalid document details. Check Drive before retrying.');
  }
  return {
    canceled: false,
    code: 201,
    account,
    document: { id: doc.id, title: doc.title, url: doc.url, accountEmail: account.email },
  };
}

module.exports = { ERROR_MESSAGES, validateEndpoint, validateTitle, validateAccount, readReply };
