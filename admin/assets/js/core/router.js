/**
 * 后台导航与路由（UI v3）
 * ------------------------------------------------------------------
 * 结构对齐 nebula-admin-v3 原型：
 *   侧边栏 = 分组（可折叠）→ 复合菜单（可展开）→ 页面
 *   顶栏   = 面包屑 + 菜单搜索 + 主题 + 头像
 *   标签条 = 已打开页面（可关闭 / 关闭其他 / 关闭全部）
 *   内容区 = 页面模块输出的 HTML（本文件负责把它抬成 page-head 版式）
 *
 * 权限口径保持不变：
 *   · 菜单全部展示，未授权页面进入后渲染「未授权」空态
 *   · 复合页的子页在权限不足时同样只是空态，不会卡在加载中
 */
import { S, can } from './state.js';
import { esc, empty } from './util.js';
import { decorateStats, decorateTables } from './ui.js';

export const COMPOSITES = {
    softwares: ['software_list', 'version_list', 'client_notice_list'],
    users:    ['user_list', 'group_list', 'device_list', 'device_ban_list', 'session_list'],
    cards:    ['card_list', 'card_batch_list'],
    agents:   ['agent_list', 'agent_code_list'],

    shop_admin: ['plan_list', 'shop_goods', 'shop_setting', 'shop_order_list'],

    portal:     ['portal_web', 'notice_list', 'message_list', 'feedback_list', 'seller_list', 'screenshot_list', 'games'],
    logs:     ['log_list', 'audit_list'],
    files:    ['files_integrity', 'files_scan'],
    // 安全事件 / 风险会话 / 风险设备已合并进「防护总览」的页内 tab，
    // 侧栏不再单列三项；旧页面 id 仍保留在 TITLES 里，外部旧链接可继续跳转。
    rt_security: ['rt_overview', 'rt_policy_list', 'ip_ban_list'],
};

/** 旧链接兼容：page_list 这类旧式 id 直接当页面 id 用，不再折叠成复合页 */
export const LEGACY_MAP = {};
Object.entries(COMPOSITES).forEach(([cid, tabs]) => {
    tabs.forEach(tid => { LEGACY_MAP[tid] = tid; });
});

export const MENUS = [
    { group: '总览' },
    { id: 'dashboard',  name: '数据概览',   icon: 'bi-speedometer2', type: 'page' },
    { id: 'bigscreen',  name: '数据大屏',   icon: 'bi-tv', type: 'page', perm: 'user.read' },
    { id: 'analytics',  name: '留存复购',   icon: 'bi-graph-up-arrow', type: 'page', perm: 'user.read' },
    { id: 'stat_overview', name: 'API 统计', icon: 'bi-graph-up', type: 'page', perm: 'user.read' },

    { group: '业务管理' },
    { id: 'softwares',  name: '软件管理',   icon: 'bi-window-stack', type: 'composite' },
    { id: 'users',      name: '用户与设备', icon: 'bi-people', type: 'composite' },
    { id: 'cards',      name: '卡密中心',   icon: 'bi-key', type: 'composite' },
    { id: 'agents',     name: '代理商',     icon: 'bi-diagram-3', type: 'composite' },

    { group: '经营' },
    { id: 'shop_admin',   name: '商品与交易', icon: 'bi-bag-check', type: 'composite' },
    { id: 'portal',       name: '内容运营',   icon: 'bi-globe', type: 'composite' },

    { group: '系统' },
    { id: 'admins',     name: '管理员',     icon: 'bi-shield-lock', type: 'page', perm: 'admin.manage' },
    { id: 'rt_security', name: '防护中心', icon: 'bi-shield-check', type: 'composite' },
    { id: 'templates',  name: '界面模板',   icon: 'bi-palette', type: 'page', perm: 'settings.site' },
    { id: 'logs',       name: '日志中心',   icon: 'bi-clock-history', type: 'composite' },
    { id: 'sec_report', name: '安全巡检',   icon: 'bi-heart-pulse', type: 'page', perm: 'audit.read' },
    { id: 'files',      name: '文件管理',   icon: 'bi-folder-check', type: 'composite' },
    { id: 'system_update', name: '系统更新', icon: 'bi-cloud-arrow-down', type: 'page', perm: 'settings.infra' },
    { id: 'setting',    name: '系统设置',   icon: 'bi-gear', type: 'page', perm: 'settings.site' },
    { id: 'profile',    name: '个人中心',   icon: 'bi-person', type: 'page' },
];

