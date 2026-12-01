# Checksum

Hash text, local files and Kanboard attachments, verify them against a checksum you supply, and encode or decode text in your browser.

## Open Checksum

- Choose **Checksum** from the Kanboard user menu.
- Choose **Checksum** from a task document, task image or project document attachment menu to start hashing that attachment.
- On phones with Harbor, open **Me → Apps → Checksum**. Checksum already registers its action for Harbor's quick-action dock. When the dock ships, the action will appear without a Checksum update, and the dock will supply the phone entry.

## Algorithms

Checksum computes MD5, SHA-1, SHA-256, SHA-384, SHA-512 and CRC32 (IEEE) in one pass. Copy each digest as lowercase hex (the default), uppercase hex or base64.

Choose **Text** to paste input or **File** to select or drop a local file. Checksum imposes no file size limit. Files are hashed in chunks in a background worker, with progress and a **Cancel** button. Attachments stream from Kanboard's download route. If your browser can't stream the attachment, download it and choose it under **File**.

## Verify

Paste one expected checksum as hex, base64 or base64url. Verify accepts a bare digest, `label:digest`, `label=digest`, a `sha256sum` line or a BSD checksum line. A recognized algorithm label limits the comparison to that algorithm. Checksum tries hex first when the value has a supported digest length.

A match names the algorithm, for example **Checksum matches — SHA-256**. A mismatch shows **Checksum differs**.

> This file matches the checksum you supplied. A match doesn't show who made the file — get the checksum from a source you trust. MD5, SHA-1 and CRC32 only catch accidents, not tampering.

## Encode/decode

Convert UTF-8 text using base64, base64url, hex or URL percent-encoding. Base64url encoding omits padding. Decoding accepts base64url with optional padding and checks any padding you supply. If decoded bytes are invalid UTF-8, Checksum displays them as hex. Malformed input is reported with its position.

## Privacy

Checksum sends nothing it hashes or decodes to the server. Hashing and conversion happen in the browser, and Checksum stores no results on the server. For an attachment, the browser downloads the existing file through Kanboard's own download route using your signed-in session. This privacy claim covers Checksum's own code. Other same-origin scripts share the page.

## Requirements

- Kanboard 1.2.47 or later.
- PHP 8.4 or later.
- A browser with Web Workers for hashing and response streaming for direct attachment hashing.
- Harbor 2.5.0 or later is recommended for the shared interface components, action registry and phone Apps entry. Checksum works without Harbor.

## Data for agents

Checksum provides no JSON-RPC methods in v1. Use Kanboard core's `getAllTaskFiles` to list task attachments and `downloadTaskFile` to retrieve their contents, then compute the checksums locally.
