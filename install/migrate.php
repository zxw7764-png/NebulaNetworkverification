<?php
/**
 * Nebula 网络验证
 *
 * @copyright Copyright (c) 2026 Nebula 网络验证项目作者. All rights reserved.
 * @license   使用许可协议（可部署自用，禁止二次开发与再分发），详见根目录 LICENSE
 */

/**
 * 统一数据库迁移执行器（CLI 入口）
 * ------------------------------------------------------------------
 * 2026-09-30 审计 P2 指出：零散的 migrate_xxx.php 会导致老客户
 * 「执行了 A、漏了 B」，数据库状态彼此不一致。
 *
 * 迁移注册表与执行逻辑收敛在 lib/SchemaMigrate.php（共享库），
 * 本文件只保留 CLI 交互；后台「系统更新」在解压完成后会调用同一
 * 共享库自动补跑迁移（system_update_do.php）。
 *
 * 用法（CLI）：
 *   php install/migrate.php status    查看当前版本与待执行迁移
 *   php install/migrate.php run       执行待迁移（幂等，可重复运行）
 *   php install/migrate.php baseline <版本>   首次接入时人工声明当前状态
 *
 * 新增迁移的登记方式：lib/SchemaMigrate.php 的 MIGRATIONS 里追加一行
 *   '2.66.x.y' => ['migrate_yyy.php'],
 * 文件放在 install/ 目录，**必须随更新包分发**（deploy/make_release.php
 * 的 diff 模式已放行 install/migrate_*）。
 */
if (PHP_SAPI !== 'cli') {
    exit("CLI only\n");
}

require_once dirname(__DIR__) . '/lib/bootstrap.php';
require_once dirname(__DIR__) . '/lib/SchemaMigrate.php';

$cmd = $argv[1] ?? 'status';

if ($cmd === 'baseline') {
    // 首次接入版本体系时人工声明当前状态：把 schema_version 设为指定版本
    $base = $argv[2] ?? '';
    if (!preg_match('/^\d+(\.\d+){0,3}$/', $base)) {
        exit("用法: php install/migrate.php baseline <版本号>\n");
    }
    Setting::set('schema_version', $base, '数据库结构版本');
    echo "schema_version 已设为 {$base}\n";
    exit(0);
}

$cur = SchemaMigrate::current();

// 基线自检：BASELINE / schema.sql 种子 / NB_VERSION 三者必须一致。
// 历史坑：三者曾分别是 2.65.11 / 2.65.16 / 2.66.x，按提示 baseline 到
// 2.65.11 会让 run() 去找早已删除的迁移文件并整体中止。这里主动报出来。
$drift = SchemaMigrate::drift();
foreach ($drift as $d) {
    echo "!! 基线不一致：{$d}\n";
}
if ($drift) {
    echo "   请先统一这三处再执行迁移，否则待迁移清单不可信。\n";
}

if ($cur === '' || $cur === '0') {
    echo "!! 数据库尚无 schema_version 标记。\n";
    echo "   全新安装（由本包 schema.sql 建库）请执行: php install/migrate.php baseline " . SchemaMigrate::BASELINE . "\n";
    echo "   老库升级请先确认当前代码版本后执行: php install/migrate.php baseline <老版本号>\n";
    echo "   注意：不要随意填小于 " . SchemaMigrate::BASELINE . " 的版本，否则会重跑去已并入基线、且文件已删除的老迁移。\n";
    exit(1);
}

$pending = SchemaMigrate::pending($cur);
$target  = SchemaMigrate::MIGRATIONS ? array_key_last(SchemaMigrate::MIGRATIONS) : $cur;

if ($cmd === 'status') {
    echo "当前版本: {$cur}\n";
    echo "目标版本: {$target}\n";
    if (!$pending) {
        echo "无待执行迁移，数据库已是最新。\n";
        exit(0);
    }
    echo "待执行:\n";
    foreach ($pending as [$ver, $f]) {
        echo "  [{$ver}] {$f}\n";
    }
    exit(0);
}

if ($cmd !== 'run') {
    echo "用法: php install/migrate.php status|run|baseline <版本>\n";
    exit(1);
}

if (!$pending) {
    echo "无待执行迁移，数据库已是最新。\n";
    exit(0);
}

foreach ($pending as [$ver, $f]) {
    echo ">>> [{$ver}] 执行 {$f} ... ";
    ob_start();
    try {
        require __DIR__ . '/' . $f;
        ob_end_clean();
        Setting::set('schema_version', $ver, '数据库结构版本');
        echo "完成，版本推进到 {$ver}\n";
    } catch (Throwable $e) {
        ob_end_clean();
        echo "失败：" . $e->getMessage() . "\n";
        echo "   已终止。请排查后重跑（迁移均为幂等实现）。\n";
        exit(1);
    }
}
echo "全部迁移完成。\n";