export const TITLES = {
    dashboard: '数据概览',
    bigscreen: '数据大屏',
    analytics: '留存复购',
    stat_overview: 'API 统计',
    admins:    '管理员',
    users:     '用户与设备',
    cards:     '卡密中心',
    agents:    '代理商',
    portal:    '内容运营',
    templates: '界面模板',
    logs:      '日志中心',
    files:     '文件管理',
    system_update: '系统更新',
    softwares: '软件管理',
    setting:   '系统设置',
    profile:   '个人中心',
    rt_security: '防护中心',
    rt_overview: '概览',
    rt_event_list: '安全事件',
    rt_risk_sessions: '风险会话',
    rt_risk_devices: '风险设备',
    rt_policy_list: '防护策略',
    ip_ban_list: 'IP 黑名单',

    software_list: '软件列表',  version_list: '版本管理',  client_notice_list: '客户端公告',
    user_list: '用户管理',      group_list: '用户组',      device_list: '设备管理',
    device_ban_list: '设备黑名单', session_list: '在线会话',
    card_list: '卡密管理',      card_batch_list: '卡密批次',
    agent_list: '代理商',       agent_code_list: '代理商激活码',
    portal_web: '官网内容',
    notice_list: '官网公告',
    games: '小游戏与排行榜',
    message_list: '留言板',     feedback_list: '用户反馈', plan_list: '价格套餐',
    seller_list: '购买商家',    screenshot_list: '客户端截图',
    shop_admin: '商品与交易',
    shop_setting: '发卡网配置',
    shop_goods: '商品管理',
    shop_order_list: '订单管理',
    log_list: '操作日志',       audit_list: '审计日志',
    sec_report: '安全巡检',
    files_integrity: '完整性校验', files_scan: '挂马扫描',
};

/** 页面副标题（与原型文案一致，允许内联 <b> / <span class="mono">） */
export const PAGE_DESC = {
    dashboard: '今天系统运行正常。这里是授权、卡密、调用量与安全状态的当日快照。',
    bigscreen: '实时 KPI 与趋势，数据随刷新同步。',
    analytics: '缓存 60 秒 · 自动刷新。留存按注册日队列统计，未满周期显示 —。',
    stat_overview: '按接口维度统计调用量、失败率与平均耗时；异常 IP 指失败率超过 50% 的来源。',

    software_list: '客户端请求外层携带 <b>app_key</b> 识别软件；通信走 Nebula 3.1（ECDH 握手 + AES-256-GCM 会话信封），客户端不持有静态通信密钥。卡密 / 代理商 / 版本 / 账号均按软件隔离。',
    version_list: '客户端调用 version 接口时返回该软件同渠道下 <b>ID 最大</b>的已发布版本；低于「最低可用版本」强制更新。',
    client_notice_list: '登录器 / 客户端内展示的列表公告、弹窗公告与「看过即不再显示」的立即公告，支持按软件分别下发。',
    user_list: '查看全部注册用户、会员到期、点数余额、设备占用与封禁状态；支持 CSV 批量导入 / 导出与批量加减时长点数。',
    group_list: '设备上限为「保底额度」：实际额度取 <b>max(用户自身额度, 所在组额度)</b>，组只能提升、不会降低用户已有额度。每日配额按<b>每个用户</b>独立计数，心跳约每 60 秒一次、每天约 1440 次，设置时请把心跳算进去。',
    device_list: '设备指纹、绑定用户与在线状态总览；指纹异常（虚拟机 / 机器码伪造 / 多账号共用）会在此标红提示。',
    device_ban_list: '被拉黑的机器码无法登录 / 绑定任何账号；到期后自动失效，也可手动解除。',
    session_list: '实时在线会话、心跳时间与强制下线。离线会话无需踢出，勾选框会自动禁用。',
    card_list: '官方直发、代理生成与发卡商品导入的卡密都汇总在这里；可按批次过滤、批量延长有效期或作废。',
    card_batch_list: '按批次管理卡密的生成、导出与作废；外部导入批次只能查看与删除，不能作废。',
    agent_list: '代理商可登录 <b>/agent/</b> 自行生成卡密、查看额度与操作记录。额度与单价按卡类型分别配置，支持「张数额度」「余额计费」「不限量」三种控量模式。',
    agent_code_list: '激活码用于开户，充值卡密用于给已有代理续费 / 加量；两者都支持批量启用、停用与删除。',
    plan_list: '套餐按「排序」从大到小展示在官网首页；「所属软件」决定出现在哪个官网（全部软件 = 通用），勾选「高亮」会以推荐款样式突出。官网展示与发卡上架、售价、挂卡规格分别配置。',
    shop_order_list: '「确认发卡」表示收款已核实并已把卡密发给买家；待支付与人工处理订单可补发或关闭。',
    notice_list: '公告显示在官网首页公告区，按排序从大到小展示；支持设置生效与结束时间，到期自动下线。',
    message_list: '官网首页留言板内容，需审核后才对外展示；驳回时填写的理由仅管理员可见。',
    feedback_list: '按状态分流的工单式反馈，回复后自动变为「已回复」并通知用户。',
    seller_list: '商家按「排序」从大到小展示在官网首页「购买商家」区块，勾选「推荐」会以推荐样式突出。Logo 与店铺链接仅支持 http/https 地址。',
    screenshot_list: '填写图片直链（必须以 http:// 或 https:// 开头），官网首页以卡片形式展示。建议横图、宽度 1200px 以上。',
    log_list: '客户端与后台的全部动作流水，含结果、说明、IP 与机器码；失败记录可用于排查登录 / 激活异常。',
    audit_list: '后台管理操作的字段级审计，记录操作人、目标、IP 与每个字段的修改前后值。',

    admins: '仅超级管理员可以管理管理员账号。每个账号的功能权限由超管逐项勾选；未勾选「自定义权限」的账号按角色默认矩阵（操作员 / 只读）执行。「管理员管理」本身为超管专属权限。',
    templates: '模板统一在 <span class="mono">web/Template/&lt;模板名&gt;/</span> 识别加载：<span class="mono">web.css</span> / <span class="mono">shop.css</span> / <span class="mono">game.html + game.js</span>。',
    sec_report: '每日由计划任务自动巡检一次（有异常时写入日志并保留报告文件），本页面打开时也会实时巡检一次。覆盖四类风险：同 IP 暴力破解嫌疑、同账号撞库嫌疑、密钥重置操作追踪、代理商卡密生成突增。',
    files_integrity: '与基准哈希不一致的文件会被列出，可用于发现被篡改的核心代码。',
    files_scan: '特征规则评分 + 运行时目录可执行检测 + 最近改动文件，约需数秒。危险分 ≥ 20 标红。',
    system_update: '每 6 小时自动检查一次；一键更新会自动下载、校验 SHA256、备份到 logs/update_backups/ 后安装。',
    setting: '站点 / 业务 / 安全 / 系统与缓存 / 维护 五组配置。保存后即时生效；带「生效值」提示的项以数据库保存值为准，未保存时沿用 config/config.php。',
    profile: '账号信息、登录密码、二次验证（2FA）与登录记录。',
    shop_setting: '商店开关、支付链路与外观。买家看到的页面由这里的设置与「商品管理」共同决定。',
    portal_web: '总站官网的文案、配色与图片；分软件官网可单独覆盖，留空则继承总站。',
    games: '官网 / 发卡网右下角小游戏的开关、参数与榜单。榜单按游戏分别统计，提交受频控限制。',
    shop_goods: '发卡商品的分类、挂卡规格与上下架状态；与「价格套餐」分工：套餐管官网展示，商品管发卡上架。',
    shop_admin: '价格套餐、发卡商品、商店配置与订单在同一条链路里维护。',
    rt_overview: '运行时防护的当日概况：事件量、风险会话与策略命中。',
    rt_event_list: '按事件类型与危险等级过滤；命中策略的事件可直接终止进程或吊销会话。',
    rt_risk_sessions: '正在被风控关注或已阻断的会话。',
    rt_risk_devices: '存在多账号共用、虚拟机或机器码异常的设备。',
    rt_policy_list: '策略按软件生效；动作分为仅上报 / 终止进程 / 吊销会话三档。',
    rt_security: '运行时防护总览：安全事件、风险会话与风险设备在同一页查看，顶部数字四个页签共用；防护策略与 IP 黑名单单独在侧栏维护。',
    ip_ban_list: '按来源 IP 封禁，与设备黑名单互补 —— 机器码可以重装或伪造，IP 是最后一道物理隔离。命中即拒绝，生效点在接口限流之前。',
    users: '用户与设备管理。',
    cards: '卡密与批次管理。',
    agents: '代理商与激活码管理。',
    softwares: '软件、版本与客户端公告管理。',
    logs: '操作日志与审计日志。',
    files: '完整性校验与挂马扫描。',
    portal: '官网内容、公告、留言、反馈与展示位。',
};

