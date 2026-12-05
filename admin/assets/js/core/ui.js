/*
 * Nebula 网络验证
 *
 * Copyright (c) 2026 Nebula 网络验证项目作者. All rights reserved.
 * 使用许可协议（可部署自用，禁止二次开发与再分发），详见根目录 LICENSE
 */

import { esc } from './util.js';

/**
 * 统计卡图标补齐（全站统一）
 * ------------------------------------------------------------------
 * 原型里每张 .stat 卡右侧都有一枚彩色图标；业务页有 40+ 处 .stat 是分批手写的，
 * 逐个补容易漏。这里在渲染后按「标签关键词」自动补 .s-ico：
 *   · 已有图标（仪表盘 / 防护概览显式写过）直接跳过，不覆盖
 *   · 颜色优先沿用卡片自身的 c1~c4 语义色，没有则按关键词配色
 *   · 弹窗里的 .stat 也会走到（openModal 里单独调用）
 */
const STAT_ICON_RULES = [
    [/失败|异常|错误|拦截|风险|拒绝|超限|封禁/, 'bi-exclamation-triangle', 'c-red'],
    [/严重|高危|危急/, 'bi-shield-exclamation', 'c-red'],
    [/成功|通过|已发卡|已完成/, 'bi-check-circle', 'c-green'],
    [/待支付|待处理|待审|待|超时|等待|挂起/, 'bi-clock', 'c-orange'],
    [/订单|成交|销量/, 'bi-bag-check', 'c-blue'],
    [/收款|收入|金额|收益|充值|流水|余额|消费/, 'bi-cash-coin', 'c-green'],
    [/卡密|激活码|卡$/, 'bi-key', 'c-orange'],
    [/代理商|商家|分销|渠道/, 'bi-person-badge', 'c-purple'],
    [/设备|机器|终端|指纹/, 'bi-pc-display', 'c-cyan'],
    [/会话|在线|连接/, 'bi-broadcast', 'c-green'],
    [/激活/, 'bi-lightning-charge', 'c-orange'],
    [/登录|登入/, 'bi-box-arrow-in-right', 'c-blue'],
    [/新增|注册|拉新/, 'bi-person-plus', 'c-blue'],
    [/用户|会员|成员|人数/, 'bi-people', 'c-blue'],
    [/留存|复购|复充|转化/, 'bi-graph-up', 'c-purple'],
    [/活跃|日活|月活/, 'bi-activity', 'c-green'],
    [/沉默|流失|沉睡/, 'bi-moon-stars', 'c-red'],
    [/调用|请求|接口|API/i, 'bi-hdd-network', 'c-blue'],
    [/耗时|延迟|响应/, 'bi-stopwatch', 'c-cyan'],
    [/缓存|心跳|缓冲|队列/, 'bi-hdd-stack', 'c-purple'],
    [/商品|库存|套餐|价格|费用/, 'bi-box-seam', 'c-orange'],
    [/文件|目录|完整性/, 'bi-folder2-open', 'c-cyan'],
    [/日志|记录|审计|事件/, 'bi-journal-text', 'c-gray'],
    [/版本|更新/, 'bi-git', 'c-purple'],
    [/总数|总计|累计|合计|总量/, 'bi-collection', 'c-blue'],
];
const STAT_ICON_FALLBACK = [
    ['bi-bar-chart-line', 'c-blue'], ['bi-activity', 'c-green'],
    ['bi-pie-chart', 'c-orange'], ['bi-graph-up', 'c-purple'],
];
const STAT_C_COLOR = { 1: 'c-blue', 2: 'c-green', 3: 'c-orange', 4: 'c-red' };

export function decorateStats(scope = document) {
    const root = scope || document;
    root.querySelectorAll('.stat').forEach((el, i) => {
        if (el.querySelector(':scope > .s-ico')) return;
        // 有的小信息卡（大屏运行状态）刻意不带图标，用容器上的 data-no-ico 退出
        if (el.closest('[data-no-ico]')) return;
        // 只处理 label + value 这种标准结构（避免把自定义小卡也塞图标）
        const labelEl = el.querySelector(':scope > .label, :scope > .s-lab');
        if (!labelEl) return;
        const label = (labelEl.textContent || '').trim();

        let icon = '', cls = '';
        for (const [re, ic, c] of STAT_ICON_RULES) {
            if (re.test(label)) { icon = ic; cls = c; break; }
        }
        if (!icon) {
            const f = STAT_ICON_FALLBACK[i % STAT_ICON_FALLBACK.length];
            icon = f[0]; cls = f[1];
        }
        const m = (el.className || '').match(/(?:^|\s)c([1-4])(?:\s|$)/);
        if (m) cls = STAT_C_COLOR[m[1]] || cls;

        const ico = document.createElement('div');
        ico.className = 's-ico ' + cls;
        ico.innerHTML = `<i class="bi ${icon}"></i>`;
        el.appendChild(ico);
    });
}

