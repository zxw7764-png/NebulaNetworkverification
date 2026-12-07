<?php
/**
 * Nebula 网络验证
 *
 * @copyright Copyright (c) 2026 Nebula 网络验证项目作者. All rights reserved.
 * @license   使用许可协议（可部署自用，禁止二次开发与再分发），详见根目录 LICENSE
 */

/**
 * 数据库结构版本迁移（共享库）
 * ------------------------------------------------------------------
 * 迁移注册表唯一定义在此，两个入口共用：
 *   - CLI：php install/migrate.php status|run|baseline <版本>
 *   - 自动：admin/handlers/system_update_do.php 升级解压完成后自动补跑
 *
 * 体系约定：
 *   - 当前数据库版本存于 settings 表 skey='schema_version'；
 *   - 全新安装（schema.sql 建库）写入 BASELINE 版本，无需补跑迁移；
 *   - 升级时按登记表顺序补跑所有「大于当前版本」的迁移，每个迁移
 *     文件内部自保证幂等（存在列/表则跳过）；
 *   - 登记表中声明的文件缺失时终止 —— 宁可不动库，不能半升级。
 *
 * 新增迁移的登记方式：在 MIGRATIONS 里追加一行
 *   '2.66.x.y' => ['migrate_yyy.php'],
 * 文件放在 install/ 目录，**必须随更新包分发**（deploy/make_release.php
 * 的 diff 模式已放行 install/migrate_*）。
 */
class SchemaMigrate
{
    /**
     * 全新安装 schema.sql 已包含的基线版本。
     * ------------------------------------------------------------------
     * 必须与两处保持一致，否则「新装站」与「升级站」的待迁移清单会打架：
     *   1. install/schema.sql 的 settings 种子值 schema_version
     *   2. lib/bootstrap.php 的 NB_VERSION
     * 三者不一致时 migrate.php status 会明确报错（见 schemaSeed() / drift()）。
     *
     * 历史坑：本常量曾长期停在 2.65.11，而 schema.sql 种子写的是 2.65.16，
     * migrate.php 又照本常量提示用户「baseline 2.65.11」——照做会把库标记
     * 设到迁移登记表之下，导致 run() 去跑早已删除的迁移文件并整体中止。
     */
    const BASELINE = '2.66.4.41';

    /**
     * 版本 => 迁移文件列表（按版本升序执行）
     * 注意：登记的文件**必须真实存在于 install/**，且必须随更新包分发
     * （deploy/make_release.php 的 diff 模式已放行 install/migrate_*）。
     *
     * 2.65.x 的条目已移除：那些 DDL（admin_totp / admin_session_bind /
     * key_rotation / tenant / online_stats / feature_key）自 2.65.16 起已全部
     * 并进 schema.sql 基线，旧迁移文件本身也已从代码树删除。保留登记只会让
     * run() 因「缺少迁移文件」整体中止，连后面还能跑的迁移一起停摆。
     * 更新包的 min_version 为 2.66.0，更老的库不在支持范围内。
     */
    const MIGRATIONS = [
        '2.66.4.16' => ['migrate_install_lock.php'],
        '2.66.4.33' => ['migrate_ip_bans.php'],
        '2.66.4.41' => ['migrate_version_uk.php'],
    ];

    /** 数据库中登记的结构版本；未登记返回 ''（未知状态，需人工 baseline） */
    public static function current(): string
    {
        try {
            $v = Setting::get('schema_version', '');
        } catch (Throwable $e) {
            // settings 表还不存在（连库/装表都未完成）——同样视为未知
            return '';
        }
        return (string) $v;
    }

    /** install/schema.sql 里 settings 种子声明的基线版本；读不到返回 '' */
    public static function schemaSeed(): string
    {
        $file = (defined('NB_ROOT') ? NB_ROOT : dirname(__DIR__)) . '/install/schema.sql';
        if (!is_file($file)) {
            return '';
        }
        $sql = (string) @file_get_contents($file);
        if ($sql === '') {
            return '';
        }
        if (preg_match("/\('schema_version',\s*'([0-9.]+)'/", $sql, $m)) {
            return $m[1];
        }
        return '';
    }

    /**
     * 基线一致性自检：BASELINE / schema.sql 种子 / NB_VERSION 是否一致。
     * 返回不一致项的中文说明数组，空数组表示一致。
     */
    public static function drift(): array
    {
        $out  = [];
        $seed = self::schemaSeed();
        $nb   = defined('NB_VERSION') ? (string) NB_VERSION : '';

        if ($seed !== '' && $seed !== self::BASELINE) {
            $out[] = 'install/schema.sql 的 schema_version 种子是 ' . $seed
                . '，但 SchemaMigrate::BASELINE 是 ' . self::BASELINE;
        }
        if ($nb !== '' && $nb !== self::BASELINE) {
            $out[] = 'NB_VERSION 是 ' . $nb . '，但 SchemaMigrate::BASELINE 是 ' . self::BASELINE;
        }
        return $out;
    }

    /** 待执行清单：[[版本, 文件名], ...]（升序） */
    public static function pending(?string $cur = null): array
    {
        $cur = $cur ?? self::current();
        $out = [];
        if ($cur === '' || $cur === '0') {
            return $out;    // 未知状态不自动猜，交人工 baseline
        }
        foreach (self::MIGRATIONS as $ver => $files) {
            if (version_compare($ver, $cur) > 0) {
                foreach ($files as $f) {
                    $out[] = [$ver, $f];
                }
            }
        }
        return $out;
    }

    /**
     * 执行待迁移（幂等，可重复调用）。
     * 返回 ['ran' => [...], 'skipped' => 原因|string|null, 'missing' => [...],
     *       'errors' => [...], 'log' => string]
     * 注意：不做任何 exit/die，全部状态经返回值交给调用方处置。
     */
    public static function run(?string $cur = null): array
    {
        $res = ['ran' => [], 'skipped' => null, 'missing' => [], 'errors' => [], 'log' => ''];
        $cur = $cur ?? self::current();
        if ($cur === '' || $cur === '0') {
            $res['skipped'] = '数据库未登记 schema_version，需人工执行 php install/migrate.php baseline <老版本号> 后再升级';
            return $res;
        }
        $pending = self::pending($cur);
        if (!$pending) {
            return $res;    // 已是最新
        }
        // 先确认所有迁移文件都在，缺任何一个都不动手
        $installDir = defined('NB_ROOT') ? NB_ROOT . '/install/' : __DIR__ . '/../install/';
        foreach ($pending as [$ver, $f]) {
            if (!is_file($installDir . $f)) {
                $res['missing'][] = "[{$ver}] {$f}";
            }
        }
        if ($res['missing']) {
            // 把缺哪些文件带出去：后台升级结果页只显示 skipped 文案，
            // 不点名的话管理员根本不知道该往 install/ 补什么。
            $res['skipped'] = '缺少迁移文件 ' . implode('、', $res['missing'])
                . '（更新包需包含 install/migrate_*.php）';
            return $res;
        }
        $buf = '';
        foreach ($pending as [$ver, $f]) {
            ob_start();
            try {
                require $installDir . $f;
                ob_end_clean();
                Setting::set('schema_version', $ver, '数据库结构版本');
                $res['ran'][] = "[{$ver}] {$f}";
            } catch (Throwable $e) {
                ob_end_clean();
                $res['errors'][] = "[{$ver}] {$f}: " . $e->getMessage();
                $buf .= "!! [{$ver}] {$f} 失败：" . $e->getMessage() . "（已终止，迁移幂等可重跑）\n";
                break;
            }
        }
        $res['log'] = $buf;
        return $res;
    }
}
