<?php

namespace Kanboard\Plugin\Checksum\Test;

use DOMDocument;
use DOMXPath;
use Kanboard\Core\Controller\PageNotFoundException;
use Kanboard\Core\Http\Request;
use Kanboard\Core\Http\Response;
use Kanboard\Core\Plugin\Base as PluginBase;
use Kanboard\Core\Plugin\Loader;
use Kanboard\Core\Security\Role;
use Kanboard\Core\Template;
use Kanboard\Plugin\Checksum\Controller\ChecksumController;
use KanboardTests\units\Base;

class ChecksumControllerTest extends Base
{
    private const TASK_NAME = '<img src=x onerror=alert(1)>.zip';
    private const PROJECT_NAME = '"release &amp; notes".zip';

    private int $project;
    private int $otherProject;
    private int $task;
    private int $siblingTask;
    private int $otherTask;
    private int $taskFile;
    private int $projectFile;
    private int $otherTaskFile;
    private int $otherProjectFile;
    private int $outsider;

    protected function setUp(): void
    {
        parent::setUp();
        $this->container['pluginLoader'] = new Loader($this->container);
        $this->container['pluginLoader']->initializePlugin('Checksum');
        $this->project = $this->container['projectModel']->create(['name' => 'Release']);
        $this->otherProject = $this->container['projectModel']->create(['name' => 'Other project']);
        $member = $this->container['userModel']->create(['username' => 'member', 'role' => Role::APP_USER]);
        $this->outsider = $this->container['userModel']->create(['username' => 'outsider', 'role' => Role::APP_USER]);
        $this->container['projectUserRoleModel']->addUser($this->project, $member, Role::PROJECT_MEMBER);
        $this->container['userSession']->initialize($this->container['userModel']->getById($member));
        $tasks = $this->container['taskCreationModel'];
        $this->task = $tasks->create(['title' => 'Release', 'project_id' => $this->project]);
        $this->siblingTask = $tasks->create(['title' => 'Other task', 'project_id' => $this->project]);
        $this->otherTask = $tasks->create(['title' => 'Private task', 'project_id' => $this->otherProject]);

        $taskFiles = $this->container['taskFileModel'];
        $projectFiles = $this->container['projectFileModel'];
        $this->taskFile = $taskFiles->create($this->task, self::TASK_NAME, 'tasks/release', 3145745);
        $this->projectFile = $projectFiles->create($this->project, self::PROJECT_NAME, 'projects/release', 0);
        $this->otherTaskFile = $taskFiles->create($this->otherTask, 'other-task.zip', 'tasks/other', 10);
        $this->otherProjectFile = $projectFiles->create($this->otherProject, 'other-project.zip', 'projects/other', 20);
    }

    public function testShowRequiresApplicationUser(): void
    {
        $this->container['applicationAccessMap']->setDefaultRole(Role::APP_ADMIN);
        $authorization = $this->container['applicationAuthorization'];
        $this->assertTrue($authorization->isAllowed('ChecksumController', 'show', Role::APP_USER));
        $this->assertFalse($authorization->isAllowed('ChecksumController', 'show', Role::APP_PUBLIC));
    }

    public function testToolRendersWithoutAnAttachment(): void
    {
        [$source, $fragment] = $this->show([]);
        $this->assertNull($source);
        $dom = $this->parse($fragment);
        $this->assertSame('', $dom->evaluate('string(//*[@data-worker-url]/@data-source-url)'));
        $this->assertSame('/board/plugins/Checksum/Assets/js/checksum-worker.js?v=1.1.0',
            $dom->evaluate('string(//*[@data-worker-url]/@data-worker-url)'));
        $this->assertSame(3, $dom->query('//*[@data-slot="tabs"]/button')->length);
        $this->assertSame(3, $dom->query('//*[@data-slot="segmented"]')->length);
        $this->assertSame(1, $dom->query('//input[@type="file"]')->length);
        $this->assertSame(1, $dom->query('//progress')->length);
        $this->assertSame(1, $dom->query('//select')->length);
        $algorithms = [];
        foreach ($dom->query('//table/tbody/tr/th') as $heading) {
            $algorithms[] = trim($heading->textContent);
        }
        $this->assertSame(['MD5', 'SHA-1', 'SHA-256', 'SHA-384', 'SHA-512', 'CRC32'], $algorithms);
        $this->assertSame(6, $dom->query('//table/tbody/tr//output')->length);
    }

    public function testToolEmitsOnlyItsPageAssets(): void
    {
        [, $fragment] = $this->show([]);
        $dom = $this->parse($fragment);
        $assets = [];
        foreach ($dom->query('//link/@href | //script/@src') as $attribute) {
            $assets[] = parse_url($attribute->value, PHP_URL_PATH);
        }
        $this->assertSame([
            '/board/plugins/Checksum/Assets/css/checksum.css',
            '/board/plugins/Checksum/Assets/js/checksum-codecs.js',
            '/board/plugins/Checksum/Assets/js/checksum.js',
        ], $assets);
        $this->assertSame(0, $dom->query('//script[not(@src)]')->length);
    }

