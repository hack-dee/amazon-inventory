import { errorResponse, jsonResponse } from '../../_shared/http.mjs';
import {
  createAmazonListingReport,
  getAmazonListingReportStatus,
  isTerminalAmazonFailure
} from '../../_shared/sp-api.mjs';
import { findLatestPublicDriveStock } from '../../_shared/drive-stock.mjs';

function failedReportMessage(status) {
  return `Amazon report processing ended with status ${status}. Check Seller Central report permissions and listing data, then retry.`;
}

export async function onRequestPost({ params, env }) {
  try {
    if (params.id === 'listing') {
      const reportId = await createAmazonListingReport(env);
      return jsonResponse({
        id: `listing_${reportId}`,
        kind: 'listing',
        status: 'running',
        message: 'Amazon is preparing the latest India listing report; checking its status shortly.'
      }, 202);
    }
    if (params.id === 'stock') {
      const file = await findLatestPublicDriveStock();
      return jsonResponse({
        id: `stock_${file.id}`,
        kind: 'stock',
        status: 'complete',
        message: `Latest Google Drive CSV selected: ${file.name}. Loading it into the stock file slot.`
      }, 202);
    }
    return jsonResponse({ error: 'Unknown job.' }, 404);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function onRequestGet({ params, env }) {
  const { id } = params;
  const listingMatch = /^listing_([A-Za-z0-9._~-]+)$/.exec(id || '');
  if (listingMatch) {
    try {
      const report = await getAmazonListingReportStatus(env, listingMatch[1]);
      const status = report.processingStatus;
      if (status === 'DONE') {
        return jsonResponse({
          id,
          kind: 'listing',
          status: 'complete',
          message: 'Amazon listing report is ready; loading it into the listing file slot.',
          completedAt: new Date().toISOString()
        });
      }
      if (isTerminalAmazonFailure(status)) {
        return jsonResponse({ id, kind: 'listing', status: 'error', message: failedReportMessage(status) });
      }
      if (status === 'IN_QUEUE' || status === 'IN_PROGRESS') {
        return jsonResponse({
          id,
          kind: 'listing',
          status: 'running',
          message: 'Amazon is preparing the report; checking again shortly.'
        });
      }
      return jsonResponse({
        id,
        kind: 'listing',
        status: 'error',
        message: 'Amazon returned an unexpected report status. Retry later or check Seller Central reports.'
      });
    } catch (error) {
      return errorResponse(error);
    }
  }

  const stockMatch = /^stock_([A-Za-z0-9_-]+)$/.exec(id || '');
  if (stockMatch) {
    return jsonResponse({
      id,
      kind: 'stock',
      status: 'complete',
      message: 'Latest Google Drive CSV selected; loading it into the stock file slot.'
    });
  }
  return jsonResponse({ error: 'Job not found.' }, 404);
}
