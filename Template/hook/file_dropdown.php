<?php
$parent = isset($task) ? ['file_task' => $task['id']] : ['file_project' => $project['id']];
$params = ['plugin' => 'Checksum'] + $parent + ['file' => $file['id']];
?>
<li>
    <?= $this->url->icon('hashtag', t('Checksum'), 'ChecksumController', 'show', $params) ?>
</li>
