# Changelog

## 1.1.7 (2026-12-28)

- Rows can go to WordPress (`wordpress`), WordPress.com (`wpcom`), Ghost (`ghost`), DEV (`devto`) and Blogger (`blogger`) channels as articles, with captions checked against their 100,000 character limit, and to Lemmy (`lemmy`) communities as posts, up to 10,000 characters. Images are optional: up to 20, and only the first is used on Lemmy. Only WordPress takes video. All six are opening in stages.
- Rows can go to Website (`website`) channels, which show the post in a block on your own site, such as Google Sites, Weebly or Jimdo Creator, with captions checked against their 100,000 character limit. Images are optional, up to 20, and there is no video.

## 1.1.6 (2026-12-28)

- Rows can go to Dribbble (`dribbble`) channels as shots, with captions checked against their 5,000 character limit. A shot needs one JPG, PNG or GIF image of exactly 400×300, 800×600 or 1600×1200 pixels, up to 8 MB; video is not accepted. Other people see it only when it comes from a Dribbble Designer Account. Opening in stages.

## 1.1.5 (2026-12-25)

- Rows can go to Shopify Blog (`shopify`) and Webflow CMS (`webflow`) channels as articles, with captions checked against their 100,000 character limit. Images are optional and video is not accepted. Both are opening in stages.

## 1.1.4 (2026-12-25)

- A link counts as 23 characters on X and Mastodon, as those networks and BulkPublish count it, on X also one written without `https://`. A mention tag counts as the name it shows. A row with a long link used to fail as too long when it would have been taken.
- README: the plan table includes Agency.

## 1.1.3 (2026-12-08)

- Telegram captions are counted the way Telegram counts them: BulkPublish sends `**bold**`, `[text](https://…)` and the other Markdown marks to Telegram as formatting, so the marks and link addresses no longer count toward its 4,096 characters. A row with long links used to fail as too long when Telegram would have taken it.

## 1.1.2 (2026-12-03)

- README: the free plan allows one post a day, not "a post or two a day".

## 1.1.1 (2026-11-28)

- X subscription names are matched loosely: case, spaces, `_` and `+` no longer matter, so `premium`, `Premium+` or `premium_plus` counts as a paid subscription like `Premium`. X lists its tier names only as examples, so an unexpected spelling must not hold a paying account at 280.

## 1.1.0 (2026-11-28)

- X captions up to 25,000 characters on accounts with a paid X subscription
  (Basic, Premium or Premium+). A row going to several X accounts keeps the
  smallest limit, so one standard account among them holds the caption at 280.
  An account connected before this needs reconnecting once on the Channels
  page before it gets the longer limit; the 280 error says so.
## 1.0.0 (2026-11-24)

- First release. A `bulkpublish_posts` table, a trigger that publishes rows
  set to `ready`, a once-a-minute run that reads back results, and the
  `bulkpublish` Edge Function.
- Media from this project's Storage (`storage:<bucket>/<path>`), any public
  URL, or the BulkPublish media library (`bulkpublish:<id>`).
- Passing errors are retried; a row already sent can't be set to `ready`
  again until it finishes.
- Scheduling, team approval, Discord channel choice and channel sets.
