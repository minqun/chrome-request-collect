let isRecording = false;
let targetTabIds = new Set();
let requestsData = [];
let mockedTabIds = new Set();

const UA_RULE_ID = 1;
const MOCK_UA = "Mozilla/5.0 (Linux; Android 13; Webview Build/TKQ1.221114.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/116.0.0.0 Mobile Safari/537.36";
const requestMap = new Map(); // to keep track of requests before completion

// Clear any stale global UA rule from older versions of this extension —
// previously the rule was registered as a dynamic rule with no tabIds filter,
// which forced every tab into the mobile UA.
chrome.declarativeNetRequest.updateDynamicRules({
  removeRuleIds: [UA_RULE_ID]
}).catch(() => {});
chrome.declarativeNetRequest.updateSessionRules({
  removeRuleIds: [UA_RULE_ID]
}).catch(() => {});

function setBadgeSafe(tabId, text, color) {
  try {
    chrome.action.setBadgeText({ text: text, tabId: tabId }, () => {
      if (chrome.runtime.lastError) {
        // ignore error (e.g. tab closed)
      } else if (color) {
        chrome.action.setBadgeBackgroundColor({ color: color, tabId: tabId }, () => {
          const _ = chrome.runtime.lastError; // ignore
        });
      }
    });
  } catch (e) {
    // ignore sync errors
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'START_RECORDING') {
    isRecording = true;
    targetTabIds.clear();
    targetTabIds.add(message.tabId);
    requestsData = []; // clear previous
    requestMap.clear(); // clear request tracking map
    sendResponse({ success: true });
  } else if (message.action === 'STOP_RECORDING') {
    isRecording = false;
    // Clear badges for all recorded tabs
    for (const tid of targetTabIds) {
      setBadgeSafe(tid, '');
    }
    targetTabIds.clear();
    sendResponse({ success: true });
  } else if (message.action === 'TOGGLE_UA') {
    const tabId = message.tabId;
    if (typeof tabId !== 'number' || tabId < 0) {
      sendResponse({ success: false, error: 'invalid tabId' });
      return;
    }
    if (message.enabled) {
      mockedTabIds.add(tabId);
    } else {
      mockedTabIds.delete(tabId);
    }
    updateUARule().then(() => {
      sendResponse({ success: true, isUaMocked: mockedTabIds.has(tabId) });
    });
    return true; // async
  } else if (message.action === 'GET_STATE') {
    const tabId = message.tabId;
    sendResponse({
      isRecording,
      targetTabId: targetTabIds.size > 0 ? Array.from(targetTabIds)[0] : null,
      isUaMocked: typeof tabId === 'number' ? mockedTabIds.has(tabId) : false
    });
  } else if (message.action === 'GET_REQUESTS') {
    sendResponse({ requests: requestsData });
  } else if (message.action === 'CLEAR_REQUESTS') {
    requestsData = [];
    requestMap.clear();
    sendResponse({ success: true });
  }
});

async function updateUARule() {
  const tabIds = Array.from(mockedTabIds);
  if (tabIds.length === 0) {
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [UA_RULE_ID]
    });
    return;
  }
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [UA_RULE_ID],
    addRules: [{
      id: UA_RULE_ID,
      priority: 1,
      action: {
        type: "modifyHeaders",
        requestHeaders: [{
          header: "User-Agent",
          operation: "set",
          value: MOCK_UA
        }]
      },
      condition: {
        tabIds: tabIds,
        resourceTypes: ["main_frame", "sub_frame", "stylesheet", "script", "image", "font", "object", "xmlhttprequest", "ping", "csp_report", "media", "websocket", "other"]
      }
    }]
  });
}

// Track new tabs opened by recorded tabs
chrome.tabs.onCreated.addListener((tab) => {
  if (isRecording && tab.openerTabId && targetTabIds.has(tab.openerTabId)) {
    targetTabIds.add(tab.id);
    setBadgeSafe(tab.id, 'REC', '#ff0000');
  }
});

chrome.webNavigation.onCreatedNavigationTarget.addListener((details) => {
  if (isRecording && targetTabIds.has(details.sourceTabId)) {
    targetTabIds.add(details.tabId);
    setBadgeSafe(details.tabId, 'REC', '#ff0000');
  }
});

