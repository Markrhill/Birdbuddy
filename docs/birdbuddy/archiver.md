# Bird Buddy postcard archiver

This app integrates with Home Assistant / `ha-birdbuddy` through a webhook: Home Assistant remains responsible for running the `ha-birdbuddy` custom integration and forwarding `birdbuddy_new_postcard_sighting` events, while this app receives those forwarded events, downloads every postcard media item immediately, and writes a local visit manifest that is ready for later pose classification and individual visitor re-identification. It is not itself a Home Assistant custom component.

## Endpoint

`POST /api/birdbuddy/postcard`

The endpoint accepts either the raw `ha-birdbuddy` event payload or an envelope containing `event.data` / `data`.

Required environment variables:

- `BIRDBUDDY_ARCHIVE_DIR`: writable directory where postcard visits are archived.

Optional environment variables:

- `BIRDBUDDY_WEBHOOK_SECRET`: if set, callers must send the same value as `x-birdbuddy-secret` or `?secret=`.
- `BIRDBUDDY_KNOWN_VISITORS_PATH`: JSON file containing known visitor signatures by species.

## Archive layout

Each postcard is written to a deterministic visit directory:

```text
$BIRDBUDDY_ARCHIVE_DIR/
  <feeder-id>/
    <yyyy-mm-dd>/
      <postcard-id>/
        raw-postcard.json
        manifest.json
        media_001.jpg
        media_002.jpg
```

`manifest.json` records the arrival time, feeder, species, downloaded media checksums, first-pass pose bucket, and the current `seen_before` / `new_candidate` visitor decision.

## Home Assistant integration

Configure `ha-birdbuddy` to emit `birdbuddy_new_postcard_sighting`, then forward the event data to this endpoint after collecting the postcard. A copy/paste package is available at [`docs/birdbuddy/home-assistant-package.yaml`](./home-assistant-package.yaml).

```yaml
alias: Archive Bird Buddy postcards
mode: queued
trigger:
  - platform: event
    event_type: birdbuddy_new_postcard_sighting
action:
  - action: birdbuddy.collect_postcard
    data:
      strategy: mystery
      share_media: false
      postcard: "{{ trigger.event.data.postcard }}"
      sighting: "{{ trigger.event.data.sighting }}"
  - action: rest_command.archive_birdbuddy_postcard
    data:
      payload: "{{ trigger.event.data | to_json }}"
```

Example `rest_command`:

```yaml
rest_command:
  archive_birdbuddy_postcard:
    url: "https://your-app.example.com/api/birdbuddy/postcard"
    method: POST
    headers:
      content-type: application/json
      x-birdbuddy-secret: !secret birdbuddy_webhook_secret
    payload: "{{ payload }}"
```

## Known visitor index v1

The current classifier intentionally starts with deterministic content signatures so the archive is usable before an ML model is trained. Replace these signatures with wildlife embedding IDs/distances once enough labeled feeder images exist.

```json
{
  "Anna's Hummingbird": [
    {
      "visitorId": "anna-001",
      "signature": "a_sha256_prefix_from_a_prior_manifest"
    }
  ]
}
```

## ML roadmap

1. Archive every postcard and preserve the raw payloads.
2. Add a review UI for pose buckets and individual labels.
3. Replace filename-based pose buckets with a trained classifier: `feeding_top_head`, `left_profile`, `right_profile`, `front`, `back`, `partial`, `unknown`.
4. Replace v1 content signatures with wildlife embeddings and nearest-neighbor search, comparing within the same species and compatible pose bucket first.
5. Aggregate evidence across all images in a postcard before declaring `seen_before` or `new_candidate`.