const registry = {};

export function register(id, renderFn) {
    registry[id] = renderFn;
}

// ------------------------------------------------------------------
// 权限兜底
// ------------------------------------------------------------------
const GUARD_OF_PAGE = {
    softwares:     { perm: 'settings.business' },
    software_list: { perm: 'settings.business' },
    version_list:  { perm: 'settings.business' },
    client_notice_list: { perm: 'settings.business' },
    bigscreen:     { perm: 'user.read' },
    analytics:     { perm: 'user.read' },
    setting:       { perm: 'settings.site' },
    templates:     { perm: 'settings.site' },
    admins:        { perm: 'admin.manage' },
    files:         { perm: 'settings.business' },
    files_integrity: { perm: 'settings.business' },
    files_scan:      { perm: 'settings.business' },
    system_update: { perm: 'settings.infra' },
    shop_setting:  { perm: 'settings.site' },
    shop_goods:    { perm: 'settings.business' },
    plan_list:     { perm: 'content.manage' },
    portal_web:    { perm: 'settings.site' },
    games:         { perm: 'settings.site' },
};

function pageOpen(pid) {
    const g = GUARD_OF_PAGE[pid];
    return !g || can(g.perm);
}

export function visibleMenus() {
    return MENUS.slice();
}

// ------------------------------------------------------------------
// 导航状态
// ------------------------------------------------------------------
const navState = {
    open: new Set(),      // 已展开的复合菜单
    closed: new Set(),    // 已收起的分组
    tags: [],             // 已打开页面
    search: '',
};

function groupMenus(menus) {
    const groups = [];
    menus.forEach(m => {
        if (m.group) {
            groups.push({ group: m.group, items: [] });
        } else {
            if (!groups.length) groups.push({ group: '', items: [] });
            groups[groups.length - 1].items.push(m);
        }
    });
    return groups;
}

