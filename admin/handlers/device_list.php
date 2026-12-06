<?php
/**
 * Nebula 网络验证
 *
 * @copyright Copyright (c) 2026 Nebula 网络验证项目作者. All rights reserved.
 * @license   使用许可协议（可部署自用，禁止二次开发与再分发），详见根目录 LICENSE
 */

/**
 * admin action: device_list
 * 设备绑定列表
 */

$page     = max(1, Util::int($input, 'page', 1));
$size     = min(200, max(1, Util::int($input, 'size', 20)));
$keyword  = Util::str($input, 'keyword', '');
$status   = Util::get($input, 'status', '');
$onlyOnline = (bool) Util::get($input, 'online', false);

$where  = ['1=1'];
$params = [];

// 多租户：租户管理员仅见归属软件的设备
Tenant::applyNamed($where, $params, 'd.software_id');

if ($keyword !== '') {
    $where[] = '(d.machine_id LIKE :kw OR d.ip LIKE :kw2 OR d.device_name LIKE :kw3 OR u.username LIKE :kw4)';
    $params['kw']  = "%{$keyword}%";
    $params['kw2'] = "%{$keyword}%";
    $params['kw3'] = "%{$keyword}%";
    $params['kw4'] = "%{$keyword}%";
}
if ($status !== '' && $status !== null) {
    $where[] = 'd.status = :st';
    $params['st'] = (int) $status;
}
if ($onlyOnline) {
    $where[] = 'd.last_seen > :ls';
    $params['ls'] = time() - Policy::heartbeatTimeout();
}
// 设备指纹风险筛选
//   注意：nb_devices 的指纹列由 install/migrate_device_fp.php 添加，
//   未执行迁移时该列不存在，这里的 SQL 会报错。用一次「探测查询」判断列是否可用，
//   不可用则忽略该筛选条件，保证后台在未迁移的库上照常打开。
$risk = '';
$riskFlag = Util::str($input, 'risk', '');   // '' 全部 | vm 仅虚拟机 | any 仅有风险标记
$fpFlag   = Util::str($input, 'fp', '');     // '' 全部 | none 客户端未上报指纹

// 指纹列是否可用（探测一次，后续复用）
$hasFpCol = (bool) Database::one(
    'SHOW COLUMNS FROM ' . Database::t('devices') . ' LIKE ' . Database::pdo()->quote('risk_flags')
);

if ($riskFlag !== '') {
    if ($hasFpCol) {
        $risk = $riskFlag;
        if ($riskFlag === 'vm') {
            $where[] = 'd.vm_flag = 1';
        } elseif ($riskFlag === 'any') {
            $where[] = "d.risk_flags IS NOT NULL AND d.risk_flags <> ''";
        } else {
            // 指定某一种风险标记（multi_fp / shared_machine / fp_changed …），
            // risk_flags 是逗号分隔串，用 FIND_IN_SET 精确匹配单个标记。
            $where[] = 'FIND_IN_SET(:riskf, d.risk_flags)';
            $params['riskf'] = $riskFlag;
        }
    }
}
if ($hasFpCol) {
    if ($fpFlag === 'none') {
        // 客户端未上报 device_fp（老客户端或客户端未采集硬件信息）
        $where[] = "(d.fp_hash IS NULL OR d.fp_hash = '')";
    } elseif ($fpFlag === 'full') {
        // 核心组件齐全（权重完整度 ≥ 85%），指纹可用于漂移容忍判定
        $where[] = 'd.fp_score >= :fpFull';
        $params['fpFull'] = (int) round(DeviceFp::maxScore() * 0.85);
    } elseif ($fpFlag === 'partial') {
        // 上报了但不完整：能识别、容错差，属于「建议引导升级」的中间态
        $where[] = "(d.fp_hash IS NOT NULL AND d.fp_hash <> '' AND d.fp_score < :fpPart)";
        $params['fpPart'] = (int) round(DeviceFp::maxScore() * 0.85);
    }
}

$baseSql = 'SELECT d.*, u.username, u.nickname FROM ' . Database::t('devices') . ' d
            LEFT JOIN ' . Database::t('users') . ' u ON u.id = d.user_id
            WHERE ' . implode(' AND ', $where);

[$total, $rows] = Database::paginate($baseSql, $params, $page, $size, '`d`.`last_seen` DESC');

