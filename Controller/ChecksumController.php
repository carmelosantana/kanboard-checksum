<?php

namespace Kanboard\Plugin\Checksum\Controller;

use Kanboard\Controller\BaseController;
use Kanboard\Core\Controller\PageNotFoundException;

class ChecksumController extends BaseController
{
    public function show(): void
    {
        if ($this->request->getMethod() !== 'GET') {
            throw new PageNotFoundException();
        }

        $this->response->html($this->helper->layout->app('Checksum:checksum/show', [
            'title' => t('Checksum'),
            'source' => $this->attachmentSource(),
        ]));
    }

    private function attachmentSource(): ?array
    {
        $task = $this->request->getStringParam('file_task', null);
        $project = $this->request->getStringParam('file_project', null);
        $file = $this->request->getStringParam('file', null);
        if ($task === null && $project === null && $file === null) {
            return null;
        }

        $fileId = $this->positiveId($file);
        $taskId = $task === null ? null : $this->positiveId($task);
        $projectId = $project === null ? null : $this->positiveId($project);
        if (($taskId === null) === ($projectId === null)) {
            throw new PageNotFoundException();
        }

        if ($taskId !== null) {
            $parent = $this->taskFinderModel->getById($taskId);
            if (empty($parent)) {
                throw new PageNotFoundException();
            }

            $projectId = (int) $parent['project_id'];
            $parentKey = 'task_id';
            $parentId = $taskId;
            $fileModel = 'taskFileModel';
        } else {
            if (empty($this->projectModel->getById($projectId))) {
                throw new PageNotFoundException();
            }

            $parentKey = 'project_id';
            $parentId = $projectId;
            $fileModel = 'projectFileModel';
        }

        if (! $this->helper->user->hasProjectAccess('FileViewerController', 'download', $projectId)) {
            throw new PageNotFoundException();
        }

        $attachment = $this->$fileModel->getById($fileId);
        if (empty($attachment) || (int) $attachment[$parentKey] !== $parentId) {
            throw new PageNotFoundException();
        }

        return [
            'name' => $attachment['name'],
            'size' => (int) $attachment['size'],
            'url' => $this->helper->url->to('FileViewerController', 'download', [
                $parentKey => $parentId,
                'file_id' => $fileId,
                'etag' => $attachment['etag'],
            ]),
        ];
    }

    private function positiveId(mixed $value): int
    {
        if (! is_int($value) && (! is_string($value) || ! ctype_digit($value))) {
            throw new PageNotFoundException();
        }

        $id = filter_var(ltrim((string) $value, '0'), FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
        if ($id === false) {
            throw new PageNotFoundException();
        }

        return $id;
    }
}
