/**
 * 列表页共用展示组件
 * ------------------------------------------------------------------
 * 设备页（device.js）先落地了这一套，用户 / 用户组 / 黑名单 / 会话页随后跟进。
 * 统一抽到这里，避免每个页面各写一份头像配色、相对时间、圆点标签，
 * 改一次到处生效。样式在 assets/css/ui.css 的「列表页通用组件」段落。
 */
import { esc } from './util.js';

/* ---- 头像：按名字散列取色，同一个人在任何页面都是同一色 ---- */
const AV_COLORS = ['#165DFF', '#722ED1', '#0FC6C2', '#FF7D00', '#F53F3F', '#00B42A', '#EB2F96', '#2F54EB'];

export function avatar(name, size = 24, glyph = '') {
    const n = String(name || '?');
    let h = 0;
    for (let i = 0; i < n.length; i++) h = (h * 31 + n.charCodeAt(i)) >>> 0;
    const bg = AV_COLORS[h % AV_COLORS.length];
    const extra = size === 24
        ? ''
        : `;width:${size}px;height:${size}px;font-size:${Math.round(size * 0.46)}px`;
    const text = String(glyph || n.slice(0, 1)).toUpperCase();
    return `<span class="uav" style="background:${bg}${extra}">${esc(text)}</span>`;
}

/**
 * 头像 + 用户名（含可选副标题，如昵称 / 邮箱）
 * 头像首字优先取副标题（昵称）—— 用户名常是 demo001_ab12 这类机器名，
 * 取首字会全变成同一个字母，看起来像没渲染；中文昵称首字区分度最好。
 * 但配色仍按用户名散列，保证同一个人在任何页面颜色一致。
 */
export function userCell(name, sub = '') {
    const seed = String(name || '?');
    const glyph = sub ? String(sub).slice(0, 1) : seed.slice(0, 1);
    return `<span class="u-cell">${avatar(seed, 24, glyph)}<span class="u-main">
        <b class="u-name">${esc(name || '-')}</b>
        ${sub ? `<small class="u-sub">${esc(sub)}</small>` : ''}
    </span></span>`;
}

/* ---- 圆点标签：比纯色块更容易扫读，颜色见 ui.css .dotag ---- */
export function dotag(text, color = 'gray', title = '') {
    return `<span class="dotag ${color}"${title ? ` title="${esc(title)}"` : ''}>${esc(text)}</span>`;
}

/** 等宽胶囊：机器码 / IP / 卡密等长串，长值自动省略，不撑宽表格 */
export function codePill(text, title = '') {
    const t = String(text == null ? '' : text);
    return `<span class="code-pill" title="${esc(title || t)}">${esc(t || '-')}</span>`;
}

/**
 * 相对时间
 * 最近用「刚刚 / N 分钟前」，跨天退回「昨天 HH:mm / 前天 HH:mm」，再久显示日期。
 * 传 0 或空返回 '-'；也接受已经是格式化字符串的值（原样返回）。
 */
export function relTime(ts) {
    if (ts === null || ts === undefined || ts === '' || ts === 0) return '-';
    if (typeof ts === 'string' && !/^\d+$/.test(ts)) return ts;

    const n = parseInt(ts, 10);
    if (!n || n <= 0) return '-';

    const now = Math.floor(Date.now() / 1000);
    const diff = now - n;
    if (diff < 60) return '刚刚';
    if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
    if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`;

    const d = new Date(n * 1000);
    const p = x => String(x).padStart(2, '0');
    const hm = `${p(d.getHours())}:${p(d.getMinutes())}`;

    const day0 = new Date();
    day0.setHours(0, 0, 0, 0);
    const days = Math.floor((day0.getTime() / 1000 - n) / 86400);
    if (days < 1) return `昨天 ${hm}`;
    if (days < 2) return `前天 ${hm}`;
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * 进度条（配额 / 设备数占用等）
 * pct 传 0~100；超 85% 转橙、超 100% 转红，避免「满了还是一片蓝」。
 */
export function miniBar(pct, label = '') {
    const v = Math.max(0, Math.min(100, Math.round(pct || 0)));
    const color = v >= 100 ? 'var(--danger)' : (v >= 85 ? 'var(--warning)' : 'var(--primary)');
    return `<span class="mini-bar" title="${esc(label || v + '%')}">
        <i style="width:${v}%;background:${color}"></i>
    </span>`;
}

/**
 * 概览条（页面顶部的小统计卡）
 * items: [{ label, value, color, icon }]
 * 与 .stats 的区别：更紧凑、横向排列，用于「4~6 个数字，只需要一眼扫过」的场景。
 */
export function summaryBar(items) {
    const cells = items.map(it => `
        <div class="sum-cell${it.color ? ' ' + it.color : ''}">
            ${it.icon ? `<i class="bi ${it.icon}"></i>` : ''}
            <div class="sum-body">
                <div class="sum-val">${it.value}</div>
                <div class="sum-lab">${esc(it.label)}</div>
            </div>
        </div>`).join('');
    return `<div class="sum-bar">${cells}</div>`;
}