function parentOf(id) {
    return MENUS.find(m => COMPOSITES[m.id] && COMPOSITES[m.id].includes(id)) || null;
}

function groupOf(id) {
    const p = parentOf(id);
    const hit = p ? p : MENUS.find(m => m.id === id);
    return NAV_GROUPS.find(g => g.items.includes(hit)) || null;
}

const NAV_GROUPS = groupMenus(MENUS);

/** 只展开当前页所属分组 */
function focusGroup(id) {
    const g = groupOf(id);
    NAV_GROUPS.forEach(x => {
        if (g && x.group === g.group) navState.closed.delete(x.group);
        else navState.closed.add(x.group);
    });
}

/** 只展开当前页所属复合菜单 */
function focusParent(id) {
    navState.open.clear();
    const p = parentOf(id);
    if (p) navState.open.add(p.id);
}

function menuIconOf(id) {
    const p = parentOf(id);
    const hit = p || MENUS.find(m => m.id === id);
    return hit ? hit.icon : 'bi-dot';
}

// ------------------------------------------------------------------
// 菜单渲染
// ------------------------------------------------------------------
function itemHTML(m, active) {
    const kids = COMPOSITES[m.id];
    if (kids) {
        const open = navState.open.has(m.id);
        const hot = kids.includes(active);
        return `<div class="m-parent${open ? ' open' : ''}" data-pid="${m.id}">
            <div class="m-item${hot ? ' active' : ''}" data-parent="${m.id}" role="button" tabindex="0" aria-expanded="${open ? 'true' : 'false'}" title="${esc(m.name)}">
                <span class="m-ic"><i class="bi ${m.icon}"></i></span><span class="tx">${esc(m.name)}</span>
                <i class="bi bi-chevron-down chev"></i>
            </div>
            <div class="m-subs"><div class="m-subs-in">${kids.map(cid =>
                `<div class="m-sub${cid === active ? ' active' : ''}" data-page="${cid}" role="button" tabindex="0">${esc(TITLES[cid] || cid)}</div>`
            ).join('')}</div></div>
        </div>`;
    }
    return `<div class="m-item${m.id === active ? ' active' : ''}" data-page="${m.id}" role="button" tabindex="0" title="${esc(m.name)}">
        <span class="m-ic"><i class="bi ${m.icon}"></i></span><span class="tx">${esc(m.name)}</span>
    </div>`;
}

export function renderMenu() {
    const nav = document.getElementById('menu');
    if (!nav) return;

    const active = S.page;
    nav.innerHTML = NAV_GROUPS.map(g => {
        const closed = navState.closed.has(g.group);
        const items = g.items.map(m => itemHTML(m, active)).join('');
        return `<div class="m-group${closed ? ' closed' : ''}" data-group="${esc(g.group)}">
            <div class="m-title" data-g="${esc(g.group)}" role="button" tabindex="0" aria-expanded="${closed ? 'false' : 'true'}"><span>${esc(g.group)}</span><i class="bi bi-chevron-down"></i></div>
            <div class="m-items"><div class="m-items-in">${items}</div></div>
        </div>`;
    }).join('') + '<div class="menu-empty" hidden>没有匹配的菜单</div>';

    applySearch(navState.search);
}

/** 就地同步导航状态（不重建 DOM）
 *  直接重写 innerHTML 会让手风琴的高度过渡全部失效、还会闪一下；
 *  切页时只改 class，展开 / 收起才有动画。 */
export function syncMenu() {
    const nav = document.getElementById('menu');
    if (!nav) return;

    nav.querySelectorAll('.m-group').forEach(g => {
        const closed = navState.closed.has(g.dataset.group);
        g.classList.toggle('closed', closed);
        const t = g.querySelector('.m-title');
        if (t) t.setAttribute('aria-expanded', closed ? 'false' : 'true');
    });

    nav.querySelectorAll('.m-parent').forEach(p => {
        const open = navState.open.has(p.dataset.pid);
        p.classList.toggle('open', open);
        const it = p.querySelector('.m-item');
        if (it) it.setAttribute('aria-expanded', open ? 'true' : 'false');
    });

    const active = S.page;
    nav.querySelectorAll('.m-sub').forEach(s => s.classList.toggle('active', s.dataset.page === active));
    nav.querySelectorAll('.m-item[data-page]').forEach(it => it.classList.toggle('active', it.dataset.page === active));
    nav.querySelectorAll('.m-parent').forEach(p => {
        const hot = (COMPOSITES[p.dataset.pid] || []).includes(active);
        p.querySelector('.m-item')?.classList.toggle('active', hot);
    });

    applySearch(navState.search);
}

