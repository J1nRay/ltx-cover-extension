// popup.js
'use strict';

const $ = (id) => document.getElementById(id);
const statusEl = $('status');
const startBtn = $('start');
const baseInput = $('baseFolder');

const SITE_MATCH = /^https:\/\/ltxlib\.dpdns\.org\//;

function setStatus(text) {
  statusEl.textContent = text;
}

chrome.storage.sync.get({ baseFolder: 'LTX信息' }, ({ baseFolder }) => {
  baseInput.value = baseFolder;
});

baseInput.addEventListener('change', () => {
  chrome.storage.sync.set({ baseFolder: baseInput.value.trim() || 'LTX信息' });
});

startBtn.addEventListener('click', async () => {
  chrome.storage.sync.set({ baseFolder: baseInput.value.trim() || 'LTX信息' });

  let tab;
  try {
    [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  } catch (e) {
    setStatus('无法获取当前标签页：' + e.message);
    return;
  }

  if (!tab) {
    setStatus('无法获取当前标签页，请确认在网站页面打开本弹窗。');
    return;
  }

  startBtn.disabled = true;

  // tab.url 为空时（权限受限）不再直接拦截，先尝试与页面内脚本通信，
  // 只有页面上确实没有注入 content script（非目标站点或未刷新）才提示。
  const urlKnown = typeof tab.url === 'string' && tab.url.length > 0;
  if (urlKnown && !SITE_MATCH.test(tab.url)) {
    startBtn.disabled = false;
    setStatus('当前页面不是 ltxlib.dpdns.org，请先打开网站并进入某个演员页面。');
    return;
  }

  setStatus('正在滚动加载页面并提取信息，请勿关闭此弹窗…');

  try {
    const res = await chrome.tabs.sendMessage(tab.id, { type: 'EXTRACT' });
    if (!res || res.error) {
      setStatus('提取失败：' + (res && res.error ? res.error : '页面未响应（请刷新页面后重试）'));
    } else {
      setStatus(
        `完成！页面共加载 ${res.count} 个卡片，成功提取 ${res.items} 个条目。\n` +
        `封面已开始下载到浏览器下载目录下的子目录中。`
      );
    }
  } catch (e) {
    setStatus('失败：' + e.message + '（如提示“无法连接”，请刷新页面后重试）');
  } finally {
    startBtn.disabled = false;
  }
});
