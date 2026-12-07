<?php
/**
 * Nebula 网络验证
 *
 * @copyright Copyright (c) 2026 Nebula 网络验证项目作者. All rights reserved.
 * @license   使用许可协议（可部署自用，禁止二次开发与再分发），详见根目录 LICENSE
 */

/**
 * admin action: user_import
 * 从 CSV 文本批量导入用户
 *
 * 两种识别方式：
 *  1) 有表头：按列名自动映射，列顺序随意、可缺列。支持「导出用户」得到的 CSV 直接回流。
 *     识别到的列名：用户名/账号、密码、昵称、邮箱、状态、会员到期、会员天数、
 *     剩余点数/点数、设备上限、用户组、归属软件、备注。
 *  2) 无表头：按旧格式的位置列解析 —— 用户名,密码,昵称,邮箱,会员天数,点数,设备上限。
 *
 * 注意：新建用户必须有密码；「更新」模式下密码可留空（只更新其他字段）。
 */

$content = (string) ($input['content'] ?? '');
if (trim($content) === '') {
    Response::error(1001, '导入内容为空');
}
if (strlen($content) > 2 * 1024 * 1024) {
    Response::error(1001, '导入内容过大（上限 2MB）');
}
// 去掉 UTF-8 BOM，否则第一列表头会带不可见字符导致匹配失败
$content = preg_replace('/^\xEF\xBB\xBF/', '', $content);

$dupMode     = Util::str($input, 'dup', 'skip');   // skip | update
$defaultDays = Util::int($input, 'default_days', 0);
$now         = time();

/**
 * 表头别名：左边是内部字段，右边是 CSV 中可能出现的列名（已归一化：去空格、小写）
 * @return array<string,string[]>
 */
function nbImportAliases(): array
{
    return [
        'username'    => ['用户名', '账号', 'username', 'user', 'account'],
        'password'    => ['密码', 'password', 'pass', 'pwd'],
        'nickname'    => ['昵称', 'nickname', 'nick'],
        'email'       => ['邮箱', 'email', 'mail'],
        'status'      => ['状态', 'status'],
        'ban_expire'  => ['封禁到期', '封禁结束时间', '解封时间', 'ban_expire'],
        'vip_expire'  => ['会员到期', '到期时间', '到期', 'vip_expire', 'expire_at', 'expire'],
        'days'        => ['会员天数', '天数', 'days', 'duration'],
        'points'      => ['剩余点数', '点数', '积分', 'points', 'point'],
        'max_devices' => ['设备上限', '设备数', 'max_devices', 'devices'],
        'group'       => ['用户组', '分组', 'group', 'group_name'],
        'software'    => ['归属软件', '软件', 'software', 'software_name'],
        'remark'      => ['备注', 'remark', 'note'],
    ];
}

/** 表头/列名归一化 */
function nbImportNorm(string $s): string
{
    $s = str_replace(["\xEF\xBB\xBF", "\xC2\xA0", ' ', "\t"], '', trim($s));
    return strtolower($s);
}

/** 按映射取单元格；列不存在返回 null，存在但为空返回 '' */
function nbImportCell(array $cols, array $map, string $field): ?string
{
    if (!isset($map[$field])) {
        return null;
    }
    $i = $map[$field];
    return array_key_exists($i, $cols) ? trim((string) $cols[$i]) : '';
}

/** 状态文本 → 0/1/2；空返回 null；非法返回 -1 */
function nbImportStatus(string $v): ?int
{
    $v = trim($v);
    if ($v === '') return null;
    if ($v === '正常' || $v === '1') return 1;
    if ($v === '封禁' || $v === '禁用' || $v === '0') return 0;
    if ($v === '冻结' || $v === '2') return 2;
    return -1;
}

/**
 * 会员到期解析
 *  '永久' → -1；'未激活' → 0；日期串 → 时间戳；纯数字 → 小于 946684800 视为「剩余天数」。
 * @return array{0:bool,1:?int} [是否合法, 值]
 */
function nbImportExpire(string $v, int $now): array
{
    $v = trim($v);
    if ($v === '') return [true, null];
    if ($v === '永久') return [true, -1];
    if ($v === '未激活' || $v === '0') return [true, 0];

    if (preg_match('/^\d+$/', $v)) {
        $n = (int) $v;
        if ($n >= 946684800) {
            return [true, $n];              // Unix 时间戳
        }
        return [true, $n > 0 ? $now + $n * 86400 : 0]; // 剩余天数
    }
    $ts = strtotime($v);
    if ($ts === false) {
        return [false, null];
    }
    return [true, (int) $ts];
}

$lines = preg_split('/\r\n|\r|\n/', $content);
$ok = $skip = $update = $fail = 0;
$errors = [];
$createdIds = [];
$updatedIds = [];

