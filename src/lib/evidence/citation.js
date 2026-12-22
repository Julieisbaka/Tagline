const YEAR = /^\d{1,4}(?:\s*(?:BCE|BC))?$/i;

export function validateCitation({
  author,
  year,
  title = '',
  publication = '',
  url = '',
  accessed = '',
}) {
  if (
    typeof author !== 'string' ||
    !author.trim() ||
    typeof year !== 'string' ||
    !YEAR.test(year)
  ) {
    throw new Error('Enter an author and a year, such as 2024 or 399 BCE.');
  }
  for (const [field, value] of Object.entries({ title, publication, url, accessed })) {
    if (typeof value !== 'string') {
      throw new Error(`Citation ${field} must be text.`);
    }
  }
  if (url.trim()) {
    let parsed;
    try {
      parsed = new URL(url.trim());
    } catch {
      throw new Error('Enter a valid citation URL.');
    }
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      throw new Error('Use an HTTP or HTTPS citation URL.');
    }
  }
}

/** Assume 20xx unless that year is still in the future, then assume 19xx. */
export function expandTwoDigitYear(yearNum, currentYear = new Date().getFullYear()) {
  const assumed = Math.floor(currentYear / 100) * 100 + Number(yearNum);
  return assumed > currentYear ? assumed - 100 : assumed;
}

export function isValidIsbn(value) {
  const digits = String(value).replace(/[-\s]/g, '').toUpperCase();
  if (/^\d{9}[\dX]$/.test(digits)) {
    const sum = [...digits].reduce(
      (total, char, index) => total + (char === 'X' ? 10 : Number(char)) * (10 - index),
      0
    );
    return sum % 11 === 0;
  }
  if (/^\d{13}$/.test(digits)) {
    const sum = [...digits].reduce(
      (total, char, index) => total + Number(char) * (index % 2 ? 3 : 1),
      0
    );
    return sum % 10 === 0;
  }
  return false;
}
