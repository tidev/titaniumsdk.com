---
title: 'Titanium SDK 14.0.1.GA released'
description: 'Windows CLI and iOS safe-area fixes, Android crash and ANR fixes, Ti.UI.Android.RadioButtons and more'
date: '2026-12-02'
author: 'Hans Knöchel'
category: 'Releases'
cover: '/blog/titanium-general.png'
draft: false
social: |-
  Titanium SDK 14.0.1.GA is out!

  Windows CLI and iOS safe-area fixes, Android crash and ANR fixes, Ti.UI.Android.RadioButtons and more

  Blog: https://titaniumsdk.com/blog/sdk-14-0-1-ga
  Install: ti sdk i 14.0.1.GA

  #titaniumsdk #mobiledev #javascript
---

![Titanium SDK 14.0.1.GA](/blog/titanium-general.png)

Titanium SDK 14.0.1 is a patch release of the SDK, addressing high-priority issues from the 14.0.0 release. It fixes the CLI on Windows, the safe-area layout of scroll views, tables and lists on iOS, and a crash and ANRs on Android, and it adds a few smaller APIs.

Here are the highlights of the release:

- CLI: Fixed the `ERR_UNSUPPORTED_ESM_URL_SCHEME` error on Windows when building, cleaning or creating a project
- iOS: `ScrollView` content and the rows, headers and footers of `TableView` and `ListView` now stay inside the left and right safe area, for example on an iPhone with a notch in landscape
- Android: Fixed a native crash when a timer or an asynchronous callback returns an object with reference cycles, like a Backbone model
- Android: Fixed ANRs in apps that create many views, by caching color resource lookups
- Android: Views keep their `borderRadius` corners below a parent with a software layer, and switch cleanly between a uniform and a per-corner radius
- Android: Fixed `safeAreaPadding` when the window has an ActionBar
- Android: `ImageView` shows the right light or dark resource image after `Ti.UI.overrideUserInterfaceStyle` changes the mode
- Android: `touchEnabled` works on `ListView`, and a window no longer fails to open when `windowFlags` or `uiFlags` is `undefined`
- Android: New `Ti.UI.Android.RadioButtons` component for a group of radio buttons
- Android: `Ti.Media.AudioRecorder` supports the `format` and `compression` properties, to record AAC, HE-AAC, AAC-ELD or AMR into MP4, AAC or 3GPP files
- iOS and Android: New `font` property for `Ti.UI.ButtonBar` and `Ti.UI.OptionBar`

Thanks to everyone in the community who contributed fixes and improvements to this release, especially Michael Gangolf, Matt Delmarter, Prashant Saini, Josh Lambert, Marc Bender and Chris Barber!

For a more detailed overview and all changes, see the release notes: [Titanium SDK 14.0.1.GA Release Note](/docs/sdk/14.0.1/release-notes).

## Install

**Follow these steps to get SDK 14.0.1.GA:**

1. Install the CLI with `npm i -g titanium alloy`
2. Run `titanium sdk install 14.0.1.GA`
3. Set `<sdk-version>14.0.1.GA</sdk-version>` in your `tiapp.xml`

## Report Bugs

If you run into any issues that seem related to the update, please report them on [GitHub](https://github.com/tidev/titanium-sdk/issues).

## How can I support?

If you like our work and want to support, think about a [donation](/contribute#donate) or to [contribute](/contribute) with your time and code.
A donation helps us to cover the monthly maintenance costs of the projects, so we can continue to release feature- and compatibility updates in the future. Your help is appreciated!
