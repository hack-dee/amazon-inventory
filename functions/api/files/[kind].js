import { errorResponse, jsonResponse } from '../../_shared/http.mjs';
import { downloadPublicDriveStock } from '../../_shared/drive-stock.mjs';
import { downloadAmazonListingDocument } from '../../_shared/sp-api.mjs';

const TEMPLATE_NAME = 'PriceAndQuantity (6).xlsm';
const TEMPLATE_CONTENT_TYPE = 'application/vnd.ms-excel.sheet.macroEnabled.12';

function fileResponse(bytes, filename, contentType, extraHeaders = {}) {
  return new Response(bytes, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders
    }
  });
}

export async function onRequestGet({ params, request, env }) {
  const { kind } = params;
  if (kind === 'template') {
    if (!env.TEMPLATES) {
      return jsonResponse({
        error: `The private template store is not configured. Bind a private R2 bucket as TEMPLATES, or select ${TEMPLATE_NAME} manually.`
      }, 503);
    }
    try {
      const object = await env.TEMPLATES.get(TEMPLATE_NAME);
      if (!object) {
        return jsonResponse({
          error: `The private R2 bucket does not contain ${TEMPLATE_NAME}. Upload the workbook to that bucket or select it manually.`
        }, 404);
      }
      return new Response(object.body, {
        status: 200,
        headers: {
          'Content-Type': TEMPLATE_CONTENT_TYPE,
          'Content-Disposition': `attachment; filename="${TEMPLATE_NAME}"`,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff'
        }
      });
    } catch {
      return jsonResponse({ error: 'Could not read the default workbook from the private R2 template bucket.' }, 502);
    }
  }

  const jobId = new URL(request.url).searchParams.get('jobId') || '';
  if (kind === 'listing') {
    const match = /^listing_([A-Za-z0-9._~-]+)$/.exec(jobId);
    if (!match) return jsonResponse({ error: 'A valid completed Amazon report job ID is required.' }, 400);
    try {
      const { bytes, compressed } = await downloadAmazonListingDocument(env, match[1]);
      return fileResponse(
        bytes,
        'seller-listing-latest.csv',
        'text/csv; charset=utf-8',
        compressed ? { 'X-Report-Compression': 'gzip' } : {}
      );
    } catch (error) {
      return errorResponse(error);
    }
  }
  if (kind === 'stock') {
    const match = /^stock_([A-Za-z0-9_-]+)$/.exec(jobId);
    if (!match) return jsonResponse({ error: 'A valid Google Drive stock job ID is required.' }, 400);
    try {
      const bytes = await downloadPublicDriveStock(match[1]);
      return fileResponse(bytes, 'drive-stock-latest.csv', 'text/csv; charset=utf-8');
    } catch (error) {
      return errorResponse(error);
    }
  }
  return jsonResponse({ error: 'Not found.' }, 404);
}
