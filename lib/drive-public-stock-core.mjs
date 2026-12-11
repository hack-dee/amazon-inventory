export const DRIVE_FOLDER_ID = '16JhBzj-A1vbSyLPZSfhG2n4xBEnSciaT';
export const DRIVE_FOLDER_URL = `https://drive.google.com/embeddedfolderview?id=${DRIVE_FOLDER_ID}`;

function decodeHtmlText(value) {
  return value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (entity, number) => {
      const codePoint = Number(number);
      return codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : entity;
    })
    .replace(/&#x([\da-f]+);/gi, (entity, number) => {
      const codePoint = Number.parseInt(number, 16);
      return codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : entity;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

export function parsePublicDriveFolder(html) {
  const entryPattern = /<div\b(?=[^>]*\bclass="[^"]*\bflip-entry(?:\s|")[^"]*")[^>]*>/gi;
  const entries = Array.from(html.matchAll(entryPattern));
  if (!entries.length) {
    throw new Error('Could not read the public Google Drive folder listing. Confirm the folder is shared with anyone who has the link.');
  }

  const files = entries.map((entry, index) => {
    const id = entry[0].match(/\bid="entry-([A-Za-z0-9_-]+)"/)?.[1];
    const start = entry.index + entry[0].length;
    const end = entries[index + 1]?.index ?? html.length;
    const markup = html.slice(start, end);
    const nameMarkup = markup.match(/<div class="flip-entry-title">([\s\S]*?)<\/div>/i)?.[1];
    const name = nameMarkup ? decodeHtmlText(nameMarkup) : '';
    if (!id || !name) {
      throw new Error('Google Drive changed its folder listing format. The latest CSV could not be identified safely.');
    }
    return { id, name };
  });
  const csvFiles = files.filter(file => /\.csv$/i.test(file.name));
  if (!csvFiles.length) {
    throw new Error('The public Google Drive folder has no visible CSV files.');
  }
  return csvFiles;
}
