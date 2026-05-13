let allRequests = [];

document.addEventListener('DOMContentLoaded', () => {
  loadData();

  document.getElementById('btn-refresh').addEventListener('click', loadData);
  document.getElementById('btn-clear').addEventListener('click', () => {
    chrome.runtime.sendMessage({ action: 'CLEAR_REQUESTS' }, () => {
      loadData();
    });
  });
  document.getElementById('btn-export-csv').addEventListener('click', exportCSV);
  document.getElementById('btn-export-json').addEventListener('click', exportJSON);
});

function loadData() {
  chrome.runtime.sendMessage({ action: 'GET_REQUESTS' }, (response) => {
    allRequests = response.requests || [];
    renderDashboard();
  });
}

function renderDashboard() {
  // Stats
  document.getElementById('stat-total').innerText = allRequests.length;
  document.getElementById('stat-2xx').innerText = allRequests.filter(r => r.statusCode >= 200 && r.statusCode < 300).length;
  document.getElementById('stat-3xx').innerText = allRequests.filter(r => r.statusCode >= 300 && r.statusCode < 400).length;
  document.getElementById('stat-error').innerText = allRequests.filter(r => r.statusCode >= 400 || r.statusCode === 0).length;

  // Group by Domain
  const grouped = {};
  allRequests.forEach(req => {
    if (!grouped[req.domain]) {
      grouped[req.domain] = [];
    }
    grouped[req.domain].push(req);
  });

  const domainListEl = document.getElementById('domain-list');
  domainListEl.innerHTML = '';

  Object.keys(grouped).sort().forEach(domain => {
    const reqs = grouped[domain];
    
    const domainGroup = document.createElement('div');
    domainGroup.className = 'domain-group';
    
    const header = document.createElement('div');
    header.className = 'domain-header';
    header.innerHTML = `<strong>${domain}</strong> <span class="badge">${reqs.length} requests</span>`;
    
    const content = document.createElement('div');
    content.className = 'domain-content';
    content.style.display = 'none';
    
    // Sort requests by timestamp
    reqs.sort((a, b) => a.timestamp - b.timestamp);
    
    const table = document.createElement('table');
    table.innerHTML = `
      <thead>
        <tr>
          <th>Method</th>
          <th>Status</th>
          <th>Type</th>
          <th>URL</th>
        </tr>
      </thead>
      <tbody>
        ${reqs.map(r => {
          let typeTags = '';
          if (r.type === 'sub_frame') {
            typeTags = '<span class="badge badge-iframe">iframe</span>';
          } else if (r.type === 'image') {
            typeTags = '<span class="badge badge-image">image</span>';
          }

          return `
          <tr class="status-${getStatusCategory(r.statusCode)}">
            <td>${r.method}</td>
            <td>${r.statusCode === 0 ? 'Failed' : r.statusCode}</td>
            <td>${r.type} ${typeTags}</td>
            <td class="url-cell" title="${r.url}">${r.url}${r.redirectUrl ? `<br><small style="color: #6c757d;">→ Redirects to: ${r.redirectUrl}</small>` : ''}</td>
          </tr>
          `;
        }).join('')}
      </tbody>
    `;
    
    content.appendChild(table);
    
    header.addEventListener('click', () => {
      content.style.display = content.style.display === 'none' ? 'block' : 'none';
    });
    
    domainGroup.appendChild(header);
    domainGroup.appendChild(content);
    domainListEl.appendChild(domainGroup);
  });
}

function getStatusCategory(code) {
  if (code >= 200 && code < 300) return 'success';
  if (code >= 300 && code < 400) return 'warning';
  return 'error';
}

function exportCSV() {
  if (allRequests.length === 0) return alert('No data to export');
  
  const headers = ['Timestamp', 'Method', 'Domain', 'URL', 'Status Code', 'Type', 'Redirect URL'];
  const rows = allRequests.map(r => [
    new Date(r.timestamp).toISOString(),
    r.method,
    r.domain,
    r.url,
    r.statusCode,
    r.type,
    r.redirectUrl || ''
  ]);
  
  let csvContent = "\uFEFF" 
    + headers.join(",") + "\r\n" 
    + rows.map(e => e.map(item => `"${String(item).replace(/"/g, '""')}"`).join(",")).join("\r\n");
    
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  
  const link = document.createElement("a");
  link.setAttribute("href", url);
  link.setAttribute("download", `network_requests_${new Date().getTime()}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function exportJSON() {
  if (allRequests.length === 0) return alert('No data to export');
  
  const formattedRequests = allRequests.map(r => {
    return {
      responseHeaders: r.responseHeaders || {},
      requestBody: r.requestBody || null,
      requestURL: r.requestURL || r.url,
      isRedirect: !!r.isRedirect,
      mimeType: r.mimeType || r.type,
      requestHeaders: r.requestHeaders || {},
      sourceType: r.sourceType || r.type,
      host: r.host || r.domain,
      redirectTargetURL: r.redirectTargetURL || r.redirectUrl || null,
      endTime: r.endTime || r.timestamp,
      statusCode: r.statusCode === 0 ? null : r.statusCode,
      recordId: r.recordId || r.id,
      duration: r.duration || 0,
      responseBodySize: r.responseBodySize || 0,
      startTime: r.startTime || r.timestamp,
      method: r.method
    };
  });

  const exportData = {
    requests: formattedRequests
  };

  const jsonContent = JSON.stringify(exportData, null, 2);
  const blob = new Blob([jsonContent], { type: 'application/json;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  
  const link = document.createElement("a");
  link.setAttribute("href", url);
  link.setAttribute("download", `ads_network_log_${formatDateForFilename(new Date())}.json`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function formatDateForFilename(date) {
  const pad = (n) => n.toString().padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}