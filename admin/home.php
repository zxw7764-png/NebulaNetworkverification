<?php
/**
 * Nebula 网络验证
 *
 * @copyright Copyright (c) 2026 Nebula 网络验证项目作者. All rights reserved.
 * @license   使用许可协议（可部署自用，禁止二次开发与再分发），详见根目录 LICENSE
 */

/**
 * 管理后台页面入口
 * ------------------------------------------------------------------
 * 与 index.php（API 入口）分离：
 *   /admin/          -> 本文件（页面）
 *   /admin/index.php -> API
 *
 * 由 PHP 输出 HTML 骨架，动态注入运行时参数：
 *   - 接口入口地址
 *   - 会话令牌存储 key（随机化）
 *   - 一次性 CSRF 令牌
 * 前端业务逻辑全部在 assets/js/ 下，按模块拆分，不在此内联。
 */

require_once __DIR__ . '/../lib/bootstrap.php';

// 会话 Cookie 引导（P1-09）：与 API 入口共用同一套 Cookie 参数
SessionCookie::init(
    'nb_admin_sid',
    'admin.cookie_session',
    'admin.cookie_name',
    'admin.cookie_secure'
);

// 未安装时引导到安装向导
if (!is_file(NB_ROOT . '/install/install.lock')) {
    header('Location: ../install/install.php');
    exit;
}

// ------------------------------------------------------------------
// 后台入口保护（可选）
// 入口 token 优先读数据库（安装时自动生成），未设置时回落 config.php
// ------------------------------------------------------------------
$entryKey = (string) (Setting::get('admin_entry_key') ?: Config::get('admin.entry_key', ''));
if ($entryKey !== '') {
    $given = isset($_GET['k']) ? (string) $_GET['k'] : '';
    $cookieVal = $_COOKIE['nb_entry'] ?? '';
    $expectCookie = hash('sha256', $entryKey . '|' . Util::ip());

    if (hash_equals($expectCookie, $cookieVal)) {
        // cookie 有效，放行
    } elseif ($given !== '' && hash_equals($entryKey, $given)) {
        setcookie('nb_entry', $expectCookie, [
            'expires'  => time() + 86400,
            'path'     => '/',
            'httponly' => true,
            'samesite' => 'Lax',
        ]);
    } else {
        // 入口密钥缺失或错误：返回仿真 404，不暴露后台存在
        fake_404_exit();
    }
}

// ------------------------------------------------------------------
// 动态生成前端运行参数
// ------------------------------------------------------------------
$tokenKey = 'nb_t_' . substr(hash('sha256', (string) Config::get('crypto.aes_key', 'xr') . '|tk'), 0, 12);
$csrf     = Util::csrfToken();

$runtime = [
    'entry'    => 'index.php',
    'tokenKey' => $tokenKey,
    'csrf'     => $csrf,
    'headers'  => ['X-CSRF' => $csrf],
    // 当前后台版本：会话页要用它判断「客户端版本是否落后」，页脚也用它
    'version'  => NB_VERSION,
    // Cookie 会话模式（P1-09）：true 时前端不再把令牌写 localStorage，
    // 完全依赖 HttpOnly Cookie 由浏览器自动携带。
    // 前端仍会保存 session_key（P0-02 的第二因子），它在 Cookie 里没有。
    'cookie'   => SessionCookie::enabled(),
];

// 侧边栏品牌区：站点名称（后台「站点设置」里改的），未设置时回落 Nebula Menu
$siteName = trim((string) (Setting::get('site_name') ?: 'Nebula Menu'));
// 管理后台 Logo：固定使用站点根目录的 logo.png，不跟随「官网 / 发卡网 Logo」设置。
// 原因：后台是管理员自己的工作台，换官网运营素材时不应该把后台品牌图标一起换掉。
// 需要改后台图标时，直接替换站点根目录的 logo.png（或改这一行）。
$adminLogo = '../logo.png';

