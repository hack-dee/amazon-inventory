export function normalizeHeader(value) {
  return String(value ?? '')
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function delimiterFor(text) {
  const lines = text.split(/\r?\n/).filter(line => line.trim()).slice(0, 12);
  const options = ['\t', ',', ';', '|'];
  return options
    .map(delimiter => {
      const counts = lines.map(line => {
        let count = 1;
        let quoted = false;
        for (let i = 0; i < line.length; i += 1) {
          if (line[i] === '"') {
            if (quoted && line[i + 1] === '"') i += 1;
            else quoted = !quoted;
          } else if (!quoted && line[i] === delimiter) {
            count += 1;
          }
        }
        return count;
      });
      const average = counts.reduce((sum, count) => sum + count, 0) / (counts.length || 1);
      const variance = counts.reduce((sum, count) => sum + (count - average) ** 2, 0) / (counts.length || 1);
      return { delimiter, score: average > 1 ? average * 10 - variance : -1 };
    })
    .sort((a, b) => b.score - a.score)[0].delimiter;
}

export function parseDelimited(text, { delimiter = delimiterFor(text), quotedFields = true } = {}) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quotedFields && quoted) {
      if (char === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
    } else if (quotedFields && char === '"' && cell.length === 0) {
      quoted = true;
    } else if (char === delimiter) {
      row.push(cell);
      cell = '';
    } else if (char === '\n') {
      row.push(cell.replace(/\r$/, ''));
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += char;
    }
  }
  row.push(cell.replace(/\r$/, ''));
  rows.push(row);
  while (rows.length && rows.at(-1).every(value => !String(value).trim())) rows.pop();
  if (quotedFields && quoted) throw new Error('The downloaded file has an unterminated quoted field.');
  return rows;
}

function locateHeader(headers, aliases, fuzzy) {
  const normalized = headers.map(normalizeHeader);
  let matches = normalized.flatMap((header, index) => aliases.includes(header) ? [index] : []);
  if (matches.length === 0 && fuzzy) {
    matches = normalized.flatMap((header, index) => fuzzy(header) ? [index] : []);
  }
  if (matches.length !== 1) return -1;
  return matches[0];
}

function numericValue(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const result = Number(text.replace(/[,₹$\s]/g, ''));
  return Number.isFinite(result) ? result : null;
}

function decodeText(buffer) {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(buffer.subarray(2));
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(buffer.subarray(2));
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(buffer).replace(/^\uFEFF/, '');
}

function validateRows(rows, skuIndex, valueIndex, label) {
  if (rows.length < 2) throw new Error(`${label} contains a header but no data rows.`);
  const data = rows.slice(1).filter(row => row.some(value => String(value ?? '').trim()));
  if (!data.length) throw new Error(`${label} contains no usable data rows.`);
  let valid = 0;
  for (const [index, row] of data.entries()) {
    const sku = String(row[skuIndex] ?? '').trim();
    const value = numericValue(row[valueIndex]);
    if (!sku || value === null || value < 0) {
      throw new Error(`${label} has an invalid SKU or numeric value on data row ${index + 2}.`);
    }
    valid += 1;
  }
  if (!valid) throw new Error(`${label} contains no compatible data rows.`);
  return { headers: rows[0], rows: data };
}

export function validateListing(buffer) {
  let rows;
  try {
    rows = parseDelimited(decodeText(buffer), { delimiter: '\t', quotedFields: false });
  } catch (error) {
    throw new Error(`The Seller Central report is not a readable text/CSV file: ${error.message}`);
  }
  const headers = rows[0] ?? [];
  const skuIndex = locateHeader(headers, [
    'sku', 'sellersku', 'variantsku', 'merchantsku', 'contributionsku'
  ]);
  const priceIndex = locateHeader(headers, ['price', 'sellingprice', 'saleprice', 'yourprice', 'mrpprice', 'offerprice']);
  if (skuIndex < 0 || priceIndex < 0 || skuIndex === priceIndex) {
    throw new Error('The Seller Central report must contain one unambiguous SKU column and one Price column.');
  }
  return validateRows(rows, skuIndex, priceIndex, 'The Seller Central report');
}

export function validateStock(buffer) {
  let rows;
  try {
    rows = parseDelimited(decodeText(buffer));
  } catch (error) {
    throw new Error(`The Google Drive stock file is not a readable CSV: ${error.message}`);
  }
  const headers = rows[0] ?? [];
  const skuIndex = locateHeader(headers, [
    'sku', 'sellersku', 'variantsku', 'merchantsku', 'contributionsku'
  ]);
  const onHandIndex = locateHeader(headers, ['onhandcurrent'], header => header.includes('onhand') && header.includes('current'));
  if (skuIndex < 0 || onHandIndex < 0 || skuIndex === onHandIndex) {
    throw new Error('The Google Drive stock file must contain one unambiguous SKU column and one “On hand (current)” column.');
  }
  return validateRows(rows, skuIndex, onHandIndex, 'The Google Drive stock file');
}