/** 菜单搜索：按关键词过滤菜单项，命中项自动展开 */
function applySearch(q) {    const nav = document.getElementById('menu');
    if (!nav) return;
    navState.search = q || '';
    const kw = navState.search.trim().toLowerCase();
    const emptyTip = nav.querySelector('.menu-empty');
    let total = 0;

    nav.querySelectorAll('.m-group').forEach(g => {
        let any = false;

        g.querySelectorAll('.m-parent').forEach(p => {
            const pName = (p.querySelector('.m-item .tx')?.textContent || '').toLowerCase();
            const pMatch = !!kw && pName.includes(kw);
            let subHit = false;

            p.querySelectorAll('.m-sub').forEach(s => {
                const hit = !kw || pMatch || s.textContent.toLowerCase().includes(kw);
                s.classList.toggle('is-hide', !hit);
                if (hit) subHit = true;
            });

            const show = !kw || pMatch || subHit;
            p.classList.toggle('is-hide', !show);
            if (show) any = true;
            if (kw && subHit) p.classList.add('open');
        });

        g.querySelectorAll('.m-item[data-page]').forEach(it => {
            const hit = !kw || (it.querySelector('.tx')?.textContent || '').toLowerCase().includes(kw);
            it.classList.toggle('is-hide', !hit);
            if (hit) any = true;
        });

        const showGroup = !kw || any;
        g.classList.toggle('is-hide', !showGroup);
        if (showGroup) total++;
    });

    if (emptyTip) emptyTip.hidden = total > 0;
}

// ------------------------------------------------------------------
// 标签条
// ------------------------------------------------------------------
function pushTag(id) {
    if (!navState.tags.some(t => t.id === id)) {
        if (navState.tags.length >= 10) navState.tags.shift();
        navState.tags.push({ id });
    }
}

export function renderTags() {
    const box = document.getElementById('tags');
    if (!box) return;

    if (!navState.tags.length) navState.tags.push({ id: S.page });

    box.innerHTML = navState.tags.map(t =>
        `<div class="ptag${t.id === S.page ? ' on' : ''}" data-page="${t.id}">${esc(TITLES[t.id] || t.id)}<span class="x" data-close="${t.id}" title="关闭"><i class="bi bi-x"></i></span></div>`
    ).join('') + `<div class="tags-right">
        <button class="icon-btn" data-tag="other" title="关闭其他"><i class="bi bi-list"></i></button>
        <button class="icon-btn" data-tag="all" title="关闭全部"><i class="bi bi-x-lg"></i></button>
    </div>`;
}

function closeTag(id) {
    const i = navState.tags.findIndex(t => t.id === id);
    if (i < 0) return;
    navState.tags.splice(i, 1);
    if (S.page === id) {
        const next = navState.tags[i] || navState.tags[i - 1];
        if (next) { go(next.id); return; }
        navState.tags = [{ id: 'dashboard' }];
        go('dashboard');
        return;
    }
    renderTags();
}

// ------------------------------------------------------------------
// 面包屑
// ------------------------------------------------------------------
export function renderCrumb() {
    const el = document.getElementById('crumb');
    if (!el) return;
    const p = parentOf(S.page);
    const g = groupOf(S.page);
    const icon = menuIconOf(S.page);
    const parts = [`<i class="bi bi-house"></i><span>首页</span>`];
    if (g && g.group) parts.push(`<i class="bi bi-chevron-right"></i><span>${esc(g.group)}</span>`);
    if (p) parts.push(`<i class="bi bi-chevron-right"></i><span>${esc(p.name)}</span>`);
    parts.push(`<i class="bi bi-chevron-right"></i><b><i class="bi ${icon}" style="margin-right:5px;font-size:12px"></i>${esc(TITLES[S.page] || '')}</b>`);
    el.innerHTML = parts.join('');
}

// ------------------------------------------------------------------
// 页面标题区（把首个列表卡片的 h3 + 操作按钮抬成 page-head）
// ------------------------------------------------------------------
let enhanceTimer = null;
let observer = null;

function ensureObserver() {
    if (observer) return;
    const c = document.getElementById('content');
    if (!c) return;
    observer = new MutationObserver(() => {
        clearTimeout(enhanceTimer);
        // 尽快抬升标题区：晚太多会跟卡片的淡入错开，看起来像「先出内容后出标题」
        enhanceTimer = setTimeout(enhanceHead, 16);
    });
    observer.observe(c, { childList: true, subtree: true });
}

