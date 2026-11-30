# Changelog

# Unreleased

Bug Fixes

- Restored Shiki highlighting and copy/edit controls for code blocks in Live Preview after updating to 0.8.0 (#91)
- Fixed excluded and custom language handlers updating in both Reading view and Live Preview
- Fixed the plugin leaving a Prism highlighting hook behind when disabled

Misc

- Updated dependencies and build/test tooling

# 0.8.0

Changes

- Migrated settings to the new Obsidian settings API. This requires Obsidian version 1.13.0 or higher.
- Settings changes now apply automatically after a short delay, without manually reloading the highlighter
- Added folder pickers for custom themes and languages
- Improved compatibility with IME text input, including Korean on Windows

Bug Fixes

- Improved reliability when reloading the highlighter or changing several settings in quick succession
- Fixed excluded and custom languages not updating correctly in open Reading views after reloading
- Fixed custom theme choices not refreshing after reloading
- Fixed fallback to the default theme when the active custom theme cannot be loaded
- Prevented adding the same language to the excluded languages list more than once

Misc

- Various internal improvements and dependency updates
- Fixed Obsidian review findings
