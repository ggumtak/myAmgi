# Third-party notice

From APK 97, myAmgi ships a modified build of Anki's study engine. It is not an official Anki or AnkiDroid release.

| Component | Version | Licence |
|---|---|---|
| [Anki](https://github.com/ankitects/anki) | 26.09.4, commit `c06370ff4d87cb48d825f90cc83e02b9a4e84ecd` | GNU AGPL 3 or later, with parts under BSD-3 and other licences |
| [Anki-Android-Backend](https://github.com/ankidroid/Anki-Android-Backend) | commit `68e9f82d8b8d2597d4582ab3f11b23d5bfa58d6b` | GNU GPL 3 |

What changed: an optional queue that serves reviews before new cards, and a marker that reports it.

Licence texts: [AGPL 3](licenses/AGPL-3.0.txt), [GPL 3](licenses/GPL-3.0.txt), [Anki's own list](licenses/Anki-LICENSE.txt).

Patches, upstream commits, build instructions and the exact engine files:
https://github.com/ggumtak/myAmgi/releases/tag/engine-v1-428375b53e9f
The patches are in `tools/backend/patches/` and are offered under the licence of the project they change.
