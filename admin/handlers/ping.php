<?php
/**
 * Nebula 网络验证
 *
 * @copyright Copyright (c) 2026 Nebula 网络验证项目作者. All rights reserved.
 * @license   使用许可协议（可部署自用，禁止二次开发与再分发），详见根目录 LICENSE
 */

/**
 * admin action: ping
 * ------------------------------------------------------------------
 * 公开探活接口：登录页「系统状态」与外部监控都用它判断后台服务是否可达。
 *
 * 安全边界：
 *   · 不读数据库、不碰会话，避免被当作放大攻击的入口；
 *   · 只回版本号与服务端时间（版本号本来就会随静态资源出现在页面里）；
 *   · 整个 API 入口受 admin_entry_key 的伪装 404 保护，未持 Cookie 拿不到本接口。
 *
 * 注意：本文件在 index.php 的 publicActions 白名单内，且不需要 CSRF 令牌，
 * 因此这里绝不能出现任何与管理员身份相关的信息。
 */

Response::ok([
    'pong'    => true,
    'version' => defined('NB_VERSION') ? NB_VERSION : '',
    'time'    => time(),
    'time_text' => date('Y-m-d H:i:s'),
]);