// ------------------------------------------------------------------
// 登录页是否显示「动态验证码」：
//   本站只要有任一个管理员开启了二次验证 → 显示（开了 2FA 的账号可一步登录完，
//   不用先失败一次等服务端回 2006 才展开输入框）；
//   全站都没开启 → 整个字段不渲染，不给普通站点添乱。
// 只暴露「本站启用了 2FA」这个事实，不暴露是哪个账号，因此不构成账号枚举。
// ------------------------------------------------------------------
$totpInUse = AdminAuth::totpInUse();

// ------------------------------------------------------------------
// 登录页品牌区指标（真实数据，口径与后台首页 / 统计总览保持一致）
//   今日验证请求：api_stats 当日 call_count 合计（客户端每次握手/登录/心跳都计一条）
//   在线设备    ：心跳超时窗口内 status=1 的去重机器数（同机多账号只算一台）
//   平均响应    ：最近一个有样本日期的加权耗时 SUM(avg_ms*call_count)/SUM(call_count)
// 取不到数据（未建统计表、统计关闭、当天零流量）时为 null，模板显示「—」。
// 登录页可能被频繁刷新/爆破，整段结果缓存 60 秒，避免每次都扫统计表；
// 任何异常都只影响这三个数字，绝不阻断登录页渲染。
// ------------------------------------------------------------------
$brandStat = ['verify' => null, 'online' => null, 'avg_ms' => null, 'avg_date' => null];
try {
    $brandStat = Cache::remember('login_brand_stat', 60, static function (): array {
        $stat = ['verify' => null, 'online' => null, 'avg_ms' => null, 'avg_date' => null];

        $stat['verify'] = (int) Database::value(
            'SELECT IFNULL(SUM(call_count), 0) FROM ' . Database::t('api_stats') . ' WHERE stat_date = ?',
            [date('Y-m-d')]
        );

        $stat['online'] = (int) Database::value(
            'SELECT COUNT(DISTINCT machine_id) FROM ' . Database::t('sessions') . "
             WHERE status = 1 AND machine_id <> '' AND last_active > ?",
            [time() - (int) Policy::heartbeatTimeout()]
        );

        // 当天可能还没产生样本，退到最近一个有统计数据的日期，避免永远显示「—」
        $statDate = Database::value(
            'SELECT MAX(stat_date) FROM ' . Database::t('api_stats') . ' WHERE call_count > 0 AND avg_ms > 0'
        );
        if ($statDate) {
            $avg = Database::value(
                'SELECT ROUND(SUM(avg_ms * call_count) / NULLIF(SUM(call_count), 0))
                 FROM ' . Database::t('api_stats') . ' WHERE stat_date = ?',
                [$statDate]
            );
            $stat['avg_ms']   = $avg === null ? null : (int) $avg;
            $stat['avg_date'] = (string) $statDate;
        }

        return $stat;
    });
    if (!is_array($brandStat)) {
        $brandStat = ['verify' => null, 'online' => null, 'avg_ms' => null, 'avg_date' => null];
    }
} catch (\Throwable $e) {
    $brandStat = ['verify' => null, 'online' => null, 'avg_ms' => null, 'avg_date' => null];
}

// 数字格式化：null → 「—」，否则千分位
$brandNum = static function (?int $v): string {
    return $v === null ? '—' : number_format($v);
};
?>
<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow, noarchive">
<meta name="referrer" content="no-referrer">
<title>Nebula Menu · 管理后台</title>
<script nonce="<?= NB_CSP_NONCE ?>">
/* 防闪烁（FOUC）：在 CSS 加载前把主题落到 <html data-theme> 上，
   与 assets/js/core/theme.js 的读写规则保持一致（localStorage: nb_theme） */