// Also track navigation events to catch early redirects or tabs that open without openerTabId in some cases
chrome.webNavigation.onBeforeNavigate.addListener((details) => {
  if (isRecording && targetTabIds.has(details.tabId)) {
    // Just ensures we are still tracking it
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  if (targetTabIds.has(tabId)) {
    targetTabIds.delete(tabId);
  }
  if (mockedTabIds.has(tabId)) {
    mockedTabIds.delete(tabId);
    updateUARule();
  }
});

// Intercept Network Requests
chrome.webRequest.onBeforeRequest.addListener(
  (details) => {
    // Top-level navigations (like clicking a link that opens a new tab or redirects) might have tabId = -1
    // or tabId of a new tab that isn't fully registered in our targetTabIds yet.
    // But if it's initiated by a tab we are recording, we want to catch it.
    if (isRecording && targetTabIds.has(details.tabId)) {
      requestMap.set(details.requestId, { ...details, statusCode: 'pending', startTime: details.timeStamp });
      recordOrUpdateRequest(details.requestId);
    }
  },
  { urls: ["<all_urls>"] },
  ["requestBody"]
);

chrome.webRequest.onSendHeaders.addListener(
  (details) => {
    // This is useful because sometimes onBeforeRequest misses things if they come from cache
    // or if the redirect happens at the HTTP level
    if (isRecording && (targetTabIds.has(details.tabId) || requestMap.has(details.requestId))) {
      if (requestMap.has(details.requestId)) {
        Object.assign(requestMap.get(details.requestId), details);
      } else {
        requestMap.set(details.requestId, { ...details, statusCode: 'pending', startTime: details.timeStamp });
      }
      recordOrUpdateRequest(details.requestId);
    }
  },
  { urls: ["<all_urls>"] },
  ["requestHeaders", "extraHeaders"]
);

chrome.webRequest.onHeadersReceived.addListener(
  (details) => {
    if (isRecording && targetTabIds.has(details.tabId)) {
      if (requestMap.has(details.requestId)) {
        Object.assign(requestMap.get(details.requestId), details);
      } else {
        requestMap.set(details.requestId, { ...details, startTime: details.timeStamp });
      }
      recordOrUpdateRequest(details.requestId);
    }
  },
  { urls: ["<all_urls>"] },
  ["responseHeaders", "extraHeaders"]
);

chrome.webRequest.onResponseStarted.addListener(
  (details) => {
    if (isRecording && targetTabIds.has(details.tabId)) {
      if (requestMap.has(details.requestId)) {
        Object.assign(requestMap.get(details.requestId), details);
      } else {
        requestMap.set(details.requestId, details);
      }
      recordOrUpdateRequest(details.requestId);
    }
  },
  { urls: ["<all_urls>"] }
);

chrome.webRequest.onBeforeRedirect.addListener(
  (details) => {
    // Sometimes redirect happens before tabId is properly associated in new tabs,
    // or tabId is -1 if it's a top-level navigation that hasn't committed to a tab yet.
    if (isRecording && (targetTabIds.has(details.tabId) || requestMap.has(details.requestId))) {
      // In onBeforeRedirect, the details.url is the OLD URL (the one getting 302'd), 
      // and details.redirectUrl is the NEW URL.
      // We must push the old URL record as a 302 now, because the requestId will be reused for the new URL.
      
      const oldDetails = {
        ...details,
        statusCode: details.statusCode || 302 // ensure it's marked as a redirect
      };
      
      // Update existing pending request for this URL to be a 302 with a redirect URL
      recordOrUpdateRequest(details.requestId, oldDetails);

      // Clear the map for this requestId so the next onBeforeRequest for the new URL starts fresh
      requestMap.delete(details.requestId);
    }
  },
  { urls: ["<all_urls>"] }
);

chrome.webRequest.onCompleted.addListener(
  (details) => {
    if (isRecording && (targetTabIds.has(details.tabId) || requestMap.has(details.requestId))) {
      // If we already recorded this exact URL as a redirect (e.g. 302), don't overwrite it with a 200/Completed status
      const existing = requestsData.find(r => r.id === details.requestId && r.url === details.url);
      if (existing && existing.statusCode >= 300 && existing.statusCode < 400 && existing.redirectUrl) {
        return; // It's already recorded correctly as a redirect
      }

      if (requestMap.has(details.requestId)) {
        Object.assign(requestMap.get(details.requestId), details);
      } else {
        requestMap.set(details.requestId, details);
      }
      recordOrUpdateRequest(details.requestId);
    }
  },
  { urls: ["<all_urls>"] }
);

chrome.webRequest.onErrorOccurred.addListener(
  (details) => {
    if (isRecording && (targetTabIds.has(details.tabId) || requestMap.has(details.requestId))) {
      if (requestMap.has(details.requestId)) {
        Object.assign(requestMap.get(details.requestId), details);
      } else {
        requestMap.set(details.requestId, details);
      }
      const req = requestMap.get(details.requestId);
      req.statusCode = req.statusCode || 0; // 0 for error
      recordOrUpdateRequest(details.requestId);
    }
  },
  { urls: ["<all_urls>"] }
);

// Helper to convert array of header objects to a key-value object
function formatHeaders(headersArray) {
  if (!headersArray) return {};
  const result = {};
  for (const h of headersArray) {
    result[h.name] = h.value || '';
  }
  return result;
}

// Helper to extract mimeType from headers
function getMimeType(headersArray) {
  if (!headersArray) return null;
  const cType = headersArray.find(h => h.name.toLowerCase() === 'content-type');
  if (cType && cType.value) {
    return cType.value.split(';')[0].trim();
  }
  return null;
}

// Helper to estimate body size from Content-Length
function getResponseBodySize(headersArray) {
  if (!headersArray) return 0;
  const cLen = headersArray.find(h => h.name.toLowerCase() === 'content-length');
  return cLen && cLen.value ? parseInt(cLen.value, 10) : 0;
}

function recordOrUpdateRequest(requestId, explicitDetails) {
  const details = explicitDetails || requestMap.get(requestId);
  if (!details) return;

  try {
    const urlObj = new URL(details.url);
    
    // Check if there is already a completed/recorded request with the same ID AND same URL
    // Important: we must match both because a redirected request reuses the same requestId for a new URL.
    const index = requestsData.findIndex(r => r.id === requestId && r.url === details.url);
    
    // Map to JSON format structure based on user requirements
    const isRedirect = details.statusCode >= 300 && details.statusCode < 400;
    const reqObj = {
      // standard fields
      id: details.requestId,
      url: details.url,
      domain: urlObj.hostname,
      method: details.method,
      type: details.type,
      statusCode: details.statusCode,
      timestamp: details.timeStamp,
      tabId: details.tabId,
      redirectUrl: details.redirectUrl || null,
      
      // JSON target structure fields
      recordId: details.requestId,
      requestURL: details.url,
      host: urlObj.hostname,
      sourceType: details.type,
      isRedirect: isRedirect,
      redirectTargetURL: details.redirectUrl || null,
      startTime: details.startTime || details.timeStamp,
      endTime: details.timeStamp, // will update until completed
      duration: (details.timeStamp - (details.startTime || details.timeStamp)),
      requestHeaders: formatHeaders(details.requestHeaders),
      responseHeaders: formatHeaders(details.responseHeaders),
      mimeType: getMimeType(details.responseHeaders) || details.type,
      responseBodySize: getResponseBodySize(details.responseHeaders),
      requestBody: details.requestBody ? (details.requestBody.formData || details.requestBody.raw) : null,
      method: details.method
    };

    if (index >= 0) {
      // If we're updating a pending request with a 302, make sure we keep the redirectUrl
      if (reqObj.redirectUrl) {
        requestsData[index].redirectUrl = reqObj.redirectUrl;
        requestsData[index].redirectTargetURL = reqObj.redirectUrl;
      }
      // Keep earlier startTime if already set
      if (requestsData[index].startTime) {
        reqObj.startTime = requestsData[index].startTime;
        reqObj.duration = reqObj.endTime - reqObj.startTime;
      } else {
        reqObj.duration = reqObj.endTime - reqObj.startTime;
      }
      
      // Merge headers so we don't lose request headers when response headers arrive
      reqObj.requestHeaders = Object.keys(reqObj.requestHeaders).length ? reqObj.requestHeaders : requestsData[index].requestHeaders;
      reqObj.responseHeaders = Object.keys(reqObj.responseHeaders).length ? reqObj.responseHeaders : requestsData[index].responseHeaders;
      reqObj.mimeType = getMimeType(details.responseHeaders) || requestsData[index].mimeType;
      reqObj.responseBodySize = getResponseBodySize(details.responseHeaders) || requestsData[index].responseBodySize;
      reqObj.requestBody = reqObj.requestBody || requestsData[index].requestBody;
      
      requestsData[index] = reqObj;
    } else {
      requestsData.push(reqObj);
    }
  } catch (e) {
    // ignore invalid URLs
  }
}