/**
 * 表格横向溢出提示
 * ------------------------------------------------------------------
 * 列多的表（卡密批次 14 列）在 1280~1440 下会超出容器，虽然容器本身能横向
 * 滚动，但 Chromium 的覆盖式滚动条不滚就不出现，用户会以为「操作」列丢了。
 * 这里给溢出的容器打 .scrollable（右侧渐隐），滚到最右换成 .at-end 收起提示。
 * 幂等：重复调用只更新 class，不重复绑事件。
 */
export function decorateTables(scope = document) {
    const root = scope || document;
    root.querySelectorAll('.table-wrap').forEach(wrap => {
        if (wrap.dataset.sxBound !== '1') {
            wrap.dataset.sxBound = '1';
            const sync = () => {
                const over = wrap.scrollWidth > wrap.clientWidth + 2;
                const atEnd = wrap.scrollLeft + wrap.clientWidth >= wrap.scrollWidth - 2;
                wrap.classList.toggle('scrollable', over && !atEnd);
                wrap.classList.toggle('at-end', atEnd);
            };
            wrap.addEventListener('scroll', sync, { passive: true });
            // 容器宽度变化（侧栏折叠 / 窗口缩放）时重算
            if (typeof ResizeObserver !== 'undefined') {
                new ResizeObserver(sync).observe(wrap);
            }
        }
        // 内容换了（翻页 / 筛选）要重新量一次
        const over = wrap.scrollWidth > wrap.clientWidth + 2;
        const atEnd = wrap.scrollLeft + wrap.clientWidth >= wrap.scrollWidth - 2;
        wrap.classList.toggle('scrollable', over && !atEnd);
        wrap.classList.toggle('at-end', atEnd);
    });
}

export function toast(msg, type = 'ok') {
    const box = document.getElementById('toasts');
    if (!box) return;
    const el = document.createElement('div');
    el.className = 'toast ' + type;
    const icon = {
        ok:   '<i class="bi bi-check-lg"></i>',
        err:  '<i class="bi bi-x-lg"></i>',
        warn: '<i class="bi bi-exclamation-triangle"></i>',
    }[type] || '<i class="bi bi-info-circle"></i>';
    el.innerHTML = `<b>${icon}</b><span>${esc(msg)}</span>`;
    box.appendChild(el);
    setTimeout(() => {
        el.style.opacity = '0';
        el.style.transform = 'translateX(40px)';
        el.style.transition = '.25s';
        setTimeout(() => el.remove(), 250);
    }, 2600);
}

export function openModal(title, bodyHtml, buttons = [], size = '') {
    const root = document.getElementById('modalRoot');
    const id = 'm' + Date.now();
    const btns = buttons.map((b, i) =>
        `<button class="btn ${b.cls || ''}" data-btn="${i}">${esc(b.text)}</button>`).join('');
    root.innerHTML = `
    <div class="modal-mask" id="${id}">
        <div class="modal ${size === 'wide' ? 'wide' : ''}">
            <div class="modal-head">
                <h3>${esc(title)}</h3>
                <button class="close" data-close>&times;</button>
            </div>
            <div class="modal-body">${bodyHtml}</div>
            ${btns ? `<div class="modal-foot">${btns}</div>` : ''}
        </div>
    </div>`;
    const mask = document.getElementById(id);
    decorateStats(mask);

    let downOnMask = false;
    mask.addEventListener('mousedown', e => { downOnMask = e.target === mask; });
    mask.addEventListener('click', e => { if (e.target === mask && downOnMask) { downOnMask = false; closeModal(); } });
    mask.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', closeModal));
    buttons.forEach((b, i) => {
        const el = mask.querySelector(`[data-btn="${i}"]`);
        if (el) el.addEventListener('click', b.act);
    });
    return mask;
}

