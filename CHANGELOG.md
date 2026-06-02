# Changelog

All notable changes to this project will be documented in this file. See [standard-version](https://github.com/conventional-changelog/standard-version) for commit guidelines.

### [0.1.1](https://github.com/shanhaoli/rsync-vsc-plugin/compare/v0.1.0...v0.1.1) (2026-06-02)

## 0.1.0 (2026-05-26)


### Features

* implement rsync sync core (config, rsync wrapper, sync manager) ([92a4063](https://github.com/shanhaoli/rsync-vsc-plugin/commit/92a40631dd1412261ff2d28fcd14b4a94409e07c))
* multi-root + 3-tier config + dir-aware menus + i18n (en/zh-cn/zh-tw) ([d641dfc](https://github.com/shanhaoli/rsync-vsc-plugin/commit/d641dfc10a7ceeee6cf25eb2dab3fabb4a092fc5))


### Bug Fixes

* pull/push all wiped remote root due to '/' rel-path hack ([edd3866](https://github.com/shanhaoli/rsync-vsc-plugin/commit/edd3866b12287d9f0b94435f421a4bd0e41439e0))
* **rsync:** drop --info/--human-readable for openrsync compatibility ([4f6cd29](https://github.com/shanhaoli/rsync-vsc-plugin/commit/4f6cd29f5c4251f3fcc677ce70325d9f538e241a))
* **ssh:** pass RemoteCommand=none and -T to ssh transport ([4a59de1](https://github.com/shanhaoli/rsync-vsc-plugin/commit/4a59de1f344d6f7b971ccff178cdb2143f6b1214))


### Documentation

* add README with setup, ssh config, and usage ([1e05e12](https://github.com/shanhaoli/rsync-vsc-plugin/commit/1e05e12d5b8c86ffcb34c89c5220055b6c31d5c1))
* clarify localPath behavior and refresh examples ([f54eb78](https://github.com/shanhaoli/rsync-vsc-plugin/commit/f54eb78683fae1d65d5bafbe1aa136aa641fef07))