(function () {
    try {
        var t = localStorage.getItem('nb_theme');
        if (t !== 'dark' && t !== 'light') {
            t = (window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
        }
        document.documentElement.setAttribute('data-theme', t);
    } catch (e) { document.documentElement.setAttribute('data-theme', 'light'); }
})();
</script>
<link rel="stylesheet" href="assets/icons/bootstrap-icons.min.css?v=<?= esc_attr(NB_VERSION) ?>">
<link rel="stylesheet" href="assets/css/main.css?v=<?= esc_attr(NB_VERSION) ?>">
<link rel="stylesheet" href="assets/css/ui.css?v=<?= esc_attr(NB_VERSION) ?>">
</head>
<body>

<div id="bootMask"><div class="spinner"></div>正在加载管理后台...</div>

<!-- ============ 登录页（结构按 nebula-login-admin.html 重构） ============ -->
<div id="loginPage" style="display:none">
<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
<symbol id="l-user" viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4.5 20c0-3.9 3.4-6.6 7.5-6.6s7.5 2.7 7.5 6.6"/></symbol>
<symbol id="l-lock" viewBox="0 0 24 24"><rect x="4.6" y="10" width="14.8" height="10.6" rx="2"/><path d="M8.2 10V7.2a3.8 3.8 0 017.6 0V10"/></symbol>
<symbol id="l-shield" viewBox="0 0 24 24"><path d="M12 3.2l7.2 2.7v5.5c0 4.4-3 7.7-7.2 9.4-4.2-1.7-7.2-5-7.2-9.4V5.9z"/><path d="M9 12.1l2.1 2.1 4-4.2"/></symbol>
<symbol id="l-chart" viewBox="0 0 24 24"><path d="M4 19.5V9M9.3 19.5V5M14.6 19.5v-6M20 19.5V8.5"/></symbol>
<symbol id="l-net" viewBox="0 0 24 24"><circle cx="12" cy="5.5" r="2.4"/><circle cx="5.5" cy="17.5" r="2.4"/><circle cx="18.5" cy="17.5" r="2.4"/><path d="M10.4 7.7L7.1 15.3M13.6 7.7l3.3 7.6M7.9 17.5h8.2"/></symbol>
<symbol id="l-eye" viewBox="0 0 24 24"><path d="M2.6 12S6 5.6 12 5.6 21.4 12 21.4 12 18 18.4 12 18.4 2.6 12 2.6 12z"/><circle cx="12" cy="12" r="2.8"/></symbol>
<symbol id="l-eye-off" viewBox="0 0 24 24"><path d="M4 4l16 16"/><path d="M9.6 6.3A9.6 9.6 0 0112 6c6.4 0 9.8 6 9.8 6a17 17 0 01-3.3 4.1M6.3 7.6A17 17 0 002.2 12s3.4 6.2 9.8 6.2c1.2 0 2.3-.2 3.3-.6"/><path d="M9.9 9.9a3 3 0 004.2 4.2"/></symbol>
<symbol id="l-refresh" viewBox="0 0 24 24"><path d="M20 12a8 8 0 10-2.6 5.9"/><path d="M20.4 4.8v5h-5"/></symbol>
<symbol id="l-moon" viewBox="0 0 24 24"><path d="M20.4 14.2A8.6 8.6 0 019.8 3.6a8.8 8.8 0 100 17.2 8.6 8.6 0 0010.6-6.6z"/></symbol>
<symbol id="l-sun" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.2 5.2l1.4 1.4M17.4 17.4l1.4 1.4M18.8 5.2l-1.4 1.4M6.6 17.4l-1.4 1.4"/></symbol>
<symbol id="l-help" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M9.6 9.2a2.5 2.5 0 014.9.8c0 1.7-2.4 2.1-2.4 3.6"/><circle cx="12" cy="17" r=".7" fill="currentColor" stroke="none"/></symbol>
<symbol id="l-alert" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7.6v5.6"/><circle cx="12" cy="16.6" r=".8" fill="currentColor" stroke="none"/></symbol>
<symbol id="l-arrow-left" viewBox="0 0 24 24"><path d="M20 12H4M10 6l-6 6 6 6"/></symbol>
<symbol id="l-check" viewBox="0 0 24 24"><path d="M4.5 12.5l5 5 10-11"/></symbol>
<symbol id="l-arrow-right" viewBox="0 0 24 24"><path d="M4 12h16M14 6l6 6-6 6"/></symbol>
<symbol id="l-key" viewBox="0 0 24 24"><circle cx="8.2" cy="12" r="4.2"/><path d="M12.4 12H21M17.4 12v3.4M20 12v2.6"/></symbol>
<symbol id="l-mail" viewBox="0 0 24 24"><rect x="2.5" y="5" width="19" height="14" rx="2"/><path d="M3.2 6.4l8.8 6 8.8-6"/></symbol>
<symbol id="l-globe" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M3.2 12h17.6M12 3a15 15 0 010 18 15 15 0 010-18z"/></symbol>
</defs></svg>

<div class="lg">
    <!-- 左：品牌区（深色，仅桌面端显示） -->
    <aside class="brand-panel">
        <svg class="bp-art" viewBox="0 0 320 320" aria-hidden="true">
            <g stroke="rgba(125,168,255,.28)" fill="none">
                <circle cx="160" cy="160" r="58"/><circle cx="160" cy="160" r="104"/><circle cx="160" cy="160" r="150" stroke-dasharray="3 9"/>
            </g>
            <g stroke="rgba(125,168,255,.35)">
                <path d="M160 56v208M56 160h208M86 86l148 148M234 86L86 234"/>
            </g>
            <g fill="#7DA8FF">
                <circle cx="160" cy="56" r="3.6"/><circle cx="264" cy="160" r="3.6"/><circle cx="160" cy="264" r="3.6"/><circle cx="56" cy="160" r="3.6"/>
                <circle cx="234" cy="86" r="2.6"/><circle cx="86" cy="234" r="2.6"/><circle cx="234" cy="234" r="2.6"/><circle cx="86" cy="86" r="2.6"/>
            </g>
            <circle cx="160" cy="160" r="7" fill="#6FE3DE" opacity=".9"/>
            <circle cx="160" cy="160" r="16" fill="none" stroke="rgba(111,227,222,.45)"/>
        </svg>

        <div class="bp-top rise" style="--d:0.04s">
            <img class="bp-logo" src="<?= esc_attr($adminLogo) ?>?v=<?= esc_attr(NB_VERSION) ?>" alt="">
            <div class="bp-name"><?= esc_attr($siteName) ?><span>LICENSE PLATFORM</span></div>
        </div>

        <div class="bp-main">
            <div class="bp-kicker rise" style="--d:0.1s"><i></i>Secure by design</div>
            <h1 class="rise" style="--d:0.15s">让每一次授权<br><em>都可验证、可追溯</em></h1>
            <p class="bp-sub rise" style="--d:0.2s">端到端加密握手、设备指纹风控与实时卡密鉴权，为软件分发提供一套可落地的授权基础设施。</p>

            <ul class="bp-feats">
                <li class="rise" style="--d:0.25s">
                    <span class="fi"><svg class="ic"><use href="#l-shield"/></svg></span>
                    <div><b>加密握手与防重放</b><span>ECDH 协商 + HKDF 派生会话密钥，握手签名与业务请求双向校验</span></div>
                </li>
                <li class="rise" style="--d:0.29s">
                    <span class="fi"><svg class="ic"><use href="#l-net"/></svg></span>
                    <div><b>设备指纹与风险识别</b><span>多账号共用、虚拟机、调试器与 IP 跳变实时命中并阻断</span></div>
                </li>
                <li class="rise" style="--d:0.33s">
                    <span class="fi"><svg class="ic"><use href="#l-chart"/></svg></span>
                    <div><b>全链路审计</b><span>登录、发卡、换绑、封禁操作留痕，支持导出与回溯</span></div>
                </li>
            </ul>

            <div class="bp-metrics rise" style="--d:0.38s">
                <div><span>今日验证请求</span><b><?= $brandNum($brandStat['verify']) ?></b></div>
                <div><span>在线设备</span><b><?= $brandNum($brandStat['online']) ?></b></div>
                <div<?php if ($brandStat['avg_date']): ?> title="统计样本日 <?= esc_attr($brandStat['avg_date']) ?>"<?php endif; ?>><span>平均响应</span><b><?php if ($brandStat['avg_ms'] === null): ?>—<?php else: ?><?= number_format($brandStat['avg_ms']) ?><i>ms</i><?php endif; ?></b></div>
            </div>
        </div>

        <div class="bp-foot rise" style="--d:0.44s">
            <span>© <?= date('Y') ?> <?= esc_attr($siteName) ?></span>
            <span>v<?= esc_attr(NB_VERSION) ?></span>
        </div>
    </aside>

    <!-- 右：表单区 -->
    <main class="form-panel">
        <div class="fp-top rise" style="--d:0.08s">
            <button class="icon-btn" id="lgHelp" type="button" title="帮助文档" aria-label="帮助文档"><svg class="ic"><use href="#l-help"/></svg></button>
            <button class="icon-btn" id="lgTheme" type="button" title="切换深色模式" aria-label="切换深色模式"><svg class="ic"><use href="#l-moon"/></svg></button>
        </div>

        <div class="login-wrap" id="loginWrap">
            <form id="lgForm" novalidate autocomplete="on">
                <!-- 第一步：账号密码 -->
                <section class="step on" id="step1">
                    <div class="lc-head rise" style="--d:0.12s">
                        <h2>欢迎回来</h2>
                        <p>登录 <b><?= esc_attr($siteName) ?> 管理控制台</b>，继续管理你的授权业务</p>
                    </div>

                    <div class="lc-error" id="lgErr" role="alert" aria-live="polite"><svg class="ic"><use href="#l-alert"/></svg><span></span></div>

                    <div class="field rise" style="--d:0.17s">
                        <label for="lgUser">管理员账号</label>
                        <div class="ctl" id="userCtl">
                            <svg class="ic"><use href="#l-user"/></svg>
                            <input id="lgUser" name="username" type="text" placeholder="请输入管理员账号" autocomplete="username" spellcheck="false" required>
                        </div>
                    </div>

                    <div class="field rise" style="--d:0.21s">
                        <label for="lgPass">密码 <a id="lgForgot">忘记密码？</a></label>
                        <div class="ctl" id="passCtl">
                            <svg class="ic"><use href="#l-lock"/></svg>
                            <input id="lgPass" name="password" type="password" placeholder="请输入登录密码" autocomplete="current-password" required>
                            <button class="suffix" id="lgEye" type="button" title="显示密码" aria-label="显示密码"><svg class="ic"><use href="#l-eye"/></svg></button>
                        </div>
                    </div>

                    <div class="field rise" style="--d:0.25s">
                        <label for="lgCaptcha">图形验证码</label>
                        <div class="cap-row">
                            <div class="ctl" id="capCtl">
                                <svg class="ic"><use href="#l-key"/></svg>
                                <input id="lgCaptcha" name="captcha" type="text" maxlength="6" placeholder="输入验证码" autocomplete="off" spellcheck="false" required>
                            </div>
                            <div class="cap-img" id="capFrame" title="点击刷新验证码">
                                <img id="lgCaptchaImg" alt="图形验证码">
                                <span class="cap-refresh"><svg class="ic"><use href="#l-refresh"/></svg></span>
                            </div>
                        </div>
                    </div>

                    <div class="form-row rise" style="--d:0.29s">
                        <label class="ck-wrap" for="lgRemember"><input class="ck" type="checkbox" id="lgRemember">记住此账号</label>
                        <span style="font-size:11.5px;color:var(--lp-t4)">异地登录需二次验证</span>
                    </div>

                    <button class="btn-login rise" id="lgBtn" style="--d:0.33s" type="submit">登录</button>

                    <div class="lc-foot rise" style="--d:0.40s">遇到问题？<a href="#" id="lgSupport" role="button">联系技术支持</a></div>
                </section>

                <!-- 第二步：两步验证（仅绑定 TOTP 的账号会走到这里） -->
                <section class="step" id="step2">
                    <div class="otp-head">
                        <button class="otp-back" id="otpBack" type="button" title="返回上一步" aria-label="返回上一步"><svg class="ic"><use href="#l-arrow-left"/></svg></button>
                        <div class="otp-title">两步验证</div>
                    </div>
                    <p class="otp-desc">请输入身份验证器 App 中当前的 6 位动态码。<br>本次登录账号：<b id="otpAcc">-</b></p>

                    <div class="otp-boxes" id="otpBoxes">
                        <input inputmode="numeric" maxlength="1" autocomplete="one-time-code" aria-label="第 1 位">
                        <input inputmode="numeric" maxlength="1" aria-label="第 2 位">
                        <input inputmode="numeric" maxlength="1" aria-label="第 3 位">
                        <input inputmode="numeric" maxlength="1" aria-label="第 4 位">
                        <input inputmode="numeric" maxlength="1" aria-label="第 5 位">
                        <input inputmode="numeric" maxlength="1" aria-label="第 6 位">
                    </div>
                    <div class="otp-rec" id="otpRec">
                        <input id="lgRecovery" type="text" maxlength="64" placeholder="输入一次性恢复码" autocomplete="off" spellcheck="false">
                    </div>

                    <div class="otp-meta">
                        <span>动态码每 30 秒刷新，请及时提交</span>
                        <a id="otpUseRec">使用恢复码</a>
                    </div>

                    <div class="lc-error" id="lgErr2" role="alert" aria-live="polite"><svg class="ic"><use href="#l-alert"/></svg><span></span></div>

                    <button class="btn-login" id="btnVerify" type="button">验证并登录</button>
                    <div class="lc-foot"><a id="otpBack2">返回账号密码登录</a></div>
                </section>

                <!-- 第三步：登录成功 -->
                <section class="step" id="step3">
                    <div class="ok-state">
                        <div class="ok-ring"><svg class="ic"><use href="#l-check"/></svg></div>
                        <h2>登录成功</h2>
                        <p>正在进入管理控制台…</p>
                    </div>
                    <div class="ok-acts">
                        <button class="btn-login" id="okEnter" type="button">进入管理控制台<svg class="ic" style="width:15px;height:15px"><use href="#l-arrow-right"/></svg></button>
                        <button class="btn-ghost" id="lgRelogin" type="button"><svg class="ic"><use href="#l-arrow-left"/></svg>返回登录</button>
                    </div>
                </section>

                <!-- 提交给后端的动态码：6 位框拼串后写入这里 -->
                <input type="hidden" id="lgTotp" name="totp" value="">
            </form>
        </div>

        <div class="fp-note rise" style="--d:0.52s"><svg class="ic"><use href="#l-lock"/></svg>TLS 加密传输 · 登录行为将记录审计日志</div>
        <div class="fp-bottom rise" style="--d:0.56s">
            <a href="#" id="lgPrivacy">隐私政策</a>
            <a href="#" id="lgTerms">服务条款</a>
            <a href="#" id="lgStatus">系统状态</a>
        </div>
    </main>
</div>

<!-- 登录页轻量对话框：帮助 / 联系技术支持。
     不复用后台 #modalRoot（z-index 低于登录页会点不到），层级与配色都跟登录页走。 -->
<div class="lg-dlg" id="lgDlg" hidden>
    <div class="lg-dlg-mask" data-dlg="close"></div>
    <div class="lg-dlg-card" role="dialog" aria-modal="true" aria-labelledby="lgDlgTitle">
        <div class="lg-dlg-head">
            <h3 id="lgDlgTitle">帮助与支持</h3>
            <button class="lg-dlg-x" type="button" data-dlg="close" aria-label="关闭对话框">&times;</button>
        </div>
        <div class="lg-dlg-body" id="lgDlgBody"></div>
        <div class="lg-dlg-foot" id="lgDlgFoot"></div>
    </div>
</div>
</div>

<!-- ============ 主应用（UI v3：侧边栏两级菜单 / 顶栏 / 标签页 / 内容区） ============ -->
<div id="app">
    <div class="layout" id="appShell">
        <aside class="sidebar">
            <div class="brand">
                <img class="logo" src="<?= esc_attr($adminLogo) ?>?v=<?= esc_attr(NB_VERSION) ?>" alt="logo">
                <div class="bt">
                    <div class="t1"><?= esc_attr($siteName) ?></div>
                    <div class="t2">后台管理</div>
                </div>
            </div>
            <nav class="menu" id="menu" aria-label="主导航"></nav>
            <div class="side-foot">
                <div class="sf-card">
                    <div class="sf-top"><i></i><b>系统运行正常</b></div>
                    <div class="sf-meta">v<?= esc_attr(NB_VERSION) ?> · 授权与发卡管理</div>
                </div>
            </div>
        </aside>

        <div class="main">
            <header class="header">
                <div class="h-left">
                    <button class="icon-btn" id="btnMini" type="button" title="收起 / 展开侧边栏" aria-label="收起或展开侧边栏">
                        <i class="bi bi-text-indent-left"></i>
                    </button>
                    <div class="crumb" id="crumb"></div>
                </div>
                <div class="h-right">
                    <div class="search" id="menuSearch">
                        <i class="bi bi-search"></i>
                        <input id="menuSearchInput" type="text" placeholder="搜索菜单 / 页面" autocomplete="off" spellcheck="false" aria-label="搜索菜单">
                    </div>
                    <button class="icon-btn" id="btnTheme" type="button" title="切换深色 / 浅色模式">
                        <i class="bi bi-circle-half"></i>
                    </button>
                    <div class="profile" id="profBtn" tabindex="0" role="button" aria-haspopup="true" aria-expanded="false">
                        <div class="ava" id="topAvatar">A</div>
                        <div>
                            <div class="p-name" id="topName">-</div>
                            <div class="p-role" id="topRole">-</div>
                        </div>
                        <i class="bi bi-chevron-down chev"></i>
                        <div class="pop" id="profPop">
                            <div class="ph" id="popServer">已登录</div>
                            <a data-go="profile"><i class="bi bi-person"></i>个人中心</a>
                            <a data-go="setting"><i class="bi bi-gear"></i>系统设置</a>
                            <a data-logout><i class="bi bi-box-arrow-right"></i>退出登录</a>
                        </div>
                    </div>
                </div>
            </header>

            <div class="tags" id="tags"></div>
            <div class="content" id="content"></div>
        </div>
    </div>
</div>

<div id="toasts"></div>
<div id="modalRoot"></div>

<script nonce="<?= NB_CSP_NONCE ?>">
window.__NB__ = <?= json_encode($runtime, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) ?>;
</script>
<script src="../assets/guard.js?v=<?= esc_attr(NB_VERSION) ?>"></script>
<script src="../assets/input-filter.js?v=<?= esc_attr(NB_VERSION) ?>"></script>
<script nonce="<?= NB_CSP_NONCE ?>">window.NB_V = '<?= esc_attr(NB_VERSION) ?>';</script>
<script type="module" src="assets/js/app.js?v=<?= esc_attr(NB_VERSION) ?>"></script>
</body>
</html>
