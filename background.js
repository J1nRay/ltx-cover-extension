// background.js —— MV3 service worker
// 职责：接收卡片数据，逐个用 chrome.downloads 把封面下载到
//       <浏览器默认下载目录>/<用户自定义子目录>/【演员】【番号】【标题】/cover.xxx

'use strict';

// 安装/更新时自动允许扩展发起的批量下载（避免“下载多个文件”确认弹窗）
chrome.runtime.onInstalled.addListener(() => {
  try {
    if (chrome.contentSettings && chrome.contentSettings.automaticDownloads) {
      chrome.contentSettings.automaticDownloads.set(
        {
          primaryPattern: 'chrome-extension://' + chrome.runtime.id + '/*',
          setting: 'allow'
        },
        () => void chrome.runtime.lastError
      );
    }
  } catch (e) {
    // API 不存在（如某些浏览器）则忽略，用户首次点一次“允许”即可，之后会记住
  }
});

// Windows 文件名非法字符已在 content 端清洗，这里再做一次兜底
function sanitize(s) {
  return (s || '')
    .replace(/[\\/:*?"<>|\r\n\t]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[. ]+|[. ]+$/g, '');
}

// 下载目录子路径只允许 字母数字中文 空格 - _ 等；反斜杠表示层级
function sanitizePath(s) {
  return (s || '')
    .replace(/[\/:*?"<>|]/g, '')
    .split('\\')
    .map((p) => sanitize(p))
    .filter(Boolean)
    .join('\\');
}

function guessExt(url) {
  try {
    const m = new URL(url).pathname.match(/\.([a-zA-Z0-9]{2,5})$/);
    if (m) return '.' + m[1].toLowerCase();
  } catch (e) { /* 忽略 */ }
  return '.jpg';
}

function downloadOne(url, filename) {
  return new Promise((resolve, reject) => {
    chrome.downloads.download(
      { url, filename, conflictAction: 'uniquify', saveAs: false },
      (id) => {
        const err = chrome.runtime.lastError;
        if (err || id === undefined) {
          reject(new Error(err ? err.message : 'download returned no id'));
        } else {
          resolve(id);
        }
      }
    );
  });
}

async function downloadAll(items, baseFolder) {
  let ok = 0;
  const fail = [];
  for (const it of items) {
    const folderName = `【${sanitize(it.actor)}】【${sanitize(it.code)}】【${sanitize(it.title)}】`;
    const path = [baseFolder, folderName, 'cover' + guessExt(it.cover)]
      .filter(Boolean)
      .join('\\');
    try {
      await downloadOne(it.cover, path);
      ok++;
    } catch (e) {
      fail.push(`${it.code}: ${e.message}`);
    }
    // 轻微间隔，避免一次性触发过多下载
    await new Promise((r) => setTimeout(r, 120));
  }
  return { ok, fail, total: items.length };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.type === 'DOWNLOAD_ALL') {
    chrome.storage.sync.get({ baseFolder: 'LTX信息' }, async ({ baseFolder }) => {
      const result = await downloadAll(msg.items || [], sanitizePath(baseFolder));
      sendResponse(result);
    });
    return true; // 异步响应
  }
});