    public function testCopyButtonsExposeOnlyChecksumCopyValues(): void
    {
        $template = file_get_contents(__DIR__.'/../Template/checksum/show.php');
        $this->assertSame(2, preg_match_all(
            '/<\?php \/\/ [^\n]*data-checksum-copy[^\n]*#7741[^\n]*\?>\s*<button[^>]*data-checksum-copy=""/',
            $template
        ), 'Both copy button declarations should document the Harbor workaround.');

        [, $fragment] = $this->show([]);
        $dom = $this->parse($fragment);
        $this->assertSame(0, $dom->query('//*[@data-copy]')->length);
        $buttons = $dom->query('//button[@data-slot="copy-button" and @data-checksum-copy="" and @data-copy-target]');
        $this->assertSame(7, $buttons->length);
        foreach ($buttons as $button) {
            $id = $button->getAttribute('data-copy-target');
            $this->assertSame(1, $dom->query('//*[@data-copy-output and @id="'.$id.'"]')->length, $id);
        }
    }

    public function testPageBindingSelectorsMatchRenderedMarkup(): void
    {
        [, $fragment] = $this->show([]);
        $dom = $this->parse($fragment);
        // Read the literal selector registry without requiring Node in the PHP harness.
        $script = file_get_contents(__DIR__.'/../Assets/js/checksum.js');
        $this->assertSame(1, preg_match('/const selectors = (\{[^\n]*\n.*?^    \});/ms', $script, $match));
        $selectors = json_decode($match[1], true, 512, JSON_THROW_ON_ERROR);
        $this->assertNotEmpty($selectors);
        foreach ($selectors as $selector) {
            $this->assertMatchesRegularExpression('/^\[[a-z-]+(?:="[a-z-]+")?\]$/D', $selector);
            $scope = $selector === $selectors['root'] ? '' : '//*[@id="checksum"]';
            $this->assertGreaterThan(0, $dom->query($scope.'//*[@'.substr($selector, 1, -1).']')->length, $selector);
        }
    }

    public function testCollidingIdsResolveInTheRequestedFileModel(): void
    {
        $this->assertSame($this->taskFile, $this->projectFile);
        foreach ([
            ['file_task', 'task_id', $this->task, self::TASK_NAME, 3145745, '3,145,745 bytes (3.0 MiB)', 'tasks/release'],
            ['file_project', 'project_id', $this->project, self::PROJECT_NAME, 0, '0 bytes (0.0 MiB)', 'projects/release'],
        ] as [$parameter, $downloadParameter, $parent, $name, $size, $sizeLabel, $path]) {
            [$source, $fragment] = $this->show([$parameter => (string) $parent, 'file' => (string) $this->taskFile]);
            $url = $this->container['helper']->url->to('FileViewerController', 'download', [
                $downloadParameter => $parent, 'file_id' => $this->taskFile, 'etag' => md5($path),
            ]);
            $this->assertSame(['name' => $name, 'size' => $size, 'url' => $url], $source);

            $dom = $this->parse($fragment);
            $this->assertSame($name, $dom->evaluate('string(//*[@data-source-name]/@data-source-name)'));
            $this->assertSame((string) $size, $dom->evaluate('string(//*[@data-source-name]/@data-source-size)'));
            $this->assertSame($sizeLabel, $dom->evaluate('normalize-space(//*[@data-file-size])'));
            $this->assertSame($url, $dom->evaluate('string(//*[@data-source-name]/@data-source-url)'));
            $this->assertStringContainsString('data-source-url="'.htmlspecialchars($url, ENT_QUOTES, 'UTF-8').'"', $fragment);
            $this->assertStringContainsString('data-source-name="'.htmlspecialchars($name, ENT_QUOTES, 'UTF-8').'"', $fragment);
            $this->assertStringContainsString(htmlspecialchars($name, ENT_QUOTES, 'UTF-8'), $fragment);
            if ($name === self::TASK_NAME) {
                $this->assertStringNotContainsString(self::TASK_NAME, $fragment);
                $this->assertSame(0, $dom->query('//img')->length);
                $this->assertStringContainsString($name, $dom->evaluate('string(//*[@data-slot="segmented"])'));
            }

            $this->assertSame(0, $dom->query('//script[not(@src)] | //form | //button[not(@type="button")]')->length);
            $this->assertSame(0, $dom->query('//@style | //@*[starts-with(name(), "on")]')->length);
        }
    }

    public function testOutsiderCannotOpenEitherAttachmentType(): void
    {
        $this->container['userSession']->initialize($this->container['userModel']->getById($this->outsider));
        $this->assertNotFound(['file_task' => $this->task, 'file' => $this->taskFile]);
        $this->assertNotFound(['file_project' => $this->project, 'file' => $this->projectFile]);
    }