export function closeModal() {
    const root = document.getElementById('modalRoot');
    if (root) root.innerHTML = '';
}

export function confirmBox(title, msg, onOk, danger = false) {
    openModal(title, `<p style="color:var(--text-sub)">${esc(msg)}</p>`,
        [{ text: '取消', cls: 'ghost', act: closeModal },
         { text: '确定', cls: danger ? 'danger' : '', act: () => { closeModal(); onOk(); } }],
        'sm');
}

export function confirmPassword(title, msg, onOk) {
    openModal(title, `
        <p style="color:var(--text-sub);margin-bottom:14px">${esc(msg)}</p>
        <div class="field">
            <label>请输入你的管理密码以确认</label>
            <input id="cpPass" type="password" autocomplete="off" placeholder="管理密码">
        </div>`,
        [{ text: '取消', cls: 'ghost', act: closeModal },
         { text: '确认执行', cls: 'danger', act: () => {
             const p = document.getElementById('cpPass').value;
             if (!p) return toast('请输入密码', 'warn');
             closeModal();
             onOk(p);
         }}]);
    setTimeout(() => { const i = document.getElementById('cpPass'); if (i) i.focus(); }, 50);
}

export function pager(total, page, size) {
    const pages = Math.max(1, Math.ceil(total / size));
    let btns = '';
    const start = Math.max(1, page - 2);
    const end = Math.min(pages, start + 4);
    if (page > 1) btns += `<button data-go="${page - 1}">‹</button>`;
    for (let i = start; i <= end; i++) {
        btns += `<button class="${i === page ? 'on' : ''}" data-go="${i}">${i}</button>`;
    }
    if (page < pages) btns += `<button data-go="${page + 1}">›</button>`;

    return `<div class="pager">
        <span>共 <b>${total}</b> 条，第 ${page}/${pages} 页</span>
        <div class="pages">${btns}</div>
    </div>`;
}

export function bindPager(container, onGo) {
    container.querySelectorAll('[data-go]').forEach(b => {
        b.addEventListener('click', () => onGo(parseInt(b.dataset.go, 10)));
    });
}

export function createSelection({ root, allIds = [], onChange = null }) {
    const set = new Set();
    const notify = () => {
        syncCheckboxes();
        if (onChange) onChange([...set]);
    };

    function syncCheckboxes() {
        root.querySelectorAll('[data-row-check]').forEach(cb => {
            const id = String(cb.dataset.rowCheck);
            cb.checked = set.has(id);
            const tr = cb.closest('tr');
            if (tr) tr.classList.toggle('checked', set.has(id));
        });
        const all = root.querySelector('[data-check-all]');
        if (all) {
            all.checked = allIds.length > 0 && set.size === allIds.length;
            all.indeterminate = set.size > 0 && set.size < allIds.length;
        }
        const bar = root.querySelector('.bulk-bar');
        if (bar) {
            bar.classList.toggle('on', set.size > 0);
            const info = bar.querySelector('.sel-info');
            if (info) info.textContent = `已选 ${set.size} 项`;
        }
    }

    root.querySelectorAll('[data-row-check]').forEach(cb => {
        cb.addEventListener('change', () => {
            const id = String(cb.dataset.rowCheck);
            if (cb.checked) set.add(id); else set.delete(id);
            notify();
        });
    });

    const all = root.querySelector('[data-check-all]');
    if (all) {
        all.addEventListener('change', () => {
            if (all.checked) allIds.forEach(id => set.add(String(id)));
            else set.clear();
            notify();
        });
    }

    root.querySelectorAll('[data-check-clear]').forEach(b => {
        b.addEventListener('click', () => { set.clear(); notify(); });
    });

    syncCheckboxes();

    return {

        ids: () => [...set]
            .filter(x => x !== '' && x !== null && x !== undefined)
            .map(x => (/^-?\d+$/.test(String(x)) ? parseInt(x, 10) : String(x))),
        raw: () => [...set],
        size: () => set.size,
        clear: () => { set.clear(); notify(); },
        setAll: (ids) => { ids.forEach(i => set.add(String(i))); notify(); },
    };
}

export function checkAllBox() {
    return '<th class="col-check"><input type="checkbox" data-check-all></th>';
}

export function rowCheckBox(id) {
    return `<td class="col-check"><input type="checkbox" data-row-check="${id}"></td>`;
}
