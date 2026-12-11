<?php

namespace Kanboard\Plugin\Checksum;

use Kanboard\Core\Plugin\Base;
use Kanboard\Core\Security\Role;
use Kanboard\Plugin\Checksum\Helper\ChecksumHelper;

class Plugin extends Base
{
    private const ROUTE = '?controller=ChecksumController&action=show&plugin=Checksum';
    private const ICON = 'hashtag';
    private const ORDER = 60;

    public function initialize()
    {
        $this->applicationAccessMap->add('ChecksumController', 'show', Role::APP_USER);
        $this->helper->register('checksum', ChecksumHelper::class);

        $this->helper->hook
            ->attach('template:task-file:documents:dropdown', 'Checksum:hook/file_dropdown')
            ->attach('template:task-file:images:dropdown', 'Checksum:hook/file_dropdown')
            ->attach('template:project-overview:documents:dropdown', 'Checksum:hook/file_dropdown')
            ->attach('template:project-overview:images:dropdown', 'Checksum:hook/file_dropdown')
            ->attach('template:header:dropdown', 'Checksum:hook/user_menu');

        $this->hook->on('kit:actions', static fn (): array => [[
            'id' => 'checksum.open',
            'label' => t('Checksum'),
            'slot' => 'dock',
            'key' => null,
            'when' => '',
            // A route array: Harbor's dock refuses query-only URLs, which break on rewritten paths.
            'route' => ['ChecksumController', 'show', 'plugin' => 'Checksum'],
            'risk' => 'read',
            'stepUp' => false,
            'icon' => self::ICON,
            'order' => self::ORDER,
            'can' => static fn (array $entity, array $user): bool => self::canOpen($user),
        ]]);
        // Harbor's launcher and command palette list the page from this entry.
        $this->hook->on('kit:apps', static fn (): array => [[
            'id' => 'checksum.page',
            'label' => t('Checksum'),
            'icon' => self::ICON,
            'route' => ['ChecksumController', 'show', 'plugin' => 'Checksum'],
            'keywords' => ['hash', 'md5', 'sha256', 'crc32', 'verify', 'base64', 'encode', 'decode'],
            'can' => static fn (array $user): bool => self::canOpen($user),
        ]]);
        $this->hook->on('harbor:phone:tabs', $this->phoneEntry(...));
    }

    public static function canOpen(array $user): bool
    {
        return (int) ($user['id'] ?? 0) > 0 && (int) ($user['is_active'] ?? 0) === 1;
    }

    private function phoneEntry(): ?array
    {
        $registry = $this->container['harborActionRegistry'] ?? null;
        // Harbor's dock also contributes entries to Me → Apps.
        if ($registry !== null && method_exists($registry, 'forDock')) {
            return null;
        }

        return [
            'id' => 'checksum',
            'label' => t('Checksum'),
            'icon' => self::ICON,
            'url' => self::ROUTE,
            'order' => self::ORDER,
        ];
    }

    public function getPluginName()
    {
        return 'Checksum';
    }

    public function getPluginVersion()
    {
        return '1.1.0';
    }

    public function getPluginAuthor()
    {
        return 'Carmelo Santana';
    }

    public function getPluginDescription()
    {
        return t('Hash, verify checksums, encode and decode — in the browser, for text, files and attachments.');
    }

    public function getPluginHomepage()
    {
        return 'https://github.com/carmelosantana/kanboard-checksum';
    }

    public function getCompatibleVersion()
    {
        return '>=1.2.47';
    }
}
