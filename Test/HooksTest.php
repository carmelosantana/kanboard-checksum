<?php

namespace Kanboard\Plugin\Checksum\Test;

use DOMDocument;
use DOMXPath;
use Kanboard\Core\Http\Request;
use Kanboard\Core\Security\Role;
use Kanboard\Plugin\Checksum\Plugin;
use KanboardTests\units\Base;

class HooksTest extends Base
{
    protected function setUp(): void
    {
        parent::setUp();
        $this->container['request'] = new Request($this->container, [
            'REQUEST_METHOD' => 'GET',
            'PHP_SELF' => '/board/index.php',
        ]);
        $userId = $this->container['userModel']->create(['username' => 'member', 'role' => Role::APP_USER]);
        $this->container['userSession']->initialize($this->container['userModel']->getById($userId));

        $this->assertFalse(isset($this->container['harborActionRegistry']));
        (new Plugin($this->container))->initialize();
    }

    public function testCoreAttachmentDropdownsRenderOneChecksumLinkEach(): void
    {
        $file = [
            'id' => 43,
            'name' => 'release.zip',
            'etag' => 'release',
            'size' => 12,
            'date' => 1234567890,
            'user_id' => 0,
            'user_name' => '',
            'username' => '',
        ];
        $task = ['id' => 17, 'project_id' => 29];
        $project = ['id' => 29];
        $image = ['name' => 'release.png'] + $file;

        foreach ([
            'task_file/files' => [compact('task') + ['files' => [$file]], ['file_task' => '17']],
            'task_file/images' => [compact('task') + ['images' => [$image]], ['file_task' => '17']],
            'project_overview/files' => [compact('project') + ['files' => [$file]], ['file_project' => '29']],
            'project_overview/images' => [compact('project') + ['images' => [$image]], ['file_project' => '29']],
        ] as $template => [$variables, $parent]) {
            $this->assertChecksumLink($template, $variables, $parent + ['file' => '43']);
        }
    }

    public function testCoreUserDropdownRendersOneChecksumLink(): void
    {
        $this->assertChecksumLink('header/user_dropdown', [], []);
    }

    public function testInitializationWithoutHarborRegistersOnlyTheRequestedIntegrationHooks(): void
    {
        $hook = $this->container['hook'];
        $this->assertCount(1, $hook->getListeners('kit:actions'));
        $this->assertCount(1, $hook->getListeners('harbor:phone:tabs'));
        foreach (['kit:modules', 'template:layout:css', 'template:layout:js'] as $name) {
            $this->assertSame([], $hook->getListeners($name), $name);
        }
    }

    private function assertChecksumLink(string $template, array $variables, array $params): void
    {
        $html = $this->container['template']->render($template, $variables);
        $document = new DOMDocument();
        $document->loadHTML($html, LIBXML_NOERROR | LIBXML_NOWARNING);
        $links = (new DOMXPath($document))->query('//ul/li/a[normalize-space(.) = "Checksum"]');
        $this->assertSame(1, $links->length, $template);
        $href = $links->item(0)->getAttribute('href');
        $this->assertSame('/board/', parse_url($href, PHP_URL_PATH));
        parse_str(parse_url($href, PHP_URL_QUERY), $actual);
        $this->assertSame([
            'controller' => 'ChecksumController',
            'action' => 'show',
            'plugin' => 'Checksum',
        ] + $params, $actual);
        $this->assertStringContainsString('href="'.htmlspecialchars($href, ENT_QUOTES, 'UTF-8').'"', $html);
    }
}