    public function testUnknownAndMismatchedAttachmentsHaveTheSameNotFoundResponse(): void
    {
        foreach ([
            'unknown task' => ['file_task' => 999999, 'file' => $this->taskFile],
            'unknown project' => ['file_project' => 999999, 'file' => $this->projectFile],
            'unknown file' => ['file_task' => $this->task, 'file' => 999999],
            'different task in the same project' => ['file_task' => $this->siblingTask, 'file' => $this->taskFile],
            'task file from another project' => ['file_task' => $this->task, 'file' => $this->otherTaskFile],
            'project file from another project' => ['file_project' => $this->project, 'file' => $this->otherProjectFile],
            'task in another project' => ['file_task' => $this->otherTask, 'file' => $this->otherTaskFile],
            'another project' => ['file_project' => $this->otherProject, 'file' => $this->otherProjectFile],
        ] as $case => $params) {
            $this->assertNotFound($params, case: $case);
        }
    }

    public function testMalformedAttachmentParametersHaveTheSameNotFoundResponse(): void
    {
        foreach ([
            'both parents' => ['file_task' => $this->task, 'file_project' => $this->project, 'file' => $this->taskFile],
            'missing parent' => ['file' => $this->taskFile],
            'missing file' => ['file_task' => $this->task],
            'zero file' => ['file_task' => $this->task, 'file' => '0'],
            'array file' => ['file_task' => $this->task, 'file' => ['1']],
            'non-numeric file' => ['file_task' => $this->task, 'file' => 'abc'],
            'overflowing file' => ['file_task' => $this->task, 'file' => (string) PHP_INT_MAX.'0'],
            'zero parent' => ['file_project' => '0', 'file' => $this->projectFile],
            'array parent' => ['file_task' => ['1'], 'file' => $this->taskFile],
            'non-numeric parent' => ['file_project' => 'abc', 'file' => $this->projectFile],
        ] as $case => $params) {
            $this->assertNotFound($params, case: $case);
        }
    }

    public function testOnlyGetIsAccepted(): void
    {
        foreach (['POST', 'HEAD', 'PUT'] as $method) {
            $this->assertNotFound([], $method, $method);
        }
    }

    public function testHarborCapabilityUsesTheLoadedVersion(): void
    {
        $helper = $this->container['helper']->checksum;
        $this->assertFalse($helper->harbor());
        foreach (['2.4.9' => false, '2.5.0' => true, '2.6.0' => true] as $version => $supported) {
            $harbor = $this->createMock(PluginBase::class);
            $harbor->method('getPluginVersion')->willReturn($version);
            $loader = $this->createMock(Loader::class);
            $loader->method('getPlugins')->willReturn(['Harbor' => $harbor]);
            $this->container['pluginLoader'] = $loader;
            $this->assertSame($supported, $helper->harbor());
        }
    }

    private function show(array $params): array
    {
        $this->request($params, 'GET');
        $realTemplate = $this->container['template'];
        $template = $this->createPartialMock(Template::class, ['render']);
        $source = $fragment = null;
        $template->method('render')->willReturnCallback(
            static function (string $view, array $data = []) use ($realTemplate, &$source, &$fragment): string {
                $html = $realTemplate->render($view, $data);
                if ($view === 'Checksum:checksum/show') {
                    $source = $data['source'];
                    $fragment = $html;
                }
                return $html;
            }
        );
        $this->container['template'] = $template;
        $response = $this->createMock(Response::class);
        $response->expects($this->once())->method('html')->willReturnCallback(
            function (string $html, int $status = 200) use (&$fragment): void {
                $this->assertSame(200, $status);
                $this->assertNotEmpty($fragment);
                $this->assertStringContainsString($fragment, $html);
            }
        );
        $this->container['response'] = $response;

        try {
            (new ChecksumController($this->container))->show();
        } finally {
            $this->container['template'] = $realTemplate;
        }
        return [$source, $fragment];
    }

    private function assertNotFound(array $params, string $method = 'GET', string $case = ''): void
    {
        $this->request($params, $method);
        $response = $this->createMock(Response::class);
        $response->expects($this->never())->method('html');
        $this->container['response'] = $response;

        try {
            (new ChecksumController($this->container))->show();
            $this->fail('Expected PageNotFoundException for '.$case);
        } catch (PageNotFoundException $error) {
            $this->assertSame('', $error->getMessage(), $case);
        }
    }

    private function request(array $params, string $method): void
    {
        $this->container['request'] = new Request($this->container, [
            'REQUEST_METHOD' => $method,
            'PHP_SELF' => '/board/index.php',
        ], $params);
    }

    private function parse(string $html): DOMXPath
    {
        $document = new DOMDocument();
        $document->loadHTML('<meta charset="utf-8">'.$html, LIBXML_NOERROR | LIBXML_NOWARNING);
        return new DOMXPath($document);
    }
}
