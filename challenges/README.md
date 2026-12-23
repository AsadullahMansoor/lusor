# Lusor hiring challenge

The Real-Phone App Skill challenge is the sole Lusor engineering hiring challenge. You run Lusor against a real mobile app and submit a working app skill that teaches an AI agent how to use that app.

## Contributor License Agreement

Signing the [Lusor Contributor License Agreement (v1.0)](../CLA.md) at [https://lusor.ai/cla](https://lusor.ai/cla) is optional for hiring evaluation. If you sign the CLA, Lusor may merge, verify, publish, and ship your pull request with zero cash owed. Skills earn 2,500 Lusor credits only after Lusor verifies them on a real phone and promotes them into the main verified `skills/` catalog under the [credit bounty policy](../skills/README.md#credit-bounty). Merging into `skills-unverified/` earns 0 credits. If you do not sign the CLA, Lusor evaluates your pull request for hiring consideration and closes it unused.

## How to submit

1. Star [`lusor-ai/lusor`](https://github.com/lusor-ai/lusor) on GitHub, and follow and like [Lusor on LinkedIn](https://www.linkedin.com/company/lusor).
2. Run `npx lusor-ai` on a real mobile app, or drive the app through Lusor MCP. You can connect a real Android phone over Wi-Fi, USB, or an Android Emulator, or connect an iPhone through WebDriverAgent over an isolated tunnel, USB `iproxy`, or an iOS Simulator.
3. Open a pull request against `lusor-ai/lusor` adding a new app skill under `skills-unverified/<app>/SKILL.md` following [`skills/README.md`](../skills/README.md).
4. Include a short pull request note covering the tasks you tested, the device, OS, and app version you used, and what broke along with how you fixed it.

## Historical submissions

[`challenges/submissions/`](submissions/README.md) archives historical submissions from retired offline challenges. All new hiring challenge applicants submit a Real-Phone App Skill under `skills-unverified/<app>/SKILL.md`.

## License

Everything under `challenges/` is MIT licensed. See [`LICENSE`](LICENSE).
