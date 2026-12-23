# Verified app skills

This folder holds the verified app skills. An app skill teaches an AI agent how
to use one phone app: where things are, which steps work, and the traps to
avoid. Each skill is one folder with a `SKILL.md` file, in the
[Agent Skills](https://agentskills.io) format, so any agent that reads skills
can use it.

Community-submitted skills start in [`../skills-unverified/`](../skills-unverified/)
and move here after review and real-phone verification. Every skill here is
reviewed, and Lusor's agent loads the ones whose `platform` front matter allows
the run's phone: an iPhone run skips Android-only skills such as Google account,
and a run with no phone loads none. The app skills written for the AndroidWorld
benchmark are kept separately, in
[`../benchmarks/androidworld/skills/`](../benchmarks/androidworld/skills/).
Skills from the community, recorded skills and drafts go in
[`../skills-unverified/`](../skills-unverified/), which Lusor's agent does not
load.

<!-- Keep this README free of front matter. The skill loader also reads .md
files at this folder's root, and a `description:` field here would turn this
README into a skill. -->

## Install

Browse verified app skills at [browseapps.sh](https://browseapps.sh/).

Install the skills from the catalog at
[github.com/lusor-ai/skills](https://github.com/lusor-ai/skills), which copies
this folder together with Lusor's MCP skills:

```bash
npx skills add lusor-ai/skills
```

Or add Lusor's [skillshare](https://github.com/runkids/skillshare) hub to
browse and install the core skill and Kits:

```bash
skillshare hub add https://raw.githubusercontent.com/lusor-ai/lusor/main/skillshare-hub.json --label lusor
skillshare search --hub lusor
```

This folder stays the source: open changes to app skills here, not in the
catalog.

## Format

```
skills/<app>/
├── SKILL.md            # required
├── verification.json   # optional: evidence for the "Verified on a real phone" badge
└── references/         # optional: one Markdown file per longer flow
    └── <flow>.md
```

`references/` holds only regular `.md` files, with no subfolders and no
symlinks. Link each file from `SKILL.md`, with one line on when the agent
should open it.

`SKILL.md` starts with front matter, followed by the instructions:

```markdown
---
name: instagram              # lower-case letters, digits and hyphens; matches the folder name
description: Navigate and automate the Instagram Android app. Use when the task involves browsing profiles, liking posts, following accounts or viewing stories.
keywords: [instagram, follow, like, post, story, reel, profile]
platform: android            # android or ios
app_package: com.instagram.android  # Android package name or iOS bundle id
author: github-handle        # optional: GitHub handle of the community contributor
---

What the agent needs to know to use the app: the path to each feature,
which controls to use, what to check before finishing, and what to avoid.
```

- Optional `author:` credits the GitHub handle of the community contributor
  when a skill is moved from `skills-unverified/` to `skills/`, and stays
  unchanged during verification.
- `description` says what the skill covers and when to use it. The agent sees
  only `name` and `description` until it opens the skill, so make it specific.
- Write instructions, not a transcript. Describe the app's controls by what
  they show (labels, titles, positions in the list), not by screen
  coordinates.
- Keep it short. Every line costs the agent time on every task that uses it.
- Don't use em dashes, en dashes or double hyphens in a skill. CI rejects
  them, because the agent copies them into its replies. If a `description`
  contains `": "`, quote it, or the YAML won't parse and the skill drops out.
- One file covers both platforms when the steps are the same: use
  `platform: [android, ios]`, keep `app_package` for the Android package and
  add `bundle_id` for the iOS bundle id. Give each platform its own section
  where the steps differ. Use a separate `<app>-ios/` folder only when the
  iOS flow is substantially different.
- A skill for a kind of app, such as web browsers, names the apps it covers in
  its `description`, because that is what the agent matches on, and lists
  their packages: `app_package: [com.android.chrome, com.brave.browser]`.

## Scope

Skills cover navigation and app use. Skills whose purpose is to get around an
app's security are not accepted: no CAPTCHA solving, no 2FA or SMS
interception, no account or device fingerprint workarounds. Don't put
personal data, credentials or account names in a skill.

## Verified on a real phone

A skill earns the badge when a Lusor run on a real phone completes the skill's
tasks with it. The run is recorded in `verification.json` beside the skill:

```json
{
  "runs": [
    {
      "date": "2026-11-12",
      "result": "pass",
      "task": "Search for a product and open its page",
      "platform": "android",
      "device": "Samsung Galaxy S22",
      "os_version": "Android 14",
      "app_version": "312.0.0.42.109",
      "evidence_url": "https://example.com/recording"
    }
  ]
}
```

`evidence_url` is optional. Add it only for a public recording that has been
checked for location, account and other personal data. Maps and delivery apps
show where the phone is. A run without a URL is still a valid verification:
the badge rests on the run record. Keep internal run or session ids out of
this file. A skill without `verification.json` has no badge. Apps
change, so skills are re-verified regularly, and an old run does not count
forever.

## Adding or changing a skill

New skills start in [`../skills-unverified/`](../skills-unverified/). Lusor
moves a skill here after reviewing it and verifying it on a real phone. Changes
to a skill in this folder are reviewed the same way, because they change what
Lusor's agent does. See [CONTRIBUTING.md](../CONTRIBUTING.md).

## Credit bounty

Lusor pays Lusor credits only when a skill or update is verified by Lusor on a
real phone and promoted or merged into the main verified `skills/` catalog:

| Verified catalog landing | Credits |
|---|---|
| A new app skill fully verified by Lusor on a real phone and promoted into the main verified `skills/` catalog, with `SKILL.md`, `verification.json`, a clean review and passing CI checks | 2,500 |
| A substantive flow or `references/*.md` update to an existing app skill in `skills/`, verified on a real phone and merged into `skills/` | 500 |

Opening a pull request earns 0 credits. Merges into `skills-unverified/` earn 0
credits. Lusor grants credits only after maintainer verification on a real phone
and promotion or merge into `skills/`. A change counts as merged when Lusor
applies it, as [CONTRIBUTING.md](../CONTRIBUTING.md) describes.

Typo fixes, formatting-only edits, link fixes and duplicate new skill
submissions for apps already in `skills/` do not qualify. Substantive updates
and `references/*.md` files for existing skills in `skills/` qualify for the
500-credit tier only after real-phone verification and merge into `skills/`.

Every pull request follows these rules:

- Real app navigation only. No CAPTCHA solving, no 2FA or SMS interception,
  no account or device fingerprint workarounds.
- No personal data, credentials, account names or internal session ids.
- No em dashes, en dashes or double hyphens in skill Markdown.
- The skill keeps its permission gates: the agent asks the user before it
  buys, books, orders, messages, posts or deletes anything.
- Every commit is signed off with `git commit -s`.

### Pull request checklist

Copy this checklist into your pull request description and tick each line:

```markdown
- [ ] The folder name matches the skill name (lower-case letters, digits and hyphens): `skills-unverified/<app>/` for a new skill, `skills/<app>/` for an update.
- [ ] `SKILL.md` has valid YAML front matter: `name`, `description`, `keywords`, `platform`, and `app_package`, `bundle_id` or both.
- [ ] `verification.json` records a passing run on a real phone, with no personal data, credentials or internal session ids.
- [ ] Any `references/*.md` files are flat, regular Markdown files: no subfolders, no symlinks.
- [ ] The skill files have no em dashes, en dashes or double hyphens and no security or CAPTCHA bypasses, and they keep the ask-before-acting gates.
- [ ] Every commit is signed off with `git commit -s` (DCO).
- [ ] Lusor workspace ID for the credits: <workspace ID, or "by email">
```

### Claim your credits

Put your Lusor workspace ID in the pull request description. To keep your
account details off GitHub, email support@lusor.ai instead, with a link to the
pull request and your Lusor account email. Lusor credits the workspace only
after the skill or update is verified on a real phone and promoted or merged
into `skills/`, not when a pull request opens or merges into
`skills-unverified/`.
