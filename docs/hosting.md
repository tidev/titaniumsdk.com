# Hosting

The site runs on a Digital Ocean droplet under [Coolify](https://coolify.io), from a container image
that GitHub Actions builds. This page covers the server, the Coolify application, deploys, and how to
roll back. It replaces Vercel (TI-109).

## Status (December 2026)

The Coolify copy serves **https://staging.titaniumsdk.com**. Production is still on Vercel until the
cutover (TI-114). Until then both hosts build `main`, and that's intended.

## The pieces

| What                | Where                                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------------------ |
| Server              | Digital Ocean droplet `143.198.133.45`: 2 vCPUs, 4 GB RAM, 80 GB disk, Ubuntu 26.04 LTS                      |
| Coolify dashboard   | https://coolify.titaniumsdk.com                                                                              |
| Image               | `ghcr.io/tidev/titaniumsdk.com`, public, built by `.github/workflows/container.yml`                          |
| Coolify application | Project **TiDev**, environment **production**, application **titaniumsdk.com** (`drkyddrehs3itiod7rv6ec6q`)  |
| Previews            | Application **titaniumsdk.com previews** (`i4m0p75ljmh3asiiqop2lcbp`) in environment **previews**, see below |

**Nothing is built on the server.** A full build peaks at 2.6 GB of memory, and the droplet has 4 GB
while it serves the site. Coolify only pulls and runs images. Don't connect the application to the
repository for builds, and don't create Git-based applications on this server.

## The server

The droplet was set up by hand, in this order:

1. **Firewall.** A Digital Ocean cloud firewall (Networking, Firewalls) lets in TCP 22, 80 and 443
   only. Outbound is open.
   - It is a cloud firewall, not ufw, because Docker writes its own iptables rules ahead of ufw's: ufw
     would report Coolify's port 8000 as blocked while it was open.
   - Ports 8000, 6001 and 6002 must stay closed. The dashboard is reached through the proxy, by name.
2. **SSH by key only.** `/etc/ssh/sshd_config.d/00-hardening.conf` turns off passwords and
   keyboard-interactive login, and sets `PermitRootLogin prohibit-password`.
   - Coolify manages the server by signing in as root over SSH with its own key, so root login has to
     stay possible by key.
   - The `00-` prefix matters. sshd keeps the first value it reads, and Digital Ocean's
     `50-cloud-init.conf` comes later.
3. **Security updates.** `unattended-upgrades` installs Ubuntu's security updates daily, and reboots at
   09:00 UTC when one needs it. The site is down for about a minute during a reboot.
   - Docker comes from Docker's own repository, so it is not upgraded automatically. That's on purpose:
     upgrading Docker restarts every container.
4. **Swap.** A 2 GB `/swapfile`, with `vm.swappiness=10`, as a cushion against the kernel killing
   processes when memory runs out, not as working memory.
5. **Coolify.** Installed with the official script.
   - The admin account was created through an SSH tunnel (`ssh -L 8000:localhost:8000 root@…`), so the
     sign-up page was never public.
   - Registration is off and the admin has two-factor sign-in.
   - Coolify's own automatic updates are off. Update it deliberately, from the dashboard.
6. **Dashboard hostname.** An A record for `coolify.titaniumsdk.com` points at the droplet, and is set as
   the instance's domain. The proxy gets its certificate from Let's Encrypt.
   - Add the DNS record before setting the domain. Otherwise the first certificate request fails and
     the dashboard serves a self-signed certificate until a retry succeeds.

## The application

A **Docker Image** application, set up through Coolify's API:

| Setting      | Value                                                         | Why                                                                                                                                               |
| ------------ | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Image        | `ghcr.io/tidev/titaniumsdk.com`                               | The registry needs no credentials, because the package is public                                                                                  |
| Tag          | `latest`                                                      | Each deploy pulls whatever CI pushed last. Pinning a commit's tag is how you roll back, below                                                     |
| Port         | 3000                                                          | The image's `PORT`                                                                                                                                |
| Domains      | `https://staging.titaniumsdk.com`                             | The real domains are added at the cutover                                                                                                         |
| Memory limit | 1 GB                                                          | So a leak or a crawler can't starve Coolify or the rest of the server. The image caps Node's heap at 384 MB, and the server peaks at about 690 MB |
| Health check | `GET /` on `127.0.0.1:3000`, expecting 200, 30 s start period | Coolify moves traffic to a new container only once it passes. It is `127.0.0.1` rather than `localhost` because the server listens on IPv4 only   |

Deploys are rolling updates: the new container starts and passes its health check, traffic moves to
it, and then the old one stops. For that minute two copies are running, which the memory limit and
the swap file allow for.

`HOSTNAME`, `PORT`, `NODE_ENV` and `NODE_OPTIONS` are set in the image. Don't set them in Coolify.

### Environment variables

Runtime secrets are set in Coolify, on the application's Environment Variables page. Only people
with access to the dashboard should see them, so they are entered there by hand and never through
the API, and they are not in this repository.

| Variable                                           | What it is                                                                |
| -------------------------------------------------- | ------------------------------------------------------------------------- |
| `CLA_GITHUB_APP_ID`, `CLA_GITHUB_APP_PRIVATE_KEY`  | The `tidev-cla` GitHub App, which reads and writes `tidev/cla-signatures` |
| `CLA_GITHUB_CLIENT_ID`, `CLA_GITHUB_CLIENT_SECRET` | The `tidev-cla-sign-in` GitHub App, for signing in on the CLA page        |
| `CLA_SESSION_SECRET`                               | Signs the CLA session cookie                                              |

`.env.example` says more about each of them.

- **Callback URLs.** Every hostname that serves `/contribute/cla` needs its callback URL,
  `https://<host>/contribute/cla/callback`, registered on the `tidev-cla-sign-in` app.
- **Without the CLA variables,** the site still runs, but the CLA check answers 503. Every
  pull request in the tidev org then fails its CLA check.
- **Analytics.** `NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN` and `NEXT_PUBLIC_POSTHOG_HOST` are not runtime
  variables. They are compiled into the JavaScript, so they are repository variables, under Settings,
  Secrets and variables, Actions, Variables. If they aren't set there, the image is built with
  analytics off.

## Deploys

`container.yml` runs on every push to `main` and once a day:

1. It builds the image and smoke-tests it.
2. It pushes it as `:<commit sha>` and `:latest`.
3. It asks Coolify to deploy, and waits for the result.

A deployment takes about a minute. A failed deployment makes the run fail, and its log is in Coolify
under the application's Deployments. `container.yml` explains why the site is rebuilt daily.

The deploy step authenticates with the `COOLIFY_DEPLOY_TOKEN` Actions secret:

- It is a Coolify API token with only the **read** and **deploy** permissions, made under Keys &
  Tokens, API Tokens.
- If it is unset, the image is still pushed, but the run fails.
- To replace it, make a new token, update the secret, then delete the old token.

**Commit images kept.** GHCR keeps the 30 newest commit images, about a month's worth, so any of
those commits can be put back. The daily rebuild re-pushes the current commit's tag, so it doesn't
use up any of the 30.

## Rolling back

To put an earlier commit back on the site, pin its image:

1. Pick the commit. Its image is `ghcr.io/tidev/titaniumsdk.com:<full 40-character sha>`. It must be
   one of the 30 newest images on main.
2. In Coolify, open the application's **Configuration**. Set **Docker Image Tag** to the full sha,
   save, and press **Deploy**.
3. Check the site.

While a tag is pinned, CI's deploys redeploy the pinned image. New commits on `main` stay off the site
until the pin is taken out. That's on purpose: a rollback stays rolled back until someone decides
otherwise.

**To undo it,** set the tag back to `latest` and deploy. The newest `main` goes live.

The same, through the API (needs a token with **write** and **deploy**):

```bash
curl -X PATCH -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  --data '{"docker_registry_image_tag":"<sha>"}' \
  https://coolify.titaniumsdk.com/api/v1/applications/drkyddrehs3itiod7rv6ec6q
curl -X POST -H "Authorization: Bearer $TOKEN" \
  'https://coolify.titaniumsdk.com/api/v1/deploy?uuid=drkyddrehs3itiod7rv6ec6q'
```

**Tested 2026-12-05 on staging:**

- Rolled back from `4636265` to the image for `8dca985`. The crawler block that `4636265` added
  disappeared, so the older image was serving.
- Rolled forward to `latest` again. Each deploy took under a minute.

## Pull request previews

A pull request can get a preview at `https://pr-<number>.preview.titaniumsdk.com` (TI-115).

**Who gets one:**

- **Maintainers:** anyone with write access to this repository gets a preview on every push.
- **Anyone else:** gets one only after a maintainer adds the `preview` label.
  - The label approves the commit it was added on.
  - A new push takes it off, and a maintainer adds it again after looking at the change.

### How it runs

1. **Build.** `preview-build.yml` builds the pull request's image, smoke-tests it, and saves it as a
   workflow artifact.
   - It runs on every push and when the `preview` label is added.
   - It runs the pull request's code, so it has no secrets and pushes nothing.
2. **Deploy.** `preview-deploy.yml` starts when a build finishes. It runs main's copy of the
   workflow, with secrets, and never runs the pull request's code. It deploys only if:
   - the person who triggered the build has write access, and
   - the pull request's head is still the commit that was built.

   It then pushes the image to `ghcr.io/tidev/titaniumsdk.com-preview:pr-<number>`, asks Coolify to
   deploy it as a preview, and comments the address on the pull request.

3. **Cleanup.** `preview-cleanup.yml` removes the preview and its image when the pull request
   closes, and sweeps once a day for any it missed. The deploy workflow takes the `preview` label off
   when a build of a new push wasn't triggered by a maintainer.

Nothing here uses `pull_request_target`. GitHub now blocks it in public repositories by default, and
it isn't needed: `preview-build.yml` also runs, building nothing, when a pull request closes, and the
cleanup follows that run with `workflow_run`, the same way the deploy does.

A maintainer adding the label is what makes a contributor's preview possible: the label rebuilds the
commit with the maintainer as the person who triggered the build.

### Coolify

**Where previews run.** Previews are previews of a separate application, **titaniumsdk.com
previews** (`i4m0p75ljmh3asiiqop2lcbp`), in TiDev's **previews** environment. That application is
never deployed itself.

**Why it's a separate application** and not the production one:

- **Secrets.** Coolify gives a preview the production application's environment variables. It copies
  each one as a preview variable, and if the preview copy is deleted it falls back to the production
  value. This application has no variables at all, so previews have no secrets. The CLA pages answer
  503 in a preview.
- **Network.** It runs on its own Docker network, `previews`. From a preview, Coolify's containers,
  its database and the production container can't be resolved or reached.
- **Memory.** Coolify gives a preview its application's memory limit. This application's is 768 MB,
  the limit the image is smoke-tested under, against production's 1 GB.

**Hostnames.**

- Each preview's hostname comes from the application's preview URL template,
  `pr-{{pr_id}}.{{domain}}`, with the domain `preview.titaniumsdk.com`.
- A wildcard DNS record, `*.preview.titaniumsdk.com`, points at the droplet, and each preview gets its
  own Let's Encrypt certificate.
- Previews send `noindex` like every host that isn't production.

**At most two at once.** When a third pull request needs one, the preview that has gone longest
without a deploy is stopped. Its pull request gets a comment saying so, and its next push brings the
preview back.

### Credentials

| Secret                  | What it is                                                                                                                                                                                                   |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `COOLIFY_PREVIEW_TOKEN` | A Coolify API token limited to the previews application, with **read, write, deploy and delete**. Opening a preview needs write. Removing one needs delete, although Coolify's API docs say write and deploy |

The image is pushed with the workflow's own `GITHUB_TOKEN`. GHCR creates a package private, even
from a public repository, so the first preview's push left `titaniumsdk.com-preview` private, and it
had to be made public by hand (the package's settings, Change visibility). Coolify pulls it without
credentials.

<!-- Test of the Coolify preview deploy (TI-115). Not for merging. -->