function enhanceHead() {
    const c = document.getElementById('content');
    if (!c) return;

    // 统计卡图标补齐：每次内容变化都扫一遍（幂等，已有图标不会重复插入）
    decorateStats(c);
    // 表格横向溢出提示：列多的表在窄屏会被截断，给滚动条 + 右侧渐隐
    decorateTables(c);

    // 先把所有「.toolbar 嵌在 .acts 内部」的卡片头都修正成直接子元素。
    // 这一步不限首卡：一屏多卡（shop_goods 的卡类型页 / agent_code 等）也要正位，
    // 否则筛选条会被 .acts 的网格挤到标题右侧或叠成一团。
    c.querySelectorAll('.card-head > .acts .toolbar').forEach(tb => {
        const head = tb.closest('.card-head');
        if (head) head.appendChild(tb);
    });

    const card = c.querySelector('.card');
    const exist = c.querySelector(':scope > .page-head');

    // 页面自己画了标题区（如仪表盘）→ 不再代劳
    if (exist && exist.dataset.manual === '1') return;

    // 只有「列表卡（.card-head + .table-wrap）」才从卡片标题生成页头；
    // 统计 / 图表 / 大屏这类页面走独立页头。判断必须在删旧页头之前，
    // 否则每轮都会删掉刚插入的页头再补回来，动画永远停在第一帧。
    const listCard = card && card.dataset.headDone === undefined
        && card.querySelector(':scope > .card-head')
        && card.querySelector('.table-wrap');
    if (!listCard) {
        if (card && card.dataset.headDone === '1') return;
        ensurePageHead(c);
        return;
    }

    // 页面重新渲染（筛选 / 翻页）后旧标题区还在 → 重建
    if (exist) exist.remove();

    const ch = card.querySelector(':scope > .card-head');
    const h3 = ch.querySelector(':scope > h3');
    const acts = ch.querySelector(':scope > .acts');
    if (!h3 && !acts) { card.dataset.headDone = '1'; ensurePageHead(c); return; }

    // 卡片标题必须就是页面标题才提升为页头；否则（例如防护页首卡是「事件类型分布」）
    // 会把某个区块标题误当成页面标题，改为生成标准页头、卡片保留自己的小节标题。
    const pageTitle = TITLES[S.page] || '';
    const headTxt = h3 ? h3.textContent.trim() : '';
    // 「用户组列表」这类只比页面标题多一个后缀的，抬上去更自然；
    // 「事件类型分布」这种纯小节标题则不能当页面标题。
    const sameHead = !!headTxt && (headTxt === pageTitle
        || (pageTitle.length >= 3 && headTxt.includes(pageTitle)));
    if (!sameHead) {
        card.dataset.headDone = '1';
        ensurePageHead(c);
        return;
    }
    const title = pageTitle;
    const desc = PAGE_DESC[S.page] || '';
    const head = document.createElement('div');
    head.className = 'page-head';
    head.innerHTML = `<div>
        <h1><i class="bi ${menuIconOf(S.page)}"></i>${esc(title)}</h1>
        ${desc ? `<p>${desc}</p>` : ''}
    </div><div class="ph-acts"></div>`;

    // 部分页面把 .toolbar 写在 .acts 内部（agent / seller / shop / shop_goods / version …），
    // 直接搬 .acts 会把整条筛选器挪到页面标题右侧。先把内嵌的 toolbar 摘回卡片头，
    // 页头只保留纯操作按钮，筛选条留在卡片里独占一行。
    if (acts) {
        acts.querySelectorAll('.toolbar').forEach(tb => ch.appendChild(tb));
        head.querySelector('.ph-acts').appendChild(acts);
    }
    c.insertBefore(head, c.firstChild);

    if (h3) h3.remove();
    if (!ch.querySelector('.toolbar') && !ch.querySelector('.acts')) ch.remove();
    else ch.classList.add('headless');

    card.dataset.headDone = '1';
}

/**
 * 独立页头（非列表页兜底）
 * ------------------------------------------------------------------
 * 列表页的页头来自卡片标题（上面的逻辑）；统计 / 图表 / 大屏这类页面首屏没有
 * 带 .table-wrap 的卡片，就按 TITLES + PAGE_DESC 生成一个，顶部工具栏挪到右侧。
 * 系统设置保持自身版式不动。
 */
// 设置页的卡片以页内 tab 开头，没有自己的标题区，交给 ensurePageHead 补统一页头
const NO_AUTO_HEAD = new Set();

function ensurePageHead(c) {
    if (NO_AUTO_HEAD.has(S.page)) return;
    if (c.querySelector(':scope > .page-head')) return;
    if (c.querySelector(':scope > .loading')) return;
    if (!c.firstElementChild) return;

    const title = TITLES[S.page];
    if (!title) return;
    const desc = PAGE_DESC[S.page] || '';
    const head = document.createElement('div');
    head.className = 'page-head';
    head.innerHTML = `<div>
        <h1><i class="bi ${menuIconOf(S.page)}"></i>${esc(title)}</h1>
        ${desc ? `<p>${desc}</p>` : ''}
    </div><div class="ph-acts"></div>`;

    const tb = c.querySelector(':scope > .toolbar');
    if (tb) {
        tb.style.marginBottom = '0';
        head.querySelector('.ph-acts').appendChild(tb);
    }
    c.insertBefore(head, c.firstChild);
}

// ------------------------------------------------------------------
// 内容渲染
// ------------------------------------------------------------------
/**
 * 首屏骨架
 * ------------------------------------------------------------------
 * 页面模块大多会先写自己的 .loading，但那是 go() 之后的事；go() 之前
 * （await 会话校验 / 模块预加载）内容区什么都没有。这里铺一层与真实版式
 * 同构的灰块占位，避免刷新时整块空白，也避免遮罩撤掉后「先空白再跳内容」。
 */
