<?php

namespace Kanboard\Plugin\Checksum;

use Kanboard\Core\Plugin\Base;
use Kanboard\Core\Security\Role;
use Kanboard\Plugin\Checksum\Helper\ChecksumHelper;

class Plugin extends Base
{
    public function initialize()
    {
        $this->applicationAccessMap->add('ChecksumController', 'show', Role::APP_USER);
        $this->helper->register('checksum', ChecksumHelper::class);
    }

    public function getPluginName()
    {
        return 'Checksum';
    }

    public function getPluginVersion()
    {
        return '1.0.0';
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
