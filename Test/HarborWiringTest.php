<?php

namespace Kanboard\Plugin\Checksum\Test;

use DOMDocument;
use Kanboard\Plugin\Checksum\Plugin;
use Kanboard\Plugin\Harbor\Action\ActionRegistry;
use Kanboard\Plugin\Harbor\Helper\KitHelper;
use KanboardTests\units\Base;

class HarborWiringTest extends Base
{
    private const ROUTE = '?controller=ChecksumController&action=show&plugin=Checksum';

    protected function setUp(): void
    {
        parent::setUp();
        (new Plugin($this->container))->initialize();
    }

    public function testActionDescriptorMeetsDockContractAndRequiresAnActiveUser(): void
    {
        $actions = $this->container['hook']->first('kit:actions');
        $this->assertCount(1, $actions ?? [], 'Missing Checksum action');
        $action = $actions[0];

        $this->assertIsCallable($action['can']);
        $this->assertTrue($action['can']([], ['id' => 7, 'is_active' => 1]));
        $this->assertFalse($action['can']([], ['id' => 7, 'is_active' => 0]));
        $this->assertFalse($action['can']([], []));
        unset($action['can']);
        $this->assertSame([
            'id' => 'checksum.open',
            'label' => 'Checksum',
            'slot' => 'dock',
            'key' => null,
            'when' => '',
            'route' => ['ChecksumController', 'show', 'plugin' => 'Checksum'],
            'risk' => 'read',
            'stepUp' => false,
            'icon' => 'hashtag',
            'order' => 60,
        ], $action);
    }

    public function testHarborValidatesAndRendersTheAction(): void
    {
        if (!is_dir(PLUGINS_DIR.'/Harbor')) {
            $this->markTestSkipped('Harbor is not installed in the test tree.');
        }

        $registry = new ActionRegistry($this->container);
        $this->container['harborActionRegistry'] = $registry;
        $entity = ['task_id' => 17, 'project_id' => 29];
        $user = ['id' => 7, 'is_active' => 1];
        $this->container['userSession']->initialize($user);
        $this->assertSame(
            ['ChecksumController', 'show', 'plugin' => 'Checksum', 'task_id' => 17, 'project_id' => 29],
            $registry->execute('checksum.open', $entity, $user)
        );
        $this->assertNull($registry->execute('checksum.open', $entity, ['id' => 7, 'is_active' => 0]));

        // KitHelper renders the link URL as menu JSON for Harbor's JavaScript.
        $document = new DOMDocument();
        $document->loadHTML((new KitHelper($this->container))->actions('dock', $entity), LIBXML_NOERROR | LIBXML_NOWARNING);
        $menus = $document->getElementsByTagName('template');
        $this->assertSame(1, $menus->length);
        $menu = json_decode($menus->item(0)->textContent, true, 512, JSON_THROW_ON_ERROR);
        $this->assertSame(['checksum.open'], array_column($menu, 'id'));
        $this->assertCount(1, $menu);
        $this->assertStringContainsString('ChecksumController', $menu[0]['url']);
        $this->assertSame([false], array_column($menu, 'disabled'));
    }

    public function testPhoneEntryIsReturnedOnlyBeforeTheDockIsAvailable(): void
    {
        $hook = $this->container['hook'];
        $this->container['harborActionRegistry'] = new \stdClass();
        $this->assertSame([
            'id' => 'checksum',
            'label' => 'Checksum',
            'icon' => 'hashtag',
            'url' => self::ROUTE,
            'order' => 60,
        ], $hook->first('harbor:phone:tabs'));

        $this->container['harborActionRegistry'] = new class {
            public function forDock(array $user): array
            {
                return [];
            }
        };
        $this->assertNull($hook->first('harbor:phone:tabs'));
    }
}