export function showSkeleton() {
    const c = document.getElementById('content');
    if (!c || c.firstElementChild) return;

    const statCard = `<div class="sk-card">
        <div class="sk-bar" style="width:54%;height:12px"></div>
        <div class="sk-bar" style="width:40%;height:26px;margin-top:16px"></div>
        <div class="sk-bar" style="width:66%;height:11px;margin-top:15px"></div>
    </div>`;
    const rows = [94, 78, 88, 70, 84, 62]
        .map(w => `<div class="sk-bar" style="width:${w}%;height:12px"></div>`).join('');

    c.innerHTML = `<div class="sk-wrap" aria-hidden="true">
        <div class="sk-head">
            <div class="sk-bar" style="width:186px;height:26px"></div>
            <div class="sk-bar" style="width:min(520px,84%);height:12px;margin-top:15px"></div>
        </div>
        <div class="sk-stats">${statCard.repeat(4)}</div>
        <div class="sk-card sk-block">
            <div class="sk-bar" style="width:150px;height:14px"></div>
            <div class="sk-rows">${rows}</div>
        </div>
    </div>`;
}

export function replayContentAnim() {
    const el = document.getElementById('content');
    if (!el) return;
    // 加载占位不播动画，避免「转圈 → 内容」两次闪
    if (el.querySelector(':scope > .loading')) return;
    el.querySelectorAll(':scope > *').forEach(n => {
        n.style.animation = 'none';
        void n.offsetWidth;
        n.style.animation = '';
    });
}

function renderPage() {
    const c = document.getElementById('content');
    if (!c) return;

    // 切页从顶部开始，避免上一页滚到一半时新页面「像从中间冒出来」
    c.scrollTop = 0;

    // 每次渲染自增：页面模块在 await 之后用 isStale(seq) 判断自己是否已被切走
    S.renderSeq += 1;
    const seq = S.renderSeq;

    if (!pageOpen(S.page)) {
        c.innerHTML = empty('<i class="bi bi-shield-lock"></i>', '该功能未授权，请联系超级管理员开通');
        replayContentAnim();
        return;
    }

    const pageAtRender = S.page;
    const fn = registry[pageAtRender];
    if (fn) {
        try {
            // 页面模块多为 async：同步 throw 能被这里接住，但 reject 只会变成
            // 未处理的 Promise，内容区就永远停在 .loading。所以额外挂 catch。
            const ret = fn(seq);
            if (ret && typeof ret.catch === 'function') {
                ret.catch(err => {
                    console.error('[page]', pageAtRender, err);
                    // 已经切走就什么都不做：此时 #content 里是新页面的 DOM
                    if (isStale(seq)) return;
                    const cc = document.getElementById('content');
                    if (cc && cc.querySelector('.loading')) {
                        cc.innerHTML = empty('<i class="bi bi-exclamation-triangle"></i>', '页面加载失败，请刷新后重试');
                    }
                });
            }
        } catch (err) {
            // 页面模块自身抛错时不能把内容区留白，至少给出去向明确的提示
            console.error('[page]', pageAtRender, err);
            c.innerHTML = empty('<i class="bi bi-exclamation-triangle"></i>', '页面加载失败，请刷新后重试');
        }
    } else {
        c.innerHTML = empty('<i class="bi bi-gear"></i>', '页面开发中');
    }
    // 异步页面若没有先写占位节点，这里补骨架，避免「切页 → 空白 → 内容」抖动
    if (!c.firstElementChild) showSkeleton();
    replayContentAnim();
}

/**
 * 页面是否已被切走
 * ------------------------------------------------------------------
 * 页面模块在 await 之后调用：isStale(seq) 为 true 表示用户已经切到别的页面，
 * 本次响应必须整体丢弃（不写 DOM、不绑事件），否则会覆盖新页面。
 * seq 由 router 作为参数传给 render(seq)；老模块不接参数时传 undefined，
 * 此时退回比较 S.page，兼容未改造的页面。
 */
export function isStale(seq, page) {
    if (typeof seq === 'number') return seq !== S.renderSeq;
    if (page) return S.page !== page;
    return false;
}

export function go(page) {
    if (!TITLES[page] && LEGACY_MAP[page]) page = LEGACY_MAP[page];

    // 复合菜单本身不是页面：落到它第一个子页
    if (COMPOSITES[page]) page = COMPOSITES[page].find(pageOpen) || COMPOSITES[page][0];

    const known = MENUS.some(m => m.id === page || (COMPOSITES[m.id] && COMPOSITES[m.id].includes(page)));
    if (!known) page = 'dashboard';

    S.page = page;
    pushTag(page);
    // 折叠态（mini）下所有分组都保持展开，侧栏图标才不会只剩当前组几个
    if (isMini()) NAV_GROUPS.forEach(x => navState.closed.delete(x.group));
    else focusGroup(page);
    focusParent(page);

    if (location.hash !== '#' + page) {
        history.replaceState(null, '', '#' + page);
    }

    if (!document.querySelector('#menu .m-group')) renderMenu();
    else syncMenu();
    renderTags();
    renderCrumb();
    renderPage();
    ensureObserver();
}

