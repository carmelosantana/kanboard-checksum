<?php
$harbor = $this->checksum->harbor();
$attachment = $source !== null;
// text->e() does not double-encode, so use htmlspecialchars() to preserve literal entities in file names.
$sourceName = htmlspecialchars($source['name'] ?? '', ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
$algorithms = [
    'md5' => 'MD5',
    'sha1' => 'SHA-1',
    'sha256' => 'SHA-256',
    'sha384' => 'SHA-384',
    'sha512' => 'SHA-512',
    'crc32' => 'CRC32',
];
?>
<?= $this->asset->css('plugins/Checksum/Assets/css/checksum.css') ?>
<?= $this->asset->js('plugins/Checksum/Assets/js/checksum-codecs.js') ?>
<?= $this->asset->js('plugins/Checksum/Assets/js/checksum.js') ?>
<div id="checksum" class="checksum<?= $harbor ? '' : ' checksum--no-harbor' ?>"
     data-worker-url="<?= $this->text->e($this->checksum->assetUrl('js/checksum-worker.js')) ?>"
     data-source-url="<?= $this->text->e($source['url'] ?? '') ?>"
     data-source-size="<?= $this->text->e($source['size'] ?? '') ?>"
     data-source-name="<?= $sourceName ?>">
    <div data-slot="tabs" role="tablist" aria-label="<?= $this->text->e(t('Checksum tools')) ?>">
        <button type="button" role="tab" id="checksum-hash-tab" data-tab="hash" aria-selected="true"
                aria-controls="checksum-hash-panel"><?= t('Hash') ?></button>
        <button type="button" role="tab" id="checksum-verify-tab" data-tab="verify" aria-selected="false"
                aria-controls="checksum-hash-panel" tabindex="-1"><?= t('Verify') ?></button>
        <button type="button" role="tab" id="checksum-codec-tab" data-tab="codec" aria-selected="false"
                aria-controls="checksum-codec-panel" tabindex="-1"><?= t('Encode/decode') ?></button>
    </div>

    <section id="checksum-hash-panel" role="tabpanel" aria-labelledby="checksum-hash-tab">
        <div data-verify hidden>
            <label for="checksum-expected"><?= t('Expected checksum') ?></label>
            <input id="checksum-expected" data-slot="input" type="text" spellcheck="false" autocomplete="off">
            <div data-slot="callout" data-verdict role="status" hidden>
                <strong data-verdict-title></strong>
                <span data-verdict-body></span>
            </div>
        </div>

        <div data-slot="segmented" role="group" aria-label="<?= $this->text->e(t('Source')) ?>">
            <button type="button" data-source="text" aria-pressed="<?= $attachment ? 'false' : 'true' ?>"><?= t('Text') ?></button>
            <button type="button" data-source="file" aria-pressed="false"><?= t('File') ?></button>
            <?php if ($attachment): ?>
                <button type="button" data-source="attachment" aria-pressed="true"><?= $sourceName ?></button>
            <?php endif ?>
        </div>

        <div data-source-panel="text"<?= $attachment ? ' hidden' : '' ?>>
            <label for="checksum-text"><?= t('Text to hash') ?></label>
            <textarea id="checksum-text" data-slot="textarea" rows="5" spellcheck="false"></textarea>
        </div>
        <div data-source-panel="file" data-drop-zone hidden>
            <label for="checksum-file"><?= t('Choose a file') ?></label>
            <input id="checksum-file" type="file" data-slot="input">
            <p data-drop-hint><?= t('Or drop a file here.') ?></p>
        </div>

        <div data-file-details<?= $attachment ? '' : ' hidden' ?>>
            <span data-file-name><?= $sourceName ?></span>
            <span data-file-size>
                <?php if ($attachment): ?>
                    <?= $this->text->e(t('%s bytes', number_format($source['size']))) ?> (<?= number_format($source['size'] / 1048576, 1) ?> MiB)
                <?php endif ?>
            </span>
        </div>
        <div data-hash-progress hidden>
            <progress data-progress max="100" value="0" aria-label="<?= $this->text->e(t('Hashing progress')) ?>"></progress>
            <button type="button" class="btn" data-cancel><?= t('Cancel') ?></button>
        </div>
        <div data-slot="callout" data-hash-status role="status" hidden></div>
        <a data-download hidden><?= t('Download attachment') ?></a>

        <div data-slot="segmented" role="group" aria-label="<?= $this->text->e(t('Digest format')) ?>">
            <button type="button" data-format="hex" aria-pressed="true">hex</button>
            <button type="button" data-format="HEX" aria-pressed="false">HEX</button>
            <button type="button" data-format="base64" aria-pressed="false">base64</button>
        </div>
        <table data-digests role="table">
            <thead>
                <tr>
                    <th scope="col"><?= t('Algorithm') ?></th>
                    <th scope="col"><?= t('Checksum') ?></th>
                    <th scope="col"><?= t('Copy') ?></th>
                </tr>
            </thead>
            <tbody role="rowgroup">
                <?php foreach ($algorithms as $key => $algorithm): ?>
                    <tr data-algorithm="<?= $key ?>" role="row">
                        <th scope="row" role="rowheader"><?= $algorithm ?></th>
                        <td role="cell"><pre><output data-copy-output id="checksum-digest-<?= $key ?>"></output></pre></td>
                        <td role="cell">
                            <?php // Checksum owns copy (data-checksum-copy, not data-copy) because Harbor's copy handler fails silently without a clipboard — Kanboard #7741. Switch to data-copy once Checksum's Harbor min_version includes the fix. ?>
                            <button type="button" data-slot="copy-button" data-checksum-copy=""
                                    data-copy-target="checksum-digest-<?= $key ?>" disabled><?= t('Copy') ?></button>
                        </td>
                    </tr>
                <?php endforeach ?>
            </tbody>
        </table>
    </section>

    <section id="checksum-codec-panel" class="panel" role="tabpanel" aria-labelledby="checksum-codec-tab" hidden>
        <label for="checksum-codec"><?= t('Encoding') ?></label>
        <select id="checksum-codec" data-slot="select">
            <option value="base64">base64</option>
            <option value="base64url">base64url</option>
            <option value="hex">hex</option>
            <option value="url">URL</option>
        </select>
        <div data-slot="segmented" role="group" aria-label="<?= $this->text->e(t('Direction')) ?>">
            <button type="button" data-direction="encode" aria-pressed="true"><?= t('Encode') ?></button>
            <button type="button" data-direction="decode" aria-pressed="false"><?= t('Decode') ?></button>
        </div>

        <div data-codec-fields>
            <div>
                <label for="checksum-codec-input"><?= t('Input') ?></label>
                <textarea id="checksum-codec-input" data-slot="textarea" rows="5" spellcheck="false"></textarea>
            </div>
            <div>
                <label for="checksum-codec-output"><?= t('Output') ?></label>
                <pre><output data-copy-output id="checksum-codec-output" for="checksum-codec-input"></output></pre>
            </div>
        </div>
        <div data-slot="callout" data-codec-status role="status" hidden></div>
        <div data-codec-actions>
            <?php // Checksum owns copy (data-checksum-copy, not data-copy) because Harbor's copy handler fails silently without a clipboard — Kanboard #7741. Switch to data-copy once Checksum's Harbor min_version includes the fix. ?>
            <button type="button" data-slot="copy-button" data-checksum-copy=""
                    data-copy-target="checksum-codec-output" disabled><?= t('Copy') ?></button>
            <button type="button" class="btn" data-swap disabled><?= t('Swap') ?></button>
        </div>
    </section>
    <div data-copy-status role="status" hidden></div>
</div>
