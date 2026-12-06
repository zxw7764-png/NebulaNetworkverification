<?php
/**
 * Nebula 网络验证
 *
 * @copyright Copyright (c) 2026 Nebula 网络验证项目作者. All rights reserved.
 * @license   使用许可协议（可部署自用，禁止二次开发与再分发），详见根目录 LICENSE
 */

/**
 * admin action: dashboard
 * 后台首页统计数据
 */

$now      = time();
$today    = strtotime('today');
$timeout  = Policy::heartbeatTimeout();

$stat = [
    'user_total'      => (int) Database::value('SELECT COUNT(*) FROM ' . Database::t('users')),
    'user_today'      => (int) Database::value('SELECT COUNT(*) FROM ' . Database::t('users') . ' WHERE created_at >= ?', [$today]),
    'user_active'     => (int) Database::value('SELECT COUNT(*) FROM ' . Database::t('users') . ' WHERE status = 1 AND vip_expire != 0'),
    'user_banned'     => (int) Database::value('SELECT COUNT(*) FROM ' . Database::t('users') . ' WHERE status != 1'),

    'card_total'      => (int) Database::value('SELECT COUNT(*) FROM ' . Database::t('cards')),
    'card_unused'     => (int) Database::value('SELECT COUNT(*) FROM ' . Database::t('cards') . ' WHERE status = 0'),
    'card_used'       => (int) Database::value('SELECT COUNT(*) FROM ' . Database::t('cards') . ' WHERE status = 1'),
    'card_used_today' => (int) Database::value('SELECT COUNT(*) FROM ' . Database::t('cards') . ' WHERE used_at >= ?', [$today]),

    'device_total'    => (int) Database::value('SELECT COUNT(*) FROM ' . Database::t('devices') . ' WHERE status = 1'),
    'online_count'    => Session::onlineCount($timeout),

    'api_today'       => (int) Database::value(
        'SELECT IFNULL(SUM(call_count),0) FROM ' . Database::t('api_stats') . ' WHERE stat_date = ?',
        [date('Y-m-d')]
    ),
    'api_fail_today'  => (int) Database::value(
        'SELECT IFNULL(SUM(fail_count),0) FROM ' . Database::t('api_stats') . ' WHERE stat_date = ?',
        [date('Y-m-d')]
    ),
    'login_today'     => (int) Database::value(
        'SELECT COUNT(*) FROM ' . Database::t('logs') . ' WHERE action = ? AND result = 1 AND created_at >= ?',
        ['login', $today]
    ),
];

// 近 7 天趋势
$trend = [];
for ($i = 6; $i >= 0; $i--) {
    $d = date('Y-m-d', strtotime("-{$i} day"));
    $trend[] = [
        'date'   => $d,
        'api'    => (int) Database::value(
            'SELECT IFNULL(SUM(call_count),0) FROM ' . Database::t('api_stats') . ' WHERE stat_date = ?',
            [$d]
        ),
        'login'  => (int) Database::value(
            'SELECT COUNT(*) FROM ' . Database::t('logs') . ' WHERE action = ? AND result = 1 AND created_at >= ? AND created_at < ?',
            ['login', strtotime($d), strtotime($d) + 86400]
        ),
        'new_user' => (int) Database::value(
            'SELECT COUNT(*) FROM ' . Database::t('users') . ' WHERE created_at >= ? AND created_at < ?',
            [strtotime($d), strtotime($d) + 86400]
        ),
    ];
}

// ------------------------------------------------------------------
// 环比（与昨日对比）：概览卡副标题要显示「较昨日 +3.2%」这类趋势。
// 昨日 = 今天 00:00 往前推 24 小时。任一指标昨日为 0 时不做百分比
// （除零无意义），只给绝对增量，由前端决定怎么展示。
// ------------------------------------------------------------------
$yStart = $today - 86400;
$yEnd   = $today;

$yUser = (int) Database::value(
    'SELECT COUNT(*) FROM ' . Database::t('users') . ' WHERE created_at >= ? AND created_at < ?',
    [$yStart, $yEnd]
);
$yCardUsed = (int) Database::value(
    'SELECT COUNT(*) FROM ' . Database::t('cards') . ' WHERE used_at >= ? AND used_at < ?',
    [$yStart, $yEnd]
);
$yApi = (int) Database::value(
    'SELECT IFNULL(SUM(call_count),0) FROM ' . Database::t('api_stats') . ' WHERE stat_date = ?',
    [date('Y-m-d', $yStart)]
);
$yApiFail = (int) Database::value(
    'SELECT IFNULL(SUM(fail_count),0) FROM ' . Database::t('api_stats') . ' WHERE stat_date = ?',
    [date('Y-m-d', $yStart)]
);

/** 环比：返回 [今日, 昨日, 变化百分比|null] */
$delta = static function (int $cur, int $prev): array {
    if ($prev <= 0) {
        return [$cur, $prev, null];
    }
    return [$cur, $prev, round(($cur - $prev) / $prev * 100, 1)];
};

$stat['compare'] = [
    'user_today'     => $delta((int) $stat['user_today'], $yUser),
    'card_used_today'=> $delta((int) $stat['card_used_today'], $yCardUsed),
    'api_today'      => $delta((int) $stat['api_today'], $yApi),
    'api_fail_today' => $delta((int) $stat['api_fail_today'], $yApiFail),
];

// 今日调用失败率（卡片副标题要用；总调用为 0 时记 0）
$stat['api_fail_rate'] = (int) $stat['api_today'] > 0
    ? round((int) $stat['api_fail_today'] / (int) $stat['api_today'] * 100, 2)
    : 0.0;

// 最近日志
$recentLogs = Database::all(
    'SELECT action, result, message, username, ip, created_at
     FROM ' . Database::t('logs') . ' ORDER BY id DESC LIMIT 15'
);
foreach ($recentLogs as &$l) {
    $l['time_text'] = Util::date((int) $l['created_at']);
}
unset($l);

Response::ok([
    'stat'       => $stat,
    'trend'      => $trend,
    'recent_logs'=> $recentLogs,
    'admin'      => AdminAuth::publicInfo($admin),
    'server'     => [
        'php_version' => PHP_VERSION,
        'time'        => date('Y-m-d H:i:s'),
        'os'          => PHP_OS,
    ],
]);