$timeout = Policy::heartbeatTimeout();
$list = array_map(function ($d) use ($timeout) {
    // 指纹列由 install/migrate_device_fp.php 添加；未迁移时用 ?? 兜底避免未定义索引
    $flags = trim((string) ($d['risk_flags'] ?? ''));

    // 组件明细：库里以 JSON 存原始特征串，这里解析成 {组件: 值} 供后台展示。
    // 解析失败（未迁移 / 手工改库）时返回空数组，前端展示"-"，不影响列表。
    $fpRaw = $d['fp_json'] ?? null;
    $fpComponents = [];
    if (is_string($fpRaw) && $fpRaw !== '') {
        $decoded = json_decode($fpRaw, true);
        if (is_array($decoded)) {
            $fpComponents = DeviceFp::normalize($decoded);
        }
    }

    return [
        'id'          => (int) $d['id'],
        'user_id'     => (int) $d['user_id'],
        'username'    => $d['username'],
        'nickname'    => $d['nickname'] ?? '',
        'machine_id'  => $d['machine_id'],
        'device_name' => $d['device_name'],
        'os_info'     => $d['os_info'],
        'ip'          => $d['ip'],
        'status'      => (int) $d['status'],
        'status_text' => (int) $d['status'] === 1 ? '正常' : '已解绑',
        'online'      => (int) $d['status'] === 1 && (time() - (int) $d['last_seen']) < $timeout,
        'bind_at'     => Util::date((int) $d['bind_at']),
        'last_seen'   => Util::date((int) $d['last_seen']),
        // 原始时间戳：前端要算「刚刚 / 3 分钟前 / 昨天 22:41」这类相对时间，
        // 只有格式化字符串没法算，这里一并返回。
        'bind_at_ts'  => (int) $d['bind_at'],
        'last_seen_ts'=> (int) $d['last_seen'],
        'unbind_reason' => $d['unbind_reason'],
        // 设备指纹（客户端上报的硬件组件 + 服务端合成结果）
        'fp_hash'     => $d['fp_hash'] ?? null,
        'fp_score'    => (int) ($d['fp_score'] ?? 0),
        'fp_max_score'=> DeviceFp::maxScore(),
        'fp_count'    => count($fpComponents),
        'fp_components' => $fpComponents,
        'fp_components_view' => DeviceFp::componentsView($fpComponents),
        'vm'          => (int) ($d['vm_flag'] ?? 0) === 1,
        'risk'        => $flags === '' ? [] : array_values(array_filter(explode(',', $flags))),
        'risk_text'   => DeviceFp::flagsText($flags),
    ];
}, $rows);

// 风险总数（供列表页顶部告警条展示）；未迁移时该列不存在 → 直接跳过
// 注意：必须和列表一样带上租户过滤，否则租户管理员会看到「全平台」的风险数，
// 点进去却只有自己软件的那几台，数字对不上。
$riskTotal = 0;
$riskTypes = [];      // 按标记拆分的台数，告警条里说明「哪类风险最多」
$nofpTotal = 0;
if ($hasFpCol) {
    $cw = ['1=1'];
    $cp = [];
    Tenant::applyNamed($cw, $cp, 'd.software_id');
    $cWhere = ' WHERE ' . implode(' AND ', $cw);

    try {
        $riskTotal = (int) Database::value(
            'SELECT COUNT(*) FROM ' . Database::t('devices') . ' d' . $cWhere
            . " AND d.risk_flags IS NOT NULL AND d.risk_flags <> ''",
            $cp
        );
        // 各标记的台数：FIND_IN_SET 精确匹配逗号分隔串里的单个标记
        foreach (array_keys(DeviceFp::flagLabels()) as $flag) {
            $p = $cp;
            $p['f'] = $flag;
            $n = (int) Database::value(
                'SELECT COUNT(*) FROM ' . Database::t('devices') . ' d' . $cWhere
                . ' AND FIND_IN_SET(:f, d.risk_flags)',
                $p
            );
            if ($n > 0) {
                $riskTypes[] = ['key' => $flag, 'label' => DeviceFp::flagLabel($flag), 'count' => $n];
            }
        }
        usort($riskTypes, fn($a, $b) => $b['count'] <=> $a['count']);
    } catch (Throwable $e) {
        $riskTotal = 0;
        $riskTypes = [];
    }

    try {
        $nofpTotal = (int) Database::value(
            'SELECT COUNT(*) FROM ' . Database::t('devices') . ' d' . $cWhere
            . " AND (d.fp_hash IS NULL OR d.fp_hash = '')",
            $cp
        );
    } catch (Throwable $e) {
        $nofpTotal = 0;
    }
}

Response::ok([
    'total'      => $total,
    'page'       => $page,
    'size'       => $size,
    'pages'      => (int) ceil($total / $size),
    'risk_total' => $riskTotal,
    'risk_types' => $riskTypes,
    'risk_filter'=> $risk,
    // 客户端未上报指纹的设备数，用于提示「有多少老客户端还没升级」
    'nofp_total' => $nofpTotal,
    'fp_max_score' => DeviceFp::maxScore(),
    'list'       => $list,
]);
