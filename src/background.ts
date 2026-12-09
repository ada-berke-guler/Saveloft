// Service worker: only opens (or focuses) the app tab. No background syncing (PRD 6.6).
chrome.action.onClicked.addListener(async () => {
  const url = chrome.runtime.getURL('app.html')
  // getContexts needs no "tabs" permission (Chrome 116+).
  const [existing] = await chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.TAB], documentUrls: [url] })
  if (existing && existing.tabId >= 0) {
    await chrome.tabs.update(existing.tabId, { active: true })
    if (existing.windowId >= 0) await chrome.windows.update(existing.windowId, { focused: true })
  } else {
    await chrome.tabs.create({ url })
  }
})
