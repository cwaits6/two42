# Releasing

How a merged change reaches people, and what that means when you write one. The operator's side, with every workflow and setting, is on the docs site: [Deploy](https://docs.two42.io/docs/run/deploy#deploy-from-github-actions).

## What merging starts

| Merge | What deploys |
|---|---|
| Any pull request into `main` | Staging: migrations, edge functions and the website. |
| The release pull request (`chore: release <version>`) | Production: migrations and edge functions at once. The website at once too, unless the App Store gate is on and the release changed the iPhone app. |

Merging the release pull request is the maintainer's only step for the website. Everything after it is a workflow. The website waits for the App Store only while the `APP_STORE_GATE` variable is `on`; with it unset, every release deploys its website at once.

When the release changed the iPhone app, the maintainer also submits that version for review in App Store Connect, gate or no gate.

## When the iPhone app changed

A release builds the iPhone app from the same tag, but Apple reviews it before anyone can install it. With the App Store gate on, a release whose `mobile/` differs from the release production's website is running leaves the website on that release. The website is released when Apple reports that version live, by **Release web when the app is live**, or by hand with **Deploy web now**.

A release whose `mobile/` matches the release production's website is running deploys its website at once. The version line release-please rewrites in `mobile/app.config.ts` does not count as a difference. The comparison is with what production runs, not with the release before: a web-only release cut while an app version is in review waits with it.

## What this means for a change

- **Migrations and edge functions go live before the website and the app that use them**, by minutes or by days. The website and the iPhone app from the release before must keep working on the new schema and functions: add, never rename or remove in the same release as the code that stops using it.
- **A web change that needs a new app screen waits with the app** while the gate is on. It ships in the same release as the app change and goes live with it. Do not work around the wait.
- **With the gate on, a change under `mobile/` holds every web change in the same release** until Apple has approved the build. A web fix that cannot wait goes out with **Deploy web now**, or in a release of its own cut before the app change merges.
- Staging always has the newest `main`, website included.

## Files

| File | What it does |
|---|---|
| `.github/workflows/release.yml` | release-please: opens the release pull request, tags and publishes. |
| `.github/workflows/deploy-release.yml` | Deploys a release tag to production; decides whether the website waits. |
| `.github/workflows/app-store-release.yml` | Every 15 minutes and on Apple's webhook: releases the website for the live iPhone version. Holds the Android step, which is off. |
| `.github/workflows/deploy-web-now.yml` | Releases one tag's website by hand. |
| `app/api/release/app-store/route.ts` | Verifies Apple's webhook signature and starts the check. |
| `scripts/release/` | The checks' logic and tests ([`scripts/README.md`](../../scripts/README.md)). |