function isMini() {
    return !!document.getElementById('appShell')?.classList.contains('mini');
}

/** 侧栏折叠 / 展开：同步菜单的展开状态，让高度过渡与宽度过渡一起走 */
export function setMiniMode(on) {
    if (on) NAV_GROUPS.forEach(g => navState.closed.delete(g.group));
    else focusGroup(S.page);
    if (document.querySelector('#menu .m-group')) syncMenu();
}

/** app.js 的旧入口名 */
export function renderNav() {
    renderMenu();
    renderTags();
    renderCrumb();
}

export function filterMenu(q) {
    applySearch(q);
}

export function setAllGroups(collapsed) {
    if (collapsed) NAV_GROUPS.forEach(g => navState.closed.add(g.group));
    else navState.closed.clear();
    renderMenu();
}

export function currentFromHash() {
    const h = (location.hash || '').replace(/^#/, '');
    if (registry[h] || COMPOSITES[h] || MENUS.some(m => m.id === h)) return h;
    if (LEGACY_MAP[h]) return LEGACY_MAP[h];
    return 'dashboard';
}

// ------------------------------------------------------------------
// 交互绑定（只绑一次）
// ------------------------------------------------------------------
function goPage(id) {
    if (!id) return;
    go(id);
}

document.addEventListener('click', e => {
    const t = e.target;
    if (!(t instanceof Element)) return;

    // 菜单分组折叠
    const gt = t.closest('#menu [data-g]');
    if (gt) {
        const g = gt.dataset.g;
        const willOpen = navState.closed.has(g);
        NAV_GROUPS.forEach(x => {
            if (willOpen && x.group === g) navState.closed.delete(x.group);
            else navState.closed.add(x.group);
        });
        document.querySelectorAll('#menu .m-group').forEach(el => {
            const t2 = el.querySelector('[data-g]');
            if (!t2) return;
            const closed = navState.closed.has(t2.dataset.g);
            el.classList.toggle('closed', closed);
            t2.setAttribute('aria-expanded', closed ? 'false' : 'true');
        });
        return;
    }

    // 复合菜单展开 / 收起（手风琴）
    const pt = t.closest('#menu [data-parent]');
    if (pt) {
        const id = pt.dataset.parent;

        // 窄屏（≤980）侧栏被 CSS 固定成图标栏，子菜单没有展开空间：直接进第一个子页
        if (window.matchMedia('(max-width: 980px)').matches) {
            go((COMPOSITES[id] || []).find(pageOpen) || (COMPOSITES[id] || [])[0]);
            return;
        }

        // 折叠态只显示图标，子菜单不可见：先展开侧栏，再打开这个复合菜单
        if (isMini()) {
            const shell = document.getElementById('appShell');
            shell?.classList.remove('mini');
            try { localStorage.setItem('nb_admin_mini', '0'); } catch (err) {}
            const grp = NAV_GROUPS.find(g => g.items.some(m => m.id === id));
            NAV_GROUPS.forEach(x => {
                if (grp && x.group === grp.group) navState.closed.delete(x.group);
                else navState.closed.add(x.group);
            });
            navState.open.clear();
            navState.open.add(id);
            syncMenu();
            return;
        }

        const willOpen = !navState.open.has(id);
        if (willOpen) {
            navState.open.clear();
            navState.open.add(id);
            document.querySelectorAll('#menu .m-parent.open').forEach(el => {
                if (el !== pt.closest('.m-parent')) el.classList.remove('open');
            });
        } else {
            navState.open.delete(id);
        }
        const el = pt.closest('.m-parent');
        if (el) {
            el.classList.toggle('open', willOpen);
            pt.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
        }
        return;
    }

    const mp = t.closest('#menu [data-page]');
    if (mp) { goPage(mp.dataset.page); return; }

    // 标签条
    const tagClose = t.closest('#tags [data-close]');
    if (tagClose) { e.stopPropagation(); closeTag(tagClose.dataset.close); return; }

    const tagAct = t.closest('#tags [data-tag]');
    if (tagAct) {
        if (tagAct.dataset.tag === 'all') {
            navState.tags = [{ id: 'dashboard' }];
            go('dashboard');
        } else {
            navState.tags = navState.tags.filter(x => x.id === S.page);
            if (!navState.tags.length) navState.tags = [{ id: S.page }];
            renderTags();
        }
        return;
    }

    const tag = t.closest('#tags [data-page]');
    if (tag) { goPage(tag.dataset.page); return; }

    // data-go：只认已知页面 id（分页器也用 data-go="2" 这种页码，不能当路由）
    const jump = t.closest('[data-go]');
    if (jump && !jump.closest('.pager')) {
        const target = jump.dataset.go;
        if (TITLES[target]) goPage(target);
    }
});

// 键盘可达：菜单项 / 分组标题
document.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const t = e.target;
    if (!(t instanceof Element)) return;
    const hit = t.closest('#menu [data-page], #menu [data-g], #menu [data-parent]');
    if (!hit) return;
    e.preventDefault();
    hit.dispatchEvent(new MouseEvent('click', { bubbles: true }));
});
