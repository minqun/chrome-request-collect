document.addEventListener('DOMContentLoaded', async () => {
  const uaToggle = document.getElementById('ua-toggle');
  const autoReload = document.getElementById('auto-reload');
  const btnRecord = document.getElementById('btn-record');
  const btnStop = document.getElementById('btn-stop');
  const btnDashboard = document.getElementById('btn-dashboard');

  const activeTabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const currentTabId = activeTabs[0] && activeTabs[0].id;

  // Load state
  chrome.runtime.sendMessage({ action: 'GET_STATE', tabId: currentTabId }, (state) => {
    uaToggle.checked = !!state.isUaMocked;
    if (state.isRecording) {
      btnRecord.style.display = 'none';
      btnStop.style.display = 'inline-block';
    }
  });

  uaToggle.addEventListener('change', (e) => {
    chrome.runtime.sendMessage({
      action: 'TOGGLE_UA',
      enabled: e.target.checked,
      tabId: currentTabId
    });
  });

  btnRecord.addEventListener('click', async () => {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tabs.length > 0) {
      chrome.runtime.sendMessage({ action: 'START_RECORDING', tabId: tabs[0].id }, () => {
        btnRecord.style.display = 'none';
        btnStop.style.display = 'inline-block';
        
        try {
          chrome.action.setBadgeText({ text: 'REC', tabId: tabs[0].id }, () => {
            const _ = chrome.runtime.lastError;
          });
          chrome.action.setBadgeBackgroundColor({ color: '#ff0000', tabId: tabs[0].id }, () => {
            const _ = chrome.runtime.lastError;
          });
        } catch(e) {}
        
        if (autoReload && autoReload.checked) {
          chrome.tabs.reload(tabs[0].id);
        }
      });
    }
  });

  btnStop.addEventListener('click', () => {
    chrome.runtime.sendMessage({ action: 'STOP_RECORDING' }, () => {
      btnRecord.style.display = 'inline-block';
      btnStop.style.display = 'none';
      try {
        chrome.action.setBadgeText({ text: '' }, () => {
          const _ = chrome.runtime.lastError;
        });
      } catch(e) {}
    });
  });

  btnDashboard.addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') });
  });
});