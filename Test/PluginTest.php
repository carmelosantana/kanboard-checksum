<?php

namespace Kanboard\Plugin\Checksum\Test;

use Kanboard\Plugin\Checksum\Plugin;
use PHPUnit\Framework\TestCase;
use Pimple\Container;

class PluginTest extends TestCase
{
    private function manifest(): array
    {
        return json_decode((string) file_get_contents(__DIR__ . '/../plugin.json'), true, 512, JSON_THROW_ON_ERROR);
    }

    public function testVersionMatchesPluginJson(): void
    {
        $this->assertSame($this->manifest()['version'], (new Plugin(new Container()))->getPluginVersion());
    }

    public function testRecommendsHarborWithBareVersion(): void
    {
        $manifest = $this->manifest();
        $this->assertSame([], $manifest['requires']);
        $this->assertSame([[
            'plugin' => 'Harbor',
            'min_version' => '2.5.0',
            'reason' => 'kit components, action registry and phone Apps entry',
        ]], $manifest['recommends']);
    }
}
