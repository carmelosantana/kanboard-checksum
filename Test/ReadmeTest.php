<?php

namespace Kanboard\Plugin\Checksum\Test;

use PHPUnit\Framework\TestCase;

class ReadmeTest extends TestCase
{
    public function testDataForAgentsNamesCoreMethodsAndTheV1Limit(): void
    {
        $section = $this->section('Data for agents');
        $this->assertStringContainsString('Checksum provides no JSON-RPC methods in v1.', $section);
        $this->assertStringContainsString('`getAllTaskFiles`', $section);
        $this->assertStringContainsString('`downloadTaskFile`', $section);
    }

    public function testPrivacyDescribesWhatStaysLocalAndWhichCodeIsCovered(): void
    {
        $section = $this->section('Privacy');
        $this->assertStringContainsString('Checksum sends nothing it hashes or decodes to the server.', $section);
        $this->assertStringContainsString("This privacy claim covers Checksum's own code", $section);
    }

    public function testHarbor250IsRecommended(): void
    {
        $section = $this->section('Requirements');
        $this->assertMatchesRegularExpression('/\bHarbor 2\.5\.0 or later is recommended\b/', $section);
    }

    public function testAlgorithmsAreListedInDisplayOrder(): void
    {
        preg_match_all('/\b(?:MD5|SHA-\d+|CRC32)\b/', $this->section('Algorithms'), $matches);
        $this->assertSame(['MD5', 'SHA-1', 'SHA-256', 'SHA-384', 'SHA-512', 'CRC32'], $matches[0]);
    }

    public function testVerifyUsesTheSpecifiedVerdictsAndTrustWording(): void
    {
        $section = $this->section('Verify');
        $this->assertStringContainsString('Checksum matches — SHA-256', $section);
        $this->assertStringContainsString('Checksum differs', $section);
        $this->assertStringContainsString(
            "This file matches the checksum you supplied. A match doesn't show who made the file — "
            . "get the checksum from a source you trust. MD5, SHA-1 and CRC32 only catch accidents, not tampering.",
            $section
        );
    }

    private function section(string $heading): string
    {
        $readme = file_get_contents(__DIR__ . '/../README.md');
        $this->assertSame(
            1,
            preg_match('/^## ' . preg_quote($heading, '/') . '\R(.*?)(?=^## |\z)/ms', $readme, $matches),
            'Missing README section: ' . $heading
        );

        return preg_replace('/\s+/', ' ', trim($matches[1]));
    }
}
