<?php

namespace Kanboard\Plugin\Checksum\Test;

use PHPUnit\Framework\TestCase;

class VectorsTest extends TestCase
{
    public static function vectors(): iterable
    {
        $path = __DIR__ . '/Fixtures/vectors.json';
        if (!is_file($path)) {
            throw new \RuntimeException('Missing checksum vector fixture: ' . $path);
        }

        $vectors = json_decode(file_get_contents($path), true, 512, JSON_THROW_ON_ERROR);
        foreach ($vectors as $vector) {
            yield $vector['id'] => [$vector];
        }
    }

    /** @dataProvider vectors */
    public function testEveryVectorMatchesPhpHash(array $vector): void
    {
        $input = hex2bin($vector['input_hex']);
        $this->assertNotFalse($input);
        $input = str_repeat($input, $vector['repeat'] ?? 1);

        foreach (['md5', 'sha1', 'sha256', 'sha384', 'sha512', 'crc32'] as $algorithm) {
            $phpAlgorithm = $algorithm === 'crc32' ? 'crc32b' : $algorithm;
            $this->assertSame(hash($phpAlgorithm, $input), $vector[$algorithm], $algorithm);
        }
    }
}
