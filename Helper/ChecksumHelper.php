<?php

namespace Kanboard\Plugin\Checksum\Helper;

use Kanboard\Core\Base;

class ChecksumHelper extends Base
{
    public function harbor(): bool
    {
        $harbor = $this->pluginLoader->getPlugins()['Harbor'] ?? null;
        return $harbor !== null && version_compare($harbor->getPluginVersion(), '2.5.0', '>=');
    }

    public function assetUrl(string $file): string
    {
        return $this->helper->url->dir().'plugins/Checksum/Assets/'.$file;
    }
}
