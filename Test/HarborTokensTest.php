<?php

namespace Kanboard\Plugin\Checksum\Test;

use FilesystemIterator;
use PHPUnit\Framework\TestCase;
use RecursiveDirectoryIterator;
use RecursiveIteratorIterator;

class HarborTokensTest extends TestCase
{
    private const KIT_TOKENS = [
        'background', 'border', 'card', 'control-height', 'destructive-text', 'foreground',
        'muted', 'primary', 'primary-foreground', 'radius-lg', 'radius-md', 'row-line', 'secondary',
        'space-1', 'space-2', 'space-3', 'space-4', 'success',
    ];

    public function testOwnCssHexOnlyAsTokenFallbacks(): void
    {
        $css = preg_replace('~/\*.*?\*/~s', '', file_get_contents(__DIR__.'/../Assets/css/checksum.css'));
        preg_match_all('/\bvar\(\s*--([\w-]+)/i', $css, $references);
        $tokens = array_values(array_unique($references[1]));
        sort($tokens);
        $this->assertSame(self::KIT_TOKENS, $tokens);

        $allowed = implode('|', self::KIT_TOKENS);
        $outsideFallbacks = preg_replace(
            '/\bvar\(\s*--(?:'.$allowed.')\s*,\s*((?:[^()]|\((?1)\))*)\)/i',
            'var()',
            $css
        );
        $this->assertDoesNotMatchRegularExpression(
            '/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\s*\(/i',
            $outsideFallbacks
        );
    }

    public function testKitTokensAreDeclaredByHarborWhenAvailable(): void
    {
        $path = PLUGINS_DIR.'/Harbor/Assets/css/tokens.css';
        if (!is_readable($path)) {
            $this->markTestSkipped('Harbor tokens are unavailable in the test tree.');
        }

        $css = preg_replace('~/\*.*?\*/~s', '', file_get_contents($path));
        preg_match_all('/(--[\w-]+)\s*:/', $css, $declarations);
        $this->assertSame([], array_values(array_diff(
            array_map(static fn (string $token): string => '--'.$token, self::KIT_TOKENS),
            $declarations[1]
        )), 'Checksum references tokens Harbor does not declare.');
    }

    public function testTemplatesHaveNoStaticStyleAttributes(): void
    {
        $files = new RecursiveIteratorIterator(
            new RecursiveDirectoryIterator(__DIR__.'/../Template', FilesystemIterator::SKIP_DOTS)
        );
        foreach ($files as $file) {
            if ($file->getExtension() === 'php') {
                $this->assertDoesNotMatchRegularExpression(
                    '/\sstyle\s*=(?!\s*["\']--[\w-]+:\s*<\?=)/i',
                    file_get_contents($file->getPathname()),
                    $file->getFilename()
                );
            }
        }
    }
}
