<?php
/**
 * Nebula 网络验证
 *
 * @copyright Copyright (c) 2026 Nebula 网络验证项目作者. All rights reserved.
 * @license   使用许可协议（可部署自用，禁止二次开发与再分发），详见根目录 LICENSE
 */

/**
 * admin action: session_list
 * 在线会话列表
 */

$timeout = Policy::heartbeatTimeout();
$onlyOnline = Util::get($input, 'online', '1') === '1';

$where  = ['1=1'];
$params = [];

// 2026-10-06 审计：会话列表按租户范围过滤（sessions 无 software_id，经 JOIN 的 u.software_id 推导）
Tenant::applyNamed($where, $params, 'u.software_id');

if ($onlyOnline) {
    $where[] = 's.status = 1 AND s.last_active > :la';
    $params['la'] = time() - $timeout;
}

$baseSql = 'SELECT s.*, u.username, u.nickname FROM ' . Database::t('sessions') . ' s
            LEFT JOIN ' . Database::t('users') . ' u ON u.id = s.user_id
            WHERE ' . implode(' AND ', $where);

$page = max(1, Util::int($input, 'page', 1));
$size = min(200, max(1, Util::int($input, 'size', 30)));

[$total, $rows] = Database::paginate($baseSql, $params, $page, $size, '`s`.`last_active` DESC');

$list = array_map(function ($s) use ($timeout) {
    return [
        'id'          => (int) $s['id'],
        'user_id'     => (int) $s['user_id'],
        'username'    => $s['username'] ?: '(管理员)',
        'nickname'    => $s['nickname'] ?? '',
        'machine_id'  => $s['machine_id'],
        'ip'          => $s['ip'],
        'client_ver'  => $s['client_ver'],
        'status'      => (int) $s['status'],
        'online'      => (int) $s['status'] === 1 && (time() - (int) $s['last_active']) < $timeout,
        'login_at'    => Util::date((int) $s['login_at']),
        'last_active' => Util::date((int) $s['last_active']),
        // 原始时间戳：前端算「3 分钟前」
        'login_ts'      => (int) $s['login_at'],
        'last_active_ts'=> (int) $s['last_active'],
    ];
}, $rows);

// 会话总数（不受「仅在线」筛选影响），供顶部统计条对比在线/总量
$totalAll = 0;
try {
    $tw = ['1=1'];
    $tp = [];
    Tenant::applyNamed($tw, $tp, 'u.software_id');
    $totalAll = (int) Database::value(
        'SELECT COUNT(*) FROM ' . Database::t('sessions') . ' s'
        . ' LEFT JOIN ' . Database::t('users') . ' u ON u.id = s.user_id'
        . ' WHERE ' . implode(' AND ', $tw),
        $tp
    );
} catch (Throwable $e) {
    $totalAll = 0;
}

Response::ok([
    'total'       => $total,
    'page'        => $page,
    'size'        => $size,
    'pages'       => (int) ceil($total / $size),
    'online_count'=> Session::onlineCount($timeout),
    'total_all'   => $totalAll,
    'list'        => $list,
]);