// 默认用户组
$defaultGroup = (int) (Database::value('SELECT id FROM ' . Database::t('groups') . ' ORDER BY id ASC LIMIT 1') ?: 1);

// 用户组 / 软件名 → id 映射（导入时按名称还原，避免只能填数字 id）
$groupMap = [];
foreach (Database::all('SELECT id, name FROM ' . Database::t('groups')) as $g) {
    $groupMap[trim((string) $g['name'])] = (int) $g['id'];
}
$swMap = [];
foreach (Database::all('SELECT id, name FROM ' . Database::t('softwares')) as $s) {
    $swMap[trim((string) $s['name'])] = (int) $s['id'];
}

// 租户可见范围：null = 平台管理员不限；数组 = 仅这些 software_id
$scope = Tenant::softwareScope($admin);

$aliases = nbImportAliases();
$flat    = [];
foreach ($aliases as $field => $names) {
    foreach ($names as $n) {
        $flat[nbImportNorm($n)] = $field;
    }
}

$headerMap = null;   // 表头模式下：字段 → 列号
$legacyMap = ['username' => 0, 'password' => 1, 'nickname' => 2, 'email' => 3, 'days' => 4, 'points' => 5, 'max_devices' => 6];
$seenFirst = false;

foreach ($lines as $idx => $line) {
    $lineNo = $idx + 1;
    $line = trim($line);
    if ($line === '') {
        continue;
    }

    if (!$seenFirst) {
        $seenFirst = true;
        $probe = str_getcsv($line);
        $hit   = 0;
        $tmp   = [];
        foreach ($probe as $ci => $cell) {
            $key = nbImportNorm((string) $cell);
            if ($key === '') {
                continue;
            }
            if (isset($flat[$key])) {
                $tmp[$flat[$key]] = $ci;
                $hit++;
                continue;
            }
            // 模糊匹配：容忍「会员到期时间」「剩余点数(个)」这类附加字；取命中别名最长者，
            // 避免「封禁到期」被更短的「到期」抢走映射。
            $bestField = null;
            $bestLen   = 0;
            foreach ($flat as $alias => $field) {
                if ($alias !== '' && strlen($alias) > $bestLen && strpos($key, $alias) !== false) {
                    $bestField = $field;
                    $bestLen   = strlen($alias);
                }
            }
            if ($bestField !== null && !isset($tmp[$bestField])) {
                $tmp[$bestField] = $ci;
                $hit++;
            }
        }
        // 至少命中两个列名才认为是表头，避免把普通数据行误判成表头
        if ($hit >= 2 && isset($tmp['username'])) {
            $headerMap = $tmp;
            continue;
        }
        // 明显是表头但没有「用户名」列：直接报错，否则会把表头当数据逐行失败
        if ($hit >= 3 && !isset($tmp['username'])) {
            Response::error(1001, '表头中未识别到「用户名」列，请检查列名或用旧格式（用户名,密码,…）');
        }
    }

    $cols = str_getcsv($line);
    $map  = $headerMap ?? $legacyMap;

    $username = (string) nbImportCell($cols, $map, 'username');
    $password = (string) (nbImportCell($cols, $map, 'password') ?? '');

    if ($username === '') {
        $fail++;
        if (count($errors) < 50) $errors[] = "第 {$lineNo} 行：用户名为空";
        continue;
    }
    if (!preg_match('/^[a-zA-Z0-9_\x{4e00}-\x{9fa5}]{3,32}$/u', $username)) {
        $fail++;
        if (count($errors) < 50) $errors[] = "第 {$lineNo} 行：用户名「{$username}」不合法（3-32位字母数字下划线或中文）";
        continue;
    }

    // 可缺列字段：null = CSV 没有这一列（不修改），'' = 有列但留空
    $nicknameRaw = nbImportCell($cols, $map, 'nickname');
    $emailRaw    = nbImportCell($cols, $map, 'email');
    $remarkRaw   = nbImportCell($cols, $map, 'remark');
    $pointsRaw   = nbImportCell($cols, $map, 'points');
    $maxDevRaw   = nbImportCell($cols, $map, 'max_devices');
    $statusRaw   = nbImportCell($cols, $map, 'status');
    $banRaw      = nbImportCell($cols, $map, 'ban_expire');
    $expireRaw   = nbImportCell($cols, $map, 'vip_expire');
    $daysRaw     = nbImportCell($cols, $map, 'days');
    $groupRaw    = nbImportCell($cols, $map, 'group');
    $swRaw       = nbImportCell($cols, $map, 'software');

    // 邮箱校验（有值才校验）
    if ($emailRaw !== null && $emailRaw !== '' && !filter_var($emailRaw, FILTER_VALIDATE_EMAIL)) {
        $fail++;
        if (count($errors) < 50) $errors[] = "第 {$lineNo} 行：邮箱格式不正确";
        continue;
    }

    // 状态
    $status = null;
    if ($statusRaw !== null) {
        $st = nbImportStatus((string) $statusRaw);
        if ($st === -1) {
            $fail++;
            if (count($errors) < 50) $errors[] = "第 {$lineNo} 行：状态「{$statusRaw}」无法识别（可用：正常/封禁/冻结 或 1/0/2）";
            continue;
        }
        $status = $st;
    }

    // 封禁到期：仅封禁状态有意义，0 = 永久封禁（与 user_save / Auth::autoUnban 一致）
    $banExpire = null;
    if ($banRaw !== null) {
        $b = trim((string) $banRaw);
        if ($b === '' || $b === '永久' || $b === '-') {
            $banExpire = 0;
        } else {
            [$okBan, $banVal] = nbImportExpire($b, $now);
            if (!$okBan || $banVal === null) {
                $fail++;
                if (count($errors) < 50) $errors[] = "第 {$lineNo} 行：封禁到期「{$banRaw}」不是合法日期";
                continue;
            }
            $banExpire = max(0, (int) $banVal);
        }
    }

    // 会员到期 / 会员天数：只认 CSV 的显式值（null = 不改）。
    // default_days 仅用于新建用户 —— 否则「更新」一次就把老用户的到期时间重置成 now+天数。
    $vipExpire = null;
    if ($expireRaw !== null) {
        [$okExp, $expVal] = nbImportExpire((string) $expireRaw, $now);
        if (!$okExp) {
            $fail++;
            if (count($errors) < 50) $errors[] = "第 {$lineNo} 行：会员到期「{$expireRaw}」不是合法日期";
            continue;
        }
        $vipExpire = $expVal;
    }
    if ($vipExpire === null && $daysRaw !== null && $daysRaw !== '') {
        $days = (int) $daysRaw;
        $vipExpire = $days > 0 ? $now + $days * 86400 : 0;
    }

    // 用户组
    $groupId = null;
    if ($groupRaw !== null && $groupRaw !== '') {
        if (preg_match('/^\d+$/', $groupRaw) && $groupRaw !== '0') {
            $groupId = (int) $groupRaw;
        } elseif (isset($groupMap[$groupRaw])) {
            $groupId = $groupMap[$groupRaw];
        } else {
            $fail++;
            if (count($errors) < 50) $errors[] = "第 {$lineNo} 行：用户组「{$groupRaw}」不存在";
            continue;
        }
    }

    // 归属软件
    $swId = null;
    if ($swRaw !== null && $swRaw !== '') {
        $s = trim($swRaw);
        if ($s === '通用' || $s === '0') {
            $swId = 0;
        } elseif (preg_match('/^软件#(\d+)$/u', $s, $m)) {
            $swId = (int) $m[1];
        } elseif (preg_match('/^\d+$/', $s)) {
            $swId = (int) $s;
        } elseif (isset($swMap[$s])) {
            $swId = $swMap[$s];
        } else {
            $fail++;
            if (count($errors) < 50) $errors[] = "第 {$lineNo} 行：归属软件「{$swRaw}」不存在";
            continue;
        }
    }

    $points = ($pointsRaw !== null && $pointsRaw !== '') ? max(0, (int) $pointsRaw) : null;
    $maxDev = ($maxDevRaw !== null && $maxDevRaw !== '') ? max(1, min(99, (int) $maxDevRaw)) : null;

    $exists = Database::one(
        'SELECT id, software_id, status FROM ' . Database::t('users') . ' WHERE username = ?',
        [$username]
    );

    if ($exists) {
        // 租户隔离：不能改范围外的用户
        if ($scope !== null && !in_array((int) $exists['software_id'], $scope, true)) {
            $fail++;
            if (count($errors) < 50) $errors[] = "第 {$lineNo} 行：无权操作该用户（不在当前账号的软件范围内）";
            continue;
        }
        if ($dupMode !== 'update') {
            $skip++;
            continue;
        }

        $data = [];
        if ($nicknameRaw !== null)  $data['nickname'] = $nicknameRaw !== '' ? $nicknameRaw : null;
        if ($emailRaw !== null)     $data['email']    = $emailRaw !== '' ? $emailRaw : null;
        if ($remarkRaw !== null)    $data['remark']   = $remarkRaw !== '' ? $remarkRaw : null;
        if ($points !== null)       $data['points']   = $points;
        if ($maxDev !== null)       $data['max_devices'] = $maxDev;
        if ($status !== null) {
            $data['status'] = $status;
            // 与 user_save 保持一致：解封清空到期时间；封禁/冻结时按 CSV 的到期时间（缺省=永久）
            $data['ban_expire'] = ($status === 0 || $status === 2) ? ($banExpire ?? 0) : 0;
        } elseif ($banExpire !== null && in_array((int) ($exists['status'] ?? 1), [0, 2], true)) {
            $data['ban_expire'] = $banExpire;
        }
        if ($vipExpire !== null)    $data['vip_expire'] = $vipExpire;
        if ($groupId !== null)      $data['group_id'] = $groupId;
        if ($swId !== null) {
            if ($scope !== null && !in_array($swId, $scope, true)) {
                $fail++;
                if (count($errors) < 50) $errors[] = "第 {$lineNo} 行：无权把用户改到该软件";
                continue;
            }
            $data['software_id'] = $swId;
        }
        // 更新模式下密码可选；给了就改
        if ($password !== '') {
            if (($pwIssue = Util::passwordIssue($password)) !== null) {
                $fail++;
                if (count($errors) < 50) $errors[] = "第 {$lineNo} 行：{$pwIssue}";
                continue;
            }
            $data['password'] = Util::hashPassword($password);
        }

        if (!$data) {
            // 没有任何可更新字段，按跳过处理
            $skip++;
            continue;
        }
        $data['updated_at'] = $now;
        Database::update('users', $data, 'id = :id', ['id' => (int) $exists['id']]);
        $updatedIds[] = (int) $exists['id'];
        $update++;
        continue;
    }

    // 新建：必须有密码
    if ($password === '') {
        $fail++;
        if (count($errors) < 50) $errors[] = "第 {$lineNo} 行：缺少密码，无法创建新用户（补一列密码，或改用「更新」模式）";
        continue;
    }
    if (($pwIssue = Util::passwordIssue($password)) !== null) {
        $fail++;
        if (count($errors) < 50) $errors[] = "第 {$lineNo} 行：{$pwIssue}";
        continue;
    }

    // 新建用户的软件归属：CSV 指定 > 租户唯一软件 > 通用(0)
    $newSw = $swId;
    if ($newSw === null) {
        $newSw = ($scope !== null && count($scope) === 1) ? (int) $scope[0] : 0;
    }
    if ($scope !== null && !in_array($newSw, $scope, true)) {
        $fail++;
        if (count($errors) < 50) {
            $errors[] = $swRaw === null
                ? "第 {$lineNo} 行：租户管理员必须用「归属软件」列指定自己的软件"
                : "第 {$lineNo} 行：无权把用户归到该软件（不在当前账号的软件范围内）";
        }
        continue;
    }

    try {
        $uid = Database::insert('users', [
            'username'     => $username,
            'password'     => Util::hashPassword($password),
            'nickname'     => ($nicknameRaw !== null && $nicknameRaw !== '') ? $nicknameRaw : $username,
            'email'        => ($emailRaw !== null && $emailRaw !== '') ? $emailRaw : null,
            'group_id'     => $groupId ?? $defaultGroup,
            'software_id'  => $newSw,
            'status'       => $status ?? 1,
            'ban_expire'   => (in_array($status, [0, 2], true)) ? ($banExpire ?? 0) : 0,
            'points'       => $points ?? 0,
            'max_devices'  => $maxDev ?? 1,
            'vip_expire'   => $vipExpire ?? ($defaultDays > 0 ? $now + $defaultDays * 86400 : 0),
            'register_ip'  => Util::ip(),
            'created_at'   => $now,
            'updated_at'   => $now,
        ]);
        $createdIds[] = (int) $uid;
        $ok++;
    } catch (Throwable $e) {
        $fail++;
        if (count($errors) < 50) {
            $errors[] = Util::isDuplicateKey($e)
                ? "第 {$lineNo} 行：用户名「{$username}」已存在（并发写入）"
                : "第 {$lineNo} 行：写入失败（" . $e->getMessage() . "）";
        }
    }
}

$modeNote = $headerMap !== null ? '按表头映射' : '按位置列解析';
Audit::log($admin, 'user_import', '导入用户',
    "导入完成（{$modeNote}）：成功 {$ok}，更新 {$update}，跳过 {$skip}，失败 {$fail}",
    [], [], [
        'ok' => $ok, 'update' => $update, 'skip' => $skip, 'fail' => $fail,
        'created_ids' => array_slice($createdIds, 0, 200),
        'updated_ids' => array_slice($updatedIds, 0, 200),
    ]);

Response::ok([
    'ok'     => $ok,
    'update' => $update,
    'skip'   => $skip,
    'fail'   => $fail,
    'mode'   => $headerMap !== null ? 'header' : 'position',
    'errors' => $errors,
], "导入完成：成功 {$ok}，更新 {$update}，跳过 {$skip}，失败 {$fail}");
