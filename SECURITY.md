# Security policy

comandes handles real orders and real money at Barrakudes' events, so we take reports seriously. Thank you for looking.

## Reporting a vulnerability

**Write to [security contact].** Please don't open a public issue, pull request or discussion about it. If this repository's Security tab offers «Report a vulnerability», you can use that instead.

Tell us:

- what the problem is, and what someone could do with it;
- where: the URL or endpoint, or the file and line;
- how to reproduce it, step by step;
- the `Comandes-Request-Id` of a request that shows it, if you have one;
- how to reach you, and whether you'd like to be credited.

We're a volunteer association, so be patient with us. We aim to acknowledge a report within a week, and to fix serious problems before the next event. Please keep it private until it's fixed, or for 90 days, whichever comes first, and we'll agree on the details of the disclosure with you.

## Scope

**In scope**

- The code in this repository: the API Worker and its `EventRoom` Durable Object (`apps/api`), the member app and its web build (`apps/member`, `apps/member-web`), the customer app and ready board (`apps/customer`), `apps/access-sync`, and the packages, including the typed client (`packages/*`).
- The deployments: `comandes.barrakudesbegur.org` (the API under `/v1`, the customer app and the ready board), the member app's web build at `equip-comandes.barrakudesbegur.org`, and their staging copies.
- For example: getting around authentication (customer tokens, pay tokens, secret keys, proof keys, member sessions, manager approvals and PINs); reading or changing another customer's orders; money that moves wrongly (payments, refunds, cash counts); forged or replayed webhooks; leaks of personal data or secrets; injection; a CORS or CSRF hole.

**Out of scope**

- Services we use but don't run: Stripe, Cloudflare (Access and the Workers platform), Google and Expo. Report to them.
- quina-musical, which has its own repository.
- Denial of service by volume, and rate limits that are merely generous.
- Social engineering of members, and anything physical at an event.
- Missing headers or best practices with no impact you can show.
- What's already listed in [docs/security-review.md](docs/security-review.md), unless you found a new way in.

## How to test

- **Prefer your own local instance** ([README › Getting started](README.md#getting-started)): it has the whole API, test data and a dev login. Staging runs Stripe in test mode, but it's shared with other projects' development: keep it light there. Don't test against production, and never while an event is open (the Quina Musical is on 27 Dec 2026).
- Use only accounts, customers and orders you created. Don't access, change or delete anyone else's data. Once you can show the impact, stop and write to us.
- No real card payments: Stripe's test cards work on staging and locally.
- No automated scanning at volume against the deployments.

We welcome good-faith research that follows these rules, and won't take action against it.

## Supported versions

Only `main`, and what's deployed from it. Fixes aren't backported.
