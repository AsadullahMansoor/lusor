# Contributing

Thanks for helping improve Lusor. Issues and pull requests are welcome.

## How changes reach this repository

This repository is published from Lusor's internal repository as snapshots:
each release is one commit. An accepted pull request is applied internally
with you credited as co-author (`Co-authored-by:`), and it appears in the next
snapshot. Your pull request is then closed with a link to that snapshot. Your
authorship is kept; only the merge happens internally.

## Pull requests

- Keep each pull request to one change, and say what it fixes or adds and how
  you tested it.
- Run the checks of the package you touched (for example `npm ci`, then
  `npm run typecheck` and `npm run build` in `packages/sdk`).
- Sign off every commit (`git commit -s`) to certify the
  [Developer Certificate of Origin](https://developercertificate.org/): that
  you wrote the change or otherwise have the right to submit it under this
  repository's licence.

## Contributor License Agreement

Signing the [Lusor Contributor License Agreement (v1.0)](CLA.md) at
[https://lusor.ai/cla](https://lusor.ai/cla) is required before Lusor can
merge or publish your contribution. After signing, comment `@cla-bot check`
on your pull request if the check does not update automatically.

Signing the CLA is optional for hiring challenge evaluation. Unsigned
challenge pull requests are evaluated for hiring consideration and closed
without merging or using the submission.

## Scope

App skills should help an agent navigate an app. Skills or code whose purpose
is to get around an app's security controls, rate limits or terms are not
accepted.

## App skills

New skills go in `skills-unverified/<app>/SKILL.md`. Lusor's agent doesn't
load that folder. Each skill is reviewed, verified on a real phone, and then
moved to `skills/`, which Lusor's agent loads on every run. The format and
the verification record are described in [skills/README.md](skills/README.md).

Lusor grants 2,500 Lusor credits only after Lusor verifies a new app skill on
a real phone and promotes it into the main verified `skills/` catalog, and
500 credits only for a merged substantive verified flow or reference in
`skills/`. Opening a pull request or merging a draft into `skills-unverified/`
earns 0 credits. The terms, the pull request checklist and how to claim are in
[skills/README.md](skills/README.md#credit-bounty).

## Security issues

Don't open a public issue for a vulnerability; see [SECURITY.md](SECURITY.md).
