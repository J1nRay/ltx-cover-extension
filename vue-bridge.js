// vue-bridge.js —— 运行在页面主世界（MAIN world）
// 职责：内容脚本（隔离世界）无法读取页面 JS 挂在 DOM 上的 Vue 属性（如 app._vnode），
//       本脚本在主世界遍历 Vue vnode 树收集卡片数据（code/link/linkType/size），
//       通过 window.postMessage 应答内容脚本的请求。

(() => {
  'use strict';

  // 遍历 Vue 3 vnode 树，收集 code -> { link, linkType, size }
  function collectVueItems() {
    const map = {};
    const app = document.getElementById('app');
    if (!app) return map;

    // Vue 3 在挂载容器上保存当前 vnode：app._vnode；备用入口 app.__vue_app__
    let root = app._vnode;
    if (!root && app.__vue_app__ && app.__vue_app__._instance) {
      root = app.__vue_app__._instance.subTree;
    }
    if (!root) return map;

    const seen = new Set();

    const takeItem = (obj) => {
      if (!obj || typeof obj !== 'object') return;
      const item = obj.item;
      if (item && typeof item === 'object' && item.code) {
        map[String(item.code)] = {
          link: typeof item.link === 'string' ? item.link : '',
          linkType: item.linkType ? String(item.linkType) : '',
          size: Number.isFinite(Number(item.size)) ? Number(item.size) : 0
        };
      }
    };

    const visit = (vnode) => {
      if (!vnode || typeof vnode !== 'object' || seen.has(vnode)) return;
      seen.add(vnode);

      try {
        takeItem(vnode.props);
        if (vnode.component) {
          takeItem(vnode.component.props);
          if (vnode.component.subTree) visit(vnode.component.subTree);
        }
        const ch = vnode.children;
        if (Array.isArray(ch)) {
          ch.forEach(visit);
        } else if (ch && typeof ch === 'object') {
          // children 对象可能是槽对象：default 函数返回 vnode 数组
          for (const key of Object.keys(ch)) {
            const slot = ch[key];
            if (Array.isArray(slot)) {
              slot.forEach(visit);
            } else if (typeof slot === 'function') {
              const ret = slot();
              (Array.isArray(ret) ? ret : [ret]).forEach(visit);
            }
          }
        }
        if (Array.isArray(vnode.dynamicChildren)) vnode.dynamicChildren.forEach(visit);
      } catch (e) { /* 忽略非法节点 */ }
    };

    visit(root);
    return map;
  }

  window.addEventListener('message', (e) => {
    if (e.source !== window) return;
    const msg = e.data;
    if (!msg || msg.type !== 'LTX_VUE_ITEMS_REQ') return;

    // Vue 的 reactive 对象需转成纯对象才能安全 postMessage
    let items;
    try {
      items = JSON.parse(JSON.stringify(collectVueItems()));
    } catch (err) {
      items = {};
    }
    window.postMessage({ type: 'LTX_VUE_ITEMS_RES', id: msg.id, items }, '*');
  });
})();
