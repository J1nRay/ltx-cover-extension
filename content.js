// content.js —— 注入到 ltxlib.dpdns.org 页面
// 功能：
//  1) 每个卡片右上角勾选框：提取下载封面 / 复制链接 / 设为已下载（增量场景）
//  2) 浮动操作条：提取选中、复制选中链接、选中设为已下载、批量操作
//  3) 批量操作弹窗：信息栏（作品数/链接数/总大小）+ 复制全部链接 + 批量设为已下载
//  4) 弹窗触发的"提取全部"：自动滚动触发懒加载，全部加载完后提取并下载封面
// 数据来源：
//  - 卡片 DOM（番号/标题/演员/封面）
//  - Vue 组件 props.item（link/linkType/size，即 ed2k、磁力链接与文件大小）
//  - 已下载标记与站点一致：localStorage["ltx.added115"]（番号数组）

(() => {
  'use strict';

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const getCards = () => document.querySelectorAll('#app div.grid-stage article');

  const selectedKeys = new Set(); // 勾选状态缓存（DOM 重渲染后可恢复）
  const cardKey = (item) => item.code + '|' + item.cover;

  let overlay = null;
  let overlayText = null;
  let bar = null;
  let countEl = null;
  let dialogMask = null;

  // ---------- 浮层 / 提示 ----------

  function showOverlay(text) {
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.style.cssText = [
        'position:fixed', 'right:16px', 'bottom:16px', 'z-index:999999',
        'padding:12px 16px', 'background:rgba(20,20,20,.9)', 'color:#fff',
        'border-radius:8px', 'font:14px/1.5 sans-serif', 'box-shadow:0 4px 12px rgba(0,0,0,.35)',
        'max-width:360px', 'white-space:pre-wrap'
      ].join(';');
      overlayText = document.createElement('div');
      overlay.appendChild(overlayText);
      document.body.appendChild(overlay);
    }
    overlayText.textContent = text;
  }

  function hideOverlay() {
    if (overlay) { overlay.remove(); overlay = null; overlayText = null; }
  }

  function toast(text, ms = 3000) {
    const t = document.createElement('div');
    t.textContent = text;
    t.style.cssText = [
      'position:fixed', 'top:20px', 'left:50%', 'transform:translateX(-50%)',
      'z-index:1000000', 'padding:10px 18px', 'background:rgba(20,20,20,.92)',
      'color:#fff', 'border-radius:999px', 'font:14px/1.4 sans-serif',
      'box-shadow:0 4px 12px rgba(0,0,0,.35)'
    ].join(';');
    document.body.appendChild(t);
    setTimeout(() => t.remove(), ms);
  }

  function sanitize(s) {
    // 去除 Windows 文件名非法字符及首尾空白/点号
    return (s || '')
      .replace(/[\\/:*?"<>|\r\n\t]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^[. ]+|[. ]+$/g, '')
      .slice(0, 80);
  }

  // ---------- Vue 数据访问（通过 MAIN world 桥接脚本，含 ed2k/磁力链接、大小） ----------
  // 隔离世界读不到页面 JS 挂在 DOM 上的 Vue 属性，因此由 vue-bridge.js 在主世界
  // 遍历 vnode 树收集数据，再经 window.postMessage 返回。

  let vueMap = {};          // code -> { link, linkType, size }
  let vueMapAt = 0;
  const VUE_MAP_TTL = 2000; // 缓存 2 秒

  let vueReqSeq = 0;
  function requestVueMap() {
    return new Promise((resolve) => {
      const id = ++vueReqSeq;
      let done = false;
      const finish = (map) => {
        if (done) return;
        done = true;
        window.removeEventListener('message', onRes);
        resolve(map);
      };
      const onRes = (e) => {
        if (e.source !== window) return;
        const msg = e.data;
        if (!msg || msg.type !== 'LTX_VUE_ITEMS_RES' || msg.id !== id) return;
        finish(msg.items && typeof msg.items === 'object' ? msg.items : {});
      };
      window.addEventListener('message', onRes);
      window.postMessage({ type: 'LTX_VUE_ITEMS_REQ', id }, '*');
      setTimeout(() => finish({}), 2500); // 桥接不可用时兜底
    });
  }

  function vueMapFresh() {
    return Date.now() - vueMapAt <= VUE_MAP_TTL;
  }

  async function ensureVueMap() {
    if (vueMapFresh()) return;
    vueMap = await requestVueMap();
    vueMapAt = Date.now();
  }

  function getVueItemForCard(card) {
    const code = card.getAttribute('data-code');
    return code ? (vueMap[code] || null) : null;
  }

  // ---------- 卡片数据提取 ----------

  function extractCardData(card) {
    const img = card.querySelector('div.cover > a > img');
    const h3 = card.querySelector('div.body > h3');
    const codeEl = card.querySelector('div.cover > button > span');
    // 多个演员：遍历 who 容器下所有 span > button.tag-name
    const whoWrap = card.querySelector('div.body > div.who > div');
    const actorEls = whoWrap ? whoWrap.querySelectorAll('span > button.tag-name') : [];
    const actor = Array.from(actorEls)
      .map((el) => sanitize(el.getAttribute('title') || el.textContent || ''))
      .filter(Boolean)
      .join('+');

    const cover = img ? (img.getAttribute('src') || img.src || '') : '';
    const title = h3 ? (h3.getAttribute('title') || h3.textContent || '').trim() : '';
    const code = card.getAttribute('data-code') || (codeEl ? (codeEl.textContent || '').trim() : '');

    if (!cover || !code) return null; // 封面或番号缺失则跳过

    // 链接/大小/链接类型来自 Vue 数据（可能不存在）
    const vue = getVueItemForCard(card);

    return {
      cover,
      title: sanitize(title),
      code: sanitize(code),
      actor: sanitize(actor),
      link: vue && typeof vue.link === 'string' ? vue.link : '',
      linkType: vue && vue.linkType ? String(vue.linkType) : '',
      size: vue && Number.isFinite(Number(vue.size)) ? Number(vue.size) : 0
    };
  }

  function extractCards() {
    const items = [];
    const seen = new Set();
    getCards().forEach((card) => {
      const item = extractCardData(card);
      if (!item) return;
      const key = cardKey(item);
      if (seen.has(key)) return;
      seen.add(key);
      items.push(item);
    });
    return items;
  }

  function collectAllItems() {
    const items = [];
    const seen = new Set();
    getCards().forEach((card) => {
      const item = extractCardData(card);
      if (!item) return;
      if (seen.has(item.code)) return;
      seen.add(item.code);
      items.push(item);
    });
    return items;
  }

  // ---------- 滚动加载全部 ----------

  async function autoScrollLoadAll() {
    let lastCount = -1;
    let stableRounds = 0;
    let rounds = 0;
    const MAX_ROUNDS = 200;      // 兜底上限，约 2~3 分钟
    const STABLE_NEEDED = 4;     // 连续 4 轮无新增视为加载完成

    window.scrollTo(0, 0);

    while (rounds < MAX_ROUNDS && stableRounds < STABLE_NEEDED) {
      window.scrollTo(0, document.body.scrollHeight);
      await sleep(700);
      const count = getCards().length;
      if (count === lastCount) {
        stableRounds++;
      } else {
        stableRounds = 0;
        lastCount = count;
        showOverlay(`正在滚动加载… 已加载 ${count} 个卡片`);
      }
      rounds++;
    }

    window.scrollTo(0, 0);
    return lastCount;
  }

  // ---------- 复制链接 ----------

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (e2) { ok = false; }
      ta.remove();
      return ok;
    }
  }

  async function copyItemsLinks(collect, label) {
    await ensureVueMap(); // 先刷新 Vue 链接数据，再收集卡片
    const items = collect();
    const links = items.map((it) => it.link).filter(Boolean);
    if (!links.length) {
      toast(`未找到可复制的链接${label ? '（' + label + '）' : ''}`);
      return;
    }
    const ok = await copyText(links.join('\n'));
    toast(ok ? `已复制 ${links.length} 个链接` : '复制失败，请检查剪贴板权限');
  }

  // ---------- 设为已下载（与站点一致的 localStorage["ltx.added115"]） ----------

  const ADDED_KEY = 'ltx.added115';

  function readAdded() {
    try {
      const arr = JSON.parse(localStorage.getItem(ADDED_KEY) || '[]');
      return Array.isArray(arr) ? new Set(arr.map(String)) : new Set();
    } catch (e) {
      return new Set();
    }
  }

  function applyAddedVisual(card) {
    const btn = card.querySelector('.add-btn');
    if (btn) {
      btn.classList.add('is-added');
      btn.querySelectorAll('.add-long, .add-short').forEach((s) => { s.textContent = '已添加'; });
    }
    const t = card.querySelector('time.compact');
    if (t) t.classList.add('added');
  }

  function markAsAdded(items) {
    const codes = [...new Set(items.map((it) => it.code).filter(Boolean))];
    if (!codes.length) {
      toast('没有可标记的条目');
      return;
    }
    const set = readAdded();
    let newly = 0;
    codes.forEach((c) => { if (!set.has(c)) { set.add(c); newly++; } });
    localStorage.setItem(ADDED_KEY, JSON.stringify([...set]));

    // 更新当前页面卡片视觉状态
    const cardList = document.querySelectorAll('#app article[data-code]');
    const codeSet = new Set(codes);
    cardList.forEach((card) => {
      if (codeSet.has(card.getAttribute('data-code'))) applyAddedVisual(card);
    });
    toast(newly > 0 ? `已标记 ${newly} 部为已下载` : '所选条目此前均已标记');
  }

  // ---------- 勾选功能 ----------

  function updateBarCount() {
    if (countEl) countEl.textContent = `已选 ${selectedKeys.size}`;
  }

  function ensureCheckboxes() {
    getCards().forEach((card) => {
      if (card.querySelector('.ltx-picker-check')) return;
      const item = extractCardData(card);
      if (!item) return;

      card.style.position = 'relative';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'ltx-picker-check';
      cb.dataset.key = cardKey(item);
      cb.checked = selectedKeys.has(cb.dataset.key);
      cb.title = '勾选后可单独提取下载';
      cb.style.cssText = [
        'position:absolute', 'top:35px', 'left:8px', 'z-index:99998',
        'width:22px', 'height:22px', 'cursor:pointer',
        'accent-color:#ff5c7a', 'box-shadow:0 1px 4px rgba(0,0,0,.4)'
      ].join(';');
      cb.addEventListener('change', () => {
        const k = cb.dataset.key;
        if (cb.checked) selectedKeys.add(k); else selectedKeys.delete(k);
        updateBarCount();
      });
      card.appendChild(cb);
    });
    updateBarCount();
  }

  function collectSelected() {
    const items = [];
    const seen = new Set();
    getCards().forEach((card) => {
      const cb = card.querySelector('.ltx-picker-check');
      if (!cb || !cb.checked) return;
      const item = extractCardData(card);
      if (!item) return;
      const key = cardKey(item);
      if (seen.has(key)) return;
      seen.add(key);
      items.push(item);
    });
    return items;
  }

  // ---------- 下载封面 ----------

  function sendDownload(items) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: 'DOWNLOAD_ALL', items }, resolve);
    });
  }

  function showDownloadResult(result, total) {
    if (result && result.ok !== undefined) {
      const lines = [`下载完成：成功 ${result.ok} / 共 ${total}`];
      if (result.fail && result.fail.length) {
        lines.push('失败 ' + result.fail.length + ' 个：');
        lines.push(result.fail.slice(0, 5).join('\n'));
      }
      showOverlay(lines.join('\n'));
      setTimeout(hideOverlay, 8000);
    } else {
      showOverlay('下载任务未返回结果，请检查扩展后台。');
      setTimeout(hideOverlay, 5000);
    }
  }

  async function downloadSelected() {
    const items = collectSelected();
    if (!items.length) {
      showOverlay('请先勾选要下载的卡片（卡片右上角复选框）。');
      setTimeout(hideOverlay, 3000);
      return;
    }
    showOverlay(`开始下载选中的 ${items.length} 个封面…`);
    const result = await sendDownload(items);
    showDownloadResult(result, items.length);
  }

  // ---------- 批量操作弹窗 ----------

  function actorName() {
    try {
      return decodeURIComponent(new URLSearchParams(location.search).get('actor') || '') || '全部影片';
    } catch (e) {
      return '全部影片';
    }
  }

  function buildInfoLine(items) {
    const linked = items.filter((it) => it.link);
    const totalSize = linked.reduce((sum, it) => sum + (it.size || 0), 0);
    const magnetCount = linked.filter((it) => it.linkType === 'magnet').length;
    const parts = [
      `${actorName()} — ${items.length} 部作品`,
      `${linked.length} 个链接`
    ];
    if (totalSize > 0) parts.push(`共 ${(totalSize / 1073741824).toFixed(1)} GB`);
    if (magnetCount > 0) parts.push(`含 ${magnetCount} 个磁力链接（大小未知）`);
    return parts.join(' · ');
  }

  async function openBatchDialog() {
    await ensureVueMap(); // 先刷新 Vue 链接数据
    closeBatchDialog();
    const items = collectAllItems();
    const linked = items.filter((it) => it.link);

    dialogMask = document.createElement('div');
    dialogMask.style.cssText = [
      'position:fixed', 'inset:0', 'z-index:999998', 'display:flex',
      'align-items:center', 'justify-content:center', 'background:rgba(0,0,0,.5)'
    ].join(';');
    dialogMask.addEventListener('click', (e) => {
      if (e.target === dialogMask) closeBatchDialog();
    });

    const dlg = document.createElement('div');
    dlg.style.cssText = [
      'background:#fff', 'border-radius:12px', 'padding:20px',
      'width:400px', 'max-width:90vw', 'box-shadow:0 10px 40px rgba(0,0,0,.3)',
      'font:14px/1.6 sans-serif', 'color:#222'
    ].join(';');

    // 标题行
    const head = document.createElement('div');
    head.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin-bottom:12px';
    const h = document.createElement('div');
    h.textContent = '批量操作';
    h.style.cssText = 'font-size:16px;font-weight:700';
    const closeBtn = document.createElement('button');
    closeBtn.textContent = '×';
    closeBtn.setAttribute('aria-label', '关闭');
    closeBtn.style.cssText = 'border:0;background:none;font-size:20px;cursor:pointer;color:#999;line-height:1';
    closeBtn.addEventListener('click', closeBatchDialog);
    head.appendChild(h);
    head.appendChild(closeBtn);

    // 信息栏
    const info = document.createElement('div');
    info.textContent = buildInfoLine(items);
    info.style.cssText = [
      'background:#f6f6f8', 'border-radius:8px', 'padding:10px 12px',
      'font-size:13px', 'color:#555', 'margin-bottom:14px'
    ].join(';');

    // 选项按钮
    const mkOption = (title, sub, onClick) => {
      const b = document.createElement('button');
      b.style.cssText = [
        'display:block', 'width:100%', 'text-align:left', 'padding:12px 14px',
        'margin-bottom:10px', 'border:1px solid #e5e5e8', 'border-radius:8px',
        'background:#fff', 'cursor:pointer', 'font:14px sans-serif'
      ].join(';');
      b.addEventListener('mouseenter', () => { b.style.background = '#fafafa'; });
      b.addEventListener('mouseleave', () => { b.style.background = '#fff'; });
      const t1 = document.createElement('div');
      t1.textContent = title;
      t1.style.cssText = 'font-weight:600;color:#222';
      const t2 = document.createElement('div');
      t2.textContent = sub;
      t2.style.cssText = 'font-size:12px;color:#999;margin-top:2px';
      b.appendChild(t1);
      b.appendChild(t2);
      b.addEventListener('click', onClick);
      return b;
    };

    const btnCopy = mkOption(
      '复制全部链接',
      `${linked.length} 个链接，每行一个，可用于任意下载器`,
      () => copyItemsLinks(collectAllItems, '')
    );
    const btnMark = mkOption(
      '批量设为已下载',
      `标记 ${items.length} 部为已下载`,
      () => { markAsAdded(items); closeBatchDialog(); }
    );

    dlg.appendChild(head);
    dlg.appendChild(info);
    dlg.appendChild(btnCopy);
    dlg.appendChild(btnMark);
    dialogMask.appendChild(dlg);
    document.body.appendChild(dialogMask);
  }

  function closeBatchDialog() {
    if (dialogMask) { dialogMask.remove(); dialogMask = null; }
  }

  // ---------- 浮动操作条 ----------

  function mkBarButton(text, onClick) {
    const btn = document.createElement('button');
    btn.textContent = text;
    btn.style.cssText = [
      'padding:6px 12px', 'border:0', 'border-radius:6px', 'cursor:pointer',
      'background:linear-gradient(135deg,#ff5c7a,#ff8f6b)', 'color:#fff',
      'font:13px sans-serif', 'white-space:nowrap'
    ].join(';');
    btn.addEventListener('click', onClick);
    return btn;
  }

  function ensureBar() {
    if (bar) return;
    bar = document.createElement('div');
    bar.style.cssText = [
      'position:fixed', 'left:50%', 'bottom:40px', 'transform:translateX(-50%)', 'z-index:999999',
      'display:flex', 'gap:8px', 'align-items:center', 'padding:10px 14px',
      'background:rgba(20,20,20,.9)', 'border-radius:10px', 'color:#fff',
      'font:13px/1.4 sans-serif', 'box-shadow:0 4px 12px rgba(0,0,0,.35)',
      'flex-wrap:wrap', 'max-width:70vw'
    ].join(';');

    countEl = document.createElement('span');
    countEl.textContent = '已选 0';

    bar.appendChild(countEl);
    bar.appendChild(mkBarButton('提取选中', downloadSelected));
    bar.appendChild(mkBarButton('复制选中链接', () => copyItemsLinks(collectSelected, '选中项')));
    bar.appendChild(mkBarButton('选中设为已下载', () => markAsAdded(collectSelected())));
    bar.appendChild(mkBarButton('批量操作', openBatchDialog));
    document.body.appendChild(bar);
  }

  // 新卡片不断加载时持续注入勾选框（防抖）
  let ensureTimer = null;
  function scheduleEnsure() {
    if (ensureTimer) clearTimeout(ensureTimer);
    ensureTimer = setTimeout(() => {
      ensureCheckboxes();
      ensureBar();
    }, 300);
  }

  function initUI() {
    ensureCheckboxes();
    ensureBar();
    const mo = new MutationObserver(scheduleEnsure);
    mo.observe(document.body, { childList: true, subtree: true });
  }

  // ---------- 弹窗触发的"提取全部" ----------

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === 'EXTRACT') {
      (async () => {
        try {
          showOverlay('开始滚动加载页面内容…');
          const count = await autoScrollLoadAll();
          showOverlay(`加载完成，共 ${count} 个卡片，正在提取信息…`);
          await sleep(200);
          await ensureVueMap(); // 刷新链接数据（封面下载本身不依赖，但保持数据完整）
          const items = extractCards();
          showOverlay(`提取完成：${items.length} 个条目，开始下载封面…`);
          const result = await sendDownload(items);
          showDownloadResult(result, items.length);
          sendResponse({ count, items: items.length });
        } catch (e) {
          showOverlay('出错：' + (e && e.message ? e.message : e));
          setTimeout(hideOverlay, 8000);
          sendResponse({ count: 0, items: 0, error: String(e) });
        }
      })();
      return true; // 异步响应
    }
  });

  initUI();
})();
